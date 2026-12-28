import type { SymccTask } from '../../types'
import { type Board, type BoardTask, patchTask, putTask, find, DEFAULT_AUTO_RETRIES, onTestFail, emptyBoard, withTimeline, tryEntry, endedBy, mergedThisTry, mergedDone, ranOverNote, shortSha, restartedAgent, workerIdOf, onTask } from '../board'
import { removeWorktree, worktreeDir } from './worktree'
import { drivenElsewhere } from './lead'
import { alreadyMerged } from './review'
import type { TurnLimit } from './merge-line'
import { S, stopped, movedAway, haltedAnywhere, movedRefused, beats } from './state'
import { type Host } from '../host'
import { load, change, now } from './store'
import { timed } from './slow-log'
import { tellLead } from './tell'

/**
 * Why a worker's turn ended (from turn.complete): answered, stopped, refused (with what the API said) or an API error.
 * `background`: the agent's background commands the host saw still running when its turn ended ([] for none);
 * absent when the host can't tell. A non-empty list with no hand-back report fails the try (ENDED_EARLY_NOTE); with a
 * report, the commands are stopped (`stopBackground`) and the hand-back goes on (T-724). The answer's text alone
 * (endedEarlyLine) only adds a warning (see warnEndedEarly).
 * `stopBackground`: when the host can, stops those commands of the agent (only its own, never by name) and answers how many it stopped.
 */
export type TurnEnd = { reason: TurnEndReason; refusal?: TurnRefusal; error?: string; background?: readonly string[]; stopBackground?: () => Promise<number> }
/** Why a turn ended: the model answered, it was interrupted, the model refused, or an error ended it. */
export type TurnEndReason = 'answer' | 'aborted' | 'refusal' | 'error'
/** What was said about a refusal that ended a turn: its category and explanation, each null when none was given. */
export type TurnRefusal = { category: string | null; explanation: string | null }

/**
 * T-883: whether a worker's session that ended with `end` ended because symcc itself stopped it: it ended on an error or
 * was cut off (never a real answer or a refusal), and some copy of symcc in this process told it to stop (haltedAnywhere,
 * movedRefused), or lead.json says another session drives the board now (a takeover or hand-over). A real API error with
 * no such stop is not one: it fails the try as before.
 */
export async function stoppedBySymcc(host: Host, agentId: string, end: TurnEnd): Promise<boolean> {
  if (end.reason !== 'error' && end.reason !== 'aborted') return false
  if (stopped.has(agentId) || haltedAnywhere().has(agentId) || movedRefused().has(agentId)) return true
  return drivenElsewhere(host).catch(() => false)
}

/**
 * T-740: whether agent `agentId` is not the worker of task `t`'s current try: the try names another worker, or it
 * names none yet while `agentId` worked on an earlier try (its hand-back belongs to that try, which already ended).
 * T-743: or `agentId` is the worker a restart symcc did itself stopped on this try (a new worker goes on with it).
 */
export function notThisTry(t: BoardTask, agentId: string): boolean {
  const last = t.runs?.at(-1)
  const cur = workerIdOf(t)
  if (cur && cur !== agentId) return true
  return cur !== agentId && (onTask({ runs: t.runs?.slice(0, -1) }, agentId) || restartedAgent(last, agentId))
}

/** Tasks dropped, paused or sent to the owner while their work was being checked: task id → what happened. */
export const stopAsked = new Map<string, string>()

/** Tasks whose check was stopped because symcc was disabled or the board paused: task id → why (e.g. "symcc was disabled"). */
export const offAsked = new Map<string, string>()

/** The check of task `id` has ended: forget a stop asked meanwhile, and remove the folder of a task dropped meanwhile. */
export async function endCheck(host: Host, id: string) {
  offAsked.delete(id)
  movedAway.delete(id)
  if (!stopAsked.has(id)) return
  stopAsked.delete(id)
  try {
    if (find(await load(host), id)?.status === 'dropped') await removeWorktree(host, id, worktreeDir(id))
  } catch {
    // the regular check removes leftover folders of dropped tasks (cleanupMerged)
  }
}

/** What withLimit gives back when the step ran over its limit. */
export const OVER = Symbol('over')

/**
 * Runs a checking and merging step (`run`) whose merge turns have a time limit of `ms` (none when null; see
 * stepLimit). `run` gets `gaveUp` (whether the step was given up), `over` (settles when it is) and `limit` (the
 * TurnLimit to hand to its merge turns, only with a limit). Returns the step's result, or OVER when it ran over:
 * then the step is left to end on its own, its errors ignored.
 */
export async function withLimit<T>(host: Host, ms: number | null, run: (gaveUp: () => boolean, over: Promise<unknown>, limit?: TurnLimit) => Promise<T>): Promise<T | typeof OVER> {
  let gaveUp = false
  let letGo = () => {}
  const over = new Promise<typeof OVER>(r => (letGo = () => r(OVER)))
  const limit = ms === null ? undefined : stepLimit(host, ms, () => ((gaveUp = true), letGo()))
  const step = run(() => gaveUp, over, limit)
  // with no limit (or no timer in this Claude Code) `over` never settles
  const how = await Promise.race([step, over])
  limit?.stop()
  if (how === OVER) step.catch(() => undefined)
  return how
}

/**
 * The time limit of a step's merge turns (one limit, see finishLimitMs): `over` runs once a turn has run `ms`.
 * The merge line starts it from zero when a turn begins and stops it when the turn ends, so waiting in line (and the
 * checker, which has its own limit) never counts. Nothing runs when this Claude Code has no timer.
 */
function stepLimit(host: Host, ms: number, over: () => void): TurnLimit {
  let fired = false
  let timer: { cancel(): void } | null = null
  const stop = () => void (timer?.cancel(), (timer = null))
  const fire = () => void (fired || ((fired = true), over()))
  return { start: () => void (stop(), fired || (timer = afterMs(host, ms, fire))), stop }
}

/** A one-time timer, if this Claude Code has one (host.clock.after); null when it has none. */
export function afterMs(host: Host, ms: number, f: () => void): { cancel(): void } | null {
  try {
    return host.clock.after(ms, f) ?? null
  } catch {
    return null
  }
}

/**
 * Task `id`'s merge turn (of try `tryNo`) ran over its limit (`limitMs`, see finishLimitMs) and was given up. While it is
 * still "doing" on that try, it is one normal failed try (ranOverTry): back to "todo" for a new try while it has
 * automatic retries left (its folder and branch are kept), else failed. Done instead when its work already reached its
 * branch. The lead is told once.
 */
export async function finishRanOver(host: Host, id: string, tryNo: number, limitMs: number) {
  const min = Math.round(limitMs / 60_000)
  const still = (t: BoardTask | undefined): t is BoardTask => t?.status === 'doing' && t.attempts === tryNo
  const before = find(await load(host).catch(() => null) ?? emptyBoard(), id)
  if (!still(before)) return
  const sha = mergedThisTry(before) ?? (S.gitState === 'ok' ? await alreadyMerged(host, before).catch(() => null) : null)
  const out = await change(host, x => {
    const cur = find(x, id)
    if (!still(cur)) return [x, null] as [Board, null]
    const retries = x.auto_retries ?? DEFAULT_AUTO_RETRIES
    const next = sha ? mergedDone(cur, sha, `sent back to todo (its checking and merging ran over ${min} min)`, now()) : ranOverTry(cur, min, retries)
    return [putTask(x, next), { t: cur, next, retries }] as [Board, { t: BoardTask; next: BoardTask; retries: number }]
  })
  if (!out) return
  const { t, next, retries } = out
  if (sha) tellLead(host, `✓ ${id} "${t.title}" is done: its checking and merging ran over ${min} minutes, but its work was already merged (${shortSha(sha)}).`, { kind: 'done' })
  else tellLead(host, ranOverText(next, min, retries))
}

/**
 * Task `t` after its merge turn ran over `min` minutes and was stopped: one normal failed try, like failing tests
 * (onTestFail). Back to "todo" with one automatic retry used while it has any of `retries` left, else failed. A try
 * still running ends as stopped; the task no longer waits for the owner's files (a new try merges again).
 */
export function ranOverTry(t: BoardTask, min: number, retries: number): BoardTask {
  const why = ranOverNote(min)
  return timeoutTry(t, retries, why, (retry, tries) => retry ? `${why}; a new try will look at it (${tries + 1} of ${retries})` : `${why}; nothing was merged (after ${tries} automatic ${tries === 1 ? 'retry' : 'retries'})`)
}

/**
 * T-1704: task `t` after a try of it timed out (`why`): one normal failed try, like failing tests (onTestFail). Back to
 * "todo" with one automatic retry used while it has any of `retries` left, else failed; its live state and test output
 * are cleared. `note(retry, tries)` gives the note (and timeline line) from whether it retries and the retries used so
 * far. A try still "doing" ends as stopped with `why`. Shared by ranOverTry and stuckTry (cleanup.ts).
 */
export function timeoutTry(t: BoardTask, retries: number, why: string, note: (retry: boolean, tries: number) => string): BoardTask {
  const { live: _l, test_output: _o, ...rest } = t
  const tries = t.test_tries ?? 0
  const retry = onTestFail(t, retries) === 'retry'
  const text = note(retry, tries)
  return { ...rest, status: retry ? 'todo' : 'failed', note: text, ...(retry ? { test_tries: tries + 1 } : {}), updated_at: now(), timeline: withTimeline(t.timeline, now(), tryEntry(t, 'failed', text, { reason: 'timeout' })), ...(t.status === 'doing' ? endedBy(t, now(), 'stopped', why) : {}) }
}

/** What the lead is told about task `t` (as ranOverTry left it, with `retries` automatic retries) after its merge turn ran over `min` minutes. */
export function ranOverText(t: BoardTask, min: number, retries: number): string {
  if (t.status === 'failed') return `✗ ${t.id} "${t.title}" failed: its checking and merging ran over ${min} minutes and was stopped, and it has no automatic retries left; nothing was merged. Its folder and branch are kept. Look at why the test commands are so slow or hang, then ${S.N.name} retry ${t.id}.`
  return `${t.id} "${t.title}": its checking and merging ran over ${min} minutes and was stopped, so it counts as a failed try; retrying on its own (${t.test_tries ?? 1} of ${retries}), its folder and branch kept. Nothing to do unless it keeps running over.`
}

/** A repeating timer, if this Claude Code has one (host.clock.every); null when it has none. */
export function everyMs(host: Host, ms: number, f: () => void, survivesEnd = false): { cancel(): void } | null {
  try {
    const t = host.clock.every(ms, f)
    const beat = {
      cancel() {
        beats.delete(beat)
        t.cancel()
      },
    }
    // T-1422: a merge's heartbeat (survivesEnd) goes on after sessionEnd until its merge ends, so a new copy after a
    // reload doesn't take the still-running merge for a lost one and merge the same branch a second time
    if (!survivesEnd) beats.add(beat)
    return beat
  } catch {
    return null
  }
}

/** Refreshes (`on`) or removes task `id`'s "being tested and merged" mark and its check step (Live.checking), only while it is still "doing" with try `tryNo`. */
export function markFinishing(host: Host, id: string, tryNo: number, on = true) {
  return timed(host, 'markFinishing', () => markFinishingNow(host, id, tryNo, on))
}

async function markFinishingNow(host: Host, id: string, tryNo: number, on: boolean) {
  // nothing to remove (the task already left "doing", which drops the mark): don't write the board
  if (!on && !hasMark(find(await load(host), id))) return
  await change(host, x => {
    const t = find(x, id)
    if (t?.status !== 'doing' || t.attempts !== tryNo || (!on && !hasMark(t))) return x
    const at = now()
    return patchTask(x, id, { live: { checking: on ? { ...(t.live?.checking ?? { step: 'prep' as const }), at } : undefined } }, t.updated_at)
  })
}
const hasMark = (t: BoardTask | undefined) => !!t?.live?.checking

/** Refreshes (`on`) or removes the check step of task `id` (an approve or a merge waiting for files), only while it is still `status` with try `tryNo`. */
export async function markChecking(host: Host, id: string, status: SymccTask['status'], tryNo: number, on = true) {
  if (!find(await load(host), id)?.live?.checking) return
  await change(host, x => {
    const t = find(x, id)
    if (!t?.live?.checking || t.status !== status || t.attempts !== tryNo) return x
    return patchTask(x, id, { live: { checking: on ? { ...t.live.checking, at: now() } : undefined } }, t.updated_at)
  })
}

/**
 * Starts the next workers: the pump of workers.ts, set there when that file loads. finish.ts needs it but can't import
 * workers.ts (workers.ts imports finish.ts), so it goes through this.
 */
export const startNext: { pump: (host: Host) => Promise<void>; retest: (host: Host, id: string) => Promise<void> } = { pump: async () => {}, retest: async () => {} }

/** `cur` is still "doing" on the same try as `was` (same agent, if any, and same run): nothing took it over or ended it meanwhile. */
export function sameTry(cur: BoardTask, was: BoardTask, agentId?: string) {
  return cur.status === 'doing' && workerIdOf(cur) === workerIdOf(was) && (agentId === undefined || (workerIdOf(cur) ?? agentId) === agentId) && (cur.runs?.length ?? 0) === (was.runs?.length ?? 0) && cur.runs?.[cur.runs.length - 1]?.started === was.runs?.[was.runs.length - 1]?.started
}
