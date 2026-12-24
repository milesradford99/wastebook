// Step 42 (ADR 0006 decisions 3 and 5): reminding. While the app is open,
// every 30 to 75 minutes (at random), between 9:00 and 22:00 in the notes'
// zone, one habit is picked and the window is brought to the front without
// taking the keyboard, its bar (step 41) at the bottom with 15 分钟后 on it.
//
// What the app did is the nudges table's (core: `nudge`, `answerNudge`): a
// shown row when the bar comes up, one answer row when a button is pressed.
// The interval runs from the answer, so the next never comes while one is up.
// A screen locked or asleep gets nothing, and nothing is made up on waking:
// the next is counted from then. The settings for the hours and the interval
// are step 42b's; until then they are these.
import { execFile } from 'node:child_process';
import { clockTime, dayKey, dayStart, habitsOn, inSight, lastNudges, nudge, quietHabits, systemZone, type Store } from '@wastebook/core';

export type NudgeTimes = {
  /** The interval, in ms, from one nudge's answer to the next: picked at random in [least, most]. */
  every: [number, number];
  /** The hours of the day nudges come in, in the notes' zone: [from, to), whole hours, 0 to 24. */
  hours: [number, number];
  /** 15 分钟后: the same habit again this many ms after. */
  later: number;
};
export const NUDGE_TIMES: NudgeTimes = { every: [30 * 60_000, 75 * 60_000], hours: [9, 22], later: 15 * 60_000 };

/**
 * Times for trying reminders from the repo (`npm run dev`), never the
 * packaged app's: WASTEBOOK_NUDGE_EVERY=20-40 (seconds), WASTEBOOK_NUDGE_LATER=30
 * (seconds), WASTEBOOK_NUDGE_HOURS=0-24. Anything else is left as it is.
 */
export function nudgeTimesFrom(env: Record<string, string | undefined>): Partial<NudgeTimes> {
  const pair = (v: string | undefined, most: number): [number, number] | null => {
    const m = /^(\d+)-(\d+)$/.exec(v ?? '');
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2]);
    return a <= b && b <= most ? [a, b] : null;
  };
  const every = pair(env.WASTEBOOK_NUDGE_EVERY, 86_400);
  const hours = pair(env.WASTEBOOK_NUDGE_HOURS, 24);
  const later = /^\d+$/.test(env.WASTEBOOK_NUDGE_LATER ?? '') ? Number(env.WASTEBOOK_NUDGE_LATER) : null;
  return { ...(every ? { every: [every[0] * 1000, every[1] * 1000] as [number, number] } : {}), ...(hours && hours[0] < hours[1] ? { hours } : {}), ...(later !== null ? { later: later * 1000 } : {}) };
}

/** One nudge up: its shown row's id, and its habit. */
export type Pending = { nudge: string; habit: string };

const minutes = (ms: number, zone: string): number => {
  const [h, m] = clockTime(ms, zone).split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** The first moment of `day` at `hour`:00 on the clock in `zone` (a day the clock jumps keeps the hour on the clock). */
function hourOn(day: string, hour: number, zone: string): number {
  let ms = dayStart(day, zone);
  while (minutes(ms, zone) < hour * 60 && dayKey(ms + 900_000, zone) === day) ms += 900_000;
  return ms;
}

/** The day after `day` (YYYY-MM-DD). */
const nextDay = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/**
 * When the next nudge is due: an interval on from `now`, if that is inside
 * today's hours; else an interval on from the hours' start (today's, if they
 * have not begun yet; else tomorrow's), so the first one of a day is not on
 * the hour.
 */
export function nextAt(now: number, zone: string, t: Pick<NudgeTimes, 'every' | 'hours'>, random: () => number): number {
  const gap = t.every[0] + Math.round(random() * (t.every[1] - t.every[0]));
  const [from, to] = t.hours;
  const at = now + gap;
  const today = dayKey(now, zone);
  const inHours = (ms: number) => dayKey(ms, zone) === today && minutes(ms, zone) >= from * 60 && minutes(ms, zone) < to * 60;
  if (inHours(at) && minutes(now, zone) >= from * 60) return at;
  const day = minutes(now, zone) < from * 60 ? today : nextDay(today);
  return hourOn(day, from, zone) + gap;
}

/**
 * Which habit to nudge (ADR 0006 decision 5, as dayofflow does, no model):
 * not paused, not yet done as many times as asked today; not the one the
 * last nudge was for, unless it is the only one; of the rest, the one with
 * the most times still to go; between equals, the one nudged longest ago
 * (never first), then the one written first. None when every habit is done
 * for the day. Step 49 (ADR 0007 decision 6): none that today's plan takes
 * along while the user follows it (core's `quietHabits`); a reminder left
 * alone is never written.
 */
export function pickHabit(store: Store, now: number): string | null {
  const today = dayKey(now, store.timeZone() ?? systemZone());
  const { last, at } = lastNudges(store);
  const quiet = quietHabits(store, now);
  let open = habitsOn(store, today).filter(({ block, done }) => {
    const p = block.props as { times: number; paused?: true };
    return p.paused !== true && done < p.times && !quiet.has(block.id);
  }).map(({ block, done }, written) => ({ id: block.id, left: (block.props as { times: number }).times - done, nudged: at.get(block.id) ?? -Infinity, written }));
  if (open.length > 1) open = open.filter((h) => h.id !== last);
  open.sort((a, b) => b.left - a.left || a.nudged - b.nudged || a.written - b.written);
  return open[0]?.id ?? null;
}

/** Whether habit `id` may still be nudged today: in sight, not paused, not done as often as asked; step 49: not quiet for the plan. */
function stillOpen(store: Store, id: string, now: number): boolean {
  const today = dayKey(now, store.timeZone() ?? systemZone());
  if (quietHabits(store, now).has(id)) return false;
  return habitsOn(store, today).some(({ block, done }) => block.id === id && (block.props as { paused?: true }).paused !== true && done < (block.props as { times: number }).times);
}

/** Off macOS: no key or mouse for this many seconds, and nobody is there. */
export const IDLE_AWAY = 600;

/** `pmset -g`'s display sleep, in seconds (its minutes; 0 is never): null when it does not say. */
export function displaySleep(pmset: string): number | null {
  const m = /^\s*displaysleep\s+(\d+)/m.exec(pmset);
  return m ? Number(m[1]) * 60 : null;
}

/**
 * Whether the screen is locked or asleep (ADR 0006 decision 5). Locked the
 * system says; asleep it does not, so: no key or mouse for as long as the
 * display is set to sleep after (`pmset`, read each time: it differs on
 * battery). A display that never sleeps is only ever locked. Windows and
 * Linux have no one answer to when the display sleeps: IDLE_AWAY there.
 */
export function screenAway(idle: { state(threshold: number): string; seconds(): number }, platform: string = process.platform): Promise<boolean> {
  if (idle.state(1) === 'locked') return Promise.resolve(true);
  if (platform !== 'darwin') return Promise.resolve(idle.seconds() >= IDLE_AWAY);
  return new Promise((done) => {
    execFile('/usr/bin/pmset', ['-g'], { timeout: 2000 }, (err, out) => {
      const sleep = err ? null : displaySleep(out);
      done(sleep !== null && sleep > 0 && idle.seconds() >= sleep);
    });
  });
}

export type NudgeDeps = NudgeTimes & {
  random: () => number;
  now: () => number;
  away: () => boolean | Promise<boolean>;
  /** A nudge was written: bring the window up and show its bar. */
  show: (p: Pending) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

/**
 * The reminding clock. `answered` when the nudge up was answered (or could
 * not be: the next is planned all the same); `awake` when the screen comes
 * back (counted from then, nothing made up); `asleep` when it goes.
 */
export function startNudges(store: Store, d: NudgeDeps): { pending(): Pending | null; answered(nudge: string, what: 'done' | 'later' | 'skipped'): void; awake(): void; asleep(): void; stop(): void } {
  const setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const zone = () => store.timeZone() ?? systemZone();
  let timer: unknown = null;
  let pending: Pending | null = null;
  let stopped = false;

  const plan = (at: number, habit: string | null) => {
    if (timer !== null) clearTimer(timer);
    timer = stopped ? null : setTimer(() => { timer = null; void fire(habit); }, Math.max(0, at - d.now()));
  };
  const next = () => plan(nextAt(d.now(), zone(), d, d.random), null);

  const fire = async (again: string | null) => {
    if (stopped) return;
    // One still up: it waits for its answer, unless its habit has gone (deleted, made text) and nothing can answer it.
    if (pending) {
      if (inSightHabit(store, pending.habit)) { next(); return; }
      pending = null;
    }
    if (await d.away()) { next(); return; }
    if (stopped || pending) return;
    const now = d.now();
    const habit = again !== null && stillOpen(store, again, now) ? again : pickHabit(store, now);
    if (habit === null) { next(); return; }
    pending = { nudge: nudge(store, habit, now), habit };
    d.show(pending);
    next(); // looks again later: an answer plans afresh
  };

  next();
  return {
    pending: () => pending,
    answered: (id, what) => {
      if (pending?.nudge !== id) return;
      const habit = pending.habit;
      pending = null;
      if (what === 'later') plan(d.now() + d.later, habit);
      else next();
    },
    awake: () => next(),
    asleep: () => { if (timer !== null) clearTimer(timer); timer = null; },
    stop: () => { stopped = true; if (timer !== null) clearTimer(timer); timer = null; },
  };
}

/** Whether `id` is still a habit in sight, done or not, paused or not: its bar can still be answered. */
function inSightHabit(store: Store, id: string): boolean {
  const b = store.get(id);
  return !!b && b.spaceId === store.spaceId && b.kind === 'habit' && b.deletedAt === null && inSight(store, b);
}
