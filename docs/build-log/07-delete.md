# 第 7 步：软删除，删掉的能找回来

## 上一步做不到什么

第 6 步能改，但删不掉。从第 5 步起，数据库就禁止真删（`blocks_no_hard_delete`），因为一行一旦被物理删除，账本里关于它的记录就对不上了。所以到现在为止，写错的、不想要的话只能一直留在页面上。

另一面是：随手写的流水账，误删很常见。删掉的东西如果真没了，你下次删之前就会犹豫，这正是"心智负担"。

## 这次加了什么，为什么能解决

**1. 删除只是做个标记**：每块多一列 `deleted_at`。删除时把它设成当时的时间，块的行、内容、位置、历史全都留着，只是页面上不显示了。

**2. 三个新操作**，都走第 6 步的版本号检查，也都先记账：

```ts
delete(id, baseRev)   // 记一笔 'delete'，deleted_at = 现在
restore(id, baseRev)  // 记一笔 'restore'，deleted_at = null，回到原来的位置
trash(limit)          // 回收站：最近删的在前
```

**3. 规则**：

- 回收站里的东西不能改、不能再删，也不能在它后面插新的。要先恢复。
- 没被删的不能"恢复"。

这些不符合规则的操作都会得到一个明确的错误，比如 `block … (it is deleted)`。

**4. 页面只看没删的**：`tail` 加上 `deleted_at IS NULL`。为此新建了一个"部分索引"，只收录没删的块，所以删得再多，翻页也不会变慢。

**5. 把修改操作收拢成一处**：编辑、删除、恢复本质上是同一件事："确认状态对、版本号对 → 记账 → 只改 patch 里那几列 → 版本号加 1"。第 6 步的 `edit` 改成调用一个共用的私有方法 `change`，以后第 8 步的"移动"也走这里。

**6. 迁移第 5 条**：加一列、两个索引。旧数据的 `deleted_at` 都是空，也就是全都没删。

**7. 命令行**：`wb rm <短码>`、`wb restore <短码>`、`wb trash`。

## 为什么会想到这样写

- **为什么不真删**：账本里记着这一块的创建、修改。如果把行删了，以后同步时另一台设备还会按账本把它"改回来"，AI 也会引用一个已经不存在的块。软删除让"删除"也成为历史里的一笔，和其他修改一样能同步、能撤销。
- **删了的块还占着位置**：这是一个容易漏的细节。假设页面上有 a、b，你删了 b，再写一句 c。如果算 c 的位置时跳过已删的 b，c 可能被排到 b 上面，恢复 b 时顺序就乱了。所以算"最后一块"时故意把已删的也算进去。测试 `a new line written after deleting the last one still lands below it` 专门守着这一点。
- **回收站里的为什么不能改**：如果允许改回收站里看不见的东西，以后 AI 在后台改了一块你已经删掉的内容，你根本不会知道。先恢复再改，所有修改都发生在你看得见的地方。
- **索引带上 `id`**：查询计划显示，只按 `(space_id, order_key)` 建索引时，SQLite 还要另外排一次序来处理 `order_key` 相同时按 `id` 比较的情况。把 `id` 也放进索引后，排序完全走索引：

  ```
  SEARCH blocks USING INDEX blocks_live_order (space_id=?)
  SEARCH blocks USING INDEX blocks_trash (space_id=? AND deleted_at>?)
  ```

- **类型检查又拦住了一次**：新建块时漏写了 `deletedAt: null`，38 个测试全过，`tsc` 报了 `Property 'deletedAt' is missing`。已经补上。

## 验收卡

**怎么看到它**

```bash
git switch step-07-delete
npm run -s wb -- tail
npm run -s wb -- rm <短码>
npm run -s wb -- trash
npm run -s wb -- restore <短码>
npm run -s wb -- log
```

我实际跑的结果：

```
$ wb rm b594b4
deleted  2026-12-06 04:24  b594b4  r2  补一句：Codex 那边要先给它看 ADR 0001
$ wb tail
2026-12-06 04:12  d6f211  r1  给 Codex 账号派了重构任务，等结果
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
$ wb trash
2026-12-06 04:24  b594b4  r2  补一句：Codex 那边要先给它看 ADR 0001
$ wb edit b594b4 想改回收站里的
wb edit: not found: block 01a24aab-210a-7000-9817-cafe94b594b4 (it is deleted)
$ wb restore b594b4
restored  2026-12-06 04:24  b594b4  r3  补一句：Codex 那边要先给它看 ADR 0001
$ wb tail
2026-12-06 04:12  d6f211  r1  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  r3  补一句：Codex 那边要先给它看 ADR 0001      ← 回到原位
2026-12-06 04:12  281ac8  r2  想法：开场白第一句先接上次停在哪，再说捞回来的事
$ wb log 4
#5  2026-12-06 05:41  delete  b594b4
#6  2026-12-06 05:41  restore  b594b4
```

**测试证据**

先写测试（红）：

```
✖ deleting hides a block from the page, but the row and its history stay
✖ restoring puts it back exactly where it was
✖ a new line written after deleting the last one still lands below it, so a restore keeps the order
✖ delete and restore check the rev like any other change
✖ a deleted block cannot be edited, deleted again, or written after; a live one cannot be restored
✖ trash lists deleted blocks, most recently deleted first
✖ a database made by step 6 is upgraded: nothing in it is deleted
ℹ tests 37
ℹ pass 30
ℹ fail 7
```

写完代码（绿）：

```
ℹ tests 38
ℹ pass 38
ℹ fail 0
```

（多出来的一个是命令行的 rm、trash、restore 测试。）

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 怎么删除 | 软删除：`deleted_at` 标记（ADR 0001 已批准） | 真删；挪到另一张表 | 真删会让账本、同步、AI 引用对不上；挪表要搬数据，恢复时还要搬回来 | 高 |
| 回收站要不要自动清空 | 现在不清，永远留着 | 30 天后自动清 | 文字很小：验证原型 1 里 100 万块的块表约 500MB，而按每天 50–100 块算，100 万块要写 27–55 年；自动清空就是一种真删，会带来上面那些问题 | 低：以后要加，只需一个定期任务 |
| 回收站里的能不能改 | 不能，要先恢复 | 能改 | 防止在你看不见的地方发生修改 | 低 |
| 删了的块占不占位置 | 占，算新位置时把它也算上 | 不占 | 不占的话，恢复时顺序会乱 | 中 |
| 页面查询怎么跳过已删的 | 部分索引，只收录没删的块，并带上 `id` | 普通索引加过滤；不加索引 | 删得越多，普通索引要跳过的行越多；带上 `id` 后排序完全走索引 | 低 |
| 修改操作的写法 | 编辑、删除、恢复共用一个 `change` | 每种操作各写一遍 | 三份几乎一样的代码，以后改规则要改三处；第 8 步的"移动"也会复用它 | 低 |

**要你拍板的**：无。
