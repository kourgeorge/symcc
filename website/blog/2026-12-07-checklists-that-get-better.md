# Checklists that get better: an agent suggests one line, you approve, git keeps every change

*symcc's prompts can now get better with use, through each role's checklist. An agent suggests one line, you say Apply or Skip, and git keeps every change.*

## Prompts that get better with use

An organization learns when its instructions can change. In symcc they change one line at a time: an agent suggests the line, you approve it, and git keeps every change.

A design task read symcc's fixed prompt files line by line ([the design note](../../docs/research/design-editable-agent-playbooks-so-symcc-s-prompts-can-evolv.md)). Nearly every sentence in them is something symcc reads back or enforces. The "how to work well" text was already somewhere else: in each role's checklist, `roles/<name>.md`, with your own copies in `.symcc/roles/`. So the checklist became the editable part. No new kind of file was added.

The general role did about 69% of tasks (953 of 1,380, see [Built with symcc](../guide/built-with-symcc.md)), and its checklist was empty then ([roles/general.md](../../src/roles/general.md)). It now has two lines from real use: see [An organization that rewrites its own rules](2026-12-15-an-organization-that-rewrites-its-own-rules.md).

## One rule for what stays fixed

A sentence stays fixed if symcc reads it back, enforces it, or says what symcc itself does (it commits, runs the tests, merges). Everything else goes in the checklist.

T-1497 applied this rule to the checker. Its how-to lines, like "hunt for edge cases" and "no style wishes", moved into [roles/checker.md](../../src/roles/checker.md). One line moved the other way. The bar for sending work back ("only if the change made things worse than main") now sits in the fixed [prompts/checker.ts](../../src/prompts/checker.ts), because code reads it: an answer that says "worse than main: none" counts as OK ([hooks/core/checker.ts](../../src/engine/core/checker.ts)).

## An agent suggests, you approve

After a task, symcc already asks each worker and checker for notes for org-mem (organizational memory, the shared notes every agent reads). Now an agent may also suggest one edit to its role's checklist, in one of these shapes ([hooks/core/org-mem.ts](../../src/engine/core/org-mem.ts)):

    checklist <role>: add "<line>"
    checklist <role>: replace "<old line>" with "<new line>"
    checklist <role>: remove "<line>"

The lead skips most of them. For one worth keeping, it asks you: Apply or Skip. It asks one at a time, and names the role, the line before and after, and the task that suggested it and why ([hooks/app/manual.ts](../../src/engine/app/manual.ts)).

![A role's checklist gets better in a loop of four steps. An agent suggests one line to add, replace or remove; the lead skips most and asks you about one worth keeping; you choose Apply or Skip, one at a time; and an applied edit becomes one commit in .symcc/roles. Then every prompt for that role reads the new checklist. A checklist has at most 15 non-blank lines, and git -C .symcc/roles log shows every change.](checklist-loop.svg)

Why one line at a time? Because whole rewrites wear away detail. The ACE paper calls this "context collapse, where iterative rewriting erodes details over time", and keeps knowledge with "structured, incremental updates" ([arXiv 2510.04618](https://arxiv.org/abs/2510.04618)).

## Every edit is a commit

`.symcc/` is git-ignored, so your role files had no history. Since T-1496, `.symcc/roles` and `.symcc/kinds` are each their own small git repo. Every change is one commit by symcc ([hooks/app/git.ts](../../src/engine/app/git.ts)). To see the history:

    git -C .symcc/roles log

A message looks like `role tester: edit (from T-123: workers forgot the OpenCode side)`. If a commit fails, the edit still stands, and you are told once. To undo an edit, ask the lead to put the old line back, or reset the role to the built-in one.

## Short on purpose

Adding a role, or editing its checklist, is refused past 15 non-blank lines, with "replace or merge lines instead of adding" ([hooks/core/roles.ts](../../src/engine/core/roles.ts)). A longer file you wrote by hand still loads (T-1498).

To be plain: 15 is a judgment call, not a measured number. Our guess is that long lists get followed less.

## How others do it

| Tool | Who writes | Who approves | Where it is kept | Checked or expires? |
|---|---|---|---|---|
| Claude Code auto memory | Claude | nobody | `~/.claude/projects/<project>/memory/`, on one machine | no; stays until edited |
| Claude Code subagent memory (`memory: project`) | the subagent | nobody | `.claude/agent-memory/<name>/` in the repo, shared through git | no |
| Copilot Memory | Copilot | sometimes you (the app and CLI can ask) | GitHub, one repository | checks its citations against the code; expires after 90 days |
| Cursor | you (Memories were removed in 2.1; use Rules) | you | Rules files | no |
| symcc | the agent suggests one line | you, each time | `.symcc/roles/`, a git repo on one machine | no |

Sources: [Claude Code memory](https://code.claude.com/docs/en/memory), [subagents](https://code.claude.com/docs/en/sub-agents), [Copilot Memory](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory), [Cursor staff on the forum](https://forum.cursor.com/t/are-my-memories-gone/144057).

Where others do better:

- **Copilot checks and expires.** It checks a memory against the code before using it, and old ones expire. symcc does neither.
- **Claude Code's project memory travels.** A subagent's project memory sits in the repo, so git can take it to every machine. symcc's history stays on one machine.
- **Claude Code needs no effort.** It saves notes "without manual effort". symcc asks you a question each time.

## Why not skills?

Skills are not "Claude Code only" any more. [OpenCode](https://opencode.ai/docs/skills), [Cursor](https://cursor.com/changelog/2-4) and [Copilot](https://docs.github.com/en/copilot/concepts/customizations/agent-skills) read Agent Skills too.

The reason that still holds: a skill loads only "when a task matches a skill's description" ([agentskills.io](https://agentskills.io/home)). A checklist goes into every prompt for that role. A role can still list skills.

## What isn't built yet

symcc can't tell yet whether an edit helped. That needs a checklist version on each try, and stats per version (steps 5 and 6 of the design). Neither is built.

From 9 November to 2 December, symcc did about 50 change tasks a day, and 55.1% passed on the first try. To see a 10-point change in that rate, each version needs about 375 tasks. That is textbook math, and tasks aren't random, so the real number is likely higher.
