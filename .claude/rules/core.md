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
- Folding is `blocks.collapsed`: `Store.fold` writes its own op (`fold`) and keeps `rev`, so it never conflicts. Never fold through `Store.change` or bump `rev` for it.
- `block_refs` (who refers to whom) is derived and local, kept by triggers; no foreign key. `referrers` / `refCounts` count only live blocks in sight.
- The time zone is `spaces.time_zone`, changed only by `Store.setTimeZone` (an op first; the trigger `spaces_update_needs_op` refuses any other change). A zone `zoneOk` (Intl) refuses is never stored. Days and times come from `dayKey` / `clockTime` (core/time.ts) with `store.timeZone()`, never the system zone. The page has a copy (renderer/clock.ts); `test/settings.test.ts` keeps them equal: change both or neither.

## CLI (`wb`: also how agents read, step 18d, ADR 0004)

- `wb` shows marks as Markdown; `wb edit` writes plain text, so it drops marks.
- Agents only read the notes (ADR 0004 decision 1). With `WASTEBOOK_READONLY=1` (the skill sets it) every command that writes, and `tz <zone>`, is refused before the database opens, and `wb help` leaves them out. A new command that writes goes in `WRITES`. AI output goes to the panel (step 20), never into blocks.
- `wb tail` prints inside folded blocks (`outline(..., { insideFolded: true })`): folding is the window's view, not the data. The page's reads never do.
- A block's code is its id's last 6 characters, more where 6 would name two blocks (`cli/src/refs.ts`, every id read on open). Never print a fixed 6: `resolve` refuses an ending two blocks share.
- `wb day` counts days as the page's day headers do (the top-level block's creation, in the notes' zone); `wb show` and `wb search` print the blocks above.
- `wb help` is the only description of wb (the skill says only to run it). A new command or column goes there; a test checks every command is named.
- `wb` opens the database as the app does: `backups/` next to it, `NewerDatabaseError` and `MigrationError` printed, exit 2.

## Two processes, one file

- The app and `wb` write the same file at once. `busy_timeout` (first pragma) makes a writer wait for the lock; writes begin `IMMEDIATE`. Each migration takes the lock (`BEGIN IMMEDIATE`) and reads `user_version` again: another process may have done it. `test/busy.test.ts`.
