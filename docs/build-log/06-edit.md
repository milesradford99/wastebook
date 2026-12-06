# 第 6 步：编辑，以及两处同时改时不会悄悄覆盖

## 上一步做不到什么

到第 5 步为止，一句话写下去就改不了。真正用起来，改错字、补半句是最常见的操作。

但只加一个"改"还不够。场景：Mac 上开着两个窗口（以后还会有手机），两边都显示着同一句话。你在窗口 A 里改了一遍，窗口 B 还停在旧版本，你又在 B 里改了一遍。如果"改"就是直接写入，B 会把 A 的修改整句盖掉，而且没有任何提示。等你发现时，A 改的内容已经没了。

## 这次加了什么，为什么能解决

**1. 每块多一个版本号 `rev`**：新建时是 1，以后每改一次加 1。

**2. 改的时候必须说"我是从哪个版本开始改的"**：

```ts
edit(id, baseRev, content)
// 当前 rev === baseRev → 写入，rev + 1，记一笔 update（带上 base_rev）
// 当前 rev !== baseRev → 什么都不写，抛出 ConflictError（当前是第几版、你是从第几版改的）
```

窗口 B 从 r1 开始改，但这时块已经是 r2 了，所以会被拦下。B 会知道"有人先改过了"，可以重新读一遍再决定怎么改。

**3. 账本记下每次修改**：`kind = 'update'`，`base_rev` 记下"从哪个版本改的"，`patch` 只记改了的字段（`{ content }`）。第 5 步预留的触发器 `blocks_update_needs_op` 从这一步开始真正起作用：改块必须先记账。

**4. 新触发器 `blocks_rev_steps`**：每次修改，`rev` 必须正好加 1，不能不变，也不能跳号。

**5. 迁移第 4 条**：`blocks` 加一列 `rev`（旧数据都是 1），`ops` 加一列 `base_rev`（旧账为空）。这次用 `ALTER TABLE ... ADD COLUMN` 就够了，不用像第 4、5 步那样重建表，因为新列有默认值 1。

**6. 命令行**：`tail` 每行多显示 `r1`、`r2` 这样的版本号；新增 `wb edit <短码> <新文字>`。加 `--rev 1` 就是模拟"另一个窗口从旧版本开始改"。

## 为什么会想到这样写

- **为什么不加锁**：另一种办法是谁在编辑就把这一块锁住。但手机离线时没法向 Mac 要锁，AI 在后台运行也不该锁住你正在写的内容。版本号的做法叫"乐观并发"：先假设不会撞，真撞了再说。在一个人用的笔记里，撞上的情况很少，所以平时零成本。
- **为什么撞了就拒绝，而不是自动合并**：两边改的是同一句话，机器猜不出你要哪个。本机写入时直接拒绝，交给调用的一方处理：以后编辑器会重新读最新版本。ADR 0001 定的同步规则是"冲突时两版都保留"，那是第 28 步的事：同步时两台设备各自的修改都已经写下了，不能拒绝其中一个，只能两版都留下。这一步只管本机。
- **为什么 `rev` 也要触发器管**：如果有代码改了内容却忘了加版本号，下一个基于旧版本的编辑就检测不到冲突，整个机制就悄悄失效了。所以和"必须记账"一样，交给数据库守。
- **一个规则拦住了另一条测试**：加了 `blocks_rev_steps` 之后，第 5 步那条"不记账就不能改"的测试失败了。原因是那条测试里的原始 SQL 也没有加版本号，被新规则先拦下，报的错不是它要检查的那条。我把测试里的 SQL 改成 `rev = rev + 1`，让版本号这条规则满意，这样被拦下的原因就只剩"没记账"，测试重新只检查它该检查的东西。

## 验收卡

**怎么看到它**

```bash
git switch step-06-edit
npm run -s wb -- tail                              # 每行多了 r1
npm run -s wb -- edit <短码> 改过的文字             # 变成 r2
npm run -s wb -- edit --rev 1 <短码> 从旧版本改的   # 模拟另一个窗口：被拒绝
npm run -s wb -- log                               # 多了一笔 update
```

我实际跑的结果：

```
$ wb tail
2026-12-06 04:12  d6f211  r1  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  r1  补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 04:12  281ac8  r1  想法：开场白要先接上次停在哪
$ wb edit 281ac8 想法：开场白第一句先接上次停在哪，再说捞回来的事
281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
$ wb edit --rev 1 281ac8 另一个窗口里，基于旧版本改的
wb edit: conflict. 281ac8 is at r2 now ("想法：开场白第一句先接上次停在哪，再说捞回来的事"), but this edit started from r1. Nothing was written.
$ wb tail 1
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
$ wb log 3
#4  2026-12-06 05:34  update  281ac8  想法：开场白第一句先接上次停在哪，再说捞回来的事
```

**测试证据**

先写测试（红）：

```
SyntaxError: The requested module '../src/index.ts' does not provide an export named 'ConflictError'
ℹ tests 24
ℹ pass 23
ℹ fail 1
```

（整个测试文件因为 import 失败，所以只算 1 个失败。里面有 6 个测试。）

写完代码（绿）：

```
✔ a new block starts at rev 1; editing it moves to rev 2 and logs an update
✔ editing from an old rev is refused, and nothing is written
✔ two windows on the same file: the second save from a stale copy is caught
✔ editing a block that does not exist says so
✔ rev must step by exactly 1, even with raw SQL that logged an op
✔ a database made by step 5 is upgraded: old blocks start at rev 1 and can be edited
✔ edit replaces the text; an edit from an old rev is refused and changes nothing
…
ℹ tests 30
ℹ pass 30
ℹ fail 0
```

"两个窗口"那条测试，是在同一个数据库文件上真的打开两个 `Store`，不是模拟出来的。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 怎么发现冲突 | 版本号（乐观并发） | 加锁；只比较修改时间 | 锁在离线和后台 AI 场景下没法用；时间会重复、会回跳 | 高：同步和 AI 写入都依赖它 |
| 本机撞了怎么办 | 拒绝，告诉调用方当前版本 | 后写的覆盖（"最后写的赢"）；自动合并文字 | 覆盖会悄悄丢掉内容；自动合并同一句话常常合出不通的句子 | 中 |
| 同步时撞了怎么办 | 不在这一步：第 28 步按 ADR 0001"两版都保留" | — | — | — |
| `rev` 的规则谁来守 | 触发器：每次修改必须正好加 1 | 只靠代码 | 漏加一次，冲突检测就悄悄失效 | 低 |
| 加列的方式 | `ADD COLUMN ... DEFAULT 1` | 重建表 | 有默认值的列可以直接加；重建表要搬全部数据 | 低 |
| 账本里记什么 | `base_rev` + 只记改了的字段 | 记整行快照 | 同第 5 步：快照会越来越大；有 `base_rev`，以后同步时就能判断两次修改是不是基于同一个版本 | 中 |
| 命令行怎么演示冲突 | `--rev` 参数，手动指定从哪个版本改 | 只能开两个终端去抢 | 两个终端很难恰好撞上；`--rev` 一条命令就能稳定复现 | 低：只是开发工具 |

**要你拍板的**：无。
