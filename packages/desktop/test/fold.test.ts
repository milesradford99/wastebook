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
import { Store, text } from '@wastebook/core';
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
