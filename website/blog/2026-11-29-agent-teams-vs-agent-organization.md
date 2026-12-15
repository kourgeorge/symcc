# Agent teams vs an agent organization

*Claude Code's agent teams and symcc both have a lead and several agents. They solve different problems.*

Claude Code has an experimental feature called [agent teams](https://code.claude.com/docs/en/agent-teams). symcc is an agent organization that runs inside Claude Code and other clients. Both have a lead and several agents, so it is fair to ask how they differ. Short answer: a team is built for agents that talk to each other; symcc is built for agents that work alone and have their work checked before it reaches your branch.

## What agent teams are

An agent team is one **lead** session plus **teammates**. Each teammate is a full Claude Code session with its own context (its own memory of the conversation). Teammates send each other messages by name, and you can open any teammate and talk to it directly.

Teams are off by default. Turn them on with an environment variable, in your shell or in `settings.json`:

```json
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" } }
```

Then ask Claude for teammates in plain words. Hooks (small scripts Claude Code runs at set moments) called `TeammateIdle`, `TaskCreated` and `TaskCompleted` let you add quality gates, for example: refuse to mark a task completed until a check passes.

The docs name the best uses: research and review, debugging with competing ideas (teammates try to prove each other wrong), new modules with separate owners, and changes across frontend, backend and tests. They suggest starting with 3 to 5 teammates, and warn that teams use a lot more tokens than one session.

## The differences, one by one

### The task list

**Agent teams.** The lead makes tasks and teammates work through them. In the default mode (all teammates inside your terminal) you open the list with Ctrl+T in the lead's terminal. A task is pending, in progress or completed. A task can wait on others and shows as blocked until they are done. A teammate can claim the next free task by itself; file locking stops two from claiming the same one. The list is stored in `~/.claude/tasks/session-<first 8 characters of the session id>/`. It belongs to the session that owns the team: there is one team per session, and a team can't be shared across sessions. The docs also warn that task status can lag: a teammate sometimes forgets to mark a task completed, and the tasks waiting on it stay blocked.

**symcc.** The board is a file in your project, `.symcc/board.json`. You see it in the board panel, in VS Code or Cursor, in OpenCode, and as text in the chat (`/symcc-tasks`). A task has more states: todo, doing, waiting (for you), review, failed, paused, done, dropped and backlog. Each task has a `priority` and an `after` list of tasks it waits for. Its status moves when symcc sees the result (tests passed, merged, failed), not when an agent remembers to update it. And the board is still there next session ([How it works](../guide/how-it-works.md)).

### How the work reaches your branch

**Agent teams.** Teammates edit your files directly. There is no separate copy per teammate, so the docs tell you to split the work so each teammate owns different files; two teammates on one file overwrite each other. There is no built-in test or merge step. You can add checks with hooks.

**symcc.** Each task gets its own git worktree (a separate copy of the code) on its own branch, and a list of the files it may change. When the worker is done, symcc commits its work and checks that it changed only its files. An optional checker (a fresh agent) tries to break the change. Then the task joins a merge queue: it catches up with your branch, your tests run, and it merges only if they pass ([Tasks](../guide/tasks.md)). In approve merge mode it waits for your yes first.

### When a worker stops or fails

**Agent teams.** The docs say teammates may stop after errors instead of recovering. A teammate whose turn ends on an error tells the lead. You look at its output, then give it more instructions or start a replacement. The lead can also stop too early; then you tell it to keep going.

**symcc.** A failure has a plain reason on the task page: tests failed, the checker found problems, files outside the task, out of time, an error, and so on. Failing tests or a checker's findings start a new try with a new worker and the failure output, up to `auto_retries` times (2 by default). After that the task is failed, and the lead and you decide: retry, change the task, or drop it. A worker that runs past `max_minutes` makes symcc ask you "Give it more time?". A worker that needs a decision asks you, and the task waits for your answer. In every case the work done so far is kept.

![On the left, an agent team: a lead and teammates message each other and all edit your files directly, so you split the files yourself and add tests with your own hooks. On the right, symcc: the lead puts tasks on a board that lasts, each worker works alone in its own copy, and the file check, the optional checker and the merge queue with your tests come before your branch.](teams-vs-organization.svg)

## The comparison in one table

| | Agent teams | symcc |
|---|---|---|
| Talking to each other | Teammates message each other directly | Workers work alone and report to the lead |
| Task list | Ctrl+T in the lead's terminal; pending, in progress, completed, blocked | A board file in the repo, seen in every client; nine states, priority, `after` |
| Own copy of the code | No; split the files yourself | Yes; a worktree and branch per task |
| Tests and merge | Add your own with hooks | Built in: file check, optional checker, tests, merge queue |
| A worker that fails | You nudge it or start another | New try with the failure output, then the lead and you |
| Lasts beyond a session | Team ends with the session; `/resume` doesn't bring back in-process teammates | The board is there next session |
| Finding work by itself | No | Scouts run on a timer and report to the lead ([Scouts](../guide/scouts.md)) |
| Your control | Talk to any teammate; approve permission prompts | Modes (auto merge, approve merge, paused), per-task review, questions on the board |
| Memory across tasks | Project files like CLAUDE.md | The same, plus org-mem: short shared notes the lead keeps |
| Several repos | The session's folder | One board can drive several repos, one task per repo |

## Where agent teams are better

- **Debate.** Five agents testing five ideas about a bug and arguing until one survives: teams do that. symcc workers don't talk to each other.
- **Light, one-off research.** "Look at this library from three angles" needs no board, no tests and no merge. A team is quicker to start.
- **Talking to a worker mid-task.** In a team you open a teammate and type to it. In symcc you talk to the lead; it can pass a short note to a running worker, and your answers go back to the worker that asked ([Steer, don't restart](2026-11-29-steer-dont-restart.md)).

## Where symcc is better

- **Changing code safely while you do other things.** Own copy, own file list, your tests, one merge at a time.
- **Work over days.** The board stays, tasks wait on each other, and scouts keep finding work.
- **Knowing what happened.** Each task keeps a timeline and a report, and `/symcc-stats` shows time and tokens.

## Using both

Both start agents in the same Claude Code session, so they could meet. How symcc behaves with agent teams turned on is still being checked, so we don't promise it works yet.

## In one line

An agent team is a meeting room. symcc is a workshop with a job board and a quality check at the door.
