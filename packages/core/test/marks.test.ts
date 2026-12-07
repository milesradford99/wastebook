// Inline formatting (step 16d): a run of a block's content carries its marks.
// Content has one stored form, and the words (plain_text, search) never hold
// a marker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, ContentError, normalize, plainText, hasMarks, text, type Content } from '../src/index.ts';

const c = (...runs: Content['runs']): Content => ({ v: 1, runs });

test('content has one form: no empty runs, neighbours with the same marks joined, marks in a fixed order', () => {
  assert.deepEqual(normalize(c({ t: '今天' }, { t: '' }, { t: '很', m: ['b'] }, { t: '重要', m: ['b'] }, { t: '。', m: [] })),
    c({ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '。' }));
  assert.deepEqual(normalize(c({ t: 'x', m: ['code', 'i', 'b'] })), c({ t: 'x', m: ['b', 'i', 'code'] }));
  assert.deepEqual(normalize(text('plain')), text('plain'), 'content from before step 16d is already in this form');
  assert.deepEqual(normalize(c()), text(''));
});

test('anything else is refused', () => {
  for (const bad of [null, [], { v: 2, runs: [] }, { v: 1 }, { v: 1, runs: [], x: 1 }, c({ t: 'x', m: ['u'] } as never),
    c({ t: 1 } as never), c({ t: 'x', m: 'b' } as never), c({ t: 'x', href: 'y' } as never)]) {
    assert.throws(() => normalize(bad), ContentError, JSON.stringify(bad));
  }
});

test('a block keeps its marks; its words, search and plain_text have none', () => {
  const s = new Store(':memory:');
  const b = s.add(c({ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，看 ' }, { t: 'ADR 0001', m: ['code'] }));
  assert.deepEqual(s.get(b.id)!.content, c({ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，看 ' }, { t: 'ADR 0001', m: ['code'] }));
  assert.equal(plainText(s.get(b.id)!.content), '今天很重要，看 ADR 0001');
  assert.equal((s.db.prepare('SELECT plain_text FROM blocks WHERE id = ?').get(b.id) as { plain_text: string }).plain_text, '今天很重要，看 ADR 0001');
  assert.deepEqual(s.search('很重要', 10).map((x) => x.id), [b.id]);
  assert.deepEqual(s.search('**', 10), []);
  assert.ok(hasMarks(s.get(b.id)!.content));
});

test('marking a stretch is an edit like any other: one update op, rev + 1, stored in its one form', () => {
  const s = new Store(':memory:');
  const b = s.add(text('今天很重要'));
  const e = s.edit(b.id, 1, c({ t: '今天' }, { t: '很', m: ['b'] }, { t: '重要', m: ['b'] }));
  assert.equal(e.rev, 2);
  const op = s.changesSince(0, 10).at(-1)!;
  assert.deepEqual([op.kind, op.patch], ['update', { content: c({ t: '今天' }, { t: '很重要', m: ['b'] }) }]);
  assert.throws(() => s.edit(b.id, 2, c({ t: 'x', m: ['u'] } as never)), ContentError);
  assert.equal(s.get(b.id)!.rev, 2, 'nothing written');
});
