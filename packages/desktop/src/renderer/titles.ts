// Step 23 (ADR 0004 decision 4): an item block's words are a copy of its
// item's title, for search and wb; when a review renames the item, the copy
// follows, as references' copies do (step 17, refs.ts): the page asks main
// for the titles of the items its item blocks name, and rewrites the copies
// that differ, in one change that is not in undo history and that autosave
// saves (`TITLE_COPY`: the one edit keepItemWords lets through). Asked when
// the page opens, after it loads rows, and whenever the panel changes.
import type { Editor } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { BlockType } from '../rows.ts';
import { TITLE_COPY } from './kinds.ts';
import { LOADING } from './load.ts';

/** The items the item blocks on the page name (not stubs: their words are not on the page). */
export function itemsOnPage(state: EditorState): string[] {
  const out = new Set<string>();
  state.doc.descendants((n) => {
    if (n.type.name === 'line') return false;
    const t = n.attrs.blockType as BlockType | null | undefined;
    if (n.type.name === 'block' && t?.kind === 'item') out.add(t.item);
    return true;
  });
  return [...out];
}

/** Rewrite each item block whose words differ from its item's title (`titles`: item → title), or null when none does. */
export function copyTitles(state: EditorState, titles: ReadonlyMap<string, string>): Transaction | null {
  const tr = state.tr;
  state.doc.descendants((n, pos) => {
    if (n.type.name === 'line') return false;
    const t = n.attrs.blockType as BlockType | null | undefined;
    const title = n.type.name === 'block' && t?.kind === 'item' ? titles.get(t.item) : undefined;
    if (title === undefined) return true;
    const line = n.firstChild!;
    if (line.textContent === title && line.childCount <= 1 && !line.firstChild?.marks.length) return true;
    const from = tr.mapping.map(pos + 2), to = tr.mapping.map(pos + 2 + line.content.size);
    tr.replaceWith(from, to, state.schema.text(title));
    return true;
  });
  return tr.docChanged ? tr.setMeta(TITLE_COPY, true).setMeta('addToHistory', false) : null;
}

export function startTitles(editor: Editor, api: { titles(ids: string[]): Promise<[string, string][]> }): { check(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rewrite = (titles: Map<string, string>) => {
    if (editor.isDestroyed) return;
    if (editor.view.composing) { editor.view.dom.addEventListener('compositionend', () => setTimeout(() => rewrite(titles)), { once: true }); return; }
    const tr = copyTitles(editor.state, titles);
    if (tr) editor.view.dispatch(tr);
  };
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const ids = itemsOnPage(editor.state).slice(0, 1000);
      if (ids.length) void api.titles(ids).then((got) => rewrite(new Map(got)));
    }, 50);
  };
  editor.on('transaction', ({ transaction }) => { if (transaction.getMeta(LOADING)) check(); });
  check();
  return { check };
}
