---
paths:
  - "packages/desktop/src/renderer/save-plan.ts"
  - "packages/desktop/src/renderer/autosave.ts"
  - "packages/desktop/src/renderer/load.ts"
  - "packages/desktop/src/renderer/path.ts"
  - "packages/desktop/src/renderer/fold.ts"
  - "packages/desktop/src/renderer/doc.ts"
  - "packages/desktop/src/save.ts"
  - "packages/desktop/src/page.ts"
---

# Saving, loading, folding

## Saving

- The page keeps what it knows is saved (`save-plan.ts`: parent, text, rev and child order of each loaded block). `planSave` lists changes in page order (restores first, outermost first; deletes last). `applySave` (src/save.ts) checks the batch with `parseBatch` and applies it in one `Store.transaction`; `afterSave` updates what the page knows from what was done. After a save, planning again must find nothing (`test/save.test.ts`, with a random test).
- The routine save (`pump`, autosave.ts) is sent with `invoke` and not waited for; its answer is put in when it comes back (`landTr`: new ids land on their blocks where they are now, followed through every change since the plan by the start of their line). One save at a time: the next is planned only after the answer to the last is in. The save on close and before fold, jump, answer, withdraw and the block menu waits (`flushNow`): it first takes in a save that is out (`page:settle`: main has written it, it reads the page's messages in order), then saves the rest with `page:saveNow`. Anything that changes what autosave knows (took, tookBelow, forget, changed, reset, clean) takes in a save that is out first.
- A block refused for a stale rev is not overwritten: it is marked 未存 and retried next save.
- New ids and times from a save go into the editor with `addToHistory: false` and a meta that schedules no save. No save while composing (`view.composing`), except on close. A new empty block is saved (step 25c), except the empty top-level lines the page ends with: saved once written in, so a line left overnight is dated the day it is written. An empty to-do is saved but not listed on the panel. An `edit` op carries `text`, `type` or both; `runs` only when marked, and the content goes whole.

## Loading and the sliding window

- The window reads by rows in chunks of `CHUNK_ROWS` (100): `rowsBefore` up, `rowsAfter` down (`page:after`). `startWindow` loads when an edge is under `LOAD_SCREENS` away and trims a side over `TRIM_SCREENS` to `KEEP_SCREENS`. The page saves before each load and reads up from `anchorOf` (the first saved, non-stub row).
- Blocks the first loaded row sits in, whose own line is not loaded, are `stub` nodes: no line, only first in the document or first in another stub. A stub keeps its line's text in its `text` attribute, never shown in place.
- `insertChunk` inserts before what the page holds (a stub that gets its line becomes a block by `ReplaceAroundStep`). `withChunk` adds the chunk to what is known saved. An opened stub is never folded.
- Unloading is not deleting: trim only when clean, and `forget` the blocks that left, or the next save deletes them. Unloading above turns the blocks the first kept row sits in into stubs; below deletes after the last kept row. Undo items whose rows left are dropped by mapping (the accepted limit, ADR 0002). While dragging, the window loads but never trims.
- While rows below are unloaded (`BOTTOM_OPEN`), `insertBelow` appends at the ends of the blocks along the bottom edge.
- Rows written at the bottom by someone else (step 23: an answer's item block and response) go in through `takeIn` (`insertAtEnd`): only while the page holds its bottom, under a block on the page that is not folded (or at the end), as a loading transaction; autosave learns them as saved (`tookBelow`), or the next save adds them again.
- When the caret's row leaves the page, the editor lets go of it (blur, clear the DOM selection) and `steady` remembers where it was (`lost`, only if the editor had the focus). A key that types (a character, or `Process` for an input method) while nothing has the focus jumps back there (`jump(id, offset)`); Enter, Backspace and Delete jump back and do nothing else.
- `body[data-top]` / `[data-bottom]` say whether the window holds the top / bottom; `body[data-loading]` is set while a chunk loads; `data-ready` once the first screen is in.

## The path bar (path.ts)

- Fixed at the top under the top bar: the lines of the blocks the row just below it sits in (`pathAt`), outermost first, laid out like the page. Never shifts the page. Crumbs have class `crumb`, never `stub`.
- It hangs from the top bar's bottom (the panel's edge) and the notice's, and follows them in the same frame (a `ResizeObserver` on both), not only on scroll: found after trying perf-feel, the panel's edge dragged up left it floating where the edge had been.
- Cheap per frame (perf-feel): the row under it is the line across that height, found by halving the lines' boxes (lines run to the column's edge, in page order); the page is hit-tested only between lines, one hit before the list that looks through. Tries are not drawn: a crumb's height and the box's round them are learned from the last draw (drawn and measured again if a guess was wrong). An edit made wholly of replacements after where it was last read from (`upTo`: the row's line's end) leaves it alone; any other step reads it again.
- Solid (`--path-bg`), never see-through, at `z-index: 2`. Its height is its crumbs plus the 1px rule, no padding: `startPath` settles the path by the rows that height uncovers, and the sweep test fails with any other height.

## Folding

- ⌘↑ / ⌘↓ fold / unfold. `fold` (load.ts) writes the database first (`page:fold`, synchronous: `foldRequest`), then changes the page with `foldTr` / `unfoldTr` as a loading transaction.
- Folding takes rows off the page like unloading: only when clean, then `forget` them. Unfolding must tell autosave what came in (`tookBelow`), or the next save adds them again.
- Unfolding puts the block's rows in place if they come in one chunk (`subtreeOf(...).fits`); if not, the rows after it leave and the bottom edge opens. `fit: true` undoes the unfold (no op) when it does not fit; use it whenever not fitting means doing nothing.
- A folded block holds only its line on the page (`collapsed` attribute, `data-folded`). `PageRow.collapsed` is present only when true.

## Jumps

- `jump` (load.ts) replaces the page with `page:around` (synchronous; it unfolds what the target sits in) through `jumpTr`: a loading transaction, stubs on top, `BOTTOM_OPEN` unless it reaches the bottom. Only on a clean page, then `autosave.reset`. Every way of going to a block (a reference, the search box, the day rail) uses it.
