// A habit's words (steps 40 and 40b): what the page writes after a habit and
// in front of a record, what the form's top says, and what the panel's 习惯
// section says. Pure, and imports nothing that draws, so the panel (which
// knows nothing of the editor) and Node's tests use the same words.
import type { HabitType, PanelHabit } from '../rows.ts';

/** A length of time in words: `20 秒`, `1 分钟`, `1 分 30 秒`. */
export function durationWords(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  const m = Math.floor(seconds / 60), r = seconds % 60;
  return r ? `${m} 分 ${r} 秒` : `${m} 分钟`;
}

/** A habit's settings in words, as its line and the form's top show them: `每天 4 次 · 每次 20 秒 · 每次做 30`, `已暂停` first when paused. */
export function settingsWords(t: HabitType): string {
  return [
    t.paused ? '已暂停' : null,
    `每天 ${t.times} 次`,
    t.seconds !== undefined ? `每次 ${durationWords(t.seconds)}` : null,
    t.amount !== undefined ? `每次做 ${t.amount}` : null,
  ].filter(Boolean).join(' · ');
}

/** The most times a day drawn as dots; above it, only the numbers. */
export const MAX_DOTS = 8;

/**
 * What follows a habit's words: today's count as dots (null: none drawn; when
 * paused, or more than MAX_DOTS a day) and in words, then its settings.
 */
export function habitWords(t: HabitType, done: number): { dots: { done: number; of: number } | null; words: string } {
  if (t.paused) return { dots: null, words: settingsWords(t) };
  return {
    dots: t.times <= MAX_DOTS ? { done: Math.min(done, t.times), of: t.times } : null,
    words: `今天 ${done}/${t.times} · ${settingsWords(t)}`,
  };
}

/** What a log's line starts with, before its own words: its habit's name and how many were done. Its time is on the right, as any block's. */
export function logWords(name: string | undefined, amount: number | undefined, hasWords: boolean): string {
  const head = [name, amount !== undefined ? `做了 ${amount}` : null].filter(Boolean).join(' · ');
  return head + (head && hasWords ? ' · ' : '');
}

/** Today across the habits not paused: how many times done (each at most its times a day) of how many asked. */
export function habitTotals(hs: readonly Pick<PanelHabit, 'type' | 'done'>[]): { done: number; of: number } {
  let done = 0, of = 0;
  for (const h of hs) if (!h.type.paused) { done += Math.min(h.done, h.type.times); of += h.type.times; }
  return { done, of };
}

/** The 习惯 section's line on the panel (step 40b), all it shows folded: `习惯 · 今天 3/7`; `习惯` alone when every habit is paused. */
export function sectionWords(hs: readonly Pick<PanelHabit, 'type' | 'done'>[]): string {
  const t = habitTotals(hs);
  return t.of ? `习惯 · 今天 ${t.done}/${t.of}` : '习惯';
}

/** A habit's right end on the panel: today's count as dots and `2/4`; `已暂停` when paused (no dots). */
export function panelSide(t: HabitType, done: number): { dots: { done: number; of: number } | null; words: string } {
  if (t.paused) return { dots: null, words: '已暂停' };
  const w = habitWords(t, done);
  return { dots: w.dots, words: `${done}/${t.times}` };
}

/** Step 41: the bar's line under the name: when it came up, and which time today this would be (`11:02 · 今天第 3 次`). */
export const barWhen = (time: string, done: number): string => `${time} · 今天第 ${done + 1} 次`;

/** A square of the bar's weeks: a day done as many times as asked, some, none; or a day still to come this week. */
export type DayFill = 'full' | 'some' | 'none' | 'later';

/**
 * Step 41: the bar's last four weeks as squares, a week to a group, Monday
 * first, this week last (its days after today 'later'). `days` is the last
 * 28 days' counts, today last (main's HabitBar.days); `today` YYYY-MM-DD.
 * Full when done as many times as the habit asks now (ADR 0006 decision 8);
 * no streaks, and a day missed is only empty.
 */
export function barWeeks(days: readonly number[], today: string, times: number): DayFill[][] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const monday0 = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // 0 on a Monday
  const weeks: DayFill[][] = [];
  // The square for k days before today (k < 0: after it).
  const fill = (k: number): DayFill => {
    if (k < 0) return 'later';
    const n = days[days.length - 1 - k] ?? 0;
    return n >= times ? 'full' : n > 0 ? 'some' : 'none';
  };
  for (let w = 3; w >= 0; w--) weeks.push(Array.from({ length: 7 }, (_, i) => fill(monday0 + 7 * w - i)));
  return weeks;
}

/** What the bar's timer says: the seconds left, in the page's words (`1 分 30 秒`); the whole length once it is up. */
export const timerWords = (seconds: number, left: number): string => durationWords(left > 0 ? left : seconds);
