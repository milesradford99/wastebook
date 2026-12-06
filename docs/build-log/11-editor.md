# 第 11 步：窗口里能打字，回车新建一块

## 上一步做不到什么

第 10 步的窗口只能看：数据从主进程送到页面，一行行画出来，但一个字也改不了。想写东西还得回终端敲 `wb add`。

## 这次加了什么，为什么能解决

**1. 页面换成了编辑器**（Tiptap 3，底层是 ProseMirror，ADR 0002 已批准）。整页是一个文档，每一块是文档里的一个节点：先是它自己那一行字，后面跟着它下面的子块。打开窗口时光标已经在最后一行末尾，直接打字就行。

![浅色](img/11-editor-light.png)

![深色](img/11-editor-dark.png)

截图里最后两行是在窗口里新打的：回车新起一块，它们还没存过，所以左边没有时间。

**2. 回车、退格、撤销**：

| 光标在哪 | 按回车之后 |
|---|---|
| 一行中间 | 拆成两块：前半句留在原来的块，后半句是新块 |
| 一行末尾 | 下面多一个空块 |
| 一行开头（这行有字） | 上面多一个空块，这行字**留在原来的块里** |
| 有子块的一行末尾 | 新块成为它的**第一个子块**，子块们不动 |

一块开头按退格：这一块的字接到上一行末尾。⌘Z 撤销，⇧⌘Z 重做。

**3. 页面顶上一行提示**："这一版还不会保存：关掉窗口，打的字就没了。第 12 步加上自动保存。" 这一步故意不存，免得一步里同时出现编辑和存储两类问题。

**4. 一座桥：行 ↔ 编辑器文档**（`renderer/doc.ts`）。主进程送来的还是第 10 步那种普通的行（id、层级、文字、时间），`rowsToDoc` 把它们拼成嵌套的文档，`docToRows` 再读回来。第 12 步保存时，就是用 `docToRows` 读出哪些块变了。它不碰 DOM，所以在 Node 里就能测。

**5. 页面改用 TypeScript，用 Vite 打包**：`npm run desktop` 先打包，再开窗口。Vite 从 `src/renderer/index.html` 出发，把页面、它引用的脚本和样式一起打进 `packages/desktop/build/`，窗口打开的是打好的 `build/index.html`。打包结果不进仓库。

## 为什么会想到这样写

- **为什么回车要自己写，而不用编辑器自带的拆分**：自带的拆分只看光标位置，在两种情况下会把一块的 id 和它的字分开：
  - 光标在行首时，整行字被挪进新块，原来的块留下一个空行；
  - 光标在一个父块末尾时，子块们被交给新块。

  第 12 步按 id 保存。id 和字一旦分家，存下来就成了"原来那块被清空，又新写了一块一模一样的字"，历史、搜索和以后 AI 的引用都会指错。所以规则是：**一块的 id 永远跟着它自己的字**，新 id 只给真正新出现的那一块。表里另外两种情况（行中间、行末尾）自带的拆分本来就对，直接用。

- **id 不会被复制**：块的 id 属性设成"拆分时不带走、从粘贴的 HTML 里不读"。我试过在页面里复制两块再粘贴，粘出来的两块都没有 id，不会出现两块抢同一个 id。

- **日期标题不是文档的一部分**：它是画在文档上的装饰，不是节点，所以光标进不去，删不掉，第 12 步也不会把它当成一块存进库里。

- **页面碰不到数据库代码，连类型也不碰**：行的类型原来写在 `page.ts` 里，而 `page.ts` 引用了 core 的 `Store`。页面一引用这个类型，类型检查就会顺着引用把数据库代码也拉进来。现在类型单独放进 `rows.ts`，这个文件不引用任何东西。页面用自己的类型检查配置（有 DOM、没有 Node），`npm run typecheck` 两套都跑。

- **CSP 一条没放宽**：Tiptap 默认会往页面里插一段 `<style>`，被第 10 步的 CSP 挡住。我关掉了这个功能，把 ProseMirror 需要的两条样式写进 `page.css`。打字、回车、退格、撤销各做一遍，页面控制台一条消息都没有。

- **测试时踩到的两个坑**：
  1. **Chromium 不让脚本把光标放在页面最开头**：第一行字前面紧挨着一个不可编辑的日期标题，用脚本设光标，Chromium 直接拒绝，光标留在原处，后面按的键就打到了别的地方。我先确认了这不影响真人：真点击、Home 键、左方向键都能到第一行开头，因为这些是编辑器自己处理的。所以改的是测试：
     - "光标放在行首"改成在那里真点一下；
     - 其他脚本设的光标，设完都检查一遍，被拒就让测试立刻失败，并说出原因。

     改之前，被拒的光标会让测试等满 30 秒才超时，还看不出原因。
  2. **偶尔失败的测试**：Tiptap 把光标放进编辑器要等下一帧，而页面在那之前就说了"准备好了"。机器忙的时候测试读得太早，看到编辑器还没获得焦点。我连跑了 13 次，失败了 2 次。现在页面等那一帧过去再说准备好。改完连跑 10 次全过。

- **反向检查**：把编辑器的规则逐条改坏，看测试能不能抓到，每次只改一处：

  | 改坏哪一条 | 抓到它的测试 |
  |---|---|
  | 行首回车用自带的拆分 | 回车那条 |
  | 父块末尾回车用自带的拆分 | 回车那条 |
  | 拆分时复制 id | 回车那条和打字那条 |
  | 退格用默认行为 | 退格那条 |

- **两个新依赖**（动手前查过）：
  - **Tiptap 3.35.1**（`@tiptap/core`、`@tiptap/pm`）：MIT 许可，由 GitHub Actions 从 ueberdosis/tiptap 仓库发布。`@tiptap/pm` 带进 13 个 ProseMirror 包和 3 个小工具包，全部来自 ProseMirror 作者，没有其他第三方。装上后约 8MB。ADR 0002 当时说"安装大小和传递依赖数量，正式引入时再测"，就是这组数字。
  - **Vite 8.4.1**：只在开发时用，打包页面。MIT 许可，由 Vite 团队维护，带签名的发布来源证明（从 vitejs/vite 仓库构建）。它带进 16 个包，约 32MB，大头是两个原生程序：Rolldown（打包）和 Lightning CSS（处理样式）。这些包都没有安装脚本，`npm install` 时不会自动执行任何代码。
  - 打进页面的脚本是 299KB（已压缩，本地文件，不走网络）。

- **打包工具一开始用的是 esbuild，验收时换成了 Vite**（见下面"验收时你问到、并定下的"）。换完之后：
  - 73 个测试全过，连跑 10 次没有失败；
  - 页面控制台仍然一条消息都没有，CSP 没放宽；
  - 同样的操作截出来的图，和 esbuild 版逐字节相同。

## 验收卡

**怎么看到它**

```bash
git switch step-11-editor
npm install            # 新加了 Tiptap 和 Vite
npm run desktop        # 先打包页面，再打开窗口
```

在窗口里试：
- 直接打字；
- 在一行中间、末尾、开头分别按回车；
- 在一块开头按退格；
- ⌘Z 撤销。

关掉窗口再打开，打的字没了。这一步本来就是这样，提示条上写着。

**测试证据**

先写测试（红）：

```
✖ packages/desktop/test/doc.test.ts           （doc.ts 还不存在）
✖ the window shows the bottom of the page in an editor, nested, and the page cannot reach Node
✖ typing goes into the line; Enter at the end starts a new block below
✖ Enter keeps each block with its own text: at the start, in the middle, and at the end of a parent
✖ Backspace at the start of a block joins it onto the line above; undo brings it back
ℹ tests 70
ℹ pass 65
ℹ fail 5
```

写完代码（绿），在本机 Mac 上跑全套（按第 10 步定的，CI 不跑窗口测试）：

```
✔ flat rows become nested blocks: each block holds its line, then the blocks under it
✔ and back: the editor document reads as rows in page order, with depth
✔ an empty page is one empty block, so there is somewhere to type
✔ a row deeper than the one before it by more than one level is refused
✔ the window shows the bottom of the page in an editor, nested, and the page cannot reach Node (1180ms，含 Vite 打包)
✔ typing goes into the line; Enter at the end starts a new block below (800ms)
✔ Enter keeps each block with its own text: at the start, in the middle, and at the end of a parent (1095ms)
✔ Backspace at the start of a block joins it onto the line above; undo brings it back (1446ms)
ℹ tests 73
ℹ pass 73
ℹ fail 0
```

窗口测试用的是真的按键和输入事件（`sendInputEvent`、`insertText`），和人按键盘走的是同一条路，不是直接调编辑器的函数。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 文档的形状 | 块里先放自己那一行，再放子块（`line block*`） | 每块一个平铺的段落，用缩进属性表示层级 | 平铺时移动、折叠一个子树要自己算范围；嵌套时子块跟着父块走，和库里的 `parent_id` 一一对应 | 高：第 12 到 15 步都建在这个形状上 |
| 回车时 id 跟着谁 | 跟着字：行首回车，新块在上面；父块末尾回车，新块是第一个子块 | 用编辑器自带的拆分 | 自带的拆分在这两种情况下会把 id 和字分开，第 12 步会存错 | 低：只是一段按键处理 |
| 粘贴和拆分出来的块 | 没有 id，保存时当新块 | 复制原来的 id | 一页上会出现两块同一个 id | 低 |
| 日期标题 | 画在文档上的装饰 | 文档里的一种节点 | 节点能被光标选中、删掉，还会被当成块存进库 | 低 |
| 撤销 | ProseMirror 自带的撤销历史，只在这个窗口里、关掉就清空 | 用库里的操作记录撤销 | 库里的撤销是跨设备的另一回事，第 12 步存盘以后再看要不要 | 中 |
| 打包工具 | Vite（验收时你定的） | esbuild，只打一个文件 | 以后加编辑器功能（插件、Web Worker、wasm 等）时，esbuild 要自己拼，Vite 有现成的配置和插件 | 低 |
| 打包结果 | 不进仓库，`npm run desktop` 和测试运行前现打 | 提交打好的文件 | 生成的文件进仓库，就会出现"改了源码忘了重新打包"的问题 | 低 |
| 开发时怎么看改动 | 每次重新打包、重开窗口（`npm run desktop`） | Vite 开发服务器，改了代码页面自动刷新 | 开发服务器要让窗口从 `http://localhost` 加载页面，并为它放宽 CSP；这是改安全设置，应单独一步做 | 低 |
| 页面的类型检查 | 单独一套配置，有 DOM、没有 Node | 和主进程共用一套 | 共用时，页面里写 `process` 也能过类型检查，可页面里根本没有它 | 低 |

**验收时你问到、并定下的**

1. **打包工具换成 Vite**：避免以后扩展编辑器功能时难做。已换，数字见上面"为什么会想到这样写"。
2. **多行粘贴这一步先不处理。** 以后要支持 Shift+Enter 在同一块里换行。到那时，多行粘贴有两种做法：
   - 整段作为一块；
   - 识别换行和 Tab 缩进，拆成多块，自动排好层级。

   已记进 `docs/milestones.md` 第 16 步。在那之前，粘贴多行纯文本的结果仍是"第二行起变成当前块的子块，空行丢掉"。第 12 步开始自动保存后，会照这个样子存下来。

**要你拍板的**

用 Vite 以后，下一个自然的问题是要不要它的开发服务器：改了编辑器代码，窗口自动刷新，不用重开。代价是开发时窗口要从 `http://localhost` 加载页面，CSP 也要为它放开一个连接。这是改安全设置，我建议现在不加，等第 15、16 步编辑器的活多起来时单独做一小步。
