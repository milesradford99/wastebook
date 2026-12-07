// npm run desktop: one window onto the same database the wb CLI uses.
// npm run dev: the same, with the page served by Vite (see dev.ts).
import { app } from 'electron';
import { fileURLToPath } from 'node:url';
import { openWindow } from './app.ts';
import { parseDevUrl } from './dev-url.ts';

const dbPath = process.env.WASTEBOOK_DB ?? fileURLToPath(new URL('../../../.local/dev.db', import.meta.url));

app.on('window-all-closed', () => app.quit());
// Not a top-level await: Electron fires 'ready' only after this module has
// finished loading, so awaiting it here would wait forever.
app.whenReady()
  .then(() => openWindow(dbPath, { devUrl: parseDevUrl(process.env.WASTEBOOK_DEV_URL) }))
  .catch((e: Error) => { console.error(e.message); app.exit(1); }); // no window would open: say why and stop
