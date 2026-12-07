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
// Block kinds (step 16c): a line that starts with a marker typing takes
// ('# ', '[ ] ', '[x] ', '> ', ...; kinds.ts) becomes a heading, a to-do or a
// quote, and the marker leaves its text. So a Markdown or Notion to-do list
// ('- [ ] milk') comes in as to-dos. If the first line has one, it goes into
// the caret's block only when the caret is at the start of its line (the
// block takes its kind, as typing the marker there would do); anywhere else
// it starts a block of its own at the caret, as if Enter were pressed there.
//
// Links (step 17): an address in the pasted text becomes a link (links.ts,
// `findLinks`), as typing one does. An address pasted over selected words in
// one line makes those words a link to it.
//
// Rich text from other apps (a web page, Notes, VS Code) is pasted from its
// plain text: blocks have no formatting yet (step 16d), and the plain text
// keeps the line breaks as shown. What this editor copied itself (its HTML
// carries `data-pm-slice`) is still pasted as the blocks it copied.
import { Extension } from '@tiptap/core';
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { folding, foldedHoldsBlocks } from './fold.ts';
import { markerAt, setType } from './kinds.ts';
import type { BlockType } from '../rows.ts';
import { LINK } from './doc.ts';
import { findLinks, linkOk } from './links.ts';

/** A line's words as text nodes, any address in them a link. */
export function linkedText(schema: Schema, t: string): PMNode[] {
  const out: PMNode[] = [];
  let at = 0;
  for (const l of findLinks(t)) {
    if (l.from > at) out.push(schema.text(t.slice(at, l.from)));
    out.push(schema.text(t.slice(l.from, l.to), [schema.marks[LINK]!.create({ href: l.href })]));
    at = l.to;
  }
  if (at < t.length) out.push(schema.text(t.slice(at)));
  return out;
}

/** A pasted line: its text, its level, and the type its marker asked for (the marker as written in `marker`, '' if none). */
export type PastedLine = { text: string; level: number; type: BlockType | null; marker: string };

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
 * several lines does. A heading ('# ') is never part of a list: a Markdown
 * text that opens with one and goes on with a list is still read as a list.
 *
 * A line (after any list marker) starting with a block marker ('# ', '[ ] ',
 * '> ', ...) has that type, and the marker leaves its text.
 */
export function outlineOf(text: string): PastedLine[] {
  const raw = text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
  if (raw.length === 0) return [];
  const indentOf = (l: string) => l.match(/^[ \t]*/)![0];
  const isHeading = (body: string) => markerAt(body)?.type.kind === 'heading';
  const firstItem = raw.map((l) => l.slice(indentOf(l).length)).find((b) => !isHeading(b));
  const list = firstItem !== undefined && MARKER.test(firstItem);
  const out: PastedLine[] = [];
  const widths: number[] = []; // the indentation of each level open so far, outermost first
  for (const l of raw) {
    const indent = indentOf(l);
    let body = l.slice(indent.length).trimEnd();
    if (list && !isHeading(body)) {
      const m = MARKER.exec(body + ' ');
      if (!m && out.length) { out[out.length - 1]!.text += '\n' + body; continue; }
      if (m) body = (body + ' ').slice(m[0].length).trimEnd();
    }
    // '[ ]' alone (its space trimmed with the line's end) is still an empty to-do; a lone '#' or '>' is text.
    const k = markerAt(body) ?? (/^(\[[ xX]?\]|【[ xX]?】)$/.test(body) ? markerAt(body + ' ') : null);
    const marker = k ? (body.startsWith(k.marker) ? k.marker : body) : '';
    if (k) body = body.slice(marker.length);
    let w = 0;
    for (const c of indent) w = c === '\t' ? (Math.floor(w / TAB) + 1) * TAB : w + 1;
    while (widths.length && widths[widths.length - 1]! > w) widths.pop();
    if (!widths.length || widths[widths.length - 1]! < w) widths.push(w);
    out.push({ text: body, level: widths.length - 1, type: k ? k.type : null, marker });
  }
  return out;
}

/**
 * The slice for these lines: blocks open at the start (the first line goes
 * into the caret's line) and at the end (what followed the caret joins the
 * last line). One line is plain text; none is an empty slice. The first
 * line's type is not in it (it is the caret's block's to take, `pasteTr`):
 * its marker is put back into its text.
 */
function sliceOf(schema: Schema, lines: PastedLine[]): Slice {
  if (lines.length === 0) return Slice.empty;
  const textOf = (i: number) => (i === 0 ? lines[0]!.marker : '') + lines[i]!.text;
  if (lines.length === 1) return new Slice(Fragment.from(linkedText(schema, textOf(0))), 0, 0);
  const block = (i: number): [PMNode, number] => {
    const under: PMNode[] = [];
    let j = i + 1;
    while (j < lines.length && lines[j]!.level > lines[i]!.level) { const [n, next] = block(j); under.push(n); j = next; }
    const t = textOf(i);
    const attrs = i > 0 && lines[i]!.type ? { blockType: lines[i]!.type } : null;
    return [schema.nodes.block!.create(attrs, [schema.nodes.line!.create(null, linkedText(schema, t)), ...under]), j];
  };
  const top: PMNode[] = [];
  for (let i = 0; i < lines.length;) { const [n, next] = block(i); top.push(n); i = next; }
  // Open: the first block and its line; at the end, every block down to the last line, and that line.
  return new Slice(Fragment.from(top), 2, lines[lines.length - 1]!.level + 2);
}

/** What ⌘V of `text` would put in place, wherever the selection is (a drop of text uses it too). */
export const outlineSlice = (schema: Schema, text: string): Slice => sliceOf(schema, outlineOf(text));

/**
 * ⌘V of `text` where the selection is: the lines put in place. If the first
 * line has a block marker: at the start of a line the caret's block takes its
 * type; anywhere else the line becomes a block of its own, starting at the caret.
 */
export function pasteTr(state: EditorState, text: string): Transaction {
  const lines = outlineOf(text);
  const { $from } = state.selection;
  const atStart = $from.parent.type.name === 'line' && $from.parentOffset === 0;
  const first = lines[0];
  const type = atStart && first?.type ? first.type : null;
  if (type) lines[0] = { ...first!, marker: '' };
  else if (first?.type) lines.unshift({ text: '', level: 0, type: null, marker: '' }); // nothing joins the caret's line: the split is the Enter
  const tr = state.tr.replaceSelection(sliceOf(state.schema, lines));
  if (type) setType(tr, tr.mapping.map($from.before(-1)), type);
  return tr;
}

/** ⌘⇧V: the whole text into the caret's line. */
const plainSlice = (schema: Schema, text: string) => {
  const t = text.replace(/\r\n?/g, '\n');
  return new Slice(Fragment.from(linkedText(schema, t)), 0, 0);
};

// How ProseMirror read the paste under way: from its plain text as ⌘⇧V
// ('plain'), from its plain text ('text'), or from its HTML (null). Set by
// clipboardTextParser, read by handlePaste.
let readAs: 'plain' | 'text' | null = null;

export const PasteText = Extension.create({
  name: 'pasteText', // not 'paste': Tiptap has a built-in extension by that name
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        // Before ProseMirror reads the paste. A drop of text is parsed by
        // clipboardTextParser too but never reaches handlePaste, so the flag
        // is cleared here, not only there.
        handleDOMEvents: { paste: () => { readAs = null; return false; } },
        // Called when the clipboard has only plain text, or for ⌘⇧V.
        clipboardTextParser(text, $context, plain) {
          readAs = plain ? 'plain' : 'text';
          const schema = $context.doc.type.schema;
          if (plain) return $context.parent.type.name === 'line' ? plainSlice(schema, text) : (null as unknown as Slice); // null: the editor's own parsing
          return outlineSlice(schema, text);
        },
        // Called for every paste, with what ProseMirror made of it.
        handlePaste(view, event, slice) {
          const how = readAs;
          readAs = null;
          const html = event.clipboardData?.getData('text/html') ?? '';
          const text = event.clipboardData?.getData('text/plain') ?? '';
          // ⌘⇧V, or blocks this editor copied (HTML with data-pm-slice): ProseMirror's slice as it is.
          const ours = how === 'plain' || (how === null && (html.includes('data-pm-slice') || text === ''));
          // An address pasted over words selected in one line: those words link to it.
          if (!ours && linkOver(view.state, text.trim())) { view.dispatch(linkOver(view.state, text.trim())!.setMeta('paste', true).setMeta('uiEvent', 'paste')); return true; }
          return paste(view, ours ? (s) => s.tr.replaceSelection(slice) : (s) => pasteTr(s, text), ours);
        },
      },
    }),
  ],
});

/** The words selected in one line made a link to `href`, if `href` is an address and there are such words; else null. */
export function linkOver(state: EditorState, href: string): Transaction | null {
  const { $from, $to, empty } = state.selection;
  if (empty || !linkOk(href) || $from.parent !== $to.parent || $from.parent.type.name !== 'line') return null;
  const link = state.schema.marks[LINK]!;
  return state.tr.removeMark($from.pos, $to.pos, link).addMark($from.pos, $to.pos, link.create({ href }));
}

/**
 * Put what `make` builds in place, as ProseMirror's own paste does. If
 * that would put blocks inside a folded block (lines indented under the
 * first, pasted into a folded block's line), unfold it first, as Tab does
 * (fold.ts); if it cannot be unfolded, nothing happens. `orLeave`: when
 * nothing needs doing first, leave the paste to ProseMirror (return false).
 */
function paste(view: EditorView, make: (state: EditorState) => Transaction, orLeave = false): boolean {
  const tr = make(view.state);
  if (foldedHoldsBlocks(tr.doc)) {
    const { $from } = view.state.selection;
    const at = $from.parent.type.name === 'line' ? $from.before(-1) : -1;
    if (at < 0 || !view.state.doc.nodeAt(at)?.attrs.collapsed || !folding.run?.(at, false, true)) return true;
  } else if (orLeave) return false;
  view.dispatch(make(view.state).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}
