# The harness, the board and the UI: who does what

*If the screen you look at is all symcc, what is Copilot or Cursor still doing?*

You open the symcc board in Cursor. You see tasks, buttons and a chat with the lead. Everything on the screen looks like symcc. So a fair question is: what is Cursor, or Copilot, or Claude Code, still doing here?

The short answer: the harness brings the agents, the board brings the organization, and the UI lets you see and steer it. This post explains each one. It builds on [The engine, the leader, the host and the agents](2026-12-13-engine-leader-host-agents.md), which explains how symcc is put together.

## Three jobs

A harness is the coding-agent program you already use: Claude Code, Copilot CLI, Cursor or OpenCode.

| Part | What it gives you | Runs a model? |
|---|---|---|
| **The harness** | The agents: the model, sign-in and billing, and the agent loop | Yes |
| **The board** (the symcc engine) | The organization: tasks, rules, checks and merges | No |
| **The UI** | A view of the board, where you approve, answer and change settings | No |

Think of a building site. The harness is the contractors: they do the actual work. The engine is the project office: it keeps the plan, hands out jobs and checks the work before it is accepted. The UI is the office's notice board and front desk, where you see how things stand and give your answer.

## The harness supplies the agents

Everything that needs a model comes from the harness:

- **The model**, and your sign-in and billing for it.
- **The agent loop**: the part that thinks, reads and edits files, and runs shell commands.
- **The lead's chat window**, where you talk to the lead.
- **Subagents**, so the workers, the checker and the scouts can run beside the lead.
- **Tool permissions** and, where the harness has one, **its sandbox**.
- **The plug-in points** symcc uses: a plugin in Claude Code and OpenCode, an extension in Copilot CLI and in VS Code and Cursor.

symcc doesn't build any of this itself. It borrows it from the harness you already have.

## The board supplies the organization

The board is the symcc engine. It runs no model. It is the same code in every harness, and it keeps:

- the tasks and their states,
- a git worktree (its own copy of the code) for each task,
- which files each task may change,
- the git guard (which git commands an agent may run),
- the checker, your test sets and the merge queue,
- retries when a step fails,
- the scouts and their timers,
- the organizational memory (org-mem, notes agents leave each other) and the stats.

All of this lives in one folder in your project: `.symcc/`. The rule that keeps the engine free of any harness code is in [Engine and clients](../../docs/architecture.md#engine-and-clients).

## The UI is a view onto the board

Each client draws the board in its own way:

- the board panel in Claude Code,
- the board panel and the strip in OpenCode's terminal,
- the board and the sidebar in the symcc extension for VS Code and Cursor,
- the board as text, for example `/symcc` in Copilot CLI, which has no panel yet.

When you approve a task, answer a question or change a setting there, the action goes straight to the engine. No model is needed for that. In OpenCode, for example, the panel's own key presses (approve, pause, answer) don't wake the lead ([The lead in OpenCode](../guide/clients.md#the-lead-in-opencode)).

So the screen looks like symcc because it is symcc's view. The thinking behind the tasks still happens in the harness's agents.

## Why the split helps

- **The same board and rules everywhere.** Allowed files, the git guard, the checker and your tests apply the same way in every harness.
- **You can swap parts.** Change the lead, or the workers, and the way work runs stays the same. The board in `.symcc/` picks up where it was. [Plug in your own leader](2026-12-14-plug-in-your-own-leader.md) shows how far this goes: any MCP client, or your own model, can be the lead.

## Mixing harnesses

In the symcc extension for VS Code and Cursor you can mix agents ([The agents](../guide/clients.md#the-agents)):

- `symcc.agents` (`cursor` or `copilot`) picks whose agents run the lead, and the workers by default.
- `symcc.workerAgents` picks a separate default for the workers, checkers and scouts.
- Each role and each scout can set its own `agents:` line, which wins over both.

So the lead can run on Cursor's agents while the workers run on Copilot's, with one board and one set of rules.

## Where Claude fits today

symcc started as a Claude Code plugin, and there the workers are Claude subagents ([The agents do the work](2026-12-13-engine-leader-host-agents.md#the-agents-do-the-work)). When you turn on container mode, every worker, checker and scout runs as a `claude -p` process in its own container, on every harness ([Run agents in containers](../guide/running-on-its-own.md#run-agents-in-containers)).

In VS Code, if you want Claude's agents, use the Claude Code extension with the symcc plugin, not the symcc extension ([Install in Claude Code in VS Code](../guide/clients.md#install-in-claude-code-in-vs-code)). The symcc extension has no `claude` option for its agents yet. Adding one is being looked into, but it isn't promised.

## In short

The harness thinks. The board organizes. The UI shows you the board and carries your answers back to it. Copilot or Cursor isn't hidden behind symcc's screen: it is doing every piece of work that needs a model.
