import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text } from '@wastebook/core';
import { pageBefore, parseAnchor } from '../src/page.ts';

test('the page is sent a chunk at a time, as plain rows: the rows just above a block, the blocks they sit in, and whether that is the top', () => {
  const s = new Store(':memory:');
  for (let i = 0; i < 60; i++) s.add(text(`第 ${i} 句`), { now: 1_800_000_000_000 + i });
  const last = s.tail(1)[0]!;
  s.add(text('挂在最后一句下面'), { parent: last.id, now: 1_800_000_001_000 });
  const end = pageBefore(s, null, 50);
  assert.equal(end.rows.length, 50, 'the last 50 rows, whatever their depth');
  assert.deepEqual(end.rows[0], { id: end.rows[0]!.id, depth: 0, text: '第 11 句', createdAt: 1_800_000_000_011, rev: 1 });
  assert.deepEqual(end.rows.slice(-2).map((r) => [r.depth, r.text]), [[0, '第 59 句'], [1, '挂在最后一句下面']]);
  assert.deepEqual(Object.keys(end.rows[0]!).sort(), ['createdAt', 'depth', 'id', 'rev', 'text'], 'only plain values cross to the window; rev is what a save checks against');
  assert.deepEqual([end.context, end.atTop], [[], false]);
  const up = pageBefore(s, end.rows[0]!.id, 50);
  assert.deepEqual([up.rows.length, up.rows[0]!.text, up.atTop], [11, '第 0 句', true]);

  const inside = pageBefore(s, null, 1);
  assert.deepEqual(inside.rows.map((r) => r.text), ['挂在最后一句下面']);
  assert.deepEqual(inside.context.map((r) => [r.depth, r.text]), [[0, '第 59 句']], 'the block it sits in, whose line is further up');
});

test('the main process takes only an id or null as where to read up from', () => {
  assert.equal(parseAnchor(null), null);
  assert.equal(parseAnchor('01a24bc8-a3e2-7006-a7d4-0f8d4a6c765b'), '01a24bc8-a3e2-7006-a7d4-0f8d4a6c765b');
  for (const bad of [undefined, 5, {}, '', 'x'.repeat(200)]) assert.throws(() => parseAnchor(bad));
});
