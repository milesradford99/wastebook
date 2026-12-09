// The page's main line of days (asked for after trying 0.18.3): a line
// written today in the middle of yesterday no longer splits yesterday in two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainline } from '../src/days.ts';

const off = (days: (string | null)[]) => mainline(days).flatMap((on, i) => (on ? [] : [i]));

test('written today into the middle of yesterday: only that block is off the line', () => {
  assert.deepEqual(off(['12-07', '12-08', '12-08', '12-09', '12-08', '12-08', '12-09']), [3]);
  assert.deepEqual(off(['12-07', '12-09', '12-08', '12-08']), [1], 'put first in yesterday, above its first block');
  assert.deepEqual(off(['12-09', '12-08', '12-08']), [0], 'at the very top of the page');
  assert.deepEqual(off(['12-08', '12-08', '12-09', '12-09', '12-08']), [4], 'yesterday\'s block moved down into today');
});

test('in order: every block on the line; ties keep the earlier days; no day, no line', () => {
  assert.deepEqual(off(['12-07', '12-07', '12-08', '12-09']), []);
  assert.deepEqual(off([]), []);
  assert.deepEqual(off(['12-08', '12-09', '12-08']), [1], 'two runs as long: the later day is the one out of place');
  assert.deepEqual(off(['12-08', null, '12-08']), [1], 'a block not saved yet has no day');
  // Several written later into one older day: all off, the day stays whole.
  assert.deepEqual(off(['12-05', '12-09', '12-05', '12-09', '12-05', '12-06']), [1, 3]);
});

test('long pages: in step with a plain count of the longest run', () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let n = 0; n < 200; n++) {
    const days = Array.from({ length: 1 + Math.floor(rand() * 40) }, () => `12-${String(1 + Math.floor(rand() * 9)).padStart(2, '0')}`);
    const on = mainline(days);
    const kept = days.filter((_, i) => on[i]);
    assert.ok(kept.every((d, i) => i === 0 || kept[i - 1]! <= d), 'never goes back');
    const best = days.map(() => 1); // O(n²): the longest run ending at each
    days.forEach((d, i) => { for (let j = 0; j < i; j++) if (days[j]! <= d) best[i] = Math.max(best[i]!, best[j]! + 1); });
    assert.equal(kept.length, Math.max(...best), 'as long as any');
  }
});
