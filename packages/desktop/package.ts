// npm run package: Wastebook.app in packages/desktop/dist/ (step 18b), the
// version you keep your data in. macOS only.
//
// Built from what the repo already has, no packager: the page by Vite (as
// npm run desktop does); the main process bundled by Vite into one ES module
// (src/main.js; @wastebook/core inside it, electron and node:* left out), so
// the app runs no TypeScript and needs no node_modules; Electron's own app
// (node_modules/electron/dist) copied, renamed and given those files; then
// signed ad hoc, as macOS requires of a bundle whose files changed. wb
// (step 18d) is bundled the same way, to wb.mjs beside src/.
//
// Beside it, Wastebook-<version>-mac-<arch>.zip and its SHA-256: what a
// GitHub release holds. Not signed by Apple (no developer account), so macOS
// asks whoever downloads it to allow it once (README).
//
// The app's version is packages/desktop/package.json's "version".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

if (process.platform !== 'darwin') throw new Error('npm run package makes a macOS app; run it on a Mac');
const desktop = fileURLToPath(new URL('.', import.meta.url));
const { version } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')) as { version: string };
const NAME = 'Wastebook';
const ID = 'io.github.milesradford99.wastebook';
const out = join(desktop, 'dist');
const bundle = join(out, `${NAME}.app`);
const appDir = join(bundle, 'Contents', 'Resources', 'app');

// Electron's own app. Its package downloads it the first time it is asked
// where it is, not on npm install (Electron 42 on): ask, so that packaging
// right after a clone works. The path is …/Electron.app/Contents/MacOS/Electron.
const electronApp = resolve(createRequire(import.meta.url)('electron') as unknown as string, '..', '..', '..');
if (basename(electronApp) !== 'Electron.app' || !existsSync(electronApp)) throw new Error(`no Electron.app at ${electronApp}: delete node_modules/electron and run npm install again`);

// The page.
await build({ configFile: join(desktop, 'vite.config.ts'), logLevel: 'warn' });

// The app's bundle: Electron's, renamed.
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync('ditto', [electronApp, bundle]); // keeps the frameworks' symlinks
rmSync(join(bundle, 'Contents', 'Resources', 'default_app.asar'), { force: true });
renameSync(join(bundle, 'Contents', 'MacOS', 'Electron'), join(bundle, 'Contents', 'MacOS', NAME));
// The icon. icon.icns is made by hand from the two SVGs next to it: each
// size drawn to a PNG in icon.iconset/ (icon-small.svg for 16 and 32 pixels),
// then `iconutil -c icns icon.iconset`.
rmSync(join(bundle, 'Contents', 'Resources', 'electron.icns'), { force: true });
cpSync(join(desktop, 'icon', 'icon.icns'), join(bundle, 'Contents', 'Resources', 'icon.icns'));
const plist = join(bundle, 'Contents', 'Info.plist');
for (const [key, value] of [['CFBundleName', NAME], ['CFBundleDisplayName', NAME], ['CFBundleExecutable', NAME], ['CFBundleIdentifier', ID], ['CFBundleIconFile', 'icon.icns'],
  ['CFBundleShortVersionString', version], ['CFBundleVersion', version]] as const) {
  execFileSync('plutil', ['-replace', key, '-string', value, plist]);
}

// The main process, in one file; the preload as it is; the page.
await build({
  configFile: false,
  root: desktop,
  logLevel: 'warn',
  build: {
    ssr: join(desktop, 'src', 'main.ts'),
    outDir: join(appDir, 'src'),
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { external: ['electron', /^node:/], output: { format: 'es', entryFileNames: 'main.js' } },
  },
  ssr: { noExternal: true, target: 'node' },
});
// wb, the command line an agent uses (step 18d): one file beside src/, run
// by the app's own executable as Node (ELECTRON_RUN_AS_NODE; src/skill.ts
// writes the command). Run from here it finds the data where the app keeps it.
await build({
  configFile: false,
  root: desktop,
  logLevel: 'warn',
  define: { __WB_PACKAGED__: 'true' },
  build: {
    ssr: join(desktop, '..', 'cli', 'src', 'main.ts'),
    outDir: appDir,
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rollupOptions: { external: [/^node:/], output: { format: 'es', entryFileNames: 'wb.mjs' } },
  },
  ssr: { noExternal: true, target: 'node' },
});
cpSync(join(desktop, 'src', 'preload.cjs'), join(appDir, 'src', 'preload.cjs'));
cpSync(join(desktop, 'build'), join(appDir, 'build'), { recursive: true });
writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'wastebook', productName: NAME, version, type: 'module', main: 'src/main.js' }, null, 2) + '\n');
if (!existsSync(join(appDir, 'build', 'index.html'))) throw new Error('the page was not built');
if (!existsSync(join(appDir, 'wb.mjs'))) throw new Error('wb was not built');

execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle]);
execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
console.log(`${bundle} (version ${version})`);

// ditto, not zip: it keeps the frameworks' symlinks and the signature.
const zip = join(out, `${NAME}-${version}-mac-${process.arch}.zip`);
execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
const sum = createHash('sha256').update(readFileSync(zip)).digest('hex');
writeFileSync(`${zip}.sha256`, `${sum}  ${basename(zip)}\n`);
console.log(zip);
