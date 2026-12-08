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

- Its line ('还开着 3 · 待办 2', hidden when there is nothing) sits at the left of the top bar: the bar keeps `--bar-h`, so nothing that measures from its bottom moves. Pressed, it drops down over the page like the search box; Escape, a press outside, or a jump closes it. A press on a block goes through `refs.jump`. Read only: answering an item is step 23.
- `readPanel` reads items through core's `shown` (the user's answers laid over the rows), never the raw rows. An item answered later with a day still ahead is apart (晚点的) until that day. To-dos an item on the panel holds are not listed again.
- `watchPanel` is the one way the page learns of a change (`panel:changed`): a new version or a new day is read at once, new ops only after one look (2 s) with none, so the panel is never read between keystrokes. A year of notes reads in about 27 ms; `LAST_SQL` keeps its join order with `CROSS JOIN` and `+space_id` (left alone SQLite scanned the space, 226 ms). Measure again (`.local/demo/22/bench.ts`) after changing what it reads.
