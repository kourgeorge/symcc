# Steer, don't restart: talking to a worker without losing its work

*A small note or an answer no longer throws away a worker's run. It reaches the same worker, and the work goes on.*

## The old cost of a small note

You watch a task run. Halfway through, you remember something: "also update the README". You tell the lead, and the lead adds a note to the task.

Until recently, that note had a price. symcc stopped the running worker and started the try again with the new text. A try is one round of worker work plus what checks it ([What a try is](../guide/tasks.md#what-a-try-is)). So a one-line note could cost a whole round of work: the reading, the probing, the half-done edits.

Answers worked the same way. When a worker stopped to ask you something, your answer went into the task's details, and a new worker started from the top.

symcc 0.6.3 and 0.6.4 (both 2026-11-28, see the [CHANGELOG](../../CHANGELOG.md)) change that.

## A note now goes to the running worker

When the lead adds a note to a running task (the `change` tool with `add_details`), symcc sends the note to the running worker as a message. The message ends with "Take it into account and carry on; don't start over."

The worker reads it and goes on. The try number stays the same. The task's timeline gets a line like `lead steered the worker: "also update the README"`, and the note is also added at the end of the task's details, so a later try sees it too.

This works when the note comes alone, or together with an answer, a new priority, a new `after` list or `needs_review`.

![Two lanes compare a note on a running task. Before 0.6.3, the note stopped the worker, that round of work was lost, and try 2 started from the top. Now the note arrives as a message to the same worker, and try 1 goes on with no restart. Answers work the same way, and if the note can't reach the worker, the try restarts with it.](steer-vs-restart.svg)

## Your answer goes back to the same worker

When a worker asks you something, you answer in the pop-up or on the board. Your answer is now sent to that same worker as one message, if the worker can still be reached in this session and the host can message a finished worker. It carries on from where it stopped, in the same try. The timeline says "the owner's answer went to the same worker".

If it can't be reached, a new worker starts with your answer in the task's details, as before. Either way, what the worker already changed is kept ([When a worker needs you](../guide/tasks.md#when-a-worker-needs-you)).

## The details that keep it honest

A worker that carries on after your answer keeps what it had:

- **Its time.** Minutes you added with "more time?" stay added, and an open "more time?" question stays open.
- **Its scratch folder.** The `.scratch/` folder with its throwaway scripts and notes is not emptied when it stops to ask.
- **Its place.** It may go over `max_parallel`, the limit on how many workers run at once. That was a choice: keeping the worker's memory of the task is worth a short time over the limit. While the count is over, nothing new starts until it is back under.

## What steers and what restarts

The same table is in the docs, under [Steering a running worker](../guide/tasks.md#steering-a-running-worker).

| What you change on a running task | What happens |
|---|---|
| A note (`add_details`), alone or with an answer, priority, `after` or `needs_review` | Steers the worker: same try, no restart |
| Only priority, `after` or `needs_review` | Saved for its next try; the worker keeps running |
| Its files, its title, or a full rewrite of its details | Restarts the try |

So if you have a note and an answer for the same task, the lead sends them together in one change.

## When it falls back to a restart

Sometimes the note can't reach a worker. Then the task restarts with the note, as it did before, and the lead is told why. This happens when:

- the runner takes no messages (for example a worker started as a one-shot `-p` process);
- the message could not be sent;
- the worker has already handed back its work, but its check and merge are not running yet.

Nothing is lost in these cases. The note is in the details, and the new try starts with it.

## When the note is refused

While the task's work is being checked, tested or merged, the change is refused and nothing is saved. The lead is told "T-5 is being tested and merged; try again in a moment" (or "T-5 is being merged; wait a moment"). It then waits for that to end. If the task failed and went back to work, the lead sends the note again. If it merged, the task is done, so the lead adds a new task with the note instead.

## A fair comparison with agent teams

Claude Code's [agent teams](https://code.claude.com/docs/en/agent-teams) let teammates send each other messages by name, and you can open any teammate and type to it. That fits work where agents must work together: a debate about a bug, or research from several sides. We compared the two in more depth in [Agent teams vs an agent organization](2026-11-29-agent-teams-vs-agent-organization.md).

symcc does less on purpose. Only the lead and you talk to a worker. Workers don't message each other. And steering doesn't bend the rules: the worker still has its own folder and its file list, and its work still goes through the scope check, the checker (if on) and your tests before it merges.

What changed is small but real: a quick word no longer burns a try.
