# 第 1 步：工程骨架

## 上一步做不到什么

第 0 步只有文档，仓库里没有任何能跑的东西。第 3 步要写第一张表，但在那之前得先回答几个问题：代码放在哪、怎么运行 TypeScript、测试怎么跑。如果和第一张表混在一个 PR 里，你验收时要同时看懂"表怎么设计"和"工程怎么搭"，两件事会互相干扰。

## 这次加了什么

```
wastebook/
├── package.json             # 根：声明 workspaces，npm test 跑所有包的测试
├── package-lock.json        # npm install 生成；现在只记了一个本地链接
├── AGENTS.md / CLAUDE.md    # 给 AI 助手看的命令和规矩
└── packages/
    └── core/                # 以后放存储和规则；不依赖 Electron、界面、网络
        ├── package.json     # 包名 @wastebook/core，入口直接指向 src/index.ts
        ├── src/index.ts     # 现在只有一行常量
        └── test/smoke.test.ts
```

关键的几行：

```diff
+  "workspaces": ["packages/*"],
+  "engines": { "node": ">=24.0.0" },
+  "scripts": {
+    "test": "node --test --test-reporter=spec 'packages/*/test/**/*.test.ts'"
+  }
```

```diff
+// packages/core/package.json
+  "exports": "./src/index.ts"
```

唯一的测试只证明一件事：Node 能直接加载一个带类型标注的 `.ts` 文件，不需要编译。

## 为什么会想到这样写

- **为什么要分包**：ADR 0003 定了"核心逻辑放在不依赖 Electron 的 `packages/core` 里，换外壳只需重写一层"。以后 Electron 桌面端、手机 PWA、同步服务都要读同一套规则。所以第一天就把 core 单独成包，以后加新端时只是多一个目录，不用搬代码。
- **为什么入口直接指向 `.ts`**：没有编译步骤，就没有"改了代码忘了重新编译"这类问题。Node 24 默认就能去掉类型标注直接运行。
- **为什么只有一行常量**：这一步只搭骨架。真正的代码从第 3 步开始。

## 验收卡

**怎么看到它**

```bash
git switch step-01-skeleton
npm install
npm test
```

应该看到 `✔ core loads as TypeScript without a build step`，以及 `pass 1`。

**测试证据**（这是第一个测试，没有"上一版"，只有通过的输出）

```
✔ core loads as TypeScript without a build step (0.46ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
```

另外演示了这种运行方式的边界：Node 只能"擦掉"类型，不能翻译需要生成代码的语法。

```
enum Kind { A }
SyntaxError [ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX]: TypeScript enum is not supported in strip-only mode
```

所以 AGENTS.md 里写了规矩：不用 `enum`、`namespace`、构造函数参数属性；import 带 `.ts` 后缀。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 仓库结构 | 一个仓库，多个包（npm workspaces） | 单个包；每个端一个仓库 | 单个包装不下"core 不依赖 Electron"这条边界；多个仓库在一个人维护时只会增加同步的麻烦 | 低：拆或合都只是挪目录 |
| 包管理器 | npm（Node 自带） | pnpm、yarn、bun | pnpm 更快、依赖检查更严，但要多装一个工具。现在没有外部依赖，用不上它的优点 | 低：换 pnpm 只改锁文件和几条命令 |
| 运行 TypeScript | Node 24 直接运行（去掉类型标注） | 用 `tsc` 编译后运行；用 `tsx` 运行 | 编译多一步、多一个出错的地方；`tsx` 是外部依赖 | 低：真需要 `enum` 等语法时再加编译 |
| 测试框架 | Node 自带的 `node:test` | Vitest、Jest | 零依赖；需要的断言、子测试、并发它都有。Vitest 的监听模式和界面更好，但现在用不上 | 低：测试写法很接近，换框架主要是改 import |
| 模块格式 | 只用 ESM（`"type": "module"`） | CommonJS | Electron 和 Node 24 都完整支持 ESM；新代码没有理由用 CommonJS | 中：越晚改越麻烦，但没有理由改 |
| 应用放哪 | 现在只有 `packages/*`；第 10 步加 Electron 时再加 `apps/*` | 现在就把 `apps/*` 写进 workspaces | 空目录不进仓库，提前写也没有东西可放 | 很低：到时改一行 |

**要你拍板的**

- **类型检查什么时候加？** Node 直接运行 TypeScript 时**不检查类型**：类型写错了，测试照样能跑过。要检查类型就得加开发依赖 `typescript`，并加一条 `npm run typecheck`。
  - **推荐：第 2 步和 CI 一起加。** 从第 3 步写第一张表起就有类型保护，而且 CI 会每次自动检查。
  - 等第 3 步写真代码时再加：第 2 步的 CI 就只跑测试。
  - 等第 10 步加 Electron 时再加：前面九步写错的类型可能已经积累了一些。
