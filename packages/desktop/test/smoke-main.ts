// Electron entry for window.test.ts: opens the real window (hidden) on
// WASTEBOOK_DB, waits for the editor, then plays WASTEBOOK_ACTIONS the way a
// person would (caret placed by the DOM selection, text and keys sent as real
// input events), prints what the page shows, and quits.
import { app } from 'electron';
import { Store, text } from '@wastebook/core';
import { openWindow } from '../src/app.ts';
import { tailRows } from '../src/page.ts';

type Action =
  | { caret: number; at: number | 'start' | 'end' } // put the caret in the n-th block's line ('start' clicks there)
  | { type: string } // text, as if typed
  | { key: 'Enter' | 'Backspace' | 'z'; meta?: boolean }
  | { wait: number } // ms, e.g. to let the autosave run
  | { external: { block: number; text: string } }; // another writer edits the n-th row's block in the database

// The database as the page shows it, read through a separate connection.
function dbView(path: string): string[] {
  const s = new Store(path);
  try { return tailRows(s, 1000).map((r) => '  '.repeat(r.depth) + r.text); } finally { s.close(); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// No top-level await: Electron fires 'ready' only after this module has loaded.
// Anything that throws ends the run at once with the reason, instead of
// leaving the window open until the test's timeout.
app.whenReady().then(async () => {
  const win = await openWindow(process.env.WASTEBOOK_DB!, { show: false });
  const wc = win.webContents;
  const js = (code: string) => wc.executeJavaScript(`try { ${code} } catch (e) { 'SMOKE-ERROR ' + e.message }`)
    .then((v) => { if (typeof v === 'string' && v.startsWith('SMOKE-ERROR ')) throw new Error(v); return v; });
  while (!(await js(`document.body.dataset.ready === '1'`))) await sleep(20);
  const focusedAtOpen = await js(`document.activeElement?.classList.contains('ProseMirror') ?? false`);

  for (const a of JSON.parse(process.env.WASTEBOOK_ACTIONS ?? '[]') as Action[]) {
    wc.focus();
    if ('wait' in a) {
      await sleep(a.wait);
      continue;
    }
    if ('external' in a) {
      const s = new Store(process.env.WASTEBOOK_DB!);
      const target = tailRows(s, 1000)[a.external.block]!;
      s.edit(target.id, target.rev, text(a.external.text));
      s.close();
      continue;
    }
    if ('caret' in a && a.at === 'start') {
      // A real click at the line's left edge. Setting the DOM selection
      // directly does not work here: Chromium refuses a caret at the very
      // start of the page, right after the first day header (a click, Home
      // or the left arrow all get there, because the editor handles them).
      const { x, y } = await js(`(() => {
        const line = document.querySelectorAll('.block')[${a.caret}].querySelector(':scope > .line');
        line.scrollIntoView({ block: 'center' });
        const r = line.getBoundingClientRect();
        return { x: Math.round(r.left + 1), y: Math.round(r.top + r.height / 2) };
      })()`);
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } else if ('caret' in a) {
      // The caret goes exactly where asked, or the run fails: a caret the page
      // refused would send the next keys somewhere else, silently.
      await js(`(() => {
        const line = document.querySelectorAll('.block')[${a.caret}].querySelector(':scope > .line');
        const textNode = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode();
        const at = ${JSON.stringify(a.at)};
        const node = textNode ?? line;
        const offset = textNode ? (at === 'end' ? textNode.length : at) : 0;
        const r = document.createRange();
        r.setStart(node, offset);
        r.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        const s = getSelection();
        if (s.anchorNode !== node || s.anchorOffset !== offset) throw new Error('the page refused the caret at block ${a.caret}, ' + at);
      })()`);
    } else if ('type' in a) {
      await wc.insertText(a.type);
    } else {
      const keyCode = a.key === 'Enter' ? 'Return' : a.key;
      const modifiers: Array<'meta'> = a.meta ? ['meta'] : [];
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    }
    await sleep(60); // let the editor read the selection / handle the key
  }

  const seen = await js(`({
    days: [...document.querySelectorAll('h2')].map((h) => h.textContent),
    rows: [...document.querySelectorAll('.block')].map((b) => {
      let depth = 0;
      for (let p = b.parentElement; p; p = p.parentElement) if (p.classList.contains('block')) depth++;
      return { depth, id: b.dataset.blockId || null, time: b.dataset.time || '', text: b.querySelector(':scope > .line').textContent, unsaved: b.classList.contains('unsaved') };
    }),
    images: document.querySelectorAll('img').length,
    scrollY: window.scrollY,
    atBottom: Math.abs(window.scrollY + window.innerHeight - document.documentElement.scrollHeight) < 2,
    notice: document.querySelector('.notice')?.textContent ?? '',
    page: { require: typeof require, process: typeof process, api: Object.keys(window.wastebook) },
  })`);
  console.log('SMOKE ' + JSON.stringify({ ...seen, focusedAtOpen, db: dbView(process.env.WASTEBOOK_DB!) }));
  app.quit();
}).catch((e: Error) => {
  console.error(`SMOKE-FAILED ${e.message}`);
  app.exit(1);
});
