# AGENTS.md

## Commands

- `npm install` once after cloning. Dev-only dependencies: `typescript`, `@types/node`, and, in `packages/desktop` (all pinned), `electron` and `vite`. The page's runtime dependencies are `@tiptap/core` and `@tiptap/pm` (pinned).
- `npm test` runs every package's tests with `node --test`.
- `npm run -s wb -- <add|edit|move|rm|restore|fold|unfold|kind|trash|tail|search|log|tz> ...`: the dev CLI (run with no arguments for usage). Data goes to `.local/dev.db` unless `WASTEBOOK_DB` is set; tests always set it to a temp file.
- `npm run desktop` builds the page (`npm run build:renderer`: Vite, `packages/desktop/vite.config.ts`, from `src/renderer/index.html` into the gitignored `packages/desktop/build/`; the window loads `build/index.html`) and opens the Electron window on the same database as the CLI. The Electron binary (~260MB) is downloaded on first use, not at install, and checked against the checksums in the package.
- `npm run dev` is `npm run desktop` with the page served by Vite's dev server (`packages/desktop/dev.ts`): a change under `src/renderer/` reloads the window (CSS is swapped in place). Main-process changes still need a restart.
- `npm run typecheck` runs `tsc` twice (no output files): the Node config, and `packages/desktop/src/renderer/tsconfig.json` for the page (DOM types, no Node types). Node runs `.ts` directly but does not check types, so a test can pass with a type error: run both. CI runs both.

## Rules for TypeScript here

- Only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
- Import with the `.ts` extension.

## Desktop (Electron, ADR 0003)

- Only the main process opens the database. The page is sandboxed, context-isolated, has no Node, and reaches the main process only through what `packages/desktop/src/preload.cjs` exposes. Keep that surface narrow and send plain values.
- The page shows block text with `textContent`, never `innerHTML`. The CSP in `renderer/index.html` allows only the app's own scripts and styles, and images only from `wb-file:` (step 18c).
- Electron runs the main process's `.ts` directly (its Node does type stripping). The preload must stay plain CommonJS: sandboxed preloads cannot load `.ts` or ES modules.
- No top-level `await` in an Electron entry file: Electron fires `ready` only after the entry module has loaded, so `await app.whenReady()` at the top level waits forever. Use `app.whenReady().then(...)`.
- The page is TypeScript in `packages/desktop/src/renderer/`, built by Vite. Paths in the built page must stay relative (`base: './'`): it is loaded from `file://`. It must not import `@wastebook/core` or anything that does, not even for types: shapes shared with the main process live in `packages/desktop/src/rows.ts`, which imports nothing.
- Tiptap's `injectCSS` stays off (the CSP blocks inline styles); ProseMirror's own CSS is in `page.css`.

## Dev server (step 15a)

- The window loads `WASTEBOOK_DEV_URL` instead of `build/` only after `parseDevUrl` (src/dev-url.ts) accepts it: `http://localhost:<port>/` or `http://127.0.0.1:<port>/`, root only. The page reaches the database through preload, so never widen this to other hosts or paths.
- The built page's CSP is exactly what `index.html` says. The dev server adds only `connect-src 'self'` (its reload WebSocket), in the `apply: 'serve'` plugin in `vite.config.ts`. Do not add `'unsafe-inline'` or `'unsafe-eval'` for dev convenience: then dev stops showing what the CSP refuses. That is why Vite's error overlay is off (it styles itself inline).
- `will-navigate` is refused except, in dev, a navigation to the dev URL itself (that is what a reload is). Nothing else, not even another page on the dev server.
- The server listens on `localhost` only.
- A reload saves first, like a close (`beforeunload` in autosave.ts).

## Saving (step 12)

- The page keeps what it knows is in the database (`renderer/save-plan.ts`: parent, text, rev of each loaded block, and child order) and compares the editor with it. `planSave` lists the changes in page order (restores first, outermost first; deletes last). `applySave` in the main process (`src/save.ts`) checks the batch with `parseBatch` and applies it in one `Store.transaction`; `afterSave` updates what the page knows from what was actually done. After a save, planning again must find nothing: `test/save.test.ts` checks this, with a random test.
- `save` is a synchronous IPC call (`sendSync`) on purpose: the page never edits while a save is in flight, and the save on window close finishes before the window goes. The main-process handler must always set `returnValue`, or the page hangs.
- A block refused for a stale rev (changed elsewhere) is not overwritten: it is marked `未存` and retried on the next save. Never "fix" this by re-reading the rev and writing again.
- New ids and times from a save are written into the editor with `addToHistory: false` and a meta that stops them from scheduling another save. No save while an input method is composing (`view.composing`), except on close.
- A new block with no text and nothing under it is not saved.

## Loading (step 13)

- The window holds a stretch at the bottom of the page and reads further up in chunks of `CHUNK_ROWS` (100) rows, by rows, not by top-level blocks: `Store.rowsBefore(id, limit)` walks up one row at a time (the row above a block is the deepest last block under its previous sibling, else its parent). Each step is one lookup in `blocks_live_siblings`; compare positions as `(order_key, id) < (?, ?)`, never with `OR` (the index then finds only the parent). A test checks the query plan.
- Blocks the first loaded row sits in, whose own line is not loaded, are `stub` nodes: no line, only the loaded blocks under them. They are only ever first in the document or first in another stub. `keepEdges` (renderer/load.ts) rejects any edit that removes one: saving would delete the unloaded rows inside it. Do not weaken it.
- `insertChunk` puts a chunk in place without touching what the page holds (inserts before it; a stub that gets its line becomes a block by `ReplaceAroundStep`), so the caret, undo history and marks map through. Loading is not in undo history. The page saves before each load and reads up from `anchorOf`: the first saved, non-stub row.
- `withChunk` adds a loaded chunk to what the page knows is saved; for a stub it opens, the chunk's text and rev replace what was known.
- A stub keeps its own line's text in its `text` attribute (from the chunk's `context`), never shown in place. `renderer/path.ts` shows it, and the lines of any blocks whose line has scrolled away, in a fixed bar at the top: the blocks the row just below the bar sits in (`pathAt` in doc.ts), outermost first. The bar is `position: fixed` so it never shifts the page. Its crumbs have class `crumb`, never `stub` (that selector means stub nodes). The window test sweeps the page down and up checking that the path holds every block the row below it sits in.

## Sliding window (step 14)

- `startWindow` (renderer/load.ts) keeps the editor centred on the viewport: it loads a chunk when an edge of what is loaded is under `LOAD_SCREENS` (1) away, and trims a side holding more than `TRIM_SCREENS` (4) screens down to `KEEP_SCREENS` (2). Reading down is `Store.rowsAfter(id, limit)` (first child, else the next sibling of the nearest block on the path; same index, `(order_key, id) > (?, ?)`), sent as `PageBelow` through `page:after`.
- Unloading above (`unloadAbove`) turns the blocks the first kept row sits in into stubs (one `ReplaceAroundStep` each, outermost first); unloading below (`unloadBelow`) deletes after the last kept row. Both are loading transactions: not in undo history, no save scheduled. Undo items whose rows left the page are dropped by mapping; that is the accepted limit (ADR 0002).
- Unloading is not deleting. Trim only when the page is clean (`autosave.clean()`: after a flush, `planSave` finds nothing), and `forget` the blocks that left, or the next save takes them for deletions. A block marked 未存 therefore pins the window (it grows instead). Do not unload with unsaved changes.
- While rows below are not loaded (`BOTTOM_OPEN` meta, plugin state in `keepEdges`), the bottom edge (`tailChain`: the last row and the blocks it sits in) must stay the same, each block once. Otherwise a block placed after the last row would be saved after the unloaded rows. `insertBelow` appends at the ends of the blocks along that edge.
- When the caret's row leaves the page, the editor lets go of it (blur and clear the DOM selection), so typing cannot land elsewhere.
- `body[data-top]` / `body[data-bottom]` say whether the window holds the top / bottom of the page (the smoke script's `edge` action waits on them).
- ⌘A is `selectMore` (renderer/select.ts): the line's text, then its block, then the block around it, up to the top level. Never the browser's select all.

## Indent and move (step 15b)

- Tab / Shift+Tab / ⌥⇧↑ / ⌥⇧↓ are `indent`, `outdent`, `moveUp`, `moveDown` in `renderer/outline.ts`, on the sibling blocks the selection covers (`selectedBlocks`). Shift+Tab takes the blocks after it under the same parent along as its children, so nothing moves on screen.
- Indent and outdent move a closing token with one `ReplaceAroundStep` (`takeIn` / `letGo`); a move past a sibling deletes and re-inserts that sibling, never the selected blocks. Do not rebuild the selected blocks (delete + insert, `replaceWith`): the caret, undo history and 未存 marks would stop following them.
- Do not use ProseMirror's `lift`: stubs are `isolating`, so it refuses to lift out of one. `letGo` works there, and the schema refuses to leave a stub empty.
- The commands always return true, so Tab never leaves the editor. `keepEdges` still refuses changes at the bottom edge while rows below are not loaded.
- Saving needs nothing new: `planSave` already moves any block whose parent or order changed. `test/outline.test.ts` checks each command against what it means for the rows; the save tests' random edits do the same row changes against the database.

## Folding (step 15c)

- Whether a block is folded is `blocks.collapsed`, stored on the block. It is how the block is shown, not what it says: `Store.fold` writes its own op (kind `fold`, patch `{ collapsed }`) and keeps `rev`, so a fold never conflicts with an edit or move made from the rev before it. Never fold through `Store.change` or bump `rev` for it.
- The trigger `blocks_rev_steps` (migration 8) allows a change that keeps `rev` only if `collapsed` changed and every other column it names is unchanged. A column added to `blocks` later must be added to that list (in a new migration), or a "fold" could change it without a rev.
- Page reads never go inside a folded block: `rowsBefore` (`deepestLast`), `rowsAfter` (`below`) and `outline` each check `collapsed`. A new way of reading the page must too, or a folded block with thousands of rows costs thousands of rows.
- On the page a folded block holds only its line (`collapsed` attribute, `data-folded`). `keepFolded` (renderer/fold.ts) refuses any edit that leaves a folded block holding a block: it would be saved after the rows the page never loaded, then hidden. Do not weaken it; to put something inside, unfold the block first (as Tab and Shift+Tab do).
- A stub that opens (insertChunk) is never folded, even if it was folded elsewhere since its rows were loaded: it holds them.
- `PageRow.collapsed` is present only when true.

## Folding from the page (step 15d)

- The fold triangles (left of the bullet, drawn by page.css from `data-state`; ▾ / ▸ characters until step 16a) are decorations (`FoldToggles`, renderer/fold.ts), never document content. A click on the bullet never folds: the bullet is for dragging. ⌘↑ / ⌘↓ fold / unfold the selected blocks. Tab under a folded block, and Shift+Tab on one with blocks after it, unfold it first with `fitOnly`.
- `startWindow`'s `fold` (load.ts) writes the database first (`page:fold`, a synchronous IPC like save: `foldRequest` in page.ts), then changes the page with `foldTr` / `unfoldTr`, as a loading transaction (not in undo history, no save scheduled).
- Folding takes rows off the page, like unloading: only when the page is clean, and the page must `forget` them, or the next save deletes them. Unfolding must tell autosave what came in (`tookBelow`), or the next save adds them again. Never skip either.
- Unfolding puts what the block holds under it in place if it comes in one chunk (`subtreeOf(...).fits`). If not, the rows after the block leave the page and the bottom edge becomes open (`edges.atBottom = false`), so the window reads the rest as you scroll; that also needs a clean page.
- `fit: true` makes `foldRequest` undo the unfold (no op written) if it does not fit. Use it whenever not fitting means doing nothing.

## Dragging (step 15e)

- A block is dragged by its bullet (renderer/drag.ts; by its time until step 16a): a press in the column left of its line. The press is taken in the `Dragging` plugin's `handleDOMEvents.mousedown`, which runs before the editor's own mouse handling. Never move it to a listener on the editor's element: that runs after, and a press that ends without a drop (a click, Escape) would select the whole block, so the next key replaces it.
- Never use the browser's drag and drop for blocks: it goes through HTML, which carries no block ids, so the block would be saved as deleted plus a new one. `moveBlock` moves the node itself; a save then sends one `move`.
- `dropAt` refuses a drop into the block itself or under it, and one that leaves it in place. `keepEdges` and `keepFolded` still refuse what they refuse.
- The block being dragged is found through a node decoration, which maps through loading. While `dragging.on`, the window loads but never trims (load.ts): the block may be screens away.

## Line breaks and paste (step 16a)

- A line break inside a block is a `'\n'` in its text: in the saved content, `plain_text` and the editor alike. Never add a hard-break node or a break run: search, the CLI and the AI read the text as it is.
- The `line` node is `whitespace: 'pre'`. Without it the editor turns a typed-back `'\n'` into a space. Shift+Enter is always handled by the editor (the browser's own inserts a `<br>`).
- ⌘⇧V is the app menu's `pasteAndMatchStyle` (app.ts). ProseMirror marks a paste made with Shift held as `plain`, and `clipboardTextParser` (renderer/paste.ts) then puts the whole text into the current line.
- In Electron, clipboard shortcuts are carried out by the app menu. Scripted keys (`sendInputEvent`) never reach it, and on macOS `MenuItem.click()` does nothing for these roles: the smoke script finds the menu item for the shortcut and runs its role (`wc.copy()`, `wc.paste()`, `wc.pasteAndMatchStyle()`). Do not replace that with calling `wc.paste()` directly: then a wrong accelerator in the menu would pass.
- How a block looks (page.css, step 16a, after Logseq): a bullet (`.block::before`) in a left column `--pad` wide, the line, then the blocks under it with a guide line down from the bullet; a nested block moves left by half a column so every level is 1.5em further in (drag.ts and the path bar count on that). The creation time is `.block::after`, at the right and faint; `未存` takes its place. The caret's line gets the decoration class `editing` (a background drawn by `.line.editing::before`, behind the bullet and time too). Do not change the line's own box for that: drag.ts, path.ts and the smoke script place the pointer from line rects.
- Tiptap has built-in extensions (`paste`, `keymap`, `commands`, ...). Name ours so they do not clash: a duplicate name is only a console warning, and which one wins is not defined. The window tests fail on page warnings in the 16a test; keep that check.

## Pasting several lines (step 16b)

- ⌘V of text goes through `renderer/paste.ts`: `outlineOf` reads lines and levels (a tab or any deeper indentation is one level, never more than one below the line above; a list's markers come off), `outlineSlice` makes a slice of blocks open at both ends, and ProseMirror's own `replaceSelection` puts it in place. That one step keeps everything after the caret where it was on screen and never rebuilds a block already on the page. Do not place pasted blocks by deleting and re-inserting the caret's block or its children: their caret, undo history and 未存 marks would stop following them.
- Pasted blocks have no `blockId` (the schema never reads one from a slice or HTML): they are saved as new blocks.
- A pasted line starting with a block marker (`markerAt`, kinds.ts: the same markers typing takes) is that kind of block, marker out of its text (step 16c). The first line's marker is the caret's block's only at the start of its line; elsewhere `pasteTr` starts a block of its own at the caret. Tests paste through `pasteTr`, the function ⌘V runs.
- HTML from another app is ignored for its `text/plain` (`handlePaste`): blocks have no formatting yet. HTML this editor copied (it carries `data-pm-slice`) is pasted as the blocks it holds. Telling the two apart needs `readAsText`, cleared on every `paste` DOM event: a text drop runs `clipboardTextParser` without reaching `handlePaste`.
- A paste that would put blocks inside a folded block unfolds it first with `fit`, as Tab does; if it does not fit, nothing happens (`keepFolded` refuses it anyway).
- Electron's `clipboard` API is async here (`await clipboard.writeText`, `clipboard.write([new ClipboardItem({...})])`); the smoke script awaits it before the key that pastes.

## Block kinds (step 16c)

- What kind a block is lives in `blocks.kind` (`text` | `heading` | `todo` | `quote`) and `blocks.props` (JSON: `{ level }` for a heading, `{ done }` for a to-do, `{}` otherwise), migration 9. Never in the text: no `# ` or `[ ] ` in `content` or `plain_text`. `checkKind` (core/kind.ts) is the one check, and gives the one stored form.
- Changing the kind or props is an edit (decided when step 16c began): `Store.update(id, baseRev, { content?, kind?, props? })` writes one `update` op and bumps `rev`; ticking a to-do on one device and editing it on another from the same rev is a `ConflictError`. Do not give it its own rev-less op like `fold`. The `blocks_rev_steps` trigger names both columns.
- On the wire and on the page the type is one value, `BlockType` (rows.ts; absent / null = plain text): `PageRow.type`, the `blockType` attribute of a `block` node, `EditorRow.type`. `typeOf` / `kindOf` (page.ts) convert to and from core's kind and props; `parseType` (doc.ts) is the one check on the page's side and in `parseBatch`. An `edit` op carries `text`, `type` (null: back to text) or both, so text and type typed before one save are one op.
- Typing a marker at the start of a line (`# `, `## `, `### `, `[] `, `[ ] `, `[x] `, `> `, and the Chinese input method's `【】 `, `》 `) is a Tiptap input rule (renderer/kinds.ts): the marker leaves the text and the block's type is set with one attribute step. Only when the text before the caret is exactly the marker: one after a `'\n'` in the block is text.
- The to-do box is a decoration (`.check`), like the fold toggles: never document content. Ticking it is an ordinary edit (undo history, autosave). `blockType` has `keepOnSplit: false`; the Enter handler makes a block from a to-do an open to-do, and Enter on an empty typed line, or Backspace at its start, makes it plain text.
- `--lh` (page.css) is the height of a block's first line: the bullet, the time, the fold toggle and the to-do box sit in its middle. A heading changes only its own line's size, never the blocks under it.
- The smoke script sends `meta: true` as Ctrl off macOS (the editor's Mod- and the menu's CmdOrCtrl are Ctrl there), so the window tests can run on Linux under `xvfb-run` (as root, with `ELECTRON_DISABLE_SANDBOX=1`).

## Inline formatting (step 16d)

- Content runs carry marks: `{ t, m? }`, `m` from `MARKS` (`b`, `i`, `s`, `code`; core/content.ts), left out when empty. `normalize` is the one check and the one stored form (no empty runs, neighbours with the same marks joined, marks in `MARKS` order); `Store.add` and `Store.update` store only that. Never put `**` or a backtick in the text: `plain_text`, search and the AI read the words.
- On the wire a row has `text` always and `runs` only when some run has a mark (`PageRow.runs`, `EditorRow.runs`, `SaveOp` add / edit). An edit's content goes whole: `text`, with `runs` if marked; no `runs` means no marks. `parseRuns` (doc.ts) checks the runs join to the text and puts them in their one form, for the page and for `parseBatch`. `canonRuns` is the one form on the page side; `sameRuns` compares.
- The editor's mark names (`bold`, `italic`, `strike`, `code`) map to the stored ones through `MARK_NAMES` (doc.ts) only. The marks are ours (renderer/marks.ts), not Tiptap's packages: the typed patterns must work right after a Chinese character, which Tiptap's own (a space before the opening marker) do not. `code` excludes the other marks and runs no input rules.
- The CLI shows marks as Markdown (`markdown` in main.ts); `wb edit` writes plain text, so it drops marks.

## Format bar (step 16e)

- Selected words get a floating bar (`renderer/format-bar.ts`, `.format-bar` in index.html) whose buttons run the same `toggleMark` as the keys. Never give it its own way of adding marks. `barFor` (pure, tested in Node) decides whether it shows and what its buttons say: only for a `TextSelection` holding words; not for a caret or a whole block.
- The bar's `mousedown` is prevented, so pressing it never takes the focus or the selection from the editor. Keep that: the window test presses two buttons in a row on one selection.
- It is placed right away on each transaction, scroll and resize, not on the next animation frame: a hidden window on Linux runs no frames, so a rAF-placed bar never shows in the window tests. After the mouse is let go it waits `setTimeout 0`, for ProseMirror's own mouseup to set the selection.
- Hidden while the mouse is still selecting, while composing, while dragging, after Escape (until the selection changes), and when the editor has no focus. Placed with CSSOM (`el.style.left`), which the CSP allows.

## Links and references (step 17)

- A link is a run's `h` (its address); a reference to another block is a run `{ t, r }`: `r` the block's id, `t` a copy of what the reference shows of it (below). Never `[..](..)` or `((..))` in the text. `normalize` (core/content.ts) refuses any address `linkOk` refuses (only http, https, mailto) and any `r` that is not a block id; a reference has no marks or link, is never joined to a neighbour, and is kept even with no words. `plain_text` holds `t` of both (search finds a block by the words of what it refers to); never the address or the id.
- `linkOk` has two copies, core's and `renderer/links.ts` (the page must not import core); `test/refs.test.ts` keeps them in step. The main process opens a link only through `openLink` (page.ts), which checks it again; `shell.openExternal` is never called anywhere else, and the window itself never navigates (app.ts).
- `block_refs` (migration 10) lists who refers to whom: derived (ADR 0001), local, rebuilt from content, kept by the triggers `block_refs_insert` / `block_refs_update`. No foreign key: the block referred to may not be here yet. A migration that rebuilds `blocks` must write those triggers out again. `Store.referrers` and `Store.refCounts` count only live blocks in sight.
- On the page a reference is the inline atom node `blockRef` (refs.ts; attrs `refId`, `text`), `marks: ''`, with `leafText` = its words, so a line's `textContent` is its text. What it shows is a node view (`RefView`): the block's words now, from the editor if that block is on the page, else from `page:targets`; never document content, so it never schedules a save. The `line` node's content is `inline*`.
- What a reference shows of a block (and copies into `t`) is `shownWords` (page.ts): its words, where a reference inside it gives only its own block's own words (`ownWords`), never deeper. Never `plainText` of the block: that holds its own copies, and two blocks that refer to each other would copy each other one level deeper on every refresh, for ever. `shownOnPage` (refs.ts) is the same rule on the page; `refTargets` returns `text` (shown) and `own`.
- The copy is kept up to date by reading (decided at step 17's review): after the page opens, each save and each load, `startRefs` asks `page:targets` in the background and `refreshCopies` rewrites every copy that differs from the block's saved words. An ordinary edit of the block holding the reference (autosave saves it; rev + 1), never in undo history, never while composing. A gone block keeps its copy. Do not move this to "rewrite every referrer when a block changes" (one edit would write many blocks, and from step 19 an AI edit would change the user's blocks: ADR 0001 hard rule 1), and do not make the agent rewrite copies in blocks it may not change.
- The link mark is ours (marks.ts: `Link`, name `link`, `inclusive: false`), not `@tiptap/extension-link`. A plain click edits; ⌘-click opens (`linkOpener`, main.ts). Autolinking happens on a space or Chinese punctuation, never on Enter: the input rules run on Enter with '\n', and a rule that matched would type it into the block.
- A jump (`startWindow`'s `jump`, load.ts) replaces the page with `page:around` (synchronous, like fold; it unfolds folded blocks the target sits in) through `jumpTr`: a loading transaction, stubs on top, `BOTTOM_OPEN` unless it reaches the bottom. Like unloading, only on a clean page, then `autosave.reset`. A 未存 block stops a jump; do not weaken that.
- The preload surface grew by six calls (`openLink`, `targets`, `search`, `referrers`, `counts`, `around`); each checks what the page sends (`parseIds`, `parseId`, a query of at most 200 characters). The window test asserts the list.

## Search box and the lost caret (step 18)

- ⌘K (Ctrl+K off macOS: `opensSearch`) opens the search box (renderer/search.ts) from anywhere, by a `keydown` listener in the capture phase, before the editor sees the key. Choosing a block calls the jump of step 17 (`refs.jump`); never a second way of getting there. Its class is `search-box`: `.search` is already the (( box (`picker search`).
- `searchBlocks` (page.ts) is the one search for the (( box and the search box: blocks whose own words (`ownWords`) hold every word first, then those found only through a reference's copy; newest first within each, among the newest `SEARCH_POOL` matches; `limit` 1 to `SEARCH_MAX`. No pinyin (decided at step 18).
- A found block (`Found`) carries `path`: the blocks it sits in, outermost first, each by its own words cut to `PATH_CHARS`. `foundItem` (refs.ts) draws an item for both boxes, as text.
- When the caret's row leaves the page, `steady` (load.ts) remembers where it was (`lost`: block id and offset), only if the editor had the focus: once it let go, its selection was mapped to wherever the row went, which means nothing. A key that types (a character, or `Process` for an input method) while nothing has the focus jumps back there with `jump(id, offset)` and lands there; Enter, Backspace and Delete jump back and do nothing else. The editor taking the focus forgets it. The smoke script's `press` sends real key events for this (`type` only inserts text).

## The packaged app and the data you keep (step 18b)

- `npm run package` (packages/desktop/package.ts) makes `packages/desktop/dist/Wastebook.app` from what the repo has: Vite builds the page and bundles the main process into one ES module (`src/main.js`, `@wastebook/core` inside, `electron` and `node:*` outside), Electron's own app is copied and renamed, and the bundle is signed ad hoc. No packager dependency. The packaged app runs no TypeScript; anything the main process imports must bundle (no `.ts` read from disk at run time, no native module).
- The user keeps real data in the packaged app from 0.18.0 on (decided at step 18b's review; `docs/milestones.md` says what every later step must keep). Never open, write or delete `~/Library/Application Support/Wastebook/` from tests, scripts or the dev app: use `.local/` or a temp file. A step that appends a migration is tried on a database made by the last packaged version before it is accepted.
- Where data lives is fixed: packaged, `~/Library/Application Support/Wastebook/wastebook.db` (`app.getPath('appData')` + `Wastebook`); from the repo, `.local/dev.db`; `WASTEBOOK_DB` overrides both. Chromium's own files go to `~/Library/Caches/Wastebook` (`userData`), never next to the data. Do not move the data file in a later version: every version must open the one the last one wrote.
- `new Store(path, { backups })`: before running migrations on a database that already has a schema, a `VACUUM INTO` copy goes to `backups/wastebook-v<version>-<time>.db` next to the database; the app never deletes them. A migration that throws is rolled back (`MigrationError`) and nothing after it runs. A database whose `user_version` is above `SCHEMA_VERSION` is refused, untouched (`NewerDatabaseError`); the packaged app shows the message in a dialog. `test/upgrade.test.ts` holds all three.
- The packaged app holds a single-instance lock; a second launch quits and brings the first window forward. Only when packaged: the window tests and `npm run dev` start many Electrons.
- The app's version is `packages/desktop/package.json`'s `version` (0.18.0 = after step 18).

## Look, settings and images (step 18c)

- Settings live in two places, by what they are. The time zone is data: `spaces.time_zone` (migration 11), changed only by `Store.setTimeZone`, which writes an op (`entity: 'space'`, kind `update`) first; the trigger `spaces_update_needs_op` refuses any change to `spaces` without one. How this computer shows the page (appearance, theme, pinned) is `settings.json` next to the database (src/settings.ts), never in the database. `settings:set` routes each key to its place; keep that split.
- On first open the app sets the space's zone to the system's, once; after that it never follows the system. Never compute a day or a time from the system zone: the page uses `clock.zone` (renderer/clock.ts), core and the CLI `dayKey` / `clockTime` (core/time.ts) with `store.timeZone()`. The two copies are checked against each other in `test/settings.test.ts` (2000 random cases); change both or neither. `zoneOk` asks Intl; a zone it refuses is never stored.
- Day headers and each block's time are decorations (`Days` in editor.ts), recomputed when the zone changes (`redrawTimes`). Do not put the time back in `renderHTML`: it would not follow a zone change.
- An image is a block of kind `image` with props `{ file, w, h }` (`checkKind`; `file` matches `IMAGE_FILE`: 64 hex characters of SHA-256, then png / jpg / gif / webp). Its text is the caption. The picture is a widget decoration, never document content. `keepImages` (renderer/kinds.ts) refuses any step that turns an image into another kind or another kind into an image, or changes its file; images come in only as new blocks (`imageTr`). Do not weaken it. A new image block with an empty caption is still saved (save-plan.ts).
- Image files are `files/<sha256>.<ext>` next to the database, written once (tmp then rename) by `putImage` in the main process, never changed or deleted by the app. The user's data is the whole folder: `files/` must never move or be renamed. Backups (`backups/`) copy only the database.
- The page reads pictures only as `wb-file://img/<name>`: `protocol.handle` in app.ts answers only host `img` and only a name `imageFile` accepts. Never widen it (another host, a path, a name the app did not write) and never add `file:` to the CSP. The image window test probes this from the page.
- The bytes come from the page (`image:put`) and are checked in the main process: `sniff` by content, never by name or MIME type; at most `MAX_IMAGE_BYTES`; HEIC goes through `/usr/bin/sips` (macOS only) and is kept as JPEG.
- Themes (page.css) are sets of custom properties on `[data-theme]`, each with a dark variant in the one `prefers-color-scheme: dark` block; `nativeTheme.themeSource` decides dark. A theme changes colours, fonts and small parts only: every theme keeps the 24px line height, the 680px column and the heading line heights (34 / 30 / 26px). drag.ts, path.ts and the window tests place the pointer by line rects; a theme that moved lines would make the page jump on switching.
- The window has no title bar (`titleBarStyle: 'hiddenInset'` on macOS): `.topbar` is the drag region (`-webkit-app-region: drag`; its buttons `no-drag`), `--bar-h` tall. Everything that measured from the top of the window measures from the bar's bottom: the path bar sits right under it, drag autoscroll, the format bar, the editor's `scrollMargin`. A new fixed element at the top must too.

## Day rail and search speed (step 18c's review)

- No scrollbars (`* { scrollbar-width: none }`): the day rail (renderer/rail.ts) is how you find your place. It lists days from `page:days` (`dayStarts` in page.ts: the first top-level block of each day, by the same rule as the day headers, in the zone set; `Store.topTimes` reads two columns off the sibling index). A day on the page is scrolled to; another goes through `refs.jump`, never a second way of loading the page. The quarter-hour cache in `dayStarts` is right only because every zone's offset is a whole number of quarter hours; `test/rail.test.ts` checks it in +5:45 and +5:30 zones.
- The search box and the (( box ask the main process on every change, with no delay (a search there takes a few milliseconds on a year of blocks); an answer for words no longer typed is dropped. Do not add a debounce back: it was most of the delay you could feel.
- Centre a floating panel with `left: 0; right: 0; margin: 0 auto`, never `transform: translateX(-50%)`: an entrance animation that moves it sets `transform` and replaces the centring while it runs, so the panel slides in sideways.
- Keeping the window on top lives in the top bar and the menu only, not in the settings box.

## Words on screen (step 18c's review)

Every string the user can see (`textContent`, `title`, `placeholder`, `aria-label`, CSS `content`, notices, dialogs, menu labels) says what a thing is or what happened, in as few words as that takes.
- A label names the thing or the action: 搜索, 时区, 使用系统时区, 展开（⌘↓）.
- A notice says what happened and, only if you must do something, what: 有块未保存，暂不跳转。 Not why the program works that way.
- No happy talk: no welcome, praise, reassurance or selling (就好, 轻松, 照这几个 App 的样子做的, 每个都有…).
- No metadiscourse: no words about the interface or how to use it (输入几个字，搜…, 点一下看大图, 这个设置跟着数据走…). An empty box stays empty; a tooltip is the action and its key.
- The reasons go in code comments, this file and the build log, never on screen.
- Before each commit, read every new or changed visible string against this list.

## Editor (Tiptap, ADR 0002)

- One document. A `block` node holds its `line` first, then the blocks under it (`line block*`), mirroring `parent_id`. The document (and a stub) is `block+ | (stub block*)`: `block+` stays first, because ProseMirror fills gaps with the first type listed.
- A block's `blockId` follows its own text. Never copy it: it has `keepOnSplit: false` and is not read from pasted HTML, so blocks made by Enter or paste have none until saved. The Enter handler in `renderer/editor.ts` exists for this (start of a line: blank block above; end of a parent: new first child); do not replace it with the default split.
- Day headers are decorations, not nodes: they are never saved and cannot be edited.
- `renderer/doc.ts` (rows ↔ document) is pure, so it is tested in Node. Keep DOM code out of it.
- `packages/desktop/test/window.test.ts` opens a real, hidden window and drives it with real input events. It is skipped on Linux without a display (CI), so run it locally before each commit. Chromium refuses a scripted caret at the very start of the page (right after the first day header): the smoke script clicks for `at: 'start'`, and fails if any scripted caret is refused. Tiptap focuses on the next animation frame; the page sets `data-ready` only after it, and after any loading the first screen needs. While a chunk loads, `body[data-loading]` is set. Rows in the smoke script are `.block:not(.stub)`. Node tests build the editor schema without a window with `getSchema(extensions)` from `renderer/editor.ts`.

## Schema

- Change the schema only by appending to `MIGRATIONS` in `packages/core/src/store.ts`. Never edit an entry that has been merged: databases made by earlier steps upgrade by running the entries they have not seen.

## Op log (enforced by triggers; do not work around them)

- Every change to `blocks` is preceded, in the same transaction, by its row in `ops`, and the block's `last_op_lseq` points at it. Use `Store` methods; raw `INSERT`/`UPDATE` on `blocks` fails.
- `ops` are append-only. `blocks` are never hard-deleted.
- Every change bumps `blocks.rev` by exactly 1 (trigger), except a fold (below). Writers pass the rev they read (`baseRev`); a mismatch is a `ConflictError` and nothing is written. Never retry by re-reading the rev and overwriting without showing the user.
- Deleting sets `deleted_at` (op kind `delete`); `restore` clears it. Deleted blocks keep their position and still count when computing order keys. Page reads filter `deleted_at IS NULL`. All changes after creation go through `Store.change`, except a fold (`Store.fold`).
- Several writes that belong together go in `Store.transaction(fn)`. Inside it each `Store` write is a savepoint: a failed one (stale rev, say) undoes only itself, and the caller may catch it and go on.
- Nesting: a block points at its parent (`parent_id`, NULL = top level). A `Place` is `{ after }`, `{ before }` (same parent as that block) or `{ parent }` (last under it). `move` (op kind `move`) sets `parent_id` and `order_key`; children follow because they point at it. A block with a deleted ancestor is out of sight: it cannot be changed, restored or written next to. A parent that is the block itself or inside it is refused in `Store` (`CycleError`) and by the trigger `blocks_no_cycle`.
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
