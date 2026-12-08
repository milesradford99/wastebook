// wb: the command line onto the page, and how an agent on this computer
// (Claude Code and others) reads and writes the notes (step 18d, ADR 0004
// decision 1). `wb help` is the one description of it, written for agents;
// the skill the app installs only says to run it.
// The database file is WASTEBOOK_DB; without it, .local/dev.db in this repo,
// or, run from the packaged app, where the app keeps it.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { longRefs, MIN_REF } from './refs.ts';
import { Store, ConflictError, CycleError, NotFoundError, NewerDatabaseError, MigrationError, text, plainText, dayKey, clockTime, systemZone, zoneOk, type Block, type Content, type Kind, type Place, type Props } from '@wastebook/core';

// `npm run package` builds this file into the app and defines this as true
// (package.ts). Run from there, wb finds the data where the app keeps it
// (packages/desktop/src/main.ts); from the repo, .local/dev.db.
declare const __WB_PACKAGED__: boolean | undefined;
const packaged = typeof __WB_PACKAGED__ !== 'undefined' && __WB_PACKAGED__;
const dbPath = process.env.WASTEBOOK_DB ?? (packaged
  ? join(homedir(), 'Library', 'Application Support', 'Wastebook', 'wastebook.db')
  : fileURLToPath(new URL('../../../.local/dev.db', import.meta.url)));
const [cmd, ...args] = process.argv.slice(2);

// A block's code: its id's last 6 characters, or more where 6 would name two
// blocks (refs.ts). Worked out from every id when the database opens.
let long = new Map<string, string>();
const ref = (id: string) => long.get(id) ?? id.slice(-MIN_REF);

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

// Times print in the space's time zone (step 18c), set by `open`.
let zone = systemZone();
function stamp(ms: number): string {
  return `${dayKey(ms, zone)} ${clockTime(ms, zone)}`;
}

// What `wb help` prints (and wb with no command): the whole description of
// wb, for an agent reading it cold. The installed skill says only to run it,
// so this is the one place it is written (step 18d).
const HELP = `wb: read and write Wastebook, the user's notes: one endless page, written
like a journal (newest at the bottom), in blocks that can sit inside each other.
Database: <db>

READ
  wb tail [n]            the last n top-level blocks (default 10), each with
                         everything inside it, in page order
  wb tail all            the whole page
  wb day [date] [date2]  the blocks written that day, or from date to date2
                         (YYYY-MM-DD; default today), each with everything inside
                         it. A day is the day its top-level block was written, as
                         the page's day headers count it: a line added later
                         inside an older block is under that older day (wb log
                         lists every change). Nothing written then: no output,
                         a note on stderr, status 0. Not a day: status 2
  wb show <ref>          one block: when it was written and last changed, the
                         blocks it sits in (above it), and everything inside it
  wb search <words...>   up to 20 blocks holding every word, newest first, each
                         followed by '  ← ' and the blocks it sits in. A word is
                         what lies between spaces, matched anywhere in the text:
                         Chinese needs no spaces ('审完了' finds 今天审完了)
  wb trash [n]           the n blocks deleted last (default 10)
  wb log [after]         up to 50 changes after change #after (default 0), oldest
                         first; run again from the last # for more

  Each block prints as one line (a block's own line breaks continue under it):
    2026-12-08 09:14  a5af66  r3      [ ] call the bank
    created           ref     rev     text, 4 spaces in per level of nesting
  ref    the last characters of the block's id, 6 or more (more where 6 would
         name two blocks): how every command names it
  rev    how many times the block has changed; every change names the rev you read
  text   shown as Markdown: **bold** *italic* ~~struck~~ \`code\` [words](address),
         ((words)) a reference to another block
  starts '# ' '## ' '### ' heading, '[ ] ' to-do, '[x] ' to-do done, '> ' quote,
         '![w×h](file) ' picture (the text is its caption), '▸ ' folded in the
         window (what is inside still prints)
  Times are in the time zone of the notes (wb tz).
  Output is plain lines: pipe it into rg, grep, head as you like.

WRITE
  wb add <text...>                    a new block at the bottom of the page
  wb add --after <ref> <text...>      right after <ref>, at its level
  wb add --under <ref> <text...>      last inside <ref>
  wb add --kind <kind> ...            as a heading, to-do... (kinds as for wb kind),
                                      with --after or --under or neither
  wb edit --rev <r> <ref> <text...>   replace its text
  wb kind --rev <r> <ref> <kind>      text, h1, h2, h3, todo, done (a to-do ticked), quote
  wb move --rev <r> <ref> --after <ref2> | --under <ref2> | --end
                                      move it, with everything inside it
                                      (--end: last on the page, at the top level)
  wb rm --rev <r> <ref>               delete it (it goes to the trash)
  wb restore --rev <r> <ref>          bring it back from the trash, where it was
  wb fold <ref>, wb unfold <ref>      how the window shows it; not a change, no rev
  wb tz [zone]                        print the time zone, or set it (e.g. Asia/Shanghai)
  Each prints the block as it is now. Text is written as plain words: Markdown in
  it is kept as typed, not read as bold or links.

RULES
  - The user writes in the app while you work. A change names the rev you read;
    if the block has changed since, it is refused and nothing is written. Read it
    again and decide from what it says now: never retry with the new rev alone.
  - Add rather than rewrite: put what you have to say in new blocks (under the
    block it is about). Edit, move or delete the user's blocks only when asked.
  - Never open the database file with sqlite or anything else: wb is the way in.
  - When nothing was written, wb says why on stderr and exits with status 2.`;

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

// Opened as the app opens it (step 18d): a copy in backups/ next to it
// before an upgrade, and a database from a newer version refused untouched.
// wb may well be what opens your data first after you install a new version.
function open(): Store {
  mkdirSync(dirname(dbPath), { recursive: true });
  let store: Store;
  try {
    store = new Store(dbPath, { backups: join(dirname(dbPath), 'backups') });
  } catch (e) {
    if (e instanceof NewerDatabaseError || e instanceof MigrationError) fail(`wb: ${e.message} (${dbPath})`);
    throw e;
  }
  zone = store.timeZone() ?? systemZone();
  long = longRefs(store.ids());
  return store;
}

// The blocks a block sits in, outermost first, by the start of their words:
// where a search result is (the same length as the window's search box).
const PATH_CHARS = 24;
function where(store: Store, b: Block): string {
  const up = store.ancestors(b.id).map((a) => {
    const w = plainText(a.content).replaceAll('\n', ' ');
    return [...w].length > PATH_CHARS ? [...w].slice(0, PATH_CHARS).join('') + '…' : w;
  });
  return up.length > 0 ? `  ← ${up.join(' › ')}` : '';
}

// A day as YYYY-MM-DD that is on the calendar: 2026-13-40 or 2026-02-30 is
// a mistake to report, not a day nothing was written on.
function dayOk(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return false;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.toISOString().slice(0, 10) === d;
}

// Every change names the rev it was decided from (step 18d): an agent that
// read a block, then wrote over it after you had typed in it, would lose
// your words. `--rev <r>` comes first, or right after the block's code.
function takeRev(what: string, usage: string): number {
  const at = args[0] === '--rev' ? 0 : args[1] === '--rev' ? 1 : -1;
  if (at < 0) fail(`${what}: give the rev you read (the r column of tail): ${usage}`);
  const r = Number(args[at + 1]);
  if (!Number.isInteger(r) || r < 1) fail(`${what} --rev: give a rev number (1 or more)`);
  args.splice(at, 2);
  return r;
}

// A change refused because the block moved on: say what it is now, so the
// one who asked can decide again from that.
function conflict(what: string, code: string, e: ConflictError, now: Block | undefined): never {
  const is = now ? ` ("${plainText(now.content)}")` : '';
  fail(`${what}: conflict. ${code} is at r${e.currentRev} now${is}, but this change was decided at r${e.baseRev}. Nothing was written. ` +
    'Read it again and decide from what it says now.');
}

if (cmd === 'add') {
  let place: { after: string } | { parent: string } | {} = {};
  let kind: { kind: Kind; props: Props } | {} = {};
  // --after / --under and --kind, in either order, before the words (step 18d: a to-do in one step).
  while (args[0] === '--after' || args[0] === '--under' || args[0] === '--kind') {
    const flag = args[0];
    const value = args[1];
    if (flag === '--kind') {
      const k = value === undefined ? undefined : KIND_NAMES[value];
      if (!k) fail(`wb add --kind: one of ${Object.keys(KIND_NAMES).join(', ')}`);
      kind = k;
    } else {
      if (!value) fail(`wb add ${flag}: which block? give the code tail prints`);
      const id = resolve(`wb add ${flag}`, value);
      place = flag === '--after' ? { after: id } : { parent: id };
    }
    args.splice(0, 2);
  }
  if (args.length === 0) fail('wb add: nothing to add');
  const store = open();
  try {
    console.log(`added  ${line(store.add(text(args.join(' ')), { ...place, ...kind }))}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb add: ${e.message}`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'move') {
  const usage = 'wb move: usage: wb move --rev <r> <ref> --after <ref2> | --under <ref2> | --end';
  const base = takeRev('wb move', usage);
  const [code, flag, target] = args;
  if (!code || !flag) fail(usage);
  let to: Place;
  if (flag === '--end') to = { parent: null }; // appended: last on the top level
  else if ((flag === '--after' || flag === '--under') && target) {
    const t = resolve(`wb move ${flag}`, target);
    to = flag === '--after' ? { after: t } : { parent: t };
  } else fail(usage);
  const id = resolve('wb move', code);
  const store = open();
  try {
    const b = store.move(id, base, to);
    console.log(`moved  ${line(b)}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb move: ${e.message}`);
    if (e instanceof ConflictError) conflict('wb move', code, e, store.get(id));
    if (e instanceof CycleError) {
      const why = e.target === id ? `${code} cannot go under itself` : `${ref(e.target)} sits inside ${code}`;
      fail(`wb move: that would put ${code} inside itself (${why}). Nothing was written.`);
    }
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'edit') {
  const usage = 'wb edit: usage: wb edit --rev <r> <ref> <text...>';
  const base = takeRev('wb edit', usage);
  const [code, ...words] = args;
  if (!code || words.length === 0) fail(usage);
  const id = resolve('wb edit', code);
  const store = open();
  try {
    console.log(`edited  ${line(store.edit(id, base, text(words.join(' '))))}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb edit: ${e.message}`);
    if (e instanceof ConflictError) conflict('wb edit', code, e, store.get(id));
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'rm' || cmd === 'restore') {
  const base = takeRev(`wb ${cmd}`, `wb ${cmd} --rev <r> <ref>`);
  const code = args[0];
  if (!code) fail(`wb ${cmd}: which block? give the code tail (or trash) prints`);
  const id = resolve(`wb ${cmd}`, code);
  const store = open();
  try {
    const b = cmd === 'rm' ? store.delete(id, base) : store.restore(id, base);
    console.log(`${cmd === 'rm' ? 'deleted' : 'restored'}  ${line(b)}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb ${cmd}: ${e.message}`);
    if (e instanceof ConflictError) conflict(`wb ${cmd}`, code, e, store.get(id));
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
  const usage = `wb kind: usage: wb kind --rev <r> <ref> ${Object.keys(KIND_NAMES).join(' | ')}`;
  const base = takeRev('wb kind', usage);
  const [code, name] = args;
  if (!code || !name) fail(usage);
  const to = KIND_NAMES[name];
  if (!to) fail(usage);
  const id = resolve('wb kind', code);
  const store = open();
  try {
    console.log(`changed  ${line(store.update(id, base, to))}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb kind: ${e.message}`);
    if (e instanceof ConflictError) conflict('wb kind', code, e, store.get(id));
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
  // Everything under them, folded or not: folding is how the window shows a block.
  const n = args[0] === 'all' ? Number.MAX_SAFE_INTEGER : count(args[0], 'wb tail');
  for (const { block, depth } of store.outline(store.tail(n), { insideFolded: true })) console.log(line(block, depth));
  store.close();
} else if (cmd === 'search') {
  if (args.length === 0) fail('wb search: search for what?');
  const store = open();
  for (const b of store.search(args.join(' '), 20)) console.log(line(b) + where(store, b));
  store.close();
} else if (cmd === 'show') {
  const code = args[0];
  if (!code) fail('wb show: which block? give the code tail prints');
  const id = resolve('wb show', code);
  const store = open();
  const b = store.get(id)!;
  const up = store.ancestors(id);
  const times = [`written ${stamp(b.createdAt)}`];
  if (b.rev > 1) times.push(`last changed ${stamp(store.changedAt(id)!)}`);
  if (b.deletedAt !== null) times.push(`deleted (in the trash) ${stamp(b.deletedAt)}`);
  console.log(`${ref(id)}  r${b.rev}  ${times.join(', ')}`);
  up.forEach((a, depth) => console.log(line(a, depth)));
  for (const { block, depth } of store.outline([b], { insideFolded: true })) console.log(line(block, up.length + depth));
  store.close();
} else if (cmd === 'day') {
  const store = open();
  const from = args[0] ?? dayKey(Date.now(), zone);
  const to = args[1] ?? from;
  if (args.length > 2) { store.close(); fail('wb day: usage: wb day [YYYY-MM-DD] [YYYY-MM-DD]'); }
  for (const d of [from, to]) if (!dayOk(d)) { store.close(); fail(`wb day: not a day: ${d} (YYYY-MM-DD, on the calendar)`); }
  if (to < from) { store.close(); fail(`wb day: ${to} is before ${from}`); }
  // The page's own rule (its day headers): a top-level block belongs to the day it was written, in the notes' zone.
  const top = store.topTimes().filter((t) => { const d = dayKey(t.createdAt, zone); return d >= from && d <= to; }).map((t) => store.get(t.id)!);
  for (const { block, depth } of store.outline(top, { insideFolded: true })) console.log(line(block, depth));
  // Nothing on stdout, a word on stderr: an empty day reads as one, and a pipe still gets nothing.
  if (top.length === 0) console.error(`wb day: nothing written ${from === to ? `on ${from}` : `from ${from} to ${to}`}`);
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
} else if (cmd === 'help' || cmd === undefined) {
  console.log(HELP.replace('<db>', dbPath));
} else {
  fail(`wb: no command ${cmd}. wb help lists them.`);
}
