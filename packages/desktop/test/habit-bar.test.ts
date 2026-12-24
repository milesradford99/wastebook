// Step 41: the habit bar, without a window: what main gives it (one habit,
// this week), 做了 (one log at the bottom of the page, by the
// user's own hand) and what it refuses, the squares, the words, and the
// panel keeping the page its room above it. The bar itself is driven in
// window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, markHabit, plainText } from '@wastebook/core';
import { daysBefore, doneHabit, habitBar } from '../src/habits.ts';
import { readPanel } from '../src/panel.ts';
import { barWeek, barWhen, timerGo, timerGone, timerHold, timerWords, WEEK_DAYS, type TimerRun } from '../src/renderer/habit-words.ts';
import { readAmount } from '../src/renderer/habit-bar.ts';
import { paneHeight, PAGE_MIN } from '../src/renderer/panel.ts';
import { BAR_DAYS, WORDS_MAX } from '../src/rows.ts';

const T = Date.UTC(2026, 11, 16, 3, 2); // Wednesday 2026-12-16, 11:02 in Shanghai
const DAY = 86_400_000;

function notes() {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 40 * DAY);
  const look = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 2, seconds: 20, amount: 30 }, now: T - 40 * DAY });
  const walk = store.add(text('站起来\n走一圈'), { kind: 'habit', props: { times: 1, paused: true }, now: T - 40 * DAY + 1 });
  const plain = store.add(text('平常一句'), { now: T - 40 * DAY + 2 });
  return { store, look, walk, plain };
}

test('the bar gets one habit: its name on one line, its settings, today\'s count, the last 7 days today last', () => {
  const { store, look, walk } = notes();
  for (const k of [0, 1, 2]) markHabit(store, look.id, { by: 'self', now: T - k * 60_000 }); // today, three
  markHabit(store, look.id, { by: 'reminder', now: T - DAY }); // yesterday, one
  markHabit(store, look.id, { by: 'self', now: T - 6 * DAY }); // the first of the 7
  markHabit(store, look.id, { by: 'self', now: T - 7 * DAY }); // one before: not shown
  const bar = habitBar(store, look.id, T)!;
  assert.deepEqual([bar.name, bar.type, bar.done, bar.today, bar.days.length], ['远眺 20 秒', { kind: 'habit', times: 2, seconds: 20, amount: 30 }, 3, '2026-12-16', BAR_DAYS]);
  assert.deepEqual([bar.days[0], bar.days[5], bar.days[6]], [1, 1, 3], 'oldest first, yesterday, today');
  assert.equal(bar.days.reduce((a, b) => a + b, 0), 5, 'the one 7 days ago is left out');
  assert.equal(habitBar(store, walk.id, T)!.name, '站起来 走一圈', 'a paused habit opens too; its name on one line');
});

test('the bar gets nothing for a block that is not a habit in sight', () => {
  const { store, look, plain } = notes();
  assert.equal(habitBar(store, plain.id, T), null, 'plain words');
  assert.equal(habitBar(store, 'no-such-block', T), null, 'never written');
  const gone = store.delete(look.id, look.rev, T);
  assert.equal(habitBar(store, gone.id, T), null, 'deleted');
  const parent = store.add(text('一块'), { now: T });
  const inside = store.add(text('里面的'), { kind: 'habit', props: { times: 1 }, parent: parent.id, now: T });
  assert.ok(habitBar(store, inside.id, T));
  store.delete(parent.id, parent.rev, T);
  assert.equal(habitBar(store, inside.id, T), null, 'under a deleted block');
});

test('days are counted back by the calendar, across months, years and a clock change', () => {
  assert.equal(daysBefore('2026-03-01', 1), '2026-02-28');
  assert.equal(daysBefore('2027-01-02', 3), '2026-12-30');
  assert.equal(daysBefore('2024-03-01', 1), '2024-02-29');
  assert.equal(daysBefore('2026-03-09', 1), '2026-03-08', 'New York changes its clocks that night; days are not hours');
  const store = new Store(':memory:');
  store.setTimeZone('America/New_York', Date.UTC(2026, 2, 1));
  const h = store.add(text('喝水'), { kind: 'habit', props: { times: 1 }, now: Date.UTC(2026, 2, 1) });
  const now = Date.UTC(2026, 2, 9, 16); // noon on 9 March in New York
  markHabit(store, h.id, { by: 'self', now: Date.UTC(2026, 2, 8, 16) }); // noon the day before
  assert.deepEqual(habitBar(store, h.id, now)!.days.slice(-2), [1, 0]);
});

test('做了 writes one log at the bottom of the page, at the top level, by the user\'s own hand, with its count and words', () => {
  const { store, look, plain } = notes();
  const tail = store.add(text('最后一行'), { now: T - 1000 });
  const r = doneHabit(store, { habit: look.id, amount: 25, words: '  眼睛有点干 ' }, T);
  assert.ok(r.ok);
  assert.equal(r.parent, null);
  assert.equal(r.rows.length, 1);
  const row = r.rows[0]!;
  assert.deepEqual([row.depth, row.type, row.text], [0, { kind: 'habit_log', habit: look.id, day: '2026-12-16', by: 'self', amount: 25 }, '眼睛有点干']);
  assert.deepEqual(store.tail(2).map((b) => b.id), [tail.id, row.id], 'at the bottom, after the last block');
  const bare = doneHabit(store, { habit: look.id }, T + 1);
  assert.ok(bare.ok);
  assert.deepEqual(bare.rows[0]!.type, { kind: 'habit_log', habit: look.id, day: '2026-12-16', by: 'self' }, 'no count, no words: none stored');
  assert.equal(plainText(store.get(bare.rows[0]!.id)!.content), '');
  assert.equal(habitBar(store, look.id, T + 2)!.done, 2, 'counted today');
  assert.equal(readPanel(store, T + 2).habits.find((h) => h.id === look.id)!.done, 2, 'and on the panel');
  void plain;
});

test('做了 refuses what is not a request for one, and a habit that is gone; nothing is written', () => {
  const { store, look, plain } = notes();
  const before = store.tail(100).length;
  for (const req of [
    null, 'x', [look.id], {}, { habit: 1 }, { habit: look.id, by: 'reminder' }, { habit: look.id, nudge: 'n' },
    { habit: look.id, amount: '30' }, { habit: look.id, amount: 1.5 }, { habit: look.id, words: 3 }, { habit: look.id, words: 'x'.repeat(WORDS_MAX + 1) },
  ]) assert.deepEqual(doneHabit(store, req, T), { ok: false, reason: 'request' }, JSON.stringify(req)?.slice(0, 60));
  for (const amount of [0, -1, 10_000]) assert.deepEqual(doneHabit(store, { habit: look.id, amount }, T), { ok: false, reason: 'request' }, `count ${amount}: core's range`);
  assert.deepEqual(doneHabit(store, { habit: plain.id }, T), { ok: false, reason: 'changed' }, 'made text meanwhile');
  assert.deepEqual(doneHabit(store, { habit: 'no-such-block' }, T), { ok: false, reason: 'changed' });
  store.delete(look.id, look.rev, T);
  assert.deepEqual(doneHabit(store, { habit: look.id }, T), { ok: false, reason: 'changed' }, 'deleted meanwhile');
  assert.equal(store.tail(100).length, before - 1, 'no log written (the one less is the habit deleted)');
});

test('the week: Monday first, each day done, some or none; the days after today still to come', () => {
  const days = Array.from({ length: BAR_DAYS }, () => 0);
  days[6] = 2; // today, Wednesday: done as asked
  days[5] = 1; // Tuesday: some
  days[4] = 3; // Monday: more than asked is full
  days[3] = 2; // Sunday before: last week, not shown
  assert.deepEqual(barWeek(days, '2026-12-16', 2), ['full', 'some', 'full', 'later', 'later', 'later', 'later']);
  // On a Sunday every day of the week is in; Monday is the oldest count.
  assert.deepEqual(barWeek(days, '2026-12-20', 2), ['none', 'none', 'none', 'full', 'full', 'some', 'full']);
  // On a Monday the week is one day so far.
  assert.deepEqual(barWeek(days, '2026-12-14', 2), ['full', 'later', 'later', 'later', 'later', 'later', 'later']);
  assert.deepEqual(WEEK_DAYS, ['一', '二', '三', '四', '五', '六', '日']);
});

test('the timer: nothing gone until it runs; away it holds, back it goes on', () => {
  let r: TimerRun = { ran: 0, since: null };
  assert.equal(timerGone(r, 50_000), 0, 'not started');
  r = timerGo(r, 10_000);
  assert.equal(timerGone(r, 13_500), 3);
  r = timerHold(r, 14_000); // the app goes to the back
  assert.equal(timerGone(r, 99_000), 4, 'held while away');
  assert.deepEqual(timerHold(r, 120_000), r, 'held twice: as once');
  r = timerGo(r, 100_000); // back in front
  assert.equal(timerGone(r, 102_100), 6);
  assert.deepEqual(timerGo(r, 101_000), r, 'going twice: as once');
});

test('the bar\'s words: when and which time today; the timer counting down, then its length', () => {
  assert.equal(barWhen('11:02', 0), '11:02 · 今天第 1 次');
  assert.equal(barWhen('09:30', 4), '09:30 · 今天第 5 次', 'past what was asked, still counted');
  assert.deepEqual([timerWords(90, 90, false), timerWords(90, 61), timerWords(90, 5), timerWords(60, 0)], ['开始 · 1 分 30 秒', '还剩 1 分 1 秒', '还剩 5 秒', '1 分钟到了'], 'until started, as it runs, once it is up');
});

test('the count box takes a whole number in the habit\'s range, full-width digits too; empty is none', () => {
  assert.deepEqual(['30', ' ３０ ', '', '  ', '0', '10000', '1.5', 'abc', '9999'].map(readAmount), [30, 30, undefined, undefined, null, null, null, null, 9999]);
});

test('with the bar up, the panel leaves the page its room above it', () => {
  const h = 800, bar = 38, foot = 110;
  assert.equal(paneHeight(0.85, h, bar), h - bar - PAGE_MIN);
  assert.equal(paneHeight(0.85, h, bar, Infinity, foot), h - bar - foot - PAGE_MIN);
  assert.equal(paneHeight(0.3, h, bar, 200, foot), 200, 'a panel that fits is not touched');
});
