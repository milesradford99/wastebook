// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { plainText, type OutlineRow, type Store } from '@wastebook/core';
import type { PageBelow, PageChunk, PageRow } from './rows.ts';

export type { PageBelow, PageChunk, PageRow };

/** How many rows the window gets at a time: at open, and each time it scrolls near the top. */
export const CHUNK_ROWS = 100;

const toRow = ({ block, depth }: OutlineRow): PageRow => ({
  id: block.id,
  depth,
  text: plainText(block.content),
  createdAt: block.createdAt,
  rev: block.rev,
  ...(block.collapsed ? { collapsed: true as const } : {}),
});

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

/** What the page sends as "read from here": a block id, or null (the bottom, reading up; the top, reading down). Anything else is refused. */
export function parseAnchor(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v === 'string' && v.length > 0 && v.length <= 64) return v;
  throw new Error('expected a block id or null');
}
