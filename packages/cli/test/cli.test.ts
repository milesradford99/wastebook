import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const main = new URL('../src/main.ts', import.meta.url).pathname;

function cli() {
  const env = { ...process.env, WASTEBOOK_DB: join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db') };
  return (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env, encoding: 'utf8' });
}
// "2026-12-06 04:12  a5af66  text" -> { ref, text }
const parse = (line: string) => {
  const m = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  ([0-9a-f]{6})  (.*)$/.exec(line);
  assert.ok(m, `unexpected line: ${line}`);
  return { ref: m[1]!, text: m[2]! };
};

test('add then tail, through the command line', () => {
  const wb = cli();
  wb('add', '先记一句');
  wb('add', '再记', '一句');
  const lines = wb('tail', '1').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(parse(lines[0]!).text, '再记 一句');
});

test('add --after puts the new line right after the one named by its code', () => {
  const wb = cli();
  wb('add', 'a');
  wb('add', 'c');
  const a = parse(wb('tail').trim().split('\n')[0]!);
  wb('add', '--after', a.ref, 'b');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'b', 'c']);
});

test('log lists changes after a given op number', () => {
  const wb = cli();
  wb('add', 'one');
  wb('add', 'two');
  wb('add', 'three');
  const all = wb('log').trim().split('\n');
  assert.equal(all.length, 3);
  assert.match(all[0]!, /^#1  .*  create  [0-9a-f]{6}  one$/);
  assert.deepEqual(wb('log', '2').trim().split('\n').map((l) => l.split('  ').at(-1)), ['three']);
});
