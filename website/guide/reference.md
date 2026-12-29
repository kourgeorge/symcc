# symcc reference

Look things up here: exact names of modes, commands, settings and statuses, and the install details. This page lists *what* exists. The [documentation](docs.md) explains *how it works and why*, and [Get started](get-started.md) is the short start.

- [How it works, step by step](#how-it-works-step-by-step)
- [Install: other ways and fixes](#install-other-ways-and-fixes)
- [Modes](#modes)
- [The board panel and its keys](#the-board-panel-and-its-keys)
- [Commands](#commands)
- [The kinds tool](#the-kinds-tool)
- [Settings](#settings)
- [Scouts and task statuses](#scouts-and-task-statuses)
- [For developers](#for-developers)

---

## How it works, step by step

The picture and the video are in [How it works](how-it-works.md#pictures-and-the-video).

1. **Ask.** You ask for something, or a scout finds something.
2. **Plan.** The lead turns it into tasks, sets their order and the files each may change.
3. **Build.** Workers start in parallel, each in its own worktree.
4. **Check.** symcc runs the scope check and the test gate, and retries on failure.
5. **Review.** In approve merge mode (stored as `review`) you approve or reject. You can also edit the task's files in `.symcc/worktrees/T-x` and then approve: your edits go in, and the tests run again first. An answered investigation always waits for you (even in `auto`): read its answer, then Done, Analyze by leader, Keep as a note in repo or Ask more.
6. **Merge.** symcc updates the task on the latest target branch, re-runs the tests, merges, and the lead tells you. Your own uncommitted edits on that branch are kept; only your files with the same name as a file the task changes hold the merge back: an uncommitted edit (commit or stash it), an untracked file (move, rename or commit it), or a git-ignored file (move or rename it). The task waits for you, then merges by itself once those files are out of the way.

Here is the planning step in the chat:

```
you   add a search command, and make the errors friendlier

lead  Three tasks:
      T-1  the search index
      T-2  the search command          after T-1 (it uses the index)
      T-3  friendlier error messages   (different files, runs now)
      T-1 and T-3 start now, in parallel. T-2 waits for T-1.
```

The lead sees that T-2 needs T-1's index, and that T-1 and T-3 touch different files. A
task starts only when every task in its `after` list is merged. Change the order any
time: "do T-3 first", "T-2 should wait for T-3".

Each task also has a `priority`, like Unix's nice value: a whole number from -20 to 19,
0 for every new task, lower runs first. Among the tasks free to start, the lowest priority
starts first; on a tie, the older task (lower number). "Do T-3 first" makes the lead give
T-3 a priority below 0 (-1, -2…); work that can wait gets 1, 2…

## Install: other ways and fixes

**Requirements.** Claude Code with plugin function hooks (the `$.tool`, `$.agent` and
`$.clock` plugin API, and panels). This API is early access and can change. symcc is
built and tested with Claude Code **2.1.319** (`claude --version`); Option B needs 2.1.275
or later. You also need **git**; if it is missing, nothing starts and the board and the lead tell you the
install step for your machine. A folder that is not a repo is a control center that works with projects; to make it a repo, set up git with the board's Set up git button (g) or `/symcc-settings git setup`, or tell the lead "yes" when it asks. With a repo that has no commit yet, symcc offers to write a
`.gitignore` and make a first commit. It never pushes. There is no build step.

**Option A: try it from a clone** (nothing is installed; you pass the folder each time):

```bash
git clone https://github.com/kourgeorge/symcc ~/symcc
cd /path/to/your/project
claude --plugin-dir ~/symcc
```

Update it with `git -C ~/symcc pull`, then start Claude Code again.

**Option B: install as a plugin** (stays installed). The one-line way is in [Get started](get-started.md#install). Or in two steps:

```bash
claude plugin marketplace add kourgeorge/symcc
claude plugin install symcc@symcc
```

Inside a session, `/plugin install symcc --marketplace kourgeorge/symcc` works too. It
installs for you (user scope); add `--scope project` to share it with your project.
Update (type `/symcc-update`, or run these; then restart Claude Code) and uninstall:

```bash
claude plugin marketplace update symcc && claude plugin update symcc@symcc
claude plugin uninstall symcc@symcc && claude plugin marketplace remove symcc
```

When a new minor release is out (0.6.0 when you have 0.5.x), the driving session checks GitHub once at start and the lead tells you; patch releases stay quiet.

**Check it works.** Start Claude Code in your project. Once symcc is set up there (in a new project, after `/symcc-init`), the board panel opens by itself on
a wide enough terminal; if not, run `/symcc`. The status line starts with the mode, e.g. `⏵ auto merge`.

### Troubleshooting

- **The panel doesn't open.** The terminal is too narrow. Make it wider, or run `/symcc`.
- **Tests fail in a worker's copy because packages are missing.** `node_modules/` is not copied. Say in the task to install them first (e.g. `npm ci`), or make the test command do it.
- **A task fails with "symcc could not commit the work: ... gpg failed to sign the data".** You sign commits (`commit.gpgsign=true`), and the signer can't ask for your key from a background process. Either turn signing off for this repo (`git config commit.gpgsign false`) or set up the signer so it works without a terminal (e.g. a cached key or agent), then retry the task.
- **A merge fails with "a git lock file is in the way".** A git that crashed left a `.lock` file behind. If no git is running, delete the file it names, then retry.

## Modes

The mode decides whether finished work merges by itself. Change the mode with `/symcc-settings mode paused|review|auto`, the `m` key in the panel, or by telling the lead.

| Mode | Shown as | What happens |
|---|---|---|
| `auto` (default) | `⏵ auto merge` | A finished task that passes the checks is merged at once. When a worker asks for more files, or the checker sent a task back twice, the lead decides (the task shows "waiting for the lead"). |
| `review` | `⏸ approve merge` | Every finished task waits for you to approve or reject it. When a worker asks for more files, you decide. |
| `paused` | `⏸ paused` | Every worker and scout stops at once. Nothing new starts. |

Claude Code's own **plan mode** (Shift+Tab) also counts: while the main chat is in it, new tasks go
to the backlog and no new worker or scout starts (running workers keep going); the band shows
`plan mode: nothing starts`. When it ends, the lead lists those backlog tasks and asks you which to
move to todo. See [Plan mode](tasks.md#plan-mode).

In `auto`, say "T-5 needs review" and just that task waits. Workers may use git freely, in any folder,
except pushing to main or master, force pushes, moving main or master, `git config` that writes, the stash and worktrees; an errand's worker may use git freely, anywhere, except pushing to main or master, force pushes and moving main or master; see [a worker's git](tasks.md#a-workers-git). Only symcc merges into main, and
scouts can't edit files. See [approval before merge](tasks.md#approval-before-merge).

## The board panel and its keys

The board panel shows every task, scout and setting in one place. `/symcc` opens it. Keys: `a` approve, `x` reject or drop, `d` show changes,
`p` pause, `u` resume, `r` retry, `e` run now, `m` switch approve merge / auto merge, `l` / `t` / `s` / `y` / `c` the Live, Tasks,
Scouts, Memory and Settings tabs (on a task page `y` copies the task instead). **Ctrl+T** shows running workers. More in the
[board](board.md#live-status-seeing-the-board) page.

## Commands

Type these in the chat. `/symcc` opens everything; `/symcc-<word>` does one thing. Each row says what the command is for.

| Command | What it does |
|---|---|
| `/symcc` | Open the board panel (tasks, scouts and settings), on the Live view; where there is no panel, print the board as text |
| `/symcc html` | Write the board as one self-contained web page (`.symcc/board.html`) and open it; the lead's board tool does the same with `view: "html"` (also in OpenCode; scouts and checkers are refused) |
| `/symcc status` | Print what the board's Live tab shows, as text in the chat (every client; it never opens the panel): NEEDS YOU (only when something waits for you), TASKS (each running task's steps, time and try, and what waits for it), BRANCHES, TODAY (with yesterday and the last 7 days) and MEMORY (one line: the lead rules' and org-mem notes' counts) |
| `/symcc tasks` | Print a clear list of the open tasks in the chat, grouped like the board (every client; it never opens the panel). In chat mode: short plain lines, at most 3,500 characters |
| `/symcc-answer T-5 <answer>` | Answer a waiting task, or a question for you with `Q-3 <answer>` (every client: Claude Code, Copilot CLI, OpenCode, VS Code/Cursor, the Node CLI and the web board). The board panel sends this for you |
| `/symcc-disable` | Disable symcc for this project: Claude works as normal (no lead guide, workers, scouts, updates, sounds or voice); the board is kept |
| `/symcc-disable here` | Turn symcc off in this window only (plain Claude here). It is kept in this session, not in `board.json`; other windows are not changed. If this window drives the board, it hands driving over |
| `/symcc-doctor [fix [all\|id ...]]` | Check `.symcc/` and git (old backups, merged branches, leftover task folders, files near 4 MB, a stuck board). It only lists them; `fix all` or `fix <id> ...` cleans up |
| `/symcc-drive` | Make this session drive the board (start workers, merge, run scouts). If another session drives, it hands over within 30 s: its running workers stop and restart here from their kept folders and branches, without using up a try. If it doesn't answer within 3 minutes, this session takes over anyway. The other windows name the driver: "this window follows (driver started Nov 23 09:26, active 3 min ago); /symcc-drive to drive from here" (lead.json keeps `since` and `active` for it) |
| `/symcc-enable` | Turn symcc on in this window: the project too if it was disabled, and this window if it was off here (it becomes a lead again), in the mode the board had. It says "already enabled" only when both were on. It never creates a board; with no `.symcc` in the folder the session started in, it points to `/symcc-init`. A window opened while another live window has symcc on starts as a follower (`/symcc-drive` drives from it; `/symcc-disable here` turns it off) |
| `/symcc-help [topic]` | The built-in manual |
| `/symcc-init` | Create `.symcc/` with the board in the folder Claude started in (a board in a parent folder does not matter), turn symcc on, become the lead, add the example scouts and open the panel. In a folder that is not a repo the board is a control center that works with projects; to make it a repo, set up git with the board's Set up git button (g) or `/symcc-settings git setup`, or tell the lead "yes" when it asks. Where `.symcc/` already exists it changes nothing |
| `/symcc-scout` | With no name: open the panel on the scouts view and reload the scout files (a text list if the panel can't be shown) |
| `/symcc-scout <name>` | Run a scout now |
| `/symcc-scout <name> agents <cursor\|copilot\|none>` | Choose which agents run this scout. Only the VS Code/Cursor extension uses it; `none` (or `inherit` or `default`) clears it, so the scout uses the extension's default. See [The agents](clients.md#the-agents) |
| `/symcc-scout <name> cron <5 fields\|none>` | Run a scout at set times, in local time: `/symcc-scout docs-check cron 0 9 * * 1-5` runs it on weekdays at 9:00; `none` clears it. See [Running at set times (cron)](scouts.md#running-at-set-times-cron) |
| `/symcc-scout <name> every <minutes>` | Change how often a scout runs on its timer |
| `/symcc-scout <name> model <model\|none>` | Change a scout's model; `none` clears it, so the scout uses the default model |
| `/symcc-scout <name> new <instructions>` | Make a new scout (it runs every 60 minutes at first) |
| `/symcc-scout <name> pause` / `resume` | Pause a scout's timer (it doesn't run on its timer until you resume it; run now still runs it once and it stays paused), or resume it. `p` on the scout's page in the panel does the same |
| `/symcc-scout <name> projects <a,b\|none>` | Choose the projects a scout looks at: `/symcc-scout docs-check projects api,web`; `none` means every project |
| `/symcc-scout <name> prompt <instructions>` | Replace the scout's instructions (one line of text) |
| `/symcc-scout <name> remove` / `remove yes` | Delete a scout: without `yes` it only asks; `remove yes` deletes `.symcc/scouts/<name>.md`, as the lead's scouts tool's remove. A built-in scout can't be removed: pause it instead. See [Scouts](scouts.md) |
| `/symcc-scout <name> reset` | Take a built-in scout you replaced back to the built-in one: deletes your `.symcc/scouts/<name>.md` (its runs stay). **Reset to built-in** on the scout's page does the same. See [Built-in scouts](scouts.md#built-in-scouts) |
| `/symcc-settings [name value]` | Open the Settings view, or set one setting: `/symcc-settings mode review` (`paused`, `review` or `auto`), `/symcc-settings max_parallel 5`, `/symcc-settings notify sound 2`, `/symcc-settings test_minutes 20` |
| `/symcc-settings git setup` | Set up git when the folder has no repo or no commit: `git init` on main, a `.gitignore` and a first commit; never pushes |
| `/symcc-settings orgmem delete N` | Delete note N from the [organizational memory](org-mem.md) (its number on the Organizational memory page) |
| `/symcc-settings project <name> test_sets <JSON list or none>` | Set one project's own test sets, which replace the board's for its tasks: `/symcc-settings project client test_sets [{"name": "always", "commands": ["npm test"]}]`; `none` clears them. The Test sets page saves a project's sets this way |
| `/symcc-settings roles` / `types` | List the roles or task types as a table, the same rows as the Roles and Task types pages (name, from, model, writes, what it's for). For a client without a panel |
| `/symcc-settings role <name>` / `type <name>` | Show one role or task type in full |
| `/symcc-settings role <name> add` / `edit <field> <value>` / `save {...}` / `remove` | Make a role, change one part of it (`description`, `agents`, `model`, `skills`, `tools`, `code`, `checklist`), change several parts at once with JSON, or delete one you added. `type` works the same (its parts are `description`, `workflow` and `body`) |
| `/symcc-settings role <name> on\|off\|reset` | Turn a role on or off, or reset it back to the built-in one |
| `/symcc-settings type <name> on\|off\|reset` | Turn a task type on or off, or reset it back to the built-in one |
| `/symcc-stats [full\|html] [7d [inside]\|T-100..T-130]` | Time and token stats from the board (archived tasks too), easy to read with plain bar charts: a one-line summary, totals, the whole team, averages and medians per task and per try with their totals next to them, time per stage (waiting to start, waiting on tasks, work, prep, check, merge queue, tests, merge, waiting for you; active vs waiting), the biggest tasks, how tasks ended (merged, approved or answered), investigations counted on their own, by role, origin (with each scout's tasks not linked to a run) and day. `7d` limits it to the tasks changed in the last 7 days (whole tries), `7d inside` counts only the work inside those days (tries and stages cut to them), `T-100..T-130` to an id range; `full` adds the long explanations; `html` writes the same figures as a self-contained web page with charts (`.symcc/stats.html`) and opens it |
| `/symcc-task T-3` | Open one task. In chat mode: short plain text, cut into parts of at most 3,500 characters; `/symcc-task T-3 more` (or `T-3 page 3`) gives the next part, the same as the `board` tool with `task` and `page` |
| `/symcc-task T-3 analyze` | An answered investigation: Analyze by leader (Done, plus one board update asking the lead to analyze the answer, with its report files; the lead decides what follows). The lead's `approve` tool does the same with `analyze: true` |
| `/symcc-task T-5 approve` | Merge a task that is ready for review (an answered investigation: Done) |
| `/symcc-task T-5 diff [file]` | The files a task in review changed (+/- lines), or one file's full diff |
| `/symcc-task T-3 drop [reason]` | Drop a task, with an optional reason |
| `/symcc-task T-3 merged` | Mark a task done whose work you already merged by hand (symcc looks it up in the git history; nothing is merged or tested) |
| `/symcc-task T-3 note` | An answered investigation: Keep as a note in repo (Done, plus a docs task that writes the answer to `docs/research/`, and adds its line to the index there) |
| `/symcc-task T-3 pause` / `resume` / `retry` | Pause a task (its worker stops), resume a paused one, or put a failed or dropped one back to `todo` (on a task whose finished work waited for your files: merge it now) |
| `/symcc-task T-5 reject <reason>` | Send a task in review back to `todo` with the reason (an answered investigation: Ask more, the reason is your follow-up question) |
| `/symcc-task T-5 report [N]` | Write the task's latest worker report (or try N's) as a formatted web page (`.symcc/reports/T-5-try-N.html`, next to the `.md`) and open it in your browser; where nothing can be opened it answers the file's full path. The lead's board tool does the same with `view: "report"` and `task` (`try` for an older try) and answers the path (scouts and checkers are refused) |
| `/symcc-task T-3 review on\|off` | Turn `needs_review` on or off for the task |
| `/symcc-task T-3 role <name>` | Change the task's role |
| `/symcc-task T-3 run` / `run anyway` | Run a task now: a worker starts on it at once, even when every agent slot is busy (it runs one over, and nothing else starts until the count is back under) or the board is paused (only this task starts). Only for a task that is to do (retry it or move it to `todo` first). When it waits on tasks that aren't done, `run` only asks ("T-5 waits on T-3 (running). Start anyway?"); `run anyway` starts it without waiting. The `e` key and the Run now button on the task's page do the same. See [Run a task now](tasks.md#run-a-task-now) |
| `/symcc-task T-3 stash` / `todo` | Move a task to the backlog, or from the backlog to `todo` |
| `/symcc-update` | Check GitHub for a newer symcc and, if there is one, update it for the client you are in (Claude Code, Copilot CLI, OpenCode), one command at a time, showing each result. In the VS Code / Cursor extension it prints the steps instead. When a newer version is out, the banner says so: `symcc 0.6.5 is out · /symcc-update` (checked once per session) |
| `/symcc-web [keep\|stop\|bind\|--tunnel\|tunnel on\|off]` | Start the web board for this project in the background (detached; its log is `.symcc/web.log`) and answer with its links, the token included, and the warning line. It stops on its own when the session that started it ends (it checks every 10 s whether the client program, Claude Code, VS Code or Cursor, OpenCode or Copilot CLI, still runs); `keep` starts it to run until `stop` instead. If it is already running for this project, it answers with those links instead and keeps its first session (`.symcc/web.json` keeps the links, pid, port and that session's program; a file whose process is gone is replaced); `keep` then switches it to keep running, and the answer says which. `stop` stops it, except a board VS Code serves (**symcc: Open this chat on the web**): that one stops only from VS Code, with **symcc: Stop web board** (see [VS Code's own chat on the web](clients.md#vs-codes-own-chat-on-the-web)). `bind`, typed in the VS Code or Cursor chat, does the same as **symcc: Open this chat on the web**: this same chat shows on the web board. It asks nothing, serves for a phone on Wi-Fi too, and posts the links in the chat, one per line with Copy, then Open and the warning line. In Claude Code, `bind` starts a helper (`editor/claude-bind.mjs` with Node, or `src/hosts/vscode/claude-bind.ts` with bun when there is no built file) whose web board chat is this terminal session's: a message sent there reaches the session as "From the web board: …"; permission prompts, the chat's own commands (/model, /plan, /agent, /stop, /clear, /summarize) and settings changes stay in the terminal, and replies show one message at a time, not word by word; `stop` then stops only the helper, and Claude Code keeps running; with the tunnel on, its answer starts with a warning that anyone with the link can type into this session (see [Claude Code's own chat on the web](clients.md#claude-codes-own-chat-on-the-web)). OpenCode and Copilot CLI answer that `/symcc-web bind` works from VS Code/Cursor and Claude Code only for now, and an older extension answers "Update the symcc extension to bind". It runs `editor/serve-web.mjs` with Node, so no bun is needed: in VS Code and Cursor the editor's own Node (or `symcc.nodePath` when set); in Claude Code, OpenCode and Copilot CLI `node` from the PATH, so install Node (https://nodejs.org) if it's missing. Where it can't start the process, it answers with the one-line command to run, which runs until Ctrl-C. The web board is a host of its own: it keeps its machine settings (agents, models, proxy, Node path, safety) in `~/.symcc/web-settings.json`, which you change on its Settings page; its `tunnel` setting (off by default; `/symcc-web tunnel on|off` sets it and says once that anyone with the link can run your agents, `/symcc-web --tunnel` turns it on for one start; in a terminal `serve-web --set-tunnel on|off`) also runs a Cloudflare Quick Tunnel and adds a link that works from anywhere, marked "(anywhere, via Cloudflare)" (see [Clients](clients.md)). When they name no agents, it uses the starting client's (Claude Code: `claude`, Copilot CLI: `copilot`, VS Code: the window's `symcc.agents`, OpenCode: Cursor's). Keys come from its environment and are never typed in the browser. Its chat is kept in `.symcc/web/`, and it drives by the normal lead rules, like any client |

Task types: `investigation` hands back an answer for you to read; `errand` is work outside the project or with nothing to merge (make or tidy files elsewhere such as ~/Desktop, gather, write, run something; its worker may write outside the project where the task says: name the outside folder in the errand's files as an absolute path, e.g. `/Users/me/Desktop/talk/`) and ends done on its own with the worker's report, in every mode. Neither is merged. Every other task type runs like a change: committed, tested and merged.

## Lead tools that work like commands

These are not commands: you ask the lead in the chat, and it calls its tool.

| Lead tool | What it does |
|---|---|
| `board` with `view` | The lead's `board` tool takes `view: "tasks"` or `view: "status"` and returns exactly the text of `/symcc tasks` or `/symcc status` (the short chat shape in chat mode), so "status" typed in plain words from a chat app works. In chat mode `task` returns the same text as `/symcc-task T-3` (page 1), and `page: 2` (or 3, ...), with `view` or with `task`, returns the next part of a text that ended with "+N more"; that is how "more" works. `view: "report"` with `task` (and `try` for an older try) writes that task's report as a formatted page and answers its full path, for you to open. Without `view` the tool is as before (the long board text in full, a filtered list with `status` / `search`), also in chat mode |
| `change` with `stage` | The lead moves a task, with its branch as it is, to a stage of its run: `work` (a new worker try), `check` (a fresh checker now, then the merge queue), `tests` (the merge queue now, no checker: it merges if its tests pass) or `review` (ready for you; approve then runs the tests). A running checker is stopped first; while a worker is still running (this session's or another's) only `work` is allowed (the move never touches its half-done edits). In board mode review, `tests` runs the tests and then waits for your approve. It works from todo, doing, failed, waiting and review, uses no automatic retry, and writes "moved to <stage> by the lead" in the task's timeline |
| `question` with `action: "notice"` | The lead posts an important message (`text`) as a question with one **Got it** button. It stays in Questions for you and NEEDS YOU until you press Got it (the lead gets "The owner read notice Q-n") or tell the lead in the chat you read it (it closes with `answer` "read"). Rare, only for what you must know |

## The kinds tool

The lead's `kinds` tool manages task types (`list`, `add`, `edit`, `reset`, `remove`, `off`, `on`). `add` and `edit` take `workflow`: one of `code`, `investigation` or `errand` (the names come from `src/engine/core/workflows.ts`); `add` uses `code` when it is left out, `edit` keeps the current one. A bad value is refused with the allowed names. The list shows each task type's workflow. After an edit that changes it, the answer says tasks that already have the task type keep how they run. See [Task types](tasks.md#task-types).

## Settings

Settings are the board's rules (how many workers, which tests, when to ask you). Change with `/symcc-settings` or by telling the lead (e.g. "give workers 90 minutes").
The Settings tab (`c` in the panel) has one row per setting; Enter flips an on/off
setting, opens a pick list for `mode`, `notify` and `tests_with_changes`, or an edit box for numbers;
`test_sets` opens the Test sets page, the one place to edit what runs before a merge: one line per set (name · when ·
commands; no `when` reads as `always`), the board's sets first and then each project's under its name. There `n` adds a set, Enter
edits its name, when or commands, `x` deletes one (it asks first) and `r` opens "Edit as JSON"; a bad value is
refused under its box (see [Test sets](board.md)). A value over its limit is cut to it, and the answer says so.

| Setting | Default | Allowed | Meaning |
|---|---|---|---|
| `test_sets` | none | a list of sets: `[{"name": "site", "when": ["site/", "docs/"], "commands": ["sh src/tests/build-site.sh"]}]`; up to 10 sets of up to 5 commands | The shell commands that must all pass before work is merged, in named sets. A command runs as one shell line from the task's folder (`cd web && npm test` is one command). Each may run `test_minutes`; the whole check and merge may take `test_minutes` per command (counting every command of every set, each once) plus 5, not counting time waiting in the merge queue (one task at a time per repo, across all tasks and sessions, oldest first, takes its turn; tasks in different repos merge side by side: catch up with the target branch, run the tests, merge; the queue is kept in `.symcc/merge-line.json`). A merge turn that runs over is one normal failed try, using one of the `auto_retries`. A set runs when the task changed at least one file that matches an entry of its `when` (the same patterns as a task's files: a folder like `site/`, a file like `README.md`, or a glob like `src/**/*.ts`); a set with no `when` always runs, before every merge. The sets that match run in their order; a command listed twice runs once; the first failure fails the try like a failing test. A change that matches no set runs only the sets with no `when`. A project can have its own sets (`project` + `test_sets`), which replace the board's. With test sets, each try on the task page gets a line like `tests: always ✓ · site ✓ · node (skipped: no hosts/ file changed)` (✓ passed, ✗ failed, a skipped set says why; "not run again: this exact code already passed" when the same code already passed), and a **Tests** row shows it for the latest try (`try 2: site ✓`); with one set that has no `when`, or none, neither shows (see [Which test sets ran](tasks.md#which-test-sets-ran)) |
| `test_minutes` | 10 | 1–120 (whole minutes) | How long each test command may run before it fails: 1-120 minutes. A test command that runs out of time fails like a failing test: a new worker try starts with the output, using one of the `auto_retries`. On Claude Code, a limit over 10 minutes runs the command through `$.process.spawn` (`$.process.run` stops at 10 minutes whatever the limit), so all of 1-120 applies on every host |
| `max_parallel` | 3 | 1–8 | How many agents (workers and checkers) run at once: 1-8. A worker that carries on after the owner answers its question may go over this limit. |
| `max_minutes` | 45 | 5–600 | How long a worker runs before symcc asks you for more time: 5-600 minutes. A worker running longer keeps working while you are asked "Give it more time?" (+30 min, +60 min or Stop it). Stop it, or no answer by twice the limit, lets the worker write down and hand back what it has (about 3 min), then stops it; the task fails with its work kept in its folder, branch and report, so a retry continues from there |
| `auto_retries` | 2 | 0–10 | How many new tries a task gets on its own after failing tests or a passing API error: 0-10. A task is marked failed after them |
| `archive_days` | 14 | 0–3650 (0 = never) | Done and dropped tasks older than this move to the archive: 0-3650 days (0 = never). They move from `board.json` to `.symcc/archive.json` |
| `open_on_start` | on | on / off | Whether the board panel opens when a session starts. |
| `notify` | `sound 2` where this computer can play sounds, else `voice` where it can only speak, else `off` | `voice` / `sound 1` / `sound 2` / `sound 3` / `sound 4` / `sound 5` / `sound 6` / `sound 7` / `off` | What plays when a task is merged or a worker asks you something. `voice` says "symcc: T-3 done" / "symcc: T-5 needs you" out loud (the project folder's name first); `sound N` plays a short chime from sound set N, so you can tell which project chimed (on macOS `sound 1`: `Glass` and `Ping`, `sound 2`: `Hero` and `Pop`, `sound 3`: `Submarine` and `Funk`, `sound 4`: `Bottle` and `Tink`, `sound 5`: `Purr` and `Sosumi`, `sound 6`: `Blow` and `Morse`, `sound 7`: `Frog` and `Basso`; the second sound is for a waiting question). Picking a sound plays its chime. Only choices this computer can play can be picked (see below) |
| `tests_with_changes` | `ask` | `off` / `ask` / `review` | What happens to a change task that edits code but no test file. A test file is in a `test/`, `tests/`, `__tests__/`, `spec/`, `e2e/` or `cypress/` folder or a folder ending in `.Test` / `.Tests`, or has `test` or `spec` as a name part split by `.`, `_` or `-` (`a.test.ts`, `a_test.py`, `test_a.py`, `a-test.ts`), a `.cy.` or `e2e` name part (`a.cy.ts`, `login.e2e.ts`), or a CamelCase name ending in `Test` or `Tests` (`FooTest.java`, `FooTests.cs`, `LoginUITests.swift`); a name that only contains those letters (`latest.ts`, `run-tests.sh`, all-capital `LATEST.ts`) is not a test. `ask`: it still merges and the lead is told "T-3 changed code but no test". `review`: it waits for your review instead of merging. `off`: not checked. A change to docs only is never flagged (docs are `.md`/`.mdx` files, README / CHANGELOG / LICENSE-style names (no extension or a text one), images, video, audio, fonts and subtitles anywhere, and non-code files under `docs/`; code under `docs/` (`docs/build.ts`) or with a docs-style name (`Notice.tsx`) is code) |
| `checker` | `off` | `off` / `on` | Whether a fresh checker tries to break each change (not docs-only). It runs after the prep step (commit, scope and secret check) and before the change joins the merge queue; the tests run once in the queue, after it. Problems go back to the worker as a retry (one of the `auto_retries`), with no test run for that try. After 2 send-backs the task waits instead: for you in mode review (Merge as is, Keep fixing or Drop); in mode auto for the lead, who answers Keep fixing or hands it to you. See [the checker](tasks.md#the-checker) |
| `container` | `off` | a container image name, or `off` | Runs every worker, checker and scout, and every merge test command, in a container of this image that sees only its own folder (see [Run agents in containers](running-on-its-own.md#run-agents-in-containers)). Agents and merge tests run in containers on every host. `off` or an empty value turns it off. |
| `mode` | `auto` | `paused` / `review` / `auto` | Whether work runs, and whether finished work merges on its own or waits for you. See Modes above |
| `enabled` | on | on / off | Whether symcc works at all in this project; the same as `/symcc-enable` and `/symcc-disable` |

### Projects

A project is a repo at any path on disk, stored in the board's project table (name → path). A board inside one repo has
none. The Settings page lists each as `name → path` with its test sets.

| Where | What |
|---|---|
| Task field `project` | The project's name; missing = no project. Set by the lead's `add` and `change` (`change` with `project: ""` clears it). A name that is not in the table is refused and the answer lists the projects. |
| Board field `projects` | The table by project name: `path` (the repo's real path) and optional `test_sets` (the project's own test sets). Settings tool: `path: "~/code/client"` alone adds it under its folder name (cleaned: lowercase, other characters become `-`), `project: "client", path: "~/code/client"` under a name you pick, and `test_sets: [...]` may come in the same call; the lead asks you once first ("Add it as project client, tests `npm test`?"). A name another repo has is refused with a `<parent folder>-<name>` suggestion (e.g. `work-client`); a path already added answers with its name, not an error. `project` + `path` on an existing name moves it (only while none of its open tasks has a copy or branch); `project: "client", remove: true` removes it (refused while open tasks use it); `project: "client", test_sets: [...]` sets the project's own test sets, `[]` clears them. A task of a project runs only that project's own test sets, never the board's (a project with none runs no test, and the banner and Settings warn "client: no test command"); the board's `test_sets` are for tasks with no project. An old board's `test_commands` (the board's or a project's) is turned into a first set named `always` with no `when` the next time the board is read. A path must be a repo's top folder with commits, outside any `.symcc/` folder. |
| Rows and pages | `[client] title` in the terminal, VS Code and OpenCode lists and task pages, in the chat text, and on `board.html`. Nothing shows for a task with no project. |

Git, merges and tests run in the task's project repo. Worker copies live under the board folder
(`<board>/.symcc/worktrees/T-n`), as worktrees of that repo.

### What `notify` uses on each system

symcc looks once per session for these programs (it only checks they exist, it plays
nothing). A choice whose program is missing can't be turned on, and the answer says what to
install. If the board was set on another computer and its choice can't play here, you are
told once and nothing plays; the setting is kept. Only the session driving the board plays
on the computer itself. An open [web board](clients.md#7-the-web-board-in-your-phones-browser) plays the same notice in its browser too (also on a phone):
`voice` with the browser's own speech, `sound N` with short tones it makes, one for done and one for needs you, per
set. It starts after the first tap or click on the page and plays only while the page is on screen (not in a
hidden tab or on a locked phone; nothing is kept for later), and **Sound on this device: off** in its ⋯ menu or
Settings mutes that browser.

| System | `sound` | `voice` |
|---|---|---|
| macOS | `afplay` with the built-in `Glass` sound (`Ping` when a question waits) | `say` |
| Linux | `paplay` with the freedesktop `complete` / `bell` sounds, `canberra-gtk-play`, or `aplay` with a `.wav` sound | `spd-say` (speech-dispatcher), `espeak-ng` or `espeak` |
| Windows | PowerShell's system sounds (`Asterisk`, `Exclamation` when a question waits) | PowerShell's built-in speech (System.Speech) |

## Scouts and task statuses

A scout is one Markdown file in `.symcc/scouts/`: how often it runs at the top, its
instructions below. Every board also has the built-in scouts `org-mem-review` (every day) and
`org-reflection` (every 2 days), from the plugin's `src/scouts/`; a file of yours with the same
name replaces one (see [built-in scouts](scouts.md#built-in-scouts)). `every_minutes: 0` (or a value that is not a whole number) means it
runs only on demand. An optional `cron:` line (five fields, local time, e.g.
`0 9 * * 1-5`) runs it at set times, alone or with `every_minutes` as the gap since its last
run. See [scouts](scouts.md#running-at-set-times-cron). A task is `todo`, `doing`,
`waiting` (for your answer: you hear "symcc: T-5 needs you"), `review`, `paused`, `failed`,
`done` (merged, final), `dropped` (never runs on its own; Retry brings it back) or
`backlog` (parked until you move it to todo). See
[a task's life](how-it-works.md#a-tasks-life).

Each task merges into the branch you were on when you asked for it (tell the lead "merge T-3
into `develop`" to move one task). More tips: [good to know](troubleshooting.md#good-to-know).

## For developers

The code is split into modules: [`src/engine/core/`](../../src/engine/core/) (the board as plain data, easy
to test), [`src/engine/app/`](../../src/engine/app/) (what symcc does, with no Claude Code in it),
[`src/hosts/claude/`](../../src/hosts/claude/) and [`src/hosts/claude/ui/`](../../src/hosts/claude/ui/) (everything
that talks to Claude Code, and the panel), and [`hooks/register.tsx`](../../hooks/register.tsx) (only
the wiring), with tests in [`src/tests/`](../../src/tests/). See the
[code map](../../docs/architecture.md#for-developers-where-the-code-is) for more, and for
[renaming the plugin](../../docs/architecture.md#renaming-the-plugin).
