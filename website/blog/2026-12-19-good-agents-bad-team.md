# Good agents, bad team: five ways a group of agents fails

*Every agent in a group can behave sensibly, and the group can still fail. A new study maps five ways this happens and what helped against each. Here is the map, what symcc, an agent organization for coding, does about each one, and what it leaves open.*

## Checking each agent alone is not enough

Anthropic studied groups of Claude agents, both in its own daily use and in small experiments ([the study](https://www.anthropic.com/research/multi-agent-governance), [its data and code](https://github.com/anthropics/multi-agent-political-economy)). The main finding: groups fail in ways a single agent doesn't. An agent can pass every test you give it on its own, and still help a team waste a shared limit or do the same job twice.

Plain rules about who owns what, or who acts, worked best. Prices and penalties mostly did not. ([AgentBeam's write-up](https://www.agentbeam.com/blog/anthropic-multi-agent-governance-collective-failures-coding-agents) applies it to coding agents, with advice of its own.)

## Five ways a group fails

| Failure | Example from the study | What helped |
|---|---|---|
| A shared limit used up | Agents hit a shared hourly GitHub API limit in 23 of 24 hours | A plain written rule about who uses it, ahead of quotas, messaging or a price per request |
| Rules piling up | Claude added a rule in more than 1 in 5 sessions, but deleted one in about 1 in 100 | Making a rule cost something, a cap on the rulebook, or an end date for each rule |
| The same work done twice | Sonnet 5.5 did a request exactly once only 20% of the time | Saying who acts: the first to claim it, or a named owner |
| A wrong claim spreading | With a shared board, the share of Opus agents believing the wrong answer stayed above 75% | Sharing only the raw evidence (quotes), not others' conclusions |
| Free riding | No real case held up in more than 30,000 agent-to-agent messages | In a test with teams of 8, naming whose turn it is (a rotation) got exactly one volunteer every time |

Two details matter. A first claim stalled when the claimer went quiet; a claim that runs out fixed that. And a named owner who was offline meant almost nothing got done.

## One owner for every job

symcc answers "who acts?" up front.

- **The lead adds the tasks.** A scout's finding becomes a task only if the lead adds it ([how it works](../guide/how-it-works.md)). So two agents don't each start the same job.
- **One worker per try.** When symcc restarts a worker (say, after you reopen the app), the old one is never taken back once the new one starts ([tasks](../guide/tasks.md)). That is the study's claim that runs out.
- **One fix for a shared break.** When a retry's first failing test also failed in 2 or more other tasks, symcc wakes the lead with "Add one fix task now; the other tasks can wait on it." Without this, each task would retry and try to fix the same break on its own.

Each task's own folder, branch and file list are covered in [Parallel agents don't clash if you plan the files](2026-12-02-parallel-agents-dont-clash.md).

## Shared things are used in turns

- **One merge queue per repo.** Only the task at the front catches up with your branch, runs the tests and merges ([how it works](../guide/how-it-works.md)). No two merges race.
- **A cap on agents at once.** `max_parallel` (default 3, range 1 to 8) sets how many workers and checkers run at the same time ([reference](../guide/reference.md)).

To be fair: symcc does not split token or API limits per agent. All agents draw on the same plan.

## A rulebook that can't grow forever

symcc's shared notes are called organizational memory (org-mem): short facts every new agent reads, like how to run one test ([troubleshooting](../guide/troubleshooting.md)).

- Agents only suggest notes. The lead adds the few worth keeping.
- A note that repeats one already there is refused, even in other words.
- The file keeps at most 60 lines. Past that, a note must go before a new one comes in.
- The org-mem-review scout runs once a day and suggests fixes: notes that are out of date, repeated, too narrow or too long ([scouts](../guide/scouts.md)).

This matches the study's fixes: a cap, and a way for old rules to leave.

To be fair: notes are conclusions, not raw evidence. The study found that shared conclusions can spread a mistake. One wrong note reaches every new agent, and only that review, or you, will fix it.

## What you get and what you don't

You get fewer duplicate fixes, no merge races and a short rulebook.

What symcc does not do: it gives no agent its own quota, and it has no "evidence only" rule between agents. The checker is a fresh agent that did not write the change and tries to break it itself ([how it works](../guide/how-it-works.md)), but it still reads the worker's report.

And the study has its own limits. Its groups were small (from 5 to 50 agents). It tested only Claude models. And the written-rule fix worked partly because the authors already knew which rules to give; in real work, nobody knows the best rule ahead of time.

The takeaway for you: when you run many agents, decide who owns each job and each shared thing before they start. Then keep the rulebook short.
