// Electron entry for window.test.ts: opens the real window (hidden) on
// WASTEBOOK_DB, waits for the page to render, prints what it shows, quits.
import { app } from 'electron';
import { openWindow } from '../src/app.ts';

// No top-level await: Electron fires 'ready' only after this module has loaded.
app.whenReady().then(async () => {
  const win = await openWindow(process.env.WASTEBOOK_DB!, { show: false });
  const js = (code: string) => win.webContents.executeJavaScript(code);
  while (!(await js(`document.body.dataset.ready === '1'`))) await new Promise((r) => setTimeout(r, 20));
  const seen = await js(`({
  days: [...document.querySelectorAll('h2')].map((h) => h.textContent),
  rows: [...document.querySelectorAll('.row')].map((r) => ({
    depth: r.dataset.depth, time: r.querySelector('.time').textContent, text: r.querySelector('.text').textContent })),
  images: document.querySelectorAll('img').length,
  scrollY: window.scrollY,
  atBottom: Math.abs(window.scrollY + window.innerHeight - document.documentElement.scrollHeight) < 2,
  page: { require: typeof require, process: typeof process, api: Object.keys(window.wastebook) },
})`);
  console.log('SMOKE ' + JSON.stringify(seen));
  app.quit();
});
