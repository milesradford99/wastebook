// What was deleted (ADR 0008), as the settings show it: back on the page, or
// erased for good. Deleting on the page only hides a block; this is the way
// to see what is still in the file, and to take it out.
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { erase, shownWords, type Store } from '@wastebook/core';
import type { Deleted } from './rows.ts';

/** How many the settings list; `total` says how many there are. */
export const DELETED_SHOWN = 50;
const WORDS_MAX = 120;

/**
 * The deleted blocks, last deleted first. Listed: those that can come back as
 * they are (nothing above them is deleted) and have something to show;
 * `total` counts every one, as "erase all" takes them.
 */
export function readDeleted(store: Store): Deleted {
  const all = store.trash(Number.MAX_SAFE_INTEGER);
  const under = store.db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM blocks WHERE parent_id = ? UNION ALL SELECT b.id FROM blocks b JOIN t ON b.parent_id = t.id) SELECT count(*) AS n FROM t`);
  const above = (id: string | null): boolean => { for (let p = id; p !== null;) { const b = store.get(p)!; if (b.deletedAt !== null) return true; p = b.parentId; } return false; };
  const rows: Deleted['rows'] = [];
  for (const b of all) {
    if (rows.length === DELETED_SHOWN) break;
    if (above(b.parentId)) continue;
    const { n } = under.get(b.id) as { n: number };
    const text = shownWords(store, b).replace(/\s+/g, ' ').trim();
    if (text === '' && n === 0 && b.kind !== 'image') continue; // an empty line
    rows.push({ id: b.id, text: [...text].slice(0, WORDS_MAX).join(''), image: b.kind === 'image', under: n, at: b.deletedAt! });
  }
  return { total: all.length, rows };
}

/** Back on the page, where it was. False: gone meanwhile, or a block above it is deleted. */
export function restoreDeleted(store: Store, id: string): boolean {
  const b = store.get(id);
  if (!b || b.deletedAt === null || b.erasedAt !== null) return false;
  try { store.restore(id, b.rev); return true; } catch { return false; }
}

/** Erase one, or everything deleted (null), and the pictures nothing shows any more. */
export function eraseDeleted(store: Store, id: string | null, filesDir: string): void {
  const ids = id !== null ? [id] : store.trash(Number.MAX_SAFE_INTEGER).map((b) => b.id);
  if (ids.length === 0) return;
  for (const f of erase(store, ids).files) rmSync(join(filesDir, f), { force: true }); // names from the database, each checked there (IMAGE_FILE)
}

/** How many copies of the data made before an upgrade are in `dir`: erasing does not reach them. */
export function backupsIn(dir: string): number {
  try { return readdirSync(dir).filter((f) => f.endsWith('.db')).length; } catch { return 0; }
}
