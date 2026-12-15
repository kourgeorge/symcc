# symcc and the anatomy of an AI software factory

*A recent article splits an AI software factory into eight parts. symcc has most of them, and adds the organization around the line. A software factory is one thing an agent organization does.*

## The article in short

[Anatomy of an AI Software Factory](https://www.dailydoseofds.com/p/anatomy-of-an-ai-software-factory/), by Avi Chawla (Daily Dose of Data Science, 6 December 2026), starts from a wall most of us know. One coding agent works fine. Open a second and a third, and "two of them edit the same file and one quietly overwrites the other."

Its point: teams that ship at scale "use the same models you do. What they have is a process around the agents." The hard part is "many agents changing one codebase". It gives three fixes: a copy of the code per agent, a merge queue, and an independent inspector, because "agents asked to grade their own output reliably praise it." Then it lists eight parts, each a plain file in a Claude Code plugin.

An [earlier post](2026-12-03-symcc-as-an-agentic-software-factory.md) compared symcc with a different guide, mostly on GitHub versus local work. This one goes through this article part by part.

## Part by part

| Article part | symcc | Difference |
|---|---|---|
| 1. Intake: a Markdown ticket, or a GitHub issue labelled `factory` | You tell the lead in plain words; scouts find work on a timer | No issue tracker in symcc |
| 2. Ledger: ticket statuses that "only the supervisor updates" | The board, a plain file; workers can't edit it | Same idea |
| 3. Work order: a spec writer turns each ticket into 3 to 6 criteria, each naming its test or screenshot | The lead writes the task, its files, and a "Done when" line naming the test | No separate spec stage |
| 4. Isolated stations: a git worktree per builder | A worktree and branch per task, plus a list of files it may change | symcc adds the file list |
| 5. Builders: a fresh session per ticket; rework goes to a new session | Every retry or rework starts a fresh worker | Same idea |
| 6. Inspection: an evaluator that never saw the build, with no edit tools | The checker: a fresh agent that can't edit files and tries to break the change | symcc's is optional |
| 7. Gates: hooks, an approver with hard rules, a merge queue | Guards, merge modes, `needs_review`, your tests, one merge queue per repo | No rules by area in symcc |
| 8. Measurement: run records and a `kaizen.md` file | A timeline per task, `/symcc-stats`, org-mem, checklists | symcc adds a scout that studies the organization |

The overlap is large. Worktrees, a fresh inspector and a merge queue are not new on their own: the article names teams, like Stripe and Spotify, that already work this way.

Two matches are close. The article's rework builder "gets the earlier work through git and the inspector's feedback in its prompt." A new symcc worker keeps the task's folder and branch, with the failing test output or the checker's report in front of it ([When something goes wrong](../guide/tasks.md#when-something-goes-wrong)). And the article's merge step "does not depend on an LLM". symcc's merge queue is code too ([The way to the merge](../guide/tasks.md#the-way-to-the-merge)).

## Where the article goes further

**Done is defined first, with evidence.** In the article, each criterion names the check that proves it, and the evaluator writes its own evidence for each one. symcc has a "Done when" line in every change task, written by the lead. The worker says how it met each item, and the checker checks that the change does what the task asks. But there is no separate spec stage, and no record of evidence per criterion.

**Risk rules by area.** The article's approver sends "schema changes, the factory's own configuration and dependency edits" to a person, and its setup asks for paths like auth, billing and migrations that a person must always review. symcc has no rules per area or file type, on purpose: one general rule for any kind of work. Its gates are the mode (auto merge, approve merge or paused), `needs_review` on one task, the checker, your tests and the file-list check ([Approval before merge](../guide/tasks.md#approval-before-merge)). That is a real difference.

**Checks during the build.** One hook type-checks after every edit; another stops a builder from finishing while checks fail. symcc's test gate runs after the worker hands back.

**An inspector every time.** The article's evaluator always runs and takes screenshots of the app. symcc's checker is off by default, because it costs time and tokens ([The checker](../guide/tasks.md#the-checker)).

**GitHub in and out.** Issues come in, a pull request goes out. symcc stays on your machine ([the earlier post](2026-12-03-symcc-as-an-agentic-software-factory.md#the-big-difference-github) covers that trade-off).

## Where symcc goes further

The article organizes the production line. symcc also models the organization that does the work.

![symcc's work as a loop of four steps: scouts observe the project on a timer, the lead writes the tasks on the board, workers execute them each in its own worktree, and the checker, your tests and the merge queue evaluate the results, before the scouts look again. In the middle, continuous operation, with organizational memory (org-mem) shared by every step.](factory-loop.svg)

**A lead you talk to.** In the article, you start a run with `/factory:run 3` and a supervisor moves tickets between stations. In symcc, you talk to the lead at any time, while work runs. It turns what you say into tasks, sets their order, and asks you when a choice is yours. A worker can ask you a question mid-task and get the answer back ([When a worker needs you](../guide/tasks.md#when-a-worker-needs-you)).

**A file list per task.** Each task lists the files it may change. An edit outside the list is refused and becomes a request to you ([Parallel agents don't clash](2026-12-02-parallel-agents-dont-clash.md)). The article doesn't describe file limits.

**Scouts that find work.** The article's line waits for tickets. symcc's scouts look for bugs, missing tests and old packages on a timer ([Scouts](../guide/scouts.md)). From 9 November to 2 December, 365 of 1,380 tasks came from scouts (26%), and 325 of those merged ([Built with symcc](../guide/built-with-symcc.md)).

**Several repos and clients.** One board can hold several repos, each with its own tests and merge queue ([Projects](../guide/running-on-its-own.md#projects-repos-anywhere-on-disk)). The same board runs in Claude Code, OpenCode, Copilot CLI, and VS Code or Cursor ([Clients](../guide/clients.md)). The article's factory is a Claude Code plugin.

**More than code.** The same board takes questions ([investigations](../guide/tasks.md#investigation-tasks), answered as notes) and writing. In the same 24 days, 60 investigations were answered and 143 tasks went to the docs and writer roles.

**An organization that looks at itself.** The article keeps run records and a `kaizen.md` file, because "fixing an agent's instructions improves every ticket that follows." In symcc, agents suggest notes for org-mem (organizational memory, the notes every agent reads), and one line at a time for their role's checklist, which you Apply or Skip ([Checklists that get better](2026-12-07-checklists-that-get-better.md)). And the org-reflection scout reads the task history once a day and proposes small changes, each with a number to check ([symcc fixes its own organization](2026-12-08-symcc-fixes-its-own-organization.md)). The scout changes nothing itself; a prompt or role change waits for your yes.

## Four levels

The article puts a factory on top of the agent loop and the harness. Two more levels make a ladder:

| Level | What it is | What it adds |
|---|---|---|
| 1. Harness | One coding agent: a model, tools and a loop | "One worker at one workstation" |
| 2. Software factory | Stations, independent checks, a merge queue, records | Many agents in parallel, checked |
| 3. Agent organization | A lead you talk to, a board that lasts, roles, memory, scouts | You give the direction; it plans and finds work |
| 4. An organization that adapts | It reads its own history and changes how it works | It learns to work better |

Levels 1 and 2 are the article's. Levels 3 and 4 are our words ([What is an agent organization?](2026-11-29-what-is-an-agent-organization.md)).

symcc covers levels 2 and 3, with a first step on level 4: the org-reflection scout, whose changes you approve one at a time. Whether they help isn't measured yet.

![The four levels drawn as steps, from 1, Harness, at the bottom, through 2, Software factory, and 3, Agent organization, to 4, An organization that adapts, at the top. A bracket marks levels 2 and 3 as what symcc covers, and a dashed bracket marks level 4 as its first step.](four-levels.svg)

So a software factory is one thing an agent organization does. symcc is a way to run an agent organization that lasts; building software, factory style, is its main use, not its only one.

## symcc's own numbers

From symcc building itself, counted from 9 November to 2 December 2026 ([Built with symcc](../guide/built-with-symcc.md)):

| Measure | Value |
|---|---|
| Tasks merged | 1,204 |
| Merged with no person approving | 1,118 (93%) |
| Change tasks right on the first try | 55% |
| Tries sent back by the checker | 639 |
| Tries stopped by failing tests | 127 |

They are symcc's own numbers, not an outside measure of quality. "Merged with no person approving" means the gates passed, not that every change was right.

## Limits, said plainly

- **We read the article, not its code.** We didn't run its factory; the tables come from its text.
- **One repo, one owner.** symcc's numbers come from symcc building itself.
- **What symcc lacks** is listed under "Where the article goes further". This post compares; it doesn't promise those parts.
- **Only as good as your tests.** If your tests miss a bug, the merge gate misses it too.
- **Work runs while your session is open**, and picks up next time ([How it works](../guide/how-it-works.md#the-parts-and-their-names)).
- **The guards stop honest mistakes.** They are not a sandbox ([Why it is built this way](../guide/how-it-works.md#why-it-is-built-this-way)).
