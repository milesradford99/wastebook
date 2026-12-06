// Loading the rows above what the page holds, as you scroll up. The page
// holds a stretch at the bottom of the stream. The blocks its first row sits
// in are stubs: blocks whose own line is further up, not loaded. A chunk is
// the rows just above, read from the database; putting it in place opens the
// stubs it reaches (their line and earlier children arrive) and may leave new
// stubs above it.
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { ReplaceAroundStep } from '@tiptap/pm/transform';
import type { PageChunk } from '../rows.ts';
import { readRows, rowsToDoc, stubChain, type EditorRow } from './doc.ts';
import type { Saved } from './save-plan.ts';

/** Transaction meta: this change is a chunk being loaded, not an edit. */
export const LOADING = 'wastebook-load';

/**
 * No edit may remove a stub. Deleting it would delete, in the database, the
 * rows under it that the page has not loaded and you have not seen. Only
 * loading opens a stub. Stubs have no line, so the caret never gets inside
 * one; what is left is a selection that covers one, like select all + delete.
 */
export const keepStubs = new Plugin({
  filterTransaction: (tr, state) => {
    if (!tr.docChanged || tr.getMeta(LOADING) === true) return true;
    const before = stubChain(state.doc);
    return before.length === 0 || stubChain(tr.doc).join() === before.join();
  },
});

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
    const head = [from.firstChild!, ...kids];
    const block = from.type.create(from.attrs, Fragment.fromArray(head));
    const insertAt = 1 + head.reduce((n, c) => n + c.nodeSize, 0);
    tr.step(new ReplaceAroundStep(pos, pos + stub.nodeSize, pos + 1, pos + stub.nodeSize - 1, new Slice(Fragment.from(block), 0, 0), insertAt, true));
  }
  const top = front(add, spine.length === 0);
  if (top.length) tr.insert(0, Fragment.fromArray(top));
  tr.setMeta(LOADING, true);
  tr.setMeta('addToHistory', false); // undo is for your edits; loading is not one
  return true;
}

type Autosave = { flush(): void; took(chunk: PageChunk): void; saved(): Saved };

/**
 * Load the rows above whenever the top of what is loaded is less than a
 * screen away, until the top of the page. The line at the top of the window
 * stays where it is on the screen. Resolves once the first round of loading
 * (if the page is shorter than the window) is done.
 */
export function startLoading(
  editor: Editor,
  api: { before(id: string | null): Promise<PageChunk> },
  autosave: Autosave,
  atTop: boolean,
  notice: HTMLElement,
): Promise<void> {
  const { view } = editor;
  let busy = false;
  const composed = () => new Promise<void>((done) => view.dom.addEventListener('compositionend', () => done(), { once: true }));

  const load = async (): Promise<void> => {
    while (!atTop && window.scrollY < window.innerHeight) {
      busy = true;
      document.body.dataset.loading = '1';
      try {
        if (view.composing) await composed(); // putting rows in mid-composition would break the word being typed
        autosave.flush(); // the database must hold the page as it is: the chunk is read relative to it
        const chunk = await api.before(anchorOf(readRows(view.state.doc), autosave.saved()));
        if (view.composing) await composed();
        // Keep the first line on the page where it is on the screen: measure it, put the chunk in, scroll by what it moved.
        const first = readRows(view.state.doc).find((r) => !r.stub);
        const line = () => (first ? (view.nodeDOM(first.pos) as HTMLElement | null) : null);
        const before = line()?.getBoundingClientRect().top;
        const tr = view.state.tr;
        if (!insertChunk(tr, chunk)) {
          notice.textContent = '往上的内容和库里对不上了（可能在别处改过），没有接着加载。关掉窗口重新打开就好。';
          atTop = true;
          break;
        }
        view.dispatch(tr);
        autosave.took(chunk);
        atTop = chunk.atTop;
        const moved = first ? (view.nodeDOM(tr.mapping.map(first.pos)) as HTMLElement | null) : null;
        if (before !== undefined && moved) window.scrollBy(0, moved.getBoundingClientRect().top - before);
      } catch (e) {
        notice.textContent = `往上加载出错：${(e as Error).message}`;
        atTop = true;
      } finally {
        busy = false;
        delete document.body.dataset.loading;
      }
    }
  };
  window.addEventListener('scroll', () => { if (!busy) void load(); }, { passive: true });
  return load();
}
