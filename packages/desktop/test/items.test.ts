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
import { clearTypeAtStart, clearTypeWhenEmpty, isFixed, keepFixed, setType, tagOf, toggleTodo } from '../src/renderer/kinds.ts';
import { slashAt } from '../src/renderer/slash.ts';
import { afterSave, planSave, savedFrom } from '../src/renderer/save-plan.ts';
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
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(store, null, 100).rows)), plugins: [keepFixed] });
  return { store, state, item, start };
}

test('the page shows an item block and the responses under it, each with its tag, and they go back to the store the same', () => {
  const { store, state, item, start } = page();
  assert.deepEqual(lines(state), ['答应老王周五前报价', '事项 给老王报价', '  晚点再说 · 12月20日 ', '  放下 他自己说不急', '  财务还没给数']);
  const [, ib, later] = readRows(state.doc);
  assert.deepEqual(ib!.type, { kind: 'item', item, start: start.id });
  assert.deepEqual(later!.type, { kind: 'response', answer: 'later', day: '2026-12-20' });
  for (const r of readRows(state.doc)) {
    const b = store.get(r.blockId!)!;
    assert.deepEqual(kindOf(typeOf(b)), { kind: b.kind, props: b.props }, 'store → page → store is the same');
  }
  assert.deepEqual(['done', 'drop', 'not_item', 'not_done'].map((answer) => tagOf({ kind: 'response', answer } as BlockType)), ['办完了', '放下', '不是事项', '没办完']);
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

test('words, moves and deletes of item blocks and responses save; a new one sent by the page is refused before anything is written', () => {
  const { store, state: s0 } = page();
  let saved = savedFrom(pageBefore(store, null, 100).rows);
  let state = caretIn(s0, '给老王报价', 5);
  state = state.apply(state.tr.insertText('（等财务）'));
  state = caretIn(state, '他自己说不急', 6);
  state = state.apply(state.tr.insertText('，下周再问'));
  const plan = planSave(saved, readRows(state.doc));
  const result = applySave(store, parseBatch(plan.batch));
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok && result.failed, []);
  saved = afterSave(saved, plan, result).saved;
  assert.deepEqual(pageBefore(store, null, 100).rows.map((r) => `${tag(r.type)}${r.text}`),
    ['答应老王周五前报价', '事项 给老王报价（等财务）', '晚点再说 · 12月20日 ', '放下 他自己说不急，下周再问', '财务还没给数']);
  assert.deepEqual(planSave(saved, readRows(state.doc)).batch.ops, [], 'nothing left to save');
  const id = uuidv7();
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', place: { parent: null }, type: { kind: 'item', item: id, start: id } }] }), /not made on the page/);
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', place: { parent: null }, type: { kind: 'response', answer: 'done' } }] }), /not made on the page/);
});
