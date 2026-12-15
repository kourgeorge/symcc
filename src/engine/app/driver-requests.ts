// T-1720: work only the driving session runs (a merge, run now, a scout run) asked by a follow-only session (the MCP server).
// The follow-only session does its normal checks, then writes a DriverRequest on the board (sendToDriver) and answers at
// once; the driver (`symcc serve`) takes each request off the board on its next pump (takeDriverRequests), runs it as a
// local call would, and tells the lead the outcome through the usual lead news.
import { type Board, type DriverRequest, find, isFinished, parseLead, LEAD_STALE_MS } from '../board'
import { type Host } from '../host'
import { S } from './state'
import { change, load } from './store'
import { readLeadText } from './lead'
import { tellLead } from './tell'
import { approve, mergeWaiting, mergeFinished } from './approve'
import { runNowTool } from './task-tools'
import { runScoutNow } from './scouts'

const label = (r: DriverRequest) => (r.action === 'scout' ? `scout ${r.id}: run` : `${r.id}: ${r.action === 'run' ? 'run now' : r.action}`)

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
  // tests: the lead's move to the tests stage (the task is in review), merged with the tests forced
  const b = await load(host)
  const t = find(b, r.id)
  if (t?.status !== 'review') return `${r.id} is not in review; nothing was run`
  return mergeFinished(host, b, t, 'merge', true)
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
