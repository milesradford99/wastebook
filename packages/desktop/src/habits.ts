// Habits as the page shows them (step 40, ADR 0006): for the habit blocks on
// the page, and the habits its done-records name, each one's name and how many
// times it was done today, in the notes' zone. Plain values only cross.
import { answerNudge, BLOCK_ID, ConflictError, dayKey, dayOk, HabitError, habitDays, inSight, KindError, markHabit, NotFoundError, openNudge, PlanActError, plainText, systemZone, tickOnPlan, type Store } from '@wastebook/core';
import { kindOf, toRow } from './page.ts';
import { BAR_DAYS, WORDS_MAX, type HabitBar, type HabitDoneResult, type HabitInfo, type HabitResult, type HabitType } from './rows.ts';

/**
 * Each of these blocks (the page asks for its habits and the habits its
 * records name; it does not check the kind, as a record may name a block
 * that is no longer a habit): its name (its words now, one line), and
 * today's count. A deleted block keeps its name, so the records that name it
 * still read; an id never written is left out.
 */
export function habitInfo(store: Store, ids: string[], now = Date.now()): HabitInfo[] {
  const day = dayKey(now, store.timeZone() ?? systemZone());
  const out: HabitInfo[] = [];
  for (const id of new Set(ids)) {
    const b = store.get(id);
    if (!b) continue;
    out.push({ id, name: plainText(b.content).replaceAll('\n', ' '), done: habitDays(store, id, day, day).get(day) ?? 0 });
  }
  return out;
}

const HABIT_KEYS = new Set(['kind', 'times', 'seconds', 'amount', 'paused']);

/** What the page sent as a habit's settings, if it is one in shape (core checks the numbers): else undefined. */
function habitType(v: unknown): HabitType | null | undefined {
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (o.kind !== 'habit' || typeof o.times !== 'number' || !Object.keys(o).every((k) => HABIT_KEYS.has(k))) return undefined;
  if (o.seconds !== undefined && typeof o.seconds !== 'number') return undefined;
  if (o.amount !== undefined && typeof o.amount !== 'number') return undefined;
  if (o.paused !== undefined && o.paused !== true) return undefined;
  return o as HabitType;
}

/**
 * Step 40b: a habit's settings, changed from the panel's form, where the
 * habit may not be on the page: written here, as an answer is. Only a habit
 * in sight changes, to other settings or (null) to plain text; anything else
 * is refused. The page saved what it held first (main.ts), so the rev read
 * here is the newest, as `withdraw` reads its response's.
 */
export function setHabit(store: Store, req: unknown, now = Date.now()): Omit<Extract<HabitResult, { ok: true }>, 'panel'> | Extract<HabitResult, { ok: false }> {
  const r = req as { id?: unknown; type?: unknown } | null;
  if (typeof r !== 'object' || r === null || typeof r.id !== 'string' || Object.keys(r).length !== 2 || !('type' in r)) return { ok: false, reason: 'request' };
  const type = habitType(r.type);
  if (type === undefined) return { ok: false, reason: 'request' };
  const b = store.get(r.id);
  if (!b || b.deletedAt !== null || b.kind !== 'habit' || !inSight(store, b)) return { ok: false, reason: 'changed' };
  try {
    const next = store.update(b.id, b.rev, kindOf(type), now);
    return { ok: true, row: toRow({ block: next, depth: store.ancestors(next.id).length }) };
  } catch (e) {
    if (e instanceof KindError) return { ok: false, reason: 'request' };
    if (e instanceof ConflictError) return { ok: false, reason: 'changed' };
    throw e;
  }
}

/** The day `k` days before `day` (YYYY-MM-DD): calendar days, whatever the zone. */
export function daysBefore(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - k)).toISOString().slice(0, 10);
}

/**
 * Step 41: habit `id` as the bar shows it, or null when it is not a habit in
 * sight (deleted, made text, under a deleted block): its name, settings,
 * today's count, and the counts of the last BAR_DAYS days, today last.
 */
export function habitBar(store: Store, id: string, now = Date.now()): HabitBar | null {
  const b = store.get(id);
  if (!b || b.spaceId !== store.spaceId || b.deletedAt !== null || b.kind !== 'habit' || !inSight(store, b)) return null;
  const today = dayKey(now, store.timeZone() ?? systemZone());
  const first = daysBefore(today, BAR_DAYS - 1);
  const counts = habitDays(store, id, first, today);
  const days = Array.from({ length: BAR_DAYS }, (_, k) => counts.get(daysBefore(today, BAR_DAYS - 1 - k)) ?? 0);
  return { id, name: plainText(b.content).replaceAll('\n', ' '), type: { kind: 'habit', ...(b.props as Omit<HabitType, 'kind'>) }, done: days[BAR_DAYS - 1]!, today, days };
}

const DONE_KEYS = new Set(['habit', 'nudge', 'amount', 'words', 'plan']);
const planOk = (p: unknown): boolean => typeof p === 'object' && p !== null && !Array.isArray(p) && Object.keys(p).length === 2
  && typeof (p as { day?: unknown }).day === 'string' && dayOk((p as { day: string }).day) && typeof (p as { slot?: unknown }).slot === 'string' && BLOCK_ID.test((p as { slot: string }).slot);

/**
 * Step 41: 做了 on the bar: one habit log at the bottom of the page, by
 * core's `markHabit`, counted on today. Only `{ habit, nudge?, amount?, words? }`:
 * an id, a whole number (core checks its range), words up to WORDS_MAX.
 * Opened by the user, the log is theirs (`self`); step 42: on a reminder's
 * bar the page names its nudge, and the log is the reminder's, the nudge
 * answered with it in the same transaction (the nudge must be one shown for
 * this habit and not yet answered: core and the table's trigger check it).
 * A habit no longer in sight is `changed`; the row comes back for the page
 * to put at its bottom, as an answer's do. Step 47 (at acceptance): opened
 * from a slot on the timeline, the page names it (`plan: { day, slot }`,
 * never with a nudge), and the log is the plan's (core's `tickOnPlan`: only
 * today, only a habit the slot takes along; else `changed`).
 */
export function doneHabit(store: Store, req: unknown, now = Date.now()): Omit<Extract<HabitDoneResult, { ok: true }>, 'panel'> | Extract<HabitDoneResult, { ok: false }> {
  const r = req as { habit?: unknown; nudge?: unknown; amount?: unknown; words?: unknown; plan?: unknown } | null;
  if (typeof r !== 'object' || r === null || Array.isArray(r) || typeof r.habit !== 'string' || !Object.keys(r).every((k) => DONE_KEYS.has(k))
    || (r.nudge !== undefined && (typeof r.nudge !== 'string' || r.nudge.length > 64))
    || (r.amount !== undefined && !Number.isSafeInteger(r.amount))
    || (r.words !== undefined && (typeof r.words !== 'string' || r.words.length > WORDS_MAX))
    || (r.plan !== undefined && (r.nudge !== undefined || !planOk(r.plan)))) return { ok: false, reason: 'request' };
  const nudgeId = r.nudge as string | undefined;
  if (nudgeId !== undefined && openNudge(store, nudgeId) !== r.habit) return { ok: false, reason: 'request' };
  try {
    const log = store.transaction(() => {
      const plan = r.plan as { day: string; slot: string } | undefined;
      if (plan) return tickOnPlan(store, { ...plan, habit: r.habit as string, ...(r.amount !== undefined ? { amount: r.amount as number } : {}), ...(r.words !== undefined ? { words: r.words as string } : {}) }, now);
      const made = markHabit(store, r.habit as string, { by: nudgeId === undefined ? 'self' : 'reminder', now, ...(r.amount !== undefined ? { amount: r.amount as number } : {}), ...(r.words !== undefined ? { words: r.words as string } : {}) });
      if (nudgeId !== undefined) answerNudge(store, nudgeId, 'done', { log: made.id, now });
      return made;
    });
    return { ok: true, parent: null, rows: [toRow({ block: log, depth: 0 })] };
  } catch (e) {
    if (e instanceof KindError) return { ok: false, reason: 'request' };
    if (e instanceof NotFoundError || e instanceof HabitError || e instanceof PlanActError) return { ok: false, reason: 'changed' };
    throw e;
  }
}

/**
 * Step 42: 15 分钟后 or 这次不做 on a reminder's bar: `{ nudge, what }`, the
 * nudge one still waiting for its answer. Only the nudges table changes:
 * neither makes a block (ADR 0006 decision 2).
 */
export function answerBar(store: Store, req: unknown, now = Date.now()): { ok: true; nudge: string; what: 'later' | 'skipped' } | { ok: false } {
  const r = req as { nudge?: unknown; what?: unknown } | null;
  if (typeof r !== 'object' || r === null || Array.isArray(r) || Object.keys(r).some((k) => k !== 'nudge' && k !== 'what')
    || typeof r.nudge !== 'string' || r.nudge.length > 64 || (r.what !== 'later' && r.what !== 'skipped')) return { ok: false };
  if (openNudge(store, r.nudge) === null) return { ok: false };
  answerNudge(store, r.nudge, r.what, { now });
  return { ok: true, nudge: r.nudge, what: r.what };
}
