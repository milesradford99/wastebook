// Folded blocks on the page (step 15c). A folded block is shown, but what it
// holds is not: the database never sends those rows (Store.rowsBefore and
// rowsAfter skip them), so on the page a folded block holds only its line.
//
// It must stay that way. A block put inside it on the page would be saved as
// its last child, after the rows the page never loaded, and then hidden by
// the fold: it would seem to vanish. So no edit may leave a folded block
// holding a block: Tab under it, Shift+Tab on it with blocks after it, a join
// that hands it another block's children.
//
// Folding from the page (step 15d). A block that holds blocks shows a small
// triangle just left of its bullet, while you point at its line;
// a folded block always shows it, pointing right, and its bullet has a ring
// (page.css). Click the triangle to fold or unfold. (Until step 16a it was a
// ▾ / ▸ character.) The bullet itself is for dragging (drag.ts). ⌘↑ folds the block
// the caret is in (or the blocks selected), ⌘↓ unfolds it. Tab under a folded
// block, and Shift+Tab on one with blocks after it, unfold it first (if what
// it holds comes in one chunk), so what you move lands where you can see it.
// The fold itself (database, then page) is startWindow's `fold` (load.ts).
import { Extension } from '@tiptap/core';
import { Plugin, type Command, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { LOADING, type FoldRun } from './load.ts';
import { indent, outdent, selectedBlocks } from './outline.ts';
import { W } from './lang.ts';

/** Set once the window is up (main.ts). Until then, and in Node tests, nothing folds. */
export const folding: { run: FoldRun | null } = { run: null };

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

/** The blocks to fold or unfold: those the selection covers, last first (so positions before them stay put). */
function targets(state: EditorState): number[] {
  const sel = selectedBlocks(state);
  if (!sel) return [];
  const out: number[] = [];
  for (let i = sel.start, pos = sel.from; i < sel.end; i++) { out.push(pos); pos += sel.parent.child(i).nodeSize; }
  return out.reverse();
}

/** ⌘↑ / ⌘↓. Always has the key once the window is up: the caret never jumps to the top or bottom of the page instead. */
const foldKey = (collapse: boolean): Command => (state) => {
  const run = folding.run;
  if (!run) return false;
  for (const pos of targets(state)) run(pos, collapse);
  return true;
};
export const foldHere = foldKey(true);
export const unfoldHere = foldKey(false);

/** Tab: if the block just above is folded, unfold it first; if that cannot be done, nothing happens (keepFolded). */
export const indentOpening: Command = (state, dispatch, view) => {
  const sel = selectedBlocks(state);
  const above = sel && sel.start > (sel.parent.type.name === 'block' ? 1 : 0) ? sel.parent.child(sel.start - 1) : null;
  if (sel && above?.type.name === 'block' && above.attrs.collapsed && view) {
    if (!folding.run?.(sel.from - above.nodeSize, false, true)) return true;
    return indent(view.state, view.dispatch);
  }
  return indent(state, dispatch);
};

/** Shift+Tab: the blocks after it become its children; if it is folded, unfold it first. */
export const outdentOpening: Command = (state, dispatch, view) => {
  const sel = selectedBlocks(state);
  const last = sel ? sel.parent.child(sel.end - 1) : null;
  if (sel && last?.attrs.collapsed && sel.end < sel.parent.childCount && sel.depth > 0 && view) {
    if (!folding.run?.(sel.to - last.nodeSize, false, true)) return true;
    return outdent(view.state, view.dispatch);
  }
  return outdent(state, dispatch);
};

/**
 * Enter in an empty block under another: out one level, exactly as Shift+Tab
 * (step 25c; Tiptap's own did nothing there, or took it to the top level at
 * once). False, an ordinary Enter, with words in it, at the top level, or of
 * a kind (kinds.ts makes a to-do, heading or quote plain first).
 */
export const outdentWhenEmpty: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'line' || $from.parent.content.size !== 0) return false;
  if ($from.depth < 3 || $from.node(-1).attrs.blockType !== null) return false; // depth 2: a top-level block's line
  return outdentOpening(state, dispatch, view);
};

/** The fold triangle left of the bullet of every block that holds blocks or is folded. Decorations: never saved. */
export const FoldToggles = Extension.create({
  name: 'foldToggles',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'line') return false;
            if (node.type.name !== 'block') return true;
            const folded = node.attrs.collapsed === true;
            if (!folded && node.childCount < 2) return true;
            decos.push(Decoration.widget(pos + 1, (_view, getPos) => {
              const t = document.createElement('span');
              t.className = 'toggle';
              t.contentEditable = 'false';
              t.dataset.state = folded ? 'closed' : 'open'; // page.css draws the triangle, pointing right or down
              t.title = folded ? W.unfoldKey : W.foldKey;
              // mousedown, not click: the editor keeps the focus and the caret.
              t.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const at = getPos(); // the widget sits just inside its block: the block starts one before
                if (at !== undefined) folding.run?.(at - 1, !folded);
              });
              return t;
            }, { side: -1, key: `toggle-${folded ? 'closed' : 'open'}`, ignoreSelection: true, stopEvent: () => true }));
            return true;
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
    }),
  ],
});
