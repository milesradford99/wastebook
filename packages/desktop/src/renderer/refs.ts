// References to other blocks (step 17).
//
// A reference is an inline node in a line (`blockRef`): the id of the block
// it points at, and a copy of that block's words. It is saved as a run of the
// content, `{ t, r }` (core/content.ts). Whatever reads content alone (the
// CLI, search, the AI) reads the copy.
//
// On the page it shows the block's words as they are now: from the editor if
// that block is on the page (typing there changes the reference as you type),
// else as the main process last read them. A block deleted since shows its
// copy, struck through. What a reference shows of a block that refers to
// others in turn: those parts give only their own block's own words, no
// deeper (page.ts, `shownWords`; two blocks that refer to each other would
// otherwise each copy the other's copy, deeper on every refresh).
//
// The copy is kept up to date (decided at step 17's review): the page reads
// it at once and asks the main process for the blocks' saved words in the
// background (when the page opens, after each save and each load); a copy
// that differs is rewritten, once, as an ordinary edit of the block holding
// the reference (`refreshCopies`; not in undo history; autosave saves it).
//
// Clicking a reference jumps to its block (load.ts, `jump`); ⌘[ jumps back.
//
// Made by typing '((' (or '（（', as a Chinese input method types them) and a
// few words: a box lists the blocks they find (search, newest first); ↑ ↓
// choose, Enter or a click puts the reference in place of what was typed,
// Escape leaves the text as it is.
//
// A block that others refer to shows how many, at the right of its line, left
// of its time. Click the number for the list of them; click one to go there.
import { Extension, Node } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/core';
import type { Found, RefTarget } from '../rows.ts';
import { BLOCK_REF } from './doc.ts';
import { BLOCK_ID } from './links.ts';
import { LOADING } from './load.ts';
import { W } from './lang.ts';

/** What references need from the main process (preload.cjs). */
export type RefApi = {
  targets(ids: string[]): Promise<RefTarget[]>;
  search(query: string, limit?: number): Promise<Found[]>;
  referrers(id: string): Promise<Found[]>;
  counts(ids: string[]): Promise<[string, number][]>;
};

/** Set once the window is up (main.ts). Until then, and in Node tests, references only show the words they were made with. */
export const refs: { api: RefApi | null; jump: ((id: string) => boolean) | null; back: (() => boolean) | null } = { api: null, jump: null, back: null };

// ---------------------------------------------------------------------------
// The node, and what it shows.

/** The blocks references point at, as the main process last read them (as saved). */
const known = new Map<string, RefTarget>();
const asking = new Set<string>();
/** What references show of blocks that are on the page, read from the editor after each change. */
let onPage = new Map<string, string>();
const views = new Set<RefView>();

/** Forget what the main process said about the blocks references point at (after a jump: the page is new). */
export function forgetTargets(): void { known.clear(); }

/**
 * Step 25b (asked for after using 0.18.3, 2026-12-09: a reference spread the
 * whole block over the line): what a reference shows of a block's words, at
 * most `REF_CHARS` characters, a Chinese one (or any wide one) a whole
 * character, a letter, digit or space half of one, so a line of English is
 * not cut to a word. Cut, it ends with an ellipsis. Line breaks read as a
 * space. Only what is seen: the copy it keeps (`text`), search and wb have
 * the whole words.
 */
export const REF_CHARS = 10;
export function clipWords(words: string, most = REF_CHARS): string {
  const flat = words.replace(/\s*\n\s*/g, ' ');
  const wide = (c: string) => c.codePointAt(0)! >= 0x2e80; // CJK and what comes after it (full-width forms, emoji): a whole character
  let n = 0;
  for (const c of flat) n += wide(c) ? 1 : 0.5;
  if (n <= most) return flat;
  let out = '', w = 0;
  for (const c of flat) {
    const k = wide(c) ? 1 : 0.5;
    if (w + k > most) break;
    out += c;
    w += k;
  }
  return `${out.trimEnd()}…`;
}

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
    this.dom.textContent = words === '' ? W.emptyBlock : clipWords(words);
    this.dom.classList.toggle('gone', gone);
    this.dom.classList.toggle('empty', words === '');
    this.dom.title = gone ? W.deleted : '';
  }

  ignoreMutation(): boolean { return true; }
  destroy(): void { views.delete(this); }
}

/** A line's own words: its text without the references in it. */
const ownOf = (line: PMNode): string => { let w = ''; line.forEach((c) => { if (c.isText) w += c.text; }); return w; };

/**
 * What references show of the blocks on the page that they point at: each
 * one's line, where a reference in it shows only its own block's own words
 * (from the page if that block is here, else as last read), as `shownWords`
 * does in the main process.
 */
function shownOnPage(doc: PMNode, wanted: ReadonlySet<string>): Map<string, string> {
  const lines = new Map<string, PMNode>();
  doc.descendants((n) => {
    if (n.type.name === 'line') return false;
    const id = n.attrs.blockId as string | null;
    if (n.type.name === 'block' && id !== null) lines.set(id, n.firstChild!);
    return true;
  });
  const shown = new Map<string, string>();
  for (const id of wanted) {
    const line = lines.get(id);
    if (!line) continue;
    let w = '';
    line.forEach((c) => {
      if (c.isText) { w += c.text; return; }
      if (c.type.name !== BLOCK_REF) return;
      const inner = c.attrs.refId as string;
      const here = lines.get(inner);
      const there = known.get(inner);
      w += here ? ownOf(here) : there && !there.gone ? there.own : (c.attrs.text as string);
    });
    shown.set(id, w);
  }
  return shown;
}

/** Read again which blocks references point at are on the page, and ask for the others. */
function refresh(doc: PMNode): void {
  if (views.size === 0) return;
  const wanted = new Set([...views].map((v) => v.id));
  const found = shownOnPage(doc, wanted);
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

// When a block was written (今天 09:40, 12月5日), in the zone the user set (step 18c).
export { whenOf } from './clock.ts';
import { whenOf } from './clock.ts';

/** `words` as text nodes, each stretch that matches `query` (case ignored) in a <mark>. Never HTML. */
export function highlighted(el: HTMLElement, words: string, query: string): void {
  const q = query.trim().toLowerCase();
  if (q === '') { el.textContent = words; return; }
  const low = words.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(q); i !== -1; i = low.indexOf(q, at)) {
    if (i > at) el.append(words.slice(at, i));
    const m = document.createElement('mark');
    m.textContent = words.slice(i, i + q.length);
    el.append(m);
    at = i + q.length;
  }
  if (at < words.length) el.append(words.slice(at));
}

/**
 * One found block in a list (the (( box, the list of blocks that refer to
 * one, the search box): its words, the words searched for marked; under them
 * the blocks it sits in and when it was written. As text, never HTML.
 */
export function foundItem(f: Found, i: number, query: string): HTMLElement {
  const li = document.createElement('div');
  li.className = 'item';
  li.dataset.i = String(i);
  li.dataset.id = f.id;
  const words = document.createElement('div');
  words.className = 'words';
  const flat = f.text.replaceAll('\n', ' ');
  if (flat === '') { words.textContent = W.emptyBlock; words.classList.add('empty'); } else highlighted(words, flat, query);
  const meta = document.createElement('div');
  meta.className = 'meta';
  if (f.path?.length) {
    const where = document.createElement('span');
    where.className = 'where';
    where.textContent = f.path.map((p) => p || W.emptyBlock).join(' › ');
    meta.append(where);
  }
  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = whenOf(f.createdAt);
  meta.append(when);
  li.append(words, meta);
  return li;
}

/** What a box shows besides its list: a title on top, words to highlight, key hints at the bottom. */
type Frame = { head: string; query?: string; keys?: boolean };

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
    // The mouse chooses too, so one item is ever marked.
    this.el.addEventListener('mousemove', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (li && Number(li.dataset.i) !== this.chosen) { this.chosen = Number(li.dataset.i); this.mark(false); }
    });
    document.body.append(this.el);
  }

  get open(): boolean { return !this.el.hidden; }

  /** Show `items` (or `hint` if there are none) under the point x, y (viewport pixels). */
  show(x: number, y: number, items: Found[], hint: string, frame: Frame): void {
    this.items = items;
    this.chosen = 0;
    this.el.replaceChildren();
    const head = document.createElement('div');
    head.className = 'head';
    head.textContent = frame.head;
    this.el.append(head);
    if (items.length === 0 && hint !== '') {
      const p = document.createElement('div');
      p.className = 'hint';
      p.textContent = hint;
      this.el.append(p);
    }
    items.forEach((f, i) => this.el.append(foundItem(f, i, frame.query ?? '')));
    if (frame.keys && items.length > 0) {
      const foot = document.createElement('div');
      foot.className = 'foot';
      for (const [k, what] of [['↑↓', W.choose], ['↵', W.refer], ['esc', W.shut]] as const) {
        const span = document.createElement('span');
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        span.append(kbd, what);
        foot.append(span);
      }
      this.el.append(foot);
    }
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

  mark(scroll = true): void {
    this.el.querySelectorAll<HTMLElement>('.item').forEach((li, i) => li.classList.toggle('chosen', i === this.chosen));
    if (scroll) this.el.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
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

const searchKey = new PluginKey('refSearch');

/**
 * Where the / menu's 引用 put a '((' (slash.ts), so the box opens. Escape
 * then takes that '((' out again, as if it had never been asked for.
 */
export const fromMenu: { at: number } = { at: -1 };

export const RefSearch = Extension.create({
  name: 'refSearch',
  priority: 1000, // its keys (↑ ↓ Enter Escape, while the box is open) come before the editor's own
  addProseMirrorPlugins() {
    const editor = this.editor;
    let picker: Picker | null = null;
    let dismissed = -1; // Escape: the box stays closed for the (( that starts here
    let asked = '';
    const close = () => { picker?.close(); asked = ''; };
    const pick = (f: Found) => {
      const view = editor.view;
      const q = queryAt(view.state);
      close();
      fromMenu.at = -1;
      if (!q) return;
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
      if (words === '') { asked = ''; picker.show(at.left, at.bottom, [], '', { head: W.reference }); return; }
      if (words === asked && picker.open) return;
      asked = words;
      // Asked at once, as the search box does (step 18c's review): no waiting for typing to pause.
      const self = view.state.selection.$from.node(-1)?.attrs.blockId as string | null | undefined;
      void refs.api!.search(words).then((found) => {
        if (asked !== words || !queryAt(view.state)) return; // typed on meanwhile, or the (( is gone
        const pos = view.coordsAtPos(queryAt(view.state)!.from);
        picker!.show(pos.left, pos.bottom, found.filter((f) => f.id !== self), W.noResults, { head: W.reference, query: words, keys: true });
      });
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
            if (event.key === 'Escape') {
              const q = queryAt(view.state);
              close();
              if (q && q.from === fromMenu.at) view.dispatch(view.state.tr.delete(q.from, q.from + 2)); // the menu's '((' out again
              else dismissed = q?.from ?? -1;
              fromMenu.at = -1;
              return true;
            }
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
// It closes as the item mark's list does (follow.ts): a press anywhere else,
// Escape, scrolling, the window losing the focus. Until steps 24 and 25 only a pick
// closed it, and it stayed over the page.
// Listened for from the first time it opens (this file also loads in Node's tests, which have no window).
const closeList = () => { if (listPicker?.open) listPicker.close(); };
function makeList(): Picker {
  window.addEventListener('mousedown', (e) => { if (listPicker?.open && !listPicker.el.contains(e.target as globalThis.Node)) closeList(); }, true);
  window.addEventListener('keydown', (e) => { if (listPicker?.open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeList(); } }, true);
  window.addEventListener('scroll', closeList, { passive: true });
  window.addEventListener('blur', closeList);
  return Object.assign(new Picker('referrers'), { onPick: (f: Found) => { listPicker!.close(); refs.jump?.(f.id); } });
}

function citedWidget(id: string, n: number): HTMLElement {
  const el = document.createElement('span');
  el.className = 'cited';
  el.textContent = String(n);
  el.title = W.references(n);
  el.dataset.of = id;
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!refs.api) return;
    const r = el.getBoundingClientRect();
    void refs.api.referrers(id).then((list) => {
      listPicker ??= makeList();
      listPicker.show(r.right - 400, r.bottom, list, W.noReferences, { head: list.length ? W.references(list.length) : W.reference });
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

// ---------------------------------------------------------------------------
// Keeping the copies up to date.

/** The blocks the references on the page point at, each once. */
export function refIds(doc: PMNode): string[] {
  const ids = new Set<string>();
  doc.descendants((n) => {
    if (n.type.name === BLOCK_REF) ids.add(n.attrs.refId as string);
    return true;
  });
  return [...ids];
}

/**
 * The edit that brings the copies of references up to date: every reference
 * whose block is in `targets` (as saved), not gone, and shows words other
 * than its copy gets those words as its copy. Null if every copy is up to
 * date. Not in undo history (you did not type it); autosave saves it as an
 * ordinary edit of the block holding the reference. A block gone keeps its
 * copy: it is all that is left of it.
 */
export function refreshCopies(state: EditorState, targets: ReadonlyMap<string, RefTarget>): Transaction | null {
  const tr = state.tr;
  state.doc.descendants((n, pos) => {
    if (n.type.name !== BLOCK_REF) return true;
    const t = targets.get(n.attrs.refId as string);
    if (t && !t.gone && t.text !== n.attrs.text) tr.setNodeAttribute(pos, 'text', t.text);
    return false;
  });
  return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
}

/**
 * When the page opens, after each save (a save may add or take out a
 * reference, or change a block others refer to) and after each load (new
 * blocks on the page), read in the background (main.ts):
 * - how many blocks refer to each block on the page (the numbers);
 * - the saved words of every block a reference on the page points at; then
 *   rewrite the copies that differ (`refreshCopies`). Not while an input
 *   method is composing: then once it is done.
 */
export function startRefs(editor: Editor, saved: string): void {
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
    const wanted = refIds(editor.state.doc).slice(0, 1000);
    if (wanted.length === 0) return;
    void api.targets(wanted).then((got) => {
      for (const t of got) known.set(t.id, t);
      for (const v of views) v.show();
      rewrite();
    });
  };
  const rewrite = () => {
    if (editor.isDestroyed) return;
    if (editor.view.composing) { editor.view.dom.addEventListener('compositionend', () => setTimeout(rewrite), { once: true }); return; }
    const tr = refreshCopies(editor.state, known);
    if (tr) editor.view.dispatch(tr);
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(read, 200); };
  editor.on('transaction', ({ transaction }) => { if (transaction.getMeta(saved) || transaction.getMeta(LOADING)) soon(); });
  read();
}
