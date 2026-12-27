# A lead that learns how you work, but keeps only what you say yes to

*An assistant that learns your habits saves you from saying the same thing twice. One that learns them on its own may also learn the wrong thing. symcc, an agent organization for coding, keeps a short profile of how you work. Only the lead reads it, and every line in it is one you said yes to.*

## You keep correcting the same habits

"Shorter answers." "One task, not three." "Ask before you add a scout." Each correction is small. Said for the tenth time, it is a cost: your time, and the lead's work done the wrong way first.

The fix is a memory of how you work. The hard part is what goes into it, and who reads it.

## Two memories, two readers

symcc already has a shared memory, org-mem: short notes about the project, like which test is slow ([A memory that stays small](2026-12-23-a-memory-that-stays-small.md)). Those notes go to the agents that do the work.

How you like to work is a different kind of fact. It is not about the code. A worker fixing a test doesn't need to know you like short replies. So symcc keeps it in its own file, `.symcc/owner.md`, and gives it only to the lead, the agent you talk to.

| | org-mem | owner.md |
|---|---|---|
| About | the project and its traps | how you like to work |
| Who reads it | workers, checkers and scouts, when a note fits their task | only the lead |
| Where it goes | in each agent's prompt | at the end of the lead's guide |
| Size | at most 60 notes of 100 characters | up to 4,000 characters are shown |
| Who adds lines | the lead, from agents' suggestions | you, through the lead |

The lead uses the profile when it plans, recommends, writes tasks and talks to you ([Your preferences](../guide/tasks.md#your-rules-for-the-lead-symccleadmd)). Workers, checkers and scouts never get it ([architecture](../../docs/architecture.md)).

## Evidence first, then your yes

Lines get into the file two ways.

When you state a preference in the chat, the lead adds a line for it. You said it, so that is your yes.

The other way is evidence. The [`org-reflection`](../../src/scouts/org-reflection.md) scout runs every 2 days, once the board has at least 20 finished tasks. Among other things, it reads your answers to questions, the tasks you dropped or sent back, and your own words in task requests. Then it may propose up to 3 lines for the file. Each line needs:

- a pattern seen at least 3 times,
- the counts and task ids behind it, and the counterexamples,
- no clash with a line already there.

The scout changes nothing. The lead shows you each line, one at a time, and asks **Apply** or **Skip**. Only applied lines are written.

A profile built this way is slow to grow. That is the point: a habit has to show up three times, and you still have the last word.

## One plain file, every client

`owner.md` is plain Markdown: short lines under headings, such as "Talking", "Designing and planning", "Running the board" or "Writing". You can open it and edit it by hand.

Every lead reads the same file: Claude Code, Copilot, OpenCode, VS Code or Cursor, and any MCP client through the `guide` tool. The file is read again each time the lead's guide is built, so an edit counts from your next message. Past 4,000 characters it is cut, and the lead is told the rest is in `.symcc/owner.md` ([owner-profile.ts](../../src/engine/core/lead-rules.ts)). The cap keeps the profile short enough to stay in every guide.

## How others do it

| | symcc owner.md | Claude Code auto memory | ChatGPT memory |
|---|---|---|---|
| Who writes it | the lead, after your yes | Claude, on its own | ChatGPT, on its own or when you ask |
| Evidence needed | 3 times, with task ids | none | none |
| Who reads it | the lead only | every session in that repo | your chats |
| What is loaded | up to 4,000 characters | first 200 lines or 25 KB of `MEMORY.md` | what ChatGPT finds relevant |
| Where it lives | one Markdown file on your machine | Markdown files in `~/.claude/projects/<project>/memory/` | OpenAI's systems |

Sources: [Claude Code memory](https://code.claude.com/docs/en/memory), [Memory in ChatGPT](https://help.openai.com/en/articles/8590148-memory-in-chatgpt).

Where the others are easier:

- **They learn from one mention.** Claude Code's auto memory is on by default in local sessions and takes notes "based on your corrections and preferences" with no step from you. ChatGPT can remember details from past chats. symcc waits for three cases and the scout's next run.
- **They start at once.** symcc's scout proposes nothing before 20 finished tasks.
- **ChatGPT's memory follows you across all your chats.** Your profile in symcc stays with one board on one machine.

Where symcc differs: nothing reaches the file without you, each proposed line comes with its evidence, and the profile stays out of the workers' prompts, where it would only cost tokens.

## What you get

A lead that stops needing the same correction, and a file you can read in a minute that says exactly what it knows about you. If a line is wrong, you skip it before it is written, or delete it after. For the details, see [Your preferences](../guide/tasks.md#your-rules-for-the-lead-symccleadmd) and [Scouts](../guide/scouts.md).
