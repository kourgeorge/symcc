// The workflows: how a task runs from work to its end. Every task type (kind) runs one of them.
//
// To add a workflow: add its name to WorkflowName and one entry with its steps to WORKFLOWS below, plus the prompt texts its
// agent steps name (a new PromptId). Call sites ask a trait (workflowOf(t).end, hasCheckStep(w), ... ), never a workflow's name, so
// nothing else changes. The workflows are fixed in code on purpose: no configurable stages, no per-stage state on tasks.
//
// This file imports nothing from the board, so board-file.ts can use it.

export type WorkflowName = 'code' | 'investigation' | 'errand'

/** The built-in prompts an agent step can use (the keys of ROLE_PROMPTS in prompts.ts). */
export type PromptId = 'change' | 'investigation' | 'checker'

/** One step of a workflow: an agent step (a worker or checker runs it, with a prompt) or a deterministic one (symcc's own code, no prompt). */
export type StepDef = { name: string; kind: 'agent'; prompt: PromptId; optional?: 'checker-setting' } | { name: string; kind: 'deterministic' }

/** A workflow: its steps in order (a description the engine reads; there is no step runner and no per-task step state), plus the traits the engine asks about. */
export type WorkflowDef = {
  name: WorkflowName
  /** one plain line for the lead's text and the docs */
  summary: string
  steps: readonly StepDef[]
  /** how it ends: 'merge' (commit, test, merge), 'owner-reads' (the hand-back is an answer that waits in review), 'done' (the hand-back ends it done) */
  end: 'merge' | 'owner-reads' | 'done'
  /** its files may name absolute folders outside the project */
  writesOutside: boolean
  /** on a workspace board (several repos) it needs a project */
  needsProject: boolean
}

export const WORKFLOWS: Record<WorkflowName, WorkflowDef> = {
  code: {
    name: 'code',
    summary: 'the worker changes project files; then the optional check, the tests and the merge',
    steps: [
      { name: 'work', kind: 'agent', prompt: 'change' },
      { name: 'prep', kind: 'deterministic' },
      { name: 'check', kind: 'agent', prompt: 'checker', optional: 'checker-setting' },
      { name: 'tests', kind: 'deterministic' },
      { name: 'merge', kind: 'deterministic' },
    ],
    end: 'merge',
    writesOutside: false,
    needsProject: true,
  },
  investigation: {
    name: 'investigation',
    summary: 'the worker finds an answer and hands it back; nothing is committed or merged, and the owner reads it',
    steps: [{ name: 'work', kind: 'agent', prompt: 'investigation' }, { name: 'review', kind: 'deterministic' }],
    end: 'owner-reads',
    writesOutside: false,
    needsProject: false,
  },
  errand: {
    name: 'errand',
    summary: 'work outside the project or with nothing to merge; the task ends done when the worker hands back',
    steps: [{ name: 'work', kind: 'agent', prompt: 'investigation' }, { name: 'done', kind: 'deterministic' }],
    end: 'done',
    writesOutside: true,
    needsProject: false,
  },
}

/** The prompt the work step of workflow `w` uses. */
export const workPromptOf = (w: WorkflowDef): PromptId => {
  const work = w.steps.find(s => s.name === 'work')
  return work?.kind === 'agent' ? work.prompt : 'change'
}

/** Whether workflow `w` has a check step (it runs when the checker setting is on). */
export const hasCheckStep = (w: WorkflowDef): boolean => w.steps.some(s => s.kind === 'agent' && s.optional === 'checker-setting')

export const WORKFLOW_NAMES = Object.keys(WORKFLOWS) as WorkflowName[]

/** Whether `v` is a workflow's name. */
export const isWorkflowName = (v: unknown): v is WorkflowName => typeof v === 'string' && Object.prototype.hasOwnProperty.call(WORKFLOWS, v)

/** The workflow of the fixed kinds named after one (investigation, errand); code for any other name. */
const byKindName = (kind: unknown): WorkflowDef => {
  const n = typeof kind === 'string' ? kind.trim().toLowerCase() : ''
  return n === 'investigation' ? WORKFLOWS.investigation : n === 'errand' ? WORKFLOWS.errand : WORKFLOWS.code
}

/** A task's workflow: the one saved on it when its kind was set, else the fixed kind name's, else code. */
export const workflowOf = (t: { kind?: unknown; workflow?: unknown } | undefined): WorkflowDef => (isWorkflowName(t?.workflow) ? WORKFLOWS[t.workflow] : byKindName(t?.kind))

/** The workflow of kind `kindName` as the loaded kind files say. */
export function workflowOfKind(kinds: readonly { name: string; workflow?: WorkflowName }[], kindName: string): WorkflowDef {
  const n = kindName.trim().toLowerCase()
  const k = kinds.find(x => x.name === n)
  return k?.workflow ? WORKFLOWS[k.workflow] : byKindName(n)
}
