import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, text, plainText, uuidv7, appendKey } from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
const count = (s: Store, table: string) => (s.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

test('adding a block first writes one op, and the block points at it', () => {
  const s = new Store(':memory:');
  const b = s.add(text('hello'));
  const [op] = s.changesSince(0, 10);
  assert.equal(count(s, 'ops'), 1);
  assert.equal(op!.entity, 'block');
  assert.equal(op!.entityId, b.id);
  assert.equal(op!.kind, 'create');
  assert.deepEqual(op!.patch.content, text('hello'));
  const row = s.db.prepare('SELECT last_op_lseq FROM blocks WHERE id = ?').get(b.id) as { last_op_lseq: number };
  assert.equal(row.last_op_lseq, op!.lseq);
});

test('changesSince reads what changed after a cursor, in order, a page at a time', () => {
  const s = new Store(':memory:');
  for (const t of ['a', 'b', 'c', 'd', 'e']) s.add(text(t));
  const first = s.changesSince(0, 2);
  assert.deepEqual(first.map((o) => plainText(o.patch.content!)), ['a', 'b']);
  const next = s.changesSince(first.at(-1)!.lseq, 10);
  assert.deepEqual(next.map((o) => plainText(o.patch.content!)), ['c', 'd', 'e']);
  assert.deepEqual(s.changesSince(next.at(-1)!.lseq, 10), []);
});

test('a block cannot be written without its op, even with raw SQL', () => {
  const s = new Store(':memory:');
  const b = s.add(text('x'));
  assert.throws(
    () => s.db.prepare(`INSERT INTO blocks (id, space_id, content, order_key, created_at, last_op_lseq)
                        VALUES ('sneaky', ?, '{"v":1,"runs":[]}', 'zz', 0, 1)`).run(s.spaceId),
    /must follow its op/,
  );
  // rev + 1 keeps the rev rule (step 6) happy, so only the missing op is at fault
  assert.throws(
    () => s.db.prepare(`UPDATE blocks SET content = '{"v":1,"runs":[]}', rev = rev + 1 WHERE id = ?`).run(b.id),
    /must follow its op/,
  );
  assert.throws(() => s.db.prepare('DELETE FROM blocks WHERE id = ?').run(b.id), /never hard-deleted/);
});

test('the op log is append-only', () => {
  const s = new Store(':memory:');
  s.add(text('x'));
  assert.throws(() => s.db.exec(`UPDATE ops SET patch = '{}'`), /append-only/);
  assert.throws(() => s.db.exec('DELETE FROM ops'), /append-only/);
});

test('if writing the block fails, its op is not kept either', () => {
  const s = new Store(':memory:');
  s.db.exec(`CREATE TRIGGER test_fail BEFORE INSERT ON blocks BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  assert.throws(() => s.add(text('lost')), /disk full/);
  assert.equal(count(s, 'ops'), 0);
});

test('a database made by step 4 gets a create op for every existing block, in the order they were written', () => {
  const path = tmpDb();
  // The exact schema step 4 left behind (migrations 1 and 2), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, order_key TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX blocks_space_order ON blocks(space_id, order_key);
    PRAGMA user_version = 2;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const ins = old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?, ?)');
  const k1 = appendKey(null, 1_800_000_000_000);
  const k3 = appendKey(k1, 1_800_000_000_002);
  ins.run(uuidv7(1_800_000_000_000), 'space-1', JSON.stringify(text('first')), k1, 1_800_000_000_000);
  ins.run(uuidv7(1_800_000_000_002), 'space-1', JSON.stringify(text('third')), k3, 1_800_000_000_002);
  ins.run(uuidv7(1_800_000_000_005), 'space-1', JSON.stringify(text('second, inserted later')), k1 + 'V', 1_800_000_000_005);
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  // the log is history (when), the page is position (where)
  assert.deepEqual(s.changesSince(0, 10).map((o) => plainText(o.patch.content!)), ['first', 'third', 'second, inserted later']);
  assert.deepEqual(s.tail(10).map((b) => plainText(b.content)), ['first', 'second, inserted later', 'third']);
  s.add(text('fourth'));
  assert.equal(s.changesSince(0, 10).length, 4);
});
