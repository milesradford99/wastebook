// npm run perf: how smooth the window is, measured. Writes a year of made-up
// notes into a new temporary database (nothing of yours is opened), builds
// the page unminified (so profiles name our functions), opens the real
// window and plays typing, Enter, scrolling and the panel with real input
// events, recording a Chromium trace and a CPU profile for each. Prints one
// table per scenario; `--json <file>` also writes the numbers.
//   npm run perf                  every scenario
//   npm run perf -- type scroll   only these
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, text, uuidv7, handIn, lastLseq, systemZone } from '@wastebook/core';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** A year of notes, 15 blocks a day, nested two deep, a to-do a day, 60 items on the panel. */
export function writeYear(path: string, now: number = Date.now()): number {
  const s = new Store(path);
  s.setTimeZone(systemZone());
  const DAY = 86_400_000;
  const start = now - 365 * DAY;
  const ids: string[] = [];
  s.transaction(() => {
    for (let d = 0; d < 365; d++) {
      let top = '';
      for (let i = 0; i < 15; i++) {
        const at = start + d * DAY + (9 * 60 + i * 37) * 60_000;
        const todo = i === 7;
        const words = i % 5 === 4
          ? `第 ${d} 天第 ${i} 句：一段长一点的流水账，记下今天想到的事、见过的人和还没做完的活，写到第二行去，看看折行时的样子会不会有问题。`
          : `第 ${d} 天第 ${i} 句，写点流水账的内容`;
        const b = s.add(text(words), { ...(i % 3 && top ? { parent: top } : {}), ...(todo ? { kind: 'todo' as const, props: { done: d % 3 !== 0 } } : {}), now: at });
        if (i % 3 === 0) top = b.id;
        ids.push(b.id);
      }
    }
  });
  const items = Array.from({ length: 60 }, () => uuidv7());
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: items.map((id, i) => ({ id, title: `事项 ${i}`, progress: '等对方回话，下周再看', why: '…' })),
    blocks: items.flatMap((id, i) => [0, 1, 2, 3].map((k) => ({ item: id, block: ids[ids.length - 1 - (i * 40 + k * 7)]!, role: (k ? 'mention' : 'start') as 'start' | 'mention', why: '…' }))),
  });
  s.close();
  return ids.length;
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), 'wastebook-perf-'));
  const db = join(dir, 'perf.db');
  const blocks = writeYear(db);
  console.log(`${blocks} blocks in ${db}`);
  execFileSync(process.execPath, [here('../../node_modules/vite/bin/vite.js'), 'build', '--minify', 'false', '--config', here('./vite.config.ts')], { stdio: 'inherit' });
  const electron = createRequire(import.meta.url)('electron') as string;
  const { status } = spawnSync(electron, [here('./perf-main.ts'), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, WASTEBOOK_DB: db } });
  rmSync(dir, { recursive: true, force: true });
  process.exit(status ?? 0);
}
