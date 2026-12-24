// The app's own words (src/words.ts): every one in both languages, and none
// left in the code that shows them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keysFor, langOf, wordsFor, WORDS } from '../src/words.ts';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const HAN = /\p{Script=Han}/u;

test('no Chinese in the code that shows words, outside comments: it is all in words.ts', () => {
  // Said the same in both: each language by its own name. Read by agents, not shown: the skill's description.
  // Typed into the / menu to find a kind, whatever the language: slash.ts.
  const allowed = [/'中文'/, /also: \[.*'标题'\]/, /journal \(流水账\).*\(整理, 更新面板\)/];
  const left: string[] = [];
  for (const f of readdirSync(src, { recursive: true }) as string[]) {
    if (!/\.(ts|cjs|html)$/.test(f) || f === 'words.ts') continue;
    const code = readFileSync(join(src, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|\s)\/\/.*$/gm, '$1');
    code.split('\n').forEach((l, i) => { if (HAN.test(l) && !allowed.some((a) => a.test(l))) left.push(`${f}:${i + 1} ${l.trim()}`); });
  }
  assert.deepEqual(left, []);
});

test('the English words hold no Chinese, and every word that takes something says it', () => {
  const seen: string[] = [];
  const walk = (en: unknown, zh: unknown, at: string): void => {
    if (typeof en === 'string') { assert.ok(!HAN.test(en) && en !== '', `${at}: ${en}`); return; }
    if (typeof en === 'function') {
      seen.push(at);
      const args = at.endsWith('listOf') ? [['a', 'b']] : at.endsWith('monthDay') || at.endsWith('Weekday') ? [3, 4] : Array.from({ length: en.length }, (_, i) => i + 2);
      const said = (en as (...a: unknown[]) => string)(...args);
      assert.ok(!HAN.test(said) && !/undefined|NaN/.test(said), `${at}: ${said}`);
      assert.equal(en.length, (zh as () => string).length, at);
      return;
    }
    for (const k of Object.keys(en as object)) walk((en as Record<string, unknown>)[k], (zh as Record<string, unknown>)[k], `${at}.${k}`);
  };
  walk(WORDS.en, WORDS.zh, 'en');
  assert.ok(seen.length > 40);
  assert.equal(WORDS.en.references(1), '1 reference');
  assert.equal(WORDS.en.references(2), '2 references');
});

test('the computer\'s language: Chinese of any kind is Chinese, the rest English', () => {
  assert.deepEqual([['zh-Hans-SG'], ['zh'], ['zh-TW', 'en'], ['en-SG', 'zh-Hans-SG'], ['fr-FR'], []].map(langOf), ['zh', 'zh', 'zh', 'en', 'en', 'en']);
});

test('keys are written as the system writes them', () => {
  assert.equal(keysFor('置顶（⌘⇧P）', true), '置顶（⌘⇧P）');
  assert.equal(keysFor('置顶（⌘⇧P）', false), '置顶（Ctrl+Shift+P）');
  assert.equal(keysFor('标为做完（⌘↩）', false), '标为做完（Ctrl+Enter）');
  assert.doesNotMatch(JSON.stringify(wordsFor(false)), /[⌘⇧⌥]/, 'no Mac key left off a Mac');
  assert.deepEqual(JSON.stringify(wordsFor(true)), JSON.stringify(WORDS));
});
