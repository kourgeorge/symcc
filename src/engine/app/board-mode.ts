// Board mode and stopping: pausing / resuming the board, disabling / enabling symcc, stopping workers (one, all, or
// before the host quits). Split out of workers.ts (T-603); it imports from workers.ts, never the other way.
import type { SymccMode } from '../../types'
import { settingShown, type Board, leadWaits, modeOf, symccOn, patchTask, find, workerName, setMode, modeText, setEnabled, openOnStart, stoppedEntry, withTimeline, endedBy, type TaskPatch } from '../board'
import { haltCheckers } from './checker'
import { publish } from './lead'
import { S, workers, queuedWorkers, type Worker, halt, scoutRuns, scoutState, leadQueue, urgentLines, lineKinds, readyLines, meanwhile, sayQueue } from './state'
import type { Host } from '../host'
import { openPane } from './open'
import { cancelStarts } from './starts'
import { load, change, now } from './store'
import { notePausedHere, driverStopsText } from './driver-requests'
import { tellLead } from './tell'
import { sayNeedsYou } from './voice'
import { pump, stopChecks, stoppedChecksText, onPurpose, unclaimed } from './workers'

/** Stops the workers `which` picks (all by default), one by one; `then` runs after each is told to stop. */
export async function haltWorkers(host: Host, why: string, which: (w: Worker) => boolean = () => true, then?: (w: Worker, queued: boolean) => Promise<unknown>): Promise<string[]> {
  const queued: string[] = []
  for (const [agentId, w] of [...workers]) {
    if (!which(w)) continue
    onPurpose.set(w.task, 0)
    workers.delete(agentId)
    await halt(host, agentId, why)
    await then?.(w, false)
  }
  // the workers still waiting in the start queue are stopped too: taken back out, so they never start
  for (const w of [...queuedWorkers.values()]) {
    if (!which(w)) continue
    onPurpose.set(w.task, 0)
    queuedWorkers.delete(w.task)
    cancelStarts(a => a.kind === 'worker' && a.name === workerName(S.N.name, w.task), why)
    queued.push(w.task)
    await then?.(w, true)
  }
  return queued
}

/** T-1579: board `x` with task `id`'s claim undone when `queued` (its worker never started, so no try ran); else `x` as it is. */
export function unclaimIfQueued(x: Board, id: string, queued: boolean): Board {
  if (!queued) return x
  return { ...x, tasks: x.tasks.map(t => (t.id === id && t.status === 'doing' && t.live?.phase === 'claimed' ? unclaimed(t, now()) : t)) }
}

/** Task `id` stopped for `why`: a queued (never-started) worker's claim is undone, else its open run ends as stopped. */
export function stopTask(x0: Board, id: string, queued: boolean, why: string, patch: (x: Board) => TaskPatch, dir?: string): Board {
  const x = unclaimIfQueued(x0, id, queued)
  return patchTask(x, id, { ...patch(x), ...(queued ? {} : endedBy(find(x, id), now(), 'stopped', why)) }, now(), dir)
}

/**
 * T-1728: the step after a worker is told to stop for `why`: its task goes back to "todo" with `note` and, when the
 * worker ran, a stopped line on the timeline. `also` runs first (e.g. to collect the stopped ids).
 */
export function backToTodo(host: Host, why: string, note: string, also?: (w: Worker) => void): (w: Worker, queued: boolean) => Promise<unknown> {
  return async (w, queued) => {
    also?.(w)
    await change(host, x0 =>
      stopTask(x0, w.task, queued, why, x => {
        // the stopped line reads the still-open run, so it is built here, before stopTask ends that run
        const cur = queued ? undefined : find(x, w.task)
        return { status: 'todo', note, ...(cur ? { timeline: withTimeline(cur.timeline, now(), stoppedEntry(cur, why)) } : {}) }
      }),
    )
  }
}

/** Stops every worker, then every scout run; `then` runs after each worker is told to stop. */
export async function haltAll(host: Host, why: string, then?: (w: Worker, queued: boolean) => Promise<unknown>) {
  await haltWorkers(host, why, undefined, then)
  await haltScouts(host, why)
  await haltCheckers(host, why)
  // scouts and checkers still waiting in the start queue never start
  cancelStarts(a => a.kind !== 'worker', why)
}

/** Stops every running scout. */
export async function haltScouts(host: Host, why: string) {
  for (const agentId of [...scoutRuns.keys()]) await halt(host, agentId, why)
  scoutRuns.clear()
  for (const s of scoutState.values()) s.running = false
}

/** Stops the task's worker; answers whether it was still waiting in the start queue (never started, see unclaimIfQueued). */
export async function stopWorker(host: Host, taskId: string, why: string): Promise<boolean> {
  const queued = await haltWorkers(host, why, w => w.task === taskId)
  await publish(host, await load(host))
  return queued.includes(taskId)
}

/**
 * Sets the board mode to `m`; `who` is said in the notes of stopped tasks. "paused" stops every
 * worker and scout at once (their tasks go back to "todo" and continue when work runs again);
 * "review" or "auto" from "paused" starts work again. Going to "auto" does not merge tasks already
 * in review. Returns one short line: the new mode, what it means, and what happened.
 */
export async function setBoardMode(host: Host, m: SymccMode, who: string): Promise<string> {
  const before = modeOf(await load(host))
  const b = await change(host, x => {
    const y = setMode(x, m)
    return [y, y] as [Board, Board]
  })
  notePausedHere(m === 'paused')
  const extra: string[] = []
  // T-1659: in review the owner decides: every wait the lead was to decide becomes the owner's question ("needs you")
  if (m === 'review') {
    const handed = leadWaits(b)
    for (const t of handed) await change(host, x => patchTask(x, t.id, { note: 'waiting for you', ask: { ...t.ask!, for_lead: undefined } }, now()))
    if (handed.length) {
      const nb = await load(host)
      for (const t of handed) sayNeedsYou(host, nb, t, t.ask!.text)
      extra.push(`${handed.map(t => t.id).join(', ')} now ${handed.length === 1 ? 'waits' : 'wait'} for you`)
    }
  }
  if (m === 'paused') {
    const ids: string[] = []
    const why = `${who} paused the board`
    await haltAll(host, why, backToTodo(host, why, `stopped by ${who}; continues when the board runs again`, w => ids.push(w.task)))
    if (ids.length) extra.push(`stopped ${ids.join(', ')}`)
    const checks = stoppedChecksText(await stopChecks(host, 'the board was paused'))
    if (checks) extra.push(checks)
    // T-1938: the workers run in the driving window, which stops them within seconds of seeing the pause
    const there = await driverStopsText(host).catch(() => '')
    if (there) extra.push(there)
    await publish(host, await load(host))
  } else {
    const inReview = b.tasks.filter(t => t.status === 'review').length
    if (m === 'auto' && inReview) extra.push(`${inReview} already in review still ${inReview === 1 ? 'waits' : 'wait'} for approve or reject`)
    if (before === 'paused') extra.push('work starts again')
    void pump(host)
  }
  return [modeText(m), ...extra].join('; ')
}

/** Drops every board update waiting for the lead (its queue, "Meanwhile" lines, timer) and the lines waiting to be said. */
export function dropLeadUpdates() {
  leadQueue.splice(0)
  meanwhile.splice(0)
  S.leadTimer?.cancel()
  S.leadTimer = null
  S.leadRoutineTimer?.cancel()
  S.leadRoutineTimer = null
  S.leadHoldTimer?.cancel()
  S.leadHoldTimer = null
  S.ownerTurnOpen = false
  urgentLines.clear()
  lineKinds.clear()
  readyLines.clear()
  sayQueue.splice(0)
}

/**
 * Enables or disables the whole plugin (/<name>-enable, /<name>-disable, the enabled setting). Disabled: every
 * worker and scout stops (their tasks go back to "todo"), nothing new starts, the lead is not
 * told anything and the lead's guide leaves the system prompt from the next message. The board,
 * its mode, tasks and scouts are kept, so enabling brings everything back as it was.
 */
export async function setSymcc(host: Host, on: boolean): Promise<string> {
  const before = symccOn(await load(host))
  // (T-540) disabling counts from now: a board update waiting for its moment (tellLead's timer) must not go out while the
  // board write and the stops below run, or the lead gets it next to the /<name>-disable answer
  // (nor a new one queued meanwhile: tellLead sends nothing once enabledNow is false)
  const was = S.enabledNow
  if (!on) {
    S.enabledNow = false
    dropLeadUpdates()
  }
  const b = await change(host, x => {
    const y = setEnabled(x, on)
    return [y, y] as [Board, Board]
  }).catch(err => {
    S.enabledNow = was
    throw err
  })
  S.enabledNow = on && !S.offHere
  if (!on) {
    const ids: string[] = []
    await haltAll(host, `you disabled ${S.N.name}`, backToTodo(host, `${S.N.name} was disabled`, `stopped: ${S.N.name} was disabled; continues when it is enabled again`, w => ids.push(w.task)))
    const checks = stoppedChecksText(await stopChecks(host, `${S.N.name} was disabled`))
    dropLeadUpdates()
    await publish(host, await load(host))
    const stopped = `${ids.length ? ` Stopped ${ids.join(', ')}.` : ''}${checks ? ` ${checks[0]!.toUpperCase()}${checks.slice(1)}.` : ''}`
    const thereText = await driverStopsText(host).catch(() => '')
    const there = thereText ? ` ${thereText[0]!.toUpperCase()}${thereText.slice(1)}.` : ''
    return `${S.N.name} is ${before ? 'now ' : 'already '}disabled: ${S.W.assistant} works as normal from your next message. The board, tasks and scouts are kept.${stopped}${there} Turn it back on with /${S.N.name}-enable.`
  }
  await publish(host, b)
  void pump(host)
  // T-841: turning symcc back on opens the board panel by itself (unless open_on_start is off or it is open already)
  if (!before && !S.offHere && openOnStart(b)) {
    const open = await host.ui.panes().then(ps => ps.some(p => p.id === S.N.pane && p.isShown), () => false)
    if (!open) await openPane(host, { tab: 'live', focus: false, quiet: true })
  }
  if (!before) tellLead(host, `The owner enabled ${S.N.name} again with /${S.N.name}-enable. You are the lead again; the board is in mode ${modeOf(b)}.`)
  // (T-571) a paused board (/<name>-settings mode paused) is not the same as a disabled symcc: the strip shows "⏸ paused"
  // for it, and /<name>-enable (which only enables symcc itself) keeps the mode, so say plainly why nothing starts yet
  const paused = modeOf(b) === 'paused' ? ` ${S.N.name} itself is enabled, but the board is paused, so no work starts; start work with /${S.N.name}-settings mode review or /${S.N.name}-settings mode auto.` : ''
  return `${S.N.name} is ${before ? 'already ' : ''}enabled, in mode ${settingShown('mode', modeOf(b))}: ${modeText(modeOf(b))}.${paused}`
}

/**
 * The host is about to quit (`why`, e.g. a command line that stops waiting): every worker, scout and checker of this
 * copy is stopped, and the tasks they worked on go back to "todo" (their folders and branches are kept), so the next
 * run starts them again instead of finding them "doing" with no worker. Answers the ids of the tasks put back.
 */
export async function stopForQuit(host: Host, why: string): Promise<string[]> {
  const ids: string[] = []
  await haltAll(host, why, async (w, queued) => {
    ids.push(w.task)
    await change(host, x => {
      // T-2178 (T-1579): a worker that never started gets its claim undone, not a stopped try
      if (queued) return unclaimIfQueued(x, w.task, true)
      const cur = find(x, w.task)
      if (cur?.status !== 'doing') return x
      return patchTask(x, w.task, { status: 'todo', note: `stopped: ${why}; continues on the next run`, timeline: withTimeline(cur.timeline, now(), stoppedEntry(cur, why)), ...endedBy(cur, now(), 'stopped', why) }, now())
    })
  })
  ids.push(...(await stopChecks(host, why)).back)
  if (ids.length) await publish(host, await load(host))
  return ids
}
