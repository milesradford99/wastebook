// Step 24 (ADR 0004 decision 4): an item's two ends, linked on the page.
//
// - The way forward, on an item block: a second line under its title, the
//   words the item started from and how many blocks it has. A press opens
//   them in place, the item's thread as the panel draws it (where it started
//   hollow, the rest solid, oldest first); a press on one jumps there.
// - The way back, on a block an item holds: a small mark at the line's right
//   end, before its time, as the number of blocks referring to it is (second
//   round, decided 2026-12-09: a tag after the words was too loud): a flag,
//   and how many times the item was followed up (its item blocks). Only the
//   topmost block of an item is marked: a block under it on the same item
//   says nothing more. A press lists, for each item, its title (a press opens
//   the panel at it), its follow-ups, newest first, with what was said under
//   each (a press jumps there), and how many blocks under this one it holds.
//
// Step 25 (ADR 0004 decision 6; decided at its start: a right click on the
// block): a block's menu, 算进… (an item on the panel it is not on yet),
// 另起事项, and 不属于「…」 for each item it is on (not where one started:
// that is 非事项, on the panel). The tag's list ends with 不属于这件 too.
// Each writes a block at the bottom of the page through main (core's
// addToItem, newItem, notPart), as an answer does.
//
// Both ends are worked out by main when the page shows them (`page:items`,
// `page:stories`), never stored: read on open, after each save and load, and
// whenever the panel changes. Decorations only: never document content.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { ActRequest, BlockType, FollowUp, ItemTag, Panel, Story } from '../rows.ts';
import { whenOf } from './clock.ts';
import { icon, PATHS } from './icons.ts';
import { ANSWER_TAGS } from './kinds.ts';
import { LOADING } from './load.ts';

export type FollowApi = {
  items(ids: string[]): Promise<[string, ItemTag[]][]>;
  stories(ids: string[]): Promise<Story[]>;
  followUps(id: string): Promise<FollowUp[]>;
};

/** What this needs from the page (main.ts): write, jump, the panel as shown, and the page saved (a block made just now has no id yet). */
export const follow: {
  api: FollowApi | null;
  act: ((req: ActRequest) => void) | null;
  jump: ((id: string) => boolean) | null;
  panel: (() => Panel | null) | null;
  flush: (() => void) | null;
  reveal: ((item: string) => boolean) | null;
} = { api: null, act: null, jump: null, panel: null, flush: null, reveal: null };

type State = { tags: Map<string, ItemTag[]>; stories: Map<string, Story>; open: Set<string>; set: DecorationSet };
type Meta = { tags?: Map<string, ItemTag[]>; stories?: Map<string, Story>; open?: Set<string> };
const key = new PluginKey<State>('follow');

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};
const flat = (t: string) => t.replaceAll('\n', ' ');
/** What an item is called on the page: its title; before a review gives one (另起事项), 事项. */
const named = (title: string) => title || '事项';

// ---------------------------------------------------------------------------
// A small menu, under a point: rows to press, a title on top. Closed by a
// press elsewhere, Escape, scrolling or the window losing the focus. It never
// takes the caret from the editor.

// `title`: an item's name, heading its rows; `info`: words only, nothing to press.
type Entry = { words: string; meta?: string; sub?: string; run?(): void; quiet?: true; title?: true; info?: true };
let menu: HTMLElement | null = null;
const closeMenu = () => { menu?.remove(); menu = null; };
window.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target as Node)) closeMenu(); }, true);
window.addEventListener('keydown', (e) => { if (menu && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); } }, true);
window.addEventListener('scroll', closeMenu, { passive: true });
window.addEventListener('blur', closeMenu);

function openMenu(x: number, y: number, head: string | null, entries: Entry[], cls = ''): void {
  closeMenu();
  const m = el('div', `picker follow-menu ${cls}`.trim());
  if (head !== null) m.append(el('div', 'head', head));
  entries.forEach((e, i) => {
    const li = el('div', `item${e.quiet ? ' quiet' : ''}${e.title ? ' title' : ''}${e.info ? ' info' : ''}`);
    if (e.run) li.dataset.i = String(i);
    const words = el('div', 'words', e.words);
    li.append(words);
    if (e.meta !== undefined || e.sub !== undefined) {
      const meta = el('div', 'meta');
      if (e.sub) meta.append(el('span', 'where', e.sub));
      if (e.meta) meta.append(el('span', 'when', e.meta));
      li.append(meta);
    }
    m.append(li);
  });
  m.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!li) return;
    const e = entries[Number(li.dataset.i)]!;
    closeMenu();
    e.run?.();
  });
  m.addEventListener('mousemove', (ev) => {
    const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-i]');
    m.querySelectorAll('.item').forEach((x) => x.classList.toggle('chosen', x === li));
  });
  document.body.append(m);
  menu = m;
  m.style.left = `${Math.max(8, Math.min(x, window.innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${y + 4 + m.offsetHeight > window.innerHeight ? Math.max(8, y - m.offsetHeight - 4) : y + 4}px`;
}

// ---------------------------------------------------------------------------
// The way back: the tags at the end of a line.

/** What a follow-up says, in a line: each answer by its tag (struck ones left out), each comment by its words. */
export function followWords(f: FollowUp): string {
  const said = f.said.filter((s) => !s.withdrawn).map((s) => (s.answer ? [ANSWER_TAGS[s.answer], s.text].filter(Boolean).join(' ') : s.text)).filter(Boolean);
  return said.join(' · ');
}

function markWidget(block: string, tags: ItemTag[], below: Map<string, number>): HTMLElement {
  const follows = tags.reduce((n, t) => n + t.follow, 0);
  const mark = el('span', `imark${tags.every((t) => t.closed) ? ' closed' : ''}`);
  mark.contentEditable = 'false';
  mark.append(icon([...PATHS.item]));
  if (follows > 0) mark.append(el('span', 'n', String(follows)));
  mark.setAttribute('aria-label', tags.map((t) => (t.follow > 0 ? `${named(t.title)}，跟进 ${t.follow} 次` : named(t.title))).join('；')); // no tooltip, as the count of references has none: the press shows it all
  mark.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = mark.getBoundingClientRect();
    void Promise.all(tags.map((t) => follow.api?.followUps(t.item) ?? Promise.resolve([] as FollowUp[]))).then((lists) => {
      const p = follow.panel?.();
      const onPanel = (id: string) => !!p && [...p.open, ...p.later, ...p.closed].some((i) => i.id === id);
      const entries: Entry[] = [];
      tags.forEach((t, k) => {
        entries.push(onPanel(t.item) ? { words: named(t.title), title: true, run: () => { follow.reveal?.(t.item); } } : { words: named(t.title), title: true, info: true });
        for (const f of lists[k]!) entries.push({ words: followWords(f) || '事项', meta: whenOf(f.createdAt), run: () => { follow.jump?.(f.id); } });
        const n = below.get(t.item) ?? 0;
        if (n > 0) entries.push({ words: `下面还有 ${n} 块也在这件上`, info: true });
        if (roleOf(block, t.item) !== 'start') entries.push({ words: tags.length > 1 ? `不属于「${named(t.title)}」` : '不属于这件', quiet: true, run: () => follow.act?.({ act: 'not_part', item: t.item, block }) });
      });
      openMenu(Math.max(8, r.right - 240), r.bottom, null, entries, 'follow-ups');
    });
  });
  return mark;
}

// Which role a block has on an item, from the stories read (the tags do not carry it): only 'start' matters, for 不属于这件.
let lastStories = new Map<string, Story>();
const roleOf = (block: string, item: string) => lastStories.get(item)?.blocks.find((b) => b.id === block)?.role ?? null;

// ---------------------------------------------------------------------------
// The way forward: an item block's second line, and its thread when open.

function storyWidget(itemBlock: string, story: Story, open: boolean): HTMLElement {
  const box = el('div', `story${open ? ' open' : ''}`);
  box.contentEditable = 'false';
  const start = story.blocks.find((b) => b.role === 'start') ?? story.blocks[0];
  const rest = story.blocks.filter((b) => b !== start);
  // One row of the thread: its dot, the blocks it sits in, its words (a press jumps there), when (only while open).
  const trow = (b: Story['blocks'][number], cls: string): HTMLElement => {
    const r = el('div', `${cls}${b.gone ? ' gone' : ''}`);
    r.append(el('span', `dot ${b.role === 'start' ? 'start' : 'after'}`));
    const words = flat(b.text);
    const text = el('span', 'text');
    if (b.path?.length && cls !== 'lead') text.append(el('span', 'above', `${b.path.map((p) => p || '空白的块').join(' › ')} › `));
    text.append(el('span', `words${words === '' ? ' empty' : ''}`, words === '' ? '空白的块' : words));
    if (!b.gone) {
      text.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        follow.jump?.(b.id);
      });
    }
    r.append(text);
    return r;
  };
  if (!start) return box;
  // The second line: where it started, and how many blocks there are in
  // all; with more than that one, the number opens the rest here.
  const lead = trow(start, 'lead');
  if (rest.length > 0) {
    const n = el('span', 'n', `${story.blocks.length} 块`);
    n.title = open ? '收起' : '展开';
    n.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggle(itemBlock);
    });
    lead.append(n);
  }
  if (open) lead.append(el('span', 'when', whenOf(start.createdAt)));
  box.append(lead);
  if (open) {
    const thread = el('div', 'thread');
    for (const b of rest) {
      const r = trow(b, 'trow');
      r.append(el('span', 'when', whenOf(b.createdAt)));
      thread.append(r);
    }
    box.append(thread);
  }
  return box;
}

let viewRef: { dispatch(m: Meta): void; state(): State } | null = null;
const toggle = (itemBlock: string) => {
  if (!viewRef) return;
  const open = new Set(viewRef.state().open);
  if (open.has(itemBlock)) open.delete(itemBlock); else open.add(itemBlock);
  viewRef.dispatch({ open });
};

const sig = (v: unknown) => JSON.stringify(v);

function build(doc: PMNode, s: Omit<State, 'set'>): DecorationSet {
  if (s.tags.size === 0 && s.stories.size === 0) return DecorationSet.empty;
  const decos: Decoration[] = [];
  // A block, and what sits in it: marked only for items no block above it is
  // marked for (second round: only the topmost block of an item). Returns,
  // item by item, how many blocks here and below an item holds, so a mark
  // can say how many under it it stands for.
  const visit = (n: PMNode, pos: number, above: Set<string>): Map<string, number> => {
    const id = n.attrs.blockId as string | null;
    const tags = (id && s.tags.get(id)) || [];
    const inside = tags.length ? new Set([...above, ...tags.map((t) => t.item)]) : above;
    const below = new Map<string, number>();
    n.forEach((c, off) => {
      if (c.type.name !== 'block') return;
      for (const [item, k] of visit(c, pos + 1 + off, inside)) below.set(item, (below.get(item) ?? 0) + k);
    });
    const line = n.firstChild!;
    const mine = tags.filter((t) => !above.has(t.item));
    if (id && mine.length) {
      const under = new Map(mine.map((t) => [t.item, below.get(t.item) ?? 0]));
      decos.push(Decoration.widget(pos + 1 + line.nodeSize, () => markWidget(id, mine, under), { side: -1, key: `imark:${id}:${sig(mine)}:${sig([...under])}`, ignoreSelection: true, stopEvent: () => true }));
    }
    const t = n.attrs.blockType as BlockType | null | undefined;
    const story = id && t?.kind === 'item' ? s.stories.get(t.item) : undefined;
    if (id && story) {
      const open = s.open.has(id);
      decos.push(Decoration.widget(pos + 1 + line.nodeSize, () => storyWidget(id, story, open), { side: -1, key: `story:${id}:${open}:${sig(story)}`, ignoreSelection: true, stopEvent: () => true }));
    }
    for (const t of tags) below.set(t.item, (below.get(t.item) ?? 0) + 1);
    return below;
  };
  const top = (n: PMNode, base: number) => n.forEach((c, off) => {
    if (c.type.name === 'block') visit(c, base + off, new Set());
    else if (c.childCount && c.type.name !== 'line') top(c, base + off + 1);
  });
  top(doc, 0);
  return DecorationSet.create(doc, decos);
}

export const Follow = Extension.create({
  name: 'itemEnds',
  addProseMirrorPlugins: () => [
    new Plugin({
      key,
      state: {
        init: (): State => ({ tags: new Map(), stories: new Map(), open: new Set<string>(), set: DecorationSet.empty }),
        apply: (tr, v, _old, state) => {
          const m = tr.getMeta(key) as Meta | undefined;
          if (m) {
            const next = { tags: m.tags ?? v.tags, stories: m.stories ?? v.stories, open: m.open ?? v.open };
            return { ...next, set: build(state.doc, next) };
          }
          return tr.docChanged ? { ...v, set: v.set.map(tr.mapping, tr.doc) } : v;
        },
      },
      props: { decorations: (state) => key.getState(state)!.set },
    }),
  ],
});

// ---------------------------------------------------------------------------
// The block's menu (step 25): a right click on a block's line.

function blockMenu(blockEl: HTMLElement, x: number, y: number, state: EditorState): void {
  const id = blockEl.dataset.blockId;
  if (!id) return;
  const kind = blockEl.dataset.kind;
  if (kind === 'item' || kind === 'response') return; // already an item's
  const on = key.getState(state)?.tags.get(id) ?? [];
  const p = follow.panel?.();
  const items = p ? [...p.open, ...p.later].filter((i) => !on.some((t) => t.item === i.id) && i.say) : [];
  const entries: Entry[] = [];
  if (items.length > 0) {
    entries.push({
      words: '算进…',
      run: () => openMenu(x, y, '算进', items.map((i) => ({
        words: i.title || (i.start ? flat(i.start.text) : '事项'),
        run: () => follow.act?.({ act: 'add', item: i.id, block: id }),
      })), 'pick-item'),
    });
  }
  entries.push({ words: '另起事项', run: () => follow.act?.({ act: 'new', block: id }) });
  for (const t of on) {
    if (roleOf(id, t.item) === 'start') continue;
    entries.push({ words: `不属于「${named(t.title)}」`, quiet: true, run: () => follow.act?.({ act: 'not_part', item: t.item, block: id }) });
  }
  openMenu(x, y, null, entries, 'block-menu');
}

/**
 * Read both ends for what is on the page, now and after each save, load
 * and change of the panel (`check`), and listen for the block menu.
 */
export function startFollow(editor: Editor, saved: string): { check(): void } {
  const { view } = editor;
  viewRef = {
    dispatch: (m) => view.dispatch(view.state.tr.setMeta(key, m).setMeta('addToHistory', false)),
    state: () => key.getState(view.state)!,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  const read = () => {
    const api = follow.api;
    if (!api || editor.isDestroyed) return;
    const ids: string[] = [];
    const items = new Set<string>();
    view.state.doc.descendants((n) => {
      if (n.type.name === 'line') return false;
      if (n.type.name !== 'block') return true;
      if (n.attrs.blockId) ids.push(n.attrs.blockId as string);
      const t = n.attrs.blockType as BlockType | null | undefined;
      if (t?.kind === 'item') items.add(t.item);
      return true;
    });
    const n = ++asked;
    void Promise.all([api.items(ids.slice(0, 1000)), items.size ? api.stories([...items].slice(0, 1000)) : Promise.resolve([] as Story[])]).then(([tags, stories]) => {
      if (n !== asked || editor.isDestroyed) return; // a newer read is on its way
      lastStories = new Map(stories.map((s) => [s.item, s]));
      viewRef!.dispatch({ tags: new Map(tags), stories: lastStories });
    });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(read, 200); };
  editor.on('transaction', ({ transaction }) => { if (transaction.getMeta(saved) || transaction.getMeta(LOADING)) soon(); });
  view.dom.addEventListener('contextmenu', (e) => {
    const line = (e.target as HTMLElement).closest('.line');
    let b = line?.parentElement as HTMLElement | null | undefined;
    if (!b?.classList.contains('block')) return;
    e.preventDefault();
    if (!b.dataset.blockId) {
      // Written just now: saved first, so it has an id to point at.
      follow.flush?.();
      b = (view.dom.contains(b) ? b : null);
      if (!b?.dataset.blockId) return;
    }
    blockMenu(b, e.clientX, e.clientY, view.state);
  });
  read();
  return { check: soon };
}
