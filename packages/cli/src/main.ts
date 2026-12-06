// wb: a command-line window onto the stream, until the desktop app exists.
//   wb add <text...>               append one block at the bottom
//   wb add --after <ref> <text...> put it right after the block <ref>
//   wb tail [n]                    print the last n blocks (default 10), in page order
//   wb log [after]                 print the op log after op #after (default: from the start)
// <ref> is the short code tail prints: the last characters of a block's id.
// The database file is WASTEBOOK_DB, or .local/dev.db in this repo.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, text, plainText } from '@wastebook/core';

const dbPath = process.env.WASTEBOOK_DB ?? fileURLToPath(new URL('../../../.local/dev.db', import.meta.url));
const [cmd, ...args] = process.argv.slice(2);

const REF_LEN = 6;
const ref = (id: string) => id.slice(-REF_LEN);

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function open(): Store {
  mkdirSync(dirname(dbPath), { recursive: true });
  return new Store(dbPath);
}

if (cmd === 'add') {
  let after: string | undefined;
  if (args[0] === '--after') {
    const code = args[1];
    if (!code) fail('wb add --after: which block? give the code tail prints');
    args.splice(0, 2);
    const store = open();
    const ids = store.idsEndingWith(code);
    store.close();
    if (ids.length === 0) fail(`wb add --after: no block ends with ${code}`);
    if (ids.length > 1) fail(`wb add --after: more than one block ends with ${code}; give more characters`);
    after = ids[0];
  }
  if (args.length === 0) fail('wb add: nothing to add');
  const store = open();
  store.add(text(args.join(' ')), after === undefined ? {} : { after });
  store.close();
} else if (cmd === 'tail') {
  const n = Number(args[0] ?? 10);
  if (!Number.isInteger(n) || n < 1) fail('wb tail: n must be a positive whole number');
  const store = open();
  for (const b of store.tail(n)) console.log(`${stamp(b.createdAt)}  ${ref(b.id)}  ${plainText(b.content)}`);
  store.close();
} else if (cmd === 'log') {
  const after = Number(args[0] ?? 0);
  if (!Number.isInteger(after) || after < 0) fail('wb log: after must be an op number (0 or more)');
  const store = open();
  for (const op of store.changesSince(after, 50)) {
    const what = op.patch.content ? plainText(op.patch.content) : '';
    console.log(`#${op.lseq}  ${stamp(op.at)}  ${op.kind}  ${ref(op.entityId)}  ${what}`);
  }
  store.close();
} else {
  fail('usage: wb add [--after <ref>] <text...> | wb tail [n] | wb log [after]');
}
