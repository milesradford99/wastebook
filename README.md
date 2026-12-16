<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook · 流水账

**只有一页，什么都往里写；还没办完的事，AI 替你记着。**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-only-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[安装](#安装) · [使用手册](docs/guide.md) · [工作原理](docs/architecture.md) · [更新记录](CHANGELOG.md) · [English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wastebook-dark.png">
  <img src="docs/assets/wastebook-light.png" width="820" alt="Wastebook 窗口截图：上方是面板，列着给老王报价、回房东续租等未完成的事项；下方是今天的流水账。">
</picture>

<sub>下方是你随手记的流水账，上方是 AI 从中整理出的未完成事项（截图为示例数据）。</sub>

</div>

## 为什么做它

平时记笔记经常卡在两个地方：写之前要纠结放哪个文件夹、打什么标签，想着想着就不想写了；写完之后很少再翻，记了跟没记一样。

旧时商铺有一种账本叫流水账（waste book）：一天里的事按时间随手记下来，不分类，回头再过到正式账本上。Wastebook 也是这个思路——你只管写，**整理和归账交给 AI**。

## 怎么用

```mermaid
flowchart LR
  A["① 写<br/>想到什么写什么"] --> B["② 整理<br/>Claude Code 读新笔记"]
  B --> C["③ 面板<br/>待办与等待回复的事"]
  C -->|"一键表态：办完了、晚点办、不办了"| A
```

1. **直接写**：打开就在页面最底部，接着往下写就行，没有文件夹也没有标签。
2. **让 AI 整理**：在 Claude Code 里说一句“整理一下”，它会读你新写的内容，挑出要办的事和等别人回复的事放到面板上，每件事都关联着你的原话。
3. **快速表态**：在面板上点一下“办完了”“晚点办”或“不办了”；如果 AI 认错了，点“非事项”。这些操作本身也会记进流水账，下次整理会以此为准。

## 主要特性

- **顺手的大纲编辑**：支持缩进、折叠、拖拽和 Markdown 快捷语法；`/` 切换块类型，`((` 引用旧块，`⌘K` 全文搜索，图片直接粘贴。
- **长页面也不卡**：视口只渲染当前屏幕附近的内容，往上滚动时再按需加载。
- **你的表态优先**：你标过“办完了”的事，后续整理不会把它改回来，除非你后面又写到它。如果哪次整理乱了，可以回退到上一版面板。
- **整理开销低**：每次只读上次整理之后的新增内容。用模拟的一年笔记测过：全量读一遍约 77 万字，隔天整理一次平均只需要读 9,600 字左右。
- **数据完全在本地**：单 SQLite 文件存储，不需要注册账号，应用本身不联网。
- **六套主题**：提供 Notion、Bear、Craft、Things、Logseq、备忘录六种风格，均支持浅色和深色模式。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/themes-dark.png">
  <img src="docs/assets/themes-light.png" width="820" alt="同一页笔记的六套主题效果">
</picture>
</div>

## 安装

需要 macOS 和 [Node.js](https://nodejs.org/) 24 及以上版本。目前还没有现成的安装包，需要从源码打包：

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

打包完成后，把 `packages/desktop/dist/Wastebook.app` 拖进“应用程序”即可。

如果只想先体验一下，不想打包：

```bash
npm run demo
```

这会用临时数据库打开一份示例笔记，关掉窗口后自动清理。

### 接入 agent

支持 Claude Code、Codex、Antigravity 和 WorkBuddy。在应用里打开设置（`⌘,`），在“Agent 技能”一栏选一个，点击“安装”。之后在那个 agent 里直接说“整理一下”就能触发整理。

> [!IMPORTANT]
> 整理时，agent 会把读到的笔记内容发送给它所调用的模型。如果不接入任何 agent，你的笔记不会离开本机。

## 数据与备份

- 所有数据都在 `~/Library/Application Support/Wastebook/` 下：`wastebook.db` 存文字，`files/` 存图片。
- **升级**：新版本支持原地升级，升级前会自动备份到 `backups/`，迁移失败会完整回滚。
- **手动备份**：先退出应用，再复制整个 `Wastebook/` 目录。
- **不要放进 iCloud 或网盘同步**：SQLite 写入期间被云盘同步容易导致数据库损坏。

## 适不适合你

适合同时推进好几件事、还给多个 AI 派了活，只想找个地方随手把脑子清空的人。

不太适合这些场景：

- 想搭建结构化的知识库或笔记体系：[Obsidian](https://obsidian.md)、[Logseq](https://logseq.com) 更合适。
- 需要在手机或多台设备间使用：目前还没有同步功能。
- 使用 Windows 或 Linux：目前只打包了 macOS 版。

## 当前进度

目前版本是 0.18.9，作者每天都在用，但整体还处于早期阶段，界面仅支持中文。

- **已完成**：编辑器、搜索、块引用、图片、主题；面板与表态；微习惯与到点提醒；供 AI 调用的命令行工具 `wb`。
- **近期计划**：提升整理准确度；每天主动挑出该想起的几件事；应用内置自动整理，不用手动开口。
- **远期计划**：多设备同步、移动端。

每一步的设计与取舍都记在[里程碑](docs/milestones.md)和[建造日志](docs/README.md#建造日志)里。

## 参与贡献

遇到 bug 或有想法，欢迎[提 issue](https://github.com/milesradford99/wastebook/issues/new/choose)。如果想提交代码，请先阅读[参与说明](CONTRIBUTING.md)。

## 许可证

[AGPL-3.0](LICENSE)——可以自由使用和修改；如果你分发了修改后的版本，或者把它部署成网络服务供他人使用，需要同样公开修改后的源码。
