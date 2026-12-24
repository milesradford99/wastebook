// The logs put away (step 53): one time a habit was done with nothing written
// about it is counted by its day's header (day-heads.ts), and its line, still
// where it was, has no height. Writing goes on as if it were not there:
//
// - The caret never stops in one: it goes on the way it was going.
// - Backspace, Delete, Tab and ⌥⇧↑↓ reach the line you see next: the logs
//   between step aside first, to just under it (`aside`).
// - A new line goes under them (`newBelow`), so one written today never lands
//   above yesterday's logs: it would have no day's header.
// - Nothing deletes one unseen: a deletion over them leaves them, and a copy
//   leaves them out. To delete one, show it first (the header's ✓).
import { Extension, type Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { joinForward, joinTextblockBackward } from '@tiptap/pm/commands';
import { Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state';
import { awayIn } from './day-heads.ts';
import { LOADING } from './load.ts';
import { selectedBlocks } from './outline.ts';

/** The run of logs put away that ends just above position `pos` (a top-level block's start), as [from, to); null if none. */
function runAbove(state: EditorState, pos: number): [number, number] | null {
  const away = new Set(awayIn(state));
  let from = pos;
  for (let n = state.doc.resolve(from).nodeBefore; n && away.has(from - n.nodeSize); n = state.doc.resolve(from).nodeBefore) from -= n.nodeSize;
  return from < pos ? [from, pos] : null;
}

/** Where the run of logs put away that starts at `pos` ends (`pos` itself if none does). */
function runBelow(state: EditorState, pos: number): number {
  const away = new Set(awayIn(state));
  let to = pos;
  while (away.has(to)) to += state.doc.nodeAt(to)!.nodeSize;
  return to;
}

/** The logs put away just above the top-level block at `pos`, moved to just under it: they move, never the block. Null if there are none. */
export function aside(state: EditorState, pos: number): Transaction | null {
  const run = runAbove(state, pos);
  if (!run) return null;
  const logs = state.doc.slice(run[0], run[1]).content;
  const end = pos + state.doc.nodeAt(pos)!.nodeSize - logs.size;
  return state.tr.delete(run[0], run[1]).insert(end, logs).setMeta(ASIDE, true);
}

/**
 * The top-level block whose logs above have to step aside for a key to reach
 * the line seen next: `up`, the caret's (or the selection's first); `down`,
 * the one below. Undefined when the key has no such reach here; null when
 * nothing is seen on the other side of the logs.
 */
export type Reach = 'join-up' | 'join-down' | 'up' | 'down';
export function reached(state: EditorState, reach: Reach): number | null | undefined {
  const { $from, empty } = state.selection;
  if (reach === 'join-up' || reach === 'join-down') {
    if (!empty || $from.parent.type.name !== 'line') return undefined;
    // Backspace at a top-level line's start (one of a kind only loses it there); Delete at the end of a top-level block's last line.
    if (reach === 'join-up' && ($from.depth !== 2 || $from.parentOffset !== 0 || $from.node(1).attrs.blockType !== null)) return undefined;
    if (reach === 'join-down' && $from.pos + $from.depth !== $from.after(1)) return undefined;
  } else if (selectedBlocks(state)?.depth !== 0) return undefined;
  const s = selectedBlocks(state)!;
  if (reach === 'join-up' || reach === 'up') {
    const at = $from.before(1);
    const run = runAbove(state, at);
    return !run ? undefined : state.doc.resolve(run[0]).nodeBefore ? at : null;
  }
  const from = reach === 'down' ? s.to : $from.after(1);
  const to = runBelow(state, from);
  return to === from ? undefined : state.doc.nodeAt(to) ? to : null;
}

/** Transaction meta: logs stepping aside; `newBelow` leaves them where that put them. */
const ASIDE = 'wastebook-logs-aside';

/**
 * Such a key's work, `cmd`, done across the logs put away in its way: they
 * step aside and it is done, as one change (one undo; refused, neither). True
 * if the key is dealt with; false when there are none, and it goes on as ever.
 */
export function across(editor: Editor, reach: Reach, cmd: Command): boolean {
  const { state, view } = editor;
  if (view.composing) return false;
  const at = reached(state, reach);
  if (at === undefined) return false;
  if (at === null) return true;
  const tr = aside(state, at)!;
  const mid = state.apply(tr);
  let done: Transaction | null = null;
  cmd(mid, (t) => { done = t; });
  const did = done as Transaction | null;
  if (did === null || mid.applyTransaction(did).state === mid) return true;
  for (const step of did.steps) tr.step(step);
  view.dispatch(tr.setSelection(Selection.fromJSON(tr.doc, did.selection.toJSON())).scrollIntoView());
  return true;
}

/** `slice` without the logs put away in what it was copied from: a copy pastes them as empty lines. Its two ends are never one. */
function without(slice: Slice, logs: ReadonlySet<PMNode>): Slice {
  if (!logs.size) return slice;
  const kept: PMNode[] = [];
  slice.content.forEach((n) => { if (!logs.has(n)) kept.push(n); });
  return kept.length === slice.content.childCount ? slice : new Slice(Fragment.from(kept), slice.openStart, slice.openEnd);
}

/** A selection with an end in a log put away, moved on to the line seen next: the way it was going, or back when there is none. */
function outOf(state: EditorState, before: number): Selection | null {
  const away = new Set(awayIn(state));
  if (!away.size || !(state.selection instanceof TextSelection)) return null;
  const { $anchor, $head } = state.selection;
  const inOne = (p: typeof $head) => p.depth > 0 && away.has(p.before(1));
  if (!inOne($anchor) && !inOne($head)) return null;
  const place = (p: typeof $head): typeof $head => {
    if (!inOne(p)) return p;
    const down = Selection.findFrom(state.doc.resolve(runBelow(state, p.before(1))), 1, true)?.$from;
    const up = Selection.findFrom(state.doc.resolve(runAbove(state, p.after(1))![0]), -1, true)?.$to;
    return (p.pos >= before ? down ?? up : up ?? down) ?? p;
  };
  const anchor = place($anchor), head = place($head);
  return anchor.pos === $anchor.pos && head.pos === $head.pos ? null : TextSelection.between(anchor, head);
}

/** Logs put away that a deletion took (`trs`, from `old` to `state`): back, just under the block it left there. */
function putBack(trs: readonly Transaction[], old: EditorState, state: EditorState): Transaction | null {
  if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta(LOADING))) return null;
  const lost: { node: PMNode; at: number }[] = [];
  for (const p of awayIn(old)) {
    let at = p, gone = false;
    for (const t of trs) { const r = t.mapping.mapResult(at); at = r.pos; gone ||= r.deletedAfter; }
    if (gone) lost.push({ node: old.doc.nodeAt(p)!, at });
  }
  if (!lost.length) return null;
  const here = new Set<string>();
  state.doc.forEach((n) => { if (n.attrs.blockId) here.add(n.attrs.blockId as string); });
  const tr = state.tr;
  for (const { node, at } of lost.reverse()) { // last first: each goes in above the one after it
    if (here.has(node.attrs.blockId as string)) continue; // moved, not deleted
    const $at = state.doc.resolve(at);
    tr.insert(tr.mapping.map($at.depth === 0 ? at : $at.after(1), -1), node);
  }
  return tr.docChanged ? tr : null;
}

/** Logs put away right under blocks not saved yet (Enter, a paste, Shift+Tab made them; or a log came in at the page's end under an empty line): moved to above them. */
function newBelow(trs: readonly Transaction[], state: EditorState): Transaction | null {
  if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta(ASIDE))) return null;
  const tr = state.tr;
  const isNew = (n: PMNode | null): n is PMNode => n?.type.name === 'block' && n.attrs.blockId === null;
  for (const p of awayIn(state)) {
    let to = p;
    for (let n = state.doc.resolve(to).nodeBefore; isNew(n); n = state.doc.resolve(to).nodeBefore) to -= n.nodeSize;
    if (to === p) continue;
    const end = runBelow(state, p);
    const logs = state.doc.slice(p, end).content;
    tr.delete(tr.mapping.map(p), tr.mapping.map(end, -1)).insert(tr.mapping.map(to, -1), logs);
  }
  return tr.docChanged ? tr : null;
}

export const LogsAway = Extension.create({
  name: 'logsAway',
  // Three plugins, in this order: ProseMirror shows each the changes the ones before it added, never its own.
  addProseMirrorPlugins: () => [
    new Plugin({ appendTransaction: putBack }),
    new Plugin({ appendTransaction: (trs, _old, state) => newBelow(trs, state) }),
    new Plugin({
      appendTransaction: (trs, old, state) => {
        const sel = outOf(state, trs.reduce((p, t) => t.mapping.map(p), old.selection.head));
        return sel ? state.tr.setSelection(sel) : null;
      },
      props: {
        transformCopied: (slice, view) => without(slice, new Set(awayIn(view.state).map((p) => view.state.doc.nodeAt(p)!))),
      },
    }),
  ],
  // The other keys that join lines (Backspace: editor.ts).
  addKeyboardShortcuts() {
    const up = () => across(this.editor, 'join-up', joinTextblockBackward), down = () => across(this.editor, 'join-down', joinForward);
    return {
      'Mod-Backspace': up, 'Shift-Backspace': up, 'Alt-Backspace': up, 'Ctrl-h': up,
      Delete: down, 'Mod-Delete': down, 'Alt-Delete': down, 'Ctrl-d': down, 'Ctrl-Alt-Backspace': down, 'Alt-d': down,
    };
  },
});
