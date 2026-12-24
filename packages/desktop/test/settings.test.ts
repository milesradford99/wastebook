// Settings (step 18c): this computer's in a file (src/settings.ts), the time
// zone in the database; and the page's clock (renderer/clock.ts), which must
// count days exactly as core's time.ts does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dayKey, clockTime } from '@wastebook/core';
import { DEFAULTS, loadLocal, parseLocal, parsePatch, saveLocal, settleLanguage } from '../src/settings.ts';
import { dayLabel, dayOf, offsetOf, relativeDay, timeOf, whenOf } from '../src/renderer/clock.ts';
import { THEMES, DEFAULT_THEME } from '../src/rows.ts';

test('the default look is Wastebook\'s own, following the system, not pinned, the panel shown at half the height, its habits open; seven themes', () => {
  assert.deepEqual(DEFAULTS, { language: 'system', appearance: 'system', theme: 'journal', pinned: false, panel: true, panelShare: 0.5, panelFolded: [], panelView: 'items', dayShare: 0.5 });
  assert.equal(DEFAULT_THEME, 'journal');
  assert.deepEqual(THEMES.map((t) => t.id), ['journal', 'notion', 'bear', 'craft', 'things', 'logseq', 'notes']);
});

test('the settings file: read back as written; a setting not understood falls back on its own, the rest kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-set-'));
  const path = join(dir, 'settings.json');
  assert.deepEqual(loadLocal(path), DEFAULTS, 'no file: the defaults');
  saveLocal(path, { language: 'en', appearance: 'dark', theme: 'logseq', pinned: true, panel: false, panelShare: 0.3, panelFolded: ['habits', 'todos'], panelView: 'day', dayShare: 0.4 });
  assert.deepEqual(loadLocal(path), { language: 'en', appearance: 'dark', theme: 'logseq', pinned: true, panel: false, panelShare: 0.3, panelFolded: ['habits', 'todos'], panelView: 'day', dayShare: 0.4 });
  assert.ok(!existsSync(`${path}.tmp`), 'written whole, then renamed into place');
  writeFileSync(path, JSON.stringify({ appearance: 'sepia', theme: 'bear', pinned: 'yes', panelShare: 2, later: 1 }));
  assert.deepEqual(loadLocal(path), { ...DEFAULTS, theme: 'bear' });
  writeFileSync(path, JSON.stringify({ appearance: 'dark', theme: 'bear', pinned: true }));
  assert.deepEqual(loadLocal(path), { language: 'system', appearance: 'dark', theme: 'bear', pinned: true, panel: true, panelShare: 0.5, panelFolded: [], panelView: 'items', dayShare: 0.5 }, 'a file from before step 22: the panel at its defaults');
  writeFileSync(path, JSON.stringify({ appearance: 'dark', theme: 'bear', pinned: true, panel: false, panelShare: 0.3 }));
  assert.deepEqual(loadLocal(path).panelFolded, [], 'a file from before step 40b: every section open');
  for (const bad of ['habits', ['habits', 'habits'], ['notes'], [1], null]) {
    writeFileSync(path, JSON.stringify({ ...DEFAULTS, panelFolded: bad }));
    assert.deepEqual(loadLocal(path).panelFolded, [], `not a list of sections, each once (${JSON.stringify(bad)}): every section open`);
  }
  writeFileSync(path, JSON.stringify({ ...DEFAULTS, panelFolded: ['todos', 'habits'] }));
  assert.deepEqual(loadLocal(path).panelFolded, ['habits', 'todos'], 'in the panel\'s order');
  writeFileSync(path, JSON.stringify({ ...DEFAULTS, panelView: 'week', dayShare: 0.01 }));
  assert.deepEqual([loadLocal(path).panelView, loadLocal(path).dayShare], ['items', 0.5], 'step 47: a view or a height it does not know: the defaults');
  writeFileSync(path, '{ not json');
  assert.deepEqual(loadLocal(path), DEFAULTS);
  assert.deepEqual(parseLocal(null), DEFAULTS);
  assert.match(readFileSync(path, 'utf8'), /not json/, 'reading never rewrites the file');
});

test('what the page may change: only the settings there are, each to a value it may take', () => {
  assert.deepEqual(parsePatch({ theme: 'things', pinned: true }), { theme: 'things', pinned: true });
  assert.deepEqual(parsePatch({ panel: false, panelShare: 0.85 }), { panel: false, panelShare: 0.85 });
  assert.deepEqual(parsePatch({ panelFolded: ['todos', 'items'] }), { panelFolded: ['items', 'todos'] }, 'step 40b');
  assert.deepEqual(parsePatch({ panelFolded: [] }), { panelFolded: [] });
  for (const bad of [true, ['notes'], ['items', 'items']]) assert.throws(() => parsePatch({ panelFolded: bad }), /panelFolded/);
  assert.deepEqual(parsePatch({ timeZone: 'Asia/Tokyo' }), { timeZone: 'Asia/Tokyo' });
  for (const bad of [null, [], 'dark', { theme: 'solarized' }, { appearance: 'auto' }, { pinned: 1 }, { panel: 'no' }, { panelShare: 0.1 }, { panelShare: 0.9 }, { panelShare: '0.5' }, { systemZone: 'UTC' }, { dbPath: '/tmp/x' }, { timeZone: 5 }, { timeZone: 'x'.repeat(65) }]) {
    assert.throws(() => parsePatch(bad), /settings/, JSON.stringify(bad));
  }
});

test('the page counts days and times exactly as the database side does, in any zone', () => {
  const zones = ['Asia/Shanghai', 'Europe/London', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland', 'UTC'];
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  for (let i = 0; i < 2000; i++) {
    const ms = Math.floor(Date.UTC(2020, 0, 1) + rnd() * 10 * 365 * 86_400_000);
    const z = zones[i % zones.length]!;
    assert.equal(dayOf(ms, z), dayKey(ms, z), `${ms} ${z}`);
    assert.equal(timeOf(ms, z), clockTime(ms, z), `${ms} ${z}`);
  }
});

test('day headers and "when" read in the zone set, with 今天 and 昨天 by that zone\'s calendar', () => {
  const now = Date.UTC(2026, 11, 7, 2, 0); // 10:00 on Monday the 7th in Shanghai; 18:00 on Sunday the 6th in Los Angeles
  const t = Date.UTC(2026, 11, 6, 15, 30); // 23:30 on the 6th in Shanghai; 07:30 on the 6th in Los Angeles
  assert.deepEqual(dayLabel(t, now, 'Asia/Shanghai'), { date: '12月6日 周日', near: '昨天' });
  assert.deepEqual(dayLabel(t, now, 'America/Los_Angeles'), { date: '12月6日 周日', near: '今天' });
  assert.deepEqual(dayLabel(Date.UTC(2025, 2, 1, 12), now, 'Asia/Shanghai'), { date: '2025年3月1日 周六', near: null });
  assert.equal(whenOf(t, now, 'Asia/Shanghai'), '昨天 23:30');
  assert.equal(whenOf(t, now, 'America/Los_Angeles'), '今天 07:30');
  assert.equal(whenOf(Date.UTC(2026, 10, 3, 12), now, 'Asia/Shanghai'), '11月3日');
  // Across a month and a year end.
  assert.equal(relativeDay('2026-12-31', Date.UTC(2027, 0, 1, 12), 'UTC'), '昨天');
  assert.equal(relativeDay('2026-02-28', Date.UTC(2026, 2, 1, 12), 'UTC'), '昨天');
  assert.equal(relativeDay('2026-02-27', Date.UTC(2026, 2, 1, 12), 'UTC'), null);
});

test('a zone\'s offset as the settings show it', () => {
  const jan = Date.UTC(2026, 0, 15);
  assert.equal(offsetOf('Asia/Shanghai', jan), 'UTC+8');
  assert.equal(offsetOf('America/New_York', jan), 'UTC−5');
  assert.equal(offsetOf('Asia/Kolkata', jan), 'UTC+5:30');
  assert.equal(offsetOf('UTC', jan), 'UTC');
});

test('the language: notes from before there was one stay Chinese, new ones follow the computer; settled once, then only as set', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wb-set-')), 'settings.json');
  writeFileSync(path, JSON.stringify({ appearance: 'dark', theme: 'bear' }));
  assert.equal(settleLanguage(path, loadLocal(path), true).language, 'zh');
  assert.deepEqual([loadLocal(path).language, loadLocal(path).theme], ['zh', 'bear'], 'written down, the rest kept');
  const fresh = join(mkdtempSync(join(tmpdir(), 'wb-set-')), 'settings.json');
  assert.equal(settleLanguage(fresh, loadLocal(fresh), false).language, 'system');
  assert.equal(settleLanguage(fresh, loadLocal(fresh), true).language, 'system', 'the next time, though the notes are there');
  saveLocal(fresh, { ...loadLocal(fresh), language: 'en' });
  assert.equal(settleLanguage(fresh, loadLocal(fresh), true).language, 'en');
  assert.deepEqual(parsePatch({ language: 'en' }), { language: 'en' });
  assert.throws(() => parsePatch({ language: 'fr' }), /language/);
});
