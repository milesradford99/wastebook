# AGENTS.md

Wastebook: one endless page to write everything on. `packages/core` (SQLite store, Node's built-in `node:sqlite`), `packages/cli` (`wb`), `packages/desktop` (Electron; the page is Tiptap in `src/renderer/`).

## Commands

- `npm install` once. The Electron binary downloads on first use.
- `npm run check` before each commit: it looks at what changed and runs what that needs (documents: their links; code: the typecheck and the ordinary tests, about 40 s). Once it has passed, do not run it again until something changes.
- While working, run only the tests the change touches: `node --test packages/desktop/test/save.test.ts`.
- A change to the page or the main process goes through a pull request, merged once its CI passes: CI runs the window tests, which open a real window and take minutes, and its run counts. To see one yourself: `node --test --test-name-pattern="<its name>" packages/desktop/test/window.test.ts`.
- `npm test` is the ordinary tests, `npm run typecheck` is `tsc` (Node runs `.ts` without checking types), `npm run test:window` is every window test. The random-editing tests run 50 rounds; `WASTEBOOK_RANDOM=full` runs all 200 (CI on main, and before `npm run package`).
- `npm run dev`: the app with the page hot-reloading (main-process changes need a restart). `npm run desktop`: the same on the built page. `npm run package`: `packages/desktop/dist/Wastebook.app`.
- `npm run -s wb -- <command>`: the dev CLI; `wb help` describes it (it is also what agents read, step 18d).
- Data: `.local/dev.db` from the repo; `WASTEBOOK_DB` overrides; tests always use a temp file.

## TypeScript

- Only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties. Import with the `.ts` extension.

## Never

- Never open, write or delete `~/Library/Application Support/Wastebook/` from tests, scripts or the dev app: the user keeps real data there (from 0.18.0). Every version must open what the last one wrote; the data never moves. `docs/milestones.md` lists what every later step must keep.
- Never change the schema except by appending to `MIGRATIONS` (`packages/core/src/store.ts`). Try a new migration on a database made by the last packaged version.
- Never write `blocks` except through `Store`: triggers refuse it. Never retry a `ConflictError` by re-reading the rev and overwriting.
- Never let the page (`packages/desktop/src/renderer/`) import `@wastebook/core`, not even for types, or set `innerHTML` from data. Keep the preload surface narrow.
- Never commit a key, token or password, in code, fixtures, logs, docs or commit messages: the repo is public. Code reads keys at runtime (environment variables, the macOS Keychain). Read `git diff --cached` for one before each commit; a git hook stops a commit that looks like it has one (`scripts/secrets.ts`; never go round it with `--no-verify`). Both the hook and push protection are only backstops. A key that was committed is leaked: revoke it first, then clean up.

If a check or rule can't be met honestly, stop and report what fails, with the numbers. Never loosen a test, a tolerance, a pinned hash or a trigger to get past it. A stop report is a finished run.

## Words on screen

Every string the user can see is in `packages/desktop/src/words.ts`, in Chinese and English, and says what a thing is or what happened, in as few words as that takes. No welcome, praise or reassurance; no words about the interface or how to use it (an empty box stays empty, except the panel's answer field, which shows 理由: asked for at step 23, and the habit form's 每次做多少, followed by 不记 while empty: asked for at step 40; a tooltip is the action and its key). Reasons go in code comments, never on screen. Read every new or changed visible string against this before each commit.

## Working here

- Build in the order of `docs/milestones.md`, one step at a time; each step gets `docs/build-log/NN-name.md` with its acceptance card.
- A build log's decisions are always one table with exactly these columns, never grouped lists: `| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |`, costliest first (`docs/milestones.md`, rule 5).
- `docs/adr/` holds approved decisions. Read ADR 0001 before adding a table, and ADR 0004 before anything about items, the panel, or how agents read and write notes.
- Rules for one area are in `.claude/rules/` and load when you open a file they cover. Agents that do not load them: read the one for the area before changing it.
  - `core.md`: the store, op log, schema, order keys, content and kinds as stored.
  - `electron.md`: main process, preload, CSP, dev server, packaging, where data lives.
  - `page.md`: the editor document and the rules every page change keeps.
  - `save-load.md`: saving, loading, the sliding window, the path bar, folding.
  - `editing.md`: indent and move, dragging, line breaks, paste, kinds, marks, format bar, / menu.
  - `refs-search.md`: links, references, the search box, the day rail.
  - `look.md`: themes, settings, images, the top bar.
  - `panel.md`: the panel in the window and its answers.
  - `plan.md`: a day's plan in the window: the timeline, 写一句 on it, the reminders it quiets.
  - `window-tests.md`: the smoke script that drives the real window.
- Merge a PR by fast-forwarding main (`git push origin <branch>:main`), never GitHub's merge button: it rewrites the committer email.
