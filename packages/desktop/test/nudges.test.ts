// Step 42: reminders, without a window: which habit (ADR 0006 decision 5),
// when the next is due, the clock that keeps them (away, 15 分钟后, waking),
// 做了 on a reminder's bar (the reminder's log, its nudge answered with it)
// and the other two answers. The bar itself is driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerNudge, lastNudges, markHabit, nudge, openNudge, Store, text } from '@wastebook/core';
import { answerBar, doneHabit } from '../src/habits.ts';
import { displaySleep, IDLE_AWAY, nextAt, nudgeTimesFrom, pickHabit, screenAway, startNudges, NUDGE_TIMES } from '../src/nudges.ts';

const T = Date.UTC(2026, 11, 16, 3, 2); // Wednesday 2026-12-16, 11:02 in Shanghai
const DAY = 86_400_000;
const MIN = 60_000;
const SH = 'Asia/Shanghai';
const at = (h: number, m = 0, d = 16) => Date.UTC(2026, 11, d, h - 8, m); // h:m in Shanghai on December d

function notes() {
  const store = new Store(':memory:');
  store.setTimeZone(SH, T - 40 * DAY);
  const look = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 2 }, now: T - 40 * DAY });
  const water = store.add(text('倒完水，提肛 30 次'), { kind: 'habit', props: { times: 3, amount: 30 }, now: T - 40 * DAY + 1 });
  const stand = store.add(text('站起来'), { kind: 'habit', props: { times: 3 }, now: T - 40 * DAY + 2 });
  const paused = store.add(text('停着的'), { kind: 'habit', props: { times: 9, paused: true }, now: T - 40 * DAY + 3 });
  return { store, look, water, stand, paused };
}

test('which habit: not paused, not done for today; the most times to go; never the last one twice; between equals, nudged longest ago, then written first', () => {
  const { store, look, water, stand } = notes();
  assert.equal(pickHabit(store, T), water.id, '3 to go, written before 站起来 (also 3); the paused one (9) never');
  nudge(store, water.id, T - 10 * MIN);
  assert.equal(pickHabit(store, T), stand.id, 'not the last one twice');
  nudge(store, stand.id, T - 5 * MIN);
  assert.equal(pickHabit(store, T), water.id, 'between 3 and 3, the one nudged longer ago');
  markHabit(store, water.id, { by: 'self', now: T - 4 * MIN });
  assert.equal(pickHabit(store, T), look.id, 'now 2, 2, 2 (站起来 was last): never nudged comes first');
  for (const h of [look, water, water, stand, stand, stand]) markHabit(store, h.id, { by: 'self', now: T - 3 * MIN });
  assert.equal(pickHabit(store, T), look.id, '1 to go, the only one: even though');
  markHabit(store, look.id, { by: 'self', now: T - 2 * MIN });
  assert.equal(pickHabit(store, T), null, 'all done today: nothing');
  assert.equal(pickHabit(store, T + DAY), water.id, 'a new day: all to go again');
  assert.equal(lastNudges(store).last, stand.id);
});

test('when the next is due: an interval on, inside 9:00 to 22:00 in the notes\' zone; else an interval past the start of the next hours', () => {
  const t = { every: NUDGE_TIMES.every, hours: NUDGE_TIMES.hours };
  const r = (x: number) => () => x;
  assert.equal(nextAt(at(11, 2), SH, t, r(0)), at(11, 32), 'the least');
  assert.equal(nextAt(at(11, 2), SH, t, r(1)), at(12, 17), 'the most');
  assert.equal(nextAt(at(21, 10), SH, t, r(0)), at(21, 40), 'still before 22:00');
  assert.equal(nextAt(at(21, 40), SH, t, r(0)), at(9, 30, 17), 'past 22:00: tomorrow, an interval after 9:00');
  assert.equal(nextAt(at(7, 0), SH, t, r(1)), at(10, 15), 'before 9:00: today, an interval after 9:00');
  assert.equal(nextAt(at(8, 50), SH, t, r(0)), at(9, 30), 'not 9:20: the hours have not begun');
  assert.equal(nextAt(at(23, 59), SH, t, r(0)), at(9, 30, 17));
  assert.equal(nextAt(Date.UTC(2026, 2, 8, 14), 'America/New_York', t, r(0)), Date.UTC(2026, 2, 8, 14, 30), 'a day the clocks jump (2026-03-08): 10:00 EDT is inside');
  assert.equal(nextAt(Date.UTC(2026, 2, 8, 6), 'America/New_York', t, r(0)), Date.UTC(2026, 2, 8, 13, 30), 'and from 1:00 EST, 9:00 that day is on the clock (EDT, 13:00 UTC), not 9 hours after midnight');
});

test('the screen asleep: pmset\'s display sleep, in seconds; dev times read only when well formed', () => {
  assert.equal(displaySleep(' standby              1\n displaysleep         10 (display sleep prevented by x)\n sleep 1'), 600);
  assert.equal(displaySleep(' displaysleep         0'), 0);
  assert.equal(displaySleep('nothing here'), null);
  assert.deepEqual(nudgeTimesFrom({ WASTEBOOK_NUDGE_EVERY: '20-40', WASTEBOOK_NUDGE_LATER: '30', WASTEBOOK_NUDGE_HOURS: '0-24' }), { every: [20_000, 40_000], hours: [0, 24], later: 30_000 });
  assert.deepEqual(nudgeTimesFrom({ WASTEBOOK_NUDGE_EVERY: '40-20', WASTEBOOK_NUDGE_HOURS: '9-25', WASTEBOOK_NUDGE_LATER: 'x' }), {});
  assert.deepEqual(nudgeTimesFrom({}), {});
});

/** A clock the test moves by hand: timers fire when it passes them. */
function fakeClock(start: number) {
  let now = start;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let n = 0;
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => { timers.set(++n, { at: now + ms, fn }); return n; },
    clearTimer: (t: unknown) => { timers.delete(t as number); },
    due: () => [...timers.values()].map((x) => x.at).sort((a, b) => a - b),
    async to(ms: number) {
      for (;;) {
        const next = [...timers.entries()].filter(([, x]) => x.at <= ms).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        await new Promise((r) => setImmediate(r)); // the fire awaits whether the screen is away
      }
      now = ms;
    },
  };
}

test('the clock: one at a time, the next counted from the answer; away gets nothing and nothing is made up; 15 分钟后 is the same one 15 minutes on; a reminder whose habit went is let go', async () => {
  const { store, water, stand } = notes();
  const c = fakeClock(at(10, 0));
  let away = false;
  const shown: string[] = [];
  const n = startNudges(store, { ...NUDGE_TIMES, random: () => 0, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, away: () => away, show: (p) => shown.push(p.habit) });
  assert.deepEqual(c.due(), [at(10, 30)], 'the first an interval after opening');
  await c.to(at(10, 30));
  assert.deepEqual(shown, [water.id]);
  const first = n.pending()!;
  assert.equal(openNudge(store, first.nudge), water.id, 'written when it came up');
  await c.to(at(12, 0));
  assert.deepEqual(shown, [water.id], 'none while one is up, however long');
  n.answered(first.nudge, 'later');
  assert.deepEqual(c.due(), [at(12, 15)], '15 分钟后');
  await c.to(at(12, 15));
  assert.deepEqual(shown, [water.id, water.id], 'the same one, though it was the last');
  answerNudge(store, n.pending()!.nudge, 'skipped', { now: c.now() });
  n.answered(n.pending()!.nudge, 'skipped');
  assert.deepEqual(c.due(), [at(12, 45)], 'counted from the answer');
  away = true;
  await c.to(at(12, 45));
  assert.equal(shown.length, 2, 'the screen away: nothing');
  assert.equal(n.pending(), null);
  assert.deepEqual(c.due(), [at(13, 15)], 'and the next counted from then');
  n.asleep();
  assert.deepEqual(c.due(), [], 'locked or asleep: no clock');
  away = false;
  await c.to(at(18, 0));
  n.awake();
  assert.deepEqual(c.due(), [at(18, 30)], 'back: counted afresh, nothing made up');
  await c.to(at(18, 30));
  assert.deepEqual(shown.slice(2), [stand.id]);
  store.delete(stand.id, store.get(stand.id)!.rev);
  await c.to(at(19, 0));
  assert.equal(n.pending()?.habit, water.id, 'its habit gone, nothing can answer it: let go, and the next one comes');
  n.stop();
  assert.deepEqual(c.due(), []);
});

test('做了 on a reminder\'s bar: the log is the reminder\'s, its nudge answered with it; the other two answer it without a block; anything else is refused and writes nothing', () => {
  const { store, look, water } = notes();
  const k = nudge(store, water.id, T - MIN);
  assert.deepEqual(doneHabit(store, { habit: look.id, nudge: k }, T), { ok: false, reason: 'request' }, 'another habit\'s nudge');
  assert.deepEqual(doneHabit(store, { habit: water.id, nudge: 'nope' }, T), { ok: false, reason: 'request' }, 'no such nudge');
  assert.deepEqual(doneHabit(store, { habit: water.id, nudge: 7 }, T), { ok: false, reason: 'request' });
  assert.equal(store.tail(1).at(-1)!.kind, 'habit', 'nothing written');
  const r = doneHabit(store, { habit: water.id, nudge: k, amount: 25 }, T);
  assert.ok(r.ok);
  const log = store.tail(1).at(-1)!;
  assert.deepEqual(log.props, { habit: water.id, day: '2026-12-16', by: 'reminder', amount: 25 });
  assert.equal(openNudge(store, k), null, 'answered');
  assert.deepEqual(doneHabit(store, { habit: water.id, nudge: k }, T), { ok: false, reason: 'request' }, 'once');
  assert.equal(store.tail(1).at(-1)!.id, log.id);
  assert.deepEqual((doneHabit(store, { habit: water.id }, T) as { ok: true; rows: { type: { by: string } }[] }).rows[0]!.type.by, 'self', 'without a nudge: the user\'s');

  const k2 = nudge(store, look.id, T);
  assert.deepEqual(answerBar(store, { nudge: k2, what: 'done' }), { ok: false }, '做了 goes through doneHabit, with its log');
  assert.deepEqual(answerBar(store, { nudge: k2, what: 'later', extra: 1 }), { ok: false });
  assert.deepEqual(answerBar(store, { nudge: k2, what: 'later' }, T), { ok: true, nudge: k2, what: 'later' });
  assert.deepEqual(answerBar(store, { nudge: k2, what: 'skipped' }, T), { ok: false }, 'one answer each');
  const k3 = nudge(store, look.id, T);
  assert.deepEqual(answerBar(store, { nudge: k3, what: 'skipped' }, T), { ok: true, nudge: k3, what: 'skipped' });
  assert.equal(store.tail(1).at(-1)!.kind, 'habit_log', 'neither writes a block');
});

// Step 49 (ADR 0007 decision 6): today's plan's habits are left alone while it is followed.
import { handInPlan, lastLseq, sayOnPlan } from '@wastebook/core';
test('which habit, with a plan today: none the plan takes along while it is followed; again once a slot is an hour over with nothing said', () => {
  const { store, look, water, stand } = notes();
  const { slots } = handInPlan(store, {
    day: '2026-12-16', basedOn: 0, seen: lastLseq(store), from: '11:00', note: '上午写代码',
    slots: [
      { start: '11:00', end: '12:00', title: '写代码', why: '上午脑子清楚', habits: [{ habit: water.id }] },
      { start: '14:00', end: '15:00', title: '回消息', why: '下午消息多', habits: [{ habit: stand.id }] },
    ],
  }, { now: at(11) });
  assert.equal(pickHabit(store, at(11, 30)), look.id, 'water and stand are the plan\'s: look, though it has fewer to go');
  markHabit(store, look.id, { by: 'self', now: at(11, 31) });
  markHabit(store, look.id, { by: 'self', now: at(11, 32) });
  assert.equal(pickHabit(store, at(11, 40)), null, 'only the plan\'s are left: nothing, and nothing written');
  assert.equal(lastNudges(store).last, null);
  assert.equal(pickHabit(store, at(13)), water.id, '写代码 ended 12:00, nothing said by 13:00: nudged again');
  sayOnPlan(store, { day: '2026-12-16', slot: slots[0]!.slot, words: '写完了' }, at(13, 5));
  assert.equal(pickHabit(store, at(13, 10)), null, 'a word on it: quiet again');
});

test('off macOS nobody is there once locked, or after ten minutes without a key or the mouse', async () => {
  const at = (state: string, seconds: number) => screenAway({ state: () => state, seconds: () => seconds }, 'win32');
  assert.deepEqual([await at('locked', 0), await at('active', 0), await at('idle', IDLE_AWAY - 1), await at('idle', IDLE_AWAY)], [true, false, false, true]);
});
