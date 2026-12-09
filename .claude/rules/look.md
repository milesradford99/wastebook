---
paths:
  - "packages/desktop/src/renderer/page.css"
  - "packages/desktop/src/renderer/chrome.ts"
  - "packages/desktop/src/renderer/clock.ts"
  - "packages/desktop/src/renderer/images.ts"
  - "packages/desktop/src/renderer/icons.ts"
  - "packages/desktop/src/settings.ts"
  - "packages/desktop/src/panel.ts"
  - "packages/desktop/src/renderer/panel.ts"
  - "packages/desktop/test/panel.test.ts"
---

# Themes, settings, images, the top bar

- Themes (page.css) are sets of custom properties on `[data-theme]`, each with a dark variant in the one `prefers-color-scheme: dark` block; `nativeTheme.themeSource` decides dark. A theme changes colours, fonts and small parts only, never the geometry in `page.md`.
- Days and times on the page use `clock.zone`, never the system zone. Day headers and times are decorations (`Days`, editor.ts), redrawn when the zone changes (`redrawTimes`); never put the time back in `renderHTML`.
- An image is a block of kind `image` (`{ file, w, h }`); its text is the caption, its picture a widget decoration. A new image block with an empty caption is still saved. Pictures load only from `wb-file://img/<name>`.
- Keeping the window on top lives in the top bar and the menu only, not in the settings box.
- The path bar is solid (`--path-bg`, a shade off `--bg`): nothing on the page shows through it. While it shows, the top bar takes the same colour.

## The panel (step 22: src/panel.ts, renderer/panel.ts)

- Decided at step 22's review: a region of its own that grows down out of the top bar, the page below it, never a box over the page. `.topbar` holds the bar's row (`.bar`, `--bar-h`, the drag region) and the panel (`.pane`); `--top-h` is both, set by panel.ts. Everything that measures the top bar's bottom (path, drag, day rail, format bar, the window tests) so measures below the panel: keep it that way, and put anything new at the top inside `.topbar` or measure from it. Offsets for the page use `--top-h`; boxes over everything (search, settings) use `--bar-h`.
- Shown and its height are this computer's settings (`panel`, `panelShare` in settings.json): half the window at first, its bottom edge dragged, kept within `PANEL_SHARE` and leaving the page `PAGE_MIN`. Showing, hiding or resizing it keeps the page still on screen: scroll to a target worked out before the height changes (the browser clamps first).
- Its button ('事项 10  待办 2') is the first of the bar's buttons, their height, on their line; hidden, with the panel, when there is nothing. The panel sits on the page's grid, measured from the page: text starts where the page's text starts, times end where the page's end, a line is 24px; the window test measures each. Only items (事项, 晚点, grey 办完 / 不办 / 不算) and to-dos have a tag (one width, the page's tag style, hung left of the text as a bullet is); an item's blocks hang from its tag on a thread, a hollow dot where it started, solid for what came later. The blocks a block sits in are a small line above it, never after its words, starting under the deepest block of the same item the panel already shows. A press on a row goes through `refs.jump`.
- A jump lands in the middle of the page's part (`scroll-padding-top: var(--top-h)`), and the editor's own scrolling counts the caret under the panel as out of sight (`scrollThreshold` and `scrollMargin` in editor.ts, from the top bar's bottom). Keep both when changing how the top is measured.
- `readPanel` reads items through core's `shown` (the user's answers laid over the rows), never the raw rows. An item answered later with a day still ahead is apart (晚点) until that day. An item a review closed (done or dropped) stays `CLOSED_DAYS` (3: that day and two more, counted from the version that closed it), with only its result blocks; one the user closed with their own newest answer (done, drop, not an item) stays as long, counted from their answer, with its words if any (decided at step 23's review; `closed.by`). To-dos an item on the panel holds are not listed again.
- `watchPanel` is the one way the page learns of a change (`panel:changed`): a new version or a new day is read at once, new ops only after one look (2 s) with none, so the panel is never read between keystrokes. A year of notes reads in about 27 ms; `LAST_SQL` keeps its join order with `CROSS JOIN` and `+space_id` (left alone SQLite scanned the space, 226 ms). Measure again (`.local/demo/22/bench.ts`) after changing what it reads.

## Answers (step 23)

- Decided at its start: an item's answers show at its row's right end under the pointer, in place of how long it has been quiet (the row keeps its height; the last one's words end where the times end; the window test measures both). Which ones is main's (`PanelItem.can`, `mine`): 办完了 晚点办 不办了 非事项 on an open or put-off item, 还没完 on one a review closed (done or dropped), 撤回 on the user's newest answer while no review has read it (or while put off); none when its start block is gone. Decided at its review: every button three characters, the page's tags the same words (`ANSWER_TAGS`, kinds.ts); the panel's tags stay two (办完 不办 不算).
- A press asks first, in one box under the button (`.ask`): 晚点办 lists its days there first (`laterDays`: 明天, 后天, 下周一 when it is neither, 选一天 through the system's date picker); then what will be written, a field for why (not for 撤回) with the focus, and 记下 (Enter, not while an input method is choosing). Escape, a press elsewhere or the list scrolled let it go; the editor gets the focus back if it had it. A press never moves the caret and never jumps.
- Written: wait out an input method, save the page (`autosave.flush`), then `panel:answer` (synchronous); the panel it returns is shown at once, and its rows go on the page through `takeIn` when the page holds its bottom (else they load when scrolled to). 撤回: the same, `panel:withdraw`; the response, if on the page, is struck through (`data-withdrawn`: its words and its tag), outside undo. Refused: a few words in the notice (`NOT_ANSWERED`, `NOT_WITHDRAWN`), and the panel read again.
- Item blocks' words follow their items' titles (titles.ts): read from main (`panel:titles`) on open, after each load and each panel change; rewritten in one `TITLE_COPY` change, outside undo, that autosave saves.
