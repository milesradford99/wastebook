// npm run demo: the window on a week of made-up notes (demo-notes.ts), in a
// new temporary database. Nothing of yours is opened or written.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDemo } from './demo-notes.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'wastebook-demo-'));
const db = join(dir, 'demo.db');
writeDemo(db);
execFileSync(process.execPath, [here('../../node_modules/vite/bin/vite.js'), 'build', '--config', here('./vite.config.ts')], { stdio: 'inherit' });
const electron = createRequire(import.meta.url)('electron') as string; // the path to the Electron binary
const { status } = spawnSync(electron, [here('.')], { stdio: 'inherit', env: { ...process.env, WASTEBOOK_DB: db } });
rmSync(dir, { recursive: true, force: true });
process.exit(status ?? 0);
