# Parallel agents don't clash if you plan the files: how symcc avoids merge conflicts

*Running several coding agents at once is easy. Keeping their work from colliding is the hard part. Here is how symcc, an agent organization for coding, plans around it, and where it does not help.*

## The short version

- Each task gets its own folder and branch, so agents never overwrite each other while they work.
- Each task lists the files it may change. An edit outside the list is refused.
- The lead makes a task wait for an earlier one when they touch the same files.
- Merges go one at a time, and each task catches up with the latest branch first.
- symcc does not fix clashes in meaning by itself. Tests and the optional checker are the net.

## 1. Why parallel agents collide

There are two ways.

**Same file.** Two agents edit the same lines. Git cannot join the two edits, so the merge stops.

**Quiet clashes.** The agents touch different places, but each made a choice the other did not know about. Git merges it with no complaint. The code may still not work.

Researchers see both. In Stanford HAI's piece "AI Coding Agents Fail at Teamwork" (June 2026), a study called CooperBench gave pairs of agents more than 650 real tasks, picked because the two agents' work could clash. Letting the agents message each other "had almost no impact". In one exchange, an agent was warned that its plan would cause a merge conflict. It went ahead and overwrote the other agent's code anyway. The article says the best agents lose "nearly half their capability" when paired up to share work. These are the authors' words, and the test was two agents on one shared task, not many separate tasks.

A paper on agent pull requests (arXiv 2607.04697) cites the AgenticFlict dataset (arXiv 2604.03551), which reports that 27.67% of agentic pull requests conflicted with their base branch. That figure counts pull requests on GitHub in general. It does not say how often it happens with symcc.

The lesson: talking is not enough. It is better to arrange the work so the agents have little reason to clash.

## 2. Isolate first

symcc gives every task its own git folder and its own branch. A worker edits only there. Your own branch stays untouched until the merge.

| What it gives you | What it does not give you |
|---|---|
| Agents cannot overwrite each other's files while they work | A way to join two edits to the same lines |
| Your branch never holds half-done work | Any warning that two tasks overlap |

Isolation does not remove the clash. It moves it to merge time. So the next steps try to stop the overlap before it starts.

## 3. Say the files up front

Every task lists the files it may change. This list is called its scope.

- If a worker tries to edit a file outside the list, symcc refuses the edit and tells the worker to stop and hand back.
- The refused path becomes a file request to you. You can allow those files (or tell the lead to), or drop the task.
- Files written another way, for example by a shell command, are not refused on the spot. The scope check at merge time catches them. If anything outside the list changed, nothing is merged.

So a surprise edit shows up as a question, not as a mess in the diff.

## 4. Order the work

The file lists let the lead see which tasks overlap.

- **`after`.** When two tasks may change the same files, the lead makes the later one wait for the earlier one. It starts only when the earlier task is `done` (merged). Tasks with different files run in parallel.
- **One merge at a time.** Merges go one at a time per repo. The task at the front catches up with the latest branch, runs the tests, and then merges. Your branch cannot move in between.
- **Catch up.** If another task merged first, symcc brings those changes into the task's folder. If they clash, that counts as a failed try. The next worker is told to merge your branch in first and sort out the clash. The number of automatic retries is the `auto_retries` setting (2 by default).
- **Old tasks.** When a worker starts on a task from the backlog, or one written more than a day ago, its prompt lists the commits that changed the task's files since then (up to 15, newest first). The worker first checks that the task still fits.

![Tasks A and B both list api.ts, so B waits for A with after, while task C, which lists only docs.md, runs at the same time; every task then goes through the merge queue one at a time, where it catches up with the latest branch, runs the tests and the checker if it is on, and is merged, and an edit outside a task's file list is refused and becomes a question for you.](parallel-plan.svg)

## 5. What symcc does not solve

Be honest about the limits.

- **`after` is only as good as the file lists.** If the lead names the wrong files, two tasks that overlap will run side by side. The clash then shows up at the catch-up step.
- **Clashes in meaning can slip through.** Two tasks can change different files and still disagree about a design. If the tests pass, nothing stops the merge.
- **The net is tests and the checker.** The tests run on the combined code before each merge. The checker is a fresh agent that tries to break the change. It is off by default.
- **Several tasks are not tested together.** Each task is tested alone against the latest branch. Testing several tasks together is not built.

Other approaches do better in some places. If you settle one shared design before anyone starts, agents agree on the quiet choices. Merge queues that test the combined result of several waiting changes at once can be faster than one at a time. symcc picks one queue per repo for simplicity: it is easy to follow, and the code that was tested is exactly the code that merges. The cost is waiting.

## 6. A short checklist

- Keep tasks small. A small task touches few files.
- Name the files. A task with a clear list can be checked and ordered.
- Chain tasks with `after` only when they really overlap. Chaining everything throws away the parallel speed.
- Keep the checker on for risky changes.

## Read more

- [Tasks](../guide/tasks.md): scope check, task dependencies and the merge queue in full.
- [How it works](../guide/how-it-works.md): why symcc is built this way.
