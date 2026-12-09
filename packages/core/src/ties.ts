// What the user said about items with the buttons on blocks (step 25, ADR
// 0004 decision 6), read from the notes every time, never stored on the
// panel: like answers, the panel is laid over with them (`shown`), and a
// review may not go against them (`checkReview`).
//
// They are blocks the panel's buttons write under an item block, told apart
// by their shape alone (no kind, no props: no migration, and the page shows
// and edits them as any block):
//   算进…        a block that is one reference and nothing else: that block
//                belongs to the item;
//   不属于这件    a reference, then NOT_PART: that block does not;
//   另起事项      an item block made before the panel had its item: the item
//                starts at the block it names.
// The same said again, the newest counts (by when the block was written); a
// block edited into another shape, or deleted, no longer says it.
import type { Content } from './content.ts';
import type { Store } from './store.ts';
import { inSight } from './words.ts';

/** The words after the reference in a 不属于这件 block. */
export const NOT_PART = '跟这事无关';

export type Ties = {
  /** item → the blocks the user put on it (算进…). */
  added: Map<string, Set<string>>;
  /** item → the blocks the user said are not part of it (不属于这件). */
  notPart: Map<string, Set<string>>;
  /** item → the block the user started it from (另起事项). */
  started: Map<string, string>;
};

// What a block says in its shape: the one block it refers to, and whether that is all it says (算进…) or NOT_PART follows.
function shape(c: Content): { block: string; says: 'added' | 'notPart' } | null {
  const runs = c.runs.filter((r) => r.r !== undefined || r.t.trim() !== '');
  const first = runs[0];
  if (first?.r === undefined) return null;
  if (runs.length === 1) return { block: first.r, says: 'added' };
  if (runs.length === 2 && runs[1]!.r === undefined && runs[1]!.t.trim() === NOT_PART) return { block: first.r, says: 'notPart' };
  return null;
}

const CHILDREN_SQL = `SELECT c.content, json_extract(i.props, '$.item') AS item, i.id AS item_block
  FROM blocks c JOIN blocks i ON i.id = c.parent_id
  WHERE c.space_id = ? AND c.kind = 'text' AND c.deleted_at IS NULL AND i.kind = 'item' AND i.deleted_at IS NULL
  ORDER BY c.created_at, c.rid`;
const ITEM_BLOCKS_SQL = `SELECT id, json_extract(props, '$.item') AS item FROM blocks
  WHERE space_id = ? AND kind = 'item' AND deleted_at IS NULL ORDER BY created_at, rid`;
// When the panel first had each item: the version that first wrote a row for it.
const FIRST_ROW_SQL = `SELECT i.id, min(v.created_at) AS at FROM items i JOIN versions v ON v.space_id = i.space_id AND v.n = i.n
  WHERE i.space_id = ? GROUP BY i.id`;

export function ties(store: Store): Ties {
  const out: Ties = { added: new Map(), notPart: new Map(), started: new Map() };
  const seen = new Map<string, boolean>(); // item block → in sight
  const live = (id: string) => seen.get(id) ?? seen.set(id, inSight(store, store.get(id))).get(id)!;

  const said = new Map<string, { item: string; block: string; says: 'added' | 'notPart' }>(); // newest last
  for (const r of store.db.prepare(CHILDREN_SQL).all(store.spaceId) as { content: string; item: string; item_block: string }[]) {
    const s = shape(JSON.parse(r.content) as Content);
    if (!s || !live(r.item_block)) continue;
    const k = `${r.item} ${s.block}`;
    said.delete(k);
    said.set(k, { item: r.item, ...s });
  }
  for (const s of said.values()) {
    if (!inSight(store, store.get(s.block))) continue;
    const m = out[s.says];
    (m.get(s.item) ?? m.set(s.item, new Set()).get(s.item)!).add(s.block);
  }

  const firstRow = new Map((store.db.prepare(FIRST_ROW_SQL).all(store.spaceId) as { id: string; at: number }[]).map((r) => [r.id, r.at]));
  const first = new Set<string>();
  for (const r of store.db.prepare(ITEM_BLOCKS_SQL).all(store.spaceId) as { id: string; item: string }[]) {
    if (first.has(r.item) || !live(r.id)) continue;
    first.add(r.item); // the item's first item block in sight decides
    const b = store.get(r.id)!;
    const at = firstRow.get(r.item);
    if (at !== undefined && at <= b.createdAt) continue; // made by an answer to an item the panel had
    if (inSight(store, store.get(b.props.start!))) out.started.set(r.item, b.props.start!);
  }
  return out;
}
