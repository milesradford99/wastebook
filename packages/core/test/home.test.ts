// Where the data is, on each system. These paths are pinned: a version that
// looked anywhere else would open an empty page in place of what is kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { cacheFolder, dataFolder } from '../src/index.ts';

const home = resolve('/home/me');

test('the data folder on each system, pinned', () => {
  assert.equal(dataFolder('darwin', { APPDATA: 'no', XDG_DATA_HOME: '/no' }, home), join(home, 'Library', 'Application Support', 'Wastebook'));
  assert.equal(dataFolder('win32', { APPDATA: resolve('/roaming') }, home), join(resolve('/roaming'), 'Wastebook'));
  assert.equal(dataFolder('win32', {}, home), join(home, 'AppData', 'Roaming', 'Wastebook'));
  assert.equal(dataFolder('linux', {}, home), join(home, '.local', 'share', 'Wastebook'));
  assert.equal(dataFolder('linux', { XDG_DATA_HOME: resolve('/data') }, home), join(resolve('/data'), 'Wastebook'));
  assert.equal(dataFolder('linux', { XDG_DATA_HOME: 'data' }, home), join(home, '.local', 'share', 'Wastebook'), 'not absolute: not set');
});

test('what Chromium keeps is never in the data folder', () => {
  for (const os of ['darwin', 'win32', 'linux']) {
    assert.notEqual(cacheFolder(os, {}, home), dataFolder(os, {}, home));
    assert.ok(!cacheFolder(os, {}, home).startsWith(dataFolder(os, {}, home)));
  }
  assert.equal(cacheFolder('darwin', {}, home), join(home, 'Library', 'Caches', 'Wastebook'));
});
