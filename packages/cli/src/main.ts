// wb: a command-line window onto the stream, until the desktop app exists.
//   wb add <text...>               append one block at the bottom
//   wb add --after <ref> <text...> put it right after the block <ref>, under the same parent
//   wb add --under <ref> <text...> put it last under the block <ref>
//   wb edit [--rev <r>] <ref> <text...>
//                                  replace the text of block <ref> (as plain text: any
//                                  bold or code in it goes). With --rev, the edit
//                                  starts from rev <r> and is refused if the block has
//                                  moved on (what a second window would do); without it,
//                                  from the current rev
//   wb rm <ref>                    delete a block (it goes to the trash, nothing is lost)
//   wb restore <ref>               bring a deleted block back, in the same place
//   wb move <ref> --after <ref2>   move block <ref> (and everything under it) right after <ref2>
//   wb move <ref> --under <ref2>   ... last under <ref2>
//   wb move <ref> --top            ... to the bottom of the page, at the top level
//   wb fold <ref>                  fold a block: tail shows it (marked ▸) but not what is
//                                  inside it. Not an edit: its rev stays the same
//   wb unfold <ref>                show what is inside it again
//   wb kind <ref> <kind>           make block <ref> a heading (h1, h2, h3), a to-do (todo,
//                                  or done for a ticked one), a quote, or text again. An
//                                  edit like any other: its rev goes up by 1. tail shows
//                                  the kind as Markdown would ('## ', '[x] ', '> ')
//   wb trash [n]                   print the n most recently deleted blocks (default 10)
//   wb tail [n]                    print the last n top-level blocks (default 10) and what
//                                  sits under them, in page order, indented by depth
//   wb search <words...>           print up to 20 live blocks containing every word, newest first
//   wb log [after]                 print the op log after op #after (default: from the start)
//   wb tz [zone]                   print the time zone days are counted in, or set it (an
//                                  IANA name, e.g. Asia/Shanghai). Times print in it; until
//                                  one is set, in this computer's zone (step 18c)
// <ref> is the short code tail prints: the last characters of a block's id.
// The database file is WASTEBOOK_DB, or .local/dev.db in this repo.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, ConflictError, CycleError, NotFoundError, text, plainText, dayKey, clockTime, systemZone, zoneOk, type Block, type Content, type Kind, type Place, type Props } from '@wastebook/core';

const dbPath = process.env.WASTEBOOK_DB ?? fileURLToPath(new URL('../../../.local/dev.db', import.meta.url));
const [cmd, ...args] = process.argv.slice(2);

const REF_LEN = 6;
const ref = (id: string) => id.slice(-REF_LEN);

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

// Times print in the space's time zone (step 18c), set by `open`.
let zone = systemZone();
function stamp(ms: number): string {
  return `${dayKey(ms, zone)} ${clockTime(ms, zone)}`;
}

const INDENT = '    ';

// A block's kind (step 16c), written the way Markdown would start the line.
// Only for showing: the stored text never holds it.
function marker(kind: Kind, props: Props): string {
  if (kind === 'heading') return '#'.repeat(props.level ?? 1) + ' ';
  if (kind === 'todo') return props.done ? '[x] ' : '[ ] ';
  if (kind === 'quote') return '> ';
  if (kind === 'image') return `![${props.w}×${props.h}](${props.file}) `; // step 18c: its words are the caption
  return '';
}

// A block's text with its marks (step 16d), written the way Markdown would:
// **bold**, *italic*, ~~struck~~, `code`; a link (step 17) as [words](address),
// a reference to another block as ((its words when the reference was made)).
// Only for showing.
const WRAP: Record<string, string> = { b: '**', i: '*', s: '~~', code: '`' };
function markdown(c: Content): string {
  return c.runs.map((r) => {
    if (r.r !== undefined) return `((${r.t}))`;
    const marks = r.m ?? [];
    const open = marks.map((m) => WRAP[m]).join('');
    const close = [...marks].reverse().map((m) => WRAP[m]).join('');
    const words = open + r.t + close;
    return r.h !== undefined ? (r.h === r.t ? r.h : `[${words}](${r.h})`) : words;
  }).join('');
}

// What `wb kind` takes: a name for each kind (and heading level, and done or not).
const KIND_NAMES: Record<string, { kind: Kind; props: Props }> = {
  text: { kind: 'text', props: {} },
  h1: { kind: 'heading', props: { level: 1 } },
  h2: { kind: 'heading', props: { level: 2 } },
  h3: { kind: 'heading', props: { level: 3 } },
  todo: { kind: 'todo', props: { done: false } },
  done: { kind: 'todo', props: { done: true } },
  quote: { kind: 'quote', props: {} },
};

function line(b: Block, depth = 0): string {
  const head = `${stamp(b.createdAt)}  ${ref(b.id)}  r${b.rev}  ${INDENT.repeat(depth)}${b.collapsed ? '▸ ' : ''}${marker(b.kind, b.props)}`;
  // A block's own line breaks (Shift+Enter, step 16a): its later lines start
  // under its text, so the columns on the left stay readable.
  return head + markdown(b.content).replaceAll('\n', '\n' + ' '.repeat(head.length));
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
  const store = new Store(dbPath);
  zone = store.timeZone() ?? systemZone();
  return store;
}

if (cmd === 'add') {
  let where: { after: string } | { parent: string } | {} = {};
  if (args[0] === '--after' || args[0] === '--under') {
    const flag = args[0];
    const code = args[1];
    if (!code) fail(`wb add ${flag}: which block? give the code tail prints`);
    args.splice(0, 2);
    const id = resolve(`wb add ${flag}`, code);
    where = flag === '--after' ? { after: id } : { parent: id };
  }
  if (args.length === 0) fail('wb add: nothing to add');
  const store = open();
  try {
    store.add(text(args.join(' ')), where);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb add: ${e.message}`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'move') {
  const [code, flag, target] = args;
  const usage = 'wb move: usage: wb move <ref> --after <ref2> | --under <ref2> | --top';
  if (!code || !flag) fail(usage);
  let to: Place;
  if (flag === '--top') to = { parent: null };
  else if ((flag === '--after' || flag === '--under') && target) {
    const t = resolve(`wb move ${flag}`, target);
    to = flag === '--after' ? { after: t } : { parent: t };
  } else fail(usage);
  const id = resolve('wb move', code);
  const store = open();
  try {
    const b = store.move(id, store.get(id)!.rev, to);
    console.log(`moved  ${line(b)}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb move: ${e.message}`);
    if (e instanceof CycleError) {
      const why = e.target === id ? `${code} cannot go under itself` : `${ref(e.target)} sits inside ${code}`;
      fail(`wb move: that would put ${code} inside itself (${why}). Nothing was written.`);
    }
    throw e;
  } finally {
    store.close();
  }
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
} else if (cmd === 'fold' || cmd === 'unfold') {
  const code = args[0];
  if (!code) fail(`wb ${cmd}: which block? give the code tail prints`);
  const id = resolve(`wb ${cmd}`, code);
  const store = open();
  try {
    console.log(`${cmd}ed  ${line(store.fold(id, cmd === 'fold'))}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb ${cmd}: ${e.message}`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'kind') {
  const [code, name] = args;
  const usage = `wb kind: usage: wb kind <ref> ${Object.keys(KIND_NAMES).join(' | ')}`;
  if (!code || !name) fail(usage);
  const to = KIND_NAMES[name];
  if (!to) fail(usage);
  const id = resolve('wb kind', code);
  const store = open();
  try {
    console.log(`changed  ${line(store.update(id, store.get(id)!.rev, to))}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb kind: ${e.message}`);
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
  for (const { block, depth } of store.outline(store.tail(count(args[0], 'wb tail')))) console.log(line(block, depth));
  store.close();
} else if (cmd === 'search') {
  if (args.length === 0) fail('wb search: search for what?');
  const store = open();
  for (const b of store.search(args.join(' '), 20)) console.log(line(b));
  store.close();
} else if (cmd === 'log') {
  const after = Number(args[0] ?? 0);
  if (!Number.isInteger(after) || after < 0) fail('wb log: after must be an op number (0 or more)');
  const store = open();
  for (const op of store.changesSince(after, 50)) {
    const p = op.patch;
    const kind = p.kind ? marker(p.kind, p.props ?? {}).trim() || 'text' : null; // step 16c
    const what = p.content ? (kind && kind !== 'text' ? `${kind} ` : '') + markdown(p.content)
      : kind ? `→ ${kind}`
      : op.kind === 'move' ? (p.parent_id ? `→ under ${ref(p.parent_id)}` : '→ top level')
      : op.kind === 'fold' ? (p.collapsed ? 'folded' : 'unfolded')
      : p.time_zone ? `time zone → ${p.time_zone}` // step 18c: an op on the space
      : '';
    console.log(`#${op.lseq}  ${stamp(op.at)}  ${op.kind}  ${ref(op.entityId)}  ${what}`);
  }
  store.close();
} else if (cmd === 'tz') {
  const store = open();
  if (args.length === 0) console.log(store.timeZone() ?? `${systemZone()} (this computer's; none set)`);
  else if (args.length > 1 || !zoneOk(args[0])) fail(`wb tz: not a time zone: ${args.join(' ')} (an IANA name, e.g. Asia/Shanghai)`);
  else { store.setTimeZone(args[0]!); console.log(store.timeZone()); }
  store.close();
} else {
  fail('usage: wb add [--after <ref> | --under <ref>] <text...> | wb edit [--rev <r>] <ref> <text...> | ' +
    'wb move <ref> --after <ref2> | --under <ref2> | --top | wb rm <ref> | wb restore <ref> | wb fold|unfold <ref> | ' +
    'wb kind <ref> text|h1|h2|h3|todo|done|quote | ' +
    'wb trash [n] | wb tail [n] | wb search <words...> | wb log [after] | wb tz [zone]');
}
