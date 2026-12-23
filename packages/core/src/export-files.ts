// Writing an export (export.ts) to a folder: the app's Export… and `wb export`.
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportMarkdown, type ExportWords } from './export.ts';
import type { Store } from './store.ts';

/**
 * Write the notes to `dir`, made if it is not there: the days' files, and
 * files/ with the pictures copied from `images`. Refused, nothing written,
 * when `dir` has anything in it: an export never writes over your files.
 * `missing`: pictures the notes show whose file is not there.
 */
export function writeExport(store: Store, dir: string, images: string, words: ExportWords): { days: number; images: number; missing: string[] } {
  if (existsSync(dir) && readdirSync(dir).some((f) => f !== '.DS_Store')) throw new FolderNotEmptyError(dir);
  const out = exportMarkdown(store, words);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of out.days) writeFileSync(join(dir, name), text, { flag: 'wx' });
  const there = out.images.filter((f) => existsSync(join(images, f)));
  if (there.length > 0) mkdirSync(join(dir, 'files'));
  for (const f of there) copyFileSync(join(images, f), join(dir, 'files', f));
  return { days: out.days.size, images: there.length, missing: out.images.filter((f) => !there.includes(f)) };
}

export class FolderNotEmptyError extends Error {
  readonly dir: string;
  constructor(dir: string) {
    super(`${dir} is not empty`);
    this.name = 'FolderNotEmptyError';
    this.dir = dir;
  }
}
