import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text } from '@wastebook/core';
import { tailRows } from '../src/page.ts';

test('the page is the last top-level blocks and everything under them, as plain rows a window can show', () => {
  const s = new Store(':memory:');
  for (let i = 0; i < 60; i++) s.add(text(`第 ${i} 句`), { now: 1_800_000_000_000 + i });
  const last = s.tail(1)[0]!;
  s.add(text('挂在最后一句下面'), { parent: last.id, now: 1_800_000_001_000 });
  const rows = tailRows(s, 50);
  assert.equal(rows.length, 51, '50 top-level blocks, plus the one under the last');
  assert.deepEqual(rows[0], { id: rows[0]!.id, depth: 0, text: '第 10 句', createdAt: 1_800_000_000_010, rev: 1 });
  assert.deepEqual(rows.slice(-2).map((r) => [r.depth, r.text]), [[0, '第 59 句'], [1, '挂在最后一句下面']]);
  assert.deepEqual(Object.keys(rows[0]!).sort(), ['createdAt', 'depth', 'id', 'rev', 'text'], 'only plain values cross to the window; rev is what a save checks against');
});
