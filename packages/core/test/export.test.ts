// The notes as Markdown: a file a day, nested lists, nothing read as something it is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, text, exportMarkdown, EXPORT_WORDS, handIn, respond, markHabit, lastLseq, uuidv7, type Content } from '../src/index.ts';

const D1 = Date.parse('2026-12-08T02:00:00Z');
const D2 = Date.parse('2026-12-09T02:00:00Z');
const rich = (...runs: Content['runs']): Content => ({ v: 1, runs });
const store = () => { const s = new Store(':memory:'); s.setTimeZone('Asia/Shanghai', D1); return s; };
const out = (s: Store, lang: 'zh' | 'en' = 'zh') => Object.fromEntries(exportMarkdown(s, EXPORT_WORDS[lang]).days);

test('a file a day, what sits inside a block a list inside it, each kind as Markdown writes it', () => {
  const s = store();
  const a = s.add(text('早上开会'), { now: D1 });
  const b = s.add(text('老王要报价'), { parent: a.id, now: D1 });
  s.add(text('周五前'), { parent: b.id, now: D1 });
  s.fold(a.id, true, D1);
  s.add(text('计划'), { kind: 'heading', props: { level: 2 }, now: D2 });
  s.add(text('买菜'), { kind: 'todo', props: { done: true }, now: D2 });
  s.add(text('第一行\n第二行'), { now: D2 });
  s.add(text('引一句\n再一句'), { kind: 'quote', now: D2 });
  const gone = s.add(text('删掉的'), { now: D2 });
  s.delete(gone.id, 1, D2);
  s.add(text('桌子'), { kind: 'image', props: { file: `${'a'.repeat(64)}.png`, w: 2, h: 1 }, now: D2 });
  assert.deepEqual(out(s), {
    '2026-12-08.md': '- 早上开会\n    - 老王要报价\n        - 周五前\n',
    '2026-12-09.md': `- ## 计划\n- [x] 买菜\n- 第一行  \n  第二行\n- > 引一句  \n  > 再一句\n- ![桌子](files/${'a'.repeat(64)}.png)\n`,
  });
  assert.deepEqual(exportMarkdown(s, EXPORT_WORDS.zh).images, [`${'a'.repeat(64)}.png`]);
  s.close();
});

test('marks, links and references; a referred block carries the mark the link goes to', () => {
  const s = store();
  const a = s.add(text('老王要报价'), { now: D1 });
  s.add(rich({ t: '很', m: [] }, { t: '重要 ', m: ['b'] }, { t: '和' }, { t: 'a`b', m: ['code'] }, { t: '网页', h: 'https://example.com/a_(b)' }), { now: D2 });
  s.edit(a.id, 1, text('老王要新报价'), D1);
  s.add(rich({ t: '见 ' }, { t: '老王要报价', r: a.id }), { now: D2 });
  const md = out(s);
  assert.equal(md['2026-12-08.md'], `- 老王要新报价 ^${a.id.slice(-12)}\n`);
  assert.equal(md['2026-12-09.md'], `- 很**重要** 和\`\` a\`b \`\`[网页](<https://example.com/a_(b)>)\n- 见 [老王要新报价](2026-12-08.md#^${a.id.slice(-12)})\n`);
  s.close();
});

test('words Markdown would read as something else are written so it does not', () => {
  const s = store();
  for (const t of ['# 不是标题', '- 不是列表', '1. 不是编号', '2*3*4', 'a_b_c 和 _这个_', '<b>x</b>', '[x](y)', '\\n', '#话题']) s.add(text(t), { now: D1 });
  assert.equal(out(s)['2026-12-08.md'], ['\\# 不是标题', '\\- 不是列表', '1\\. 不是编号', '2\\*3\\*4', 'a_b_c 和 \\_这个\\_', '\\<b>x\\</b>', '\\[x\\](y)', '\\\\n', '#话题'].map((l) => `- ${l}\n`).join(''));
  s.close();
});

test('what only Wastebook knows is said in words, in the app\'s language', () => {
  const s = store();
  const a = s.add(text('给老王报价'), { now: D1 });
  const h = s.add(text('倒水后站一会儿'), { kind: 'habit', props: { times: 3 }, now: D1 });
  const item = uuidv7(D1);
  handIn(s, { basedOn: 0, seen: lastLseq(s), items: [{ id: item, title: '给老王报价', why: 'x' }], blocks: [{ item, block: a.id, role: 'start', why: 'x' }] }, { now: D1 });
  respond(s, { item, answer: 'later', day: '2026-12-12', words: '他出差' }, D1);
  respond(s, { item, answer: 'done' }, D1);
  markHabit(s, h.id, { by: 'self', amount: 30, now: D1 });
  assert.deepEqual(out(s)['2026-12-08.md']!.split('\n').slice(1), ['- 倒水后站一会儿 (每天 3 次)', '- 事项: 给老王报价', '    - 2026-12-12 再办: 他出差', '    - 办完了', '- ✓ 倒水后站一会儿 ×30', '']);
  assert.match(out(s, 'en')['2026-12-08.md']!, /\(3 a day\)\n- Item: 给老王报价\n    - Later, on 2026-12-12: 他出差\n    - Done\n/);
  s.close();
});

test('nothing written: no files', () => {
  const s = store();
  assert.deepEqual(exportMarkdown(s, EXPORT_WORDS.en), { days: new Map(), images: [] });
  s.close();
});
