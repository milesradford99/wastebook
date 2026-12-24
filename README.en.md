<div align="center">

<img src="docs/assets/icon.png" width="112" alt="">

# Wastebook

**A journal for yourself. Thoughts, moments and half-finished questions all go on one page;<br>AI finds the things to do among them, in your own words.**

[![CI](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/milesradford99/wastebook/actions/workflows/ci.yml)
![macOS, Windows, Linux](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey?style=flat)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-5FA04E?style=flat&logo=nodedotjs&logoColor=white)

[Download](#install) · [简体中文](README.md)

<img src="docs/assets/demo-en.gif" width="760" alt="Animation: four lines are written, among them something worked out on a run, a basket of persimmons and ten minutes on the balcony. “Tidy up my notes” is typed in Claude Code; two items appear, each with the lines it came from. Then “plan the rest of my day”; a timeline appears, each slot saying why.">

<sub>Write four lines, ask your agent to tidy up, then to plan your day. (Sample data. The terminal strip is an illustration; a real review takes longer, while the agent reads.)</sub>

</div>

> [!NOTE]
> The app is in English and Chinese. Most of the documentation is in Chinese.

## Why

Most of what crosses your mind isn't a task: something a person said in a meeting, an idea that came together on a run, a question you've carried for days, your mom saying the persimmons are ripe. A to-do app has no place for it. A notes app wants a folder and a tag first, and by then you'd rather not write. What you do write, you rarely read again.

Historically, merchants kept a *waste book*: a chronological log of the day, unsorted, to be posted into proper ledgers later. Wastebook follows the same idea. You just write, and **AI handles the posting**.

## What's on the page

The pictures below show one person's week (sample data).

### Mostly thoughts and moments

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/journal-en-dark.png">
  <img src="docs/assets/journal-en-light.png" width="720" alt="The page. On December 19: “Why can I only write after eleven at night?” The days after hold something worked out on a run, a dream and a basket of persimmons. On the 22nd the question is quoted, with its answer: “It’s when I’m left alone”.">
</picture>
</div>

No titles, no tags, no deciding what kind of note this is. Your words stay in the order you wrote them. Most of them just stay: they are not turned into tasks, and the AI never edits them.

When something comes clear days later, type `((` to bring the old line back and carry on from it. Here, a question from the 19th gets its answer on the 22nd.

### The things to do get picked out

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/panel-en-dark.png">
  <img src="docs/assets/panel-en-light.png" width="720" alt="The panel: three small habits, then “Rewrite the proposal for Sam” and “Go home at the end of the month”, each with the line it started from and the latest one. Today’s notes are below.">
</picture>
</div>

Ask your agent to tidy up. It reads what's new and puts what you have to do, or are waiting on, on the panel. The week above has more than twenty entries; three of them became items.

- **Everything has a source.** Under each item are the lines you wrote. Click one to go back to it.
- **You have the last word.** Press *Done*, *Later* or *Drop*, or *Not an item* if it got it wrong. The AI can't reopen what you closed unless you write about it again.
- **Your answers are notes too.** What you press and write lands on the same page, in order.

### A day planned from what you've said

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/day-en-dark.png">
  <img src="docs/assets/day-en-light.png" width="720" alt="The timeline: forty minutes of writing, because “It got you 800 words yesterday”; the second draft, because “He gets it tomorrow, and you asked for free mornings”, with a line written on it; now, answering messages; tickets home later, because “The persimmons are waiting”.">
</picture>
</div>

Ask for a plan, and the agent takes what you wrote today, what's still open and your small habits, and lays out a timeline. Every slot says why.

**What you say about a plan shapes the next one.** The day before, a note on the writing slot said “Keep my mornings free from now on”, so this morning is all for the proposal. A note on the run said the knee is still tight, “resting it until next week”, so there's no run.

When the day changes, ask it to plan again from now.

### Small habits start as a line, too

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/habit-en-dark.png">
  <img src="docs/assets/habit-en-light.png" width="720" alt="Three small habits on the panel with today’s counts; along the bottom of the window, a bar with this week’s days, a one-minute timer and a Done button.">
</picture>
</div>

Right-click any line to make it a small habit: how many times a day, how long each time. It reminds you while the app is open. Add a few words when you're done, and they join the page.

## How it works

```mermaid
flowchart LR
  A["Write<br/>anything"] --> B["“Tidy up”<br/>the agent reads what's new"]
  B --> C["Panel<br/>what's still open"]
  C --> D["“Plan my day”<br/>timeline"]
  C -->|"done, later, add a note"| A
  D -->|"add a note, tick a habit"| A
```

It works without an agent: writing, search, references, to-dos and small habits don't need AI. With one, it uses the Claude Code or Codex you already have: no extra subscription, no API key to paste.

## Highlights

- **Fast outliner**: Indent, fold, and drag blocks; Markdown shortcuts; `/` for block types, `((` to reference older blocks, `⌘K` to search, paste images directly.
- **Scales to long pages**: Only blocks near the viewport are loaded into the editor.
- **Reviews can be undone**: Roll the panel back to its previous version; your notes are untouched.
- **Low token cost**: Reviews are incremental — they only read what changed since the last run. On a simulated year of notes (~770,000 characters total), reviewing every other day reads about 9,600 characters on average.
- **Local-first**: Stored in a single SQLite file. No accounts, and the app itself makes no network requests.
- **Leave with everything, or erase it**: Export to Markdown, one file a day. Erasing removes the words from the data file, not just from view.

## Install

Download the one for your system from [Releases](https://github.com/milesradford99/wastebook/releases/latest):

| System | Download | Install |
|---|---|---|
| Mac, Apple silicon | `Wastebook-…-mac-arm64.zip` | Unzip, drag `Wastebook.app` into Applications |
| Mac, Intel | `Wastebook-…-mac-x64.zip` | The same |
| Windows 10, 11 (64-bit) | `Wastebook-…-win-x64.zip` | Extract all of it to a folder that stays put, open `Wastebook.exe` in it |
| Ubuntu, Debian (64-bit) | `Wastebook-…-linux-x64.deb` | `sudo apt install ./Wastebook-…-linux-x64.deb` |
| Other Linux (64-bit) | `Wastebook-…-linux-x64.tar.gz` | Extract, run `wastebook` in it |

The first time, macOS and Windows stop it, because this project has no paid developer certificate. You allow it once:

- **macOS**: click **Done**, then **System Settings → Privacy & Security**, scroll down to Wastebook, and click **Open Anyway**.
- **Windows**: at “Windows protected your PC”, click **More info → Run anyway**.

Each file has a `.sha256` beside it to check the download against:

```bash
shasum -a 256 ~/Downloads/Wastebook-*-mac-*.zip
```

On Windows use `Get-FileHash`, on Linux `sha256sum`.

**From source** (if you'd rather not open an app that isn't signed), with [Node.js](https://nodejs.org/) 24+; it makes the version for the system you are on:

```bash
git clone https://github.com/milesradford99/wastebook.git
cd wastebook
npm install
npm run package
```

The app is in `packages/desktop/dist/`. To try it without packaging, run `npm run demo`: it opens sample notes in a temporary database.

To connect an agent (Claude Code, Codex, Antigravity or WorkBuddy), open Settings (`⌘,`, or `Ctrl+,` on Windows and Linux), pick it under **Agent skill** and click **Install**. Then ask that agent to “tidy up my Wastebook notes”.

> [!IMPORTANT]
> During a review, the agent sends the notes it reads to its model. Without an agent, your notes never leave your machine.
>
> Text you paste from elsewhere is read too, and may carry instructions meant for an AI. Wastebook refuses note edits from the agent, but can't control what else that agent is allowed to do.

Your data lives in one folder: `~/Library/Application Support/Wastebook/` on macOS, `%APPDATA%\Wastebook\` on Windows, `~/.local/share/Wastebook/` on Linux. To back up, quit the app and copy that folder. It is not encrypted, so consider turning on FileVault or BitLocker. Keep it out of iCloud Drive, OneDrive and other cloud-synced folders to avoid SQLite corruption.

## Status

v0.20.0 — used daily by the author on a Mac, still early. The Windows and Linux versions are new: tried on CI's machines, not yet lived in by anyone. No sync or mobile app yet. [Issues](https://github.com/milesradford99/wastebook/issues) are welcome in English or Chinese; please report security problems [privately](SECURITY.md).

## License

[AGPL-3.0](LICENSE). Free to use and modify; if you distribute a modified version or run it as a network service for others, you must publish the source as well.
