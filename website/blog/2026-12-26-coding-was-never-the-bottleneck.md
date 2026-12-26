# Coding was never the bottleneck: where an agent task's time really goes

*On symcc's own board, the agent writing code is about 6% of a task's life. The rest is waiting: in the backlog, behind other tasks, for a free slot, for tests and for a turn to merge. So a faster model saves little. The time you can win back is in the waiting, and you can only find it if you measure it.*

## "So, where is all the improvement?"

On 21 December an Ask HN post asked a fair question. Coding agents have been good for about a year. One team uses them every day and has fixed bugs and built tools. So why do the products we all use look the same? The author's answer: "Coding was never the bottleneck. Aversion to change and lack of good ideas are." ([Ask HN: So, where is all the improvement?](https://news.ycombinator.com/item?id=50993690), over 300 points and 400 comments.)

That post is about whole companies. This one asks a smaller question you can check: inside one project, when an agent does a task, where does the time go?

## The numbers, from symcc building itself

symcc is built with symcc. Every task on its own board, from the moment it is made to the moment it merges, is cut into stages. `/symcc-stats` shows the average time per stage. The figures below come from `/symcc-stats 30d`, run on 26 December 2026, so they cover the last 30 days up to that day: 969 tasks, 827 of them done. They are one project's numbers, not a study.

| Stage | Average per done task | Share of its life |
|---|---|---|
| in the backlog | 2h 46m | 59% |
| waiting on tasks | 40m | 14% |
| waiting to start | 22m | 8% |
| **work** | **17m** | **6%** |
| tests | 14m | 5% |
| merge queue | 12m | 4% |
| waiting for you | 5m | 2% |
| check | 4m | 1% |
| prep | 12s | 0% |
| merge | 1s | 0% |

An average done task lives about 4 hours 40 minutes. The worker writes code for 17 of them (the median is only 6). All the active stages together (work, prep, check, tests, merge) take 35 minutes, about 13%. The other 87%, about 4 hours, is waiting.

"Work" also holds the rework. 61% of tasks merged on their first try, and a task took 1.8 tries on average. The checker (a second agent that tries to break each change) sent a try back 235 times, tests failed 177 times, 37 tries ran out of time and 35 clashed with the main branch.

## What the waiting is made of

Each waiting stage has its own cause:

- **In the backlog** (59%) is your choice. Scouts (agents that look for work on a schedule) file ideas there, and a task sits until you say "go". This is the biggest stage, and it is not slowness: it is deciding.
- **Waiting on tasks** (14%) is order. A task with an `after` list starts only when those tasks have merged. Plans with long chains wait here.
- **Waiting to start** (8%) is room. `max_parallel` (3 by default) caps how many agents run at once. A task that is ready but has no free slot waits here.
- **Tests and the merge queue** (9% together) are the safety net. Each repo merges one task at a time: catch up with the target branch, run the tests, merge.
- **Waiting for you** (2%) is a question or a review.

Even if you leave the backlog out, work is only about 15% of what is left.

## Why a faster model helps less than you think

This is Amdahl's law: speeding up one part of a job helps only as much as that part's share of the whole ([Amdahl's law, Wikipedia](https://en.wikipedia.org/wiki/Amdahl%27s_law)). If work is 6% of a task's life, a model twice as fast saves about 3% of it: some 8 minutes out of 4 hours 40. Making the waiting shorter saves far more.

So symcc spends its effort on the waiting:

- **Plan the files, then run in parallel.** Tasks that touch different files run side by side, and the plan says which ones must wait. See [Parallel agents don't clash if you plan the files](2026-12-02-parallel-agents-dont-clash.md).
- **Run only the tests a change needs.** Test sets match the files a task changed, so a docs change doesn't wait for the whole suite. See [Run only the tests a change needs](2026-12-01-test-sets-run-only-what-changed.md).
- **Catch problems before the queue.** When it is on, the checker runs before a task takes its turn to merge, so a bad change doesn't hold the queue.
- **Ask, don't stall.** A worker asks you a question with `ask_owner` and the task shows as "waiting for you", so it is visible, not lost. See [Can a subagent ask you a question?](2026-12-03-how-a-worker-asks-you-a-question.md).

To see your own numbers, run `/symcc-stats 30d` for the last 30 days. Add `full` for the explanations, or `html` for a page with charts. Each command is in [the reference](../guide/reference.md).

## What these numbers can't tell you

Be careful with them:

- **No lead tokens per task.** The lead (the agent you talk to) plans and answers for many tasks at once. Its time and tokens are not split per task, so the stage times above leave the lead out. Over these 30 days the lead used 2,012M tokens, next to 2,719M for workers and 1,016M for scouts: a big share that no single task carries.
- **No dollars.** The stats count tokens and give an estimate of billed tokens. They don't turn that into money.
- **No user value.** A stage time says how long a task took, not whether it was worth doing. That is the HN post's point, and no board can measure it for you.
- **One project.** These are symcc's own tasks: many small ones, with a busy backlog. Your mix will differ.

The board can show you where the time goes. Deciding what is worth building is still your job.
