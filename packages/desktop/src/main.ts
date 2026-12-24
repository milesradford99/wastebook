// npm run desktop: one window onto the same database the wb CLI uses.
// npm run dev: the same, with the page served by Vite (see dev.ts).
// npm run package: Wastebook.app (package.ts), the version you keep your
// data in (step 18b).
import { app, dialog } from 'electron';
import { cacheFolder, dataFolder, MigrationError, NewerDatabaseError } from '@wastebook/core';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openWindow } from './app.ts';
import { parseDevUrl } from './dev-url.ts';
import { nudgeTimesFrom } from './nudges.ts';
import { w } from './lang.ts';

// Where the data is. The packaged app keeps it where the system's apps keep
// theirs (core's dataFolder: on macOS
// ~/Library/Application Support/Wastebook/wastebook.db), and every later
// version opens the same file and upgrades it in place (a copy first, in
// backups/ next to it). From the repo it is .local/dev.db, so building and
// trying never touches the data you keep. WASTEBOOK_DB overrides both.
const kept = process.platform === 'darwin' ? join(app.getPath('appData'), 'Wastebook') : dataFolder(); // the same folder on macOS: asked as every version since 0.18.0 has
const dataDir = app.isPackaged ? kept : fileURLToPath(new URL('../../../.local/', import.meta.url));
const dbPath = process.env.WASTEBOOK_DB ?? join(dataDir, app.isPackaged ? 'wastebook.db' : 'dev.db');
const backups = join(dirname(dbPath), 'backups'); // next to the database it copies

// Chromium's own files (caches, GPU state) go to the system's place for
// caches (on macOS ~/Library/Caches/Wastebook), so the data folder holds only the data and its copies.
if (app.isPackaged) app.setPath('userData', cacheFolder());

// The packaged app runs once: a second copy would hold its own idea of what
// is saved, and the two would refuse each other's saves. Opening it again
// brings the window that is open to the front.
if (app.isPackaged && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('window-all-closed', () => app.quit());
  // Not a top-level await: Electron fires 'ready' only after this module has
  // finished loading, so awaiting it here would wait forever.
  app.whenReady()
    .then(async () => {
      // Step 42: from the repo, reminders can come sooner to be tried (nudgeTimesFrom).
      const win = await openWindow(dbPath, { devUrl: parseDevUrl(process.env.WASTEBOOK_DEV_URL), backups, ...(app.isPackaged ? {} : { nudges: nudgeTimesFrom(process.env) }) });
      app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
    })
    .catch((e: Error) => {
      // No window would open: say why (a database from a newer version, an
      // upgrade that failed and was rolled back), where the data is, and stop.
      console.error(e.message);
      if (app.isPackaged) {
        const why = e instanceof NewerDatabaseError ? w().newerData(e.found, e.known)
          : e instanceof MigrationError ? w().upgradeFailed(e.failed, e.from, (e.cause as Error | undefined)?.message ?? '') : e.message;
        dialog.showErrorBox(w().cannotOpen, `${why}\n\n${w().dataAt(dbPath)}`);
      };
      app.exit(1);
    });
}
