import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, SCHEMA_VERSION, CycleError, text, plainText, uuidv7, appendKey, type Block } from '../src/index.ts';

const tmpDb = () => join(mkdtempSync(join(tmpdir(), 'wb-')), 'test.db');
const found = (s: Store, q: string) => s.search(q, 50).map((b: Block) => plainText(b.content));

function journal(): Store {
  const s = new Store(':memory:');
  let now = 1_800_000_000_000;
  for (const line of [
    '登录页重构交给 Codex 了',
    '想法：开场白先接上次停在哪',
    'Supabase 还是 Cloudflare，第 29 步前定',
    '修了登录按钮的样式',
    '100% 确定要先写测试',
    'file_name 和 filename 别混用',
    'a\\b 是反斜杠',
  ]) s.add(text(line), { now: now++ });
  return s;
}

test('a word inside a Chinese sentence is found (3 or more characters: the trigram index)', () => {
  const s = journal();
  assert.deepEqual(found(s, '登录页重构'), ['登录页重构交给 Codex 了']);
  assert.deepEqual(found(s, '接上次'), ['想法：开场白先接上次停在哪']);
});

test('one- and two-character words are found too (too short for trigrams, so a scan)', () => {
  const s = journal();
  assert.deepEqual(found(s, '登录'), ['修了登录按钮的样式', '登录页重构交给 Codex 了']);
  assert.deepEqual(found(s, '页'), ['登录页重构交给 Codex 了']);
});

test('English ignores case', () => {
  const s = journal();
  assert.deepEqual(found(s, 'supabase'), ['Supabase 还是 Cloudflare，第 29 步前定']);
  assert.deepEqual(found(s, 'CODEX'), ['登录页重构交给 Codex 了']);
  assert.deepEqual(found(s, 'co'), ['登录页重构交给 Codex 了'], 'short English words scan, also ignoring case');
});

test('words separated by spaces must all appear, in any order', () => {
  const s = journal();
  assert.deepEqual(found(s, 'Codex 重构'), ['登录页重构交给 Codex 了']);
  assert.deepEqual(found(s, 'Cloudflare 29'), ['Supabase 还是 Cloudflare，第 29 步前定'], 'a long word and a short one');
  assert.deepEqual(found(s, '登录 样式'), ['修了登录按钮的样式'], 'two short words');
  assert.deepEqual(found(s, 'Codex Cloudflare'), []);
});

test('characters that mean something to SQL are just characters', () => {
  const s = journal();
  assert.deepEqual(found(s, '100%'), ['100% 确定要先写测试']);
  assert.deepEqual(found(s, '%'), ['100% 确定要先写测试']);
  assert.deepEqual(found(s, 'e_n'), ['file_name 和 filename 别混用'], '_ is not a wildcard');
  assert.deepEqual(found(s, '\\'), ['a\\b 是反斜杠']);
  assert.deepEqual(found(s, '"开场白'), []);
  assert.deepEqual(found(s, 'Codex OR'), [], 'OR is a word, not an operator');
  assert.deepEqual(found(s, '   '), []);
});

test('newest first, and at most limit', () => {
  const s = new Store(':memory:');
  for (let i = 0; i < 5; i++) s.add(text(`第 ${i} 次提到 Codex`), { now: 1_800_000_000_000 + i });
  assert.deepEqual(s.search('Codex', 2).map((b) => plainText(b.content)), ['第 4 次提到 Codex', '第 3 次提到 Codex']);
  assert.deepEqual(s.search('次', 2).map((b) => plainText(b.content)), ['第 4 次提到 Codex', '第 3 次提到 Codex']);
});

test('search follows edits', () => {
  const s = new Store(':memory:');
  const b = s.add(text('原来写的那句'));
  s.edit(b.id, 1, text('改过之后的那句'));
  assert.deepEqual(found(s, '原来写的'), []);
  assert.deepEqual(found(s, '改过之后'), ['改过之后的那句']);
  assert.deepEqual(found(s, '原来'), []);
});

test('deleted blocks, and blocks inside a deleted one, are not found until restored', () => {
  const s = new Store(':memory:');
  const a = s.add(text('父块：重构计划'));
  s.add(text('子块：重构第一步'), { parent: a.id });
  const c = s.add(text('单独一句：重构以后再说'));
  s.delete(a.id, 1);
  s.delete(c.id, 1);
  assert.deepEqual(found(s, '重构'), []);
  assert.deepEqual(found(s, '重构第一步'), []);
  s.restore(a.id, 2);
  assert.deepEqual(found(s, '重构'), ['子块：重构第一步', '父块：重构计划']);
});

test('the search index stays right after VACUUM, and a row id can never change', () => {
  const path = tmpDb();
  const s = new Store(path);
  const keep: string[] = [];
  for (let i = 0; i < 200; i++) {
    const b = s.add(text(`第 ${i} 句 ${i % 2 ? '奇数行' : '偶数行'}`), { now: 1_800_000_000_000 + i });
    if (i % 2) keep.push(b.id);
    else s.delete(b.id, 1);
  }
  s.db.exec('VACUUM');
  assert.equal(found(s, '奇数行').length, 50, 'limit 50; all live ones match');
  assert.equal(s.search('奇数行', 1000).length, 100);
  assert.deepEqual(found(s, '偶数行'), []);
  // Log an op and bump rev, so the only rule this raw UPDATE breaks is the one under test.
  s.db.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, ?, 1, 'block', ?, 'update', '{}')`)
    .run(uuidv7(), s.spaceId, keep[0]!);
  const lseq = (s.db.prepare('SELECT max(lseq) AS n FROM ops').get() as { n: number }).n;
  assert.throws(
    () => s.db.prepare('UPDATE blocks SET rid = rid + 100000, rev = rev + 1, last_op_lseq = ? WHERE id = ?').run(lseq, keep[0]!),
    /never change/,
  );
  s.close();
});

test('the index is kept by the database: a block written by Store is searchable at once, with no extra step', () => {
  const s = new Store(':memory:');
  s.add(text('刚写下的这一句'));
  const n = (s.db.prepare(`SELECT count(*) AS n FROM blocks_fts WHERE blocks_fts MATCH '"刚写下"'`).get() as { n: number }).n;
  assert.equal(n, 1);
});

test('a database made by step 8 is upgraded: old blocks are searchable and every old rule still holds', () => {
  const path = tmpDb();
  // The tables step 8 left behind (migrations 1-6), frozen here on purpose.
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE spaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE ops (lseq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      space_id TEXT NOT NULL REFERENCES spaces(id), at INTEGER NOT NULL, entity TEXT NOT NULL,
      entity_id TEXT NOT NULL, kind TEXT NOT NULL, patch TEXT NOT NULL, base_rev INTEGER);
    CREATE TABLE blocks (id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id),
      content TEXT NOT NULL, order_key TEXT NOT NULL, created_at INTEGER NOT NULL,
      last_op_lseq INTEGER NOT NULL REFERENCES ops(lseq), rev INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER,
      parent_id TEXT REFERENCES blocks(id));
    PRAGMA user_version = 6;`);
  old.prepare('INSERT INTO spaces VALUES (?, ?)').run('space-1', 1);
  const ids: string[] = [];
  let key: string | null = null;
  for (const [i, line] of ['老的一句：登录页重构', '老的子块：先写测试'].entries()) {
    const at = 1_800_000_000_000 + i;
    const id = uuidv7(at);
    key = appendKey(key, at);
    old.prepare(`INSERT INTO ops (id, space_id, at, entity, entity_id, kind, patch) VALUES (?, 'space-1', ?, 'block', ?, 'create', '{}')`)
      .run(uuidv7(at), at, id);
    old.prepare('INSERT INTO blocks VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?)')
      .run(id, 'space-1', JSON.stringify(text(line)), key, at, i + 1, i === 0 ? null : ids[0]!);
    ids.push(id);
  }
  old.close();

  const s = new Store(path);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.deepEqual(found(s, '登录页重构'), ['老的一句：登录页重构']);
  assert.deepEqual(found(s, '测试'), ['老的子块：先写测试']);
  assert.equal(s.get(ids[1]!)!.parentId, ids[0]);
  // The table was rebuilt; its rules must have come along.
  assert.throws(() => s.db.prepare(`UPDATE blocks SET content = '{"v":1,"runs":[]}', rev = rev + 1 WHERE id = ?`).run(ids[0]!), /must follow its op/);
  assert.throws(() => s.db.prepare('DELETE FROM blocks WHERE id = ?').run(ids[0]!), /never hard-deleted/);
  assert.throws(() => s.move(ids[0]!, 1, { parent: ids[1]! }), CycleError);
  s.edit(ids[1]!, 1, text('老的子块：改成先写文档'));
  assert.deepEqual(found(s, '文档'), ['老的子块：改成先写文档']);
});
