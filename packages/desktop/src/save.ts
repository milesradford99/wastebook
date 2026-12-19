// Main-process side of saving: check what the page sent, then apply it in one
// transaction. Each change runs on its own inside it (a savepoint), so a block
// changed elsewhere fails alone and everything else is still written.
import { ConflictError, CycleError, NotFoundError, text, type Content, type Place, type Store } from '@wastebook/core';
import type { BlockType, Ref, Run, SaveBatch, SaveOp, SaveResult, WirePlace } from './rows.ts';
import { kindOf } from './page.ts';
import { parseRuns, parseType } from './renderer/doc.ts';

type Failure = 'conflict' | 'gone' | 'cycle';
class Gone extends Error {}

/** The page is not trusted to send well-formed data: anything else is refused before a write. */
export function parseBatch(x: unknown): SaveBatch {
  const bad = (why: string): never => { throw new Error(`save: ${why}`); };
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const str = (v: unknown, what: string): string => (typeof v === 'string' && v.length <= 100_000 ? v : bad(`${what} must be a string`));
  const rev = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 1 ? (v as number) : bad('rev must be a positive integer'));
  const place = (v: unknown): WirePlace => {
    if (!isObj(v)) return bad('place must be an object');
    if ('after' in v) return { after: str(v.after, 'after') };
    if ('before' in v) return { before: str(v.before, 'before') };
    if ('parent' in v) return { parent: v.parent === null ? null : str(v.parent, 'parent') };
    return bad('place needs after, before or parent');
  };
  // A block type (step 16c): null is plain text; anything not a known type is refused.
  const type = (v: unknown): BlockType | null => {
    if (v === null) return null;
    const t = parseType(v);
    return t ?? bad('type must be a heading (level 1-3), a todo (done) or a quote');
  };
  // Marks on the text (step 16d): runs whose texts joined are the text, with known marks.
  const runs = (v: unknown, t: string): Run[] | undefined => {
    const r = parseRuns(v, t);
    return r === null ? bad('runs must be the text, in runs with known marks') : r;
  };
  if (!isObj(x) || !Array.isArray(x.ops)) return bad('expected { ops: [...] }');
  if (x.ops.length > 10_000) bad('too many ops');
  const ops = x.ops.map((o: unknown): SaveOp => {
    if (!isObj(o)) return bad('op must be an object');
    switch (o.kind) {
      case 'add': {
        const key = str(o.key, 'key');
        if (!/^new:\d+$/.test(key)) bad('key must look like new:<n>');
        const add: SaveOp = { kind: 'add', key, text: str(o.text, 'text'), place: place(o.place) };
        if (o.runs !== undefined) { const r = runs(o.runs, add.text); if (r) add.runs = r; }
        if (o.type !== undefined) { const t = type(o.type); if (t === null) bad('a new block\'s type is a type or absent'); add.type = t!; }
        // Step 19: item blocks and responses are made on the panel (step 23), never by the page's own editing.
        if (add.type?.kind === 'item' || add.type?.kind === 'response') bad('an item block or a response is not made on the page');
        // Step 40: one time a habit was done comes only from the bar (step 41), written by main.
        if (add.type?.kind === 'habit_log') bad('a habit log is not made on the page');
        // Step 44: a slot block comes only from the timeline (step 48), written by main.
        if (add.type?.kind === 'plan_slot') bad('a slot block is not made on the page');
        return add;
      }
      case 'restore': return { kind: 'restore', id: str(o.id, 'id'), rev: rev(o.rev) };
      case 'move': return { kind: 'move', id: str(o.id, 'id'), rev: rev(o.rev), place: place(o.place) };
      case 'edit': {
        const edit: SaveOp = { kind: 'edit', id: str(o.id, 'id'), rev: rev(o.rev) };
        if (o.text !== undefined) edit.text = str(o.text, 'text');
        if (o.runs !== undefined) {
          if (edit.text === undefined) bad('runs go with the text');
          const r = runs(o.runs, edit.text!);
          if (r) edit.runs = r;
        }
        if (o.type !== undefined) edit.type = type(o.type);
        if (edit.text === undefined && edit.type === undefined) bad('an edit changes the text, the type or both');
        return edit;
      }
      case 'delete': return { kind: 'delete', id: str(o.id, 'id'), rev: rev(o.rev) };
      default: return bad(`unknown op kind ${String(o.kind)}`);
    }
  });
  return { ops };
}

export function applySave(store: Store, batch: SaveBatch, now: number = Date.now()): SaveResult {
  const created = new Map<string, { id: string; createdAt: number }>();
  const revs = new Map<string, number>();
  const failedIds = new Map<string, Failure>(); // a block whose change failed: its later changes in this batch are skipped
  const failed: { op: number; reason: Failure }[] = [];
  const resolve = (ref: Ref): string => {
    if (!ref.startsWith('new:')) return ref;
    const c = created.get(ref);
    if (!c) throw new Gone(`${ref} was not added`);
    return c.id;
  };
  const toPlace = (p: WirePlace): Place =>
    'after' in p ? { after: resolve(p.after) } : 'before' in p ? { before: resolve(p.before) } : { parent: p.parent === null ? null : resolve(p.parent) };

  try {
    store.transaction(() => {
      batch.ops.forEach((op, i) => {
        const target = op.kind === 'add' ? op.key : op.id;
        try {
          const earlier = failedIds.get(target);
          if (earlier) throw Object.assign(new Gone('an earlier change to this block failed'), { reason: earlier });
          if (op.kind === 'add') {
            const b = store.add(contentOf(op.text, op.runs), { ...placeOpts(toPlace(op.place)), ...(op.type ? kindOf(op.type) : {}), now });
            created.set(op.key, { id: b.id, createdAt: b.createdAt });
            revs.set(b.id, b.rev);
            return;
          }
          const base = revs.get(op.id) ?? op.rev;
          const b = op.kind === 'restore' ? store.restore(op.id, base, now)
            : op.kind === 'move' ? store.move(op.id, base, toPlace(op.place), now)
            : op.kind === 'edit' ? store.update(op.id, base, {
              ...(op.text !== undefined ? { content: contentOf(op.text, op.runs) } : {}),
              ...(op.type !== undefined ? kindOf(op.type) : {}),
            }, now)
            : store.delete(op.id, base, now);
          revs.set(b.id, b.rev);
        } catch (e) {
          const reason: Failure | null = (e as { reason?: Failure }).reason ?? (e instanceof ConflictError ? 'conflict'
            : e instanceof NotFoundError || e instanceof Gone ? 'gone'
            : e instanceof CycleError ? 'cycle' : null);
          if (reason === null) throw e; // not a known kind of refusal: undo the whole batch
          failed.push({ op: i, reason });
          failedIds.set(target, reason);
        }
      });
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  return {
    ok: true,
    created: [...created].map(([key, c]) => ({ key, ...c })),
    revs: [...revs],
    failed,
  };
}

/** What the page sent as a block's content: its text, with its marks if it has any (step 16d). */
const contentOf = (t: string, runs: Run[] | undefined): Content => (runs ? { v: 1, runs } : text(t));

const placeOpts = (p: Place): { after: string } | { before: string } | { parent: string } | Record<string, never> =>
  'after' in p ? { after: p.after } : 'before' in p ? { before: p.before } : p.parent === null ? {} : { parent: p.parent };
