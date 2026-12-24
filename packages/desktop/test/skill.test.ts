// Step 18d: installing the skill. Every path here is a temp folder: the real
// ~/.claude (and the other agents') and the real data are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, text } from '@wastebook/core';
import { appOf, installSkill, parseAgent, skillFiles, skillFolders, skillStatus, type SkillSource } from '../src/skill.ts';
import { AGENTS } from '../src/rows.ts';
import { GIT_BASH, runWb } from './run-wb.ts';

const wbSource = fileURLToPath(new URL('../../cli/src/main.ts', import.meta.url));

function setup(dbDir = 'data'): SkillSource & { root: string } {
  const root = mkdtempSync(join(tmpdir(), 'wb-skill-'));
  mkdirSync(join(root, dbDir), { recursive: true });
  // Node stands in for the app's executable run as Node: wb is the repo's.
  return { root, skills: join(root, 'claude', 'skills'), db: join(root, dbDir, 'wastebook.db'), runtime: process.execPath, wb: wbSource, app: '/Applications/Wastebook.app', version: '0.18.3' };
}
const windows = process.platform === 'win32';
const run = (src: SkillSource, ...args: string[]): string => {
  const r = runWb(join(src.skills, 'wastebook'), args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('installing writes the skill next to the database and links it where agents look; its wb works on that database', () => {
  const src = setup("Application Support/it's mine"); // a space and a quote in the path
  assert.equal(skillStatus(src).state, 'none');
  const s = installSkill(src);
  assert.equal(s.state, 'this');
  assert.deepEqual([s.db, s.app, s.version], [src.db, src.app, src.version]);
  const link = join(src.skills, 'wastebook');
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), join(src.root, "Application Support/it's mine", 'skill'));
  const md = readFileSync(join(link, 'SKILL.md'), 'utf8');
  assert.match(md, /^---\nname: wastebook\ndescription: .+\n---\n/);
  if (windows) assert.match(md, /Run `& ".*\\Application Support\\it's mine\\skill\\wb\.cmd" help` in PowerShell, or `'.*\\Application Support\\it'\\''s mine\\skill\\wb' help` in Git Bash, first/, 'the path quoted for each shell');
  else {
    assert.match(md, /Run `'.*\/Application Support\/it'\\''s mine\/skill\/wb' help` first/, 'the path quoted for the shell');
    assert.ok(statSync(join(link, 'wb')).mode & 0o100, 'wb can be run');
  }

  const help = run(src, 'help');
  assert.match(help, new RegExp(`Database: ${src.db.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.doesNotMatch(help, /WRITE/, 'read only: the commands that write are not offered');
  const store = new Store(src.db);
  store.add(text('你写的一句'));
  store.close();
  assert.match(run(src, 'tail'), /你写的一句/, 'it reads the database next to the skill');
  const log = run(src, 'log');
  if (windows && existsSync(GIT_BASH)) {
    const bash = spawnSync(GIT_BASH, ['-c', '"$0" tail', join(link, 'wb')], { encoding: 'utf8' });
    assert.match(bash.stdout, /你写的一句/, `in Git Bash too: ${bash.stderr}`);
  }
  const add = runWb(link, ['add', 'agent 想写的']);
  assert.deepEqual([add.status, /refused, wb only reads here/.test(add.stderr)], [2, true], 'and only reads');
  assert.equal(run(src, 'log'), log, 'nothing was written');
});

test('installing again from another database, or another version, takes the link over; the settings say what it points at', () => {
  const a = setup('a');
  const b = { ...a, db: join(a.root, 'b', 'wastebook.db') };
  mkdirSync(join(a.root, 'b'));
  installSkill(a);
  const s = new Store(a.db);
  s.add(text('in a'));
  s.close();
  assert.equal(installSkill(b).state, 'this');
  assert.deepEqual(skillStatus(a), { link: join(a.skills, 'wastebook'), state: 'other', to: join(a.root, 'b', 'skill'), db: b.db, app: a.app, version: a.version });
  assert.doesNotMatch(run(a, 'tail'), /in a/, 'the link is b\'s now');
  const newer = { ...a, version: '0.19.0', app: '/Applications/Wastebook 0.19.app' };
  assert.equal(skillStatus(newer).state, 'other');
  installSkill(newer);
  assert.equal(skillStatus(a).state, 'other', 'same database, but another app wrote its wb');
  assert.equal(skillStatus(newer).version, '0.19.0');
  assert.match(run(a, 'tail'), /in a/);
});

test('a folder of its own where the link goes is someone else\'s: left alone, nothing installed', () => {
  const src = setup();
  mkdirSync(join(src.skills, 'wastebook'), { recursive: true });
  writeFileSync(join(src.skills, 'wastebook', 'SKILL.md'), 'mine');
  assert.equal(installSkill(src).state, 'taken');
  assert.equal(readFileSync(join(src.skills, 'wastebook', 'SKILL.md'), 'utf8'), 'mine');
  assert.ok(!existsSync(join(src.root, 'data', 'skill')), 'not even the folder next to the data');
});

test('a link to something gone is replaced', () => {
  const src = setup();
  mkdirSync(src.skills, { recursive: true });
  symlinkSync(join(src.root, 'gone'), join(src.skills, 'wastebook'));
  assert.deepEqual(skillStatus(src), { link: join(src.skills, 'wastebook'), state: 'other', to: join(src.root, 'gone') });
  assert.equal(installSkill(src).state, 'this');
});

test('each agent has a folder of skills of its own; $CLAUDE_CONFIG_DIR and $CODEX_HOME move theirs; a name that is not an agent is refused', () => {
  const at = skillFolders({}, '/home/me');
  assert.deepEqual(at, {
    claude: normalize('/home/me/.claude/skills'), codex: normalize('/home/me/.codex/skills'),
    antigravity: normalize('/home/me/.gemini/config/skills'), workbuddy: normalize('/home/me/.workbuddy/skills'),
  });
  assert.deepEqual(Object.keys(at), AGENTS.map((a) => a.id));
  const moved = skillFolders({ CLAUDE_CONFIG_DIR: '/c', CODEX_HOME: '/x' }, '/home/me');
  assert.deepEqual([moved.claude, moved.codex], ['/c/skills', '/x/skills'].map(normalize));
  assert.equal(parseAgent('codex'), 'codex');
  for (const bad of ['../x', 'Codex', undefined, null, 1]) assert.throws(() => parseAgent(bad));
});

test('agents are installed one by one; those on the same database share the folder, so installing a new version for one is the new version for all', () => {
  const claude = setup();
  const codex = { ...claude, skills: join(claude.root, 'codex', 'skills') };
  installSkill(claude);
  assert.deepEqual([skillStatus(claude).state, skillStatus(codex).state], ['this', 'none'], 'the other is not installed along with it');
  installSkill(codex);
  assert.deepEqual([skillStatus(claude).state, skillStatus(codex).state], ['this', 'this']);
  const v = { version: '0.19.0' };
  installSkill({ ...codex, ...v });
  assert.equal(skillStatus({ ...claude, ...v }).state, 'this');
});

test('the app shown is the .app the executable sits in', () => {
  assert.equal(appOf('/Applications/Wastebook.app/Contents/MacOS/Wastebook'), '/Applications/Wastebook.app');
  assert.equal(appOf('/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), '/repo/node_modules/electron/dist/Electron.app');
  assert.equal(appOf('/usr/local/bin/node'), '/usr/local/bin/node');
});

test('on Windows there is a wb.cmd too: its paths as they are, a % doubled, only reading; none elsewhere', () => {
  const src = { ...setup(), runtime: 'D:\\100% 我的\\Wastebook.exe', wb: 'D:\\wb.mjs' };
  const files = skillFiles(src, 'win32');
  assert.deepEqual(Object.keys(files), ['SKILL.md', 'wb', 'wb.cmd']);
  assert.match(files['wb.cmd']!, /\r\n"D:\\100%% 我的\\Wastebook\.exe" "D:\\wb\.mjs" %\*\r\n$/);
  assert.match(files['wb.cmd']!, /^@echo off\r\nchcp 65001 >nul\r\n/, 'read as UTF-8 before any path');
  assert.match(files['wb.cmd']!, /set WASTEBOOK_READONLY=1/);
  assert.match(files['SKILL.md'], /wb\.cmd" help` in PowerShell/);
  assert.deepEqual(Object.keys(skillFiles(src, 'darwin')), ['SKILL.md', 'wb']);
});
