// Micro-habits (step 39, ADR 0006). A habit is a block the user wrote; each
// time it is done is a habit log, a block at the bottom of the page, made only
// here. What the app did to remind the user (a nudge: the bar shown, then what
// they pressed) is `habit_nudges`, the app's own record: append-only, local,
// never synced. Counting reads the index on (habit, day), never the page.
import { text } from './content.ts';
import { uuidv7 } from './ids.ts';
import type { HabitBy } from './kind.ts';
import { NotFoundError, type Block, type Store } from './store.ts';
import { dayKey, systemZone } from './time.ts';
import { inSight } from './words.ts';

/** A habit asked for that is not one, or a nudge answered in a way it cannot be. */
export class HabitError extends Error {
  constructor(why: string) {
    super(`habit: ${why}`);
    this.name = 'HabitError';
  }
}

/** What the user can do with a nudge: done (a log is made), later (asked again in a while), skipped. */
export const NUDGE_ANSWERS = ['done', 'later', 'skipped'] as const;
export type NudgeAnswer = (typeof NUDGE_ANSWERS)[number];

/** One habit's logs, counted by day, from one day to another. Exported for the query-plan test. */
export const HABIT_LOGS_SQL = `SELECT json_extract(props, '$.day') AS day, count(*) AS n FROM blocks
  WHERE space_id = ? AND kind = 'habit_log' AND json_extract(props, '$.habit') = ?
    AND json_extract(props, '$.day') >= ? AND json_extract(props, '$.day') <= ? AND deleted_at IS NULL
  GROUP BY day ORDER BY day`;

/** The habit block `id`, in sight (not deleted, nor under a deleted block); a block that is not a habit is a HabitError. */
function habitOf(store: Store, id: string): Block {
  const b = store.get(id);
  if (!b || b.spaceId !== store.spaceId || !inSight(store, b)) throw new NotFoundError(`habit ${id}`);
  if (b.kind !== 'habit') throw new HabitError(`block ${id} is not a habit`);
  return b;
}

/**
 * The first moment of `day` (YYYY-MM-DD) in `zone`, in ms. Every zone's offset
 * is a whole number of quarter hours (the day rail counts on it too), so a
 * walk in quarter hours from 14 hours before UTC midnight finds it.
 */
export function dayStart(day: string, zone: string): number {
  const utc = Date.parse(day + 'T00:00:00Z');
  for (let ms = utc - 14 * 3_600_000; ms <= utc + 14 * 3_600_000; ms += 900_000) if (dayKey(ms, zone) === day) return ms;
  throw new HabitError(`no ${day} in ${zone}`);
}

/** The day `ms` falls on in the notes' zone (the system's while none is set, as the page shows it). */
const dayOf = (store: Store, ms: number) => dayKey(ms, store.timeZone() ?? systemZone());

/**
 * One time the habit was done: a habit log at the bottom of the page, at the
 * top level, its words what the user wrote on the bar (may be empty). The day
 * it counts for is today in the notes' zone, stored on it.
 */
export function markHabit(store: Store, habitId: string, opts: { by: HabitBy; amount?: number; words?: string; now?: number }): Block {
  const now = opts.now ?? Date.now();
  return store.transaction(() => {
    habitOf(store, habitId);
    const props = { habit: habitId, day: dayOf(store, now), by: opts.by, ...(opts.amount !== undefined ? { amount: opts.amount } : {}) };
    return store.add(text(opts.words?.trim() ?? ''), { kind: 'habit_log', props, now });
  });
}

/** One habit's live logs from day `from` to day `to` (YYYY-MM-DD, both in), by day: only the days with some. */
export function habitDays(store: Store, habitId: string, from: string, to: string): Map<string, number> {
  const rows = store.db.prepare(HABIT_LOGS_SQL).all(store.spaceId, habitId, from, to) as { day: string; n: number }[];
  return new Map(rows.map((r) => [r.day, r.n]));
}

/** Every habit in sight, paused ones too, in the order they were written, with how many times each was done on `day`. */
export function habitsOn(store: Store, day: string): { block: Block; done: number }[] {
  const ids = store.db.prepare(`SELECT id FROM blocks WHERE space_id = ? AND kind = 'habit' AND deleted_at IS NULL ORDER BY created_at, id`)
    .all(store.spaceId) as { id: string }[];
  return ids.map(({ id }) => store.get(id)!).filter((b) => inSight(store, b))
    .map((block) => ({ block, done: habitDays(store, block.id, day, day).get(day) ?? 0 }));
}

/** The app showed the bar for this habit: a nudge. Returns its id, which its answer names. */
export function nudge(store: Store, habitId: string, now: number = Date.now()): string {
  return store.transaction(() => {
    habitOf(store, habitId);
    const id = uuidv7(now);
    store.db.prepare(`INSERT INTO habit_nudges (id, space_id, nudge, habit, what, log, at) VALUES (?, ?, ?, ?, 'shown', NULL, ?)`)
      .run(id, store.spaceId, id, habitId, now);
    return id;
  });
}

/**
 * Step 42: when each habit was last nudged (its newest shown row), and which
 * habit the newest nudge of all was for: picking the next one skips that one
 * and, between equals, takes the one nudged longest ago.
 */
export function lastNudges(store: Store): { last: string | null; at: Map<string, number> } {
  const rows = store.db.prepare(`SELECT habit, max(at) AS at FROM habit_nudges WHERE space_id = ? AND what = 'shown' GROUP BY habit`)
    .all(store.spaceId) as { habit: string; at: number }[];
  const newest = store.db.prepare(`SELECT habit FROM habit_nudges WHERE space_id = ? AND what = 'shown' ORDER BY at DESC, id DESC LIMIT 1`)
    .get(store.spaceId) as { habit: string } | undefined;
  return { last: newest?.habit ?? null, at: new Map(rows.map((r) => [r.habit, r.at])) };
}

/** Step 42: the habit nudge `id` was for, while it waits for its answer; null when there is no such nudge or it has one. */
export function openNudge(store: Store, id: string): string | null {
  const r = store.db.prepare(`SELECT s.habit AS habit FROM habit_nudges s WHERE s.id = ? AND s.space_id = ? AND s.what = 'shown'
    AND NOT EXISTS (SELECT 1 FROM habit_nudges a WHERE a.nudge = s.id AND a.what <> 'shown')`).get(id, store.spaceId) as { habit: string } | undefined;
  return r?.habit ?? null;
}

/**
 * What the user pressed on a nudge's bar: once per nudge. Done names the log
 * it made (`markHabit`, by 'reminder'), of the same habit; the others none.
 * A nudge with no answer is one the app closed on.
 */
export function answerNudge(store: Store, nudgeId: string, what: NudgeAnswer, opts: { log?: string; now?: number } = {}): void {
  if ((what === 'done') !== (opts.log !== undefined)) throw new HabitError(what === 'done' ? 'a done nudge names the log it made' : `a ${what} nudge makes no log`);
  const shown = store.db.prepare(`SELECT habit FROM habit_nudges WHERE id = ? AND space_id = ? AND what = 'shown'`).get(nudgeId, store.spaceId) as { habit: string } | undefined;
  if (!shown) throw new HabitError(`no nudge ${nudgeId} was shown`);
  const now = opts.now ?? Date.now();
  store.db.prepare(`INSERT INTO habit_nudges (id, space_id, nudge, habit, what, log, at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(uuidv7(now), store.spaceId, nudgeId, shown.habit, what, opts.log ?? null, now);
}

/**
 * The two numbers that say whether nudging works (ADR 0006 decision 7), from
 * `from` to `to` (ms; `to` not included): how many nudges were shown and how
 * many of those were done; how many times habits were done, and how many of
 * those by the user's own hand. The second rising is what forming a habit
 * looks like. Per habit, and all together.
 */
export type HabitRate = { shown: number; doneAfterNudge: number; done: number; bySelf: number };
export function habitRates(store: Store, from: number, to: number): { all: HabitRate; byHabit: Map<string, HabitRate> } {
  const byHabit = new Map<string, HabitRate>();
  const of = (h: string) => byHabit.get(h) ?? byHabit.set(h, { shown: 0, doneAfterNudge: 0, done: 0, bySelf: 0 }).get(h)!;
  const nudges = store.db.prepare(`SELECT s.habit AS habit, count(*) AS shown, count(a.id) AS done FROM habit_nudges s
    LEFT JOIN habit_nudges a ON a.nudge = s.id AND a.what = 'done'
    WHERE s.space_id = ? AND s.what = 'shown' AND s.at >= ? AND s.at < ? GROUP BY s.habit`).all(store.spaceId, from, to) as { habit: string; shown: number; done: number }[];
  for (const r of nudges) Object.assign(of(r.habit), { shown: r.shown, doneAfterNudge: r.done });
  const logs = store.db.prepare(`SELECT json_extract(props, '$.habit') AS habit, count(*) AS done,
      sum(json_extract(props, '$.by') = 'self') AS self FROM blocks
    WHERE space_id = ? AND kind = 'habit_log' AND deleted_at IS NULL AND created_at >= ? AND created_at < ? GROUP BY 1`)
    .all(store.spaceId, from, to) as { habit: string; done: number; self: number }[];
  for (const r of logs) Object.assign(of(r.habit), { done: r.done, bySelf: r.self });
  const all = { shown: 0, doneAfterNudge: 0, done: 0, bySelf: 0 };
  for (const r of byHabit.values()) for (const k of Object.keys(all) as (keyof HabitRate)[]) all[k] += r[k];
  return { all, byHabit };
}
