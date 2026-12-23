// The notes as Markdown files (asked for before the first release: what you
// write here is yours to take anywhere). One file a day, YYYY-MM-DD.md, its
// blocks a nested list in page order, with the pictures they show in files/:
// what Obsidian, Logseq or any editor opens. A day is the day its top-level
// block was written, as the page's day headers and `wb day` count it.
//
// A reference is a link to the block it names (`2026-12-08.md#^a5af66`),
// which ends with that mark (`^a5af66`): Obsidian follows it, others show the
// words. What only Wastebook knows (an answer on an item, a habit done) is
// written in words. The panel and the plans are the AI's, not the notes: left out.
import type { Content } from './content.ts';
import type { Answer, Kind, Props } from './kind.ts';
import type { Block, Store } from './store.ts';
import { dayKey, systemZone } from './time.ts';
import { inSight, shownWords } from './words.ts';

/** The words an export adds, in the language the app is in. */
export type ExportWords = {
  item: string;
  answers: Record<Answer, string>;
  later: (day: string) => string;
  habit: (times: number) => string;
};
export const EXPORT_WORDS: Record<'zh' | 'en', ExportWords> = {
  zh: {
    item: '事项', answers: { done: '办完了', later: '晚点办', drop: '不办了', not_item: '非事项', not_done: '还没完' },
    later: (day) => `${day} 再办`, habit: (n) => `每天 ${n} 次`,
  },
  en: {
    item: 'Item', answers: { done: 'Done', later: 'Later', drop: 'Dropped', not_item: 'Not an item', not_done: 'Not done' },
    later: (day) => `Later, on ${day}`, habit: (n) => `${n} a day`,
  },
};

export type Export = {
  /** File name → its text, days oldest first. */
  days: Map<string, string>;
  /** The names of the pictures the notes show (in files/). */
  images: string[];
};

// What Markdown would read as something else, escaped: marks, links, HTML,
// and what starts a line as a heading, a list, a quote. A `_` inside a word is only itself.
const inline = (t: string): string => t.replace(/[\\`*[\]<]/g, '\\$&').replace(/~~/g, '\\~~').replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_');
const lineStart = (t: string): string => t.replace(/^(\s*)(#{1,6}(?=\s|$)|[-+>](?=\s|$)|>|=+$|-{3,}$)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2');
/** Inline code, fenced by one backtick more than it holds. */
const code = (t: string): string => { const f = '`'.repeat(Math.max(0, ...[...t.matchAll(/`+/g)].map((m) => m[0].length)) + 1); return f.length > 1 ? `${f} ${t} ${f}` : `${f}${t}${f}`; };
const WRAP = { b: '**', i: '*', s: '~~' } as const;

export function exportMarkdown(store: Store, words: ExportWords): Export {
  const zone = store.timeZone() ?? systemZone();
  const top = store.topTimes().map((t) => store.get(t.id)!);
  const outline = store.outline(top, { insideFolded: true });
  const dayOf = new Map<string, string>();
  let day = '';
  for (const { block, depth } of outline) { if (depth === 0) day = dayKey(block.createdAt, zone); dayOf.set(block.id, day); }
  const referred = new Set<string>();
  for (const { block } of outline) for (const r of block.content.runs) if (r.r !== undefined && dayOf.has(r.r)) referred.add(r.r);
  const mark = (id: string) => id.slice(-12);

  const said = (c: Content): string => c.runs.map((r) => {
    if (r.r !== undefined) {
      const to = store.get(r.r);
      const t = inline((inSight(store, to) ? shownWords(store, to) : r.t).replaceAll('\n', ' '));
      return referred.has(r.r) ? `[${t}](${dayOf.get(r.r)}.md#^${mark(r.r)})` : t;
    }
    if (r.t.trim() === '') return r.t;
    // Marks hold no spaces at their ends, or Markdown would not see them.
    const [, before, t, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.t)! as unknown as [string, string, string, string];
    let out = r.m?.includes('code') ? code(t) : inline(t);
    for (const m of ['s', 'i', 'b'] as const) if (r.m?.includes(m)) out = WRAP[m] + out + WRAP[m];
    if (r.h !== undefined) out = `[${out}](<${r.h}>)`;
    return before + out + after;
  }).join('');

  const starts = (b: Block): string => {
    const p: Props = b.props;
    const kinds: Partial<Record<Kind, () => string>> = {
      heading: () => `${'#'.repeat(p.level ?? 1)} `,
      todo: () => (p.done ? '[x] ' : '[ ] '),
      quote: () => '> ',
      item: () => `${words.item}: `,
      response: () => { const a = p.answer === 'later' ? words.later(p.day!) : words.answers[p.answer!]; return `${p.withdrawn ? `~~${a}~~` : a}${b.content.runs.length ? ': ' : ''}`; },
      habit_log: () => { const h = store.get(p.habit!); return `✓ ${h ? inline(shownWords(store, h).replaceAll('\n', ' ')) : ''}${p.amount ? ` ×${p.amount}` : ''}${b.content.runs.length ? ': ' : ''}`; },
      plan_slot: () => (p.time ? `${p.time} ` : ''),
    };
    return kinds[b.kind]?.() ?? '';
  };

  const images = new Set<string>();
  const files = new Map<string, string[]>();
  for (const { block: b, depth } of outline) {
    const name = `${dayOf.get(b.id)}.md`;
    const pad = '    '.repeat(depth);
    let body: string;
    if (b.kind === 'image') {
      images.add(b.props.file!);
      body = `![${said(b.content).replaceAll('\n', ' ')}](files/${b.props.file})`;
    } else {
      const start = starts(b);
      // Its own line breaks (Shift+Enter): two spaces, then the next line under its text; a quote goes on quoting.
      const lines = said(b.content).split('\n');
      body = start + lines.map((l, i) => (i === 0 && start !== '' && b.kind !== 'quote' ? l : lineStart(l))).join(`  \n${pad}  ${b.kind === 'quote' ? '> ' : ''}`);
      if (b.kind === 'habit') body += ` (${words.habit(b.props.times!)})`;
    }
    if (referred.has(b.id)) body += ` ^${mark(b.id)}`;
    (files.get(name) ?? files.set(name, []).get(name)!).push(`${pad}- ${body}`.trimEnd());
  }
  return {
    days: new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, ls]) => [n, ls.join('\n') + '\n'])),
    images: [...images],
  };
}
