// Folded blocks on the page (step 15c). A folded block is shown, but what it
// holds is not: the database never sends those rows (Store.rowsBefore and
// rowsAfter skip them), so on the page a folded block holds only its line.
//
// It must stay that way. A block put inside it on the page would be saved as
// its last child, after the rows the page never loaded, and then hidden by
// the fold: it would seem to vanish. So no edit may leave a folded block
// holding a block: Tab under it, Shift+Tab on it with blocks after it, a join
// that hands it another block's children. Folding and unfolding from the
// page come in step 15d.
import { Plugin } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { LOADING } from './load.ts';

/** Whether any folded block in `doc` holds a block. */
export function foldedHoldsBlocks(doc: PMNode): boolean {
  let found = false;
  doc.descendants((n) => {
    if (found || n.type.name === 'line') return false;
    if (n.type.name === 'block' && n.attrs.collapsed && n.childCount > 1) found = true;
    return !found;
  });
  return found;
}

export const keepFolded = new Plugin({
  // Loading is trusted here as in keepEdges: what the database sends never
  // has rows inside a folded block, and a stub that opens is never folded (insertChunk).
  filterTransaction: (tr) => !tr.docChanged || tr.getMeta(LOADING) === true || !foldedHoldsBlocks(tr.doc),
});
