// A habit's words (steps 40 and 40b): what the page writes after a habit and
// in front of a record, what the form's top says, and what the panel's 习惯
// section says. Pure, and imports nothing that draws, so the panel (which
// knows nothing of the editor) and Node's tests use the same words.
import type { HabitType, PanelHabit } from '../rows.ts';
import { W } from './lang.ts';

/** A length of time in words: `20 秒`, `1 分钟`, `1 分 30 秒`. */
export function durationWords(seconds: number): string {
  return W.duration(Math.floor(seconds / 60), seconds % 60);
}

/** A habit's settings in words, as its line and the form's top show them: `每天 4 次 · 每次 20 秒 · 每次做 30`, `已暂停` first when paused. */
export function settingsWords(t: HabitType): string {
  return [
    t.paused ? W.paused : null,
    W.timesADay(t.times),
    t.seconds !== undefined ? W.eachFor(durationWords(t.seconds)) : null,
    t.amount !== undefined ? W.eachAmount(t.amount) : null,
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
    words: `${W.todayCount(done, t.times)} · ${settingsWords(t)}`,
  };
}

/** What a log's line starts with, before its own words: its habit's name and how many were done. Its time is on the right, as any block's. */
export function logWords(name: string | undefined, amount: number | undefined, hasWords: boolean): string {
  const head = [name, amount !== undefined ? W.didAmount(amount) : null].filter(Boolean).join(' · ');
  return head + (head && hasWords ? ' · ' : '');
}

/** Today across the habits not paused: how many times done (each at most its times a day) of how many asked. */
export function habitTotals(hs: readonly Pick<PanelHabit, 'type' | 'done'>[]): { done: number; of: number } {
  let done = 0, of = 0;
  for (const h of hs) if (!h.type.paused) { done += Math.min(h.done, h.type.times); of += h.type.times; }
  return { done, of };
}

/** What the 习惯 section's line counts (step 40b), all it shows folded: `3/7`; nothing when every habit is paused. */
export function sectionCount(hs: readonly Pick<PanelHabit, 'type' | 'done'>[]): string {
  const t = habitTotals(hs);
  return t.of ? `${t.done}/${t.of}` : '';
}

/**
 * A habit on the panel (step 53): how much of today's is done, for the ring
 * before its name (1: full; null: paused, an empty one), and its right end:
 * `2/4`, nothing for one done once a day, which the ring says; `已暂停`.
 */
export function panelSide(t: HabitType, done: number): { ring: number | null; words: string } {
  if (t.paused) return { ring: null, words: W.paused };
  return { ring: Math.min(1, done / t.times), words: t.times === 1 ? '' : `${done}/${t.times}` };
}

/** Step 41: the bar's line under the name: when it came up, and which time today this would be (`11:02 · 今天第 3 次`). */
export const barWhen = (time: string, done: number): string => `${time} · ${W.nthToday(done + 1)}`;

/** A day of the bar's week: done as many times as asked, some, none; or still to come. */
export type DayFill = 'full' | 'some' | 'none' | 'later';

/** The bar's days, Monday first, as its labels say them. */
export const WEEK_DAYS: readonly string[] = W.weekdayLetters;

/**
 * Step 42 (2026-12-15, at acceptance: the four weeks of squares were hard to
 * read): this week only, Monday to Sunday, each under its day's name. `days`
 * is the last BAR_DAYS days' counts, today last (main's HabitBar.days);
 * `today` YYYY-MM-DD. Full when done as many times as the habit asks now
 * (ADR 0006 decision 8); no streaks, a day missed is only empty, a day to
 * come is 'later'.
 */
export function barWeek(days: readonly number[], today: string, times: number): DayFill[] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const monday0 = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // 0 on a Monday
  return Array.from({ length: 7 }, (_, i): DayFill => {
    const k = monday0 - i; // days before today (< 0: after it)
    if (k < 0) return 'later';
    const n = days[days.length - 1 - k] ?? 0;
    return n >= times ? 'full' : n > 0 ? 'some' : 'none';
  });
}

/**
 * Step 42 (at acceptance): the bar's timer runs only once 开始 is pressed,
 * and only while the app is the one in front. `ran` is what it ran before,
 * `since` when it last started running (null: stopped); seconds gone, whole.
 */
export type TimerRun = { ran: number; since: number | null };
export const timerGone = (r: TimerRun, now: number): number => Math.floor((r.ran + (r.since === null ? 0 : now - r.since)) / 1000);
/** It runs from now, if it is not already running. */
export const timerGo = (r: TimerRun, now: number): TimerRun => (r.since === null ? { ran: r.ran, since: now } : r);
/** It stops where it is. */
export const timerHold = (r: TimerRun, now: number): TimerRun => (r.since === null ? r : { ran: r.ran + now - r.since, since: null });

/** What the bar's timer says (step 53): `开始 · 1 分钟` until started, `还剩 42 秒` as it runs, `1 分钟到了` once it is up. */
export const timerWords = (seconds: number, left: number, started = true): string =>
  !started ? W.startTimer(durationWords(seconds)) : left > 0 ? W.timeLeft(durationWords(left)) : W.timeUp(durationWords(seconds));
