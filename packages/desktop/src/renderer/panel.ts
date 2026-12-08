// The panel (step 22, ADR 0004), read only. A line at the left of the top
// bar says how many items are still open and how many to-dos are not ticked
// (decided at step 22: fixed at the top, one line until opened); a press
// drops the panel down over the page, under the bar. Each item: its title,
// where it stands, when it is due, how many days nothing was written about
// it, where it started and what came later; then the items put off to a day
// still ahead; then the to-dos. A press on a block jumps there (the jump of
// step 17) and closes the panel; so do Escape and a press outside. It
// changes by itself when the main process sends a new panel (a review
// handed in by Claude Code, a to-do ticked). Everything is text, never HTML.
import type { Found, Panel, PanelItem } from '../rows.ts';
import { dayOf, whenOf } from './clock.ts';

export type PanelApi = { panel(): Promise<Panel>; onPanel(fn: (p: Panel) => void): void };

/** What the line in the top bar says: '还开着 3 · 待办 2'; '' when there is nothing. */
export function stripWords(p: Panel): string {
  const parts = [p.open.length ? `还开着 ${p.open.length}` : '', p.todos.length ? `待办 ${p.todos.length}` : ''].filter(Boolean);
  if (parts.length === 0 && p.later.length) parts.push(`晚点 ${p.later.length}`);
  return parts.join(' · ');
}

/** A day as the panel says it: 12-11, with the year when it is not this year's. */
const shortDay = (day: string, now = Date.now()): string => (day.slice(0, 4) === dayOf(now).slice(0, 4) ? day.slice(5) : day);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};

// A block: its words, then where it sits and when it was written, as the search box shows one.
function blockLine(f: Found & { gone?: true }): HTMLElement {
  const line = el('div', f.gone ? 'block-line gone' : 'block-line');
  if (!f.gone) line.dataset.id = f.id;
  const flat = f.text.replaceAll('\n', ' ');
  const words = el('div', flat === '' ? 'words empty' : 'words', flat === '' ? '空白的块' : flat);
  const meta = el('div', 'meta');
  if (f.path?.length) meta.append(el('span', 'where', f.path.map((p) => p || '空白的块').join(' › ')));
  meta.append(el('span', 'when', whenOf(f.createdAt)));
  line.append(words, meta);
  return line;
}

function card(item: PanelItem): HTMLElement {
  const c = el('div', 'card');
  c.dataset.item = item.id;
  c.append(el('h3', 'title', item.title));
  const meta = el('div', 'meta');
  const bits: HTMLElement[] = [];
  if (item.progress) bits.push(el('span', 'progress', item.progress));
  if (item.due) bits.push(el('span', 'due', `${shortDay(item.due)} 要`));
  if (item.back) bits.push(el('span', 'back', `${shortDay(item.back)} 回来`));
  if (item.quiet > 0) bits.push(el('span', 'quiet', `${item.quiet} 天没动静`));
  meta.append(...bits);
  if (bits.length) c.append(meta);
  if (item.start) c.append(el('div', 'label', '开头'), blockLine(item.start));
  if (item.after.length) c.append(el('div', 'label', '后来'), ...item.after.map(blockLine));
  return c;
}

export function startPanel(api: PanelApi, go: (id: string) => boolean): { redraw(): void } {
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  const strip = el('button', 'strip');
  strip.type = 'button';
  strip.hidden = true;
  strip.setAttribute('aria-expanded', 'false');
  strip.addEventListener('mousedown', (e) => e.preventDefault()); // never takes the caret from the editor
  bar.prepend(strip);

  const sheet = el('div', 'panel-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', '面板');
  sheet.hidden = true;
  document.body.append(sheet);

  let shown: Panel = { version: 0, open: [], later: [], todos: [] };
  const section = (name: string, rows: HTMLElement[]): HTMLElement[] => (rows.length ? [el('h4', 'section', name), ...rows] : []);
  const draw = () => {
    const words = stripWords(shown);
    strip.textContent = words;
    strip.hidden = words === '';
    if (strip.hidden) close();
    const top = sheet.scrollTop;
    sheet.replaceChildren(
      ...section('还开着', shown.open.map(card)),
      ...section('晚点的', shown.later.map(card)),
      ...section('待办', shown.todos.map(blockLine)),
    );
    sheet.scrollTop = top;
  };
  const open = () => {
    if (strip.hidden) return;
    sheet.hidden = false;
    sheet.scrollTop = 0;
    strip.setAttribute('aria-expanded', 'true');
    document.body.dataset.panel = '1';
  };
  function close(): void {
    if (sheet.hidden) return;
    sheet.hidden = true;
    strip.setAttribute('aria-expanded', 'false');
    delete document.body.dataset.panel;
  }
  strip.addEventListener('click', () => (sheet.hidden ? open() : close()));
  sheet.addEventListener('mousedown', (e) => {
    e.preventDefault(); // the caret stays where it was until the jump moves it
    const line = (e.target as HTMLElement).closest<HTMLElement>('.block-line[data-id]');
    if (!line) return;
    close();
    go(line.dataset.id!);
  });
  // A press anywhere else closes it (the strip toggles it itself).
  window.addEventListener('mousedown', (e) => {
    if (!sheet.hidden && !sheet.contains(e.target as Node) && !strip.contains(e.target as Node)) close();
  }, { capture: true });
  window.addEventListener('keydown', (e) => {
    if (sheet.hidden || e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }, { capture: true });

  api.onPanel((p) => { shown = p; draw(); });
  void api.panel().then((p) => { shown = p; draw(); });
  return { redraw: draw };
}
