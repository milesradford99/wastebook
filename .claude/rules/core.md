---
paths:
  - "packages/core/**"
  - "packages/cli/**"
---

# The store (packages/core)

## Op log (triggers enforce it; never work around them)

- Every change to `blocks` is preceded, in the same transaction, by its row in `ops`, and `last_op_lseq` points at it. Use `Store` methods; raw `INSERT`/`UPDATE` on `blocks` fails.
- `ops` are append-only; `blocks` are never hard-deleted. Delete sets `deleted_at` (op `delete`), `restore` clears it. Deleted blocks keep their place and still count for order keys. Page reads filter `deleted_at IS NULL`.
- Every change bumps `rev` by exactly 1, except a fold. Writers pass the rev they read (`baseRev`); a mismatch is a `ConflictError` and nothing is written.
- All changes after creation go through `Store.change`, except a fold (`Store.fold`). Writes that belong together go in `Store.transaction(fn)`; inside it each write is a savepoint, so a failed one undoes only itself.
- `lseq` is the cursor for "what changed since". The log is time order; page position is `order_key`.

## Nesting and order

- `parent_id` (NULL = top level). A `Place` is `{ after }`, `{ before }` or `{ parent }` (last under it). `move` sets `parent_id` and `order_key`; children follow. A block with a deleted ancestor cannot be changed, restored or written next to. A cycle is refused (`CycleError`, trigger `blocks_no_cycle`).
- Siblings order by `ORDER BY order_key, id`, never `created_at` or `id` alone. Append with `appendKey` (time-based), never `between(last, null)`; `between` only for insertions between blocks.
- Walk rows through `blocks_live_siblings` and compare positions as `(order_key, id) < (?, ?)`, never with `OR` (the index then finds only the parent). A test checks the query plan.
- Page reads never go inside a folded block (`rowsBefore`, `rowsAfter`, `outline` each check `collapsed`). A new way of reading the page must too.

## Schema

- Only by appending to `MIGRATIONS`; never edit a merged entry. A migration that rebuilds `blocks` keeps `rid` and writes out every index and trigger again (see migration 7), including `block_refs_insert` / `block_refs_update`.
- A new column on `blocks` goes into the `blocks_rev_steps` trigger's list (in a new migration), or a fold could change it without a rev.
- `new Store(path, { backups })` copies the database (`VACUUM INTO backups/`) before migrating one that has a schema; never delete backups. A throwing migration rolls back (`MigrationError`). A database newer than `SCHEMA_VERSION` is refused untouched (`NewerDatabaseError`). `test/upgrade.test.ts` holds all three.

## What a block holds

- `content` is `{ v: 1, runs }`. A run is `{ t, m?, h?, r? }`: marks from `MARKS` (`b`, `i`, `s`, `code`), a link address `h` (only what `linkOk` accepts: http, https, mailto), or a reference `r` (a block id; no marks, never joined, kept with no words). `normalize` is the one check and the one stored form. Never put Markdown, `((..))` or `[..](..)` in the text.
- `plain_text` is derived from `content` by `Store` (never in an op patch) and holds the words of links and references, never an address or id. Search reads it through `blocks_fts` (FTS5 `trigram`, by `rid`); words under 3 characters go through `LIKE`. `rid` and `id` never change.
- A block's kind is `blocks.kind` + `blocks.props` (`checkKind`, core/kind.ts, is the one check): `heading {level}`, `todo {done}`, `quote {}`, `image {file, w, h}` (`file` matches `IMAGE_FILE`: 64 hex characters of SHA-256, then png / jpg / gif / webp). Never in the text. Changing kind or props is an edit (`Store.update`, rev + 1, can conflict); do not give it a rev-less op.
- Item blocks and responses (step 19, ADR 0004): `item {item, start}` (two UUIDv7s: the panel item, and the block it started from, which must be there when it is made) and `response {answer, day?}` (`ANSWERS`; `day`, a `dayOk` YYYY-MM-DD, only and always for `later`). A response is made only right under an item block. Both are `FIXED_KINDS`: no update changes their kind or props, either way (KindError; triggers `blocks_fixed_kinds`, `blocks_item_made`, `blocks_response_made`); their words may change, and taking one back is deleting it. They come only from the panel (step 23), never from the page's editing (`parseBatch` refuses a new one) or `wb kind`. The kinds a block may have are also listed in trigger `blocks_kind_known`: a new kind needs a migration.
- Folding is `blocks.collapsed`: `Store.fold` writes its own op (`fold`) and keeps `rev`, so it never conflicts. Never fold through `Store.change` or bump `rev` for it.
- `block_refs` (who refers to whom) is derived and local, kept by triggers; no foreign key. `referrers` / `refCounts` count only live blocks in sight.
- The time zone is `spaces.time_zone`, changed only by `Store.setTimeZone` (an op first; the trigger `spaces_update_needs_op` refuses any other change). A zone `zoneOk` (Intl) refuses is never stored. Days and times come from `dayKey` / `clockTime` (core/time.ts) with `store.timeZone()`, never the system zone. The page has a copy (renderer/clock.ts); `test/settings.test.ts` keeps them equal: change both or neither.

## The panel (step 19, ADR 0004; written from step 20)

- What the AI makes of the notes, all rebuildable from them, never blocks and never in `ops`: `items`, `item_blocks` (which blocks count toward an item: role `start` / `mention` / `result`, and why), `reviews` (each version of the panel: `seen_lseq`, the opening words; `undo` reviews name what they undo), `changes` (the panel's own log), `surfacings` (an item brought back on a day, and why).
- Every write to `items` or `item_blocks` is described first by a row in `changes` (the row before and after as JSON, a non-empty why) in the one open review, and the write names it (`last_change`). Triggers allow only a write the newest change describes: never reuse a change, never write after its review closed. To undo a review, write its changes' `before`s back, newest first, in an `undo` review: `changes` only grows.
- One open review per space (`reviews_one_open`). A closed review never changes; an open one changes only its opening words and its end. `changes` and `surfacings` are append-only; `reviews` are never deleted.
- No later migration changes these tables (decided 2026-12-08). Old-database fixtures in tests take step 19 off with `WITHOUT_STEP_19` (`core/test/older.ts`); a later migration adds its own there.

## CLI (`wb`: also how agents read, step 18d, ADR 0004)

- `wb` shows marks as Markdown; `wb edit` writes plain text, so it drops marks.
- Agents only read the notes (ADR 0004 decision 1). With `WASTEBOOK_READONLY=1` (the skill sets it) every command that writes, and `tz <zone>`, is refused before the database opens, and `wb help` leaves them out. A new command that writes goes in `WRITES`. AI output goes to the panel (step 20), never into blocks.
- `wb tail` prints inside folded blocks (`outline(..., { insideFolded: true })`): folding is the window's view, not the data. The page's reads never do.
- A block's code is its id's last 6 characters, more where 6 would name two blocks (`cli/src/refs.ts`, every id read on open). Never print a fixed 6: `resolve` refuses an ending two blocks share.
- `wb day` counts days as the page's day headers do (the top-level block's creation, in the notes' zone); `wb show` and `wb search` print the blocks above.
- An item block prints as `{item from <ref of its start>}`, a response as `{done}`, `{later YYYY-MM-DD}`, `{dropped}`, `{not an item}`, `{not done}`; `wb help` says what each means.
- `wb help` is the only description of wb (the skill says only to run it). A new command or column goes there; a test checks every command is named.
- `wb` opens the database as the app does: `backups/` next to it, `NewerDatabaseError` and `MigrationError` printed, exit 2.

## Two processes, one file

- The app and `wb` write the same file at once. `busy_timeout` (first pragma) makes a writer wait for the lock; writes begin `IMMEDIATE`. Each migration takes the lock (`BEGIN IMMEDIATE`) and reads `user_version` again: another process may have done it. `test/busy.test.ts`.
