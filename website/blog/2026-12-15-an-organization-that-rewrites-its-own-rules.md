# An organization that rewrites its own rules

*symcc notices its own repeated failures, proposes a change to its own rules, waits for a person's yes, and then checks whether the change worked. Here is that loop in real use: the general checklist went from empty to two lines in two days.*

## The idea

An [agent organization](2026-11-29-what-is-an-agent-organization.md) can learn the way a team does. It sees the same mistake many times, writes a rule, and checks if the rule helped.

In symcc, three parts do this:

1. **Scouts that read the organization's own history.** org-reflection, org-mem-review, gaps-bot and test-gaps read past tasks, reports and checker send-backs (a send-back is when the checker returns work to the worker), and find the gaps ([Scouts](../guide/scouts.md)).
2. **The lead decides.** It skips most suggestions and makes tasks from the rest.
3. **You approve** anything that changes how agents work. The next scout run then checks the prediction.

The organization proposes, a person approves, and the next run checks. You stay in the loop at the one point that matters: what the rules say.

Two earlier posts set this up. [Checklists that get better](2026-12-07-checklists-that-get-better.md) explains the editable part: each role's checklist, `roles/<name>.md`, with your own copies in `.symcc/roles/`. An agent suggests one line, you say Apply or Skip, and git keeps every change. [symcc fixes its own organization](2026-12-08-symcc-fixes-its-own-organization.md) explains the org-reflection scout, which proposes a change with a prediction and a way to check it. [Toward a self-improving software factory](2026-12-10-toward-a-self-improving-software-factory.md) describes the bigger aim: a loop that does the work, and a second loop that improves how the work is done. This post shows what happened once that second loop ran for real.

## From an empty checklist to two lines

On Dec 7 the general role's checklist was empty ([roles/general.md](../../src/roles/general.md) still has only its description). The general role does most tasks. Both lines below came from the org-reflection scout, not from one task's worker. The scout reads many tasks across a time window. Each line needed your Apply.

### Line 1: tests that pass once, then break other merges

On Dec 13, the scout's 8th run found that in 6 days about 20 tries were lost to new tests. Each passed once in its own task's merge, then failed other tasks' merges. The cause was timing, or what the folder contained. For example, T-1646's test imported `hosts/vscode` and broke the type check for 5 tries. T-1650's test had a race (two things running at once in an order the test did not expect) that cost 4 tries.

The tester's checklist already said "tests must not be flaky" ([roles/tester.md](../../src/roles/tester.md)). But these were general-role tasks, and the general checklist was empty. So you applied:

> If you add or change a test, run it 5 copies at once before handing back; if any copy fails, it isn't done.

The next day the scout checked. 10 of the 12 latest worker reports mentioned running copies. In the next 14 tasks, 0 tries were lost to a test another task had just added. That is early: the scout's target was 60 merges, and only 13 had happened.

### Line 1, replaced: a test must fail without the fix

The same Dec 14 run found a new gap. 7 of 66 checker send-backs since Dec 4 said "the new test passes even without the fix". In T-1691, the worker ran 5 copies and all passed, but it never ran the test on the old code. The checker showed it passed on main too. That rule was only in the checker's checklist ("Check that a new test would fail without the change", [roles/checker.md](../../src/roles/checker.md)).

Line 1 was replaced, not joined by a new line:

> If you add or change a test, show it fails on main's code and passes with yours, and run it 5 copies at once; if either fails, it isn't done.

The matching organizational-memory note (org-mem, the shared notes every agent reads) was then removed. The rule now lives in one place, and a note slot is free.

### Line 2: try what happens after something goes wrong

Also on Dec 14: 5 of 16 recent send-backs, and 4 follow-up tasks made within a day of a merge, were about what happens after a failure: an error, a stop, bad input, or the process exiting.

- T-1679: a null input line killed the MCP server.
- T-1680: the process exited before the news line was written.
- T-1683: history was broken after the round-cap error.
- T-1689: a retry lost the person's message.
- T-1690: bad options were accepted.

You applied a second line:

> Try your change once after it fails, is stopped, gets bad input or the process exits, and check the next call after that still works.

## What the scout will check

Each line came with a prediction:

- "Passes without the fix" send-backs drop from 7 of 66 to 1 or fewer in the next 40.
- Failure-path send-backs drop from 5 of 16 to 2 or fewer.

To be plain: neither is proven yet. If the numbers don't move, the line was the wrong fix, and it goes.

## What goes where, and what was skipped

- A fact about one project goes to org-mem. A how-to for any task goes to the role's checklist.
- The lead skips most suggestions.
- One Dec 14 suggestion was not a checklist line at all. Checkers wrote `git -C $W`, which the guard refuses. The org-mem note was fixed to say: write the folder out.

## Short on purpose

The general checklist has 2 lines. One was replaced rather than added. A checklist is refused past 15 non-blank lines ([hooks/core/roles.ts](../../src/engine/core/roles.ts)), so each new line has to earn its place.

## Other ways symcc improved itself

The checklist is one place. The same loop shows up elsewhere:

- **Notes get replaced when a better one appears.** Org-mem is curated from agent suggestions. The `git -C $W` note was rewritten after checkers kept being refused. A host-tests note was fixed when the org-mem-review scout found it was wrong for the VS Code host. "Await the log writes before exit" was added after that mistake cost T-1680 three tries.
- **Fix tasks come from patterns, not single failures.** One flaky scope test kept failing other tasks' merges (4 tasks since Dec 7). Instead of retrying each, the lead made one fix task, T-1686.
- **The process itself changes from evidence.** Workers sat about 95 minutes on one tool call that never answered: 4 tries, about 5.8 hours, and 4 useless "more time?" questions to you. T-1697 now ends such a try after 20 minutes and retries it.

In each case the organization found the pattern, a decision was made once, and the next runs show whether it held.
