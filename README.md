# Wastebook（流水账）

什么事都往这里写：只有一页，从上往下无限写，不用想放哪。忘掉的事会在对的时候回到你眼前。

名字取自旧时商铺的流水账（waste book）：所有事先按时间记进来，不分类；之后再"过账"到各处。在这里，过账交给 AI。

状态：设计已定，代码从零开始一步步长出来，还不能用。许可证未定。

- 为什么做、做什么：[docs/design/brief.md](docs/design/brief.md)
- 路线图：[docs/roadmap.md](docs/roadmap.md)
- 里程碑（一步步怎么长出来）：[docs/milestones.md](docs/milestones.md)
- 架构决定：[docs/adr/](docs/adr/)
- 验证原型的结果：[docs/research/](docs/research/)

## 开发

需要 Node.js 24 或更高。TypeScript 直接运行，不需要编译。

```bash
npm install
npm run typecheck
npm test
```
