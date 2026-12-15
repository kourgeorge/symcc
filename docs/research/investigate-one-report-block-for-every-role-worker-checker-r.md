# One report block for every role (worker, checker, researcher, scout, errand)

Research note. It keeps the answer of task T-1348.

## The question

Should every agent role end its report with the same small block (result, tests, files, needs and so on), read by one parser? What does each role write today, what would change, and is it worth it?

## The answer

A small shared block is worth it only in a much smaller form than the first sketch. Use one required first line, `Result:`, plus the existing `Done:` and `Learned:` lines. Drop `Tests:`, `Files:` and `Needs:`, because symcc already knows those from the code. Do not change the checker's `OK` / `Problems:` ending: map it, don't replace it. Don't build a "fix your report" retry.

### What each role writes today

| Producer | Prompt | What it writes | Code that reads it |
|---|---|---|---|
| Worker (bug, feature, refactor, docs) | `prompts/change.ts`, `done` section | First line `Done:` (1-2 sentences), then what changed and which test covers it. Optional `Learned:`. | `doneLine()` in `engine/core/reports.ts` (first 5 lines, cut at 300 characters). `finishTryBody` in `engine/app/finish.ts` saves it as `task.done`. `keepSuggestions` reads `Learned:`. The outcome comes from commits, tests and whether the turn ended, never from the text. |
| Checker | `prompts/checker.ts`, `roles/checker.md` | Last line `OK`, or a `Problems:` line followed by `- ` lines. Optional `Learned:` after it. | `checkerVerdict()` in `engine/core/checker.ts`. Problems send the task back. No verdict holds it for the owner (`engine/app/review.ts`, `noVerdict`). |
| Researcher / investigation | `prompts/investigation.ts`, `hand_back` in `engine/app/prompt-values.ts` | The full answer, no fixed shape. | `endInvestigation` and `answered` in `engine/app/finish.ts` keep it as the answer. |
| Errand | `kinds/errand.ts` | `Done:`, or `Not done:` plus the reason (T-1307). | Same path as an investigation. `doneLine` matches only `Done:`; `Not done:` is read by no code. |
| Scout | Prompt built in `engine/core/scouts.ts`, plus the scout's own instructions | Findings, or exactly `NOTHING`. | `isNothing`, `scoutReport`, `scoutLastText`. First line `NOTHING` means outcome `nothing`, otherwise `found`. |
| Debrief | `DEBRIEF_TEXT` in `engine/core/org-mem.ts` | `Suggested for org-mem:` and 0-N short lines. | `debriefLines`, `splitLearned`, `cleanLearned`. |

All these prompts are built in shared `engine/core` and `engine/app` code, so a wording change lands on every host at once. No host needs its own change.

### The proposal

Principle: the first line of a report is `Result:`, read by one parser. The code stays the truth for the real outcome. The block carries only what code cannot know.

- `Result:` is required. Words: `done`, `partial` (reason in the next line), `blocked`, `answer` (investigation or errand), `problems` and `ok` (checker only), `nothing` and `found` (scout only).
- `Done:` stays as it is. `Not done:` becomes `Result: partial` plus the reason.
- `Learned:` stays, optional.

Why the other fields were cut:
- `Tests:` is run or checked by symcc anyway; a worker's claim proves nothing.
- `Files:` is already known from the commit diff.
- `Needs:` duplicates the `ask_owner` tool.
- Every extra field costs prompt text and gives the model one more thing to get wrong.

Role mapping:
- Worker: `Result: done|partial|blocked`, then `Done: ...`.
- Checker: keep the ending exactly as now. `OK` means `Result: ok`; a Problems block means `Result: problems`. The checker parser stays untouched, and the checker is not asked to write both.
- Researcher / errand: `Result: answer` then the answer. Errands may use `done|partial`.
- Scout and debrief: unchanged.

Missing or malformed block: treat the report as free text, as today. Never fail, hold or retry a task because of it. The only place a missing block matters is the checker, which already holds the task for the owner when it gives no verdict.

What `Result:` may do: show a small label ("partial", "blocked") on the task row and page, and maybe add a note for the owner. It must never change status, merge or retry. A `done` that conflicts with the code (no commits, tests failed) is ignored. Code wins.

### Plan, smallest first, each its own task

1. Shared parser: a `reportBlock(text)` helper in `engine/core/reports.ts` returning `{result, done}` or null, with its own new test file.
2. Checker mapping: probably only a test that the parser and `checkerVerdict` agree on `OK` / `Problems:` endings (`tests/checker.test.ts`).
3. Workers: ask for `Result:` in `prompts/change.ts` and `engine/app/prompt-values.ts`; keep it on the task in `finishTryBody`. Tests: `tests/merge.test.ts`, `tests/prompts.test.tsx`, `tests/prompt-sections.test.ts`.
4. Researcher and errand: the `hand_back` string and `kinds/errand.ts`, plus the T-1307 test (`tests/merge.test.ts`).
5. Show the label in the panel and task page. This is a look change, so it must cover terminal, VS Code, OpenCode, `site/demo.js`, `site/index.html` and `docs/board.md`. Postpone: biggest work, least value.
6. Docs: `docs/tasks.md` and the guide.

Other existing tests that touch reports: `tests/checker-section.test.tsx`, `tests/org-mem.test.ts`, `tests/board.test.ts`, `tests/change-size.test.tsx`, `tests/popup-questions.test.ts`, `tests/prompt-sections-first.test.ts`, `tests/scout-report.test.tsx`.

### Risks

- Never let `Result:` change status, merge or retry; a model saying "done" on a failed task would hide a real failure.
- A worker can say done without testing. The block cannot stop that; the tests and the checker are the real guard.
- Models format it wrongly (bold, headings). The parser should accept any case and a little markdown, like `doneLine`, and fall back to free text.
- Do not add: tests, files, needs, questions, confidence scores, task status, or a second checker verdict word.
- Worth it? Only a little. Stop after steps 1 and 3, or skip it, unless the owner sees a real pain from unclear reports.

### Recommended next step

One small task for steps 1 and 3 only: the shared parser, then `Result:` for change workers. Leave the checker alone.

## How it was found

By reading the code in T-1348's worktree. No code was changed and no tests were run. Not checked: the scouts' own instruction files under `.symcc/scouts` (the guard blocked that path), the exact task type fields in `engine/core/task.ts`, and which docs mention reports.
