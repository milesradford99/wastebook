import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text } from '@wastebook/core';

// These open the real Electron window on a scratch database and act on it
// like a person: real key events, real typed text. Electron needs a screen:
// on Linux without one (CI) they are skipped.
const skip = process.platform === 'linux' && !process.env.DISPLAY ? 'no display' : false;

type Row = { depth: number; id: string | null; time: string; text: string };
type Seen = { days: string[]; rows: Row[]; images: number; scrollY: number; atBottom: boolean; notice: string;
  focusedAtOpen: boolean; page: { require: string; process: string; api: string[] } };

let built = false;
async function open(db: string, actions: unknown[] = []): Promise<Seen> {
  if (!built) {
    const { build } = await import('vite'); // the page the window loads is Vite's output
    await build({ configFile: new URL('../vite.config.ts', import.meta.url).pathname, logLevel: 'warn' });
    built = true;
  }
  const electron = createRequire(import.meta.url)('electron') as string; // the path to the Electron binary
  const smoke = new URL('./smoke-main.ts', import.meta.url).pathname;
  const out = execFileSync(electron, [smoke], {
    env: { ...process.env, WASTEBOOK_DB: db, WASTEBOOK_ACTIONS: JSON.stringify(actions) },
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
    { depth: 0, id: a.id, time: '21:30', text: '给 Codex 账号派了重构任务，等结果' },
    { depth: 1, id: a1.id, time: '21:31', text: '补一句：先给它看 ADR 0001' },
    { depth: 0, id: h.id, time: '09:05', text: '<img src=x onerror=alert(1)> 这句里有 HTML' },
  ]);
  assert.equal(seen.images, 0, 'text is shown as text, never parsed as HTML');
  assert.ok(seen.scrollY > 0, 'the page is taller than the window');
  assert.equal(seen.atBottom, true, 'opens at the bottom, where you left off');
  assert.equal(seen.focusedAtOpen, true, 'ready to type at once');
  assert.match(seen.notice, /还不会保存/);
  assert.deepEqual(seen.page, { require: 'undefined', process: 'undefined', api: ['tail'] });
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
  assert.equal(seen.rows[1]!.id, null, 'the new block has no id until it is saved (step 12)');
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
  assert.deepEqual(seen.rows.map((r) => r.id), [null, a.id, null, b.id, null, b1.id]);
});

test('Backspace at the start of a block joins it onto the line above; undo brings it back', { skip }, async () => {
  const { db, store } = scratch();
  const a = store.add(text('前半句'), { now: at(6, 8, 0) });
  const b = store.add(text('后半句'), { now: at(6, 8, 1) });
  store.add(text('下面的'), { parent: b.id, now: at(6, 8, 2) });
  store.close();
  const joined = await open(db, [{ caret: 1, at: 'start' }, { key: 'Backspace' }]);
  assert.deepEqual(view(joined.rows), ['前半句后半句', '  下面的']);
  assert.equal(joined.rows[0]!.id, a.id);
  const undone = await open(db, [{ caret: 1, at: 'start' }, { key: 'Backspace' }, { key: 'z', meta: true }]);
  assert.deepEqual(view(undone.rows), ['前半句', '后半句', '  下面的']);
  assert.equal(undone.rows[1]!.id, b.id);
});
