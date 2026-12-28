# Scouts

Scouts are agents that look for work on a timer and report it to the lead. This page covers how to write, run and pause them.

## Scouts

A scout is one Markdown file in `.symcc/scouts/`. The top says how often it runs (and,
if you like, which model); the rest is its instructions.

```markdown
---
every_minutes: 30
model: sonnet
---
Look for risky code that has no tests. Point at file:line and say what could go wrong.
```

Next to `model:`, a scout can also have an `agents:` line (`cursor` or `copilot`). Only the
VS Code/Cursor extension reads it; see [The agents](clients.md#the-agents).

A scout does what its file says. It can read files, run shell commands (these follow your
normal permission rules, like workers) and search or fetch web pages. Changes only go through
board tasks. A scout runs in your own project folder, so symcc stops some things outright and
only asks for the rest:

- **Stopped by symcc:** editing or writing any file inside the project (it has no edit tools,
  and an edit that gets there anyway is refused), and any git command that changes something
  (commit, checkout, switch, reset, stash, branch or tag changes, merge, rebase, push and so on),
  with the same rules as the checker's below.
- **Allowed:** read-only git (`git status`, `git diff`, `git log`, ...), running your tests, and
  throwaway files outside the project, such as under `/tmp`.
- **Only asked in its prompt:** no installs, and no changing files with other shell commands
  (`echo ... > file`, `rm`, `sed -i` and such). symcc does not check these; your normal
  permission rules still apply.

The git check works on the command's plain text (a git command counts wherever a command starts) and is a best effort, not a sandbox. It also sees the open tasks, so it
doesn't suggest them again. To look further at the board it has symcc's two read-only tools:
`board` (no arguments: the open tasks; `status` and `search` narrow it; `task`: one task in full
with its latest report) and `stats`. Every symcc tool that changes something (`add`, `change`,
`drop`, `approve`, `settings`, ...) is refused for a scout with "scouts can only read the board".
A checker gets the same read-only tools. One exception: a scout whose file has `orgmem: edit` may
remove and replace [org-mem](org-mem.md#scouts-that-edit-org-mem) notes through an
`org-mem changes:` block at the end of its report, which symcc applies after the run.

When it is done, the board keeps the first 2000 characters of its report as the scout's last report.
The lead gets the first 3000 characters and, when the report is longer, the name of the file with the
full report (`.symcc/reports/scouts/<scout>-<time>.md`), which it reads before it adds a task from it. The lead adds tasks,
tells you what matters, or ignores it. A scout that answers `NOTHING` sends no message.
A finding is a rough idea: the lead writes it up as a proper task before it adds one. Where that
task goes is the lead's call, as for any other task: `todo`, where it runs, or the backlog, where it
waits until you (or the lead, on your word) move it to `todo`. Tell the lead if you want a scout's
tasks kept in the backlog.

A run's report shows when you open that run on the scout's page in the board panel.

### Built-in scouts

Two scouts come with symcc, and every board has them, with no file in your project. They help
any project because they read symcc's own data (the board's history, reports, checker send-backs
and organizational memory) and suggest how your agents could work better:

- [`org-mem-review`](../../src/scouts/org-mem-review.md) runs every day. It checks every note in the
  [organizational memory](org-mem.md) (`.symcc/org-mem.md`) against the code. Its file has
  `orgmem: edit`, so it removes or replaces notes that are out of date, repeated, too narrow or too
  long itself, and makes room when org-mem is nearly full; it suggests missing lessons and topic
  changes to the lead. See [scouts that edit org-mem](org-mem.md#scouts-that-edit-org-mem).
- [`org-reflection`](../../src/scouts/org-reflection.md) runs every 2 days. It reads the board and
  stats tools, then the files they don't cover (`.symcc/tasks/` part files of finished tasks,
  `archive*.json`, reports, and the evidence log with its `evidence-archive-*.jsonl` files), and turns
  repeating incidents into a few hypotheses about how your agents work, each with a small change to
  test it. With fewer than about 20 finished tasks it answers `NOTHING`.

They live in the plugin's `src/scouts/` folder (the same file format as yours), so they get better
when symcc updates. The Scouts list and each scout's page say where a scout comes from:

- **built-in**: the plugin's file, as it comes.
- **replaced**: you have a file with the same name in `.symcc/scouts/`. Yours wins. Editing a
  built-in scout (on its edit page, with `/symcc-scout <name> every 120` and the like, or through the
  lead) writes that file for you, starting from the built-in one, so it becomes replaced.
- **added**: a scout of your own, with no built-in of that name.

To go back to the built-in one, press **Reset to built-in** on a replaced scout's page, or run
`/symcc-scout <name> reset` (the lead's `scouts` tool has `reset` too). It deletes your file; the
scout's runs (`.symcc/scouts/<name>.runs.json`) stay, as they are kept per project.

A built-in scout can't be removed. To stop one on your board, pause it, like any scout (`p` on its
page, or `/symcc-scout <name> pause`): it doesn't run on its timer until you resume it.

### Example scouts

[`examples/scouts/`](../../examples/scouts/) has examples that work in most code projects:
- [`bugs.md`](../../examples/scouts/bugs.md): wrong logic, such as bad conditions and off-by-one errors.
- [`test-gaps.md`](../../examples/scouts/test-gaps.md): risky code no test checks, with test cases to add.
- [`deps.md`](../../examples/scouts/deps.md): checks the web for new versions and security notices.
- [`secrets.md`](../../examples/scouts/secrets.md): keys, tokens and passwords that are in git or
  could end up there.
- [`recent-changes.md`](../../examples/scouts/recent-changes.md): problems the latest commits brought
  in; it also runs the tests.
- [`gaps.md`](../../examples/scouts/gaps.md): what the docs and help promise but the code doesn't do,
  and errors that aren't handled.
- [`docs-check.md`](../../examples/scouts/docs-check.md): docs that disagree with each other or with
  the code, and broken links.
- [`simplify.md`](../../examples/scouts/simplify.md): code that could be simpler without changing what
  it does.
- [`big-files.md`](../../examples/scouts/big-files.md): source files grown too large (or that many
  tasks keep touching at once), with a concrete way to split each one.
- [`backlog-review.md`](../../examples/scouts/backlog-review.md): once a day, checks up to 10 backlog
  tasks against the code and git history and says which to drop, rewrite or merge.
- [`ideabot.md`](../../examples/scouts/ideabot.md): suggests 3 new ideas or directions for your
  project (what problem, how it would work, what it builds on, what is open, a first step as a
  ready task), a different angle each run. It runs only on demand by default
  (`every_minutes: 0`). To run it once a day, set `every_minutes: 1440` in its file and resume it.

A new project starts with these example scouts (the built-in ones are there anyway). The first time symcc starts in a project with
no `.symcc/scouts/` folder yet, it copies every example there and marks each one paused (in
`.symcc/scouts.json`), so they show in the Scouts view but never run on their timer until you resume
one: press `p` on its page, or run `/symcc-scout <name> resume`. To try one first, press `r`
(Run now) on its page or run `/symcc-scout <name>`: it runs once and stays paused. If the folder is already there (even empty, e.g. you removed
every scout), nothing is copied, and a scout file is never overwritten or added back. If the
copy fails, symcc says so once and starts as usual.

A scout's page in the board panel shows a header line (its name, state, how often it runs,
e.g. "every 7 days", its model and when it last ran), then its summary, then the sections
**Instructions** (the whole text of its file) and **File**. The summary is
the optional `summary:` line in the file's front matter, e.g. `summary: Looks for crashes`.
Without one, the page shows no summary line (the scouts list still shows the first line of
the instructions instead).

Under those, **Runs** lists the scout's recent runs, newest first, one line each:

- when it ended,
- how it ended (found, nothing, stopped, API error, refusal or couldn't start),
- how many findings its report numbers,
- the tasks made from it. A task the lead adds from a finding is saved in the scout's latest run
  that reported something, so it stays listed after the task is archived.

Open a run to read its whole report. In VS Code's side panel each run is one line (its time is a link, then what it found), and
"← <scout>" goes back. Esc goes back too. Leaving the scout's page any other way closes the run,
so the scout opens on its own page next time.

When the last run ended on an API error or a refusal, the page says so under the header ("Its
last run ended on an API error, so nothing was reported."). Each scout keeps its last 50 runs in
`.symcc/scouts/<name>.runs.json` and each run's full report in
`.symcc/reports/scouts/<name>-<time>.md`. Older runs and their report files are removed.

You can also make and change scouts right in the board panel: on the Scouts view, "New
scout" asks for a name, and "Edit" on a scout's page opens its edit page.

A scout's settings are the same in every client (Claude Code, VS Code or Cursor, and
OpenCode), with the same names in the same order:

1. **How often** (`every_minutes`): minutes between runs, 0 = only on demand.
2. **Cron**: set times, like `0 9 * * 1-5` for weekdays at 9:00 (see below). Empty or `none`
   removes it. A cron that isn't 5 fields, or that never happens (like `0 0 31 2 *`), is
   refused with the same words as the lead's `scouts` tool, and nothing is saved.
3. **Model**: empty or `none` means the session's model.
4. **Agents**: which agent runs it. Only VS Code and Cursor can choose it; the other clients
   don't show this row.
5. **Projects**: names separated by commas, like `api, web`. Empty means every project. An
   unknown name is refused and nothing is saved. The row shows only on a board with projects (or when
   the scout already names some).
6. **Instructions**: what the scout looks for.

There's also a pause/resume button. Claude Code's edit page also has a **Summary** box after
the list; when it's empty, the first line of the instructions is used.

The name is the file's name, so you can't change it on the edit page: to rename a scout,
rename its file. Saving writes the file (other front matter keys are kept), and the new timing
applies at once. `/symcc-scout <name>` runs a scout now. `/symcc-scout <name> remove` deletes a
scout: it asks first, and `/symcc-scout <name> remove yes` deletes its file (the same as the lead's
remove below).

Or just ask the lead. It has a `scouts` tool that can:

- **list** the scouts, in the board's order (active ones first, then paused ones, each by name):
  where each comes from (built-in, replaced or added), how often each runs ("every 2 days" or "on demand"), whether it is paused
  or running, its next and last run, and the first lines of its last report;
- **show** one in full: its instructions, its whole last report and its last few runs;
- **add or change** one: a name of lowercase letters, digits and dashes, `every_minutes` (0 for
  only on demand), an optional `cron` (set times, see below), an optional model, and the instructions;
- **remove** one (it checks with you first). A built-in scout can't be removed: you pause it instead;
- **reset** a replaced built-in scout: your file goes and the built-in one comes back;
- **run** one now, like "run now". A paused scout runs once and stays paused. The run is refused,
  with the reason, when the scout is already running or the project has no git yet.

Every change shows on the board at once. Only you pause or resume scouts; the lead can't.

### Running at set times (cron)

A scout file can have a `cron:` line: five fields (minute, hour, day of month, month, day of
week) in the machine's local time zone, for example `cron: 0 9 * * 1-5` for weekdays at 9:00.
Lists (`1,3`), ranges (`1-5`), steps (`*/15`) and names (`mon`, `jan`) work.

- **`cron` alone:** the scout runs at each of those times. It shows as "weekdays at 9:00", or
  as `cron 0 9 1 * *` when the times can't be put in plain words.
- **`cron` with `every_minutes`:** the cron times are a window. The scout runs at a cron time
  only when at least `every_minutes` minutes have passed since its last run (a run by hand
  counts too). So it counts from the last run like before, but only in the hours the cron
  allows. It shows as "weekdays at 9:00, at most every 2 hours".
- **`every_minutes` alone:** as before.
- **A cron that is not valid:** the scout runs only on demand, with a warning such as
  `cron "soon" is not valid: runs only on demand until fixed` (its row says `bad cron`).
- **After a restart:** a scout that missed a cron time runs once, a little while after the
  start (spread out like other overdue scouts), not once per missed time.

The next run shows on the Scouts list, the scout's page and the status line, as for any timer.
In the lead's `scouts` tool, `add` and `edit` take `cron` (an empty text removes it). The
**Cron** box of a scout's edit settings and `/symcc-scout <name> cron <cron|none>` change it too.

### Scouts that run only on demand

`every_minutes: 0` (or 0 in the panel's "How often" box) means the scout runs only
on demand: never on the timer, only when you press "run now" on its page or run
`/symcc-scout <name>`. The Scouts list and its page say "on demand" instead of "every N"
and show no "next in …", for example `◎ secrets  on demand  last: nothing`, and the status
line's next scout skips it. If `every_minutes` is left out, the scout runs every hour.

A value that is not a whole number of 0 or more (like `-5`, `1.5` or `ten`) also means
only on demand, so a typo never makes a scout run more often than you meant. Its row shows
`bad every_minutes`, and its page and `/symcc-scout` show a warning such as
`every_minutes "-5" is not valid: runs only on demand until fixed`. The panel's editor
refuses such a value.

### Choosing projects

The scout's page shows a line "Projects: api, web" (or "Projects: every project", or "Projects: this board's repo" on a board with no projects), and the Scouts list adds `, projects api, web` after how often it runs, only for a scout that names projects. You can change the names in the **Projects** box of its edit page.

A scout file can have a `projects: api, web` line naming the board's projects the scout
looks at. With no `projects:` line the scout gets every project. A name the board doesn't
have (a typo, or a project that was removed) shows a warning on the scout's page and in
`/symcc-scout`, and the lead is told once. That scout can't run until the name is fixed.
Removing a project with `settings project=<name> remove:true` is refused while a scout
names it.

### Pausing a scout

To stop one scout for a while without deleting it, press `p` on its page in the panel, or
run `/symcc-scout <name> pause`. A pause only stops the timer: a paused scout doesn't run on
its own, but "run now" (`r` on its page, `/symcc-scout <name>`, or the lead's scouts tool)
still runs it once. It stays paused afterwards, and its last run and report are saved as
usual. If it is running when you pause it, that run finishes and reports as usual; the timer
doesn't start another. Press `p` again, or run `/symcc-scout <name> resume`, to start its
timer again. The pause is kept in `.symcc/scouts.json`
(next to each scout's last run), so it survives a restart and your scout file is never
changed. Only you can pause or resume a scout; the lead is told a paused scout doesn't run on its timer.
