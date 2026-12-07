// Block kinds on the page (renderer/kinds.ts, step 16c), without a window:
// the real editor schema and real ProseMirror transactions. Typing a marker
// is driven in the window test (window.test.ts); here, what it means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { readRows, rowsToDoc, parseType, sameType } from '../src/renderer/doc.ts';
import { clearTypeAtStart, clearTypeWhenEmpty, toggleTodo, typeFromMarker, typeAfterEnter } from '../src/renderer/kinds.ts';
import type { BlockType } from '../src/rows.ts';

const schema = getSchema(extensions);
const mark = (t: BlockType | undefined): string =>
  !t ? '' : t.kind === 'heading' ? '#'.repeat(t.level) + ' ' : t.kind === 'todo' ? (t.done ? '[x] ' : '[ ] ') : '> ';
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${mark(r.type)}${r.text}`);
const run = (st: EditorState, cmd: Command): EditorState => {
  let out = st;
  assert.equal(cmd(st, (tr) => { out = st.apply(tr); }), true);
  return out;
};
const caretIn = (st: EditorState, t: string, offset = 0) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + offset)));
};

function page(): EditorState {
  const s = new Store(':memory:');
  s.add(text('计划'), { kind: 'heading', props: { level: 2 } });
  const p = s.add(text('打电话'), { kind: 'todo' });
  s.add(text('问余额'), { parent: p.id, kind: 'todo', props: { done: true } });
  s.add(text('有人说'), { kind: 'quote' });
  s.add(text('平常一句'));
  return EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(s, null, 100).rows)), plugins: [history()] });
}

test('the page shows each block\'s type, read from the database', () => {
  assert.deepEqual(lines(page()), ['## 计划', '[ ] 打电话', '  [x] 问余额', '> 有人说', '平常一句']);
});

test('the markers typed at the start of a line, and only those, with the space after them', () => {
  const cases: [string, BlockType | null][] = [
    ['# ', { kind: 'heading', level: 1 }], ['## ', { kind: 'heading', level: 2 }], ['### ', { kind: 'heading', level: 3 }],
    ['[] ', { kind: 'todo', done: false }], ['[ ] ', { kind: 'todo', done: false }], ['[x] ', { kind: 'todo', done: true }],
    ['【】 ', { kind: 'todo', done: false }], ['【x】 ', { kind: 'todo', done: true }],
    ['> ', { kind: 'quote' }], ['》 ', { kind: 'quote' }], ['#　', { kind: 'heading', level: 1 }],
    ['#### ', null], ['#', null], ['# a', null], ['a # ', null], ['[y] ', null], ['>> ', null], ['- ', null],
  ];
  for (const [m, want] of cases) assert.deepEqual(typeFromMarker(m), want, JSON.stringify(m));
});

test('⌘Enter makes a block a to-do, then ticks and unticks it; undo takes each step back', () => {
  let st = caretIn(page(), '平常一句', 2);
  st = run(st, toggleTodo);
  assert.equal(lines(st).at(-1), '[ ] 平常一句');
  st = run(st, toggleTodo);
  assert.equal(lines(st).at(-1), '[x] 平常一句');
  st = run(st, toggleTodo);
  assert.equal(lines(st).at(-1), '[ ] 平常一句');
  st = run(st, undo);
  assert.equal(lines(st).at(-1), '[x] 平常一句', 'ticking is in undo history, like typing');
  assert.equal(st.selection.$from.parent.textContent, '平常一句', 'the caret stays in its line');
});

test('Backspace at the start of a heading, to-do or quote makes it plain text, keeping the words; not elsewhere in the line', () => {
  let st = caretIn(page(), '计划', 1);
  assert.equal(clearTypeAtStart(st, () => {}), false, 'not at the start: an ordinary Backspace');
  st = run(caretIn(st, '计划', 0), clearTypeAtStart);
  assert.equal(lines(st)[0], '计划');
  assert.equal(clearTypeAtStart(caretIn(st, '平常一句', 0), () => {}), false, 'plain text: the usual join');
});

test('Enter on an empty to-do makes it plain text; Enter from a to-do makes an open to-do', () => {
  let st = page();
  const at = readRows(st.doc).find((r) => r.text === '有人说')!.pos;
  st = st.apply(st.tr.delete(at + 2, at + 2 + '有人说'.length));
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, at + 2)));
  st = run(st, clearTypeWhenEmpty);
  assert.equal(lines(st)[3], '', 'the empty quote is plain text now');
  assert.deepEqual(typeAfterEnter({ kind: 'todo', done: true }), { kind: 'todo', done: false });
  assert.equal(typeAfterEnter({ kind: 'heading', level: 1 }), null, 'after a heading, plain text');
});

test('a block\'s type is written into its HTML (so a copy within the page keeps it); reading back takes only a type', () => {
  const st = page();
  const attrsOf = (n: import('@tiptap/pm/model').Node) => {
    const spec = n.type.spec.toDOM!(n) as [string, Record<string, string>];
    return spec[1];
  };
  const todo = st.doc.child(1).child(1); // 问余额, a done to-do, inside 打电话
  assert.equal(todo.firstChild!.textContent, '问余额');
  assert.equal(attrsOf(todo)['data-kind'], 'todo');
  assert.equal(attrsOf(todo)['data-done'], '');
  assert.equal(attrsOf(st.doc.child(0))['data-level'], '2');
  assert.deepEqual(parseType({ kind: 'todo', done: true }), { kind: 'todo', done: true });
  assert.equal(parseType({ kind: 'todo', done: true, blockId: 'x' }), null, 'nothing but the type');
  assert.equal(parseType({ kind: 'heading', level: 7 }), null);
  assert.ok(sameType({ kind: 'heading', level: 2 }, { kind: 'heading', level: 2 }));
  assert.ok(!sameType({ kind: 'todo', done: true }, { kind: 'todo', done: false }));
  assert.ok(!sameType(null, { kind: 'quote' }));
});
