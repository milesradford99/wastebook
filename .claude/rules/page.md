---
paths:
  - "packages/desktop/src/renderer/**"
  - "packages/desktop/src/rows.ts"
---

# The page (ADR 0002)

- One Tiptap document. A `block` node is `line block*`, mirroring `parent_id`. The document (and a stub) is `block+ | (stub block*)`: `block+` first, because ProseMirror fills gaps with the first type listed.
- `blockId` never copies: `keepOnSplit: false`, never read from pasted HTML or a slice. Blocks made by Enter or paste have none until saved. The Enter handler in `editor.ts` exists for this; do not replace it with the default split.
- Shapes shared with the main process live in `rows.ts`, which imports nothing; so does `days.ts` (the page's line of days, for the headers and the day rail). `doc.ts` (rows ↔ document) is pure and tested in Node; keep DOM code out. Node tests build the schema with `getSchema(extensions)`.
- Show block text with `textContent`, never `innerHTML`. Tiptap's `injectCSS` stays off (the CSP blocks inline styles); ProseMirror's CSS is in `page.css`. Position things with CSSOM (`el.style.left`), which the CSP allows.
- Name our Tiptap extensions so they never clash with Tiptap's built-ins (`paste`, `keymap`, `commands`...): a clash is only a warning and which wins is undefined. The window tests fail on page warnings.
- Day headers, times, fold toggles, to-do boxes, pictures and reference text are decorations or node views, never document content: never saved. So are what follows a habit's words (`.hcount`: today's count as dots and words, then its settings, `habitWords`) and what is in front of a habit log's words (`.hlog`: its habit's name and how many; its time is the block's own, on the right), both widgets inside the line (habits.ts, step 40; their words in habit-words.ts, which imports nothing so the panel shares them), drawn from `page:habits` (names, today's counts) read after each save and load. A plain left press on `.hcount` opens the habit bar for that habit (step 41, `habits.bar`), taken in the plugin's `handleDOMEvents.mousedown` before the editor puts the caret there. A log's ✓ is its bullet (`::before`, page.css). The habit marks live in their plugin's state: typing inside a line only maps them (`onlyWords`); anything else draws them again (measured 0.4 ms at 3,000 blocks). Keep new per-keystroke work off whole-document walks: `keepLogsTop` looks only at the top-level blocks a change touched. So are the marks of steps 24 and 25 (follow.ts): the item mark at a block's right end (`.imark`, outside the line, as `.cited` is). Step 25b took away an item block's second line (`.story`): a press anywhere on an item block's line goes to its item (the panel at its row, or its card when the panel no longer has it), taken in `handleDOMEvents.mousedown` before the editor puts the caret there; a press with a key held, or on `.imark` / `.cited`, is left alone.

## Guards: never weaken

- `keepEdges` (load.ts): no edit removes a stub (saving would delete the unloaded rows inside it), and while rows below are unloaded the bottom edge (`tailChain`) stays the same.
- `keepFolded` (fold.ts): no folded block ends up holding a block. To put something inside, unfold it first (`fitOnly` / `fit`).
- `keepFixed` (kinds.ts): no step turns a block of a fixed kind (`isFixed`: an image, an item block, a response, a habit log) into another kind or back, or changes its props. Images come in only as new blocks (`imageTr`); item blocks and responses only from the panel (step 23: `takeIn`, load.ts), never from a marker, the / menu or a paste. The one exception (step 23): a response gaining `withdrawn` in a transaction marked `WITHDRAWN` (main.ts, after main wrote it; outside undo; `autosave.changed` learns its rev).
- `keepLogsTop` (kinds.ts, step 40): a habit log stays at the top level (core counts a log by the log alone). No indent, drag or paste puts one inside a block; the whole transaction is refused. Logs come only from the bar (step 41: written by main through `habit:done`, then put on the page with `takeIn` as an answer's rows are), never from the page (`parseBatch` refuses one).
- `keepItemWords` (kinds.ts, step 23): an item block's words never change, except the title's copy (`TITLE_COPY`, titles.ts) and loading. The block may be deleted whole, but none of its words may be left in another block (a cut that starts above it and ends inside it is refused).
- `keepAnswers` (kinds.ts, step 23): a response stays under the block it sits in: no outdent, indent, move, drag or deletion around it takes it out. Within its item block it moves; deleted, it takes the answer back.
- A block marked 未存 stops trimming, folding and jumping: those take rows off the page, which needs a clean page (`autosave.clean()`).

## Keep what follows a block

Move or change nodes in place (`ReplaceAroundStep`, attribute steps, `replaceSelection`), never by deleting and re-inserting the blocks the user is on: their caret, undo history and 未存 marks would stop following them. Loading, unloading, folding and jumps are loading transactions: not in undo history, no save scheduled.

## Geometry everything measures from

- A line is 24px; the column 680px; headings 34 / 30 / 26px. `--lh` is a block's first-line height: bullet, time, fold toggle and to-do box sit in its middle. Each level is 1.5em further in (a nested block moves left by half its `--pad`). drag.ts, path.ts and the window tests place the pointer from line rects: never change a line's own box for looks (the caret's background is `.line.editing::before`). Every theme keeps this geometry.
- The window has no title bar: `.topbar > .bar` (`--bar-h`) is the drag region. Under it, inside `.topbar`, the panel (step 22); `--top-h` is both. Anything that measured from the window's top measures from `.topbar`'s bottom; a new fixed element at the top must too. Jumps (`scroll-padding-top`) and the editor's own scrolling (`scrollThreshold`, `scrollMargin`) measure from there too.
- Step 41: the habit bar (habit-bar.ts) is fixed along the window's bottom; what it takes is `foot.h` (foot.ts) and `--foot-h` on body (registered, not inherited, as `--top-h`: only `main` and `.day-rail` ask). The page's part of the window ends above it: the editor's own scrolling (`scrollThreshold` / `scrollMargin` bottom, the threshold 8px more, as ProseMirror measures the caret's glyph, not its line), dragging's scroll edge, the panel's room (`paneHeight`'s `foot`), the room under the last line and the day rail's middle. Anything new that measures the window's bottom measures from there. It never takes the caret: a press on it, but not in a box, is prevented; when it comes up, the caret's line, if under it, is scrolled above it.
- Centre a floating panel with `left: 0; right: 0; margin: 0 auto`, never `transform: translateX(-50%)` (an entrance animation replaces it).
- No scrollbars anywhere; the day rail is how you find your place.
- Icons (top bar, format bar, / menu) come from `icons.ts`: one 16px line set, one stroke width. Never text or a font as an icon.
