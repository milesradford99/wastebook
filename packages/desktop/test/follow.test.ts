// Steps 24 and 25 in the main process (panel.ts): 写一句 and a block's
// 算进… / 不属于这件 / 另起事项 written as an answer is (`actOn`), only from
// the shapes the page may send; and both ends of an item, worked out when the
// page shows them: the items a block is on (its tag), an item's blocks (its
// item blocks' second line), and its item blocks (what the tag lists).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, uuidv7, handIn, lastLseq, respond } from '@wastebook/core';
import { actOn, followUps, itemsOf, readPanel, stories } from '../src/panel.ts';
import { WORDS_MAX } from '../src/rows.ts';

const day = (d: number, h = 10) => Date.UTC(2026, 11, d, h - 8);

function notes() {
  const s = new Store(':memory:');
  s.setTimeZone('Asia/Shanghai');
  const meet = s.add(text('周会'), { now: day(1, 9) });
  const quote = s.add(text('跟老王说了，周五前给他报价'), { parent: meet.id, now: day(1) });
  const money = s.add(text('财务说周三给数'), { now: day(2) });
  const lunch = s.add(text('中午吃了面'), { now: day(2, 12) });
  const item = uuidv7();
  handIn(s, { basedOn: 0, seen: lastLseq(s), items: [{ id: item, title: '给老王报价', progress: '等财务', why: '答应了' }],
    blocks: [{ item, block: quote.id, role: 'start', why: '原话' }, { item, block: money.id, role: 'mention', why: '数' }] }, { now: day(2, 13) });
  return { s, item, meet, quote, money, lunch };
}

test('only the four shapes reach core; anything else is refused before it', () => {
  const { s, item, lunch } = notes();
  const before = lastLseq(s);
  for (const bad of [null, 'x', {}, { act: 'comment', item, words: 1 }, { act: 'comment', item, words: 'x'.repeat(WORDS_MAX + 1) },
    { act: 'comment', item, words: 'x', extra: 1 }, { act: 'add', item, block: 'nope' }, { act: 'new', block: lunch.id, item },
    { act: 'not_part', item }, { act: 'delete', block: lunch.id }]) {
    assert.deepEqual(actOn(s, bad), { ok: false, reason: 'answer' }, JSON.stringify(bad));
  }
  assert.equal(lastLseq(s), before);
});

test('写一句 and 算进…: an item block at the bottom with the block under it, then under the same one; the panel and the tags follow', () => {
  const { s, item, lunch, money } = notes();
  const a = actOn(s, { act: 'comment', item, words: '老王说下周也行' }, day(3));
  assert.ok(a.ok);
  assert.equal(a.parent, null);
  assert.deepEqual(a.rows.map((r) => [r.depth, r.text, r.type?.kind ?? null]), [[0, '给老王报价', 'item'], [1, '老王说下周也行', null]]);
  const b = actOn(s, { act: 'add', item, block: lunch.id }, day(3, 11));
  assert.ok(b.ok);
  assert.equal(b.parent, a.rows[0]!.id, 'under the item block still at the bottom');
  assert.deepEqual(b.rows.map((r) => r.text), ['中午吃了面']);
  assert.deepEqual(readPanel(s, day(3, 12)).open[0]!.after.map((f) => f.text), ['财务说周三给数', '中午吃了面'], 'on the panel at once');
  assert.deepEqual(itemsOf(s, [lunch.id, money.id, a.rows[0]!.id]), [
    [money.id, [{ item, title: '给老王报价', follow: 1 }]],
    [lunch.id, [{ item, title: '给老王报价', follow: 1 }]],
  ]);
  assert.deepEqual(actOn(s, { act: 'add', item, block: lunch.id }), { ok: false, reason: 'changed' });
  assert.deepEqual(actOn(s, { act: 'comment', item, words: '  ' }), { ok: false, reason: 'words' });
});

test('不属于这件 takes a block off at once; 另起事项 puts an untitled item on the panel, starting there', () => {
  const { s, item, money, lunch } = notes();
  const off = actOn(s, { act: 'not_part', item, block: money.id }, day(3));
  assert.ok(off.ok);
  assert.deepEqual(off.rows.map((r) => r.text), ['给老王报价', '财务说周三给数 跟这事无关']);
  assert.deepEqual(itemsOf(s, [money.id]), []);
  const made = actOn(s, { act: 'new', block: lunch.id }, day(3, 11));
  assert.ok(made.ok);
  assert.deepEqual(made.rows.map((r) => [r.depth, r.text, r.type?.kind]), [[0, '', 'item']]);
  const p = readPanel(s, day(3, 12));
  const mine = p.open.find((i) => i.id !== item)!;
  assert.deepEqual([mine.title, mine.start?.text, mine.say, mine.can], ['', '中午吃了面', true, ['done', 'later', 'drop', 'not_item']]);
});

test('both ends: an item\'s blocks, start first; its item blocks, newest first, with what was said under each', () => {
  const { s, item, quote, money, meet } = notes();
  respond(s, { item, answer: 'later', day: '2026-12-20', words: '等财务' }, day(3));
  actOn(s, { act: 'comment', item, words: '催了一次' }, day(3, 11));
  s.add(text('别的事'), { now: day(4) });
  respond(s, { item, answer: 'done' }, day(5));
  const [st] = stories(s, [item, uuidv7()]);
  assert.deepEqual(st!.blocks.map((b) => [b.id, b.role, b.path]), [[quote.id, 'start', ['周会']], [money.id, 'mention', undefined]]);
  const f = followUps(s, item);
  assert.deepEqual(f.map((x) => x.said), [[{ answer: 'done', text: '' }], [{ answer: 'later', text: '等财务' }, { text: '催了一次' }]]);
  assert.equal(itemsOf(s, [quote.id])[0]![1][0]!.follow, 2);
  s.delete(meet.id, meet.rev);
  assert.equal(stories(s, [item])[0]!.blocks[0]!.gone, true, 'its start inside a deleted block: its last words, struck');
});
