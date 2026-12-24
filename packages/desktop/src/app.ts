// The desktop shell: the main process owns the database; the window only asks
// for data, and sends its changes, through what preload.cjs exposes (ADR 0003).
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, protocol, shell, type MenuItemConstructorOptions } from 'electron';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dayKey, EXPORT_WORDS, Store, systemZone, writeExport } from '@wastebook/core';
import { backupsIn, eraseDeleted, readDeleted, restoreDeleted } from './deleted.ts';
import { lang, speak, w } from './lang.ts';
import { langOf } from './words.ts';
import { imageFile, ImageError, parseBytes, putImage } from './images.ts';
import { APPEARANCES, THEMES, type AgentId, type Command, type ImageType, type PutImage, type SaveResult, type Settings } from './rows.ts';
import { loadLocal, parsePatch, saveLocal, settleLanguage, type LocalSettings } from './settings.ts';
import { appOf, installSkill, parseAgent, skillFolders, skillStatus, type SkillSource } from './skill.ts';
import { CHUNK_ROWS, dayStarts, foldRequest, openLink, pageAfter, pageAround, pageBefore, parseAnchor, parseFold, parseId, parseIds, refCounts, referrersOf, refTargets, searchBlocks } from './page.ts';
import { applySave, parseBatch } from './save.ts';
import { answerBar, doneHabit, habitBar, habitInfo, setHabit } from './habits.ts';
import { NUDGE_TIMES, screenAway, startNudges, type NudgeTimes } from './nudges.ts';
import type { Nudge } from './rows.ts';
import { readDay, parseDay, sayOnDay, watchPlan } from './plan.ts';
import { answerItem, withdrawItem, itemTitles, watchPanel, actOn, itemsOf, stories, followUps, itemCard } from './panel.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export type OpenOptions = {
  show?: boolean;
  /** Vite's dev server (`npm run dev`, checked by `parseDevUrl`): load the page from it, not from build/. */
  devUrl?: string | null;
  /** How a link the page asks to open is opened: the system's browser (or mail app) by default; the window tests record it instead. */
  openExternal?: (url: string) => void | Promise<void>;
  /** Where to copy the database before upgrading it (step 18b; `StoreOptions.backups`). */
  backups?: string;
  /** This computer's settings (step 18c). Default: settings.json next to the database. */
  settings?: string;
  /** Where images are kept (step 18c). Default: files/ next to the database. */
  files?: string;
  /** Where each agent looks for skills (step 18d). Default: `skillFolders()`, the real ones; the window tests give temp folders. */
  skills?: Record<AgentId, string>;
  /** Where agents and boxes: ask before erasing `n` blocks (the system's box by default; the window tests answer it themselves). */
  confirmErase?: (n: number) => Promise<boolean>;
  /** The folder to export into (the system's box by default); null: none chosen. */
  exportTo?: () => Promise<string | null>;
  /** How often, in ms, to look whether the panel changed (step 22). Default 2000; the window tests give less. */
  panelEvery?: number;
  /** Answer each routine save this many ms after writing it (the window tests: a save still out when the window closes or folds). Default 0. */
  lateSaves?: number;
  /**
   * Step 42: reminders. Default: on, NUDGE_TIMES, the screen asked whether it
   * is locked or asleep, the window brought up. False: none (the window tests,
   * but the ones about reminders). The tests give short times, a screen that
   * is always there, and record the raising instead of doing it.
   */
  nudges?: false | (Partial<NudgeTimes> & { away?: () => boolean; raise?: () => void });
};

// The window asks for images by name at wb-file://img/<name> (step 18c): the
// page has no way to read the disk, and this answers only for names of image
// files (images.ts), from the files folder. Registered before the app is
// ready, as Electron requires; this module is imported before that.
protocol.registerSchemesAsPrivileged([{ scheme: 'wb-file', privileges: { standard: true, secure: true } }]);


/** What the menu does that is not a role: change a setting, insert an image, open the settings. */
type MenuActions = { set: (p: Partial<LocalSettings>) => void; insertImage: () => void; command: (c: Command) => void };

// Electron's default menu, except that "Paste and Match Style" is ⌘⇧V (as
// in Notion and Logseq) instead of ⌥⇧⌘V: it pastes several lines as one
// block (renderer/editor.ts). Clipboard shortcuts in Electron are carried
// out by these menu items, after the page has seen the key.
// Step 18c: Settings… (⌘,), Insert Image… (⌘⇧I), and in View the
// appearance, the theme and keeping the window on top (⌘⇧P), each checked
// as it is now. Built again whenever a setting changes.
const menu = (s: LocalSettings, act: MenuActions): Menu => {
  const mac = process.platform === 'darwin';
  const settingsItem: MenuItemConstructorOptions = { label: w().menuSettings, accelerator: 'CommandOrControl+,', click: () => act.command('settings') };
  return Menu.buildFromTemplate([
    ...(mac ? [{
      label: app.name,
      submenu: [
        { role: 'about' }, { type: 'separator' }, settingsItem, { type: 'separator' },
        { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
      ] as MenuItemConstructorOptions[],
    }] : []),
    {
      label: w().menuFile,
      submenu: [
        { label: w().insertImage, accelerator: 'CommandOrControl+Shift+I', click: () => act.insertImage() },
        { label: w().exportNotes, click: () => act.command('export') },
        { type: 'separator' },
        ...(mac ? [] : [settingsItem, { type: 'separator' as const }]),
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: w().menuEdit,
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'pasteAndMatchStyle', accelerator: 'CommandOrControl+Shift+V' },
        { role: 'delete' }, { role: 'selectAll' },
      ],
    },
    {
      label: w().menuView,
      submenu: [
        { label: w().look, submenu: APPEARANCES.map((a) => ({ label: w().looks[a], type: 'radio' as const, checked: s.appearance === a, click: () => act.set({ appearance: a }) })) },
        { label: w().theme, submenu: THEMES.map((t) => ({ label: t.id === 'notes' ? w().notesTheme : t.name, type: 'radio' as const, checked: s.theme === t.id, click: () => act.set({ theme: t.id }) })) },
        { label: w().pin, type: 'checkbox', accelerator: 'CommandOrControl+Shift+P', checked: s.pinned, click: () => act.set({ pinned: !s.pinned }) },
        { label: w().panel, type: 'checkbox', checked: s.panel, click: () => act.set({ panel: !s.panel }) }, // step 22
        { type: 'separator' },
        { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]);
};

/** Open the database and one window onto it. Call after `app.whenReady()`. */
export async function openWindow(dbPath: string, opts: OpenOptions = {}): Promise<BrowserWindow> {
  mkdirSync(dirname(dbPath), { recursive: true });
  const settingsPath = opts.settings ?? join(dirname(dbPath), 'settings.json');
  let local = settleLanguage(settingsPath, loadLocal(settingsPath), existsSync(dbPath));
  const listen = (): void => speak(local.language === 'system' ? langOf(app.getPreferredSystemLanguages()) : local.language);
  listen(); // before the database: a refusal is said in it
  const store = new Store(dbPath, opts.backups === undefined ? {} : { backups: opts.backups });
  app.on('will-quit', () => store.close());

  // Step 18c: settings. The zone days are counted in is the computer's the
  // first time a space is opened, and stays as set from then on: it does not
  // follow the computer to another zone.
  if (store.timeZone() === null) store.setTimeZone(systemZone());
  const filesDir = opts.files ?? join(dirname(dbPath), 'files');
  let win: BrowserWindow | null = null;
  const current = (): Settings => ({ ...local, timeZone: store.timeZone()!, systemZone: systemZone() });
  const apply = (): void => {
    nativeTheme.themeSource = local.appearance; // the page's prefers-color-scheme, scrollbars and menus follow
    win?.setAlwaysOnTop(local.pinned, 'floating');
    Menu.setApplicationMenu(menu(local, actions));
  };
  // The page, in the language now. Loaded again when that changes, and after
  // erasing (nothing it holds, its undo least of all, may bring the words
  // back); it saves first, as on a close. `then`: what the new page is told
  // once it listens (`ui:pending`).
  let pending: Command | null = null;
  let pageUrl = '';
  const load = async (then: Command | null = null): Promise<void> => {
    pending = then;
    if (opts.devUrl) await win?.loadURL(pageUrl = `${opts.devUrl}?lang=${lang()}`); // reloads itself when the page's code changes
    else await win?.loadFile(here('../build/index.html'), { query: { lang: lang() } }); // built by Vite (`npm run build:renderer`)
  };
  ipcMain.handle('ui:pending', () => { const c = pending; pending = null; return c; });
  const change = (v: unknown): Settings => {
    const { timeZone, ...rest } = parsePatch(v);
    if (timeZone !== undefined) store.setTimeZone(timeZone); // checked there: a zone the system does not know is refused
    if (Object.keys(rest).length > 0) { local = { ...local, ...rest }; saveLocal(settingsPath, local); }
    const spoken = lang();
    listen();
    apply();
    if (lang() !== spoken) void load('settings');
    const now = current();
    win?.webContents.send('settings:changed', now);
    return now;
  };
  const actions: MenuActions = {
    set: (p) => { change(p); },
    command: (c) => win?.webContents.send('ui:command', c),
    insertImage: () => {
      if (!win) return;
      void dialog.showOpenDialog(win, { title: w().insertImageTitle, properties: ['openFile', 'multiSelections'], filters: [{ name: w().image, extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif'] }] }).then(({ canceled, filePaths }) => {
        if (canceled) return;
        for (const p of filePaths) {
          try {
            win?.webContents.send('image:insert', putImage(filesDir, new Uint8Array(readFileSync(p))));
          } catch (e) {
            void dialog.showMessageBox(win!, { type: 'warning', message: w().cannotInsertImage, detail: `${p}\n${(e as Error).message}` });
          }
        }
      });
    },
  };
  apply();
  ipcMain.handle('settings:get', () => current());
  // Step 18d: the skill for agents. Its wb is this app's, run as Node by this
  // app's own executable, on this window's database (src/skill.ts).
  const folders = opts.skills ?? skillFolders();
  const skillFor = (agent: AgentId): SkillSource => ({
    skills: folders[agent],
    db: dbPath,
    runtime: process.execPath,
    wb: app.isPackaged ? here('../wb.mjs') : here('../../cli/src/main.ts'), // package.ts puts wb.mjs beside src/
    app: appOf(process.execPath),
    version: app.getVersion(),
  });
  ipcMain.handle('skill:get', (_e, agent: unknown) => skillStatus(skillFor(parseAgent(agent))));
  ipcMain.handle('skill:install', (_e, agent: unknown) => {
    const skill = skillFor(parseAgent(agent));
    try {
      return installSkill(skill);
    } catch (e) {
      return { ...skillStatus(skill), error: (e as Error).message };
    }
  });
  ipcMain.handle('settings:set', (_e, v: unknown) => change(v));
  // ADR 0008: what was deleted. The page saved what it had before asking.
  ipcMain.handle('deleted:list', () => readDeleted(store));
  ipcMain.handle('deleted:restore', (_e, id: unknown) => restoreDeleted(store, parseId(id)));
  ipcMain.handle('deleted:erase', async (_e, v: unknown) => {
    const id = v === null ? null : parseId(v);
    const n = id === null ? readDeleted(store).total : 1 + (readDeleted(store).rows.find((r) => r.id === id)?.under ?? 0);
    const copies = opts.backups === undefined ? 0 : backupsIn(opts.backups);
    const ask = opts.confirmErase ?? (async (count: number) => (await dialog.showMessageBox(win!, {
      type: 'warning', message: w().eraseAsk(count), detail: [w().eraseNote, ...(copies ? [w().eraseBackups(copies, opts.backups!)] : [])].join('\n'),
      buttons: [w().erase, w().cancel], defaultId: 1, cancelId: 1,
    })).response === 0);
    if (n === 0 || !(await ask(n))) return;
    eraseDeleted(store, id, filesDir);
    void load('settings');
  });
  // The export: a new folder, named by the day, in the one chosen.
  ipcMain.handle('notes:export', async (): Promise<{ error?: string }> => {
    const pick = opts.exportTo ?? (async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], buttonLabel: w().exportButton });
      return canceled ? null : filePaths[0] ?? null;
    });
    const into = await pick();
    if (into === null) return {};
    try {
      const name = w().exportFolder(dayKey(Date.now(), store.timeZone()!));
      let dir = join(into, name);
      for (let i = 2; existsSync(dir); i++) dir = join(into, `${name} ${i}`);
      const r = writeExport(store, dir, filesDir, EXPORT_WORDS[lang()]);
      if (!opts.exportTo) shell.showItemInFolder(dir);
      return r.missing.length ? { error: w().imagesMissing(r.missing.length) } : {};
    } catch (e) {
      return { error: w().notExported((e as Error).message) };
    }
  });
  // The page hands over an image's bytes (pasted or dropped); it is checked
  // and kept here, and the page gets its name and size back.
  ipcMain.handle('image:put', (_e, v: unknown): PutImage => {
    try {
      return { ok: true, image: putImage(filesDir, parseBytes(v)) };
    } catch (e) {
      return { ok: false, error: e instanceof ImageError ? e.message : w().cannotInsert((e as Error).message) };
    }
  });
  if (!protocol.isProtocolHandled('wb-file')) {
    protocol.handle('wb-file', async (req) => {
      const url = new URL(req.url);
      const found = url.host === 'img' ? imageFile(filesDir, decodeURIComponent(url.pathname.slice(1))) : null;
      if (!found) return new Response(null, { status: 404 });
      try {
        // A file never changes once written (it is named by its bytes): cache it for good.
        return new Response(await readFile(found.path), { headers: { 'content-type': found.type, 'cache-control': 'max-age=31536000, immutable' } });
      } catch {
        return new Response(null, { status: 404 });
      }
    });
  }
  ipcMain.handle('page:before', (_e, id: unknown) => pageBefore(store, parseAnchor(id), CHUNK_ROWS));
  ipcMain.handle('page:after', (_e, id: unknown) => pageAfter(store, parseAnchor(id), CHUNK_ROWS));
  // Saving. The routine save is answered when written (`page:save`); the
  // page keeps typing meanwhile and puts the answer in when it comes
  // (autosave.ts). Main reads the page's messages in the order they were
  // sent, so by the time a synchronous message arrives every save sent
  // before it is written: `page:settle` hands back the answer to the last
  // one, for a page that cannot wait for it (closing, or about to fold,
  // jump or answer), which then saves the rest with `page:saveNow`. The
  // synchronous ones must always answer, or the page would wait forever.
  const save = (batch: unknown): SaveResult => {
    try {
      return applySave(store, parseBatch(batch));
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  };
  let lastSave: { seq: number; result: SaveResult } | null = null;
  ipcMain.handle('page:save', async (_e, batch: unknown, seq: unknown) => {
    const result = save(batch); // written now, before any later message is read
    lastSave = Number.isSafeInteger(seq) ? { seq: seq as number, result } : null;
    if (opts.lateSaves) await new Promise((done) => setTimeout(done, opts.lateSaves));
    return result;
  });
  ipcMain.on('page:saveNow', (e, batch: unknown) => { e.returnValue = save(batch); });
  ipcMain.on('page:settle', (e, seq: unknown) => {
    e.returnValue = lastSave !== null && lastSave.seq === seq ? lastSave.result : { ok: false, error: `save ${String(seq)} not found` };
  });

  // Step 17: links and references. Reading only, except `page:around`.
  ipcMain.handle('link:open', (_e, url: unknown) => openLink(url, opts.openExternal ?? ((u) => shell.openExternal(u))));
  ipcMain.handle('page:targets', (_e, ids: unknown) => refTargets(store, parseIds(ids)));
  ipcMain.handle('page:search', (_e, q: unknown, limit: unknown) => searchBlocks(store, q, limit ?? undefined));
  ipcMain.handle('page:referrers', (_e, id: unknown) => referrersOf(store, parseId(id)));
  ipcMain.handle('page:counts', (_e, ids: unknown) => refCounts(store, parseIds(ids)));
  ipcMain.handle('page:days', () => dayStarts(store, store.timeZone() ?? systemZone())); // step 18c: the day rail
  // Synchronous, like fold: it may unfold the blocks the target sits in, and
  // the page replaces what it holds with the answer, so nothing may be typed
  // meanwhile.
  ipcMain.on('page:around', (e, id: unknown) => {
    try {
      e.returnValue = pageAround(store, parseId(id));
    } catch (err) {
      e.returnValue = { ok: false, error: (err as Error).message };
    }
  });

  // Synchronous for the same reason: folding takes rows off the page, and
  // nothing may be typed into them meanwhile.
  ipcMain.on('page:fold', (e, req: unknown) => {
    try {
      e.returnValue = foldRequest(store, parseFold(req));
    } catch (err) {
      e.returnValue = { ok: false, reason: 'gone', error: (err as Error).message };
    }
  });

  // Step 22: the panel, read only. The page asks for it once; after that it
  // is sent whenever it changes, whoever changed it (a review handed in by
  // wb from another process, an answer, a to-do ticked on the page).
  const panel = watchPanel(store, (p) => win?.webContents.send('panel:changed', p), opts.panelEvery);
  ipcMain.handle('panel:get', () => panel.read());
  // Step 23: what the item blocks on the page copy, their items' titles now.
  ipcMain.handle('panel:titles', (_e, ids: unknown) => itemTitles(store, parseIds(ids)));
  // Step 23: an answer pressed on the panel. Synchronous, like save: the page
  // saved what it had just before, and puts the rows this writes on itself
  // right after, so nothing may be typed between. The panel comes back with
  // them, read now: the item leaves it at once.
  ipcMain.on('panel:answer', (e, req: unknown) => {
    try {
      const r = answerItem(store, req);
      e.returnValue = r.ok ? { ...r, panel: panel.read() } : r;
    } catch (err) {
      e.returnValue = { ok: false, reason: 'gone', error: (err as Error).message };
    }
  });
  // Step 23 (decided at its review): take an answer back. Synchronous, as an answer is.
  ipcMain.on('panel:withdraw', (e, req: unknown) => {
    try {
      const r = withdrawItem(store, req);
      e.returnValue = r.ok ? { ...r, panel: panel.read() } : r;
    } catch (err) {
      e.returnValue = { ok: false, reason: 'changed', error: (err as Error).message };
    }
  });

  // Steps 24 and 25: 写一句, and a block's 算进… / 不属于这件 / 另起事项.
  // Synchronous, as an answer is, for the same reason.
  ipcMain.on('panel:act', (e, req: unknown) => {
    try {
      const r = actOn(store, req);
      e.returnValue = r.ok ? { ...r, panel: panel.read() } : r;
    } catch (err) {
      e.returnValue = { ok: false, reason: 'gone', error: (err as Error).message };
    }
  });
  // Steps 47 and 48: a day's plan. The timeline asks for a day when shown;
  // it is told (`plan:changed`, nothing more) when a new version came in, the
  // day turned or the notes changed, and asks again. 写一句 is synchronous,
  // as an answer is, for the same reason; a habit done from a slot goes
  // through the bar (habit:done, with the slot).
  const plans = watchPlan(store, () => win?.webContents.send('plan:changed'), opts.panelEvery);
  ipcMain.handle('plan:day', (_e, day: unknown) => readDay(store, parseDay(day)));
  const onDay = (write: typeof sayOnDay) => (e: Electron.IpcMainEvent, req: unknown) => {
    try {
      const r = write(store, req);
      const day = (req as { day?: unknown } | null)?.day;
      e.returnValue = r.ok ? { ...r, panel: panel.read(), day: readDay(store, typeof day === 'string' ? day : undefined) } : r;
    } catch (err) {
      e.returnValue = { ok: false, reason: 'request', error: (err as Error).message };
    }
  };
  ipcMain.on('plan:say', onDay(sayOnDay));
  // Step 24: both ends of an item, read when shown: the items blocks on the
  // page are on (their tags), what item blocks on the page open onto, and an
  // item's item blocks (what a tag lists).
  ipcMain.handle('page:items', (_e, ids: unknown) => itemsOf(store, parseIds(ids)));
  ipcMain.handle('page:stories', (_e, ids: unknown) => stories(store, parseIds(ids)));
  ipcMain.handle('page:followUps', (_e, id: unknown) => followUps(store, parseId(id)));
  // Step 25b: one item, for the card a press on its item block opens when the panel no longer has it.
  ipcMain.handle('page:item', (_e, id: unknown) => itemCard(store, parseId(id)));
  ipcMain.handle('page:habits', (_e, ids: unknown) => habitInfo(store, parseIds(ids))); // step 40
  // Step 40b: a habit's settings, from the panel's form. Synchronous, as an answer is.
  ipcMain.on('panel:habit', (e, req: unknown) => {
    try {
      const r = setHabit(store, req);
      e.returnValue = r.ok ? { ...r, panel: panel.read() } : r;
    } catch (err) {
      e.returnValue = { ok: false, reason: 'changed', error: (err as Error).message };
    }
  });
  // Step 41: the bar at the window's bottom. What it shows of one habit (reading only),
  // and 做了: a log at the bottom of the page, synchronous as an answer is (the page
  // saved what it had just before, and puts the row on itself right after).
  ipcMain.handle('page:habitBar', (_e, id: unknown) => habitBar(store, parseId(id)));
  ipcMain.on('habit:done', (e, req: unknown) => {
    try {
      const r = doneHabit(store, req);
      e.returnValue = r.ok ? { ...r, panel: panel.read() } : r;
      const n = (req as { nudge?: unknown } | null)?.nudge;
      if (r.ok && typeof n === 'string') nudges?.answered(n, 'done'); // step 42: a reminder's, answered
    } catch (err) {
      e.returnValue = { ok: false, reason: 'changed', error: (err as Error).message };
    }
  });
  // Step 42: the reminder up, if any, asked for by a page as it starts
  // listening: one loaded again while a reminder is up gets it again (a
  // message sent before it listens would be lost).
  ipcMain.handle('habit:pending', () => nudges?.pending() ?? null);
  // Step 42: 15 分钟后 and 这次不做 on a reminder's bar. Only the nudges table changes.
  ipcMain.handle('habit:answer', (_e, req: unknown) => {
    const r = answerBar(store, req);
    if (r.ok) nudges?.answered(r.nudge, r.what);
    return { ok: r.ok };
  });

  // Step 42: reminders. The window comes to the front without taking the
  // keyboard (showInactive: what is typed in another app stays there; tried
  // at the step's start, minimized and hidden (⌘H) too), and its bar comes
  // up. Locking the screen or putting the Mac to sleep stops the clock;
  // coming back starts it afresh.
  const raise = (): void => {
    if (!win) return;
    if (process.platform === 'darwin') app.show(); // undoes ⌘H, without making the app the active one
    win.showInactive();
    if (process.platform !== 'darwin') win.moveTop(); // there showInactive leaves a window that is covered where it is
  };
  const nudgeOpts = opts.nudges ?? {};
  const nudges = nudgeOpts === false ? null : startNudges(store, {
    every: nudgeOpts.every ?? NUDGE_TIMES.every,
    hours: nudgeOpts.hours ?? NUDGE_TIMES.hours,
    later: nudgeOpts.later ?? NUDGE_TIMES.later,
    random: Math.random,
    now: Date.now,
    away: nudgeOpts.away ?? (() => screenAway({ state: (t) => powerMonitor.getSystemIdleState(t), seconds: () => powerMonitor.getSystemIdleTime() })),
    show: (n: Nudge) => { (nudgeOpts.raise ?? raise)(); win?.webContents.send('habit:nudge', n); },
  });
  if (nudges) {
    const awake = () => nudges.awake();
    const asleep = () => nudges.asleep();
    powerMonitor.on('lock-screen', asleep);
    powerMonitor.on('suspend', asleep);
    powerMonitor.on('unlock-screen', awake);
    powerMonitor.on('resume', awake);
    app.on('will-quit', () => {
      nudges.stop();
      powerMonitor.off('lock-screen', asleep); powerMonitor.off('suspend', asleep);
      powerMonitor.off('unlock-screen', awake); powerMonitor.off('resume', awake);
    });
  }

  win = new BrowserWindow({
    width: 760,
    height: 900,
    minWidth: 360,
    minHeight: 240,
    show: opts.show ?? true,
    // Step 42: a reminder brings the window up without making it the active
    // one; this lets the first press on its bar press the button, not only
    // make the window active (macOS's default).
    acceptFirstMouse: true,
    title: 'Wastebook',
    // The .app holds its own icon on macOS; elsewhere the window carries it.
    ...(process.platform === 'darwin' ? {} : { icon: here('../icon/icon.png') }),
    // Step 18c: no title bar of the system's on macOS; the page draws its own
    // top bar, with the window's buttons in it (index.html, .topbar).
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 13 } } : {}),
    webPreferences: {
      preload: here('./preload.cjs'),
      contextIsolation: true, // the page and preload do not share globals
      sandbox: true, // the page runs with no Node at all
      nodeIntegration: false,
    },
  });
  // The page never leaves itself: no new windows, no navigating away. The one
  // exception, in development: the dev server reloading the page (a reload
  // is a navigation to the same URL).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => { if (!(opts.devUrl && e.url === pageUrl)) e.preventDefault(); });
  win.setAlwaysOnTop(local.pinned, 'floating');
  win.on('closed', () => { win = null; panel.stop(); plans.stop(); nudges?.stop(); });
  const opened = win;
  await load();
  return opened;
}
