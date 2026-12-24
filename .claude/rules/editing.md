---
paths:
  - "packages/desktop/src/renderer/editor.ts"
  - "packages/desktop/src/renderer/blank.ts"
  - "packages/desktop/src/renderer/logs.ts"
  - "packages/desktop/src/renderer/day-heads.ts"
  - "packages/desktop/src/renderer/outline.ts"
  - "packages/desktop/src/renderer/select.ts"
  - "packages/desktop/src/renderer/drag.ts"
  - "packages/desktop/src/renderer/paste.ts"
  - "packages/desktop/src/renderer/kinds.ts"
  - "packages/desktop/src/renderer/marks.ts"
  - "packages/desktop/src/renderer/format-bar.ts"
  - "packages/desktop/src/renderer/slash.ts"
---

# Editing on the page

## Indent, move, select

- Tab / Shift+Tab / ⌥⇧↑ / ⌥⇧↓ are `indent`, `outdent`, `moveUp`, `moveDown` (outline.ts) on `selectedBlocks`. They always return true, so Tab never leaves the editor. Each key that reaches the line above or below (these, Backspace, Delete) goes through `across` (logs.ts) first: habit logs put away may lie between (page.md). Shift+Tab takes the blocks after it along as children, so nothing moves on screen. Tab under a folded block unfolds it first.
- Indent and outdent move a closing token with one `ReplaceAroundStep` (`takeIn` / `letGo`); a move past a sibling re-inserts that sibling, never the selected blocks. Never use ProseMirror's `lift`: stubs are `isolating`.
- ⌘A is `selectMore` (select.ts): the line's text, its block, the block around it, up to the top. Never the browser's select all.
- Enter in an empty block under another is Shift+Tab (`outdentWhenEmpty`, fold.ts), after `clearTypeWhenEmpty`; at the top level it does nothing.

## The blank under the last line (blank.ts)

- A click there puts the caret in a new top-level block at the page's end, or in the empty one already there, looking past logs put away (`blockAtEnd`; not one saved on an earlier day). Only a plain click that begins and ends on the blank: not a drag, not with a key held, not a press that closes a menu or lets go of a field, not while rows below are unloaded. Taken on `pointerdown`, because menus close on `mousedown`.

## Dragging (drag.ts)

- A block is dragged by its bullet. The press is taken in the `Dragging` plugin's `handleDOMEvents.mousedown`, before the editor's own handling; never on a listener on the editor's element (a click that ends without a drop would select the whole block). A click on the bullet never folds.
- Never the browser's drag and drop: HTML carries no block ids, so the block would be saved as deleted plus new. `moveBlock` moves the node; `dropAt` refuses a drop into itself or one that leaves it in place.

## Line breaks and paste

- A line break inside a block is `'\n'` in its text, everywhere. Never a hard-break node or break run. The `line` node is `whitespace: 'pre'`; Shift+Enter is always the editor's.
- ⌘V of text goes through paste.ts: `outlineOf` reads lines and levels (one level per deeper indent, never more than one below the line above; list markers off), `outlineSlice` makes an open slice, `replaceSelection` places it. Never re-insert the caret's block or its children. Pasted blocks have no `blockId`. A line starting with a marker (`markerAt`) is that kind. Tests paste through `pasteTr`.
- ⌘⇧V is the menu's `pasteAndMatchStyle`: a `plain` paste goes into the current line (`clipboardTextParser`). HTML from another app is pasted as its `text/plain`; HTML this editor copied (`data-pm-slice`) as its blocks. `readAsText` tells them apart and is cleared on every `paste` event.
- A paste into a folded block unfolds it with `fit`; if it does not fit, nothing happens.

## Kinds (kinds.ts)

- On the page and the wire a kind is one value, `BlockType` (rows.ts; null = text), the `blockType` attribute of a block. `parseType` (doc.ts) is the page's one check; `typeOf` / `kindOf` (page.ts) convert to core's kind and props.
- A marker typed at a line's start (`# `, `## `, `### `, `[] `, `[ ] `, `[x] `, `> `, `【】 `, `》 `) is an input rule: the marker leaves the text, the type is set with one attribute step. Only when the text before the caret is exactly the marker.
- A fixed kind (`isFixed`: an image, an item block, a response, a habit log, a slot block) never changes by a marker, Backspace, Enter, ⌘Enter or the / menu (`keepFixed` refuses the step anyway). Item blocks and responses carry only `data-kind` in their HTML, so a copy pasted within the page is plain text. Their tag (`tagOf`: 事项, or the answer) is a widget inside the line, before the caret's place: test helpers that look for a line's text skip `[contenteditable=false]`.
- A habit (step 40, habits.ts) is set, changed and taken back only from the block menu's 设成微习惯… / 微习惯…, which open one form: each valid field is one `setType` (an ordinary edit, in undo); `readForm` is the form's check, by core's ranges (1–20 times, 10–3600 seconds, 1–9999). Never by a marker or the / menu. Like a heading, Backspace at its start or Enter on its empty line makes it text. The form's choices (`TIMES_CHOICES`, `SECONDS_CHOICES`) must stay inside those ranges; its top and the habit's line say the settings with one function (`settingsWords`). A habit has the item's tag, 习惯 (`tagOf`). Its limits are `HABIT_LIMITS` (rows.ts), the page's one copy of core's, held to core's by a test: change both together. A copied habit pastes as plain text (its HTML carries only its kind). The form (`showForm`) edits a `HabitTarget`: on the page, through the editor (one undoable edit a change); from the panel (step 40b), through main. A habit log is fixed (`isFixed`), has no menu, and is a line of its own. Enter at its line's end, words or none, makes a new top-level block right under it (step 41, as at a response's end): most logs have no words, and the default does nothing on an empty top-level line, so what was typed next went into the log.
- `blockType` has `keepOnSplit: false`; Enter from a to-do makes an open to-do; Enter on an empty typed line, or Backspace at its start, makes it text. ⌘Enter makes a to-do or ticks it. Ticking the box is an ordinary edit. A heading changes only its own line's size.

## Marks (marks.ts)

- The marks are ours, not Tiptap's packages: typed patterns must work right after a Chinese character. Editor names (`bold`, `italic`, `strike`, `code`, `link`) map to stored ones only through `MARK_NAMES` (doc.ts); `canonRuns` / `parseRuns` / `sameRuns` are the page's one form. `code` excludes the other marks and runs no input rules.
- `link` is `inclusive: false`. A plain click edits; ⌘-click opens (`linkOpener`). Autolink on a space or Chinese punctuation, never on Enter (the rule would type the '\n' into the block).

## Format bar (format-bar.ts)

- Only what acts on words inside a line: the four formats and a link. A block's kind and a reference belong to the / menu, never the bar. Buttons run the same `toggleMark` as the keys.
- `barFor` (pure, tested in Node) decides: only a `TextSelection` holding words. Hidden while selecting with the mouse, composing, dragging, after Escape (until the selection changes), and when the editor has no focus, except while the link field has it.
- Its `mousedown` is prevented (except on the link field), so it never takes the focus or selection. It is placed at once on each transaction, scroll and resize, never on an animation frame (a hidden window runs none); after mouseup it waits `setTimeout 0` for ProseMirror's selection.
- The link button opens a field (`.link-row`); Enter links the words it was opened for, only for an address `hrefOf` accepts (a bare domain becomes https). Pressed on linked words, it takes the link off.

## The / menu (slash.ts)

- `/` (or `、`, what the Chinese input method types) as the first thing on a line opens it: 正文, three headings, 待办, 引述, 引用. Words after it narrow it (`slashItems`: the name, or the start of an English word; no pinyin). ↑↓, Enter / Tab, a click; Escape leaves the `/` as text and keeps the menu closed for it. Never in an image's caption.
- Taking one deletes the `/` and its words, then does what typing the marker does (`slashTr`: one `setType` step). 引用 types `((` so the (( box opens; Escape there takes that `((` out again (`fromMenu`, refs.ts).
