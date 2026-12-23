// Step 24 (ADR 0004 decision 4): an item's two ends, linked on the page.
//
// - The way forward, on an item block: a press anywhere on its line (step
//   25b, asked for after using 0.18.3: its second line, the words it started
//   from, said again what the panel says) opens the panel at the item. When
//   the panel no longer has it (closed more than three days ago, not an
//   item, merged), a card under the line says what became of it: how it
//   ended, where it stands, where it started and its last block (a press
//   jumps), 还没完 when it can open again (done or dropped), or the item it
//   was merged into (a press goes there).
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
import type { ActRequest, BlockType, FollowUp, ItemCard, ItemTag, Panel, Story } from '../rows.ts';
import { whenOf } from './clock.ts';
import { icon, PATHS } from './icons.ts';
import { ANSWER_TAGS } from './kinds.ts';
import { LOADING } from './load.ts';
import { CLOSED_TAGS } from './panel.ts';
import { habitEntries } from './habits.ts';
import { W } from './lang.ts';

export type FollowApi = {
  items(ids: string[]): Promise<[string, ItemTag[]][]>;
  stories(ids: string[]): Promise<Story[]>;
  followUps(id: string): Promise<FollowUp[]>;
  item(id: string): Promise<ItemCard | null>;
};

/** What this needs from the page (main.ts): write, jump, the panel as shown, and the page saved (a block made just now has no id yet); 还没完 on a card (step 25b). */
export const follow: {
  api: FollowApi | null;
  act: ((req: ActRequest) => void) | null;
  jump: ((id: string) => boolean) | null;
  panel: (() => Panel | null) | null;
  flush: (() => void) | null;
  reveal: ((item: string) => boolean) | null;
  reopen: ((item: string) => void) | null;
} = { api: null, act: null, jump: null, panel: null, flush: null, reveal: null, reopen: null };

type State = { tags: Map<string, ItemTag[]>; set: DecorationSet };
type Meta = { tags?: Map<string, ItemTag[]> };
const key = new PluginKey<State>('follow');

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};
const flat = (t: string) => t.replaceAll('\n', ' ');
/** What an item is called on the page: its title; before a review gives one (另起事项), 事项. */
const named = (title: string) => title || W.item;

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
  mark.setAttribute('aria-label', W.listOf(tags.map((t) => (t.follow > 0 ? W.followed(named(t.title), t.follow) : named(t.title))))); // no tooltip, as the count of references has none: the press shows it all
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
        for (const f of lists[k]!) entries.push({ words: followWords(f) || W.item, meta: whenOf(f.createdAt), run: () => { follow.jump?.(f.id); } });
        const n = below.get(t.item) ?? 0;
        if (n > 0) entries.push({ words: W.moreUnder(n), info: true });
        if (roleOf(block, t.item) !== 'start') entries.push({ words: tags.length > 1 ? W.notPartOf(named(t.title)) : W.notPart, quiet: true, run: () => follow.act?.({ act: 'not_part', item: t.item, block }) });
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
// The way forward (step 25b): a press on an item block's line.

/** Whether the panel shows this item now (open, put off, or closed in the last three days). */
const onPanel = (item: string) => { const p = follow.panel?.(); return !!p && [...p.open, ...p.later, ...p.closed].some((i) => i.id === item); };

/** Go to an item: the panel at its row if it has it, else its card under (x, y). */
function goTo(item: string, x: number, y: number): void {
  if (onPanel(item) && follow.reveal?.(item)) return;
  void follow.api?.item(item).then((c) => {
    if (!c) return;
    if (c.state === 'open' && follow.reveal?.(item)) return; // on the panel by now
    openCard(x, y, c);
  });
}

/** The card: how it ended and its title; where it stands; where it started and its last block; 还没完, or where it was merged. */
function openCard(x: number, y: number, c: ItemCard): void {
  closeMenu();
  const m = el('div', 'picker follow-menu item-card');
  const head = el('div', 'head-row');
  const tag = c.into ? W.merged : c.state === 'open' ? W.item : CLOSED_TAGS[c.state];
  head.append(el('span', `ctag${c.state === 'open' ? ' open' : ''}`, tag), el('span', 'ctitle', named(c.title)));
  m.append(head);
  if (c.progress.trim() !== '') m.append(el('div', 'quote', c.progress));
  const brow = (f: NonNullable<ItemCard['first']>, start: boolean): HTMLElement => {
    const r = el('div', `brow${f.gone ? ' gone' : ''}`);
    const words = flat(f.text);
    r.append(el('span', `dot ${start ? 'start' : 'after'}`), el('span', `words${words === '' ? ' empty' : ''}`, words === '' ? W.emptyBlock : words), el('span', 'when', whenOf(f.createdAt)));
    if (!f.gone) r.addEventListener('mousedown', (e) => { e.preventDefault(); closeMenu(); follow.jump?.(f.id); });
    return r;
  };
  if (c.first || c.last) {
    const thread = el('div', 'thread');
    if (c.first) thread.append(brow(c.first, true));
    if (c.count > 2) thread.append(el('div', 'between', W.moreBetween(c.count - 2)));
    if (c.last) thread.append(brow(c.last, false));
    m.append(thread);
  }
  if (c.into) {
    const into = c.into;
    const r = el('div', 'into');
    r.append(el('span', 'word', W.mergedInto), el('span', 'name', W.quoted(named(into.title))));
    r.addEventListener('mousedown', (e) => {
      e.preventDefault();
      closeMenu();
      goTo(into.item, x, y);
    });
    m.append(r);
  }
  if (c.can) {
    const foot = el('div', 'foot-row');
    const b = el('button', 'act', W.answers.not_done);
    b.type = 'button';
    b.addEventListener('mousedown', (e) => { e.preventDefault(); closeMenu(); follow.reopen?.(c.item); });
    foot.append(b);
    m.append(foot);
  }
  m.addEventListener('mousedown', (e) => e.preventDefault()); // the caret stays where it was
  document.body.append(m);
  menu = m;
  m.style.left = `${Math.max(8, Math.min(x, window.innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${y + 4 + m.offsetHeight > window.innerHeight ? Math.max(8, y - m.offsetHeight - 4) : y + 4}px`;
}

const sig = (v: unknown) => JSON.stringify(v);

function build(doc: PMNode, s: Omit<State, 'set'>): DecorationSet {
  if (s.tags.size === 0) return DecorationSet.empty;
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
        init: (): State => ({ tags: new Map(), set: DecorationSet.empty }),
        apply: (tr, v, _old, state) => {
          const m = tr.getMeta(key) as Meta | undefined;
          if (m) {
            const next = { tags: m.tags ?? v.tags };
            return { ...next, set: build(state.doc, next) };
          }
          return tr.docChanged ? { ...v, set: v.set.map(tr.mapping, tr.doc) } : v;
        },
      },
      props: {
        decorations: (state) => key.getState(state)!.set,
        // Step 25b: a press on an item block's line goes to its item (decided
        // 2026-12-09: the whole line). Its words cannot be edited
        // (keepItemWords), so the caret has nothing to do there: taken here,
        // before the editor's own handling would put it there. A press with a
        // key held, or on the line's own marks, is left to them.
        handleDOMEvents: {
          mousedown: (view, e) => {
            if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
            const t = e.target as HTMLElement;
            const line = t.closest<HTMLElement>('.line');
            const b = line?.parentElement;
            if (!line || !b?.classList.contains('block') || b.dataset.kind !== 'item' || t.closest('.imark, .cited')) return false;
            let item: string | undefined;
            try {
              const $p = view.state.doc.resolve(view.posAtDOM(line, 0));
              for (let d = $p.depth; d > 0 && item === undefined; d--) {
                const n = $p.node(d);
                const ty = n.type.name === 'block' ? n.attrs.blockType as BlockType | null | undefined : undefined;
                if (ty?.kind === 'item') item = ty.item;
              }
            } catch { return false; }
            if (!item) return false;
            e.preventDefault();
            const r = line.getBoundingClientRect();
            goTo(item, r.left, r.bottom);
            return true;
          },
        },
      },
    }),
  ],
});

// ---------------------------------------------------------------------------
// The block's menu (step 25): a right click on a block's line.

function blockMenu(blockEl: HTMLElement, x: number, y: number, state: EditorState): void {
  const id = blockEl.dataset.blockId;
  if (!id) return;
  const kind = blockEl.dataset.kind;
  if (kind === 'item' || kind === 'response' || kind === 'habit_log') return; // already an item's; or one time a habit was done (step 40)
  const on = key.getState(state)?.tags.get(id) ?? [];
  const p = follow.panel?.();
  const items = p ? [...p.open, ...p.later].filter((i) => !on.some((t) => t.item === i.id) && i.say) : [];
  const entries: Entry[] = [];
  if (items.length > 0) {
    entries.push({
      words: W.addTo,
      run: () => openMenu(x, y, W.addToHead, items.map((i) => ({
        words: i.title || (i.start ? flat(i.start.text) : W.item),
        run: () => follow.act?.({ act: 'add', item: i.id, block: id }),
      })), 'pick-item'),
    });
  }
  entries.push({ words: W.newItem, run: () => follow.act?.({ act: 'new', block: id }) });
  for (const t of on) {
    if (roleOf(id, t.item) === 'start') continue;
    entries.push({ words: W.notPartOf(named(t.title)), quiet: true, run: () => follow.act?.({ act: 'not_part', item: t.item, block: id }) });
  }
  entries.push(...habitEntries(id, kind, x, y)); // step 40
  openMenu(x, y, null, entries, 'block-menu');
}

/**
 * Read both ends for what is on the page, now and after each save, load
 * and change of the panel (`check`), and listen for the block menu.
 */
export function startFollow(editor: Editor, saved: string): { check(): void } {
  const { view } = editor;
  const dispatch = (m: Meta) => view.dispatch(view.state.tr.setMeta(key, m).setMeta('addToHistory', false));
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
      dispatch({ tags: new Map(tags) });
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
