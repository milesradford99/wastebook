import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowsToDoc, docToRows } from '../src/renderer/doc.ts';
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
