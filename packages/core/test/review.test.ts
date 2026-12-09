// Step 20 (ADR 0004 decision 3): a review is handed in whole. `checkReview`
// says what the panel would become and every problem, writing nothing;
// `handIn` writes it as the next version or writes nothing; `goBack` makes
// the panel look as an earlier version did, as one more version. The user's
// answers (responses, step 19) win over the AI unless it points at something
// they wrote after answering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, uuidv7, checkReview, handIn, goBack, answers, shown, sinceSeen, versions, lastLseq, ReviewError, type HandIn, type Answer } from '../src/index.ts';

const T0 = Date.UTC(2026, 11, 7, 2);
const at = (min: number) => T0 + min * 60_000;

/** A few days of notes, and the panel's newest version number and how far the notes go. */
function notes() {
  const s = new Store(':memory:');
  const quote = s.add(text('答应老王周五前把报价发过去'), { now: at(0) });
  const wait = s.add(text('财务说数要等周四'), { parent: quote.id, now: at(1) });
  const lease = s.add(text('房东问续租的事，下周回他'), { now: at(2) });
  const sent = s.add(text('报价发给老王了'), { now: at(3) });
  const hike = s.add(text('周末去爬山？'), { now: at(4) });
  return { s, quote, wait, lease, sent, hike };
}
const top = (s: Store) => versions(s)[0]?.n ?? 0;
const count = (s: Store, table: string) => (s.db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c;

/** The user presses something on the panel about item `item` (what step 23 will write). */
function answer(s: Store, item: string, start: string, a: Answer, now: number, day?: string) {
  const ib = s.add(text('…'), { kind: 'item', props: { item, start }, now });
  return s.add(text(''), { parent: ib.id, kind: 'response', props: day ? { answer: a, day } : { answer: a }, now });
}

/** The first review: two items, each from its start block. */
function first(n = notes()) {
  const quote = uuidv7();
  const lease = uuidv7();
  handIn(n.s, {
    basedOn: 0, seen: lastLseq(n.s), opening: '报价还在等财务。',
    items: [
      { id: quote, title: '给老王报价', progress: '等财务给数', due: '2026-12-11', why: '答应了老王，有日子' },
      { id: lease, title: '回房东续租', why: '房东在等回话' },
    ],
    blocks: [
      { item: quote, block: n.quote.id, role: 'start', why: '答应的那句' },
      { item: quote, block: n.wait.id, role: 'mention', why: '卡在财务' },
      { item: lease, block: n.lease.id, role: 'start', why: '房东问的那句' },
    ],
  }, { now: at(10) });
  return { ...n, item: { quote, lease } };
}

test('the first review becomes version 1: items with their blocks, how far it read, its opening', () => {
  const { s, quote, wait, item } = first();
  const p = s.panel()!;
  assert.deepEqual([p.version.n, p.version.basedOn, p.version.seenLseq, p.version.opening], [1, null, 5, '报价还在等财务。']);
  const q = p.items.find((i) => i.id === item.quote)!;
  assert.deepEqual([q.title, q.progress, q.due, q.state, q.nextStep], ['给老王报价', '等财务给数', '2026-12-11', 'open', '']);
  assert.deepEqual(q.blocks.map((b) => [b.blockId, b.role]), [[quote.id, 'start'], [wait.id, 'mention']]);
  assert.equal(p.items.length, 2);
});

test('check writes nothing and says what would change; done writes exactly that', () => {
  const { s, sent, item } = first();
  const h: HandIn = { basedOn: 1, seen: lastLseq(s), items: [{ id: item.quote, state: 'done', progress: '发了', why: '发给老王了' }],
    blocks: [{ item: item.quote, block: sent.id, role: 'result', why: '发了的那句' }] };
  const before = [count(s, 'versions'), count(s, 'items'), count(s, 'item_blocks')];
  const r = checkReview(s, h);
  assert.deepEqual(r.problems, []);
  assert.deepEqual([r.n, r.basedOn], [2, 1]);
  assert.deepEqual([r.items[0]!.before!.state, r.items[0]!.after.state, r.items[0]!.after.title], ['open', 'done', '给老王报价'], 'only the fields given change');
  assert.deepEqual([count(s, 'versions'), count(s, 'items'), count(s, 'item_blocks')], before, 'a check writes nothing');
  handIn(s, h);
  assert.deepEqual([count(s, 'versions'), count(s, 'items'), count(s, 'item_blocks')], [2, 3, 4], 'one item row, one block row');
  const q = s.panel()!.items.find((i) => i.id === item.quote)!;
  assert.deepEqual([q.state, q.progress, q.due], ['done', '发了', '2026-12-11']);
  assert.equal(s.panel()!.items.find((i) => i.id === item.lease)!.n, 1, 'what it left alone shows as version 1 left it');
});

test('built on a version that is no longer the newest: refused, nothing written, read again', () => {
  const { s, item } = first();
  const h: HandIn = { basedOn: 1, seen: lastLseq(s), items: [{ id: item.lease, progress: '问了价', why: '房东报了价' }] };
  handIn(s, h);
  assert.throws(() => handIn(s, h), (e) => e instanceof ReviewError && e.stale && /newest version is 2, not 1/.test(e.message));
  assert.equal(top(s), 2);
  assert.throws(() => handIn(s, { ...h, basedOn: 3 }), /newest version is 2, not 3/);
  assert.throws(() => handIn(notes().s, { basedOn: 1, seen: 0 }), /no version yet/);
});

test('every problem at once, each where it is; one bad entry and nothing is written', () => {
  const { s, hike, item } = first();
  const fresh = uuidv7();
  const r = checkReview(s, {
    basedOn: 1, seen: 999,
    items: [
      { id: item.quote, why: ' ' , progress: '还在等' },                    // 0: no why
      { id: fresh, why: '新的' },                                          // 1: new, no title
      { id: item.lease, title: '回房东续租', why: '一样' },                 // 2: changes nothing
      { id: item.quote, state: 'open', why: '再说一次' },                   // 3: twice
      { id: uuidv7(), title: '爬山', due: '下周六', state: 'later' as never, why: 'x' }, // 4: due, state
      { id: 'e1', title: 'x', why: 'x' },                                  // 5: not an item id
    ],
    blocks: [
      { item: uuidv7(), block: hike.id, role: 'start', why: 'x' },        // 0: no such item
      { item: item.quote, block: uuidv7(), role: 'mention', why: 'x' },   // 1: no such block
      { item: item.quote, block: hike.id, role: 'boss' as never, why: 'x' }, // 2: role
      { item: item.lease, block: hike.id, role: null, why: 'x' },         // 3: not on it
    ],
  });
  const got = r.problems.map((p) => p.at);
  for (const want of ['seen', 'items[0]', 'items[1]', 'items[2]', 'items[3]', 'items[4]', 'items[5]', 'blocks[0]', 'blocks[1]', 'blocks[2]', 'blocks[3]']) {
    assert.ok(got.includes(want), `${want} in ${got.join(' ')}`);
  }
  assert.match(r.problems.filter((p) => p.at === 'items[4]').map((p) => p.what).join(' | '), /due: .*state: /, 'due and state, both');
  const v = count(s, 'versions');
  assert.throws(() => handIn(s, { basedOn: 1, seen: lastLseq(s), items: [{ id: item.lease, progress: '好的', why: '对' }, { id: item.quote, why: '' }] }), ReviewError);
  assert.equal(count(s, 'versions'), v, 'the good entry was not written either');
  assert.equal(count(s, 'items'), 2);
});

test('an item has one start block; one it says is done points at the block that says so', () => {
  const { s, quote, hike, sent, item } = first();
  const h = (x: Partial<HandIn>) => checkReview(s, { basedOn: 1, seen: lastLseq(s), ...x }).problems.map((p) => p.what).join(' | ');
  const hikeItem = uuidv7();
  assert.match(h({ items: [{ id: hikeItem, title: '周末爬山', why: '想去' }] }), /no start block/);
  assert.match(h({ blocks: [{ item: item.quote, block: hike.id, role: 'start', why: '也算开头' }] }), /2 start blocks/);
  assert.match(h({ blocks: [{ item: item.quote, block: quote.id, role: null, why: '不算了' }] }), /no start block/);
  assert.match(h({ items: [{ id: item.quote, state: 'done', why: '发了' }] }), /attach the block that says so/);
  assert.equal(h({ items: [{ id: item.quote, state: 'done', why: '发了' }], blocks: [{ item: item.quote, block: sent.id, role: 'result', why: '这句' }] }), '');
  assert.equal(h({ items: [{ id: item.quote, state: 'dropped', why: '不做了' }] }), '', 'dropped needs no result');
  assert.match(h({ items: [{ id: item.quote, state: 'dropped', nextStep: '再问一次', why: '不做了' }] }), /next_step: dropped leaves nothing to do/);
  assert.match(h({ items: [{ id: hikeItem, why: '想去' }] }), /needs a title.*\| .*no start block/, 'a new item with no title is still checked on');
});

test('merging: the merged one is gone and names an item that stays', () => {
  const { s, item } = first();
  const h = (x: Partial<HandIn>) => checkReview(s, { basedOn: 1, seen: lastLseq(s), ...x }).problems.map((p) => p.what).join(' | ');
  assert.match(h({ items: [{ id: item.lease, mergedInto: item.quote, why: '同一件' }] }), /give state gone too/);
  assert.match(h({ items: [{ id: item.lease, state: 'gone', mergedInto: item.lease, why: '同一件' }] }), /not this one/);
  assert.match(h({ items: [{ id: item.lease, state: 'gone', mergedInto: uuidv7(), why: '同一件' }] }), /an item on the panel/);
  assert.match(h({ items: [{ id: item.lease, state: 'gone', mergedInto: item.quote, why: '同一件' }, { id: item.quote, state: 'gone', why: '也拿掉' }] }), /not gone/);
  handIn(s, { basedOn: 1, seen: lastLseq(s), items: [{ id: item.lease, state: 'gone', mergedInto: item.quote, why: '同一件' }] });
  assert.deepEqual(s.panel()!.items.map((i) => i.id), [item.quote], 'gone is off the panel');
  assert.match(checkReview(s, { basedOn: 2, seen: lastLseq(s), blocks: [{ item: item.lease, block: s.ids()[0]!, role: 'mention', why: 'x' }] }).problems[0]!.what, /is gone/);
});

test("the user's answer wins, unless the review points at something they wrote after it", () => {
  const { s, quote, lease, item } = first();
  const said = (a: Answer, day?: string) => answer(s, item.quote, quote.id, a, at(20), day);
  const check = (change: Partial<NonNullable<HandIn['items']>[number]>, blocks: HandIn['blocks'] = []) =>
    checkReview(s, { basedOn: top(s), seen: lastLseq(s), items: [{ id: item.quote, why: 'AI 觉得', ...change }], blocks });
  const problems = (change: Parameters<typeof check>[0], blocks?: HandIn['blocks']) => check(change, blocks).problems.map((p) => p.what).join(' | ');

  const r = said('done');
  const later = s.add(text('老王说价格要重报'), { now: at(30) });
  const result = s.add(text('又发了一版'), { now: at(31) });
  assert.equal(shown(s, 1).items.get(item.quote)!.state, 'done', 'an answer version 1 had not read sets the state');
  assert.match(problems({ state: 'open' }), /answered on the panel .*state stays done/);
  assert.match(problems({ state: 'dropped' }), /state stays done/);
  assert.equal(problems({ state: 'open' }, [{ item: item.quote, block: later.id, role: 'mention', why: '要重报' }]), '', 'a newer word of theirs reopens it');
  assert.match(problems({ state: 'open' }, [{ item: item.quote, block: lease.id, role: 'mention', why: '旧的' }]), /state stays done/, 'an older block is no reason');
  assert.equal(check({ progress: '发了' }).items[0]!.after.state, 'done', 'a row written for something else carries the answer');
  s.delete(r.id, 1);
  assert.equal(problems({ state: 'dropped' }), '', 'a deleted answer says nothing');

  said('not_done');
  assert.match(problems({ state: 'done' }, [{ item: item.quote, block: lease.id, role: 'result', why: '旧的' }]), /stays open/);
  assert.equal(problems({ state: 'done' }, [{ item: item.quote, block: result.id, role: 'result', why: '新发的' }]), '');

  said('later', '2026-12-20');
  assert.match(problems({ state: 'dropped' }), /stays open/);
  said('drop');
  assert.match(problems({ state: 'open' }), /stays dropped/);
  said('not_item');
  assert.equal(shown(s, 1).items.get(item.quote)!.state, 'gone');
  assert.match(problems({ state: 'open' }), /stays gone/);
  assert.equal(answers(s).get(item.quote)!.answer, 'not_item', 'the newest answer counts');
  assert.equal(problems({ state: 'gone', mergedInto: item.lease }), '', 'merging carries the answers along');

  handIn(s, { basedOn: 1, seen: lastLseq(s), items: [{ id: item.quote, progress: '不算事', why: '用户说不是事项' }] });
  const v2 = shown(s, 2);
  assert.deepEqual([v2.items.get(item.quote)!.state, v2.ruling.size], ['gone', 0], 'once a version has read the answer, its row holds it');
  // The answer still holds for every version after: only the user's newer words let a review go against it.
  assert.match(problems({ state: 'open' }), /stays gone/, 'a version that read the answer may not go against it either');
  handIn(s, { basedOn: 2, seen: lastLseq(s), items: [{ id: item.quote, state: 'open', why: '又说要重报' }],
    blocks: [{ item: item.quote, block: later.id, role: 'mention', why: '老王要重报' }] });
  assert.equal(problems({ state: 'dropped' }), '', 'their newer words, attached in an earlier version, still count');
});

test('going back: one more version that shows what the earlier one showed, and reads again from where it had', () => {
  const { s, quote, sent, hike, lease, item } = first();
  const v1 = JSON.stringify(s.panel(1)!.items.map(({ n: _n, why: _w, blocks, ...i }) => ({ ...i, blocks: blocks.map((b) => [b.blockId, b.role]) })));
  const seen1 = s.panel(1)!.version.seenLseq;
  const hikeItem = uuidv7();
  handIn(s, { basedOn: 1, seen: lastLseq(s), opening: '乱了', items: [
    { id: item.quote, state: 'done', title: '报价（乱了）', why: '看错了' },
    { id: item.lease, state: 'gone', mergedInto: item.quote, why: '看错了' },
    { id: hikeItem, title: '爬山', why: '看错了' },
  ], blocks: [{ item: item.quote, block: sent.id, role: 'result', why: '看错了' }, { item: hikeItem, block: hike.id, role: 'start', why: '看错了' }] });
  s.add(text('又写了一句'));
  const r = goBack(s, 1, { agent: 'test' });
  assert.deepEqual([r.n, r.undoes, r.seen], [3, 2, seen1]);
  const p = s.panel()!;
  assert.deepEqual([p.version.n, p.version.undoes, p.version.seenLseq, p.version.opening, p.version.agent], [3, 2, seen1, '报价还在等财务。', 'test']);
  assert.equal(JSON.stringify(p.items.map(({ n: _n, why: _w, blocks, ...i }) => ({ ...i, blocks: blocks.map((b) => [b.blockId, b.role]) }))), v1);
  assert.equal(s.panel(2)!.items.length, 2, 'version 2 is still there, as it was');
  assert.ok(p.items.every((i) => i.n === 1 || i.why === 'back to version 1'));
  answer(s, item.quote, quote.id, 'done', at(40));
  goBack(s, 0);
  assert.deepEqual(s.panel()!.items, [], 'back to before the first: an empty panel');
  assert.equal(shown(s, 4).items.get(item.quote)!.state, 'gone', 'an answer does not bring back an item that is off the panel');
  assert.throws(() => goBack(s, 4), /a version from 0 to 3/);
  assert.throws(() => goBack(new Store(':memory:'), 0), /no version to go back from/);
  handIn(s, { basedOn: 4, seen: 0, items: [{ id: item.lease, title: '回房东续租', state: 'open', why: '重新整理' }],
    blocks: [{ item: item.lease, block: lease.id, role: 'start', why: '房东那句' }] });
  assert.equal(s.panel()!.items.length, 1, 'a gone item can come back');
});

test('what a review reads (step 21): the blocks that changed after it last read, what they refer to, and the items that touches', () => {
  const { s, quote, wait, lease, sent, hike, item } = first();
  const tmp = s.add(text('先删后恢复'), { now: at(40) });
  s.delete(tmp.id, 1, at(41));
  const seen = lastLseq(s);
  const quiet = s.add(text('一句无关的话'), { now: at(50) });
  const under = s.add(text('老王嫌贵，要重报'), { parent: quote.id, now: at(51) }); // new under an item's start block
  s.edit(hike.id, 1, text('周末去爬山？约了小李'), at(52));
  s.move(sent.id, 1, { parent: hike.id }, at(53));
  s.fold(lease.id, true, at(54)); // folding is the window's, not a change
  const gone = s.add(text('写错了'), { now: at(55) });
  s.delete(gone.id, 1, at(56)); // made and deleted since: nothing to read
  s.delete(wait.id, 1, at(57)); // an item's mention, deleted
  const refers = s.add({ v: 1, runs: [{ t: '回头看 ' }, { t: '房东问续租', r: lease.id }] }, { now: at(58) });
  s.restore(tmp.id, 2, at(60));
  const ib = s.add(text('回房东续租'), { kind: 'item', props: { item: item.lease, start: lease.id }, now: at(61) });

  const r = sinceSeen(s, seen, 1);
  assert.deepEqual(Object.fromEntries([...r.changed].map(([id, h]) => [s.get(id)!.content.runs.map((x) => x.t).join(''), h])), {
    '一句无关的话': 'new', '老王嫌贵，要重报': 'new', '周末去爬山？约了小李': 'changed', '报价发给老王了': 'moved',
    '财务说数要等周四': 'deleted', '回头看 房东问续租': 'new', '先删后恢复': 'restored', '回房东续租': 'new',
  });
  assert.ok(!r.changed.has(gone.id) && !r.changed.has(lease.id), 'made-and-deleted, and folded, are left out');
  assert.deepEqual(r.referred, [lease.id], 'the older block a new one refers to');
  assert.deepEqual([...r.touched].sort(), [item.lease, item.quote].sort(), 'quote: a block under its start, and its deleted mention; lease: referred to, and an item block');
  void quiet; void under; void refers; void ib;

  // Nothing since: nothing to read, nothing touched.
  const none = sinceSeen(s, lastLseq(s), 1);
  assert.deepEqual([none.changed.size, none.referred.length, none.touched.size], [0, 0, 0]);
  // Each way of touching an item, alone.
  const alone = (write: () => void) => { const m = lastLseq(s); write(); return [...sinceSeen(s, m, 1).touched]; };
  assert.deepEqual(alone(() => s.add(text('财务又说了一句'), { parent: quote.id })), [item.quote], 'something new under its block');
  assert.deepEqual(alone(() => s.add(text('回房东续租'), { kind: 'item', props: { item: item.lease, start: lease.id } })), [item.lease], 'an item block for it');
  assert.deepEqual(alone(() => s.add({ v: 1, runs: [{ t: '答应老王', r: quote.id }] })), [item.quote], 'its block referred to');
  assert.deepEqual(alone(() => s.edit(quote.id, 1, text('答应老王周五前把报价发过去（改过）'))), [item.quote], 'its block changed');
  assert.deepEqual(alone(() => s.add(text('无关'))), [], 'nothing of it');

  // Out of sight: under a block deleted since, nothing is read but the deleted block.
  const parent = s.add(text('一整段'), { now: at(70) });
  const mark = lastLseq(s);
  s.add(text('段里新写的'), { parent: parent.id, now: at(71) });
  s.delete(parent.id, 1, at(72));
  assert.deepEqual([...sinceSeen(s, mark, 1).changed.values()], ['deleted']);
});

// Step 25, second round (decided 2026-12-09): a block a review passed over is
// never read again unless it changes (decision 9), so a hand-in that gives
// `unrelated` (wb always does) must account for every block it read.
test('every block a review read is on an item or named unrelated; only what changed since the version it builds on counts', () => {
  const n = notes();
  const item = uuidv7();
  const h = (x: Partial<HandIn>): HandIn => ({ basedOn: top(n.s), seen: lastLseq(n.s), ...x });
  const start = { items: [{ id: item, title: '给老王报价', why: '答应了' }], blocks: [{ item, block: n.quote.id, role: 'start' as const, why: '原话' }] };

  const missing = checkReview(n.s, h({ ...start, unrelated: [] })).problems;
  assert.deepEqual(missing.map((p) => p.at), ['unrelated']);
  for (const b of [n.wait, n.lease, n.sent, n.hike]) assert.match(missing[0]!.what, new RegExp(b.id), 'each block it passed over is named');
  assert.match(missing[0]!.what, /^4 blocks it read are on no item/);
  assert.equal(checkReview(n.s, h(start)).problems.length, 0, 'without unrelated nothing is counted (fixtures; wb always gives it)');

  const whole = { ...start, blocks: [...start.blocks, { item, block: n.wait.id, role: 'mention' as const, why: '等财务' }], unrelated: [n.lease.id, n.sent.id, n.hike.id] };
  assert.deepEqual(checkReview(n.s, h(whole)).problems, []);
  assert.deepEqual(checkReview(n.s, h({ ...whole, unrelated: [...whole.unrelated, n.wait.id] })).problems.map((p) => [p.at, /is on .*: not unrelated/.test(p.what)]),
    [['unrelated[3]', true]], 'a block on an item is not unrelated too');
  assert.deepEqual(checkReview(n.s, h({ ...whole, unrelated: ['nope'] })).problems.map((p) => p.at), ['unrelated[0]', 'unrelated']);
  handIn(n.s, h(whole));

  // The next review: only what was written, changed or restored since. Empty
  // blocks, and the user's words under an item block, need nothing.
  n.s.add(text(''), { now: at(20) });
  const ib = n.s.add(text('给老王报价'), { kind: 'item', props: { item, start: n.quote.id }, now: at(21) });
  n.s.add(text('老王说下周也行'), { parent: ib.id, now: at(22) });
  assert.deepEqual(checkReview(n.s, h({ unrelated: [] })).problems, []);
  const hike = n.s.get(n.hike.id)!;
  n.s.update(hike.id, hike.rev, { content: text('周末去爬山，叫上小周') });
  const fresh = n.s.add(text('下午取快递'), { now: at(23) });
  assert.match(checkReview(n.s, h({ unrelated: [] })).problems[0]!.what, new RegExp(`^2 blocks .*${hike.id}, ${fresh.id}`), 'an old block edited counts again');
  assert.match(checkReview(n.s, h({ unrelated: [], seen: lastLseq(n.s) - 1 })).problems[0]!.what, new RegExp(`^1 block .*${hike.id}\\.`), 'only up to the op it read');
});
