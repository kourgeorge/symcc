# Many windows, one driver: every window can ask, one window does the work

*You can open symcc in more than one window on the same project. Only one of them runs the work. Until now, the others could change the board but not merge, run or stop anything. Now every window can ask, and the one driving window does the work. Here is how, and what it gives you.*

## The problem: two windows, one merge

Say you have two chat windows open on the same project: one in your editor, one in a terminal. Both see the same board. Both have a lead (the agent you talk to).

If both windows started workers and merged, they would get in each other's way. Two merges into the same branch at once, two workers on the same task. And a merge that runs in a window you then close dies with it.

So symcc lets only one window run the work. The hard part was the other windows. They could add and change tasks, but an action like "approve T-41" or "run T-41 now" had nowhere to go.

## One driver, many followers

The window that runs the work is the **driver**. It is named in `.symcc/lead.json`, a small file in the project's `.symcc/` folder. The driver writes a heartbeat (a fresh time stamp) in it every 30 seconds. Every other window is a **follower**: it reads `lead.json` and knows who drives.

Only the driver starts workers, merges and runs scouts. If its heartbeat is more than 3 minutes old, the driver is taken to be gone, and another window can take over. You can also move the driving yourself: type `/symcc-drive` in the window you want. The old driver hands over within 30 seconds, and its running workers restart in the new one without using up a try ([Reference](../guide/reference.md)).

![Two follower windows write requests on the board. The driving window, named in lead.json, takes them off, runs them, and writes each answer back for the window that asked.](one-driver.svg)

## Ask, don't do

Now a follower doesn't do driver work itself. It asks. It does its normal checks first (is the task there, is it in the right state?). Then it writes a **driver request** on the board and answers you at once, with a line like:

> T-41: run now sent to the driving window "editor" (session 3f2a9c1b); see news

The request is written under the board's lock, the same lock every board change uses, so two windows can't write over each other. There is one request per action and task: asking twice replaces the first. Notes are the exception: each note is sent.

These are the actions a follower now hands to the driver:

| You do this in a follower | The driver does |
|---|---|
| Approve a task in review | The checked merge |
| Merge a task that waits only for your files | The merge |
| Move a task to tests or to check | That step |
| Add a note for a running worker | Sends the note to its worker |
| Answer "Stop it" when a worker runs over time | Tells the worker to wrap up |
| Run now | Starts the task |
| Run a scout now | Runs the scout |

The driver takes every request off the board, again under the lock, so none runs twice. It runs each one as if you had asked in its own window. A driving window looks at the board every 2 seconds and acts as soon as it sees a request, so a "Run now" from another window starts within seconds, not at the next 30-second heartbeat.

What if nothing drives? For approve, merge, move, a note and "Stop it", a window then does the work itself, as before. Run now and a scout run are not sent: the answer says nothing drives the board, and tells you to run `/symcc-drive` and ask again.

## Old requests are dropped, and the answer comes back

Each request says who asked (which window and session) and when. Two rules follow from that.

**A stale request is dropped.** If a request is more than 10 minutes old when the driver takes it, the driver doesn't run it. It answers "dropped: asked 12 min ago" (with the real age) instead. A request should be taken within seconds. One that waited 10 minutes was left by a driver that may have died long ago, and a merge you asked for back then should not happen by surprise.

**The answer goes back to the window that asked.** The driver tells its own lead the outcome. It also writes the answer on the board for the asking window. That window shows it once, as a pop-up note and a line in its lead's news, and takes it off the board. An answer no window picks up within an hour is cleared.

You can find all of this in [driver-requests.ts](https://github.com/kourgeorge/symcc/blob/main/src/engine/app/driver-requests.ts).

## What it gives you, and its limits

What you get:

- **Act from any window.** Approve, merge, run and stop from the window you're in. You don't have to find the driving one.
- **No double work.** One window merges and runs workers, so two windows never merge the same task.
- **Work that outlives the window.** A merge runs in the driver, so closing a follower doesn't kill it.
- **You know what happened.** The answer comes back to the window you asked in.

The limits:

- **Something has to drive.** With no driver, run now and a scout run do nothing, and the answer says so.
- **Your follower doesn't wait for the result.** It answers "sent" at once; the outcome comes later, as news.
- **The driver may say no.** It runs its own checks too, so a request can still be refused there, for example if the task changed in between. You see that refusal in the answer.

For the commands, read [Reference](../guide/reference.md). For how the owner, the lead and the workers talk, read [Who talks to whom](2026-12-02-who-talks-to-whom.md).
