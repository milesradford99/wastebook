// The notes npm run demo opens (demo.ts), and the README's pictures show: a
// week of somebody's page, all made up. Mostly what they saw, thought and
// wondered, as a journal is; two things to do grew out of it, and so did a
// habit and today's plan. Days are counted back from now, so the page always
// ends today.
import { existsSync } from 'node:fs';
import { Store, text, uuidv7, handIn, handInPlan, lastLseq, comment, markHabit, sayOnPlan, tickOnPlan, dayKey, systemZone, type Block, type Content } from '@wastebook/core';

/** Write the demo notes into a new database at `path`, in Chinese or in English. Never into one that is there. */
export function writeDemo(path: string, now: number = Date.now(), lang: 'zh' | 'en' = 'zh'): void {
  const L = (zh: string, en: string): string => (lang === 'en' ? en : zh);
  if (existsSync(path)) throw new Error(`${path} is already there; the demo notes go into a new database`);
  const s = new Store(path);
  const zone = systemZone();
  s.setTimeZone(zone);

  // `ago(2, 9, 30)`: 9:30 two days ago, on this computer's clock.
  const ago = (days: number, h: number, m: number): number => {
    const d = new Date(now);
    d.setDate(d.getDate() - days);
    return d.setHours(h, m, 0, 0);
  };
  // Today's times are written as if it were 15:40 now, and moved to the real now.
  const today = (h: number, m: number): number => now - (15 * 60 + 40 - (h * 60 + m)) * 60_000;
  const day = (ahead: number): string => dayKey(ago(-ahead, 12, 0), zone);
  const add = (words: string | Content, at: number, under?: Block): Block =>
    s.add(typeof words === 'string' ? text(words) : words, { now: at, ...(under ? { parent: under.id } : {}) });

  // Six days ago to yesterday.
  const asked = add(L('开会走神了，一直在想老王那句：“你们到底是做给谁用的？”', 'Drifted off in the meeting, stuck on what Sam asked: “Who is this actually for?”'), ago(6, 11, 20));
  add(L('我当时答得很漂亮，其实没答上来', 'I gave a smooth answer. It wasn’t one'), ago(6, 11, 22), asked);
  const promise = add(L('答应老王把方案重写一版，先讲清楚给谁用', 'Told Sam I’d rewrite the proposal, starting with who it’s for'), ago(6, 17, 5));
  const garden = add(L('妈视频说院子里的柿子熟了，今年没人摘', 'Mom says the persimmons are ripe and nobody’s there to pick them this year'), ago(6, 21, 40));
  const far = s.add(text(L('站起来，看一分钟远处', 'Stand up, look far away for a minute')), { kind: 'habit', props: { times: 3, seconds: 60 }, now: ago(5, 9, 10) });
  const read = s.add(text(L('睡前读两页', 'Two pages before bed')), { kind: 'habit', props: { times: 1 }, now: ago(5, 22, 50) });
  markHabit(s, read.id, { by: 'self', now: ago(5, 23, 15), words: L('木工那本。师傅不说“做好”，说“做到敢交给别人”', 'The woodworking book. The master never says “good”, he says “fit to hand over”') });
  const night = add(L('为什么我总要到晚上十一点才写得动？', 'Why can I only write after eleven at night?'), ago(4, 23, 32));
  add(L('白天好像一直在回答别人，晚上才轮到我问自己', 'All day I answer other people. At night it’s my turn to ask'), ago(4, 23, 36), night);
  const codex = add(L('让 Codex 去查同类产品怎么收费，明天看', 'Sent Codex to find out how similar products charge; look tomorrow'), ago(4, 23, 50));
  const run = add(L('跑步时想通了：方案写不出来，是因为想让每个人都满意', 'Worked it out on a run: the proposal won’t come because I want everyone to like it'), ago(3, 7, 45));
  const one = add(L('那就只写给一个人看。写给老王', 'So write it for one person. Write it for Sam'), ago(3, 7, 46), run);
  add(L('左膝有点紧', 'Left knee feels a bit tight'), ago(3, 8, 10));
  for (const m of [40]) markHabit(s, far.id, { by: 'self', now: ago(3, 10, 0) + m * 60_000 });
  add(L('梦见老家的院子，特别大，怎么走都走不到头', 'Dreamt of the yard back home. It was huge, I kept walking and never reached the end'), ago(2, 7, 2));
  const prices = add(L('Codex 查完了，七家里五家按人头收。比我猜的多', 'Codex is back: five of seven charge per seat. More than I’d guessed'), ago(2, 10, 12));
  for (const m of [5, 380]) markHabit(s, far.id, { by: 'reminder', now: ago(2, 10, 30) + m * 60_000 });
  markHabit(s, read.id, { by: 'self', now: ago(2, 23, 5) });

  // Yesterday had a plan too. What they wrote on it is what today's plan goes by: a planner is given the words
  // said on the last two weeks' plans, the day's own notes, the open items and the habits (wb plan context).
  const yesterday = day(-1);
  add(L('今天试试早上先写，不看消息', 'Trying it today: write first, no messages'), ago(1, 7, 40));
  const before = handInPlan(s, {
    day: yesterday, basedOn: 0, seen: lastLseq(s), from: '08:00', agent: 'demo',
    note: L('先试早上写。傍晚跑一次。', 'Writing first, as you said. A run in the evening.'),
    slots: [
      { start: '08:00', end: '08:40', title: L('写四十分钟，不看消息', 'Forty minutes of writing, no messages'), main: true, why: L('你早上说想试试', 'You said you’d try it') },
      { start: '18:30', end: '19:15', title: L('慢跑', 'An easy run'), why: L('坐了一天', 'A day of sitting') },
    ],
  }, { now: ago(1, 7, 50) }).slots;
  sayOnPlan(s, { day: yesterday, slot: before[0]!.slot, words: L('八百字，比昨晚一整晚都多。以后上午别排别的', '800 words, more than all of last night. Keep my mornings free from now on') }, ago(1, 8, 42));
  add({ v: 1, runs: [{ t: L('所以答案不是“晚上”：', 'So it was never “at night”: ') }, { t: L('为什么我总要到晚上十一点才写得动？', 'Why can I only write after eleven at night?'), r: night.id }, { t: L(' 是没人找我的时候', ' It’s when I’m left alone') }] }, ago(1, 8, 50));
  const write = s.add(text(L('早上先写四十分钟', 'Write for forty minutes first thing')), { kind: 'habit', props: { times: 1, seconds: 2400 }, now: ago(1, 8, 55) });
  sayOnPlan(s, { day: yesterday, slot: before[1]!.slot, words: L('没去，左膝还是紧。歇到下周', 'Didn’t go, the left knee is still tight. Resting it until next week') }, ago(1, 19, 5));
  const box = add(L('妈说给我留了一筐柿子。想月底回去一趟，票还没看', 'Mom kept a basket of persimmons for me. I’d like to go home this month, no tickets yet'), ago(1, 20, 15));

  // The panel, as an agent's reviews would hand it in.
  const item = { sam: uuidv7(), home: uuidv7(), prices: uuidv7() };
  handIn(s, {
    basedOn: 0, seen: lastLseq(s),
    items: [
      { id: item.sam, title: L('给老王重写方案', 'Rewrite the proposal for Sam'), progress: L('想通了：只写给他一个人看', 'Worked out: write it for Sam alone'), due: day(1), why: L('答应了的', 'promised') },
      { id: item.home, title: L('月底回家一趟', 'Go home at the end of the month'), progress: L('妈留了一筐柿子，票还没看', 'Mom kept persimmons; no tickets yet'), why: L('自己说想回去', 'they said they want to go') },
      { id: item.prices, title: L('同类产品怎么收费', 'How similar products charge'), progress: L('七家里五家按人头收', 'Five of seven charge per seat'), state: 'done', why: L('查完了', 'it came back') },
    ],
    blocks: [
      { item: item.sam, block: promise.id, role: 'start', why: L('原话', 'their words') },
      { item: item.sam, block: one.id, role: 'mention', why: L('怎么写想通了', 'how to write it') },
      { item: item.home, block: garden.id, role: 'start', why: L('原话', 'their words') },
      { item: item.home, block: box.id, role: 'mention', why: L('想回去', 'wants to go') },
      { item: item.prices, block: codex.id, role: 'start', why: L('派出去的活', 'handed off') },
      { item: item.prices, block: prices.id, role: 'result', why: L('查完了', 'it came back') },
    ],
  }, { now: ago(1, 21, 30) });

  // Today, planned by an agent from the notes above.
  add(L('醒得早，天还没亮。先写，不看手机', 'Awake early, still dark. Write first, phone stays down'), today(6, 50));
  add(L('中午约了小林吃饭', 'Lunch with Lin at noon'), today(6, 52));
  const date = dayKey(now, zone);
  const { slots } = handInPlan(s, {
    day: date, basedOn: 0, seen: lastLseq(s), from: '07:00', agent: 'demo',
    note: L('上午整块留给方案，你昨天说上午别排别的。没排跑步，你说左膝要歇到下周。', 'The whole morning is for the proposal: yesterday you said to keep mornings free. No run, you’re resting your knee until next week.'),
    slots: [
      { start: '07:00', end: '07:40', title: L('写四十分钟，不看消息', 'Forty minutes of writing, no messages'), why: L('昨天这一格你写了八百字', 'It got you 800 words yesterday'), habits: [{ habit: write.id }] },
      { start: '09:30', end: '11:30', title: L('方案第二稿，只写给老王', 'Second draft of the proposal, for Sam alone'), item: item.sam, main: true, why: L('明天要给他；你说上午别排别的', 'He gets it tomorrow, and you asked for free mornings'), habits: [{ habit: far.id }] },
      { start: '12:00', end: '13:30', title: L('和小林吃饭', 'Lunch with Lin'), why: L('你早上写的', 'You wrote it down this morning') },
      { start: '15:00', end: '16:30', title: L('回消息', 'Answer messages'), why: L('攒到下午一起回，上午就清静', 'Saved for the afternoon, so the morning stays quiet'), habits: [{ habit: far.id }] },
      { start: '17:00', end: '17:30', title: L('看月底回家的票', 'Look at tickets home'), item: item.home, why: L('柿子给你留着呢', 'The persimmons are waiting') },
      { start: '22:30', end: null, title: L('读书', 'Read'), why: L('今天还没读', 'Not done yet today'), habits: [{ habit: read.id }] },
    ],
  }, { now: today(6, 55) });
  // Ticks count only on the day itself: soon after midnight the morning was yesterday.
  const tick = (slot: number, habit: Block, at: number, words?: string) => {
    if (dayKey(at, zone) === date) tickOnPlan(s, { day: date, slot: slots[slot]!.slot, habit: habit.id, ...(words ? { words } : {}) }, at);
  };
  tick(0, write, today(7, 41), L('写到第二页，忘了看时间', 'Onto the second page, forgot to check the time'));
  sayOnPlan(s, { day: date, slot: slots[1]!.slot, words: L('第一段删了三遍，最后只剩一句：给同时推着好几件事的人', 'Cut the opening three times. One line left: for people pushing several things at once') }, today(11, 24));
  tick(1, far, today(11, 32));
  const lunch = add(L('小林说早就不记笔记了，“记了也不会回去看”', 'Lin gave up on notes long ago: “I never go back to them anyway”'), today(13, 40));
  add(L('想了一路。不是人懒，是笔记从来不会自己回来找你', 'Thought about it all the way back. It’s not laziness. Notes just never come back to find you'), today(13, 52), lunch);
  const sent = add(L('方案发给老王了。有点紧张，像小时候交作文', 'Sent Sam the proposal. A bit nervous, like handing in an essay at school'), today(14, 35));
  comment(s, { item: item.home, words: L('问问妈，柿子能不能放到月底', 'Ask Mom if the persimmons will keep until then') }, today(14, 50));
  handIn(s, {
    basedOn: 1, seen: lastLseq(s),
    items: [{ id: item.sam, progress: L('发给他了，等他回话', 'Sent; waiting to hear back'), why: L('发了', 'sent') }],
    blocks: [{ item: item.sam, block: sent.id, role: 'mention', why: L('发了', 'sent') }],
  }, { now: today(15, 5) });
  add(L('今天最好的十分钟：在阳台上，什么也没干', 'Best ten minutes of the day: on the balcony, doing nothing at all'), today(15, 31));
  s.close();
}
