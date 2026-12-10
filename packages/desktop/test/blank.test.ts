// Step 25c: the block a click on the blank under the last line starts
// (renderer/blank.ts), without a window. The click itself is in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import type { PageRow } from '../src/rows.ts';
import { blockAtEnd } from '../src/renderer/blank.ts';
import { extensions } from '../src/renderer/editor.ts';
import { readRows, rowsToDoc } from '../src/renderer/doc.ts';

const schema = getSchema(extensions);
const NOW = new Date(2026, 11, 10, 9, 0).getTime();
const r = (id: string, depth: number, text: string, more: Partial<PageRow> = {}): PageRow => ({ id, depth, text, rev: 1, createdAt: NOW - 3_600_000, ...more });
const page = (rows: PageRow[], context: PageRow[] = []) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(rows, context)), plugins: [history()] });
const view = (s: EditorState) => readRows(s.doc).map((x) => '  '.repeat(x.depth) + (x.stub ? '(stub)' : x.text));
const caretRow = (s: EditorState) => readRows(s.doc).findIndex((x) => x.pos === s.selection.$from.before(-1));
const click = (s: EditorState) => s.apply(blockAtEnd(s, NOW));

test('a new block at the end of the page, at the top level, the caret in it; undo takes it out', () => {
  const st = click(page([r('a', 0, '甲'), r('b', 1, '乙'), r('c', 2, '丙')]));
  assert.deepEqual(view(st), ['甲', '  乙', '    丙', '']);
  assert.equal(caretRow(st), 3);
  assert.equal(readRows(st.doc)[3]!.blockId, null, 'a block of its own');
  let undone = st;
  undo(st, (tr) => { undone = st.apply(tr); });
  assert.deepEqual(view(undone), ['甲', '  乙', '    丙']);
});

test('clicked again, the caret goes back into the empty block already there', () => {
  const st = click(click(page([r('a', 0, '甲')])));
  assert.deepEqual(view(st), ['甲', '']);
  assert.equal(caretRow(st), 1);
  assert.deepEqual(view(click(page([]))), [''], 'a page with nothing on it');
});

test('what the page ends with is left as it is: an empty block under another, an empty to-do, one from an earlier day', () => {
  assert.deepEqual(view(click(page([r('a', 0, '甲'), r('b', 1, '')]))), ['甲', '  ', '']);
  assert.deepEqual(view(click(page([r('a', 0, '甲'), r('b', 0, '', { type: { kind: 'todo', done: false } })]))), ['甲', '', '']);
  assert.deepEqual(view(click(page([r('a', 0, '甲'), r('b', 0, '', { createdAt: NOW - 86_400_000 })]))), ['甲', '', ''], 'written in, it would be dated to that day');
  assert.deepEqual(view(click(page([r('a', 0, '甲'), r('b', 0, '')]))), ['甲', ''], 'one from today is used');
});

test('on a page that starts inside a block whose line is not loaded, the new block is still at the top level', () => {
  const st = click(page([r('b', 1, '乙')], [r('a', 0, '甲')]));
  assert.deepEqual(view(st), ['(stub)', '  乙', '']);
  assert.doesNotThrow(() => st.doc.check());
});
