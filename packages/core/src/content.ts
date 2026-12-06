// Block content in our own portable format, never an editor framework's native
// document. The editor, the phone and the AI all read and write this shape.
// For now a run is just text; formatting (marks, links) arrives in later steps.

export type Run = { t: string };
export type Content = { v: 1; runs: Run[] };

export function text(t: string): Content {
  return { v: 1, runs: t ? [{ t }] : [] };
}

export function plainText(c: Content): string {
  return c.runs.map((r) => r.t).join('');
}
