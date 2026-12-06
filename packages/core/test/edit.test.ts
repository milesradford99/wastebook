import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, ConflictError, NotFoundError, text, plainText, uuidv7, appendKey } from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
const count = (s: Store, table: string) => (s.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

test('a new block starts at rev 1; editing it moves to rev 2 and logs an update', () => {
  const s = new Store(':memory:');
  const b = s.add(text('draft'));
  assert.equal(b.rev, 1);
  const e = s.edit(b.id, 1, text('final'));
  assert.equal(e.rev, 2);
  assert.equal(plainText(s.tail(1)[0]!.content), 'final');
  const op = s.changesSince(0, 10).at(-1)!;
  assert.equal(op.kind, 'update');
  assert.equal(op.baseRev, 1);
  assert.deepEqual(op.patch, { content: text('final') });
});

test('editing from an old rev is refused, and nothing is written', () => {
  const s = new Store(':memory:');
  const b = s.add(text('v1'));
  s.edit(b.id, 1, text('v2'));
  const ops = count(s, 'ops');
  assert.throws(
    () => s.edit(b.id, 1, text('v2, written on top of v1')),
    (e: unknown) => e instanceof ConflictError && e.currentRev === 2 && e.baseRev === 1,
  );
  assert.equal(plainText(s.tail(1)[0]!.content), 'v2');
  assert.equal(count(s, 'ops'), ops);
});

test('two windows on the same file: the second save from a stale copy is caught', () => {
  const path = tmpDb();
  const a = new Store(path);
  const b = new Store(path);
  const blk = a.add(text('shared'));
  const seenByA = a.tail(1)[0]!;
  const seenByB = b.tail(1)[0]!;
  a.edit(blk.id, seenByA.rev, text('A typed this'));
  assert.throws(() => b.edit(blk.id, seenByB.rev, text('B typed this')), ConflictError);
  assert.equal(plainText(b.tail(1)[0]!.content), 'A typed this');
});

test('editing a block that does not exist says so', () => {
  const s = new Store(':memory:');
  assert.throws(() => s.edit('nope', 1, text('x')), NotFoundError);
});

test('rev must step by exactly 1, even with raw SQL that logged an op', () => {
  const s = new Store(':memory:');
  const b = s.add(text('x'));
  const { lastInsertRowid } = s.db
    .prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, ?, 0, 'block', ?, 'update', '{}')`)
    .run(uuidv7(), s.spaceId, b.id);
  assert.throws(
    () => s.db.prepare('UPDATE blocks SET rev = 5, last_op_lseq = ? WHERE id = ?').run(lastInsertRowid, b.id),
    /rev must increase by exactly 1/,
  );
});

test('a database made by step 5 is upgraded: old blocks start at rev 1 and can be edited', () => {
  const path = tmpDb();
  // The tables step 5 left behind (migrations 1-3), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE ops (lseq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      space_id TEXT NOT NULL REFERENCES spaces(id), at INTEGER NOT NULL, entity TEXT NOT NULL,
      entity_id TEXT NOT NULL, kind TEXT NOT NULL, patch TEXT NOT NULL);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, order_key TEXT NOT NULL, created_at INTEGER NOT NULL,
      last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq));
    PRAGMA user_version = 3;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const id = uuidv7(1_800_000_000_000);
  const content = JSON.stringify(text('old'));
  old.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, 'space-1', 1, 'block', ?, 'create', ?)`)
    .run(uuidv7(), id, JSON.stringify({ content: text('old') }));
  old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?, ?, 1)').run(id, 'space-1', content, appendKey(null, 1_800_000_000_000), 1_800_000_000_000);
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.equal(s.tail(1)[0]!.rev, 1);
  assert.equal(s.edit(id, 1, text('edited after upgrade')).rev, 2);
  assert.equal(s.changesSince(0, 10)[0]!.baseRev, null);
});
