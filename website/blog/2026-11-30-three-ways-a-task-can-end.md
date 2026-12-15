# Three ways a task can end: how symcc's task types pick a workflow

*Fixing a bug, answering a question and tidying your Desktop should not all finish the same way. symcc has three fixed workflows, and each task type picks one.*

## Not every task should end in a merge

Say you give symcc, an agent organization for coding, three jobs:

- Fix a bug in the login page.
- Find out why the build is slow.
- Sort the screenshots on your Desktop into folders.

The first job changes code. It should be checked, tested and merged into your branch. The second job changes nothing. Its result is an answer, and a person has to read it. The third job happens outside the project, and there is nothing to merge.

If all three ended with "test and merge", two of them would be wrong. So symcc gives each task one of three endings.

## The three workflows

| Workflow | How the task runs | How it ends |
|---|---|---|
| `code` | The worker changes project files. Then the optional check, the tests and the merge. | Merged into your branch. |
| `investigation` | The worker finds an answer and hands it back. Nothing is committed, tested or merged. | The answer waits for you to read it. |
| `errand` | The worker does work outside the project, or work with nothing to merge. | The task ends done on its own, with the report kept. |

![The three workflows as three lanes. In code, the worker changes files, the optional check and the tests run, and the task ends merged into your branch. In investigation, the worker finds an answer, nothing is committed or tested, and the answer waits for you to read it. In errand, the worker works outside the project, there is nothing to merge, and the task ends done on its own with the report kept.](three-endings.svg)

An errand may also write in folders outside the project. You name each folder in the task's files as an absolute path, for example `/Users/me/Desktop/talk/`, and the worker may edit there.

Use an investigation when you want an answer to read. Use an errand when you want something done.

The list of workflows lives in `hooks/core/workflows.ts`. The details are in the Workflows part of [Task types](../guide/tasks.md#task-types).

## A task type picks one

A task type is a label plus a short description, such as `bug` or `feature`. You can add your own. Put a file in `.symcc/kinds/<name>.md` in your project. A `workflow:` line in its front matter picks the workflow. If the line is missing, the task type uses `code`.

```markdown
---
description: small upkeep work - dependency bumps, config tidying
workflow: code
---
Keep the change small and say what you updated.
```

The `description` is required. The lead reads it to choose a task type for each new task. The other allowed values for `workflow` are `investigation` and `errand`.

You do not have to write the file by hand:

- Ask the lead. Its [`kinds` tool](../guide/reference.md#the-kinds-tool) can add and edit task types, and both take a `workflow`.
- Or open the Task types page from the board's Settings view. Since release 0.6.6 it has a Workflow column and a picker (see the [changelog](../../CHANGELOG.md)).

The built-in task types `change`, `investigation` and `errand` always use the workflow with their own name. (`change` uses `code`.)

## A task keeps the workflow it started with

A task saves its workflow when its task type is set. If you edit the task type later, tasks that already have it keep how they run. A task that is halfway to a merge will not turn into an errand because you changed a file.

The lead's text shows each task type's workflow, for example `bug (...; workflow code)`, so you can see what a new task will do.

## Why only three, and why fixed

You might want more: a workflow with a design step, or two reviewers, or a step that waits for a deploy. symcc does not allow that, on purpose. The comment at the top of `hooks/core/workflows.ts` says it: the workflows are fixed in code, with no configurable stages and no per-stage state on tasks.

In practice:

- The engine never asks a workflow's name. It asks about traits: how it ends (merge, owner reads, or done), whether it may write outside the project, and whether it needs a project.
- A task does not remember "which step am I on". That is one thing less to get out of sync after a crash or a restart.
- Adding a fourth workflow is a code change, not a setting.

This costs flexibility. A tool that lets you wire any steps together is better when your work does not fit these three shapes. MindStudio's guide [How to build a multi-agent workflow](https://www.mindstudio.ai/blog/how-to-build-multi-agent-workflow) is an example of that approach: you design the steps, the branches and the loops yourself. We looked at it in [Patterns for multi-agent work](2026-11-29-multi-agent-patterns.md). symcc trades that freedom for fewer moving parts. Most coding work ends in one of the three ways above.

## One more thing from 0.6.6

Checkers now count against "agents at once" (`max_parallel`). No new worker starts while all the slots hold workers and checkers. See the [changelog](../../CHANGELOG.md).

## Try it

Ask the lead: "show me the task types". Each one lists its workflow. Then ask for a new one, for example a `chore` type with `workflow: code`, or a `cleanup` type with `workflow: errand`.
