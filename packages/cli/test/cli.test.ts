import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const main = new URL('../src/main.ts', import.meta.url).pathname;

test('add then tail, through the command line', () => {
  const env = { ...process.env, WASTEBOOK_DB: join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db') };
  const wb = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env, encoding: 'utf8' });
  wb('add', '先记一句');
  wb('add', '再记', '一句');
  const lines = wb('tail', '1').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? '', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  再记 一句$/);
});
