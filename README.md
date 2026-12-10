<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook · 流水账

**只有一页，什么事都往里写。还没办完的，AI 替你记着。**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-only-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[安装](#安装) · [使用手册](docs/guide.md) · [工作原理](docs/architecture.md) · [更新记录](CHANGELOG.md) · [English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wastebook-dark.png">
  <img src="docs/assets/wastebook-light.png" width="820" alt="Wastebook 的窗口：上面是面板，列着给老王报价、回房东续租这几件还没办完的事；下面是今天的流水账。">
</picture>

<sub>下面是你写的，上面是 AI 从里面理出来的。图里的事都是编的。</sub>

</div>

## 为什么做它

记笔记常常卡在两头：写之前要想放哪个文件夹、打什么标签，想着想着就不写了；写完再也不翻，跟没写一样。

旧时商铺有一种账本叫流水账（waste book）：一天里的事先按时间记下来，不分类，之后再过到正式的账上。Wastebook 照着做，你只管记，**过账交给 AI**。

## 怎么用

```mermaid
flowchart LR
  A["① 写<br/>想到什么写什么"] --> B["② 整理<br/>Claude Code 来做"]
  B --> C["③ 面板<br/>要办的、在等别人的"]
  C -->|"按一下：办完了、晚点办、不办了"| A
```

1. **写。** 打开就在页面最下面，接着往下写。没有文件夹，也没有标签。
2. **整理。** 在 Claude Code 里说一句"整理一下"，它读你新写的，理出要办的事和在等别人回的事，放上面板。每件都挂着你的原话。
3. **表态。** 在面板上按一下：办完了、晚点办、不办了。它认错了，就按"非事项"。你按的也记进流水账，下次整理照着来。

## 有什么

- **写起来顺手。** 能缩进、折叠、拖动；Markdown 记号直接变样式；`/` 选块的种类，`((` 引用旧的一块，`⌘K` 搜全部，图片直接粘贴。
- **写多了也不慢。** 窗口只装屏幕上下那一段，其余的滚到了再读。
- **你说了算。** 你按过"办完了"的事，之后的整理不能改回来，除非你自己又写到它。整理乱了，可以退回上一版面板。
- **整理不费钱。** 每次只读上次之后新写的。拿模拟的一年笔记量过：全读一遍是 77 万字，隔天整理一次约 9,600 字。
- **数据在你手里。** 一个 SQLite 文件，不用注册，App 自己不联网。
- **六套主题**，各有浅色和深色：Notion、Bear、Craft、Things、Logseq、备忘录。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/themes-dark.png">
  <img src="docs/assets/themes-light.png" width="820" alt="同一页笔记的六套主题">
</picture>
</div>

## 安装

需要 macOS 和 [Node.js](https://nodejs.org/) 24 或更高。还没有现成的安装包，要自己打一个：

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

把 `packages/desktop/dist/Wastebook.app` 拖进"应用程序"。

只想先看看，不打包：

```bash
npm run demo
```

它打开一份编好的笔记，关掉窗口就删。

### 接上 Claude Code

在 App 里打开设置（`⌘,`），在 Claude Code 那一栏按"安装"。之后在 Claude Code 里说"整理一下"就行。

> [!IMPORTANT]
> 整理时，Claude Code 会把它读到的笔记发给它用的模型。不接 Claude Code，笔记不会离开你的电脑。

## 你的数据

- 都在 `~/Library/Application Support/Wastebook/` 里：`wastebook.db` 是文字，`files/` 是图片。
- **升级**：新版本原地升级，升级前自动备份到 `backups/`，失败就整个撤回。
- **备份**：先关掉 App，再复制整个文件夹。
- **别放进 iCloud 或网盘**：正在写的数据库被同步，可能会坏。

## 适不适合你

适合：同时推着好几件事、还给几个 AI 派了活，需要一个地方把脑子倒空的人。

不适合：

- 想搭知识库、整理成体系：[Obsidian](https://obsidian.md)、[Logseq](https://logseq.com) 更合适。
- 要在手机上或几台设备上用：还没有同步。
- 用 Windows 或 Linux：现在只打包 macOS 版。

## 做到哪了

0.18.5。作者每天在用，但还早，界面只有中文。

- **能用了**：编辑器、搜索、引用、图片、主题；面板和表态；给 AI 用的命令行 `wb`。
- **接下来**：整理得更准；每天挑出该想起的几件；App 自己整理，不用你开口。
- **以后**：多设备同步、手机端。

每一步做了什么、为什么这样做，都在[里程碑](docs/milestones.md)和[建造日志](docs/README.md#建造日志)里。

## 参与

遇到问题或有想法，[开一个 issue](https://github.com/milesradford99/wastebook/issues/new/choose)。想改代码，先看[参与说明](CONTRIBUTING.md)。

## 许可证

[AGPL-3.0](LICENSE)：随便用、随便改。把改过的发给别人，或者放到网上给别人用，就要把改过的代码也公开。
