---
paths:
  - "packages/desktop/src/renderer/refs.ts"
  - "packages/desktop/src/renderer/links.ts"
  - "packages/desktop/src/renderer/search.ts"
  - "packages/desktop/src/renderer/rail.ts"
  - "packages/desktop/src/page.ts"
  - "packages/core/src/content.ts"
---

# Links, references, search, the day rail

## Links and references (step 17)

- `linkOk` has two copies, core's and `renderer/links.ts`; `test/refs.test.ts` keeps them in step.
- A reference on the page is the inline atom `blockRef` (attrs `refId`, `text`; `marks: ''`; `leafText` = its words). What it shows is a node view (`RefView`): the block's words now, from the editor if it is on the page, else from `page:targets`. Never document content, so it never schedules a save.
- On the page a reference shows at most `REF_CHARS` (10) characters of those words (`clipWords`: a wide character whole, others half; cut, an ellipsis), a size smaller than its line and quieter (step 25b, asked for after using 0.18.3). Only the node view's text: the copy (`t`), search, the path bar and wb keep the whole words.
- What a reference shows of a block (and copies into `t`) is `shownWords` (core/words.ts, step 24: `wb` prints the same; page.ts re-exports it) / `shownOnPage` (refs.ts): its words, where a reference inside gives only its own block's own words (`ownWords`), never deeper. Never `plainText`: two blocks referring to each other would grow a level on every refresh.
- Copies are kept up to date by reading: after open, each save and each load, `startRefs` asks `page:targets` in the background and `refreshCopies` rewrites each copy that differs, as an ordinary edit of the block holding it, never in undo history, never while composing. A gone block keeps its copy. Never "rewrite every referrer when a block changes" (one edit would write many blocks, and an AI edit would change the user's blocks: ADR 0001 rule 1).
- The (( box (`RefSearch`) is the one way of making a reference; the / menu's 引用 only types `((`.

## Search

- ⌘K (Ctrl+K off macOS: `opensSearch`) opens the search box (search.ts) from a capture-phase `keydown`, before the editor. Its class is `search-box` (`.search` is the (( box). Choosing a block calls `refs.jump`.
- `searchBlocks` (page.ts) is the one search for both boxes: blocks whose own words hold every word first, then those found only through a reference's copy; newest first within each, among the newest `SEARCH_POOL` matches. No pinyin. `foundItem` draws an item for both, as text, with its `path`.
- Both boxes ask on every change, with no debounce (a search takes milliseconds); an answer for words no longer typed is dropped.

## The day rail (rail.ts)

- Lists days from `page:days` (`dayStarts`: where each day starts on the page's line of days, by the day headers' rule (`mainline`), in the space's zone; `Store.topTimes`). Each day once. A day on the page is scrolled to; another goes through `refs.jump`.
- The quarter-hour cache in `dayStarts` is right only because every zone's offset is a whole number of quarter hours; `test/rail.test.ts` checks +5:45 and +5:30.
- A box that lists things over the page (the list a block's reference count opens, the item mark's list) closes on a press anywhere else, Escape, scrolling and the window losing the focus, as well as on a pick (found in 0.18.3: the reference list closed only on a pick). A new one does the same; refs.ts listens from the first time it opens (the file loads in Node's tests, which have no `window`).
