# Stop by changing the board: one driver lines its workers up with what the board says

*In symcc, "stop" is not an order sent to some process. It is a change to the board, and the window that owns the work keeps checking the board. So you can pause, drop or mark a task merged from any window, and the worker really stops within about 2 seconds. No other window deletes the worker's folder, and a task marked merged never loses uncommitted work.*

## A stop that doesn't stop is worse than none

Say you run symcc in two windows on one project: your editor and a terminal. Only one of them, the **driver**, runs workers. The other one **follows**: it sees the board and can change it. ([Many windows, one driver](2026-12-23-many-windows-one-driver.md) explains how the driver is chosen.)

Now you press Pause in the follower. The board says "paused". But the worker lives in the other window, and it keeps editing for another 30 seconds. You think it stopped. It didn't.

Or worse: you drop the task in the follower, and your window removes the task's folder while a live worker is still writing in it.

A stop that only looks like a stop is worse than none, because you trust it. (["Stop" has to mean stop](2026-12-05-stop-has-to-mean-stop.md) covers the other half: making one agent really end.)

## Two kinds of action, two routes

symcc splits actions into two kinds.

Actions that **start** work go to the driver as a request. The follower writes the request on the board. The driver takes it off and runs it once. The "ask" side is in [the many-windows post](2026-12-23-many-windows-one-driver.md).

Actions that **stop** work send nothing. They just write a new board state. The driver notices that the board no longer matches what it runs, and stops its own agents.

| Action | Route | Who acts | How fast |
|---|---|---|---|
| Approve, merge, run now, scout run | a request on the board | the driver, once | within about 2 s |
| Pause or drop a task | the task's new status | the driver stops its worker | within about 2 s |
| Ask the owner, a change that restarts the task | the task's new status or worker | the driver stops its worker | within about 2 s |
| Mark "merged outside the board" | the task is done | the driver stops its worker and cleans up | within about 2 s |
| Pause the board, or turn symcc off | the board's mode | the driver stops all its work | within about 2 s |

## Say what you want, let the owner of the work make it true

The driver looks at `board.json` every 2 seconds. It reads the file only when its change time is new since the last look. This is `boardWatchTick` in `src/engine/app/session-start.ts` (T-1914).

It then asks: are requests waiting? Did a task it runs a worker for leave "doing", or name another worker (`workerGone`, T-1927)? Did the board turn paused, or symcc off (T-1938)? If so, `reconcileOwn` in `src/engine/app/driver-requests.ts` stops every worker whose task is no longer "doing" or belongs to another worker.

This is the control-loop idea from Kubernetes, made small. There, you write the state you want, and a controller keeps moving the current state toward it, like a thermostat ([Kubernetes: Controllers](https://kubernetes.io/docs/concepts/architecture/controller/)). In symcc, the board is the state you want. The driver makes its own agents match it.
## Only the owner cleans up

The window that runs the work is the only one that removes its folder.

- A follower never removes the folder of a running task when you drop it, or mark it merged (T-1925). Its answer says the driving window will do it.
- After a drop, the driver removes the folder once it has stopped the task's agents. A drop means you don't want the work, so this folder goes even with uncommitted changes in it.
- After "merged outside the board", the driver cleans up with `cleanMergedWork`, as for a normal merge. A folder with uncommitted changes is kept, and so is its branch (T-1926 tests this). A branch that isn't fully in its target branch is kept too. See `markMerged` in `src/engine/app/merged.ts`.
- A worker still waiting for a free slot is taken out of the start queue, so it never starts in a dropped task's folder (T-1943 tests this).

## Pause means everything, with one exception

A board pause, or symcc turned off, from any window, stops every worker, scout and check the driver runs. The stopped tasks go back to "todo", as when you pause in the driving window.

The exception: a merge you already approved still goes ahead.

Only the *switch* to paused stops work. If the board was already paused and you press Run now on a task, that task keeps running.

## What it gives you, and its limits

What you get: you can stop from any window and trust the answer. No folder is deleted under a live worker.

The limits:

- **It is not instant.** Up to about 2 seconds, plus the time to end the agent.
- **Somebody has to drive.** With no window driving, a window does the work itself. But the talk-only MCP server (for clients like Codex, see [Clients](../guide/clients.md)) never runs work: with no `symcc serve` running, it sends no requests, and a dropped task's folder stays until a driver runs.
- **It is a small loop.** A Kubernetes controller keeps correcting everything in its care. symcc's driver only lines up its *own* workers, scouts and checks with the board.

The rule is short: any window says what should be true; the one that owns the work makes it true.
