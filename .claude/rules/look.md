---
paths:
  - "packages/desktop/src/renderer/page.css"
  - "packages/desktop/src/renderer/chrome.ts"
  - "packages/desktop/src/renderer/clock.ts"
  - "packages/desktop/src/renderer/images.ts"
  - "packages/desktop/src/renderer/icons.ts"
  - "packages/desktop/src/settings.ts"
---

# Themes, settings, images, the top bar

- Themes (page.css) are sets of custom properties on `[data-theme]`, each with a dark variant in the one `prefers-color-scheme: dark` block; `nativeTheme.themeSource` decides dark. A theme changes colours, fonts and small parts only, never the geometry in `page.md`.
- Days and times on the page use `clock.zone`, never the system zone. Day headers and times are decorations (`Days`, editor.ts), redrawn when the zone changes (`redrawTimes`); never put the time back in `renderHTML`.
- Day headers follow the page's line of days (`mainline`, src/days.ts, shared with the day rail's `dayStarts`): the longest run of top-level blocks, in page order, whose days never go back; of runs as long, the one with the earlier days. Found in 0.18.3 (a line written today in the middle of yesterday split yesterday in two). A block written on another day than the one it sits under (off the line, or a child written on a later day) shows its day by its time (`whenOf`, `data-dated`), and the line, the reference count and the item mark make 56px more room for it (`--tx`). Blocks keep their real creation time: nothing about a block's day is ever written.
- An image is a block of kind `image` (`{ file, w, h }`); its text is the caption, its picture a widget decoration. A new image block with an empty caption is still saved. Pictures load only from `wb-file://img/<name>`.
- Keeping the window on top lives in the top bar and the menu only, not in the settings box.
- One hairline at the top: the panel's bottom edge, or the bar's once the page has scrolled. 12px of the page's colour lie under it, the column's width (`::after`, solid: a fade read as a shadow), as the first line starts 12px below it; the panel's last row ends 12px above it.
- The path bar is the page's, under the hairline, never moving it: the column's width only, starting 12px below the hairline, a rounded box of its own shade (`--path-bg`, a shade of ink off the page, never the panel's), the page's colour round it. Its height is all of that: path.ts settles the path by the row just below it (the first with half a pixel showing; it looks through anything over the page there, such as the panel's grip, and when its tries go round, keeps a path that holds every block its own row sits in). The window test's sweep checks every stop, with the panel and without.
- The panel's colour (`--pane-bg`) is a touch of the theme's own colour in the page's (the ink's grey read as dirty), mixed in oklch: 3% light; dark, 5% of it lightened, so it stays in the page's family (look-surfaces: 8% of a blue on a grey page read as navy); the bar above it takes it while it shows.
- Look-surfaces (`docs/build-log/look-surfaces.md`): everything that is the window's and not the page's takes one scale from `:root`, never its own number. Radii `--r-s` / `--r-m` / `--r-l` / `--r-xl` (keys; a row in a menu or a bar button; menus and the format bar; search and settings); shadows `--lift-1` (menus) and `--lift-2` (search, settings), no border on a lifted box; motion `--quick` (under the pointer) and `--enter` on `--drawer` (a box coming in); sizes 11, 12, 13 for the window's words, 15 the page's. A theme's `--radius` stays the page's own (tags, code, pictures).
- Layers are told apart by how light they are, not by lines or colour. Boxes over the page are `--bar-bg`: white when light; dark, the page lightened 7% in oklch (more and their grey words read less than before: measured in every theme). A shade off the page is `--raise-1` (the path). The row a menu's keys are on is `--chosen`, a shade of ink, never the accent; the accent stays for the words typed. Search and settings dim the page only a little (`--dim`). No line under a day's header (`--day-rule: none`) and none between the settings' sections or under the search field.
