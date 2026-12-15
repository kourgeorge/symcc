# Research: should workflows become configurable (steps define what to run)?

Task T-1702 (investigation). Kept as a note by T-1703 so later tasks can read it.

## The question

Should symcc's workflows become configurable, so that a list of steps says what to run (for example a lint step, a docs-review agent, an approval, a deploy), instead of the three workflows fixed in code?

## How it was found

- Read the code, the docs and the git history with grep and git. Nothing was changed; this was read-only.
- File and line numbers below are from that time and may have moved since.
- The board was not read (workers can't), and other tools on the web were not looked at.
- The sizes given for options B and C are rough guesses from reading the code, not measured.

## Short answer

No. Keep the three fixed workflows. Most of what "configurable steps" would give you is already there: test sets run any shell command, roles set the worker's checklist, the checker setting adds an agent review, and `needs_review` asks for the owner's approval. Only two small gaps are real: a task type can't choose which checks run, and nothing runs after a merge. If they need closing, close them with two small task-type lines (option B below), not with a step engine.

## What exists today

- **The three workflows.** `hooks/core/workflows.ts` (92 lines) defines `code`, `investigation` and `errand`. The comment at lines 4-5 says they are fixed in code on purpose. The `steps` list is only a description: the engine reads `steps` in just two places.
  - `hasCheckStep`, used at `hooks/app/finish.ts:353` and `hooks/app/workers.ts:731`.
  - `workPromptOf`, used at `hooks/app/workers.ts:36`.
  - Everything else asks traits through `workflowOf(t)`: about 27 files in hooks/ and hosts/ (count from `git grep`).
- **A task type file can set only three things:** `description`, `workflow` and `off` (`hooks/core/kinds.ts:14`, `KindDef`). It cannot pick a role, a test set, a checker or `needs_review`.
- **Docs.** `docs/tasks.md:1083-1131` (the "Workflows" part) ends: "There are only three workflows, fixed in code on purpose: no configurable stages and no per-stage state on tasks."
- **What you can already set yourself:**
  - **Test sets** (`docs/reference.md:196`): up to 10 named sets of up to 5 shell commands. Each set runs when the changed files match its `when` list, or always if it has none. A project can have its own sets.
  - **Roles** (`docs/tasks.md:1135` onward): description, model, skills, `tools: web`, `code: false`, and a checklist of at most 15 lines.
  - **Checker** (`docs/reference.md:206`): one board-wide on/off. Its checklist is the editable `checker` role.
  - **Approval:** board mode `review` (`docs/reference.md:208`), or per task with `/symcc-task T-3 review on` (`docs/reference.md:139`).
  - **Moving a task by hand:** the lead's `change` with `stage` (`work`, `check`, `tests`, `review`; `hooks/app/move.ts:15`).
- **Step names are written into code in many places,** not read from the workflow:
  - `StageStep` in `hooks/core/details.ts:102` (the step strip on task pages)
  - `Stage` and `STAGES` in `hooks/core/stats.ts:144-148`, plus the timeline text the stats read (`STAGES_NOTE`, `stats.ts:772`)
  - `STAGE_COLOR` in `hooks/claude/stats-lines.ts:27`
  - `STAGES` in `hooks/app/move.ts:15`

  Any new kind of step would have to be added to all of these, and to the boards in every client.

## 1. Needs that configurable workflows would meet

| Need | Covered today? |
|---|---|
| Lint step | Yes. Add a test set, e.g. `{"name":"lint","commands":["npm run lint"]}`, which runs before every merge, or use `when` to limit it to some files. Not covered: running it only for some task types. |
| Docs-review agent step | Partly. The checker is one agent step, board-wide, and its checklist is editable. Not covered: a second, different reviewer per task type (for example a docs reviewer for `docs` tasks and a security reviewer for `feature` tasks). |
| Approval step | Yes. Board mode `review`, or `needs_review` per task. Not covered: a task type that always asks for approval (the lead has to set it per task). |
| Deploy or other after-merge step | No. Nothing runs after a merge. Ways to do it now: a follow-up `errand` task with `after: T-n`, or the project's own CI on push. |
| Several worker agents one after another (reproduce, then fix, then try to break it) | No. This is exactly what the old stage engine did (the `bug` and `feature` designs in [task-kinds-and-workflows.md](task-kinds-and-workflows.md)). Today: a chain of tasks with `after`, or the checker. |

So the only real gaps are choices made per task type (which checks, which checker, always ask for approval) and after-merge steps. None of them needs steps to be described as data.

## 2. Why the stage engine was dropped, and whether that still holds

- **Sources:** the decision line at the top of [task-kinds-and-workflows.md](task-kinds-and-workflows.md) (2026-11-17), and commit `6e8dd4bc`, "T-348: Remove the stage engine...". Its `Symcc-Why` line says: "the per-kind workflow engine overcomplicates symcc (1,400+ lines, five follow-up bugs)". The commit removed `hooks/core/stages.ts` (290 lines), `tests/stages.test.ts`, 263 lines of `tests/merge.test.ts`, and 1,169 lines in all.
- **The cause:** the owner's notes add that the new per-task stage state clashed with retry, reject, task-type changes and archiving, and that it wasn't needed yet.
- **The replacement:** the optional checker (T-349). Later the three-workflow registry came in, by design T-1286 ([design-each-task-type-names-one-of-three-fixed-workflows.md](design-each-task-type-names-one-of-three-fixed-workflows.md)) and commits T-1288 to T-1292. That design again chose to save the workflow on the task once, so that editing a type file can't change how running tasks behave. Section 3 of that note calls this "the same kind of clash that sank the old stage engine".
- **Do the reasons still hold? Yes, more strongly now:**
  - Since then, symcc has gained more clients (Claude Code panel, OpenCode, Cursor/VS Code, Node), timeline lines that carry try, step and result fields, stage stats, the merge queue, and hand moves to a stage. Each of these hard-codes the step names (listed above).
  - Retries are still counted per try, not per step.
  - The owner's later rules point the same way: "simplify behaviour" (2026-11-24, repeated 2026-12-07), "coordination first, one general rule", and "don't propose general workflow/stage machinery again" (2026-11-17).
  - One thing has improved: engine code now asks traits instead of names (T-1289/T-1290, with a test that a fake fourth workflow works by its traits, T-1299). So adding a fourth fixed workflow in code is cheap. Making steps configurable is still not cheap.

## 3. Options, smallest to largest

Sizes are rough guesses from reading the code, not measured.

**A. Keep it fixed, write down recipes.**
- Engine changes: none.
- Docs change: a short "how to get a lint / docs-review / approval / deploy step" part in `docs/tasks.md` near the Workflows part:
  - lint: a test set
  - review: the checker role checklist
  - approval: `needs_review` or mode `review`
  - deploy: a follow-up errand with `after`, or CI
- Also add a line to the lead's text so it knows these recipes (`hooks/app/manual.ts` or `kindsLeadText` in `hooks/core/kinds.ts`).
- Cost: about 30-60 lines of docs and text, no new tests apart from any test that checks the lead's text. Nothing breaks or needs moving.

**B. Let a task type tune its code workflow, with no new steps.**
- New optional task type lines, only for the `code` workflow:
  - `test_sets: [lint, docs]`: only these named sets, plus the ones with no `when`.
  - `checker: <role>`: which checker checklist to use, or `off`.
  - Maybe `review: true`: always set `needs_review`.
- Like `workflow`, these would be saved on the task when its type is set, so nothing changes under a running task.
- Engine changes:
  - `hooks/core/kinds.ts` (`readKind`, `KindDef`, `kindFileText`)
  - `hooks/core/test-sets.ts` (filter by name)
  - `hooks/core/checker.ts` and `hooks/app/finish.ts` (role choice)
  - `hooks/core/board-file.ts` (the saved fields)
  - the task types page on each client (`roles-page.tsx`, `vscode-roles.tsx`, the OpenCode board view)
  - `docs/tasks.md`, `docs/reference.md`
  - A new setting also touches `settings.ts`, `setting-notes.ts` and `manual.ts`.
- Rough size: a few hundred lines with tests (guess).
- Cost: new parsing and refusals, tests per field, and each client's page.
- No migration: if the lines are missing, it behaves as today.
- It still adds no step runner and no per-step state. It does not give deploy steps or worker chains.

**C. Full workflow files with a step runner and per-task step state.**
- Steps defined in `.symcc/workflows/*.md` (agent with a role and prompt, shell command, approval, after-merge), a runner, a current step saved on each task, and per-step retries and time limits.
- Engine changes: everything T-348 removed (about 1,200-1,500 lines last time), plus making every place that hard-codes step names read the workflow instead:
  - `details.ts` StageStep, `stats.ts` Stage, `stats-lines.ts`, `move.ts`
  - the timeline step field
  - the merge queue's place in the order
  - all four clients' step strips
- Rough size: likely 2,000 lines or more with tests (guess).
- What breaks or must move: saved tasks need a step field (one migration of the owner's board, since symcc keeps no backward compatibility), and old timeline and stats data would no longer match the step names.
- Risk: the same clashes as before with retry, reject, task-type change, archive, reload and hand moves.

## 4. Recommendation

Do option A now: write the recipes down so the owner and the lead know how to add a lint check, a review, an approval or a deploy with what already exists. Don't build C. It is the same engine removed in T-348, now spread across more clients. Hold B until a real case turns up where a recipe isn't enough, most likely "this task type should run a different checker or only some test sets". Even then, add only the one line that case needs.

**Suggested next step:** a small `docs` task, "Docs: recipes for extra checks, review, approval and deploy without new workflows". Files: `docs/tasks.md` (Workflows part), `hooks/app/manual.ts` (the lead's guide), and `tests/` if a lead-text test covers it.

## What wasn't checked

- The board wasn't read (workers can't), so it isn't known whether backlog tasks already ask for per-type checks or after-merge steps.
- Other tools on the web weren't looked at; it wasn't needed to answer.
- The sizes for B and C are estimates.
