// npm run desktop: one window onto the same database the wb CLI uses.
import { app } from 'electron';
import { fileURLToPath } from 'node:url';
import { openWindow } from './app.ts';

const dbPath = process.env.WASTEBOOK_DB ?? fileURLToPath(new URL('../../../.local/dev.db', import.meta.url));

app.on('window-all-closed', () => app.quit());
// Not a top-level await: Electron fires 'ready' only after this module has
// finished loading, so awaiting it here would wait forever.
app.whenReady().then(() => openWindow(dbPath));
