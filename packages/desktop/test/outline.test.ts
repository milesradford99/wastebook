// Indenting, outdenting and moving blocks (renderer/outline.ts), without a
// window: the real editor schema and real ProseMirror transactions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, NodeSelection, type Command, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows, type EditorRow } from '../src/renderer/doc.ts';

type DocRow = EditorRow & { pos: number };
import { keepEdges, unloadAbove, unloadBelow, BOTTOM_OPEN } from '../src/renderer/load.ts';
import { indent, outdent, moveUp, moveDown } from '../src/renderer/outline.ts';
import { outdentWhenEmpty } from '../src/renderer/fold.ts';
import type { PageChunk } from '../src/rows.ts';

const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepEdges, history()] });
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${r.stub ? `[${s.doc.nodeAt(r.pos)!.attrs.text}]` : r.text}`); // [line] for a stub
const run = (st: EditorState, cmd: Command): EditorState => {
  let out = st;
  assert.equal(cmd(st, (tr) => { out = st.apply(tr); }), true, 'the command always has the key');
  return out;
};
const caretIn = (st: EditorState, t: string, offset = 1) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + offset)));
};
const where = (st: EditorState) => ({ block: st.selection.$from.node(-1).firstChild!.textContent, offset: st.selection.$from.parentOffset });

function flat(names: (string | [string, string[]])[]): Store {
  const s = new Store(':memory:');
  for (const n of names) {
    if (typeof n === 'string') { s.add(text(n)); continue; }
    const p = s.add(text(n[0]));
    for (const k of n[1]) s.add(text(k), { parent: p.id });
  }
  return s;
}

test('Tab puts a block under the one above it, as its last child, with everything under it; the caret stays where it was in the text', () => {
  const st0 = caretIn(stateOf(pageBefore(flat([['甲', ['甲一']], ['乙', ['乙一']], '丙']), null, 100)), '乙', 1);
  const st = run(st0, indent);
  assert.deepEqual(lines(st), ['甲', '  甲一', '  乙', '    乙一', '丙']);
  assert.deepEqual(where(st), { block: '乙', offset: 1 });
  assert.deepEqual(readRows(st.doc).map((r) => r.blockId), readRows(st0.doc).map((r) => r.blockId), 'every block keeps its id');
  assert.ok(undo(st, (tr) => { assert.ok(st.apply(tr).doc.eq(st0.doc), 'undo puts it back'); }));
  assert.deepEqual(lines(run(caretIn(st0, '甲'), indent)), lines(st0), 'the first block has nothing above it: nothing happens');
  assert.deepEqual(lines(run(caretIn(st0, '甲一'), indent)), lines(st0), 'nor the first block under a parent');
});

test('Shift+Tab takes a block out of its parent, to just after it; the blocks after it under that parent come along under it, so nothing moves on screen', () => {
  const st0 = caretIn(stateOf(pageBefore(flat([['甲', ['一', '二', '三']], '乙']), null, 100)), '二', 0);
  const st = run(st0, outdent);
  assert.deepEqual(lines(st), ['甲', '  一', '二', '  三', '乙']);
  assert.deepEqual(where(st), { block: '二', offset: 0 });
  assert.ok(undo(st, (tr) => { assert.ok(st.apply(tr).doc.eq(st0.doc), 'undo puts it back'); }));
  assert.deepEqual(lines(run(caretIn(st0, '乙'), outdent)), lines(st0), 'top level already: nothing happens');
  assert.deepEqual(lines(run(caretIn(st0, '三'), outdent)), ['甲', '  一', '  二', '三', '乙'], 'the last one under its parent');
});

test('step 25c: Enter in an empty block takes it out one level at a time, as Shift+Tab does, until the top level; with words, or of a kind, it is an ordinary Enter', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲'));
  const b = s.add(text('乙'), { parent: a.id });
  const c = s.add(text('丙'), { parent: b.id });
  const e = s.add(text(''), { parent: c.id });
  s.add(text('丁'), { parent: b.id });
  let st = caretIn(stateOf(pageBefore(s, null, 100)), '', 0);
  const out: string[][] = [];
  while (outdentWhenEmpty(st, (tr) => { st = st.apply(tr); })) out.push(lines(st));
  assert.deepEqual(out, [
    ['甲', '  乙', '    丙', '    ', '    丁'],
    ['甲', '  乙', '    丙', '  ', '    丁'], // 丁 goes along under it, as with Shift+Tab: nothing moves on screen
    ['甲', '  乙', '    丙', '', '  丁'],
  ]);
  assert.equal(readRows(st.doc)[3]!.blockId, e.id, 'the same block all the way');
  assert.equal(st.selection.$from.before(-1), readRows(st.doc)[3]!.pos, 'the caret stays in it');
  assert.equal(outdentWhenEmpty(caretIn(st, '丙', 0)), false, 'with words');
  const img = new Store(':memory:');
  const p = img.add(text('父'));
  img.add(text(''), { parent: p.id, kind: 'todo' });
  assert.equal(outdentWhenEmpty(caretIn(stateOf(pageBefore(img, null, 100)), '', 0)), false, 'an empty to-do is made plain first (kinds.ts)');
});

test('⌥⇧↑ and ⌥⇧↓ move a block past the one above or below it, under the same parent; at the ends nothing happens', () => {
  const st0 = caretIn(stateOf(pageBefore(flat([['甲', ['一', '二']], '乙', '丙']), null, 100)), '乙', 1);
  assert.deepEqual(lines(run(st0, moveUp)), ['乙', '甲', '  一', '  二', '丙']);
  assert.deepEqual(where(run(st0, moveUp)), { block: '乙', offset: 1 });
  assert.deepEqual(lines(run(st0, moveDown)), ['甲', '  一', '  二', '丙', '乙']);
  assert.deepEqual(lines(run(caretIn(st0, '一'), moveUp)), lines(st0), 'first under its parent: it does not leave it');
  assert.deepEqual(lines(run(caretIn(st0, '丙'), moveDown)), lines(st0), 'last on the page');
});

test('with several blocks selected, they go together; a whole block selected (⌘A twice) goes the same way', () => {
  const st0 = stateOf(pageBefore(flat(['甲', '乙', '丙', '丁']), null, 100));
  const rows = readRows(st0.doc);
  const across = st0.apply(st0.tr.setSelection(TextSelection.create(st0.doc, rows[1]!.pos + 3, rows[2]!.pos + 3)));
  assert.deepEqual(lines(run(across, indent)), ['甲', '  乙', '  丙', '丁']);
  assert.deepEqual(lines(run(across, moveDown)), ['甲', '丁', '乙', '丙']);
  const whole = st0.apply(st0.tr.setSelection(NodeSelection.create(st0.doc, rows[3]!.pos)));
  assert.deepEqual(lines(run(whole, indent)), ['甲', '乙', '丙', '  丁']);
});

test('next to blocks whose line is not loaded (stubs): Tab can go under one; Shift+Tab can leave one, unless that would leave it empty', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲'));
  const a1 = s.add(text('甲一'), { parent: a.id });
  const x = ['x0', 'x1', 'x2', 'x3'].map((t) => s.add(text(t), { parent: a1.id }));
  s.add(text('甲二'), { parent: a.id });
  let st = stateOf(pageBefore(s, null, 100));
  const tr = st.tr;
  assert.equal(unloadAbove(tr, x[1]!.id), true);
  st = st.apply(tr);
  assert.deepEqual(lines(st), ['[甲]', '  [甲一]', '    x1', '    x2', '    x3', '  甲二']);
  assert.deepEqual(lines(run(caretIn(st, '甲二'), indent)), ['[甲]', '  [甲一]', '    x1', '    x2', '    x3', '    甲二']);
  assert.deepEqual(lines(run(caretIn(st, 'x2'), outdent)), ['[甲]', '  [甲一]', '    x1', '  x2', '    x3', '  甲二']);
  assert.deepEqual(lines(run(caretIn(st, 'x1'), outdent)), lines(st), 'every loaded block under 甲一 would leave it: nothing happens');
  assert.deepEqual(lines(run(caretIn(st, '甲二'), moveUp)), lines(st), 'a stub stays first');
});

test('with rows below not loaded, nothing moves the last row or the blocks it sits in', () => {
  const s = flat([]);
  const a = s.add(text('甲'));
  const x = ['x0', 'x1', 'x2', 'x3'].map((t) => s.add(text(t), { parent: a.id }));
  let st = stateOf(pageBefore(s, null, 100));
  const tr = st.tr;
  assert.equal(unloadBelow(tr, x[2]!.id), true);
  tr.setMeta(BOTTOM_OPEN, true);
  st = st.apply(tr);
  assert.deepEqual(lines(st), ['甲', '  x0', '  x1', '  x2']);
  for (const [what, t, cmd] of [['x2 under x1', 'x2', indent], ['x2 out of 甲', 'x2', outdent], ['x2 up', 'x2', moveUp],
    ['x1 out, taking x2 along', 'x1', outdent], ['x1 down past x2', 'x1', moveDown], ['甲 out (top level)', '甲', outdent]] as const) {
    assert.deepEqual(lines(run(caretIn(st, t), cmd)), lines(st), what);
  }
  assert.deepEqual(lines(run(caretIn(st, 'x1'), indent)), ['甲', '  x0', '    x1', '  x2'], 'x1 under x0 leaves that edge alone: fine');
});

// The same commands on many random pages, checked against what they mean
// for the list of rows. The save tests check that list against the database
// (random editing, with the window sliding), so this ties the keys to it.
function randomStore(seed: number): { store: Store; rnd: (k: number) => number } {
  const rnd = (k: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % k;
  };
  const s = new Store(':memory:');
  const ids: string[] = [];
  for (let i = 0; i < 80; i++) {
    const parent = ids.length && rnd(2) ? ids[rnd(ids.length)]! : null;
    ids.push(s.add(text(`块${i}`), parent === null ? {} : { parent }).id);
  }
  return { store: s, rnd };
}
const subtreeEnd = (rows: DocRow[], i: number) => { let j = i + 1; while (j < rows.length && rows[j]!.depth > rows[i]!.depth) j++; return j; };
// The sibling just before / after row i (same parent), or -1.
const siblingBefore = (rows: DocRow[], i: number) => { for (let k = i - 1; k >= 0 && rows[k]!.depth >= rows[i]!.depth; k--) if (rows[k]!.depth === rows[i]!.depth) return k; return -1; };
const parentOf = (rows: DocRow[], i: number) => { for (let k = i - 1; k >= 0; k--) if (rows[k]!.depth < rows[i]!.depth) return k; return -1; };

function expected(rows: DocRow[], i: number, j: number, cmd: string): DocRow[] | null {
  const end = subtreeEnd(rows, j);
  const shift = (d: number) => [...rows.slice(0, i), ...rows.slice(i, end).map((r) => ({ ...r, depth: r.depth + d })), ...rows.slice(end)];
  if (cmd === 'indent') return siblingBefore(rows, i) < 0 ? null : shift(1);
  if (cmd === 'outdent') {
    if (rows[i]!.depth === 0) return null;
    const p = parentOf(rows, i);
    if (rows[p]!.stub && siblingBefore(rows, i) < 0) return null; // the stub would be left empty
    return shift(-1);
  }
  if (cmd === 'up') {
    const k = siblingBefore(rows, i);
    if (k < 0 || rows[k]!.stub) return null;
    return [...rows.slice(0, k), ...rows.slice(i, end), ...rows.slice(k, i), ...rows.slice(end)];
  }
  const n = end < rows.length && rows[end]!.depth === rows[i]!.depth ? end : -1; // down
  if (n < 0) return null;
  const nEnd = subtreeEnd(rows, n);
  return [...rows.slice(0, i), ...rows.slice(n, nEnd), ...rows.slice(i, n), ...rows.slice(nEnd)];
}

test('random pages, random blocks, random commands: each does exactly what it means for the rows, keeps the caret, and undo puts it back', () => {
  const cmds: [string, Command][] = [['indent', indent], ['outdent', outdent], ['up', moveUp], ['down', moveDown]];
  const seen = { changed: 0, unchanged: 0, stubs: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const { store, rnd } = randomStore(seed);
    const all = pageBefore(store, null, 1_000_000).rows;
    for (let k = 0; k < 15; k++) {
      // A window that often opens inside a block, so stubs come first.
      const st0 = stateOf(pageBefore(store, all[10 + rnd(all.length - 10)]!.id, 10 + rnd(30)));
      const rows = readRows(st0.doc);
      const first = rows.findIndex((r) => !r.stub);
      if (first > 0) seen.stubs++;
      const i = first + rnd(rows.length - first);
      // Sometimes a stretch of siblings, from row i to a later sibling.
      let j = i;
      if (rnd(3) === 0) for (let n = subtreeEnd(rows, i); n < rows.length && rows[n]!.depth === rows[i]!.depth && rnd(2); n = subtreeEnd(rows, n)) j = n;
      const offset = rnd(rows[i]!.text.length + 1);
      const anchor = rows[i]!.pos + 2 + offset;
      const st = st0.apply(st0.tr.setSelection(TextSelection.create(st0.doc, anchor, j === i ? anchor : rows[j]!.pos + 2)));
      const [name, cmd] = cmds[rnd(cmds.length)]!;
      const after = run(st, cmd);
      const want = expected(rows, i, j, name) ?? rows;
      const show = (rs: DocRow[]) => rs.map((r) => `${r.depth}${r.stub ? 's' : ''}:${r.text}`);
      assert.deepEqual(show(readRows(after.doc)), show(want), `seed ${seed}, ${name} rows ${i}..${j}`);
      if (after.doc.eq(st.doc)) { seen.unchanged++; continue; }
      seen.changed++;
      assert.equal(after.selection.$from.node(-1).attrs.blockId, rows[i]!.blockId, 'the caret is still in the same block');
      assert.equal(after.selection.$from.parentOffset, offset, 'at the same place in its text');
      undo(after, (tr: Transaction) => { assert.ok(after.apply(tr).doc.eq(st.doc), `undo, seed ${seed}`); });
    }
  }
  assert.ok(seen.changed > 300 && seen.unchanged > 50 && seen.stubs > 100, JSON.stringify(seen));
});
