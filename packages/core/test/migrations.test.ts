// Merged migrations never change: the user's database has already run them
// (AGENTS.md). Each one's source is pinned by its hash; a new one appended
// after these needs nothing here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MIGRATIONS } from '../src/store.ts';

const MERGED = [
  '53d1f98eaeb8ba13', '45644126737b38d0', '9ad7e116db392d99', 'd60aac0901589bbf',
  '4c448a1fc7d55ab1', '2d5bc4a081f7c426', 'e631c00394a4de8f', '680cf9d7ec52a1bf',
  'c03f9acd7092bc8b', 'f11c48f90c61df2d', '5e3ea675cb310896', 'dc8b62fd44e76b99',
  'b844d34bd7190b73', 'aae531de912d5d7f',
];

test('merged migrations are unchanged and none is removed', () => {
  assert.ok(MIGRATIONS.length >= MERGED.length, 'a merged migration was removed: put it back; stop and report if it cannot stay');
  MERGED.forEach((hash, i) => {
    const now = createHash('sha256').update(String(MIGRATIONS[i])).digest('hex').slice(0, 16);
    assert.equal(now, hash, `migration ${i} was edited: append a new migration instead; if that cannot fix it, stop and report, never change a hash here`);
  });
});
