import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text } from '@wastebook/core';
import { pageAfter, pageBefore, parseAnchor } from '../src/page.ts';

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

test('the rows just below a block are sent the same way: plain rows, the block the first one sits in, and whether that is the bottom', () => {
  const s = new Store(':memory:');
  const p = s.add(text('父'), { now: 1_800_000_000_000 });
  const kids = [0, 1, 2].map((i) => s.add(text(`子${i}`), { parent: p.id, now: 1_800_000_000_001 + i }));
  s.add(text('后面'), { now: 1_800_000_000_010 });
  const below = pageAfter(s, kids[0]!.id, 2);
  assert.deepEqual(below.rows.map((r) => [r.depth, r.text]), [[1, '子1'], [1, '子2']]);
  assert.deepEqual(Object.keys(below.rows[0]!).sort(), ['createdAt', 'depth', 'id', 'rev', 'text']);
  assert.deepEqual([below.parent, below.atBottom], [p.id, false]);
  const rest = pageAfter(s, kids[2]!.id, 10);
  assert.deepEqual([rest.parent, rest.rows.map((r) => r.text), rest.atBottom], [null, ['后面'], true]);
  assert.deepEqual(pageAfter(s, null, 1).rows.map((r) => r.text), ['父'], 'null: from the top of the page');
});
