// Inline formatting on the page (step 16d), without a window: content with
// marks into the editor's document and back, the typed patterns, and what
// the editor reads from HTML. Typing them is driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, docToRows, readRows, canonRuns, parseRuns } from '../src/renderer/doc.ts';
import { MARK_PATTERNS } from '../src/renderer/marks.ts';

const schema = getSchema(extensions);

function page() {
  const s = new Store(':memory:');
  s.add({ v: 1, runs: [{ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，看 ' }, { t: 'npm test', m: ['code'] }] });
  s.add(text('没有格式'));
  return pageBefore(s, null, 100);
}

test('a block with marks is sent with its runs; one without, with its text only', () => {
  const { rows } = page();
  assert.deepEqual(rows[0]!.runs, [{ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，看 ' }, { t: 'npm test', m: ['code'] }]);
  assert.equal(rows[0]!.text, '今天很重要，看 npm test');
  assert.equal('runs' in rows[1]!, false);
});

test('into the editor\'s document and back: the same runs, from the JSON and from the live document', () => {
  const { rows } = page();
  const json = rowsToDoc(rows);
  const fromJson = docToRows(json);
  const fromDoc = readRows(schema.nodeFromJSON(json));
  for (const got of [fromJson, fromDoc]) {
    assert.deepEqual(got[0]!.runs, rows[0]!.runs);
    assert.equal(got[0]!.text, rows[0]!.text);
    assert.equal('runs' in got[1]!, false);
  }
});

test('the editor writes marks as plain HTML tags (so a copy within the page keeps them)', () => {
  const doc = schema.nodeFromJSON(rowsToDoc(page().rows));
  const ser = DOMSerializer.fromSchema(schema);
  const specs = doc.firstChild!.firstChild!.content.content.flatMap((n) => n.marks.map((m) => (m.type.spec.toDOM!(m, true) as [string])[0]));
  assert.deepEqual(specs, ['strong', 'code']);
  assert.ok(ser);
});

test('runs in their one form; runs that are not the text, or carry an unknown mark, are refused', () => {
  assert.deepEqual(canonRuns([{ t: 'a', m: ['code', 'b'] }, { t: '' }, { t: 'b', m: ['b', 'code'] }, { t: 'c' }]), [{ t: 'ab', m: ['b', 'code'] }, { t: 'c' }]);
  assert.equal(canonRuns([{ t: 'a' }, { t: 'b', m: [] }]), undefined, 'no marks: the text says it all');
  assert.deepEqual(parseRuns([{ t: 'a', m: ['i'] }, { t: 'b' }], 'ab'), [{ t: 'a', m: ['i'] }, { t: 'b' }]);
  assert.equal(parseRuns([{ t: 'a', m: ['i'] }], 'ab'), null, 'not the whole text');
  assert.equal(parseRuns([{ t: 'ab', m: ['u'] }], 'ab'), null);
  assert.equal(parseRuns([{ t: 'ab', href: 'x' }], 'ab'), null);
  assert.equal(parseRuns('ab', 'ab'), null);
});

test('typed patterns: right after a Chinese character too; not inside a Latin word, not with a space just inside', () => {
  const hit = (re: RegExp, s: string) => re.exec(s)?.at(-1) ?? null;
  const { BOLD, ITALIC_STAR, ITALIC_UNDERSCORE, STRIKE, CODE } = MARK_PATTERNS;
  assert.equal(hit(BOLD, '今天**很重要**'), '很重要');
  assert.equal(hit(BOLD, 'a **b c**'), 'b c');
  assert.equal(hit(BOLD, '** x**'), null);
  assert.equal(hit(BOLD, '***x**'), null, 'not after a third star');
  assert.equal(hit(ITALIC_STAR, '这是*斜体*'), '斜体');
  assert.equal(hit(ITALIC_STAR, '**粗体*'), null, 'half of a bold being typed is not an italic');
  assert.equal(hit(ITALIC_STAR, '2*3*'), null);
  assert.equal(hit(ITALIC_UNDERSCORE, 'snake_case_'), null, 'inside a word');
  assert.equal(hit(ITALIC_UNDERSCORE, '说_轻点_'), '轻点');
  assert.equal(hit(STRIKE, '计划~~取消~~'), '取消');
  assert.equal(hit(CODE, '跑 `npm test`'), 'npm test');
  assert.equal(hit(CODE, '``'), null);
});
