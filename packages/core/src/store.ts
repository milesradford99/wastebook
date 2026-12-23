import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { uuidv7 } from './ids.ts';
import { appendKey, between } from './order-key.ts';
import { normalize, plainText, type Content } from './content.ts';
import { checkKind, FIXED_KINDS, KindError, type Kind, type Props } from './kind.ts';
import { zoneOk } from './time.ts';

export type Block = {
  id: string;
  spaceId: string;
  content: Content;
  parentId: string | null; // the block it sits under; null = the top level of the page
  orderKey: string; // position among its siblings (same parentId); see order-key.ts
  rev: number; // 1 when created, +1 on every change; edits name the rev they started from
  createdAt: number; // Unix ms
  deletedAt: number | null; // set when deleted; the row itself is never removed
  erasedAt: number | null; // set when erased for good (erase.ts, ADR 0008): its words are gone, the row stays, empty
  collapsed: boolean; // folded: the page shows the block but not what is inside it. Not part of rev (see fold)
  kind: Kind; // what the block is (step 16c, kind.ts): 'text' unless set
  props: Props; // what its kind needs: a heading's level, whether a to-do is done
};

/** One entry in the op log: a change, recorded before it is applied. */
export type Op = {
  lseq: number; // local sequence: this device's order of changes; the cursor for "what changed since"
  id: string; // UUIDv7, so the same op can be recognised on another device
  spaceId: string;
  at: number; // Unix ms
  entity: 'block' | 'space'; // a space's op (step 18c) is an 'update' of its settings
  entityId: string;
  kind: 'create' | 'update' | 'delete' | 'restore' | 'move' | 'fold' | 'erase';
  baseRev: number | null; // for an update: the rev the writer saw; null for a create
  patch: BlockPatch & SpacePatch; // the columns this op set, in the table's own names: a block's, or a space's
};

/** What a space's op sets (step 18c): its settings, in the spaces table's own names. */
export type SpacePatch = {
  time_zone?: string; // the zone days are counted in (an IANA name)
};

export type BlockPatch = {
  content?: Content;
  parent_id?: string | null;
  order_key?: string;
  created_at?: number;
  deleted_at?: number | null;
  erased_at?: number; // only ever in an 'erase' op (ADR 0008)
  collapsed?: boolean; // only ever alone, in a 'fold' op
  kind?: Kind; // kind and props always go together (step 16c)
  props?: Props;
};

/** A version of the panel (step 19): what one review handed in, and how far into the notes it had read. */
export type Version = {
  n: number; // 1, 2, 3...
  id: string;
  basedOn: number | null; // the version it changed (always n - 1)
  seenLseq: number; // it has read the notes up to this op (Op.lseq)
  opening: string | null;
  agent: string | null;
  undoes: number | null; // going back: the version it takes back
  createdAt: number;
};

/** An item as a version shows it: its newest row at or before that version, and the blocks that count toward it. */
export type PanelItem = {
  id: string;
  n: number; // the version that last changed it
  title: string;
  progress: string;
  due: string | null;
  state: 'open' | 'done' | 'dropped';
  nextStep: string;
  mergedInto: string | null;
  why: string; // why that version changed it
  blocks: { blockId: string; role: 'start' | 'mention' | 'result'; why: string; n: number }[];
};

// The panel as version ? shows it (step 19): each item, and each block of an
// item, at its newest row up to that version. SQLite gives the other columns
// of the row that holds max(n). Exported for the tests.
export const PANEL_ITEMS_SQL = `SELECT *, max(n) AS newest FROM items WHERE space_id = ? AND n <= ? GROUP BY id`;
export const PANEL_BLOCKS_SQL = `SELECT *, max(n) AS newest FROM item_blocks WHERE space_id = ? AND n <= ? GROUP BY item_id, block_id`;

/** What `Store.update` may change in one op: the text, the kind (with its props), or both. */
export type BlockChange = { content?: Content; kind?: Kind; props?: Props };

/** The block changed since the writer read it. Nothing was written. */
export class ConflictError extends Error {
  readonly id: string;
  readonly baseRev: number;
  readonly currentRev: number;
  constructor(id: string, baseRev: number, currentRev: number) {
    super(`block ${id} is at rev ${currentRev}, but this edit started from rev ${baseRev}`);
    this.name = 'ConflictError';
    this.id = id;
    this.baseRev = baseRev;
    this.currentRev = currentRev;
  }
}

/** The move would put a block under itself or under one of its own descendants. Nothing was written. */
export class CycleError extends Error {
  readonly id: string;
  readonly target: string;
  constructor(id: string, target: string) {
    super(`cannot move block ${id} inside itself: ${target} is that block or sits inside it`);
    this.name = 'CycleError';
    this.id = id;
    this.target = target;
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`not found: ${what}`);
    this.name = 'NotFoundError';
  }
}

/** One line of the page: a block and how deep it sits (0 = the blocks outline was given). */
export type OutlineRow = { block: Block; depth: number };

/**
 * Where a block goes: right after a sibling or right before one (so under the
 * same parent), or last under a parent (null = top level).
 */
export type Place = { after: string } | { before: string } | { parent: string | null };

export type AddOptions = {
  /** Put the new block right after this one, under the same parent. */
  after?: string;
  /** Put the new block right before this one, under the same parent. */
  before?: string;
  /** Put the new block last under this one. Default: last on the top level, i.e. the bottom of the page. */
  parent?: string;
  /** What kind of block (step 16c). Default 'text'. */
  kind?: Kind;
  props?: Props;
  now?: number;
};

// Each entry upgrades the database by one version. Entries are never edited
// once released; a later step appends a new one. PRAGMA user_version records
// how many have run, so a file made by an older step is upgraded in place.
// An entry is SQL, or a function when the upgrade needs to compute values.
// The packaged app's data folder (AGENTS.md): no test may open anything in it.
function usersData(path: string): boolean {
  const dir = join(homedir(), 'Library', 'Application Support', 'Wastebook').toLowerCase();
  const p = resolve(path).toLowerCase();
  return p === dir || p.startsWith(dir + sep);
}

export const MIGRATIONS: Array<string | ((db: DatabaseSync) => void)> = [
  `CREATE TABLE spaces (
     id         TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE blocks (
     id         TEXT PRIMARY KEY,               -- UUIDv7: unique everywhere, sorts by time
     space_id   TEXT NOT NULL REFERENCES spaces(id),
     content    TEXT NOT NULL,                  -- JSON: { v: 1, runs: [...] }
     created_at INTEGER NOT NULL
   );`,

  // 2 (step 4): order_key, so a block can sit between two others.
  // SQLite cannot add a NOT NULL column without a default, so the table is
  // rebuilt; existing blocks get keys in their old order (by id = by time).
  (db) => {
    db.exec(`CREATE TABLE blocks_v2 (
       id         TEXT PRIMARY KEY,
       space_id   TEXT NOT NULL REFERENCES spaces(id),
       content    TEXT NOT NULL,
       order_key  TEXT NOT NULL,                -- page order; compared bytewise
       created_at INTEGER NOT NULL
     )`);
    const insert = db.prepare('INSERT INTO blocks_v2 (id, space_id, content, order_key, created_at) VALUES (?, ?, ?, ?, ?)');
    const last = new Map<string, string>(); // space_id -> last key given
    for (const r of db.prepare('SELECT * FROM blocks ORDER BY space_id, id').all() as Row[]) {
      const space = r.space_id as string;
      const key = appendKey(last.get(space) ?? null, r.created_at as number);
      last.set(space, key);
      insert.run(r.id as string, space, r.content as string, key, r.created_at as number);
    }
    db.exec(`DROP TABLE blocks;
      ALTER TABLE blocks_v2 RENAME TO blocks;
      CREATE INDEX blocks_space_order ON blocks(space_id, order_key)`);
  },

  // 3 (step 5): the op log. Every change to a block is first written to ops;
  // triggers refuse a block row that does not point at its op, and refuse any
  // edit or delete of the log itself. Existing blocks get a backfilled
  // 'create' op each, in the order they were written (not page order: the
  // log is history, order_key is position), so history starts complete.
  (db) => {
    db.exec(`CREATE TABLE ops (
       lseq      INTEGER PRIMARY KEY AUTOINCREMENT,  -- local order; never reused
       id        TEXT NOT NULL UNIQUE,               -- UUIDv7, for recognising it elsewhere
       space_id  TEXT NOT NULL REFERENCES spaces(id),
       at        INTEGER NOT NULL,
       entity    TEXT NOT NULL,                      -- 'block' for now
       entity_id TEXT NOT NULL,
       kind      TEXT NOT NULL,                      -- 'create' for now
       patch     TEXT NOT NULL                       -- JSON: the columns it set
     );
     CREATE INDEX ops_space_lseq ON ops(space_id, lseq);
     CREATE INDEX ops_entity ON ops(entity, entity_id);

     CREATE TABLE blocks_v3 (
       id           TEXT PRIMARY KEY,
       space_id     TEXT NOT NULL REFERENCES spaces(id),
       content      TEXT NOT NULL,
       order_key    TEXT NOT NULL,
       created_at   INTEGER NOT NULL,
       last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq)  -- the op that made this row what it is
     );`);
    const addOp = db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch)
                              VALUES (?, ?, ?, 'block', ?, 'create', ?)`);
    const addBlock = db.prepare('INSERT INTO blocks_v3 VALUES (?, ?, ?, ?, ?, ?)');
    for (const r of db.prepare('SELECT * FROM blocks ORDER BY space_id, created_at, id').all() as Row[]) {
      const patch = { content: JSON.parse(r.content as string), order_key: r.order_key, created_at: r.created_at };
      const at = r.created_at as number;
      const { lastInsertRowid } = addOp.run(uuidv7(at), r.space_id as string, at, r.id as string, JSON.stringify(patch));
      addBlock.run(r.id as string, r.space_id as string, r.content as string, r.order_key as string, at, lastInsertRowid);
    }
    db.exec(`DROP TABLE blocks;
      ALTER TABLE blocks_v3 RENAME TO blocks;
      CREATE INDEX blocks_space_order ON blocks(space_id, order_key);

      CREATE TRIGGER ops_no_update BEFORE UPDATE ON ops
      BEGIN SELECT RAISE(ABORT, 'ops are append-only'); END;
      CREATE TRIGGER ops_no_delete BEFORE DELETE ON ops
      BEGIN SELECT RAISE(ABORT, 'ops are append-only'); END;

      CREATE TRIGGER blocks_insert_needs_op BEFORE INSERT ON blocks
      WHEN NOT EXISTS (SELECT 1 FROM ops WHERE lseq = NEW.last_op_lseq
                         AND entity = 'block' AND entity_id = NEW.id AND kind = 'create')
      BEGIN SELECT RAISE(ABORT, 'blocks: a new block must follow its op'); END;

      CREATE TRIGGER blocks_update_needs_op BEFORE UPDATE ON blocks
      WHEN NEW.last_op_lseq IS OLD.last_op_lseq
        OR NOT EXISTS (SELECT 1 FROM ops WHERE lseq = NEW.last_op_lseq
                         AND entity = 'block' AND entity_id = OLD.id)
      BEGIN SELECT RAISE(ABORT, 'blocks: a change must follow its op'); END;

      CREATE TRIGGER blocks_no_hard_delete BEFORE DELETE ON blocks
      BEGIN SELECT RAISE(ABORT, 'blocks are never hard-deleted'); END;`);
  },

  // 4 (step 6): revisions. A block starts at rev 1 and every change adds 1;
  // an edit says which rev it started from (ops.base_rev), so an edit made
  // on a stale copy is caught instead of silently overwriting.
  `ALTER TABLE blocks ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE ops ADD COLUMN base_rev INTEGER;
   CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
   WHEN NEW.rev IS NOT OLD.rev + 1
   BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1'); END;`,

  // 5 (step 7): soft delete. A deleted block keeps its row, content, position
  // and history; deleted_at just hides it. The page reads only live blocks,
  // through an index that leaves deleted ones out.
  `ALTER TABLE blocks ADD COLUMN deleted_at INTEGER;
   CREATE INDEX blocks_live_order ON blocks(space_id, order_key, id) WHERE deleted_at IS NULL;
   CREATE INDEX blocks_trash ON blocks(space_id, deleted_at, id) WHERE deleted_at IS NOT NULL;`,

  // 6 (step 8): nesting. A block points at the block it sits under; order_key
  // now orders siblings, so the indexes lead with parent_id. Moving a block
  // changes only its own row: its children point at it and come along.
  // The trigger refuses a parent that is the block itself or inside it.
  `ALTER TABLE blocks ADD COLUMN parent_id TEXT REFERENCES blocks(id);
   DROP INDEX IF EXISTS blocks_space_order;
   DROP INDEX IF EXISTS blocks_live_order;
   CREATE INDEX blocks_siblings ON blocks(space_id, parent_id, order_key, id);
   CREATE INDEX blocks_live_siblings ON blocks(space_id, parent_id, order_key, id) WHERE deleted_at IS NULL;
   CREATE TRIGGER blocks_no_self_parent BEFORE INSERT ON blocks
   WHEN NEW.parent_id = NEW.id
   BEGIN SELECT RAISE(ABORT, 'blocks: a block cannot sit under itself (cycle)'); END;
   CREATE TRIGGER blocks_no_cycle BEFORE UPDATE OF parent_id ON blocks
   WHEN NEW.parent_id IS NOT NULL AND EXISTS (
     WITH RECURSIVE up(id, parent_id) AS (
       SELECT id, parent_id FROM blocks WHERE id = NEW.parent_id
       UNION SELECT b.id, b.parent_id FROM blocks b JOIN up ON b.id = up.parent_id)
     SELECT 1 FROM up WHERE id = NEW.id)
   BEGIN SELECT RAISE(ABORT, 'blocks: a block cannot sit under itself (cycle)'); END;`,

  // 7 (step 9): search. A full-text index (FTS5, trigram tokenizer, so words
  // inside Chinese sentences are found) over plain_text, a text-only copy of
  // content kept beside it. The index stores no copy of the text: it reads
  // blocks, and finds rows by an explicit rid, which a table rebuild copies
  // as is (a hidden rowid would be renumbered and the index would point at
  // the wrong rows). Adding rid means rebuilding the table. Dropping the old
  // table drops its indexes and triggers, so every one of them is written out
  // again below: the upgraded database ends in a known state, whatever the old
  // file held.
  (db) => {
    // A child may have been written before its parent (then moved under a newer
    // block), so check parent_id references at commit, not row by row.
    db.exec('PRAGMA defer_foreign_keys = ON');
    db.exec(`CREATE TABLE blocks_v7 (
       rid          INTEGER PRIMARY KEY,                 -- the search index finds rows by this; never changes
       id           TEXT NOT NULL UNIQUE,
       space_id     TEXT NOT NULL REFERENCES spaces(id),
       parent_id    TEXT REFERENCES blocks_v7(id),       -- renamed with the table
       content      TEXT NOT NULL,
       plain_text   TEXT NOT NULL,                       -- derived from content, for search; not in the op log
       order_key    TEXT NOT NULL,
       created_at   INTEGER NOT NULL,
       rev          INTEGER NOT NULL DEFAULT 1,
       deleted_at   INTEGER,
       last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq)
     )`);
    const insert = db.prepare(`INSERT INTO blocks_v7 (id, space_id, parent_id, content, plain_text, order_key, created_at, rev, deleted_at, last_op_lseq)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of db.prepare('SELECT * FROM blocks ORDER BY created_at, id').all() as Row[]) {
      const content = r.content as string;
      insert.run(r.id as string, r.space_id as string, r.parent_id as string | null, content, plainText(JSON.parse(content) as Content),
        r.order_key as string, r.created_at as number, r.rev as number, r.deleted_at as number | null, r.last_op_lseq as number);
    }
    db.exec(`DROP TABLE blocks;
      ALTER TABLE blocks_v7 RENAME TO blocks;

      -- As before (migrations 3-6):
      CREATE INDEX blocks_siblings ON blocks(space_id, parent_id, order_key, id);
      CREATE INDEX blocks_live_siblings ON blocks(space_id, parent_id, order_key, id) WHERE deleted_at IS NULL;
      CREATE INDEX blocks_trash ON blocks(space_id, deleted_at, id) WHERE deleted_at IS NOT NULL;
      CREATE TRIGGER blocks_insert_needs_op BEFORE INSERT ON blocks
      WHEN NOT EXISTS (SELECT 1 FROM ops WHERE lseq = NEW.last_op_lseq
                         AND entity = 'block' AND entity_id = NEW.id AND kind = 'create')
      BEGIN SELECT RAISE(ABORT, 'blocks: a new block must follow its op'); END;
      CREATE TRIGGER blocks_update_needs_op BEFORE UPDATE ON blocks
      WHEN NEW.last_op_lseq IS OLD.last_op_lseq
        OR NOT EXISTS (SELECT 1 FROM ops WHERE lseq = NEW.last_op_lseq
                         AND entity = 'block' AND entity_id = OLD.id)
      BEGIN SELECT RAISE(ABORT, 'blocks: a change must follow its op'); END;
      CREATE TRIGGER blocks_no_hard_delete BEFORE DELETE ON blocks
      BEGIN SELECT RAISE(ABORT, 'blocks are never hard-deleted'); END;
      CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
      WHEN NEW.rev IS NOT OLD.rev + 1
      BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1'); END;
      CREATE TRIGGER blocks_no_self_parent BEFORE INSERT ON blocks
      WHEN NEW.parent_id = NEW.id
      BEGIN SELECT RAISE(ABORT, 'blocks: a block cannot sit under itself (cycle)'); END;
      CREATE TRIGGER blocks_no_cycle BEFORE UPDATE OF parent_id ON blocks
      WHEN NEW.parent_id IS NOT NULL AND EXISTS (
        WITH RECURSIVE up(id, parent_id) AS (
          SELECT id, parent_id FROM blocks WHERE id = NEW.parent_id
          UNION SELECT b.id, b.parent_id FROM blocks b JOIN up ON b.id = up.parent_id)
        SELECT 1 FROM up WHERE id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'blocks: a block cannot sit under itself (cycle)'); END;

      -- New (step 9):
      CREATE TRIGGER blocks_fixed BEFORE UPDATE ON blocks
      WHEN NEW.rid IS NOT OLD.rid OR NEW.id IS NOT OLD.id
      BEGIN SELECT RAISE(ABORT, 'blocks: rid and id never change'); END;

      CREATE VIRTUAL TABLE blocks_fts USING fts5(plain_text, content = 'blocks', content_rowid = 'rid', tokenize = 'trigram');
      INSERT INTO blocks_fts(blocks_fts) VALUES ('rebuild');
      CREATE TRIGGER blocks_fts_insert AFTER INSERT ON blocks
      BEGIN INSERT INTO blocks_fts(rowid, plain_text) VALUES (NEW.rid, NEW.plain_text); END;
      CREATE TRIGGER blocks_fts_update AFTER UPDATE OF plain_text ON blocks
      BEGIN
        INSERT INTO blocks_fts(blocks_fts, rowid, plain_text) VALUES ('delete', OLD.rid, OLD.plain_text);
        INSERT INTO blocks_fts(rowid, plain_text) VALUES (NEW.rid, NEW.plain_text);
      END;`);
  },

  // 8 (step 15c): folding. Whether a block is folded is stored on the block,
  // but it is how the block is shown, not what it says or where it is: a
  // fold is its own op ('fold') that changes only this column and keeps rev,
  // so folding on one device and editing on another is not a conflict. Every
  // other change still adds exactly 1. The rule names the columns a fold
  // must leave alone: a column added later must be added to it.
  `ALTER TABLE blocks ADD COLUMN collapsed INTEGER NOT NULL DEFAULT 0;
   DROP TRIGGER blocks_rev_steps;
   CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
   WHEN NEW.rev IS NOT (CASE
     WHEN NEW.collapsed IS NOT OLD.collapsed
       AND NEW.content IS OLD.content AND NEW.plain_text IS OLD.plain_text
       AND NEW.parent_id IS OLD.parent_id AND NEW.order_key IS OLD.order_key
       AND NEW.created_at IS OLD.created_at AND NEW.deleted_at IS OLD.deleted_at
     THEN OLD.rev ELSE OLD.rev + 1 END)
   BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1 (a fold alone keeps it)'); END;`,

  // 9 (step 16c): what kind of block it is, in two columns of its own beside
  // the content (ADR 0001): 'text', 'heading', 'todo' or 'quote', and the
  // props that kind needs as JSON ({"level":2}, {"done":false}). Not marks
  // in the text, so search and the AI read the words, and "every open to-do"
  // is a WHERE clause. Changing either is an edit (decided when step 16c
  // began): it bumps rev like the text, so the fold rule now names them too.
  `ALTER TABLE blocks ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
   ALTER TABLE blocks ADD COLUMN props TEXT NOT NULL DEFAULT '{}';
   DROP TRIGGER blocks_rev_steps;
   CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
   WHEN NEW.rev IS NOT (CASE
     WHEN NEW.collapsed IS NOT OLD.collapsed
       AND NEW.content IS OLD.content AND NEW.plain_text IS OLD.plain_text
       AND NEW.kind IS OLD.kind AND NEW.props IS OLD.props
       AND NEW.parent_id IS OLD.parent_id AND NEW.order_key IS OLD.order_key
       AND NEW.created_at IS OLD.created_at AND NEW.deleted_at IS OLD.deleted_at
     THEN OLD.rev ELSE OLD.rev + 1 END)
   BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1 (a fold alone keeps it)'); END;`,

  // 10 (step 17): which block refers to which. A reference lives in the
  // content (a run with `r`, content.ts); this table only lists them, so
  // "who refers to this block" is one index lookup instead of reading every
  // block. It is derived (ADR 0001): local, not synced, not in the op log,
  // and rebuilt from content by the last statement here. Triggers keep it in
  // step with every write to content, so no writer can forget it. The block
  // referred to may not be in this database (not synced yet, say): no
  // foreign key. A rebuild of blocks must write these triggers out again.
  `CREATE TABLE block_refs (
     dst_id  TEXT NOT NULL,     -- the block referred to
     src_rid INTEGER NOT NULL,  -- the block whose content refers to it (blocks.rid)
     PRIMARY KEY (dst_id, src_rid)
   ) WITHOUT ROWID;
   CREATE INDEX block_refs_src ON block_refs(src_rid);
   CREATE TRIGGER block_refs_insert AFTER INSERT ON blocks
   BEGIN
     INSERT OR IGNORE INTO block_refs (dst_id, src_rid)
       SELECT json_extract(value, '$.r'), NEW.rid FROM json_each(NEW.content, '$.runs') WHERE json_extract(value, '$.r') IS NOT NULL;
   END;
   CREATE TRIGGER block_refs_update AFTER UPDATE OF content ON blocks
   BEGIN
     DELETE FROM block_refs WHERE src_rid = OLD.rid;
     INSERT OR IGNORE INTO block_refs (dst_id, src_rid)
       SELECT json_extract(value, '$.r'), NEW.rid FROM json_each(NEW.content, '$.runs') WHERE json_extract(value, '$.r') IS NOT NULL;
   END;
   INSERT OR IGNORE INTO block_refs (dst_id, src_rid)
     SELECT json_extract(j.value, '$.r'), b.rid FROM blocks b, json_each(b.content, '$.runs') j WHERE json_extract(j.value, '$.r') IS NOT NULL;`,

  // 11 (step 18c): the time zone days are counted in, set by the user, not
  // taken from the computer (a laptop that travels, a system set to another
  // zone). It belongs to the space, not to the device: every device must
  // agree on which day a block was written, so it is synced, and a change is
  // an op (entity 'space') like any change to a block. Null until set: the
  // app sets the computer's zone the first time it opens the space. Like
  // blocks, a space row changes only after its op: the trigger checks.
  // last_op_lseq has no REFERENCES clause: a column in a foreign key cannot
  // be dropped, and nothing deletes ops anyway (ops_no_delete).
  `ALTER TABLE spaces ADD COLUMN time_zone TEXT;
   ALTER TABLE spaces ADD COLUMN last_op_lseq INTEGER;
   CREATE TRIGGER spaces_update_needs_op BEFORE UPDATE ON spaces
   WHEN NEW.last_op_lseq IS OLD.last_op_lseq OR NEW.last_op_lseq IS NULL
     OR NOT EXISTS (SELECT 1 FROM ops WHERE lseq = NEW.last_op_lseq
                      AND entity = 'space' AND entity_id = OLD.id AND kind = 'update')
   BEGIN SELECT RAISE(ABORT, 'spaces: a change must follow its op'); END;`,

  // 12 (step 19, ADR 0004): everything the AI steps need, in one migration,
  // so no later step changes the tables again (decided 2026-12-08: the user
  // keeps real data here, and each upgrade is a risk to it).
  //
  // In the notes, two new kinds of block, made by what the user presses on
  // the panel. An item block says which item it is about and the block that
  // item started from; a response says what the user answered (and, for
  // later, the day). Both are fixed once made: they never become another
  // kind, nor another kind one of them, nor change what their props say;
  // taking one back is deleting it. A response is made only right under an
  // item block. The kinds a block may have are listed here too, so a kind
  // added later needs a migration, and a version that does not know it
  // refuses the file instead of reading those blocks as text.
  //
  // The panel: what the AI makes of the notes, all of it rebuildable from
  // them, in versions (decided when step 19 was reviewed). A review hands in
  // its changes at once and they become the next version: versions (which,
  // built on which, how far into the op log it had read, the opening
  // words); items and item_blocks hold one row per item, or per block of an
  // item, that a version changed, with why. A version shows each item as
  // its newest row at or before it, so what a version left alone shows as
  // it was. Nothing is updated or deleted: a version, once written, stays as
  // it was; going back is a new version. A version says how many rows it
  // writes, and takes no more, so nothing is slipped into it later.
  // surfacings: which item was brought back on which day, and why then.
  // None of these are blocks: they are not in the op log.
  `CREATE TRIGGER blocks_kind_known BEFORE INSERT ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   CREATE TRIGGER blocks_kind_known_update BEFORE UPDATE OF kind ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   CREATE TRIGGER blocks_fixed_kinds BEFORE UPDATE OF kind, props ON blocks
   WHEN (OLD.kind IN ('item', 'response') OR NEW.kind IN ('item', 'response'))
     AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props)
   BEGIN SELECT RAISE(ABORT, 'blocks: an item block or a response stays as it was made; delete it instead'); END;
   CREATE TRIGGER blocks_item_made BEFORE INSERT ON blocks
   WHEN NEW.kind = 'item' AND NOT (
     json_type(NEW.props, '$.item') = 'text' AND json_type(NEW.props, '$.start') = 'text'
     AND (SELECT count(*) FROM json_each(NEW.props)) = 2)
   BEGIN SELECT RAISE(ABORT, 'blocks: an item block holds its item and the block it started from'); END;
   CREATE TRIGGER blocks_response_made BEFORE INSERT ON blocks
   WHEN NEW.kind = 'response' AND NOT (
     NEW.parent_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM blocks WHERE id = NEW.parent_id AND kind = 'item' AND deleted_at IS NULL)
     AND json_extract(NEW.props, '$.answer') IN ('done', 'later', 'drop', 'not_item', 'not_done')
     AND CASE WHEN json_extract(NEW.props, '$.answer') = 'later'
       THEN json_type(NEW.props, '$.day') = 'text' AND (SELECT count(*) FROM json_each(NEW.props)) = 2
       ELSE (SELECT count(*) FROM json_each(NEW.props)) = 1 END)
   BEGIN SELECT RAISE(ABORT, 'blocks: a response is made right under an item block, and says one of its answers'); END;

   CREATE TABLE versions (
     id          TEXT PRIMARY KEY,                    -- UUIDv7
     space_id    TEXT NOT NULL REFERENCES spaces(id),
     n           INTEGER NOT NULL CHECK (n >= 1),     -- 1, 2, 3...: which version
     based_on    INTEGER,                             -- the version it changed: always the one before
     seen_lseq   INTEGER NOT NULL CHECK (seen_lseq >= 0), -- it has read the notes up to this op
     opening     TEXT,                                -- the opening words
     agent       TEXT,                                -- who reviewed (Claude Code, the app's own AI...)
     undoes      INTEGER,                             -- going back: the version it takes back
     item_rows   INTEGER NOT NULL CHECK (item_rows >= 0),  -- how many rows it writes to items
     block_rows  INTEGER NOT NULL CHECK (block_rows >= 0), -- and to item_blocks
     created_at  INTEGER NOT NULL,
     UNIQUE (space_id, n),
     CHECK ((n = 1 AND based_on IS NULL) OR based_on = n - 1),
     CHECK (undoes IS NULL OR undoes < n)
   );
   CREATE TRIGGER versions_next BEFORE INSERT ON versions
   WHEN NEW.n IS NOT (SELECT coalesce(max(n), 0) + 1 FROM versions WHERE space_id = NEW.space_id)
   BEGIN SELECT RAISE(ABORT, 'versions: a new version comes right after the newest'); END;
   CREATE TRIGGER versions_no_update BEFORE UPDATE ON versions
   BEGIN SELECT RAISE(ABORT, 'versions are never changed'); END;
   CREATE TRIGGER versions_no_delete BEFORE DELETE ON versions
   BEGIN SELECT RAISE(ABORT, 'versions are never changed'); END;

   CREATE TABLE items (
     id          TEXT NOT NULL,                       -- the item (UUIDv7), the same in every version
     n           INTEGER NOT NULL,                    -- the version that wrote this row
     space_id    TEXT NOT NULL,
     title       TEXT NOT NULL CHECK (trim(title) <> ''), -- one line: 给老王报价
     progress    TEXT NOT NULL DEFAULT '',            -- where it is now, whose move it is: 等财务给数
     due         TEXT CHECK (due IS NULL OR due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'), -- only when the words named a day
     state       TEXT NOT NULL CHECK (state IN ('open', 'done', 'dropped', 'gone')), -- gone: taken off the panel (merged, or a going back)
     next_step   TEXT NOT NULL DEFAULT '',            -- one small thing to start right away
     merged_into TEXT,                                -- merged: the item it went into
     why         TEXT NOT NULL CHECK (trim(why) <> ''), -- why this version changed it
     PRIMARY KEY (id, n),
     FOREIGN KEY (space_id, n) REFERENCES versions(space_id, n)
   ) WITHOUT ROWID;
   CREATE INDEX items_version ON items(space_id, n);
   CREATE TABLE item_blocks (
     item_id     TEXT NOT NULL,
     block_id    TEXT NOT NULL,                       -- no foreign key, as block_refs: it may not be synced yet
     n           INTEGER NOT NULL,                    -- the version that wrote this row
     space_id    TEXT NOT NULL,
     role        TEXT CHECK (role IS NULL OR role IN ('start', 'mention', 'result')), -- null: taken off in this version
     why         TEXT NOT NULL CHECK (trim(why) <> ''), -- why it counts (or no longer does)
     PRIMARY KEY (item_id, block_id, n),
     FOREIGN KEY (space_id, n) REFERENCES versions(space_id, n)
   ) WITHOUT ROWID;
   CREATE INDEX item_blocks_block ON item_blocks(block_id, n);
   CREATE INDEX item_blocks_version ON item_blocks(space_id, n);

   -- Rows go only into the newest version, up to the count it gave, and
   -- never change: a version is written whole, in one go, and then stays.
   CREATE TRIGGER items_into_newest BEFORE INSERT ON items
   WHEN NEW.n IS NOT (SELECT max(n) FROM versions WHERE space_id = NEW.space_id)
     OR (SELECT count(*) FROM items WHERE space_id = NEW.space_id AND n = NEW.n)
        >= (SELECT item_rows FROM versions WHERE space_id = NEW.space_id AND n = NEW.n)
   BEGIN SELECT RAISE(ABORT, 'items: written only with the newest version, as many as it says'); END;
   CREATE TRIGGER items_no_update BEFORE UPDATE ON items
   BEGIN SELECT RAISE(ABORT, 'items: a version, once written, stays as it was'); END;
   CREATE TRIGGER items_no_delete BEFORE DELETE ON items
   BEGIN SELECT RAISE(ABORT, 'items: a version, once written, stays as it was'); END;
   CREATE TRIGGER item_blocks_into_newest BEFORE INSERT ON item_blocks
   WHEN NEW.n IS NOT (SELECT max(n) FROM versions WHERE space_id = NEW.space_id)
     OR (SELECT count(*) FROM item_blocks WHERE space_id = NEW.space_id AND n = NEW.n)
        >= (SELECT block_rows FROM versions WHERE space_id = NEW.space_id AND n = NEW.n)
     OR NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND n <= NEW.n)
   BEGIN SELECT RAISE(ABORT, 'item_blocks: written only with the newest version, as many as it says, for an item there is'); END;
   CREATE TRIGGER item_blocks_no_update BEFORE UPDATE ON item_blocks
   BEGIN SELECT RAISE(ABORT, 'item_blocks: a version, once written, stays as it was'); END;
   CREATE TRIGGER item_blocks_no_delete BEFORE DELETE ON item_blocks
   BEGIN SELECT RAISE(ABORT, 'item_blocks: a version, once written, stays as it was'); END;

   CREATE TABLE surfacings (
     id       TEXT PRIMARY KEY,                       -- UUIDv7
     space_id TEXT NOT NULL REFERENCES spaces(id),
     item_id  TEXT NOT NULL,                          -- no foreign key: the panel may be rebuilt, this stays as history
     day      TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
     why      TEXT NOT NULL CHECK (trim(why) <> ''), -- why now
     at       INTEGER NOT NULL,
     UNIQUE (space_id, day, item_id)
   );
   CREATE TRIGGER surfacings_no_update BEFORE UPDATE ON surfacings
   BEGIN SELECT RAISE(ABORT, 'surfacings are append-only'); END;
   CREATE TRIGGER surfacings_no_delete BEFORE DELETE ON surfacings
   BEGIN SELECT RAISE(ABORT, 'surfacings are append-only'); END;`,
  // 13 (step 23): a response may be taken back, once, by marking it
  // withdrawn: its props gain exactly that, nothing else changes. Made
  // withdrawn it never is (blocks_response_made counts its keys).
  `DROP TRIGGER blocks_fixed_kinds;
   CREATE TRIGGER blocks_fixed_kinds BEFORE UPDATE OF kind, props ON blocks
   WHEN (OLD.kind IN ('item', 'response') OR NEW.kind IN ('item', 'response'))
     AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props)
     AND NOT (OLD.kind = 'response' AND NEW.kind = 'response'
       AND json_type(OLD.props, '$.withdrawn') IS NULL AND json_type(NEW.props, '$.withdrawn') = 'true'
       AND json_remove(NEW.props, '$.withdrawn') = json(OLD.props))
   BEGIN SELECT RAISE(ABORT, 'blocks: an item block or a response stays as it was made; a response may only be withdrawn'); END;`,
  // 14 (step 39, ADR 0006): micro-habits. Two new kinds of block: a habit
  // (a block the user wrote, saying how many times a day) and a habit log
  // (one time it was done: which habit, the day it counts for, who started
  // it, how much). A log sits at the top level, so counting it never asks
  // whether a block above it was deleted; once made it never changes kind,
  // props or level (deleted, it stops counting). The index counts a habit's
  // logs by day without reading the page (0.008 ms for a day, 0.09 ms for
  // eight weeks among 65,000 blocks, tried 2026-12-14).
  // habit_nudges: what the app did to remind the user, and what they did
  // with it. Not blocks, not in the op log, never synced: the app's own
  // record, rebuilt from nothing if lost (the rates start over).
  `DROP TRIGGER blocks_kind_known; DROP TRIGGER blocks_kind_known_update;
   CREATE TRIGGER blocks_kind_known BEFORE INSERT ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   CREATE TRIGGER blocks_kind_known_update BEFORE UPDATE OF kind ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   CREATE TRIGGER blocks_habit_log_made BEFORE INSERT ON blocks
   WHEN NEW.kind = 'habit_log' AND NOT (
     NEW.parent_id IS NULL
     AND json_type(NEW.props, '$.habit') = 'text'
     AND EXISTS (SELECT 1 FROM blocks WHERE id = json_extract(NEW.props, '$.habit') AND space_id = NEW.space_id
       AND kind = 'habit' AND deleted_at IS NULL)
     AND json_type(NEW.props, '$.day') = 'text'
     AND json_extract(NEW.props, '$.day') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
     AND json_extract(NEW.props, '$.by') IN ('reminder', 'self')
     AND (json_type(NEW.props, '$.amount') IS NULL
       OR (json_type(NEW.props, '$.amount') = 'integer' AND json_extract(NEW.props, '$.amount') BETWEEN 1 AND 9999))
     AND (SELECT count(*) FROM json_each(NEW.props)) = 3 + (json_type(NEW.props, '$.amount') IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'blocks: a habit log sits at the top level and names a habit there is, its day, and who started it'); END;
   CREATE TRIGGER blocks_habit_log_fixed BEFORE UPDATE OF kind, props, parent_id ON blocks
   WHEN (OLD.kind = 'habit_log' OR NEW.kind = 'habit_log')
     AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props OR NEW.parent_id IS NOT NULL)
   BEGIN SELECT RAISE(ABORT, 'blocks: a habit log stays as it was made, at the top level; delete it instead'); END;
   CREATE INDEX blocks_habit_logs ON blocks (space_id, json_extract(props, '$.habit'), json_extract(props, '$.day'))
   WHERE kind = 'habit_log';

   CREATE TABLE habit_nudges (
     id       TEXT PRIMARY KEY,                       -- UUIDv7
     space_id TEXT NOT NULL REFERENCES spaces(id),
     nudge    TEXT NOT NULL,                          -- the nudge this row is about: its shown row's id
     habit    TEXT NOT NULL,                          -- the habit block; no foreign key: it may go, this stays as history
     what     TEXT NOT NULL CHECK (what IN ('shown', 'done', 'later', 'skipped')),
     log      TEXT,                                   -- done: the habit log it made
     at       INTEGER NOT NULL,
     CHECK ((what = 'shown') = (nudge = id)),
     CHECK ((what = 'done') = (log IS NOT NULL))
   );
   CREATE INDEX habit_nudges_at ON habit_nudges(space_id, at);
   CREATE INDEX habit_nudges_nudge ON habit_nudges(nudge);
   CREATE TRIGGER habit_nudges_answer BEFORE INSERT ON habit_nudges
   WHEN NEW.what <> 'shown' AND NOT (
     EXISTS (SELECT 1 FROM habit_nudges WHERE id = NEW.nudge AND what = 'shown' AND habit = NEW.habit AND space_id = NEW.space_id)
     AND NOT EXISTS (SELECT 1 FROM habit_nudges WHERE nudge = NEW.nudge AND what <> 'shown')
     AND (NEW.log IS NULL OR EXISTS (SELECT 1 FROM blocks WHERE id = NEW.log AND kind = 'habit_log'
       AND json_extract(props, '$.habit') = NEW.habit)))
   BEGIN SELECT RAISE(ABORT, 'habit_nudges: one answer to a nudge that was shown; done names a log of its habit'); END;
   CREATE TRIGGER habit_nudges_no_update BEFORE UPDATE ON habit_nudges
   BEGIN SELECT RAISE(ABORT, 'habit_nudges are append-only'); END;
   CREATE TRIGGER habit_nudges_no_delete BEFORE DELETE ON habit_nudges
   BEGIN SELECT RAISE(ABORT, 'habit_nudges are append-only'); END;`,
  // 15 (step 44, ADR 0007): a day's plan. The AI's side, two tables written
  // like the panel's versions: `plans`, one row per version of one day's
  // plan (1, 2, 3... per day, each built on the one before; `seen` how far
  // it read the notes, `from_time` the time it plans from, `note` its
  // thinking and what it left out today and why, `slots` how many slot rows
  // it writes), and `plan_slots`, every slot of that version (a day is ten
  // or so rows, so each version holds them all). Append-only, rows only into
  // that day's newest version and no more than it said, at most one main
  // slot. Not blocks, not in the op log: deleted, they are planned again.
  // What is checked here is each row's shape; how a version fits the one
  // before (slots before `from` copied, no overlap, habits that are there)
  // is checkPlan's (step 45).
  // The user's side is one new kind of block, `plan_slot`: at the top level,
  // its words, kind and props fixed once made (its words copy the slot's
  // title). And a habit log may be `by: 'plan'`: ticked on the timeline.
  `DROP TRIGGER blocks_kind_known; DROP TRIGGER blocks_kind_known_update;
   CREATE TRIGGER blocks_kind_known BEFORE INSERT ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log', 'plan_slot')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   CREATE TRIGGER blocks_kind_known_update BEFORE UPDATE OF kind ON blocks
   WHEN NEW.kind NOT IN ('text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log', 'plan_slot')
   BEGIN SELECT RAISE(ABORT, 'blocks: unknown kind'); END;
   DROP TRIGGER blocks_habit_log_made;
   CREATE TRIGGER blocks_habit_log_made BEFORE INSERT ON blocks
   WHEN NEW.kind = 'habit_log' AND NOT (
     NEW.parent_id IS NULL
     AND json_type(NEW.props, '$.habit') = 'text'
     AND EXISTS (SELECT 1 FROM blocks WHERE id = json_extract(NEW.props, '$.habit') AND space_id = NEW.space_id
       AND kind = 'habit' AND deleted_at IS NULL)
     AND json_type(NEW.props, '$.day') = 'text'
     AND json_extract(NEW.props, '$.day') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
     AND json_extract(NEW.props, '$.by') IN ('reminder', 'self', 'plan')
     AND (json_type(NEW.props, '$.amount') IS NULL
       OR (json_type(NEW.props, '$.amount') = 'integer' AND json_extract(NEW.props, '$.amount') BETWEEN 1 AND 9999))
     AND (SELECT count(*) FROM json_each(NEW.props)) = 3 + (json_type(NEW.props, '$.amount') IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'blocks: a habit log sits at the top level and names a habit there is, its day, and who started it'); END;
   CREATE TRIGGER blocks_plan_slot_made BEFORE INSERT ON blocks
   WHEN NEW.kind = 'plan_slot' AND NOT (
     NEW.parent_id IS NULL
     AND json_type(NEW.props, '$.day') = 'text'
     AND json_extract(NEW.props, '$.day') GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
     AND json_type(NEW.props, '$.plan') = 'text'
     AND CASE WHEN json_type(NEW.props, '$.slot') IS NULL
       THEN (SELECT count(*) FROM json_each(NEW.props)) = 2
       ELSE json_type(NEW.props, '$.slot') = 'text' AND json_type(NEW.props, '$.time') = 'text'
         AND (json_extract(NEW.props, '$.time') GLOB '[0-2][0-9]:[0-5][0-9]–[0-2][0-9]:[0-5][0-9]' OR json_extract(NEW.props, '$.time') GLOB '[0-2][0-9]:[0-5][0-9]–')
         AND (SELECT count(*) FROM json_each(NEW.props)) = 4 END)
   BEGIN SELECT RAISE(ABORT, 'blocks: a plan slot block sits at the top level and names its day, the plan, and its slot with its time or none'); END;
   CREATE TRIGGER blocks_plan_slot_fixed BEFORE UPDATE OF kind, props, parent_id, content ON blocks
   WHEN (OLD.kind = 'plan_slot' OR NEW.kind = 'plan_slot')
     AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props OR NEW.parent_id IS NOT NULL OR NEW.content IS NOT OLD.content)
   BEGIN SELECT RAISE(ABORT, 'blocks: a plan slot block stays as it was made, at the top level; delete it instead'); END;
   CREATE INDEX blocks_plan_slots ON blocks (space_id, json_extract(props, '$.day')) WHERE kind = 'plan_slot';

   CREATE TABLE plans (
     id         TEXT PRIMARY KEY,                     -- UUIDv7
     space_id   TEXT NOT NULL REFERENCES spaces(id),
     day        TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
     n          INTEGER NOT NULL CHECK (n >= 1),      -- 1, 2, 3...: which version of that day's plan
     based_on   INTEGER,                              -- the version it changed: always the one before
     seen       INTEGER NOT NULL CHECK (seen >= 0),   -- it read the notes up to this op
     from_time  TEXT NOT NULL CHECK (from_time GLOB '[0-2][0-9]:[0-5][0-9]' AND from_time < '24:00'), -- slots before it are copied
     agent      TEXT,                                 -- who planned (Claude Code, the app's own AI...)
     note       TEXT NOT NULL DEFAULT '',             -- its thinking; what it left out today, and why
     slots      INTEGER NOT NULL CHECK (slots >= 0),  -- how many rows it writes to plan_slots
     made_at    INTEGER NOT NULL,
     UNIQUE (space_id, day, n),
     CHECK ((n = 1 AND based_on IS NULL) OR based_on = n - 1)
   );
   CREATE TRIGGER plans_next BEFORE INSERT ON plans
   WHEN NEW.n IS NOT (SELECT coalesce(max(n), 0) + 1 FROM plans WHERE space_id = NEW.space_id AND day = NEW.day)
   BEGIN SELECT RAISE(ABORT, 'plans: a new version comes right after that day''s newest'); END;
   CREATE TRIGGER plans_no_update BEFORE UPDATE ON plans
   BEGIN SELECT RAISE(ABORT, 'plans are never changed'); END;
   CREATE TRIGGER plans_no_delete BEFORE DELETE ON plans
   BEGIN SELECT RAISE(ABORT, 'plans are never changed'); END;

   CREATE TABLE plan_slots (
     plan       TEXT NOT NULL REFERENCES plans(id),   -- the version this row belongs to
     slot       TEXT NOT NULL,                        -- its code (UUIDv7), the same in every version of the day
     start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00'),
     end_time   TEXT CHECK (end_time IS NULL OR (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time < '24:00')), -- null: "later"; before start: past midnight
     title      TEXT NOT NULL CHECK (trim(title) <> '' AND instr(title, char(10)) = 0), -- one line: what to do
     item       TEXT,                                 -- the panel item it is for; no foreign key, as item_blocks
     main       INTEGER NOT NULL DEFAULT 0 CHECK (main IN (0, 1)), -- the most important: one a version at most
     why        TEXT NOT NULL CHECK (trim(why) <> ''), -- why here: an item, the user's words, or a fact of today
     habits     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(habits) AND json_type(habits) = 'array'), -- [{habit, at?, amount?}]
     PRIMARY KEY (plan, slot)
   ) WITHOUT ROWID;
   CREATE INDEX plan_slots_slot ON plan_slots(slot);
   CREATE TRIGGER plan_slots_into_newest BEFORE INSERT ON plan_slots
   WHEN NEW.plan IS NOT (SELECT p.id FROM plans p JOIN plans q ON q.space_id = p.space_id AND q.day = p.day
       WHERE q.id = NEW.plan ORDER BY p.n DESC LIMIT 1)
     OR (SELECT count(*) FROM plan_slots WHERE plan = NEW.plan) >= (SELECT slots FROM plans WHERE id = NEW.plan)
   BEGIN SELECT RAISE(ABORT, 'plan_slots: written only with that day''s newest version, as many as it says'); END;
   CREATE TRIGGER plan_slots_one_main BEFORE INSERT ON plan_slots
   WHEN NEW.main = 1 AND EXISTS (SELECT 1 FROM plan_slots WHERE plan = NEW.plan AND main = 1)
   BEGIN SELECT RAISE(ABORT, 'plan_slots: one main slot a version, at most'); END;
   CREATE TRIGGER plan_slots_no_update BEFORE UPDATE ON plan_slots
   BEGIN SELECT RAISE(ABORT, 'plan_slots: a version, once written, stays as it was'); END;
   CREATE TRIGGER plan_slots_no_delete BEFORE DELETE ON plan_slots
   BEGIN SELECT RAISE(ABORT, 'plan_slots: a version, once written, stays as it was'); END;`,
  // 16 (ADR 0008): erasing for good. A deleted block may be erased: its words
  // go from its row, from every op that held them, from the search index and
  // from the copies the program made of them. The row, its id and its place
  // stay, empty, so nothing that points at it breaks and the log still says
  // what happened when. Until now the triggers refused any change to history;
  // they still do, but for one: words may become nothing. Never other words,
  // and never anything but words:
  //   ops         the content of an erased block's ops, or of a block whose
  //               words are a copy (an item block's, a slot block's), may
  //               become empty; a reference's copy of words may become ''
  //   the panel,  a line the AI wrote may become '…' (or empty where it may
  //   the plans   be): what it says of an erased block goes with it
  // An erased block is deleted, holds no words, and never changes again.
  `ALTER TABLE blocks ADD COLUMN erased_at INTEGER;
   CREATE INDEX blocks_erased ON blocks(space_id, id) WHERE erased_at IS NOT NULL;
   DROP TRIGGER IF EXISTS blocks_rev_steps;
   CREATE TRIGGER blocks_rev_steps BEFORE UPDATE ON blocks
   WHEN NEW.rev IS NOT (CASE
     WHEN NEW.collapsed IS NOT OLD.collapsed
       AND NEW.content IS OLD.content AND NEW.plain_text IS OLD.plain_text
       AND NEW.kind IS OLD.kind AND NEW.props IS OLD.props
       AND NEW.parent_id IS OLD.parent_id AND NEW.order_key IS OLD.order_key
       AND NEW.created_at IS OLD.created_at AND NEW.deleted_at IS OLD.deleted_at
       AND NEW.erased_at IS OLD.erased_at
     THEN OLD.rev ELSE OLD.rev + 1 END)
   BEGIN SELECT RAISE(ABORT, 'blocks: rev must increase by exactly 1 (a fold alone keeps it)'); END;
   CREATE TRIGGER blocks_erased_stays BEFORE UPDATE ON blocks
   WHEN OLD.erased_at IS NOT NULL OR (NEW.erased_at IS NOT NULL
     AND (NEW.deleted_at IS NULL OR NEW.plain_text <> '' OR json(NEW.content) <> '{"v":1,"runs":[]}'))
   BEGIN SELECT RAISE(ABORT, 'blocks: an erased block is deleted, holds no words, and never changes again'); END;
   DROP TRIGGER IF EXISTS blocks_plan_slot_fixed;
   CREATE TRIGGER blocks_plan_slot_fixed BEFORE UPDATE OF kind, props, parent_id, content ON blocks
   WHEN (OLD.kind = 'plan_slot' OR NEW.kind = 'plan_slot')
     AND (NEW.kind IS NOT OLD.kind OR NEW.props IS NOT OLD.props OR NEW.parent_id IS NOT NULL
       OR (NEW.content IS NOT OLD.content AND json(NEW.content) <> '{"v":1,"runs":[]}'))
   BEGIN SELECT RAISE(ABORT, 'blocks: a plan slot block stays as it was made, at the top level; delete it instead'); END;

   DROP TRIGGER IF EXISTS ops_no_update;
   CREATE TRIGGER ops_no_update BEFORE UPDATE ON ops
   WHEN NOT (
     NEW.lseq IS OLD.lseq AND NEW.id IS OLD.id AND NEW.space_id IS OLD.space_id AND NEW.at IS OLD.at
     AND NEW.entity IS OLD.entity AND NEW.entity_id IS OLD.entity_id AND NEW.kind IS OLD.kind AND NEW.base_rev IS OLD.base_rev
     AND OLD.entity = 'block' AND json_type(OLD.patch, '$.content.runs') = 'array'
     AND json_remove(NEW.patch, '$.content') = json_remove(OLD.patch, '$.content')
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL)
     AND (
       (json_extract(NEW.patch, '$.content') = '{"v":1,"runs":[]}'
         AND EXISTS (SELECT 1 FROM blocks WHERE id = OLD.entity_id AND (erased_at IS NOT NULL OR kind IN ('item', 'plan_slot'))))
       OR (json_remove(NEW.patch, '$.content.runs') = json_remove(OLD.patch, '$.content.runs')
         AND json_array_length(NEW.patch, '$.content.runs') = json_array_length(OLD.patch, '$.content.runs')
         AND NOT EXISTS (SELECT 1 FROM json_each(OLD.patch, '$.content.runs') r
           WHERE json_extract(NEW.patch, '$.content.runs[' || r.key || ']') IS NOT json(r.value)
             AND (json_extract(r.value, '$.r') IS NULL
               OR json_extract(NEW.patch, '$.content.runs[' || r.key || ']') IS NOT json_set(r.value, '$.t', ''))))))
   BEGIN SELECT RAISE(ABORT, 'ops are append-only (words may only be erased, ADR 0008)'); END;

   DROP TRIGGER IF EXISTS versions_no_update;
   CREATE TRIGGER versions_no_update BEFORE UPDATE ON versions
   WHEN NOT (NEW.opening IS NULL AND NEW.id IS OLD.id AND NEW.space_id IS OLD.space_id AND NEW.n IS OLD.n AND NEW.based_on IS OLD.based_on
     AND NEW.seen_lseq IS OLD.seen_lseq AND NEW.agent IS OLD.agent AND NEW.undoes IS OLD.undoes AND NEW.item_rows IS OLD.item_rows
     AND NEW.block_rows IS OLD.block_rows AND NEW.created_at IS OLD.created_at
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'versions are never changed'); END;
   DROP TRIGGER IF EXISTS items_no_update;
   CREATE TRIGGER items_no_update BEFORE UPDATE ON items
   WHEN NOT (NEW.id IS OLD.id AND NEW.n IS OLD.n AND NEW.space_id IS OLD.space_id AND NEW.due IS OLD.due AND NEW.state IS OLD.state
     AND NEW.merged_into IS OLD.merged_into AND NEW.title IN (OLD.title, '…') AND NEW.progress IN (OLD.progress, '')
     AND NEW.next_step IN (OLD.next_step, '') AND NEW.why IN (OLD.why, '…')
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'items: a version, once written, stays as it was'); END;
   DROP TRIGGER IF EXISTS item_blocks_no_update;
   CREATE TRIGGER item_blocks_no_update BEFORE UPDATE ON item_blocks
   WHEN NOT (NEW.item_id IS OLD.item_id AND NEW.block_id IS OLD.block_id AND NEW.n IS OLD.n AND NEW.space_id IS OLD.space_id
     AND NEW.role IS OLD.role AND NEW.why IN (OLD.why, '…')
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'item_blocks: a version, once written, stays as it was'); END;
   DROP TRIGGER IF EXISTS surfacings_no_update;
   CREATE TRIGGER surfacings_no_update BEFORE UPDATE ON surfacings
   WHEN NOT (NEW.id IS OLD.id AND NEW.space_id IS OLD.space_id AND NEW.item_id IS OLD.item_id AND NEW.day IS OLD.day AND NEW.at IS OLD.at
     AND NEW.why IN (OLD.why, '…')
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'surfacings are append-only'); END;
   DROP TRIGGER IF EXISTS plans_no_update;
   CREATE TRIGGER plans_no_update BEFORE UPDATE ON plans
   WHEN NOT (NEW.id IS OLD.id AND NEW.space_id IS OLD.space_id AND NEW.day IS OLD.day AND NEW.n IS OLD.n AND NEW.based_on IS OLD.based_on
     AND NEW.seen IS OLD.seen AND NEW.from_time IS OLD.from_time AND NEW.agent IS OLD.agent AND NEW.slots IS OLD.slots AND NEW.made_at IS OLD.made_at
     AND NEW.note IN (OLD.note, '')
     AND EXISTS (SELECT 1 FROM blocks WHERE space_id = OLD.space_id AND erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'plans are never changed'); END;
   DROP TRIGGER IF EXISTS plan_slots_no_update;
   CREATE TRIGGER plan_slots_no_update BEFORE UPDATE ON plan_slots
   WHEN NOT (NEW.plan IS OLD.plan AND NEW.slot IS OLD.slot AND NEW.start_time IS OLD.start_time AND NEW.end_time IS OLD.end_time
     AND NEW.item IS OLD.item AND NEW.main IS OLD.main AND NEW.habits IS OLD.habits
     AND NEW.title IN (OLD.title, '…') AND NEW.why IN (OLD.why, '…')
     AND EXISTS (SELECT 1 FROM blocks WHERE erased_at IS NOT NULL))
   BEGIN SELECT RAISE(ABORT, 'plan_slots: a version, once written, stays as it was'); END;`,
];

/** The schema version a fully upgraded database has. */
export const SCHEMA_VERSION = MIGRATIONS.length;

type Row = Record<string, unknown>;

// One step up the page (see `rowsBefore`). `parent_id IS ?` matches NULL (top
// level) too, and still uses the index. Exported for the query-plan test.
export const PREV_SIBLING_SQL = `SELECT * FROM blocks WHERE space_id = ? AND parent_id IS ? AND deleted_at IS NULL
  AND (order_key, id) < (?, ?) ORDER BY order_key DESC, id DESC LIMIT 1`;
export const LAST_CHILD_SQL = `SELECT * FROM blocks WHERE space_id = ? AND parent_id IS ? AND deleted_at IS NULL
  ORDER BY order_key DESC, id DESC LIMIT 1`;
// One step down the page (see `rowsAfter`): the same index, read the other way.
export const NEXT_SIBLING_SQL = `SELECT * FROM blocks WHERE space_id = ? AND parent_id IS ? AND deleted_at IS NULL
  AND (order_key, id) > (?, ?) ORDER BY order_key, id LIMIT 1`;
export const FIRST_CHILD_SQL = `SELECT * FROM blocks WHERE space_id = ? AND parent_id IS ? AND deleted_at IS NULL
  ORDER BY order_key, id LIMIT 1`;

// Who refers to these blocks (step 17). CROSS JOIN keeps block_refs as the
// outer table: left to itself, SQLite walks every live block in the space
// and looks each up in block_refs (1.1 s for 300 ids in 50,000 blocks,
// instead of under a millisecond). Exported for the query-plan test.
export const REF_COUNTS_SQL = `SELECT r.dst_id AS dst, b.parent_id AS parent_id, b.id AS id
  FROM block_refs r CROSS JOIN blocks b ON b.rid = r.src_rid
  WHERE r.dst_id IN (SELECT value FROM json_each(?)) AND b.space_id = ? AND b.deleted_at IS NULL`;

/**
 * The database was written by a newer Wastebook than this one: it has run
 * migrations this version does not know. Opening it would read and write a
 * schema this code was not written for, so it is refused, untouched.
 */
export class NewerDatabaseError extends Error {
  readonly found: number;
  readonly known: number;
  constructor(found: number, known: number) {
    super(`written by a newer Wastebook (data version ${found}; this one knows up to ${known}); open it with that version. Nothing was changed`);
    this.name = 'NewerDatabaseError';
    this.found = found;
    this.known = known;
  }
}

/** A migration failed. It was rolled back: the database is as it was before it, at version `from`. */
export class MigrationError extends Error {
  readonly from: number;
  readonly failed: number;
  constructor(from: number, failed: number, cause: unknown) {
    super(`upgrading the data to version ${failed} failed and was rolled back; it is still at version ${from}: ${(cause as Error)?.message ?? String(cause)}`, { cause });
    this.name = 'MigrationError';
    this.from = from;
    this.failed = failed;
  }
}

export type StoreOptions = {
  /**
   * A folder to copy the database into before upgrading it (packaged app,
   * step 18b): `wastebook-v<version>-<time>.db`, one per upgrade, never
   * removed by the app. Only when there is something to upgrade and the
   * database already has a schema; none for a new database or ':memory:'.
   */
  backups?: string;
};

export class Store {
  readonly db: DatabaseSync;
  readonly spaceId: string;
  /** Where the copy taken before this open's upgrade went, if one was taken. */
  readonly backup: string | null = null;

  constructor(path: string, opts: StoreOptions = {}) {
    // Under `node --test` (which sets NODE_TEST_CONTEXT; the window tests pass
    // it on to Electron) the user's own data is refused before it is opened.
    if (process.env.NODE_TEST_CONTEXT !== undefined && usersData(path)) throw new Error(`refused under test: ${path} is the user's data; use a temporary file (WASTEBOOK_DB), never get around this check`);
    this.db = new DatabaseSync(path);
    try {
      // Step 18d: the app and `wb` (an agent's hands) share the file. A
      // write that finds another process writing waits for it (up to 5 s)
      // instead of failing with "database is locked". First, so that even
      // switching to WAL waits.
      this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      this.backup = this.migrate(path, opts.backups);
      this.spaceId = this.openSpace();
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  add(content0: Content, opts: AddOptions = {}): Block {
    const now = opts.now ?? Date.now();
    const content = normalize(content0); // one stored form (step 16d); refuses marks nothing knows
    return this.tx(() => {
      // Reading the neighbours and writing happen in one transaction, so two
      // writers (say, the CLI and later the app) cannot pick the same gap.
      const given = [opts.after, opts.before, opts.parent].filter((x) => x !== undefined).length;
      if (given > 1) throw new Error('add: give at most one of after, before, parent');
      const place: Place = opts.after !== undefined ? { after: opts.after }
        : opts.before !== undefined ? { before: opts.before }
        : { parent: opts.parent ?? null };
      const { kind, props } = checkKind(opts.kind ?? 'text', opts.props ?? {});
      const { parentId, orderKey } = this.locate(place, now, null);
      // Step 19: a response answers the item block it sits right under; an
      // item block starts from a block that is there. (Triggers check the first too.)
      if (kind === 'response' && (parentId === null || this.get(parentId)?.kind !== 'item')) throw new KindError('a response goes right under an item block');
      // Step 39: a habit log sits at the top level and is a time of a habit
      // that is there. (Triggers check both too.)
      if (kind === 'habit_log') {
        if (parentId !== null) throw new KindError('a habit log sits at the top level');
        const h = this.get(props.habit!);
        if (!h || h.deletedAt !== null || h.kind !== 'habit') throw new NotFoundError(`habit ${props.habit}`);
      }
      // Step 44: a slot block sits at the top level (a trigger checks it too).
      if (kind === 'plan_slot' && parentId !== null) throw new KindError('a slot block sits at the top level');
      if (kind === 'item') {
        const start = this.get(props.start!);
        if (!start || start.deletedAt !== null) throw new NotFoundError(`block ${props.start} (where the item started)`);
      }
      const id = uuidv7(now);
      const block: Block = { id, spaceId: this.spaceId, content, parentId, orderKey, rev: 1, createdAt: now, deletedAt: null, erasedAt: null, collapsed: false, kind, props };
      const patch: BlockPatch = { content, order_key: orderKey, created_at: now };
      if (parentId !== null) patch.parent_id = parentId;
      if (kind !== 'text') Object.assign(patch, { kind, props }); // a text block's op looks as it did before step 16c
      const lseq = this.appendOp(now, id, 'create', null, patch);
      this.db
        .prepare(`INSERT INTO blocks (id, space_id, parent_id, content, plain_text, order_key, created_at, kind, props, last_op_lseq)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, block.spaceId, parentId, JSON.stringify(content), plainText(content), orderKey, now, kind, JSON.stringify(props), lseq);
      return block;
    });
  }

  /**
   * Replace a block's content. `baseRev` is the rev the caller last read: if
   * the block has moved on since, nothing is written and ConflictError says
   * what the current rev is, so the caller can reload and decide.
   */
  edit(id: string, baseRev: number, content: Content, now: number = Date.now()): Block {
    return this.update(id, baseRev, { content }, now);
  }

  /**
   * Change what a block says: its text, its kind (with the props that kind
   * needs), or both, in one op. Ticking a to-do is this too (step 16c): it
   * bumps rev, and a change made elsewhere from the same rev is a conflict.
   * Kind and props go together; a kind given without props gets its defaults
   * (a to-do not done). Nothing to change is refused.
   */
  update(id: string, baseRev: number, change: BlockChange, now: number = Date.now()): Block {
    const patch: BlockPatch = {};
    if (change.content !== undefined) patch.content = normalize(change.content);
    if (change.kind !== undefined) Object.assign(patch, checkKind(change.kind, change.props ?? {}));
    else if (change.props !== undefined) throw new Error('update: props go with a kind');
    if (Object.keys(patch).length === 0) throw new Error('update: nothing to change');
    return this.change(id, baseRev, now, 'update', () => {
      // Step 19: an item block or a response stays as it was made (FIXED_KINDS).
      const was = this.get(id)!;
      if (patch.kind !== undefined && (FIXED_KINDS.includes(was.kind) || FIXED_KINDS.includes(patch.kind))
        && (patch.kind !== was.kind || JSON.stringify(patch.props) !== JSON.stringify(was.props))) {
        throw new KindError('an item block, a response, a habit log or a slot block stays as it was made; delete it instead');
      }
      // Step 44: a slot block's words are a copy of its slot's title, kept so it reads without the plans.
      if (was.kind === 'plan_slot' && patch.content !== undefined && JSON.stringify(patch.content) !== JSON.stringify(was.content)) {
        throw new KindError('a slot block\'s words stay as they were made; write under it instead');
      }
      return patch;
    });
  }

  /**
   * Take a response back (step 23): it stays where it is, its words too, and
   * is marked withdrawn, once. An edit (rev + 1, can conflict). Refused
   * (KindError) for any other block, or one already withdrawn.
   */
  withdraw(id: string, baseRev: number, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'update', () => {
      const was = this.get(id)!;
      if (was.kind !== 'response') throw new KindError('only a response can be withdrawn');
      if (was.props.withdrawn) throw new KindError('this response is already withdrawn');
      return { kind: 'response', props: { ...was.props, withdrawn: true } };
    });
  }

  /** Hide a block from the page. Its row, content, position and history stay. */
  delete(id: string, baseRev: number, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'delete', () => ({ deleted_at: now }));
  }

  /** Bring a deleted block back, in the same place. */
  restore(id: string, baseRev: number, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'restore', () => ({ deleted_at: null }), true);
  }

  /**
   * Put a block somewhere else: right after or right before another block, or
   * last under a parent (null = the top level). Everything under it comes along. Refused
   * with CycleError if the new parent is the block itself or inside it.
   */
  move(id: string, baseRev: number, to: Place, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'move', () => {
      const { parentId, orderKey } = this.locate(to, now, id);
      // Step 23: a response answers the item block it sits under; moved out,
      // it would stop answering without a word. To take it back, delete it.
      const b = this.get(id)!;
      if (b.kind === 'response' && parentId !== b.parentId) throw new KindError('a response stays under its item block; delete it instead');
      // Step 39: a habit log sits at the top level, so counting it never asks about the blocks above it.
      if (b.kind === 'habit_log' && parentId !== null) throw new KindError('a habit log sits at the top level');
      // Step 44: so does a slot block (ADR 0007).
      if (b.kind === 'plan_slot' && parentId !== null) throw new KindError('a slot block sits at the top level');
      return { parent_id: parentId, order_key: orderKey };
    });
  }

  /**
   * Fold a block (the page shows it, but not what is inside it), or unfold it.
   * Not an edit: it takes no rev, keeps the block's rev, and never conflicts
   * with an edit or move made elsewhere. Between two folds the later one wins.
   */
  fold(id: string, collapsed: boolean, now: number = Date.now()): Block {
    return this.tx(() => {
      const row = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as Row | undefined;
      if (!row || row.deleted_at !== null) throw new NotFoundError(`block ${id}`);
      this.mustBeInSight(row.parent_id as string | null, id);
      const lseq = this.appendOp(now, id, 'fold', row.rev as number, { collapsed });
      this.db.prepare('UPDATE blocks SET collapsed = ?, last_op_lseq = ? WHERE id = ?').run(collapsed ? 1 : 0, lseq, id);
      return this.get(id)!;
    });
  }

  /** Deleted blocks, most recently deleted first; not those erased (nothing is left of them). */
  trash(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? AND deleted_at IS NOT NULL AND erased_at IS NULL ORDER BY deleted_at DESC, id DESC LIMIT ?')
      .all(this.spaceId, limit) as Row[];
    return rows.map(toBlock);
  }

  /** Ops after `lseq` (0 = from the beginning), oldest first, at most `limit`. */
  changesSince(lseq: number, limit: number): Op[] {
    const rows = this.db
      .prepare('SELECT * FROM ops WHERE space_id = ? AND lseq > ? ORDER BY lseq LIMIT ?')
      .all(this.spaceId, lseq, limit) as Row[];
    return rows.map(toOp);
  }

  /**
   * The last `limit` live top-level blocks, top to bottom: the bottom of the
   * page. What sits under them comes from `children`.
   */
  tail(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? AND parent_id IS NULL AND deleted_at IS NULL ORDER BY order_key DESC, id DESC LIMIT ?')
      .all(this.spaceId, limit) as Row[];
    return rows.reverse().map(toBlock);
  }

  /**
   * Every live top-level block's id and creation time, top to bottom (step
   * 18c: which days the page has, for the day rail). Two columns per row,
   * read straight off the sibling index: a year of a busy journal is a few
   * thousand rows.
   */
  topTimes(): { id: string; createdAt: number }[] {
    return (this.db
      .prepare('SELECT id, created_at FROM blocks WHERE space_id = ? AND parent_id IS NULL AND deleted_at IS NULL ORDER BY order_key, id')
      .all(this.spaceId) as { id: string; created_at: number }[]).map((r) => ({ id: r.id, createdAt: r.created_at }));
  }

  /** The live children of each of these blocks, in order, in one query. Blocks with none are left out. */
  children(parentIds: string[]): Map<string, Block[]> {
    const out = new Map<string, Block[]>();
    if (parentIds.length === 0) return out;
    // `IN (SELECT value FROM json_each(?))` uses the index; a JOIN on json_each does not (ADR 0001).
    const rows = this.db
      .prepare(`SELECT * FROM blocks WHERE space_id = ? AND parent_id IN (SELECT value FROM json_each(?))
                  AND deleted_at IS NULL ORDER BY parent_id, order_key, id`)
      .all(this.spaceId, JSON.stringify(parentIds)) as Row[];
    for (const r of rows) {
      const b = toBlock(r);
      const list = out.get(b.parentId!);
      if (list) list.push(b);
      else out.set(b.parentId!, [b]);
    }
    return out;
  }

  /**
   * These blocks in page order, each followed by everything under it (live
   * blocks only), with its depth below them: the page as it is shown.
   * Children are fetched one level at a time: one query per level, not per block.
   * Not inside a folded block, as the window shows it; `insideFolded` (step
   * 18d, `wb`) goes in anyway: folding is how the window shows a block, and
   * whoever reads the notes through `wb` sees all of them.
   */
  outline(top: Block[], opts: { insideFolded?: boolean } = {}): OutlineRow[] {
    const kids = new Map<string, Block[]>();
    for (let level = top; level.length > 0; ) {
      const found = this.children(level.filter((b) => opts.insideFolded || !b.collapsed).map((b) => b.id));
      for (const [id, list] of found) kids.set(id, list);
      level = [...found.values()].flat();
    }
    const out: OutlineRow[] = [];
    const walk = (blocks: Block[], depth: number): void => {
      for (const block of blocks) {
        out.push({ block, depth });
        walk(kids.get(block.id) ?? [], depth + 1);
      }
    };
    walk(top, 0);
    return out;
  }

  /**
   * The `limit` rows of the page just above block `id` (null: the last rows of
   * the page, the last one included), in page order, each with its depth.
   * `context` is the blocks the first of those rows sits in, outermost first:
   * their own lines are further up. `atTop`: nothing is above the first row.
   *
   * Walks up one row at a time: the row above a block is the deepest last
   * block under its previous sibling, or else its parent. Each step is one
   * lookup in the live-siblings index (the position is compared as
   * `(order_key, id) < (?, ?)`: written with OR, the index finds only the
   * parent, not the place), so the cost follows `limit`, not the page size.
   */
  rowsBefore(id: string | null, limit: number): { context: OutlineRow[]; rows: OutlineRow[]; atTop: boolean } {
    const prevSibling = this.db.prepare(PREV_SIBLING_SQL);
    const lastChild = this.db.prepare(LAST_CHILD_SQL);
    const byId = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?');
    // Never into a folded block: what it holds is not on the page.
    const deepestLast = (r: Row, depth: number): { r: Row; depth: number } => {
      for (let kid; r.collapsed !== 1 && (kid = lastChild.get(this.spaceId, r.id as string) as Row | undefined); depth++) r = kid;
      return { r, depth };
    };
    const above = (r: Row, depth: number): { r: Row; depth: number } | null => {
      const prev = prevSibling.get(this.spaceId, r.parent_id as string | null, r.order_key as string, r.id as string) as Row | undefined;
      if (prev) return deepestLast(prev, depth);
      if (r.parent_id === null) return null;
      return { r: byId.get(this.spaceId, r.parent_id as string) as Row, depth: depth - 1 };
    };

    const found: OutlineRow[] = []; // bottom up
    let at: { r: Row; depth: number } | null;
    if (id === null) {
      const last = lastChild.get(this.spaceId, null) as Row | undefined;
      at = last ? deepestLast(last, 0) : null;
    } else {
      const self = byId.get(this.spaceId, id) as Row | undefined;
      if (!self || self.deleted_at !== null) throw new NotFoundError(`block ${id}`);
      this.mustBeInSight(self.parent_id as string | null, id);
      at = above(self, this.ancestry(id).length - 1);
    }
    for (; at && found.length < limit; at = above(at.r, at.depth)) found.push({ block: toBlock(at.r), depth: at.depth });
    if (found.length === 0) return { context: [], rows: [], atTop: true };

    const rows = found.reverse();
    const context: OutlineRow[] = [];
    for (let p = rows[0]!.block.parentId; p !== null;) {
      const b = toBlock(byId.get(this.spaceId, p) as Row);
      context.unshift({ block: b, depth: 0 });
      p = b.parentId;
    }
    context.forEach((c, d) => { c.depth = d; });
    return { context, rows, atTop: at === null };
  }

  /**
   * The `limit` rows of the page just below block `id` (null: from the top of
   * the page, the first row included), in page order, each with its depth.
   * `parent` is the block the first of those rows sits in (null: top level):
   * the row before it, or one of the blocks that row sits in. `atBottom`:
   * nothing is below the last row.
   *
   * Walks down one row at a time, keeping the blocks the current row sits in:
   * the row below a block is its first child, or else the next sibling of the
   * nearest block on that path that has one. Each step is one lookup in the
   * live-siblings index per level climbed (positions compared as
   * `(order_key, id) > (?, ?)`, see `rowsBefore`).
   */
  rowsAfter(id: string | null, limit: number): { parent: string | null; rows: OutlineRow[]; atBottom: boolean } {
    const nextSibling = this.db.prepare(NEXT_SIBLING_SQL);
    const firstChild = this.db.prepare(FIRST_CHILD_SQL);
    const byId = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?');
    // path: the current row, with the blocks it sits in above it, top level first.
    const below = (path: Row[]): boolean => {
      const at = path[path.length - 1]!;
      const kid = at.collapsed === 1 ? undefined : firstChild.get(this.spaceId, at.id as string) as Row | undefined; // never into a folded block
      if (kid) { path.push(kid); return true; }
      while (path.length) {
        const r = path.pop()!;
        const sib = nextSibling.get(this.spaceId, r.parent_id as string | null, r.order_key as string, r.id as string) as Row | undefined;
        if (sib) { path.push(sib); return true; }
      }
      return false;
    };

    const path: Row[] = [];
    let more: boolean;
    if (id === null) {
      const first = firstChild.get(this.spaceId, null) as Row | undefined;
      if (first) path.push(first);
      more = first !== undefined;
    } else {
      const self = byId.get(this.spaceId, id) as Row | undefined;
      if (!self || self.deleted_at !== null) throw new NotFoundError(`block ${id}`);
      this.mustBeInSight(self.parent_id as string | null, id);
      for (let r: Row | undefined = self; r; r = r.parent_id === null ? undefined : byId.get(this.spaceId, r.parent_id as string) as Row) path.unshift(r);
      more = below(path);
    }
    const rows: OutlineRow[] = [];
    for (; more && rows.length < limit; more = below(path)) rows.push({ block: toBlock(path[path.length - 1]!), depth: path.length - 1 });
    return { parent: rows.length ? rows[0]!.block.parentId : null, rows, atBottom: !more };
  }

  /**
   * Live blocks containing every word of `query` (split on spaces), newest
   * first, at most `limit`. "Newest" is the order blocks were written into
   * this database (rid), which both paths below can walk without sorting.
   * Words of 3+ characters go through the trigram index; shorter ones (common
   * in Chinese: 登录) cannot, so they are matched with LIKE. Either way rows
   * are read newest first and reading stops once `limit` are found. Blocks
   * inside a deleted block are out of sight, so they are skipped.
   */
  search(query: string, limit: number): Block[] {
    const words = query.split(/\s+/).filter((w) => w !== '');
    if (words.length === 0) return [];
    const long = words.filter((w) => [...w].length >= 3);
    const where: string[] = [];
    const args: string[] = [];
    let sql: string;
    let order: string;
    if (long.length > 0) {
      // Start from the index's matches, newest first. Order by f.rowid, not
      // b.rid: the same number, but only f.rowid lets the index stream them
      // without a sort. Each word is a quoted phrase, so quotes, OR, NOT, *
      // are just characters.
      sql = 'SELECT b.* FROM blocks_fts f JOIN blocks b ON b.rid = f.rowid WHERE blocks_fts MATCH ? AND b.space_id = ?';
      order = 'f.rowid DESC';
      args.push(long.map((w) => `"${w.replaceAll('"', '""')}"`).join(' '), this.spaceId);
    } else {
      // Walk the table itself newest first. The + keeps SQLite from using an
      // index on space_id, which would read every row and then sort.
      sql = 'SELECT b.* FROM blocks b WHERE +b.space_id = ?';
      order = 'b.rid DESC';
      args.push(this.spaceId);
    }
    where.push('b.deleted_at IS NULL');
    for (const w of words.filter((w) => [...w].length < 3)) {
      where.push(`b.plain_text LIKE ? ESCAPE '\\'`);
      args.push(`%${w.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    }
    const rows = this.db
      .prepare(`${sql} AND ${where.join(' AND ')} ORDER BY ${order}`)
      .iterate(...args) as Iterable<Row>;
    const out: Block[] = [];
    for (const r of rows) {
      const parent = r.parent_id as string | null;
      if (parent !== null && this.ancestry(parent).some((a) => a.deleted)) continue;
      out.push(toBlock(r));
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Live blocks whose content refers to block `id` (step 17), most recently
   * written first, at most `limit`. Blocks inside a deleted block are out of
   * sight, so they are left out, as in search.
   */
  referrers(id: string, limit: number): Block[] {
    const rows = this.db
      .prepare(`SELECT b.* FROM block_refs r JOIN blocks b ON b.rid = r.src_rid
                WHERE r.dst_id = ? AND b.space_id = ? AND b.deleted_at IS NULL ORDER BY b.rid DESC`)
      .iterate(id, this.spaceId) as Iterable<Row>;
    const out: Block[] = [];
    for (const r of rows) {
      if (!this.inSight(r)) continue;
      out.push(toBlock(r));
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * How many live blocks in sight refer to each of these blocks (step 17), in
   * one query. Blocks nothing refers to are left out.
   */
  refCounts(ids: string[]): Map<string, number> {
    const out = new Map<string, number>();
    if (ids.length === 0) return out;
    const rows = this.db.prepare(REF_COUNTS_SQL).all(JSON.stringify(ids), this.spaceId) as Row[];
    for (const r of rows) if (this.inSight(r)) out.set(r.dst as string, (out.get(r.dst as string) ?? 0) + 1);
    return out;
  }

  /**
   * The blocks block `id` sits in, outermost first (not the block itself);
   * empty for a top-level block. Throws NotFoundError if it does not exist.
   */
  ancestors(id: string): Block[] {
    const self = this.get(id);
    if (!self) throw new NotFoundError(`block ${id}`);
    const out: Block[] = [];
    for (let p = self.parentId; p !== null;) {
      const b = this.get(p)!;
      out.unshift(b);
      p = b.parentId;
    }
    return out;
  }

  get(id: string): Block | undefined {
    const row = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as Row | undefined;
    return row ? toBlock(row) : undefined;
  }

  /** Every block's id, deleted ones too (step 18d: `wb` prints each as few of its last characters as tell it apart). */
  ids(): string[] {
    return (this.db.prepare('SELECT id FROM blocks WHERE space_id = ?').all(this.spaceId) as Row[]).map((r) => r.id as string);
  }

  /**
   * When block `id` last changed: its newest op that is not a fold (folding
   * is how the window shows it, not a change; see `fold`). Undefined if it
   * does not exist. Step 18d, `wb show`.
   */
  changedAt(id: string): number | undefined {
    const row = this.db
      .prepare(`SELECT at FROM ops WHERE entity = 'block' AND entity_id = ? AND kind != 'fold' ORDER BY lseq DESC LIMIT 1`)
      .get(id) as { at: number } | undefined;
    return row?.at;
  }

  /** Ids ending in `suffix`: lets a person type a few characters instead of a whole id. */
  idsEndingWith(suffix: string): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM blocks WHERE space_id = ? AND id LIKE '%' || ? LIMIT 2`)
      .all(this.spaceId, suffix.toLowerCase()) as Row[];
    return rows.map((r) => r.id as string);
  }

  // Every change after creation goes through here: check the block is in the
  // expected state (live, or deleted for a restore), that nothing above it is
  // deleted, and that it is still at baseRev; only then work out the patch
  // (a move reads its new neighbours here, inside the transaction), log the
  // op, apply exactly the columns in the patch and bump rev.
  private change(id: string, baseRev: number, now: number, kind: Op['kind'], makePatch: () => BlockPatch, wantDeleted = false): Block {
    return this.tx(() => {
      const row = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as Row | undefined;
      if (!row) throw new NotFoundError(`block ${id}`);
      const deleted = row.deleted_at !== null;
      if (deleted && !wantDeleted) throw new NotFoundError(`block ${id} (it is deleted)`);
      if (row.erased_at !== null) throw new NotFoundError(`block ${id} (it was erased)`); // ADR 0008: nothing to bring back
      if (!deleted && wantDeleted) throw new NotFoundError(`deleted block ${id} (it is not deleted)`);
      this.mustBeInSight(row.parent_id as string | null, id);
      const current = row.rev as number;
      if (current !== baseRev) throw new ConflictError(id, baseRev, current);
      const patch = makePatch();
      const lseq = this.appendOp(now, id, kind, baseRev, patch);
      const cols: string[] = [];
      const vals: (string | number | null)[] = [];
      for (const [col, val] of Object.entries(patch) as [keyof BlockPatch, BlockPatch[keyof BlockPatch]][]) {
        if (col === 'content') {
          cols.push('content', 'plain_text');
          vals.push(JSON.stringify(val), plainText(val as Content));
        } else if (col === 'props') {
          cols.push(col);
          vals.push(JSON.stringify(val));
        } else {
          cols.push(col);
          vals.push(val as string | number | null);
        }
      }
      this.db
        .prepare(`UPDATE blocks SET ${cols.map((c) => `${c} = ?, `).join('')}rev = ?, last_op_lseq = ? WHERE id = ?`)
        .run(...vals, current + 1, lseq, id);
      return this.get(id)!;
    });
  }

  /**
   * Put these columns on a block whatever state it is in, after its op, rev
   * + 1: for erase.ts alone (ADR 0008), which empties blocks that are deleted
   * or out of sight. Everything else changes a block through `change`.
   */
  overwrite(id: string, now: number, kind: 'erase' | 'update', patch: { content: Content; deleted_at?: number; erased_at?: number }): void {
    const { rev } = this.db.prepare('SELECT rev FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as { rev: number };
    const lseq = this.appendOp(now, id, kind, rev, patch);
    const rest = Object.entries(patch).filter(([k]) => k !== 'content') as [string, number][];
    this.db.prepare(`UPDATE blocks SET content = ?, plain_text = ?, ${rest.map(([k]) => `${k} = ?, `).join('')}rev = ?, last_op_lseq = ? WHERE id = ?`)
      .run(JSON.stringify(patch.content), plainText(patch.content), ...rest.map(([, v]) => v), rev + 1, lseq, id);
  }

  private appendOp(at: number, entityId: string, kind: Op['kind'], baseRev: number | null, patch: BlockPatch | SpacePatch, entity: Op['entity'] = 'block'): number {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uuidv7(at), this.spaceId, at, entity, entityId, kind, baseRev, JSON.stringify(patch));
    return Number(lastInsertRowid);
  }

  /**
   * The panel as version `n` shows it (default: the newest), or null before
   * the first version. An item a version did not change shows as the version
   * before left it; items taken off (gone) are left out. Done and dropped
   * ones are kept: what the window shows of them is the window's to decide.
   * Read only: versions are written by `wb review done` (step 20).
   */
  panel(n?: number): { version: Version; items: PanelItem[] } | null {
    const v = (n === undefined
      ? this.db.prepare('SELECT * FROM versions WHERE space_id = ? ORDER BY n DESC LIMIT 1').get(this.spaceId)
      : this.db.prepare('SELECT * FROM versions WHERE space_id = ? AND n = ?').get(this.spaceId, n)) as Row | undefined;
    if (!v) return null;
    const at = v.n as number;
    const blocks = new Map<string, PanelItem['blocks']>();
    for (const r of this.db.prepare(PANEL_BLOCKS_SQL).all(this.spaceId, at) as Row[]) {
      if (r.role === null) continue; // taken off
      const list = blocks.get(r.item_id as string) ?? [];
      list.push({ blockId: r.block_id as string, role: r.role as PanelItem['blocks'][number]['role'], why: r.why as string, n: r.n as number });
      blocks.set(r.item_id as string, list);
    }
    const items: PanelItem[] = [];
    for (const r of this.db.prepare(PANEL_ITEMS_SQL).all(this.spaceId, at) as Row[]) {
      if (r.state === 'gone') continue;
      items.push({
        id: r.id as string, n: r.n as number, title: r.title as string, progress: r.progress as string, due: (r.due as string | null) ?? null,
        state: r.state as PanelItem['state'], nextStep: r.next_step as string, mergedInto: (r.merged_into as string | null) ?? null,
        why: r.why as string, blocks: blocks.get(r.id as string) ?? [],
      });
    }
    return {
      version: { n: at, id: v.id as string, basedOn: (v.based_on as number | null) ?? null, seenLseq: v.seen_lseq as number,
        opening: (v.opening as string | null) ?? null, agent: (v.agent as string | null) ?? null, undoes: (v.undoes as number | null) ?? null, createdAt: v.created_at as number },
      items,
    };
  }

  /**
   * The time zone days are counted in (step 18c): an IANA name such as
   * Asia/Shanghai, or null if none has been set in this space yet.
   */
  timeZone(): string | null {
    const row = this.db.prepare('SELECT time_zone FROM spaces WHERE id = ?').get(this.spaceId) as { time_zone: string | null } | undefined;
    return row?.time_zone ?? null;
  }

  /**
   * Set the time zone days are counted in. An op first (entity 'space'),
   * then the row, as the trigger requires. A name the system does not know
   * is refused; setting the zone it already has writes nothing.
   */
  setTimeZone(zone: string, now: number = Date.now()): void {
    if (!zoneOk(zone)) throw new Error(`time zone: unknown zone ${String(zone)}`);
    this.tx(() => {
      if (this.timeZone() === zone) return;
      const lseq = this.appendOp(now, this.spaceId, 'update', null, { time_zone: zone }, 'space');
      this.db.prepare('UPDATE spaces SET time_zone = ?, last_op_lseq = ? WHERE id = ?').run(zone, lseq, this.spaceId);
    });
  }

  /**
   * Run several writes as one: they are all written together, or, if `fn`
   * throws, none of them are. Inside, a single write that fails (a stale
   * rev, say) undoes only itself, so the caller may catch it and carry on.
   */
  transaction<T>(fn: () => T): T {
    return this.tx(fn);
  }

  // All or nothing: if any write inside fails, every write inside is undone.
  // Inside an open transaction this is a savepoint: a failure undoes only
  // what happened since it, and the outer transaction goes on.
  private tx<T>(fn: () => T): T {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT store_tx' : 'BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec(nested ? 'RELEASE store_tx' : 'COMMIT');
      return out;
    } catch (e) {
      this.db.exec(nested ? 'ROLLBACK TO store_tx; RELEASE store_tx' : 'ROLLBACK');
      throw e;
    }
  }

  // Where a new or moved block goes: its parent and its key among the
  // siblings there. `moving` is the block being moved (null for a new one):
  // its new parent must not be itself or anything inside it.
  private locate(place: Place, now: number, moving: string | null): { parentId: string | null; orderKey: string } {
    if ('before' in place) {
      const next = this.db
        .prepare('SELECT parent_id, order_key, deleted_at FROM blocks WHERE space_id = ? AND id = ?')
        .get(this.spaceId, place.before) as Row | undefined;
      if (!next) throw new NotFoundError(`block ${place.before}`);
      if (next.deleted_at !== null) throw new NotFoundError(`block ${place.before} (it is deleted)`);
      const parentId = next.parent_id as string | null;
      this.mustBeInSight(parentId, place.before);
      if (moving !== null && parentId !== null && this.ancestry(parentId).some((a) => a.id === moving)) {
        throw new CycleError(moving, place.before);
      }
      const nextKey = next.order_key as string;
      // Deleted siblings count: a new block lands after one just above, so
      // restoring it puts it back where it was.
      const prev = this.db
        .prepare('SELECT order_key FROM blocks WHERE space_id = ? AND parent_id IS ? AND order_key < ? ORDER BY order_key DESC LIMIT 1')
        .get(this.spaceId, parentId, nextKey) as Row | undefined;
      return { parentId, orderKey: between(prev ? (prev.order_key as string) : null, nextKey) };
    }
    if ('after' in place) {
      const prev = this.db
        .prepare('SELECT parent_id, order_key, deleted_at FROM blocks WHERE space_id = ? AND id = ?')
        .get(this.spaceId, place.after) as Row | undefined;
      if (!prev) throw new NotFoundError(`block ${place.after}`);
      if (prev.deleted_at !== null) throw new NotFoundError(`block ${place.after} (it is deleted)`);
      const parentId = prev.parent_id as string | null;
      this.mustBeInSight(parentId, place.after);
      if (moving !== null && parentId !== null && this.ancestry(parentId).some((a) => a.id === moving)) {
        throw new CycleError(moving, place.after);
      }
      const prevKey = prev.order_key as string;
      // Deleted siblings count: they keep their place for a restore.
      const next = this.db
        .prepare('SELECT order_key FROM blocks WHERE space_id = ? AND parent_id IS ? AND order_key > ? ORDER BY order_key LIMIT 1')
        .get(this.spaceId, parentId, prevKey) as Row | undefined;
      // Nothing follows: an append, so a short time-based key instead of a midpoint.
      return { parentId, orderKey: next ? between(prevKey, next.order_key as string) : appendKey(prevKey, now) };
    }
    const parentId = place.parent;
    if (parentId !== null) {
      const chain = this.ancestry(parentId);
      if (chain.length === 0) throw new NotFoundError(`block ${parentId}`);
      if (moving !== null && chain.some((a) => a.id === moving)) throw new CycleError(moving, parentId);
      const gone = chain.find((a) => a.deleted);
      if (gone) throw new NotFoundError(`block ${parentId} (${gone.id === parentId ? 'it is deleted' : `it is inside deleted block ${gone.id}`})`);
    }
    // Deleted siblings count here on purpose: they keep their place, so a new
    // line must still land below them, or restoring one would put it out of order.
    const last = this.db
      .prepare('SELECT order_key FROM blocks WHERE space_id = ? AND parent_id IS ? ORDER BY order_key DESC, id DESC LIMIT 1')
      .get(this.spaceId, parentId) as Row | undefined;
    return { parentId, orderKey: appendKey(last ? (last.order_key as string) : null, now) };
  }

  // A live row whose ancestors are all live too.
  private inSight(r: Row): boolean {
    const parent = r.parent_id as string | null;
    return parent === null || !this.ancestry(parent).some((a) => a.deleted);
  }

  // A block whose parent (or grandparent...) is deleted is out of sight with
  // it, so it cannot be changed or written next to until that is restored.
  private mustBeInSight(parentId: string | null, id: string): void {
    if (parentId === null) return;
    const gone = this.ancestry(parentId).find((a) => a.deleted);
    if (gone) throw new NotFoundError(`block ${id} (it is inside deleted block ${gone.id})`);
  }

  // The block and everything above it, nearest first. UNION (not UNION ALL)
  // stops even if bad data ever held a loop.
  private ancestry(id: string): { id: string; deleted: boolean }[] {
    const rows = this.db
      .prepare(`WITH RECURSIVE up(id, parent_id, deleted_at, depth) AS (
                  SELECT id, parent_id, deleted_at, 0 FROM blocks WHERE space_id = ? AND id = ?
                  UNION SELECT b.id, b.parent_id, b.deleted_at, up.depth + 1 FROM blocks b JOIN up ON b.id = up.parent_id)
                SELECT id, deleted_at FROM up ORDER BY depth`)
      .all(this.spaceId, id) as Row[];
    return rows.map((r) => ({ id: r.id as string, deleted: r.deleted_at !== null }));
  }

  /**
   * Bring the database up to `SCHEMA_VERSION`, one migration per transaction.
   * Refuses a database newer than this code (`NewerDatabaseError`). Before
   * upgrading a database that already has a schema, copies it to `backups`
   * (if given). A migration that fails is rolled back and nothing after it
   * runs (`MigrationError`). Returns where the copy went, or null.
   */
  private migrate(path: string, backups: string | undefined): string | null {
    const { user_version: done } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (done > MIGRATIONS.length) throw new NewerDatabaseError(done, MIGRATIONS.length);
    let copy: string | null = null;
    if (done > 0 && done < MIGRATIONS.length && backups !== undefined && path !== ':memory:' && path !== '') {
      mkdirSync(backups, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      copy = join(backups, `wastebook-v${done}-${stamp}.db`);
      this.db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`); // a consistent copy, WAL included
    }
    for (let i = done; i < MIGRATIONS.length; i++) {
      const step = MIGRATIONS[i]!;
      // IMMEDIATE takes the write lock first (waiting, if the app or `wb` is
      // upgrading the same file right now), then the version is read again:
      // whoever got there first may have done this step already (step 18d).
      this.db.exec('BEGIN IMMEDIATE');
      const { user_version: now } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
      if (now !== i) {
        this.db.exec('ROLLBACK');
        if (now > MIGRATIONS.length) throw new NewerDatabaseError(now, MIGRATIONS.length);
        i = now - 1;
        continue;
      }
      try {
        if (typeof step === 'string') this.db.exec(step);
        else step(this.db);
        this.db.exec(`PRAGMA user_version = ${i + 1}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw new MigrationError(i, i + 1, e);
      }
    }
    return copy;
  }

  // One database file holds one space for now. Sharing will add more later;
  // that is why every block already records which space it belongs to.
  private openSpace(): string {
    const row = this.db.prepare('SELECT id FROM spaces ORDER BY created_at LIMIT 1').get() as { id: string } | undefined;
    if (row) return row.id;
    const id = uuidv7();
    this.db.prepare('INSERT INTO spaces (id, created_at) VALUES (?, ?)').run(id, Date.now());
    return id;
  }
}

function toOp(r: Row): Op {
  return {
    lseq: r.lseq as number,
    id: r.id as string,
    spaceId: r.space_id as string,
    at: r.at as number,
    entity: r.entity as Op['entity'],
    entityId: r.entity_id as string,
    kind: r.kind as Op['kind'],
    baseRev: (r.base_rev as number | null) ?? null,
    patch: JSON.parse(r.patch as string) as BlockPatch & SpacePatch,
  };
}

function toBlock(r: Row): Block {
  return {
    id: r.id as string,
    spaceId: r.space_id as string,
    parentId: (r.parent_id as string | null) ?? null,
    content: JSON.parse(r.content as string) as Content,
    orderKey: r.order_key as string,
    rev: r.rev as number,
    createdAt: r.created_at as number,
    deletedAt: (r.deleted_at as number | null) ?? null,
    erasedAt: (r.erased_at as number | null) ?? null,
    collapsed: r.collapsed === 1,
    kind: r.kind as Kind,
    props: JSON.parse(r.props as string) as Props,
  };
}
