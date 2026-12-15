# What is an agent organization?

*Not a swarm, not a pipeline: an organization.*

One agent is a helper. You ask, it answers, you check. Ten agents in one chat is a crowd. They all talk, they all edit, and you are left to sort it out. So what turns a crowd into a team?

The answer is the same as for people. A group of agents becomes an organization when it has five things every working company has:

- people who take initiative;
- a way the work moves;
- a shared place where the work lives;
- a memory that learns from what went wrong;
- a clear line of who decides.

symcc is built around those five parts. This post takes them one at a time.

## Why "swarm" is the wrong picture

A swarm is flat. Every agent is equal. None remembers what the others did yesterday. No one is answerable for the result.

That is fine for search: send many agents out and keep the best find. It is the wrong picture for changing your code. A change has to fit the code that is already there. It has to be checked. It has to land on your branch on purpose. Someone has to own that.

![A swarm and an organization side by side. The swarm is six equal agents scattered, with no memory and no one who owns the result. The organization has you at the top, the lead under you, and the workers, the checker and the scouts under the lead, with clear roles, a shared board, memory and someone who decides.](swarm-vs-organization.svg)

## The five parts

| Part | In a company | In symcc | What goes wrong without it |
|---|---|---|---|
| Autonomy | People notice problems without being asked | Scouts look for work on a timer | You are the bottleneck: nothing happens unless you think of it |
| Pipeline | A process: draft, review, QA, ship | Worker, checker, tests, merge, with retries | Work "finishes" but is never checked or landed |
| Organization | A shared tracker | The board | Agents step on each other's files and redo work |
| Memory | A company learns from what went wrong | Org-mem notes, reports passed from task to task, the lead choosing the lessons | Every new agent starts from zero and repeats old mistakes |
| Hierarchy | Owner, manager, staff | You, the lead, then workers, checker and scouts | Nobody is answerable, and agents approve their own work |

![The five parts in symcc. Hierarchy: you set the direction and the lead plans and makes tasks. Autonomy: scouts look for work on a timer and report to the lead. Organization: the lead puts tasks and their files on the board. Memory: org-mem keeps lessons that every worker reads. Pipeline: each task goes from worker to checker to tests to merge, and when a step fails a new worker gets the output.](five-parts.svg)

### Autonomy: scouts

A scout is a short file of instructions that runs on a timer. It reads the newest code and reports what it finds: bugs, things the docs promise but the code doesn't do, missing tests, files grown too large ([Scouts](../guide/scouts.md)). symcc's own project even has a scout that suggests blog topics.

Scouts only read. What they find goes to the lead as a note. It becomes a task only if the lead adds it ([Why it is built this way](../guide/how-it-works.md#why-it-is-built-this-way)). So a scout takes initiative, but it can't change your project by itself.

### Pipeline: the way to the merge

Each task goes the same way. A worker builds it in its own copy of the code, on its own branch. An optional checker, a fresh agent that did not write the change, tries to break it. Then your tests run. Only then does it merge.

When a step fails, the work goes back. If the tests fail, a new worker gets the task with the failing output, up to 2 times by default. If the checker finds problems, its report goes to a new worker the same way. After two checker send-backs, the task waits for you ([The checker](../guide/tasks.md#the-checker)).

### Organization: the board

The board is a plain file in your project, `.symcc/board.json`. It stays there between sessions. Each task on it has a priority, an `after` list (the tasks it waits for), a task type and a worker role ([Tasks](../guide/tasks.md)).

Each task also lists the files it may change. A worker's edit outside that list is refused. So two workers running side by side don't overwrite each other, and you always know which task changed what.

### Memory: learning from what went wrong

A company that forgets its mistakes makes them again. symcc keeps three kinds of memory.

- **Organizational memory** (org-mem, the file `.symcc/org-mem.md`). A short list of lessons, like "use the Edit tool, not sed, for edits with quotes". Every worker reads it in its prompt.
- **Reports passed from task to task.** When the lead adds a follow-up task with `from_task`, the earlier task's latest report is copied into the new worker's folder. And each new try of a task sees a table of what earlier tries did and why they failed.
- **The lead choosing the lessons.** Agents only suggest notes at the end of a report. The lead keeps only the ones that matter beyond one task, so the file stays short: 60 lines at most ([Why it is built this way](../guide/how-it-works.md#why-it-is-built-this-way)).

### Hierarchy: who decides, and who may do what

You are the owner. The lead is your manager: it plans, splits work into tasks, supervises the workers and reports to you ([How it works](../guide/how-it-works.md)). Workers build. The checker and scouts only read.

A hierarchy does two jobs, and both matter as much.

**Delegation.** You set the direction, and the organization runs. You don't start each worker, track each task or merge each change. The lead does that, and comes back to you with merged work and a few questions.

**Control.** Each level has its own rights, and symcc checks them:

- A worker may change only its task's files. An edit outside them is refused and becomes a question to you.
- Scouts and the checker may not edit files or change git.
- In approve merge mode, nothing merges until you approve it.
- When a worker asks something, the lead answers only if you already clearly said the answer. Otherwise it asks you ([When a worker needs you](../guide/tasks.md#when-a-worker-needs-you)).

Delegation without control means agents approve their own work. Control without delegation means you are back to doing every step. Together they make it safe to look away. One honest note: these checks stop honest mistakes. They are not a sandbox.

## The five parts at work

symcc's own history has a clear case. A new feature sent your answer back to the same worker that asked, so it could carry on.

The `gaps-bot` scout read the new code. It found that this path skipped the limit on parallel workers and sent the answer before saving the board. That is autonomy: no one asked it to look.

The lead added task T-1253, with the scout named as where it came from. That is the board. A worker fixed it, the checks and tests ran, and it merged. That is the pipeline.

But whether a resumed worker may go over the limit is a choice for the person in charge, not for a scout. Here the answer was yes, and T-1255 undid that one check. That is the hierarchy: you have the last word, even on a fix that passed every test.

The scout's next look found the next gap: a resumed worker lost the extra minutes you had given it. That became T-1257. Each of those tasks keeps who asked for it and why, so anyone can trace it back later. That is the memory.

## What an organization adds to a pipeline

A pipeline moves one piece of work from step to step. It has no judgment between steps.

The lead gives it that judgment. It decides what comes next. It splits a big job into smaller tasks. It chains tasks with `after` when they touch the same files. It asks you when a choice is really yours.

And memory carries over from one task to the next. A lesson learned once does not have to be learned again.

## When one agent is enough

An organization has a cost: tasks, tries, tests and merges. For a one-off question, or a quick look at one file, a single agent you talk to is enough. An organization pays off when work keeps coming, touches real code, and must be checked before it lands.

## The point

With one agent, you are the operator. You start every step and check every result.

With an agent organization, the scouts notice, the lead plans, the workers build, the checks guard your branch, the memory keeps the lessons, and you decide what matters.

You stay the owner, not the operator.
