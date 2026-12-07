// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { NotFoundError, hasMarks, plainText, type Block, type Kind, type OutlineRow, type Props, type Store } from '@wastebook/core';
import type { BlockType, FoldRequest, FoldResult, PageBelow, PageChunk, PageRow } from './rows.ts';
import { subtreeOf } from './renderer/doc.ts'; // pure, no imports at run time: shared with the page

export type { PageBelow, PageChunk, PageRow };

/** A block's kind and props (core) as the page holds them (step 16c). Null: plain text. */
export function typeOf(b: Pick<Block, 'kind' | 'props'>): BlockType | null {
  if (b.kind === 'heading') return { kind: 'heading', level: b.props.level ?? 1 };
  if (b.kind === 'todo') return { kind: 'todo', done: b.props.done === true };
  if (b.kind === 'quote') return { kind: 'quote' };
  return null;
}

/** The other way: what the page sent, as the store's kind and props. */
export function kindOf(t: BlockType | null): { kind: Kind; props: Props } {
  if (t === null) return { kind: 'text', props: {} };
  if (t.kind === 'heading') return { kind: 'heading', props: { level: t.level } };
  if (t.kind === 'todo') return { kind: 'todo', props: { done: t.done } };
  return { kind: t.kind, props: {} };
}

/** How many rows the window gets at a time: at open, and each time it scrolls near the top. */
export const CHUNK_ROWS = 100;

const toRow = ({ block, depth }: OutlineRow): PageRow => {
  const type = typeOf(block);
  return {
    id: block.id,
    depth,
    text: plainText(block.content),
    ...(hasMarks(block.content) ? { runs: block.content.runs } : {}), // step 16d: only when there are marks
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
