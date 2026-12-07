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
// "2026-12-06 04:12  a5af66  r1  text" -> { ref, rev, text }
const parse = (line: string) => {
  const m = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  ([0-9a-f]{6})  r(\d+)  (.*)$/.exec(line);
  assert.ok(m, `unexpected line: ${line}`);
  return { ref: m[1]!, rev: Number(m[2]), text: m[3]! };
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

test('edit replaces the text; an edit from an old rev is refused and changes nothing', () => {
  const wb = cli();
  wb('add', 'draft');
  const { ref } = parse(wb('tail').trim());
  wb('edit', ref, 'final');
  assert.deepEqual(parse(wb('tail').trim()), { ref, rev: 2, text: 'final' });
  assert.throws(() => wb('edit', '--rev', '1', ref, 'stale'), (e: { stderr: string }) => /conflict/.test(e.stderr));
  assert.equal(parse(wb('tail').trim()).text, 'final');
});

test('rm moves a line to the trash, restore brings it back in place', () => {
  const wb = cli();
  wb('add', 'a');
  wb('add', 'b');
  wb('add', 'c');
  const b = parse(wb('tail').trim().split('\n')[1]!);
  wb('rm', b.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'c']);
  assert.equal(parse(wb('trash').trim()).text, 'b');
  assert.throws(() => wb('edit', b.ref, 'edit in the bin'), (e: { stderr: string }) => /deleted/.test(e.stderr));
  wb('restore', b.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'b', 'c']);
  assert.equal(wb('trash').trim(), '');
});

test('add --under and move show up as indentation in tail', () => {
  const wb = cli();
  wb('add', 'a');
  wb('add', 'b');
  const [a, b] = wb('tail').trim().split('\n').map(parse);
  wb('add', '--under', a!.ref, 'a1');
  wb('move', b!.ref, '--under', a!.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', '    a1', '    b']);
  assert.match(wb('log').trim().split('\n').at(-1)!, / move  [0-9a-f]{6}  → under [0-9a-f]{6}$/);
  wb('move', b!.ref, '--top');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', '    a1', 'b']);
});

test('move refuses to put a block inside itself', () => {
  const wb = cli();
  wb('add', 'a');
  const a = parse(wb('tail').trim());
  wb('add', '--under', a.ref, 'a1');
  const a1 = parse(wb('tail').trim().split('\n')[1]!);
  assert.throws(() => wb('move', a.ref, '--under', a1.ref), (e: { stderr: string }) => /inside itself/.test(e.stderr));
});

test('search prints matching lines, newest first', () => {
  const wb = cli();
  wb('add', '登录页重构交给 Codex 了');
  wb('add', '想法：开场白');
  wb('add', '修了登录按钮');
  assert.deepEqual(wb('search', '登录').trim().split('\n').map((l) => parse(l).text), ['修了登录按钮', '登录页重构交给 Codex 了']);
  assert.equal(wb('search', '没有这个词').trim(), '');
});

test('fold hides what a block holds from tail, keeps its rev, and unfold shows it again', () => {
  const wb = cli();
  wb('add', 'parent');
  const p = parse(wb('tail').trim());
  wb('add', '--under', p.ref, 'child');
  wb('add', 'after');
  wb('fold', p.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['▸ parent', 'after']);
  assert.equal(parse(wb('tail').trim().split('\n')[0]!).rev, 1, 'folding is not an edit');
  assert.match(wb('log').trim().split('\n').at(-1)!, /  fold  [0-9a-f]{6}  folded$/);
  wb('unfold', p.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['parent', '    child', 'after']);
});

test('a block with line breaks prints its later lines under its text, nested or not', () => {
  const wb = cli();
  wb('add', '买菜\n鸡蛋\n葱');
  const p = parse(wb('tail').trim().split('\n')[0]!);
  wb('add', '--under', p.ref, '第一行\n第二行');
  const lines = wb('tail').trimEnd().split('\n');
  assert.equal(lines.length, 5);
  const col = lines[0]!.indexOf('买菜');
  assert.deepEqual(lines.slice(1, 3), [' '.repeat(col) + '鸡蛋', ' '.repeat(col) + '葱']);
  const sub = lines[3]!.indexOf('第一行');
  assert.ok(sub > col, 'the child is indented');
  assert.equal(lines[4], ' '.repeat(sub) + '第二行');
});

test('kind makes a block a heading, a to-do or a quote: tail marks it, the text stays the words, rev goes up', () => {
  const wb = cli();
  wb('add', 'plan');
  wb('add', 'call the bank');
  wb('add', 'said someone');
  const [p, c, q] = wb('tail').trim().split('\n').map(parse);
  wb('kind', p!.ref, 'h2');
  wb('kind', c!.ref, 'todo');
  wb('kind', q!.ref, 'quote');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['## plan', '[ ] call the bank', '> said someone']);
  wb('kind', c!.ref, 'done');
  assert.deepEqual(parse(wb('tail').trim().split('\n')[1]!), { ref: c!.ref, rev: 3, text: '[x] call the bank' }, 'ticking is an edit');
  assert.match(wb('log').trim().split('\n').at(-1)!, /  update  [0-9a-f]{6}  → \[x\]$/);
  wb('edit', c!.ref, 'call the bank today');
  assert.equal(parse(wb('tail').trim().split('\n')[1]!).text, '[x] call the bank today', 'editing the words keeps the kind');
  assert.deepEqual(wb('search', 'bank').trim().split('\n').map((l) => parse(l).text), ['[x] call the bank today']);
  wb('kind', p!.ref, 'text');
  assert.equal(parse(wb('tail').trim().split('\n')[0]!).text, 'plan');
  assert.throws(() => wb('kind', p!.ref, 'h4'), (e: { stderr: string }) => /usage/.test(e.stderr));
});

test('tail and log show bold, italic, struck and code text the way Markdown writes it; edit writes plain text', async () => {
  const { Store } = await import('@wastebook/core');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
  const s = new Store(db);
  s.add({ v: 1, runs: [{ t: '今天' }, { t: '很重要', m: ['b'] }, { t: '，' }, { t: '别忘', m: ['b', 'i'] }, { t: '，看 ' }, { t: 'npm test', m: ['code'] }, { t: '旧的', m: ['s'] }] });
  s.close();
  const wb = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  const line = parse(wb('tail').trim());
  assert.equal(line.text, '今天**很重要**，***别忘***，看 `npm test`~~旧的~~');
  assert.match(wb('log').trim(), /create  [0-9a-f]{6}  今天\*\*很重要\*\*/);
  wb('edit', line.ref, '没有格式了');
  assert.equal(parse(wb('tail').trim()).text, '没有格式了');
});

test('tail shows a link as [words](address), a bare address as itself, and a reference as ((its words))', async () => {
  const { Store, text } = await import('@wastebook/core');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
  const s = new Store(db);
  const old = s.add(text('周五前回复报价'));
  s.add({ v: 1, runs: [{ t: '看 ' }, { t: '这篇', m: ['b'], h: 'https://example.com/a' }, { t: ' 和 ' }, { t: 'https://example.com/b', h: 'https://example.com/b' }, { t: '，还有 ' }, { t: '周五前回复报价', r: old.id }] });
  s.close();
  const wb = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  assert.equal(parse(wb('tail').trim().split('\n')[1]!).text, '看 [**这篇**](https://example.com/a) 和 https://example.com/b，还有 ((周五前回复报价))');
});
