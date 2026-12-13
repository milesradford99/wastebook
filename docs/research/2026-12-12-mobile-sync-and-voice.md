# 调研：手机同步（走 Tailscale）和录音块

2026-12-12。只做了调研，没有改代码。依据：`main` 上的 `docs/milestones.md`、`docs/roadmap.md`、ADR 0001 和 0004、`.claude/rules/core.md`、`packages/core/src/store.ts`、`packages/desktop/src/{app,panel,images}.ts`、`package.ts`，以及文末列出的外部资料。

## 结论

- **同步**：有了 Tailscale，第 34 步的"云端存储"可以先不做，**Mac 自己当服务器**。手机用 PWA，打开的是 Mac 上 `tailscale serve` 出来的 https 地址，这个地址只在你自己的 tailnet 里能访问。冲突照搬现在的规矩：手机上的每一笔改动都交给 Mac 上的 `Store`，过同一套 rev 检查；对不上就两版都留，绝不覆盖。只要 Mac 是唯一的数据库，第 33 步留下的两个问题（同时移动可能成环、"最新"按本地 rid 排）基本就不存在了。
- **录音**：加一种新块 `audio`。录音文件和图片一样放在 `files/`，按内容指纹命名。**块里的文字就是转写稿**，所以搜索、`wb` 和 AI 不用改就能读到。录音用浏览器自带的 MediaRecorder，Mac 窗口和手机 PWA 共用一套代码。格式优先用 m4a（AAC），转写建议在 Mac 本地做。
- **先分清两件事**：如果只是想"说话变成字"，iPhone 键盘和 macOS 自带的听写现在就能往块里输，不用开发。录音块解决的是"把声音本身留下来"。

---

## 一、现在到哪了

- 版本 **0.18.7**（2026-12-10）。第一组、第二组（存储、编辑器，第 1 到 18e 步）都做完了。第三组（用 Claude Code 整理）做到了 **第 25c 步**。下一步按计划是 **第 26 步**：拿你的真实历史做一套回放题，把整理磨准。
- 最近合并的 PR：#39 第 25c 步（点空白处新建一块、空块保留）、#38 第 18e 步（skill 可以装到 Claude Code、Codex、Antigravity、WorkBuddy）、#37 README、许可证（AGPL-3.0）和图标、#36 日期分段修复、#35 第 24、25 步（事项两头相连、纠正 AI）、#34 第 22 步面板、#33 第 21 步 `wb review`、#32 第 20 步。
- 第五组（第 33 到 35 步：同步协议、云端存储、手机 PWA）还没开始。路线图里手机端一直定的是 PWA。

和这次调研直接相关的现状：

| 现有的 | 对同步和录音意味着什么 |
|---|---|
| `ops` 只追加，每笔有 UUIDv7 的 `id`、本地序号 `lseq`、`base_rev`、改了哪些列（`patch`） | 同步要的历史从第 5 步起就是全的。**目前没有 `device_id`**，看不出一笔改动来自哪台设备 |
| 每块有 `rev`，改的时候要带上读到时的 rev，对不上就抛 `ConflictError`；AGENTS.md 规定不许"重读 rev 再覆盖" | 手机的改动直接走这条路，冲突处理也就有了 |
| 块 id 用 UUIDv7，追加用 `appendKey`（按时间），排序用 `(order_key, id)` | 手机在末尾新建的块，和 Mac 上同时写的几乎不会撞 |
| 图片在 `files/`，文件名是 SHA-256，写下后不改不删 | 录音照这个办；同步时按名字就知道对方缺哪个文件 |
| 时区存在数据库里（`spaces.time_zone`） | 手机和 Mac 按同一个时区分日子 |
| App 和 `wb` 已经能同时写同一个文件（`busy_timeout`、`BEGIN IMMEDIATE`） | 再多一个同步服务进程，也是这个模式 |
| 面板每隔一会儿看一次 `max(lseq)`，有变化就刷新（`panel.ts`） | **页面本身还不会接上别处写进来的块**（"以后再说"里也记着：命令行改了引用的块，窗口要等下次读到才变）。手机写的东西要在 Mac 窗口里实时出现，这块得补 |
| 窗口的 CSP 是 `img-src wb-file:`，没有 `media-src` | 录音要加 `media-src wb-file:` |

---

## 二、手机同步（走 Tailscale）

### Tailscale 能提供什么

- **只在 tailnet 里可见的 https 地址**：在 Mac 上跑 `tailscale serve --bg --https=443 localhost:<端口>`，就得到 `https://<mac名>.<tailnet>.ts.net/`。证书自动签发，到 Tailscale 这一层就解密，加了 `--bg` 重启后也会自己恢复。这个地址只有 tailnet 里的设备能打开，**千万不要用 Funnel**，那是对公网开放的。Mac App Store 版和独立版的 Tailscale 都能这样转发端口。第一次用 HTTPS 时，要在管理后台打开 MagicDNS 和 HTTPS 证书（第一次跑 `serve` 会提示，这个我没逐项核实）。
- **免费的身份信息**：经过 Serve 转发的请求会带上 `Tailscale-User-Login` 等请求头，Serve 会先把客户端伪造的同名头删掉。前提是 Wastebook 的服务**只监听 127.0.0.1**，否则别人可以绕过 Serve 直连并自己伪造这个头。打了 tag 的设备不会带这个头。
- **手机端**：iOS 的 Tailscale App 支持 VPN On Demand，可以按 Wi-Fi 或蜂窝设成 Always，或者设成访问 `*.ts.net` 时自动连上（后者只有在规则为 Do Nothing 时才生效）。
- **代价**：**Mac 睡眠或关机时手机连不上它**。所以手机必须能离线先记下来，等连上了再交。

### 几种搭法

| | A：Mac 当服务器（推荐） | B：一台常开的机器当服务器 | C：直接同步数据库文件 | D：原计划，上云 |
|---|---|---|---|---|
| 做法 | Mac 上的服务提供 PWA 页面和同步接口；手机缓存最近的内容，再加一个待提交的队列 | NAS、树莓派或云主机加入 tailnet 并跑 `wb serve`，Mac 和手机都当客户端 | 用 Syncthing 或 iCloud 同步 `wastebook.db` | Supabase 或 Cloudflare 存操作日志 |
| 什么时候能同步 | Mac 醒着的时候 | 随时 | — | 随时 |
| 冲突 | 只有手机提交的那一笔可能冲突，Mac 当场判 | Mac 自己也成了客户端，两边都要处理冲突，第 33 步的成环、排序问题都要解决 | 两边同时写 SQLite 文件会**写坏**，也绕过了操作日志 | 和 B 一样 |
| 你的数据在哪 | 还在 `~/Library/Application Support/Wastebook/`，不动 | 主副本到了别的机器上 | — | 出了家门 |
| 工作量 | 最小 | 大 | — | 大，还要选服务商、做登录 |

选 A。它最小，也守住了"数据位置不变"。B 和 D 以后真需要"Mac 关机时也能同步"再说，A 的接口到时候可以原样搬到服务器上。C 不考虑。

### 方案 A 的细节

**服务放在哪个进程**：两个做法都可以。一是放在 App 主进程里，App 开着才能同步，最简单，设置里加个开关。二是独立的 `wb serve`，用 launchd 常驻，App 没开也能同步；core 只依赖 Node 自带的 `node:sqlite`，不依赖 Electron，这条路走得通。建议先做第一种，把监听本机端口和对外接口写在一个独立模块里，以后挪到 `wb serve` 不用改接口。

**认证，两层**：
1. `Tailscale-User-Login` 必须等于你自己的登录名，服务只监听 127.0.0.1。
2. 配对 token：设置里显示一个二维码，手机扫码后把 token 存下来，Mac 只存它的哈希。这样即使 tailnet 里以后多了别人的设备、共享出去的节点，或者打了 tag 的设备，也读不到你的笔记。哈希存在设置文件里还是数据库里，开工时再定。

**接口（草稿）**：

| 接口 | 做什么 |
|---|---|
| `GET /`、`/app/*` | PWA 本身（静态文件，和 API 同一个来源，不用处理跨域；https 让麦克风能用） |
| `GET /sync/recent?days=N` | 第一次打开，或缓存被清掉以后：拉最近几天的块和面板 |
| `GET /sync/ops?after=<lseq>` | 拉增量。**因为只有 Mac 一个数据库，Mac 的 `lseq` 就能当服务器序号**，不用另加 `seq` 列 |
| `POST /sync/ops` | 交手机上的操作：每笔带 UUIDv7 的 `id`（重复交只算一次）和 `base_rev`。Mac 逐笔走 `Store`，返回每一笔的结果（写下了，或者冲突了、新块的 id） |
| `GET` / `PUT /files/<指纹名>` | 按名字补图片、录音文件；Mac 收到后照现有的方式检查文件头 |
| `GET /panel`，`POST /respond` | 面板只读；表态交给 Mac 跑 core 的 `respond`，校验和按钮完全一样 |
| `GET /search?q=` | 在线时直接用 Mac 的搜索；离线时手机只搜自己缓存里的 |

**冲突怎么处理（结合现在的存储方式）**：手机自己从不合并。它交上去，再把 Mac 的结果拉回来覆盖自己的缓存，也就是路线图里的"服务器为准"。逐种情况：

| 手机做的 | 同时 Mac 上 | 结果 |
|---|---|---|
| 在末尾新建块（手机上最常见） | 也在写 | 不冲突：id 全局唯一，`appendKey` 按时间排，同一毫秒还有 id 兜底 |
| 改一块的字、勾待办、改块的种类（16c 定了勾待办也算改字） | 改了同一块 | `ConflictError`：**两版都留**，手机那一版作为一块新块，紧挨在原块后面（见"要你拍板的" 3）。不重试，不覆盖 |
| 改一块 | 删了这一块或它的上层 | 改动被拒；手机那一版同样另存成一块新块，放在页面末尾 |
| 移动 | 也移动了，凑在一起成了环 | 触发器 `blocks_no_cycle` 拒掉；块留在 Mac 上的位置，手机提示没移成 |
| 折叠 | — | 折叠只是这台设备上的看法，**手机的折叠不往 Mac 交** |
| 在面板上表态（办完了、晚点办……） | 整理换了新的一版 | Mac 收到时跑 `respond`，用当时的 `shown` 检查；被拒（`RespondError`）就把原因原样显示在手机上 |
| 离线时写的块 | — | `created_at` 用手机的时钟，分日子按数据库里的时区；手机时钟稍微不准只会影响排序，不会丢东西 |

**Mac 窗口要能接上别处写进来的块**（这是新工作）：主进程照面板的办法盯着 `max(lseq)`，发现有不是这个窗口写的块，就把它们的 id 发给页面。页面里没在改的块直接换成新内容；正在改的块下次存时会碰到 `ConflictError`，按现有规则标"未存"。`wb edit` 也能用上这一条。

**要加的迁移**：`ops` 加一列 `device_id`，再加一张已配对设备表（如果 token 放进数据库的话）。第 32 步的说明里写着它是"同步之前唯一的一次迁移"，这里等于在同步这一步再加一次，按规矩追加到 `MIGRATIONS` 末尾，用 0.18.x 的库试一遍升级。

**iPhone 上 PWA 的风险**（都只能真机验）：
- Safari 会清掉 7 天没打开的网站存储，加到主屏幕的 App 是否例外，网上说法不一，有人报告依然被清。所以**手机上的待交队列要尽量短命**：一连上就交，界面上显示还有几笔没同步，并请求 `navigator.storage.persist()`。
- iOS 不支持后台同步（Background Sync），只能在打开 App 或切回前台时交。

### 对第五组步骤的影响（建议）

| 步 | 原来 | 改成 |
|---|---|---|
| 33 | 同步协议，先用假服务器 | 同步协议加 Mac 上的本机服务（只监听 127.0.0.1），测试里用一个假手机跑通；顺带做"Mac 窗口接上别处写进来的块" |
| 34 | 真的云端存储 | Tailscale 接入：`serve` 的设置说明、身份头检查、扫码配对。云端挪进"以后再说" |
| 35 | 手机 PWA | 不变：记录、看面板、表态；加上离线队列 |

---

## 三、录音块

### 存法（以后改代价最高）

| | 选 A：新块种类 `audio`，转写稿就是块里的文字（推荐） | B：转写稿放在 props 里或单独一张表 | C：转写稿作为子块 |
|---|---|---|---|
| 例子 | `kind='audio'`，`props={file:'<sha256>.m4a', ms:83000}`，`content` = 转写的话 | `props.transcript` | 录音块下面挂一块文字 |
| 搜索、`wb`、AI | 不用改就能读到 | 都要改，才能读到这段字 | 能读到，但多出一块，挪动时容易分开 |
| 能改 | 和平时改字一样（rev 加 1，可能冲突） | 要做专门的编辑界面 | 能改 |

选 A。理由和第 16c 步一样：块是什么放在 `kind` 和 `props`，字就是字。具体要动的：
- 加一种块要**一次迁移**：触发器 `blocks_kind_known` 里列着允许的种类。还要在 `checkKind` 里加上 `audio {file, ms}`，仿照 `IMAGE_FILE` 写一个 `AUDIO_FILE`（64 位十六进制加 `.m4a` 或 `.webm`）。旧版本会因为库更新而拒绝打开，这正是想要的。
- 文件放在 `files/`，和图片一起。新的取用地址 `wb-file://audio/<名字>`，CSP 加 `media-src wb-file:`。
- 大小：AAC 64 kbps 大约 0.5 MB 一分钟，一小时大约 29 MB。要不要限制最长录多久，开工时定。
- 同步时文件按名字补，和图片一样。

### 怎么录

- **一套代码**：页面里用 `getUserMedia` 加 `MediaRecorder`，Mac 窗口和手机 PWA 都能用。
- **格式**：先用 `MediaRecorder.isTypeSupported('audio/mp4')` 试，能录就录 m4a（AAC），不行再退到 `audio/webm;codecs=opus`。Safari 只能录 MP4/AAC；Electron 45 是 Chromium 156 左右，能不能录 mp4 要在运行时检查，我没找到确切从哪个版本开始支持。偏向 m4a 的原因：到处都能播；Apple 的转写接口和 `afconvert` 能直接读；webm 要喂给 whisper.cpp 还得先用 ffmpeg 转。主进程照图片的办法看文件头判断格式（`ftyp`/M4A，或者 EBML 的 `1A45DFA3`），不信页面说的。
- **Mac 窗口要做的**：
  - `Info.plist` 加 `NSMicrophoneUsageDescription`（`package.ts` 已经在用 `plutil` 改 plist）。没有这一条，系统会直接拒绝。
  - 先 `systemPreferences.getMediaAccessStatus('microphone')`，需要时再 `askForMediaAccess('microphone')`。你一旦拒绝过，只能去系统设置里改，改完要重启 App。
  - `session.setPermissionRequestHandler` 只给自己的页面放行 `media`，而且只放行音频，别的一律拒绝。
  - 现在的包是临时签名（ad hoc），没开强化运行时（hardened runtime），应该不需要 entitlement。以后要公证的话，加 `com.apple.security.device.audio-input`。
  - 页面通过一个新的 preload 方法 `audio:put` 把录好的字节交给主进程，和现在的 `image:put` 一样，接口保持窄。
- **界面（先列出来，不定）**：`/` 菜单里加"录音"，加一个快捷键；录的时候那一块显示已经录了多久，停下就存。屏幕上的字照 AGENTS.md 的规矩来，只说这是什么、发生了什么。
- **手机 PWA**：
  - 要 https（`tailscale serve` 正好提供），而且必须由一次点按来开始录。
  - 有人报告（Apple 开发者论坛，2025-08）：从主屏幕打开的 PWA，第一次录完以后再录就不行了，要重启手机，Apple 的工程师承认 PWA 里的 `getUserMedia` 有问题。**这条要在你的 iPhone 上真机验。**
  - 锁屏或切到别的 App，网页的录音会停。要在手机上长时间录（比如开会），最后得做原生 App。
  - 离线录的音先存在 IndexedDB，连上后再交。

### 转写（可选）

| 做法 | 在哪跑 | 中文 | 代价 |
|---|---|---|---|
| Apple SpeechAnalyzer / SpeechTranscriber（推荐，如果你在 macOS 26 上） | Mac 本机，模型由系统下载和管理 | 有中文，粤语也有（来自第三方文章，正式语言列表要看 Apple 文档） | 要 macOS 26；要写一个很小的 Swift 程序，主进程调用它，就像现在调用 `sips` |
| whisper.cpp（large-v3-turbo） | Mac 本机，用 Metal 或 Core ML 加速 | 好；turbo 版据说粤语、泰语会差一点 | 要打包程序和大约 1.6 GB 的模型；先用 `afconvert` 转成 16 kHz WAV |
| OpenAI gpt-4o-mini-transcribe | 云端 | 好 | 大约 $0.003 一分钟（第三方资料，以官网为准）；**录音会离开你的电脑**；密钥要存进 Keychain |
| Claude API | — | — | 按 Anthropic 的 API 文档，输入只有文字、图片、PDF，**不收音频**，用不了 |
| 浏览器的 Web Speech API | — | — | Electron 里没有它背后那个 Google 服务，Mac 窗口里不能用 |

- 转写只在 Mac 上做。手机录的音同步到 Mac 后再转。
- 转写稿通过 `Store.update` 带 `base_rev` 写进块里。**块里已经有你写的字，就不写**（不覆盖），避免冲掉你在等转写时记下的东西。
- 转写不是"我们自己的 AI"（它不判断、不整理），所以不受"AI 不能改用户的块"那条规矩约束，更像一次粘贴。不过它在你的块里写了字，开工时在 ADR 里补一句说明。

### 怎么分步（建议）

1. **录音块（Mac）**：加一种块和一次迁移，能录、能播、能存、能删。不依赖同步，第三组随时能插进来。
2. **转写**：先定用 Apple 还是 whisper。
3. **手机录音**：跟着第 35 步的 PWA 一起做。

---

## 要你拍板的

1. **同步用哪种搭法？** 建议 A：Mac 当服务器、走 Tailscale、上云往后放。另一种是 B，一台常开的机器当服务器，Mac 关机也能同步，但第 33 步的冲突问题全部要解决。
2. **同步服务放哪？** 建议先放在 App 主进程里（App 开着才能同步）。另一种是 `wb serve` 用 launchd 常驻。
   （2026-12-12 你定了：放在 App 里，App 打开服务就开，关了就停。）
3. **冲突时手机那一版放哪？** 建议放成一块新块，紧挨在原块后面，你删掉不要的那块就行，不用改表。另一种是单独一张冲突表，在页面上标出来，但要改表、做界面。
   （2026-12-12 评审时补：ADR 0001 的"同步"一节已经这样定了，后到的那一版成为相邻的冲突副本，不用再定。这条对 Mac 窗口也一样：现在窗口存不进时只标"未存"、下次带着旧 rev 再试，会一直存不进，第 33b 步一起改。）
4. **录音块什么时候做？** 建议插在第 26 步前面单独做一步（Mac 上能录能播），它要一次迁移。另一种是等第五组，和手机一起做。
5. **转写用哪个？** 如果你的 Mac 已经是 macOS 26，建议用 Apple 本机转写；不是的话用 whisper.cpp。云端的最省事，但录音会出门。

## 只有你能验的

- iPhone 上从主屏幕打开的 PWA，能不能**连续录两次**，锁屏后会怎样。
- 键盘听写（iOS 和 macOS）在 Wastebook 的编辑区里好不好用。如果好用，"说话变成字"这件事就不用开发了。
- 你的 Mac 是哪个 macOS 版本（决定能不能用 SpeechAnalyzer）。

## 建议的下一步

先做两个不进仓库的小实验，半小时左右：
1. 在 Mac 上用 `tailscale serve` 开一个只有录音按钮的测试页，iPhone 加到主屏幕后试连续录音和锁屏；
2. 在 Electron 45 的窗口里看 `MediaRecorder.isTypeSupported('audio/mp4')` 返回什么。

结果出来，再在 `docs/milestones.md` 里把录音块和第五组的新拆法排进去。

---

## 外部资料

- Tailscale：[tailscale serve 命令](https://tailscale.com/docs/reference/tailscale-cli/serve)、[Tailscale Serve 与身份请求头](https://tailscale.com/docs/features/tailscale-serve)、[iOS/macOS 的 VPN On Demand](https://tailscale.com/docs/features/client/ios-vpn-on-demand)
- Electron：[systemPreferences（麦克风权限、Info.plist）](https://www.electronjs.org/docs/latest/api/system-preferences)、[Electron 版本与 Chromium 对照](https://releases.electronjs.org/)
- Apple：[AVCaptureDevice requestAccess（NSMicrophoneUsageDescription）](https://developer.apple.com/tutorials/data/documentation/avfoundation/avcapturedevice/requestaccess(for:completionhandler:).md)、[WWDC25 session 277：SpeechAnalyzer](https://developer.apple.com/videos/play/wwdc2025/277/)、[SpeechAnalyzer 速览（第三方）](https://blog.addpipe.com/apple-speechanalyzer-api/)
- 录音格式与 iOS PWA：[WebKit：MediaRecorder API](https://webkit.org/blog/11353/mediarecorder-api/)、[Apple 论坛：主屏幕 PWA 里的 MediaRecorder](https://developer.apple.com/forums/thread/797987)、[MDN：isTypeSupported](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static)、[WebKit bug 238546：WebM Opus 支持](https://bugs.webkit.org/show_bug.cgi?id=238546)
- iOS 存储清理：[WebKit：存储策略更新](https://webkit.org/?p=14403)、[Apple 论坛：PWA 数据超过 7 天](https://developer.apple.com/forums/thread/710157)、[WebKit bug 237350](https://bugs.webkit.org/show_bug.cgi?id=237350)
- 转写：[whisper.cpp README（Core ML）](https://fossies.org/linux/whisper.cpp/README.md)、[whisper large-v3-turbo](https://simonwillison.net/2024/Oct/1/whisper-large-v3-turbo-model)、[OpenAI 转写价格（第三方整理）](https://diyai.io/ai-tools/speech-to-text/openai-whisper-api-pricing-2026/)
