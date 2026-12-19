// A day's plan (ADR 0007). Step 45: an agent hands in a version of one day's
// plan, every slot of it, and it is written whole or not at all, like a
// review of the panel. `checkPlan` is the one check (`handInPlan` runs it
// again inside the transaction); the triggers of migration 15 hold each
// row's shape, this holds how a version fits the day and the one before.
import { uuidv7 } from './ids.ts';
import { dayKey, clockTime, dayOk, systemZone } from './time.ts';
import { PLAN_TIME, HABIT_AMOUNT_MAX } from './kind.ts';
import { inSight } from './words.ts';
import { lastLseq, shown, versions, type Problem } from './review.ts';
import type { Block, Store } from './store.ts';
import { text } from './content.ts';
import { markHabit } from './habits.ts';

/** A habit a slot takes along: the habit block, and maybe when (16:25) and how much (×10). */
export type SlotHabit = { habit: string; at?: string; amount?: number };

/** One slot of a version, as stored. `end` null: "later"; earlier than `start`: past midnight, on the day it starts. */
export type PlanSlot = { slot: string; start: string; end: string | null; title: string; item: string | null; main: boolean; why: string; habits: SlotHabit[] };

/** One version of a day's plan, as stored. */
export type Plan = { id: string; day: string; n: number; basedOn: number | null; seen: number; from: string; agent: string | null; note: string; madeAt: number };

/**
 * What an agent hands in: the day, the version it changed (0: none yet), how
 * far it read the notes, the time it plans from, its note, and every slot.
 * A slot with `slot` keeps that slot's code (one of the version it changed);
 * without, it is a new slot.
 */
export type PlanHandIn = {
  day: string;
  basedOn: number;
  seen: number;
  from: string;
  agent?: string | null;
  note: string;
  slots: { slot?: string; start: string; end?: string | null; title: string; item?: string | null; main?: boolean; why: string; habits?: SlotHabit[] }[];
};

export class PlanError extends Error {
  readonly problems: Problem[];
  /** True when the only trouble is that another version came in since based_on: plan again from it. */
  readonly stale: boolean;
  constructor(problems: Problem[]) {
    super(problems.map((p) => `${p.at}: ${p.what}`).join('\n'));
    this.name = 'PlanError';
    this.problems = problems;
    this.stale = problems.length > 0 && problems.every((p) => p.at === 'based_on');
  }
}

/** Minutes from the day's start. */
export const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Where a slot runs, in minutes from its day's start: past midnight, its end is the next day's (over 1440); "later", its end is its start. */
export function span(s: Pick<PlanSlot, 'start' | 'end'>): [number, number] {
  const a = minutes(s.start);
  if (s.end === null) return [a, a];
  const b = minutes(s.end);
  return [a, b <= a ? b + 1440 : b];
}

const row = (r: Record<string, unknown>): PlanSlot => ({
  slot: r.slot as string, start: r.start_time as string, end: (r.end_time as string | null) ?? null, title: r.title as string,
  item: (r.item as string | null) ?? null, main: r.main === 1, why: r.why as string, habits: JSON.parse(r.habits as string) as SlotHabit[],
});
const planRow = (r: Record<string, unknown>): Plan => ({
  id: r.id as string, day: r.day as string, n: r.n as number, basedOn: (r.based_on as number | null) ?? null, seen: r.seen as number,
  from: r.from_time as string, agent: (r.agent as string | null) ?? null, note: r.note as string, madeAt: r.made_at as number,
});

/** Every version of a day's plan, newest first, with how many slots each has. */
export function planVersions(store: Store, day: string): (Plan & { slots: number })[] {
  return (store.db.prepare('SELECT * FROM plans WHERE space_id = ? AND day = ? ORDER BY n DESC').all(store.spaceId, day) as Record<string, unknown>[])
    .map((r) => ({ ...planRow(r), slots: r.slots as number }));
}

/** A version of a day's plan (the newest when `n` is left out) and its slots, by start; null when there is none. */
export function planOf(store: Store, day: string, n?: number): { plan: Plan; slots: PlanSlot[] } | null {
  const r = (n === undefined
    ? store.db.prepare('SELECT * FROM plans WHERE space_id = ? AND day = ? ORDER BY n DESC LIMIT 1').get(store.spaceId, day)
    : store.db.prepare('SELECT * FROM plans WHERE space_id = ? AND day = ? AND n = ?').get(store.spaceId, day, n)) as Record<string, unknown> | undefined;
  if (!r) return null;
  const slots = (store.db.prepare('SELECT * FROM plan_slots WHERE plan = ?').all(r.id as string) as Record<string, unknown>[]).map(row);
  slots.sort((a, b) => span(a)[0] - span(b)[0] || span(a)[1] - span(b)[1]);
  return { plan: planRow(r), slots };
}

/** The version of a plan by its id (a slot block names one), or null. */
export function planById(store: Store, id: string): Plan | null {
  const r = store.db.prepare('SELECT * FROM plans WHERE id = ? AND space_id = ?').get(id, store.spaceId) as Record<string, unknown> | undefined;
  return r ? planRow(r) : null;
}

/** Every slot code a day's plans have used, oldest first: what a hand-in may name. */
export function slotCodes(store: Store, day: string): string[] {
  return (store.db.prepare(`SELECT DISTINCT s.slot AS slot FROM plan_slots s JOIN plans p ON p.id = s.plan
    WHERE p.space_id = ? AND p.day = ? ORDER BY s.slot`).all(store.spaceId, day) as { slot: string }[]).map((r) => r.slot);
}

/** How to name things in problems: the codes wb prints. */
export type PlanNaming = { slot?: (id: string) => string; item?: (id: string) => string; block?: (id: string) => string };

const sameSlot = (a: PlanSlot, b: PlanSlot) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Check a hand-in against the store as it is now: every problem at once, and
 * the version it would write. Nothing is written.
 *
 * - The day is a day, not before today (in the notes' zone): a day gone by is
 *   only looked at. `based_on` is that day's newest version (0: none yet):
 *   another one came in since, and it is refused, never merged.
 * - `from` is HH:MM. Every slot of the version it changed that starts before
 *   `from` is kept: one that ends by `from` exactly as it was (what is past
 *   is not written again); one that runs over `from` may change only its
 *   end, not before `from`. A new slot starts at `from` or after.
 * - Each slot: start and end HH:MM (end left out or null: "later", only the
 *   last slot), not the same; a title of one line, a why; an item open on
 *   the panel; habits that are habits in sight and not paused, each once,
 *   with `at` HH:MM and `amount` 1 to 9999 if given. A slot's code is one of
 *   that day's, once. No two slots overlap. One main slot at most.
 * - A note: what this version thinks, and what it left out today and why.
 */
export function checkPlan(store: Store, h: PlanHandIn, opts: { now?: number; naming?: PlanNaming } = {}): { problems: Problem[]; plan: Omit<Plan, 'id' | 'madeAt'>; slots: PlanSlot[] } {
  const now = opts.now ?? Date.now();
  const zone = store.timeZone() ?? systemZone();
  const name = { slot: opts.naming?.slot ?? ((id: string) => id.slice(-6)), item: opts.naming?.item ?? ((id: string) => id.slice(-6)), block: opts.naming?.block ?? ((id: string) => id.slice(-6)) };
  const problems: Problem[] = [];
  const problem = (at: string, what: string) => problems.push({ at, what });
  const slots: PlanSlot[] = [];
  const plan = { day: h.day, n: 0, basedOn: null as number | null, seen: h.seen, from: h.from, agent: h.agent ?? null, note: typeof h.note === 'string' ? h.note.trim() : '' };

  if (!dayOk(h.day)) problem('day', 'a day, YYYY-MM-DD');
  else if (h.day < dayKey(now, zone)) problem('day', `${h.day} has gone by: a past day's plan is only looked at`);
  const newest = dayOk(h.day) ? planOf(store, h.day) : null;
  const top = newest?.plan.n ?? 0;
  if (!Number.isInteger(h.basedOn) || h.basedOn !== top) {
    problem('based_on', top === 0
      ? `no plan for ${h.day} yet: based_on 0`
      : `version ${top} of ${h.day} is the newest${Number.isInteger(h.basedOn) && h.basedOn < top ? ' (it came in after you read the plan): read it (wb plan) and plan again from it' : ''}`);
  }
  plan.n = top + 1;
  plan.basedOn = top === 0 ? null : top;
  if (!Number.isInteger(h.seen) || h.seen < 0 || h.seen > lastLseq(store)) problem('seen', `the #op the plan read the notes up to, 0 to ${lastLseq(store)}`);
  const fromOk = typeof h.from === 'string' && PLAN_TIME.test(h.from);
  if (!fromOk) problem('from', 'the time it plans from, HH:MM (now, or later)');
  if (plan.note === '') problem('note', 'what this version thinks, and what it leaves out today and why');
  if (!Array.isArray(h.slots)) { problem('slots', 'a list'); return { problems, plan, slots }; }

  const before = newest !== null && h.basedOn === top ? newest.slots : [];
  const codes = new Set(dayOk(h.day) ? slotCodes(store, h.day) : []);
  const items = shown(store, versions(store)[0]?.n ?? 0).items;
  const seen = new Set<string>();
  let mains = 0;
  h.slots.forEach((s, i) => {
    const at = `slots[${i}]`;
    const okTime = (t: unknown) => typeof t === 'string' && PLAN_TIME.test(t);
    if (!okTime(s.start)) problem(at, 'start: HH:MM');
    const end = s.end ?? null;
    if (end !== null && !okTime(end)) problem(at, 'end: HH:MM, or null for "later"');
    if (end !== null && end === s.start) problem(at, 'end: the same as start');
    if (end === null && i !== h.slots.length - 1) problem(at, 'end: only the last slot may run till "later"');
    const title = typeof s.title === 'string' ? s.title.trim() : '';
    if (title === '' || title.includes('\n')) problem(at, 'title: one line, what to do');
    const why = typeof s.why === 'string' ? s.why.trim() : '';
    if (why === '') problem(at, 'why: what it rests on (an item, the user\'s words, or a fact of today)');
    const id = s.slot ?? uuidv7(now + i);
    if (s.slot !== undefined) {
      if (!codes.has(s.slot)) problem(at, `slot: ${name.slot(s.slot)} is not one of ${h.day}'s slots; leave it out for a new one`);
      if (seen.has(s.slot)) problem(at, `slot: ${name.slot(s.slot)} twice`);
      seen.add(s.slot);
    }
    const item = s.item ?? null;
    if (item !== null && items.get(item)?.state !== 'open') problem(at, `item: ${name.item(item)} is not open on the panel (wb items)`);
    if (s.main === true && ++mains === 2) problem(at, 'main: one slot at most is the most important');
    const habits: SlotHabit[] = [];
    const takes = new Set<string>();
    if (s.habits !== undefined && !Array.isArray(s.habits)) problem(at, 'habits: a list');
    for (const [j, x] of (Array.isArray(s.habits) ? s.habits : []).entries()) {
      const hat = `${at}.habits[${j}]`;
      const b = typeof x?.habit === 'string' ? store.get(x.habit) : undefined;
      if (!inSight(store, b) || b.kind !== 'habit') { problem(hat, `habit: ${typeof x?.habit === 'string' ? name.block(x.habit) : '?'} is not a habit (wb habits)`); continue; }
      if (b.props.paused) problem(hat, `habit: ${name.block(b.id)} is paused`);
      if (takes.has(b.id)) problem(hat, `habit: ${name.block(b.id)} twice in this slot`);
      takes.add(b.id);
      if (x.at !== undefined && !okTime(x.at)) problem(hat, 'at: HH:MM');
      if (x.amount !== undefined && !(Number.isInteger(x.amount) && x.amount >= 1 && x.amount <= HABIT_AMOUNT_MAX)) problem(hat, `amount: 1 to ${HABIT_AMOUNT_MAX}`);
      habits.push({ habit: b.id, ...(x.at !== undefined ? { at: x.at } : {}), ...(x.amount !== undefined ? { amount: x.amount } : {}) });
    }
    if (okTime(s.start) && (end === null || okTime(end))) slots.push({ slot: id, start: s.start, end, title, item, main: s.main === true, why, habits });
  });
  if (problems.some((p) => p.at.startsWith('slots['))) return { problems, plan, slots };

  // No two overlap.
  const byStart = [...slots].sort((a, b) => span(a)[0] - span(b)[0]);
  for (let k = 1; k < byStart.length; k++) {
    const [a, b] = [byStart[k - 1]!, byStart[k]!];
    if (span(b)[0] < span(a)[1]) problem(`slots[${slots.indexOf(b)}]`, `${b.start}: overlaps ${a.start}–${a.end ?? ''} ${a.title}`);
  }
  // What is past stays as it was; a new slot starts at from or after.
  // (Built on a version that is not the newest: that alone is said, so the plan is made again from the newest.)
  if (fromOk && h.basedOn === top) {
    const f = minutes(h.from);
    for (const old of before) {
      const [a, b] = span(old);
      if (a >= f) continue;
      const kept = slots.find((s) => s.slot === old.slot);
      if (!kept) { problem('slots', `${old.start}–${old.end ?? ''} ${old.title} (${name.slot(old.slot)}) starts before from ${h.from}: keep it`); continue; }
      const at = `slots[${slots.indexOf(kept)}]`;
      if (b <= f && !sameSlot(kept, old)) problem(at, `${name.slot(old.slot)} ended before from ${h.from}: copy it as it was`);
      if (b > f) {
        if (!sameSlot({ ...kept, end: old.end }, old)) problem(at, `${name.slot(old.slot)} began before from ${h.from}: only its end may change`);
        else if (span(kept)[1] < f) problem(at, `end: not before from ${h.from}`);
      }
    }
    for (const [i, s] of slots.entries()) {
      const was = before.find((o) => o.slot === s.slot);
      if (span(s)[0] < f && !(was && span(was)[0] < f)) problem(`slots[${i}]`, `start: ${s.start} is before from ${h.from}; only slots already there may`);
    }
  }
  return { problems, plan, slots };
}

/** Hand a version in: checked again inside one transaction, then written whole (PlanError if not). */
export function handInPlan(store: Store, h: PlanHandIn, opts: { now?: number; naming?: PlanNaming } = {}): { plan: Plan; slots: PlanSlot[] } {
  const now = opts.now ?? Date.now();
  return store.transaction(() => {
    const c = checkPlan(store, h, { ...opts, now });
    if (c.problems.length > 0) throw new PlanError(c.problems);
    const id = uuidv7(now);
    store.db.prepare(`INSERT INTO plans (id, space_id, day, n, based_on, seen, from_time, agent, note, slots, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, store.spaceId, c.plan.day, c.plan.n, c.plan.basedOn, c.plan.seen, c.plan.from, c.plan.agent, c.plan.note, c.slots.length, now);
    const ins = store.db.prepare(`INSERT INTO plan_slots (plan, slot, start_time, end_time, title, item, main, why, habits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const s of c.slots) ins.run(id, s.slot, s.start, s.end, s.title, s.item, s.main ? 1 : 0, s.why, JSON.stringify(s.habits));
    return planOf(store, c.plan.day, c.plan.n)!;
  });
}

/** The time of day in the notes' zone, HH:MM. */
export const nowHM = (store: Store, now: number = Date.now()): string => clockTime(now, store.timeZone() ?? systemZone());

/**
 * What the user said about a day's plan (step 45): each live slot block of
 * that day, oldest first, with the slot it is about (null: the whole day)
 * and the live blocks under it, in page order. Read through the index
 * `blocks_plan_slots`, never the page.
 */
export function said(store: Store, day: string): { block: Block; slot: string | null; words: Block[] }[] {
  const ids = (store.db.prepare(`SELECT id FROM blocks WHERE space_id = ? AND kind = 'plan_slot' AND json_extract(props, '$.day') = ?
    AND deleted_at IS NULL ORDER BY created_at, id`).all(store.spaceId, day) as { id: string }[]).map((r) => r.id);
  return ids.map((id) => {
    const block = store.get(id)!;
    const words = store.outline([block], { insideFolded: true }).slice(1).map((r) => r.block);
    return { block, slot: block.props.slot ?? null, words };
  });
}

/**
 * The slots of a day the user said something about (step 46; step 49 reads
 * it too): a slot block of that slot with a live block under it that has
 * words, or a habit the slot takes along ticked on the timeline that day
 * (a log `by: 'plan'`). A log does not say which slot it was ticked in, so
 * a habit two slots take along answers both.
 */
export function answeredSlots(store: Store, day: string, slots: PlanSlot[]): Set<string> {
  const out = new Set<string>();
  for (const w of said(store, day)) if (w.slot !== null && w.words.some((b) => b.content.runs.some((r) => r.t.trim() !== ''))) out.add(w.slot);
  const ticked = new Set((store.db.prepare(`SELECT DISTINCT json_extract(props, '$.habit') AS h FROM blocks WHERE space_id = ? AND kind = 'habit_log'
    AND deleted_at IS NULL AND json_extract(props, '$.by') = 'plan' AND json_extract(props, '$.day') = ?`).all(store.spaceId, day) as { h: string }[]).map((r) => r.h));
  for (const s of slots) if (s.habits.some((x) => ticked.has(x.habit))) out.add(s.slot);
  return out;
}

/** The day `n` days before `day` (YYYY-MM-DD; negative: after). */
export const daysBefore = (day: string, n: number): string => new Date(Date.parse(day + 'T00:00:00Z') - n * 86_400_000).toISOString().slice(0, 10);

/** A day for the hours the user keeps starts at 04:00: a block at 01:30 is the night before's, not the morning's. */
export const NIGHT_ENDS = 4 * 60;

/**
 * The numbers a planner is given (step 46, ADR 0007 decision 7, part 5),
 * worked out here, never by a model, over the 14 days before `day`:
 * the median time of each day's first and last top-level block (days for
 * this start at 04:00), how many days had a plan, and how many slots that
 * had ended the user answered (a word or a tick).
 */
export function planNumbers(store: Store, day: string, now: number = Date.now()): { days: number; written: number; first: string | null; last: string | null; planned: number; slots: number; answered: number } {
  const zone = store.timeZone() ?? systemZone();
  const from = daysBefore(day, 14);
  const byDay = new Map<string, number[]>();
  for (const t of store.topTimes()) {
    const m = minutes(clockTime(t.createdAt, zone));
    const d = m < NIGHT_ENDS ? daysBefore(dayKey(t.createdAt, zone), 1) : dayKey(t.createdAt, zone);
    if (d < from || d >= day) continue;
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(m < NIGHT_ENDS ? m + 1440 : m);
  }
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length === 0 ? null : s[Math.floor((s.length - 1) / 2)]!; };
  const hm = (m: number | null) => m === null ? null : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const firsts = [...byDay.values()].map((xs) => Math.min(...xs));
  const lasts = [...byDay.values()].map((xs) => Math.max(...xs));
  let planned = 0, slots = 0, answered = 0;
  const today = dayKey(now, zone);
  const at = minutes(clockTime(now, zone));
  for (let i = 1; i <= 14; i++) {
    const d = daysBefore(day, i);
    const p = planOf(store, d);
    if (!p) continue;
    planned++;
    const ended = p.slots.filter((s) => d < today || (d === today && s.end !== null && span(s)[1] <= at));
    const yes = answeredSlots(store, d, ended);
    slots += ended.length;
    answered += ended.filter((s) => yes.has(s.slot)).length;
  }
  return { days: 14, written: byDay.size, first: hm(median(firsts)), last: hm(median(lasts)), planned, slots, answered };
}

/** Why a word or a tick on the timeline was not written (step 48): no such slot in the day's newest version; a day it cannot be (gone by, or not today for a tick); no words; not a habit the slot takes along. */
export class PlanActError extends Error {
  readonly reason: 'slot' | 'day' | 'words' | 'habit';
  constructor(reason: PlanActError['reason'], why: string) {
    super(why);
    this.name = 'PlanActError';
    this.reason = reason;
  }
}

/** A day as a whole-day slot block says it: 12 月 19 日这一天. */
export const dayWords = (day: string): string => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日这一天`;

/**
 * 写一句 on the timeline (step 48, ADR 0007 decision 4): the user's words on
 * a slot of the day's newest version (or the whole day, `slot` null), as
 * an item's 写一句 is: under the slot block at the bottom of the page if it
 * is this slot's (top level, `tail(1)`), else a new slot block at the
 * bottom (its words the slot's title, or the day; its time copied; the
 * version they were looking at), then the words under it, in one
 * transaction. Not for a day gone by.
 */
export function sayOnPlan(store: Store, r: { day: string; slot: string | null; words: string }, now: number = Date.now()): { made: boolean; slotBlock: Block; block: Block } {
  return store.transaction(() => {
    const words = r.words.trim();
    if (words === '') throw new PlanActError('words', 'no words');
    const zone = store.timeZone() ?? systemZone();
    if (!dayOk(r.day) || r.day < dayKey(now, zone)) throw new PlanActError('day', `${r.day} has gone by`);
    const p = planOf(store, r.day);
    if (!p) throw new PlanActError('slot', `no plan for ${r.day}`);
    const slot = r.slot === null ? null : p.slots.find((s) => s.slot === r.slot);
    if (slot === undefined) throw new PlanActError('slot', `no slot ${r.slot} in ${r.day}'s plan`);
    const last = store.tail(1)[0];
    const mine = last && last.kind === 'plan_slot' && last.deletedAt === null && last.props.day === r.day && (last.props.slot ?? null) === r.slot;
    const slotBlock = mine ? last : store.add(text(slot ? slot.title : dayWords(r.day)), {
      kind: 'plan_slot', now,
      props: slot ? { day: r.day, slot: slot.slot, plan: p.plan.id, time: `${slot.start}–${slot.end ?? ''}` } : { day: r.day, plan: p.plan.id },
    });
    const block = store.add(text(words), { parent: slotBlock.id, now });
    return { made: !mine, slotBlock, block };
  });
}

/**
 * A habit a slot takes along, done from the timeline (step 48, ADR 0007
 * decision 5; at acceptance, through the habit bar as everywhere else): a
 * log `by: 'plan'`, as much as said on the bar, else as the slot says, else
 * the habit's usual, with the words said on the bar. Only today, and only a habit the slot (of today's newest
 * version) takes along.
 */
export function tickOnPlan(store: Store, r: { day: string; slot: string; habit: string; amount?: number; words?: string }, now: number = Date.now()): Block {
  const zone = store.timeZone() ?? systemZone();
  if (r.day !== dayKey(now, zone)) throw new PlanActError('day', 'only today\'s plan is ticked');
  const slot = planOf(store, r.day)?.slots.find((s) => s.slot === r.slot);
  if (!slot) throw new PlanActError('slot', `no slot ${r.slot} in today's plan`);
  const take = slot.habits.find((x) => x.habit === r.habit);
  if (!take) throw new PlanActError('habit', 'not a habit this slot takes along');
  const h = store.get(r.habit);
  const amount = r.amount ?? take.amount ?? h?.props.amount; // as said on the bar, else the slot's, else the habit's
  return markHabit(store, r.habit, { by: 'plan', now, ...(amount !== undefined ? { amount } : {}), ...(r.words !== undefined ? { words: r.words } : {}) });
}

/** Every day that has a plan, oldest first (the timeline's ‹ and ›). */
export function planDays(store: Store): string[] {
  return (store.db.prepare('SELECT DISTINCT day FROM plans WHERE space_id = ? ORDER BY day').all(store.spaceId) as { day: string }[]).map((r) => r.day);
}

/** How many times each habit was ticked on the timeline on `day` (logs `by: 'plan'`, live). */
export function planTicks(store: Store, day: string): Map<string, number> {
  const rows = store.db.prepare(`SELECT json_extract(props, '$.habit') AS h, count(*) AS n FROM blocks WHERE space_id = ? AND kind = 'habit_log'
    AND deleted_at IS NULL AND json_extract(props, '$.by') = 'plan' AND json_extract(props, '$.day') = ? GROUP BY h`).all(store.spaceId, day) as { h: string; n: number }[];
  return new Map(rows.map((r) => [r.h, r.n]));
}

/** How long after a slot ends with no word and no tick its plan's habits may be nudged again (ADR 0007 decision 6). */
export const QUIET_GRACE = 60;

/**
 * The habits reminders leave alone now (step 49, ADR 0007 decision 6): the
 * ones today's newest plan takes along, while the user follows it. They stop
 * following it when a slot ended QUIET_GRACE minutes ago with no word and no
 * tick (`answeredSlots`); a word on the plan or a tick after that moment
 * (the latest such moment) follows it again. Empty with no plan today, or
 * when not followed. Worked out each time, never stored: nothing is written
 * for a reminder left alone.
 */
export function quietHabits(store: Store, now: number = Date.now()): Set<string> {
  const zone = store.timeZone() ?? systemZone();
  const day = dayKey(now, zone);
  const p = planOf(store, day);
  if (!p) return new Set();
  const habits = new Set(p.slots.flatMap((s) => s.habits.map((h) => h.habit)));
  if (habits.size === 0) return habits;
  const at = minutes(clockTime(now, zone));
  const answered = answeredSlots(store, day, p.slots);
  const dayStart = now - at * 60_000; // this day's 00:00, near enough: minutes from it
  let lapsed = -Infinity;
  for (const s of p.slots) {
    if (s.end === null || answered.has(s.slot)) continue;
    const back = span(s)[1] + QUIET_GRACE;
    if (back <= at) lapsed = Math.max(lapsed, dayStart + back * 60_000);
  }
  if (lapsed === -Infinity) return habits;
  let last = -Infinity; // the newest word on the plan, or tick on it, today
  for (const w of said(store, day)) for (const b of w.words) if (b.content.runs.some((r) => r.t.trim() !== '')) last = Math.max(last, b.createdAt);
  const tick = store.db.prepare(`SELECT max(created_at) AS t FROM blocks WHERE space_id = ? AND kind = 'habit_log' AND deleted_at IS NULL
    AND json_extract(props, '$.by') = 'plan' AND json_extract(props, '$.day') = ?`).get(store.spaceId, day) as { t: number | null };
  if (tick.t !== null) last = Math.max(last, tick.t);
  return last >= lapsed ? habits : new Set();
}
