// Where the app keeps what is yours, on each system. One place says it: the
// app (packages/desktop/src/main.ts), the packaged wb and the guard under
// test (store.ts) all ask here. Once a version has kept data in a place, that
// place never changes: every later version looks only there.
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

type Env = Record<string, string | undefined>;

/** The app's data folder: wastebook.db, files/, backups/, skill/ and settings.json are in it. */
export function dataFolder(platform: string = process.platform, env: Env = process.env, home: string = homedir()): string {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Wastebook');
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Wastebook');
  // The XDG rules: a path that is not absolute counts as not set.
  return join(env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(home, '.local', 'share'), 'Wastebook');
}

/** Chromium's own files (caches, GPU state), which a cleaner may delete: never in the data folder. */
export function cacheFolder(platform: string = process.platform, env: Env = process.env, home: string = homedir()): string {
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'Wastebook');
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Wastebook');
  return join(env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(home, '.cache'), 'Wastebook');
}
