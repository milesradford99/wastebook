# 第 5 步：操作日志，每次改动先记一笔

## 上一步做不到什么

到第 4 步为止，数据库只知道"现在是什么样"，不知道"是怎么变成这样的"。以后有三件事都要问同一个问题，"从某一刻起，改了什么"：

- **同步**（第 28 步）：手机上次同步到哪了？之后 Mac 上改的那些要发过去。
- **AI**（第 20 步起）：昨天整理到哪了？今天只看新写的，不能每次把几万块都重读一遍。这就是 ADR 0001 里"花费只跟新写的内容成正比"的前提。
- **撤销和追查**：这句话什么时候被谁改过？

第 4 步答不了这个问题。而这些记录必须从第一天就有，事后补不出来，所以要赶在界面、同步和 AI 出现之前加上。

## 这次加了什么，为什么能解决

**1. 一张只能追加的账本 `ops`**：每一笔记下什么时候、对哪一块、做了什么、改了哪些字段。

```sql
CREATE TABLE ops (
  lseq      INTEGER PRIMARY KEY AUTOINCREMENT,  -- 本机的第几笔；"从第几笔之后"就用它
  id        TEXT NOT NULL UNIQUE,               -- UUIDv7，以后在别的设备上也能认出这一笔
  space_id  TEXT NOT NULL,
  at        INTEGER NOT NULL,
  entity    TEXT NOT NULL,                      -- 现在只有 'block'
  entity_id TEXT NOT NULL,
  kind      TEXT NOT NULL,                      -- 现在只有 'create'
  patch     TEXT NOT NULL                       -- 这一笔设了哪些字段（JSON）
);
```

**2. 先记账，再改块，两步捆在一个事务里**：要么都成功，要么都不算。

```ts
return this.tx(() => {
  const orderKey = …;
  const lseq = this.appendOp(now, block.id, 'create', { content, order_key, created_at });
  INSERT INTO blocks (…, last_op_lseq) VALUES (…, lseq);
});
```

每一块多了一列 `last_op_lseq`，指向"让它变成现在这样的那一笔"。

**3. 数据库自己守规矩**（触发器），不靠代码自觉：

| 触发器 | 拦住什么 |
|---|---|
| `blocks_insert_needs_op` | 新块没有对应的 create 记录 |
| `blocks_update_needs_op` | 改块却没有新记一笔（第 6 步"编辑"会用到） |
| `blocks_no_hard_delete` | 真的删掉一块（第 7 步做软删除） |
| `ops_no_update` / `ops_no_delete` | 改账或撕账 |

**4. 读的那一面**：`changesSince(第几笔, 最多几条)`，以及命令行 `wb log [第几笔]`。

**5. 迁移第 3 条**：旧库里已有的每一块，都补记一笔 create，按当初写的时间顺序记。这样账从第一块开始就是完整的。

## 为什么会想到这样写

- **为什么要用触发器**：AGENTS.md 里写"改块前先记账"只是约定。以后有 AI、同步代码、各种脚本都会碰数据库，总有一处会忘。触发器放在数据库里，谁也绕不过去。我做过一次反向验证：把触发器删掉，直接用 SQL 改块就成功了，而账上一笔都没有。所以真正守住规矩的就是触发器。

  ```
  有触发器： blocks: a change must follow its op
  删掉触发器后：改成功了，日志里却没有记录，ops 条数 = 1
  ```

- **为什么要放进事务**：如果先记了账、写块时失败（比如磁盘满了），账上就多出一笔"创建了一块根本不存在的块"。测试 `if writing the block fails, its op is not kept either` 故意让写块失败，确认账也一起撤销了。顺带也修了一个第 4 步留下的隐患：算顺序键（读邻居）和写入原来分成两步，两个进程同时插到同一个空隙时，可能算出同一个键。现在两步放在同一个 `BEGIN IMMEDIATE` 事务里，第二个进程会等第一个写完。
- **为什么用 `lseq` 当游标，不用时间**：时间会重复，时钟也会往回跳；`lseq` 只增不减，而且永远不重用（`AUTOINCREMENT`）。"给我第 3 笔之后的"这个问题永远有确定的答案。
- **账本是历史，`order_key` 是位置**：补记旧账时，我一开始按页面顺序补，结果账上第 2 笔的时间（04:24）比第 3 笔（04:12）还晚。改成按写的时间补：账本回答"什么时候发生了什么"，页面顺序本来就由 `order_key` 负责，两者不用混在一起。
- **现在只有 `create` 一种记录**：编辑（第 6 步）、删除（第 7 步）、移动（第 8 步）各自加上自己那一种。`blocks_update_needs_op` 已经先放好了，第 6 步只需要真正去用它。
- **还没有"谁"做的**：账上暂时没有作者。第 19 步加 `principals`（人和 AI 都是作者）时，会给账本加 `actor_id`，旧账统一补成"你"。在那之前，只有你一个人在写。

## 验收卡

**怎么看到它**

```bash
git switch step-05-ops
npm run -s wb -- log            # 你之前记的每一句，都补上了一笔 create
npm run -s wb -- add 再记一句
npm run -s wb -- log 3          # 只看第 3 笔之后的
```

我用一个第 4 步状态的库（3 句话，其中一句是后来插到中间的）跑了一遍：

```
$ wb log
#1  2026-12-06 04:12  create  d6f211  给 Codex 账号派了重构任务，等结果
#2  2026-12-06 04:12  create  281ac8  想法：开场白要先接上次停在哪
#3  2026-12-06 04:24  create  b594b4  补一句：Codex 那边要先给它看 ADR 0001
$ wb tail
2026-12-06 04:12  d6f211  给 Codex 账号派了重构任务，等结果
2026-12-06 04:24  b594b4  补一句：Codex 那边要先给它看 ADR 0001
2026-12-06 04:12  281ac8  想法：开场白要先接上次停在哪
```

账按时间排，页面按位置排。

绕过 `Store`、直接对库写 SQL：

```
UPDATE blocks SET → blocks: a change must follow its op
DELETE FROM blocks → blocks are never hard-deleted
UPDATE ops SET → ops are append-only
```

**测试证据**

先写测试（红）：

```
✖ adding a block first writes one op, and the block points at it
✖ changesSince reads what changed after a cursor, in order, a page at a time
✖ a block cannot be written without its op, even with raw SQL
✖ the op log is append-only
✖ if writing the block fails, its op is not kept either
✖ a database made by step 4 gets a create op for every existing block, …
ℹ tests 22
ℹ pass 16
ℹ fail 6
```

写完代码（绿）：

```
ℹ tests 23
ℹ pass 23
ℹ fail 0
```

（多出来的一个测试是 `wb log`。）

**改了一处旧测试**：第 4 步的"旧库升级"测试原来断言升级后 `user_version` 等于 2。现在升级会一路走到 3，所以改成断言等于新导出的 `SCHEMA_VERSION`（迁移条数）。这样以后每加一条迁移，这个测试不用再改，而它检查的"旧库能升级、顺序不变"一点没放松。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 怎么记录变化 | 状态表 + 只追加的操作日志（ADR 0001 已批准） | 只存状态；只存日志、状态靠重放算出来（事件溯源） | 只存状态，答不了"从某一刻起改了什么"；纯日志每次读都要重放，翻页会慢 | 高：同步和 AI 都建立在它上面 |
| 规矩靠什么守 | 数据库触发器 | 只靠 `Store` 的代码 | 代码会被绕过，反向验证已经证明了这一点 | 低 |
| 游标 | `lseq`（本机自增，永不重用） | 时间戳；op 的 UUIDv7 | 时间会重复、会回跳；UUIDv7 在多设备合并后不保证是本机的先后顺序 | 中 |
| patch 写什么 | 这一笔设了哪些字段，用表里的列名 | 存整行的快照；存"前后差异" | 整行快照会随着列变多而越来越大；"前后差异"在同步合并时更难处理 | 中：旧账保持原样，新的种类可以用新写法 |
| 旧数据怎么办 | 迁移时按写的时间补记 create | 不补，账从升级那一刻才开始 | 不补的话，AI 和同步看不到升级以前写的东西 | 低 |
| 作者 | 暂时不记，第 19 步再加 | 现在就加 `actor_id` | 现在只有你一个人，加了也只有一个固定值；第 19 步会补齐旧账 | 低：加一列，再补一个默认值 |

**要你拍板的**：无。
