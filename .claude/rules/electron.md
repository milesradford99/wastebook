---
paths:
  - "packages/desktop/src/*.ts"
  - "packages/desktop/src/preload.cjs"
  - "packages/desktop/*.ts"
  - "packages/desktop/package.json"
  - "packages/desktop/src/renderer/index.html"
---

# Main process, preload, packaging (ADR 0003)

## Boundaries

- Only the main process opens the database. The page is sandboxed, context-isolated and has no Node; it reaches the main process only through `preload.cjs`. Keep that surface narrow, send plain values, and check what the page sends (`parseIds`, `parseId`, queries ≤ 200 characters). The window test asserts the list of calls.
- `preload.cjs` stays plain CommonJS: sandboxed preloads cannot load `.ts` or ES modules.
- No top-level `await` in an Electron entry file (`ready` fires only after it loads): use `app.whenReady().then(...)`.
- The page is loaded by `load` in app.ts, its language in its address (`?lang=`); loaded again when the language changes and after an erase (nothing it holds, its undo least of all, may bring the words back). What the new page is to do once it listens is `ui:pending`.
- `deleted:list` only reads; `deleted:restore` takes an id; `deleted:erase` an id or null (everything deleted) and asks first in the system's box (`confirmErase` in the tests), saying how many copies in `backups/` it does not reach. `notes:export` picks the folder itself: the page never names a path.
- The built page loads from `file://`: its paths stay relative (`base: './'`). The CSP in `index.html` allows only the app's scripts and styles, and images only from `wb-file:`. Never add `file:`, `'unsafe-inline'` or `'unsafe-eval'`.
- The window never navigates (`will-navigate` refused; in dev, only a reload of the dev URL). Links open only through `openLink` (page.ts), which checks `linkOk` again; `shell.openExternal` is called nowhere else.
- `page:saveNow`, `page:settle`, `page:fold`, `page:around`, `panel:answer` and `panel:withdraw` (step 23) are synchronous IPC (`sendSync`) on purpose; `page:save` is `invoke` (the routine autosave) and records its result for `page:settle`. Their handlers must always set `returnValue`, or the page hangs. `panel:answer` takes only `{ item, answer, day?, words? }` (words ≤ `WORDS_MAX`), `panel:withdraw` only `{ item, response }` (`answerItem` / `withdrawItem` check them before core sees them). `panel:act` (steps 24 and 25) is synchronous too and takes only `{ act: 'comment', item, words }`, `{ act: 'add' | 'not_part', item, block }` or `{ act: 'new', block }` (`actOn`, panel.ts). `page:items`, `page:stories`, `page:followUps` and `page:item` (step 25b: one item's card, `itemCard`) only read. `panel:habit` (step 40b) is synchronous too and takes only `{ id, type }`, `type` a habit's settings or null (`setHabit`, src/habits.ts: only a habit in sight, only a habit's keys; core checks the numbers). Step 41: `page:habitBar` only reads (`habitBar`: one habit in sight, its last `BAR_DAYS` days); `habit:done` is synchronous and takes only `{ habit, amount?, words? }` (`doneHabit`: a whole number, words ≤ `WORDS_MAX`; core checks the range and that it is a habit in sight). The page never says who started it: main writes `by: 'self'`, or, when the page names a nudge (step 42), `by: 'reminder'` and answers that nudge in the same transaction, only if it is still waiting and for that habit (`openNudge`). Step 42: `habit:answer` (invoke) takes only `{ nudge, what: 'later' | 'skipped' }` (`answerBar`) and writes only the nudges table; `habit:nudge` is sent to the page when a reminder comes up; `habit:pending` (invoke, reads only) is how a page, as it starts listening (`onNudge`), gets the one already up: a page loaded again would miss a message sent before it listens (found at step 42).
- Reminders (step 42, src/nudges.ts) run in main: `startNudges` plans one at a time, the next counted from the answer; the window comes up with `showInactive()` (and `app.show()` for ⌘H), never `focus()`, `show()` or `app.focus`: the keyboard stays in the app the user is in. `acceptFirstMouse` is on so the first press on an inactive window's bar presses it. Locked (powerMonitor) or idle as long as `pmset`'s display sleep (off macOS, `IDLE_AWAY`): nothing, and nothing made up. `openWindow`'s `nudges` option: the window tests pass `false` (none) unless a test is about reminders, which gives short times, `away: () => false` and a `raise` that only counts (the window stays hidden). `WASTEBOOK_NUDGE_EVERY` / `_LATER` / `_HOURS` are read only when not packaged.

## Dev server

- The window loads `WASTEBOOK_DEV_URL` only if `parseDevUrl` accepts it: `http://localhost:<port>/` or `http://127.0.0.1:<port>/`, root only. Never widen it. The server listens on `localhost` only.
- The dev server adds only `connect-src 'self'` to the CSP (the `apply: 'serve'` plugin in `vite.config.ts`), so dev shows what the CSP refuses; that is why Vite's error overlay is off. A reload saves first, like a close.

## Data and packaging

- Where data lives is fixed, on each system for good: packaged, core's `dataFolder` (macOS `~/Library/Application Support/Wastebook`, Windows `%APPDATA%\Wastebook`, Linux `$XDG_DATA_HOME` or `~/.local/share/Wastebook`; home.test.ts pins them), which wb and the guard under test ask too; from the repo, `.local/dev.db`; `WASTEBOOK_DB` overrides both. Chromium's files go to `cacheFolder` (`userData`; macOS `~/Library/Caches/Wastebook`), never next to the data. `files/` and `backups/` sit next to the database and never move.
- `npm run package` bundles the main process into one ES module (core inside; `electron` and `node:*` outside) and puts it in Electron's release for the system (step 52: mac-arm64, mac-x64, win-x64, linux-x64, each made on its own system). `package.yml` opens each with `scripts/try-package.ts` and keeps the files a release holds. The packaged app runs no TypeScript: anything the main process imports must bundle (no `.ts` read at run time, no native module).
- The packaged app holds a single-instance lock (only when packaged: tests start many Electrons). A newer database shows the refusal in a dialog.
- The app's version is `packages/desktop/package.json`'s `version`.
- `wb` is bundled too (step 18d): `Contents/Resources/app/wb.mjs`, with `__WB_PACKAGED__` defined so that, unset, `WASTEBOOK_DB` defaults to the packaged data path. It runs as Node in the app's own executable (`ELECTRON_RUN_AS_NODE`): do not turn off Electron's RunAsNode fuse.

## The skill for agents (step 18d, src/skill.ts)

- 安装 in the settings writes `skill/` next to the database (`SKILL.md`, and a `wb` shell script naming this executable, wb and the database, paths single-quoted, with `WASTEBOOK_READONLY=1`: agents only read; on Windows a `wb.cmd` as well, and the link is a junction) and points the chosen agent's `wastebook` link (`skillFolders`: `~/.claude/skills`, `~/.codex/skills`, `~/.gemini/config/skills`, `~/.workbuddy/skills`) at it, replacing a link that is there. A real folder or file there is someone else's: never replace or delete it.
- `SKILL.md` says only to run `wb help`; what wb does is written once, in wb.
- The agents are `AGENTS` (rows.ts), each installed on its own (step 18e): never a folder several agents read (`~/.agents/skills`), since the user chooses which agents read the notes. Agents on the same database share its one `skill/`.
- Tests never touch the real `~/.claude` or another agent's folder: `openWindow`'s `skills` option; `smoke-main.ts` puts it next to the test's database.

## Settings and images

- Settings split by what they are: the time zone is data (`Store.setTimeZone`); the language, appearance, theme, pinned and the panel's (`panel`, `panelShare`, `panelFolded`) are this computer's (`settings.json` next to the database, src/settings.ts; a key missing or not understood falls back to its default alone). `settings:set` routes each key to its place. On first open the zone is set to the system's, once.
- Image files are `files/<sha256>.<ext>`, written once (tmp then rename) by `putImage`, never changed, and deleted only by an erase (deleted.ts: the names core's `erase` returns, that no block with its words left shows). Bytes are checked here: `sniff` by content (never name or MIME), at most `MAX_IMAGE_BYTES`; HEIC goes through `/usr/bin/sips` (macOS) and is kept as JPEG.
- The page reads pictures only as `wb-file://img/<name>`: `protocol.handle` answers only host `img` and a name `imageFile` accepts. Never widen it.

## Every system (step 52)

- The app runs on macOS, Windows and Linux: CI's `window` job is Linux, `windows` is Windows. What only one system has (`sips`, `pmset`, `app.show`, the hidden title bar) sits behind `process.platform` with something said or done for the others.
- Key hints are written with ⌘ ⇧ ⌥ ↩ in words.ts; `keysFor` spells them for the system. In a test, a file's path is `fileURLToPath(new URL(…))`, never `.pathname`.
