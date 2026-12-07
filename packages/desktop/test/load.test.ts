// Loading earlier rows into the open document, without a window: the real
// editor schema, real ProseMirror transactions, a real Store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, AllSelection, type Command } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { joinBackward, joinTextblockBackward, selectNodeBackward, deleteSelection } from '@tiptap/pm/commands';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows } from '../src/renderer/doc.ts';
import { insertChunk, keepStubs, anchorOf } from '../src/renderer/load.ts';
import { savedFrom } from '../src/renderer/save-plan.ts';
import type { PageChunk } from '../src/rows.ts';

const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepStubs] });
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${r.stub ? `[${r.blockId}]` : r.text}`);
const whole = (st: Store) => pageBefore(st, null, 1_000_000).rows.map((r) => `${'  '.repeat(r.depth)}${r.text}`);

// Deep and wide: big blocks with many lines under them, so chunks start and end inside them.
function randomStore(seed: number): Store {
  const rnd = (k: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % k;
  };
  const s = new Store(':memory:');
  const ids: string[] = [];
  for (let i = 0; i < 150; i++) {
    const parent = ids.length && rnd(3) ? ids[rnd(ids.length)]! : null;
    ids.push(s.add(text(`块${i}`), parent === null ? {} : { parent }).id);
  }
  return s;
}

test('loading chunk after chunk from the bottom fills the page in: each time it is a stretch of the page, under stubs for the blocks it starts inside', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const store = randomStore(seed);
    const all = whole(store);
    for (const limit of [1, 4, 17]) {
      let chunk = pageBefore(store, null, limit);
      let state = stateOf(chunk);
      // The caret at the end of the last line: loading must not move it.
      state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
      const caret = () => ({ text: state.selection.$from.parent.textContent, block: state.selection.$from.node(-1).attrs.blockId as string });
      const at = caret();
      while (!chunk.atTop) {
        const saved = savedFrom([...chunk.context, ...chunk.rows]); // ids known to be saved; enough for anchorOf here
        chunk = pageBefore(store, anchorOf(readRows(state.doc), saved), limit);
        const tr = state.tr;
        assert.equal(insertChunk(tr, chunk), true, `seed ${seed} limit ${limit}`);
        state = state.apply(tr);
        const got = lines(state);
        const stubs = got.filter((l) => l.trim().startsWith('['));
        const shown = got.filter((l) => !l.trim().startsWith('['));
        assert.deepEqual(shown, all.slice(all.length - shown.length), 'what is shown is the bottom of the page, in order');
        assert.deepEqual(stubs, chunk.context.map((c) => `${'  '.repeat(c.depth)}[${c.id}]`), 'stubs are exactly the blocks the first row sits in');
        const stubTexts: string[] = [];
        state.doc.descendants((n) => { if (n.type.name === 'stub') stubTexts.push(n.attrs.text as string); return n.type.name !== 'line'; });
        assert.deepEqual(stubTexts, chunk.context.map((c) => c.text), 'and each stub remembers its own line, for the path at the top of the window');
        assert.deepEqual(caret(), at);
      }
      assert.deepEqual(lines(state), all, `seed ${seed} limit ${limit}: all of it, no stubs left`);
    }
  }
});

test('nothing an edit does can remove a stub: the rows it hides would be deleted with it', () => {
  const store = new Store(':memory:');
  const p = store.add(text('父'));
  for (let i = 0; i < 5; i++) store.add(text(`子${i}`), { parent: p.id });
  const start = stateOf(pageBefore(store, null, 2)); // [父] 子3 子4
  assert.deepEqual(lines(start), [`[${p.id}]`, '  子3', '  子4']);
  const atFirstLine = start.apply(start.tr.setSelection(TextSelection.create(start.doc, 3)));
  assert.equal(atFirstLine.selection.$from.parent.textContent, '子3');
  const all = start.apply(start.tr.setSelection(new AllSelection(start.doc)));
  const tries: [string, EditorState, Command][] = [
    ['Backspace at the start of the first line (join)', atFirstLine, joinTextblockBackward],
    ['Backspace at the start of the first line (join or lift)', atFirstLine, joinBackward],
    ['Backspace at the start of the first line (select the block above)', atFirstLine, selectNodeBackward],
    ['select all, then delete', all, deleteSelection],
  ];
  for (const [what, state, cmd] of tries) {
    let after = state;
    cmd(state, (tr) => { after = state.apply(tr); });
    assert.deepEqual(lines(after), lines(start), what);
  }
});

test('a chunk that does not fit the page (it was changed elsewhere meanwhile) is not loaded', () => {
  const store = new Store(':memory:');
  for (let i = 0; i < 4; i++) store.add(text(`第 ${i} 句`));
  const bottom = pageBefore(store, null, 2);
  const state = stateOf(bottom);
  const overlapping = pageBefore(store, null, 3); // holds a block already on the page
  const tr = state.tr;
  assert.equal(insertChunk(tr, overlapping), false);
  assert.equal(tr.docChanged, false);
});

test('undo after loading undoes your last edit, not the loading', () => {
  const store = new Store(':memory:');
  for (let i = 0; i < 6; i++) store.add(text(`第 ${i} 句`));
  const first = pageBefore(store, null, 2);
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(first.rows)), plugins: [history(), keepStubs] });
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
  state = state.apply(state.tr.insertText('，写了几个字'));
  const tr = state.tr;
  insertChunk(tr, pageBefore(store, first.rows[0]!.id, 10));
  state = state.apply(tr);
  undo(state, (t) => { state = state.apply(t); });
  assert.deepEqual(lines(state), ['第 0 句', '第 1 句', '第 2 句', '第 3 句', '第 4 句', '第 5 句']);
});

test('reading up starts from the first row that is saved and not a stub: not a new block, not one whose restore was refused', () => {
  const saved = savedFrom([
    { id: 'p', depth: 0, text: '', createdAt: 0, rev: 1 },
    { id: 'gone', depth: 1, text: 'g', createdAt: 0, rev: 1 },
    { id: 'live', depth: 1, text: 'l', createdAt: 0, rev: 1 },
  ]);
  saved.blocks.get('gone')!.deleted = true;
  const rows = [
    { blockId: 'p', depth: 0, text: '', stub: true as const },
    { blockId: null, depth: 1, text: '新的' },
    { blockId: 'gone', depth: 1, text: 'g' },
    { blockId: 'live', depth: 1, text: 'l' },
  ];
  assert.equal(anchorOf(rows, saved), 'live');
  assert.equal(anchorOf(rows.slice(0, 3), saved), null, 'none: read from the bottom of the page');
});
