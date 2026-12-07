# Wastebook（流水账）

什么事都往这里写：只有一页，从上往下无限写，不用想放哪。忘掉的事会在对的时候回到你眼前。

名字取自旧时商铺的流水账（waste book）：所有事先按时间记进来，不分类；之后再"过账"到各处。在这里，过账交给 AI。

状态：一步步长出来中。0.18.0 是第一个能自己用的版本（macOS），还没有 AI。许可证未定。

- 为什么做、做什么：[docs/design/brief.md](docs/design/brief.md)
- 路线图：[docs/roadmap.md](docs/roadmap.md)
- 里程碑（一步步怎么长出来）：[docs/milestones.md](docs/milestones.md)
- 架构决定：[docs/adr/](docs/adr/)
- 验证原型的结果：[docs/research/](docs/research/)

## 自己用（macOS）

```bash
npm install
npm run package
```

得到 `packages/desktop/dist/Wastebook.app`，拖进"应用程序"就能用。

- **数据在** `~/Library/Application Support/Wastebook/wastebook.db`。以后每个版本都打开这同一份，原地升级，不会丢。升级前会先复制一份到同一个文件夹的 `backups/` 里（文件名带着升级前的数据版本和时间），App 从不删它们。
- 旧版本打开新版本写过的数据会被拒绝（会弹框说明），数据不动；换回新版本就好。
- 只能开一个：再打开一次，会把已经开着的窗口拿到前面。
- 命令行看同一份数据：`WASTEBOOK_DB="$HOME/Library/Application Support/Wastebook/wastebook.db" npm run -s wb -- tail`
- 备份：关掉 App 后复制整个 `Wastebook` 文件夹即可。不要把它放进 iCloud 或网盘同步目录：数据库在写的时候被同步，可能会坏。

## 开发

需要 Node.js 24 或更高。TypeScript 直接运行，不需要编译。

```bash
npm install
npm run typecheck
npm test
```
