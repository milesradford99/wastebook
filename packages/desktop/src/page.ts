// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { mainline } from './days.ts';
import { BLOCK_ID, NotFoundError, inSight, ownWords, shownWords, dayKey, linkOk, hasMarks, plainText, type Block, type Content, type Kind, type OutlineRow, type Props, type Store } from '@wastebook/core';
import type { Around, BlockType, DayStart, FoldRequest, FoldResult, Found, PageBelow, PageChunk, PageRow, RefTarget } from './rows.ts';
import { subtreeOf } from './renderer/doc.ts'; // pure, no imports at run time: shared with the page

export type { PageBelow, PageChunk, PageRow };

/** A block's kind and props (core) as the page holds them (step 16c). Null: plain text. */
export function typeOf(b: Pick<Block, 'kind' | 'props'>): BlockType | null {
  if (b.kind === 'heading') return { kind: 'heading', level: b.props.level ?? 1 };
  if (b.kind === 'todo') return { kind: 'todo', done: b.props.done === true };
  if (b.kind === 'quote') return { kind: 'quote' };
  if (b.kind === 'image') return { kind: 'image', file: b.props.file!, w: b.props.w!, h: b.props.h! }; // step 18c
  if (b.kind === 'item') return { kind: 'item', item: b.props.item!, start: b.props.start! }; // step 19
  if (b.kind === 'response') return { kind: 'response', answer: b.props.answer!, ...(b.props.day !== undefined ? { day: b.props.day } : {}), ...(b.props.withdrawn ? { withdrawn: true as const } : {}) };
  // Step 40: a habit and one time it was done (step 39).
  if (b.kind === 'habit') return { kind: 'habit', times: b.props.times!, ...(b.props.seconds !== undefined ? { seconds: b.props.seconds } : {}), ...(b.props.amount !== undefined ? { amount: b.props.amount } : {}), ...(b.props.paused ? { paused: true as const } : {}) };
  if (b.kind === 'habit_log') return { kind: 'habit_log', habit: b.props.habit!, day: b.props.day!, by: b.props.by!, ...(b.props.amount !== undefined ? { amount: b.props.amount } : {}) };
  // Step 44: a slot block of a day's plan.
  if (b.kind === 'plan_slot') return { kind: 'plan_slot', day: b.props.day!, ...(b.props.slot !== undefined ? { slot: b.props.slot } : {}), plan: b.props.plan!, ...(b.props.time !== undefined ? { time: b.props.time } : {}) };
  return null;
}

/** The other way: what the page sent, as the store's kind and props. */
export function kindOf(t: BlockType | null): { kind: Kind; props: Props } {
  if (t === null) return { kind: 'text', props: {} };
  if (t.kind === 'heading') return { kind: 'heading', props: { level: t.level } };
  if (t.kind === 'todo') return { kind: 'todo', props: { done: t.done } };
  if (t.kind === 'image') return { kind: 'image', props: { file: t.file, w: t.w, h: t.h } };
  if (t.kind === 'item') return { kind: 'item', props: { item: t.item, start: t.start } };
  if (t.kind === 'response') return { kind: 'response', props: { answer: t.answer, ...(t.day !== undefined ? { day: t.day } : {}), ...(t.withdrawn ? { withdrawn: true as const } : {}) } };
  if (t.kind === 'habit') return { kind: 'habit', props: { times: t.times, ...(t.seconds !== undefined ? { seconds: t.seconds } : {}), ...(t.amount !== undefined ? { amount: t.amount } : {}), ...(t.paused ? { paused: true as const } : {}) } };
  if (t.kind === 'habit_log') return { kind: 'habit_log', props: { habit: t.habit, day: t.day, by: t.by, ...(t.amount !== undefined ? { amount: t.amount } : {}) } };
  if (t.kind === 'plan_slot') return { kind: 'plan_slot', props: { day: t.day, ...(t.slot !== undefined ? { slot: t.slot } : {}), plan: t.plan, ...(t.time !== undefined ? { time: t.time } : {}) } };
  return { kind: t.kind, props: {} };
}

/** How many rows the window gets at a time: at open, and each time it scrolls near the top. */
export const CHUNK_ROWS = 100;

/** A block as the page holds it, `depth` levels in. */
export const toRow = ({ block, depth }: OutlineRow): PageRow => {
  const type = typeOf(block);
  return {
    id: block.id,
    depth,
    text: plainText(block.content),
    ...(hasMarks(block.content) ? { runs: block.content.runs } : {}), // steps 16d, 17: only when there are marks, links or references
    ...(type ? { type } : {}),
    createdAt: block.createdAt,
    rev: block.rev,
    ...(block.collapsed ? { collapsed: true as const } : {}),
  };
};

/** The `limit` rows of the page just above block `id` (null: the bottom of the page). See `Store.rowsBefore`. */
export function pageBefore(store: Store, id: string | null, limit: number): PageChunk {
  const { context, rows, atTop } = store.rowsBefore(id, limit);
  return { context: context.map(toRow), rows: rows.map(toRow), atTop };
}

/** The `limit` rows of the page just below block `id` (null: the top of the page). See `Store.rowsAfter`. */
export function pageAfter(store: Store, id: string | null, limit: number): PageBelow {
  const { parent, rows, atBottom } = store.rowsAfter(id, limit);
  return { parent, rows: rows.map(toRow), atBottom };
}

/** What the page sends to fold or unfold a block. Anything else is refused. */
export function parseFold(v: unknown): FoldRequest {
  const o = v as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new Error('fold: expected { id, collapsed }');
  if (typeof o.id !== 'string' || o.id.length === 0 || o.id.length > 64) throw new Error('fold: id must be a block id');
  if (typeof o.collapsed !== 'boolean') throw new Error('fold: collapsed must be true or false');
  if (o.fit !== undefined && typeof o.fit !== 'boolean') throw new Error('fold: fit must be true or false');
  return { id: o.id, collapsed: o.collapsed, fit: o.fit === true };
}

class TooBig extends Error {}

/**
 * Fold or unfold a block for the page. Unfolding answers with the `limit`
 * rows just below it, which now start with what it holds. With `fit`, if
 * what it holds goes on past those rows, the unfold is undone: nothing is
 * written, not even an op.
 */
export function foldRequest(store: Store, req: { id: string; collapsed: boolean; fit?: boolean }, limit: number = CHUNK_ROWS): FoldResult {
  try {
    return store.transaction(() => {
      store.fold(req.id, req.collapsed);
      if (req.collapsed) return { ok: true as const, below: null };
      const below = pageAfter(store, req.id, limit);
      if (req.fit && !subtreeOf(below, req.id).fits) throw new TooBig();
      return { ok: true as const, below };
    });
  } catch (e) {
    if (e instanceof NotFoundError) return { ok: false, reason: 'gone' };
    if (e instanceof TooBig) return { ok: false, reason: 'big' };
    throw e;
  }
}

/** What the page sends as "read from here": a block id, or null (the bottom, reading up; the top, reading down). Anything else is refused. */
export function parseAnchor(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v === 'string' && v.length > 0 && v.length <= 64) return v;
  throw new Error('expected a block id or null');
}

/** What the page sends as a list of block ids (step 17): at most `max`, each shaped like one. Anything else is refused. */
export function parseIds(v: unknown, max = 1000): string[] {
  if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && BLOCK_ID.test(x))) throw new Error('expected a list of block ids');
  return v as string[];
}

/** What the page sends as one block id (step 17). */
export function parseId(v: unknown): string {
  if (typeof v !== 'string' || !BLOCK_ID.test(v)) throw new Error('expected a block id');
  return v;
}

// Step 25: these three moved to core (words.ts), which now writes a reference itself.
export { inSight, ownWords, shownWords } from '@wastebook/core';

/**
 * The blocks these references point at, as they are now (step 17): what a
 * reference to each shows (`shownWords`), and its own words (`ownWords`: what
 * a reference inside another block shows of it).
 */
export function refTargets(store: Store, ids: string[]): RefTarget[] {
  return ids.map((id) => {
    const b = store.get(id);
    return inSight(store, b) ? { id, text: shownWords(store, b), own: ownWords(b.content) } : { id, text: '', own: '', gone: true as const };
  });
}

/** How many characters of each block it sits in a result shows. */
const PATH_CHARS = 24;

// Its words as a reference to it would show them (a new reference copies
// them), and the blocks it sits in, outermost first, each by its own words.
// `foundUnder` takes those blocks already read (the panel, step 22).
export const found = (store: Store) => (b: Block): Found => foundUnder(store)(b, store.ancestors(b.id));
export const foundUnder = (store: Store) => (b: Block, above: Block[]): Found => {
  const path = above.map((a) => {
    const w = ownWords(a.content).replaceAll('\n', ' ');
    return [...w].length > PATH_CHARS ? [...w].slice(0, PATH_CHARS).join('') + '…' : w;
  });
  return { id: b.id, text: shownWords(store, b), createdAt: b.createdAt, ...(path.length ? { path } : {}) };
};

/** How many blocks the `((` box offers at most (step 17). */
export const SEARCH_ROWS = 8;
/** The most a search may ask for (the search box, step 18). */
export const SEARCH_MAX = 50;
/** How many of the newest matches are read to put own-word matches first (step 18). */
const SEARCH_POOL = 300;

/**
 * Blocks for the `((` box and the search box: `Store.search`, then (step 18)
 * blocks whose own words hold every word searched for, newest first, before
 * blocks found only through the words a reference in them copies. Among the
 * newest `SEARCH_POOL` matches. A query over 200 characters, or a limit that
 * is not 1 to `SEARCH_MAX`, is refused.
 */
export function searchBlocks(store: Store, query: unknown, limit: unknown = SEARCH_ROWS): Found[] {
  if (typeof query !== 'string' || query.length > 200) throw new Error('expected a search query');
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > SEARCH_MAX) throw new Error('expected a number of results');
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
  const pool = store.search(query, SEARCH_POOL);
  const ownHas = (b: Block) => { const own = ownWords(b.content).toLowerCase(); return words.every((w) => own.includes(w)); };
  return [...pool.filter(ownHas), ...pool.filter((b) => !ownHas(b))].slice(0, limit as number).map(found(store));
}

/** The blocks that refer to block `id` (step 17), newest first. */
export function referrersOf(store: Store, id: string, limit = 50): Found[] {
  return store.referrers(id, limit).map(found(store));
}

/** How many blocks refer to each of these (step 17); blocks nothing refers to are left out. */
export function refCounts(store: Store, ids: string[]): [string, number][] {
  return [...store.refCounts(ids)];
}

/**
 * The page around block `id`, to jump there (step 17): `limit` rows at most,
 * half above it. Folded blocks it sits in are unfolded first (each its own
 * fold op, as if unfolded by hand), so it is on the page.
 */
export function pageAround(store: Store, id: string, limit: number = CHUNK_ROWS): Around {
  try {
    return store.transaction(() => {
      const self = store.get(id);
      if (!inSight(store, self)) throw new NotFoundError(`block ${id}`);
      const up = store.ancestors(id);
      for (const a of up) if (a.collapsed) store.fold(a.id, false);
      const half = Math.floor(limit / 2);
      const before = store.rowsBefore(id, half);
      const after = store.rowsAfter(id, limit - half - 1);
      return {
        ok: true as const,
        context: before.context.map(toRow),
        rows: [...before.rows, { block: store.get(id)!, depth: up.length }, ...after.rows].map(toRow),
        atTop: before.atTop,
        atBottom: after.atBottom,
      };
    });
  } catch (e) {
    if (e instanceof NotFoundError) return { ok: false };
    throw e;
  }
}

/**
 * Open a link from the page (step 17) outside the app: only an http, https or
 * mailto address (`linkOk`, the same check the content had when it was
 * stored), checked again here because the page is not trusted. Never in this
 * window, never another app's scheme. True if it was opened.
 */
export async function openLink(url: unknown, open: (url: string) => void | Promise<void>): Promise<boolean> {
  if (!linkOk(url)) return false;
  await open(url);
  return true;
}

/**
 * Where each day starts, top to bottom (step 18c, the day rail): the same
 * rule as the page's day headers, the first block of each day on the page's
 * line of days (`mainline`, days.ts: the longest run of top-level blocks that
 * never goes back a day). A block written on another day and put among
 * others (found in 0.18.3: today's line in the middle of yesterday) is off
 * that line and starts no day; so each day is listed once. Days are read in
 * `zone`, a quarter hour at a time: every zone's offset is a whole number of
 * quarter hours, so all the moments in one quarter fall on one day.
 */
export function dayStarts(store: Store, zone: string): DayStart[] {
  const quarter = new Map<number, string>();
  const tops = store.topTimes();
  const days = tops.map((b) => {
    const q = Math.floor(b.createdAt / 900_000);
    let day = quarter.get(q);
    if (day === undefined) { day = dayKey(b.createdAt, zone); quarter.set(q, day); }
    return day;
  });
  const on = mainline(days);
  const out: DayStart[] = [];
  let last = '';
  tops.forEach((b, i) => {
    if (!on[i] || days[i] === last) return;
    out.push({ day: days[i]!, id: b.id });
    last = days[i]!;
  });
  return out;
}
