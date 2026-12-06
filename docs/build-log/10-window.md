# 第 10 步：一个窗口，能看见流水账

## 上一步做不到什么

前 9 步的东西都只能在终端里看：`wb tail` 打出一串带短码和版本号的行，日期挤在每行开头，缩进靠空格。数据是对的，但这不是一个人每天愿意打开看的样子。

第二组要做到"打开窗口就能写"。在能写之前，先要有一个窗口，并把"谁能碰数据库"这件事定下来，因为以后编辑器、AI、同步都会接在这上面。

## 这次加了什么，为什么能解决

**1. 一个新包 `packages/desktop`**：Electron 应用，`npm run desktop` 打开。它和命令行读同一个库（`.local/dev.db`），你用 `wb add` 写的东西，打开窗口就能看到。

**2. 只有主进程碰数据库**（ADR 0003）：

```
主进程（Node）            preload.cjs             页面（浏览器环境）
  Store ── tailRows() ──→ wastebook.tail() ──→ 画出每一行
  打开 .local/dev.db        唯一的一扇门            没有 Node、没有 require
```

页面只能调一个函数 `wastebook.tail()`，拿到的是普通数据：每行的 id、层级、文字、时间。页面里没有 Node，碰不到文件，也碰不到数据库。

**3. 页面显示的是"页面最底部"**：最后 50 个顶层块，加上它们下面的所有子块；按层级缩进，每天一个日期标题；打开时停在最底下，也就是你上次停下的地方。浅色、深色模式都有。

![浅色](img/10-window-light.png)

![深色](img/10-window-dark.png)

**4. "展开成页面"挪进了 core**：命令行第 8 步自己写过一份"顶层块加上子孙、带层级"的逻辑，窗口也要用。现在它是 `Store.outline(blocks)`，命令行和窗口共用。

**5. 一个打开真窗口的测试**：用一个临时库启动真正的 Electron，打开一个不显示的窗口，等页面画完，读出页面上的内容再退出，整个过程约 0.5 秒。它检查五件事：显示的行和层级对不对；日期标题；打开时停在底部；含 HTML 的文字被当成文字显示，没有被解析；页面里拿不到 `require` 和 `process`。

## 为什么会想到这样写

- **为什么数据库只能在主进程**：页面是浏览器环境，以后会显示 AI 写的内容，可能还有网页嵌入。如果页面能直接碰 Node，一段恶意文字就可能读写你的文件。所以页面放进沙盒，只给它一扇窄门，门后面是主进程里的 `Store`，第 5 到 9 步的规矩全都在那里守着。
- **安全设置一项项列出来**：
  - 上下文隔离：页面和 preload 不共享全局变量；
  - 沙盒：页面里没有 Node；
  - CSP：只许加载应用自己的脚本和样式；
  - 不许开新窗口、不许跳转到别的页面；
  - 文字一律用 `textContent` 放进去，不用 `innerHTML`。

  测试里放了一句 `<img src=x onerror=alert(1)> 这句里有 HTML`，页面上显示的是这串原文，`<img>` 元素一个也没有。
- **主进程直接跑 TypeScript**：动手前先试了：Electron 45.6.1 自带 Node 24.23，能直接运行 `.ts`，`node:sqlite` 和第 9 步的全文搜索都能用。所以不用加编译步骤。只有 preload 例外：沙盒里的 preload 只能是普通 JS（CommonJS），好在它只有几行。
- **踩到的一个坑**：入口文件第一版写的是 `await app.whenReady()`，窗口一直不出来，测试等满 60 秒才超时。原因是 Electron 要等入口模块加载完才发出 `ready`，而入口模块又在等 `ready`，互相等住了。改成 `app.whenReady().then(...)` 就好了。这条记进了 AGENTS.md。
- **页面暂时不用框架、不用打包工具**：这一步只是把数据画出来，一个 HTML、一个 CSS、一个 50 行的 JS 就够了。第 11 步换成 Tiptap 编辑器时，才需要打包工具和 TypeScript，到时候一起加。
- **Electron 本体第一次用到时才下载**：Electron 45 不再在 `npm install` 时下载约 260MB 的程序，而是第一次运行时才下载，并按包里自带的校验值核对。所以 CI 的 `npm ci` 不会多下载这 260MB。
- **两个 SQLite 版本**：Electron 自带的 SQLite 是 3.54.1，命令行用的 Node 是 3.53.1。两者读写同一个库文件没有问题，文件格式是兼容的。

## 验收卡

**怎么看到它**

```bash
git switch step-10-window
npm install            # 新加了 Electron（只下载 npm 包，程序本体第一次运行时才下载）
npm run desktop        # 打开窗口，显示你 .local/dev.db 里的内容
```

在另一个终端里 `npm run -s wb -- add 再记一句`，然后关掉窗口重新打开，就能看到新的那句。这一步是只读的，不会自动刷新，第 11 步才能在窗口里直接写。

想看演示库而不是你自己的库：

```bash
WASTEBOOK_DB=/path/to/some.db npm run desktop
```

**测试证据**

先写测试（红）：

```
✖ outline lays blocks out as the page shows them: each followed by everything under it, with its depth
  TypeError: s.outline is not a function
✖ packages/desktop/test/page.test.ts
  Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../packages/desktop/src/page.ts'
✖ the window shows the bottom of the page, nested, and the page cannot reach Node
ℹ tests 66
ℹ pass 63
ℹ fail 3
```

写完代码（绿）：

```
✔ outline lays blocks out as the page shows them: …
✔ the page is the last top-level blocks and everything under them, as plain rows a window can show
✔ the window shows the bottom of the page, nested, and the page cannot reach Node (534ms)
ℹ tests 66
ℹ pass 66
ℹ fail 0
```

窗口测试里先垫了 40 行，页面比窗口高，所以"打开时停在底部"这条检查是真的滚动过的（`scrollY > 0`），不是因为内容太短刚好在底部。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 谁碰数据库 | 只有主进程（ADR 0003 已批准） | 页面直接开 Node 读库 | 页面会显示 AI 和外部内容，不能让它碰文件 | 高 |
| 页面和主进程怎么通信 | preload 暴露一个窄接口，只传普通数据 | 把 `ipcRenderer` 整个给页面 | 页面能发任意消息，门就不窄了 | 低：每加一个功能，加一个函数 |
| 主进程的 TypeScript | 直接运行，不编译 | 用 tsc 或 esbuild 编译 | 实测 Electron 的 Node 能直接跑，多一步编译就多一处出错 | 低 |
| 页面怎么写 | 纯 HTML、CSS、JS，没有框架 | 现在就上 Vite 和 TypeScript | 第 11 步换编辑器时才需要；现在加，第 11 步还要改 | 低 |
| Electron 版本 | 固定 45.6.1，不加 `^` | 允许自动升小版本 | 一个大运行时，升级应该是看得见的一次改动 | 低 |
| 读哪个库 | 和命令行同一个 `.local/dev.db`，可用 `WASTEBOOK_DB` 改 | 应用自己的数据目录 | 开发阶段要能用 `wb` 往里写、在窗口里看；打包分发时再换到系统的应用数据目录 | 低 |
| 关掉窗口 | 应用直接退出 | 像一般 Mac 应用那样留在 Dock 里 | 现在只有一个窗口，留着没有用；以后有菜单栏、全局快捷键时再改 | 低 |
| 日期标题 | 跟着顶层块的日期走，子块不单独起标题 | 每行按自己的日期 | 子块常常是后来补的，按自己的日期会被一个标题隔开，和父块分家 | 低 |
| 窗口测试怎么做 | 启动真的 Electron，读页面内容 | 用 Playwright 一类工具 | 多一个大依赖；Electron 自己就能读页面 | 低 |

**要你拍板的**

CI 现在**不跑**窗口测试：GitHub 的 Linux 机器没有屏幕，测试会自动跳过，所以 CI 只验证了窗口背后的数据（`tailRows`），没打开过窗口。要在 CI 里跑，需要改 CI 配置，加一个虚拟屏幕（`xvfb`），每次多花大约半分钟下载 Electron。改 CI 配置会改变自动执行的东西，按约定单独开一个小 PR 给你看。我的建议是在第 11 步之前做，因为从第 11 步起窗口里的逻辑会越来越多。

**你定的**：先不在 CI 里跑。窗口测试继续在本机跑：每一步提交前我都在 Mac 上跑全套测试，构建日志里贴出窗口测试的结果。以后想加时，仍然是单独一个改 CI 配置的小 PR。
