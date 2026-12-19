// What kind of block it is (step 16c, ADR 0001): its own two columns beside
// the content, never marks inside the text. `kind` says what the block is;
// `props` holds what that kind needs (a heading's level, whether a to-do is
// done). The text keeps no '# ' or '[ ] ': search, the AI and any later
// editor read the words, and ask the columns what the block is.
//
// Changing either is an edit of what the block says (decided when step 16c
// began): it goes through `Store.update` like the text, bumps rev, and
// conflicts with a change made elsewhere from the same rev.

import { BLOCK_ID } from './content.ts';
import { dayOk } from './time.ts';

export const KINDS = ['text', 'heading', 'todo', 'quote', 'image', 'item', 'response', 'habit', 'habit_log', 'plan_slot'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * What a response says (step 19, ADR 0004 decision 5), as stored. done: it
 * has an outcome, nothing more to keep in mind. later: bring it back on a
 * day. drop: it is real, and you have decided not to do it. not_item: the
 * AI was wrong, this was never something to do or wait for. not_done: the
 * AI closed it (done or dropped), and it is still open (step 23: dropped too). Kept apart (drop vs not_item) so how
 * often the AI is wrong can be counted.
 */
export const ANSWERS = ['done', 'later', 'drop', 'not_item', 'not_done'] as const;
export type Answer = (typeof ANSWERS)[number];

/**
 * The kinds that are what they are for good (step 19): an item block and a
 * response are made as one, and never become another kind, nor another kind
 * one of them, nor change what their props say. An item block keeps which
 * item and which first block it is about; a response keeps what it said.
 * One change only (step 23, migration 13): a response is taken back by
 * marking it `withdrawn` (`Store.withdraw`), once; it stays on the page,
 * struck through. Deleting the block takes it back too (ADR 0004 decision
 * 7). Triggers hold this too (migrations 12 and 13).
 */
export const FIXED_KINDS: readonly Kind[] = ['item', 'response', 'habit_log', 'plan_slot'];

/**
 * Micro-habits (step 39, ADR 0006). A habit is a block the user wrote ("倒完水，
 * 提肛 30 次": its words are its name, the moment it hangs on included), and
 * says how many times a day; it may say for how long (a timer on the bar),
 * how much is usual (the bar's count starts there), and that it is paused.
 * An ordinary kind: a block becomes one and back, each change an edit.
 *
 * A habit log is one time it was done: which habit, the day it counts for
 * (stored, so a later change of time zone moves no log to another day),
 * who started it (after a nudge, or the user's own hand), and how much. It
 * sits at the top level and is fixed once made (FIXED_KINDS), like a
 * response: made only by `markHabit` (habits.ts). A skip is not a log: it
 * says the nudge was passed over, nothing about the user's day (decided
 * 2026-12-14), and lives in the nudges table.
 */
export const HABIT_TIMES_MAX = 20;
export const HABIT_SECONDS_MIN = 10;
export const HABIT_SECONDS_MAX = 3600;
export const HABIT_AMOUNT_MAX = 9999;
// Step 44 (ADR 0007 decision 5): 'plan', ticked on the day's timeline, as the plan had it.
export const HABIT_BY = ['reminder', 'self', 'plan'] as const;
export type HabitBy = (typeof HABIT_BY)[number];
/**
 * A slot block (step 44, ADR 0007 decision 4): what the user pressed on the
 * day's timeline to say something about one slot, or about the whole day.
 * Its props: the day, the slot's code (the same in every version of that
 * day's plan; left out for the whole day), the version the user was looking
 * at, and a copy of the slot's time ("15:40–17:10"; "23:30–" when it ends
 * "later"), only with a slot. Its words are a copy of the slot's title (or
 * the day's name), so it still reads if the plans are deleted (ADR 0001 rule
 * 4). Fixed once made, words included (FIXED_KINDS, and Store.update), and
 * at the top level; what the user writes goes under it, ordinary blocks.
 */
export const PLAN_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const PLAN_SPAN = /^([01]\d|2[0-3]):[0-5]\d–(([01]\d|2[0-3]):[0-5]\d)?$/;
const whole = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/**
 * Exactly the keys the kind needs: `level` for a heading, `done` for a to-do;
 * for an image (step 18c) the file that holds it and its size in pixels, so
 * the page can leave room for it before it has loaded. Nothing for the rest.
 */
export type Props = {
  level?: 1 | 2 | 3;
  done?: boolean;
  file?: string;
  w?: number;
  h?: number;
  /** An item block (step 19): the item it is about (a panel item's id; the panel may lose it, see `start`). */
  item?: string;
  /** An item block: the block that item started from. How the item is found again when the panel merges or rebuilds it. */
  start?: string;
  /** A response (step 19): what it says. */
  answer?: Answer;
  /** A "later" response: the day to bring the item back, YYYY-MM-DD. Only for later, and always for later. */
  day?: string;
  /** A response taken back (step 23): it stays, struck through, and no longer counts. Never on one just made. */
  withdrawn?: true;
  /** A habit (step 39): how many times a day, 1 to HABIT_TIMES_MAX. */
  times?: number;
  /** A habit: how long one time takes, in seconds. */
  seconds?: number;
  /** A habit: how much is usual; a habit log: how much was done. A whole number, 1 to HABIT_AMOUNT_MAX. */
  amount?: number;
  /** A habit paused: no nudges, not on the panel; its logs stay. */
  paused?: true;
  /** A habit log: the habit block it is a time of. */
  habit?: string;
  /** A habit log: who started it. */
  by?: HabitBy;
  /** A slot block (step 44): the slot's code, the same in every version of its day's plan. Left out: the whole day. */
  slot?: string;
  /** A slot block: the version of the plan the user was looking at. */
  plan?: string;
  /** A slot block on a slot: a copy of its time, 15:40–17:10 (or 23:30– when it ends "later"). */
  time?: string;
};

/**
 * An image's file (step 18c): named by the SHA-256 of its bytes, so the same
 * picture is kept once, and a name never points at other bytes. Only these
 * four kinds; anything else is turned into one of them, or refused, before
 * it is kept. The page checks the same pattern (renderer/images.ts).
 */
export const IMAGE_FILE = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;
/** The largest width or height an image may say it has. */
export const IMAGE_MAX_SIDE = 100_000;

export const HEADING_LEVELS = [1, 2, 3] as const;

export class KindError extends Error {
  constructor(why: string) {
    super(`kind: ${why}`);
    this.name = 'KindError';
  }
}

/**
 * Check a kind and its props, and give them back in their one stored form
 * (so two equal kinds are equal as JSON too). Anything else is refused:
 * props for another kind, a missing level, a key nothing reads.
 */
export function checkKind(kind: unknown, props: unknown = {}): { kind: Kind; props: Props } {
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) throw new KindError(`unknown kind ${String(kind)}`);
  if (typeof props !== 'object' || props === null || Array.isArray(props)) throw new KindError('props must be an object');
  const p = props as Record<string, unknown>;
  const keys = Object.keys(p);
  const only = (...allowed: string[]) => {
    const extra = keys.find((k) => !allowed.includes(k));
    if (extra !== undefined) throw new KindError(`a ${kind} block has no ${extra}`);
  };
  switch (kind as Kind) {
    case 'heading': {
      only('level');
      if (!(HEADING_LEVELS as readonly unknown[]).includes(p.level)) throw new KindError('a heading needs level 1, 2 or 3');
      return { kind: 'heading', props: { level: p.level as 1 | 2 | 3 } };
    }
    case 'todo': {
      only('done');
      if (p.done !== undefined && typeof p.done !== 'boolean') throw new KindError('done must be true or false');
      return { kind: 'todo', props: { done: p.done === true } };
    }
    case 'image': {
      only('file', 'w', 'h');
      if (typeof p.file !== 'string' || !IMAGE_FILE.test(p.file)) throw new KindError('an image needs the name of its file');
      const side = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= IMAGE_MAX_SIDE;
      if (!side(p.w) || !side(p.h)) throw new KindError('an image needs its width and height in pixels');
      return { kind: 'image', props: { file: p.file, w: p.w as number, h: p.h as number } };
    }
    case 'item': {
      // Step 19 (ADR 0004 decision 4): both ids, so the item can be found
      // again from its first block once the panel has merged or rebuilt it.
      only('item', 'start');
      if (typeof p.item !== 'string' || !BLOCK_ID.test(p.item)) throw new KindError('an item block needs the id of its item');
      if (typeof p.start !== 'string' || !BLOCK_ID.test(p.start)) throw new KindError('an item block needs the id of the block its item started from');
      return { kind: 'item', props: { item: p.item, start: p.start } };
    }
    case 'response': {
      only('answer', 'day', 'withdrawn');
      if (!(ANSWERS as readonly unknown[]).includes(p.answer)) throw new KindError(`a response is one of ${ANSWERS.join(', ')}`);
      if (p.withdrawn !== undefined && p.withdrawn !== true) throw new KindError('withdrawn is true, or left out');
      const off = p.withdrawn === true ? { withdrawn: true as const } : {};
      if (p.answer === 'later') {
        if (!dayOk(p.day)) throw new KindError('a later response needs its day, YYYY-MM-DD');
        return { kind: 'response', props: { answer: 'later', day: p.day, ...off } };
      }
      if (p.day !== undefined) throw new KindError('only a later response has a day');
      return { kind: 'response', props: { answer: p.answer as Answer, ...off } };
    }
    case 'habit': {
      only('times', 'seconds', 'amount', 'paused');
      if (!whole(p.times, 1, HABIT_TIMES_MAX)) throw new KindError(`a habit says how many times a day, 1 to ${HABIT_TIMES_MAX}`);
      if (p.seconds !== undefined && !whole(p.seconds, HABIT_SECONDS_MIN, HABIT_SECONDS_MAX)) throw new KindError(`a habit's seconds are ${HABIT_SECONDS_MIN} to ${HABIT_SECONDS_MAX}`);
      if (p.amount !== undefined && !whole(p.amount, 1, HABIT_AMOUNT_MAX)) throw new KindError(`an amount is a whole number, 1 to ${HABIT_AMOUNT_MAX}`);
      if (p.paused !== undefined && p.paused !== true) throw new KindError('paused is true, or left out');
      return { kind: 'habit', props: {
        times: p.times as number,
        ...(p.seconds !== undefined ? { seconds: p.seconds as number } : {}),
        ...(p.amount !== undefined ? { amount: p.amount as number } : {}),
        ...(p.paused ? { paused: true as const } : {}),
      } };
    }
    case 'habit_log': {
      only('habit', 'day', 'by', 'amount');
      if (typeof p.habit !== 'string' || !BLOCK_ID.test(p.habit)) throw new KindError('a habit log needs the id of its habit');
      if (!dayOk(p.day)) throw new KindError('a habit log needs its day, YYYY-MM-DD');
      if (!(HABIT_BY as readonly unknown[]).includes(p.by)) throw new KindError(`a habit log says who started it: ${HABIT_BY.join(' or ')}`);
      if (p.amount !== undefined && !whole(p.amount, 1, HABIT_AMOUNT_MAX)) throw new KindError(`an amount is a whole number, 1 to ${HABIT_AMOUNT_MAX}`);
      return { kind: 'habit_log', props: { habit: p.habit, day: p.day, by: p.by as HabitBy, ...(p.amount !== undefined ? { amount: p.amount as number } : {}) } };
    }
    case 'plan_slot': {
      only('day', 'slot', 'plan', 'time');
      if (!dayOk(p.day)) throw new KindError('a slot block needs its day, YYYY-MM-DD');
      if (typeof p.plan !== 'string' || !BLOCK_ID.test(p.plan)) throw new KindError('a slot block needs the id of the plan it was written against');
      if (p.slot === undefined) {
        if (p.time !== undefined) throw new KindError('a slot block for the whole day has no time');
        return { kind: 'plan_slot', props: { day: p.day, plan: p.plan } };
      }
      if (typeof p.slot !== 'string' || !BLOCK_ID.test(p.slot)) throw new KindError('a slot block names its slot by its code');
      if (typeof p.time !== 'string' || !PLAN_SPAN.test(p.time)) throw new KindError('a slot block copies its slot\'s time, HH:MM–HH:MM or HH:MM–');
      return { kind: 'plan_slot', props: { day: p.day, slot: p.slot, plan: p.plan, time: p.time } };
    }
    default:
      only();
      return { kind: kind as Kind, props: {} };
  }
}
