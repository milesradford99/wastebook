// Loading earlier rows into the open document, without a window: the real
// editor schema, real ProseMirror transactions, a real Store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, AllSelection, NodeSelection, type Command } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { joinBackward, joinTextblockBackward, selectNodeBackward, deleteSelection } from '@tiptap/pm/commands';
import { Store, text, uuidv7, handIn, lastLseq } from '@wastebook/core';
import { answerItem } from '../src/panel.ts';
import { pageAfter, pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows } from '../src/renderer/doc.ts';
import { insertChunk, keepEdges, anchorOf, insertBelow, insertAtEnd, unloadAbove, unloadBelow, BOTTOM_OPEN } from '../src/renderer/load.ts';
import { selectMore } from '../src/renderer/select.ts';
import { planSave, savedFrom, withBelow } from '../src/renderer/save-plan.ts';
import type { PageChunk } from '../src/rows.ts';

const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepEdges] });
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
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(first.rows)), plugins: [history(), keepEdges] });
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

// Unloading: the window keeps only a few screens around what you are looking at.
const linesWithStubText = (st: EditorState) => readRows(st.doc).map((r) => {
  const n = st.doc.nodeAt(r.pos)!;
  return `${'  '.repeat(r.depth)}${r.stub ? `[${n.attrs.text as string}]` : r.text}`;
});
function tree(): { store: Store; ids: Record<string, string> } {
  const store = new Store(':memory:');
  const ids: Record<string, string> = {};
  ids.z = store.add(text('前面')).id;
  ids.a = store.add(text('甲')).id;
  ids.a1 = store.add(text('甲一'), { parent: ids.a }).id;
  for (let i = 0; i < 5; i++) ids[`x${i}`] = store.add(text(`x${i}`), { parent: ids.a1 }).id;
  ids.a2 = store.add(text('甲二'), { parent: ids.a }).id;
  ids.b = store.add(text('乙')).id;
  return { store, ids };
}
const apply = (st: EditorState, f: (tr: import('@tiptap/pm/state').Transaction) => boolean) => {
  const tr = st.tr;
  assert.equal(f(tr), true);
  return st.apply(tr);
};

test('unloading above: the rows before a row leave the page; the blocks it sits in become stubs that remember their line', () => {
  const { store, ids } = tree();
  const st = apply(stateOf(pageBefore(store, null, 100)), (tr) => unloadAbove(tr, ids.x2!));
  assert.deepEqual(linesWithStubText(st), ['[甲]', '  [甲一]', '    x2', '    x3', '    x4', '  甲二', '乙']);
});

test('unloading below: the rows after a row leave the page', () => {
  const { store, ids } = tree();
  const st = apply(stateOf(pageBefore(store, null, 100)), (tr) => unloadBelow(tr, ids.x2!));
  assert.deepEqual(lines(st), ['前面', '甲', '  甲一', '    x0', '    x1', '    x2']);
});

test('unloading leaves the caret, undo history and marks alone, and loading it all back gives the same page', () => {
  for (const seed of [1, 2, 3, 4]) {
    const store = randomStore(seed);
    const all = pageBefore(store, null, 1_000_000);
    let st = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(all.rows)), plugins: [history(), keepEdges] });
    const rows = readRows(st.doc);
    const mid = Math.floor(rows.length / 2);
    st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, rows[mid]!.pos + 2)));
    st = st.apply(st.tr.insertText('写了字'));
    const caret = () => ({ text: st.selection.$from.parent.textContent, block: st.selection.$from.node(-1).attrs.blockId as string });
    const at = caret();
    const shown = lines(st);
    st = apply(st, (tr) => unloadAbove(tr, rows[mid - 10]!.blockId!));
    st = apply(st, (tr) => unloadBelow(tr, rows[mid + 10]!.blockId!));
    assert.deepEqual(caret(), at, `seed ${seed}`);
    // Back again, from the database, a few rows at a time.
    for (let chunk = pageBefore(store, anchorOf(readRows(st.doc), savedFrom(all.rows)), 7); ; chunk = pageBefore(store, anchorOf(readRows(st.doc), savedFrom(all.rows)), 7)) {
      st = apply(st, (tr) => insertChunk(tr, chunk));
      if (chunk.atTop) break;
    }
    for (;;) {
      const last = readRows(st.doc).at(-1)!.blockId!;
      const chunk = pageAfter(store, last, 7);
      st = apply(st, (tr) => insertBelow(tr, chunk));
      if (chunk.atBottom) break;
    }
    assert.deepEqual(lines(st), shown, `seed ${seed}: the same page`);
    assert.deepEqual(caret(), at);
    undo(st, (t) => { st = st.apply(t); });
    assert.deepEqual(lines(st), lines(stateOf(all)), 'undo undid the typing, across all of that');
  }
});

test('loading below chunk after chunk from the top fills the page in', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const store = randomStore(seed);
    const all = whole(store);
    for (const limit of [1, 4, 17]) {
      let chunk = pageAfter(store, null, limit);
      let st = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(chunk.rows)), plugins: [keepEdges] });
      while (!chunk.atBottom) {
        chunk = pageAfter(store, readRows(st.doc).at(-1)!.blockId!, limit);
        st = apply(st, (tr) => insertBelow(tr, chunk));
        const got = lines(st);
        assert.deepEqual(got, all.slice(0, got.length), `seed ${seed} limit ${limit}: the top of the page, in order`);
      }
      assert.deepEqual(lines(st), all);
    }
  }
});

test('a chunk below that does not fit the page (changed elsewhere meanwhile) is not loaded', () => {
  const { store, ids } = tree();
  const st = apply(stateOf(pageBefore(store, null, 100)), (tr) => unloadBelow(tr, ids.x2!));
  const wrong = pageAfter(store, ids.x0!, 3); // starts right below x0, which is not the last row
  const tr = st.tr;
  assert.equal(insertBelow(tr, wrong), false);
  assert.equal(tr.docChanged, false);
});

test('with rows below not loaded, no edit can remove the last row or the blocks it sits in, or put anything after it', () => {
  const { store, ids } = tree();
  let st = apply(stateOf(pageBefore(store, null, 100)), (tr) => { const ok = unloadBelow(tr, ids.x2!); tr.setMeta(BOTTOM_OPEN, true); return ok; });
  const posOf = (id: string) => readRows(st.doc).find((r) => r.blockId === id)!.pos;
  const x2 = posOf(ids.x2!);
  const end = x2 + st.doc.nodeAt(x2)!.nodeSize;
  const fresh = () => schema.nodes.block!.create(null, schema.nodes.line!.create(null, schema.text('新')));
  const refused: [string, () => EditorState][] = [
    ['a new block after the last row', () => st.apply(st.tr.insert(end, fresh()))],
    ['the last row joined onto the one above', () => { let out = st; joinTextblockBackward(st.apply(st.tr.setSelection(TextSelection.create(st.doc, x2 + 2))), (t) => { out = st.apply(t); }); return out; }],
    ['select all, then delete', () => { const all = st.apply(st.tr.setSelection(new AllSelection(st.doc))); let out = st; deleteSelection(all, (t) => { out = all.apply(t); }); return out; }],
    ['a block the last row sits in deleted', () => { const a1 = posOf(ids.a1!); return st.apply(st.tr.delete(a1, a1 + st.doc.nodeAt(a1)!.nodeSize)); }],
    ['a second copy of the last row, id and all, after it', () => st.apply(st.tr.insert(end, st.doc.nodeAt(x2)!.copy(st.doc.nodeAt(x2)!.content)))],
  ];
  for (const [what, edit] of refused) assert.deepEqual(lines(edit()), lines(st), what);
  st = st.apply(st.tr.insertText('，接着写', x2 + 1 + st.doc.nodeAt(x2)!.firstChild!.nodeSize - 1));
  assert.deepEqual(lines(st).at(-1), '    x2，接着写', 'typing in the last row is fine');
  const x0 = posOf(ids.x0!);
  st = st.apply(st.tr.delete(x0, x0 + st.doc.nodeAt(x0)!.nodeSize));
  assert.equal(lines(st).includes('    x0'), false, 'and so is deleting a row that is not on that path');
});

test('⌘A selects a bit more each time: the line, then its block with everything under it, then the block around that, up to the top level', () => {
  const { store, ids } = tree();
  let st = stateOf(pageBefore(store, null, 100));
  const x1 = readRows(st.doc).find((r) => r.blockId === ids.x1)!.pos;
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, x1 + 3)));
  const steps: string[] = [];
  for (let i = 0; i < 5; i++) {
    assert.equal(selectMore(st, (t) => { st = st.apply(t); }), true, 'never the browser\'s own select all');
    const sel = st.selection;
    steps.push(sel instanceof NodeSelection ? `block ${sel.node.firstChild!.textContent}` : `text ${st.doc.textBetween(sel.from, sel.to)}`);
  }
  assert.deepEqual(steps, ['text x1', 'block x1', 'block 甲一', 'block 甲', 'block 甲']);
  let gone = st;
  deleteSelection(st, (t) => { gone = st.apply(t); });
  assert.deepEqual(lines(gone), ['前面', '乙'], 'delete takes that block and everything under it');
});

test('step 23: an answer\'s rows go in at the end of the page, or at the end of the item block they went under; then the page and the database agree', () => {
  const st = new Store(':memory:');
  st.setTimeZone('Asia/Shanghai');
  const quote = st.add(text('跟老王说了，周五前给他报价'));
  st.add(text('财务'), { parent: quote.id });
  const item = uuidv7();
  handIn(st, { basedOn: 0, seen: lastLseq(st), items: [{ id: item, title: '给老王报价', progress: '', why: '…' }], blocks: [{ item, block: quote.id, role: 'start', why: '…' }] });
  const chunk = pageBefore(st, null, 100);
  let state = stateOf(chunk);
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
  let saved = savedFrom([...chunk.context, ...chunk.rows]);
  const caret = state.selection.head;
  const take = (r: ReturnType<typeof answerItem>) => {
    assert.ok(r.ok);
    const tr = state.tr;
    const chain = insertAtEnd(tr, r.parent, r.rows);
    assert.ok(chain);
    state = state.apply(tr);
    saved = withBelow(saved, { parent: r.parent, rows: r.rows, atBottom: true }, chain);
  };
  take(answerItem(st, { item, answer: 'later', day: '2099-01-01' }));
  take(answerItem(st, { item, answer: 'done' }));
  assert.deepEqual(lines(state), whole(st), 'the page shows what the database holds');
  assert.deepEqual(lines(state).slice(-3), ['给老王报价', '  ', '  '], 'the item block, its two responses under it');
  assert.equal(state.selection.head, caret, 'the caret stays where it was');
  assert.deepEqual(planSave(saved, readRows(state.doc)).batch.ops, [], 'nothing to save: the page knows they are saved');

  // Not on the page, or folded: nothing goes in.
  const tr = state.tr;
  assert.equal(insertAtEnd(tr, 'not-on-the-page', [{ id: uuidv7(), depth: 1, text: '', createdAt: 0, rev: 1 }]), null);
  assert.equal(insertAtEnd(tr, null, [{ id: quote.id, depth: 0, text: '', createdAt: 0, rev: 1 }]), null, 'already on the page');
  const ib = readRows(state.doc).find((r) => r.text === '给老王报价')!;
  const folded = state.apply(state.tr.setNodeAttribute(ib.pos, 'collapsed', true));
  const t2 = folded.tr;
  assert.equal(insertAtEnd(t2, ib.blockId, [{ id: uuidv7(), depth: 1, text: '', createdAt: 0, rev: 1 }]), null, 'its item block folded: nothing goes inside it');
  assert.equal(tr.docChanged || t2.docChanged, false);
});
