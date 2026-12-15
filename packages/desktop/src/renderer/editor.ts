// The editor's schema and keys. One document; every block is a node that
// holds its line of text and then the blocks under it (ADR 0002).
import { Editor, Extension, Node } from '@tiptap/core';
import { history, redo, undo } from '@tiptap/pm/history';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { parseType, type DocJSON } from './doc.ts';
import type { BlockType } from '../rows.ts';
import { Link, Marks } from './marks.ts';
import { BlockRef, Cited, RefSearch } from './refs.ts';
import { SlashMenu } from './slash.ts';
import { BlockKinds, clearTypeAtStart, clearTypeWhenEmpty, setType, typeAfterEnter } from './kinds.ts';
import { keepEdges } from './load.ts';
import { Dragging } from './drag.ts';
import { FoldToggles, foldHere, indentOpening, keepFolded, outdentOpening, outdentWhenEmpty, unfoldHere } from './fold.ts';
import { moveDown, moveUp } from './outline.ts';
import { selectMore } from './select.ts';
import { PasteText } from './paste.ts';
import { dayLabel, dayOf, timeOf, whenOf } from './clock.ts';
import { mainline } from '../days.ts';
import { Images } from './images.ts';
import { foot } from './foot.ts';

// Either blocks, or a stub first (see Stub). block+ comes first: when the
// editor has to make a node to fill a gap, it makes the first kind listed.
const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+ | (stub block*)' });
const Text = Node.create({ name: 'text', group: 'inline' });
const Line = Node.create({
  name: 'line',
  content: 'inline*', // text, and references to other blocks (step 17, refs.ts)
  // Keep spaces and '\n' as written (Shift+Enter). Without this, whenever the
  // editor reads typed text back from the page it turns a '\n' into a space.
  whitespace: 'pre',
  parseHTML: () => [{ tag: 'div.line' }],
  renderHTML: () => ['div', { class: 'line' }, 0],
});

const Block = Node.create({
  name: 'block',
  content: 'line block*',
  defining: true,
  addAttributes: () => ({
    // Which database block this is. A new block (Enter, paste) has none until
    // it is saved. Never read from pasted HTML, never copied by a split:
    // otherwise two blocks on the page could claim the same id.
    blockId: {
      default: null,
      keepOnSplit: false,
      parseHTML: () => null,
      renderHTML: (a) => (a.blockId ? { 'data-block-id': a.blockId } : {}),
    },
    // When it was written. Shown at its right (data-time) by the Days plugin
    // below, in the zone the user set (step 18c), so a new zone redraws it.
    createdAt: {
      default: null,
      keepOnSplit: false,
      parseHTML: () => null,
      renderHTML: () => ({}),
    },
    // Folded (step 15c, fold.ts): what it holds is not on the page. Stored
    // on the block, set only from the database: a split leaves it on the
    // first half (which keeps the id and what it holds), paste never brings it.
    collapsed: {
      default: false,
      keepOnSplit: false,
      parseHTML: () => false,
      renderHTML: (a) => (a.collapsed ? { 'data-folded': '' } : {}),
    },
    // What kind of block (step 16c, kinds.ts): null for plain text, else a
    // heading and its level, a to-do and whether it is done, or a quote.
    // Not kept by a split (the new half is plain text, or an open to-do:
    // the Enter handler decides). Read back from pasted HTML, checked, so a
    // to-do copied within the page is still one.
    blockType: {
      default: null,
      keepOnSplit: false,
      parseHTML: (el) => parseType({
        kind: el.dataset.kind,
        ...(el.dataset.level !== undefined ? { level: Number(el.dataset.level) } : {}),
        ...(el.dataset.kind === 'todo' ? { done: el.dataset.done !== undefined } : {}),
        ...(el.dataset.kind === 'image' ? { file: el.dataset.file, w: Number(el.dataset.w), h: Number(el.dataset.h) } : {}),
      }),
      renderHTML: (a) => {
        const t = a.blockType as BlockType | null;
        if (!t) return {};
        return {
          'data-kind': t.kind,
          ...(t.kind === 'heading' ? { 'data-level': String(t.level) } : {}),
          ...(t.kind === 'todo' && t.done ? { 'data-done': '' } : {}),
          // An image (step 18c): what copying it within the page needs to make it again.
          ...(t.kind === 'image' ? { 'data-file': t.file, 'data-w': String(t.w), 'data-h': String(t.h) } : {}),
          // A response taken back (step 23): struck through, tag and words (page.css).
          ...(t.kind === 'response' && t.withdrawn ? { 'data-withdrawn': '' } : {}),
        };
      },
    },
  }),
  parseHTML: () => [{ tag: 'div.block' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, class: 'block' }, 0],
  addProseMirrorPlugins: () => [keepFolded],

  addKeyboardShortcuts() {
    return {
      // The default split would move all the text into a new block whenever
      // the caret is at the start, and hand a parent's children to the new
      // block when it is at the end. Either way a block's id would stop
      // following its own text, so those two cases are handled here.
      //
      // Step 16c: Enter on an empty heading, to-do or quote makes it plain
      // text instead; a block made from a to-do is an open to-do (kinds.ts).
      // Step 25c: in an empty block under another, out one level (fold.ts).
      Enter: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (clearTypeWhenEmpty(state, view.dispatch)) return true;
        if (outdentWhenEmpty(state, view.dispatch, view)) return true;
        const next = $from.parent.type.name === 'line' ? typeAfterEnter(($from.node(-1).attrs.blockType as BlockType | null) ?? null) : null;
        const split = () => this.editor.chain().splitListItem('block').command(({ tr }) => {
          const $at = tr.selection.$from;
          if (next && $at.parent.type.name === 'line') setType(tr, $at.before(-1), next);
          return true;
        }).run();
        if (!empty || $from.parent.type.name !== 'line') return split();
        const lineNode = $from.parent;
        const blockNode = $from.node(-1);
        const fresh = () => state.schema.nodes.block!.create(next ? { blockType: next } : null, state.schema.nodes.line!.create());
        if ($from.parentOffset === 0 && lineNode.content.size > 0) {
          // At the start: a blank block above; the text stays in its own block.
          view.dispatch(state.tr.insert($from.before(-1), fresh()).scrollIntoView());
          return true;
        }
        if ($from.parentOffset === lineNode.content.size && blockNode.childCount > 1) {
          // At the end of a block that has children: a new first child.
          const at = $from.after(); // just after the line, inside the block
          const tr = state.tr.insert(at, fresh());
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
          return true;
        }
        const kind = (blockNode.attrs.blockType as BlockType | null)?.kind;
        if ($from.parentOffset === lineNode.content.size && (kind === 'response' || kind === 'habit_log')) {
          // Step 23: at the end of a response, empty or not: a new block right
          // after it, under the same item block. The default would lift an
          // empty one out of its item block, which keepAnswers refuses.
          // Step 41: the same after a habit log: most have no words of their
          // own, and the default does nothing on an empty top-level line, so
          // what was typed next went into the log's words.
          const at = $from.after(-1);
          const tr = state.tr.insert(at, fresh());
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
          return true;
        }
        return split();
      },
      // A line break inside the block: the block's text holds a '\n' (shown
      // by the editor's white-space: pre-wrap), not a node of its own, so the
      // saved content, search and the AI all see an ordinary newline. Always
      // handled: the browser's own Shift+Enter would insert a <br>.
      'Shift-Enter': () => {
        const { state, view } = this.editor;
        const { $from, $to } = state.selection;
        if ($from.parent.type.name !== 'line' || $to.parent !== $from.parent) return true;
        view.dispatch(state.tr.insertText('\n').scrollIntoView());
        return true;
      },
      // Indent, outdent, move past a sibling (outline.ts). Always handled:
      // Tab is never passed on to the browser. Under a folded block, or on
      // one with blocks after it, Tab and Shift+Tab unfold it first (fold.ts).
      Tab: () => indentOpening(this.editor.state, this.editor.view.dispatch, this.editor.view),
      'Shift-Tab': () => outdentOpening(this.editor.state, this.editor.view.dispatch, this.editor.view),
      // Fold, unfold (fold.ts).
      'Mod-ArrowUp': () => foldHere(this.editor.state, this.editor.view.dispatch, this.editor.view),
      'Mod-ArrowDown': () => unfoldHere(this.editor.state, this.editor.view.dispatch, this.editor.view),
      'Alt-Shift-ArrowUp': () => moveUp(this.editor.state, this.editor.view.dispatch),
      'Alt-Shift-ArrowDown': () => moveDown(this.editor.state, this.editor.view.dispatch),
      // A bit more each time: the line, its block, the block around it (select.ts).
      'Mod-a': () => selectMore(this.editor.state, this.editor.view.dispatch),
      // At the start of a heading, to-do or quote: plain text again (kinds.ts).
      // At the start of any other block: join its text onto the line just above it.
      Backspace: () => {
        if (clearTypeAtStart(this.editor.state, this.editor.view.dispatch)) return true;
        const { $from, empty } = this.editor.state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.pos <= 2) return false;
        return this.editor.commands.joinTextblockBackward();
      },
    };
  },
});

// A block whose own line is further up the page, not loaded yet: it holds
// only the loaded blocks under it, so they keep their depth. Only ever first
// in the document or first in another stub (load.ts), never made by pasting.
// No line, so the caret never goes into one; keepEdges stops edits removing it.
const Stub = Node.create({
  name: 'stub',
  content: 'block+ | (stub block*)',
  isolating: true,
  addAttributes: () => ({
    blockId: { default: null, parseHTML: () => null, renderHTML: (a) => ({ 'data-block-id': a.blockId }) },
    createdAt: { default: null, parseHTML: () => null, renderHTML: () => ({}) }, // for the day header
    text: { default: '', parseHTML: () => '', renderHTML: () => ({}) }, // its line, for the path (path.ts); not shown in place
  }),
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, class: 'block stub' }, 0],
  addProseMirrorPlugins: () => [keepEdges],
});

// The block being edited: its line gets the class 'editing' (page.css draws
// a soft background behind it, so you can see where the block starts and
// ends). Only while the selection is inside one line; a decoration, never saved.
const EditingBlock = Extension.create({
  name: 'editingBlock',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations(state) {
          const { $from, $to } = state.selection;
          if ($from.parent.type.name !== 'line' || $to.parent !== $from.parent) return DecorationSet.empty;
          const at = $from.before();
          return DecorationSet.create(state.doc, [Decoration.node(at, at + $from.parent.nodeSize, { class: 'editing' })]);
        },
      },
    }),
  ],
});

const History = Extension.create({
  name: 'history',
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts: () => ({
    'Mod-z': ({ editor }) => undo(editor.state, editor.view.dispatch),
    'Shift-Mod-z': ({ editor }) => redo(editor.state, editor.view.dispatch),
  }),
});

// When each block was written, in the zone the user set (step 18c): a date
// header above the first top-level block of each day, and each block's time
// at its right (data-time, drawn by page.css). Headers follow the page's line
// of days (`mainline`, days.ts: found in 0.18.3, a line written today in the
// middle of yesterday split yesterday in two): only top-level blocks on that
// line start a day. A block written on another day than the one it sits
// under (off the line, or a child written later than its parent's day) shows
// that day by its time (`whenOf`: 今天 09:05, 12月9日), and is marked
// `data-dated` for the room it takes. Both are decorations, never saved,
// worked out again when the page changes or the zone does (a transaction
// with this key's meta: `redrawTimes`).
export const daysKey = new PluginKey<DecorationSet>('days');

function days(state: EditorState): DecorationSet {
  const decos: Decoration[] = [];
  const now = Date.now();
  const tops: { node: PMNode; offset: number; day: string | null }[] = [];
  state.doc.forEach((node: PMNode, offset: number) => {
    const at = node.attrs.createdAt as number | null;
    tops.push({ node, offset, day: at === null ? null : dayOf(at) });
  });
  const on = mainline(tops.map((t) => t.day));
  const under = new Map<number, string>(); // each top-level block's position: the day it sits under ('' above the first)
  let day = '';
  tops.forEach(({ node, offset, day: d }, i) => {
    if (on[i] && d !== day) {
      day = d!;
      const at = node.attrs.createdAt as number;
      const { date, near } = dayLabel(at, now);
      const key = `${day} ${near ?? ''}`;
      const shown = day;
      decos.push(Decoration.widget(offset, () => {
        const h = document.createElement('h2');
        h.contentEditable = 'false';
        h.dataset.day = shown; // YYYY-MM-DD, for tests and anyone reading the page
        const s = document.createElement('span');
        s.className = 'date';
        s.textContent = date;
        h.append(s);
        if (near) { const n = document.createElement('span'); n.className = 'near'; n.textContent = near; h.append(n); }
        return h;
      }, { side: -1, key }));
    }
    under.set(offset, day);
  });
  let section = '';
  state.doc.descendants((node, pos, parent) => {
    if (node.type.name === 'line') return false;
    if (parent === state.doc) section = under.get(pos) ?? '';
    const at = node.attrs.createdAt as number | null;
    if (node.type.name === 'block' && at !== null) {
      const own = dayOf(at) === section;
      decos.push(Decoration.node(pos, pos + node.nodeSize, own ? { 'data-time': timeOf(at) } : { 'data-time': whenOf(at, now), 'data-dated': '' }));
    }
    return true;
  });
  return DecorationSet.create(state.doc, decos);
}

const Days = Extension.create({
  name: 'dayHeaders',
  addProseMirrorPlugins: () => [
    new Plugin({
      key: daysKey,
      state: {
        init: (_, state) => days(state),
        apply: (tr, set, _old, state) => (tr.docChanged || tr.getMeta(daysKey) ? days(state) : set),
      },
      props: { decorations: (state) => daysKey.getState(state) },
    }),
  ],
});

/** Draw every day header and time again (the zone changed): no change to the document, not in undo history, nothing to save. */
export const redrawTimes = (editor: Editor): void => {
  editor.view.dispatch(editor.state.tr.setMeta(daysKey, true).setMeta('addToHistory', false));
};

/** The editor's schema and behaviour, without a window: tests build the schema from this with `getSchema`. */
export const extensions = [Doc, Text, Line, Block, Stub, Images, PasteText, EditingBlock, History, Days, FoldToggles, Dragging, BlockKinds, ...Marks, Link, BlockRef, RefSearch, SlashMenu, Cited];

const topEdge = (): number => document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 38;

export function createEditor(element: HTMLElement, content: DocJSON, more: Extension[] = []): Editor {
  return new Editor({
    element,
    content,
    injectCSS: false, // the page's CSP allows only page.css
    extensions: [...extensions, ...more],
    // Bringing the caret into view keeps it clear of the top bar (step 18c),
    // which floats over the page, and of the panel under it (step 22): a
    // caret above where the top bar ends now counts as out of sight
    // (threshold), and is brought 18px below it (margin). ProseMirror reads
    // both each time it scrolls. Step 41: the same at the bottom while the
    // habit bar is there: the line being written is never under it.
    editorProps: {
      scrollThreshold: { get top() { return topEdge(); }, get bottom() { return foot.h && foot.h + 8; }, left: 0, right: 0 }, // +8: ProseMirror measures the caret's glyph, a few px above its line's bottom (found by the window test: 3px under the bar)
      scrollMargin: { get top() { return topEdge() + 18; }, get bottom() { return foot.h + 24; }, left: 0, right: 0 },
    },
  });
}
