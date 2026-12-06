// Saving while you type: half a second after the last change, when the window
// loses focus, and when it closes. Each save sends only what changed (see
// save-plan.ts); the answer gives new blocks their ids and times, and marks
// any block that could not be saved.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { PageRow, SaveBatch, SaveResult } from '../rows.ts';
import { afterSave, planSave, savedFrom, type DocRow } from './save-plan.ts';

export const SAVE_DELAY_MS = 500;
const unsavedKey = new PluginKey<DecorationSet>('unsaved');
const fromSave = 'wastebook-save'; // transaction meta: this change came from a save, so do not save it again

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

type Row = DocRow & { pos: number };

/** The editor's blocks in page order, with where each one is in the document. */
function readRows(doc: PMNode): Row[] {
  const rows: Row[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'block') return false;
    rows.push({ blockId: (node.attrs.blockId as string | null) ?? null, depth: doc.resolve(pos).depth, text: node.firstChild?.textContent ?? '', pos });
    return true;
  });
  return rows;
}

export function startAutosave(
  editor: Editor,
  loaded: PageRow[],
  api: { save(batch: SaveBatch): SaveResult },
  notice: HTMLElement,
): void {
  let saved = savedFrom(loaded);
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
      ? `保存出错：${after.error}。下次改动时会再试。`
      : refused > 0
        ? `有 ${refused} 块没存上：它们在别处被改过或删掉了（比如在命令行里）。窗口里对它们的修改还在，但没写进库；关掉窗口重新打开，会看到库里的版本。`
        : '';
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => flush(), SAVE_DELAY_MS);
  };

  editor.on('update', ({ transaction }) => { if (!transaction.getMeta(fromSave)) schedule(); });
  editor.view.dom.addEventListener('compositionend', schedule);
  window.addEventListener('blur', () => { if (timer !== undefined) flush(); });
  window.addEventListener('beforeunload', () => flush(true));
}
