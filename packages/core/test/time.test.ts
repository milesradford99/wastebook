// The time zone days are counted in (step 18c): set by the user, kept on the
// space, changed only through an op; and the day a moment falls on in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, dayKey, clockTime, zoneOk } from '../src/index.ts';

test('a moment falls on the day of the zone it is read in', () => {
  const ms = Date.UTC(2026, 11, 6, 17, 30); // 17:30 in London, 01:30 the next day in Shanghai
  assert.equal(dayKey(ms, 'Europe/London'), '2026-12-06');
  assert.equal(clockTime(ms, 'Europe/London'), '17:30');
  assert.equal(dayKey(ms, 'Asia/Shanghai'), '2026-12-07');
  assert.equal(clockTime(ms, 'Asia/Shanghai'), '01:30');
  assert.equal(dayKey(ms, 'America/Los_Angeles'), '2026-12-06');
  assert.equal(clockTime(ms, 'America/Los_Angeles'), '09:30');
  // Midnight is 00, not 24.
  assert.equal(clockTime(Date.UTC(2026, 0, 1, 16, 5), 'Asia/Shanghai'), '00:05');
  // Daylight saving: New York is UTC-4 in July, UTC-5 in January.
  assert.equal(clockTime(Date.UTC(2026, 6, 1, 12), 'America/New_York'), '08:00');
  assert.equal(clockTime(Date.UTC(2026, 0, 1, 12), 'America/New_York'), '07:00');
});

test('only zone names the system knows', () => {
  for (const z of ['Asia/Shanghai', 'UTC', 'America/New_York']) assert.ok(zoneOk(z), z);
  for (const z of ['', 'Mars/Olympus', 'Asia/Shanghai; DROP TABLE', 42, null, 'x'.repeat(65)]) assert.ok(!zoneOk(z), String(z));
});

test('the space has no zone until one is set; setting it writes an op first, and setting it again to the same writes nothing', () => {
  const s = new Store(':memory:');
  assert.equal(s.timeZone(), null);
  s.add(text('一句'));
  s.setTimeZone('Asia/Shanghai', 1000);
  assert.equal(s.timeZone(), 'Asia/Shanghai');
  const ops = s.changesSince(0, 100);
  const last = ops.at(-1)!;
  assert.deepEqual([last.entity, last.entityId, last.kind, last.patch], ['space', s.spaceId, 'update', { time_zone: 'Asia/Shanghai' }]);
  s.setTimeZone('Asia/Shanghai', 2000);
  assert.equal(s.changesSince(0, 100).length, ops.length, 'no op for no change');
  s.setTimeZone('Europe/London', 3000);
  assert.equal(s.timeZone(), 'Europe/London');
  assert.throws(() => s.setTimeZone('Mars/Olympus'), /unknown zone/);
  assert.equal(s.timeZone(), 'Europe/London');
  s.close();
});

test('the space row changes only after its op: a plain UPDATE is refused', () => {
  const s = new Store(':memory:');
  assert.throws(() => s.db.prepare("UPDATE spaces SET time_zone = 'UTC'").run(), /must follow its op/);
  // Pointing at an op that is not this space's is refused too.
  s.add(text('一句'));
  const blockOp = s.changesSince(0, 10)[0]!.lseq;
  assert.throws(() => s.db.prepare("UPDATE spaces SET time_zone = 'UTC', last_op_lseq = ?").run(blockOp), /must follow its op/);
  assert.equal(s.timeZone(), null);
  s.close();
});
