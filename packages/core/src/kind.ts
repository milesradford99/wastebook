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

export const KINDS = ['text', 'heading', 'todo', 'quote', 'image', 'item', 'response'] as const;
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
export const FIXED_KINDS: readonly Kind[] = ['item', 'response'];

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
    default:
      only();
      return { kind: kind as Kind, props: {} };
  }
}
