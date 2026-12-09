// The panel in the window (step 22, ADR 0004): read only. What the newest
// review wrote, with the user's newest answers laid over it (core's `shown`),
// those a review closed, for three days; and the to-dos not ticked, each
// with what the page needs to show where it came from. The page asks once, then gets it again whenever it changes
// (`watchPanel`): a review handed in by Claude Code through wb, an answer,
// a to-do ticked, a new day.
import { ANSWER_STATE, ANSWERS, answers, dayKey, respond, RespondError, shown, versions, withdraw, type Block, type Store } from '@wastebook/core';
import { foundUnder, toRow } from './page.ts';
import { WORDS_MAX, type AnswerRequest, type AnswerResult, type Found, type Panel, type PanelItem, type WithdrawResult } from './rows.ts';

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY); // YYYY-MM-DD parse as UTC midnight

// The newest block written among these, or under them, still on the page.
// Seeded through the ids (their unique index) and walked down through
// blocks_live_siblings (space, parent): never a scan of the page. CROSS JOIN
// and the + keep SQLite to that order (left alone, it scanned the space).
const LAST_SQL = `WITH RECURSIVE t(id, created_at) AS (
  SELECT b.id, b.created_at FROM json_each(?2) j CROSS JOIN blocks b ON b.id = j.value WHERE +b.space_id = ?1 AND b.deleted_at IS NULL
  UNION ALL SELECT b.id, b.created_at FROM t CROSS JOIN blocks b ON b.space_id = ?1 AND b.parent_id = t.id WHERE b.deleted_at IS NULL
) SELECT max(created_at) AS last FROM t`;
// How an item's state went, version by version: when a review closed it.
const STATES_SQL = `SELECT n, state FROM items WHERE space_id = ? AND id = ? AND n <= ? ORDER BY n`;
/** Days a review's done or dropped stays on the panel: the day it judged so, and two more (ADR 0004: "刚办完的，留几天"). */
export const CLOSED_DAYS = 3;
const TODOS_SQL = `SELECT id FROM blocks WHERE space_id = ? AND kind = 'todo' AND deleted_at IS NULL
  AND json_extract(props, '$.done') = 0 ORDER BY created_at DESC, rid DESC`;

export function readPanel(store: Store, now = Date.now()): Panel {
  const zone = store.timeZone()!;
  const today = dayKey(now, zone);
  const n = versions(store)[0]?.n ?? 0;
  const p = shown(store, n);
  const said = answers(store);
  const look = foundUnder(store);
  // A block as search shows it, or null when it or a block it sits in is
  // deleted: its ancestors read once for both. `shownToo`: the blocks the
  // panel shows with it (an item's): its path starts under the deepest of
  // them it sits in, so the same words are not shown twice.
  const see = (b: Block | undefined, shownToo?: ReadonlySet<string>): Found | null => {
    if (b === undefined || b.deletedAt !== null) return null;
    const above = store.ancestors(b.id);
    if (!above.every((a) => a.deletedAt === null)) return null;
    const cut = shownToo ? above.findLastIndex((a) => shownToo.has(a.id)) : -1;
    return look(b, above.slice(cut + 1));
  };

  // Each item's blocks, by role.
  const held = new Map<string, { start: string | null; after: string[]; results: string[] }>();
  for (const [k, role] of p.blocks) {
    if (role === null) continue;
    const [item, block] = k.split(' ') as [string, string];
    const h = held.get(item) ?? { start: null, after: [], results: [] };
    if (role === 'start') h.start = block;
    else h.after.push(block);
    if (role === 'result') h.results.push(block);
    held.set(item, h);
  }
  const madeAt = new Map(versions(store).map((v) => [v.n, v.createdAt]));

  const open: PanelItem[] = [];
  const later: PanelItem[] = [];
  const closed: PanelItem[] = [];
  const onPanel = new Set<string>(); // blocks an item on the panel holds
  for (const [id, row] of p.items) {
    // Step 23 (decided at its review): the user's newest answer, and whether
    // it still decides how the item shows (no review has read it yet).
    const a = said.get(id);
    const ruling = a !== undefined && p.ruling.get(id)?.blockId === a.blockId;
    // Closed by the user's own newest answer (done, drop, not an item), read by a review or not.
    const yours = a !== undefined && a.answer !== 'later' && a.answer !== 'not_done' && ANSWER_STATE[a.answer] === row.state;
    if (row.state === 'gone' && !(yours && ruling)) continue; // not an item, once a review has read it: off
    if (row.state !== 'open') {
      // Closed: shown three days from the day it was, the user's answer's or
      // else the review's that closed it (the first of the closed run its state ends in).
      let day: string;
      if (yours) day = dayKey(a.createdAt, zone);
      else {
        let at = 0;
        for (const r of store.db.prepare(STATES_SQL).all(store.spaceId, id, n) as { n: number; state: string }[]) at = r.state === row.state ? (at || r.n) : 0;
        day = dayKey(madeAt.get(at) ?? 0, zone);
      }
      if (daysBetween(day, today) >= CLOSED_DAYS) continue;
      const res = held.get(id)?.results ?? [];
      const from = held.get(id)?.start;
      // Taken back (撤回) while it still decides; once a review has read it, 还没完 as against a review.
      const can = !ruling && row.state !== 'gone' && from && see(store.get(from)) ? ['not_done' as const] : [];
      const results = res.map((b) => see(store.get(b), new Set(res))).filter((f) => f !== null);
      // The user's own words on it, if any: their answer's.
      const said_ = yours ? store.get(a.blockId) : undefined;
      const why = said_ ? see(said_, new Set([said_.parentId!])) : null; // its path starts under its item block: the title says that
      if (why && why.text.trim() !== '') results.push(why);
      results.sort((x, y) => x.createdAt - y.createdAt);
      // Done with: no longer due, and only the blocks that say so.
      closed.push({
        id, title: row.title, progress: row.progress, due: null, start: null, after: results, quiet: 0,
        closed: { state: row.state, day, by: yours ? 'you' : 'review', ...(yours ? { at: a.blockId } : {}) }, can, mine: ruling ? a.blockId : null,
      });
      continue;
    }
    if (row.state !== 'open') continue;
    const h = held.get(id) ?? { start: null, after: [], results: [] };
    const startBlock = h.start === null ? undefined : store.get(h.start);
    const start = startBlock === undefined ? null : see(startBlock) ?? { ...look(startBlock, store.ancestors(startBlock.id)), gone: true as const };
    const ids = [h.start, ...h.after].filter((b): b is string => b !== null);
    const mine = new Set(ids);
    const after = h.after.map((b) => see(store.get(b), mine)).filter((f) => f !== null).sort((a, b) => a.createdAt - b.createdAt);
    for (const b of ids) onPanel.add(b);
    const last = (store.db.prepare(LAST_SQL).get(store.spaceId, JSON.stringify(ids)) as { last: number | null }).last
      ?? Math.max(0, ...ids.map((b) => store.get(b)?.createdAt ?? 0));
    const item: PanelItem = {
      id, title: row.title, progress: row.progress, due: row.due, start, after, quiet: last ? Math.max(0, daysBetween(dayKey(last, zone), today)) : 0,
      can: start && !('gone' in start) ? ['done', 'later', 'drop', 'not_item'] : [],
      mine: ruling ? a.blockId : null, // a not done no review has read yet
    };
    if (a?.answer === 'later' && a.day !== null && a.day > today) later.push({ ...item, back: a.day, mine: a.blockId });
    else open.push(item);
  }
  // Due first, soonest first; then in the order they came onto the panel (ids are time-ordered).
  open.sort((a, b) => (a.due ?? '9') < (b.due ?? '9') ? -1 : (a.due ?? '9') > (b.due ?? '9') ? 1 : a.id < b.id ? -1 : 1);
  later.sort((a, b) => (a.back! < b.back! ? -1 : a.back! > b.back! ? 1 : a.id < b.id ? -1 : 1));
  closed.sort((a, b) => (a.closed!.day > b.closed!.day ? -1 : a.closed!.day < b.closed!.day ? 1 : a.id < b.id ? -1 : 1));

  const todos: Found[] = [];
  for (const { id } of store.db.prepare(TODOS_SQL).all(store.spaceId) as { id: string }[]) {
    if (onPanel.has(id)) continue;
    const f = see(store.get(id));
    if (f) todos.push(f);
  }
  return { version: n, open, later, closed, todos };
}

/**
 * Each of these items' titles as the panel has them now (step 23): what
 * their item blocks' words copy. An item off the panel keeps the title it
 * had last; one the panel never had is left out.
 */
export function itemTitles(store: Store, ids: string[]): [string, string][] {
  const items = shown(store, versions(store)[0]?.n ?? 0).items;
  return ids.flatMap((id) => { const t = items.get(id)?.title; return t ? [[id, t] as [string, string]] : []; });
}

/**
 * Write the answer the page sent (step 23, core's `respond`): an item block
 * at the bottom of the page with the response under it, or the response
 * under the item block already there. Anything but an answer core knows, for
 * an item id, with a day only for later, is refused before the store sees it.
 */
export function answerItem(store: Store, req: unknown, now = Date.now()): Omit<Extract<AnswerResult, { ok: true }>, 'panel'> | Extract<AnswerResult, { ok: false }> {
  const r = req as { item?: unknown; answer?: unknown; day?: unknown; words?: unknown } | null;
  if (typeof r !== 'object' || r === null || typeof r.item !== 'string' || !(ANSWERS as readonly unknown[]).includes(r.answer)
    || (r.answer === 'later' ? typeof r.day !== 'string' : r.day !== undefined)
    || (r.words !== undefined && (typeof r.words !== 'string' || r.words.length > WORDS_MAX))
    || Object.keys(r).some((k) => !['item', 'answer', 'day', 'words'].includes(k))) {
    return { ok: false, reason: 'answer' };
  }
  try {
    const { itemBlock, response, made } = respond(store, {
      item: r.item, answer: r.answer as AnswerRequest['answer'], ...(r.answer === 'later' ? { day: r.day as string } : {}), ...(r.words !== undefined ? { words: r.words as string } : {}),
    }, now);
    return made
      ? { ok: true, parent: null, rows: [toRow({ block: itemBlock, depth: 0 }), toRow({ block: response, depth: 1 })] }
      : { ok: true, parent: itemBlock.id, rows: [toRow({ block: response, depth: 1 })] };
  } catch (e) {
    if (e instanceof RespondError) return { ok: false, reason: e.reason };
    throw e;
  }
}

/**
 * Take an answer back the page sent (step 23, decided at its review; core's
 * `withdraw`): the response stays, marked withdrawn. Only `{ item, response }`,
 * two ids; the response must still be the item's newest answer.
 */
export function withdrawItem(store: Store, req: unknown, now = Date.now()): Omit<Extract<WithdrawResult, { ok: true }>, 'panel'> | Extract<WithdrawResult, { ok: false }> {
  const r = req as { item?: unknown; response?: unknown } | null;
  if (typeof r !== 'object' || r === null || typeof r.item !== 'string' || typeof r.response !== 'string' || Object.keys(r).length !== 2) return { ok: false, reason: 'answer' };
  try {
    const b = withdraw(store, { item: r.item, response: r.response }, now);
    return { ok: true, row: toRow({ block: b, depth: store.ancestors(b.id).length }) };
  } catch (e) {
    if (e instanceof RespondError) return { ok: false, reason: 'changed' };
    throw e;
  }
}

/**
 * Tell `send` the panel whenever it may have changed: a new version of the
 * panel (a review handed in through wb, from another process), a new op in
 * the notes (an answer, a to-do ticked), a new day (an item asked to come
 * back today; how many days since). Looked at every `every` ms, which costs
 * two indexed lookups. A new version or day is read at once; ops only once
 * none came in for a whole look, so the panel is never read again between
 * keystrokes (27 ms after a year of notes, step 22). Sent only if it
 * differs from what was sent last.
 */
export function watchPanel(store: Store, send: (p: Panel) => void, every = 2000): { read(): Panel; stop(): void } {
  let read_ = { n: -1, l: -1, day: '' }; // what the panel sent last was read at
  let typing = -1; // the newest op seen while ops were still coming in
  let last = '';
  const now_ = (now: number) => ({
    n: (store.db.prepare('SELECT coalesce(max(n), 0) AS n FROM versions WHERE space_id = ?').get(store.spaceId) as { n: number }).n,
    l: (store.db.prepare('SELECT coalesce(max(lseq), 0) AS l FROM ops WHERE space_id = ?').get(store.spaceId) as { l: number }).l,
    day: dayKey(now, store.timeZone()!),
  });
  const read = (): Panel => {
    const now = Date.now();
    read_ = now_(now);
    typing = -1;
    const p = readPanel(store, now);
    last = JSON.stringify(p);
    return p;
  };
  const tick = () => {
    const m = now_(Date.now());
    if (m.n === read_.n && m.day === read_.day) {
      if (m.l === read_.l) return;
      if (m.l !== typing) { typing = m.l; return; } // still writing: look again next time
    }
    const before = last;
    const p = read();
    if (last !== before) send(p);
  };
  const timer = setInterval(() => { try { tick(); } catch { /* the database is closing; the next tick tries again */ } }, every);
  timer.unref();
  return { read, stop: () => clearInterval(timer) };
}
