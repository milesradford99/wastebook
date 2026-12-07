// Indent, outdent and move blocks with the keyboard (step 15b). Each works on
// the blocks the selection covers, side by side under one parent, with
// everything under them.
//
// - Tab: under the block just above, as its last child.
// - Shift+Tab: out of its parent, right after it. The blocks that came after
//   it under that parent come along under it, so nothing changes place on screen.
// - ⌥⇧↑ / ⌥⇧↓: past the block just above / below, under the same parent.
//
// Indenting and outdenting only move a closing token (ReplaceAroundStep), so
// the blocks themselves are never deleted and re-made: the caret, undo
// history and marks follow them, and their ids stay with their text. Moving
// past a sibling moves that sibling, never the selected blocks.
//
// Every command answers true when it has the key, even if it changes nothing
// (first block, top level): Tab is never passed on to the browser, which
// could move the focus elsewhere once the page has other controls. keepEdges
// (load.ts) may still refuse a change at an edge of what is loaded.
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ReplaceAroundStep } from '@tiptap/pm/transform';

type Siblings = { depth: number; parent: PMNode; start: number; end: number; from: number; to: number };

/** The blocks the selection covers, side by side in one container (the document, a block or a stub): children `start`..`end`-1 of `parent`, at positions `from`..`to`. */
export function selectedBlocks(state: EditorState): Siblings | null {
  const { $from, $to } = state.selection;
  for (let d = $from.sharedDepth($to.pos); d >= 0; d--) {
    const parent = $from.node(d);
    if (parent.type.name === 'line') continue;
    const start = $from.index(d);
    const end = $to.indexAfter(d);
    // In a block, child 0 is its line: the selection starts in that block's
    // own text, so the unit is the block itself, one level up.
    if (parent.type.name === 'block' && start === 0) continue;
    if (end <= start) return null;
    for (let i = start; i < end; i++) if (parent.child(i).type.name !== 'block') return null; // never a stub
    return { depth: d, parent, start, end, from: $from.posAtIndex(start, d), to: $to.posAtIndex(end, d) };
  }
  return null;
}

// The block that ends at `close` (its closing token is at close..close+1)
// takes in what follows it, up to `until`, as its last children: its closing
// token moves from before that content to after it.
const takeIn = (tr: Transaction, close: number, until: number) =>
  tr.maybeStep(new ReplaceAroundStep(close, until, close + 1, until, new Slice(Fragment.from(tr.doc.resolve(close).parent.type.create()), 1, 0), 0, true));

// The reverse: the container whose content ends at `end` (its closing token
// is at end..end+1) lets go of its children from `from` on: its closing
// token moves to just before them, so they follow it at its own level.
const letGo = (tr: Transaction, from: number, end: number) =>
  tr.maybeStep(new ReplaceAroundStep(from, end + 1, from, end, new Slice(Fragment.from(tr.doc.resolve(end).parent.type.create()), 1, 0), 1, true));

export const indent: Command = (state, dispatch) => {
  const s = selectedBlocks(state);
  if (!s) return true;
  if (s.start === (s.parent.type.name === 'block' ? 1 : 0)) return true; // nothing above it under this parent
  // Under the block just above. If that is a stub, its loaded blocks are its
  // last ones, so "last child" is right in the database too.
  const tr = state.tr;
  if (!takeIn(tr, s.from - 1, s.to).failed) dispatch?.(tr.scrollIntoView());
  return true;
};

export const outdent: Command = (state, dispatch) => {
  const s = selectedBlocks(state);
  if (!s || s.depth === 0) return true; // top level already
  const tr = state.tr;
  const end = state.doc.resolve(s.from).end(s.depth); // the parent's content ends here
  // The blocks after them under this parent come along, under the last one.
  if (s.to < end && takeIn(tr, s.to - 1, end).failed) return true;
  // Then the parent lets go of them. A stub cannot be left empty: then nothing happens.
  if (!letGo(tr, s.from, tr.mapping.map(end)).failed) dispatch?.(tr.scrollIntoView());
  return true;
};

/** ⌥⇧↑: the selected blocks swap places with the block just above them. */
export const moveUp: Command = (state, dispatch) => {
  const s = selectedBlocks(state);
  if (!s || s.start === (s.parent.type.name === 'block' ? 1 : 0)) return true;
  const above = s.parent.child(s.start - 1);
  if (above.type.name !== 'block') return true; // a stub stays first (keepEdges would refuse it too; this just never builds that change)
  dispatch?.(state.tr.delete(s.from - above.nodeSize, s.from).insert(s.to - above.nodeSize, above).scrollIntoView());
  return true;
};

/** ⌥⇧↓: the selected blocks swap places with the block just below them. */
export const moveDown: Command = (state, dispatch) => {
  const s = selectedBlocks(state);
  if (!s || s.end >= s.parent.childCount) return true;
  const below = s.parent.child(s.end);
  dispatch?.(state.tr.delete(s.to, s.to + below.nodeSize).insert(s.from, below).scrollIntoView());
  return true;
};
