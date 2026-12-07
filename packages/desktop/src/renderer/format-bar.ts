// The format bar (step 16e): select some words and a small bar floats above
// them with the four inline formats of step 16d (bold, italic,
// strikethrough, code). A button does what its key does (⌘B, ⌘I, ⌘⇧S, ⌘E):
// the same `toggleMark`, an ordinary edit (undo history, autosave).
//
// The bar is not part of the editor's document, and pressing it never takes
// the focus or the selection from the editor (mousedown is prevented), so the
// words stay selected and the next button or key acts on them too.
//
// Shown only while words are selected in the editor and nothing else is
// going on: not while the mouse is still selecting (it appears on release),
// not while an input method is composing, not while a block is dragged, not
// after Escape (until the selection changes). Above the selection, or below
// it where the path bar or the window's top would cover it.
import { isMarkActive, type Editor } from '@tiptap/core';
import { TextSelection, type EditorState } from '@tiptap/pm/state';
import { dragging } from './drag.ts';

/** The buttons, in order: the editor's mark name, what the button shows, and what it is called. */
export const BUTTONS = [
  { mark: 'bold', face: 'B', name: '粗体', key: 'B' },
  { mark: 'italic', face: 'I', name: '斜体', key: 'I' },
  { mark: 'strike', face: 'S', name: '删除线', key: '⇧S' },
  { mark: 'code', face: '</>', name: '代码', key: 'E' },
] as const;

export type BarMark = (typeof BUTTONS)[number]['mark'];
/** Per button: is its format on all the selected words (pressing it takes it off), and can it do anything. */
export type BarState = Record<BarMark, { on: boolean; disabled: boolean }>;

/**
 * What the bar shows for this selection, or null for no bar: the selection is
 * a caret, a whole block (⌘A), or holds no words. Pure, so it is tested in Node.
 */
export function barFor(state: EditorState): BarState | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || sel.empty) return null;
  if (state.doc.textBetween(sel.from, sel.to).trim() === '') return null;
  const code = isMarkActive(state, 'code');
  const out = {} as BarState;
  for (const { mark } of BUTTONS) {
    // Code takes no other marks (marks.ts): over code, the others would do nothing.
    out[mark] = { on: isMarkActive(state, mark), disabled: mark !== 'code' && code };
  }
  return out;
}

/** Room between the bar and the words, and between the bar and the window's edges. */
const GAP = 8;

/** Keep `bar` floating over the selected words. `covers`: what is fixed at the top of the window (the path bar). */
export function startFormatBar(editor: Editor, bar: HTMLElement, covers: () => number): void {
  const { view } = editor;
  const mac = navigator.userAgent.includes('Mac OS');
  const buttons = BUTTONS.map((b) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.mark = b.mark;
    el.textContent = b.face; // as text, never HTML
    el.setAttribute('aria-label', b.name);
    el.title = `${b.name}  ${mac ? '⌘' : 'Ctrl+'}${b.key}`;
    return el;
  });
  bar.replaceChildren(...buttons);

  let pressing = false; // the mouse is down in the editor: still selecting
  let dismissed: { from: number; to: number } | null = null; // Escape, for this selection

  const hide = (): void => { bar.hidden = true; };
  const update = (): void => {
    const sel = view.state.selection;
    if (dismissed && (dismissed.from !== sel.from || dismissed.to !== sel.to)) dismissed = null;
    const state = barFor(view.state);
    if (!state || pressing || dismissed || view.composing || dragging.on || !view.hasFocus()) return hide();
    for (const el of buttons) {
      const s = state[el.dataset.mark as BarMark];
      el.setAttribute('aria-pressed', String(s.on));
      el.disabled = s.disabled;
    }
    // Where the selected words are: their first line's top, their last line's
    // bottom; across, from where they start to where they end on one line,
    // else the editor's width.
    const a = view.coordsAtPos(sel.from, 1);
    const b = view.coordsAtPos(sel.to, -1);
    const box = view.dom.getBoundingClientRect();
    const oneLine = Math.abs(a.top - b.top) < 4;
    const left = oneLine ? Math.min(a.left, b.left) : box.left;
    const right = oneLine ? Math.max(a.left, b.left) : box.right;
    const top = Math.min(a.top, b.top);
    const bottom = Math.max(a.bottom, b.bottom);
    const covered = covers();
    if (bottom < covered || top > window.innerHeight) return hide(); // scrolled out of sight
    bar.hidden = false;
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const above = top - GAP - h;
    const y = above >= covered + GAP ? above : bottom + GAP;
    const x = Math.min(Math.max((left + right) / 2 - w / 2, GAP), document.documentElement.clientWidth - w - GAP);
    bar.style.left = `${Math.round(x)}px`; // CSSOM, which the CSP allows (not a style attribute)
    bar.style.top = `${Math.round(y)}px`;
    bar.dataset.side = y === above ? 'above' : 'below';
  };

  // Placed at once, not on the next animation frame: a hidden window (the
  // window tests on Linux) may run no frames, and placing it is a few lookups.
  // After the mouse is let go, the editor sets the selection in its own
  // mouseup handler, which runs after this one: so wait for that.
  const later = (): void => { setTimeout(update, 0); };

  // Pressing the bar never moves the focus or the selection; a click runs the
  // button's format on the words still selected.
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest('button');
    if (!el || el.disabled) return;
    editor.chain().focus().toggleMark(el.dataset.mark!).run();
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button === 0 && view.dom.contains(e.target as Node)) { pressing = true; hide(); }
  }, true);
  document.addEventListener('mouseup', () => { if (pressing) { pressing = false; later(); } }, true);
  view.dom.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !bar.hidden) { dismissed = { from: view.state.selection.from, to: view.state.selection.to }; hide(); }
  });
  view.dom.addEventListener('compositionstart', hide);
  view.dom.addEventListener('compositionend', later);
  editor.on('transaction', update); // the selection moved, or a format changed under it
  editor.on('focus', update);
  editor.on('blur', update);
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  hide();
}
