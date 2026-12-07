// Block content in our own portable format, never an editor framework's native
// document. The editor, the phone and the AI all read and write this shape.
//
// A block's text is a list of runs. A run is a stretch of text and the marks
// on it (step 16d): bold, italic, strikethrough, inline code. A run with no
// marks leaves `m` out, so content written before step 16d is already in
// this form, and a reader that knows nothing of marks still reads the words
// by joining the runs.
//
// Links and references (step 17). A run may link to a web page: `h`, its
// address (http, https or mailto only: `linkOk`). Or a run may be a
// reference to another block: `r`, that block's id, and `t`, the block's
// words when the reference was made. The page shows the block's words as
// they are now; `t` is for whatever reads the content without the block at
// hand (the CLI, search, the AI, a phone that holds only part of the page),
// and for a block deleted since. A reference has no marks and no link.
//
// One stored form (`normalize`): no empty runs, two runs next to each other
// never have the same marks (they are one run), and marks are listed in the
// order of MARKS. So two contents that look the same are equal as JSON, and
// the page can tell whether anything changed by comparing them.

export const MARKS = ['b', 'i', 's', 'code'] as const; // bold, italic, strikethrough, inline code
export type Mark = (typeof MARKS)[number];

export type Run = { t: string; m?: Mark[]; h?: string; r?: string };
export type Content = { v: 1; runs: Run[] };

export function text(t: string): Content {
  return { v: 1, runs: t ? [{ t }] : [] };
}

/** The words, without marks: what search, `plain_text` and the AI read. */
export function plainText(c: Content): string {
  return c.runs.map((r) => r.t).join('');
}

export class ContentError extends Error {
  constructor(why: string) {
    super(`content: ${why}`);
    this.name = 'ContentError';
  }
}

/** The longest link address kept. */
export const MAX_LINK = 2048;

/**
 * Whether `h` is an address a link may have (step 17): a web page (http,
 * https) or an email address (mailto), as the URL parser reads it, with no
 * space or control character in it. Anything else (javascript:, file:, an
 * app's own scheme) is never stored, so never opened.
 */
export function linkOk(h: unknown): h is string {
  if (typeof h !== 'string' || h.length === 0 || h.length > MAX_LINK || /[\s\u0000-\u001f\u007f]/.test(h)) return false;
  let u: URL;
  try { u = new URL(h); } catch { return false; }
  if (u.protocol === 'mailto:') return u.pathname.length > 0;
  return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.length > 0;
}

/** Whether `r` looks like a block id: a UUIDv7, as ids.ts writes them. */
export const BLOCK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Check content and give it back in its one stored form. Refused: anything
 * that is not `{ v: 1, runs: [...] }`, a run whose text is not a string, a
 * mark that is not one of MARKS, a link that `linkOk` refuses, a reference
 * that is not a block id or that has marks or a link, a key nothing reads.
 * A reference stays a run of its own, even with no words (its block had
 * none when it was made) and next to another reference to the same block.
 */
export function normalize(c: unknown): Content {
  if (typeof c !== 'object' || c === null || Array.isArray(c)) throw new ContentError('expected { v: 1, runs }');
  const o = c as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.runs) || Object.keys(o).some((k) => k !== 'v' && k !== 'runs')) {
    throw new ContentError('expected { v: 1, runs }');
  }
  const out: Run[] = [];
  for (const r of o.runs as unknown[]) {
    if (typeof r !== 'object' || r === null || Array.isArray(r)) throw new ContentError('a run must be { t, m? }');
    const run = r as Record<string, unknown>;
    if (typeof run.t !== 'string') throw new ContentError('a run\'s text must be a string');
    if (Object.keys(run).some((k) => k !== 't' && k !== 'm' && k !== 'h' && k !== 'r')) throw new ContentError('a run has only t, m, h and r');
    if (run.r !== undefined) {
      if (typeof run.r !== 'string' || !BLOCK_ID.test(run.r)) throw new ContentError('a reference must be a block id');
      if (run.m !== undefined || run.h !== undefined) throw new ContentError('a reference has no marks and no link');
      out.push({ t: run.t, r: run.r });
      continue;
    }
    if (run.h !== undefined && !linkOk(run.h)) throw new ContentError('a link must be an http, https or mailto address');
    if (run.m !== undefined && !Array.isArray(run.m)) throw new ContentError('marks must be a list');
    const given = (run.m ?? []) as unknown[];
    for (const m of given) if (!(MARKS as readonly unknown[]).includes(m)) throw new ContentError(`unknown mark ${String(m)}`);
    const marks = MARKS.filter((m) => given.includes(m));
    if (run.t === '') continue;
    const h = run.h as string | undefined;
    const last = out.at(-1);
    if (last && last.r === undefined && last.h === h && sameMarks(last.m ?? [], marks)) { last.t += run.t; continue; }
    out.push({ t: run.t, ...(marks.length ? { m: marks } : {}), ...(h !== undefined ? { h } : {}) });
  }
  return { v: 1, runs: out };
}

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every((m, i) => m === b[i]);

/** Whether any run has a mark, a link or is a reference: then the words alone do not say it all. */
export const hasMarks = (c: Content): boolean => c.runs.some((r) => (r.m?.length ?? 0) > 0 || r.h !== undefined || r.r !== undefined);

/** The blocks this content refers to, each once, in the order they first appear. */
export const refsOf = (c: Content): string[] => [...new Set(c.runs.flatMap((r) => (r.r !== undefined ? [r.r] : [])))];
