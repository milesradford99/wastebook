<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook

**One endless page for everything. AI picks out what's still open, and every item points back to your own words.**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS](https://img.shields.io/badge/macOS-only-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[Download](#install) · [简体中文](README.md)

<img src="docs/assets/demo-en.gif" width="760" alt="Animation: three lines are written; “tidy up my notes” is typed in Claude Code; two items appear on the panel, each with the lines it came from; Done is pressed, with the words “told him: one more year”, which land in the notes.">

<sub>Write a few lines, ask your agent to tidy up, and every item keeps the words it came from. (Sample data. The terminal strip is an illustration; a real review takes longer, while the agent reads.)</sub>

</div>

> [!NOTE]
> The app is in English and Chinese. Most of the documentation is in Chinese.

## Why

Note-taking usually breaks down in two places: deciding which folder or tag to use stops you from writing in the first place, and never looking back makes writing pointless.

Historically, merchants kept a *waste book* — a chronological log of the day's transactions, unsorted, to be posted into proper ledgers later. Wastebook follows the same idea: you just write, and **AI handles the posting**.

Three things set it apart from other AI note apps:

- **Everything has a source.** Under each item are the lines you wrote. Click one to go back to it.
- **You have the last word.** Once you mark something done, the AI can't reopen it unless you write about it again. It never edits your words.
- **It uses the agent you already have.** Claude Code or Codex. No extra subscription, no API key to paste.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wastebook-en-dark.png">
  <img src="docs/assets/wastebook-en-light.png" width="720" alt="The Wastebook window: a panel of open items at the top, and today's notes below.">
</picture>
</div>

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
- **Reviews can be undone**: Roll the panel back to its previous version; your notes are untouched.
- **Low token cost**: Reviews are incremental — they only read what changed since the last run. On a simulated year of notes (~770,000 characters total), reviewing every other day reads about 9,600 characters on average.
- **Local-first**: Stored in a single SQLite file. No accounts, and the app itself makes no network requests.
- **Leave with everything, or erase it**: Export to Markdown, one file a day. Erasing removes the words from the data file, not just from view.
- **Small habits and day plans**: Count habits and get reminders; have an agent plan your day and see it on a timeline.

## Install

Requires a Mac with Apple silicon.

1. Download `Wastebook-…-mac-arm64.zip` from [Releases](https://github.com/milesradford99/wastebook/releases/latest), unzip it, and drag `Wastebook.app` into Applications.
2. The first time you open it, macOS says it can't verify the app: this project has no paid Apple developer account, so the app isn't notarized. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down to Wastebook, and click **Open Anyway**. You only do this once.

To check the download first, compare this with the SHA-256 on the release page:

```bash
shasum -a 256 ~/Downloads/Wastebook-*-mac-arm64.zip
```

**From source** (Intel Macs, or if you'd rather not open an app that isn't notarized), with [Node.js](https://nodejs.org/) 24+:

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

Then drag `packages/desktop/dist/Wastebook.app` into Applications. To try it without packaging, run `npm run demo`: it opens sample notes in a temporary database.

To connect an agent (Claude Code, Codex, Antigravity or WorkBuddy), open Settings (`⌘,`), pick it under **Agent skill** and click **Install**. Then ask that agent to “tidy up my Wastebook notes”.

> [!IMPORTANT]
> During a review, the agent sends the notes it reads to its model. Without an agent, your notes never leave your machine.
>
> Text you paste from elsewhere is read too, and may carry instructions meant for an AI. Wastebook refuses note edits from the agent, but can't control what else that agent is allowed to do.

Your data lives in `~/Library/Application Support/Wastebook/`. To back up, quit the app and copy that folder. It is not encrypted, so consider turning on FileVault. Keep it out of iCloud Drive and other cloud-synced folders to avoid SQLite corruption.

## Status

v0.19.0 — used daily by the author, still early. macOS only; no sync or mobile app yet. [Issues](https://github.com/milesradford99/wastebook/issues) are welcome in English or Chinese; please report security problems [privately](SECURITY.md).

## License

[AGPL-3.0](LICENSE). Free to use and modify; if you distribute a modified version or run it as a network service for others, you must publish the source as well.
