import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  Store, SCHEMA_VERSION, ConflictError, CycleError, NotFoundError, text, plainText, uuidv7, appendKey, type Block,
} from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
const t = (b: Block) => plainText(b.content);

// The page as an outline: "a", "  a1", "  a2", "b" ... built from tail + children.
function outline(s: Store): string[] {
  const out: string[] = [];
  const walk = (blocks: Block[], depth: number) => {
    const kids = s.children(blocks.map((b) => b.id));
    for (const b of blocks) {
      out.push('  '.repeat(depth) + t(b));
      walk(kids.get(b.id) ?? [], depth + 1);
    }
  };
  walk(s.tail(100), 0);
  return out;
}

test('a block can be written under another; the page shows it nested, in order', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  s.add(text('b'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.add(text('a2'), { parent: a.id });
  s.add(text('a1.x'), { parent: a1.id });
  assert.equal(a1.parentId, a.id);
  assert.equal(a.parentId, null);
  assert.deepEqual(outline(s), ['a', '  a1', '    a1.x', '  a2', 'b']);
  assert.deepEqual(s.tail(100).map(t), ['a', 'b'], 'tail is the top level only; children come with their parent');
});

test('writing after a child puts the new block next to it, under the same parent', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.add(text('a3'), { parent: a.id });
  s.add(text('a2'), { after: a1.id });
  s.add(text('b'));
  assert.deepEqual(outline(s), ['a', '  a1', '  a2', '  a3', 'b']);
});

test('moving a block under another takes its whole subtree, as one logged move', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  s.add(text('b1'), { parent: b.id });
  const m = s.move(b.id, 1, { parent: a.id });
  assert.equal(m.rev, 2);
  assert.equal(m.parentId, a.id);
  assert.deepEqual(outline(s), ['a', '  b', '    b1']);
  const op = s.changesSince(0, 10).at(-1)!;
  assert.equal(op.kind, 'move');
  assert.equal(op.baseRev, 1);
  assert.deepEqual(Object.keys(op.patch).sort(), ['order_key', 'parent_id']);
  assert.equal(op.patch.parent_id, a.id);
});

test('move back out: right after a block (outdent), or to the bottom of the top level', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  const a2 = s.add(text('a2'), { parent: a.id });
  s.add(text('b'));
  s.move(a1.id, 1, { after: a.id });
  assert.deepEqual(outline(s), ['a', '  a2', 'a1', 'b']);
  s.move(a2.id, 1, { parent: null });
  assert.deepEqual(outline(s), ['a', 'a1', 'b', 'a2']);
});

test('a block cannot be moved under itself or anything inside it, and nothing is written', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  const a1x = s.add(text('a1.x'), { parent: a1.id });
  const before = s.changesSince(0, 100).length;
  assert.throws(() => s.move(a.id, 1, { parent: a.id }), CycleError);
  assert.throws(() => s.move(a.id, 1, { parent: a1x.id }), CycleError);
  assert.throws(() => s.move(a.id, 1, { after: a1.id }), CycleError, 'after a1 means under a, which is itself');
  assert.equal(s.changesSince(0, 100).length, before);
  assert.equal(s.get(a.id)!.rev, 1);
  assert.deepEqual(outline(s), ['a', '  a1', '    a1.x']);
});

test('the database itself refuses a cycle, even with raw SQL that logged an op', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, ?, 1, 'block', ?, 'move', '{}')`)
    .run(uuidv7(), s.spaceId, a.id);
  const lseq = (s.db.prepare('SELECT max(lseq) AS n FROM ops').get() as { n: number }).n;
  assert.throws(
    () => s.db.prepare('UPDATE blocks SET parent_id = ?, rev = rev + 1, last_op_lseq = ? WHERE id = ?').run(a1.id, lseq, a.id),
    /cycle/,
  );
});

test('move checks the rev like any other change', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  s.edit(b.id, 1, text('b2'));
  assert.throws(() => s.move(b.id, 1, { parent: a.id }), ConflictError);
  assert.equal(s.get(b.id)!.parentId, null);
});

test('deleting a parent hides its children with it; restoring brings them all back', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.add(text('b'));
  s.delete(a.id, 1);
  assert.deepEqual(outline(s), ['b']);
  assert.deepEqual(s.trash(10).map(t), ['a'], 'only the block you deleted is in the trash');
  // Inside a deleted block is out of sight, so nothing can change there.
  assert.throws(() => s.edit(a1.id, 1, text('hidden edit')), NotFoundError);
  assert.throws(() => s.move(a1.id, 1, { parent: null }), NotFoundError);
  assert.throws(() => s.add(text('x'), { parent: a1.id }), NotFoundError);
  assert.throws(() => s.add(text('x'), { parent: a.id }), NotFoundError);
  s.restore(a.id, 2);
  assert.deepEqual(outline(s), ['a', '  a1', 'b']);
});

test('a block deleted on its own cannot be restored while its parent is still deleted', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.delete(a1.id, 1);
  s.delete(a.id, 1);
  assert.throws(() => s.restore(a1.id, 2), NotFoundError);
  s.restore(a.id, 2);
  s.restore(a1.id, 2);
  assert.deepEqual(outline(s), ['a', '  a1']);
});

test('moving under a block lands below its deleted last child, so restoring that child keeps the order', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  s.add(text('a1'), { parent: a.id });
  const a2 = s.add(text('a2'), { parent: a.id });
  const b = s.add(text('b'));
  s.delete(a2.id, 1);
  s.move(b.id, 1, { parent: a.id });
  s.restore(a2.id, 2);
  assert.deepEqual(outline(s), ['a', '  a1', '  a2', '  b']);
});

test('a database made by step 7 is upgraded: everything starts at the top level', () => {
  const path = tmpDb();
  // The tables step 7 left behind (migrations 1-5), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE ops (lseq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      space_id TEXT NOT NULL REFERENCES spaces(id), at INTEGER NOT NULL, entity TEXT NOT NULL,
      entity_id TEXT NOT NULL, kind TEXT NOT NULL, patch TEXT NOT NULL, base_rev INTEGER);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, order_key TEXT NOT NULL, created_at INTEGER NOT NULL,
      last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq), rev INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER);
    CREATE INDEX blocks_space_order ON blocks(space_id, order_key);
    CREATE INDEX blocks_live_order ON blocks(space_id, order_key, id) WHERE deleted_at IS NULL;
    PRAGMA user_version = 5;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const ids: string[] = [];
  let key: string | null = null;
  for (const [i, word] of ['old-a', 'old-b'].entries()) {
    const at = 1_800_000_000_000 + i;
    const id = uuidv7(at);
    key = appendKey(key, at);
    old.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, 'space-1', ?, 'block', ?, 'create', '{}')`)
      .run(uuidv7(at), at, id);
    old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?, ?, ?, 1, NULL)').run(id, 'space-1', JSON.stringify(text(word)), key, at, i + 1);
    ids.push(id);
  }
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.deepEqual(outline(s), ['old-a', 'old-b']);
  assert.equal(s.get(ids[1]!)!.parentId, null);
  s.move(ids[1]!, 1, { parent: ids[0]! });
  assert.deepEqual(outline(s), ['old-a', '  old-b']);
});

test('outline lays blocks out as the page shows them: each followed by everything under it, with its depth', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.add(text('a1.x'), { parent: a1.id });
  s.add(text('a2'), { parent: a.id });
  const b = s.add(text('b'));
  const gone = s.add(text('b1'), { parent: b.id });
  s.delete(gone.id, 1);
  assert.deepEqual(
    s.outline(s.tail(10)).map((r) => `${r.depth}:${t(r.block)}`),
    ['0:a', '1:a1', '2:a1.x', '1:a2', '0:b'],
  );
  assert.deepEqual(s.outline([]), []);
});
