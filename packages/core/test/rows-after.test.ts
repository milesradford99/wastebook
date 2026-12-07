import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, NotFoundError, text, plainText, type OutlineRow } from '../src/index.ts';
import { NEXT_SIBLING_SQL, FIRST_CHILD_SQL } from '../src/store.ts';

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

test('reading the page downward a few rows at a time, from the top, gives back the whole page', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = randomStore(seed, 120);
    const all = whole(s);
    for (const limit of [1, 3, 7, 50]) {
      const got: string[] = [];
      let anchor: string | null = null;
      let depthOfAnchor = -1;
      for (let guard = 0; ; guard++) {
        assert.ok(guard <= all.length, 'it ends');
        const chunk = s.rowsAfter(anchor, limit);
        if (chunk.rows.length === 0) { assert.equal(chunk.atBottom, true); break; }
        assert.ok(chunk.rows.length <= limit);
        got.push(...chunk.rows.map(line));
        // The first row goes under a block the page already holds: at most one level deeper than the row before it.
        const first = chunk.rows[0]!;
        assert.ok(first.depth <= depthOfAnchor + 1, `seed ${seed} limit ${limit}`);
        assert.equal(chunk.parent, first.block.parentId, 'and says which block that is');
        const last = chunk.rows[chunk.rows.length - 1]!;
        anchor = last.block.id;
        depthOfAnchor = last.depth;
        assert.equal(chunk.atBottom, got.length === all.length, 'atBottom only once the last row of the page is read');
        if (chunk.atBottom) break;
      }
      assert.deepEqual(got, all, `seed ${seed} limit ${limit}`);
    }
  }
});

test('reading down from any row gives the rest of the page, in the same order as reading up gives what is above it', () => {
  const s = randomStore(9, 150);
  const rows = s.rowsBefore(null, 1_000_000).rows;
  for (let i = 0; i < rows.length; i += 7) {
    const id = rows[i]!.block.id;
    const below = s.rowsAfter(id, 1_000_000);
    const above = s.rowsBefore(id, 1_000_000);
    assert.deepEqual([...above.rows, rows[i]!, ...below.rows].map(line), rows.map(line), `row ${i}`);
    assert.equal(below.atBottom, true);
  }
});

test('reading down: deleted blocks, and everything inside them, are skipped', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲'));
  const b = s.add(text('乙'));
  s.add(text('乙下面'), { parent: b.id });
  const c = s.add(text('丙'));
  s.delete(b.id, b.rev);
  assert.deepEqual(s.rowsAfter(a.id, 10).rows.map(line), ['丙']);
  assert.deepEqual(s.rowsAfter(null, 10).rows.map(line), ['甲', '丙']);
  assert.equal(s.rowsAfter(c.id, 10).atBottom, true);
});

test('nothing below a block that is gone, or out of sight inside one', () => {
  const s = new Store(':memory:');
  const p = s.add(text('父'));
  const c = s.add(text('子'), { parent: p.id });
  s.delete(p.id, p.rev);
  assert.throws(() => s.rowsAfter(p.id, 10), NotFoundError);
  assert.throws(() => s.rowsAfter(c.id, 10), NotFoundError);
  assert.throws(() => s.rowsAfter('no-such-block', 10), NotFoundError);
});

test('reading down an empty page: no rows, and that is the bottom', () => {
  assert.deepEqual(new Store(':memory:').rowsAfter(null, 10), { parent: null, rows: [], atBottom: true });
});

test('each step down is one index lookup, never a scan or a sort', () => {
  const s = new Store(':memory:');
  const plan = (sql: string, ...args: (string | null)[]) =>
    (s.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join(' | ');
  for (const parent of ['p', null]) {
    const next = plan(NEXT_SIBLING_SQL, 's', parent, 'k', 'i');
    assert.match(next, /USING INDEX blocks_live_siblings \(space_id=\? AND parent_id=\? AND \(order_key,id\)>\(\?,\?\)\)/, next);
    for (const p of [next, plan(FIRST_CHILD_SQL, 's', parent)]) {
      assert.match(p, /USING INDEX blocks_live_siblings/, p);
      assert.doesNotMatch(p, /TEMP B-TREE|SCAN/, p);
    }
  }
});
