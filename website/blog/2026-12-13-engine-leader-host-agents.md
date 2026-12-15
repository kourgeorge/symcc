# The engine, the leader, the host and the agents

*How symcc is put together, and where it is going*

symcc is the operating system of an agent organization. It has four parts, and each part has one job. The engine runs the organization. The leader thinks and talks to you. The host connects them. The agents do the work.

This post explains each part, why the split helps you, what works today, and what comes next.

![The four parts of symcc. You talk with the leader, in both directions. Inside the host, the leader changes the board only through symcc's tools, and the engine sends the leader news. The engine starts the agents, the workers, the checker and the scouts, each in its own folder and inside its rules, and they report back. The host wraps all of them and gives the engine files, git, timers, a screen, a way to run agents and a way to reach the leader.](four-parts.svg)

## The engine runs the organization

The engine is the part that never changes from one program to the next. It lives in `hooks/app/` and `hooks/core/`, and it is the same code in every host.

It keeps the board: every task, its state and its history. It decides what starts next. It gives each task its own copy of the code (a git worktree). It holds the rules: which files a task may change, and which git commands an agent may run. It prepares each task, runs the checker, runs your tests, merges, and retries when a step fails. It runs health checks, wakes scouts on their timers, keeps the organizational memory (org-mem, the notes agents leave for each other) and counts the stats.

All of its state lives in one folder in your project: `.symcc/`.

The engine has no opinion on which model you use. It doesn't plan. It doesn't talk to you. It just runs the organization, the same way every time.

## The leader plans and talks to you

The leader is an agent. It reads what you ask, turns it into tasks, sets the order, and decides what to do when something goes wrong. It is the one you talk to.

The leader can't change the board by hand. It changes it only through symcc's tools: `add`, `change`, `approve`, `board` and the rest ([hooks/app/tools.ts](../../src/engine/app/tools.ts)). So whatever the leader decides, the engine's rules still apply.

The engine also talks back. When a task finishes, fails or needs a decision, the engine sends the leader news. The leader then asks you only what it can't decide itself. In auto mode, two things that used to come straight to you now go to the leader first: a worker's request for more files, and a task the checker sent back twice. The leader can keep it going, or hand it to you with a clear question.

The leader can be any capable agent. Today it is Claude in Claude Code, the model in OpenCode or Copilot CLI, or a Cursor or Copilot agent in the editor extension.

## The host connects them

The host is the program symcc runs in. Today that is Claude Code, OpenCode, Copilot CLI, the VS Code and Cursor extension, and a plain Node command line.

The host gives the engine what it needs from the outside world: files, git, timers, a screen, a way to run agents, and a way to reach the leader (`lead.send`). The engine asks for these in its own words, through one interface: [hooks/host.ts](../../src/engine/host.ts). It never imports a host. The rule and the checks that keep it are in [Engine and clients](../../docs/architecture.md#engine-and-clients).

Each host also says how its leader is woken when news arrives:

- **Now.** Claude Code submits the news as a new prompt, so an idle leader starts thinking at once ([hooks/claude/host.ts](../../src/hosts/claude/host.ts)). OpenCode, Copilot CLI and the editor extension wake their leaders now too.
- **At its next turn.** The Node command line keeps the news until its next step and prints it under `[lead]` ([hosts/node/host.ts](../../src/hosts/node/host.ts), `NODE_FEATURES`).

## The agents do the work

The agents are the workers, the checker and the scouts. Each one gets its own folder and works inside the engine's rules. A worker may change only its task's files. A checker and a scout only read.

The host decides how an agent runs. In Claude Code it is a Claude subagent. In the Node command line it is a `claude -p` process. In the editor extension it is a Cursor or Copilot agent, picked per role if you like ([The agents](../guide/clients.md#the-agents)).

## Why this matters to you

- **You can swap the leader or the agents and keep the organization.** The board, the rules, org-mem and the stats live in the engine and in `.symcc/`. A new model, or a new program, picks them up where the last one stopped.
- **The rules live in one place.** What may merge, which files a task may touch, which git commands are allowed: the engine checks these for every agent. They don't depend on each agent's goodwill.
- **The same organization runs where you work.** In your editor, in a terminal, and later as a service in the background.

## What exists today

All of this is shipped and working:

- The engine and the host interface, with the five hosts above.
- Claude Code waking its leader with a new prompt.
- The VS Code and Cursor extension running **its own leader**. Its `editor/serve.mjs` runs the engine and a leader chat on the Cursor or Copilot SDK ([hosts/vscode/lead.ts](../../src/hosts/vscode/lead.ts)). Started in a terminal, it is a small chat, so it runs even with no editor open.
- `bun hosts/node/main.ts serve`, which runs the engine with no window until you stop it ([Running symcc without Claude Code](../../docs/architecture.md#running-symcc-without-claude-code)).

So today you can already run symcc's own leader in `tmux` on your computer and reach it over SSH. It is just not written down as a path yet.

## What is next

These are plans, not features. Each step leaves everything that works today as it is.

1. **Docs for running symcc's own leader over SSH** (T-1662), so the path above is one you can follow.
2. **An optional "no panel" setting** (T-1663), for when you only want the chat.
3. **A new background entry**, `hosts/vscode/daemon.ts` (T-1664), so the engine and its leader can run with no editor and no terminal.
4. **Then, one at a time:** optional `claude -p` workers in that entry; a launchd service, so it starts with your Mac; a Telegram bridge that accepts messages only from you; and later an MCP server, so another agent, such as Codex, can be the leader.

The last step has its own design note: [a headless Codex lead for symcc](../../docs/research/design-a-headless-codex-lead-for-symcc-mcp-server-background.md). Its short answer is "not today, but most of the parts are built."

![Today and next. The top row shows the hosts that run symcc today: Claude Code, which wakes its leader with a new prompt; OpenCode; Copilot CLI; the VS Code and Cursor extension, which runs its own leader in serve.mjs; and the Node command line, whose serve command runs the engine with no window. The second row, drawn dashed, shows what is planned and not built: a background entry, hosts/vscode/daemon.ts; claude -p workers, a launchd service and a Telegram bridge; and an MCP server so another agent, such as Codex, can be the leader. Both rows run the same engine, drawn at the bottom.](today-and-next.svg)

## The missing piece

A leader needs three things from symcc.

- **Commands**, from the leader to symcc. These exist: the leader's tools.
- **Context**, so the leader knows what is going on. This exists too: the board, org-mem and the leader's guide.
- **Events that wake the leader**, from symcc to the leader. This is what's left.

When symcc runs the leader itself, or when the host can submit a prompt, waking is easy. The hard case is a leader symcc doesn't run, connected over MCP (the Model Context Protocol, a standard way to give an agent outside tools). An agent like that doesn't start thinking just because a message arrives. It thinks when someone gives it a turn.

So the news has to be pushed in as a new turn. For Codex, the design note suggests `codex queue`, which an earlier spike showed starts a turn on an idle Codex session in about half a second. It also keeps a `news` tool as a backstop, so the leader can ask for what it missed. Whether this holds up with a phone and an idle session is still a question for a trial.

## In short

The engine runs the organization. The leader decides. The host connects them. The agents do the work. Keep those four jobs apart, and you can change any one part without losing the others. That is the direction: one organization, its rules and its memory, with whichever leader, agents and screen suit you.
