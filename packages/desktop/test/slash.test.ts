// The / menu (slash.ts), without a window: when it opens, what words find,
// and what taking an item does to the block. Typing it and choosing with
// keys and the mouse are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows } from '../src/renderer/doc.ts';
import { slashAt, slashItems, slashTr, SLASH_ITEMS } from '../src/renderer/slash.ts';

const schema = getSchema(extensions);

/** A page of one block per line given; the caret at the end of the first. */
function page(...lines: string[]): EditorState {
  const s = new Store(':memory:');
  for (const l of lines) s.add(text(l));
  const doc = schema.nodeFromJSON(rowsToDoc(pageBefore(s, null, 100).rows));
  let end = -1;
  doc.descendants((n, pos) => { if (end < 0 && n.type.name === 'line') end = pos + 1 + n.content.size; return end < 0; });
  const st = EditorState.create({ doc, schema });
  return st.apply(st.tr.setSelection(TextSelection.create(doc, end)));
}
const item = (id: string) => SLASH_ITEMS.find((it) => it.id === id)!;
const first = (st: EditorState) => readRows(st.doc)[0]!;

test('opens for a / (or 、) at the start of a line, with what follows it; nowhere else', () => {
  assert.deepEqual(slashAt(page('/'))?.query, '');
  assert.deepEqual(slashAt(page('/h2'))?.query, 'h2');
  assert.deepEqual(slashAt(page('、待办'))?.query, '待办', 'the Chinese input method types 、 for /');
  assert.equal(slashAt(page('看 /')), null, 'in the middle of a line: just a /');
  assert.equal(slashAt(page('/a b')), null, 'a space ends it');
  assert.equal(slashAt(page('//')), null);
  assert.equal(slashAt(page('a/b')), null);
});

test('words after the / find items by name or by another word for them', () => {
  assert.deepEqual(slashItems('').map((it) => it.id), ['text', 'h1', 'h2', 'h3', 'todo', 'quote', 'ref']);
  assert.deepEqual(slashItems('标题').map((it) => it.id), ['h1', 'h2', 'h3']);
  assert.deepEqual(slashItems('h2').map((it) => it.id), ['h2']);
  assert.deepEqual(slashItems('TO').map((it) => it.id), ['todo']);
  assert.deepEqual(slashItems('引').map((it) => it.id), ['quote', 'ref']);
  assert.deepEqual(slashItems('xyz'), []);
});

test('taking an item takes the / and its words out and sets the kind, keeping the rest of the line', () => {
  let st = page('/h2');
  st = st.apply(slashTr(st, slashAt(st)!, item('h2')));
  assert.deepEqual([first(st).text, first(st).type], ['', { kind: 'heading', level: 2 }]);
  // Typed before words already on the line.
  st = page('/todo计划');
  const sel = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 1 + 1 + '/todo'.length)));
  const done = sel.apply(slashTr(sel, slashAt(sel)!, item('todo')));
  assert.deepEqual([first(done).text, first(done).type], ['计划', { kind: 'todo', done: false }]);
  assert.equal(done.selection.from, 2, 'the caret at the start of the words');
  // 正文 makes it plain text again.
  const back = done.apply(done.tr.insertText('/', 2)); // the caret moves on past it
  assert.equal(slashAt(back)?.query, '');
  const plain = back.apply(slashTr(back, slashAt(back)!, item('text')));
  assert.deepEqual([first(plain).text, first(plain).type ?? null], ['计划', null]);
});

test('引用 leaves (( at the caret, which opens the (( box', () => {
  let st = page('/ref');
  st = st.apply(slashTr(st, slashAt(st)!, item('ref')));
  assert.equal(first(st).text, '((');
  assert.equal(st.selection.from, 4);
});
