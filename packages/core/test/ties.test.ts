// Steps 24 and 25 (ADR 0004 decisions 4, 6, 7): what the user says on an item
// from the panel (写一句) and with the buttons on a block (算进…, 不属于这件,
// 另起事项) goes into the notes as blocks under an item block; the panel is
// laid over with what those blocks say, and no review may go against them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, plainText, uuidv7, handIn, checkReview, lastLseq, shown, respond, RespondError, comment, addToItem, notPart, newItem, ties, NOT_PART, versions, type HandIn } from '../src/index.ts';

const day = (d: number, h = 10) => Date.UTC(2026, 11, d, h - 8); // 2026-12-d h:00 in Shanghai

function notes() {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai');
  const quote = s.add(text('跟老王说了，周五前给他报价'), { now: day(1) });
  const money = s.add(text('财务说周三给数'), { now: day(1, 11) });
  const lunch = s.add(text('中午吃了面'), { now: day(2) });
  const ids = { quote: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [{ id: ids.quote, title: '给老王报价', progress: '等财务给数', why: '答应了' }],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' },
      { item: ids.quote, block: lunch.id, role: 'mention', why: '看错了' },
    ],
  }, { now: day(2, 12) });
  return { s, ids, quote, money, lunch };
}
const top = (s: Store) => versions(s)[0]?.n ?? 0;
const role = (s: Store, item: string, block: string) => shown(s, top(s)).blocks.get(`${item} ${block}`) ?? null;
const review = (s: Store, h: Omit<HandIn, 'basedOn' | 'seen'>) => checkReview(s, { basedOn: top(s), seen: lastLseq(s), ...h }).problems.map((p) => p.what);

test('写一句: the words under the item block at the bottom, trimmed; empty is refused, nothing written', () => {
  const { s, ids } = notes();
  const a = comment(s, { item: ids.quote, words: '  老王说下周也行 ' }, day(3));
  assert.equal(a.made, true);
  assert.deepEqual(s.tail(1).map((b) => b.id), [a.itemBlock.id]);
  assert.deepEqual([a.block.parentId, a.block.kind, plainText(a.block.content)], [a.itemBlock.id, 'text', '老王说下周也行']);
  const b = comment(s, { item: ids.quote, words: '再问一次' }, day(3, 11));
  assert.equal(b.itemBlock.id, a.itemBlock.id, 'the same item again: under the same item block');
  const before = lastLseq(s);
  assert.throws(() => comment(s, { item: ids.quote, words: '   ' }), (e) => e instanceof RespondError && e.reason === 'words');
  assert.throws(() => comment(s, { item: uuidv7(), words: '哪件' }), (e) => e instanceof RespondError && e.reason === 'gone');
  assert.equal(lastLseq(s), before, 'nothing written');
});

test('算进…: a block that is only a reference; the panel has it on the item at once, and a review may not take it off', () => {
  const { s, ids, money } = notes();
  assert.equal(role(s, ids.quote, money.id), null);
  const r = addToItem(s, { item: ids.quote, block: money.id }, day(3));
  assert.deepEqual(r.block.content, { v: 1, runs: [{ t: '财务说周三给数', r: money.id }] }, 'a reference, with the words a reference shows');
  assert.equal(role(s, ids.quote, money.id), 'mention', 'on the item at once');
  assert.throws(() => addToItem(s, { item: ids.quote, block: money.id }), (e) => e instanceof RespondError && e.reason === 'changed', 'already on it');
  assert.match(review(s, { blocks: [{ item: ids.quote, block: money.id, role: null, why: '无关' }] }).join(), /put .* on .* \(Add to item\)/);
  assert.deepEqual(review(s, { blocks: [{ item: ids.quote, block: money.id, role: 'result', why: '给了数' }] }), [], 'another role is fine');
  // Deleted, it no longer says so.
  s.delete(r.block.id, s.get(r.block.id)!.rev);
  assert.equal(role(s, ids.quote, money.id), null);
});

test('不属于这件: a reference, then the words; the panel takes it off at once, and a review may not put it back', () => {
  const { s, ids, quote, lunch, money } = notes();
  assert.equal(role(s, ids.quote, lunch.id), 'mention');
  const r = notPart(s, { item: ids.quote, block: lunch.id }, day(3));
  assert.deepEqual(r.block.content.runs, [{ t: '中午吃了面', r: lunch.id }, { t: ` ${NOT_PART}` }]);
  assert.equal(role(s, ids.quote, lunch.id), null, 'off at once');
  assert.match(review(s, { blocks: [{ item: ids.quote, block: lunch.id, role: 'mention', why: '又看了' }] }).join(), /not part of/);
  assert.throws(() => notPart(s, { item: ids.quote, block: money.id }), (e) => e instanceof RespondError && e.reason === 'block', 'not on it');
  assert.throws(() => notPart(s, { item: ids.quote, block: quote.id }), (e) => e instanceof RespondError && e.reason === 'block', 'its start: that is 非事项');
  // The newest word counts: put back on with 算进…
  addToItem(s, { item: ids.quote, block: lunch.id }, day(4));
  assert.equal(role(s, ids.quote, lunch.id), 'mention');
  assert.equal(ties(s).notPart.get(ids.quote)?.has(lunch.id) ?? false, false);
});

test('their shape is what counts: edited into other words, the block is a comment', () => {
  const { s, ids, money } = notes();
  const r = addToItem(s, { item: ids.quote, block: money.id }, day(3));
  s.update(r.block.id, r.block.rev, { content: { v: 1, runs: [{ t: '财务说周三给数', r: money.id }, { t: ' 这个要看' }] } });
  assert.equal(role(s, ids.quote, money.id), null);
});

test('另起事项: an item the panel shows at once, untitled, from that block; a review must title it and keep its start', () => {
  const { s, money, lunch } = notes();
  const { itemBlock } = newItem(s, { block: money.id }, day(3));
  const item = itemBlock.props.item!;
  assert.deepEqual([itemBlock.kind, itemBlock.props.start, plainText(itemBlock.content), itemBlock.parentId], ['item', money.id, '', null]);
  const p = shown(s, top(s));
  assert.deepEqual(p.items.get(item), { title: '', progress: '', due: null, state: 'open', nextStep: '', mergedInto: null });
  assert.equal(p.blocks.get(`${item} ${money.id}`), 'start');
  // It can be answered and written on, as any item on the panel.
  assert.equal(comment(s, { item, words: '先问财务' }, day(3, 11)).itemBlock.id, itemBlock.id);

  assert.match(review(s, { items: [{ id: item, progress: '等财务', why: '你起的' }] }).join(), /title: the user started/);
  assert.match(review(s, { items: [{ id: item, title: '要数', why: '…' }], blocks: [{ item, block: money.id, role: 'mention', why: '…' }] }).join(), /stays its start/);
  assert.match(review(s, { items: [{ id: item, title: '要数', why: '…' }], blocks: [{ item, block: lunch.id, role: 'start', why: '…' }] }).join(), /2 start blocks/);
  assert.match(review(s, { items: [{ id: item, state: 'gone', title: '要数', why: '不是事' }] }).join(), /not gone unless/);
  assert.deepEqual(review(s, { items: [{ id: item, title: '问财务要数', why: '你起的' }] }), []);
  assert.deepEqual(review(s, { items: [{ id: item, title: '问财务要数', why: '你起的' }], blocks: [{ item, block: money.id, role: 'start', why: '你起的' }] }), [], 'saying its start again is fine');
  handIn(s, { basedOn: top(s), seen: lastLseq(s), items: [{ id: item, title: '问财务要数', why: '你起的' }] }, { now: day(3, 12) });
  assert.equal(shown(s, top(s)).items.get(item)?.title, '问财务要数');
  assert.equal(role(s, item, money.id), 'start', 'still started there, read from the notes');
  // An answer made after the panel had the item does not start one.
  const r = respond(s, { item, answer: 'done' }, day(4));
  assert.equal(r.made, false, 'under the item block still at the bottom');
  assert.equal(ties(s).started.get(item), money.id);
});

test('an item block an answer made is not one the user started', () => {
  const { s, ids } = notes();
  respond(s, { item: ids.quote, answer: 'drop' }, day(3));
  assert.equal(ties(s).started.size, 0);
});

test('a block a button cannot be pressed on: deleted, an item block, a response', () => {
  const { s, ids, money } = notes();
  const r = respond(s, { item: ids.quote, answer: 'later', day: '2026-12-20' }, day(3));
  for (const block of [r.itemBlock.id, r.response.id]) {
    assert.throws(() => newItem(s, { block }), (e) => e instanceof RespondError && e.reason === 'block');
    assert.throws(() => addToItem(s, { item: ids.quote, block }), (e) => e instanceof RespondError && e.reason === 'block');
  }
  s.delete(money.id, money.rev);
  assert.throws(() => newItem(s, { block: money.id }), (e) => e instanceof RespondError && e.reason === 'block');
});
