# Scouts: agents that look for work on a schedule, and why they can't change your code

*A scout is a short Markdown file that wakes up on a timer, looks for one kind of problem, and tells the lead what it found. It can read, run tests and search the web. It can't edit your code.*

## Work nobody asked for

Some useful work is work nobody asked for yet: a bug in last night's commit, a key that slipped into git, docs that disagree with the code. symcc's answer is the scout. A scout is one Markdown file in `.symcc/scouts/`. The lines at the top (the front matter) say when it runs, and maybe which model it uses. The rest is its instructions:

```markdown
---
every_minutes: 30
model: sonnet
---
Look for risky code that has no tests. Point at file:line and say what could go wrong.
```

A scout can read files, run shell commands such as your tests, and search the web. Its report goes to the lead.

## When it runs

There are three ways to set the time:

- **`every_minutes` alone:** it runs every so many minutes. With no line at all, it runs every hour.
- **`cron` alone:** it runs at set times. A cron line has five fields (minute, hour, day of month, month, day of week) in your machine's time zone. `cron: 0 9 * * 1-5` means weekdays at 9:00.
- **Both:** the cron times become a window. The scout runs at a cron time only if at least `every_minutes` minutes have passed since its last run.

`every_minutes: 0` means on demand only: it runs only when you press "run now" or type `/symcc-scout <name>`.

A typo is safe: a bad `every_minutes` (like `-5`) or a bad cron makes the scout run only on demand, with a warning. After a restart, a scout that missed a cron time runs once, not once per missed time.

## Read-only on purpose

A scout runs in your own project folder, not in a copy. So symcc blocks it from changing things:

- It has no edit tools, and an edit that gets there anyway is refused.
- Any git command that changes something (commit, checkout, reset, push and so on) is refused. Read-only git, like `git log` and `git diff`, is fine.
- Its board tools only read. Adding, changing or dropping a task is refused with "scouts can only read the board".

One honest limit: the git check reads the command's text and is a best effort, not a sandbox. Other shell writes (like `rm`) are only forbidden in its prompt.

So a finding is just a note to the lead. With each report, symcc reminds the lead that "a scout's finding is a rough idea, not a ready task": write it properly (the files it may change, a "Done when" line that names the test, the role), or put it in the backlog. The `scout_findings` setting set to `backlog` sends every task made from a finding to the backlog until you move it. One scout can choose for itself with a `findings: backlog` (or `findings: auto`) line.

![A scout wakes on a timer and reports to the lead, which writes the finding as a board task or puts it in the backlog; a worker does the task in its own worktree, the checker and your tests check it, and only then is it merged into your code, because the scout itself can't edit your code.](scout-to-merge.svg)

## Start with the examples

A new project gets 13 example scouts from `examples/scouts/`, all paused: they never run on their timer until you resume one. Some of them:

- `bugs`, `secrets` and `recent-changes`: every 4 hours.
- `deps` (new versions and security notices): once a day.
- `docs-check` (docs that disagree with the code): every 2 days.

To try one, press `r` (run now) on its page, or run `/symcc-scout <name>`. It runs once and stays paused. If the report is useful, press `p` or run `/symcc-scout <name> resume`.

## How scouts compare

Other tools run agents on a schedule too. From [Cursor Automations](https://cursor.com/docs/cloud-agent/automations) and [Claude Code scheduled tasks](https://code.claude.com/docs/en/scheduled-tasks):

| | Cursor Automations | Claude Code scheduled tasks | symcc scouts |
|---|---|---|---|
| Where it runs | Cloud agents | `/loop`: your session. Desktop tasks: your machine. Cloud tasks: Anthropic's cloud | Your local project |
| Runs with your machine off? | Yes | Cloud tasks: yes. `/loop`: no | No, only while symcc runs |
| Event triggers | Yes: PR opened, push, Slack, webhooks, Linear and more | `/loop` doesn't; the page points to Channels and cloud tasks for events | No |
| Can change code | Yes, can open pull requests | Yes, whatever the session may do | No. Read-only |
| Where results go | PRs, comments, Slack | The session | The lead, then the board, then checker, tests and merge |

The others are better at running with your laptop closed, reacting to events, and (Cursor) opening a pull request by itself. symcc differs in that nothing a scout finds reaches your code directly: a finding becomes a board task, done by a worker and checked, tested and merged like any other.

## Writing a scout that earns its tokens

`examples/scouts/bugs.md` is a good model:

- **One topic.** "Find real bugs", not "review everything".
- **Proof for every finding.** A file:line with one sentence, or a read-only command and its output.
- **At most 3 findings**, the most important first.
- **Say `NOTHING` when there is nothing.** A `NOTHING` report sends no message to the lead.

## What scouts are, and what they are not

Scouts are the autonomy part of the agent organization: the team notices work on its own. But noticing is all they do. The lead decides what becomes a task, and the pipeline guards the merge.

What's missing, plainly: no event triggers, no cloud runs, and nothing runs while symcc is closed.

All the details are in [Scouts](../guide/scouts.md).
