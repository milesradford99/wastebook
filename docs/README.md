# 文档索引

| 主题 | 文档 |
|---|---|
| 怎么使用 | [使用手册](guide.md) |
| 代码结构与数据存储 | [工作原理](architecture.md) |
| 各版本改动 | [更新记录](../CHANGELOG.md) |
| 如何参与 | [参与说明](../CONTRIBUTING.md) |
| 安全问题与已知边界 | [安全说明](../SECURITY.md) |
| 产品定位、目标用户与边界 | [功能简报](design/brief.md) |
| 第 53 步外观方案 | [外观方案](design/53-look.md) |
| 长期方向 | [路线图](roadmap.md) |
| 当前进度 | [里程碑](milestones.md) |

## 架构决策（ADR）

| 文档 | 内容 |
|---|---|
| [ADR 0001](adr/0001-data-model.md) | 数据模型 |
| [ADR 0002](adr/0002-editor-architecture.md) | 编辑器架构 |
| [ADR 0003](adr/0003-desktop-shell.md) | 桌面外壳 |
| [ADR 0004](adr/0004-items-and-panel.md) | 事项、面板与 agent 读写约定 |
| [ADR 0006](adr/0006-micro-habits.md) | 微习惯 |
| [ADR 0007](adr/0007-day-plans.md) | 一天的计划 |
| [ADR 0008](adr/0008-erase.md) | 永久删除 |

## 建造日志

这个项目是一步步迭代出来的，每一步都留了一篇记录：上一步缺什么、这一步加了什么、为什么这样选，以及放弃了哪些方案。

| 阶段 | 日志 |
|---|---|
| **能记下来** | [1 骨架](build-log/01-skeleton.md) · [2 CI](build-log/02-ci.md) · [3 块](build-log/03-blocks.md) · [4 顺序](build-log/04-order-key.md) · [5 操作日志](build-log/05-ops.md) · [6 修改和冲突](build-log/06-edit.md) · [7 删除](build-log/07-delete.md) · [8 嵌套](build-log/08-nesting.md) · [9 搜索](build-log/09-search.md) |
| **能看见** | [10 窗口](build-log/10-window.md) · [11 编辑器](build-log/11-editor.md) · [12 自动保存](build-log/12-autosave.md) · [13 往上加载](build-log/13-load-earlier.md) · [14 滑动窗口](build-log/14-sliding-window.md) · [15a 热更新](build-log/15a-dev-server.md) · [15b 缩进](build-log/15b-indent.md) · [15c 折叠的数据](build-log/15c-fold.md) · [15d 折叠](build-log/15d-fold-ui.md) · [15e 拖动](build-log/15e-drag.md) · [16a 换行](build-log/16a-line-breaks.md) · [16b 粘贴](build-log/16b-paste-outline.md) · [16c 标题和待办](build-log/16c-kinds.md) · [16d 加粗等](build-log/16d-inline-marks.md) · [16e 格式条](build-log/16e-format-bar.md) · [17 链接和引用](build-log/17-links-refs.md) · [18 搜索框](build-log/18-search.md) · [18b 打包](build-log/18b-package.md) · [18c 主题和图片](build-log/18c-look-settings-images.md) · [18d 给 agent 的命令行](build-log/18d-agent-wb.md) · [18e 装给多个 agent](build-log/18e-agents.md) |
| **能想起来** | [19 面板的数据](build-log/19-schema.md) · [20 交一版面板](build-log/20-review.md) · [21 只读新写的](build-log/21-review-bundle.md) · [22 面板](build-log/22-panel.md) · [23 回应](build-log/23-respond.md) · [24–25 评论和纠正](build-log/24-25-ties.md) · [25b 显示得紧一点](build-log/25b-shown.md) · [25c 空块留着](build-log/25c-empty-blocks.md) |
| **微习惯** | [39 存法](build-log/39-habits-store.md) · [40 页面上](build-log/40-habits-page.md) · [40b 面板上](build-log/40b-habits-panel.md) · [41 底部横条](build-log/41-habit-bar.md) · [42 到点提醒](build-log/42-nudges.md) |
| **一天的计划** | [44 存法](build-log/44-plan-store.md) · [45 交一版计划](build-log/45-plan-hand-in.md) · [46 给 agent 的上下文](build-log/46-plan-context.md) · [47 时间轴](build-log/47-timeline.md) · [48 写一句](build-log/48-say-on-plan.md) · [49 提醒静默](build-log/49-plan-quiet.md) |
| **给别人用** | [50 永久删除和导出](build-log/50-erase-export.md) · [51 英文界面](build-log/51-english.md) · [52 所有平台](build-log/52-every-platform.md) |
| **顺手** | [自动保存不停顿](build-log/async-save.md) · [外观统一](build-log/look-surfaces.md) · [53 整体改外观](build-log/53-look.md) · [面板不掉帧](build-log/perf-feel.md) · [测试减负](build-log/test-lean.md) · [改什么查什么](build-log/rules-trim.md) |

## 实验记录

[用真实记录回放召回](research/2026-12-06-recall-replay.md)：验证 AI 能否把快忘的事捞回来，以及大概的 token 开销。
