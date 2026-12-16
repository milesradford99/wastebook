// Micro-habits (step 39, ADR 0006): a habit is a block the user wrote, and
// each time it is done is a block too (a habit log), at the top level, made
// only through `markHabit` and never changed after. What the app did to
// remind the user is its own table (`habit_nudges`), append-only, local.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  Store, SCHEMA_VERSION, KindError, uuidv7, NotFoundError, checkKind, text, plainText, toAccount, lastLseq,
  markHabit, habitsOn, habitDays, nudge, answerNudge, lastNudges, openNudge, habitRates, HABIT_LOGS_SQL, HabitError,
} from '../src/index.ts';
import { WITHOUT_STEP_39 } from './older.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
// 2026-12-14 10:00 in Shanghai (UTC+8), and an hour apart after it.
const T = Date.UTC(2026, 11, 14, 2, 0);
const H = 3_600_000;
const store = () => {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai', T - H);
  return s;
};
const habit = (s: Store, words = '倒完水，提肛 30 次', props: object = { times: 3 }) =>
  s.add(text(words), { kind: 'habit', props, now: T - H });

test('a habit says how many times a day, and may say for how long, how much and that it is paused; nothing else', () => {
  assert.deepEqual(checkKind('habit', { times: 3 }), { kind: 'habit', props: { times: 3 } });
  assert.deepEqual(checkKind('habit', { paused: true, amount: 30, seconds: 90, times: 3 }),
    { kind: 'habit', props: { times: 3, seconds: 90, amount: 30, paused: true } }, 'one stored form, whatever order it came in');
  for (const props of [{}, { times: 0 }, { times: 21 }, { times: 2.5 }, { times: '3' }, { times: 3, seconds: 9 }, { times: 3, seconds: 3601 },
    { times: 3, amount: 0 }, { times: 3, amount: 10_000 }, { times: 3, paused: false }, { times: 3, after: '倒完水' }]) {
    assert.throws(() => checkKind('habit', props), KindError, JSON.stringify(props));
  }
});

test('a habit is an ordinary kind: a block becomes one and back, each change an edit, its words its own', () => {
  const s = store();
  const b = s.add(text('提肛 30 次'), { now: T - H });
  const h = s.update(b.id, b.rev, { kind: 'habit', props: { times: 3 } }, T);
  assert.deepEqual([h.kind, h.props, h.rev], ['habit', { times: 3 }, 2]);
  const paused = s.update(h.id, h.rev, { kind: 'habit', props: { times: 3, paused: true } }, T);
  assert.equal(paused.rev, 3);
  const worded = s.edit(paused.id, paused.rev, text('倒完水，提肛 30 次'), T);
  assert.deepEqual([worded.kind, worded.props], ['habit', { times: 3, paused: true }], 'changing the words keeps it a habit');
  assert.equal(s.update(worded.id, worded.rev, { kind: 'text' }, T).kind, 'text');
  assert.deepEqual(s.search('提肛', 10).map((x) => x.id), [b.id], 'its words are searched like any block\'s');
});

test('marking a habit writes a log at the bottom, at the top level: which habit, the day in the notes\' zone, who started it, how much', () => {
  const s = store();
  const h = habit(s);
  const parent = s.add(text('一件事'), { now: T - H });
  s.add(text('它下面的一句'), { parent: parent.id, now: T - H });
  const log = markHabit(s, h.id, { by: 'reminder', amount: 25, words: '少做了几个', now: T });
  assert.deepEqual([log.kind, log.props, log.parentId], ['habit_log', { habit: h.id, day: '2026-12-14', by: 'reminder', amount: 25 }, null]);
  assert.equal(plainText(log.content), '少做了几个');
  assert.equal(s.tail(1)[0]!.id, log.id, 'the last block of the page');
  const late = markHabit(s, h.id, { by: 'self', now: Date.UTC(2026, 11, 14, 16, 30) }); // 00:30 the next day in Shanghai
  assert.deepEqual(late.props, { habit: h.id, day: '2026-12-15', by: 'self' }, 'no amount, no key; the day is Shanghai\'s, not UTC\'s');
  assert.equal(plainText(late.content), '');
});

test('only a habit that is there can be marked', () => {
  const s = store();
  const t = s.add(text('不是微习惯'), { now: T - H });
  assert.throws(() => markHabit(s, t.id, { by: 'self', now: T }), HabitError);
  assert.throws(() => markHabit(s, '01900000-0000-7000-8000-000000000000', { by: 'self', now: T }), NotFoundError);
  const h = habit(s);
  s.delete(h.id, h.rev, T);
  assert.throws(() => markHabit(s, h.id, { by: 'self', now: T }), NotFoundError);
  const parent = s.add(text('上面那块'), { now: T });
  const under = s.add(text('深蹲 15 个'), { parent: parent.id, kind: 'habit', props: { times: 2 }, now: T });
  s.delete(parent.id, parent.rev, T);
  assert.throws(() => markHabit(s, under.id, { by: 'self', now: T }), NotFoundError, 'not under a deleted block either');
  for (const amount of [0, 10_000, 2.5]) assert.throws(() => markHabit(s, habit(s).id, { by: 'self', amount, now: T }), KindError, String(amount));
});

test('a habit log stays as it was made, at the top level: its words may change; it may be deleted and restored', () => {
  const s = store();
  const h = habit(s);
  const other = s.add(text('别的'), { now: T });
  const log = markHabit(s, h.id, { by: 'self', now: T });
  assert.throws(() => s.update(log.id, log.rev, { kind: 'text' }, T), KindError);
  assert.throws(() => s.update(log.id, log.rev, { kind: 'habit_log', props: { ...log.props, amount: 5 } }, T), KindError);
  assert.throws(() => s.update(other.id, other.rev, { kind: 'habit_log', props: log.props }, T), KindError, 'nothing becomes one');
  assert.throws(() => s.move(log.id, log.rev, { parent: other.id }, T), KindError);
  assert.throws(() => s.add(text('x'), { parent: other.id, kind: 'habit_log', props: log.props, now: T }), KindError, 'not made under a block either');
  const moved = s.move(log.id, log.rev, { before: other.id }, T);
  assert.equal(moved.parentId, null, 'moving it along the top level is fine');
  const worded = s.edit(log.id, moved.rev, text('其实做了 40 个'), T);
  assert.deepEqual(worded.props, log.props);
  const gone = s.delete(log.id, worded.rev, T);
  assert.equal(s.restore(log.id, gone.rev, T).deletedAt, null);
});

test('the database holds the rules too: a log written around Store is refused', () => {
  const s = store();
  const h = habit(s);
  const t = s.add(text('一块'), { now: T });
  const op = (id: string, kind = 'create', base: number | null = null) => Number(s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (?, ?, 1, 'block', ?, ?, ?, '{}')`)
    .run(uuidv7(), s.spaceId, id, kind, base).lastInsertRowid);
  const raw = (parent: string | null, props: object) => {
    const id = uuidv7();
    s.db.prepare(`INSERT INTO blocks (id, space_id, parent_id, content, plain_text, order_key, created_at, kind, props, last_op_lseq)
      VALUES (?, ?, ?, '{"v":1,"runs":[]}', '', 'zz', 1, 'habit_log', ?, ?)`).run(id, s.spaceId, parent, JSON.stringify(props), op(id));
  };
  const ok = { habit: h.id, day: '2026-12-14', by: 'self' };
  for (const [parent, props] of [[t.id, ok], [null, { ...ok, habit: t.id }], [null, { ...ok, day: '14/12' }], [null, { ...ok, by: 'app' }],
    [null, { ...ok, amount: 0 }], [null, { ...ok, amount: 1.5 }], [null, { ...ok, note: 'x' }], [null, { habit: h.id, by: 'self' }]] as const) {
    assert.throws(() => raw(parent, props), /habit log/, JSON.stringify({ parent, props }));
  }
  raw(null, { ...ok, amount: 30 });
  const log = markHabit(s, h.id, { by: 'self', now: T });
  const up = (sql: string) => s.db.prepare(`UPDATE blocks SET ${sql}, rev = rev + 1, last_op_lseq = ? WHERE id = ?`).run(op(log.id, 'update', log.rev), log.id);
  assert.throws(() => up(`props = json_set(props, '$.amount', 5)`), /habit log/);
  assert.throws(() => up(`kind = 'text', props = '{}'`), /habit log/);
  assert.throws(() => up(`parent_id = '${t.id}'`), /habit log/);
});

test('counting: today\'s times for each habit there is, the days of the last weeks, deleted logs left out', () => {
  const s = store();
  const a = habit(s, '提肛 30 次', { times: 3 });
  const b = habit(s, '喝一杯水', { times: 4, paused: true });
  const gone = habit(s, '吊单杠', { times: 2 });
  for (let i = 0; i < 2; i++) markHabit(s, a.id, { by: 'self', now: T + i * H });
  const x = markHabit(s, a.id, { by: 'reminder', now: T + 2 * H });
  s.delete(x.id, x.rev, T + 3 * H);
  markHabit(s, b.id, { by: 'self', now: T - 24 * H });
  markHabit(s, gone.id, { by: 'self', now: T });
  s.delete(gone.id, gone.rev, T);
  const above = s.add(text('一段旧笔记'), { now: T - H });
  s.add(text('深蹲 15 个'), { parent: above.id, kind: 'habit', props: { times: 2 }, now: T - H });
  s.delete(above.id, above.rev, T);
  const today = habitsOn(s, '2026-12-14');
  assert.deepEqual(today.map((r) => [plainText(r.block.content), r.done]), [['提肛 30 次', 2], ['喝一杯水', 0]], 'paused ones too; deleted ones, and ones under a deleted block, not');
  assert.deepEqual([...habitDays(s, b.id, '2026-12-01', '2026-12-14')], [['2026-12-13', 1]]);
  const back = s.update(a.id, s.get(a.id)!.rev, { kind: 'text' }, T + 4 * H);
  assert.deepEqual(habitsOn(s, '2026-12-14').map((r) => r.block.id), [b.id], 'a habit turned back into text is not listed');
  s.update(a.id, back.rev, { kind: 'habit', props: { times: 3 } }, T + 5 * H);
  assert.equal(habitsOn(s, '2026-12-14').find((r) => r.block.id === a.id)?.done, 2, 'made a habit again, its logs count again');
});

test('the counts read the index, not the whole page', () => {
  const s = store();
  const plan = s.db.prepare('EXPLAIN QUERY PLAN ' + HABIT_LOGS_SQL).all(s.spaceId, 'x', '2026-12-01', '2026-12-14') as { detail: string }[];
  assert.ok(plan.some((r) => /USING INDEX blocks_habit_logs/.test(r.detail)), JSON.stringify(plan));
});

test('a nudge: shown first, then one answer; done names the log it made, of that habit', () => {
  const s = store();
  const h = habit(s);
  const other = habit(s, '远眺 20 秒');
  const n = nudge(s, h.id, T);
  const log = markHabit(s, h.id, { by: 'reminder', now: T + 60_000 });
  assert.throws(() => answerNudge(s, n, 'done', { now: T + 60_000 }), HabitError, 'done needs its log');
  assert.throws(() => answerNudge(s, n, 'later', { log: log.id, now: T + 60_000 }), HabitError, 'only done has a log');
  const wrong = markHabit(s, other.id, { by: 'reminder', now: T + 60_000 });
  assert.throws(() => answerNudge(s, n, 'done', { log: wrong.id, now: T + 60_000 }), /nudge/, 'another habit\'s log');
  answerNudge(s, n, 'done', { log: log.id, now: T + 60_000 });
  assert.throws(() => answerNudge(s, n, 'skipped', { now: T + 120_000 }), /nudge/, 'one answer only');
  assert.throws(() => answerNudge(s, '01900000-0000-7000-8000-000000000000', 'later', { now: T }), /nudge/, 'only a nudge that was shown');
  assert.throws(() => s.db.prepare(`UPDATE habit_nudges SET what = 'later'`).run(), /append-only/);
  assert.throws(() => s.db.prepare('DELETE FROM habit_nudges').run(), /append-only/);
  assert.throws(() => nudge(s, other.id + 'x', T), NotFoundError, 'a nudge is for a habit that is there');
  const t = s.add(text('不是微习惯'), { now: T });
  assert.throws(() => nudge(s, t.id, T), HabitError);
  s.delete(h.id, s.get(h.id)!.rev, T + H);
  assert.equal((s.db.prepare('SELECT count(*) AS n FROM habit_nudges WHERE habit = ?').get(h.id) as { n: number }).n, 2, 'no foreign key: the habit may go, its history stays');
});

test('step 42: which nudge still waits for its answer, and who was nudged last and when', () => {
  const s = store();
  const h = habit(s);
  const other = habit(s, '远眺 20 秒');
  assert.deepEqual(lastNudges(s), { last: null, at: new Map() });
  const a = nudge(s, h.id, T);
  const b = nudge(s, other.id, T + H);
  const c = nudge(s, h.id, T + 2 * H);
  assert.equal(openNudge(s, a), h.id);
  answerNudge(s, a, 'skipped', { now: T + 1 });
  assert.equal(openNudge(s, a), null, 'answered');
  assert.equal(openNudge(s, 'nope'), null);
  assert.deepEqual(lastNudges(s), { last: h.id, at: new Map([[h.id, T + 2 * H], [other.id, T + H]]) });
  assert.equal(openNudge(s, b), other.id);
  assert.equal(openNudge(s, c), h.id);
});

test('the two rates: of the nudges shown, how many were done; of the times done, how many by the user\'s own hand', () => {
  const s = store();
  const a = habit(s);
  const b = habit(s, '喝一杯水', { times: 4 });
  const ask = (h: string, what: 'done' | 'later' | 'skipped' | null, at: number) => {
    const n = nudge(s, h, at);
    if (what === 'done') answerNudge(s, n, 'done', { log: markHabit(s, h, { by: 'reminder', now: at + 1 }).id, now: at + 1 });
    else if (what) answerNudge(s, n, what, { now: at + 1 });
  };
  ask(a.id, 'done', T); ask(a.id, 'skipped', T + H); ask(a.id, 'later', T + 2 * H); ask(a.id, null, T + 3 * H); // shown, the app closed
  ask(b.id, 'done', T);
  markHabit(s, a.id, { by: 'self', now: T + 4 * H });
  markHabit(s, b.id, { by: 'self', now: T + 4 * H });
  markHabit(s, b.id, { by: 'self', now: T + 5 * H });
  ask(a.id, 'done', T - 30 * 24 * H); // long before: outside the window
  const r = habitRates(s, T - 14 * 24 * H, T + 6 * H);
  assert.deepEqual(r.all, { shown: 5, doneAfterNudge: 2, done: 5, bySelf: 3 });
  assert.deepEqual(r.byHabit.get(a.id), { shown: 4, doneAfterNudge: 1, done: 2, bySelf: 1 });
  assert.deepEqual(r.byHabit.get(b.id), { shown: 1, doneAfterNudge: 1, done: 3, bySelf: 2 });
});

test('a review leaves habits and their logs out: they are not items, and need no accounting for', () => {
  const s = store();
  const from = lastLseq(s);
  const h = habit(s);
  const t = s.add(text('给老王报价'), { now: T });
  markHabit(s, h.id, { by: 'self', words: '今天做得认真', now: T });
  assert.deepEqual(toAccount(s, from, lastLseq(s)), [t.id]);
});

test('migration 14 upgrades a database the last version wrote: its blocks stay, the new kinds and the nudges table come', () => {
  const path = tmpDb();
  const s = new Store(path);
  const id = s.add(text('0.18.8 写的一句')).id;
  s.close();
  const db = new DatabaseSync(path);
  db.exec(`BEGIN; ${WITHOUT_STEP_39} PRAGMA user_version = ${SCHEMA_VERSION - 1}; COMMIT;`);
  assert.throws(() => db.prepare(`SELECT count(*) FROM habit_nudges`).get(), /no such table/);
  db.close();
  const up = new Store(path);
  assert.equal(plainText(up.get(id)!.content), '0.18.8 写的一句');
  const h = up.add(text('深呼吸 5 次'), { kind: 'habit', props: { times: 3 } });
  assert.equal(markHabit(up, h.id, { by: 'self' }).kind, 'habit_log');
  up.close();
});
