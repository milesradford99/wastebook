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
import type { Answer, BlockType } from '../rows.ts';
import { sameType } from './doc.ts';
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

/**
 * The kinds a block keeps for good: an image (step 18c: its picture is not
 * in its words), an item block and a response (step 19: what the user
 * pressed on the panel; taking one back is deleting it). Never made by a
 * marker, a command or a paste, and never changed into another kind or back.
 */
export const isFixed = (t: BlockType | null | undefined): boolean =>
  t?.kind === 'image' || t?.kind === 'item' || t?.kind === 'response';

/**
 * What the tag in front of an item block or a response says (step 19). The
 * page only shows them for now: the panel makes them (step 23).
 */
export function tagOf(t: BlockType | null | undefined): string | null {
  if (t?.kind === 'item') return '事项';
  if (t?.kind !== 'response') return null;
  if (t.answer === 'later') {
    const [, m, d] = (t.day ?? '').split('-').map(Number);
    return `晚点再说 · ${m}月${d}日`;
  }
  return ANSWER_TAGS[t.answer];
}
const ANSWER_TAGS: Record<Exclude<Answer, 'later'>, string> = { done: '办完了', drop: '放下', not_item: '不是事项', not_done: '没办完' };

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
  if (isFixed(typeAt(state.doc, at))) return true;
  dispatch?.(setType(state.tr, at, null));
  return true;
};

/** Enter on an empty line of a heading, to-do or quote: plain text, no new block (as in most editors: how you leave a run of to-dos). */
export const clearTypeWhenEmpty: Command = (state, dispatch) => {
  const at = caretBlock(state);
  if (at === null || state.selection.$from.parent.content.size !== 0 || typeAt(state.doc, at) === null) return false;
  if (isFixed(typeAt(state.doc, at))) return false; // an empty caption, or an empty response: Enter makes a new block below, as anywhere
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
    if (n.type.name === 'block' && !isFixed(n.attrs.blockType as BlockType | null)) blocks.push({ pos, type: (n.attrs.blockType as BlockType | null) ?? null }); // an image stays one (step 18c), and so on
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
 * A block of a fixed kind (`isFixed`) stays exactly what it is, and no other
 * block becomes one, by changing its type. An image (step 18c): its picture
 * is not in its words, so turning it into text would lose it, and turning
 * text into an image has no picture to show; images come in and go out only
 * as whole blocks (images.ts). An item block and a response (step 19): the
 * database refuses the change too, and a refused save would stop saving the
 * page. Refused here, whatever the command.
 */
export const keepFixed = new Plugin({
  filterTransaction: (tr) => !tr.steps.some((step, i) => {
    if (!(step instanceof AttrStep) || step.attr !== 'blockType') return false;
    const before = (tr.docs[i]!.nodeAt(step.pos)?.attrs.blockType as BlockType | null | undefined) ?? null;
    const after = step.value as BlockType | null;
    return (isFixed(before) || isFixed(after)) && !sameType(before, after);
  }),
});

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
        if (!type || $from.parent.type.name !== 'line' || $from.parentOffset !== 0 || isFixed(typeAt(state.doc, $from.before(-1)))) return null;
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
    keepFixed,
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
            const tag = node.type.name === 'block' ? tagOf(type) : null;
            if (tag !== null) {
              // Step 19: the tag of an item block or a response, inline at the
              // start of its line (pos + 2: inside the block, inside its line),
              // before the caret's place there, so it never takes a line of its own.
              decos.push(Decoration.widget(pos + 2, () => {
                const el = document.createElement('span');
                el.className = type?.kind === 'item' ? 'tag item-tag' : 'tag answer';
                el.contentEditable = 'false';
                el.textContent = tag;
                return el;
              }, { side: -1, key: `tag-${tag}`, ignoreSelection: true, marks: [] }));
              return true;
            }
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
