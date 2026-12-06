import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, ConflictError, NotFoundError, text, plainText, uuidv7, appendKey } from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
const page = (s: Store) => s.tail(100).map((b) => plainText(b.content));

test('deleting hides a block from the page, but the row and its history stay', () => {
  const s = new Store(':memory:');
  s.add(text('keep'));
  const b = s.add(text('oops'));
  const d = s.delete(b.id, 1);
  assert.equal(d.rev, 2);
  assert.ok(d.deletedAt !== null);
  assert.deepEqual(page(s), ['keep']);
  assert.equal(plainText(s.get(b.id)!.content), 'oops');
  assert.equal(s.changesSince(0, 10).at(-1)!.kind, 'delete');
});

test('restoring puts it back exactly where it was', () => {
  const s = new Store(':memory:');
  s.add(text('a'));
  const b = s.add(text('b'));
  s.add(text('c'));
  s.delete(b.id, 1);
  assert.deepEqual(page(s), ['a', 'c']);
  const r = s.restore(b.id, 2);
  assert.equal(r.rev, 3);
  assert.equal(r.deletedAt, null);
  assert.deepEqual(page(s), ['a', 'b', 'c']);
  assert.equal(s.changesSince(0, 10).at(-1)!.kind, 'restore');
});

test('a new line written after deleting the last one still lands below it, so a restore keeps the order', () => {
  const s = new Store(':memory:');
  s.add(text('a'));
  const b = s.add(text('b'));
  s.delete(b.id, 1);
  s.add(text('c'));
  s.restore(b.id, 2);
  assert.deepEqual(page(s), ['a', 'b', 'c']);
});

test('delete and restore check the rev like any other change', () => {
  const s = new Store(':memory:');
  const b = s.add(text('x'));
  s.edit(b.id, 1, text('x2'));
  assert.throws(() => s.delete(b.id, 1), ConflictError);
  assert.deepEqual(page(s), ['x2']);
});

test('a deleted block cannot be edited, deleted again, or written after; a live one cannot be restored', () => {
  const s = new Store(':memory:');
  const live = s.add(text('live'));
  const b = s.add(text('gone'));
  s.delete(b.id, 1);
  assert.throws(() => s.edit(b.id, 2, text('edit in the bin')), NotFoundError);
  assert.throws(() => s.delete(b.id, 2), NotFoundError);
  assert.throws(() => s.add(text('after a deleted one'), { after: b.id }), NotFoundError);
  assert.throws(() => s.restore(live.id, 1), NotFoundError);
});

test('trash lists deleted blocks, most recently deleted first', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  s.add(text('c'));
  s.delete(a.id, 1, 1_000);
  s.delete(b.id, 1, 2_000);
  assert.deepEqual(s.trash(10).map((x) => plainText(x.content)), ['b', 'a']);
});

test('a database made by step 6 is upgraded: nothing in it is deleted', () => {
  const path = tmpDb();
  // The tables step 6 left behind (migrations 1-4), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE ops (lseq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      space_id TEXT NOT NULL REFERENCES spaces(id), at INTEGER NOT NULL, entity TEXT NOT NULL,
      entity_id TEXT NOT NULL, kind TEXT NOT NULL, patch TEXT NOT NULL, base_rev INTEGER);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, order_key TEXT NOT NULL, created_at INTEGER NOT NULL,
      last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq), rev INTEGER NOT NULL DEFAULT 1);
    PRAGMA user_version = 4;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const id = uuidv7(1_800_000_000_000);
  old.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, 'space-1', 1, 'block', ?, 'create', '{}')`).run(uuidv7(), id);
  old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?, ?, 1, 1)')
    .run(id, 'space-1', JSON.stringify(text('old')), appendKey(null, 1_800_000_000_000), 1_800_000_000_000);
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.deepEqual(page(s), ['old']);
  assert.equal(s.get(id)!.deletedAt, null);
  s.delete(id, 1);
  assert.deepEqual(page(s), []);
});
