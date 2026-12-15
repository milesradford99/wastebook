// Micro-habits on the page (step 40, ADR 0006), without a window: the page's
// one check of the two kinds, the way between core and the page, the save,
// the guards, the form's reading and what the page writes in front of a
// record. The menu, the form and the look are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Store, text, markHabit, FIXED_KINDS, HABIT_TIMES_MAX, HABIT_SECONDS_MIN, HABIT_SECONDS_MAX, HABIT_AMOUNT_MAX } from '@wastebook/core';
import { kindOf, pageBefore, typeOf } from '../src/page.ts';
import { applySave, parseBatch } from '../src/save.ts';
import { habitInfo } from '../src/habits.ts';
import { extensions } from '../src/renderer/editor.ts';
import { parseType, readRows, rowsToDoc, sameType } from '../src/renderer/doc.ts';
import { clearTypeAtStart, isFixed, keepFixed, keepLogsTop, setType, tagOf, toggleTodo } from '../src/renderer/kinds.ts';
import { indent } from '../src/renderer/outline.ts';
import { afterSave, planSave, savedFrom } from '../src/renderer/save-plan.ts';
import { durationWords, habitEntries, habitMarksOf, habitSpecsOf, Habits, habitWords, withHabitInfo, logWords, NEW_HABIT, readForm, SECONDS_CHOICES, settingsWords, TIMES_CHOICES } from '../src/renderer/habits.ts';
import { HABIT_LIMITS, type BlockType, type HabitType } from '../src/rows.ts';

const schema = getSchema(extensions);
const T = Date.UTC(2026, 11, 14, 3, 2); // 11:02 in Shanghai

function page() {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 3_600_000);
  const h = store.add(text('倒完水，提肛 30 次'), { kind: 'habit', props: { times: 3, amount: 30 }, now: T - 3_600_000 });
  store.add(text('平常一句'), { now: T - 3_600_000 });
  const log = markHabit(store, h.id, { by: 'self', amount: 25, words: '少做了几个', now: T });
  const log2 = markHabit(store, h.id, { by: 'reminder', now: T + 60_000 });
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(pageBefore(store, null, 100).rows)), plugins: [keepFixed, keepLogsTop] });
  return { store, state, h, log, log2 };
}
const caretIn = (st: EditorState, t: string) => {
  const r = readRows(st.doc).find((x) => x.text === t && !x.stub)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2)));
};
const tried = (st: EditorState, f: (tr: Transaction) => void): boolean => {
  const tr = st.tr;
  f(tr);
  return st.applyTransaction(tr).state !== st;
};

test('the page reads a habit and its records as they are stored, and sends them back the same', () => {
  const { store, state, h, log } = page();
  const rows = readRows(state.doc);
  assert.deepEqual(rows.map((r) => r.type ?? null), [
    { kind: 'habit', times: 3, amount: 30 },
    null,
    { kind: 'habit_log', habit: h.id, day: '2026-12-14', by: 'self', amount: 25 },
    { kind: 'habit_log', habit: h.id, day: '2026-12-14', by: 'reminder' },
  ]);
  for (const id of [h.id, log.id]) {
    const b = store.get(id)!;
    assert.deepEqual(kindOf(typeOf(b)), { kind: b.kind, props: b.props }, b.kind);
  }
});

test('the page\'s check takes what core takes, and nothing else', () => {
  const id = '0193b0a2-6f1e-7c3a-9d2b-1a2b3c4d5e6f';
  const good: BlockType[] = [
    { kind: 'habit', times: 1 }, { kind: 'habit', times: 20, seconds: 10, amount: 9999, paused: true }, { kind: 'habit', times: 3, seconds: 3600 },
    { kind: 'habit_log', habit: id, day: '2026-12-14', by: 'self' }, { kind: 'habit_log', habit: id, day: '2026-02-28', by: 'reminder', amount: 1 },
  ];
  for (const t of good) assert.deepEqual(parseType(t), t, JSON.stringify(t));
  const bad = [
    { kind: 'habit' }, { kind: 'habit', times: 0 }, { kind: 'habit', times: 21 }, { kind: 'habit', times: 2.5 }, { kind: 'habit', times: '3' },
    { kind: 'habit', times: 3, seconds: 9 }, { kind: 'habit', times: 3, seconds: 3601 }, { kind: 'habit', times: 3, amount: 0 }, { kind: 'habit', times: 3, amount: 10_000 },
    { kind: 'habit', times: 3, paused: false }, { kind: 'habit', times: 3, after: '倒完水' },
    { kind: 'habit_log', habit: 'x', day: '2026-12-14', by: 'self' }, { kind: 'habit_log', habit: id, day: '2026-02-30', by: 'self' },
    { kind: 'habit_log', habit: id, day: '2026-12-14', by: 'wb' }, { kind: 'habit_log', habit: id, day: '2026-12-14' },
    { kind: 'habit_log', habit: id, day: '2026-12-14', by: 'self', amount: 0 }, { kind: 'habit_log', habit: id, day: '2026-12-14', by: 'self', skipped: true },
  ];
  for (const t of bad) assert.equal(parseType(t), null, JSON.stringify(t));
  assert.equal(sameType({ kind: 'habit', times: 3 }, { kind: 'habit', times: 3, paused: true }), false);
  assert.equal(sameType({ kind: 'habit', times: 3, amount: 30 }, { kind: 'habit', times: 3, amount: 30 }), true);
  assert.equal(isFixed({ kind: 'habit_log', habit: id, day: '2026-12-14', by: 'self' }), true);
  assert.equal(isFixed({ kind: 'habit', times: 3 }), false, 'a habit changes as a to-do does');
});

test('a block made a habit, its settings changed, and back to text: each saved as an edit; a record sent by the page is refused before anything is written', () => {
  const { store, state: s0 } = page();
  let saved = savedFrom(pageBefore(store, null, 100).rows);
  const at = (st: EditorState, t: string) => readRows(st.doc).find((r) => r.text === t)!.pos;
  const save = (st: EditorState) => {
    const plan = planSave(saved, readRows(st.doc));
    const r = applySave(store, parseBatch(plan.batch));
    assert.equal(r.ok, true);
    assert.deepEqual(r.ok && r.failed, []);
    saved = afterSave(saved, plan, r).saved;
  };
  const stored = (t: string) => { const b = pageBefore(store, null, 100).rows.find((r) => r.text === t)!; return store.get(b.id)!; };
  let state = s0.apply(setType(s0.tr, at(s0, '平常一句'), NEW_HABIT));
  save(state);
  assert.deepEqual([stored('平常一句').kind, stored('平常一句').props], ['habit', { times: 3 }]);
  state = state.apply(setType(state.tr, at(state, '平常一句'), { kind: 'habit', times: 4, seconds: 90, paused: true }));
  save(state);
  assert.deepEqual(stored('平常一句').props, { times: 4, seconds: 90, paused: true });
  assert.equal(stored('平常一句').rev, 3, 'each change one edit');
  state = state.apply(setType(state.tr, at(state, '平常一句'), null));
  save(state);
  assert.equal(stored('平常一句').kind, 'text');
  const id = stored('倒完水，提肛 30 次').id;
  assert.throws(() => parseBatch({ ops: [{ kind: 'add', key: 'new:0', text: 'x', place: { parent: null }, type: { kind: 'habit_log', habit: id, day: '2026-12-14', by: 'self' } }] }), /not made on the page/);
});

test('a record stays as it was made and at the top level: no change of kind, no indent; Backspace at its start does nothing; ⌘Enter passes it by', () => {
  const { state, h } = page();
  const rows = readRows(state.doc);
  const log = rows.find((r) => r.text === '少做了几个')!;
  assert.equal(tried(state, (tr) => setType(tr, log.pos, null)), false, 'to text');
  assert.equal(tried(state, (tr) => setType(tr, log.pos, { kind: 'habit_log', habit: h.id, day: '2026-12-13', by: 'self' })), false, 'another day');
  assert.equal(tried(state, (tr) => setType(tr, rows[1]!.pos, { kind: 'habit_log', habit: h.id, day: '2026-12-14', by: 'self' })), false, 'text into a record');
  const at = caretIn(state, '少做了几个');
  let out: EditorState | null = null;
  indent(at, (tr) => { const r = at.applyTransaction(tr); out = r.state === at ? null : r.state; });
  assert.equal(out, null, 'Tab under the block above is refused');
  assert.equal(clearTypeAtStart(at, () => assert.fail('nothing to do')), true, 'Backspace at its start is taken, and does nothing');
  toggleTodo(at, () => assert.fail('a record never becomes a to-do'));
  assert.equal(tried(state, (tr) => tr.insertText('，明天补', log.pos + 2 + log.text.length)), true, 'its words change');
});

test('the page\'s limits are core\'s, and its fixed kinds are core\'s (the page may not import core, so this holds them together)', () => {
  assert.deepEqual(HABIT_LIMITS, { times: [1, HABIT_TIMES_MAX], seconds: [HABIT_SECONDS_MIN, HABIT_SECONDS_MAX], amount: [1, HABIT_AMOUNT_MAX] });
  for (const k of FIXED_KINDS) assert.equal(isFixed({ kind: k } as BlockType), true, `${k} is fixed on the page too`);
});

test('the guard looks where a change is: a record put inside any block is refused, at any depth; other changes pass', () => {
  const { state } = page();
  const rows = readRows(state.doc);
  const logNode = state.doc.nodeAt(rows.find((r) => r.text === '少做了几个')!.pos)!;
  const plain = rows.find((r) => r.text === '平常一句')!;
  const end = (st: EditorState, t: string) => { const r = readRows(st.doc).find((x) => x.text === t)!; return r.pos + st.doc.nodeAt(r.pos)!.nodeSize - 1; };
  assert.equal(tried(state, (tr) => tr.insert(end(state, '平常一句'), logNode)), false, 'pasted under a block');
  // A block two deep, then a record put under it: refused all the same.
  const child = state.schema.nodes.block!.create(null, [state.schema.nodes.line!.create(null, state.schema.text('下面一句'))]);
  const deeper = state.apply(state.tr.insert(end(state, '平常一句'), child));
  assert.equal(tried(deeper, (tr) => tr.insert(end(deeper, '下面一句'), logNode)), false, 'pasted two deep');
  assert.equal(tried(state, (tr) => tr.insert(plain.pos, logNode)), true, 'at the top level the guard lets it be (the save refuses a new one)');
  assert.equal(tried(state, (tr) => tr.insertText('又一句', plain.pos + 2)), true, 'typing passes');
  assert.equal(tried(deeper, (tr) => tr.insertText('改', readRows(deeper.doc).find((x) => x.text === '下面一句')!.pos + 2)), true, 'typing two deep passes');
});

test('the marks follow typing without being drawn again, and are drawn again when a kind changes or a record gets words', () => {
  const { h, state: base } = page();
  const plugin = Habits.config.addProseMirrorPlugins!.call({} as never)[0]!;
  let st = EditorState.create({ schema, doc: base.doc, plugins: [keepFixed, keepLogsTop, plugin] });
  const fresh = (s: EditorState) => habitMarksOf(EditorState.create({ schema, doc: s.doc, plugins: [plugin] }).apply(withHabitInfo(EditorState.create({ schema, doc: s.doc, plugins: [plugin] }).tr, [{ id: h.id, name: '倒完水，提肛 30 次', done: 2 }])));
  st = st.apply(withHabitInfo(st.tr, [{ id: h.id, name: '倒完水，提肛 30 次', done: 2 }]));
  const lineEnd = (s: EditorState, t: string) => { const r = readRows(s.doc).find((x) => x.text.includes(t))!; return r.pos + 2 + s.doc.nodeAt(r.pos)!.firstChild!.content.size; };
  assert.ok(habitMarksOf(st).some(([at, k]) => at === lineEnd(st, '倒完水') && k.includes('今天 2/3')), `after the habit's words: ${JSON.stringify(habitMarksOf(st))} ${lineEnd(st, '倒完水')}`);
  // Typing in many places, one key at a time: shifted marks are the marks drawn from scratch.
  const places = ['倒完水', '平常一句', '少做了几个'];
  for (let i = 0; i < 12; i++) {
    const t = places[i % 3]!;
    const r = readRows(st.doc).find((x) => x.text.includes(t))!;
    const specs = habitSpecsOf(st);
    st = st.apply(st.tr.insertText(String(i % 10), i % 2 ? lineEnd(st, t) : r.pos + 2));
    assert.deepEqual(habitMarksOf(st), fresh(st), `after key ${i}`);
    if (t !== '少做了几个') assert.ok(habitSpecsOf(st).every((x, j) => x === specs[j]), `key ${i}: moved, not drawn again`);
  }
  // Paused: drawn again with 已暂停.
  st = st.apply(setType(st.tr, readRows(st.doc).find((x) => x.type?.kind === 'habit')!.pos, { kind: 'habit', times: 3, amount: 30, paused: true }));
  assert.ok(habitMarksOf(st).some(([, k]) => k.includes('已暂停')));
  assert.deepEqual(habitMarksOf(st), fresh(st));
  // The record with no words gets some: its mark now ends with ` · `.
  const empty = readRows(st.doc).find((x) => x.type?.kind === 'habit_log' && x.text === '')!;
  st = st.apply(st.tr.insertText('补', empty.pos + 2));
  assert.deepEqual(habitMarksOf(st), fresh(st));
  assert.equal(habitMarksOf(st).filter(([, k]) => k === 'hlog-倒完水，提肛 30 次 · ').length, 1, 'the record that got words');
});

test('the form reads what a habit takes; an empty optional field is none; the rest are marked', () => {
  const f = (times: string, seconds = '', amount = '', paused = false) => readForm({ times, seconds, amount, paused });
  assert.deepEqual(f('3'), { type: { kind: 'habit', times: 3 }, bad: [] });
  assert.deepEqual(f(' 4 ', '90', '30', true), { type: { kind: 'habit', times: 4, seconds: 90, amount: 30, paused: true }, bad: [] });
  assert.deepEqual(f(''), { type: null, bad: ['times'] });
  assert.deepEqual(f('21', '5', '0'), { type: null, bad: ['times', 'seconds', 'amount'] });
  assert.deepEqual(f('3', '1.5'), { type: null, bad: ['seconds'] });
  assert.deepEqual(f('3', '', '三十'), { type: null, bad: ['amount'] });
  for (const t of [f('1', '10', '1').type, f('20', '3600', '9999', true).type]) assert.deepEqual(parseType(t), t, 'every habit the form makes passes the page\'s check');
});

test('the menu offers 设成微习惯… where a block can be one, 微习惯… on a habit, nothing on a record', () => {
  const words = (kind?: string) => habitEntries('x', kind, 0, 0).map((e) => e.words);
  assert.deepEqual(words(undefined), ['设成微习惯…']);
  assert.deepEqual(words('todo'), ['设成微习惯…']);
  assert.deepEqual(words('heading'), ['设成微习惯…']);
  assert.deepEqual(words('habit'), ['微习惯…']);
  for (const k of ['image', 'item', 'response', 'habit_log']) assert.deepEqual(words(k), [], k);
});

test('what the page writes: after a habit, today\'s count and its settings in words; in front of a record, its habit and how many', () => {
  const h = (x: Partial<HabitType> = {}): HabitType => ({ kind: 'habit', times: 4, ...x });
  assert.deepEqual(habitWords(h({ seconds: 20 }), 2), { dots: { done: 2, of: 4 }, words: '今天 2/4 · 每天 4 次 · 每次 20 秒' });
  assert.deepEqual(habitWords(h({ times: 2, amount: 30 }), 0), { dots: { done: 0, of: 2 }, words: '今天 0/2 · 每天 2 次 · 每次做 30' });
  assert.deepEqual(habitWords(h(), 6), { dots: { done: 4, of: 4 }, words: '今天 6/4 · 每天 4 次' }, 'more than asked: every dot filled, the words say how many');
  assert.deepEqual(habitWords(h({ times: 12 }), 3).dots, null, 'more than 8 a day: only the numbers');
  assert.deepEqual(habitWords(h({ times: 2, amount: 30, paused: true }), 1), { dots: null, words: '已暂停 · 每天 2 次 · 每次做 30' }, 'paused: no count for today');
  assert.equal(settingsWords(h({ seconds: 90, amount: 30 })), '每天 4 次 · 每次 1 分 30 秒 · 每次做 30');
  assert.deepEqual([10, 59, 60, 120, 125, 3600].map(durationWords), ['10 秒', '59 秒', '1 分钟', '2 分钟', '2 分 5 秒', '60 分钟']);
  assert.deepEqual([tagOf(h()), tagOf(h({ paused: true })), tagOf({ kind: 'habit_log', habit: 'x', day: '2026-12-14', by: 'self' })], ['习惯', '习惯', null], 'a habit has the 习惯 tag, paused or not; a record none');
  assert.equal(logWords('提肛 30 次', 30, true), '提肛 30 次 · 做了 30 · ');
  assert.equal(logWords('远眺 20 秒', undefined, false), '远眺 20 秒');
  assert.equal(logWords(undefined, undefined, true), '', 'before the names are read: only its own words');
  for (const n of TIMES_CHOICES) assert.deepEqual(readForm({ times: String(n), seconds: '', amount: '', paused: false }).bad, [], `${n} a day is one a habit takes`);
  for (const n of SECONDS_CHOICES) assert.deepEqual(readForm({ times: '3', seconds: n === undefined ? '' : String(n), amount: '', paused: false }).bad, [], `${n} seconds is one a habit takes`);
});

test('main gives each habit\'s name and today\'s count, in the notes\' zone; a deleted habit keeps its name for its records', () => {
  const { store, h } = page();
  const other = store.add(text('远眺\n20 秒'), { kind: 'habit', props: { times: 4 }, now: T });
  markHabit(store, other.id, { by: 'self', now: T - 4 * 3_600_000 }); // 07:02 in Shanghai: today too
  markHabit(store, other.id, { by: 'self', now: T - 12 * 3_600_000 }); // yesterday there
  assert.deepEqual(habitInfo(store, [h.id, other.id, h.id], T + 120_000), [
    { id: h.id, name: '倒完水，提肛 30 次', done: 2 },
    { id: other.id, name: '远眺 20 秒', done: 1 },
  ]);
  store.delete(h.id, store.get(h.id)!.rev, T + 180_000);
  assert.deepEqual(habitInfo(store, [h.id], T + 240_000).map((x) => x.name), ['倒完水，提肛 30 次']);
  assert.deepEqual(habitInfo(store, [h.id], T + 24 * 3_600_000).map((x) => x.done), [0], 'tomorrow starts at 0');
  assert.deepEqual(habitInfo(store, [h.id], T + 14 * 3_600_000).map((x) => x.done), [0], '01:02 the next day in Shanghai (still the 14th in UTC): a new day there');
});
