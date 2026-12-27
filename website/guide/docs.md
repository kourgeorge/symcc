# Documentation

Every detail of symcc, one topic per page. New here? Start with [Get started](get-started.md) and [How it works](how-it-works.md). To find a word, use the search box at the top of every page: it looks through the guide, the blog and the research notes.

## Using symcc

- [The board](board.md): the panel, live status, the task page, tracing a task back, and where to see what a task did.
- [Tasks](tasks.md): states and the merge queue, what happens when a worker finishes, approval before merge, investigations and errands, task types and worker roles, and the [messages between agents](tasks.md#messages-between-agents).
- [Scouts](scouts.md): agents that look for work on a timer; running them on demand and pausing them.
- [Running on its own](running-on-its-own.md): which branch work goes into, keeping work moving, and stats on time and tokens.
- [Organizational memory](org-mem.md): the short notes every agent reads in its prompt: how a note gets in, where it is saved, who gets which notes, and what it costs.
- [Clients](clients.md): Claude Code, VS Code, OpenCode, Copilot CLI, the VS Code and Cursor extension, MCP clients (Codex), and chat apps.
- [Troubleshooting](troubleshooting.md): disabling symcc, where everything lives, and good to know (with the slow-step log).
- [Reference](reference.md): every command, setting, file and board key.
- [Three ways a task can end](../blog/2026-11-30-three-ways-a-task-can-end.md): blog post on the three workflows and how a task type picks one.
- [Follow a task through the pipeline](../blog/2026-12-01-follow-a-task-through-the-pipeline.md): blog post with a state diagram of every state and how a task moves between them.
- [Run only the tests a change needs](../blog/2026-12-01-test-sets-run-only-what-changed.md): blog post on test sets, which run only the tests that match the files a task changed.
- [symcc now lives inside Cursor and VS Code](../blog/2026-12-01-symcc-in-cursor-and-vs-code.md): blog post on the editor extension: the board, the Settings page and the Guide.
- [Who talks to whom](../blog/2026-12-02-who-talks-to-whom.md): blog post on how the owner, the lead and the workers talk, with a diagram of who sends what to whom.
- [Parallel agents don't clash if you plan the files](../blog/2026-12-02-parallel-agents-dont-clash.md): blog post on how symcc avoids merge conflicts between parallel agents, and where it does not help.
- [Can a subagent ask you a question?](../blog/2026-12-03-how-a-worker-asks-you-a-question.md): blog post on why Claude Code subagents can't ask you questions, and how a symcc worker asks with `ask_owner`.
- [Scouts: agents that look for work on a schedule](../blog/2026-12-03-scouts-work-found-while-you-are-away.md): blog post on scouts, their timers and cron times, why they can't change your code, and how they compare with Cursor Automations and Claude Code scheduled tasks.
- [Is symcc an agentic software factory?](../blog/2026-12-03-symcc-as-an-agentic-software-factory.md): blog post on how symcc fits the "agentic software factory" idea, how it differs by keeping work off GitHub, and what its own quality numbers say.
- [Choose a model for each job](../blog/2026-12-04-a-model-for-each-job.md): blog post on picking a model per role, scout and checker, what each host does with the `model:` line, your own models in VS Code and Cursor, and the catches.
- ["Stop" has to mean stop](../blog/2026-12-05-stop-has-to-mean-stop.md): blog post on a checker that took symcc's stop message for a prompt injection, why it was right to doubt it, and why the host now ends a stopped agent itself.
- [Checklists that get better](../blog/2026-12-07-checklists-that-get-better.md): blog post on how a role's checklist changes over time: an agent suggests one line, you approve it, git keeps every change, and how Claude Code, Copilot and Cursor do it.
- [symcc fixes its own organization](../blog/2026-12-08-symcc-fixes-its-own-organization.md): blog post on the org-reflection scout, which reads how the lead, workers, checker and scouts work together and proposes small changes with a number to check, and on the two changes the owner approved.
- [symcc and the anatomy of an AI software factory](../blog/2026-12-08-anatomy-of-a-software-factory.md): blog post comparing symcc with the eight parts of the article "Anatomy of an AI Software Factory": where the article goes further (evidence per criterion, rules by area), where symcc goes further (a lead you talk to, scouts, several repos and clients, an organization that looks at itself), and a four-level ladder.
- [Plug in your own leader](../blog/2026-12-14-plug-in-your-own-leader.md): blog post on swapping the lead: any MCP client through `src/hosts/node/mcp.ts`, or your own model on an OpenAI-compatible server with the daemon's `--agents direct`, how news reaches a lead that only thinks on its turn, where keys go, and the limits.
- [Codex as the lead: a hands-on guide](../blog/2026-12-15-codex-as-the-lead.md): blog post on running symcc with Codex (or any MCP client) as the lead: `symcc serve` does the work, the MCP server only talks, the setup step by step, what to expect, and fixes for common problems.
- [An organization that rewrites its own rules](../blog/2026-12-15-an-organization-that-rewrites-its-own-rules.md): blog post on the checklist loop in real use: scouts find repeated failures, you approve a line, the next run checks it; how the general checklist went from empty to two lines, and other ways symcc improved itself.
- [Model names that travel](../blog/2026-12-16-model-names-that-travel.md): blog post on how the shared model picker resolves role names, and what those names do and don't guarantee across clients.
- [Slow or stuck? How to tell a busy agent from a hung one](../blog/2026-12-17-slow-or-stuck.md): blog post on why a quiet agent is often stuck on an approval prompt nobody sees, which time limit (`test_minutes`, `max_minutes`, the 20-minute stuck-call rule) catches which kind of quiet, and when symcc asks you versus retries on its own.
- [The harness, the board and the UI: who does what](../blog/2026-12-17-harness-board-ui.md): blog post on what Claude Code, Copilot, Cursor or OpenCode still do when the screen is all symcc: the harness brings the agents, the board brings the organization, the UI is a view of the board; plus mixing harnesses and where Claude fits today.
- [Don't talk over the person](../blog/2026-12-18-dont-talk-over-the-person.md): blog post on how symcc sorts board news into urgent, needs a decision and routine, holds routine news while you talk to the lead (sent as one summary when the lead's turn ends, or after 5 minutes), and why anything that needs action must never be marked routine.
- [Good agents, bad team](../blog/2026-12-19-good-agents-bad-team.md): blog post on five ways a group of agents fails even when each agent behaves well (from Anthropic's study), what helped, what symcc does about each (one owner per job, one merge queue, a capped org-mem) and what it leaves open.
- [Your agents on your phone: a conversation or the whole board](../blog/2026-12-20-your-agents-on-your-phone.md): blog post comparing phone options for coding agents (Claude Code Remote Control, Codex in the ChatGPT app, Cursor Mobile, JetBrains Air, OpenCode web, symcc's web board), how `/symcc-web` puts the whole board in your phone's browser and keeps it safe, and where the chat apps do better (push, working from anywhere).
- [A memory that stays small: how an agent organization remembers what it learned](../blog/2026-12-23-a-memory-that-stays-small.md): blog post on why org-mem is kept small (100-character headlines, at most 60 notes, details opened only when needed), how notes reach only the agents they fit, how the lead and a review scout curate them, the lesson of notes cut silently with "…", and what org-mem doesn't do.
- [Stop by changing the board](../blog/2026-12-24-stop-by-changing-the-board.md): blog post on why "stop" in symcc is a change to the board, not an order to a process: requests start work, a new board state stops it, the driving window checks the board every 2 s and stops its own workers, only the driver cleans up folders, and the limits (up to ~2 s, someone has to drive, a small loop).
- [One conversation, two screens](../blog/2026-12-25-one-conversation-two-screens.md): blog post on carrying on VS Code's own chat in your browser with no second agent: **symcc: Open this chat on the web** serves the board from the VS Code window, so there is one lead and one chat, each question is answered once on any screen, the board stops with VS Code, and where Claude Code Remote Control does better (push, working away from your Wi-Fi).
- [Coding was never the bottleneck](../blog/2026-12-26-coding-was-never-the-bottleneck.md): blog post on where an agent task's time goes on symcc's own board (work is about 6% over the last 30 days; the rest is the backlog, waiting on other tasks, a free slot, tests and the merge queue), why a faster model helps less than shorter waits, how to see your own figures with `/symcc-stats`, and what the numbers can't tell you (no lead tokens per task, no dollars, no user value).
- [A lead that learns how you work](../blog/2026-12-27-a-lead-that-learns-how-you-work.md): blog post on `.symcc/owner.md`, the profile of how you work that only the lead reads: how it differs from org-mem, how the org-reflection scout proposes at most 3 lines seen at least 3 times and you pick **Apply** or **Skip**, the 4,000-character cut, and how it compares with Claude Code auto memory and ChatGPT memory. That file is now `.symcc/lead.md`, the lead's rules in three parts (Decide on your own, Always ask, How to work): see [Your rules for the lead](tasks.md#your-rules-for-the-lead-symccleadmd).
- [What's new](../../CHANGELOG.md): every release, newest first, as a timeline.

## For contributors

- [Architecture](../../docs/architecture.md): where the code is, the engine and the clients and the rule between them, running the tests, renaming the plugin, and the team picture.
- [Workspace design](../../docs/workspace-model.md): the design for one board over several repos.
- [Research notes](../../docs/research/index.md): answers from investigation tasks, kept as notes, newest first.
- [The demo](../../docs/demo.md): how the demo picture is made.
- [Releasing](../../docs/releasing.md): the two release tracks (the plugin and the VS Code and Cursor extension) and the protocol number.
- [Editor pictures](../../docs/editor-pictures.md): how the `editor-*.svg` pictures of the extension are made.
- [Poster](../media/poster.svg): a one-page A3 poster of symcc (also as `poster.png`).
- [Terminal poster](../media/poster-terminal.svg): a dark, terminal-style poster of symcc with a light animation (also as `poster-terminal.png`).
- [Built with symcc](built-with-symcc.md): symcc's own numbers: tasks, tries, tokens and what scouts found. Made by `bun scripts/site-stats.ts`.
