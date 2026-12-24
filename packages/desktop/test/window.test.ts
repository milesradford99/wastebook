import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, handIn, handInPlan, lastLseq, plainText, text, uuidv7, respond, comment, markHabit, type HandIn } from '@wastebook/core';
import { runWb } from './run-wb.ts';
import { writeDemo } from '../demo-notes.ts';

// These open the real Electron window on a scratch database and act on it
// like a person: real key events, real typed text. Electron needs a screen:
// on Linux without one (CI) they are skipped.
const skip = process.platform === 'linux' && !process.env.DISPLAY ? 'no display' : false;

type Row = { depth: number; id: string | null; time: string; text: string; unsaved: boolean; struck?: true };
type Peek = { paneBg: string; pageBg: string; paneEdge: string; button: string; buttonBox: Box | null; next: Box; pressed: boolean; topBottom: number; barBottom: number; height: number; open: boolean; paneBox: Box | null; rows: string[]; aboves: number; quotes: string[]; quoteLefts: number[]; quoteLines: { h: number; cut: boolean; share: number }[]; folds: string[]; marksMid: number[]; bulletMid: number | null; tagOffMiddle: number[]; threads: ({ x: number; dotsX: number; top: number; bottom: number; fold?: { dx: number; dy: number; clear: boolean } } | null)[]; lineHeights: number[]; textLefts: number[]; sideRights: number[]; pageTextLeft: number | null; pageTimeRight: number | null; pageTop: number | null; firstLine: string | null; scrollY: number; caretTop: number | null; focused: boolean; caretLine: string | null; actsShown: number };
type Box = { top: number; bottom: number; left: number; right: number };
type Crumb = { depth: number; time: string; text: string };
type Bar = { whilePressed?: boolean; shown?: boolean; side?: 'above' | 'below' | null; pressed?: string[]; disabled?: string[]; selected?: string; focused?: boolean; clear?: boolean; centred?: boolean; inWindow?: boolean; underPath?: boolean };
type Seen = { bars: Bar[]; days: string[]; rows: Row[]; types: string[]; lineHeights: number[]; marked: string[]; stubs: string[]; editing: string[]; indents: number[]; folded: { text: string; holds: number }[]; bullets: { text: string; kind: 'folded' | 'open' | 'leaf'; ring: boolean }[]; toggles: { text: string; state: 'open' | 'closed'; shown: boolean; left: boolean }[]; path: Crumb[]; pathBottom: number; pathTop: number; topEdge: number; topRow: string | null; images: number; scrollY: number; atBottom: boolean; notice: string;
  focusedAtOpen: boolean; page: { require: string; process: string; api: string[] };
  scrolls: { id: string; before: number; after: number }[];
  sweep: { stops: number; misses: unknown[] };
  maxBlocks: number; edges: { edge: string; rounds: number; first: string; last: string }[];
  focused: boolean; selection: { block?: string; text?: string }; // per sweep action: stops where the path left out a block the row below it sits in // per scrollTo action: a line's place on screen, before and after loading
  url: string; urlAtEnd: string; reloads: number; logs: string[]; // where the page came from (and was at the end); how many times it reloaded; what it logged
  lefts: { left: number; scrollbar: number }[]; // per measure action: where the page's column starts, and how wide the scrollbar is
  refs: string[][]; links: (string | null)[][]; cited: string[]; picker: string[] | null; slash: { items: string[]; chosen: number } | null; opened: string[];
  search: { value: string; focused: boolean; items: string[]; chosen: number; where: string[] } | null; // step 18 // step 17: what references show, link addresses, how many refer to each row, the open box, links opened
  panels: Peek[]; // step 22
  answered: unknown[]; // step 23: what each answer action saw
  db: string[] }; // the database, read by a second connection just before the window closes

let built = process.env.WASTEBOOK_BUILT === '1'; // the page is built already: several runs of this file at once, each some of its tests
async function open(db: string, actions: unknown[] = [], lateSaves = 0, nudges?: object): Promise<Seen> {
  if (!built) {
    const { build } = await import('vite'); // the page the window loads is Vite's output
    await build({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), logLevel: 'warn' });
    built = true;
  }
  const electron = createRequire(import.meta.url)('electron') as string; // the path to the Electron binary
  const smoke = fileURLToPath(new URL('./smoke-main.ts', import.meta.url));
  const out = execFileSync(electron, [smoke], {
    env: { ...process.env, WASTEBOOK_DB: db, WASTEBOOK_ACTIONS: JSON.stringify(actions), WASTEBOOK_LATE_SAVES: String(lateSaves), ...(nudges ? { WASTEBOOK_NUDGES: JSON.stringify(nudges) } : {}) },
    encoding: 'utf8',
    timeout: 30_000,
  });
  const line = out.split('\n').find((l) => l.startsWith('SMOKE '));
  assert.ok(line, `no SMOKE line in output:\n${out}`);
  return JSON.parse(line.slice('SMOKE '.length)) as Seen;
}

function scratch(): { db: string; store: Store } {
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'window.db');
  return { db, store: new Store(db) };
}
const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
const view = (rows: Row[]) => rows.map((r) => '  '.repeat(r.depth) + r.text);
// The page's sizes, named once: a change of look changes them here, not in every test.
// Elsewhere, compare one thing on the screen with another (equal, within 1px), not with a number.
const LINE = 24; // a line of the page, and a row of the panel
const BAR = 38; // the top bar's bottom edge

test('the window shows the bottom of the page in an editor, nested, and the page cannot reach Node', { skip }, async () => {
  const { db, store } = scratch();
  // Enough earlier lines that the window has to scroll to show the bottom.
  for (let i = 0; i < 40; i++) store.add(text(`前一天的第 ${i} 句`), { now: at(4, 8, i) });
  const a = store.add(text('给 Codex 账号派了重构任务，等结果'), { now: at(5, 21, 30) });
  const a1 = store.add(text('补一句：先给它看 ADR 0001'), { parent: a.id, now: at(5, 21, 31) });
  const h = store.add(text('<img src=x onerror=alert(1)> 这句里有 HTML'), { now: at(6, 9, 5) });
  store.close();

  const seen = await open(db);
  assert.deepEqual(seen.days, ['2026-12-04', '2026-12-05', '2026-12-06'], 'a header for each day');
  assert.equal(seen.rows.length, 43);
  assert.deepEqual(seen.rows.slice(-3), [
    { depth: 0, id: a.id, time: '21:30', text: '给 Codex 账号派了重构任务，等结果', unsaved: false },
    { depth: 1, id: a1.id, time: '21:31', text: '补一句：先给它看 ADR 0001', unsaved: false },
    { depth: 0, id: h.id, time: '09:05', text: '<img src=x onerror=alert(1)> 这句里有 HTML', unsaved: false },
  ]);
  assert.equal(seen.images, 0, 'text is shown as text, never parsed as HTML');
  assert.ok(seen.scrollY > 0, 'the page is taller than the window');
  assert.equal(seen.atBottom, true, 'opens at the bottom, where you left off');
  assert.equal(seen.focusedAtOpen, true, 'ready to type at once');
  assert.equal(seen.notice, '', 'nothing to warn about');
  assert.deepEqual(seen.page, { require: 'undefined', process: 'undefined', api: ['before', 'after', 'save', 'saveNow', 'settle', 'fold', 'openLink', 'targets', 'search', 'referrers', 'counts', 'around', 'settings', 'setSettings', 'putImage', 'days', 'deleted', 'restore', 'erase', 'exportNotes', 'skill', 'installSkill', 'panel', 'onPanel', 'answer', 'titles', 'withdraw', 'act', 'items', 'stories', 'followUps', 'item', 'habits', 'setHabit', 'day', 'onPlan', 'sayOnDay', 'habitBar', 'doneHabit', 'onNudge', 'answerNudge', 'onSettings', 'onCommand', 'onInsertImage'] });
});

test('typing goes into the line; Enter at the end starts a new block below', { skip }, async () => {
  const { db, store } = scratch();
  const a = store.add(text('早上'), { now: at(6, 8, 0) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' }, { type: '开了个会' },
    { key: 'Enter' }, { type: '下午写测试' },
  ]);
  assert.deepEqual(view(seen.rows), ['早上开了个会', '下午写测试']);
  assert.equal(seen.rows[0]!.id, a.id, 'the line you typed into is still the same block');
  assert.notEqual(seen.rows[1]!.id, a.id, 'the new block is a different block');
});

test('step 25c: a click on the blank under the last line starts a block at the end, once; a press that does something else starts none', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('父'), { now: at(6, 8, 0) });
  store.add(text('子'), { parent: p.id, now: at(6, 8, 1) });
  store.close();
  const lines = ['父', '  子'];
  const seen = await open(db, [{ caret: 0, at: 'end' }, { clickBlank: true }, { type: '新的一句' }, { wait: 700 }, { clickBlank: true }, { clickBlank: true }, { wait: 700 }]);
  assert.deepEqual(view(seen.rows), [...lines, '新的一句', ''], 'at the top level; clicked twice, one empty block');
  assert.equal(seen.focused, true);
  assert.deepEqual(seen.editing, [''], 'the caret is in it');
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
  // Left empty, the block at the end of the page was not saved; the one written in was.
  const again = await open(db, [{ clickBlank: true, drag: 20 }]);
  assert.deepEqual(view(again.rows), [...lines, '新的一句'], 'and a drag in the blank is not a click');
  // A press that closes a menu, or lets go of a field, only does that.
  const menu = await open(db, [{ rightClick: '子' }, { clickBlank: true }]);
  assert.deepEqual(view(menu.rows), [...lines, '新的一句']);
  const slash = await open(db, [{ caret: 2, at: 'end' }, { key: 'Enter' }, { press: '/' }, { clickBlank: true }]);
  assert.deepEqual(view(slash.rows), [...lines, '新的一句', '/']);
});

test('step 25c: on a page longer than the window, the click scrolls nothing away and the new block is in sight', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 60; i++) store.add(text(`第 ${i} 句`), { now: at(6, 8, i % 60) });
  store.close();
  const seen = await open(db, [{ clickBlank: true }, { type: '最后一句' }]);
  assert.deepEqual(view(seen.rows).slice(-2), ['第 59 句', '最后一句']);
  assert.deepEqual(seen.editing, ['最后一句']);
});

test('step 25c: an empty block under another is kept: folded and unfolded, and the window opened again; what is typed later goes in it', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('父'), { now: at(6, 8, 0) });
  store.add(text('下面'), { now: at(6, 8, 2) });
  store.close();
  const lines = ['父', '  ', '下面'];
  const made = await open(db, [{ caret: 0, at: 'end' }, { key: 'Enter' }, { key: 'Tab' }, { wait: 800 }, { caret: 2, at: 'end' }, { wait: 200 }]);
  assert.deepEqual(view(made.rows), lines);
  const id = made.rows[1]!.id;
  assert.ok(id !== null && id !== p.id, 'saved');
  const folded = await open(db, [{ caret: 0, at: 'end' }, { key: 'Up', meta: true }, { wait: 200 }, { key: 'Down', meta: true }, { wait: 200 }]);
  assert.deepEqual(view(folded.rows), lines, 'opened again, then folded and unfolded');
  assert.equal(folded.rows[1]!.id, id);
  // Saved while the caret is in it, it is still where the next words go.
  const typed = await open(db, [{ caret: 0, at: 'end' }, { key: 'Enter' }, { wait: 800 }, { type: '补上' }, { wait: 800 }]);
  assert.deepEqual(view(typed.rows), ['父', '  补上', '  ', '下面']);
  assert.equal(typed.rows[2]!.id, id);
  assert.deepEqual(typed.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 25c: Enter in an empty block under others takes it out one level each time, and no further than the top', { skip }, async () => {
  const fresh = () => {
    const { db, store } = scratch();
    const a = store.add(text('甲'), { now: at(6, 8, 0) });
    const b = store.add(text('乙'), { parent: a.id, now: at(6, 8, 1) });
    store.add(text('丙'), { parent: b.id, now: at(6, 8, 2) });
    store.close();
    return db;
  };
  const E = { key: 'Enter' };
  const runs: [unknown[], string[]][] = [
    [[E], ['甲', '  乙', '    丙', '    ']], // a new block below 丙, beside it
    [[E, { wait: 700 }, E], ['甲', '  乙', '    丙', '  ']],
    [[E, E, E], ['甲', '  乙', '    丙', '']],
    [[E, E, E, E], ['甲', '  乙', '    丙', '']],
    [[E, E, { type: '丁' }], ['甲', '  乙', '    丙', '  丁']],
  ];
  for (const [keys, want] of runs) {
    const seen = await open(fresh(), [{ caret: 2, at: 'end' }, ...keys]);
    assert.deepEqual(view(seen.rows), want);
    assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
  }
});

test('Enter keeps each block with its own text: at the start, in the middle, and at the end of a parent', { skip }, async () => {
  const { db, store } = scratch();
  const a = store.add(text('甲乙丙丁'), { now: at(6, 8, 0) });
  const b = store.add(text('父'), { now: at(6, 8, 1) });
  const b1 = store.add(text('子'), { parent: b.id, now: at(6, 8, 2) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'start' }, { key: 'Enter' }, // a blank line above 甲乙丙丁; the text keeps its block
    { caret: 1, at: 2 }, { key: 'Enter' }, // split: 甲乙 keeps the block, 丙丁 is new
    { caret: 3, at: 'end' }, { key: 'Enter' }, { type: '新的第一个子块' }, // end of a parent: a new first child
  ]);
  assert.deepEqual(view(seen.rows), ['', '甲乙', '丙丁', '父', '  新的第一个子块', '  子']);
  // New blocks have no id until saved, or a new one if a save already ran.
  const known = [a.id, b.id, b1.id];
  assert.deepEqual(seen.rows.map((r) => (r.id !== null && !known.includes(r.id) ? 'new' : r.id ?? 'new')), ['new', a.id, 'new', b.id, 'new', b1.id]);
});

test('Backspace at the start of a block joins it onto the line above; undo brings it back', { skip }, async () => {
  // Two runs, each on its own database: closing the first window saves the join.
  const fresh = () => {
    const { db, store } = scratch();
    const a = store.add(text('前半句'), { now: at(6, 8, 0) });
    const b = store.add(text('后半句'), { now: at(6, 8, 1) });
    store.add(text('下面的'), { parent: b.id, now: at(6, 8, 2) });
    store.close();
    return { db, a, b };
  };
  const one = fresh();
  const joined = await open(one.db, [{ caret: 1, at: 'start' }, { key: 'Backspace' }]);
  assert.deepEqual(view(joined.rows), ['前半句后半句', '  下面的']);
  assert.equal(joined.rows[0]!.id, one.a.id);
  const two = fresh();
  const undone = await open(two.db, [{ caret: 1, at: 'start' }, { key: 'Backspace' }, { key: 'z', meta: true }]);
  assert.deepEqual(view(undone.rows), ['前半句', '后半句', '  下面的']);
  assert.equal(undone.rows[1]!.id, two.b.id);
});

test('what you type is saved half a second after you stop, and new blocks get their time', { skip }, async () => {
  const { db, store } = scratch();
  const a = store.add(text('早上'), { now: at(6, 8, 0) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' }, { type: '开了个会' }, { key: 'Enter' }, { type: '下午写测试' },
    { wait: 900 },
  ]);
  assert.deepEqual(seen.db, ['早上开了个会', '下午写测试'], 'saved while the window is still open');
  assert.equal(seen.rows[0]!.id, a.id);
  assert.ok(seen.rows[1]!.id && seen.rows[1]!.id !== a.id, 'the new block now has its own id');
  assert.match(seen.rows[1]!.time, /^\d\d:\d\d$/, 'and its time');
  assert.equal(seen.notice, '');
});

test('closing the window saves what was typed just before', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('早上'), { now: at(6, 8, 0) });
  store.close();
  const seen = await open(db, [{ caret: 0, at: 'end' }, { type: '，然后马上关窗口' }, { key: 'Enter' }, { type: '最后一句' }]);
  assert.deepEqual(seen.db, ['早上'], 'not saved yet when the window starts closing');
  const after = new Store(db);
  assert.deepEqual(after.outline(after.tail(10)).map((r) => r.block.content), [text('早上，然后马上关窗口'), text('最后一句')]);
  after.close();
});

test('closing the window while a save is out: its answer is taken in first, so nothing is written twice, and what was typed after it is saved too', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('早上'), { now: at(6, 8, 0) });
  store.close();
  // Main answers each routine save 5 s after writing it: the window closes while the first is out.
  const seen = await open(db, [{ caret: 0, at: 'end' }, { key: 'Enter' }, { type: '新的一句' }, { key: 'Enter' }, { type: '第二句' }, { wait: 700 }, { type: '，又打了几个字' }, { key: 'Enter' }, { type: '第三句' }], 5000);
  assert.deepEqual(seen.db, ['早上', '新的一句', '第二句'], 'the routine save was written, its answer not back yet');
  assert.deepEqual(view(seen.rows), ['早上', '新的一句', '第二句，又打了几个字', '第三句']);
  assert.deepEqual(seen.rows.map((r) => r.id === null), [false, true, true, true], 'no ids on the page yet');
  const after = new Store(db);
  assert.deepEqual(after.outline(after.tail(10)).map((r) => r.block.content), [text('早上'), text('新的一句'), text('第二句，又打了几个字'), text('第三句')], 'each block once');
  after.close();
});

test('folding while a save is out: the answer is taken in, the rest saved, then it folds', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('父'), { now: at(6, 8, 0) });
  store.add(text('后面'), { now: at(6, 8, 1) });
  store.close();
  const seen = await open(db, [{ caret: 0, at: 'end' }, { key: 'Enter' }, { key: 'Tab' }, { type: '子' }, { wait: 700 }, { type: '女' }, { caret: 0, at: 'end' }, { key: 'Up', meta: true }], 5000);
  assert.deepEqual(view(seen.rows), ['父', '后面']);
  assert.deepEqual(seen.folded, [{ text: '父', holds: 0 }]);
  assert.equal(seen.notice, '');
  const after = new Store(db);
  const p = after.outline(after.tail(10))[0]!.block;
  assert.equal(p.collapsed, true);
  assert.deepEqual(after.outline(after.tail(10), { insideFolded: true }).map((r) => `${'  '.repeat(r.depth)}${plainText(r.block.content)}`), ['父', '  子女', '后面'], 'the child once, with what was typed after its save');
  after.close();
});

test('a block changed somewhere else meanwhile is not overwritten: it is marked, and the rest is saved', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('第一句'), { now: at(6, 8, 0) });
  store.add(text('第二句'), { now: at(6, 8, 1) });
  store.close();
  const seen = await open(db, [
    { external: { block: 0, text: '命令行里改的' } }, // e.g. `wb edit` while the window is open
    { caret: 0, at: 'end' }, { type: '，窗口里接着写' },
    { caret: 1, at: 'end' }, { type: '，这句没人动过' },
    { wait: 900 },
  ]);
  assert.deepEqual(seen.db, ['命令行里改的', '第二句，这句没人动过']);
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [true, false]);
  assert.match(seen.notice, /未保存/);
});

test('undo after a save: the undone text is saved too', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('早上'), { now: at(6, 8, 0) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' }, { key: 'Enter' }, { type: '写错了的一句' },
    { wait: 900 }, // saved: the new block has its id now
    { key: 'z', meta: true }, { key: 'z', meta: true },
    { wait: 900 },
  ]);
  assert.deepEqual(view(seen.rows), ['早上'], 'undo took back the typing and the new line');
  assert.deepEqual(seen.db, ['早上'], 'and the database followed');
});

test('scrolling up loads the rows above, and the line you were looking at stays where it is on the screen', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 300; i++) store.add(text(`第 ${i} 句`), { now: at(5, 8, 0) + i * 1000 });
  store.close();
  const opened = await open(db);
  assert.equal(opened.rows.length, 100, 'opens with the last 100 rows');
  assert.equal(opened.rows[0]!.text, '第 200 句');

  const once = await open(db, [{ scrollTo: 0 }]);
  assert.equal(once.rows.length, 200, '100 more, once');
  assert.equal(once.rows[0]!.text, '第 100 句');
  const [moved] = once.scrolls;
  assert.equal(moved!.id, opened.rows[0]!.id, 'the line at the top was the first one loaded');
  assert.ok(Math.abs(moved!.after - moved!.before) < 2, `it has not moved on the screen (${moved!.before} → ${moved!.after})`);
  assert.equal(once.notice, '');

  // Usually you are not at the very top when loading starts, only near it.
  const near = await open(db, [{ scrollTo: 300 }]);
  assert.equal(near.rows.length, 200);
  const [held] = near.scrolls;
  assert.ok(Math.abs(held!.after - held!.before) < 2, `partway down, too (${held!.before} → ${held!.after})`);

  const all = await open(db, [{ edge: 'top' }]);
  assert.deepEqual(view(all.rows), all.db.slice(0, all.rows.length), 'at the top: the top of the page, in order (the bottom has left the window, step 14)');
  assert.equal(all.rows[0]!.text, '第 0 句');
});

test('a block with many lines under it: the window opens inside it, and scrolling up fills it in', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 3; i++) store.add(text(`前一天的第 ${i} 句`), { now: at(4, 8, i) });
  const p = store.add(text('一个很长的块'), { now: at(5, 9, 0) });
  for (let i = 0; i < 250; i++) store.add(text(`第 ${i} 条`), { parent: p.id, now: at(5, 9, 1) + i * 1000 });
  store.add(text('最后一句'), { now: at(6, 8, 0) });
  store.close();

  const opened = await open(db, [{ key: 'a', meta: true }, { key: 'Backspace' }, { wait: 900 }]);
  assert.deepEqual(opened.stubs, [p.id], 'the block the first row is in: its line is further up, not loaded yet');
  assert.equal(opened.rows.length, 100);
  assert.deepEqual([opened.rows[0]!.depth, opened.rows[0]!.text], [1, '第 151 条']);
  assert.deepEqual(opened.days, ['2026-12-05', '2026-12-06'], 'the stub still shows its day');
  assert.equal(opened.db.length, 3 + 1 + 250 + 1, 'select all and delete did nothing: it would have deleted rows that are not on the page');
  assert.equal(opened.rows.length, 100);

  const all = await open(db, [{ edge: 'top' }]);
  assert.deepEqual(all.stubs, []);
  assert.deepEqual(view(all.rows), all.db.slice(0, all.rows.length));
  assert.ok(all.rows.some((r) => r.text === '一个很长的块'));
});

test('what you type into rows loaded by scrolling up is saved like anything else', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 300; i++) store.add(text(`第 ${i} 句`), { now: at(5, 8, 0) + i * 1000 });
  store.close();
  const seen = await open(db, [{ scrollTo: 0 }, { caret: 0, at: 'end' }, { type: '，改了' }, { key: 'Enter' }, { type: '新写的' }, { wait: 900 }]);
  assert.deepEqual(seen.db.slice(99, 103), ['第 99 句', '第 100 句，改了', '新写的', '第 101 句']);
  assert.equal(seen.notice, '');
});

test('reading inside a block whose line has scrolled away: a path at the top shows every block above it, up to the top level', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('前面一句'), { now: at(5, 8, 0) });
  const a = store.add(text('项目 A'), { now: at(5, 9, 0) });
  const b = store.add(text('第二层'), { parent: a.id, now: at(5, 9, 1) });
  const c = store.add(text('第三层'), { parent: b.id, now: at(5, 9, 2) });
  for (let i = 0; i < 60; i++) store.add(text(`第 ${i} 条`), { parent: c.id, now: at(5, 10, 0) + i * 1000 });
  store.add(text('最后一句'), { now: at(6, 8, 0) });
  store.close();

  const bottom = await open(db);
  assert.deepEqual(bottom.stubs, [], 'all of it fits in one load');
  assert.deepEqual(bottom.path, [
    { depth: 0, time: '09:00', text: '项目 A' },
    { depth: 1, time: '09:01', text: '第二层' },
    { depth: 2, time: '09:02', text: '第三层' },
  ]);
  assert.match(bottom.topRow ?? '', /^第 \d+ 条$/, 'the row just below the path is one of the lines inside them');

  const top = await open(db, [{ scrollTo: 0 }]);
  assert.deepEqual(top.path, [], 'at the top every line is in view: no path');
});

test('the panel\'s edge dragged up or down: the path hangs from it, for the row now under it', { skip }, async () => {
  // Found after trying perf-feel (2026-12-13): dragged up, the path stayed
  // where the edge had been, floating over the page. It moved only on a
  // scroll, which dragging down often caused and dragging up never did.
  const { db, store } = scratch();
  for (let i = 0; i < 20; i++) store.add(text(`没勾的待办 ${i}`), { kind: 'todo', props: { done: false }, now: at(5, 7, i) }); // more than the panel's share holds
  const a = store.add(text('项目 A'), { now: at(5, 9, 0) });
  const b = store.add(text('第二层'), { parent: a.id, now: at(5, 9, 1) });
  for (let i = 0; i < 80; i++) store.add(text(`第 ${i} 条`), { parent: b.id, now: at(5, 10, 0) + i * 1000 });
  for (let i = 0; i < 40; i++) store.add(text(`后面第 ${i} 句`), { now: at(5, 11, 0) + i * 1000 });
  store.close();
  // In the middle of the page, so the page has room to stay where it is (at its end, a shorter top let the browser scroll it, and the path followed the scroll).
  for (const to of [250, 520]) {
    const seen = await open(db, [{ peek: true }, { scrollTo: 900 }, { grip: to }, { peek: true }]) as Seen & { panels: { cut: string[] }[] };
    assert.equal(seen.panels[0]!.open, true, 'the panel is shown');
    // Step 53: let go, it rests on the last whole row above where it was let go: never a row more, no row cut.
    assert.ok(seen.topEdge <= to + 2 && to - seen.topEdge < LINE, `its edge went where it was dragged, back to a whole row (${seen.topEdge}, to ${to}; it was at ${seen.panels[0]!.topBottom})`);
    assert.deepEqual(seen.panels[1]!.cut, [], 'no row cut by it');
    assert.equal(seen.pathTop, seen.topEdge, `dragged to ${to}: the path starts at the edge`);
    assert.deepEqual(seen.path.map((c) => c.text), ['项目 A', '第二层'], 'and is for the row under it');
    assert.match(seen.topRow ?? '', /^第 \d+ 条$/);
  }
});

test('anywhere on the page, the path holds every block the row just below it sits in', { skip }, async () => {
  const { db, store } = scratch();
  // Blocks that open and close at different depths, so the path grows and shrinks while scrolling.
  for (let k = 0; k < 3; k++) {
    const a = store.add(text(`项目 ${k}`), { now: at(5, 9, k) });
    const b = store.add(text(`项目 ${k} 第二层`), { parent: a.id, now: at(5, 9, k) });
    const c = store.add(text(`项目 ${k} 第三层`), { parent: b.id, now: at(5, 9, k) });
    for (let i = 0; i < 6; i++) store.add(text(`${k}-第三层下第 ${i} 条`), { parent: c.id, now: at(5, 10, i) });
    for (let i = 0; i < 4; i++) store.add(text(`${k}-第二层下第 ${i} 条`), { parent: b.id, now: at(5, 11, i) });
    store.add(text(`顶层第 ${k} 句`), { now: at(5, 12, k) });
  }
  store.close();
  const seen = await open(db, [{ sweep: 5 }]);
  assert.ok(seen.sweep.stops > 50, `scrolled through it in small steps (${seen.sweep.stops} stops)`);
  assert.deepEqual(seen.sweep.misses, [], JSON.stringify(seen.sweep.misses.slice(0, 3)));

  // Step 22: the same with the panel shown (a to-do not ticked), half the
  // window: the path sits under the panel and is for the row under it.
  const s2 = new Store(db);
  s2.add(text('一条没勾的待办'), { kind: 'todo', props: { done: false }, now: at(5, 8, 0) });
  s2.close();
  const under = await open(db, [{ peek: true }, { sweep: 5 }]);
  assert.equal(under.panels[0]!.open, true);
  assert.ok(under.sweep.stops > 50, `scrolled through it in small steps (${under.sweep.stops} stops)`);
  assert.deepEqual(under.sweep.misses, []);
});

test('opened inside a block whose line is not loaded yet: the path shows that line all the same', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('一个很长的块'), { now: at(5, 9, 0) });
  for (let i = 0; i < 250; i++) store.add(text(`第 ${i} 条`), { parent: p.id, now: at(5, 9, 1) + i * 1000 });
  store.add(text('最后一句'), { now: at(6, 8, 0) });
  store.close();

  const opened = await open(db);
  assert.deepEqual(opened.stubs, [p.id], 'its line is further up, not loaded');
  assert.deepEqual(opened.path, [{ depth: 0, time: '09:00', text: '一个很长的块' }]);

  const all = await open(db, [{ scrollTo: 0 }, { scrollTo: 0 }, { scrollTo: 0 }]);
  assert.deepEqual(all.stubs, []);
  assert.deepEqual(all.path, [], 'scrolled to the top: its line is in view itself');
});

test('scrolling up through thousands of rows and back down: the editor never holds more than a few screens, and every row is there as you pass', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 3000; i++) {
    const b = store.add(text(`第 ${i} 句`), { now: at(1, 0, 0) + i * 60_000 });
    if (i % 100 === 50) for (let k = 0; k < 5; k++) store.add(text(`第 ${i} 句下面 ${k}`), { parent: b.id, now: at(1, 0, 0) + i * 60_000 + k });
  }
  store.close();
  const seen = await open(db, [{ edge: 'top' }, { edge: 'bottom' }]);
  const [up, down] = seen.edges;
  assert.deepEqual([up!.first, down!.last], ['第 0 句', '第 2999 句'], 'reached the top, then the bottom again');
  assert.ok(seen.maxBlocks <= 600, `at most a few screens at a time (most held: ${seen.maxBlocks} blocks, of 3150)`);
  const jumps = seen.scrolls.filter((s) => Math.abs(s.after - s.before) >= 2);
  assert.deepEqual(jumps, [], 'the line in view never moved on the screen, loading or unloading');
  assert.deepEqual(seen.db.length, 3150, 'nothing was deleted or added on the way');
  assert.equal(seen.notice, '');
});

test('what you typed at the bottom is saved before it leaves the window; the caret lets go of it, and it is there when you come back', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 1000; i++) store.add(text(`第 ${i} 句`), { now: at(1, 0, 0) + i * 60_000 });
  store.close();
  const away = await open(db, [{ caret: 99, at: 'end' }, { type: '，刚写的' }, { edge: 'top' }, { type: '不该出现的字' }]);
  assert.equal(away.focused, false, 'the line with the caret left the window: typing goes nowhere until you click');
  assert.ok(away.db.includes('第 999 句，刚写的'), 'saved before it left');
  assert.equal(away.db.some((l) => l.includes('不该出现的字')), false);
  const back = await open(db, [{ edge: 'top' }, { edge: 'bottom' }]);
  assert.equal(back.rows.at(-1)!.text, '第 999 句，刚写的');
});

test('⌘A selects a bit more each time: the line, then its block with everything under it, then the block around it; delete takes only that', { skip }, async () => {
  const fresh = () => {
    const { db, store } = scratch();
    store.add(text('前面'), { now: at(6, 8, 0) });
    const a = store.add(text('项目'), { now: at(6, 9, 0) });
    const a1 = store.add(text('第二层'), { parent: a.id, now: at(6, 9, 1) });
    store.add(text('最里面的一行'), { parent: a1.id, now: at(6, 9, 2) });
    store.add(text('第二层的弟弟'), { parent: a.id, now: at(6, 9, 3) });
    store.add(text('后面'), { now: at(6, 10, 0) });
    store.close();
    return db;
  };
  const press = { key: 'a' as const, meta: true };
  const caret = { caret: 3, at: 2 };
  assert.deepEqual((await open(fresh(), [caret, press])).selection, { text: '最里面的一行' });
  assert.deepEqual((await open(fresh(), [caret, press, press])).selection, { block: '最里面的一行' });
  assert.deepEqual((await open(fresh(), [caret, press, press, press])).selection, { block: '第二层' });
  const gone = await open(fresh(), [caret, press, press, press, { key: 'Backspace' }, { wait: 900 }]);
  assert.deepEqual(gone.db, ['前面', '项目', '  第二层的弟弟', '后面']);
});

test('a block not saved (changed elsewhere, marked 未存) never leaves the window: your change in it would be lost', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 1000; i++) store.add(text(`第 ${i} 句`), { now: at(1, 0, 0) + i * 60_000 });
  store.close();
  const seen = await open(db, [
    { external: { block: 999, text: '命令行里改的' } },
    { caret: 99, at: 'end' }, { type: '，窗口里写的' }, { wait: 900 }, // refused: marked 未存
    { edge: 'top' },
  ]);
  const last = seen.rows.at(-1)!;
  assert.deepEqual([last.text, last.unsaved], ['第 999 句，窗口里写的', true], 'still in the window, still marked');
  assert.equal(seen.rows[0]!.text, '第 0 句', 'scrolling up still loads; it just does not unload');
});

test('scrolling down from the top a screen at a time: rows above leave the window, and the line in view stays where it is', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 1500; i++) store.add(text(`第 ${i} 句`), { now: at(1, 0, 0) + i * 60_000 });
  store.close();
  const seen = await open(db, [{ edge: 'top' }, { stepDown: 700, times: 40 }]);
  const down = seen.scrolls.slice(-40);
  const jumps = down.filter((s) => !(Math.abs(s.after - s.before) < 2));
  assert.deepEqual(jumps, [], 'never moved, though rows above left the window on the way');
  assert.ok(seen.stubs.length === 0 && seen.rows[0]!.text !== '第 0 句', `the top left the window (first row now: ${seen.rows[0]!.text})`);
  assert.ok(seen.maxBlocks <= 600, `most held: ${seen.maxBlocks}`);
});

test('in development the window loads the page from Vite\'s server; when the page\'s code changes it reloads by itself, and what you just typed is kept', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 5; i++) store.add(text(`第 ${i} 句`), { now: at(6, 9, i) });
  store.close();
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), logLevel: 'warn', server: { port: 0 } });
  await server.listen();
  try {
    const url = server.resolvedUrls!.local[0]!;
    // Typed, then at once (well before the half-second autosave) the server
    // says "reload", as it does when a file of the page changes.
    const actions = [{ caret: 4, at: 'end' }, { type: '，刷新前刚打的' }, { serverReload: true },
      { navigate: 'https://example.com/' }, { navigate: `${url}other.html` }]; // the one allowed navigation is the reload
    const electron = createRequire(import.meta.url)('electron') as string;
    const child = spawn(electron, [fileURLToPath(new URL('./smoke-main.ts', import.meta.url))], {
      env: { ...process.env, WASTEBOOK_DB: db, WASTEBOOK_DEV_URL: url, WASTEBOOK_ACTIONS: JSON.stringify(actions) },
    });
    let out = '';
    let sent = false;
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString();
      if (out.includes('SMOKE-RELOAD-PLEASE') && !sent) { sent = true; server.ws.send({ type: 'full-reload', path: '*' }); }
    });
    child.stderr.on('data', (d: Buffer) => { out += d.toString(); });
    const timer = setTimeout(() => child.kill(), 30_000);
    await new Promise((done) => child.on('exit', done));
    clearTimeout(timer);
    const line = out.split('\n').find((l) => l.startsWith('SMOKE '));
    assert.ok(line, `no SMOKE line in output:\n${out}`);
    const seen = JSON.parse(line.slice('SMOKE '.length)) as Seen;
    assert.equal(seen.url, `${url}?lang=zh`, 'loaded from the dev server');
    assert.equal(seen.reloads, 1, 'the page reloaded once, by itself');
    assert.equal(seen.urlAtEnd, `${url}?lang=zh`, 'and went nowhere else, not even elsewhere on the dev server');
    assert.equal(seen.rows.at(-1)!.text, '第 4 句，刷新前刚打的', 'after the reload, it is on the page: it was saved as the page went');
    assert.equal(seen.db.at(-1), '第 4 句，刷新前刚打的');
    assert.deepEqual(seen.page.api, ['before', 'after', 'save', 'saveNow', 'settle', 'fold', 'openLink', 'targets', 'search', 'referrers', 'counts', 'around', 'settings', 'setSettings', 'putImage', 'days', 'deleted', 'restore', 'erase', 'exportNotes', 'skill', 'installSkill', 'panel', 'onPanel', 'answer', 'titles', 'withdraw', 'act', 'items', 'stories', 'followUps', 'item', 'habits', 'setHabit', 'day', 'onPlan', 'sayOnDay', 'habitBar', 'doneHabit', 'onNudge', 'answerNudge', 'onSettings', 'onCommand', 'onInsertImage'], 'the same narrow surface as the built page');
    assert.deepEqual(seen.logs.filter((l) => /Content.Security.Policy|Refused/i.test(l)), [], 'nothing the CSP had to refuse');
  } finally {
    await server.close();
  }
});

test('Tab and Shift+Tab indent and outdent, ⌥⇧↑ moves a block up past its sibling; the caret stays in the editor, and the database ends up the same', { skip }, async () => {
  const { db, store } = scratch();
  for (const [i, t] of ['甲', '乙', '丙', '丁'].entries()) store.add(text(t), { now: at(6, 9, i) });
  store.close();
  const seen = await open(db, [
    { caret: 1, at: 'end' }, { key: 'Tab' }, { type: '！' }, // 乙 goes under 甲; typing lands in it
    { caret: 3, at: 'end' }, { key: 'Tab' }, // 丁 goes under 丙
    { caret: 2, at: 1 }, { key: 'Up', alt: true, shift: true }, // 丙, with 丁, moves above 甲
    { caret: 3, at: 'end' }, { key: 'Tab', shift: true }, // 乙！ comes back out
    { wait: 800 },
  ]);
  assert.deepEqual(view(seen.rows), ['丙', '  丁', '甲', '乙！']);
  assert.deepEqual(seen.db, ['丙', '  丁', '甲', '乙！'], 'saved as shown');
  assert.equal(seen.focused, true, 'Tab never sent the caret out of the editor');
});

test('a folded block shows as one marked line: what it holds is never loaded, nothing can be put inside it, and typing in it is saved', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('之前'), { now: at(6, 8, 0) });
  const big = store.add(text('三千行的读书笔记'), { now: at(6, 8, 1) });
  store.transaction(() => { for (let i = 0; i < 3000; i++) store.add(text(`第 ${i} 行`), { parent: big.id, now: at(6, 8, 2) }); });
  store.add(text('之后'), { now: at(6, 9, 0) });
  store.fold(big.id, true);
  store.close();
  const seen = await open(db, [
    { caret: 2, at: 'end' }, { key: 'Tab' }, // 之后 under the folded block: refused
    { caret: 1, at: 'end' }, { type: '（已读完）' },
    { wait: 900 },
  ]);
  assert.deepEqual(view(seen.rows), ['之前', '三千行的读书笔记（已读完）', '之后'], 'the 3000 lines are not on the page, and Tab changed nothing');
  assert.deepEqual(seen.folded, [{ text: '三千行的读书笔记（已读完）', holds: 0 }]);
  assert.deepEqual(seen.bullets.map((b) => [b.text, b.kind, b.ring]), [['之前', 'leaf', false], ['三千行的读书笔记（已读完）', 'folded', true], ['之后', 'leaf', false]], 'its bullet has a ring');
  assert.deepEqual(seen.toggles, [{ text: '三千行的读书笔记（已读完）', state: 'closed', shown: true, left: true }], 'and a triangle left of its bullet, always shown');
  assert.equal(seen.focused, true);
  const s = new Store(db);
  const b = s.get(big.id)!;
  assert.deepEqual([b.rev, b.collapsed, s.outline([b]).length], [2, true, 1], 'saved, still folded, its lines still inside it');
  assert.equal(s.rowsAfter(big.id, 1).rows[0]!.block.parentId, null, 'and 之后 is still at the top level');
  s.close();
});

test('folded elsewhere while the window is open (`wb fold`): typing in that block and in a line inside it is saved, no conflict', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('项目'), { now: at(6, 8, 0) });
  const c1 = store.add(text('第一件'), { parent: p.id, now: at(6, 8, 1) });
  store.add(text('别的'), { now: at(6, 8, 2) });
  store.close();
  const seen = await open(db, [
    { externalFold: 0 },
    { caret: 0, at: 'end' }, { type: '，还在做' },
    { caret: 1, at: 'end' }, { type: '：完成' },
    { wait: 900 },
  ]);
  assert.deepEqual(view(seen.rows), ['项目，还在做', '  第一件：完成', '别的'], 'the page goes on showing what it loaded');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [false, false, false], 'nothing marked 未存: a fold is not an edit');
  assert.equal(seen.notice, '');
  const s = new Store(db);
  assert.deepEqual([s.get(p.id)!.collapsed, s.get(p.id)!.rev, s.get(c1.id)!.rev], [true, 2, 2]);
  assert.deepEqual(seen.db, ['项目，还在做', '别的'], 'the database, read as a page, has it folded');
  s.close();
});

test('click the triangle left of the bullet to fold a block, and again to unfold it; ⌘↑ / ⌘↓ do the same where the caret is; folds stay after reopening', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('项目'), { now: at(7, 9, 0) });
  store.add(text('第一件'), { parent: p.id, now: at(7, 9, 1) });
  const two = store.add(text('第二件'), { parent: p.id, now: at(7, 9, 2) });
  store.add(text('细节'), { parent: two.id, now: at(7, 9, 3) });
  store.add(text('别的'), { now: at(7, 9, 4) });
  store.close();
  const seen = await open(db, [
    { caret: 3, at: 'end' }, // the caret in 细节, inside what is about to be folded
    { toggle: 0 }, // fold 项目
    { type: '！' }, // the caret went to the end of 项目's line
    { toggle: 0 }, // unfold it
    { caret: 2, at: 1 }, { key: 'Up', meta: true }, // ⌘↑ in 第二件 folds it
    { wait: 800 },
  ]);
  assert.deepEqual(view(seen.rows), ['项目！', '  第一件', '  第二件', '别的']);
  assert.deepEqual(seen.bullets.map((b) => [b.text, b.kind, b.ring]), [['项目！', 'open', false], ['第一件', 'leaf', false], ['第二件', 'folded', true], ['别的', 'leaf', false]],
    'a folded bullet has a ring; pointing at a triangle does not ring the bullet');
  assert.deepEqual(seen.toggles.map((t) => [t.text, t.state, t.left]), [['项目！', 'open', true], ['第二件', 'closed', true]]);
  assert.deepEqual(seen.indents, [0, 1.5, 1.5, 0], 'each level is 1.5em further in');
  assert.equal(seen.toggles.find((t) => t.state === 'closed')!.shown, true, 'a folded block always shows its triangle');
  assert.equal(seen.focused, true);
  assert.deepEqual(seen.db, ['项目！', '  第一件', '  第二件', '别的'], 'saved; 细节 is inside the folded 第二件');

  const again = await open(db, [{ caret: 0, at: 'end' }, { key: 'Up', meta: true }, { type: '。' }, { wait: 800 }]);
  assert.deepEqual(view(again.rows), ['项目！。', '别的'], 'reopened: 第二件 still folded; ⌘↑ folded 项目 and the caret stayed in its line');
  const third = await open(db, [{ caret: 0, at: 'end' }, { key: 'Down', meta: true }]);
  assert.deepEqual(view(third.rows), ['项目！。', '  第一件', '  第二件', '别的'], '⌘↓ unfolds one level: 第二件 stays folded');
  const s = new Store(db);
  assert.deepEqual([s.get(p.id)!.collapsed, s.get(two.id)!.collapsed], [false, true]);
  s.close();
});

test('unfolding a block with thousands of lines: what it holds comes in as you scroll, the window stays small, and what comes after it is still after it', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('之前'), { now: at(7, 8, 0) });
  const big = store.add(text('三千行'), { now: at(7, 8, 1) });
  store.transaction(() => { for (let i = 0; i < 3000; i++) store.add(text(`第 ${i} 行`), { parent: big.id, now: at(7, 8, 2) }); });
  store.add(text('之后'), { now: at(7, 9, 0) });
  store.fold(big.id, true);
  store.close();
  const seen = await open(db, [{ caret: 1, at: 'end' }, { key: 'Down', meta: true }, { edge: 'bottom' }]);
  assert.deepEqual(view(seen.rows).slice(-2), ['  第 2999 行', '之后']);
  assert.ok(seen.maxBlocks < 600, `the editor never held all 3000 (at most ${seen.maxBlocks})`);
  const s = new Store(db);
  assert.equal(s.get(big.id)!.collapsed, false);
  s.close();
});

test('Tab under a folded block unfolds it first, so the block you move lands where you can see it', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('清单'), { now: at(7, 9, 0) });
  store.add(text('一'), { parent: p.id, now: at(7, 9, 1) });
  store.add(text('二'), { parent: p.id, now: at(7, 9, 2) });
  store.add(text('三'), { now: at(7, 9, 3) });
  store.fold(p.id, true);
  store.close();
  const seen = await open(db, [{ caret: 1, at: 'end' }, { key: 'Tab' }, { type: '！' }, { wait: 800 }]);
  assert.deepEqual(view(seen.rows), ['清单', '  一', '  二', '  三！']);
  assert.deepEqual(seen.db, ['清单', '  一', '  二', '  三！']);
});

test('a short page that grows past the window when a block unfolds (and shrinks back when it folds) does not shift sideways', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('一句'), { now: at(7, 8, 0) });
  const big = store.add(text('很长的块'), { now: at(7, 8, 1) });
  store.transaction(() => { for (let i = 0; i < 200; i++) store.add(text(`第 ${i} 行`), { parent: big.id, now: at(7, 8, 2) }); });
  store.add(text('最后'), { now: at(7, 9, 0) });
  store.fold(big.id, true);
  store.close();
  const seen = await open(db, [{ measure: true }, { toggle: 1 }, { measure: true }, { toggle: 1 }, { measure: true }]);
  // The page grows past the window and shrinks back: its column must not
  // move. There is no scrollbar to take room (step 18c's review), even where
  // the system always shows them.
  const [a, b, c] = seen.lefts;
  assert.deepEqual([a!.left, b!.left, c!.left], [a!.left, a!.left, a!.left], 'the column stays put');
  assert.deepEqual([a!.scrollbar, b!.scrollbar, c!.scrollbar], [0, 0, 0], 'no scrollbar');
});

test('drag a block by its bullet, with the mouse: before a row, or in it as its first child; Escape lets go without moving; undo puts it back', { skip }, async () => {
  const { db, store } = scratch();
  for (const [i, t] of ['甲', '乙', '丙'].entries()) store.add(text(t), { now: at(7, 9, i) });
  const d = store.add(text('丁'), { now: at(7, 9, 3) });
  store.add(text('丁一'), { parent: d.id, now: at(7, 9, 4) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 1 },
    { drag: { from: 0, to: 2, where: 'child' } }, // 甲 into 丙
    { drag: { from: 3, to: 0, where: 'before' } }, // 丁, with 丁一, to the top
    { drag: { from: 2, to: 0, where: 'before', cancel: true } }, // 乙, but Escape: nothing moves
    { pressBullet: 0 }, // a click on 丁's bullet, no drag: nothing happens (it must not select 丁, nor fold it: the triangle does that)
    { type: '！' }, // the caret is still in 甲, wherever 甲 went
    { wait: 800 },
  ]);
  assert.deepEqual(view(seen.rows), ['丁', '  丁一', '乙', '丙', '  甲！']);
  assert.deepEqual(seen.db, ['丁', '  丁一', '乙', '丙', '  甲！'], 'saved as shown');
  assert.equal(seen.focused, true, 'the editor kept the focus');
  const back = await open(db, [{ caret: 4, at: 'end' }, { drag: { from: 0, to: 2, where: 'after' } }, { key: 'z', meta: true }, { wait: 800 }]);
  assert.deepEqual(view(back.rows), ['丁', '  丁一', '乙', '丙', '  甲！'], 'undo put 丁 back where it was');
  assert.deepEqual(back.db, ['丁', '  丁一', '乙', '丙', '  甲！']);
});

test('dragging to the top edge of the window scrolls it, so a block can go anywhere on the page', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 60; i++) store.add(text(`第 ${i} 句`), { now: at(7, 8, i) });
  store.close();
  const seen = await open(db, [{ drag: { from: 59, to: 0, where: 'before', viaTop: 3000 } }, { wait: 800 }]);
  assert.deepEqual(view(seen.rows).slice(0, 2), ['第 59 句', '第 0 句']);
  assert.deepEqual(seen.db.slice(0, 2), ['第 59 句', '第 0 句']);
});

test('a long drag, many screens up: rows load above as the window scrolls, the dragged block is never unloaded, and it lands at the top', { skip }, async () => {
  const { db, store } = scratch();
  store.transaction(() => { for (let i = 0; i < 250; i++) store.add(text(`第 ${i} 句`), { now: at(7, 8, 0) + i * 1000 }); });
  store.close();
  // Rows of 250 are about 6000px: the window opens holding the last 100 and must load the rest on the way up.
  const seen = await open(db, [{ drag: { from: 99, to: '第 0 句', where: 'before', viaTop: 9000 } }, { wait: 800 }]);
  assert.deepEqual(seen.db.slice(0, 2), ['第 249 句', '第 0 句']);
  assert.equal(seen.db.length, 250, 'nothing lost, nothing added');
});

test('Shift+Enter breaks the line inside the block; ⌘⇧V pastes several lines into one block', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('早上开会'), { now: at(6, 8, 0) });
  store.add(text('晚上'), { now: at(6, 20, 0) });
  store.add(text('写在别处的两行\n第二行'), { now: at(6, 21, 0) });
  store.close();

  const seen = await open(db, [
    { caret: 0, at: 2 },
    { key: 'Enter', shift: true }, // 早上|开会 → 早上\n|开会
    { type: '：' },
    { caret: 1, at: 'end' },
    { clipboard: '读了两章\r\n记下三处\n\n明天接着' }, // Windows line ends too, and a blank line
    { key: 'v', meta: true, shift: true },
    { caret: 2, at: 8 }, // just after the '\n' of a block loaded with one
    { key: 'Backspace' },
    { key: 'Enter', shift: true },
    { key: 'Enter', shift: true }, // two in a row: an empty line in the middle
    { wait: 700 },
  ]);
  const want = ['早上\n：开会', '晚上读了两章\n记下三处\n\n明天接着', '写在别处的两行\n\n第二行'];
  assert.deepEqual(view(seen.rows), want, 'still three blocks: a break stays inside its block');
  assert.deepEqual(seen.db, want, 'saved as one block each, the breaks in the text');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [false, false, false]);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
  assert.deepEqual(seen.editing, ['写在别处的两行\n\n第二行'], 'the block the caret is in, and only it, is drawn as being edited');
});

test('⌘V of an indented outline: one block per line, at its depth; what came after the caret stays after it; ⌘Z takes it back', { skip }, async () => {
  const outline = '读了两章\n\t记下三处\n\t\t第一处\n睡前';
  const page = () => {
    const { db, store } = scratch();
    store.add(text('晚上'), { now: at(6, 20, 0) });
    store.add(text('明天'), { now: at(6, 21, 0) });
    store.close();
    return db;
  };
  const seen = await open(page(), [{ caret: 0, at: 'end' }, { clipboard: outline }, { key: 'v', meta: true }, { type: '！' }, { wait: 700 }]);
  const want = ['晚上读了两章', '  记下三处', '    第一处', '睡前！', '明天'];
  assert.deepEqual(view(seen.rows), want, 'the caret ends after the last pasted line');
  assert.deepEqual(seen.db, want);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);

  const undone = await open(page(), [{ caret: 0, at: 1 }, { clipboard: outline }, { key: 'v', meta: true }, { wait: 700 }, { key: 'z', meta: true }, { wait: 700 }]);
  assert.deepEqual(undone.db, ['晚上', '明天'], 'one ⌘Z takes the whole paste back');
});

test('⌘V from another app pastes its plain text, not its HTML; blocks copied here paste as those blocks', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('清单'), { now: at(6, 9, 0) });
  store.add(text('牛奶'), { parent: p.id, now: at(6, 9, 1) });
  store.add(text('晚上'), { now: at(6, 20, 0) });
  store.close();
  const seen = await open(db, [
    { caret: 2, at: 'end' },
    { clipboard: '网页上的一段\n第二段', html: '<meta charset="utf-8"><p>网页上的<b>一段</b></p><p>第二段</p>' },
    { key: 'v', meta: true },
    { caret: 0, at: 1 },
    { key: 'a', meta: true },
    { key: 'a', meta: true }, // the whole block 清单, with 牛奶 under it
    { key: 'c', meta: true },
    { caret: 3, at: 'end' }, // 第二段
    { key: 'Enter' },
    { key: 'v', meta: true },
    { wait: 700 },
  ]);
  const want = ['清单', '  牛奶', '晚上网页上的一段', '第二段', '清单', '  牛奶'];
  assert.deepEqual(view(seen.rows), want);
  assert.deepEqual(seen.db, want);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('⌘V of 2000 lines: all saved, in order, and the window goes back to holding a few screens', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('导入'), { now: at(6, 9, 0) });
  store.close();
  const lines = Array.from({ length: 2000 }, (_, i) => (i % 10 ? '\t' : '') + `第 ${i} 行`);
  const seen = await open(db, [{ caret: 0, at: 'end' }, { clipboard: lines.join('\n') }, { key: 'v', meta: true }, { wait: 1500 }, { scrollTo: 0 }, { wait: 300 }]);
  assert.equal(seen.db.length, 2000, "the first line went into 导入");
  assert.deepEqual(seen.db.slice(0, 4), ['导入第 0 行', '  第 1 行', '  第 2 行', '  第 3 行']);
  assert.deepEqual(seen.db.slice(-2), ['  第 1998 行', '  第 1999 行']);
  assert.ok(seen.rows.length < 600, `the editor holds ${seen.rows.length} blocks once saved`);
});

test('⌘V into a folded block with lines indented under the first: it unfolds first, as Tab does', { skip }, async () => {
  const { db, store } = scratch();
  const p = store.add(text('清单'), { now: at(6, 9, 0) });
  store.add(text('牛奶'), { parent: p.id, now: at(6, 9, 1) });
  store.fold(p.id, true);
  store.add(text('下午'), { now: at(6, 15, 0) });
  store.close();
  const seen = await open(db, [{ caret: 0, at: 'end' }, { clipboard: '：\n\t鸡蛋\n\t面包' }, { key: 'v', meta: true }, { wait: 700 }]);
  const want = ['清单：', '  鸡蛋', '  面包', '  牛奶', '下午'];
  assert.deepEqual(view(seen.rows), want);
  assert.deepEqual(seen.db, want);
});

test('⌘V of a to-do list copied from Notion or Markdown: to-dos, after the block the caret was at the end of; saved as kinds', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('清单'), { now: at(6, 9, 0) });
  store.add(text('晚上'), { now: at(6, 20, 0) });
  store.close();
  const seen = await open(db, [{ caret: 0, at: 'end' }, { clipboard: '## 周末\n- [ ] 牛奶\n- [x] 鸡蛋\n  - > 要散养的' }, { key: 'v', meta: true }, { wait: 700 }]);
  const want = ['清单', '## 周末', '[ ] 牛奶', '[x] 鸡蛋', '  > 要散养的', '晚上'];
  assert.deepEqual(seen.db, want, 'the kinds in their columns, the words in the text');
  assert.deepEqual(seen.rows.map((r, i) => '  '.repeat(r.depth) + seen.types[i] + r.text), want, 'drawn as kinds');
});

test('typing # , [] or > at the start of a line makes a heading, a to-do or a quote; the box ticks it; all saved as the block\'s kind, not its text', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('本周'), { now: at(6, 8, 0) });
  store.add(text('打电话给银行'), { now: at(6, 8, 1) });
  store.add(text('有人说过'), { now: at(6, 8, 2) });
  store.add(text('平常一句'), { now: at(6, 8, 3) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'start' }, { type: '#' }, { type: '#' }, { type: ' ' }, // before the words: the line is a heading, the words stay
    { caret: 1, at: 0 }, { type: '[' }, { type: ']' }, { type: ' ' },
    { caret: 1, at: 'end' }, { key: 'Enter' }, { type: '问余额' }, // Enter from a to-do: an open to-do
    { check: 1 }, // tick the first one
    { caret: 3, at: 0 }, { type: '》' }, { type: ' ' }, // as a Chinese input method types >
    { caret: 4, at: 2 }, { type: '# ' }, // not at the start: just text
    { caret: 4, at: 'end' }, { key: 'Enter', meta: true }, // ⌘Enter: a to-do
    { wait: 800 },
  ]);
  assert.deepEqual(view(seen.rows), ['本周', '打电话给银行', '问余额', '有人说过', '平常# 一句']);
  assert.deepEqual(seen.types, ['## ', '[x] ', '[ ] ', '> ', '[ ] ']);
  assert.deepEqual(seen.db, ['## 本周', '[x] 打电话给银行', '[ ] 问余额', '> 有人说过', '[ ] 平常# 一句'], 'saved as kinds; the text holds only the words');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [false, false, false, false, false]);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('Backspace at the start of a heading makes it plain text; undo brings the heading back; Enter on an empty to-do ends the run of to-dos', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('标题'), { now: at(6, 8, 0), kind: 'heading', props: { level: 1 } });
  store.add(text('买菜'), { now: at(6, 8, 1), kind: 'todo' });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'start' }, { key: 'Backspace' }, { key: 'Backspace' }, { key: 'z', meta: true },
    { caret: 1, at: 'end' }, { key: 'Enter' }, { key: 'Enter' }, { type: '平常的' },
    { wait: 800 },
  ]);
  assert.deepEqual(seen.types, ['# ', '[ ] ', '']);
  assert.deepEqual(seen.db, ['# 标题', '[ ] 买菜', '平常的']);
});

test('ticked here while the same block was changed elsewhere: not overwritten, marked 未存', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('交房租'), { now: at(6, 8, 0), kind: 'todo' });
  store.close();
  const seen = await open(db, [
    { external: { block: 0, text: '交房租，周五前' } },
    { check: 0 },
    { wait: 800 },
  ]);
  assert.deepEqual(seen.db, ['[ ] 交房租，周五前'], 'the change made elsewhere stays');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [true]);
});

test('typing **bold**, *italic*, ~~struck~~ or `code` marks the words and the markers go; ⌘B and ⌘E mark a selection; all saved as marks, not as text', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('今天'), { now: at(6, 8, 0) });
  store.add(text('跑一下'), { now: at(6, 8, 1) });
  store.add(text('选中这几个字'), { now: at(6, 8, 2) });
  store.add(text('变量'), { now: at(6, 8, 3) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' }, { type: '*' }, { type: '*' }, { type: '很重要' }, { type: '*' }, { type: '*' }, { type: '，' }, { type: '*' }, { type: '别忘' }, { type: '*' },
    { caret: 1, at: 'end' }, { type: ' ' }, { type: '`' }, { type: 'npm test' }, { type: '`' }, { type: ' 和 ' }, { type: '~~' }, { type: '旧的' }, { type: '~' }, { type: '~' },
    { caret: 2, at: 'end' }, { key: 'Left', shift: true }, { key: 'Left', shift: true }, { key: 'b', meta: true }, // 个字 bold
    { key: 'Left' }, { key: 'Left', shift: true }, { key: 'Left', shift: true }, { key: 'e', meta: true }, // 这几 code
    { caret: 3, at: 'end' }, { type: ' snake_case_' }, { type: 'name' }, // inside a word: just text
    { wait: 800 },
  ]);
  const want = ['今天**很重要**，*别忘*', '跑一下 `npm test` 和 ~~旧的~~', '选中`这几`**个字**', '变量 snake_case_name'];
  assert.deepEqual(seen.marked, want);
  assert.deepEqual(view(seen.rows), ['今天很重要，别忘', '跑一下 npm test 和 旧的', '选中这几个字', '变量 snake_case_name'], 'the words, without markers');
  assert.deepEqual(seen.db, want, 'saved as marks on the runs');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [false, false, false, false]);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('selecting words shows the format bar over them (after the mouse is let go); its buttons format them like the keys, keep them selected, and undo; Escape or a caret hides it', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('今天很重要'), { now: at(6, 8, 0) });
  store.add(text('跑一下 npm test'), { now: at(6, 8, 1) });
  store.add(text('第三行'), { now: at(6, 8, 2) });
  for (let i = 0; i < 30; i++) store.add(text(`后面的第 ${i} 行`), { now: at(6, 9, i) }); // so the first rows can scroll to the window's top
  store.close();
  const seen = await open(db, [
    { selectText: { row: 0, from: 2, to: 5 } }, { snapBar: true }, // 很重要
    { bar: 'bold' }, { snapBar: true }, { wait: 600 },
    { bar: 'italic' }, { snapBar: true }, { wait: 600 },
    { bar: 'bold' }, { snapBar: true },
    { key: 'z', meta: true }, { snapBar: true }, // bold back
    { rowTop: { row: 0, y: 42 } }, { snapBar: true }, // just under the window's top bar (38px, step 18c), no room above: below
    { selectText: { row: 1, from: 4, to: 12 } }, { bar: 'code' }, { snapBar: true }, // npm test
    { key: 'Escape' }, { snapBar: true },
    { caret: 2, at: 'end' }, { snapBar: true },
    { key: 'Left', shift: true }, { key: 'Left', shift: true }, { snapBar: true }, // 三行, by keys
    { bar: 'strike' },
    { wait: 800 },
  ]);
  const b = seen.bars;
  assert.deepEqual(b.filter((x) => 'whilePressed' in x).map((x) => x.whilePressed), [false, false], 'not while the mouse is still selecting');
  const snaps = b.filter((x) => !('whilePressed' in x));
  const pick = (x: Bar) => ({ shown: x.shown, side: x.side, pressed: x.pressed, disabled: x.disabled, selected: x.selected, focused: x.focused });
  const over = (side: 'above' | 'below', pressed: string[], selected: string, disabled: string[] = []) => ({ shown: true, side, pressed, disabled, selected, focused: true });
  assert.deepEqual(pick(snaps[0]!), over('above', [], '很重要'), 'selected with the mouse');
  assert.deepEqual(pick(snaps[1]!), over('above', ['bold'], '很重要'), 'B: bold, the words still selected, the editor still focused');
  assert.deepEqual(pick(snaps[2]!), over('above', ['bold', 'italic'], '很重要'));
  assert.deepEqual(pick(snaps[3]!), over('above', ['italic'], '很重要'), 'B again takes bold off');
  assert.deepEqual(pick(snaps[4]!), over('above', ['bold', 'italic'], '很重要'), '⌘Z puts it back');
  assert.deepEqual(pick(snaps[5]!), over('below', ['bold', 'italic'], '很重要'), 'at the top of the window: below the words');
  assert.deepEqual(pick(snaps[6]!), over('above', ['code'], 'npm test', ['bold', 'italic', 'strike']), 'code takes no other format');
  assert.equal(snaps[7]!.shown, false, 'Escape hides it');
  assert.equal(snaps[8]!.shown, false, 'a caret: no bar');
  assert.deepEqual(pick(snaps[9]!), over('above', [], '三行'), 'selected with the keys');
  for (const [i, x] of snaps.entries()) if (x.shown) {
    assert.ok(x.clear, `bar ${i} covers the selected words`);
    assert.ok(x.inWindow && !x.underPath, `bar ${i} out of sight`);
    assert.ok(x.centred, `bar ${i} not over the words`);
  }
  const want = ['今天***很重要***', '跑一下 `npm test`', '第~~三行~~'];
  assert.deepEqual(seen.marked.slice(0, 3), want);
  assert.deepEqual(seen.db.slice(0, 3), want, 'saved as marks');
  assert.deepEqual(seen.rows.slice(0, 3).map((r) => r.unsaved), [false, false, false]);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('the format bar links selected words through its own field; Escape there leaves them as they were', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('看文档再说'), { now: at(6, 8, 0) });
  store.add(text('别的'), { now: at(6, 8, 1) });
  store.close();
  const seen = await open(db, [
    // A press inside a selection drags it, so each selecting starts from a caret elsewhere.
    { selectText: { row: 0, from: 1, to: 3 } }, { bar: 'link' }, { type: 'nope' }, { key: 'Escape' }, { snapBar: true }, // 文档, nothing linked
    { caret: 1, at: 'end' }, { selectText: { row: 0, from: 1, to: 3 } }, { bar: 'link' }, { type: 'javascript:alert(1)' }, { key: 'Enter' }, { snapBar: true }, { key: 'Escape' }, // refused: the field stays
    { caret: 1, at: 'end' }, { selectText: { row: 0, from: 1, to: 3 } }, { bar: 'link' }, { type: 'example.com/docs' }, { key: 'Enter' }, { snapBar: true },
    { wait: 800 },
  ]);
  assert.deepEqual(seen.links[0], ['https://example.com/docs']);
  assert.deepEqual(seen.db.slice(0, 2), ['看[文档](https://example.com/docs)再说', '别的']);
  const snaps = seen.bars.filter((x) => !('whilePressed' in x));
  assert.deepEqual([snaps[0]!.shown, snaps[0]!.selected, snaps[0]!.focused], [true, '文档', true], 'Escape in the field: back to the buttons, the words still selected');
  assert.deepEqual([snaps[1]!.shown, snaps[1]!.focused], [true, false], 'an address that cannot be a link: the field stays, with the focus');
  const last = snaps.at(-1)!;
  assert.deepEqual([last.shown, last.selected, last.focused], [true, '文档', true], 'linked: the words still selected in the editor, the bar back to its buttons');
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('a / at the start of a line opens a menu of what the block can be; typing narrows it, Enter or a click takes one, Escape leaves the /', { skip }, async () => {
  const fresh = () => {
    const { db, store } = scratch();
    store.add(text('周五前给王总回复报价'), { now: at(6, 8, 0) });
    store.add(text('最后一行'), { now: at(6, 8, 1) });
    store.close();
    return db;
  };
  const newLine = [{ caret: 1, at: 'end' }, { key: 'Enter' }] as const;
  const all = await open(fresh(), [...newLine, { type: '/' }]);
  assert.deepEqual(all.slash, { items: ['正文', '一级标题', '二级标题', '三级标题', '待办', '引述', '引用'], chosen: 0 });
  const h2 = await open(fresh(), [...newLine, { type: '/h' }, { key: 'Down' }]);
  assert.deepEqual(h2.slash, { items: ['一级标题', '二级标题', '三级标题'], chosen: 1 }, 'narrowed; ↓ chooses the next');
  const escaped = await open(fresh(), [...newLine, { type: '/' }, { key: 'Escape' }, { type: 'a' }]);
  assert.equal(escaped.slash, null, 'Escape closes it, and it stays closed while typing on');
  const seen = await open(fresh(), [
    ...newLine, { type: '/h2' }, { key: 'Enter' }, { type: '计划' },
    { key: 'Enter' }, { type: '、待办' }, { key: 'Enter' }, { type: '买票' }, // as the Chinese input method types /
    { key: 'Enter' }, { type: '/' }, { pick: 5 }, { type: '一句话' }, // 引述, by the mouse, on the to-do Enter made
    { key: 'Enter' }, { type: '/' }, { pick: 0 }, { type: '正文' }, // 正文 on a plain block: plain still
    { key: 'Enter' }, { type: '/' }, { key: 'Escape' }, { type: 'a' },
    { key: 'Enter' }, { type: '/引用' }, { key: 'Enter' }, { type: '王总回复' }, { wait: 400 }, { key: 'Enter' },
    { key: 'Enter' }, { type: '/ref' }, { key: 'Enter' }, { wait: 300 }, { key: 'Escape' }, { type: '留下' }, // Escape in the (( box: its (( goes too
    { wait: 1200 },
  ]);
  assert.equal(seen.slash, null);
  assert.deepEqual(seen.db, ['周五前给王总回复报价', '最后一行', '## 计划', '[ ] 买票', '> 一句话', '正文', '/a', '((周五前给王总回复报价))', '留下']);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('typing an address and a space, or [words](address), makes a link; an address pasted over words links them; only ⌘-click opens one, outside the app', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('看 '), { now: at(7, 9, 0) });
  store.add(text('读'), { now: at(7, 9, 1) });
  store.add(text('选中这几个字'), { now: at(7, 9, 2) });
  store.add(text('不是链接'), { now: at(7, 9, 3) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' }, { type: 'https://example.com/a' }, { type: ' ' }, { type: '和' },
    { caret: 1, at: 'end' }, { type: '[文档](https://example.com/b' }, { type: ')' },
    { caret: 2, at: 'end' }, { key: 'Left', shift: true }, { key: 'Left', shift: true }, { key: 'Left', shift: true },
    { clipboard: 'https://example.com/c' }, { key: 'v', meta: true },
    { caret: 3, at: 'end' }, { type: ' [x](javascript:alert(1)' }, { type: ')' }, { type: ' file:///etc/passwd' }, { type: ' ' },
    { wait: 800 },
    { clickLink: { row: 0, meta: false } }, // a plain click: the caret goes there, nothing opens
    { clickLink: { row: 1, meta: true } },
  ]);
  assert.deepEqual(seen.links, [['https://example.com/a'], ['https://example.com/b'], ['https://example.com/c'], []]);
  assert.deepEqual(seen.db, ['看 [https://example.com/a](https://example.com/a) 和', '读[文档](https://example.com/b)', '选中这[几个字](https://example.com/c)',
    '不是链接 [x](javascript:alert(1)) file:///etc/passwd '], 'saved as links on the runs; anything but http, https or mailto stays text');
  assert.deepEqual(seen.opened, ['https://example.com/b'], 'only the ⌘-click opened, through the main process');
  assert.equal(seen.urlAtEnd, seen.url, 'the window never left the page');
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('(( and a few words offer blocks; Enter puts a reference in; it shows the block\'s words as they are now; the block shows that one block refers to it', { skip }, async () => {
  const fresh = () => {
    const { db, store } = scratch();
    store.add(text('周五前给王总回复报价'), { now: at(7, 9, 0) });
    store.add(text('别的事'), { now: at(7, 9, 1) });
    store.add(text('在这里引用'), { now: at(7, 9, 2) });
    store.close();
    return db;
  };
  // The box, open.
  const box = await open(fresh(), [{ caret: 2, at: 'end' }, { type: '：' }, { type: '（（' }, { type: '王总回复' }, { wait: 400 }]);
  assert.deepEqual(box.picker, ['周五前给王总回复报价']);
  // Chosen; then the block it points at is edited on the page.
  const seen = await open(fresh(), [
    { caret: 2, at: 'end' }, { type: '：' }, { type: '((' }, { type: '王总回复' }, { wait: 400 }, { key: 'Enter' }, { type: ' 好' },
    { wait: 800 },
    { caret: 0, at: 'end' }, { type: '！' },
    { caret: 1, at: 'end' }, { type: ' ((别' }, { wait: 300 }, { key: 'Escape' }, // Escape: the text stays as typed
  ]);
  // Step 25b: at most ten characters. The block had ten, shown whole; the "！" typed a moment ago makes eleven, so now it is cut.
  assert.deepEqual(seen.refs, [[], [], ['周五前给王总回复报价…']], 'the words as they are now, typed a moment ago');
  assert.equal(seen.picker, null);
  assert.deepEqual(seen.cited, ['1', '', '']);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
  // Once the block it points at is saved, the reference's copy of its words is rewritten to match, and saved.
  const typed = [
    { caret: 2, at: 'end' }, { type: '：' }, { type: '((' }, { type: '王总回复' }, { wait: 400 }, { key: 'Enter' }, { type: ' 好' },
    { wait: 800 },
    { caret: 0, at: 'end' }, { type: '！' },
    { wait: 2000 },
  ];
  const later = await open(fresh(), typed);
  assert.deepEqual(later.db, ['周五前给王总回复报价！', '别的事', '在这里引用：((周五前给王总回复报价！)) 好'], 'the copy follows');
  // The rewrite is not in undo history: ⌘Z takes back the "！" you typed, and the copy follows back.
  const undone = await open(fresh(), [...typed, { key: 'z', meta: true }, { wait: 2000 }]);
  assert.deepEqual(undone.db, ['周五前给王总回复报价', '别的事', '在这里引用：((周五前给王总回复报价)) 好']);
  for (const x of [later, undone]) assert.deepEqual(x.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('clicking a reference to a block far up the page jumps there, unfolding what it sits in; ⌘[ comes back; the number on a block lists who refers to it', { skip }, async () => {
  const { db, store } = scratch();
  const project = store.add(text('项目'), { now: at(1, 9, 0) });
  const target = store.add(text('周五前给王总回复报价'), { parent: project.id, now: at(1, 9, 1) });
  store.add(text('项目里的另一件'), { parent: project.id, now: at(1, 9, 2) });
  store.fold(project.id, true);
  for (let i = 0; i < 300; i++) store.add(text(`中间的第 ${i} 句`), { now: at(3, 8, 0) + i * 1000 });
  store.add({ v: 1, runs: [{ t: '见 ' }, { t: '周五前给王总回复报价', r: target.id }] }, { now: at(7, 9, 0) });
  store.close();
  const there = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { wait: 400 }]);
  assert.deepEqual(there.editing, ['周五前给王总回复报价'], 'the caret is on its line');
  assert.ok(view(there.rows).slice(0, 3).join('|') === '项目|  周五前给王总回复报价|  项目里的另一件', 'with what it sits in, unfolded');
  assert.deepEqual(there.folded, []);
  assert.equal(there.cited[1], '1');
  assert.equal(there.notice, '');
  const back = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { key: '[', meta: true }, { wait: 300 }]);
  assert.deepEqual(back.editing, ['见 周五前给王总回复报价'], '⌘[: back where the jump started');
  const list = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { wait: 500 }, { clickCited: '周五前给王总回复报价' }, { wait: 200 }]);
  assert.deepEqual(list.picker, ['见 周五前给王总回复报价']);
  const picked = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { wait: 500 }, { clickCited: '周五前给王总回复报价' }, { wait: 200 }, { pick: 0 }]);
  assert.deepEqual(picked.editing, ['见 周五前给王总回复报价']);
  // Found in 0.18.3: the list stayed open whatever you did. It closes as the item mark's list does.
  const pressed = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { wait: 500 }, { clickCited: '周五前给王总回复报价' }, { wait: 200 }, { caret: 0, at: 'start' }, { wait: 100 }]);
  assert.equal(pressed.picker, null, 'a press on the page closes it');
  const escaped = await open(db, [{ wait: 300 }, { clickRef: { row: '见 周五前给王总回复报价' } }, { wait: 500 }, { clickCited: '周五前给王总回复报价' }, { wait: 200 }, { key: 'Escape' }, { wait: 100 }]);
  assert.deepEqual([escaped.picker, escaped.editing], [null, ['周五前给王总回复报价']], 'Escape closes it; the caret stays');
  for (const s of [there, back, list, picked, pressed, escaped]) assert.deepEqual(s.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('a block not saved (changed elsewhere, marked 未存) stops a jump: the window would be replaced, and your change in it lost', { skip }, async () => {
  const { db, store } = scratch();
  const target = store.add(text('很久以前的事'), { now: at(1, 9, 0) });
  for (let i = 0; i < 300; i++) store.add(text(`中间的第 ${i} 句`), { now: at(3, 8, 0) + i * 1000 });
  store.add(text('会被别处改的'), { now: at(7, 9, 0) });
  store.add({ v: 1, runs: [{ t: '见 ' }, { t: '很久以前的事', r: target.id }] }, { now: at(7, 9, 1) });
  store.close();
  const seen = await open(db, [
    { external: { block: 301, text: '别处改了' } },
    { caret: -2, at: 'end' }, { type: '，我的改动' }, { wait: 800 },
    { wait: 300 }, { clickRef: { row: '见 很久以前的事' } },
  ]);
  const mine = seen.rows.find((r) => r.text === '会被别处改的，我的改动');
  assert.ok(mine?.unsaved, 'still on the page, marked');
  assert.match(seen.notice, /暂不跳转/);
  assert.ok(!seen.rows.some((r) => r.text === '很久以前的事'), 'the window was not replaced');
});

test('⌘K opens the search box; blocks whose own words match come first, each with where it sits; Enter jumps there, even far up and folded; Escape gives the caret back', { skip }, async () => {
  const { db, store } = scratch();
  const project = store.add(text('和王总的合作'), { now: at(1, 9, 0) });
  const target = store.add(text('周五前给王总回复报价'), { parent: project.id, now: at(1, 9, 1) });
  store.fold(project.id, true);
  for (let i = 0; i < 300; i++) store.add(text(`中间的第 ${i} 句`), { now: at(3, 8, 0) + i * 1000 });
  store.add({ v: 1, runs: [{ t: '王总问起 ' }, { t: '周五前给王总回复报价', r: target.id }] }, { now: at(7, 9, 0) });
  store.add(text('最后一行'), { now: at(7, 9, 1) });
  store.close();
  const empty = await open(db, [{ wait: 300 }, { key: 'k', meta: true }]);
  assert.deepEqual(empty.search, { value: '', focused: true, items: [], chosen: -1, where: [] }, 'nothing typed: just the field');
  const box = await open(db, [{ wait: 300 }, { key: 'k', meta: true }, { type: '回复报价' }, { wait: 400 }]);
  assert.deepEqual(box.search, { value: '回复报价', focused: true, items: ['周五前给王总回复报价', '王总问起 周五前给王总回复报价'], chosen: 0, where: ['和王总的合作', ''] },
    'the block itself first, though the one that refers to it is newer');
  const none = await open(db, [{ wait: 300 }, { key: 'k', meta: true }, { type: '没有这句' }, { wait: 400 }]);
  assert.deepEqual(none.search?.items, ['没有结果']);
  // Enter: to the block, 300 rows up, inside a folded block.
  const went = await open(db, [{ wait: 300 }, { key: 'k', meta: true }, { type: '回复报价' }, { wait: 400 }, { key: 'Enter' }, { wait: 400 }]);
  assert.equal(went.search, null);
  assert.deepEqual(went.editing, ['周五前给王总回复报价']);
  assert.deepEqual(went.folded, [], 'unfolded to get there');
  assert.ok(went.focused);
  // ↓ then Enter: the second.
  const second = await open(db, [{ wait: 300 }, { key: 'k', meta: true }, { type: '回复报价' }, { wait: 400 }, { key: 'Down' }, { key: 'Enter' }, { wait: 400 }]);
  assert.deepEqual(second.editing, ['王总问起 周五前给王总回复报价']);
  // Escape: closed, the caret where it was (the end of the last line), typing goes there.
  const back = await open(db, [{ wait: 300 }, { key: 'k', meta: true }, { type: '回复' }, { wait: 300 }, { key: 'Escape' }, { type: '！' }, { wait: 1200 }]);
  assert.equal(back.search, null);
  assert.equal(back.db.at(-1), '最后一行！');
  for (const s of [empty, box, none, went, second, back]) assert.deepEqual(s.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('typing after the caret\'s row left the page goes back there: the caret where it was, the characters typed in place', { skip }, async () => {
  const { db, store } = scratch();
  for (let i = 0; i < 600; i++) store.add(text(`第 ${i} 句`), { now: at(3, 8, 0) + i * 1000 });
  store.close();
  const seen = await open(db, [{ caret: -1, at: 2 }, { edge: 'top' }, { press: 'xy' }, { wait: 1500 }]);
  assert.ok(!seen.rows.some((r) => r.text === '第 0 句'), 'the window left the top for the caret');
  assert.deepEqual(seen.editing, ['第 xy599 句']);
  assert.ok(seen.focused);
  assert.equal(seen.db.at(-1), '第 xy599 句', 'saved');
  // Clicking somewhere else forgets where it was: the keys go there instead.
  // Even once nothing has the focus again (a click outside the page): no jump back.
  const moved = await open(db, [{ caret: -1, at: 2 }, { edge: 'top' }, { caret: 0, at: 'start' }, { press: 'z' }, { blur: true }, { press: 'w' }, { wait: 1500 }]);
  assert.equal(moved.db[0], 'z第 0 句');
  assert.equal(moved.db.at(-1), '第 xy599 句', 'nothing typed back there');
  assert.ok(!moved.focused);
  for (const s of [seen, moved]) assert.deepEqual(s.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

// ----- Step 18c: settings, themes, the time zone, images -----

type Look = { pinned: boolean; themeSource: string; theme: string; bg: string; font: string; fontSize: string; headers: string[]; days: string[]; times: string[]; pinPressed: string | null; settingsOpen: boolean; checkedTheme: string | null;
  pictures: { natural: number[]; shown: number[] }[]; lightbox: boolean; captionHint: number; settingsPin: boolean;
  skill: { agents: string[]; state: string; details: string[]; button: string | null } | null;
  rail: { hidden: boolean; open: boolean; ticks: string[]; months: string[]; here: string | null; headerTop: number | null; barBottom: number } | null;
  searchPanel: { centre: number; window: number; top: number; animation: string; transform: string } | null; scrollbars: string };
type Seen18c = Seen & { looks: Look[]; files: string[]; settingsFile: unknown; zone: string | null };

test('settings: the zone set on first open is the computer\'s; days and times follow the zone set; the menu changes the theme, keeps the window on top, turns it dark; all kept', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('三月五日下午'), { now: Date.UTC(2025, 2, 5, 9, 0) }); // 17:00 the 5th in Shanghai, 09:00 in London
  store.add(text('六日深夜'), { now: Date.UTC(2025, 2, 6, 15, 30) }); // 23:30 the 6th in Shanghai, 15:30 in London
  store.add(text('过了零点'), { now: Date.UTC(2025, 2, 6, 17, 0) }); // 01:00 the 7th in Shanghai, still 17:00 the 6th in London
  assert.equal(store.timeZone(), null);
  store.close();
  const seen = await open(db, [
    { look: true },
    { settings: { timeZone: 'Asia/Shanghai' } }, { look: true },
    { settings: { timeZone: 'Europe/London' } }, { look: true },
    { menu: ['View', '主题', 'Bear'] }, { look: true },
    { menu: ['View', '窗口置顶'] }, { menu: ['View', '外观', '深色'] }, { look: true },
    { menu: ['*', '设置…'] }, { look: true },
    { key: 'Escape' }, { look: true },
  ]) as Seen18c;
  const [first, shanghai, london, bear, pinned, settings, closed] = seen.looks;
  assert.deepEqual([first!.theme, first!.pinned, first!.themeSource, first!.pinPressed], ['journal', false, 'system', 'false'], 'Wastebook\'s own look, following the system, not on top');
  assert.equal(seen.zone, 'Europe/London', 'the zone is kept in the database');
  assert.deepEqual(shanghai!.days, ['2025-03-05', '2025-03-06', '2025-03-07']);
  assert.deepEqual(shanghai!.headers, ['2025年3月5日 周三', '2025年3月6日 周四', '2025年3月7日 周五']);
  assert.deepEqual(shanghai!.times, ['17:00', '23:30', '01:00']);
  assert.deepEqual(london!.days, ['2025-03-05', '2025-03-06'], 'the same blocks, another zone: past midnight in Shanghai is still the 6th in London');
  assert.deepEqual(london!.times, ['09:00', '15:30', '17:00']);
  assert.equal(bear!.theme, 'bear');
  assert.match(bear!.font, /Avenir/);
  assert.equal(bear!.fontSize, first!.fontSize, 'every theme keeps the same body font size');
  assert.notEqual(bear!.bg, '', 'drawn');
  assert.deepEqual([pinned!.pinned, pinned!.pinPressed, pinned!.themeSource], [true, 'true', 'dark']);
  assert.deepEqual([settings!.settingsOpen, settings!.checkedTheme], [true, 'bear'], '⌘, opens the settings, the theme in use checked');
  assert.equal(settings!.settingsPin, false, 'keeping the window on top is the bar\'s and the menu\'s, not the settings\'');
  assert.equal(closed!.settingsOpen, false, 'Escape closes them');
  assert.deepEqual(seen.settingsFile, { language: 'zh', appearance: 'dark', theme: 'bear', pinned: true, panel: true, panelShare: 0.5, panelFolded: [], panelView: 'items', dayShare: 0.5 }, 'this computer\'s settings, in the file next to the database');
  assert.deepEqual(seen.logs.filter((l) => /Content Security Policy|Refused/.test(l)), []);
});

test('images: a screenshot pasted with ⌘V is a block of its own, kept as a file, shown at its size, its caption typed under it; a click shows it large', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('看这张截图'), { now: at(5, 10, 0) });
  store.add(text('下一句'), { now: at(5, 10, 1) });
  store.close();
  const seen = await open(db, [
    { caret: 0, at: 'end' },
    { clipboardImage: { w: 120, h: 80 } }, { key: 'v', meta: true },
    { waitImages: 1 }, { look: true },
    { type: '白板' }, { wait: 800 },
    { clickImage: 0 }, { look: true },
    { key: 'Escape' }, { look: true },
    { probeFiles: true },
  ]) as Seen18c;
  const [pasted, large, back, probed] = seen.looks;
  assert.deepEqual(view(seen.rows), ['看这张截图', '白板', '下一句']);
  assert.deepEqual(seen.db, ['看这张截图', '![120x80] 白板', '下一句'], 'saved as an image block, its words the caption');
  assert.equal(seen.files.length, 1);
  assert.match(seen.files[0]!, /^[0-9a-f]{64}\.png$/, 'kept under the hash of its bytes');
  assert.deepEqual(pasted!.pictures, [{ natural: [120, 80], shown: [120, 80] }], 'it loaded (through wb-file:, under the CSP), at its own size');
  assert.equal(pasted!.captionHint, 1, 'its caption is empty, and says so');
  assert.equal(large!.lightbox, true);
  assert.equal(back!.lightbox, false);
  assert.deepEqual(probed, { good: true, otherHost: false, inFolder: false, notAHash: false, upAndOut: false, database: false },
    'wb-file: answers only for a kept image file, by its name, at img/: no other place, name or path');
  assert.deepEqual(seen.logs.filter((l) => /Content Security Policy|Refused|Failed to load/.test(l) && !/404/.test(l)), []);
});

test('a line written today into the middle of yesterday: yesterday stays one day, and that line says it was today (found in 0.18.3)', { skip }, async () => {
  const { db, store } = scratch();
  const y = new Date(); y.setDate(y.getDate() - 1); y.setHours(10, 0, 0, 0);
  const yesterday = y.getTime(), now = Date.now();
  const hm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const y1 = store.add(text('昨天上午'), { now: yesterday });
  const y2 = store.add(text('昨天中午'), { now: yesterday + 3_600_000 });
  const y3 = store.add(text('昨天下午'), { now: yesterday + 7_200_000 });
  const ins = store.add(text('今天插进昨天中间的一行，' + '写得长一点，'.repeat(8)), { after: y2.id, now: now - 120_000 });
  const child = store.add(text('今天在昨天那块下面补的一句'), { parent: y3.id, now: now - 60_000 });
  store.add(text('今天的'), { now });
  store.close();
  const seen = await open(db, [{ look: true }]) as Seen18c;
  const [look] = seen.looks as (Look & { timeRoom: { time: string; dated: boolean; clear: number }[] })[];
  const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  assert.deepEqual(look!.days, [dayOf(yesterday), dayOf(now)], 'one header for yesterday, one for today: yesterday is not split');
  assert.deepEqual(look!.times, [hm(y1.createdAt), hm(y2.createdAt), `今天 ${hm(ins.createdAt)}`, hm(y3.createdAt), `今天 ${hm(child.createdAt)}`, hm(now)],
    'the line put among yesterday\'s, and the child added today, say they were written today');
  assert.deepEqual(look!.timeRoom.filter((t) => t.dated).map((t) => t.time), [`今天 ${hm(ins.createdAt)}`, `今天 ${hm(child.createdAt)}`]);
  assert.ok(look!.timeRoom.every((t) => t.clear >= 2), `the words keep clear of every time, the longer ones too (${JSON.stringify(look!.timeRoom)})`);
});

test('the day rail: a mark per month, the month being read darker; hovering opens a calendar of the days with blocks; a click goes to the day, loaded or not', { skip }, async () => {
  const { db, store } = scratch();
  const days: [number, number][] = [[10, 3], [10, 20], [11, 5], [11, 6], [12, 1], [12, 7]];
  store.transaction(() => {
    for (const [m, d] of days) for (let i = 0; i < 30; i++) store.add(text(`${m} 月 ${d} 日第 ${i} 句`), { now: new Date(2026, m - 1, d, 9, i).getTime() });
  });
  store.close();
  const seen = await open(db, [
    { look: true },
    { railHover: true }, { look: true },
    { railPick: '2026-10-03' }, { wait: 300 }, { look: true },
    { railHover: true }, { railPick: '2026-12-01' }, { wait: 300 }, { look: true },
    { key: 'k', meta: true }, { wait: 300 }, { look: true },
  ]) as Seen18c;
  const [first, hovered, far, near, search] = seen.looks.map((l) => l.rail!);
  assert.equal(first!.hidden, false);
  assert.equal(first!.open, false, 'closed until hovered');
  assert.deepEqual(first!.ticks, ['2026-10', '2026-11', '2026-12*'], 'reading the bottom: December');
  assert.equal(first!.here, '2026-12-07');
  assert.equal(hovered!.open, true);
  assert.deepEqual(hovered!.months, ['2026-10:3,20', '2026-11:5,6', '2026-12:1,7'], 'only the days that have blocks can be clicked');
  assert.equal(far!.open, false, 'a pick closes the calendar');
  assert.equal(far!.here, '2026-10-03', 'October 3rd was not on the page: jumped there');
  assert.equal(far!.headerTop, far!.barBottom + 8, 'its header right under the top bar');
  assert.deepEqual(far!.ticks, ['2026-10*', '2026-11', '2026-12']);
  assert.equal(near!.here, '2026-12-01');
  assert.equal(near!.headerTop, near!.barBottom + 8);
  const panel = seen.looks[4]!.searchPanel!;
  assert.ok(Math.abs(panel.centre - panel.window) <= 1, `the search box is centred (${panel.centre} vs ${panel.window})`);
  assert.equal(panel.top, search!.barBottom + 10, 'it hangs from the top bar');
  assert.equal(panel.animation, 'drop-in');
  assert.equal(panel.transform, 'none', 'centred by its margins: a transform would be replaced while it drops in, and the box would slide in sideways');
  assert.equal(seen.looks[0]!.scrollbars, 'none', 'no scrollbar, even where the system always shows them');
  assert.deepEqual(seen.logs.filter((l) => /Content Security Policy|Refused|Error/.test(l)), []);
});

test('step 53: every line of the page is one height, whatever is on it: a tag, a reference, a habit\'s settings; the bar is solid; the day marks go where the window is too narrow for them', { skip }, async () => {
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'demo.db');
  writeDemo(db, Date.now(), 'zh');
  const heights = `[...new Set([...document.querySelectorAll('.block:not(.stub):not([data-kind="heading"]) > .line')].map((l) => { const r = l.getBoundingClientRect(); return Math.round((r.height % ${LINE}) * 100) / 100; }))]`;
  const marks = `['.tag', '.ref', '.hcount'].map((s) => document.querySelectorAll('.block .line ' + s).length > 0)`;
  const rail = `[innerWidth, getComputedStyle(document.querySelector('.day-rail')).display]`;
  const solid = `(() => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = getComputedStyle(document.querySelector('.bar')).backgroundColor; x.fillRect(0, 0, 1, 1); return x.getImageData(0, 0, 1, 1).data[3]; })()`;
  const seen = await open(db, [{ edge: 'top' }, { read: marks }, { read: heights }, { read: solid }, { size: [752, 700] }, { read: rail }, { size: [751, 700] }, { read: rail }]) as Seen & { reads: unknown[] };
  assert.deepEqual(seen.reads, [[true, true, true], [0], 255, [752, 'block'], [751, 'none']]);
});

test('step 53: a habit done with nothing written about it is a number by its day\'s header; writing goes on as if its line were not there; a press shows them, and puts them away again', { skip }, async () => {
  const { db, store } = scratch();
  const h = store.add(text('喝水'), { kind: 'habit', props: { times: 3 }, now: at(3, 9, 0) });
  const log = (d: number, m: number, words?: string) => { markHabit(store, h.id, { by: 'self', now: at(d, 10, m), ...(words ? { words } : {}) }); };
  store.add(text('四号一'), { now: at(4, 10, 0) }); log(4, 1); store.add(text('四号二'), { now: at(4, 10, 2) }); log(4, 3); log(4, 4);
  store.add(text('五号一'), { now: at(5, 10, 0) }); log(5, 1); log(5, 2, '水凉了'); store.add(text('五号二'), { now: at(5, 10, 3) }); log(5, 4);
  store.close();
  const rows = `[...document.querySelectorAll('.block')].map((b) => { const l = b.querySelector(':scope > .line'), c = l.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove()); return (b.parentElement.closest('.block') ? '>' : '') + (c.textContent || (l.querySelector('.hlog') ? (l.getBoundingClientRect().height ? '✓' : '') : '_')); }).filter(Boolean).join(' ')`;
  const caret = `(() => { const l = getSelection().anchorNode, e = (l.nodeType === 1 ? l : l.parentElement).closest('.line'), c = e.cloneNode(true); c.querySelectorAll('[contenteditable=false]').forEach((x) => x.remove()); return c.textContent; })()`;
  const ticks = `[...document.querySelectorAll('h2')].map((x) => (x.querySelector('.ticks')?.textContent ?? '0')).join(' ')`;
  const line = (n: number) => [{ caret: n, at: 'end' as const }];
  const seen = await open(db, [
    { read: caret }, { read: rows }, { read: ticks },
    // Up through the whole page a line at a time, and down again.
    ...Array.from({ length: 4 }, () => [{ key: 'Up' }, { read: caret }]).flat(), ...Array.from({ length: 4 }, () => [{ key: 'Down' }, { read: caret }]).flat(),
    // → at a line's end, ← back.
    ...line(2), { key: 'Right' }, { read: caret }, { key: 'Left' }, { read: caret },
    // A new line at the end of 四号's last; Backspace takes it away, the caret back where it was.
    ...line(2), { key: 'Enter' }, { type: '新' }, { read: rows }, { key: 'Backspace' }, { key: 'Backspace' }, { read: rows }, { read: caret },
    // Tab: under the line above, not under a log; and back.
    ...line(2), { key: 'Tab' }, { read: rows }, { key: 'Tab', shift: true }, { read: rows }, { wait: 700 },
    // 四号's ✓: shown in their places, then put away.
    { tap: 'h2 .ticks', k: 0 }, { read: rows }, { read: ticks }, { read: caret }, { tap: 'h2 .ticks', k: 0 }, { read: rows }, { read: ticks },
  ]) as Seen & { reads: string[] };
  const all = '喝水 四号一 四号二 五号一 水凉了 五号二';
  assert.deepEqual(seen.reads.splice(0, 3), ['五号二', all, '0 3 2'], 'the caret on the last line there is to see; what the headers count');
  assert.deepEqual(seen.reads.splice(0, 8), ['水凉了', '五号一', '四号二', '四号一', '四号二', '五号一', '水凉了', '五号二'], '↑ and ↓ a line at a time');
  assert.deepEqual(seen.reads.splice(0, 2), ['五号一', '四号二'], '→ and ← from one line to the next');
  assert.deepEqual(seen.reads.splice(0, 3), ['喝水 四号一 四号二 新 五号一 水凉了 五号二', all, '四号二'], 'Enter, and Backspace back');
  assert.deepEqual(seen.reads.splice(0, 2), ['喝水 四号一 >四号二 五号一 水凉了 五号二', all], 'Tab, ⇧Tab');
  assert.deepEqual(seen.reads, ['喝水 四号一 四号二 ✓ ✓ ✓ 五号一 水凉了 五号二', '0 3 2', '四号二', all, '0 3 2'], 'pressed: 四号\'s three (under 四号二, where Tab put the first), the caret where it was; pressed again: away');
  assert.equal(seen.db.filter((l) => l.startsWith('{did')).length, 6, 'none lost');
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

// ----- Step 18d: the skill for agents -----

test('settings: 安装 links the skill for agents to this app and this database; its wb, run by the app\'s own executable, reads that database and writes nothing', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('窗口里写的'));
  store.close();
  const seen = await open(db, [
    { menu: ['*', '设置…'] }, { look: true },
    { clickInstall: true }, { look: true },
    { clickAgent: 'codex' }, { look: true }, { clickInstall: true }, { look: true },
    { clickAgent: 'claude' }, { look: true },
  ]) as Seen18c;
  const [before, after, codexBefore, codexAfter, back] = seen.looks;
  const skills = join(dirname(db), 'claude', 'skills');
  assert.deepEqual(before!.skill, { agents: ['Claude Code*', 'Codex', 'Antigravity', 'WorkBuddy'], state: '未安装', details: [`位置${join(skills, 'wastebook')}`], button: '安装' });
  assert.equal(after!.skill!.state, '已安装：这个 App，这份数据');
  assert.equal(after!.skill!.button, null, 'nothing to install while it is this one');
  assert.deepEqual(after!.skill!.details.map((d) => d.split(/(?<=^位置|^数据|^App)/)[0]), ['位置', '数据', 'App']);
  assert.ok(after!.skill!.details[1]!.endsWith(db));
  assert.ok(readlinkSync(join(skills, 'wastebook')).endsWith(join(dirname(db), 'skill')), 'the link points at the folder next to the database');
  // Another agent: its own link, put there only by its own 安装.
  const codex = join(dirname(db), 'codex', 'skills');
  assert.deepEqual(codexBefore!.skill, { agents: ['Claude Code', 'Codex*', 'Antigravity', 'WorkBuddy'], state: '未安装', details: [`位置${join(codex, 'wastebook')}`], button: '安装' });
  assert.deepEqual([codexAfter!.skill!.state, codexAfter!.skill!.button], ['已安装：这个 App，这份数据', null]);
  assert.equal(readlinkSync(join(codex, 'wastebook')), readlinkSync(join(skills, 'wastebook')), 'the same folder, next to the database');
  assert.deepEqual(back!.skill, after!.skill, 'Claude Code\'s is as it was');
  for (const other of ['antigravity', 'workbuddy']) assert.ok(!existsSync(join(dirname(db), other)), `${other}: not asked for, nothing put there`);
  // The agent's side: the wb the skill names, run as Claude Code would run it.
  const skill = join(skills, 'wastebook');
  assert.match(runWb(skill, ['tail']).stdout, /窗口里写的/);
  assert.equal(runWb(skill, ['add', 'agent 写的']).status, 2);
  const s = new Store(db);
  assert.deepEqual(s.tail(10).map((b) => b.content.runs[0]?.t), ['窗口里写的'], 'read only');
  s.close();
  assert.deepEqual(seen.logs.filter((l) => /Content Security Policy|Refused|error/i.test(l)), []);
});

test('step 19: an item block and its responses show their tags in front, on lines as tall as any; Backspace or a typed # does not change them; a response\'s words do, an item block\'s do not (step 23)', { skip }, async () => {
  const { db, store } = scratch();
  const start = store.add(text('答应老王周五前报价'), { now: at(8, 9, 0) });
  const ib = store.add(text('给老王报价'), { now: at(8, 9, 1), kind: 'item', props: { item: uuidv7(), start: start.id } });
  store.add(text(''), { now: at(8, 9, 2), parent: ib.id, kind: 'response', props: { answer: 'later', day: '2026-12-20' } });
  store.add(text('他说不急'), { now: at(8, 9, 3), parent: ib.id, kind: 'response', props: { answer: 'not_item' } });
  store.add(text('财务还没给数'), { now: at(8, 9, 4), parent: ib.id });
  store.close();
  const seen = await open(db, [
    { caret: 1, at: 'end' }, { type: '（等财务）' }, // an item block's words: not typed into (step 23)
    { caret: 3, at: 0 }, { key: 'Backspace' }, // at the start of a response: nothing
    { caret: 1, at: 0 }, { type: '# ' }, // at the start of the item block: nothing either
    { caret: 3, at: 'end' }, { type: '，下周再问' }, // a response's words: typed
    { wait: 800 },
  ]);
  assert.deepEqual(seen.types, ['', '{事项} ', '{晚点办 · 12月20日} ', '{非事项} ', '']);
  assert.deepEqual(view(seen.rows), ['答应老王周五前报价', '事项给老王报价', '  晚点办 · 12月20日', '  非事项他说不急，下周再问', '  财务还没给数'],
    'the tag is drawn in the line, never part of its words');
  assert.deepEqual(new Set(seen.lineHeights), new Set([LINE]), 'every line one line tall');
  assert.deepEqual(seen.db, ['答应老王周五前报价', '{item} 给老王报价', '  {later 2026-12-20} ', '  {not_item} 他说不急，下周再问', '  财务还没给数'], 'saved: the response\'s words changed, the kinds did not');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), [false, false, false, false, false]);
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 22: the panel grows out of the top bar, half the window, the page below; a review handed in elsewhere shows by itself; a row jumps there', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const meet = store.add(text('周会'), { now: now - 6 * DAY });
  const quote = store.add(text('跟老王说了，周五前给他报价'), { parent: meet.id, now: now - 6 * DAY + 60_000 });
  const money = store.add(text('财务那边先要一个大概的数'), { now: now - 3 * DAY });
  const long = store.add(text('财务又说' + '这个数要等下周一才能给，'.repeat(12)), { now: now - 4 * DAY }); // longer than a line
  const run = store.add(text('让 Codex 拿旧库试一遍升级'), { now: now - 3 * DAY + 60_000 });
  store.add(text('买显示器支架'), { kind: 'todo', props: { done: false }, now: now - 2 * DAY });
  store.add(text('交房租'), { kind: 'todo', props: { done: true }, now: now - 2 * DAY });
  const later = Array.from({ length: 150 }, (_, i) => store.add(text(`后来的第 ${i} 句`), { now: now - DAY + i * 60_000 })); // the start is not loaded at first
  const ids = { quote: uuidv7(), run: uuidv7() };
  const RUN_NOW = '等 Codex 跑完；第一遍报错是迁移少了一列，已经改了，再跑一遍要半小时，跑完还要拿 0.18.0 的库再试一次升级'; // longer than two thirds of a row
  const first: HandIn = {
    basedOn: 0, seen: lastLseq(store),
    items: [
      { id: ids.quote, title: '给老王报价', progress: '等财务给数', why: '答应了' },
      { id: ids.run, title: '旧库升级', progress: RUN_NOW, why: '派了' },
    ],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' },
      { item: ids.quote, block: money.id, role: 'mention', why: '财务' },
      { item: ids.quote, block: long.id, role: 'mention', why: '财务' },
      { item: ids.run, block: run.id, role: 'start', why: '原话' },
      { item: ids.run, block: later[75]!.id, role: 'mention', why: '在页面中间' },
    ],
  };
  const done = store.add(text('Codex 跑完了'), { now: now - 60_000 });
  const second: HandIn = { basedOn: 1, seen: lastLseq(store), items: [{ id: ids.run, state: 'done', progress: '跑完了', nextStep: '', why: '跑完了' }], blocks: [{ item: ids.run, block: done.id, role: 'result', why: '…' }] };
  store.close();

  const seen = await open(db, [
    { peek: true }, // 0: before any review: only the to-do
    { handIn: first }, { panelSays: '事项 2 待办 1' }, { peek: true }, { regions: true }, { panelSections: true }, // 1
    { panelFold: '给老王报价' }, { peek: true }, { panelFold: '给老王报价' }, // 1b: its blocks opened, then closed again (step 25b)
    { panelQuote: '旧库升级' }, { peek: true }, { panelQuote: '旧库升级' }, // 1c: where it stands, whole, then one line again
    { strip: true, frames: true }, { peek: true }, { regions: true }, // 2: hidden
    { strip: true, frames: true }, { peek: true }, { regions: true }, // 3: shown again
    { grip: 300 }, { peek: true }, // 4: dragged up
    { panelLine: '跟老王说了，周五前给他报价' }, { peek: true }, // 5: jumped
    { panelLine: '后来的第 75 句' }, { peek: true }, // 5b: jumped to a block with room above and below
    ...Array.from({ length: 20 }, () => ({ key: 'Up' as const, alt: true, shift: true })), { peek: true }, // 5c: that block moved up 20 places (the editor scrolls it, not the browser)
    { handIn: second }, { panelSays: '事项 1 待办 1' }, { peek: true }, // 6
    { shot: `${db}.dark.png`, theme: 'dark' }, { peek: true }, // 7: dark (the theme stays until the next shot)
    { settings: { theme: 'notion' } }, { peek: true }, { shot: `${db}.light.png`, theme: 'light' }, { peek: true }, // 8, 9: a theme whose colour is blue, dark and light
    ...(process.env.WASTEBOOK_SHOTS ? [{ shot: join(process.env.WASTEBOOK_SHOTS, '40b-sections-dark.png'), theme: 'dark' as const }, { shot: join(process.env.WASTEBOOK_SHOTS, '40b-sections-light.png'), theme: 'light' as const }] : []), // step 40b: the three sections, for the build log
  ]);
  const [before, reviewed, unfolded, quoted, hidden, again, dragged, jumped, middle, typed, after, dark, blueDark, blue] = seen.panels;
  // Found in 0.18.3: with the panel shown the window could not be dragged by
  // its bar. The panel, under the bar, adds no drag or no-drag region of its
  // own: the window is dragged by the same regions shown or hidden (the bar,
  // less its buttons). Before, it and every row in it were no-drag (it is
  // inherited), and while sliding it lay under the bar.
  type Region = { el: string; region: string; top: number; bottom: number; left: number; right: number; shown: boolean };
  const regions = (seen as unknown as { regions: Region[][] }).regions.map((r) => r.filter((x) => x.shown));
  type Top = { review: string | null; reviewOff: number | null; sections: string[] };
  assert.equal((before as unknown as Top).review, null, 'before any review: no review\'s words');
  assert.deepEqual((before as unknown as Top).sections, ['todos'], 'step 40b: no items, no 事项 section');
  assert.match((reviewed as unknown as Top).review ?? '', /^刚刚整理过，之后改过 1 处$/, 'how long ago the review was, how many blocks changed since (asked for after trying 0.18.3)');
  assert.ok(Math.abs((reviewed as unknown as Top).reviewOff!) <= 1, `step 40b (the user chose it): at the right end of 事项's line, ending where the times end (${(reviewed as unknown as Top).reviewOff})`);
  type Line = { name: string; head: string; button: boolean; lineLeft: number; pageLeft: number | null; rowLeft: number | null; review: string | null; firstRowGap: number | null };
  const lines = (seen as unknown as { panelSections: Line[][] }).panelSections[0]!;
  assert.deepEqual(lines.map((l) => [l.name, l.head, l.button, l.review !== null, l.firstRowGap]), [['items', '事项 2', true, true, 0], ['todos', '待办 1', true, false, 0]], 'step 40b: 事项, then 待办, each led by its line; the review\'s words on 事项\'s');
  for (const l of lines) assert.ok(l.pageLeft !== null && l.rowLeft !== null && Math.abs(l.lineLeft - l.pageLeft) <= 1 && Math.abs(l.lineLeft - l.rowLeft) <= 1, `${l.name}: its words start where the page's and its rows' do (step 53: ${l.lineLeft} vs ${l.pageLeft}, ${l.rowLeft})`);
  assert.deepEqual(regions[0], regions[1], 'shown: the same regions as hidden');
  assert.deepEqual(regions[2], regions[1], 'shown again: the same');
  assert.deepEqual(regions[1]!.filter((x) => x.region === 'drag').map((x) => x.el), ['div.bar'], 'the bar is what drags the window');

  assert.equal(before!.button, '待办 1', 'no review yet: the to-dos all the same');
  assert.equal(before!.open, true, 'shown at first');
  assert.equal(before!.pressed, true);
  assert.deepEqual([before!.buttonBox!.top, before!.buttonBox!.bottom], [before!.next.top, before!.next.bottom], 'on the line of the bar\'s buttons, their height');
  assert.ok(before!.next.left - before!.buttonBox!.right >= 0 && before!.next.left - before!.buttonBox!.right <= 4, 'right before them');
  assert.equal(before!.barBottom, BAR, 'the bar keeps its height');
  assert.equal(before!.paneBox!.top, before!.barBottom, 'the panel grows straight out of the bar');
  // Decided at step 23's third round: a shade that tells it from the page, and a hairline where they meet.
  // Steps 24 and 25's second round (C, decided 2026-12-09): the shade leans to the theme's own colour, not grey: yellow in Wastebook's own (step 53), blue in Notion's.
  const rgb = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((v) => (c.startsWith('color(srgb') ? v * 255 : v)); // color-mix reads back as color(srgb 0..1)
  assert.equal(before!.paneEdge, '1px');
  for (const [what, p, most, leans] of [['light', before, 12, 'yellow'], ['dark', dark, 18, 'yellow'], ['Notion, light', blue, 12, 'blue'], ['Notion, dark', blueDark, 18, 'blue']] as const) {
    const [red, , blueness] = rgb(p!.paneBg).map((v, i) => v - rgb(p!.pageBg)[i]!) as [number, number, number];
    const off = Math.max(...rgb(p!.paneBg).map((v, i) => Math.abs(v - rgb(p!.pageBg)[i]!)));
    assert.ok(off >= 3 && off <= most, `${what}: a shade off the page, no more (${p!.paneBg} on ${p!.pageBg})`);
    assert.ok(leans === 'blue' ? blueness > red : red > blueness, `${what}: towards the theme's ${leans}, not grey (${p!.paneBg} on ${p!.pageBg})`);
    assert.ok(!/\/ *0?\.\d|rgba/.test(p!.paneBg), `${what}: solid: nothing on the page shows through it (a see-through ink once let the page's words show) (${p!.paneBg})`);
  }
  // Asked for after trying 0.18.3: half the window, or what it holds if less (one to-do here): never empty space under its last row.
  type Fit = { tail: number | null; scrolls: boolean; cut: string[] };
  assert.ok(before!.topBottom < 38 + Math.round(before!.height / 2), `less than half the window: as tall as what it holds (${before!.topBottom})`);
  assert.equal((before as unknown as Fit).tail, 13, 'its last row, then 12px, then its edge');
  assert.equal((before as unknown as Fit).scrolls, false);
  assert.equal(before!.rows.length, 1);
  assert.match(before!.rows[0]!, /^□ \| 买显示器支架 \| \d+月\d+日$/);
  assert.ok(before!.caretTop! >= before!.topBottom, 'the line being written is in the page\'s part, below the panel');

  assert.deepEqual(reviewed!.rows.map((r) => r.split(' | ').slice(0, 2).join(' | ')), [
    '⚑ | 给老王报价', '○ | 跟老王说了，周五前给他报价', '● | 财务那边先要一个大概的数',
    '⚑ | 旧库升级', '○ | 让 Codex 拿旧库试一遍升级', '● | 后来的第 75 句',
    '□ | 买显示器支架',
  ], 'a row a block: an item led by a flag, a to-do by its box, an item\'s blocks by a dot (hollow where it started); three blocks: where it started and the last (step 25b); changed by itself when the review came in');
  assert.match(reviewed!.rows[0]!, /^⚑ \| 给老王报价 \| 3 天没动静$/, 'where it stands is not on the title\'s line (step 25b)');
  assert.match(reviewed!.rows[1]!, /^○ \| 跟老王说了，周五前给他报价 \| \d+月\d+日$/, 'where it started, and when at its right');
  const r25 = reviewed!, u25 = unfolded!;
  assert.equal(r25.aboves, 0, 'no line above a block for the blocks it sits in (step 25b: a press jumps to the page, where they are)');
  assert.deepEqual(r25.quotes, ['等财务给数', RUN_NOW], 'where each stands, under its title (step 25b)');
  assert.deepEqual(r25.quoteLefts, [r25.pageTextLeft], 'where the titles start');
  // Asked for after trying it: one line, at most two thirds of the row, an ellipsis; pressed, whole.
  const [short, cut] = r25.quoteLines;
  assert.deepEqual([cut!.h, short!.cut, cut!.cut], [short!.h, false, true], 'one line each; only the long one cut');
  assert.ok(cut!.share >= 64 && cut!.share <= 67, `cut at two thirds of the row (${cut!.share}%)`);
  assert.ok(short!.share < 30, 'a short one as wide as its words');
  const [, opened] = quoted!.quoteLines;
  assert.ok(opened!.h >= 42 && opened!.share <= 67, `pressed: whole, wrapping in the same width (${opened!.h}px, ${opened!.share}%)`);
  assert.ok(quoted!.topBottom > reviewed!.topBottom, 'the panel as tall as what it holds');
  // Asked for after trying it: opening and closing jumped. Every frame: the rows above hold still, the last row and the edge move one way, smoothly.
  const folds = (seen as unknown as { folds: { first: number; last: number; edge: number }[][] }).folds;
  assert.equal(folds.length, 2);
  const dots = (seen as unknown as { foldDots: boolean[][] }).foldDots;
  assert.ok(dots[0]!.length > 0 && dots[0]!.every(Boolean), `opened, the dots of the blocks between are whole (${JSON.stringify(dots[0])}; found at step 40b: the box cut them)`);
  for (const [k, f] of folds.entries()) {
    const way = k === 0 ? 1 : -1;
    assert.ok(f.length >= 8, `slid over frames, not at once (${f.length})`);
    assert.deepEqual([...new Set(f.map((x) => Math.round(x.first)))], [Math.round(f[0]!.first)], 'the rows above it hold still');
    for (let i = 1; i < f.length; i++) {
      assert.ok((f[i]!.last - f[i - 1]!.last) * way >= -0.5 && (f[i]!.edge - f[i - 1]!.edge) * way >= -0.5, `one way only (frame ${i}: ${JSON.stringify(f.slice(i - 1, i + 1))})`);
      assert.ok(Math.abs((f[i]!.edge - f[i]!.last) - (f[0]!.edge - f[0]!.last)) <= 2, `the edge moves with the last row (frame ${i})`);
    }
    const all = Math.abs(f.at(-1)!.last - f[0]!.last);
    assert.ok(all >= 20 && Math.max(...f.slice(1).map((x, i) => Math.abs(x.last - f[i]!.last))) <= all * 0.6, 'no frame carries most of the way');
  }

  assert.deepEqual(r25.folds, ['展开 1 块'], 'one block between the two shown');
  assert.deepEqual(u25.folds, ['收起'], 'opened: the same place folds them again');
  assert.deepEqual(unfolded!.rows.slice(0, 4).map((r) => r.split(' | ').slice(0, 2).join(' | ')), [
    '⚑ | 给老王报价', '○ | 跟老王说了，周五前给他报价', `● | ${'财务又说' + '这个数要等下周一才能给，'.repeat(12)}`, '● | 财务那边先要一个大概的数',
  ], 'the chevrons pressed: all its blocks, oldest first');
  assert.deepEqual(unfolded!.lineHeights, [LINE], 'opened, still a line a row');
  assert.equal(reviewed!.marksMid.length, 1, `every row's mark in one column (${reviewed!.marksMid})`);
  assert.ok(Math.abs(reviewed!.marksMid[0]! - reviewed!.bulletMid!) <= 1, `the page's bullets' (step 53: ${reviewed!.marksMid[0]} vs ${reviewed!.bulletMid})`);
  assert.equal(reviewed!.threads.length, 2);
  for (const t of [...reviewed!.threads, ...unfolded!.threads]) {
    assert.ok(t !== null, 'each item\'s blocks hang on a thread');
    const f = t!.fold;
    if (f) assert.ok(Math.abs(f.dx) <= 0.5 && Math.abs(f.dy) <= 0.5 && f.clear, `the chevrons on the thread, halfway between its first two dots, clear of both (${JSON.stringify(f)})`);
    assert.ok(Math.abs(t.x) <= 0.5 && t.dotsX <= 0.5, `the thread and its dots under the middle of the item's flag (off by ${t.x}, ${t.dotsX})`);
    assert.ok(t.top >= 0 && t.top <= 4, `from just under the flag (${t.top}px below it)`);
    assert.ok(Math.abs(t.bottom) <= 0.5, `to the last dot's middle (off by ${t.bottom})`);
  }
  assert.deepEqual(reviewed!.lineHeights, [LINE], 'one line a row, however long its words, as tall as a line on the page');
  // On the page's grid: text starts where the page's text starts, times end where the page's end.
  assert.deepEqual(reviewed!.textLefts, [reviewed!.pageTextLeft], 'its text starts where the page\'s text starts');
  assert.deepEqual(reviewed!.sideRights, [reviewed!.pageTimeRight], 'its times end where the page\'s times end');
  assert.ok(reviewed!.tagOffMiddle.every((d) => d <= 0.5), `each mark in the middle of its row's line (off by ${reviewed!.tagOffMiddle})`);

  assert.equal(hidden!.open, false, 'its button hides it');
  assert.equal(hidden!.pressed, false);
  assert.equal(hidden!.topBottom, hidden!.barBottom, 'the page starts under the bar again');
  // It pushes the page (decided at step 23's third round): the page's part moves with its edge, as far as the page lets it.
  const pane = reviewed!.topBottom - 38, lowest = reviewed!.height - 24 - 24; // the lowest the caret's line goes: 24px of room under it (CARET_ROOM, measured to the caret's glyphs, a few px inside the line)
  type Frame = { topBottom: number; topH: string; caretTop: number | null; rowsTop: number | null; gap: number; part: number | null };
  const [goes, comes] = (seen as unknown as { slides: Frame[][] }).slides;
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  // Hidden with the page at its end: it comes up as far as the room under its last line lets it (that room grows as the page's part does).
  assert.ok(hidden!.caretTop! < reviewed!.caretTop! && hidden!.caretTop! >= reviewed!.caretTop! - pane, `hidden: the page comes up with its edge, as far as it can (from ${reviewed!.caretTop} to ${hidden!.caretTop})`);
  assert.ok(goes!.every((f, i) => i === 0 || f.caretTop! <= goes![i - 1]!.caretTop! + 0.5), 'and only up, frame by frame');
  assert.ok(goes!.every((f, i) => i === 0 || goes![i - 1]!.topBottom - f.topBottom >= goes![i - 1]!.caretTop! - f.caretTop! - 0.5 || f.topBottom < 38 + 1), 'never faster than its edge');
  assert.equal(again!.open, true);
  assert.ok(again!.caretTop! <= lowest && again!.caretTop! >= Math.min(hidden!.caretTop! + pane, lowest) - 5, `shown: pushed down, but never out of sight (at ${again!.caretTop}, the lowest ${lowest})`);
  const free = comes!.filter((f) => f.caretTop! < again!.caretTop! - 1);
  assert.ok(free.length >= 2 && spread(free.map((f) => f.caretTop! - f.topBottom)) <= 1, `shown: the line being written moves with its edge, frame by frame, until it reaches the bottom (${free.map((f) => Math.round(f.caretTop! - f.topBottom))})`);
  assert.ok(comes!.every((f) => f.caretTop === null || f.caretTop + 24 <= reviewed!.height), `and never out of sight while the edge goes on (${comes!.map((f) => Math.round(f.caretTop ?? -1))})`);
  for (const [frames, name, end] of [[goes!, 'hiding', hidden!.topBottom], [comes!, 'showing', again!.topBottom]] as const) {
    assert.ok(frames.length >= 3, `${name}: it slides, over frames (${frames.length})`);
    // Step 23's fourth round (it dropped frames): the page is laid out once, at the end's height, before the first frame; frames only move what is seen.
    assert.deepEqual([...new Set(frames.map((f) => f.topH))], [`${end}px`], `${name}: laid out once, at the end, not every frame`);
    assert.ok(frames.some((f) => f.topBottom > 38 + 2 && f.topBottom < 38 + pane - 2), `${name}: seen between its two heights`);
    assert.ok(spread(frames.filter((f) => f.rowsTop !== null).map((f) => f.rowsTop! - f.topBottom)) <= 1.5, `${name}: its rows ride on its edge, out of the bar and back in`);
    // Found in 0.18.3: a spring went past its place, and the panel (one height while it slides) left a gap under the bar where the page showed.
    assert.ok(frames.every((f) => f.gap <= 0.5), `${name}: nothing between the bar and the panel's top, ever (${frames.map((f) => Math.round(f.gap))})`);
  }
  // Not at one speed: half the way in the first third of the time. By the slide's own clock, not by counting frames: a slow machine (CI's Windows) drops some.
  const late = comes!.filter((f) => f.part !== null && f.part >= 1 / 3);
  assert.ok(late.length > 0 && late.every((f) => f.topBottom - 38 >= pane / 2), `showing: half the way in the first third of its time (${comes!.map((f) => `${f.part?.toFixed(2)}: ${Math.round(f.topBottom)}`)})`);
  assert.equal(again!.focused, true, 'pressing it leaves the caret in the editor');

  assert.ok(dragged!.topBottom <= 300 && dragged!.topBottom > 300 - 2 * LINE, `its bottom edge, dragged, sets its height, resting under a whole line (${dragged!.topBottom})`);
  assert.ok((dragged as unknown as Fit).cut.length === 0, `no line cut by its edge (step 53: ${JSON.stringify((dragged as unknown as Fit).cut)})`);
  assert.equal(dragged!.caretTop, again!.caretTop! - (again!.topBottom - dragged!.topBottom), 'the page moves up with it');

  assert.equal(jumped!.open, true, 'a jump leaves it where it is');
  assert.equal(jumped!.caretLine, '跟老王说了，周五前给他报价', 'and the caret is on the block jumped to, loaded for it');
  assert.equal(jumped!.topBottom, dragged!.topBottom);
  assert.equal(middle!.firstLine === null, false);
  const mid = (middle!.topBottom + middle!.height) / 2;
  assert.ok(typed!.caretTop! >= typed!.topBottom, `a block moved up is brought out from under the panel (its top at ${typed!.caretTop}, the panel's bottom at ${typed!.topBottom})`);
  assert.ok(Math.abs(middle!.caretTop! + 12 - mid) <= 2, `a jump puts its block in the middle of the page's part, below the panel (its line's middle at ${middle!.caretTop! + 12}, the part's at ${mid})`);

  assert.deepEqual(after!.rows.map((r) => r.split(' | ').slice(0, 2).join(' | ')), [
    '⚑ | 给老王报价', '○ | 跟老王说了，周五前给他报价', '● | 财务那边先要一个大概的数', // folded again (step 25b)
    '✓ | 旧库升级', '● | Codex 跑完了',
    '□ | 买显示器支架',
  ], 'judged done by the review: after the open ones, its tag says so, with the block that says so, for a few days');
  assert.equal(after!.button, '事项 1 待办 1', 'and not counted');
  assert.equal((seen as unknown as { settingsFile: { panel: boolean; panelShare: number } }).settingsFile.panel, true, 'shown, as left');
  assert.equal((seen as unknown as { settingsFile: { panelShare: number } }).settingsFile.panelShare, Math.round(((300 - 38) / before!.height) * 1000) / 1000, 'the height as dragged, kept');

  // Nothing open and no to-dos: no button and no panel (an empty box stays empty).
  const empty = scratch();
  empty.store.add(text('只写了一句'));
  empty.store.close();
  const [nothing] = (await open(empty.db, [{ peek: true }])).panels;
  assert.equal(nothing!.button, '');
  assert.equal(nothing!.open, false);
  assert.equal(nothing!.topBottom, nothing!.barBottom);
});

test('step 23: pointing at an item shows its answers; one pressed grows the block it will write under the row, then writes an item block at the bottom of the page with the answer (and why) under it; taken back, it is struck through; the panel and page show it at once', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const quote = store.add(text('跟老王说了，周五前给他报价'), { now: now - 3 * DAY });
  const run = store.add(text('让 Codex 拿旧库试一遍升级'), { now: now - 2 * DAY });
  const ran = store.add(text('Codex 跑完了'), { now: now - DAY });
  store.add(text('最后一句'), { now: now - 60_000 });
  const ids = { quote: uuidv7(), run: uuidv7() };
  handIn(store, {
    basedOn: 0, seen: lastLseq(store),
    items: [
      { id: ids.quote, title: '给老王报价', progress: '等财务给数', why: '答应了' },
      { id: ids.run, title: '旧库升级', progress: '跑完了', state: 'done', nextStep: '', why: '跑完了' },
    ],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' },
      { item: ids.run, block: run.id, role: 'start', why: '原话' },
      { item: ids.run, block: ran.id, role: 'result', why: '跑完了' },
    ],
  });
  const rename: HandIn = { basedOn: 1, seen: -1, items: [{ id: ids.run, title: '旧库升级（第二轮）', progress: '还要再跑一次', why: '你说没办完' }] };
  store.close();
  const tomorrow = new Date(now + DAY);
  const md = `${tomorrow.getMonth() + 1}月${tomorrow.getDate()}日`;
  const ymd = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

  const seen = await open(db, [
    { caret: -1, at: 'end' }, { type: '，还有一句' }, // not saved yet when the answer is pressed
    { answer: { title: '给老王报价', act: 'later', day: null } }, // 晚点办 asks its day in the block; Enter with none: nothing written
    { answer: { title: '给老王报价', act: 'later', day: 0, words: '等财务' } }, { peek: true }, // 0: put off to tomorrow, with why
    { answer: { title: '给老王报价', act: 'done', words: '财务给了数', by: 'blur' } }, // again, while its item block is the bottom of the page: under it; written by a press on the page
    { answer: { title: '旧库升级', act: 'not_done', by: 'again' } }, { peek: true }, // 1: no why; its button again: nothing new; Enter writes it
    { key: 'z', meta: true }, // undo: your typing, never an answer
    { caret: -1, at: 'end' }, { key: 'Enter' }, { key: 'Tab', shift: true }, { type: '再跑一次' }, // a line after that item block, not saved yet
    { answer: { title: '旧库升级', act: 'later', day: 1 } }, // saved first: the bottom is that line now, so a new item block
    { caret: 4, at: 'end' }, { type: 'X' }, { key: 'Backspace' }, // the item block's words: nothing
    { caret: 5, at: 0 }, { key: 'Tab', shift: true }, // a response out of its item block: nothing
    { caret: 6, at: 0 }, { key: 'Up', alt: true, shift: true }, // within it: moves
    { answer: { title: '给老王报价', act: 'withdraw' } }, { peek: true }, // 2: done taken back: struck through; put off again
    { answer: { title: '旧库升级', act: 'done', cancel: true } }, // asked, then Escape: nothing written
    { answer: { title: '旧库升级', act: 'done', by: 'blur' } }, // nothing typed, then a press on the page: nothing written (step 23's fourth round)
    { answer: { title: '旧库升级', act: 'done', hold: true } }, { answer: { title: '给老王报价', act: 'done', cancel: true } }, // nothing typed, then another item's answer: the first let go
    { wait: 800 },
    { handIn: rename }, { wait: 500 }, { peek: true }, // 3: renamed by a review (seen: now): the item block's words follow
    { wait: 800 },
  ]);
  type Draft = { tag: string | null; placeholder: string | null; inPlace: boolean; struck: boolean; words: string | null; days: string[]; title: string; focus: string | null; onGrid: boolean; side: string | null };
  type Answered = { acts: string[]; side: boolean; moved: boolean; wordsRight: number; pageTimeRight: number; draft: Draft | null; dayTaken?: { tag: string; days: string[]; focus: string | null }; draftOpen: boolean; again?: { open: boolean; focus: string | null }; notice: string; focused: boolean; caretLine: string | null };
  const [first, second, third, closedByReview, reopened, mine, cancelled, blurredEmpty, held, other] = seen.answered as Answered[];
  const four = ['办完了', '晚点办', '不办了', '非事项'];
  assert.deepEqual(first!.acts, ['写一句', ...four], 'pointed at: its answers, three characters each (step 24: 写一句 first)');
  assert.equal(first!.side, false, 'in place of how long it has been quiet');
  assert.equal(first!.moved, false, 'the row keeps its height');
  assert.equal(first!.wordsRight, first!.pageTimeRight, 'the last one\'s words end where the page\'s times end');
  // Decided at step 23's third round (B): the block it will write, under the row, as the page will show it.
  const d1 = first!.draft!;
  assert.deepEqual([d1.title, d1.tag, d1.struck, d1.focus, d1.onGrid], ['给老王报价', '晚点办', false, 'why', true], 'pressed: under its row, the block it will write: its tag, the caret where its words go, on the panel\'s grid');
  assert.ok(d1.side, 'and when, as a block\'s time');
  assert.equal(d1.placeholder, '理由', 'an empty field says what goes there (asked for at step 23\'s fourth round)');
  assert.equal(d1.days[0], '明天');
  assert.equal(d1.days.at(-1), '选一天', '晚点办: its days in the block first');
  assert.deepEqual([first!.draftOpen, first!.notice], [false, ''], 'Enter with no day: let go, nothing sent (main would refuse it, and say so)');
  assert.ok(seen.answered.every((a) => !(a as Answered).notice), 'nothing refused ' + JSON.stringify(seen.answered.map((a) => (a as Answered).notice))); // a held block records none
  assert.deepEqual(second!.dayTaken, { tag: `晚点办 · ${md}`, days: [], focus: 'why' }, 'a day taken: in its tag, the days gone, the caret still where its words go');
  assert.equal(second!.draftOpen, false, 'Enter writes it');
  assert.equal(second!.focused, true, 'the caret is given back to the page');
  assert.equal(second!.caretLine, '最后一句，还有一句', 'where it was: a press on an answer never moves the caret (no jump)');
  assert.deepEqual(third!.acts, ['写一句', ...four, '撤回'], 'put off: still answerable, and the put-off can be taken back');
  assert.deepEqual([third!.draft!.tag, third!.draft!.focus], ['办完了', 'why']);
  assert.equal(third!.draftOpen, false, 'the field losing the focus writes it too');
  assert.deepEqual(closedByReview!.acts, ['写一句', '还没完'], 'done by a review: only still open (and words, step 24)');
  assert.equal(closedByReview!.draft!.tag, '还没完');
  assert.deepEqual(closedByReview!.again, { open: true, focus: 'why' }, 'its button again: nothing new, the caret still in its words (a second press writing it was not a thing anyone would guess)');
  assert.equal(closedByReview!.draftOpen, false, 'Enter writes it, with no words');
  assert.deepEqual(reopened!.acts, ['写一句', ...four, '撤回'], 'said still open: answerable, and that can be taken back');
  assert.deepEqual(mine!.acts, ['写一句', '撤回'], 'closed by your own done: only 撤回 (and words, step 24)');
  const d6 = mine!.draft!;
  assert.deepEqual([d6.inPlace, d6.words, d6.struck], [true, '财务给了数', true], '撤回: the block it takes back, struck through where the panel shows it');
  assert.equal(mine!.draftOpen, false, 'and taken back at once: nothing to confirm (step 23\'s fourth round)');
  assert.equal(cancelled!.draft!.tag, '办完了');
  assert.equal(cancelled!.draftOpen, false, 'Escape lets it go');
  assert.equal(cancelled!.focused, true);
  assert.deepEqual([held!.draft!.title, other!.draft!.title, other!.draftOpen], ['旧库升级', '给老王报价', false], 'another item\'s answer pressed: the empty one before let go (nothing for it below), the new one grown');
  assert.deepEqual([blurredEmpty!.draft!.tag, blurredEmpty!.draftOpen], ['办完了', false], 'nothing typed, the focus gone: let go, nothing written (the database below has no answer for it)');

  const [later, after, back, renamed] = seen.panels;
  const heads = (p: typeof later) => p!.rows.filter((r) => !/^[○●]/.test(r)).map((r) => [...r.split(' | ').slice(0, 2), ...r.split(' | ').slice(2).filter((x) => /^(晚点|办完|不办|不算)$/.test(x))].join(' | ')); // its mark, its title, and how it stands at its right end (step 53)
  assert.deepEqual(heads(later), ['⚑ | 给老王报价 | 晚点', '✓ | 旧库升级 | 办完'], 'put off at once, without a review');
  assert.equal(later!.button, '晚点 1');
  assert.equal(later!.actsShown, 0, 'the pointer away: no answers showing, only how long each has been quiet');
  assert.deepEqual(heads(after), ['⚑ | 旧库升级', '✓ | 给老王报价 | 办完'], 'your done: among the closed, grey, three days (decided at the review); still open: open again');
  assert.ok(after!.rows.includes('● | 财务给了数 | 刚刚') || after!.rows.some((r) => r.startsWith('● | 财务给了数')), 'with why, as you wrote it');
  assert.deepEqual(heads(back), ['⚑ | 给老王报价 | 晚点', '⚑ | 旧库升级 | 晚点'], 'taken back: put off again, as the answer before it says');
  assert.deepEqual(heads(renamed), ['⚑ | 给老王报价 | 晚点', '⚑ | 旧库升级（第二轮） | 晚点']);

  const after2 = new Date(now + 2 * DAY);
  const md2 = `${after2.getMonth() + 1}月${after2.getDate()}日`;
  const ymd2 = `${after2.getFullYear()}-${String(after2.getMonth() + 1).padStart(2, '0')}-${String(after2.getDate()).padStart(2, '0')}`;
  assert.deepEqual(view(seen.rows), [
    '跟老王说了，周五前给他报价', '让 Codex 拿旧库试一遍升级', 'Codex 跑完了', '最后一句',
    '事项给老王报价', '  办完了财务给了数', `  晚点办 · ${md}等财务`,
    '事项旧库升级（第二轮）', '  还没完',
    '再跑一次',
    '事项旧库升级（第二轮）', `  晚点办 · ${md2}`,
  ], 'at the bottom of the page at once; why as the response\'s words; the second answer under the same item block (moved up within it); after a line of yours, a new one; the words follow the title');
  assert.deepEqual(seen.rows.map((r) => r.struck === true), seen.rows.map((r) => r.text === '办完了财务给了数'), 'only what was taken back is struck through, its tag too');
  assert.deepEqual(seen.db, [
    '跟老王说了，周五前给他报价', '让 Codex 拿旧库试一遍升级', 'Codex 跑完了', '最后一句',
    '{item} 给老王报价', '  {done, withdrawn} 财务给了数', `  {later ${ymd}} 等财务`,
    '{item} 旧库升级（第二轮）', '  {not_done} ',
    '再跑一次',
    '{item} 旧库升级（第二轮）', `  {later ${ymd2}} `,
  ], 'the typing saved before the answer, then taken back by undo; the answers written once, the one taken back marked so; the copies saved');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), seen.rows.map(() => false));
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('steps 24 and 25: an item\'s two ends on the page, 写一句 on the panel, and a block\'s menu (算进…, 另起事项, 不属于这件)', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const quote = store.add(text('跟老王说了，周五前给他报价'), { now: now - 4 * DAY });
  const friday = store.add(text('周五前要发'), { parent: quote.id, now: now - 4 * DAY + 60_000 });
  const money = store.add(text('财务那边先要一个大概的数'), { now: now - 3 * DAY });
  const lease = store.add(text('房东问续租的事'), { now: now - 2 * DAY });
  const mail = store.add(text('合同下周寄来'), { now: now - 2 * DAY + 60_000 });
  store.add(text('晚上和小周吃饭，他说老王那边其实不急'), { now: now - DAY });
  store.add(text('下午去取快递'), { now: now - DAY + 60_000 });
  const ids = { quote: uuidv7(), lease: uuidv7() };
  handIn(store, {
    basedOn: 0, seen: lastLseq(store),
    items: [{ id: ids.quote, title: '给老王报价', progress: '等财务给数', why: '答应了' }, { id: ids.lease, title: '回房东续租', progress: '要回他', why: '问了' }],
    blocks: [
      { item: ids.quote, block: quote.id, role: 'start', why: '原话' }, { item: ids.quote, block: money.id, role: 'mention', why: '财务' },
      { item: ids.quote, block: friday.id, role: 'mention', why: '日子' }, // under its start, on the same item: only the start is marked
      { item: ids.lease, block: lease.id, role: 'start', why: '原话' }, { item: ids.lease, block: mail.id, role: 'mention', why: '合同' },
    ],
  }, { now: now - DAY + 120_000 });
  const b4 = new Date(now + 4 * DAY);
  const put = respond(store, { item: ids.lease, answer: 'later', day: `${b4.getFullYear()}-${String(b4.getMonth() + 1).padStart(2, '0')}-${String(b4.getDate()).padStart(2, '0')}`, words: '等合同' }, now - 3_600_000);
  comment(store, { item: ids.lease, words: '中介说下周一寄' }, now - 3_000_000);
  // A review that takes the answer itself onto the item (found in 0.18.3: it then got a mark, under its own item block).
  handIn(store, { basedOn: 1, seen: lastLseq(store), items: [], blocks: [{ item: ids.lease, block: put.response.id, role: 'mention', why: '你说的' }] }, { now: now - 2_000_000 });
  store.add(text('最后一句'), { now: now - 60_000 });
  store.close();

  const back = new Date(now + 4 * DAY);
  const shots = process.env.WASTEBOOK_SHOTS; // a folder: pictures for the build log
  const seen = await open(db, [
    { itemLine: '事项回房东续租' }, { peek: true }, // step 25b: its line pressed: the panel at its item (put off, on the panel)
    { answer: { title: '给老王报价', act: 'comment', words: '老王说下周也行' } }, // 写一句: Enter writes it
    { answer: { title: '给老王报价', act: 'comment', by: 'blur' } }, // nothing typed, a press on the page: nothing written
    { rightClick: '晚上和小周吃饭，他说老王那边其实不急' }, { pickMenu: '算进…' }, { pickMenu: '给老王报价' },
    { rightClick: '下午去取快递' }, { pickMenu: '另起事项' },
    { imark: '财务那边先要一个大概的数' }, { pickMenu: '不属于这件' },
    { rightClick: '跟老王说了，周五前给他报价' }, { key: 'Escape' }, // where it started: no 不属于, that is 非事项
    { wait: 600 }, { peek: true },
    { strip: true }, { imark: '跟老王说了，周五前给他报价' }, { pickMenu: '给老王报价' }, // the panel hidden; the item's name pressed: open at it
    { peek: true },
    ...(shots ? [{ shot: join(shots, '24-light.png'), theme: 'light' }, { shot: join(shots, '24-dark.png'), theme: 'dark' }] : []),
    { panelHead: 'items' }, { peek: true }, { itemLine: '事项回房东续租' }, { peek: true }, // step 40b: 事项 folded, then an item's line pressed
  ]);
  type Mark = { n: string; title: string; closed: boolean; h: number; clear: boolean };
  type Ends = { text: string; mark?: Mark; story?: string }[];
  const x = seen as unknown as { ends: Ends; menus: ({ head: string | null; entries: string[] } | null)[]; panels: { open: boolean; found: string | null; foundIn: boolean | null }[] };
  const [quoteMenu, , collectMenu, startMenu, topMenu] = x.menus;
  assert.deepEqual(quoteMenu, { head: null, entries: ['算进…', '另起事项', '设成微习惯…'] }, 'a block on no item: put it on one, or start one from it (step 40: or make it a habit)');
  assert.deepEqual(collectMenu!.entries, ['# 给老王报价', '老王说下周也行 · 晚上和小周吃饭，他说老王那边其实不急', '不属于这件'], 'a mark pressed: its item\'s name, its follow-ups, newest first, with what was said; then 不属于这件');
  assert.deepEqual(startMenu, { head: null, entries: ['算进…', '另起事项', '设成微习惯…'] }, 'where an item started: no 不属于 (that is 非事项, on the panel)');
  assert.deepEqual(topMenu!.entries.slice(0, 1).concat(topMenu!.entries.slice(-1)), ['# 给老王报价', '下面还有 1 块也在这件上'], 'the topmost block of an item says how many under it the item holds; no 不属于 where it started');
  const opened = x.panels.at(-3)!;
  assert.deepEqual([opened.open, opened.found, opened.foundIn], [true, '给老王报价', true], 'its name pressed: the panel shown again, though it was hidden, at that item, in sight');
  const [foldedItems, unfolded] = (x.panels as unknown as { sections: string[]; found: string | null; foundIn: boolean | null }[]).slice(-2);
  assert.deepEqual(foldedItems!.sections, ['items folded'], 'step 40b: 事项 folded');
  assert.deepEqual([unfolded!.sections, unfolded!.found, unfolded!.foundIn], [['items'], '回房东续租', true], 'an item\'s line pressed while 事项 is folded: opened, at that item, in sight');

  assert.deepEqual(view(seen.rows), [
    '跟老王说了，周五前给他报价', '  周五前要发', '财务那边先要一个大概的数', '房东问续租的事', '合同下周寄来', '晚上和小周吃饭，他说老王那边其实不急', '下午去取快递',
    '事项回房东续租', `  晚点办 · ${back.getMonth() + 1}月${back.getDate()}日等合同`, '  中介说下周一寄',
    '最后一句',
    '事项给老王报价', '  老王说下周也行', '  晚上和小周吃饭，他说…', // a reference: ten characters (step 25b)
    '事项', // 另起事项: no title until a review gives one
    '事项给老王报价', '  财务那边先要一个大概… 跟这事无关', // the bottom is another item's now: a new item block
  ], 'each written at the bottom of the page: the comment and the buttons\' blocks under the item\'s item block while it is the bottom, the new item on its own');
  assert.deepEqual(seen.db.slice(11), [
    '{item} 给老王报价', '  老王说下周也行', '  ((晚上和小周吃饭，他说老王那边其实不急))', '{item} ', '{item} 给老王报价', '  ((财务那边先要一个大概的数)) 跟这事无关',
  ], 'references, as the page makes them; nothing more: the empty 写一句 wrote nothing');
  const ends = new Map(x.ends.map((e) => [e.text, e]));
  const mark = (n: string, title: string): Mark => ({ n, title, closed: false, h: 18, clear: true });
  assert.deepEqual(ends.get('跟老王说了，周五前给他报价')?.mark, mark('2', '给老王报价，跟进 2 次'), 'the way back: a mark at the right end, followed up twice (two item blocks)');
  assert.equal(ends.get('周五前要发'), undefined, 'under a block marked for the same item: no mark of its own');
  assert.equal(ends.get('财务那边先要一个大概的数'), undefined, 'taken off with 不属于这件: no mark');
  assert.deepEqual(ends.get('晚上和小周吃饭，他说老王那边其实不急')?.mark, mark('2', '给老王报价，跟进 2 次'), '算进: on the item at once; the words keep clear of the mark');
  assert.deepEqual(ends.get('下午去取快递')?.mark, mark('1', '事项，跟进 1 次'), '另起事项: an item, not titled yet');
  // Step 25b: an item block has no second line any more; its line goes to the panel.
  assert.deepEqual(x.ends.filter((e) => e.story !== undefined), [], 'no item block says again where it started');
  const revealed = x.panels[0]!;
  assert.deepEqual([revealed.open, revealed.found, revealed.foundIn, (seen as unknown as { cards: unknown[] }).cards[0]], [true, '回房东续租', true, null], 'the way forward: its line pressed, the panel at its item, in sight; no card');
  assert.deepEqual(ends.get('合同下周寄来')?.mark, mark('1', '回房东续租，跟进 1 次'));
  assert.deepEqual(x.ends.filter((e) => e.mark && /等合同|中介说/.test(e.text)), [], 'nothing under an item block is marked for its own item: it is that item\'s already');

  const p = seen.panels[1];
  const heads = p!.rows.filter((r) => !/^[○●]/.test(r)).map((r) => r.split(' | ').slice(0, 2).join(' | '));
  assert.deepEqual(heads, ['⚑ | 给老王报价', '⚑ | 下午去取快递', '⚑ | 回房东续租'], 'the panel at once: the new item shows the words it started from in its title\'s place');
  assert.ok(p!.rows.includes('● | 晚上和小周吃饭，他说老王那边其实不急 | 刚刚') || p!.rows.some((r) => r.startsWith('● | 晚上和小周吃饭')), 'the block put on it, on its thread');
  assert.ok(!p!.rows.some((r) => r.startsWith('● | 财务那边先要')), 'the one taken off, off');
  const said = seen.answered as { acts: string[]; draft: { tag: string | null; placeholder: string | null; focus: string | null } | null; draftOpen: boolean }[];
  assert.deepEqual(said[0]!.acts, ['写一句', '办完了', '晚点办', '不办了', '非事项'], '写一句 first among the buttons');
  assert.deepEqual([said[0]!.draft!.tag, said[0]!.draft!.placeholder, said[0]!.draft!.focus], [null, '', 'why'], 'the block it will write: no tag, an empty field, the caret in it');
  assert.equal(said[1]!.draftOpen, false);
  assert.deepEqual(seen.rows.map((r) => r.unsaved), seen.rows.map(() => false));
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 25b: an item block\'s line, pressed, opens its card when the panel no longer has it: how it ended, where it started and its last block; 还没完 opens it again; a merged one goes to where it went', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const a = store.add(text('让 Codex 拿旧库试一遍升级'), { now: now - 7 * DAY });
  const b = store.add(text('第一遍报错了'), { now: now - 7 * DAY + 60_000 });
  const c = store.add(text('改了迁移再跑'), { now: now - 7 * DAY + 120_000 });
  const d = store.add(text('Codex 跑完了，旧库都能打开'), { now: now - 7 * DAY + 180_000 });
  const e = store.add(text('这个月房租还没交'), { now: now - 7 * DAY + 240_000 });
  const g = store.add(text('合同要寄给中介'), { now: now - 7 * DAY + 270_000 });
  const f = store.add(text('房东说月底前交'), { now: now - 7 * DAY + 300_000 });
  const ids = { old: uuidv7(), rent: uuidv7(), rent2: uuidv7(), sent: uuidv7() };
  handIn(store, {
    basedOn: 0, seen: lastLseq(store),
    items: [{ id: ids.old, title: '旧库升级', progress: '等 Codex 跑完', why: '派了' }, { id: ids.rent, title: '交房租', progress: '', why: '…' }, { id: ids.rent2, title: '房租', progress: '月底前交；房东说可以转账，也可以等中介来的时候一起交，押金那边还要再问一下能不能少押一个月', why: '…' }, { id: ids.sent, title: '寄合同', progress: '', why: '…' }],
    blocks: [
      { item: ids.old, block: a.id, role: 'start', why: '原话' }, { item: ids.old, block: b.id, role: 'mention', why: '…' }, { item: ids.old, block: c.id, role: 'mention', why: '…' },
      { item: ids.rent, block: e.id, role: 'start', why: '原话' }, { item: ids.rent2, block: f.id, role: 'start', why: '原话' },
      { item: ids.sent, block: g.id, role: 'start', why: '原话' },
    ],
  }, { now: now - 6 * DAY });
  comment(store, { item: ids.old, words: '催了一次' }, now - 6 * DAY + 60_000);
  comment(store, { item: ids.rent, words: '记得交' }, now - 6 * DAY + 120_000);
  comment(store, { item: ids.sent, words: '地址在微信里' }, now - 6 * DAY + 180_000);
  handIn(store, {
    basedOn: 1, seen: lastLseq(store),
    items: [{ id: ids.old, state: 'done', progress: '跑完了，旧库都能打开', why: '跑完了' }, { id: ids.rent, state: 'gone', mergedInto: ids.rent2, why: '同一件' }],
    blocks: [{ item: ids.old, block: d.id, role: 'result', why: '跑完了' }],
  }, { now: now - 5 * DAY });
  const posted = store.add(text('合同寄出去了'), { now: now - 7 * DAY + 330_000 });
  handIn(store, { basedOn: 2, seen: lastLseq(store), items: [{ id: ids.sent, state: 'done', progress: '寄了', why: '寄了' }], blocks: [{ item: ids.sent, block: posted.id, role: 'result', why: '寄了' }] }, { now: now - DAY }); // closed yesterday: still on the panel
  store.add({ v: 1, runs: [{ t: '又看了一遍 ' }, { t: a.content.runs[0]!.t, r: a.id }, { t: ' 那一段' }] }, { now: now - 120_000 }); // a reference, as the pictures show it
  store.add(text('最后一句'), { now: now - 60_000 });
  store.close();

  const shots = process.env.WASTEBOOK_SHOTS;
  const seen = await open(db, [
    { itemLine: '事项寄合同' }, { peek: true }, // closed yesterday: on the panel still, at it; no card
    { wait: 1500 }, // the mark on the row it opened at fades (1.4 s)
    { itemLine: '事项旧库升级' }, // closed five days ago: off the panel, its card
    ...(shots ? [{ shot: join(shots, '25b-card-light.png'), theme: 'light' as const }, { shot: join(shots, '25b-card-dark.png'), theme: 'dark' as const }] : []),
    { pickCard: '还没完' }, { peek: true }, // open again: on the panel, at it
    ...(shots ? [{ shot: join(shots, '25b-panel-light.png'), theme: 'light' as const }, { shot: join(shots, '25b-panel-dark.png'), theme: 'dark' as const }] : []),
    { wait: 1500 }, // the mark on the row it opened at fades (1.4 s)
    { itemLine: '事项交房租' }, // merged: where it went
    { pickCard: '并进了「房租」' }, { peek: true },
  ]) as unknown as { cards: ({ tag: string; title: string; quote: string | null; rows: string[]; into: string | null; button: string | null; caret: string | null } | null)[]; panels: { open: boolean; found: string | null; foundIn: boolean | null; rows: string[] }[]; db: string[]; logs: string[]; rows: { unsaved: boolean }[] };
  const [sent, old, rent] = seen.cards;
  assert.equal(sent, null, 'closed yesterday: no card');
  assert.deepEqual([seen.panels[0]!.found, seen.panels[0]!.foundIn], ['寄合同', true], 'the panel at it, among the closed');
  assert.deepEqual(old, {
    tag: '办完', title: '旧库升级', quote: '跑完了，旧库都能打开',
    rows: ['○ 让 Codex 拿旧库试一遍升级', '另有 2 块', '● Codex 跑完了，旧库都能打开'],
    into: null, button: '还没完', caret: old!.caret,
  }, 'how it ended, where it stands, where it started and its last block, and 还没完');
  assert.notEqual(old!.caret, 'item', 'the press put no caret in the item block');
  const [, reopened, went] = seen.panels;
  assert.deepEqual([reopened!.open, reopened!.found, reopened!.foundIn], [true, '旧库升级', true], '还没完: open again, the panel at it');
  assert.ok(reopened!.rows.some((r) => r.startsWith('⚑ | 旧库升级')), 'an open item again');
  assert.deepEqual(seen.db.slice(-2), ['{item} 旧库升级', '  {not_done} '], 'written as on the panel: 还没完 under an item block at the bottom');
  assert.deepEqual([rent!.tag, rent!.title, rent!.into, rent!.button], ['并入', '交房租', '并进了「房租」', null], 'merged: where it went, nothing to open again');
  assert.deepEqual([went!.found, went!.foundIn], ['房租', true], 'its name pressed: the item it went into, on the panel');
  assert.deepEqual(seen.rows.map((r) => r.unsaved), seen.rows.map(() => false));
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('steps 24 and 25, second round: a long line keeps clear of its item mark', { skip }, async () => {
  const { db, store } = scratch();
  const now = Date.now();
  const b = store.add(text('测试出现问题了：这个事项的标识有长度问题，这一行写得很长很长，长到一行放不下，要折到第二行去才行，看它会不会压到右边的标记'), { now: now - 60_000 });
  const item = uuidv7();
  handIn(store, {
    basedOn: 0, seen: lastLseq(store),
    items: [{ id: item, title: '测试 Wastebook 24+25 步并升级生产版', progress: '测试中', why: '测试' }],
    blocks: [{ item, block: b.id, role: 'start', why: '原话' }],
  }, { now });
  store.close();
  const seen = await open(db, [{ wait: 300 }]) as unknown as { ends: { text: string; mark?: { h: number; clear: boolean; title: string } }[]; logs: string[] };
  const e = seen.ends.find((x) => x.text.startsWith('测试出现问题了'));
  assert.deepEqual([e?.mark?.h, e?.mark?.clear, e?.mark?.title], [18, true, '测试 Wastebook 24+25 步并升级生产版'], 'one small mark, however long the title; the words wrap before it');
  assert.deepEqual(seen.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 40: a habit shows its settings; set, changed and taken back from the right-click form; each record its own line', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const look = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 4, seconds: 20 }, now: now - 2 * DAY });
  store.add(text('倒完水，提肛 30 次'), { now: now - 2 * DAY + 60_000 });
  markHabit(store, look.id, { by: 'self', now: now - DAY }); // yesterday's, the last block of its day
  markHabit(store, look.id, { by: 'reminder', words: '眼睛有点干', now: now - 120_000 });
  markHabit(store, look.id, { by: 'self', amount: 2, now: now - 60_000 });
  store.add(text('下午和财务对了数'), { now: now - 30_000 });
  store.close();
  const shots = process.env.WASTEBOOK_SHOTS;
  const seen = await open(db, [
    { habitsSeen: true }, { tap: 'h2 .ticks', k: 1 }, { habitsSeen: true },
    { rightClick: '倒完水，提肛 30 次' }, { pickMenu: '设成微习惯…' }, { habitForm: { times: '2', amount: '30' } }, // a choice, then the box
    { habitsSeen: true },
    { rightClick: '倒完水，提肛 30 次' }, { pickMenu: '微习惯…' }, { habitForm: { seconds: '5' } }, // 其他…: not a length a habit takes, nothing changes
    { rightClick: '倒完水，提肛 30 次' }, { pickMenu: '微习惯…' }, { habitForm: { seconds: '90', paused: true } }, // 其他…: one it takes
    { rightClick: '下午和财务对了数' }, { pickMenu: '设成微习惯…' }, { habitForm: { off: true } },
    { rightClick: '眼睛有点干' }, // a record: no menu
    { caret: 2, at: 'end' }, { key: 'Tab' }, { wait: 700 }, // Tab in a record: it stays at the top level
    { habitsSeen: true },
    ...(shots ? [{ shot: join(shots, '40-page-light.png'), theme: 'light' }, { shot: join(shots, '40-page-dark.png'), theme: 'dark' },
      { rightClick: '远眺 20 秒' }, { pickMenu: '微习惯…' }, { shot: join(shots, '40-light.png'), theme: 'light' }, { shot: join(shots, '40-dark.png'), theme: 'dark' }, { habitForm: { escape: true } }] : []),
  ]);
  type Row = { text: string; kind: string | null; tag: string | null; count: string | null; dots: string; time: string | null; log: string | null; top: number; left: number; h: number; depth: number; unsaved: boolean; bullet: 'dot' | 'tick' | null };
  type View = { form: boolean; caretIn: boolean; rows: Row[]; ticks: string[] };
  type Group = { question: string; choices: string[]; chosen: string | null; box: string | null };
  type Form = { name: string; sum: string; times: Group; seconds: Group; amount: { question: string; value: string; none: string | null }; pause: string; off: string; focus: string | null; inView: boolean; underLine: boolean | null; underRow: boolean | null };
  const x = seen as unknown as { menus: ({ entries: string[] } | null)[]; forms: Form[]; habitViews: View[]; db: string[]; logs: string[] };
  const [first, opened, after, last] = x.habitViews;
  const row = (v: View, t: string, kind = 'habit_log') => v.rows.find((r) => r.text === t && r.kind === kind)!;
  const habit = row(first!, '远眺 20 秒', 'habit');
  assert.equal(habit.count, '每天 4 次，每次 20 秒', 'after its words, what it is set to');
  assert.equal(habit.tag, 'habit-tag:习惯', 'tagged as an item is');
  assert.deepEqual(first!.rows.filter((r) => r.kind !== 'habit').map((r) => r.tag), [null, null, null], 'no tag on anything else here: records have their ✓');
  const logs = first!.rows.filter((r) => r.kind === 'habit_log');
  assert.deepEqual(logs.map((l) => [l.log, l.text]), [['远眺 20 秒 · ', '眼睛有点干']], 'its habit, then its own words; the two with none are no line of the page (step 53)');
  assert.deepEqual(first!.ticks.map((t) => t.split(' ')[1]), ['0', '1', '1'], 'but counted by their days\' headers');
  const shown = opened!.rows.filter((r) => r.kind === 'habit_log');
  assert.deepEqual(shown.map((l) => [l.log, l.text]), [['远眺 20 秒 · ', '眼睛有点干'], ['远眺 20 秒 · 做了 2', '']], 'today\'s ✓ pressed: in its place, its habit and how many');
  assert.deepEqual(shown.map((l) => l.bullet), ['tick', 'tick'], 'a ✓ where the bullet would be');
  assert.ok(logs.every((l) => l.time !== null && /\d\d:\d\d/.test(l.time)), 'its time on the right, as any block\'s');
  assert.ok(shown[1]!.top >= shown[0]!.top + 24 && shown[1]!.left === shown[0]!.left, 'each record its own line');
  assert.deepEqual(shown.map((l) => l.h), [LINE, LINE], 'a record\'s line is a line');
  assert.deepEqual(x.menus.slice(0, 5).map((m) => m?.entries ?? null), [ // (a sixth, for the pictures)
    ['另起事项', '设成微习惯…'], ['另起事项', '微习惯…'], ['另起事项', '微习惯…'], ['另起事项', '设成微习惯…'], null,
  ], 'on a block: 设成微习惯…; on a habit: 微习惯…; on a record: nothing');
  const { edges, ...form0 } = x.forms[0] as unknown as { edges: { lefts: number[]; controls: number[]; rights: number[]; heights: number[] } };
  // Step 42, at acceptance: the form on one left edge, its choices on one more, one right edge, one height.
  assert.deepEqual([edges.lefts.length, edges.controls.length, edges.rights.length, edges.heights], [1, 1, 1, [28]], `edges ${JSON.stringify(edges)}`);
  assert.deepEqual(form0, {
    name: '倒完水，提肛 30 次', sum: '每天 3 次',
    times: { question: '每天提醒几次', choices: ['1', '2', '3', '4', '6', '8', '其他…'], chosen: '3', box: null },
    seconds: { question: '每次做多久', choices: ['不计时', '20 秒', '1 分钟', '2 分钟', '5 分钟', '其他…'], chosen: '不计时', box: null },
    amount: { question: '每次做多少', value: '', none: '不记' },
    pause: '暂停提醒=false', off: '不再是微习惯', focus: 'form', inView: true, underLine: true, underRow: null,
  }, 'it opens on 3 a day, under the habit\'s line, ready for Esc or Enter');
  assert.deepEqual([x.forms[1]!.sum, x.forms[1]!.times.chosen, x.forms[1]!.amount], ['每天 2 次，每次做 30', '2', { question: '每次做多少', value: '30', none: null }]);
  assert.deepEqual([x.forms[2]!.seconds.chosen, x.forms[2]!.seconds.box], ['不计时', null], '5 seconds was never taken');
  const changed = row(after!, '倒完水，提肛 30 次', 'habit');
  assert.equal(changed.count, '每天 2 次，每次做 30');
  assert.deepEqual([after!.form, after!.caretIn], [false, true], 'Enter closes it; the caret is back on the page');
  const paused = row(last!, '倒完水，提肛 30 次', 'habit');
  assert.equal(paused.count, '已暂停，每天 2 次，每次 1 分 30 秒，每次做 30');
  assert.equal(row(last!, '下午和财务对了数', null as unknown as string)?.tag ?? null, null, '不再是微习惯: no tag left');
  assert.deepEqual(last!.rows.filter((r) => r.kind === 'habit_log').map((r) => [r.depth, r.unsaved]), [[0, false], [0, false]], 'Tab in a record did nothing: still at the top level, nothing left unsaved');
  assert.deepEqual(x.db, ['{habit 4, 20s} 远眺 20 秒', '{habit 2, 90s, 30, paused} 倒完水，提肛 30 次', '{did} ', '{did} 眼睛有点干', '{did} ', '下午和财务对了数'],
    'each change saved; 5 seconds never written; 不再是微习惯 made it text again');
  assert.deepEqual(x.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 40b: the panel\'s 习惯 section lists every habit, paused last; a right press changes one set long ago without going to it; scrolled to, it changes on the page too; the section folds, kept', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const long = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 4, seconds: 20 }, now: now - 60 * DAY });
  for (let i = 0; i < 300; i++) store.add(text(`中间的第 ${i} 句`), { now: now - 50 * DAY + i * 3_600_000 });
  store.add(text('倒完水，提肛'), { kind: 'habit', props: { times: 1, amount: 30, paused: true }, now: now - 2 * DAY });
  const walk = store.add(text('站起来走一圈'), { kind: 'habit', props: { times: 2 }, now: now - 2 * DAY + 60_000 });
  markHabit(store, long.id, { by: 'self', now: now - 180_000 });
  markHabit(store, long.id, { by: 'reminder', now: now - 120_000 });
  markHabit(store, walk.id, { by: 'self', now: now - 60_000 });
  store.add(text('下午和财务对了数'), { now: now - 30_000 });
  store.add(text('交报销单'), { kind: 'todo', props: { done: false }, now: now - 20_000 }); // under the section on the panel
  store.close();
  const shots = process.env.WASTEBOOK_SHOTS;
  const seen = await open(db, [
    { panelSays: '待办 1' }, { habitsSeen: true }, { panelHabits: true }, { panelSections: true },
    ...(shots ? [{ shot: join(shots, '40b-light.png'), theme: 'light' }, { shot: join(shots, '40b-dark.png'), theme: 'dark' }] : []),
    { panelHabitRight: '远眺 20 秒' }, { habitForm: { times: '6' } }, // not on the page: written through main
    { panelHabits: true }, { habitsSeen: true },
    { panelHabitRight: '倒完水，提肛' }, { habitForm: { paused: true } }, // paused no longer: it moves up
    { panelHabits: true },
    { edge: 'top' }, { habitsSeen: true }, // scrolled up to it (step 41: a press on its row opens the bar)
    { panelHabitRight: '远眺 20 秒' }, { habitForm: { amount: '10' } }, // on the page now: shown there at once
    { habitsSeen: true },
    ...(shots ? [{ panelHabitRight: '站起来走一圈' }, { shot: join(shots, '40b-form-light.png'), theme: 'light' }, { shot: join(shots, '40b-form-dark.png'), theme: 'dark' }, { habitForm: { escape: true } }] : []),
    { panelHead: 'habits' }, { panelHabits: true }, // folded
    { panelHead: 'habits', twice: true }, { panelHabits: true }, // opened and folded again before the first slide ends
    { panelHead: 'todos' }, { panelSections: true }, // asked for after trying it: every section folds
  ]);
  type PRow = { cls: string; ring: number; full: boolean; says: string | null; words: string; end: string; h: number; wordsColor: string; markShown: boolean; hoverShown: boolean; textLeft: number; endRight: number | null };
  type Section = { first: boolean; head: string; expanded: string; title: string; boxH: number; paneH: number; hidden: boolean; after: string | null; rows: PRow[] };
  type Row = { text: string; kind: string | null; count: string | null; dots: string; left: number; depth: number; unsaved: boolean };
  type Form = { name: string; sum: string; focus: string | null; inView: boolean; underLine: boolean | null; underRow: boolean | null };
  type Line = { name: string; head: string; button: boolean; expanded: string | null; open: boolean; boxH: number; lineLeft: number; pageLeft: number | null; rowLeft: number | null; lineH: number; review: string | null; reviewRight: number | null; sideRight: number | null; firstRowGap: number | null };
  const x = seen as unknown as { panelHabits: Section[]; panelSections: Line[][]; habitViews: { rows: Row[] }[]; forms: Form[]; habitFolds: { head: number; edge: number; next: number | null }[][]; settingsFile: { panelFolded?: string[] } | null; db: string[]; logs: string[] };
  const [start, changed, unpaused, folded, twice] = x.panelHabits;
  const words = (s: Section) => s.rows.map((r) => [r.words, Math.round(r.ring * 100), r.end]);
  assert.deepEqual([start!.first, start!.head, start!.expanded, start!.title, start!.hidden], [true, '习惯 3/6', 'true', '收起', false], 'at the panel\'s top, open: its line counts the habits not paused');
  assert.deepEqual(words(start!), [['远眺 20 秒', 50, '2/4'], ['站起来走一圈', 50, '1/2'], ['倒完水，提肛', 0, '已暂停']], 'as written, paused last; a ring as full as today is done');
  assert.deepEqual(start!.rows.map((r) => [r.cls, r.h]), [['row habit', LINE], ['row habit', LINE], ['row habit paused', LINE]], 'a line a row');
  assert.notEqual(start!.rows[2]!.wordsColor, start!.rows[0]!.wordsColor, 'paused: grey');
  assert.deepEqual(start!.rows.map((r) => r.says), ['今天 2/4', '今天 1/2', null], 'the ring, read out');
  assert.deepEqual(start!.rows.map((r) => [r.markShown, r.hoverShown]), [[true, true], [true, true], [true, true]], 'the box that folds them does not cut their marks, or the ground under the pointer (found in the screenshot)');
  // Asked for after trying it: each section led by its line, 待办 too; step 53: its words where the page's start.
  const [lines, linesAfter] = x.panelSections;
  assert.deepEqual(lines!.map((l) => [l.name, l.head, l.button, l.expanded, l.lineH, l.firstRowGap]), [['habits', '习惯 3/6', true, 'true', LINE, 0], ['todos', '待办 1', true, 'true', LINE, 0]], 'a line each, a row high, its first row right under it');
  for (const l of lines!) assert.ok(l.pageLeft !== null && l.rowLeft !== null && Math.abs(l.lineLeft - l.pageLeft) <= 1 && Math.abs(l.lineLeft - l.rowLeft) <= 1, `${l.name}: its words start where the page's and its rows' do (${l.lineLeft} vs ${l.pageLeft}, ${l.rowLeft})`);
  const page0 = x.habitViews[0]!.rows;
  assert.ok(!page0.some((r) => r.text === '远眺 20 秒'), 'the habit set long ago is not on the page');
  const top = page0.find((r) => r.text === '下午和财务对了数')!;
  assert.ok(start!.rows.every((r) => Math.abs(r.textLeft - top.left) <= 1), `its words start where the page's do (${start!.rows.map((r) => r.textLeft)} vs ${top.left})`);
  assert.deepEqual([x.forms[0]!.name, x.forms[0]!.sum, x.forms[0]!.focus, x.forms[0]!.inView, x.forms[0]!.underLine, x.forms[0]!.underRow], ['远眺 20 秒', '每天 4 次，每次 20 秒', 'form', true, null, true], 'its form opens under its row, though not on the page');
  assert.deepEqual(words(changed!)[0], ['远眺 20 秒', 33, '2/6'], 'changed, and the panel shows it at once');
  assert.equal(changed!.head, '习惯 3/8');
  assert.ok(!x.habitViews[1]!.rows.some((r) => r.text === '远眺 20 秒'), 'still not on the page: nothing was loaded to change it');
  assert.deepEqual(words(unpaused!).map((r) => r[0]), ['远眺 20 秒', '倒完水，提肛', '站起来走一圈'], 'not paused: as written among the others');
  assert.deepEqual(words(unpaused!)[1], ['倒完水，提肛', 0, ''], 'once a day: the ring says it, no 0/1 (step 53)');
  const there = x.habitViews[2]!.rows.find((r) => r.text === '远眺 20 秒' && r.kind === 'habit');
  assert.equal(there?.count, '每天 6 次，每次 20 秒', 'scrolled to: on the page, as main wrote it');
  const mirrored = x.habitViews[3]!.rows.find((r) => r.text === '远眺 20 秒' && r.kind === 'habit')!;
  assert.deepEqual([mirrored.count, mirrored.unsaved], ['每天 6 次，每次 20 秒，每次做 10', false], 'changed from the panel while on the page: shown there at once, nothing left to save');
  assert.deepEqual([folded!.head, folded!.expanded, folded!.title, folded!.boxH], ['习惯 3/9', 'false', '展开', 0], 'folded: its line only');
  assert.ok(Math.abs(folded!.paneH - (unpaused!.paneH - unpaused!.boxH)) <= 1, `and the panel as tall as what it holds: shorter by the rows folded away (${unpaused!.paneH} - ${unpaused!.boxH} → ${folded!.paneH})`);
  const frames = x.habitFolds[0]!;
  assert.ok(frames.length >= 3, `it slides (${frames.length} frames)`);
  assert.ok(frames.every((f) => Math.abs(f.head - frames[0]!.head) < 1), 'its line holds still');
  assert.ok(frames.every((f) => f.next !== null && Math.abs((f.edge - f.next) - (frames[0]!.edge - frames[0]!.next!)) < 1.5), `what is under it moves with the edge, on the same frames (${frames.map((f) => Math.round(f.edge - f.next!))})`);
  assert.ok(frames[1]!.edge > frames.at(-1)!.edge + 4, 'and the edge slides up, not at once');
  assert.deepEqual([twice!.expanded, twice!.boxH, twice!.paneH], ['false', 0, folded!.paneH], 'pressed twice quickly: folded, at its folded height');
  assert.deepEqual(linesAfter!.map((l) => [l.name, l.open, l.expanded, l.boxH]), [['habits', false, 'false', 0], ['todos', false, 'false', 0]], '待办 folds too: its line only');
  assert.deepEqual(x.settingsFile?.panelFolded, ['habits', 'todos'], 'kept on this computer');
  assert.deepEqual(x.db.filter((l) => l.startsWith('{habit')), ['{habit 6, 20s, 10} 远眺 20 秒', '{habit 1, 30} 倒完水，提肛', '{habit 2} 站起来走一圈'], 'each change written');
  assert.deepEqual(x.logs.filter((l) => /^(error|warning)/.test(l)), []);
  // Opened again: still folded; its line opens it.
  const again = await open(db, [{ panelSections: true }, { panelHabits: true }, { panelHead: 'habits' }, { panelHabits: true }, { panelHead: 'habits', twice: true }, { panelHabits: true }]);
  const y = again as unknown as { panelHabits: Section[]; panelSections: Line[][]; settingsFile: { panelFolded?: string[] } | null };
  assert.deepEqual(y.panelSections[0]!.map((l) => [l.name, l.open]), [['habits', false], ['todos', false]], 'both folded as left');
  assert.deepEqual(y.panelHabits.map((s) => [s.expanded, s.boxH > 0]), [['false', false], ['true', true], ['true', true]], 'folded as left; opened by its line');
  assert.deepEqual([y.panelHabits[2]!.boxH, y.panelHabits[2]!.paneH], [y.panelHabits[1]!.boxH, y.panelHabits[1]!.paneH], 'pressed twice quickly: open, at its open height');
  assert.deepEqual(y.settingsFile?.panelFolded, ['todos']);
});

test('step 41: the habit bar: a press on a habit (on the panel, or after its words on the page) brings it up at the bottom; 做了 writes a log at the bottom of the page; the caret stays above it', { skip }, async () => {
  const { db, store } = scratch();
  const DAY = 86_400_000;
  const now = Date.now();
  const look = store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 2, seconds: 20 }, now: now - 60 * DAY });
  for (let i = 0; i < 300; i++) store.add(text(`中间的第 ${i} 句`), { now: now - 50 * DAY + i * 3_600_000 });
  const water = store.add(text('倒完水，提肛 30 次'), { kind: 'habit', props: { times: 3, amount: 30 }, now: now - 2 * DAY });
  markHabit(store, look.id, { by: 'self', now: now - 120_000 }); // today: one of two
  markHabit(store, look.id, { by: 'self', now: now - DAY }); // yesterday: two, done
  markHabit(store, look.id, { by: 'reminder', now: now - DAY + 60_000 });
  for (let i = 0; i < 12; i++) store.add(text(`最近的第 ${i} 句`), { now: now - 3_600_000 + i * 60_000 });
  store.close();
  const shots = process.env.WASTEBOOK_SHOTS;
  const seen = await open(db, [
    { caret: -3, at: 'end' }, { rowTop: { row: -3, y: 900 - 60 } }, // the caret's line near the window's bottom
    { panelLine: '远眺 20 秒' }, { habitBar: {} }, // up: the line moved above it
    { key: 'Enter' }, { type: '一' }, { key: 'Enter' }, { type: '二' }, { key: 'Enter' }, { type: '三' }, { key: 'Enter' }, { type: '四' }, { key: 'Enter' }, { type: '五' }, { key: 'Enter' }, { type: '六' }, { key: 'Enter' }, { type: '七' }, { key: 'Enter' }, { type: '八' },
    { habitBar: {} }, // written past it: still above it
    { habitBar: { tap: '.when' } }, { habitBar: {} }, // a press on it, not in a box: the caret stays in the page
    ...(shots ? [{ shot: join(shots, '41-light.png'), theme: 'light' }, { shot: join(shots, '41-dark.png'), theme: 'dark' }] : []),
    { habitBar: { words: '眼睛有点干', press: '做了' } }, { habitBar: {} }, { wait: 300 }, { habitsSeen: true }, { panelHabits: true },
    { hcount: '倒完水，提肛 30 次' }, { habitBar: { amount: '25', enter: true } }, { wait: 300 }, { habitsSeen: true },
    { hcount: '倒完水，提肛 30 次' }, { habitBar: { escape: true } }, { habitBar: {} }, // let go: nothing written
    { hcount: '倒完水，提肛 30 次' }, { habitBar: { amount: '三十', press: '做了' } }, { habitBar: { press: '这次不做' } }, // a count it cannot take: stays, nothing written
    { hcount: '倒完水，提肛 30 次' }, { panelLine: '远眺 20 秒' }, { habitBar: { press: '这次不做' } }, // another habit: its bar in place of the first
    { wait: 300 }, { habitsSeen: true },
    { hcount: '倒完水，提肛 30 次' }, { caret: -1, at: 'end' }, { key: 'Enter' }, { type: '刚写完这句' }, { habitBar: { press: '做了' } }, // Enter after the last log (no words of its own): a new line; typed, not saved yet, then 做了
    { wait: 900 }, { habitsSeen: true },
    // Step 42 (at acceptance): the timer waits for 开始, and runs only while the app is in front.
    { panelLine: '远眺 20 秒' }, { wait: 1300 }, { habitBar: { press: '开始 · 20 秒' } }, { wait: 2300 }, { habitBar: { away: true } }, { habitBar: {} }, { wait: 2200 },
    { habitBar: { back: true } }, { wait: 1300 }, { habitBar: { press: '这次不做' } },
  ]);
  type Bar = { habit: string; name: string; tag: string | null; when: string; timer: string | null; gone: number | null; week: string; dayNames: string; today: string | null; running: boolean; up: boolean; hasFocus: boolean; amount: string | null; words: string; placeholder: string; buttons: string[]; bottom: number; height: number; left: number; right: number; win: { w: number; h: number }; lineH: number; nameLeft: number; pageLeft: number | null; weeksRight: number; pageRight: number | null; lineLeft: number; lineRight: number; lineFont: string; pageFont: string | null; doneRight: number; goLeft: number | null; buttonHeights: number[]; amountMid: number | null; wordsMid: number; foot: string; caretBottom: number | null; barTop: number; focus: string | null; railBottom: number | null };
  type Row = { text: string; kind: string | null; log: string | null; count: string | null; depth: number; unsaved: boolean };
  type PRow = { words: string; end: string };
  const x = seen as unknown as { habitBars: (Bar | null)[]; habitViews: { rows: Row[]; ticks: string[] }[]; panelHabits: { head: string; rows: PRow[] }[]; db: string[]; logs: string[] };
  const [up, written, , tapped, , gone, water1, , closed, , bad, other] = x.habitBars;
  assert.ok(up, 'a press on its row on the panel brings it up');
  assert.deepEqual([up!.name, up!.tag, up!.timer, up!.gone, up!.amount, up!.words, up!.placeholder, up!.buttons], ['远眺 20 秒', null, '开始 · 20 秒', 0, null, '', '', ['开始 · 20 秒', '这次不做', '做了']], 'its name, no tag, the timer waiting to be pressed (no count box: it has no usual count), an empty box for the words, two buttons');
  assert.match(up!.when, /^\d\d:\d\d · 今天第 2 次$/);
  // Step 42 (at acceptance): this week, Monday first, each day under its name; today marked.
  const at = (new Date().getDay() + 6) % 7;
  assert.deepEqual([up!.dayNames, up!.today, up!.week.length], ['一二三四五六日', '一二三四五六日'[at], 7]);
  assert.equal(up!.week[at], '◐', `today: one of two (${up!.week})`);
  if (at > 0) assert.equal(up!.week[at - 1], '●', 'yesterday: two of two');
  assert.equal(up!.week.slice(at + 1), '·'.repeat(6 - at), 'the days to come: still to come');
  assert.deepEqual([up!.left, up!.right, up!.bottom], [0, up!.win.w, up!.win.h], 'along the window\'s bottom, its whole width');
  assert.equal(up!.lineH, LINE, 'lines of the page\'s height');
  assert.ok(up!.pageLeft !== null && Math.abs(up!.nameLeft - up!.pageLeft) <= 1, `its words start where the page's do (${up!.nameLeft} vs ${up!.pageLeft})`);
  // Step 42, at acceptance: everything on the page's edges, one height of button.
  assert.ok(up!.pageRight !== null && Math.abs(up!.weeksRight - up!.pageRight) <= 1, `its week's last day name ends where the page's times end (${up!.weeksRight} vs ${up!.pageRight})`);
  assert.ok(Math.abs(up!.lineLeft - up!.pageLeft!) <= 1 && Math.abs(up!.lineRight - up!.pageRight!) <= 1, `the log's line spans the page's words: ${up!.lineLeft}–${up!.lineRight} vs ${up!.pageLeft}–${up!.pageRight}`);
  assert.equal(up!.lineFont, up!.pageFont, 'at the page\'s size');
  assert.equal(up!.doneRight, up!.pageRight, '做了 ends where the page\'s times end');
  assert.ok(up!.goLeft !== null && Math.abs(up!.goLeft - up!.pageLeft!) <= 1, `the timer starts where the page's words start (${up!.goLeft} vs ${up!.pageLeft})`);
  assert.equal(up!.buttonHeights.length, 1, `every button one height (${up!.buttonHeights})`);
  assert.equal(up!.foot, `${up!.height}px`, 'the page knows how much it takes');
  assert.equal(up!.focus, 'page', 'the caret stays in the page');
  assert.ok(up!.caretBottom !== null && up!.caretBottom <= up!.barTop, `the line being written moved up above it (${up!.caretBottom} ≤ ${up!.barTop})`);
  assert.ok(up!.railBottom === null || up!.railBottom <= up!.barTop, 'the day rail sits in the page\'s part');
  assert.ok(written!.caretBottom !== null && written!.caretBottom <= written!.barTop, `eight lines written past it: the caret still above it (${written!.caretBottom} ≤ ${written!.barTop})`);
  assert.equal(written!.focus, 'page');
  assert.deepEqual([tapped!.focus, tapped!.caretBottom], ['page', written!.caretBottom], 'a press on it, not in a box: the caret where it was');
  assert.equal(gone, null, '做了: it goes');
  const page1 = x.habitViews[0]!.rows;
  const last1 = page1.at(-1)!;
  assert.deepEqual([last1.kind, last1.log, last1.text, last1.depth, last1.unsaved], ['habit_log', '远眺 20 秒 · ', '眼睛有点干', 0, false], 'a log at the bottom of the page: its habit, then the words written on the bar');
  assert.deepEqual(page1.slice(-11, -1).map((r) => r.text), ['一', '二', '三', '四', '五', '六', '七', '八', '最近的第 10 句', '最近的第 11 句'], 'under the last block; what was written meanwhile saved first, in its place');
  assert.deepEqual(x.panelHabits[0]!.rows.find((r) => r.words === '远眺 20 秒')!.end, '2/2', 'counted on the panel at once');
  assert.ok(water1, 'a press after a habit\'s words on the page brings it up too');
  assert.deepEqual([water1!.name, water1!.amount, water1!.timer, water1!.when.replace(/^\d\d:\d\d/, '')], ['倒完水，提肛 30 次', '30', null, ' · 今天第 1 次'], 'its usual count in the box; no timer');
  assert.equal(water1!.amountMid, water1!.wordsMid, 'the count sits in the log\'s line, on its words\' middle');
  const page2 = x.habitViews[1]!.rows;
  assert.deepEqual([page2.length, page2.at(-1)!.text], [page1.length, '眼睛有点干'], 'Enter in the box: 做了, with the count typed: with no words, no line of the page (step 53)');
  const ticks = x.habitViews.map((v) => Number(v.ticks.at(-1)!.split(' ')[1]));
  assert.equal(ticks[1], ticks[0]! + 1, 'but one more by today\'s header, at once');
  assert.equal(closed, null, 'Escape lets it go');
  assert.deepEqual(bad && [bad.name, bad.amount], ['倒完水，提肛 30 次', '三十'], 'a count it cannot take: still up, as typed');
  assert.deepEqual([other!.name, other!.habit], ['远眺 20 秒', look.id], 'another habit pressed: its bar in place of the first');
  const page3 = x.habitViews[2]!.rows;
  assert.deepEqual([page3.length, x.habitViews[2]!.ticks], [page2.length, x.habitViews[1]!.ticks], 'after the first 做了, only the second wrote anything');
  assert.deepEqual(x.db.filter((l) => l.startsWith('{did')), ['{did} ', '{did} ', '{did} ', '{did} 眼睛有点干', '{did} ', '{did} '], 'the three written before, and the three 做了, in the notes');
  const page4 = x.habitViews[3]!.rows;
  assert.deepEqual(page4.slice(-2).map((r) => [r.kind, r.text, r.depth]), [['habit_log', '眼睛有点干', 0], [null, '刚写完这句', 0]], 'Enter after a log: a new line, not words in the log (found at step 41)');
  assert.deepEqual(x.db.slice(-4), ['{did} 眼睛有点干', '{did} ', '刚写完这句', '{did} '], 'and in the notes under the log put away there, the new log under it');
  void water;
  // Step 42 (at acceptance): the timer.
  const [idle, ran, held, back, still] = x.habitBars.slice(13) as Bar[];
  assert.deepEqual([idle!.name, idle!.timer, idle!.running], ['远眺 20 秒', '开始 · 20 秒', false], `not a second gone before 开始, 1.3 s after it came up (${idle!.timer})`);
  assert.ok(ran!.hasFocus, 'the window has the focus (else nothing below says anything)');
  assert.deepEqual([ran!.running, ran!.buttons], [true, ['这次不做', '做了']], 'pressed: it runs, nothing more to press on it');
  assert.ok(['还剩 18 秒', '还剩 17 秒'].includes(ran!.timer!), `2.3 s on: two seconds gone, three if the page was slow (${ran!.timer})`);
  assert.ok(ran!.gone! > 0.05 && ran!.gone! < 0.25, `its ground filled as far as it has gone (${ran!.gone})`);
  assert.deepEqual([held!.running, back!.running], [false, false], 'away: it holds');
  assert.equal(back!.timer, held!.timer, `2.2 s away: not a second gone (${held!.timer} → ${back!.timer})`);
  assert.equal(still!.running, true, 'back: it goes on');
  assert.ok(Number(still!.timer!.match(/\d+/)![0]) < Number(back!.timer!.match(/\d+/)![0]), `and counts down again (${back!.timer} → ${still!.timer})`);
  assert.deepEqual(x.logs.filter((l) => /^(error|warning)/.test(l)), []);
});

test('step 42: reminders: the bar comes up by itself, for the habit with the most to go, never the last one twice; 做了 is the reminder\'s, 15 分钟后 brings the same one back, 这次不做 and another bar over it are passed over; all of it in the nudges table', { skip }, async () => {
  const { db, store } = scratch();
  const now = Date.now();
  store.add(text('远眺 20 秒'), { kind: 'habit', props: { times: 2, seconds: 20 }, now: now - 86_400_000 });
  store.add(text('倒完水，提肛 30 次'), { kind: 'habit', props: { times: 3, amount: 30 }, now: now - 86_400_000 + 1000 });
  store.add(text('停着的'), { kind: 'habit', props: { times: 9, paused: true }, now: now - 86_400_000 + 2000 });
  for (let i = 0; i < 6; i++) store.add(text(`今天的第 ${i} 句`), { now: now - 3_600_000 + i * 60_000 });
  store.close();
  const seen = await open(db, [
    { caret: -1, at: 'end' },
    { nudge: true }, { habitBar: {} },
    { habitBar: { words: '提醒了才喝', press: '做了' } }, // the most to go: 3 of 3
    { nudge: true }, { habitBar: { press: '15 分钟后' } }, // not the same one twice: the other
    { nudge: true }, { habitBar: {} }, { reload: true }, { nudge: true }, { habitBar: {} },
    // Pictures for the build log: a reminder's bar, its timer waiting for 开始, after the reload (in a hidden window, a picture then a reload puts later presses in the wrong place).
    ...(process.env.WASTEBOOK_SHOTS ? [{ shot: join(process.env.WASTEBOOK_SHOTS, '42-light.png'), theme: 'light' as const }, { shot: join(process.env.WASTEBOOK_SHOTS, '42-dark.png'), theme: 'dark' as const }] : []),
    { habitBar: { escape: true } }, // 15 分钟后: that one again; the page loaded again gets it again; Escape is 这次不做
    { nudge: true }, { habitBar: {} },
    ...(process.env.WASTEBOOK_SHOTS ? [{ shot: join(process.env.WASTEBOOK_SHOTS, '42-count-light.png'), theme: 'light' as const }, { shot: join(process.env.WASTEBOOK_SHOTS, '42-count-dark.png'), theme: 'dark' as const }] : []), // one with a count in its line
    { panelLine: '远眺 20 秒' }, { habitBar: {} }, { habitBar: { press: '这次不做' } }, // a bar the user opens over it: passed over
    { wait: 200 }, { habitsSeen: true },
  ], 0, { every: [1500, 1600], later: 700, hours: [0, 24] });
  type Bar = { habit: string; nudge: string | null; name: string; buttons: string[]; focus: string | null; timer: string | null; running: boolean };
  const x = seen as unknown as { habitBars: (Bar | null)[]; raised: number; nudges: string[]; habitViews: { rows: { text: string; kind: string | null; log: string | null }[] }[] };
  const [first, , second, again, reloaded, , fourth, mine] = x.habitBars; // each habitBar action looks first, then does what it says
  assert.ok(first?.nudge, 'a reminder\'s bar names its nudge');
  assert.equal(first!.name, '倒完水，提肛 30 次', 'the most times to go today');
  assert.deepEqual(first!.buttons, ['15 分钟后', '这次不做', '做了'], 'three buttons on a reminder\'s');
  assert.equal(first!.focus, 'page', 'the caret stays in the page');
  assert.equal(second!.name, '远眺 20 秒', 'not the same one twice: the other');
  assert.deepEqual(second!.buttons, ['开始 · 20 秒', '15 分钟后', '这次不做', '做了'], 'its timer waits for 开始');
  assert.deepEqual([reloaded!.timer, reloaded!.running], ['开始 · 20 秒', false], 'a reminder\'s timer does not run by itself (step 42, at acceptance)');
  assert.equal(again!.name, '远眺 20 秒', '15 分钟后 brings the same one');
  assert.equal(reloaded!.nudge, again!.nudge, 'a page loaded again while one is up gets it again');
  assert.equal(fourth!.name, '倒完水，提肛 30 次', 'never the last one twice, and the paused one never');
  assert.equal(mine!.nudge, null, 'a bar the user opens is theirs');
  assert.deepEqual(mine!.buttons, ['开始 · 20 秒', '这次不做', '做了'], 'and has no 15 分钟后');
  assert.equal(x.raised, 4, 'each reminder brought the window up');
  assert.deepEqual(x.nudges, [
    'shown 倒完水，提肛 30 次', 'done 倒完水，提肛 30 次 reminder',
    'shown 远眺 20 秒', 'later 远眺 20 秒',
    'shown 远眺 20 秒', 'skipped 远眺 20 秒',
    'shown 倒完水，提肛 30 次', 'skipped 倒完水，提肛 30 次',
  ], 'every reminder, and what was done with it');
  const rows = x.habitViews.at(-1)!.rows;
  const logs = rows.filter((r) => r.kind === 'habit_log');
  assert.equal(logs.length, 1, 'only 做了 writes a block');
  assert.equal(rows.at(-1)!.kind, 'habit_log', `at the bottom of the page (${JSON.stringify(rows.map((r) => r.text))})`);
  assert.match(rows.at(-1)!.text, /提醒了才喝/);
});

test('steps 47 and 48: 今天 shows the day\'s timeline in the panel\'s place and back to 事项, each its own; slots as rows, as tall as what they hold, why shown and folded by its chevron; the one under way on a ground that is its progress; a habit pressed opens the habit bar, 做了 there ticks it; 写一句 writes a slot block at the bottom with the words under it, shown under the slot', { skip }, async () => {
  const { db, store } = scratch();
  // A zone where it is about noon now, so the slots stand round now whenever the test runs.
  const off = 12 - new Date().getUTCHours();
  const zone = off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`; // IANA's Etc names count the other way
  store.setTimeZone(zone, Date.now() - 3_600_000);
  store.add(text('上午'), { now: Date.now() - 3_600_000 });
  const h = store.add(text('倒完水，提肛'), { kind: 'habit', props: { times: 3, amount: 30 }, now: Date.now() - 3_600_000 });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  handInPlan(store, {
    day, basedOn: 0, seen: lastLseq(store), from: '10:00', note: '中午前做完简历',
    slots: [
      { start: '10:00', end: '13:30', title: '改简历', main: true, why: '周五前要交', habits: [{ habit: h.id, amount: 10 }] },
      { start: '13:30', end: '14:00', title: '午饭', why: '饭点' },
      { start: '15:00', end: '16:00', title: '学乐理', why: '每天半小时' },
    ],
  }, { now: Date.now() - 60_000 });
  store.close();
  const width = `document.querySelector('.daybtn').getBoundingClientRect().width`;
  const state = `(() => { const pane = document.querySelector('.pane'); const day = document.querySelector('.pane .dayview'); const rows = document.querySelector('.pane .rows');
    return { pane: pane.hidden ? 0 : pane.getBoundingClientRect().height, day: !day.hidden, rows: !rows.hidden, dayPressed: document.querySelector('.daybtn').getAttribute('aria-pressed'), itemsPressed: document.querySelector('.tool.count.itemsbtn').getAttribute('aria-pressed'),
      day1: document.querySelector('.dnav')?.textContent ?? null, button: document.querySelector('.daybtn').textContent }; })()`;
  const lines = `(() => { const l = document.querySelector('.block:not(.stub) > .line').getBoundingClientRect();
    const slot = document.querySelector('.dslot'); const head = slot.querySelector('.dhead').getBoundingClientRect(); const title = slot.querySelector('.title').getBoundingClientRect();
    const habits = slot.querySelector('.dhabits').getBoundingClientRect(); const why = slot.querySelector('.dwhy').getBoundingClientRect(); const list = document.querySelector('.pane .list').getBoundingClientRect();
    const under = document.querySelector('.dslot.under');
    const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().left; };
    const from = slot.querySelector('.from').getBoundingClientRect(), to = slot.querySelector('.to').getBoundingClientRect(); const column = document.querySelector('main h2').getBoundingClientRect().left;
    return { timesEdge: [...new Set([...document.querySelectorAll('.dhead .from, .dhead .to')].map((x) => Math.round(x.getBoundingClientRect().left - column)))], toUnder: to.top >= from.bottom - 1, titleRight: title.left - ink(slot.querySelector('.from')) > 32,
      titles: new Set([...document.querySelectorAll('.dslot .title, .dhabits, .dwhy')].map((x) => Math.round(x.getBoundingClientRect().left))).size, twoLines: [...document.querySelectorAll('.dslot')].every((x) => x.getBoundingClientRect().bottom >= x.querySelector('.dhead .label').lastChild.getBoundingClientRect().bottom), headHeight: Math.round(head.height), lineHeight: Math.round(l.height),
      habitsBelow: habits.top >= head.bottom - 1, whyBelow: why.top >= habits.bottom - 1, why: [...document.querySelectorAll('.dwhy')].map((x) => x.textContent),
      times: [...document.querySelectorAll('.dhead .label')].map((x) => [...x.children].map((y) => y.textContent).join('–')), under: under?.querySelector('.from').textContent ?? null, left: under?.querySelector('.dhead .side').textContent ?? null, gone: under ? parseFloat(under.style.getPropertyValue('--gone')) : null, lines: document.querySelectorAll('.dnowmark, .dnow, .dtop').length,
      underIn: !!under && under.getBoundingClientRect().top >= list.top && under.getBoundingClientRect().bottom <= list.bottom,
      ground: under ? getComputedStyle(under, '::after').backgroundImage : null }; })()`;
  const whyShown = `!!document.querySelector('.dslot.under .dwhy')`;
  const seen = await open(db, [
    { read: width },
    { tap: '.daybtn' }, { read: state }, { read: lines }, { read: width },
    { tap: '.tool.count.itemsbtn' }, { read: state },
    { tap: '.tool.count.itemsbtn' }, { read: state },
    { tap: '.daybtn' }, { read: state },
    // A habit pressed: the habit bar, as from the panel (at acceptance: a press alone ticked it); 做了 there.
    { tap: '.dslot .dhabit[role="button"]' },
    { read: `[...document.querySelectorAll('.dhabit')].map((x) => x.className)` },
    { habitBar: { press: '做了' } },
    { read: `[...document.querySelectorAll('.dhabit')].map((x) => x.className)` },
    // 写一句 at a slot's right end under the pointer, as an item's: the pointer on the slot first.
    { tap: '.dslot.under .dhead', dx: 300 }, { tap: '.dslot.under .act' }, { type: '压到一页了' }, { key: 'Enter' }, { wait: 300 },
    { tap: '.dslot.under .dhead', dx: 300 }, { tap: '.dslot.under .act' }, { type: '再看一遍' }, { key: 'Enter' }, { wait: 300 },
    { read: `[...document.querySelectorAll('.dslot.under .row.after .words')].map((x) => x.textContent)` },
    { tap: '.dslot.under .dhead', dx: 300 }, { tap: '.dslot.under .chev' }, { read: whyShown },
    { read: `document.querySelectorAll('.dslot.under .row.after').length` },
    { tap: '.dslot.under .chev' }, { read: whyShown },
  ]) as Seen & { reads: unknown[]; settingsFile: { panelView?: string } | null };
  const [w0, inDay, geo, w1, inItems, hidden, back, notYet, ticked, said, foldedWhy, foldedWords, openWhy] = seen.reads as [number, Record<string, unknown>, Record<string, unknown>, number, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>, string[], string[], string[], boolean, number, boolean];
  assert.ok(Math.abs(w0 - w1) <= 1, `as wide as its words, whichever view shows (step 53: ${w0}, ${w1})`);
  assert.deepEqual([inDay.day, inDay.rows, inDay.dayPressed, inDay.itemsPressed], [true, false, 'true', 'false'], '今天: the timeline in the panel\'s place');
  assert.match(String(inDay.button), /^改简历剩\d+分$/, 'in a slot: what it is and its minutes left');
  assert.match(String(inDay.day1), /^‹\d+月\d+日 周. 今天›\d\d:\d\d 排写一句$/, 'its top line: the day, when it was planned (step 53: what is under way is not said again there)');
  assert.ok(Number(inDay.pane) > LINE, 'it shows');
  assert.deepEqual(geo.timesEdge, [0], 'every time, starts and ends, where a day\'s header starts on the page');
  assert.deepEqual([geo.toUnder, geo.titleRight, geo.titles, geo.twoLines], [true, true, 1, true], 'an end under its start, the title after them, what the slot holds on the title\'s edge; a slot tall enough for both times');
  assert.equal(geo.headHeight, geo.lineHeight, 'a slot\'s line is a page line, however long the slot');
  assert.deepEqual([geo.habitsBelow, geo.whyBelow], [true, true], 'the habits on a line of their own, why under them');
  assert.deepEqual(geo.why, ['周五前要交', '饭点', '每天半小时'], 'why shows without a press');
  assert.deepEqual(geo.times, ['10:00–13:30', '13:30–14:00', '15:00–16:00'], 'each slot\'s start over its end');
  assert.equal(geo.under, '10:00', 'the slot under way');
  assert.ok(geo.underIn, 'in sight');
const past = 210 - Number(String(geo.left).match(/^还剩 (\d+) 分钟$/)![1]);
  assert.ok(Math.abs(Number(geo.gone) - past / 2.1) <= 0.5, `its ground is how far it has gone: ${past} of 210 minutes (${geo.gone}%)`);
  assert.match(String(geo.ground), /^linear-gradient\(to right/);
  assert.equal(geo.lines, 0, 'no line for now (step 53)');
  assert.deepEqual([inItems.day, inItems.rows, inItems.dayPressed, inItems.itemsPressed], [false, true, 'false', 'true'], '事项: the items, in the same place');
  assert.equal(hidden.pane, 0, '事项 again: hidden');
  assert.deepEqual([back.day, back.dayPressed], [true, 'true'], '今天 again: the timeline');
  assert.deepEqual(notYet, ['dhabit'], 'pressed: not done yet');
  const bar = (seen as unknown as { habitBars: ({ amount: string | null } | null)[] }).habitBars[0];
  assert.equal(bar?.amount, '10', 'the habit bar, with the slot\'s amount');
  assert.deepEqual(ticked, ['dhabit ticked'], '做了 on the bar: ticked on the timeline, the plan\'s');
  assert.deepEqual(said, ['压到一页了', '再看一遍'], 'both words under 改简历, as blocks');
  assert.deepEqual([foldedWhy, foldedWords, openWhy], [false, 0, true], 'the chevron folds why and the words, and opens them');
  assert.deepEqual(seen.db.slice(-4), ['{did} ', '{slot 10:00–13:30} 改简历', '  压到一页了', '  再看一遍'], 'a log, then the slot block at the bottom with both words under it');
  assert.equal(seen.settingsFile?.panelView, 'day', 'kept on this computer');
  assert.deepEqual(seen.logs, []);
  // Opened again, as it was left: the timeline shows (found at acceptance: the panel came up empty, the
  // timeline still hidden, and a press on 今天 hid it); a press hides it, another shows it.
  const again = await open(db, [{ read: state }, { tap: '.daybtn' }, { read: state }, { tap: '.daybtn' }, { read: state }]) as Seen & { reads: Record<string, unknown>[] };
  const [left, pressed, back2] = again.reads;
  assert.deepEqual([left!.day, left!.rows, left!.dayPressed], [true, false, 'true'], 'opened on the timeline, as left');
  assert.ok(Number(left!.pane) > LINE, 'with the timeline in it');
  assert.equal(pressed!.pane, 0, '今天 on the timeline: hidden');
  assert.deepEqual([back2!.day, back2!.dayPressed], [true, 'true'], '今天 again: the timeline');
  assert.ok(Number(back2!.pane) > LINE);
  assert.deepEqual(again.logs, []);
});

test('the language: notes that were there stay Chinese; English loads the page again in English, menus too, what was typed kept', { skip }, async () => {
  const { db, store } = scratch();
  const h = store.add(text('喝水'), { kind: 'habit', props: { times: 3 }, now: at(5, 10, 0) });
  store.add(text('一句'), { now: at(5, 10, 1) });
  store.close();
  const words = `[document.documentElement.lang, document.querySelector('.settings-box h3').textContent, document.querySelector('.block.b-habit, .hcount')?.textContent ?? document.querySelector('.hcount').textContent, document.querySelector('.day-rail').getAttribute('aria-label')]`;
  const seen = await open(db, [
    { read: words },
    { caret: 1, at: 'end' }, { type: '没存的' },
    { menu: ['*', '设置…'] }, { wait: 100 },
    { tapReloads: '.settings-box button[data-value="en"]' },
    { read: words },
    { read: `[document.querySelector('.settings-box').hidden, document.querySelector('.settings-box button[data-value="en"]').getAttribute('aria-checked'), [...document.querySelectorAll('.settings-box h4')].map((e) => e.textContent).join(), document.querySelector('.pane .sline').textContent]` },
    { key: 'Escape' },
    { menu: ['View', 'Theme', 'Bear'] }, { wait: 100 },
    { read: `[document.documentElement.dataset.theme, /[\\u4e00-\\u9fff]/.test([...document.querySelectorAll('button')].map((b) => b.title + b.textContent).join('').replace('中文', ''))]` },
    { read: `(() => { const wide = [...document.querySelectorAll('.pane .side, .pane .shead, .habit-bar button')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent); return wide; })()` },
  ]) as Seen & { reads: unknown[][]; settingsFile: { language: string } };
  const [zh, en, box, bear, wide] = seen.reads;
  assert.deepEqual([zh![0], zh![1], zh![3]], ['zh-CN', '设置', '日期']);
  assert.equal(zh![2], '每天 3 次');
  assert.deepEqual([en![0], en![1], en![3]], ['en', 'Settings', 'Dates']);
  assert.equal(en![2], '3× a day');
  assert.deepEqual(box!.slice(0, 2), [false, 'true'], 'the settings open again where they were pressed');
  assert.match(String(box![2]), /^Appearance,Language,Theme,Time zone,Agent skill/);
  assert.match(String(box![3]), /^Habits 0\/3/);
  assert.deepEqual(bear, ['bear', false], 'the menu is in English; no button says anything in Chinese');
  assert.deepEqual(wide, [], 'every tag holds its word');
  assert.equal(seen.settingsFile.language, 'en');
  assert.ok(seen.db.some((l) => l.includes('一句没存的')), 'saved before it was loaded again');
  assert.ok(h);
});

test('what was deleted: listed in the settings, put back where it was, or erased from the file; the export makes a folder', { skip }, async () => {
  const { db, store } = scratch();
  store.add(text('第一句'), { now: at(5, 10, 0) });
  const a = store.add(text('删错的'), { now: at(5, 10, 1) });
  const b = store.add(text('不该写下的秘密'), { now: at(5, 10, 2) });
  store.add(text('秘密下面的'), { parent: b.id, now: at(5, 10, 3) });
  store.add(text('最后一句'), { now: at(5, 10, 4) });
  store.delete(a.id, a.rev, at(5, 11, 0));
  store.delete(b.id, b.rev, at(5, 11, 1));
  store.close();
  const list = `[...document.querySelectorAll('.deleted .gone-row .words')].map((e) => e.textContent)`;
  const seen = await open(db, [
    { menu: ['*', '设置…'] }, { wait: 150 },
    { read: list }, { read: `document.querySelector('.deleted > .link-button').textContent` },
    { read: `(() => { document.querySelectorAll('.deleted .gone-row')[1].querySelector('.link-button').click(); return 0; })()` }, { wait: 300 },
    { read: `[document.querySelector('.settings-box').hidden, [...document.querySelectorAll('#page .line')].map((e) => e.textContent).join('|')]` },
    { menu: ['*', '设置…'] }, { wait: 150 },
    { tapReloads: '.deleted .gone-row .danger' },
    { read: `[document.querySelector('.deleted').hidden, document.querySelector('.notice').textContent]` },
    { key: 'Escape' },
    { menu: ['File', '导出…'] }, { wait: 300 },
  ]) as Seen & { reads: unknown[]; askedErase: number[] };
  assert.deepEqual(seen.reads[0], ['不该写下的秘密', '删错的']);
  assert.equal(seen.reads[1], '全部永久删除 · 2');
  assert.deepEqual(seen.reads[3], [true, '第一句|删错的|最后一句'], 'back where it was, the page there');
  assert.deepEqual(seen.askedErase, [2], 'it, and the one under it');
  assert.deepEqual(seen.reads[4], [true, ''], 'nothing deleted is left to list');
  assert.ok(!readFileSync(db).includes(Buffer.from('不该写下的秘密')), 'gone from the file');
  const out = readdirSync(dirname(db)).find((f) => f.startsWith('Wastebook '))!;
  assert.equal(readFileSync(join(dirname(db), out, '2026-12-05.md'), 'utf8').match(/删错的/g)?.length, 1);
});
