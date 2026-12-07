// npm run dev: the window, with the page served by Vite instead of built.
// Change a file under src/renderer/ and the window reloads by itself (a
// stylesheet is swapped in place, without reloading); what you typed is saved
// first, as on any close. Changes to the main process (src/app.ts, preload,
// core) still need a restart: quit the window and run this again.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const server = await createServer({ configFile: here('./vite.config.ts') });
await server.listen(); // 5173, or the next free port
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('the dev server has no local address');
console.log(`Dev server: ${url} (quit the window to stop)`); // the config's logLevel hides Vite's own line

const electron = createRequire(import.meta.url)('electron') as string; // the path to the Electron binary
const win = spawn(electron, [here('.')], { stdio: 'inherit', env: { ...process.env, WASTEBOOK_DEV_URL: url } });
const stop = async (code: number) => { await server.close(); process.exit(code); };
win.on('exit', (code) => void stop(code ?? 0));
process.on('SIGINT', () => win.kill()); // Ctrl-C: close the window, then the server
