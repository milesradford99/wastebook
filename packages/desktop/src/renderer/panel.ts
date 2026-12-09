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
import { PANEL_SHARE, type Found, type Panel, type PanelItem, type Settings, type SettingsPatch } from '../rows.ts';
import { dayOf, whenOf } from './clock.ts';

export type PanelApi = { panel(): Promise<Panel>; onPanel(fn: (p: Panel) => void): void; setSettings(patch: SettingsPatch): Promise<Settings> };

/** What the button says: ['事项 10', '待办 2']; ['晚点 1'] when only those; [] when there is nothing. */
export function buttonWords(p: Panel): string[] {
  const parts = [p.open.length ? `事项 ${p.open.length}` : '', p.todos.length ? `待办 ${p.todos.length}` : ''].filter(Boolean);
  if (parts.length === 0 && p.later.length) parts.push(`晚点 ${p.later.length}`);
  if (parts.length === 0) { // only what was just closed: say how many each way
    const done = p.closed.filter((i) => i.closed?.state === 'done').length;
    if (done) parts.push(`办完 ${done}`);
    if (p.closed.length - done) parts.push(`放下 ${p.closed.length - done}`);
  }
  return parts;
}

/** The fewest pixels of the window the page keeps under the panel, and the panel itself, when it shows. */
export const PAGE_MIN = 160;
export const PANE_MIN = 72;

/** The panel's height for a share of a window `height` tall under a bar `bar` tall: the share, kept within what leaves the page its room. */
export function paneHeight(share: number, height: number, bar: number): number {
  const most = height - bar - PAGE_MIN;
  return Math.max(0, Math.min(Math.max(Math.round(share * height), PANE_MIN), most));
}

/** A day as the panel says it: 12-11, with the year when it is not this year's. */
const shortDay = (day: string, now = Date.now()): string => (day.slice(0, 4) === dayOf(now).slice(0, 4) ? day.slice(5) : day);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};
const flat = (t: string) => t.replaceAll('\n', ' ');

// One row, on the page's grid (page.css): its mark (a tag, or an item's
// block's dot) hangs left of the text, as a bullet does; the text starts
// where the page's text starts; when it was written ends where the page's
// times end. The blocks it sits in, if any, are a small line above its text.
type Mark = { tag: string } | { dot: 'start' | 'after' };
function row(cls: string, mark: Mark, main: HTMLElement[], side: string, id: string | null, above?: string[]): HTMLElement {
  const r = el('div', `row ${cls}`);
  if (id !== null) r.dataset.id = id;
  if (above?.length) {
    r.classList.add('under');
    r.append(el('div', 'above', above.map((p) => p || '空白的块').join(' › ')));
  }
  const text = el('div', 'text');
  text.append(...main);
  let m: HTMLElement;
  if ('tag' in mark) m = el('span', 'label', mark.tag);
  else {
    m = el('span', `dot ${mark.dot}`);
    m.setAttribute('aria-label', mark.dot === 'start' ? '开头' : '后来'); // read out, not shown: the dot says it
  }
  r.append(m, text);
  if (side) r.append(el('span', 'side', side));
  return r;
}

function blockRow(mark: Mark, cls: string, f: Found & { gone?: true }): HTMLElement {
  const words = flat(f.text);
  return row(`${cls}${f.gone ? ' gone' : ''}`, mark, [el('span', words === '' ? 'words empty' : 'words', words === '' ? '空白的块' : words)],
    whenOf(f.createdAt), f.gone ? null : f.id, f.path);
}

// An item: its row with its tag, then its blocks on a thread hanging from
// the tag (page.css): where it started a hollow dot, what came later solid.
function itemRows(item: PanelItem): HTMLElement[] {
  const now = [item.progress, item.due ? `${shortDay(item.due)} 要` : '', item.back ? `${shortDay(item.back)} 回来` : ''].filter(Boolean).join(' · ');
  // Closed by a review: grey, its tag how; a press goes to the block that says so.
  const [cls, tag] = item.closed ? ['item closed', item.closed.state === 'done' ? '办完' : '放下'] : item.back ? ['item later', '晚点'] : ['item', '事项'];
  const to = item.closed ? item.after[0]?.id ?? null : item.start && !item.start.gone ? item.start.id : null;
  const head = row(cls, { tag },
    [el('span', 'title', item.title), ...(now ? [el('span', 'now', now)] : [])],
    item.quiet > 0 ? `${item.quiet} 天没动静` : '', to);
  head.dataset.item = item.id;
  const g = el('div', 'group');
  g.append(head, ...(item.start ? [blockRow({ dot: 'start' }, 'start', item.start)] : []), ...item.after.map((f) => blockRow({ dot: 'after' }, 'after', f)));
  return [g];
}

export function startPanel(api: PanelApi, first: Panel, settings: Settings, go: (id: string) => boolean): { button: HTMLButtonElement; redraw(): void; update(s: Settings): void } {
  const top = document.querySelector<HTMLElement>('.topbar')!;
  const bar = top.querySelector<HTMLElement>('.bar')!;
  const root = document.documentElement;

  const button = el('button', 'tool count');
  button.type = 'button';
  button.title = '面板';
  button.setAttribute('aria-label', '面板');
  button.addEventListener('mousedown', (e) => e.preventDefault()); // never takes the caret from the editor

  const pane = el('section', 'pane');
  pane.setAttribute('aria-label', '面板');
  const list = el('div', 'list');
  const rows = el('div', 'rows');
  list.append(rows);
  const grip = el('div', 'grip');
  pane.append(list, grip);
  top.append(pane);

  let shown = first;
  let s = settings;
  let at = bar.offsetHeight; // what --top-h is now, in px
  let placed = false; // the first placing comes before the page has anything to keep still

  // Show or hide it, at its height, and keep the page still on screen: the
  // page's top moves down by what the panel grew, so scroll by as much.
  const place = () => {
    const words = buttonWords(shown);
    const show = s.panel && words.length > 0;
    pane.hidden = !show;
    top.classList.toggle('with-pane', show);
    button.hidden = words.length === 0;
    button.setAttribute('aria-pressed', String(show));
    const next = bar.offsetHeight + (show ? paneHeight(s.panelShare, window.innerHeight, bar.offsetHeight) : 0);
    if (next === at && placed) return;
    // Where to scroll, worked out first: the new height changes how far the
    // page can scroll, and the browser clamps to that before a scrollBy.
    const want = window.scrollY + (next - at);
    root.style.setProperty('--top-h', `${next}px`); // CSSOM, which the CSP allows
    if (placed) window.scrollTo(0, want);
    at = next;
    placed = true;
  };
  const draw = () => {
    // Each part a word and its number: the number in ink, the word a step lighter.
    button.replaceChildren(...buttonWords(shown).map((w) => {
      const [word, n] = w.split(' ') as [string, string];
      const part = el('span', 'part');
      part.append(el('span', 'word', word), el('span', 'n', n));
      return part;
    }));
    const y = list.scrollTop;
    rows.replaceChildren(
      ...shown.open.flatMap(itemRows),
      ...shown.later.flatMap(itemRows),
      ...shown.closed.flatMap(itemRows),
      ...(shown.todos.length ? [el('div', 'group todos')] : []),
    );
    rows.querySelector('.todos')?.append(...shown.todos.map((f) => blockRow({ tag: '待办' }, 'todo', f)));
    list.scrollTop = y;
    place();
  };

  button.addEventListener('click', () => {
    s = { ...s, panel: !s.panel };
    place();
    void api.setSettings({ panel: s.panel });
  });
  rows.addEventListener('mousedown', (e) => {
    e.preventDefault(); // the caret stays where it was until the jump moves it
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row[data-id]');
    if (r) go(r.dataset.id!);
  });

  // Its bottom edge, dragged, sets its height; kept when let go.
  grip.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    document.body.dataset.resizing = '1';
    const move = (m: MouseEvent) => {
      s = { ...s, panelShare: Math.min(PANEL_SHARE.max, Math.max(PANEL_SHARE.min, (m.clientY - bar.offsetHeight) / window.innerHeight)) };
      place();
    };
    const up = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      delete document.body.dataset.resizing;
      void api.setSettings({ panelShare: Math.round(s.panelShare * 1000) / 1000 });
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  });
  window.addEventListener('resize', () => place());

  api.onPanel((p) => { shown = p; draw(); });
  draw();
  return {
    button,
    redraw: draw,
    update: (next) => {
      if (document.body.dataset.resizing) return; // the drag's own value wins until it is let go
      s = next;
      place();
    },
  };
}
