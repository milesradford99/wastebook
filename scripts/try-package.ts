// Opens the app `npm run package` made, as whoever downloads it would, and
// uses it: wb writes a line, the window shows it, the agent skill it installs
// reads it back. Leaves a picture of the window. For CI's machines: there the
// data goes where the app keeps it on that system. On your own computer it
// runs on a temporary database, so it never meets your notes.
//   node scripts/try-package.ts <the app's executable> <wb.mjs> <picture.png>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dataFolder } from '../packages/core/src/home.ts';

const [app, wb, picture] = process.argv.slice(2).map((p) => resolve(p)) as [string, string, string];
const ci = process.env.CI === 'true';
const temp = mkdtempSync(join(tmpdir(), 'wb-try-'));
const home = ci ? homedir() : temp;
const db = join(dataFolder(process.platform, ci ? process.env : {}, home), 'wastebook.db');
const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: join(temp, '.claude') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.WASTEBOOK_DB;
// Not in CI: the database is named outright. macOS may not go by HOME, and the notes kept here must not be opened.
if (!ci) Object.assign(env, { WASTEBOOK_DB: db, HOME: temp, USERPROFILE: temp, APPDATA: join(temp, 'AppData', 'Roaming'), LOCALAPPDATA: join(temp, 'AppData', 'Local') });
if (ci && existsSync(db)) throw new Error(`${db} is already there`);
const LINE = '打包后写的第一句';
const asNode = { ...env, ELECTRON_RUN_AS_NODE: '1' };
const say = (ok: boolean, what: string): void => { console.log(`${ok ? 'ok     ' : 'FAILED '} ${what}`); if (!ok) process.exitCode = 1; };

execFileSync(app, [wb, 'add', LINE], { env: asNode, stdio: 'inherit' });
say(existsSync(db), `wb keeps the data in ${db.replace(home, '~')}`);

const PORT = 9377;
const child = spawn(app, [`--remote-debugging-port=${PORT}`, ...(process.env.TRY_ARGS?.split(' ') ?? [])], { env, stdio: ['ignore', 'inherit', 'inherit'] });
let gone: number | null | undefined;
child.on('exit', (code) => { gone = code; });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let url = '';
for (let i = 0; i < 120 && url === '' && gone === undefined; i++) {
  await sleep(500);
  url = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l) => (l as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? '').catch(() => '');
}
if (url === '') { say(false, `the window opens (the app ${gone === undefined ? 'shows no page' : `ended with ${gone}`})`); child.kill(); process.exit(1); }
const ws = new WebSocket(url);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const ask = (method: string, params: object = {}): Promise<Record<string, unknown>> => new Promise((done) => {
  const mine = ++id;
  ws.addEventListener('message', function heard(e) {
    const m = JSON.parse(String(e.data)) as { id?: number; result?: Record<string, unknown> };
    if (m.id === mine) { ws.removeEventListener('message', heard); done(m.result ?? {}); }
  });
  ws.send(JSON.stringify({ id: mine, method, params }));
});
const js = async (expression: string): Promise<unknown> => ((await ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result as { value?: unknown } | undefined)?.value;
for (let i = 0; i < 120 && (await js(`document.body.dataset.ready === '1'`)) !== true; i++) await sleep(250);
say((await js(`document.querySelector('main').textContent.includes(${JSON.stringify(LINE)})`)) === true, 'the window shows what wb wrote');
say((await js(`typeof process === 'undefined' && typeof require === 'undefined'`)) === true, 'the page has no Node');
console.log(`        keys: ${String(await js(`[...document.querySelectorAll('.bar button')].map((b) => b.title || b.getAttribute('aria-label')).join(' | ')`))}`);
writeFileSync(picture, Buffer.from((await ask('Page.captureScreenshot')).data as string, 'base64'));
const bridge = String(await js(`Object.keys(window).find((k) => window[k] && typeof window[k].installSkill === 'function') ?? ''`));
const status = bridge === '' ? null : await js(`window[${JSON.stringify(bridge)}].installSkill('claude')`) as { state?: string; error?: string } | null;
say(status?.state === 'this', `the skill installs (${JSON.stringify(status)})`);
if (status?.state === 'this') {
  const skill = join(temp, '.claude', 'skills', 'wastebook');
  const read = process.platform === 'win32' ? execFileSync('powershell', ['-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & "${join(skill, 'wb.cmd')}" tail`], { env, encoding: 'utf8' }) : execFileSync(join(skill, 'wb'), ['tail'], { env, encoding: 'utf8' });
  say(read.includes(LINE), 'and its wb reads the notes');
}
await Promise.race([ask('Browser.close'), sleep(2000)]);
for (let i = 0; i < 20 && gone === undefined; i++) await sleep(250);
if (gone === undefined) child.kill();
process.exit();
