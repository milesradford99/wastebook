// The window onto the page (ADR 0002): it holds a stretch of the stream around
// what you are looking at, and slides as you scroll. Above, the blocks the
// first row sits in are stubs: blocks whose own line is further up, not
// loaded. Below, rows after the last one may not be loaded either. Scrolling
// near an edge reads the next chunk from the database and puts it in place
// (opening stubs above, filling in below); scrolling far from an edge takes
// the rows out again, so the editor only ever holds a few screens.
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { ReplaceAroundStep } from '@tiptap/pm/transform';
import { dragging } from './drag.ts';
import type { Around, FoldRequest, FoldResult, PageBelow, PageChunk, PageRow } from '../rows.ts';
import { readRows, rowBlock, rowsToDoc, stubChain, subtreeOf, tailChain, type DocJSON, type EditorRow } from './doc.ts';
import type { Saved } from './save-plan.ts';
import { W } from './lang.ts';

/** Transaction meta: this change is a chunk being loaded, not an edit. */
export const LOADING = 'wastebook-load';

/** Transaction meta on a loading transaction: whether rows below the page are now not loaded. */
export const BOTTOM_OPEN = 'wastebook-bottom-open';
const edgesKey = new PluginKey<{ bottomOpen: boolean }>('edges');

/**
 * No edit may remove what the page needs to know where it sits in the stream.
 * Above: the stubs. Deleting one would delete, in the database, the rows under
 * it that the page has not loaded and you have not seen. Below, while rows
 * there are not loaded: the last row and the blocks it sits in, which may
 * hold unloaded rows too; and nothing may go after the last row, or it would
 * look as if it came right after it while in the database it would go after
 * the unloaded rows; nor a second copy of any of them. Only loading and
 * unloading change these. Stubs have no
 * line, and the bottom edge is screens away, so what is left is a selection
 * that covers them, like select all + delete.
 */
export const keepEdges = new Plugin<{ bottomOpen: boolean }>({
  key: edgesKey,
  state: {
    init: () => ({ bottomOpen: false }), // the page opens at the bottom
    apply: (tr, v) => { const open = tr.getMeta(BOTTOM_OPEN) as boolean | undefined; return open === undefined ? v : { bottomOpen: open }; },
  },
  filterTransaction: (tr, state) => {
    if (!tr.docChanged || tr.getMeta(LOADING) === true) return true;
    const stubs = stubChain(state.doc);
    if (stubs.length && stubChain(tr.doc).join() !== stubs.join()) return false;
    if (edgesKey.getState(state)!.bottomOpen) {
      const tail = tailChain(tr.doc);
      if (tail.join() !== tailChain(state.doc).join()) return false;
      // The same blocks, and only once each: a second copy of one (undo can
      // bring a block back with its id) would be saved as a new block placed
      // after the unloaded rows, while the page shows it before them.
      const count = new Map(tail.map((id) => [id, 0]));
      tr.doc.descendants((n) => {
        const id = n.attrs.blockId as string | null;
        if (id !== null && count.has(id)) count.set(id, count.get(id)! + 1);
        return n.type.name !== 'line';
      });
      if ([...count.values()].some((c) => c !== 1)) return false;
    }
    return true;
  },
});

const asLoading = (tr: Transaction): void => {
  tr.setMeta(LOADING, true);
  tr.setMeta('addToHistory', false); // undo is for your edits; loading and unloading are not
};

/** Where block `id` is in the document (a block or a stub), or -1. */
function find(doc: PMNode, id: string): number {
  let at = -1;
  doc.descendants((n, pos) => {
    if (at >= 0 || n.type.name === 'line') return false;
    if (n.attrs.blockId === id) at = pos;
    return at < 0;
  });
  return at;
}

/**
 * Where to read up from: the first row on the page that is saved and is not a
 * stub. Once the page is saved, the database holds the page in the same
 * order, and everything above that row in the database is what the page has
 * not loaded. null (read from the bottom) if the page holds no such row.
 */
export function anchorOf(rows: EditorRow[], saved: Saved): string | null {
  for (const r of rows) if (!r.stub && r.blockId !== null && saved.blocks.get(r.blockId)?.deleted === false) return r.blockId;
  return null;
}

/** Where to read down from: the last row on the page. While rows below are not loaded, keepEdges keeps it a saved block. */
export function lastAnchor(rows: EditorRow[]): string | null {
  const last = rows.at(-1);
  return last && !last.stub ? last.blockId : null;
}

/**
 * Put `chunk` (the rows just above what the page holds) in place, in `tr`.
 * The page's stubs S0 ⊃ S1 ⊃ … ⊃ Sk are the blocks the first loaded row sits
 * in, and the chunk ends right above that row, so it holds each Sj: as a row
 * if it reached Sj's line, as a stub of its own if not. For each Sj, deepest
 * first, the chunk's children of Sj go in at the start of Sj, and if the chunk
 * has Sj's line, the stub becomes a block with that line. What the page held
 * stays as it was (positions in it map through), so the caret, undo history
 * and marks are not disturbed.
 * Returns false, changing nothing, if the chunk does not fit: say a block in
 * it is already on the page because it was moved elsewhere meanwhile.
 */
export function insertChunk(tr: Transaction, chunk: PageChunk): boolean {
  if (chunk.rows.length === 0) return true;
  const schema = tr.doc.type.schema;
  const add = schema.nodeFromJSON(rowsToDoc(chunk.rows, chunk.context));
  const spine = stubChain(tr.doc);

  // The chunk's blocks along its last row's path must be the page's stubs.
  const along: PMNode[] = [];
  for (let n = add, j = 0; j < spine.length; j++) {
    const last = n.lastChild;
    if (!last || last.attrs.blockId !== spine[j] || (last.type.name !== 'block' && last.type.name !== 'stub')) return false;
    along.push((n = last));
  }
  const onPage = new Set<string>();
  tr.doc.descendants((n) => { if (n.attrs.blockId) onPage.add(n.attrs.blockId as string); return n.type.name !== 'line'; });
  for (const r of [...chunk.context, ...chunk.rows]) if (onPage.has(r.id) && !spine.includes(r.id)) return false;

  // The children a node brings in front of what the page holds: all of them,
  // minus its line, minus the next stub (the last child) unless it is the deepest.
  const front = (n: PMNode, deepest: boolean): PMNode[] => {
    const kids: PMNode[] = [];
    n.forEach((c) => { if (c.type.name !== 'line') kids.push(c); });
    return deepest ? kids : kids.slice(0, -1);
  };
  for (let j = spine.length - 1; j >= 0; j--) {
    const pos = j; // stubs have no line, so stub j opens at position j; the outer ones are still stubs
    const stub = tr.doc.nodeAt(pos)!;
    const from = along[j]!;
    const kids = front(from, j === spine.length - 1);
    if (from.type.name === 'stub') {
      if (kids.length) tr.insert(pos + 1, Fragment.fromArray(kids));
      continue;
    }
    // Wrap what the stub holds in the full block: its line and the new children first.
    // Never folded, even if it was folded elsewhere since its rows were
    // loaded: it holds them, so the page shows it open (keepFolded).
    const head = [from.firstChild!, ...kids];
    const block = from.type.create({ ...from.attrs, collapsed: false }, Fragment.fromArray(head));
    const insertAt = 1 + head.reduce((n, c) => n + c.nodeSize, 0);
    tr.step(new ReplaceAroundStep(pos, pos + stub.nodeSize, pos + 1, pos + stub.nodeSize - 1, new Slice(Fragment.from(block), 0, 0), insertAt, true));
  }
  const top = front(add, spine.length === 0);
  if (top.length) tr.insert(0, Fragment.fromArray(top));
  asLoading(tr);
  return true;
}

/**
 * Put `chunk` (the rows just below what the page holds) in place, in `tr`.
 * Its first row goes under one of the blocks along the bottom edge (or at the
 * top level); each row after that under the row it follows, or back out at
 * the block it belongs to. Everything goes in after what the page holds, so
 * nothing on the page moves. Returns false, changing nothing, if the chunk
 * does not fit: its first row does not belong under the bottom edge, or a
 * block in it is already on the page.
 */
export function insertBelow(tr: Transaction, chunk: PageBelow): boolean {
  const schema = tr.doc.type.schema;
  const edge = tailChain(tr.doc); // edge[k]: the block at depth k along the bottom
  if (chunk.rows.length) {
    const d = chunk.rows[0]!.depth;
    if (d > edge.length || (d === 0 ? null : edge[d - 1]) !== chunk.parent) return false;
    const onPage = new Set<string>();
    tr.doc.descendants((n) => { if (n.attrs.blockId) onPage.add(n.attrs.blockId as string); return n.type.name !== 'line'; });
    if (chunk.rows.some((r) => onPage.has(r.id))) return false;
  }
  // Each row goes either at the end of a block along the edge (a number: its
  // depth, -1 for the top level) or inside a row of this chunk.
  const atEdge = new Map<number, DocJSON[]>();
  const open: (number | DocJSON)[] = edge.map((_, k) => k);
  for (const r of chunk.rows) {
    const parent = r.depth === 0 ? -1 : open[r.depth - 1];
    if (parent === undefined) return false;
    const node = rowBlock(r);
    if (typeof parent === 'number') { const l = atEdge.get(parent) ?? []; l.push(node); atEdge.set(parent, l); }
    else parent.content!.push(node);
    open[r.depth] = node;
    open.length = r.depth + 1;
  }
  // Where each block along the edge ends is looked up again after every insert, so any order works.
  for (let k = edge.length - 1; k >= -1; k--) {
    const nodes = atEdge.get(k);
    if (!nodes) continue;
    let end = tr.doc.content.size;
    if (k >= 0) { const at = find(tr.doc, edge[k]!); end = at + tr.doc.nodeAt(at)!.nodeSize - 1; }
    tr.insert(end, Fragment.fromArray(nodes.map((n) => schema.nodeFromJSON(n))));
  }
  asLoading(tr);
  tr.setMeta(BOTTOM_OPEN, !chunk.atBottom);
  return true;
}

/**
 * Put rows just written at the bottom of the page (step 23: an answer's
 * item block and response) in place, in `tr`: under block `parent`, after
 * what it holds, or at the end of the page (null). `rows` are in page
 * order, the first one level under `parent`. Returns the blocks `parent`
 * sits in and itself, outermost first (what autosave's `withBelow` reads
 * them against), or null, changing nothing, when `parent` is not on the
 * page, is folded, or a row is already there.
 */
export function insertAtEnd(tr: Transaction, parent: string | null, rows: PageRow[]): string[] | null {
  if (rows.length === 0) return null;
  const onPage = new Set<string>();
  tr.doc.descendants((n) => { if (n.attrs.blockId) onPage.add(n.attrs.blockId as string); return n.type.name !== 'line'; });
  if (rows.some((r) => onPage.has(r.id))) return null;
  let end = tr.doc.content.size;
  const chain: string[] = [];
  if (parent !== null) {
    const at = find(tr.doc, parent);
    const node = at < 0 ? null : tr.doc.nodeAt(at);
    if (!node || node.type.name !== 'block' || node.attrs.collapsed) return null;
    const $at = tr.doc.resolve(at);
    for (let d = 1; d <= $at.depth; d++) chain.push($at.node(d).attrs.blockId as string);
    chain.push(parent);
    end = at + node.nodeSize - 1;
  }
  if (rows[0]!.depth !== chain.length) return null;
  const top: DocJSON[] = [];
  const open: DocJSON[] = [];
  for (const r of rows) {
    const k = r.depth - chain.length;
    if (k < 0 || k > open.length) return null;
    const node = rowBlock(r);
    (k === 0 ? top : open[k - 1]!.content!).push(node);
    open[k] = node;
    open.length = k + 1;
  }
  tr.insert(end, Fragment.fromArray(top.map((n) => tr.doc.type.schema.nodeFromJSON(n))));
  asLoading(tr);
  return chain;
}

/**
 * Take the rows above block `id` off the page, in `tr`. The blocks it sits in
 * stay, as stubs: their line and the rows under them before it go, and each
 * remembers its line, for the path at the top. What stays is not touched, so
 * the caret, undo history and marks map through. Returns false if `id` is not
 * a block on the page or nothing is above it.
 */
export function unloadAbove(tr: Transaction, id: string): boolean {
  const at0 = find(tr.doc, id);
  if (at0 < 0 || tr.doc.nodeAt(at0)!.type.name !== 'block') return false;
  const stub = tr.doc.type.schema.nodes.stub!;
  const depth = tr.doc.resolve(at0).depth;
  // Outermost first: each holder keeps only the path down to `id` and what comes after it.
  for (let k = 0; k <= depth; k++) {
    const at = find(tr.doc, id);
    const $at = tr.doc.resolve(at);
    const pathStart = k === depth ? at : $at.before(k + 1);
    if (k === 0) { if (pathStart > 0) tr.delete(0, pathStart); continue; }
    const start = $at.before(k);
    const holder = $at.node(k);
    if (holder.type.name === 'stub') { if (pathStart > start + 1) tr.delete(start + 1, pathStart); continue; }
    const end = start + holder.nodeSize;
    const s = stub.create({ blockId: holder.attrs.blockId, createdAt: holder.attrs.createdAt, text: holder.firstChild!.textContent });
    tr.step(new ReplaceAroundStep(start, end, pathStart, end - 1, new Slice(Fragment.from(s), 0, 0), 1, false));
  }
  if (!tr.docChanged) return false;
  asLoading(tr);
  return true;
}

/**
 * Take the rows below block `id` off the page, in `tr`: the rows under it,
 * and every row after it. Returns false if `id` is not a block on the page or
 * nothing is below it.
 */
export function unloadBelow(tr: Transaction, id: string): boolean {
  const at = find(tr.doc, id);
  if (at < 0 || tr.doc.nodeAt(at)!.type.name !== 'block') return false;
  const node = tr.doc.nodeAt(at)!;
  const $at = tr.doc.resolve(at);
  const cuts: [number, number][] = []; // in document order
  let after = at + 1 + node.firstChild!.nodeSize; // the end of its line
  let end = at + node.nodeSize - 1;
  if (end > after) cuts.push([after, end]);
  after = at + node.nodeSize;
  for (let k = $at.depth; k >= 1; k--) {
    end = $at.before(k) + $at.node(k).nodeSize - 1;
    if (end > after) cuts.push([after, end]);
    after = end + 1;
  }
  if (tr.doc.content.size > after) cuts.push([after, tr.doc.content.size]);
  if (cuts.length === 0) return false;
  for (const [from, to] of cuts.reverse()) tr.delete(from, to); // last first: earlier positions stay put
  asLoading(tr);
  tr.setMeta(BOTTOM_OPEN, true);
  return true;
}

/**
 * Replace everything the page holds with `around` (the stretch around a block
 * to jump to, step 17), in `tr`: its context as stubs at the top, its rows,
 * and, unless it reaches the bottom of the page, the bottom edge open, so
 * keepEdges holds it as it does after unloading below. A loading transaction.
 */
export function jumpTr(tr: Transaction, around: { context: PageRow[]; rows: PageRow[]; atBottom: boolean }): void {
  tr.replaceWith(0, tr.doc.content.size, tr.doc.type.schema.nodeFromJSON(rowsToDoc(around.rows, around.context)).content);
  asLoading(tr);
  tr.setMeta(BOTTOM_OPEN, !around.atBottom);
}

/** The ids of block `id` and the blocks it sits in, by depth: [top level, …, id]. */
export function chainOf(doc: PMNode, id: string): string[] {
  const at = find(doc, id);
  if (at < 0) return [];
  const $at = doc.resolve(at);
  const out: string[] = [];
  for (let d = 1; d <= $at.depth; d++) out.push($at.node(d).attrs.blockId as string);
  out.push(id);
  return out;
}

/** Ids of the blocks inside the node at `at` (not the node itself). */
const inside = (doc: PMNode, at: number): string[] => {
  const ids: string[] = [];
  doc.nodeAt(at)!.descendants((n) => { if (n.type.name === 'line') return false; if (n.attrs.blockId) ids.push(n.attrs.blockId as string); return true; });
  return ids;
};

/**
 * Fold block `id` on the page, in `tr` (step 15d): what it holds leaves the
 * page and it is marked folded. A caret or selection inside goes to the end
 * of its line. Returns the ids that left (the page must forget them: they
 * are saved, not deleted), or null if it is not a block holding blocks on
 * the page. The database must be folded first, and the page saved.
 */
export function foldTr(tr: Transaction, id: string): string[] | null {
  const at = find(tr.doc, id);
  const node = at < 0 ? null : tr.doc.nodeAt(at)!;
  if (!node || node.type.name !== 'block' || node.attrs.collapsed || node.childCount < 2) return null;
  const gone = inside(tr.doc, at);
  const from = at + 1 + node.firstChild!.nodeSize; // just after its line
  const to = at + node.nodeSize - 1;
  const { anchor, head } = tr.selection;
  const lineEnd = from - 1;
  tr.delete(from, to);
  tr.setNodeMarkup(at, undefined, { ...node.attrs, collapsed: true });
  if ((anchor > lineEnd && anchor < to) || (head > lineEnd && head < to)) tr.setSelection(TextSelection.create(tr.doc, lineEnd));
  asLoading(tr);
  return gone;
}

/**
 * Unfold block `id` on the page, in `tr`, given `below`: the rows just below
 * it, read after it was unfolded in the database. If everything it holds is
 * in `below`, it goes in under the block and nothing else on the page moves
 * (`fits`). If not, the rows after the block leave the page (`gone`: forget
 * them) and the first chunk of what it holds comes in; the window reads the
 * rest as you scroll down, as it does at any open bottom edge. `rows`: the
 * rows that came in. Null if it is not a block on the page holding nothing.
 */
export function unfoldTr(tr: Transaction, id: string, below: PageBelow): { fits: boolean; rows: PageRow[]; gone: string[] } | null {
  const at = find(tr.doc, id);
  const node = at < 0 ? null : tr.doc.nodeAt(at)!;
  if (!node || node.type.name !== 'block' || node.childCount !== 1) return null;
  const { rows, fits } = subtreeOf(below, id);
  tr.setNodeMarkup(at, undefined, { ...node.attrs, collapsed: false });
  if (fits) {
    const base = tr.doc.resolve(at).depth; // the block's depth; what it holds is one deeper
    const top: DocJSON[] = [];
    const open: DocJSON[] = [];
    for (const r of rows) {
      const b = rowBlock(r);
      (r.depth === base + 1 ? top : open[r.depth - base - 2]!.content!).push(b);
      open[r.depth - base - 1] = b;
      open.length = r.depth - base;
    }
    const schema = tr.doc.type.schema;
    if (top.length) tr.insert(at + node.nodeSize - 1, Fragment.fromArray(top.map((n) => schema.nodeFromJSON(n))));
    asLoading(tr);
    return { fits, rows, gone: [] };
  }
  const onPage = new Set(readRows(tr.doc).map((r) => r.blockId));
  unloadBelow(tr, id);
  const kept = new Set(readRows(tr.doc).map((r) => r.blockId));
  const gone = [...onPage].filter((b): b is string => b !== null && !kept.has(b));
  if (!insertBelow(tr, below)) return null; // cannot happen: the bottom edge now ends at this block
  return { fits, rows, gone };
}

type Autosave = {
  flush(): Promise<void>;
  flushNow(): void;
  took(chunk: PageChunk): void;
  tookBelow(chunk: PageBelow, edge: string[]): void;
  forget(ids: Set<string>): void;
  reset(chunk: PageChunk): void;
  clean(): boolean;
  saved(): Saved;
};

/** Screens kept above and below what you are looking at, once the window trims itself. */
export const KEEP_SCREENS = 2;
/** Load the next chunk when an edge of what is loaded is less than this many screens away. */
export const LOAD_SCREENS = 1;
/** Trim a side once it holds more than this many screens. */
export const TRIM_SCREENS = 4;

/**
 * Keep the window centred on what you are looking at: load near an edge
 * (until the top or the bottom of the page), trim a side that has grown far
 * from it. The line at the top of the window stays where it is on the screen
 * through all of it. Resolves once the first round (if the page is shorter
 * than the window) is done.
 */
export function startWindow(
  editor: Editor,
  api: { before(id: string | null): Promise<PageChunk>; after(id: string | null): Promise<PageBelow>; fold(req: FoldRequest): FoldResult; around(id: string): Around },
  autosave: Autosave,
  atTop0: boolean,
  notice: HTMLElement,
): { ready: Promise<void>; fold: FoldRun; jump(id: string, at?: number): boolean; back(): boolean; takeIn(parent: string | null, rows: PageRow[]): boolean } {
  const { view } = editor;
  const edges = { atTop: atTop0, atBottom: true };
  let busy = false;
  const mark = () => {
    if (edges.atTop) document.body.dataset.top = '1'; else delete document.body.dataset.top;
    if (edges.atBottom) document.body.dataset.bottom = '1'; else delete document.body.dataset.bottom;
  };
  const composed = () => new Promise<void>((done) => view.dom.addEventListener('compositionend', () => done(), { once: true }));
  const lines = () => [...view.dom.querySelectorAll<HTMLElement>('.block:not(.stub) > .line')];
  const idOf = (line: HTMLElement) => (line.parentElement as HTMLElement).dataset.blockId ?? null;

  // Change the document without moving what is on the screen: measure the
  // first line in view, change, scroll by what it moved.
  const steady = (change: (tr: Transaction) => boolean): Transaction | null => {
    const first = lines().find((l) => l.getBoundingClientRect().bottom > 0);
    const id = first ? idOf(first) : null;
    const before = first?.getBoundingClientRect().top;
    const tr = view.state.tr;
    if (!change(tr)) return null;
    const head = tr.mapping.mapResult(view.state.selection.head);
    const $was = view.state.selection.$head;
    const hadCaret = view.hasFocus();
    view.dispatch(tr);
    // The caret went with rows that left the page: let go of it, so typing
    // does not land somewhere else. Both the focus and the selection in the
    // page: an input method can type into a selection without focus.
    // Remember where it was: the next key typed goes back there (step 18).
    // Only while the editor has the focus: once it let go, the selection it
    // keeps has been mapped to wherever its row went, which means nothing.
    if (head.deleted) {
      view.dom.blur();
      getSelection()?.removeAllRanges();
      const id = $was.parent.type.name === 'line' ? ($was.node(-1).attrs.blockId as string | null) : null;
      if (hadCaret) lost = id === null ? null : { id, at: $was.parentOffset };
    }
    const moved = id ? view.dom.querySelector<HTMLElement>(`[data-block-id="${id}"] > .line`) : null;
    if (before !== undefined && moved) window.scrollBy(0, moved.getBoundingClientRect().top - before);
    return tr;
  };
  // Where the caret was when its row left the page (step 18), until it is
  // placed again: the next key typed while nothing has the focus jumps back
  // there (see the keydown listener below).
  let lost: { id: string; at: number } | null = null;
  const waitComposing = async () => { if (view.composing) await composed(); }; // changing the document mid-composition breaks the word being typed

  const loadAbove = async (): Promise<boolean> => {
    await waitComposing();
    await autosave.flush(); // the database must hold the page as it is: the chunk is read relative to it
    const chunk = await api.before(anchorOf(readRows(view.state.doc), autosave.saved()));
    await waitComposing();
    if (!steady((tr) => insertChunk(tr, chunk))) return misfit();
    autosave.took(chunk);
    edges.atTop = chunk.atTop;
    return true;
  };
  const loadBelow = async (): Promise<boolean> => {
    await waitComposing();
    await autosave.flush();
    const from = lastAnchor(readRows(view.state.doc));
    if (from === null) return misfit();
    const chunk = await api.after(from);
    await waitComposing();
    const edge = tailChain(view.state.doc);
    if (!steady((tr) => insertBelow(tr, chunk))) return misfit();
    autosave.tookBelow(chunk, edge);
    edges.atBottom = chunk.atBottom;
    return true;
  };
  const misfit = (): false => {
    notice.textContent = W.loadStopped;
    edges.atTop = edges.atBottom = true; // stop loading
    return false;
  };
  // Trim: only when everything is saved. A row that leaves the page with an
  // unsaved change would lose it, and the page could no longer tell that row
  // from one you deleted. Where to keep from is read once saved: saving
  // gives new blocks their ids.
  const trim = async (side: 'above' | 'below'): Promise<boolean> => {
    if (view.composing) return false;
    await autosave.flush();
    if (view.composing || dragging.on || !autosave.clean()) return false; // a drag may have begun while it saved
    const h = window.innerHeight;
    const id = side === 'above' ? keepFrom(KEEP_SCREENS * h) : keepTo(KEEP_SCREENS * h);
    if (id === null) return false;
    const before = new Set(readRows(view.state.doc).map((r) => r.blockId));
    const tr = steady((t) => (side === 'above' ? unloadAbove(t, id) : unloadBelow(t, id)));
    if (!tr) return false;
    const after = new Set(readRows(view.state.doc).map((r) => r.blockId));
    autosave.forget(new Set([...before].filter((b): b is string => b !== null && !after.has(b))));
    if (side === 'above') edges.atTop = false; else edges.atBottom = false;
    return true;
  };
  // The first saved row whose line is still within `keep` pixels above the
  // screen, and the last one within `keep` pixels below it.
  const keepFrom = (keep: number): string | null => {
    const all = lines();
    const k = all.findIndex((l) => l.getBoundingClientRect().bottom > -keep);
    for (let i = Math.max(k, 0); i < all.length; i++) if (idOf(all[i]!)) return i === 0 ? null : idOf(all[i]!);
    return null;
  };
  const keepTo = (keep: number): string | null => {
    const all = lines();
    const limit = window.innerHeight + keep;
    let k = all.length - 1;
    while (k > 0 && all[k]!.getBoundingClientRect().top > limit) k--;
    for (let i = k; i >= 0; i--) if (idOf(all[i]!)) return i === all.length - 1 ? null : idOf(all[i]!);
    return null;
  };

  const slide = async (): Promise<void> => {
    busy = true;
    document.body.dataset.loading = '1';
    try {
      for (let round = 0; round < 50; round++) {
        const h = window.innerHeight;
        const all = lines();
        const above = window.scrollY;
        const below = all.length ? all[all.length - 1]!.getBoundingClientRect().bottom - h : 0;
        let did = false;
        if (!edges.atTop && above < LOAD_SCREENS * h) did = await loadAbove();
        else if (!edges.atBottom && below < LOAD_SCREENS * h) did = await loadBelow();
        else if (dragging.on) { /* never trim mid-drag: see drag.ts */ }
        else if (above > TRIM_SCREENS * h) did = await trim('above');
        else if (below > TRIM_SCREENS * h) did = await trim('below');
        if (!did) break;
      }
    } catch (e) {
      notice.textContent = W.loadFailed((e as Error).message);
      edges.atTop = edges.atBottom = true;
    } finally {
      mark();
      busy = false;
      delete document.body.dataset.loading;
    }
  };
  // Fold or unfold the block at `pos` (step 15d): the database first, then
  // the page. Folding needs everything saved: what the block holds leaves the
  // page. Unfolding reads what it holds; if that does not come in one chunk,
  // the rows after the block leave the page too, which also needs everything
  // saved, so then (and with `fitOnly`) it unfolds only if it fits.
  const fold: FoldRun = (pos, collapse, fitOnly = false) => {
    if (busy || view.composing) return false;
    autosave.flushNow();
    const node = view.state.doc.nodeAt(pos);
    const id = node?.type.name === 'block' ? (node.attrs.blockId as string | null) : null;
    if (!node || id === null) return false;
    const gone = (): false => { notice.textContent = W.goneCannotFold; return false; };
    if (collapse) {
      if (node.attrs.collapsed || node.childCount < 2) return false;
      if (!autosave.clean()) { notice.textContent = W.unsavedNoFold; return false; }
      const r = api.fold({ id, collapsed: true, fit: false });
      if (!r.ok) return gone();
      const line = () => view.dom.querySelector<HTMLElement>(`[data-block-id="${id}"] > .line`);
      const top = line()?.getBoundingClientRect().top;
      const tr = view.state.tr;
      const left = foldTr(tr, id);
      if (left === null) return false;
      view.dispatch(tr);
      autosave.forget(new Set(left));
      // Keep its line where it was on the screen; if it was above the
      // screen (folded from inside), bring it into view.
      const now = line();
      if (now && top !== undefined && top >= 0) window.scrollBy(0, now.getBoundingClientRect().top - top);
      else now?.scrollIntoView({ block: 'nearest' });
    } else {
      if (!node.attrs.collapsed || node.childCount !== 1) return false;
      const r = api.fold({ id, collapsed: false, fit: fitOnly || !autosave.clean() });
      if (!r.ok) {
        if (r.reason === 'gone') return gone();
        if (!fitOnly) notice.textContent = W.unsavedNoUnfold;
        return false;
      }
      const chain = chainOf(view.state.doc, id);
      const tr = view.state.tr;
      const done = unfoldTr(tr, id, r.below!);
      if (!done) return false;
      view.dispatch(tr);
      if (done.fits) autosave.tookBelow({ parent: id, rows: done.rows, atBottom: true }, chain);
      else {
        autosave.forget(new Set(done.gone));
        autosave.tookBelow(r.below!, chain);
        edges.atBottom = false;
        mark();
      }
    }
    void slide(); // fill in or trim around what is on the screen now
    return true;
  };

  // Jump to block `id` (step 17: a reference, or the list of blocks that
  // refer to one). If its line is on the page, the caret goes there. If not,
  // the page is replaced with the stretch around it (`page:around`, which
  // unfolds any folded block it sits in): like unloading everything, that
  // needs a clean page, and the page then knows only what came in. Not in
  // undo history: undo items for rows that left are dropped by mapping, as
  // with any unloading. ⌘[ goes back to where the last jump started.
  let cameFrom: string | null = null;
  const here = (): string | null => {
    const { $from } = view.state.selection;
    if ($from.parent.type.name === 'line' && view.hasFocus()) {
      const id = $from.node(-1).attrs.blockId as string | null;
      if (id !== null && autosave.saved().blocks.has(id)) return id;
    }
    const first = lines().find((l) => l.getBoundingClientRect().bottom > 0);
    return first ? idOf(first) : null;
  };
  const jump = (id: string, offset = 0): boolean => {
    if (busy || view.composing) return false;
    const from = here();
    const at = find(view.state.doc, id);
    if (at < 0 || view.state.doc.nodeAt(at)!.type.name !== 'block') {
      autosave.flushNow();
      if (!autosave.clean()) { notice.textContent = W.unsavedNoJump; return false; }
      const r = api.around(id);
      if (!r.ok) { notice.textContent = W.blockDeleted; if (lost?.id === id) lost = null; return false; }
      const tr = view.state.tr;
      jumpTr(tr, r);
      view.dispatch(tr);
      autosave.reset({ context: r.context, rows: r.rows, atTop: r.atTop });
      edges.atTop = r.atTop;
      edges.atBottom = r.atBottom;
      mark();
    }
    cameFrom = from === id ? cameFrom : from;
    const pos = find(view.state.doc, id);
    const line = view.state.doc.nodeAt(pos + 1)!;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 2 + Math.min(offset, line.content.size))));
    view.focus();
    const el = view.dom.querySelector<HTMLElement>(`[data-block-id="${id}"] > .line`);
    el?.scrollIntoView({ block: 'center' });
    el?.classList.add('flash');
    setTimeout(() => el?.classList.remove('flash'), 1200);
    void slide(); // fill in above and below
    return true;
  };
  const back = (): boolean => (cameFrom === null ? false : jump(cameFrom));

  // Typing after the caret's row left the page (step 18): a key that types
  // (a character, or the input method starting) while nothing has the focus
  // jumps back to where the caret was, and the character lands there. Enter,
  // Backspace and Delete jump back too, but do nothing else: they would
  // change a line you cannot see yet. Placing the caret anywhere forgets it.
  view.dom.addEventListener('focus', () => { lost = null; });
  window.addEventListener('keydown', (e) => {
    if (lost === null || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return; // the search box, say
    const types = e.key.length === 1 || [...e.key].length === 1 || e.key === 'Process';
    if (!types && e.key !== 'Enter' && e.key !== 'Backspace' && e.key !== 'Delete') return;
    const to = lost;
    if (!jump(to.id, to.at)) { e.preventDefault(); return; } // not now (a 未存 block, loading) or gone: jump says which
    lost = null;
    if (!types) e.preventDefault();
  });

  // Rows just written at the bottom of the page (step 23), put on it when
  // the page holds its bottom; if not, they come in when it is scrolled to.
  // The database has them already: autosave learns them as saved.
  const takeIn = (parent: string | null, rows: PageRow[]): boolean => {
    if (!edges.atBottom) return false;
    let chain: string[] | null = null;
    steady((tr) => (chain = insertAtEnd(tr, parent, rows)) !== null);
    if (chain === null) return false;
    autosave.tookBelow({ parent, rows, atBottom: true }, chain);
    return true;
  };

  mark();
  window.addEventListener('scroll', () => { if (!busy) void slide(); }, { passive: true });
  return { ready: slide(), fold, jump, back, takeIn };
}

/** Fold (`collapse`) or unfold the block at `pos`; true if it was done. See startWindow. */
export type FoldRun = (pos: number, collapse: boolean, fitOnly?: boolean) => boolean;
