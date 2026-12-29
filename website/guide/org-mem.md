# Organizational memory

Organizational memory (org-mem) is a short list of notes about your project. Agents leave them
for the agents after them, so the next worker doesn't have to find the same things again. This
page says what a note is, how one gets in, where it is saved, who reads it and what it costs.

## What it is and what it's for

Every new worker, checker and scout gets the notes in its prompt, under the heading
"Organizational memory (org-mem): notes earlier agents left about this project". A note is a fact
about the project that stays true beyond one task: how to run one test quickly, a trap and the
way around it, where something lives, a step that wastes time.

Three things look alike but are kept apart:

| Kept in | What it holds | Who reads it |
| --- | --- | --- |
| Org-mem | Facts about this project, true for many tasks ("the repo's package.json must have no scripts") | Every new worker, checker and scout, in its prompt |
| A role's checklist | How a role works on any task ("check every claim against the code") | Agents of that role, under "Your role" ([task types and roles](tasks.md)) |
| Docs and research notes | Explanations for people, and answers from investigations (`docs/research/`) | You, and agents that open them |

A project fact goes to org-mem; how a role works goes to its checklist. The lead never adds a
note that goes against a role's checklist.

## The life of a note

```
 worker / checker ──suggests──▶ lead ──adds or replaces──▶ .symcc/org-mem.md ──▶ every new prompt
                                  ▲                            ▲  │
        org-mem-review scout ─────┴──removes or replaces───────┘  └──▶ memory page: you may delete one
```

1. **An agent suggests.** Right after a worker or checker hands back, symcc asks the same agent
   one short follow-up question: is there a fact from this task that would help agents on other
   tasks? It may answer with 0 to 3 notes under "Suggested for org-mem:"; most answer "none". It
   only answers and changes nothing. A host that can't continue an agent asks instead for a
   `Learned:` section at the end of its report (up to 3 `- ` lines). Lines indented under a
   suggestion are its details. No answer within about 3 minutes: nothing is kept. The question
   never holds up the work: checks and the merge start at once.
2. **The lead decides.** Nothing goes in on its own. symcc keeps the suggestions on the task
   (secret-looking lines, file contents and exact repeats are left out; one over 100 characters is
   marked so the lead shortens it). When the task is merged, the lead's board update lists them
   under "Suggested for org-mem"; a dropped task's suggestions are thrown away. The lead adds only
   notes that help other tasks and are not there yet, and it prefers replacing an old note with a
   better one over adding. Most suggestions are skipped. It tells you in one line what it added.
3. **A scout checks and makes room.** The built-in scout
   [`org-mem-review`](../../src/scouts/org-mem-review.md) runs once a day on every board. It checks every
   note against the code on main and makes up to 8 changes itself: it removes a note that is out of
   date, repeated, too narrow or no longer useful, and replaces one that is wrong, unclear or too
   long. When org-mem has 58 or more notes, it always removes (or swaps for a more important missing
   lesson) the 2 or 3 least useful notes, so new lessons can get in. New notes and topic changes it
   only suggests; the lead decides those. See [Scouts that edit org-mem](#scouts-that-edit-org-mem).
4. **You can delete or edit.** On the board's memory page you may delete a note (see below). You
   may also edit, fix or trim `.symcc/org-mem.md` by hand at any time.

## How it is saved

Org-mem lives in the board's `.symcc/` folder, which is not in git (symcc's git setup adds
`.symcc/` to `.gitignore`). So the notes stay on your machine and are not shared through the repo.

| File | What it holds |
| --- | --- |
| `.symcc/org-mem.md` | The notes, one line each: `- 2026-11-20 [tests] the note` (the date, one topic, then the headline; no task id). At most 60 lines. |
| `.symcc/org-mem/<id>.md` | A note's details, any length, one file per note. Not in prompts. |
| `.symcc/org-mem-topics.json` | Each topic's file patterns, e.g. `{"ui · surfaces": ["src/hosts/vscode/"]}` |

- **Headlines are short.** A note's line is its headline, at most 100 characters. A longer one is
  refused, never cut, with the hint to put the rest in its details.
- **No repeats.** A note that says the same as one already there, even in other words, is refused.
  The lead then replaces the old note instead.
- **Full at 60.** An add past 60 notes adds nothing until a note is removed or replaced.
- **Details.** The id of a details file comes from the headline, not from the note's number, so
  removing another note never renames it. `replace` without details keeps the old ones,
  `details ""` takes them off, and `remove` deletes the file too.
- **Old lines.** A line without a topic reads as `unsorted`; a line without a date still counts.

## Scouts that edit org-mem

A scout whose file has `orgmem: edit` in its front matter may remove and replace notes itself.
The built-in `org-mem-review` has it; no other scout does unless you add the line. Such a scout
gets the numbered notes in its prompt and ends its report with a block symcc reads:

```
org-mem changes:
- remove #12
- replace #45 with "the new note text"
```

- **Only remove and replace.** No adds and no topic changes; it suggests those to the lead in its
  report. At most 10 changes a run; only the last such block counts.
- **The lead's checks still hold.** A replace goes through the same code as the lead's `orgmem`
  tool: at most 100 characters, no repeat of another note, the topic is kept, and the details
  follow the new text. A refused change is skipped.
- **Numbers are from its start.** `#12` is the note that was number 12 when the scout started.
  If that note's text has changed or gone since (you or the lead edited org-mem meanwhile), the
  change is skipped and the lead is told.
- **The lead hears it, and can undo it.** The lead's board update starts with a line like
  `Org-mem: org-mem-review removed #12 "…" [undo u1], replaced #45 "…" → "…" [undo u2]`. Every
  change is kept, with the old line and its details, in `.symcc/org-mem-undo.json` (the last 100).
  The lead's `orgmem` tool with action `undo` and `which` "u2" puts that old line back in its
  place, with its details; `undo` without `which` lists the changes it can still undo. Ask the
  lead: "undo the scout's org-mem change u2". If `.symcc/org-mem-undo.json` can't be read (not
  JSON, not a list, or a read error), scouts change nothing and `undo` refuses until you fix or
  delete it; the file is never written over.
- A scout without `orgmem: edit` changes nothing in org-mem, whatever its report says.

## Who gets which notes

Each new agent gets the headlines (the last 60 lines), never the details. A note with details
shows its path, and the prompt says once to open one when its headline matters:

```
- 2026-12-23 [engine · hosts] Release: bump versions, bundles; ... → details: .symcc/org-mem/50ea07.md
Details of these notes are in .symcc/org-mem/ in your folder; open one when its headline matters for your task.
```

A worker or checker works in its own copy of the project, so symcc copies the details files into
that copy at the same path (git-ignored, never committed).

Not every agent gets every note:

| The note's topic | Who gets it |
| --- | --- |
| Starts with a project's name (`api` or `api · tests`) | Only agents on that project, and scouts that look at it |
| Has file patterns | Only tasks whose files match one (a task folder that holds a pattern's folder counts too) |
| Anything else | Everyone |

An agent with no project (a board-repo task, an investigation, an errand, a scout with no
projects) gets the notes of every project. Scouts and tasks with no files get the notes of every
topic with file patterns. A missing or empty `org-mem.md` adds nothing to prompts.

## Topics

Every note has exactly one topic, like `tests` or `ui · surfaces`. A topic is lower case letters,
digits, spaces, `·` and `-`, at most 24 characters. Only the lead sets topics. Its rules: reuse a
topic that fits, keep about 6 to 10 topics, split one past about 15 notes, merge one with only 1 or
2 notes into a close one. A topic disappears when its last note goes.

The lead's `orgmem` tool with action `topic` does three things:

- **Set a topic on several notes:** `which` "3,7,12" and `topic` "tests".
- **Rename or merge a topic:** `from` "workers" and `topic` "tests" moves every note of `workers`.
  A rename moves the old topic's file patterns to the new name. A merge into a topic that has its
  own patterns keeps those and drops the old ones (the answer says so).
- **Set file patterns:** `topic` "ui · surfaces" and `when` `["src/hosts/vscode/"]` (a folder, a
  file or a glob, as in a test set's `when`); `when` `[]` clears them.

## Where to see it

Every board has a memory page. It lists the notes, newest first, as one line each, and a note
with details opens to show them (read-only).

| Board | Where |
| --- | --- |
| Claude Code panel | The **Memory** tab, opened with y from any tab (see [the board panel](board.md#live-tab)); its second part after **Lead rules** is **Organizational memory**: the count out of 60, the 3 newest notes and the topics. Enter on a topic opens its notes; `[all]` opens every note. On the page, x deletes the note under the cursor after a yes. |
| OpenCode panel | The same Memory tab, opened the same way with y ([OpenCode](clients.md#the-board-panel-and-the-strip)). |
| VS Code and Cursor extension, web board | The **Memory** page ([VS Code and Cursor](clients.md#using-it); on a phone, under More), its second part after **Lead rules**: pick a topic or all, click a note to open it, delete one after a yes. The Now tab's line "Memory: N rules · M notes" opens it. |

Commands and tools:

| What | Who | Does |
| --- | --- | --- |
| `orgmem` action `list` | The lead | Every note with its number and topic, oldest first, the topics with their counts, and their file patterns |
| `orgmem` action `add` | The lead | Adds one or more notes `{text, topic, details}` with today's date |
| `orgmem` action `replace` | The lead | Puts `by` in the place of note `which` (by number or text); keeps its topic unless `topic` is given |
| `orgmem` action `remove` | The lead | Takes out note `which` and its details file |
| `orgmem` action `topic` | The lead | Sets, renames or merges topics and their file patterns (see [Topics](#topics)) |
| `orgmem` action `undo` | The lead | Puts back a scout's change `which` ("u2"); without `which`, lists them (see [Scouts that edit org-mem](#scouts-that-edit-org-mem)) |
| `/symcc-settings orgmem delete N` | You | Deletes note N (its number on the memory page); the page's delete sends this |

You can also just ask the lead: "show me the org-mem notes", or "remove the note about X".

## Limits and costs

- **Every headline costs tokens on every run.** All of the notes an agent gets go into its prompt,
  every time. That is why there are at most 60, each one short, and why the lead replaces more
  than it adds.
- **Notes are conclusions, not evidence.** A note says what to do or where to look, in one
  sentence. Logs, outputs and long reasons belong in its details or in a report.
- **A wrong note reaches every agent.** Until the review scout spots it or you fix it, a wrong note
  misleads every agent that gets it. The prompt warns that the notes "may be out of date", but an
  agent may still follow one without checking. If you see a wrong one, delete it on the memory page or tell the
  lead.

If something about org-mem looks wrong, see [Troubleshooting](troubleshooting.md#organizational-memory-org-mem).
