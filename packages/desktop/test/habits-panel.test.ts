// Micro-habits on the panel (step 40b), without a window: what main gives
// the panel, the one write the panel makes (a habit's settings, from its
// form) and what it refuses, and the panel's words. The section, its fold
// and the form under a row are driven in window.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, markHabit, plainText } from '@wastebook/core';
import { readPanel } from '../src/panel.ts';
import { setHabit } from '../src/habits.ts';
import { buttonWords } from '../src/renderer/panel.ts';
import { habitTotals, panelSide, sectionCount } from '../src/renderer/habit-words.ts';
import type { HabitType, Panel } from '../src/rows.ts';

const T = Date.UTC(2026, 11, 14, 3, 2); // 11:02 in Shanghai
const DAY = 86_400_000;

function notes() {
  const store = new Store(':memory:');
  store.setTimeZone('Asia/Shanghai', T - 3 * DAY);
  const at = (k: number) => T - 3 * DAY + k * 60_000; // in the order written
  const a = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 2, seconds: 20 }, now: at(1) });
  const paused = store.add(text('倒完水，提肛'), { kind: 'habit', props: { times: 1, amount: 30, paused: true }, now: at(2) });
  const c = store.add(text('站起来\n走一圈'), { kind: 'habit', props: { times: 4 }, now: at(3) });
  const gone = store.add(text('删掉的'), { kind: 'habit', props: { times: 3 }, now: at(4) });
  store.delete(gone.id, gone.rev, at(5));
  const parent = store.add(text('一块'), { now: at(6) });
  const inside = store.add(text('删掉的块里的'), { kind: 'habit', props: { times: 3 }, parent: parent.id, now: at(7) });
  store.delete(parent.id, parent.rev, at(8));
  const plain = store.add(text('平常一句'), { now: at(9) });
  for (const k of [0, 1, 2]) markHabit(store, a.id, { by: 'self', now: T + k * 60_000 }); // three, of two asked
  markHabit(store, c.id, { by: 'reminder', now: T });
  markHabit(store, c.id, { by: 'self', now: T - DAY }); // yesterday: not today's
  return { store, a, paused, c, gone, inside, plain };
}

test('the panel gets every habit in sight, as written, the paused ones last, each with its name on one line, its settings and today\'s count', () => {
  const { store, a, paused, c } = notes();
  const p = readPanel(store, T + 3_600_000);
  assert.deepEqual(p.habits, [
    { id: a.id, name: '远眺 20 秒', type: { kind: 'habit', times: 2, seconds: 20 }, done: 3 },
    { id: c.id, name: '站起来 走一圈', type: { kind: 'habit', times: 4 }, done: 1 },
    { id: paused.id, name: '倒完水，提肛', type: { kind: 'habit', times: 1, amount: 30, paused: true }, done: 0 },
  ], 'a deleted habit, and one in a deleted block, are not there');
  assert.deepEqual(readPanel(store, T + DAY).habits.map((h) => h.done), [0, 0, 0], 'a new day: none yet');
});

test('a habit\'s settings change from the panel: written as the user\'s edit, the block\'s row given back; null makes it text', () => {
  const { store, a, paused, c } = notes();
  const r = setHabit(store, { id: a.id, type: { kind: 'habit', times: 4, amount: 10, paused: true } }, T);
  assert.ok(r.ok);
  assert.deepEqual(r.row.type, { kind: 'habit', times: 4, amount: 10, paused: true });
  assert.equal(r.row.rev, a.rev + 1);
  assert.deepEqual(store.get(a.id)!.props, { times: 4, amount: 10, paused: true }, 'seconds taken away: not kept');
  assert.deepEqual(readPanel(store, T).habits.map((h) => h.id), [c.id, a.id, paused.id], 'paused now: with the paused ones, last, as written among them');
  const off = setHabit(store, { id: a.id, type: null }, T);
  assert.ok(off.ok);
  assert.equal(off.row.type ?? null, null);
  assert.equal(store.get(a.id)!.kind, 'text');
  assert.ok(!readPanel(store, T).habits.some((h) => h.id === a.id), 'text again: off the panel');
  assert.equal(plainText(store.get(a.id)!.content), '远眺 20 秒', 'its words stay');
});

test('the panel\'s write takes only a habit in sight, and only settings a habit takes; refused, nothing is written', () => {
  const { store, a, gone, inside, plain } = notes();
  const log = markHabit(store, a.id, { by: 'self', now: T });
  const rev = store.get(a.id)!.rev;
  const bad: [unknown, string][] = [
    [null, 'nothing'],
    [{ id: a.id }, 'no type'],
    [{ id: a.id, type: { kind: 'habit', times: 3 }, more: 1 }, 'another key'],
    [{ id: a.id, type: { kind: 'habit', times: '3' } }, 'times as words'],
    [{ id: a.id, type: { kind: 'habit', times: 3, paused: false } }, 'paused is true or left out'],
    [{ id: a.id, type: { kind: 'habit', times: 3, colour: 'red' } }, 'a setting a habit has not'],
    [{ id: a.id, type: { kind: 'todo', done: false } }, 'another kind'],
    [{ id: a.id, type: { kind: 'habit', times: 0 } }, 'core\'s limits: no times'],
    [{ id: a.id, type: { kind: 'habit', times: 21 } }, 'core\'s limits: too many'],
    [{ id: a.id, type: { kind: 'habit', times: 3, seconds: 5 } }, 'core\'s limits: too short'],
    [{ id: a.id, type: { kind: 'habit', times: 2.5 } }, 'core\'s limits: whole'],
  ];
  for (const [req, why] of bad) assert.deepEqual(setHabit(store, req, T), { ok: false, reason: 'request' }, why);
  const t: HabitType = { kind: 'habit', times: 3 };
  for (const [id, why] of [[plain.id, 'not a habit'], [gone.id, 'deleted'], [inside.id, 'in a deleted block'], [log.id, 'a record'], ['0190a0a0-0000-7000-8000-000000000000', 'no such block']] as const) {
    assert.deepEqual(setHabit(store, { id, type: t }, T), { ok: false, reason: 'changed' }, why);
  }
  assert.equal(store.get(a.id)!.rev, rev, 'nothing written');
  assert.equal(store.get(plain.id)!.kind, 'text', 'a block that is not a habit is never made one from the panel');
});

test('the panel\'s words: the section\'s line counts the habits not paused, each at most its times; a row\'s end is its dots and count, or 已暂停', () => {
  const h = (times: number, done: number, paused = false) => ({ type: { kind: 'habit' as const, times, ...(paused ? { paused: true as const } : {}) }, done });
  assert.deepEqual(habitTotals([h(2, 3), h(4, 1), h(1, 1, true)]), { done: 3, of: 6 }, 'three of two counts two; paused not counted');
  assert.equal(sectionCount([h(2, 3), h(4, 1), h(1, 1, true)]), '3/6');
  assert.equal(sectionCount([h(1, 0, true)]), '', 'every habit paused: nothing to count');
  assert.deepEqual(panelSide({ kind: 'habit', times: 4 }, 1), { ring: 0.25, words: '1/4' });
  assert.deepEqual(panelSide({ kind: 'habit', times: 2 }, 3), { ring: 1, words: '3/2' }, 'done more than asked: a full ring, the real count');
  assert.deepEqual(panelSide({ kind: 'habit', times: 12 }, 3), { ring: 0.25, words: '3/12' });
  assert.deepEqual(panelSide({ kind: 'habit', times: 1 }, 1), { ring: 1, words: '' }, 'once a day: the ring says it');
  assert.deepEqual(panelSide({ kind: 'habit', times: 4, paused: true }, 1), { ring: null, words: '已暂停' });
});

test('the panel\'s button: habits are counted only when there is nothing else, so the panel can still be opened', () => {
  const empty: Panel = { version: 0, review: null, open: [], later: [], closed: [], todos: [], habits: [] };
  const habit = { id: 'h', name: '远眺', type: { kind: 'habit' as const, times: 2 }, done: 0 };
  const todo = { id: 'b', text: 'x', createdAt: 0 };
  assert.deepEqual(buttonWords({ ...empty, habits: [habit, habit] }), ['习惯 2']);
  assert.deepEqual(buttonWords({ ...empty, todos: [todo], habits: [habit] }), ['待办 1']);
  assert.deepEqual(buttonWords(empty), []);
});
