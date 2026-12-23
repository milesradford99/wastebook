// Handing in a review (step 20, ADR 0004 decision 3): an AI reads the notes,
// works out what changed on the panel, and hands it all in at once. The
// program lays it over the newest version and writes it as the next one, or
// writes nothing. `checkReview` is the dry run (what the panel would become,
// and every problem); `handIn` writes; `goBack` makes the panel look as an
// earlier version did, as one more version. The tables and their triggers are
// migration 12 (store.ts); the triggers keep versions whole and unchanged,
// and this file keeps them meaningful.
import { BLOCK_ID, plainText, refsOf, text } from './content.ts';
import { ERASED } from './erase.ts';
import { uuidv7 } from './ids.ts';
import { ANSWERS, type Answer } from './kind.ts';
import { PANEL_BLOCKS_SQL, PANEL_ITEMS_SQL, type Block, type Store } from './store.ts';
import { dayKey, dayOk } from './time.ts';
import { NOT_PART, ties, type Ties } from './ties.ts';
import { inSight, shownWords } from './words.ts';

export const STATES = ['open', 'done', 'dropped', 'gone'] as const;
export type State = (typeof STATES)[number];
export const ROLES = ['start', 'mention', 'result'] as const;
export type Role = (typeof ROLES)[number];

/** An item as a version leaves it (gone ones too: a later version may bring one back). */
export type ItemRow = { title: string; progress: string; due: string | null; state: State; nextStep: string; mergedInto: string | null };

/** One item a review changes: its id (a new UUIDv7 for a new item) and only the fields that change. */
export type ItemChange = Partial<ItemRow> & { id: string; why: string };
/** One block of an item a review changes: role null takes it off the item. */
export type ItemBlockChange = { item: string; block: string; role: Role | null; why: string };

export type HandIn = {
  basedOn: number; // the newest version when the review began (0: none yet)
  seen: number; // it read the notes up to this op (Op.lseq, as `wb log` numbers them)
  opening?: string | null; // the words the panel opens with (step 29)
  agent?: string | null; // who did the review
  items?: ItemChange[];
  blocks?: ItemBlockChange[];
  // Step 25, second round (decided 2026-12-09): the blocks it read that are
  // on no item. Given (wb always gives it), every block written or changed
  // since the version it builds on must be in `blocks` or here: a block a
  // review passed over is never read again unless it changes (ADR 0004
  // decision 9), so passing over one must be said, not happen by leaving it out.
  unrelated?: string[];
};

/** What is wrong, and where: 'based_on', 'seen', 'items[2]', 'blocks[0]'. */
export type Problem = { at: string; what: string };

export type ItemDiff = { id: string; before: ItemRow | null; after: ItemRow; why: string };
export type BlockDiff = { item: string; block: string; before: Role | null; after: Role | null; why: string };

/** What a review makes of the panel: version `n`, built on `basedOn`, and what changes. Written only with no problems. */
export type Review = { n: number; basedOn: number; seen: number; undoes: number | null; items: ItemDiff[]; blocks: BlockDiff[]; problems: Problem[] };

/** A hand-in with problems. Nothing was written. `stale`: a newer version came in meanwhile; read again. */
export class ReviewError extends Error {
  readonly problems: Problem[];
  readonly stale: boolean;
  constructor(problems: Problem[]) {
    super(problems.map((p) => `${p.at}: ${p.what}`).join('\n'));
    this.name = 'ReviewError';
    this.problems = problems;
    this.stale = problems.some((p) => p.at === 'based_on');
  }
}

/** The user's newest answer on an item: a live response under a live item block for it (step 19). */
export type Answered = { answer: Answer; day: string | null; blockId: string; createdAt: number; lseq: number };

/** How to name an id in a problem (wb gives codes); the id itself by default. */
export type Naming = { item?: (id: string) => string; block?: (id: string) => string };

type Rows = { items: Map<string, ItemRow>; written: Map<string, number>; blocks: Map<string, Role | null> };
const key = (item: string, block: string) => `${item} ${block}`;

/** Every item and block of an item as version `n` leaves them, gone ones and taken-off ones included. */
function rowsAt(store: Store, n: number): Rows {
  const items = new Map<string, ItemRow>();
  const written = new Map<string, number>(); // the version that wrote each item's row
  const blocks = new Map<string, Role | null>();
  if (n === 0) return { items, written, blocks };
  for (const r of store.db.prepare(PANEL_ITEMS_SQL).all(store.spaceId, n) as Record<string, unknown>[]) {
    items.set(r.id as string, {
      title: r.title as string, progress: r.progress as string, due: (r.due as string | null) ?? null,
      state: r.state as State, nextStep: r.next_step as string, mergedInto: (r.merged_into as string | null) ?? null,
    });
    written.set(r.id as string, r.n as number);
  }
  for (const r of store.db.prepare(PANEL_BLOCKS_SQL).all(store.spaceId, n) as Record<string, unknown>[]) {
    blocks.set(key(r.item_id as string, r.block_id as string), (r.role as Role | null) ?? null);
  }
  return { items, written, blocks };
}

function newest(store: Store): { n: number; seen: number; opening: string | null } {
  const v = store.db.prepare('SELECT n, seen_lseq, opening FROM versions WHERE space_id = ? ORDER BY n DESC LIMIT 1')
    .get(store.spaceId) as { n: number; seen_lseq: number; opening: string | null } | undefined;
  return v ? { n: v.n, seen: v.seen_lseq, opening: v.opening } : { n: 0, seen: 0, opening: null };
}

/** The newest op in the notes (`wb log`'s numbers): how far a review can have read. */
export function lastLseq(store: Store): number {
  return (store.db.prepare('SELECT coalesce(max(lseq), 0) AS m FROM ops WHERE space_id = ?').get(store.spaceId) as { m: number }).m;
}

/**
 * The user's newest answer on each item: the newest live response under a
 * live item block that names the item, and not withdrawn (step 23: taken
 * back, it no longer counts; the one before it does again). Read from the notes each time, never
 * stored on the panel (ADR 0004: your words are only in the notes).
 */
export function answers(store: Store): Map<string, Answered> {
  const out = new Map<string, Answered>();
  const rows = store.db.prepare(`
    SELECT r.id, r.created_at, r.props, json_extract(i.props, '$.item') AS item,
      (SELECT min(lseq) FROM ops o WHERE o.entity = 'block' AND o.entity_id = r.id) AS lseq
    FROM blocks r JOIN blocks i ON i.id = r.parent_id
    WHERE r.space_id = ? AND r.kind = 'response' AND r.deleted_at IS NULL AND i.kind = 'item' AND i.deleted_at IS NULL
      AND json_type(r.props, '$.withdrawn') IS NULL
    ORDER BY r.created_at, r.rid`).all(store.spaceId) as { id: string; created_at: number; props: string; item: string; lseq: number }[];
  for (const r of rows) {
    const p = JSON.parse(r.props) as { answer: Answer; day?: string };
    out.set(r.item, { answer: p.answer, day: p.day ?? null, blockId: r.id, createdAt: r.created_at, lseq: r.lseq });
  }
  return out;
}

/**
 * The panel as the user sees it at version `n` (ADR 0004 decision 7): an
 * answer the version that last wrote an item had not read (made after its
 * `seen`) sets the item's state. An item off the panel (gone: merged, taken
 * off, gone back past) stays off: an answer alone does not bring it back, a
 * review has to (decision 8: it points at their newer words). `ruling` holds
 * those answers: a review that changes such an item keeps the answer's state
 * unless it shows something newer.
 */
export function shown(store: Store, n: number): { items: Map<string, ItemRow>; written: Map<string, number>; blocks: Map<string, Role | null>; ruling: Map<string, Answered>; ties: Ties } {
  const rows = rowsAt(store, n);
  // Step 25: what the user said with the buttons on blocks, laid over too,
  // for as long as the notes say it (ties.ts): an item they started, which
  // the panel shows before a review titles it; the block it starts from;
  // blocks they put on an item, and blocks they took off one.
  const t = ties(store);
  for (const [id, start] of t.started) {
    if (!rows.items.has(id)) rows.items.set(id, { title: '', progress: '', due: null, state: 'open', nextStep: '', mergedInto: null });
    rows.blocks.set(key(id, start), 'start');
  }
  for (const [id, bs] of t.added) for (const b of bs) if ((rows.blocks.get(key(id, b)) ?? null) === null) rows.blocks.set(key(id, b), 'mention');
  for (const [id, bs] of t.notPart) for (const b of bs) if (rows.blocks.has(key(id, b))) rows.blocks.set(key(id, b), null);
  const seenAt = new Map((store.db.prepare('SELECT n, seen_lseq FROM versions WHERE space_id = ?').all(store.spaceId) as { n: number; seen_lseq: number }[]).map((v) => [v.n, v.seen_lseq]));
  // ADR 0008: an item whose start block was erased is off the panel (all it
  // said went too); one that only lost its title has none until a review
  // gives it one, as an item the user started.
  for (const [k, role] of rows.blocks) {
    if (role !== 'start') continue;
    const [id, block] = k.split(' ') as [string, string];
    const row = rows.items.get(id);
    if (row && store.get(block)?.erasedAt != null) rows.items.set(id, { ...row, state: 'gone' });
  }
  for (const [id, row] of rows.items) if (row.title === ERASED) rows.items.set(id, { ...row, title: '' });
  const ruling = new Map<string, Answered>();
  const items = new Map<string, ItemRow>();
  const said = answers(store);
  for (const [id, row] of rows.items) {
    const a = said.get(id);
    if (a && row.state !== 'gone' && a.lseq > (seenAt.get(rows.written.get(id)!) ?? 0)) {
      ruling.set(id, a);
      items.set(id, { ...row, state: ANSWER_STATE[a.answer] });
    } else items.set(id, row);
  }
  return { items, written: rows.written, blocks: rows.blocks, ruling, ties: t };
}

// What each answer leaves an item as. The AI may change it only by pointing
// at something the user wrote after answering (decision 7: your words win;
// decision 8: only your words bring an item back).
export const ANSWER_STATE: Record<Answer, State> = { done: 'done', later: 'open', drop: 'dropped', not_item: 'gone', not_done: 'open' };

const isText = (v: unknown): v is string => typeof v === 'string';
const said = (v: unknown): v is string => isText(v) && v.trim() !== '';
const oneLine = (v: string) => !v.includes('\n');
const sameRow = (a: ItemRow, b: ItemRow) => (Object.keys(a) as (keyof ItemRow)[]).every((k) => a[k] === b[k]);
const FIELDS = ['title', 'progress', 'due', 'state', 'nextStep', 'mergedInto'] as const;

/**
 * The dry run: what handing `h` in would make of the panel, and every problem
 * with it. Writes nothing. A review with problems is never written.
 */
export function checkReview(store: Store, h: HandIn, naming: Naming = {}): Review {
  const nameItem = naming.item ?? ((id: string) => id);
  const nameBlock = naming.block ?? ((id: string) => id);
  const top = newest(store);
  const review: Review = { n: top.n + 1, basedOn: top.n, seen: h.seen, undoes: null, items: [], blocks: [], problems: [] };
  const problem = (at: string, what: string) => review.problems.push({ at, what });

  if (!Number.isInteger(h.basedOn) || h.basedOn !== top.n) {
    problem('based_on', top.n === 0
      ? `there is no version yet: based_on is 0`
      : `the newest version is ${top.n}, not ${String(h.basedOn)}: another review came in since. Read the panel again and redo; nothing was written`);
    return review; // the rest is measured against a panel it did not read
  }
  const last = lastLseq(store);
  if (!Number.isInteger(h.seen) || h.seen < top.seen || h.seen > last) {
    problem('seen', `the op it read the notes up to: a whole number from ${top.seen} (what version ${top.n || 'none'} had read) to ${last} (the newest)`);
  }
  if (h.opening != null && !isText(h.opening)) problem('opening', 'words, or nothing');
  if (h.agent != null && !isText(h.agent)) problem('agent', 'words, or nothing');

  const base = shown(store, top.n);
  const result = new Map(base.items);
  const items = h.items ?? [];
  const blocks = h.blocks ?? [];
  const seenItems = new Set<string>();

  items.forEach((c, i) => {
    const at = `items[${i}]`;
    if (!isText(c.id) || !BLOCK_ID.test(c.id)) return problem(at, 'which item: an item on the panel, or a new one');
    if (seenItems.has(c.id)) return problem(at, `${nameItem(c.id)} is changed twice; say it once`);
    seenItems.add(c.id);
    if (!said(c.why)) problem(at, 'why: every change says why');
    if (c.title !== undefined && !(said(c.title) && oneLine(c.title))) problem(at, 'title: one line of words');
    if (c.progress !== undefined && !(isText(c.progress) && oneLine(c.progress))) problem(at, 'progress: one line');
    if (c.nextStep !== undefined && !(isText(c.nextStep) && oneLine(c.nextStep))) problem(at, 'next_step: one line');
    if (c.due !== undefined && c.due !== null && !dayOk(c.due)) problem(at, `due: a day as YYYY-MM-DD, or null`);
    if (c.state !== undefined && !(STATES as readonly string[]).includes(c.state)) problem(at, `state: one of ${STATES.join(', ')}`);
    if (c.mergedInto !== undefined && c.mergedInto !== null && !isText(c.mergedInto)) problem(at, 'merged_into: an item');
    const before = base.items.get(c.id) ?? null;
    if (before === null && c.title === undefined) problem(at, 'a new item needs a title'); // and is checked on, so every problem shows at once
    const after: ItemRow = { ...(before ?? { title: '', progress: '', due: null, state: 'open', nextStep: '', mergedInto: null }) };
    for (const f of FIELDS) if (c[f] !== undefined) (after as Record<string, unknown>)[f] = c[f];
    if (after.state !== 'gone' && after.mergedInto !== null) {
      if (c.mergedInto != null) problem(at, 'merged_into: a merged item is gone; give state gone too');
      after.mergedInto = null; // it came back: no longer merged
    }
    if (before !== null && sameRow(before, after)) return problem(at, `changes nothing on ${nameItem(c.id)}; leave it out`);
    result.set(c.id, after);
    review.items.push({ id: c.id, before, after, why: c.why });
  });

  const where = (id: string) => {
    const i = items.findIndex((c) => c.id === id);
    return i >= 0 ? `items[${i}]` : `item ${nameItem(id)}`;
  };
  for (const d of review.items) {
    const m = d.after.mergedInto;
    if (m === null) continue;
    const into = result.get(m);
    if (m === d.id || !into || into.state === 'gone') problem(where(d.id), 'merged_into: an item on the panel, not this one, not gone');
  }

  const resultBlocks = new Map(base.blocks);
  const seenBlocks = new Set<string>();
  blocks.forEach((c, i) => {
    const at = `blocks[${i}]`;
    if (!said(c.why)) problem(at, 'why: every change says why');
    if (!(c.role === null || (ROLES as readonly string[]).includes(c.role))) return problem(at, `role: one of ${ROLES.join(', ')}, or null to take it off`);
    const item = isText(c.item) ? result.get(c.item) : undefined;
    if (!item) return problem(at, 'item: an item on the panel, or one this review adds');
    if (item.state === 'gone' && c.role !== null) return problem(at, `${nameItem(c.item)} is gone; a block can only be taken off it`);
    const b = isText(c.block) ? store.get(c.block) : undefined;
    if (!b || b.spaceId !== store.spaceId) return problem(at, 'block: a block in the notes');
    if (c.role !== null && b.deletedAt !== null) return problem(at, `${nameBlock(c.block)} is deleted; only taking it off is allowed`);
    const k = key(c.item, c.block);
    if (seenBlocks.has(k)) return problem(at, `${nameBlock(c.block)} on ${nameItem(c.item)} twice; say it once`);
    seenBlocks.add(k);
    const before = base.blocks.get(k) ?? null;
    // Step 25: a review may say again what the user's button says (its row is then written too).
    const tied = (c.role === 'start' && base.ties.started.get(c.item) === c.block) || (c.role === 'mention' && !!base.ties.added.get(c.item)?.has(c.block));
    if (before === c.role && !tied) return problem(at, c.role === null ? `${nameBlock(c.block)} is not on ${nameItem(c.item)}` : `changes nothing; leave it out`);
    // Step 25: what the user said with a button stays (ties.ts).
    if (base.ties.started.get(c.item) === c.block && c.role !== 'start') return problem(at, `the user started ${nameItem(c.item)} from ${nameBlock(c.block)} (New item): it stays its start`);
    if (c.role === null && base.ties.added.get(c.item)?.has(c.block)) return problem(at, `the user put ${nameBlock(c.block)} on ${nameItem(c.item)} (Add to item): it stays on it`);
    if (c.role !== null && base.ties.notPart.get(c.item)?.has(c.block)) return problem(at, `the user said ${nameBlock(c.block)} is not part of ${nameItem(c.item)}: it stays off it`);
    resultBlocks.set(k, c.role);
    review.blocks.push({ item: c.item, block: c.block, before, after: c.role, why: c.why });
  });

  // Each item this review touches, as it leaves it: one start block, and a
  // result for one it says is done (decision 8: point at the block that says so).
  const touched = new Set([...review.items.map((d) => d.id), ...review.blocks.map((d) => d.item)]);
  for (const id of touched) {
    const row = result.get(id)!;
    if (row.state === 'gone') continue;
    if (row.title === '') problem(where(id), 'title: the user started this item (New item), or its words were erased, and it has none yet; give it one line');
    let starts = 0;
    let results = 0;
    for (const [k, role] of resultBlocks) {
      if (!k.startsWith(id + ' ')) continue;
      if (role === 'start') starts++;
      if (role === 'result') results++;
    }
    if (starts !== 1) problem(where(id), starts === 0 ? 'no start block: attach the block it started from, role start' : `${starts} start blocks: one only`);
    const was = base.items.get(id)?.state;
    if (row.state === 'done' && was !== 'done' && results === 0) problem(where(id), 'done: attach the block that says so, role result');
  }
  for (const d of review.items) {
    if ((d.after.state === 'done' || d.after.state === 'dropped') && d.after.nextStep !== '') {
      problem(where(d.id), `next_step: ${d.after.state} leaves nothing to do; give "" (it still says: ${d.after.nextStep})`);
    }
  }

  // The user's answers win (decision 7), for as long as they are the newest
  // word: a version that has read one may not go against it either. Going
  // against one takes something they wrote after it, attached to the item
  // as mention or result (in this review or an earlier one; decision 8).
  const said_ = answers(store);
  // Step 25: an item the user started is one: never taken off as a mistake
  // (merged, it goes on in the other), unless they answered 非事项 since.
  for (const d of review.items) {
    if (base.ties.started.has(d.id) && d.after.state === 'gone' && d.after.mergedInto === null && said_.get(d.id)?.answer !== 'not_item') {
      problem(where(d.id), 'state: the user started this item (New item); it is not gone unless they answer not an item. Merge it if it is another item');
    }
  }
  for (const d of review.items) {
    const a = said_.get(d.id);
    if (!a || d.after.state === d.before?.state) continue;
    if (d.after.state === 'gone' && d.after.mergedInto !== null) continue; // merging carries their answers along
    if (d.after.state === ANSWER_STATE[a.answer]) continue;
    let newer = false;
    for (const [k, role] of resultBlocks) {
      if (!k.startsWith(d.id + ' ') || (role !== 'mention' && role !== 'result')) continue;
      if ((store.get(k.slice(d.id.length + 1))?.createdAt ?? 0) > a.createdAt) { newer = true; break; }
    }
    if (newer) continue;
    problem(where(d.id), `the user answered on the panel (block ${nameBlock(a.blockId)}), so the state stays ${ANSWER_STATE[a.answer]}, ` +
      `unless the item has a block they wrote after that answer, attached as mention or result`);
  }
  // Step 25, second round: every block it read is accounted for.
  if (h.unrelated !== undefined) {
    const named = new Set(blocks.map((c) => c.block));
    const off = new Set<string>();
    if (!Array.isArray(h.unrelated)) problem('unrelated', 'a list of blocks');
    else h.unrelated.forEach((b, i) => {
      if (!isText(b) || !BLOCK_ID.test(b) || !store.get(b)) return problem(`unrelated[${i}]`, 'a block');
      const on = [...resultBlocks.entries()].find(([k, role]) => role !== null && k.endsWith(' ' + b));
      if (on) return problem(`unrelated[${i}]`, `${nameBlock(b)} is on ${nameItem(on[0].split(' ')[0]!)}: not unrelated`);
      off.add(b);
    });
    if (Number.isInteger(h.seen) && h.seen >= top.seen && h.seen <= last) {
      const decided = new Set([...base.blocks.keys()].map((k) => k.split(' ')[1]!));
      const missing = toAccount(store, top.seen, h.seen).filter((b) => !named.has(b) && !off.has(b) && !decided.has(b));
      if (missing.length > 0) {
        problem('unrelated', `${missing.length} block${missing.length === 1 ? '' : 's'} it read ${missing.length === 1 ? 'is' : 'are'} on no item and not in unrelated: ` +
          `${missing.map(nameBlock).join(', ')}. Put each on an item (blocks), or name it in unrelated`);
      }
    }
  }
  return review;
}

/**
 * The blocks a review that read the notes from op `from` to op `to` must
 * account for (step 25, second round): those written, changed or restored in
 * between, still in sight, with words, and not the user's own words on an
 * item (an item block, a response, or anything under an item block: the
 * review reads those as the item's), and not a habit or a habit log (step 39:
 * not items, ADR 0006 decision 9), nor a slot block (step 44: a copy of a
 * slot's title; what the user wrote under it is accounted for, ADR 0007
 * decision 9).
 */
export function toAccount(store: Store, from: number, to: number): string[] {
  const ids = store.db.prepare(`SELECT DISTINCT entity_id FROM ops WHERE space_id = ? AND lseq > ? AND lseq <= ? AND entity = 'block'
    AND kind IN ('create', 'update', 'restore') ORDER BY lseq`).all(store.spaceId, from, to) as { entity_id: string }[];
  const out: string[] = [];
  for (const { entity_id: id } of ids) {
    const b = store.get(id);
    if (!b || b.deletedAt !== null || b.kind === 'item' || b.kind === 'response' || b.kind === 'habit' || b.kind === 'habit_log' || b.kind === 'plan_slot' || plainText(b.content).trim() === '') continue; // step 39: habits are not items (ADR 0006)
    const up = store.ancestors(id);
    if (up.some((a) => a.deletedAt !== null || a.kind === 'item')) continue;
    out.push(id);
  }
  return out;
}

/**
 * Hand `h` in: checked again inside one transaction, then written as the next
 * version, or not at all (ReviewError). Returns what was written.
 */
export function handIn(store: Store, h: HandIn, opts: Naming & { now?: number } = {}): Review {
  return store.transaction(() => {
    const review = checkReview(store, h, opts);
    if (review.problems.length > 0) throw new ReviewError(review.problems);
    write(store, review, { opening: h.opening ?? null, agent: h.agent ?? null, now: opts.now ?? Date.now() });
    return review;
  });
}

/**
 * Make the panel look as version `to` did (0: empty), as one more version
 * (ADR 0004: going back never deletes). It has read the notes only as far as
 * `to` had, so the next review reads again from there.
 */
export function goBack(store: Store, to: number, opts: { agent?: string | null; now?: number } = {}): Review {
  return store.transaction(() => {
    const top = newest(store);
    if (!Number.isInteger(to) || to < 0 || to >= top.n) {
      throw new ReviewError([{ at: 'version', what: top.n === 0 ? 'there is no version to go back from' : `a version from 0 to ${top.n - 1}` }]);
    }
    const then = to === 0 ? null : (store.db.prepare('SELECT seen_lseq, opening FROM versions WHERE space_id = ? AND n = ?').get(store.spaceId, to) as { seen_lseq: number; opening: string | null });
    const now = rowsAt(store, top.n);
    const target = rowsAt(store, to);
    const why = `back to version ${to}`;
    const review: Review = { n: top.n + 1, basedOn: top.n, seen: then?.seen_lseq ?? 0, undoes: to + 1, items: [], blocks: [], problems: [] };
    for (const [id, cur] of now.items) {
      const was = target.items.get(id) ?? { ...cur, state: 'gone' as const, mergedInto: null };
      if (!sameRow(cur, was)) review.items.push({ id, before: cur, after: was, why });
    }
    for (const [k, cur] of now.blocks) {
      const was = target.blocks.get(k) ?? null;
      if (cur === was) continue;
      const [item, block] = k.split(' ') as [string, string];
      review.blocks.push({ item, block, before: cur, after: was, why });
    }
    write(store, review, { opening: then?.opening ?? null, agent: opts.agent ?? null, now: opts.now ?? Date.now() });
    return review;
  });
}

function write(store: Store, r: Review, v: { opening: string | null; agent: string | null; now: number }): void {
  store.db.prepare(`INSERT INTO versions (id, space_id, n, based_on, seen_lseq, opening, agent, undoes, item_rows, block_rows, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(uuidv7(v.now), store.spaceId, r.n, r.basedOn === 0 ? null : r.basedOn, r.seen, v.opening, v.agent, r.undoes, r.items.length, r.blocks.length, v.now);
  const item = store.db.prepare(`INSERT INTO items (id, n, space_id, title, progress, due, state, next_step, merged_into, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const d of r.items) {
    const a = d.after;
    item.run(d.id, r.n, store.spaceId, a.title, a.progress, a.due, a.state, a.nextStep, a.mergedInto, d.why);
  }
  const block = store.db.prepare(`INSERT INTO item_blocks (item_id, block_id, n, space_id, role, why) VALUES (?, ?, ?, ?, ?, ?)`);
  for (const d of r.blocks) block.run(d.item, d.block, r.n, store.spaceId, d.after, d.why);
}

/** Every version, newest first: what `wb review list` prints. */
export function versions(store: Store): { n: number; createdAt: number; seen: number; agent: string | null; undoes: number | null; items: number; blocks: number }[] {
  return (store.db.prepare('SELECT * FROM versions WHERE space_id = ? ORDER BY n DESC').all(store.spaceId) as Record<string, unknown>[]).map((v) => ({
    n: v.n as number, createdAt: v.created_at as number, seen: v.seen_lseq as number, agent: (v.agent as string | null) ?? null,
    undoes: (v.undoes as number | null) ?? null, items: v.item_rows as number, blocks: v.block_rows as number,
  }));
}

/** Every item id the panel has ever had: wb names items by their endings, as it does blocks. */
export function itemIds(store: Store): string[] {
  return (store.db.prepare('SELECT DISTINCT id FROM items WHERE space_id = ?').all(store.spaceId) as { id: string }[]).map((r) => r.id);
}

/** How a block changed since a review last read the notes (step 21). */
export type Changed = 'new' | 'changed' | 'moved' | 'restored' | 'deleted';

/**
 * What a review has to read (step 21, ADR 0004 decision 9): the blocks that
 * changed after op `seen` (made, edited, moved, restored, deleted; not
 * folded: that is how the window shows a block), only those still in sight
 * or deleted themselves; the older blocks the changed ones refer to; and
 * the items it touches: an item whose block changed, got something new
 * under it or was referred to, and an item whose item block (or anything
 * under one) changed. Blocks made and deleted since are left out.
 */
export function sinceSeen(store: Store, seen: number, n: number): { changed: Map<string, Changed>; referred: string[]; touched: Set<string> } {
  const ops = store.db.prepare(`SELECT entity_id, kind FROM ops WHERE space_id = ? AND lseq > ? AND entity = 'block' AND kind != 'fold' ORDER BY lseq`)
    .all(store.spaceId, seen) as { entity_id: string; kind: string }[];
  const kinds = new Map<string, Set<string>>();
  for (const o of ops) (kinds.get(o.entity_id) ?? kinds.set(o.entity_id, new Set()).get(o.entity_id)!).add(o.kind);
  const changed = new Map<string, Changed>();
  const blocks = new Map<string, Block>();
  for (const [id, k] of kinds) {
    const b = store.get(id);
    if (!b) continue;
    if (b.deletedAt !== null) {
      if (!k.has('create')) changed.set(id, 'deleted');
      continue;
    }
    const up = store.ancestors(id);
    if (up.some((a) => a.deletedAt !== null)) continue; // out of sight: something above it is deleted
    blocks.set(id, b);
    changed.set(id, k.has('create') ? 'new' : k.has('update') ? 'changed' : k.has('restore') ? 'restored' : 'moved');
  }
  const referred = new Set<string>();
  for (const b of blocks.values()) for (const r of refsOf(b.content)) if (!changed.has(r) && store.get(r)) referred.add(r);

  // Which items these touch: through the blocks the panel counts toward them, and through item blocks.
  const owners = new Map<string, string[]>(); // block → items it counts toward
  for (const [k, role] of rowsAt(store, n).blocks) {
    if (role === null) continue;
    const [item, block] = k.split(' ') as [string, string];
    (owners.get(block) ?? owners.set(block, []).get(block)!).push(item);
  }
  const touched = new Set<string>();
  const touch = (b: Block) => {
    for (const item of owners.get(b.id) ?? []) touched.add(item);
    if (b.kind === 'item') touched.add(b.props.item!);
  };
  for (const id of [...changed.keys(), ...referred]) {
    const b = store.get(id)!;
    touch(b);
    if (changed.get(id) !== 'deleted' && !referred.has(id)) for (const a of store.ancestors(id)) touch(a); // something new under it
  }
  return { changed, referred: [...referred], touched };
}

/**
 * An answer that cannot be written; nothing was. `reason`: `gone`, the item
 * is not on the panel; `changed`, it cannot take this answer now (it is
 * closed, or not done); `day`, a later answer's day is missing or not after
 * today; `start`, the block it started from was deleted; `answer`, no such answer;
 * (steps 24, 25) `words`, a comment with no words; `block`, a block a
 * button cannot be pressed on (deleted, an item block or a response, not
 * on the item for 不属于这件, or its start).
 */
export class RespondError extends Error {
  readonly reason: 'gone' | 'changed' | 'day' | 'start' | 'answer' | 'words' | 'block';
  constructor(reason: RespondError['reason'], message: string) { super(message); this.reason = reason; }
}

/**
 * The user answers an item on the panel (step 23, ADR 0004 decisions 4, 5
 * and 7): their words go into the notes, never onto the panel. Right under
 * an item block at the bottom of the page: the one already there for this
 * item (`made: false`), or a new one, its words a copy of the item's title
 * and holding the item and the block it started from. The item must be on
 * the panel as the user sees it (`shown` at the newest version); `not_done`
 * answers only an item done or dropped; `later` needs a day after today (in
 * the notes' zone); any other only an open item. `words`, why (may be
 * empty): the response's own words, which the page lets the user edit. One
 * transaction: both, or neither.
 */
export function respond(store: Store, r: { item: string; answer: Answer; day?: string; words?: string }, now: number = Date.now()): { itemBlock: Block; response: Block; made: boolean } {
  if (!(ANSWERS as readonly string[]).includes(r.answer)) throw new RespondError('answer', `no such answer: ${r.answer}`);
  return store.transaction(() => {
    const { p, row } = onPanel(store, r.item);
    if (r.answer === 'not_done' ? row.state !== 'done' && row.state !== 'dropped' : row.state !== 'open') {
      throw new RespondError('changed', r.answer === 'not_done' ? 'only an item done or dropped can be answered not done' : `this item is already ${row.state}`);
    }
    if (r.answer === 'later') {
      if (r.day === undefined || !dayOk(r.day)) throw new RespondError('day', 'later needs its day, YYYY-MM-DD');
      if (r.day <= dayKey(now, store.timeZone() ?? 'UTC')) throw new RespondError('day', 'later needs a day after today');
    }
    const { itemBlock, made } = bottomItemBlock(store, p, r.item, now);
    const response = store.add(text((r.words ?? '').trim()), { parent: itemBlock.id, kind: 'response', props: r.answer === 'later' ? { answer: 'later', day: r.day! } : { answer: r.answer }, now });
    return { itemBlock, response, made };
  });
}

// An item on the panel as the user sees it now (not gone), or RespondError('gone').
function onPanel(store: Store, item: string): { p: ReturnType<typeof shown>; row: ItemRow } {
  const p = shown(store, versions(store)[0]?.n ?? 0);
  const row = p.items.get(item);
  if (!row || row.state === 'gone') throw new RespondError('gone', 'this item is not on the panel');
  return { p, row };
}

// The item block at the bottom of the page if it is this item's (`made`:
// false), else a new one there, its words the item's title, holding the item
// and the block it started from, which must be in sight (step 23).
function bottomItemBlock(store: Store, p: ReturnType<typeof shown>, item: string, now: number): { itemBlock: Block; made: boolean } {
  let start: string | null = null;
  for (const [k, role] of p.blocks) if (role === 'start' && k.startsWith(`${item} `)) start = k.slice(item.length + 1);
  const from = start === null ? undefined : store.get(start);
  if (!inSight(store, from)) throw new RespondError('start', 'the block this item started from was deleted');
  const bottom = store.tail(1)[0];
  if (bottom?.kind === 'item' && bottom.props.item === item) return { itemBlock: bottom, made: false };
  return { itemBlock: store.add(text(p.items.get(item)!.title), { kind: 'item', props: { item, start: from.id }, now }), made: true };
}

// A block a button on a block can be pressed on: in sight, and not an item block or a response (those are already the item's).
function pressable(store: Store, id: string): Block {
  const b = store.get(id);
  if (!inSight(store, b) || b.spaceId !== store.spaceId || b.kind === 'item' || b.kind === 'response') throw new RespondError('block', 'not a block this can be done to');
  return b;
}

// A reference to `b`, as the page makes one: its words as a reference shows them (words.ts), and its id.
const refTo = (store: Store, b: Block) => ({ t: shownWords(store, b), r: b.id });

/**
 * The user writes on an item from the panel (step 24, ADR 0004 decision 4:
 * 写一句): `words`, trimmed, never empty, as a block under the item's item
 * block at the bottom of the page (or a new one, as `respond` makes). Their
 * words, which the AI reads; nothing checks what they say.
 */
export function comment(store: Store, r: { item: string; words: string }, now: number = Date.now()): { itemBlock: Block; block: Block; made: boolean } {
  const words = r.words.trim();
  if (words === '') throw new RespondError('words', 'a comment needs words');
  return store.transaction(() => {
    const { p } = onPanel(store, r.item);
    const { itemBlock, made } = bottomItemBlock(store, p, r.item, now);
    return { itemBlock, block: store.add(text(words), { parent: itemBlock.id, now }), made };
  });
}

/**
 * 算进… (step 25, ADR 0004 decision 6): `block` belongs to `item`. Under the
 * item's item block at the bottom of the page, a block that is a reference
 * to it and nothing else (ties.ts): the panel shows it on the item at once,
 * and no review may take it off while that block says so. Refused
 * (`changed`) when the panel already has it on the item.
 */
export function addToItem(store: Store, r: { item: string; block: string }, now: number = Date.now()): { itemBlock: Block; block: Block; made: boolean } {
  return store.transaction(() => {
    const { p } = onPanel(store, r.item);
    const b = pressable(store, r.block);
    if ((p.blocks.get(key(r.item, b.id)) ?? null) !== null) throw new RespondError('changed', 'this block is already on the item');
    const { itemBlock, made } = bottomItemBlock(store, p, r.item, now);
    return { itemBlock, block: store.add({ v: 1, runs: [refTo(store, b)] }, { parent: itemBlock.id, now }), made };
  });
}

/**
 * 不属于这件 (step 25, ADR 0004 decision 6): `block`, on `item` now, is not
 * part of it. Under the item block, as the user would write it: a reference
 * to it, then NOT_PART (ties.ts). The panel takes it off at once; no review
 * may put it back while that block says so. Not the block the item started
 * from (that is 非事项, an answer).
 */
export function notPart(store: Store, r: { item: string; block: string }, now: number = Date.now()): { itemBlock: Block; block: Block; made: boolean } {
  return store.transaction(() => {
    const { p } = onPanel(store, r.item);
    const b = pressable(store, r.block);
    const role = p.blocks.get(key(r.item, b.id)) ?? null;
    if (role === null || role === 'start') throw new RespondError('block', role === null ? 'this block is not on the item' : 'the block this item started from');
    const { itemBlock, made } = bottomItemBlock(store, p, r.item, now);
    return { itemBlock, block: store.add({ v: 1, runs: [refTo(store, b), { t: ` ${NOT_PART}` }] }, { parent: itemBlock.id, now }), made };
  });
}

/**
 * 另起事项 (step 25, ADR 0004 decision 6): a new item, starting at `block`.
 * An item block at the bottom of the page for an item the panel does not
 * have yet (a new id), its words empty until a review gives it a title
 * (the page then copies it, step 23). The panel shows it at once (ties.ts).
 */
export function newItem(store: Store, r: { block: string }, now: number = Date.now()): { itemBlock: Block } {
  return store.transaction(() => {
    const b = pressable(store, r.block);
    return { itemBlock: store.add(text(''), { kind: 'item', props: { item: uuidv7(now), start: b.id }, now }) };
  });
}

/**
 * The user takes an answer back from the panel (step 23, decided at its
 * review): `response`, which must be the item's newest answer (`answers`),
 * is marked withdrawn and stays on the page, struck through. The panel then
 * shows the item as the answer before it, or the review, has it. Refused
 * (`changed`) when that response is not the newest answer any more.
 */
export function withdraw(store: Store, r: { item: string; response: string }, now: number = Date.now()): Block {
  return store.transaction(() => {
    const a = answers(store).get(r.item);
    if (!a || a.blockId !== r.response) throw new RespondError('changed', 'this is not the newest answer on the item');
    return store.withdraw(r.response, store.get(r.response)!.rev, now);
  });
}
