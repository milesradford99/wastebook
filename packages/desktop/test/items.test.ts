// Item blocks and responses on the page (step 19, ADR 0004): the page shows
// them, with a tag in front (事项, or what was answered), and keeps them as
// they are: no marker, command, / menu or paste turns one into anything else,
// nor anything into one. Editing their words, moving and deleting them save
// as for any block. Making them is the panel's (step 23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { Store, text, uuidv7, dayOk as coreDayOk } from '@wastebook/core';
import { kindOf, pageBefore, typeOf } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { parseType, readRows, rowsToDoc, sameType } from '../src/renderer/doc.ts';
import { clearTypeAtStart, clearTypeWhenEmpty, isFixed, keepAnswers, keepFixed, keepItemWords, setType, tagOf, toggleTodo, TITLE_COPY, WITHDRAWN } from '../src/renderer/kinds.ts';
import { indent, moveDown, moveUp, outdent } from '../src/renderer/outline.ts';
import { splitBlock, joinBackward } from '@tiptap/pm/commands';
import { slashAt } from '../src/renderer/slash.ts';
import { afterSave, planSave, savedFrom, withChanged } from '../src/renderer/save-plan.ts';
import type { BlockType } from '../src/rows.ts';

const schema = getSchema(extensions);
const tag = (t: BlockType | undefined) => (t ? (tagOf(t) ?? `[${t.kind}]`) + ' ' : '');
const lines = (s: EditorState) => readRows(s.doc).map((r) => `${'  '.repeat(r.depth)}${tag(r.type)}${r.text}`);
const caretIn = (st: EditorState, t: string, offset = 0) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + offset)));
};

function page() {
  const store = new Store(':memory:');
  const start = store.add(text('答应老王周五前报价'));
  const item = uuidv7();
  const ib = store.add(text('给老王报价'), { kind: 'item', props: { item, start: start.id } });
  store.add(text(''), { parent: ib.id, kind: 'response', props: { answer: 'later', day: '2026-12-20' } });
  store.add(text('他自己说不急'), { parent: ib.id, kind: 'response', props: { answer: 'drop' } });
  store.add(text('财务还没给数'), { parent: ib.id });
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(store, null, 100).rows)), plugins: [keepFixed, keepItemWords, keepAnswers] });
  return { store, state, item, start };
}

test('the page shows an item block and the responses under it, each with its tag, and they go back to the store the same', () => {
  const { store, state, item, start } = page();
  assert.deepEqual(lines(state), ['答应老王周五前报价', '事项 给老王报价', '  晚点办 · 12月20日 ', '  不办了 他自己说不急', '  财务还没给数']);
  const [, ib, later] = readRows(state.doc);
  assert.deepEqual(ib!.type, { kind: 'item', item, start: start.id });
  assert.deepEqual(later!.type, { kind: 'response', answer: 'later', day: '2026-12-20' });
  for (const r of readRows(state.doc)) {
    const b = store.get(r.blockId!)!;
    assert.deepEqual(kindOf(typeOf(b)), { kind: b.kind, props: b.props }, 'store → page → store is the same');
  }
  assert.deepEqual(['done', 'drop', 'not_item', 'not_done'].map((answer) => tagOf({ kind: 'response', answer } as BlockType)), ['办完了', '不办了', '非事项', '还没完']);
});

test('parseType takes an item block and a response only in their one form; sameType compares what they hold', () => {
  const id = uuidv7();
  assert.deepEqual(parseType({ kind: 'item', item: id, start: id }), { kind: 'item', item: id, start: id });
  assert.deepEqual(parseType({ kind: 'response', answer: 'not_item' }), { kind: 'response', answer: 'not_item' });
  for (const bad of [
    { kind: 'item' }, { kind: 'item', item: 'e1', start: id }, { kind: 'item', item: id, start: id, title: 'x' },
    { kind: 'response' }, { kind: 'response', answer: 'maybe' }, { kind: 'response', answer: 'later' },
    { kind: 'response', answer: 'later', day: '2026-02-30' }, { kind: 'response', answer: 'done', day: '2026-12-20' },
  ]) assert.equal(parseType(bad), null, JSON.stringify(bad));
  assert.ok(!sameType({ kind: 'response', answer: 'later', day: '2026-12-20' }, { kind: 'response', answer: 'later', day: '2026-12-21' }));
  assert.ok(!sameType({ kind: 'item', item: id, start: id }, { kind: 'item', item: uuidv7(), start: id }));
  // The page's copy of core's dayOk says the same (it cannot import core).
  for (const d of ['2026-12-20', '2028-02-29', '2027-02-29', '2026-13-01', '0999-01-01', '26-12-20', '2026-1-2']) {
    assert.equal(parseType({ kind: 'response', answer: 'later', day: d }) !== null, coreDayOk(d), d);
  }
});

test('an item block and a response stay as they are: no Backspace, marker, ⌘Enter, / menu or type change, either way', () => {
  const { state } = page();
  const rows = readRows(state.doc);
  for (const t of ['给老王报价', '他自己说不急']) {
    const st = caretIn(state, t);
    let out = st;
    assert.equal(clearTypeAtStart(st, (tr) => { out = st.apply(tr); }), true, 'Backspace at the start is taken');
    assert.equal(out, st, '... and does nothing');
    assert.equal(clearTypeWhenEmpty(st, () => assert.fail('not when it has words')), false);
    out = st;
    toggleTodo(st, (tr) => { out = st.apply(tr); });
    assert.deepEqual(lines(out), lines(st), '⌘Enter leaves it as it is');
    const slashed = st.apply(st.tr.insertText('/'));
    assert.equal(slashAt(slashed), null, 'no / menu in it');
  }
  // An empty response: Enter is an ordinary Enter, not "back to text".
  assert.equal(clearTypeWhenEmpty(caretIn(state, '', 0), () => assert.fail('an empty response stays one')), false);
  const same = (pos: number, t: BlockType | null) => state.applyTransaction(setType(state.tr, pos, t)).state.doc.eq(state.doc);
  const [plain, ib, later] = rows;
  assert.ok(same(ib!.pos, null) && same(ib!.pos, { kind: 'heading', level: 1 }), 'an item block does not become text or a heading');
  assert.ok(same(later!.pos, { kind: 'response', answer: 'done' }), 'a response does not change its answer');
  assert.ok(same(later!.pos, { kind: 'todo', done: false }));
  assert.ok(same(plain!.pos, ib!.type!), 'text does not become an item block');
  assert.ok(same(plain!.pos, { kind: 'response', answer: 'done' }), 'nor a response');
  assert.ok(isFixed({ kind: 'image', file: `${'a'.repeat(64)}.png`, w: 1, h: 1 }) && !isFixed({ kind: 'quote' }) && !isFixed(null));
});

test('copied and pasted within the page, an item block or a response comes back as plain text: they are made on the panel', () => {
  const { state } = page();
  const ib = state.doc.child(1);
  const dom = ib.type.spec.toDOM!(ib) as [string, Record<string, string>];
  assert.equal(dom[1]['data-kind'], 'item');
  assert.deepEqual(Object.keys(dom[1]).sort(), ['class', 'data-block-id', 'data-kind'], 'its HTML says what it is, not which item');
  // What the editor reads back from a pasted block's HTML (the schema's own rule).
  const rule = schema.nodes.block!.spec.parseDOM![0]!;
  const el = (data: Record<string, string>) => ({ dataset: data, getAttribute: () => null, hasAttribute: () => false }) as unknown as HTMLElement;
  const read = (data: Record<string, string>) => (rule.getAttrs!(el(data)) as { blockType?: BlockType | null }).blockType ?? null;
  assert.equal(read({ kind: 'item' }), null);
  assert.equal(read({ kind: 'response' }), null);
  assert.deepEqual(read({ kind: 'todo', done: '' }), { kind: 'todo', done: true }, 'a to-do still comes back as one');
});

test('words (an item block\'s as its title\'s copy), moves and deletes of item blocks and responses save; a new one sent by the page is refused before anything is written', () => {
  const { store, state: s0 } = page();
  let saved = savedFrom(pageBefore(store, null, 100).rows);
  let state = caretIn(s0, '给老王报价', 5);
  state = state.apply(state.tr.insertText('（等财务）').setMeta(TITLE_COPY, true)); // as the title's copy follows it (step 23)
  state = caretIn(state, '他自己说不急', 6);
  state = state.apply(state.tr.insertText('，下周再问'));
  const plan = planSave(saved, readRows(state.doc));
  const result = applySave(store, parseBatch(plan.batch));
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok && result.failed, []);
  saved = afterSave(saved, plan, result).saved;
  assert.deepEqual(pageBefore(store, null, 100).rows.map((r) => `${tag(r.type)}${r.text}`),
    ['答应老王周五前报价', '事项 给老王报价（等财务）', '晚点办 · 12月20日 ', '不办了 他自己说不急，下周再问', '财务还没给数']);
  assert.deepEqual(planSave(saved, readRows(state.doc)).batch.ops, [], 'nothing left to save');
  const id = uuidv7();
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', place: { parent: null }, type: { kind: 'item', item: id, start: id } }] }), /not made on the page/);
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', place: { parent: null }, type: { kind: 'response', answer: 'done' } }] }), /not made on the page/);
});

// Step 23. What a command does here, or null when it was refused (or did nothing).
const run = (st: EditorState, cmd: (s: EditorState, d: (tr: import('@tiptap/pm/state').Transaction) => void) => boolean): EditorState | null => {
  let out: EditorState | null = null;
  cmd(st, (tr) => { const next = st.applyTransaction(tr).state; out = next.doc.eq(st.doc) ? null : next; });
  return out;
};
const edit = (st: EditorState, f: (tr: import('@tiptap/pm/state').Transaction) => void) => run(st, (s, d) => { const tr = s.tr; f(tr); d(tr); return true; });
const posOf = (st: EditorState, t: string) => readRows(st.doc).find((x) => x.text === t && !x.stub)!.pos;

test('step 23: an item block\'s words are not edited, only the whole block deleted; nothing of them left in another block', () => {
  const { state } = page();
  const ib = posOf(state, '给老王报价');
  const words = ib + 2; // inside the block, inside its line
  assert.equal(edit(caretIn(state, '给老王报价', 2), (tr) => tr.insertText('X')), null, 'typing');
  assert.equal(edit(state, (tr) => tr.delete(words + 1, words + 3)), null, 'cutting some of them');
  assert.equal(edit(state, (tr) => tr.addMark(words, words + 3, schema.marks.bold!.create())), null, 'a mark');
  assert.equal(run(caretIn(state, '给老王报价', 2), splitBlock), null, 'Enter in the middle');
  assert.equal(edit(state, (tr) => tr.delete(posOf(state, '答应老王周五前报价') + 4, words + 2)), null, 'cut from the block above into its words: their tail would join that block');
  // The same with nothing under it (its answers deleted): only this rule stands in the way.
  const n = state.doc.nodeAt(ib)!;
  const bare = state.apply(state.tr.delete(ib + 1 + n.firstChild!.nodeSize, ib + n.nodeSize - 1));
  assert.deepEqual(lines(bare).slice(0, 2), ['答应老王周五前报价', '事项 给老王报价']);
  assert.equal(edit(bare, (tr) => tr.delete(posOf(bare, '答应老王周五前报价') + 4, words + 2)), null, '... its words\' tail left in the block above');
  assert.equal(run(caretIn(state, '答应老王周五前报价', '答应老王周五前报价'.length), (s, d) => { const tr = s.tr; tr.delete(s.selection.head, words); d(tr); return true; }), null, 'Delete at the end of the block above');
  assert.ok(lines(state).includes('事项 给老王报价'));

  // Deleted whole, with what is under it: fine.
  const whole = edit(state, (tr) => tr.delete(ib, ib + state.doc.nodeAt(ib)!.nodeSize));
  assert.deepEqual(whole && lines(whole), ['答应老王周五前报价']);
  // A cut from the block above through all of it: fine, nothing of its words is left.
  const end = ib + state.doc.nodeAt(ib)!.nodeSize;
  assert.ok(edit(state, (tr) => tr.delete(posOf(state, '答应老王周五前报价') + 4, end)));
  // Its title, copied in: the one edit of its words.
  const copied = edit(state, (tr) => tr.insertText('给老王报价（改）', words, words + '给老王报价'.length).setMeta(TITLE_COPY, true));
  assert.ok(copied && lines(copied).includes('事项 给老王报价（改）'));
  // A response's own words are still the user's.
  assert.ok(edit(caretIn(state, '他自己说不急', 6), (tr) => tr.insertText('，下周再问')));
});

test('step 23: a response stays under its item block: no outdent, indent, move or delete takes it out; within it, it moves', () => {
  const { state } = page();
  const at = (t: string) => caretIn(state, t, 0);
  assert.equal(run(at('他自己说不急'), outdent), null, 'outdent');
  assert.equal(run(at('他自己说不急'), indent), null, 'indent: under the response above it');
  const down = run(at('他自己说不急'), moveDown);
  assert.ok(down, 'down, past the comment under the same item block: still under it');
  assert.deepEqual(lines(down!).slice(1), ['事项 给老王报价', '  晚点办 · 12月20日 ', '  财务还没给数', '  不办了 他自己说不急']);
  assert.equal(run(caretIn(down!, '他自己说不急', 0), moveDown), null, 'down out of the item block');
  const empty = readRows(state.doc).find((r) => r.type?.kind === 'response' && r.text === '')!;
  const upper = state.apply(state.tr.setSelection(TextSelection.create(state.doc, empty.pos + 2)));
  assert.equal(run(upper, moveUp), null, 'up out of the item block');
  // The item block deleted from around it, its responses left: refused. Whole: fine (above).
  const ib = posOf(state, '给老王报价');
  assert.equal(edit(state, (tr) => { const n = state.doc.nodeAt(ib)!; tr.replaceWith(ib, ib + n.nodeSize, n.content.cut(n.firstChild!.nodeSize)); }), null);
  // Deleted: fine; that takes the answer back.
  const r = posOf(state, '他自己说不急');
  assert.ok(edit(state, (tr) => tr.delete(r, r + state.doc.nodeAt(r)!.nodeSize)));
  // The comment under it moves out freely.
  assert.ok(run(at('财务还没给数'), outdent));
  void joinBackward;
});

test('step 23: an item block\'s words follow its item\'s title: the page rewrites the copy, outside undo, and the save keeps it', async () => {
  const { handIn, lastLseq } = await import('@wastebook/core');
  const { itemTitles } = await import('../src/panel.ts');
  const { copyTitles, itemsOnPage } = await import('../src/renderer/titles.ts');
  const { store, state, item, start } = page();
  const other = uuidv7();
  handIn(store, { basedOn: 0, seen: lastLseq(store), items: [{ id: item, title: '给老王报价，下周一前', progress: '', state: 'dropped', nextStep: '', why: '…' }, { id: other, title: '别的', progress: '', why: '…' }],
    blocks: [{ item, block: start.id, role: 'start', why: '…' }, { item: other, block: start.id, role: 'start', why: '…' }] });
  assert.deepEqual(itemsOnPage(state), [item]);
  let titles = new Map(itemTitles(store, [item, uuidv7()]));
  assert.deepEqual([...titles], [[item, '给老王报价，下周一前']], 'an item the panel never had: left out');
  const tr = copyTitles(state, titles)!;
  assert.equal(tr.getMeta('addToHistory'), false);
  const after = state.apply(tr);
  assert.ok(lines(after).includes('事项 给老王报价，下周一前'), 'copied in, past the guard');
  assert.equal(copyTitles(after, titles), null, 'nothing differs: nothing to do');
  const saved = savedFrom(pageBefore(store, null, 100).rows);
  const result = applySave(store, parseBatch(planSave(saved, readRows(after.doc)).batch));
  assert.ok(result.ok && result.failed.length === 0);
  assert.equal(pageBefore(store, null, 100).rows[1]!.text, '给老王报价，下周一前', 'saved: search and wb read it');
  // Closed (the fixture's newest answer is drop) or taken off the panel: it keeps the title it had last.
  handIn(store, { basedOn: 1, seen: lastLseq(store), items: [{ id: other, state: 'gone', why: '并到别的了' }] });
  titles = new Map(itemTitles(store, [item, other]));
  assert.deepEqual([titles.get(item), titles.get(other)], ['给老王报价，下周一前', '别的']);
});

test('step 23 (decided at its review): an answer taken back shows struck through; only the panel takes one back; autosave then finds nothing to save', () => {
  const { store, state } = page();
  const r = readRows(state.doc).find((x) => x.text === '他自己说不急')!;
  const off: BlockType = { kind: 'response', answer: 'drop', withdrawn: true };
  // The one form on the page and the wire, and back to the store the same.
  assert.deepEqual(parseType({ kind: 'response', answer: 'drop', withdrawn: true }), off);
  assert.deepEqual(parseType({ kind: 'response', answer: 'later', day: '2026-12-20', withdrawn: true }), { kind: 'response', answer: 'later', day: '2026-12-20', withdrawn: true });
  for (const bad of [{ kind: 'response', answer: 'drop', withdrawn: false }, { kind: 'response', answer: 'drop', withdrawn: 1 }]) assert.equal(parseType(bad), null, JSON.stringify(bad));
  assert.equal(sameType(off, { kind: 'response', answer: 'drop' }), false);
  assert.deepEqual(kindOf(off), { kind: 'response', props: { answer: 'drop', withdrawn: true } });
  // The page alone never takes one back, nor brings one back.
  assert.equal(state.applyTransaction(setType(state.tr, r.pos, off)).state, state, 'no meta: refused');
  const w = store.withdraw(r.blockId!, store.get(r.blockId!)!.rev);
  const struck = state.applyTransaction(setType(state.tr, r.pos, off).setMeta(WITHDRAWN, true)).state;
  assert.notEqual(struck, state);
  assert.deepEqual(readRows(struck.doc).find((x) => x.text === '他自己说不急')!.type, off);
  assert.equal(struck.applyTransaction(setType(struck.tr, r.pos, { kind: 'response', answer: 'drop' }).setMeta(WITHDRAWN, true)).state, struck, 'not back');
  assert.equal(state.applyTransaction(setType(state.tr, r.pos, { kind: 'response', answer: 'done', withdrawn: true }).setMeta(WITHDRAWN, true)).state, state, 'nothing else with it');
  // Known saved as main left it: nothing to save; its words still the user's.
  const saved = withChanged(savedFrom(pageBefore(store, null, 100).rows.map((x) => (x.id === w.id ? { ...x, type: { kind: 'response' as const, answer: 'drop' as const }, rev: 1 } : x))), w.id, off, w.rev);
  assert.deepEqual(planSave(saved, readRows(struck.doc)).batch.ops, []);
  const typed = struck.apply(struck.tr.insertText('，算了', r.pos + 2 + '他自己说不急'.length));
  const plan = planSave(saved, readRows(typed.doc));
  assert.deepEqual(plan.batch.ops.map((o) => [o.kind, 'text' in o ? o.text : null, 'type' in o, 'rev' in o ? o.rev : null]), [['edit', '他自己说不急，算了', false, w.rev]], 'only its words, at its rev now');
  applySave(store, parseBatch(plan.batch));
  assert.deepEqual(store.get(w.id)!.props, { answer: 'drop', withdrawn: true });
});
