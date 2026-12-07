// ⌘A on a page with no end. Selecting "everything" would mean the part that
// happens to be loaded, which is never what you meant. So each press selects a
// bit more: the line's text, then its block with everything under it, then
// the block around that, up to the top level, and no further.
import { NodeSelection, TextSelection, type Command } from '@tiptap/pm/state';

export const selectMore: Command = (state, dispatch) => {
  const sel = state.selection;
  if (sel instanceof NodeSelection) {
    const $at = state.doc.resolve(sel.from); // just before the selected block, inside what holds it
    if ($at.parent.type.name !== 'block') return true; // the top level, or inside a stub: as far as it goes
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $at.before())));
    return true;
  }
  const { $from, $to } = sel;
  if ($from.parent.type.name !== 'line') return true;
  const oneLine = $from.sameParent($to);
  const wholeLine = oneLine && sel.from === $from.start() && sel.to === $from.end();
  if (oneLine && !wholeLine) {
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
    return true;
  }
  dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $from.before($from.depth - 1))));
  return true; // handled, always: never the browser's select all
};
