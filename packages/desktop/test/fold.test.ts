// Folded blocks on the page (step 15c), without a window: the real editor
// schema, real ProseMirror transactions, a real Store. A folded block comes to
// the page as one row, marked, with nothing inside it; no edit may put a block
// inside it, because in the database that block would go after the rows the
// page has not loaded and would vanish from sight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state';
import { history } from '@tiptap/pm/history';
import { joinTextblockBackward } from '@tiptap/pm/commands';
import { Store, text, plainText } from '@wastebook/core';
import { pageAfter, pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows } from '../src/renderer/doc.ts';
import { keepEdges, insertBelow, insertChunk } from '../src/renderer/load.ts';
import { keepFolded } from '../src/renderer/fold.ts';
import { indent, outdent, moveUp } from '../src/renderer/outline.ts';
import type { PageChunk } from '../src/rows.ts';

const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepEdges, keepFolded, history()] });
// "▸" marks a folded block; [id] a stub.
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${r.stub ? `[${r.blockId}]` : (s.doc.nodeAt(r.pos)!.attrs.collapsed ? '▸ ' : '') + r.text}`);
const caretIn = (st: EditorState, t: string, offset = 0) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + offset)));
};
const run = (st: EditorState, cmd: Command): EditorState => { let out = st; cmd(st, (tr) => { out = st.apply(tr); }); return out; };

// a, big{1..5}, c{c1}, d; big is folded.
function folded() {
  const s = new Store(':memory:');
  s.add(text('a'));
  const big = s.add(text('big'));
  for (let i = 1; i <= 5; i++) s.add(text(`big ${i}`), { parent: big.id });
  const c = s.add(text('c'));
  s.add(text('c1'), { parent: c.id });
  s.add(text('d'));
  s.fold(big.id, true);
  return { s, big, c };
}

test('a folded block comes to the page as one row, marked folded, with nothing it holds; other rows carry no mark at all', () => {
  const { s, big } = folded();
  const up = pageBefore(s, null, 100);
  assert.deepEqual(up.rows.map((r) => r.text), ['a', 'big', 'c', 'c1', 'd']);
  assert.deepEqual(up.rows.find((r) => r.id === big.id)!.collapsed, true);
  assert.ok(up.rows.filter((r) => r.id !== big.id).every((r) => !('collapsed' in r)), 'only plain values cross, and only what is needed');
  assert.deepEqual(lines(stateOf(up)), ['a', '▸ big', 'c', '  c1', 'd']);
  // Reading down from the top, a chunk at a time, gives the same page.
  let chunk = pageAfter(s, null, 2);
  let st = stateOf({ context: [], rows: chunk.rows, atTop: true });
  while (!chunk.atBottom) {
    chunk = pageAfter(s, readRows(st.doc).at(-1)!.blockId!, 2);
    const tr = st.tr;
    assert.ok(insertBelow(tr, chunk));
    st = st.apply(tr);
  }
  assert.deepEqual(lines(st), ['a', '▸ big', 'c', '  c1', 'd']);
});

test('no edit can put a block inside a folded block: Tab under it, a join that would hand it children', () => {
  const { s } = folded();
  const st = stateOf(pageBefore(s, null, 100));
  const before = lines(st);
  assert.deepEqual(lines(run(caretIn(st, 'c'), indent)), before, 'Tab under the folded block: nothing happens');
  // Backspace at the start of c: c's text joins onto big's line, and c's child would go inside big.
  assert.deepEqual(lines(run(caretIn(st, 'c'), joinTextblockBackward)), before);
});

test('Shift+Tab on a folded block whose parent has blocks after it is refused: they would go inside it', () => {
  const s = new Store(':memory:');
  const p = s.add(text('p'));
  const f = s.add(text('f'), { parent: p.id });
  s.add(text('f1'), { parent: f.id });
  s.add(text('after f'), { parent: p.id });
  s.fold(f.id, true);
  const st = stateOf(pageBefore(s, null, 100));
  assert.deepEqual(lines(st), ['p', '  ▸ f', '  after f']);
  assert.deepEqual(lines(run(caretIn(st, 'f'), outdent)), ['p', '  ▸ f', '  after f']);
});

test('everything else works on a folded block as on any other: typing in it, moving it, indenting it, deleting it, splitting it', () => {
  const { s } = folded();
  const st = stateOf(pageBefore(s, null, 100));
  const typed = caretIn(st, 'big', 3);
  assert.deepEqual(lines(typed.apply(typed.tr.insertText('!'))), ['a', '▸ big!', 'c', '  c1', 'd']);
  assert.deepEqual(lines(run(caretIn(st, 'big'), moveUp)), ['▸ big', 'a', 'c', '  c1', 'd']);
  assert.deepEqual(lines(run(caretIn(st, 'big'), indent)), ['a', '  ▸ big', 'c', '  c1', 'd']);
  const r = readRows(st.doc).find((x) => x.text === 'big')!;
  assert.deepEqual(lines(st.apply(st.tr.delete(r.pos, r.pos + st.doc.nodeAt(r.pos)!.nodeSize))), ['a', 'c', '  c1', 'd']);
  // Splitting its line in the middle: the first half keeps the block (and so
  // its id, what it holds, and the fold); the second half is a new block.
  const at = caretIn(st, 'big', 1);
  const tr = at.tr.split(at.selection.from, 2, [{ type: schema.nodes.block! }]);
  assert.deepEqual(lines(at.apply(tr)), ['a', '▸ b', 'ig', 'c', '  c1', 'd']);
});

test('folded elsewhere after its rows were loaded: when its line loads, the page shows it open, holding those rows, and edits go on', () => {
  const s = new Store(':memory:');
  s.add(text('a'));
  const b = s.add(text('b'));
  for (let i = 1; i <= 5; i++) s.add(text(`b${i}`), { parent: b.id });
  let st = stateOf(pageBefore(s, null, 3));
  assert.deepEqual(lines(st), [`[${b.id}]`, '  b3', '  b4', '  b5']);
  s.fold(b.id, true); // `wb fold` while the window is open
  const tr = st.tr;
  assert.ok(insertChunk(tr, pageBefore(s, readRows(st.doc)[1]!.blockId, 100)));
  st = st.apply(tr);
  assert.deepEqual(lines(st), ['a', 'b', '  b1', '  b2', '  b3', '  b4', '  b5'], 'not marked folded while it shows what it holds');
  const typed = caretIn(st, 'b5', 2);
  assert.deepEqual(lines(typed.apply(typed.tr.insertText('!'))).at(-1), '  b5!');
});

// ---- Step 15d: folding and unfolding from the page ----

import { foldRequest, parseFold } from '../src/page.ts';
import { foldTr, unfoldTr, chainOf } from '../src/renderer/load.ts';
import { savedFrom, withBelow, forget, planSave } from '../src/renderer/save-plan.ts';
import { BOTTOM_OPEN } from '../src/renderer/load.ts';

const all = (st: Store) => st.outline(st.tail(1_000_000)).map((r) => '  '.repeat(r.depth) + (r.block.collapsed ? '▸ ' : '') + plainText(r.block.content));

test('the main process folds and unfolds on request; unfolding answers with the rows below the block, now inside it', () => {
  const { s, big } = folded();
  const opened = foldRequest(s, { id: big.id, collapsed: false });
  assert.ok(opened.ok && opened.below);
  assert.deepEqual(opened.below.rows.slice(0, 6).map((r) => r.text), ['big 1', 'big 2', 'big 3', 'big 4', 'big 5', 'c']);
  assert.equal(opened.below.parent, big.id);
  assert.equal(s.get(big.id)!.collapsed, false);
  assert.deepEqual(foldRequest(s, { id: big.id, collapsed: true }), { ok: true, below: null });
  assert.equal(s.get(big.id)!.collapsed, true);
  assert.deepEqual(foldRequest(s, { id: 'nope', collapsed: true }), { ok: false, reason: 'gone' });
});

test('"unfold only if what it holds fits on the page at once": when it does not, nothing is written at all', () => {
  const { s, big } = folded();
  const ops = s.changesSince(0, 1_000_000).length;
  const r = foldRequest(s, { id: big.id, collapsed: false, fit: true }, 3); // 5 lines inside, 3 at a time
  assert.deepEqual(r, { ok: false, reason: 'big' });
  assert.equal(s.get(big.id)!.collapsed, true);
  assert.equal(s.changesSince(0, 1_000_000).length, ops, 'not even an op');
  assert.ok(foldRequest(s, { id: big.id, collapsed: false, fit: true }, 6).ok);
});

test('the main process takes only { id, collapsed, fit? }', () => {
  assert.deepEqual(parseFold({ id: 'abc', collapsed: true }), { id: 'abc', collapsed: true, fit: false });
  assert.deepEqual(parseFold({ id: 'abc', collapsed: false, fit: true }), { id: 'abc', collapsed: false, fit: true });
  for (const bad of [null, 'abc', { id: 'abc' }, { id: '', collapsed: true }, { id: 5, collapsed: true }, { id: 'abc', collapsed: 'yes' }, { id: 'abc', collapsed: true, fit: 1 }, { id: 'x'.repeat(200), collapsed: true }]) {
    assert.throws(() => parseFold(bad), Error, JSON.stringify(bad));
  }
});

// a, b{b1{b11}, b2}, c, as the page holds it after loading it all.
function open3() {
  const s = new Store(':memory:');
  s.add(text('a'));
  const b = s.add(text('b'));
  const b1 = s.add(text('b1'), { parent: b.id });
  s.add(text('b11'), { parent: b1.id });
  s.add(text('b2'), { parent: b.id });
  s.add(text('c'));
  const chunk = pageBefore(s, null, 100);
  return { s, b, b1, st: stateOf(chunk), saved: savedFrom([...chunk.context, ...chunk.rows]) };
}

test('folding on the page: what the block holds leaves the page (it is all saved), the block is marked, and a caret inside goes to the end of its line', () => {
  const { s, b, st: st0, saved } = open3();
  const st = caretIn(st0, 'b11', 2);
  assert.ok(foldRequest(s, { id: b.id, collapsed: true }).ok);
  const tr = st.tr;
  const gone = foldTr(tr, b.id);
  const after = st.apply(tr);
  assert.deepEqual(lines(after), ['a', '▸ b', 'c']);
  assert.deepEqual(new Set(gone), new Set(readRows(st.doc).filter((r) => ['b1', 'b11', 'b2'].includes(r.text)).map((r) => r.blockId)));
  assert.deepEqual([after.selection.$from.parent.textContent, after.selection.$from.parentOffset], ['b', 1]);
  assert.equal(planSave(forget(saved, new Set(gone!)), readRows(after.doc)).batch.ops.length, 0, 'nothing to save: folding is not deleting');
  // Not a block with nothing under it on the page, not one already folded.
  assert.equal(foldTr(after.tr, b.id), null);
  assert.equal(foldTr(st.tr, readRows(st.doc).find((r) => r.text === 'c')!.blockId!), null);
});

test('unfolding on the page, when what it holds fits: it goes in under the block, in place, and nothing else on the page moves', () => {
  const { s, b, st: st0, saved: saved0 } = open3();
  // Fold it first, as the page would.
  foldRequest(s, { id: b.id, collapsed: true });
  let tr = st0.tr;
  const gone = foldTr(tr, b.id)!;
  let st = st0.apply(tr);
  let saved = forget(saved0, new Set(gone));
  const r = foldRequest(s, { id: b.id, collapsed: false });
  assert.ok(r.ok && r.below);
  const chain = chainOf(st.doc, b.id);
  tr = st.tr;
  const done = unfoldTr(tr, b.id, r.below)!;
  st = st.apply(tr);
  assert.deepEqual(lines(st), ['a', 'b', '  b1', '    b11', '  b2', 'c']);
  assert.deepEqual([done.fits, done.gone], [true, []]);
  saved = withBelow(saved, { parent: b.id, rows: done.rows, atBottom: true }, chain);
  assert.equal(planSave(saved, readRows(st.doc)).batch.ops.length, 0, 'the page knows the rows it was given are saved');
});

test('unfolding a block that holds more than a chunk: the rows after it leave the page, the first chunk of what it holds comes in, and reading on down gives the whole page', () => {
  const s = new Store(':memory:');
  s.add(text('a'));
  const big = s.add(text('big'));
  s.transaction(() => { for (let i = 0; i < 30; i++) s.add(text(`line ${i}`), { parent: big.id }); });
  s.add(text('after 1'));
  s.add(text('after 2'));
  s.fold(big.id, true);
  const chunk = pageBefore(s, null, 100);
  let st = stateOf(chunk);
  let saved = savedFrom(chunk.rows);
  assert.deepEqual(lines(st), ['a', '▸ big', 'after 1', 'after 2']);
  const r = foldRequest(s, { id: big.id, collapsed: false }, 10);
  assert.ok(r.ok && r.below);
  const chain = chainOf(st.doc, big.id);
  const tr = st.tr;
  const done = unfoldTr(tr, big.id, r.below)!;
  assert.equal(tr.getMeta(BOTTOM_OPEN), true, 'the rows below are not loaded now');
  st = st.apply(tr);
  assert.equal(done.fits, false);
  assert.deepEqual(lines(st), ['a', 'big', ...Array.from({ length: 10 }, (_, i) => `  line ${i}`)]);
  saved = withBelow(forget(saved, new Set(done.gone)), r.below, chain);
  assert.equal(planSave(saved, readRows(st.doc)).batch.ops.length, 0);
  for (let below = r.below; !below.atBottom;) {
    below = pageAfter(s, readRows(st.doc).at(-1)!.blockId!, 10);
    const t = st.tr;
    assert.ok(insertBelow(t, below));
    st = st.apply(t);
  }
  assert.deepEqual(lines(st), all(s));
});

test('unfolding a block with nothing inside it (all deleted elsewhere): it is just no longer folded', () => {
  const s = new Store(':memory:');
  const p = s.add(text('p'));
  const k = s.add(text('k'), { parent: p.id });
  s.add(text('q'));
  s.fold(p.id, true);
  s.delete(k.id, k.rev);
  const st = stateOf(pageBefore(s, null, 100));
  const r = foldRequest(s, { id: p.id, collapsed: false });
  assert.ok(r.ok && r.below);
  const tr = st.tr;
  const done = unfoldTr(tr, p.id, r.below)!;
  assert.deepEqual([lines(st.apply(tr)), done.fits, done.rows], [['p', 'q'], true, []]);
});
