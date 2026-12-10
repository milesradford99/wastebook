# 工作原理

想改代码，从这里看起。每个决定的来龙去脉在 [ADR](adr/) 里，各处的细规矩在 [`.claude/rules/`](../.claude/rules/) 里。

## 全貌

```mermaid
flowchart TB
  subgraph app["Wastebook.app（Electron）"]
    page["页面<br/>Tiptap，关在沙箱里"] <-->|"preload：固定的几个调用"| main["主进程"]
  end
  agent["Claude Code"] -->|"读笔记，交面板"| wb["wb 命令行"]
  you["你的终端"] --> wb
  main --> core["@wastebook/core<br/>数据的规矩都在这里"]
  wb --> core
  core --> db[("wastebook.db<br/>SQLite")]
  main --> files["files/ 图片"]
```

| 包 | 是什么 | 用了什么 |
|---|---|---|
| [`packages/core`](../packages/core) | 存储，和保护数据的规矩。不知道有窗口 | Node 自带的 `node:sqlite`，没有别的依赖 |
| [`packages/cli`](../packages/cli) | `wb` 命令行，也是 agent 唯一的入口 | core |
| [`packages/desktop`](../packages/desktop) | 窗口 | Electron、Tiptap、Vite |

TypeScript 由 Node 直接跑，不编译。

## 数据分两半

```mermaid
flowchart LR
  subgraph yours["你的：流水账"]
    blocks["blocks 块"]
    ops["ops 操作日志"]
  end
  subgraph ai["AI 的：面板"]
    versions["versions 每一版"]
    items["items 事项"]
    ib["item_blocks 事项挂的块"]
  end
  yours -->|整理| ai
```

**左边只有你的话。** 你写的、勾的、在面板上按的，都是块。

**右边删了也能重来。** 面板全是从左边整理出来的。你在面板上按"办完了"，写下的是左边的一块，所以面板怎么重做都不会丢。

见 [ADR 0001](adr/0001-data-model.md)、[ADR 0004](adr/0004-items-and-panel.md)。

## 五条不能破的规矩

| 规矩 | 为什么 | 谁守着 |
|---|---|---|
| 每次改块，先在操作日志记一笔 | 同步、撤销、"AI 只读新写的"都靠它 | 数据库触发器，绕过 `Store` 写不进去 |
| 改之前报上读到的版本号，对不上就拒绝 | 两处同时改一块，谁也不悄悄盖掉谁 | `Store` 报 `ConflictError` |
| 表结构只能往后加，升级前先备份 | 有人每天在用真实数据 | `test/upgrade.test.ts` |
| 页面碰不到数据库，也碰不到 Node | 网页代码出了问题，伤不到数据 | 沙箱、CSP、窗口测试 |
| 整理不能推翻你的回应 | 你的话说了算 | `checkReview`，交面板时检查 |

## 一次整理怎么走

```mermaid
sequenceDiagram
  participant A as Claude Code
  participant W as wb
  participant D as wastebook.db
  A->>W: wb review
  W->>D: 面板最新一版，和它之后改过的块
  W-->>A: 要读的全部内容，在第几版上改
  A->>W: wb review check（试一下，什么都不写）
  W-->>A: 哪里不对
  A->>W: wb review done
  W->>D: 一次写成新的一版
  Note over W,D: 期间有了更新的一版，就拒绝
```

读到的每一块都要有交代：算在哪件事项上，或者写明无关。漏一块就不收，因为以后的整理不会再读它。

每一版写下就不改。退回上一版，是把旧内容再写成新的一版。

## 长页面为什么不慢

窗口不装整页，只装屏幕上下各几屏。往上滚到边，按行再读 100 行，离得远的拿掉。见 [ADR 0002](adr/0002-editor-architecture.md)。

## 测试

```bash
npm run typecheck
npm test
```

窗口测试会打开一个隐藏的真窗口，像人一样点和打字。CI 没有屏幕，跳过它们，所以提交前要在本机跑。
