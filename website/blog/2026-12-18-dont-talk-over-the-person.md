# Don't talk over the person: routine news waits for your turn

*When you talk to someone, good news can wait until they finish their sentence. symcc's lead works the same way now: news that needs nothing from you is held while you and the lead talk, then comes as one short summary. Here is how symcc sorts its news, when each kind is sent, and what that means for you.*

## Every finished task wants your attention

In symcc, an agent organization, the lead is the agent you chat with. Workers do the tasks, and the board tells the lead what happened through a "board update" (see [Who talks to whom](2026-12-02-who-talks-to-whom.md) for who sends what).

The catch: every board update is a new turn for the lead. A look at past board updates found that about 3 in 4 were routine: a task merged, an agent started, a note was suggested for org-mem (the project's shared notes). Each one still got its own lead turn. In OpenCode, which gives a message to the lead even in the middle of a turn, that was the worst. You asked a question, and the answer came between three "✓ merged" lines.

## Three kinds of news

symcc puts each line of news into one of three kinds:

| Kind | Examples | When it is sent |
|---|---|---|
| Urgent | A worker asks you a question; a worker is out of time | Alone, at once, even during your turn |
| Needs a decision | A task failed and waits for you; a test broke in several tasks | In a moment (about 1.5 s, so close lines go together) |
| Routine | A task is done, an agent started, org-mem suggestions | Held (see below), then one summary |

The kind is set by the code that makes the line, at the moment it is made. symcc never guesses it from the words. In the code, a line is routine only when it was made as "done" or "start" and is not urgent ([`isRoutine` in tell.ts](../../src/engine/app/tell.ts)).

One more rule: when you answer a question on the board, your answer goes to the lead at once. It is never held, because the lead has to act on it.

## Routine news waits while you talk

When you send the lead a message, your turn starts. While it is open, routine lines wait. When the lead's turn ends, they go out together as one summary. If the turn never seems to end, they wait at most 5 minutes (`OWNER_TURN_HOLD_MS`). Each new message from you starts those 5 minutes again.

Outside your turn, routine lines still wait about 30 seconds (`ROUTINE_LEAD_WINDOW_MS`). That short wait is so related news arrives together. A merge and the org-mem notes from the same task come in one update, not two.

Urgent lines don't wait for any of this. And if a send fails (the lead's session is gone, or the client is busy), the lines go back to the front of the queue. They go out with the next update, or after 2 minutes. The routine wait and your turn never delay a failed urgent update. When the session ends, everything still held is sent, so nothing is dropped.

## Each client must say "the turn is over"

Holding news only works if symcc knows when the lead's turn ends. symcc can't see that by itself. Each client has to tell it.

OpenCode, Claude Code and Cursor/VS Code each do (see the 0.7.13 entry in the [changelog](../../CHANGELOG.md)). Copilot did not at first, so held news only came out when the 5-minute limit ran out. T-1761 fixed that: Copilot now tells the engine when the lead's turn ends, and the summary comes right after the reply (0.7.14).

So the 5-minute limit is a safety net, not the plan: without the signal, routine news comes late, but it still comes.

## When "nothing to answer" was wrong

Some lines go to the lead as "Meanwhile (nothing to answer)": short notes at the top of the next update. That is right for an automatic retry. It is wrong when the note hides work.

One case: a test was broken for every task. The note suggested one fix task, but as a Meanwhile line, nobody acted on it. That cost 10 tries. Since T-1771, when a task's first failing test also failed in at least 2 other tasks, the lead gets a line it has to act on: "Add one fix task now; the other tasks can wait on it."

The lesson: holding back is only safe if anything that needs action is never marked routine. That is why the kind is set in code, line by line, and why we change it when a "quiet" line turns out to need you.

## What it gives you, and what it doesn't

What you get:

- A conversation. You ask, the lead answers, with no merges cut in between.
- Every merge still arrives, in one summary after the reply.
- Questions and time-outs still reach you at once.

What it costs:

- Good news comes a little later: up to 30 seconds, or until the lead's turn ends.
- The summary is short, one line per task. If you want each step, open the board.

Some tools stream every event to you as it happens. If you like to watch each step live, that suits you better. symcc is built for the other case: you give work to an organization and talk to its lead, and the lead shouldn't talk over you.
