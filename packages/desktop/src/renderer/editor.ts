// The editor's schema and keys. One document; every block is a node that
// holds its line of text and then the blocks under it (ADR 0002).
import { Editor, Extension, Node } from '@tiptap/core';
import { history, redo, undo } from '@tiptap/pm/history';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { parseType, type DocJSON } from './doc.ts';
import type { BlockType } from '../rows.ts';
import { BlockKinds, clearTypeAtStart, clearTypeWhenEmpty, setType, typeAfterEnter } from './kinds.ts';
import { keepEdges } from './load.ts';
import { Dragging } from './drag.ts';
import { FoldToggles, foldHere, indentOpening, keepFolded, outdentOpening, unfoldHere } from './fold.ts';
import { moveDown, moveUp } from './outline.ts';
import { selectMore } from './select.ts';

const p2 = (n: number) => String(n).padStart(2, '0');
export const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const timeOf = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };

// Either blocks, or a stub first (see Stub). block+ comes first: when the
// editor has to make a node to fill a gap, it makes the first kind listed.
const Doc = Node.create({ name: 'doc', topNode: true, content: 'block+ | (stub block*)' });
const Text = Node.create({ name: 'text', group: 'inline' });
const Line = Node.create({
  name: 'line',
  content: 'text*',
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
    createdAt: {
      default: null,
      keepOnSplit: false,
      parseHTML: () => null,
      renderHTML: (a) => (a.createdAt ? { 'data-time': timeOf(a.createdAt as number) } : {}),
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
      }),
      renderHTML: (a) => {
        const t = a.blockType as BlockType | null;
        if (!t) return {};
        return {
          'data-kind': t.kind,
          ...(t.kind === 'heading' ? { 'data-level': String(t.level) } : {}),
          ...(t.kind === 'todo' && t.done ? { 'data-done': '' } : {}),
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
      Enter: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (clearTypeWhenEmpty(state, view.dispatch)) return true;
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

// Pasting plain text. ⌘⇧V (the app menu's "Paste and Match Style", app.ts;
// ProseMirror knows it from the Shift held on the key) puts all of it, line
// breaks included, into the line where the caret is: one block. Any other
// paste is left to the editor (step 16b splits lines into blocks).
const PastePlain = Extension.create({
  name: 'pastePlain', // not 'paste': Tiptap has a built-in extension by that name
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        clipboardTextParser(text, $context, plain) {
          if (!plain || $context.parent.type.name !== 'line') return null as unknown as Slice; // null: the editor's own parsing
          const t = text.replace(/\r\n?/g, '\n');
          return new Slice(t ? Fragment.from($context.doc.type.schema.text(t)) : Fragment.empty, 0, 0);
        },
      },
    }),
  ],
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

// A date header above the first top-level block of each day. Headers follow
// top-level blocks; a child stays with its parent even if written later.
const DayHeaders = Extension.create({
  name: 'dayHeaders',
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          let day = '';
          state.doc.forEach((node: PMNode, offset: number) => {
            const at = node.attrs.createdAt as number | null;
            if (at === null || dayOf(at) === day) return;
            day = dayOf(at);
            const label = day;
            decos.push(Decoration.widget(offset, () => {
              const h = document.createElement('h2');
              h.contentEditable = 'false';
              h.textContent = label;
              return h;
            }, { side: -1, key: label }));
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
    }),
  ],
});

/** The editor's schema and behaviour, without a window: tests build the schema from this with `getSchema`. */
export const extensions = [Doc, Text, Line, Block, Stub, PastePlain, EditingBlock, History, DayHeaders, FoldToggles, Dragging, BlockKinds];

export function createEditor(element: HTMLElement, content: DocJSON, more: Extension[] = []): Editor {
  return new Editor({
    element,
    content,
    injectCSS: false, // the page's CSP allows only page.css
    extensions: [...extensions, ...more],
  });
}
