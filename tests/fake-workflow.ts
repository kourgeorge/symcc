// T-1299: test-only workflows added to the registry (WORKFLOWS), so a test can show a call site follows a workflow's traits, not its name.
import { WORKFLOWS, type WorkflowDef, type WorkflowName } from '../engine/core/workflows'

/** The fake workflow names are not WorkflowNames; the registry is a plain object, so a cast is all it takes. */
export const fakeName = (n: string) => n as WorkflowName

/** Traits no real workflow has together: the hand-back waits for the owner (owner-reads), absolute folders are allowed, no project needed, no check step, and the work step uses the change prompt. */
export const READER: Omit<WorkflowDef, 'name'> = {
  summary: 'test only',
  end: 'owner-reads',
  writesOutside: true,
  needsProject: false,
  steps: [{ name: 'work', kind: 'agent', prompt: 'change' }, { name: 'review', kind: 'deterministic' }],
}
/** The hand-back ends it done; it needs a project; no check step; the work step uses the investigation prompt. */
export const FINISHER: Omit<WorkflowDef, 'name'> = {
  summary: 'test only',
  end: 'done',
  writesOutside: false,
  needsProject: true,
  steps: [{ name: 'work', kind: 'agent', prompt: 'investigation' }, { name: 'done', kind: 'deterministic' }],
}
/** It merges like code, but needs no project, has no check step and uses the investigation prompt. */
export const SHIPPER: Omit<WorkflowDef, 'name'> = {
  summary: 'test only',
  end: 'merge',
  writesOutside: false,
  needsProject: false,
  steps: [{ name: 'work', kind: 'agent', prompt: 'investigation' }, { name: 'tests', kind: 'deterministic' }, { name: 'merge', kind: 'deterministic' }],
}

/** Runs `fn` with workflow `name` (as `def` says) in the registry; it is taken out again afterwards, even when `fn` throws. */
export async function withWorkflow<T>(name: string, def: Omit<WorkflowDef, 'name'>, fn: () => T | Promise<T>): Promise<T> {
  const reg = WORKFLOWS as Record<string, WorkflowDef>
  if (name in reg) throw new Error(`workflow ${name} already exists`)
  reg[name] = { ...def, name: fakeName(name) }
  try {
    return await fn()
  } finally {
    delete reg[name]
  }
}
