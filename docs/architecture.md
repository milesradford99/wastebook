# 工作原理

如果你想修改代码，建议从这里看起。关键设计的来龙去脉记在 [ADR](adr/) 里，各模块的具体约定在 [`.claude/rules/`](../.claude/rules/)。

## 整体结构

```mermaid
flowchart TB
  subgraph app["Wastebook.app（Electron）"]
    page["渲染进程<br/>Tiptap，沙箱隔离"] <-->|"preload：固定接口"| main["主进程"]
  end
  agent["Claude Code"] -->|"读笔记、提交面板"| wb["wb 命令行"]
  you["你的终端"] --> wb
  main --> core["@wastebook/core<br/>存储与数据约束"]
  wb --> core
  core --> db[("wastebook.db<br/>SQLite")]
  main --> files["files/ 图片目录"]
```

| 包 | 职责 | 主要依赖 |
|---|---|---|
| [`packages/core`](../packages/core) | 数据存储与核心约束，不依赖桌面端 | Node 内置 `node:sqlite`，无其他第三方依赖 |
| [`packages/cli`](../packages/cli) | `wb` 命令行，也是 agent 读写数据的唯一入口 | core |
| [`packages/desktop`](../packages/desktop) | 桌面窗口与编辑器界面 | Electron、Tiptap、Vite |

Node 直接运行 TypeScript，无需编译步骤。

## 数据分两类

```mermaid
flowchart LR
  subgraph yours["你的数据：流水账"]
    blocks["blocks（块）"]
    ops["ops（操作日志）"]
  end
  subgraph ai["AI 的产出：面板"]
    versions["versions（面板版本）"]
    items["items（事项）"]
    ib["item_blocks（事项关联的块）"]
  end
  yours -->|整理| ai
```

**左边只存你的原始记录。** 你写的文字、勾选的待办、在面板上的每次表态，全都是块。

**右边是派生视图，删了也能重算。** 面板内容完全从左边整理得出。因为你在面板上点“办完了”时写入的是左边的一块，所以无论面板怎么重做，你的决定都不会丢。

详见 [ADR 0001](adr/0001-data-model.md) 和 [ADR 0004](adr/0004-items-and-panel.md)。

## 五条核心约束

| 约束 | 原因 | 保障方式 |
|---|---|---|
| 每次修改块，必须先记一笔操作日志 | 同步、撤销和增量整理都依赖它 | 数据库触发器拦截，绕过 `Store` 无法直接写入 |
| 修改时携带读取时的版本号，不匹配则拒绝 | 多端同时改同一块时，避免静默覆盖 | `Store` 抛出 `ConflictError` |
| Schema 只允许向后追加迁移，升级前自动备份 | 保护真实日常数据 | `test/upgrade.test.ts` |
| 渲染进程碰不到数据库，也碰不到 Node | 前端代码出错不会波及本地数据 | Electron 沙箱、CSP、窗口测试 |
| AI 整理不能推翻用户最新的表态 | 以用户的判断为准 | `checkReview` 在提交面板时校验 |

操作日志只追加，有一个例外：**永久删除**。块留下一个没有字的空壳，日志、搜索和引用里的字一起清空，再把数据文件重写一遍。触发器只放行“有字变没字”。详见 [ADR 0008](adr/0008-erase.md)。

## 一次整理的流程

```mermaid
sequenceDiagram
  participant A as Claude Code
  participant W as wb
  participant D as wastebook.db
  A->>W: wb review
  W->>D: 读取最新一版面板，以及之后变动过的块
  W-->>A: 返回待整理内容与基准版本号
  A->>W: wb review check（预检，不写入）
  W-->>A: 返回校验错误（如有）
  A->>W: wb review done
  W->>D: 在单次事务中写入新版本
  Note over W,D: 若期间已有更新版本，直接拒绝
```

读到的每一块都必须有归属：挂到某件事项下，或者明确标为无关。只要漏掉一块就会被拒收，因为后续整理不会再重复读取它。

面板版本一旦写入就不可修改。回退到上一版，实质上是把旧版本的内容重新写入成一个新的版本。

## 长页面为什么不卡

编辑器不加载整页，只保留视口上下附近几屏的内容。向上滚动接近边界时再按需读取 100 行，同时卸载离视口较远的块。详见 [ADR 0002](adr/0002-editor-architecture.md)。

## 运行测试

```bash
npm run check
```

它看改了哪些文件，再决定跑什么。窗口测试会拉起一个真实窗口模拟点击和输入，不在其中：CI 在虚拟屏上跑它（`window` 那一项），以 CI 的结果为准；要在本机全跑，用 `npm run test:window`。
