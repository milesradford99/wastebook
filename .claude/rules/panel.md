---
paths:
  - "packages/desktop/src/panel.ts"
  - "packages/desktop/src/renderer/panel.ts"
  - "packages/desktop/src/renderer/page.css"
  - "packages/desktop/test/panel.test.ts"
---

# The panel in the window (its look: look.md)

Why a rule is here, when it is not said: build logs 22, 23, 24-25, 25b, 40b, 41, perf-feel and rules-trim.

## Where it is

- A region of its own that grows down out of the top bar, the page below it, never a box over the page. It pushes the page.
- `.topbar` holds the bar's row (`.bar`, `--bar-h`, the drag region) and the panel (`.pane`); `--top-h` is both, set by panel.ts.
- Everything that measures the top bar's bottom (path, drag, day rail, format bar, the window tests) so measures below the panel: keep it that way. Put anything new at the top inside `.topbar`, or measure from it.
- Offsets for the page use `--top-h`; boxes over everything (search, settings) use `--bar-h`.
- It sets no `-webkit-app-region`, drag or no-drag: the property is inherited, and the panel is under the bar, never in it. The bar less its buttons is the only drag region, shown or hidden; the window test compares.
- It is a shade off the page (`--pane-bg`) with a hairline where they meet.
- It sits on the page's grid, measured from the page: text starts where the page's text starts, times end where the page's end, a line is 24px; the window test measures each.
- A jump lands in the middle of the page's part (`scroll-padding-top: var(--top-h)`), and the editor's own scrolling counts the caret under the panel as out of sight (`scrollThreshold` and `scrollMargin` in editor.ts, from the top bar's bottom). Keep both when changing how the top is measured.

## Its height

- Shown and its height are this computer's settings (`panel`, `panelShare` in settings.json): half the window at first, its bottom edge dragged, kept within `PANEL_SHARE` and leaving the page `PAGE_MIN` (above the habit bar, when it is up; `refit` places it again when the bar comes or goes).
- With more to show than room, its edge rests under a whole line, never through one (`wholeRows`, step 53; not while it is dragged: it rests once let go).
- The share is a ceiling: with less to show it is as tall as what it holds (`paneHeight`'s `content`, read from `.rows`, which is `flow-root` so its first margin counts). Never empty space under its last row.
- It is placed again when what it holds changes (a redraw, a draft block grown or gone).
- `content` counts a box that is growing (`growing`) at the height it is going to, never as measured mid-slide.

## Sliding (perf-feel)

- Shown or hidden, its edge slides on an ease-out (`ease`: `cubic-bezier(0.32, 0.72, 0, 1)`, `SLIDE_MS` 260); at once under reduced motion, when dragged and on resize.
- Never past its place: it keeps one height while it slides, so a spring opens a gap under the bar where the page shows (the window test checks every frame for one).
- Its rows ride on the edge, and the page's part moves with the edge, as far as the page lets it.
- The caret's line (its whole box), if in sight, is never pushed out of it: past `CARET_ROOM` the page scrolls by the rest, worked out before the height changes (the browser clamps first).
- A slide lays the page out once, at the end's height, before its first frame; then only transforms move what is seen (the panel, out of the flow, the page, the path). Never set `--top-h` or anything that lays the page out from a frame; the window test checks `--top-h` is the end's in every frame.
- Coming or going, they run on the compositor: one Web Animation per element, the curve sampled at 41 points, so a busy page never holds a frame back.
- Shown before and after (`inPlace`: the rows' clip changes too, which the compositor cannot run) it steps on the page's frames (`lift`). Riders get the page's frames only when one comes.
- A stopped slide is held where it is seen (`lift`), and `at` is set only on an end or a stop. It ends on its animation, or a timer where frames do not come (a hidden window).
- The sliding panel is `box-sizing: border-box`, or it is a hairline taller while it slides and hops at the end.

What keeps its first frame cheap (`npm run perf` measures it; run it after changing the panel, the path or anything a frame runs):

- `--top-h` is registered not inherited (`@property`), so a change restyles only the elements that ask for it (`--top-h: inherit`, page.css). Anything new that reads it must ask too, with every ancestor up to body.
- Hidden, the panel keeps its boxes: `content-visibility: hidden`, never `display: none`.
- `.topbar` is `contain: size layout style`, so laying out the panel stops there.
- `main`, `.path` and the panel are layers for good (`will-change: transform`), not only for a slide; nothing fixed may go inside them.

## Its button, sections and rows

- Its button ('事项 10  待办 2') is the first of the bar's buttons after 今天 (plan.md: the panel's other view, the day's timeline, in the same place), their height, on their line; hidden, with the panel, when there is nothing. It counts habits (`习惯 3`) only when it has nothing else to say.
- Three sections, 习惯, 事项, 待办 (`section`, `PANEL_SECTIONS`), each led by its line (`.sline`): its words (`headWords`: what it holds, as the button counts it, so it tells folded) and a chevron.
- One edge for words, the page's own (step 53): a section line's and a row's start where the page's text does; only marks hang left of it, in the middle of the bullets' column (`--tag-w`, the page's `--pad`). Never line words up with a day's header: 流水账 and 备忘录 centre it. The window tests compare them with the page's.
- A press on it folds or opens the section in place (`sectionFold`, `grow`); which are folded is this computer's (`panelFolded`, a list of the three names). A line with nothing under it (事项 holding only the review's words) is not a button.
- `reveal` opens a folded 事项 at once before it measures, and clears every other row's mark first.
- The review's words, at the right end of 事项's line, ending where the times end: `35 分钟前整理过，之后改过 1 处` (`reviewWords`; n from core's `toAccount` since the newest version's `seen`, in `Panel.review`). Only its words are refreshed each minute. None before any review.
- A row has a mark, not the section's name again (step 53): an item's flag, a ✓ when done, a to-do's box, a habit's ring (`Mark`, `row`). How an item was put off or closed (晚点, 办完, 不办, 不算) is said in words at the row's right end.
- How long an item has been quiet is said from three days on. Dates are said two ways only: `12月25日`, and `今天 14:12` / `昨天 20:15`.
- An item's blocks hang from its mark on a thread, a hollow dot where it started, solid for what came later. No line above a block for the blocks it sits in.
- A press on a row goes through `refs.jump`.

Where an item stands (`progress`):

- A line of its own under its title (`.quote`: 13px, muted, no bar), never on the title's line; when it is due or back stays there.
- One line, at most two thirds of the row from where the text starts, cut with an ellipsis. Only a cut one (`.cut`, measured shown) is pressed, to show it whole (`.whole`, wrapping in the same width) and back.

An item with more than two blocks:

- It shows where it started and the last, those between in a box of their own (`.more`, no height until opened), with two chevrons (`.fold`, `PATHS.unfold` / `fold`) on the thread halfway between those two dots, taking no room (the window test measures it on the thread, clear of both dots).
- A press opens the rest, the same place closes them; opened stays until the app closes.

The 习惯 section:

- Every habit in sight (`Panel.habits`, from core's `habitsOn` in `readPanel`), as written, paused ones last. Its line is `习惯 2/5` (`sectionWords`, habit-words.ts: the habits not paused, each counted at most its times).
- A row: a ring as full as today is done (`--p`), its name, `1/3` where times end (nothing for once a day: the ring says it; `已暂停` when paused).
- A press opens the habit bar for it (`acts.habitBar`). A right press opens the habit form under the row, never a jump (`mousedown` jumps only on the left button).
- The form writes through main (`panel:habit`), as the habit may not be loaded; main.ts `mirror`s the new type onto the page if it holds the block, outside undo, as a withdrawal is.

Folding boxes (an item's `.more`, a quote, a section's `.srows`):

- Opening and closing never draw the panel again: the box's height and the panel's edge move on the same frames (`grow` rides `slide`'s riders; the rows hold still, `lift`'s `rows`), so the rows above stay put and the rows below move with the edge; the window test checks every frame.
- A box pressed again mid-slide first goes through `halt`: its height as seen is where it goes from, and the first press's height and measure are cleared (the window test presses twice 80 ms apart).
- A box that hides its rows with `overflow: hidden` (`.more`, `.srows`, any new one) reaches out past its rows' marks, dots and hover ground (negative margin, the same padding back); the window tests check marks and dots are whole.

## What it reads

- `readPanel` reads items through core's `shown` (the user's answers laid over the rows), never the raw rows.
- The blocks an item holds, for the panel, the page's marks and an item block's card, come through `heldBlocks` (panel.ts): never a block under one of the item's own item blocks (its answers, comments, the buttons' blocks), which a review may still name.
- An item answered later with a day still ahead is apart (晚点) until that day.
- An item a review closed (done or dropped) stays `CLOSED_DAYS` (3: that day and two more, counted from the version that closed it), with only its result blocks. One the user closed with their own newest answer (done, drop, not an item) stays as long, counted from their answer, with its words if any (`closed.by`).
- To-dos an item on the panel holds are not listed again.
- `watchPanel` is the one way the page learns of a change (`panel:changed`): a new version or a new day is read at once, new ops only after one look (2 s) with none, so the panel is never read between keystrokes.
- `LAST_SQL` keeps its join order with `CROSS JOIN` and `+space_id` (left alone SQLite scans the space: 226 ms; a year of notes should read in about 27). Measure again (`.local/demo/22/bench.ts`) after changing what it reads.

## Answers

Which show:

- An item's answers show at its row's right end under the pointer, in place of how long it has been quiet (the row keeps its height; the last one's words end where the times end; the window test measures both).
- Which ones is main's (`PanelItem.can`, `mine`): 办完了 晚点办 不办了 非事项 on an open or put-off item; 还没完 on one a review closed (done or dropped); 撤回 on the user's newest answer while no review has read it (or while put off); none when its start block is gone.
- Every button three characters, the page's tags the same words (`ANSWER_TAGS`, kinds.ts); the panel says two (办完 不办 不算).

The draft block a press grows:

- Under the item's row, the block it will write as the page will show it (`.draft`: a dot on the thread, the page's tag for the answer, the field for its words with the caret, the time). The empty field shows 理由.
- Enter (not while an input method is choosing) writes it, and it drops away; Escape lets it go; the window losing the focus does neither. The field losing the focus writes it only with words in it (empty, a stray press: let go).
- The same button again does nothing new. A press on another item's answer writes the one before if it has words, else lets it go; on another answer of the same item, it carries the words over.
- 晚点办 asks its day in the block first (chips: `laterDays`, 选一天 through the system's date picker), nothing written until one is taken.
- 撤回 asks nothing: the block it takes back is struck where the panel shows it and taken back at once.
- While a block is being written the panel is not redrawn (the field would go from under the caret): a new panel is drawn when it ends.
- The editor gets the focus back if it had it, unless the focus went somewhere else. A press never moves the caret and never jumps.

Writing it:

- Wait out an input method, save the page (`autosave.flush`), then `panel:answer` (synchronous). The panel it returns is shown at once, and its rows go on the page through `takeIn` when the page holds its bottom (else they load when scrolled to).
- 撤回: the same, `panel:withdraw`; the response, if on the page, is struck through (`data-withdrawn`: its words and its tag), outside undo.
- Refused: a few words in the notice (`NOT_ANSWERED`, `NOT_WITHDRAWN`), and the panel read again.
- Item blocks' words follow their items' titles (titles.ts): read from main (`panel:titles`) on open, after each load and each panel change; rewritten in one `TITLE_COPY` change, outside undo, that autosave saves.

## 写一句, and what belongs to an item

- 写一句 is the first of an item's buttons while its start block is there (`PanelItem.say`); it grows the same draft block with no tag and no 理由, and an empty one is never written (`panel:act`, `comment`).
- An item the user started with 另起事项 has no title yet: its row shows its start's words (`.title.untitled`).
- A right press on a block (not an item block or response) opens 算进… (items with `say` that do not hold it yet), 另起事项, 不属于「title」 (not on its start). A press on a tag at a block's line end lists that item's follow-ups, with 不属于这件.
- Both write through `acting` (main.ts) as answers do: save first, then the synchronous call, the panel it returns shown at once.

The mark on a block (`.imark`), the way back to its item:

- Small, at the block's right end before its time, where the count of blocks referring to it is (`.cited` moves left of it), never words after the line: a flag and how many times the item was followed up; grey when every item it is on is closed.
- Only the topmost block of an item is marked: a block under one marked for the same item has none, and the topmost one's list says how many under it the item holds.
- Its list, item by item: the item's name (a press opens the panel at its row, `panel.reveal`: shown if hidden, the row in the panel's middle, marked a moment), its follow-ups newest first (a press jumps), 不属于这件 (not on its start).

An item block's card (follow.ts `openCard`, main's `itemCard`), when the panel no longer has the item:

- Its end as a tag of the page's (办完 不办 不算, 并入 when merged), its title, where it stands as the panel's quote, where it started and its last block (a press jumps) with how many between.
- 还没完 only when done or dropped with its start still there: the same not_done answer as the panel's (no new kind, no migration), written through `answering`, then the panel opens at it.
- Merged: 并进了「title」, a press goes to that item. Not an item: nothing to press.
