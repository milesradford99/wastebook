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
import { PANEL_SHARE, WORDS_MAX, type Answer, type AnswerRequest, type Found, type Panel, type PanelItem, type Settings, type SettingsPatch, type WithdrawRequest } from '../rows.ts';
import { dayOf, weekdayOf, whenOf } from './clock.ts';
import { ANSWER_TAGS } from './kinds.ts';

export type PanelApi = { panel(): Promise<Panel>; onPanel(fn: (p: Panel) => void): void; setSettings(patch: SettingsPatch): Promise<Settings> };

/** What the button says: ['事项 10', '待办 2']; ['晚点 1'] when only those; [] when there is nothing. */
export function buttonWords(p: Panel): string[] {
  const parts = [p.open.length ? `事项 ${p.open.length}` : '', p.todos.length ? `待办 ${p.todos.length}` : ''].filter(Boolean);
  if (parts.length === 0 && p.later.length) parts.push(`晚点 ${p.later.length}`);
  if (parts.length === 0) { // only what was just closed: say how many each way
    for (const [state, word] of Object.entries(CLOSED_TAGS)) {
      const k = p.closed.filter((i) => i.closed?.state === state).length;
      if (k) parts.push(`${word} ${k}`);
    }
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

/** What an answer's button says: the page's tags (three characters each); and 撤回, which takes the user's newest back. */
export const ANSWER_WORDS: Record<Answer, string> = ANSWER_TAGS;
export const WITHDRAW_WORDS = '撤回';
/** A closed item's tag (two characters, as every tag on the panel): how it was closed. */
export const CLOSED_TAGS: Record<'done' | 'dropped' | 'gone', string> = { done: '办完', dropped: '不办', gone: '不算' };

/** The day `k` days after `day` (YYYY-MM-DD). Calendar arithmetic, no zone. */
export function addDays(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}

/** The days 晚点 offers after `today`: tomorrow, the day after, and next Monday when it is neither. */
export function laterDays(today: string): { word: string; day: string }[] {
  const out = [{ word: '明天', day: addDays(today, 1) }, { word: '后天', day: addDays(today, 2) }];
  const toMonday = 7 - weekdayOf(today); // Monday is 0
  if (toMonday > 2) out.push({ word: '下周一', day: addDays(today, toMonday) });
  return out;
}

/** A day as the page's tags say it: 12月11日. */
const monthDay = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${m}月${d}日`; };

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
// Its answers at its row's right end, shown under the pointer.
function itemRows(item: PanelItem): HTMLElement[] {
  const now = [item.progress, item.due ? `${shortDay(item.due)} 要` : '', item.back ? `${shortDay(item.back)} 回来` : ''].filter(Boolean).join(' · ');
  // Closed (by a review, or the user's own answer): grey, its tag how; a press goes to the block that says so.
  const [cls, tag] = item.closed ? ['item closed', CLOSED_TAGS[item.closed.state]] : item.back ? ['item later', '晚点'] : ['item', '事项'];
  const to = item.closed ? item.closed.at ?? item.after[0]?.id ?? null : item.start && !item.start.gone ? item.start.id : null;
  const head = row(cls, { tag },
    [el('span', 'title', item.title), ...(now ? [el('span', 'now', now)] : [])],
    item.quiet > 0 ? `${item.quiet} 天没动静` : '', to);
  head.dataset.item = item.id;
  if (item.can.length || item.mine) {
    const acts = el('span', 'acts');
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
  g.append(head, ...(item.start ? [blockRow({ dot: 'start' }, 'start', item.start)] : []), ...item.after.map((f) => blockRow({ dot: 'after' }, 'after', f)));
  return [g];
}

/** What the panel's answers need from the page (main.ts): write one, take one back, and the editor's focus (the box's field takes it, and gives it back). */
export type PanelActs = { answer(req: AnswerRequest): void; withdraw(req: WithdrawRequest): void; editorHasFocus(): boolean; refocus(): void };

export function startPanel(api: PanelApi, first: Panel, settings: Settings, go: (id: string) => boolean, acts: PanelActs): { button: HTMLButtonElement; redraw(): void; update(s: Settings): void; show(p: Panel): void } {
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
  // A press on an answer asks first (decided at step 23's review): one box,
  // under the button that opened it. 晚点办 lists its days in it first.
  const ask = el('div', 'ask');
  ask.hidden = true;
  pane.append(list, grip, ask);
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
  // What is being asked: the item, the answer (or 撤回, with the response
  // it takes back), and whether the editor had the focus before (given back
  // when the box goes: the box's field takes it meanwhile).
  type Asking = { id: string; answer: Answer | 'withdraw'; response?: string; refocus: boolean };
  let asking: Asking | null = null;
  let anchor: HTMLElement | null = null; // the button the box hangs under
  const closeAsk = (back = true) => {
    if (!asking) return;
    const again = back && asking.refocus;
    ask.hidden = true;
    ask.replaceChildren();
    anchor?.closest('.row')?.classList.remove('choosing');
    anchor?.classList.remove('asking');
    asking = null;
    anchor = null;
    if (again) acts.refocus();
  };
  // Under the button, its right edges on the button's; above it when there is no room below.
  const putAsk = () => {
    if (!anchor) return;
    const box = pane.getBoundingClientRect(), at = anchor.getBoundingClientRect();
    ask.style.right = `${box.right - at.right}px`;
    const below = at.bottom + 4 - box.top;
    ask.style.top = at.bottom + 4 + ask.offsetHeight <= window.innerHeight ? `${below}px` : `${at.top - 4 - ask.offsetHeight - box.top}px`;
  };
  const titleOf = (id: string) => [...shown.open, ...shown.later, ...shown.closed].find((i) => i.id === id)?.title ?? '';
  // What will be written, a field for why (not for 撤回), and the button that does it (Enter too).
  const confirmIn = (day?: string) => {
    const a = asking!;
    const what = a.answer === 'withdraw' ? WITHDRAW_WORDS : a.answer === 'later' ? `${ANSWER_WORDS.later} · ${monthDay(day!)}` : ANSWER_WORDS[a.answer];
    const head = el('div', 'ask-head');
    head.append(el('span', 'ask-what', what), el('span', 'ask-title', titleOf(a.id)));
    const ok = el('button', 'ask-ok', a.answer === 'withdraw' ? WITHDRAW_WORDS : '记下');
    ok.type = 'button';
    const foot = el('div', 'ask-foot');
    foot.append(ok);
    let why: HTMLInputElement | null = null;
    if (a.answer !== 'withdraw') {
      const field = el('label', 'ask-why');
      why = el('input', 'why');
      why.type = 'text';
      why.maxLength = WORDS_MAX;
      field.append(el('span', 'word', '理由'), why);
      ask.replaceChildren(head, field, foot);
    } else ask.replaceChildren(head, foot);
    ask.setAttribute('role', 'dialog');
    const done = () => {
      const words = why?.value.trim() ?? '';
      const { id, answer, response } = a;
      closeAsk();
      if (answer === 'withdraw') acts.withdraw({ item: id, response: response! });
      else acts.answer({ item: id, answer, ...(day !== undefined ? { day } : {}), ...(words ? { words } : {}) });
    };
    ok.addEventListener('click', done);
    // Enter writes it, not while an input method is still choosing (Enter then is the method's).
    why?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); done(); } });
    putAsk();
    (why ?? ok).focus({ preventScroll: true });
  };
  // 晚点办's days: tomorrow, the day after, next Monday, or a day picked
  // (the system's date picker, from tomorrow on); a day taken, it asks as the others do.
  const daysIn = () => {
    const today = dayOf(Date.now());
    const items = laterDays(today).map(({ word, day }) => {
      const o = el('button', 'day');
      o.type = 'button';
      o.setAttribute('role', 'menuitem');
      o.append(el('span', 'word', word), el('span', 'date', shortDay(day)));
      o.addEventListener('click', () => confirmIn(day));
      return o;
    });
    const other = el('label', 'day other');
    other.setAttribute('role', 'menuitem');
    const input = el('input', 'date-input');
    input.type = 'date';
    input.min = addDays(today, 1);
    input.addEventListener('change', () => { if (input.value && input.value > today) confirmIn(input.value); });
    other.append(el('span', 'word', '选一天'), input);
    other.addEventListener('click', (e) => { if (e.target !== input) { e.preventDefault(); try { input.showPicker(); } catch { input.focus(); } } });
    ask.replaceChildren(...items, other);
    ask.setAttribute('role', 'menu');
    putAsk();
  };
  const openAsk = (id: string, answer: Answer | 'withdraw', b: HTMLElement, response?: string) => {
    const refocus = asking ? asking.refocus : acts.editorHasFocus();
    closeAsk(false);
    asking = { id, answer, ...(response ? { response } : {}), refocus };
    anchor = b;
    b.closest('.row')?.classList.add('choosing');
    b.classList.add('asking');
    ask.hidden = false;
    if (answer === 'later') daysIn();
    else confirmIn();
  };
  // A press elsewhere, Escape, or the list scrolled: let it go. A press on an answer: its click decides.
  window.addEventListener('mousedown', (e) => { if (asking && !ask.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.pane .act')) closeAsk(); }, true);
  window.addEventListener('keydown', (e) => { if (asking && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAsk(); } }, true);
  list.addEventListener('scroll', () => closeAsk(), { passive: true });
  window.addEventListener('resize', putAsk);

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
    // A new panel while asking: the box stays with its button if the item still has it.
    if (asking) {
      const a = asking;
      const b = [...rows.querySelectorAll<HTMLElement>('.act')].find((x) => x.closest<HTMLElement>('.row')?.dataset.item === a.id && x.dataset.answer === a.answer && (a.answer !== 'withdraw' || x.dataset.response === a.response));
      if (b) { anchor = b; b.closest('.row')!.classList.add('choosing'); b.classList.add('asking'); putAsk(); } else closeAsk();
    }
  };

  button.addEventListener('click', () => {
    s = { ...s, panel: !s.panel };
    place();
    void api.setSettings({ panel: s.panel });
  });
  rows.addEventListener('mousedown', (e) => {
    e.preventDefault(); // the caret stays where it was until the jump moves it
    if ((e.target as HTMLElement).closest('.acts')) return; // an answer, on its click
    const r = (e.target as HTMLElement).closest<HTMLElement>('.row[data-id]');
    if (r) go(r.dataset.id!);
  });
  rows.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.act');
    const id = b?.closest<HTMLElement>('.row')?.dataset.item;
    if (!b || !id) return;
    if (anchor === b) { closeAsk(); return; } // pressed again: let it go
    openAsk(id, b.dataset.answer as Answer | 'withdraw', b, b.dataset.response);
  });
  ask.addEventListener('mousedown', (e) => { if (!(e.target instanceof HTMLInputElement) && !(e.target as HTMLElement).closest('label')) e.preventDefault(); }); // only its field takes the focus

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
    show: (p) => { shown = p; draw(); },
    update: (next) => {
      if (document.body.dataset.resizing) return; // the drag's own value wins until it is let go
      s = next;
      place();
    },
  };
}
