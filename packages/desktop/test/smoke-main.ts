// Electron entry for window.test.ts: opens the real window (hidden) on
// WASTEBOOK_DB, waits for the editor, then plays WASTEBOOK_ACTIONS the way a
// person would (caret placed by the DOM selection, text and keys sent as real
// input events), prints what the page shows, and quits.
import { app, clipboard, ClipboardItem, Menu, nativeImage, nativeTheme, type MenuItem } from 'electron';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Store, handIn, lastLseq, text, type HandIn } from '@wastebook/core';
import { openWindow } from '../src/app.ts';
import { parseDevUrl } from '../src/dev-url.ts';
import { pageBefore } from '../src/page.ts';

type Action =
  | { caret: number; at: number | 'start' | 'end' } // put the caret in the n-th block's line ('start' clicks there; -1: the last)
  | { type: string } // text, as if typed
  | { key: 'Enter' | 'Backspace' | 'Tab' | 'Up' | 'Down' | 'Left' | 'Right' | 'Escape' | 'z' | 'a' | 'b' | 'c' | 'e' | 'k' | 'v' | '['; meta?: boolean; shift?: boolean; alt?: boolean }
  | { clipboard: string; html?: string } // put this on the clipboard (plain text, and HTML as another app would add it), for a ⌘V or ⌘⇧V that follows
  | { scrollTo: number } // scroll to this many pixels from the top, and wait for any loading it starts to finish
  | { stepDown: number; times: number } // scroll down this many pixels, `times` times; each time, check the line in view after loading settles
  | { edge: 'top' | 'bottom' } // keep scrolling to the top (or bottom) until the page has no more to load there
  | { sweep: number } // scroll from the top to the bottom and back, this many pixels at a time; at each stop, check the path (see below)
  | { wait: number } // ms, e.g. to let the autosave run
  | { tap: string; k?: number; dx?: number } // step 47: a real left press on the k-th element matching a selector (dx px in from its left edge, else its middle), once no slide is left
  | { tapReloads: string } // click the first element matching a selector and wait until the page has loaded again (the language, erasing)
  | { size: [number, number] } // step 53: the window's page this wide and tall
  | { read: string } // step 47: an expression read in the page, pushed to `reads`
  | { navigate: string } // the page tries to go to this URL; the window must refuse
  | { serverReload: true } // print SMOKE-RELOAD-PLEASE (the test then has the dev server tell the page to reload) and wait until the page is back
  | { external: { block: number; text: string } } // another writer edits the n-th row's block in the database
  | { externalFold: number } // another writer folds the n-th row's block in the database (`wb fold`)
  | { toggle: number } // point at the n-th row's line, then click its fold triangle (left of its bullet), as a person would
  | { measure: true } // note where the page's column sits across the window (see `lefts`)
  // Press on the n-th row's bullet and drag it, with the real mouse, to `where`
  // the row `to` is (counted before the drag starts; or a string: the row
  // with that text, wherever it is by then). `viaTop`: first hold the
  // pointer at the top edge of the window this many ms (it should scroll).
  // `cancel`: press Escape before letting go.
  | { drag: { from: number; to: number | string; where: 'before' | 'after' | 'child'; viaTop?: number; cancel?: boolean } }
  | { pressBullet: number } // press and release on the n-th row's bullet without moving: a click, not a drag
  | { check: number } // click the box in front of the n-th row's to-do (step 16c)
  // Step 17: a real click on the k-th reference in the row with this text
  // (or the n-th row); a click on its k-th link, with ⌘ (Ctrl off macOS)
  // held or not; a click on the number of blocks that refer to the row; a
  // click on the k-th item of the box that is open.
  | { clickRef: { row: number | string; k?: number } }
  | { clickLink: { row: number | string; k?: number; meta: boolean } }
  | { clickCited: number | string }
  | { pick: number }
  // Format bar (step 16e). Select the n-th row's characters [from, to) with
  // the real mouse (press, drag, release); press one of the bar's buttons
  // with the real mouse; note what the bar shows (in `bars`); scroll so the
  // n-th row's line starts this many pixels from the window's top.
  | { selectText: { row: number; from: number; to: number } }
  | { bar: 'bold' | 'italic' | 'strike' | 'code' | 'link' }
  | { snapBar: true }
  | { rowTop: { row: number; y: number } }
  // A picture of the window, in the light or dark theme, written as PNG to
  // this path (for build logs; no test asserts on pixels).
  | { shot: string; theme?: 'light' | 'dark' }
  // Step 18: type these characters as real key presses (key down, the
  // character, key up), so a page listening for keys sees them; `type` only
  // inserts text into whatever has the focus.
  | { press: string }
  // Step 25c: a real click on the blank under the last line, below the page's
  // text. `drag`: let go that many pixels from where it was pressed instead.
  | { clickBlank: true; drag?: number }
  | { blur: true } // nothing has the focus any more, as after a click outside the page
  // Step 18c: click the app menu's item at this path of labels (['View', '主题', 'Bear']);
  // change settings the way the page's own controls do; put a w×h PNG on the
  // clipboard, as a screenshot would; a real click on the n-th image on the
  // page; note what the page shows of the settings (in `looks`).
  | { menu: string[] }
  | { settings: Record<string, unknown> }
  | { clipboardImage: { w: number; h: number } }
  | { clickImage: number }
  | { look: true }
  | { regions: true } // the elements that set a drag or no-drag region (`-webkit-app-region`), with their boxes, in document order (in `regions`)
  // Step 18d: a real click on the settings' 安装, or on an agent's button (its id) above it (the settings must be open).
  | { clickInstall: true }
  | { clickAgent: string }
  | { waitImages: number } // until this many pictures on the page have loaded
  // Ask wb-file: from the page for the first picture's file, and for names and
  // places the main process must refuse; note in `looks` which of them loaded.
  | { probeFiles: true }
  // The day rail (step 18c's review): move the mouse onto its marks; click
  // a day in its calendar (scrolled into the calendar's view first).
  | { railHover: true }
  | { railPick: string }
  // Step 22: the panel. A real click on its button in the top bar; a real
  // click on the row in it with these words; drag its bottom edge to this
  // many pixels from the window's top; a review handed in by another
  // connection, as wb does from another process; wait until the button
  // says this ('' : hidden); note what the panel shows (in `panels`).
  | { strip: true; frames?: true } // frames: note the panel's bottom and the caret's line while it slides (in `slides`)
  | { panelLine: string }
  | { panelFold: string } // step 25b: a real click on the chevrons on the thread of the item with this title
  | { panelQuote: string } // step 25b: a real click on where the item with this title stands (its quote)
  | { grip: number }
  | { handIn: HandIn }
  | { panelSays: string }
  | { peek: true }
  // Step 23: point at the panel's row for item `title`, note which answers
  // show at its right and whether the row moved, then click `act` (an
  // answer, or 'withdraw'); for later, note the days it offers and click the
  // `day`-th (or Escape, with null). Then the box that asks (decided at the
  // step's review): note what it says, type `words` into its field and press
  // Enter (撤回: click its button), or Escape with `cancel`.
  | { answer: { title: string; act: string; day?: number | null; words?: string; cancel?: true; hold?: true; by?: 'blur' | 'again' } } // hold: leave the block being written, `words` typed (for a screenshot); by: written by the field losing the focus (a press on the page), or the same button again, not Enter
  | { point: string } // step 23: rest the pointer on the panel's row for this item (no click)
  // Step 25b: a real click on the words of the item block whose words are
  // these (it opens the panel at its item, or the item's card: noted in
  // `cards`); then a real click on the card's block, merged-into line or
  // button with these words.
  // Step 24: a real click on the item mark at the end of the row with these
  // words (it lists the item's item blocks).
  // Step 25: a real right click on the row with these words (its menu).
  // Then a real click on the open menu's entry with these words. Each menu
  // opened is noted (`menus`: its title, its entries).
  | { itemLine: string }
  | { pickCard: string }
  | { imark: string } // the item mark at the right end of the row with these words (second round)
  | { rightClick: string }
  | { pickMenu: string }
  // Step 40: the habit form open: note its fields (`forms`), then type into
  // the fields given (each selected first), click 停一阵 or 不再是微习惯, or
  // press Enter. And the page's habits as drawn (`habitViews`): each row's
  // own words, the count at its end, what is in front of a record, its top.
  | { habitForm: { times?: string; seconds?: string; amount?: string; paused?: true; off?: true; escape?: true } }
  | { habitsSeen: true }
  // Step 40b: the panel's 习惯 section as drawn (`panelHabits`): its line,
  // whether open, how tall its box, each row (tag, words, dots, end), and
  // what comes after it. Every section's line (`panelSections`): its words,
  // whether open, where it starts against the tags, what its right end says
  // and where that ends against the times. A real press on a section's line,
  // noting every frame while it folds or opens (`habitFolds`: its line, its
  // edge, the next section's top). A real right press on a habit's row (its
  // form opens; `habitForm` then).
  | { panelHabits: true }
  | { panelSections: true }
  | { panelHead: 'habits' | 'items' | 'todos'; twice?: true } // twice: a second press 80 ms after the first, mid-slide
  | { panelHabitRight: string }
  // Step 41: a real press on what follows a habit's words on the page (its
  // dots and settings), with these words. And the habit bar at the window's
  // bottom (`habitBars`, null when there is none): its lines, its squares,
  // where it sits against the page's column, the window and the caret's line,
  // what has the focus; then type its count and words (real clicks into the
  // boxes) and press 做了 or 这次不做, or Enter or Escape in its words box.
  | { hcount: string }
  | { habitBar: { amount?: string; words?: string; press?: string; enter?: true; escape?: true; tap?: string; away?: true; back?: true } } // tap: a real press on this part of it (a selector inside it)
  | { nudge: true } // step 42: wait for a reminder's bar (WASTEBOOK_NUDGES gives the times)
  | { reload: true }; // step 42: the page loads again (as ⌘R), until it is ready

// A block's kind as Markdown would start its line (step 16c): '## ', '[ ] ', '[x] ', '> ', or nothing for text.
const mark = (r: { type?: { kind: string; level?: number; done?: boolean; answer?: string; day?: string } }): string =>
  !r.type ? '' : r.type.kind === 'heading' ? '#'.repeat(r.type.level ?? 1) + ' ' : r.type.kind === 'todo' ? (r.type.done ? '[x] ' : '[ ] ')
    : r.type.kind === 'image' ? `![${(r.type as { w?: number }).w}x${(r.type as { h?: number }).h}] ` // an image (step 18c): its size, then its caption
    : r.type.kind === 'habit' ? `{habit ${(r.type as { times?: number }).times}${(r.type as { seconds?: number }).seconds ? `, ${(r.type as { seconds?: number }).seconds}s` : ''}${(r.type as { amount?: number }).amount ? `, ${(r.type as { amount?: number }).amount}` : ''}${(r.type as { paused?: true }).paused ? ', paused' : ''}} ` // step 40
    : r.type.kind === 'habit_log' ? '{did} '
    : r.type.kind === 'plan_slot' ? `{slot ${(r.type as { time?: string }).time ?? 'day'}} ` // step 48
    : r.type.kind === 'item' ? '{item} ' : r.type.kind === 'response' ? `{${r.type.answer}${r.type.day ? ' ' + r.type.day : ''}${(r.type as { withdrawn?: true }).withdrawn ? ', withdrawn' : ''}} ` // step 19
    : '> ';

// A row's text with its marks (step 16d) the way Markdown writes them.
const WRAP: Record<string, string> = { b: '**', i: '*', s: '~~', code: '`' };
// A link (step 17) as [words](address), a reference as ((words)).
const md = (r: { text: string; runs?: { t: string; m?: string[]; h?: string; r?: string }[] }): string =>
  (r.runs ?? [{ t: r.text }]).map((x) => {
    if (x.r !== undefined) return `((${x.t}))`;
    const w = (x.m ?? []).map((m) => WRAP[m]).join('') + x.t + [...(x.m ?? [])].reverse().map((m) => WRAP[m]).join('');
    return x.h !== undefined ? `[${w}](${x.h})` : w;
  }).join('');

// The database as the page shows it, read through a separate connection.
function dbView(path: string): string[] {
  const s = new Store(path);
  try { return pageBefore(s, null, 1_000_000).rows.map((r) => '  '.repeat(r.depth) + mark(r) + md(r)); } finally { s.close(); }
}

// Step 42: the reminders table, in order: what, and the habit's words.
function nudgeRows(path: string): string[] {
  const s = new Store(path);
  try {
    return (s.db.prepare(`SELECT n.what AS what, n.nudge = n.id AS own, b.plain_text AS name, l.props AS log FROM habit_nudges n LEFT JOIN blocks b ON b.id = n.habit LEFT JOIN blocks l ON l.id = n.log ORDER BY n.at, n.id`).all() as { what: string; name: string; log: string | null }[])
      .map((r) => `${r.what} ${r.name}${r.log ? ' ' + (JSON.parse(r.log) as { by: string }).by : ''}`);
  } finally { s.close(); }
}

// Every item in a menu, submenus included; and a shortcut spelled one way.
const items = (m: Menu | null): MenuItem[] => (m?.items ?? []).flatMap((i) => [i, ...items(i.submenu ?? null)]);
const accel = (parts: string[], key: string): string => [...parts, key].filter(Boolean)
  .map((p) => p.toLowerCase().replace(process.platform === 'darwin' ? /^(commandorcontrol|cmdorctrl|command|cmd|meta)$/ : /^(commandorcontrol|cmdorctrl|command|cmd|meta|control|ctrl)$/, 'cmd').replace(/^(alt|option)$/, 'alt'))
  .sort().join('+');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The slides are tested frame by frame, so they run whatever this computer's
// own setting is (Windows Server, CI's Windows, has animations off).
app.commandLine.appendSwitch('force-prefers-no-reduced-motion');
// No top-level await: Electron fires 'ready' only after this module has loaded.
// Anything that throws ends the run at once with the reason, instead of
// leaving the window open until the test's timeout.
app.whenReady().then(async () => {
  let raised = 0; // step 42: times a reminder would have brought the window up
  const askedErase: number[] = []; // how many blocks each erase asked about: answered yes
  const opened: string[] = []; // links the page asked to open (step 17): recorded, never opened
  // Skills go next to the test's database (step 18d): never the real ~/.claude or another agent's.
  const skillsOf = (agent: string): string => join(dirname(process.env.WASTEBOOK_DB!), agent, 'skills');
  const skills = { claude: skillsOf('claude'), codex: skillsOf('codex'), antigravity: skillsOf('antigravity'), workbuddy: skillsOf('workbuddy') };
  // Hidden on macOS. On Linux (a virtual screen, xvfb-run) and on Windows a
  // hidden window gets no animation frames: requestAnimationFrame never fires,
  // so the path bar, dragging and the panel never update. Shown there: on CI nobody sees it.
  const win = await openWindow(process.env.WASTEBOOK_DB!, { show: process.platform !== 'darwin', devUrl: parseDevUrl(process.env.WASTEBOOK_DEV_URL), openExternal: (u) => { opened.push(u); }, skills, panelEvery: 50, confirmErase: async (n) => { askedErase.push(n); return true; }, exportTo: async () => dirname(process.env.WASTEBOOK_DB!), backups: join(dirname(process.env.WASTEBOOK_DB!), 'backups'), lateSaves: Number(process.env.WASTEBOOK_LATE_SAVES ?? 0),
    // Step 42: no reminders unless the test asks, with its times; the window is never raised, only counted.
    nudges: process.env.WASTEBOOK_NUDGES ? { ...(JSON.parse(process.env.WASTEBOOK_NUDGES) as object), away: () => false, raise: () => { raised++; } } : false });
  // The window's 900 counts the title bar and the menu bar on Windows; the tests' places are the page's own.
  if (process.platform === 'win32') win.setContentSize(760, 900);
  const wc = win.webContents;
  const url = wc.getURL();
  let reloads = 0;
  wc.on('did-finish-load', () => { reloads++; }); // after the first load: this was attached once that had finished
  const logs: string[] = [];
  wc.on('console-message', (e) => { logs.push(`${e.level} ${e.message}`); });
  const js = (code: string) => wc.executeJavaScript(`try { ${code} } catch (e) { 'SMOKE-ERROR ' + e.message }`)
    .then((v) => { if (typeof v === 'string' && v.startsWith('SMOKE-ERROR ')) throw new Error(v); return v; });
  while (!(await js(`document.body.dataset.ready === '1'`))) await sleep(20);
  const focusedAtOpen = await js(`document.activeElement?.classList.contains('ProseMirror') ?? false`);

  const scrolls: { id: string; before: number; after: number }[] = [];
  const misses: unknown[] = [];
  let maxBlocks = 0; // the most blocks (stubs too) the editor held at any point after loading settled
  const edges: { edge: string; rounds: number; first: string; last: string }[] = [];
  const count = async () => { maxBlocks = Math.max(maxBlocks, await js(`document.querySelectorAll('.block').length`)); };
  let stops = 0;
  const lefts: { left: number; scrollbar: number }[] = [];
  const bars: unknown[] = [];
  const settled = async () => { // no loading now, nor 100ms later; the panel not sliding
    for (let quiet = 0; quiet < 2; quiet++) { await sleep(50); if (await js(`document.body.dataset.loading === '1' || !!document.querySelector('.pane.sliding')`)) quiet = -1; }
  };
  const folds: { first: number; last: number; edge: number }[][] = []; // step 25b: per panelFold, every frame
  const slides: { topBottom: number; topH: string; caretTop: number | null; rowsTop: number | null; gap: number; part: number | null }[][] = []; // step 23's third round: per strip action with frames
  // Step 18c: what the page shows of the settings, as of a `look` action.
  const looks: unknown[] = [];
  const regions: unknown[] = [];
  const panels: unknown[] = []; // step 22: per peek action
  const answered: unknown[] = []; // step 23: per answer action
  const menus: unknown[] = []; // step 24 and 25: per menu opened
  const reads: unknown[] = []; // step 47: what each `read` found
  const cards: unknown[] = []; // step 25b: per item block pressed, its card (null: none, the panel opened at it)
  const forms: unknown[] = []; // step 40: per habit form filled, its fields as it opened
  const habitViews: unknown[] = []; // step 40: per look, the page's habits as drawn
  const habitBars: unknown[] = []; // step 41: the habit bar, each time it is looked at
  const panelHabits: unknown[] = []; // step 40b: per look, the panel's 习惯 section
  const panelSections: unknown[] = []; // step 40b: per look, every section's line
  const habitFolds: unknown[] = []; // step 40b: per press on its line, its frames
  const foldDots: unknown[] = []; // step 40b: per press on an item's chevrons, whether each dot opened is whole
  const look = async () => ({
    pinned: win.isAlwaysOnTop(),
    themeSource: nativeTheme.themeSource,
    ...(await js(`({
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      font: getComputedStyle(document.body).fontFamily.split(',')[0].trim(),
      fontSize: getComputedStyle(document.body).fontSize,
      headers: [...document.querySelectorAll('h2')].map((h) => h.textContent),
      days: [...document.querySelectorAll('h2')].map((h) => h.dataset.day),
      times: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => b.dataset.time || ''),
      // Found in 0.18.3: a time with its day (data-dated) is wider. How far the line's words keep clear of the time, for each block.
      timeRoom: (() => { const c = document.createElement('canvas').getContext('2d');
        return [...document.querySelectorAll('.block:not(.stub, .away)')].filter((b) => b.dataset.time).map((b) => {
          const after = getComputedStyle(b, '::after'); c.font = after.fontSize + ' ' + after.fontFamily;
          const line = b.querySelector(':scope > .line'), l = line.getBoundingClientRect(), r = b.getBoundingClientRect();
          return { time: b.dataset.time, dated: b.hasAttribute('data-dated'), clear: Math.round((r.right - c.measureText(b.dataset.time).width) - (l.right - parseFloat(getComputedStyle(line).paddingRight))) }; }); })(),
      pinPressed: document.querySelector('.tool.pin')?.getAttribute('aria-pressed') ?? null,
      settingsOpen: !!document.querySelector('.settings-box:not([hidden])'),
      checkedTheme: document.querySelector('.theme-card[aria-checked="true"]')?.dataset.theme ?? null,
      pictures: [...document.querySelectorAll('.block > .image img')].map((i) => { const r = i.getBoundingClientRect(); return { natural: [i.naturalWidth, i.naturalHeight], shown: [Math.round(r.width), Math.round(r.height)] }; }),
      lightbox: !!document.querySelector('.lightbox'),
      captionHint: [...document.querySelectorAll('.line.caption-empty')].length,
      settingsPin: !!document.querySelector('.settings-box input[type="checkbox"]'),
      skill: (() => {
        const k = document.querySelector('.settings-box .skill'); if (!k) return null;
        return { state: k.querySelector('.skill-state').textContent,
          details: [...k.querySelectorAll('.skill-details > div')].map((d) => d.textContent),
          agents: [...k.querySelectorAll('.segmented button')].map((b) => b.textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : '')),
          button: k.querySelector('.link-button').hidden ? null : k.querySelector('.link-button').textContent };
      })(),
      scrollbars: getComputedStyle(document.documentElement).scrollbarWidth,
      rail: (() => {
        const r = document.querySelector('.day-rail'); if (!r) return null;
        const here = r.querySelector('.date.here')?.dataset.day ?? null;
        const h = here ? document.querySelector('main h2[data-day="' + here + '"]') : null;
        return { hidden: r.hidden, open: getComputedStyle(r.querySelector('.panel')).visibility === 'visible',
          ticks: [...r.querySelectorAll('.tick')].map((t) => t.dataset.month + (t.classList.contains('here') ? '*' : '')),
          months: [...r.querySelectorAll('.month')].map((m) => m.dataset.month + ':' + [...m.querySelectorAll('button.date')].map((d) => Number(d.dataset.day.slice(8))).join(',')),
          here, headerTop: h ? Math.round(h.getBoundingClientRect().top) : null,
          barBottom: Math.round(document.querySelector('.topbar').getBoundingClientRect().bottom) };
      })(),
      searchPanel: (() => {
        const p = document.querySelector('.search-box:not([hidden]) .panel'); if (!p) return null;
        const b = p.getBoundingClientRect();
        return { centre: Math.round(b.left + b.width / 2), window: Math.round(innerWidth / 2), top: Math.round(b.top), animation: getComputedStyle(p).animationName, transform: getComputedStyle(p).transform };
      })(),
    })`)),
  });
  for (const a of JSON.parse(process.env.WASTEBOOK_ACTIONS ?? '[]') as Action[]) {
    // The panel's height follows what it holds (asked for after trying
    // 0.18.3), so a panel that changes slides the page: every action starts
    // once it is still, as a person's would, never on a page on its way.
    for (const t = Date.now(); Date.now() - t < 2000 && await js(`!!document.querySelector('.pane.sliding')`);) await new Promise((r) => setTimeout(r, 20));
    wc.focus();
    if ('menu' in a) {
      let items: MenuItem[] = Menu.getApplicationMenu()!.items;
      let item: MenuItem | undefined;
      // '*' first: look in every top menu (the app menu is named after the app, which differs here).
      if (a.menu[0] === '*') { item = items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === a.menu[1]); }
      else for (const label of a.menu) { item = items.find((i) => i.label === label); if (!item) break; items = item.submenu?.items ?? []; }
      if (!item) throw new Error(`no menu item ${a.menu.join(' > ')}`);
      item!.click();
      await sleep(150);
      continue;
    }
    if ('settings' in a) {
      await js(`window.wastebook.setSettings(${JSON.stringify(a.settings)}).then(() => true)`);
      await sleep(150);
      continue;
    }
    if ('clipboardImage' in a) {
      const { w, h } = a.clipboardImage;
      const px = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h; i++) px.set([0x40, 0x80, 0xc0, 0xff], i * 4); // BGRA
      const png = nativeImage.createFromBitmap(px, { width: w, height: h }).toPNG();
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
      continue;
    }
    if ('clickImage' in a) {
      const at = await js(`(() => { const r = document.querySelectorAll('.block > .image img')[${a.clickImage}].getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(150);
      continue;
    }
    if ('regions' in a) {
      regions.push(await js(`[...document.querySelectorAll('*')].flatMap((e) => {
        const r = getComputedStyle(e).getPropertyValue('-webkit-app-region') || getComputedStyle(e).getPropertyValue('app-region');
        if (!r || r === 'none') return [];
        const b = e.getBoundingClientRect();
        return [{ el: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/).join('.') : ''), region: r, top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), shown: b.width > 0 && b.height > 0 }];
      })`));
      continue;
    }
    if ('look' in a) {
      looks.push(await look());
      continue;
    }
    if ('strip' in a || 'panelLine' in a || 'panelFold' in a || 'panelQuote' in a) {
      const at = await js('panelQuote' in a
        ? `(() => { const g = [...document.querySelectorAll('.pane .group')].find((x) => x.querySelector('.row[data-item] .title')?.textContent === ${JSON.stringify((a as { panelQuote: string }).panelQuote)});
            const r = g.querySelector('.quote').getBoundingClientRect(); return { x: Math.round(r.right - 8), y: Math.round(r.top + r.height / 2) }; })()`
        : 'panelFold' in a
        ? `(() => { const g = [...document.querySelectorAll('.pane .group')].find((x) => x.querySelector('.row[data-item] .title')?.textContent === ${JSON.stringify((a as { panelFold: string }).panelFold)});
            const f = g?.querySelector('.fold'); if (!f) throw new Error('nothing folded'); const r = f.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`
        : 'strip' in a
        ? `(() => { const r = document.querySelector('.topbar .tool.count.itemsbtn:not([hidden])').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`
        : `(() => { const l = [...document.querySelectorAll('.pane:not([hidden]) .row')].find((x) => (x.querySelector('.words, .title')?.textContent) === ${JSON.stringify(a.panelLine)});
            if (!l) throw new Error('no row in the panel says ${a.panelLine.replaceAll("'", '')}');
            l.scrollIntoView({ block: 'nearest' }); const r = l.getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      if ('panelFold' in a) {
        // Step 25b, asked for after trying it (it jumped): every frame while it
        // opens or closes, where the panel's first row and the item's last row
        // are, and its edge as seen.
        const frames: { first: number; last: number; edge: number }[] = [];
        for (const t = Date.now(); Date.now() - t < 300 && !(await js(`!!document.querySelector('.pane.sliding') || [...document.querySelectorAll('.pane .more')].some((m) => m.getAnimations().length > 0)`));) await sleep(4); // the press, landed
        for (const t = Date.now(); Date.now() - t < 2000;) {
          const f = await js(`(() => { const g = [...document.querySelectorAll('.pane .group')].find((x) => x.querySelector('.row[data-item] .title')?.textContent === ${JSON.stringify(a.panelFold)});
            const rows = g.querySelectorAll(':scope > .row'); const p = document.querySelector('.pane');
            return { sliding: !!document.querySelector('.pane.sliding') || g.querySelector('.more').getAnimations().length > 0, first: document.querySelector('.pane .row').getBoundingClientRect().top, last: rows[rows.length - 1].getBoundingClientRect().top, edge: p.getBoundingClientRect().bottom }; })()`);
          frames.push({ first: f.first, last: f.last, edge: f.edge });
          if (!f.sliding) break;
          await sleep(8);
        }
        folds.push(frames);
        await sleep(100);
        // Step 40b: in a box opened, each dot whole (the box hides what is folded, and the dots hang left of it).
        foldDots.push(await js(`[...document.querySelectorAll('.pane .more.open .dot')].map((d) => { const r = d.getBoundingClientRect(), b = d.closest('.more').getBoundingClientRect(); return r.left >= b.left - 0.5 && r.right <= b.right + 0.5; })`));
        continue;
      }
      if ('strip' in a && a.frames) {
        const frames: { topBottom: number; topH: string; caretTop: number | null; rowsTop: number | null; gap: number; part: number | null }[] = []; // part: how much of the slide's time has gone, 0 to 1
        const t = Date.now();
        while (Date.now() - t < 2000) {
          const f = await js(`(() => { const n = getSelection()?.anchorNode; const l = (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.line'); const r = l ? l.getBoundingClientRect() : null;
            const rows = document.querySelector('.pane .rows');
            return { sliding: !!document.querySelector('.pane.sliding'), part: document.querySelector('.pane.sliding')?.getAnimations()[0]?.effect.getComputedTiming().progress ?? null, topBottom: Math.max(document.querySelector('.topbar > .bar').getBoundingClientRect().bottom, document.querySelector('.pane.sliding')?.getBoundingClientRect().bottom ?? document.querySelector('.topbar').getBoundingClientRect().bottom), // the edge as seen (while it slides the panel is moved, not resized)
              topH: getComputedStyle(document.documentElement).getPropertyValue('--top-h'), caretTop: r && r.height ? r.top : null, rowsTop: rows && !document.querySelector('.pane').hidden ? rows.getBoundingClientRect().top : null,
              gap: document.querySelector('.pane.sliding') ? document.querySelector('.pane.sliding').getBoundingClientRect().top - document.querySelector('.topbar > .bar').getBoundingClientRect().bottom : 0 }; })()`); // found in 0.18.3: between the bar and the panel's top, where the page showed
          if (!f.sliding && frames.length) break;
          if (f.sliding) frames.push({ topBottom: f.topBottom, topH: f.topH, caretTop: f.caretTop, rowsTop: f.rowsTop, gap: f.gap, part: f.part });
          await sleep(8);
        }
        slides.push(frames);
      }
      await sleep(80);
      await settled();
      continue;
    }
    if ('grip' in a) {
      const at = await js(`(() => { const r = document.querySelector('.pane .grip').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 3), y: Math.round(r.top + r.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 8; i++) { wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: Math.round(at.y + ((a.grip - at.y) * i) / 8), button: 'left' } as Electron.MouseInputEvent); await sleep(16); }
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: a.grip, button: 'left', clickCount: 1 });
      await sleep(150);
      continue;
    }
    if ('handIn' in a) {
      const st = new Store(process.env.WASTEBOOK_DB!);
      try { handIn(st, a.handIn.seen < 0 ? { ...a.handIn, seen: lastLseq(st) } : a.handIn); } finally { st.close(); } // seen -1: what the notes hold now
      continue;
    }
    if ('panelSays' in a) {
      const t = Date.now();
      const says = () => js(`(() => { const s = document.querySelector('.topbar .tool.count.itemsbtn'); return !s || s.hidden ? '' : [...s.querySelectorAll('.part')].map((x) => [...x.children].map((y) => y.textContent).join(' ')).join(' '); })()`);
      while ((await says()) !== a.panelSays) {
        if (Date.now() - t > 3000) throw new Error(`the panel's button says "${await says()}", not "${a.panelSays}"`);
        await sleep(25);
      }
      continue;
    }
    if ('itemLine' in a || 'pickCard' in a || 'imark' in a || 'rightClick' in a || 'pickMenu' in a) {
      // A row by its words: all its line's text, or its own (step 40: without the count at a habit's end).
      const rowOf = (words: string) => `[...document.querySelectorAll('.block:not(.stub, .away)')].find((b) => { const l = b.querySelector(':scope > .line'); const c = l.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove()); return l.textContent === ${JSON.stringify(words)} || c.textContent === ${JSON.stringify(words)}; })`;
      const target = 'itemLine' in a ? `${rowOf(a.itemLine)}?.querySelector(':scope > .line')`
        : 'pickCard' in a ? `[...document.querySelectorAll('.item-card .brow, .item-card .into, .item-card .act')].find((i) => (i.querySelector('.words')?.textContent ?? i.textContent) === ${JSON.stringify(a.pickCard)})`
        : 'imark' in a ? `${rowOf(a.imark)}?.querySelector(':scope > .imark')`
        : 'rightClick' in a ? `${rowOf(a.rightClick)}?.querySelector(':scope > .line')`
        : `[...document.querySelectorAll('.follow-menu .item')].find((i) => i.querySelector('.words').textContent === ${JSON.stringify(a.pickMenu)})`;
      const p = await js(`(() => { const e = ${target}; if (!e) return null; const y = scrollY; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect();
        return { x: Math.round(r.left + Math.min(${'itemLine' in a ? 60 : 20}, r.width / 2)), y: Math.round(r.top + r.height / 2), moved: scrollY !== y }; })()`); // an item block's line: on its words, past the tag
      if (!p) throw new Error(`nothing to press for ${JSON.stringify(a)}`);
      // Scrolled to bring it in: the scroll event comes on a later frame and
      // would close the menu this press opens (as a person's scroll would).
      // Let it come first.
      if (p.moved) await js(`new Promise((r) => { addEventListener('scroll', () => r(1), { once: true }); setTimeout(() => r(0), 300); })`);
      const button = 'rightClick' in a ? 'right' : 'left';
      wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button, clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button, clickCount: 1 });
      await sleep('pickMenu' in a || 'pickCard' in a ? 400 : 250); // a menu's entry writes, and the page reads both ends again (200 ms after)
      if ('itemLine' in a) {
        for (let t = Date.now(); Date.now() - t < 2000 && await js(`!!document.querySelector('.pane.sliding')`);) await sleep(20);
        cards.push(await js(`(() => { const m = document.querySelector('.item-card'); return m ? { tag: m.querySelector('.ctag').textContent, title: m.querySelector('.ctitle').textContent,
          quote: m.querySelector('.quote')?.textContent ?? null, rows: [...m.querySelectorAll('.brow, .between')].map((r) => r.classList.contains('between') ? r.textContent : (r.querySelector('.dot.start') ? '○ ' : '● ') + r.querySelector('.words').textContent),
          into: m.querySelector('.into')?.textContent ?? null, button: m.querySelector('.act')?.textContent ?? null, caret: getSelection()?.anchorNode?.parentElement?.closest('.block')?.dataset.kind ?? null } : null; })()`));
      }
      if ('imark' in a || 'rightClick' in a) {
        menus.push(await js(`(() => { const m = document.querySelector('.follow-menu'); return m ? { head: m.querySelector('.head')?.textContent ?? null,
          entries: [...m.querySelectorAll('.item')].map((i) => (i.classList.contains('title') ? '# ' : '') + [...i.querySelectorAll('.words, .where')].map((x) => x.textContent).join(' ')) } : null; })()`));
      }
      continue;
    }
    if ('habitForm' in a) {
      const f = a.habitForm;
      forms.push(await js(`(() => { const f = document.querySelector('.habit-form'); if (!f) return null;
        const shown = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
        const group = (n) => { const g = f.querySelector('.opts[data-name=' + n + ']'); const box = g.querySelector('.other-box');
          return { question: g.previousElementSibling.textContent, choices: [...g.querySelectorAll('.opt')].map((b) => b.textContent), chosen: g.querySelector('.opt[aria-checked=true]')?.textContent ?? null,
            box: shown(box) ? g.querySelector('input').value + ' ' + box.querySelector('.unit').textContent : null }; };
        const line = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => { const c = l.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove()); return c.textContent === f.querySelector('.name').textContent; });
        const a = f.querySelector('.amount'); const r = f.getBoundingClientRect();
        return { name: f.querySelector('.name').textContent, sum: f.querySelector('.sum').textContent, times: group('times'), seconds: group('seconds'),
          amount: { question: a.previousElementSibling.textContent, value: a.querySelector('input').value, none: shown(a.querySelector('.unit')) ? a.querySelector('.unit').textContent : null },
          pause: f.querySelector('.pause span').textContent + '=' + f.querySelector('.switch').getAttribute('aria-checked'), off: f.querySelector('.off').textContent,
          focus: document.activeElement === f ? 'form' : document.activeElement?.closest('.habit-form') ? (document.activeElement.textContent || document.activeElement.name) : null,
          inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
          edges: (() => { const L = (e) => Math.round(e.getBoundingClientRect().left); const R = (e) => Math.round(e.getBoundingClientRect().right); const H = (e) => Math.round(e.getBoundingClientRect().height);
            const opts = [...f.querySelectorAll('.opts')]; const lasts = opts.map((o) => [...o.querySelectorAll('.opt')].at(-1));
            return { lefts: [...new Set([f.querySelector('.name'), f.querySelector('.head'), ...f.querySelectorAll('.q'), f.querySelector('.off')].map(L))],
              controls: [...new Set([...opts.map((o) => o.querySelector('.opt')), a.querySelector('input'), f.querySelector('.switch')].map(L))],
              rights: [...new Set([f.querySelector('.head'), f.querySelector('.pause'), lasts.reduce((m, e) => (R(e) > R(m) ? e : m))].map(R))],
              heights: [...new Set([...f.querySelectorAll('.opt'), a.querySelector('input'), f.querySelector('.off'), ...f.querySelectorAll('.q')].filter(shown).map(H))] }; })(),
          underLine: line ? (r.top >= line.getBoundingClientRect().bottom || r.bottom <= line.getBoundingClientRect().top) && Math.abs(r.left - line.getBoundingClientRect().left) < 2 : null,
          underRow: (() => { const pr = [...document.querySelectorAll('.pane .row[data-habit]')].find((x) => x.querySelector('.words').textContent === f.querySelector('.name').textContent)?.querySelector('.text').getBoundingClientRect();
            return pr ? r.top >= pr.bottom && r.top - pr.bottom < 12 && Math.abs(r.left - pr.left) < 2 : null; })() }; })()`));
      const press = async (sel: string, words?: string) => {
        const p = await js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => ${JSON.stringify(words ?? null)} === null || x.textContent === ${JSON.stringify(words ?? null)});
          if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
        if (!p) throw new Error(`habitForm: nothing to press at ${sel} ${words ?? ''}`);
        wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        await sleep(80);
      };
      // A choice by its words; anything else through 其他… and its box.
      for (const k of ['times', 'seconds'] as const) {
        const want = f[k];
        if (want === undefined) continue;
        const has = await js(`[...document.querySelectorAll('.habit-form .opts[data-name=${k}] .opt')].some((b) => b.textContent === ${JSON.stringify(want)})`);
        if (has) { await press(`.habit-form .opts[data-name=${k}] .opt`, want); continue; }
        await press(`.habit-form .opts[data-name=${k}] .opt.other`);
        await js(`document.querySelector('.habit-form input[name=${k}]').select()`);
        await wc.insertText(want);
        await sleep(60);
      }
      if (f.amount !== undefined) {
        await press('.habit-form input[name=amount]');
        await js(`document.querySelector('.habit-form input[name=amount]').select()`);
        await wc.insertText(f.amount);
        await sleep(60);
      }
      if (f.paused) await press('.habit-form .switch');
      if (f.off) await press('.habit-form .off');
      else {
        const k = f.escape ? 'Escape' : 'Enter';
        wc.sendInputEvent({ type: 'keyDown', keyCode: k });
        wc.sendInputEvent({ type: 'keyUp', keyCode: k });
      }
      await sleep(400); // saved, and the counts read again (200 ms after)
      continue;
    }
    if ('panelHabits' in a) {
      panelHabits.push(await js(`(() => { const g = document.querySelector('.pane .section.habits'); if (!g) return null; const h = g.querySelector('.shead'); const box = g.querySelector('.srows');
        const p = document.querySelector('.pane'); const text0 = document.querySelector('.pane .row:not(.habit) .text, .pane .review');
        return { first: g === document.querySelector('.pane .rows').firstElementChild, head: h.querySelector('.swords').textContent, expanded: h.getAttribute('aria-expanded'), title: h.title, boxH: Math.round(box.getBoundingClientRect().height),
          paneH: Math.round(p.getBoundingClientRect().height), hidden: p.hidden, after: g.nextElementSibling?.className ?? null,
          rows: [...box.querySelectorAll('.row')].map((r) => { const b = r.getBoundingClientRect(); return { cls: r.className, ring: Number(getComputedStyle(r.querySelector('.ring')).getPropertyValue('--p')), full: r.querySelector('.ring').classList.contains('full'), says: r.querySelector('.ring').getAttribute('aria-label'), words: r.querySelector('.words').textContent,
            end: r.querySelector('.side')?.textContent ?? '', h: Math.round(b.height),
            wordsColor: getComputedStyle(r.querySelector('.words')).color, markShown: (() => { const l = r.querySelector('.glyph').getBoundingClientRect(), b = box.getBoundingClientRect(); return l.left >= b.left && l.right <= b.right && l.width > 0; })(), hoverShown: r.getBoundingClientRect().left - 6 >= box.getBoundingClientRect().left && r.getBoundingClientRect().right + 6 <= box.getBoundingClientRect().right, textLeft: Math.round(r.querySelector('.text').getBoundingClientRect().left), endRight: r.querySelector('.side') ? Math.round(r.querySelector('.side').getBoundingClientRect().right) : null }; }),
          otherTextLeft: text0 && !text0.classList.contains('review') ? Math.round(text0.getBoundingClientRect().left) : null }; })()`));
      continue;
    }
    if ('panelSections' in a) {
      // pageLeft: where the page's words start; rowLeft: where the section's rows' do (step 53).
      panelSections.push(await js(`[...document.querySelectorAll('.pane .section')].map((g) => { const h = g.querySelector('.shead'), w = g.querySelector('.swords'), box = g.querySelector('.srows');
        const top = [...document.querySelectorAll('.block:not(.stub, .away)')].find((x) => !x.parentElement.closest('.block')), page = top?.querySelector(':scope > .line'), row = g.querySelector('.srows .row > .text'), side = g.querySelector('.srows .row .side'), said = g.querySelector('.sline .review');
        const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
        return { name: g.dataset.section, head: w.textContent, button: h.getAttribute('role') === 'button', expanded: h.getAttribute('aria-expanded'), open: box.classList.contains('open'), boxH: Math.round(box.getBoundingClientRect().height),
          lineLeft: Math.round(ink(w).left * 10) / 10, pageLeft: page ? Math.round(page.getBoundingClientRect().left * 10) / 10 : null, rowLeft: row ? Math.round(row.getBoundingClientRect().left * 10) / 10 : null, lineH: Math.round(g.querySelector('.sline').getBoundingClientRect().height),
          review: said?.textContent ?? null, reviewRight: said ? Math.round(ink(said).right * 10) / 10 : null, sideRight: side ? Math.round(side.getBoundingClientRect().right * 10) / 10 : null,
          firstRowGap: (() => { const r = g.querySelector('.srows .row'); return r && box.classList.contains('open') ? Math.round(r.getBoundingClientRect().top - g.querySelector('.sline').getBoundingClientRect().bottom) : null; })() }; })`));
      continue;
    }
    if ('panelHead' in a || 'panelHabitRight' in a) {
      const sec = 'panelHead' in a ? a.panelHead : null;
      const at = await js(sec
        ? `(() => { const r = document.querySelector('.pane .section.${sec} .shead .swords').getBoundingClientRect(); return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) }; })()`
        : `(() => { const l = [...document.querySelectorAll('.pane .row[data-habit]')].find((x) => x.querySelector('.words').textContent === ${JSON.stringify((a as { panelHabitRight?: string }).panelHabitRight)});
            if (!l) throw new Error('no habit on the panel says that'); l.scrollIntoView({ block: 'nearest' }); const r = l.querySelector('.words').getBoundingClientRect(); return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) }; })()`);
      const button = 'panelHabitRight' in a ? 'right' : 'left';
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button, clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button, clickCount: 1 });
      if ('panelHead' in a && a.twice) {
        await sleep(80);
        wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button, clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button, clickCount: 1 });
      }
      if (sec) {
        const frames: { head: number; edge: number; next: number | null }[] = [];
        for (const t = Date.now(); Date.now() - t < 300 && !(await js(`!!document.querySelector('.pane.sliding') || document.querySelector('.pane .section.${sec} .srows').getAnimations().length > 0`));) await sleep(4); // the press, landed
        for (const t = Date.now(); Date.now() - t < 2000;) {
          const f = await js(`(() => { const g = document.querySelector('.pane .section.${sec}'); const p = document.querySelector('.pane');
            return { sliding: !!document.querySelector('.pane.sliding') || g.querySelector('.srows').getAnimations().length > 0, head: g.querySelector('.sline').getBoundingClientRect().top,
              edge: (document.querySelector('.pane.sliding') ?? p).getBoundingClientRect().bottom, next: g.nextElementSibling ? g.nextElementSibling.getBoundingClientRect().top : null }; })()`);
          frames.push({ head: f.head, edge: f.edge, next: f.next });
          if (!f.sliding) break;
          await sleep(8);
        }
        habitFolds.push(frames);
      }
      await sleep(250);
      await settled();
      continue;
    }
    if ('hcount' in a) {
      // The count's spot, and whether something (the panel) is over it. How much
      // the panel covers depends on the window's inner height, which differs by
      // platform (Linux has a menu bar), so a covered count is scrolled to first.
      const find = (scroll: boolean) => js(`(() => { const l = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => { const c = l.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove()); return c.textContent === ${JSON.stringify(a.hcount)} && l.querySelector('.hcount'); });
        if (!l) throw new Error('no habit on the page says that'); const h = l.querySelector('.hcount'); if (${scroll}) h.scrollIntoView({ block: 'center' });
        const r = h.getBoundingClientRect(); const x = Math.round(r.left + 12), y = Math.round(r.top + r.height / 2); const top = document.elementFromPoint(x, y);
        return { x, y, over: top && !h.contains(top) ? top.tagName + '.' + top.className : null }; })()`);
      let at = await find(false);
      if (at.over) { at = await find(true); await sleep(100); await settled(); at = await find(false); }
      if (at.over) throw new Error(`hcount: the count is under ${at.over}`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(250);
      await settled();
      continue;
    }
    if ('reload' in a) {
      const before = reloads; // the old page still says it is ready until the new one has loaded
      wc.reload();
      for (let t = 0; reloads === before; t += 20) { if (t > 10_000) throw new Error('reload: the page did not load again'); await sleep(20); }
      while (!(await js(`document.body.dataset.ready === '1'`).catch(() => false))) await sleep(30);
      continue;
    }
    if ('nudge' in a) {
      const t0 = Date.now();
      while (!(await js(`!!document.querySelector('.habit-bar[data-nudge]')`))) {
        if (Date.now() - t0 > 5000) throw new Error('nudge: no reminder came');
        await sleep(30);
      }
      await sleep(120);
      continue;
    }
    if ('habitBar' in a) {
      const f = a.habitBar;
      // Once it has come up (`bar-in`, 180 ms): measured on its way, a busy machine pressed below the window, which counts as the page's blank.
      for (let t = 0; t < 3000 && (await js(`(document.querySelector('.habit-bar')?.getAnimations() ?? []).length > 0`)); t += 20) await sleep(20);
      habitBars.push(await js(`(() => { const b = document.querySelector('.habit-bar'); if (!b) return null;
        const r = b.getBoundingClientRect(); const name = b.querySelector('.name').getBoundingClientRect();
        const ink = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
        const top = [...document.querySelectorAll('.block:not(.stub, .away)')].find((x) => !x.parentElement.closest('.block'));
        const wl = top ? top.querySelector(':scope > .line').getBoundingClientRect().left : null;
        const sel = getSelection(); const caretLine = sel?.anchorNode && document.activeElement?.closest('.ProseMirror') ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('.line') : null;
        const ae = document.activeElement;
        return { habit: b.dataset.habit, nudge: b.dataset.nudge ?? null, name: b.querySelector('.name').textContent, tag: b.querySelector('.tag')?.textContent ?? null,
          when: b.querySelector('.when').textContent, timer: b.querySelector('.timer')?.textContent ?? null, gone: b.querySelector('.run') ? new DOMMatrix(getComputedStyle(b.querySelector('.run')).transform).a : null,
          week: [...b.querySelectorAll('.week .d')].map((d) => ({ full: '●', some: '◐', none: '○', later: '·' })[d.classList[1]]).join(''),
          dayNames: [...b.querySelectorAll('.week .dn')].map((d) => d.textContent).join(''), today: b.querySelector('.week .today .dn')?.textContent ?? null,
          running: b.classList.contains('running'), up: b.classList.contains('up'), hasFocus: document.hasFocus(),
          amount: b.querySelector('input.amount')?.value ?? null, words: b.querySelector('input.words').value, placeholder: b.querySelector('input.words').placeholder,
          buttons: [...b.querySelectorAll('button')].map((x) => x.textContent),
          bottom: Math.round(r.bottom), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right), win: { w: innerWidth, h: innerHeight },
          lineH: Math.round(b.querySelector('.l2').getBoundingClientRect().height),
          nameLeft: Math.round(ink(b.querySelector('.name')).left * 10) / 10, pageLeft: wl === null ? null : Math.round(wl * 10) / 10,
          weeksRight: Math.round(ink([...b.querySelectorAll('.week .dn')].at(-1)).right),
          lineLeft: Math.round(b.querySelector('.line').getBoundingClientRect().left * 10) / 10, lineRight: Math.round(b.querySelector('.line').getBoundingClientRect().right),
          lineFont: getComputedStyle(b.querySelector('.line')).fontSize, pageFont: top ? getComputedStyle(top.querySelector(':scope > .line')).fontSize : null,
          doneRight: Math.round(b.querySelector('button.done').getBoundingClientRect().right), goLeft: b.querySelector('.timer') ? Math.round(b.querySelector('.timer').getBoundingClientRect().left * 10) / 10 : null,
          buttonHeights: [...new Set([...b.querySelectorAll('button')].map((x) => Math.round(x.getBoundingClientRect().height)))],
          amountMid: b.querySelector('input.amount') ? Math.round((b.querySelector('input.amount').getBoundingClientRect().top + b.querySelector('input.amount').getBoundingClientRect().bottom) / 2) : null,
          wordsMid: Math.round((b.querySelector('input.words').getBoundingClientRect().top + b.querySelector('input.words').getBoundingClientRect().bottom) / 2), pageRight: top ? Math.round(top.getBoundingClientRect().right) : null,
          foot: getComputedStyle(document.body).getPropertyValue('--foot-h').trim(),
          caretBottom: caretLine ? Math.round(caretLine.getBoundingClientRect().bottom) : null, barTop: Math.round(r.top),
          focus: ae?.closest('.ProseMirror') ? 'page' : ae?.closest('.habit-bar') ? (ae.name || ae.textContent) : ae?.tagName.toLowerCase() ?? null,
          railBottom: document.querySelector('.day-rail:not([hidden])') ? Math.round(document.querySelector('.day-rail').getBoundingClientRect().bottom) : null }; })()`));
      const press = async (sel: string, words?: string) => {
        const p = await js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => ${JSON.stringify(words ?? null)} === null || x.textContent === ${JSON.stringify(words ?? null)});
          if (!e) return null; const r = e.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
          const top = document.elementFromPoint(x, y); return { x, y, outside: !top, over: top && !e.contains(top) ? top.tagName + '.' + top.className + ' ' + JSON.stringify(r) : null }; })()`);
        if (!p) throw new Error(`habitBar: nothing to press at ${sel} ${words ?? ''}`);
        if (p.outside) throw new Error(`habitBar: ${sel} is outside the window (${p.x}, ${p.y})`);
        if (p.over) throw new Error(`habitBar: ${sel} is under ${p.over}`);
        wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
        wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        await sleep(80);
      };
      if (f.tap) await press(`.habit-bar ${f.tap}`);
      // The app to the back and to the front again: a hidden window never has the system's focus to lose, so its window gets the events it would.
      if (f.away) { await js(`window.dispatchEvent(new Event('blur'))`); await sleep(40); }
      if (f.back) { await js(`window.dispatchEvent(new Event('focus'))`); await sleep(40); }
      if (f.amount !== undefined) {
        await press('.habit-bar input.amount');
        await js(`document.querySelector('.habit-bar input.amount').select()`);
        if (f.amount === '') { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' }); }
        else await wc.insertText(f.amount);
        await sleep(60);
      }
      if (f.words !== undefined) {
        await press('.habit-bar input.words');
        await wc.insertText(f.words);
        await sleep(60);
      }
      if (f.enter || f.escape) {
        if (!(await js(`!!document.activeElement?.closest('.habit-bar')`))) await press('.habit-bar input.words');
        if (!(await js(`!!document.activeElement?.closest('.habit-bar')`))) throw new Error(`habitBar: the press did not reach its box (the focus is on ${await js(`document.activeElement?.tagName + '.' + document.activeElement?.className + ' hasFocus=' + document.hasFocus()`)})`);
        const k = f.enter ? 'Enter' : 'Escape';
        wc.sendInputEvent({ type: 'keyDown', keyCode: k }); wc.sendInputEvent({ type: 'keyUp', keyCode: k });
        await sleep(80);
      }
      if (f.press) await press('.habit-bar button', f.press);
      if (f.press || f.enter || f.escape) { await sleep(200); await settled(); }
      continue;
    }
    if ('habitsSeen' in a) {
      habitViews.push(await js(`(() => ({ ticks: [...document.querySelectorAll('h2')].map((x) => x.dataset.day + ' ' + (x.querySelector('.ticks')?.textContent ?? 0)), form: !!document.querySelector('.habit-form'), caretIn: getSelection()?.anchorNode?.parentElement?.closest('.ProseMirror') ? true : false,
        rows: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => { const l = b.querySelector(':scope > .line'); const c = l.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove());
          const r = l.getBoundingClientRect(); return { text: c.textContent, kind: b.dataset.kind ?? null, tag: l.querySelector('.tag') ? [...l.querySelector('.tag').classList].filter((c) => c !== 'tag' && !c.startsWith('ProseMirror')).join(' ') + ':' + l.querySelector('.tag').textContent : null, count: l.querySelector('.hcount')?.textContent ?? null, time: getComputedStyle(b, '::after').display === 'none' ? null : getComputedStyle(b, '::after').content, log: l.querySelector('.hlog')?.textContent ?? null,
            top: Math.round(r.top), left: Math.round(r.left), h: Math.round(r.height), depth: (() => { let d = 0; for (let e = b.parentElement?.closest('.block'); e; e = e.parentElement?.closest('.block')) d++; return d; })(), unsaved: b.classList.contains('unsaved'), bullet: getComputedStyle(b, '::before').display !== 'none' ? (getComputedStyle(b, '::before').transform === 'none' ? 'dot' : 'tick') : null }; }) }))()`));
      continue;
    }
    if ('point' in a) {
      const at = await js(`(() => { const r = [...document.querySelectorAll('.pane .row[data-item]')].find((x) => x.querySelector('.title')?.textContent === ${JSON.stringify(a.point)});
        const b = r.getBoundingClientRect(); return { x: Math.round(b.left + 80), y: Math.round(b.top + b.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      await sleep(80);
      continue;
    }
    if ('answer' in a) {
      const { title, act, day, words, cancel, hold, by } = a.answer;
      const row = `[...document.querySelectorAll('.pane .row[data-item]')].find((r) => r.querySelector('.title')?.textContent === ${JSON.stringify(title)})`;
      const at = await js(`(() => { const r = ${row}; if (!r) throw new Error('no item ${title.replaceAll("'", '')} on the panel');
        r.scrollIntoView({ block: 'nearest' }); const b = r.getBoundingClientRect(); return { x: Math.round(b.left + 80), y: Math.round(b.top + b.height / 2), h: Math.round(b.height) }; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      await sleep(60);
      const hover = await js(`(() => { const r = ${row}; const shown = (e) => e && e.getBoundingClientRect().width > 0;
        const b = [...r.querySelectorAll('.act')].find((x) => x.dataset.answer === ${JSON.stringify(act)});
        const c = b && b.getBoundingClientRect();
        const last = [...r.querySelectorAll('.act')].filter(shown).at(-1); const g = document.createRange(); if (last) g.selectNodeContents(last);
        const top = [...document.querySelectorAll('.block:not(.stub, .away)')].find((x) => !x.parentElement.closest('.block'));
        return { acts: [...r.querySelectorAll('.act')].filter(shown).map((x) => x.textContent), side: shown(r.querySelector('.side')), h: Math.round(r.getBoundingClientRect().height),
          wordsRight: last ? Math.round(g.getBoundingClientRect().right) : null, pageTimeRight: top ? Math.round(top.getBoundingClientRect().right) : null,
          at: shown(b) ? { x: Math.round(c.left + c.width / 2), y: Math.round(c.top + c.height / 2) } : null }; })()`);
      const rec: Record<string, unknown> = { acts: hover.acts, side: hover.side, moved: hover.h !== at.h, wordsRight: hover.wordsRight, pageTimeRight: hover.pageTimeRight };
      answered.push(rec);
      if (!hover.at) throw new Error(`no ${act} shown on ${title}`);
      wc.sendInputEvent({ type: 'mouseMove', x: hover.at.x, y: hover.at.y });
      wc.sendInputEvent({ type: 'mouseDown', x: hover.at.x, y: hover.at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: hover.at.x, y: hover.at.y, button: 'left', clickCount: 1 });
      await sleep(80);
      const press = async (p: { x: number; y: number }) => {
        wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
        wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
        await sleep(80);
      };
      const key = async (keyCode: string) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); await sleep(80); };
      // The block being written, under the item's row: its tag, its days (晚点办), whether struck (撤回), which has the focus, where its text starts.
      const draftNow = () => js(`(() => { const d = document.querySelector('.pane .draft'); if (!d) return null;
        const head = d.closest('.group').querySelector('.row[data-item]'); const t = d.querySelector('.text').getBoundingClientRect();
        return { tag: d.querySelector('.atag')?.textContent ?? null, placeholder: d.querySelector('.why')?.placeholder ?? null, inPlace: !!d.dataset.id, struck: d.classList.contains('struck'), words: d.querySelector('.words')?.textContent ?? null,
          days: [...d.querySelectorAll('.day')].map((x) => x.textContent), side: d.querySelector('.side')?.textContent ?? null,
          under: head?.dataset.item ?? null, title: head?.querySelector('.title')?.textContent ?? null, focus: d.contains(document.activeElement) ? (document.activeElement === d ? 'block' : document.activeElement.className) : null,
          textLeft: Math.round(t.left), rowLeft: Math.round(document.querySelector('.pane .row:not(.draft) > .text').getBoundingClientRect().left),
          dayAt: [...d.querySelectorAll('.day')].map((x) => { const r = x.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }) }; })()`);
      let draft = await draftNow();
      rec.draft = draft && { tag: draft.tag, placeholder: draft.placeholder, inPlace: draft.inPlace, struck: draft.struck, words: draft.words, days: draft.days, title: draft.title, focus: draft.focus, onGrid: draft.textLeft === draft.rowLeft, side: draft.side };
      if (draft && day !== undefined) {
        if (day !== null) { await press(draft.dayAt[day]!); draft = await draftNow(); rec.dayTaken = draft && { tag: draft.tag, days: draft.days, focus: draft.focus }; }
      }
      if (draft && hold) { if (words) await wc.insertText(words); continue; }
      if (act === 'withdraw') await sleep(250); // at once: nothing to commit
      else if (draft) {
        if (cancel) await key('Escape');
        else {
          if (words) await wc.insertText(words);
          if (by === 'again') { // the same button again: nothing new, then Enter
            await press(hover.at);
            await sleep(250); // past the time a written block takes to drop away
            rec.again = await js(`(() => { const d = document.querySelector('.pane .draft'); return { open: !!d, focus: d?.contains(document.activeElement) ? document.activeElement.className : null }; })()`);
          }
          if (by === 'blur') {
            // A press on the page's last line in sight, below the panel.
            const p = await js(`(() => { const top = document.querySelector('.topbar').getBoundingClientRect().bottom;
              const r = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].map((l) => l.getBoundingClientRect()).filter((b) => b.top > top && b.bottom < innerHeight).at(-1);
              return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()`);
            await press(p);
          } else await key('Return');
          await sleep(250); // it drops away first
        }
      }
      rec.draftOpen = await js(`!!document.querySelector('.pane .draft')`);
      rec.notice = await js(`document.querySelector('.notice')?.textContent ?? ''`); // a refusal shows here for a few seconds
      rec.focused = await js(`document.activeElement?.classList.contains('ProseMirror') ?? false`);
      rec.caretLine = await js(`(() => { const n = getSelection()?.anchorNode; const l = (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.line'); return l ? l.textContent : null; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: 5, y: 600 }); // away
      await settled();
      continue;
    }
    if ('peek' in a) {
      panels.push(await js(`(() => {
        const button = document.querySelector('.topbar .tool.count.itemsbtn');
        const pane = document.querySelector('.topbar > .pane');
        const box = (e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
        // A row: its tag, what its text says (each part), its side; the blocks it sits in apart (aboves).
        const mark = (r) => { const d = r.querySelector('.dot'); return d ? (d.classList.contains('start') ? '○' : '●') : ({ item: '⚑', done: '✓', todo: '□' })[r.querySelector('.glyph').classList[1]] ?? '◔'; };
        const line = (r) => [mark(r), ...[...r.querySelector('.text').children, r.querySelector('.side')].filter(Boolean).map((x) => x.textContent)].join(' | ');
        // An item's thread (its group's ::before): how far it is off its tag's middle (x), and its ends off the tag's bottom and the last dot's middle.
        const mid = (e) => { const b = e.getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, bottom: b.bottom }; };
        const threads = [...pane.querySelectorAll('.group:not(.todos)')].map((g) => {
          const st = getComputedStyle(g, '::before'); if (st.content === 'none') return null;
          const seenDots = [...g.querySelectorAll('.dot')].filter((d) => !d.closest('.more:not(.open)'));
          const b = g.getBoundingClientRect(), tag = mid(g.querySelector('.glyph')), dots = seenDots.map(mid), last = dots[dots.length - 1];
          const x = b.left + parseFloat(st.left) + parseFloat(st.width) / 2, top = b.top + parseFloat(st.top), bottom = b.bottom - parseFloat(st.bottom);
          const f = g.querySelector('.fold'), fm = f && mid(f); // step 25b: the chevrons, on the thread between the first two dots
          return { x: Math.round((x - tag.x) * 10) / 10, dotsX: Math.max(...dots.map((d) => Math.abs(d.x - tag.x))), top: Math.round((top - tag.bottom) * 10) / 10, bottom: Math.round((bottom - last.y) * 10) / 10,
            ...(fm ? { fold: { dx: Math.round((fm.x - tag.x) * 10) / 10, dy: Math.round((fm.y - (dots[0].y + dots[1].y) / 2) * 10) / 10, clear: (() => { const [d0, d1] = seenDots.map((d) => d.getBoundingClientRect()), r = f.getBoundingClientRect(); return r.top >= d0.bottom && r.bottom <= d1.top; })() } } : {}) };
        });
        const top = [...document.querySelectorAll('.block:not(.stub, .away)')].find((b) => !b.parentElement.closest('.block'));
        const first = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > document.querySelector('.topbar').getBoundingClientRect().bottom);
        return {
          button: !button || button.hidden ? '' : [...button.querySelectorAll('.part')].map((x) => [...x.children].map((y) => y.textContent).join(' ')).join(' '),
          buttonBox: !button || button.hidden ? null : box(button),
          next: box(document.querySelector('.topbar .tool.find')),
          pressed: button?.getAttribute('aria-pressed') === 'true',
          topBottom: Math.round(document.querySelector('.topbar').getBoundingClientRect().bottom),
          barBottom: Math.round(document.querySelector('.topbar > .bar').getBoundingClientRect().bottom),
          height: window.innerHeight,
          open: !pane.hidden,
          review: pane.querySelector('.review')?.textContent ?? null, // the review's line (asked for after trying 0.18.3)
          reviewOff: (() => { const r = pane.querySelector('.review'), t = pane.querySelector('.row .side'); if (!r || !t) return null; const g = document.createRange(); g.selectNodeContents(r); return Math.round((g.getBoundingClientRect().right - t.getBoundingClientRect().right) * 10) / 10; })(), // step 40b: on 事项's line, ending where the times end
          sections: [...pane.querySelectorAll('.section')].map((g) => g.dataset.section + (g.querySelector(':scope > .srows.open') ? '' : ' folded')), // step 40b
          found: pane.querySelector('.row.found .title')?.textContent ?? null, // second round of 24 and 25: the row a press on an item's name opened the panel at
          foundIn: (() => { const r = pane.querySelector('.row.found'), l = pane.querySelector('.list'); if (!r) return null; const a = r.getBoundingClientRect(), b = l.getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom; })(),
          ...(() => { const drawn = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return 'rgb(' + d[0] + ', ' + d[1] + ', ' + d[2] + ')'; }; return { paneBg: drawn(getComputedStyle(pane).backgroundColor), pageBg: drawn(getComputedStyle(document.body).backgroundColor) }; })(), // as drawn: mixed in oklch (look-surfaces), a colour reads back as oklch(...)
           paneEdge: getComputedStyle(pane).borderBottomWidth, // step 23's third round: a shade apart, a hairline between
          paneBox: pane.hidden ? null : box(pane),
          tail: (() => { const r = [...pane.querySelectorAll('.row')].pop(); return pane.hidden || !r ? null : Math.round((pane.getBoundingClientRect().bottom - r.getBoundingClientRect().bottom) * 10) / 10; })(), // under its last row, to its bottom edge (asked for after trying 0.18.3: as tall as what it holds)
          scrolls: (() => { const l = pane.querySelector('.list'); return !pane.hidden && l.scrollHeight > l.clientHeight + 1; })(),
          cut: (() => { const at = pane.querySelector('.list').getBoundingClientRect().bottom; return pane.hidden ? [] : [...pane.querySelectorAll('.row, .quote')].filter((r) => { const b = r.getBoundingClientRect(); if (!b.height || r.closest('.more:not(.open), .srows:not(.open)')) return false; const st = getComputedStyle(r), air = (parseFloat(st.lineHeight) - parseFloat(st.fontSize)) / 2; return b.top + air < at && b.bottom - air > at; }).map((r) => r.textContent); })(), // step 53: lines whose letters its edge cuts through (a line is taller than its letters by air, above and below)
          rows: [...pane.querySelectorAll('.row')].filter((r) => !r.closest('.more:not(.open)')).map((r) => (r.classList.contains('gone') ? '~~' : '') + line(r)), // step 25b: not those folded away
          aboves: [...pane.querySelectorAll('.above')].length, // step 25b: none
          quotes: [...pane.querySelectorAll('.quote')].map((q) => q.textContent), // step 25b: where each item stands, under its title
          quoteLines: [...pane.querySelectorAll('.quote')].map((q) => ({ h: Math.round(q.getBoundingClientRect().height), cut: q.classList.contains('cut'), share: Math.round(q.getBoundingClientRect().width / (pane.querySelector('.row > .side').getBoundingClientRect().right - q.getBoundingClientRect().left) * 100) })),
          quoteLefts: [...new Set([...pane.querySelectorAll('.quote')].map((q) => Math.round(q.getBoundingClientRect().left)))],
          folds: [...pane.querySelectorAll('.fold')].map((f) => f.getAttribute('aria-label')),
          marksMid: [...new Set([...pane.querySelectorAll('.row')].map((r) => { const m = r.querySelector('.glyph, .dot').getBoundingClientRect(); return Math.round((m.left + m.right) / 2 * 10) / 10; }))], // step 53: every row's mark, its middle
          bulletMid: (() => { if (!top) return null; const st = getComputedStyle(top, '::before'); return Math.round((top.getBoundingClientRect().left + parseFloat(st.left) + parseFloat(st.width) / 2) * 10) / 10; })(), // the page's bullet's
          threads,
          tagOffMiddle: [...new Set([...pane.querySelectorAll('.row')].map((r) => { const t = r.querySelector('.glyph, .dot').getBoundingClientRect(), x = r.querySelector('.text').getBoundingClientRect(); return Math.round(Math.abs((t.top + t.bottom) / 2 - (x.top + x.bottom) / 2) * 10) / 10; }))],
          lineHeights: [...new Set([...pane.querySelectorAll('.row > .text')].map((t) => Math.round(t.getBoundingClientRect().height)))],
          textLefts: [...new Set([...pane.querySelectorAll('.row > .text')].map((t) => Math.round(t.getBoundingClientRect().left)))],
          sideRights: [...new Set([...pane.querySelectorAll('.row > .side')].map((t) => Math.round(t.getBoundingClientRect().right)))],
          pageTextLeft: top ? Math.round(top.querySelector(':scope > .line').getBoundingClientRect().left) : null,
          pageTimeRight: top ? Math.round(top.getBoundingClientRect().right) : null,
          pageTop: first ? Math.round(first.getBoundingClientRect().top) : null,
          firstLine: first?.textContent ?? null,
          scrollY: Math.round(window.scrollY),
          caretTop: (() => { const n = getSelection()?.anchorNode; const l = (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.line'); return l ? Math.round(l.getBoundingClientRect().top) : null; })(),
          focused: document.activeElement?.classList.contains('ProseMirror') ?? false,
          caretLine: (() => { const n = getSelection()?.anchorNode; return (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.line')?.textContent ?? null; })(),
          actsShown: [...pane.querySelectorAll('.act')].filter((x) => x.getBoundingClientRect().width > 0).length, // step 23: answers showing
        };
      })()`));
      continue;
    }
    if ('clickInstall' in a || 'clickAgent' in a) {
      const button = 'clickAgent' in a ? `.segmented button[data-value="${a.clickAgent}"]` : '.link-button';
      const at = await js(`(() => { const r = document.querySelector(${JSON.stringify('.settings-box .skill ' + button)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(300);
      continue;
    }
    if ('waitImages' in a) {
      for (let t = 0; ; t += 50) {
        const n = await js(`[...document.querySelectorAll('.block > .image img')].filter((i) => i.complete && i.naturalWidth > 0).length`);
        if (n >= a.waitImages) break;
        if (t > 5000) throw new Error(`only ${n} of ${a.waitImages} pictures loaded`);
        await sleep(50);
      }
      continue;
    }
    if ('railHover' in a) {
      const at = await js(`(() => { const b = document.querySelector('.day-rail .ticks').getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      await sleep(300);
      continue;
    }
    if ('railPick' in a) {
      const at = await js(`(() => { const el = document.querySelector('.day-rail button.date[data-day="${a.railPick}"]'); el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(500);
      continue;
    }
    if ('probeFiles' in a) {
      looks.push(await js(`(async () => {
        const good = document.querySelector('.block > .image img').getAttribute('src');
        const name = good.slice('wb-file://img/'.length);
        const urls = {
          good,
          otherHost: 'wb-file://files/' + name,
          inFolder: 'wb-file://img/x/' + name,
          notAHash: 'wb-file://img/' + name.toUpperCase(),
          upAndOut: 'wb-file://img/..%2F' + name,
          database: 'wb-file://img/..%2F..%2Fdb.sqlite',
        };
        const load = (u) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = u; });
        const out = {};
        for (const [k, u] of Object.entries(urls)) out[k] = await load(u);
        return out;
      })()`));
      continue;
    }
    if ('navigate' in a) {
      await js(`location.href = ${JSON.stringify(a.navigate)}`);
      await sleep(300);
      continue;
    }
    if ('serverReload' in a) {
      const before = reloads;
      console.log('SMOKE-RELOAD-PLEASE');
      for (let t = 0; reloads === before; t += 20) { if (t > 10_000) throw new Error(`the page did not reload; it logged: ${JSON.stringify(logs)}`); await sleep(20); }
      while (!(await js(`document.body.dataset.ready === '1'`))) await sleep(20);
      continue;
    }
    if ('scrollTo' in a) {
      // Scroll; note the first line in view and where it is on the screen;
      // once loading is done, where that same line is now.
      const first = await js(`(() => {
        window.scrollTo(0, ${a.scrollTo});
        const line = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > 0);
        return { id: line.parentElement.dataset.blockId, before: line.getBoundingClientRect().top };
      })()`);
      await settled();
      await count();
      const after = await js(`document.querySelector('[data-block-id="${first.id}"] > .line').getBoundingClientRect().top`);
      scrolls.push({ ...first, after });
      continue;
    }
    if ('stepDown' in a) {
      for (let i = 0; i < a.times; i++) {
        const first = await js(`(() => {
          window.scrollBy(0, ${a.stepDown});
          const line = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > 0);
          return line ? { id: line.parentElement.dataset.blockId, before: line.getBoundingClientRect().top } : null;
        })()`);
        await settled();
        await count();
        if (first?.id) {
          const after = await js(`document.querySelector('[data-block-id="${first.id}"] > .line')?.getBoundingClientRect().top ?? null`);
          scrolls.push({ ...first, after: after ?? Number.NaN });
        }
      }
      continue;
    }
    if ('edge' in a) {
      // Scroll to the edge, note the line in view and where it is, wait for
      // loading, check where that line is now; again, until nothing is left to load.
      const flag = a.edge === 'top' ? 'top' : 'bottom';
      let rounds = 0;
      for (; rounds < 400; rounds++) {
        const first = await js(`(() => {
          window.scrollTo(0, ${a.edge === 'top' ? 0 : 'document.documentElement.scrollHeight'});
          const line = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > 0);
          return line ? { id: line.parentElement.dataset.blockId, before: line.getBoundingClientRect().top } : null;
        })()`);
        await settled();
        await count();
        if (first?.id) {
          const after = await js(`document.querySelector('[data-block-id="${first.id}"] > .line')?.getBoundingClientRect().top ?? null`);
          if (after !== null) scrolls.push({ ...first, after });
        }
        const done = await js(`document.body.dataset.${flag} === '1' && Math.abs(window.scrollY - ${a.edge === 'top' ? 0 : 'Math.max(0, document.documentElement.scrollHeight - window.innerHeight)'}) < 2`);
        if (done) break;
      }
      const ends = await js(`(() => { const l = [...document.querySelectorAll('.block:not(.stub, .away) > .line')]; return { first: l[0]?.textContent ?? '', last: l.at(-1)?.textContent ?? '' }; })()`);
      edges.push({ edge: a.edge, rounds, ...ends });
      continue;
    }
    if ('sweep' in a) {
      // At each stop: the blocks the row just below the path sits in (its
      // ancestors on the page), and what the path shows. Every one of those
      // blocks must be in the path. Only stops where that fails are kept.
      // Down, then back up: the path starts each update from the height it had, so both ways count.
      const max = await js(`document.documentElement.scrollHeight - window.innerHeight`);
      const ys: number[] = [];
      for (let y = 0; y <= max; y += a.sweep) ys.push(y);
      for (const y of [...ys, ...ys.toReversed()]) {
        await js(`window.scrollTo(0, ${y})`);
        await sleep(40); // the path updates on the next frame
        const stop = await js(`(() => {
          const pathEl = document.querySelector('.path');
          // The page shows from below the window's top bar (step 18c), and below the path when it has anything.
          const below = Math.max(pathEl.getBoundingClientRect().bottom, document.querySelector('.topbar').getBoundingClientRect().bottom);
          // The first row with half a pixel showing, as path.ts takes it (lines can sit a fraction of a pixel off).
          const line = [...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > below + 0.5);
          const around = [];
          for (let b = line?.parentElement.parentElement.closest('.block'); b; b = b.parentElement.closest('.block')) around.unshift(b.querySelector(':scope > .line').textContent);
          const path = [...pathEl.querySelectorAll('.crumb')].map((c) => c.textContent);
          return { y: ${y}, row: line?.textContent ?? null, around, path };
        })()`);
        if (!(stop.around as string[]).every((t, i) => stop.path[i] === t)) misses.push(stop);
        stops++;
      }
      continue;
    }
    if ('clipboard' in a) {
      if (a.html === undefined) await clipboard.writeText(a.clipboard);
      else await clipboard.write([new ClipboardItem({ 'text/plain': a.clipboard, 'text/html': a.html })]);
      continue;
    }
    if ('tap' in a) {
      for (let t = Date.now(); Date.now() - t < 2000 && await js(`!!document.querySelector('.pane.sliding')`);) await sleep(20);
      const p = await js(`(() => { const e = document.querySelectorAll(${JSON.stringify(a.tap)})[${a.k ?? 0}]; if (!e) return null; const r = e.getBoundingClientRect();
        return { x: Math.round(${a.dx === undefined ? 'r.left + r.width / 2' : `r.left + ${a.dx}`}), y: Math.round(r.top + Math.min(12, r.height / 2)) }; })()`);
      if (!p) throw new Error(`nothing to tap for ${a.tap}`);
      wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      await sleep(30);
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await sleep(250);
      for (let t = Date.now(); Date.now() - t < 2000 && await js(`!!document.querySelector('.pane.sliding')`);) await sleep(20);
      continue;
    }
    if ('tapReloads' in a) {
      const before = reloads;
      await js(`(() => { const e = document.querySelector(${JSON.stringify(a.tapReloads)}); if (!e) throw new Error('nothing to tap for ' + ${JSON.stringify(a.tapReloads)}); e.click(); })()`);
      for (let t = 0; reloads === before; t += 20) { if (t > 10_000) throw new Error('the page did not load again'); await sleep(20); }
      while (!(await js(`document.body.dataset.ready === '1'`).catch(() => false))) await sleep(20);
      await sleep(100); // what it was left to do (open the settings), and what those read
      continue;
    }
    if ('size' in a) {
      win.setContentSize(...a.size);
      await sleep(200);
      await settled();
      continue;
    }
    if ('read' in a) {
      reads.push(await js(a.read));
      continue;
    }
    if ('wait' in a) {
      await sleep(a.wait);
      continue;
    }
    if ('blur' in a) {
      await js(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await sleep(60);
      continue;
    }
    if ('press' in a) {
      for (const ch of a.press) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
        wc.sendInputEvent({ type: 'char', keyCode: ch });
        wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
        await sleep(30);
      }
      await sleep(60);
      continue;
    }
    if ('shot' in a) {
      nativeTheme.themeSource = a.theme ?? 'light';
      await sleep(250);
      writeFileSync(a.shot, (await win.webContents.capturePage()).toPNG());
      continue;
    }
    if ('clickBlank' in a) {
      const p = await js(`(() => { const r = document.querySelector('.ProseMirror').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom) + 60, h: innerHeight }; })()`);
      if (p.y + (a.drag ?? 0) >= p.h) throw new Error('no blank in sight under the last line');
      wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      if (a.drag) wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y + a.drag, button: 'left' } as Electron.MouseInputEvent);
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y + (a.drag ?? 0), button: 'left', clickCount: 1 });
      await sleep(80);
      continue;
    }
    if ('pressBullet' in a) {
      const p = await js(`(() => {
        const b = document.querySelectorAll('.block:not(.stub, .away)')[${a.pressBullet}];
        const r = b.querySelector(':scope > .line').getBoundingClientRect();
        return { x: Math.round(r.left - 0.75 * parseFloat(getComputedStyle(b).fontSize)), y: Math.round(r.top + 0.8 * parseFloat(getComputedStyle(b).fontSize)) }; // the bullet's centre
      })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await sleep(60);
      continue;
    }
    if ('drag' in a) {
      const d = a.drag;
      const ids = await js(`[...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => b.dataset.blockId)`);
      const handle = await js(`(() => {
        const b = document.querySelectorAll('.block:not(.stub, .away)')[${d.from}];
        const line = b.querySelector(':scope > .line');
        line.scrollIntoView({ block: 'center' });
        const r = line.getBoundingClientRect();
        return { x: Math.round(r.left - 0.75 * parseFloat(getComputedStyle(b).fontSize)), y: Math.round(r.top + 0.8 * parseFloat(getComputedStyle(b).fontSize)) }; // the bullet's centre
      })()`);
      const held = ['leftbuttondown'] as ('leftbuttondown')[];
      wc.sendInputEvent({ type: 'mouseMove', x: handle.x, y: handle.y });
      wc.sendInputEvent({ type: 'mouseDown', x: handle.x, y: handle.y, button: 'left', clickCount: 1 });
      await sleep(30);
      wc.sendInputEvent({ type: 'mouseMove', x: handle.x + 3, y: handle.y + 8, modifiers: held });
      await sleep(30);
      if (d.viaTop) {
        wc.sendInputEvent({ type: 'mouseMove', x: handle.x + 40, y: 2, modifiers: held });
        await sleep(d.viaTop);
      }
      const target = await js(`(() => {
        const to = ${JSON.stringify(d.to)};
        const b = typeof to === 'string'
          ? [...document.querySelectorAll('.block:not(.stub, .away)')].find((x) => x.querySelector(':scope > .line').textContent === to)
          : document.querySelector('[data-block-id="' + ${JSON.stringify(ids)}[to] + '"]');
        if (!b) throw new Error('drag target ' + to + ' is not on the page');
        const r = b.querySelector(':scope > .line').getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) throw new Error('drag target row ${d.to} is not on the screen');
        const where = ${JSON.stringify(d.where)};
        return { x: Math.round(r.left + (where === 'child' ? 80 : 4)), y: Math.round(where === 'before' ? r.top + 4 : r.bottom - 4) };
      })()`);
      for (let k = 1; k <= 4; k++) { // a few steps on the way, as a hand would
        wc.sendInputEvent({ type: 'mouseMove', x: Math.round(handle.x + ((target.x - handle.x) * k) / 4), y: Math.round(handle.y + 8 + ((target.y - handle.y - 8) * k) / 4), modifiers: held });
        await sleep(20);
      }
      await sleep(40);
      if (d.cancel) { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await sleep(30); }
      wc.sendInputEvent({ type: 'mouseUp', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      await sleep(80);
      continue;
    }
    if ('measure' in a) {
      lefts.push(await js(`({ left: document.querySelector('main').getBoundingClientRect().left, scrollbar: window.innerWidth - document.documentElement.clientWidth })`));
      continue;
    }
    if ('toggle' in a) {
      // The triangle shows only while the pointer is on the line: move there
      // first, then onto the triangle (left of the bullet), then click.
      const at = await js(`(() => {
        const b = document.querySelectorAll('.block:not(.stub, .away)')[${a.toggle}];
        b.querySelector(':scope > .line').scrollIntoView({ block: 'center' });
        const l = b.querySelector(':scope > .line').getBoundingClientRect();
        const t = b.querySelector(':scope > .toggle');
        if (!t) throw new Error('no fold triangle on row ${a.toggle}');
        const r = t.getBoundingClientRect();
        return { lx: Math.round(l.left + 10), ly: Math.round(l.top + l.height / 2), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: at.lx, y: at.ly });
      await sleep(30);
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y });
      await sleep(30);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await settled();
      continue;
    }
    if ('selectText' in a) {
      const { row, from, to } = a.selectText;
      // The window points of characters `from` and `to` of the row's line (marks split its text into several nodes).
      const p = await js(`(() => {
        const line = document.querySelectorAll('.block:not(.stub, .away)')[${row}].querySelector(':scope > .line');
        line.scrollIntoView({ block: 'center' });
        const point = (i) => {
          const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            if (i <= n.length) {
              const r = document.createRange();
              r.setStart(n, Math.min(i, n.length - 1)); r.setEnd(n, Math.min(i, n.length - 1) + 1);
              const b = r.getBoundingClientRect();
              return { x: Math.round(i < n.length ? b.left + 1 : b.right - 1), y: Math.round(b.top + b.height / 2) };
            }
            i -= n.length;
          }
          throw new Error('row ${row} has no character ' + i);
        };
        return { a: point(${from}), b: point(${to}) };
      })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: p.a.x, y: p.a.y });
      wc.sendInputEvent({ type: 'mouseDown', x: p.a.x, y: p.a.y, button: 'left', clickCount: 1 });
      await sleep(30);
      for (let k = 1; k <= 4; k++) {
        wc.sendInputEvent({ type: 'mouseMove', x: Math.round(p.a.x + ((p.b.x - p.a.x) * k) / 4), y: Math.round(p.a.y + ((p.b.y - p.a.y) * k) / 4), modifiers: ['leftbuttondown'] });
        await sleep(30);
      }
      bars.push({ whilePressed: await js(`!document.querySelector('.format-bar').hidden`) }); // must not show before the release
      wc.sendInputEvent({ type: 'mouseUp', x: p.b.x, y: p.b.y, button: 'left', clickCount: 1 });
      await sleep(100); // the bar shows on the next frame
      continue;
    }
    if ('bar' in a) {
      const p = await js(`(() => {
        const bar = document.querySelector('.format-bar');
        if (bar.hidden) throw new Error('no format bar to press ${a.bar} on');
        const r = bar.querySelector('[data-act="${a.bar}"]').getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      await sleep(30);
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await sleep(100);
      continue;
    }
    if ('snapBar' in a) {
      bars.push(await js(`(() => {
        const bar = document.querySelector('.format-bar');
        const s = getSelection();
        const sel = s.rangeCount ? s.getRangeAt(0).getBoundingClientRect() : null;
        const r = bar.getBoundingClientRect();
        const marks = (q) => [...bar.querySelectorAll(q)].filter((b) => b.dataset.mark).map((b) => b.dataset.mark); // the format buttons; the others: acts
        const acts = (q) => [...bar.querySelectorAll(q)].filter((b) => !b.dataset.mark).map((b) => b.dataset.act);
        return {
          shown: !bar.hidden, side: bar.dataset.side ?? null,
          pressed: marks('[aria-pressed="true"]'), disabled: marks(':disabled'),
          selected: s.toString(),
          focused: document.activeElement?.classList.contains('ProseMirror') ?? false,
          // Clear of the selected words, on the side it says, and over them.
          clear: !!sel && (bar.dataset.side === 'above' ? r.bottom <= sel.top : r.top >= sel.bottom),
          centred: !!sel && Math.abs((r.left + r.right) / 2 - (sel.left + sel.right) / 2) < 2,
          inWindow: r.top >= 0 && r.bottom <= innerHeight,
          underPath: r.top < (document.querySelector('.path')?.getBoundingClientRect().bottom ?? 0),
        };
      })()`));
      continue;
    }
    if ('rowTop' in a) {
      await js(`(() => {
        const line = [...document.querySelectorAll('.block:not(.stub, .away)')].at(${a.rowTop.row}).querySelector(':scope > .line'); // -1: the last
        window.scrollBy(0, line.getBoundingClientRect().top - ${a.rowTop.y});
        // Chromium sends scroll events on animation frames, which a hidden
        // window may not run (Linux): send the one a person's scroll would.
        window.dispatchEvent(new Event('scroll'));
      })()`);
      await settled();
      await sleep(60);
      continue;
    }
    if ('check' in a) {
      const at = await js(`(() => {
        const b = document.querySelectorAll('.block:not(.stub, .away)')[${a.check}];
        b.querySelector(':scope > .line').scrollIntoView({ block: 'center' });
        const c = b.querySelector(':scope > .check');
        if (!c) throw new Error('no to-do box on row ${a.check}');
        const r = c.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      await sleep(60);
      continue;
    }
    if ('clickRef' in a || 'clickLink' in a || 'clickCited' in a || 'pick' in a) {
      // Where to click: the middle of the thing, scrolled into view. A row is
      // its index among the rows, or the row whose line has this text.
      const find = 'clickRef' in a ? { row: a.clickRef.row, sel: '.ref', k: a.clickRef.k ?? 0 }
        : 'clickLink' in a ? { row: a.clickLink.row, sel: 'a', k: a.clickLink.k ?? 0 }
        : 'clickCited' in a ? { row: a.clickCited, sel: ':scope > .cited', k: 0 }
        : { row: null, sel: '.picker:not([hidden]) .item', k: a.pick };
      const at = await js(`(() => {
        const want = ${JSON.stringify(find)};
        const rows = [...document.querySelectorAll('.block:not(.stub, .away)')];
        const b = want.row === null ? document : typeof want.row === 'number' ? rows[want.row] : rows.find((x) => x.querySelector(':scope > .line').textContent === want.row);
        if (!b) throw new Error('no row ' + want.row);
        const scope = want.row === null || want.sel.startsWith(':scope') ? b : b.querySelector(':scope > .line');
        const el = scope.querySelectorAll(want.sel)[want.k];
        if (!el) throw new Error('nothing to click: ' + want.sel + ' #' + want.k + ' in row ' + want.row);
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      const mod = process.platform === 'darwin' ? 'meta' : 'control';
      const modifiers = 'clickLink' in a && a.clickLink.meta ? [mod as 'meta' | 'control'] : [];
      wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y, modifiers });
      wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1, modifiers });
      await sleep(150);
      await settled();
      continue;
    }
    if ('externalFold' in a) {
      const s = new Store(process.env.WASTEBOOK_DB!);
      s.fold(pageBefore(s, null, 1_000_000).rows[a.externalFold]!.id, true);
      s.close();
      continue;
    }
    if ('external' in a) {
      const s = new Store(process.env.WASTEBOOK_DB!);
      const target = pageBefore(s, null, 1_000_000).rows[a.external.block]!;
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
        const line = [...document.querySelectorAll('.block:not(.stub, .away)')].at(${a.caret}).querySelector(':scope > .line');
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
        const line = [...document.querySelectorAll('.block:not(.stub, .away)')].at(${a.caret}).querySelector(':scope > .line');
        // The first text you can type into: not a tag drawn in the line (step 19).
        const textNode = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('[contenteditable=false]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT }).nextNode();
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
      // `meta` is ⌘ on macOS. Elsewhere the editor's Mod- keys and the menu's
      // CmdOrCtrl are Ctrl, so send that: then the window tests also run on
      // Linux (under a virtual display) and mean the same thing there. Not
      // for ⌘V / ⌘⇧V: there Chromium pastes on Ctrl+V by itself, and the
      // menu's paste below would paste a second time.
      const mod = process.platform === 'darwin' || a.key === 'v' ? 'meta' : 'control';
      const modifiers = [a.meta && mod, a.shift && 'shift', a.alt && 'alt'].filter((m): m is 'meta' | 'control' | 'shift' | 'alt' => typeof m === 'string');
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      // Scripted keys never reach the app menu, which is what carries out
      // ⌘C, ⌘V and ⌘⇧V in Electron. So: after the page has had the key, find the
      // menu item the shortcut belongs to and do what its role does. (On
      // macOS the system does that for a real key; item.click() does nothing.)
      if ((a.key === 'v' || a.key === 'c') && a.meta) {
        const want = accel(modifiers, a.key);
        const item = items(Menu.getApplicationMenu()).find((i) => i.accelerator && accel(i.accelerator.split('+'), '') === want);
        const roles: Record<string, () => void> = { copy: () => wc.copy(), paste: () => wc.paste(), pasteandmatchstyle: () => wc.pasteAndMatchStyle() };
        const run = item?.role ? roles[item.role.toLowerCase()] : undefined;
        if (!run) throw new Error(`no clipboard menu item for ${want} (found ${item?.label ?? 'none'})`);
        await sleep(30);
        run();
        await sleep(30);
      }
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    }
    await sleep(60); // let the editor read the selection / handle the key
  }

  // Step 24: a line's words without the item tags drawn at its end (follow.ts): those are read apart (ends).
  const seen = await js(`(() => { const lt = (l) => l ? l.textContent : l; return ({
    days: [...document.querySelectorAll('h2')].map((h) => h.dataset.day), // YYYY-MM-DD; the header reads 12月5日 周六 (step 18c)
    rows: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => {
      let depth = 0;
      for (let p = b.parentElement; p; p = p.parentElement) if (p.classList.contains('block')) depth++;
      const struck = (e) => e && getComputedStyle(e).textDecorationLine.includes('line-through');
      const line = b.querySelector(':scope > .line');
      // Step 23: an answer taken back: its words and its tag struck through, as drawn (only said when so).
      return { depth, id: b.dataset.blockId || null, time: b.dataset.time || '', text: lt(line), unsaved: b.classList.contains('unsaved'),
        ...(struck(line) && struck(line.querySelector('.tag')) ? { struck: true } : {}) };
    }),
    stubs: [...document.querySelectorAll('.stub')].map((b) => b.dataset.blockId),
    // Each row's line with its marks as Markdown would write them (step 16d), read from the tags the page draws.
    marked: [...document.querySelectorAll('.block:not(.stub, .away) > .line')].map((line) => {
      const wrap = { STRONG: '**', EM: '*', S: '~~', CODE: '\u0060' };
      const walk = (n) => n.nodeType === 3 ? n.textContent : [...n.childNodes].map(walk).join('');
      const out = (n) => n.nodeType === 3 ? n.textContent : (wrap[n.tagName] ?? '') + [...n.childNodes].map(out).join('') + (wrap[n.tagName] ?? '');
      return [...line.childNodes].map(out).join('');
    }),
    // Each row's kind as Markdown would start it (step 16c), from what the page draws: the block's data-kind, and the box in front of a to-do.
    types: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => {
      const k = b.dataset.kind;
      if (k === 'heading') return '#'.repeat(Number(b.dataset.level)) + ' ';
      if (k === 'todo') return b.querySelector(':scope > .check')?.getAttribute('aria-checked') === 'true' ? '[x] ' : '[ ] ';
      if (k === 'item' || k === 'response') return '{' + (b.querySelector(':scope > .line > .tag')?.textContent ?? '') + '} '; // step 19: the tag drawn in front
      return k === 'quote' ? '> ' : '';
    }),
    // Each row's line height in px (step 19: a tag in front must not make a line taller).
    lineHeights: [...document.querySelectorAll('.block:not(.stub, .away) > .line')].map((l) => Math.round(l.getBoundingClientRect().height)),
    editing: [...document.querySelectorAll('.line.editing')].map((l) => lt(l)), // the lines drawn as being edited
    // Where each row's line starts, in em, from where a top-level line starts:
    // every level is 1.5em further in (drag.ts draws its drop line by that).
    indents: (() => {
      const lines = [...document.querySelectorAll('.block:not(.stub, .away) > .line')];
      const em = parseFloat(getComputedStyle(document.querySelector('.ProseMirror')).fontSize);
      const top = lines.find((l) => !l.parentElement.parentElement.closest('.block'));
      return top ? lines.map((l) => Math.round(((l.getBoundingClientRect().left - top.getBoundingClientRect().left) / em) * 100) / 100) : [];
    })(),
    folded: [...document.querySelectorAll('.block[data-folded]')].map((b) => {
      const line = b.querySelector(':scope > .line');
      return { text: lt(line), holds: b.querySelectorAll('.block').length };
    }),
    // Every bullet on the page: what it is (folded; open: holds blocks; leaf)
    // and whether it has a ring (folded, or the pointer is on it).
    bullets: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => ({
      text: lt(b.querySelector(':scope > .line')),
      kind: b.hasAttribute('data-folded') ? 'folded' : b.querySelector(':scope > .block') ? 'open' : 'leaf',
      ring: getComputedStyle(b, '::before').boxShadow !== 'none',
    })),
    // Every fold triangle: whose it is, which way it points, whether it is
    // visible now (the pointer is wherever the last action left it), and
    // whether it sits left of the bullet (left of where the line starts, by more than the bullet column).
    toggles: [...document.querySelectorAll('.block > .toggle')].map((t) => {
      const line = t.parentElement.querySelector(':scope > .line').getBoundingClientRect();
      const r = t.getBoundingClientRect();
      return { text: lt(t.parentElement.querySelector(':scope > .line')), state: t.dataset.state, shown: getComputedStyle(t).opacity === '1', left: r.right < line.left - 0.75 * parseFloat(getComputedStyle(t).fontSize) };
    }),
    path: [...document.querySelectorAll('.path > .crumb')].map((c) => ({ depth: Number(c.dataset.depth), time: c.dataset.time, text: c.textContent })),
    pathBottom: document.querySelector('.path')?.getBoundingClientRect().bottom ?? 0,
    pathTop: document.querySelector('.path')?.getBoundingClientRect().top ?? 0,
    topEdge: document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0,
    // The first line whose bottom is below the path: the row you are reading at the top of the window.
    topRow: (() => { const y = document.querySelector('.path')?.getBoundingClientRect().bottom ?? 0;
      return lt([...document.querySelectorAll('.block:not(.stub, .away) > .line')].find((l) => l.getBoundingClientRect().bottom > y)) ?? null; })(),
    images: document.querySelectorAll('img').length,
    // Step 17: per row, the words each reference shows (struck: '~~' around
    // them), the address of each link, and how many blocks refer to it; the
    // box that is open, if any: its items' words, or its hint.
    refs: [...document.querySelectorAll('.block:not(.stub, .away) > .line')].map((l) => [...l.querySelectorAll('.ref')].map((r) => (r.classList.contains('gone') ? '~~' + r.textContent + '~~' : r.textContent))),
    links: [...document.querySelectorAll('.block:not(.stub, .away) > .line')].map((l) => [...l.querySelectorAll('a')].map((x) => x.getAttribute('href'))),
    cited: [...document.querySelectorAll('.block:not(.stub, .away)')].map((b) => b.querySelector(':scope > .cited')?.textContent ?? ''),
    picker: (() => { const p = document.querySelector('.picker:not([hidden])'); return p ? [...p.querySelectorAll('.words, .hint')].map((x) => x.textContent) : null; })(),
    // The / menu, if open: its items' names and which one is chosen.
    slash: (() => { const m = document.querySelector('.picker.slash:not([hidden])'); if (!m) return null;
      const items = [...m.querySelectorAll('.item')]; return { items: items.map((x) => x.querySelector('.name').textContent), chosen: items.findIndex((x) => x.classList.contains('chosen')) }; })(),
    focused: document.activeElement?.classList.contains('ProseMirror') ?? false,
    // Step 18: the search box, if open: what is typed in it, its items' words (or its hint), which one is chosen, the path of each.
    search: (() => { const b = document.querySelector('.search-box:not([hidden])'); if (!b) return null;
      return { value: b.querySelector('input').value, focused: document.activeElement === b.querySelector('input'),
        items: [...b.querySelectorAll('.words, .hint')].map((x) => x.textContent), chosen: [...b.querySelectorAll('.item')].findIndex((x) => x.classList.contains('chosen')),
        where: [...b.querySelectorAll('.item')].map((x) => x.querySelector('.where')?.textContent ?? '') }; })(),
    selection: (() => {
      const node = document.querySelector('.ProseMirror-selectednode');
      if (node) return { block: node.querySelector(':scope > .line').textContent };
      return { text: getSelection()?.toString() ?? '' };
    })(),
    scrollY: window.scrollY,
    atBottom: Math.abs(window.scrollY + window.innerHeight - document.documentElement.scrollHeight) < 2,
    notice: document.querySelector('.notice')?.textContent ?? '',
    page: { require: typeof require, process: typeof process, api: Object.keys(window.wastebook) },
    // Step 24: each block's item mark (the way back: second round, at the
    // line's right end; whether the words keep clear of it); an item block's
    // second line, which step 25b took away (noted, if one is there).
    ends: [...document.querySelectorAll('.block:not(.stub, .away)')].flatMap((b) => {
      const line = b.querySelector(':scope > .line');
      const m = b.querySelector(':scope > .imark');
      const story = b.querySelector(':scope > .story');
      if (!m && !story) return [];
      const words = document.createRange(); words.selectNodeContents(line);
      const mark = m && { n: m.querySelector('.n')?.textContent ?? '', title: m.getAttribute('aria-label'), closed: m.classList.contains('closed'), h: Math.round(m.getBoundingClientRect().height),
        clear: [...words.getClientRects()].every((r) => r.right <= m.getBoundingClientRect().left || r.top >= m.getBoundingClientRect().bottom) };
      return [{ text: lt(line), ...(mark ? { mark } : {}), ...(story ? { story: story.textContent } : {}) }];
    }),
  }); })()`);
  // Step 18c: the settings file, the image files, and the time zone in the database.
  const dbDir = dirname(process.env.WASTEBOOK_DB!);
  const files = existsSync(join(dbDir, 'files')) ? readdirSync(join(dbDir, 'files')) : [];
  const settingsFile = existsSync(join(dbDir, 'settings.json')) ? JSON.parse(readFileSync(join(dbDir, 'settings.json'), 'utf8')) : null;
  const zone = (() => { const st = new Store(process.env.WASTEBOOK_DB!); try { return st.timeZone(); } finally { st.close(); } })();
  // Quit only once it is all written: a pipe is written to later on macOS, and
  // quitting at once cut a long line short when the reader was busy.
  process.stdout.write('SMOKE ' + JSON.stringify({ ...seen, reads, askedErase, regions, looks, panels, answered, menus, cards, forms, habitViews, habitBars, raised, nudges: nudgeRows(process.env.WASTEBOOK_DB!), panelHabits, panelSections, habitFolds, foldDots, folds, slides, files, settingsFile, zone, opened, bars, focusedAtOpen, scrolls, lefts, sweep: { stops, misses }, maxBlocks, edges, url, urlAtEnd: wc.getURL(), reloads, logs, db: dbView(process.env.WASTEBOOK_DB!) }) + '\n', () => app.quit());
}).catch((e: Error) => {
  console.error(`SMOKE-FAILED ${e.message}`);
  app.exit(1);
});
