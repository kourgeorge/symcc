// Leftover and overtime cleanup for the regular check: stopping orphan agents after a reload, removing leftover
// temp files, and a worker that runs over its time limit (ask the owner, wrap up, time out). Split out of
// workers.ts (T-603); workers.ts's check() imports it, and it never imports workers.ts.
import { type Board, type BoardTask, orphanMove, liveWorkersFor, putTask, find, patchTask, liveDriver, emptyBoard, ownedHere, leftoverTmpFiles, withTimeline, tryEntry, endedBy, mergedThisTry, mergedDone, handedBack, timeLimitOf, overtimeQuestion, OVERTIME_OPTIONS, OVERTIME_NOTE, WRAP_UP_TEXT, WRAP_UP_GRACE_MS, parseOvertimeAnswer, outOfTimeNote, shortSha, onTask, restartedAgent, workerIdOf, checkerIdOf, withAgentStart, workerSince, DEFAULT_AUTO_RETRIES } from '../board'
import { worktreeDir, taskBranch } from './worktree'
import { timeoutTry } from './limits'
import { alreadyMerged } from './review'
import { S, type CheckerEnd, workers, starting, finishing, stopped, isOwnAgent, halt, tmpWarned, checkerRuns, adoptedCheckers, startingCheckers } from './state'
import { checkerName } from './checker'
import { debriefs } from './debrief'
import { type Host, type HostAgent, ENDED_STATUSES, agentState } from '../host'
import { load, change, now, path, aboutToWait } from './store'
import { tellLead } from './tell'
import { PARTS_DIR } from '../core/board-parts'
import { sayNeedsYou } from './voice'
import { answerTail, optionsVia, popupTied, formTail } from './questions'
import { sendToDriver, anotherDrives } from './driver-requests'

export const LIVE = new Set(['pending', 'running', 'waiting'])

/**
 * Stops this plugin's workers and scouts this copy of the plugin doesn't know about. A reload of the
 * plugin forgets which worker belongs to which task while the old workers keep running in the
 * same folders; without this, every reload adds one more worker per running task.
 * A live worker of this session whose task is still "doing" for it is not an orphan: it is
 * tracked again (adopted) and keeps working, so a reload never stops a worker mid-task.
 * Only live agents are messaged: a message to an ended agent would wake it up again.
 */
export async function stopOrphans(host: Host, leadNow?: string | null): Promise<string[]> {
  // T-474: agent processes an earlier run of the host recorded and left running (it was killed): not in list() any
  // more, so they are stopped from the record (dead entries are dropped); their tasks go back like any orphan's
  const leftovers = (await host.agents.stopLeftovers?.().catch(() => [] as string[])) ?? []
  // Every worker type (worker, worker-web, ...) is listed as a worker (see HostAgent).
  const agents = await host.agents.list().catch(() => [])
  // host.agents.list() names this session's agents only, but in case it ever lists another
  // session's too: never stop a worker whose task the live driver (another session) owns.
  const lead = leadNow !== undefined ? leadNow : await host.fs.read(path(S.N.leadFile)).catch(() => null)
  const live = liveDriver(lead, Date.now())
  // A board that can't be read (being fixed, or a read failing now) says nothing about whose
  // worker is whose: then no worker is stopped (the next check looks again), only scouts are.
  const b = adoptedCheckers.size || agents.some(a => a.kind === 'worker' || (a.kind === 'scout' && a.name?.endsWith('-checker') && !ENDED_STATUSES.includes(a.status))) ? await load(host).catch(() => null) : emptyBoard()
  const onStep = (t: BoardTask | undefined) => t?.status === 'doing' && t.live?.phase === 'checker' && handedBack(t) && ownedHere(t, S.me, live)
  const out: string[] = [...leftovers]
  for (const a of agents) {
    if (a.kind === 'other') continue
    // T-1068: an adopted checker whose task left its checker step before the step took it over is no longer wanted: forgotten and stopped below
    const adopted = [...adoptedCheckers].find(([, v]) => v.id === a.id)
    if (adopted) {
      if (!b || onStep(find(b, adopted[0]))) continue
      adoptedCheckers.delete(adopted[0])
      checkerRuns.delete(a.id)
    }
    // Already tracked, or already told to stop: not taken back, and not messaged again (a message would wake it up).
    if (isOwnAgent(a.id)) continue
    // T-1368: a checker being started right now (the host lists it before symcc has its id) is no orphan
    if (a.kind === 'scout' && [...startingCheckers].some(([task, old]) => a.name === checkerName(S.N.name, task) && !old.has(a.id))) continue
    // T-656: an agent answering its debrief (a follow-up after its hand-back) is no orphan; its time limit stops it
    if (debriefs.has(a.id)) continue
    if (ENDED_STATUSES.includes(a.status)) continue
    if (a.kind === 'worker' && !b) continue
    // T-1068: a checker still running after a reload is adopted, not stopped: the task's checker step waits for it again
    // (restartCheckers starts that step; see runChecker). A checker with no such task, or one symcc ended, is stopped as before.
    // Only the checker the board recorded for the current try (checkerIdOf) is adopted; an older same-name one is stopped.
    const chk = a.kind === 'scout' && b ? b.tasks.find(t => checkerName(S.N.name, t.id) === a.name && checkerIdOf(t) === a.id) : undefined
    if (onStep(chk) && ![...checkerRuns.values()].some(r => r.task === chk!.id) && !adoptedCheckers.has(chk!.id)) {
      // known to symcc from now on (so its hand-back is kept even before the step waits for it: runChecker takes it over)
      const mark: { id: string; early?: CheckerEnd } = { id: a.id }
      adoptedCheckers.set(chk!.id, mark)
      checkerRuns.set(a.id, { task: chk!.id, worktree: worktreeDir(chk!.id), end: e => { mark.early = e } })
      continue
    }
    if (a.kind === 'worker' && b) {
      // A worker of this session that was running when the plugin reloaded keeps working:
      // track it again instead of stopping it (see orphanMove for when).
      const taken = [...workers.values()].map(w => w.task)
      const m = orphanMove(agentState(a), b, S.me, live, [...taken, ...starting, ...finishing], S.N.name)
      if (m.move === 'leave') continue
      // T-743: an agent that worked on an earlier try, or on this try before a restart symcc did itself (a reopen), is
      // never taken back for the try now running: a new worker starts (or started) for it, so only one works per try
      const earlier = m.move === 'adopt' && formerWorker(find(b, m.task)!, a.id)
      if (m.move === 'adopt' && !earlier) {
        const t = find(b, m.task)!
        // Its worker already handed back (the agent is only idle): nothing to track or stop. The
        // task's check is still running, or the regular check recovers it (done when merged).
        if (handedBack(t)) continue
        // T-743: the time limit counts from this worker's own start, not the first start of a try that went on after a reopen
        workers.set(a.id, { task: t.id, worktree: worktreeDir(t.id), branch: taskBranch(t), since: workerSince(t.runs?.at(-1)) ?? Date.now() })
        // The task is recorded as this session's, with this agent (its session id may have changed over the reload).
        if (workerIdOf(t) !== a.id || t.live?.session !== S.me) await change(host, x => (find(x, t.id)?.status === 'doing' && (workerIdOf(find(x, t.id)) ?? a.id) === a.id ? patchTask(x, t.id, { runs: withAgentStart(find(x, t.id)!.runs, 'worker', a.id, now()), live: { session: S.me } }, now()) : x)).catch((e: Error) => host.ui.toast(S.N.toast(`kept ${t.id}'s worker after a reload but couldn't record it on the board: ${String(e?.message ?? e).slice(0, 150)}`)))
        continue
      }
    }
    stopped.add(a.id)
    if (LIVE.has(a.status)) await halt(host, a.id, `${S.N.name} was reloaded and a new worker took over this task`)
    out.push(a.id)
  }
  // Just loaded (called from claimLead, with lead.json as it was): a "doing" task of this session
  // with no live worker and no merge mark may be one whose worker has only just handed back to the
  // old copy, which is about to mark it. Wait a moment and look again, so it is not sent back for nothing.
  if (leadNow !== undefined && (await waitingOnOld(host, agents))) {
    aboutToWait()
    await host.clock.sleep(RELOAD_SETTLE_MS)
  }
  return out
}

/**
 * T-743: whether agent `id` is a former worker of task `t`: named on an earlier try, or stopped on its current try by a
 * restart symcc did itself; never while the task names it as the current try's worker.
 */
export function formerWorker(t: BoardTask, id: string): boolean {
  const last = t.runs?.at(-1)
  if (workerIdOf(t) === id) return false
  return restartedAgent(last, id) || onTask({ runs: t.runs?.slice(0, -1) }, id)
}

/** How long a fresh copy of the plugin waits before deciding a "doing" task's old worker is gone. */
export const RELOAD_SETTLE_MS = 2_000

/** Whether a "doing" task of this session has no live worker (in `agents`), no merge mark and nothing in this copy working on it. */
async function waitingOnOld(host: Host, agents: HostAgent[]): Promise<boolean> {
  if (!(await host.fs.exists(path(S.N.boardFile)).catch(() => false))) return false
  const b = await load(host).catch(() => emptyBoard())
  const mine = new Set([...workers.values()].map(w => w.task))
  return b.tasks.some(t => t.status === 'doing' && t.live?.session === S.me && !t.live.checking && !mine.has(t.id) && !starting.has(t.id) && !finishing.has(t.id) && !liveWorkersFor(t, agents.map(agentState), S.N.name).length)
}

/**
 * Delete the temp files a killed session left in .<name>/ (see leftoverTmpFiles for which).
 * A file that is gone by the time we get to it is fine; other errors are reported once per
 * file in a toast, and never stop the check.
 */
export async function cleanLeftoverTmp(host: Host) {
  const failed: string[] = []
  // T-675: the finished tasks' parts files in .<name>/tasks/ are saved through temp files too
  for (const [dir, sub] of [[path(S.N.dir), ''], [path(`${S.N.dir}/${PARTS_DIR}`), `${PARTS_DIR}/`]] as const) {
    const entries = await host.fs.list(dir).catch(() => [])
    const files: { name: string; mtimeMs?: number }[] = []
    for (const f of entries) {
      if (f.kind !== 'file' || !f.name.endsWith('.tmp')) continue
      const st = await host.fs.stat(`${dir}/${f.name}`).catch(() => null)
      if (st) files.push({ name: f.name, mtimeMs: st.mtimeMs })
    }
    for (const name of leftoverTmpFiles(files, Date.now())) {
      const r = await host.run(['rm', '-f', `${dir}/${name}`]).catch((e: unknown) => ({ exitCode: 1, stderr: String(e), stdout: '' }))
      if (r.exitCode !== 0) failed.push(`${sub}${name}: ${(r.stderr || r.stdout).trim().slice(0, 100)}`)
    }
  }
  // Say it once per file, not every two minutes.
  const nameOf = (f: string) => f.slice(0, f.indexOf(':'))
  const fresh = failed.filter(f => !tmpWarned.has(nameOf(f)))
  fresh.forEach(f => tmpWarned.add(nameOf(f)))
  if (fresh.length) host.ui.toast(S.N.toast(`couldn't remove leftover temp files in ${S.N.dir}/: ${fresh.join('; ')}`))
}

/**
 * Task `id`'s worker ran out of time (its limit `max` minutes, after `minutes`) and was stopped: while it
 * is still "doing" on the same try (`t`, as the check read it), it fails, with a note that its work so far
 * is kept; but when that try's work is already on its branch, it is done instead. The lead is told.
 */
export async function timedOut(host: Host, id: string, t: BoardTask | undefined, max: number, minutes: number) {
  const same = (cur: BoardTask | undefined): cur is BoardTask => cur?.status === 'doing' && (!t || cur.attempts === t.attempts)
  const before = find(await load(host), id)
  if (!same(before)) return
  const sha = mergedThisTry(before) ?? (S.gitState === 'ok' ? await alreadyMerged(host, before).catch(() => null) : null)
  const out = await change(host, x => {
    const cur = find(x, id)
    if (!same(cur)) return [x, null] as [Board, null]
    const next = sha ? putTask(x, mergedDone(cur, sha, `stopped after ${Math.round(minutes)} min`, now())) : patchTask(x, id, { status: 'failed', note: outOfTimeNote(max), timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'out-of-time', 'out of time; its work so far is kept in its folder and branch', { reason: 'timeout' })), ...endedBy(cur, now(), 'timed out', `ran over ${max} min`) }, now())
    return [next, cur] as [Board, BoardTask]
  })
  if (!out) return
  if (sha) tellLead(host, `✓ ${id} "${out.title}" is done: its worker ran over ${max} minutes and was stopped, but its work was already merged (${shortSha(sha)}).`, { kind: 'done' })
  else tellLead(host, `${id} "${out.title}": its time (${max} minutes) was up, so I stopped the worker and the task failed. Its work so far is kept in its folder and branch, and its report (${S.N.name} board task ${id}); a retry (${S.N.name} retry) continues from there. Or split it, or drop it. The limit can be changed with ${S.N.name} settings max_minutes.`)
}

/** What the lead is told when task `id`'s worker runs over its limit of `limit` minutes and the owner is asked. */
export const overtimeLeadText = (id: string, title: string, limit: number) =>
  `${overtimeQuestion(id, limit)} ("${title}": its worker ran past its time limit; it keeps working while the owner decides.) Options: ${OVERTIME_OPTIONS.join(' | ')}. Ask the owner in the chat now, plain and short, offering these ${optionsVia(OVERTIME_OPTIONS.length)}, plus "${answerTail()}"; put their answer into the task with ${S.N.name} change ${id} and answer: their choice (e.g. "+30 min" or "Stop it"). With no answer by ${S.N.name}'s hard cap (the limit plus max_minutes again) the worker is told to wrap up and hand back, then stopped, and the task fails with its work kept. If they answer on the board first (a "Meanwhile" line), don't ask again.${popupTied(id)}${formTail(id)}`

/** Task `id`'s worker runs over its limit: the task keeps "doing" with the question, the owner hears "needs you", the lead is told. */
export async function askOvertime(host: Host, b: Board, id: string, limit: number) {
  const t = await change(host, x => {
    const cur = find(x, id)
    if (cur?.status !== 'doing' || cur.live?.time_ask || cur.live?.wrap_up) return [x, null] as [Board, null]
    return [patchTask(x, id, { live: { time_ask: now() }, note: OVERTIME_NOTE, timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'out-of-time', 'over its time limit; asked you for more time', { time: 'asked' })) }, now()), cur] as [Board, BoardTask]
  })
  if (!t) return
  sayNeedsYou(host, b, t, overtimeQuestion(id, limit))
  tellLead(host, overtimeLeadText(id, t.title, limit), { urgent: true })
}

/** Board `x` with task `id` told its time is up (wrap_up); null when it is not doing or already told. */
function wrapUpPatch(x: Board, id: string): Board | null {
  const cur = find(x, id)
  if (cur?.status !== 'doing' || cur.live?.wrap_up) return null
  return patchTask(x, id, { live: { time_ask: undefined, wrap_up: now() }, note: 'time is up: the worker was told to hand back', timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'out-of-time', 'time is up; the worker was told to hand back', { time: 'up' })) }, now())
}

/** Task `id`'s time is up (`why`): its worker is told to write down what it has and hand back; it is stopped WRAP_UP_GRACE_MS later. */
export async function wrapUp(host: Host, id: string, why: string) {
  const t = await change(host, x => {
    const y = wrapUpPatch(x, id)
    return y ? [y, true] as [Board, boolean] : [x, null] as [Board, null]
  })
  if (!t) return false
  for (const [agentId, w] of workers) if (w.task === id) await host.agents.send(agentId, WRAP_UP_TEXT).catch(() => undefined)
  return true
}

/** The timeline line (after "try N: ") written when the owner gives a try `add` more minutes, its limit now `limit`. */
const ownerAddedText = () => 'you gave it more time'

/**
 * T-873: the minutes the owner gave try `attempt` of a task with `timeline` (its "+N min" answers, added up).
 * A reopen of Claude Code drops the task's `live` (and its extra_minutes); when the same try goes on, its limit
 * comes back from these lines, so the try's earlier minutes and the owner's added time both still count.
 */
function ownerAddedMinutes(timeline: BoardTask['timeline'], attempt: number): number {
  let sum = 0
  for (const h of timeline ?? []) {
    if (h.kind !== 'step' || h.try !== attempt) continue
    sum += Number((h as { more?: number }).more) || 0
  }
  return sum
}


/**
 * T-885: the over-time state of try `attempt` of a task with `timeline`, read back from its out-of-time lines. A reopen
 * of Claude Code drops the task's `live`; when the same try goes on, a try told its time is up ("Stop it", or no answer
 * by the hard cap) stays stopped (wrap_up, stamped `at` so the new worker gets its own short grace), and a "more time?"
 * still open stays open (time_ask, from when it was asked), instead of being asked again.
 */
export function ownerTimeState(timeline: BoardTask['timeline'], attempt: number, at: string): { wrap_up?: string; time_ask?: string } {
  let ask: string | undefined
  for (const h of timeline ?? []) {
    if (h.try !== attempt) continue
    const time = (h as { time?: string }).time
    if (h.kind === 'out-of-time' && time === 'up') return { wrap_up: at }
    if (h.kind === 'out-of-time' && time === 'asked') ask = h.at
    else if (h.kind === 'step' && (h as { more?: number }).more) ask = undefined
  }
  return ask ? { time_ask: ask } : {}
}

/** What a try that goes on keeps of the owner's time: added minutes, a "Stop it" wrap-up, an open "more time?" question. */
export function sameTryTime(timeline: BoardTask['timeline'], attempt: number, at: string): Partial<NonNullable<BoardTask['live']>> {
  const added = ownerAddedMinutes(timeline, attempt)
  return { ...(added > 0 ? { extra_minutes: added } : {}), ...ownerTimeState(timeline, attempt, at) }
}

/**
 * The owner's answer (`answer`) to task `id`'s over-time question (see overtimeQuestion): "+N min" moves its
 * limit N minutes later and the worker goes on; "Stop it" tells the worker to wrap up. Returns what to say,
 * or undefined when the task has no such question (the answer is then handled like any other).
 */
export async function answerOvertime(host: Host, id: string, answer: string): Promise<string | undefined> {
  const b = await load(host)
  const t = find(b, id)
  if (t?.status !== 'doing' || !t.live?.time_ask) return undefined
  const pick = parseOvertimeAnswer(answer)
  if (!pick) throw new Error(`Nothing changed: ${t.id} asks for more time; answer one of ${OVERTIME_OPTIONS.join(', ')} (or "+N min").`)
  if ('stop' in pick) {
    // T-1729, T-1915: in a session that doesn't drive (the MCP server, or a window while another one drives) the worker
    // runs in the driver: wrap_up is written and the driver tells it
    if (![...workers.values()].some(w => w.task === t.id) && (await anotherDrives(host))) {
      const sent = await sendToDriver(host, { action: 'send', id: t.id, text: 'wrap-up' }, x => wrapUpPatch(x, t.id))
      return sent.includes('was not sent') ? sent : `${t.id}: "time is up" sent to ${S.followOnly ? 'symcc serve' : 'the driving window'} for its worker (write down what it has and hand back); it is stopped in ${WRAP_UP_GRACE_MS / 60_000} min at the latest, and the task fails with its work kept.`
    }
    await wrapUp(host, t.id, 'the owner said stop')
    return `${t.id}: its worker was told to write down what it has and hand back; it is stopped in ${WRAP_UP_GRACE_MS / 60_000} min at the latest, and the task fails with its work kept.`
  }
  const out = await change(host, x => {
    const cur = find(x, t.id)
    if (cur?.status !== 'doing' || !cur.live?.time_ask) return [x, null] as [Board, null]
    const extra = (cur.live?.extra_minutes ?? 0) + pick.add
    return [patchTask(x, t.id, { live: { extra_minutes: extra, time_ask: undefined }, note: '', timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'step', ownerAddedText(), { more: pick.add })) }, now()), timeLimitOf(x.max_minutes, { live: { extra_minutes: extra } })] as [Board, number]
  })
  if (out === null) return undefined
  return `${t.id} has ${pick.add} more minutes: its limit is now ${out} min, and its worker goes on.`
}

/**
 * T-1697: task `id`'s worker has had one Bash call open too long (`label`, `minutes` min): most likely an approval prompt
 * nobody sees. While the task is still "doing" on the same try (`t`), that try ends and the task goes back to todo for a
 * new one, using one of auto_retries like a failed test (failed when none is left). No "more time?" question.
 */
export async function stuckTry(host: Host, id: string, t: BoardTask | undefined, label: string, minutes: number) {
  const same = (cur: BoardTask | undefined): cur is BoardTask => cur?.status === 'doing' && (!t || cur.attempts === t.attempts)
  const why = `stuck on one tool call for ${Math.round(minutes)} min (likely an approval prompt): ${label.slice(0, 80)}`
  const out = await change(host, x => {
    const cur = find(x, id)
    if (!same(cur)) return [x, null] as [Board, null]
    const retries = x.auto_retries ?? DEFAULT_AUTO_RETRIES
    // cur is "doing" here (same), so timeoutTry always ends the try as stopped
    const next = timeoutTry(cur, retries, why, (retry, tries) => retry ? `${why}; a new try will start (${tries + 1} of ${retries})` : `${why}; no automatic retries left`)
    return [putTask(x, next), { next, retries }] as [Board, { next: BoardTask; retries: number }]
  })
  if (!out) return
  const { next, retries } = out
  tellLead(host, next.status === 'failed'
    ? `✗ ${id} "${next.title}" failed: its worker was stuck on one tool call for ${Math.round(minutes)} minutes (likely an approval prompt nobody saw): ${label.slice(0, 80)}. It has no automatic retries left; its folder and branch are kept. ${S.N.name} retry ${id} starts again.`
    : `${id} "${next.title}": its worker was stuck on one tool call for ${Math.round(minutes)} minutes (likely an approval prompt nobody saw): ${label.slice(0, 80)}. I stopped it; a new try starts on its own (${next.test_tries ?? 1} of ${retries}). Nothing to do.`)
}
