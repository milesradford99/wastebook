import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { rowsToDoc, docToRows, pathAt } from '../src/renderer/doc.ts';
import { extensions } from '../src/renderer/editor.ts';
import type { PageRow } from '../src/rows.ts';

const row = (id: string, depth: number, text: string): PageRow => ({ id, depth, text, createdAt: 1_800_000_000_000, rev: 1 });

test('flat rows become nested blocks: each block holds its line, then the blocks under it', () => {
  const doc = rowsToDoc([row('a', 0, 'a'), row('a1', 1, 'a1'), row('a1x', 2, 'a1.x'), row('a2', 1, 'a2'), row('b', 0, 'b')]);
  const shape = (n: typeof doc): unknown =>
    n.type === 'block' ? [n.attrs!.blockId, ...n.content!.slice(1).map(shape)] : n.content!.map(shape);
  assert.deepEqual(shape(doc), [['a', ['a1', ['a1x']], ['a2']], ['b']]);
  assert.deepEqual(doc.content![0]!.content![0], { type: 'line', content: [{ type: 'text', text: 'a' }] });
});

test('and back: the editor document reads as rows in page order, with depth', () => {
  const rows = [row('a', 0, 'a'), row('a1', 1, 'a1'), row('b', 0, ''), row('b1', 1, 'b1')];
  assert.deepEqual(docToRows(rowsToDoc(rows)), rows.map(({ id, depth, text }) => ({ blockId: id, depth, text })));
});

test('an empty page is one empty block, so there is somewhere to type', () => {
  assert.deepEqual(docToRows(rowsToDoc([])), [{ blockId: null, depth: 0, text: '' }]);
});

test('a row deeper than the one before it by more than one level is refused', () => {
  assert.throws(() => rowsToDoc([row('a', 0, 'a'), row('x', 2, 'x')]), /depth 2/);
});

test('rows that start inside blocks whose lines are further up: those blocks are stubs, holding no line, only the rows under them', () => {
  const doc = rowsToDoc([row('p1x', 2, 'p1.x'), row('p2', 1, 'p2'), row('q', 0, 'q')], [row('p', 0, 'p'), row('p1', 1, 'p1')]);
  const shape = (n: typeof doc): unknown =>
    n.type === 'block' ? [n.attrs!.blockId, ...n.content!.slice(1).map(shape)]
      : n.type === 'stub' ? [`stub ${n.attrs!.blockId as string}`, ...n.content!.map(shape)]
        : n.content!.map(shape);
  assert.deepEqual(shape(doc), [['stub p', ['stub p1', ['p1x']], ['p2']], ['q']]);
  assert.equal(doc.content![0]!.attrs!.createdAt, 1_800_000_000_000, 'a stub knows its day, for the day header');
  assert.deepEqual(docToRows(doc), [
    { blockId: 'p', depth: 0, text: '', stub: true },
    { blockId: 'p1', depth: 1, text: '', stub: true },
    { blockId: 'p1x', depth: 2, text: 'p1.x' },
    { blockId: 'p2', depth: 1, text: 'p2' },
    { blockId: 'q', depth: 0, text: 'q' },
  ]);
});

test('a stub remembers its own line, though it does not show it in place: the path at the top of the window does', () => {
  const doc = rowsToDoc([row('p1x', 2, 'p1.x'), row('q', 0, 'q')], [row('p', 0, '外层'), row('p1', 1, '中间')]);
  assert.equal(doc.content![0]!.attrs!.text, '外层');
  assert.equal(doc.content![0]!.content![0]!.attrs!.text, '中间');
});

test('the path to a row: every block it sits in, from the top level down to its parent, stubs included', () => {
  const schema = getSchema(extensions);
  const doc = schema.nodeFromJSON(rowsToDoc(
    [row('p1x', 2, 'p1.x'), row('p1xa', 3, 'p1.x.a'), row('p2', 1, 'p2'), row('q', 0, 'q')],
    [row('p', 0, '外层'), row('p1', 1, '中间')],
  ));
  const inLine = (id: string): number => { // a position inside that block's line
    let at = -1;
    doc.descendants((n, pos) => { if (n.attrs.blockId === id && n.type.name === 'block') at = pos + 2; return at < 0; });
    return at;
  };
  const path = (pos: number) => pathAt(doc, pos).map((c) => `${c.depth} ${c.text}${c.stub ? ' (stub)' : ''}`);
  assert.deepEqual(path(inLine('p1xa')), ['0 外层 (stub)', '1 中间 (stub)', '2 p1.x']);
  assert.deepEqual(path(inLine('p1x')), ['0 外层 (stub)', '1 中间 (stub)']);
  assert.deepEqual(path(inLine('p2')), ['0 外层 (stub)']);
  assert.deepEqual(path(inLine('q')), [], 'a top-level row sits in nothing');
  assert.deepEqual(path(0), [], 'between top-level rows');
  // Just before a block's line (where an image's picture is drawn, step 18c): that block's own row.
  assert.deepEqual(path(inLine('p1xa') - 1), ['0 外层 (stub)', '1 中间 (stub)', '2 p1.x']);
  assert.deepEqual(path(inLine('q') - 1), []);
});
