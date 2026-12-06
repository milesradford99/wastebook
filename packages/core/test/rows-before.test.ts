import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, NotFoundError, text, plainText, type OutlineRow } from '../src/index.ts';
import { PREV_SIBLING_SQL, LAST_CHILD_SQL } from '../src/store.ts';

const line = (r: OutlineRow) => `${'  '.repeat(r.depth)}${plainText(r.block.content)}`;
const whole = (s: Store) => s.outline(s.tail(1_000_000)).map(line);

// A random tree: blocks added under random parents, at random places, some
// deleted (with everything under them). Seeded, so a failure can be replayed.
function randomStore(seed: number, n: number): Store {
  const rnd = (k: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % k;
  };
  const s = new Store(':memory:');
  const live: string[] = [];
  for (let i = 0; i < n; i++) {
    const pick = live.length ? live[rnd(live.length)]! : null;
    const how = rnd(4);
    const b = pick === null || how === 0 ? s.add(text(`块${i}`))
      : how === 1 ? s.add(text(`块${i}`), { parent: pick })
      : how === 2 ? s.add(text(`块${i}`), { after: pick })
      : s.add(text(`块${i}`), { before: pick });
    live.push(b.id);
    if (rnd(12) === 0) {
      const victim = live[rnd(live.length)]!;
      const v = s.get(victim)!;
      if (v.deletedAt === null) { try { s.delete(victim, v.rev); } catch { /* already out of sight */ } }
    }
    // Keep only blocks still in sight: neither they nor anything above them deleted.
    const inSight = (id: string | null): boolean => id === null || (s.get(id)!.deletedAt === null && inSight(s.get(id)!.parentId));
    for (let k = live.length - 1; k >= 0; k--) if (!inSight(live[k]!)) live.splice(k, 1);
  }
  return s;
}

test('reading the page upward a few rows at a time, from the bottom, gives back the whole page', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = randomStore(seed, 120);
    const all = whole(s);
    for (const limit of [1, 3, 7, 50]) {
      const got: string[] = [];
      let anchor: string | null = null;
      for (let guard = 0; ; guard++) {
        assert.ok(guard <= all.length, 'it ends');
        const chunk = s.rowsBefore(anchor, limit);
        if (chunk.rows.length === 0) { assert.equal(chunk.atTop, true); break; }
        assert.ok(chunk.rows.length <= limit);
        got.unshift(...chunk.rows.map(line));
        // The blocks the first row sits in, outermost first, right above it in depth.
        const first = chunk.rows[0]!;
        assert.deepEqual(chunk.context.map((c) => c.depth), [...Array(first.depth).keys()], `seed ${seed} limit ${limit}`);
        let parent = first.block.parentId;
        for (const c of [...chunk.context].reverse()) { assert.equal(c.block.id, parent); parent = c.block.parentId; }
        assert.equal(parent, null);
        anchor = first.block.id;
        assert.equal(chunk.atTop, got.length === all.length, 'atTop only once the first row of the page is read');
        if (chunk.atTop) break;
      }
      assert.deepEqual(got, all, `seed ${seed} limit ${limit}`);
    }
  }
});

test('deleted blocks, and everything inside them, are skipped', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲'));
  const b = s.add(text('乙'));
  s.add(text('乙下面'), { parent: b.id });
  const c = s.add(text('丙'));
  s.delete(b.id, b.rev);
  assert.deepEqual(s.rowsBefore(c.id, 10).rows.map(line), ['甲']);
  assert.deepEqual(s.rowsBefore(null, 10).rows.map(line), ['甲', '丙']);
  assert.equal(s.rowsBefore(a.id, 10).atTop, true);
});

test('nothing above a block that is gone, or out of sight inside one', () => {
  const s = new Store(':memory:');
  const p = s.add(text('父'));
  const c = s.add(text('子'), { parent: p.id });
  s.delete(p.id, p.rev);
  assert.throws(() => s.rowsBefore(p.id, 10), NotFoundError);
  assert.throws(() => s.rowsBefore(c.id, 10), NotFoundError);
  assert.throws(() => s.rowsBefore('no-such-block', 10), NotFoundError);
});

test('an empty page: no rows, and that is the top', () => {
  assert.deepEqual(new Store(':memory:').rowsBefore(null, 10), { context: [], rows: [], atTop: true });
});

test('each step up is one index lookup, never a scan or a sort', () => {
  const s = new Store(':memory:');
  const plan = (sql: string, ...args: (string | null)[]) =>
    (s.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join(' | ');
  for (const parent of ['p', null]) { // under a block, and at the top level
    const prev = plan(PREV_SIBLING_SQL, 's', parent, 'k', 'i');
    // The position itself is part of the lookup. Written with OR, the index
    // would find only the parent, then read back through its children one by one.
    assert.match(prev, /USING INDEX blocks_live_siblings \(space_id=\? AND parent_id=\? AND \(order_key,id\)<\(\?,\?\)\)/, prev);
    for (const p of [prev, plan(LAST_CHILD_SQL, 's', parent)]) {
      assert.match(p, /USING INDEX blocks_live_siblings/, p);
      assert.doesNotMatch(p, /TEMP B-TREE|SCAN/, p);
    }
  }
});
