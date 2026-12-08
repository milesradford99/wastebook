// Folding (step 15c): a block's folded state lives on the block itself, is
// written as its own kind of op, and never touches rev, so folding on one
// device and editing on another is not a conflict. Reading the page skips
// what a folded block holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, SCHEMA_VERSION, NotFoundError, text, plainText } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

const page = (rows: { block: { content: Parameters<typeof plainText>[0] }; depth: number }[]) => rows.map((r) => '  '.repeat(r.depth) + plainText(r.block.content));

function tree() {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  const b1 = s.add(text('b1'), { parent: b.id });
  s.add(text('b11'), { parent: b1.id });
  const b2 = s.add(text('b2'), { parent: b.id });
  const c = s.add(text('c'));
  return { s, a, b, b1, b2, c };
}

test('folding is stored on the block, logged as its own op, and leaves rev alone', () => {
  const { s, b } = tree();
  assert.equal(s.get(b.id)!.collapsed, false);
  const folded = s.fold(b.id, true, 1_900_000_000_000);
  assert.equal(folded.collapsed, true);
  assert.equal(folded.rev, b.rev, 'rev is for what the block says and where it is, not for how it is shown');
  const op = s.changesSince(0, 1000).at(-1)!;
  assert.deepEqual([op.kind, op.entityId, op.patch, op.at], ['fold', b.id, { collapsed: true }, 1_900_000_000_000]);
  assert.equal(s.fold(b.id, false).collapsed, false);
  assert.equal(s.get(b.id)!.rev, b.rev);
});

test('folded on one device, edited on another from the rev it had before: not a conflict', () => {
  const { s, b } = tree();
  s.fold(b.id, true);
  const edited = s.edit(b.id, b.rev, text('b, edited elsewhere'));
  assert.equal(edited.rev, b.rev + 1);
  assert.equal(edited.collapsed, true, 'and the edit leaves it folded');
  s.move(b.id, edited.rev, { parent: null });
  assert.equal(s.get(b.id)!.collapsed, true, 'so does a move');
});

test('the database itself keeps the rule: a fold changes nothing else and keeps rev; every other change still adds 1', () => {
  const { s, b } = tree();
  const op = (kind: string) => s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (lower(hex(randomblob(16))), ?, 1, 'block', ?, ?, 1, '{}')`).run(s.spaceId, b.id, kind).lastInsertRowid;
  const refused = (sql: string, ...args: (string | number | bigint)[]) => assert.throws(() => s.db.prepare(sql).run(...args), /rev/);
  refused('UPDATE blocks SET collapsed = 1, rev = rev + 1, last_op_lseq = ? WHERE id = ?', op('fold'), b.id);
  refused(`UPDATE blocks SET collapsed = 1, content = '{"v":1,"runs":[]}', rev = rev, last_op_lseq = ? WHERE id = ?`, op('fold'), b.id);
  refused(`UPDATE blocks SET content = '{"v":1,"runs":[]}', last_op_lseq = ? WHERE id = ?`, op('update'), b.id);
  s.db.prepare('UPDATE blocks SET collapsed = 1, last_op_lseq = ? WHERE id = ?').run(op('fold'), b.id);
  assert.equal(s.get(b.id)!.collapsed, true);
});

test('reading the page up or down skips everything inside a folded block', () => {
  const { s, a, b, b1, c } = tree();
  s.fold(b.id, true);
  assert.deepEqual(page(s.rowsBefore(null, 100).rows), ['a', 'b', 'c']);
  assert.deepEqual(page(s.rowsAfter(null, 100).rows), ['a', 'b', 'c']);
  assert.deepEqual(page(s.rowsBefore(c.id, 100).rows), ['a', 'b'], 'the row above c is b itself, not what b holds');
  assert.deepEqual(page(s.rowsAfter(a.id, 100).rows), ['b', 'c']);
  assert.deepEqual(page(s.rowsAfter(b.id, 100).rows), ['c'], 'below b comes c');
  assert.deepEqual(page(s.outline(s.tail(10))), ['a', 'b', 'c']);
  s.fold(b.id, false);
  s.fold(b1.id, true);
  assert.deepEqual(page(s.rowsBefore(null, 100).rows), ['a', 'b', '  b1', '  b2', 'c'], 'only what b1 holds is skipped');
  assert.deepEqual(page(s.rowsAfter(null, 100).rows), ['a', 'b', '  b1', '  b2', 'c']);
});

test('a folded block with thousands of blocks inside costs one row when reading past it', () => {
  const s = new Store(':memory:');
  const big = s.add(text('big'));
  s.transaction(() => { for (let i = 0; i < 3000; i++) s.add(text(`line ${i}`), { parent: big.id }); });
  s.add(text('after'));
  s.fold(big.id, true);
  const t0 = performance.now();
  assert.deepEqual(page(s.rowsBefore(null, 2).rows), ['big', 'after']);
  assert.deepEqual(page(s.rowsAfter(null, 2).rows), ['big', 'after']);
  assert.ok(performance.now() - t0 < 50, 'the folded rows are never visited');
});

test('only a live block in sight can be folded', () => {
  const { s, b, b1 } = tree();
  assert.throws(() => s.fold('nope', true), NotFoundError);
  s.delete(b.id, b.rev);
  assert.throws(() => s.fold(b.id, true), NotFoundError, 'deleted');
  assert.throws(() => s.fold(b1.id, true), NotFoundError, 'inside a deleted block');
});

test('a database made before step 15c is upgraded: nothing in it is folded, and edits still add 1 to rev', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wb-')), 'old.db');
  // A database as step 15b left it: build one, then take the fold column and
  // its rev rule back out (and the kind columns of step 16c, the
  // references table of step 17 and the time zone of step 18c, which came later) and mark it as version 7.
  const s0 = new Store(path);
  const a = s0.add(text('old'));
  s0.db.exec(`${WITHOUT_STEP_19} DROP TRIGGER blocks_rev_steps;
    DROP TRIGGER block_refs_insert; DROP TRIGGER block_refs_update; DROP TABLE block_refs;
    DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq;
    ALTER TABLE blocks DROP COLUMN collapsed;
    ALTER TABLE blocks DROP COLUMN kind;
    ALTER TABLE blocks DROP COLUMN props;
    CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
    WHEN NEW.rev IS NOT OLD.rev + 1
    BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1'); END;
    PRAGMA user_version = 7;`);
  s0.close();
  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.equal(s.get(a.id)!.collapsed, false);
  assert.equal(s.fold(a.id, true).rev, 1);
  assert.equal(s.edit(a.id, 1, text('edited')).rev, 2);
});
