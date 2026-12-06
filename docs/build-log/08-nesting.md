# 第 8 步：嵌套，一句话可以放到另一句下面

## 上一步做不到什么

到第 7 步为止，页面是一条直线：每句话都在同一层。真实的流水账里，很多话是"挂在"另一句下面的：

```
给 Codex 账号派了重构任务，等结果
    补一句：Codex 那边要先给它看 ADR 0001
    结果：PR 开了，等我看
```

第 7 步只能把它们写成三句平级的话，看不出后两句是在说第一句。以后 AI 整理"在途的事"时，也分不清哪些话属于同一件事。编辑器里按 Tab 缩进（第 15 步），底层需要的就是这一步。

## 这次加了什么，为什么能解决

**1. 每块记下自己挂在谁下面**：多一列 `parent_id`，为空就是最顶层。父块本身什么都不用记，子块指着它就行。

**2. `order_key` 改成"在兄弟之间排序"**：同一个父块下面的子块各自排序，和别处的块互不相干。索引也改成以 `parent_id` 开头。

**3. 写的时候可以指定位置**：

```ts
add(content, { after: id })    // 第 4 步就有：紧跟在某块后面，现在会和它挂在同一个父块下
add(content, { parent: id })   // 新的：放在某块下面，排在最后
```

**4. 移动**，同样要检查版本号、先记一笔：

```ts
move(id, baseRev, { parent: 某块 })   // 挪到某块下面（缩进）
move(id, baseRev, { after: 某块 })    // 挪到某块后面（比如挪到父块后面，就是反缩进）
move(id, baseRev, { parent: null })   // 挪回最顶层，排在页面最底下
```

账本里记一笔 `move`，只记两列：`parent_id` 和 `order_key`。被移动的块下面挂着的东西会**自动跟着走**，因为它们指着的是它，不用一块一块改。

**5. 防止成环**：不能把一块挪到它自己下面，或者它的子孙下面。否则 A 在 B 下面、B 又在 A 下面，两块就从页面上一起消失了。这条规矩守了两道：

- `Store` 先查一遍，给出明确的错误 `CycleError`，账上不留任何记录；
- 数据库触发器 `blocks_no_cycle` 再守一道，直接写 SQL 也绕不过去。

**6. 删除父块，子块跟着看不见**：回收站里只有你删的那一块，恢复它，下面的一起回来。被删父块下面的块，不能改、不能移动，也不能在它下面写新的，要先恢复父块。这延续了第 7 步"所有修改都发生在你看得见的地方"。

**7. 读页面**：`tail` 现在只返回最顶层的块，再用一个新方法 `children(一组 id)` 一次查出这些块的子块。命令行按层取，每一层一次查询，然后缩进打印。

**8. 迁移第 6 条**：加一列（旧块全都是顶层）、换两个索引、加两个触发器。

**9. 命令行**：`wb add --under <短码>`、`wb move <短码> --under | --after <短码>`、`wb move <短码> --top`；`tail` 按层缩进。

## 为什么会想到这样写

- **为什么让子块指向父块，而不是父块记一张子块清单**：清单放在父块上，往同一个父块下写两句话（比如 Mac 和手机各写一句），两边都要改父块，就会在父块的版本号上撞车。子块指向父块，加子块根本不碰父块。这也是 ADR 0001 定下的结构。
- **为什么不用"缩进层数"**：另一种常见做法是页面仍是一条直线，每块只记"缩进了几层"。写起来简单，但移动一个带 20 个子块的块，要改 21 行；删掉父块时要把后面所有更深的块都找出来。用 `parent_id`，移动和删除都只改一行。
- **我原来以为数据库守不住"不成环"**：检查环要沿着父块一路往上查，需要递归查询，而我记得 SQLite 的触发器里不能写 `WITH RECURSIVE`。动手前先试了一下：这一版 SQLite（3.53）可以，而且真的拦住了。所以这条规矩和第 5 步一样，由数据库来守。我又做了一次反向验证：

  ```
  有触发器：       blocks: a block cannot sit under itself (cycle)
  删掉触发器后：   写进去了；a 在 a1 下面，a1 又在 a 下面，页面上这两块一起消失（tail 返回 0 块）
  ```

  `Store` 里仍然先查一遍，是为了给出能看懂的错误（"99b1f3 在 d6f211 里面"），而不是一句数据库报错。
- **为什么删父块不给每个子块也记一笔删除**：那样删一个有 50 个子块的块要记 51 笔；恢复时还得分清哪些子块是跟着父块删的，哪些是之前单独删的。只标父块，子块"因为父块看不见而看不见"，恢复父块时一切自然回来。单独删过的子块仍然在回收站里，不会被一起恢复。测试 `a block deleted on its own cannot be restored while its parent is still deleted` 守着这一点。
- **删了的兄弟仍然占位**：和第 7 步一样，挪到某块下面时，排在它所有子块之后，包括已删的子块。这样恢复那个子块时顺序不乱。
- **一个旧测试暴露的问题**：迁移里要删掉旧索引再建新的，第 5、6 步的升级测试却失败了：`no such index: blocks_space_order`。原因是那两个测试冻结旧表结构时没抄索引。真实的旧库里索引都在，但迁移不该依赖"某个索引一定存在"，所以改成 `DROP INDEX IF EXISTS`，旧测试一行没动。
- **查询计划**：四条新查询全都走索引，没有额外排序：

  ```
  tail（顶层）           SEARCH blocks USING INDEX blocks_live_siblings (space_id=? AND parent_id=?)
  children（一批子块）   SEARCH blocks USING INDEX blocks_live_siblings (space_id=? AND parent_id=?)
  排到某块下最后         SEARCH blocks USING COVERING INDEX blocks_siblings (space_id=? AND parent_id=?)
  插到某块后面           SEARCH blocks USING COVERING INDEX blocks_siblings (space_id=? AND parent_id=? AND order_key>?)
  ```

- **留给以后的一个问题：同步时的环**。Mac 上把 A 挪到 B 下面，手机离线时把 B 挪到 A 下面。两边各自都合法，合在一起就成了环，触发器会拒绝后到的那一笔。第 28 步做同步时要决定怎么处理这种情况（比如后到的那次移动不生效，并留一条记录告诉你）。现在只有一台机器，不会发生。

## 验收卡

**怎么看到它**

```bash
git switch step-08-nesting
npm run -s wb -- tail
npm run -s wb -- move <短码> --under <另一句的短码>   # 缩进到另一句下面
npm run -s wb -- add --under <短码> 补一句             # 直接写在某句下面
npm run -s wb -- move <父块> --under <它的子块>        # 被拒绝
npm run -s wb -- rm <父块>                            # 子块跟着看不见
npm run -s wb -- restore <父块>                       # 一起回来
npm run -s wb -- move <短码> --after <父块>            # 反缩进
npm run -s wb -- log
```

我用第 7 步验收后的库（复制了一份）跑的结果：

```
$ wb move b594b4 --under d6f211
moved  2026-12-06 04:24  b594b4  r4  补一句：Codex 那边要先给它看 ADR 0001
$ wb add --under d6f211 结果：PR 开了，等我看
$ wb move 45d30f --under 281ac8
$ wb tail
2026-12-06 04:12  d6f211  r1  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  r4      补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 06:55  99b1f3  r1      结果：PR 开了，等我看
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
2026-12-06 06:55  45d30f  r2      想法：开场白先说昨天停在哪

$ wb move d6f211 --under 99b1f3
wb move: that would put d6f211 inside itself (99b1f3 sits inside d6f211). Nothing was written.

$ wb rm d6f211
$ wb tail
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
2026-12-06 06:55  45d30f  r2      想法：开场白先说昨天停在哪
$ wb edit 99b1f3 改一下
wb edit: not found: block …99b1f3 (it is inside deleted block …d6f211)
$ wb restore d6f211
$ wb tail                                    ← 子块跟着回来了
2026-12-06 04:12  d6f211  r3  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  r4      补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 06:55  99b1f3  r1      结果：PR 开了，等我看
…

$ wb move b594b4 --after d6f211              ← 反缩进
$ wb tail
2026-12-06 04:12  d6f211  r3  给 Codex 账号派了重构任务，等结果
2026-12-06 06:55  99b1f3  r1      结果：PR 开了，等我看
2026-12-06 04:24  b594b4  r5  补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
2026-12-06 06:55  45d30f  r2      想法：开场白先说昨天停在哪

$ wb log 6
#7  create   45d30f  想法：开场白先说昨天停在哪
#8  move     b594b4  → under d6f211
#9  create   99b1f3  结果：PR 开了，等我看
#10 move     45d30f  → under 281ac8
#11 delete   d6f211
#12 restore  d6f211
#13 move     b594b4  → top level
```

（`log` 的时间列省略了。）

**测试证据**

先写测试（红）：

```
SyntaxError: The requested module '../src/index.ts' does not provide an export named 'CycleError'
✖ packages/core/test/nest.test.ts
✖ add --under and move show up as indentation in tail
✖ move refuses to put a block inside itself
ℹ tests 41
ℹ pass 38
ℹ fail 3
```

（嵌套的测试文件因为 import 失败整个只算 1 个失败，里面有 11 个测试。）

写完代码（绿）：

```
✔ a block can be written under another; the page shows it nested, in order
✔ writing after a child puts the new block next to it, under the same parent
✔ moving a block under another takes its whole subtree, as one logged move
✔ move back out: right after a block (outdent), or to the bottom of the top level
✔ a block cannot be moved under itself or anything inside it, and nothing is written
✔ the database itself refuses a cycle, even with raw SQL that logged an op
✔ move checks the rev like any other change
✔ deleting a parent hides its children with it; restoring brings them all back
✔ a block deleted on its own cannot be restored while its parent is still deleted
✔ moving under a block lands below its deleted last child, so restoring that child keeps the order
✔ a database made by step 7 is upgraded: everything starts at the top level
✔ add --under and move show up as indentation in tail
✔ move refuses to put a block inside itself
…
ℹ tests 51
ℹ pass 51
ℹ fail 0
```

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 树怎么存 | 子块记 `parent_id`（ADR 0001 已批准） | 父块记子块清单；只记缩进层数；存整条路径 | 清单让往同一父块下写的两台设备撞车；层数和路径在移动时要改整棵子树 | 高 |
| `order_key` 管多大范围 | 只在兄弟之间排序 | 全页一条顺序 | 全页一条的话，移动一棵子树要给每个子孙重新算 key | 高 |
| 成环谁来守 | `Store` 先查（给可读的错误），触发器再守一道 | 只靠代码 | 代码会被绕过；反向验证显示没有触发器时两块会一起从页面消失 | 低 |
| 删父块时子块怎么办 | 跟着看不见；回收站只有父块；恢复父块一起回来 | 给每个子块也记一笔删除；把子块提到上一层 | 记多笔会让"哪些是一起删的"说不清；提到上一层是你没要求的改动 | 中 |
| 被删父块下的块能不能改 | 不能，先恢复父块 | 能改 | 同第 7 步：改动只发生在看得见的地方 | 低 |
| 移动的接口 | `move(id, baseRev, { parent } 或 { after })` | 另外加 `indent` / `outdent` / `before` | 缩进 = 挪到上一句下面，反缩进 = 挪到父块后面，用这两种都能表达；第 15 步编辑器真需要时再加 | 低 |
| 移动和改文字是否共用版本号 | 共用一个 `rev` | 每一列各有版本号 | 两个窗口一个挪、一个改同一句话，会被当作冲突。单人使用时很少发生；分列版本号要改第 6 步的整套检查 | 中 |
| 页面怎么读子块 | `tail` 只给顶层，`children` 一次取一批父块的子块，一层一次查询 | 一条递归查询把整棵树取回来 | 一层一层取，以后编辑器可以只展开看得见的那几层，折叠起来的块就不用取；递归查询一次就把整棵树都拿回来了。这也是 ADR 0001 定的"子块跟着父块分段加载" | 低 |
| 命令行怎么显示层级 | 文字前每层缩进 4 个空格 | 在行首缩进；用 `└` 之类的符号 | 行首缩进会让日期和短码对不齐；符号复制出去不干净 | 低：只是开发工具 |

**要你拍板的**：无。

**验收时你问到、并定下的**：

- `move(id, baseRev, { after: 某个子块 })` 会让被移动的块挂到那个子块的父块下，成为它的兄弟，自己的子块跟着走。
- 按屏幕上的行加载，现在的结构就能算，不用改表；实测结果和要注意的写法记在第 13 步。
- 折叠：放进第 15 步，**跟着各设备同步**（你定的）。条件是折叠不和改文字共用版本号，否则一台设备折叠、另一台同时改字会被当成冲突。具体怎么存，到第 15 步再给选项。

一个先记下、以后再定的问题：两台设备各自做了合法的移动、合起来成环时怎么办。这在第 28 步同步时处理。
