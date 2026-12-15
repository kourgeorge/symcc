// One symcc session on the Node host: the same entry points (src/engine/app/symcc.ts) in the same order as Claude Code's
// wiring (hooks/register.tsx), with no logic of its own. A session starts (useName, sessionStarting, sessionStart),
// the lead's tools and slash commands run through toolCall and runCommand, an agent process that ends goes to
// agentFinished, and the session ends with sessionEnd. What the lead would be told is taken with leadUpdate and
// printed by the CLI. This host has no start queue (features.startQueue off): an agent starts at once, but only
// during a tick (settle with `work`); any other time its start is taken back, so its task stays "todo".
import {
  type Host,
  sessionStarting, sessionStart, sessionEnd, toolCall, runCommand, agentFinished, leadUpdate,
  S, useName, toolName, workers, starting, finishing, approving, queuedWorkers, scoutRuns, checkerRuns,
  StartCancelled, parseLead, pump, stopForQuit, logsWritten, leadNewsWritten,
  processAgents, type AgentRunner, type ProcessAgents, PROCESSES_FILE,
} from '../../engine/engine'
import { nodeHost, nodeFs } from './host'
import { nodeProcessSystem } from './system'

/** `working`: a tick runs now, so agents may start (see settle). */
export type NodeSession = { host: Host; agents: ProcessAgents; say: (line: string) => void; closing: boolean; working: boolean; serving: boolean }

export type SessionOptions = { root: string; runner: AgentRunner; say?: (line: string) => void; sessionId?: string; pluginRoot?: string; serve?: boolean; follow?: boolean }

/** Starts a session on project `o.root` with agents from `o.runner`, as Claude Code's session.start hook does. */
export async function openSession(o: SessionOptions): Promise<NodeSession> {
  const say = o.say ?? ((line: string) => void process.stderr.write(`${line}\n`))
  const ref: { host?: Host; s?: NodeSession } = {}
  const agents = processAgents(o.runner, (agentId, end) => {
    const host = ref.host!
    useName(host)
    for (const d of end.denied ?? []) say(`${agentId}: its permission rules refused ${d}`)
    agentFinished(host, agentId, end)
    // the record sits next to board.json, in the project's top folder that sessionStart set as S.root (T-588), not in
    // o.root, which may be a subfolder; read only when used, so after sessionStart
  }, { system: nodeProcessSystem, record: { fs: nodeFs, file: () => `${S.root || o.root}/${S.N.dir}/${PROCESSES_FILE}` } })
  // Agents start only while a tick runs (or always, in serve) and the session isn't closing; any other start is taken back.
  const gated: ProcessAgents = { ...agents, spawn: a => ((ref.s?.working || ref.s?.serving) && !ref.s.closing ? agents.spawn(a) : Promise.reject(new StartCancelled('started only by a tick or serve'))) }
  const host = nodeHost({ root: o.root, agents: gated, say, cost: agents.cost, ...(o.sessionId ? { sessionId: o.sessionId } : {}), ...(o.pluginRoot ? { pluginRoot: o.pluginRoot } : {}) })
  ref.host = host
  // set before the start, so a serve session's first pump (inside sessionStart) may already start agents
  const session: NodeSession = (ref.s = { host, agents, say, closing: false, working: false, serving: o.serve === true })
  useName(host)
  S.followOnly = o.follow === true // T-1698: never claims lead.json, beats, pumps or starts work
  sessionStarting()
  await sessionStart(host)
  return session
}

/** Runs one of the lead's tools (`tool` in symcc's plain words, e.g. "add") as the lead, and answers its text. */
export async function leadTool(s: NodeSession, tool: string, input: Record<string, unknown>): Promise<string> {
  const r = await toolCall(s.host, toolName(tool), undefined, input)
  if (!r) return `${tool} is not one of ${S.N.name}'s tools`
  return 'deny' in r ? `refused: ${r.deny}` : r.result
}

/** Runs one of symcc's slash commands (`command` without the slash, e.g. "symcc-settings") and answers its text. */
export async function slashCommand(s: NodeSession, command: string, args: string): Promise<string> {
  return (await runCommand(s.host, command, args))?.text ?? `/${command} is not one of ${S.N.name}'s commands`
}

/**
 * Whether nothing of symcc's runs or waits now: no agent process, no start, no check or merge, and the session start
 * has finished (its claimLead may still wait for old workers it stopped, e.g. ones from the record of running processes,
 * before their tasks go back to "todo" and the start's own pump starts them again).
 */
function idle(s: NodeSession): boolean {
  return (S.startupDone || S.guardOnly) && s.agents.running() === 0 && workers.size === 0 && starting.size === 0 && queuedWorkers.size === 0 && finishing.size === 0 && approving.size === 0 && scoutRuns.size === 0 && checkerRuns.size === 0
}

/**
 * Waits until the session is quiet. `work` true (the CLI's tick): agents may start, the ready tasks are started
 * (pump) and their runs, checks and merges waited for. `work` false: nothing starts (a start, e.g. from the add
 * tool's pump, is taken back, see openSession), so the task stays "todo" for the next tick. Gives up after
 * `timeoutMs`; answers whether it went quiet.
 */
export async function settle(s: NodeSession, work: boolean, timeoutMs = 60 * 60_000, lookMs = 200): Promise<boolean> {
  const until = Date.now() + timeoutMs
  let quiet = 0
  s.working = work
  // T-869: a tick pumps once the session start has finished, and waits for that pump. The start's own pump (fired, not
  // waited for, when a claimLead that waited ends) reads the board and asks git before it claims a task; on a busy
  // machine that took longer than the quiet looks below, so the tick ended "quiet" with the ready task still "todo".
  let pumped = false
  while (Date.now() < until) {
    if (work && !pumped && (S.startupDone || S.guardOnly)) {
      pumped = true
      await pump(s.host).catch(() => undefined)
    }
    quiet = idle(s) ? quiet + 1 : 0
    if (quiet >= 3) return true
    await s.host.clock.sleep(lookMs)
  }
  return false
}

/**
 * T-1693: lets go of the lead claim (.symcc/lead.json) at once, if this session holds it: the heartbeat stops first so it
 * cannot write the file back. A client may kill the server soon after closing it; the next server then takes the lead
 * at once instead of waiting out LEAD_STALE_MS. closeSession's sessionEnd does the same later (nothing left to do then).
 */
export async function releaseLeadNow(s: NodeSession): Promise<void> {
  if (S.guardOnly || S.fresh || !S.root) return
  S.beat?.cancel()
  S.beat = null
  S.driving = false
  const file = `${S.root}/${S.N.leadFile}`
  const l = parseLead(await s.host.fs.read(file).catch(() => null))
  if (l && l.session === S.me) await s.host.run(['rm', '-f', file]).catch(() => undefined)
}

/**
 * Ends the session and answers the board update waiting for the lead, if any. Agents still running (a tick that
 * stopped waiting) are stopped first and their tasks go back to "todo", so the next run starts them again instead of
 * finding them "doing" with no worker; then every agent process is ended for sure, and the timers stop.
 */
export async function closeSession(s: NodeSession, why = 'the command line stopped waiting', startsMs = 120_000): Promise<string | undefined> {
  s.closing = true
  s.working = false
  await releaseLeadNow(s) // T-1693: first of all, before the workers are stopped and the logs waited for
  // T-652: a worker start still on its way (its task already claimed "doing") is waited for first: from here its spawn
  // is taken back and the start puts its task back to "todo", or it has just started and stopForQuit below stops it.
  // Without the wait the CLI could end in between, leaving the task "doing" with no worker (and maybe board.lock taken).
  for (const until = Date.now() + startsMs; starting.size > 0 && Date.now() < until; ) await s.host.clock.sleep(50)
  const back = await stopForQuit(s.host, why).catch(() => [] as string[])
  await s.agents.stopAll()
  await sessionEnd(s.host)
  // T-1650: the activity log and evidence appends are not waited on when they start; wait here (at most 5 s) so a quick exit keeps every line
  await logsWritten(s.host)
  if (back.length) s.say(`stopped ${back.join(', ')}: back to todo for the next tick`)
  // T-1680: taking the update publishes it to the news log; wait for that write too, the process may exit right after
  const update = await leadUpdate()
  await leadNewsWritten().catch(() => undefined)
  return update
}
