// Main-process side of saving: check what the page sent, then apply it in one
// transaction. Each change runs on its own inside it (a savepoint), so a block
// changed elsewhere fails alone and everything else is still written.
import { ConflictError, CycleError, NotFoundError, text, type Place, type Store } from '@wastebook/core';
import type { Ref, SaveBatch, SaveOp, SaveResult, WirePlace } from './rows.ts';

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
  if (!isObj(x) || !Array.isArray(x.ops)) return bad('expected { ops: [...] }');
  if (x.ops.length > 10_000) bad('too many ops');
  const ops = x.ops.map((o: unknown): SaveOp => {
    if (!isObj(o)) return bad('op must be an object');
    switch (o.kind) {
      case 'add': {
        const key = str(o.key, 'key');
        if (!/^new:\d+$/.test(key)) bad('key must look like new:<n>');
        return { kind: 'add', key, text: str(o.text, 'text'), place: place(o.place) };
      }
      case 'restore': return { kind: 'restore', id: str(o.id, 'id'), rev: rev(o.rev) };
      case 'move': return { kind: 'move', id: str(o.id, 'id'), rev: rev(o.rev), place: place(o.place) };
      case 'edit': return { kind: 'edit', id: str(o.id, 'id'), rev: rev(o.rev), text: str(o.text, 'text') };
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
            const b = store.add(text(op.text), { ...placeOpts(toPlace(op.place)), now });
            created.set(op.key, { id: b.id, createdAt: b.createdAt });
            revs.set(b.id, b.rev);
            return;
          }
          const base = revs.get(op.id) ?? op.rev;
          const b = op.kind === 'restore' ? store.restore(op.id, base, now)
            : op.kind === 'move' ? store.move(op.id, base, toPlace(op.place), now)
            : op.kind === 'edit' ? store.edit(op.id, base, text(op.text), now)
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

const placeOpts = (p: Place): { after: string } | { before: string } | { parent: string } | Record<string, never> =>
  'after' in p ? { after: p.after } : 'before' in p ? { before: p.before } : p.parent === null ? {} : { parent: p.parent };
