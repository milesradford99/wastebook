# 第 4 步：顺序键，能插在两句中间

## 上一步做不到什么

第 3 步按 id 排序，id 里就是创建时间，所以页面顺序等于"什么时候写的"。

举个场景：你写了"给 Codex 账号派了重构任务"，接着又写了两句别的，这时想起来要在第一句后面补一句"Codex 那边要先给它看 ADR 0001"。第 3 步做不到：新写的那句永远排在最下面，因为它最晚。

以后的编辑器里，在一行中间按回车、把一行拖到别处，都需要"位置"和"时间"分开。

## 这次加了什么，为什么能解决

**1. 每块多一个 `order_key`**：一串字符，按字符排序就是页面顺序。要插在 A 和 B 之间，就造一个比 A 大、比 B 小的 key。字符串总能再找到一个在两者之间的值（就像 0.1 和 0.2 之间总有 0.15），所以永远插得进去，别的块一个都不用动。

```
d6f211  0Vd0nqqSm5V   给 Codex 账号派了重构任务，等结果
b594b4  0Vd0nqs       补一句：Codex 那边要先给它看 ADR 0001     ← 插进来的
281ac8  0Vd0nqtm09V   想法：开场白要先接上次停在哪
```

**2. 两种造 key 的方式**（`order-key.ts`）：

- **追加到最底下**（绝大多数情况）：用时间造一个固定 11 位的 key（8 位毫秒时间戳 + 2 位随机 + `V`），保证比以前所有的都大。
- **插到两块中间**：取两边的"中点"。

```ts
add(content, { after: id })   // 有下一块：between(前, 后)；没有下一块：就是追加
```

**3. 迁移第 2 条**：给旧库加上这一列。SQLite 不能直接给已有的表加一个"不能为空、又没有默认值"的列，所以做法是：

1. 建一张新表；
2. 旧数据按原来的顺序（按 id，也就是按时间）逐条算出 key，再搬过去；
3. 删掉旧表，把新表改回原名。

迁移列表从"只能写 SQL"扩展成"也可以是一个函数"，因为 key 要用代码算。

**4. 命令行**：`tail` 每行多显示一个 6 位短码（id 的最后 6 位），`add --after <短码>` 就插在那一句后面。

```
2026-12-06 04:12  d6f211  给 Codex 账号派了重构任务，等结果
wb add --after d6f211 补一句：…
```

## 为什么会想到这样写

- **为什么不用 1、2、3 这样的整数位置**：插在第 2 句前面，就得把后面所有句子的位置都加 1。一万句的流水账插一句要改一万行；两台设备同时插，还会改出冲突。用字符串 key，插入只写新的那一行。
- **为什么追加不用中点**：每次都在"最后一块"和"无穷大"之间取中点，key 会越来越长。按时间造 key，追加 10 万次（每毫秒 10 次）最长也只有 12 位。只有真正插在中间时才用中点，而在同一个空隙里反复插，key 才会变长：

  ```
  在同一个空隙连续插入的次数    1    10    50    100   200
  key 的长度                    8    10    17    25    42
  ```

  人不会在同一个缝里连插 200 次，所以够用。
- **以前在这里踩过的坑**（验证阶段）：同一毫秒里连续追加时，第一版代码会退回到"和无穷大取中点"，造出一个 1 位的 key，比以后所有时间 key 都大，从此所有追加都排错位置。现在的做法是退回到"不超过下一毫秒的前缀"。测试 `appending 100k keys stays short and sorted, even when the clock stalls` 专门盯着这个坑。
- **时钟往回跳**：系统时间被改回过去时，新的时间 key 会比最后一块小。这时同样退回到"紧挨着最后一块"，保证追加永远在最底下。测试 `a clock that jumps backwards` 覆盖了这种情况。
- **中点算法**借用 rocicorp/fractional-indexing（CC0 公共领域），这是 Figma 一类协作工具常用的做法。我们只复制了需要的 40 行，没有加依赖。

## 验收卡

**怎么看到它**

```bash
git switch step-04-order-key
npm run -s wb -- tail                          # 记下第一句前面的 6 位短码
npm run -s wb -- add --after <短码> 补一句
npm run -s wb -- tail                          # 补的那句出现在第一句下面
```

如果你在第 3 步用 `wb add` 记过东西，第一次运行时库会自动从版本 1 升级到 2，原来的顺序不变。我用第 3 步验收时建的那个库试过：

```
升级前 { user_version: 1 }
2026-12-06 04:12  d6f211  给 Codex 账号派了重构任务，等结果
2026-12-06 04:12  281ac8  想法：开场白要先接上次停在哪
--- 插到第一句后面：--after d6f211 ---
2026-12-06 04:12  d6f211  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 04:12  281ac8  想法：开场白要先接上次停在哪
升级后 { user_version: 2 }
```

短码写错时的提示：

```
wb add --after: no block ends with zzzzzz
```

**测试证据**

先写测试（红）：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../packages/core/src/order-key.ts'
✖ a block can be inserted between two others
✖ inserting after the last block is the same as appending
✖ inserting 200 times right after the same block keeps the order
✖ a database made by step 3 is upgraded in place, keeping its order
ℹ tests 12
ℹ pass 7
ℹ fail 5
```

写完代码（绿）：

```
✔ between gives a key strictly between its neighbours, again and again
✔ between handles an open end
✔ appending 100k keys stays short and sorted, even when the clock stalls
✔ a clock that jumps backwards still appends after the last key
✔ a block can be inserted between two others
✔ inserting after the last block is the same as appending
✔ inserting 200 times right after the same block keeps the order
✔ a database made by step 3 is upgraded in place, keeping its order
✔ add --after puts the new line right after the one named by its code
…（第 3 步的 7 个测试照旧通过）
ℹ tests 16
ℹ pass 16
ℹ fail 0
```

升级测试里，第 3 步的表结构是**原样抄进测试的**，而不是调用当前代码去建。这样即使以后有人改了迁移代码，这个测试也能发现"旧库升级不了了"。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 怎么表示位置 | 字符串顺序键（分数索引） | 整数位置；链表（每块记"下一块是谁"） | 整数每插一次要改后面所有行，同步时冲突多；链表要从头走到尾才知道顺序，翻页慢，两台设备同时插还会分叉 | 高：顺序键写在每一行里 |
| 追加时的 key | 按时间造，固定 11 位 | 一律取中点 | 一律取中点时，key 随追加次数一直变长 | 低：只影响新造的 key |
| 中点算法 | 复制 rocicorp/fractional-indexing 的 40 行（CC0） | 直接装这个 npm 包；自己从零写 | 装包要为 40 行多一个依赖；从零写，验证阶段已经踩过两次坑 | 低 |
| 同样位置时怎么排 | 先比 `order_key`，相同再比 `id` | 给 `order_key` 加唯一约束 | 以后两台设备离线时，可能各自造出同一个 key；有唯一约束的话同步会失败，按 id 排就能稳定地排出先后 | 低 |
| 给旧库加列 | 重建表 | 加列时给默认值 `''` | 默认值会让"忘了给 key"的代码悄悄写进空字符串，排到最前面却不报错；重建表能保留"不能为空"的约束 | 低 |
| 命令行怎么指定"插在哪" | 显示 id 的最后 6 位当短码 | 显示行号；显示完整 id | 行号会随着插入变化，刚看到的第 3 行下一秒就不是了；完整 id 有 36 位，太长 | 低：命令行只是过渡，第 10 步以后用编辑器 |
| 只支持"插在某块之后" | 是 | 同时支持"插在某块之前" | "之后"已经能插到除最顶上以外的任何位置；最顶上几乎用不到。编辑器需要时再加 | 低 |

**要你拍板的**：无。
