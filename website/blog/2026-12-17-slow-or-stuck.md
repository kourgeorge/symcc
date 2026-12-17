# Slow or stuck? How to tell a busy agent from a hung one

*You leave coding agents running while you're away. When one goes quiet, it may be working hard, or it may be waiting on a question nobody can see. Here is how to tell the two apart, which of symcc's time limits catches which kind of quiet, and when symcc asks you versus tries again on its own.*

## A quiet agent looks just like a working one

An agent that waits on a permission prompt shows no error. It just stops. From the outside, that looks the same as an agent busy with a long build.

This happens in other tools too. In Qwen Code, a background agent asked for approval, but the approval dialog was never drawn. The run stayed "running" for 24 minutes and more in one case, and a related bug left runs parked for up to 3 h 18 m ([Qwen Code issue #16425](https://github.com/QwenLM/qwen-code/issues/16425), fixed in PR #16432 for v0.27.0). In OpenClaw, Claude Code ran in a terminal and stopped on a y/n prompt the user never saw. The agent looked busy but sent nothing ([OpenClaw issue #28261](https://github.com/openclaw/openclaw/issues/28261), fixed by PR #34020).

So the first thing to know: quiet does not mean busy.

## Four kinds of quiet, four clocks

symcc, an agent organization of a lead, workers and checkers, has a different clock for each kind of quiet:

| What is quiet | The limit | What happens then |
|---|---|---|
| One test command | `test_minutes` (10 by default) | The try fails, and the next try gets the output so far |
| The merge turn (catch up, tests, merge) | `test_minutes` for each test command, plus 5 | A fresh try on the kept folder |
| The whole worker | `max_minutes` (45 by default) | You are asked "Give it more time?" |
| One tool call | 20 minutes | A new try starts, with no question |

The first three are in the [settings reference](../guide/reference.md) and the "Time limits" and "When something goes wrong" parts of the [task guide](../guide/tasks.md#time-limits). The guide has no row for the stuck call yet. That rule lives in the code: `STUCK_CALL_MS` and `stuckCallOf` in [src/engine/app/state.ts](../../src/engine/app/state.ts). The [CHANGELOG](../../CHANGELOG.md) lists it under 0.7.12, "Fixed".

## When asking you is right, and when it isn't

A long task may really need more time. Only you know if it is worth it. So when a worker runs past `max_minutes`, symcc asks you. The worker keeps working while you decide: +30 min, +60 min, or stop it. If you don't answer by twice the limit, the worker writes down what it has and stops.

A single call open for 20 minutes is different. It is almost always a prompt nobody sees, and more time can't fix that. Before this rule, symcc asked anyway. Four tries sat on calls that never answered, some for about 95 minutes: about 5.8 hours in all, plus four "more time?" questions that couldn't help. The earlier post [An organization that rewrites its own rules](2026-12-15-an-organization-that-rewrites-its-own-rules.md) tells how a scout spotted this and how the rule came in.

## What symcc does with a stuck call

1. When a worker starts a Bash command, symcc notes the time. When the command comes back, the note is cleared. Commands sent to the background are not counted. Today only the Claude Code hook takes these notes ([hooks/register.tsx](../../hooks/register.tsx)).
2. Every two minutes, symcc's regular check looks for a call that has been open 20 minutes or more (`check` in [src/engine/app/watch.ts](../../src/engine/app/watch.ts)).
3. If it finds one, it stops that worker and ends the try (`stuckTry` in [src/engine/app/cleanup.ts](../../src/engine/app/cleanup.ts)). This uses one of your `auto_retries`, like a failed test. The lead is told the command, with "Nothing to do".
4. With no retries left, the task fails. Its folder and branch are kept, so a retry can pick up from there.

## Where other tools do better, and what symcc doesn't do

The other tools fixed the hang at its source. Qwen Code now refuses an approval that no screen can answer, instead of parking it. It also added a bell and a "needs approval" row for the waiting call (all in [issue #16425](https://github.com/QwenLM/qwen-code/issues/16425)). OpenClaw now runs Claude Code in a non-interactive permission mode, and shows a notice when a session stalls ([issue #28261](https://github.com/openclaw/openclaw/issues/28261)).

symcc only guesses. Its message says "likely an approval prompt", because it can't see the prompt. It waits a fixed 20 minutes. And it watches only Bash calls. So a command that is really just long, like a slow build or a slow test run, is restarted too.

The real fix is to set up permissions so the prompt never appears. The 20-minute rule is a safety net, not a cure.

## What it means for you

- **Three limits you can change.** `test_minutes`, `max_minutes` and `auto_retries`. Set them in the Settings view or with `/symcc-settings`, or just tell the lead ("set test_minutes to 20").
- **Only one kind of quiet asks you.** A worker past `max_minutes` asks "Give it more time?". Slow tests, a slow merge turn and a stuck call all retry on their own, until the retries run out.
- **Find the command that hung.** Look at the task's timeline and the lead's message. Both name the command, so you can see which prompt to allow ahead of time.
