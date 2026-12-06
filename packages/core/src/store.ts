import { DatabaseSync } from 'node:sqlite';
import { uuidv7 } from './ids.ts';
import { appendKey, between } from './order-key.ts';
import type { Content } from './content.ts';

export type Block = {
  id: string;
  spaceId: string;
  content: Content;
  orderKey: string; // position on the page; see order-key.ts
  rev: number; // 1 when created, +1 on every change; edits name the rev they started from
  createdAt: number; // Unix ms
  deletedAt: number | null; // set when deleted; the row itself is never removed
};

/** One entry in the op log: a change, recorded before it is applied. */
export type Op = {
  lseq: number; // local sequence: this device's order of changes; the cursor for "what changed since"
  id: string; // UUIDv7, so the same op can be recognised on another device
  spaceId: string;
  at: number; // Unix ms
  entity: 'block';
  entityId: string;
  kind: 'create' | 'update' | 'delete' | 'restore';
  baseRev: number | null; // for an update: the rev the writer saw; null for a create
  patch: BlockPatch; // the columns this op set, in the block table's own names
};

export type BlockPatch = {
  content?: Content;
  order_key?: string;
  created_at?: number;
  deleted_at?: number | null;
};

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

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`not found: ${what}`);
    this.name = 'NotFoundError';
  }
}

export type AddOptions = {
  /** Put the new block right after this one. Default: at the bottom. */
  after?: string;
  now?: number;
};

// Each entry upgrades the database by one version. Entries are never edited
// once released; a later step appends a new one. PRAGMA user_version records
// how many have run, so a file made by an older step is upgraded in place.
// An entry is SQL, or a function when the upgrade needs to compute values.
const MIGRATIONS: Array<string | ((db: DatabaseSync) => void)> = [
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
];

/** The schema version a fully upgraded database has. */
export const SCHEMA_VERSION = MIGRATIONS.length;

type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;
  readonly spaceId: string;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
    this.spaceId = this.openSpace();
  }

  close(): void {
    this.db.close();
  }

  add(content: Content, opts: AddOptions = {}): Block {
    const now = opts.now ?? Date.now();
    return this.tx(() => {
      // Reading the neighbours and writing happen in one transaction, so two
      // writers (say, the CLI and later the app) cannot pick the same gap.
      const orderKey = opts.after === undefined ? appendKey(this.lastKey(), now) : this.keyAfter(opts.after, now);
      const block: Block = { id: uuidv7(now), spaceId: this.spaceId, content, orderKey, rev: 1, createdAt: now, deletedAt: null };
      const lseq = this.appendOp(now, block.id, 'create', null, { content, order_key: orderKey, created_at: now });
      this.db
        .prepare('INSERT INTO blocks (id, space_id, content, order_key, created_at, last_op_lseq) VALUES (?, ?, ?, ?, ?, ?)')
        .run(block.id, block.spaceId, JSON.stringify(content), orderKey, now, lseq);
      return block;
    });
  }

  /**
   * Replace a block's content. `baseRev` is the rev the caller last read: if
   * the block has moved on since, nothing is written and ConflictError says
   * what the current rev is, so the caller can reload and decide.
   */
  edit(id: string, baseRev: number, content: Content, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'update', { content });
  }

  /** Hide a block from the page. Its row, content, position and history stay. */
  delete(id: string, baseRev: number, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'delete', { deleted_at: now });
  }

  /** Bring a deleted block back, in the same place. */
  restore(id: string, baseRev: number, now: number = Date.now()): Block {
    return this.change(id, baseRev, now, 'restore', { deleted_at: null }, true);
  }

  /** Deleted blocks, most recently deleted first. */
  trash(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC LIMIT ?')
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

  /** The last `limit` live blocks in page order, top to bottom: the bottom of the page. */
  tail(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? AND deleted_at IS NULL ORDER BY order_key DESC, id DESC LIMIT ?')
      .all(this.spaceId, limit) as Row[];
    return rows.reverse().map(toBlock);
  }

  get(id: string): Block | undefined {
    const row = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as Row | undefined;
    return row ? toBlock(row) : undefined;
  }

  /** Ids ending in `suffix`: lets a person type a few characters instead of a whole id. */
  idsEndingWith(suffix: string): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM blocks WHERE space_id = ? AND id LIKE '%' || ? LIMIT 2`)
      .all(this.spaceId, suffix.toLowerCase()) as Row[];
    return rows.map((r) => r.id as string);
  }

  // Every change after creation goes through here: check the block is in the
  // expected state (live, or deleted for a restore) and still at baseRev,
  // log the op, then apply exactly the columns in the patch and bump rev.
  private change(id: string, baseRev: number, now: number, kind: Op['kind'], patch: BlockPatch, wantDeleted = false): Block {
    return this.tx(() => {
      const row = this.db.prepare('SELECT * FROM blocks WHERE space_id = ? AND id = ?').get(this.spaceId, id) as Row | undefined;
      if (!row) throw new NotFoundError(`block ${id}`);
      const deleted = row.deleted_at !== null;
      if (deleted && !wantDeleted) throw new NotFoundError(`block ${id} (it is deleted)`);
      if (!deleted && wantDeleted) throw new NotFoundError(`deleted block ${id} (it is not deleted)`);
      const current = row.rev as number;
      if (current !== baseRev) throw new ConflictError(id, baseRev, current);
      const lseq = this.appendOp(now, id, kind, baseRev, patch);
      const cols: string[] = [];
      const vals: (string | number | null)[] = [];
      if (patch.content !== undefined) {
        cols.push('content');
        vals.push(JSON.stringify(patch.content));
      }
      if (patch.deleted_at !== undefined) {
        cols.push('deleted_at');
        vals.push(patch.deleted_at);
      }
      this.db
        .prepare(`UPDATE blocks SET ${cols.map((c) => `${c} = ?, `).join('')}rev = ?, last_op_lseq = ? WHERE id = ?`)
        .run(...vals, current + 1, lseq, id);
      return this.get(id)!;
    });
  }

  private appendOp(at: number, entityId: string, kind: Op['kind'], baseRev: number | null, patch: BlockPatch): number {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, base_rev, patch) VALUES (?, ?, ?, 'block', ?, ?, ?, ?)`)
      .run(uuidv7(at), this.spaceId, at, entityId, kind, baseRev, JSON.stringify(patch));
    return Number(lastInsertRowid);
  }

  // All or nothing: if any write inside fails, every write inside is undone.
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // Deleted blocks count here on purpose: they keep their place, so a new
  // line must still land below them, or restoring one would put it out of order.
  private lastKey(): string | null {
    const row = this.db
      .prepare('SELECT order_key FROM blocks WHERE space_id = ? ORDER BY order_key DESC LIMIT 1')
      .get(this.spaceId) as Row | undefined;
    return row ? (row.order_key as string) : null;
  }

  // A key between `after` and whatever follows it. If nothing follows, this is
  // an append, so it gets a short time-based key instead of a midpoint.
  private keyAfter(afterId: string, now: number): string {
    const prev = this.db
      .prepare('SELECT order_key, deleted_at FROM blocks WHERE space_id = ? AND id = ?')
      .get(this.spaceId, afterId) as Row | undefined;
    if (!prev) throw new NotFoundError(`block ${afterId}`);
    if (prev.deleted_at !== null) throw new NotFoundError(`block ${afterId} (it is deleted)`);
    const prevKey = prev.order_key as string;
    const next = this.db
      .prepare('SELECT order_key FROM blocks WHERE space_id = ? AND order_key > ? ORDER BY order_key LIMIT 1')
      .get(this.spaceId, prevKey) as Row | undefined;
    return next ? between(prevKey, next.order_key as string) : appendKey(prevKey, now);
  }

  private migrate(): void {
    const { user_version: done } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let i = done; i < MIGRATIONS.length; i++) {
      const step = MIGRATIONS[i]!;
      this.db.exec('BEGIN');
      if (typeof step === 'string') this.db.exec(step);
      else step(this.db);
      this.db.exec(`PRAGMA user_version = ${i + 1}`);
      this.db.exec('COMMIT');
    }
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
    patch: JSON.parse(r.patch as string) as BlockPatch,
  };
}

function toBlock(r: Row): Block {
  return {
    id: r.id as string,
    spaceId: r.space_id as string,
    content: JSON.parse(r.content as string) as Content,
    orderKey: r.order_key as string,
    rev: r.rev as number,
    createdAt: r.created_at as number,
    deletedAt: (r.deleted_at as number | null) ?? null,
  };
}
