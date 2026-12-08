// Links and references to other blocks (step 17). Both live in the content's
// runs; a derived table lists who refers to whom, kept by triggers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, REF_COUNTS_SQL, ContentError, normalize, plainText, hasMarks, refsOf, linkOk, text, uuidv7, SCHEMA_VERSION, type Content } from '../src/index.ts';
import { WITHOUT_STEP_19 } from './older.ts';

const c = (...runs: Content['runs']): Content => ({ v: 1, runs });

test('a link is an http, https or mailto address, and nothing else', () => {
  for (const ok of ['https://example.com', 'http://localhost:3000/a?b=c#d', 'https://例子.中国/路径', 'mailto:someone@example.com']) {
    assert.ok(linkOk(ok), ok);
  }
  for (const bad of ['', 'example.com', 'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'vscode://x',
    'https://', 'mailto:', 'https://a b.com', 'https://a.com/\n', ' https://a.com', 'https://a.com/\u0000', 'x'.repeat(10) + 'https://a.com',
    'https://a.com/' + 'x'.repeat(3000), 1, null]) {
    assert.ok(!linkOk(bad), JSON.stringify(bad));
  }
});

test('links: runs with the same marks and the same address join; a different address is its own run', () => {
  assert.deepEqual(normalize(c({ t: '看 ' }, { t: '这', h: 'https://a.com' }, { t: '篇', h: 'https://a.com' }, { t: '和', h: 'https://b.com' })),
    c({ t: '看 ' }, { t: '这篇', h: 'https://a.com' }, { t: '和', h: 'https://b.com' }));
  assert.deepEqual(normalize(c({ t: '粗', m: ['b'], h: 'https://a.com' }, { t: '细', h: 'https://a.com' })),
    c({ t: '粗', m: ['b'], h: 'https://a.com' }, { t: '细', h: 'https://a.com' }));
  assert.throws(() => normalize(c({ t: 'x', h: 'javascript:alert(1)' })), ContentError);
  assert.throws(() => normalize(c({ t: 'x', h: 1 } as never)), ContentError);
});

test('a reference is a run of its own: never joined, kept even with no words, no marks or link on it', () => {
  const id = uuidv7();
  assert.deepEqual(normalize(c({ t: '见 ' }, { t: '旧事', r: id }, { t: '旧事', r: id }, { t: '', r: id }, { t: '。' })),
    c({ t: '见 ' }, { t: '旧事', r: id }, { t: '旧事', r: id }, { t: '', r: id }, { t: '。' }));
  for (const bad of [{ t: 'x', r: 'not-an-id' }, { t: 'x', r: id.toUpperCase() }, { t: 'x', r: id, m: ['b'] }, { t: 'x', r: id, h: 'https://a.com' }, { t: 'x', r: 7 }]) {
    assert.throws(() => normalize(c(bad as never)), ContentError, JSON.stringify(bad));
  }
  assert.deepEqual(refsOf(c({ t: 'a', r: id }, { t: 'b' }, { t: 'a', r: id })), [id]);
  assert.ok(hasMarks(c({ t: 'a', r: id })) && hasMarks(c({ t: 'a', h: 'https://a.com' })) && !hasMarks(text('a')));
});

test('the words of a link and of a reference are in plain_text and search; the address and the id are not', () => {
  const s = new Store(':memory:');
  const old = s.add(text('周五前给王总回复报价'));
  const b = s.add(c({ t: '看 ' }, { t: '这篇文档', h: 'https://example.com/spec' }, { t: '，还有 ' }, { t: '周五前给王总回复报价', r: old.id }));
  assert.equal(plainText(s.get(b.id)!.content), '看 这篇文档，还有 周五前给王总回复报价');
  assert.deepEqual(s.search('这篇文档', 10).map((x) => x.id), [b.id]);
  assert.deepEqual(s.search('example', 10), []);
  assert.deepEqual(s.search(old.id.slice(0, 8), 10), []);
});

test('who refers to a block: kept by triggers on every write, live and in sight only, newest first', () => {
  const s = new Store(':memory:');
  const t1 = s.add(text('目标一'));
  const t2 = s.add(text('目标二'));
  const a = s.add(c({ t: '提到 ' }, { t: '目标一', r: t1.id }, { t: ' 两次 ' }, { t: '目标一', r: t1.id }));
  const box = s.add(text('一个块'));
  const b = s.add(c({ t: '目标一', r: t1.id }, { t: '目标二', r: t2.id }), { parent: box.id });
  assert.deepEqual(s.referrers(t1.id, 10).map((x) => x.id), [b.id, a.id]);
  assert.deepEqual([...s.refCounts([t1.id, t2.id, box.id])], [[t1.id, 2], [t2.id, 1]]);

  // An edit that takes the reference out: gone from the list.
  s.edit(a.id, 1, text('提到 目标一'));
  assert.deepEqual(s.referrers(t1.id, 10).map((x) => x.id), [b.id]);
  // Deleted, or inside a deleted block: out of sight, not counted. Restored: back.
  s.delete(box.id, 1);
  assert.deepEqual(s.referrers(t1.id, 10), []);
  assert.deepEqual([...s.refCounts([t1.id, t2.id])], []);
  s.restore(box.id, 2);
  assert.deepEqual([...s.refCounts([t1.id, t2.id])], [[t1.id, 1], [t2.id, 1]]);
  // The table holds only what content says: rebuilt, it is the same.
  const before = s.db.prepare('SELECT dst_id, src_rid FROM block_refs ORDER BY dst_id, src_rid').all();
  const rebuilt = s.db.prepare(`SELECT DISTINCT json_extract(j.value, '$.r') AS dst_id, b.rid AS src_rid FROM blocks b, json_each(b.content, '$.runs') j
    WHERE json_extract(j.value, '$.r') IS NOT NULL ORDER BY dst_id, src_rid`).all();
  assert.deepEqual(before, rebuilt);
});

test('a reference to a block this database does not have is kept (it may come with sync); folding and moving do not touch the list', () => {
  const s = new Store(':memory:');
  const elsewhere = uuidv7();
  const a = s.add(c({ t: '别处的块', r: elsewhere }));
  assert.deepEqual(s.referrers(elsewhere, 10).map((x) => x.id), [a.id]);
  const p = s.add(text('父'));
  s.move(a.id, 1, { parent: p.id });
  s.fold(p.id, true);
  assert.deepEqual(s.referrers(elsewhere, 10).map((x) => x.id), [a.id]);
});

test('a database from before step 17 gets the table, filled from what its content already says', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'wb-')), 'old.db');
  const s0 = new Store(path);
  const t1 = s0.add(text('目标'));
  const a = s0.add(c({ t: '目标', r: t1.id }));
  // As step 16d left it: no table, no triggers, version 9.
  s0.db.exec(WITHOUT_STEP_19);
  s0.db.exec('DROP TRIGGER block_refs_insert; DROP TRIGGER block_refs_update; DROP TABLE block_refs; PRAGMA user_version = 9;');
  // ... and without step 18c's columns, which come after.
  s0.db.exec('DROP TRIGGER spaces_update_needs_op; ALTER TABLE spaces DROP COLUMN time_zone; ALTER TABLE spaces DROP COLUMN last_op_lseq;');
  s0.close();
  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.deepEqual(s.referrers(t1.id, 10).map((x) => x.id), [a.id]);
  s.close();
});

test('ancestors: the blocks one sits in, outermost first', () => {
  const s = new Store(':memory:');
  const a = s.add(text('a'));
  const b = s.add(text('b'), { parent: a.id });
  const c1 = s.add(text('c'), { parent: b.id });
  assert.deepEqual(s.ancestors(c1.id).map((x) => x.id), [a.id, b.id]);
  assert.deepEqual(s.ancestors(a.id), []);
  assert.throws(() => s.ancestors(uuidv7()));
});

test('counting who refers to the blocks on the page starts from the references, not from every block', () => {
  const s = new Store(':memory:');
  const plan = (s.db.prepare(`EXPLAIN QUERY PLAN ${REF_COUNTS_SQL}`).all('[]', s.spaceId) as { detail: string }[]).map((r) => r.detail);
  assert.match(plan[0]!, /^SEARCH r USING PRIMARY KEY \(dst_id=\?\)/, plan.join(' | '));
  assert.ok(plan.some((d) => /^SEARCH b USING INTEGER PRIMARY KEY/.test(d)), plan.join(' | '));
});
