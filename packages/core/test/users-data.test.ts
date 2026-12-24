// Under test, the user's own data (AGENTS.md) is refused before it is opened.
// The path names a folder that is not there, so even a broken guard would
// only fail to open it, never touch what is kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { dataFolder, Store } from '../src/index.ts';

test('a Store under test refuses the folder the app keeps its data in', () => {
  process.env.NODE_TEST_CONTEXT ??= 'child'; // also when this file is run without --test
  for (const dir of ['Wastebook', 'wastebook']) {
    const path = join(dirname(dataFolder()), dir, 'no-such-folder', 'wastebook.db');
    assert.throws(() => new Store(path), /refused under test/);
  }
});
