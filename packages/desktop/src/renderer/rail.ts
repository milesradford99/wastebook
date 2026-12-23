// The day rail (step 18c, asked for at its review, after Notion's table of
// contents): short marks down the right edge of the window, one per month
// that has blocks, the month you are reading darker. Hovering it opens a
// calendar of those months; the days that have blocks can be clicked, and
// so can a month's name (its first such day). A day already on the page is
// scrolled to; another is jumped to with the jump of step 17 (refs.jump),
// never a second way of getting there.
//
// Which days the page has comes from the main process (`page:days`, the
// first top-level block of each day by the same rule as the day headers),
// asked when the page opens, when the zone changes, when the pointer comes
// onto the rail, and when the day being read is not among them (a block
// written on a new day). It is a few milliseconds' work there for a year of
// blocks, and the page never waits for it.
import type { Editor } from '@tiptap/core';
import type { DayStart } from '../rows.ts';
import { dayName, dayOf, daysInMonth, weekdayOf } from './clock.ts';
import { W } from './lang.ts';

export type RailApi = { days(): Promise<DayStart[]> };
export type Month = { month: string; days: DayStart[] };

/** How many month marks the rail shows at most: those nearest the month being read. */
export const MAX_TICKS = 24;

/**
 * The days grouped by month (YYYY-MM), top to bottom. `dayStarts` lists each
 * day once (the page's line of days); were one listed twice, it keeps the
 * first place.
 */
export function monthsOf(days: DayStart[]): Month[] {
  const out: Month[] = [];
  const seen = new Set<string>();
  for (const d of days) {
    if (seen.has(d.day)) continue;
    seen.add(d.day);
    const month = d.day.slice(0, 7);
    const last = out[out.length - 1];
    if (last?.month === month) last.days.push(d);
    else out.push({ month, days: [d] });
  }
  return out;
}

/** The months whose marks show: at most MAX_TICKS, around month index `here`. */
export function tickRange(count: number, here: number): [number, number] {
  if (count <= MAX_TICKS) return [0, count];
  const from = Math.min(Math.max(0, here - Math.floor(MAX_TICKS / 2)), count - MAX_TICKS);
  return [from, from + MAX_TICKS];
}

const monthName = (month: string): string => W.yearMonth(month.slice(0, 4), Number(month.slice(5)));

export function startRail(editor: Editor, api: RailApi, jump: (id: string) => boolean): { refresh(): void } {
  const rail = document.createElement('nav');
  rail.className = 'day-rail';
  rail.setAttribute('aria-label', W.dates);
  rail.hidden = true;
  const ticks = document.createElement('div');
  ticks.className = 'ticks';
  ticks.setAttribute('aria-hidden', 'true');
  const panel = document.createElement('div');
  panel.className = 'panel';
  const week = document.createElement('div');
  week.className = 'week';
  for (const w of W.weekdayLetters) { const s = document.createElement('span'); s.textContent = w; week.append(s); }
  const list = document.createElement('div');
  panel.append(week, list);
  rail.append(ticks, panel);
  document.body.append(rail);

  let months: Month[] = [];
  let known = new Set<string>();
  let shown = '';
  let here: string | null = null;

  const barBottom = (): number => document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;

  // The day being read: the last day header at or above the top of the
  // page's visible part; above the first header, the day of the page's first block.
  const reading = (): string | null => {
    const top = barBottom() + 16; // a header placed by `go` (8px under the bar) counts
    let day: string | null = null;
    for (const h of editor.view.dom.querySelectorAll<HTMLElement>('h2[data-day]')) {
      if (h.getBoundingClientRect().top > top) break;
      day = h.dataset.day!;
    }
    if (day) return day;
    const first = editor.state.doc.firstChild?.attrs.createdAt as number | null | undefined;
    return first ? dayOf(first) : editor.view.dom.querySelector<HTMLElement>('h2[data-day]')?.dataset.day ?? null;
  };

  const draw = (): void => {
    const key = JSON.stringify(months);
    if (key === shown) return;
    shown = key;
    rail.hidden = months.length === 0 || (months.length === 1 && months[0]!.days.length < 2);
    const today = dayOf(Date.now());
    list.replaceChildren(...months.map((m) => {
      const box = document.createElement('div');
      box.className = 'month';
      box.dataset.month = m.month;
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'month-name';
      name.textContent = monthName(m.month);
      name.addEventListener('click', () => go(m.days[0]!));
      const grid = document.createElement('div');
      grid.className = 'dates';
      const has = new Map(m.days.map((d) => [d.day, d]));
      const lead = weekdayOf(`${m.month}-01`);
      for (let i = 0; i < lead; i++) grid.append(document.createElement('span'));
      for (let n = 1; n <= daysInMonth(m.month); n++) {
        const day = `${m.month}-${String(n).padStart(2, '0')}`;
        const d = has.get(day);
        const cell = document.createElement(d ? 'button' : 'span');
        cell.className = d ? 'date' : 'date none';
        cell.textContent = String(n);
        cell.dataset.day = day;
        if (day === today) cell.classList.add('today');
        if (d) {
          (cell as HTMLButtonElement).type = 'button';
          cell.title = dayName(day);
          cell.addEventListener('click', () => go(d));
        }
        grid.append(cell);
      }
      box.append(name, grid);
      return box;
    }));
    mark(true);
  };

  // The month being read: its mark darker, its day marked in the calendar.
  const mark = (force = false): void => {
    const day = reading();
    if (!force && day === here) return;
    here = day;
    if (day && known.size > 0 && !known.has(day)) refreshSoon();
    const at = Math.max(0, months.findIndex((m) => m.month === day?.slice(0, 7)));
    const [from, to] = tickRange(months.length, at);
    ticks.replaceChildren(...months.slice(from, to).map((m, i) => {
      const t = document.createElement('span');
      t.className = from + i === at ? 'tick here' : 'tick';
      t.dataset.month = m.month;
      return t;
    }));
    for (const c of list.querySelectorAll('.date.here')) c.classList.remove('here');
    if (day) list.querySelector(`.date[data-day="${CSS.escape(day)}"]`)?.classList.add('here');
  };

  // The calendar opens at the month being read.
  const center = (): void => {
    const m = list.querySelector<HTMLElement>(`.month[data-month="${CSS.escape(here?.slice(0, 7) ?? '')}"]`) ?? list.lastElementChild as HTMLElement | null;
    if (m) panel.scrollTop = m.offsetTop - week.offsetHeight - 4;
  };

  const go = (d: DayStart): void => {
    rail.classList.add('picked'); // the calendar closes until the pointer leaves the rail
    const toHeader = (): boolean => {
      const h = editor.view.dom.querySelector<HTMLElement>(`h2[data-day="${CSS.escape(d.day)}"]`);
      if (!h) return false;
      window.scrollTo({ top: window.scrollY + h.getBoundingClientRect().top - barBottom() - 8 });
      return true;
    };
    if (toHeader()) return;
    if (jump(d.id)) toHeader();
  };

  let asking = false;
  const refresh = (): void => {
    if (asking) return;
    asking = true;
    void api.days().then((days) => {
      asking = false;
      months = monthsOf(days);
      known = new Set(days.map((d) => d.day));
      draw();
    }, () => { asking = false; });
  };
  let soon: ReturnType<typeof setTimeout> | undefined;
  const refreshSoon = (): void => { clearTimeout(soon); soon = setTimeout(refresh, 1000); };

  rail.addEventListener('pointerenter', () => { mark(true); center(); refresh(); });
  rail.addEventListener('pointerleave', () => rail.classList.remove('picked'));
  let queued = false;
  const later = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; mark(); });
  };
  window.addEventListener('scroll', later, { passive: true });
  editor.on('update', later);
  window.addEventListener('focus', refresh);
  refresh();
  return {
    refresh: () => { shown = ''; refresh(); },
  };
}

