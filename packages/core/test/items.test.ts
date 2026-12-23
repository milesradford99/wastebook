// Step 19 (ADR 0004): the tables every AI step needs, in one migration.
// In the notes: item blocks and responses, two kinds of block the user makes
// on the panel. On the panel: its versions, each holding only the items and
// blocks it changed, with why; and surfacings.
// Step 20 writes the panel through commands; here the triggers are tried in
// plain SQL, as any program could write, so they hold whoever writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, KindError, NotFoundError, NewerDatabaseError, PANEL_ITEMS_SQL, PANEL_BLOCKS_SQL, checkKind, uuidv7, text, dayOk } from '../src/index.ts';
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

// The panel, written in plain SQL as step 20's `wb review done` will: one
// version, then only the rows for what it changed, all in one transaction.
type ItemRow = { id: string; title: string; state?: string; progress?: string; due?: string; next?: string; into?: string; why: string };
type BlockRow = { item: string; block: string; role: 'start' | 'mention' | 'result' | null; why: string };
function panel(s: Store) {
  const db = s.db;
  let now = 1_800_000_000_000;
  const newest = () => (db.prepare('SELECT max(n) AS n FROM versions').get() as { n: number | null }).n ?? 0;
  const hand = (v: { seen?: number; opening?: string; undoes?: number; items?: ItemRow[]; blocks?: BlockRow[] }) => s.transaction(() => {
    const n = newest() + 1;
    const items = v.items ?? [];
    const blocks = v.blocks ?? [];
    db.prepare(`INSERT INTO versions (id, space_id, n, based_on, seen_lseq, opening, agent, undoes, item_rows, block_rows, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'test', ?, ?, ?, ?)`)
      .run(uuidv7(++now), s.spaceId, n, n === 1 ? null : n - 1, v.seen ?? 0, v.opening ?? null, v.undoes ?? null, items.length, blocks.length, now);
    for (const i of items) {
      db.prepare(`INSERT INTO items (id, n, space_id, title, progress, due, state, next_step, merged_into, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(i.id, n, s.spaceId, i.title, i.progress ?? '', i.due ?? null, i.state ?? 'open', i.next ?? '', i.into ?? null, i.why);
    }
    for (const b of blocks) {
      db.prepare(`INSERT INTO item_blocks (item_id, block_id, n, space_id, role, why) VALUES (?, ?, ?, ?, ?, ?)`).run(b.item, b.block, n, s.spaceId, b.role, b.why);
    }
    return n;
  });
  // What a version shows, in short: each item's title, state and blocks.
  const shown = (n?: number) => s.panel(n)!.items.map((i) => `${i.title}:${i.state}:${i.progress}` +
    i.blocks.map((b) => ` ${b.role}=${b.blockId.slice(-4)}`).sort().join(''));
  return { db, hand, shown, newest };
}

test('a version holds only what it changed, each with why; what it left alone shows as the version before left it', () => {
  const { s, start } = withItem();
  const later = s.add(text('财务说周四给数'));
  const lease = s.add(text('房东问续租'));
  const p = panel(s);
  assert.equal(s.panel(), null, 'no version yet');
  const quote = uuidv7();
  const rent = uuidv7();
  p.hand({ seen: 3, opening: '有两件事', items: [
    { id: quote, title: '给老王报价', progress: '等财务给数', why: '答应周五前报价' },
    { id: rent, title: '回房东续租', progress: '下周回他', why: '房东问了' },
  ], blocks: [
    { item: quote, block: start.id, role: 'start', why: '开头那句' },
    { item: rent, block: lease.id, role: 'start', why: '开头那句' },
  ] });
  p.hand({ seen: 5, items: [{ id: quote, title: '给老王报价', progress: '财务周四给数', why: '新写了财务的话' }],
    blocks: [{ item: quote, block: later.id, role: 'mention', why: '说到报价要等的数' }] });
  const v2 = s.panel()!;
  assert.deepEqual([v2.version.n, v2.version.basedOn, v2.version.seenLseq, v2.version.opening], [2, 1, 5, null]);
  assert.deepEqual(p.shown(), [
    `给老王报价:open:财务周四给数 mention=${later.id.slice(-4)} start=${start.id.slice(-4)}`,
    `回房东续租:open:下周回他 start=${lease.id.slice(-4)}`,
  ]);
  const rentNow = v2.items.find((i) => i.id === rent)!;
  assert.deepEqual([rentNow.n, rentNow.why], [1, '房东问了'], 'left alone by version 2: as version 1 wrote it');
  // Version 1 is still there, as it was.
  assert.deepEqual(p.shown(1), [`给老王报价:open:等财务给数 start=${start.id.slice(-4)}`, `回房东续租:open:下周回他 start=${lease.id.slice(-4)}`]);
  // What version 2 changed: the rows it wrote.
  assert.equal((p.db.prepare('SELECT count(*) AS c FROM items WHERE n = 2').get() as { c: number }).c, 1);
  // Done, merged, taken off: a done item stays (the window decides how long), a gone one is left out, a taken-off block too.
  p.hand({ items: [{ id: rent, title: '回房东续租', state: 'done', why: '已经回了' }, { id: quote, title: '给老王报价', state: 'gone', into: rent, why: '并进去' }],
    blocks: [{ item: rent, block: later.id, role: 'result', why: '结果' }, { item: rent, block: lease.id, role: null, why: '其实不算' }] });
  assert.deepEqual(p.shown(), [`回房东续租:done: result=${later.id.slice(-4)}`]);
});

test('versions come one after another; rows go only into the newest, no more than it said; nothing is ever changed or deleted', () => {
  const { s, start } = withItem();
  const p = panel(s);
  const a = uuidv7();
  p.hand({ items: [{ id: a, title: '给老王报价', why: '答应了' }], blocks: [{ item: a, block: start.id, role: 'start', why: '开头' }] });
  p.hand({});
  const v = (n: number, based: number | null) => () => p.db.prepare(`INSERT INTO versions (id, space_id, n, based_on, seen_lseq, item_rows, block_rows, created_at) VALUES (?, ?, ?, ?, 0, 1, 0, 1)`)
    .run(uuidv7(), s.spaceId, n, based);
  assert.throws(v(2, 1), /right after the newest/, 'version 2 again');
  assert.throws(v(5, 4), /right after the newest/, 'skipping ahead');
  assert.throws(v(3, 1), /CHECK constraint failed/, 'built on an older one');
  const row = (n: number, id = uuidv7()) => () => p.db.prepare(`INSERT INTO items (id, n, space_id, title, state, why) VALUES (?, ?, ?, 'x', 'open', '因为')`).run(id, n, s.spaceId);
  assert.throws(row(1), /only with the newest version/, 'slipped into an old version');
  assert.throws(row(2), /as many as it says/, 'more than the newest said (0)');
  // Versions with room left, so only the rule under test can refuse.
  const w = (n: number, items: number, blocks: number) => p.db.prepare(`INSERT INTO versions (id, space_id, n, based_on, seen_lseq, item_rows, block_rows, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, 1)`)
    .run(uuidv7(), s.spaceId, n, n - 1, items, blocks);
  w(3, 2, 1);
  row(3)();
  assert.throws(() => p.db.prepare(`INSERT INTO item_blocks (item_id, block_id, n, space_id, role, why) VALUES (?, ?, 3, ?, 'start', '因为')`).run(uuidv7(), start.id, s.spaceId), /for an item there is/, 'a block for an item no version has');
  w(4, 1, 0);
  assert.throws(row(3), /only with the newest version/, 'version 3 still has room, but is no longer the newest');
  row(4)();
  assert.throws(row(4), /as many as it says/, 'one more than it said');
  assert.throws(() => p.db.prepare(`UPDATE items SET title = 'y'`).run(), /stays as it was/);
  assert.throws(() => p.db.prepare('DELETE FROM items').run(), /stays as it was/);
  assert.throws(() => p.db.prepare(`UPDATE item_blocks SET role = 'result'`).run(), /stays as it was/);
  assert.throws(() => p.db.prepare('DELETE FROM item_blocks').run(), /stays as it was/);
  assert.throws(() => p.db.prepare(`UPDATE versions SET opening = 'x'`).run(), /never changed/);
  assert.throws(() => p.db.prepare('DELETE FROM versions WHERE n = 4').run(), /never changed/);
  assert.throws(() => p.hand({ items: [{ id: uuidv7(), title: '没有理由', why: '  ' }] }), /CHECK constraint failed/, 'every change says why');
  assert.equal(p.newest(), 4, 'a refused hand-in writes nothing, not even its version');
  assert.throws(() => p.hand({ items: [{ id: uuidv7(), title: 'x', state: 'maybe', why: '因为' }] }), /CHECK constraint failed/);
  assert.throws(() => p.hand({ items: [{ id: uuidv7(), title: 'x', due: '下周五', why: '因为' }] }), /CHECK constraint failed/);
});

test('going back is one more version: it writes back what the version it takes back changed, and the panel is as before', () => {
  const { s, start } = withItem();
  const later = s.add(text('财务说周四给数'));
  const p = panel(s);
  const a = uuidv7();
  p.hand({ seen: 2, items: [{ id: a, title: '给老王报价', progress: '等财务', why: '答应了' }], blocks: [{ item: a, block: start.id, role: 'start', why: '开头' }] });
  const before = JSON.stringify(s.panel()!.items.map(({ n: _n, why: _w, blocks, ...i }) => ({ ...i, blocks: blocks.map(({ n: _bn, ...b }) => b) })));
  const b = uuidv7();
  p.hand({ seen: 4, items: [{ id: a, title: '给老王报价（乱了）', state: 'done', why: '看错了' }, { id: b, title: '多出来的一件', why: '看错了' }],
    blocks: [{ item: a, block: later.id, role: 'result', why: '看错了' }] });
  // Take back version 2: each item and block it touched goes back to how version 1 shows it (or off, if new in 2).
  const v1 = s.panel(1)!;
  const touchedItems = p.db.prepare('SELECT id FROM items WHERE n = 2').all() as { id: string }[];
  const touchedBlocks = p.db.prepare('SELECT item_id, block_id FROM item_blocks WHERE n = 2').all() as { item_id: string; block_id: string }[];
  p.hand({ seen: v1.version.seenLseq, undoes: 2,
    items: touchedItems.map(({ id }) => {
      const was = p.db.prepare(PANEL_ITEMS_SQL + ' HAVING id = ?').get(s.spaceId, 1, id) as { title: string; state: string; progress: string } | undefined;
      return was ? { id, title: was.title, state: was.state, progress: was.progress, why: '退回第 1 版' } : { id, title: '（退回）', state: 'gone', why: '退回第 1 版' };
    }),
    blocks: touchedBlocks.map(({ item_id, block_id }) => {
      const was = p.db.prepare(PANEL_BLOCKS_SQL + ' HAVING item_id = ? AND block_id = ?').get(s.spaceId, 1, item_id, block_id) as Record<string, string> | undefined;
      return { item: item_id, block: block_id, role: (was?.role ?? null) as BlockRow['role'], why: '退回第 1 版' };
    }) });
  const now = s.panel()!;
  assert.deepEqual([now.version.n, now.version.undoes, now.version.seenLseq], [3, 2, 2]);
  assert.equal(JSON.stringify(now.items.map(({ n: _n, why: _w, blocks, ...i }) => ({ ...i, blocks: blocks.map(({ n: _bn, ...bl }) => bl) }))), before);
  assert.equal(p.shown(2).length, 2, 'version 2 is still there, as it was');
});

test('surfacings: once a day per item, a day on the calendar, never rewritten', () => {
  const s = new Store(':memory:');
  const add = (day: string) => s.db.prepare(`INSERT INTO surfacings (id, space_id, item_id, day, why, at) VALUES (?, ?, ?, ?, '说好今天回他', 1)`).run(uuidv7(), s.spaceId, 'x', day);
  add('2026-12-09');
  assert.throws(() => add('2026-12-09'), /UNIQUE constraint failed/);
  assert.throws(() => add('明天'), /CHECK constraint failed/);
  assert.throws(() => s.db.prepare(`UPDATE surfacings SET why = 'x'`).run(), /append-only/);
  assert.throws(() => s.db.prepare('DELETE FROM surfacings').run(), /append-only/);
});

test('a year of daily reviews: reading the newest version stays quick, and only what changed was stored', () => {
  const s = new Store(':memory:');
  const p = panel(s);
  const blocks = Array.from({ length: 50 }, () => uuidv7());
  const items: string[] = [];
  for (let day = 0; day < 365; day++) {
    // Each review: 3 new items, 6 changed, a block or two each.
    const fresh = [uuidv7(), uuidv7(), uuidv7()];
    const changed = items.slice(-40).filter((_, i) => (i + day) % 7 === 0).slice(0, 6);
    items.push(...fresh);
    p.hand({ seen: day,
      items: [...fresh, ...changed].map((id, k) => ({ id, title: `事 ${id.slice(-4)}`, state: k > 2 && day % 3 === 0 ? 'done' : 'open', why: '因为' })),
      blocks: fresh.map((id, k) => ({ item: id, block: blocks[(day + k) % 50]!, role: 'start' as const, why: '开头' })) });
  }
  const rows = (p.db.prepare('SELECT count(*) AS c FROM items').get() as { c: number }).c;
  assert.ok(rows < 365 * 10, `${rows} rows: what changed, not 365 copies of the panel`);
  const t0 = performance.now();
  const now = s.panel()!;
  const ms = performance.now() - t0;
  assert.equal(now.items.length, items.length);
  assert.ok(ms < 200, `the newest version read in ${ms.toFixed(1)} ms`);
  console.log(`# a year: ${items.length} items, ${rows} item rows; newest version read in ${ms.toFixed(1)} ms`);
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
  assert.equal(SCHEMA_VERSION, 16); // 12 (step 19), 13 (step 23), 14 (step 39), 15 (step 44) and 16 (erasing, ADR 0008)
  assert.deepEqual(s.db.prepare('SELECT * FROM blocks ORDER BY rid').all().map((b) => ({ ...b })), blocksBefore.map((b) => ({ ...b, erased_at: null }))); // and migration 16's column, empty
  assert.deepEqual(s.db.prepare('SELECT * FROM ops ORDER BY lseq').all(), opsBefore);
  for (const t of ['versions', 'items', 'item_blocks', 'surfacings']) {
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
