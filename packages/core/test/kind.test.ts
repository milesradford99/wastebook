// Block kinds (step 16c): heading, to-do, quote, in two columns of their own
// (kind, props) beside the content. Changing them is an edit: it bumps rev
// and conflicts with a change made elsewhere from the same rev (decided when
// step 16c began).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, ConflictError, KindError, checkKind, text, plainText } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');

test('a block is text unless told otherwise; a new block can be a heading, a to-do or a quote', () => {
  const s = new Store(':memory:');
  const t = s.add(text('plain'));
  assert.deepEqual([t.kind, t.props], ['text', {}]);
  const h = s.add(text('Title'), { kind: 'heading', props: { level: 2 } });
  const d = s.add(text('buy milk'), { kind: 'todo' });
  const q = s.add(text('said someone'), { kind: 'quote' });
  for (const b of [h, d, q]) assert.deepEqual(s.get(b.id), b, 'what add returns is what is stored');
  assert.deepEqual(s.get(d.id)!.props, { done: false }, 'a to-do starts not done');
  const ops = s.changesSince(0, 10);
  assert.equal(ops[0]!.patch.kind, undefined, 'a text block is created as before step 16c');
  assert.deepEqual([ops[1]!.patch.kind, ops[1]!.patch.props], ['heading', { level: 2 }]);
});

test('the text keeps only the words: no "# " or "[ ] " in content, plain_text or search', () => {
  const s = new Store(':memory:');
  const h = s.add(text('weekly plan'), { kind: 'heading', props: { level: 1 } });
  assert.equal(plainText(s.get(h.id)!.content), 'weekly plan');
  assert.deepEqual(s.search('weekly', 10).map((b) => b.id), [h.id]);
  assert.deepEqual(s.search('#', 10), []);
});

test('ticking a to-do is an edit: one update op, rev + 1', () => {
  const s = new Store(':memory:');
  const d = s.add(text('call the bank'), { kind: 'todo' });
  const done = s.update(d.id, d.rev, { kind: 'todo', props: { done: true } }, 1_900_000_000_000);
  assert.deepEqual([done.rev, done.props, plainText(done.content)], [2, { done: true }, 'call the bank']);
  const op = s.changesSince(0, 10).at(-1)!;
  assert.deepEqual([op.kind, op.baseRev, op.patch], ['update', 1, { kind: 'todo', props: { done: true } }]);
});

test('ticked on one device, edited on another from the rev it had before: a conflict, nothing written', () => {
  const s = new Store(':memory:');
  const d = s.add(text('call the bank'), { kind: 'todo' });
  s.update(d.id, d.rev, { kind: 'todo', props: { done: true } });
  assert.throws(() => s.edit(d.id, d.rev, text('call the bank today')), ConflictError);
  assert.throws(() => s.update(d.id, d.rev, { kind: 'todo', props: { done: true } }), ConflictError, 'the other way round too');
  assert.equal(plainText(s.get(d.id)!.content), 'call the bank');
});

test('text and kind change together in one op (typing "# " then a title before a save)', () => {
  const s = new Store(':memory:');
  const b = s.add(text('notes'));
  const h = s.update(b.id, b.rev, { content: text('Notes'), kind: 'heading', props: { level: 1 } });
  assert.deepEqual([h.rev, h.kind, h.props, plainText(h.content)], [2, 'heading', { level: 1 }, 'Notes']);
  const back = s.update(h.id, h.rev, { kind: 'text' });
  assert.deepEqual([back.rev, back.kind, back.props, plainText(back.content)], [3, 'text', {}, 'Notes'], 'back to text keeps the words');
});

test('a fold still leaves rev and kind alone, and an edit leaves the fold alone', () => {
  const s = new Store(':memory:');
  const d = s.add(text('parent'), { kind: 'todo' });
  s.add(text('child'), { parent: d.id });
  s.fold(d.id, true);
  const done = s.update(d.id, d.rev, { kind: 'todo', props: { done: true } });
  assert.deepEqual([done.rev, done.collapsed], [2, true]);
});

test('kinds and props the store does not know are refused, and nothing is written', () => {
  const s = new Store(':memory:');
  const b = s.add(text('x'));
  const ops = s.changesSince(0, 100).length;
  for (const [kind, props] of [
    ['code', {}], ['heading', {}], ['heading', { level: 4 }], ['heading', { level: '1' }],
    ['todo', { done: 'yes' }], ['todo', { done: true, due: 1 }], ['quote', { level: 1 }], ['text', { done: false }],
  ] as const) {
    assert.throws(() => s.update(b.id, b.rev, { kind: kind as never, props: props as never }), KindError, `${kind} ${JSON.stringify(props)}`);
    assert.throws(() => s.add(text('y'), { kind: kind as never, props: props as never }), KindError);
  }
  assert.throws(() => s.update(b.id, b.rev, { props: { done: true } }), /props go with a kind/);
  assert.throws(() => s.update(b.id, b.rev, {}), /nothing to change/);
  assert.equal(s.changesSince(0, 100).length, ops);
  assert.deepEqual(s.get(b.id)!.rev, 1);
});

test('checkKind gives one stored form, so equal kinds are equal as JSON', () => {
  assert.deepEqual(checkKind('todo'), { kind: 'todo', props: { done: false } });
  assert.deepEqual(checkKind('todo', { done: false }), checkKind('todo', {}));
  assert.deepEqual(checkKind('quote', {}), { kind: 'quote', props: {} });
});

test('the database itself keeps the rule: a change of kind or props without a rev is refused, even beside a fold', () => {
  const s = new Store(':memory:');
  const b = s.add(text('x'), { kind: 'todo' });
  const op = (kind: string) => s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (lower(hex(randomblob(16))), ?, 1, 'block', ?, ?, 1, '{}')`).run(s.spaceId, b.id, kind).lastInsertRowid;
  assert.throws(() => s.db.prepare(`UPDATE blocks SET collapsed = 1, props = '{"done":true}', last_op_lseq = ? WHERE id = ?`).run(op('fold'), b.id), /rev/);
  assert.throws(() => s.db.prepare(`UPDATE blocks SET collapsed = 1, kind = 'quote', last_op_lseq = ? WHERE id = ?`).run(op('fold'), b.id), /rev/);
});

test('"every open to-do" is a WHERE clause on the columns', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'), { kind: 'todo' });
  const b = s.add(text('b'), { kind: 'todo' });
  s.add(text('c'));
  s.update(b.id, b.rev, { kind: 'todo', props: { done: true } });
  const open = s.db.prepare(`SELECT id FROM blocks WHERE kind = 'todo' AND json_extract(props, '$.done') = 0`).all() as { id: string }[];
  assert.deepEqual(open.map((r) => r.id), [a.id]);
});

test('a database from step 16b upgrades in place: every block becomes text, nothing else changes', () => {
  const path = tmpDb();
  const before = new Store(path);
  const b = before.add(text('old'));
  before.close();
  const db = new DatabaseSync(path);
  db.exec('BEGIN');
  db.exec(WITHOUT_STEP_19);
  db.exec('DROP TRIGGER blocks_rev_steps');
  db.exec('DROP TRIGGER block_refs_insert; DROP TRIGGER block_refs_update; DROP TABLE block_refs'); // step 17 came later
  db.exec('DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq'); // so did step 18c
  db.exec('ALTER TABLE blocks DROP COLUMN props');
  db.exec('ALTER TABLE blocks DROP COLUMN kind');
  db.exec(`CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks WHEN 0 BEGIN SELECT 1; END`);
  db.exec('PRAGMA user_version = 8');
  db.exec('COMMIT');
  db.close();
  const after = new Store(path);
  assert.deepEqual(after.get(b.id), { ...b, kind: 'text', props: {} });
  const h = after.update(b.id, b.rev, { kind: 'heading', props: { level: 3 } });
  assert.equal(h.rev, 2);
  after.close();
});

// Step 18c: an image is a block of its own kind; its words are its caption.
const FILE = `${'ab'.repeat(32)}.png`;

test('an image block keeps the name of its file and its size; its words are the caption, found by search', () => {
  const s = new Store(':memory:');
  const b = s.add(text('白板上的草图'), { kind: 'image', props: { file: FILE, w: 1600, h: 900 } });
  assert.deepEqual([s.get(b.id)!.kind, s.get(b.id)!.props], ['image', { file: FILE, w: 1600, h: 900 }]);
  assert.deepEqual(s.search('草图', 10).map((x) => x.id), [b.id]);
  const empty = s.add(text(''), { kind: 'image', props: { file: FILE, w: 1, h: 1 } });
  assert.equal(plainText(s.get(empty.id)!.content), '', 'an image may have no caption');
});

test('an image needs a file named by its hash, and a whole-pixel size; nothing else', () => {
  const ok = { file: FILE, w: 10, h: 20 };
  assert.deepEqual(checkKind('image', ok), { kind: 'image', props: ok });
  for (const props of [
    {}, { file: FILE, w: 10 }, { ...ok, done: true },
    { ...ok, file: '../../etc/passwd' }, { ...ok, file: 'ab.png' }, { ...ok, file: `${'AB'.repeat(32)}.png` }, { ...ok, file: `${'ab'.repeat(32)}.svg` }, { ...ok, file: `${'ab'.repeat(32)}.png/x` },
    { ...ok, w: 0 }, { ...ok, h: 1.5 }, { ...ok, w: 100_001 }, { ...ok, w: '10' },
  ]) assert.throws(() => checkKind('image', props), KindError, JSON.stringify(props));
});
