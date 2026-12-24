// When each block was written, in the zone the user set (step 18c): a date
// header above the first top-level block of each day, and each block's time
// at its right (data-time, drawn by page.css). Headers follow the page's line
// of days (`mainline`, days.ts: found in 0.18.3, a line written today in the
// middle of yesterday split yesterday in two): only top-level blocks on that
// line start a day. A block written on another day than the one it sits
// under (off the line, or a child written later than its parent's day) shows
// that day by its time (`whenOf`: 今天 09:05, 12月9日), and is marked
// `data-dated` for the room it takes.
//
// Step 53: a habit done with nothing written about it is no line of the page:
// its day's header counts them at its right end (✓ 3), and a press there shows
// them in their places, and puts them away again. They are blocks like any
// other, where they always were (nothing is written); only drawn with no
// height. What that asks of the caret, of deleting and of moving is logs.ts.
//
// All of it decorations, never saved, worked out again when the page changes
// or the zone does (a transaction with this plugin's meta).
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BlockType } from '../rows.ts';
import { mainline } from '../days.ts';
import { dayLabel, dayOf, timeOf, whenOf } from './clock.ts';
import { W } from './lang.ts';

/**
 * `away`: where the logs put away are, in page order. `open`: the days whose
 * logs are shown (YYYY-MM-DD), until the app closes. `held`: a log with no
 * words that stays shown because the caret is in it: its last word was just
 * deleted, or its day closed round it. It goes once the caret has left.
 */
type Drawn = { decos: DecorationSet; away: readonly number[]; open: ReadonlySet<string>; held: number | null };
type Asked = { toggle: string } | 'redraw';
const key = new PluginKey<Drawn>('days');

/** Whether a top-level block is one time a habit was done, with nothing written about it. */
const wordless = (n: PMNode): boolean =>
  (n.attrs.blockType as BlockType | null | undefined)?.kind === 'habit_log' && n.childCount === 1 && n.firstChild!.content.size === 0;

function draw(doc: PMNode, open: ReadonlySet<string>, held: number | null): Drawn {
  const decos: Decoration[] = [];
  const now = Date.now();
  const tops: { node: PMNode; offset: number; day: string | null }[] = [];
  doc.forEach((node: PMNode, offset: number) => {
    const at = node.attrs.createdAt as number | null;
    tops.push({ node, offset, day: at === null ? null : dayOf(at) });
  });
  const on = mainline(tops.map((t) => t.day));
  const under = new Map<number, string>(); // each top-level block's position: the day it sits under ('' above the first)
  const heads: { day: string; offset: number; at: number }[] = [];
  const ticks = new Map<string, number>(); // a day's logs with no words; one that sits under another day shows its own by its time, so it stays a line
  const away: number[] = [];
  let day = '';
  tops.forEach(({ node, offset, day: d }, i) => {
    if (on[i] && d !== day) { day = d!; heads.push({ day, offset, at: node.attrs.createdAt as number }); }
    under.set(offset, day);
    if (d === null || d !== day || !wordless(node)) return;
    ticks.set(day, (ticks.get(day) ?? 0) + 1);
    if (open.has(day) || offset === held) return;
    away.push(offset);
    decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'away' }));
  });
  for (const h of heads) {
    const { date, near } = dayLabel(h.at, now);
    const n = ticks.get(h.day) ?? 0;
    const shown = open.has(h.day);
    decos.push(Decoration.widget(h.offset, (view) => header(view, h.day, date, near, n, shown), {
      side: -1,
      key: `${h.day} ${near ?? ''} ${n}${shown ? ' open' : ''}`,
      stopEvent: (e) => (e.target as HTMLElement).closest?.('.ticks') !== null,
    }));
  }
  let section = '';
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'line') return false;
    if (parent === doc) section = under.get(pos) ?? '';
    const at = node.attrs.createdAt as number | null;
    if (node.type.name === 'block' && at !== null) {
      const own = dayOf(at) === section;
      decos.push(Decoration.node(pos, pos + node.nodeSize, own ? { 'data-time': timeOf(at) } : { 'data-time': whenOf(at, now), 'data-dated': '' }));
    }
    return true;
  });
  return { decos: DecorationSet.create(doc, decos), away, open, held };
}

function header(view: EditorView, day: string, date: string, near: string | null, ticks: number, open: boolean): HTMLElement {
  const h = document.createElement('h2');
  h.contentEditable = 'false';
  h.dataset.day = day; // YYYY-MM-DD, for tests and anyone reading the page
  const s = document.createElement('span');
  s.className = 'date';
  s.textContent = date;
  h.append(s);
  if (near) {
    const n = document.createElement('span');
    n.className = near === W.today ? 'near' : 'near past'; // step 53: only today has a colour
    n.textContent = near;
    h.append(n);
  }
  if (ticks) {
    const t = document.createElement('span');
    t.className = 'ticks'; // its ✓ is drawn (page.css)
    t.textContent = String(ticks);
    t.title = open ? W.close : W.open;
    t.setAttribute('role', 'button');
    t.setAttribute('aria-expanded', String(open));
    t.setAttribute('aria-label', `✓ ${ticks}`);
    // mousedown, not click: the editor keeps the focus and the caret.
    t.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      view.dispatch(view.state.tr.setMeta(key, { toggle: day } satisfies Asked).setMeta('addToHistory', false));
    });
    h.append(t);
  }
  return h;
}

/** The top-level log with no words the caret is in, or null. */
function caretLog(state: EditorState): number | null {
  const { $head } = state.selection;
  return $head.depth === 2 && wordless($head.node(1)) ? $head.before(1) : null;
}

export const Days = Extension.create({
  name: 'dayHeaders',
  addProseMirrorPlugins: () => [
    new Plugin<Drawn>({
      key,
      state: {
        init: (_, state) => draw(state.doc, new Set(), null),
        apply: (tr, prev, _old, state) => {
          const asked = tr.getMeta(key) as Asked | undefined;
          const at = caretLog(state);
          const held = at !== null && !prev.away.some((p) => tr.mapping.map(p) === at) ? at : null;
          if (!asked && !tr.docChanged && held === prev.held) return prev;
          let open = prev.open;
          if (asked && asked !== 'redraw') {
            const days = new Set(open);
            if (!days.delete(asked.toggle)) days.add(asked.toggle);
            open = days;
          }
          return draw(state.doc, open, held);
        },
      },
      props: { decorations: (state) => key.getState(state)?.decos },
    }),
  ],
});

/** Where the logs put away are, in page order. */
export const awayIn = (state: EditorState): readonly number[] => key.getState(state)?.away ?? [];

/** Draw every day header and time again (the zone changed): no change to the document, not in undo history, nothing to save. */
export const redrawTimes = (editor: Editor): void => {
  editor.view.dispatch(editor.state.tr.setMeta(key, 'redraw' satisfies Asked).setMeta('addToHistory', false));
};
