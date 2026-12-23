// Run by git before each commit (.githooks/pre-commit): stops one that adds a
// key, a token, a password or a file that holds them. The repo is public. It
// says where, never what. If it cannot run, the commit does not happen.
import { execFileSync } from 'node:child_process';

const KEYS: [string, RegExp][] = [
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['Anthropic or OpenAI key', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['AWS key', /\b(AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Google key', /\bAIza[A-Za-z0-9_-]{35}/],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['password or secret', /\b(password|passwd|secret|api_?key|access_?token|auth_?token)["']?\s*[:=]\s*["'](?!["'])[!-~]{8,}["']/i],
];
const KEY_FILE = /(^|\/)(\.env(\.[^/]*)?|[^/]+\.(pem|key|p12)|secrets\/.*)$/;

/** Where a diff (`git diff --cached -U0`) adds a secret: file, line and what kind. Never the secret. */
export function secretsIn(diff: string): string[] {
  const found: string[] = [];
  let file = '', line = 0, header = true;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { header = true; continue; }
    if (header && l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, '').replace(/\t$/, ''); continue; }
    const at = /^@@ -\S+ \+(\d+)/.exec(l);
    if (at) { header = false; line = Number(at[1]); continue; }
    if (header || !l.startsWith('+')) continue;
    for (const [kind, re] of KEYS) if (re.test(l.slice(1))) found.push(`${file}:${line}: ${kind}`);
    line++;
  }
  return found;
}

export const keyFiles = (files: string[]): string[] => files.filter((f) => KEY_FILE.test(f)).map((f) => `${f}: a file that holds keys`);

if (import.meta.main) {
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--cached', '--no-ext-diff', '--no-color', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const found = [
    ...keyFiles(git('--name-only', '--diff-filter=d', '-z').split('\0').filter(Boolean)),
    ...secretsIn(git('-U0', '--src-prefix=a/', '--dst-prefix=b/')),
  ];
  if (found.length) {
    console.error(`Not committed. These look like secrets:\n${found.map((f) => `  ${f}`).join('\n')}`);
    process.exitCode = 1;
  }
}
