import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, CycleError, ConflictError, text, plainText, type Block } from '../src/index.ts';

const t = (b: Block) => plainText(b.content);
function outline(s: Store): string[] {
  return s.outline(s.tail(100)).map((r) => '  '.repeat(r.depth) + t(r.block));
}

test('a block can go before another: first under a parent, or above the first line on the page', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  s.add(text('a0'), { before: a1.id });
  s.add(text('top'), { before: a.id });
  assert.deepEqual(outline(s), ['top', 'a', '  a0', '  a1']);
});

test('before lands after a deleted sibling, so restoring it keeps the order', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  s.delete(a.id, 1);
  s.add(text('new'), { before: b.id });
  s.restore(a.id, 2);
  assert.deepEqual(outline(s), ['a', 'new', 'b']);
});

test('move before another block; a block cannot go before something inside itself', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const a1 = s.add(text('a1'), { parent: a.id });
  const b = s.add(text('b'));
  s.move(b.id, 1, { before: a1.id });
  assert.deepEqual(outline(s), ['a', '  b', '  a1']);
  assert.throws(() => s.move(a.id, 1, { before: a1.id }), CycleError);
});

test('transaction: everything inside is written together, or nothing is', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  assert.throws(() => s.transaction(() => {
    s.edit(a.id, 1, text('a changed'));
    s.add(text('b'));
    throw new Error('stop');
  }), /stop/);
  assert.deepEqual(outline(s), ['a']);
  assert.equal(s.get(a.id)!.rev, 1);
  s.transaction(() => {
    s.edit(a.id, 1, text('a changed'));
    s.add(text('b'));
  });
  assert.deepEqual(outline(s), ['a changed', 'b']);
});

test('inside a transaction, a write that fails undoes only itself; the caller can carry on', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'));
  const opsBefore = s.changesSince(0, 100).length;
  s.transaction(() => {
    s.edit(a.id, 1, text('a changed'));
    assert.throws(() => s.edit(b.id, 7, text('stale')), ConflictError);
    s.add(text('c'), { after: b.id });
  });
  assert.deepEqual(outline(s), ['a changed', 'b', 'c']);
  assert.equal(s.changesSince(0, 100).length, opsBefore + 2, 'no op logged for the failed edit');
});
