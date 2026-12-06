// wb: a command-line window onto the stream, until the desktop app exists.
//   wb add <text...>               append one block at the bottom
//   wb add --after <ref> <text...> put it right after the block <ref>
//   wb edit [--rev <r>] <ref> <text...>
//                                  replace the text of block <ref>. With --rev, the edit
//                                  starts from rev <r> and is refused if the block has
//                                  moved on (what a second window would do); without it,
//                                  from the current rev
//   wb rm <ref>                    delete a block (it goes to the trash, nothing is lost)
//   wb restore <ref>               bring a deleted block back, in the same place
//   wb trash [n]                   print the n most recently deleted blocks (default 10)
//   wb tail [n]                    print the last n blocks (default 10), in page order
//   wb log [after]                 print the op log after op #after (default: from the start)
// <ref> is the short code tail prints: the last characters of a block's id.
// The database file is WASTEBOOK_DB, or .local/dev.db in this repo.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, ConflictError, NotFoundError, text, plainText, type Block } from '@wastebook/core';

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

function line(b: Block): string {
  return `${stamp(b.createdAt)}  ${ref(b.id)}  r${b.rev}  ${plainText(b.content)}`;
}

function count(arg: string | undefined, what: string): number {
  const n = Number(arg ?? 10);
  if (!Number.isInteger(n) || n < 1) fail(`${what}: n must be a positive whole number`);
  return n;
}

function resolve(what: string, code: string): string {
  const store = open();
  const ids = store.idsEndingWith(code);
  store.close();
  if (ids.length === 0) fail(`${what}: no block ends with ${code}`);
  if (ids.length > 1) fail(`${what}: more than one block ends with ${code}; give more characters`);
  return ids[0]!;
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
    after = resolve('wb add --after', code);
  }
  if (args.length === 0) fail('wb add: nothing to add');
  const store = open();
  store.add(text(args.join(' ')), after === undefined ? {} : { after });
  store.close();
} else if (cmd === 'edit') {
  let base: number | undefined;
  if (args[0] === '--rev') {
    base = Number(args[1]);
    if (!Number.isInteger(base) || base < 1) fail('wb edit --rev: give a rev number (1 or more)');
    args.splice(0, 2);
  }
  const [code, ...words] = args;
  if (!code || words.length === 0) fail('wb edit: usage: wb edit [--rev <r>] <ref> <text...>');
  const id = resolve('wb edit', code);
  const store = open();
  const current = store.get(id)!;
  try {
    const b = store.edit(id, base ?? current.rev, text(words.join(' ')));
    console.log(`${ref(b.id)}  r${b.rev}  ${plainText(b.content)}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb edit: ${e.message}`);
    if (!(e instanceof ConflictError)) throw e;
    fail(`wb edit: conflict. ${code} is at r${e.currentRev} now ("${plainText(current.content)}"), ` +
      `but this edit started from r${e.baseRev}. Nothing was written.`);
  } finally {
    store.close();
  }
} else if (cmd === 'rm' || cmd === 'restore') {
  const code = args[0];
  if (!code) fail(`wb ${cmd}: which block? give the code tail (or trash) prints`);
  const id = resolve(`wb ${cmd}`, code);
  const store = open();
  try {
    const current = store.get(id)!;
    const b = cmd === 'rm' ? store.delete(id, current.rev) : store.restore(id, current.rev);
    console.log(`${cmd === 'rm' ? 'deleted' : 'restored'}  ${line(b)}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb ${cmd}: ${e.message}`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'trash') {
  const store = open();
  for (const b of store.trash(count(args[0], 'wb trash'))) console.log(line(b));
  store.close();
} else if (cmd === 'tail') {
  const store = open();
  for (const b of store.tail(count(args[0], 'wb tail'))) console.log(line(b));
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
  fail('usage: wb add [--after <ref>] <text...> | wb edit [--rev <r>] <ref> <text...> | wb rm <ref> | wb restore <ref> | wb trash [n] | wb tail [n] | wb log [after]');
}
