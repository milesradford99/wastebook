import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@wastebook/core';
import { writeDemo } from '../demo-notes.ts';

test('the demo notes (npm run demo, the README\'s pictures) can be written at any hour, in both languages', () => {
  for (const lang of ['zh', 'en'] as const) for (const hour of [0, 9, 23]) {
    const db = join(mkdtempSync(join(tmpdir(), 'wb-demo-')), 'demo.db');
    writeDemo(db, new Date(2026, 11, 23, hour, 30).getTime(), lang);
    const s = new Store(db);
    assert.ok(s.tail(200).length > 20, `${lang} at ${hour}`);
    s.close();
    assert.throws(() => writeDemo(db), /already there/, 'never into a database that is there');
  }
});
