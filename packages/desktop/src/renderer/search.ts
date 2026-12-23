// The search box (step 18). ⌘K (Ctrl+K off macOS) opens it over the page
// from anywhere; a few words list the blocks that hold them (`page:search`:
// blocks whose own words match first, then those found only through a
// reference's copy; newest first within each; no pinyin, decided at step
// 18). ↑ ↓ choose, Enter or a click jumps there (the jump of step 17, which
// replaces the window if the block is not on the page); Escape, or a click
// outside, closes it and gives the caret back where it was. What it shows is
// text, never HTML.
import type { Editor } from '@tiptap/core';
import type { Found } from '../rows.ts';
import { foundItem } from './refs.ts';
import { W } from './lang.ts';

/** How many blocks the box lists at most. */
export const SEARCH_LIMIT = 20;

export type SearchApi = { search(query: string, limit?: number): Promise<Found[]> };

/** Whether this key opens the search box: ⌘K, or Ctrl+K off macOS (the editor's Mod). */
export const opensSearch = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean): boolean =>
  (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';

export function startSearch(editor: Editor, api: SearchApi, go: (id: string) => boolean): { open(): void } {
  const box = document.createElement('div');
  box.className = 'search-box';
  box.hidden = true;
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', W.search);
  const field = document.createElement('label');
  field.className = 'field';
  const icon = document.createElement('span');
  icon.className = 'icon';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = W.search;
  input.spellcheck = false;
  input.autocomplete = 'off';
  const esc = document.createElement('kbd');
  esc.textContent = 'esc';
  field.append(icon, input, esc);
  const list = document.createElement('div');
  list.className = 'results';
  const foot = document.createElement('div');
  foot.className = 'foot';
  for (const [k, what] of [['↑↓', W.choose], ['↵', W.jump], ['esc', W.shut]] as const) {
    const span = document.createElement('span');
    const kbd = document.createElement('kbd');
    kbd.textContent = k;
    span.append(kbd, what);
    foot.append(span);
  }
  panel.append(field, list, foot);
  box.append(panel);
  document.body.append(box);

  let items: Found[] = [];
  let chosen = 0;
  let asked = '';
  let hadCaret = false;

  const mark = (scroll: boolean) => {
    list.querySelectorAll<HTMLElement>('.item').forEach((li, i) => li.classList.toggle('chosen', i === chosen));
    if (scroll) list.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
  };
  const hint = (words: string) => {
    const p = document.createElement('div');
    p.className = 'hint';
    p.textContent = words;
    list.replaceChildren(p);
    foot.hidden = true;
  };
  const clear = () => { items = []; list.replaceChildren(); foot.hidden = true; };
  const show = (found: Found[], query: string) => {
    items = found;
    chosen = 0;
    if (found.length === 0) { hint(W.noResults); return; }
    list.replaceChildren(...found.map((f, i) => foundItem(f, i, query)));
    foot.hidden = false;
    mark(true);
  };
  // Asked at once on every change: a search takes a few milliseconds in the
  // main process (step 18c measured under 6 ms on a year of blocks), so no
  // waiting for typing to pause. An answer for words no longer in the box
  // is dropped; what is shown stays until the newer answer replaces it.
  const run = () => {
    const words = input.value.trim();
    if (words === '') { asked = ''; clear(); return; }
    if (words === asked) return;
    asked = words;
    void api.search(words, SEARCH_LIMIT).then((found) => {
      if (box.hidden || input.value.trim() !== words) return; // typed on meanwhile, or closed
      show(found, words);
    });
  };

  const close = (giveBack: boolean) => {
    if (box.hidden) return;
    box.hidden = true;
    delete document.body.dataset.search;
    if (giveBack && hadCaret) editor.view.focus();
  };
  const choose = (f: Found | undefined) => {
    if (!f) return;
    close(false);
    go(f.id);
  };
  const open = () => {
    if (editor.view.composing) return;
    if (box.hidden) {
      hadCaret = editor.view.hasFocus();
      box.hidden = false;
      document.body.dataset.search = '1';
      asked = '';
      run();
    }
    input.focus();
    input.select();
  };

  input.addEventListener('input', (e) => { if (!(e as InputEvent).isComposing) run(); });
  input.addEventListener('compositionend', () => run());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) { chosen = (chosen + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(true); }
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      choose(items[chosen]);
    } else if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  });
  list.addEventListener('mousemove', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (li && Number(li.dataset.i) !== chosen) { chosen = Number(li.dataset.i); mark(false); }
  });
  list.addEventListener('mousedown', (e) => {
    e.preventDefault(); // the input keeps the focus until the jump takes it
    const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (li) choose(items[Number(li.dataset.i)]);
  });
  // A press outside the panel closes it.
  box.addEventListener('mousedown', (e) => { if (!panel.contains(e.target as Node)) { e.preventDefault(); close(true); } });
  // ⌘K from anywhere: before the editor sees the key.
  const mac = navigator.platform.startsWith('Mac');
  window.addEventListener('keydown', (e) => {
    if (!opensSearch(e, mac)) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  }, { capture: true });
  return { open };
}
