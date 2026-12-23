// Step 18d: the skill that lets an agent on this computer (Claude Code,
// Codex, Antigravity, WorkBuddy) read the notes, through `wb` (ADR 0004
// decision 1). Read only: the skill's wb runs with WASTEBOOK_READONLY=1, and
// wb then refuses every command that writes. The notes are your own words;
// what an AI makes of them goes to the panel (step 20), never into them.
//
// Pressing 安装 in the settings writes a small folder next to the database,
// skill/, with SKILL.md and a `wb` that runs this app's own wb on this
// database; then points the agent's own link (`wastebook` in its folder of
// skills: ~/.claude/skills/wastebook) at that folder. The link is replaced
// each time (decided after step 18c: installed by hand, the last install
// wins), so you choose which app and which database an agent uses by pressing
// 安装 in that app. Each agent has its own link, so you choose which agents
// read the notes; those on the same database share the one folder, and
// installing for one brings it up to date for all of them.
//
// SKILL.md says only to run `wb help`: what wb does is written once, in wb.
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { AGENTS, type AgentId, type SkillStatus } from './rows.ts';

export type SkillSource = {
  /** The folder of skills the agent reads (`skillFolders`). */
  skills: string;
  /** The database wb works on. The skill's folder is written next to it. */
  db: string;
  /** What runs wb: this app's executable, run as Node (ELECTRON_RUN_AS_NODE). */
  runtime: string;
  /** wb itself: wb.mjs in the packaged app, packages/cli/src/main.ts from the repo. */
  wb: string;
  /** What the settings show the app as: the .app's path, or the executable's from the repo. */
  app: string;
  version: string;
};

export const SKILL_NAME = 'wastebook';

/**
 * The folder of skills each agent reads for everything you do (checked
 * 2026-12-10; all four follow a link in it). Each is that agent's alone:
 * Codex's documents name ~/.agents/skills, but other agents read that one
 * too, and installing for one must not hand the notes to another; Codex
 * 0.144 reads both. Antigravity's was ~/.gemini/antigravity/skills before.
 */
export function skillFolders(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Record<AgentId, string> {
  return {
    claude: join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'skills'),
    codex: join(env.CODEX_HOME || join(home, '.codex'), 'skills'),
    antigravity: join(home, '.gemini', 'config', 'skills'),
    workbuddy: join(home, '.workbuddy', 'skills'),
  };
}

/** The agent the page names, checked. */
export function parseAgent(v: unknown): AgentId {
  const agent = AGENTS.find((a) => a.id === v);
  if (!agent) throw new Error('no such agent');
  return agent.id;
}

/** The .app a packaged executable sits in (…/Wastebook.app/Contents/MacOS/Wastebook), or the executable itself. */
export function appOf(executable: string): string {
  const at = executable.lastIndexOf('.app/Contents/');
  return at < 0 ? executable : executable.slice(0, at + 4);
}

const skillDir = (src: SkillSource): string => join(dirname(resolve(src.db)), 'skill');
const linkPath = (src: SkillSource): string => join(src.skills, SKILL_NAME);

// Single quotes keep everything as it is in sh (spaces: "Application
// Support"), except a single quote, which is closed, escaped and reopened.
const sh = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;

/** The two files of the skill, as this app would write them now. */
export function skillFiles(src: SkillSource): { 'SKILL.md': string; wb: string } {
  const dir = skillDir(src);
  const db = resolve(src.db);
  const wb = [
    '#!/bin/sh',
    `# wb of Wastebook ${src.version}, on the notes in ${db}.`,
    '# Written by the app (Settings, Agent skill, Install); installing again rewrites it.',
    `# db: ${db}`,
    `# app: ${src.app}`,
    `# version: ${src.version}`,
    `export WASTEBOOK_DB=${sh(db)}`,
    'export WASTEBOOK_READONLY=1',
    'export ELECTRON_RUN_AS_NODE=1',
    `exec ${sh(src.runtime)} ${sh(src.wb)} "$@"`,
    '',
  ].join('\n');
  const skill = [
    '---',
    `name: ${SKILL_NAME}`,
    "description: The user's notes in Wastebook, one endless page written like a journal (流水账), and its panel of the things they have to do or are waiting on. Use to read or search their notes, to-dos and journal, to review the notes into the panel (整理, 更新面板), or when they mention Wastebook. Never writes the notes.",
    '---',
    '',
    `Run \`${sh(join(dir, 'wb'))} help\` first: it says how to read the notes, how to review them into the panel, and the rules to keep.`,
    '',
  ].join('\n');
  return { 'SKILL.md': skill, wb };
}

// Paths as the settings show them: your home folder as ~.
const tilde = (path: string): string => (path.startsWith(homedir() + '/') ? '~' + path.slice(homedir().length) : path);

/** What the agent's link (~/.claude/skills/wastebook) is now, as the settings show it. */
export function skillStatus(src: SkillSource): SkillStatus {
  const link = linkPath(src);
  const shown = tilde(link);
  let to: string;
  try {
    if (!lstatSync(link).isSymbolicLink()) return { link: shown, state: 'taken' }; // a folder of its own: never touched
    to = resolve(dirname(link), readlinkSync(link));
  } catch {
    return { link: shown, state: 'none' };
  }
  let wb: string;
  let md: string;
  try {
    wb = readFileSync(join(to, 'wb'), 'utf8');
    md = readFileSync(join(to, 'SKILL.md'), 'utf8');
  } catch {
    return { link: shown, state: 'other', to }; // points at something that is not (or no longer) a Wastebook skill
  }
  const field = (name: string): string | undefined => new RegExp(`^# ${name}: (.*)$`, 'm').exec(wb)?.[1];
  const mine = skillFiles(src);
  const current = to === skillDir(src) && wb === mine.wb && md === mine['SKILL.md'];
  const found: SkillStatus = { link: shown, state: current ? 'this' : 'other', to };
  for (const name of ['db', 'app', 'version'] as const) {
    const v = field(name);
    if (v !== undefined) found[name] = name === 'version' ? v : tilde(v);
  }
  return found;
}

/**
 * Write the skill's folder next to the database and point the link at it,
 * replacing whatever link was there. A real folder or file in its place is
 * someone else's: it is left alone, and nothing is installed.
 */
export function installSkill(src: SkillSource): SkillStatus {
  if (skillStatus(src).state === 'taken') return skillStatus(src);
  const dir = skillDir(src);
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(skillFiles(src))) {
    const tmp = join(dir, `.${name}.${process.pid}.tmp`);
    writeFileSync(tmp, body);
    if (name === 'wb') chmodSync(tmp, 0o755);
    renameSync(tmp, join(dir, name));
  }
  // A new link beside the old one, renamed over it: at no moment is there none.
  mkdirSync(src.skills, { recursive: true });
  const tmp = join(src.skills, `.${SKILL_NAME}.${process.pid}.tmp`);
  rmSync(tmp, { force: true });
  symlinkSync(dir, tmp);
  renameSync(tmp, linkPath(src));
  return skillStatus(src);
}
