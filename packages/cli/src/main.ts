// wb: the command line onto the page. It is also how an agent on this
// computer (Claude Code and others) reads the notes (step 18d, ADR 0004
// decision 1): the skill the app installs runs it with WASTEBOOK_READONLY=1,
// and then every command that writes is refused. The notes are your own
// words; what an AI makes of them goes to the panel (step 20), never into
// them. `wb help` is the one description of wb; the skill only says to run it.
// The database file is WASTEBOOK_DB; without it, .local/dev.db in this repo,
// or, run from the packaged app, where the app keeps it.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { longRefs, MIN_REF } from './refs.ts';
import { readHandIn } from './hand-in.ts';
import { readPlan } from './plan-hand-in.ts';
import { Store, ConflictError, CycleError, NotFoundError, NewerDatabaseError, MigrationError, text, plainText, dayKey, dayOk, clockTime, systemZone, zoneOk, type Block, type Content, type Kind, type Place, type Props, type Answer, type HabitBy, KindError, checkReview, handIn, habitsOn, habitDays, habitRates, dayStart, HABIT_TIMES_MAX, goBack, shown, answers, versions, itemIds, lastLseq, sinceSeen, ReviewError, type Review, type ItemRow, type Problem, checkPlan, handInPlan, planOf, planVersions, slotCodes, said, span, minutes, PlanError, type PlanSlot, planNumbers, daysBefore, answeredSlots, erase, writeExport, EXPORT_WORDS, FolderNotEmptyError } from '@wastebook/core';

// `npm run package` builds this file into the app and defines this as true
// (package.ts). Run from there, wb finds the data where the app keeps it
// (packages/desktop/src/main.ts); from the repo, .local/dev.db.
declare const __WB_PACKAGED__: boolean | undefined;
const packaged = typeof __WB_PACKAGED__ !== 'undefined' && __WB_PACKAGED__;
const dbPath = process.env.WASTEBOOK_DB ?? (packaged
  ? join(homedir(), 'Library', 'Application Support', 'Wastebook', 'wastebook.db')
  : fileURLToPath(new URL('../../../.local/dev.db', import.meta.url)));
const [cmd, ...args] = process.argv.slice(2);
const readOnly = process.env.WASTEBOOK_READONLY === '1';
const WRITES = new Set(['add', 'edit', 'kind', 'move', 'rm', 'restore', 'fold', 'unfold', 'erase']);
if (readOnly && cmd !== undefined && (WRITES.has(cmd) || (cmd === 'tz' && args.length > 0))) {
  fail(`wb ${cmd}: refused, wb only reads here (WASTEBOOK_READONLY). The notes are the user's own words; nothing was written.`);
}

// A block's code: its id's last 6 characters, or more where 6 would name two
// blocks (refs.ts). Worked out from every id when the database opens.
let long = new Map<string, string>();
const ref = (id: string) => long.get(id) ?? id.slice(-MIN_REF);
// An item's code (step 20): the same, over the items' ids.
let longItems = new Map<string, string>();
let allItems: string[] = [];
const itemRef = (id: string) => longItems.get(id) ?? id.slice(-MIN_REF);
// Step 24: the items each block is on, as the panel shows them now, ready to
// print at the end of its line ('〔item e1: start〕'): the same mark on the
// item's blocks and on its item blocks, so one rg finds both ends.
let onItems = new Map<string, string[]>();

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
// so this is the one place it is written (step 18d). Read only (the skill),
// it leaves out the commands that write.
const READ_HELP = `wb: read Wastebook, the user's notes: one endless page, written like a
journal (newest at the bottom), in blocks that can sit inside each other;
and write its panel: the items (things to do, or waiting on someone) a
review of the notes finds, each with the blocks it comes from.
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
  wb tz                  the time zone the times are in
  wb export <folder>     the notes as Markdown, a file a day (YYYY-MM-DD.md),
                         pictures in files/, into a new or empty folder

  Each block prints as one line (a block's own line breaks continue under it):
    2026-12-08 09:14  a5af66  r3      [ ] call the bank
    created           ref     rev     text, 4 spaces in per level of nesting
  ref    the last characters of the block's id, 6 or more (more where 6 would
         name two blocks): what wb show takes
  rev    how many times the block has changed
  text   shown as Markdown: **bold** *italic* ~~struck~~ \`code\` [words](address),
         ((words))(ref) a reference to block <ref>, with the words it had
  starts '# ' '## ' '### ' heading, '[ ] ' to-do, '[x] ' to-do done, '> ' quote,
         '![w×h](file) ' picture (the text is its caption), '▸ ' folded in the
         window (what is inside still prints)
         '{item <code> from <ref>} ' an item block: the user pressed something
         on the panel about item <code> (as wb items names it), which started
         at block <ref>; its text is that item's title (empty: the user
         started the item themselves, New item, and no review has titled it).
         What sits under it is the user's answers and comments on that item.
         Two shapes of block under it are buttons, not words:
         '((words))(ref)' alone: they put block <ref> on the item (Add to item)
         '((words))(ref) 跟这事无关': block <ref> is not part of it
         The rest are answers, or comments in their own words:
         '{done} ' '{later YYYY-MM-DD} ' '{dropped} ' '{not an item} '
         '{not done} ' a response: done; bring it back that day; real, but
         not doing it; never was something to do (the AI was wrong); still
         open after all (the AI said done or dropped). Its text, if any, is
         why, in their words. ', withdrawn' after it ('{done, withdrawn} '):
         they took that answer back; it no longer counts, the one before it
         does.
         '{habit 3/day, 90s, 30} ' a micro-habit (wb habits): its text is its
         name, the moment it hangs on included; 3 times a day, 90 seconds a
         time, 30 as the usual count; ', paused' when it is paused.
         '{did <ref> 30, self, 2026-12-14} ' one time habit <ref> was done
         (30 of it), by the user's own hand ('after a nudge': the app had
         reminded them; 'on the plan': ticked on the day's plan), counted on
         that day; its text is what they wrote.
         Habits and these are not items: a review leaves them out.
         '{slot 2026-12-19 15:40–17:10} ' the user had something to say about
         that slot of that day's plan ('23:30–': a slot that ends "later");
         its text is a copy of the slot's title. '{slot 2026-12-19 day} ':
         about the whole day. What they said is the blocks under it, in their own words: how
         it went, what pushed it out, how they want days planned.
  ends   '  〔item e1: mention〕' after a block an item on the panel holds (its
         code and the block's role; several, separated by ';'), and
         '  〔item e1〕' after that item's item blocks: rg e1 finds both ends.
  Output is plain lines: pipe it into rg, grep, head as you like.

HABITS
  wb habits [date]       every micro-habit (default today): code, done/asked
                         that day, the last 8 weeks oldest first (● as many
                         times as asked, ◐ some, · none), its name; then, over
                         the 14 days before, how often a nudge (the app's
                         reminder) was followed, and how often the user did a
                         habit unasked: the second rising is a habit forming

THE PANEL
  wb items [all]         the newest version of the panel: its number (a review
                         builds on it: based_on), how far it read the notes
                         (#op, as wb log numbers them) and how far they go now;
                         then each open item (all: done and dropped too): code,
                         state, title, due day, now: where it stands, next: one
                         small step, answered: the user's newest answer on the
                         panel, and its blocks (start, mention, result)
  wb review              what a review reads, and how to do one: the panel,
                         what changed in the notes since it last read them,
                         what the user said on the items that touches. Start
                         every review here; it gives based_on and seen
  wb review --from <n|YYYY-MM-DD>
                         the same, reading the notes again from where version
                         n had read them, or from that day: to look again at
                         blocks an earlier review may have passed over
  wb review check [file] try a review (JSON, from the file or stdin): every
                         problem, or what the panel would become. Writes nothing
  wb review done [file]  hand it in: written as the next version, whole, or not
                         at all. Refused if another came in since based_on
  wb review back [n]     the panel as version n had it (default: the one before
                         the newest), written as one more version; the next
                         review reads the notes again from where n had
  wb review list         every version, newest first

  A review hands in only what it changes, each with why:
  { "based_on": 3, "seen": 1290, "agent": "claude-code", "opening": "…",
    "items": [
      { "item": "+quote", "title": "给老王报价", "progress": "等财务给数",
        "due": "2026-12-11", "next_step": "周四问财务要数", "why": "…" },
      { "item": "a1b2c3", "state": "done", "why": "…" },
      { "item": "d4e5f6", "state": "gone", "merged_into": "+quote", "why": "…" } ],
    "blocks": [
      { "item": "+quote", "block": "80cf1e", "role": "start", "why": "…" },
      { "item": "a1b2c3", "block": "9a8b7c", "role": "result", "why": "…" },
      { "item": "a1b2c3", "block": "ecd8b7", "role": null, "why": "…" } ],
    "unrelated": ["5f1c2a", "77b0de"] }
  item         an item's code from wb items, or + and a label for a new one
               (the same label is the same new item throughout)
  fields       left out: unchanged. A new item needs a title, one line
  state        open, done, dropped, or gone (off the panel: a mistake, or
               merged: then merged_into names the item it went into); done
               and dropped leave next_step ""
  due          YYYY-MM-DD, only when the words named a day; null takes it off
  role         start (the block it began from: exactly one), mention, result
               (done needs one: the block that says so), null takes it off
  seen         the #op the review read the notes up to
  unrelated    the blocks it read that are on no item. Every block marked
               + ~ or ^ under WHAT CHANGED (but those under an item block)
               goes in blocks or here: a block left out of both is refused,
               since nothing would bring it back to a later review
  The user's answers win: an item they answered (answered: in wb items) keeps
  the state the answer gives (done; later and not done: open; dropped; not an
  item: gone), in every review after, unless a block they wrote after
  answering is attached to it, as mention or result (now or before).
  The buttons on blocks win too, for as long as their blocks are there: a
  block they put on an item cannot be taken off it, nor one they said is not
  part of it put back; an item they started keeps that start, needs a title
  from the first review that touches it, and is not gone unless they answer
  not an item (merging it is fine). The panel shows these at once, so a
  review sees them as if a version had written them.

A DAY'S PLAN (the AI's side, like the panel: versions, written whole)
  wb plan context [date] what planning a day reads, and how to do it: the
                         user's words on plans, that day, what to plan, the
                         numbers. Start every plan here; it gives based_on,
                         seen and from
  wb plan [date [n]]     the newest version of that day's plan (default today),
                         or version n: when it was made, from what time, its
                         note; then each slot: time (▶ under way now), code,
                         ★ the main one, title, its item; why; the habits it
                         takes along; and 'said': what the user wrote about it
  wb plan list [date]    every version of that day's plan, newest first
  wb plan check [file]   try a version (JSON, from the file or stdin): every
                         problem, or what would be written. Writes nothing
  wb plan done [file]    hand it in: written as the day's next version, whole,
                         or not at all. Refused if another came in since

  A version is the whole day, every slot:
  { "day": "2026-12-19", "based_on": 1, "seen": 1290, "from": "16:30",
    "agent": "claude-code",
    "note": "what this version thinks; what it leaves out today, and why",
    "slots": [
      { "slot": "4f2a1c", "start": "15:40", "end": "16:30", "title": "整理简历",
        "item": "e1f2a3", "main": true, "why": "…",
        "habits": [ { "habit": "115f36", "at": "16:25", "amount": 10 } ] },
      { "start": "16:40", "end": "17:20", "title": "取快递", "why": "…" },
      { "start": "23:30", "end": null, "title": "睡觉", "why": "…" } ] }
  based_on     the day's newest version when you began (wb plan list; 0: none)
  from         the time this version plans from (now, when planning again):
               a slot of the version before that ends by then is copied as it
               was; one under way keeps all but its end; new slots start then
  slot         the code of a slot of this day to keep it (the user's words on
               it follow it); left out: a new slot
  start, end   HH:MM; end after midnight: the next morning, on this day; end
               null: "later", only the last slot. No two slots overlap
  title        one line: what to do. why: what it rests on: an item, the
               user's words, or a fact of today
  item         an open item's code (wb items); main: true on one slot at most
  habits       micro-habits it takes along (wb habits): not paused; at, amount
               optional

RULES
  - These are the user's own words. Read them; do not write them, not even
    through another tool: whatever you added would later be read as theirs.
  - Never open the database file with sqlite or anything else: wb is the way in.
  - What you make of them goes to the panel, through wb review.
  - When wb refuses, it says why on stderr and exits with status 2.`;

const WRITE_HELP = `

WRITE (your own terminal; refused when WASTEBOOK_READONLY=1, as the skill runs wb)
  wb add [--after <ref> | --under <ref>] <text...>
  wb edit [--rev <r>] <ref> <text...>     (plain text: marks go)
  wb kind <ref> text|h1|h2|h3|todo|done|quote
  wb kind <ref> habit <times>             (a micro-habit, 1 to 20 times a day)
  wb move <ref> --after <ref2> | --under <ref2> | --top
  wb erase <ref...> | --trash             (erase deleted blocks for good, each with
                         everything in it, or everything in the trash: the words
                         go from the block, its history, search, the copies in
                         references and what the AI wrote of them. No way back.
                         Copies in backups/ are not touched)
  wb rm <ref>, wb restore <ref>, wb fold <ref>, wb unfold <ref>
  wb tz <zone>                            (an IANA name, e.g. Asia/Shanghai)`;

const INDENT = '    ';

// A block's kind (step 16c), written the way Markdown would start the line.
// Only for showing: the stored text never holds it.
function marker(kind: Kind, props: Props): string {
  if (kind === 'heading') return '#'.repeat(props.level ?? 1) + ' ';
  if (kind === 'todo') return props.done ? '[x] ' : '[ ] ';
  if (kind === 'quote') return '> ';
  if (kind === 'image') return `![${props.w}×${props.h}](${props.file}) `; // step 18c: its words are the caption
  // Step 19: an item block (its words: the item's title, copied) and a
  // response (its words, if any: what the user added). The item is named by
  // the block it started from, the one thing here a ref can find.
  if (kind === 'item') return `{item ${itemRef(props.item!)} from ${ref(props.start!)}} `;
  if (kind === 'response') return `{${ANSWER_WORDS[props.answer!]}${props.day ? ' ' + props.day : ''}${props.withdrawn ? ', withdrawn' : ''}} `;
  // Step 39: a habit (its words: its name) and one time it was done (its
  // words, if any: what the user wrote on the bar), naming its habit's block.
  if (kind === 'habit') return `{habit ${props.times}/day${props.seconds ? `, ${props.seconds}s` : ''}${props.amount ? `, ${props.amount}` : ''}${props.paused ? ', paused' : ''}} `;
  if (kind === 'habit_log') return `{did ${ref(props.habit!)}${props.amount ? ' ' + props.amount : ''}, ${BY_WORDS[props.by!]}, ${props.day}} `;
  // Step 44: a slot block (its words: a copy of the slot's title, or the
  // day's name); what the user said about it is the blocks under it.
  if (kind === 'plan_slot') return `{slot ${props.day} ${props.time ?? 'day'}} `;
  return '';
}

// Who started a habit log (step 39; step 44 adds the plan's timeline).
const BY_WORDS: Record<HabitBy, string> = { self: 'self', reminder: 'after a nudge', plan: 'on the plan' };

// How a response prints (step 19): what the user answered, in plain words.
const ANSWER_WORDS: Record<Answer, string> = { done: 'done', later: 'later', drop: 'dropped', not_item: 'not an item', not_done: 'not done' };

// A block's text with its marks (step 16d), written the way Markdown would:
// **bold**, *italic*, ~~struck~~, `code`; a link (step 17) as [words](address),
// a reference to another block as ((its words when the reference was made))
// and that block's code (step 24: so it can be found), as a link carries its
// address: ((words))(a5af66). Only for showing.
const WRAP: Record<string, string> = { b: '**', i: '*', s: '~~', code: '`' };
function markdown(c: Content): string {
  return c.runs.map((r) => {
    if (r.r !== undefined) return `((${r.t}))(${ref(r.r)})`;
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
  const head = `${stamp(b.createdAt)}  ${ref(b.id)}  r${b.rev}  ${INDENT.repeat(depth)}${b.collapsed ? '▸ ' : ''}${b.erasedAt !== null ? '(erased)' : marker(b.kind, b.props)}`;
  // A block's own line breaks (Shift+Enter, step 16a): its later lines start
  // under its text, so the columns on the left stay readable.
  return head + markdown(b.content).replaceAll('\n', '\n' + ' '.repeat(head.length)) + itemTag(b);
}

// Step 24: '〔item e1: mention; f2: start〕' after a block an item on the
// panel holds, and '〔item e1〕' after an item block: what it is part of.
function itemTag(b: Block): string {
  const t = [...(onItems.get(b.id) ?? []), ...(b.kind === 'item' ? [itemRef(b.props.item!)] : [])];
  return t.length > 0 ? `  〔item ${t.join('; ')}〕` : '';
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
  // Step 25: an item the user started (New item) has a code before any review names it.
  const started = (store.db.prepare(`SELECT DISTINCT json_extract(props, '$.item') AS item FROM blocks WHERE space_id = ? AND kind = 'item'`).all(store.spaceId) as { item: string }[]).map((r) => r.item);
  allItems = [...new Set([...itemIds(store), ...started])];
  longItems = longRefs(allItems);
  onItems = new Map();
  const p = shown(store, versions(store)[0]?.n ?? 0);
  for (const [k, role] of p.blocks) {
    if (role === null) continue;
    const [item, block] = k.split(' ') as [string, string];
    if (p.items.get(item)?.state === 'gone') continue;
    (onItems.get(block) ?? onItems.set(block, []).get(block)!).push(`${itemRef(item)}: ${role}`);
  }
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

// A block as one short line, for the panel's lists (step 20): its code and the start of its words.
const GLANCE = 40;
function blockGlance(store: Store, id: string): string {
  const b = store.get(id);
  if (!b) return `${ref(id)}  (not in these notes)`;
  const w = plainText(b.content).replaceAll('\n', ' ');
  return `${ref(id)}  ${[...w].length > GLANCE ? [...w].slice(0, GLANCE).join('') + '…' : w}${b.erasedAt !== null ? '(erased)' : b.deletedAt !== null ? '  (deleted)' : ''}`;
}

// One item of the panel as wb items prints it (step 20): its line, then
// where it stands, the user's newest answer and its blocks, indented.
function printItem(store: Store, p: ReturnType<typeof shown>, said: ReturnType<typeof answers>, id: string, row: ItemRow, withBlocks = true): void {
  // Step 25: an item the user started has no title until a review gives it one.
  console.log(`${itemRef(id)}  ${row.state}  ${row.title || '(no title yet: the user started it with New item)'}${row.due ? `  · due ${row.due}` : ''}`);
  if (row.progress) console.log(`${INDENT}now: ${row.progress}`);
  if (row.nextStep) console.log(`${INDENT}next: ${row.nextStep}`);
  const a = said.get(id);
  if (a) console.log(`${INDENT}answered: ${ANSWER_WORDS[a.answer]}${a.day ? ' ' + a.day : ''}  ${stamp(a.createdAt)}  (${ref(a.blockId)})${p.ruling.has(id) ? `  newer than this item's row (version ${p.written.get(id)}): the state is the answer's` : ''}`);
  if (!withBlocks) return;
  for (const [k, role] of p.blocks) {
    if (role === null || !k.startsWith(id + ' ')) continue;
    console.log(`${INDENT}${role.padEnd(9)}${blockGlance(store, k.slice(id.length + 1))}`);
  }
}

// How to review: what `wb review` puts in front of what it gathered (step
// 21). It is the task, read exactly when doing it; wb help says how to hand
// one in. Written for an agent reading it cold.
const HOW = `HOW TO REVIEW
  The panel holds items: things the user has to do, or is waiting on someone
  for. Not ideas, wishes, notes on what they read, or things already done
  when written. When unsure, leave it out: a short true panel beats a long one.
  Read what changed below, with the panel, and hand in only what changes:
  - a new item: a title (a few words, in the notes' language), its start
    block, progress (where it stands, and whose move it is), due only when
    the words name a day, next_step (one small thing to start right away)
  - news on an item: attach the block (mention), update progress, next_step
  - it is done: state done, attach the block that says so (result), next_step ""
  - the user let it go: dropped, next_step ""; two items are one: merge
  - an item the user answered: write progress to match their answer, and
    keep its state unless they wrote something newer (then attach that)
  - an item the user started (no title yet): give it a title and progress
  - what they wrote under an item block is about that item: read it all
  - why: quote or name the words it rests on
  - every block marked + ~ or ^ below (but those under an item block, and
    habits) goes on an item, or in unrelated: none may be passed over in
    silence. A {habit} block is a micro-habit, not an item; the times one
    was done ({did}) are left out of what changed
  What is below may not be enough: wb show, wb search and wb day reach the
  rest of the notes. Never write into the notes.`;

// What a review reads (step 21, ADR 0004 decision 3): the panel's newest
// version, what changed in the notes after it read them, and everything the
// user said on the items that touches. The next review starts where this one
// handed in, so it reads only what came after (decision 9).
const CLOSED_DAYS = 30;
// The last op before that day began, in the notes' zone: reading from it reads that day on.
function opsBefore(store: Store, day: string): number {
  const zone = store.timeZone() ?? systemZone();
  let last = 0;
  for (const o of store.db.prepare('SELECT lseq, at FROM ops WHERE space_id = ? ORDER BY lseq').iterate(store.spaceId) as Iterable<{ lseq: number; at: number }>) {
    if (dayKey(o.at, zone) >= day) break;
    last = o.lseq;
  }
  return last;
}
function bundle(store: Store, from?: number): void {
  const v = versions(store)[0];
  const n = v?.n ?? 0;
  const seen = from ?? v?.seen ?? 0;
  const now = lastLseq(store);
  console.log(`wb review: what to read for the next version of the panel.`);
  console.log(`Hand it in with "based_on": ${n}, "seen": ${now} (wb review check, then wb review done; wb help, THE PANEL).`);
  console.log('');
  console.log(HOW);
  console.log('');
  const p = shown(store, n);
  const said = answers(store);
  const { changed, referred, touched } = sinceSeen(store, seen, n);
  if (p.items.size === 0) console.log('THE PANEL: empty, no review handed in yet.');
  else {
    console.log(v ? `THE PANEL: version ${n}, ${stamp(v.createdAt)}${v.agent ? `, by ${v.agent}` : ''}; it read the notes up to #${seen}.` : 'THE PANEL: no review handed in yet; only the items the user started.');
    console.log('Items what changed touches come with their blocks; the rest without (wb items prints them).');
    const rowAt = new Map(versions(store).map((x) => [x.n, x.createdAt]));
    const since = Date.now() - CLOSED_DAYS * 86_400_000;
    const closed: string[] = [];
    for (const [id, row] of p.items) {
      if (row.state === 'open' || (row.state !== 'gone' && touched.has(id))) {
        console.log('');
        printItem(store, p, said, id, row, touched.has(id));
      } else if (row.state !== 'gone' && (rowAt.get(p.written.get(id)!) ?? 0) >= since) {
        closed.push(`${itemRef(id)}  ${row.state}  ${row.title}`);
      }
    }
    if (closed.length > 0) {
      console.log('');
      console.log(`Closed in the last ${CLOSED_DAYS} days (wb items all for every one):`);
      for (const c of closed) console.log(INDENT + c);
    }
  }
  console.log('');

  // What changed, where it sits: marked lines, and the lines they sit in.
  const shownIds = new Set<string>();
  // Step 39: the times a habit was done are not read by a review (ADR 0006 decision 9): many a day, never items.
  // Step 44: nor is a slot block itself (a copy of a slot's title): what the user wrote under it is, with it as what it sits in.
  for (const [id] of [...changed]) if (store.get(id)?.kind === 'habit_log' || store.get(id)?.kind === 'plan_slot') changed.delete(id);
  for (const [id, how] of changed) {
    if (how === 'deleted') continue;
    shownIds.add(id);
    for (const a of store.ancestors(id)) shownIds.add(a.id);
  }
  const live = [...changed.values()].filter((h) => h !== 'deleted').length;
  console.log(live === 0 ? `WHAT CHANGED SINCE #${seen}: nothing.` : `WHAT CHANGED SINCE #${seen}: + new  ~ changed  > moved  ^ restored; unmarked: what it sits in.`);
  const MARK: Record<string, string> = { new: '+', changed: '~', moved: '>', restored: '^' };
  const walk = (level: Block[], depth: number): void => {
    const kids = store.children(level.map((b) => b.id));
    for (const b of level) {
      const how = changed.get(b.id);
      console.log(`${how ? MARK[how] : ' '} ${line(b, depth)}`);
      walk((kids.get(b.id) ?? []).filter((k) => shownIds.has(k.id)), depth + 1);
    }
  };
  walk(store.topTimes().filter((t) => shownIds.has(t.id)).map((t) => store.get(t.id)!), 0);
  const deleted = [...changed].filter(([, h]) => h === 'deleted').map(([id]) => store.get(id)!);
  if (deleted.length > 0) {
    console.log('');
    console.log('DELETED SINCE THEN (in the trash):');
    for (const b of deleted) console.log(`- ${line(b)}${where(store, b)}`);
  }
  if (referred.length > 0) {
    console.log('');
    console.log('OLDER BLOCKS WHAT CHANGED REFERS TO:');
    for (const id of referred) { const b = store.get(id)!; console.log(`  ${line(b)}${where(store, b)}`); }
  }

  // Everything the user said on the items this touches, not only what is new.
  const words = [...touched].filter((id) => p.items.has(id) || said.has(id));
  if (words.length > 0) {
    console.log('');
    console.log('WHAT THE USER SAID ON THESE ITEMS (their item blocks and all under them, oldest first):');
    const ibs = store.db.prepare(`SELECT id FROM blocks WHERE space_id = ? AND kind = 'item' AND deleted_at IS NULL
      AND json_extract(props, '$.item') IN (SELECT value FROM json_each(?)) ORDER BY created_at, rid`).all(store.spaceId, JSON.stringify(words)) as { id: string }[];
    for (const { block, depth } of store.outline(ibs.map((r) => store.get(r.id)!), { insideFolded: true })) console.log(`  ${line(block, depth)}`);
  }
}

// A hand-in comes from a file, or from stdin (no file, or '-').
function readInput(file: string | undefined, what = 'wb review'): string {
  try {
    return readFileSync(file === undefined || file === '-' ? 0 : file, 'utf8');
  } catch (e) {
    fail(`${what}: cannot read ${file ?? 'stdin'}: ${(e as Error).message}`);
  }
}

function refuse(store: Store, sub: string, problems: Problem[], what = 'wb review'): never {
  store.close();
  fail(`${what} ${sub}: refused; nothing was written.\n` + problems.map((p) => `  ${p.at}: ${p.what}`).join('\n'));
}

// A day's plan (step 45, ADR 0007): the version's head and note, then each
// slot: its time, code, ★ when it is the main one, title, item; why; the
// habits it takes along; and what the user said about it (the blocks under
// its slot blocks). The slot running now is marked ▶.
let slotLong = new Map<string, string>();
const slotRef = (id: string) => slotLong.get(id) ?? id.slice(-MIN_REF);
function printPlan(store: Store, day: string, n?: number): boolean {
  const p = planOf(store, day, n);
  if (!p) return false;
  slotLong = longRefs(slotCodes(store, day));
  const top = planVersions(store, day)[0]!.n;
  console.log(`PLAN ${day} (${zone}): version ${p.plan.n} of ${top}, ${stamp(p.plan.madeAt)}${p.plan.agent ? ` by ${p.plan.agent}` : ''}; planned from ${p.plan.from}; read the notes up to #${p.plan.seen}`);
  console.log(`note: ${p.plan.note.replaceAll('\n', '\n      ')}`);
  const today = dayKey(Date.now(), zone) === day;
  const at = minutes(clockTime(Date.now(), zone));
  const words = said(store, day);
  const sayLines = (slot: string | null) => words.filter((w) => w.slot === slot).flatMap((w) => w.words.map((b) => `said ${stamp(b.createdAt).slice(11)}: ${markdown(b.content).replaceAll('\n', ' ')}`));
  for (const s of p.slots) {
    const [a, b] = span(s);
    const now = today && at >= a && (s.end === null ? true : at < b);
    console.log(`${now ? '▶' : ' '} ${s.start}–${s.end ?? ''}`.padEnd(14) + `  ${slotRef(s.slot)}  ${s.main ? '★ ' : ''}${s.title}${s.item ? `  〔item ${itemRef(s.item)}〕` : ''}`);
    const pad = ' '.repeat(16);
    console.log(`${pad}why: ${s.why}`);
    if (s.habits.length > 0) console.log(`${pad}with: ` + s.habits.map((x) => { const h = store.get(x.habit); return `${h ? markdown(h.content) : '?'} (${ref(x.habit)})${x.at ? ' at ' + x.at : ''}${x.amount ? ' ×' + x.amount : ''}`; }).join('; '));
    for (const l of sayLines(s.slot)) console.log(pad + l);
  }
  const day0 = sayLines(null);
  if (day0.length > 0) { console.log('about the whole day:'); for (const l of day0) console.log('                ' + l); }
  return true;
}

// How to plan a day (step 46, ADR 0007 decision 7, part 1): what `wb plan
// context` puts first, word for word the same every time (so a model's
// prompt cache keeps it). The rules a version is checked against are in
// checkPlan (core/plans.ts) and wb help; these are the ones a check cannot hold.
const HOW_PLAN = `HOW TO PLAN A DAY
  Plan the day as slots (when, what to do) from "from" until bedtime. Build it
  only from what is below: the open items, the to-dos and the micro-habits are
  what to plan; rest, meals, moving about and winding down you may add. Do not
  ask the user for goals, or for when they sleep: part 4 says.
  - Each slot's why names what it rests on: an item, the user's words (part 1),
    or a fact of today. A title says only what to do.
  - One slot at most is main: the thing that matters most today.
  - Plan a little less than the user has managed before: part 4 says how many
    slots they answered, and their words say what got pushed out.
  - The user's words about plans (part 1) win over what you would do. Something
    they said not to plan is not planned again without a word: if you do, say
    why in the note.
  - Habits go along with a slot (habits), at a time if it fits (at).
  - note: how you thought the day through, and what you left out today and why.
    It is shown at the top of the day.
  - Planning again (something came up, or the user asks): from is now; keep
    the slots of the version before by their codes; what ended is copied as it
    was, the slot under way may end now; plan the rest again.
  Try it with wb plan check, hand it in with wb plan done (the format: wb help).
  Then tell the user the plan in a few lines, in their language.`;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// wb plan context (step 46): everything a planner reads, in ADR 0007's order.
function planContext(store: Store, day: string): void {
  const now = Date.now();
  const at = clockTime(now, zone);
  console.log(HOW_PLAN);
  console.log('');
  // 1. What the user said about plans, the 14 days before, newest first.
  console.log(`1. WHAT THE USER SAID ABOUT PLANS (the 14 days to ${day}, newest first; in their words, which win)`);
  let any = false;
  for (let i = 0; i <= 14; i++) {
    const d = daysBefore(day, i);
    const slots = new Map<string, PlanSlot>();
    for (const v of planVersions(store, d).reverse()) for (const x of planOf(store, d, v.n)!.slots) slots.set(x.slot, x);
    for (const w of said(store, d).reverse()) {
      const words = w.words.map((b) => markdown(b.content).replaceAll('\n', ' ')).filter((t) => t.trim() !== '');
      if (words.length === 0) continue;
      any = true;
      const x = w.slot === null ? null : slots.get(w.slot);
      const what = w.slot === null ? 'the whole day' : `${w.block.props.time} ${x?.title ?? markdown(w.block.content)}`;
      console.log(`${INDENT}${d} ${what}: ${words.join(' / ')}`);
    }
  }
  if (!any) console.log(`${INDENT}nothing yet`);
  console.log('');
  // 2. Today.
  const wd = WEEKDAYS[new Date(day + 'T12:00:00Z').getUTCDay()];
  console.log(`2. ${day}, ${wd}${dayKey(now, zone) === day ? `, now ${at}` : ''} (${zone})`);
  const top = store.topTimes().filter((t) => dayKey(t.createdAt, zone) === day).map((t) => store.get(t.id)!);
  console.log(top.length === 0 ? `${INDENT}nothing written ${day} yet` : `${INDENT}written ${day}:`);
  for (const { block, depth } of store.outline(top, { insideFolded: true })) console.log(INDENT + line(block, depth));
  const yesterday = daysBefore(day, 1);
  console.log('');
  if (planOf(store, yesterday)) { console.log(`${INDENT}the day before:`); printPlan(store, yesterday); }
  else console.log(`${INDENT}no plan for ${yesterday}`);
  console.log('');
  if (planOf(store, day)) { console.log(`${INDENT}this day's plan so far (planning again builds on it):`); printPlan(store, day); }
  else console.log(`${INDENT}no plan for ${day} yet`);
  console.log('');
  // 3. What to plan.
  console.log('3. WHAT TO PLAN');
  const v = versions(store)[0];
  const p = shown(store, v?.n ?? 0);
  const said0 = answers(store);
  let open = 0;
  for (const [id, row] of p.items) {
    if (row.state !== 'open') continue;
    open++;
    const lastAt = Math.max(0, ...[...p.blocks].filter(([k, r]) => r !== null && k.startsWith(id + ' ')).map(([k]) => store.get(k.slice(id.length + 1))?.createdAt ?? 0));
    printItem(store, p, said0, id, row, false);
    if (lastAt > 0) console.log(`${INDENT}last written about: ${dayKey(lastAt, zone)}`);
  }
  if (open === 0) console.log(`${INDENT}no open items`);
  const todos = (store.db.prepare(`SELECT id FROM blocks WHERE space_id = ? AND kind = 'todo' AND deleted_at IS NULL
    AND json_extract(props, '$.done') = 0 ORDER BY created_at DESC, id DESC LIMIT 200`).all(store.spaceId) as { id: string }[])
    .map((r) => store.get(r.id)!).filter((b) => { const up = store.ancestors(b.id); return !up.some((a) => a.deletedAt !== null) && b.content.runs.some((r) => r.t.trim() !== ''); }).slice(0, 30);
  console.log(todos.length === 0 ? `${INDENT}no open to-dos` : `${INDENT}open to-dos, newest first:`);
  for (const b of todos) console.log(INDENT + line(b));
  const habits = habitsOn(store, day);
  console.log(habits.length === 0 ? `${INDENT}no micro-habits` : `${INDENT}micro-habits (done ${day} / a day):`);
  for (const { block, done } of habits) console.log(`${INDENT}${ref(block.id)}  ${done}/${block.props.times}${block.props.seconds ? `  ${block.props.seconds}s` : ''}${block.props.paused ? '  paused: not to plan' : ''}  ${markdown(block.content)}`);
  console.log('');
  // 4. Numbers, worked out here.
  const n = planNumbers(store, day, now);
  console.log(`4. NUMBERS (the 14 days to ${day}, worked out by wb)`);
  console.log(`${INDENT}written on ${n.written} of ${n.days} days; the first block of a day, as a rule, at ${n.first ?? '—'}, the last at ${n.last ?? '—'} (a day here starts at 04:00): when they are up and when they sleep`);
  const share = n.slots === 0 ? '' : ` (${Math.round((100 * n.answered) / n.slots)}%)`;
  console.log(`${INDENT}a plan on ${n.planned} of ${n.days} days; of ${n.slots} slots that ended, the user answered ${n.answered}${share}${n.slots < 10 || n.answered / Math.max(1, n.slots) < 0.3 ? ': too few to go by' : ''}`);
  console.log('');
  console.log('5. MORE: wb day <date>, wb search <words>, wb show <ref>, wb plan list <date>. The user\'s rules written elsewhere (\"no phone while studying\") are found with wb search.');
  console.log('');
  const newest = planVersions(store, day)[0]?.n ?? 0;
  console.log(`Hand it in with "day": "${day}", "based_on": ${newest}, "seen": ${lastLseq(store)}, "from": "${dayKey(now, zone) === day ? at : '00:00'}" (or later).`);
}

// What a review makes of the panel, item by item (step 20).
const FIELD_NAMES: [keyof ItemRow, string][] = [['title', 'title'], ['state', 'state'], ['progress', 'progress'], ['due', 'due'], ['nextStep', 'next_step'], ['mergedInto', 'merged_into']];
function describe(store: Store, r: Review, name: (id: string) => string): void {
  const show = (k: keyof ItemRow, v: string | null) => v === null || v === '' ? '—' : k === 'mergedInto' ? name(v) : v;
  console.log(`version ${r.n}, built on ${r.basedOn || 'nothing'}, read the notes up to #${r.seen}`);
  for (const d of r.items) {
    const head = d.before === null ? 'new' : d.after.state === 'gone' && d.before.state !== 'gone' ? 'off' : 'changed';
    console.log(`  ${head.padEnd(8)}${name(d.id)}  ${d.after.title}`);
    for (const [k, label] of FIELD_NAMES) {
      const was = d.before?.[k] ?? null;
      const is = d.after[k];
      if (was === is || (d.before === null && (is === '' || is === null || (k === 'state' && is === 'open') || k === 'title'))) continue;
      console.log(`${' '.repeat(10)}${label}: ${d.before === null ? '' : show(k, was) + ' → '}${show(k, is)}`);
    }
    console.log(`${' '.repeat(10)}why: ${d.why}`);
  }
  for (const d of r.blocks) {
    const role = d.after === null ? `− ${d.before}` : d.before === null ? `+ ${d.after}` : `${d.before} → ${d.after}`;
    console.log(`  ${'block'.padEnd(8)}${name(d.item)}  ${role}  ${blockGlance(store, d.block)}`);
    console.log(`${' '.repeat(10)}why: ${d.why}`);
  }
  if (r.items.length === 0 && r.blocks.length === 0) console.log('  no item or block changes');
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
    if (e instanceof KindError) fail(`wb move: ${e.message}. Nothing was written.`); // a response out of its item block (step 23)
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
    if (e instanceof KindError) fail(`wb edit: ${e.message}. Nothing was written.`); // step 44: a slot block's words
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
  const [code, name, times] = args;
  const usage = `wb kind: usage: wb kind <ref> ${Object.keys(KIND_NAMES).join(' | ')} | habit <times>`;
  if (!code || !name) fail(usage);
  // Step 39: a micro-habit says how many times a day; the rest (seconds, amount, paused) is set in the window.
  const n = Number(times);
  if (name === 'habit' && !(Number.isInteger(n) && n >= 1 && n <= HABIT_TIMES_MAX)) fail(`wb kind: habit <times>: how many times a day, 1 to ${HABIT_TIMES_MAX}`);
  const to = name === 'habit' ? { kind: 'habit' as const, props: { times: n } } : KIND_NAMES[name];
  if (!to || (name !== 'habit' && times !== undefined)) fail(usage);
  const id = resolve('wb kind', code);
  const store = open();
  try {
    console.log(`changed  ${line(store.update(id, store.get(id)!.rev, to))}`);
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof KindError) fail(`wb kind: ${e.message}. Nothing was written.`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'erase') {
  // ADR 0008. The pictures only these blocks had go too, from files/ next to the database.
  if (args.length === 0 || (args.includes('--trash') && args.length > 1)) fail('wb erase: usage: wb erase <ref...> | --trash (wb trash lists what is deleted)');
  const ids = args[0] === '--trash' ? null : args.map((code) => resolve('wb erase', code));
  const store = open();
  try {
    const all = ids ?? store.trash(Number.MAX_SAFE_INTEGER).map((b) => b.id);
    if (all.length === 0) fail('wb erase: the trash is empty');
    const r = erase(store, all);
    for (const f of r.files) rmSync(join(dirname(dbPath), 'files', f), { force: true });
    console.log(`erased  ${r.blocks} block${r.blocks === 1 ? '' : 's'}`);
    if (!r.compacted) console.error('wb erase: the database file could not be rewritten just now (in use): old pages in it may still hold the words until the next erase.');
    const old = (() => { try { return readdirSync(join(dirname(dbPath), 'backups')).filter((f) => f.endsWith('.db')).length; } catch { return 0; } })();
    if (old > 0) console.error(`wb erase: ${old} cop${old === 1 ? 'y' : 'ies'} made before an upgrade may still hold them: ${join(dirname(dbPath), 'backups')}`);
  } catch (e) {
    if (e instanceof NotFoundError) fail(`wb erase: ${e.message}. Only a deleted block (wb rm) can be erased; nothing was erased.`);
    throw e;
  } finally {
    store.close();
  }
} else if (cmd === 'export') {
  if (args.length !== 1) fail('wb export: usage: wb export <folder>');
  const store = open();
  try {
    const r = writeExport(store, args[0]!, join(dirname(dbPath), 'files'), EXPORT_WORDS.en);
    console.log(`exported  ${r.days} day${r.days === 1 ? '' : 's'}, ${r.images} picture${r.images === 1 ? '' : 's'}  ${args[0]}`);
    for (const f of r.missing) console.error(`wb export: no file for picture ${f}`);
  } catch (e) {
    if (e instanceof FolderNotEmptyError) fail(`wb export: ${e.message}; nothing was written`);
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
  if (b.kind === 'item') console.log(`item ${b.props.item}, started from ${ref(b.props.start!)}`); // step 19
  if (b.kind === 'habit_log') { const h = store.get(b.props.habit!); console.log(`a time of habit ${ref(b.props.habit!)}${h ? ': ' + markdown(h.content) : ''}`); } // step 39
  up.forEach((a, depth) => console.log(line(a, depth)));
  for (const { block, depth } of store.outline([b], { insideFolded: true })) console.log(line(block, up.length + depth));
  store.close();
} else if (cmd === 'habits') {
  // Step 39 (ADR 0006): each habit, that day and the 8 weeks before; then the two numbers.
  const store = open();
  const day = args[0] ?? dayKey(Date.now(), zone);
  if (args.length > 1 || !dayOk(day)) { store.close(); fail('wb habits: usage: wb habits [YYYY-MM-DD]'); }
  const back = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') - n * 86_400_000).toISOString().slice(0, 10);
  const days = Array.from({ length: 56 }, (_, i) => back(day, 55 - i));
  const habits = habitsOn(store, day);
  if (habits.length === 0) console.error('wb habits: no habits (wb kind <ref> habit <times> makes one)');
  else console.log(`HABITS ON ${day} (${zone}); the last 8 weeks, oldest first: ● as many times as asked  ◐ some  · none`);
  for (const { block, done } of habits) {
    const by = habitDays(store, block.id, days[0]!, day);
    const grid = days.map((d, i) => (i % 7 === 0 && i > 0 ? ' ' : '') + ((by.get(d) ?? 0) >= block.props.times! ? '●' : by.has(d) ? '◐' : '·')).join('');
    console.log(`  ${ref(block.id)}  ${done}/${block.props.times}${block.props.paused ? ' paused' : ''}  ${grid}  ${markdown(block.content)}`);
  }
  if (habits.length > 0) {
    const r = habitRates(store, dayStart(back(day, 13), zone), dayStart(back(day, -1), zone)).all;
    const pct = (a: number, b: number) => (b === 0 ? '' : ` (${Math.round((100 * a) / b)}%)`);
    console.log(`THE 14 DAYS TO ${day}: nudged ${r.shown} times, done after ${r.doneAfterNudge}${pct(r.doneAfterNudge, r.shown)}; done ${r.done} times, ${r.bySelf} unasked${pct(r.bySelf, r.done)}`);
  }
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
} else if (cmd === 'items') {
  if (args.length > 1 || (args[0] !== undefined && args[0] !== 'all')) fail('wb items: usage: wb items [all]');
  const store = open();
  const v = versions(store)[0];
  const now = lastLseq(store);
  const p = shown(store, v?.n ?? 0);
  if (p.items.size === 0) {
    console.error(`wb items: the panel is empty: no review handed in yet (based_on 0). The notes are at #${now}.`);
    store.close();
  } else {
    if (v) console.log(`version ${v.n}  ${stamp(v.createdAt)}${v.agent ? `  by ${v.agent}` : ''}  read the notes up to #${v.seen}; they are at #${now}`);
    else console.log(`no version yet (based_on 0): only the items the user started; the notes are at #${now}`);
    const opening = v ? store.panel()!.version.opening : null;
    if (opening) console.log(`opening: ${opening.replaceAll('\n', '\n         ')}`);
    const said = answers(store);
    for (const [id, row] of p.items) {
      if (row.state === 'gone' || (args[0] !== 'all' && row.state !== 'open')) continue;
      console.log('');
      printItem(store, p, said, id, row);
    }
    store.close();
  }
} else if (cmd === 'review') {
  const [sub, arg] = args;
  if (sub === 'check' || sub === 'done') {
    const input = readInput(arg);
    const store = open();
    const read = readHandIn(input, (c) => allItems.filter((id) => id.endsWith(c.toLowerCase())), (c) => store.idsEndingWith(c));
    const naming = { item: (id: string) => read.names.get(id) ?? itemRef(id), block: (id: string) => read.names.get(id) ?? ref(id) };
    if (read.problems.length > 0) {
      // Some codes name nothing: check the rest in place anyway, so every problem shows at once.
      if (!read.whole) refuse(store, sub, read.problems);
      const said = new Set(read.problems.map((p) => p.at));
      const itemAt = new Map(read.handIn.items!.map((c, i) => [c.id, `items[${i}]`]));
      const unsureAt = new Set([...read.unsure].map((id) => itemAt.get(id) ?? `item ${naming.item(id)}`));
      const more = checkReview(store, read.handIn, naming).problems.filter((p) =>
        !said.has(p.at) && !(unsureAt.has(p.at) && /no start block|attach the block that says so/.test(p.what)));
      refuse(store, sub, [...read.problems, ...more]);
    }
    try {
      const r = sub === 'check' ? checkReview(store, read.handIn, naming) : handIn(store, read.handIn, naming);
      if (r.problems.length > 0) refuse(store, sub, r.problems);
      describe(store, r, naming.item);
      console.log(sub === 'check' ? 'check: nothing written. wb review done hands it in.' : `written: version ${r.n}.`);
    } catch (e) {
      if (e instanceof ReviewError) refuse(store, sub, e.problems);
      throw e;
    }
    store.close();
  } else if (sub === 'back') {
    const store = open();
    const top = versions(store)[0]?.n ?? 0;
    const to = arg === undefined ? top - 1 : Number(arg);
    try {
      const r = goBack(store, to, { agent: 'wb review back' });
      describe(store, r, itemRef);
      console.log(`written: version ${r.n}, the panel as version ${to} had it. The next review reads the notes from #${r.seen}.`);
    } catch (e) {
      if (e instanceof ReviewError) refuse(store, 'back', e.problems);
      throw e;
    }
    store.close();
  } else if (sub === 'list') {
    const store = open();
    for (const v of versions(store)) {
      const what = v.undoes !== null ? `back to version ${v.undoes - 1}` : `${v.items} item${v.items === 1 ? '' : 's'}, ${v.blocks} block${v.blocks === 1 ? '' : 's'}`;
      console.log(`${String(v.n).padStart(4)}  ${stamp(v.createdAt)}  ${what}  read up to #${v.seen}${v.agent ? `  by ${v.agent}` : ''}`);
    }
    store.close();
  } else if (sub === undefined || sub === '--from') {
    const store = open();
    let from: number | undefined;
    if (sub === '--from') {
      const vs = versions(store);
      if (arg !== undefined && /^\d+$/.test(arg) && vs.some((x) => x.n === Number(arg))) from = vs.find((x) => x.n === Number(arg))!.seen;
      else if (arg !== undefined && dayOk(arg)) from = opsBefore(store, arg);
      else { store.close(); fail(`wb review --from: a version (${vs.length ? `1 to ${vs[0]!.n}` : 'none yet'}) or a day, YYYY-MM-DD`); }
    }
    bundle(store, from);
    store.close();
  } else {
    fail('wb review: usage: wb review [--from <version|YYYY-MM-DD>] | check|done [file] | back [version] | list');
  }
} else if (cmd === 'plan') {
  // Step 45 (ADR 0007): a day's plan. Reading it, and an agent handing in a version (the AI's side: allowed read only, like wb review).
  const [sub, a1, a2] = args;
  if (sub === 'check' || sub === 'done') {
    const input = readInput(a1, 'wb plan');
    const store = open();
    const read = readPlan(input, {
      slots: (day) => { const codes = dayOk(day) ? slotCodes(store, day) : []; return (c) => codes.filter((id) => id.endsWith(c)); },
      items: (c) => allItems.filter((id) => id.endsWith(c)),
      blocks: (c) => store.idsEndingWith(c),
    });
    if (!read.whole) refuse(store, sub, read.problems, 'wb plan');
    if (dayOk(read.handIn.day)) slotLong = longRefs(slotCodes(store, read.handIn.day));
    const naming = { slot: (id: string) => read.names.get(id) ?? slotRef(id), item: (id: string) => read.names.get(id) ?? itemRef(id), block: (id: string) => read.names.get(id) ?? ref(id) };
    const said0 = new Set(read.problems.map((x) => x.at));
    const checked = checkPlan(store, read.handIn, { naming }).problems.filter((x) => !said0.has(x.at));
    if (read.problems.length + checked.length > 0) refuse(store, sub, [...read.problems, ...checked], 'wb plan');
    if (sub === 'check') {
      console.log(`check: version ${(planVersions(store, read.handIn.day)[0]?.n ?? 0) + 1} of ${read.handIn.day} would be written, ${read.handIn.slots.length} slots. Nothing written; wb plan done hands it in.`);
      store.close();
    } else {
      try {
        const w = handInPlan(store, read.handIn, { naming });
        console.log(`written: version ${w.plan.n} of ${w.plan.day}.`);
        printPlan(store, w.plan.day, w.plan.n);
      } catch (e) {
        if (e instanceof PlanError) refuse(store, sub, e.problems, 'wb plan');
        throw e;
      }
      store.close();
    }
  } else if (sub === 'context') {
    const store = open();
    const day = a1 ?? dayKey(Date.now(), zone);
    if (!dayOk(day) || a2 !== undefined) { store.close(); fail('wb plan context: usage: wb plan context [YYYY-MM-DD]'); }
    planContext(store, day);
    store.close();
  } else if (sub === 'list') {
    const store = open();
    const day = a1 ?? dayKey(Date.now(), zone);
    if (!dayOk(day) || a2 !== undefined) { store.close(); fail('wb plan list: usage: wb plan list [YYYY-MM-DD]'); }
    const vs = planVersions(store, day);
    if (vs.length === 0) console.error(`wb plan list: no plan for ${day}`);
    for (const v of vs) console.log(`${String(v.n).padStart(4)}  ${stamp(v.madeAt)}  from ${v.from}  ${v.slots} slot${v.slots === 1 ? '' : 's'}  read up to #${v.seen}${v.agent ? `  by ${v.agent}` : ''}`);
    store.close();
  } else if (sub === undefined || dayOk(sub)) {
    const store = open();
    const day = sub ?? dayKey(Date.now(), zone);
    const n = a1 === undefined ? undefined : Number(a1);
    if (a2 !== undefined || (n !== undefined && !(Number.isInteger(n) && n >= 1))) { store.close(); fail('wb plan: usage: wb plan [YYYY-MM-DD [version]]'); }
    if (!printPlan(store, day, n)) console.error(`wb plan: no plan for ${day}${n ? `, version ${n}` : ''}`);
    store.close();
  } else {
    fail('wb plan: usage: wb plan [YYYY-MM-DD [version]] | context [YYYY-MM-DD] | list [YYYY-MM-DD] | check|done [file]');
  }
} else if (cmd === 'help' || cmd === undefined) {
  console.log(READ_HELP.replace('<db>', dbPath) + (readOnly ? '' : WRITE_HELP));
} else {
  fail(`wb: no command ${cmd}. wb help lists them.`);
}
