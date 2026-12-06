// The only bridge between rows (what the main process sends) and the editor's
// document (ADR 0002: block id + content, nothing editor-specific crosses).
// Pure functions: no DOM, so tests run them in plain Node.
import type { PageRow } from '../rows.ts';

/** ProseMirror's JSON for a node: what editor.getJSON() returns and setContent takes. */
export type DocJSON = { type: string; attrs?: Record<string, unknown>; content?: DocJSON[]; text?: string };

const line = (text: string): DocJSON => ({ type: 'line', content: text ? [{ type: 'text', text }] : [] });
const block = (blockId: string | null, createdAt: number | null, text: string): DocJSON =>
  ({ type: 'block', attrs: { blockId, createdAt }, content: [line(text)] });

/** Rows in page order, each with a depth, become nested blocks: a block holds its line, then the blocks under it. */
export function rowsToDoc(rows: PageRow[]): DocJSON {
  const doc: DocJSON = { type: 'doc', content: [] };
  const open: DocJSON[] = []; // open[d] = the last block seen at depth d
  for (const r of rows) {
    const parent = r.depth === 0 ? doc : open[r.depth - 1];
    if (!parent) throw new Error(`row ${r.id} is at depth ${r.depth}, but no row before it is at depth ${r.depth - 1}`);
    const b = block(r.id, r.createdAt, r.text);
    parent.content!.push(b);
    open[r.depth] = b;
    open.length = r.depth + 1;
  }
  if (doc.content!.length === 0) doc.content!.push(block(null, null, '')); // somewhere to type
  return doc;
}

export type EditorRow = { blockId: string | null; depth: number; text: string };

/** The editor's document read back as rows in page order. A block with no id is one written in the editor and not saved yet. */
export function docToRows(doc: DocJSON): EditorRow[] {
  const out: EditorRow[] = [];
  const walk = (blocks: DocJSON[], depth: number): void => {
    for (const b of blocks) {
      const [first, ...children] = b.content ?? [];
      const text = (first?.content ?? []).map((t) => t.text ?? '').join('');
      out.push({ blockId: (b.attrs?.blockId as string | null | undefined) ?? null, depth, text });
      walk(children, depth + 1);
    }
  };
  walk(doc.content ?? [], 0);
  return out;
}
