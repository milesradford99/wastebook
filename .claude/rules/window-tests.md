---
paths:
  - "packages/desktop/test/**"
---

# Tests

- `window.test.ts` opens a real hidden window and drives it with real input events through `smoke-main.ts`. It is skipped on Linux without a display (CI): run it locally before each commit. On Linux it runs under `xvfb-run` (as root, `ELECTRON_DISABLE_SANDBOX=1`); `meta: true` is sent as Ctrl off macOS.
- Rows are `.block:not(.stub)`. The page sets `data-ready` after Tiptap's first frame and any loading the first screen needs; `body[data-loading]` while a chunk loads.
- Chromium refuses a scripted caret right after the first day header: the `caret` action clicks for `at: 'start'` and fails if any scripted caret is refused.
- `type` inserts text into whatever has the focus; `press` sends real key events (for listeners on keys).
- A mouse press inside a selection drags it: select again from a caret elsewhere.
- Clipboard shortcuts run through the app menu, which scripted keys never reach and whose `MenuItem.click()` does nothing on macOS for these roles: the script finds the item for the shortcut and runs its role (`wc.copy()`, `wc.paste()`, `wc.pasteAndMatchStyle()`). Never call `wc.paste()` directly instead: a wrong accelerator would pass. Await Electron's async `clipboard` before the key that pastes.
- The window tests fail on page warnings and errors; keep those checks.
- Each `open()` run gets its own database when runs must not see each other's saves.
- Node tests set `WASTEBOOK_DB` to a temp file; never touch the user's data.
- The panel's height follows what it holds, so a panel that changes slides the page: every action starts once no `.pane.sliding` is left. A press that scrolls its target into view first waits for that scroll's event (it comes on a later frame, and would close a menu the press opens).
