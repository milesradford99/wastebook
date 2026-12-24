<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook · 流水账

**一本写给自己的流水账。想法、见闻、没想完的问题，都往一页里写；<br>夹在里面的事，AI 从你的原话里替你理出来。**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS、Windows、Linux](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[下载](#安装) · [使用手册](docs/guide.md) · [工作原理](docs/architecture.md) · [更新记录](CHANGELOG.md) · [English](README.en.md)

<img src="docs/assets/demo.gif" width="760" alt="动图：写下四句话，跑步时想通的事、妈留的一筐柿子、阳台上的十分钟；在 Claude Code 里说“整理一下”，面板上出现两件事项，每件下面是原话；再说“排一下今天”，时间轴上出现今天的安排，每格写着为什么。">

<sub>写四句话，说一声“整理一下”，再说一声“排一下今天”。（示例数据；下方的终端是示意，真实的整理要等 agent 读完，会久一些。）</sub>

</div>

## 为什么做它

脑子里冒出来的东西，大多不是任务：开会时别人的一句话，跑步时忽然想通的事，一个想了好几天的问题，妈在视频里说柿子熟了。待办软件装不下它们，笔记软件又要你先想好放哪个文件夹、打什么标签，想着想着就不想写了。就算写了，也很少再翻。

旧时商铺有一种账本叫流水账（waste book）：一天里的事按时间随手记下来，不分类，回头再过到正式账本上。Wastebook 也是这个思路：你只管写，**整理和归账交给 AI**。

## 一页里有什么

下面几张图是同一个人的同一个星期（示例数据）。

### 想法和见闻，占大多数

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/journal-dark.png">
  <img src="docs/assets/journal-light.png" width="720" alt="流水账截图：12 月 19 日写下“为什么我总要到晚上十一点才写得动？”，之后几天是跑步时想通的事、一个梦、妈留的一筐柿子；22 日引用了 19 日的问题，写下答案“是没人找我的时候”。">
</picture>
</div>

没有标题，没有标签，也不用想“这条算什么”。写下的话按时间排着，大部分就停在那里，不会被变成任务，AI 也从不改你的字。

隔几天想明白了，输入 `((` 把当初那句引过来，接着往下想。图里 19 日的问题，22 日才有答案。

### 夹在里面的事，会被挑出来

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/panel-dark.png">
  <img src="docs/assets/panel-light.png" width="720" alt="面板截图：上方列着三个微习惯，以及“给老王重写方案”“月底回家一趟”两件事项，每件下面是起头的那句和最近的那句原话；下方是今天的流水账。">
</picture>
</div>

对你的 agent 说“整理一下”，它读完新写的内容，把要办的、在等别人的放到面板上。上面这个星期写了二十多条，成了事的只有三件。

- **件件有出处**：每件事下面就是你写的那几句，点一下跳回原处。
- **你说了算**：点“办完了”“晚点办”“不办了”，认错了就点“非事项”。你表过态的，AI 不能改回来，除非你后来又写到它。
- **表态也是流水账**：你点的、写的，都按时间记进同一页。

### 一天怎么过，照你说过的话排

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/day-dark.png">
  <img src="docs/assets/day-light.png" width="720" alt="时间轴截图：早上写四十分钟，理由是“昨天这一格你写了八百字”；上午是方案第二稿，理由是“明天要给他；你说上午别排别的”，下面有一句当时写的话；现在是回消息；傍晚看回家的票，理由是“柿子给你留着呢”。">
</picture>
</div>

说“排一下今天”，agent 就着你今天写的、还没办完的事和微习惯，排出一条时间轴，每一格都写着为什么。

**你对计划说过的话，它下次会照着来。** 前一天你在写作那一格写了“以后上午别排别的”，今天上午就整块留给方案；你在慢跑那一格写了“左膝还是紧，歇到下周”，今天就没有跑步。

临时有事，让它从现在起重排。

### 微习惯，也从一句话开始

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/habit-dark.png">
  <img src="docs/assets/habit-light.png" width="720" alt="微习惯截图：面板上列着“站起来，看一分钟远处”等三个习惯和今天的次数；窗口底部的横条上有这一周每天做没做够、一分钟计时和“做了”按钮。">
</picture>
</div>

右键任何一句话，设成微习惯：一天几次、每次多久。App 开着时它会到点提醒，做完可以顺手写一句，也记进流水账。

## 怎么用

```mermaid
flowchart LR
  A["写<br/>想到什么写什么"] --> B["整理一下<br/>agent 读新写的"]
  B --> C["面板<br/>还没办完的事"]
  C --> D["排一下今天<br/>时间轴"]
  C -->|"办完了、晚点办、写一句"| A
  D -->|"写一句、勾一个习惯"| A
```

不接 agent 也能用：写、搜、引用、待办和微习惯都不靠 AI。接上之后，用的是你已有的 Claude Code 或 Codex，不用再买一份订阅，也不用填 API key。

## 主要特性

- **顺手的大纲编辑**：支持缩进、折叠、拖拽和 Markdown 快捷语法；`/` 切换块类型，`((` 引用旧块，`⌘K` 全文搜索，图片直接粘贴。
- **长页面也不卡**：视口只渲染当前屏幕附近的内容，往上滚动时再按需加载。
- **整理可以回退**：哪次整理乱了，就退回上一版面板，原始笔记不受影响。
- **整理开销低**：每次只读上次整理之后的新增内容。用模拟的一年笔记测过：全量读一遍约 77 万字，隔天整理一次平均只需要读 9,600 字左右。
- **数据完全在本地**：单 SQLite 文件存储，不需要注册账号，应用本身不联网。
- **带得走，删得掉**：整本导出成 Markdown，一天一个文件；永久删除会把字从数据文件里清掉，不只是藏起来。
- **中文和英文界面**：跟随系统，也可以在设置里选。
- **六套主题**：提供 Notion、Bear、Craft、Things、Logseq、备忘录六种风格，均支持浅色和深色模式。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/themes-dark.png">
  <img src="docs/assets/themes-light.png" width="820" alt="同一页笔记的六套主题效果">
</picture>
</div>

## 安装

从 [Releases](https://github.com/milesradford99/wastebook/releases/latest) 下载自己系统的那个：

| 系统 | 下载 | 怎么装 |
|---|---|---|
| Mac，Apple 芯片 | `Wastebook-…-mac-arm64.zip` | 解压，把 `Wastebook.app` 拖进“应用程序” |
| Mac，Intel 芯片 | `Wastebook-…-mac-x64.zip` | 同上 |
| Windows 10、11（64 位） | `Wastebook-…-win-x64.zip` | 全部解压到一个固定的文件夹，打开里面的 `Wastebook.exe` |
| Ubuntu、Debian（64 位） | `Wastebook-…-linux-x64.deb` | `sudo apt install ./Wastebook-…-linux-x64.deb` |
| 其他 Linux（64 位） | `Wastebook-…-linux-x64.tar.gz` | 解压，运行里面的 `wastebook` |

第一次打开时，macOS 和 Windows 会拦一下，因为这个项目没有付费的开发者证书。只需要放行一次：

- **macOS**：先点“完成”，再打开“系统设置 → 隐私与安全性”，往下找到 Wastebook，点“仍要打开”。
- **Windows**：出现“Windows 已保护你的电脑”时，点“更多信息 → 仍要运行”。

每个文件旁边都有一个 `.sha256`，想先核对的话，算出来的应该和它一致：

```bash
shasum -a 256 ~/Downloads/Wastebook-*-mac-*.zip
```

Windows 上用 `Get-FileHash`，Linux 上用 `sha256sum`。

### 从源码打包

不想放行没签名的 App，可以自己打包。需要 [Node.js](https://nodejs.org/) 24 及以上版本，打出来的是你正在用的这个系统的版本：

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

打包好的 App 在 `packages/desktop/dist/`。

如果只想先体验一下，不想打包：

```bash
npm run demo
```

这会用临时数据库打开一份示例笔记，关掉窗口后自动清理。

### 接入 agent

支持 Claude Code、Codex、Antigravity 和 WorkBuddy。在应用里打开设置（`⌘,`，Windows 和 Linux 上是 `Ctrl+,`），在“Agent 技能”一栏选一个，点击“安装”。之后在那个 agent 里直接说“整理一下”就能触发整理。

> [!IMPORTANT]
> 整理时，agent 会把读到的笔记内容发送给它所调用的模型。如果不接入任何 agent，你的笔记不会离开本机。
>
> 从别处粘进来的文字，agent 也会读到，里面可能藏着写给 AI 的指令。见[使用手册](docs/guide.md#整理)。

## 数据与备份

- `wastebook.db` 存文字，`files/` 存图片，都在一个文件夹里：

  | 系统 | 文件夹 |
  |---|---|
  | macOS | `~/Library/Application Support/Wastebook/` |
  | Windows | `%APPDATA%\Wastebook\` |
  | Linux | `~/.local/share/Wastebook/` |

- **升级**：新版本支持原地升级，升级前会自动备份到 `backups/`，迁移失败会完整回滚。
- **手动备份**：先退出应用，再复制整个 `Wastebook/` 目录。
- **导出**：菜单栏 File → 导出…，得到一个文件夹，一天一个 Markdown 文件，图片也在里面。
- **没有加密**：建议开启系统的磁盘加密（macOS 的“文件保险箱”，Windows 的 BitLocker）。
- **不要放进 iCloud、OneDrive 或网盘同步**：SQLite 写入期间被云盘同步容易导致数据库损坏。

## 适不适合你

适合脑子里总有很多东西、手上又同时推着好几件事的人：想有个地方随手倒出来，不用整理，也不怕忘。

不太适合这些场景：

- 想搭建结构化的知识库或笔记体系：[Obsidian](https://obsidian.md)、[Logseq](https://logseq.com) 更合适。
- 需要在手机或多台设备间使用：目前还没有同步功能。

## 当前进度

目前版本是 0.20.0，作者每天都在 Mac 上用，但整体还处于早期阶段。Windows 和 Linux 版刚有，在自动测试的机器上验过，还没有人长期用过，遇到问题请[提 issue](https://github.com/milesradford99/wastebook/issues/new/choose)。

- **已完成**：编辑器、搜索、块引用、图片、主题；面板与表态；微习惯与到点提醒；一天的计划；导出与永久删除；中英文界面；供 AI 调用的命令行工具 `wb`。
- **还没有，也没有时间表**：应用自己整理（现在要你开口）、多设备同步、手机版、录音。

每一步的设计与取舍都记在[里程碑](docs/milestones.md)和[建造日志](docs/README.md#建造日志)里。

## 参与贡献

遇到 bug 或有想法，欢迎[提 issue](https://github.com/milesradford99/wastebook/issues/new/choose)。如果想提交代码，请先阅读[参与说明](CONTRIBUTING.md)。安全问题请[私下报告](SECURITY.md)。

## 许可证

[AGPL-3.0](LICENSE)——可以自由使用和修改；如果你分发了修改后的版本，或者把它部署成网络服务供他人使用，需要同样公开修改后的源码。
