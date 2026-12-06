// What the window is given to show: plain values only, so nothing but data
// crosses from the main process to the page.
import { plainText, type Store } from '@wastebook/core';

export type PageRow = {
  id: string;
  depth: number; // 0 = top level
  text: string;
  createdAt: number; // Unix ms
};

/** The last `limit` top-level blocks and everything under them, in page order. */
export function tailRows(store: Store, limit: number): PageRow[] {
  return store.outline(store.tail(limit)).map(({ block, depth }) => ({
    id: block.id,
    depth,
    text: plainText(block.content),
    createdAt: block.createdAt,
  }));
}
