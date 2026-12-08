// The format bar (step 16e), without a window: when it shows and what its
// buttons say for a selection. Showing it, placing it and pressing its
// buttons are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, MARK_NAMES } from '../src/renderer/doc.ts';
import { barFor, BUTTONS, hrefOf } from '../src/renderer/format-bar.ts';
import { MARKS } from '../src/rows.ts';

const schema = getSchema(extensions);

function state() {
  const s = new Store(':memory:');
  s.add({ v: 1, runs: [{ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，看 ' }, { t: 'npm test', m: ['code'] }] });
  s.add(text('没有格式'));
  s.add(text(''));
  const doc = schema.nodeFromJSON(rowsToDoc(pageBefore(s, null, 100).rows));
  return EditorState.create({ doc, schema });
}

// The document positions of the first `t` in the document's text.
function find(st: EditorState, t: string): { from: number; to: number } {
  let at = -1;
  st.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text!.includes(t)) at = pos + n.text!.indexOf(t);
    return at < 0;
  });
  if (at < 0) throw new Error(`no ${t}`);
  return { from: at, to: at + t.length };
}
const select = (st: EditorState, from: number, to: number) => st.apply(st.tr.setSelection(TextSelection.create(st.doc, from, to)));
const pressed = (b: ReturnType<typeof barFor>) => b && BUTTONS.map(({ mark }) => (b[mark].on ? mark : '')).filter(Boolean);
const disabled = (b: ReturnType<typeof barFor>) => b && BUTTONS.map(({ mark }) => (b[mark].disabled ? mark : '')).filter(Boolean);

test('one button for each format a run can store, in the order they are stored', () => {
  assert.deepEqual(BUTTONS.map((b) => b.mark), MARKS.map((m) => MARK_NAMES[m]));
  for (const b of BUTTONS) assert.ok(schema.marks[b.mark], b.mark);
});

test('no bar for a caret, a whole block, or a selection with no words in it', () => {
  const st = state();
  const r = find(st, '没有');
  assert.equal(barFor(select(st, r.from, r.from)), null, 'a caret');
  const $at = st.doc.resolve(r.from);
  assert.equal(barFor(st.apply(st.tr.setSelection(NodeSelection.create(st.doc, $at.before($at.depth - 1))))), null, 'a whole block (⌘A)');
  const end = st.doc.content.size - 2; // inside the empty last line
  assert.equal(barFor(select(st, end, end)), null);
});

test('a button is pressed when all the selected words have its format, and code turns the others off', () => {
  const st = state();
  const bold = find(st, '很重要');
  assert.deepEqual(pressed(barFor(select(st, bold.from, bold.to))), ['bold']);
  assert.deepEqual(pressed(barFor(select(st, bold.from + 1, bold.to))), ['bold'], 'part of it');
  assert.deepEqual(pressed(barFor(select(st, bold.from - 1, bold.to))), [], 'only some of the words are bold: pressing makes them all bold');
  const code = find(st, 'npm');
  const b = barFor(select(st, code.from, code.to));
  assert.deepEqual(pressed(b), ['code']);
  assert.deepEqual(disabled(b), ['bold', 'italic', 'strike'], 'code takes no other marks');
  assert.deepEqual(disabled(barFor(select(st, bold.from, bold.to))), []);
});

test('across blocks: the bar shows, and says what all the selected words have in common', () => {
  const st = state();
  const a = find(st, '很重要');
  const b = find(st, '没有');
  const both = barFor(select(st, a.from, b.to));
  assert.ok(both);
  assert.deepEqual(pressed(both), []);
});

test('the link button: pressed on linked words, not possible over code', () => {
  const s = new Store(':memory:');
  s.add({ v: 1, runs: [{ t: '看 ' }, { t: '文档', h: 'https://example.com' }, { t: ' 和 ' }, { t: 'npm', m: ['code'] }] });
  const st = EditorState.create({ doc: schema.nodeFromJSON(rowsToDoc(pageBefore(s, null, 100).rows)), schema });
  const doc = find(st, '文档');
  assert.deepEqual(barFor(select(st, doc.from, doc.to))!.link, { on: true, disabled: false });
  const plain = find(st, '和');
  assert.deepEqual(barFor(select(st, plain.from, plain.to))!.link, { on: false, disabled: false });
  const code = find(st, 'npm');
  assert.deepEqual(barFor(select(st, code.from, code.to))!.link, { on: false, disabled: true });
});

test('the link field takes an address as typed, a bare domain as https, and nothing else', () => {
  assert.equal(hrefOf(' https://example.com/a?b=1 '), 'https://example.com/a?b=1');
  assert.equal(hrefOf('example.com/docs'), 'https://example.com/docs');
  assert.equal(hrefOf('mailto:a@b.cn'), 'mailto:a@b.cn');
  assert.equal(hrefOf('javascript:alert(1)'), null, 'only http, https and mailto (linkOk)');
  assert.equal(hrefOf('a@b.cn'), null, 'not a guess at mailto');
  assert.equal(hrefOf('两个 词'), null);
  assert.equal(hrefOf(''), null);
});
