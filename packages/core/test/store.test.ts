import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text, plainText, uuidv7 } from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');

test('tail returns the last blocks, oldest first', () => {
  const s = new Store(':memory:');
  for (const t of ['one', 'two', 'three']) s.add(text(t));
  assert.deepEqual(s.tail(2).map((b) => plainText(b.content)), ['two', 'three']);
  assert.deepEqual(s.tail(10).map((b) => plainText(b.content)), ['one', 'two', 'three']);
});

test('blocks survive closing and reopening the file', () => {
  const path = tmpDb();
  const a = new Store(path);
  a.add(text('买牛奶'));
  a.close();
  const b = new Store(path);
  assert.deepEqual(b.tail(1).map((x) => plainText(x.content)), ['买牛奶']);
});

test('every block carries the space id, and the space stays the same across reopen', () => {
  const path = tmpDb();
  const a = new Store(path);
  const first = a.add(text('a'));
  a.close();
  const b = new Store(path);
  const second = b.add(text('b'));
  assert.equal(first.spaceId, b.spaceId);
  assert.equal(second.spaceId, b.spaceId);
});

test('content is stored as our portable JSON', () => {
  const s = new Store(':memory:');
  const blk = s.add(text('hello'));
  const raw = s.db.prepare('SELECT content FROM blocks WHERE id = ?').get(blk.id) as { content: string };
  assert.deepEqual(JSON.parse(raw.content), { v: 1, runs: [{ t: 'hello' }] });
});

test('ids made in the same millisecond still sort in creation order', () => {
  const ids = Array.from({ length: 1000 }, () => uuidv7(1_800_000_000_000));
  assert.deepEqual([...ids].sort(), ids);
  assert.equal(new Set(ids).size, ids.length);
});
