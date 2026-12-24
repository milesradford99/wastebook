// A slot block on the page (step 44, ADR 0007), without a window. Only the
// timeline makes one (step 48, through main); whatever the page is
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

// Steps 47 and 48: what main gives the timeline, and what it takes from it.
import { handInPlan, lastLseq, markHabit, plainText } from '@wastebook/core';
import { readDay, sayOnDay } from '../src/plan.ts';
import { doneHabit } from '../src/habits.ts';
import { clock } from '../src/renderer/clock.ts';
import { buttonDay, goneOf, underWay, versionWords } from '../src/renderer/timeline.ts';
import { tagOf } from '../src/renderer/kinds.ts';

function planned() {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 3_600_000);
  const h = store.add(text('提肛'), { kind: 'habit', props: { times: 3, amount: 30 }, now: T - 3_600_000 });
  const { slots } = handInPlan(store, {
    day: '2026-12-19', basedOn: 0, seen: lastLseq(store), from: '15:30', note: '下午做简历',
    slots: [
      { start: '15:40', end: '17:10', title: '整理简历', main: true, why: '周五前要交', habits: [{ habit: h.id, amount: 10 }] },
      { start: '17:30', end: '18:15', title: '学乐理', why: '每天半小时', habits: [{ habit: h.id, at: '17:45' }] },
      { start: '22:30', end: null, title: '读书', why: '睡前' },
    ],
  }, { now: T });
  return { store, h, slots };
}

test('a day as the timeline shows it: the version, every slot, the habits ticked in turn, the words said on each', () => {
  const { store, h, slots } = planned();
  const none = readDay(store, '2026-12-20', T);
  assert.deepEqual([none.plan, none.slots, none.today, none.days], [null, [], '2026-12-19', ['2026-12-19']]);
  markHabit(store, h.id, { by: 'plan', now: T + 60_000 });
  markHabit(store, h.id, { by: 'self', now: T + 61_000 }); // by the user's own hand: not a tick on the timeline
  sayOnDay(store, { day: '2026-12-19', slot: slots[0]!.slot, words: '做完了' }, T + 120_000);
  sayOnDay(store, { day: '2026-12-19', slot: slots[0]!.slot, words: '比计划晚' }, T + 121_000);
  sayOnDay(store, { day: '2026-12-19', slot: null, words: '排得太满' }, T + 122_000);
  const d = readDay(store, undefined, T + 180_000);
  assert.deepEqual([d.day, d.now, d.plan?.n, d.plan?.note, d.said.map((w) => w.words)], ['2026-12-19', '15:33', 1, '下午做简历', ['排得太满']]);
  assert.deepEqual(d.slots.map((s) => [s.start, s.end, s.title, s.main, s.said.map((w) => w.words), s.habits.map((x) => [x.name, x.at ?? null, x.amount ?? null, x.ticked])]), [
    ['15:40', '17:10', '整理简历', true, ['做完了', '比计划晚'], [['提肛', null, 10, true]]],
    ['17:30', '18:15', '学乐理', false, [], [['提肛', '17:45', null, false]]],
    ['22:30', null, '读书', false, [], []],
  ], 'one tick on the timeline: the first slot that takes it along is ticked, not the second');
  assert.deepEqual(d.slots[0]!.said.map((w) => w.at), [T + 120_000, T + 121_000], 'each with when it was written, oldest first');
  assert.ok(d.slots[0]!.said.every((w) => store.get(store.get(w.id)!.parentId!)?.kind === 'plan_slot'), 'each the block itself, under a slot block');
});

test('写一句 from the page, and a habit done on the bar opened from a slot: only these shapes reach core; refused with a reason', () => {
  const { store, h, slots } = planned();
  const said = sayOnDay(store, { day: '2026-12-19', slot: slots[0]!.slot, words: '做完了' }, T);
  assert.ok(said.ok && said.parent === null && said.rows.length === 2 && said.rows[0]!.type?.kind === 'plan_slot' && said.rows[1]!.depth === 1);
  const again = sayOnDay(store, { day: '2026-12-19', slot: slots[0]!.slot, words: '再一句' }, T);
  assert.ok(again.ok && again.parent === said.rows[0]!.id && again.rows.length === 1);
  // The bar opened from a slot (at acceptance: a press alone ticked it): 做了 names the slot, and the log is the plan's.
  const plan = { day: '2026-12-19', slot: slots[0]!.slot };
  const done = doneHabit(store, { habit: h.id, plan, words: '在电梯里' }, T);
  assert.ok(done.ok && done.rows[0]!.type?.kind === 'habit_log');
  const log = store.get(done.ok ? done.rows[0]!.id! : '')!;
  assert.deepEqual([log.props.by, log.props.amount, plainText(log.content)], ['plan', 10, '在电梯里'], 'the plan\'s, the slot\'s amount, the words said on the bar');
  const more = doneHabit(store, { habit: h.id, plan, amount: 15 }, T + 1);
  assert.equal(more.ok && store.get(more.rows[0]!.id!)!.props.amount, 15, 'as much as said on the bar');
  assert.deepEqual(doneHabit(store, { habit: h.id, plan: { ...plan, slot: slots[2]!.slot } }, T), { ok: false, reason: 'changed' }, 'a slot that does not take it along');
  assert.deepEqual(doneHabit(store, { habit: h.id, plan: { day: '2026-12-20', slot: slots[0]!.slot } }, T), { ok: false, reason: 'changed' }, 'only today');
  for (const bad of [{ habit: h.id, plan: { day: '2026-12-19' } }, { habit: h.id, plan: { ...plan, extra: 1 } }, { habit: h.id, plan: { day: '19 号', slot: plan.slot } }, { habit: h.id, plan: 'x' }, { habit: h.id, nudge: 'n', plan }]) {
    assert.deepEqual(doneHabit(store, bad, T), { ok: false, reason: 'request' }, JSON.stringify(bad).slice(0, 80));
  }
  for (const bad of [null, [], { day: '2026-12-19', slot: slots[0]!.slot }, { day: '19 号', slot: null, words: 'x' }, { day: '2026-12-19', slot: 'x', words: 'x' },
    { day: '2026-12-19', slot: null, words: 'x'.repeat(100_000) }, { day: '2026-12-19', slot: null, words: 'x', extra: 1 }]) {
    assert.deepEqual(sayOnDay(store, bad, T), { ok: false, reason: 'request' }, JSON.stringify(bad)?.slice(0, 60));
  }
  assert.deepEqual(sayOnDay(store, { day: '2026-12-19', slot: null, words: ' ' }, T), { ok: false, reason: 'words' });
});

test('the timeline\'s words: how far the slot under way has gone, the button; a slot block\'s tag', () => {
  const { store } = planned();
  const d = readDay(store, undefined, T);
  const i = d.slots.findIndex((s) => s.start === '15:40'), last = d.slots.length - 1;
  assert.deepEqual([goneOf(d.slots, i, '15:35'), goneOf(d.slots, i, '16:25'), goneOf(d.slots, i, '18:00'), goneOf(d.slots, last, '23:00')], [0, 0.5, 1, 0], 'how much of a slot has gone by; an open-ended one says no end, so none');
  assert.deepEqual([buttonDay(d, '16:00'), buttonDay(d, '17:20'), buttonDay(d, '23:00'), buttonDay(null, '16:00')], [{ title: '整理简历', left: 70 }, null, null, null], 'open-ended: no minutes to say');
  clock.zone = 'Asia/Shanghai';
  const at = (n: number, madeAt: number) => versionWords({ ...d, plan: { ...d.plan!, n, madeAt } });
  assert.deepEqual([at(1, T), at(3, T), at(1, T - 86_400_000)], ['15:30 排', '15:30 重排', '12月18日 15:30 排'], 'when it was planned, and whether again');
  assert.equal(underWay(d.slots, '17:10'), null, 'a slot ends at its end');
  assert.deepEqual([tagOf(slotType), tagOf(dayType)], ['计划 15:40–17:10', '计划']);
});
