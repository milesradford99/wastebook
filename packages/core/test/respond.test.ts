// Step 23 (ADR 0004 decisions 4, 5, 7): answering an item on the panel
// writes the user's words into the notes: an item block at the bottom of the
// page (its words a copy of the item's title, holding the item and where it
// started), and right under it the response. Answering the same item again
// while its item block is still the bottom of the page goes under that one.
// A response stays under its item block: taking an answer back is deleting it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, plainText, uuidv7, handIn, lastLseq, answers, shown, respond, RespondError, KindError } from '../src/index.ts';

const day = (d: number, h = 10) => Date.UTC(2026, 11, d, h - 8); // 2026-12-d h:00 in Shanghai

function notes() {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai');
  const quote = s.add(text('跟老王说了，周五前给他报价'), { now: day(1) });
  const run = s.add(text('让 Codex 拿旧库试一遍升级'), { now: day(1, 11) });
  const ran = s.add(text('Codex 跑完了'), { now: day(2) });
  const ids = { quote: uuidv7(), run: uuidv7(), gone: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [
      { id: ids.quote, title: '给老王报价', progress: '等财务给数', why: '答应了' },
      { id: ids.run, title: '旧库升级', progress: '跑完了', state: 'done', why: '跑完了' },
      { id: ids.gone, title: '不是事', progress: '', why: '…' },
    ],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' },
      { item: ids.run, block: run.id, role: 'start', why: '原话' },
      { item: ids.run, block: ran.id, role: 'result', why: '跑完了' },
      { item: ids.gone, block: ran.id, role: 'start', why: '…' },
    ],
  }, { now: day(2, 12) });
  handIn(s, { basedOn: 1, seen: lastLseq(s), items: [{ id: ids.gone, state: 'gone', why: '看错了' }] }, { now: day(2, 13) });
  return { s, ids, quote, run };
}

test('an answer: an item block at the bottom of the page, the title as its words, and the response right under it', () => {
  const { s, ids, quote } = notes();
  const r = respond(s, { item: ids.quote, answer: 'later', day: '2026-12-11' }, day(8));
  assert.equal(r.made, true, 'a new item block');
  assert.deepEqual(s.tail(1).map((b) => b.id), [r.itemBlock.id], 'at the bottom of the page');
  assert.equal(r.itemBlock.kind, 'item');
  assert.deepEqual(r.itemBlock.props, { item: ids.quote, start: quote.id });
  assert.equal(plainText(s.get(r.itemBlock.id)!.content), '给老王报价', 'its words: the item\'s title, for search and wb');
  assert.equal(r.response.parentId, r.itemBlock.id);
  assert.deepEqual([r.response.kind, r.response.props, plainText(r.response.content)], ['response', { answer: 'later', day: '2026-12-11' }, '']);
  assert.equal(answers(s).get(ids.quote)?.answer, 'later', 'read back as the item\'s newest answer');
  assert.equal(shown(s, 2).items.get(ids.quote)?.state, 'open');
});

test('the same item again: under the item block at the bottom; anything written after it, a new one', () => {
  const { s, ids } = notes();
  const first = respond(s, { item: ids.quote, answer: 'later', day: '2026-12-11' }, day(8));
  const again = respond(s, { item: ids.quote, answer: 'done' }, day(8, 11));
  assert.equal(again.made, false);
  assert.equal(again.itemBlock.id, first.itemBlock.id, 'still the bottom of the page: goes under it');
  assert.deepEqual(s.children([first.itemBlock.id]).get(first.itemBlock.id)!.map((b) => b.props.answer), ['later', 'done'], 'in the order answered');
  assert.equal(shown(s, 2).items.get(ids.quote)?.state, 'done', 'the newest answer wins');

  s.add(text('又写了一句'), { now: day(8, 12) });
  const third = respond(s, { item: ids.quote, answer: 'not_done' }, day(8, 13)); // done is closed: only not done answers it
  assert.equal(third.made, true, 'something else is at the bottom now: a new item block');
  const other = respond(s, { item: ids.run, answer: 'not_done' }, day(8, 14));
  assert.equal(other.made, true, 'the bottom one is another item\'s: a new one');
});

test('what can be answered: an item on the panel, by an answer it can take; a later day still ahead', () => {
  const { s, ids } = notes();
  const refused = (r: Parameters<typeof respond>[1], why: RespondError['reason']) => assert.throws(() => respond(s, r, day(8)), (e: unknown) => e instanceof RespondError && e.reason === why);
  refused({ item: uuidv7(), answer: 'done' }, 'gone');
  refused({ item: ids.gone, answer: 'done' }, 'gone');
  refused({ item: ids.quote, answer: 'later' }, 'day');
  refused({ item: ids.quote, answer: 'later', day: '2026-12-08' }, 'day');
  refused({ item: ids.quote, answer: 'not_done' }, 'changed');
  refused({ item: ids.run, answer: 'done' }, 'changed');
  refused({ item: ids.quote, answer: 'maybe' as 'done' }, 'answer');
  assert.equal(plainText(s.tail(1)[0]!.content), 'Codex 跑完了', 'nothing written');
  respond(s, { item: ids.run, answer: 'not_done' }, day(8));
  assert.equal(shown(s, 2).items.get(ids.run)?.state, 'open', 'not done: open again');
});

test('where it started was deleted, or a block it sits in: no item block can hold it, so no answer', () => {
  const { s, ids, quote, run } = notes();
  s.delete(quote.id, quote.rev);
  assert.throws(() => respond(s, { item: ids.quote, answer: 'done' }, day(8)), (e: unknown) => e instanceof RespondError && e.reason === 'start');
  const over = s.add(text('上面一层'), { now: day(8) });
  s.move(run.id, s.get(run.id)!.rev, { parent: over.id }, day(8));
  s.delete(over.id, over.rev);
  assert.throws(() => respond(s, { item: ids.run, answer: 'not_done' }, day(8)), (e: unknown) => e instanceof RespondError && e.reason === 'start');
});

test('a response stays under its item block: moving it anywhere else is refused; its item block moves with it', () => {
  const { s, ids } = notes();
  const a = respond(s, { item: ids.quote, answer: 'done' }, day(8));
  const b = respond(s, { item: ids.run, answer: 'not_done' }, day(8, 11));
  const other = s.add(text('别的'), { now: day(8, 12) });
  for (const to of [{ parent: null }, { after: other.id }, { parent: other.id }, { parent: b.itemBlock.id }, { after: b.response.id }]) {
    assert.throws(() => s.move(a.response.id, a.response.rev, to, day(9)), KindError, `refused: ${JSON.stringify(to)}`);
  }
  const sibling = s.add(text('我的评论'), { parent: a.itemBlock.id, now: day(8, 13) });
  s.move(a.response.id, a.response.rev, { after: sibling.id }, day(9)); // still under its item block
  assert.equal(s.get(a.response.id)!.parentId, a.itemBlock.id);
  s.move(a.itemBlock.id, a.itemBlock.rev, { parent: other.id }, day(9));
  assert.equal(answers(s).get(ids.quote)?.answer, 'done', 'the item block went with its response: still the answer');
});
