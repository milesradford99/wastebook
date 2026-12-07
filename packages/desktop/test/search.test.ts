// The search box (step 18), without a window: what the main process finds
// and in what order, the key that opens the box, how a time is said. Typing
// in the box, jumping and typing back to a lost caret are driven in
// window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text } from '@wastebook/core';
import { SEARCH_MAX, searchBlocks } from '../src/page.ts';
import { opensSearch } from '../src/renderer/search.ts';
import { whenOf } from '../src/renderer/refs.ts';

test('search: blocks whose own words hold every word first, newest first; then blocks found only through a reference\'s copy', () => {
  const s = new Store(':memory:');
  const project = s.add(text('和王总的合作，这一段很长很长很长很长很长很长很长很长'));
  const target = s.add(text('周五前给王总回复报价'), { parent: project.id });
  const r1 = s.add({ v: 1, runs: [{ t: '王总问起 ' }, { t: '周五前给王总回复报价', r: target.id }] });
  const own = s.add(text('报价单要重新回复报价'));
  const r2 = s.add({ v: 1, runs: [{ t: '记得看 ' }, { t: '周五前给王总回复报价', r: target.id }] });
  const found = searchBlocks(s, '回复报价', 10);
  assert.deepEqual(found.map((f) => f.id), [own.id, target.id, r2.id, r1.id], 'own words first, newest first in each');
  assert.deepEqual(found[1]!.path, ['和王总的合作，这一段很长很长很长很长很长很长很长…'], 'where it sits: each block by its own words, cut short');
  assert.equal(found[0]!.path, undefined, 'a top-level block has no path');
  assert.equal(found[2]!.text, '记得看 周五前给王总回复报价');
  // Every word must be in the block's own words; case is ignored; short words too (LIKE).
  assert.deepEqual(searchBlocks(s, '王总 记得', 10).map((f) => f.id), [r2.id]);
  const en = s.add(text('Quote for Wang'));
  assert.deepEqual(searchBlocks(s, 'QUOTE', 10).map((f) => f.id), [en.id]);
  assert.deepEqual(searchBlocks(s, '回复报价', 2).map((f) => f.id), [own.id, target.id], 'the limit');
  assert.equal(searchBlocks(s, '回复报价').length, 4, 'the (( box: at most 8');
  for (const bad of [0, SEARCH_MAX + 1, 1.5, '3', null]) assert.throws(() => searchBlocks(s, '报价', bad), /number of results/);
});

test('⌘K opens the search box (Ctrl+K off macOS); with Shift or Option, or the other modifier, it does not', () => {
  const k = (o: Partial<KeyboardEvent>) => ({ key: 'k', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
  assert.equal(opensSearch(k({ metaKey: true }), true), true);
  assert.equal(opensSearch(k({ metaKey: true, key: 'K' }), true), true, 'Caps Lock');
  assert.equal(opensSearch(k({ ctrlKey: true }), true), false);
  assert.equal(opensSearch(k({ metaKey: true, shiftKey: true }), true), false);
  assert.equal(opensSearch(k({ metaKey: true, altKey: true }), true), false);
  assert.equal(opensSearch(k({ ctrlKey: true }), false), true);
  assert.equal(opensSearch(k({ metaKey: true }), false), false);
  assert.equal(opensSearch(k({ metaKey: true, key: 'j' }), true), false);
});

test('when a block was written, said the way you would say it', () => {
  const now = new Date(2026, 11, 7, 15, 0).getTime();
  assert.equal(whenOf(new Date(2026, 11, 7, 9, 5).getTime(), now), '今天 09:05');
  assert.equal(whenOf(new Date(2026, 11, 6, 23, 59).getTime(), now), '昨天 23:59');
  assert.equal(whenOf(new Date(2026, 11, 5, 10, 0).getTime(), now), '12月5日');
  assert.equal(whenOf(new Date(2025, 2, 1, 10, 0).getTime(), now), '2025年3月1日');
});
