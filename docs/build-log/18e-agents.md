# 第 18e 步：技能装给多个 agent

> **验收卡**
>
> 设置（⌘,）最下面一栏改叫"Agent 技能"，一排和"外观"一样的按钮：Claude Code、Codex、Antigravity、WorkBuddy。选一个，下面就是它装了没有、装在哪；按"安装"只装给它一个。
>
> **要你拍板的**：无。
>
> **只有你能验的**：装给 Codex、Antigravity、WorkBuddy 以后，各开一个新对话说"整理一下"，看它找不找得到笔记。安装和链接测过了，在这三个 App 里真说一句没有测。
>
> **值得戳一下**：Codex 默认的沙箱不许碰工作文件夹以外的数据，`wb` 第一次会报"unable to open database file"，它要问你能不能在沙箱外跑。

![选了 Antigravity 的设置](img/18e-agents.png)

## 上一步做不到什么

第 18d 步的"安装"只认 `~/.claude/skills`。Codex、Antigravity、WorkBuddy 不读那里，要用只能自己手动建链接。

## 这次加了什么

每个 agent 有自己的技能文件夹，"安装"在里面放一个叫 `wastebook` 的链接，指向数据旁边的 `skill/`：

| agent | 技能文件夹 | 怎么确认的（2026-12-10，这台电脑上的版本） |
|---|---|---|
| Claude Code | `~/.claude/skills` | 第 18d 步起就在用 |
| Codex | `~/.codex/skills` | codex 0.144.6：在临时文件夹里放一个链接，`codex debug prompt-input` 列出了它 |
| Antigravity | `~/.gemini/config/skills` | 官方文档写的位置；这台电脑上别的技能也是用链接放在那里的，对话里列出了它 |
| WorkBuddy | `~/.workbuddy/skills` | 5.12.3 的代码：扫技能文件夹时跟着链接走 |

四个链接指向同一个 `skill/`，所以给一个 agent 重装，另外几个用的也是新的。

## 测试证据

- `skill.test.ts` 新增两条：每个 agent 的文件夹，不认识的名字拒绝；装一个不会带上另一个，重装一个另一个也变新。
- 真窗口测试：选 Codex、安装、再选回 Claude Code，各显示各的；没装的 Antigravity、WorkBuddy 什么都没多。
- 测试只用临时文件夹，没碰这台电脑上真的技能文件夹。

## 这一步做的决定

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| Codex 装到哪？ | `~/.codex/skills`，只有 Codex 读 | `~/.agents/skills`（Codex 文档现在写的位置） | 那里别的 agent 也可能读，装给一个等于把笔记给了几个；哪些 agent 能读该由你定 | 中：Codex 哪天不读旧位置了就要换，装过的人要重装 |
| 一次装几个？ | 选一个装一个 | 一个按钮全装 | 同上：读了笔记就会发给它背后的模型，要一个一个点头 | 低 |
| 电脑上没有那个 agent 怎么办？ | 照样能装，没有文件夹就建一个 | 先查有没有，没有就不让按 | 每家要一套查法，查错了反而装不上 | 低 |
| 打开设置时先选哪个？ | Claude Code；这次开着 App 时记住上次选的 | 记到设置文件里 | 装好后很少再来 | 低 |
| 这一栏叫什么？ | "Agent 技能" | "Claude Code"（原来的） | 不止它一个了 | 低：一个词 |
