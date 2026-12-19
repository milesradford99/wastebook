// A day's plan (step 44, ADR 0007): what is stored, before anything writes it.
// The AI's side is two tables, `plans` (one row per version of a day's plan)
// and `plan_slots` (every slot of that version), append-only like the panel.
// The user's side is one kind of block, `plan_slot`: pressed out of the
// timeline (step 48), at the top level, its words and props fixed; what the
// user writes under it is ordinary blocks. A habit done on the timeline is a
// habit log `by: 'plan'`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, KindError, uuidv7, checkKind, text, plainText, toAccount, markHabit, habitRates, FIXED_KINDS } from '../src/index.ts';
import { WITHOUT_STEP_44 } from './older.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
// 2026-12-19 15:30 in Shanghai (UTC+8).
const T = Date.UTC(2026, 11, 19, 7, 30);
const H = 3_600_000;
const store = () => {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai', T - H);
  return s;
};
const PLAN = uuidv7(T);
const SLOT = uuidv7(T + 1);
const slotProps = { day: '2026-12-19', slot: SLOT, plan: PLAN, time: '15:40–17:10' };
const dayProps = { day: '2026-12-19', plan: PLAN };

test('a slot block names its day, its slot, the version it was written against, and the slot\'s time; a day block the day and the version', () => {
  assert.deepEqual(checkKind('plan_slot', { time: '15:40–17:10', plan: PLAN, slot: SLOT, day: '2026-12-19' }), { kind: 'plan_slot', props: slotProps }, 'one stored form');
  assert.deepEqual(checkKind('plan_slot', dayProps), { kind: 'plan_slot', props: dayProps });
  assert.deepEqual(checkKind('plan_slot', { ...slotProps, time: '23:30–' }).props.time, '23:30–', 'an end left open: "later"');
  assert.deepEqual(checkKind('plan_slot', { ...slotProps, time: '23:30–00:30' }).props.time, '23:30–00:30', 'past midnight');
  for (const props of [
    {}, { day: '2026-12-19' }, { plan: PLAN }, { ...dayProps, day: '2026-12-32' }, { ...dayProps, plan: 'p1' },
    { ...dayProps, time: '15:40–17:10' }, { ...dayProps, slot: SLOT }, { ...slotProps, slot: 's1' },
    { ...slotProps, time: '15:40-17:10' }, { ...slotProps, time: '24:00–' }, { ...slotProps, time: '9:40–10:00' }, { ...slotProps, time: '15:40–17:60' },
    { ...slotProps, time: '–17:10' }, { ...slotProps, title: '整理简历' }, { ...slotProps, done: true },
  ]) assert.throws(() => checkKind('plan_slot', props), KindError, JSON.stringify(props));
  assert.ok(FIXED_KINDS.includes('plan_slot'));
});

test('a slot block sits at the top level; its words, kind and props stay as made; it can be deleted whole, moved along the top, and written under', () => {
  const s = store();
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  assert.deepEqual([b.kind, b.props, b.parentId], ['plan_slot', slotProps, null]);
  const said = s.add(text('没做，被 PR 挤掉了'), { parent: b.id, now: T + 1 });
  assert.equal(s.edit(said.id, said.rev, text('没做，被 PR 挤掉了。以后简历放上午'), T + 2).rev, 2, 'what is under it is ordinary words');
  assert.throws(() => s.edit(b.id, b.rev, text('整理简历和作品集'), T), KindError, 'its words are a copy of the slot\'s title');
  assert.throws(() => s.update(b.id, b.rev, { kind: 'text' }, T), KindError);
  assert.throws(() => s.update(b.id, b.rev, { kind: 'plan_slot', props: { ...slotProps, time: '16:00–17:10' } }, T), KindError);
  const other = s.add(text('普通的一句'), { now: T });
  assert.throws(() => s.update(other.id, other.rev, { kind: 'plan_slot', props: slotProps }, T), KindError, 'no block becomes one');
  assert.throws(() => s.add(text('整理简历'), { parent: other.id, kind: 'plan_slot', props: slotProps, now: T }), KindError, 'made at the top level');
  assert.throws(() => s.move(b.id, b.rev, { parent: other.id }, T), KindError, 'and stays there');
  const moved = s.move(b.id, b.rev, { before: other.id }, T);
  assert.equal(moved.parentId, null, 'along the top it moves');
  assert.equal(s.delete(moved.id, moved.rev, T).deletedAt, T);
});

test('the database keeps the slot block\'s rules too, whoever writes', () => {
  const s = store();
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  const day = s.add(text('12 月 19 日这一天'), { kind: 'plan_slot', props: dayProps, now: T });
  // Around Store: only the triggers stand. Each is tried in a savepoint (ops must come first, so write an op row too).
  const raw = (sql: string, ...args: (string | number | null)[]) => {
    s.db.exec('SAVEPOINT t');
    try {
      const lseq = Number((s.db.prepare(`INSERT INTO ops (id, space_id, entity, entity_id, kind, base_rev, patch, at)
        VALUES (?, ?, 'block', ?, 'update', 1, '{}', ?)`).run(uuidv7(T), s.spaceId, b.id, T)).lastInsertRowid);
      s.db.prepare(sql.replace('$LSEQ', String(lseq))).run(...args);
    } finally { s.db.exec('ROLLBACK TO t; RELEASE t'); }
  };
  assert.throws(() => raw(`UPDATE blocks SET content = ?, plain_text = '改了', rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, JSON.stringify(text('改了')), b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET props = ?, rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, JSON.stringify({ ...slotProps, time: '16:00–17:10' }), b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET parent_id = ?, rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, day.id, b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET kind = 'text', props = '{}', rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, b.id), /plan slot/);
  const insert = (props: object, parent: string | null = null) => {
    const id = uuidv7(T);
    s.db.exec('SAVEPOINT t');
    try {
      const lseq = Number((s.db.prepare(`INSERT INTO ops (id, space_id, entity, entity_id, kind, base_rev, patch, at)
        VALUES (?, ?, 'block', ?, 'create', NULL, '{}', ?)`).run(uuidv7(T), s.spaceId, id, T)).lastInsertRowid);
      s.db.prepare(`INSERT INTO blocks (id, space_id, parent_id, content, plain_text, order_key, created_at, kind, props, last_op_lseq)
        VALUES (?, ?, ?, ?, '', 'zz', ?, 'plan_slot', ?, ?)`).run(id, s.spaceId, parent, JSON.stringify(text('')), T, JSON.stringify(props), lseq);
    } finally { s.db.exec('ROLLBACK TO t; RELEASE t'); }
  };
  assert.doesNotThrow(() => insert(slotProps), 'the shape the store writes goes in');
  assert.doesNotThrow(() => insert(dayProps));
  for (const [props, parent] of [
    [slotProps, day.id], [{ day: '2026-12-19' }, null], [{ ...dayProps, day: '12-19' }, null], [{ ...dayProps, slot: SLOT }, null],
    [{ ...dayProps, time: '15:40–17:10' }, null], [{ ...slotProps, time: '15:40 to 17:10' }, null], [{ ...slotProps, extra: 1 }, null],
    [{ ...slotProps, plan: 7 }, null],
  ] as [object, string | null][]) assert.throws(() => insert(props, parent), /plan slot/, JSON.stringify(props));
});

test('a review accounts for what the user wrote under a slot block, never for the block itself', () => {
  const s = store();
  const from = Number((s.db.prepare('SELECT max(lseq) AS l FROM ops').get() as { l: number }).l);
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  const said = s.add(text('做完了，比计划晚半小时'), { parent: b.id, now: T + 1 });
  const to = Number((s.db.prepare('SELECT max(lseq) AS l FROM ops').get() as { l: number }).l);
  assert.deepEqual(toAccount(s, from, to), [said.id], 'its words often say how an item went');
});

test('a habit done on the timeline is a log by plan; only the user\'s own hand counts as self', () => {
  const s = store();
  const h = s.add(text('提肛 30 次'), { kind: 'habit', props: { times: 3 }, now: T - H });
  const log = markHabit(s, h.id, { by: 'plan', amount: 10, now: T });
  assert.deepEqual(log.props, { habit: h.id, day: '2026-12-19', by: 'plan', amount: 10 });
  markHabit(s, h.id, { by: 'self', now: T + 1 });
  const { all } = habitRates(s, T - H, T + H);
  assert.deepEqual([all.done, all.bySelf], [2, 1]);
  assert.throws(() => checkKind('habit_log', { habit: h.id, day: '2026-12-19', by: 'timeline' }), KindError);
});

test('a version of a day\'s plan comes right after that day\'s newest, is never changed, and takes exactly the slots it says, into itself only', () => {
  const s = store();
  const plan = (day: string, n: number, slots: number, from = '15:30') => {
    const id = uuidv7(T);
    s.db.prepare(`INSERT INTO plans (id, space_id, day, n, based_on, seen, from_time, agent, note, slots, made_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, 'claude-code', '今天不排健身：昨天练过', ?, ?)`).run(id, s.spaceId, day, n, n === 1 ? null : n - 1, from, slots, T);
    return id;
  };
  const slot = (p: string, code: string, row: Partial<Record<string, string | number | null>> = {}) => {
    const r = { start_time: '15:40', end_time: '17:10', title: '整理简历', item: null, main: 0, why: '面板上要周五前交', habits: '[]', ...row };
    s.db.prepare(`INSERT INTO plan_slots (plan, slot, start_time, end_time, title, item, main, why, habits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(p, code, r.start_time, r.end_time, r.title, r.item, r.main, r.why, r.habits);
  };
  const p1 = plan('2026-12-19', 1, 2);
  slot(p1, SLOT, { main: 1, habits: JSON.stringify([{ habit: uuidv7(T), at: '16:25', amount: 10 }]) });
  assert.throws(() => slot(p1, uuidv7(T + 2), { main: 1 }), /one main/, 'one slot at most is the most important');
  slot(p1, uuidv7(T + 3), { start_time: '23:30', end_time: null, title: '睡前读书', why: '你说过睡前不看屏幕' });
  assert.throws(() => slot(p1, uuidv7(T + 4)), /plan_slots/, 'no more than it said');
  assert.throws(() => plan('2026-12-19', 3, 0), /plans/, 'not skipping one');
  assert.throws(() => plan('2026-12-19', 1, 0), /plans|UNIQUE/, 'not again');
  plan('2026-12-20', 1, 0); // another day starts at 1
  const p2 = plan('2026-12-19', 2, 1, '17:00');
  assert.throws(() => slot(p1, uuidv7(T + 5)), /plan_slots/, 'an older version takes no more');
  const old = plan('2026-12-21', 1, 2); // room left for one more slot
  slot(old, uuidv7(T + 6));
  plan('2026-12-21', 2, 0);
  assert.throws(() => slot(old, uuidv7(T + 7)), /plan_slots/, 'not even with room left: a version is written whole, before the next');
  slot(p2, SLOT, { title: '整理简历（接着）' });
  const p3 = plan('2026-12-19', 3, 10);
  for (const [what, row] of [
    ['a start out of the day', { start_time: '24:00' }], ['an end that is no time', { end_time: '7pm' }], ['an empty title', { title: ' ' }],
    ['a title of two lines', { title: '整理\n简历' }], ['no why', { why: '' }], ['habits not a list', { habits: '{}' }], ['main neither 0 nor 1', { main: 2 }],
  ] as [string, object][]) assert.throws(() => slot(p3, uuidv7(T + 9), row), /CHECK/, what);
  assert.throws(() => plan('2026-12-19', 4, 0, '7:00'), /CHECK/, 'from is HH:MM');
  for (const sql of ['UPDATE plans SET note = \'\'', 'DELETE FROM plans', 'UPDATE plan_slots SET title = \'x\'', 'DELETE FROM plan_slots']) {
    assert.throws(() => s.db.exec(sql), /never changed|stays as it was/, sql);
  }
});

test('upgrading a database 0.18.9 left (data version 14) keeps every block and adds the plans', () => {
  const path = tmpDb();
  const s0 = new Store(path);
  s0.add(text('旧版本写的'), { now: T });
  s0.close();
  const raw = new DatabaseSync(path);
  raw.exec(`BEGIN; ${WITHOUT_STEP_44} PRAGMA user_version = 14; COMMIT;`);
  assert.throws(() => raw.exec(`INSERT INTO plans (id) VALUES ('x')`), /no such table/);
  raw.close();
  const backups = join(path, '..', 'backups');
  const s = new Store(path, { backups });
  assert.equal(SCHEMA_VERSION, 15);
  assert.deepEqual(s.tail(5).map((b) => plainText(b.content)), ['旧版本写的']);
  assert.equal(s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T }).kind, 'plan_slot');
  s.close();
});
