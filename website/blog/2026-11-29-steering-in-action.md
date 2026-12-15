# Steering in action: a note reaches a running worker

*A real recording. You add a note while a worker runs, the note goes to that same worker, and the task merges in one try with both changes.*

In [Steer, don't restart](2026-11-29-steer-dont-restart.md) we explained why a note no longer restarts a worker, and listed what steers and what restarts. This post shows it happening. Nothing here is drawn or staged: it is real Claude Code with symcc 0.6.4, filmed in a terminal. Long waits are sped up, and the orange captions are added on top. The terminal text is not changed ([how the video was made](../media/docs-video/README.md#steering-recording-real-not-drawn)).

## The demo project

A throwaway repo with a tiny Python to-do list, `todo.py`, and a pytest test. One test sleeps 12 seconds on purpose, so the worker runs long enough for us to step in.

We asked for one thing: a `done <n>` command that marks item n as done, with a test.

![The demo in four steps, all inside one try: you ask and the lead adds T-1 on try 1 of 3; you add a note to also show a check mark, with no restart; the same worker gets the note and adds the check mark and a test; and the task merges with both changes in one try of 47 seconds.](steering-timeline.svg)

## 1. You ask the lead, and a worker starts

First we set the test command to `pytest -q`. Then we asked the lead, in the lead's own words when it filed the task: "Add a `done <n>` command to todo.py, with a test. One task, and the worker must run the whole suite (pytest -q) before it finishes."

The lead added task T-1 and said: "It has no dependencies, so a worker starts on it now." The board shows T-1 running, try 1 of 3. There is no still for this step; it is the first few seconds of the [full video](../media/docs-video/steering/steering.mp4).

## 2. While it runs, you add a note

While the worker was still busy, we typed: "For T-1, also show done items with a ✓ in list".

![Steps 2 and 3 as a short loop](../media/docs-video/steering/steering.gif)

![The lead's reply: note added, sent to the running worker](../media/docs-video/steering/still-1-reply-shown.png)

The lead called symcc's `change` tool with the note. The tool answered:

> T-1 note added; sent to its running worker (no restart)

And the lead told us:

> I added the ✓ requirement to T-1 and sent it to the running worker as a note, so the worker carries on without a restart.

The board still says "try 1/3". No new worker, no lost work.

## 3. The note reaches the same worker

Next we opened the worker's own view, `@symcc-T-1`, the same session that was already running. The worker had just run `pytest -q` (3 passed in 12.14s). Then a message arrived, marked "From the symcc plugin":

![In the worker's view, the note arrives](../media/docs-video/steering/still-2-note-in-worker.png)

> A note was added to your task (from the lead): Also change the `list` command so done items are shown with a ✓ marker. Cover this in a test too. `pytest -q` must still pass in full before finishing.. Take it into account and carry on; don't start over.

(The double full stop is in the real message.) The worker kept going from where it was. It did not start over. A few seconds later (the end of the GIF), its status line reads "Adding checkmark to lines() in todo.py", and it is writing a new test, `test_list_marks_done`, that expects `"2. ✓ eggs"`.

## 4. Same try, merged with both changes

Then T-1 merged. The task page shows one try, 47 seconds, "finished: merged". The worker's report says:

> Done: todo.py now has a done <n> command that marks item n as done. list shows done items with a ✓ marker, as in 2. ✓ eggs.

It also says it added two tests: `test_done` for the command and `test_list_marks_done` for the ✓ marker, and the full `pytest -q` passed (4 passed).

![The timeline: one try, with the lead's steer in the middle](../media/docs-video/steering/still-3-timeline.png)

Read the timeline from the bottom up. The worker started on try 1. Then comes the steer line:

> lead: lead steered the worker: "Also change the `list` command so done items are shown with a ✓ marker. Cover this in a test too. `pytest -q` must still pass in full before finishing."

Then the same worker handed back, the tests ran, and the work merged into master. Every line says "try 1".

## Watch the whole thing

The full recording is 74 seconds: [steering.mp4](../media/docs-video/steering/steering.mp4). The GIF above is a 22-second preview of steps 2 and 3.

## When it falls back to a restart

Steering needs a worker that can still take a message. If the runner takes no messages, or the worker has already handed back but its check and merge haven't started, symcc restarts the try with the note instead. The note is in the task's details, so the new try starts with it.

While the checker, the tests or the merge are running, it's different: the change is refused and nothing is saved. The lead is told the task "is being tested and merged; try again in a moment". It sends the note again when that ends, or, if the task merged, adds a new task with the note. The full list and the "what steers / what restarts" table are in [Steer, don't restart](2026-11-29-steer-dont-restart.md#when-it-falls-back-to-a-restart).
