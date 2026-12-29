# A memory that stays small: how an agent organization remembers what it learned

*Agents forget everything between runs. An organization of agents still needs to remember: which test is quick, which command the guard refuses, where a rule lives. Here is how symcc, an agent organization for coding, keeps a shared memory that fits in every prompt and doesn't rot, and what you get from it.*

## The problem: every agent starts blank

Each worker, checker and scout in symcc is a fresh agent. It doesn't know that the last worker lost an hour on a slow test. Without help, every agent finds the same traps again.

The easy answer is "keep a notes file". But a file that only grows gets too long to read, and fills with things that were true once. symcc's answer is organizational memory (org-mem): a short list of notes that stays short on purpose. The full rules are in the guide page [Organizational memory](../guide/org-mem.md). This post is about the ideas behind it.

## 1. Short on purpose

Each note is one headline of at most 100 characters, and there are at most 60 notes. Every new worker, checker and scout gets all the notes that fit its task in its prompt.

Why so small? Because every note costs tokens (the units a model reads and bills by) on every run. A small cap makes each note earn its place.

## 2. Depth on demand

Some lessons don't fit in 100 characters. So a note may also have details of any length. They live in their own file, `.symcc/org-mem/<id>.md`. The prompt shows only the headline and the path:

```
- 2026-12-23 [writing] New guide page: add it to website/build.ts DOC_GROUPS and build-site-check.mjs; run build-site.sh → details: .symcc/org-mem/3225f3.md
```

symcc copies the details files into each worker's own folder, and the prompt says to open one when its headline matters. The agent pays for the details only when it needs them.

## 3. Only where it fits

Not every note goes to every agent. Each note has one topic, like `tests` or `ui · surfaces`.

- A topic that starts with a project's name reaches only agents on that project.
- A topic can have file patterns, like `src/hosts/vscode/`. Then its notes reach only tasks whose files match.

So a note about the editor's widgets doesn't cost a docs writer anything. See [who gets which notes](../guide/org-mem.md#who-gets-which-notes).

## 4. Curated, not collected

Nothing goes into memory on its own. After a task, the worker or checker is asked one short question: did you learn a fact that would help agents on other tasks? Most answer "none".

The lead reads the suggestions and keeps only the surprising ones that help across tasks. It prefers to replace an old note with a better one over adding a new one. A note that says the same as one already there, even in other words, is refused.

Then two more checks keep the list honest:

- The `org-mem-review` scout reads every note against the code once a day. It removes or replaces notes that are out of date, repeated or too long itself, and the lead can undo each change ([Scouts](../guide/scouts.md); see [Act, then let it be undone](2026-12-30-act-then-let-it-be-undone.md)).
- You can delete any note from the board's memory page, or edit `.symcc/org-mem.md` by hand.

How org-mem differs from role checklists is in [Checklists that get better](2026-12-07-checklists-that-get-better.md). Notes rewritten from evidence are in [An organization that rewrites its own rules](2026-12-15-an-organization-that-rewrites-its-own-rules.md). Why a cap matters, so rules don't pile up, is in [Good agents, bad team](2026-12-19-good-agents-bad-team.md).

## 5. A lesson from symcc's own history: never shorten silently

The 100-character limit used to work differently. A longer note was saved cut to 100 characters, with "…" at the end. Nothing failed, so nobody noticed. By the count made when it was fixed, 27 of the 60 notes had been cut. Agents read half-rules: the start of an instruction, without the part that said how.

Two tasks fixed it. T-1849 made the limit a refusal: a note over 100 characters is not saved, and the lead is told to shorten it. T-1850 added details, so the rest of a long lesson has a place to go ([CHANGELOG](../../CHANGELOG.md)).

The lesson is about memory in general. A memory that drops part of what it was given, without saying so, is worse than one that says no. A refusal makes someone decide what matters; a silent cut decides for you.

## 6. What it doesn't do

Org-mem is useful, but it has limits you should know:

- **Notes are conclusions, not evidence.** A note says what to do. It doesn't keep the logs or test output that showed it. Those belong in its details or in a task's report.
- **A wrong note reaches every agent.** Until the review scout spots it or you fix it, a wrong note misleads every agent that gets it. The prompt warns that notes "may be out of date", but an agent may still follow one without checking.
- **It lives on one machine.** Org-mem is in the board's `.symcc/` folder, which is not in git. Your notes don't travel with the repo, and a teammate's board starts with its own.

## What you get

Agents that start with the lessons of the agents before them, at a cost you can see: at most 60 short lines per prompt. For the formats, tools and commands, read [Organizational memory](../guide/org-mem.md).
