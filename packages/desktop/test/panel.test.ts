// Step 22: the panel the window shows, read only (panel.ts). The items still
// open, as the newest review wrote them with the user's newest answers laid
// over them; those the user put off to a day still ahead, apart; each with
// its start block and the blocks it attached later, where they sit, and how
// many days since anything was written there; those the review judged done
// or dropped, for three days, with the blocks that say so (the user's own
// answer takes one off at once); and the to-dos not ticked that no item on
// the panel holds. Sent again only when it changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, uuidv7, handIn, lastLseq, type Answer } from '@wastebook/core';
import { WORDS_MAX } from '../src/rows.ts';
import { readPanel, watchPanel } from '../src/panel.ts';
import type { Panel } from '../src/rows.ts';

const ZONE = 'Asia/Shanghai';
const day = (d: number, h = 10, m = 0) => Date.UTC(2026, 11, d, h - 8, m); // 2026-12-d h:m in Shanghai

function answer(s: Store, item: string, start: string, a: Answer, now: number, dayTo?: string) {
  const ib = s.add(text('…'), { kind: 'item', props: { item, start }, now });
  return s.add(text(''), { parent: ib.id, kind: 'response', props: dayTo ? { answer: a, day: dayTo } : { answer: a }, now });
}

function notes() {
  const s = new Store(':memory:');
  s.setTimeZone(ZONE);
  const meet = s.add(text('周会'), { now: day(1, 9) });
  const quote = s.add(text('跟老王说了，周五前给他报价'), { parent: meet.id, now: day(1, 10) });
  const money = s.add(text('财务那边先要一个大概的数'), { now: day(3, 15, 20) });
  const under = s.add(text('数下周一给'), { parent: money.id, now: day(5, 9, 14) });
  const reply = s.add(text('老王说周五可以'), { parent: quote.id, now: day(2, 10) }); // under the start block
  const lease = s.add(text('房东问续租的事'), { now: day(2, 8) });
  const run = s.add(text('让 Codex 拿旧库试一遍升级'), { now: day(1, 11) });
  const stand = s.add(text('买显示器支架'), { kind: 'todo', props: { done: false }, now: day(4, 12) });
  const ticked = s.add(text('交房租'), { kind: 'todo', props: { done: true }, now: day(4, 13) });
  const replyTodo = s.add(text('回复房东'), { parent: lease.id, kind: 'todo', props: { done: false }, now: day(2, 9) });
  const gone = s.add(text('删掉的待办'), { kind: 'todo', props: { done: false }, now: day(4, 14) });
  s.delete(gone.id, gone.rev);
  const ids = { quote: uuidv7(), lease: uuidv7(), run: uuidv7(), hike: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [
      { id: ids.quote, title: '给老王报价', progress: '等财务给数', due: '2026-12-11', why: '答应了' },
      { id: ids.lease, title: '回房东续租', progress: '要回他', why: '房东问了' },
      { id: ids.run, title: '旧库升级', progress: '等 Codex 跑完', due: '2026-12-10', why: '派了' },
      { id: ids.hike, title: '爬山', progress: '', state: 'dropped', why: '没去' },
    ],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' },
      { item: ids.quote, block: money.id, role: 'mention', why: '财务' },
      { item: ids.quote, block: reply.id, role: 'mention', why: '老王' },
      { item: ids.quote, block: under.id, role: 'mention', why: '数' }, // under money, which it holds too
      { item: ids.lease, block: lease.id, role: 'start', why: '原话' },
      { item: ids.lease, block: replyTodo.id, role: 'mention', why: '待办' },
      { item: ids.run, block: run.id, role: 'start', why: '原话' },
      { item: ids.hike, block: stand.id, role: 'start', why: '…' },
    ],
  }, { now: day(6, 20) });
  return { s, ids, meet, quote, money, under, lease, run, stand, ticked, reply: replyTodo };
}

test('the panel: open items with where they started, what came later and how quiet; to-dos not ticked', () => {
  const n = notes();
  const p = readPanel(n.s, day(8, 12));
  assert.equal(p.version, 1);
  assert.deepEqual(p.open.map((i) => i.title), ['旧库升级', '给老王报价', '回房东续租'], 'the soonest due first, then the order they came onto the panel; dropped ones are off');
  const quote = p.open[1]!;
  assert.deepEqual(quote.start, { id: n.quote.id, text: '跟老王说了，周五前给他报价', createdAt: day(1, 10), path: ['周会'] }, 'its start, and the blocks it sits in');
  assert.deepEqual(quote.after.map((b) => [b.text, b.path]), [['老王说周五可以', undefined], ['财务那边先要一个大概的数', undefined], ['数下周一给', undefined]],
    'oldest first; a block under one the item shows (its start, or another it holds) leaves that and what it sits in out of its path: shown above it');
  assert.equal(quote.due, '2026-12-11');
  assert.equal(quote.progress, '等财务给数');
  assert.equal(quote.quiet, 3, 'a block written under one it holds counts: 12-05 to 12-08');
  assert.equal(p.open[0]!.quiet, 7, 'nothing since its start on 12-01');
  assert.deepEqual(p.todos.map((t) => t.text), ['买显示器支架'], 'not ticked, not deleted, not held by an item on the panel');
  assert.deepEqual(p.later, []);
  assert.deepEqual(p.closed.map((i) => [i.title, i.closed]), [['爬山', { state: 'dropped', day: '2026-12-06', by: 'review' }]], 'dropped by the review two days ago: still shown');
});

test('the user\'s newest answers: done is off at once; later waits for its day; a deleted start shows as gone', () => {
  const n = notes();
  answer(n.s, n.ids.run, n.run.id, 'done', day(8, 9));
  answer(n.s, n.ids.quote, n.quote.id, 'later', day(8, 9), '2026-12-11');
  let p = readPanel(n.s, day(8, 12));
  assert.deepEqual(p.open.map((i) => i.title), ['回房东续租'], 'done off without a review; later apart');
  assert.deepEqual(p.later.map((i) => [i.title, i.back]), [['给老王报价', '2026-12-11']]);
  p = readPanel(n.s, day(11, 8));
  assert.deepEqual(p.open.map((i) => i.title), ['给老王报价', '回房东续租'], 'back on its day, in its place');
  assert.deepEqual(p.later, []);

  n.s.delete(n.lease.id, n.lease.rev);
  p = readPanel(n.s, day(11, 8));
  const lease = p.open.find((i) => i.title === '回房东续租')!;
  assert.equal(lease.start?.gone, true, 'its start was deleted: shown as gone, not dropped');
  assert.equal(lease.start?.text, '房东问续租的事');
  assert.deepEqual(lease.after, [], 'a block under a deleted one is out of sight too');
  assert.deepEqual(p.todos.map((t) => t.text), ['买显示器支架'], 'nor is a to-do under a deleted block');
});

test('before any review: no items, the to-dos all the same', () => {
  const s = new Store(':memory:');
  s.setTimeZone(ZONE);
  s.add(text('买菜'), { kind: 'todo', props: { done: false }, now: day(1) });
  assert.deepEqual(readPanel(s, day(1)), { version: 0, review: null, open: [], later: [], closed: [], todos: [readPanel(s, day(1)).todos[0]!], habits: [] });
  assert.equal(readPanel(s, day(1)).todos[0]!.text, '买菜');
  s.add(text(''), { kind: 'todo', props: { done: false }, now: day(1) });
  assert.equal(readPanel(s, day(1)).todos.length, 1, 'step 25c: one with nothing written in it yet is not listed');
});

test('judged done or dropped by a review: shown three days (that day and two more), with the blocks that say so; so is the user\'s own (step 23, decided at its review)', () => {
  const n = notes();
  const ran = n.s.add(text('Codex 跑完了，没报错'), { now: day(8, 9) });
  handIn(n.s, { basedOn: 1, seen: lastLseq(n.s), items: [{ id: n.ids.run, state: 'done', progress: '跑完了', nextStep: '', why: '跑完了' }],
    blocks: [{ item: n.ids.run, block: ran.id, role: 'result', why: '…' }] }, { now: day(8, 10) });
  let p = readPanel(n.s, day(8, 12));
  assert.deepEqual(p.open.map((i) => i.title), ['给老王报价', '回房东续租'], 'not among the open ones');
  assert.deepEqual(p.closed.map((i) => [i.title, i.closed?.state, i.closed?.day]), [['旧库升级', 'done', '2026-12-08'], ['爬山', 'dropped', '2026-12-06']], 'the newest first');
  const run = p.closed[0]!;
  assert.equal(run.progress, '跑完了');
  assert.deepEqual(run.after.map((b) => b.text), ['Codex 跑完了，没报错'], 'the block that says it is done: only that');
  assert.equal(run.start, null, 'where it started is not shown again');
  assert.equal(run.due, null, 'nor when it was due');

  // A later review changes what it says, not when it was closed.
  handIn(n.s, { basedOn: 2, seen: lastLseq(n.s), items: [{ id: n.ids.run, progress: '跑完了，旧库都能开', why: '…' }] }, { now: day(9, 10) });
  p = readPanel(n.s, day(10, 23));
  assert.deepEqual(p.closed.map((i) => [i.title, i.closed?.day, i.progress]), [['旧库升级', '2026-12-08', '跑完了，旧库都能开']], 'dropped on 12-06: off on 12-09');
  assert.deepEqual(readPanel(n.s, day(11, 0)).closed, [], 'done on 12-08: off on 12-11');

  // The user's own word: among the closed for three days from it, theirs; 撤回 while no review has read it.
  const said = answer(n.s, n.ids.lease, n.lease.id, 'done', day(8, 11)).id;
  p = readPanel(n.s, day(8, 12));
  assert.deepEqual(p.open.map((i) => i.title), ['给老王报价']);
  const lease = () => readPanel(n.s, day(8, 14)).closed.find((i) => i.title === '回房东续租');
  assert.deepEqual([p.closed.find((i) => i.title === '回房东续租')?.closed, p.closed.find((i) => i.title === '回房东续租')?.mine, p.closed.find((i) => i.title === '回房东续租')?.can],
    [{ state: 'done', day: '2026-12-08', by: 'you', at: said }, said, []], 'the user said done: theirs, taken back with 撤回');
  // Once a review has read it (and wrote it done): still theirs, from their day; 还没完 now, as against a review.
  handIn(n.s, { basedOn: 3, seen: lastLseq(n.s), items: [{ id: n.ids.lease, state: 'done', progress: '续租谈好了', nextStep: '', why: '你按了办完了' }] }, { now: day(9, 13) });
  assert.deepEqual([lease()?.closed, lease()?.mine, lease()?.can], [{ state: 'done', day: '2026-12-08', by: 'you', at: said }, null, ['not_done']]);
  assert.equal(readPanel(n.s, day(11, 0)).closed.find((i) => i.title === '回房东续租'), undefined, 'off three days from their answer, not the review\'s');
  // Said not done: open again.
  answer(n.s, n.ids.run, n.run.id, 'not_done', day(8, 15));
  p = readPanel(n.s, day(8, 16));
  assert.ok(p.open.some((i) => i.title === '旧库升级') && !p.closed.some((i) => i.title === '旧库升级'), 'not done: back among the open ones');
});

test('the user said done with words and a review then took that answer as the result: the block is listed once (found in 0.18.3, steps 24 and 25)', () => {
  const n = notes();
  const ib = n.s.add(text('…'), { kind: 'item', props: { item: n.ids.lease, start: n.lease.id }, now: day(8, 11) });
  const said = n.s.add(text('续租谈好了，押金不变'), { parent: ib.id, kind: 'response', props: { answer: 'done' }, now: day(8, 11) });
  handIn(n.s, { basedOn: 1, seen: lastLseq(n.s), items: [{ id: n.ids.lease, state: 'done', progress: '谈好了', nextStep: '', why: '你按了办完了' }],
    blocks: [{ item: n.ids.lease, block: said.id, role: 'result', why: '你说的' }] }, { now: day(9, 10) });
  const lease = readPanel(n.s, day(9, 12)).closed.find((i) => i.title === '回房东续租')!;
  assert.deepEqual(lease.after.map((b) => b.text), ['续租谈好了，押金不变'], 'the answer\'s words once, not again as the result');
});

test('the line at the top: when the last review was, how long ago, how many blocks changed since (asked for after trying 0.18.3)', async () => {
  const { reviewWords, agoOf } = await import('../src/renderer/panel.ts');
  const s = new Store(':memory:');
  s.setTimeZone(ZONE);
  s.add(text('买菜'), { kind: 'todo', props: { done: false }, now: day(1) });
  assert.equal(readPanel(s, day(1)).review, null, 'before any review: none');
  const a = s.add(text('跟老王说了，周五前给他报价'), { now: day(1, 9) });
  const item = uuidv7();
  handIn(s, { basedOn: 0, seen: lastLseq(s), items: [{ id: item, title: '给老王报价', progress: '等', why: '答应了' }], blocks: [{ item, block: a.id, role: 'start', why: '原话' }] }, { now: day(2, 10) });
  assert.deepEqual(readPanel(s, day(2, 11)).review, { at: day(2, 10), changed: 0 }, 'just handed in: nothing changed since');
  const b = s.add(text('财务给了数'), { now: day(2, 12) });
  s.add(text('下午去取快递'), { now: day(2, 13) });
  s.update(a.id, a.rev, { content: text('跟老王说了，周五前给他报价（改过）') });
  s.update(b.id, b.rev, { content: text('财务给了数，三万') });
  assert.equal(readPanel(s, day(2, 14)).review!.changed, 3, 'two written and one changed since; one changed twice counts once');

  const now = new Date(2026, 11, 9, 18, 0).getTime();
  assert.deepEqual([agoOf(now - 30_000, now), agoOf(now - 5 * 60_000, now), agoOf(now - 3 * 3_600_000, now), agoOf(now - 50 * 3_600_000, now)], ['刚刚', '5 分钟前', '3 小时前', '2 天前']);
  assert.equal(reviewWords(null, now), null);
  assert.equal(reviewWords({ at: new Date(2026, 11, 9, 15, 27).getTime(), changed: 12 }, now), '上次整理 今天 15:27 · 2 小时前 · 之后改了 12 块');
  assert.equal(reviewWords({ at: new Date(2026, 11, 6, 9, 5).getTime(), changed: 0 }, now), '上次整理 12月6日 09:05 · 3 天前 · 之后没有改动', 'an older day: its date and time');
});

test('sent again when a review comes in or a to-do is ticked, and only when it changed', async () => {
  const n = notes();
  const sent: Panel[] = [];
  const w = watchPanel(n.s, (p) => sent.push(p), 10);
  const wait = () => new Promise((r) => setTimeout(r, 40));
  try {
    assert.equal(w.read().open.length, 3);
    await wait();
    assert.equal(sent.length, 0, 'nothing changed since it was read');
    n.s.add(text(''), { now: Date.now() });
    await wait();
    assert.equal(sent.length, 0, 'a new op that changes nothing on the panel sends nothing (an empty block: nothing for a review to account for)');
    const before = w.read().review!.changed;
    n.s.add(text('随便写一句'), { now: Date.now() });
    await wait();
    assert.equal(sent.at(-1)?.review?.changed, before + 1, 'a block written: the count at the top goes up (asked for after trying 0.18.3)');
    n.s.update(n.stand.id, n.stand.rev, { kind: 'todo', props: { done: true } });
    await wait();
    assert.deepEqual(sent.at(-1)?.todos, [], 'a to-do ticked on the page');
    const ran = n.s.add(text('Codex 跑完了'), { now: Date.now() });
    await wait();
    handIn(n.s, { basedOn: 1, seen: lastLseq(n.s), items: [{ id: n.ids.run, state: 'done', why: '跑完了' }], blocks: [{ item: n.ids.run, block: ran.id, role: 'result', why: '…' }] });
    await wait();
    assert.deepEqual(sent.at(-1)?.open.map((i) => i.title), ['给老王报价', '回房东续租'], 'a review handed in');
    assert.equal(sent.length, 4, 'the block written, the to-do, the block that says it ran, the review');
  } finally {
    w.stop();
  }
});

test('while ops keep coming in (typing), the panel is not read again; it is once they stop, and a review at once', async () => {
  const n = notes();
  const sent: Panel[] = [];
  const w = watchPanel(n.s, (p) => sent.push(p), 30);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    w.read();
    n.s.update(n.stand.id, n.stand.rev, { kind: 'todo', props: { done: true } });
    let b = n.s.add(text('打'), { now: Date.now() });
    for (let i = 0; i < 20; i++) { await sleep(8); b = n.s.edit(b.id, b.rev, text('打' + '字'.repeat(i))); }
    assert.equal(sent.length, 0, 'an op came in between every two looks');
    await sleep(100);
    assert.deepEqual(sent.at(-1)?.todos, [], 'read once the ops stopped');
    for (let i = 0; i < 10; i++) { await sleep(8); b = n.s.edit(b.id, b.rev, text('又' + i)); }
    const ran = n.s.add(text('Codex 跑完了'), { now: Date.now() });
    handIn(n.s, { basedOn: 1, seen: lastLseq(n.s), items: [{ id: n.ids.run, state: 'done', why: '跑完了' }], blocks: [{ item: n.ids.run, block: ran.id, role: 'result', why: '…' }] });
    const t = Date.now();
    while (sent.length < 2 && Date.now() - t < 500) { await sleep(8); b = n.s.edit(b.id, b.rev, text('还在打' + Date.now())); }
    assert.equal(sent.at(-1)?.open.length, 2, 'a review handed in is read at once, typing or not');
  } finally {
    w.stop();
  }
});

test('the button\'s words, and the panel\'s height: its share of the window, leaving the page its room', async () => {
  const { buttonWords, paneHeight, PAGE_MIN, PANE_MIN } = await import('../src/renderer/panel.ts');
  const item = { id: 'i', title: 't', progress: '', due: null, start: null, after: [], quiet: 0, can: [], mine: null, say: false };
  const todo = { id: 'b', text: 'x', createdAt: 0 };
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [item, item], later: [item], closed: [], todos: [todo], habits: [] }), ['事项 2', '待办 1'], 'what is put off is not counted');
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [], later: [], closed: [], todos: [todo], habits: [] }), ['待办 1']);
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [], later: [item], closed: [], todos: [], habits: [] }), ['晚点 1'], 'only what is put off: said so');
  assert.deepEqual(buttonWords({ version: 0, review: null, open: [], later: [], closed: [], todos: [], habits: [] }), [], 'nothing: no button');
  const by = 'review' as const;
  const done = { ...item, closed: { state: 'done' as const, day: '2026-12-08', by } }, dropped = { ...item, closed: { state: 'dropped' as const, day: '2026-12-08', by } };
  const notItem = { ...item, closed: { state: 'gone' as const, day: '2026-12-08', by: 'you' as const } };
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [item], later: [], closed: [done], todos: [], habits: [] }), ['事项 1'], 'what was just closed is not counted');
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [], later: [], closed: [done, done, dropped], todos: [], habits: [] }), ['办完 2', '不办 1'], 'only what was just closed: said so');
  assert.deepEqual(buttonWords({ version: 1, review: null, open: [], later: [], closed: [notItem, dropped], todos: [], habits: [] }), ['不办 1', '不算 1'], 'each way, the panel\'s tags');
  assert.equal(paneHeight(0.5, 900, 38), 450);
  assert.equal(paneHeight(0.85, 900, 38), 900 - 38 - PAGE_MIN, 'the page keeps its room');
  assert.equal(paneHeight(0.15, 300, 38), Math.min(PANE_MIN, 300 - 38 - PAGE_MIN), 'never under its least, unless the window is too short for both');
  assert.equal(paneHeight(0.5, 180, 38), 0, 'a window too short: no panel at all');
  assert.equal(paneHeight(0.5, 900, 38, 130.4), 131, 'less to show than its share: as tall as that (asked for after trying 0.18.3)');
  assert.equal(paneHeight(0.5, 900, 38, 2000), 450, 'more: its share, the rest scrolls');
  assert.equal(paneHeight(0.85, 900, 38, 800), 900 - 38 - PAGE_MIN, 'the page keeps its room all the same');
});

test('step 23: what each item can be answered with; an answer written from what the page sends, its rows for the page', async () => {
  const { answerItem } = await import('../src/panel.ts');
  const n = notes();
  const ran = n.s.add(text('Codex 跑完了'), { now: day(8, 9) });
  handIn(n.s, { basedOn: 1, seen: lastLseq(n.s), items: [{ id: n.ids.run, state: 'done', progress: '跑完了', nextStep: '', why: '跑完了' }],
    blocks: [{ item: n.ids.run, block: ran.id, role: 'result', why: '…' }] }, { now: day(8, 10) });
  let p = readPanel(n.s, day(8, 12));
  const can = (ps: Panel) => [...ps.open, ...ps.later, ...ps.closed].map((i) => [i.title, i.can.join(' ')]);
  assert.deepEqual(can(p), [['给老王报价', 'done later drop not_item'], ['回房东续租', 'done later drop not_item'], ['旧库升级', 'not_done'], ['爬山', 'not_done']],
    'open: the four answers; closed by a review, done or dropped (decided at the review): 还没完');
  assert.ok([...p.open, ...p.closed].every((i) => i.mine === null), 'nothing of the user\'s to take back yet');

  // An answer: a new item block at the bottom, with the response; rows as the page holds them.
  const a = answerItem(n.s, { item: n.ids.quote, answer: 'later', day: '2026-12-11', words: '等财务' }, day(8, 13));
  assert.ok(a.ok);
  assert.equal(a.parent, null);
  assert.deepEqual(a.rows.map((r) => [r.depth, r.text, r.type]), [[0, '给老王报价', { kind: 'item', item: n.ids.quote, start: n.quote.id }], [1, '等财务', { kind: 'response', answer: 'later', day: '2026-12-11' }]],
    'why: the response\'s words');
  assert.equal(readPanel(n.s, day(8, 13)).later.find((i) => i.title === '给老王报价')?.mine, a.rows[1]!.id, 'put off: 撤回 takes it back');
  assert.deepEqual(readPanel(n.s, day(8, 15)).closed.find((i) => i.title === '给老王报价'), undefined);
  assert.equal(n.s.tail(1)[0]!.id, a.rows[0]!.id);
  // Again, while it is still the bottom: under it.
  const b = answerItem(n.s, { item: n.ids.quote, answer: 'done' }, day(8, 14));
  assert.ok(b.ok);
  assert.equal(b.parent, a.rows[0]!.id);
  assert.deepEqual(b.rows.map((r) => [r.depth, r.type]), [[1, { kind: 'response', answer: 'done' }]]);
  p = readPanel(n.s, day(8, 15));
  assert.ok(!p.open.some((i) => i.title === '给老王报价') && !p.later.some((i) => i.title === '给老王报价'), 'done: off the open ones at once');
  assert.deepEqual(p.closed.find((i) => i.title === '给老王报价')?.mine, b.rows[0]!.id, 'among the closed, theirs: 撤回');
  assert.deepEqual(p.closed.find((i) => i.title === '给老王报价')?.after.map((f) => [f.text, f.path]), [], 'no words: nothing under it');

  // Refused, nothing written: what core refuses, and anything that is not an answer.
  const bottom = n.s.tail(1)[0]!.id;
  assert.deepEqual(answerItem(n.s, { item: n.ids.quote, answer: 'drop' }, day(8, 16)), { ok: false, reason: 'changed' });
  assert.deepEqual(answerItem(n.s, { item: n.ids.lease, answer: 'later', day: '2026-12-08' }, day(8, 16)), { ok: false, reason: 'day' });
  assert.deepEqual(answerItem(n.s, { item: uuidv7(), answer: 'done' }, day(8, 16)), { ok: false, reason: 'gone' });
  for (const bad of [null, 'done', { item: n.ids.lease }, { item: n.ids.lease, answer: 'yes' }, { item: n.ids.lease, answer: 'later' },
    { item: n.ids.lease, answer: 'done', day: '2026-12-11' }, { item: n.ids.lease, answer: 'done', note: 'x' }, { item: 1, answer: 'done' },
    { item: n.ids.lease, answer: 'done', words: 3 }, { item: n.ids.lease, answer: 'done', words: 'x'.repeat(WORDS_MAX + 1) }]) {
    assert.deepEqual(answerItem(n.s, bad, day(8, 16)), { ok: false, reason: 'answer' }, JSON.stringify(bad));
  }
  assert.equal(n.s.tail(1)[0]!.id, bottom, 'nothing written');

  // Where it started was deleted: no buttons, and no answer.
  n.s.delete(n.lease.id, n.s.get(n.lease.id)!.rev);
  p = readPanel(n.s, day(8, 17));
  assert.deepEqual(p.open.find((i) => i.title === '回房东续租')?.can, []);
  assert.deepEqual(answerItem(n.s, { item: n.ids.lease, answer: 'done' }, day(8, 17)), { ok: false, reason: 'start' });
});

test('step 23 (decided at its review): taken back from the panel: the response stays, withdrawn, its row for the page; the panel as before', async () => {
  const { answerItem, withdrawItem } = await import('../src/panel.ts');
  const n = notes();
  const a = answerItem(n.s, { item: n.ids.quote, answer: 'later', day: '2026-12-11' }, day(8, 13));
  const b = answerItem(n.s, { item: n.ids.quote, answer: 'done', words: '发了' }, day(8, 14));
  assert.ok(a.ok && b.ok);
  const done = b.rows[0]!;
  assert.deepEqual(readPanel(n.s, day(8, 14)).closed.find((i) => i.title === '给老王报价')?.after.map((f) => [f.text, f.path]), [['发了', undefined]],
    'why, under it; not the item block it sits in again: the title says that');
  // Only the newest; only two ids.
  assert.deepEqual(withdrawItem(n.s, { item: n.ids.quote, response: a.rows[1]!.id }, day(8, 15)), { ok: false, reason: 'changed' });
  for (const bad of [null, { item: n.ids.quote }, { item: n.ids.quote, response: done.id, x: 1 }, { item: n.ids.quote, response: 5 }]) {
    assert.deepEqual(withdrawItem(n.s, bad, day(8, 15)), { ok: false, reason: 'answer' }, JSON.stringify(bad));
  }
  const w = withdrawItem(n.s, { item: n.ids.quote, response: done.id }, day(8, 15));
  assert.ok(w.ok);
  assert.deepEqual([w.row.id, w.row.depth, w.row.text, w.row.type, w.row.rev], [done.id, 1, '发了', { kind: 'response', answer: 'done', withdrawn: true }, 2], 'where it is, its words, struck through');
  const p = readPanel(n.s, day(8, 16));
  assert.ok(!p.closed.some((i) => i.title === '给老王报价'), 'no longer done');
  assert.deepEqual([p.later.find((i) => i.title === '给老王报价')?.back, p.later.find((i) => i.title === '给老王报价')?.mine], ['2026-12-11', a.rows[1]!.id], 'put off again, as the answer before it says');
  assert.deepEqual(withdrawItem(n.s, { item: n.ids.quote, response: done.id }, day(8, 17)), { ok: false, reason: 'changed' }, 'once');
});

test('step 23: the days 晚点 offers: tomorrow, the day after, and next Monday when it is neither; across a month and a year', async () => {
  const { laterDays, addDays, ANSWER_WORDS } = await import('../src/renderer/panel.ts');
  const say = (today: string) => laterDays(today).map((d) => `${d.word} ${d.day}`);
  assert.deepEqual(say('2026-12-09'), ['明天 2026-12-10', '后天 2026-12-11', '下周一 2026-12-14'], 'a Wednesday');
  assert.deepEqual(say('2026-12-12'), ['明天 2026-12-13', '后天 2026-12-14'], 'a Saturday: Monday is the day after');
  assert.deepEqual(say('2026-12-13'), ['明天 2026-12-14', '后天 2026-12-15'], 'a Sunday: Monday is tomorrow');
  assert.deepEqual(say('2026-12-14'), ['明天 2026-12-15', '后天 2026-12-16', '下周一 2026-12-21'], 'a Monday: the next one');
  assert.deepEqual(say('2026-12-31'), ['明天 2027-01-01', '后天 2027-01-02', '下周一 2027-01-04']);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.deepEqual(Object.values(ANSWER_WORDS), ['办完了', '晚点办', '不办了', '非事项', '还没完']);
});

test('the panel comes and goes on an ease-out: fast at first, slowing into its place, never past it (found in 0.18.3: the spring went past and the page showed under the bar)', async () => {
  const { ease } = await import('../src/renderer/panel.ts');
  const xs = Array.from({ length: 101 }, (_, i) => ease(i / 100));
  assert.equal(xs[0], 0);
  assert.equal(xs[100], 1, 'exactly there at the end');
  assert.ok(xs[25]! > 0.6, `more than half the way in the first quarter of the time (${xs[25]})`);
  for (let i = 1; i <= 100; i++) assert.ok(xs[i]! >= xs[i - 1]! && xs[i]! <= 1, 'only forward, never past its place');
  assert.ok(xs[90]! > 0.998, `all but settled well before the end: within half a pixel of a 450px slide (${xs[90]})`);
  // Decided after trying perf-feel (2026-12-13): the quartic was a third of the way there in the first tenth, and read as stiff.
  assert.ok(xs[10]! < 0.3, `not most of the way at the very start (${xs[10]})`);
});

test('step 25b: an item\'s blocks, more than two, show the first and the last until opened', async () => {
  const { shownBlocks } = await import('../src/renderer/panel.ts');
  assert.deepEqual(shownBlocks([], false), { rows: [], hidden: 0 });
  assert.deepEqual(shownBlocks(['a', 'b'], false), { rows: ['a', 'b'], hidden: 0 }, 'two: both, nothing to open');
  assert.deepEqual(shownBlocks(['a', 'b', 'c'], false), { rows: ['a', 'c'], hidden: 1 });
  assert.deepEqual(shownBlocks(['a', 'b', 'c', 'd', 'e'], false), { rows: ['a', 'e'], hidden: 3 });
  assert.deepEqual(shownBlocks(['a', 'b', 'c', 'd', 'e'], true), { rows: ['a', 'b', 'c', 'd', 'e'], hidden: 0 }, 'opened: all of them');
});
