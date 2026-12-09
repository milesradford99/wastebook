// `wb review check|done` (step 20): the JSON a review hands in, read into
// core's HandIn. Items and blocks are named as wb prints them (the endings of
// their ids); a new item is '+' and any label, the same label naming the same
// new item throughout. Everything wrong is reported at once, each where it is.
import { uuidv7, type HandIn, type ItemChange, type ItemBlockChange, type Problem } from '@wastebook/core';

export type Lookup = (code: string) => string[]; // ids ending with code

const TOP = ['based_on', 'seen', 'opening', 'agent', 'items', 'blocks', 'unrelated'];
const ITEM = ['item', 'title', 'progress', 'due', 'state', 'next_step', 'merged_into', 'why'];
const BLOCK = ['item', 'block', 'role', 'why'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The hand-in, how each item and block was named, and what could not be read.
 * An entry whose codes name nothing is kept, with an empty id, so the rest
 * is still checked in place (every problem at once); `unsure` holds the items
 * one of whose block entries could not be read: whether they have a start or
 * a result is not known yet. `whole`: false when it is not a hand-in at all.
 */
export function readHandIn(json: string, items: Lookup, blocks: Lookup): { handIn: HandIn; names: Map<string, string>; problems: Problem[]; unsure: Set<string>; whole: boolean } {
  const problems: Problem[] = [];
  const names = new Map<string, string>(); // id → how the hand-in named it
  const fresh = new Map<string, string>(); // '+label' → its new id
  const problem = (at: string, what: string) => problems.push({ at, what });
  const handIn: HandIn = { basedOn: NaN, seen: NaN, items: [], blocks: [] };
  const unsure = new Set<string>();

  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch (e) {
    problem('json', `not JSON: ${(e as Error).message}`);
    return { handIn, names, problems, unsure, whole: false };
  }
  if (!isObject(doc)) {
    problem('json', 'one object: { "based_on": …, "seen": …, "items": […], "blocks": […] }');
    return { handIn, names, problems, unsure, whole: false };
  }
  const unknown = (at: string, o: Record<string, unknown>, keys: string[]) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) problem(at, `no field ${k} (fields: ${keys.join(', ')})`);
  };
  unknown('json', doc, TOP);
  if (doc.based_on === undefined) problem('based_on', 'missing: the newest version when the review began (wb items prints it; 0 for none)');
  if (doc.seen === undefined) problem('seen', 'missing: the op the review read the notes up to (wb items prints the newest)');
  handIn.basedOn = doc.based_on as number;
  handIn.seen = doc.seen as number;
  if (doc.opening !== undefined) handIn.opening = doc.opening as string | null;
  if (doc.agent !== undefined) handIn.agent = doc.agent as string | null;

  const item = (at: string, field: string, code: unknown): string | undefined => {
    if (typeof code !== 'string' || code === '' || code === '+') return void problem(at, `${field}: an item's code (wb items), or + and a label for a new one`);
    if (code.startsWith('+')) {
      let id = fresh.get(code);
      if (!id) fresh.set(code, (id = uuidv7()));
      names.set(id, code);
      return id;
    }
    const ids = items(code);
    if (ids.length === 0) return void problem(at, `${field}: no item ends with ${code}`);
    if (ids.length > 1) return void problem(at, `${field}: more than one item ends with ${code}; give more characters`);
    names.set(ids[0]!, code);
    return ids[0];
  };
  const block = (at: string, code: unknown): string | undefined => {
    if (typeof code !== 'string' || code === '') return void problem(at, `block: a block's code (wb tail, wb show)`);
    const ids = blocks(code);
    if (ids.length === 0) return void problem(at, `block: no block ends with ${code}`);
    if (ids.length > 1) return void problem(at, `block: more than one block ends with ${code}; give more characters`);
    names.set(ids[0]!, code);
    return ids[0];
  };

  const list = (field: 'items' | 'blocks'): unknown[] => {
    const v = doc[field];
    if (v === undefined) return [];
    if (!Array.isArray(v)) return problem(field, 'a list'), [];
    return v;
  };
  for (const [i, o] of list('items').entries()) {
    const at = `items[${i}]`;
    if (!isObject(o)) { problem(at, 'an object'); handIn.items!.push({ id: '', why: '' }); continue; }
    unknown(at, o, ITEM);
    const id = item(at, 'item', o.item);
    const c: ItemChange = { id: id ?? '', why: o.why as string };
    if (o.title !== undefined) c.title = o.title as string;
    if (o.progress !== undefined) c.progress = o.progress as string;
    if (o.due !== undefined) c.due = o.due as string | null;
    if (o.state !== undefined) c.state = o.state as ItemChange['state'] & string;
    if (o.next_step !== undefined) c.nextStep = o.next_step as string;
    if (o.merged_into !== undefined) {
      c.mergedInto = o.merged_into === null ? null : item(at, 'merged_into', o.merged_into) ?? null;
    }
    handIn.items!.push(c);
  }
  for (const [i, o] of list('blocks').entries()) {
    const at = `blocks[${i}]`;
    if (!isObject(o)) { problem(at, 'an object'); handIn.blocks!.push({ item: '', block: '', role: null, why: '' }); continue; }
    unknown(at, o, BLOCK);
    const it = item(at, 'item', o.item);
    const b = block(at, o.block);
    if (o.role === undefined) problem(at, 'role: start, mention or result, or null to take the block off');
    const c: ItemBlockChange = { item: it ?? '', block: b ?? '', role: (o.role ?? null) as ItemBlockChange['role'], why: o.why as string };
    if (it && (!b || o.role === undefined)) unsure.add(it);
    handIn.blocks!.push(c);
  }
  // Step 25, second round: wb always checks that every block read is
  // accounted for, so a hand-in without the list has it empty.
  handIn.unrelated = [];
  const un = doc.unrelated;
  if (un !== undefined && !Array.isArray(un)) problem('unrelated', 'a list of block codes');
  else for (const [i, code] of (un ?? []).entries()) {
    const b = block(`unrelated[${i}]`, code);
    if (b) handIn.unrelated.push(b);
  }
  return { handIn, names, problems, unsure, whole: true };
}
