import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text } from '@wastebook/core';

// Opens the real Electron window on a scratch database, reads what it shows,
// and closes it. Electron needs a screen: on Linux without one (CI) it is skipped.
const noScreen = process.platform === 'linux' && !process.env.DISPLAY;

test('the window shows the bottom of the page, nested, and the page cannot reach Node', { skip: noScreen && 'no display' }, () => {
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'window.db');
  const s = new Store(db);
  // Enough earlier lines that the window has to scroll to show the bottom.
  for (let i = 0; i < 40; i++) s.add(text(`前一天的第 ${i} 句`), { now: new Date(2026, 11, 4, 8, i).getTime() });
  const a = s.add(text('给 Codex 账号派了重构任务，等结果'), { now: new Date(2026, 11, 5, 21, 30).getTime() });
  s.add(text('补一句：先给它看 ADR 0001'), { parent: a.id, now: new Date(2026, 11, 5, 21, 31).getTime() });
  s.add(text('<img src=x onerror=alert(1)> 这句里有 HTML'), { now: new Date(2026, 11, 6, 9, 5).getTime() });
  s.close();

  const electron = createRequire(import.meta.url)('electron') as string; // the path to the Electron binary
  const smoke = new URL('./smoke-main.ts', import.meta.url).pathname;
  const out = execFileSync(electron, [smoke], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8', timeout: 30_000 });
  const line = out.split('\n').find((l) => l.startsWith('SMOKE '));
  assert.ok(line, `no SMOKE line in output:\n${out}`);
  const seen = JSON.parse(line.slice('SMOKE '.length));

  assert.deepEqual(seen.days, ['2026-12-04', '2026-12-05', '2026-12-06'], 'a header for each day');
  assert.equal(seen.rows.length, 43);
  assert.deepEqual(seen.rows.slice(-3), [
    { depth: '0', time: '21:30', text: '给 Codex 账号派了重构任务，等结果' },
    { depth: '1', time: '21:31', text: '补一句：先给它看 ADR 0001' },
    { depth: '0', time: '09:05', text: '<img src=x onerror=alert(1)> 这句里有 HTML' },
  ]);
  assert.equal(seen.images, 0, 'text is shown as text, never parsed as HTML');
  assert.ok(seen.scrollY > 0, 'the page is taller than the window');
  assert.equal(seen.atBottom, true, 'opens at the bottom, where you left off');
  assert.deepEqual(seen.page, { require: 'undefined', process: 'undefined', api: ['tail'] });
});
