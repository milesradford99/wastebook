import { DatabaseSync } from 'node:sqlite';
import { uuidv7 } from './ids.ts';
import type { Content } from './content.ts';

export type Block = {
  id: string;
  spaceId: string;
  content: Content;
  createdAt: number; // Unix ms
};

// Each entry upgrades the database by one version. Entries are never edited
// once released; a later step appends a new one. PRAGMA user_version records
// how many have run, so a file made by an older step is upgraded in place.
const MIGRATIONS: string[] = [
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

  add(content: Content, now: number = Date.now()): Block {
    const block: Block = { id: uuidv7(now), spaceId: this.spaceId, content, createdAt: now };
    this.db
      .prepare('INSERT INTO blocks (id, space_id, content, created_at) VALUES (?, ?, ?, ?)')
      .run(block.id, block.spaceId, JSON.stringify(content), now);
    return block;
  }

  /** The last `limit` blocks, oldest first: the bottom of the page. */
  tail(limit: number): Block[] {
    const rows = this.db
      .prepare('SELECT * FROM blocks WHERE space_id = ? ORDER BY id DESC LIMIT ?')
      .all(this.spaceId, limit) as Row[];
    return rows.reverse().map(toBlock);
  }

  private migrate(): void {
    const { user_version: done } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let i = done; i < MIGRATIONS.length; i++) {
      this.db.exec('BEGIN');
      this.db.exec(MIGRATIONS[i]!);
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
    createdAt: r.created_at as number,
  };
}
