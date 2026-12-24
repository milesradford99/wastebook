import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WITHOUT_ERASE } from '../../core/test/older.ts';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));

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

test('move refuses to take a response out of its item block (step 23): to take an answer back, rm it', async () => {
  const { Store, text, uuidv7 } = await import('@wastebook/core');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
  const st = new Store(db);
  const start = st.add(text('答应老王'));
  const ib = st.add(text('给老王报价'), { kind: 'item', props: { item: uuidv7(), start: start.id } });
  const r = st.add(text(''), { parent: ib.id, kind: 'response', props: { answer: 'done' } });
  st.close();
  const run = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  assert.throws(() => run('move', r.id.slice(-6), '--top'), (e: { stderr: string; status: number }) => e.status === 2 && /stays under its item block.*Nothing was written/.test(e.stderr));
  run('move', ib.id.slice(-6), '--under', start.id.slice(-6)); // its item block moves, the response with it
  assert.match(run('tail'), /\{item [0-9a-f]{6} from [0-9a-f]{6}\} 给老王报价  〔item [0-9a-f]{6}〕\n.*\{done\}/);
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

test('tail shows a link as [words](address), a bare address as itself, and a reference as ((its words))(its code)', async () => {
  const { Store, text } = await import('@wastebook/core');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
  const s = new Store(db);
  const old = s.add(text('周五前回复报价'));
  s.add({ v: 1, runs: [{ t: '看 ' }, { t: '这篇', m: ['b'], h: 'https://example.com/a' }, { t: ' 和 ' }, { t: 'https://example.com/b', h: 'https://example.com/b' }, { t: '，还有 ' }, { t: '周五前回复报价', r: old.id }] });
  s.close();
  const wb = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  // Step 24: with the code of the block it refers to, so an agent can follow it (wb show).
  assert.equal(parse(wb('tail').trim().split('\n')[1]!).text, `看 [**这篇**](https://example.com/a) 和 https://example.com/b，还有 ((周五前回复报价))(${old.id.slice(-6)})`);
});

// ----- step 18d: wb as how an agent reads the notes -----

const refused = (re: RegExp) => (e: { status: number; stderr: string }) => e.status === 2 && re.test(e.stderr);
const db0 = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
const on = (db: string, env: Record<string, string> = {}) => (...args: string[]) =>
  execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db, ...env }, encoding: 'utf8' });
const last = (wb: (...a: string[]) => string) => parse(wb('tail', 'all').trim().split('\n').at(-1)!);

test('read only (as the skill runs it): every command that writes is refused and nothing is written; reading works', () => {
  const db = db0();
  const wb = on(db);
  wb('add', 'a');
  wb('add', 'b');
  const a = parse(wb('tail').trim().split('\n')[0]!);
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const log = wb('log');
  for (const args of [['add', 'x'], ['add', '--under', a.ref, 'x'], ['edit', a.ref, 'x'], ['edit', '--rev', '1', a.ref, 'x'], ['kind', a.ref, 'todo'],
    ['move', a.ref, '--top'], ['rm', a.ref], ['restore', a.ref], ['fold', a.ref], ['unfold', a.ref], ['tz', 'UTC']]) {
    assert.throws(() => ro(...args), refused(/refused, wb only reads here.*nothing was written/), args.join(' '));
  }
  assert.equal(wb('log'), log, 'nothing was written');
  assert.deepEqual(ro('tail').trim().split('\n').map((l) => parse(l).text), ['a', 'b']);
  assert.match(ro('show', a.ref), /  a$/m);
  assert.match(ro('search', 'b'), /  b$/m);
  assert.ok(ro('tz').trim().length > 0, 'reading the time zone is reading');
});

test('help: every reading command and the rules; the commands that write only outside read-only', () => {
  const wb = cli();
  const help = wb('help');
  for (const c of ['tail', 'day', 'show', 'search', 'trash', 'log', 'tz', 'habits']) assert.match(help, new RegExp(`wb ${c}\\b`), c);
  assert.match(help, /Database: .*cli\.db/);
  assert.match(help, /do not write them/);
  assert.match(help, /WRITE/);
  for (const c of ['add', 'edit', 'kind', 'move', 'rm', 'restore', 'fold', 'unfold']) assert.match(help, new RegExp(`wb ${c}\\b`), c);
  assert.equal(wb(), help, 'no command prints the same');
  const ro = on(db0(), { WASTEBOOK_READONLY: '1' })('help');
  assert.doesNotMatch(ro, /WRITE|wb add|wb edit|wb rm/, 'the agent is not shown what it may not do');
  assert.match(ro, /wb show/);
  assert.throws(() => wb('remove'), refused(/no command remove\. wb help lists them/));
});

test('wb opens the data as the app does: a copy before an upgrade, and a newer database refused untouched', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const db = join(dir, 'wastebook.db');
  const run = on(db);
  run('add', '旧版本写的');
  // As the last version (0.18.10) left it: one migration short (the erasing's, as core's tests take it off).
  const raw = new DatabaseSync(db);
  raw.exec(`BEGIN; ${WITHOUT_ERASE}
    PRAGMA user_version = ${(raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version - 1}; COMMIT;`);
  raw.close();
  assert.equal(parse(run('tail').trim()).text, '旧版本写的');
  assert.equal(readdirSync(join(dir, 'backups')).length, 1, 'a copy was kept before the upgrade');
  const newer = new DatabaseSync(db);
  newer.exec('PRAGMA user_version = 999');
  newer.close();
  const before = readFileSync(db);
  assert.throws(() => run('tail'), refused(/newer Wastebook.*Nothing was changed/));
  assert.deepEqual(readFileSync(db), before, 'untouched');
});

test('tail all prints the whole page', () => {
  const wb = cli();
  for (let i = 1; i <= 12; i++) wb('add', `line ${i}`);
  assert.equal(wb('tail').trim().split('\n').length, 10);
  assert.deepEqual(wb('tail', 'all').trim().split('\n').map((l) => parse(l).text), Array.from({ length: 12 }, (_, i) => `line ${i + 1}`));
  assert.throws(() => wb('tail', 'most'), refused(/positive whole number/));
});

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
  wb('add', '项目');
  const top = last(wb);
  wb('add', '--under', top.ref, '一件事');
  const mid = last(wb);
  wb('add', '--under', mid.ref, '里面一句');
  wb('add', '--under', top.ref, '旁边的事');
  wb('fold', mid.ref);
  const out = wb('show', mid.ref).trimEnd().split('\n');
  assert.match(out[0]!, new RegExp(`^${mid.ref}  r1  written \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}$`));
  assert.deepEqual(out.slice(1).map((l) => parse(l).text), ['项目', '    ▸ 一件事', '        里面一句'], 'not its siblings');
  wb('edit', mid.ref, '一件事，改过');
  assert.match(wb('show', mid.ref).split('\n')[0]!, /  r2  written .*, last changed \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  wb('rm', mid.ref);
  assert.match(wb('show', mid.ref).split('\n')[0]!, /  r3  .*deleted \(in the trash\)/, 'a deleted block can still be read');
});

test('search says where each block sits', () => {
  const wb = cli();
  wb('add', '这周的计划，这一行很长很长很长很长很长很长很长很长');
  wb('add', '--under', last(wb).ref, '提了 pr');
  wb('add', '--under', last(wb).ref, '审完了');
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

test('step 19: an item block prints which block its item started from; responses under it print what they say; neither changes kind', async () => {
  const { Store, text, uuidv7 } = await import('@wastebook/core');
  const db = join(mkdtempSync(join(tmpdir(), 'wb-')), 'cli.db');
  const s = new Store(db);
  const start = s.add(text('答应老王周五前报价'));
  const item = uuidv7();
  const ib = s.add(text('给老王报价'), { kind: 'item', props: { item, start: start.id } });
  s.add(text(''), { parent: ib.id, kind: 'response', props: { answer: 'later', day: '2026-12-20' } });
  s.add(text('他说不急'), { parent: ib.id, kind: 'response', props: { answer: 'not_item' } });
  s.add(text('财务还没给数'), { parent: ib.id });
  s.close();
  const wb = (...args: string[]) => execFileSync(process.execPath, [main, ...args], { env: { ...process.env, WASTEBOOK_DB: db }, encoding: 'utf8' });
  const lines = wb('tail').trim().split('\n').map(parse);
  const startRef = lines[0]!.ref;
  assert.deepEqual(lines.map((l) => l.text), [
    // Step 25: an item block no panel has: the user started that item (New item), and answered 非事项 since,
    // so its start carries no mark; step 24: the item block shows its code.
    '答应老王周五前报价',
    `{item ${item.slice(-6)} from ${startRef}} 给老王报价  〔item ${item.slice(-6)}〕`,
    '    {later 2026-12-20} ',
    '    {not an item} 他说不急',
    '    财务还没给数',
  ]);
  assert.match(wb('show', lines[1]!.ref), new RegExp(`^item [0-9a-f-]{36}, started from ${startRef}$`, 'm'));
  assert.match(wb('help'), /\{item <code> from <ref>\}/);
  assert.throws(() => wb('kind', lines[2]!.ref, 'todo'), (e: { stderr: string; status: number }) => e.status === 2 && /stays as it was made/.test(e.stderr));
  assert.throws(() => wb('kind', lines[1]!.ref, 'h1'), (e: { stderr: string }) => /stays as it was made/.test(e.stderr));
  assert.equal(wb('tail').trim().split('\n').map(parse)[2]!.text, '    {later 2026-12-20} ', 'nothing was written');
});

test('step 20: a review through wb, read only as the skill runs it: check writes nothing, done writes the next version, items shows it, back goes back', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = db0();
  const wb = on(db);
  wb('add', '答应老王周五前把报价发过去');
  wb('add', '报价发给老王了');
  const [quote, sent] = wb('tail').trim().split('\n').map(parse);
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const file = join(mkdtempSync(join(tmpdir(), 'wb-')), 'review.json');
  const review = (x: object) => (writeFileSync(file, JSON.stringify(x)), file);
  const first = {
    based_on: 0, seen: 2, agent: 'test', opening: '报价在等财务。',
    items: [{ item: '+q', title: '给老王报价', due: '2026-12-11', why: '答应了' }],
    blocks: [{ item: '+q', block: quote!.ref, role: 'start', why: '答应的那句' }],
    unrelated: [sent!.ref], // step 25, second round: every block read is accounted for
  };

  assert.equal(ro('items'), '', 'an empty panel prints nothing');
  const check = ro('review', 'check', review(first));
  assert.match(check, /^version 1, built on nothing, read the notes up to #2$/m);
  assert.match(check, /new {5}\+q  给老王报价\n {10}due: 2026-12-11\n {10}why: 答应了/);
  assert.match(check, /check: nothing written/);
  assert.equal(ro('review', 'list'), '', 'still no version');

  assert.throws(() => ro('review', 'done', review({ ...first, items: [{ ...first.items[0], titel: 'x' }] })), refused(/refused; nothing was written\.\n  items\[0\]: no field titel/));
  assert.throws(() => ro('review', 'done', review({ ...first, blocks: [] })), refused(/items\[0\]: no start block/));
  assert.throws(() => ro('review', 'done', review({ ...first, blocks: [{ ...first.blocks[0], block: 'ffffff' }] })), refused(/no block ends with ffffff/));
  assert.throws(() => ro('review', 'done', review({ ...first, items: [{ ...first.items[0], due: '下周五' }, { item: '+h', why: '' }], blocks: [{ ...first.blocks[0], block: 'ffffff' }] })),
    (e: { status: number; stderr: string }) => e.status === 2 && /blocks\[0\]: block: no block ends with ffffff/.test(e.stderr) && /items\[0\]: due:/.test(e.stderr)
      && /items\[1\]: why/.test(e.stderr) && /items\[1\]: a new item needs a title/.test(e.stderr) && !/items\[0\]: no start block/.test(e.stderr),
    'a code that names nothing, and every other problem, at once; not "no start block" for the item whose start could not be read');
  assert.throws(() => ro('review', 'done', '/nowhere.json'), refused(/cannot read \/nowhere\.json/));

  const stdin = execFileSync(process.execPath, [main, 'review', 'done'], { env: { ...process.env, WASTEBOOK_DB: db, WASTEBOOK_READONLY: '1' }, encoding: 'utf8', input: JSON.stringify(first) });
  assert.match(stdin, /written: version 1\.$/m, 'from stdin');
  assert.throws(() => ro('review', 'done', review(first)), refused(/based_on: the newest version is 1, not 0/));

  const items = ro('items');
  assert.match(items, /^version 1  .*  by test  read the notes up to #2; they are at #2$/m);
  assert.match(items, /^opening: 报价在等财务。$/m);
  const code = /^([0-9a-f]{6})  open  给老王报价  · due 2026-12-11$/m.exec(items)?.[1];
  assert.ok(code, items);
  assert.match(items, new RegExp(`^    start    ${quote!.ref}  答应老王周五前把报价发过去$`, 'm'));

  const done = ro('review', 'done', review({ based_on: 1, seen: 2, items: [{ item: code, state: 'done', why: '发了' }],
    blocks: [{ item: code, block: sent!.ref, role: 'result', why: '发了的那句' }] }));
  assert.match(done, /changed [0-9a-f]{6}  给老王报价\n {10}state: open → done/);
  assert.match(done, new RegExp(`block {3}[0-9a-f]{6}  \\+ result  ${sent!.ref}  报价发给老王了`));
  assert.doesNotMatch(ro('items'), /给老王报价/, 'done is not open');
  assert.match(ro('items', 'all'), new RegExp(`${code}  done  给老王报价`));

  assert.match(ro('review', 'back'), /written: version 3, the panel as version 1 had it\. The next review reads the notes from #2\./);
  assert.match(ro('items'), new RegExp(`${code}  open  给老王报价`));
  assert.deepEqual(ro('review', 'list').trimEnd().split('\n').map((l) => l.replace(/  \d{4}-.*? \d\d:\d\d  /, '  ')), [
    '   3  back to version 1  read up to #2  by wb review back',
    '   2  1 item, 1 block  read up to #2',
    '   1  1 item, 1 block  read up to #2  by test',
  ]);
  assert.equal(wb('log').trim().split('\n').length, 2, 'the notes: not a word written');
  const help = ro('help');
  for (const c of ['items', 'review', 'review check', 'review done', 'review back', 'review list']) assert.match(help, new RegExp(`wb ${c}\\b`), c);
});

test('step 21: wb review gathers what a review reads: how, the panel, what changed since it last read, and what the user said on the items that touches', async () => {
  const { writeFileSync } = await import('node:fs');
  const { Store, text } = await import('@wastebook/core');
  const db = db0();
  const wb = on(db);
  wb('add', '答应老王周五前把报价发过去');
  wb('add', '周末去爬山？');
  const [quote, hike] = wb('tail').trim().split('\n').map(parse);
  wb('add', '--under', quote!.ref, '财务说数要等周四');
  const money = parse(wb('tail').trim().split('\n').find((l) => l.endsWith('财务说数要等周四'))!);
  const ro = on(db, { WASTEBOOK_READONLY: '1' });

  const first = ro('review');
  assert.match(first, /^Hand it in with "based_on": 0, "seen": 3 /m);
  assert.match(first, /^HOW TO REVIEW$/m);
  assert.match(first, /^THE PANEL: empty/m);
  assert.match(first, /^\+ \d{4}-.*  答应老王周五前把报价发过去$/m, 'the first review reads everything, all new');
  assert.match(first, /^\+ \d{4}-.*  周末去爬山？$/m);

  const file = join(mkdtempSync(join(tmpdir(), 'wb-')), 'review.json');
  writeFileSync(file, JSON.stringify({ based_on: 0, seen: 3, items: [{ item: '+q', title: '给老王报价', why: '答应了' }],
    blocks: [{ item: '+q', block: quote!.ref, role: 'start', why: '答应的那句' }],
    unrelated: [hike!.ref, money!.ref] }));
  ro('review', 'done', file);
  const code = /^([0-9a-f]{6})  open  给老王报价$/m.exec(ro('items'))![1]!;
  const quiet = ro('review');
  assert.match(quiet, /^Hand it in with "based_on": 1, "seen": 3 /m);
  assert.match(quiet, /^WHAT CHANGED SINCE #3: nothing\.$/m, 'the next review reads only what came after');
  assert.match(quiet, new RegExp(`^${code}  open  给老王报价$`, 'm'));
  assert.doesNotMatch(quiet, /start {4}/, 'an item nothing touched comes without its blocks');

  wb('add', '--under', quote!.ref, '老王嫌贵，要重报');
  const s = new Store(db);
  const item = s.panel()!.items[0]!.id;
  const ib = s.add(text('给老王报价'), { kind: 'item', props: { item, start: s.idsEndingWith(quote!.ref)[0]! } });
  s.add(text('等他回'), { parent: ib.id, kind: 'response', props: { answer: 'later', day: '2026-12-20' } });
  s.close();
  const busy = ro('review');
  assert.match(busy, /^Hand it in with "based_on": 1, "seen": 6 /m);
  assert.match(busy, new RegExp(`^  \\d{4}-.*  ${quote!.ref}  r1  答应老王周五前把报价发过去  〔item ${code}: start〕$`, 'm'), 'what it sits in, unmarked, with its item');
  assert.match(busy, /^\+ \d{4}-.*      老王嫌贵，要重报$/m);
  assert.match(busy, new RegExp(`^    start    ${quote!.ref}  答应老王周五前把报价发过去$`, 'm'), 'a touched item comes with its blocks');
  assert.match(busy, /answered: later 2026-12-20/);
  assert.match(busy, /^WHAT THE USER SAID ON THESE ITEMS/m);
  assert.match(busy, new RegExp(`^  \\d{4}-.*  \\{item ${code} from ${quote!.ref}\\} 给老王报价  〔item ${code}〕$`, 'm'));
  assert.doesNotMatch(busy, /周末去爬山|财务说数要等周四/, 'what did not change is not read again, not even beside what did');
});

test('steps 24 and 25: both ends carry the item\'s code; what the user did with the buttons shows, and a review that goes against it is refused', async () => {
  const { writeFileSync } = await import('node:fs');
  const { Store, text, handIn, lastLseq, uuidv7, addToItem, newItem, comment } = await import('@wastebook/core');
  const db = db0();
  const s = new Store(db);
  const quote = s.add(text('答应老王周五前把报价发过去'));
  const money = s.add(text('财务说周三给数'));
  const item = uuidv7();
  handIn(s, { basedOn: 0, seen: lastLseq(s), items: [{ id: item, title: '给老王报价', why: '答应了' }], blocks: [{ item, block: quote.id, role: 'start', why: '原话' }] });
  addToItem(s, { item, block: money.id });
  comment(s, { item, words: '老王说下周也行' });
  const started = newItem(s, { block: money.id }).itemBlock.props.item!;
  s.close();
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const code = item.slice(-6);
  const tail = ro('tail').trim().split('\n').map((l) => parse(l).text);
  assert.deepEqual(tail, [
    `答应老王周五前把报价发过去  〔item ${code}: start〕`,
    `财务说周三给数  〔item ${started.slice(-6)}: start; ${code}: mention〕`,
    `{item ${code} from ${quote.id.slice(-6)}} 给老王报价  〔item ${code}〕`,
    `    ((财务说周三给数))(${money.id.slice(-6)})`,
    '    老王说下周也行',
    `{item ${started.slice(-6)} from ${money.id.slice(-6)}}   〔item ${started.slice(-6)}〕`,
  ]);
  assert.match(ro('items'), new RegExp(`^${started.slice(-6)}  open  \\(no title yet: the user started it with New item\\)$`, 'm'));
  const file = join(mkdtempSync(join(tmpdir(), 'wb-')), 'review.json');
  writeFileSync(file, JSON.stringify({ based_on: 1, seen: 99, blocks: [{ item: code, block: money.id.slice(-6), role: null, why: '无关' }] }));
  assert.throws(() => ro('review', 'check', file), (e: { stderr: string; status: number }) => e.status === 2 && /Add to item/.test(e.stderr) && /title: the user started/.test(e.stderr) === false);
  assert.match(ro('review'), /an item the user started \(no title yet\)/);
});

test('step 25, second round: wb review done refuses a review that passed a block over; --from reads again from a version or a day', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = db0();
  const wb = on(db);
  wb('add', '答应老王周五前把报价发过去');
  wb('add', '晚上和小周吃饭，他说老王那边其实不急');
  const [quote, dinner] = wb('tail').trim().split('\n').map(parse);
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const file = join(mkdtempSync(join(tmpdir(), 'wb-')), 'review.json');
  const review = (x: object) => (writeFileSync(file, JSON.stringify(x)), file);
  const first = { based_on: 0, seen: 2, items: [{ item: '+q', title: '给老王报价', why: '答应了' }], blocks: [{ item: '+q', block: quote!.ref, role: 'start', why: '原话' }] };

  assert.throws(() => ro('review', 'done', review(first)), refused(new RegExp(`unrelated: 1 block it read is on no item and not in unrelated: ${dinner!.ref}\\. Put each on an item`)));
  assert.throws(() => ro('review', 'done', review({ ...first, unrelated: 'x' })), refused(/unrelated: a list of block codes/));
  assert.match(ro('review', 'done', review({ ...first, unrelated: [dinner!.ref] })), /written: version 1/);

  assert.match(ro('review'), /^WHAT CHANGED SINCE #2: nothing\.$/m);
  assert.match(ro('review', '--from', '1'), /^WHAT CHANGED SINCE #2: nothing\.$/m, 'from where version 1 read');
  assert.throws(() => ro('review', '--from', '7'), /wb review --from: a version \(1 to 1\) or a day, YYYY-MM-DD/);
  const day = ro('review', '--from', wb('tail').slice(0, 10)); // the day the notes were written, in their zone
  assert.match(day, /^WHAT CHANGED SINCE #0: /m, 'from today: everything written today');
  assert.match(day, new RegExp(`^\\+ .*${dinner!.ref}  r1  晚上和小周吃饭`, 'm'), 'the block passed over is there to read again');
  assert.match(day, /^Hand it in with "based_on": 1, "seen": 2 /m, 'handed in on the newest version as ever');
  assert.match(ro('help'), /wb review --from <n\|YYYY-MM-DD>/);
});

test('step 39: wb kind makes a habit; its logs print what they are; wb habits counts the day, the 8 weeks and the two numbers; a review leaves logs out', async () => {
  const { Store, markHabit, nudge, answerNudge } = await import('@wastebook/core');
  const db = db0();
  const wb = on(db);
  wb('tz', 'Asia/Shanghai');
  wb('add', '倒完水，提肛 30 次');
  wb('add', '喝一杯水');
  const [a, b] = wb('tail').trim().split('\n').map(parse);
  assert.match(wb('kind', a!.ref, 'habit', '3'), /\{habit 3\/day\} 倒完水，提肛 30 次$/m);
  for (const bad of [['habit'], ['habit', '0'], ['habit', '21'], ['habit', '2.5'], ['todo', '3']]) {
    assert.throws(() => wb('kind', b!.ref, ...bad), refused(/wb kind/), bad.join(' '));
  }
  wb('kind', b!.ref, 'habit', '4');
  const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10); // today in Shanghai
  const s = new Store(db);
  const ids = s.tail(2).map((x) => x.id);
  const n = nudge(s, ids[0]!);
  answerNudge(s, n, 'done', { log: markHabit(s, ids[0]!, { by: 'reminder', amount: 25, words: '少做了几个' }).id });
  markHabit(s, ids[0]!, { by: 'self' });
  answerNudge(s, nudge(s, ids[1]!), 'skipped');
  s.close();
  const lines = wb('tail').trim().split('\n').map(parse);
  assert.equal(lines.at(-2)!.text, `{did ${a!.ref} 25, after a nudge, ${day}} 少做了几个`);
  assert.equal(lines.at(-1)!.text, `{did ${a!.ref}, self, ${day}}`); // no words: the line ends there (trimmed)
  assert.match(wb('show', lines.at(-1)!.ref), new RegExp(`^a time of habit ${a!.ref}: 倒完水，提肛 30 次$`, 'm'));
  const habits = wb('habits').trim().split('\n');
  assert.match(habits[0]!, new RegExp(`^HABITS ON ${day} \\(Asia/Shanghai\\)`));
  assert.match(habits[1]!, new RegExp(`^  ${a!.ref}  2/3  (·{7} ){7}·{6}◐  倒完水，提肛 30 次$`));
  assert.match(habits[2]!, new RegExp(`^  ${b!.ref}  0/4  (·{7} ){7}·{7}  喝一杯水$`));
  assert.equal(habits[3], `THE 14 DAYS TO ${day}: nudged 2 times, done after 1 (50%); done 2 times, 1 unasked (50%)`);
  assert.throws(() => wb('habits', 'today'), refused(/wb habits: usage/));
  assert.match(on(db, { WASTEBOOK_READONLY: '1' })('habits'), /HABITS ON/, 'reading habits is reading');
  const review = on(db, { WASTEBOOK_READONLY: '1' })('review');
  assert.doesNotMatch(review, /\{did /, 'the times done are not in what a review reads');
  assert.match(review, /\{habit 3\/day\} 倒完水/, 'the habits are, marked as such');
});

test('step 44: a slot block prints its day and time, the user\'s words under it; a log ticked on the plan says so; neither is wb\'s to make or change', async () => {
  const { Store, markHabit, uuidv7, text } = await import('@wastebook/core');
  const db = db0();
  const wb = on(db);
  wb('tz', 'Asia/Shanghai');
  wb('add', '提肛 30 次');
  const h = last(wb);
  wb('kind', h.ref, 'habit', '3');
  const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10); // today in Shanghai
  const s = new Store(db);
  const plan = uuidv7();
  const slot = s.add(text('整理简历'), { kind: 'plan_slot', props: { day, slot: uuidv7(), plan, time: '15:40–17:10' } });
  s.add(text('没做，被 PR 挤掉了'), { parent: slot.id });
  s.add(text(`${day.slice(5, 7).replace(/^0/, '')} 月这一天`), { kind: 'plan_slot', props: { day, plan } });
  markHabit(s, s.tail(5)[0]!.id, { by: 'plan', amount: 10 });
  s.close();
  const out = wb('tail', 'all').trim().split('\n');
  const at = out.findIndex((l) => l.includes('{slot '));
  assert.equal(parse(out[at]!).text, `{slot ${day} 15:40–17:10} 整理简历`);
  assert.match(out[at + 1]!, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  [0-9a-f]{6}  r1      没做，被 PR 挤掉了$/, 'the user\'s words, one level in');
  assert.match(parse(out[at + 2]!).text, new RegExp(`^\\{slot ${day} day\\} `));
  assert.equal(parse(out[at + 3]!).text, `{did ${h.ref} 10, on the plan, ${day}}`);
  const ref = parse(out[at]!).ref;
  assert.throws(() => wb('edit', ref, '整理简历和作品集'), refused(/stay as they were made/));
  assert.throws(() => wb('kind', ref, 'todo'), refused(/stays as it was made/));
  const review = on(db, { WASTEBOOK_READONLY: '1' })('review');
  assert.match(review, new RegExp(`^\\+ .*没做，被 PR 挤掉了`, 'm'), 'what the user wrote under it is read');
  assert.doesNotMatch(review, /^\+ .*\{slot /m, 'the slot block is only what it sits in');
  assert.match(on(db, { WASTEBOOK_READONLY: '1' })('help'), /\{slot 2026-12-19 15:40–17:10\}/);
});

test('step 45: an agent reading only hands in a day\'s plan; wb plan prints it, with what the user said about each slot; refusals say every problem at once', async () => {
  const { writeFileSync } = await import('node:fs');
  const { Store, text } = await import('@wastebook/core');
  const db = db0();
  const wb = on(db);
  wb('tz', 'Asia/Shanghai');
  wb('add', '提肛 30 次');
  const h = last(wb);
  wb('kind', h.ref, 'habit', '3');
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const file = join(mkdtempSync(join(tmpdir(), 'wb-')), 'plan.json');
  const plan = {
    day, based_on: 0, seen: 3, from: '00:00', agent: 'claude-code', note: '今天不排健身：昨天练过',
    slots: [
      { start: '00:00', end: '00:01', title: '整理简历', main: true, why: '周五前要交', habits: [{ habit: h.ref, at: '00:00', amount: 10 }] },
      { start: '23:30', end: null, title: '睡觉', why: '你说过 12 点前睡' },
    ],
  };
  writeFileSync(file, JSON.stringify({ ...plan, note: '', slots: [{ ...plan.slots[0], habits: [{ habit: 'zzzzzz' }] }, { ...plan.slots[1], end: '23:30' }] }));
  assert.throws(() => ro('plan', 'done', file), (e: { status: number; stderr: string }) => e.status === 2
    && [/refused; nothing was written/, /^  note: /m, /^  slots\[0\]\.habits\[0\]: habit: nothing ends with zzzzzz$/m, /^  slots\[1\]: end: the same as start$/m].every((re) => re.test(e.stderr)));
  writeFileSync(file, JSON.stringify(plan));
  assert.match(ro('plan', 'check', file), /^check: version 1 of .* would be written, 2 slots\. Nothing written/m);
  const done = ro('plan', 'done', file);
  assert.match(done, /^written: version 1 of /m);
  assert.match(done, new RegExp(`^PLAN ${day} \\(Asia/Shanghai\\): version 1 of 1, .* by claude-code; planned from 00:00`, 'm'));
  assert.match(done, /^note: 今天不排健身：昨天练过$/m);
  assert.match(done, /^[ ▶] 00:00–00:01 +[0-9a-f]{6}  ★ 整理简历$/m);
  assert.match(done, new RegExp(`^ {16}with: 提肛 30 次 \\(${h.ref}\\) at 00:00 ×10$`, 'm'));
  assert.match(done, /^[ ▶] 23:30– +[0-9a-f]{6}  睡觉$/m);
  // The user says something about the first slot (the timeline will, step 48).
  const s = new Store(db);
  const p = s.db.prepare('SELECT id FROM plans').get() as { id: string };
  const slot = (s.db.prepare(`SELECT slot FROM plan_slots WHERE title = '整理简历'`).get() as { slot: string }).slot;
  const b = s.add(text('整理简历'), { kind: 'plan_slot', props: { day, slot, plan: p.id, time: '00:00–00:01' } });
  s.add(text('做完了，比计划晚半小时'), { parent: b.id });
  s.close();
  assert.match(ro('plan'), /^ {16}said \d\d:\d\d: 做完了，比计划晚半小时$/m);
  // Planning again: built on version 1, keeping the slots by their codes.
  const code = /^[ ▶] 00:00–00:01 +([0-9a-f]{6,})/m.exec(done)![1]!;
  writeFileSync(file, JSON.stringify({ ...plan, from: '00:00', based_on: 0, note: '重排' }));
  assert.throws(() => ro('plan', 'done', file), refused(/based_on: version 1 of .* is the newest \(it came in after you read the plan\)/));
  writeFileSync(file, JSON.stringify({ ...plan, based_on: 1, note: '重排', slots: [{ ...plan.slots[0], slot: code }, plan.slots[1]] }));
  assert.match(ro('plan', 'done', file), /^written: version 2 of /m);
  assert.match(ro('plan', 'list'), /^ {3}2  .*from 00:00  2 slots  read up to #3  by claude-code\n {3}1  /m);
  assert.match(ro('plan', day, '1'), /version 1 of 2/);
  assert.throws(() => ro('plan', 'yesterday'), refused(/wb plan: usage/));
  assert.match(ro('help'), /wb plan check \[file\]/);
});

test('step 46: wb plan context gives the how first, word for word, then the user\'s words on plans, the day, what to plan, the numbers, and where to hand it in', async () => {
  const { Store, text, uuidv7 } = await import('@wastebook/core');
  const db = db0();
  const wb = on(db);
  wb('tz', 'Asia/Shanghai');
  wb('add', '提肛 30 次');
  wb('kind', last(wb).ref, 'habit', '3');
  wb('add', '[ ] 买牙膏');
  wb('kind', last(wb).ref, 'todo');
  const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
  const s = new Store(db);
  const b = s.add(text('学乐理'), { kind: 'plan_slot', props: { day: yesterday, slot: uuidv7(), plan: uuidv7(), time: '17:30–18:15' } });
  s.add(text('没做，被 PR 挤掉了'), { parent: b.id });
  s.close();
  const ro = on(db, { WASTEBOOK_READONLY: '1' });
  const a = ro('plan', 'context');
  assert.equal(a.split('\n')[0], 'HOW TO PLAN A DAY');
  assert.equal(ro('plan', 'context').split('\n\n')[0], a.split('\n\n')[0], 'the how is the same every time');
  const at = (re: RegExp) => { const m = re.exec(a); assert.ok(m, String(re)); return m.index; };
  const parts = [/^1\. WHAT THE USER SAID ABOUT PLANS/m, /^2\. \d{4}-\d\d-\d\d, \w+day, now \d\d:\d\d \(Asia\/Shanghai\)$/m, /^3\. WHAT TO PLAN$/m, /^4\. NUMBERS/m, /^5\. MORE: /m, /^Hand it in with "day": "\d{4}-\d\d-\d\d", "based_on": 0, "seen": \d+, "from": "\d\d:\d\d"/m].map(at);
  assert.deepEqual([...parts].sort((x, y) => x - y), parts, 'in that order');
  assert.match(a, new RegExp(`^ {4}${yesterday} 17:30–18:15 学乐理: 没做，被 PR 挤掉了$`, 'm'), 'their words, with the slot (the plan itself is gone: its slot block still reads)');
  assert.match(a, /^ {4}.*\[ \] 买牙膏$/m);
  assert.match(a, /^ {4}[0-9a-f]{6}  0\/3  提肛 30 次$/m);
  assert.match(a, /of 0 slots that ended, the user answered 0: too few to go by$/m);
  assert.throws(() => ro('plan', 'context', 'today'), refused(/wb plan context: usage/));
  assert.match(ro('help'), /wb plan context \[date\]/);
});

test('erase: only what is deleted, one block or the whole trash; the words leave the file, the picture its folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const env = { ...process.env, WASTEBOOK_DB: join(dir, 'cli.db') };
  const run = (...args: string[]) => spawnSync(process.execPath, [main, ...args], { env, encoding: 'utf8' });
  run('add', '离婚协议下周三签'); run('add', '今天跑步'); run('add', '另一句要删的话');
  const [a, , c] = run('tail').stdout.trim().split('\n').map(parse);
  const no = run('erase', a!.ref);
  assert.equal(no.status, 2);
  assert.match(no.stderr, /Only a deleted block .* nothing was erased/);
  run('rm', a!.ref); run('rm', c!.ref);
  assert.equal(run('erase', a!.ref).stdout, 'erased  1 block\n');
  const file = readFileSync(join(dir, 'cli.db'));
  assert.ok(!file.includes(Buffer.from('离婚协议')) && file.includes(Buffer.from('另一句要删的话')));
  assert.equal(run('erase', '--trash').stdout, 'erased  1 block\n');
  assert.match(run('erase', '--trash').stderr, /the trash is empty/);
  assert.equal(run('trash').stdout, '');
  assert.match(run('log').stdout, /  erase  /);
  const refused = spawnSync(process.execPath, [main, 'erase', '--trash'], { env: { ...env, WASTEBOOK_READONLY: '1' }, encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /only reads here/);
});

test('export writes the days into a new folder, and never into one with something in it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const env = { ...process.env, WASTEBOOK_DB: join(dir, 'cli.db') };
  const run = (...args: string[]) => spawnSync(process.execPath, [main, ...args], { env, encoding: 'utf8' });
  run('add', '今天跑步');
  const to = join(dir, 'out');
  assert.match(run('export', to).stdout, /^exported  1 day, 0 pictures/);
  const [day] = readdirSync(to);
  assert.match(day!, /^\d{4}-\d{2}-\d{2}\.md$/);
  assert.equal(readFileSync(join(to, day!), 'utf8'), '- 今天跑步\n');
  const again = run('export', to);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /not empty; nothing was written/);
});
