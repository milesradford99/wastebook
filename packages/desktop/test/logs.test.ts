// The logs put away (step 53): a habit done with nothing written about it is
// a number by its day's header, its line still in its place with no height.
// Here, without a window: which ones go, and that no change made around them
// loses one, lands in one, or puts a new line on the wrong side of them. The
// keys themselves are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema, type Editor } from '@tiptap/core';
import { joinTextblockBackward, joinForward } from '@tiptap/pm/commands';
import { EditorState, TextSelection, type Command, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { Store, text, markHabit } from '@wastebook/core';
import { pageBefore } from '../src/page.ts';
import { applySave } from '../src/save.ts';
import { clock } from '../src/renderer/clock.ts';
import { blockAtEnd } from '../src/renderer/blank.ts';
import { awayIn, Days } from '../src/renderer/day-heads.ts';
import { extensions } from '../src/renderer/editor.ts';
import { readRows, rowsToDoc } from '../src/renderer/doc.ts';
import { keepFixed, keepLogsTop } from '../src/renderer/kinds.ts';
import { across, LogsAway, type Reach } from '../src/renderer/logs.ts';
import { indent, moveDown, moveUp } from '../src/renderer/outline.ts';
import { afterSave, planSave, savedFrom } from '../src/renderer/save-plan.ts';

clock.zone = 'Asia/Shanghai';
const schema = getSchema(extensions);
const T = Date.UTC(2026, 11, 14, 3, 0); // 11:00 on the 14th in Shanghai
const DAY = 86_400_000, MIN = 60_000;
const plugins = [Days, LogsAway].flatMap((e) => e.config.addProseMirrorPlugins!.call({} as never));

/** Yesterday: 昨天一, ✓, 昨天二, ✓, ✓. Today: 今天一, ✓, ✓ with words, ✓, 今天二. Each ✓ named by its order: L1 … L5, W for the one with words. */
function page(tail = true) {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 9 * DAY);
  const h = store.add(text('喝水'), { kind: 'habit', props: { times: 3 }, now: T - 3 * DAY });
  const names = new Map<string, string>();
  let n = 0;
  const log = (now: number) => { names.set(markHabit(store, h.id, { by: 'self', now }).id, `L${++n}`); };
  const say = (t: string, now: number) => { store.add(text(t), { now }); };
  say('昨天一', T - DAY); log(T - DAY + MIN); say('昨天二', T - DAY + 2 * MIN); log(T - DAY + 3 * MIN); log(T - DAY + 4 * MIN);
  say('今天一', T); log(T + MIN); markHabit(store, h.id, { by: 'self', words: '水凉了', now: T + 2 * MIN });
  if (tail) { say('今天二', T + 3 * MIN); }
  log(T + 4 * MIN);
  const chunk = pageBefore(store, null, 100);
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(rowsToDoc(chunk.rows)), plugins: [keepFixed, keepLogsTop, ...plugins, history()] });
  return { store, state, names, chunk };
}
type Names = Map<string, string>;
/** The page as it is, top to bottom: words, with > a level; [L1] a log put away. */
const all = (st: EditorState, names: Names): string => {
  const away = new Set(awayIn(st));
  return readRows(st.doc).map((r) => (away.has(r.pos) ? `[${names.get(r.blockId!)}]` : '>'.repeat(r.depth) + (r.text || names.get(r.blockId ?? '') || '_'))).join(' ');
};
const seen = (st: EditorState, names: Names): string => all(st, names).replace(/ ?\[L\d\]/g, '');
const at = (st: EditorState, t: string, where: 'start' | 'end' = 'end'): EditorState => {
  const r = readRows(st.doc).find((x) => x.text === t)!;
  return st.apply(st.tr.setSelection(TextSelection.create(st.doc, r.pos + 2 + (where === 'end' ? r.text.length : 0))));
};
const where = (st: EditorState): string => `${st.selection.$head.parent.textContent}|${st.selection.$head.parentOffset}`;
/** A key that has to reach past the logs, as the editor runs it. */
const press = (st: EditorState, reach: Reach, cmd: Command): EditorState => {
  let s = st;
  const view = { composing: false, dispatch: (tr: Transaction) => { s = s.apply(tr); } };
  if (!across({ state: st, view } as unknown as Editor, reach, cmd)) cmd(s, view.dispatch);
  return s;
};
const START = '喝水 昨天一 [L1] 昨天二 [L2] [L3] 今天一 [L4] 水凉了 今天二 [L5]';

test('put away: a log with no words, under its own day; one with words is a line; shown by its day\'s ✓, and put away again', () => {
  const { state, names } = page();
  assert.equal(all(state, names), START);
  const heads = (st: EditorState) => plugins[0]!.props.decorations!.call(plugins[0]!, st) as import('@tiptap/pm/view').DecorationSet;
  const keys = (st: EditorState) => heads(st).find().map((d) => (d.spec as { key?: string }).key).filter(Boolean);
  assert.deepEqual(keys(state).map((k) => k!.replace(/ (今天|昨天)? ?/, ' ')), ['2026-12-11 0', '2026-12-13 3', '2026-12-14 2'], 'each day counts its own');
  const key = plugins[0]!.spec.key!;
  const open = state.apply(state.tr.setMeta(key, { toggle: '2026-12-13' }));
  assert.equal(all(open, names), '喝水 昨天一 L1 昨天二 L2 L3 今天一 [L4] 水凉了 今天二 [L5]', 'only that day\'s, in their places');
  assert.ok(keys(open).some((k) => /^2026-12-13 .*3 open$/.test(k!)), 'still counted, so it can be pressed again');
  assert.equal(all(open.apply(open.tr.setMeta(key, { toggle: '2026-12-13' })), names), START);
  assert.ok(open.doc.eq(state.doc), 'nothing on the page changed');
});

test('Backspace at a line\'s start and Delete at a line\'s end join the lines you see, and every log is kept', () => {
  const { state, names } = page();
  assert.equal(all(press(at(state, '昨天二', 'start'), 'join-up', joinTextblockBackward), names), '喝水 昨天一昨天二 [L1] [L2] [L3] 今天一 [L4] 水凉了 今天二 [L5]');
  assert.equal(all(press(at(state, '今天一', 'start'), 'join-up', joinTextblockBackward), names).replace(/ ?\[L\d\]/g, ''), '喝水 昨天一 昨天二今天一 水凉了 今天二');
  const down = press(at(state, '昨天一'), 'join-down', joinForward);
  const plain = press(at(state, '水凉了'), 'join-down', joinForward); // no log put away between these two
  assert.match(all(plain, names), /水凉了 >今天二/, 'what Delete there does to two lines (the next one goes under this one first)');
  assert.equal(all(down, names), '喝水 昨天一 >昨天二 [L1] [L2] [L3] 今天一 [L4] 水凉了 今天二 [L5]', 'the same over a log');
  assert.equal(where(down), '昨天一|3', 'the caret stays where it was');
  assert.equal(all(press(at(state, '今天二'), 'join-down', joinForward), names), START, 'Delete at the end of the last line: nothing below to join');
  let u = press(at(state, '昨天二', 'start'), 'join-up', joinTextblockBackward);
  undo(u, (tr) => { u = u.apply(tr); });
  assert.equal(all(u, names), START, 'one undo, everything where it was');
  // A line just started under them, and taken away again: back to the line it was started from.
  const a = at(state, '昨天二'), after = a.selection.$from.after(1);
  const fresh = a.apply((() => { const tr = a.tr.insert(after, schema.nodes.block!.create(null, schema.nodes.line!.create())); return tr.setSelection(TextSelection.create(tr.doc, after + 2)); })());
  const back = press(fresh, 'join-up', joinTextblockBackward);
  assert.deepEqual([all(back, names), where(back)], [START, '昨天二|3']);
});

test('Tab and ⌥⇧↑↓ go by the line you see', () => {
  const { state, names } = page();
  assert.equal(seen(press(at(state, '昨天二'), 'up', indent), names), '喝水 昨天一 >昨天二 今天一 水凉了 今天二', 'under the line above, not under a log');
  assert.equal(seen(press(at(state, '昨天二'), 'up', moveUp), names), '喝水 昨天二 昨天一 今天一 水凉了 今天二');
  assert.equal(seen(press(at(state, '昨天一'), 'down', moveDown), names), '喝水 昨天二 昨天一 今天一 水凉了 今天二');
  assert.equal(all(press(at(state, '今天二'), 'down', moveDown), names), START, 'the last line: nowhere to go');
  assert.equal(all(press(at(state, '水凉了'), 'up', indent), names), START, 'a log takes no Tab: nothing moves, the logs above it least of all');
  for (const s of [press(at(state, '昨天二'), 'up', indent), press(at(state, '昨天一'), 'down', moveDown)]) assert.equal(readRows(s.doc).filter((r) => r.type?.kind === 'habit_log').length, 6);
});

test('a new line goes under the logs, so one written today is never above yesterday\'s', () => {
  const { state, names } = page();
  const block = (t: string) => schema.nodes.block!.create(null, schema.nodes.line!.create(null, t ? schema.text(t) : null));
  const a = at(state, '昨天二');
  const after = a.selection.$from.after(1);
  const one = a.apply((() => { const tr = a.tr.insert(after, block('')); return tr.setSelection(TextSelection.create(tr.doc, after + 2)); })());
  assert.equal(all(one, names), '喝水 昨天一 [L1] 昨天二 [L2] [L3] _ 今天一 [L4] 水凉了 今天二 [L5]');
  assert.equal(where(one), '|0', 'the caret in it');
  assert.equal(one.selection.$head.node(1).attrs.blockId, null);
  const two = a.apply(a.tr.insert(after, [block('贴一'), block('贴二')]));
  assert.equal(all(two, names), '喝水 昨天一 [L1] 昨天二 [L2] [L3] 贴一 贴二 今天一 [L4] 水凉了 今天二 [L5]', 'several at once, in their order');
});

test('the caret never stops in one: it goes on the way it was going, and back at the page\'s end', () => {
  const { state, names } = page();
  const log = (st: EditorState, n: string) => readRows(st.doc).find((r) => names.get(r.blockId!) === n)!.pos + 2;
  const go = (from: EditorState, n: string) => where(from.apply(from.tr.setSelection(TextSelection.create(from.doc, log(from, n)))));
  assert.equal(go(at(state, '昨天二'), 'L2'), '今天一|0', 'down, past both');
  assert.equal(go(at(state, '今天一', 'start'), 'L3'), '昨天二|3', 'up, past both');
  assert.equal(go(at(state, '今天二'), 'L5'), '今天二|3', 'nothing under the last one');
  const s = at(state, '昨天一');
  const range = s.apply(s.tr.setSelection(TextSelection.create(s.doc, s.selection.head, log(s, 'L1'))));
  assert.deepEqual([range.selection.$anchor.parent.textContent, where(range)], ['昨天一', '昨天二|0'], 'a selection\'s end too');
  // Its last word deleted: it stays while the caret is in it, and goes once the caret has left.
  const w = at(state, '水凉了');
  const bare = w.apply(w.tr.delete(w.selection.from - 3, w.selection.from));
  assert.equal(where(bare), '|0');
  assert.equal(awayIn(bare).length, 5, 'not put away under the caret');
  assert.equal(awayIn(at(bare, '今天二')).length, 6);
});

test('a deletion over them leaves them; a copy leaves them out', () => {
  const { state, names } = page();
  const from = at(state, '昨天一').selection.from, to = at(state, '今天一').selection.from;
  const sel = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from - 1, to - 1)));
  const gone = sel.apply(sel.tr.deleteSelection());
  assert.equal(all(gone, names), '喝水 昨天一 [L1] [L2] [L3] [L4] 水凉了 今天二 [L5]', 'the words between go, the three logs stay');
  let u = gone;
  undo(u, (tr) => { u = u.apply(tr); });
  assert.equal(all(u, names), START, 'one undo');
  const copy = plugins.at(-1)!.props.transformCopied! as (s: import('@tiptap/pm/model').Slice, v: unknown, plain: boolean) => import('@tiptap/pm/model').Slice;
  const slice = copy.call(plugins.at(-1)!, sel.selection.content(), { state: sel }, false);
  assert.deepEqual(Array.from({ length: slice.content.childCount }, (_, i) => slice.content.child(i).textContent), ['一', '昨天二', '今天']);
});

test('what is saved after all that is what the page shows, and a log keeps its id, its day and its time', () => {
  const { store, state, names, chunk } = page();
  const saved = savedFrom(chunk.rows);
  let st = press(at(state, '昨天二', 'start'), 'join-up', joinTextblockBackward);
  st = press(at(st, '今天二'), 'up', moveUp);
  const plan = planSave(saved, readRows(st.doc));
  const r = applySave(store, plan.batch);
  assert.deepEqual(planSave(afterSave(saved, plan, r).saved, readRows(st.doc)).batch.ops, [], 'nothing left to save');
  const again = pageBefore(store, null, 100).rows;
  assert.deepEqual(again.map((x) => names.get(x.id) ?? x.text), readRows(st.doc).map((x) => names.get(x.blockId!) ?? x.text));
  for (const id of names.keys()) assert.equal(store.get(id)!.deletedAt, null);
});

test('a click under the last line goes back to the empty one there, logs under it or not', () => {
  const { state } = page();
  const one = state.apply(blockAtEnd(state, T));
  assert.equal(one.doc.childCount, state.doc.childCount + 1);
  assert.equal(one.apply(blockAtEnd(one, T)).doc.childCount, one.doc.childCount);
});
