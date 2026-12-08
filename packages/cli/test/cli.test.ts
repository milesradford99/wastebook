import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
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
  wb('edit', '--rev', '1', ref, 'final');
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
  wb('rm', '--rev', '1', b.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'c']);
  assert.equal(parse(wb('trash').trim()).text, 'b');
  assert.throws(() => wb('edit', '--rev', '2', b.ref, 'edit in the bin'), (e: { stderr: string }) => /deleted/.test(e.stderr));
  wb('restore', '--rev', '2', b.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'b', 'c']);
  assert.equal(wb('trash').trim(), '');
});

test('add --under and move show up as indentation in tail', () => {
  const wb = cli();
  wb('add', 'a');
  wb('add', 'b');
  const [a, b] = wb('tail').trim().split('\n').map(parse);
  wb('add', '--under', a!.ref, 'a1');
  wb('move', '--rev', '1', b!.ref, '--under', a!.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', '    a1', '    b']);
  assert.match(wb('log').trim().split('\n').at(-1)!, / move  [0-9a-f]{6}  → under [0-9a-f]{6}$/);
  wb('move', b!.ref, '--rev', '2', '--end'); // --rev may also follow the code
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', '    a1', 'b']);
});

test('move refuses to put a block inside itself', () => {
  const wb = cli();
  wb('add', 'a');
  const a = parse(wb('tail').trim());
  wb('add', '--under', a.ref, 'a1');
  const a1 = parse(wb('tail').trim().split('\n')[1]!);
  assert.throws(() => wb('move', '--rev', '1', a.ref, '--under', a1.ref), (e: { stderr: string }) => /inside itself/.test(e.stderr));
});

test('search prints matching lines, newest first', () => {
  const wb = cli();
  wb('add', '登录页重构交给 Codex 了');
  wb('add', '想法：开场白');
  wb('add', '修了登录按钮');
  assert.deepEqual(wb('search', '登录').trim().split('\n').map((l) => parse(l).text), ['修了登录按钮', '登录页重构交给 Codex 了']);
  assert.equal(wb('search', '没有这个词').trim(), '');
});

test('fold marks a block in tail, which still prints what is inside it (step 18d), and keeps its rev', () => {
  const wb = cli();
  wb('add', 'parent');
  const p = parse(wb('tail').trim());
  wb('add', '--under', p.ref, 'child');
  wb('add', 'after');
  wb('fold', p.ref);
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['▸ parent', '    child', 'after']);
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
  wb('kind', '--rev', '1', p!.ref, 'h2');
  wb('kind', '--rev', '1', c!.ref, 'todo');
  wb('kind', '--rev', '1', q!.ref, 'quote');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['## plan', '[ ] call the bank', '> said someone']);
  wb('kind', '--rev', '2', c!.ref, 'done');
  assert.deepEqual(parse(wb('tail').trim().split('\n')[1]!), { ref: c!.ref, rev: 3, text: '[x] call the bank' }, 'ticking is an edit');
  assert.match(wb('log').trim().split('\n').at(-1)!, /  update  [0-9a-f]{6}  → \[x\]$/);
  wb('edit', '--rev', '3', c!.ref, 'call the bank today');
  assert.equal(parse(wb('tail').trim().split('\n')[1]!).text, '[x] call the bank today', 'editing the words keeps the kind');
  assert.deepEqual(wb('search', 'bank').trim().split('\n').map((l) => parse(l).text), ['[x] call the bank today']);
  wb('kind', '--rev', '2', p!.ref, 'text');
  assert.equal(parse(wb('tail').trim().split('\n')[0]!).text, 'plan');
  assert.throws(() => wb('kind', '--rev', '3', p!.ref, 'h4'), (e: { stderr: string }) => /usage/.test(e.stderr));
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
  wb('edit', '--rev', '1', line.ref, '没有格式了');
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

// ----- step 18d: wb as an agent's hands -----

const refused = (re: RegExp) => (e: { status: number; stderr: string }) => e.status === 2 && re.test(e.stderr);

test('every change names the rev it was decided from: without --rev it is refused and nothing is written', () => {
  const wb = cli();
  wb('add', 'a');
  wb('add', 'b');
  const [a, b] = wb('tail').trim().split('\n').map(parse);
  const log = wb('log');
  for (const args of [['edit', a!.ref, 'x'], ['kind', a!.ref, 'todo'], ['move', a!.ref, '--end'], ['rm', a!.ref], ['restore', a!.ref]]) {
    assert.throws(() => wb(...args), refused(/give the rev you read/), args.join(' '));
  }
  assert.equal(wb('log'), log, 'nothing was written');
  // Decided from r1, but the block is at r2 now: each kind of change is refused, and says what it is now.
  wb('edit', '--rev', '1', a!.ref, 'a, typed in the app meanwhile');
  for (const args of [['edit', '--rev', '1', a!.ref, 'x'], ['kind', '--rev', '1', a!.ref, 'todo'], ['move', '--rev', '1', a!.ref, '--after', b!.ref], ['rm', '--rev', '1', a!.ref]]) {
    assert.throws(() => wb(...args), refused(/conflict\. [0-9a-f]{6} is at r2 now \("a, typed in the app meanwhile"\).*Nothing was written/), args.join(' '));
  }
  wb('rm', '--rev', '2', a!.ref);
  assert.throws(() => wb('restore', '--rev', '2', a!.ref), refused(/conflict.*at r3 now/));
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['b']);
});

test('add prints the new block, with the ref and rev the next change needs', () => {
  const wb = cli();
  const out = wb('add', '新的一句').trim();
  assert.match(out, /^added  /);
  const got = parse(out.slice('added  '.length));
  assert.deepEqual(got, { ...parse(wb('tail').trim()), text: '新的一句', rev: 1 });
  const edited = parse(wb('edit', '--rev', '1', got.ref, '改过的一句').trim().slice('edited  '.length));
  assert.deepEqual(edited, { ref: got.ref, rev: 2, text: '改过的一句' });
});

test('tail all prints the whole page', () => {
  const wb = cli();
  for (let i = 1; i <= 12; i++) wb('add', `line ${i}`);
  assert.equal(wb('tail').trim().split('\n').length, 10);
  assert.deepEqual(wb('tail', 'all').trim().split('\n').map((l) => parse(l).text), Array.from({ length: 12 }, (_, i) => `line ${i + 1}`));
  assert.throws(() => wb('tail', 'most'), refused(/positive whole number/));
});

test('help names every command, the database it uses, and the rev rule; no command prints the same', () => {
  const wb = cli();
  const help = wb('help');
  for (const c of ['tail', 'day', 'show', 'search', 'trash', 'log', 'add', 'edit', 'kind', 'move', 'rm', 'restore', 'fold', 'unfold', 'tz']) assert.match(help, new RegExp(`wb ${c}\\b`), c);
  assert.match(help, /Database: .*cli\.db/);
  assert.match(help, /never retry with the new rev alone/);
  assert.equal(wb(), help);
  assert.throws(() => wb('remove'), refused(/no command remove\. wb help lists them/));
});

test('wb opens the data as the app does: a copy before an upgrade, and a newer database refused untouched', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const db = join(dir, 'wastebook.db');
  const run = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  run('add', '旧版本写的');
  // As the last version left it: one migration short (upgrade.test.ts makes the same shape).
  const raw = new DatabaseSync(db);
  raw.exec(`BEGIN; DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq;
    PRAGMA user_version = ${(raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version - 1}; COMMIT;`);
  raw.close();
  assert.equal(parse(run('tail').trim()).text, '旧版本写的');
  assert.equal(readdirSync(join(dir, 'backups')).length, 1, 'a copy was kept before the upgrade');

  const newer = new DatabaseSync(db);
  newer.exec('PRAGMA user_version = 999');
  newer.close();
  const before = readFileSync(db);
  assert.throws(() => run('tail'), refused(/更新版本.*数据没有动/));
  assert.throws(() => run('add', 'x'), refused(/更新版本/));
  assert.deepEqual(readFileSync(db), before, 'untouched');
});

// ----- step 18d, after an agent tried it: the reads it missed -----

const db0 = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
const on = (db: string) => (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });

test('codes: where the last 6 characters name two blocks, each prints as many as tell it apart, and that code works', async () => {
  const { Store, text } = await import('@wastebook/core');
  const db = db0();
  const s = new Store(db);
  // Two ids whose random part is the same: the last 12 characters match.
  const real = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = (<T extends ArrayBufferView | null>(b: T): T => { new Uint8Array(b!.buffer).fill(0xab); return b; }) as typeof crypto.getRandomValues;
  let a, b;
  try {
    a = s.add(text('一'));
    b = s.add(text('二'));
  } finally {
    crypto.getRandomValues = real;
  }
  s.add(text('三'));
  s.close();
  assert.equal(a.id.slice(-12), b.id.slice(-12));
  const wb = on(db);
  const refs = wb('tail').trim().split('\n').map((l) => /^\S+ \S+  (\S+)  r/.exec(l)![1]!);
  assert.ok(refs[0]!.length > 6 && refs[1]!.length > 6, `longer codes: ${refs.join(' ')}`);
  assert.notEqual(refs[0], refs[1]);
  assert.equal(refs[2]!.length, 6, 'a block nothing shares its ending with keeps 6');
  assert.match(wb('show', refs[1]!), /  二$/m);
  assert.throws(() => wb('show', a.id.slice(-6)), refused(/more than one block ends with/));
});

test('longRefs: the shortest ending that names one block, never fewer than 6', async () => {
  const { longRefs } = await import('../src/refs.ts');
  assert.deepEqual([...longRefs(['aaa111111', 'bbb111111', 'ccc222222'])], [['aaa111111', 'a111111'], ['bbb111111', 'b111111']]);
  assert.deepEqual([...longRefs(['x9abcdef', 'y9abcdef', 'z8abcdef'])], [['x9abcdef', 'x9abcdef'], ['y9abcdef', 'y9abcdef'], ['z8abcdef', '8abcdef']]);
  assert.equal(longRefs(['123456789', '987654321']).size, 0);
});

test('show prints one block: when written and changed, the blocks it sits in, and everything inside it, folded or not', () => {
  const wb = cli();
  const top = parse(wb('add', '项目').trim().slice('added  '.length));
  const mid = parse(wb('add', '--under', top.ref, '一件事').trim().slice('added  '.length));
  wb('add', '--under', mid.ref, '里面一句');
  wb('add', '--under', top.ref, '旁边的事');
  wb('fold', mid.ref);
  const out = wb('show', mid.ref).trimEnd().split('\n');
  assert.match(out[0]!, new RegExp(`^${mid.ref}  r1  written \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}$`));
  assert.deepEqual(out.slice(1).map((l) => parse(l).text), ['项目', '    ▸ 一件事', '        里面一句'], 'not its siblings');
  wb('edit', '--rev', '1', mid.ref, '一件事，改过');
  assert.match(wb('show', mid.ref).split('\n')[0]!, /  r2  written .*, last changed \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  wb('rm', '--rev', '2', mid.ref);
  assert.match(wb('show', mid.ref).split('\n')[0]!, /  r3  .*deleted \(in the trash\)/, 'a deleted block can still be read, to restore it');
});

test('search says where each block sits', () => {
  const wb = cli();
  const p = parse(wb('add', '这周的计划，这一行很长很长很长很长很长很长很长很长').trim().slice('added  '.length));
  const c = parse(wb('add', '--under', p.ref, '提了 pr').trim().slice('added  '.length));
  wb('add', '--under', c.ref, '审完了');
  wb('add', '今天审完了两份');
  assert.deepEqual(wb('search', '审完了').trim().split('\n').map((l) => parse(l).text),
    ['今天审完了两份', '审完了  ← 这周的计划，这一行很长很长很长很长很长很长很长很… › 提了 pr']);
});

test('day prints the blocks of a day, or of days from one to another, as the page heads them', async () => {
  const { Store, text } = await import('@wastebook/core');
  const db = db0();
  const s = new Store(db);
  s.setTimeZone('Asia/Shanghai');
  const t = (d: number, h: number) => Date.UTC(2026, 11, d, h - 8); // h o'clock in Shanghai
  s.add(text('一号'), { now: t(1, 9) });
  const two = s.add(text('二号'), { now: t(2, 23) });
  s.add(text('二号里面，三号补的'), { parent: two.id, now: t(3, 10) });
  s.add(text('三号'), { now: t(3, 0) });
  s.add(text('五号'), { now: t(5, 12) });
  s.close();
  const wb = on(db);
  const days = (...a: string[]) => wb('day', ...a).trim().split('\n').filter(Boolean).map((l) => parse(l).text);
  assert.deepEqual(days('2026-12-02'), ['二号', '    二号里面，三号补的']);
  assert.deepEqual(days('2026-12-03'), ['三号'], 'a line added inside an older block is under that older day');
  assert.deepEqual(days('2026-12-02', '2026-12-05'), ['二号', '    二号里面，三号补的', '三号', '五号']);
  assert.deepEqual(days('2026-12-04'), []);
  const empty = spawnSync(process.execPath, [main, 'day', '2026-12-04'], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  assert.deepEqual([empty.status, empty.stdout, empty.stderr.trim()], [0, '', 'wb day: nothing written on 2026-12-04'], 'an empty day says so on stderr; stdout stays empty');
  assert.throws(() => wb('day', '2026-12-05', '2026-12-01'), refused(/2026-12-01 is before 2026-12-05/));
  for (const bad of ['yesterday', '2026-13-40', '2026-02-30', '2026-2-3']) assert.throws(() => wb('day', bad), refused(/not a day/), bad);
  assert.throws(() => wb('day', '2026-12-01', '2026-12-32'), refused(/not a day: 2026-12-32/));
  const now = on(db0());
  now('add', '今天写的');
  assert.deepEqual(now('day').trim().split('\n').map((l) => parse(l).text), ['今天写的'], 'no date: today');
});

test('add --kind makes a to-do (or any kind) in one step, with --under or --after or neither', () => {
  const wb = cli();
  const p = parse(wb('add', '--kind', 'h2', '这周').trim().slice('added  '.length));
  wb('add', '--under', p.ref, '--kind', 'todo', '回复老王');
  wb('add', '--kind', 'done', '--after', p.ref, '已经做完的');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['## 这周', '    [ ] 回复老王', '[x] 已经做完的']);
  assert.ok(wb('tail').trim().split('\n').every((l) => parse(l).rev === 1), 'made that way, not changed after');
  assert.throws(() => wb('add', '--kind', 'h4', 'x'), refused(/one of text, h1/));
});

test('move --end puts a block last on the page, at the top level; --top is gone', () => {
  const wb = cli();
  const a = parse(wb('add', 'a').trim().slice('added  '.length));
  wb('add', '--under', a.ref, 'a1');
  wb('add', 'b');
  const a1 = parse(wb('tail').trim().split('\n')[1]!);
  wb('move', '--rev', '1', a1.ref, '--end');
  assert.deepEqual(wb('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'b', 'a1']);
  assert.throws(() => wb('move', '--rev', '2', a1.ref, '--top'), refused(/usage.*--end/));
});
