// Block content in our own portable format, never an editor framework's native
// document. The editor, the phone and the AI all read and write this shape.
//
// A block's text is a list of runs. A run is a stretch of text and the marks
// on it (step 16d): bold, italic, strikethrough, inline code. A run with no
// marks leaves `m` out, so content written before step 16d is already in
// this form, and a reader that knows nothing of marks still reads the words
// by joining the runs. Links come with step 17.
//
// One stored form (`normalize`): no empty runs, two runs next to each other
// never have the same marks (they are one run), and marks are listed in the
// order of MARKS. So two contents that look the same are equal as JSON, and
// the page can tell whether anything changed by comparing them.

export const MARKS = ['b', 'i', 's', 'code'] as const; // bold, italic, strikethrough, inline code
export type Mark = (typeof MARKS)[number];

export type Run = { t: string; m?: Mark[] };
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

/**
 * Check content and give it back in its one stored form. Refused: anything
 * that is not `{ v: 1, runs: [...] }`, a run whose text is not a string, a
 * mark that is not one of MARKS, a key nothing reads.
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
    if (Object.keys(run).some((k) => k !== 't' && k !== 'm')) throw new ContentError('a run has only t and m');
    if (run.m !== undefined && !Array.isArray(run.m)) throw new ContentError('marks must be a list');
    const given = (run.m ?? []) as unknown[];
    for (const m of given) if (!(MARKS as readonly unknown[]).includes(m)) throw new ContentError(`unknown mark ${String(m)}`);
    const marks = MARKS.filter((m) => given.includes(m));
    if (run.t === '') continue;
    const last = out.at(-1);
    if (last && sameMarks(last.m ?? [], marks)) { last.t += run.t; continue; }
    out.push(marks.length ? { t: run.t, m: marks } : { t: run.t });
  }
  return { v: 1, runs: out };
}

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every((m, i) => m === b[i]);

/** Whether any run has a mark. */
export const hasMarks = (c: Content): boolean => c.runs.some((r) => (r.m?.length ?? 0) > 0);
