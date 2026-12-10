# 参与说明

这是一个人的项目，尽力回复，不保证时间。

## 报问题、提想法

[开一个 issue](https://github.com/milesradford99/wastebook/issues/new/choose)，中文英文都行。

> [!CAUTION]
> issue 是公开的。贴截图、日志前，先看看里面有没有你的笔记。

提功能前，先看[永远不做的事](docs/design/brief.md#永远不做的事)：文件夹、手打的标签、弹窗提醒、AI 改你写的字、目标和任务树。这几样不会加。

## 改代码

动手前请先开 issue 说一声，免得白做。项目用 [AGPL-3.0](LICENSE)。

需要 Node.js 24 或更高。

```bash
npm install
npm run dev
```

改了页面，窗口自己刷新；改了主进程，要重开。开发用的数据在 `.local/dev.db`，和你自己的笔记分开。

`npm run demo` 打开的是编的笔记（`packages/desktop/demo-notes.ts`），README 的截图拍的就是它。

提交前跑这两条：

```bash
npm run typecheck
```

```bash
npm test
```

第二条会打开隐藏的窗口，CI 不跑那部分，所以一定要在本机跑。

### 先读什么

- [工作原理](docs/architecture.md)：代码怎么组织，哪五条规矩不能破。
- [AGENTS.md](AGENTS.md)：改代码要守的规矩，人和 AI 都一样。
- [`.claude/rules/`](.claude/rules/)：改哪一块，先读那一块的。

### PR

- 一个 PR 只做一件事。
- 写清楚改之前什么样、改之后什么样。看得见的改动，附浅色和深色的截图。
- 修 bug 带一个测试：改之前失败，改之后通过。
