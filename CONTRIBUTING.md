# 参与说明

这是个人维护的项目，会尽量回复，但不保证响应时间。

## 报告问题与提建议

直接[提 issue](https://github.com/milesradford99/wastebook/issues/new/choose)，中英文均可。

> [!CAUTION]
> issue 是公开的。贴截图或日志之前，请先确认里面没有你的私人笔记。

提功能建议前，可以先看一下[永远不做的事](docs/design/brief.md#永远不做的事)：文件夹、手动标签、弹窗提醒、AI 修改用户原文、目标与任务树，这几类特性不会加入。

安全问题不要开公开 issue，请按[安全说明](SECURITY.md)私下报告。

## 提交代码

动手前建议先提个 issue 沟通一下，避免白费功夫。本项目采用 [AGPL-3.0](LICENSE) 协议。

开发环境需要 Node.js 24 及以上版本：

```bash
npm install
npm run dev
```

修改渲染进程（页面）会自动热更新；修改主进程代码需要重启应用。开发模式默认使用 `.local/dev.db`，与你的日常笔记完全隔离。

`npm run demo` 会加载一份示例笔记（`packages/desktop/demo-notes.ts`），README 中的截图就是用它生成的。

提交前请运行：

```bash
npm run check
```

它会看你改了什么，再决定跑什么：只改文档就查链接，改了代码就跑类型检查和普通测试（约 40 秒）。真窗口测试比较慢，开 PR 后由 CI 跑，以 CI 的结果为准。

`npm install` 会顺便打开一个 git 钩子：提交里如果有像密钥的内容，会拦下来，并告诉你在哪个文件的哪一行。

### 动手前建议先读

- [工作原理](docs/architecture.md)：代码结构和五条核心约束。
- [AGENTS.md](AGENTS.md)：仓库内的开发规范（人和 AI 共同遵守）。
- [`.claude/rules/`](.claude/rules/)：改哪个模块，先读对应区域的规则文件。

### PR 规范

- 一个 PR 只解决一件事。
- 界面上的字都在 `packages/desktop/src/words.ts`，中文和英文一起加。
- 写清楚改动前后的对比；涉及界面变化的，请附浅色和深色截图。
- 修复 bug 尽量附带一个回归测试（修复前失败、修复后通过）。
