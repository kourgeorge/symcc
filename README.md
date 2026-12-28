<p align="center">
  <img src="docs/logo.svg" alt="symcc: run a team of coding agents from one chat" width="760">
</p>

<p align="center">
  <b>An agent organization for coding, run by talking: a lead, workers in isolated git worktrees, a checker, tests before every merge, and scouts. Works in Claude Code, Copilot CLI, OpenCode, VS Code and Cursor, with a live board on the web and phone.</b>
</p>

<p align="center">
  <b>Website and docs: <a href="https://kourgeorge.github.io/symcc/">https://kourgeorge.github.io/symcc/</a></b>
</p>

<p align="center">
  <a href=".claude-plugin/plugin.json"><img src="https://img.shields.io/github/package-json/v/kourgeorge/symcc?filename=.claude-plugin%2Fplugin.json&color=blue" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</p>

One coding agent does one thing at a time, and you have to check everything it writes. symcc lets you hand it a list of work and trust what comes back.

- **One lead to talk to.** You say what you want in plain words; the lead turns it into tasks on a board.
- **Workers in parallel.** Each worker has its own copy of the code and a list of files it may change.
- **Checked before it counts.** Nothing merges until your tests pass; a checker can try to break each change first.
- **Scouts.** Helpers on a timer look for bugs, missing tests and old packages while you are away.
- **Organizational memory.** Agents suggest short notes about the project for the next agents.

It works in Claude Code, OpenCode, GitHub Copilot CLI, and VS Code or Cursor. You can follow the board in a browser too, also on your phone.

<p align="center">
  <img src="docs/architecture.svg" alt="How symcc works: you talk to the lead, it puts tasks on the board, workers build them in parallel, and scouts find the next job" width="860">
</p>

<p align="center">
  <img src="docs/demo.svg" alt="symcc demo: you talk to the lead, it puts tasks on the board, and workers build them" width="860">
</p>

## Install

You need **git** and one of these programs:

| Program | Install | Full steps |
|---|---|---|
| Claude Code (terminal) | `claude plugin install symcc --marketplace kourgeorge/symcc` | [Claude Code](https://kourgeorge.github.io/symcc/clients.html#install-in-claude-code) |
| Claude Code in VS Code | the same command, then `/symcc-init` in the Claude Code extension's panel (no symcc extension needed) | [Claude Code in VS Code](https://kourgeorge.github.io/symcc/clients.html#install-in-claude-code-in-vs-code) |
| OpenCode 2.3+ | `opencode plugin add github:kourgeorge/symcc` | [OpenCode](https://kourgeorge.github.io/symcc/clients.html#install-in-opencode) |
| Copilot CLI | `copilot plugin marketplace add kourgeorge/symcc` then `copilot plugin install symcc@symcc` (start it with `copilot --experimental`) | [Copilot CLI](https://kourgeorge.github.io/symcc/clients.html#install-in-copilot-cli) |
| VS Code or Cursor, symcc extension (Cursor's or Copilot's agents) | Install symcc with one of the above, then the extension: from the VS Code Marketplace in VS Code (`code --install-extension kourgeorge.symcc`), from its `.vsix` file in Cursor | [symcc extension](https://kourgeorge.github.io/symcc/clients.html#install-the-symcc-extension-in-vs-code-or-cursor) |

Each link has what you need first, the commands, how to start and update, and common trouble.

## Your first task

1. Start your coding agent in your project and type `/symcc-init`. That makes the board.
2. Tell the lead your test command: "set the test command to `npm test`".
3. Ask for something: "Add a dark mode toggle." Then watch the board.

## What makes it different

- **Checked work.** Each worker has its own copy of the code and a list of files it may change. Nothing merges until your tests pass; a checker can try to break each change first.
- **Several repos, one board.** Put the board in a folder that holds your repos. Each task names its project and is worked on, tested and merged in that repo alone.
- **Organizational memory.** Agents suggest short notes about the project, and the lead keeps the useful ones for the next agents. See [Organizational memory](https://kourgeorge.github.io/symcc/org-mem.html).
- **Your rules for the lead.** `.symcc/lead.md` holds your rules in three parts: Decide on your own, Always ask, and How to work. The org-reflection scout suggests rules from how you work, and you pick Apply or Skip for each. See [Your rules for the lead](https://kourgeorge.github.io/symcc/tasks.html#your-rules-for-the-lead-symccleadmd).
- **Scouts.** Helpers on a timer look for bugs, missing tests and old packages while you are away. The lead turns what they find into tasks. See [Scouts](https://kourgeorge.github.io/symcc/scouts.html).
- **A board on the web and your phone.** Type `/symcc-web` and open its link in a browser. On a phone the board has tabs at the bottom (Chat, Now, Tasks, Scouts, More). In VS Code or Cursor, `/symcc-web bind` shares one live chat, lead and queue between the editor and the browser; in Claude Code, `/symcc-web bind` shows the terminal session's chat on the web board. See [The web board](https://kourgeorge.github.io/symcc/clients.html#7-the-web-board-in-your-phones-browser), [VS Code's own chat on the web](https://kourgeorge.github.io/symcc/clients.html#vs-codes-own-chat-on-the-web) and [Claude Code's own chat on the web](https://kourgeorge.github.io/symcc/clients.html#claude-codes-own-chat-on-the-web).
- **`symcc web` in any terminal.** Link `bin/symcc` into your PATH and run `symcc web [folder]`: it starts the web board for that folder and opens it in your browser, with no other client. Each project keeps the same link (token and port, saved in `.symcc/web-link.json`, mode 0600) across restarts, so a link saved on your phone keeps working; if that port is busy, the board takes a free one, saves it and logs that the link changed. The **New link** button in the board's Settings › Web board (or the phone's ⋯ menu, or `serve-web --new-link`) makes a new token, keeps the port, and phones with the old link lose access. See [the `symcc web` command](https://kourgeorge.github.io/symcc/clients.html#the-symcc-web-command).
- **Voice and chimes.** When a task is done or needs you, symcc says it out loud ("symcc: T-3 done") or plays a short chime. The web board plays it in the browser too. Pick it with the `notify` setting. See [the board](https://kourgeorge.github.io/symcc/board.html#live-status-seeing-the-board).
- **A Settings page in VS Code.** The board's Settings page holds every setting, your models and keys. Its **Web board** part starts or stops the web board and lets you copy its links. See [Settings](https://kourgeorge.github.io/symcc/reference.html#settings) and [the Web board part](https://kourgeorge.github.io/symcc/clients.html#vs-codes-own-chat-on-the-web).
- **Works from a chat app.** You can talk to the lead from a chat app, such as Slack through DAM. See [Chat apps](https://kourgeorge.github.io/symcc/clients.html#chat-apps).
- **Several clients.** The same board and lead in Claude Code, OpenCode, Copilot CLI, VS Code or Cursor, and the web board.

## Built with symcc

symcc builds itself. See [Built with symcc](https://kourgeorge.github.io/symcc/built-with-symcc.html).

## Links

- [Get started](https://kourgeorge.github.io/symcc/get-started.html)
- [How it works](https://kourgeorge.github.io/symcc/how-it-works.html)
- [Documentation](https://kourgeorge.github.io/symcc/docs.html)
- [Website](https://kourgeorge.github.io/symcc/)
- [CHANGELOG](CHANGELOG.md)
- [License (MIT)](LICENSE)
