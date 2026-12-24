// The day's timeline (step 47, ADR 0007 decision 3): the panel's other view,
// 今天. Its button sits left of 事项's and says the slot under way and the
// minutes it has left (`回消息 剩 23 分`, step 53), or just 今天; there is no button when
// neither today nor tomorrow has a plan. Pressed, the panel's place shows the
// timeline instead of the items, in place, each with its own height (panel.ts
// switches them; this draws the timeline).
//
// At its top, the day, ‹ and › to the other days with a plan (one gone by
// only shown); at the right end when it was planned (a press there shows
// the note) and 写一句 for the whole day; the words on the whole day under it.
//
// Then the slots, each as tall as what it holds (asked for at acceptance,
// 2026-12-19: a slot as tall as it is long read as a jumble), and at least
// two lines: when it starts over when it ends, in a column of their own at
// the page's left edge (step 53: the end was at the far right), then its
// title (the main one bold); 写一句 at the right end under the pointer, as
// an item's. Under the title, on lines of their own: the habits it takes
// along; why it is there; what the user wrote on it, each with a dot (a
// press goes to the block). Why and the words show unless folded by the
// chevron after the title (until the app closes). The slot under way stands
// on a ground that is its progress (step 53: now was a line across it that
// ran between its words): darker from the left for what has gone by, and
// its minutes left at the right end. Slots that ended are grey.
//
// Step 48: 写一句 (a slot's, or the day's) grows, under the last of its words,
// the block it will write, as an item's does on the panel: a dot, the field,
// the time. Enter, or the focus leaving it with words in it, writes a slot
// block at the bottom of the page and the words under it (main.ts takes the
// rows in); Escape lets it go. A habit it takes along, pressed, opens the
// habit bar for it, as a habit's row on the panel does (asked for at
// acceptance: a press alone ticked it); 做了 there is the plan's (`by: plan`). A slot's title, when it is for an item, goes
// to that item on the 事项 panel.
//
// Everything is text, never HTML.
import { WORDS_MAX, type DayPlan, type DaySaid, type DaySlot, type PlanActResult, type PlanSayRequest } from '../rows.ts';
import { dayName, dayOf, timeOf, whenOf } from './clock.ts';
import { icon, PATHS } from './icons.ts';
import { W } from './lang.ts';

export type DayApi = { day(day?: string): Promise<DayPlan>; onPlan(fn: () => void): void };
export type DayActs = {
  /** Write it: what the page holds saved first, then main; the rows taken in, the panel shown. The result, or null while an input method composes (written once it is done). */
  say(req: PlanSayRequest): PlanActResult | null;
  /** A habit a slot takes along, pressed: the habit bar for it, as from the panel's 习惯, 做了 there the plan's (at acceptance: a press alone wrote it). */
  habitBar(habit: string, plan: { day: string; slot: string; amount?: number }): void;
  reveal(item: string): void;
  /** A press on words the user wrote: to that block on the page. */
  jump(id: string): void;
  editorHasFocus(): boolean;
  refocus(): void;
};

/** Minutes from a day's start. */
export const minutesOf = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hm = (m: number): string => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Where a slot runs, in minutes from its day's start; open-ended: until the next slot starts, or half an hour. */
export function slotSpan(slots: Pick<DaySlot, 'start' | 'end'>[], i: number): [number, number] {
  const s = slots[i]!;
  const a = minutesOf(s.start);
  if (s.end !== null) { const b = minutesOf(s.end); return [a, b <= a ? b + 1440 : b]; }
  const next = slots[i + 1];
  return [a, next ? Math.max(a + 30, minutesOf(next.start)) : a + 30];
}

/** The slot under way at `now` (HH:MM) of a day's slots, and the minutes it has left; null when none is. An open-ended slot is under way until the next starts, and has no minutes left to say. */
export function underWay(slots: DaySlot[], now: string): { slot: DaySlot; left: number | null } | null {
  const m = minutesOf(now);
  for (let i = slots.length - 1; i >= 0; i--) {
    const [a, b] = slotSpan(slots, i);
    const s = slots[i]!;
    if (m >= a && (s.end === null ? !slots[i + 1] || m < minutesOf(slots[i + 1]!.start) : m < b)) return { slot: s, left: s.end === null ? null : b - m };
  }
  return null;
}

/** What the button says: the slot under way and the minutes it has left (step 53: it said 今天 76 分, which read as a score); null, just 今天, with none or an open-ended one. */
export function buttonDay(today: DayPlan | null, now: string): { title: string; left: number } | null {
  const u = today?.plan ? underWay(today.slots, now) : null;
  return u && u.left !== null ? { title: u.slot.title, left: u.left } : null;
}

/** How much of a slot has gone by at `now`, 0 to 1 (step 53: the darker part of its ground). An open-ended slot says no end, so none. */
export function goneOf(slots: DaySlot[], i: number, now: string): number {
  if (slots[i]!.end === null) return 0;
  const [a, b] = slotSpan(slots, i);
  return Math.min(1, Math.max(0, (minutesOf(now) - a) / Math.max(1, b - a)));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
};
const button = (cls: string, words: string, title?: string): HTMLButtonElement => {
  const b = el('button', cls, words);
  b.type = 'button';
  if (title) { b.title = title; b.setAttribute('aria-label', title); }
  b.addEventListener('mousedown', (e) => e.preventDefault()); // never takes the caret from the editor
  return b;
};

/** When the plan was handed in: 06:29 排, 10:50 重排 once planned again (its day too when not the day it plans). Step 53: not which version it is; nobody counts them. */
export function versionWords(d: DayPlan): string {
  if (!d.plan) return '';
  const made = dayOf(d.plan.madeAt);
  return W.version(d.plan.n, `${made === d.day ? '' : `${W.monthDay(Number(made.slice(5, 7)), Number(made.slice(8)))} `}${timeOf(d.plan.madeAt)}`);
}

export function startDay(api: DayApi, acts: DayActs): {
  el: HTMLElement; button: HTMLButtonElement; has(): boolean; opened(list: HTMLElement): void; show(d: DayPlan): void; refresh(): Promise<void>; fit: (() => void) | null;
} {
  const root = el('div', 'dayview');
  root.hidden = true;
  const btn = button('tool count daybtn', '');
  btn.title = W.today;
  btn.setAttribute('aria-label', W.today);
  // As wide as its words (step 53): it is the bar's first, so nothing moves when it grows.
  const words = el('span', 'part');
  btn.append(words);

  let today: DayPlan | null = null; // for the button
  let shown: DayPlan | null = null; // what the timeline shows
  const folded = new Set<string>(); // slots whose why and words are folded, until the app closes
  let noteOpen = false;
  let draft: { slot: string | null; input: HTMLInputElement; sent?: true; refocus: boolean } | null = null;
  let stale = false;
  const out = { el: root, button: btn, has: () => false, opened: (_l: HTMLElement) => {}, show: (_d: DayPlan) => {}, refresh: async () => {}, fit: null as (() => void) | null };

  const nowHM = () => timeOf(Date.now());
  const has = () => !!today && (today.days.includes(today.today) || today.days.includes(next(today.today)));
  const next = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);

  const say = () => {
    const w = buttonDay(today, nowHM());
    // The number in ink, as the other button's.
    const left = w ? W.leftOnButton(w.left).split(' ').map((p) => el('span', /^\d+$/.test(p) ? 'n' : 'word', p)) : [];
    words.replaceChildren(...(w ? [el('span', 'what', w.title), ...left] : [el('span', 'word', W.today)]));
  };

  const closeDraft = (back = true) => {
    const d = draft;
    if (!d) return;
    draft = null;
    const r = d.input.closest('.row');
    r?.parentElement?.querySelector('.dhead')?.classList.remove('choosing');
    r?.remove();
    if (back && d.refocus) acts.refocus();
    if (stale) { stale = false; draw(); } else out.fit?.();
  };
  const write = (back: boolean) => {
    const d = draft;
    if (!d || d.sent || !shown) return;
    const text = d.input.value.trim();
    if (text === '') { closeDraft(back); return; }
    d.sent = true;
    const day = shown.day;
    closeDraft(back);
    const r = acts.say({ day, slot: d.slot, words: text });
    if (r?.ok) show(r.day);
  };
  // The block it will write, as the panel's 写一句 grows it: a dot on the thread, the field, the time.
  const openDraft = (slot: string | null, box: HTMLElement) => {
    const refocus = draft ? draft.refocus : acts.editorHasFocus();
    if (draft) { if (draft.input.value.trim()) write(false); else closeDraft(false); }
    if (slot !== null && folded.delete(slot)) { draw(); box = root.querySelector<HTMLElement>(`.dslot[data-slot="${CSS.escape(slot)}"]`)!; }
    else if (slot === null) box = root.querySelector<HTMLElement>('.dwords')!;
    const input = el('input', 'why');
    input.type = 'text';
    input.maxLength = WORDS_MAX;
    const r = el('div', 'row after draft');
    const text = el('div', 'text');
    text.append(input);
    r.append(el('span', 'dot after'), text, el('span', 'side', whenOf(Date.now())));
    box.append(r);
    box.querySelector('.dhead')?.classList.add('choosing');
    draft = { slot, input, refocus };
    const mine = draft;
    input.addEventListener('keydown', (e) => {
      if (draft !== mine) return;
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); write(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDraft(); }
    });
    input.addEventListener('blur', () => {
      if (draft !== mine || !document.hasFocus()) return; // the window went to the back: it waits
      if (input.value.trim()) write(false); else closeDraft(false);
    });
    input.focus({ preventScroll: true });
    out.fit?.();
  };

  // A row on the panel's grid (panel.ts `row`): what hangs left of the text, the text, the right end.
  const row = (cls: string, mark: HTMLElement, main: HTMLElement[], side: string): HTMLElement => {
    const r = el('div', `row ${cls}`);
    const text = el('div', 'text');
    text.append(...main);
    r.append(mark, text);
    if (side) r.append(el('span', 'side', side));
    return r;
  };
  const wordRows = (said: DaySaid[]) => said.map((w) => {
    const r = row('after', el('span', 'dot after'), [el('span', 'words', w.words)], dayOf(w.at) === shown?.day ? timeOf(w.at) : whenOf(w.at)); // the day is said above
    r.dataset.id = w.id;
    return r;
  });

  const draw = () => {
    if (draft) { stale = true; return; }
    const d = shown;
    root.replaceChildren();
    if (!d) return;
    const now = nowHM();
    const isToday = d.day === d.today;
    const editable = d.day >= d.today;
    // The day, the other days with a plan; when it was planned, 写一句 on the whole day.
    const nav = el('div', 'dnav');
    const i = d.days.indexOf(d.day);
    const before = i === -1 ? [...d.days].reverse().find((x) => x < d.day) : d.days[i - 1];
    const after = i === -1 ? d.days.find((x) => x > d.day) : d.days[i + 1];
    const prev = button('dgo', '‹', W.dayBefore);
    prev.disabled = !before;
    if (before) prev.dataset.day = before;
    const nextB = button('dgo', '›', W.dayAfterThis);
    nextB.disabled = !after;
    if (after) nextB.dataset.day = after;
    const name = el('span', 'dname', dayName(d.day));
    if (isToday) name.append(' ', el('span', 'near', W.today));
    else if (d.day === next(d.today)) name.append(' ', el('span', 'near past', W.tomorrow));
    nav.append(prev, name, nextB);
    if (d.plan) {
      const v = el('span', `dver${noteOpen ? ' open' : ''}`, versionWords(d));
      v.setAttribute('role', 'button');
      v.title = noteOpen ? W.close : W.open;
      v.dataset.act = 'note';
      nav.append(v);
      if (editable) { const b = button('act', W.say); b.dataset.act = 'say'; nav.append(b); }
    }
    root.append(nav);
    if (!d.plan) return;
    if (noteOpen) root.append(el('div', 'quote whole dnote', d.plan.note));
    const dayWords = el('div', 'dwords');
    dayWords.append(...wordRows(d.said));
    root.append(dayWords);
    // The slots.
    const list = el('div', 'dslots');
    const m = minutesOf(now);
    const u = isToday ? underWay(d.slots, now) : null;
    d.slots.forEach((s, k) => {
      const [, y] = slotSpan(d.slots, k);
      const here = u?.slot === s;
      const open = !folded.has(s.slot);
      const past = isToday && !here && y <= m;
      const box = el('div', `dslot${s.main ? ' main' : ''}${here ? ' under' : ''}${past ? ' past' : ''}`);
      box.dataset.slot = s.slot;
      if (here) box.style.setProperty('--gone', `${Math.round(goneOf(d.slots, k, now) * 1000) / 10}%`); // CSSOM, which the CSP allows
      const t = el('span', `title${s.item ? ' linked' : ''}`, s.title);
      if (s.item) { t.dataset.item = s.item.id; t.title = s.item.title || s.title; }
      const main: HTMLElement[] = [t];
      if (s.why || s.said.length) {
        const c = el('span', 'chev');
        c.setAttribute('role', 'button');
        c.title = open ? W.close : W.open;
        c.setAttribute('aria-label', c.title);
        c.setAttribute('aria-expanded', String(open));
        c.append(icon([...(open ? PATHS.fold : PATHS.unfold)]));
        main.push(c);
        if (!open) box.classList.add('folded');
      }
      const times = el('span', 'label');
      times.append(el('span', 'from', s.start));
      if (s.end !== null) times.append(el('span', 'to', s.end));
      const head = row('dhead', times, main, here && u.left !== null ? W.minutesLeft(u.left) : '');
      if (editable) {
        const a = el('span', 'acts');
        const w = button('act', W.say);
        w.dataset.act = 'say';
        a.append(w);
        head.append(a);
      }
      box.append(head);
      if (s.habits.length) {
        const hs = el('div', 'dhabits');
        for (const h of s.habits) {
          const c = el('span', `dhabit${h.ticked ? ' ticked' : ''}`, [h.name, h.at, h.amount !== undefined ? `×${h.amount}` : ''].filter(Boolean).join(' '));
          c.dataset.habit = h.habit;
          if (!h.ticked && isToday) c.setAttribute('role', 'button');
          hs.append(c);
        }
        box.append(hs);
      }
      if (open) {
        if (s.why) box.append(el('div', 'quote whole dwhy', s.why));
        box.append(...wordRows(s.said));
      }
      list.append(box);
    });
    root.append(list);
  };

  const show = (d: DayPlan) => {
    if (shown?.day !== d.day) noteOpen = false;
    shown = d;
    if (d.day === d.today) today = d;
    say();
    btn.hidden = !has();
    draw();
    out.fit?.();
  };
  const go = async (day?: string) => show(await api.day(day));
  const refresh = async () => {
    const t = await api.day();
    today = t;
    if (!shown || shown.day === t.day) show(t);
    else { say(); btn.hidden = !has(); await go(shown.day); }
  };

  root.addEventListener('mousedown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.draft')) return; // its field takes the caret
    e.preventDefault();
    if (e.button !== 0 || !shown) return;
    const g = t.closest<HTMLButtonElement>('.dgo');
    if (g) { if (g.dataset.day) void go(g.dataset.day); return; }
    if (t.closest('[data-act="note"]')) { noteOpen = !noteOpen; draw(); out.fit?.(); return; }
    if (t.closest('.act')) return; // on its click
    const box = t.closest<HTMLElement>('.dslot');
    if (t.closest('.chev') && box) {
      const id = box.dataset.slot!;
      if (!folded.delete(id)) folded.add(id);
      draw();
      out.fit?.();
      return;
    }
    const item = t.closest<HTMLElement>('.title.linked');
    if (item) { acts.reveal(item.dataset.item!); return; }
    const h = t.closest<HTMLElement>('.dhabit[role="button"]');
    if (h && box) {
      const s = shown.slots.find((x) => x.slot === box.dataset.slot);
      const take = s?.habits.find((x) => x.habit === h.dataset.habit);
      acts.habitBar(h.dataset.habit!, { day: shown.day, slot: box.dataset.slot!, ...(take?.amount !== undefined ? { amount: take.amount } : {}) });
      return;
    }
    const w = t.closest<HTMLElement>('.row[data-id]');
    if (w) acts.jump(w.dataset.id!);
  });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.act[data-act="say"]');
    if (!b || !shown) return;
    const box = b.closest<HTMLElement>('.dslot');
    const slot = box?.dataset.slot ?? null;
    if (draft && draft.slot === slot) { draft.input.focus({ preventScroll: true }); return; }
    openDraft(slot, box ?? root);
  });

  api.onPlan(() => { void refresh(); });
  // The minutes move on with the clock: the button, which slot is under way, how far it has gone.
  setInterval(() => { say(); if (shown?.day === shown?.today && !draft) draw(); }, 30_000);

  out.has = has;
  out.show = show;
  out.refresh = refresh;
  // Shown: on today when it has a plan, else tomorrow; from its top, unless the slot under way (or the next one) would be below two thirds of the way down: then now a third of the way down.
  out.opened = (list) => {
    if (!today) return;
    if (!shown || (!shown.plan && has())) {
      const want = today.days.includes(today.today) ? undefined : next(today.today);
      if (want !== undefined) { void go(want).then(() => out.opened(list)); return; }
    }
    const at = root.querySelector<HTMLElement>('.dslot.under') ?? root.querySelector<HTMLElement>('.dslot:not(.past)');
    if (!at) return;
    const r = at.getBoundingClientRect(), l = list.getBoundingClientRect();
    const y = r.top - l.top + list.scrollTop; // from the top of what the list holds
    list.scrollTop = y + r.height <= list.clientHeight * 2 / 3 ? 0 : y - list.clientHeight / 3;
  };
  return out;
}
