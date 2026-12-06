# AGENTS.md

## Commands

- `npm install` once after cloning. Dev-only dependencies: `typescript`, `@types/node`, and `electron` (pinned, in `packages/desktop`).
- `npm test` runs every package's tests with `node --test`.
- `npm run -s wb -- <add|edit|move|rm|restore|trash|tail|search|log> ...`: the dev CLI (run with no arguments for usage). Data goes to `.local/dev.db` unless `WASTEBOOK_DB` is set; tests always set it to a temp file.
- `npm run desktop` opens the Electron window on the same database as the CLI. The Electron binary (~260MB) is downloaded on first use, not at install, and checked against the checksums in the package.
- `npm run typecheck` runs `tsc` (no output files). Node runs `.ts` directly but does not check types, so a test can pass with a type error: run both. CI runs both.

## Rules for TypeScript here

- Only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
- Import with the `.ts` extension.

## Desktop (Electron, ADR 0003)

- Only the main process opens the database. The page is sandboxed, context-isolated, has no Node, and reaches the main process only through what `packages/desktop/src/preload.cjs` exposes. Keep that surface narrow and send plain values.
- The page shows block text with `textContent`, never `innerHTML`. The CSP in `renderer/index.html` allows only the app's own scripts and styles.
- Electron runs the main process's `.ts` directly (its Node does type stripping). The preload must stay plain CommonJS: sandboxed preloads cannot load `.ts` or ES modules.
- No top-level `await` in an Electron entry file: Electron fires `ready` only after the entry module has loaded, so `await app.whenReady()` at the top level waits forever. Use `app.whenReady().then(...)`.
- `packages/desktop/test/window.test.ts` opens a real, hidden window. It is skipped on Linux without a display (CI).

## Schema

- Change the schema only by appending to `MIGRATIONS` in `packages/core/src/store.ts`. Never edit an entry that has been merged: databases made by earlier steps upgrade by running the entries they have not seen.

## Op log (enforced by triggers; do not work around them)

- Every change to `blocks` is preceded, in the same transaction, by its row in `ops`, and the block's `last_op_lseq` points at it. Use `Store` methods; raw `INSERT`/`UPDATE` on `blocks` fails.
- `ops` are append-only. `blocks` are never hard-deleted.
- Every change bumps `blocks.rev` by exactly 1 (trigger). Writers pass the rev they read (`baseRev`); a mismatch is a `ConflictError` and nothing is written. Never retry by re-reading the rev and overwriting without showing the user.
- Deleting sets `deleted_at` (op kind `delete`); `restore` clears it. Deleted blocks keep their position and still count when computing order keys. Page reads filter `deleted_at IS NULL`. All changes after creation go through `Store.change`.
- Nesting: a block points at its parent (`parent_id`, NULL = top level). `move` (op kind `move`) sets `parent_id` and `order_key`; children follow because they point at it. A block with a deleted ancestor is out of sight: it cannot be changed, restored or written next to. A parent that is the block itself or inside it is refused in `Store` (`CycleError`) and by the trigger `blocks_no_cycle`.
- Search: `plain_text` is derived from `content` (set by `Store` on every write, never in an op patch). `blocks_fts` (FTS5, `trigram`) reads it by `rid`, kept in step by triggers. `rid` and `id` never change (trigger). Words under 3 characters cannot use trigrams; `search` matches them with `LIKE`. A migration that rebuilds `blocks` must keep `rid` and write out every index and trigger again (see migration 7).
- `lseq` is the cursor for "what changed since". The log is history (time order); page position is `order_key`.

## Order keys

- `order_key` orders siblings (same `parent_id`). Sibling order is `ORDER BY order_key, id`, never by `created_at` or `id` alone. Appends use time-based keys (`appendKey`); only insertions between blocks use `between`. Do not call `between(last, null)` to append: see the comment in `appendKey`.

## Secrets (this repo is public)

- No API key, token, password or private key in any tracked file, test fixture, log, doc or commit message. Code reads keys at runtime from environment variables or the macOS Keychain.
- Before every commit, read `git diff --cached` for anything that looks like a key. GitHub push protection is on as a backstop, not as the check.
- If a key is ever committed, treat it as leaked: revoke it first, then clean up.

## Merging

- Merge a PR by fast-forwarding main to its branch (`git push origin <branch>:main`), so commits keep the noreply email. GitHub's web merge buttons rewrite the committer to the account's primary email.

## Where things are

- `docs/milestones.md`: the build order. Work one step at a time; each step gets `docs/build-log/NN-name.md` with its acceptance card.
- `docs/adr/`: approved design decisions. Read ADR 0001 before adding any table.
