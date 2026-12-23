// The / menu: a '/' typed at the start of a line (or '、', which the Chinese
// input method types for that key) opens a menu of what the block can be:
// plain text, a heading of level 1 to 3, a to-do, a quote (step 16c's kinds),
// or a reference to another block (step 17's (( box). Words typed after the
// '/' narrow it down. ↑ ↓ choose, Enter or Tab takes one, Escape closes it
// and leaves the '/' as text.
//
// Taking one takes the '/' and what was typed after it out of the line, then
// does what typing its marker does: one attribute step for a kind (`setType`,
// as the input rules), or a '((' for a reference, so the (( box opens; the
// one way of making a reference. Escape there takes the '((' out again
// (refs.ts `fromMenu`).
//
// The format bar (format-bar.ts) is for words inside a line; this menu is for
// what the line is.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { BlockType } from '../rows.ts';
import { icon, PATHS } from './icons.ts';
import { isFixed, setType, typeAt } from './kinds.ts';
import { fromMenu } from './refs.ts';
import { W } from './lang.ts';

/**
 * The menu's items, in order. `type`: the kind it sets (null: plain text);
 * none for a reference. `key`: what typing at a line's start does the same.
 * `also`: other words that find it.
 */
export const SLASH_ITEMS = [
  { id: 'text', name: W.text, key: '', type: null, also: ['text', 'p'] },
  { id: 'h1', name: W.headings[0]!, key: '#', type: { kind: 'heading', level: 1 }, also: ['h1', 'heading', '标题'] },
  { id: 'h2', name: W.headings[1]!, key: '##', type: { kind: 'heading', level: 2 }, also: ['h2', 'heading', '标题'] },
  { id: 'h3', name: W.headings[2]!, key: '###', type: { kind: 'heading', level: 3 }, also: ['h3', 'heading', '标题'] },
  { id: 'todo', name: W.todo, key: '[]', type: { kind: 'todo', done: false }, also: ['todo', 'task', 'check'] },
  { id: 'quote', name: W.quote, key: '>', type: { kind: 'quote' }, also: ['quote'] },
  { id: 'ref', name: W.reference, key: '((', also: ['ref', 'link', 'block'] },
] as const satisfies readonly { id: string; name: string; key: string; type?: BlockType | null; also: readonly string[] }[];

export type SlashItem = (typeof SLASH_ITEMS)[number];

/** The '/' at the start of the caret's line and what was typed after it, or null: no menu here. */
export function slashAt(state: EditorState): { from: number; to: number; query: string } | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'line') return null;
  if (isFixed(typeAt(state.doc, $from.before(-1)))) return null; // a caption, an item block, a response: it stays what it is
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
  const m = /^[/、]([^\s/、￼]{0,20})$/.exec(before);
  return m ? { from: $from.start(), to: $from.pos, query: m[1]! } : null;
}

/** The items the words typed after '/' find: in a name, or at the start of another word for it. All of them for none. */
export function slashItems(query: string): SlashItem[] {
  const q = query.toLowerCase();
  return SLASH_ITEMS.filter((it) => it.name.includes(q) || it.also.some((a) => a.startsWith(q)));
}

/** Take `item` for the '/' at `at`: the '/' and what follows it out, then the kind set, or '((' typed for a reference. */
export function slashTr(state: EditorState, at: { from: number; to: number }, item: SlashItem): Transaction {
  const tr = state.tr.delete(at.from, at.to);
  if (item.id === 'ref') {
    tr.insertText('((', at.from);
    tr.setSelection(TextSelection.create(tr.doc, at.from + 2));
    return tr;
  }
  const block = tr.doc.resolve(at.from).before(-1);
  const now = typeAt(tr.doc, block);
  // A to-do chosen for a to-do keeps its tick.
  setType(tr, block, item.type?.kind === 'todo' && now?.kind === 'todo' ? now : (item.type ?? null));
  return tr;
}

class Menu {
  el: HTMLElement;
  items: SlashItem[] = [];
  chosen = 0;
  onPick: (it: SlashItem) => void = () => {};

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'picker slash';
    this.el.setAttribute('role', 'listbox');
    this.el.hidden = true;
    // Never take the focus from the editor: the caret stays after the '/'.
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (li) this.onPick(this.items[Number(li.dataset.i)]!);
    });
    this.el.addEventListener('mousemove', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (li && Number(li.dataset.i) !== this.chosen) { this.chosen = Number(li.dataset.i); this.mark(); }
    });
    document.body.append(this.el);
  }

  get open(): boolean { return !this.el.hidden; }

  show(x: number, y: number, items: SlashItem[]): void {
    const same = this.open && items.length === this.items.length && items.every((it, i) => it === this.items[i]);
    if (!same) {
      this.items = items;
      this.chosen = 0;
      this.el.replaceChildren(...items.map((it, i) => {
        const li = document.createElement('div');
        li.className = 'item';
        li.setAttribute('role', 'option');
        li.dataset.i = String(i);
        li.dataset.id = it.id;
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = it.name;
        const key = document.createElement('span');
        key.className = 'key';
        key.textContent = it.key;
        li.append(icon([...PATHS[it.id === 'text' ? 'paragraph' : it.id]]), name, key);
        return li;
      }));
      this.mark();
    }
    this.el.hidden = false;
    this.el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - this.el.offsetWidth - 8))}px`;
    const below = y + 4;
    this.el.style.top = `${below + this.el.offsetHeight > window.innerHeight ? Math.max(8, y - this.el.offsetHeight - 28) : below}px`;
  }

  move(by: number): void {
    this.chosen = (this.chosen + by + this.items.length) % this.items.length;
    this.mark();
  }

  mark(): void {
    this.el.querySelectorAll<HTMLElement>('.item').forEach((li, i) => {
      li.classList.toggle('chosen', i === this.chosen);
      li.setAttribute('aria-selected', String(i === this.chosen));
    });
    this.el.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
  }

  close(): void { this.el.hidden = true; this.items = []; }
}

const slashKey = new PluginKey('slashMenu');

export const SlashMenu = Extension.create({
  name: 'slashMenu',
  priority: 1000, // its keys (↑ ↓ Enter Tab Escape, while it is open) come before the editor's own
  addProseMirrorPlugins() {
    let menu: Menu | null = null;
    let dismissed = -1; // Escape: closed for the '/' at this position, until it is gone
    const pick = (view: EditorView, it: SlashItem): void => {
      const at = slashAt(view.state);
      menu?.close();
      if (!at) return;
      if (it.id === 'ref') fromMenu.at = at.from;
      view.dispatch(slashTr(view.state, at, it).scrollIntoView());
      view.focus();
    };
    const update = (view: EditorView): void => {
      if (view.composing) return; // the word being composed is not there yet
      const at = slashAt(view.state);
      if (!at || at.from === dismissed || !view.hasFocus()) { if (!at) dismissed = -1; menu?.close(); return; }
      const items = slashItems(at.query);
      if (items.length === 0) { menu?.close(); return; } // no such item: just a '/' and words
      menu ??= Object.assign(new Menu(), { onPick: (it: SlashItem) => pick(view, it) });
      const c = view.coordsAtPos(at.from);
      menu.show(c.left, c.bottom, items);
    };
    return [
      new Plugin({
        key: slashKey,
        view: (view) => {
          const end = (): void => { setTimeout(() => update(view)); };
          view.dom.addEventListener('compositionend', end);
          return { update: (v) => update(v), destroy: () => { view.dom.removeEventListener('compositionend', end); menu?.el.remove(); } };
        },
        props: {
          handleKeyDown: (view, event) => {
            if (!menu?.open || event.isComposing) return false;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { menu.move(event.key === 'ArrowDown' ? 1 : -1); return true; }
            if (event.key === 'Enter' || event.key === 'Tab') { const it = menu.items[menu.chosen]; if (it) pick(view, it); return true; }
            if (event.key === 'Escape') { dismissed = slashAt(view.state)?.from ?? -1; menu.close(); return true; }
            return false;
          },
          handleDOMEvents: { blur: () => { menu?.close(); return false; } },
        },
      }),
    ];
  },
});
