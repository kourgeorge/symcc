// T-1720: work only the driving session runs (a merge, run now, a scout run) asked by a follow-only session (the MCP server).
// The follow-only session does its normal checks, then writes a DriverRequest on the board (sendToDriver) and answers at
// once; the driver (`symcc serve`) takes each request off the board on its next pump (takeDriverRequests), runs it as a
// local call would, and tells the lead the outcome through the usual lead news.
import { type Board, type BoardTask, type DriverRequest, find, isFinished, parseLead, LEAD_STALE_MS, modeOf, workerIdOf, stoppedEntry, withTimeline } from '../board'
import { type Host } from '../host'
import { S, workers, queuedWorkers, finishing, approving, scoutRuns, onHere } from './state'
import { haltWorkers, haltScouts, stopTask } from './board-mode'
import { haltChecker } from './checker'
import { stopAsked } from './limits'
import { removeWorktree, worktreeDir } from './worktree'
import { stopChecks } from './workers'
import { change, load, now } from './store'
import { readLeadText } from './lead'
import { tellLead } from './tell'
import { approve, mergeWaiting } from './approve'
import { moveStage } from './move'
import { runNowTool } from './task-tools'
import { runScoutNow } from './scouts'

const label = (r: DriverRequest) => (r.action === 'scout' ? `scout ${r.id}: run` : `${r.id}: ${r.action === 'run' ? 'run now' : r.action === 'move' ? `move to ${r.stage}` : r.action}`)

/** Whether a session drives this board now (a fresh heartbeat in lead.json: `symcc serve`, or an editor window). */
async function driverRuns(host: Host): Promise<boolean> {
  return Date.now() - (parseLead(await readLeadText(host))?.heartbeat ?? 0) < LEAD_STALE_MS
}

/**
 * A follow-only session (S.followOnly) hands `req` to the driver: written on the board under the normal lock (one
 * request per action and id), answered at once. With no driver running, nothing is written and the answer says so.
 */
export async function sendToDriver(host: Host, req: DriverRequest): Promise<string> {
  if (!(await driverRuns(host))) return `${label(req)} was not sent: no \`symcc serve\` is running here, so nothing runs; start it with \`symcc serve\` and ask again.`
  await change(host, x => ({ ...x, driver_requests: [...(x.driver_requests ?? []).filter(r => !(r.action === req.action && r.id === req.id)), req] }))
  return `${label(req)} sent to symcc serve; see news`
}

/** Runs one request as a local call would; the answer is its text. */
async function runRequest(host: Host, r: DriverRequest): Promise<string> {
  if (r.action === 'approve') return approve(host, r.id)
  if (r.action === 'merge') return mergeWaiting(host, r.id)
  if (r.action === 'run') return runNowTool(host, r.id, r.anyway === true)
  if (r.action === 'scout') return runScoutNow(host, r.id)
  return moveStage(host, r.id, r.stage ?? 'tests') // move: the lead's move to tests or check, run here as a local call would
}

/**
 * The driving session takes every request off the board (claimed under the lock, so none runs twice) and runs each
 * one without waiting, so a long merge never holds the pump. What it answers reaches the lead as news, unless the task
 * ended up done (its merge told the lead already).
 */
export async function takeDriverRequests(host: Host): Promise<void> {
  if (!S.driving || S.followOnly) return
  const mine = await change(host, (x: Board) => {
    if (!x.driver_requests?.length) return [x, [] as DriverRequest[]] as [Board, DriverRequest[]]
    const { driver_requests, ...rest } = x
    return [rest as Board, driver_requests] as [Board, DriverRequest[]]
  })
  for (const r of mine) {
    void runRequest(host, r)
      .catch((err: Error) => `failed: ${err.message}`)
      .then(async out => {
        const t = r.action === 'scout' ? undefined : find(await load(host), r.id)
        if (t && isFinished(t) && t.status === 'done') return
        tellLead(host, `${label(r)} (asked through the MCP server): ${out}`)
      })
      .catch(() => undefined)
  }
}

/** What a task's check or merge stops for, when the board says so (a follow-only session wrote it); '' when it goes on. */
function checkStopWhy(t: BoardTask | undefined, merging: boolean): string {
  if (!t) return ''
  if (t.status === 'dropped') return 'dropped'
  if (t.status === 'paused') return 'paused'
  // a waiting task is only stopped when the lead asked the owner (a worker's question or a file request ends its own check)
  if (!merging && t.status === 'waiting' && t.ask?.by === 'lead') return 'sent to the owner'
  return ''
}

let wasPaused = false
/** Forgets that the board was paused (tests). */
export const forgetPaused = () => { wasPaused = false }
/** T-1724: this session set the board mode itself (its own stops are already done), so a pause it wrote is not "just paused" later. */
export const notePausedHere = (paused: boolean) => { wasPaused = paused }

/**
 * T-1723: the driving session lines its own agents up with the board. A follow-only session (the MCP server) pauses,
 * drops, asks, restarts or changes the board's mode, but the agents live here, so nothing it wrote stopped them. Every
 * worker whose task is no longer "doing", or whose try changed, is stopped; so is every check or merge
 * of a dropped or paused task (the check ends with no verdict; a dropped task's folder is removed then). A paused board
 * or a disabled symcc stops every worker, scout and check (a merge the owner approved goes on). The board is already
 * as the other session wrote it, so only the agents are stopped, except that a paused or disabled board puts the stopped
 * tasks back to "todo", as the local actions do.
 */
export async function reconcileOwn(host: Host, b: Board): Promise<void> {
  if (!S.driving || S.followOnly) return
  // a board that was paused before stays paused with Run now's tasks running (T-954): only the change to paused stops everything
  const justPaused = modeOf(b) === 'paused' && !wasPaused
  wasPaused = modeOf(b) === 'paused'
  if (!workers.size && !queuedWorkers.size && !finishing.size && !approving.size && !scoutRuns.size) return
  if (justPaused || !onHere(b)) {
    const why = justPaused ? 'the board was paused' : `${S.N.name} was disabled`
    await haltWorkers(host, why, undefined, async (w, queued) => {
      await change(host, x0 => stopTask(x0, w.task, queued, why, x => {
        const cur = queued ? undefined : find(x, w.task)
        return { status: 'todo', note: `stopped: ${why}; continues when work runs again`, ...(cur ? { timeline: withTimeline(cur.timeline, now(), stoppedEntry(cur, why)) } : {}) }
      }))
    })
    await haltScouts(host, why)
    for (const id of (await stopChecks(host, why, false)).back) await haltChecker(host, id, why)
    return
  }
  const stale = new Set<string>()
  for (const [agentId, w] of workers) {
    const t = find(b, w.task)
    const mine = !t || t.status === 'doing' // (not the live session: after a /clear the old id stays on the task while its worker runs on)
    const other = t ? workerIdOf(t) : undefined
    if (!mine || (other && other !== agentId)) stale.add(w.task)
  }
  for (const w of queuedWorkers.values()) {
    const t = find(b, w.task)
    if (t && t.status !== 'doing') stale.add(w.task)
  }
  if (stale.size) {
    await haltWorkers(host, 'the task was changed on the board', w => stale.has(w.task))
    for (const id of stale) if (find(b, id)?.status === 'dropped') await removeWorktree(host, id, worktreeDir(id)).catch(() => undefined)
  }
  for (const [ids, merging] of [[finishing, false], [approving, true]] as const) {
    for (const id of [...ids]) {
      if (stopAsked.has(id)) continue
      const why = checkStopWhy(find(b, id), merging)
      if (!why) continue
      stopAsked.set(id, why)
      await haltChecker(host, id, `the task was ${why}`)
    }
  }
}
