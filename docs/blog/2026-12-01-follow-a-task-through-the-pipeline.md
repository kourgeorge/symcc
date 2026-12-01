# Follow a task through the pipeline: every state, and how a task moves between them

*One task, from your wish to the merge, with a state diagram that shows where it can go on the way. Want to watch it move first? The [animated pipeline page](https://kourgeorge.github.io/symcc/pipeline.html) shows the flow. This post explains it in words.*

## One task, start to finish

You tell the lead, symcc's planning agent: "Add a dark mode switch to the settings page." The lead puts a task on the board. The ids below are made up, but the steps are real.

1. The lead adds `T-41`, "Dark mode switch". It starts in `todo`. A free worker picks it up, and the task is `doing`.
2. The worker edits files in its own folder and branch. Your branch is not touched.
3. The worker hands back. symcc commits the work, leaves out secret-looking files and checks that the worker stayed inside the task's file list. This is the prep step.
4. If the checker is on, a fresh agent tries to break the change. Here it finds a bug: the save button disappears in dark mode. The task goes back to `todo` with the checker's report. This is the first try failing.
5. A new worker fixes it. Prep and checker pass this time.
6. The task joins the merge queue. When it is first in line, symcc brings in what other tasks merged, then runs your tests.
7. The tests pass. In auto merge mode the branch moves forward and `T-41` is `done`. In approve merge mode it stops in `review` first, and you approve.

## The state diagram

![The states of a symcc task: backlog, todo, doing with its stages, review, waiting, failed, paused, done and dropped, and how a task moves between them. Below, the investigation and errand endings.](pipeline-states.svg)

Read it from the top. The blue box is `doing`, and the boxes inside it are stages, not states. A task has one state at a time. While it is `doing`, it also has a stage.

## The main states

| State | What happens there | Who acts | How it leaves |
|---|---|---|---|
| `backlog` | A parked idea. It never starts by itself. | You, or the lead on your word | Moved to `todo` |
| `todo` | Ready. It waits for a free slot, for the tasks in its `after` list, and for the board to run. | symcc starts a worker | `doing` |
| `doing` | The stages: worker, prep, optional checker, queue, tests, merge. | Workers, the checker, symcc | `done`; back to `todo` on a failed try; `review`, `waiting` or `failed` |
| `review` | The tests passed. Nothing is merged yet. | You | Approve: back into the queue, then the merge. Reject: `todo`, with your reason |
| `waiting` | The task needs an answer or an OK. | You | Your answer sends it back to work |
| `failed` | The retries are used up, or the worker's run broke. | You | Retry or change it, or drop it |
| `paused` | Stopped on purpose. | You | Resume |
| `done` | Merged. This is final. | Nobody | None |
| `dropped` | Cancelled. It never runs by itself. | You | Retry brings it back to `todo` |

## What can go wrong, and where the task goes

Most trouble is one failed try, and a failed try is not the end.

- **Failing tests, a clash with your branch, checker problems, or a turn that ran over its limit.** The task goes back to `todo`, and the next worker is told what went wrong: the end of the test output, a note to merge your branch in first, or the checker's report. This uses one of the `auto_retries` (2 by default).
- **The retries run out.** The task is `failed`, and the lead is told. Its page says why.
- **The checker sent it back twice.** There is no third automatic try. The task waits for you with three choices: Merge as is (straight to the tests, no checker), Keep fixing (one more try with the checker's report) or Drop.
- **The worker asks a question.** The task does not fail. It goes to `waiting` with the question. Your answer goes to the same worker if it can still be reached, so it is not a new try.
- **The worker edits a file outside its list.** The edit is refused, and the task waits for you: Allow, Don't allow, or Answer.
- **The worker runs past `max_minutes`.** symcc asks "Give it more time?" while the worker keeps going. If you say stop, the task fails with its work kept, so a retry continues from there.
- **Your own uncommitted files are in the way of the merge.** The task waits. Once you commit or stash them, it merges by itself.
- **The worker's run ends on an API error, or it is stopped.** The task is `failed` with that reason.

## Two other endings

Not every task merges. An **investigation** finds an answer. Nothing is committed, tested or merged. The task goes to `review` with the answer, even in auto mode, and waits for you to read it. You pick Done, Keep as a note (done, plus a small docs task that writes the answer into the project), or Ask more (back to `todo` with your question).

An **errand** is work outside the project, such as tidying a folder. When the worker hands back, the task ends `done` on its own. Nothing is merged. Read the report, because "done" means the worker finished, not that the job went well. For all three endings, see [Three ways a task can end](2026-11-30-three-ways-a-task-can-end.md).

## What you can steer

You are not only watching. These are your controls.

- **Pause.** Pause one task, or set the board mode to `paused` so nothing new starts and running workers stop.
- **Priority.** A whole number from -20 to 19. The lowest number goes first.
- **`after`.** A task starts only when every task in its `after` list is `done`.- **Review mode.** In approve merge mode every task that passes waits for you. In auto mode you can still mark one task "needs review".
- **Notes to a running worker.** Tell the lead "T-41: also update the README". The note goes to the running worker as a message, in the same try, with no restart. Changing the task's files, its title or a full rewrite of its details does restart the try.

The full rules are in [Tasks](../tasks.md) (states, stages, the queue and the way to the merge) and [How it works](../how-it-works.md#a-tasks-life).
