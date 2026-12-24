// T-1720: work only the driving session runs (a merge, run now, a scout run) asked by a follow-only session (the MCP server);
// T-1911: run now and a scout run are asked the same way by any window that doesn't drive.
// The asking session does its normal checks, then writes a DriverRequest on the board (sendToDriver) and answers at
// once; the driver (`symcc serve` or the driving window) takes each request off the board on its next pump (takeDriverRequests), runs it as a
// local call would, and tells the lead the outcome through the usual lead news.
// T-1915: approve, merge, a move to tests or check, a note and "Stop it" too (anotherDrives); with nothing driving a window does them itself.
// T-1913: each request says who asked (`from`) and when (`at`); one older than REQUEST_STALE_MS is dropped, not run, and
// the outcome is also written on the board for the asking window (driver_replies), which shows it once.
import { type Board, type BoardTask, type DriverRequest, type Lead, find, isFinished, parseLead, LEAD_STALE_MS, modeOf, workerIdOf, withTimeline, patchTask, handedBack, endedBy, stopEnd, changeRestartWhy, changeRestartLine, STEER_TEXT, WRAP_UP_TEXT } from '../board'
import { type Host } from '../host'
import { S, workers, queuedWorkers, finishing, approving, scoutRuns, onHere } from './state'
import { haltWorkers, haltScouts, backToTodo, stopWorker, unclaimIfQueued } from './board-mode'
import { haltChecker } from './checker'
import { stopAsked } from './limits'
import { removeWorktree, worktreeDir, cleanMergedWork } from './worktree'
import { stopChecks, pump } from './workers'
import { change, load, now } from './store'
import { readLeadText } from './lead'
import { tellLead } from './tell'
import { approve, mergeWaiting } from './approve'
import { moveStage } from './move'
import { runNowTool } from './task-tools'
import { runScoutNow } from './scouts'

const label = (r: DriverRequest) => (r.action === 'scout' ? `scout ${r.id}: run` : `${r.id}: ${r.action === 'run' ? 'run now' : r.action === 'move' ? `move to ${r.stage}` : r.action === 'send' ? (r.text === 'wrap-up' ? '"time is up" for its running worker' : 'note for its running worker') : r.action}`)
// one request per action and id, except notes: each note is sent
const sameRequest = (r: DriverRequest, req: DriverRequest) => r.action === req.action && r.id === req.id && (req.action !== 'send' || (req.text !== 'note' && r.text === req.text))

/** T-1913: the app name a follow-only session (the MCP server) asks with. */
const MCP_APP = 'MCP server'
/** T-1913: a request older than this when the driver takes it is dropped, not run (its driver may have died long ago). */
export const REQUEST_STALE_MS = 10 * 60_000
/** T-1913: a reply no window took within this time is left out when the board gets the next one. */
const REPLY_KEEP_MS = 60 * 60_000
/** T-1913: the clock requests are stamped and aged with (tests pin it). */
export const requestClock = { now: (): number => Date.now() }

/** T-1913: who asked `r`, in words; a request from before T-1913 (no `from`) was asked through the MCP server. */
export function askerWords(r: DriverRequest): string {
  const f = r.from
  if (!f) return 'through the MCP server'
  if (f.app === MCP_APP) return 'through the MCP server'
  return `by ${f.app}${f.name ? ` "${f.name}"` : ''} (session ${f.session.slice(0, 8)})`
}

/** The session that drives this board now (a fresh heartbeat in lead.json: `symcc serve`, or an editor window), or null. */
async function liveLead(host: Host): Promise<Lead | null> {
  const l = parseLead(await readLeadText(host))
  return l && Date.now() - l.heartbeat < LEAD_STALE_MS ? l : null
}

/**
 * T-1915: whether this session hands driver work (a merge, a move to tests or check, a note or "Stop it" for a running
 * worker) to the driver: a follow-only session always does; any other window only while another session drives. With
 * nothing driving, a window does the work itself as before.
 */
export async function anotherDrives(host: Host): Promise<boolean> {
  if (S.followOnly) return true
  if (S.driving) return false
  const l = await liveLead(host)
  return !!l && l.session !== S.me
}

/** T-1911: the driving window in words: its name when lead.json has one; the MCP server's unnamed driver is `symcc serve`. */
const driverWords = (l: Lead) => (l.name ? `the driving window "${l.name}" (session ${l.session.slice(0, 8)})` : S.followOnly ? 'symcc serve' : `the driving window (session ${l.session.slice(0, 8)})`)

/**
 * T-1938: when another session drives (its board watch stops its own work within seconds of a pause or disable written
 * here), "<driver> stops its work within a few seconds"; '' when this session drives or nothing does.
 */
export async function driverStopsText(host: Host): Promise<string> {
  if (!(await anotherDrives(host))) return ''
  const l = await liveLead(host)
  return l && l.session !== S.me ? `${driverWords(l)} stops its work within a few seconds` : ''
}

/**
 * A session that doesn't drive (T-1911: any window, not only the follow-only MCP server) hands `req` to the driver:
 * written on the board under the normal lock (one request per action and id), answered at once. With no driver
 * running, nothing is written and the answer says so. `also` is the board change that goes with it, written in the
 * same change (T-1729); when it returns null nothing is written (the task is no longer as it was).
 */
export async function sendToDriver(host: Host, req0: DriverRequest, also?: (x: Board) => Board | null): Promise<string> {
  const name = S.followOnly ? undefined : await host.session.name?.().catch(() => undefined)
  const req: DriverRequest = { ...req0, from: { session: S.me, app: S.followOnly ? MCP_APP : S.W.app, ...(name ? { name } : {}) }, at: requestClock.now() }
  const lead = await liveLead(host)
  if (!lead) return S.followOnly
    ? `${label(req)} was not sent: nothing drives this board (no \`symcc serve\` is running here), so nothing runs; start it with \`symcc serve\` and ask again.`
    : `${label(req)} was not sent: nothing drives this board (no window drives it now), so nothing was asked; run /${S.N.name}-drive here and ask again.`
  const sent = await change(host, x0 => {
    const x = also ? also(x0) : x0
    if (!x) return [x0, false] as [Board, boolean]
    return [{ ...x, driver_requests: [...(x.driver_requests ?? []).filter(r => !sameRequest(r, req)), req] }, true] as [Board, boolean]
  })
  return sent ? `${label(req)} sent to ${driverWords(lead)}; see news` : `${label(req)} was not sent: ${req.id} changed meanwhile; nothing was written`
}

/**
 * T-1729: a `send` request, run by the driver: task `r.id`'s running worker (here) gets the lead's note (STEER_TEXT) or
 * its "time is up" (WRAP_UP_TEXT). A note that can't be sent (no such worker here, or the send fails) restarts the task
 * as a local change would (the note is already in its details); a wrap-up that can't be sent still stops the worker
 * after its grace (the board says wrap_up).
 */
async function runSend(host: Host, r: DriverRequest): Promise<string> {
  const t = find(await load(host), r.id)
  const agents = t?.status === 'doing' && !handedBack(t) && t.live?.phase !== 'checker' ? [...workers].filter(([, w]) => w.task === r.id).map(([a]) => a) : []
  const text = r.text === 'wrap-up' ? WRAP_UP_TEXT : STEER_TEXT(r.note ?? '')
  let why = agents.length ? '' : 'the driver has no running worker for it'
  if (agents.length) {
    try {
      for (const a of agents) await host.agents.send(a, text)
      return r.text === 'wrap-up' ? 'its worker was told to write down what it has and hand back' : 'sent to its running worker (no restart)'
    } catch (err) {
      why = `the send failed (${(err as Error)?.message ?? err})`
    }
  }
  if (r.text === 'wrap-up') return `not sent: ${why}; it is stopped when its time is up`
  if (t?.status !== 'doing') return `not sent: ${why}; ${r.id} is not running, the note is in its details for its next try`
  // its worker handed back (or its check runs): a local change refuses such a task, so this one is not restarted either
  const checking = (x: BoardTask) => handedBack(x) || x.live?.phase === 'checker' || finishing.has(r.id) || approving.has(r.id)
  const kept = `not sent: its worker already handed back and its work is being checked; the note is in its details for a later try`
  if (checking(t)) return kept
  const queued = await stopWorker(host, r.id, 'the task changed')
  let skipped = false
  await change(host, x0 => {
    const x = unclaimIfQueued(x0, r.id, queued)
    const cur = find(x, r.id)
    if (!cur || cur.status !== 'doing') return x
    if (checking(cur)) { skipped = true; return x }
    const restart = queued ? {} : { ...endedBy(cur, now(), ...stopEnd(changeRestartWhy(['details']))), timeline: withTimeline(cur.timeline, now(), ['restarted', changeRestartLine(cur, ['details']), { try: Number(cur.attempts) || 0, reason: 'changed' }]) }
    return patchTask(x, r.id, { status: 'todo', note: 'changed; restarting', ...restart }, now(), S.N.dir)
  })
  void pump(host)
  if (skipped) return kept
  return `not sent: ${why}; so it restarts with the note`
}

/** Runs one request as a local call would; the answer is its text. */
async function runRequest(host: Host, r: DriverRequest): Promise<string> {
  if (r.action === 'approve') return approve(host, r.id)
  if (r.action === 'merge') return mergeWaiting(host, r.id)
  if (r.action === 'run') return runNowTool(host, r.id, r.anyway === true)
  if (r.action === 'scout') return runScoutNow(host, r.id)
  if (r.action === 'send') return runSend(host, r)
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
    const age = r.at === undefined ? 0 : requestClock.now() - r.at
    const run = age > REQUEST_STALE_MS ? Promise.resolve(`dropped: asked ${Math.round(age / 60_000)} min ago`) : runRequest(host, r)
    void run
      .catch((err: Error) => `failed: ${err.message}`)
      .then(async out => {
        const line = `${label(r)} (asked ${askerWords(r)}): ${out}`
        await replyTo(host, r, line)
        const t = r.action === 'scout' ? undefined : find(await load(host), r.id)
        if (t && isFinished(t) && t.status === 'done') return
        tellLead(host, line)
      })
      .catch(() => undefined)
  }
}

/**
 * T-1913: the outcome goes on the board for the window that asked (a follower redraws on a board change and shows it
 * once, see takeReplies in lead.ts). Not for a request from before T-1913, one this window asked itself, or the MCP
 * server's (it reads lead-news.jsonl). Replies no window took for an hour are left out.
 */
async function replyTo(host: Host, r: DriverRequest, text: string): Promise<void> {
  const to = r.from?.session
  if (!to || to === S.me || r.from?.app === MCP_APP) return
  const at = requestClock.now()
  await change(host, (x: Board) => ({ ...x, driver_replies: [...(x.driver_replies ?? []).filter(y => at - y.at < REPLY_KEEP_MS), { to, text, at }] }))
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
 * of a dropped or paused task (the check ends with no verdict; a dropped task's folder is removed then; T-1925: so is
 * the folder, and the branch when merged, of a task marked as merged outside the board while its worker ran here). A paused board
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
    await haltWorkers(host, why, undefined, backToTodo(host, why, `stopped: ${why}; continues when work runs again`))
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
    for (const id of stale) {
      const t = find(b, id)
      if (t?.status === 'dropped') await removeWorktree(host, id, worktreeDir(id)).catch(() => undefined)
      // T-1925: done while its worker ran here (a window that follows marked it merged outside the board): cleaned up
      // here, as markMerged would (a folder with changes is kept; deleteMergedBranch keeps a branch not all in its target)
      else if (t?.status === 'done') await cleanMergedWork(host, t).catch(() => undefined)
    }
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
