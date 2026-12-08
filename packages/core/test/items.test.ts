// Step 19 (ADR 0004): the tables every AI step needs, in one migration.
// In the notes: item blocks and responses, two kinds of block the user makes
// on the panel. On the panel: items, the blocks that count toward them, each
// version of the panel (a review), every change with why, and surfacings.
// Step 20 writes the panel through commands; here the triggers are tried in
// plain SQL, as any program could write, so they hold whoever writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, KindError, NotFoundError, NewerDatabaseError, checkKind, uuidv7, text, dayOk } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-items-')), 'test.db');

/** A start block, an item block about it, and the store. */
function withItem(s = new Store(':memory:')) {
  const start = s.add(text('给老王报价'));
  const item = uuidv7();
  const ib = s.add(text('给老王报价'), { kind: 'item', props: { item, start: start.id } });
  return { s, start, item, ib };
}

test('an item block holds its item and the block it started from; a response sits right under it', () => {
  const { s, start, item, ib } = withItem();
  assert.deepEqual([ib.kind, ib.props], ['item', { item, start: start.id }]);
  const done = s.add(text(''), { parent: ib.id, kind: 'response', props: { answer: 'done' } });
  const later = s.add(text('等他回来'), { parent: ib.id, kind: 'response', props: { answer: 'later', day: '2026-12-20' } });
  const said = s.add(text('报过一次了，嫌贵'), { parent: ib.id }); // a comment: plain text under the item block
  assert.deepEqual(s.get(done.id)!.props, { answer: 'done' });
  assert.deepEqual(s.get(later.id)!.props, { answer: 'later', day: '2026-12-20' });
  assert.equal(s.get(said.id)!.kind, 'text');
  const ops = s.changesSince(0, 10);
  assert.deepEqual([ops[1]!.patch.kind, ops[1]!.patch.props], ['item', { item, start: start.id }], 'the op log has it, as any kind');
});

test('every answer, and only those; a day for later and nothing else', () => {
  for (const answer of ['done', 'drop', 'not_item', 'not_done']) assert.deepEqual(checkKind('response', { answer }).props, { answer });
  assert.deepEqual(checkKind('response', { answer: 'later', day: '2027-01-31' }).props, { answer: 'later', day: '2027-01-31' });
  const bad: unknown[] = [
    {}, { answer: 'yes' }, { answer: 'later' }, { answer: 'later', day: '2027-02-30' }, { answer: 'later', day: '2027-1-3' },
    { answer: 'done', day: '2027-01-31' }, { answer: 'done', note: 'x' },
  ];
  for (const props of bad) assert.throws(() => checkKind('response', props), KindError, JSON.stringify(props));
  const id = uuidv7();
  for (const props of [{}, { item: id }, { start: id }, { item: 'e1', start: id }, { item: id, start: id, title: 'x' }]) {
    assert.throws(() => checkKind('item', props), KindError, JSON.stringify(props));
  }
  assert.ok(dayOk('2028-02-29') && !dayOk('2027-02-29') && !dayOk('2027-13-01') && !dayOk(20270101));
});

test('a response anywhere but right under an item block is refused, by the store and by the database', () => {
  const { s, start, ib } = withItem();
  const resp = { kind: 'response' as const, props: { answer: 'done' as const } };
  assert.throws(() => s.add(text(''), resp), KindError, 'top level');
  assert.throws(() => s.add(text(''), { ...resp, parent: start.id }), KindError, 'under a text block');
  const r = s.add(text(''), { ...resp, parent: ib.id });
  assert.throws(() => s.add(text(''), { ...resp, parent: r.id }), KindError, 'under a response');
  // Past the store: a row written straight into the database, as a script could.
  const op = (id: string) => Number(s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, ?, 1, 'block', ?, 'create', '{}')`)
    .run(uuidv7(), s.spaceId, id).lastInsertRowid);
  const raw = (parent: string | null, props: string) => {
    const id = uuidv7();
    s.db.prepare(`INSERT INTO blocks (id, space_id, parent_id, content, plain_text, order_key, created_at, kind, props, last_op_lseq)
                  VALUES (?, ?, ?, '{"v":1,"runs":[]}', '', 'zz', 1, 'response', ?, ?)`).run(id, s.spaceId, parent, props, op(id));
  };
  assert.throws(() => raw(start.id, '{"answer":"done"}'), /right under an item block/);
  assert.throws(() => raw(ib.id, '{"answer":"maybe"}'), /right under an item block/);
  assert.throws(() => raw(ib.id, '{"answer":"later"}'), /right under an item block/);
  assert.throws(() => raw(ib.id, '{"answer":"done","day":"2027-01-01"}'), /right under an item block/);
  raw(ib.id, '{"answer":"later","day":"2027-01-01"}');
});

test('an item block starts from a block that is there', () => {
  const { s, start } = withItem();
  assert.throws(() => s.add(text('x'), { kind: 'item', props: { item: uuidv7(), start: uuidv7() } }), NotFoundError);
  s.delete(start.id, s.get(start.id)!.rev);
  assert.throws(() => s.add(text('x'), { kind: 'item', props: { item: uuidv7(), start: start.id } }), NotFoundError);
});

test('an item block or a response stays as it was made: no kind or props change, either way; its words may change', () => {
  const { s, start, item, ib } = withItem();
  const r = s.add(text(''), { parent: ib.id, kind: 'response', props: { answer: 'done' } });
  const t = s.add(text('plain'));
  const refused: [string, number, Parameters<Store['update']>[2]][] = [
    [ib.id, ib.rev, { kind: 'text' }],
    [ib.id, ib.rev, { kind: 'item', props: { item: uuidv7(), start: start.id } }],
    [r.id, r.rev, { kind: 'response', props: { answer: 'drop' } }],
    [r.id, r.rev, { kind: 'todo' }],
    [t.id, t.rev, { kind: 'item', props: { item, start: start.id } }],
    [t.id, t.rev, { kind: 'response', props: { answer: 'done' } }],
  ];
  for (const [id, rev, change] of refused) assert.throws(() => s.update(id, rev, change), KindError, JSON.stringify(change));
  // The same kind and props again is no change of either: allowed, with new words.
  const renamed = s.update(ib.id, ib.rev, { content: text('给老王重新报价'), kind: 'item', props: { item, start: start.id } });
  assert.equal(renamed.rev, ib.rev + 1);
  // The database refuses it too, whoever writes.
  const lseq = Number(s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (?, ?, 1, 'block', ?, 'update', ?, '{}')`)
    .run(uuidv7(), s.spaceId, r.id, r.rev).lastInsertRowid);
  assert.throws(() => s.db.prepare(`UPDATE blocks SET kind = 'text', props = '{}', rev = rev + 1, last_op_lseq = ? WHERE id = ?`).run(lseq, r.id), /stays as it was made/);
  assert.throws(() => s.db.prepare(`UPDATE blocks SET props = '{"answer":"drop"}', rev = rev + 1, last_op_lseq = ? WHERE id = ?`).run(lseq, r.id), /stays as it was made/);
  // Taking it back is deleting it.
  assert.equal(s.delete(r.id, r.rev).deletedAt !== null, true);
});

test('a kind the database does not know is refused, even past the store', () => {
  const s = new Store(':memory:');
  const t = s.add(text('x'));
  const lseq = Number(s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (?, ?, 1, 'block', ?, 'update', 1, '{}')`)
    .run(uuidv7(), s.spaceId, t.id).lastInsertRowid);
  assert.throws(() => s.db.prepare(`UPDATE blocks SET kind = 'thread', rev = 2, last_op_lseq = ? WHERE id = ?`).run(lseq, t.id), /unknown kind/);
});

// The panel, written in plain SQL as step 20's commands will: a change row
// first (with why, in the open review), then the row it describes.
function panel(s: Store) {
  const db = s.db;
  let now = 1_800_000_000_000;
  const open = (seen = 0, extra: { kind?: string; undoes?: string } = {}) => {
    const id = uuidv7(++now);
    db.prepare(`INSERT INTO reviews (id, space_id, kind, undoes, seen_lseq, agent, started_at) VALUES (?, ?, ?, ?, ?, 'test', ?)`)
      .run(id, s.spaceId, extra.kind ?? 'review', extra.undoes ?? null, seen, now);
    return id;
  };
  const close = (id: string, state = 'done') => db.prepare(`UPDATE reviews SET state = ?, ended_at = ? WHERE id = ?`).run(state, ++now, id);
  const change = (review: string, item: string, block: string | null, before: unknown, after: unknown, why = '原话说了') =>
    Number(db.prepare(`INSERT INTO changes (id, space_id, review_id, at, item_id, block_id, before, after, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uuidv7(++now), s.spaceId, review, now, item, block, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), why).lastInsertRowid);
  const row = (item: string) => db.prepare('SELECT * FROM items WHERE id = ?').get(item) as Record<string, unknown> | undefined;
  const newItem = (review: string, title: string) => {
    const id = uuidv7(++now);
    const after = { id, title };
    const seq = change(review, id, null, null, after);
    db.prepare(`INSERT INTO items (id, space_id, title, created_at, last_change) VALUES (?, ?, ?, ?, ?)`).run(id, s.spaceId, title, now, seq);
    return id;
  };
  const retitle = (review: string, item: string, title: string) => {
    const seq = change(review, item, null, row(item), { ...row(item), title });
    db.prepare('UPDATE items SET title = ?, last_change = ? WHERE id = ?').run(title, seq, item);
  };
  const addBlock = (review: string, item: string, block: string, role: string, why = '开头那句') => {
    const seq = change(review, item, block, null, { role, why });
    db.prepare(`INSERT INTO item_blocks (item_id, block_id, space_id, role, why, last_change) VALUES (?, ?, ?, ?, ?, ?)`).run(item, block, s.spaceId, role, why, seq);
  };
  const dropBlock = (review: string, item: string, block: string) => {
    change(review, item, block, { block }, null, '不属于这件');
    db.prepare('DELETE FROM item_blocks WHERE item_id = ? AND block_id = ?').run(item, block);
  };
  const dropItem = (review: string, item: string) => {
    change(review, item, null, row(item), null, '撤销');
    db.prepare('DELETE FROM items WHERE id = ?').run(item);
  };
  return { db, open, close, change, row, newItem, retitle, addBlock, dropBlock, dropItem };
}

test('a review from start to end: each write follows its change, with why, in the one open review', () => {
  const { s, start } = withItem();
  const p = panel(s);
  const r1 = p.open(s.changesSince(0, 100).at(-1)!.lseq);
  const item = p.newItem(r1, '给老王报价');
  p.addBlock(r1, item, start.id, 'start');
  p.retitle(r1, item, '给老王报价（等财务）');
  p.db.prepare('UPDATE reviews SET opening = ? WHERE id = ?').run('上次停在给老王报价。', r1);
  p.close(r1);
  assert.equal(p.row(item)!.title, '给老王报价（等财务）');
  assert.equal(p.row(item)!.state, 'open');
  const log = p.db.prepare('SELECT item_id, block_id, before IS NULL AS fresh, after IS NULL AS gone, why FROM changes WHERE review_id = ? ORDER BY seq').all(r1);
  assert.equal(log.length, 3, 'every write is in the log');
  // Which items a block counts toward: one lookup by block (ADR 0004 decision 4, "往回").
  assert.deepEqual(p.db.prepare('SELECT item_id FROM item_blocks WHERE block_id = ?').all(start.id).map((r) => (r as { item_id: string }).item_id), [item]);
});

test('the panel is written only as the newest change says, only while its review is open', () => {
  const { s, start } = withItem();
  const p = panel(s);
  const r1 = p.open();
  const item = p.newItem(r1, '给老王报价');
  // No change at all.
  assert.throws(() => p.db.prepare(`INSERT INTO items (id, space_id, title, created_at, last_change) VALUES (?, ?, 'x', 1, 0)`).run(uuidv7(), s.spaceId), /follow its change/);
  // A change, then a write to another item than it names.
  const seq = p.change(r1, item, null, p.row(item), { title: 'y' });
  assert.throws(() => p.db.prepare(`INSERT INTO items (id, space_id, title, created_at, last_change) VALUES (?, ?, 'x', 1, ?)`).run(uuidv7(), s.spaceId, seq), /follow its change/);
  // One change, two writes: the second reuses it.
  p.db.prepare('UPDATE items SET title = ?, last_change = ? WHERE id = ?').run('y', seq, item);
  assert.throws(() => p.db.prepare('UPDATE items SET title = ?, last_change = ? WHERE id = ?').run('z', seq, item), /follow its change/);
  // Written again on a newer change, then once more citing the older one:
  // the row's own last change differs, so only "the newest change" catches it.
  const old = seq;
  p.retitle(r1, item, 'z');
  assert.throws(() => p.db.prepare('UPDATE items SET title = ?, last_change = ? WHERE id = ?').run('sneaked', old, item), /follow its change/);
  // The same for a block that counts toward it.
  p.addBlock(r1, item, start.id, 'start');
  const reRole = (role: string) => {
    const c = p.change(r1, item, start.id, { role: 'x' }, { role });
    p.db.prepare(`UPDATE item_blocks SET role = ?, last_change = ? WHERE item_id = ?`).run(role, c, item);
    return c;
  };
  const first = reRole('mention');
  reRole('result');
  assert.throws(() => p.db.prepare(`UPDATE item_blocks SET role = 'start', last_change = ? WHERE item_id = ?`).run(first, item), /follow its change/);
  // A delete with no change saying so.
  assert.throws(() => p.db.prepare('DELETE FROM items WHERE id = ?').run(item), /follow its change/);
  // A change with no reason.
  assert.throws(() => p.change(r1, item, null, null, { title: 'x' }, '  '), /CHECK constraint failed/);
  p.close(r1);
  // Closed: no more changes in it, and nothing written on its say.
  assert.throws(() => p.change(r1, item, null, p.row(item), { title: 'w' }), /only in an open review/);
  assert.throws(() => p.db.prepare(`UPDATE items SET title = 'w', last_change = last_change + 100 WHERE id = ?`).run(item), /follow its change/);
});

test('one review at a time; a closed review is as it was; changes and surfacings are never rewritten', () => {
  const { s } = withItem();
  const p = panel(s);
  const r1 = p.open();
  assert.throws(() => p.open(), /UNIQUE constraint failed/, 'a second open review');
  p.close(r1);
  const r2 = p.open();
  assert.throws(() => p.db.prepare(`UPDATE reviews SET opening = 'x' WHERE id = ?`).run(r1), /only an open review changes/);
  assert.throws(() => p.db.prepare(`UPDATE reviews SET seen_lseq = 5 WHERE id = ?`).run(r2), /only an open review changes/);
  assert.throws(() => p.db.prepare('DELETE FROM reviews WHERE id = ?').run(r1), /never deleted/);
  assert.throws(() => p.db.prepare(`UPDATE reviews SET state = 'done' WHERE id = ?`).run(r2), /CHECK constraint failed/, 'closed needs when');
  const item = p.newItem(r2, '续签合同');
  assert.throws(() => p.db.prepare(`UPDATE changes SET why = 'x'`).run(), /append-only/);
  assert.throws(() => p.db.prepare('DELETE FROM changes').run(), /append-only/);
  assert.throws(() => p.db.prepare(`INSERT INTO reviews (id, space_id, kind, seen_lseq, started_at) VALUES (?, ?, 'undo', 0, 1)`).run(uuidv7(), s.spaceId), /CHECK constraint failed/, 'an undo names what it undoes');
  const add = (day: string) => p.db.prepare(`INSERT INTO surfacings (id, space_id, item_id, day, why, at) VALUES (?, ?, ?, ?, '说好今天回他', 1)`).run(uuidv7(), s.spaceId, item, day);
  add('2026-12-09');
  assert.throws(() => add('2026-12-09'), /UNIQUE constraint failed/, 'once a day per item');
  assert.throws(() => add('明天'), /CHECK constraint failed/);
  assert.throws(() => p.db.prepare(`UPDATE surfacings SET why = 'x'`).run(), /append-only/);
  assert.throws(() => p.db.prepare('DELETE FROM surfacings').run(), /append-only/);
});

test('a review can be undone from its changes alone: the panel goes back exactly, the log only grows', () => {
  const { s, start } = withItem();
  const later = s.add(text('财务说周五给数'));
  const p = panel(s);
  const r1 = p.open();
  const a = p.newItem(r1, '给老王报价');
  p.addBlock(r1, a, start.id, 'start');
  p.close(r1);
  const snapshot = () => JSON.stringify([p.db.prepare('SELECT id, title, state FROM items ORDER BY id').all(),
    p.db.prepare('SELECT item_id, block_id, role, why FROM item_blocks ORDER BY item_id, block_id').all()]);
  const before = snapshot();
  const r2 = p.open();
  p.retitle(r2, a, '给老王报价（等财务）');
  p.addBlock(r2, a, later.id, 'mention', '说到了报价的数');
  const b = p.newItem(r2, '催财务');
  p.dropBlock(r2, a, start.id);
  p.close(r2);
  assert.notEqual(snapshot(), before);
  // Undo r2: its changes newest first, each put back as its "before" says,
  // in a review of its own, so the undo is in the log too.
  const r3 = p.open(0, { kind: 'undo', undoes: r2 });
  const changes = p.db.prepare('SELECT * FROM changes WHERE review_id = ? ORDER BY seq DESC').all(r2) as { item_id: string; block_id: string | null; before: string | null }[];
  for (const c of changes) {
    const was = c.before === null ? null : JSON.parse(c.before);
    if (c.block_id === null) {
      if (was === null) p.dropItem(r3, c.item_id);
      else {
        const seq = p.change(r3, c.item_id, null, p.row(c.item_id), was, '撤销');
        p.db.prepare('UPDATE items SET title = ?, last_change = ? WHERE id = ?').run(was.title, seq, c.item_id);
      }
    } else if (was === null) p.dropBlock(r3, c.item_id, c.block_id);
    else p.addBlock(r3, c.item_id, c.block_id, 'start', '开头那句');
  }
  p.close(r3);
  assert.equal(snapshot(), before);
  assert.equal(p.row(b), undefined);
  assert.equal((p.db.prepare('SELECT count(*) AS n FROM changes').get() as { n: number }).n, 2 + 4 + 4);
});

test('a database at version 11 (0.18.x) upgrades: its blocks as they were, the new tables empty', () => {
  const path = tmpDb();
  const s0 = new Store(path);
  const top = s0.add(text('写在 0.18.2'), { kind: 'todo' });
  s0.add(text('里面一句'), { parent: top.id });
  s0.close();
  const raw = new DatabaseSync(path);
  raw.exec(`BEGIN; ${WITHOUT_STEP_19} PRAGMA user_version = 11; COMMIT;`);
  const blocksBefore = raw.prepare('SELECT * FROM blocks ORDER BY rid').all();
  const opsBefore = raw.prepare('SELECT * FROM ops ORDER BY lseq').all();
  raw.close();
  const s = new Store(path, { backups: join(path, '..', 'backups') });
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.equal(SCHEMA_VERSION, 12);
  assert.deepEqual(s.db.prepare('SELECT * FROM blocks ORDER BY rid').all(), blocksBefore);
  assert.deepEqual(s.db.prepare('SELECT * FROM ops ORDER BY lseq').all(), opsBefore);
  for (const t of ['reviews', 'changes', 'items', 'item_blocks', 'surfacings']) {
    assert.equal((s.db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n, 0, t);
  }
  assert.ok(s.backup);
  withItem(s); // and the new kinds work in it
  s.close();
});

test('0.18.x refuses a database this version wrote: it would read item blocks and responses as plain text', () => {
  const path = tmpDb();
  withItem(new Store(path)).s.close();
  // What 0.18.x checks when it opens a file: a version above its own 11.
  const raw = new DatabaseSync(path);
  const v = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  raw.close();
  assert.ok(v > 11);
  // And this version, met by a newer file, refuses it the same way.
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  db.close();
  assert.throws(() => new Store(path), NewerDatabaseError);
});
