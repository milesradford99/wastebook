// What was deleted, as the settings show it (src/deleted.ts, ADR 0008).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, text } from '@wastebook/core';
import { backupsIn, DELETED_SHOWN, eraseDeleted, readDeleted, restoreDeleted } from '../src/deleted.ts';

test('listed last deleted first: what can come back and has something to show; every one counted', () => {
  const s = new Store(':memory:');
  const a = s.add(text('甲')), b = s.add(text('乙')), under = s.add(text('乙里'), { parent: b.id }), blank = s.add(text(''));
  const alone = s.add(text('先删的'), { parent: b.id });
  s.delete(alone.id, alone.rev, 1000);
  s.delete(a.id, a.rev, 2000);
  s.delete(blank.id, blank.rev, 3000);
  s.delete(b.id, b.rev, 4000);
  assert.deepEqual(readDeleted(s), { total: 4, rows: [
    { id: b.id, text: '乙', image: false, under: 2, at: 4000 },
    { id: a.id, text: '甲', image: false, under: 0, at: 2000 },
  ] }, 'the one inside a deleted block is not offered on its own; an empty line is only counted');
  assert.equal(restoreDeleted(s, alone.id), false, 'the block it sits in is deleted');
  assert.equal(restoreDeleted(s, b.id), true);
  assert.equal(restoreDeleted(s, b.id), false, 'already back');
  assert.equal(s.get(under.id)!.deletedAt, null);
  assert.equal(readDeleted(s).rows[0]!.id, a.id);
  for (let i = 0; i < DELETED_SHOWN + 5; i++) { const x = s.add(text(`第 ${i}`)); s.delete(x.id, x.rev); }
  assert.deepEqual([readDeleted(s).rows.length, readDeleted(s).total], [DELETED_SHOWN, DELETED_SHOWN + 8]);
});

test('erasing one, then everything; a picture nothing shows any more goes with them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-del-'));
  const files = join(dir, 'files');
  mkdirSync(files);
  const s = new Store(join(dir, 'n.db'));
  const name = `${'a'.repeat(64)}.png`;
  writeFileSync(join(files, name), 'x');
  const img = s.add(text('图注'), { kind: 'image', props: { file: name, w: 1, h: 1 } });
  const a = s.add(text('甲')), keep = s.add(text('留着'));
  s.delete(a.id, a.rev);
  s.delete(img.id, img.rev);
  eraseDeleted(s, a.id, files);
  assert.ok(existsSync(join(files, name)));
  assert.equal(readDeleted(s).total, 1);
  assert.equal(restoreDeleted(s, a.id), false);
  eraseDeleted(s, null, files);
  assert.ok(!existsSync(join(files, name)));
  assert.equal(readDeleted(s).total, 0);
  eraseDeleted(s, null, files);
  assert.equal(s.get(keep.id)!.content.runs[0]!.t, '留着');
  assert.equal(backupsIn(join(dir, 'none')), 0);
});
