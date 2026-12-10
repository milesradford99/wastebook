<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook

**One endless page for everything. AI keeps track of what's still open.**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-only-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[Install](#install) · [简体中文](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wastebook-dark.png">
  <img src="docs/assets/wastebook-light.png" width="820" alt="The Wastebook window: a panel of open items at the top, and today's notes below.">
</picture>

<sub>Your running notes below; open items extracted by AI above (sample data).</sub>

</div>

> [!NOTE]
> The app's UI and most of its documentation are currently in Chinese.

## Why

Note-taking usually breaks down in two places: deciding which folder or tag to use stops you from writing in the first place, and never looking back makes writing pointless.

Historically, merchants kept a *waste book* — a chronological log of the day's transactions, unsorted, to be posted into proper ledgers later. Wastebook follows the same idea: you just write, and **AI handles the posting**.

## How it works

```mermaid
flowchart LR
  A["1. Write<br/>capture anything"] --> B["2. Review<br/>Claude Code reads new notes"]
  B --> C["3. Panel<br/>todos & things you're waiting on"]
  C -->|"one click: done, later, drop"| A
```

1. **Write**: The page opens at the bottom, ready for the next line. No folders, no tags.
2. **Review**: Ask Claude Code to review your notes. It reads what's new, pulls out action items and things you're waiting on, and puts them on the panel — each linked back to your original notes.
3. **Respond**: Click *done*, *later*, or *drop* (or *not an item* if the AI misclassified it). Your response is recorded back into the page, and future reviews respect it.

## Highlights

- **Fast outliner**: Indent, fold, and drag blocks; Markdown shortcuts; `/` for block types, `((` to reference older blocks, `⌘K` to search, paste images directly.
- **Scales to long pages**: Only blocks near the viewport are loaded into the editor.
- **Your word wins**: A review won't reopen anything you marked done unless you mention it again. Bad reviews can be rolled back to the previous panel version.
- **Low token cost**: Reviews are incremental — they only read what changed since the last run. On a simulated year of notes (~770,000 characters total), reviewing every other day reads about 9,600 characters on average.
- **Local-first**: Stored in a single SQLite file. No accounts, and the app itself makes no network requests.

## Install

Requires macOS and [Node.js](https://nodejs.org/) 24+. No prebuilt binary yet — build it from source:

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

Drag `packages/desktop/dist/Wastebook.app` into Applications. If you just want to try it first without packaging, run `npm run demo` to open sample notes in a temporary database.

To connect an agent (Claude Code, Codex, Antigravity or WorkBuddy), open Settings (`⌘,`), pick it under **Agent 技能** (Agent skill) and click **安装** (Install). Then ask that agent to review your notes.

> [!IMPORTANT]
> During a review, the agent sends the notes it reads to its model. Without an agent, your notes never leave your machine.

Your data lives in `~/Library/Application Support/Wastebook/`. To back up, quit the app and copy that folder. Keep it out of iCloud Drive and other cloud-synced folders to avoid SQLite corruption.

## Status

v0.18.7 — used daily by the author, still early. macOS only; no sync or mobile app yet. [Issues](https://github.com/milesradford99/wastebook/issues) are welcome in English or Chinese.

## License

[AGPL-3.0](LICENSE). Free to use and modify; if you distribute a modified version or run it as a network service for others, you must publish the source as well.
