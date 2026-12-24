// The blank under the page's last line. A click there starts a new block at
// the end of the page, at the top level, with the caret in it, as in Logseq:
// before, the only way to a new block was Enter in the one above, which after
// a block under another makes one more under it.
//
// Clicked again with that block still empty, the caret goes back into it.
// Like any new line at the page's end it is not saved until something is
// written in it (save-plan.ts), so a stray click leaves nothing behind.
import type { Editor } from '@tiptap/core';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { dayOf } from './clock.ts';
import { awayIn } from './day-heads.ts';

/** The caret in an empty block at the end of the page: a new one, unless the page already ends with one. */
export function blockAtEnd(state: EditorState, now = Date.now()): Transaction {
  const { doc, schema, tr } = state;
  // Step 53: the last line there is to see: logs put away may follow it.
  const away = new Set(awayIn(state));
  let end = doc.content.size, last = doc.lastChild!;
  while (away.has(end - last.nodeSize) && end > last.nodeSize) { end -= last.nodeSize; last = doc.resolve(end).nodeBefore!; }
  const at = last.attrs.createdAt as number | null;
  const blank = last.type.name === 'block' && last.childCount === 1 && last.firstChild!.content.size === 0
    && last.attrs.blockType === null && !last.attrs.collapsed
    && (at === null || dayOf(at) === dayOf(now)); // one saved on an earlier day would date what is written in it to that day
  if (!blank) end = doc.content.size;
  if (!blank) tr.insert(end, schema.nodes.block!.create(null, schema.nodes.line!.create()));
  return tr.setSelection(TextSelection.create(tr.doc, (blank ? end - last.nodeSize : end) + 2)).scrollIntoView();
}

/** Pixels the pointer may move between press and release for it to be a click, not a selection dragged out of the blank. */
const CLICK_PX = 4;

export function startBlank(editor: Editor, page: HTMLElement): void {
  const { view } = editor;
  const onBlank = (e: MouseEvent): boolean =>
    (e.target === page || e.target === document.body || e.target === document.documentElement)
    && e.clientY > view.dom.getBoundingClientRect().bottom;
  // Where a press that may become such a click began. On pointerdown: a menu
  // closes on the mousedown after it, and a press that only closes one, or
  // lets go of a field (the panel's, the link's), starts no block.
  let from: { x: number; y: number } | null = null;
  window.addEventListener('pointerdown', (e) => {
    const busy = view.composing
      || document.querySelector('.picker:not([hidden])') !== null
      || document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    from = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !busy && onBlank(e) ? { x: e.clientX, y: e.clientY } : null;
  }, true);
  window.addEventListener('click', (e) => {
    const p = from;
    from = null;
    if (p === null || !onBlank(e) || Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_PX) return;
    if (document.body.dataset.bottom !== '1') return; // rows below are not loaded: this is not the page's end
    view.focus(); // first: the editor scrolls the caret into view only while it has the focus
    view.dispatch(blockAtEnd(view.state));
  });
}
