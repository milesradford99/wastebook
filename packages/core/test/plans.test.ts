// A day's plan (step 44, ADR 0007): what is stored, before anything writes it.
// The AI's side is two tables, `plans` (one row per version of a day's plan)
// and `plan_slots` (every slot of that version), append-only like the panel.
// The user's side is one kind of block, `plan_slot`: pressed out of the
// timeline (step 48), at the top level, its words and props fixed; what the
// user writes under it is ordinary blocks. A habit done on the timeline is a
// habit log `by: 'plan'`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, KindError, uuidv7, checkKind, text, plainText, toAccount, markHabit, habitRates, FIXED_KINDS } from '../src/index.ts';
import { WITHOUT_STEP_44 } from './older.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
// 2026-12-19 15:30 in Shanghai (UTC+8).
const T = Date.UTC(2026, 11, 19, 7, 30);
const H = 3_600_000;
const store = () => {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai', T - H);
  return s;
};
const PLAN = uuidv7(T);
const SLOT = uuidv7(T + 1);
const slotProps = { day: '2026-12-19', slot: SLOT, plan: PLAN, time: '15:40–17:10' };
const dayProps = { day: '2026-12-19', plan: PLAN };

test('a slot block names its day, its slot, the version it was written against, and the slot\'s time; a day block the day and the version', () => {
  assert.deepEqual(checkKind('plan_slot', { time: '15:40–17:10', plan: PLAN, slot: SLOT, day: '2026-12-19' }), { kind: 'plan_slot', props: slotProps }, 'one stored form');
  assert.deepEqual(checkKind('plan_slot', dayProps), { kind: 'plan_slot', props: dayProps });
  assert.deepEqual(checkKind('plan_slot', { ...slotProps, time: '23:30–' }).props.time, '23:30–', 'an end left open: "later"');
  assert.deepEqual(checkKind('plan_slot', { ...slotProps, time: '23:30–00:30' }).props.time, '23:30–00:30', 'past midnight');
  for (const props of [
    {}, { day: '2026-12-19' }, { plan: PLAN }, { ...dayProps, day: '2026-12-32' }, { ...dayProps, plan: 'p1' },
    { ...dayProps, time: '15:40–17:10' }, { ...dayProps, slot: SLOT }, { ...slotProps, slot: 's1' },
    { ...slotProps, time: '15:40-17:10' }, { ...slotProps, time: '24:00–' }, { ...slotProps, time: '9:40–10:00' }, { ...slotProps, time: '15:40–17:60' },
    { ...slotProps, time: '–17:10' }, { ...slotProps, title: '整理简历' }, { ...slotProps, done: true },
  ]) assert.throws(() => checkKind('plan_slot', props), KindError, JSON.stringify(props));
  assert.ok(FIXED_KINDS.includes('plan_slot'));
});

test('a slot block sits at the top level; its words, kind and props stay as made; it can be deleted whole, moved along the top, and written under', () => {
  const s = store();
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  assert.deepEqual([b.kind, b.props, b.parentId], ['plan_slot', slotProps, null]);
  const said = s.add(text('没做，被 PR 挤掉了'), { parent: b.id, now: T + 1 });
  assert.equal(s.edit(said.id, said.rev, text('没做，被 PR 挤掉了。以后简历放上午'), T + 2).rev, 2, 'what is under it is ordinary words');
  assert.throws(() => s.edit(b.id, b.rev, text('整理简历和作品集'), T), KindError, 'its words are a copy of the slot\'s title');
  assert.throws(() => s.update(b.id, b.rev, { kind: 'text' }, T), KindError);
  assert.throws(() => s.update(b.id, b.rev, { kind: 'plan_slot', props: { ...slotProps, time: '16:00–17:10' } }, T), KindError);
  const other = s.add(text('普通的一句'), { now: T });
  assert.throws(() => s.update(other.id, other.rev, { kind: 'plan_slot', props: slotProps }, T), KindError, 'no block becomes one');
  assert.throws(() => s.add(text('整理简历'), { parent: other.id, kind: 'plan_slot', props: slotProps, now: T }), KindError, 'made at the top level');
  assert.throws(() => s.move(b.id, b.rev, { parent: other.id }, T), KindError, 'and stays there');
  const moved = s.move(b.id, b.rev, { before: other.id }, T);
  assert.equal(moved.parentId, null, 'along the top it moves');
  assert.equal(s.delete(moved.id, moved.rev, T).deletedAt, T);
});

test('the database keeps the slot block\'s rules too, whoever writes', () => {
  const s = store();
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  const day = s.add(text('12 月 19 日这一天'), { kind: 'plan_slot', props: dayProps, now: T });
  // Around Store: only the triggers stand. Each is tried in a savepoint (ops must come first, so write an op row too).
  const raw = (sql: string, ...args: (string | number | null)[]) => {
    s.db.exec('SAVEPOINT t');
    try {
      const lseq = Number((s.db.prepare(`INSERT INTO ops (id, space_id, entity, entity_id, kind, base_rev, patch, at)
        VALUES (?, ?, 'block', ?, 'update', 1, '{}', ?)`).run(uuidv7(T), s.spaceId, b.id, T)).lastInsertRowid);
      s.db.prepare(sql.replace('$LSEQ', String(lseq))).run(...args);
    } finally { s.db.exec('ROLLBACK TO t; RELEASE t'); }
  };
  assert.throws(() => raw(`UPDATE blocks SET content = ?, plain_text = '改了', rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, JSON.stringify(text('改了')), b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET props = ?, rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, JSON.stringify({ ...slotProps, time: '16:00–17:10' }), b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET parent_id = ?, rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, day.id, b.id), /plan slot/);
  assert.throws(() => raw(`UPDATE blocks SET kind = 'text', props = '{}', rev = rev + 1, last_op_lseq = $LSEQ WHERE id = ?`, b.id), /plan slot/);
  const insert = (props: object, parent: string | null = null) => {
    const id = uuidv7(T);
    s.db.exec('SAVEPOINT t');
    try {
      const lseq = Number((s.db.prepare(`INSERT INTO ops (id, space_id, entity, entity_id, kind, base_rev, patch, at)
        VALUES (?, ?, 'block', ?, 'create', NULL, '{}', ?)`).run(uuidv7(T), s.spaceId, id, T)).lastInsertRowid);
      s.db.prepare(`INSERT INTO blocks (id, space_id, parent_id, content, plain_text, order_key, created_at, kind, props, last_op_lseq)
        VALUES (?, ?, ?, ?, '', 'zz', ?, 'plan_slot', ?, ?)`).run(id, s.spaceId, parent, JSON.stringify(text('')), T, JSON.stringify(props), lseq);
    } finally { s.db.exec('ROLLBACK TO t; RELEASE t'); }
  };
  assert.doesNotThrow(() => insert(slotProps), 'the shape the store writes goes in');
  assert.doesNotThrow(() => insert(dayProps));
  for (const [props, parent] of [
    [slotProps, day.id], [{ day: '2026-12-19' }, null], [{ ...dayProps, day: '12-19' }, null], [{ ...dayProps, slot: SLOT }, null],
    [{ ...dayProps, time: '15:40–17:10' }, null], [{ ...slotProps, time: '15:40 to 17:10' }, null], [{ ...slotProps, extra: 1 }, null],
    [{ ...slotProps, plan: 7 }, null],
  ] as [object, string | null][]) assert.throws(() => insert(props, parent), /plan slot/, JSON.stringify(props));
});

test('a review accounts for what the user wrote under a slot block, never for the block itself', () => {
  const s = store();
  const from = Number((s.db.prepare('SELECT max(lseq) AS l FROM ops').get() as { l: number }).l);
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T });
  const said = s.add(text('做完了，比计划晚半小时'), { parent: b.id, now: T + 1 });
  const to = Number((s.db.prepare('SELECT max(lseq) AS l FROM ops').get() as { l: number }).l);
  assert.deepEqual(toAccount(s, from, to), [said.id], 'its words often say how an item went');
});

test('a habit done on the timeline is a log by plan; only the user\'s own hand counts as self', () => {
  const s = store();
  const h = s.add(text('提肛 30 次'), { kind: 'habit', props: { times: 3 }, now: T - H });
  const log = markHabit(s, h.id, { by: 'plan', amount: 10, now: T });
  assert.deepEqual(log.props, { habit: h.id, day: '2026-12-19', by: 'plan', amount: 10 });
  markHabit(s, h.id, { by: 'self', now: T + 1 });
  const { all } = habitRates(s, T - H, T + H);
  assert.deepEqual([all.done, all.bySelf], [2, 1]);
  assert.throws(() => checkKind('habit_log', { habit: h.id, day: '2026-12-19', by: 'timeline' }), KindError);
});

test('a version of a day\'s plan comes right after that day\'s newest, is never changed, and takes exactly the slots it says, into itself only', () => {
  const s = store();
  const plan = (day: string, n: number, slots: number, from = '15:30') => {
    const id = uuidv7(T);
    s.db.prepare(`INSERT INTO plans (id, space_id, day, n, based_on, seen, from_time, agent, note, slots, made_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, 'claude-code', '今天不排健身：昨天练过', ?, ?)`).run(id, s.spaceId, day, n, n === 1 ? null : n - 1, from, slots, T);
    return id;
  };
  const slot = (p: string, code: string, row: Partial<Record<string, string | number | null>> = {}) => {
    const r = { start_time: '15:40', end_time: '17:10', title: '整理简历', item: null, main: 0, why: '面板上要周五前交', habits: '[]', ...row };
    s.db.prepare(`INSERT INTO plan_slots (plan, slot, start_time, end_time, title, item, main, why, habits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(p, code, r.start_time, r.end_time, r.title, r.item, r.main, r.why, r.habits);
  };
  const p1 = plan('2026-12-19', 1, 2);
  slot(p1, SLOT, { main: 1, habits: JSON.stringify([{ habit: uuidv7(T), at: '16:25', amount: 10 }]) });
  assert.throws(() => slot(p1, uuidv7(T + 2), { main: 1 }), /one main/, 'one slot at most is the most important');
  slot(p1, uuidv7(T + 3), { start_time: '23:30', end_time: null, title: '睡前读书', why: '你说过睡前不看屏幕' });
  assert.throws(() => slot(p1, uuidv7(T + 4)), /plan_slots/, 'no more than it said');
  assert.throws(() => plan('2026-12-19', 3, 0), /plans/, 'not skipping one');
  assert.throws(() => plan('2026-12-19', 1, 0), /plans|UNIQUE/, 'not again');
  plan('2026-12-20', 1, 0); // another day starts at 1
  const p2 = plan('2026-12-19', 2, 1, '17:00');
  assert.throws(() => slot(p1, uuidv7(T + 5)), /plan_slots/, 'an older version takes no more');
  const old = plan('2026-12-21', 1, 2); // room left for one more slot
  slot(old, uuidv7(T + 6));
  plan('2026-12-21', 2, 0);
  assert.throws(() => slot(old, uuidv7(T + 7)), /plan_slots/, 'not even with room left: a version is written whole, before the next');
  slot(p2, SLOT, { title: '整理简历（接着）' });
  const p3 = plan('2026-12-19', 3, 10);
  for (const [what, row] of [
    ['a start out of the day', { start_time: '24:00' }], ['an end that is no time', { end_time: '7pm' }], ['an empty title', { title: ' ' }],
    ['a title of two lines', { title: '整理\n简历' }], ['no why', { why: '' }], ['habits not a list', { habits: '{}' }], ['main neither 0 nor 1', { main: 2 }],
  ] as [string, object][]) assert.throws(() => slot(p3, uuidv7(T + 9), row), /CHECK/, what);
  assert.throws(() => plan('2026-12-19', 4, 0, '7:00'), /CHECK/, 'from is HH:MM');
  for (const sql of ['UPDATE plans SET note = \'\'', 'DELETE FROM plans', 'UPDATE plan_slots SET title = \'x\'', 'DELETE FROM plan_slots']) {
    assert.throws(() => s.db.exec(sql), /never changed|stays as it was/, sql);
  }
});

test('upgrading a database 0.18.9 left (data version 14) keeps every block and adds the plans', () => {
  const path = tmpDb();
  const s0 = new Store(path);
  s0.add(text('旧版本写的'), { now: T });
  s0.close();
  const raw = new DatabaseSync(path);
  raw.exec(`BEGIN; ${WITHOUT_STEP_44} PRAGMA user_version = 14; COMMIT;`);
  assert.throws(() => raw.exec(`INSERT INTO plans (id) VALUES ('x')`), /no such table/);
  raw.close();
  const backups = join(path, '..', 'backups');
  const s = new Store(path, { backups });
  assert.equal(SCHEMA_VERSION, 15);
  assert.deepEqual(s.tail(5).map((b) => plainText(b.content)), ['旧版本写的']);
  assert.equal(s.add(text('整理简历'), { kind: 'plan_slot', props: slotProps, now: T }).kind, 'plan_slot');
  s.close();
});

// Step 45: handing a version in.
import { checkPlan, handInPlan, planOf, planVersions, PlanError, newItem, type PlanHandIn } from '../src/index.ts';

function day45() {
  const s = store();
  const job = s.add(text('投简历，周五前'), { now: T - 2 * H });
  const item = newItem(s, { block: job.id }, T - 2 * H).itemBlock.props.item!;
  const h = s.add(text('提肛 30 次'), { kind: 'habit', props: { times: 3 }, now: T - 2 * H });
  const paused = s.add(text('深蹲 15 个'), { kind: 'habit', props: { times: 2, paused: true }, now: T - 2 * H });
  const first: PlanHandIn = {
    day: '2026-12-19', basedOn: 0, seen: 3, from: '15:30', agent: 'claude-code', note: '今天不排健身：昨天练过',
    slots: [
      { start: '15:40', end: '17:10', title: '整理简历', item, main: true, why: '周五前要交', habits: [{ habit: h.id, at: '16:25', amount: 10 }] },
      { start: '17:30', end: '18:15', title: '学乐理', why: '你说过每天半小时' },
      { start: '23:30', end: '00:30', title: '睡前读书', why: '你说睡前不看屏幕' },
    ],
  };
  return { s, item, h, paused, first };
}
const problemsOf = (s: Store, h: PlanHandIn, now = T) => checkPlan(s, h, { now }).problems.map((p) => `${p.at}: ${p.what}`);

test('a first version is written whole: the version row, then every slot, by start; nothing for a check', () => {
  const { s, h, first } = day45();
  assert.deepEqual(problemsOf(s, first), []);
  assert.equal(planOf(s, '2026-12-19'), null, 'a check writes nothing');
  const { plan, slots } = handInPlan(s, first, { now: T });
  assert.deepEqual([plan.n, plan.basedOn, plan.from, plan.note, plan.agent], [1, null, '15:30', '今天不排健身：昨天练过', 'claude-code']);
  assert.deepEqual(slots.map((x) => [x.start, x.end, x.title, x.main]), [['15:40', '17:10', '整理简历', true], ['17:30', '18:15', '学乐理', false], ['23:30', '00:30', '睡前读书', false]]);
  assert.deepEqual(slots[0]!.habits, [{ habit: h.id, at: '16:25', amount: 10 }]);
  assert.equal(new Set(slots.map((x) => x.slot)).size, 3, 'each slot has its own code');
  assert.deepEqual(planVersions(s, '2026-12-19').map((v) => [v.n, v.slots]), [[1, 3]]);
});

test('a version is refused, whole, for each thing wrong with it, all at once', () => {
  const { s, item, h, paused, first } = day45();
  const bad = (change: Partial<PlanHandIn>, slots?: PlanHandIn['slots']) => problemsOf(s, { ...first, ...change, ...(slots ? { slots } : {}) });
  const slot = first.slots[1]!;
  assert.match(bad({ day: '2026-12-18' }).join(), /day: 2026-12-18 has gone by/);
  assert.match(bad({ basedOn: 1 }).join(), /based_on: no plan for 2026-12-19 yet/);
  assert.match(bad({ seen: 999 }).join(), /seen:/);
  assert.match(bad({ from: '3pm' }).join(), /from:/);
  assert.match(bad({ note: '  ' }).join(), /note:/);
  for (const [want, slots] of [
    [/start: HH:MM/, [{ ...slot, start: '9:00' }]],
    [/end: the same as start/, [{ ...slot, end: slot.start }]],
    [/only the last slot may run till "later"/, [{ ...slot, end: null }, first.slots[2]!]],
    [/title: one line/, [{ ...slot, title: '学\n乐理' }]],
    [/why:/, [{ ...slot, why: '' }]],
    [/item: .* is not open on the panel/, [{ ...slot, item: uuidv7(T) }]],
    [/main: one slot at most/, [{ ...first.slots[0]!, main: true }, { ...slot, main: true }]],
    [/is paused/, [{ ...slot, habits: [{ habit: paused.id }] }]],
    [/is not a habit/, [{ ...slot, habits: [{ habit: item }] }]],
    [/twice in this slot/, [{ ...slot, habits: [{ habit: h.id }, { habit: h.id }] }]],
    [/amount: 1 to 9999/, [{ ...slot, habits: [{ habit: h.id, amount: 0 }] }]],
    [/overlaps 15:40–17:10 整理简历/, [first.slots[0]!, { ...slot, start: '17:00' }]],
    [/slot: .* is not one of 2026-12-19's slots/, [{ ...slot, slot: uuidv7(T) }]],
  ] as [RegExp, PlanHandIn['slots']][]) assert.match(bad({}, slots).join('\n'), want, String(want));
  assert.equal(bad({ day: '2026-12-18', note: '' }, [{ ...slot, why: '' }]).length, 3, 'every problem at once');
  assert.throws(() => handInPlan(s, { ...first, note: '' }, { now: T }), PlanError);
  assert.equal(planOf(s, '2026-12-19'), null, 'nothing written');
});

test('a new version builds on the newest: what is past is copied, a slot under way may only end otherwise, new slots start at from', () => {
  const { s, first } = day45();
  const v1 = handInPlan(s, first, { now: T });
  const [resume, music, read] = v1.slots;
  const keep = (x: typeof resume) => ({ slot: x!.slot, start: x!.start, end: x!.end, title: x!.title, item: x!.item, main: x!.main, why: x!.why, habits: x!.habits });
  // 16:30: something came up. Plan again from now.
  const again: PlanHandIn = { ...first, basedOn: 1, from: '16:30', note: '临时要去取快递，学乐理挪到晚上', slots: [
    { ...keep(resume), end: '16:30' },
    { start: '16:40', end: '17:20', title: '取快递', why: '你刚说的' },
    { ...keep(music), start: '20:00', end: '20:45' },
    keep(read),
  ] };
  const at = T + H;
  assert.deepEqual(problemsOf(s, again, at), []);
  assert.match(problemsOf(s, { ...again, basedOn: 0 }, at).join(), /version 1 of 2026-12-19 is the newest/);
  assert.match(problemsOf(s, { ...again, slots: again.slots.slice(1) }, at).join(), /starts before from 16:30: keep it/);
  assert.match(problemsOf(s, { ...again, slots: [{ ...keep(resume), title: '整理简历和作品集', end: '16:30' }, ...again.slots.slice(1)] }, at).join(), /only its end may change/);
  assert.match(problemsOf(s, { ...again, slots: [{ ...keep(resume), end: '16:00' }, ...again.slots.slice(1)] }, at).join(), /end: not before from 16:30/);
  assert.match(problemsOf(s, { ...again, slots: [...again.slots, { start: '16:00', end: '16:20', title: '补一格', why: 'x' }].sort((a, b) => a.start.localeCompare(b.start)) }, at).join(), /start: 16:00 is before from 16:30/);
  const v2 = handInPlan(s, again, { now: at });
  assert.equal(v2.plan.n, 2);
  assert.deepEqual(v2.slots.map((x) => x.slot).filter((c) => [resume!.slot, music!.slot, read!.slot].includes(c)).length, 3, 'the codes are kept');
  // From 18:00, the slot that ended at 16:30 is copied as it was.
  const third: PlanHandIn = { ...again, basedOn: 2, from: '18:00', note: '晚上不读书了', slots: v2.slots.filter((x) => x.slot !== read!.slot).map(keep) };
  assert.deepEqual(problemsOf(s, third, T + 3 * H), []);
  assert.match(problemsOf(s, { ...third, slots: third.slots.map((x, i) => (i === 0 ? { ...x, why: '换个说法' } : x)) }, T + 3 * H).join(), /ended before from 18:00: copy it as it was/);
  assert.equal(handInPlan(s, third, { now: T + 3 * H }).slots.length, 3);
  assert.throws(() => handInPlan(s, { ...third, basedOn: 2 }, { now: T + 3 * H }), (e: unknown) => e instanceof PlanError && e.stale, 'another came in since: plan again from it');
});

// Step 46: the numbers a planner is given.
import { planNumbers, answeredSlots } from '../src/index.ts';

test('the numbers: the first and last block of each of the 14 days before (a day starting at 04:00), days with a plan, slots answered', () => {
  const s = store();
  const at = (d: number, hh: number, mm = 0) => Date.UTC(2026, 11, d, hh - 8, mm); // Shanghai time on 2026-12-d
  // Up at 08:00, 09:00, 10:00; to bed 23:00, 01:30 (the night before's), 00:30.
  for (const [d, first, last] of [[10, [8, 0], [23, 0]], [11, [9, 0], [25, 30]], [12, [10, 0], [24, 30]]] as [number, number[], number[]][]) {
    s.add(text('起来写一句'), { now: at(d, first[0]!, first[1]) });
    s.add(text('睡前一句'), { now: at(d, last[0]!, last[1]) });
  }
  s.add(text('太早，不算'), { now: at(4, 9) });
  const n = planNumbers(s, '2026-12-19', T);
  assert.deepEqual([n.written, n.first, n.last], [3, '09:00', '00:30']);
  assert.deepEqual([n.planned, n.slots, n.answered], [0, 0, 0]);
});

test('a slot counts as answered with a word under its slot block, or a habit it takes along ticked on the plan', () => {
  const { s, first, h } = day45();
  const v = handInPlan(s, { ...first, day: '2026-12-19' }, { now: T });
  const [resume, music, read] = v.slots;
  assert.deepEqual(answeredSlots(s, '2026-12-19', v.slots), new Set());
  const b = s.add(text('学乐理'), { kind: 'plan_slot', props: { day: '2026-12-19', slot: music!.slot, plan: v.plan.id, time: '17:30–18:15' }, now: T });
  s.add(text(''), { parent: b.id, now: T });
  assert.deepEqual(answeredSlots(s, '2026-12-19', v.slots), new Set(), 'an empty line says nothing');
  s.add(text('没做'), { parent: b.id, now: T });
  markHabit(s, h.id, { by: 'self', now: T });
  assert.deepEqual(answeredSlots(s, '2026-12-19', v.slots), new Set([music!.slot]), 'ticked by the user\'s own hand is not on the plan');
  markHabit(s, h.id, { by: 'plan', now: T });
  assert.deepEqual(answeredSlots(s, '2026-12-19', v.slots), new Set([music!.slot, resume!.slot]));
  const n = planNumbers(s, '2026-12-20', Date.UTC(2026, 11, 20, 2));
  assert.deepEqual([n.planned, n.slots, n.answered], [1, 3, 2], 'every slot of a day gone by has ended');
  void read;
});

// Steps 48 and 49: what the timeline writes, and the reminders it quiets.
import { sayOnPlan, tickOnPlan, PlanActError, quietHabits } from '../src/index.ts';
const at = (h: number, m = 0) => Date.UTC(2026, 11, 19, h - 8, m); // h:m in Shanghai on 2026-12-19
const reason = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof PlanActError) return e.reason; throw e; } return 'written'; };

test('写一句 on a slot: a slot block at the bottom (the title, the time, the version), the words under it; again under the same; the whole day its own', () => {
  const { s, first } = day45();
  const { plan, slots } = handInPlan(s, first, { now: T });
  const a = sayOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, words: '  做完了，比计划晚半小时 ' }, at(17, 40));
  assert.equal(a.made, true);
  assert.deepEqual([a.slotBlock.kind, a.slotBlock.props, plainText(a.slotBlock.content), a.slotBlock.parentId], ['plan_slot', { day: '2026-12-19', slot: slots[0]!.slot, plan: plan.id, time: '15:40–17:10' }, '整理简历', null]);
  assert.deepEqual([plainText(a.block.content), a.block.parentId, a.block.kind], ['做完了，比计划晚半小时', a.slotBlock.id, 'text'], 'the words, trimmed, an ordinary block under it');
  const b = sayOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, words: '以后简历放上午' }, at(17, 41));
  assert.deepEqual([b.made, b.slotBlock.id, b.block.parentId], [false, a.slotBlock.id, a.slotBlock.id], 'the bottom is this slot\'s block: under it');
  const d = sayOnPlan(s, { day: '2026-12-19', slot: null, words: '下午排得太满' }, at(17, 42));
  assert.deepEqual([d.made, d.slotBlock.props, plainText(d.slotBlock.content)], [true, { day: '2026-12-19', plan: plan.id }, '12 月 19 日这一天']);
  const c = sayOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, words: '再说一句' }, at(17, 43));
  assert.equal(c.made, true, 'the bottom is the day\'s block now: a new one for the slot');
  const open = sayOnPlan(s, { day: '2026-12-19', slot: slots[2]!.slot, words: '会晚点睡' }, at(17, 44));
  assert.equal(open.slotBlock.props.time, '23:30–00:30');
  assert.deepEqual([
    reason(() => sayOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, words: '   ' }, at(17, 45))),
    reason(() => sayOnPlan(s, { day: '2026-12-19', slot: uuidv7(), words: '哪一格' }, at(17, 45))),
    reason(() => sayOnPlan(s, { day: '2026-12-18', slot: null, words: '昨天' }, at(17, 45))),
    reason(() => sayOnPlan(s, { day: '2026-12-20', slot: null, words: '明天还没排' }, at(17, 45))),
  ], ['words', 'slot', 'day', 'slot'], 'no words; a slot not in the newest version; a day gone by; a day with no plan');
});

test('a habit ticked on the timeline: a log by plan, the slot\'s amount, else the habit\'s; only today, only a habit the slot takes along', () => {
  const { s, h, first } = day45();
  const deep = s.add(text('深呼吸'), { kind: 'habit', props: { times: 3, amount: 5 }, now: T - H });
  first.slots[1]!.habits = [{ habit: deep.id }];
  const { slots } = handInPlan(s, first, { now: T });
  const log = tickOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, habit: h.id }, at(16, 25));
  assert.deepEqual([log.kind, log.props, log.parentId], ['habit_log', { habit: h.id, day: '2026-12-19', by: 'plan', amount: 10 }, null]);
  assert.equal(tickOnPlan(s, { day: '2026-12-19', slot: slots[1]!.slot, habit: deep.id }, at(17, 40)).props.amount, 5, 'the slot says none: the habit\'s');
  assert.deepEqual([
    reason(() => tickOnPlan(s, { day: '2026-12-19', slot: slots[1]!.slot, habit: h.id }, at(17, 41))),
    reason(() => tickOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, habit: h.id }, at(24 + 1, 0))),
    reason(() => tickOnPlan(s, { day: '2026-12-19', slot: uuidv7(), habit: h.id }, at(17, 41))),
  ], ['habit', 'day', 'slot']);
});

test('reminders leave the plan\'s habits alone while it is followed: a slot an hour over with no word and no tick wakes them; a word or a tick after that quiets them again', () => {
  const { s, h, first } = day45();
  const other = s.add(text('远眺'), { kind: 'habit', props: { times: 2 }, now: T - H });
  assert.deepEqual([...quietHabits(s, at(16))], [], 'no plan today: none');
  first.slots[1]!.habits = [{ habit: other.id }];
  const { slots } = handInPlan(s, first, { now: T });
  const q = (hh: number, mm = 0) => [...quietHabits(s, at(hh, mm))].sort();
  const both = [h.id, other.id].sort();
  assert.deepEqual(q(16), both, 'the plan\'s habits, while it is followed');
  assert.deepEqual(q(18, 9), both, '整理简历 ended 17:10: 59 minutes on, still');
  assert.deepEqual(q(18, 10), [], 'an hour on with no word and no tick: nudged again');
  tickOnPlan(s, { day: '2026-12-19', slot: slots[1]!.slot, habit: other.id }, at(18, 12));
  assert.deepEqual(q(18, 13), both, 'a tick after that (in another slot): quiet again, 整理简历 still without a word');
  assert.deepEqual(q(23), both);
  // The same day again, a word on the whole day instead of a tick.
  const t = day45();
  t.first.slots[1]!.habits = [];
  handInPlan(t.s, t.first, { now: T });
  assert.deepEqual([...quietHabits(t.s, at(18, 10))], []);
  sayOnPlan(t.s, { day: '2026-12-19', slot: null, words: '下午被会议占了' }, at(18, 20));
  assert.deepEqual([...quietHabits(t.s, at(18, 21))], [t.h.id], 'a word on the plan, any slot or the day: quiet again');
});

test('写一句 is written whole or not at all: words that cannot be written leave no slot block behind', () => {
  const { s, first } = day45();
  const { slots } = handInPlan(s, first, { now: T });
  // The words, under the slot block, refused by the database (as a full disk would).
  s.db.exec(`CREATE TEMP TRIGGER no_words BEFORE INSERT ON blocks WHEN NEW.parent_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  const before = s.tail(5).map((b) => b.id);
  assert.throws(() => sayOnPlan(s, { day: '2026-12-19', slot: slots[0]!.slot, words: '做完了' }, at(17, 40)), /refused/);
  assert.deepEqual(s.tail(5).map((b) => b.id), before, 'no slot block on its own');
  assert.equal((s.db.prepare(`SELECT count(*) AS n FROM blocks WHERE kind = 'plan_slot'`).get() as { n: number }).n, 0);
});
