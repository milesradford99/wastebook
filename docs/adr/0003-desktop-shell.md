# ADR 0003：桌面外壳用 Electron

- 状态：**已批准**（用户，2026-12-06）
- 日期：2026-12-06

## 背景

Mac 是"大脑"：本地 SQLite、操作日志、agent 调用都在 Mac 上跑（ADR 0001）。编辑器是 Web 技术（ADR 0002）。手机端是 PWA，复用同一套 Web 编辑器。

## 决定

桌面端用 Electron（2026-12-06 核对 npm：45.6.1，MIT，由 Electron 官方账号发布）。版本在引入时固定。

- 主进程（Node）：本地存储（`node:sqlite`）、同步、agent 运行时（Claude Agent SDK）、全局快捷键、菜单栏、本地通知。
- 渲染进程：编辑器（Tiptap）。和主进程之间只通过 preload 暴露的窄接口通信。渲染进程不开 Node 集成，开启上下文隔离和沙盒。

## 备选

- **Tauri**：体积和内存小得多，但主进程是 Rust。Agent SDK、`node:sqlite`、dayofflow hub 都是 Node，要另外打包一个 Node 子进程，等于多维护一套运行时。
- **原生 SwiftUI + WKWebView**：dayofflow 的路子。Swift 和 Node 两套代码，而且 hub 仍然要单独的 Node 进程。

## 后果

- 好处：一套语言；直接复用 dayofflow hub 的思路和代码；Agent SDK 原样可用。
- 代价：安装包大（约 100MB 以上），内存占用高；签名和公证等到分发给别人时再处理。
- **怎么撤回**：核心逻辑放在不依赖 Electron 的 `packages/core` 里，换外壳只需重写一层薄薄的壳。

2026-12-24 补：同一套代码也打 Windows、Linux 和 Intel Mac 的包，外壳的选择不变（[第 52 步](../build-log/52-every-platform.md)）。
