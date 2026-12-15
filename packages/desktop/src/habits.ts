// Habits as the page shows them (step 40, ADR 0006): for the habit blocks on
// the page, and the habits its done-records name, each one's name and how many
// times it was done today, in the notes' zone. Plain values only cross.
import { ConflictError, dayKey, habitDays, inSight, KindError, plainText, systemZone, type Store } from '@wastebook/core';
import { kindOf, toRow } from './page.ts';
import type { HabitInfo, HabitResult, HabitType } from './rows.ts';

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
