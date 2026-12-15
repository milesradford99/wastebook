// Step 41 (ADR 0006 decisions 3 and 4): the bar at the window's bottom, to
// do one habit now. It spans the window; its words sit on the page's column,
// the habit's tag hung left of them as on the panel. Three lines:
//
//   [习惯] 倒完水，提肛 30 次                       ▪▪▪▪▪▪▪ ▪▪▪▪▪▪▪ ▪▪▪▪▪▪▪ ▪▪▪
//          11:02 · 今天第 3 次   ━━━━━━━━━━━━━━━━━━━━━━━  12 秒
//          [30] [                     ]                  这次不做   做了
//
// The squares are the last four weeks, a week to a group, Monday first,
// today last (full: done as many times as asked; half: some; no streaks).
// The timer runs from when the bar comes up, only for a habit that says how
// long. The count box shows only for a habit with a usual count, filled with
// it. The other box is the line's own words, empty (AGENTS.md: an empty box
// stays empty).
//
// It stays until a button is pressed (Escape in it is 这次不做). It never takes
// the caret: the page's part of the window ends above it (foot.ts), and the
// line being written is moved up out from under it. 做了 writes one log at the
// bottom of the page through main (main.ts); this step it is always one the
// user opened (by: self). Reminders, with 15 分钟后, are step 42's.
import { BAR_DAYS, HABIT_LIMITS, WORDS_MAX, type HabitBar, type HabitDoneRequest } from '../rows.ts';
import { clock, timeOf } from './clock.ts';
import { foot } from './foot.ts';
import { barWeeks, barWhen, timerWords } from './habit-words.ts';

/** What the bar needs from the page (main.ts). `done` writes it: 'ok', or why not ('request': the count; 'changed': no longer a habit). */
export type BarActs = {
  read(id: string): Promise<HabitBar | null>;
  done(req: HabitDoneRequest): 'ok' | 'changed' | 'request';
  editorHasFocus(): boolean;
  refocus(): void;
  /** Where the caret's line ends on screen, while the editor has the focus. */
  caretBottom(): number | null;
  /** It came or went: what keeps out from under it measures again (the panel). */
  moved(): void;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
}

/** The count box's words as a count: a whole number in the habit's range (full-width digits too), none when empty, null when neither. */
export function readAmount(s: string): number | undefined | null {
  const v = s.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (v === '') return undefined;
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= HABIT_LIMITS.amount[0] && n <= HABIT_LIMITS.amount[1] ? n : null;
}

/** The bar: `open(id)` shows it for that habit (another one's bar is replaced), `close()` lets it go, `id()` is the habit it shows. */
export function startBar(acts: BarActs): { open(id: string): void; close(): void; id(): string | null } {
  let bar: HTMLElement | null = null;
  let shown: string | null = null;
  let asked = 0;
  let tick: ReturnType<typeof setInterval> | undefined;
  let hadEditor = false;

  const setFoot = (h: number) => {
    foot.h = h;
    document.body.style.setProperty('--foot-h', `${h}px`);
    acts.moved();
  };

  const close = (refocus = false) => {
    asked++;
    clearInterval(tick);
    if (!bar) return;
    const inBar = bar.contains(document.activeElement);
    bar.remove();
    bar = null;
    shown = null;
    setFoot(0);
    if (refocus || inBar) { if (hadEditor) acts.refocus(); }
  };

  const draw = (h: HabitBar) => {
    clearInterval(tick);
    const b = el('section', 'habit-bar');
    b.setAttribute('aria-label', '微习惯');
    b.dataset.habit = h.id;
    const box = el('div', 'in');

    // The first line: the tag, the name, the weeks.
    const tag = el('span', `tag habit-tag${h.type.paused ? ' paused' : ''}`, '习惯');
    const name = el('span', h.name === '' ? 'name empty' : 'name', h.name === '' ? '空白的块' : h.name);
    const weeks = el('span', 'weeks');
    weeks.setAttribute('aria-hidden', 'true');
    for (const w of barWeeks(h.days, h.today, h.type.times)) {
      const g = el('span', 'wk');
      for (const d of w) g.append(el('span', `d ${d}`));
      weeks.append(g);
    }

    // The second: when, which time today, and the timer.
    const when = el('span', 'when', barWhen(timeOf(Date.now(), clock.zone), h.done));
    const second = el('span', 'l2');
    second.append(when);
    if (h.type.seconds !== undefined) {
      const total = h.type.seconds;
      const timer = el('span', 'timer');
      const track = el('span', 'track');
      const run = el('span', 'run');
      track.append(run);
      const left = el('span', 'left', timerWords(total, total));
      timer.append(track, left);
      second.append(timer);
      const t0 = Date.now();
      // Each second: the run grows to where it will be a second on (a 1 s linear transition), the words count down.
      const step = () => {
        const gone = Math.min(total, Math.floor((Date.now() - t0) / 1000));
        const next = Math.min(total, gone + 1);
        run.style.transform = `scaleX(${next / total})`;
        left.textContent = timerWords(total, total - gone);
        if (gone >= total) { clearInterval(tick); b.classList.add('up'); }
      };
      tick = setInterval(step, 1000);
      queueMicrotask(step);
    }

    // The third: the count, the line's words, the buttons.
    const third = el('span', 'l3');
    let amount: HTMLInputElement | null = null;
    if (h.type.amount !== undefined) {
      amount = el('input', 'amount');
      amount.name = 'amount';
      amount.inputMode = 'numeric';
      amount.autocomplete = 'off';
      amount.value = String(h.type.amount);
      third.append(amount);
    }
    const words = el('input', 'words');
    words.name = 'words';
    words.autocomplete = 'off';
    words.maxLength = WORDS_MAX;
    words.setAttribute('aria-label', '这一次的话');
    const skip = el('button', 'skip', '这次不做');
    skip.type = 'button';
    const done = el('button', 'done', '做了');
    done.type = 'button';
    third.append(words, skip, done);

    box.append(tag, name, weeks, second, third);
    b.append(box);

    const doIt = () => {
      const n = amount ? readAmount(amount.value) : undefined;
      if (amount) amount.setAttribute('aria-invalid', String(n === null));
      if (n === null) { amount!.focus(); return; }
      const said = words.value.trim();
      const r = acts.done({ habit: h.id, ...(n !== undefined ? { amount: n } : {}), ...(said ? { words: said } : {}) });
      if (r === 'request') { amount?.setAttribute('aria-invalid', 'true'); return; }
      close(true);
    };
    done.addEventListener('click', doIt);
    skip.addEventListener('click', () => close(true));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      // Enter in a box is 做了 (not while an input method is choosing).
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && (e.target === words || e.target === amount)) { e.preventDefault(); doIt(); }
    });
    amount?.addEventListener('input', () => amount!.removeAttribute('aria-invalid'));
    // A press on it, but not in a box, leaves the caret where it is.
    b.addEventListener('mousedown', (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });

    const was = bar;
    bar = b;
    shown = h.id;
    if (was) was.replaceWith(b);
    else document.body.append(b);
    setFoot(b.offsetHeight);
    // The line being written, if now under it, moves up above it.
    const c = acts.caretBottom();
    const room = window.innerHeight - foot.h - 12;
    if (c !== null && c > room && c <= window.innerHeight) window.scrollBy(0, c - room);
  };

  return {
    open: (id) => {
      if (shown === id) return; // already up
      const n = ++asked;
      if (!bar) hadEditor = acts.editorHasFocus();
      void acts.read(id).then((h) => {
        if (n !== asked || !h || h.days.length !== BAR_DAYS) return; // another asked for since, or no longer a habit
        draw(h);
      });
    },
    close: () => close(true),
    id: () => shown,
  };
}
