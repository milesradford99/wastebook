// Dragging a block with the mouse (step 15e), without a window: where a drop
// puts the block, and the move itself, on the real editor schema with real
// ProseMirror transactions; and that saving it gives the database the same page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { applySave } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows, type EditorRow } from '../src/renderer/doc.ts';
import { keepEdges } from '../src/renderer/load.ts';
import { keepFolded } from '../src/renderer/fold.ts';
import { savedFrom, planSave } from '../src/renderer/save-plan.ts';
import { dropAt, moveBlock, type Where } from '../src/renderer/drag.ts';
import type { PageChunk } from '../src/rows.ts';

type DocRow = EditorRow & { pos: number };
const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepEdges, keepFolded, history()] });
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${r.stub ? '[stub]' : r.text}`);
const at = (s: EditorState, t: string) => readRows(s.doc).find((r) => r.text === t && !r.stub)!.pos;
// Drag the block whose line reads `from` to `where` the row reading `to` is.
function drag(s: EditorState, from: string, to: string, where: Where): EditorState | null {
  const target = dropAt(s.doc, at(s, from), at(s, to), where);
  if (target === null) return null;
  const tr = s.tr;
  assert.ok(moveBlock(tr, at(s, from), target));
  return s.apply(tr);
}

// a, b{b1, b2}, c, d
function page() {
  const s = new Store(':memory:');
  s.add(text('a'));
  const b = s.add(text('b'));
  s.add(text('b1'), { parent: b.id });
  s.add(text('b2'), { parent: b.id });
  s.add(text('c'));
  s.add(text('d'));
  const chunk = pageBefore(s, null, 100);
  return { s, chunk, st: stateOf(chunk) };
}

test('a drop goes before a row, after it, or in it as its first child; the block takes everything under it along', () => {
  const { st } = page();
  assert.deepEqual(lines(drag(st, 'd', 'a', 'before')!), ['d', 'a', 'b', '  b1', '  b2', 'c']);
  assert.deepEqual(lines(drag(st, 'a', 'c', 'child')!), ['b', '  b1', '  b2', 'c', '  a', 'd']);
  assert.deepEqual(lines(drag(st, 'b', 'd', 'after')!), ['a', 'c', 'd', 'b', '  b1', '  b2']);
  assert.deepEqual(lines(drag(st, 'b2', 'a', 'before')!), ['b2', 'a', 'b', '  b1', 'c', 'd'], 'out of its parent');
  assert.deepEqual(lines(drag(st, 'd', 'b', 'child')!), ['a', 'b', '  d', '  b1', '  b2', 'c'], 'first under b, above what b already holds');
  assert.deepEqual(lines(drag(st, 'a', 'b1', 'after')!), ['b', '  b1', '  a', '  b2', 'c', 'd'], 'into another parent, between its children');
});

test('no drop into the block itself or anything under it, and none that leaves it where it is', () => {
  const { st } = page();
  for (const [to, where] of [['b', 'child'], ['b1', 'before'], ['b1', 'child'], ['b2', 'after'], ['b', 'before'], ['b', 'after']] as const) {
    assert.equal(dropAt(st.doc, at(st, 'b'), at(st, to), where), null, `b ${where} ${to}`);
  }
  assert.equal(dropAt(st.doc, at(st, 'c'), at(st, 'b'), 'after'), null, 'c is already right after b');
  assert.equal(dropAt(st.doc, at(st, 'c'), at(st, 'd'), 'before'), null, 'and right before d');
  assert.equal(dropAt(st.doc, at(st, 'b1'), at(st, 'b'), 'child'), null, 'b1 is already b\'s first child');
});

test('the block itself moves, with its id, its children and the caret in it; undo puts it back', () => {
  const { st: st0 } = page();
  const st = st0.apply(st0.tr.setSelection(TextSelection.create(st0.doc, at(st0, 'b') + 3)));
  const ids = new Map(readRows(st.doc).map((r) => [r.text, r.blockId]));
  const after = drag(st, 'b', 'd', 'after')!;
  assert.deepEqual(readRows(after.doc).map((r) => [r.text, r.blockId]), ['a', 'c', 'd', 'b', 'b1', 'b2'].map((t) => [t, ids.get(t)]), 'every block keeps its id');
  assert.deepEqual([after.selection.$from.parent.textContent, after.selection.$from.parentOffset], ['b', 1], 'the caret went with it');
  assert.ok(undo(after, (tr: Transaction) => { assert.ok(after.apply(tr).doc.eq(st.doc), 'undo'); }));
  // A caret elsewhere stays where it was.
  const elsewhere = st0.apply(st0.tr.setSelection(TextSelection.create(st0.doc, at(st0, 'a') + 2)));
  const moved = drag(elsewhere, 'd', 'b', 'child')!;
  assert.equal(moved.selection.$from.parent.textContent, 'a');
});

test('saving a drag is one move in the database, and the database ends up with the same page', () => {
  const { s, chunk, st } = page();
  const after = drag(st, 'a', 'b1', 'after')!;
  const plan = planSave(savedFrom(chunk.rows), readRows(after.doc));
  assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['move'], 'only the dragged block: its children point at it');
  const r = applySave(s, plan.batch);
  assert.ok(r.ok && r.failed.length === 0);
  assert.deepEqual(pageBefore(s, null, 100).rows.map((x) => '  '.repeat(x.depth) + x.text), lines(after));
});

test('a drop that would put a block inside a folded one is refused (it would vanish); one after it is fine', () => {
  const s = new Store(':memory:');
  const f = s.add(text('folded'));
  s.add(text('inside'), { parent: f.id });
  s.add(text('x'));
  s.fold(f.id, true);
  const st = stateOf(pageBefore(s, null, 100));
  const target = dropAt(st.doc, at(st, 'x'), at(st, 'folded'), 'child')!;
  const tr = st.tr;
  moveBlock(tr, at(st, 'x'), target);
  assert.deepEqual(lines(st.applyTransaction(tr).state), ['folded', 'x'], 'keepFolded refuses it');
  assert.equal(dropAt(st.doc, at(st, 'x'), at(st, 'folded'), 'after'), null, 'x is already right after it');
});

// ---- Random pages, random drags, against what each means for the rows ----

function randomStore(seed: number) {
  const rnd = (k: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % k;
  };
  const s = new Store(':memory:');
  const ids: string[] = [];
  for (let i = 0; i < 60; i++) {
    const parent = ids.length && rnd(2) ? ids[rnd(ids.length)]! : null;
    ids.push(s.add(text(`块${i}`), parent === null ? {} : { parent }).id);
  }
  return { s, rnd };
}
const subtreeEnd = (rows: DocRow[], i: number) => { let j = i + 1; while (j < rows.length && rows[j]!.depth > rows[i]!.depth) j++; return j; };

// What dragging row i to `where` row j means for the list of rows, or null if it is not a drop.
function expected(rows: DocRow[], i: number, j: number, where: Where): DocRow[] | null {
  const end = subtreeEnd(rows, i);
  if (j >= i && j < end) return null; // into itself
  const moving = rows.slice(i, end);
  const rest = [...rows.slice(0, i), ...rows.slice(end)];
  const k = rest.indexOf(rows[j]!);
  const base = where === 'child' ? rows[j]!.depth + 1 : rows[j]!.depth;
  const into = where === 'before' ? k : where === 'child' ? k + 1 : subtreeEnd(rest, k);
  const out = [...rest.slice(0, into), ...moving.map((r) => ({ ...r, depth: r.depth - rows[i]!.depth + base })), ...rest.slice(into)];
  const same = out.every((r, n) => r === rows[n] || (r.blockId === rows[n]!.blockId && r.depth === rows[n]!.depth));
  return same ? null : out;
}

test('random pages, random drags: each puts the rows exactly where it means, saving gives the database the same page, and undo puts it back', () => {
  const seen = { moved: 0, refused: 0 };
  for (let seed = 1; seed <= 30; seed++) {
    const { s: store, rnd } = randomStore(seed);
    for (let k = 0; k < 15; k++) {
      const chunk = pageBefore(store, null, 1_000_000); // the whole page: what the database holds is all on it
      const st = stateOf(chunk);
      const rows = readRows(st.doc);
      const i = rnd(rows.length);
      const j = rnd(rows.length);
      const where = (['before', 'after', 'child'] as const)[rnd(3)]!;
      const want = expected(rows, i, j, where);
      const target = dropAt(st.doc, rows[i]!.pos, rows[j]!.pos, where);
      const show = (rs: DocRow[]) => rs.map((r) => `${r.depth}:${r.text}`);
      if (want === null) { assert.equal(target, null, `seed ${seed}: row ${i} ${where} row ${j} is not a drop`); seen.refused++; continue; }
      assert.notEqual(target, null, `seed ${seed}: row ${i} ${where} row ${j}`);
      const tr = st.tr;
      assert.ok(moveBlock(tr, rows[i]!.pos, target!));
      const after = st.apply(tr);
      assert.deepEqual(show(readRows(after.doc)), show(want), `seed ${seed}: row ${i} ${where} row ${j}`);
      undo(after, (u: Transaction) => { assert.ok(after.apply(u).doc.eq(st.doc), `undo, seed ${seed}`); });
      const plan = planSave(savedFrom(chunk.rows), readRows(after.doc));
      assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['move']);
      const r = applySave(store, plan.batch);
      assert.ok(r.ok && r.failed.length === 0);
      assert.deepEqual(show(pageBefore(store, null, 1_000_000).rows.map((x) => ({ ...x, blockId: x.id, pos: 0 }))), show(want), `saved, seed ${seed}`);
      seen.moved++;
    }
  }
  assert.ok(seen.moved > 300 && seen.refused > 5, JSON.stringify(seen));
});
