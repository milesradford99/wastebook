---
paths:
  - "packages/core/**"
  - "packages/cli/**"
---

# The store (packages/core)

Why a rule is here, when it is not said: ADR 0001, 0004, 0006, 0007, 0008 and the build logs they name.

## Op log (triggers enforce it; never work around them)

- Every change to `blocks` is preceded, in the same transaction, by its row in `ops`, and `last_op_lseq` points at it. Use `Store` methods; raw `INSERT`/`UPDATE` on `blocks` fails.
- `ops` are append-only (but for an erase, below); `blocks` are never hard-deleted. Delete sets `deleted_at` (op `delete`), `restore` clears it.
- Deleted blocks keep their place and still count for order keys. Page reads filter `deleted_at IS NULL`.
- Every change bumps `rev` by exactly 1, except a fold. Writers pass the rev they read (`baseRev`); a mismatch is a `ConflictError` and nothing is written.
- All changes after creation go through `Store.change`, except a fold (`Store.fold`).
- Writes that belong together go in `Store.transaction(fn)`; inside it each write is a savepoint, so a failed one undoes only itself.
- `lseq` is the cursor for "what changed since". The log is time order; page position is `order_key`.

## Erase and export (ADR 0008)

- Erasing (erase.ts) is the one way words leave the file. `erase(store, ids)` takes deleted blocks and everything under them, then rebuilds the search index and `VACUUM`s.
- It blanks their words in: the row; every op; references that copied them (through the op log, any number of steps); what the AI wrote that repeats them (panel and plans); titles copied into item and slot blocks.
- The shell stays (`erased_at`, op `erase`); it can never be changed or restored.
- The triggers on `ops`, `versions`, `items`, `item_blocks`, `surfacings`, `plans`, `plan_slots` let words become nothing and refuse any other update: never widen them.
- A new place that copies a block's words must be blanked there too, with a test in `test/erase.test.ts` that looks for the words in the file's bytes.
- It returns the pictures nothing shows any more; the caller deletes them. Never touch `backups/`.
- Export (export.ts, export-files.ts): one Markdown file a day, only ever into a new or empty folder. A new kind of block needs its line there, in both languages (`EXPORT_WORDS`).

## Nesting and order

- `parent_id` (NULL = top level). A `Place` is `{ after }`, `{ before }` or `{ parent }` (last under it). `move` sets `parent_id` and `order_key`; children follow.
- A block with a deleted ancestor cannot be changed, restored or written next to. A cycle is refused (`CycleError`, trigger `blocks_no_cycle`).
- Siblings order by `ORDER BY order_key, id`, never `created_at` or `id` alone. Append with `appendKey` (time-based), never `between(last, null)`; `between` only for insertions between blocks.
- Walk rows through `blocks_live_siblings` and compare positions as `(order_key, id) < (?, ?)`, never with `OR` (the index then finds only the parent). A test checks the query plan.
- Page reads never go inside a folded block (`rowsBefore`, `rowsAfter`, `outline` each check `collapsed`). A new way of reading the page must too.

## Schema

- Only by appending to `MIGRATIONS`; never edit a merged entry.
- A migration that rebuilds `blocks` keeps `rid` and writes out every index and trigger again (see migration 7), including `block_refs_insert` / `block_refs_update`.
- A new column on `blocks` goes into the `blocks_rev_steps` trigger's list (in a new migration), or a fold could change it without a rev.
- `new Store(path, { backups })` copies the database (`VACUUM INTO backups/`) before migrating one that has a schema; never delete backups.
- A throwing migration rolls back (`MigrationError`). A database newer than `SCHEMA_VERSION` is refused untouched (`NewerDatabaseError`). `test/upgrade.test.ts` holds all three.
- Old-database fixtures in tests take step 19 off with `WITHOUT_STEP_19` (`core/test/older.ts`); a later migration adds its own there (`WITHOUT_STEP_39` holds `WITHOUT_STEP_44`, and so on: the newest first).

## What a block holds

- `content` is `{ v: 1, runs }`. A run is `{ t, m?, h?, r? }`:
  - `m`: marks from `MARKS` (`b`, `i`, `s`, `code`);
  - `h`: a link address, only what `linkOk` accepts (http, https, mailto);
  - `r`: a reference, a block id; no marks, never joined, kept with no words.
- `normalize` is the one check and the one stored form. Never put Markdown, `((..))` or `[..](..)` in the text.
- `plain_text` is derived from `content` by `Store` (never in an op patch) and holds the words of links and references, never an address or id.
- Search reads it through `blocks_fts` (FTS5 `trigram`, by `rid`); words under 3 characters go through `LIKE`. `rid` and `id` never change.
- A block's kind is `blocks.kind` + `blocks.props`, never in the text (`checkKind`, core/kind.ts, is the one check): `heading {level}`, `todo {done}`, `quote {}`, `image {file, w, h}` (`file` matches `IMAGE_FILE`: 64 hex characters of SHA-256, then png / jpg / gif / webp).
- Changing kind or props is an edit (`Store.update`, rev + 1, can conflict); do not give it a rev-less op.
- The kinds a block may have are also listed in trigger `blocks_kind_known`: a new kind needs a migration.
- Folding is `blocks.collapsed`: `Store.fold` writes its own op (`fold`) and keeps `rev`, so it never conflicts. Never fold through `Store.change` or bump `rev` for it.
- `block_refs` (who refers to whom) is derived and local, kept by triggers; no foreign key. `referrers` / `refCounts` count only live blocks in sight.
- The time zone is `spaces.time_zone`, changed only by `Store.setTimeZone` (an op first; the trigger `spaces_update_needs_op` refuses any other change). A zone `zoneOk` (Intl) refuses is never stored.
- Days and times come from `dayKey` / `clockTime` (core/time.ts) with `store.timeZone()`, never the system zone. The page has a copy (renderer/clock.ts); `test/settings.test.ts` keeps them equal: change both or neither.

## Item blocks and responses (ADR 0004)

- `item {item, start}`: two UUIDv7s, the panel item and the block it started from, which must be there when it is made.
- `response {answer, day?, withdrawn?}`: `answer` from `ANSWERS`; `day`, a `dayOk` YYYY-MM-DD, only and always for `later`; `withdrawn: true` never on one just made. A response is made only right under an item block.
- Both are `FIXED_KINDS`: no update changes their kind or props, either way (KindError; triggers `blocks_fixed_kinds`, `blocks_item_made`, `blocks_response_made`). Their words may change.
- The one exception: `Store.withdraw` marks a response `withdrawn`, once, and nothing else (migration 13 lets exactly that through).
- A response is taken back by withdrawing it (from the panel: core's `withdraw`, only the item's newest answer; it stays, struck through on the page) or by deleting it. `answers` skips withdrawn ones, so the one before counts again.
- They come only from the panel, through `respond` (core/review.ts), never from the page's editing (`parseBatch` refuses a new one) or `wb kind`.
- `respond` writes both in one transaction: under the item block at the bottom of the page if it is this item's (top level, `tail(1)`), else a new one at the bottom, its words the item's title.
- `respond` refuses (`RespondError`, with a `reason` the page words) unless all of these hold:
  - the item is on the panel (`shown`);
  - its state takes the answer: `not_done` only on done or dropped, the rest only on open;
  - `later` has a day after today in the notes' zone;
  - the start block is not deleted, nor under a deleted block.
- `words` (why, trimmed) are the response's words.
- A response never moves out of the block it sits in (`move` refuses, KindError); its item block moves with it.

## Micro-habits (core/habits.ts, ADR 0006)

- `habit {times, seconds?, amount?, paused?}` is an ordinary kind: a block becomes one and back by `update`. Its words are its name, the moment it hangs on included.
- `habit_log {habit, day, by, amount?}` is one time it was done. `day` is stored (the notes' zone at the moment, so a later zone change moves no log); `by` is `reminder`, `self` or `plan` (ticked on the timeline). Only `self` counts as the user's own hand in `habitRates`.
- A log is in `FIXED_KINDS` and always top level: `add` under a block and `move` under one are refused (KindError; triggers `blocks_habit_log_made`, `blocks_habit_log_fixed`). Its words may change; deleted, it stops counting.
- Logs are made only by `markHabit` (at the bottom, for a habit in sight; the app's `doneHabit` calls it with `by: 'self'`), never by the page, a paste or `wb kind`.
- Count logs only through `HABIT_LOGS_SQL` (index `blocks_habit_logs` on space, habit, day; a test checks the plan), never by reading the page. A skip is not a log.
- `toAccount` and `wb review` leave habits and logs out: they are not items.
- `habit_nudges` is the app's own record of reminding: a `shown` row (its `nudge` is its own id), then at most one answer (`done` naming a log of that habit, `later`, `skipped`), through `nudge` / `answerNudge`.
- `habit_nudges` is append-only (triggers), not blocks, not in `ops`, never synced; no foreign key to the habit. The two numbers (`habitRates`) come from it and the logs.
- `openNudge` (a shown nudge still waiting: its habit) and `lastNudges` (the newest nudge's habit, and each habit's last) read it for main's reminders.

## A day's plan (plans.ts, ADR 0007)

The user's side:

- One kind, `plan_slot {day, slot?, plan, time?}`, a slot block: what they pressed on the timeline to say something about a slot (`slot`, its code, the same in every version of the day) or the whole day (neither `slot` nor `time`).
- `time` is a copy, `15:40–17:10` or `23:30–` (`PLAN_SPAN`); `plan` is the version they were looking at. Its words copy the slot's title (ADR 0001 rule 4: it reads without the plans).
- In `FIXED_KINDS`, and more: its words never change either (`Store.update`, KindError), and it sits at the top level (`add` and `move` refuse; triggers `blocks_plan_slot_made`, `blocks_plan_slot_fixed`, which also covers `content`).
- What the user writes under it is ordinary blocks, which `toAccount` and `wb review` read; the slot block itself they leave out.
- It is written only by `sayOnPlan` and `tickOnPlan`, from the timeline; `quietHabits` is read, never stored.

The AI's side:

- `plans`: one row per version of one day's plan (`n` 1, 2, 3... per day, `based_on` n − 1, `seen`, `from_time`, `agent`, `note`, and `slots`, how many it writes).
- `plan_slots`: every slot of that version (`slot`, `start_time`, `end_time`, `title` one line, `item`, `main`, `why`, `habits` a JSON list). `end_time` is null for "later", earlier than start for past midnight.
- Like the panel: append-only, rows only into that day's newest version and no more than it said, at most one `main` (triggers). Not blocks, not in `ops`; deleted, a day is planned again and the slot blocks still read.
- The triggers check each row's shape. How a version fits the one before (slots before `from` copied, no overlap, habits there) is one check, `checkPlan`; `handInPlan` runs it again inside the transaction.

## The panel (ADR 0004)

What the AI makes of the notes, all rebuildable from them, never blocks and never in `ops`:

- `versions` (1, 2, 3...: built on the one before, `seen_lseq`, the opening words; one that goes back names what it `undoes`);
- `items` and `item_blocks` (one row per item, or per block of an item, that a version changed, with why; `state = 'gone'` / `role = NULL` take one off);
- `surfacings` (an item brought back on a day, and why).

No later migration changes these tables.

Writing a version:

- A review hands in its changes at once and they become the next version, in one transaction: the version row (saying how many rows it writes), then those rows. A hand-in that names a version older than the newest is refused, never merged.
- Write only through `core/src/review.ts`: `checkReview` is the one check (`handIn` runs it again inside the transaction), `goBack` the one way back (one more version that writes back what the bad one changed).
- A new rule for a hand-in goes in `checkReview`, gets a test in `test/review.test.ts`, and a line in `wb help`.
- Nothing in these tables is ever updated or deleted (triggers); rows go only into the newest version, no more than it said. An erase may blank a line of them (ADR 0008): an item whose start was erased is `gone`, one that lost only its title is untitled.

Every block a review read is accounted for (ADR 0004 decision 9):

- When a hand-in gives `unrelated` (wb always does), each block written or changed after the version it builds on must be on an item in it, already on one, or in `unrelated`. A block on an item may not be named unrelated.
- Which blocks: `toAccount` (text, not item blocks or responses, not under one, not deleted).
- An old block is never read again unless touched, so one passed over is lost.

Reading it:

- A version shows each item, and each block of an item, as its newest row at or before it (`PANEL_ITEMS_SQL`, `PANEL_BLOCKS_SQL`, `Store.panel`): what a version left alone shows as before. Read the panel only that way.

The user's answers win (ADR 0004 decision 7):

- `shown` lays each item's newest answer over its row when the version that wrote the row had not read it (the answer's op is after that version's `seen_lseq`); an item off the panel (gone) stays off.
- `checkReview` measures changes against `shown`, so a row written for another reason carries the answer.
- A state that goes against the newest answer needs a block the user wrote after it attached to the item as mention or result (in this review or an earlier one), in every review, not only the first to read it.
- Done and dropped rows have an empty `next_step`.
- Answers are read from the notes every time (`answers`), never stored on the panel.

What the user did with the buttons on blocks is read from the notes by shape, never stored (`ties`, core/ties.ts):

- Under a live item block, a text block that is only one reference is 算进 (that block belongs to the item); one reference then ` 跟这事无关` (`NOT_PART`) is 不属于.
- An item block made before any version had its item is 另起事项, its start in sight.
- The newest of 算进 / 不属于 for one block wins (`created_at`).
- `shown` lays them over like answers: started items appear untitled and open; 算进 makes a `mention` where the row has none; 不属于 takes the block off.
- `checkReview` refuses a review that undoes one: another start; `null` on a block put in; a role on a block put out; an untitled started item it touches without a title; a started item it takes off without merging (unless the user's newest answer is 非事项). A review may restate what the user did.
- A new button keeps this: written as blocks by core (`comment`, `addToItem`, `notPart`, `newItem` in review.ts, each under the item block at the bottom, as `respond` does), read back by shape, held in `checkReview`, with a test in `test/ties.test.ts`.

## CLI (`wb`: also how agents read, ADR 0004)

- `wb help` is the only description of wb (the skill says only to run it). A new command or column goes there; a test checks every command is named.
- Agents only read the notes (ADR 0004 decision 1). With `WASTEBOOK_READONLY=1` (the skill sets it) every command that writes the notes, and `tz <zone>`, is refused before the database opens, and `wb help` leaves them out. A new command that writes the notes goes in `WRITES`.
- AI output goes to the panel (`wb review`, allowed read only), never into blocks.
- `wb` opens the database as the app does: `backups/` next to it, `NewerDatabaseError` and `MigrationError` printed, exit 2.
- `wb` shows marks as Markdown; `wb edit` writes plain text, so it drops marks.
- `wb tail` prints inside folded blocks (`outline(..., { insideFolded: true })`): folding is the window's view, not the data. The page's reads never do.
- `wb day` counts a day's blocks by the top-level block's creation, in the notes' zone (a block put among another day's on the page is still counted on its own day: the page shows that day by its time). `wb show` and `wb search` print the blocks above.
- `wb erase <ref...> | --trash` is in `WRITES` (refused to agents); `wb export <folder>` reads only.

What it prints for a block:

- Its code is its id's last 6 characters, more where 6 would name two blocks (`cli/src/refs.ts`, every id read on open). Never print a fixed 6: `resolve` refuses an ending two blocks share.
- A reference: `((words))(code)`, the code of the referred block.
- A block on an item ends with `  〔item <code>: <role>; …〕`, an item block with `  〔item <code>〕` (`itemTag`, from `shown`), so either end of a tie can be found from the other.
- An item block: `{item <code> from <ref of its start>}`. A response: `{done}`, `{later YYYY-MM-DD}`, `{dropped}`, `{not an item}`, `{not done}`, with `, withdrawn` when taken back. `wb help` says what each means.
- A habit: `{habit 3/day, 90s, 30, paused}`. A log: `{did <habit's code> 30, self|after a nudge|on the plan, YYYY-MM-DD}`.
- A slot block: `{slot YYYY-MM-DD 15:40–17:10}` or `{slot YYYY-MM-DD day}`, the user's words indented under it. No wb command makes or changes one (`wb edit` and `wb kind` refuse).

Habits: `wb kind <ref> habit <times>` makes one; no wb command makes a log (only the bar does, ADR 0006). `wb habits [day]` reads only (not in `WRITES`); `wb review` leaves logs out of what changed.

Reviews:

- `wb review` is what a review reads, and the one place that says how to review (`HOW`). It holds:
  - the panel: items `sinceSeen` touches with their blocks, the other open ones without, closed ones of the last 30 days as one line;
  - the blocks changed after the newest version's `seen` with the blocks they sit in, deleted ones, and older blocks they refer to;
  - everything under the item blocks of the touched items.
- It never prints the whole page again: what changed is found from the op log (`sinceSeen`, core/review.ts; folds are not changes), so its size follows what was written since, plus the open items.
- `wb review --from <version|YYYY-MM-DD>` reads again from that version's `seen` (or the first op of that day, in the notes' zone): the one way to look again at what a review passed over, without deleting the panel.
- `wb items` and `wb review check|done|back|list`: a hand-in is one JSON object (`cli/src/hand-in.ts` reads it; items by their code or `+label`, blocks by their code); every problem is printed at once, each where it is, exit 2, nothing written.

## Two processes, one file

- The app and `wb` write the same file at once. `busy_timeout` (first pragma) makes a writer wait for the lock; writes begin `IMMEDIATE`.
- Each migration takes the lock (`BEGIN IMMEDIATE`) and reads `user_version` again: another process may have done it. `test/busy.test.ts`.
