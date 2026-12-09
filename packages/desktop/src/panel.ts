// The panel in the window (step 22, ADR 0004): read only. What the newest
// review wrote, with the user's newest answers laid over it (core's `shown`),
// and the to-dos not ticked, each with what the page needs to show where it
// came from. The page asks once, then gets it again whenever it changes
// (`watchPanel`): a review handed in by Claude Code through wb, an answer,
// a to-do ticked, a new day.
import { answers, dayKey, shown, versions, type Block, type Store } from '@wastebook/core';
import { foundUnder } from './page.ts';
import type { Found, Panel, PanelItem } from './rows.ts';

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY); // YYYY-MM-DD parse as UTC midnight

// The newest block written among these, or under them, still on the page.
// Seeded through the ids (their unique index) and walked down through
// blocks_live_siblings (space, parent): never a scan of the page. CROSS JOIN
// and the + keep SQLite to that order (left alone, it scanned the space).
const LAST_SQL = `WITH RECURSIVE t(id, created_at) AS (
  SELECT b.id, b.created_at FROM json_each(?2) j CROSS JOIN blocks b ON b.id = j.value WHERE +b.space_id = ?1 AND b.deleted_at IS NULL
  UNION ALL SELECT b.id, b.created_at FROM t CROSS JOIN blocks b ON b.space_id = ?1 AND b.parent_id = t.id WHERE b.deleted_at IS NULL
) SELECT max(created_at) AS last FROM t`;
const TODOS_SQL = `SELECT id FROM blocks WHERE space_id = ? AND kind = 'todo' AND deleted_at IS NULL
  AND json_extract(props, '$.done') = 0 ORDER BY created_at DESC, rid DESC`;

export function readPanel(store: Store, now = Date.now()): Panel {
  const zone = store.timeZone()!;
  const today = dayKey(now, zone);
  const n = versions(store)[0]?.n ?? 0;
  const p = shown(store, n);
  const said = answers(store);
  const look = foundUnder(store);
  // A block as search shows it, or null when it or a block it sits in is
  // deleted: its ancestors read once for both. `from`: a block the panel
  // already shows just above (an item's start): the path leaves out it and
  // what it sits in, so the same words are not shown twice.
  const see = (b: Block | undefined, from?: string | null): Found | null => {
    if (b === undefined || b.deletedAt !== null) return null;
    const above = store.ancestors(b.id);
    if (!above.every((a) => a.deletedAt === null)) return null;
    const cut = from ? above.findIndex((a) => a.id === from) : -1;
    return look(b, above.slice(cut + 1));
  };

  // Each item's blocks, by role.
  const held = new Map<string, { start: string | null; after: string[] }>();
  for (const [k, role] of p.blocks) {
    if (role === null) continue;
    const [item, block] = k.split(' ') as [string, string];
    const h = held.get(item) ?? { start: null, after: [] };
    if (role === 'start') h.start = block;
    else h.after.push(block);
    held.set(item, h);
  }

  const open: PanelItem[] = [];
  const later: PanelItem[] = [];
  const onPanel = new Set<string>(); // blocks an item on the panel holds
  for (const [id, row] of p.items) {
    if (row.state !== 'open') continue;
    const h = held.get(id) ?? { start: null, after: [] };
    const startBlock = h.start === null ? undefined : store.get(h.start);
    const start = startBlock === undefined ? null : see(startBlock) ?? { ...look(startBlock, store.ancestors(startBlock.id)), gone: true as const };
    const after = h.after.map((b) => see(store.get(b), h.start)).filter((f) => f !== null).sort((a, b) => a.createdAt - b.createdAt);
    const ids = [h.start, ...h.after].filter((b): b is string => b !== null);
    for (const b of ids) onPanel.add(b);
    const last = (store.db.prepare(LAST_SQL).get(store.spaceId, JSON.stringify(ids)) as { last: number | null }).last
      ?? Math.max(0, ...ids.map((b) => store.get(b)?.createdAt ?? 0));
    const item: PanelItem = { id, title: row.title, progress: row.progress, due: row.due, start, after, quiet: last ? Math.max(0, daysBetween(dayKey(last, zone), today)) : 0 };
    const a = said.get(id);
    if (a?.answer === 'later' && a.day !== null && a.day > today) later.push({ ...item, back: a.day });
    else open.push(item);
  }
  // Due first, soonest first; then in the order they came onto the panel (ids are time-ordered).
  open.sort((a, b) => (a.due ?? '9') < (b.due ?? '9') ? -1 : (a.due ?? '9') > (b.due ?? '9') ? 1 : a.id < b.id ? -1 : 1);
  later.sort((a, b) => (a.back! < b.back! ? -1 : a.back! > b.back! ? 1 : a.id < b.id ? -1 : 1));

  const todos: Found[] = [];
  for (const { id } of store.db.prepare(TODOS_SQL).all(store.spaceId) as { id: string }[]) {
    if (onPanel.has(id)) continue;
    const f = see(store.get(id));
    if (f) todos.push(f);
  }
  return { version: n, open, later, todos };
}

/**
 * Tell `send` the panel whenever it may have changed: a new version of the
 * panel (a review handed in through wb, from another process), a new op in
 * the notes (an answer, a to-do ticked), a new day (an item asked to come
 * back today; how many days since). Looked at every `every` ms, which costs
 * two indexed lookups. A new version or day is read at once; ops only once
 * none came in for a whole look, so the panel is never read again between
 * keystrokes (27 ms after a year of notes, step 22). Sent only if it
 * differs from what was sent last.
 */
export function watchPanel(store: Store, send: (p: Panel) => void, every = 2000): { read(): Panel; stop(): void } {
  let read_ = { n: -1, l: -1, day: '' }; // what the panel sent last was read at
  let typing = -1; // the newest op seen while ops were still coming in
  let last = '';
  const now_ = (now: number) => ({
    n: (store.db.prepare('SELECT coalesce(max(n), 0) AS n FROM versions WHERE space_id = ?').get(store.spaceId) as { n: number }).n,
    l: (store.db.prepare('SELECT coalesce(max(lseq), 0) AS l FROM ops WHERE space_id = ?').get(store.spaceId) as { l: number }).l,
    day: dayKey(now, store.timeZone()!),
  });
  const read = (): Panel => {
    const now = Date.now();
    read_ = now_(now);
    typing = -1;
    const p = readPanel(store, now);
    last = JSON.stringify(p);
    return p;
  };
  const tick = () => {
    const m = now_(Date.now());
    if (m.n === read_.n && m.day === read_.day) {
      if (m.l === read_.l) return;
      if (m.l !== typing) { typing = m.l; return; } // still writing: look again next time
    }
    const before = last;
    const p = read();
    if (last !== before) send(p);
  };
  const timer = setInterval(() => { try { tick(); } catch { /* the database is closing; the next tick tries again */ } }, every);
  timer.unref();
  return { read, stop: () => clearInterval(timer) };
}
