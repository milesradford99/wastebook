// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { plainText, type Store } from '@wastebook/core';
import type { PageRow } from './rows.ts';

export type { PageRow };

/** The last `limit` top-level blocks and everything under them, in page order. */
export function tailRows(store: Store, limit: number): PageRow[] {
  return store.outline(store.tail(limit)).map(({ block, depth }) => ({
    id: block.id,
    depth,
    text: plainText(block.content),
    createdAt: block.createdAt,
    rev: block.rev,
  }));
}
