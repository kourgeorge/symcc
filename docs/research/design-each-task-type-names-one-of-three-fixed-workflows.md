# Research: each task type names one of three fixed workflows

Task T-1286 (design). Kept as a note by T-1287 so later tasks can read it.

## The question

How can each task type (kind) name one of three fixed workflows: change, investigation or errand? Which places in the code check the kind today, what should the kind file look like, where do the prompts live, and in what order should it be built?

## How it was found

- Read the code in the T-1286 worktree with grep and sed. No code was changed.
- File and line numbers below are from that time and may have moved since.
- Some points were not checked; they are listed under "Rough size and risks".

## Short answer

symcc already behaves this way. It just hard-codes it by kind name: `isInvestigation(t)` (which is true for investigation *and* errand) and `isErrand(t)` in `engine/core/board-file.ts:210-212` decide almost everything. The smallest change keeps those two helpers but makes them read a new `workflowOf(t)`. Kind files get a `workflow:` line in their front matter. For tasks of the owner's own kinds, the workflow is saved on the task at the moment its kind is set. Built-in kinds behave exactly as today, and no board data or tests need moving.

## 1. Every special check today, and 2. how it reads under `workflowOf`

`isInvestigation` means "investigation or errand", so in practice it means "nothing is merged". Under the new design it becomes `workflowOf(t) !== 'change'`, and `isErrand` becomes `workflowOf(t) === 'errand'`. Unless a row says otherwise, nothing changes for built-in kinds.

**Definitions and kinds**

| Place | What it decides today | Under workflowOf |
|---|---|---|
| `engine/core/board-file.ts:196-212` | `INVESTIGATION`, `ERRAND`, `isErrand`, `isInvestigation`, all by name | Add `type Workflow = 'change'\|'investigation'\|'errand'` and `workflowOf(t) = t.workflow ?? (kind is investigation/errand ? that name : 'change')`. The two old helpers become one-line wrappers over it. |
| `board-file.ts:670` `hasMergedChanges` | Leaves out investigations and errands | `!== 'change'`, same behaviour |
| `engine/core/kinds.ts:16` `BUILT_IN_KINDS` | List order | Unchanged (it is about names, not workflow) |
| `kinds.ts:72` `ALWAYS_ON_KINDS` (change, investigation) | Kinds that can't be turned off ("the two ways a task runs") | Unchanged. Only the wording changes: "one kind for each workflow that must exist". errand can still be turned off, as today. |
| `kinds.ts:78` `kindNames` | investigation is always offered | Unchanged |
| `kinds.ts:109` `kindsLeadText` | Lead text: "worked, tested and merged like a change, except investigation and errand" | Show each kind's workflow, e.g. `spike (...; workflow investigation)`, and explain the three workflows once |
| `engine/core/task.ts:38` `kindFor` | The researcher role gives kind investigation | Unchanged (it goes away later, with roles) |
| `task.ts:53, 114, 125` | Only an errand's files may be absolute folders outside the project | `=== 'errand'`. Needs the workflow passed in (see section 3, the save rule). |
| `task.ts:343` `isAnswered` | Status is review and nothing is merged | `status === 'review' && workflowOf(t) !== 'change'` |
| `task.ts:349` `answeredTask` | Error text for "not an answered investigation" | Same |
| `task.ts:359` `investigationDone` | Errand wording and the note "done" vs "answered" | `=== 'errand'` |

**Worker life, merge and review (engine)**

| Place | What it decides | Under workflowOf |
|---|---|---|
| `engine/app/workers.ts:36-37` `WORKER_PROMPT` | Which prompt (change or investigation) and which values | Pick by workflow (see section 4) |
| `workers.ts:234` | An errand may write to folders outside the project (`errandFolders`) | `=== 'errand'` |
| `workers.ts:1036` | Time ran out: the hand-back still becomes the answer | `!== 'change'` |
| `workers.ts:1046` | Refused-file requests are ignored for investigations and errands | `!== 'change'` |
| `workers.ts:1073` | A hand-back goes to `answered()`, not to commit, test and merge | `!== 'change'` |
| `workers.ts:1371` | An errand ends done on its own; an investigation waits in review | `=== 'errand'` |
| `engine/app/approve.ts:27-28` | Approve means Done or Keep as a note, not a merge | `!== 'change'` |
| `engine/app/merged.ts:100` | `merged` is refused ("has nothing to merge") | `!== 'change'` |
| `engine/app/move.ts:37` | Moving to the check, tests or review stage is refused | `!== 'change'` |
| `engine/app/watch.ts:129` | After a reload, the test and merge is not redone | `!== 'change'` |
| `engine/app/review.ts:495` | The "changed code but no test" flag is skipped | `!== 'change'` |
| `engine/app/ask.ts:215` | The file-list edit guard is skipped (nothing is kept anyway) | `!== 'change'` |
| `ask.ts:305` | git write rules for "reader" | `!== 'change'` |
| `engine/app/git.ts:269` `plainTask`, `:278` `noProjectText` | On a board over several repos, only these may have no project | `!== 'change'` |
| `engine/app/questions.ts:239` | A board answer on an answered task | Via `isAnswered` |
| `engine/app/prompt-values.ts:34` | Errand's job, may-run and hand-back texts vs the investigation ones | `=== 'errand'` (or a prompt file of its own, see section 4) |
| `engine/app/tools.ts:741` | add: a change task needs a project on a workspace board | **Takes a kind name, not a task**, so it must look the workflow up in `S.kinds` (`workflowOfKind(S.kinds, name)`) |
| `tools.ts:830-832` | change: the researcher role turns the task into an investigation; the project rule | Same lookup by kind name |
| `tools.ts:853-858` | A kind switch between investigation and change: refused if there is earlier work; scratch thrown away | Compare the old and new **workflow**. This is the one guard that keeps workflow switches safe. |
| `tools.ts:872` | The project moves: no home branch for investigations | `!== 'change'` |
| `tools.ts:1111` | Reject on an answered task means "Ask more" | Via `isAnswered` |
| `tools.ts:1166` | run-now project rule | `!== 'change'` |
| Lead prose `tools.ts:405, 413, 428-429` | When to pick investigation or errand; "investigations and errands are not merged" | Wording only; can stay |

**Board pictures (engine screen helpers)**

| Place | What it decides | Under workflowOf |
|---|---|---|
| `engine/core/panel.ts:178` | Status cell says "answer" | Via isAnswered-style check |
| `panel.ts:328` | Row extra: kind tag vs "Enter to review" | Same |
| `panel.ts:660` | `canMarkMerged` | Same |
| `panel.ts:690, 695` | Done, Keep and Ask more buttons vs approve; show changes | Same |
| `engine/core/live.ts:156` | Stations are work → done | `!== 'change'` |
| `live.ts:282, 330, 335-341` | Live lanes and stations | Same |
| `live.ts:392` | Merged marks | Same |
| `live.ts:554` | "answer to read" | Same |
| `engine/core/details.ts:116, 213, 270` | Changes section hidden; "nothing is merged"; `showsAnswer` | Same |
| `engine/core/page-header.ts:116, 153` | Answered header tone | Same |
| `engine/core/task-sections.ts:229` | Changes section | Via isAnswered |
| `engine/core/site-stats.ts:49, 53` | Done-change counts leave these out | Same |
| `engine/core/stats.ts:113-114` `mergedHow` | 'errand' vs 'answered' | `=== 'errand'` / `=== 'investigation'` |
| `stats.ts:133-134, 546` | Count by the name `INVESTIGATION` only (errands left out) | `=== 'investigation'`. **Behaviour note:** your own kinds with workflow investigation would then count as investigations in the stats. That is intended. |
| `stats.ts:547` | Nothing-merged tasks left out of the change figures | `!== 'change'` |

**Clients (hosts)**

| Place | What it decides | Under workflowOf |
|---|---|---|
| `hosts/claude/ui/task-page.tsx:50` | Uses `isAnswered` | Follows automatically |
| `hosts/claude/ui/vscode-list.tsx:112` | Uses `isInvestigation` | Follows automatically |
| `hosts/opencode/view.ts:117` | Uses `isAnswered` | Follows automatically |
| `hosts/vscode/scope.ts:51` | Uses `isInvestigation` | Follows automatically |
| `hosts/vscode/view.ts:41, 52` | Uses `isAnswered` | Follows automatically |
| `hosts/vscode/session.ts:239` | Uses `isAnswered` | Follows automatically |
| `hosts/vscode/view.ts:45` `kindWord` | A label | Stays on the kind name |

**Not about workflow (leave alone)**
- `engine/core/def-table.ts:48-51`: the researcher role "writes nothing". This is by role, so it goes when roles go.
- `engine/core/checker.ts:5`: a comment only. The checker's docs-only skip (`docsOnly`, `checker.ts:63`) is by changed files, not by kind, and stays inside the change workflow.
- `engine/core/prompt-sections.ts:20` and `engine/core/prompts.ts:16`: the prompt kinds are named `'investigation'`, and errand shares that prompt.

## 3. Front matter format, and bad or missing values

```
---
description: find an answer and hand it back; nothing is merged
workflow: investigation
off: true            (optional, as today)
---
body
```

- **Allowed values:** `change`, `investigation`, `errand`. They are read like the other keys in `readKind` (`kinds.ts:19-34`): trimmed, lower case, quotes and `# comments` removed.
- **Missing line:** the kind uses `change`.
- **Bad value** (e.g. `workflow: reveiw`): `readKind` returns `bad workflow "reveiw" (use change, investigation or errand)`. The file is then a broken kind, handled exactly like other broken kind files today: it shows the reason; for a built-in name the built-in is used meanwhile; an added kind can't be picked (`checkKind` refuses it). It must not silently fall back to change, or a meant-investigation would get merged.
- **Fixed names:** files named `change`, `investigation` or `errand` must keep the workflow of the same name. Any other value makes the file broken, e.g. `investigation always uses workflow investigation`. This keeps `ALWAYS_ON_KINDS`, `kindFor` (researcher → investigation) and the fallback in `workflowOf` true.
- **Built-in texts:** `kinds/investigation.ts` and `kinds/errand.ts` get `workflow: investigation` and `workflow: errand`. The other five can leave it out. `kindFileText` (`kinds.ts:118`) writes the line only when it is not change. `KindDef` gets `workflow: Workflow`.
- **Saved on the task (the save rule):** when a task's kind is set (add, or change with a new kind), the engine saves `workflow` on the task, but only when it is not change and the kind is not one of the fixed names. Like `kind` itself, it is never moved by steps, retry, reject or archive. The kind-switch guard (`tools.ts:853`) is the only thing that changes it. `workflowOf` falls back to the fixed names, so existing tasks and tests need no migration.

**Why save it on the task.** I first considered a lookup table filled when kinds load. It is a few lines smaller, but:
- editing or breaking a kind file would switch tasks that are already running between merge and no-merge, which is the same kind of clash that sank the old stage engine;
- clients that only read board.json would not know the workflow.

Saving it once means pure code and every client see it straight from the task.

## 4. Where each agent step's prompt lives today, and how to arrange it

**Today:**
- **change, work step:** `prompts/change.ts` + `changeValues` (`engine/app/prompt-values.ts`, about line 67).
- **investigation and errand, work step:** both use `prompts/investigation.ts` + `investigationValues`. The errand difference is a ternary at `prompt-values.ts:34` (job, may_run, hand_back).
- **change, check step:** `prompts/checker.ts`, built in `engine/core/checker.ts` via `buildPrompt`, with the `roles/checker.md` checklist.
- **How prompts are put together:** `engine/core/prompt-sections.ts` (`SectionPromptKind`, `PROMPT_ORDER` :194) and `engine/core/prompts.ts` (`PROMPT_KINDS`, `BUILT_IN_PROMPTS`, `ROLE_PROMPTS`, `promptsOfRole` :134, which feeds the Roles page). `WORKER_PROMPT` (`workers.ts:35-39`) chooses which one.
- **What each prompt says to hand back:** the "done" section's `{{hand_back}}`.
- **The kind's own text:** only its description reaches the prompt (`kindSection`, `kinds.ts:98`). **The kind file's body is never used in any prompt.** But `docs/tasks.md` (near line 863) says it is "extra advice for the worker". That is a docs mismatch, or a gap to close.
- The tests and merge steps run no agent.

**Proposed arrangement:** one fixed table in core, nothing configurable:
```ts
export const STEP_PROMPT: Record<Workflow, { work: SectionPromptKind; check?: SectionPromptKind }> = {
  change: { work: 'change', check: 'checker' }, investigation: { work: 'investigation' }, errand: { work: 'errand' } }
```
`WORKER_PROMPT` uses `STEP_PROMPT[workflowOf(t)].work`. Optionally, move the errand texts out of the ternary into their own `prompts/errand.ts`. Be aware that this adds a third worker prompt to the Roles page (`promptsOfRole`), which is a look change.

**Later, when roles go:** their non-skill parts become front-matter keys on the kind file, next to `workflow`. These are per kind, not per step, so no stage state is needed:
- `model:`
- `tools: web` (e.g. on the built-in investigation)
- `code: false` (the prose-only merge rule of the change workflow)
- `skills:`

The checker role's checklist joins `prompts/checker.ts` as the check step's prompt. `kindFor`'s researcher → investigation rule goes away, because the lead picks the kind directly. (This part is my suggestion, not checked against any built code.)

## 5. Plan of change tasks, in order

1. **Engine: workflow in kind files and on tasks.**
   - Add `Workflow` and `workflowOf`; turn `isInvestigation` / `isErrand` into wrappers.
   - `readKind` reads `workflow` (bad value, fixed names); `kindFileText` writes it; add the two built-in lines.
   - `addTask` / `patchTask` save and clear `workflow`; the tools.ts add and change paths look it up by kind name (sites 741, 830-832, 853-858).
   - Add `workflow?` to the task type.
   - Files: `engine/core/board-file.ts`, `engine/core/kinds.ts`, `kinds/investigation.ts`, `kinds/errand.ts`, `engine/core/task.ts`, `engine/app/tools.ts`, `engine/app/kinds.ts`, `types/index.d.ts`, `engine/engine.ts`, `tests/`.
   - Tested by: reading good, missing, bad and fixed-name values; an added kind `spike` with `workflow: investigation` waits in review and merges nothing (fake host); a kind switch with earlier work is refused; the four full test commands, since a shared helper changes.
2. **Lead and kinds tool.**
   - `kindsLeadText` shows workflows; the kinds tool add and edit take `workflow`; the reply says "tasks that already have it keep how they run".
   - Files: `engine/core/kinds.ts`, `engine/app/kinds.ts`, `engine/app/tools.ts`, `docs/tasks.md` (also fix the "only a label" paragraph and the body mismatch), `docs/reference.md`, `tests/`.
   - Run after task 1.
3. **Task types page.**
   - A WORKFLOW column and a three-choice picker in edit mode.
   - It is a look change, so it covers terminal, VS Code and OpenCode.
   - Files: `hosts/claude/ui/settings.tsx`, `hosts/claude/ui/role-table.ts`, `engine/core/def-table.ts`, the VS Code and OpenCode settings views, `site/`, `site/demo.js`, `docs/board.md`, `tests/` and snapshots.
   - Run after task 2.
4. **(Optional cleanup.)**
   - Replace the ~45 `isInvestigation(` and ~10 `isErrand(` call sites, plus the stats name checks, with `workflowOf(...)`, then delete the wrappers. The prompt choice goes through `STEP_PROMPT`.
   - Behaviour stays the same.
   - Files: every file in the table above, plus `tests/`.
   - Tested by: the four full test commands.
5. **(Optional.)** A `prompts/errand.ts` of its own, and the kind body put into the worker prompt. Each is a small, visible behaviour change; ask the owner first.

## 6. Rough size and risks

**Size (rough):**
- Task 1: about +90 / −15 code lines, about +80 test lines.
- Task 2: about +30 / −10, plus docs.
- Task 3: about +60 / −10, plus snapshots.
- Task 4: about 60 lines edited, net about zero.
- Total: about +200 code lines, no new state machine.

**Risks:**
- The kind-name sites in tools.ts (741, 830-832, 853-858) must use the kinds list. If they don't, a new kind with workflow investigation is wrongly treated as a change when it is added (project rule, switch guard).
- Editing a kind file's workflow does not change open tasks that already have that kind. This is on purpose, but it must be said in the tool reply and the docs.
- A hand-broken kind file blocks new tasks of that kind, but open ones keep their saved workflow.
- Not checked: whether done and dropped stubs in board.json keep `kind` and `workflow`. Stats read the full task files, so only archive views could be off.
- Not checked: that every client process loads kinds. With the save rule this doesn't matter.
- An owner kind with workflow investigation is new behaviour. It relies on the plain-folder, edit-guard and worktree paths that real investigations already use; worth one end-to-end test.

**Recommended next step:** add task 1 as a change task with the files listed above, then tasks 2 and 3 after it. Leave tasks 4 and 5 in the backlog until the owner decides on removing roles.
