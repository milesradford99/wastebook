// Step 18d: the app and `wb` (an agent's hands) write to the same file at the
// same time. SQLite lets one writer in at a time; the other must wait its
// turn, not fail with "database is locked".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text, plainText } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

// Another process takes the write lock, says so, holds it for `ms`, then lets go.
const HOLD = `
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.argv[1]);
  db.exec('BEGIN IMMEDIATE');
  process.stdout.write('locked\\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[2]));
  db.exec('COMMIT');
  db.close();
`;

function holdLock(db: string, ms: number): Promise<() => Promise<void>> {
  const child = spawn(process.execPath, ['-e', HOLD, db, String(ms)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise<void>((ok, no) => child.on('exit', (code) => (code === 0 ? ok() : no(new Error(`exit ${code}`)))));
  return new Promise((ok, no) => {
    child.stdout.once('data', () => ok(() => done));
    child.once('error', no);
  });
}

test('a write waits while another process is writing, then goes through', async () => {
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'busy.db');
  const s = new Store(db);
  const finished = await holdLock(db, 400);
  const t0 = Date.now();
  s.add(text('written while the other one was writing'));
  assert.ok(Date.now() - t0 >= 200, 'it waited for the lock');
  await finished();
  assert.deepEqual(s.tail(1).map((b) => plainText(b.content)), ['written while the other one was writing']);
  s.close();
});

test('opening the database waits too', async () => {
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'busy.db');
  new Store(db).close();
  const finished = await holdLock(db, 300);
  const s = new Store(db);
  s.add(text('opened and written'));
  await finished();
  assert.equal(s.tail(1).length, 1);
  s.close();
});

// The app and `wb` open a database the last version wrote at the same moment:
// both see it needs upgrading; one upgrades it, the other must not run the
// same migration again (it would fail: the column is already there).
test('two processes upgrading the same old database: one upgrades, the other finds it done', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { SCHEMA_VERSION } = await import('../src/index.ts');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'old.db');
  const s0 = new Store(db);
  s0.add(text('写在旧版本的一句'));
  s0.close();
  const raw = new DatabaseSync(db);
  raw.exec(`BEGIN; ${WITHOUT_STEP_19} DROP TRIGGER block_refs_insert; DROP TRIGGER block_refs_update; DROP TABLE block_refs;
    DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq;
    PRAGMA user_version = 9; COMMIT;`); // as step 16 left it (upgrade.test.ts)
  raw.close();
  // The other process: hold the lock, then let go and open (and upgrade) at once.
  const store = new URL('../src/index.ts', import.meta.url).pathname;
  const other = `
    import { DatabaseSync } from 'node:sqlite';
    const { Store } = await import(${JSON.stringify(store)});
    const db = new DatabaseSync(process.argv[1]);
    db.exec('BEGIN IMMEDIATE');
    process.stdout.write('locked\\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    db.exec('ROLLBACK');
    db.close();
    new Store(process.argv[1]).close();
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', other, db], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise<number>((ok) => child.on('exit', (code) => ok(code ?? -1)));
  await new Promise((ok) => child.stdout.once('data', ok));
  const s = new Store(db); // reads the old version now, then waits for the lock
  assert.equal(await exited, 0, err);
  assert.deepEqual(s.tail(1).map((b) => plainText(b.content)), ['写在旧版本的一句']);
  s.close();
  const check = new DatabaseSync(db);
  assert.equal((check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  check.close();
});
