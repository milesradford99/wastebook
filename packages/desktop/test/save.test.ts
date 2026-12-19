// Saving, without a window: rows are changed the way the editor changes them,
// then planned (page side), applied (main side) and checked against the
// database. After every save the database must show exactly what the page
// shows, and planning again must find nothing to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { Store, text, plainText } from '@wastebook/core';
import { pageAfter, pageBefore } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { savedFrom, planSave, afterSave, withChunk, withBelow, forget, type DocRow } from '../src/renderer/save-plan.ts';
import { extensions } from '../src/renderer/editor.ts';
import { readRows, type DocJSON } from '../src/renderer/doc.ts';
import { insertChunk, anchorOf, insertBelow, unloadAbove, unloadBelow, lastAnchor } from '../src/renderer/load.ts';
import { tailChain } from '../src/renderer/doc.ts';
import { landTr, unsavedKey } from '../src/renderer/autosave.ts';
import type { DecorationSet } from '@tiptap/pm/view';
import { rowsToDoc } from '../src/renderer/doc.ts';
import { setType } from '../src/renderer/kinds.ts';
import { indent, outdent, moveUp, moveDown } from '../src/renderer/outline.ts';
import { moveBlock } from '../src/renderer/drag.ts';
import { history, undo, redo } from '@tiptap/pm/history';
import { TextSelection, type Command, type Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import { MARKS, type BlockType, type Mark, type PageChunk, type PageRow, type Run } from '../src/rows.ts';
import { BLOCK_REF, canonRuns, LINK, MARK_NAMES } from '../src/renderer/doc.ts';

const schema = getSchema(extensions);
// A run as the editor holds it: text with its marks and link, or a reference (step 17).
const inline = (x: Run): DocJSON => {
  if (x.r !== undefined) return { type: BLOCK_REF, attrs: { refId: x.r, text: x.t } };
  const marks = [...(x.m ?? []).map((m) => ({ type: MARK_NAMES[m] })), ...(x.h !== undefined ? [{ type: LINK, attrs: { href: x.h } }] : [])];
  return { type: 'text', text: x.t, ...(marks.length ? { marks } : {}) };
};
function docOf(rows: DocRow[]): DocJSON {
  const doc: DocJSON = { type: 'doc', content: [] };
  const open: DocJSON[] = [];
  for (const r of rows) {
    const attrs = { blockId: r.blockId, createdAt: null };
    const n: DocJSON = r.stub ? { type: 'stub', attrs, content: [] }
      : { type: 'block', attrs: { ...attrs, blockType: r.type ?? null }, content: [{ type: 'line', content: runsOfRow(r).map(inline) }] };
    (r.depth === 0 ? doc : open[r.depth - 1]!).content!.push(n);
    open[r.depth] = n;
    open.length = r.depth + 1;
  }
  return doc;
}
// What the editor does to its document (unloading, loading below), done to rows.
function viaEditor(rows: DocRow[], f: (tr: import('@tiptap/pm/state').Transaction) => boolean): { rows: DocRow[]; tail: string[] } {
  const tr = EditorState.create({ schema, doc: schema.nodeFromJSON(docOf(rows)) }).tr;
  assert.equal(f(tr), true);
  return { rows: readRows(tr.doc).map(({ pos: _, ...r }) => r), tail: tailChain(tr.doc) };
}
// What the editor does with a chunk: rows to document, insertChunk, and back.
function merged(chunk: PageChunk, rows: DocRow[]): DocRow[] {
  const tr = EditorState.create({ schema, doc: schema.nodeFromJSON(docOf(rows)) }).tr;
  assert.equal(insertChunk(tr, chunk), true, 'the chunk fits the page');
  return readRows(tr.doc).map(({ pos: _, ...r }) => r);
}
const stubRow = (r: { id: string; depth: number }): DocRow => ({ blockId: r.id, depth: r.depth, text: '', stub: true });
const pageRow = (r: PageRow): DocRow => ({ blockId: r.id, depth: r.depth, text: r.text, ...(r.runs ? { runs: r.runs } : {}), ...(r.type ? { type: r.type } : {}) });
// A row's content as runs (step 16d), and a row given new content: text and runs kept in step.
const runsOfRow = (r: { text: string; runs?: Run[] }): Run[] => r.runs ?? (r.text ? [{ t: r.text }] : []);
function withRuns<R extends DocRow>(r: R, runs: Run[]): R {
  const { runs: _, ...rest } = r;
  const c = canonRuns(runs);
  return { ...rest, text: runs.map((x) => x.t).join(''), ...(c ? { runs: c } : {}) } as R;
}
// Characters [a, b) of the runs: as the editor splits a line's text.
function sliceRuns(runs: Run[], a: number, b: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const r of runs) {
    const from = Math.max(a, at), to = Math.min(b, at + r.t.length);
    if (from < to) out.push({ ...r, t: r.t.slice(from - at, to - at) });
    at += r.t.length;
  }
  return out;
}
// The text with its marks the way Markdown writes them, so a test sees both.
const WRAP: Record<Mark, string> = { b: '**', i: '*', s: '~~', code: '`' };
// A link as [words](address), a reference as ((words → id)) (step 17).
const md = (r: { text: string; runs?: Run[] }) => runsOfRow(r).map((x) => {
  if (x.r !== undefined) return `((${x.t}→${x.r.slice(-4)}))`;
  const w = (x.m ?? []).map((m) => WRAP[m]).join('') + x.t + [...(x.m ?? [])].reverse().map((m) => WRAP[m]).join('');
  return x.h !== undefined ? `[${w}](${x.h})` : w;
}).join('');
// A row's type as Markdown would start the line (step 16c), so a test can see it beside the text.
const mark = (t: BlockType | undefined): string =>
  !t ? '' : t.kind === 'heading' ? '#'.repeat(t.level) + ' ' : t.kind === 'todo' ? (t.done ? '[x] ' : '[ ] ') : t.kind === 'image' ? `![${t.w}x${t.h}] ` : '> ';

/**
 * A window's worth of state, minus the window: rows as the editor holds them
 * (the last `limit` rows of the page, under stubs), and what it knows is saved.
 * `full` is the whole page: the rows above, which the page has not loaded and
 * cannot change, put together with what the page shows.
 */
function session(store: Store, limit = 1000) {
  const first = pageBefore(store, null, limit);
  let saved = savedFrom([...first.context, ...first.rows]);
  let rows: DocRow[] = [...first.context.map(stubRow), ...first.rows.map(pageRow)];
  let aboveFrom = first.atTop ? null : first.rows[0]!.id; // above = the page above this block
  let above: PageChunk | null = aboveFrom === null ? null : pageBefore(store, aboveFrom, 1_000_000);
  let belowFrom: string | null = null; // below = the page below this block (null: the page holds the bottom)
  let below: DocRow[] = [];
  // A row whose id the page does not know (it left the page by unloading, and
  // undo brought it back) is a new block to the page, as planSave treats it.
  const asPage = () => rows.map((r) => (r.blockId !== null && !r.stub && !saved.blocks.has(r.blockId) ? { ...r, blockId: null } : r));
  const full = () => [...(above ? merged(above, asPage()) : asPage()), ...below];
  const reread = () => {
    // Where the parts not loaded start, worked out the way the page does: from the first and last saved rows.
    if (aboveFrom !== null) aboveFrom = anchorOf(rows, saved) ?? aboveFrom;
    if (belowFrom !== null) belowFrom = lastAnchor(rows) ?? belowFrom;
    above = aboveFrom === null ? null : pageBefore(store, aboveFrom, 1_000_000);
    below = belowFrom === null ? [] : pageAfter(store, belowFrom, 1_000_000).rows.map(pageRow);
  };
  // Unloading needs everything saved first, like the page: otherwise it is skipped.
  // `pick` chooses the row to keep up to, once saved: saving can change ids (a copied row gets its own).
  const unload = (pick: () => string | null, side: 'above' | 'below'): boolean => {
    session.save();
    if (planSave(saved, rows).batch.ops.length) return false;
    const id = pick();
    if (id === null) return false;
    const cut = (tr: import('@tiptap/pm/state').Transaction) => (side === 'above' ? unloadAbove(tr, id) : unloadBelow(tr, id));
    // An empty new line at the page's end is not saved, so unloading may drop it:
    // compare what the database should show for the page (pageView).
    const savedPart = () => pageView(store, full());
    const before = savedPart();
    const out = viaEditor(rows, cut);
    const kept = new Set(out.rows.map((r) => r.blockId));
    saved = forget(saved, new Set(rows.map((r) => r.blockId).filter((id): id is string => id !== null && !kept.has(id))));
    rows = out.rows;
    if (side === 'above') aboveFrom = rows.find((r) => !r.stub)!.blockId;
    else belowFrom = rows.at(-1)!.blockId;
    reread();
    assert.deepEqual(savedPart(), before, 'unloading changes nothing about the page, only how much of it is shown');
    return true;
  };
  let expected = pageView(store, full());
  const session = {
    get expected() { return expected; },
    get rows() { return rows; },
    set rows(next: DocRow[]) { rows = next; },
    get full() { return full(); },
    save() {
      expected = pageView(store, full()); // decided from the database as it is before this save
      const plan = planSave(saved, rows);
      const result = applySave(store, plan.batch);
      const after = afterSave(saved, plan, result);
      saved = after.saved;
      // What the editor does with the answer: new blocks get their ids.
      rows = rows.map((r, i) => (after.created.has(i) ? { ...r, blockId: after.created.get(i)!.id } : r));
      return { plan, result, after };
    },
    /** Scroll up: save, then load the next `n` rows above, the way the page does. */
    load(n: number) {
      this.save();
      const before = full();
      const chunk = pageBefore(store, anchorOf(rows, saved), n);
      rows = merged(chunk, rows);
      saved = withChunk(saved, chunk);
      aboveFrom = chunk.atTop ? null : chunk.rows[0]!.id;
      reread();
      assert.deepEqual(full(), before, 'loading changes nothing about the page, only how much of it is shown');
      return chunk;
    },
    /** Scroll down: save, then load the next `n` rows below. */
    loadBelow(n: number) {
      if (belowFrom === null) return;
      this.save();
      const before = full();
      const chunk = pageAfter(store, lastAnchor(rows), n);
      const out = viaEditor(rows, (tr) => insertBelow(tr, chunk));
      saved = withBelow(saved, chunk, tailChain(EditorState.create({ schema, doc: schema.nodeFromJSON(docOf(rows)) }).doc));
      rows = out.rows;
      belowFrom = chunk.atBottom ? null : rows.at(-1)!.blockId;
      reread();
      assert.deepEqual(full(), before, 'loading below changes nothing about the page either');
    },
    /** Scroll far down: the rows above the k-th one (not a stub) leave the page. */
    unloadAbove(k: number) {
      return unload(() => {
        const shown = rows.filter((r) => !r.stub && r.blockId !== null);
        const keep = shown[Math.min(k, shown.length - 1)];
        return keep && keep.blockId !== rows.find((r) => !r.stub)!.blockId ? keep.blockId : null;
      }, 'above');
    },
    /** Scroll far up: the rows below the k-th one leave the page. */
    unloadBelow(k: number) {
      return unload(() => {
        const shown = rows.filter((r) => !r.stub && r.blockId !== null);
        const keep = shown[Math.min(k, shown.length - 1)];
        return keep && keep.blockId !== rows.at(-1)!.blockId ? keep.blockId : null;
      }, 'below');
    },
    get bottomOpen() { return belowFrom !== null; },
    /** Something else wrote to the rows above the page: read them again. */
    reread() { reread(); },
    pending() { return planSave(saved, rows).batch.ops; },
  };
  return session;
}

// What the database holds for the page, and what saving the page should leave
// there. Worked out here from the database, separately from the planner:
// - a row with no id, or a second copy of an id, is a new block;
// - so is a row whose block sits, in the database, inside a deleted block the
//   page is not bringing back (the database will not touch anything in there);
// - the new empty top-level lines the page ends with are not saved (step 25c: any other empty block is).
const dbView = (s: Store) => pageBefore(s, null, 1_000_000).rows.map((r) => `${'  '.repeat(r.depth)}${mark(r.type)}${md(r)}`);
function pageView(store: Store, rows: DocRow[]): string[] {
  const seen = new Set<string>();
  const known = rows.map((r) => { const ok = r.blockId !== null && !seen.has(r.blockId) && store.get(r.blockId) !== undefined; if (r.blockId) seen.add(r.blockId); return ok; });
  for (let changed = true; changed;) {
    changed = false;
    const onPage = new Set(rows.filter((_, i) => known[i]).map((r) => r.blockId!));
    rows.forEach((r, i) => {
      if (!known[i]) return;
      for (let p = store.get(r.blockId!)!.parentId; p !== null; p = store.get(p)!.parentId) {
        if (store.get(p)!.deletedAt !== null && !onPage.has(p)) { known[i] = false; changed = true; return; }
      }
    });
  }
  const fresh = (r: DocRow, i: number) => !known[i] && r.depth === 0 && r.text === '' && r.type?.kind !== 'image';
  const last = rows.findLastIndex((r, i) => !fresh(r, i));
  return rows.slice(0, last + 1).map((r) => `${'  '.repeat(r.depth)}${mark(r.type)}${md(r)}`);
}
function check(s: Store, w: ReturnType<typeof session>, msg = '') {
  assert.deepEqual(dbView(s), w.expected, `the database shows what the page shows ${msg}`);
  assert.deepEqual(w.pending(), [], `nothing left to save ${msg}`);
  // Every saved row now carries its block's id, in the same order as the database.
  const ids = pageBefore(s, null, 1_000_000).rows.map((r) => r.id);
  const onPage = w.full.map((r) => r.blockId).filter((id): id is string => id !== null && ids.includes(id));
  assert.deepEqual([...new Set(onPage)], ids, `every block in the database is on the page, with its id, in order ${msg}`);
}
const row = (text: string, depth = 0, blockId: string | null = null): DocRow => ({ blockId, depth, text });

function seeded(): { store: Store; ids: Record<string, string> } {
  const store = new Store(':memory:');
  const a = store.add(text('甲乙丙丁'));
  const p = store.add(text('父'));
  const c1 = store.add(text('子一'), { parent: p.id });
  const c2 = store.add(text('子二'), { parent: p.id });
  const z = store.add(text('最后一句'));
  return { store, ids: { a: a.id, p: p.id, c1: c1.id, c2: c2.id, z: z.id } };
}

test('typing into a block saves its new text as one edit, with the rev it was read at', () => {
  const { store, ids } = seeded();
  const w = session(store);
  w.rows = w.rows.map((r) => (r.blockId === ids.a ? { ...r, text: '甲乙丙丁戊' } : r));
  const { plan, result } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'edit', id: ids.a, rev: 1, text: '甲乙丙丁戊' }]);
  assert.equal(result.ok, true);
  assert.equal(store.get(ids.a!)!.rev, 2);
  check(store, w);
  w.rows = w.rows.map((r) => (r.blockId === ids.a ? { ...r, text: '甲乙丙丁戊己' } : r));
  w.save();
  assert.equal(store.get(ids.a!)!.rev, 3, 'the next save uses the rev the last one produced');
  check(store, w);
});

test('Enter in the middle: the first half keeps the block, the second half is added right after it', () => {
  const { store, ids } = seeded();
  const w = session(store);
  w.rows = [row('甲乙', 0, ids.a!), row('丙丁'), ...w.rows.slice(1)];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['edit', 'add']);
  assert.deepEqual(plan.batch.ops[1], { kind: 'add', key: 'new:1', text: '丙丁', place: { after: ids.a } });
  check(store, w);
  assert.equal(w.rows[1]!.blockId !== null, true, 'the new block now has its id');
});

test('Enter at the start of the first line: the new block goes before it, below older blocks not on the page', () => {
  const store = new Store(':memory:');
  for (let i = 0; i < 5; i++) store.add(text(`第 ${i} 句`));
  const w = session(store, 3); // the page shows 第 2..4 句
  w.rows = [row('新的一句'), ...w.rows];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops[0], { kind: 'add', key: 'new:0', text: '新的一句', place: { before: w.rows[1]!.blockId } });
  assert.deepEqual(dbView(store), ['第 0 句', '第 1 句', '新的一句', '第 2 句', '第 3 句', '第 4 句']);
});

test('Enter at the end of a parent: a new first child, and the children already there do not move', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const at = w.rows.findIndex((r) => r.blockId === ids.p);
  w.rows = [...w.rows.slice(0, at + 1), row('新的第一个子块', 1), ...w.rows.slice(at + 1)];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'add', key: `new:${at + 1}`, text: '新的第一个子块', place: { before: ids.c1 } }]);
  check(store, w);
});

test('Backspace at the start of a parent: its text joins the line above, its children follow, and it goes to the trash', () => {
  const { store, ids } = seeded();
  const w = session(store);
  // 甲乙丙丁 / 父 (子一, 子二) → 甲乙丙丁父 (子一, 子二)
  w.rows = [row('甲乙丙丁父', 0, ids.a!), row('子一', 1, ids.c1!), row('子二', 1, ids.c2!), row('最后一句', 0, ids.z!)];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops.map((o) => `${o.kind}`), ['edit', 'move', 'move', 'delete']);
  check(store, w);
  assert.deepEqual(store.trash(10).map((b) => plainText(b.content)), ['父']);
});

test('undo brings a joined block back with its id: it is restored, not written again', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const before = w.rows;
  w.rows = [row('甲乙丙丁父', 0, ids.a!), row('子一', 1, ids.c1!), row('子二', 1, ids.c2!), row('最后一句', 0, ids.z!)];
  w.save();
  w.rows = before; // undo
  const { plan } = w.save();
  assert.ok(plan.batch.ops.some((o) => o.kind === 'restore' && o.id === ids.p));
  assert.ok(!plan.batch.ops.some((o) => o.kind === 'add'));
  check(store, w);
  assert.deepEqual(store.trash(10), []);
});

test('deleting a parent with its children is one delete: the children go with it, and come back with it', () => {
  const { store, ids } = seeded();
  const w = session(store);
  w.rows = w.rows.filter((r) => ![ids.p, ids.c1, ids.c2].includes(r.blockId!));
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'delete', id: ids.p, rev: 1 }]);
  check(store, w);
});

test('found by the random test: a child removed on its own, then its parent deleted, then undo of the parent only: the child stays gone', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const all = w.rows;
  w.rows = all.filter((r) => ![ids.p, ids.c1, ids.c2].includes(r.blockId!)); // c1 removed earlier, then p with c2, saved together
  w.save();
  w.rows = all.filter((r) => r.blockId !== ids.c1); // undo brings back p and c2, but not c1
  w.save();
  check(store, w);
  assert.equal(store.get(ids.c1!)!.deletedAt !== null, true, 'restoring p would have brought c1 back; it is deleted on its own');
});

test('found by the random test: undo brings back a block whose old parent has since been deleted: it is saved as a new block', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const c1 = w.rows.find((r) => r.blockId === ids.c1)!;
  w.rows = w.rows.filter((r) => r.blockId !== ids.c1);
  w.save(); // c1 deleted
  w.rows = w.rows.filter((r) => ![ids.p, ids.c2].includes(r.blockId!));
  w.save(); // then its parent
  w.rows = [...w.rows, { ...c1, depth: 0 }]; // undo of the first delete only, at the top level
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['add'], 'the database cannot restore it while its parent is deleted');
  check(store, w);
  assert.notEqual(w.rows.at(-1)!.blockId, ids.c1);
});

test('undo brings back a parent and a child that were deleted separately, with the child shown above it: the parent is restored first', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const [a, p, c1, c2, z] = w.rows as [DocRow, DocRow, DocRow, DocRow, DocRow];
  w.rows = [a, p, c2, z];
  w.save(); // c1 deleted on its own
  w.rows = [a, z];
  w.save(); // then p, with c2
  w.rows = [a, { ...c1, depth: 0 }, p, c2, z]; // both back; c1 now sits above its old parent
  const { plan, result } = w.save();
  assert.deepEqual(plan.batch.ops.slice(0, 2).map((o) => o.kind === 'restore' && o.id), [ids.p, ids.c1], 'the parent first');
  assert.deepEqual(result.ok && result.failed, []);
  check(store, w);
});

test('a new empty line at the end of the page is not saved until it has text, unless something is written under it', () => {
  const { store } = seeded();
  const w = session(store);
  w.rows = [...w.rows, row('')];
  assert.deepEqual(w.save().plan.batch.ops, []);
  w.rows = [...w.rows, row('写在空行下面', 1)];
  assert.deepEqual(w.save().plan.batch.ops.map((o) => o.kind), ['add', 'add']);
  check(store, w);
});

test('step 25c: an empty block is saved, under another or between two; only the top-level lines the page ends with are not', () => {
  const { store, ids } = seeded(); // 甲乙丙丁 / 父 (子一 子二) / 最后一句
  const w = session(store);
  const [a, p, c1, c2, z] = w.rows as [DocRow, DocRow, DocRow, DocRow, DocRow];
  w.rows = [a, row(''), p, c1, row('', 1), c2, row('', 1), z, row(''), row('')];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops.map((o) => o.kind === 'add' && [o.text, o.place]), [
    ['', { after: ids.a }], ['', { after: ids.c1 }], ['', { after: ids.c2 }],
  ]);
  check(store, w);
  // What another window, or this one opened again, is given.
  assert.deepEqual(dbView(store), ['甲乙丙丁', '', '父', '  子一', '  ', '  子二', '  ', '最后一句']);
  // Written in later: the same block, edited.
  const id = w.rows[4]!.blockId;
  w.rows = w.rows.map((r, i) => (i === 4 ? { ...r, text: '补上' } : r));
  assert.deepEqual(w.save().plan.batch.ops, [{ kind: 'edit', id, rev: 1, text: '补上' }]);
  check(store, w);
  // Under a line not written yet, at the end of the page: both are saved.
  w.rows = [...w.rows.slice(0, 8), row(''), row('', 1)];
  assert.deepEqual(w.save().plan.batch.ops.map((o) => o.kind), ['add', 'add']);
  check(store, w);
  // Taken off the page, it is deleted, as any block is.
  w.rows = w.rows.slice(0, 8);
  assert.deepEqual(w.save().plan.batch.ops.map((o) => o.kind), ['delete']);
  check(store, w);
});

test('two blocks claiming one id: the second is saved as a new block', () => {
  const { store, ids } = seeded();
  const w = session(store);
  w.rows = [...w.rows, row('甲乙丙丁的副本', 0, ids.a!)];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['add']);
  check(store, w);
  assert.notEqual(w.rows.at(-1)!.blockId, ids.a);
});

test('a block changed somewhere else is not overwritten; everything else is still saved, and it is retried', () => {
  const { store, ids } = seeded();
  const w = session(store);
  store.edit(ids.a!, 1, text('命令行里改的')); // another writer, after the window read it
  w.rows = w.rows.map((r) => (r.blockId === ids.a ? { ...r, text: '窗口里改的' } : r.blockId === ids.z ? { ...r, text: '最后一句，改了' } : r));
  const { result, after } = w.save();
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok && result.failed, [{ op: 0, reason: 'conflict' }]);
  assert.deepEqual(after.failedRows, [0]);
  assert.equal(plainText(store.get(ids.a!)!.content), '命令行里改的', 'the other writer\'s text stays');
  assert.equal(plainText(store.get(ids.z!)!.content), '最后一句，改了');
  assert.deepEqual(w.pending().map((o) => o.kind), ['edit'], 'still unsaved, so the next save tries again');
});

test('the main process refuses a batch that is not the expected shape', () => {
  assert.throws(() => parseBatch(null));
  assert.throws(() => parseBatch({ ops: [{ kind: 'drop table' }] }));
  assert.throws(() => parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: '1', text: 'a' }] }));
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'x', text: 'a', place: { after: 'new:0' } }] }), /key/);
  assert.deepEqual(parseBatch({ ops: [] }), { ops: [] });
  // Block types (step 16c): only the ones there are, in their one form.
  const png = `${'0f'.repeat(32)}.png`;
  for (const type of [{ kind: 'code' }, { kind: 'heading', level: 4 }, { kind: 'heading' }, { kind: 'todo' }, { kind: 'todo', done: 1 }, { kind: 'quote', level: 1 }, 'todo',
    // Step 18c: an image names a file by its hash, with a whole-pixel size; nothing else.
    { kind: 'image' }, { kind: 'image', file: png, w: 10 }, { kind: 'image', file: '../x.png', w: 10, h: 10 }, { kind: 'image', file: png, w: 0, h: 10 }, { kind: 'image', file: png, w: 10, h: 10, alt: 'x' }]) {
    assert.throws(() => parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: 1, type }] }), /type/, JSON.stringify(type));
  }
  assert.throws(() => parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: 1 }] }), /text, the type or both/);
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'a', place: { parent: null }, type: null }] }), /type/);
  assert.deepEqual(parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: 1, type: null }] }), { ops: [{ kind: 'edit', id: 'x', rev: 1, type: null }] });
});

test('a block made a heading, a to-do or a quote is saved as one edit of its type; text and type changed together are one edit', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const at = (id: string) => w.rows.findIndex((r) => r.blockId === id);
  const set = (id: string, change: Partial<DocRow>) => { w.rows = w.rows.map((r, i) => (i === at(id) ? { ...r, ...change } : r)); };
  set(ids.a!, { type: { kind: 'heading', level: 2 } });
  set(ids.z!, { type: { kind: 'todo', done: false }, text: '买牛奶' });
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [
    { kind: 'edit', id: ids.a, rev: 1, type: { kind: 'heading', level: 2 } },
    { kind: 'edit', id: ids.z, rev: 1, text: '买牛奶', type: { kind: 'todo', done: false } },
  ]);
  assert.deepEqual([store.get(ids.a!)!.kind, store.get(ids.a!)!.props, plainText(store.get(ids.a!)!.content)], ['heading', { level: 2 }, '甲乙丙丁'], 'the words stay as they were');
  assert.equal(store.get(ids.z!)!.rev, 2, 'one op, one rev');
  check(store, w);
  set(ids.z!, { type: { kind: 'todo', done: true } });
  assert.deepEqual(w.save().plan.batch.ops, [{ kind: 'edit', id: ids.z, rev: 2, type: { kind: 'todo', done: true } }], 'ticking it is an edit too');
  assert.equal(store.get(ids.z!)!.rev, 3);
  w.rows = w.rows.map((r) => { if (r.blockId !== ids.a) return r; const { type: _, ...plain } = r; return plain; });
  assert.deepEqual(w.save().plan.batch.ops, [{ kind: 'edit', id: ids.a, rev: 2, type: null }], 'back to plain text');
  assert.equal(store.get(ids.a!)!.kind, 'text');
  check(store, w);
});

test('marking a stretch bold, or code, is saved as one edit of the whole content; taking the marks off saves plain text', () => {
  const { store, ids } = seeded();
  const w = session(store);
  const set = (id: string, runs: Run[]) => { w.rows = w.rows.map((r) => (r.blockId === id ? withRuns(r, runs) : r)); };
  set(ids.a!, [{ t: '甲' }, { t: '乙丙', m: ['b'] }, { t: '丁' }]);
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'edit', id: ids.a, rev: 1, text: '甲乙丙丁', runs: [{ t: '甲' }, { t: '乙丙', m: ['b'] }, { t: '丁' }] }]);
  assert.deepEqual(store.get(ids.a!)!.content, { v: 1, runs: [{ t: '甲' }, { t: '乙丙', m: ['b'] }, { t: '丁' }] });
  check(store, w);
  set(ids.a!, [{ t: '甲乙丙丁' }]);
  assert.deepEqual(w.save().plan.batch.ops, [{ kind: 'edit', id: ids.a, rev: 2, text: '甲乙丙丁' }], 'no runs: no marks');
  assert.deepEqual(store.get(ids.a!)!.content, text('甲乙丙丁'));
  w.rows = [...w.rows, withRuns(row('', 0), [{ t: '跑 ' }, { t: 'npm test', m: ['code'] }])];
  assert.deepEqual(w.save().plan.batch.ops.map((o) => o.kind === 'add' && o.runs), [[{ t: '跑 ' }, { t: 'npm test', m: ['code'] }]], 'a new block with marks');
  check(store, w);
});

test('the main process refuses runs that are not the text, or carry marks it does not know', () => {
  const edit = (runs: unknown, t = 'ab') => parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: 1, text: t, runs }] });
  assert.throws(() => edit([{ t: 'a', m: ['b'] }]), /runs/, 'not the whole text');
  assert.throws(() => edit([{ t: 'ab', m: ['u'] }]), /runs/);
  assert.throws(() => edit([{ t: 'ab', href: 'x' }]), /runs/);
  assert.throws(() => parseBatch({ ops: [{ kind: 'edit', id: 'x', rev: 1, runs: [{ t: 'a' }] }] }), /runs go with the text/);
  assert.deepEqual(edit([{ t: 'a', m: ['code', 'b'] }, { t: 'b' }]).ops[0], { kind: 'edit', id: 'x', rev: 1, text: 'ab', runs: [{ t: 'a', m: ['b', 'code'] }, { t: 'b' }] }, 'put in their one form');
  assert.deepEqual(edit([{ t: 'ab' }]).ops[0], { kind: 'edit', id: 'x', rev: 1, text: 'ab' }, 'runs without marks are just the text');
});

test('a new to-do is added with its type; a new empty one at the end of the page is not saved until it has text', () => {
  const { store, ids } = seeded();
  const w = session(store);
  w.rows = [...w.rows, { ...row('明天打电话', 0), type: { kind: 'todo', done: false } }];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'add', key: `new:${w.rows.length - 1}`, text: '明天打电话', place: { after: ids.z }, type: { kind: 'todo', done: false } }]);
  check(store, w);
  w.rows = [...w.rows, { ...row('', 0), type: { kind: 'todo', done: false } }];
  assert.deepEqual(w.pending(), [], 'an empty to-do is a fresh line like any other');
});

test('ticked here, edited somewhere else from the same rev: a conflict, not overwritten, and tried again', () => {
  const { store, ids } = seeded();
  store.update(ids.z!, 1, { kind: 'todo' });
  const w = session(store);
  store.edit(ids.z!, 2, text('最后一句，别处改过'));
  w.rows = w.rows.map((r) => (r.blockId === ids.z ? { ...r, type: { kind: 'todo', done: true } } : r));
  const { after } = w.save();
  assert.equal(after.failedRows.length, 1, 'marked 未存');
  assert.deepEqual([store.get(ids.z!)!.props, plainText(store.get(ids.z!)!.content)], [{ done: false }, '最后一句，别处改过'], 'nothing overwritten');
  assert.deepEqual(w.pending().map((o) => o.kind), ['edit'], 'still unsaved, so the next save tries again');
});

test('a page that opens inside a block: a new line at its top goes in after the lines above it that are not loaded', () => {
  const store = new Store(':memory:');
  const p = store.add(text('父'));
  const kids = Array.from({ length: 10 }, (_, i) => store.add(text(`子${i}`), { parent: p.id }));
  const w = session(store, 4); // [父] 子6 子7 子8 子9
  assert.deepEqual(w.rows.map((r) => [r.depth, r.stub ? 'stub' : r.text]), [[0, 'stub'], [1, '子6'], [1, '子7'], [1, '子8'], [1, '子9']]);
  assert.deepEqual(w.pending(), [], 'a stub is never saved');
  w.rows = [w.rows[0]!, row('新的一句', 1), ...w.rows.slice(1)];
  const { plan } = w.save();
  assert.deepEqual(plan.batch.ops, [{ kind: 'add', key: 'new:1', text: '新的一句', place: { before: kids[6]!.id } }]);
  check(store, w);
  assert.deepEqual(dbView(store).slice(6, 9), ['  子5', '  新的一句', '  子6']);
});

test('loading more and saving again writes nothing: what was loaded is known to be saved', () => {
  const store = deepSeeded();
  const w = session(store, 3);
  while (w.rows[0]!.stub || w.full.length > w.rows.length) { w.load(2); assert.deepEqual(w.pending(), []); }
  check(store, w);
});

test('a stub\'s line changed elsewhere before it was loaded: once loaded, the page shows the new text and has nothing to save', () => {
  const store = new Store(':memory:');
  const p = store.add(text('父'));
  for (let i = 0; i < 6; i++) store.add(text(`子${i}`), { parent: p.id });
  const w = session(store, 3); // [父] 子3 子4 子5
  store.edit(p.id, 1, text('父，命令行里改过')); // e.g. `wb edit` while the window is open
  w.reread();
  w.load(10);
  assert.equal(w.rows[0]!.text, '父，命令行里改过');
  assert.deepEqual(w.pending(), [], 'no edit: what the page shows is what the database holds');
});

// How many rounds the three random-editing tests below run: 50 by default (a
// pull request, a run before a commit), 200 with WASTEBOOK_RANDOM=full (CI on
// main, and before packaging). The seeds are fixed, so 50 is the first 50 of 200.
const ROUNDS = process.env.WASTEBOOK_RANDOM === 'full' ? 200 : 50;

// Random edits of the kinds the editor makes, many times over. A seeded
// generator, so a failure can be replayed.
function generator(seed: number) {
  return (n: number) => { // mulberry32: a small generator whose low bits are not patterned
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return (((x ^ (x >>> 14)) >>> 0) % n);
  };
}
const subtreeEnd = (rows: DocRow[], i: number) => { let j = i + 1; while (j < rows.length && rows[j]!.depth > rows[i]!.depth) j++; return j; };
// The editor's schema keeps stubs on top, one inside the other, each holding at
// least one row, and no edit can touch them (see keepEdges). Edits that would
// break that are not made.
function stubsKept(rows: DocRow[], n: number): boolean {
  for (let j = 0; j < n; j++) if (!rows[j]?.stub || rows[j]!.depth !== j) return false;
  if (n > 0 && (rows[n]?.depth !== n)) return false;
  return rows.slice(n).every((r) => !r.stub);
}
// With rows below not loaded, the last row and the blocks it sits in stay, and nothing goes after it (keepEdges).
function tailOf(rows: DocRow[]): (string | null)[] {
  const out: (string | null)[] = [];
  let depth = Infinity;
  for (let i = rows.length - 1; i >= 0 && depth > 0; i--) if (rows[i]!.depth < depth) { depth = rows[i]!.depth; out.unshift(rows[i]!.blockId); }
  return out;
}
function randomEdit(rows0: DocRow[], rnd: (n: number) => number, mem: { word: number; removed: DocRow[][] }, bottomOpen = false): DocRow[] {
  const rows = [...rows0];
  const stubs = rows.findIndex((r) => !r.stub);
  const i = stubs + rnd(rows.length - stubs);
  const r = rows[i]!;
  const kind = rnd(14);
  if (kind === 0) rows[i] = withRuns(r, [...runsOfRow(r), { t: `字${mem.word++}` }]); // type
  else if (kind === 1) { // Enter in the middle: the new block takes the children
    const k = rnd(r.text.length + 1);
    const rest = sliceRuns(runsOfRow(r), k, r.text.length);
    rows.splice(i, 1, withRuns(r, sliceRuns(runsOfRow(r), 0, k)), withRuns(row('', r.depth), rest.length ? rest : [{ t: `新${mem.word++}` }]));
  } else if (kind === 2) rows.splice(i, 0, row(rnd(3) ? `上${mem.word++}` : '', r.depth)); // Enter at the start
  else if (kind === 3) rows.splice(i + 1, 0, row(`子${mem.word++}`, r.depth + 1)); // a new first child
  else if (kind === 4 && i > 0 && !rows[i - 1]!.stub) { // Backspace at the start: join onto the row above
    const prev = rows[i - 1]!;
    const end = subtreeEnd(rows, i);
    const shift = Math.max(0, r.depth - prev.depth);
    rows[i - 1] = withRuns(prev, [...runsOfRow(prev), ...runsOfRow(r)]);
    const kids = rows.slice(i + 1, end).map((k) => ({ ...k, depth: k.depth - shift }));
    rows.splice(i, end - i, ...kids);
  } else if (kind === 5 && rows.length > 1) mem.removed.push(rows.splice(i, subtreeEnd(rows, i) - i)); // delete with everything under it
  else if (kind === 6 && i > 0 && rows[i - 1]!.depth >= r.depth) { // indent, with its subtree
    const end = subtreeEnd(rows, i);
    for (let j = i; j < end; j++) rows[j] = { ...rows[j]!, depth: rows[j]!.depth + 1 };
  } else if (kind === 7 && r.depth > 0) { // outdent, with its subtree
    const end = subtreeEnd(rows, i);
    for (let j = i; j < end; j++) rows[j] = { ...rows[j]!, depth: rows[j]!.depth - 1 };
  } else if (kind === 8 && r.blockId) rows.splice(subtreeEnd(rows, i), 0, { ...r }); // a copy that kept the id
  else if (kind === 9 && mem.removed.length) { // undo a delete: the subtree comes back, ids and all, next to this row
    const back = mem.removed.pop()!;
    const shift = back[0]!.depth - r.depth;
    rows.splice(subtreeEnd(rows, i), 0, ...back.map((b) => ({ ...b, depth: b.depth - shift })));
  } else if (kind === 11) { // a heading, a to-do, a tick, a quote, or plain text again (step 16c)
    const types: (BlockType | undefined)[] = [undefined, { kind: 'heading', level: 1 }, { kind: 'heading', level: 3 }, { kind: 'todo', done: false }, { kind: 'todo', done: true }, { kind: 'quote' },
      { kind: 'image', file: `${'0f'.repeat(32)}.png`, w: 640, h: 480 }]; // step 18c
    const { type: _, ...plain } = r;
    const t = types[rnd(types.length)];
    if (!r.stub) rows[i] = t ? { ...plain, type: t } : plain;
  } else if (kind === 12 && !r.stub && r.text) { // ⌘B and friends on a stretch: add a mark there, or take it off (step 16d)
    const a = rnd(r.text.length), b = a + 1 + rnd(r.text.length - a);
    const m = MARKS[rnd(MARKS.length)]!;
    const on = rnd(2) === 0;
    const runs = runsOfRow(r);
    const mid = sliceRuns(runs, a, b).map((x) => {
      if (x.r !== undefined) return x; // a reference takes no marks
      const ms = new Set(x.m ?? []);
      if (on) ms.add(m); else ms.delete(m);
      return { t: x.t, ...(ms.size ? { m: [...ms] } : {}), ...(x.h !== undefined ? { h: x.h } : {}) };
    });
    rows[i] = withRuns(r, [...sliceRuns(runs, 0, a), ...mid, ...sliceRuns(runs, b, r.text.length)]);
  } else if (kind === 13 && !r.stub) { // a link on a stretch (or off it), or a reference to another block put in (step 17)
    const runs = runsOfRow(r);
    const target = rows.find((x, j) => j !== i && x.blockId !== null && !x.stub);
    if (rnd(2) === 0 && r.text) {
      const a = rnd(r.text.length), b = a + 1 + rnd(r.text.length - a);
      const href = rnd(3) === 0 ? undefined : `https://example.com/${rnd(3)}`;
      const mid = sliceRuns(runs, a, b).map((x) => (x.r !== undefined ? x : { t: x.t, ...(x.m ? { m: x.m } : {}), ...(href ? { h: href } : {}) }));
      rows[i] = withRuns(r, [...sliceRuns(runs, 0, a), ...mid, ...sliceRuns(runs, b, r.text.length)]);
    } else if (target) {
      const k = rnd(r.text.length + 1);
      rows[i] = withRuns(r, [...sliceRuns(runs, 0, k), { t: target.text, r: target.blockId! }, ...sliceRuns(runs, k, r.text.length)]);
    }
  } else if (kind === 10) { // ⌥⇧↓: swap with the next sibling, subtrees and all
    const end = subtreeEnd(rows, i);
    if (end < rows.length && rows[end]!.depth === r.depth) {
      const nEnd = subtreeEnd(rows, end);
      rows.splice(i, nEnd - i, ...rows.slice(end, nEnd), ...rows.slice(i, end));
    }
  }
  if (rows.length === 0) rows.push(row(''));
  if (bottomOpen) {
    const tail = tailOf(rows);
    if (tail.join() !== tailOf(rows0).join()) return rows0;
    if (tail.some((id) => rows.filter((r) => r.blockId === id).length !== 1)) return rows0; // and only once each
  }
  return stubsKept(rows, stubs) ? rows : rows0;
}

test('random editing: after every save the database shows exactly what the page shows', () => {
  const rnd = generator(12345);
  for (let round = 0; round < ROUNDS; round++) {
    const { store } = seeded();
    const w = session(store);
    const mem = { word: 0, removed: [] as DocRow[][] };
    for (let step = 0; step < 25; step++) {
      w.rows = randomEdit(w.rows, rnd, mem);
      if (rnd(2) === 0) { w.save(); check(store, w, `(round ${round}, step ${step})`); }
    }
    w.save();
    check(store, w, `(round ${round}, end)`);
  }
});

// Bigger blocks, so the page often opens inside one.
function deepSeeded(): Store {
  const s = new Store(':memory:');
  s.add(text('甲'));
  const b = s.add(text('乙'));
  for (let i = 0; i < 6; i++) { const k = s.add(text(`乙${i}`), { parent: b.id }); if (i % 2) s.add(text(`乙${i}下`), { parent: k.id }); }
  const c = s.add(text('丙'));
  for (let i = 0; i < 8; i++) {
    const k = s.add(text(`丙${i}`), { parent: c.id });
    if (i % 3 === 0) s.add(text(`丙${i}下下`), { parent: s.add(text(`丙${i}下`), { parent: k.id }).id });
  }
  s.add(text('丁'));
  return s;
}

test('random editing on a page that opened partway down, loading more as it goes: the database always shows the whole page as edited', () => {
  const rnd = generator(777);
  for (let round = 0; round < ROUNDS; round++) {
    const store = deepSeeded();
    const w = session(store, 1 + rnd(10));
    const mem = { word: 0, removed: [] as DocRow[][] };
    for (let step = 0; step < 30; step++) {
      const roll = rnd(6);
      if (roll === 0) w.load(1 + rnd(8));
      else w.rows = randomEdit(w.rows, rnd, mem);
      if (roll === 1) { w.save(); check(store, w, `(round ${round}, step ${step})`); }
    }
    w.save();
    check(store, w, `(round ${round}, end)`);
  }
});

test('unloading is not deleting: rows that leave the page stay in the database, and saving writes nothing', () => {
  const store = deepSeeded();
  const all = dbView(store);
  const w = session(store);
  assert.equal(w.unloadBelow(8), true);
  assert.equal(w.unloadAbove(3), true);
  assert.deepEqual(w.pending(), []);
  w.save();
  assert.deepEqual(dbView(store), all);
});

test('random editing while the window slides (loading and unloading above and below): the database always shows the whole page as edited', () => {
  const rnd = generator(4242);
  for (let round = 0; round < ROUNDS; round++) {
    const store = deepSeeded();
    const w = session(store, 3 + rnd(20));
    const mem = { word: 0, removed: [] as DocRow[][] };
    for (let step = 0; step < 40; step++) {
      const roll = rnd(10);
      if (roll === 0) w.load(1 + rnd(8));
      else if (roll === 1) w.loadBelow(1 + rnd(8));
      else if (roll === 2) w.unloadAbove(1 + rnd(6));
      else if (roll === 3) w.unloadBelow(rnd(8));
      else w.rows = randomEdit(w.rows, rnd, mem, w.bottomOpen);
      if (roll === 4) { w.save(); check(store, w, `(round ${round}, step ${step})`); }
    }
    w.save();
    check(store, w, `(round ${round}, end)`);
  }
});

// The routine save is not waited for (autosave.ts): it is planned from the
// document as it was, written, and its answer put in later, when the page
// may have changed. These drive the real editor state with real
// transactions, as the page does, and put the answer in with `landTr`.
function editing(store: Store) {
  const page = pageBefore(store, null, 1_000_000);
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(page.rows, page.context)), plugins: [history()] });
  let saved = savedFrom([...page.context, ...page.rows]);
  let out: { rows: ReturnType<typeof readRows>; plan: ReturnType<typeof planSave>; result: ReturnType<typeof applySave>; map: Mapping } | null = null;
  const w = {
    landed: null as Transaction | null,
    get state() { return state; },
    get saved() { return saved; },
    /** A change made on the page: as the editor applies it (filters, appended transactions), followed by a save that is out. */
    apply(tr: Transaction) {
      const { state: next, transactions } = state.applyTransaction(tr);
      for (const t of transactions) out?.map.appendMapping(t.mapping);
      state = next;
    },
    run(cmd: Command) { return cmd(state, (tr) => w.apply(tr)); },
    /** Send a save: main writes it now; its answer is not in yet. */
    send() {
      assert.equal(out, null, 'one save at a time');
      const rows = readRows(state.doc);
      const plan = planSave(saved, rows);
      out = { rows, plan, result: applySave(store, plan.batch), map: new Mapping() };
      return plan;
    },
    /** Its answer comes back: what is known saved, then the editor. `lost`: the editor lost track of the document meanwhile. */
    arrive(lost = false) {
      const o = out!;
      out = null;
      const after = afterSave(saved, o.plan, o.result);
      saved = after.saved;
      w.landed = landTr(state.tr, o.rows, lost ? null : o.map, after);
      w.apply(w.landed);
      return after;
    },
    save() { const plan = w.send(); w.arrive(); return plan; },
    rows: () => readRows(state.doc).map(({ pos: _, ...r }) => r),
    line(t: string) { const r = readRows(state.doc).find((x) => x.text === t && !x.stub); assert.ok(r, `a line reading ${t}`); return r; },
    caret(t: string, offset = 0) { const r = w.line(t); w.apply(state.tr.setSelection(TextSelection.create(state.doc, r.pos + 2 + offset))); },
  };
  return w;
}
const fresh = (st: EditorState, t = '') => st.schema.nodes.block!.create(null, st.schema.nodes.line!.create(null, t ? st.schema.text(t) : null));
function settled(store: Store, w: ReturnType<typeof editing>, msg = '') {
  w.save();
  assert.deepEqual(dbView(store), pageView(store, w.rows()), `the database shows what the page shows ${msg}`);
  assert.deepEqual(planSave(w.saved, readRows(w.state.doc)).batch.ops, [], `nothing left to save ${msg}`);
}

test('a save not waited for: a new block typed in meanwhile gets its id, and the words typed after the save are the next save\'s one edit', () => {
  const { store, ids } = seeded();
  const w = editing(store);
  w.apply(w.state.tr.insert(w.line('最后一句').pos + w.state.doc.nodeAt(w.line('最后一句').pos)!.nodeSize, fresh(w.state, '新')));
  assert.deepEqual(w.send().batch.ops.map((o) => o.kind), ['add']);
  w.apply(w.state.tr.insertText('的', w.line('新').pos + 3)); // typed while it was out
  w.apply(w.state.tr.insert(w.line('甲乙丙丁').pos, fresh(w.state, '上'))); // and a block above it, so it moved down
  const after = w.arrive();
  const id = [...after.created.values()][0]!.id;
  assert.equal(w.line('新的').blockId, id, 'the id lands on the block it was written for, where it is now');
  assert.equal(w.line('上').blockId, null);
  const next = planSave(w.saved, readRows(w.state.doc)).batch.ops;
  assert.deepEqual(next.map((o) => o.kind).sort(), ['add', 'edit']);
  assert.deepEqual(next.find((o) => o.kind === 'edit'), { kind: 'edit', id, rev: 1, text: '新的' });
  settled(store, w);
  assert.equal(store.get(ids.z!)!.deletedAt, null);
});

test('a save not waited for: a new block made a to-do, indented or moved meanwhile still gets its id', () => {
  for (const change of ['type', 'indent', 'down', 'outdent'] as const) {
    const { store } = seeded();
    const w = editing(store);
    const p = w.line('子一');
    w.apply(w.state.tr.insert(p.pos + w.state.doc.nodeAt(p.pos)!.nodeSize, fresh(w.state, '新')));
    w.send();
    w.caret('新');
    if (change === 'type') w.apply(setType(w.state.tr, w.line('新').pos, { kind: 'todo', done: false }));
    else w.run(change === 'indent' ? indent : change === 'down' ? moveDown : outdent);
    const id = [...w.arrive().created.values()][0]!.id;
    assert.equal(w.line('新').blockId, id, change);
    assert.ok(planSave(w.saved, readRows(w.state.doc)).batch.ops.every((o) => o.kind !== 'add' && o.kind !== 'delete'), `${change}: it is changed or moved, not written again`);
    settled(store, w, change);
  }
});

test('a save not waited for: a new block deleted, or joined onto the line above, meanwhile gets no id, and the next save deletes what was written', () => {
  for (const change of ['delete', 'join'] as const) {
    const { store } = seeded();
    const w = editing(store);
    const z = w.line('最后一句');
    w.apply(w.state.tr.insert(z.pos + w.state.doc.nodeAt(z.pos)!.nodeSize, fresh(w.state, '新')));
    w.send();
    const n = w.line('新');
    if (change === 'delete') w.apply(w.state.tr.delete(n.pos, n.pos + w.state.doc.nodeAt(n.pos)!.nodeSize));
    else w.apply(w.state.tr.delete(w.line('最后一句').pos + 2 + '最后一句'.length, n.pos + 2));
    w.arrive();
    assert.ok(readRows(w.state.doc).every((r) => r.blockId !== null), change);
    assert.deepEqual(planSave(w.saved, readRows(w.state.doc)).batch.ops.map((o) => o.kind), change === 'delete' ? ['delete'] : ['edit', 'delete']);
    settled(store, w, change);
  }
});

test('a save not waited for, the editor having lost track meanwhile: no id is placed, and the next save writes the block again and deletes the first copy', () => {
  const { store } = seeded();
  const w = editing(store);
  const z = w.line('最后一句');
  w.apply(w.state.tr.insert(z.pos + w.state.doc.nodeAt(z.pos)!.nodeSize, fresh(w.state, '新')));
  w.send();
  w.arrive(true);
  assert.equal(w.line('新').blockId, null);
  assert.deepEqual(planSave(w.saved, readRows(w.state.doc)).batch.ops.map((o) => o.kind), ['add', 'delete']);
  settled(store, w);
});

test('a save not waited for: a block refused for a stale rev is marked 未存 where it is when the answer comes', () => {
  const { store, ids } = seeded();
  const w = editing(store);
  const a = w.line('甲乙丙丁');
  w.apply(w.state.tr.insertText('戊', a.pos + 2 + 4));
  store.update(ids.a!, 1, { content: text('别处改的') }); // changed elsewhere first
  w.send();
  w.apply(w.state.tr.insert(0, fresh(w.state, '上'))); // it moved down meanwhile
  const after = w.arrive();
  assert.equal(after.failedRows.length, 1);
  const marked = (w.landed!.getMeta(unsavedKey) as DecorationSet).find();
  assert.deepEqual(marked.map((d) => d.from), [w.line('甲乙丙丁戊').pos], 'the mark is on that block, where it is now');
  assert.equal(plainText(store.get(ids.a!)!.content), '别处改的', 'not overwritten');
});

// A random change, made as the editor makes it: real transactions and the
// page's own commands. False if it could not be made here.
function randomChange(w: ReturnType<typeof editing>, rnd: (n: number) => number, word: { n: number }): boolean {
  const st = w.state;
  const rows = readRows(st.doc);
  const r = rows[rnd(rows.length)]!;
  const node = st.doc.nodeAt(r.pos)!;
  const lineEnd = r.pos + 2 + node.firstChild!.content.size;
  const blank = { type: st.schema.nodes.block!, attrs: { blockId: null, createdAt: null, blockType: null } };
  const at = (k: number) => r.pos + 2 + Math.min(k, node.firstChild!.content.size);
  const caret = () => w.apply(st.tr.setSelection(TextSelection.create(st.doc, at(rnd(node.firstChild!.content.size + 1)))));
  try {
    switch (rnd(13)) {
      case 0: case 1: w.apply(st.tr.insertText(`字${word.n++}`, at(rnd(r.text.length + 1)))); return true; // typing
      case 2: w.apply(st.tr.split(at(rnd(r.text.length + 1)), 2, [blank, { type: st.schema.nodes.line! }])); return true; // Enter in the line
      case 3: w.apply(st.tr.insert(r.pos, fresh(st, rnd(2) ? `上${word.n++}` : ''))); return true; // Enter at the start
      case 4: w.apply(st.tr.insert(r.pos + 1 + node.firstChild!.nodeSize, fresh(st, `子${word.n++}`))); return true; // a new first child
      case 5: { // Backspace at the start: onto the line above
        const i = rows.indexOf(r);
        if (i === 0) return false;
        const prev = rows[i - 1]!;
        w.apply(st.tr.delete(prev.pos + 2 + st.doc.nodeAt(prev.pos)!.firstChild!.content.size, r.pos + 2));
        return true;
      }
      case 6: if (st.doc.childCount < 2 && r.depth === 0) return false; w.apply(st.tr.delete(r.pos, r.pos + node.nodeSize)); return true; // delete with what is under it
      case 7: caret(); return w.run([indent, outdent, moveUp, moveDown][rnd(4)]!);
      case 8: { // a kind, or plain text again
        const types: (BlockType | null)[] = [null, { kind: 'heading', level: 2 }, { kind: 'todo', done: false }, { kind: 'todo', done: true }, { kind: 'quote' }];
        w.apply(setType(st.tr, r.pos, types[rnd(types.length)]!));
        return true;
      }
      case 9: { // dragged before another block (not into itself)
        const to = rows[rnd(rows.length)]!.pos;
        if (to >= r.pos && to < r.pos + node.nodeSize) return false;
        const tr = st.tr;
        if (!moveBlock(tr, r.pos, to)) return false;
        w.apply(tr);
        return true;
      }
      case 10: return w.run(undo);
      case 11: return w.run(redo);
      default: w.apply(st.tr.delete(at(0), lineEnd).insertText(`改${word.n++}`, at(0))); return true; // the line typed over
    }
  } catch {
    return false; // a step this document refuses
  }
}

test('random editing while saves are out: whatever changes before an answer comes back, the database ends up showing exactly what the page shows', () => {
  const rnd = generator(2468);
  let landed = 0, lost = 0;
  for (let round = 0; round < 300; round++) {
    const store = round % 2 ? deepSeeded() : seeded().store;
    const w = editing(store);
    const word = { n: 0 };
    let out = false;
    let meanwhile = 0;
    for (let step = 0; step < 40; step++) {
      randomChange(w, rnd, word);
      assert.doesNotThrow(() => w.state.doc.check());
      if (!out && rnd(3) === 0) {
        const adds = w.send().batch.ops.filter((o) => o.kind === 'add').length;
        out = true;
        meanwhile = rnd(4);
        if (adds === 0) meanwhile = 0;
      } else if (out && meanwhile-- <= 0) {
        const after = w.arrive();
        out = false;
        landed += after.created.size;
        lost += [...after.created.values()].filter((c) => !readRows(w.state.doc).some((r) => r.blockId === c.id)).length;
        if (rnd(4) === 0) settled(store, w, `(round ${round}, step ${step})`);
      }
    }
    if (out) w.arrive();
    settled(store, w, `(round ${round}, end)`);
  }
  // A block placed nowhere is one deleted, joined or dragged while its save was out (or undone).
  assert.ok(landed > 500, `${landed} new blocks written while the page kept changing`);
  assert.ok(lost < landed / 3, `${lost} of ${landed} found no block to land on`);
});
