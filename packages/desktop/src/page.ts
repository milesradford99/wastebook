// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { plainText, type OutlineRow, type Store } from '@wastebook/core';
import type { PageChunk, PageRow } from './rows.ts';

export type { PageChunk, PageRow };

/** How many rows the window gets at a time: at open, and each time it scrolls near the top. */
export const CHUNK_ROWS = 100;

const toRow = ({ block, depth }: OutlineRow): PageRow => ({
  id: block.id,
  depth,
  text: plainText(block.content),
  createdAt: block.createdAt,
  rev: block.rev,
});

/** The `limit` rows of the page just above block `id` (null: the bottom of the page). See `Store.rowsBefore`. */
export function pageBefore(store: Store, id: string | null, limit: number): PageChunk {
  const { context, rows, atTop } = store.rowsBefore(id, limit);
  return { context: context.map(toRow), rows: rows.map(toRow), atTop };
}

/** What the page sends as "read up from here": a block id, or null for the bottom. Anything else is refused. */
export function parseAnchor(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v === 'string' && v.length > 0 && v.length <= 64) return v;
  throw new Error('expected a block id or null');
}
