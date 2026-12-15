# Investigate: every limit symcc puts on workers, why it exists, and which to remove so workers act like general agents

Kept from task T-1462.

## Question

symcc puts many limits on its workers, and on its checkers and scouts. For each limit: where is it in the code, what does it block, why does it exist, and what would removing it risk? Which ones should go, so that workers act like general agents? As a worked example: what would a worker need to push a branch and wait for a GitHub Action?

## Answer

### Short answer

Most limits that make workers less general are text checks symcc added to stop honest mistakes. Three of them actually stop a worker from waiting on a GitHub Action:
- a change task's worker may not run `git push`;
- symcc treats a worker's first turn end as its hand-back, so it can't leave a command running and wait (Claude Code supports this, and symcc already allows it for scouts);
- the 45-minute time limit.

Many others could go, or shrink to one rule:
- web tools only for some roles;
- the small fixed tool list;
- no read access to the board;
- read-only git for investigations;
- `code: false`;
- most of the git deny list.

That one rule could be the errand's git rule plus one line: "anything that leaves this machine or can't be undone happens only when the task says so, otherwise ask the owner first". That line can only be enforced for `git push`. Everything else (`gh`, `curl`, deploys, email) rests on the agent's own judgement and on the host's permission layer. Even today, symcc doesn't check `gh` or `curl` at all.

Keep these:
- the rule that keeps workers out of the owner's own checkout and the board;
- the checks at merge time (files, secrets, tests, checker);
- the scouts' no-write rule;
- the default-branch and force-push refusal;
- the time limit, as the only bound on cost.

### Every limit: where, what it blocks, why, risk, recommendation

Line numbers are from the code as it was on 2026-12-06, when T-1462 ran; they may have moved since. "Risk" is given at three levels: the worker's own copy, the owner's files and repo, and the outside world.

#### A. The edit guard (task's files only; stop and ask)
- **Where:**
  - `engine/core/path-guard.ts:232-239` `blockedEdit` and `:255` "is outside this task's files… Stop and hand back."
  - `engine/app/ask.ts:218-225` records the path on the try.
  - `engine/app/finish.ts:285-290` the task waits with a file request.
  - In the prompt: `engine/core/prompt-sections.ts:205-209` and `engine/core/ask.ts:35`.
  - `engine/core/prompts.ts:171` ("keep the change small and inside the task's files").
- **Blocks:** in a change task, any Edit, Write or NotebookEdit in its own folder outside its file list. The worker must stop, and the task waits for Allow. Investigations and errands have no file list, so their edits are never refused (`ask.ts:219`). Files written from the shell are only caught at merge.
- **Why:**
  - It was in the first design (5e900458, 2026-11-09: "Changes outside a task's files… are never merged").
  - T-35 (2026-11-12): ask for files instead of failing.
  - T-285 (2026-11-16, owner): refuse at edit time instead of reading "NEED FILES" out of the report text. Why line: "end the chain of hand-back parser fixes".
  - No incident of harm; it is a design choice for scope and review.
- **Risk if loosened:**
  - Own copy: none. The merge's scope check (`engine/app/review.ts:176-181`) still refuses every file outside the list, over every commit of the branch.
  - Owner's files: none (this guard only covers the worker's copy).
  - Outside world: none.
- **Recommendation: loosen.** Let the worker edit freely in its own copy, and check the file list once, at hand-back. Files outside the list become the same Allow question, but the work is already done, so Allow merges without another try. This is less code (no edit-time path or `live.refused`), and the merge scope check still catches everything.

#### B. Keep out of the owner's copy (edits and shell text)
- **Where:**
  - Edits: `path-guard.ts:104-112` `editOutsideFolder` and `:119-127`; `ask.ts:212-216`.
  - Shell: `path-guard.ts:156-198` `bashOutsideFolder`. Any mention of the project path outside the worker's own folder is refused, even a read, even inside a grep pattern. A `..` path piece is refused (`:162`), and so is a `cd` above the project, `~-` or `$OLDPWD` (`:165`, `:174-178`). Texts at `:201-206`. Called from `ask.ts:145-152` and `:211`.
  - Covers the board folder and every project path (`ask.ts:134-138`, T-1198).
  - In the prompt: `prompts/change.ts:8-10` ("Never touch the main project folder"), `:14` (no here-documents, because "the guard reads the whole command text"), `:15` (full paths).
- **Blocks:**
  - Writing the owner's files, `.symcc/` or another worker's folder.
  - Any shell command that names those places, even to read. A live example: during T-1462, the worker's own `ls` of the owner's `.symcc/reports` was refused.
  - Relative paths with `..`.
  - Paths outside the project (`/tmp`, `~/Desktop`) are not checked.
- **Why (real holes found):**
  - T-299 (scout test-gaps): "A worker can change the owner's own files and board.json without any check."
  - T-302: the shell could do the same.
  - T-303: a symbolic link got past the check.
  - T-417: `/tmp` vs `/private/tmp` on macOS.
  - T-1062 (owner, after T-1060's audit: "~2,200 lines of worker guards are mostly a best-effort shell/git parser"): cut down to one text rule plus the `..` and cd-above rules.
  - T-1198: every project path is protected.
- **Risk if removed:**
  - Owner's files: **high**. Nothing else protects the owner's uncommitted edits or `board.json`. Claude Code's `acceptEdits` auto-approves writes in its working folder, and that folder is the owner's checkout.
- **Recommendation: keep.** It is one rule in effect: "stay out of the owner's checkout". Its side rules (`..`, cd above, no here-docs, full paths, never name the path) exist only because the check reads text. They cause false refusals and several org-mem workaround notes. They could all go only with an operating-system sandbox (T-357 research, [Research: can symcc start each worker in a sandbox?](research-can-symcc-start-each-worker-in-a-sandbox-that-only.md)). That is a bigger step, not for now.

#### C. Git rules
- **Where:** `engine/core/git-guard.ts`.
  - Read-only list `:33-36`.
  - Change-task worker writes `:46`: commit, merge, cherry-pick, revert, restore, reset, add, rm, mv, clean, am, apply, bisect, rebase, checkout of a file.
  - Extra limits `:98-125`: no `checkout <branch>`, no `rebase -x`, `bisect run` or `--autostash`.
  - `git init` only under /tmp with no options `:85`.
  - No git option before the command (`-C`, `-c`…) `:140`, `:529`.
  - No `GIT_*` settings `:569`; no `core.hooksPath` `:570`; no lookup of git's own folder `:572`.
  - Git writes only in its own folder or /tmp `:587-597`.
  - Refusal text `:642-643`. Applied in `ask.ts:330-347`.
  - Investigations get read-only git (`ask.ts:335`; prompt `prompts/investigation.ts:12`, "Do not run git commit, push or merge").
  - Errands: free except push to main/master, force push, moving main/master, an alias in `git config`, and git run in the project's own checkout (`git-guard.ts:59-79`, `ask.ts:336-343`).
  - In the prompt: `prompts/change.ts:16`.
- **Blocks (change task):** push, fetch, pull, remotes, branches, tags, config, stash, worktree, `-C`, and git in any other folder.
- **Why:**
  - First design: only a prompt line ("Do not run git commit, push or merge", 5e900458).
  - T-432 (gaps-bot): "a worker can move main to an untested commit with git update-ref", so it was enforced.
  - T-1053 (owner): "Read-only git blocks real worker needs (e.g. T-1051 couldn't merge PR #1)". Workers got "own folder, own branch".
  - The reason given in the code (`git-guard.ts:41-45`): branches, remotes, config, tags and stash "each changes what the owner's folder shares". All worktrees share one `.git`.
  - T-1311 and T-1312 (owner: errands should "work very much like a Claude Code subagent") loosened errands.
- **Risk if loosened to the errand rule:**
  - Own copy: low (merge checks).
  - Owner's repo: medium only for config, hooks and stash (shared `.git/config` and `refs/stash`), and for moving other branches.
  - Outside world: a push is visible to others, may start CI (minutes, money) or a deploy workflow.
  - What still catches it: the default-branch and force-push refusal; GitHub branch protection; Claude Code's auto mode, which blocks force push and production deploys.
  - Note: Claude Code's auto mode *allows* "Pushing to any branch of the repository you're working in, including the default branch" ([permission modes](https://code.claude.com/docs/en/permission-modes)). So symcc's default-branch rule is the only thing stopping a push to main.
- **Recommendation: remove the change-task and investigation lists, and use one rule for every worker** (the errand's, plus what protects the shared `.git`):
  - "use git freely in your own folder and outside the project;
  - push only your own non-default branch, never force;
  - never move main, master or the branch the task merges into;
  - never change git config, hooks or the stash, and never run git in the owner's checkout."
  - Keep `core.hooksPath` refused: a worker-written hook would run on the owner's next git command.

#### D. Ending the turn ends the work ("leave no background runs")
- **Where:**
  - Prompts: `prompts/change.ts:17`, `prompts/investigation.ts:16`, `prompts/checker.ts:25`, `engine/core/scouts.ts:639`.
  - Code: the first turn end is the hand-back (`engine/app/symcc.ts:228`, then `workers.ts:339`).
  - With a report, the worker's leftover commands are stopped (`engine/app/finish.ts:109-120`). Without a report, the try fails (`finish.ts:327-330`, `engine/core/failure.ts:44`).
  - Org-mem note: "Wait for every command you started to finish before handing back; leave no background runs."
- **Blocks:** starting a long command (a CI watch, a long build) in the background and waiting for it.
- **Why:**
  - T-411 (board-review): "A worker that ends its turn while its commands still run gets its half-done work committed and checked."
  - T-487: "Two finished tasks today failed only because their test run was moved to the background and the worker's turn ended before it finished."
  - T-724: "T-694, T-702, T-703 and T-718 each lost a try".
- **The host already supports waiting:**
  - Claude Code: "A background subagent can leave a background Bash or PowerShell command running past the end of its turn. When that command ends, Claude Code sends the subagent a notification" ([sub-agents](https://code.claude.com/docs/en/sub-agents)).
  - A local interactive session "has no time limit on background commands" ([tools reference](https://code.claude.com/docs/en/tools-reference)).
  - symcc already uses this for scouts: T-919 waits up to 30 min for the wake-up (`engine/app/scouts.ts:122-130`, `symcc.ts:229-231`). For checkers it holds the answer (`engine/app/checker.ts:275-278`).
- **Risk if loosened:** low. The time limit still bounds the wait. The merge checks still run on the final hand-back.
- **Recommendation: remove with one rule.** A worker whose turn ends while its own background commands still run is still working, as scouts already are. The hand-back is the turn that ends with none left. This drops the prompt rule, the "ended early" failure and the stop-leftovers code, and shares one path with scouts.

#### E. Time limit (`max_minutes`, 45; "more time?")
- **Where:**
  - Default 45 (`engine/core/board-file.ts:468`), range 5-600 (`engine/core/settings.ts:35`).
  - Check: `engine/app/watch.ts:199-216`.
  - `engine/core/task.ts:263-284`: options +30/+60/Stop; hard cap at twice the limit; 3-minute wrap-up.
  - `engine/app/cleanup.ts:159` (fail with the work kept), `:180` (ask), `:192` (wrap up).
  - Checker: max_minutes+1 (`engine/app/checker.ts:46`).
- **Blocks:** with no answer from the owner, a worker is told to wrap up after 2× the limit, then stopped, and the task fails. Over the limit, it keeps working while the owner is asked.
- **Why:**
  - It was in an early design (4803346a, 2026-11-10: "stops workers over the time limit"), with no incident behind it.
  - T-251 (owner): "a worker over the time limit loses all its work". It now asks instead.
  - T-873 and T-885: count active time; keep the state across a reopen.
- **Risk if removed:** money (a looping worker burns tokens without end) and a parallel slot held for ever. Nothing else bounds cost.
- **Recommendation: keep**, as the only cost bound. Raise the default if outside waits are common. An idea, not checked: a token budget fits waiting better than wall time. It is not known whether symcc can see tokens before a turn ends.

#### F. Other prompt rules
- **`.scratch/` and /tmp for throwaway files** (`prompts/change.ts:13`, `path-guard.ts:246-252`). T-456: helper scripts were refused and "stopped T-411 and T-448". This is a freedom, not a limit. **Keep.**
- **No here-docs, full paths, `..` refused** (`prompts/change.ts:14-15`). These are workarounds for rule B's text check. **They go only when B goes.**
- **Test commands with `timeout: 600000`** (`prompts/change.ts:17`; T-487). This is advice that helps the worker. **Keep.**
- **Ask or refused edit: "stop and hand back"** (`core/ask.ts:32,35`; `ask.ts:51`). The worker is resumed with the answer (T-1244). It goes away for refused edits if A is loosened.

#### G. Org-mem notes that act as rules
These are in the prompt's org-mem lines:
- never name the owner's project path;
- Edit tool or `.scratch/` scripts, never sed or a here-doc;
- leave no background runs;
- scratch git rules ("-C, -c, config, branches, GIT_* are refused");
- `..` refused even in a grep pattern ("use Grep", but workers have no Grep tool);
- `git archive` is refused;
- never pkill or killall;
- never commit .bak or .orig files.

Where each one came from couldn't be traced: `.symcc/org-mem.md` is git-ignored, and the guard refuses reading it. Most of them only describe rules B, C and D.
- **Recommendation:** remove each note when the rule it describes changes.
- Keep "never pkill or killall: stop only what you started" as part of the general safety line. It protects the owner's programs.

#### H. Role and tool limits
- **Fixed tool list:** `hosts/claude/agent-types.ts:25`: Read, Edit, Write, Bash, plus ask_owner (`:78-83`).
  - Workers have no Grep, Glob, TodoWrite, Monitor, Agent (subagents), Skill or MCP tools.
  - Glob and Grep were dropped in T-1200 (984810ea). The commit doesn't say why.
  - Claude Code would let a background subagent keep Grep, Glob, Monitor, TodoWrite, Skill and MCP tools if they were listed ([sub-agents](https://code.claude.com/docs/en/sub-agents)).
  - Likely, not tested: role `skills:` can't work in Claude Code. The spawn call doesn't pass them (`hosts/claude/host.ts:72`), and workers have no Skill tool.
- **Web only for roles with `tools: web`:** `roles/researcher.md:3` and `roles/writer.md:3`, through `agent-types.ts:28`. They get `WEB_SAFETY_LINE` (`engine/core/roles.ts:37`). T-138 (owner): researchers couldn't use the web. It was built opt-in per role, with no incident behind it. Scouts and checkers always have web (`agent-types.ts:37`). Any worker can already reach the web with `curl`.
- **`code: false`** (`roles/writer.md:4`; enforced at merge: `engine/app/review.ts:183-191`): a prose-only role can merge only `.md`-style files. T-900 was the owner's choice from earlier research, with no incident. This is a rule per file type.
- **Recommendation:**
  - **Remove the web gate**: every worker gets web and the safety line. The risk is prompt injection from a web page; the merge checks catch changes in the copy.
  - **Give back Grep, Glob and TodoWrite** (read-only, low risk).
  - **Add Monitor only together with a guard change.** `hosts/claude/tools.ts:36-41` maps only Bash to a command, so Monitor's commands would skip every guard.
  - **Don't add the Agent tool yet.** A guess: a worker's own subagent may not be recognised as symcc's (`ask.ts:251-252`), so it would edit with no guard. This needs a probe.
  - **Remove `code: false`.** The file list and the role's checklist already cover it.

#### I. Errands' outside folders
- **Where:** `kinds/errand.ts:7`; `engine/core/board-file.ts:719` `errandFolders`. It is only a prompt line in Claude Code ("You may write here…", `engine/app/workers.ts:237`). On the Node host it becomes allow rules (`engine/process/claude-runner.ts:15-24`).
- **What symcc actually checks:** symcc never checks paths outside the project for anyone. A probe confirmed `editOutsideFolder('/Users/o/.zshrc', …)` returns nothing. Only the host's permissions apply.
- **Why:** T-1129 (owner): the lead missed errands for work outside the project.
- **Recommendation: keep** as a hint ("write where the task says"). It isn't a guard in Claude Code.

#### J. What a worker can't read
- **Where:**
  - The board tool and other lead tools are refused for agents (`engine/app/symcc.ts:129-136`; T-525: "An agent symcc forgot could act as the lead").
  - The worker type has no board tool (`agent-types.ts:81`).
  - Bash naming `.symcc/` is refused (rule B).
  - The Read tool is *not* refused (`claude/tools.ts:36-41` gives no touch for Read). So "can't read the board" is half a prompt rule.
  - Lead guide: `engine/app/manual.ts:304`.
- **Why:** T-927: workers "couldn't read the research answer their task told them to read, and built on guesses". The fix was copying reports into the worker's folder.
- **Recommendation: remove.** Give workers the read-only board and stats tools, as checkers already have (T-905). Writes stay refused (`engine/core/scouts.ts:28-35`).

#### K. The checker's limits
- **Where:**
  - Tools: Read, Bash and web, no Edit or Write (`agent-types.ts:46`).
  - Read-only git, even in /tmp (`ask.ts:307-311`; `git-guard.ts:635-636`).
  - Stays inside the task folder.
  - No ask_owner (`ask.ts:79-82`).
  - Never runs the project's tests (`roles/checker.md:6`; T-551).
  - The branch is put back if it moved (`engine/app/checker.ts:34-35`, `:247-248`).
  - Time limit max_minutes+1.
- **Why:** T-369 (gaps-bot): "a checker's git commands can make untested commits merge, and its shell can change the owner's own folder". T-375 enforced it.
- **Recommendation:** **keep** "branch put back" and no edits. Its git rule could follow the shared worker rule; that is of little value either way.

#### L. Scouts
- **Where:** they run in the owner's own folder. Edits in the project are refused, and git is read-only (`ask.ts:354-363`; `path-guard.ts:221`). Board writes are refused. Prompt: no installs (`engine/core/scouts.ts:637`).
- **Why:** T-433 (gaps-bot): "scouts run in the owner's main folder, so git stash/checkout/reset could wreck uncommitted edits".
- **Recommendation: keep.** They work in the owner's live checkout.

#### M. Lifecycle guards (they stop dead or forgotten agents, not working ones)
- Stopped agents are refused (T-1432).
- Unknown symcc agents are refused (T-555, `ask.ts:251-261`).
- A guard that fails refuses the call (T-390: "any error in symcc's guard lets a worker's call through"; `ask.ts:388-392`).
- Agents start only from hooks (T-391, `engine/app/starts.ts:1-10`).
- **Recommendation: keep all of these.**

#### N. Limits from the host, not symcc
**Claude Code** ([tools reference](https://code.claude.com/docs/en/tools-reference), [env vars](https://code.claude.com/docs/en/env-vars), [sub-agents](https://code.claude.com/docs/en/sub-agents), [permission modes](https://code.claude.com/docs/en/permission-modes)):
- **Shell command time:** a foreground Bash command gets 2 min by default and 10 min at most. `BASH_MAX_TIMEOUT_MS` raises the ceiling; it is an owner setting.
- **Moving to the background:** at its timeout, a command moves to the background instead of stopping, "unless the command starts with `sleep`". A background subagent's command "can move after 3 minutes".
- **No AskUserQuestion:** subagents never get it, which is why ask_owner exists.
- **`permissionMode`:** it is "Ignored for plugin subagents", and also ignored in auto mode. So `permissionMode: 'acceptEdits'` in `hosts/claude/registration.ts:24` probably does nothing.
- **Permission prompts:** the docs say a background subagent's prompts appear in the owner's main session. symcc's own comment says a background agent can't answer them (`ask.ts:19`). Which is true for symcc's agents wasn't confirmed.
- **Auto mode:** the T-1462 worker's session text said "auto mode is active", so the owner's session seems to be in auto mode (a guess). Its classifier blocks force push, production deploys, sending secrets out and merging unapproved PRs. It allows pushes to any branch of the working repo.
- **symcc's own test runs:** `$.process.run` is capped at 10 min (T-1303, `hosts/claude/host.ts:215`).

**OpenCode v2:**
- Every agent starts with an allow-all policy, external folders and web included ([permissions](https://opencode.ai/docs/permissions/)).
- symcc only denies the `question` tool to its agents (`hosts/opencode/agents.ts:80`; T-1360).
- The shell tool defaults to 2 min, then moves the command to the background (opencode v2.4.3 `packages/core/src/tool/plugin/shell.ts:28,51`).

**Node host (`claude -p`):**
- `--permission-mode dontAsk` with an allow list: Read, all of Bash, edits of the task's files, plus web for web roles. git deny rules are added on top (`engine/process/claude-runner.ts:36-47,133`).

**What symcc doesn't check at all:** a probe of `gitWriteIn` and `bashOutsideFolder` showed that `gh workflow run`, `gh run watch`, `gh api -X PATCH …/git/refs/heads/main`, `gh pr merge`, `curl -X POST` and `npm publish` all pass every symcc guard, for every role. Only the host can stop them.

### The one general safety line (how honest it can be)
Proposed line: "Anything that leaves this machine or can't be undone (a push others see, a deploy, a release or publish, a message or email, spending money, deleting remote data) happens only when the task says so; otherwise ask the owner first with ask_owner."
- **What it can catch:** `git push` (by code), and every case the agent itself recognises.
- **What it can't catch:** a script that does it (`node -e fetch(...)`), `gh`, `curl`. symcc can't tell these apart without a growing list per tool, which is what the owner doesn't want.
- **Backstops:**
  - the host (Claude Code `permissions.ask` rules, which work in auto mode too; the auto-mode classifier);
  - GitHub branch protection;
  - the merge checks, for anything in the repo.
- Like today's guards, it is "not a security boundary" (`docs/how-it-works.md:78-81`).

### Grouped recommendations
- **Safe to remove now:**
  - web only for some roles;
  - the fixed tool list (add back Grep, Glob, TodoWrite);
  - no read access to the board (give the read-only board and stats tools);
  - read-only git for investigations;
  - `code: false`;
  - org-mem notes, as their rules go.
- **Remove with the one general line:**
  - the change-task git deny list (use the errand rule for all workers);
  - "leave no background runs" (wait for the host's wake-up, as scouts do);
  - the edit-time stop for files outside the list (check the list once, at hand-back).
- **Keep:**
  - the owner's-copy rule (B) and its helpers;
  - the merge scope, secret, tests and checker checks;
  - the default-branch and force-push refusal, and `core.hooksPath`;
  - the time limit (raise it if needed);
  - the scouts' no-write rule;
  - the checker's branch put-back;
  - the lifecycle guards.
- **Before adding Monitor or Agent:** a guard change (Monitor) and a probe (Agent).

### Worked example: wait for a GitHub Action
What a worker needs to do:
1. **Push its branch:** `git push origin HEAD:refs/heads/<name>`.
   - Today a change task is refused (`git-guard.ts:550`). An errand is allowed (`:61-75`).
   - It needs the owner's git credentials in the worker's shell. The worker shell likely has them, since it runs as the owner, but no push was made to check.
   - In auto mode the host allows the push. In default mode the docs say it prompts in the main session.
2. **Find or start the run:** `gh run list --branch <name> --limit 1 --json databaseId,status`, or `gh workflow run ci.yml --ref <name>`. symcc doesn't check `gh`. No `git fetch` is needed.
3. **Wait past the 10-minute limit:**
   - (a) **Works today:** repeat foreground polls, each under 10 min. For example: `for i in $(seq 18); do s=$(gh run view $id --json status -q .status); [ "$s" = completed ] && break; sleep 30; done`. Total time is bounded by `max_minutes` (asked at 45, stopped at 90 with no answer). `sleep 2` ran fine in the T-1462 worker's session.
   - (b) **Better, needs change D:** `gh run watch $id --exit-status` in the background, end the turn, and get woken when it ends.
   - (c) **Monitor:** needs it added to the tool list and wired into the guard.
4. **Hand back:** report the run's link and its conclusion. A change task then merges locally as usual.

**What makes it possible:**
- As an **errand, steps 1–4 work today** with polling (a). This is the quickest way to try it.
- For a **change task**, it needs the unified git rule (C).
- To wait without tying up a foreground command, it needs D.
- For waits longer than about 90 min, raise E.
- Nothing else needs to change: `gh` and `sleep` are already allowed.

### What couldn't be checked
- Where each org-mem note came from (the file is git-ignored and can't be read).
- Why Glob and Grep were dropped in T-1200.
- Whether symcc's spawned workers get Claude Code's permission prompts.
- Whether Claude Code wakes workers the way T-919 found for scouts.
- Whether a worker's own subagent gets symcc's hooks.
- Whether Claude Code's 10-minute subagent "stall" timeout (`CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS`) counts a long tool call.
- The Cursor and Copilot hosts.

Also noticed: the text for prose-only roles says their tests are skipped (`engine/core/roles.ts:28`), but `docs/tasks.md` says they run "the same as for any role".

### Recommended next step
1. A change task: one git rule for every worker (the errand rule plus config, stash and hooks protection) and the general safety line in the worker prompt.
2. A change task: workers wait for their own background commands, as scouts do (T-919).
3. One small task for the safe removals: web for all workers, Grep, Glob and TodoWrite back, read-only board and stats tools, drop `code: false`.
4. A probe before adding the Agent or Monitor tools.

### Summary table
| Limit | Protects against | Recommendation |
|---|---|---|
| Edit guard (task's files) | surprise changes in a merge | Loosen: check once at hand-back, same Allow question |
| Owner's-copy rule (edits and shell text, `..`, cd above) | writing the owner's files and the board | Keep (sandbox later) |
| Change-task git deny list | moving main, shared `.git` state, pushes | Remove: errand rule for all workers plus the general line |
| Default-branch and force push, `core.hooksPath` | breaking main, hooks running in the owner's git | Keep |
| Investigation read-only git | nothing real (its changes aren't kept) | Remove |
| "Leave no background runs" / turn end = hand-back | half-done work merged (T-411, T-487) | Remove: wait for the host's wake-up, as scouts do |
| `max_minutes` 45 / "more time?" | runaway cost, a held slot | Keep (raise if needed) |
| Here-doc, full-path, never-name-path prompt rules | false refusals of the text guard | Go with B, not before |
| `.scratch/` | (a freedom) | Keep |
| Org-mem rule notes | repeated guard mistakes | Remove as each rule changes; keep "only stop what you started" |
| Web only for researcher and writer | web prompt injection | Remove (`curl` already reaches the web) |
| Fixed tool list (no Grep, Glob, TodoWrite, Monitor, Agent) | (no stated reason) | Add Grep, Glob, TodoWrite now; Monitor with a guard change; Agent after a probe |
| `code: false` | a prose role merging code | Remove (a rule per file type) |
| Errand outside folders | (a hint only in Claude Code) | Keep as a hint |
| No board for workers | (agents acting as the lead) | Give the read-only board and stats tools |
| Checker: no edits, read-only git, branch put back | untested commits merging (T-369) | Keep put-back and no edits |
| Scouts: no writes, read-only git | wrecking the owner's live checkout (T-433) | Keep |
| Stopped / unknown agent / fail-closed / start queue | dead or forgotten agents acting | Keep |
| Host: 10-min shell command, 3-min move to background | (Claude Code) | Poll in chunks, or use D; the owner can raise `BASH_MAX_TIMEOUT_MS` |
| Host: auto-mode classifier, permission prompts | outside harm | Rely on it (and on `permissions.ask` rules) for what symcc can't see |

## How it was found

By reading symcc's code (the guards, prompts, agent types and host code named above) in the T-1462 worker's own copy, and the public docs: [Claude Code tools reference](https://code.claude.com/docs/en/tools-reference), [Claude Code environment variables](https://code.claude.com/docs/en/env-vars), [Claude Code sub-agents](https://code.claude.com/docs/en/sub-agents), [Claude Code permission modes](https://code.claude.com/docs/en/permission-modes), [OpenCode permissions](https://opencode.ai/docs/permissions/) and [claude-code issue #26660](https://github.com/anthropics/claude-code/issues/26660). The OpenCode v2.4.3 source (`packages/core/src/tool/plugin/shell.ts`) was read with `gh api`. The history of each limit comes from `git log -S`, `git log --grep` and each commit's `Symcc-Why` line. Small throwaway probes called `gitWriteIn`, `bashOutsideFolder` and `editOutsideFolder` directly to see which commands and paths pass. Nothing in the project was changed.

## The owner's choices (not started)

On 2026-12-06 the owner picked three of the recommendations above. They are kept here as input for later work. The owner asked not to start building them yet.

1. **Safe removals** (limits C, H and J above):
   - web tools for every role;
   - Grep, Glob and TodoWrite back in the workers' tool list;
   - a read-only board and stats tool for workers;
   - no more read-only git for investigations;
   - drop `code: false` (prose-only roles).
2. **One git rule and one safety line** (limit C and "The one general safety line" above):
   - Every worker gets the errand's git rule: pushing is allowed; a push to the default branch and a force-push are still refused; git config, the stash and git hooks stay protected.
   - Every worker also gets this line: "anything that leaves this machine or can't be undone happens only when the task says so; otherwise ask the owner first".
   - symcc can enforce that line only for `git push`. For `gh`, `curl` and scripts, it rests on the agent and on the host's permission checks.
3. **Wait to be woken** (limit D above): workers may start a long command in the background and wait for the host's wake-up, as scouts do (T-919). This drops the "leave no background runs" rule.

Not chosen yet: checking the task's file list once at hand-back, instead of stopping at each edit outside it (limit A above).
