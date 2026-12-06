# 第 12 步：边打字边存

## 上一步做不到什么

第 11 步的窗口能打字，但什么都不存：关掉窗口，打的字就没了，页面顶上一直挂着这条提示。

## 这次加了什么，为什么能解决

**1. 打的字自己存下来**，三个时机：
- 停下来半秒；
- 窗口失去焦点（切到别的应用）；
- 窗口关闭（包括 ⌘Q 退出）。

新写的块存好以后，左边出现时间，日期标题也跟着出来。顶上的"还不会保存"提示去掉了。

![浅色](img/12-autosave-light.png)

![深色](img/12-autosave-dark.png)

**2. 只存改了的部分。** 页面记着"库里现在是什么样"：页面上每一块的父块、文字、版本号（`rev`），以及每个父块下面子块的顺序。存的时候，拿编辑器里的样子和它比，列出一串改动，按页面从上到下的顺序发给主进程。主进程在**一个事务**里把它们写进库。编辑器里的动作对应的改动：

| 编辑器里 | 存的时候 |
|---|---|
| 在一块里打字 | 改这一块的文字 |
| 一行中间回车 | 改前半句；新增后半句，放在它后面 |
| 行首回车、父块末尾回车 | 新增一块，放在下一块**前面** |
| 一块开头退格（合并到上一行） | 改上一行的文字；它的子块挪过去；它本身进回收站 |
| 选中几块删掉 | 删掉最外层那块，里面的跟着一起藏起来 |
| ⌘Z 撤销一次删除或合并 | 从回收站恢复，用原来的 id，不新建 |

**3. 别处改过的块不会被覆盖。** 每个改动都带着页面最后看到的版本号。如果这一块在别处被改过（比如窗口开着的时候用 `wb edit` 改了它），版本号对不上，这一块的改动就不写。其他块照常保存。没存上的块左边写着"未存"，页面顶上说明原因。之后每次保存都会再试一次，所以不会悄悄丢掉。

![没存上的块](img/12-unsaved.png)

**4. core 加了两样东西：**
- **放在某块前面**（`{ before: id }`）：新的第一个子块，或者页面最上面一行之前的新块，都需要它。"放在某块后面"和"放在父块最后"做不到这两种情况。
- **`Store.transaction`**：把好几个写入当成一次，要么全写进去，要么全不写。里面每个写入各自是一个保存点（savepoint），一个失败只撤销它自己，别的照常。上面第 3 条就靠这个。

**5. 新的空行先不存**：回车出来的空行，打了字才存；下面挂了子块的空行例外。否则每次回车都会在库里留一个空块。

## 为什么会想到这样写

- **为什么由页面算差异，而不是把整页发给主进程比**：
  - 版本号要和"页面当时看到的文字"配对，只有页面知道它当时看到的是什么。
  - 第 13、14 步以后页面上会有上千块，每半秒发一整页太浪费。

  实测在页面里算一次差异：500 行 0.4 毫秒，3000 行 2.3 毫秒，10000 行 8.1 毫秒。
- **怎么判断一块"挪了位置"**：同一个父块下面，找出顺序没变的最长一串，这些不动；剩下的才算挪过（最长递增子序列）。在中间插一块时，后面的块本来不用动；如果只看"上一块变没变"，它们都会被当成挪过。每挪一次都要多记一条操作、多加一次版本号。
- **为什么主进程按页面从上到下的顺序处理**：处理到一块时，它上面那块和它的父块都已经在最终位置，所以"放在上一块后面"总是对的。删除放在最后，这样从被删块里挪出来的子块已经先挪走了。
- **为什么保存是同步调用**（页面等主进程写完才继续）：
  - 页面永远不会在一次保存还没回来时又改文档。新块拿到 id 的那一刻，文档和发出去的时候一模一样，不会出现"存了一半又改了"。
  - 关窗口时的那次保存一定写完了窗口才关。

  代价是主进程忙的时候，页面会卡住这么久。实测，在一个有 5 万块的库上，在真窗口里连续存 200 次单块修改：
  - 中位数 0.4 毫秒，95% 在 1.3 毫秒以内；
  - 一次加 20 块约 5.5 毫秒；
  - 第一次跑时有一次 148 毫秒：那是刚批量写完 5 万块以后，SQLite 第一次把写前日志并回主文件。之后又跑了 3 遍，最慢 4 毫秒。用 Node 连续改 2000 次，没有一次超过 20 毫秒。

  另外，保存只在停下来半秒后发生，打字的过程中不会卡。
- **输入法**：用拼音输入法打中文时，组字还没上屏，编辑器里就已经有拼音了。这时去改文档（比如给新块填 id），会把正在组的字打断。所以组字期间不存，上屏后再安排保存。关窗口时例外，照存不误。**这一条自动测试测不到**：Electron 的模拟按键驱动不了输入法。所以验收时请你用输入法打几句试试。
- **随机测试找到了三个真问题**。测试随机做 200 轮编辑，每轮 25 步：打字、各种回车、合并、删除、缩进、撤销、复制出重复 id，每次保存后检查库里和页面上一模一样（包括每块的 id），并且再算一次差异是空的。找到的问题，每个都补了一个固定的测试：
  1. 先单独删了一个子块，又删了它的父块，两次在同一次保存里。之后撤销只恢复了父块，库里那个子块却跟着父块回来了。现在恢复父块时，页面上没有的子块会单独删掉。
  2. 撤销带回来一块，可它原来的父块后来也被删了。库不允许恢复一个还在已删块里面的块（第 8 步的规矩）。现在这种块当成新块存，旧的留在回收站。
  3. 父块和子块分别删掉，又一起撤销回来，页面上子块在父块上面。按页面顺序会先恢复子块，被拒绝。现在恢复一律先做，并且外层先于内层。

  另外有一件事要说明：随机测试第一版用的随机数生成器太差，低位有规律，"要不要现在存"和"做哪种编辑"绑在一起，有些组合永远不出现，"恢复"一次都没被测到。换成正常的生成器以后，上面三个问题才被发现。我还另外用 20 个不同的种子各跑了 200 轮，全部通过。
- **反向检查**：把下面每条规则逐条改坏，每次只改一处，看测试能不能抓到：

  | 改坏哪一条 | 抓到它的测试 |
  |---|---|
  | 主进程不看页面带来的版本号，直接用库里的 | 两个冲突测试（Node 里一个，窗口里一个） |
  | 关窗口时不存 | "关窗口时保存刚打的字" |
  | 新块存好后不把 id 填回编辑器 | "停下半秒就存，新块有时间" |
  | 恢复按页面顺序做，不放在最前 | "父块和子块分别删掉又一起撤销"（这条是反向检查发现漏了以后补的） |
  | 恢复父块时，不单独删掉页面上已经没有的子块 | 随机测试，以及它找到的那条固定测试 |
  | 已删块里面的块，不当成新块 | 随机测试，以及它找到的那条固定测试 |
  | 新的空行也存 | "新空行打了字才存"和随机测试 |
  | 不检查重复的 id | "两块抢一个 id"和随机测试 |
  | 父块也删了时，子块还单独删 | "删父块只记一次删除" |
  | 不找"没动的最长一串"，所有块都算挪过 | 13 个测试 |

- **页面能发来的东西，主进程逐项检查**：页面以后会显示 AI 和外部内容，不能完全信任。改动的种类、字段类型、版本号是正整数、新块的编号格式、数量上限，不对就整批拒绝，什么都不写。
- **"未存"的标记不是文档的一部分**：和日期标题一样，它是画在文档上的装饰，不会被存进库。标记用的是文字"未存"，不只是换颜色；颜色对比度在浅色模式下是 5.2:1，深色模式下是 10.6:1，都高于 4.5:1 的无障碍标准。
- **控制台**：打字、回车、退格、撤销、保存、关窗口都做一遍，页面控制台一条消息都没有，CSP 没放宽。

## 验收卡

**怎么看到它**

```bash
git switch step-12-autosave
npm run desktop
```

请试：
1. 打几句，关掉窗口，再 `npm run desktop`，看是否都在。
2. **用拼音输入法打一段中文**，打到一半停下来等一会儿再继续，看组字有没有被打断。这一条自动测试测不到。
3. 回车、合并、⌘Z，然后关掉重开，看结果和关之前一样。
4. 想看冲突：窗口开着时，在另一个终端里改页面上的一句：

   ```bash
   npm run -s wb -- tail
   ```
   ```bash
   npm run -s wb -- edit <短码> 命令行里改的
   ```

   然后在窗口里改同一句，等半秒，左边会出现"未存"。

**测试证据**

先写测试（红）：

```
core：
✖ a block can go before another: first under a parent, or above the first line on the page
✖ before lands after a deleted sibling, so restoring it keeps the order
✖ move before another block; a block cannot go before something inside itself
✖ transaction: everything inside is written together, or nothing is
✖ inside a transaction, a write that fails undoes only itself; the caller can carry on
ℹ tests 5  pass 0  fail 5

保存（Node）：
✖ the page is the last top-level blocks and everything under them, as plain rows a window can show   （还没有 rev）
✖ packages/desktop/test/save.test.ts   （save.ts 还不存在）

窗口：
✖ the window shows the bottom of the page in an editor, nested, and the page cannot reach Node   （还挂着"不会保存"）
✖ what you type is saved half a second after you stop, and new blocks get their time
✖ closing the window saves what was typed just before
✖ a block changed somewhere else meanwhile is not overwritten: it is marked, and the rest is saved
ℹ tests 7  pass 3  fail 4
```

写完代码（绿），本机 Mac 上跑全套（CI 不跑窗口测试，按第 10 步的决定）：

```
✔ a block can go before another: first under a parent, or above the first line on the page
✔ before lands after a deleted sibling, so restoring it keeps the order
✔ move before another block; a block cannot go before something inside itself
✔ transaction: everything inside is written together, or nothing is
✔ inside a transaction, a write that fails undoes only itself; the caller can carry on
✔ typing into a block saves its new text as one edit, with the rev it was read at
✔ Enter in the middle: the first half keeps the block, the second half is added right after it
✔ Enter at the start of the first line: the new block goes before it, below older blocks not on the page
✔ Enter at the end of a parent: a new first child, and the children already there do not move
✔ Backspace at the start of a parent: its text joins the line above, its children follow, and it goes to the trash
✔ undo brings a joined block back with its id: it is restored, not written again
✔ deleting a parent with its children is one delete: the children go with it, and come back with it
✔ found by the random test: a child removed on its own, then its parent deleted, then undo of the parent only: the child stays gone
✔ found by the random test: undo brings back a block whose old parent has since been deleted: it is saved as a new block
✔ undo brings back a parent and a child that were deleted separately, with the child shown above it: the parent is restored first
✔ a new empty line is not saved until it has text, unless something is written under it
✔ two blocks claiming one id: the second is saved as a new block
✔ a block changed somewhere else is not overwritten; everything else is still saved, and it is retried
✔ the main process refuses a batch that is not the expected shape
✔ random editing: after every save the database shows exactly what the page shows (4.5s)
✔ what you type is saved half a second after you stop, and new blocks get their time
✔ closing the window saves what was typed just before
✔ a block changed somewhere else meanwhile is not overwritten: it is marked, and the rest is saved
✔ undo after a save: the undone text is saved too
ℹ tests 97
ℹ pass 97
ℹ fail 0
```

全套连跑 10 次，没有失败。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 什么时候存 | 停下半秒、切走、关窗口 | 每次按键都存；只在关窗口时存 | 每键都存会让操作记录暴涨；只在关窗口时存，程序崩了就全丢 | 低：改一个数 |
| 存什么 | 页面算出改动，按顺序发；主进程一个事务写完 | 整页发过去，主进程比 | 版本号要和页面当时看到的文字配对；页面越长越浪费 | 中 |
| 别处改过的块 | 不覆盖，标"未存"，下次再试 | 用窗口的版本覆盖；自动合并 | 覆盖会悄悄丢掉别处的修改；合并要有界面让你选，第 28 步同步时再做 | 中：见下面"要你拍板的" |
| 一批里有一块失败 | 只有这一块不写，其余照写 | 整批都不写 | 一块冲突会让之后所有修改都存不进去 | 低 |
| 保存的调用方式 | 同步，页面等主进程写完 | 异步 | 异步时要处理"保存还没回来，文档又变了"和"关窗口时保存没写完"；实测同步等待中位数 0.4 毫秒 | 低：改调用方式和一个队列 |
| 新的空行 | 打了字才存 | 回车就存 | 库里会留下大量空块 | 低 |
| 合并（开头退格） | 被合并的块进回收站 | 记成一种新操作"合并进某块" | 现有的删除、恢复已经够用，撤销也靠它；回收站里会多出这类块，第 7 步的回收站以后要能分辨 | 中 |
| 撤销 | 编辑器自己的撤销，存的时候照常算差异 | 用库里的操作记录撤销 | 和第 11 步一样，库里的撤销是跨设备的另一回事 | 中 |
| 撤销回来的块，旧父块已删 | 当新块存，旧的留在回收站 | 给 core 加"恢复到别处" | 很少见；加了要动 core 的恢复规则 | 低 |
| 页面能调用的接口 | 多了 `save`，参数逐项检查 | 把 `Store` 的方法逐个暴露 | 接口越窄越好；页面只需要"存这一批" | 低 |

**要你拍板的**

**别处改过的块，现在只标"未存"，窗口里的文字没有写进库。** 关掉窗口重开，看到的是库里的版本，窗口里那句就没了。这种情况现在只在"窗口开着、又在命令行里改同一句"时出现，很少见。第 28 步的同步写的是"冲突时两版都留"，到那时冲突会变得常见，这里应该改成同一个规矩。

我的建议是现在维持标记，到第 28 步统一改成"两版都留"：窗口的版本存成紧跟在后面的一块，两句都在，你自己删一句。

另一个做法是现在就改成两版都留，大约 30 行，加一个测试。
