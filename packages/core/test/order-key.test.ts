import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendKey, between, timeKey } from '../src/order-key.ts';

test('between gives a key strictly between its neighbours, again and again', () => {
  const lo = timeKey(1_800_000_000_000);
  let hi = timeKey(1_800_000_000_001);
  for (let i = 0; i < 500; i++) {
    const m = between(lo, hi);
    assert.ok(lo < m && m < hi, `${lo} < ${m} < ${hi}`);
    hi = m; // keep squeezing into the same gap
  }
});

test('between handles an open end', () => {
  const k = timeKey(1_800_000_000_000);
  assert.ok(between(null, k) < k);
  assert.ok(between(k, null) > k);
});

test('appending 100k keys stays short and sorted, even when the clock stalls', () => {
  let last: string | null = null;
  let maxLen = 0;
  for (let i = 0; i < 100_000; i++) {
    const now = 1_800_000_000_000 + Math.floor(i / 10); // 10 appends per ms
    const k = appendKey(last, now);
    if (last !== null) assert.ok(k > last, `${k} should sort after ${last}`);
    maxLen = Math.max(maxLen, k.length);
    last = k;
  }
  assert.ok(maxLen <= 16, `keys grew to ${maxLen} chars`);
});

test('a clock that jumps backwards still appends after the last key', () => {
  const last = appendKey(null, 1_800_000_000_000);
  const k = appendKey(last, 1_700_000_000_000); // an hour... or years, behind
  assert.ok(k > last);
});
