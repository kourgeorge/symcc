# Patterns for multi-agent work, and how symcc does each

*One agent can't do it all. Here are the usual ways to split the work, and where each one lives in symcc.*

MindStudio's guide [How to build a multi-agent workflow](https://www.mindstudio.ai/blog/how-to-build-multi-agent-workflow) lists the ideas behind multi-agent work. This post explains them in plain words, then shows how symcc, an agent organization for coding, does each one, and where it differs.

## Why one agent is not enough

A single agent does well on a short job. On a long one, it starts to slip:

- its context (everything it has read so far) keeps growing, and it forgets rules you gave it early on;
- it does one thing at a time;
- when it fails halfway, you often start over.

The fix in the article is a split. One agent, the **orchestrator**, holds the plan. In the article's words, it "doesn't do the work. It coordinates it." Narrow **workers** each get one bounded job, the tools for that job, and a clear test for when it is done.

## The patterns, in plain words

- **Sequential.** Step B starts when step A ends. Easy to follow, but slow.
- **Parallel (fan-out).** Split the work into parts that don't touch each other, run them at the same time, then put the results together.
- **Conditional branching.** What happens next depends on the result. The article's example: failed tests go to a debugger.
- **Iterative loops.** A reviewer sends work back until it is good. The Kanban version moves each task through fixed states: pending, in progress, review, done.

Around the patterns, the article adds a few rules:

- **A task queue, not a chain of messages.** Keep tasks in a file or table with an id, status, priority and owner, instead of passing output from agent to agent.
- **Design for failure.** Plan for timeouts, bad output, a failed step that others wait on, made-up tool calls, and work that stops halfway. The article's rule: "the system controls the agent, not the agent controls the workflow."
- **A review layer.** Pass/fail checks, scores, and a human when the system is unsure.
- **Keep it manageable.** Few agent types, log everything.
- **Triggers.** Start work on a timer or on an event, not only when a person asks.

Its advice on size: an orchestrator, a worker and a reviewer are often enough.

## How symcc does each one

| Idea from the article | How symcc does it |
|---|---|
| Orchestrator that coordinates, not works | The **lead** (your normal chat) plans, makes tasks, starts workers and decides what to do when one fails ([How it works](../guide/how-it-works.md)) |
| Narrow worker with a bounded task | Each task has a list of files it may change, a role (like writer or tester), and a "Done when" line that says how it will be tested ([Tasks](../guide/tasks.md)) |
| Persistent task queue | The board is a plain file, `.symcc/board.json`. Each task has a status, a `priority`, and an `after` list of tasks it waits for |
| Sequential | A task with `after` starts only when the tasks it names are done |
| Parallel fan-out and merge | Tasks run side by side, each in its own git worktree (a separate copy of the code) on its own branch. One merge queue per repo tests and merges them one at a time |
| Conditional branching | Failing tests, or a checker that finds problems, send the task to a new worker with the failure output |
| Match tools to agents | A worker may edit only its task's files; an edit outside is refused and becomes a file request to you. Scouts and checkers can only read. The scope check at merge time backs this up |
| Design for failure: timeouts | After `max_minutes` (45 by default) symcc asks you "Give it more time?" |
| Design for failure: retry, then a person | Up to `auto_retries` new tries (2 by default); then the task fails and the lead and you decide |
| Review layer | Your tests must pass before anything merges. Optional extras: the checker (a fresh agent that tries to break the change), approve merge mode (you approve each task), worker questions, and notices from the lead |
| Triggers | Scouts: agents that run on a timer and report what they find to the lead ([Scouts](../guide/scouts.md)) |
| Log everything | Each task keeps a timeline of what happened in each try, and each worker's report |
| Watch the cost | `/symcc-stats` shows time and tokens per task, stage, role and day ([Reference](../guide/reference.md)) |

The article's three agents map neatly: the lead is the orchestrator, a worker is the worker, and the tests plus the optional checker are the reviewer.

![The article's parts, each with an arrow to the part of symcc that does the same job: the orchestrator is the lead, your normal chat; a worker with one bounded job is a symcc worker with its own worktree and file list; the reviewer is your tests plus the optional checker; and the task queue is the board, the file .symcc/board.json.](patterns-map.svg)

## Where symcc is different

- **No shared state object.** The article has agents read and write one shared store. In symcc each worker has its own copy of the code and never sees another worker's half-done edits. What agents learn across tasks goes into short shared notes, the organizational memory (org-mem), and the lead decides which notes to keep.
- **A worker that asks keeps going.** When a worker needs a decision, it asks you and waits. Your answer goes back to the same worker when it can still be reached, so it carries on with what it already knows. If it can't, a new worker starts with your answer, and the work done so far is kept.
- **Things symcc does not do yet.** It has no "run the same task several times and pick the best" step (the article calls this stochastic consensus), and no hard cost limit that stops work. It shows the cost in the stats, but you watch it yourself.
- **Where the article's approach is better.** A general workflow tool can wire any steps you like. symcc is built for one job: changing code safely.

The patterns are old ideas. symcc puts them in one place: you talk to the lead, and the rest follows these rules.
