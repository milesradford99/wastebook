// Saving while you type: half a second after the last change, when the window
// loses focus, and when it closes. Each save sends only what changed (see
// save-plan.ts); the answer gives new blocks their ids and times, and marks
// any block that could not be saved.
//
// The routine save does not hold the page: it is sent, and you keep typing
// while the main process writes it (a synchronous save held the page 2–8 ms
// per save, most of it the round trip). Its answer is put in when it comes
// back: new blocks get their ids where they are by then (`landTr`, through
// whatever was typed meanwhile). One save at a time: the next one is planned
// only once the answer to the last is in, or it would send the same new
// blocks twice. The save on close, and the one before anything that needs
// the database to hold the page as it is (folding, jumping, an answer on the
// panel, the block menu: `flushNow`), still waits: it first takes in the
// answer to a save that is out (`settle`: main has written it already, since
// it reads the page's messages in order), then saves what is left.
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Mapping, type Mappable } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { BlockType, PageBelow, PageChunk, SaveBatch, SaveResult } from '../rows.ts';
import { readRows } from './doc.ts';
import { LOADING } from './load.ts';
import { afterSave, forget, planSave, savedFrom, withBelow, withChanged, withChunk, type AfterSave, type DocRow, type Plan, type Saved } from './save-plan.ts';
import { W } from './lang.ts';

export const SAVE_DELAY_MS = 500;
export const unsavedKey = new PluginKey<DecorationSet>('unsaved');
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

/**
 * Where a block is now that was at `pos` when a save was planned: `map` takes
 * positions then to positions now. -1 if it is gone. Followed by the start of
 * its line, which only moves with the block (typing, Enter, indenting and
 * the like move it; a change of kind leaves it) and goes only when the block
 * goes (deleted, joined onto the line above, dragged: a drag deletes and
 * inserts it, so a new block dragged while its save is out is saved again
 * as new, and the copy that was first written is deleted).
 */
export function whereNow(doc: PMNode, pos: number, map: Mappable): number {
  const r = map.mapResult(pos + 1, 1);
  if (r.deleted) return -1;
  const $p = doc.resolve(r.pos);
  return $p.parent.type.name === 'block' && $p.index() === 0 && $p.nodeAfter?.type.name === 'line' ? $p.before() : -1;
}

/**
 * What the editor does with a save's answer, added to `tr`: new blocks get
 * their ids and times, refused ones the 未存 mark. `rows` are the rows the
 * save was planned from; `map` takes their positions to `tr.doc` (null: lost
 * track, so nothing is placed, and the next save writes those blocks again
 * as new and deletes the first copies). Outside undo; schedules no save.
 */
export function landTr(tr: Transaction, rows: { pos: number }[], map: Mappable | null, after: AfterSave): Transaction {
  const marks: Decoration[] = [];
  if (map) {
    for (const [i, c] of after.created) {
      const at = whereNow(tr.doc, rows[i]!.pos, map);
      if (at < 0 || tr.doc.nodeAt(at)!.attrs.blockId !== null) continue;
      tr.setNodeAttribute(at, 'blockId', c.id).setNodeAttribute(at, 'createdAt', c.createdAt);
    }
    for (const i of after.failedRows) {
      const at = whereNow(tr.doc, rows[i]!.pos, map);
      if (at >= 0) marks.push(Decoration.node(at, at + tr.doc.nodeAt(at)!.nodeSize, { class: 'unsaved' }));
    }
  }
  tr.setMeta(unsavedKey, DecorationSet.create(tr.doc, marks));
  tr.setMeta('addToHistory', false); // undo skips this: it only records what the save did
  return tr.setMeta(fromSave, true);
}

export type SaveApi = {
  /** Send a save; `seq` names it for `settle`. */
  save(batch: SaveBatch, seq: number): Promise<SaveResult>;
  /** Save and wait for the answer. */
  saveNow(batch: SaveBatch): SaveResult;
  /** The answer to save `seq`, sent and not yet answered; waits for it. */
  settle(seq: number): SaveResult;
};

export type Autosave = {
  /** Save, without holding the page: resolves once a save started after this call is in. */
  flush(): Promise<void>;
  /** Save now and wait: once it returns, the database holds the page as it is, unless something was refused or an input method is composing. */
  flushNow(): void;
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

/** A save planned from the editor's document `at`; `map` follows that document's positions to the one now. */
type Out = { seq: number; round: number; plan: Plan; rows: (DocRow & { pos: number })[]; at: PMNode; map: Mapping; lost: boolean };
const NOTHING: SaveResult = { ok: true, created: [], revs: [], failed: [] };

export function startAutosave(editor: Editor, loaded: PageChunk, api: SaveApi, notice: HTMLElement): Autosave {
  const { view } = editor;
  let saved = savedFrom([...loaded.context, ...loaded.rows]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let out: Out | null = null; // sent, not answered yet
  let landing: { out: Out; after: AfterSave } | null = null; // answered; waiting to go into the editor while an input method composes
  let again = false; // a save was asked for while one was out
  let seq = 0;
  let rounds = 0; // saves begun (sent, or found to have nothing to send)
  const waiting: { from: number; done: () => void }[] = [];

  // Resolve the `flush` calls made before save `round` began.
  const finish = (round: number) => {
    for (let k = waiting.length - 1; k >= 0; k--) if (waiting[k]!.from < round) waiting.splice(k, 1)[0]!.done();
  };
  const plan = (round: number): Out => {
    const rows = readRows(view.state.doc);
    return { seq: 0, round, plan: planSave(saved, rows), rows, at: view.state.doc, map: new Mapping(), lost: false };
  };
  // An answer: what is known saved now, then the editor.
  const take = (o: Out, result: SaveResult) => {
    const after = afterSave(saved, o.plan, result);
    saved = after.saved;
    landing = { out: o, after };
  };
  const land = (): void => {
    const { out: o, after } = landing!;
    landing = null;
    const tr = view.state.tr;
    view.dispatch(landTr(tr, o.rows, o.lost || o.at !== tr.doc ? null : o.map, after));
    const refused = after.failedRows.length + after.problems;
    notice.textContent = after.error !== null
      ? W.saveFailed(after.error)
      : refused > 0
        ? W.saveRefused(refused)
        : '';
    finish(o.round);
  };
  const arrive = (o: Out, result: SaveResult) => {
    if (out !== o) return; // already taken in by `settle`
    out = null;
    take(o, result);
    // Mid-composition (typing Chinese with an input method), changing the
    // document would break the word being composed: it goes in once that
    // is done (compositionend schedules a save, which puts it in first).
    if (!view.composing) land();
    if (again) queueMicrotask(pump);
  };
  // The answer to a save that is out, now: asked of main, which has written it.
  const settle = () => { if (out) arrive(out, api.settle(out.seq)); };

  // The routine save.
  const pump = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (out) { again = true; return; }
    if (landing) { if (view.composing) { again = true; return; } land(); }
    again = false;
    const o = plan(++rounds);
    if (view.composing || (o.plan.batch.ops.length === 0 && notice.textContent === '')) { finish(o.round); return; }
    if (o.plan.batch.ops.length === 0) { take(o, NOTHING); land(); return; } // nothing to write: clear the marks and the notice
    o.seq = ++seq;
    out = o;
    api.save(o.plan.batch, o.seq).then((r) => arrive(o, r), (e: unknown) => arrive(o, { ok: false, error: (e as Error).message }));
  };

  // The save that waits: on close, and before anything that needs the
  // database to hold the page as it is.
  const flushNow = (closing = false): void => {
    clearTimeout(timer);
    timer = undefined;
    settle();
    if (landing && (closing || !view.composing)) land();
    if (view.composing && !closing) return; // no save mid-composition, except on close
    again = false;
    const o = plan(++rounds);
    if (o.plan.batch.ops.length === 0 && notice.textContent === '') { finish(o.round); return; }
    take(o, o.plan.batch.ops.length ? api.saveNow(o.plan.batch) : NOTHING);
    if (closing) { landing = null; return; }
    land();
  };

  // Follow the document from the one a save was planned from, so its answer
  // lands where its blocks are now. Every change goes through here, as one
  // transaction and the ones plugins appended to it; anything else (the
  // chain broken) and the answer's ids are not placed.
  editor.on('transaction', ({ transaction, appendedTransactions }) => {
    const o = out ?? landing?.out;
    if (!o || o.lost || editor.state.doc === o.at) return;
    const trs = [transaction, ...appendedTransactions];
    if (trs[0]!.before !== o.at || trs.at(-1)!.doc !== editor.state.doc) { o.lost = true; return; }
    for (const t of trs) o.map.appendMapping(t.mapping);
    o.at = editor.state.doc;
  });
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(pump, SAVE_DELAY_MS);
  };
  editor.on('update', ({ transaction }) => { if (!transaction.getMeta(fromSave) && !transaction.getMeta(LOADING)) schedule(); });
  view.dom.addEventListener('compositionend', schedule);
  window.addEventListener('blur', () => { if (timer !== undefined) pump(); });
  window.addEventListener('beforeunload', () => flushNow(true));
  // What autosave knows changes only with no save out: its answer is
  // reckoned from what was known when it was planned.
  return {
    flush: () => new Promise<void>((done) => { waiting.push({ from: rounds, done }); pump(); }),
    flushNow: () => flushNow(),
    took: (chunk) => { settle(); saved = withChunk(saved, chunk); },
    tookBelow: (chunk, edge) => { settle(); saved = withBelow(saved, chunk, edge); },
    forget: (ids) => { settle(); saved = forget(saved, ids); },
    changed: (id, type, rev) => { settle(); saved = withChanged(saved, id, type, rev); },
    reset: (chunk) => { settle(); landing = null; saved = savedFrom([...chunk.context, ...chunk.rows]); },
    clean: () => { settle(); return landing === null && planSave(saved, readRows(view.state.doc)).batch.ops.length === 0; },
    saved: () => saved,
  };
}
