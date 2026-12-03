# Research: compare symcc with "agentic software factory" tools

Kept from task T-1383 so later tasks can read it.

## Question

How does symcc compare with the "agentic software factory" tools named in the Claude Code Ultimate Guide ([agentic-software-factories.md](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/workflows/agentic-software-factories.md))? A colleague's point to check in particular: most of these tools keep their work on GitHub (issues, branches, pull requests), while symcc keeps it all on one machine.

## Answer

symcc fits the guide's "agentic software factory" idea. It covers the pre-merge half of a factory: intent, a task plan, parallel isolated builds, deterministic gates, escalation to a human, and a merge. Among the tools the guide names, it is closest to **Liza**, **Escouade** and **Gas Town**. The big difference is the colleague's point: every main alternative except Liza (whose README doesn't say) can keep its work on a git host, as pushed branches, pull requests, issues or a git-backed ledger. symcc keeps everything on one machine and never pushes. That makes it fast and private, and it works offline with no setup. But your team can't see the work, there's no remote CI, and nothing is recorded outside your laptop.

### 1. What the guide means by a "factory"

Source: [agentic-software-factories.md](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/workflows/agentic-software-factories.md), read in full.

- **It is a way of working, not a product.** It has layers: the model, the runtime that owns the coding loop, the repo's own checks (CI, tests), and an orchestrator that hands out work. Its summary: "agents do the work, humans provide the gates."
- **It splits who owns what:**
  - a human owns intent and risk;
  - the runtime owns bounded execution ("trace, tool policy, budget, and stop reason");
  - the repo owns mechanical checks;
  - a named human, or a policy agreed in advance, owns exceptions and risky releases;
  - someone owns improving the process over time;
  - product owns "did it deliver value".
- **Six levels:**
  - L0: a single session.
  - L1: `/batch`, one worktree and one PR per unit.
  - L2: Agent Teams.
  - L3: Dynamic Workflows (scripted pipelines, for example issue → PR).
  - L4: Plan-Validate-Execute, which ends at a merged PR and learns through ADRs (short decision records).
  - L5: third-party orchestrators (Ruflo, Gas Town, multiclaude, Entire, CAO).
  - L6: closed full-cycle platforms (Maleus, Factory.ai, Blitzy, Devin).
- **Five governance questions:**
  1. Is the merge blocked by a deterministic check, or does the agent grade itself?
  2. Is there a stop-the-line after N failures?
  3. Can every decision be traced?
  4. Does the spec stay the authority as the code changes?
  5. Is the advertised check actually wired into the code that runs?
- **Other points:** watch out for speed that outruns verification. Most factories stop at the merge (the OpenAI section covers risk-based review routing, an agent per deploy, and incident bots). The guide also notes that code output may not be the real bottleneck.

### 2. The main tools and how each works

All of this comes from each project's README or from the guide's own profiles. Nothing was run.

| Tool | What it is | Where state lives | How automated | When a human is asked |
|---|---|---|---|---|
| **multiclaude** ([README](https://github.com/dlorenc/multiclaude)) | A supervisor, workers in tmux and worktrees, a merge-queue agent | **GitHub.** "One task, one branch, one PR"; it needs `gh` | "CI is the ratchet. Every PR that passes gets merged" | "Single Player" auto-merges on green CI. "Multiplayer" (picked when the repo is a fork) uses a PR-shepherd that "respects your team's review process" |
| **Gas Town** ([README](https://github.com/steveyegge/gastown)) | A Mayor agent, worker agents, a per-repo "Refinery" | A **git-backed "Beads" ledger** on Dolt; worker branches pushed; "MR beads" | A Bors-style queue that tests batches and splits them up to find a failing change; "polecats never push directly to main" | `gt escalate` with severity levels P0–P2, routed up to the Overseer; `--human` flag on convoys |
| **Agent Orchestrator (AO)** ([README](https://github.com/OrchestratorInc/agent-orchestrator), [guide trial](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/ecosystem/third-party-tools.md)) | Desktop app plus daemon; one agent, branch and worktree per task | **GitHub PRs, CI and reviews.** The board lanes come from PR state | Failed checks and review comments go back to the owning agent "until the PR is approved" | The "Needs you" lane; PR approval |
| **Escouade** ([README](https://github.com/guillaume-gagnaire/escouade)) | Desktop ADE with a Kanban of tickets, 1–6 auto-pilot agents, Claude Code/Codex/OpenCode/Copilot | **Local** (`~/.escouade/`), plus optional import of Jira, GitHub Issues, Linear and others with status sync | Tests, then delivery as merge, PR, push or keep, chosen per project | You validate a ticket; agents' review drafts are "never published without you" |
| **Liza** ([guide profile](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/ecosystem/agentic-tools.md), [repo](https://github.com/liza-mas/liza)) | Go supervisors over CLI workers; a doer and reviewer pair per task | **A local YAML "blackboard"** plus worktrees | Agents run on their own within a sprint; code checks enforce the state changes and who may merge | Between sprints; approval in pairing mode |
| **CAO, AWS Labs** ([guide](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/ecosystem/agentic-tools.md), [repo](https://github.com/awslabs/cli-agent-orchestrator)) | A supervisor that hands work to CLI workers in tmux over MCP | Local; has memory tools | Coordination only. "It ships no quality gate of its own" | You `tmux attach` and steer |
| **Entire CLI / forge** ([guide](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/ecosystem/third-party-tools.md), [repo](https://github.com/entireio/cli)) | Saves each session as a checkpoint linked to its commit | **Git refs pushed with the repo**; a hosted forge with "Trails" and "Gates" | Review agents score each push | Gates need "human approvals, findings, CI" before a merge |
| **Native L1/L3/L4** (`/batch`, dev-flow, plan-pipeline, [guide](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/workflows/plan-pipeline.md)) | Claude Code's own primitives | **GitHub PRs** (`gh pr create`); the pipeline runs up to a squash-merged PR | Plan-pipeline makes "up to 3 auto-fix attempts", then notifies a human | The human reviews the plan or PR, or is notified when the fix attempts run out |

Also named, but only through the guide:

- **Ruflo**: swarms, SQLite memory, federation across machines.
- **Multica**: issue-driven, with a server, Postgres and a daemon.
- **OpenHands**: self-hosted.
- **Devin, Factory.ai (Missions), Blitzy, Maleus**: closed, managed platforms.

I did not read the vendor pages for the closed platforms.

### 3. How symcc compares (from its own docs)

- **The task list is local.** It lives in `.symcc/board.json` (docs/how-it-works.md:13). The docs say there is "no link to an issue tracker" (how-it-works.md:30). `.symcc/` is gitignored by symcc's own git setup (docs/running-on-its-own.md:64), so the board, timelines and reports are not in git at all.
- **Pushing is refused for workers.** A worker's git deny list blocks `push`, `fetch`, `pull` and any change to remotes (docs/tasks.md:674, docs/architecture.md:242). Setting up git "never pushes" (docs/reference.md:55, :166). The one exception is an errand worker, which may push a named branch (but not main or master) when told to (tasks.md:932).
- **The way to a merge:** commit (secret-looking files left out) → file-scope check → optional checker → one merge queue per repo → catch up with the target branch → tests → review if the mode or the task asks for it → local merge (tasks.md:321–423).
- **Human gates:**
  - Modes: `paused`, `review` (shown as "approve merge"), `auto` (reference.md:101–102).
  - `needs_review` on a single task.
  - `tests_with_changes` can send a code change with no test to review (tasks.md:557–560).
  - A file request when a worker edits outside its scope (tasks.md:358–365).
  - `ask_owner` when a worker needs a decision.
  - After two checker send-backs the task waits for you (how-it-works.md:68).
  - An investigation always waits for you, even in auto mode.
- **Stop-the-line:** `auto_retries` defaults to 2, then the task is failed and goes to the lead (how-it-works.md:23).
- **Tracing:** each task records who asked for it and why, keeps a timeline and a report, and `/symcc-stats` shows time and tokens. The `Done:` line goes into the commit message (tasks.md:636).

### Answers to the guide's five questions

| Question | symcc |
|---|---|
| 1. Deterministic gate? | Yes. Your test commands block the merge. The checker is an LLM, but it can only send work back; it can't approve on its own. |
| 2. Stop-the-line? | Yes: `auto_retries`, then failed. A worker that runs past `max_minutes` makes symcc ask "Give it more time?". |
| 3. Traceable? | Partly. Timelines and reports exist, but only on your machine and outside git. |
| 4. Spec stays the authority? | No spec system. The task text plus org-mem is the closest thing. |
| 5. Wired for real? | symcc's gates run in its own merge path (tasks.md:321ff). I did not re-check the code for this report. |

### 4. The colleague's point: keeping work on GitHub

**How the others do it.**
- multiclaude and AO treat the PR as the unit of work and GitHub CI as the gate.
- Gas Town keeps work items in a git-backed ledger and pushes branches.
- Entire stores session records in git refs and runs merge gates on its own forge.
- Escouade is local first, but syncs tickets with GitHub Issues, Jira and Linear, and can deliver a ticket as a PR.

In those tools, "a human is required" usually means GitHub branch protection plus required reviewers. The guide warns that this only works if the checks are marked *required* (its "decorative CI" trap, [spec-first.md](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/workflows/spec-first.md)).

**What symcc does instead.** It keeps a local board, a local queue and local merges, and its gates are its own settings.

**Trade-offs:**

| | Kept on GitHub | symcc (local) |
|---|---|---|
| Team can see the work | Yes, everyone sees issues and PRs | Only the owner |
| Record outside the laptop | PR history lives on the server and survives | Lost with the laptop (`.symcc/` is not in git) |
| CI | Real remote CI, matrix builds | Only your local test commands |
| Remote runners, work while the laptop is off | Possible (AO cloud, Multica daemons) | No. Work stops when the session closes |
| Offline, private, no setup | Needs `gh` login and network | Works with no account and no network apart from the model |
| Speed | Push, CI and review queue add minutes | Fast local tests, one merge at a time per repo |
| Cost | CI minutes and API rate limits | None beyond tokens |
| Lock-in | Tied to GitHub (or a forge) | Tied to a local file format |
| Team policy | Branch protection enforces it for everyone | It's the owner's own setting, so a teammate can't rely on it |

**What an optional GitHub mirror would take** (my design guesses, not checked against the code):
- **Tasks to issues, one way:** when a task is created or changes state, call `gh issue create` or `gh issue edit` and save the issue number on the task. The lead or the engine does it, never a worker. This needs a repo and network, and must cope with being offline, for example with a retry queue like Escouade's `sync-queue.json`.
- **Merge to PR:** a new merge setting, for example `merge: local | pr`. In `pr` mode, the step after tests pushes the task branch and opens a PR, and the task waits in a new state such as "in PR" until it is merged on the server. The health check would watch the PR, and a red CI or a review comment would start a new try, like AO does. This is a real change to symcc's design: today "done" means merged locally, and the engine refuses pushes.
- **Policy from the repo:** read the branch's protection rules and, if they require reviews, act as if `needs_review` were set.

**How the human rules line up:**

| Policy idea elsewhere | symcc today |
|---|---|
| Required reviewers on PRs | `review` mode, or `needs_review` per task |
| Required CI checks | `test_commands` (local) |
| Higher-risk paths need a human | Not by path. There's `tests_with_changes=review` and the file-request rule, but no "changes to auth/ need review" rule |
| Escalation | `ask_owner`, failed → lead, the checker's limit of two send-backs |

### 5. Comparison table

Y = yes, P = partly, N = no, ? = not found.

| Stage / feature | symcc | multiclaude | Gas Town | AO | Escouade | Liza | Native L4 |
|---|---|---|---|---|---|---|---|
| Intent to tasks by a lead agent | Y | P (supervisor) | Y (Mayor) | N (you) | P (tickets) | Y | Y |
| Task dependencies | Y (`after`) | ? | Y | ? | Y | Y | Y |
| Worktree per task | Y | Y | Y | Y | Y | Y | Y |
| File scope enforced per task | **Y** | N | ? | N | N | P (role limits) | N |
| Deterministic test gate | Y (local) | Y (CI) | Y (batch tests) | Y (CI) | Y | Y | Y |
| Independent reviewer or checker | P (optional) | Y (reviewer bot) | ? | Y | P | **Y (paired)** | Y |
| Stop-the-line | Y | ? | Y (escalate) | ? | Y (retries) | Y | Y (3 tries) |
| Human gate | Y (modes, per task) | Y (fork mode) | Y | Y | Y | Y | Y |
| GitHub issues and PRs | **N** | Y | P | Y | Y (optional) | ? | Y |
| Remote CI and runners | N | Y | P | Y (cloud) | N | ? | Y |
| Background discovery (scouts) | **Y** | N | P (patrols) | N | N | N | N |
| Learning loop | P (org-mem) | N | ? | N | N | ? | Y (ADRs) |
| Shared record a team can read | N | Y (PRs) | Y (ledger) | Y | P | P (YAML) | Y |
| Several hosts | Y (5) | N (Claude) | Y | Y | Y (4) | Y | N |
| Post-merge (deploy, incidents) | N | N | N | N | N | N | N |

**Where symcc is stronger:**
- file scope enforced at edit time, with file requests to you;
- investigations as their own kind of task;
- scouts that find work;
- one merge queue per repo that tests exactly the code it merges;
- runs in five hosts;
- needs no account or server.

**Where symcc is behind or missing:**
- nothing visible to a team, and no record kept off the machine;
- no remote CI or remote runners;
- no human-required rule based on risk or paths;
- no spec or ADR record;
- work stops when the session closes.

### 6. Ideas worth considering, with their cost

1. **Optional one-way mirror of tasks to GitHub Issues.** Run by the lead or engine, never by a worker. Cost: medium. Needs `gh` auth, offline retries and duplicate handling. The board stays the source of truth.
2. **An optional `pr` merge setting.** Push the branch, open a PR, wait for remote CI and approval. Cost: high. It changes what "done" means, lifts the no-push rule for the engine only, and needs PR watching and a new state.
3. **Human-required rules by path** (for example `review_paths: ["auth/**", ".github/**"]`, like the guide's risk-based routing). Cost: low. It reuses the `needs_review` path.
4. **A record you can export.** Write each merged task's timeline and report to a committed file (for example `docs/tasks/T-n.md`) or as a git note on the merge commit. Cost: low to medium. Watch repo size, and don't publish sensitive reports.
5. **Read branch protection.** If the remote's target branch requires reviews or checks, warn, or turn on `needs_review`. Cost: low (read-only `gh api`, as the guide shows).

## Recommended next step

Do idea 3 first (cheap, and it matches "a human is required by policy"). Then do idea 1 as a design task, written up in docs/research/, before touching the no-push design. That gives the team the visibility the colleague asked about without changing how merges work.

## How it was found

- Read the guide's factory page in full, plus its pages on third-party tools, agentic tools, the plan pipeline and spec-first work (all linked above).
- Read the README of each main tool: multiclaude, Gas Town, Agent Orchestrator, Escouade, Liza, CAO and Entire CLI. Ruflo, Multica, OpenHands and the closed platforms were seen only through the guide's profiles.
- For symcc, read its own docs: docs/how-it-works.md, docs/tasks.md, docs/architecture.md, docs/reference.md and docs/running-on-its-own.md (line numbers above are as of T-1383).

### What could not be checked

- None of these tools was run.
- The pages for Factory.ai, Maleus, Blitzy, Devin and OpenHands were not read, nor the Ruflo and Gas Town docs beyond their READMEs and the guide's profiles.
- Where Liza's README doesn't mention GitHub, it is marked "?".
- symcc's code was not re-checked for question 5; the answer relies on its docs.
