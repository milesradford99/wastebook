# ADR 0001：数据模型与 agent 访问层

- 状态：**已批准**（用户，2026-12-06）
- 日期：2026-12-06
- 范围：底座。所有上层功能（编辑、召回、建议、同步、以后的共享）都建在它上面。
- 修改：[ADR 0004](0004-items-and-panel.md)（2026-12-08）改了解读层、硬规则 1 和 2、Agent 访问层、威胁分析第 2 条。下面原文不动，改到的地方各加了一句说明。

## 背景

- 只有一个页面，从上往下无限写；块可以嵌套。
- 多设备：Mac 是"大脑"（本地计算和 agent 调用），手机是 PWA（记录和查看），云端只做存储共享。
- 共享暂缓，但 schema 不能假设只有一个用户。
- AI 要能在无限增长的内容上持续工作，成本必须和**新增**内容成正比，而不是和**总量**成正比。
- dayofflow 的教训：AI 不能悄悄改用户确认过的东西；每次运行要能追溯；用行为数据而不是印象来评估。

## 备选方案

| | A 状态表 + 操作日志（推荐） | B 纯事件溯源 | C 三元组图存储 |
|---|---|---|---|
| 做法 | 表里存当前状态；另有一张只追加的操作日志，记录每一次变更 | 事件是唯一真相，所有表都是从事件重放出来的投影 | 一切都是"实体-属性-值"（Datomic、Logseq DB 的做法） |
| 对 agent | 用日志序号做游标，"上次运行后变了什么"一查就有；当前状态直接查表 | 最灵活，可以任意重放 | 查询灵活，加新属性不用改表 |
| 代价 | 状态和日志要在同一事务里写，保持一致 | 事件格式一旦定下很难改；历史越长，重建越慢；调试难 | 查询性能和复杂度高；Logseq 做了好几年还在 Beta |
| 依赖 | 只要 SQLite / Postgres | 通常要引入事件溯源框架 | 要么自己写查询层，要么引入专门的库 |

选 A：它拿到了 B 最有用的部分（日志可追溯、可增量处理、可撤销），但不承担 B 的重放成本。C 的"属性随时扩展"用下面的 `facts` 表在 A 里实现。

## 决定：四层分开

| 层 | 内容 | 谁写 | 同步 |
|---|---|---|---|
| **内容层** | 块（用户写的和 AI 写的） | 用户、AI | 同步 |
| **解读层** | 线索、归属、状态、调度、其他推断 | AI 提议，用户确认或纠正 | 同步 |
| **派生层** | 全文索引、向量、摘要、上下文包缓存 | 本地程序 | **不同步**，随时可以重建 |
| **日志层** | 操作日志、浮现记录、agent 运行记录 | 系统 | 操作日志同步；运行记录只留本地 |

### 硬规则

1. **Agent 不能修改或删除用户写的块**，只能新建自己的块和改解读层。工具层拦一道，数据库触发器再拦一道。
2. **用户优先**：用户确认过的解读（`confirmed = 1`），AI 不能覆盖，只能另外提一条"建议"。

> ADR 0004 起：硬规则 1 只管我们自己的 AI；有 bash 的外部 agent 当成你的手（它能直接打开数据库，拦不住）。硬规则 2 变成"你最新的回应和评论说了算"，它们是流水账里的块，不是解读层上的 `confirmed`。
3. **一切变更都写操作日志**，包括 AI 的。任何 AI 改动都能按运行 id 整批撤销。
4. **派生数据不能是唯一副本**。删掉派生层，从内容层和解读层能完整重建出来。
5. 每张表都带 `space_id`，作者都指向 `principals`。AI 和以后的外部 agent 都是 principal，和人走同一套权限。

## Schema（草稿）

本地 SQLite 和云端用同一套结构。id 都用 UUIDv7（全局唯一，并且按时间有序）。

```sql
-- 身份
spaces     (id, created_at)
principals (id, space_id, kind,          -- human | agent | external（例如"A 账号"，可以被派活）
            name, meta JSON)

-- 内容层
blocks (
  id, space_id,
  parent_id,                 -- NULL = 主流的顶层
  order_key TEXT,            -- 分数索引，移动块只改这一个值
  author_id,                 -- → principals
  kind,                      -- text|heading|todo|list|quote|code|image|divider|embed
                             -- |ai_opening|ai_question|ai_suggestion
  content JSON,              -- 不绑定任何编辑器框架的富文本格式，换框架不用迁移数据
  plain_text TEXT,           -- 给全文搜索和 agent 读
  props JSON,                -- 例如待办是否勾选、标题级别
  reply_to,                  -- 回答的是哪个 AI 提问块
  lifecycle,                 -- live|faded|archived（AI 块用）
  created_at, updated_at, deleted_at,   -- 删除是软删除，留墓碑以便同步
  rev INTEGER                -- 每改一次加 1，用于冲突检测
)

-- 解读层（ADR 0004 起：threads、memberships 换成事项和相关的块，全是 AI 写的，
--   你的回应和评论在 blocks 里；facts、schedule 先不做；summaries 留到第 32 步）
threads (
  id, space_id, title,
  state,                     -- doing|in_flight|idea|later|done|dropped|note
  state_by, state_confirmed, -- 谁定的、用户是否确认过
  delegated_to,              -- 在途时派给了谁（→ principals，kind=external）
  expected_at,               -- 预计什么时候该有结果
  created_at, updated_at, closed_at
)
memberships (block_id, thread_id, source, confidence, confirmed, run_id)
facts (                       -- 可扩展的推断：块的类型、提到的人和项目、隐含日期……
  id, space_id, subject_type, subject_id, key, value JSON,
  author_id, run_id, confidence,
  evidence JSON,             -- 依据了哪些块
  status,                    -- proposed|accepted|rejected|superseded
  created_at
)
schedule (thread_id, policy, -- srs|expected|review
          next_at, step, last_surfaced_at, snooze_until)

-- 日志层
ops (
  space_id,
  seq INTEGER,               -- 服务器分配，同一个 space 内单调递增；本地未上传时为空
  id,                        -- 客户端生成，用于去重
  actor_id, device_id, run_id, at,
  entity, entity_id, kind,   -- create|update|move|delete|confirm|revert
  patch JSON, base_rev
)
surfacings (                  -- 每一次浮现，就是行为日志，也是评估数据
  id, space_id, thread_id, block_id,
  exit,                      -- opening|next|echo|view
  reason,                    -- "为什么是现在"
  at, response,              -- done|still|later|drop|NULL（无回应）
  response_block_id, responded_at, run_id
)
agent_runs (                  -- 只留本地
  id, role, model, prompt_version,
  input_from_seq, input_to_seq,
  context_tokens, output_tokens, cost, latency_ms,
  status, error, trace JSON, created_at
)

-- 派生层（只在本地，可重建）
blocks_fts  -- SQLite FTS5，索引 plain_text
embeddings  (block_id, model, content_hash, vector)
summaries   (id, scope, scope_id,   -- scope = thread|day|week
             upto_seq, text, model, run_id)
```

说明：

- 日期分隔线是显示时算出来的，不存。
- 无限滚动按 `(space_id, parent_id, order_key)` 分段加载；子块跟着父块一起加载。
- 线索标题和一句话摘要放在 `threads` 里同步，手机能直接显示；长摘要和每日、每周汇总只放在本地派生层。

## 实现说明（2026-12-06，验证原型阶段的 `packages/core`；正式代码按 [里程碑](../milestones.md) 重新一步步长出来）

- 硬规则 1、3 和"用户确认过的不能被 AI 覆盖"都由 SQLite 触发器强制执行，`Store` 只是方便调用的一层。直接写 SQL 绕过 `Store` 也会被拦下；测试里专门验证了这一点，并且确认了拿掉触发器后这些拦截就失效。
- `ops` 多了一列 `lseq`（本地自增序号）。UI 和 agent 的游标都用它；`seq` 只用于和服务器同步。
- `blocks` 用显式的 `rid INTEGER PRIMARY KEY` 给全文索引当 rowid。隐式 rowid 在 VACUUM 时可能变化，会让外部内容的全文索引错位。
- 追加时用基于时间的排序键；同一毫秒内连续追加时，后备键被限制在"下一毫秒的前缀"之下（测试里用每毫秒 10 次追加跑了 10 万次）。

## 同步

> 2026-12-12 起计划改了（你定的，见[里程碑](../milestones.md)第五组）：服务器先是你的 Mac，手机通过 Tailscale 连它，不上云；只有 Mac 一个库，Mac 的 `lseq` 就当同步序号，不另加 `seq`。上面"背景"里的"云端只做存储共享"和下面的"云端只需要两样东西"要等以后真的上云才对。冲突的规则不变。第 33c 步写 ADR 0005，批了以后这里改成指向它。

- 客户端先写本地，同时把操作放进待上传队列；联网后按顺序上传。
- 服务器检查 `base_rev`：
  - 块内容冲突：两个版本都保留，后到的那个变成相邻的"冲突副本"块，交给用户合并；
  - 解读层冲突：按硬规则 2 处理（用户确认过的优先）。
- 拉取：取 `seq > 本地游标` 的所有操作。
- 云端只需要两样东西："追加操作并分配序号"和"按序号读取"。选 Supabase 还是 Cloudflare 都满足，这个 ADR 不受影响。

## Agent 访问层

> ADR 0004 起：读写都走命令行 `wb`。外部 agent 通过 skill 用 bash 跑它；我们自己的 AI 只拿到 `wb` 这一个工具。下面这张工具表不再照做。

Agent 不直接写 SQL，只能通过带 schema 校验的工具读写。工具不按角色分组，所有角色看到同一份列表（利于 prompt 缓存），权限在执行时检查。

| 读 | 写（只能写解读层和 AI 块） |
|---|---|
| `changes_since(cursor)` | `propose_membership(block, thread, confidence, evidence)` |
| `search(query, filters, limit)` 全文 + 语义 | `set_thread_state(thread, state, evidence)`：用户确认过的只能变成建议 |
| `read_blocks(ids)` | `set_schedule(thread, policy, next_at)` |
| `read_thread(id, token_budget)` | `write_ai_block(kind, thread, reply_to, why_now)`：计入每日注意力预算 |
| `list_loops(state, due_before)` | `record_surfacing(...)` |
| `get_digest(scope)` | |

以后其他 AI 汇报进度（路线图第 3 层），用的是同一套工具，只是开放的权限更少。

## 无限增长的上下文

一句话：**永远不把整条流塞给模型，每次只组装一个有预算的上下文包。**

1. **固定前缀**（逐字节不变，命中 prompt 缓存）：系统提示、工具列表、用户的长期偏好。
2. **最新一份周汇总**。
3. **相关线索的摘要**。
4. **到点和在途的事**：只列标题、状态、最后一次动静。
5. **原始块**：触发这次运行的块，加上最近 N 块，再加上检索出的前 k 块，填到预算为止。
6. 不够的话，agent 自己用 `read_thread`、`search` 去查。

摘要按操作日志的游标增量更新：只有 `upto_seq` 之后被改动过的线索才重新总结。所以每天的成本跟**当天写了多少**成正比，跟历史总量无关。

## 性能目标（要用验证原型实测）

- 本地 100 万个块：打开到光标就绪 < 300ms；滚动分段加载每段 < 16ms。
- 一次增量同步（100 个操作）< 1s。
- 开场白：首字出现 < 3s，模型调用可以等打开页面后再异步补上。
- 每日模型费用有上限，具体数字等用户定。

## 威胁分析

- **要保护的东西**：用户的私人想法；模型 API 密钥。
- **不可信的输入**：粘贴进来的网页或文本；以后接入的 AI 汇报和 GitHub 内容。
- **前三种滥用及对策**：
  1. 有人在粘贴内容里藏指令，诱导 agent 改状态或写误导性的块 → agent 碰不到用户写的内容；所有改动都带证据、写日志，可以按运行 id 撤销。
  2. 把私人内容发到外部 → v0.1 的 agent 除了模型 API 之外没有任何联网工具，读本地内容和外发数据这两种能力不会出现在同一次运行里。
     （ADR 0004 起：外部 agent 一般能联网，这条对它守不住；装不装 skill 由你在设置里手动决定。我们自己的 AI 照旧。）
  3. 密钥泄露 → 密钥只放在 Mac 本地，不同步、不进日志、不进上下文。

## 后果

- 好处：
  - 上层功能都只是在"读解读层、写 AI 块"，可以一点点往上加；
  - 换编辑器框架、换云存储，都不用迁移数据；
  - 共享以后只需要加权限，不用改 schema。
- 代价：
  - 每次写入要同时写状态和日志；
  - 操作日志会一直增长，需要定期压缩（按快照截断，旧日志归档）。
- **怎么撤回这个决定**：操作日志记录了全部历史，可以重放到任何新的 schema 里。

## 先做的验证原型（有时间上限，做完就删，结果写回这里）

1. 生成 100 万个假块，测本地 SQLite 的分段加载和全文搜索。**已完成**，结果见下。
2. 用 dayofflow 的真实记录当素材，测上下文包在不同预算下，开场白的质量和费用。**已完成**，见 [验证原型 3](../research/2026-12-06-recall-replay.md)。

### 验证原型 1 结果（2026-12-06）

环境：Apple M1 Pro、32GB 内存，Node 24.18 自带的 `node:sqlite`（SQLite 3.53.1），WAL 模式。数据是 100 万个合成块（约 85% 顶层、15% 子块，中英混排，每块 20–80 个字），按本 ADR 的 schema 建表。原型脚本和数据库做完即删。

| 测什么 | 结果 |
|---|---|
| 打开数据库 | 0.16ms |
| 取最底部 100 个顶层块（打开即停在底部） | 0.6ms |
| 取这 100 块的子块 | 0.33ms（用 `parent_id IN (SELECT value FROM json_each(?))`；写成 JOIN json_each 不走索引，5 万块时就要 271ms） |
| 往上滚一段（100 块） | 平均 0.17ms |
| 跳到很早的日期 | 平均 0.14ms |
| 写一个块 + 一条操作日志（同一事务） | 平均 0.04ms |
| 搜索，默认分词器 | 0.3–1ms，但**中文句子中间的词搜不到** |
| 搜索，trigram 分词器 | 0.01–0.1ms，**3 个字以上的中文能搜到，2 个字的搜不到** |
| 2 个字的中文用 `LIKE` 全表扫描 | 492ms |
| 体积 | 块表 509MB，trigram 索引 340MB，FTS 自带的文本副本每份 236MB |
| 写入 100 万块 / 建 trigram 索引 | 7.6s / 37.8s，峰值内存 150MB |

结论：

1. **在桌面端，无限滚动的数据库部分不是瓶颈**，不同位置都在 1ms 以内。真正的风险转移到了两处：编辑器的虚拟化渲染，以及手机端的浏览器 SQLite（PWA 里的 wa-sqlite/OPFS 慢得多，而且这次没测）。
2. **中文搜索必须用 trigram 分词器。** 默认分词器把一整句连续的中文当成一个词，搜不到句子中间的词。trigram 搜不了 2 个字的词（比如"登录"），所以：
   - 1–2 个字的查询，退回到 `LIKE` 全表扫描，按时间倒序、限条数。以实际规模算，10 万块时大约 50ms，可以接受；
   - 再往后，用语义搜索补上；如果规模大到 LIKE 也慢了，再考虑二元分词或结巴这类分词扩展（到时候要做依赖检查）。
3. **体积要省**：FTS 不要自带文本副本，改成外部内容表（external content）。这要求 `blocks` 表保留 rowid，所以去掉 `WITHOUT ROWID`。云端只存 `content`，不存 `plain_text`，因为 `plain_text` 可以从 `content` 算出来。
4. **实际规模**：按每天 50–100 个块算，100 万块要写 27–55 年。几年的量约 10 万块，本地不到 100MB。云端只存内容，免费额度够用很多年。
5. **新增的设计要求**：手机端不保存全量，只保留部分副本（最近 N 天 + 所有没结束的线索 + 线索摘要），更早的内容按需向云端或 Mac 拉取。这一条留给手机端的验证原型。
