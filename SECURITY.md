# 安全 · Security

## 报告漏洞

请**不要**开公开 issue。在仓库的 [Security → Report a vulnerability](https://github.com/milesradford99/wastebook/security/advisories/new) 里私下提交，只有维护者看得到。中英文都可以。

请写清：哪个版本、怎么重现、能造成什么后果。不要附上你的真实笔记，造一份假的就行。

这是个人维护的项目，会尽快看，但不保证时限。只修最新发布的版本。

## 哪些算漏洞

- 粘贴、打开或搜索一段内容，就能让页面执行代码、读到笔记以外的文件，或连上网络。
- 页面绕过 `preload` 的固定接口，碰到数据库或 Node。
- 只读的 `wb`（装给 agent 的那个）写得了或删得掉笔记。
- 永久删除报告成功，字却还在 `wastebook.db`、它的 `-wal` 或 `files/` 里。

## 已知的边界，不算漏洞

- **数据没有加密。** 能读你这个电脑账号的程序，都能读 `wastebook.db`。请开启系统的磁盘加密。
- **agent 会把读到的笔记发给它的模型。** 接入哪个 agent，就等于信任它和它背后的服务。
- **只读的 `wb` 防误写，不防恶意。** 有完整终端权限的 agent 可以绕过它，直接改数据库文件。
- **粘进来的文字可能误导 agent。** 见[使用手册](docs/guide.md#整理)。
- **永久删除够不到副本**：升级前的自动备份（`backups/`）、时间机器，以及你自己复制出去的文件。
- **下载包没有付费证书的签名**（Apple 公证、Windows 代码签名都没有）。 请只从本仓库的 Releases 下载，并核对 SHA-256。

---

## Reporting a vulnerability

Please **don't** open a public issue. Use [Security → Report a vulnerability](https://github.com/milesradford99/wastebook/security/advisories/new); only the maintainer can see it. Say which version, how to reproduce it, and what it allows. Don't attach your real notes.

This is a one-person project: reports are read as soon as possible, with no guaranteed response time. Only the latest release gets fixes.

**In scope:** content that runs code, reads files outside the notes, or reaches the network when pasted, opened or searched; the page getting past the `preload` interface to the database or Node; the read-only `wb` (the one installed for agents) writing or deleting notes; an erase that reports success while the words are still in `wastebook.db`, its `-wal`, or `files/`.

**Known limits, not vulnerabilities:** the data is not encrypted (turn on FileVault or BitLocker); an agent sends the notes it reads to its model; the read-only `wb` prevents accidents, not an agent with full shell access; text you paste from elsewhere can mislead an agent that reads it; an erase does not reach copies (`backups/`, Time Machine, your own); downloads are not notarized by Apple or signed for Windows, so get them only from this repository's Releases and check the SHA-256.
