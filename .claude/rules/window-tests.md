---
paths:
  - "packages/desktop/test/**"
---

# Tests

- `window.test.ts` opens a real window and drives it with real input events through `smoke-main.ts`. CI runs it on every pull request and on main, unless only documents changed, under `xvfb-run` (job `window`); it is skipped on Linux without a display. On Linux it runs under `xvfb-run -s "-screen 0 1600x1200x24"` (as root, `ELECTRON_DISABLE_SANDBOX=1`); `meta: true` is sent as Ctrl off macOS.
- The window is hidden on macOS and shown on Linux: on Linux a hidden window gets no animation frames (`requestAnimationFrame` never fires). Linux's window has a menu bar, so its page is 27px shorter than the Mac's: an action that presses something scrolls it out from under the panel first, or fails saying what covers it.
- Sizes: compare one thing on the screen with another (equal, within 1px), not with a number. The page's own sizes are named once at the top of `window.test.ts` (`LINE`, `BAR`); a new number goes there, with what it is.
- Rows are `.block:not(.stub, .away)`: the lines there are to see (page.md, habit logs put away); `habitsSeen` gives each day's count of the others (`ticks`). The page sets `data-ready` after Tiptap's first frame and any loading the first screen needs; `body[data-loading]` while a chunk loads.
- Chromium refuses a scripted caret right after the first day header: the `caret` action clicks for `at: 'start'` and fails if any scripted caret is refused.
- `type` inserts text into whatever has the focus; `press` sends real key events (for listeners on keys).
- A mouse press inside a selection drags it: select again from a caret elsewhere.
- A press is on what has come to rest: `habitBar` waits for the bar to have come up and refuses a point outside the window. Measured on its way on a busy machine, a press landed below the window, which counts as a click on the page's blank (step 53: one run in 24).
- `{ size: [w, h] }` sets the page's size. `WASTEBOOK_BUILT=1` uses the page as built, so several runs can go at once on one build (`npm run build:renderer` first).
- Clipboard shortcuts run through the app menu, which scripted keys never reach and whose `MenuItem.click()` does nothing on macOS for these roles: the script finds the item for the shortcut and runs its role (`wc.copy()`, `wc.paste()`, `wc.pasteAndMatchStyle()`). Never call `wc.paste()` directly instead: a wrong accelerator would pass. Await Electron's async `clipboard` before the key that pastes.
- The window tests fail on page warnings and errors; keep those checks.
- Each `open()` run gets its own database when runs must not see each other's saves.
- Node tests set `WASTEBOOK_DB` to a temp file; never touch the user's data.
- The panel's height follows what it holds, so a panel that changes slides the page: every action starts once no `.pane.sliding` is left. A press that scrolls its target into view first waits for that scroll's event (it comes on a later frame, and would close a menu the press opens).
- The clipboard is one for the whole computer: tests that use it never run at the same time as each other (split runs keep them in one group).
- The script quits only once its `SMOKE` line is all written (the write's callback), or a long one is cut short.
