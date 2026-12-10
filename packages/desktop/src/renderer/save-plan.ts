// Page side of saving: compare the editor's rows with what is known to be in
// the database, and list the changes that make the database match, in page
// order. Pure functions with no DOM, so tests run them in plain Node against a
// real Store.
import type { BlockType, PageBelow, PageChunk, PageRow, Ref, Run, SaveBatch, SaveOp, SaveResult, WirePlace } from '../rows.ts';
import { sameRuns, sameType, type EditorRow } from './doc.ts';

/** A row as the editor holds it. A block with no id has not been saved yet; a stub is a block whose line is not loaded. */
export type DocRow = EditorRow;

type SavedBlock = { parent: string | null; text: string; runs?: Run[]; type: BlockType | null; rev: number; deleted: boolean };

/**
 * What the database holds for the blocks this page has loaded: each block's
 * parent, text (and its marks), type (null: plain text) and rev, and the order of the loaded children under each
 * parent (null = top level). Deleted blocks stay listed, so undo can restore them.
 */
export type Saved = { blocks: Map<string, SavedBlock>; kids: Map<string | null, string[]> };

export type Plan = {
  batch: SaveBatch;
  /** For each op, the page row it is about (-1 for a delete: that row is gone). */
  opRows: number[];
};

/** What is saved, for rows read from the database in page order (stubs first: they are rows too). */
export function savedFrom(rows: PageRow[]): Saved {
  return withChunk({ blocks: new Map(), kids: new Map() }, { context: [], rows, atTop: true });
}

/**
 * Add a chunk loaded from above what the page holds. Its blocks come before
 * the ones already loaded under the same parent. For a stub it opens, the
 * chunk's text and rev are what the page now shows, so they replace what was
 * known (the line may have been changed elsewhere while it was a stub).
 */
export function withChunk(saved: Saved, chunk: PageChunk): Saved {
  const blocks = new Map(saved.blocks);
  const kids = new Map([...saved.kids].map(([p, l]) => [p, [...l]]));
  const fresh = new Map<string | null, string[]>();
  const open: string[] = [];
  for (const r of [...chunk.context, ...chunk.rows]) {
    const parent = r.depth === 0 ? null : open[r.depth - 1]!;
    open[r.depth] = r.id;
    open.length = r.depth + 1;
    blocks.set(r.id, { parent, text: r.text, ...(r.runs ? { runs: r.runs } : {}), type: r.type ?? null, rev: r.rev, deleted: false });
    listOf(fresh, parent).push(r.id);
  }
  for (const [p, list] of fresh) {
    const old = kids.get(p) ?? [];
    const known = new Set(old);
    kids.set(p, [...list.filter((id) => !known.has(id)), ...old]);
  }
  return { blocks, kids };
}

/**
 * Add a chunk loaded from below what the page holds. `chain` is the bottom
 * edge of the page before it went in (`tailChain`): the last row and the
 * blocks it sits in, outermost first. Its rows come after the ones already
 * loaded under the same parent.
 */
export function withBelow(saved: Saved, chunk: PageBelow, chain: string[]): Saved {
  const blocks = new Map(saved.blocks);
  const kids = new Map([...saved.kids].map(([p, l]) => [p, [...l]]));
  const open: string[] = [...chain];
  for (const r of chunk.rows) {
    const parent = r.depth === 0 ? null : open[r.depth - 1]!;
    open[r.depth] = r.id;
    open.length = r.depth + 1;
    blocks.set(r.id, { parent, text: r.text, ...(r.runs ? { runs: r.runs } : {}), type: r.type ?? null, rev: r.rev, deleted: false });
    const list = listOf(kids, parent);
    if (!list.includes(r.id)) list.push(r.id);
  }
  return { blocks, kids };
}

/**
 * Blocks that left the page by unloading: the page no longer knows them, so
 * the next save leaves them alone. Without this, a save would take them for
 * blocks you deleted.
 */
/**
 * A block main changed on its own (step 23: a response taken back on the
 * panel): its type and rev as they are now; its words and place as saved. A
 * block the page has not loaded is left alone.
 */
export function withChanged(saved: Saved, id: string, type: BlockType | null, rev: number): Saved {
  const b = saved.blocks.get(id);
  if (!b) return saved;
  const blocks = new Map(saved.blocks);
  blocks.set(id, { ...b, type, rev });
  return { blocks, kids: saved.kids };
}

export function forget(saved: Saved, gone: Set<string>): Saved {
  const blocks = new Map([...saved.blocks].filter(([id]) => !gone.has(id)));
  const kids = new Map<string | null, string[]>();
  for (const [p, list] of saved.kids) if (p === null || !gone.has(p)) kids.set(p, list.filter((id) => !gone.has(id)));
  return { blocks, kids };
}

export function planSave(saved: Saved, rows: DocRow[]): Plan {
  // Which rows are blocks the database knows. An id seen twice, or one this
  // page never loaded, is treated as new: no two rows may write one block.
  const ids: (string | null)[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const id = r.blockId !== null && !seen.has(r.blockId) && saved.blocks.has(r.blockId) ? r.blockId : null;
    if (id !== null) seen.add(id);
    ids.push(id);
  }
  // The database lets nothing inside a deleted block be changed, restored or
  // moved. So a block on the page that, in the database, sits inside a
  // deleted block the page is not bringing back (undo can do this) is saved
  // as a new block; the old one stays where it was, hidden or in the trash.
  // Repeat until settled: turning one row into a new block can do the same to
  // the blocks that were inside it.
  const savedAncestors = (id: string): string[] => {
    const out: string[] = [];
    for (let p = saved.blocks.get(id)!.parent; p !== null; p = saved.blocks.get(p)?.parent ?? null) out.push(p);
    return out;
  };
  for (let changed = true; changed;) {
    changed = false;
    const onPage = new Set(ids.filter((id): id is string => id !== null));
    ids.forEach((id, i) => {
      if (id === null) return;
      if (savedAncestors(id).some((a) => saved.blocks.get(a)?.deleted && !onPage.has(a))) { ids[i] = null; changed = true; }
    });
  }

  const parentOf: number[] = []; // row index of each row's parent, -1 = top level
  const open: number[] = [];
  rows.forEach((r, i) => {
    parentOf.push(r.depth === 0 ? -1 : open[r.depth - 1]!);
    open[r.depth] = i;
    open.length = r.depth + 1;
  });

  // A new block is saved even while empty (step 25c): unsaved, it was gone
  // once the page let go of it (folded, jumped away from, closed). Except the
  // empty top-level lines the page ends with: those are only where you write
  // next, saved once something is written, so a line left there overnight is
  // dated the day it was written. An image is never empty: its caption may be.
  const keep = rows.map(() => true);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (ids[i] !== null || r.depth > 0 || r.text !== '' || r.type?.kind === 'image') break;
    keep[i] = false;
  }

  const ref = (i: number): Ref => ids[i] ?? `new:${i}`;
  const parentRef = (i: number): Ref | null => (parentOf[i]! < 0 ? null : ref(parentOf[i]!));

  const siblings = new Map<number, number[]>(); // parent row → kept children in page order
  rows.forEach((_, i) => { if (keep[i]) listOf(siblings, parentOf[i]!).push(i); });

  // Blocks that stay where they are: known, live, under the same parent as
  // before, and in the longest run that keeps their saved order. Everything
  // else under that parent is moved (or added) next to them.
  const stays = new Set<number>();
  for (const [p, members] of siblings) {
    const pRef = p < 0 ? null : ref(p);
    const at = new Map((saved.kids.get(pRef) ?? []).map((id, k) => [id, k]));
    const candidates = members.filter((i) => {
      const s = ids[i] === null ? undefined : saved.blocks.get(ids[i]!);
      return s !== undefined && !s.deleted && s.parent === pRef && at.has(ids[i]!);
    });
    for (const i of longestIncreasing(candidates, (i) => at.get(ids[i]!)!)) stays.add(i);
  }

  // Where a moved or new block goes. Rows are handled in page order, so the
  // block above it, and its parent, are already where they belong.
  const placeOf = (i: number): WirePlace => {
    const sibs = siblings.get(parentOf[i]!)!;
    const k = sibs.indexOf(i);
    if (k > 0) return { after: ref(sibs[k - 1]!) };
    const anchor = sibs.slice(k + 1).find((j) => stays.has(j));
    if (anchor !== undefined) return { before: ref(anchor) };
    return { parent: parentRef(i) };
  };

  const ops: SaveOp[] = [];
  const opRows: number[] = [];
  const push = (op: SaveOp, row: number) => { ops.push(op); opRows.push(row); };
  // Restores first, outermost first: a block comes back where it was, inside
  // its old parent, so that parent must be back already. Moves follow.
  rows.map((_, i) => i)
    .filter((i) => keep[i] && ids[i] !== null && saved.blocks.get(ids[i]!)!.deleted)
    .sort((a, b) => savedAncestors(ids[a]!).length - savedAncestors(ids[b]!).length)
    .forEach((i) => push({ kind: 'restore', id: ids[i]!, rev: saved.blocks.get(ids[i]!)!.rev }, i));
  rows.forEach((r, i) => {
    if (!keep[i] || r.stub) return; // a stub's line is not on the page: nothing to save
    const id = ids[i] ?? null;
    if (id === null) return push({ kind: 'add', key: `new:${i}`, text: r.text, ...(r.runs ? { runs: r.runs } : {}), place: placeOf(i), ...(r.type ? { type: r.type } : {}) }, i);
    const s = saved.blocks.get(id)!;
    if (s.deleted || !stays.has(i)) push({ kind: 'move', id, rev: s.rev, place: placeOf(i) }, i);
    // The content (its words and marks, step 16d) and the type (step 16c)
    // change in one edit: one op, one rev. Content goes whole: the text,
    // and its runs if any of it has marks.
    const text = r.text !== s.text || !sameRuns(r.runs, s.runs);
    const type = !sameType(r.type ?? null, s.type);
    if (text || type) {
      push({ kind: 'edit', id, rev: s.rev, ...(text ? { text: r.text, ...(r.runs ? { runs: r.runs } : {}) } : {}), ...(type ? { type: r.type ?? null } : {}) }, i);
    }
  });

  // Blocks gone from the page. Last, so anything moved out from under them has
  // moved first. A block whose parent is also gone goes with its parent. A
  // block inside a deleted one is not gone, only hidden with it, unless this
  // batch restores that one: restoring brings back everything inside it, so
  // whatever the page no longer shows in there must be deleted on its own.
  const present = new Set(ids.filter((id, i): id is string => id !== null && keep[i]!));
  const hidden = (id: string): boolean => {
    for (let p = saved.blocks.get(id)?.parent ?? null; p !== null; p = saved.blocks.get(p)?.parent ?? null) {
      if (saved.blocks.get(p)?.deleted && !present.has(p)) return true;
    }
    return false;
  };
  const gone = (id: string) => { const s = saved.blocks.get(id); return s !== undefined && !s.deleted && !present.has(id) && !hidden(id); };
  for (const [id, s] of saved.blocks) {
    if (!gone(id)) continue;
    if (s.parent !== null && gone(s.parent)) continue;
    push({ kind: 'delete', id, rev: s.rev }, -1);
  }
  return { batch: { ops }, opRows };
}

export type AfterSave = {
  saved: Saved;
  /** Rows that became new blocks: row index → the id and time they got. */
  created: Map<number, { id: string; createdAt: number }>;
  /** Rows whose change was not saved (changed or deleted somewhere else). */
  failedRows: number[];
  /** A delete that was not saved, or the whole save failing, also shows here. */
  problems: number;
  error: string | null;
};

/** Update what is known to be saved with what the save actually did. */
export function afterSave(saved: Saved, plan: Plan, result: SaveResult): AfterSave {
  if (!result.ok) return { saved, created: new Map(), failedRows: [], problems: plan.batch.ops.length, error: result.error };
  const blocks = new Map([...saved.blocks].map(([id, b]) => [id, { ...b }]));
  const kids = new Map([...saved.kids].map(([p, l]) => [p, [...l]]));
  const newIds = new Map(result.created.map((c) => [c.key, c]));
  const failed = new Set(result.failed.map((f) => f.op));
  const resolve = (ref: Ref) => (ref.startsWith('new:') ? newIds.get(ref)!.id : ref);
  const unlist = (id: string) => {
    const list = kids.get(blocks.get(id)!.parent);
    const k = list?.indexOf(id) ?? -1;
    if (k >= 0) list!.splice(k, 1);
  };
  const place = (id: string, p: WirePlace) => {
    if ('parent' in p) {
      const parent = p.parent === null ? null : resolve(p.parent);
      blocks.get(id)!.parent = parent;
      listOf(kids, parent).push(id);
      return;
    }
    const anchor = resolve('after' in p ? p.after : p.before);
    const parent = blocks.get(anchor)!.parent;
    blocks.get(id)!.parent = parent;
    const list = listOf(kids, parent);
    list.splice(list.indexOf(anchor) + ('after' in p ? 1 : 0), 0, id);
  };

  plan.batch.ops.forEach((op, i) => {
    if (failed.has(i)) return;
    if (op.kind === 'add') {
      const id = newIds.get(op.key)!.id;
      blocks.set(id, { parent: null, text: op.text, ...(op.runs ? { runs: op.runs } : {}), type: op.type ?? null, rev: 1, deleted: false });
      place(id, op.place);
    } else if (op.kind === 'restore') {
      blocks.get(op.id)!.deleted = false; // listed again by the move that always follows a restore
    } else if (op.kind === 'move') {
      unlist(op.id);
      place(op.id, op.place);
    } else if (op.kind === 'edit') {
      const b = blocks.get(op.id)!;
      if (op.text !== undefined) { b.text = op.text; if (op.runs) b.runs = op.runs; else delete b.runs; }
      if (op.type !== undefined) b.type = op.type;
    } else {
      unlist(op.id);
      blocks.get(op.id)!.deleted = true;
    }
  });
  for (const [id, rev] of result.revs) { const b = blocks.get(id); if (b) b.rev = rev; }

  const created = new Map<number, { id: string; createdAt: number }>();
  for (const c of result.created) created.set(Number(c.key.slice('new:'.length)), { id: c.id, createdAt: c.createdAt });
  const failedRows = [...new Set(result.failed.map((f) => plan.opRows[f.op]!).filter((r) => r >= 0))].sort((a, b) => a - b);
  const problems = result.failed.filter((f) => plan.opRows[f.op]! < 0).length;
  return { saved: { blocks, kids }, created, failedRows, problems, error: null };
}

function listOf<K, V>(m: Map<K, V[]>, k: K): V[] {
  let l = m.get(k);
  if (!l) m.set(k, (l = []));
  return l;
}

/** The longest subsequence of `items` whose values increase (patience sorting). */
function longestIncreasing<T>(items: T[], value: (t: T) => number): T[] {
  const tails: number[] = []; // tails[len] = index into items of the smallest tail of a run of length len+1
  const prev: number[] = items.map(() => -1);
  items.forEach((item, i) => {
    const v = value(item);
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (value(items[tails[mid]!]!) < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  });
  const out: T[] = [];
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.push(items[i]!);
  return out.reverse();
}
