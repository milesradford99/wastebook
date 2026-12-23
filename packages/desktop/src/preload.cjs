// The page's only door to the main process. Sandboxed preloads cannot load
// .ts or ES modules, so this one file is plain CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wastebook', {
  /** The rows just above block `id` (null: the bottom of the page): { context, rows, atTop }, rows as { id, depth, text, createdAt, rev }. */
  before: (id) => ipcRenderer.invoke('page:before', id),
  /** The rows just below block `id`: { parent, rows, atBottom }. */
  after: (id) => ipcRenderer.invoke('page:after', id),
  /** Write the page's changes: { ops: [...] } in, what was done out, when done. `seq` names this save for `settle`. */
  save: (batch, seq) => ipcRenderer.invoke('page:save', batch, seq),
  /** The same, waiting for the answer: on close, and before folding, jumping or answering. */
  saveNow: (batch) => ipcRenderer.sendSync('page:saveNow', batch),
  /** The answer to save `seq`, sent and not answered yet (main has written it: it reads messages in order). Waits for the answer. */
  settle: (seq) => ipcRenderer.sendSync('page:settle', seq),
  /** Fold or unfold a block: { id, collapsed, fit } in; { ok, below } or { ok: false, reason } out. Waits for the answer. */
  fold: (req) => ipcRenderer.sendSync('page:fold', req),
  // Step 17: links and references.
  /** Open a link outside the app (http, https, mailto only; checked again there): true if it was opened. */
  openLink: (url) => ipcRenderer.invoke('link:open', url),
  /** The blocks these references point at, as they are now: [{ id, text, own, gone? }]. */
  targets: (ids) => ipcRenderer.invoke('page:targets', ids),
  /** Blocks for the (( box and the search box (at most `limit`, default 8): [{ id, text, createdAt, path? }], own words first, then newest first. */
  search: (query, limit) => ipcRenderer.invoke('page:search', query, limit),
  /** The blocks that refer to block `id`: [{ id, text, createdAt, path? }], newest first. */
  referrers: (id) => ipcRenderer.invoke('page:referrers', id),
  /** How many blocks refer to each of these: [[id, n], ...]; blocks nothing refers to are left out. */
  counts: (ids) => ipcRenderer.invoke('page:counts', ids),
  /** The page around block `id`, to jump there: { ok, context, rows, atTop, atBottom }. Waits for the answer. */
  around: (id) => ipcRenderer.sendSync('page:around', id),
  // Step 18c: settings and images.
  /** The settings: { language, appearance, theme, pinned, timeZone, systemZone }. */
  settings: () => ipcRenderer.invoke('settings:get'),
  /** Change some settings ({ appearance?, theme?, pinned?, timeZone? }, each checked there): the settings as they are now. */
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  /** Keep an image (its bytes, as a Uint8Array): { ok, image: { kind: 'image', file, w, h } } or { ok: false, error }. */
  putImage: (bytes) => ipcRenderer.invoke('image:put', bytes),
  /** The first block of each day on the page, top to bottom: [{ day: 'YYYY-MM-DD', id }] (the day rail). */
  days: () => ipcRenderer.invoke('page:days'),
  // ADR 0008: what was deleted, and the export.
  /** The deleted blocks: { total, rows: [{ id, text, image, under, at }] } (rows.ts, Deleted). */
  deleted: () => ipcRenderer.invoke('deleted:list'),
  /** Put one back on the page: true if it is. */
  restore: (id) => ipcRenderer.invoke('deleted:restore', id),
  /** Erase one for good, or every deleted one (null). Asked first, in a box of the system's; then the page is loaded again. */
  erase: (id) => ipcRenderer.invoke('deleted:erase', id),
  /** Export to a folder chosen in a box of the system's: { error } if it could not, or something is missing; {} otherwise. */
  exportNotes: () => ipcRenderer.invoke('notes:export'),
  // Step 18d: the skill for agents ('claude', 'codex', 'antigravity', 'workbuddy': rows.ts, AGENTS).
  /** Where that agent's link (~/.claude/skills/wastebook) points: { link, state: 'none' | 'this' | 'other' | 'taken', to?, db?, app?, version? }. */
  skill: (agent) => ipcRenderer.invoke('skill:get', agent),
  /** Point it at this app and this database (replacing a link that was there; never a folder of its own): the same, as it is now, or with `error`. */
  installSkill: (agent) => ipcRenderer.invoke('skill:install', agent),
  // Step 22: the panel, read only.
  /** The panel: { version, open, later, closed, todos } (rows.ts, Panel). */
  panel: () => ipcRenderer.invoke('panel:get'),
  /** Call `fn` with the panel whenever it changes (a review handed in, an answer, a to-do ticked, a new day). */
  onPanel: (fn) => { ipcRenderer.on('panel:changed', (_e, p) => fn(p)); },
  // Step 23: answer an item; synchronous (see app.ts).
  /** Write an answer ({ item, answer, day? }); the rows it put at the bottom of the page, and the panel now (rows.ts, AnswerResult). */
  answer: (req) => ipcRenderer.sendSync('panel:answer', req),
  /** These items' titles now ([[item, title]]): what their item blocks' words copy. */
  titles: (ids) => ipcRenderer.invoke('panel:titles', ids),
  /** Take an answer back ({ item, response }): the response as it is now, and the panel now (rows.ts, WithdrawResult). Waits for the answer. */
  withdraw: (req) => ipcRenderer.sendSync('panel:withdraw', req),
  // Steps 24 and 25.
  /** Write 写一句 ({ act: 'comment', item, words }) or a block's 算进… / 不属于这件 / 另起事项 ({ act: 'add' | 'not_part', item, block }, { act: 'new', block }): as an answer's result. Waits for the answer. */
  act: (req) => ipcRenderer.sendSync('panel:act', req),
  /** The items on the panel each of these blocks is on: [[block, [{ item, title, follow }]]]; blocks on none left out. */
  items: (ids) => ipcRenderer.invoke('page:items', ids),
  /** Each of these items' blocks, its start first: [{ item, blocks }]. */
  stories: (ids) => ipcRenderer.invoke('page:stories', ids),
  /** An item's item blocks, newest first, with what was said under each: [{ id, createdAt, said }]. */
  followUps: (id) => ipcRenderer.invoke('page:followUps', id),
  /** Step 25b: one item, as the card on its item block shows it, wherever it is (rows.ts, ItemCard); null if there is none. */
  item: (id) => ipcRenderer.invoke('page:item', id),
  // Step 40: habits on the page.
  /** Each of these blocks (habits, and the habits records name): [{ id, name, done }], done being today's count. */
  habits: (ids) => ipcRenderer.invoke('page:habits', ids),
  /** Step 40b: a habit's settings from the panel's form ({ id, type }: type null makes it text): { ok, row, panel }. Synchronous. */
  setHabit: (req) => ipcRenderer.sendSync('panel:habit', req),
  // Steps 47 and 48: a day's plan.
  /** A day as the timeline shows it (YYYY-MM-DD, or nothing for today): rows.ts, DayPlan. */
  day: (day) => ipcRenderer.invoke('plan:day', day ?? null),
  /** Call `fn` (with nothing) when what the timeline shows may have changed: ask again. */
  onPlan: (fn) => { ipcRenderer.on('plan:changed', () => fn()); },
  /** 写一句 on a slot or the whole day ({ day, slot, words }): rows.ts, PlanActResult. Synchronous. */
  sayOnDay: (req) => ipcRenderer.sendSync('plan:say', req),
  // Step 41: the bar at the window's bottom.
  /** One habit as the bar shows it: { id, name, type, done, today, days } (rows.ts, HabitBar), or null when it is no longer a habit. */
  habitBar: (id) => ipcRenderer.invoke('page:habitBar', id),
  /** 做了 ({ habit, nudge?, amount?, words?, plan? }; nudge: a reminder's, step 42; plan: opened from a slot, { day, slot }, step 47): the log it put at the bottom of the page, and the panel now (rows.ts, HabitDoneResult). Synchronous. */
  doneHabit: (req) => ipcRenderer.sendSync('habit:done', req),
  // Step 42: reminders.
  /** Call `fn` with { nudge, habit } when a reminder comes up, and now with the one up, if any (a page loaded again while one is up). Only the value crosses. */
  onNudge: (fn) => {
    ipcRenderer.on('habit:nudge', (_e, n) => fn(n));
    void ipcRenderer.invoke('habit:pending').then((n) => { if (n) fn(n); });
  },
  /** 15 分钟后 or 这次不做 on a reminder's bar ({ nudge, what: 'later' | 'skipped' }): { ok }. 做了 is doneHabit with its nudge. */
  answerNudge: (req) => ipcRenderer.invoke('habit:answer', req),
  /** Call `fn` with the settings whenever they change (from the menu, say). Only the value crosses, never the event. */
  onSettings: (fn) => { ipcRenderer.on('settings:changed', (_e, s) => fn(s)); },
  /** Call `fn` when the menu asks the page to do something: 'settings' (open them), 'export'. And now with the one left for this page, if any (main loaded it again from the settings). */
  onCommand: (fn) => {
    ipcRenderer.on('ui:command', (_e, c) => fn(c));
    void ipcRenderer.invoke('ui:pending').then((c) => { if (c) fn(c); });
  },
  /** Call `fn` with each image chosen with the menu's Insert Image…, already kept. */
  onInsertImage: (fn) => { ipcRenderer.on('image:insert', (_e, image) => fn(image)); },
});
