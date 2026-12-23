// The shapes that cross between the main process and the page. Plain values
// only, and no imports: the page reads this file, and must not reach the
// database code even for its types.

/**
 * What kind of block it is, when not plain text (step 16c): a heading and its
 * level, a to-do and whether it is done, or a quote. The database keeps this
 * in its own columns (kind, props), never in the text.
 */
export type BlockType = { kind: 'heading'; level: 1 | 2 | 3 } | { kind: 'todo'; done: boolean } | { kind: 'quote' } | ImageType | ItemType | ResponseType | HabitType | HabitLogType | PlanSlotType;

/**
 * An item block (step 19, ADR 0004 decision 4): made when the user answers
 * or comments on an item on the panel. `item` is the item's id, `start` the
 * block the item started from; its words are the item's title, copied.
 */
export type ItemType = { kind: 'item'; item: string; start: string };

/** What a response says (step 19); core's ANSWERS. */
export type Answer = 'done' | 'later' | 'drop' | 'not_item' | 'not_done';

/**
 * A response (step 19): what the user answered on an item, right under its
 * item block; `day` only for later. `withdrawn` (step 23): taken back on the
 * panel; it stays, struck through, and no longer counts.
 */
export type ResponseType = { kind: 'response'; answer: Answer; day?: string; withdrawn?: true };

/**
 * A micro-habit (step 39, ADR 0006): its words are its name. How many times a
 * day (1-20), optionally how long each time (10-3600 seconds), the usual count
 * (1-9999) and paused. Set and changed on the page (step 40), like a to-do.
 */
export type HabitType = { kind: 'habit'; times: number; seconds?: number; amount?: number; paused?: true };

/**
 * One time a habit was done (step 39): which habit, the day it counts on, who
 * started it (after a reminder, or the user), how much. Made only by the bar
 * (step 41), always at the top level; its words may change, nothing else.
 */
export type HabitLogType = { kind: 'habit_log'; habit: string; day: string; by: 'reminder' | 'self' | 'plan'; amount?: number }; // step 44: 'plan', ticked on the day's timeline

/**
 * A slot block (step 44, ADR 0007): what the user pressed on the day's
 * timeline (step 48) to say something about one slot of the plan, or the
 * whole day (no slot, no time). Its words copy the slot's title; fixed once
 * made, words included, and at the top level. What the user says is the
 * ordinary blocks under it.
 */
export type PlanSlotType = { kind: 'plan_slot'; day: string; slot?: string; plan: string; time?: string };

/**
 * What a habit takes (core's HABIT_* in kind.ts; the page may not import core,
 * so this is the page's one copy, which test/habits.test.ts holds to core's):
 * times a day, seconds each time, an amount. Inclusive.
 */
export const HABIT_LIMITS = { times: [1, 20], seconds: [10, 3600], amount: [1, 9999] } as const;

/** A habit as the page shows it (step 40): its name, and how many times it was done today (in the notes' zone). */
export type HabitInfo = { id: string; name: string; done: number };

/**
 * An image (step 18c): a block of its own, its words the caption. `file` is
 * the name of the file that holds it (the hash of its bytes, kept next to the
 * database), `w` and `h` its size in pixels, so the page leaves room for it
 * before it has loaded and nothing below it jumps.
 */
export type ImageType = { kind: 'image'; file: string; w: number; h: number };

/** What the main process answers when the page hands it an image's bytes (step 18c). */
export type PutImage = { ok: true; image: ImageType } | { ok: false; error: string };

/** Light or dark (step 18c): as the system is, or always one of them. */
export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type Appearance = (typeof APPEARANCES)[number];

/**
 * The looks the page can take (step 18c, chosen at step 18c's planning):
 * each after one app's own default design, each in light and dark. Notion's
 * is the default. The names are what the settings show (the last one's, notesTheme in words.ts).
 */
export const THEMES = [
  { id: 'notion', name: 'Notion' },
  { id: 'bear', name: 'Bear' },
  { id: 'craft', name: 'Craft' },
  { id: 'things', name: 'Things' },
  { id: 'logseq', name: 'Logseq' },
  { id: 'notes', name: 'Apple Notes' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
export const DEFAULT_THEME: ThemeId = 'notion';

/**
 * The settings (step 18c). `appearance`, `theme` and `pinned` (the window
 * stays on top) belong to this computer, in a file next to the database,
 * as do the panel's (`panel`, `panelShare`; step 40b: `panelFolded`, its
 * sections folded to their header line).
 * `language` is this computer's too; changing it loads the page again.
 * `timeZone`, the zone days are counted in, belongs to the space: it is in
 * the database and goes wherever the data goes. `systemZone` is this
 * computer's zone, for the settings to show; it is not a setting.
 */
export type Settings = { language: Language; appearance: Appearance; theme: ThemeId; pinned: boolean; panel: boolean; panelShare: number; panelFolded: PanelSection[]; panelView: PanelView; dayShare: number; timeZone: string; systemZone: string };

/** Step 47: what the panel shows: the items (事项) or the day's timeline (今天), each with its own height (`panelShare`, `dayShare`). */
export const PANEL_VIEWS = ['items', 'day'] as const;
export type PanelView = (typeof PANEL_VIEWS)[number];

/**
 * How much of the window's height the panel takes when shown (step 22,
 * decided at its review: half, until dragged): a share, so it keeps its
 * proportion when the window is resized; within these bounds.
 */
/** The panel's sections (step 40b), top to bottom; each folds to its header line. */
export const PANEL_SECTIONS = ['habits', 'items', 'todos'] as const;
export type PanelSection = (typeof PANEL_SECTIONS)[number];

export const PANEL_SHARE = { min: 0.15, max: 0.85, initial: 0.5 } as const;

/** What the page may change: any of the settings, not `systemZone`. */
export type SettingsPatch = Partial<Omit<Settings, 'systemZone'>>;

/**
 * The agents the skill can be installed for, each on its own, in the order
 * the settings show them. Where each looks for skills: src/skill.ts.
 */
export const AGENTS = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'antigravity', name: 'Antigravity' },
  { id: 'workbuddy', name: 'WorkBuddy' },
] as const;
export type AgentId = (typeof AGENTS)[number]['id'];

/**
 * The skill for one agent (step 18d, src/skill.ts), as the settings show it:
 * where its link is (`~/.claude/skills/wastebook`), and whether it is not
 * there, this app on this database, something else Wastebook installed
 * (which database, which app, which version), or a folder of someone
 * else's that is left alone.
 */
export type SkillStatus = {
  link: string;
  state: 'none' | 'this' | 'other' | 'taken';
  to?: string;
  db?: string;
  app?: string;
  version?: string;
  /** Why installing failed, if it did. */
  error?: string;
};

/** What the app menu asks the page to do (step 18c). */
export type Command = 'settings' | 'export';

/** What was deleted, as the settings show it (src/deleted.ts): how many in all, and the last ones, each with how many blocks are in it. */
export type Deleted = { total: number; rows: { id: string; text: string; image: boolean; under: number; at: number }[] };

/** The language of the app's own words: the computer's, or one of the two (words.ts). */
export const LANGUAGES = ['system', 'zh', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/**
 * Marks on a stretch of text (step 16d): bold, italic, strikethrough, inline
 * code. The same names as the stored content (core/content.ts), in this order.
 */
export const MARKS = ['b', 'i', 's', 'code'] as const;
export type Mark = (typeof MARKS)[number];
/**
 * A stretch of a block's text and its marks, as stored: `m` left out when
 * there are none. `h`: it links to this address (step 17). `r`: it is a
 * reference to that block, and `t` is that block's words when the reference
 * was made (no marks, no link on it).
 */
export type Run = { t: string; m?: Mark[]; h?: string; r?: string };

export type PageRow = {
  id: string;
  depth: number; // 0 = top level
  text: string; // the words, marks or not
  runs?: Run[]; // present only when some of the text has marks, a link or a reference (steps 16d, 17); its texts joined are `text`
  type?: BlockType; // absent: plain text
  createdAt: number; // Unix ms
  rev: number; // what a save of this block checks against
  collapsed?: true; // folded: the rows inside it are not sent (step 15c). Absent when not folded
};

/**
 * A stretch of the page: `rows` in page order; `context`, the blocks the first
 * row sits in, outermost first (their own lines are further up, so the page
 * shows them as stubs); `atTop`, nothing is above the first row.
 */
export type PageChunk = { context: PageRow[]; rows: PageRow[]; atTop: boolean };

/**
 * A stretch of the page below what the window holds: `rows` in page order;
 * `parent`, the block the first row sits in (null: top level), which the
 * window already holds; `atBottom`, nothing is below the last row.
 */
export type PageBelow = { parent: string | null; rows: PageRow[]; atBottom: boolean };

/**
 * Fold or unfold block `id` (step 15d). `fit`: unfold only if everything it
 * holds comes in one chunk, else write nothing.
 */
export type FoldRequest = { id: string; collapsed: boolean; fit: boolean };

/**
 * What a fold did. Unfolding answers with the rows just below the block, now
 * reading into it (`below`); folding with null. `gone`: the block is deleted
 * or out of sight; `big`: `fit` was asked and it does not fit; nothing was written.
 */
export type FoldResult = { ok: true; below: PageBelow | null } | { ok: false; reason: 'gone' | 'big' };

/**
 * A block a reference points at, as it is now (step 17): `text`, what a
 * reference to it shows and keeps as its copy (its words; a reference inside
 * it gives only its own block's own words); `own`, its words without the
 * references in it. `gone` if it is deleted, inside a deleted block, or not
 * in this database: then the reference keeps the copy it has.
 */
export type RefTarget = { id: string; text: string; own: string; gone?: true };

/**
 * A block found by search, or one that refers to another (step 17): what a
 * reference to it shows, when it was written, and (step 18) the blocks it
 * sits in, outermost first, each by its own words (cut short); absent at the
 * top level.
 */
export type Found = { id: string; text: string; createdAt: number; path?: string[] };

/**
 * The page around block `id`, to jump there (step 17): the rows above it, the
 * block, the rows below; `context`, the blocks the first row sits in;
 * whether that reaches the top and the bottom of the page. Folded blocks it
 * sits in are unfolded first. `ok: false`: it is deleted, inside a deleted
 * block, or not in this database.
 */
export type Around = { ok: true; context: PageRow[]; rows: PageRow[]; atTop: boolean; atBottom: boolean } | { ok: false };

/** A block id, or `new:<n>` for a block the same batch adds (n = its row on the page). */
export type Ref = string;
export type WirePlace = { after: Ref } | { before: Ref } | { parent: Ref | null };

/** One change, in the order the page wants them applied. `rev` is the rev the page last saw. */
export type SaveOp =
  // `runs` (step 16d): present only when the text has marks; its texts joined are `text`.
  | { kind: 'add'; key: string; text: string; runs?: Run[]; place: WirePlace; type?: BlockType }
  | { kind: 'restore'; id: string; rev: number }
  | { kind: 'move'; id: string; rev: number; place: WirePlace }
  // What changed: the content (`text`, with `runs` if it has marks: the whole
  // content, so a missing `runs` means no marks), the type (null: plain text
  // again), or both. At least one.
  | { kind: 'edit'; id: string; rev: number; text?: string; runs?: Run[]; type?: BlockType | null }
  | { kind: 'delete'; id: string; rev: number };

export type SaveBatch = { ops: SaveOp[] };

/**
 * What a save did. `failed` lists ops that were not applied, each undone on
 * its own (a block changed or deleted elsewhere, say); every other op was.
 * `ok: false` means nothing at all was written.
 */
export type SaveResult =
  | {
      ok: true;
      created: { key: string; id: string; createdAt: number }[];
      revs: [string, number][];
      failed: { op: number; reason: 'conflict' | 'gone' | 'cycle' }[];
    }
  | { ok: false; error: string };

/** The first top-level block of a day, for the day rail (step 18c): `day` YYYY-MM-DD in the zone set. */
export type DayStart = { day: string; id: string };

/**
 * The panel (step 22, ADR 0004): what the newest review made of the notes,
 * with the user's newest answers laid over it. `open`: the items still open;
 * `later`: those the user said to come back to on a day still ahead (`back`);
 * `closed`: those a review judged done or dropped, for three days (the day
 * it did and two more), newest first (ADR 0004: so the user sees what it
 * judged, and can say not done); never one the user closed with their own
 * answer, which is off at once. `todos`: the to-dos not ticked, newest
 * first, except those an item on the panel holds. `version`: 0 before the
 * first review.
 */
/**
 * `review` (steps 24 and 25, asked for after trying 0.18.3): when the newest
 * version was handed in, and how many blocks were written or changed since
 * the notes it read (what the next review must account for: core's
 * `toAccount`). Null before any review.
 */
export type Panel = { version: number; review: { at: number; changed: number } | null; open: PanelItem[]; later: PanelItem[]; closed: PanelItem[]; todos: Found[]; habits: PanelHabit[] };

/**
 * Step 40b: a habit on the panel: its name (its words, one line), its
 * settings, and how many times it was done today (in the notes' zone). The
 * panel lists every habit in sight, in the order they were written, paused
 * ones last.
 */
export type PanelHabit = { id: string; name: string; type: HabitType; done: number };

/**
 * One item on the panel: what the review wrote (title, progress, due), where
 * it started (`start`: the block, as search shows one; `gone` when it was
 * deleted since), the blocks it attached later, oldest first, and how many
 * days since the newest of them, or anything written under them (`quiet`; 0:
 * today). A closed one (`closed`: how, and the day a review judged it) holds
 * in `after` only the blocks that say so (results), and no start.
 */
export type PanelItem = {
  id: string; title: string; progress: string; due: string | null;
  start: (Found & { gone?: true }) | null; after: Found[]; quiet: number; back?: string;
  // Closed: how; the day it was (the review's, or the user's own answer:
  // `by`); shown three days. Gone only when the user said it is not an item.
  closed?: { state: 'done' | 'dropped' | 'gone'; day: string; by: 'review' | 'you'; at?: string }; // at: the user's answer, where a press goes
  // Step 23: the answers its buttons give, in order. Open (or put off):
  // done, later, drop, not_item; closed and not by an answer no review has
  // read yet: not_done; none when the block it started from was deleted (an
  // item block holds it).
  can: Answer[];
  // Step 23 (decided at its review): the response 撤回 takes back, the
  // item's newest answer, while it still decides how the item shows (no
  // review has read it yet; a later one, while put off); else null.
  mine: string | null;
  // Step 24: whether 写一句 is offered (its start block is still there; an item block holds it).
  say: boolean;
};

/** The most a reason typed on the panel may hold (step 23); main refuses more. */
export const WORDS_MAX = 2000;

/** Step 23: an answer the page asks main to write (core's respond). `day` only, and always, for later; `words`, why (optional). */
export type AnswerRequest = { item: string; answer: Answer; day?: string; words?: string };

/**
 * What an answer did. Written: the rows it put on the page, under `parent`
 * (null: a new item block, at the bottom of the page, with its response;
 * else the item block at the bottom it went under), and the panel now.
 * Not written (core's RespondError): why.
 */
export type AnswerResult =
  | { ok: true; parent: string | null; rows: PageRow[]; panel: Panel }
  | { ok: false; reason: 'gone' | 'changed' | 'day' | 'start' | 'answer' | 'words' | 'block' };

/**
 * Steps 24 and 25: what the page asks main to write besides an answer
 * (core's comment, addToItem, notPart, newItem): 写一句 on an item; and,
 * from a block's menu, 算进… (put it on an item), 不属于这件 (take it off
 * one), 另起事项 (start a new item from it).
 */
export type ActRequest =
  | { act: 'comment'; item: string; words: string }
  | { act: 'add'; item: string; block: string }
  | { act: 'not_part'; item: string; block: string }
  | { act: 'new'; block: string };

/** What it did: as an answer's (rows at the bottom of the page, under `parent` or not; the panel now), or why not. */
export type ActResult = AnswerResult;

/**
 * Step 24: an item a block is on, as the tag at the end of its line shows
 * it: the item's title ('' before a review titles one the user started) and
 * how many item blocks follow it up (each a time the user said something on it);
 * `closed` when it is done or dropped (the tag is grey then).
 */
export type ItemTag = { item: string; title: string; follow: number; closed?: true }; // closed: done or dropped

/** Step 24: an item, as its item blocks' second line shows it: its blocks, where it started first, then the rest, oldest first. */
export type Story = { item: string; blocks: (Found & { role: 'start' | 'mention' | 'result'; gone?: true })[] };

/**
 * Step 25b: an item as the card a press on its item block opens shows it,
 * when the panel no longer has it: its title and where it stands; how it
 * ended (`state`; gone: not an item, or merged, `into` the item it went into,
 * followed to the last); where it started and its last block, and how many
 * it holds; `can`, whether 还没完 opens it again (done or dropped, its start
 * block still there).
 */
export type ItemCard = {
  item: string; title: string; progress: string; state: 'open' | 'done' | 'dropped' | 'gone';
  into: { item: string; title: string } | null;
  first: (Found & { gone?: true }) | null; last: (Found & { gone?: true }) | null; count: number;
  can: boolean;
};

/** Step 24: one item block of an item, when it was written, and what was said under it (answers, by their kind; comments). */
export type FollowUp = { id: string; createdAt: number; said: { answer?: Answer; withdrawn?: true; text: string }[] };

/** Step 23: an answer to take back: the item, and its response (`PanelItem.mine`). */
export type WithdrawRequest = { item: string; response: string };

/** What taking it back did: the response as it is now (its row; on the page it is struck through), and the panel now. */
export type WithdrawResult =
  | { ok: true; row: PageRow; panel: Panel }
  | { ok: false; reason: 'changed' | 'answer' };

/** Step 40b: a habit's settings changed from the panel (its form): the block, and its settings now, or null to make it plain text again. */
export type HabitRequest = { id: string; type: HabitType | null };

/** What it did: the block as it is now (its row, for the page if it holds it), and the panel now. */
export type HabitResult =
  | { ok: true; row: PageRow; panel: Panel }
  | { ok: false; reason: 'changed' | 'request' };

/** How many days the bar's counts go back (today the last): a week, so this week's Monday is always in (step 42, at acceptance; step 41 had four weeks). */
export const BAR_DAYS = 7;

/**
 * Step 41: one habit as the bar at the window's bottom shows it: its name
 * (its words, one line), its settings, today's count, the day it is in the
 * notes' zone, and how many times it was done on each of the last BAR_DAYS
 * days, the oldest first, today last.
 */
export type HabitBar = { id: string; name: string; type: HabitType; done: number; today: string; days: number[] };

/** Step 41: 做了 on the bar: which habit, how many (optional, the habit's range), and the line's words (optional, at most WORDS_MAX). Step 42: on a reminder's bar, the nudge it answers. */
/** Step 47 (at acceptance): `plan`, opened from a slot on the timeline: the log is the plan's. */
export type HabitDoneRequest = { habit: string; nudge?: string; amount?: number; words?: string; plan?: { day: string; slot: string } };

/** Step 42: a reminder: the nudge written when its bar came up, and its habit. */
export type Nudge = { nudge: string; habit: string };

/** Step 42: 15 分钟后 or 这次不做 on a reminder's bar. */
export type NudgeAnswerRequest = { nudge: string; what: 'later' | 'skipped' };

/** What 做了 wrote: the log at the bottom of the page (as an answer's rows), and the panel now. */
export type HabitDoneResult =
  | { ok: true; parent: null; rows: PageRow[]; panel: Panel }
  | { ok: false; reason: 'changed' | 'request' };

/**
 * Step 47: one slot of a day's newest plan, as the timeline shows it: its
 * time (`end` null: open-ended; earlier than `start`: past midnight), its
 * title, the item it is for (and that item's title now), whether it is the
 * day's main one, why it is there (shown when pressed), the habits it takes
 * along (each ticked once the day has as many ticks of it on the timeline
 * as slots up to this one take it along), and the blocks with words the
 * user wrote under its slot blocks, oldest first (step 48).
 */
export type DaySaid = { id: string; words: string; at: number };
export type DaySlot = {
  slot: string; start: string; end: string | null; title: string;
  item: { id: string; title: string } | null; main: boolean; why: string;
  habits: { habit: string; name: string; at?: string; amount?: number; ticked: boolean }[];
  said: DaySaid[];
};

/**
 * Step 47: a day as the timeline shows it: the day, today (in the notes'
 * zone), now (HH:MM), every day with a plan (‹ and ›), the newest version
 * (`n`, when it was handed in, its note, the time it plans from) and its
 * slots; `said`, the words on the whole day. `plan` null: no plan that day.
 */
export type DayPlan = {
  day: string; today: string; now: string; days: string[];
  plan: { n: number; madeAt: number; note: string; from: string } | null;
  slots: DaySlot[]; said: DaySaid[];
};

/** Step 48: 写一句 on a slot (`slot` its code) or the whole day (`slot` null). */
export type PlanSayRequest = { day: string; slot: string | null; words: string };
/** What it did: the rows at the bottom of the page (as an answer's), the panel and the day now; or why not (core's PlanActError, or a request it could not read). */
export type PlanActResult =
  | { ok: true; parent: string | null; rows: PageRow[]; panel: Panel; day: DayPlan }
  | { ok: false; reason: 'slot' | 'day' | 'words' | 'habit' | 'request' };
