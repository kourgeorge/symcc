# Can a subagent ask you a question?

*In Claude Code, a subagent can't stop and ask you something in its own words. symcc gives its workers one tool, `ask_owner`, that does exactly that: the task waits, you answer, and the same worker carries on.*

## The question owners ask

A worker is halfway through a task and hits a real choice: "keep the old API, or break it?" How does that question reach you?

The surprising answer: in plain Claude Code, it doesn't. A subagent has no way to ask you directly.

## What the Claude Code docs say

The [subagents page](https://code.claude.com/docs/en/sub-agents#available-tools) lists a few tools that are removed "from every subagent, even when listed in the `tools` field". `AskUserQuestion`, the question form the main chat uses, is on that list.

Other ways in and out exist, but none of them is "the agent asks, then waits for you":

| What the docs offer | What it really is |
|---|---|
| Permission prompts. A foreground subagent shows them as they come up; a background subagent's prompts show in your main session, with its name ([source](https://code.claude.com/docs/en/sub-agents#run-subagents-in-foreground-or-background)) | A yes or no on one tool call, not a question in the agent's own words |
| Typing into a subagent's transcript while its row is in the subagent panel, or the lead messaging it with `SendMessage` ([source](https://code.claude.com/docs/en/sub-agents#resume-subagents)) | You or the lead talking to it. It can't ask and wait |
| A background subagent keeps every MCP tool ([source](https://code.claude.com/docs/en/sub-agents#available-tools)) | A door. This is the one symcc uses |

**Agent teams** are an experimental feature ([docs](https://code.claude.com/docs/en/agent-teams.md)). Each teammate is a full session you can open and type to, and teammates' permission prompts show in the lead's session. The page does not say whether a teammate can use `AskUserQuestion`. Teammates mostly report by messaging the lead.

## What a subagent can do on its own

Without help, a subagent that needs you has two poor choices:

- **Write the question in its final answer.** But by then it has stopped. Answering costs a new run.
- **Message the lead.** Nothing pauses, nothing alerts you, and nothing records that a question is open.

## What symcc adds: `ask_owner`

symcc gives every worker one MCP tool: `ask_owner` (on OpenCode it is called `symcc_ask_owner`). Here is what happens when a worker calls it:

1. The worker writes its question, and if it likes, 2 to 6 short choices. Then it stops.
2. The task goes to `waiting`. It shows under **NEEDS YOU** on the board, with the choices as buttons.
3. With `notify` on, you hear "symcc: T-5 needs you".
4. The lead is told too. It asks you in the chat, short and plain, with the same choices. It answers by itself only if you already clearly said the answer, and then it tells you what it answered.
5. You answer on the board or in the chat, whichever comes first.
6. Your answer goes back to the **same worker** as one message, when that worker can still be reached. It carries on from where it stopped, in the same try. If it can't be reached, a new worker starts with your answer in the task's details.

Either way, the work already done is kept.

## The path, as a sketch

```
worker ──ask_owner──▶ board (NEEDS YOU)
                        │
          ┌─────────────┴─────────────┐
          ▼                           ▼
   you, on the board         lead ──▶ you, in the chat
          │                           │
          └─────────────┬─────────────┘
                        ▼
                 answer on the board
                        │
                        ▼
          same worker (or a new one with the answer)
```

![The worker calls ask_owner and stops, the task waits under NEEDS YOU with the choices as buttons, and the lead asks you in the chat; you answer on the board or in the chat, and the answer goes to the same worker, or to a new worker if the first can't be reached, with the work already done kept either way.](ask-owner-path.svg)

## Rules worth knowing

- **Workers only.** The lead never calls `ask_owner`. To make a task wait with its own question, the lead uses `symcc ask`.
- **Only the tool counts.** symcc never reads a question out of a worker's report text. If the worker wrote "Should I do A or B?" in its hand-back, that is just its report.
- **File requests are different.** If a worker tries to edit a file outside its task's list, the edit is refused, and symcc itself records that as a file request. The worker doesn't use `ask_owner` for that. You get **Allow**, **Don't allow** or **Answer…** on the board.

## Does the rest of the team stop while you think?

No. A question holds up only the task that asked it, and the tasks that wait on it.

| What | What happens |
|---|---|
| The task that asked | Goes to `waiting`. Its worker stops; its work so far is kept in its folder and branch |
| Other running tasks | Carry on: they run, get tested and merge |
| Tasks still to do | Start as usual when a slot is free |
| Tasks that list the asking task in `after` | Don't start until it is done, so they wait for your answer too |

A waiting task doesn't take up an agent slot. symcc counts only agents that are really running: workers, checkers and agents still starting (`agentsBusy` in `hooks/app/state.ts`). The asking worker has stopped, so another task can start in its place. With `max_parallel` at 3, one task waiting on you still leaves three agents working.

![With max_parallel at 3, tasks T-2, T-3 and T-5 run in the three agent slots, while T-4 waits on your answer outside the slots and T-6, which lists T-4 in after, waits for it too.](waiting-frees-a-slot.svg)

Only two things stop work: the board's `paused` mode, which stops every worker and scout ([board modes](../guide/tasks.md#approval-before-merge)), and pausing one task, which stops just that one. A question alone never does.

If you take a long time, the board's health check (`hooks/core/health.ts`) tells the lead when a task has waited on you for over an hour. The lead then reminds you, or answers itself if it can.

## Where it does not work

| Where | What happens |
|---|---|
| The Node host (`hosts/node`), which runs each worker as its own `claude -p` process | The worker has no `ask_owner` tool, and it can't be sent messages while it runs ([architecture](../../docs/architecture.md)) |
| OpenCode | Workers can't use OpenCode's own `question` tool, since nobody watches their sessions to answer it. They ask with `symcc_ask_owner` instead ([clients](../guide/clients.md)) |

## Without symcc, and with `ask_owner`

| | Plain Claude Code subagent | symcc worker with `ask_owner` |
|---|---|---|
| Can it ask in its own words? | No (`AskUserQuestion` is removed) | Yes |
| Does the work pause? | No | Yes, the task goes to `waiting` |
| Do other tasks stop? | No | No, only tasks that wait on it in `after` |
| Do you get told? | Only for permission prompts | NEEDS YOU on the board, a sound with `notify`, and the lead asks you in the chat |
| Choices as buttons? | No | Yes, 2 to 6 |
| Is the question kept? | Only in the agent's text | On the task, until you answer |
| What happens to the answer? | You or the lead pass it on yourselves | It goes to the same worker when it can, or a new worker starts with it; work done so far is kept |

All the details are in [When a worker needs you](../guide/tasks.md#when-a-worker-needs-you).
