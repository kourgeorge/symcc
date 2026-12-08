# symcc fixes its own organization, not just its code

*Most scouts look for bugs in the code. One looks at how symcc's organization works and proposes changes to it. You choose which ones to try, and the next runs measure them.*

## Two levels of problems

symcc is an [agent organization](2026-11-29-what-is-an-agent-organization.md). A lead plans, workers build, a checker tries to break each change, and scouts look for work on a timer ([Scouts](../scouts.md)).

Most scouts look at the code. This morning, test-gaps and gaps-bot found real bugs, which became T-1546 to T-1550:

- a log cache that almost never hit;
- pausing a waiting task deleted its question;
- submodule advice that edited your git config;
- a guard that refused harmless merges;
- help text that still described old git rules.

Those fix the code. Other problems live in how the agents work together, and show up only as a pattern across many tasks. A different scout looks for those.

![Two lanes. On the code level, the code scouts test-gaps and gaps-bot find bugs that become the tasks T-1546 to T-1550, which fix the code. On the organization level, the org-reflection scout reads the task history and reports hypotheses, and after your yes they change how the organization works: the checker back on Opus, the version-reminder scout every 3 hours.](two-levels.svg)

## A scout that reads the organization

The org-reflection scout runs once a day. It changes nothing; it only reads:

- the task history: statuses, tries, timelines, tokens and checker verdicts;
- the reports of workers, checkers and scouts, its own earlier ones too;
- an evidence log: guard refusals, checker verdicts, merge outcomes, file requests and questions;
- what agents are told: org-mem (the shared notes every agent reads), role checklists, and prompt templates like [prompts/checker.ts](../../prompts/checker.ts).

It reports at most 5 hypotheses, each in six parts:

- **Pattern:** one plain sentence.
- **Evidence:** counts, task ids, and counterexamples (tasks where it did not hold).
- **Why:** its best guess.
- **Change to test it:** the smallest one: an org-mem note, a checklist line, a prompt edit, a setting, a scout change or a code task. One general rule, never one per language or file type. A prompt or role change waits for your yes.
- **Prediction:** a number, how far it should move, over how many tasks.
- **How to check:** which file and field counts it.

A hypothesis needs evidence from at least 3 tasks. The scout also checks its earlier hypotheses, and keeps a list of rejected ones so they aren't proposed again.

Its instructions sum it up: evidence → hypothesis → change → measured result. "Reflection text alone is not learning."

![The org-reflection loop as a circle of four steps: evidence from tasks, reports and the evidence log; a hypothesis with a pattern and a prediction; a change to a role, a scout or a setting, only after your yes; and a measure, where the next runs check the number, before the loop starts again. In the middle, the org-reflection scout, which reads only and changes nothing.](org-loop.svg)

## This morning's run

The window was the 58 tasks that ended since the day before: 49 done, 9 dropped, 98 tries.

### 1. A lighter checker lets holes through

Since the checker moved to a lighter model, Sonnet, holes are found after the merge instead of before it. The scout counted merged bug and feature tasks that got a scout's bug-fix task within 48 hours:

| When | Checker | Got a follow-up fix |
|---|---|---|
| Nov 25-28 | Opus | 14 of 127 (11%) |
| Dec 4 to now | Sonnet | 20 of 59 (34%) |

The bug scouts' own instructions did not change in between.

One example. T-1519 added a cache for the lead's log files. Its checker read the diff and wrote that "the cache is reused" between calls. It wasn't: symcc made a new host object for every hook event, so the cache almost never hit. T-1546 fixed exactly that, and merged the same morning.

An Opus check used about 6,700 output tokens and 157 seconds; a Sonnet check about 1,600 and 38. 34 of the 61 checker reports in the window said they ran no probe (a small throwaway script that tries the change for real).

Against it, the scout listed:

- 8 of the 20 follow-ups were on the git guard, a hard area. Without them the rate is 24%, still twice the Opus rate.
- Checkers that probed didn't clearly do better: 6 of 23 of their tasks got a follow-up, against 6 of 50 for checkers that only read.

The change: remove the `model: sonnet` line from the checker role for the next ~30 bug and feature tasks ([one `model:` line per role](2026-12-04-a-model-for-each-job.md)). The checker then runs on Opus again, as it did until Nov 29. The extra cost is about 25M tokens; the follow-up fixes since Dec 4 cost about 40M tokens and 26 tries.

The prediction: the follow-up share falls from 34% to under 15%, and send-backs rise from about 10% to at least 20%. If the share stays above 25%, the kind of work explains it, not the checker, and Sonnet can stay.

### 2. Rule fixes reach the agents half a day late

symcc often fixes its own rules: a prompt line, a guard, a role. But a merged fix goes live only with a release, a plugin update and a reload. Until then, agents follow the old rules. The scout measured that gap at 12 to 15 hours.

In one day, 12 tries stopped on a git-guard rule ([hooks/core/git-guard.ts](../../hooks/core/git-guard.ts)) that was already fixed on main. Each one waited for a person to answer it; the waits ran from 13 seconds to 7 hours. Even the release task lost 2 tries to the rule its own release removed.

The change: the version-reminder scout runs every 3 hours instead of once a day. It also names merged prompt, guard and role fixes that aren't live yet, with the refusals they caused since.

The prediction: the median time from a merged rule fix to the first agent that gets it falls from about 14 hours to under 4. Tries ended by an already-fixed refusal fall from 12 a day to under 3.

### 3. The one the lead turned down

1 in 5 file requests (9 of 44 since Nov 21) was a worker asking for a host's test file outside `tests/`, like `hosts/node/tests/node-host.spec.ts`. The scout proposed that test files always be allowed.

The lead did not take it. That would be a special rule for one file type, and rules like that had already been turned down. The scout's own instructions say the same. So the lead kept that decision and changed its own habit instead: it now lists the host test folders in a task's files up front.

The lead is not a rubber stamp. Your earlier decisions stand: good numbers don't overrule them.

## You decide

The scout proposes, the lead asks you, and you choose. Hypotheses 1 and 2 need your yes. The lead asks with two pop-ups:

```
Try the checker on Opus for the next ~30 bug/feature tasks?
  1. Yes, try Opus
  2. No, keep Sonnet
```

```
Make the version-reminder scout run every 3 hours … name merged
prompt/guard fixes that aren't live yet?
  1. Yes, every 3 hours
  2. Yes, but keep daily
  3. No
```

Here the answers were "Yes, try Opus" and "Yes, every 3 hours".

The lead then made the changes with symcc's own tools. It removed the checker's model line with the roles tool, which commits each change with a reason, so git keeps the history ([Checklists that get better](2026-12-07-checklists-that-get-better.md)). It edited the version-reminder scout with the scouts tool.

Nothing changes without your yes. The scout itself changes nothing.

## Checking its own earlier guesses

The same report looked back at earlier hypotheses:

- One about a lighter checker had a partly wrong premise: the model changed on Nov 29, not Dec 4. The scout said so, and hypothesis 1 replaced it.
- One about tests failing for reasons unrelated to the task had too little data.
- One led to a change: T-1502 asks workers to check each "Done when" item before handing back ([prompts/change.ts](../../prompts/change.ts)). It had been live only a few hours, so there was not enough data yet.

Being wrong is part of the loop. A wrong guess is named and goes on the rejected list, like "checkers that probe prevent follow-ups".

## What happens next

The result isn't in yet. The next runs will count follow-ups over the next ~30 bug and feature tasks, and how long a merged rule fix takes to reach the agents.

Either hypothesis may be wrong. If follow-ups stay high with Opus, the checker wasn't the cause, Sonnet comes back, and the guess joins the rejected list. That is an answer too.

So symcc works on two levels. The code scouts find what to fix in the code. Org-reflection finds what to fix in how the organization works, one measured change at a time.
