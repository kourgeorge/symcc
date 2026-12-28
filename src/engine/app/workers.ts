import type { SymccTask, SymccTokens } from '../../types'
export type { TurnEnd } from './limits'
import { workflowOf, workPromptOf, hasCheckStep } from '../core/workflows'
import { namedModel } from '../core/model-pick'
import { checkStepNow, retestDue, endedBy, type Board, type BoardTask, type RoleDef, roleSection, mayStart, modeOf, ready, patchTask, putTask, find, startRun, findRole, roleOf, workerName, workerDescription, onNotReady, endRun, tryLabel, intoOf, liveDriver, ownedHere, backToTodo, stoppedEntry, withTimeline, type TimelineAdd, tryEntry, taskWasResult, inPlan, mergedThisTry, mergedDone, handedBack, addCommits, FINISH_BEAT_MS, finishLimitMs, mergeTestCount, testMinutesOf, WRAP_UP_TEXT, checkerOn, checkerLine, errandFolders, fillPrompt, shortSha, withAgentUsed, goOnRun, undoGoOn, restartsOf, workerIdOf, checkerIdOf, onTask, withWorkerStart, withLostCheckerEnd, DEFAULT_ROLE, workerSince, isProseRole } from '../board'
import { repoOf, plainTask, projectGone, gitReady, taskGitReady, git, gitLines } from './git'
import { prepareWorktree, worktreeDir, taskBranch, copyReports, type BehindWhy } from './worktree'
import { drivesHere, readLeadText } from './lead'
import { type CheckResult, checkAndMerge, alreadyMerged, RELOAD_AGAIN, noteAgain } from './review'
import type { TurnLimit } from './merge-line'
import { mayBeStale, changedSincePaths, pathsNamed, CHANGED_SINCE_MAX, type ChangedSince } from '../core/changed-since'
import { loadRoles } from './roles'
import { checkerName, cleanFolder } from './checker'
import { loadKinds } from './kinds'
import { checkerRuns, S, agentsBusy, onHere, workers, starting, queuedWorkers, type Worker, notReady, checkerNotReady, heard, finishing, approving, stopped, isOwnAgent, rememberOnBoard, adoptedCheckers, hasWorker, busyHere, checkedAnywhere, checkingTries, checkingKey } from './state'
import { type Host, type HostAgent, type HostAgentStarted, ENDED_STATUSES, agentState, notReadyYet, setupProblem, setupTold } from '../host'
import { startAgent, startCancelled, claimNote } from './starts'
import { load, change, now, aboutToWait, holdPublish } from './store'
import { timed } from './slow-log'
import { tellLead, noteForLead } from './tell'
import { takeDriverRequests, reconcileOwn } from './driver-requests'
import { changeValues, investigationValues } from './prompt-values'
import { debriefing, learnedAsk, startDebrief } from './debrief'
import { orgMemText } from './org-mem'
import { sameTryTime } from './cleanup'
import { plural } from '../core/text'
import { type TurnEnd, startNext, stoppedBySymcc, notThisTry, stopAsked, offAsked, endCheck, OVER, withLimit, finishRanOver, everyMs, markFinishing, sameTry } from './limits'
import { waitIfBranchGone, agentsNow, handBackHolds, checkerAgain, finishWork, finishTail, reportSummary, checkerFirst, afterChecker } from './finish'


// ---------------- workers ----------------

/** The prompt a worker on task `t` is started with: its kind's built-in prompt with the placeholders filled in for this task.
 *  The role's checklist goes in {{role}}, with its own placeholders filled in from the same values. `guide`: organizational memory (org-mem) as
 *  the prompt shows it (orgMemText; '' for none). `learned`: the end-of-report ask for org-mem suggestions, only on a host
 *  with no debrief (learnedAsk, T-656); '' by default: the debrief asks after the hand-back instead. */
export const WORKER_PROMPT = (t: BoardTask, b: Board, dir: string, role?: RoleDef, guide = '', learned = '', commits: readonly string[] = [], since: ChangedSince | null = null) => {
  const kind = workPromptOf(workflowOf(t)) === 'investigation' ? 'investigation' : 'change'
  const values = { ...(kind === 'investigation' ? investigationValues(t, dir) : changeValues(t, b, dir)), learned }
  return fillPrompt(kind, { ...values, role: roleSection(role, values, t), org_mem: guide }, t, b, commits, since)
}

/**
 * T-936: for a task from the backlog or written over a day before this try (mayBeStale), the commits on the branch it
 * merges into since it was written, limited to its files (else the paths its details name; else only how many), newest
 * first, at most CHANGED_SINCE_MAX. null for a fresh task, when no commit changed them, or when git can't say.
 */
export async function changedSince(host: Host, t: BoardTask, dir: string, nowMs = Date.now()): Promise<ChangedSince | null> {
  if (!mayBeStale(t, nowMs)) return null
  let tracked: string[] = []
  const named = t.files?.length ? [] : pathsNamed(`${t.title ?? ''}\n${t.details ?? ''}`)
  if (named.length) tracked = await gitLines(host, ['ls-files', '--', ...named], dir)
  const { paths, scope } = changedSincePaths(t, tracked)
  // --no-merges: the "bring up to date with main" merges would fill the lines
  const range = ['--no-merges', `--since=${t.created_at}`, `refs/heads/${intoOf(t)}`, ...(paths.length ? ['--', ...paths] : [])]
  const count = await git(host, ['rev-list', '--count', ...range], dir).catch(() => null)
  const total = count && count.exitCode === 0 ? Number(count.stdout.trim()) : NaN
  if (!Number.isFinite(total) || total <= 0) return null
  let commits: string[] = []
  if (scope !== 'none') commits = await gitLines(host, ['log', '--format=%h %s', '-n', String(CHANGED_SINCE_MAX), ...range], dir)
  return { created: t.created_at, nowMs, commits, total, scope }
}

/**
 * T-851: the commits earlier tries left on the task's branch (not yet on the branch it merges into), one line each
 * ("abc1234 subject", newest first, at most 10), for the prompt's "Where you work". [] when no try made a commit or git can't say.
 */
export async function earlierCommits(host: Host, t: BoardTask, dir: string): Promise<string[]> {
  if (!t.runs?.some(r => r.commits?.length)) return []
  return gitLines(host, ['log', '--format=%h %s', '-n', '10', `refs/heads/${intoOf(t)}..HEAD`], dir)
}

/**
 * The text added to a worker's prompt when its branch still lacks `behind` commits of the branch it merges into
 * (`into`) (T-482), so it knows it starts from older code. `why` (from catchUpBranch, T-483) picks the reason it is
 * told: its branch has commits from an earlier try, its folder has uncommitted work from one, or moving the branch
 * failed. '' when it is up to date.
 */
/**
 * T-927: the prompt line naming the earlier answers copied into the worker's folder (`copied`, see copyReports) that
 * its `details` don't already name by file: the task it comes from's latest report, or one asked for as
 * "T-920's answer". '' when there are none.
 */
export const reportsNote = (copied: readonly string[], details: string) => {
  const extra = copied.filter(f => !details.includes(f))
  if (!extra.length) return ''
  const many = extra.length > 1
  return `\n\nEarlier answer${many ? 's' : ''} for this task: ${extra.join(', ')}. ${many ? 'They are' : 'It is'} copied into your own folder at that path (git-ignored, never committed): read ${many ? 'them all, in that order (oldest first; a later try may only add to an earlier one),' : 'it'} there before you start, not in the main project folder.`
}

export const behindNote = (behind: number, into: string, why: BehindWhy = 'commits') => {
  if (behind <= 0) return ''
  const n = plural(behind, 'commit')
  // T-745: merging it in before the try clashed, so the worker merges it in itself (the try runs with merge_main)
  if (why === 'clash') return `\n\nNote: ${into} has ${plural(behind, 'new commit')} you don't have yet; merge them in first.`
  const head =
    why === 'changes' ? `your folder has uncommitted work from an earlier try and is ${n} behind ${into}.`
    : why === 'failed' ? `symcc could not move your branch up to ${into}, so it is ${n} behind ${into}.`
    : `your branch has commits from an earlier try, and ${into} has ${plural(behind, 'newer commit')} your branch lacks.`
  return `\n\nNote: ${head} Your folder shows the older code; symcc brings your work up to date with ${into} when it merges.`
}

export async function pump(host: Host) {
  if (!S.startupDone) return // session.start hasn't finished; it pumps itself at its end
  if (!S.driving) return // another session drives the board and starts its work
  if (S.newerData) return // T-1202: the board's data is newer than this symcc: read-only, nothing starts
  const b = await load(host)
  if (b.driver_requests?.length) void takeDriverRequests(host).catch(() => undefined) // T-1720: what the MCP server asked this driver to run
  await reconcileOwn(host, b).catch(() => undefined) // T-1723: what a follow-only session changed on the board stops the work it ran
  if (inPlan(S.plan)) return // plan mode: nothing starts; workers already running keep going
  if (modeOf(b) === 'paused' || !onHere(b)) return
  // T-1871: tasks whose merge tests run again with no new worker (see settle): no worker and no worker slot
  const retests = b.tasks.filter(t => retestDue(t) && !finishing.has(t.id) && !approving.has(t.id))
  if (!ready(b).length && !retests.length) return
  // T-887: while git is missing, pump (every 30 s from the lead heartbeat, every 2 min from the watchdog) runs no git:
  // on a Mac without the command-line tools the /usr/bin/git stand-in opens Apple's install pop-up each time.
  // Check again or a new session looks again, and Check again pumps when git is there.
  if (S.gitState === 'no-git') return
  if (!(await gitReady(host, b))) return // no git, no repo or no commit yet: nothing starts until it is set up
  // T-1154: each project is its own repo: a task starts only when its repo is ready (looked at once per project here)
  const repoOk = new Map<string, boolean>()
  const failed = (id: string) => (err: Error) => startFailed(host, id, err)
  // Each task is made ready and claimed in turn; their starts then wait in the queue together (see app/starts.ts),
  // so one wake-up starts them all. A worker still in the queue counts as running (it is in `starting`).
  const queued: Promise<void>[] = []
  for (const t of retests) void startNext.retest(host, t.id).catch(() => undefined)
  for (const t of ready(b)) {
    if (retests.includes(t)) continue
    if (agentsBusy() >= b.max_parallel) break
    if (busyHere(t.id)) continue
    if (projectGone(t)) continue // an unknown project can't start
    const repo = repoOf(t)
    // T-1182: a task with no project on a workspace board needs no repo
    if (!plainTask(t) && (repo === S.root ? S.gitRoot !== 'ok' : !(repoOk.get(repo) ?? (repoOk.set(repo, await gitReady(host, b, repo)), repoOk.get(repo))))) continue
    const q = await queueWorker(host, t.id).catch(async (err: Error) => (await failed(t.id)(err), null))
    if (q) queued.push(q.started.catch(failed(t.id)))
  }
  await Promise.all(queued)
}

/** A worker's start on task `id` failed for good: the task fails with the reason and the lead is told. */
startNext.pump = pump

async function startFailed(host: Host, id: string, err: Error) {
  await change(host, x => patchTask(x, id, { status: 'failed', note: `couldn't start: ${err.message.slice(0, 200)}`, ...endedBy(find(x, id), now(), 'stopped', "couldn't start") }, now()))
  tellLead(host, `${id} couldn't start: ${err.message.slice(0, 300)}`)
}

/**
 * T-954: Run now: claims to-do task `id` and queues its worker at once, as the pump would, but past max_parallel, a
 * paused board and its after list (the caller checked those and set it to todo). `line` is the timeline line written
 * once it is claimed (the try's number goes in front). Its start goes on in the background (a failure fails the task,
 * as in the pump). False when it was not claimed here (another start has it, or it can't start now).
 */
export async function startNow(host: Host, id: string, line: string): Promise<boolean> {
  const q = await queueWorker(host, id).catch(async (err: Error) => (await startFailed(host, id, err), null))
  if (!q) return false
  await change(host, x => {
    const cur = find(x, id)
    return cur?.status === 'doing' ? patchTask(x, id, { timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'run-now', line)) }, now()) : x
  }).catch(() => undefined)
  void q.started.catch((err: Error) => startFailed(host, id, err))
  return true
}

/**
 * Starts a worker on task `id`, but only if it is still "todo" and no live agent works on it
 * (see mayStart). The claim happens inside change(), so two starts can't both win. Settles once the worker
 * started (it waits in the start queue meanwhile, see app/starts.ts).
 */
export async function startWorker(host: Host, id: string) {
  const q = await queueWorker(host, id)
  await q?.started
}

/**
 * startWorker up to the queue: prepares task `id`'s folder, claims the task ("doing", noted as starting at the next
 * turn) and queues its worker's start. Null when it doesn't start; else `started` settles once the worker started
 * (or rejects: the start failed for good). The task stays in `starting` until then.
 */
async function queueWorker(host: Host, id: string): Promise<{ started: Promise<void> } | null> {
  // Not while its last try is still being checked (it was resumed or retried meanwhile): it starts when the check ends.
  if (busyHere(id)) return null
  starting.add(id)
  onPurpose.delete(id) // a new try: an old stop on purpose is over
  let queued = false
  try {
    const listed = await agentsNow(host)
    if (!listed) return null // can't see which agents run; try again on the next pump
    // An agent this copy stopped (an orphan, see stopOrphans) doesn't hold its task any more, even
    // while it stays listed: every tool it tries is refused, so a fresh worker may start (sendBackIdle
    // sent its task back to todo for exactly that).
    const agents = [...listed, ...knownWorkers()].filter(a => !stopped.has(a.id) && !debriefing(a.id))
    const b = await load(host)
    const t0 = find(b, id)
    if (!mayStart(t0, agents.map(agentState), S.N.name)) return null
    // T-1154: its own repo must be ready (run now, which skips the pump's look, checks here)
    // T-1182: a task with no project on a workspace board runs in a plain folder: no repo to be ready
    const plain = plainTask(t0)
    if (projectGone(t0)) return null
    if (!plain && (repoOf(t0) === S.root ? S.gitRoot !== 'ok' : !(await taskGitReady(host, b, t0)))) return null
    // Its last try's work is already on the branch it merges into (e.g. a reload sent it back, or
    // the owner retried it after it was wrongly failed): it is done, not tried again.
    if (!plain && (await mergedBeforeStart(host, t0!))) return null
    // the branch it merges into is gone: it waits for the owner instead of failing
    if (!plain && (await waitIfBranchGone(host, b, t0!, 'start'))) return null
    // T-764: the catch-up merge commit names the try about to start (the same one when T-743's go-on rule keeps it)
    const tryNo = t0!.attempts > 0 && goOnRun(t0!.runs, now()) ? t0!.attempts : t0!.attempts + 1
    const { dir, branch, behind, why, merged, commit } = await prepareWorktree(host, { ...t0!, attempts: tryNo }, intoOf(t0!), true)
    // the earlier answers its details name (a keep-note task's reports) are read inside its own folder
    // (and, T-927, the latest answer of the task it comes from); the prompt names the ones its details don't
    const from = t0!.origin?.task ? find(b, t0!.origin.task) : undefined
    const reports = await copyReports(host, t0!, dir, !!from && workflowOf(from).end === 'owner-reads').catch(() => [] as string[])
    const roles = await loadRoles(host)
    // the kind files are read again too, so the prompt has the kind's description as it is now
    await loadKinds(host).catch(() => undefined)
    const t = await change(host, x => {
      const cur = find(x, id)
      if (!mayStart(cur, agents.map(agentState), S.N.name)) return [x, null]
      const at = now()
      // T-743: after a restart symcc did itself (a reopen, a reload, ...) the same try goes on: no new run, no new try number
      const goOn = cur!.attempts > 0 ? goOnRun(cur!.runs, at) : null
      const attempts = goOn ? cur!.attempts : cur!.attempts + 1
      // T-745: the branch had its own commits and main was merged in before this try
      const upToDate = merged ? { timeline: withTimeline(cur!.timeline, at, tryEntry({ ...cur!, attempts }, 'stage', `brought up to date with ${intoOf(cur!)} (${plural(merged, 'commit')})`)) } : {}
      // and when merging it in clashed, this try merges it in itself (its prompt asks, the git guard lets it), as the clash retry does
      const clash = why === 'clash' && !cur!.merge_main ? { merge_main: true as const } : {}
      // T-873, T-885: the same try going on keeps the owner's time (the reopen dropped its live record)
      const y = patchTask(x, id, { status: 'doing', live: { session: S.me, phase: 'claimed', ...(goOn ? sameTryTime(cur!.timeline, attempts, at) : {}) }, attempts, branch, note: claimNote(host), runs: addCommits(goOn ?? startRun(cur!.runs, at, !!cur!.merge_main || why === 'clash'), commit ? [commit] : []), ...upToDate, ...clash }, at)
      return [y, find(y, id)!]
    })
    if (!t) return null
    const before = find(b, id)!
    const role = findRole(roles, roleOf(t))
    // Right before it starts, the task must still be this try's (not dropped, paused, changed or sent back meanwhile)
    // and symcc still on; a stop while it waits takes it out of the queue at once (see haltWorkers).
    const still = async () => {
      if (!S.enabledNow) return false
      // T-759: a session that no longer drives the board (driving moved to another session) starts no worker
      if (!(await drivesHere(host))) return false
      const cur = find(await load(host), id)
      return cur?.status === 'doing' && cur.live?.session === S.me && cur.attempts === t.attempts
    }
    const plainNote = plain ? `\n\nYou work in a plain folder (no git, no branch). The board's projects are folders you may read, but never write into: ${Object.entries(S.projects).map(([n, p]) => `${n}: ${p}`).join(', ')}. Read them with your file tools. Nothing you leave here is kept: put what the owner needs in your report.` : ''
    const wf = workflowOf(t)
    // the folders outside the project an errand's files name (only the errand workflow may write outside)
    const outside = wf.writesOutside ? errandFolders(t.files, S.root, S.home, Object.values(S.projects)) : []
    // the files the worker may write: an errand's outside folders, a merging task's files, none for an answer
    const files = wf.end === 'done' ? outside : wf.end === 'merge' ? t.files ?? [] : []
    const prompt =
      WORKER_PROMPT(t, b, dir, role, await orgMemText(host, t.project, { files: t.files, into: dir }), learnedAsk(host), await earlierCommits(host, t, dir), await changedSince(host, t, dir, Date.parse(now()))) +
      plainNote +
      (outside.length ? `\n\nYou may write here (outside the project): ${outside.join(', ')}` : '') +
      reportsNote(reports, t.details) +
      behindNote(behind, intoOf(t), why)
    const spawn = startAgent(
      host,
      {
        kind: 'worker',
        prompt,
        name: workerName(S.N.name, t.id),
        description: workerDescription(t.title),
        ...(role?.tools ? { tools: role.tools } : {}),
        ...(role?.skills.length ? { skills: role.skills } : {}),
        ...(isProseRole(role) && wf.end === 'merge' ? { prose: true as const } : {}),
        ...(files.length ? { files } : {}),
        cwd: dir,
        ...(role?.agents ? { agents: role.agents } : {}),
        ...(namedModel(role?.model) ? { model: namedModel(role?.model) } : {}),
      },
      still,
    )
    queued = true
    queuedWorkers.set(id, { task: id, worktree: dir, branch, since: Date.now() })
    return { started: workerStarted(host, id, before, dir, branch, spawn, t.attempts).finally(() => (starting.delete(id), queuedWorkers.delete(id))) }
  } finally {
    if (!queued) starting.delete(id)
  }
}

/** Task `id`'s queued worker (`spawn`, see queueWorker) started, or didn't: it is recorded on the task, or the task is put back as it was (`before`). */
async function workerStarted(host: Host, id: string, before: BoardTask, dir: string, branch: string, spawn: Promise<HostAgentStarted>, claimed: number) {
  let agentId: string
  try {
    const spawned = await spawn
    if (!spawned.agentId) throw new Error('the worker did not start')
    agentId = spawned.agentId
  } catch (err) {
    // taken back before it started (its task was stopped, dropped, paused or changed meanwhile): nothing failed.
    // T-428: when the task is still claimed for this very try, only queued (nobody stopped it on purpose), its claim
    // is undone at once: left "doing" with no worker, the regular check would send it back as if a worker had ended.
    if (startCancelled(err)) {
      if (!onPurpose.has(id))
        await change(host, x => {
          const cur = find(x, id)
          return cur?.status === 'doing' && cur.live?.phase === 'claimed' && cur.attempts === claimed && !handedBack(cur) ? putTask(x, unclaimed(cur, now())) : x
        }).catch(() => undefined)
      return
    }
    // A setup problem (no login, no container program, an unusable image) is not the task's: it goes back to do with
    // no try counted, its note saying why. The owner is told once (container-agents.ts tells where it found it; the
    // Node host's processAgents doesn't, so here). The next pump tries again.
    if (setupProblem(err)) {
      notReady.delete(id)
      const why = err instanceof Error ? err.message : String(err)
      if (!setupTold(err) && !setupToldHere.has(why)) {
        setupToldHere.add(why)
        host.ui.toast(why)
      }
      await change(host, x =>
        find(x, id)?.status === 'doing' && find(x, id)?.live?.session === S.me
          ? patchTask(x, id, { status: 'todo', attempts: before.attempts, branch: before.branch, note: `can't start yet: ${why}`, runs: before.runs }, now())
          : x,
      )
      return
    }
    const misses = notReady.get(id) ?? 0
    if (!notReadyYet(err) || onNotReady(misses) === 'fail') {
      notReady.delete(id)
      throw err
    }
    // Not the task's fault: the worker type isn't there yet (e.g. just after a reload).
    // Put the task back as it was, with no try counted; the next pump or check tries again.
    notReady.set(id, misses + 1)
    await change(host, x =>
      find(x, id)?.status === 'doing' && find(x, id)?.live?.session === S.me
        ? patchTask(x, id, { status: 'todo', attempts: before.attempts, branch: before.branch, note: before.note, runs: before.runs }, now())
        : x,
    )
    return
  }
  notReady.delete(id)
  setupToldHere.clear()
  workers.set(agentId, { task: id, worktree: dir, branch, since: Date.now() })
  // Record which agent works on the task, so a reloaded copy can find it; the note says it runs now.
  // T-723: its timeline says the try's worker started (with its role, and whether it merges main in first or reuses its try number)
  await change(host, x => {
    const cur = find(x, id)
    if (cur?.status !== 'doing') return x
    const at = now()
    // T-743: a try that goes on after a restart symcc did itself says so ("try 2: worker restarted after the app was reopened")
    const again = restartsOf(cur.runs?.at(-1)).at(-1)
    // (a new try's own start is the engine's "to do → worker" line, written with the claim)
    const entry = again && !workerIdOf(cur) ? workerRestartedEntry(cur, again.why) : null
    const line = entry && cur.attempts === claimed ? { timeline: withTimeline(cur.timeline, at, entry) } : {}
    return patchTask(x, id, { runs: withWorkerStart(cur.runs, agentId, at), ...(cur.live?.phase === 'claimed' ? { note: 'worker on it', live: { phase: 'worker' as const } } : {}), ...line }, at)
  })
  // T-885: a try whose time was up before a reopen goes on stopped: its new worker is told to hand back too
  const cur = find(await load(host), id)
  if (cur?.status === 'doing' && cur.attempts === claimed && cur.live?.wrap_up) await host.agents.send(agentId, WRAP_UP_TEXT).catch(() => undefined)
}

/**
 * Whether todo task `t`'s last try's work is already on the branch it merges into (see mergedThisTry
 * and alreadyMerged), whatever ended that try (a reload, a timeout, a retry): then it is marked done
 * here, and the lead is told, instead of starting a new try.
 */
async function mergedBeforeStart(host: Host, t: BoardTask): Promise<boolean> {
  if (!(t.attempts > 0)) return false
  const sha = mergedThisTry(t) ?? (await alreadyMerged(host, t).catch(() => null))
  if (!sha) return false
  const done = await change(host, x => {
    const cur = find(x, t.id)
    if (!cur || cur.status !== 'todo' || cur.attempts !== t.attempts) return [x, false] as [Board, boolean]
    return [putTask(x, mergedDone(cur, sha, 'tried again', now())), true] as [Board, boolean]
  })
  if (done) tellLead(host, `✓ ${t.id} "${t.title}" is done: its work (${tryLabel(t)}) was already merged into ${intoOf(t)} (${shortSha(sha)}), so no new try starts.`, { kind: 'done' })
  return done
}

/** The workers this copy of the plugin started, as agents (they may not be listed yet). */
export const knownWorkers = (): HostAgent[] => [...workers].map(([id, w]) => ({ id, kind: 'worker', status: 'running', description: w.task }))

/** How long a reload waits for old workers it stopped to really end. */
export const ORPHAN_WAIT_MS = 20_000

/** Waits up to `ms` until the agents `ids` have ended; returns those still alive (all of them if the list can't be read). */
export async function waitEnded(host: Host, ids: string[], ms: number): Promise<HostAgent[]> {
  if (!ids.length) return []
  const until = Date.now() + ms
  // The time waited is also counted in host.clock sleeps, so the wait ends on host.clock's time too (not only the wall clock's).
  for (let waited = 0; ; waited += 500) {
    const agents = await agentsNow(host)
    const alive = agents ? agents.filter(a => ids.includes(a.id) && !ENDED_STATUSES.includes(a.status)) : ids.map((id): HostAgent => ({ id, kind: 'worker', status: 'running' }))
    if (!alive.length || waited >= ms || Date.now() > until) return alive
    aboutToWait()
    await host.clock.sleep(500)
  }
}

/** A worker's hand-back `answer` arrived; `end`: why its turn ended. */
/** `cost`: what the try cost in US dollars, when the host knows it (e.g. a `claude -p` process's result says it). */
export function workerFinished(host: Host, agentId: string, answer: string, end: TurnEnd = { reason: 'answer' }, tokens?: SymccTokens, cost?: number) {
  return timed(host, 'workerFinished', () => workerFinishedNow(host, agentId, answer, end, tokens, cost))
}

async function workerFinishedNow(host: Host, agentId: string, answer: string, end: TurnEnd, tokens?: SymccTokens, cost?: number) {
  const w = workers.get(agentId)
  if (!w) return
  workers.delete(agentId)
  // T-740: this copy is already checking a hand-back for this task (a second one for the same try, e.g. from the old
  // worker it took back after a reopen): ignored, so one hand-back leads to one prep and one checker
  if (finishing.has(w.task)) return
  const at = now()
  heard.workers[w.task] = at
  heard.last = { what: `${w.task} worker report`, at }
  finishing.add(w.task)
  let tryNo: number | undefined | null
  let limitMs = finishLimitMs(0)
  // The try ends now (checking and merging is not counted). The turn result gives tokens but
  // no dollar cost, so `cost` stays empty until Claude Code reports one.
  // The task is marked as being tested and merged (refreshed while that runs), so a reloaded
  // copy of the plugin sees it and doesn't send the task back to "todo" meanwhile.
  // T-613: its worker has handed back, so a "more time?" question still open is dropped: a task in a check step
  // never waits for the owner's time answer.
  const ended = now()
  // T-883: its session ended on an error (or was cut off) because symcc itself stopped it (a reload, a takeover, driving
  // moved): the try is not failed, it ends as restarted and the next worker goes on with the same try
  const bySymcc = await stoppedBySymcc(host, agentId, end)
  let restarted = false
  // T-2111: the try ends by asking (a question, or files or a git command the guard refused): no debrief, so the worker is free for a resume
  let asked = false
  // T-1029: the changes of this hand-back (up to the check's start) draw the view once, when finishTry lets go of the hold
  const letGo = holdPublish(host)
  handBackHolds.set(w.task, letGo)
  try {
    tryNo = await change(host, x => {
      const t = find(x, w.task)
      if (t?.status !== 'doing') return [x, undefined] as [Board, undefined]
      // T-740: this try already handed back (another copy checks it), or the agent is not this try's worker (an
      // earlier try's worker, still alive after a reopen): nothing is written and nothing is checked
      if (handedBack(t) || notThisTry(t, agentId)) return [x, null] as [Board, null]
      // (a question it asked or edits refused before the stop still make it wait, below; a time-up stop still fails)
      if (bySymcc && !t.live?.wrap_up && !t.live?.ask && !t.live?.refused?.length) {
        restarted = true
        const runs = t.runs?.length ? withAgentUsed(t.runs, 'worker', agentId, ended, { tokens, ...(cost !== undefined ? { cost } : {}) }) : t.runs
        return [putTask(x, backToTodo({ ...t, ...(runs ? { runs } : {}) }, SYMCC_STOPPED_NOTE, ended)), null] as [Board, null]
      }
      limitMs = finishLimitMs(mergeTestCount(x, t), testMinutesOf(x))
      asked = !!t.live?.ask || (workflowOf(t).end === 'merge' && !!t.live?.refused?.length)
      // T-1575: the hand-back is part of the next line the timeline gets ("worker → checker · handed back; prep passed")
      return [patchTask(x, w.task, { live: { checking: { step: 'prep', at: ended }, phase: undefined, time_ask: undefined }, ...(t.runs?.length ? { runs: endRun(withAgentUsed(t.runs, 'worker', agentId, ended, { tokens, ...(cost !== undefined ? { cost } : {}) }), ended) } : {}) }, ended), t.attempts] as [Board, number]
    })
  } catch {
    // T-452: board.json can't be read (load already told the owner, once). The report is kept here and
    // finished as usual by the regular check once the board can be read again (resumeKept); board.json is
    // left as it is, and the task is not sent back to "todo" meanwhile (see sendBackIdle).
    keptHandBacks.set(agentId, { w, answer, end, tokens, cost })
    finishing.delete(w.task)
    handBackHolds.delete(w.task)
    await letGo()
    return
  }
  if (tryNo === null) {
    finishing.delete(w.task)
    handBackHolds.delete(w.task)
    await letGo()
    if (restarted) await pump(host)
    return
  }
  // T-656: the same agent is asked for org-mem suggestions in one follow-up turn; nothing below waits for its answer
  if (tryNo !== undefined && end.reason === 'answer' && !asked && !stopped.has(agentId)) startDebrief(host, agentId, w.task, tryNo, answer)
  try {
    await finishUnderLimit(host, w.task, tryNo, limitMs, (gaveUp, over, limit) => finishWork(host, agentId, w, answer, end, gaveUp, over, limit))
  } finally {
    handBackHolds.delete(w.task)
    await letGo()
  }
}

/**
 * Runs task `id`'s checking and merging step `step` for try `tryNo` (a worker's hand-back, or one started again after a
 * reload), with the finishing mark refreshed by a heartbeat meanwhile. Its merge turn has a time limit (`limitMs`, see
 * finishLimitMs: it grows with the test commands): the heartbeat keeps going even when the step hangs, so without it a
 * stuck turn would keep its task "doing" forever. Past the limit the step is given up (finishRanOver): it may still wake
 * up later, but then it writes nothing (gaveUp). With no try (`tryNo` undefined) there is no heartbeat and no limit.
 * Then the mark is removed, the check ends, and the next checker and workers are started.
 */
async function finishUnderLimit(host: Host, id: string, tryNo: number | undefined, limitMs: number, step: (gaveUp: () => boolean, over: Promise<unknown>, limit?: TurnLimit) => Promise<unknown>) {
  let beat: { cancel(): void } | null = null
  try {
    if (tryNo !== undefined) beat = everyMs(host, FINISH_BEAT_MS, () => void markFinishing(host, id, tryNo).catch(() => undefined), true)
    const how = await withLimit(host, tryNo === undefined ? null : limitMs, step)
    if (how === OVER) {
      beat?.cancel()
      beat = null
      finishing.delete(id)
      await finishRanOver(host, id, tryNo!, limitMs)
    }
  } finally {
    beat?.cancel()
    await endFinishing(host, id, tryNo)
  }
  await checkerAgainNow(host, id)
  await pump(host)
}

/** Removes task `id`'s finishing mark (only with a try `tryNo`), lets go of it in `finishing` and ends its check. */
async function endFinishing(host: Host, id: string, tryNo: number | undefined) {
  if (tryNo !== undefined) await markFinishing(host, id, tryNo, false).catch(() => undefined)
  finishing.delete(id)
  await endCheck(host, id)
}

/** T-883: the "restarted" note of a task whose worker's session ended because symcc itself stopped it. */
export const SYMCC_STOPPED_NOTE = `restarted: its worker was stopped by a reload or a takeover`

/**
 * T-743: "try 2  worker restarted after the app was reopened", the 'stage' line of a try whose new worker
 * goes on with the same try after a restart symcc did itself (`why`: that restart's end note, e.g. "after the app was
 * reopened" or "the plugin reloaded and the old worker was gone").
 */
export function workerRestartedEntry(t: Pick<BoardTask, 'role' | 'attempts'>, why: string): TimelineAdd {
  const w = why.trim()
  const reason = !w ? '' : /^after\b/.test(w) ? ` ${w}` : `: ${w}`
  return ['stage', `try ${t.attempts}  worker restarted${reason}`, { try: Number(t.attempts) || 0 }]
}

/** T-452: hand-backs of workers whose task couldn't be marked finished (board.json couldn't be read), by agent id; resumeKept finishes them. */
const keptHandBacks = new Map<string, { w: Worker; answer: string; end: TurnEnd; tokens?: SymccTokens; cost?: number }>()

/** Whether task `id` has a worker's hand-back kept until board.json can be read again (see keptHandBacks). */
export const keptFor = (id: string) => [...keptHandBacks.values()].some(k => k.w.task === id)

/** T-452: board.json can be read again: each kept hand-back is finished as usual (tests, merge); one that fails to again is kept again. */
export function resumeKept(host: Host) {
  for (const [agentId, k] of [...keptHandBacks]) {
    keptHandBacks.delete(agentId)
    workers.set(agentId, k.w)
    // workerFinished marks the task as finishing before its first wait, so the rest of the check leaves it alone
    void workerFinished(host, agentId, k.answer, k.end, k.tokens, k.cost).catch(() => undefined)
  }
}

/** T-428: task `id`'s checker was stopped before its verdict: a new checker starts now (restartCheckers), not only at the next check. */
async function checkerAgainNow(host: Host, id: string) {
  if (!checkerAgain.delete(id)) return
  const agents = await agentsNow(host)
  if (agents) await restartCheckers(host, agents).catch(() => undefined)
}

/**
 * A worker's report arrived but this copy of the plugin doesn't track the agent (it reloaded and
 * hadn't found the worker again yet): when the board still has the agent's task "doing" for this
 * session, the report is taken as that worker's, so its work is still checked and merged.
 */
export async function lateHandBack(host: Host, agentId: string): Promise<boolean> {
  if (isOwnAgent(agentId)) return false
  const b = await load(host).catch(() => null)
  const t = b?.tasks.find(x => workerIdOf(x) === agentId)
  // A task whose worker already handed back (handedBack) is being, or was, checked: not taken again.
  if (!t || t.status !== 'doing' || t.live?.session !== S.me || finishing.has(t.id) || starting.has(t.id) || handedBack(t)) return false
  if (hasWorker(t.id)) return false
  // T-743: the time limit counts from this worker's own start, not the first start of a try that went on after a reopen
  workers.set(agentId, { task: t.id, worktree: worktreeDir(t.id), branch: taskBranch(t), since: workerSince(t.runs?.at(-1)) ?? Date.now() })
  return true
}

/**
 * What agent `agentId` is on the board, whatever session's copy of the plugin started it (T-471), for the guards:
 * - a running worker: the agent of a task "doing" whose try hasn't handed back yet (its folder is the task's own);
 * - a running checker: the checker recorded on a task "doing" (checkerIdOf);
 * - an ended agent: the agent of a task that isn't running it any more (another status, or its try handed back),
 *   which may do nothing more;
 * undefined when it isn't on the board (the lead's own agents, say), or the project folder isn't known.
 * Nothing is added to `workers` (a hand-back keeps lateHandBack's rule). An unreadable board throws, so a guard
 * refuses rather than lets a call through unchecked (see guardFailed). Each agent found is remembered (rememberOnBoard).
 */
export type OnBoard = { kind: 'worker'; worker: Worker } | { kind: 'checker'; task: string; worktree: string } | { kind: 'ended'; task: string }
export async function agentOnBoard(host: Host, agentId: string): Promise<OnBoard | undefined> {
  if (!agentId || !S.root) return undefined
  const b = await load(host)
  const chk = b.tasks.find(x => x.status === 'doing' && checkerIdOf(x) === agentId)
  const t = b.tasks.find(x => workerIdOf(x) === agentId)
  // T-479: an id kept on a try (its worker, or one of its checkers) that isn't running now has ended
  const was = !chk && !t ? b.tasks.find(x => onTask(x, agentId)) : undefined
  const found: OnBoard | undefined = chk
    ? { kind: 'checker', task: chk.id, worktree: worktreeDir(chk.id) }
    : !t
      ? was
        ? { kind: 'ended', task: was.id }
        : undefined
      : t.status !== 'doing' || handedBack(t) || starting.has(t.id) || queuedWorkers.has(t.id)
        ? { kind: 'ended', task: t.id }
        : { kind: 'worker', worker: { task: t.id, worktree: worktreeDir(t.id), branch: taskBranch(t), since: runStart(t) } }
  if (found) rememberOnBoard(agentId)
  return found
}

/** When task `t`'s current worker started (ms; T-743: its own start on a try that went on after a reopen), or now when the board doesn't say. */
function runStart(t: BoardTask): number {
  return workerSince(t.runs?.at(-1)) ?? Date.now()
}

/**
 * The running worker behind `agentId`, for the guards: from memory, or else from the board (agentOnBoard), whatever
 * session started it. Undefined when it is no running worker. An unreadable board throws.
 */
export async function workerOf(host: Host, agentId: string): Promise<Worker | undefined> {
  const w = workers.get(agentId)
  if (w) return w
  const on = await agentOnBoard(host, agentId)
  return on?.kind === 'worker' ? on.worker : undefined
}

// ---------------- a task changed while its work is checked ----------------
// After a worker finishes, its task stays "doing" while the scope check, the tests and the merge
// run (finishWork; for approve, the task stays "review"). The lead can drop, pause or ask about it
// meanwhile: those write the new status at once, mark the task here, and leave its folder alone
// until the check ends (endCheck). The check then stops before the merge (gated), and settle
// keeps the new status. A change of the task during the check is refused (see tools.ts).

/**
 * Symcc was disabled or the board paused (`why`): every check and merge running now stops before the
 * merge. A finishing task goes back to "todo" at once (its files are kept); an approve in progress
 * stays in review. Tasks already stopped another way are left alone. Returns the ids of both kinds.
 */
export async function stopChecks(host: Host, why: string, merges = true): Promise<{ back: string[]; review: string[] }> {
  const back: string[] = []
  const review: string[] = []
  for (const id of [...finishing, ...(merges ? approving : [])]) {
    if (stopAsked.has(id) || back.includes(id) || review.includes(id)) continue
    const kind = await change(host, x => {
      const cur = find(x, id)
      if ((cur?.status === 'review' || cur?.status === 'waiting') && approving.has(id)) return [x, 'review'] as [Board, string]
      if (cur?.status !== 'doing' || !finishing.has(id)) return [x, null] as [Board, null]
      const y = patchTask(x, id, { status: 'todo', note: `stopped: ${why} while its work was being checked; nothing merged, continues when it is on again`, timeline: withTimeline(cur.timeline, now(), stoppedEntry(cur, `${why} while its work was being checked; nothing merged, its files are kept`)), ...endedBy(cur, now(), 'stopped', `${why} while its work was being checked`) }, now())
      return [y, 'back'] as [Board, string]
    })
    if (!kind) continue
    stopAsked.set(id, `stopped because ${why}`)
    offAsked.set(id, why)
    ;(kind === 'back' ? back : review).push(id)
  }
  return { back, review }
}

/** The part of an off reply that names the checks it stopped (empty when there were none). */
export function stoppedChecksText(s: { back: string[]; review: string[] }): string {
  const out: string[] = []
  if (s.back.length) out.push(`${s.back.join(', ')} ${s.back.length === 1 ? 'was' : 'were'} being tested and merged and went back to todo`)
  if (s.review.length) out.push(`${s.review.join(', ')} ${s.review.length === 1 ? 'was' : 'were'} already merging and stayed in review`)
  return out.length ? `${out.join('; ')} (if a merge had already happened, that task is done)` : ''
}

/** Whether task `id`'s finished work is being checked and merged right now. */
export const checkingNow = (id: string, t?: Pick<BoardTask, 'status' | 'live'>) => finishing.has(id) || approving.has(id) || !!t && !!checkStepNow(t, Date.now())

/** The words the lead's tools use when a task they stop is being checked. */
export const CHECKING_TEXT = (id: string) => `${id} is being tested and merged`

/** Whether the owner's approve of task `id` is merging it right now: drop, reject, retry, change and ask refuse it meanwhile. */
export const mergingNow = (id: string, t?: Pick<BoardTask, 'status' | 'live'>) => approving.has(id) || !!t && t.status !== 'doing' && !!checkStepNow(t, Date.now())

/** What those tools answer while task `id` is being approved and merged. */
export const MERGING_TEXT = (id: string) => `${id} is being merged; wait a moment`

/**
 * T-386: tasks whose checker was lost to a reload. After a reload the old copy's checker is stopped as an
 * orphan (stopOrphans), and its answer never reaches the step that waited for it, so the task would stay
 * "doing" in its checker step with nobody on it. Such a task (this session's, its worker handed back, its
 * note the checker's, and no checker of this copy and no live, not stopped checker agent on it, see
 * `agents`) gets a new checker on the same branch commit (its work is committed), and then joins the merge line.
 * This is not a new try (no retry is counted). The lead is told once per restart.
 */
export async function restartCheckers(host: Host, agents: HostAgent[]) {
  const b = await load(host).catch(() => null)
  if (!b || !onHere(b)) return
  const live = liveDriver(await readLeadText(host), Date.now())
  const adoptedIds = new Set([...adoptedCheckers.values()].map(v => v.id))
  const running = new Set([...checkerRuns].filter(([id]) => !adoptedIds.has(id)).map(([, r]) => r.task))
  const checkerAlive = (id: string) => agents.some(a => a.name === checkerName(S.N.name, id) && !stopped.has(a.id) && !ENDED_STATUSES.includes(a.status))
  const lost = b.tasks.filter(t => t.status === 'doing' && t.live?.phase === 'checker' && handedBack(t) && ownedHere(t, S.me, live) && !busyHere(t.id) && !running.has(t.id) && !onPurpose.has(t.id) && (adoptedCheckers.has(t.id) || !checkedAnywhere(t.id, t.attempts, Date.now())) && (!checkerAlive(t.id) || adoptedCheckers.has(t.id)))
  for (const t of lost) {
    // T-1435: claim the try now, before checkAgain's long way to runChecker, so a sibling copy doesn't start a second checker
    // meanwhile. The claim counts while this copy is finishing the task (so it ends by itself when checkAgain stops early).
    checkingTries().set(checkingKey(t.id, t.attempts), { until: Date.now() + (b.max_minutes + 1) * 60_000, held: () => finishing.has(t.id) || busyHere(t.id) })
    void checkAgain(host, t).catch(() => undefined)
  }
}

/**
 * Starts task `t0`'s checker again (see restartCheckers), with the same finishing mark, heartbeat and time limit
 * as a worker's hand-back (workerFinished). When its folder can't be read, the task goes back to "todo"
 * instead (its branch is kept, so the next try goes on from there and the merge path runs again).
 */
export async function checkAgain(host: Host, t0: BoardTask, moved = false) {
  const id = t0.id
  const tryNo = t0.attempts
  if (finishing.has(id)) return
  // taken at once (before any wait), so a regular check meanwhile doesn't send it back or start it twice
  finishing.add(id)
  let go: { b: Board; t: SymccTask; dir: string } | undefined
  try {
    const b = await load(host)
    const t = find(b, id)
    if (!t || !sameTry(t, t0) || t.live?.phase !== 'checker') return
    // The checker may have said OK already and the work reached its branch before the reload (a symcc task's
    // merge reloads the plugin): then it is done, as sendBackIdle would have made it, and no new checker starts.
    const sha = mergedThisTry(t) ?? (S.gitState === 'ok' ? await alreadyMerged(host, t).catch(() => null) : null)
    if (sha) {
      const done = await change(host, x => {
        const cur = find(x, id)
        return cur && cur.status === 'doing' && sameTry(cur, t0) ? ([putTask(x, mergedDone(cur, sha, 'checked again', now())), true] as [Board, boolean]) : ([x, false] as [Board, boolean])
      })
      if (done) tellLead(host, `✓ ${id} is done: its work was already merged (${shortSha(sha)}) when the plugin reloaded.`, { kind: 'done' })
      return
    }
    const dir = worktreeDir(id)
    const note = "restarted: its checker stopped when the plugin reloaded, and its folder couldn't be read to start it again"
    if (await folderGone(host, t0, note, `${id} "${t.title}": its checker stopped when the plugin reloaded and could not be started again (its folder couldn't be read), so it goes back to todo; the next try goes on from the same branch. This is not counted as a retry.`)) return
    // T-1232: a checker lost on a reload or an app close ends at its last heartbeat (the finishing mark's time), not at the new checker's start
    if (!adoptedCheckers.has(id)) await change(host, x => {
      const cur = find(x, id)
      const runs = cur && sameTry(cur, t0) ? withLostCheckerEnd(cur.runs, cur.live?.checking?.at) : undefined
      return cur && runs && runs !== cur.runs ? patchTask(x, id, { runs }, cur.updated_at) : x
    }).catch(() => undefined)
    await markFinishing(host, id, tryNo).catch(() => undefined)
    // told once: a start tried again because the agent type wasn't loaded yet is the same restart
    if (!moved && !checkerNotReady.has(id) && !adoptedCheckers.has(id)) noteForLead(`${id} "${t.title}": its checker stopped when the plugin reloaded, so I started a new checker on the same work. This is not counted as a retry; nothing to do.`)
    go = { b, t, dir }
  } finally {
    if (!go) await endFinishing(host, id, tryNo)
  }
  const { b, t, dir } = go
  await finishUnderLimit(host, id, tryNo, finishLimitMs(mergeTestCount(b, t), testMinutesOf(b)), (gaveUp, over, limit) => checkerStepAgain(host, t, b, dir, true, gaveUp, over, limit, moved))
}

/**
 * Whether task `t0`'s folder can't be read any more (no commit in it). Then the task goes back to "todo" with `note`
 * (only while it is still on the same try), and the lead is told `tell`.
 */
async function folderGone(host: Host, t0: BoardTask, note: string, tell: string): Promise<boolean> {
  const head = await git(host, ['rev-parse', '-q', '--verify', 'HEAD'], worktreeDir(t0.id)).catch(() => null)
  if (head && head.exitCode === 0 && head.stdout.trim()) return false
  const back = await change(host, x => {
    const cur = find(x, t0.id)
    return cur && sameTry(cur, t0) ? ([putTask(x, backToTodo(cur, note, now())), true] as [Board, boolean]) : ([x, false] as [Board, boolean])
  })
  if (back) noteForLead(tell)
  return true
}

/**
 * The checker step of task `t` (in folder `dir`) run again after a reload: its prep step passed before, so its work is
 * committed. With `fromChecker` (its checker was lost, see restartCheckers) anything the old checker left in the folder is
 * thrown away first (so the prep step commits none of it), and a new checker always runs; then the check runs as after a
 * hand-back: prep, the checker, and on its OK the merge line. Without it (its test and merge was cut off, see mergeAgain)
 * a checker runs first only when the checker setting is on and this try has no checker OK yet.
 */
async function checkerStepAgain(host: Host, t: SymccTask, b: Board, dir: string, fromChecker: boolean, gaveUp: () => boolean, release: Promise<unknown>, limit?: TurnLimit, moved = false) {
  const stop = () => (gaveUp() ? 'given up after running too long' : stopAsked.get(t.id))
  const made: string[] = []
  const why = fromChecker ? stop() : undefined
  // a move by the lead (moved) keeps uncommitted edits: the prep step commits them, so they are checked
  if (fromChecker && !moved && !why && !adoptedCheckers.has(t.id)) await cleanFolder(host, dir)
  // T-1068: a checker that kept running over the reload is only waited for (no prep, no folder clean: its try's prep ran before);
  // its verdict then goes on as a fresh checker's would, through the merge line's prep
  const adoptedWas = fromChecker && !why && adoptedCheckers.has(t.id)
  const waited = adoptedWas ? await afterChecker(host, t, b, dir, made, stop, true) : undefined
  const checker = fromChecker || (checkerOn(b) && hasCheckStep(workflowOf(t)) && !t.timeline.some(h => h.kind === 'checker-ok' && h.try === (Number(t.attempts) || 0)))
  const r: CheckResult = why
    ? taskWasResult(why)
    : await checkAndMerge(host, t, dir, b, 'finish', made, stop, false, release, limit, adoptedWas ? async () => waited : checker ? checkerFirst(host, t, b, dir, made, stop, true) : undefined).catch((e: Error) => ({ ok: false, reason: 'other' as const, detail: `checking failed: ${e.message.slice(0, 300)}` }))
  // the checker's agent type isn't loaded yet (just after a reload): the task stays "doing" in its checker step, and the next check starts it again (restartCheckers)
  if (r.again) return
  await finishTail(host, t, b, r, made, await reportSummary(host, t), dir, workerIdOf(t), gaveUp)
}

/**
 * T-733: task `t0`'s test and merge was cut off by a reload (sendBackIdle found it "doing" with a finishing mark no copy
 * refreshes any more): the same branch goes back into the merge line (prep, catch up, test, merge) with the same finishing
 * mark, heartbeat and time limit as a hand-back, instead of failing the try. A checker runs first only when the checker
 * setting is on and this try has no checker OK yet. The timeline says "tests cut off by a reload; testing again"; at most
 * AGAIN_MAX times per try (sendBackIdle sends it back to todo after that). `finishing` is already taken by sendBackIdle.
 */
export async function mergeAgain(host: Host, t0: BoardTask) {
  const id = t0.id
  const tryNo = t0.attempts
  let go: { b: Board; t: SymccTask; dir: string } | undefined
  try {
    const b = await load(host)
    const t = find(b, id)
    if (!t || !sameTry(t, t0)) return
    const dir = worktreeDir(id)
    const note = "restarted: its test and merge stopped before the end (the plugin reloaded), and its folder couldn't be read to test it again"
    if (await folderGone(host, t0, note, `${id} "${t.title}": its test and merge stopped when the plugin reloaded and could not be started again (its folder couldn't be read), so it goes back to todo; the next worker goes on from the same folder and branch.`)) return
    await noteAgain(host, t, RELOAD_AGAIN)
    await markFinishing(host, id, tryNo).catch(() => undefined)
    noteForLead(`${id} "${t.title}": its test and merge stopped when the plugin reloaded, so I put the same branch back in the merge line to test and merge it again. This is not a new try; nothing to do.`)
    go = { b, t, dir }
  } finally {
    if (!go) await endFinishing(host, id, tryNo)
  }
  const { b, t, dir } = go
  await finishUnderLimit(host, id, tryNo, finishLimitMs(mergeTestCount(b, t), testMinutesOf(b)), (gaveUp, over, limit) => checkerStepAgain(host, t, b, dir, false, gaveUp, over, limit))
}

/**
 * Tasks whose worker is being stopped on purpose (pause, drop, ask, change, the board or symcc turned
 * off, ...), with how many regular checks have seen the mark: the one stopping it changes the task's
 * status right after, so meanwhile the regular check must not send it back to todo (sendBackIdle skips
 * it). A mark is gone once the task is no longer "doing", or after one check saw it (the status change
 * then failed: the task is treated as any other again).
 */
export const onPurpose = new Map<string, number>()

/** T-1543: the setup problems the owner was told about here (once each, until a worker starts again). */
export const setupToldHere = new Set<string>()

/**
 * T-428: whether "doing" task `t` was only claimed and its worker queued or starting (its phase is "claimed"), but its
 * worker never started and this copy no longer has it in its start queue (a reload emptied the queue, or the queued
 * start was taken back). Its worker didn't end: it never began. Such a task is unclaimed (see unclaimed), not sent back.
 */
export const queuedNeverStarted = (t: BoardTask) => t.status === 'doing' && t.live?.phase === 'claimed' && !handedBack(t) && !starting.has(t.id) && !queuedWorkers.has(t.id)

/**
 * T-428: task `t`'s claim undone, as if it had never been claimed: "todo" again, its try not counted (attempts back
 * one, the run the claim opened taken off), no timeline line. The next pump claims it again on the same try number.
 */
export function unclaimed(t: BoardTask, at: string): BoardTask {
  const { live: _l, runs: _r, ...rest } = t
  // T-743: a claim that went on with the same try (goOnRun) opened no run and counted no try: its try ends again as it was
  const back = undoGoOn(t.runs)
  if (back) return { ...rest, status: 'todo' as const, note: '', updated_at: at, runs: back }
  const last = t.runs?.at(-1)
  const runs = last && !last.ended ? t.runs!.slice(0, -1) : t.runs
  return { ...rest, status: 'todo' as const, note: '', attempts: Math.max(0, t.attempts - 1), updated_at: at, ...(runs?.length ? { runs } : {}) }
}

/** T-428: board `b` with every task of this session (or a session that no longer drives, see ownedHere) whose queued worker never started unclaimed (see queuedNeverStarted), except those in `keep` (a live worker works on them after all). */
export function unclaimQueued(b: Board, me: string, live: string | null, at: string, keep: string[] = []): Board {
  return { ...b, tasks: b.tasks.map(t => (queuedNeverStarted(t) && ownedHere(t, me, live) && !keep.includes(t.id) ? unclaimed(t, at) : t)) }
}
