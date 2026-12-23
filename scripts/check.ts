// npm run check: looks at what changed and runs what that needs, no more.
// What changed: what is not committed yet or, with nothing uncommitted, what
// this branch adds to main. The window tests are only named here: CI runs them.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The scripts a developer runs by hand, and the test that runs each, if it has one. No other test reaches them. */
const TOOLS: Record<string, string | null> = {
  'packages/desktop/demo.ts': 'packages/desktop/test/demo.test.ts',
  'packages/desktop/demo-notes.ts': 'packages/desktop/test/demo.test.ts',
  'packages/desktop/perf.ts': null,
  'packages/desktop/perf-main.ts': null,
};
const isDoc = (f: string): boolean => f.endsWith('.md') || f.startsWith('docs/') || f === 'LICENSE';
const isCi = (f: string): boolean => f.startsWith('.github/');
const isWindow = (f: string): boolean =>
  f.startsWith('packages/desktop/src/') || /^packages\/desktop\/(vite\.config\.ts|test\/(window\.test|smoke-main)\.ts)$/.test(f);

export type Plan = { typecheck: boolean; tests: 'all' | string[]; window: boolean; ci: boolean };

/** What a set of changed files needs. A file it does not know counts as code: the whole of the ordinary tests. */
export function planFor(files: string[]): Plan {
  const code = files.filter((f) => !isDoc(f) && !isCi(f));
  const all = code.some((f) => !(f in TOOLS));
  return {
    typecheck: code.length > 0,
    tests: all ? 'all' : [...new Set(code.map((f) => TOOLS[f]).filter((t) => t != null))],
    window: files.some(isWindow),
    ci: files.some(isCi),
  };
}

/** The files a Markdown page points at (links and pictures), as written. Not web addresses, not places in the page. */
export function linksIn(md: string): string[] {
  const words = md.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
  return [...words.matchAll(/\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)|\b(?:src|srcset|href)="([^"]+)"/g)]
    .map((m) => (m[1] ?? m[2])!)
    .filter((t) => !/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(t))
    .map((t) => decodeURIComponent(t.replace(/[#?].*$/, '')));
}

const git = (...args: string[]): string[] =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);

function changed(): { files: string[]; since: string } {
  const now = [...git('diff', '--name-only', '--no-renames', '-z', 'HEAD'), ...git('ls-files', '-o', '--exclude-standard', '-z')];
  if (now.length > 0) return { files: now, since: 'not committed yet' };
  return { files: git('diff', '--name-only', '--no-renames', '-z', 'origin/main...HEAD'), since: 'on this branch, not on main' };
}

function brokenLinks(): string[] {
  const pages = git('ls-files', '-co', '--exclude-standard', '-z', '*.md').filter((f) => existsSync(f));
  return pages.flatMap((page) => linksIn(readFileSync(page, 'utf8'))
    .filter((t) => !existsSync(resolve(dirname(page), t)))
    .map((t) => `${page}: ${t}`));
}

/** Runs one command; its output is printed only if it fails. */
function run(name: string, args: string[]): Promise<boolean> {
  const from = Date.now();
  return new Promise((done) => {
    const p = spawn(args[0]!, args.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    p.on('error', (e) => { out += String(e); });
    p.on('close', (status) => {
      const tests = /^ℹ pass (\d+)$/m.exec(out)?.[1];
      console.log(`${status === 0 ? 'ok    ' : 'FAILED'}  ${name}${tests ? `: ${tests} passed` : ''} (${Math.round((Date.now() - from) / 1000)} s)`);
      if (status !== 0) console.log(out);
      done(status === 0);
    });
  });
}

async function main(): Promise<void> {
  process.chdir(join(import.meta.dirname, '..'));
  const { files, since } = changed();
  if (files.length === 0) { console.log('Nothing changed.'); return; }
  const plan = planFor(files);
  console.log(`${files.length} files changed, ${since}.`);

  const broken = brokenLinks();
  console.log(broken.length ? `FAILED  links to files that are not there:\n${broken.map((b) => `  ${b}`).join('\n')}` : 'ok      links');
  const jobs: Promise<boolean>[] = [];
  if (plan.typecheck) jobs.push(run('typecheck', ['npm', 'run', '-s', 'typecheck']));
  if (plan.tests === 'all') jobs.push(run('tests', ['npm', 'test']));
  else if (plan.tests.length) jobs.push(run('tests', ['node', '--test', '--test-reporter=spec', ...plan.tests]));
  const passed = (await Promise.all(jobs)).every(Boolean) && broken.length === 0;

  if (!plan.typecheck) console.log('No code changed: no tests to run.');
  if (plan.window) console.log('The page or the main process changed: open a pull request, and merge when its CI (job window) passes.\nTo see one window test before that: node --test --test-name-pattern="<its name>" packages/desktop/test/window.test.ts');
  if (plan.ci) console.log('.github/ changed: only CI itself can check that.');
  process.exitCode = passed ? 0 : 1;
}

if (import.meta.main) await main();
