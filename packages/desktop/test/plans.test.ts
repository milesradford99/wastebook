// A slot block on the page (step 44, ADR 0007), without a window. Nothing
// makes one yet (the timeline, step 48, will), but whatever the page is
// given it keeps as core does: read and sent back the same, never made by
// the page, its kind, props and words fixed, at the top level; what the
// user writes under it is ordinary words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Store, text, uuidv7 } from '@wastebook/core';
import { kindOf, pageBefore, typeOf } from '../src/page.ts';
import { parseBatch } from '../src/save.ts';
import { extensions } from '../src/renderer/editor.ts';
import { parseType, readRows, rowsToDoc, sameType } from '../src/renderer/doc.ts';
import { isFixed, keepFixed, keepItemWords, keepLogsTop, setType } from '../src/renderer/kinds.ts';
import { indent } from '../src/renderer/outline.ts';

const schema = getSchema(extensions);
const T = Date.UTC(2026, 11, 19, 7, 30); // 15:30 in Shanghai
const PLAN = uuidv7(T);
const SLOT = uuidv7(T + 1);
const slotType = { kind: 'plan_slot', day: '2026-12-19', slot: SLOT, plan: PLAN, time: '15:40–17:10' } as const;
const dayType = { kind: 'plan_slot', day: '2026-12-19', plan: PLAN } as const;

function page() {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 3_600_000);
  store.add(text('平常一句'), { now: T - 3_600_000 });
  const slot = store.add(text('整理简历'), { kind: 'plan_slot', props: { day: '2026-12-19', slot: SLOT, plan: PLAN, time: '15:40–17:10' }, now: T });
  store.add(text('没做，被 PR 挤掉了'), { parent: slot.id, now: T + 1 });
  const day = store.add(text('12 月 19 日这一天'), { kind: 'plan_slot', props: { day: '2026-12-19', plan: PLAN }, now: T + 2 });
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(store, null, 100).rows)), plugins: [keepFixed, keepLogsTop, keepItemWords] });
  return { store, state, slot, day };
}
const tried = (st: EditorState, f: (tr: Transaction) => void): boolean => {
  const tr = st.tr;
  f(tr);
  return st.applyTransaction(tr).state !== st;
};
const row = (st: EditorState, t: string) => readRows(st.doc).find((r) => r.text === t)!;

test('the page reads slot blocks as stored, sends them back the same, and its check takes what core takes', () => {
  const { store, state, slot, day } = page();
  assert.deepEqual(readRows(state.doc).map((r) => r.type ?? null), [null, slotType, null, dayType]);
  for (const b of [slot, day]) assert.deepEqual(kindOf(typeOf(store.get(b.id)!)), { kind: b.kind, props: b.props });
  assert.deepEqual(parseType(slotType), slotType);
  assert.deepEqual(parseType({ ...slotType, time: '23:30–' }), { ...slotType, time: '23:30–' });
  assert.deepEqual(parseType(dayType), dayType);
  for (const bad of [{ ...dayType, time: '15:40–17:10' }, { ...dayType, slot: SLOT }, { ...slotType, time: '15:40-17:10' }, { ...slotType, time: '24:00–' },
    { ...slotType, plan: 'p1' }, { ...slotType, day: '2026-12-32' }, { ...slotType, title: '整理简历' }]) assert.equal(parseType(bad), null, JSON.stringify(bad));
  assert.equal(sameType(slotType, { ...slotType, time: '16:00–17:10' }), false);
  assert.equal(sameType(slotType, { ...slotType }), true);
  assert.equal(isFixed(slotType), true);
});

test('the page never makes one, never turns one into another kind, and never changes its words; under it the user writes freely', () => {
  const { state } = page();
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:1', text: '整理简历', place: { parent: null }, type: slotType }] }), /slot block is not made on the page/);
  const s = row(state, '整理简历');
  assert.equal(tried(state, (tr) => setType(tr, s.pos, null)), false, 'to text');
  assert.equal(tried(state, (tr) => setType(tr, s.pos, { ...slotType, time: '16:00–17:10' })), false, 'another time');
  assert.equal(tried(state, (tr) => setType(tr, row(state, '平常一句').pos, slotType)), false, 'text into a slot block');
  assert.equal(tried(state, (tr) => tr.insertText('和作品集', s.pos + 2 + '整理简历'.length)), false, 'its words');
  assert.equal(tried(state, (tr) => tr.insertText('。以后简历放上午', row(state, '没做，被 PR 挤掉了').pos + 2 + '没做，被 PR 挤掉了'.length)), true, 'the words under it');
});

test('a slot block stays at the top level: no indent puts it inside a block', () => {
  const { state } = page();
  const s = row(state, '整理简历');
  const caret = state.apply(state.tr.setSelection(TextSelection.create(state.doc, s.pos + 2)));
  let next: EditorState | null = null;
  indent(caret, (tr) => { next = caret.applyTransaction(tr).state; });
  assert.ok(next === null || next === caret, 'refused');
});
