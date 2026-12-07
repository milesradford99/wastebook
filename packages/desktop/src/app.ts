// The desktop shell: the main process owns the database; the window only asks
// for data, and sends its changes, through what preload.cjs exposes (ADR 0003).
import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '@wastebook/core';
import { CHUNK_ROWS, foldRequest, openLink, pageAfter, pageAround, pageBefore, parseAnchor, parseFold, parseId, parseIds, refCounts, referrersOf, refTargets, searchBlocks } from './page.ts';
import { applySave, parseBatch } from './save.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export type OpenOptions = {
  show?: boolean;
  /** Vite's dev server (`npm run dev`, checked by `parseDevUrl`): load the page from it, not from build/. */
  devUrl?: string | null;
  /** How a link the page asks to open is opened: the system's browser (or mail app) by default; the window tests record it instead. */
  openExternal?: (url: string) => void | Promise<void>;
  /** Where to copy the database before upgrading it (step 18b; `StoreOptions.backups`). */
  backups?: string;
};


// Electron's default menu, except that "Paste and Match Style" is ⌘⇧V (as
// in Notion and Logseq) instead of ⌥⇧⌘V: it pastes several lines as one
// block (renderer/editor.ts). Clipboard shortcuts in Electron are carried
// out by these menu items, after the page has seen the key.
const menu = (): Menu => Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
  { role: 'fileMenu' },
  {
    label: 'Edit',
    submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      { role: 'pasteAndMatchStyle', accelerator: 'CommandOrControl+Shift+V' },
      { role: 'delete' }, { role: 'selectAll' },
    ],
  },
  { role: 'viewMenu' },
  { role: 'windowMenu' },
]);

/** Open the database and one window onto it. Call after `app.whenReady()`. */
export async function openWindow(dbPath: string, opts: OpenOptions = {}): Promise<BrowserWindow> {
  mkdirSync(dirname(dbPath), { recursive: true });
  const store = new Store(dbPath, opts.backups === undefined ? {} : { backups: opts.backups });
  Menu.setApplicationMenu(menu());
  app.on('will-quit', () => store.close());
  ipcMain.handle('page:before', (_e, id: unknown) => pageBefore(store, parseAnchor(id), CHUNK_ROWS));
  ipcMain.handle('page:after', (_e, id: unknown) => pageAfter(store, parseAnchor(id), CHUNK_ROWS));
  // Synchronous on purpose: the page waits the millisecond or so a save takes,
  // so it never edits while a save is in flight, and a save started as the
  // window closes is finished before it goes. It must always answer, or the
  // page would wait forever.
  ipcMain.on('page:save', (e, batch: unknown) => {
    try {
      e.returnValue = applySave(store, parseBatch(batch));
    } catch (err) {
      e.returnValue = { ok: false, error: (err as Error).message };
    }
  });

  // Step 17: links and references. Reading only, except `page:around`.
  ipcMain.handle('link:open', (_e, url: unknown) => openLink(url, opts.openExternal ?? ((u) => shell.openExternal(u))));
  ipcMain.handle('page:targets', (_e, ids: unknown) => refTargets(store, parseIds(ids)));
  ipcMain.handle('page:search', (_e, q: unknown, limit: unknown) => searchBlocks(store, q, limit ?? undefined));
  ipcMain.handle('page:referrers', (_e, id: unknown) => referrersOf(store, parseId(id)));
  ipcMain.handle('page:counts', (_e, ids: unknown) => refCounts(store, parseIds(ids)));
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

  const win = new BrowserWindow({
    width: 760,
    height: 900,
    show: opts.show ?? true,
    title: 'Wastebook',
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
  win.webContents.on('will-navigate', (e) => { if (!(opts.devUrl && e.url === opts.devUrl)) e.preventDefault(); });
  if (opts.devUrl) await win.loadURL(opts.devUrl); // reloads itself when the page's code changes
  else await win.loadFile(here('../build/index.html')); // built by Vite (`npm run build:renderer`)
  return win;
}
