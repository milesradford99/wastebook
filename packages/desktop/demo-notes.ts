// The notes npm run demo opens (demo.ts), and the README's screenshots show:
// a week of somebody's page, all made up, with a panel reviewed twice.
// Days are counted back from now, so the page always ends today.
import { existsSync } from 'node:fs';
import { Store, text, uuidv7, handIn, lastLseq, respond, comment, systemZone, type Content } from '@wastebook/core';

/** Write the demo notes into a new database at `path`. Never into one that is there. */
export function writeDemo(path: string, now: number = Date.now()): void {
  if (existsSync(path)) throw new Error(`${path} is already there; the demo notes go into a new database`);
  const s = new Store(path);
  s.setTimeZone(systemZone());

  // `ago(2, 9, 30)`: 9:30 two days ago, on this computer's clock.
  const ago = (days: number, h: number, m: number): number => {
    const d = new Date(now);
    d.setDate(d.getDate() - days);
    return d.setHours(h, m, 0, 0);
  };
  const today = (minutesAgo: number): number => now - minutesAgo * 60_000;
  const day = (ahead: number): string => {
    const d = new Date(now);
    d.setDate(d.getDate() + ahead);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const add = (words: string | Content, at: number, under?: { id: string }) =>
    s.add(typeof words === 'string' ? text(words) : words, { now: at, ...(under ? { parent: under.id } : {}) });

  // Six days ago to yesterday.
  const meet = add('周会', ago(6, 10, 5));
  const quote = add('跟老王说了，这几天给他报价', ago(6, 10, 12), meet);
  add('Q1 预算月底前要定', ago(6, 10, 20), meet);
  const lease = add('房东问续租的事，要回他', ago(6, 21, 40));
  const codex = add('让 Codex 做导出功能，等它的 PR', ago(4, 9, 30));
  add('先给它看接口文档', ago(4, 9, 31), codex);
  const money = add('财务那边先要一个大概的数', ago(4, 15, 2));
  const idea = add('周报可以从流水账里直接长出来，不用另写', ago(3, 23, 10));
  const money2 = add('财务说准数还要等，先按去年的价报个区间', ago(2, 11, 24));
  const pr = add('Codex 的 PR 合了，测试全过', ago(2, 17, 45));
  const sent = add('报价单发给老王了，12 到 15 万', ago(1, 14, 8));
  const agent = add('中介说合同过两天寄到', ago(1, 18, 30));

  // The panel, as an agent's reviews would hand it in.
  const item = { quote: uuidv7(), lease: uuidv7(), codex: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [
      { id: item.quote, title: '给老王报价', progress: '等财务的准数，先按去年的价报个区间', due: day(2), why: '答应了这几天给' },
      { id: item.lease, title: '回房东续租', progress: '要回他', why: '房东在等回话' },
      { id: item.codex, title: '导出功能', progress: '等 Codex 的 PR', why: '派出去的活' },
    ],
    blocks: [
      { item: item.quote, block: quote.id, role: 'start', why: '原话' },
      { item: item.quote, block: money.id, role: 'mention', why: '要先有数' },
      { item: item.quote, block: money2.id, role: 'mention', why: '数什么时候有' },
      { item: item.lease, block: lease.id, role: 'start', why: '原话' },
      { item: item.codex, block: codex.id, role: 'start', why: '原话' },
    ],
  }, { now: ago(1, 12, 0) });

  // Today.
  add('跑了 5 公里，膝盖没事', today(186));
  comment(s, { item: item.lease, words: '先问清楚押金能不能少押一个月' }, today(152));
  respond(s, { item: item.lease, answer: 'later', day: day(2), words: '等合同到了再说' }, today(151));
  const asked = add('老王收到了，说看完回话', today(95));
  handIn(s, {
    basedOn: 1, seen: lastLseq(s),
    items: [
      { id: item.quote, progress: '报价单发过去了，等老王看完回话', why: '发了' },
      { id: item.lease, progress: '合同过两天寄到，看完再回他', why: '中介说的' },
      { id: item.codex, state: 'done', progress: 'PR 合了，测试全过', nextStep: '', why: '合了' },
    ],
    blocks: [
      { item: item.quote, block: sent.id, role: 'mention', why: '发了' },
      { item: item.quote, block: asked.id, role: 'mention', why: '老王的回话' },
      { item: item.lease, block: agent.id, role: 'mention', why: '合同什么时候到' },
      { item: item.codex, block: pr.id, role: 'result', why: '合了' },
    ],
  }, { now: today(60) });
  const list = add('出门前', today(24));
  s.update(list.id, list.rev, { kind: 'heading', props: { level: 3 } }, today(24));
  for (const [words, done] of [['充电器', true], ['身份证', false]] as const) {
    const b = add(words, today(23), list);
    s.update(b.id, b.rev, { kind: 'todo', props: { done } }, today(22));
  }
  add({ v: 1, runs: [{ t: '试了试 ' }, { t: '周报可以从流水账里直接长出来，不用另写', r: idea.id }, { t: '，十分钟就写完了' }] }, today(4));
  s.close();
}
