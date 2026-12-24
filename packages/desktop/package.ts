// npm run package: the app for this computer, in packages/desktop/dist/ (step
// 18b), the version you keep your data in. `npm run package -- mac-arm64
// mac-x64` names what to make: a Mac makes both Macs' apps, Windows makes
// win-x64, Linux makes linux-x64 (step 52). Each is made on its own system,
// where it can also be opened (scripts/try-package.ts).
//
// Built from what the repo already has, no packager: the page by Vite (as
// npm run desktop does); the main process bundled by Vite into one ES module
// (src/main.js; @wastebook/core inside it, electron and node:* left out), so
// the app runs no TypeScript and needs no node_modules; Electron's own app
// (the release for that system, checked against the hashes in the electron
// package), renamed and given those files. wb (step 18d) is bundled the same
// way, to wb.mjs beside src/.
//
// What a GitHub release holds, each with its SHA-256 beside it: on macOS a
// .zip of Wastebook.app, signed ad hoc, as macOS requires of a bundle whose
// files changed; on Windows a .zip of a folder with Wastebook.exe; on Linux a
// .deb, and the same files as a .tar.gz. None is signed with a paid
// certificate, so macOS and Windows ask whoever downloads it to allow it once
// (README).
//
// The app's version is packages/desktop/package.json's "version".
import { downloadArtifact } from '@electron/get';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';
import { build } from 'vite';

const TARGETS = {
  'mac-arm64': { on: 'darwin', platform: 'darwin', arch: 'arm64' },
  'mac-x64': { on: 'darwin', platform: 'darwin', arch: 'x64' },
  'win-x64': { on: 'win32', platform: 'win32', arch: 'x64' },
  'linux-x64': { on: 'linux', platform: 'linux', arch: 'x64' },
} as const;
type Target = keyof typeof TARGETS;
const own = process.platform === 'darwin' ? `mac-${process.arch}` : process.platform === 'win32' ? 'win-x64' : 'linux-x64';
const targets = (process.argv.length > 2 ? process.argv.slice(2) : [own]).map((t): Target => {
  if (!Object.hasOwn(TARGETS, t)) throw new Error(`no such target: ${t} (${Object.keys(TARGETS).join(', ')})`);
  if (TARGETS[t as Target].on !== process.platform) throw new Error(`${t} is made on ${TARGETS[t as Target].on}, not on ${process.platform}`);
  return t as Target;
});

const desktop = fileURLToPath(new URL('.', import.meta.url));
const { version } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')) as { version: string };
const NAME = 'Wastebook';
const ID = 'io.github.milesradford99.wastebook';
const HOME = 'https://github.com/milesradford99/wastebook';
const out = join(desktop, 'dist');
const files = mkdtempSync(join(tmpdir(), 'wb-package-')); // the app's own files, the same on every system
chmodSync(files, 0o755); // a temporary folder is its owner's alone, and Linux's cp keeps that: installed as root's, nobody else could read the app

// The page.
await build({ configFile: join(desktop, 'vite.config.ts'), logLevel: 'warn' });

// The main process, in one file; the preload as it is; the page.
await build({
  configFile: false,
  root: desktop,
  logLevel: 'warn',
  build: {
    ssr: join(desktop, 'src', 'main.ts'),
    outDir: join(files, 'src'),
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
    outDir: files,
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rollupOptions: { external: [/^node:/], output: { format: 'es', entryFileNames: 'wb.mjs' } },
  },
  ssr: { noExternal: true, target: 'node' },
});
cpSync(join(desktop, 'src', 'preload.cjs'), join(files, 'src', 'preload.cjs'));
cpSync(join(desktop, 'build'), join(files, 'build'), { recursive: true });
writeFileSync(join(files, 'package.json'), JSON.stringify({ name: 'wastebook', productName: NAME, version, type: 'module', main: 'src/main.js' }, null, 2) + '\n');
cpSync(join(desktop, 'icon', 'icon.png'), join(files, 'icon', 'icon.png')); // the window's icon off macOS
if (!existsSync(join(files, 'build', 'index.html'))) throw new Error('the page was not built');
if (!existsSync(join(files, 'wb.mjs'))) throw new Error('wb was not built');

// Electron's release for a system, unpacked into `to`. The hash it must have is in the electron package npm installed.
const electron = createRequire(import.meta.url)('electron/package.json') as { version: string };
const checksums = createRequire(import.meta.url)('electron/checksums.json') as Record<string, string>;
// Windows' own tar reads and writes .zip; another tar (Git's) may come first in PATH.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
async function unpack(target: Target, to: string): Promise<void> {
  const { platform, arch } = TARGETS[target];
  const zip = await downloadArtifact({ version: electron.version, artifactName: 'electron', platform, arch, checksums });
  mkdirSync(to, { recursive: true });
  if (platform === 'darwin') execFileSync('ditto', ['-x', '-k', zip, to]); // keeps the frameworks' symlinks
  else if (platform === 'win32') execFileSync(tar, ['-xf', zip, '-C', to]);
  else execFileSync('unzip', ['-q', zip, '-d', to]);
}
function sum(file: string): void {
  writeFileSync(`${file}.sha256`, `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${basename(file)}\n`);
  console.log(file);
}

async function mac(target: Target): Promise<void> {
  // This Mac's own app is dist/Wastebook.app; another's sits in a folder named for it.
  const dir = target === own ? out : join(out, target);
  const bundle = join(dir, `${NAME}.app`);
  const temp = join(out, `.${target}`);
  await unpack(target, temp);
  mkdirSync(dir, { recursive: true });
  renameSync(join(temp, 'Electron.app'), bundle);
  rmSync(temp, { recursive: true });
  const resources = join(bundle, 'Contents', 'Resources');
  rmSync(join(resources, 'default_app.asar'), { force: true });
  renameSync(join(bundle, 'Contents', 'MacOS', 'Electron'), join(bundle, 'Contents', 'MacOS', NAME));
  // The icon. icon.icns is made by hand from the two SVGs next to it: each
  // size drawn to a PNG in icon.iconset/ (icon-small.svg for 16 and 32 pixels),
  // then `iconutil -c icns icon.iconset`. icon.ico (Windows) and icon.png
  // (Linux) hold the same drawings.
  rmSync(join(resources, 'electron.icns'), { force: true });
  cpSync(join(desktop, 'icon', 'icon.icns'), join(resources, 'icon.icns'));
  const plist = join(bundle, 'Contents', 'Info.plist');
  for (const [key, value] of [['CFBundleName', NAME], ['CFBundleDisplayName', NAME], ['CFBundleExecutable', NAME], ['CFBundleIdentifier', ID], ['CFBundleIconFile', 'icon.icns'],
    ['CFBundleShortVersionString', version], ['CFBundleVersion', version]] as const) {
    execFileSync('plutil', ['-replace', key, '-string', value, plist]);
  }
  cpSync(files, join(resources, 'app'), { recursive: true });
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
  // ditto, not zip: it keeps the frameworks' symlinks and the signature.
  const zip = join(out, `${NAME}-${version}-${target}.zip`);
  execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
  sum(zip);
}

async function windows(target: Target): Promise<void> {
  const dir = join(out, NAME);
  await unpack(target, dir);
  rmSync(join(dir, 'resources', 'default_app.asar'), { force: true });
  cpSync(files, join(dir, 'resources', 'app'), { recursive: true });
  // The name, version and icon Windows shows are inside the .exe.
  const exe = ResEdit.NtExecutable.from(readFileSync(join(dir, 'electron.exe')), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const icons = ResEdit.Data.IconFile.from(readFileSync(join(desktop, 'icon', 'icon.ico'))).icons.map((i) => i.data);
  for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons);
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (!info) throw new Error('electron.exe has no version to replace');
  const numbers = version.split('.').map(Number) as [number, number, number];
  info.setFileVersion(...numbers, 0);
  info.setProductVersion(...numbers, 0);
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, { ProductName: NAME, FileDescription: NAME, InternalName: NAME, OriginalFilename: `${NAME}.exe`, CompanyName: NAME, LegalCopyright: 'AGPL-3.0-only', FileVersion: version, ProductVersion: version });
  }
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(join(dir, `${NAME}.exe`), new Uint8Array(exe.generate()));
  rmSync(join(dir, 'electron.exe'));
  const zip = join(out, `${NAME}-${version}-${target}.zip`);
  execFileSync(tar, ['-a', '-cf', zip, '-C', out, NAME]);
  sum(zip);
}

async function linux(target: Target): Promise<void> {
  const dir = join(out, NAME);
  await unpack(target, dir);
  rmSync(join(dir, 'resources', 'default_app.asar'), { force: true });
  cpSync(files, join(dir, 'resources', 'app'), { recursive: true });
  renameSync(join(dir, 'electron'), join(dir, 'wastebook'));
  const tgz = join(out, `${NAME}-${version}-${target}.tar.gz`);
  execFileSync(tar, ['-czf', tgz, '-C', out, '--owner=0', '--group=0', NAME]);
  sum(tgz);

  // The .deb. chrome-sandbox is root's and setuid in it: Chromium's sandbox
  // needs that where the system lets no ordinary program make namespaces
  // (Ubuntu from 23.10 on). A folder unpacked by hand cannot have it.
  const root = join(out, '.deb');
  const put = (path: string, body: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body); };
  mkdirSync(join(root, 'opt'), { recursive: true });
  cpSync(dir, join(root, 'opt', NAME), { recursive: true, verbatimSymlinks: true });
  chmodSync(join(root, 'opt', NAME, 'chrome-sandbox'), 0o4755);
  mkdirSync(join(root, 'usr', 'bin'), { recursive: true });
  symlinkSync(`/opt/${NAME}/wastebook`, join(root, 'usr', 'bin', 'wastebook'));
  mkdirSync(join(root, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps'), { recursive: true });
  cpSync(join(desktop, 'icon', 'icon.png'), join(root, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'wastebook.png'));
  put('usr/share/applications/wastebook.desktop', ['[Desktop Entry]', 'Type=Application', `Name=${NAME}`, 'Name[zh_CN]=流水账', 'Comment=One endless page to write everything on', 'Comment[zh_CN]=什么都往一页里写',
    `Exec=/opt/${NAME}/wastebook`, 'Icon=wastebook', 'Terminal=false', 'Categories=Office;', `StartupWMClass=${NAME}`, ''].join('\n'));
  put('DEBIAN/control', ['Package: wastebook', `Version: ${version}`, 'Architecture: amd64', 'Maintainer: milesradford99 <milesradford99@users.noreply.github.com>', `Homepage: ${HOME}`, 'Section: editors', 'Priority: optional',
    'Depends: libasound2, libatk-bridge2.0-0, libatspi2.0-0, libgbm1, libgtk-3-0, libnotify4, libnss3, libsecret-1-0, libuuid1, libxss1, libxtst6, xdg-utils',
    'Description: One endless page to write everything on', ' The notes stay on this computer; an agent you already use sorts out what is still open.', ''].join('\n'));
  const deb = join(out, `${NAME}-${version}-${target}.deb`);
  execFileSync('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', root, deb], { stdio: 'ignore' });
  rmSync(root, { recursive: true });
  sum(deb);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const t of targets) await { darwin: mac, win32: windows, linux }[TARGETS[t].platform](t);
rmSync(files, { recursive: true });
console.log(`${NAME} ${version}: ${targets.join(', ')}`);
