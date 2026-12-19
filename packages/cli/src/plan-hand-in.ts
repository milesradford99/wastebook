// `wb plan check|done` (step 45, ADR 0007): the JSON a plan hands in, read
// into core's PlanHandIn. Slots, items and habits are named as wb prints
// them (the endings of their ids). Everything wrong is reported at once.
import type { PlanHandIn, Problem, SlotHabit } from '@wastebook/core';

export type Lookup = (code: string) => string[]; // ids ending with code

const TOP = ['day', 'based_on', 'seen', 'from', 'agent', 'note', 'slots'];
const SLOT = ['slot', 'start', 'end', 'title', 'item', 'main', 'why', 'habits'];
const HABIT = ['habit', 'at', 'amount'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The hand-in and what could not be read. `slots` looks a code up among the
 * day's slot codes, so it is asked only once the day is read. `whole`: false
 * when it is not a hand-in at all.
 */
export function readPlan(json: string, look: { slots: (day: string) => Lookup; items: Lookup; blocks: Lookup }): { handIn: PlanHandIn; names: Map<string, string>; problems: Problem[]; whole: boolean } {
  const problems: Problem[] = [];
  const names = new Map<string, string>();
  const problem = (at: string, what: string) => problems.push({ at, what });
  const handIn: PlanHandIn = { day: '', basedOn: NaN, seen: NaN, from: '', note: '', slots: [] };
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch (e) {
    problem('json', `not JSON: ${(e as Error).message}`);
    return { handIn, names, problems, whole: false };
  }
  if (!isObject(doc)) {
    problem('json', 'one object: { "day": …, "based_on": …, "seen": …, "from": …, "note": …, "slots": […] }');
    return { handIn, names, problems, whole: false };
  }
  const unknown = (at: string, o: Record<string, unknown>, keys: string[]) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) problem(at, `no field ${k} (fields: ${keys.join(', ')})`);
  };
  unknown('json', doc, TOP);
  for (const k of ['day', 'based_on', 'seen', 'from', 'note', 'slots']) if (doc[k] === undefined) problem(k, 'missing (wb plan context prints what to give)');
  handIn.day = doc.day as string;
  handIn.basedOn = doc.based_on as number;
  handIn.seen = doc.seen as number;
  handIn.from = doc.from as string;
  handIn.note = doc.note as string;
  if (doc.agent !== undefined) handIn.agent = doc.agent as string | null;
  const one = (at: string, what: string, code: unknown, lookup: Lookup): string | undefined => {
    if (typeof code !== 'string' || code === '') return void problem(at, `${what}: a code, as wb prints it`);
    const ids = lookup(code.toLowerCase());
    if (ids.length === 0) return void problem(at, `${what}: nothing ends with ${code}`);
    if (ids.length > 1) return void problem(at, `${what}: more than one ends with ${code}; give more characters`);
    names.set(ids[0]!, code);
    return ids[0];
  };
  const slotsOf = typeof doc.day === 'string' ? look.slots(doc.day) : () => [];
  if (doc.slots !== undefined && !Array.isArray(doc.slots)) problem('slots', 'a list');
  const list = Array.isArray(doc.slots) ? doc.slots : [];
  handIn.slots = list.map((s: unknown, i: number) => {
    const at = `slots[${i}]`;
    if (!isObject(s)) { problem(at, 'an object'); return { start: '', title: '', why: '' }; }
    unknown(at, s, SLOT);
    const slot: PlanHandIn['slots'][number] = { start: s.start as string, title: s.title as string, why: s.why as string };
    if (s.end !== undefined) slot.end = s.end as string | null;
    if (s.main !== undefined) {
      if (typeof s.main !== 'boolean') problem(at, 'main: true or false');
      slot.main = s.main === true;
    }
    if (s.slot !== undefined) { const id = one(at, 'slot', s.slot, slotsOf); if (id) slot.slot = id; else slot.slot = ''; }
    if (s.item !== undefined && s.item !== null) { const id = one(at, 'item', s.item, look.items); slot.item = id ?? null; }
    if (s.habits !== undefined) {
      if (!Array.isArray(s.habits)) problem(at, 'habits: a list');
      else slot.habits = s.habits.map((x: unknown, j: number): SlotHabit => {
        const hat = `${at}.habits[${j}]`;
        if (!isObject(x)) { problem(hat, '{ "habit": <code>, "at"?: "HH:MM", "amount"?: n }'); return { habit: '' }; }
        unknown(hat, x, HABIT);
        const id = one(hat, 'habit', x.habit, look.blocks) ?? '';
        return { habit: id, ...(x.at !== undefined ? { at: x.at as string } : {}), ...(x.amount !== undefined ? { amount: x.amount as number } : {}) };
      });
    }
    return slot;
  });
  return { handIn, names, problems, whole: true };
}
