// Step 41 (ADR 0006 decisions 3 and 4): the bar at the window's bottom, to
// do one habit now. It spans the window; its words sit on the page's column,
// starting where the page's do. Four lines:
//
//      倒完水，提肛 30 次                            一 二 三 四 五 六 日
//      11:02 · 今天第 3 次                          ●  ●  ◐  ○  ●  ·  ·
//    ✓ 做了 30 · ______________________________________________________
//      [▓▓▓▓▓▓ 还剩 12 秒               ]   15 分钟后   这次不做   [做了]
//
// The third is the log as it will be written, drawn as a line of the page
// being written (its ✓ in the bullet's column) with a rule under it (step
// 53: the caret line's ground, empty, looked like a bar that did not move):
// the count, inline, as the log says it, then the line's own words (step 42,
// at acceptance: the boxes looked like a toy's and did not line up). The
// timer is with the buttons, the one row of things to press.
//
// The week is this one, Monday first, each day under its name (full: done
// as many times as asked; half: some; empty: none; a dot: still to come; no
// streaks). Step 41 had four weeks of squares; at step 42's acceptance they
// were hard to read. The timer, only for a habit that says how long, is one
// piece (step 53; it was a button, a thin bar and the words apart), filled
// from the left as the slot under way on the timeline is: `开始 · 1 分钟`,
// pressed, runs, only while the app is the one in front (step 42, at
// acceptance: a reminder comes up while the user is elsewhere); `还剩 42 秒`;
// `1 分钟到了`, green, no sound. The
// count box shows only for a habit with a usual count, filled with
// it. The other box is the line's own words, empty (AGENTS.md: an empty box
// stays empty).
//
// It stays until a button is pressed (Escape in it is 这次不做). It never takes
// the caret: the page's part of the window ends above it (foot.ts), and the
// line being written is moved up out from under it. 做了 writes one log at the
// bottom of the page through main (main.ts): one the user opened is theirs
// (by: self). Step 42: a reminder's bar names its nudge, has 15 分钟后 before
// 这次不做, and every way it goes is that nudge's answer: 做了 with the log,
// 15 分钟后, 这次不做 (Escape too, and another habit's bar opened over it).
// Step 47 (at acceptance): opened from a slot on the timeline, the bar is the
// same; how much is the slot's, if it says, and 做了 names the slot, so the
// log is the plan's (by: plan).
import { BAR_DAYS, HABIT_LIMITS, WORDS_MAX, type HabitBar, type HabitDoneRequest } from '../rows.ts';
import { clock, timeOf } from './clock.ts';
import { foot } from './foot.ts';
import { icon, PATHS } from './icons.ts';
import { barWeek, barWhen, timerGo, timerGone, timerHold, timerWords, WEEK_DAYS, type TimerRun } from './habit-words.ts';
import { W } from './lang.ts';

/** Step 47: a bar opened from a slot on the timeline: the day and the slot, and how much the slot says. */
export type BarPlan = { day: string; slot: string; amount?: number };

/** What the bar needs from the page (main.ts). `done` writes it: 'ok', or why not ('request': the count; 'changed': no longer a habit). */
export type BarActs = {
  read(id: string): Promise<HabitBar | null>;
  done(req: HabitDoneRequest): 'ok' | 'changed' | 'request';
  /** Step 42: 15 分钟后 or 这次不做 on a reminder's bar. */
  answer(nudge: string, what: 'later' | 'skipped'): void;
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

/** The bar: `open(id, nudge?, plan?)` shows it for that habit, for a reminder when it names its nudge, from a slot when it names one (another bar is replaced), `close()` lets it go, `id()` is the habit it shows. */
export function startBar(acts: BarActs): { open(id: string, nudge?: string, plan?: BarPlan): void; close(): void; id(): string | null } {
  let bar: HTMLElement | null = null;
  let shown: string | null = null;
  let shownNudge: string | null = null;
  let shownSlot: string | null = null;
  let asked = 0;
  let tick: ReturnType<typeof setInterval> | undefined;
  let offFocus = () => {};
  let hadEditor = false;

  const setFoot = (h: number) => {
    foot.h = h;
    document.body.style.setProperty('--foot-h', `${h}px`);
    acts.moved();
  };

  const close = (refocus = false) => {
    asked++;
    clearInterval(tick);
    offFocus();
    if (!bar) return;
    const inBar = bar.contains(document.activeElement);
    bar.remove();
    bar = null;
    shown = null;
    shownNudge = null;
    shownSlot = null;
    setFoot(0);
    if (refocus || inBar) { if (hadEditor) acts.refocus(); }
  };

  const draw = (h: HabitBar, nudge: string | null, plan: BarPlan | null) => {
    clearInterval(tick);
    offFocus();
    const b = el('section', 'habit-bar');
    b.setAttribute('aria-label', W.microHabit);
    b.dataset.habit = h.id;
    if (nudge !== null) b.dataset.nudge = nudge;
    const box = el('div', 'in');

    // The first line: the name; the week's day names, its days on the second line under them.
    const name = el('span', h.name === '' ? 'name empty' : 'name', h.name === '' ? W.emptyBlock : h.name);
    const week = el('span', 'week');
    week.setAttribute('aria-hidden', 'true');
    const fills = barWeek(h.days, h.today, h.type.times);
    const todayAt = fills.lastIndexOf('later') === -1 ? 6 : fills.indexOf('later') - 1;
    fills.forEach((f, i) => {
      const day = el('span', i === todayAt ? 'day today' : 'day');
      day.append(el('span', 'dn', WEEK_DAYS[i]), el('span', `d ${f}`));
      week.append(day);
    });

    // The second: when, and which time today.
    const when = el('span', 'when', barWhen(timeOf(Date.now(), clock.zone), h.done));
    const second = el('span', 'l2');
    second.append(when);
    // The fourth: the timer, then the buttons.
    const third = el('span', 'l3');
    if (h.type.seconds !== undefined) {
      const total = h.type.seconds;
      const timer = el('span', 'timer');
      const go = el('button', 'go'); // all of it, until pressed
      go.type = 'button';
      go.append(icon([...PATHS.play], true), el('span', '', timerWords(total, total, false)));
      const run = el('span', 'run');
      const left = el('span', 'left');
      timer.append(run, go);
      third.append(timer);
      let r: TimerRun = { ran: 0, since: null };
      let started = false;
      // Each second, while it runs: the run grows to where it will be a second on (a 1 s linear transition), the words count down.
      const step = () => {
        const gone = Math.min(total, timerGone(r, Date.now()));
        left.textContent = timerWords(total, total - gone);
        if (gone >= total) { clearInterval(tick); offFocus(); run.style.transform = 'scaleX(1)'; b.classList.add('up'); b.classList.remove('running'); return; }
        if (r.since !== null) run.style.transform = `scaleX(${Math.min(total, gone + 1) / total})`;
      };
      // It runs only while the app is in front: away, it stops where it is seen; back, it goes on.
      const hold = () => {
        if (r.since === null) return;
        r = timerHold(r, Date.now());
        clearInterval(tick);
        run.style.transform = `scaleX(${Math.min(1, r.ran / 1000 / total)})`;
        b.classList.remove('running');
        step();
      };
      const resume = () => {
        if (!started || r.since !== null || b.classList.contains('up') || !document.hasFocus()) return;
        r = timerGo(r, Date.now());
        b.classList.add('running');
        clearInterval(tick);
        tick = setInterval(step, 1000);
        step();
      };
      go.addEventListener('click', () => { started = true; left.textContent = timerWords(total, total); go.replaceWith(left); resume(); });
      window.addEventListener('blur', hold);
      window.addEventListener('focus', resume);
      offFocus = () => { window.removeEventListener('blur', hold); window.removeEventListener('focus', resume); offFocus = () => {}; };
    }

    // The third: the log's line, the count in it as the log says it.
    const line = el('span', 'line');
    let amount: HTMLInputElement | null = null;
    const preset = plan?.amount ?? h.type.amount; // the slot's, if it says
    if (preset !== undefined) {
      amount = el('input', 'amount');
      amount.name = 'amount';
      amount.inputMode = 'numeric';
      amount.autocomplete = 'off';
      amount.setAttribute('aria-label', W.howMany);
      amount.value = String(preset);
      line.append(el('span', 'did', W.did), amount, el('span', 'sep', '·'));
    }
    const words = el('input', 'words');
    words.name = 'words';
    words.autocomplete = 'off';
    words.maxLength = WORDS_MAX;
    words.setAttribute('aria-label', W.wordsOnIt);
    const later = nudge === null ? null : el('button', 'later', W.in15);
    if (later) later.type = 'button';
    const skip = el('button', 'skip', W.skip);
    skip.type = 'button';
    const done = el('button', 'done', W.didIt);
    done.type = 'button';
    line.append(words);
    const acts3 = el('span', 'acts');
    acts3.append(...(later ? [later] : []), skip, done);
    third.append(acts3);
    // A press on the line's ground, not in a box, goes to its words.
    line.addEventListener('mousedown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      ((e.target as HTMLElement).classList.contains('did') && amount ? amount : words).focus();
    });

    box.append(name, week, second, line, third);
    b.append(box);

    const doIt = () => {
      const n = amount ? readAmount(amount.value) : undefined;
      if (amount) amount.setAttribute('aria-invalid', String(n === null));
      if (n === null) { amount!.focus(); return; }
      const said = words.value.trim();
      const r = acts.done({ habit: h.id, ...(nudge !== null ? { nudge } : {}), ...(plan ? { plan: { day: plan.day, slot: plan.slot } } : {}), ...(n !== undefined ? { amount: n } : {}), ...(said ? { words: said } : {}) });
      if (r === 'request') { amount?.setAttribute('aria-invalid', 'true'); return; }
      close(true);
    };
    const notNow = () => {
      if (nudge !== null) acts.answer(nudge, 'skipped');
      close(true);
    };
    done.addEventListener('click', doIt);
    skip.addEventListener('click', notNow);
    later?.addEventListener('click', () => { acts.answer(nudge!, 'later'); close(true); });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); notNow(); return; }
      // Enter in a box is 做了 (not while an input method is choosing).
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && (e.target === words || e.target === amount)) { e.preventDefault(); doIt(); }
    });
    amount?.addEventListener('input', () => amount!.removeAttribute('aria-invalid'));
    // A press on it, but not in a box, leaves the caret where it is.
    b.addEventListener('mousedown', (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });

    const was = bar;
    bar = b;
    shown = h.id;
    shownNudge = nudge;
    shownSlot = plan?.slot ?? null;
    if (was) was.replaceWith(b);
    else document.body.append(b);
    setFoot(b.offsetHeight);
    // The line being written, if now under it, moves up above it.
    const c = acts.caretBottom();
    const room = window.innerHeight - foot.h - 12;
    if (c !== null && c > room && c <= window.innerHeight) window.scrollBy(0, c - room);
  };

  return {
    open: (id, nudge, plan) => {
      if (shown === id && (nudge === undefined || nudge === shownNudge) && (plan?.slot ?? null) === shownSlot) return; // already up (a reminder's stays one)
      // A reminder's bar another bar replaces was passed over: 这次不做.
      if (shownNudge !== null && nudge !== shownNudge) { acts.answer(shownNudge, 'skipped'); shownNudge = null; }
      const n = ++asked;
      if (!bar) hadEditor = acts.editorHasFocus();
      void acts.read(id).then((h) => {
        if (n !== asked || !h || h.days.length !== BAR_DAYS) return; // another asked for since, or no longer a habit
        draw(h, nudge ?? null, plan ?? null);
      });
    },
    close: () => close(true),
    id: () => shown,
  };
}
