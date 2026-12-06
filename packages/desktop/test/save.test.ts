// Saving, without a window: rows are changed the way the editor changes them,
// then planned (page side), applied (main side) and checked against the
// database. After every save the database must show exactly what the page
// shows, and planning again must find nothing to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { Store, text, plainText } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { savedFrom, planSave, afterSave, withChunk, type DocRow } from '../src/renderer/save-plan.ts';
import { extensions } from '../src/renderer/editor.ts';
import { readRows, type DocJSON } from '../src/renderer/doc.ts';
import { insertChunk, anchorOf } from '../src/renderer/load.ts';
import type { PageChunk } from '../src/rows.ts';

const schema = getSchema(extensions);
function docOf(rows: DocRow[]): DocJSON {
  const doc: DocJSON = { type: 'doc', content: [] };
  const open: DocJSON[] = [];
  for (const r of rows) {
    const attrs = { blockId: r.blockId, createdAt: null };
    const n: DocJSON = r.stub ? { type: 'stub', attrs, content: [] }
      : { type: 'block', attrs, content: [{ type: 'line', content: r.text ? [{ type: 'text', text: r.text }] : [] }] };
    (r.depth === 0 ? doc : open[r.depth - 1]!).content!.push(n);
    open[r.depth] = n;
    open.length = r.depth + 1;
  }
  return doc;
}
// What the editor does with a chunk: rows to document, insertChunk, and back.
function merged(chunk: PageChunk, rows: DocRow[]): DocRow[] {
  const tr = EditorState.create({ schema, doc: schema.nodeFromJSON(docOf(rows)) }).tr;
  assert.equal(insertChunk(tr, chunk), true, 'the chunk fits the page');
  return readRows(tr.doc).map(({ pos: _, ...r }) => r);
}
const stubRow = (r: { id: string; depth: number }): DocRow => ({ blockId: r.id, depth: r.depth, text: '', stub: true });

/**
 * A window's worth of state, minus the window: rows as the editor holds them
 * (the last `limit` rows of the page, under stubs), and what it knows is saved.
 * `full` is the whole page: the rows above, which the page has not loaded and
 * cannot change, put together with what the page shows.
 */
function session(store: Store, limit = 1000) {
  const first = pageBefore(store, null, limit);
  let saved = savedFrom([...first.context, ...first.rows]);
  let rows: DocRow[] = [...first.context.map(stubRow), ...first.rows.map((r) => ({ blockId: r.id, depth: r.depth, text: r.text }))];
  let aboveFrom = first.atTop ? null : first.rows[0]!.id; // above = the page above this block
  let above: PageChunk | null = aboveFrom === null ? null : pageBefore(store, aboveFrom, 1_000_000);
  const full = () => (above ? merged(above, rows) : rows);
  let expected = pageView(store, full());
  return {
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
      above = aboveFrom === null ? null : pageBefore(store, aboveFrom, 1_000_000);
      assert.deepEqual(full(), before, 'loading changes nothing about the page, only how much of it is shown');
      return chunk;
    },
    /** Something else wrote to the rows above the page: read them again. */
    reread() { if (aboveFrom !== null) above = pageBefore(store, aboveFrom, 1_000_000); },
    pending() { return planSave(saved, rows).batch.ops; },
  };
}

// What the database holds for the page, and what saving the page should leave
// there. Worked out here from the database, separately from the planner:
// - a row with no id, or a second copy of an id, is a new block;
// - so is a row whose block sits, in the database, inside a deleted block the
//   page is not bringing back (the database will not touch anything in there);
// - a new block with no text and nothing under it is not saved.
const dbView = (s: Store) => pageBefore(s, null, 1_000_000).rows.map((r) => `${'  '.repeat(r.depth)}${r.text}`);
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
  const keep = rows.map(() => true);
  const hasKept = rows.map(() => false);
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    keep[i] = !(!known[i] && r.text === '' && !hasKept[i]);
    if (keep[i]) for (let j = i - 1; j >= 0; j--) if (rows[j]!.depth === r.depth - 1) { hasKept[j] = true; break; }
  }
  return rows.filter((_, i) => keep[i]).map((r) => `${'  '.repeat(r.depth)}${r.text}`);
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

test('a new empty line is not saved until it has text, unless something is written under it', () => {
  const { store } = seeded();
  const w = session(store);
  w.rows = [...w.rows, row('')];
  assert.deepEqual(w.save().plan.batch.ops, []);
  w.rows = [...w.rows, row('写在空行下面', 1)];
  assert.deepEqual(w.save().plan.batch.ops.map((o) => o.kind), ['add', 'add']);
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
// least one row, and no edit can touch them (see keepStubs). Edits that would
// break that are not made.
function stubsKept(rows: DocRow[], n: number): boolean {
  for (let j = 0; j < n; j++) if (!rows[j]?.stub || rows[j]!.depth !== j) return false;
  if (n > 0 && (rows[n]?.depth !== n)) return false;
  return rows.slice(n).every((r) => !r.stub);
}
function randomEdit(rows0: DocRow[], rnd: (n: number) => number, mem: { word: number; removed: DocRow[][] }): DocRow[] {
  const rows = [...rows0];
  const stubs = rows.findIndex((r) => !r.stub);
  const i = stubs + rnd(rows.length - stubs);
  const r = rows[i]!;
  const kind = rnd(10);
  if (kind === 0) rows[i] = { ...r, text: r.text + `字${mem.word++}` }; // type
  else if (kind === 1) { // Enter in the middle: the new block takes the children
    const k = rnd(r.text.length + 1);
    rows.splice(i, 1, { ...r, text: r.text.slice(0, k) }, row(r.text.slice(k) || `新${mem.word++}`, r.depth));
  } else if (kind === 2) rows.splice(i, 0, row(rnd(3) ? `上${mem.word++}` : '', r.depth)); // Enter at the start
  else if (kind === 3) rows.splice(i + 1, 0, row(`子${mem.word++}`, r.depth + 1)); // a new first child
  else if (kind === 4 && i > 0 && !rows[i - 1]!.stub) { // Backspace at the start: join onto the row above
    const prev = rows[i - 1]!;
    const end = subtreeEnd(rows, i);
    const shift = Math.max(0, r.depth - prev.depth);
    rows[i - 1] = { ...prev, text: prev.text + r.text };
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
  }
  if (rows.length === 0) rows.push(row(''));
  return stubsKept(rows, stubs) ? rows : rows0;
}

test('random editing: after every save the database shows exactly what the page shows', () => {
  const rnd = generator(12345);
  for (let round = 0; round < 200; round++) {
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
  for (let round = 0; round < 200; round++) {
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
