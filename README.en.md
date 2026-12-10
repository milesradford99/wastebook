<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook

**One endless page for everything. AI keeps track of what is still open.**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-only-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[Install](#install) · [简体中文](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wastebook-dark.png">
  <img src="docs/assets/wastebook-light.png" width="820" alt="The Wastebook window: at the top, a panel of open items; below it, today's notes.">
</picture>

<sub>Below, what you wrote. Above, what the AI found in it that is still open. The notes are made up.</sub>

</div>

> [!NOTE]
> The app's interface and most of its documentation are in Chinese.

## Why

Notes fail at two ends. Before writing you have to decide which folder or tag, so you don't write. After writing you never look again, so you might as well not have.

Shopkeepers once kept a *waste book*: the day's dealings written down in order, unsorted, to be posted to the proper ledgers later. Wastebook works the same way. You write; **the AI does the posting**.

## How it works

```mermaid
flowchart LR
  A["1. Write<br/>whatever comes to mind"] --> B["2. Review<br/>ask Claude Code"]
  B --> C["3. Panel<br/>things to do, replies you await"]
  C -->|"one press: done, later, drop"| A
```

1. **Write.** The page opens at the bottom, ready for the next line. No folders, no tags.
2. **Review.** Ask Claude Code to review your notes. It reads what is new and puts what you have to do, or are waiting for, on the panel, each with your own words attached.
3. **Answer.** Press *done*, *later* or *drop*, or *not an item* if the AI got it wrong. Your answer goes into the notes too, and the next review follows it.

## What it does

- **A comfortable outliner.** Indent, fold and drag blocks; Markdown shortcuts; `/` for block kinds, `((` to refer to an older block, `⌘K` to search, pictures pasted in.
- **Long pages stay fast.** The window holds only what is near the screen.
- **You have the last word.** A review cannot reopen what you marked done unless you wrote about it again. A bad review can be rolled back.
- **Reviews are cheap.** Each reads only what is new: on a simulated year of notes, about 9,600 characters a day later, against 770,000 for the whole page.
- **Your data is yours.** One SQLite file, no account; the app itself makes no network requests.

## Install

You need macOS and [Node.js](https://nodejs.org/) 24 or later. There is no download yet, so build it:

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

Drag `packages/desktop/dist/Wastebook.app` into Applications. To look around first, `npm run demo` opens made-up notes in a temporary database.

To connect Claude Code, open settings (`⌘,`) and press 安装 (Install) under Claude Code. Then say "review my notes" in Claude Code.

> [!IMPORTANT]
> During a review, Claude Code sends the notes it reads to its model. Without Claude Code, your notes never leave your computer.

Notes live in `~/Library/Application Support/Wastebook/`. To back up, quit the app and copy that folder. Keep it out of iCloud and other synced folders.

## Status

0.18.5, used daily by its author, and still early. No sync, no mobile app, macOS only. [Issues](https://github.com/milesradford99/wastebook/issues) are welcome in English or Chinese.

## License

[AGPL-3.0](LICENSE). Use it and change it freely. If you give others a changed version, or run one for them over a network, publish its source too.
