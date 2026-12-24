// The page: loads the bottom of the stream into the editor, puts the caret at
// the end, ready to type, saves as you go, slides the window as you scroll
// (loading near an edge, unloading far from it), and
// shows the blocks the top row sits in at the top of the window, and floats
// the format bar over selected words.
import type { EditorView } from '@tiptap/pm/view';
import type { ActRequest, ActResult, AgentId, DayPlan, PlanActResult, PlanSayRequest, AnswerRequest, AnswerResult, FollowUp, HabitBar, HabitDoneRequest, HabitDoneResult, HabitInfo, HabitRequest, HabitResult, HabitType, Nudge, NudgeAnswerRequest, PageRow, PanelHabit, ItemCard, ItemTag, Story, Around, Command, DayStart, Deleted, FoldRequest, FoldResult, Found, ImageType, PageBelow, PageChunk, Panel, PutImage, RefTarget, SaveBatch, SaveResult, Settings, SettingsPatch, SkillStatus, WithdrawRequest, WithdrawResult } from '../rows.ts';
import { SAVED, startAutosave, Unsaved } from './autosave.ts';
import { rowsToDoc } from './doc.ts';
import { createEditor } from './editor.ts';
import { redrawTimes } from './day-heads.ts';
import { applySettings, startChrome } from './chrome.ts';
import { images, insertImage } from './images.ts';
import { startBlank } from './blank.ts';
import { startFormatBar } from './format-bar.ts';
import { folding } from './fold.ts';
import { startWindow } from './load.ts';
import { startPath } from './path.ts';
import { linkOpener } from './marks.ts';
import { forgetTargets, refs, startRefs } from './refs.ts';
import { startSearch } from './search.ts';
import { startRail } from './rail.ts';
import { startPanel } from './panel.ts';
import { startDay } from './timeline.ts';
import { startTitles } from './titles.ts';
import { setType, WITHDRAWN } from './kinds.ts';
import { follow, Follow, startFollow } from './follow.ts';
import { habits, Habits, showForm, startHabits } from './habits.ts';
import { startBar } from './habit-bar.ts';
import { LANG, W } from './lang.ts';

declare global {
  interface Window {
    wastebook: {
      before(id: string | null): Promise<PageChunk>;
      after(id: string | null): Promise<PageBelow>;
      save(batch: SaveBatch, seq: number): Promise<SaveResult>;
      saveNow(batch: SaveBatch): SaveResult;
      settle(seq: number): SaveResult;
      fold(req: FoldRequest): FoldResult;
      // Step 17: links and references.
      openLink(url: string): Promise<boolean>;
      targets(ids: string[]): Promise<RefTarget[]>;
      search(query: string, limit?: number): Promise<Found[]>;
      referrers(id: string): Promise<Found[]>;
      counts(ids: string[]): Promise<[string, number][]>;
      days(): Promise<DayStart[]>;
      around(id: string): Around;
      // Step 18c: settings and images.
      settings(): Promise<Settings>;
      setSettings(patch: SettingsPatch): Promise<Settings>;
      putImage(bytes: Uint8Array): Promise<PutImage>;
      // ADR 0008: what was deleted, and the export.
      deleted(): Promise<Deleted>;
      restore(id: string): Promise<boolean>;
      erase(id: string | null): Promise<void>;
      exportNotes(): Promise<{ error?: string }>;
      onSettings(fn: (s: Settings) => void): void;
      onCommand(fn: (c: Command) => void): void;
      onInsertImage(fn: (image: ImageType) => void): void;
      // Step 18d: the skill for agents.
      skill(agent: AgentId): Promise<SkillStatus>;
      installSkill(agent: AgentId): Promise<SkillStatus>;
      // Step 22: the panel, read only.
      panel(): Promise<Panel>;
      onPanel(fn: (p: Panel) => void): void;
      // Step 23: answer an item (synchronous).
      answer(req: AnswerRequest): AnswerResult;
      titles(ids: string[]): Promise<[string, string][]>;
      withdraw(req: WithdrawRequest): WithdrawResult;
      // Steps 24 and 25: 写一句 and a block's buttons (synchronous); both ends of an item.
      act(req: ActRequest): ActResult;
      items(ids: string[]): Promise<[string, ItemTag[]][]>;
      stories(ids: string[]): Promise<Story[]>;
      followUps(id: string): Promise<FollowUp[]>;
      item(id: string): Promise<ItemCard | null>;
      // Step 40: habits on the page.
      habits(ids: string[]): Promise<HabitInfo[]>;
      // Step 40b: a habit's settings from the panel's form (synchronous).
      setHabit(req: HabitRequest): HabitResult;
      // Step 41: the bar at the window's bottom.
      habitBar(id: string): Promise<HabitBar | null>;
      doneHabit(req: HabitDoneRequest): HabitDoneResult;
      // Step 42: reminders.
      onNudge(fn: (n: Nudge) => void): void;
      answerNudge(req: NudgeAnswerRequest): Promise<{ ok: boolean }>;
      // Steps 47 and 48: a day's plan.
      day(day?: string): Promise<DayPlan>;
      onPlan(fn: () => void): void;
      sayOnDay(req: PlanSayRequest): PlanActResult;
    };
  }
}

document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN'; // page.css's own words follow it
const page = document.getElementById('page')!;
page.setAttribute('aria-label', W.page);
document.querySelector('.path')!.setAttribute('aria-label', W.above);
document.querySelector('.format-bar')!.setAttribute('aria-label', W.format);
const notice = document.querySelector<HTMLElement>('.notice')!;
// A line in the notice, gone after six seconds unless something else replaced it.
const warn = (msg: string) => { notice.textContent = msg; setTimeout(() => { if (notice.textContent === msg) notice.textContent = ''; }, 6000); };
// Step 23: an answer not written, and why (core's RespondError). The panel
// offers only answers an item can take, so these come from a change made
// meanwhile elsewhere (a review handed in, the block deleted).
const NOT_ANSWERED: Record<Extract<AnswerResult, { ok: false }>['reason'], string> = W.notAnswered;
// An answer not taken back: it is no longer the item's newest (a newer one, or a review, meanwhile).
const NOT_WITHDRAWN = W.notWithdrawn;
// Step 40b: a habit's settings from the panel not written (it was deleted or made text meanwhile).
const NOT_SET = W.habitNotSet;
// Step 41: 做了 not written: the habit was deleted or made text meanwhile.
const NOT_DONE = W.habitGone;
// Step 48: a word or a tick on the timeline not written: the plan changed meanwhile (a new version without that slot or habit), the day went by.
const NOT_ON_PLAN: Record<Extract<PlanActResult, { ok: false }>['reason'], string> = W.notOnPlan;

async function start(): Promise<void> {
  try {
    const api = window.wastebook;
    refs.api = api; // before the editor: its references ask for their blocks' words as they are drawn
    linkOpener.run = (href) => { void api.openLink(href); };
    // The settings first (step 18c): the theme, and the zone the day headers and times are in.
    const settings = await api.settings();
    applySettings(settings);
    // Step 22: the panel, before the page, so the page starts below it from the first frame.
    // Step 23: an answer is written once the page is up (`answering`, below).
    let answering: ((req: AnswerRequest) => void) | null = null;
    let withdrawing: ((req: WithdrawRequest) => void) | null = null;
    let acting: ((req: ActRequest) => void) | null = null;
    let settingHabit: ((id: string, t: HabitType | null) => boolean) | null = null;
    let openBar: ((id: string) => void) | null = null;
    let editorView: EditorView | null = null;
    // Step 47: the day's timeline, the panel's other view, read before the panel places itself.
    let sayingOnDay: ((req: PlanSayRequest) => PlanActResult | null) | null = null;
    let planBar: ((habit: string, plan: { day: string; slot: string; amount?: number }) => void) | null = null;
    const timeline = startDay(api, {
      say: (req) => sayingOnDay?.(req) ?? null,
      habitBar: (habit, plan) => planBar?.(habit, plan),
      reveal: (item) => { panel.reveal(item); },
      jump: (id) => { refs.jump?.(id); },
      editorHasFocus: () => editorView?.hasFocus() ?? false,
      refocus: () => editorView?.focus(),
    });
    await timeline.refresh();
    const panel = startPanel(api, await api.panel(), settings, (id) => refs.jump?.(id) ?? false, {
      answer: (req) => answering?.(req),
      withdraw: (req) => withdrawing?.(req),
      comment: (req) => acting?.({ act: 'comment', ...req }),
      editorHasFocus: () => editorView?.hasFocus() ?? false,
      refocus: () => editorView?.focus(),
      // Where the caret's line ends on screen, while the editor has the focus: the panel never pushes it out of sight.
      // Step 40b: a habit's form, from its row on the panel: its settings as the panel has them, changed through main.
      habitForm: (h: PanelHabit, under: DOMRect, x: number, y: number) => showForm({
        name: h.name,
        now: () => panel.current().habits.find((x) => x.id === h.id)?.type ?? null,
        set: (t) => settingHabit?.(h.id, t) ?? false,
        under,
      }, x, y),
      habitBar: (id: string) => openBar?.(id), // step 41
      caretBottom: () => {
        const v = editorView;
        if (!v?.hasFocus()) return null;
        try {
          // The caret's line, its whole box (a glyph's bottom is a few px above it).
          const { node } = v.domAtPos(v.state.selection.head);
          const line = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest('.line');
          return line ? line.getBoundingClientRect().bottom : v.coordsAtPos(v.state.selection.head).bottom;
        } catch { return null; }
      },
    }, timeline);
    const chunk = await api.before(null);
    const editor = createEditor(page, rowsToDoc(chunk.rows, chunk.context), [Unsaved, Follow, Habits]);
    editorView = editor.view;
    const autosave = startAutosave(editor, chunk, window.wastebook, notice);
    const path = document.querySelector<HTMLElement>('.path')!;
    startPath(editor, path, notice);
    const topbar = document.querySelector<HTMLElement>('.topbar')!;
    startFormatBar(editor, document.querySelector<HTMLElement>('.format-bar')!, () => Math.max(0, topbar.getBoundingClientRect().bottom, notice.getBoundingClientRect().bottom, path.getBoundingClientRect().bottom));
    editor.commands.focus('end');
    // Tiptap focuses on the next animation frame. Wait for that frame (this
    // callback runs after Tiptap's) so "ready" means the caret is really there.
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    window.scrollTo(0, document.documentElement.scrollHeight); // open where you left off: the bottom
    const win = startWindow(editor, window.wastebook, autosave, chunk.atTop, notice);
    startBlank(editor, page); // a click on the blank under the last line: a new block
    folding.run = win.fold; // the fold toggles and keys (fold.ts)
    refs.jump = (id) => { forgetTargets(); return win.jump(id); }; // a click on a reference, or on a block that refers to one (refs.ts)
    refs.back = win.back; // ⌘[
    const search = startSearch(editor, api, (id) => refs.jump!(id)); // ⌘K
    // Step 18c: the top bar and the settings (⌘, from the menu), images in and out.
    const rail = startRail(editor, api, (id) => refs.jump!(id)); // the day rail on the right
    // What the page holds is in the database, or it says why not.
    const saved = (or: string): boolean => { autosave.flushNow(); if (autosave.clean()) return true; warn(or); return false; };
    const chrome = startChrome(api, settings, { onZone: () => { redrawTimes(editor); rail.refresh(); panel.redraw(); }, openSearch: () => search.open(), refocus: () => editor.commands.focus(), lead: [timeline.button, panel.button], saved, warn, show: (id) => { refs.jump!(id); } });
    api.onSettings((s) => { chrome.update(s); panel.update(s); });
    api.onCommand((c) => { 
      if (c === 'settings') chrome.open();
      else if (saved(W.unsavedNoExport)) void api.exportNotes().then((r) => { if (r.error) warn(r.error); });
    });
    images.put = (bytes) => api.putImage(bytes);
    images.warn = warn;
    api.onInsertImage((image) => { insertImage(editor.view, image); });
    // Step 23: an answer pressed on the panel. What the page holds is saved
    // first (an item block goes under the bottom of the page as the database
    // has it), then main writes the answer; its rows go on the page if the
    // page holds its bottom, and the panel is shown as it is now. Not while
    // an input method is composing: once it is done.
    const writing = <R>(send: (req: R) => AnswerResult) => {
      const go = (req: R): void => {
        if (editor.view.composing) { editor.view.dom.addEventListener('compositionend', () => setTimeout(() => go(req)), { once: true }); return; }
        autosave.flushNow();
        const r = send(req);
        if (!r.ok) { warn(NOT_ANSWERED[r.reason]); void api.panel().then((p) => panel.show(p)); return; } // what changed meanwhile, shown
        panel.show(r.panel);
        win.takeIn(r.parent, r.rows);
        ends.check();
      };
      return go;
    };
    answering = writing((req: AnswerRequest) => api.answer(req));
    // Steps 24 and 25: 写一句, and a block's 算进… / 不属于这件 / 另起事项: written as an answer is.
    acting = writing((req: ActRequest) => api.act(req));
    // Step 48: 写一句 on the timeline, and a habit ticked there: written as an
    // answer is (what the page holds saved first, then main; the rows taken
    // in; the panel shown). Not while an input method composes.
    const onDay = <R>(send: (req: R) => PlanActResult) => (req: R): PlanActResult | null => {
      if (editor.view.composing) { editor.view.dom.addEventListener('compositionend', () => setTimeout(() => { const r = onDay(send)(req); if (r?.ok) timeline.show(r.day); }), { once: true }); return null; }
      autosave.flushNow();
      const r = send(req);
      if (!r.ok) { warn(NOT_ON_PLAN[r.reason]); void timeline.refresh(); return r; }
      panel.show(r.panel);
      win.takeIn(r.parent, r.rows);
      habitMarks.check();
      return r;
    };
    sayingOnDay = onDay((req: PlanSayRequest) => api.sayOnDay(req));
    follow.api = api;
    follow.act = (req) => acting?.(req);
    follow.jump = (id) => refs.jump?.(id) ?? false;
    follow.panel = () => panel.current();
    follow.flush = () => autosave.flushNow();
    follow.reveal = (item) => panel.reveal(item);
    // Step 25b: 还没完 on an item's card (the panel no longer has it): written as on the panel, then the panel opens at it.
    follow.reopen = (item) => { answering?.({ item, answer: 'not_done' }); panel.reveal(item); };
    const ends = startFollow(editor, SAVED);
    habits.api = api; // step 40
    const habitMarks = startHabits(editor, SAVED);
    // Step 41: the bar at the window's bottom, from a habit's row on the
    // panel or what follows its words on the page. 做了 is written as an
    // answer is: what the page holds saved first, then main writes the log;
    // it goes on the page if the page holds its bottom; the panel and the
    // page's counts are shown as they are now.
    const habitBar = startBar({
      read: (id) => api.habitBar(id),
      done: (req) => {
        autosave.flushNow();
        const r = api.doneHabit(req);
        if (!r.ok) {
          if (r.reason === 'changed') { warn(NOT_DONE); void api.panel().then((p) => panel.show(p)); }
          return r.reason;
        }
        panel.show(r.panel);
        win.takeIn(r.parent, r.rows);
        habitMarks.check();
        if (req.plan) void timeline.refresh(); // done from a slot: ticked there now
        return 'ok';
      },
      editorHasFocus: () => editor.view.hasFocus(),
      refocus: () => editor.view.focus(),
      caretBottom: () => {
        const v = editor.view;
        if (!v.hasFocus()) return null;
        try {
          const { node } = v.domAtPos(v.state.selection.head);
          const line = (node.nodeType === 1 ? node as Element : node.parentElement)?.closest('.line');
          return line ? line.getBoundingClientRect().bottom : v.coordsAtPos(v.state.selection.head).bottom;
        } catch { return null; }
      },
      moved: () => panel.refit(),
      answer: (nudge, what) => { void api.answerNudge({ nudge, what }); }, // step 42: nothing on the page changes
    });
    openBar = (id) => habitBar.open(id);
    planBar = (habit, plan) => habitBar.open(habit, undefined, plan);
    api.onNudge((n) => habitBar.open(n.habit, n.nudge)); // step 42: a reminder
    habits.bar = openBar;
    // Step 23 (decided at its review): an answer taken back. Saved first, as
    // for an answer; main marks it withdrawn; on the page it is struck
    // through where it is (if loaded), outside undo, and autosave knows it as saved.
    withdrawing = (req) => {
      if (editor.view.composing) { editor.view.dom.addEventListener('compositionend', () => setTimeout(() => withdrawing!(req)), { once: true }); return; }
      autosave.flushNow();
      const r = api.withdraw(req);
      if (!r.ok) { warn(NOT_WITHDRAWN); void api.panel().then((p) => panel.show(p)); return; }
      panel.show(r.panel);
      mirror(r.row, WITHDRAWN);
    };
    // A block's type that main changed (taken back; step 40b: a habit's
    // settings from the panel), where the page holds it: changed there
    // too, outside undo, and autosave knows its rev.
    const mirror = (row: PageRow, meta?: string) => {
      autosave.changed(row.id, row.type ?? null, row.rev);
      const { state } = editor.view;
      let at = -1;
      state.doc.descendants((n, pos) => {
        if (at >= 0 || n.type.name === 'line') return false;
        if (n.type.name === 'block' && n.attrs.blockId === row.id) { at = pos; return false; }
        return true;
      });
      if (at < 0) return;
      const tr = setType(state.tr, at, row.type ?? null).setMeta(SAVED, true).setMeta('addToHistory', false);
      editor.view.dispatch(meta ? tr.setMeta(meta, true) : tr);
    };
    // Step 40b: a habit's settings from the panel's form. What the page holds
    // is saved first, then main writes them, as an answer is: the habit may
    // not be on the page. Each change is one write, outside undo (the form
    // changes it back).
    settingHabit = (id, t) => {
      autosave.flushNow();
      const r = api.setHabit({ id, type: t });
      if (!r.ok) { warn(NOT_SET); void api.panel().then((p) => panel.show(p)); return false; }
      panel.show(r.panel);
      mirror(r.row);
      return true;
    };
    // Step 23: item blocks' words follow their items' titles: now, after loads, and when the panel changes.
    const titles = startTitles(editor, api);
    api.onPanel(() => { titles.check(); ends.check(); });
    startRefs(editor, SAVED); // how many blocks refer to each block on the page; references' copies kept up to date
    await win.ready; // more, if that is not a screenful
  } catch (e) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = W.readFailed((e as Error).message); // as text, never HTML
    page.append(p);
  }
  document.body.dataset.ready = '1';
}

// While ⌘ (Ctrl off macOS) is held, links look clickable: ⌘-click opens one (marks.ts).
const modHeld = (e: KeyboardEvent | MouseEvent) => { if (e.metaKey || e.ctrlKey) document.body.dataset.mod = '1'; else delete document.body.dataset.mod; };
for (const type of ['keydown', 'keyup', 'mousemove'] as const) window.addEventListener(type, modHeld);
window.addEventListener('blur', () => { delete document.body.dataset.mod; });

void start();
