// Which day, and what time, a moment is in the time zone the user set
// (step 18c), not the computer's. The same rule as core's time.ts (the page
// must not import core); test/clock.test.ts keeps the two in step. Pure: no
// DOM, so it is tested in Node.
import { W } from './lang.ts';

/** The zone days are counted in. The computer's until the settings arrive (main.ts sets it before the editor is made). */
export const clock = { zone: Intl.DateTimeFormat().resolvedOptions().timeZone };

const formats = new Map<string, Intl.DateTimeFormat>();

// The page asks again for every block each time it changes (the day headers
// and times are worked out anew): remember the answers, per zone.
const seen = new Map<string, Map<number, Record<string, string>>>();
const SEEN_MAX = 20_000;

function parts(ms: number, zone: string): Record<string, string> {
  let memo = seen.get(zone);
  if (!memo) { memo = new Map(); seen.set(zone, memo); }
  const known = memo.get(ms);
  if (known) return known;
  if (memo.size >= SEEN_MAX) memo.clear();
  const out = formatParts(ms, zone);
  memo.set(ms, out);
  return out;
}

function formatParts(ms: number, zone: string): Record<string, string> {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    formats.set(zone, f);
  }
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(ms)) out[p.type] = p.value;
  return out;
}

/** The day `ms` falls on, as YYYY-MM-DD. */
export const dayOf = (ms: number, zone = clock.zone): string => { const p = parts(ms, zone); return `${p.year}-${p.month}-${p.day}`; };

/** The time of day `ms` is, as HH:MM. */
export const timeOf = (ms: number, zone = clock.zone): string => { const p = parts(ms, zone); return `${p.hour}:${p.minute}`; };

/** The day before the day `day` (YYYY-MM-DD), as YYYY-MM-DD. Calendar arithmetic, no zone. */
function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** 今天, 昨天, or null: how day `day` is said from the moment `now`. */
export function relativeDay(day: string, now: number, zone = clock.zone): string | null {
  const today = dayOf(now, zone);
  return day === today ? W.today : day === dayBefore(today) ? W.yesterday : null;
}

/**
 * The header over a day's blocks: 12月5日 周五, with the year in front when it
 * is not this year's; and 今天 or 昨天 beside it when it is.
 */
export function dayLabel(ms: number, now = Date.now(), zone = clock.zone): { date: string; near: string | null } {
  const p = parts(ms, zone);
  const thisYear = parts(now, zone).year;
  const day = `${p.year}-${p.month}-${p.day}`;
  const date = W.withWeekday(p.year === thisYear ? W.monthDay(Number(p.month), Number(p.day)) : W.yearMonthDay(p.year!, Number(p.month), Number(p.day)), W.weekdays[weekdayOf(day)]!);
  return { date, near: relativeDay(day, now, zone) };
}

/** When a block was written, the way you would say it: 今天 09:40, 昨天 18:02, 12月5日, 2025年3月1日. */
export function whenOf(ms: number, now = Date.now(), zone = clock.zone): string {
  const p = parts(ms, zone);
  const near = relativeDay(`${p.year}-${p.month}-${p.day}`, now, zone);
  if (near) return `${near} ${p.hour}:${p.minute}`;
  if (p.year === parts(now, zone).year) return W.monthDay(Number(p.month), Number(p.day));
  return W.yearMonthDay(p.year!, Number(p.month), Number(p.day));
}

/** Monday 0 … Sunday 6 for the calendar day `day` (YYYY-MM-DD). Calendar arithmetic, no zone. */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** How many days month `month` (YYYY-MM) has. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 12月7日 周一 for the calendar day `day` (YYYY-MM-DD). */
export function dayName(day: string): string {
  const [, m, d] = day.split('-').map(Number) as [number, number, number];
  return W.withWeekday(W.monthDay(m, d), W.weekdays[weekdayOf(day)]!);
}

/** A zone's offset from UTC now, as the settings show it: UTC+8, UTC−5, UTC+5:30, UTC. */
export function offsetOf(zone: string, now = Date.now()): string {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /^GMT([+-]\d{1,2})(?::(\d{2}))?$/.exec(name);
    if (!m || (/^[+-]0+$/.test(m[1]!) && !m[2])) return 'UTC';
    return `UTC${m[1]!.replace('-', '−')}${m[2] ? `:${m[2]}` : ''}`;
  } catch {
    return '';
  }
}
