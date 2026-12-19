// A day's plan in the window (steps 47 and 48, ADR 0007): what the
// timeline shows of a day, read from core's plan tables and the user's slot
// blocks; 写一句 and a habit ticked, written through core; and the watch
// that tells the page a new version came in (`plan:changed`).
import { BLOCK_ID, dayKey, dayOk, nowHM, planDays, planOf, planTicks, plainText, PlanActError, said, sayOnPlan, systemZone, tickOnPlan, type Store } from '@wastebook/core';
import { toRow } from './page.ts';
import { itemTitles } from './panel.ts';
import { WORDS_MAX, type DayPlan, type DaySaid, type DaySlot, type PlanActResult } from './rows.ts';

const hasWords = (b: { content: { runs: { t: string }[] } }) => b.content.runs.some((r) => r.t.trim() !== '');

/** The day `day` as the timeline shows it (today when left out). */
export function readDay(store: Store, day?: string, now = Date.now()): DayPlan {
  const today = dayKey(now, store.timeZone() ?? systemZone());
  const d = day ?? today;
  const days = planDays(store);
  const p = planOf(store, d);
  if (!p) return { day: d, today, now: nowHM(store, now), days, plan: null, slots: [], said: [] };
  const words = new Map<string | null, DaySaid[]>();
  for (const w of said(store, d)) {
    const list = words.get(w.slot) ?? [];
    for (const b of w.words.filter(hasWords)) list.push({ id: b.id, words: plainText(b.content).replaceAll('\n', ' '), at: b.createdAt });
    words.set(w.slot, list);
  }
  for (const list of words.values()) list.sort((x, y) => x.at - y.at);
  const ticks = planTicks(store, d);
  const seen = new Map<string, number>(); // how many slots so far take each habit along
  const titles = new Map(itemTitles(store, p.slots.flatMap((s) => (s.item ? [s.item] : []))));
  const slots: DaySlot[] = p.slots.map((s) => ({
    slot: s.slot, start: s.start, end: s.end, title: s.title, main: s.main, why: s.why,
    item: s.item ? { id: s.item, title: titles.get(s.item) ?? '' } : null,
    habits: s.habits.map((h) => {
      const k = (seen.get(h.habit) ?? 0) + 1;
      seen.set(h.habit, k);
      const b = store.get(h.habit);
      return { habit: h.habit, name: b ? plainText(b.content).replaceAll('\n', ' ') : '', ...(h.at ? { at: h.at } : {}), ...(h.amount !== undefined ? { amount: h.amount } : {}), ticked: (ticks.get(h.habit) ?? 0) >= k };
    }),
    said: words.get(s.slot) ?? [],
  }));
  return { day: d, today, now: nowHM(store, now), days, plan: { n: p.plan.n, madeAt: p.plan.madeAt, note: p.plan.note, from: p.plan.from }, slots, said: words.get(null) ?? [] };
}

/** A day the page asked for: YYYY-MM-DD, or nothing (today). */
export function parseDay(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !dayOk(v)) throw new Error('plan: expected a day');
  return v;
}

const id = (v: unknown): v is string => typeof v === 'string' && BLOCK_ID.test(v);
const only = (r: Record<string, unknown>, ...k: string[]) => Object.keys(r).length === k.length && k.every((x) => x in r);

/**
 * 写一句 (step 48): `{ day, slot, words }`, slot a code or null (the whole
 * day), words at most WORDS_MAX. The rows it put at the bottom of the page:
 * a new slot block and the words under it (`parent` null), or the words
 * under the slot block already at the bottom (`parent` its id).
 */
export function sayOnDay(store: Store, req: unknown, now = Date.now()): Omit<Extract<PlanActResult, { ok: true }>, 'panel' | 'day'> | Extract<PlanActResult, { ok: false }> {
  const r = req as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null || Array.isArray(r) || !only(r, 'day', 'slot', 'words') || typeof r.day !== 'string' || !dayOk(r.day)
    || !(r.slot === null || id(r.slot)) || typeof r.words !== 'string' || r.words.length > WORDS_MAX) return { ok: false, reason: 'request' };
  try {
    const w = sayOnPlan(store, { day: r.day, slot: r.slot as string | null, words: r.words }, now);
    return w.made
      ? { ok: true, parent: null, rows: [toRow({ block: w.slotBlock, depth: 0 }), toRow({ block: w.block, depth: 1 })] }
      : { ok: true, parent: w.slotBlock.id, rows: [toRow({ block: w.block, depth: 1 })] };
  } catch (e) {
    if (e instanceof PlanActError) return { ok: false, reason: e.reason };
    throw e;
  }
}

/** A habit ticked on the timeline (step 48): `{ day, slot, habit }`. The log it put at the bottom of the page. */
export function tickOnDay(store: Store, req: unknown, now = Date.now()): Omit<Extract<PlanActResult, { ok: true }>, 'panel' | 'day'> | Extract<PlanActResult, { ok: false }> {
  const r = req as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null || Array.isArray(r) || !only(r, 'day', 'slot', 'habit') || typeof r.day !== 'string' || !dayOk(r.day)
    || !id(r.slot) || !id(r.habit)) return { ok: false, reason: 'request' };
  try {
    return { ok: true, parent: null, rows: [toRow({ block: tickOnPlan(store, { day: r.day, slot: r.slot, habit: r.habit }, now), depth: 0 })] };
  } catch (e) {
    if (e instanceof PlanActError) return { ok: false, reason: e.reason };
    if ((e as Error).name === 'NotFoundError' || (e as Error).name === 'HabitError') return { ok: false, reason: 'habit' };
    throw e;
  }
}

/**
 * Tells the page when what the timeline shows may have changed: a new
 * version handed in (through wb, by an agent), a new day, or the notes
 * changed (words under a slot block, a tick), the last only once a look
 * found no new op (as `watchPanel`: never between keystrokes). Two indexed
 * lookups a look.
 */
export function watchPlan(store: Store, send: () => void, every = 2000): { stop(): void } {
  const look = () => ({
    p: (store.db.prepare('SELECT count(*) AS n FROM plans WHERE space_id = ?').get(store.spaceId) as { n: number }).n,
    l: (store.db.prepare('SELECT coalesce(max(lseq), 0) AS l FROM ops WHERE space_id = ?').get(store.spaceId) as { l: number }).l,
    day: dayKey(Date.now(), store.timeZone() ?? systemZone()),
  });
  let sent = look();
  let typing = -1;
  const tick = () => {
    const m = look();
    if (m.p === sent.p && m.day === sent.day) {
      if (m.l === sent.l) return;
      if (m.l !== typing) { typing = m.l; return; }
    }
    sent = m;
    typing = -1;
    send();
  };
  const timer = setInterval(() => { try { tick(); } catch { /* closing */ } }, every);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
