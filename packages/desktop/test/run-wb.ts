// Runs the wb an installed skill holds, as an agent would: the script itself,
// or on Windows its wb.cmd (cmd.exe is what runs a .cmd there).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export type Ran = { status: number | null; stdout: string; stderr: string };

export function runWb(skill: string, args: string[]): Ran {
  const env = { ...process.env };
  delete env.WASTEBOOK_DB; // the skill's wb says which database, not whoever calls it
  if (process.platform !== 'win32') return spawnSync(join(skill, 'wb'), args, { encoding: 'utf8', env });
  return spawnSync('cmd.exe', ['/d', '/s', '/c', `""${join(skill, 'wb.cmd')}" ${args.map((a) => `"${a}"`).join(' ')}"`], { encoding: 'utf8', env, windowsVerbatimArguments: true });
}

/** Git Bash, which an agent on Windows may use: there the skill's `wb` is run as elsewhere. Null when it is not installed (or not on Windows). */
export const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';
