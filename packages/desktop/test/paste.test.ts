// Pasting several lines (step 16b), without a window: how a text is read
// into lines and levels, and where ⌘V puts them, on the real editor schema
// with ProseMirror's own replaceSelection (what its paste does with the
// slice); and that saving gives the database the same page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { applySave } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { rowsToDoc, readRows, type EditorRow } from '../src/renderer/doc.ts';
import { keepEdges } from '../src/renderer/load.ts';
import { keepFolded } from '../src/renderer/fold.ts';
import { savedFrom, planSave } from '../src/renderer/save-plan.ts';
import { outlineOf, outlineSlice, pasteTr } from '../src/renderer/paste.ts';
import type { BlockType, PageChunk } from '../src/rows.ts';

type DocRow = EditorRow & { pos: number };
const schema = getSchema(extensions);
const stateOf = (c: PageChunk) => EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(c.rows, c.context)), plugins: [keepEdges, keepFolded, history()] });
// A row as text: indented by depth, its type as Markdown would write it, * if it is a new block.
const mark = (t: BlockType | null | undefined) => !t ? '' : t.kind === 'heading' ? '#'.repeat(t.level) + ' ' : t.kind === 'todo' ? (t.done ? '[x] ' : '[ ] ') : '> ';
const show = (rs: { depth: number; text: string; blockId?: string | null | undefined; type?: BlockType | null | undefined }[]) => rs.map((r) => `${'  '.repeat(r.depth)}${mark(r.type)}${r.text}${r.blockId === null ? ' *' : ''}`);
const caretIn = (st: EditorState, t: string, offset: number) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + offset)));
};
const pasted = (st: EditorState, t: string) => st.apply(pasteTr(st, t)); // what ⌘V does with the clipboard's text
const lv = (t: string) => outlineOf(t).map((l) => `${l.level}:${mark(l.type)}${l.text}`);

function page(names: (string | [string, string[]])[]): Store {
  const s = new Store(':memory:');
  for (const n of names) {
    if (typeof n === 'string') { s.add(text(n)); continue; }
    const p = s.add(text(n[0]));
    for (const k of n[1]) s.add(text(k), { parent: p.id });
  }
  return s;
}

test('lines and levels: tabs, two or four spaces, each step in is one level; blank lines are left out', () => {
  assert.deepEqual(lv('a\n\tb\n\t\tc\n\td\ne'), ['0:a', '1:b', '2:c', '1:d', '0:e']);
  assert.deepEqual(lv('a\n  b\n    c\n  d'), ['0:a', '1:b', '2:c', '1:d']);
  assert.deepEqual(lv('a\n    b\n        c\nd'), ['0:a', '1:b', '2:c', '0:d']);
  assert.deepEqual(lv('a\r\n\r\n\tb\r\n\r\nc\r\n'), ['0:a', '1:b', '0:c'], 'Windows line ends; blank lines between items');
  assert.deepEqual(lv('a\n\t\t\tb'), ['0:a', '1:b'], 'never more than one level below the line above');
  assert.deepEqual(lv('    a\n        b\nc\n    d'), ['0:a', '1:b', '0:c', '1:d'], 'the first line sets level 0; a line further left is level 0 too');
  assert.deepEqual(lv('a\n    b\n  c'), ['0:a', '1:b', '1:c'], 'back out to between two levels: under the outer one');
  assert.deepEqual(lv('a\n\tb\n    c'), ['0:a', '1:b', '1:c'], 'a tab is four spaces when they are mixed');
  assert.deepEqual(lv('a  \n\tb\t'), ['0:a', '1:b'], 'spaces at the end of a line are dropped');
  assert.deepEqual(lv('　　第一段\n　　第二段'), ['0:　　第一段', '0:　　第二段'], 'full-width spaces are text, not indentation');
  assert.deepEqual(lv('\n \n\t\n'), [], 'nothing but blank lines');
});

test('a list: the markers come off, and a line without one runs on in the item above it', () => {
  assert.deepEqual(lv('- a\n  - b\n    - c\n- d'), ['0:a', '1:b', '2:c', '0:d'], 'Markdown, Notion');
  assert.deepEqual(lv('- a\n\t- b\n\t  more of b\n- c'), ['0:a', '1:b\nmore of b', '0:c'], 'Logseq: a block over two lines');
  assert.deepEqual(lv('* a\n+ b\n• c'), ['0:a', '0:b', '0:c']);
  assert.deepEqual(lv('- foo'), ['0:foo'], 'one item');
  assert.deepEqual(lv('a\n- b'), ['0:a', '0:- b'], 'not a list unless the first line is an item: the dash stays');
  assert.deepEqual(lv('1. a\n2. b'), ['0:1. a', '0:2. b'], 'numbers are what the line says: they stay');
  assert.deepEqual(lv('-1 and **bold**\n*x*'), ['0:-1 and **bold**', '0:*x*'], 'a dash or star not followed by a space is not a marker');
});

test('⌘V of several lines in the middle of a block: the first line goes in at the caret, the rest follow as blocks at their depths, and the rest of the line ends up after the last one', () => {
  const st0 = caretIn(stateOf(pageBefore(page(['甲', '乙乙', '丙']), null, 100)), '乙乙', 1);
  const st = pasted(st0, 'x\n\ty\nz');
  assert.deepEqual(show(readRows(st.doc)), ['甲', '乙x', '  y *', 'z乙 *', '丙']);
  assert.equal(readRows(st.doc)[1]!.blockId, readRows(st0.doc)[1]!.blockId, 'the caret\'s block keeps its id: it keeps the text before the caret');
  assert.deepEqual({ text: st.selection.$from.parent.textContent, at: st.selection.$from.parentOffset }, { text: 'z乙', at: 1 }, 'the caret ends after what was pasted');
});

test('⌘V at the end of a block with blocks under it: they stay where they are on screen, after the pasted lines, at the same depth', () => {
  const s0 = stateOf(pageBefore(page([['甲', ['一', '二']], '乙']), null, 100));
  const ids = (st: EditorState) => readRows(st.doc).filter((r) => r.blockId).map((r) => `${r.text}=${r.blockId}`);
  const before = ids(s0).map((x) => x.replace(/^甲=/, '甲x='));

  const same = pasted(caretIn(s0, '甲', 1), 'x\ny');
  assert.deepEqual(show(readRows(same.doc)), ['甲x', 'y *', '  一', '  二', '乙'], 'lines side by side stay side by side; 一 and 二 are now under y, where they show');
  assert.deepEqual(ids(same), before, 'every block keeps its id');

  const deeper = pasted(caretIn(s0, '甲', 1), 'x\n\ty\n\t\tz');
  assert.deepEqual(show(readRows(deeper.doc)), ['甲x', '  y *', '    z *', '  一', '  二', '乙'], 'lines under the first one go first under the caret\'s block');
  assert.deepEqual(ids(deeper), before);
});

test('⌘V of one line is plain text in the line; of nothing but blank lines, nothing; in an empty block, its first line fills it', () => {
  const st0 = stateOf(pageBefore(page(['甲', '乙']), null, 100));
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '甲', 1), '\tx\n').doc)), ['甲x', '乙'], 'indentation and the line break go');
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '甲', 1), '\n\n').doc)), ['甲', '乙']);
  // An empty new block, as Enter at the end of 甲 makes it.
  const end = st0.doc.child(0).nodeSize;
  const made = st0.tr.insert(end, schema.nodes.block!.create(null, schema.nodes.line!.create()));
  const empty = st0.apply(made.setSelection(TextSelection.create(made.doc, end + 2)));
  assert.deepEqual(show(readRows(empty.doc)), ['甲', ' *', '乙']);
  assert.deepEqual(show(readRows(pasted(empty, '- a\n  - b\n- c').doc)), ['甲', 'a *', '  b *', 'c *', '乙']);
});

test('⌘V of a whole block selected (⌘A twice) puts the lines in its place', () => {
  const st0 = stateOf(pageBefore(page(['甲', '乙', '丙']), null, 100));
  const r = readRows(st0.doc)[1]!;
  const sel = st0.apply(st0.tr.setSelection(NodeSelection.create(st0.doc, r.pos)));
  assert.deepEqual(show(readRows(pasted(sel, 'x\n\ty').doc)), ['甲', 'x *', '  y *', '丙']);
});

test('⌘V into a folded block\'s line, with lines indented under the first: refused as it is (the window unfolds it first, as Tab does); lines side by side are fine', () => {
  const s = page([['收起', ['里面']], '乙']);
  s.fold(pageBefore(s, null, 100).rows[0]!.id, true);
  const st0 = caretIn(stateOf(pageBefore(s, null, 100)), '收起', 2);
  assert.deepEqual(show(readRows(st0.doc)), ['收起', '乙']);
  const tr = st0.tr.replaceSelection(outlineSlice(schema, 'x\n\ty'));
  assert.deepEqual(show(readRows(st0.applyTransaction(tr).state.doc)), ['收起', '乙'], 'keepFolded refuses it');
  assert.deepEqual(show(readRows(pasted(st0, 'x\ny').doc)), ['收起x', 'y *', '乙']);
});

test('step 16c: a line starting with a block marker comes in as that kind of block, the marker out of its text', () => {
  assert.deepEqual(lv('# 本周\n- [ ] 买牛奶\n- [x] 交房租\n  - > 引一句'), ['0:# 本周', '0:[ ] 买牛奶', '0:[x] 交房租', '1:> 引一句'], 'Markdown: a heading, then a list of to-dos');
  assert.deepEqual(lv('## 第二章\n### 一节\n正文'), ['0:## 第二章', '0:### 一节', '0:正文']);
  assert.deepEqual(lv('> 第一句\n> 第二句'), ['0:> 第一句', '0:> 第二句'], 'a quoted email: each line a quote');
  assert.deepEqual(lv('- [ ]\n- [X] 大写的 X'), ['0:[ ] ', '0:[x] 大写的 X'], 'an empty to-do; X in either case');
  assert.deepEqual(lv('【】 中文输入法的待办\n》 中文的引用'), ['0:[ ] 中文输入法的待办', '0:> 中文的引用']);
  assert.deepEqual(lv('#\n>\n#标签不是标题\n[]没有空格'), ['0:#', '0:>', '0:#标签不是标题', '0:[]没有空格'], 'no space after it: not a marker');
  assert.deepEqual(lv('- 一项\n  > 接着这一项写的'), ['0:一项\n> 接着这一项写的'], 'a line running on in a list item stays text');
});

test('step 16c: a first line with a marker joins the caret\'s block only at the start of its line (the block takes its kind); anywhere else it starts a block of its own', () => {
  const st0 = stateOf(pageBefore(page(['甲', '前后']), null, 100));
  const id = readRows(st0.doc)[1]!.blockId;
  const start = pasted(caretIn(st0, '前后', 0), '# 标题\n- [ ] 一件事');
  assert.deepEqual(show(readRows(start.doc)), ['甲', '# 标题', '[ ] 一件事前后 *'], 'at the start: the block becomes a heading; the rest of its line goes after the last pasted line (step 16b)');
  assert.equal(readRows(start.doc)[1]!.blockId, id);
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '前后', 1), '# 标题\n- [ ] 一件事').doc)), ['甲', '前', '# 标题 *', '[ ] 一件事后 *'], 'mid-line: as if Enter were pressed at the caret first');
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '前后', 0), '[x] 做完了').doc)), ['甲', '[x] 做完了前后'], 'one line, at the start');
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '前后', 2), '[x] 做完了').doc)), ['甲', '前后', '[x] 做完了 *'], 'one line, at the end');
  assert.deepEqual(show(readRows(pasted(caretIn(st0, '前后', 2), '还是字\n[ ] 一件事').doc)), ['甲', '前后还是字', '[ ] 一件事 *'], 'a first line with no marker joins as before');
});

test('step 16c: pasted to-dos and headings are saved with their kind, in the same add as their text', () => {
  const store = page(['清单']);
  const chunk = pageBefore(store, null, 100);
  const after = pasted(caretIn(stateOf(chunk), '清单', 2), '- [ ] 牛奶\n- [x] 鸡蛋\n## 下周');
  assert.deepEqual(show(readRows(after.doc)), ['清单', '[ ] 牛奶 *', '[x] 鸡蛋 *', '## 下周 *'], 'pasted at the end of 清单: the to-dos come after it, not into its text');
  const plan = planSave(savedFrom(chunk.rows), readRows(after.doc));
  assert.deepEqual(plan.batch.ops.map((o) => o.kind), ['add', 'add', 'add']);
  assert.ok(applySave(store, plan.batch).ok);
  assert.deepEqual(pageBefore(store, null, 100).rows.map((r) => `${mark(r.type)}${r.text}`), ['清单', '[ ] 牛奶', '[x] 鸡蛋', '## 下周']);
});

// ---- Random pages, random outlines pasted at random places ----

function rand(seed: number) {
  return (k: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % k;
  };
}
function randomStore(rnd: (k: number) => number) {
  const s = new Store(':memory:');
  const ids: string[] = [];
  for (let i = 0; i < 40; i++) {
    const parent = ids.length && rnd(2) ? ids[rnd(ids.length)]! : null;
    ids.push(s.add(text(`块${i}`), parent === null ? {} : { parent }).id);
  }
  return s;
}
// An outline as some app would copy it: its lines and levels, and the text.
type Want = { text: string; level: number; type: BlockType | null };
const KINDS: [string, BlockType | null][] = [['', null], ['', null], ['', null], ['# ', { kind: 'heading', level: 1 }], ['[ ] ', { kind: 'todo', done: false }], ['[x] ', { kind: 'todo', done: true }], ['> ', { kind: 'quote' }]];
function randomOutline(rnd: (k: number) => number, n: number): { lines: Want[]; text: string } {
  const unit = ['\t', '  ', '    '][rnd(3)]!;
  const base = unit.repeat(rnd(2));
  const marker = ['', '- ', '* '][rnd(3)]!;
  const eol = rnd(4) ? '\n' : '\r\n';
  const lines: Want[] = [];
  let out = '';
  for (let i = 0; i < n; i++) {
    const level = i === 0 ? 0 : rnd(lines[i - 1]!.level + 2);
    const [typed, type] = KINDS[rnd(KINDS.length)]!; // step 16c: some lines start with a block marker
    lines.push({ text: `新${i}`, level, type });
    out += base + unit.repeat(level) + marker + typed + `新${i}` + eol + (rnd(5) ? '' : eol);
  }
  return { lines, text: out };
}

test('random pages, random outlines: the pasted lines go right after the caret at their depths, nothing else moves on screen, saving gives the database the same page, and undo puts it back', () => {
  let n = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rnd = rand(seed);
    const store = randomStore(rnd);
    for (let k = 0; k < 8; k++) {
      const chunk = pageBefore(store, null, 1_000_000);
      const st0 = stateOf(chunk);
      const rows: DocRow[] = readRows(st0.doc);
      const i = rnd(rows.length);
      const off = rnd(rows[i]!.text.length + 1);
      const { lines: pastedLines, text: t } = randomOutline(rnd, 1 + rnd(6));
      const st = st0.apply(st0.tr.setSelection(TextSelection.create(st0.doc, rows[i]!.pos + 2 + off)));

      // What it means for the rows.
      const r = rows[i]!;
      const head = r.text.slice(0, off), tail = r.text.slice(off);
      // A first line with a marker: at the start of the line the caret's block
      // takes its type; elsewhere it starts a block of its own (an empty first line joins instead).
      const first = pastedLines[0]!;
      const lines = first.type && off > 0 ? [{ text: '', level: 0, type: null }, ...pastedLines] : pastedLines;
      const want = [
        ...rows.slice(0, i),
        { ...r, text: head + lines[0]!.text + (lines.length === 1 ? tail : ''), type: first.type && off === 0 ? first.type : r.type },
        ...lines.slice(1).map((l, j) => ({ depth: r.depth + l.level, text: l.text + (j === lines.length - 2 ? tail : ''), blockId: null, type: l.type })),
        ...rows.slice(i + 1),
      ];
      const after = pasted(st, t);
      const msg = `seed ${seed}, paste ${k}: at ${r.text}|${off}\n${t}`;
      assert.deepEqual(show(readRows(after.doc)), show(want), msg);
      assert.deepEqual(readRows(after.doc).map((x) => x.blockId), want.map((x) => x.blockId), `${msg}: ids`);
      undo(after, (u: Transaction) => { assert.ok(after.apply(u).doc.eq(st0.doc), `undo, ${msg}`); });

      const plan = planSave(savedFrom(chunk.rows), readRows(after.doc));
      const res = applySave(store, plan.batch);
      assert.ok(res.ok && res.failed.length === 0, msg);
      assert.deepEqual(show(pageBefore(store, null, 1_000_000).rows), show(want.map((x) => ({ ...x, blockId: undefined }))), `saved, ${msg}`);
      n++;
    }
  }
  assert.equal(n, 320);
});
