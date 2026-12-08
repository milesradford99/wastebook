// What kind of block it is (step 16c, ADR 0001): its own two columns beside
// the content, never marks inside the text. `kind` says what the block is;
// `props` holds what that kind needs (a heading's level, whether a to-do is
// done). The text keeps no '# ' or '[ ] ': search, the AI and any later
// editor read the words, and ask the columns what the block is.
//
// Changing either is an edit of what the block says (decided when step 16c
// began): it goes through `Store.update` like the text, bumps rev, and
// conflicts with a change made elsewhere from the same rev.

export const KINDS = ['text', 'heading', 'todo', 'quote', 'image'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Exactly the keys the kind needs: `level` for a heading, `done` for a to-do;
 * for an image (step 18c) the file that holds it and its size in pixels, so
 * the page can leave room for it before it has loaded. Nothing for the rest.
 */
export type Props = { level?: 1 | 2 | 3; done?: boolean; file?: string; w?: number; h?: number };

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
    default:
      only();
      return { kind: kind as Kind, props: {} };
  }
}
