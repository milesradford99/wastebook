import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, text, plainText, uuidv7 } from '../src/index.ts';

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

test('a block can be inserted between two others', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  s.add(text('c'));
  s.add(text('b'), { after: a.id });
  assert.deepEqual(s.tail(10).map((b) => plainText(b.content)), ['a', 'b', 'c']);
});

test('inserting after the last block is the same as appending', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  s.add(text('b'), { after: a.id });
  s.add(text('c'));
  assert.deepEqual(s.tail(10).map((b) => plainText(b.content)), ['a', 'b', 'c']);
});

test('inserting 200 times right after the same block keeps the order', () => {
  const s = new Store(':memory:');
  const first = s.add(text('first'));
  s.add(text('last'));
  // each new one goes directly after `first`, so the newest ends up nearest the top
  for (let i = 1; i <= 200; i++) s.add(text(String(i)), { after: first.id });
  const got = s.tail(1000).map((b) => plainText(b.content));
  const want = ['first', ...Array.from({ length: 200 }, (_, i) => String(200 - i)), 'last'];
  assert.deepEqual(got, want);
});

test('a database made by step 3 is upgraded in place, keeping its order', () => {
  const path = tmpDb();
  // The exact schema step 3 shipped (migration 1), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, created_at INTEGER NOT NULL);
    PRAGMA user_version = 1;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const ins = old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?)');
  for (const [i, t] of ['old 1', 'old 2', 'old 3'].entries()) {
    ins.run(uuidv7(1_800_000_000_000 + i), 'space-1', JSON.stringify(text(t)), 1_800_000_000_000 + i);
  }
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  const [one] = s.tail(3);
  s.add(text('new, after old 1'), { after: one!.id });
  assert.deepEqual(s.tail(10).map((b) => plainText(b.content)), ['old 1', 'new, after old 1', 'old 2', 'old 3']);
});
