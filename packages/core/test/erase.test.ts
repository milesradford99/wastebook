// Erasing for good (ADR 0008): the words of a deleted block leave the
// database, wherever the program put them, and nothing else does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store, NotFoundError, SCHEMA_VERSION, erase, text, plainText, handIn, lastLseq, shown, respond, comment, handInPlan, sayOnPlan, planOf, checkReview, uuidv7, type Content } from '../src/index.ts';
import { WITHOUT_ERASE } from './older.ts';

const T = Date.parse('2026-12-19T02:00:00Z');
const path = () => join(mkdtempSync(join(tmpdir(), 'wb-erase-')), 'wastebook.db');
/** Whether the files hold these words anywhere, in any page. */
const holds = (p: string, words: string) => ['', '-wal', '-shm'].some((x) => existsSync(p + x) && readFileSync(p + x).includes(Buffer.from(words)));
const ref = (id: string, t: string): Content => ({ v: 1, runs: [{ t: '见 ' }, { t, r: id }] });
const SECRET = '张律师说离婚协议下周三签';

test('an erased block: its words are nowhere in the file, its row and its history stay, empty', () => {
  const p = path();
  const s = new Store(p);
  const keep = s.add(text('今天去跑步了'), { now: T });
  const a = s.add(text('旧的说法写错了字'), { now: T });
  s.edit(a.id, 1, text(SECRET), T);
  const under = s.add(text('底下还有一句别人不能看的'), { parent: a.id, now: T });
  assert.throws(() => erase(s, [a.id]), NotFoundError, 'only a deleted block can be erased');
  s.delete(a.id, 2, T);
  assert.ok(holds(p, SECRET), 'deleting alone leaves the words in the file');

  const r = erase(s, [a.id], T);
  assert.deepEqual({ blocks: r.blocks, files: r.files, compacted: r.compacted }, { blocks: 2, files: [], compacted: true });
  for (const w of [SECRET, '旧的说法写错了字', '底下还有一句别人不能看的', '离婚协', '写错了']) assert.equal(holds(p, w), false, w);
  for (const id of [a.id, under.id]) {
    const b = s.get(id)!;
    assert.equal(plainText(b.content), '');
    assert.ok(b.erasedAt !== null && b.deletedAt !== null);
  }
  assert.deepEqual(s.changesSince(0, 50).filter((o) => o.entityId === a.id).map((o) => o.kind), ['create', 'update', 'delete', 'erase']);
  assert.deepEqual(s.search('离婚协议', 9), []);
  assert.deepEqual(s.trash(9), [], 'nothing left to list');
  assert.throws(() => s.restore(a.id, s.get(a.id)!.rev), /erased/);
  assert.throws(() => erase(s, [a.id]), /erased/);
  assert.equal(plainText(s.get(keep.id)!.content), '今天去跑步了');
  assert.deepEqual(s.search('去跑步', 9).map((b) => b.id), [keep.id]);
  s.close();
});

test('copies in references go too, however many steps away; the words around them stay', () => {
  const p = path();
  const s = new Store(p);
  const a = s.add(text(SECRET), { now: T });
  const b = s.add(ref(a.id, SECRET), { now: T });
  const c = s.add(ref(b.id, `见 ${SECRET}`), { now: T });
  const d = s.add(ref(c.id, `见 见 ${SECRET}`), { now: T });
  const other = s.add(text('不相干'), { now: T });
  const e = s.add(ref(other.id, '不相干'), { now: T });
  s.delete(a.id, 1, T);
  erase(s, [a.id], T);
  assert.equal(holds(p, SECRET), false);
  assert.deepEqual(s.get(b.id)!.content.runs, [{ t: '见 ' }, { t: '', r: a.id }]);
  assert.deepEqual(s.get(c.id)!.content.runs, [{ t: '见 ' }, { t: '见 ', r: b.id }]);
  assert.deepEqual(s.get(d.id)!.content.runs[1]!.r, c.id);
  assert.equal(s.get(e.id)!.rev, 1, 'a block that has nothing to do with it is not touched');
  s.close();
});

/** A panel with two items: one from the secret, one that only mentions it. */
function withPanel(p: string) {
  const s = new Store(p);
  s.setTimeZone('Asia/Shanghai', T);
  const a = s.add(text(SECRET), { now: T });
  const b = s.add(text('给老王报价'), { now: T });
  const [law, quote] = [uuidv7(T), uuidv7(T + 1)];
  handIn(s, {
    basedOn: 0, seen: lastLseq(s), opening: `上次你写到${SECRET}。`,
    items: [
      { id: law, title: '签离婚协议', progress: '等张律师', nextStep: '问时间', why: `他写了“${SECRET}”` },
      { id: quote, title: '给老王报价', progress: '还没开始', nextStep: '查价', why: '他写了报价' },
    ],
    blocks: [
      { item: law, block: a.id, role: 'start', why: '从这开始' }, { item: quote, block: b.id, role: 'start', why: '从这开始' },
      { item: quote, block: a.id, role: 'mention', why: '同一天说的' },
    ],
  }, { now: T });
  return { s, a, b, law, quote };
}

test('an item that began at an erased block leaves the panel, with all it said; another item keeps its own words', () => {
  const p = path();
  const { s, a, law, quote } = withPanel(p);
  respond(s, { item: law, answer: 'done', words: '签完了' }, T);
  comment(s, { item: quote, words: '老王说不急' }, T);
  s.delete(a.id, 1, T);
  erase(s, [a.id], T);
  for (const w of [SECRET, '签离婚协议', '等张律师', '离婚协议']) assert.equal(holds(p, w), false, w);
  const v = shown(s, 1);
  assert.equal(v.items.get(law)!.state, 'gone');
  assert.deepEqual({ ...v.items.get(quote)! }, { title: '给老王报价', progress: '还没开始', due: null, state: 'open', nextStep: '查价', mergedInto: null });
  assert.equal(s.panel()!.version.opening, null);
  assert.ok(holds(p, '签完了') && holds(p, '老王说不急'), 'the user\'s own other words stay');
  s.close();
});

test('an item that only lost its title has none, and the next review that touches it must give it one', () => {
  const p = path();
  const s = new Store(p);
  const a = s.add(text('报价'), { now: T });
  const b = s.add(text('离婚协议的事拖了很久要跟进'), { now: T });
  const item = uuidv7(T);
  handIn(s, { basedOn: 0, seen: lastLseq(s), items: [{ id: item, title: '离婚协议的事拖了很久', progress: '', why: '两块' }],
    blocks: [{ item, block: a.id, role: 'start', why: '开头' }, { item, block: b.id, role: 'mention', why: '后来' }] }, { now: T });
  s.delete(b.id, 1, T);
  erase(s, [b.id], T);
  assert.equal(shown(s, 1).items.get(item)!.title, '');
  assert.equal(shown(s, 1).items.get(item)!.state, 'open');
  const r = checkReview(s, { basedOn: 1, seen: lastLseq(s), items: [{ id: item, progress: '在等', why: '看了' }] });
  assert.match(r.problems.map((x) => x.what).join(), /title/);
  s.close();
});

test('a plan\'s slot that repeated it loses its title, and so does the block about that slot; what was written under it stays', () => {
  const p = path();
  const s = new Store(p);
  s.setTimeZone('Asia/Shanghai', T);
  const a = s.add(text(SECRET), { now: T });
  handInPlan(s, { day: '2026-12-19', basedOn: 0, seen: lastLseq(s), from: '10:30', note: `先办${SECRET}`, agent: null,
    slots: [{ start: '11:00', end: '12:00', title: SECRET, item: null, main: true, why: SECRET, habits: [] }] } as never, { now: T });
  const slot = planOf(s, '2026-12-19')!.slots[0]!.slot;
  sayOnPlan(s, { day: '2026-12-19', slot, words: '改到明天了' } as never, T);
  s.delete(a.id, 1, T);
  erase(s, [a.id], T);
  assert.equal(holds(p, '离婚协议'), false);
  const got = planOf(s, '2026-12-19')!;
  assert.deepEqual([got.plan.note, got.slots[0]!.title, got.slots[0]!.why, got.slots[0]!.start], ['', '…', '…', '11:00']);
  assert.ok(holds(p, '改到明天了'));
  s.close();
});

test('a picture is given back to delete only when no block that keeps its words has it', () => {
  const s = new Store(path());
  const img = (c: string) => ({ kind: 'image' as const, props: { file: `${c.repeat(64)}.png`, w: 1, h: 1 }, now: T });
  const [a, b, c] = [s.add(text(''), img('a')), s.add(text(''), img('a')), s.add(text(''), img('b'))];
  for (const x of [a, b, c]) if (x !== b) s.delete(x.id, 1, T);
  assert.deepEqual(erase(s, [a.id, c.id], T).files, [`${'b'.repeat(64)}.png`]);
  s.delete(b.id, 1, T);
  assert.deepEqual(erase(s, [b.id], T).files.sort(), [`${'a'.repeat(64)}.png`, `${'b'.repeat(64)}.png`]);
  s.close();
});

test('the rules still refuse everything else: other words in the log, a live block, a second change', () => {
  const p = path();
  const { s, a, b } = withPanel(p);
  const refused = (sql: string, why: RegExp) => assert.throws(() => s.db.exec(sql), why, sql);
  // Nothing erased yet: history does not move at all.
  refused(`UPDATE ops SET patch = json_set(patch, '$.content', json('{"v":1,"runs":[]}')) WHERE entity_id = '${a.id}'`, /append-only/);
  refused(`UPDATE items SET title = '…'`, /stays as it was/);
  s.delete(a.id, 1, T);
  erase(s, [a.id], T);
  refused(`UPDATE ops SET patch = json_set(patch, '$.content', json('{"v":1,"runs":[]}')) WHERE entity_id = '${b.id}'`, /append-only/); // a block with its words
  refused(`UPDATE ops SET patch = json_set(patch, '$.content', json('{"v":1,"runs":[{"t":"别的"}]}')) WHERE entity_id = '${a.id}'`, /append-only/);
  refused(`UPDATE ops SET patch = json_set(patch, '$.content', json('{"v":1,"runs":[{"t":""}]}')) WHERE entity_id = '${b.id}'`, /append-only/);
  refused(`UPDATE ops SET at = 1 WHERE entity_id = '${a.id}'`, /append-only/);
  refused('DELETE FROM ops', /append-only/);
  refused(`UPDATE items SET title = '别的'`, /stays as it was/);
  refused(`UPDATE items SET state = 'done', title = '…'`, /stays as it was/);
  refused(`UPDATE versions SET opening = '别的'`, /never changed/);
  refused(`UPDATE item_blocks SET role = NULL, why = '…'`, /stays as it was/);
  refused(`DELETE FROM blocks WHERE id = '${a.id}'`, /never hard-deleted/);
  assert.throws(() => s.overwrite(a.id, T, 'update', { content: text('又写回来') }), /never changes again/);
  assert.throws(() => s.overwrite(b.id, T, 'erase', { content: text(''), erased_at: T }), /erased block is deleted/);
  s.close();
});

test('if anything fails, nothing is erased', () => {
  const s = new Store(path());
  const a = s.add(text(SECRET), { now: T });
  const live = s.add(text('还在'), { now: T });
  s.delete(a.id, 1, T);
  assert.throws(() => erase(s, [a.id, live.id], T), NotFoundError);
  assert.equal(plainText(s.get(a.id)!.content), SECRET);
  assert.equal(plainText(s.restore(a.id, 2, T).content), SECRET);
  s.close();
});

test('a database the last version wrote (15) upgrades: every row as it was, and erasing works in it', () => {
  const p = path();
  const { s: s0, a } = withPanel(p);
  s0.delete(a.id, 1, T);
  s0.close();
  const raw = new DatabaseSync(p);
  raw.exec(`BEGIN; ${WITHOUT_ERASE} PRAGMA user_version = 15; COMMIT;`);
  const rows = (d: DatabaseSync, t: string) => d.prepare(`SELECT * FROM ${t}`).all().map((r) => { const { erased_at, ...rest } = r as { erased_at?: null }; void erased_at; return rest; });
  const TABLES = ['blocks', 'ops', 'versions', 'items', 'item_blocks', 'plans', 'plan_slots', 'spaces'];
  const before = TABLES.map((t) => rows(raw, t));
  raw.close();
  const s = new Store(p);
  assert.equal((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
  assert.deepEqual(TABLES.map((t) => rows(s.db, t)), before);
  erase(s, [a.id], T);
  assert.equal(holds(p, SECRET), false);
  s.close();
});

test('a year of notes: erasing one block takes well under a few seconds', () => {
  const s = new Store(path());
  s.transaction(() => { for (let i = 0; i < 5000; i++) s.add(text(`第 ${i} 天写的一句很普通的话`), { now: T + i }); });
  const a = s.add(text(SECRET), { now: T });
  s.delete(a.id, 1, T);
  const t0 = performance.now();
  erase(s, [a.id], T);
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
  s.close();
});
