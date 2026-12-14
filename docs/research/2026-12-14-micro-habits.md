# 调研：微习惯

2026-12-14。只做了调研，没有改代码。依据：dayofflow 仓库（`hub/src/domain/habits.ts`、`engine.ts`、`store.ts`，Mac 端 `FocusViews.swift`、`NowScreen.swift`、`SettingsView.swift`）、dayofflow 本机数据库的一份拷贝（只读）、你在 Wastebook 里的笔记（`wb` 只读）、本仓库的 brief、ADR 0004、`docs/milestones.md`、`.claude/rules/core.md`，以及文末的外部资料。

## 结论

- **dayofflow 的微习惯"做得成"，是因为它挂在番茄钟上**：每做完两个番茄或切换任务，整屏换成一个微习惯，你几乎每次都做了（40 次里 38 次）。可你自己主动点开做的只有 1 次。番茄钟一少（12 月初），微习惯也跟着停了，12-05 以后一次都没有。
- **研究说的是同一件事**：提醒能让人"做"，但会让人依赖提醒，习惯养不成；挂在生活里已有的一个动作后面（"倒完咖啡就……"），才会变成自动的。
- **Wastebook 没有"切换任务"这个时刻**，也定了不弹窗。所以照搬 dayofflow 不行。建议：微习惯是你写在流水账里的一块，**你自己生活里的某个动作**负责提醒你；App 只在它自己的几个时刻（按了"办完了"、专注结束、早上第一次打开）在窗口里轻轻提一行，不弹系统窗；做了点一下，记成流水账里的一块。
- **顺带补上一个现在就有的缺口**：「以后每天坚持发抖音图文」已经被整理成了一件事项（d38b70）。事项会结束，每天要做的事不会结束，第 27 步每周问"办完了还是放下"对它是错的问题。微习惯是它该去的地方。

---

## 一、dayofflow 怎么做的

| 部分 | 做法 |
|---|---|
| 有哪些 | 一张 `habits` 表：名字、做多久（秒）、每天几次、条件（如"仅在家"）、权重、开关。默认六个：提肛 30 次、吊单杠、深蹲 15 个、远眺、喝水、深呼吸 |
| 什么时候出现 | 切换任务时一定出现；连着做完 N 个番茄（默认 2）也出现。整个主界面换成微习惯这一屏，不做完或跳过回不去 |
| 出哪一个 | 纯规则，不调模型：条件满足的；今天还没做够次数的优先；不和上一个重复；"还差几次 × 权重"最大的 |
| 做的时候 | 一个大标题、"今天 2/3"、可选的倒计时、"再加 1 分钟"、做完了 / 这次跳过 |
| 记下 | 另一张 `habit_logs` 表：哪个、什么时候、做了还是跳过 |
| 看进度 | 统计页"今日微习惯"一排进度条；主界面角上一个按钮，随时挑一个做，做完回到刚才 |

你实际用下来（dayofflow 本机数据，2026-11-20 到 12-05）：

```
日期    11-20 21 22 23 24 26 27 30 12-01 05  │ 之后
做了       3  7  8  4  5  4  1  4  1   1   │  0
专注记录  12 17 25 13 15  9  4 10  2   0   │
```

- 40 次出现，38 次做了，2 次跳过：**出现了你几乎都做**。
- 自己从角上的按钮点开做的：1 次（11-24）。**没被提起时你几乎不做**。
- 番茄钟用得越少，微习惯越少，两条线一起掉到零。brief 里写的 dayofflow 的教训（专注次数从约 10 次降到 0，弹幕 336 次点开 2 次）同样适用在这里。
- 你自己加了一个"打扫卫生"（做了 12 次）；默认的深蹲、深呼吸一次没做过。默认那六个不一定是你的。

## 二、外面怎么说

| 来源 | 说了什么 | 对我们意味着什么 |
|---|---|---|
| Stawarz 等，CHI 2015：4 周实验 + 115 个习惯 App | 定时提醒让人做得更勤，但**妨碍习惯养成**；挂在一个已有动作后面的提示让行为变自动；鼓励的话没效果。115 个 App 几乎都只有打卡和定时提醒 | 和你在 dayofflow 的数据一模一样：提了就做，不提不做。要的是挂在生活里的动作上，不是 App 定时叫 |
| Gollwitzer & Sheeran 2006，94 项研究 | "在 X 时，我就做 Y"这种写法，比只说"我要做 Y"做成的多不少（d = 0.65） | 一个微习惯值得带一句"在什么之后"，可写可不写 |
| BJ Fogg《Tiny Habits》 | 配方："在我 [已有动作] 之后，我就 [很小的动作]"，做完马上给自己一个好感觉。动作要小到 30 秒内 | 和 dayofflow 的"提肛 30 次""远眺 20 秒"一个思路。"好感觉"由你自己给，页面上不写夸奖的话（AGENTS.md） |
| Lally 等 2010，96 人 12 周 | 变成自动平均要 66 天，18 到 254 天不等；**漏一天几乎没影响**，经常漏才不行 | 不要"连续 N 天"清零这种设计 |
| Silverman & Barasch 2023，7 项研究 | 记录上的连续被打断，人会更容易放弃这件事，哪怕实际做的一样多；能"补上"的话影响变小 | 不显示连续天数；只显示做过的格子，漏的格子就空着，不标红 |
| Albulescu 等 2022，微休息的荟萃分析 | 10 分钟以内的休息让人更有精神、更不累（效果小但稳）；对工作表现整体没显著帮助 | 微习惯当"喘口气"有用，别承诺它让你干活更快 |
| Loop Habit Tracker（开源） | 不数连续天数，算一个"习惯强度"：最近做的权重大，漏几天降一点，不清零 | 想要一个数时，用这种 |
| Atoms（James Clear 的 App） | 漏一天、第二天回来，连续就不断；漏了给一个"别漏第二次"的建议 | 同上：原谅漏一次 |
| Obsidian 的习惯插件（Streakwise、Heatmap Tracker 等） | 习惯记在每天的日记里，插件读出来画成一年的格子 | 和 Wastebook "一切在流水账里"一个路子：记录在笔记里，格子是算出来的 |

## 三、放进 Wastebook 有三处对不上

1. **没有"切换任务"这个时刻。** dayofflow 有一张卡、一个计时、一次切换，微习惯插在中间。Wastebook 是一直往下写，没有段落之间的停顿。能当时刻的只有：早上第一次打开、在事项上按"办完了"、以后的"从当前块开始专注"结束（你 12-14 记的事项 7a4eea）。
2. **你的笔记写的是"弹窗"，brief 写的是"永远不弹窗"。** 你 12-13 记了一句"加上微习惯弹窗和管理，养成良好生活习惯"（事项 c5d116 下面）。brief 里"永远不做：弹窗、弹幕这类打扰"，依据就是 dayofflow 的弹幕。上面的数据和研究都站在 brief 这边：弹出来你会做，但养不成。这一条要你定（见第六节）。
3. **事项会结束，习惯不会。** ADR 0004 的事项只有"开着 / 办完了 / 晚点 / 不办了 / 不是事项"。"以后每天坚持发抖音图文"放进去永远开着，第 27 步每周问一次"办完了还是放下"，问的就不对。

## 四、建议的做法

```
你写一块「提肛 30 次」，右键「设成微习惯」；想写的话补一句「在倒完咖啡之后」、每天几次
        │
        ▼
面板最上面一行（你主动看，不推）：
    提肛 1/3 · 喝水 2/4 · 远眺 0/4 · 打扫 0/1
    点一个 = 做了一次
        │
App 自己的几个时刻，窗口里浮一行（不是系统弹窗，不挡页面，10 秒不理就收起）：
    · 在事项上按「办完了」之后
    · 专注结束之后（等"从当前块开始专注"做出来）
    · 每天第一次打开
        │
        ▼
页面底部记一块：提肛 30 次 ✓ 10:42
（同一天挨着的几次，页面上并成一行显示）
        │
        ▼
wb 和 AI 读得到；整理时看到「以后每天……」这种话，在面板上问一句要不要设成微习惯
```

几条细节：

- **记在哪**：设成微习惯的那块、每次做了的那块，都是流水账里的块（ADR 0004："你的一切都在流水账里"）。好处：手机同步不用另做，`wb` 和 AI 不用另学，删掉面板也不丢。要一次迁移、两种新块（新块种类在 `blocks_kind_known` 触发器里，必须迁移）。
- **出哪一个**：照搬 dayofflow 的规则（今天没做够的优先、不和上一个重复），不调模型。
- **看进度**：面板上每个微习惯一排最近 8 周的小格子，做过的填上。不显示连续天数，漏的不标红。
- **页面上的字**：只有名字、次数、✓ 和时间。没有"好了！""坚持住"这类话（AGENTS.md 的规矩；dayofflow 的"好了！"这里不要）。
- **量它有没有用**（brief：每个机制单独量，两周回应率低于 10% 就砍）：记两个数。一是窗口里提了一行之后做了的比例；二是**没被提、你自己点的比例**。真正养成看第二个：dayofflow 里是 40 次里 1 次。第二个数涨起来，才说明在变成习惯。
- **"在家才做"这类条件**：先不做。Mac 上判断不了你在哪；吊单杠这种你自己知道什么时候能做。

## 五、几种做法比较

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 做没做记在哪？ | 流水账里的块（建议） | 另外两张表，像 dayofflow | 你的东西就分成两处了；手机同步、`wb`、AI 都要另外接一遍；违背 ADR 0004 的第一条原则 | 高：记下来的是你的数据，换存法要搬每一条 |
| 微习惯本身是什么？ | 一块你写的字，设成一种新块，带"每天几次""在什么之后" | 一个设置页里的列表 | 设置页里的字不在流水账里，AI 读不到，也搜不到 | 高：同上 |
| 怎么提醒？ | 不弹系统窗，只在 App 自己的几个时刻在窗口里浮一行（建议，要你定） | 系统通知或弹窗（你笔记里写的）；完全不提醒 | 弹窗：数据和研究都说会让你依赖它；完全不提醒：第一周你可能根本想不起来 | 低：提醒只是显示，随时能换、能关 |
| 连着做了几天显示吗？ | 不显示，只显示格子 | 显示连续天数；可补签的连续天数 | 断了就容易整个放弃（Silverman & Barasch） | 低：只是显示 |
| 一天做了几次，页面上怎么不刷屏？ | 每次一块，同一天挨着的并成一行显示 | 每天一块，次数存在块上，点一次改一次 | 手机和 Mac 同时点会冲突，生出冲突副本 | 中：存法定了以后改要迁移 |
| 事项和微习惯怎么分？ | AI 整理时认出"每天要做的"，在面板上问你要不要设成微习惯；你说是才变 | 给事项加一个"重复"状态 | 事项是"有没有交代"，习惯是"今天做没做"，混在一起两边的问题都问不对 | 中：要改 ADR 0004 和整理用的 skill |

## 六、你定了的（2026-12-14）

- 目的是养成习惯：到时候被动地提醒，想做时也能自己做。
- 提醒：到点把 Wastebook 窗口拉到最前面，窗口底部一条占满窗口宽度的横条，一直留到你点。不用系统通知，也不盖在别的 App 上。
- 节奏：App 开着时每隔 30–75 分钟随机一次；其他（时段、锁屏不提醒、越自觉越少）按上面的建议。
- 记在流水账里的块。
- 现在先做 Mac 版，插在手机同步前面。

怎么做写在 [ADR 0006](../adr/0006-micro-habits.md)，步骤是里程碑第七组（第 39–43 步）。上面第四、五节里"不弹系统窗、只在 App 自己的几个时刻浮一行"的建议，被这几条换掉了。

## 资料

- Stawarz, Cox, Blandford. *Beyond Self-Tracking and Reminders: Designing Smartphone Apps That Support Habit Formation*. CHI 2015. [ORCA](https://orca.cardiff.ac.uk/130626)、[Bristol](https://research-information.bris.ac.uk/en/publications/beyond-self-tracking-and-reminders-designing-smartphone-apps-that/)；后续的服药实验：[Frontiers 摘要](https://www.frontiersin.org/10.3389/conf.FPUBH.2016.01.00066/event_abstract)
- Gollwitzer, Sheeran. *Implementation Intentions and Goal Achievement: A Meta-analysis*. 2006. [Konstanz](https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes)
- Lally 等. *How are habits formed*. 2010. [UCL](https://www.ucl.ac.uk/news/2009/aug/how-long-does-it-take-form-habit)、[UCL 博客](https://blogs.ucl.ac.uk/bsh/2012/06/29/busting-the-21-days-habit-formation-myth/.)
- Silverman, Barasch. *On or Off Track: How (Broken) Streaks Affect Consumer Decisions*. JCR 2023. [UD](https://udspace.udel.edu/items/42ce576b-8e1f-429a-8541-e29e48dbcfbb)、[CU Boulder](https://www.colorado.edu/business/faculty-research/2023/04/19/or-track-how-broken-streaks-affect-consumer-decisions)
- Albulescu 等. *"Give me a break!"*. PLOS ONE 2022. [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC9432722/)
- BJ Fogg, Tiny Habits：[Stanford 资料](https://med.stanford.edu/content/dam/sm/ascend/documents/Introduction_%20Tiny%20Habits%20for%20Self%20Compassion,%20Getting%20Started.pdf)、[TED Ideas](https://www.ted.com/ideas/how-you-can-use-the-power-of-celebration-to-make-new-habits-stick/)
- Loop Habit Tracker：[GitHub](https://github.com/iSoron/uhabits)
- Atoms：[官网](https://atoms.jamesclear.com)、[Fortune](https://fortune.com/well/2024/02/14/atomic-habits-james-clear-app-goals-atoms/)
- Obsidian 习惯插件：[Streakwise](https://community.obsidian.md/plugins/streakwise)、[Heatmap Tracker](https://github.com/mokkiebear/heatmap-tracker)
