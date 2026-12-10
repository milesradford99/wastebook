// Links and references to other blocks (step 17), without a window: which
// addresses are links, where links are in text, content with links and
// references into the editor's document and back, what the main process
// checks and answers, pasting addresses, and the (( query. Typing, clicking
// and jumping are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { DOMSerializer } from '@tiptap/pm/model';
import { Store, text, uuidv7, linkOk as coreLinkOk } from '@wastebook/core';
import { openLink, pageAround, pageBefore, parseId, parseIds, refCounts, referrersOf, refTargets, searchBlocks } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { BLOCK_REF, canonRuns, docToRows, parseRuns, readRows, rowsToDoc } from '../src/renderer/doc.ts';
import { findLinks, linkBeforeEnd, linkOk } from '../src/renderer/links.ts';
import { linkOver, pasteTr } from '../src/renderer/paste.ts';
import { queryAt, refIds, refreshCopies } from '../src/renderer/refs.ts';
import { jumpTr, keepEdges } from '../src/renderer/load.ts';
import type { Run } from '../src/rows.ts';

const schema = getSchema(extensions);

const ADDRESSES = ['https://example.com', 'http://localhost:3000/a?b=c#d', 'https://例子.中国/路径', 'mailto:someone@example.com', '',
  'example.com', 'javascript:alert(1)', 'JavaScript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'vscode://x', 'https://', 'mailto:',
  'https://a b.com', 'https://a.com/\n', ' https://a.com', 'https://a.com/' + 'x'.repeat(3000), 'ftp://a.com'];

test('the page and the database agree on which addresses are links', () => {
  for (const a of ADDRESSES) assert.equal(linkOk(a), coreLinkOk(a), JSON.stringify(a));
  assert.deepEqual(ADDRESSES.filter((a) => linkOk(a)), ADDRESSES.slice(0, 4));
});

test('finding links in text: Chinese runs straight on after one; English punctuation at the end is not part of it', () => {
  const found = (t: string) => findLinks(t).map((l) => t.slice(l.from, l.to));
  assert.deepEqual(found('看这个https://a.com/x，然后再说'), ['https://a.com/x']);
  assert.deepEqual(found('see https://a.com/x. And (https://b.com/y) too'), ['https://a.com/x', 'https://b.com/y']);
  assert.deepEqual(found('wiki https://en.wikipedia.org/wiki/Foo_(bar) ok'), ['https://en.wikipedia.org/wiki/Foo_(bar)']);
  assert.deepEqual(found('写信给 mailto:a@b.com。'), ['mailto:a@b.com']);
  assert.deepEqual(found('xhttps://a.com javascript:alert(1) https:// 没有'), []);
  // Typing: the address, then a space or Chinese punctuation, makes a link; anything else does not yet.
  assert.deepEqual(linkBeforeEnd('看 https://a.com '), { from: 2, href: 'https://a.com' });
  assert.deepEqual(linkBeforeEnd('看https://a.com/x，'), { from: 1, href: 'https://a.com/x' });
  assert.deepEqual(linkBeforeEnd('see https://a.com. '), { from: 4, href: 'https://a.com' });
  assert.equal(linkBeforeEnd('看 https://a.com'), null);
  assert.equal(linkBeforeEnd('https://a.com 后面 '), null);
  assert.equal(linkBeforeEnd('看 https://a.com\n'), null, 'Enter is never the end of a link: the input rules would type a newline into the block');
});

const id1 = uuidv7();
const runs: Run[] = [{ t: '看 ' }, { t: '这篇', m: ['b'], h: 'https://a.com' }, { t: '文档', h: 'https://a.com' }, { t: '，还有 ' }, { t: '周五的事', r: id1 }, { t: '' , r: id1 }];

test('links and references into the editor\'s document and back: the same runs, from the JSON and from the live document', () => {
  const row = { id: uuidv7(), depth: 0, text: '看 这篇文档，还有 周五的事', runs, createdAt: 1, rev: 1 };
  const json = rowsToDoc([row]);
  const doc = schema.nodeFromJSON(json);
  for (const r of [docToRows(json)[0]!, readRows(doc)[0]!]) {
    assert.equal(r.text, row.text);
    assert.deepEqual(r.runs, runs);
  }
  // A reference is one position wide (the caret steps over it), and reads as its words.
  const line = doc.firstChild!.firstChild!;
  assert.equal(line.child(line.childCount - 2).type.name, BLOCK_REF);
  assert.equal(line.textContent, row.text);
  // Copied as HTML, it carries its target and words; a link, its address. Read back, they are the same.
  const html = DOMSerializer.fromSchema(schema).serializeFragment(line.content, { document: fakeDocument() });
  assert.ok(String(html.textContent).includes('周五的事'));
});

test('runs in their one form, and what the main process accepts', () => {
  assert.deepEqual(canonRuns([{ t: 'a', h: 'https://a.com' }, { t: 'b', h: 'https://a.com' }, { t: 'c', h: 'https://b.com' }]),
    [{ t: 'ab', h: 'https://a.com' }, { t: 'c', h: 'https://b.com' }]);
  assert.deepEqual(canonRuns([{ t: 'x', r: id1 }, { t: 'x', r: id1 }]), [{ t: 'x', r: id1 }, { t: 'x', r: id1 }], 'two references stay two');
  assert.deepEqual(parseRuns(runs, '看 这篇文档，还有 周五的事'), canonRuns(runs));
  for (const bad of [[{ t: 'x', h: 'javascript:alert(1)' }], [{ t: 'x', r: 'nope' }], [{ t: 'x', r: id1, m: ['b'] }], [{ t: 'x', r: id1, h: 'https://a.com' }], [{ t: 'x', href: 'https://a.com' }]]) {
    assert.equal(parseRuns(bad, 'x'), null, JSON.stringify(bad));
  }
});

test('a save with a link and a reference stores them; a bad link is refused before anything is written', () => {
  const s = new Store(':memory:');
  const old = s.add(text('周五的事'));
  const r = applySave(s, parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: '看 文档 周五的事', runs: [{ t: '看 ' }, { t: '文档', h: 'https://a.com' }, { t: ' ' }, { t: '周五的事', r: old.id }], place: { parent: null } }] }));
  assert.equal(r.ok, true);
  const row = pageBefore(s, null, 10).rows.at(-1)!;
  assert.deepEqual(row.runs, [{ t: '看 ' }, { t: '文档', h: 'https://a.com' }, { t: ' ' }, { t: '周五的事', r: old.id }]);
  assert.deepEqual(refCounts(s, [old.id]), [[old.id, 1]]);
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', runs: [{ t: 'x', h: 'file:///etc/passwd' }], place: { parent: null } }] }), /runs/);
});

test('what references ask the main process: the blocks as they are now, search, who refers to one, and how many', () => {
  const s = new Store(':memory:');
  const a = s.add(text('周五前给王总回复报价'));
  const box = s.add(text('盒子'));
  const inBox = s.add(text('盒子里的'), { parent: box.id });
  const gone = s.add(text('删掉的'));
  s.delete(gone.id, 1);
  const r1 = s.add({ v: 1, runs: [{ t: '见 ' }, { t: '周五前给王总回复报价', r: a.id }] });
  const elsewhere = uuidv7();
  assert.deepEqual(refTargets(s, [a.id, inBox.id, gone.id, elsewhere]), [
    { id: a.id, text: '周五前给王总回复报价', own: '周五前给王总回复报价' }, { id: inBox.id, text: '盒子里的', own: '盒子里的' },
    { id: gone.id, text: '', own: '', gone: true }, { id: elsewhere, text: '', own: '', gone: true }]);
  s.delete(box.id, 1);
  assert.deepEqual(refTargets(s, [inBox.id]), [{ id: inBox.id, text: '', own: '', gone: true }], 'inside a deleted block is gone too');
  assert.deepEqual(searchBlocks(s, '王总回复').map((f) => f.id), [a.id, r1.id], 'its own words first (step 18), then the block that refers to it');
  assert.throws(() => searchBlocks(s, 'x'.repeat(201)));
  assert.deepEqual(referrersOf(s, a.id).map((f) => [f.id, f.text]), [[r1.id, '见 周五前给王总回复报价']]);
  assert.deepEqual(refCounts(s, [a.id, box.id]), [[a.id, 1]]);
  assert.throws(() => parseIds(['not an id']));
  assert.throws(() => parseIds(Array.from({ length: 1001 }, () => a.id)));
  assert.throws(() => parseId(42));
  assert.equal(parseId(a.id), a.id);
});

test('the page around a block: rows above and below it, the blocks it sits in as context, folded ones unfolded first', () => {
  const s = new Store(':memory:');
  for (let i = 0; i < 30; i++) s.add(text(`前 ${i}`));
  const outer = s.add(text('外'));
  const mid = s.add(text('中'), { parent: outer.id });
  for (let i = 0; i < 3; i++) s.add(text(`中 ${i}`), { parent: mid.id });
  const target = s.add(text('目标'), { parent: mid.id });
  for (let i = 0; i < 30; i++) s.add(text(`后 ${i}`));
  s.fold(mid.id, true);
  s.fold(outer.id, true);
  const r = pageAround(s, target.id, 20);
  assert.ok(r.ok);
  if (!r.ok) return;
  const at = r.rows.findIndex((x) => x.id === target.id);
  assert.equal(at, 10, 'half above');
  assert.equal(r.rows.length, 20);
  assert.deepEqual(r.rows.slice(at - 5, at + 1).map((x) => `${x.depth}:${x.text}`), ['0:外', '1:中', '2:中 0', '2:中 1', '2:中 2', '2:目标']);
  assert.equal(r.atTop, false);
  assert.equal(r.atBottom, false);
  assert.equal(s.get(mid.id)!.collapsed, false, 'unfolded, so it is on the page');
  assert.equal(s.get(outer.id)!.collapsed, false);
  assert.deepEqual(s.changesSince(0, 1000).filter((o) => o.kind === 'fold').map((o) => o.patch), [{ collapsed: true }, { collapsed: true }, { collapsed: false }, { collapsed: false }]);

  // Near the top, with the page starting inside a block: context holds it.
  const deep = pageAround(s, s.rowsAfter(mid.id, 2).rows[1]!.block.id, 2); // 中 1: one row above it (中 0), inside 外 and 中
  assert.ok(deep.ok && deep.context.map((c) => c.text).join() === '外,中' && deep.rows[0]!.text === '中 0');

  s.delete(outer.id, 1);
  assert.deepEqual(pageAround(s, target.id), { ok: false }, 'inside a deleted block');
  assert.deepEqual(pageAround(s, uuidv7()), { ok: false });
});

test('opening a link: only http, https and mailto get through, whatever the page sends', async () => {
  const opened: string[] = [];
  const open = (u: string) => { opened.push(u); };
  for (const a of [...ADDRESSES, 42, null, { href: 'https://a.com' }]) await openLink(a, open);
  assert.deepEqual(opened, ADDRESSES.slice(0, 4));
});

test('pasting: addresses in pasted text become links; an address pasted over selected words links them', () => {
  const doc = schema.nodeFromJSON(rowsToDoc([{ id: uuidv7(), depth: 0, text: '读读这个', createdAt: 1, rev: 1 }]));
  let st = EditorState.create({ schema, doc });
  st = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 2 + 4)));
  const one = st.apply(pasteTr(st, '：https://a.com/x，好'));
  assert.deepEqual(readRows(one.doc)[0]!.runs, [{ t: '读读这个：' }, { t: 'https://a.com/x', h: 'https://a.com/x' }, { t: '，好' }]);
  const two = st.apply(pasteTr(st, '- 一 https://a.com\n- 二'));
  assert.deepEqual(readRows(two.doc).map((r) => r.runs ?? r.text), [[{ t: '读读这个一 ' }, { t: 'https://a.com', h: 'https://a.com' }], '二']);

  const sel = st.apply(st.tr.setSelection(TextSelection.create(st.doc, 2 + 2, 2 + 4)));
  assert.deepEqual(readRows(sel.apply(linkOver(sel, 'https://b.com')!).doc)[0]!.runs, [{ t: '读读' }, { t: '这个', h: 'https://b.com' }]);
  assert.equal(linkOver(sel, 'not a link'), null);
  assert.equal(linkOver(sel, 'javascript:alert(1)'), null);
  assert.equal(linkOver(st, 'https://b.com'), null, 'nothing selected: an ordinary paste');
});

test('the (( query: what follows (( or （（ up to the caret, on one line', () => {
  const at = (t: string) => {
    const doc = schema.nodeFromJSON(rowsToDoc([{ id: uuidv7(), depth: 0, text: t, createdAt: 1, rev: 1 }]));
    const st = EditorState.create({ schema, doc });
    return queryAt(st.apply(st.tr.setSelection(TextSelection.create(st.doc, 2 + t.length))));
  };
  assert.deepEqual(at('见((王总'), { from: 3, to: 7, query: '王总' });
  assert.deepEqual(at('见（（王总'), { from: 3, to: 7, query: '王总' });
  assert.deepEqual(at('(('), { from: 2, to: 4, query: '' });
  assert.equal(at('见(王总'), null);
  assert.equal(at('((王总))'), null);
  assert.equal(at('((第一行\n第二行'), null);
});

// Enough of a DOM document for ProseMirror's serializer, in plain Node.
function fakeDocument(): Document {
  type El = { nodeName: string; attrs: Record<string, string>; children: El[]; textContent: string; setAttribute(k: string, v: string): void; appendChild(c: El): El };
  const make = (name: string): El => {
    const el: El = {
      nodeName: name, attrs: {}, children: [],
      get textContent() { return this.children.map((c) => c.textContent).join(''); },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
    } as El;
    return el;
  };
  return {
    createElement: make,
    createElementNS: (_ns: string, name: string) => make(name),
    createTextNode: (t: string) => ({ nodeName: '#text', textContent: t, attrs: {}, children: [] }),
    createDocumentFragment: () => make('#fragment'),
  } as unknown as Document;
}

test('a jump replaces the page with the stretch around the block: stubs on top, and the bottom edge held while rows below are not loaded', () => {
  const s = new Store(':memory:');
  const outer = s.add(text('外'));
  for (let i = 0; i < 5; i++) s.add(text(`里 ${i}`), { parent: outer.id });
  const target = s.add(text('目标'), { parent: outer.id });
  for (let i = 0; i < 10; i++) s.add(text(`后 ${i}`));
  const before = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(s, null, 3).rows)), plugins: [keepEdges] });
  const r = pageAround(s, target.id, 6);
  assert.ok(r.ok);
  if (!r.ok) return;
  const tr = before.tr;
  jumpTr(tr, r);
  const st = before.apply(tr);
  assert.deepEqual(readRows(st.doc).map((x) => `${x.depth}:${x.stub ? '[' + x.blockId!.slice(-4) + ']' : x.text}`),
    [`0:[${outer.id.slice(-4)}]`, '1:里 2', '1:里 3', '1:里 4', '1:目标', '0:后 0', '0:后 1']);
  // A new block after the last loaded row would be saved after the rows not loaded: refused, as at any open bottom edge.
  const end = st.doc.content.size;
  const after = st.apply(st.tr.insert(end, schema.nodeFromJSON(rowsToDoc([{ id: uuidv7(), depth: 0, text: '新', createdAt: 1, rev: 1 }])).firstChild!));
  assert.ok(after.doc.eq(st.doc), 'refused');
  // Nor may the stub at the top go.
  const firstLine = readRows(st.doc)[1]!.pos;
  assert.ok(st.apply(st.tr.delete(0, firstLine)).doc.eq(st.doc));
});

/**
 * One pass of what the window does after it opens or saves: load every row,
 * ask for the blocks the references point at, rewrite the copies that differ
 * (`refreshCopies`), and save the blocks that changed. How many it changed.
 */
function refreshRound(s: Store): number {
  const rows = pageBefore(s, null, 1000).rows;
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(rows)) });
  const targets = new Map(refTargets(s, refIds(state.doc)).map((t) => [t.id, t]));
  const tr = refreshCopies(state, targets);
  if (!tr) return 0;
  assert.equal(tr.getMeta('addToHistory'), false, 'not in undo history: you did not type it');
  const after = readRows(state.apply(tr).doc);
  let changed = 0;
  for (const r of rows) {
    const now = after.find((x) => x.blockId === r.id)!;
    if (JSON.stringify(now.runs) === JSON.stringify(r.runs)) continue;
    s.update(r.id, r.rev, { content: { v: 1, runs: now.runs ?? [{ t: now.text }] } });
    changed++;
  }
  return changed;
}

const copies = (s: Store, id: string) => s.get(id)!.content.runs.filter((r) => r.r !== undefined).map((r) => r.t);

test('a reference\'s copy of its block\'s words is rewritten once when the block changes; a block gone keeps its copy', () => {
  const s = new Store(':memory:');
  const a = s.add(text('周五前给王总回复报价'));
  const gone = s.add(text('删掉的事'));
  const r = s.add({ v: 1, runs: [{ t: '见 ' }, { t: '周五前给王总回复报价', r: a.id }, { t: '，和 ' }, { t: '删掉的事', r: gone.id }] });
  assert.equal(refreshRound(s), 0, 'up to date: nothing written');
  s.update(a.id, 1, { content: text('下周一前给王总回复报价') });
  s.delete(gone.id, 1);
  assert.equal(refreshRound(s), 1);
  assert.deepEqual(copies(s, r.id), ['下周一前给王总回复报价', '删掉的事']);
  assert.equal(s.get(r.id)!.rev, 2, 'one ordinary edit');
  assert.equal(refreshRound(s), 0, 'once');
  // Search and the CLI read the copy: the new words are found now, the old ones no more.
  assert.deepEqual(s.search('下周一', 10).map((b) => b.id).sort(), [a.id, r.id].sort());
  assert.deepEqual(s.search('周五前', 10).map((b) => b.id), []);
});

test('two blocks that refer to each other settle: a reference shows its block\'s own words, and only the own words of a block that one refers to', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲'));
  const b = s.add(text('乙'));
  const c = s.add(text('丙'));
  s.update(a.id, 1, { content: { v: 1, runs: [{ t: '甲 见' }, { t: '乙', r: b.id }] } });
  s.update(b.id, 1, { content: { v: 1, runs: [{ t: '乙 见' }, { t: '甲', r: a.id }, { t: '和' }, { t: '丙', r: c.id }] } });
  s.update(c.id, 1, { content: { v: 1, runs: [{ t: '丙 见' }, { t: '甲', r: a.id }] } });
  const rounds: number[] = [];
  for (let i = 0; i < 6; i++) rounds.push(refreshRound(s));
  assert.deepEqual(rounds.slice(-3), [0, 0, 0], 'settled, never deeper on each pass');
  assert.deepEqual(copies(s, a.id), ['乙 见甲 见和丙 见']);
  assert.deepEqual(copies(s, b.id), ['甲 见乙 见和', '丙 见甲 见']);
  // Change one block's own words: each reference to it is rewritten, and it settles again.
  s.update(c.id, s.get(c.id)!.rev, { content: { v: 1, runs: [{ t: '丙改了 见' }, { t: '甲', r: a.id }] } });
  const again: number[] = [];
  for (let i = 0; i < 6; i++) again.push(refreshRound(s));
  assert.deepEqual(again.slice(-3), [0, 0, 0]);
  assert.deepEqual(copies(s, a.id), ['乙 见甲 见和丙改了 见']);
  assert.deepEqual(copies(s, b.id), ['甲 见乙 见和', '丙改了 见甲 见']);
  // A new reference copies what references show (search's words), not the copies inside the block.
  assert.deepEqual(searchBlocks(s, '乙 见').find((f) => f.id === b.id)?.text, '乙 见甲 见和丙改了 见');
});

test('step 25b: a reference shows at most ten characters, a Chinese one whole, a letter half; a line break as a space', async () => {
  const { clipWords, REF_CHARS } = await import('../src/renderer/refs.ts');
  assert.equal(REF_CHARS, 10);
  assert.equal(clipWords('周五前给王总回复报价'), '周五前给王总回复报价', 'ten: whole');
  assert.equal(clipWords('周五前给王总回复报价单'), '周五前给王总回复报价…');
  assert.equal(clipWords('read the B-tree chapter again'), 'read the B-tree chap…', 'letters count half: twenty of them');
  assert.equal(clipWords('给 Codex 跑一遍旧库升级'), '给 Codex 跑一遍旧库…');
  assert.equal(clipWords('第一行\n第二行'), '第一行 第二行');
  assert.equal(clipWords('一二三四五六七八九 十一'), '一二三四五六七八九…', 'no space left before the ellipsis');
  assert.equal(clipWords(''), '');
});
