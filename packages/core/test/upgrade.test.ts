// Upgrading a database you keep (step 18b): the packaged app's data must
// survive every later version. A copy before each upgrade, a failed upgrade
// rolled back, and a database from a newer version refused, untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, NewerDatabaseError, MigrationError, text } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

const tmpDir = () => mkdtempSync(join(tmpdir(), 'wb-up-'));
const version = (path: string) => { const db = new DatabaseSync(path); const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version; db.close(); return v; };

/** A database as step 16 left it (version 9): step 17's table and triggers not there yet. */
function fromStep16(path: string): string {
  const s = new Store(path);
  const id = s.add(text('写在第 16 步的一句')).id;
  s.close();
  const db = new DatabaseSync(path);
  db.exec(`BEGIN; ${WITHOUT_STEP_19} DROP TRIGGER block_refs_insert; DROP TRIGGER block_refs_update; DROP TABLE block_refs;
    DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq;
    PRAGMA user_version = 9; COMMIT;`); // and step 18c's columns
  db.close();
  return id;
}

test('before upgrading a database it keeps a copy, as it was; then upgrades it in place', () => {
  const dir = tmpDir();
  const path = join(dir, 'wastebook.db');
  const id = fromStep16(path);
  const backups = join(dir, 'backups');
  const s = new Store(path, { backups });
  assert.equal(s.get(id)?.content.runs[0]?.t, '写在第 16 步的一句');
  assert.equal(version(path), SCHEMA_VERSION);
  assert.ok(s.backup);
  assert.deepEqual(readdirSync(backups), [s.backup!.slice(backups.length + 1)]);
  assert.match(s.backup!, /wastebook-v9-.*\.db$/);
  s.close();
  assert.equal(version(s.backup!), 9, 'the copy is the database before the upgrade');
  const old = new DatabaseSync(s.backup!);
  assert.equal((old.prepare('SELECT count(*) AS n FROM blocks').get() as { n: number }).n, 1);
  old.close();
  // Opened again: nothing to upgrade, no new copy.
  const again = new Store(path, { backups });
  assert.equal(again.backup, null);
  again.close();
  assert.equal(readdirSync(backups).length, 1);
});

test('no copy for a new database, nor when no folder for copies is given', () => {
  const dir = tmpDir();
  const s = new Store(join(dir, 'new.db'), { backups: join(dir, 'backups') });
  assert.equal(s.backup, null);
  s.close();
  assert.ok(!readdirSync(dir).includes('backups'));
  const path = join(dir, 'old.db');
  fromStep16(path);
  const t = new Store(path);
  assert.equal(t.backup, null);
  t.close();
});

test('an upgrade that fails is rolled back: the database stays at its version, with its data, and the copy is there', () => {
  const dir = tmpDir();
  const path = join(dir, 'wastebook.db');
  const id = fromStep16(path);
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE block_refs (x)'); // step 17's migration will fail on this
  db.close();
  const backups = join(dir, 'backups');
  assert.throws(() => new Store(path, { backups }), (e: unknown) => e instanceof MigrationError && e.from === 9 && e.failed === 10 && /rolled back/.test(e.message));
  assert.equal(version(path), 9);
  const raw = new DatabaseSync(path);
  assert.deepEqual(raw.prepare('SELECT id FROM blocks').all().map((r) => (r as { id: string }).id), [id]);
  raw.close();
  assert.equal(readdirSync(backups).length, 1);
});

test('a database from a newer version is refused, untouched', () => {
  const dir = tmpDir();
  const path = join(dir, 'wastebook.db');
  const s = new Store(path);
  s.add(text('新版本写的'));
  s.close();
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  db.close();
  const size = statSync(path).size;
  const backups = join(dir, 'backups');
  assert.throws(() => new Store(path, { backups }), (e: unknown) => e instanceof NewerDatabaseError && e.found === SCHEMA_VERSION + 1 && e.known === SCHEMA_VERSION && /newer Wastebook/.test(e.message));
  assert.equal(version(path), SCHEMA_VERSION + 1);
  assert.equal(statSync(path).size, size);
  assert.ok(!readdirSync(dir).includes('backups'), 'no copy either');
});
