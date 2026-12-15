# Five ways to run agents in parallel in Claude Code, and where symcc fits

*Claude Code now has five ways to do several things at once. Here is what each one is for, and what symcc adds on top.*

Claude Code's page [Run agents in parallel](https://code.claude.com/docs/en/agents) lists five ways to work on several tasks at once. They differ in who splits the work, whether the agents talk to each other, and where they run. This post explains each one in plain words, then shows where symcc sits.

## The five ways

### 1. Subagents

A subagent is a helper inside your session. It does a side job in its own context (its own memory of the conversation) and hands back a short summary.

**Use it when** a side job would fill your chat with search results or logs you won't read again.

### 2. Agent view

`claude agents` opens one screen where you start sessions that run in the background, see their state, and step in when one needs you. It is a research preview.

**Use it when** you have a few separate jobs, want to hand them off, and check back later.

### 3. Agent teams

A lead session starts teammates. They share a task list and send each other messages. It is experimental and off by default.

**Use it when** the pieces of work need to talk: share findings, argue, keep in sync. Our next post looks at teams in detail.

### 4. Projects

One long conversation, at claude.ai/code or in the desktop app, that starts parallel threads in the cloud or on your computer. It is a public beta on Pro, Max and Ultra.

**Use it when** the work spans days or weeks and should keep going while your machine is off.

### 5. Dynamic workflows

A script runs many subagents and checks their results against each other.

**Use it when** the job is too big for a handful of subagents (say, a 500-file change) or you want findings cross-checked.

### Helpers around them

- **Worktrees** give each session its own copy of the code (a separate git checkout), so parallel sessions don't overwrite each other.
- **Cross-session messaging** lets sessions you run yourself pass findings to each other.
- **`/batch`** splits one big change into 5 to 30 subagents, each in its own worktree.

## The five side by side

| Way | Who splits the work | Do the agents talk? | Where it runs |
|---|---|---|---|
| Subagents | Claude, in one chat | They report back to the chat | Your session |
| Agent view | You | They report to you | Background sessions on your machine |
| Agent teams | A lead session | Yes, directly | Sessions on your machine |
| Projects | Claude, in one long conversation | Threads report to the conversation | Cloud, or your computer |
| Dynamic workflows | A script | Results are cross-checked | Many subagents |

All five are good tools. Pick by the shape of the job: one quick side job, a few separate ones, a debate, long-running work, or a huge sweep.

## Where symcc fits

symcc is not a sixth way to start agents. It is an agent organization built on the same parts: in Claude Code its workers run as Claude Code agents, each in its own git worktree. What it adds is the process around them ([How it works](../guide/how-it-works.md)):

- **A board that lasts.** Tasks live in a plain file, `.symcc/board.json`, in your project. They are there next session, with who asked for each one and why.
- **A lead that splits the work.** You talk to your normal chat. The lead turns what you say into tasks, each with the files it may change, and sets their order.
- **Tests and a merge.** Nothing reaches your branch unless your tests pass. Finished tasks take turns in a merge queue, and an optional checker tries to break each change first ([Tasks](../guide/tasks.md)).
- **Retries and questions.** Failing tests send a task to a new worker with the output. A worker that needs a decision asks you, and the task waits for your answer.
- **Scouts.** Agents that run on a timer, look for bugs or missing tests, and report to the lead ([Scouts](../guide/scouts.md)).
- **Other hosts too.** symcc also runs in OpenCode, Copilot CLI, and VS Code or Cursor through the symcc extension ([Clients](../guide/clients.md)).

![The five ways Claude Code runs agents in parallel, side by side: subagents, agent view, agent teams, projects and dynamic workflows. Below them, symcc, which is not a sixth way but adds the process around the agents: a board that lasts, a lead that splits the work, tests and a merge, retries and questions, and scouts, built on Claude Code agents each in its own git worktree.](five-ways.svg)

How it compares with the five:

- Next to **subagents**, symcc keeps a list of the work after the chat ends, and checks and merges what the helpers made.
- Next to **agent view**, you don't start and track each session yourself; the lead does.
- Next to **`/batch`** and **dynamic workflows**, symcc is better for a steady stream of separate tasks over days. For one huge change split 30 ways right now, `/batch` or a workflow is the quicker tool.
- Next to **projects**, symcc runs on your machine while your session is open. Work stops when you close it and picks up next time. If you need work to go on while your laptop is off, projects do that and symcc does not.

So: the five ways start agents. symcc runs them like a small team, with a board, a quality check and one person to ask, you.
