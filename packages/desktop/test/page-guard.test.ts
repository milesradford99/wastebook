// The page never imports @wastebook/core, not even for types, and never
// parses data as HTML (AGENTS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../src/renderer/', import.meta.url));
const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(ts|html)$/.test(f))
  .map((f) => join(dir, f));

const BANNED: [RegExp, string][] = [
  [/['"]@wastebook\/core['"]/, 'imports @wastebook/core'],
  [/\.(innerHTML|outerHTML)\s*[+]?=(?!=)|insertAdjacentHTML|document\.write|createContextualFragment|DOMParser/, 'parses HTML'],
];

test('the page does not import core nor parse HTML', () => {
  const found: string[] = [];
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const [re, what] of BANNED) if (re.test(line)) found.push(`${file}:${i + 1} ${what}`);
    });
  }
  assert.ok(files.length > 10, 'found the page files');
  assert.deepEqual(found, [], 'shared shapes go in rows.ts, text through textContent; if that cannot do it, stop and report, never add an exception here');
});
