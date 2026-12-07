// Pasting text (steps 16a, 16b).
//
// - ⌘V: each line of the text becomes a block, and its indentation (tabs or
//   spaces) says how deep: a line indented more than the one above goes
//   under it. An outline copied from Logseq, Notion, a Markdown file or an
//   indented text file comes in as the same outline.
// - ⌘⇧V (the app menu's "Paste and Match Style", app.ts; ProseMirror knows it
//   from the Shift held on the key): all of it, line breaks included, goes
//   into the line where the caret is: one block.
//
// Where the blocks go: the first line goes into the caret's line, at the
// caret, like any pasted text. The lines after it follow right below, at the
// depth they had. Whatever came after the caret stays where it was on
// screen, just below them: the rest of the caret's line goes at the end of
// the last pasted line, and the blocks that were under the caret's block keep
// their depth (they end up under the last pasted block at its first level).
// That is ProseMirror's own way of putting an open slice in place: one step,
// in which the blocks already there are never rebuilt (their ids, the caret,
// undo history and 未存 marks follow them).
//
// Rich text from other apps (a web page, Notes, VS Code) is pasted from its
// plain text: blocks have no formatting yet (step 16d), and the plain text
// keeps the line breaks as shown. What this editor copied itself (its HTML
// carries `data-pm-slice`) is still pasted as the blocks it copied.
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { folding, foldedHoldsBlocks } from './fold.ts';

export type PastedLine = { text: string; level: number };

/** A list item's marker, after the indentation: '-', '*', '+' or '•', then a space. Numbers ('1.') stay: they are what the line says. */
const MARKER = /^[-*+•][ \t]+/;
const TAB = 4; // a tab counts as 4 columns, when tabs and spaces are mixed

/**
 * The lines of a pasted text, each with its level: 0 for the first line's
 * indentation, one more for each step in. A line is never more than one
 * level deeper than the one above it, and a line less indented than the
 * first is at level 0. Blank lines are left out.
 *
 * If the first line starts with a list marker, the text is read as a list:
 * markers are taken off, and a line without one continues the item above it
 * (joined with '\n'), as a Logseq block or a Markdown item that runs over
 * several lines does.
 */
export function outlineOf(text: string): PastedLine[] {
  const raw = text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
  if (raw.length === 0) return [];
  const indentOf = (l: string) => l.match(/^[ \t]*/)![0];
  const list = MARKER.test(raw[0]!.slice(indentOf(raw[0]!).length));
  const out: PastedLine[] = [];
  const widths: number[] = []; // the indentation of each level open so far, outermost first
  for (const l of raw) {
    const indent = indentOf(l);
    let body = l.slice(indent.length).trimEnd();
    if (list) {
      const m = MARKER.exec(body + ' ');
      if (!m) { out[out.length - 1]!.text += '\n' + body; continue; }
      body = (body + ' ').slice(m[0].length).trimEnd();
    }
    let w = 0;
    for (const c of indent) w = c === '\t' ? (Math.floor(w / TAB) + 1) * TAB : w + 1;
    while (widths.length && widths[widths.length - 1]! > w) widths.pop();
    if (!widths.length || widths[widths.length - 1]! < w) widths.push(w);
    out.push({ text: body, level: widths.length - 1 });
  }
  return out;
}

/**
 * What ⌘V puts in place for `text`: a slice of blocks, open at the start
 * (the first line goes into the caret's line) and at the end (what followed
 * the caret joins the last line). One line is plain text; nothing is an empty slice.
 */
export function outlineSlice(schema: Schema, text: string): Slice {
  const lines = outlineOf(text);
  if (lines.length === 0) return Slice.empty;
  if (lines.length === 1) return new Slice(Fragment.from(lines[0]!.text ? schema.text(lines[0]!.text) : []), 0, 0);
  const block = (i: number): [PMNode, number] => {
    const under: PMNode[] = [];
    let j = i + 1;
    while (j < lines.length && lines[j]!.level > lines[i]!.level) { const [n, next] = block(j); under.push(n); j = next; }
    const t = lines[i]!.text;
    return [schema.nodes.block!.create(null, [schema.nodes.line!.create(null, t ? schema.text(t) : null), ...under]), j];
  };
  const top: PMNode[] = [];
  for (let i = 0; i < lines.length;) { const [n, next] = block(i); top.push(n); i = next; }
  // Open: the first block and its line; at the end, every block down to the last line, and that line.
  return new Slice(Fragment.from(top), 2, lines[lines.length - 1]!.level + 2);
}

/** ⌘⇧V: the whole text into the caret's line. */
const plainSlice = (schema: Schema, text: string) => {
  const t = text.replace(/\r\n?/g, '\n');
  return new Slice(t ? Fragment.from(schema.text(t)) : Fragment.empty, 0, 0);
};

let readAsText = false; // set while ProseMirror parses a paste from its plain text (clipboardTextParser), read by handlePaste

export const PasteText = Extension.create({
  name: 'pasteText', // not 'paste': Tiptap has a built-in extension by that name
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        // Before ProseMirror reads the paste. A drop of text is parsed by
        // clipboardTextParser too but never reaches handlePaste, so the flag
        // is cleared here, not only there.
        handleDOMEvents: { paste: () => { readAsText = false; return false; } },
        // Called when the clipboard has only plain text, or for ⌘⇧V.
        clipboardTextParser(text, $context, plain) {
          readAsText = true;
          const schema = $context.doc.type.schema;
          if (plain) return $context.parent.type.name === 'line' ? plainSlice(schema, text) : (null as unknown as Slice); // null: the editor's own parsing
          return outlineSlice(schema, text);
        },
        // Called for every paste, with what ProseMirror made of it.
        handlePaste(view, event, slice) {
          const fromText = readAsText;
          readAsText = false;
          const html = event.clipboardData?.getData('text/html') ?? '';
          const text = event.clipboardData?.getData('text/plain') ?? '';
          const foreign = !fromText && html !== '' && !html.includes('data-pm-slice') && text !== '';
          if (foreign) return paste(view, outlineSlice(view.state.schema, text));
          return paste(view, slice, true);
        },
      },
    }),
  ],
});

/**
 * Put `slice` where the selection is, as ProseMirror's own paste does. If
 * that would put blocks inside a folded block (lines indented under the
 * first, pasted into a folded block's line), unfold it first, as Tab does
 * (fold.ts); if it cannot be unfolded, nothing happens. `orLeave`: when
 * nothing needs doing first, leave the paste to ProseMirror (return false).
 */
function paste(view: EditorView, slice: Slice, orLeave = false): boolean {
  const tr = view.state.tr.replaceSelection(slice);
  if (foldedHoldsBlocks(tr.doc)) {
    const { $from } = view.state.selection;
    const at = $from.parent.type.name === 'line' ? $from.before(-1) : -1;
    if (at < 0 || !view.state.doc.nodeAt(at)?.attrs.collapsed || !folding.run?.(at, false, true)) return true;
  } else if (orLeave) return false;
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}
