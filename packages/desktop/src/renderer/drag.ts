// Dragging a block with the mouse (step 15e). Press on a block's bullet (left
// of its line, as in Logseq; until step 16a the time was there) and drag: a line shows where it
// will go. Over the top half of a row it goes before that row; over the
// bottom half, after it, or into it as its first child if the pointer is
// further right (or the row already shows blocks under it, so the gap below
// its line is inside it). Everything under the block goes along. Escape lets
// go without moving. Near the top or bottom edge the window scrolls.
//
// Not the browser's drag and drop: that goes through HTML, and a block read
// back from HTML has no id (editor.ts), so it would be saved as a new block
// and the old one deleted. Here the block node itself moves, with its id: a
// save sends one `move` (save-plan.ts), and undo puts it back.
import { Extension } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { foot } from './foot.ts';

/** Where a drop puts the block, relative to the row it is dropped on. */
export type Where = 'before' | 'after' | 'child';

/**
 * Where in `doc` the block at `src` goes if dropped `where` the block at
 * `row` is: before it, after it (and everything under it), or first under
 * it. Null if that is no drop: into the block itself or anything under it,
 * or where it already is.
 */
export function dropAt(doc: PMNode, src: number, row: number, where: Where): number | null {
  const node = doc.nodeAt(src);
  const target = doc.nodeAt(row);
  if (node?.type.name !== 'block' || target?.type.name !== 'block') return null;
  const end = src + node.nodeSize;
  if (row >= src && row < end) return null;
  const to = where === 'before' ? row : where === 'child' ? row + 1 + target.firstChild!.nodeSize : row + target.nodeSize;
  return to === src || to === end ? null : to;
}

/**
 * Move the block at `src` to `to` (from `dropAt`), in `tr`: the same node,
 * with its id and everything under it. A caret or selection in it goes with
 * it. False if the document would not allow it (a stub left empty, say):
 * then do not dispatch `tr`.
 */
export function moveBlock(tr: Transaction, src: number, to: number): boolean {
  const node = tr.doc.nodeAt(src)!;
  const end = src + node.nodeSize;
  const { anchor, head } = tr.selection;
  if (tr.maybeStep(new ReplaceStep(src, end, Slice.empty)).failed) return false;
  const at = tr.mapping.map(to);
  if (tr.maybeStep(new ReplaceStep(at, at, new Slice(Fragment.from(node), 0, 0))).failed) return false;
  const inside = (p: number) => p > src && p < end;
  if (inside(anchor) || inside(head)) {
    const place = (p: number) => (inside(p) ? at + (p - src) : tr.mapping.map(p));
    tr.setSelection(TextSelection.create(tr.doc, place(anchor), place(head)));
  }
  return true;
}

// The block being dragged, as a node decoration: it is dimmed, and it maps
// through whatever else changes the document meanwhile (rows loaded or
// unloaded as the window scrolls), so at the drop it is found where it is now.
const dragKey = new PluginKey<DecorationSet>('drag');
const DRAG = 'wastebook-drag'; // transaction meta: the new decoration set

export const Dragging = Extension.create({
  name: 'dragging',
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: dragKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => (tr.getMeta(DRAG) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
      },
      props: {
        decorations: (state) => dragKey.getState(state),
        // A press on a block's bullet is ours alone. It must be taken here,
        // where it runs before the editor's own mouse handling (which then
        // skips a press that is answered true or has its default prevented),
        // not in a listener added to the editor's element, which runs after
        // it: then, when the press ends without a drop (a plain click, or
        // Escape), the editor takes it as a click on the block, selects the
        // whole block, and the next key typed replaces it.
        handleDOMEvents: { mousedown: (view, e) => press(view, e) },
      },
    }),
  ],
});

/** Where the page shows below the top bar (step 18c): the drag scrolls up from there. */
const topEdge = (): number => Math.max(0, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0);

/** Pixels the pointer must move before a press on a bullet becomes a drag. */
const START_PX = 4;
/** Within this many pixels of the top or bottom of the window, dragging scrolls it. */
const EDGE_PX = 48;
/** How far right of a row's line start, in its font's em, the pointer must be to drop into the row. */
const CHILD_EM = 2;

/**
 * Whether a drag is on. The window (load.ts) does not trim while it is: the
 * block being dragged may be many screens from where you are dropping it,
 * and trimmed off the page it could not be dropped. Loading goes on.
 */
export const dragging = { on: false };

let dropLine: HTMLElement | null = null; // where it will go; outside the editor, never part of the page

/** A press left of a block's line (its bullet column) starts a drag (true: the press is handled). Anything else is the editor's. */
function press(view: EditorView, e: MouseEvent): boolean {
  const el = e.target as HTMLElement;
  if (e.button !== 0 || view.composing || !el.classList.contains('block') || el.classList.contains('stub')) return false;
  const own = el.querySelector<HTMLElement>(':scope > .line');
  if (!own) return false;
  const r = own.getBoundingClientRect();
  // An image block's picture sits above its line (step 18c), its bullet beside the picture's top.
  const pic = el.querySelector<HTMLElement>(':scope > .image');
  const top = pic ? Math.min(r.top, pic.getBoundingClientRect().top) : r.top;
  if (e.clientX >= r.left || e.clientY < top || e.clientY > r.bottom) return false; // not on its bullet column
  e.preventDefault(); // no text selection, and the caret stays where it is
  const src0 = view.posAtDOM(el, 0) - 1;
  if (view.state.doc.nodeAt(src0)?.type.name === 'block') drag(view, src0, e.clientX, e.clientY);
  return true;
}

function drag(view: EditorView, src0: number, x0: number, y0: number): void {
  if (!dropLine) { dropLine = document.createElement('div'); dropLine.className = 'drop-line'; document.body.append(dropLine); }
  const line = dropLine;
  let x = x0;
  let y = y0;
  let started = false;
  let target: number | null = null;
  let frame = 0;

  const source = (): number | null => dragKey.getState(view.state)!.find()[0]?.from ?? null;
  const setSource = (set: DecorationSet, tr: Transaction = view.state.tr) => { tr.setMeta(DRAG, set); tr.setMeta('addToHistory', false); return tr; };

  // The row under the pointer (or the nearest one), and what a drop there means.
  const aim = () => {
    target = null;
    line.classList.remove('shown');
    const src = source();
    if (src === null) return;
    let best: HTMLElement | null = null;
    let gap = Infinity;
    for (const l of view.dom.querySelectorAll<HTMLElement>('.block:not(.stub, .away) > .line')) {
      const b = l.getBoundingClientRect();
      const d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
      if (d < gap) { gap = d; best = l; }
      if (d === 0) break;
    }
    if (!best) return;
    const b = best.getBoundingClientRect();
    const row = view.posAtDOM(best.parentElement!, 0) - 1;
    const node = view.state.doc.nodeAt(row);
    if (node?.type.name !== 'block') return;
    const em = parseFloat(getComputedStyle(best).fontSize);
    const where: Where = y < (b.top + b.bottom) / 2 ? 'before'
      : node.childCount > 1 || (!node.attrs.collapsed && x > b.left + CHILD_EM * em) ? 'child'
      : 'after';
    target = dropAt(view.state.doc, src, row, where);
    if (target === null) return;
    const main = view.dom.getBoundingClientRect();
    const left = b.left + (where === 'child' ? 1.5 * em : 0); // where a line one level deeper starts
    line.style.top = `${Math.round(where === 'before' ? b.top : b.bottom) - 1}px`;
    line.style.left = `${Math.round(left)}px`;
    line.style.width = `${Math.max(0, Math.round(main.right - left))}px`;
    line.classList.add('shown');
  };

  // Near an edge, scroll a little each frame, faster the closer the pointer is.
  const scroll = () => {
    frame = 0;
    const up = topEdge() + EDGE_PX - y; // below the window's top bar (step 18c), which takes no presses of the page's
    const down = y - (window.innerHeight - foot.h - EDGE_PX); // step 41: above the habit bar, when it is there
    const by = up > 0 ? -Math.ceil(up / 3) : down > 0 ? Math.ceil(down / 3) : 0;
    if (by === 0) return;
    window.scrollBy(0, by);
    aim();
    frame = requestAnimationFrame(scroll);
  };

  const move = (e: MouseEvent) => {
    x = e.clientX;
    y = e.clientY;
    if (!started) {
      if (Math.hypot(x - x0, y - y0) < START_PX) return;
      started = true;
      dragging.on = true;
      const node = view.state.doc.nodeAt(src0)!;
      view.dispatch(setSource(DecorationSet.create(view.state.doc, [Decoration.node(src0, src0 + node.nodeSize, { class: 'dragging' })])));
      document.body.classList.add('dragging');
    }
    aim();
    if (!frame) frame = requestAnimationFrame(scroll);
  };
  const end = (drop: boolean) => {
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('mouseup', up, true);
    window.removeEventListener('keydown', key, true);
    cancelAnimationFrame(frame);
    line.classList.remove('shown');
    document.body.classList.remove('dragging');
    dragging.on = false;
    if (!started) return;
    const src = source();
    const tr = setSource(DecorationSet.empty);
    if (drop && src !== null && target !== null) {
      const moved = view.state.tr;
      if (moveBlock(moved, src, target)) { view.dispatch(setSource(DecorationSet.empty, moved).setMeta('addToHistory', true)); return; }
    }
    view.dispatch(tr);
  };
  const up = () => end(true);
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', up, true);
  window.addEventListener('keydown', key, true);
}
