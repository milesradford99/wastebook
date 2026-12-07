// The only bridge between rows (what the main process sends) and the editor's
// document (ADR 0002: block id + content, nothing editor-specific crosses).
// Pure functions: no DOM, so tests run them in plain Node.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BlockType, PageBelow, PageRow } from '../rows.ts';

/** ProseMirror's JSON for a node: what editor.getJSON() returns and setContent takes. */
export type DocJSON = { type: string; attrs?: Record<string, unknown>; content?: DocJSON[]; text?: string };

const line = (text: string): DocJSON => ({ type: 'line', content: text ? [{ type: 'text', text }] : [] });
export const block = (blockId: string | null, createdAt: number | null, text: string, collapsed = false, blockType: BlockType | null = null): DocJSON =>
  ({ type: 'block', attrs: { blockId, createdAt, collapsed, blockType }, content: [line(text)] });

/** A loaded row as a block node, with everything the row says about it. */
export const rowBlock = (r: PageRow): DocJSON => block(r.id, r.createdAt, r.text, r.collapsed === true, r.type ?? null);

/**
 * A block type checked and in its one form (step 16c), or null for anything
 * that is not one (plain text). The page reads types from pasted HTML with
 * this, and the main process from what the page sends.
 */
export function parseType(v: unknown): BlockType | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join();
  if (o.kind === 'heading' && keys === 'kind,level' && (o.level === 1 || o.level === 2 || o.level === 3)) return { kind: 'heading', level: o.level };
  if (o.kind === 'todo' && keys === 'done,kind' && typeof o.done === 'boolean') return { kind: 'todo', done: o.done };
  if (o.kind === 'quote' && keys === 'kind') return { kind: 'quote' };
  return null;
}

/** Whether two block types are the same (null: plain text). */
export function sameType(a: BlockType | null, b: BlockType | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === 'heading' && b.kind === 'heading') return a.level === b.level;
  if (a.kind === 'todo' && b.kind === 'todo') return a.done === b.done;
  return a.kind === b.kind;
}

// A block whose line is further up, not loaded: it holds only the blocks under
// it. Its text is kept for the path at the top of the window (path.ts), never
// shown in place: there it would look as if it sat right above its first
// loaded child, with the rows between hidden.
const stub = (blockId: string, createdAt: number, text: string): DocJSON =>
  ({ type: 'stub', attrs: { blockId, createdAt, text }, content: [] });

/**
 * Rows in page order, each with a depth, become nested blocks: a block holds
 * its line, then the blocks under it. `context` is the blocks the first row
 * sits in, outermost first: they become stubs, one inside the other.
 */
export function rowsToDoc(rows: PageRow[], context: PageRow[] = []): DocJSON {
  const doc: DocJSON = { type: 'doc', content: [] };
  const open: DocJSON[] = []; // open[d] = the last block seen at depth d
  for (const c of context) {
    const s = stub(c.id, c.createdAt, c.text);
    (c.depth === 0 ? doc : open[c.depth - 1]!).content!.push(s);
    open[c.depth] = s;
  }
  for (const r of rows) {
    const parent = r.depth === 0 ? doc : open[r.depth - 1];
    if (!parent) throw new Error(`row ${r.id} is at depth ${r.depth}, but no row before it is at depth ${r.depth - 1}`);
    const b = rowBlock(r);
    parent.content!.push(b);
    open[r.depth] = b;
    open.length = r.depth + 1;
  }
  if (doc.content!.length === 0) doc.content!.push(block(null, null, '')); // somewhere to type
  return doc;
}

/**
 * A row as the editor holds it. A block with no id has not been saved yet. A
 * stub holds no line, so no text. `type` is absent for plain text (step 16c).
 */
export type EditorRow = { blockId: string | null; depth: number; text: string; type?: BlockType; stub?: true };

const typeOf = (attrs: Record<string, unknown> | undefined): { type?: BlockType } => {
  const t = (attrs?.blockType as BlockType | null | undefined) ?? null;
  return t ? { type: t } : {};
};

/** The editor's document read back as rows in page order. A block with no id is one written in the editor and not saved yet. */
export function docToRows(doc: DocJSON): EditorRow[] {
  const out: EditorRow[] = [];
  const walk = (blocks: DocJSON[], depth: number): void => {
    for (const b of blocks) {
      const blockId = (b.attrs?.blockId as string | null | undefined) ?? null;
      if (b.type === 'stub') {
        out.push({ blockId, depth, text: '', stub: true });
        walk(b.content ?? [], depth + 1);
        continue;
      }
      const [first, ...children] = b.content ?? [];
      const text = (first?.content ?? []).map((t) => t.text ?? '').join('');
      out.push({ blockId, depth, text, ...typeOf(b.attrs) });
      walk(children, depth + 1);
    }
  };
  walk(doc.content ?? [], 0);
  return out;
}

/** The same, read from a live document, with where each row is in it. */
export function readRows(doc: PMNode): (EditorRow & { pos: number })[] {
  const rows: (EditorRow & { pos: number })[] = [];
  doc.descendants((node, pos) => {
    const name = node.type.name;
    if (name !== 'block' && name !== 'stub') return false;
    const blockId = (node.attrs.blockId as string | null) ?? null;
    const depth = doc.resolve(pos).depth;
    rows.push(name === 'stub' ? { blockId, depth, text: '', stub: true, pos }
      : { blockId, depth, text: node.firstChild?.textContent ?? '', ...typeOf(node.attrs), pos });
    return true;
  });
  return rows;
}

/** The ids of the stubs at the top of the document, outermost first. */
export function stubChain(doc: PMNode): string[] {
  const out: string[] = [];
  for (let n: PMNode | null = doc.firstChild; n?.type.name === 'stub'; n = n.firstChild) out.push(n.attrs.blockId as string);
  return out;
}

/**
 * The ids along the bottom edge of the document, outermost first: the last
 * row on the page and the blocks it sits in (stubs too). While the rows below
 * are not loaded, these must stay as they are (load.ts, keepEdges).
 */
export function tailChain(doc: PMNode): string[] {
  const out: string[] = [];
  for (let n: PMNode | null = doc.lastChild; n && (n.type.name === 'block' || n.type.name === 'stub'); n = n.lastChild) {
    out.push(n.attrs.blockId as string);
  }
  return out;
}

/** A block on the path to a row: one it sits in. A stub gives the line it was loaded with. */
export type Crumb = { blockId: string | null; depth: number; text: string; createdAt: number | null; stub: boolean };

/**
 * The blocks the row at `pos` sits in, outermost (top level) first, down to
 * its parent. A position between rows (not in a line) gives every block
 * around it: their lines are all above it.
 */
export function pathAt(doc: PMNode, pos: number): Crumb[] {
  const $p = doc.resolve(pos);
  const around: PMNode[] = [];
  for (let d = 1; d <= $p.depth; d++) {
    const n = $p.node(d);
    if (n.type.name === 'block' || n.type.name === 'stub') around.push(n);
  }
  if ($p.parent.type.name === 'line') around.pop(); // the row itself
  return around.map((n, depth) => {
    const stub = n.type.name === 'stub';
    return {
      blockId: (n.attrs.blockId as string | null) ?? null,
      depth,
      text: stub ? (n.attrs.text as string) : (n.firstChild?.textContent ?? ''),
      createdAt: (n.attrs.createdAt as number | null) ?? null,
      stub,
    };
  });
}

/**
 * The rows of `below` (read just below block `id`) that are inside it, and
 * whether that is all of them: the chunk goes on past them, or ends at the
 * bottom of the page.
 */
export function subtreeOf(below: PageBelow, id: string): { rows: PageRow[]; fits: boolean } {
  if (below.rows.length === 0 || below.parent !== id) return { rows: [], fits: true };
  const depth = below.rows[0]!.depth;
  const end = below.rows.findIndex((r) => r.depth < depth);
  return end < 0 ? { rows: below.rows, fits: below.atBottom } : { rows: below.rows.slice(0, end), fits: true };
}
