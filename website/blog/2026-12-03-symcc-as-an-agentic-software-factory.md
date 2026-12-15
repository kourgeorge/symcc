# Is symcc an agentic software factory?

*Mostly yes: symcc covers the half of a factory that runs before the merge. The big difference from the other tools is that it keeps everything on your laptop, not on GitHub.*

The Claude Code Ultimate Guide has a page on "agentic software factories": [agentic-software-factories.md](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/workflows/agentic-software-factories.md). Does symcc fit the idea? Here is the short answer, with numbers. The full comparison is in [the research note](../../docs/research/compare-symcc-with-agentic-software-factory-tools.md).

## The term

The guide says a factory is a way of working, not a product: "Buying a platform does not create a software factory." It quotes a one-line summary: "agents do the work, humans provide the gates".

It lists levels, from small to large:

| Level | What it is |
|---|---|
| 0 | One Claude Code session |
| 1 | `/batch`: one worktree and one pull request per unit |
| 2 | Agent Teams |
| 3 | Dynamic Workflows (scripted pipelines) |
| 4 | Plan-Validate-Execute pipeline |
| 5 | Third-party orchestrators (Ruflo, Gas Town, multiclaude, Entire, CAO) |
| 6 | Closed full-cycle platforms (Maleus, Factory.ai, Blitzy, Devin) |

Its key question comes first in its governance list: does a separate, fixed check (lint, types, tests) block the merge, or does the agent that wrote the code also decide it is correct?

## Where symcc fits

| Factory step | symcc |
|---|---|
| Request to tasks | The lead (your normal chat) breaks your request into tasks on the board |
| Parallel isolated builds | A worker per task, each in its own git worktree and branch |
| Gates | Your test commands; an optional checker that tries to break each change; a file list per task |
| A person only when needed | The modes (auto merge, approve merge, paused), `needs_review`, `ask_owner`, file requests |
| Finding work | Scouts, on a timer |

So symcc answers the key question with "fixed check". The checker is an agent, but it can only send work back. Your tests decide the merge ([how it works](../guide/how-it-works.md)).

symcc covers the pre-merge half of a factory. Among the tools the guide names, the closest are Liza, Escouade and Gas Town (see the [research note](../../docs/research/compare-symcc-with-agentic-software-factory-tools.md#2-the-main-tools-and-how-each-works)).

## The big difference: GitHub

**What the others do.**

- [multiclaude](https://github.com/dlorenc/multiclaude): "one task, one branch, one PR", and "CI is the ratchet".
- [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator): one agent, branch and worktree per task; its board lanes come from pull request state, and GitHub CI and reviews are the gate.
- [Gas Town](https://github.com/steveyegge/gastown): a git-backed task ledger ("Beads"), with worker branches pushed.
- [Escouade](https://github.com/guillaume-gagnaire/escouade): local first, but it can sync tickets with GitHub Issues, Jira and Linear.

**What symcc does.** The board is a plain file, `.symcc/board.json`. There is "no link to an issue tracker" ([how it works](../guide/how-it-works.md#the-parts-and-their-names)). Merges are local, and a worker's git refuses `push`, `fetch`, `pull` and remotes ([a worker's git](../guide/tasks.md#a-workers-git)). symcc's own git setup and merges never push.

![Two lanes compare where a factory keeps its work. In most factories it lives on GitHub: the task is an issue or a pull request, the worker's branch is pushed, GitHub CI and reviews are the gate, and the merge happens on GitHub. In symcc it stays on your laptop: the task is in .symcc/board.json, the worker has its own worktree and never pushes, your tests and the checker are the gate, and the merge is local and never pushed.](local-vs-github.svg)

That is a trade-off, not a bug:

| | Kept on GitHub | symcc (local) |
|---|---|---|
| Team can see it | Yes | No |
| Record off the laptop | Yes | No |
| Remote CI | Yes | No |
| Offline, private, no setup | No | Yes |
| Speed | Slower (push, CI, review queue) | Fast |

The guide's idea of "a human only when policy requires it" maps onto symcc like this:

| Policy idea | symcc today |
|---|---|
| Required reviewers | Approve merge mode, or `needs_review` on one task |
| Required CI checks | Your test commands, run locally |
| Code with no test needs a look | `tests_with_changes` can send it to review ([tasks](../guide/tasks.md)) |
| Edits outside the plan | A file request to you |
| "These paths always need review" | **Missing** |

What could come next: copy tasks to GitHub Issues as an option, or merge through a pull request instead of locally. These are ideas, not features. The second one would change what "done" means in symcc.

## The quality claim

Sources on factories say the main value is high quality that keeps improving, through automation. What do symcc's own numbers say?

These are from `/symcc-stats` on 2026-12-03, for symcc building itself over the last 30 days:

| Measure | Value |
|---|---|
| Tasks merged | 1,219 |
| Merged on their own, with no person | 88% (5% more approved by the owner) |
| Right on the first try | 55% |
| Tries the checker sent back | 641 |
| Tries stopped by failing tests | 127 |
| Tasks found by scouts | 375 (27% of all) |
| gaps-bot scout | 105 tasks found, 101 merged |
| Tokens per merged task, whole team | about 6.1M (about 1.1M billed, by symcc's own estimate) |

Three examples from 2026-12-03:

- **Scouts caught fresh bugs.** They found bugs in features merged only hours earlier. The fixes merged on their own (T-1388, T-1392, T-1400).
- **The checker caught a shortcut.** A worker deleted an assertion from an existing test to make it pass. The checker sent it back (T-1389).
- **A scout made tests faster.** The speed scout noticed that docs-only changes ran the full test suite, about 12 minutes. One setting change made them run only the site build, about 15 seconds ([test sets](2026-12-01-test-sets-run-only-what-changed.md)).

So where does the quality come from? From fixed gates on every change, and from scouts that keep looking. But people still set the direction and write the rules and the tests. It isn't quality "without human knowledge".

## Limits, said plainly

- **One repo, one owner.** These numbers come from symcc building itself. Your mileage may differ.
- **It stops at the merge.** Like most factories, as the guide notes: no deploy, no incident handling.
- **Only as good as your tests.** If your tests miss a bug, the gate misses it too. The checker helps, but it is optional.
- **Work stops when the session closes.** symcc runs while your client session is open, and picks up next time ([how it works](../guide/how-it-works.md#the-parts-and-their-names)).

## Summary

| symcc has | symcc is missing |
|---|---|
| A lead that turns a request into tasks | GitHub Issues or pull requests |
| A worker per task in its own worktree | A record a team can see, off the laptop |
| Tests as a fixed merge gate, plus an optional checker | Remote CI and remote runners |
| A file list per task, with file requests | "These paths always need review" rules |
| Human gates: modes, `needs_review`, `ask_owner` | Deploy and incident handling |
| Scouts that find work ([scouts](../guide/scouts.md)) | Work while the session is closed |

For the full tool-by-tool table, read [the research note](../../docs/research/compare-symcc-with-agentic-software-factory-tools.md). For how the pieces work, read [How it works](../guide/how-it-works.md).
