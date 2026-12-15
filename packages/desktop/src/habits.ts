// Habits as the page shows them (step 40, ADR 0006): for the habit blocks on
// the page, and the habits its done-records name, each one's name and how many
// times it was done today, in the notes' zone. Plain values only cross.
import { dayKey, habitDays, plainText, systemZone, type Store } from '@wastebook/core';
import type { HabitInfo } from './rows.ts';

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
