# Act, then let it be undone: when an agent can change shared memory without asking

*A shared memory that nobody prunes fills up with stale notes. Pruning it by hand is a chore you will skip. Here is how symcc, an agent organization for coding, lets one scout clean the memory on its own, and still leaves you a one-line way back from every change.*

## The problem: shared memory fills up

In symcc every worker, checker and scout gets the same short list of notes in its prompt. It is called organizational memory (org-mem), and it lives in `.symcc/org-mem.md`. It holds at most 60 notes of at most 100 characters each ([Organizational memory](../guide/org-mem.md); the earlier post [A memory that stays small](2026-12-23-a-memory-that-stays-small.md) explains why).

A cap keeps the list short, but it doesn't keep it true. Code changes; a note that names a function that is gone still reaches every agent. And once the list has 60 notes, a new lesson can't get in until an old one goes. So someone has to prune: remove what is stale, merge what repeats, shorten what is unclear.

## Three ways to handle memory edits

There are three common ways to let an agent help with this.

1. **The agent proposes, you approve.** Nothing changes until you say yes. Claude Code's `/doctor prompt-audit` works this way: "You get a report of findings with proposed edits, and nothing in your files changes until you ask Claude to apply them" ([Claude Code memory](https://code.claude.com/docs/en/memory)). It is safe, but each fix waits for you. If you are busy, the stale notes stay.
2. **The agent edits, you audit later.** Claude Code's auto memory writes notes itself, and the files are "plain markdown you can edit or delete at any time" ([Claude Code memory](https://code.claude.com/docs/en/memory)). This is a fair choice. Nothing waits, and you keep full control of the files. The cost is that you have to look. A change you never notice is a change you never check, and putting an old note back means finding its old text yourself.
3. **The agent acts, and every change can be undone in one step.** The agent edits at once, says exactly what it changed, and keeps the old text so you can put it back by name. This is what symcc does for org-mem.

The third way keeps the speed of the second. What it adds is a short list of changes you can read in one line, and a way back that doesn't depend on you having saved the old text.

## The org-mem-review scout: small, checked changes

A scout in symcc is an agent that runs on a timer and reports to the lead (the agent you talk to). The built-in scout [`org-mem-review`](../../src/scouts/org-mem-review.md) runs once a day. It checks every note against the code, and its file has one extra line in its front matter: `orgmem: edit`. Only a scout with that line may change org-mem; any other scout changes nothing there, whatever its report says ([Organizational memory](../guide/org-mem.md#scouts-that-edit-org-mem)).

What it may do is narrow on purpose:

- **Only remove or replace.** It can take a note out, or put new text in its place. Adding notes and changing topics stay with the lead; the scout only suggests them.
- **A few changes a run.** The scout's instructions ask for at most 8 changes, most useful first. symcc itself applies at most 10 from one report and tells the lead about the rest ([`org-mem-changes.ts`](../../src/engine/core/org-mem-changes.ts), `SCOUT_ORG_MEM_CHANGES_MAX`).
- **The same checks as the lead.** A replace goes through the same code as the lead's own `orgmem` tool: at most 100 characters, no repeat of another note, the topic is kept.
- **Numbers from its start.** The scout writes `remove #12`, and `#12` means the note that was number 12 when it started. If you or the lead changed that note in the meantime, the change is skipped and the lead is told. The scout can't overwrite an edit it never saw.

The scout writes its changes as a short block at the end of its report:

```
org-mem changes:
- remove #12
- replace #45 with "the new note text"
```

symcc reads that block after the run and applies it. The scout never writes the file itself.

## Every change is told, and can be undone

After the run, the lead's board update starts with one line that lists each change with an undo id:

```
Org-mem: org-mem-review removed #12 "…" [undo u1], replaced #45 "…" → "…" [undo u2]
```

Each change is kept, with the old line and its details, in `.symcc/org-mem-undo.json` (the last 100 changes). To put one back, you just ask the lead: "undo the scout's org-mem change u2". The lead's `orgmem` tool, with action `undo`, puts the old line back in its place with its details ([Organizational memory](../guide/org-mem.md#scouts-that-edit-org-mem)).

You can undo in any order. A removed note goes back right after the note it followed when the run began. If that neighbour was itself replaced or removed since, symcc follows that change to find the right place ([`org-mem.ts`](../../src/engine/app/org-mem.ts), `undoPlace`). An undo also refuses when it would do harm: when the note is already back, when org-mem is full, or when the new text was changed again since.

## Fail closed: no log, no edits

An undo is only as good as the log behind it. So the log comes first. Before the scout's changes are applied, symcc reads `.symcc/org-mem-undo.json`. If the file is there but can't be read (it is not JSON, not a list, or reading it fails), symcc applies none of the changes, and `undo` refuses too, until you fix or delete the file. The file is never written over, so a damaged log never quietly turns into an empty one ([`org-mem.ts`](../../src/engine/app/org-mem.ts), `readUndo`).

The same holds for org-mem itself: if `.symcc/org-mem.md` can't be read, all the changes are skipped. And if a save fails halfway, the run stops there, and the undo log is still saved for the changes already made.

"Fail closed" means that when something is wrong, the safe thing happens: nothing changes. An agent that can't promise a way back doesn't get to act.

## What it doesn't do

- **It doesn't make the scout right.** The scout can still remove a note that was useful. The undo makes that cheap to fix; it doesn't stop it from happening. You still have to read the one line.
- **It doesn't add notes.** New lessons still go through the lead, so the scout can't fill memory, only trim and fix it.
- **The log is not forever.** It keeps the last 100 changes. An older change can't be undone with `undo`; you would edit `.symcc/org-mem.md` by hand.
- **It lives on one machine.** Org-mem and its undo log are in the board's `.symcc/` folder, which is not in git.

## What you get

A memory that is pruned every day without waiting for you, where each change is one short line in the lead's update, and any of them is one sentence away from being undone. For the formats and tools, read [Organizational memory](../guide/org-mem.md).
