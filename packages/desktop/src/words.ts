// Every word the app shows, in Chinese and in English, side by side: the
// window (renderer/lang.ts picks one as the page loads) and the main
// process's menus and boxes (lang.ts). Imports nothing, so both may read it.
//
// Rule for each (AGENTS.md, "Words on screen"): what a thing is or what
// happened, in as few words as that takes. A new string goes here in both,
// never in the code that shows it; `Words` is the Chinese one's shape, so a
// missing English one does not compile (test/words.test.ts looks for Chinese
// left anywhere else).
//
// Not here: the user's own words, and what the app writes into the notes in
// a fixed shape (core's NOT_PART).
import type { Answer } from './rows.ts';

export type Lang = 'zh' | 'en';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const answersZh: Record<Answer, string> = { done: '办完了', later: '晚点办', drop: '不办了', not_item: '非事项', not_done: '还没完' };
const answersEn: Record<Answer, string> = { done: 'Done', later: 'Later', drop: 'Drop', not_item: 'Not an item', not_done: 'Not done' };

const zh = {
  // Days and times. A month is 1 to 12; a weekday 0 (Monday) to 6.
  today: '今天', yesterday: '昨天', tomorrow: '明天', dayAfter: '后天', nextMonday: '下周一',
  weekdays: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  weekdayLetters: ['一', '二', '三', '四', '五', '六', '日'],
  monthDay: (m: number, d: number): string => `${m}月${d}日`,
  yearMonthDay: (y: string, m: number, d: number): string => `${y}年${m}月${d}日`,
  yearMonth: (y: string, m: number): string => `${y}年${m}月`,
  withWeekday: (date: string, weekday: string): string => `${date} ${weekday}`,
  justNow: '刚刚',
  minutesAgo: (n: number): string => `${n} 分钟前`,
  hoursAgo: (n: number): string => `${n} 小时前`,
  daysAgo: (n: number): string => `${n} 天前`,
  duration: (m: number, r: number): string => (m === 0 ? `${r} 秒` : r ? `${m} 分 ${r} 秒` : `${m} 分钟`),

  emptyBlock: '空白的块',
  deleted: '已删除',
  open: '展开', close: '收起',
  quoted: (t: string): string => `「${t}」`,
  listOf: (parts: string[]): string => parts.join('；'), comma: '，',

  // Kinds, answers, marks.
  item: '事项', later: '晚点', todo: '待办', habit: '习惯', plan: '计划',
  answers: answersZh,
  closed: { done: '办完', dropped: '不办', gone: '不算' },
  merged: '并入',
  text: '正文', headings: ['一级标题', '二级标题', '三级标题'], quote: '引述', reference: '引用',
  bold: '粗体', italic: '斜体', strike: '删除线', code: '代码', link: '链接', linkAddress: '链接地址',
  tickOn: '标为做完（⌘↩）', tickOff: '标为未做（⌘↩）',
  foldKey: '折叠（⌘↑）', unfoldKey: '展开（⌘↓）',
  format: '格式', page: '流水账', above: '所在的上层块', image: '图片', dates: '日期',

  // The panel.
  panel: '面板',
  items: '事项', todos: '待办', habits: '习惯',
  reviewed: (ago: string, changed: number): string => `${ago}整理过${changed ? `，之后改过 ${changed} 处` : ''}`,
  due: (day: string): string => `${day}要`,
  back: (day: string): string => `${day}回来`,
  quiet: (days: number): string => `${days} 天没动静`,
  start: '开头', since: '后来',
  openBlocks: (n: string): string => `展开 ${n} 块`,
  withdraw: '撤回', say: '写一句', why: '理由', pickDay: '选一天',

  // Items on the page.
  followed: (title: string, n: number): string => `${title}，跟进 ${n} 次`,
  moreUnder: (n: number): string => `下面还有 ${n} 块也在这件上`,
  notPartOf: (title: string): string => `不属于「${title}」`, notPart: '不属于这件',
  moreBetween: (n: number): string => `另有 ${n} 块`,
  mergedInto: '并进了',
  addTo: '算进…', addToHead: '算进', newItem: '另起事项',

  // Micro-habits.
  microHabit: '微习惯', paused: '已暂停',
  timesADay: (n: number): string => `每天 ${n} 次`,
  eachFor: (t: string): string => `每次 ${t}`,
  eachAmount: (n: number): string => `每次做 ${n}`,
  todayCount: (done: number, of: number): string => `今天 ${done}/${of}`,
  did: '做了', didAmount: (n: number): string => `做了 ${n}`, howMany: '做了多少',
  nthToday: (n: number): string => `今天第 ${n} 次`,
  didIt: '做了', startTimer: (t: string): string => `开始 · ${t}`, timeLeft: (t: string): string => `还剩 ${t}`, timeUp: (t: string): string => `${t}到了`, wordsOnIt: '这一次的话', in15: '15 分钟后', skip: '这次不做',
  other: '其他…', askTimes: '每天提醒几次', timesUnit: '次', askSeconds: '每次做多久', noTimer: '不计时', secondsUnit: '秒',
  askAmount: '每次做多少', noAmount: '不记', pauseIt: '暂停提醒', notHabit: '不再是微习惯', habitMenu: '微习惯…', makeHabit: '设成微习惯…',

  // The day's timeline.
  leftOnButton: (n: number): string => `剩 ${n} 分`,
  minutesLeft: (n: number): string => `还剩 ${n} 分钟`,
  version: (n: number, at: string): string => `${at} ${n > 1 ? '重排' : '排'}`,
  dayBefore: '前一天', dayAfterThis: '后一天',

  // Search and references.
  search: '搜索', searchKey: '搜索（⌘K）', choose: '选择', jump: '跳转', shut: '关闭', noResults: '没有结果', refer: '引用',
  references: (n: number): string => `${n} 处引用`, noReferences: '没有引用',

  // The bar and the settings.
  pinKey: '窗口置顶（⌘⇧P）', settings: '设置', settingsKey: '设置（⌘,）',
  toLight: '切换到浅色', toDark: '切换到深色',
  look: '外观', looks: { system: '跟随系统', light: '浅色', dark: '深色' },
  theme: '主题', sample: 'Aa 标题', themeNames: { journal: '流水账', notes: '备忘录' } as Partial<Record<string, string>>,
  language: '语言', systemLanguage: '跟随系统',
  zone: '时区', searchZone: '搜索时区',
  useSystemZone: (zone: string, offset: string): string => `使用系统时区（${zone}，${offset}）`,
  skill: 'Agent 技能', install: '安装',
  skillState: { none: '未安装', this: '已安装：这个 App，这份数据', other: '已安装：另一个 App 或另一份数据', taken: '已有同名文件夹，不是 Wastebook 装的' },
  installFailed: (why: string): string => `安装失败：${why}`,
  place: '位置', data: '数据', pointsTo: '指向',

  // What was deleted, and the export.
  deletedAt: (when: string): string => `${when} 删`, withUnder: (n: number): string => `含下面 ${n} 块`,
  restore: '恢复', erase: '永久删除', eraseAll: '全部永久删除', cancel: '取消',
  eraseAsk: (n: number): string => (n === 1 ? '永久删除这一块？' : `永久删除这 ${n} 块？`),
  eraseNote: '无法恢复。',
  eraseBackups: (n: number, dir: string): string => `升级前留下的 ${n} 份备份里可能还有：${dir}`,
  notRestored: '没有恢复：它已不在，或所在的上层块也删了', unsavedNoErase: '有块未保存，暂不删除。', unsavedNoExport: '有块未保存，暂不导出。',
  exportNotes: '导出…', exportButton: '导出到这里', exportFolder: (day: string): string => `Wastebook ${day}`,
  notExported: (why: string): string => `没有导出：${why}`,
  imagesMissing: (n: number): string => `已导出，${n} 张图片的文件缺失`,

  // What went wrong.
  unsaved: '未存', imageMissing: '图片文件缺失', caption: '说明',
  saveFailed: (why: string): string => `保存出错：${why}。下次改动时重试。`,
  saveRefused: (n: number): string => `${n} 块未保存：已在别处修改或删除。重新打开窗口可看到库里的版本。`,
  loadStopped: '数据在别处改过，已停止加载。重新打开窗口可恢复。',
  loadFailed: (why: string): string => `加载出错：${why}`,
  readFailed: (why: string): string => `读不到数据：${why}`,
  goneCannotFold: '这一块已在别处删除，无法折叠或展开。',
  unsavedNoFold: '有块未保存，暂不折叠。', unsavedNoUnfold: '有块未保存，暂不展开。', unsavedNoJump: '有块未保存，暂不跳转。',
  blockDeleted: '这一块已删除。',
  notAnswered: { gone: '这件事项已不在面板上', changed: '这件事项已经变了', day: '日子要在今天之后', start: '这件事项开头那块已删掉', answer: '没写成', words: '没有字', block: '这一块不能这样算' },
  notWithdrawn: '这条回应已不是最新的', habitNotSet: '微习惯没改成', habitGone: '这个微习惯已经不在了',
  notOnPlan: { slot: '这一格已不在计划里', day: '这一天已经过去', words: '没有字', habit: '这个微习惯已不在这一格', request: '没写成' },
  noCaretForImage: '光标不在行内，无法插入图片',
  imageError: (name: string, why: string): string => `${name || '图片'}：${why}`,

  // Images, checked in the main process.
  heicElsewhere: '无法转换 HEIC，请用 JPG 或 PNG', heicFailed: 'HEIC 转换失败', notImage: '不是图片',
  imageTooBig: (mb: string, most: number): string => `图片太大（${mb} MB），最大 ${most} MB`,
  imageFormat: '不支持的格式（支持 PNG、JPG、GIF、WebP、HEIC）', imageSize: '无法读取图片尺寸',
  cannotInsert: (why: string): string => `无法插入：${why}`,

  // Menus and boxes of the main process.
  menuFile: 'File', menuEdit: 'Edit', menuView: 'View',
  menuSettings: '设置…', insertImage: '插入图片…', insertImageTitle: '插入图片', cannotInsertImage: '无法插入图片', pin: '窗口置顶',
  cannotOpen: 'Wastebook 打不开数据',
  newerData: (found: number, known: number): string => `这份数据是更新版本的 Wastebook 写的（数据版本 ${found}），这个版本只认到 ${known}。请用新版本打开，数据没有动。`,
  upgradeFailed: (to: number, from: number, why: string): string => `升级数据到版本 ${to} 时出错，已经撤回，数据还是版本 ${from}：${why}`,
  dataAt: (path: string): string => `数据在：${path}`,
};

export type Words = typeof zh;

const en: Words = {
  today: 'Today', yesterday: 'Yesterday', tomorrow: 'Tomorrow', dayAfter: 'In 2 days', nextMonday: 'Monday',
  weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  weekdayLetters: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
  monthDay: (m, d) => `${MONTHS[m - 1]} ${d}`,
  yearMonthDay: (y, m, d) => `${MONTHS[m - 1]} ${d}, ${y}`,
  yearMonth: (y, m) => `${MONTHS[m - 1]} ${y}`,
  withWeekday: (date, weekday) => `${weekday}, ${date}`,
  justNow: 'just now',
  minutesAgo: (n) => `${n} min ago`,
  hoursAgo: (n) => `${n} h ago`,
  daysAgo: (n) => `${s(n, 'day')} ago`,
  duration: (m, r) => (m === 0 ? `${r} s` : r ? `${m} min ${r} s` : `${m} min`),

  emptyBlock: 'Empty block',
  deleted: 'Deleted',
  open: 'Expand', close: 'Collapse',
  quoted: (t) => `“${t}”`,
  listOf: (parts) => parts.join('; '), comma: ', ',

  item: 'Item', later: 'Later', todo: 'To-do', habit: 'Habit', plan: 'Plan',
  answers: answersEn,
  closed: { done: 'Done', dropped: 'Drop', gone: 'Void' },
  merged: 'Merged',
  text: 'Text', headings: ['Heading 1', 'Heading 2', 'Heading 3'], quote: 'Quote', reference: 'Reference',
  bold: 'Bold', italic: 'Italic', strike: 'Strikethrough', code: 'Code', link: 'Link', linkAddress: 'Link address',
  tickOn: 'Mark done (⌘↩)', tickOff: 'Mark not done (⌘↩)',
  foldKey: 'Fold (⌘↑)', unfoldKey: 'Unfold (⌘↓)',
  format: 'Format', page: 'Page', above: 'Blocks above', image: 'Image', dates: 'Dates',

  panel: 'Panel',
  items: 'Items', todos: 'To-dos', habits: 'Habits',
  reviewed: (ago, changed) => `Reviewed ${ago}${changed ? `, ${s(changed, 'change')} since` : ''}`,
  due: (day) => `due ${day}`,
  back: (day) => `back ${day}`,
  quiet: (days) => `quiet ${s(days, 'day')}`,
  start: 'Start', since: 'Later',
  openBlocks: (n) => `Show ${n} more`,
  withdraw: 'Take back', say: 'Add a note', why: 'Why', pickDay: 'Pick a day',

  followed: (title, n) => `${title}, ${s(n, 'follow-up')}`,
  moreUnder: (n) => `${s(n, 'block')} under this too`,
  notPartOf: (title) => `Not part of “${title}”`, notPart: 'Not part of this',
  moreBetween: (n) => `${n} more`,
  mergedInto: 'Merged into',
  addTo: 'Add to item…', addToHead: 'Add to item', newItem: 'New item',

  microHabit: 'Micro-habit', paused: 'Paused',
  timesADay: (n) => `${n}× a day`,
  eachFor: (t) => `${t} each`,
  eachAmount: (n) => `${n} each time`,
  todayCount: (done, of) => `Today ${done}/${of}`,
  did: 'Did', didAmount: (n) => `did ${n}`, howMany: 'How many',
  nthToday: (n) => `no. ${n} today`,
  didIt: 'Done', startTimer: (t) => `Start · ${t}`, timeLeft: (t) => `${t} left`, timeUp: (t) => `${t} up`, wordsOnIt: 'Note', in15: 'In 15 min', skip: 'Skip',
  other: 'Other…', askTimes: 'Times a day', timesUnit: 'times', askSeconds: 'How long', noTimer: 'No timer', secondsUnit: 's',
  askAmount: 'How many', noAmount: 'Not counted', pauseIt: 'Pause reminders', notHabit: 'Not a micro-habit any more', habitMenu: 'Micro-habit…', makeHabit: 'Make it a micro-habit…',

  leftOnButton: (n) => `${n} min left`,
  minutesLeft: (n) => `${n} min left`,
  version: (n, at) => `${n > 1 ? 'Replanned' : 'Planned'} ${at}`,
  dayBefore: 'Previous day', dayAfterThis: 'Next day',

  search: 'Search', searchKey: 'Search (⌘K)', choose: 'Choose', jump: 'Go to', shut: 'Close', noResults: 'No results', refer: 'Refer',
  references: (n) => s(n, 'reference'), noReferences: 'No references',

  pinKey: 'Keep on top (⌘⇧P)', settings: 'Settings', settingsKey: 'Settings (⌘,)',
  toLight: 'Switch to light', toDark: 'Switch to dark',
  look: 'Appearance', looks: { system: 'System', light: 'Light', dark: 'Dark' },
  theme: 'Theme', sample: 'Aa Heading', themeNames: { journal: 'Journal', notes: 'Apple Notes' },
  language: 'Language', systemLanguage: 'System',
  zone: 'Time zone', searchZone: 'Search time zones',
  useSystemZone: (zone, offset) => `Use this computer’s (${zone}, ${offset})`,
  skill: 'Agent skill', install: 'Install',
  skillState: { none: 'Not installed', this: 'Installed: this app, these notes', other: 'Installed: another app or other notes', taken: 'A folder of that name is there, not from Wastebook' },
  installFailed: (why) => `Not installed: ${why}`,
  place: 'Place', data: 'Notes', pointsTo: 'Points to',

  deletedAt: (when) => `deleted ${when}`, withUnder: (n) => `with ${s(n, 'block')} under it`,
  restore: 'Restore', erase: 'Erase', eraseAll: 'Erase all', cancel: 'Cancel',
  eraseAsk: (n) => (n === 1 ? 'Erase this block for good?' : `Erase these ${n} blocks for good?`),
  eraseNote: 'There is no way back.',
  eraseBackups: (n, dir) => `${s(n, 'copy', 'copies')} made before an upgrade may still hold ${'them'}: ${dir}`,
  notRestored: 'Not restored: gone, or the block it sat in is deleted too', unsavedNoErase: 'Some blocks are not saved: not erased.', unsavedNoExport: 'Some blocks are not saved: not exported.',
  exportNotes: 'Export…', exportButton: 'Export Here', exportFolder: (day) => `Wastebook ${day}`,
  notExported: (why) => `Not exported: ${why}`,
  imagesMissing: (n) => `Exported; ${s(n, 'image file')} missing`,

  unsaved: 'Not saved', imageMissing: 'Image file missing', caption: 'Caption',
  saveFailed: (why) => `Not saved: ${why}. Tried again at the next change.`,
  saveRefused: (n) => `${s(n, 'block')} not saved: changed or deleted elsewhere. Reopening the window shows the saved version.`,
  loadStopped: 'Changed elsewhere; loading stopped. Reopening the window resumes it.',
  loadFailed: (why) => `Not loaded: ${why}`,
  readFailed: (why) => `Notes not read: ${why}`,
  goneCannotFold: 'Deleted elsewhere: not folded or unfolded.',
  unsavedNoFold: 'Some blocks are not saved: not folded.', unsavedNoUnfold: 'Some blocks are not saved: not unfolded.', unsavedNoJump: 'Some blocks are not saved: not moved there.',
  blockDeleted: 'This block was deleted.',
  notAnswered: { gone: 'This item is no longer on the panel', changed: 'This item has changed', day: 'The day must be after today', start: 'The block this item started from was deleted', answer: 'Not written', words: 'No words', block: 'Not possible for this block' },
  notWithdrawn: 'This is no longer the newest answer', habitNotSet: 'Micro-habit not changed', habitGone: 'This micro-habit is gone',
  notOnPlan: { slot: 'This slot is no longer in the plan', day: 'This day is over', words: 'No words', habit: 'This micro-habit is no longer in the slot', request: 'Not written' },
  noCaretForImage: 'No line has the caret: image not inserted',
  imageError: (name, why) => `${name || 'Image'}: ${why}`,

  heicElsewhere: 'HEIC cannot be converted here; use JPG or PNG', heicFailed: 'HEIC not converted', notImage: 'Not an image',
  imageTooBig: (mb, most) => `Image too large (${mb} MB); the limit is ${most} MB`,
  imageFormat: 'Format not supported (PNG, JPG, GIF, WebP, HEIC are)', imageSize: 'Image size not readable',
  cannotInsert: (why) => `Not inserted: ${why}`,

  menuFile: 'File', menuEdit: 'Edit', menuView: 'View',
  menuSettings: 'Settings…', insertImage: 'Insert Image…', insertImageTitle: 'Insert Image', cannotInsertImage: 'Image not inserted', pin: 'Keep on Top',
  cannotOpen: 'Wastebook cannot open the notes',
  newerData: (found, known) => `These notes were written by a newer Wastebook (data version ${found}); this one knows up to ${known}. Nothing was changed.`,
  upgradeFailed: (to, from, why) => `Upgrading the notes to data version ${to} failed and was rolled back; they are still at version ${from}: ${why}`,
  dataAt: (path) => `Notes: ${path}`,
};

/** Keys as they are written on this system: ⌘⇧P on a Mac, Ctrl+Shift+P elsewhere. */
export const keysFor = (words: string, mac: boolean): string =>
  (mac ? words : words.replaceAll('⌘', 'Ctrl+').replaceAll('⇧', 'Shift+').replaceAll('⌥', 'Alt+').replaceAll('↩', 'Enter'));
const spelled = (words: Words, mac: boolean): Words =>
  Object.fromEntries(Object.entries(words).map(([k, v]) => [k, typeof v === 'string' ? keysFor(v, mac) : v])) as Words;
/** The words in both languages, as this system writes its keys. */
export const wordsFor = (mac: boolean): Record<Lang, Words> => ({ zh: spelled(zh, mac), en: spelled(en, mac) });
export const WORDS: Record<Lang, Words> = wordsFor(true);

/** The language for a computer whose languages these are, first first ('zh-Hans-SG', 'en-SG'): Chinese if it is Chinese, else English. */
export const langOf = (languages: readonly string[]): Lang => (/^zh\b/i.test(languages[0] ?? '') ? 'zh' : 'en');
