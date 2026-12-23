// Erasing for good (ADR 0008). Deleting a block only hides it: its words stay
// in its row, in the log, in the search index, and in the file. Erasing takes
// them away: from a deleted block and everything under it, and from every
// place the program copied them to:
//   the log         each op of an erased block keeps when and what kind it
//                   was, with no words
//   references      a reference to it elsewhere (`((words))`) stays, with no
//                   words; so does one to a block that referred to it, whose
//                   copy held its words too, however many steps away
//   the panel,      an item that began at it goes, all it said with it; any
//   the plans       other line the AI wrote goes when it repeats its words
//   item blocks,    their words are copies of a title: gone when that is
//   slot blocks
//   pictures        the names of those no block holds any more are returned;
//                   the caller, who knows where files are, deletes them
//   the file        the index is built again and the database rewritten, so
//                   no freed page still holds the words
// Kept: the user's own words anywhere else, even the same ones, and the empty
// row. Not reached: copies in backups/ (made before an upgrade, never touched
// by the app), and a line where the AI put it in words of its own, on an item
// that did not begin there.
import type { Content } from './content.ts';
import { NotFoundError, type Store } from './store.ts';
import { ownWords, shownWords } from './words.ts';

/** What stands where a line the AI wrote was erased and something must stand (a title, a why). */
export const ERASED = '…';
const EMPTY: Content = { v: 1, runs: [] };
const EMPTY_JSON = JSON.stringify(EMPTY);

export type Erased = {
  /** Blocks erased: those asked for and everything under them. */
  blocks: number;
  /** Image files no block that still has its words names: to delete. */
  files: string[];
  /** Whether the file was rewritten too. False: the words are gone from the data, but another program held the file; erase or compact again. */
  compacted: boolean;
};

// The words two texts share are taken for one repeating the other from this
// much on: six Chinese characters, or twelve letters.
const ENOUGH = 12;
const weight = (c: string) => (c > '\u2e7f' ? 2 : 1);
const bare = (t: string) => t.toLowerCase().replace(/[\s\p{P}]+/gu, '');
function* stretches(t: string): Generator<string> {
  const s = [...bare(t)];
  for (let i = 0, j = 0, w = 0; i < s.length; w -= weight(s[i]!), i++) {
    while (j < s.length && w < ENOUGH) w += weight(s[j++]!);
    if (w < ENOUGH) return;
    yield s.slice(i, j).join('');
  }
}

/**
 * Erase deleted blocks for good, each with everything under it. Refused
 * (NotFoundError), nothing written, if one is not deleted or already erased.
 * All in one transaction; then the file is rewritten (`compact`).
 */
export function erase(store: Store, ids: string[], now: number = Date.now()): Erased {
  const { db, spaceId } = store;
  const blocks = store.transaction(() => {
    const gone = new Map<string, { deleted: boolean }>();
    const walk = db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM blocks WHERE space_id = ? AND id = ?
      UNION SELECT b.id FROM blocks b JOIN t ON b.parent_id = t.id) SELECT b.id, b.deleted_at, b.erased_at FROM t JOIN blocks b ON b.id = t.id`);
    for (const id of ids) {
      const b = store.get(id);
      if (!b || b.deletedAt === null) throw new NotFoundError(`deleted block ${id}`);
      if (b.erasedAt !== null) throw new NotFoundError(`block ${id} (it was erased)`);
      for (const r of walk.all(spaceId, id) as { id: string; deleted_at: number | null; erased_at: number | null }[]) if (r.erased_at === null) gone.set(r.id, { deleted: r.deleted_at !== null });
    }
    if (gone.size === 0) return 0;

    // Everything they ever said, before it goes: to find it repeated.
    const history = db.prepare(`SELECT lseq, patch FROM ops WHERE entity = 'block' AND entity_id = ? AND json_type(patch, '$.content') IS NOT NULL`);
    const said = new Set<string>();
    for (const id of gone.keys()) for (const o of history.all(id) as { patch: string }[]) said.add(ownWords((JSON.parse(o.patch) as { content: Content }).content));
    const long = new Set<string>();
    const short = new Set<string>();
    for (const t of said) {
      let any = false;
      for (const s of stretches(t)) { long.add(s); any = true; }
      const b = bare(t);
      if (!any && [...b].reduce((w, c) => w + weight(c), 0) >= 4) short.add(b);
    }
    const repeats = (t: string | null): boolean => { if (t) for (const s of stretches(t)) if (long.has(s)) return true; return false; };
    // On an item that held one of them, a few words are enough.
    const repeatsShort = (t: string): boolean => { const b = bare(t); for (const s of short) if (b.includes(s)) return true; return false; };

    for (const [id, { deleted }] of gone) store.overwrite(id, now, 'erase', { content: EMPTY, ...(deleted ? {} : { deleted_at: now }), erased_at: now });

    // The panel. An item that began at one of them: all it ever said.
    const held = db.prepare('SELECT DISTINCT item_id, block_id, role FROM item_blocks WHERE space_id = ?').all(spaceId) as { item_id: string; block_id: string; role: string | null }[];
    const began = new Set(held.filter((h) => h.role === 'start' && gone.has(h.block_id)).map((h) => h.item_id));
    const onIt = new Set(held.filter((h) => gone.has(h.block_id)).map((h) => h.item_id));
    const untitled = new Set<string>(began); // items whose title went: their item blocks copy it
    const setItem = db.prepare('UPDATE items SET title = ?, progress = ?, next_step = ?, why = ? WHERE id = ? AND n = ?');
    for (const r of db.prepare('SELECT id, n, title, progress, next_step, why FROM items WHERE space_id = ?').all(spaceId) as { id: string; n: number; title: string; progress: string; next_step: string; why: string }[]) {
      const hit = (t: string) => t !== '' && t !== ERASED && (began.has(r.id) || repeats(t) || (onIt.has(r.id) && repeatsShort(t)));
      const [t, p, s, w] = [hit(r.title), hit(r.progress), hit(r.next_step), hit(r.why)];
      if (t) untitled.add(r.id);
      if (t || p || s || w) setItem.run(t ? ERASED : r.title, p ? '' : r.progress, s ? '' : r.next_step, w ? ERASED : r.why, r.id, r.n);
    }
    const setTie = db.prepare('UPDATE item_blocks SET why = ? WHERE item_id = ? AND block_id = ? AND n = ?');
    for (const r of db.prepare('SELECT item_id, block_id, n, why FROM item_blocks WHERE space_id = ?').all(spaceId) as { item_id: string; block_id: string; n: number; why: string }[]) {
      if (r.why !== ERASED && (gone.has(r.block_id) || began.has(r.item_id) || repeats(r.why) || (onIt.has(r.item_id) && repeatsShort(r.why)))) setTie.run(ERASED, r.item_id, r.block_id, r.n);
    }
    for (const v of db.prepare('SELECT id, opening FROM versions WHERE space_id = ? AND opening IS NOT NULL').all(spaceId) as { id: string; opening: string }[]) if (repeats(v.opening)) db.prepare('UPDATE versions SET opening = NULL WHERE id = ?').run(v.id);
    for (const r of db.prepare('SELECT id, item_id, why FROM surfacings WHERE space_id = ?').all(spaceId) as { id: string; item_id: string; why: string }[]) if (r.why !== ERASED && (began.has(r.item_id) || repeats(r.why))) db.prepare('UPDATE surfacings SET why = ? WHERE id = ?').run(ERASED, r.id);

    // The plans: their notes, and slots that repeat it or were for an item that went.
    for (const p of db.prepare('SELECT id, note FROM plans WHERE space_id = ?').all(spaceId) as { id: string; note: string }[]) if (repeats(p.note)) db.prepare(`UPDATE plans SET note = '' WHERE id = ?`).run(p.id);
    const unnamed = new Set<string>(); // slots whose title went: their slot blocks copy it
    const setSlot = db.prepare('UPDATE plan_slots SET title = ?, why = ? WHERE plan = ? AND slot = ?');
    for (const r of db.prepare('SELECT s.plan, s.slot, s.title, s.why, s.item FROM plan_slots s JOIN plans p ON p.id = s.plan WHERE p.space_id = ?').all(spaceId) as { plan: string; slot: string; title: string; why: string; item: string | null }[]) {
      const hit = (t: string) => t !== ERASED && ((r.item !== null && began.has(r.item)) || repeats(t));
      const [t, w] = [hit(r.title), hit(r.why)];
      if (t) unnamed.add(r.slot);
      if (t || w) setSlot.run(t ? ERASED : r.title, w ? ERASED : r.why, r.plan, r.slot);
    }

    // Blocks whose words are a copy of a title that went.
    const copies = (db.prepare(`SELECT id, kind, props, plain_text FROM blocks WHERE space_id = ? AND kind IN ('item', 'plan_slot') AND erased_at IS NULL`).all(spaceId) as { id: string; kind: string; props: string; plain_text: string }[])
      .filter((r) => { const p = JSON.parse(r.props) as { item?: string; slot?: string }; return r.kind === 'item' ? untitled.has(p.item!) : p.slot !== undefined && unnamed.has(p.slot); });
    for (const c of copies) if (c.plain_text !== '') store.overwrite(c.id, now, 'update', { content: EMPTY });

    // References: which block ever referred to which, read once off the log;
    // then every block that reaches one of these through them, near ones first.
    const refers = new Map<string, Set<string>>(); // block → the blocks that ever referred to it
    const withRefs: { lseq: number; entity_id: string; patch: string }[] = db.prepare(`SELECT lseq, entity_id, patch FROM ops WHERE space_id = ? AND entity = 'block' AND instr(patch, '"r":"') > 0 ORDER BY lseq`).all(spaceId) as never;
    const runs = (patch: string) => (JSON.parse(patch) as { content?: Content }).content?.runs ?? [];
    for (const o of withRefs) for (const r of runs(o.patch)) if (r.r !== undefined) (refers.get(r.r) ?? refers.set(r.r, new Set()).get(r.r)!).add(o.entity_id);
    const stale = new Set<string>([...gone.keys(), ...copies.map((c) => c.id)]); // referring to any of these, a copy may hold the words
    for (const id of stale) for (const by of refers.get(id) ?? []) stale.add(by); // a Set grows while it is walked
    for (const id of stale) {
      const b = store.get(id)!;
      if (b.erasedAt !== null || !b.content.runs.some((r) => r.r !== undefined && stale.has(r.r) && r.t !== '')) continue;
      const fresh = b.content.runs.map((r) => {
        if (r.r === undefined || !stale.has(r.r)) return r;
        const to = store.get(r.r);
        return { t: to && to.erasedAt === null ? shownWords(store, { ...to, content: { v: 1, runs: to.content.runs.map((x) => (x.r !== undefined && stale.has(x.r) ? { ...x, t: '' } : x)) } }) : '', r: r.r };
      });
      if (JSON.stringify(fresh) !== JSON.stringify(b.content.runs)) store.overwrite(id, now, 'update', { content: { v: 1, runs: fresh } });
    }

    // The log. After the rows: the triggers look at them.
    const setPatch = db.prepare('UPDATE ops SET patch = ? WHERE lseq = ?');
    for (const id of [...gone.keys(), ...copies.map((c) => c.id)]) {
      for (const o of history.all(id) as { lseq: number; patch: string }[]) {
        const p = JSON.parse(o.patch) as { content: Content };
        if (JSON.stringify(p.content) !== EMPTY_JSON) setPatch.run(JSON.stringify({ ...p, content: EMPTY }), o.lseq);
      }
    }
    for (const o of withRefs) {
      if (gone.has(o.entity_id)) continue;
      const p = JSON.parse(o.patch) as { content?: Content };
      if (!p.content?.runs.some((r) => r.r !== undefined && stale.has(r.r) && r.t !== '')) continue;
      setPatch.run(JSON.stringify({ ...p, content: { ...p.content, runs: p.content.runs.map((r) => (r.r !== undefined && stale.has(r.r) ? { ...r, t: '' } : r)) } }), o.lseq);
    }
    // The index keeps an entry it was told to drop until it is merged: built again, it holds only what is there.
    db.exec(`INSERT INTO blocks_fts(blocks_fts) VALUES ('rebuild')`);
    return gone.size;
  });
  return { blocks, files: unusedFiles(store), compacted: compact(store) };
}

/** Pictures only erased blocks name: every one each time, so one a crash left behind goes with the next. */
function unusedFiles(store: Store): string[] {
  return (store.db.prepare(`SELECT DISTINCT json_extract(props, '$.file') AS file FROM blocks e WHERE space_id = ? AND kind = 'image' AND erased_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.kind = 'image' AND b.erased_at IS NULL AND json_extract(b.props, '$.file') = json_extract(e.props, '$.file'))`).all(store.spaceId) as { file: string }[]).map((r) => r.file);
}

/**
 * Write the file again with only what is in it: SQLite leaves what was
 * deleted or changed in pages it may use later, and in the write-ahead log.
 * False when another program was using the file: nothing is lost, only not yet cleaned.
 */
export function compact(store: Store): boolean {
  try {
    store.db.exec('VACUUM');
    return (store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number } | undefined)?.busy !== 1;
  } catch {
    return false;
  }
}
