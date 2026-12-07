// What kind of block it is (step 16c, ADR 0001): its own two columns beside
// the content, never marks inside the text. `kind` says what the block is;
// `props` holds what that kind needs (a heading's level, whether a to-do is
// done). The text keeps no '# ' or '[ ] ': search, the AI and any later
// editor read the words, and ask the columns what the block is.
//
// Changing either is an edit of what the block says (decided when step 16c
// began): it goes through `Store.update` like the text, bumps rev, and
// conflicts with a change made elsewhere from the same rev.

export const KINDS = ['text', 'heading', 'todo', 'quote'] as const;
export type Kind = (typeof KINDS)[number];

/** Exactly the keys the kind needs: `level` for a heading, `done` for a to-do, nothing for the rest. */
export type Props = { level?: 1 | 2 | 3; done?: boolean };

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
    default:
      only();
      return { kind: kind as Kind, props: {} };
  }
}
