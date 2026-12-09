// Saving while you type: half a second after the last change, when the window
// loses focus, and when it closes. Each save sends only what changed (see
// save-plan.ts); the answer gives new blocks their ids and times, and marks
// any block that could not be saved.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { BlockType, PageBelow, PageChunk, SaveBatch, SaveResult } from '../rows.ts';
import { readRows } from './doc.ts';
import { LOADING } from './load.ts';
import { afterSave, forget, planSave, savedFrom, withBelow, withChanged, withChunk, type Saved } from './save-plan.ts';

export const SAVE_DELAY_MS = 500;
const unsavedKey = new PluginKey<DecorationSet>('unsaved');
/** Transaction meta: this change came from a save, so do not save it again. */
export const SAVED = 'wastebook-save';
const fromSave = SAVED;

/** Marks blocks whose change was refused, as decorations: never part of the document, never saved. */
export const Unsaved = Extension.create({
  name: 'unsaved',
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: unsavedKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, set) => (tr.getMeta(unsavedKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
      },
      props: { decorations: (state) => unsavedKey.getState(state) },
    }),
  ],
});

export type Autosave = {
  /** Save now. */
  flush(): void;
  /** A chunk was loaded above: its blocks are known to be saved. */
  took(chunk: PageChunk): void;
  /** A chunk was loaded below an edge (`tailChain` before it went in): its blocks are known to be saved. */
  tookBelow(chunk: PageBelow, edge: string[]): void;
  /** These blocks left the page by unloading: not deleted, just no longer the page's business. */
  forget(ids: Set<string>): void;
  /** Main changed this block's type (step 23: a response taken back): known saved as it is now. */
  changed(id: string, type: BlockType | null, rev: number): void;
  /** The page now holds only this (a jump, step 17): what is saved is what it says. */
  reset(chunk: PageChunk): void;
  /** Nothing on the page differs from the database (after a save: nothing was refused, nothing is waiting). */
  clean(): boolean;
  saved(): Saved;
};

export function startAutosave(
  editor: Editor,
  loaded: PageChunk,
  api: { save(batch: SaveBatch): SaveResult },
  notice: HTMLElement,
): Autosave {
  let saved = savedFrom([...loaded.context, ...loaded.rows]);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = (closing = false) => {
    clearTimeout(timer);
    timer = undefined;
    const { view } = editor;
    // Mid-composition (typing Chinese with an input method), changing the
    // document would break the word being composed: wait for it to finish.
    if (view.composing && !closing) return;
    const rows = readRows(view.state.doc);
    const plan = planSave(saved, rows);
    if (plan.batch.ops.length === 0 && notice.textContent === '') return;
    const after = afterSave(saved, plan, plan.batch.ops.length ? api.save(plan.batch) : { ok: true, created: [], revs: [], failed: [] });
    saved = after.saved;
    if (closing) return;

    const tr = view.state.tr;
    for (const [i, c] of after.created) {
      const pos = rows[i]!.pos;
      tr.setNodeMarkup(pos, undefined, { ...tr.doc.nodeAt(pos)!.attrs, blockId: c.id, createdAt: c.createdAt });
    }
    const marks = after.failedRows.map((i) => {
      const pos = rows[i]!.pos;
      return Decoration.node(pos, pos + tr.doc.nodeAt(pos)!.nodeSize, { class: 'unsaved' });
    });
    tr.setMeta(unsavedKey, DecorationSet.create(tr.doc, marks));
    tr.setMeta('addToHistory', false); // undo skips this: it only records what the save did
    tr.setMeta(fromSave, true);
    view.dispatch(tr);

    const refused = after.failedRows.length + after.problems;
    notice.textContent = after.error !== null
      ? `保存出错：${after.error}。下次改动时重试。`
      : refused > 0
        ? `${refused} 块未保存：已在别处修改或删除。重新打开窗口可看到库里的版本。`
        : '';
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => flush(), SAVE_DELAY_MS);
  };

  editor.on('update', ({ transaction }) => { if (!transaction.getMeta(fromSave) && !transaction.getMeta(LOADING)) schedule(); });
  editor.view.dom.addEventListener('compositionend', schedule);
  window.addEventListener('blur', () => { if (timer !== undefined) flush(); });
  window.addEventListener('beforeunload', () => flush(true));
  return {
    flush: () => flush(),
    took: (chunk) => { saved = withChunk(saved, chunk); },
    tookBelow: (chunk, edge) => { saved = withBelow(saved, chunk, edge); },
    forget: (ids) => { saved = forget(saved, ids); },
    changed: (id, type, rev) => { saved = withChanged(saved, id, type, rev); },
    reset: (chunk) => { saved = savedFrom([...chunk.context, ...chunk.rows]); },
    clean: () => planSave(saved, readRows(editor.view.state.doc)).batch.ops.length === 0,
    saved: () => saved,
  };
}
