// The notes npm run demo opens (demo.ts), and the README's screenshots show:
// a week of somebody's page, all made up, with a panel reviewed twice.
// Days are counted back from now, so the page always ends today.
import { existsSync } from 'node:fs';
import { Store, text, uuidv7, handIn, lastLseq, respond, comment, systemZone, type Content } from '@wastebook/core';

/** Write the demo notes into a new database at `path`, in Chinese or in English. Never into one that is there. */
export function writeDemo(path: string, now: number = Date.now(), lang: 'zh' | 'en' = 'zh'): void {
  const L = (zh: string, en: string): string => (lang === 'en' ? en : zh);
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
  const meet = add(L('周会', 'Weekly meeting'), ago(6, 10, 5));
  const quote = add(L('跟老王说了，这几天给他报价', 'Told Sam he’d get the quote this week'), ago(6, 10, 12), meet);
  add(L('Q1 预算月底前要定', 'Q1 budget has to be settled by month end'), ago(6, 10, 20), meet);
  const lease = add(L('房东问续租的事，要回他', 'Landlord asked about renewing the lease, need to get back to him'), ago(6, 21, 40));
  const codex = add(L('让 Codex 做导出功能，等它的 PR', 'Asked Codex to build the export, waiting for its PR'), ago(4, 9, 30));
  add(L('先给它看接口文档', 'Showed it the API docs first'), ago(4, 9, 31), codex);
  const money = add(L('财务那边先要一个大概的数', 'Finance wants a rough number first'), ago(4, 15, 2));
  const idea = add(L('周报可以从流水账里直接长出来，不用另写', 'The weekly report could grow out of these notes, no need to write it twice'), ago(3, 23, 10));
  const money2 = add(L('财务说准数还要等，先按去年的价报个区间', 'Finance says the exact number will take a while; give a range from last year’s prices'), ago(2, 11, 24));
  const pr = add(L('Codex 的 PR 合了，测试全过', 'Codex’s PR is merged, all tests pass'), ago(2, 17, 45));
  const sent = add(L('报价单发给老王了，12 到 15 万', 'Sent Sam the quote, 12 to 15k'), ago(1, 14, 8));
  const agent = add(L('中介说合同过两天寄到', 'The agent says the contract arrives in a couple of days'), ago(1, 18, 30));

  // The panel, as an agent's reviews would hand it in.
  const item = { quote: uuidv7(), lease: uuidv7(), codex: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [
      { id: item.quote, title: L('给老王报价', 'Quote for Sam'), progress: L('等财务的准数，先按去年的价报个区间', 'Waiting for finance’s exact number; a range for now'), due: day(2), why: L('答应了这几天给', 'promised this week') },
      { id: item.lease, title: L('回房东续租', 'Lease renewal'), progress: L('要回他', 'Owes the landlord an answer'), why: L('房东在等回话', 'the landlord is waiting') },
      { id: item.codex, title: L('导出功能', 'Export feature'), progress: L('等 Codex 的 PR', 'Waiting for Codex’s PR'), why: L('派出去的活', 'handed off') },
    ],
    blocks: [
      { item: item.quote, block: quote.id, role: 'start', why: L('原话', 'their words') },
      { item: item.quote, block: money.id, role: 'mention', why: L('要先有数', 'needs a number first') },
      { item: item.quote, block: money2.id, role: 'mention', why: L('数什么时候有', 'when the number comes') },
      { item: item.lease, block: lease.id, role: 'start', why: L('原话', 'their words') },
      { item: item.codex, block: codex.id, role: 'start', why: L('原话', 'their words') },
    ],
  }, { now: ago(1, 12, 0) });

  // Today.
  add(L('跑了 5 公里，膝盖没事', 'Ran 5 km, knee is fine'), today(186));
  comment(s, { item: item.lease, words: L('先问清楚押金能不能少押一个月', 'Ask first whether the deposit can be a month less') }, today(152));
  respond(s, { item: item.lease, answer: 'later', day: day(2), words: L('等合同到了再说', 'once the contract is here') }, today(151));
  const asked = add(L('老王收到了，说看完回话', 'Sam got it, he’ll reply once he’s read it'), today(95));
  handIn(s, {
    basedOn: 1, seen: lastLseq(s),
    items: [
      { id: item.quote, progress: L('报价单发过去了，等老王看完回话', 'Quote sent; waiting for Sam to read it and reply'), why: L('发了', 'sent') },
      { id: item.lease, progress: L('合同过两天寄到，看完再回他', 'Contract arrives in a couple of days; answer after reading it'), why: L('中介说的', 'the agent said so') },
      { id: item.codex, state: 'done', progress: L('PR 合了，测试全过', 'PR merged, all tests pass'), nextStep: '', why: L('合了', 'merged') },
    ],
    blocks: [
      { item: item.quote, block: sent.id, role: 'mention', why: L('发了', 'sent') },
      { item: item.quote, block: asked.id, role: 'mention', why: L('老王的回话', 'Sam’s reply') },
      { item: item.lease, block: agent.id, role: 'mention', why: L('合同什么时候到', 'when the contract comes') },
      { item: item.codex, block: pr.id, role: 'result', why: L('合了', 'merged') },
    ],
  }, { now: today(60) });
  const list = add(L('出门前', 'Before leaving'), today(24));
  s.update(list.id, list.rev, { kind: 'heading', props: { level: 3 } }, today(24));
  for (const [words, done] of [[L('充电器', 'Charger'), true], [L('身份证', 'Passport'), false]] as const) {
    const b = add(words, today(23), list);
    s.update(b.id, b.rev, { kind: 'todo', props: { done } }, today(22));
  }
  add({ v: 1, runs: [{ t: L('试了试 ', 'Tried it: ') }, { t: L('周报可以从流水账里直接长出来，不用另写', 'The weekly report could grow out of these notes, no need to write it twice'), r: idea.id }, { t: L('，十分钟就写完了', ', done in ten minutes') }] }, today(4));
  s.close();
}
