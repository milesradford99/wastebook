import { DatabaseSync } from 'node:sqlite';
import { uuidv7 } from './ids.ts';
import { appendKey, between } from './order-key.ts';
import type { Content } from './content.ts';

export type Block = {
  id: string;
  spaceId: string;
  content: Content;
  orderKey: string; // position on the page; see order-key.ts
  createdAt: number; // Unix ms
};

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
];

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
    const orderKey = opts.after === undefined ? appendKey(this.lastKey(), now) : this.keyAfter(opts.after, now);
    const block: Block = { id: uuidv7(now), spaceId: this.spaceId, content, orderKey, createdAt: now };
    this.db
      .prepare('INSERT INTO blocks (id, space_id, content, order_key, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(block.id, block.spaceId, JSON.stringify(content), orderKey, now);
    return block;
  }

  /** The last `limit` blocks in page order, top to bottom: the bottom of the page. */
  tail(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? ORDER BY order_key DESC, id DESC LIMIT ?')
      .all(this.spaceId, limit) as Row[];
    return rows.reverse().map(toBlock);
  }

  /** Ids ending in `suffix`: lets a person type a few characters instead of a whole id. */
  idsEndingWith(suffix: string): string[] {
    const rows = this.db
      .prepare(`SELECT id FROM blocks WHERE space_id = ? AND id LIKE '%' || ? LIMIT 2`)
      .all(this.spaceId, suffix.toLowerCase()) as Row[];
    return rows.map((r) => r.id as string);
  }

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
      .prepare('SELECT order_key FROM blocks WHERE space_id = ? AND id = ?')
      .get(this.spaceId, afterId) as Row | undefined;
    if (!prev) throw new Error(`no block ${afterId}`);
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

function toBlock(r: Row): Block {
  return {
    id: r.id as string,
    spaceId: r.space_id as string,
    content: JSON.parse(r.content as string) as Content,
    orderKey: r.order_key as string,
    createdAt: r.created_at as number,
  };
}
