# 第 13 步：往上滚，接着读更早的

## 上一步做不到什么

窗口打开时只拿最后 50 个顶层块（连同它们下面的所有子块）。再往上的内容，窗口里根本看不到，只能回终端用 `wb tail`。

另外，按"顶层块"拿有一个隐患：如果最后一个顶层块下面挂了几千行（比如一整本书的笔记），窗口一打开就要把几千行全塞进编辑器。

## 这次加了什么，为什么能解决

**1. 往上滚，自动接上更早的内容。** 离顶部不到一屏时，窗口向主进程要"再往上 100 行"，接在最上面。接的时候，你正看着的那一行在屏幕上不动，不会跳。一直滚，一直接，直到整页的开头。

**2. 按"行"拿，不按"顶层块"拿。** 打开时拿的是最后 100 行，不管它们在第几层。往上接的时候也是每次 100 行。一个块下面挂了再多行，一次也只拿 100 行。

**3. 从一个大块的中间打开。** 最后 100 行可能从一个大块的中间开始：它自己那一行还在更上面，没拿到。这时页面最上面放一个"占位块"（代码里叫 stub）。它没有那一行字，只装着已经拿到的子块，好让子块保持缩进。左边时间那一栏显示 `⋯`，它那一天的日期标题照常显示。往上滚到它，它那一行和更早的子块接上来，占位块就变成普通的块。

![从一个大块的中间打开：最上面是占位块（⋯），它下面是已经拿到的行](img/13-stub-light.png)

![往上滚以后：那个块的那一行和更早的行都接上了](img/13-loaded-dark.png)

**4. 占位块删不掉。** 它装着的那些更早的行，页面还没拿到，你也还没看到。如果能删掉占位块，保存时就会把它连同里面没看到的行一起删掉。所以任何会删掉占位块的编辑都不生效，比如全选后按删除。它没有字，光标也进不去。

**5. core 加了 `rowsBefore`**：给一个块，返回页面上紧挨在它上面的 N 行（第几层也一起给）、这些行所在的外层块，以及是不是已经到顶了。

**6. 顶部路径（验收时加的）。** 往上或往下滚，读到一个块里面、它自己那一行已经滚出屏幕时，窗口顶部会浮出一条"路径"：从顶层块开始，一层一层到你正看着的那一行的父块，每层一行，缩进和时间栏和页面上一样。从大块中间打开、外层那一行还没拿到（占位块）时也一样显示：拿每 100 行时，这 100 行所在的外层块本来就一起拿回来了（第 5 条里的"外层块"），占位块现在把那一行的字记下来，只是不在原位显示，交给路径显示。

![读到三层深的块里面：顶部路径显示 10:00 → 10:05 → 10:08 三层](img/13-path-light.png)

![深色模式](img/13-path-dark.png)

![从大块中间打开：外层那一行还没加载，路径照样显示它](img/13-path-stub-light.png)

## 为什么会想到这样写

- **"上一行"怎么找**：页面上一块的上一行，是它前一个兄弟块里最深、最后的那一块；没有前一个兄弟，就是它的父块。每走一步只查一次索引，所以拿 100 行的时间只看 100，不看库有多大。第 8 步验收时定下了比较位置的写法：`(order_key, id) < (?, ?)`。写成 `OR` 的形式，索引只能定位到"同一个父块下"，再一个个往前扫，要慢几百倍。现在有一个测试检查这两条查询的执行计划：必须走索引，不能扫表，不能临时排序。

  实测，在一个有 48,650 行的库上（500 个顶层块，每 10 个里有一个挂了 900 行），从随机位置往上拿 100 行，含转换成页面要的格式：
  - 中位数 1.1 毫秒，95% 在 2.8 毫秒以内；
  - 400 次里最慢一次 16.8 毫秒。

  第 8 步验收时估的是 0.3 毫秒，那只算了查询本身。现在还包括把每块的内容转成文字、算出外层块。

- **为什么用"占位块"，而不是把外层块那一行也显示出来**：
  - 显示出来的话，那一行看起来就在它的第一个已拿到的子块正上方，可中间其实隔着很多还没拿到的行，看起来像是挨着的。
  - 那一行能被编辑，也就能被删掉，删掉它就删掉了里面没拿到的行。
  - 占位块没有字，光标进不去；左边的 `⋯` 说明上面还有。

- **接上来的时候，页面上已有的东西一点不动**（实测往页面里插 100 行：页面已有 1000 行时 0.2 毫秒，5000 行时 0.6 毫秒，10000 行时 1.5 毫秒）：新拿到的行插在已有内容的前面；占位块变成普通块时，用的是 ProseMirror 的"包裹"操作，只换外壳，里面的内容原封不动。所以：
  - 光标还在原来那一行的原来位置（测试检查了）；
  - 撤销历史还对得上：加载本身不进撤销历史，⌘Z 撤的还是你上一次的编辑；
  - "未存"标记跟着它的块走。

- **往上读，从哪一行开始读**：每次加载前先存盘，这时库里和页面上一模一样。然后从页面上第一个已存的、不是占位块的块开始往上读。为什么不用"上次加载到哪"：你可能在顶部回车新起了一块，或者把顶上那块删了。规则是"页面上第一个已存的块"，不管上面发生过什么都对。

  证明它对的方法是一个新的随机测试。它从页面中间打开，200 轮，每轮 30 步，随机地编辑、保存、往上加载交替进行。每次保存后检查：库里的整页，等于"没加载的那部分"接上"页面上编辑后的样子"。另外每次加载前后，整页内容必须完全一样：加载只改变页面拿了多少，不改变任何内容。

- **对不上就停**：如果拿回来的行里，有一块已经在页面上了（窗口开着时有人在命令行里把它挪了位置），就不接，页面顶上提示"重开窗口"。接上去会让同一块出现两次，保存时会把第二个当成新块，复制出一份。

- **滚动时屏幕不跳**：浏览器自己也会在上面插入内容时尝试稳住屏幕，但它挑哪一行做参照说不准。我把它关了（`overflow-anchor: none`），改成自己量：插入前量第一行在屏幕上的位置，插入后再量，差多少就滚多少。测试在真窗口里检查：加载 100 行以后，那一行在屏幕上的位置差不到 2 像素。

- **输入法**：正在用拼音组字时，不往上插内容，等字上屏以后再插。和第 12 步"组字时不存"是同一个原因：这时改文档会打断正在组的字。

- **大块中间的占位块，左边的 `⋯` 单独占一行**：一开始它和第一个子块的时间挤在同一行，很容易看漏。现在它在那个块自己那一行本该在的位置。

- **路径为什么只放在顶部浮层里，不放回原位**：理由和上面"为什么用占位块"一样，那一行放回原位会显得紧挨着下面的行。浮在顶部，意思是"你正读的这些行在这几个块里面"，不暗示它们挨着。占位块原位的 `⋯` 照旧，表示中间还有没拿到的行。

- **路径怎么算**：每一帧最多算一次（滚动、改窗口大小、编辑以后）。拿路径下沿下面那一点的位置问编辑器"这是哪一行"，再沿着文档往上数它所在的块。路径盖住了页面顶部，所以它是给"路径下面那一行"的；可路径的高度又取决于那一行在几层里。所以算几次直到高度不变。有一种情况永远不会稳定：一个深块结束、下面紧跟一个浅的行时，路径长了就露出浅的那行，浅的那行只要短路径，路径短了又露出深块里的行。这时保留长的那条，保证你正看着的那一行所在的块一个不漏。

- **路径用 `position: fixed`，不用 `sticky`**：sticky 在页面里占位置，路径一变高，下面整页就往下推，屏幕会跳，还会打乱往上加载时的"屏幕不动"。fixed 不占位置，盖在上面。

- **路径的字怎么放进去**：和页面一样只用 `textContent`。每层的缩进用 CSS 变量，通过 `style.setProperty` 设置（CSP 不允许 HTML 里的 style 属性，但允许脚本这样设）。

- **控制台**：打开、打字、一直往上滚到顶、全选删除、撤销各做一遍，页面控制台一条消息都没有。CSP 没放宽。加了路径以后，打开、停在中间、从大块中间打开三种情况各截一次图，控制台也是空的。

- **反向检查**：把下面每条规则逐条改坏，每次只改一处，看测试能不能抓到。第一轮有 4 条没抓到，处理如下：

  | 改坏哪一条 | 抓到它的测试 |
  |---|---|
  | 占位块保护关掉 | 窗口里"全选删除"那条，和 Node 里"任何编辑删不掉占位块" |
  | 最深的占位块少接一个子块 | 4 个测试，包括两个随机测试 |
  | 不检查拿回来的行是否已在页面上 | "对不上的就不接" |
  | 从占位块开始往上读 | 3 个测试 |
  | 从一个已删或没存的块开始往上读 | 第一轮没抓到。补了一个直接测"从哪开始读"的测试 |
  | 存盘规则把占位块也当普通块存 | 3 个测试 |
  | 新拿到的子块排在已有子块后面 | 2 个测试 |
  | 占位块接上时，沿用页面原先记着的文字和版本号 | 第一轮没抓到。查下来，**原来的写法才是错的**：占位块那一行如果在别处改过（比如命令行），接上来时页面显示的是新的字，记的却是旧的，会被无故标成"未存"。改成用拿回来的，补了这种情况的测试 |
  | 不保持屏幕位置 | 窗口里两条测试 |
  | 加载也进撤销历史 | 第一轮没抓到。补了"加载以后撤销，撤的是你的编辑" |
  | 比较位置写成 `OR` | 第一轮没抓到：结果一样，只是慢。执行计划测试原来只查"走了索引"，现在要求位置本身也在索引查找里 |
  | "上一行"取前一个兄弟，而不是它里面最深最后的那块 | 9 个测试 |
  | （路径）占位块不记它那一行的字 | 4 个测试 |
  | （路径）把你正看着的那一行也算进路径 | 3 个测试 |
  | （路径）不管路径自己多高，只看窗口最顶上那一行 | 窗口里"滚过整页，每停一次都检查路径"那条：一个块的那一行刚好被路径盖住时，路径里少了它 |
  | （路径）稳定不下来时不保留长的那条 | 第一轮没抓到：那条测试一开始只往下滚。往下滚时恰好每次都停在长的那条上。改成往下再往上滚一遍，往上滚时抓到了 |
  | （路径）编辑以后不更新路径，只在滚动时更新 | **没有测试抓到**。加载会滚动屏幕，滚动会更新路径，所以这一条现在只是保险：留着它是为了以后有不滚动的改动（比如第 15 步的缩进）时路径也对 |

  另外试了把 `overflow-anchor: none` 去掉：滚到顶和停在离顶 300 像素处两种情况，屏幕都不跳。原因是代码量的是插入以后那一行实际移了多少，浏览器自己挪过的部分已经算在里面，两者不会叠加。保留这一行，是为了只有一处在挪屏幕。

## 验收卡

**怎么看到它**

```bash
git switch step-13-load-earlier
npm run desktop
```

你现在的库可能还不够长，往上一滚就到头了。想看效果，可以先造一个长一点的库（不碰你的数据）：

```bash
node --input-type=module -e "import {Store,text} from './packages/core/src/index.ts';const s=new Store('/tmp/wb-13.db');const p=s.add(text('一个很长的块'));for(let i=0;i<300;i++)s.add(text('第 '+i+' 条'),{parent:p.id});s.add(text('最后一句'));s.close()"
```
```bash
WASTEBOOK_DB=/tmp/wb-13.db npm run desktop
```

请试：
1. 打开时最上面是 `⋯`，下面是"第 201 条"起的行。往上滚，看它们接上来时屏幕跳不跳。
2. 一直滚到顶，看到"一个很长的块"那一行，`⋯` 没了。
3. 在接上来的行里打字、回车，关掉重开，看是否都在。
4. 还没滚到顶时，⌘A 再按删除：什么都不会发生（留到第 14 步，见最后）。
5. **用拼音输入法，在离顶部不远的地方打字**，看组字会不会被往上加载打断。这一条自动测试测不到。
6. 打开时顶部就有一条路径："一个很长的块"。往上滚到它那一行出现在屏幕上，路径消失；再往下滚，它又出来。
7. 想看多层的路径，可以再造一个三层的库：

   ```bash
   node --input-type=module -e "import {Store,text} from './packages/core/src/index.ts';const s=new Store('/tmp/wb-13-path.db');const a=s.add(text('项目 A'));const b=s.add(text('第二层'),{parent:a.id});const c=s.add(text('第三层'),{parent:b.id});for(let i=0;i<60;i++)s.add(text('第 '+i+' 条'),{parent:c.id});s.add(text('最后一句'));s.close()"
   ```
   ```bash
   WASTEBOOK_DB=/tmp/wb-13-path.db npm run desktop
   ```

   看缩进和时间是不是和页面对齐，长的一行是不是被省略号截断，而不是折成两行。

**测试证据**

先写测试（红）。新测试对着旧代码跑：

```
core：
✖ packages/core/test/rows-before.test.ts        （Store.rowsBefore 还不存在）

页面（Node）：
✖ rows that start inside blocks whose lines are further up: those blocks are stubs, holding no line, only the rows under them
✖ packages/desktop/test/load.test.ts            （load.ts 还不存在）
✖ packages/desktop/test/page.test.ts            （pageBefore 还不存在）
✖ packages/desktop/test/save.test.ts            （withChunk 还不存在）

窗口：全部 11 条失败。3 条新的本来就该失败；另外 8 条旧的失败，是因为测试驱动现在要用新的
pageBefore 读库，旧代码里没有它（"App threw an error during load"）。
ℹ tests 89
ℹ pass 73
ℹ fail 16
```

写完代码（绿），本机 Mac 上跑全套。下面列的是新加的和改过的，其余旧测试照常通过：

```
✔ reading the page upward a few rows at a time, from the bottom, gives back the whole page (2.2s)
✔ deleted blocks, and everything inside them, are skipped
✔ nothing above a block that is gone, or out of sight inside one
✔ an empty page: no rows, and that is the top
✔ each step up is one index lookup, never a scan or a sort
✔ rows that start inside blocks whose lines are further up: those blocks are stubs, holding no line, only the rows under them
✔ loading chunk after chunk from the bottom fills the page in: each time it is a stretch of the page, under stubs for the blocks it starts inside
✔ nothing an edit does can remove a stub: the rows it hides would be deleted with it
✔ a chunk that does not fit the page (it was changed elsewhere meanwhile) is not loaded
✔ undo after loading undoes your last edit, not the loading
✔ reading up starts from the first row that is saved and not a stub: not a new block, not one whose restore was refused
✔ the page is sent a chunk at a time, as plain rows: the rows just above a block, the blocks they sit in, and whether that is the top
✔ the main process takes only an id or null as where to read up from
✔ a page that opens inside a block: a new line at its top goes in after the lines above it that are not loaded
✔ loading more and saving again writes nothing: what was loaded is known to be saved
✔ a stub's line changed elsewhere before it was loaded: once loaded, the page shows the new text and has nothing to save
✔ random editing: after every save the database shows exactly what the page shows (4.4s)
✔ random editing on a page that opened partway down, loading more as it goes: the database always shows the whole page as edited (8.1s)
✔ the window shows the bottom of the page in an editor, nested, and the page cannot reach Node (1.4s)
✔ scrolling up loads the rows above, and the line you were looking at stays where it is on the screen (3.5s)
✔ a block with many lines under it: the window opens inside it, and scrolling up fills it in (2.6s)
✔ what you type into rows loaded by scrolling up is saved like anything else (2.0s)
ℹ tests 116
ℹ pass 116
ℹ fail 0
```

窗口测试连跑 10 次，没有失败。

**验收时加的路径：测试证据**

先写测试（红），对着加路径之前的代码跑：

```
✖ packages/desktop/test/doc.test.ts            （pathAt 还不存在）
✖ loading chunk after chunk from the bottom fills the page in: ...   （占位块没记它那一行的字）
✖ reading inside a block whose line has scrolled away: a path at the top shows every block above it, up to the top level
✖ opened inside a block whose line is not loaded yet: the path shows that line all the same
ℹ tests 114
ℹ pass 110
ℹ fail 4
```

"滚过整页"那条是反向检查时补的（见上面的表），旧代码里没有路径，它也过不了。

写完代码（绿），本机 Mac 上跑全套：

```
✔ a stub remembers its own line, though it does not show it in place: the path at the top of the window does
✔ the path to a row: every block it sits in, from the top level down to its parent, stubs included
✔ loading chunk after chunk from the bottom fills the page in: ... （现在也检查每个占位块记着的字）
✔ reading inside a block whose line has scrolled away: a path at the top shows every block above it, up to the top level
✔ anywhere on the page, the path holds every block the row just below it sits in   （每 5 像素停一次，往下再往上）
✔ opened inside a block whose line is not loaded yet: the path shows that line all the same
ℹ tests 121
ℹ pass 121
ℹ fail 0
```

类型检查通过。窗口测试连跑 10 次，每次 14 条全过。

**这一步做的决定**

| 决定 | 选了 | 其他选择 | 为什么没选 | 以后改的代价 |
|---|---|---|---|---|
| 一次拿多少 | 100 行，不管第几层 | 50 个顶层块（连同下面所有子块） | 一个大块下面有几千行时，按顶层块拿就一次全塞进来 | 低：改一个数 |
| 什么时候往上拿 | 离顶部不到一屏时 | 滚到顶才拿；打开时一次全拿 | 滚到顶才拿，会看到一下停顿；一次全拿，就是第 14 步要避免的那种慢 | 低 |
| 从大块中间打开时，外层块怎么显示 | 占位块：没有字，只有 `⋯` | 把外层块那一行也显示出来；把整个大块都拿来 | 显示出来，它看着像紧挨着下面的行，其实中间隔着很多没拿到的行，而且能被删掉；整个拿来又回到"一次塞几千行" | 中：第 14 步卸掉上面的内容时会再变回占位块，第 15 步的缩进和拖动要绕开它 |
| 占位块能不能删 | 不能：任何会删掉它的编辑都不生效 | 允许，只删页面上拿到的那部分 | 全选删除时，你以为删的是"全部"，其实只删了拿到的部分；更糟的是，如果连占位块也删，库里没拿到的行会跟着进回收站 | 低 |
| 从哪往上读 | 每次先存盘，再从页面上第一个已存的、不是占位块的块往上读 | 记住"上次读到哪一块" | 那一块可能被你删了、挪了，或者上面又新写了一块 | 低 |
| 拿回来的行对不上页面 | 不接，提示重开窗口 | 去掉重复的接上去 | 对不上说明窗口开着时库在别处改过；硬接可能把同一块显示两次，存的时候复制出一份 | 低：第 28 步同步时要重新想 |
| 屏幕不跳 | 自己量、自己滚，关掉浏览器的滚动锚定 | 只靠浏览器的滚动锚定 | 浏览器挑哪一行做参照，我们控制不了 | 低 |
| 加载进不进撤销历史 | 不进 | 进 | ⌘Z 应该撤你的编辑，不是把刚加载的内容收回去 | 低 |
| 读到块里面时怎么知道在哪个块里（验收时加） | 顶部浮出路径：从顶层到父块，每层一行，和页面对齐 | 只显示最近一层；面包屑排成一行（A › B › C）；把外层块那一行放回原位 | 只显示一层看不出整体层级；排成一行和页面的缩进对不上，长了还要截；放回原位会显得挨着下面的行（见上） | 低：只有 path.ts 和几行 CSS |
| 路径稳定不下来时 | 保留长的那条 | 保留最后算出的那条；像 VS Code 那样把最后一层往上推出去 | 最后算出的那条可能漏掉你正看着的那一行所在的块；往上推更顺眼，但要多算每层什么时候结束，等用一阵再说 | 低 |
| 路径能不能点 | 不能，只看 | 点一层就跳到那一行 | 跳到还没加载的那一行（占位块）要先加载到它，是另一件事；这一步只解决"看得出在哪" | 低：以后加 |
| 页面能调用的接口 | `tail()` 换成 `before(id)`，`null` 表示从底部 | 保留 `tail()`，再加一个 `before` | 两个口子做的是一件事 | 低 |

**拍板结果**

- ⌘A：2026-12-06 你定了留到第 14 步，和卸掉视口下方一起想。这一步不加提示。
- 验收时你提的：往上滚只看到子块时，要浮动显示它到顶层的整条路径；不管屏幕最上面是什么，它的顶层块那一路都拿到。已按上面第 6 条做了。
