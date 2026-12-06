# 第 3 步：第一张表，能记下一句话

## 上一步做不到什么

仓库有了骨架和自动检查，但还什么都记不下来。这一步要做到：在终端里敲一句话，关掉终端再打开，还能看到它。

## 这次加了什么，为什么能解决

四个小文件，从下往上：

```
packages/core/src/ids.ts       # 生成 id
packages/core/src/content.ts   # 内容的格式
packages/core/src/store.ts     # 数据库：两张表，两个方法
packages/cli/src/main.ts       # 命令行：wb add / wb tail
```

**1. 表**：`blocks` 存每一句话，`spaces` 现在只有一行，记录"这本流水账"是哪一本。

```sql
CREATE TABLE spaces (
  id         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE blocks (
  id         TEXT PRIMARY KEY,               -- UUIDv7：到哪都不重复，按时间排序
  space_id   TEXT NOT NULL REFERENCES spaces(id),
  content    TEXT NOT NULL,                  -- JSON：{ v: 1, runs: [...] }
  created_at INTEGER NOT NULL
);
```

**2. 两个方法**：`add` 在最底下追加一块；`tail(n)` 取最后 n 块，按从旧到新的顺序返回，也就是页面最底部的样子。

```ts
add(content: Content): Block
tail(limit: number): Block[]   // ORDER BY id DESC LIMIT ?，再倒过来
```

**3. 命令行**：

```
wb add <一句话>    在最底下记一句
wb tail [n]        看最后 n 句（默认 10）
```

## 为什么会想到这样写

这一步最重要的不是"能记下来"，而是**三样从第一天起就定下、以后不推翻的东西**（见 [里程碑](../milestones.md)）。它们现在看起来有点多余，但以后再改，就要动每一行数据。

- **id 用 UUIDv7，不用自增数字。**
  - 自增数字只在一个数据库里不重复。以后手机和 Mac 各自离线写，都会生成 id = 5，同步时就撞了。UUIDv7 在任何设备上生成都不会重复。
  - UUIDv7 的开头是时间戳，所以按 id 排序就是按时间排序。上面库里两行的 id 都以 `01a24aa0-8` 开头，就是同一时刻生成的。
  - 同一毫秒内生成多个时，中间有一个计数器保证顺序。测试里一毫秒生成 1000 个，顺序和生成顺序完全一致。
- **每一行带 `space_id`。** 现在一个文件只有一本流水账，看起来多余。但以后要共享时，如果表里没有这一列，就得给所有历史数据补上。现在加只是多一列。
- **内容存我们自己的 JSON，不存纯文本。** `{"v":1,"runs":[{"t":"..."}]}`：
  - `v` 是格式版本，以后改格式时用来区分新旧；
  - `runs` 是一段段文字，以后加粗、链接、引用都挂在某一段上。

  现在只有纯文字。但第 11 步接上 Tiptap 编辑器、第 30 步做手机端、第 20 步接 AI 时，大家都读写这同一种格式，不依赖编辑器自己的数据格式。

还有一样是这一步自己的远见：**从第一张表起就用"迁移"。** 每次改表结构，都在 `MIGRATIONS` 列表末尾加一条，数据库里用 `user_version` 记住已经执行到第几条。这样第 4 步加 `order_key` 时，你用第 3 步建的库文件也会自动升级，数据不丢。

```ts
for (let i = done; i < MIGRATIONS.length; i++) {
  BEGIN; 执行第 i 条; user_version = i + 1; COMMIT;
}
```

**现在的局限**（这些故意留给后面的步骤）：

- 只能往最后追加。排序靠 id，也就是创建时间，没法在两句中间插一句。这是第 4 步。
- 不能改，也不能删。
- 改动没有留下记录。这是第 5 步。

## 验收卡

**怎么看到它**

```bash
git switch step-03-blocks
npm install
npm run -s wb -- add 给 Codex 账号派了重构任务，等结果
npm run -s wb -- add 想法：开场白要先接上次停在哪
npm run -s wb -- tail
```

会看到：

```
2026-12-06 04:12  给 Codex 账号派了重构任务，等结果
2026-12-06 04:12  想法：开场白要先接上次停在哪
```

数据默认存在仓库的 `.local/dev.db` 里（不进 git）。设置环境变量 `WASTEBOOK_DB` 可以换一个文件。库里的样子：

```
user_version: 1
id                                     space_id                               content
01a24aa0-89dc-7000-8610-a5af66d6f211   01a24aa0-89d9-7000-b7d4-3cda29d05d0a   {"v":1,"runs":[{"t":"给 Codex 账号派了重构任务，等结果"}]}
01a24aa0-8aaa-7000-99e2-ac8a20281ac8   01a24aa0-89d9-7000-b7d4-3cda29d05d0a   {"v":1,"runs":[{"t":"想法：开场白要先接上次停在哪"}]}
```

**测试证据**

先写测试，再写代码。写代码之前（红）：

```
SyntaxError: The requested module '../src/index.ts' does not provide an export named 'Store'
Error: Cannot find module '.../packages/cli/src/main.ts'
ℹ tests 3
ℹ pass 1
ℹ fail 2
```

写完之后（绿）：

```
✔ add then tail, through the command line
✔ core loads as TypeScript without a build step
✔ tail returns the last blocks, oldest first
✔ blocks survive closing and reopening the file
✔ every block carries the space id, and the space stays the same across reopen
✔ content is stored as our portable JSON
✔ ids made in the same millisecond still sort in creation order
ℹ tests 7
ℹ pass 7
ℹ fail 0
```

第 2 步的类型检查第一次派上了用场：`ids.ts` 里有一行 `b[8] & 0x3f`，Node 照样能运行，但 `tsc` 报了 `Object is possibly 'undefined'`（`noUncheckedIndexedAccess`）。已经修了。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 数据库 | Node 自带的 `node:sqlite` | `better-sqlite3`；直接存 JSON 文件 | `better-sqlite3` 是外部依赖，还要针对 Electron 重新编译；JSON 文件撑不住几十万块（验证原型 1 用的就是 `node:sqlite`，100 万块翻页 0.6 毫秒） | 中：查询语句都是标准 SQL，换驱动主要是改连接那几行 |
| id | UUIDv7 | 自增整数；UUIDv4（完全随机） | 自增在多设备时会撞；v4 不能按时间排序 | 高：id 写在每一行里，也会被其他行引用 |
| 一本流水账怎么表示 | `spaces` 表，只有一行 | 不建表，`space_id` 写死一个常量；放在单独的配置文件里 | 写死常量，以后多本时要改数据；配置文件和数据库分开放，容易对不上 | 低 |
| 内容格式 | 自己的 JSON `{v, runs}` | 纯文本；Markdown；编辑器的原生 JSON | 纯文本以后放不下格式和引用；Markdown 要解析，而且容易有歧义；编辑器原生格式会把我们绑死在一个编辑器上（ADR 0002） | 高：所有历史数据都是这个格式 |
| 改表结构的方式 | `MIGRATIONS` 列表加 `user_version` | `CREATE TABLE IF NOT EXISTS`；迁移工具库 | `IF NOT EXISTS` 只能建新表，不能给旧表加列；工具库是外部依赖，而一个数组就够了 | 低 |
| 命令行放哪 | 单独的包 `packages/cli` | 放在 core 里 | core 不该知道命令行参数和屏幕输出；以后 Electron 也只用 core | 低 |
| 开发时的数据放哪 | 仓库里的 `.local/dev.db`（不进 git） | 直接放到以后桌面版的位置 `~/Library/Application Support/Wastebook/` | 块永远不硬删除（ADR 0001），开发时随手试的句子会永远留在你真正的流水账里。到第 10 步做桌面版时，再定正式的数据位置 | 低 |

**要你拍板的**：无。
