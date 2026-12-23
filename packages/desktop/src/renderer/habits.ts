// Micro-habits on the page (step 40, ADR 0006).
//
// A habit is a block whose words are its name; its settings (how many times
// a day, how long each time, how many each time, paused) are its type, set
// and changed from the block's right-click menu through one small form. Each
// change is an ordinary edit, as ticking a to-do is: in undo history, saved
// with the block's rev, a conflict if it changed elsewhere meanwhile.
//
// After a habit's words, what it is set to, in words, so it can be read
// without opening the form (the user, 2026-12-14): today's count as dots and
// `今天 2/4`, then `每天 4 次 · 每次 20 秒 · 每次做 30` (a decoration, never
// saved). One time a habit was done (a habit log, made by the bar from step
// 41) is a line of its own: a ✓ where the bullet would be, `远眺 20 秒 · 做了
// 30 · ` then its own words (which stay editable), its time on the right like
// any block's.
//
// Step 40b: the same form opens from a habit's row on the panel, where the
// habit may not be on the page: there each change is written by main (main.ts).
//
// Step 41: a press on what follows a habit's words opens the bar at the
// window's bottom (habit-bar.ts), to do it now.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { HABIT_LIMITS, type BlockType, type HabitInfo, type HabitType } from '../rows.ts';
import { durationWords, habitWords, logWords, settingsWords } from './habit-words.ts';
import { setType } from './kinds.ts';
import { LOADING } from './load.ts';
import { W } from './lang.ts';

export { durationWords, habitWords, logWords, MAX_DOTS, settingsWords } from './habit-words.ts';

/** What this needs from the page (main.ts); step 41: `bar` opens the habit bar for a habit (habit-bar.ts). */
export const habits: { api: { habits(ids: string[]): Promise<HabitInfo[]> } | null; bar: ((id: string) => void) | null } = { api: null, bar: null };

type State = Map<string, HabitInfo>;
const key = new PluginKey<{ info: State; decos: DecorationSet }>('habits');
let view: EditorView | null = null;

/** The settings a new habit starts with (ADR 0006: the form opens on them). */
export const NEW_HABIT: HabitType = { kind: 'habit', times: 3 };

function decorate(doc: PMNode, info: State): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'line') return false;
    if (node.type.name !== 'block') return true;
    const t = node.attrs.blockType as BlockType | null;
    const line = node.firstChild!;
    if (t?.kind === 'habit') {
      const id = node.attrs.blockId as string | null;
      const { dots, words } = habitWords(t, id ? info.get(id)?.done ?? 0 : 0);
      // At the end of the line's words (after the caret's place there).
      decos.push(Decoration.widget(pos + 2 + line.content.size, () => {
        const el = document.createElement('span');
        el.className = `hcount${t.paused ? ' paused' : ''}`;
        el.contentEditable = 'false';
        if (dots) {
          const row = document.createElement('span');
          row.className = 'hdots';
          for (let i = 0; i < dots.of; i++) {
            const d = document.createElement('span');
            if (i < dots.done) d.className = 'on';
            row.append(d);
          }
          el.append(row);
        }
        const w = document.createElement('span');
        w.textContent = words;
        el.append(w);
        return el;
      }, { side: 1, key: `hcount-${dots?.done ?? ''}-${words}`, ignoreSelection: true, marks: [] }));
    } else if (t?.kind === 'habit_log') {
      const words = logWords(info.get(t.habit)?.name, t.amount, line.content.size > 0);
      if (!words) return true;
      // Inside the line, before the caret's place at its start, as an item block's tag is.
      decos.push(Decoration.widget(pos + 2, () => {
        const el = document.createElement('span');
        el.className = 'hlog';
        el.contentEditable = 'false';
        el.textContent = words;
        return el;
      }, { side: -1, key: `hlog-${words}`, ignoreSelection: true, marks: [] }));
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

/**
 * Whether a change only typed or deleted words inside one line: the marks
 * then only move with the words (they are mapped, not drawn again, which
 * walks the page: 0.4 ms at 3,000 blocks, measured 2026-12-14). Anything
 * else (a kind set, blocks split, joined, moved or loaded, a record's words)
 * draws them again.
 */
function onlyWords(tr: Transaction): boolean {
  return tr.steps.every((step, i) => {
    if (!(step instanceof ReplaceStep)) return false;
    const doc = tr.docs[i]!;
    const { from, to } = step as unknown as { from: number; to: number };
    const a = doc.resolve(from), b = doc.resolve(to);
    let inline = true;
    step.slice.content.forEach((n) => { if (!n.isInline) inline = false; });
    if (!(inline && step.slice.openStart === 0 && step.slice.openEnd === 0 && a.parent.type.name === 'line' && a.sameParent(b))) return false;
    // A record's mark says whether words follow it (` · `): its words are drawn again.
    return (a.node(a.depth - 1).attrs.blockType as BlockType | null | undefined)?.kind !== 'habit_log';
  });
}

type Drawn = { info: State; decos: DecorationSet };

export const Habits = Extension.create({
  name: 'habitMarks',
  addProseMirrorPlugins: () => [
    new Plugin<Drawn>({
      key,
      state: {
        init: (_c, state) => ({ info: new Map(), decos: decorate(state.doc, new Map()) }),
        apply: (tr, prev, _old, state) => {
          const info = tr.getMeta(key) as State | undefined;
          if (info) return { info, decos: decorate(state.doc, info) };
          if (!tr.docChanged) return prev;
          if (onlyWords(tr)) return { info: prev.info, decos: prev.decos.map(tr.mapping, tr.doc) };
          return { info: prev.info, decos: decorate(state.doc, prev.info) };
        },
      },
      props: {
        decorations: (state) => key.getState(state)?.decos ?? null,
        handleDOMEvents: {
          // Step 41 (ADR 0006 decision 4): a press on what follows a habit's
          // words (today's dots and its settings) opens the bar, as a press on
          // its row on the panel does; taken before the editor puts the caret
          // there. Only a plain left press, on a habit already saved.
          mousedown: (_view, e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
            const mark = (e.target as HTMLElement).closest?.('.hcount');
            const id = (mark?.closest('.block') as HTMLElement | null)?.dataset.blockId;
            if (!mark || !id || !habits.bar) return false;
            e.preventDefault();
            habits.bar(id);
            return true;
          },
        },
      },
    }),
  ],
});

/** This transaction carries the habits' names and today's counts, as main gave them (outside undo). */
export const withHabitInfo = (tr: Transaction, rows: HabitInfo[]): Transaction =>
  tr.setMeta(key, new Map(rows.map((r) => [r.id, r]))).setMeta('addToHistory', false);

/** The marks' specs as drawn now (for tests: the same objects after typing means they were moved, not drawn again). */
export const habitSpecsOf = (state: EditorState): object[] => (key.getState(state)?.decos.find() ?? []).map((d) => d.spec as object);

/** The marks as drawn now, as [where, what] (for tests). */
export const habitMarksOf = (state: EditorState): [number, string][] =>
  (key.getState(state)?.decos.find() ?? []).map((d) => [d.from, String((d.spec as { key: string }).key)]);

/** The habits the page shows: its habit blocks, and the habits its logs name. */
function habitIds(doc: PMNode): string[] {
  const ids = new Set<string>();
  doc.descendants((n) => {
    if (n.type.name === 'line') return false;
    const t = n.attrs.blockType as BlockType | null | undefined;
    if (t?.kind === 'habit' && n.attrs.blockId) ids.add(n.attrs.blockId as string);
    if (t?.kind === 'habit_log') ids.add(t.habit);
    return true;
  });
  return [...ids].slice(0, 1000);
}

/** Read the habits' names and counts now, after each save and load (`saved`: autosave's meta), when the window comes back, and each minute. */
export function startHabits(editor: Editor, saved: string): { check(): void } {
  view = editor.view;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  const read = () => {
    const api = habits.api;
    if (!api || editor.isDestroyed) return;
    const ids = habitIds(editor.state.doc);
    const n = ++asked;
    void (ids.length ? api.habits(ids) : Promise.resolve([] as HabitInfo[])).then((rows) => {
      if (n !== asked || editor.isDestroyed) return; // a newer read is on its way
      const now = key.getState(editor.state)?.info;
      if (now && now.size === rows.length && rows.every((r) => { const o = now.get(r.id); return o?.name === r.name && o.done === r.done; })) return; // nothing new: no redraw
      editor.view.dispatch(withHabitInfo(editor.state.tr, rows));
    });
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(read, 200); };
  editor.on('transaction', ({ transaction }) => { if (transaction.getMeta(saved) || transaction.getMeta(LOADING)) soon(); });
  window.addEventListener('focus', soon); // a count changed by wb meanwhile
  setInterval(soon, 60_000); // a new day while the window sits open (redrawn only if a count changed)
  read();
  return { check: soon };
}

// ---------------------------------------------------------------------------
// The form: the block's right-click menu opens it (follow.ts).

/** Where block `id` is on the page now, or -1. */
function posOf(doc: PMNode, id: string): number {
  let at = -1;
  doc.descendants((n, pos) => {
    if (at >= 0 || n.type.name === 'line') return false;
    if (n.type.name === 'block' && n.attrs.blockId === id) { at = pos; return false; }
    return true;
  });
  return at;
}

/** Give block `id` this type (a habit, or null: text again), as one edit; false if it is no longer on the page. */
function retype(id: string, to: BlockType | null): boolean {
  if (!view) return false;
  const at = posOf(view.state.doc, id);
  if (at < 0) return false;
  view.dispatch(setType(view.state.tr, at, to));
  return true;
}

/**
 * What the form's fields say, as a habit's settings: null where a field does
 * not hold what core takes (HABIT_LIMITS),
 * with which fields are wrong. An empty optional field is none.
 */
export function readForm(f: { times: string; seconds: string; amount: string; paused: boolean }): { type: HabitType | null; bad: ('times' | 'seconds' | 'amount')[] } {
  const num = (s: string, [lo, hi]: readonly [number, number]): number | null | undefined => {
    // Full-width digits (an input method's ０-９) are digits too.
    const v = s.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    if (v === '') return undefined;
    if (!/^\d+$/.test(v)) return null;
    const n = Number(v);
    return n >= lo && n <= hi ? n : null;
  };
  const times = num(f.times, HABIT_LIMITS.times);
  const seconds = num(f.seconds, HABIT_LIMITS.seconds);
  const amount = num(f.amount, HABIT_LIMITS.amount);
  const bad: ('times' | 'seconds' | 'amount')[] = [];
  if (times === null || times === undefined) bad.push('times'); // the one a habit needs
  if (seconds === null) bad.push('seconds');
  if (amount === null) bad.push('amount');
  if (times === null || times === undefined || seconds === null || amount === null) return { type: null, bad };
  return { type: { kind: 'habit', times, ...(seconds !== undefined ? { seconds } : {}), ...(amount !== undefined ? { amount } : {}), ...(f.paused ? { paused: true as const } : {}) }, bad };
}

let form: HTMLElement | null = null;
const closeForm = (refocus = true) => {
  if (!form) return;
  form.remove();
  form = null;
  if (refocus) view?.focus();
};
let listening = false; // the window's listeners, set on the first form (so this file also loads in Node's tests)
const listen = () => {
  if (listening) return;
  listening = true;
  window.addEventListener('mousedown', (e) => { if (form && !form.contains(e.target as Node)) closeForm(false); }, true);
  window.addEventListener('blur', () => closeForm(false));
};

/** The form's choices (ADR 0006's ranges): times a day, and how long each time (undefined: no timer). 其他… takes any other. */
export const TIMES_CHOICES = [1, 2, 3, 4, 6, 8] as const;
export const SECONDS_CHOICES = [undefined, 20, 60, 120, 300] as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, words?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (words !== undefined) e.textContent = words;
  return e;
}

/**
 * The habit's settings, under its line: a question per setting, answered by
 * pressing one of a few choices (其他… opens a box for any other), the box
 * for how many each time, a switch to pause it, and the way back to plain
 * text. Each answer changes the block at once, when it is one a habit takes;
 * the top repeats the settings in the words the page shows them in.
 */
export function openHabitForm(id: string, x: number, y: number): void {
  const v = view;
  const at = v ? posOf(v.state.doc, id) : -1;
  const node = at >= 0 ? v!.state.doc.nodeAt(at) : null;
  if (!v || !node || (node.attrs.blockType as BlockType | null)?.kind !== 'habit') return;
  showForm({
    name: node.firstChild!.textContent.replace(/\s+/g, ' ').trim(),
    now: () => {
      const where = posOf(v.state.doc, id);
      const t = where >= 0 ? (v.state.doc.nodeAt(where)!.attrs.blockType as BlockType | null) : null;
      return t?.kind === 'habit' ? t : null;
    },
    set: (t) => retype(id, t),
    under: (v.nodeDOM(at) as HTMLElement | null)?.querySelector(':scope > .line')?.getBoundingClientRect() ?? null,
  }, x, y);
}

/**
 * What the form changes (step 40b): a habit on the page (`openHabitForm`:
 * through the editor, each change one edit in undo history), or one on the
 * panel, which may not be on the page (main.ts: written by main, as an
 * answer is). `now`: its settings as they are, null when it is no longer a
 * habit (the form closes). `set`: false when it could not be changed.
 * `under`: the line or row the form opens under.
 */
export type HabitTarget = { name: string; now(): HabitType | null; set(t: HabitType | null): boolean; under: DOMRect | null };

/** The form for `t`, under its line or row (else under the point x, y). */
export function showForm(t: HabitTarget, x: number, y: number): void {
  listen();
  closeForm(false);
  const start = t.now();
  if (!start) return;
  const f = el('div', 'habit-form');
  f.tabIndex = -1;
  const head = el('div', 'head');
  const name = el('div', 'name', t.name);
  const sum = el('div', 'sum', settingsWords(start));
  head.append(name, sum);
  f.append(head);

  // A question and its choices; the last, 其他…, shows a box for any other number.
  const ask = (field: 'times' | 'seconds', question: string, choices: readonly (number | undefined)[], words: (n: number | undefined) => string, unit: string, now: number | undefined) => {
    const row = el('div', 'ask');
    row.append(el('div', 'q', question));
    const opts = el('div', 'opts');
    opts.setAttribute('role', 'radiogroup');
    opts.setAttribute('aria-label', question);
    opts.dataset.name = field;
    const buttons = choices.map((c) => {
      const b = el('button', 'opt', words(c));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.value = c === undefined ? '' : String(c);
      opts.append(b);
      return b;
    });
    const other = el('button', 'opt other', W.other);
    other.type = 'button';
    other.setAttribute('role', 'radio');
    opts.append(other);
    const box = el('span', 'other-box');
    const input = el('input', '');
    input.name = field;
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    box.append(input, el('span', 'unit', unit));
    opts.append(box);
    row.append(opts);
    f.append(row);
    const custom = !choices.includes(now);
    let value = custom ? String(now ?? '') : (now === undefined ? '' : String(now));
    input.value = custom ? value : '';
    const mark = (chosen: HTMLButtonElement) => {
      for (const b of [...buttons, other]) b.setAttribute('aria-checked', String(b === chosen));
      box.hidden = chosen !== other;
    };
    mark(custom ? other : buttons[choices.indexOf(now)]!);
    buttons.forEach((b) => b.addEventListener('click', () => { mark(b); value = b.dataset.value!; input.value = ''; apply(); }));
    other.addEventListener('click', () => { mark(other); value = input.value; input.focus(); input.select(); apply(); });
    input.addEventListener('input', () => { value = input.value; apply(); });
    return { input, value: () => value };
  };
  const times = ask('times', W.askTimes, TIMES_CHOICES, (n) => String(n), W.timesUnit, start.times);
  const seconds = ask('seconds', W.askSeconds, SECONDS_CHOICES, (n) => (n === undefined ? W.noTimer : durationWords(n)), W.secondsUnit, start.seconds);

  const askAmount = el('div', 'ask');
  askAmount.append(el('div', 'q', W.askAmount));
  const amountRow = el('label', 'amount');
  const amount = el('input', '');
  amount.name = 'amount';
  amount.inputMode = 'numeric';
  amount.autocomplete = 'off';
  amount.value = start.amount === undefined ? '' : String(start.amount);
  const none = el('span', 'unit', W.noAmount); // what an empty box means (the user chose to show it, 2026-12-14)
  amountRow.append(amount, none);
  askAmount.append(amountRow);
  f.append(askAmount);

  const pauseRow = el('div', 'ask pause');
  const pauseWords = el('span', 'q', W.pauseIt);
  pauseWords.id = 'habit-form-pause';
  const paused = el('button', 'switch');
  paused.type = 'button';
  paused.name = 'paused';
  paused.setAttribute('role', 'switch');
  paused.setAttribute('aria-labelledby', pauseWords.id);
  paused.setAttribute('aria-checked', String(start.paused === true));
  paused.append(el('span', 'knob'));
  pauseRow.append(pauseWords, paused);
  f.append(pauseRow);

  const off = el('button', 'off', W.notHabit);
  off.type = 'button';
  f.append(off);

  const apply = () => {
    none.hidden = amount.value.trim() !== '';
    const r = readForm({ times: times.value(), seconds: seconds.value(), amount: amount.value, paused: paused.getAttribute('aria-checked') === 'true' });
    for (const i of [times.input, seconds.input, amount]) i.setAttribute('aria-invalid', String(r.bad.includes(i.name as 'times')));
    if (!r.type) return;
    sum.textContent = settingsWords(r.type);
    const now = t.now();
    if (!now) { closeForm(false); return; } // changed meanwhile (undone, say)
    if (now.times === r.type.times && now.seconds === r.type.seconds && now.amount === r.type.amount && now.paused === r.type.paused) return;
    if (!t.set(r.type)) closeForm(false);
  };
  amount.addEventListener('input', apply);
  paused.addEventListener('click', () => { paused.setAttribute('aria-checked', String(paused.getAttribute('aria-checked') !== 'true')); apply(); });
  f.addEventListener('keydown', (e) => {
    // Space presses a choice; Enter, as Escape, closes the form.
    if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); closeForm(); }
  });
  off.addEventListener('click', () => { t.set(null); closeForm(); });
  none.hidden = amount.value.trim() !== '';
  document.body.append(f);
  form = f;
  // As wide as its widest row of choices (其他…'s box aside), so that row ends where the lines and the switch's row end.
  const widest = Math.max(...[...f.querySelectorAll<HTMLElement>('.opts')].map((o) => {
    const last = [...o.querySelectorAll<HTMLElement>('.opt')].at(-1);
    return last ? last.getBoundingClientRect().right - o.getBoundingClientRect().left : 0;
  }));
  if (widest > 0) f.style.width = `${f.getBoundingClientRect().width - f.querySelector<HTMLElement>('.opts')!.getBoundingClientRect().width + widest}px`;
  // Under the habit's line or row, its left edge with the words' (above it when there is no room below); else under the point.
  const line = t.under;
  const left = line ? line.left : x;
  const below = line ? line.bottom + 6 : y + 4;
  const above = line ? line.top - 6 : y - 4;
  f.style.left = `${Math.max(8, Math.min(left, window.innerWidth - f.offsetWidth - 8))}px`;
  f.style.top = `${below + f.offsetHeight > window.innerHeight - 8 ? Math.max(8, above - f.offsetHeight) : below}px`;
  f.focus(); // Esc and Enter close it at once; Tab goes to the choices
}

/**
 * The rows the block menu gets for block `id` (follow.ts): 设成微习惯… on a
 * block that can be one (not an image, an item block, a response or a log),
 * 微习惯… on a habit. Both open the form; the first makes it a habit first.
 */
export function habitEntries(id: string, kind: string | undefined, x: number, y: number): { words: string; run(): void }[] {
  if (kind === 'habit') return [{ words: W.habitMenu, run: () => openHabitForm(id, x, y) }];
  if (kind === 'image' || kind === 'item' || kind === 'response' || kind === 'habit_log') return [];
  return [{ words: W.makeHabit, run: () => { if (retype(id, NEW_HABIT)) openHabitForm(id, x, y); } }];
}
