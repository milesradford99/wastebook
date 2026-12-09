// What a reference to a block shows, and the words of it (step 17; moved
// here from the desktop's page.ts at step 25, when core began to write
// references itself: the 算进… button's block holds one).
import type { Content } from './content.ts';
import type { Block, Store } from './store.ts';

/** A block is in sight: it exists, it is not deleted, and nothing it sits in is. */
export const inSight = (store: Store, b: Block | undefined): b is Block =>
  b !== undefined && b.deletedAt === null && store.ancestors(b.id).every((a) => a.deletedAt === null);

/** A block's own words: its text without the words of the references in it (step 17). */
export const ownWords = (c: Content): string => c.runs.map((r) => (r.r === undefined ? r.t : '')).join('');

/**
 * What a reference to block `b` shows, and keeps as its copy (step 17): `b`'s
 * words, where a reference inside `b` shows only its own block's own words,
 * going no deeper (that block gone: the copy `b` keeps).
 *
 * Never `plainText(b.content)`: that holds the copies `b` keeps of the blocks
 * it refers to. Two blocks that refer to each other would then each copy the
 * other's copy of itself, one level deeper on every refresh, for ever. Made
 * only of blocks' own words, what a reference shows does not change when a
 * copy is refreshed, so each change is copied once.
 */
export function shownWords(store: Store, b: Block): string {
  return b.content.runs.map((r) => {
    if (r.r === undefined) return r.t;
    const inner = store.get(r.r);
    return inSight(store, inner) ? ownWords(inner.content) : r.t;
  }).join('');
}
