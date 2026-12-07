// References to other blocks (step 17).
//
// A reference is an inline node in a line (`blockRef`): the id of the block
// it points at, and that block's words when the reference was made. It is
// saved as a run of the content, `{ t, r }` (core/content.ts). On the page it
// shows the block's words as they are now: from the editor if that block is
// on the page (typing there changes the reference as you type), else as the
// main process last read them. A block deleted since shows the words it had,
// struck through. Clicking a reference jumps to its block (load.ts, `jump`);
// ⌘[ jumps back.
//
// Made by typing '((' (or '（（', as a Chinese input method types them) and a
// few words: a box lists the blocks they find (search, newest first); ↑ ↓
// choose, Enter or a click puts the reference in place of what was typed,
// Escape leaves the text as it is.
//
// A block that others refer to shows how many, at the right of its line, left
// of its time. Click the number for the list of them; click one to go there.
import { Extension, Node } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/core';
import type { Found, RefTarget } from '../rows.ts';
import { BLOCK_REF } from './doc.ts';
import { BLOCK_ID } from './links.ts';
import { LOADING } from './load.ts';

/** What references need from the main process (preload.cjs). */
export type RefApi = {
  targets(ids: string[]): Promise<RefTarget[]>;
  search(query: string): Promise<Found[]>;
  referrers(id: string): Promise<Found[]>;
  counts(ids: string[]): Promise<[string, number][]>;
};

/** Set once the window is up (main.ts). Until then, and in Node tests, references only show the words they were made with. */
export const refs: { api: RefApi | null; jump: ((id: string) => boolean) | null; back: (() => boolean) | null } = { api: null, jump: null, back: null };

// ---------------------------------------------------------------------------
// The node, and what it shows.

/** The blocks references point at, as the main process last read them. */
const known = new Map<string, RefTarget>();
const asking = new Set<string>();
/** The words of blocks on the page that references point at, read from the editor after each change. */
let onPage = new Map<string, string>();
const views = new Set<RefView>();

/** Forget what the main process said about the blocks references point at (after a jump: the page is new). */
export function forgetTargets(): void { known.clear(); }

class RefView implements NodeView {
  dom: HTMLElement;
  id: string;
  made: string; // the words it was made with

  constructor(node: PMNode) {
    this.dom = document.createElement('span');
    this.dom.className = 'ref';
    this.dom.contentEditable = 'false';
    this.id = node.attrs.refId as string;
    this.made = node.attrs.text as string;
    this.dom.dataset.ref = this.id;
    views.add(this);
    this.show();
  }

  update(node: PMNode): boolean {
    if (node.type.name !== BLOCK_REF) return false;
    this.id = node.attrs.refId as string;
    this.made = node.attrs.text as string;
    this.dom.dataset.ref = this.id;
    this.show();
    return true;
  }

  /** The block's words now; as text, never HTML. */
  show(): void {
    const here = onPage.get(this.id);
    const there = known.get(this.id);
    const gone = here === undefined && there?.gone === true;
    const words = here ?? (there && !there.gone ? there.text : this.made);
    this.dom.textContent = words === '' ? '（空白的块）' : words;
    this.dom.classList.toggle('gone', gone);
    this.dom.title = gone ? '这一块已经删掉了，这里显示的是引用时它的字' : '';
  }

  ignoreMutation(): boolean { return true; }
  destroy(): void { views.delete(this); }
}

/** Read again which blocks references point at are on the page, and ask for the others. */
function refresh(doc: PMNode): void {
  if (views.size === 0) return;
  const wanted = new Set([...views].map((v) => v.id));
  const found = new Map<string, string>();
  doc.descendants((n) => {
    if (n.type.name === 'line') return false;
    const id = n.attrs.blockId as string | null;
    if (n.type.name === 'block' && id !== null && wanted.has(id)) found.set(id, n.firstChild!.textContent);
    return true;
  });
  onPage = found;
  for (const v of views) v.show();
  const missing = [...wanted].filter((id) => !found.has(id) && !known.has(id) && !asking.has(id));
  if (missing.length === 0 || !refs.api) return;
  for (const id of missing) asking.add(id);
  void refs.api.targets(missing).then((got) => {
    for (const t of got) known.set(t.id, t);
  }).finally(() => {
    for (const id of missing) asking.delete(id);
    for (const v of views) v.show();
  });
}

export const BlockRef = Node.create({
  name: BLOCK_REF,
  group: 'inline',
  inline: true,
  atom: true, // the caret steps over it; Backspace takes it whole
  selectable: false,
  draggable: false,
  marks: '', // no bold or link on a reference: it is saved as a run with neither
  addAttributes: () => ({
    refId: {
      default: null,
      parseHTML: (el) => { const v = el.dataset.ref; return v && BLOCK_ID.test(v) ? v : null; },
      renderHTML: (a) => ({ 'data-ref': a.refId as string }),
    },
    // The block's words when the reference was made: what the content keeps (`t`).
    text: {
      default: '',
      parseHTML: (el) => el.dataset.text ?? el.textContent ?? '',
      renderHTML: (a) => ({ 'data-text': a.text as string }),
    },
  }),
  // Only a reference this editor copied (its own HTML) is read back as one.
  parseHTML: () => [{ tag: 'span.ref[data-ref]', getAttrs: (el) => (BLOCK_ID.test((el as HTMLElement).dataset.ref ?? '') ? null : false) }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', { ...HTMLAttributes, class: 'ref' }, node.attrs.text as string],
  renderText: ({ node }) => node.attrs.text as string,
  // A line's textContent (the path bar, a stub's line) reads a reference as its words.
  extendNodeSchema: (extension) => (extension.name === BLOCK_REF ? { leafText: (n: PMNode) => n.attrs.text as string } : {}),
  addNodeView: () => ({ node }) => new RefView(node),
  addKeyboardShortcuts: () => ({ 'Mod-[': () => refs.back?.() ?? false }),
  addProseMirrorPlugins: () => [
    new Plugin({
      view: (view) => {
        refresh(view.state.doc);
        return { update: (v, prev) => { if (v.state.doc !== prev.doc) refresh(v.state.doc); } };
      },
      props: {
        // A click on a reference goes to its block.
        handleClickOn: (_view, _pos, node, _nodePos, event, direct) => {
          if (!direct || node.type.name !== BLOCK_REF || event.button !== 0) return false;
          refs.jump?.(node.attrs.refId as string);
          return true;
        },
      },
    }),
  ],
});

// ---------------------------------------------------------------------------
// A box of blocks to choose from: the (( search, and the list of blocks that
// refer to one. Drawn as text, never HTML.

const p2 = (n: number) => String(n).padStart(2, '0');
const dateOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };

class Picker {
  el: HTMLElement;
  items: Found[] = [];
  chosen = 0;
  onPick: (f: Found) => void = () => {};

  constructor(className: string) {
    this.el = document.createElement('div');
    this.el.className = `picker ${className}`;
    this.el.hidden = true;
    // Never take the focus from the editor: the caret stays where it was.
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (li) this.onPick(this.items[Number(li.dataset.i)]!);
    });
    document.body.append(this.el);
  }

  get open(): boolean { return !this.el.hidden; }

  /** Show `items` (or `hint` if there are none) under the point x, y (viewport pixels). */
  show(x: number, y: number, items: Found[], hint: string): void {
    this.items = items;
    this.chosen = 0;
    this.el.replaceChildren();
    if (items.length === 0) {
      const p = document.createElement('div');
      p.className = 'hint';
      p.textContent = hint;
      this.el.append(p);
    }
    items.forEach((f, i) => {
      const li = document.createElement('div');
      li.className = 'item';
      li.dataset.i = String(i);
      li.dataset.id = f.id;
      const words = document.createElement('span');
      words.className = 'words';
      words.textContent = f.text.replaceAll('\n', ' ') || '（空白的块）';
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = dateOf(f.createdAt);
      li.append(words, when);
      this.el.append(li);
    });
    this.mark();
    this.el.hidden = false;
    this.el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - this.el.offsetWidth - 8))}px`;
    const below = y + 4;
    this.el.style.top = `${below + this.el.offsetHeight > window.innerHeight ? Math.max(8, y - this.el.offsetHeight - 28) : below}px`;
  }

  move(by: number): void {
    if (this.items.length === 0) return;
    this.chosen = (this.chosen + by + this.items.length) % this.items.length;
    this.mark();
  }

  mark(): void {
    this.el.querySelectorAll<HTMLElement>('.item').forEach((li, i) => li.classList.toggle('chosen', i === this.chosen));
    this.el.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
  }

  close(): void { this.el.hidden = true; this.items = []; }
}

// ---------------------------------------------------------------------------
// Typing (( : the search box.

/** What the user is looking for: the text after '((' or '（（' up to the caret, on one line. Null if the caret is not right after one. */
export function queryAt(state: EditorState): { from: number; to: number; query: string } | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'line') return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
  const m = /(?:\(\(|（（)([^()（）\n￼]{0,60})$/.exec(before);
  return m ? { from: $from.pos - m[0].length, to: $from.pos, query: m[1]! } : null;
}

const SEARCH_DELAY_MS = 80;
const searchKey = new PluginKey('refSearch');

export const RefSearch = Extension.create({
  name: 'refSearch',
  priority: 1000, // its keys (↑ ↓ Enter Escape, while the box is open) come before the editor's own
  addProseMirrorPlugins() {
    const editor = this.editor;
    let picker: Picker | null = null;
    let dismissed = -1; // Escape: the box stays closed for the (( that starts here
    let asked = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => { clearTimeout(timer); picker?.close(); asked = ''; };
    const pick = (f: Found) => {
      const view = editor.view;
      const q = queryAt(view.state);
      close();
      if (!q) return;
      known.set(f.id, { id: f.id, text: f.text });
      const node = view.state.schema.nodes[BLOCK_REF]!.create({ refId: f.id, text: f.text });
      view.dispatch(view.state.tr.replaceWith(q.from, q.to, node).scrollIntoView());
      view.focus();
    };
    const update = (view: EditorView) => {
      if (view.composing) return; // the word being composed is not there yet
      const q = queryAt(view.state);
      if (!q || q.from === dismissed || !refs.api) { if (!q) dismissed = -1; close(); return; }
      picker ??= Object.assign(new Picker('search'), { onPick: pick });
      const at = view.coordsAtPos(q.from);
      const words = q.query.trim();
      if (words === '') { asked = ''; picker.show(at.left, at.bottom, [], '输入几个字，找要引用的块'); return; }
      if (words === asked && picker.open) return;
      asked = words;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const self = view.state.selection.$from.node(-1)?.attrs.blockId as string | null | undefined;
        void refs.api!.search(words).then((found) => {
          if (asked !== words || !queryAt(view.state)) return; // typed on meanwhile, or the (( is gone
          const pos = view.coordsAtPos(queryAt(view.state)!.from);
          picker!.show(pos.left, pos.bottom, found.filter((f) => f.id !== self), '没有找到');
        });
      }, SEARCH_DELAY_MS);
    };
    return [
      new Plugin({
        key: searchKey,
        view: (view) => {
          const end = () => setTimeout(() => update(view));
          view.dom.addEventListener('compositionend', end);
          return { update: (v) => update(v), destroy: () => { view.dom.removeEventListener('compositionend', end); picker?.el.remove(); } };
        },
        props: {
          handleKeyDown: (view, event) => {
            if (!picker?.open) return false;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { picker.move(event.key === 'ArrowDown' ? 1 : -1); return true; }
            if ((event.key === 'Enter' || event.key === 'Tab') && !event.isComposing) {
              const f = picker.items[picker.chosen];
              if (f) { pick(f); return true; }
              return event.key === 'Tab'; // nothing to choose: Enter is Enter; Tab does nothing
            }
            if (event.key === 'Escape') { dismissed = queryAt(view.state)?.from ?? -1; close(); return true; }
            return false;
          },
          handleDOMEvents: { blur: () => { close(); return false; } },
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// How many blocks refer to each block on the page.

const citedKey = new PluginKey<{ counts: Map<string, number>; set: DecorationSet }>('cited');
let listPicker: Picker | null = null;

function citedWidget(id: string, n: number): HTMLElement {
  const el = document.createElement('span');
  el.className = 'cited';
  el.textContent = String(n);
  el.title = `${n} 处引用了这一块`;
  el.dataset.of = id;
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!refs.api) return;
    const r = el.getBoundingClientRect();
    void refs.api.referrers(id).then((list) => {
      listPicker ??= Object.assign(new Picker('referrers'), { onPick: (f: Found) => { listPicker!.close(); refs.jump?.(f.id); } });
      listPicker.show(r.left - 240, r.bottom, list, '没有块引用它了');
    });
  });
  return el;
}

function citedSet(doc: PMNode, counts: Map<string, number>): DecorationSet {
  if (counts.size === 0) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === 'line') return false;
    const id = n.attrs.blockId as string | null;
    const k = id === null || n.type.name !== 'block' ? undefined : counts.get(id);
    if (k) decos.push(Decoration.widget(pos + 1 + n.firstChild!.nodeSize, () => citedWidget(id!, k), { side: -1, key: `cited:${id}:${k}`, ignoreSelection: true, stopEvent: () => true }));
    return true;
  });
  return DecorationSet.create(doc, decos);
}

export const Cited = Extension.create({
  name: 'cited',
  addProseMirrorPlugins: () => [
    new Plugin({
      key: citedKey,
      state: {
        init: () => ({ counts: new Map(), set: DecorationSet.empty }),
        apply: (tr, v, _old, state) => {
          const counts = tr.getMeta(citedKey) as Map<string, number> | undefined;
          if (counts) return { counts, set: citedSet(state.doc, counts) };
          return tr.docChanged ? { counts: v.counts, set: v.set.map(tr.mapping, tr.doc) } : v;
        },
      },
      props: { decorations: (state) => citedKey.getState(state)!.set },
    }),
  ],
});

/**
 * Keep the numbers up to date (main.ts): read them for every block on the page
 * when the page opens, after each save (a save may add or take out a
 * reference) and after each load (new blocks on the page).
 */
export function startCited(editor: Editor, saved: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = () => {
    const api = refs.api;
    if (!api) return;
    const ids: string[] = [];
    editor.state.doc.descendants((n) => {
      if (n.type.name === 'line') return false;
      if (n.type.name === 'block' && n.attrs.blockId) ids.push(n.attrs.blockId as string);
      return true;
    });
    void api.counts(ids.slice(0, 1000)).then((list) => {
      editor.view.dispatch(editor.state.tr.setMeta(citedKey, new Map(list)).setMeta('addToHistory', false));
    });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(read, 200); };
  editor.on('transaction', ({ transaction }) => { if (transaction.getMeta(saved) || transaction.getMeta(LOADING)) soon(); });
  read();
}
