// The day rail (step 18c's review): which days the page has, by the day
// headers' rule, grouped by month, and the calendar's arithmetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text } from '@wastebook/core';
import { dayStarts } from '../src/page.ts';
import { MAX_TICKS, monthsOf, tickRange } from '../src/renderer/rail.ts';
import { dayName, daysInMonth, weekdayOf } from '../src/renderer/clock.ts';

const shanghai = (m: number, d: number, h: number, min = 0) => Date.UTC(2026, m - 1, d, h - 8, min);

test('the days the page has: where each starts on the page\'s line of days, top to bottom, by the day headers\' rule, in the zone set', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'wb-')), 'rail.db'));
  const a = store.add(text('五号上午'), { now: shanghai(12, 5, 9) });
  store.add(text('五号下午'), { now: shanghai(12, 5, 15) });
  store.add(text('五号的子块，七号写的'), { parent: a.id, now: shanghai(12, 7, 9) }); // a child: stays with its parent's day
  const late = store.add(text('五号深夜'), { now: shanghai(12, 5, 23, 30) });
  const six = store.add(text('六号'), { now: shanghai(12, 6, 8) });
  const gone = store.add(text('删掉的七号'), { now: shanghai(12, 7, 8) });
  store.delete(gone.id, gone.rev);
  const seven = store.add(text('七号'), { now: shanghai(12, 7, 10) });
  assert.deepEqual(dayStarts(store, 'Asia/Shanghai'), [
    { day: '2026-12-05', id: a.id }, { day: '2026-12-06', id: six.id }, { day: '2026-12-07', id: seven.id },
  ]);
  // In London, 23:30 on the 5th in Shanghai is still the 5th; 08:00 on the 6th is midnight, the 6th.
  assert.deepEqual(dayStarts(store, 'Europe/London').map((d) => d.day), ['2026-12-05', '2026-12-06', '2026-12-07']);
  // In New York, everything written before 13:00 Shanghai falls on the day before.
  assert.deepEqual(dayStarts(store, 'America/New_York').map((d) => d.day), ['2026-12-04', '2026-12-05', '2026-12-06']);
  // A block moved below a later day: off the page's line of days, so its day
  // is not listed again (it was, before 0.18.3's fix: a header split the day
  // below in two). Its own day is still listed where that day starts.
  store.move(late.id, late.rev, { after: seven.id });
  assert.deepEqual(dayStarts(store, 'Asia/Shanghai'), [
    { day: '2026-12-05', id: a.id }, { day: '2026-12-06', id: six.id }, { day: '2026-12-07', id: seven.id },
  ]);
  // Written on the 8th into the middle of the 6th: the 6th stays one day, and the 8th, with no block on the line, is not listed.
  const eight = store.add(text('八号写的，插在六号中间'), { after: six.id, now: shanghai(12, 8, 9) });
  store.add(text('六号下午'), { after: eight.id, now: shanghai(12, 6, 15) });
  assert.deepEqual(dayStarts(store, 'Asia/Shanghai').map((d) => d.day), ['2026-12-05', '2026-12-06', '2026-12-07']);
  store.close();
});

test('a quarter hour at a time: every moment gets the day it really falls on, in zones with half and quarter hour offsets too', () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), 'wb-')), 'rail.db'));
  // Around local midnight in Kathmandu (UTC+5:45) and India (UTC+5:30): one block a minute.
  const start = Date.UTC(2026, 11, 5, 17, 50);
  for (let i = 0; i < 60; i++) store.add(text(`第 ${i} 分`), { now: start + i * 60_000 });
  for (const zone of ['Asia/Kathmandu', 'Asia/Kolkata', 'America/St_Johns']) {
    const starts = dayStarts(store, zone);
    const rows = store.topTimes();
    // By hand: a new day wherever the day changes.
    const want: string[] = [];
    let last = '';
    for (const r of rows) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(r.createdAt);
      if (day !== last) want.push(day);
      last = day;
    }
    assert.deepEqual(starts.map((d) => d.day), want, zone);
  }
  store.close();
});

test('months for the calendar: in page order, each day once, where it first comes', () => {
  const d = (day: string) => ({ day, id: `id-${day}` });
  assert.deepEqual(monthsOf([d('2026-10-03'), d('2026-10-20'), d('2026-11-05'), d('2026-10-20'), d('2026-12-01')]), [
    { month: '2026-10', days: [d('2026-10-03'), d('2026-10-20')] },
    { month: '2026-11', days: [d('2026-11-05')] },
    { month: '2026-12', days: [d('2026-12-01')] },
  ]);
  assert.deepEqual(monthsOf([]), []);
});

test('the rail shows at most MAX_TICKS month marks, around the month being read', () => {
  assert.deepEqual(tickRange(5, 4), [0, 5]);
  assert.deepEqual(tickRange(100, 99), [100 - MAX_TICKS, 100]);
  assert.deepEqual(tickRange(100, 0), [0, MAX_TICKS]);
  assert.deepEqual(tickRange(100, 50), [50 - MAX_TICKS / 2, 50 + MAX_TICKS / 2]);
});

test('calendar arithmetic: weekday (Monday first), month length, the name of a day', () => {
  assert.equal(weekdayOf('2026-12-07'), 0, 'a Monday');
  assert.equal(weekdayOf('2026-03-01'), 6, 'a Sunday');
  assert.equal(daysInMonth('2024-02'), 29);
  assert.equal(daysInMonth('2026-02'), 28);
  assert.equal(daysInMonth('2026-12'), 31);
  assert.equal(dayName('2026-12-07'), '12月7日 周一');
  assert.equal(dayName('2026-03-01'), '3月1日 周日');
});
