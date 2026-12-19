// The only bridge between rows (what the main process sends) and the editor's
// document (ADR 0002: block id + content, nothing editor-specific crosses).
// Pure functions: no DOM, so tests run them in plain Node.
import type { Node as PMNode } from '@tiptap/pm/model';
import { HABIT_LIMITS, MARKS, type Answer, type BlockType, type Mark, type PageBelow, type PageRow, type Run } from '../rows.ts';
import { BLOCK_ID, linkOk } from './links.ts';

/** ProseMirror's JSON for a node: what editor.getJSON() returns and setContent takes. */
export type DocJSON = { type: string; attrs?: Record<string, unknown>; content?: DocJSON[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] };

/**
 * The editor's name for each stored mark (step 16d). The stored names are
 * short and the editor's are Tiptap's usual ones; this is the one table
 * between them.
 */
export const MARK_NAMES: Record<Mark, string> = { b: 'bold', i: 'italic', s: 'strike', code: 'code' };
const MARK_OF = new Map<string, Mark>(MARKS.map((m) => [MARK_NAMES[m], m]));

/** The editor's name for a link (step 17): a mark with the address as its `href`. */
export const LINK = 'link';
/** The editor's name for a reference to another block (step 17): an inline node, `refId` and `text` (the words when it was made). */
export const BLOCK_REF = 'blockRef';

const textNode = (r: Run): DocJSON => {
  if (r.r !== undefined) return { type: BLOCK_REF, attrs: { refId: r.r, text: r.t } };
  const marks = [...(r.m ?? []).map((m) => ({ type: MARK_NAMES[m] })), ...(r.h !== undefined ? [{ type: LINK, attrs: { href: r.h } }] : [])];
  return marks.length ? { type: 'text', text: r.t, marks } : { type: 'text', text: r.t };
};
const line = (text: string, runs?: Run[]): DocJSON =>
  ({ type: 'line', content: runs ? runs.filter((r) => r.t || r.r !== undefined).map(textNode) : text ? [{ type: 'text', text }] : [] });
export const block = (blockId: string | null, createdAt: number | null, text: string, collapsed = false, blockType: BlockType | null = null, runs?: Run[]): DocJSON =>
  ({ type: 'block', attrs: { blockId, createdAt, collapsed, blockType }, content: [line(text, runs)] });

/** A loaded row as a block node, with everything the row says about it. */
export const rowBlock = (r: PageRow): DocJSON => block(r.id, r.createdAt, r.text, r.collapsed === true, r.type ?? null, r.runs);

/**
 * Runs in their one form (as core/content.ts stores them): no empty runs,
 * no two runs side by side with the same marks and link, marks in the order
 * of MARKS; a reference is a run of its own, kept even with no words.
 * Undefined when no run has a mark, a link or a reference: the text says it all.
 */
export function canonRuns(runs: readonly { t: string; m?: readonly string[]; h?: string; r?: string }[]): Run[] | undefined {
  const out: Run[] = [];
  for (const r of runs) {
    if (r.r !== undefined) { out.push({ t: r.t, r: r.r }); continue; }
    if (!r.t) continue;
    const m = MARKS.filter((k) => r.m?.includes(k));
    const last = out.at(-1);
    if (last && last.r === undefined && last.h === r.h && (last.m ?? []).join() === m.join()) { last.t += r.t; continue; }
    out.push({ t: r.t, ...(m.length ? { m } : {}), ...(r.h !== undefined ? { h: r.h } : {}) });
  }
  return out.some((r) => r.m || r.h !== undefined || r.r !== undefined) ? out : undefined;
}

/** Whether two contents mark the same stretches the same way (undefined: no marks). */
export const sameRuns = (a: Run[] | undefined, b: Run[] | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Runs sent for a block whose text is `text`, checked and in their one form;
 * null if they are not runs of that text with known marks, links that
 * `linkOk` takes, and references to block ids (with no marks or link).
 */
export function parseRuns(v: unknown, text: string): Run[] | undefined | null {
  if (!Array.isArray(v) || v.length > 100_000) return null;
  for (const r of v as unknown[]) {
    if (typeof r !== 'object' || r === null || Array.isArray(r)) return null;
    const o = r as Record<string, unknown>;
    if (typeof o.t !== 'string' || Object.keys(o).some((k) => k !== 't' && k !== 'm' && k !== 'h' && k !== 'r')) return null;
    if (o.m !== undefined && (!Array.isArray(o.m) || !o.m.every((m) => (MARKS as readonly unknown[]).includes(m)))) return null;
    if (o.h !== undefined && !linkOk(o.h)) return null;
    if (o.r !== undefined && (typeof o.r !== 'string' || !BLOCK_ID.test(o.r) || o.m !== undefined || o.h !== undefined)) return null;
  }
  const runs = v as Run[];
  if (runs.map((r) => r.t).join('') !== text) return null;
  return canonRuns(runs);
}

/** A line's inline content, read the same way from JSON or a live node: text with its marks, or a reference. */
type Inline = { text: string; marks: { type: string; href?: string }[]; ref?: string };

/** The runs of a line's inline nodes, by the editor's mark names. */
const runsOfNodes = (nodes: Inline[]): Run[] | undefined =>
  canonRuns(nodes.map((n) => {
    if (n.ref !== undefined) return { t: n.text, r: n.ref };
    const href = n.marks.find((k) => k.type === LINK)?.href;
    return { t: n.text, m: n.marks.map((k) => MARK_OF.get(k.type)).filter((m): m is Mark => m !== undefined), ...(href !== undefined ? { h: href } : {}) };
  }));

/** One inline node as `Inline`: a reference's words are those it was made with. */
const inlineOf = (n: { type: string; text?: string | undefined; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[] }): Inline =>
  n.type === BLOCK_REF
    ? { text: (n.attrs?.text as string | undefined) ?? '', marks: [], ref: n.attrs?.refId as string }
    : { text: n.text ?? '', marks: (n.marks ?? []).map((m) => (m.type === LINK ? { type: LINK, href: m.attrs?.href as string } : { type: m.type })) };
const runsOf = (o: { runs?: Run[] }): { runs?: Run[] } => (o.runs ? { runs: o.runs } : {});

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
  // An image (step 18c): its file, by the same rule as core's IMAGE_FILE, and its size.
  const side = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 100_000;
  if (o.kind === 'image' && keys === 'file,h,kind,w' && typeof o.file === 'string' && IMAGE_FILE.test(o.file) && side(o.w) && side(o.h)) return { kind: 'image', file: o.file, w: o.w as number, h: o.h as number };
  // An item block and a response (step 19), by core's rules (kind.ts).
  if (o.kind === 'item' && keys === 'item,kind,start' && typeof o.item === 'string' && BLOCK_ID.test(o.item) && typeof o.start === 'string' && BLOCK_ID.test(o.start)) return { kind: 'item', item: o.item, start: o.start };
  // Step 23: a response taken back says so (withdrawn: true), nothing else.
  const off = o.withdrawn === true ? { withdrawn: true as const } : {};
  const k = keys.replace(',withdrawn', '');
  if (o.kind === 'response' && (o.withdrawn === undefined || o.withdrawn === true)) {
    if (k === 'answer,kind' && typeof o.answer === 'string' && ['done', 'drop', 'not_item', 'not_done'].includes(o.answer)) return { kind: 'response', answer: o.answer as Answer, ...off };
    if (k === 'answer,day,kind' && o.answer === 'later' && dayOk(o.day)) return { kind: 'response', answer: 'later', day: o.day, ...off };
  }
  // Step 39: a habit and one time it was done, by core's rules (HABIT_LIMITS, rows.ts).
  const whole = (n: unknown, [lo, hi]: readonly [number, number]) => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (o.kind === 'habit' && whole(o.times, HABIT_LIMITS.times) && (o.seconds === undefined || whole(o.seconds, HABIT_LIMITS.seconds))
    && (o.amount === undefined || whole(o.amount, HABIT_LIMITS.amount)) && (o.paused === undefined || o.paused === true)
    && Object.keys(o).every((x) => ['kind', 'times', 'seconds', 'amount', 'paused'].includes(x))) {
    return { kind: 'habit', times: o.times as number, ...(o.seconds !== undefined ? { seconds: o.seconds as number } : {}), ...(o.amount !== undefined ? { amount: o.amount as number } : {}), ...(o.paused ? { paused: true as const } : {}) };
  }
  if (o.kind === 'habit_log' && typeof o.habit === 'string' && BLOCK_ID.test(o.habit) && dayOk(o.day) && (o.by === 'reminder' || o.by === 'self' || o.by === 'plan')
    && (o.amount === undefined || whole(o.amount, HABIT_LIMITS.amount)) && Object.keys(o).every((x) => ['kind', 'habit', 'day', 'by', 'amount'].includes(x))) {
    return { kind: 'habit_log', habit: o.habit, day: o.day, by: o.by, ...(o.amount !== undefined ? { amount: o.amount as number } : {}) };
  }
  // Step 44: a slot block, by core's rules (kind.ts; PLAN_SPAN is the same pattern).
  if (o.kind === 'plan_slot' && dayOk(o.day) && typeof o.plan === 'string' && BLOCK_ID.test(o.plan)) {
    if (keys === 'day,kind,plan') return { kind: 'plan_slot', day: o.day, plan: o.plan };
    if (keys === 'day,kind,plan,slot,time' && typeof o.slot === 'string' && BLOCK_ID.test(o.slot) && typeof o.time === 'string' && PLAN_SPAN.test(o.time)) {
      return { kind: 'plan_slot', day: o.day, slot: o.slot, plan: o.plan, time: o.time };
    }
  }
  return null;
}

// A slot's time, as core's PLAN_SPAN (kind.ts): 15:40–17:10, or 23:30– for one that ends "later".
const PLAN_SPAN = /^([01]\d|2[0-3]):[0-5]\d–(([01]\d|2[0-3]):[0-5]\d)?$/;

// A day on the calendar, YYYY-MM-DD: core's dayOk (time.ts), which the page cannot import.
function dayOk(d: unknown): d is string {
  if (typeof d !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return false;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.getUTCFullYear() >= 1000 && t.toISOString().slice(0, 10) === d;
}

/** An image's file name, as core's IMAGE_FILE: the SHA-256 of its bytes and its format (step 18c). */
export const IMAGE_FILE = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;

/** Whether two block types are the same (null: plain text). */
export function sameType(a: BlockType | null, b: BlockType | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === 'heading' && b.kind === 'heading') return a.level === b.level;
  if (a.kind === 'todo' && b.kind === 'todo') return a.done === b.done;
  if (a.kind === 'image' && b.kind === 'image') return a.file === b.file && a.w === b.w && a.h === b.h;
  if (a.kind === 'item' && b.kind === 'item') return a.item === b.item && a.start === b.start;
  if (a.kind === 'response' && b.kind === 'response') return a.answer === b.answer && a.day === b.day && a.withdrawn === b.withdrawn;
  if (a.kind === 'habit' && b.kind === 'habit') return a.times === b.times && a.seconds === b.seconds && a.amount === b.amount && a.paused === b.paused;
  if (a.kind === 'habit_log' && b.kind === 'habit_log') return a.habit === b.habit && a.day === b.day && a.by === b.by && a.amount === b.amount;
  if (a.kind === 'plan_slot' && b.kind === 'plan_slot') return a.day === b.day && a.slot === b.slot && a.plan === b.plan && a.time === b.time;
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
 * stub holds no line, so no text. `type` is absent for plain text (step 16c);
 * `runs`, unless some of the text has marks (step 16d).
 */
export type EditorRow = { blockId: string | null; depth: number; text: string; runs?: Run[]; type?: BlockType; stub?: true };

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
      const nodes = (first?.content ?? []).map(inlineOf);
      const text = nodes.map((n) => n.text).join('');
      const runs = runsOfNodes(nodes);
      out.push({ blockId, depth, text, ...runsOf(runs ? { runs } : {}), ...typeOf(b.attrs) });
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
    if (name === 'stub') { rows.push({ blockId, depth, text: '', stub: true, pos }); return true; }
    const nodes: Inline[] = [];
    node.firstChild?.forEach((t) => { nodes.push(inlineOf({ type: t.type.name, text: t.text, attrs: t.attrs, marks: t.marks.map((m) => ({ type: m.type.name, attrs: m.attrs })) })); });
    const runs = runsOfNodes(nodes);
    rows.push({ blockId, depth, text: nodes.map((n) => n.text).join(''), ...(runs ? { runs } : {}), ...typeOf(node.attrs), pos });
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
  // The row itself: in its line, or before it, where an image's picture is (step 18c).
  if ($p.parent.type.name === 'line' || ($p.parent.type.name === 'block' && $p.index() === 0)) around.pop();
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
