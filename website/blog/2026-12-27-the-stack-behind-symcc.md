# The stack behind symcc: model, harness, engine, host and view

*symcc is five layers, and each one has one job. The model thinks. The harness gives it hands. symcc's engine turns many agents into an agent organization. The host plugs that organization into the program you use. The view shows you the board. Keep the jobs apart, and you can swap the model, the harness or the editor and keep the same organization.*

If you are new to symcc, the names can blur. Is symcc a model? An editor? A Claude Code plugin? This post walks the stack from the bottom up, says what each layer does and what it doesn't, and then follows one request through all of them.

![symcc's stack as five layers: the view, the editor or host, symcc's engine, the harness and the model. Your request goes down the stack, and the board's change comes back up to every view.](stack-layers.svg)

## 1. The model: it thinks and writes

The model is the LLM: Claude, GPT, or another model your harness offers. It reads text and writes text: a plan, an answer, a patch.

On its own, a model can't do much in your project. It can't open a file, run your tests or remember yesterday. When it wants to act, it writes a request to call a tool, and some other program runs it ([Tool use with Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview): Claude "returns a structured call that your application runs").

In symcc you pick the model per job. Each role has a `model:` line, and so does each scout file. The checker uses the `checker` role. No name, `inherit` or `default` means the lead's model. A family name such as `opus`, `sonnet` or `haiku` picks the newest model of that family the harness lists ([The model per role](../guide/clients.md#how-workers-run-in-opencode)). `/symcc-scout <name> model <model>` changes a scout's model ([reference](../guide/reference.md)).

## 2. The harness: it gives the model hands

The harness is the coding-agent program around the model. Today symcc runs on Claude Code, Copilot CLI and OpenCode, and in the editor extension on agent SDKs (the Cursor SDK and GitHub Copilot's SDK) ([Clients](../guide/clients.md)).

The harness gives the model what it lacks:

- **Tools:** read a file, edit it, run a shell command.
- **A session:** the chat, its history, your sign-in and billing.
- **Permissions:** which tools may run, and where.
- **A loop:** call the model, run its tool calls, give back the results, call it again.

symcc doesn't rebuild any of this. It runs on top of a harness as a plugin (in Claude Code and OpenCode) or an extension (in Copilot CLI). The harness brings the agents. symcc organizes them. The post [The harness, the board and the UI](2026-12-17-harness-board-ui.md) goes deeper on this split.

## 3. symcc's engine: the agent organization

This is symcc's own layer. One agent in a harness is a good helper. The engine makes many of them work as an agent organization, with roles and rules ([How it works](../guide/how-it-works.md)):

- **The lead** is the agent you talk to. It plans, turns your words into tasks and decides what to do when something fails.
- **Workers** build one task each, side by side. Each one works in its own git worktree (`.symcc/worktrees/T-n`, its own copy of the code) on its own branch, and may change only its task's files.
- **The checker** (optional, off by default) is a fresh agent that tries to break each change.
- **The merge queue** takes finished tasks one at a time per repo: catch up with your branch, run your tests, merge.
- **Scouts** look for work on a timer. They only read, and what they find goes to the lead.
- **Org-mem** (organizational memory) is a short file of notes agents leave each other, kept by the lead ([Organizational memory](../guide/org-mem.md)).
- **The board** is the shared state: a plain file, `.symcc/board.json`, with every task and its state.

The engine runs no model. It is the same code in every harness, and it never imports one. It asks the outside world for what it needs (files, git, timers, a way to run agents, a way to reach the lead) through one interface, `Host`, in [src/engine/host.ts](../../src/engine/host.ts). A check, `src/tests/host-free.sh`, fails the build if the engine imports a host ([Engine and clients](../../docs/architecture.md#engine-and-clients)).

## 4. The editor and host: the plug

The host is the code that knows one program. It connects the engine to a harness and to your files. Each one lives in its own folder under [src/hosts/](../../src/hosts/):

- **Claude Code, OpenCode and Copilot CLI** in the terminal. In Claude Code, for example, workers run as Claude subagents.
- **VS Code and Cursor**, through the symcc extension. It brings no engine of its own: it finds the symcc a harness installed, starts it, and shows its board, sidebar and the lead's chat ([Using symcc in VS Code and Cursor](../guide/clients.md#using-symcc-in-vs-code-and-cursor)).
- **The Node host**, a plain command line that runs each worker as a `claude -p` process, and its **MCP server**, so any MCP client, such as Codex, can talk to the lead's tools ([Use symcc as an MCP server](../guide/clients.md#use-symcc-as-an-mcp-server)).

The post [The engine, the leader, the host and the agents](2026-12-13-engine-leader-host-agents.md) explains how the engine and the host talk.

## 5. The view: what you see

The view is where you watch and steer:

- **The board panel** in Claude Code, OpenCode and the editor extension.
- **The web board**, the editor's board in a plain browser tab, also on your phone. `/symcc-web` starts it ([The web board in your phone's browser](../guide/clients.md#7-the-web-board-in-your-phones-browser)).
- **The terminal board**: OpenCode's panel and strip, or the board as text with `/symcc` (Copilot CLI has no panel yet).

These are all views of the same board. What they show is worked out once, in the engine's core: the task list, the Live tab's text and the marks for each state are shared by every client (for example [src/engine/core/live-text.ts](../../src/engine/core/live-text.ts) and [src/engine/core/task-list.ts](../../src/engine/core/task-list.ts)). Each client only draws it. When you approve, answer or change a setting in a view, the action goes to the engine. No model is needed for that.

## One request, all five layers

Say you type "add a dark mode toggle" in Claude Code:

1. **Model and harness.** Your words go to the lead, a Claude Code session. The model plans and calls symcc's `add` tool, which the harness runs.
2. **Engine.** The engine puts the task on the board, in `.symcc/board.json`, with the files it may change.
3. **Engine and host.** When a slot is free, the engine makes the task's worktree and branch and asks the host to start a worker.
4. **Harness and model.** The worker is an agent in the harness, on the model its role picks. It reads and edits files in its worktree, and reports when done.
5. **Engine.** symcc checks the changed files against the task's list. The checker runs, if it is on. The task joins the merge queue: it catches up with your branch, your tests run, and it merges.
6. **View.** The board changes, and every view redraws: the panel, the web board on your phone, the terminal board. The lead gets the news and tells you.

## Why split it this way

- **Swap the model.** Pick a cheaper model for scouts and a stronger one for the checker, or move to a new model next month. The organization stays the same.
- **Swap the harness.** Claude Code, OpenCode and Copilot CLI all run the same engine, with the same board file in `.symcc/`.
- **Use any editor.** The terminal, VS Code, Cursor or a phone browser all show the same board, with the same rules.
- **One set of rules.** Allowed files, the git guard, the checker and your tests live in the engine, so they apply the same way in every harness.

The model thinks, the harness acts, the engine organizes, the host connects and the view shows. To try it, start at [Get started](../guide/get-started.md).
