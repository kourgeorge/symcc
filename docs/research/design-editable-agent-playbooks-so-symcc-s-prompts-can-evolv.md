# Design: editable agent playbooks so symcc's prompts can evolve

Kept from task T-1492.

## Question

symcc's agent prompts (`prompts/change.ts`, `prompts/investigation.ts`, `prompts/checker.ts`) are fixed text today. How could they be split into a fixed core, which symcc depends on, and an editable "playbook", which says how to work well and can get better over time? Where should playbooks live? How would an agent suggest an edit, and how would the owner approve it? How would symcc measure whether an edit helped? How do the backlog "learning" ideas (T-1321, T-1352, T-657, T-658, T-623, T-1319) fit in? What are the risks, and what are the steps, one task each?

## Answer

### Short answer

Almost all of `prompts/change.ts`, `prompts/investigation.ts` and `prompts/checker.ts` is already fixed core. Nearly every sentence there is something symcc reads back, enforces, or does around the agent. The "how to work well" text already lives in the role checklists (`roles/*.md`, with your own copies in `.symcc/roles/`). So **the role checklist can simply be the playbook, and no new kind of file is needed.**

Three things are missing:
1. Git history for `.symcc/roles/`. It is git-ignored today.
2. A way for agents to suggest an edit and for you to approve it. This can reuse the debrief and the lead's questions.
3. A playbook version on each try, so the stats can compare versions.

### 1. Fixed core or playbook

I used one rule for any kind of work. A sentence is core if symcc reads it back from the answer, enforces it (the guard, the file list, a setting), or describes what symcc does around the agent (it commits, runs the tests, merges). Everything else is playbook.

**`prompts/change.ts`: all core.**
- intro, where (folder, branch, full paths), and the files section (`filesBody`, `prompt-sections.ts:205`).
- rules: Edit tool, `.scratch/`, here-documents, ".." paths, the git rules, no background runs. The guard enforces all of these.
- tests: `{{test_command}}` (symcc runs the full commands, `engine/app/prompt-values.ts:55-66`).
- "Add or update a test…": core, because the `tests_with_changes` setting checks it (`docs/reference.md:205`).
- done: the `Result:` and `Done:` lines, which symcc reads (`engine/core/reports.ts:98-110`, `engine/app/finish.ts:273`), plus `{{ask}}` and `{{learned}}`.
- Playbook text in this file: **none**. A change worker's playbook is its role checklist. For general, which gets 69% of tasks, that checklist is empty (`roles/general.md` has only a description).

**`prompts/investigation.ts`: all core.**
- intro + `{{job}}`, where + `{{may_run}}`, rules, done + `{{hand_back}}`/`{{ask_more}}` (`prompt-values.ts:33-48`).
- "Write it for the owner, in plain words" is style, but it is too small to move.

**`prompts/checker.ts`: mostly core, a few lines move.**
- Core: intro, where, changed files, tests ("never run the project's tests", `engine/core/checker.ts:157`), diff, rules (no edits, no git writes), and done (the `OK` / `Problems:` verdict, read by `checkerVerdict`, `engine/core/checker.ts:85-96`).
- Move to the playbook (`roles/checker.md`):
  - the four `look_for` bullets (lines 11-14). Three of them are already repeated in `checker.md`.
  - the "Probe with bun -e … engine/board.ts" line (line 23). It is a symcc-and-bun example that sits in every project's checker prompt, which is the kind of per-stack rule you don't want in the core.
  - "Only list real problems you checked; no style wishes." (line 31).
- Move the other way, from `roles/checker.md` into the core: the send-back bar ("sends work back only if worse than main", gaps go under "Follow-ups (not blocking)", then OK). It defines what the verdict means, and code already reads "worse than main: none" (`engine/core/checker.ts:92-94`).
- Drop two `checker.md` lines that repeat the core: "Never run the project's own test files" and "Never edit the project's files".

**Also core:**
- `WORKER_BASE` and `SCOUT_BASE` (`engine/core/prompts.ts:170-184`).
- The earlier-tries table and "Don't repeat those mistakes." (`prompt-sections.ts:159-167`).
- The "what changed since" check.

### 2. Where playbooks live

**Yes, the role checklists can be the playbooks.** Everything this needs already exists:
- Defaults are in `roles/*.md`. Your copy in `.symcc/roles/<name>.md` replaces the default (`mergeRoles`, `engine/core/roles.ts:138-143`).
- `roleSection` puts the checklist into every worker's and checker's prompt (`roles.ts:216-221`, used at `engine/app/workers.ts:38` and `engine/app/checker.ts:81`). It also adds "Use these skills if they are available", so roles can still list skills on top, as decided.
- The lead's roles tool (`engine/app/tools.ts:153-154`) and the board's Roles edit page (`saveRoleDraft`, `engine/app/roles.ts:137-153`) both write through one place: `manageText` in `engine/app/def-files.ts`.
- The role page already shows "Changed from built-in" (`engine/core/role-changes.ts`).

How the other parts fit:
- **kinds/** stay labels of one line each. No how-to text goes there, so there is one place for it.
- **org-mem** stays the shared layer for facts about this project: where things are, traps, refusals. The playbook is how a role works on any task.
- **Scouts** already have their own playbook (their file), with `SCOUT_BASE` as the core. I'd leave them out for now.

**The git gap.** `.symcc/` is git-ignored: this repo's `.gitignore` has `.symcc/`, and `docs/get-started.md:27` tells users to do the same. So your role copies are in no git today. The simplest fix is to make `.symcc/roles/` its own small git repo, where symcc commits each write as itself (`asSymcc`, `engine/app/git.ts:14`), with a one-line message.
- Undo is a revert of that one commit.
- It works in a control-center folder that isn't a repo.
- It doesn't touch the project's history or the workers' copies.
- The same writer handles kinds, so `.symcc/kinds/` gets history for free.

I rejected the other way, tracking `.symcc/roles/` in the project's own repo. Workers' copies would then contain a `.symcc/` folder, and symcc's commits would land on your branch (for symcc itself, they would also be pushed to GitHub).

### 3. How an agent suggests and you approve

This reuses the org-mem flow and needs no new parsing.
1. **Suggest.** The debrief already asks each worker and checker, after it hands back, for 0-3 suggestions (`DEBRIEF_TEXT`, `engine/core/org-mem.ts:35`; `LEARNED_ASK` at :44 for hosts that can't send a follow-up). Add one sentence: if a line of your role's checklist was wrong, missing or wasted time, suggest `playbook <role>: add | replace | remove "<line>"`. Suggestions are kept on the task as they are (`addSuggestions`, :230) and reach the lead when the task ends (`suggestedText`, :243). Edits are one line at a time: the ACE paper found that whole rewrites "erode details over time".
2. **Sort.** Add one rule to the lead's guide next to the org-mem rule (`engine/app/manual.ts:352`): a suggestion about how a role works on any task is a playbook edit, not an org-mem note. Most are skipped.
3. **Approve.** For a suggestion worth keeping, the lead asks a normal Q-n question. It shows in the board's "Questions for you" and in the lead's pop-up, like every question. The question names the role, the line before and after, and which task suggested it and why. Options: Apply / Skip, and you can type a change instead.
4. **Apply.** On Apply, the lead runs roles edit. symcc writes `.symcc/roles/<role>.md` and commits it, for example "playbook general: add '…' (from T-123, Q-45)". It counts from the next worker.
5. **Undo.** Ask the lead (it edits the line back, which is also a commit), or use roles reset to go back to the built-in.

Nothing in code forces the approval step. The roles tool already says "Only change roles when the owner asks" (`tools.ts:154`), which keeps the logic small. Git has to be the lasting record, because the board keeps only the newest 50 closed questions (`QUESTIONS_KEPT`, `engine/core/questions.ts:80`).

### 4. Measuring whether a change helped

**Record.** Each worker and checker entry of a try (`SymccRunAgent`, `types/index.d.ts:69-77`) gets a key `playbook: "<role>@<6 hex>"`. The hex part is a hash of the checklist text that went into its prompt. A text hash works for built-in and owner roles alike and needs no git; `orgMemNoteKey` (`org-mem.ts:509`) is already such a hash. Set it when the agent starts (`workers.ts:237`, `app/checker.ts:196`).

**Numbers symcc already has** (`engine/core/stats.ts`):
- first-try rate (:554)
- failed tries by reason, including "sent back by checker", "tests failed", "files out of scope" and "ran out of time" (:95, :575-580)
- tries, median and average tokens, and time per done task (:669)
- failed tests (:442)
- a per-role group (:582-595), but without first-try or send-back rates

What's needed is the same grouping keyed by the playbook key instead of the role, with first-try rate and checker send-backs per checked try. Tries that ended for reasons that aren't the agent's doing (changed, clash, stopped) should be left out.

**How many tasks.** Real numbers from `docs/data/symcc-stats.json` (2026-11-09 to 12-02):
- 1,197 change tasks in 24 days (about 50 a day), with a first-try rate of 55.1%.
- By role: general 953 of 1,380 tasks; docs 126, refactor 88, researcher 75, tester 62, security 59, writer 17.

To tell two versions apart on first-try rate (with the usual statistics test, 95% / 80%), each version needs about:

| Change in first-try rate | Tasks per version |
|---|---|
| 20 points | 90 |
| 15 points | 165 |
| 10 points | 375 |
| 5 points | 1,600 |

What that means in practice:
- **General and checker:** a big change shows in about a week, a 10-point change in about two weeks.
- **Small roles** (tester is about 2.6 tasks a day) can't really be measured. Judge those by reading reports.
- **Tokens:** the numbers are uneven (median 1.04M against an average of 2.84M per done task). Use the median, and expect to need more tasks.
- **Before-and-after comparisons are rough,** because symcc and the kind of work change daily. Only believe big differences, and show "too few tasks" below about 100 per version (like `SPREAD_MIN`, `stats.ts:695`).

### 5. The backlog "learning" ideas

**These merge into this design:**
- **T-1321** (the checker writes one lesson after every send-back) becomes the checker's debrief after a send-back: one suggestion aimed at the worker's role, through the same flow. The checker's debrief already runs (`engine/app/checker.ts:163-166`).
- **T-1352** (a short "likely mistakes" list) becomes content: a few "common mistakes" lines inside each role's checklist, filled by approved suggestions. No separate list. Within one task, the earlier-tries table already does this.

**These come after it:**
- **T-657** (a reflection agent across tasks) becomes a scout file like `examples/scouts/org-mem-review.md`, feeding playbook suggestions into the same approve flow. No tool needed.
- **T-658** (learning organization against fixed rules) needs the version key and the per-version stats first. A simple form: one week with playbooks frozen, one week with edits.
- **T-623** (replay past tasks before a prompt change) goes last and is optional, because it is costly. The `eval/` harness exists, but its real pilot has not been run (`eval/README.md`). It is worth it only for big core changes.
- **T-1319** (a recipe bundling role, checker focus and test set): a role is already that bundle (model, skills, tools, checklist), and this would add options. I'd park or drop it.

### 6. Risks

- **Drift.** Many small edits can move a role away from good defaults. Also, your copy hides later plugin improvements to the same built-in role, because it replaces the built-in whole (`roles.ts:138-143`). What helps: one commit per change with its reason, "Changed from built-in", reset, and per-version numbers.
- **Too long.** The token cost is small: a 1,500-character checklist is about 400 tokens, against a median of 1.04M tokens per done task. The bigger cost, my guess, is that long lists get followed less. Cap each checklist at about 15 lines, with the roles tool refusing past that (like org-mem's 60-line cap, `org-mem.ts:22`), and prefer replacing a line to adding one. Today `checker.md` is 255 words, researcher 203, the others 80-130.
- **Conflicts with org-mem.** Both go into every prompt, and org-mem comes after the role (`PROMPT_ORDER`, `prompt-sections.ts:199-201`), so a note that contradicts the playbook may win. Rule for the lead: project facts go to org-mem, how a role works goes to the playbook, and a contradicting note is never added; the lead proposes a playbook edit instead. Some org-mem notes already repeat core rules (for example "Edit with the Edit tool…").
- **Several machines.** `.symcc/` is local to each machine, so playbooks would drift apart between machines. A git repo in `.symcc/roles/` makes a later sync (a private remote, pull and push) one small step; that choice is still open in T-1166. Until then, approve playbook edits on one machine.
- **Too many questions for you.** The lead skips most suggestions and keeps at most one playbook question open at a time. This is a guide rule, not code.

### 7. Steps, one task each

1. **Git history for roles (smallest useful first step).** `.symcc/roles/` (and kinds/) becomes its own git repo on first write. Every write or remove in `engine/app/def-files.ts` is one commit by symcc. On its own, this makes every role edit, from the board or the lead, traceable and undoable.
2. **Agents suggest, you approve** (after step 1). One sentence in `DEBRIEF_TEXT`/`LEARNED_ASK`, one rule in `manual.ts`, and the roles tool's description, plus an optional reason given with roles edit for the commit message.
3. **Checker split.** Move the `look_for` bullets, the bun line and "no style wishes" into `roles/checker.md`; move the send-back bar into `prompts/checker.ts`; drop the two repeats (also `prompt-sections.ts`, `docs/tasks.md`, `tests/`).
4. **Cap.** Refuse a checklist over about 15 lines.
5. **Version key.** Add `playbook: "<role>@<hash>"` to each worker and checker entry.
6. **Stats by version** (after step 5). In /symcc-stats full, per key: tasks, first-try rate, checker send-backs, median tokens, and "too few" under 100.

Later: T-657 as a scout file, then T-658, then T-623 if ever.

### What I couldn't check

- I couldn't read the board, so T-1321, T-657, T-658, T-623, T-1352 and T-1319 are judged only from the one-line summaries in this task.
- I couldn't see your real `.symcc/roles/` (the guard blocks your folder), so I don't know whether you have already replaced any built-in role.
- I didn't test a nested git repo inside `.symcc/roles/`. I expect no trouble because `.symcc/` is ignored, but that is a guess. Hand edits made outside symcc would only be committed at the next symcc write.
- The task counts above are standard textbook math. Tasks aren't random, so the real numbers needed are higher.

### Recommended next step

Queue step 1 now and step 2 after it. Steps 3 and 4 can run alongside them; 5 and then 6 later. Don't add starter text to the general role: today's prompts are the baseline to measure against.

## How it was found

By reading symcc's code (the three prompt files, `prompt-sections.ts`, `prompt-values.ts`, the roles, org-mem, debrief, checker, questions and stats code named above) and the built-in role files in `roles/`. The task numbers come from the real board numbers in `docs/data/symcc-stats.json`, and the "tasks per version" table from standard sample-size math. Two earlier notes were read as background: [Organizational learning for symcc](investigate-organizational-learning-for-symcc-learning-from.md) and [Investigation: trust numbers on the board](investigation-trust-numbers-on-the-board-first-try-rate-toke.md). The one-line-edit advice comes from [ACE: Agentic Context Engineering, arXiv 2510.04618](https://arxiv.org/abs/2510.04618) ("context collapse, where iterative rewriting erodes details over time"; "structured, incremental updates"). The board and the owner's own `.symcc/roles/` could not be read, and the nested git repo idea was not tried.
