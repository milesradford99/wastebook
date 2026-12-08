// Block kinds on the page (step 16c): a heading, a to-do, a quote. Typed the
// way Markdown starts a line, then taken out of the text: '# ', '## ', '### '
// make a heading; '[] ', '[ ] ' (or '【】 ', as a Chinese input method types
// the brackets) a to-do, '[x] ' a done one; '> ' (or '》 ') a quote. The
// block's `blockType` attribute says which, and it is saved to the block's
// own columns (kind, props), never into its text.
//
// Ticking a to-do is an edit like typing (decided when step 16c began): it
// is in undo history, it is saved with the block's rev, and a change made
// elsewhere meanwhile is a conflict (未存), not overwritten.
//
// Back to plain text: Backspace at the start of the line, or Enter on an
// empty line of any kind. ⌘Enter makes a block a to-do, or ticks / unticks one.
import { Extension, InputRule } from '@tiptap/core';
import { Plugin, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { AttrStep } from '@tiptap/pm/transform';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BlockType } from '../rows.ts';
import { selectedBlocks } from './outline.ts';

/** The kind a line's start asks for, typed in full with the space after it; null if none. */
export function typeFromMarker(marker: string): BlockType | null {
  const m = /^(#{1,3}|\[[ xX]?\]|【[ xX]?】|>|》)[ 　]$/.exec(marker);
  if (!m) return null;
  const head = m[1]!;
  if (head.startsWith('#')) return { kind: 'heading', level: head.length as 1 | 2 | 3 };
  if (head === '>' || head === '》') return { kind: 'quote' };
  return { kind: 'todo', done: /[xX]/.test(head) };
}

/**
 * A marker at the start of `text` (the same ones typing takes, with the space
 * after it), as pasting reads each line (paste.ts): the type it asks for and
 * the marker as written, or null.
 */
export function markerAt(text: string): { type: BlockType; marker: string } | null {
  const m = /^(#{1,3}|\[[ xX]?\]|【[ xX]?】|>|》)[ 　]/.exec(text);
  const type = m ? typeFromMarker(m[0]) : null;
  return type ? { type, marker: m![0] } : null;
}

/** The type of the block at `pos` (null: plain text, or not a block). */
export const typeAt = (doc: PMNode, pos: number): BlockType | null =>
  (doc.nodeAt(pos)?.attrs.blockType as BlockType | null | undefined) ?? null;

/** Set the type of the block at `pos`, in `tr`. One attribute step: positions, the caret and undo all map through. */
export function setType(tr: Transaction, pos: number, type: BlockType | null): Transaction {
  return tr.setNodeAttribute(pos, 'blockType', type);
}

/** Where the block the caret's line belongs to starts, if the selection is a caret in a line. */
function caretBlock(state: EditorState): number | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'line') return null;
  return $from.before(-1);
}

/**
 * Backspace at the start of a heading, to-do or quote: plain text again, the
 * words stay. At the start of an image's caption: nothing (step 18c), so the
 * image is never lost to a Backspace; select the block to delete it.
 */
export const clearTypeAtStart: Command = (state, dispatch) => {
  const at = caretBlock(state);
  if (at === null || state.selection.$from.parentOffset !== 0 || typeAt(state.doc, at) === null) return false;
  if (typeAt(state.doc, at)?.kind === 'image') return true;
  dispatch?.(setType(state.tr, at, null));
  return true;
};

/** Enter on an empty line of a heading, to-do or quote: plain text, no new block (as in most editors: how you leave a run of to-dos). */
export const clearTypeWhenEmpty: Command = (state, dispatch) => {
  const at = caretBlock(state);
  if (at === null || state.selection.$from.parent.content.size !== 0 || typeAt(state.doc, at) === null) return false;
  if (typeAt(state.doc, at)?.kind === 'image') return false; // an empty caption: Enter makes a new block below, as anywhere
  dispatch?.(setType(state.tr, at, null));
  return true;
};

/** What a block made by Enter from this one starts as: a to-do goes on as a to-do (not done); anything else, plain text. */
export const typeAfterEnter = (from: BlockType | null): BlockType | null =>
  from?.kind === 'todo' ? { kind: 'todo', done: false } : null;

/**
 * ⌘Enter: on each selected block, a to-do is ticked (or unticked); anything
 * else becomes a to-do. If any of them is not a done to-do, they all end up
 * done or new; only when all are done are they all unticked.
 */
export const toggleTodo: Command = (state, dispatch) => {
  const sel = selectedBlocks(state);
  if (!sel) return true;
  const blocks: { pos: number; type: BlockType | null }[] = [];
  for (let i = sel.start, pos = sel.from; i < sel.end; i++) {
    const n = sel.parent.child(i);
    if (n.type.name === 'block' && (n.attrs.blockType as BlockType | null)?.kind !== 'image') blocks.push({ pos, type: (n.attrs.blockType as BlockType | null) ?? null }); // an image stays one (step 18c)
    pos += n.nodeSize;
  }
  if (blocks.length === 0) return true;
  const todos = blocks.every((b) => b.type?.kind === 'todo');
  const allDone = blocks.every((b) => b.type?.kind === 'todo' && b.type.done);
  const tr = state.tr;
  for (const b of blocks) {
    const next: BlockType = !todos ? (b.type?.kind === 'todo' ? b.type : { kind: 'todo', done: false }) : { kind: 'todo', done: !allDone };
    setType(tr, b.pos, next);
  }
  dispatch?.(tr);
  return true;
};

/**
 * An image block stays an image, and no other block becomes one, by changing
 * its type (step 18c): its picture is not in its words, so turning it into
 * text would lose it, and turning text into an image has no picture to show.
 * Images come in and go out only as whole blocks (images.ts). Refused here,
 * whatever the command.
 */
export const keepImages = new Plugin({
  filterTransaction: (tr) => !tr.steps.some((step, i) => {
    if (!(step instanceof AttrStep) || step.attr !== 'blockType') return false;
    const before = (tr.docs[i]!.nodeAt(step.pos)?.attrs.blockType as BlockType | null | undefined) ?? null;
    const after = step.value as BlockType | null;
    return (before?.kind === 'image') !== (after?.kind === 'image') || (before?.kind === 'image' && !sameImage(before, after));
  }),
});

const sameImage = (a: BlockType | null, b: BlockType | null): boolean =>
  a?.kind === 'image' && b?.kind === 'image' && a.file === b.file && a.w === b.w && a.h === b.h;

export const BlockKinds = Extension.create({
  name: 'blockKinds',
  addInputRules: () => [
    // The text before the caret, from the start of the line, is exactly a
    // marker and a space (so a marker after a '\n' in the same block, or in
    // the middle of a line, is just text). Whatever follows the caret stays:
    // '# ' typed before an existing line makes that line a heading.
    new InputRule({
      find: (text) => (typeFromMarker(text) ? { index: 0, text } : null),
      handler: ({ state, range }) => {
        const type = typeFromMarker(state.doc.textBetween(range.from, range.to));
        const $from = state.doc.resolve(range.from);
        if (!type || $from.parent.type.name !== 'line' || $from.parentOffset !== 0 || typeAt(state.doc, $from.before(-1))?.kind === 'image') return null;
        const tr = state.tr;
        tr.delete(range.from, range.to);
        setType(tr, $from.before(-1), type);
        tr.setSelection(TextSelection.create(tr.doc, range.from));
      },
    }),
  ],
  addKeyboardShortcuts: () => ({
    'Mod-Enter': ({ editor }) => toggleTodo(editor.state, editor.view.dispatch),
  }),
  addProseMirrorPlugins: () => [
    keepImages,
    // The box in front of a to-do's line. A decoration: never part of the
    // text, never saved. A press on it ticks or unticks the to-do, as an
    // ordinary edit (undo takes it back; autosave saves it).
    new Plugin({
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'line') return false;
            const type = node.attrs.blockType as BlockType | null | undefined;
            if (node.type.name !== 'block' || type?.kind !== 'todo') return true;
            const done = type.done;
            decos.push(Decoration.widget(pos + 1, (view, getPos) => {
              const box = document.createElement('span');
              box.className = 'check';
              box.contentEditable = 'false';
              box.setAttribute('role', 'checkbox');
              box.setAttribute('aria-checked', String(done));
              box.title = done ? '标为未做（⌘↩）' : '标为做完（⌘↩）';
              // mousedown, not click: the editor keeps the focus and the caret.
              box.addEventListener('mousedown', (e) => {
                e.preventDefault();
                if (e.button !== 0) return;
                const at = getPos(); // the widget sits just inside its block: the block starts one before
                if (at === undefined) return;
                const now = typeAt(view.state.doc, at - 1);
                if (now?.kind !== 'todo') return;
                view.dispatch(setType(view.state.tr, at - 1, { kind: 'todo', done: !now.done }));
              });
              return box;
            }, { side: -2, key: `check-${done ? 'done' : 'open'}`, ignoreSelection: true, stopEvent: () => true }));
            return true;
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
    }),
  ],
});
