// The panel (step 22, ADR 0004), read only. Decided at its review: a region
// of its own that grows down out of the top bar, half the window's height
// until dragged (its bottom edge), the page below it; not a box over the
// page. Its button ('事项 10  待办 2') sits in the bar, right before the
// bar's other buttons, and shows or hides it. Compact, a line a row, on
// the page's grid. An item's row is led by its tag: 事项, 晚点 (put off to a
// day still ahead), or, grey, 办完 / 放下 (a review closed it, shown three
// days); with its title, where it stands, when it is due and how many days
// nothing was written about it. Its blocks hang from the tag on a thread:
// where it started a hollow dot, what came later solid (a closed one, only
// the blocks that say so); each with where it sits and when. Then 待办, the
// to-dos not ticked. A press on a row jumps there (the jump of
// step 17). It changes by itself when the main process sends a new panel (a
// review handed in by Claude Code, a to-do ticked). Everything is text,
// never HTML.
//
// Step 23: an item's answers. Under the pointer, its row's right end (how
// long it has been quiet) gives way to its buttons, the answers it can take
// (`can`, worked out in main): 办完了, 晚点办, 不办了, 非事项; 还没完 on one a
// review closed; 撤回 on the user's own newest answer while it still
// decides (`mine`). Decided at the step's review: every button three
// characters (the page's tags are the same words); a press asks first, in a
// box under the button: what will be written, a box for why (optional: the
// response's own words, which the page lets you edit), and 记下 (Enter);
// Escape or a press elsewhere lets it go. 晚点办 first lists the days it can
// come back: tomorrow, the day after, next Monday, or one picked. Written,
// the answer goes into the notes (main.ts: an item block at the bottom of
// the page, the response under it); taken back, it stays there, struck
// through. The user's own done, 不办了 and 非事项 stay on the panel three
// days, grey, as a review's do.
//
// Step 24 (decided at its start): 写一句, the first of an item's buttons,
// grows the same block with no answer's tag: the user's words on the item,
// written under its item block (core's comment). Enter or the field losing
// the focus with words in it writes them; empty, nothing is written. Step
// 25: an item the user started (另起事项) has no title until a review gives
// it one; its row shows the words it started from, grey, in the title's place.
//
// Step 25b (asked for after using 0.18.3, 2026-12-09): an item takes less of
// the panel. Where it stands (the review's words) is a line of its own under
// its title, as a quote, whole, not cut off after the title; when it is due
// stays by the title. With more than two blocks it shows where it started
// and the last one: two chevrons on the thread between their dots open the
// rest, and close them again. A block's row no longer has the blocks it sits
// in above it (a press on it jumps to the page, where they are).
//
// Step 40b (the user chose A, 2026-12-14): at its top, a section of its own,
// 习惯: every habit, so one set long ago is found and changed without
// scrolling up to it. Its line (`习惯 · 今天 3/7`) folds and opens it, and
// is all that shows folded (this computer's setting, `panelFolded`). Each
// habit a row: the page's tag (grey while paused), its name, today's count as
// dots and `2/4` where times end (`已暂停` when paused); paused ones last. A
// press opens the bar at the window's bottom to do it now (step 41,
// habit-bar.ts); a right press opens its form (habits.ts) under the row,
// written through main, as it may not be on the page.
// Asked for after trying it (2026-12-15): every part of the panel a section
// so, 习惯, 事项, 待办, each led by its line at the tags' left edge, which
// folds and opens it (`panelFolded`); 事项's line carries the review's words
// at its right end (the user chose it of three drawn).
import { PANEL_SECTIONS, PANEL_SHARE, WORDS_MAX, type PanelView, type Answer, type AnswerRequest, type Found, type Panel, type PanelHabit, type PanelItem, type PanelSection, type Settings, type SettingsPatch, type WithdrawRequest } from '../rows.ts';
import { dayOf, weekdayOf, whenOf } from './clock.ts';
import { panelSide, sectionCount } from './habit-words.ts';
import { foot } from './foot.ts';
import { icon, PATHS } from './icons.ts';
import { ANSWER_TAGS } from './kinds.ts';
import { W } from './lang.ts';

export type PanelApi = { panel(): Promise<Panel>; onPanel(fn: (p: Panel) => void): void; setSettings(patch: SettingsPatch): Promise<Settings> };

/** How long ago `at` was, in the largest whole unit: 刚刚, n 分钟前, n 小时前, n 天前. */
export function agoOf(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return W.justNow;
  if (min < 60) return W.minutesAgo(min);
  if (min < 24 * 60) return W.hoursAgo(Math.floor(min / 60));
  return W.daysAgo(Math.floor(min / (24 * 60)));
}

/**
 * The review's words (steps 24 and 25, asked for after trying 0.18.3): how
 * long ago the newest review was handed in, and how many blocks were written
 * or changed since. Step 53: said once, not the time and how long ago both,
 * and nothing about no changes. Null before any review.
 */
export function reviewWords(r: Panel['review'], now = Date.now()): string | null {
  if (!r) return null;
  return W.reviewed(agoOf(r.at, now), r.changed);
}

/** What the button says: ['事项 10', '待办 2']; ['晚点 1'] when only those; ['习惯 3'] when only habits; [] when there is nothing. */
export function buttonWords(p: Panel): string[] {
  const parts = [p.open.length ? `${W.items} ${p.open.length}` : '', p.todos.length ? `${W.todos} ${p.todos.length}` : ''].filter(Boolean);
  if (parts.length === 0 && p.later.length) parts.push(`${W.later} ${p.later.length}`);
  if (parts.length === 0) { // only what was just closed: say how many each way
    for (const [state, word] of Object.entries(CLOSED_TAGS)) {
      const k = p.closed.filter((i) => i.closed?.state === state).length;
      if (k) parts.push(`${word} ${k}`);
    }
  }
  if (parts.length === 0 && p.habits.length) parts.push(`${W.habits} ${p.habits.length}`); // step 40b: only habits: how many, so the panel can still be opened
  return parts;
}

/**
 * A section's line (step 40b): its name and what it holds, as the button
 * says it, so folded it still tells. 习惯: today's count (`sectionCount`);
 * 事项: open ones, then those put off (`事项 2 · 晚点 1`), just `事项` when it
 * holds only closed ones; 待办: how many.
 */
export function headWords(section: PanelSection, p: Panel): { name: string; count: string } {
  if (section === 'habits') return { name: W.habits, count: sectionCount(p.habits) };
  if (section === 'todos') return { name: W.todos, count: String(p.todos.length) };
  return { name: W.items, count: [p.open.length ? String(p.open.length) : '', p.later.length ? `${W.later} ${p.later.length}` : ''].filter(Boolean).join(' · ') };
}

/** The fewest pixels of the window the page keeps under the panel, and the panel itself, when it shows. */
export const PAGE_MIN = 160;
export const PANE_MIN = 72;
/** The lines its edge may rest under, either view's (step 53), and the pixels kept under one, its hairline too. */
const LINES = '.row, .quote, .dhabits';
const UNDER = 5;
/** Where a slot's end, under its start, ends: from the slot's top (page.css: 7px over it, two lines of 24 and 20). */
const SLOT_MIN = 51;

/**
 * The panel's height for a share of a window `height` tall under a bar `bar`
 * tall: the share, or what it holds (`content`, px) if less (asked for after
 * trying 0.18.3: half the window round three rows was mostly empty), kept
 * within what leaves the page its room. The share is a ceiling: dragged past
 * what it holds, it stops there.
 */
export function paneHeight(share: number, height: number, bar: number, content = Infinity, foot = 0): number {
  const most = height - bar - foot - PAGE_MIN; // step 41: the page keeps its room above the habit bar (`foot`, its height) too
  return Math.max(0, Math.min(Math.max(Math.round(share * height), PANE_MIN), Math.ceil(content), most));
}

/** What an answer's button says: the page's tags (three characters each); and 撤回, which takes the user's newest back. */
export const ANSWER_WORDS: Record<Answer, string> = ANSWER_TAGS;
export const WITHDRAW_WORDS = W.withdraw;
/** Step 24: the button that writes the user's own words on an item. */
export const SAY_WORDS = W.say;
/** A closed item's tag (two characters, as every tag on the panel): how it was closed. */
export const CLOSED_TAGS: Record<'done' | 'dropped' | 'gone', string> = W.closed;

/** The day `k` days after `day` (YYYY-MM-DD). Calendar arithmetic, no zone. */
export function addDays(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}

/** The days 晚点 offers after `today`: tomorrow, the day after, and next Monday when it is neither. */
export function laterDays(today: string): { word: string; day: string }[] {
  const out = [{ word: W.tomorrow, day: addDays(today, 1) }, { word: W.dayAfter, day: addDays(today, 2) }];
  const toMonday = 7 - weekdayOf(today); // Monday is 0
  if (toMonday > 2) out.push({ word: W.nextMonday, day: addDays(today, toMonday) });
  return out;
}

/** A day as the page's tags say it: 12月11日. */
const monthDay = (day: string) => { const [, m, d] = day.split('-').map(Number); return W.monthDay(m!, d!); };

/** A day as the panel says it, as the page does (step 53: it had a way of its own, 12-11): 12月11日, with the year when it is not this year's. */
const sayDay = (day: string, now = Date.now()): string => (day.slice(0, 4) === dayOf(now).slice(0, 4) ? monthDay(day) : W.yearMonthDay(day.slice(0, 4), Number(day.slice(5, 7)), Number(day.slice(8))));

/** An item says how long it has been quiet from this many days on (step 53: a day or two says nothing). */
export const QUIET_FROM = 3;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};
const flat = (t: string) => t.replaceAll('\n', ' ');

// One row, on the page's grid (page.css): its mark sits where the page's
// bullets do; the text starts where the page's text starts; when it was
// written ends where the page's times end. The mark (step 53: a tag said
// again what the section's line says): an item's flag, a ✓ once done; a
// habit's ring, as full as today is done (null: paused); a to-do's box; an
// item's block's dot.
type Mark = { glyph: 'item' | 'done' | 'todo' } | { ring: number | null } | { dot: 'start' | 'after' };
function row(cls: string, mark: Mark, main: HTMLElement[], side: string, id: string | null): HTMLElement {
  const r = el('div', `row ${cls}`);
  if (id !== null) r.dataset.id = id;
  const text = el('div', 'text');
  text.append(...main);
  let m: HTMLElement;
  if ('glyph' in mark) {
    m = el('span', `glyph ${mark.glyph}`);
    if (mark.glyph !== 'todo') m.append(icon([...PATHS[mark.glyph]]));
  } else if ('ring' in mark) {
    m = el('span', 'glyph');
    const ring = el('span', `ring${mark.ring === 1 ? ' full' : ''}`);
    ring.style.setProperty('--p', String(mark.ring ?? 0));
    m.append(ring);
  } else {
    m = el('span', `dot ${mark.dot}`);
    m.setAttribute('aria-label', mark.dot === 'start' ? W.start : W.since); // read out, not shown: the dot says it
  }
  r.append(m, text);
  if (side) r.append(el('span', 'side', side));
  return r;
}

function blockRow(mark: Mark, cls: string, f: Found & { gone?: true }): HTMLElement {
  const words = flat(f.text);
  return row(`${cls}${f.gone ? ' gone' : ''}`, mark, [el('span', words === '' ? 'words empty' : 'words', words === '' ? W.emptyBlock : words)],
    whenOf(f.createdAt), f.gone ? null : f.id);
}

/** Step 25b: how an item's blocks show: all of them when two or fewer, or opened; else the first and the last, and how many lie between. */
export function shownBlocks<T>(blocks: T[], opened: boolean): { rows: T[]; hidden: number } {
  if (blocks.length <= 2 || opened) return { rows: blocks, hidden: 0 };
  return { rows: [blocks[0]!, blocks[blocks.length - 1]!], hidden: blocks.length - 2 };
}

/** The two chevrons between two dots on an item's thread (step 25b): at the bottom of where it started, on the line between that row and the next shown, over the thread, taking no room. */
function foldMark(item: string, opened: boolean, n: number): HTMLElement {
  const f = el('span', 'fold');
  f.dataset.fold = item;
  f.dataset.n = String(n);
  f.setAttribute('role', 'button');
  foldAs(f, opened);
  return f;
}
/** The chevrons as opened (up: close them) or not (down: how many it opens). */
function foldAs(f: HTMLElement, opened: boolean): void {
  const words = opened ? W.close : W.openBlocks(f.dataset.n!);
  f.classList.toggle('opened', opened);
  f.title = words; // the action: what a press does
  f.setAttribute('aria-label', words);
  f.replaceChildren(icon([...(opened ? PATHS.fold : PATHS.unfold)]));
}

// An item: its row with its flag, then its blocks on a thread hanging from
// the flag (page.css): where it started a hollow dot, what came later solid.
// Its answers at its row's right end, shown under the pointer.
function itemRows(item: PanelItem, opened: ReadonlySet<string>, whole: ReadonlySet<string>): HTMLElement[] {
  const now = [item.due ? W.due(sayDay(item.due)) : '', item.back ? W.back(sayDay(item.back)) : ''].filter(Boolean).join(' · ');
  // Closed (by a review, or the user's own answer): grey, how at its right end; a press goes to the block that says so.
  const [cls, how] = item.closed ? ['item closed', CLOSED_TAGS[item.closed.state]] : item.back ? ['item later', W.later] : ['item', ''];
  const to = item.closed ? item.closed.at ?? item.after[0]?.id ?? null : item.start && !item.start.gone ? item.start.id : null;
  // Step 25: not titled yet (the user started it): the words it started from, in the title's place; not again below.
  const untitled = item.title === '' && item.start !== null;
  const title = untitled ? el('span', 'title untitled', flat(item.start!.text)) : el('span', 'title', item.title);
  const head = row(cls, { glyph: item.closed?.state === 'done' ? 'done' : 'item' },
    [title, ...(now ? [el('span', 'now', now)] : [])],
    how || (item.quiet >= QUIET_FROM ? W.quiet(item.quiet) : ''), to);
  head.dataset.item = item.id;
  if (item.can.length || item.mine || item.say) {
    const acts = el('span', 'acts');
    if (item.say) {
      const b = el('button', 'act', SAY_WORDS);
      b.type = 'button';
      b.dataset.answer = 'comment';
      acts.append(b);
    }
    for (const a of item.can) {
      const b = el('button', 'act', ANSWER_WORDS[a]);
      b.type = 'button';
      b.dataset.answer = a;
      acts.append(b);
    }
    if (item.mine) {
      const b = el('button', 'act', WITHDRAW_WORDS);
      b.type = 'button';
      b.dataset.answer = 'withdraw';
      b.dataset.response = item.mine;
      acts.append(b);
    }
    head.append(acts);
  }
  const g = el('div', 'group');
  g.append(head);
  // Where it stands, under the title, as a quote (step 25b). Asked for
  // after trying it: one line, at most two thirds of the row, cut with an
  // ellipsis; a press on a cut one shows it whole, and again one line.
  if (item.progress.trim() !== '') {
    const q = el('div', `quote${whole.has(item.id) ? ' whole' : ''}`, item.progress);
    q.dataset.quote = item.id;
    g.append(q);
  }
  const blocks = [...(item.start && !untitled ? [{ dot: 'start' as const, f: item.start }] : []), ...item.after.map((f) => ({ dot: 'after' as const, f }))];
  // More than two: all drawn, those between the first and the last in a
  // box of their own (`.more`), no height until opened, so opening and
  // closing slide them (`fold` in startPanel) and nothing is drawn again.
  const open = opened.has(item.id);
  const drawn = blocks.map((b) => blockRow({ dot: b.dot }, b.dot, b.f));
  if (drawn.length > 2) {
    drawn[0]!.append(foldMark(item.id, open, shownBlocks(blocks, false).hidden));
    const more = el('div', `more${open ? ' open' : ''}`);
    more.append(...drawn.slice(1, -1));
    g.append(drawn[0]!, more, drawn.at(-1)!);
  } else g.append(...drawn);
  return [g];
}

// Step 40b: a section. Its line, at the page's own left edge: its words and a
// chevron (down while folded, up while open), which fold and open it, and
// anything else the line says at its right end (事项's: the review's); then
// a box of its rows, no height while folded (as an item's blocks between:
// opened and closed in place, `sectionFold` in startPanel). With no rows
// (事项 with only a review) its line folds nothing, so it is not a button.
function section(name: PanelSection, words: { name: string; count: string }, body: HTMLElement[], folded: boolean, aside: HTMLElement | null): HTMLElement {
  const g = el('div', `section ${name}`);
  g.dataset.section = name;
  const line = el('div', 'sline');
  const head = el('div', 'shead');
  const said = el('span', 'swords', words.name);
  if (words.count) said.append(' ', el('span', 'c', words.count));
  head.append(said);
  if (body.length) {
    head.setAttribute('role', 'button');
    head.append(el('span', 'chev'));
    foldHead(head, folded);
  }
  line.append(head, ...(aside ? [aside] : []));
  const box = el('div', `srows${folded ? '' : ' open'}`);
  box.append(...body);
  g.append(line, box);
  return g;
}
/** A section's line as folded or not: its chevron, and what a press does. */
function foldHead(head: HTMLElement, folded: boolean): void {
  const words = folded ? W.open : W.close;
  head.title = words;
  head.setAttribute('aria-expanded', String(!folded));
  head.querySelector('.chev')!.replaceChildren(icon([...(folded ? PATHS.unfold : PATHS.fold)]));
}
function habitRow(h: PanelHabit): HTMLElement {
  const side = panelSide(h.type, h.done);
  const r = row(`habit${h.type.paused ? ' paused' : ''}`, { ring: side.ring }, [el('span', h.name === '' ? 'words empty' : 'words', h.name === '' ? W.emptyBlock : h.name)], side.words, h.id);
  r.dataset.habit = h.id;
  if (!h.type.paused) { // read out: the ring says it to the eye
    const ring = r.querySelector('.ring')!;
    ring.setAttribute('role', 'img');
    ring.setAttribute('aria-label', W.todayCount(h.done, h.type.times));
  }
  return r;
}

/** What the panel's answers need from the page (main.ts): write one, take one back, and the editor's focus (the box's field takes it, and gives it back). */
export type PanelActs = { answer(req: AnswerRequest): void; withdraw(req: WithdrawRequest): void; comment(req: { item: string; words: string }): void; editorHasFocus(): boolean; refocus(): void; caretBottom(): number | null; habitForm(h: PanelHabit, under: DOMRect, x: number, y: number): void; habitBar(id: string): void };

/**
 * How far along a slide of the panel's edge is, at `u` (0 to 1) of
 * `SLIDE_MS`: the curve `cubic-bezier(0.32, 0.72, 0, 1)`, a drawer's ease-out
 * (decided after trying perf-feel, 2026-12-13: the quartic of 420 ms went
 * four tenths of the way in its first 50 ms and then crept for 300, which
 * read as stiff). It starts less abruptly and settles sooner. Never past its
 * place. Found in 0.18.3 (steps 24 and 25): the spring of step 23's third
 * round went 1.5% past its place, and since the panel keeps one height
 * while it slides, going past opened a gap under the bar where the page
 * showed through. Forward only, and exactly 1 at u = 1.
 */
export function ease(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  // The curve's x and y at t, for control points (0.32, 0.72) and (0, 1).
  const x = (t: number) => 3 * (1 - t) ** 2 * t * 0.32 + t ** 3;
  const y = (t: number) => 3 * (1 - t) ** 2 * t * 0.72 + 3 * (1 - t) * t ** 2 + t ** 3;
  // x rises with t: find the t where x is u by halving.
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (x(mid) < u) lo = mid; else hi = mid; }
  return Math.min(1, y((lo + hi) / 2));
}
export const SLIDE_MS = 260;
const CARET_ROOM = 24; // px kept under the caret's line when the panel pushes the page down

/**
 * Step 47: the panel's other view, the day's timeline (timeline.ts): its
 * box, its button, whether there is a plan to show, and what to do once it
 * is shown (scroll to now). panel.ts places it as it places the items.
 */
export type DayView = { el: HTMLElement; button: HTMLButtonElement; has(): boolean; opened(list: HTMLElement): void; fit: (() => void) | null };

export function startPanel(api: PanelApi, first: Panel, settings: Settings, go: (id: string) => boolean, acts: PanelActs, day: DayView | null = null): { button: HTMLButtonElement; redraw(): void; update(s: Settings): void; show(p: Panel): void; current(): Panel; refit(): void; reveal(item: string): boolean } {
  const top = document.querySelector<HTMLElement>('.topbar')!;
  const bar = top.querySelector<HTMLElement>('.bar')!;
  const root = document.documentElement;

  const button = el('button', 'tool count itemsbtn'); // step 47: 今天's (timeline.ts) is the other
  button.type = 'button';
  button.title = W.panel;
  button.setAttribute('aria-label', W.panel);
  button.addEventListener('mousedown', (e) => e.preventDefault()); // never takes the caret from the editor

  const pane = el('section', 'pane');
  pane.setAttribute('aria-label', W.panel);
  const list = el('div', 'list');
  const rows = el('div', 'rows');
  list.append(rows, ...(day ? [day.el] : []));
  const grip = el('div', 'grip');
  pane.append(list, grip);
  top.append(pane);

  let shown = first;
  let s = settings;
  // Step 47: which view shows: the timeline when chosen and there is a plan
  // to show, else the items. Each keeps its own height and where it was
  // scrolled to.
  const viewOf = (): PanelView => (s.panelView === 'day' && day?.has() ? 'day' : 'items');
  let view: PanelView = viewOf();
  // As it was left, from the start: opened on the timeline, the timeline is what shows (found at
  // acceptance: only the items were shown, the timeline left hidden, so the panel was empty and 今天
  // hid it).
  rows.hidden = view !== 'items';
  if (day) day.el.hidden = view !== 'day';
  const scrolled: Record<PanelView, number> = { items: 0, day: 0 };
  const active = () => (view === 'day' && day ? day.el : rows);
  const showView = (laidOut: boolean) => {
    const v = viewOf();
    if (v === view) return false;
    // Where each was scrolled to, kept only while it was laid out (shown
    // before this placing): a pane just shown is scrolled on the next frame,
    // never in the same task (Chromium renders the subtree it had hidden, and
    // says so; found at step 47).
    if (laidOut) scrolled[view] = list.scrollTop;
    view = v;
    rows.hidden = view !== 'items';
    if (day) day.el.hidden = view !== 'day';
    const to = scrolled[view];
    if (laidOut) list.scrollTop = to;
    else if (view === 'items') requestAnimationFrame(() => { list.scrollTop = to; });
    return true;
  };
  let at = bar.offsetHeight; // where its edge is seen, in px, as of the last slide's end or stop (--top-h is already the end's while it slides)
  let placed = false; // the first placing comes before the page has anything to move
  // riders: what moves with the edge on its frames (step 25b: a box of an item's blocks growing), called with how far along it is.
  let sliding: { goal: number; stop(): void; ride(r: (e: number) => void): void } | null = null;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const setTop = (h: number) => root.style.setProperty('--top-h', `${h}px`); // CSSOM, which the CSP allows

  // Move its edge to `h`. The page's part moves with the edge, pushed down
  // and pulled back up (decided at step 23's third round; at step 22 it kept
  // still and the panel came over it): its blocks stay where they are in the
  // page, the page starts lower. One thing is never pushed out of sight: the
  // caret's line, if in sight. Once it reaches the window's bottom, the page
  // scrolls by the rest, so it stays there.
  const moveTo = (h: number) => {
    const d = h - at;
    const c = d > 0 ? acts.caretBottom() : null;
    const room = c === null || c < at || c > window.innerHeight ? Infinity : Math.max(0, window.innerHeight - foot.h - CARET_ROOM - c);
    const over = Math.max(0, d - room);
    // Where to scroll, worked out first: the new height changes how far the
    // page can scroll, and the browser clamps to that before a scrollTo.
    const want = window.scrollY + over;
    setTop(h);
    if (over > 0) window.scrollTo(0, want);
    at = h;
  };
  const settle = (show: boolean) => {
    pane.hidden = !show;
    top.classList.toggle('with-pane', show);
    pane.classList.remove('sliding');
    lift(null);
  };
  // What a slide moves, as seen (CSSOM transforms, which the CSP allows):
  // the panel's edge and rows, the page under it, the path hanging from the
  // edge. null: nothing lifted, the layout as it is.
  const page = document.querySelector<HTMLElement>('main')!;
  // `rows`, while it changes height shown (step 25b): the panel moves up by
  // as much as its rows move down, so they hold still while its edge moves,
  // and they are cut at its edge.
  const lift = (to: { pane: number; page: number; path: number; rows?: number } | null) => {
    const path = document.querySelector<HTMLElement>('.path');
    pane.style.transform = to ? `translateY(${to.pane}px)` : '';
    list.style.transform = to?.rows ? `translateY(${to.rows}px)` : '';
    list.style.clipPath = to?.rows ? `inset(0 0 ${to.rows}px 0)` : '';
    page.style.transform = to && to.page ? `translateY(${to.page}px)` : '';
    if (path) path.style.transform = to && to.path ? `translateY(${to.path}px)` : '';
    if (!to) pane.style.height = '';
  };
  // From where it is to `goal` on the ease (step 23's fourth round: it
  // dropped frames). The layout jumps to the end at once, the one layout of
  // the slide; then only what is seen moves, with transforms. The page
  // moves with the edge until it has moved as far as the end puts it (never
  // further: the caret's line stays in sight; at the page's end it stays).
  // Shown before and after (a draft block grown or gone, blocks opened or
  // closed: step 25b, where it jumped), its rows hold still and only its
  // edge moves; coming or going, its rows ride on the edge.
  //
  // Coming or going, the transforms are handed to the compositor as one
  // animation per element (`perf-feel`: driven from the page's frames, half
  // of a slide's frames at 120 Hz went out without the page's part, and the
  // panel stood still on them). The compositor moves them on every frame
  // whatever the page is doing. Shown before and after, the rows' clip
  // changes too, which the compositor cannot run: those slides keep
  // stepping on the page's frames.
  const slide = (goal: number, show: boolean, inPlace = false) => {
    const content = (page.firstElementChild as HTMLElement | null) ?? page;
    const bar0 = bar.offsetHeight, h0 = at;
    const seen = content.getBoundingClientRect().top; // where the page is seen now, lifted or not
    const c = goal > h0 ? acts.caretBottom() : null;
    const room = c === null || c < h0 || c > window.innerHeight ? Infinity : Math.max(0, window.innerHeight - foot.h - CARET_ROOM - c);
    const over = Math.max(0, goal - h0 - room);
    lift(null);
    const want = window.scrollY + over; // worked out first: the new height changes how far the page can scroll
    setTop(goal);
    if (over > 0) window.scrollTo(0, want);
    const moved = content.getBoundingClientRect().top - seen; // how far the end puts the page from where it is seen
    const full = Math.max(h0, goal) - bar0;
    pane.style.height = `${full}px`;
    pane.classList.add('sliding');
    // Where the edge is, and what is lifted how far, at `u` of the way.
    const when = (u: number) => {
      const h = u >= 1 ? goal : Math.max(bar0, h0 + (goal - h0) * ease(u));
      const so = Math.min(Math.max(h - h0, Math.min(0, moved)), Math.max(0, moved));
      return { h, lift: { pane: h - bar0 - full, page: so - moved, path: h - goal, ...(inPlace ? { rows: full - (h - bar0) } : {}) } };
    };
    const t0 = performance.now();
    const riders: ((e: number) => void)[] = [];
    let done = false;
    let anims: Animation[] = [];
    const along = () => Math.min(1, (anims.length ? Number(anims[0]!.currentTime ?? 0) : performance.now() - t0) / SLIDE_MS);
    const end = () => {
      if (done) return;
      done = true;
      at = goal;
      for (const r of riders) r(1);
      sliding = null;
      settle(show);
      for (const a of anims) a.cancel(); // after settle: the layout is the end's, which is where they leave everything
    };
    // The riders (step 25b: a box of an item's blocks growing) change
    // heights, so they need the page's frames; started only when one comes.
    let riding = false;
    const ride = () => {
      if (done) return;
      const e = ease(along());
      for (const r of riders) r(e);
      let ran = false;
      const go = () => { if (!ran) { ran = true; ride(); } };
      requestAnimationFrame(go);
      setTimeout(go, 50);
    };
    const stop = () => {
      if (done) return;
      done = true;
      const { h, lift: l } = when(along());
      at = h;
      for (const a of anims) a.cancel();
      lift(l); // held where it is seen: the next slide starts from here
      sliding = null;
      for (const r of riders) r(1);
    };
    sliding = { goal, stop, ride: (r) => { riders.push(r); if (!riding && !inPlace) { riding = true; ride(); } } };
    if (inPlace) {
      const step = () => {
        if (done) return;
        const u = along();
        const { h, lift: l } = when(u);
        for (const r of riders) r(ease(u));
        at = h;
        if (u >= 1) { end(); return; }
        lift(l);
        // A frame, or, where frames do not come (a window not on screen), a moment.
        let ran = false;
        const go = () => { if (!ran) { ran = true; step(); } };
        requestAnimationFrame(go);
        setTimeout(go, 50);
      };
      step();
      return;
    }
    const N = 40; // points on the curve; straight between them (the quartic's first tenth is the steepest: 1.6% of the way between two)
    const marks = Array.from({ length: N + 1 }, (_, i) => when(i / N).lift);
    const track = (el: HTMLElement | null, of: (l: { pane: number; page: number; path: number }) => number): Animation | null =>
      el ? el.animate(marks.map((l, i) => ({ offset: i / N, transform: `translateY(${of(l)}px)` })), { duration: SLIDE_MS, easing: 'linear', fill: 'forwards' }) : null;
    anims = [track(pane, (l) => l.pane), track(page, (l) => l.page), track(document.querySelector<HTMLElement>('.path'), (l) => l.path)].filter((a): a is Animation => a !== null);
    // While it slides the edge is wherever the compositor has it; `at` is
    // read only once it ends or is stopped.
    void anims[0]!.finished.then(end, () => {});
    // Where frames do not come (a window not on screen) the animations may
    // not run: it ends on time all the same.
    setTimeout(end, SLIDE_MS + 50);
  };

  // How tall it is with nothing scrolled away: its rows, the list's padding
  // round them, its border. Read from the rows, not the list's scrollHeight,
  // which is never less than the list's own height. A box growing or
  // shrinking (`grow`) counts at the height it is going to: measured
  // mid-way (step 40b: the settings, saved as the 习惯 section folded, came
  // back while it slid), the panel slid back to the height it was leaving.
  const growing = new Map<HTMLElement, number>();
  const content = () => {
    const was = pane.hidden;
    pane.hidden = false; // measured, and put back, before anything is drawn (placeNow shows it first when it comes, so this is for a pane already shown)
    const l = getComputedStyle(list), p = getComputedStyle(pane);
    let still = 0;
    for (const [box, to] of growing) if (box.isConnected) still += box.offsetHeight - to;
    const h = active().offsetHeight - still + parseFloat(l.paddingTop) + parseFloat(l.paddingBottom) + parseFloat(p.borderTopWidth) + parseFloat(p.borderBottomWidth);
    pane.hidden = was;
    return h;
  };
  // Step 53: with more to show than there is room for, its edge rests under a
  // whole line, not through one: `h` (its height) less what is cut of the
  // next. A line that leads what is under it (a section's, an item's title
  // with a quote) is not the last one shown. Not while its edge is dragged:
  // then it follows the pointer, and rests once let go. Boxes growing or
  // shrinking count at the height they are going to, as in `content`.
  const wholeRows = (h: number): number => {
    if (h >= content() || document.body.dataset.resizing) return h;
    const top0 = active().getBoundingClientRect().top;
    let best = 0;
    for (const e of active().querySelectorAll<HTMLElement>(LINES)) {
      if (e.closest('.srows:not(.open), .more:not(.open)') || e.nextElementSibling?.classList.contains('quote')) continue;
      const slot = e.closest('.dslot'); // a slot's two times stand beside its first two lines, or below its only one
      let y = Math.max(e.getBoundingClientRect().bottom, slot ? slot.getBoundingClientRect().top + SLOT_MIN : 0) - top0;
      for (const [box, to] of growing) if (box.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING && !box.contains(e)) y += to - box.offsetHeight;
      if (y + UNDER > h) break;
      best = Math.max(best, y + UNDER);
    }
    return best >= PANE_MIN ? Math.round(best) : h;
  };
  // Show or hide it, at its height: on the ease when it comes and goes
  // (`slide`), at once when its edge is dragged or the window resized.
  let placing = false;
  const place = (slow = false) => {
    placing = true;
    try { placeNow(slow); } finally { placing = false; }
  };
  const placeNow = (slow: boolean) => {
    const words = buttonWords(shown);
    const show = s.panel && (viewOf() === 'day' || words.length > 0);
    const shownBefore = !pane.hidden;
    // Coming: shown before anything is measured. Measured hidden (shown for
    // the moment and hidden again, as it was until step 47), Chromium
    // renders the hidden subtree and says so; found at step 47.
    if (show && pane.hidden) { pane.hidden = false; top.classList.add('with-pane'); if (cutStale) markCut(); }
    const switched = showView(shownBefore);
    button.hidden = words.length === 0;
    button.setAttribute('aria-pressed', String(show && view === 'items'));
    if (day) { day.button.hidden = !day.has(); day.button.setAttribute('aria-pressed', String(show && view === 'day')); }
    const next = bar.offsetHeight + (show ? wholeRows(paneHeight(view === 'day' ? s.dayShare : s.panelShare, window.innerHeight, bar.offsetHeight, content(), foot.h)) : 0);
    if (show && view === 'day' && (switched || pane.hidden)) requestAnimationFrame(() => day?.opened(list)); // on now, once laid out
    if (sliding?.goal === next) return; // on its way there already
    sliding?.stop();
    if (!show) closeDraft(false);
    if (!placed) { setTop(next); at = next; placed = true; settle(show); return; }
    if (next === at) { settle(show); return; }
    if (slow && !reduce.matches) { slide(next, show, shownBefore && show); return; }
    moveTo(next);
    settle(show);
  };
  // An answer (decided at step 23's third round, B of three drawn): a press
  // grows, under the item's row, the block it will write, as the page will
  // show it: a dot, the answer's tag, the caret where its words go (why, if
  // anything; an empty field shows 理由), when. Enter (not while an input
  // method is choosing) writes it, and it drops away; the field losing the
  // focus writes it only with words in it (decided at step 23's fourth round:
  // an empty one let go, so a stray press writes nothing); Escape lets it go.
  // 晚点办 asks its day in the block first: until one is taken nothing is
  // written. The window losing the focus is neither: it waits. 撤回 asks
  // nothing (fourth round: a second press was not a thing anyone would
  // guess): the block it takes back is struck through where the panel shows
  // it, and taken back.
  // Items whose blocks are all shown, and whose quote is shown whole (step 25b), until the app is closed.
  const opened = new Set<string>();
  const whole = new Set<string>();
  type Draft = { id: string; answer: Answer | 'withdraw' | 'comment'; response?: string; day?: string; refocus: boolean; row: HTMLElement; inPlace?: true; why: HTMLInputElement | null; button: HTMLElement; sent?: true };
  const filled = (d: Draft) => (d.why?.value.trim() ?? '') !== '';
  let draft: Draft | null = null;
  let stale = false; // a panel came while drafting: drawn once it ends, so the field is never pulled from under the caret
  let quiet = false; // the field's focus moving to the date picker: not an answer
  const closeDraft = (back = true) => {
    const d = draft;
    if (!d) return;
    draft = null;
    if (d.inPlace) { d.row.classList.remove('draft', 'struck'); d.row.removeAttribute('tabindex'); d.row.getAnimations().forEach((a) => a.cancel()); }
    else d.row.remove();
    d.button.classList.remove('asking');
    d.button.closest('.row')?.classList.remove('choosing');
    if (back && d.refocus) acts.refocus();
    if (stale) { stale = false; draw(); }
    else if (!placing) place(true); // the block it grew is gone: as tall as what it holds again
  };
  const write = (d: Draft, back: boolean, now = false) => {
    if (d.sent || draft !== d) return;
    if (d.answer === 'later' && !d.day) { closeDraft(back); return; }
    if (d.answer === 'comment' && !filled(d)) { closeDraft(back); return; } // step 24: no words, nothing to write
    d.sent = true;
    const words = d.why?.value.trim() ?? '';
    const { id, answer, response, day } = d;
    let gone = false;
    const send = () => {
      if (gone) return;
      gone = true;
      if (draft === d) closeDraft(back);
      if (answer === 'withdraw') acts.withdraw({ item: id, response: response! });
      else if (answer === 'comment') acts.comment({ item: id, words });
      else acts.answer({ item: id, answer, ...(day !== undefined ? { day } : {}), ...(words ? { words } : {}) });
    };
    // It drops away, toward the page it goes to.
    if (now || reduce.matches) { send(); return; }
    d.row.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(10px)', opacity: 0 }], { duration: 160, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }).finished.then(send, send);
    setTimeout(send, 200); // where frames do not come (a window not on screen), all the same
  };
  const openDraft = (id: string, answer: Answer | 'withdraw' | 'comment', button: HTMLElement, response?: string) => {
    const head = button.closest<HTMLElement>('.row')!;
    const refocus = draft ? draft.refocus : acts.editorHasFocus();
    const words = draft && draft.id === id ? draft.why?.value ?? '' : '';
    // Another answer on the same item: it takes the words typed so far. Another item's: the one before is written, as when it loses the focus.
    if (draft) { const d = draft; if (d.id !== id && filled(d)) write(d, false, true); else closeDraft(false); }
    if (draft) closeDraft(false); // a 晚点办 with no day: nothing to write
    // 撤回: at once. The block it takes back, if the panel shows it (its words, under the item), is struck through and drops away.
    if (answer === 'withdraw') {
      const there = head.parentElement?.querySelector<HTMLElement>(`.row:not([data-item])[data-id="${CSS.escape(response!)}"]`);
      there?.classList.add('draft', 'struck');
      draft = { id, answer, response: response!, refocus, row: there ?? head, inPlace: true, why: null, button };
      write(draft, true, !there);
      return;
    }
    const r = el('div', 'row after draft');
    const text = el('div', 'text');
    const tag = el('span', 'atag');
    let why: HTMLInputElement;
    why = el('input', 'why');
    why.type = 'text';
    why.maxLength = WORDS_MAX;
    why.value = words;
    if (answer !== 'comment') {
      tag.textContent = ANSWER_WORDS[answer];
      why.placeholder = W.why; // what goes there, asked for at step 23's fourth round (an empty field otherwise reads as nothing to fill)
      text.append(tag);
    } // step 24: 写一句 writes a block of the user's own words: no tag, and its field empty as the page's are
    if (answer === 'later') text.append(...dayChips(r, tag));
    text.append(why);
    const dot = el('span', 'dot after');
    r.append(dot, text, el('span', 'side', whenOf(Date.now())));
    const q = head.nextElementSibling;
    (q?.classList.contains('quote') ? q : head).after(r); // under where it stands, if the review said
    head.classList.add('choosing');
    button.classList.add('asking');
    if (!reduce.matches) r.animate([{ height: '0px', opacity: 0 }, { height: `${r.offsetHeight}px`, opacity: 1 }], { duration: 220, easing: 'cubic-bezier(0.2, 0.9, 0.1, 1)' });
    listen({ id, answer, ...(response ? { response } : {}), refocus, row: r, why, button });
    place(true); // as tall as what it holds, now with the block it grew
  };
  const listen = (d: Draft) => {
    const r = d.row, why = d.why;
    draft = d;
    r.addEventListener('keydown', (e) => {
      if (draft !== d) return;
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); write(d, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDraft(); }
    });
    r.addEventListener('focusout', (e) => {
      if (quiet || draft !== d || r.contains(e.relatedTarget as Node | null)) return;
      if (!document.hasFocus()) return; // the window went to the back: the field has it again when it comes back
      if (filled(d)) write(d, false);
      else closeDraft(false); // nothing typed: a stray press, not an answer
    });
    (why ?? r).focus({ preventScroll: true });
    if (why) why.setSelectionRange(why.value.length, why.value.length);
  };
  // 晚点办's days, in the block before its words: tomorrow, the day after,
  // next Monday, or a day picked (the system's date picker, from tomorrow
  // on). A day taken goes into the tag; the chips go.
  const dayChips = (r: HTMLElement, tag: HTMLElement): HTMLElement[] => {
    const today = dayOf(Date.now());
    const take = (day: string) => {
      const d = draft;
      if (!d || d.row !== r) return;
      d.day = day;
      tag.textContent = `${ANSWER_WORDS.later} · ${monthDay(day)}`;
      r.querySelectorAll('.day').forEach((c) => c.remove());
      quiet = false;
      d.why?.focus({ preventScroll: true });
    };
    const chips: HTMLElement[] = laterDays(today).map(({ word, day }) => {
      const o = el('button', 'day', word);
      o.type = 'button';
      o.title = sayDay(day);
      o.addEventListener('mousedown', (e) => e.preventDefault()); // the field keeps the focus
      o.addEventListener('click', () => take(day));
      return o;
    });
    const other = el('label', 'day other');
    const input = el('input', 'date-input');
    input.type = 'date';
    input.min = addDays(today, 1);
    input.addEventListener('change', () => { if (input.value && input.value > today) take(input.value); });
    input.addEventListener('blur', () => { if (quiet) { quiet = false; draft?.why?.focus({ preventScroll: true }); } });
    other.append(el('span', 'word', W.pickDay), input);
    other.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
    other.addEventListener('click', (e) => { if (e.target !== input) { e.preventDefault(); quiet = true; try { input.showPicker(); } catch { input.focus(); } } });
    return [...chips, other];
  };

  const draw = () => {
    if (draft) { stale = true; return; }
    // Each part a word and its number: the number in ink, the word a step lighter.
    button.replaceChildren(...buttonWords(shown).map((w) => {
      const [word, n] = w.split(' ') as [string, string];
      const part = el('span', 'part');
      part.append(el('span', 'word', word), el('span', 'n', n));
      return part;
    }));
    const y = list.scrollTop;
    const said = reviewWords(shown.review);
    const items = [...shown.open, ...shown.later, ...shown.closed].flatMap((i) => itemRows(i, opened, whole));
    const folded = (n: PanelSection) => s.panelFolded.includes(n);
    rows.replaceChildren(
      ...(shown.habits.length ? [section('habits', headWords('habits', shown), shown.habits.map(habitRow), folded('habits'), null)] : []),
      ...(items.length || said ? [section('items', headWords('items', shown), items, folded('items'), said ? el('span', 'review', said) : null)] : []),
      ...(shown.todos.length ? [section('todos', headWords('todos', shown), shown.todos.map((f) => blockRow({ glyph: 'todo' }, 'todo', f)), folded('todos'), null)] : []),
    );
    markCut();
    list.scrollTop = y;
    place(true);
  };

  // Step 25b: which quotes are cut (their words run past two thirds of the
  // row): only those can be pressed open. Measured shown, as `content` is.
  // Hidden, not measured (step 47: Chromium renders the hidden subtree and
  // says so): measured once it shows.
  let cutStale = false;
  const markCut = () => {
    if (pane.hidden) { cutStale = true; return; }
    cutStale = false;
    const was = pane.hidden;
    pane.hidden = false;
    rows.querySelectorAll<HTMLElement>('.quote').forEach((q) => q.classList.toggle('cut', q.classList.contains('whole') || q.scrollWidth > q.clientWidth + 1));
    pane.hidden = was;
  };
  // A cut quote pressed: shown whole, wrapping in the same width; pressed
  // again, one line. Its height slides as the blocks' do.
  const quoteOpen = (q: HTMLElement) => {
    if (!q.classList.contains('cut')) return;
    const id = q.dataset.quote!;
    const open = !whole.has(id);
    if (open) whole.add(id); else whole.delete(id);
    const from = halt(q);
    q.classList.toggle('whole', open);
    const to = q.offsetHeight;
    place(true);
    grow(q, from, to);
  };
  // A box pressed again while it still grows (step 40b: pressed twice
  // quickly, the panel stayed at the height the first press left): its height
  // as seen now, then nothing of the first press left on it, so the next
  // measure is its own. What it goes from.
  const halt = (box: HTMLElement): number => {
    const seen = box.offsetHeight;
    box.getAnimations().forEach((a) => a.cancel());
    box.style.height = '';
    growing.delete(box);
    return seen;
  };
  // A box in the panel going from one height to another as the edge moves:
  // on the edge's own frames when it slides (the same clock and curve, so
  // the rows under it and the edge stay together); else (the panel at its
  // most, its edge still) on the same curve by itself.
  const grow = (box: HTMLElement, from: number, to: number) => {
    if (reduce.matches || from === to) return;
    growing.set(box, to);
    if (sliding) {
      box.style.height = `${from}px`; // CSSOM, which the CSP allows
      const mine = () => growing.get(box) === to;
      sliding.ride((e) => { if (!mine()) return; box.style.height = e >= 1 ? '' : `${from + (to - from) * e}px`; if (e >= 1) growing.delete(box); }); // a press since then owns the box
      return;
    }
    const a = box.animate(Array.from({ length: 21 }, (_, i) => ({ height: `${from + (to - from) * ease(i / 20)}px` })), { duration: SLIDE_MS, easing: 'linear' });
    const done = () => { if (growing.get(box) === to) growing.delete(box); };
    void a.finished.then(done, done);
  };

  // Step 25b: an item's blocks between its first and last, opened or closed
  // in place (asked for after trying it: drawn again, the panel jumped).
  // Their box grows or shrinks on the curve the panel's edge slides on, at
  // once, so the rows below and the edge move together.
  const foldOpen = (f: HTMLElement) => {
    const id = f.dataset.fold!;
    const more = f.closest('.group')?.querySelector<HTMLElement>(':scope > .more');
    if (!more) return;
    const open = !opened.has(id);
    if (open) opened.add(id); else opened.delete(id);
    const from = halt(more);
    more.classList.toggle('open', open);
    foldAs(f, open);
    const to = more.offsetHeight;
    place(true); // as tall as what it holds, measured at the end
    grow(more, from, to);
  };

  // Step 40b: a section folded or opened, in place as an item's blocks
  // are (`slow`; at once to show a row in it); kept on this computer.
  const sectionFold = (g: HTMLElement, slow = true) => {
    const name = g.dataset.section as PanelSection;
    const head = g.querySelector<HTMLElement>(':scope > .sline > .shead[role="button"]');
    const box = g.querySelector<HTMLElement>(':scope > .srows');
    if (!head || !box) return;
    const fold = !s.panelFolded.includes(name);
    s = { ...s, panelFolded: PANEL_SECTIONS.filter((x) => (x === name ? fold : s.panelFolded.includes(x))) };
    void api.setSettings({ panelFolded: s.panelFolded });
    const from = halt(box);
    box.classList.toggle('open', !fold);
    foldHead(head, fold);
    if (!slow) return;
    const to = box.offsetHeight;
    place(true);
    grow(box, from, to);
  };

  // Each button shows its view, or hides the panel when it shows already (step 47: 今天 and 事项 switch in place).
  const press = (v: PanelView) => {
    const on = s.panel && view === v;
    s = { ...s, panel: !on, panelView: v };
    place(true);
    void api.setSettings({ panel: s.panel, panelView: v });
  };
  button.addEventListener('click', () => press('items'));
  day?.button.addEventListener('click', () => press('day'));
  if (day) day.fit = () => { if (view === 'day') place(true); };
  rows.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('.draft')) return; // its field takes the caret
    e.preventDefault(); // the caret stays where it was until the jump moves it
    if (e.button !== 0 || e.ctrlKey) return; // a right press (step 40b: a habit's form, on contextmenu) never jumps
    if ((e.target as HTMLElement).closest('.acts')) return; // an answer, on its click
    const head = (e.target as HTMLElement).closest<HTMLElement>('.shead');
    if (head) { if (head.getAttribute('role') === 'button') sectionFold(head.closest<HTMLElement>('.section')!); return; } // step 40b
    const fold = (e.target as HTMLElement).closest<HTMLElement>('.fold');
    if (fold) { foldOpen(fold); return; } // step 25b: open or close an item's blocks, no jump
    const quote = (e.target as HTMLElement).closest<HTMLElement>('.quote');
    if (quote) { quoteOpen(quote); return; }
    const habit = (e.target as HTMLElement).closest<HTMLElement>('.row[data-habit]');
    if (habit) { acts.habitBar(habit.dataset.habit!); return; } // step 41: the bar, to do it now (step 40b went to it)
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row[data-id]');
    if (r) go(r.dataset.id!);
  });
  // Step 40b: a right press on a habit opens its form under its row.
  rows.addEventListener('contextmenu', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row[data-habit]');
    if (!r) return;
    e.preventDefault();
    const h = shown.habits.find((x) => x.id === r.dataset.habit);
    if (h) acts.habitForm(h, r.querySelector('.text')!.getBoundingClientRect(), e.clientX, e.clientY);
  });
  rows.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.act');
    const id = b?.closest<HTMLElement>('.row')?.dataset.item;
    if (!b || !id) return;
    if (draft && draft.button === b) { (draft.why ?? draft.row).focus({ preventScroll: true }); return; } // pressed again: nothing new, the caret stays in its words
    openDraft(id, b.dataset.answer as Answer | 'withdraw' | 'comment', b, b.dataset.response);
  });

  // Its bottom edge, dragged, sets its height; kept when let go.
  grip.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    document.body.dataset.resizing = '1';
    const move = (m: MouseEvent) => {
      const share = Math.min(PANEL_SHARE.max, Math.max(PANEL_SHARE.min, (m.clientY - bar.offsetHeight) / window.innerHeight));
      s = view === 'day' ? { ...s, dayShare: share } : { ...s, panelShare: share };
      place();
    };
    const up = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      delete document.body.dataset.resizing;
      place(true); // rests on a whole line
      void api.setSettings(view === 'day' ? { dayShare: Math.round(s.dayShare * 1000) / 1000 } : { panelShare: Math.round(s.panelShare * 1000) / 1000 });
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  });
  window.addEventListener('resize', () => { markCut(); place(); });

  // The line at the top, its words only: how long ago moves on with the
  // clock, and the count with every pause in typing (main sends the panel
  // again when it changes). Neither redraws the rows under the pointer.
  const sayReview = () => { const r = rows.querySelector('.review'); const said = reviewWords(shown.review); if (r && said) r.textContent = said; };
  const besides = (p: Panel) => JSON.stringify({ ...p, review: p.review && p.review.at });
  api.onPanel((p) => {
    const only = besides(p) === besides(shown);
    shown = p;
    if (only) sayReview();
    else draw();
  });
  setInterval(sayReview, 60_000);
  draw();
  return {
    button,
    redraw: draw,
    show: (p) => { shown = p; draw(); },
    current: () => shown,
    // Step 41: the habit bar came or went: the panel keeps the page its room above it.
    refit: () => place(),
    // Steps 24 and 25, second round: a press on an item's name on the page
    // opens the panel (if hidden) at that item: its row scrolled into the
    // panel's middle and marked for a moment. False when it is not there.
    reveal: (item) => {
      const head = rows.querySelector<HTMLElement>(`.row[data-item="${CSS.escape(item)}"]`);
      if (!head) return false;
      const g = head.closest<HTMLElement>('.section');
      const unfold = g !== null && s.panelFolded.includes(g.dataset.section as PanelSection);
      if (unfold) sectionFold(g, false); // step 40b: folded, it is opened to show the row (at once: measured right after)
      const hidden = !s.panel || view !== 'items'; // step 47: from the timeline too
      if (hidden) {
        s = { ...s, panel: true, panelView: 'items' };
        void api.setSettings({ panel: true, panelView: 'items' });
        place(true);
      }
      if (unfold || hidden) place(true);
      const r = head.getBoundingClientRect(), l = list.getBoundingClientRect(); // both under the same slide, which cancels out
      list.scrollTop += r.top - l.top - (list.clientHeight - r.height) / 2;
      rows.querySelectorAll('.row.found').forEach((r) => r.classList.remove('found')); // one row marked at a time (found at step 40b: the one before was still marked)
      void head.offsetWidth; // start the mark again if it is still on
      head.classList.add('found');
      head.addEventListener('animationend', () => head.classList.remove('found'), { once: true });
      return true;
    },
    update: (next) => {
      if (document.body.dataset.resizing) return; // the drag's own value wins until it is let go
      const refold = next.panelFolded.join() !== s.panelFolded.join();
      s = next;
      if (refold) draw(); // folded elsewhere than its line (not a thing the app does yet)
      else place(true); // also what the panel just saved, sent back mid-slide: it is on its way there (`content` counts a growing box at its end)
    },
  };
}
