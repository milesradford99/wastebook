// The format bar (step 16e): select some words and a small bar floats above
// them with what can be done to the words themselves (the kind of a block,
// heading, to-do and so on, and a reference are the / menu's: slash.ts):
// - the four inline formats of step 16d (bold, italic, strikethrough, code).
//   A button does what its key does (⌘B, ⌘I, ⌘⇧S, ⌘E): the same
//   `toggleMark`, an ordinary edit (undo history, autosave);
// - a link (step 17): the bar turns into a field for its address; Enter
//   links the words, Escape goes back. Pressed again on linked words, it
//   takes the link off.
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
import { icon, PATHS } from './icons.ts';
import { linkOk } from './links.ts';
import { W } from './lang.ts';

/** The format buttons, in order: the editor's mark name (also its icon, icons.ts), what it is called, and its key after ⌘. */
export const BUTTONS = [
  { mark: 'bold', name: W.bold, key: 'B' },
  { mark: 'italic', name: W.italic, key: 'I' },
  { mark: 'strike', name: W.strike, key: '⇧S' },
  { mark: 'code', name: W.code, key: 'E' },
] as const;

export type BarMark = (typeof BUTTONS)[number]['mark'];
/** The format buttons and the link's. */
export type BarAct = BarMark | 'link';
/** Per button: is it on for all the selection (pressing it takes it off), and can it do anything. */
export type BarState = Record<BarAct, { on: boolean; disabled: boolean }>;

/** An address as typed into the link field, made whole: a bare `example.com` is https. Null if it cannot be a link. */
export function hrefOf(typed: string): string | null {
  const t = typed.trim();
  const href = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : /^[^\s/@]+\.[^\s]+$/.test(t) ? `https://${t}` : t;
  return linkOk(href) ? href : null;
}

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
  out.link = { on: isMarkActive(state, 'link'), disabled: code };
  return out;
}

/** Room between the bar and the words, and between the bar and the window's edges. */
const GAP = 8;

/** Keep `bar` floating over the selected words. `covers`: what is fixed at the top of the window (the path bar). */
export function startFormatBar(editor: Editor, bar: HTMLElement, covers: () => number): void {
  const { view } = editor;
  const mac = navigator.userAgent.includes('Mac OS');
  const make = (act: BarAct, name: string, key: string): HTMLButtonElement => {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.act = act;
    el.append(icon([...PATHS[act]])); // the same line icons as the top bar, one face for all
    el.setAttribute('aria-label', name);
    el.title = key ? `${name}  ${key}` : name;
    return el;
  };
  const marks = BUTTONS.map((b) => {
    const el = make(b.mark, b.name, `${mac ? '⌘' : 'Ctrl+'}${b.key}`);
    el.dataset.mark = b.mark;
    return el;
  });
  const link = make('link', W.link, '');
  const buttons = [...marks, link];

  // The link's address, in place of the buttons while it is typed.
  const field = document.createElement('input');
  field.type = 'text';
  field.spellcheck = false;
  field.setAttribute('aria-label', W.linkAddress);
  const linkRow = document.createElement('div');
  linkRow.className = 'link-row';
  linkRow.append(icon([...PATHS.link]), field);
  const sep = Object.assign(document.createElement('span'), { className: 'sep' });
  bar.replaceChildren(...marks, sep, link, linkRow);
  let linking: { from: number; to: number } | null = null;

  let pressing = false; // the mouse is down in the editor: still selecting
  let dismissed: { from: number; to: number } | null = null; // Escape, for this selection

  const hide = (): void => { if (!bar.hidden) bar.hidden = true; }; // every transaction comes here: setting it again restyled the page each keystroke
  const update = (): void => {
    const sel = view.state.selection;
    if (dismissed && (dismissed.from !== sel.from || dismissed.to !== sel.to)) dismissed = null;
    const state = barFor(view.state);
    if (!state || pressing || dismissed || view.composing || dragging.on || (!view.hasFocus() && !linking)) return hide();
    for (const el of buttons) {
      const s = state[el.dataset.act as BarAct];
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

  // The link field: Enter links the words it was opened for, Escape (or
  // leaving it) goes back to the buttons, and the editor gets the focus back.
  const endLink = (): void => {
    if (!linking) return;
    linking = null;
    bar.dataset.mode = '';
    field.value = '';
    field.removeAttribute('aria-invalid');
  };
  const startLink = (): void => {
    linking = { from: view.state.selection.from, to: view.state.selection.to };
    bar.dataset.mode = 'link';
    update(); // it is narrower now: placed again over the words
    field.focus();
  };
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); endLink(); view.focus(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const href = hrefOf(field.value);
    if (!href || !linking) { field.setAttribute('aria-invalid', 'true'); return; }
    const { from, to } = linking;
    endLink();
    editor.chain().focus().setTextSelection({ from, to }).setMark('link', { href }).run();
  });
  field.addEventListener('input', () => field.removeAttribute('aria-invalid'));
  field.addEventListener('blur', () => { if (linking) { endLink(); update(); } });

  // Pressing the bar never moves the focus or the selection (except into the
  // link field); a click runs the button on the words still selected.
  bar.addEventListener('mousedown', (e) => { if (e.target !== field) e.preventDefault(); });
  bar.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest('button');
    if (!el || el.disabled) return;
    const act = el.dataset.act as BarAct;
    if (el.dataset.mark) { editor.chain().focus().toggleMark(act).run(); return; }
    if (act === 'link') {
      if (el.getAttribute('aria-pressed') === 'true') editor.chain().focus().unsetMark('link').run();
      else startLink();
      return;
    }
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
