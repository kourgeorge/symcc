// T-1889: the stages a task passes on its way to the merge (work → check → queue → tests → you → done), defined once:
// their order, ids, words, short forms, which ones an agent works at, and which stage a check phase counts as. The Live
// lanes' stepper (live.ts), the Branches rows (live-branches.ts) and every host take their stage words from here.
import type { PhaseStage } from './phase'

/** A stage's id, in the order a task passes them. */
export type StageId = 'work' | 'check' | 'queue' | 'tests' | 'you' | 'done'
/** One stage: its word, its shorter forms (narrower first: "wrk", then "w"), and whether an agent works there. */
export type Stage = { id: StageId; label: string; short: readonly [string, string]; agent: boolean }

/** Every stage, in order. 'you' (the owner reads and approves) sits before 'done' on a task that needs review; 'done' ends
 *  every lane, an investigation's too (work → done). */
export const LANE_STAGES: readonly Stage[] = [
  { id: 'work', label: 'work', short: ['wrk', 'w'], agent: true },
  { id: 'check', label: 'check', short: ['chk', 'c'], agent: true },
  { id: 'queue', label: 'queue', short: ['que', 'q'], agent: false },
  { id: 'tests', label: 'tests', short: ['tst', 't'], agent: false },
  { id: 'you', label: 'you', short: ['you', 'y'], agent: false },
  { id: 'done', label: 'done', short: ['done', 'd'], agent: false },
]
/** The stage ids in order. */
export const STAGE_IDS: readonly StageId[] = LANE_STAGES.map(s => s.id)
/** The mark after a stage's word where an agent works (work✧, check✧): those stages need an agent slot. */
export const STAGE_AGENT_MARK = '✧'
/** Each stage's word ("work", "check", "queue", "tests", "you", "done"). */
export const LANE_STAGE_LABEL = Object.fromEntries(LANE_STAGES.map(s => [s.id, s.label])) as Record<StageId, string>
/** The stage a doing task is shown at when it can't be known. */
export const STAGE_FALLBACK: StageId = 'work'

const labelSet = (form: (s: Stage) => string, marked: boolean) =>
  Object.fromEntries(LANE_STAGES.map(s => [s.id, form(s) + (marked && s.agent ? STAGE_AGENT_MARK : '')])) as Record<StageId, string>
/** The stage names over the lanes, widest first: "work✧", "wrk✧", "w✧", then "w" without the agent mark. */
export const STAGE_LABEL_SETS: readonly Record<StageId, string>[] = [
  labelSet(s => s.label, true),
  labelSet(s => s.short[0], true),
  labelSet(s => s.short[1], true),
  labelSet(s => s.short[1], false),
]

/** The stage a task's phase stage counts as: prep counts at check when the checker is on (it comes just before it), else at work. */
export function stageOfPhase(stage: PhaseStage, checker: boolean): StageId {
  switch (stage) {
    case 'worker':
      return 'work'
    case 'prep':
    case 'checker':
      return checker ? 'check' : 'work'
    case 'queue':
      return 'queue'
    case 'test':
      return 'tests'
    case 'merge':
      return 'done'
  }
}
