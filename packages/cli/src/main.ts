// wb: a command-line window onto the stream, until the desktop app exists.
//   wb add <text...>   append one block at the bottom
//   wb tail [n]        print the last n blocks (default 10), oldest first
// The database file is WASTEBOOK_DB, or .local/dev.db in this repo.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, text, plainText } from '@wastebook/core';

const dbPath = process.env.WASTEBOOK_DB ?? fileURLToPath(new URL('../../../.local/dev.db', import.meta.url));
const [cmd, ...args] = process.argv.slice(2);

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

if (cmd === 'add' && args.length > 0) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const store = new Store(dbPath);
  store.add(text(args.join(' ')));
  store.close();
} else if (cmd === 'tail') {
  const n = Number(args[0] ?? 10);
  if (!Number.isInteger(n) || n < 1) {
    console.error('wb tail: n must be a positive whole number');
    process.exit(2);
  }
  mkdirSync(dirname(dbPath), { recursive: true });
  const store = new Store(dbPath);
  for (const b of store.tail(n)) console.log(`${stamp(b.createdAt)}  ${plainText(b.content)}`);
  store.close();
} else {
  console.error('usage: wb add <text...> | wb tail [n]');
  process.exit(2);
}
