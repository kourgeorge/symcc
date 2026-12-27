// The session's start and end, split out of symcc.ts (T-877): sessionStarting, sessionStart and the steps it shares
// with /<name>-init (initProject), the watchdog and heartbeat timers, the guard-only start of a worker's folder, and
// /clear and session end. symcc.ts re-exports the entry points; this file imports neither symcc.ts nor slash-commands.ts.
import type { SymccMode } from '../../types'
import { type Board, type BoardTask, settingShown, LEAD_BEAT_MS, openOnStart, modeText, modeOf, emptyBoard, workerIdOf } from '../board'
import { nextIdFree } from './archive'
import type { Host } from '../host'
import { holdBranchReads, taskBranchesView } from './branches'
import { moveOldOrgMem } from './org-mem'
import { migrateIfOld, nameIfMissing } from './migrate-data'
import { gitReady, checkProjects, allGitReady, recheckGit } from './git'
import { claimLead, carryDriver, publish, handOver, releaseLead, startHere, offHereBeat } from './lead'
import { loadRoles } from './roles'
import { loadKinds } from './kinds'
import { scheduleScouts, seedExampleScouts } from './scouts'
import { S, onHere, loadVersion, timers, beats, workers, queuedWorkers, finishing, approving, scoutRuns } from './state'
import { startLagTimer } from './slow-log'
import { path, load, saveMigrated, startWait, boardMtime, lastSavedBoardText } from './store'
import { everyMs } from './limits'
import { projectRoot, sessionFolder, isWorkerFolder } from './project-root'
import { openPane } from './open'
import { pump } from './workers'
import { check } from './watch'
import { cleanLeftoverTmp } from './cleanup'
import { isDamSession } from './dam'
import { digestTick } from './digest'
import { stopContainerAgents } from './container-agents'
import { checkForUpdate } from './update-check'
import { tellLeadWaits } from './health'

/** Counts sessionStart runs, so a late claimLead of an earlier start doesn't end a newer one's wait. */
let starts = 0

/**
 * The session is starting: no work starts until sessionStart has finished. Call it first, then register the host's
 * agent types, tools and commands (a pump started meanwhile, e.g. by a lead tool call, must find the worker type),
 * then call sessionStart.
 */
export function sessionStarting() {
  S.startupDone = false
  holdBranchReads(true)
}

/** The watchdog's timer went off (every 2 minutes): look for stuck workers and tasks. */
export function watchdogTick(host: Host) {
  if (S.guardOnly) return // a worker folder only guards: the timers touch nothing
  // git init by hand clears the notice. T-887: not while git is missing: on a Mac without the command-line tools,
  // running the /usr/bin/git stand-in opens Apple's install pop-up each time; Check again or a new session looks then
  if (!S.fresh && !allGitReady() && S.gitState !== 'no-git') void recheckGit(host).catch(() => undefined)
  void check(host).catch(() => undefined)
  void digestTick(host).catch(() => undefined)
}

/** The lead heartbeat's timer went off: the driver refreshes its heartbeat; the others look whether it went stale and take over. */
export function leadBeat(host: Host) {
  // T-793: a window off here drives nothing; it only keeps the driver notice fresh
  if (S.fresh || S.guardOnly || S.followOnly) return // guardOnly: a worker folder never claims a lead; followOnly (T-1698) never drives
  if (S.offHere) return void offHereBeat(host).catch(() => undefined)
  void claimLead(host)
    .then(async d => (d ? pump(host) : undefined))
    .catch(() => undefined)
}

/**
 * The session started (after sessionStarting and the host's registration): learns the project, migrates old files,
 * claims the lead, loads scouts, roles and task types, starts the timers and opens the board panel.
 */
export async function sessionStart(host: Host) {
  // A session in one of symcc's worker folders (<main project>/.<name>/worktrees/...) only guards (see guardStart);
  // any other folder, an owner's own second checkout too, runs normally with its own root.
  const own = await sessionFolder(host)
  const main = await projectRoot(host, own).catch(() => own)
  if (await isWorkerFolder(host, own, main).catch(() => false)) return guardStart(host, main)
  S.guardOnly = false
  // claimLead may wait on the clock: for the board lock (up to 5 s), for old workers it stopped
  // to end (up to ORPHAN_WAIT_MS, 20 s) and for the reload settle (2 s). A hook has 10 s and
  // clock waits count against it, so session start doesn't wait for those: once claimLead is
  // about to wait (startWait.mark), the rest of the start goes on and claimLead finishes on its
  // own. S.startupDone stays false until claimLead has finished, so pump starts no work before
  // old tasks went back to "todo". When nothing waits, all of it runs in order as before.
  const run = ++starts
  let leadDone = true
  let lead: Promise<unknown> = Promise.resolve()
  // Even if a later step throws, pump must not stay blocked for the whole session.
  try {
    await loadVersion(host)
    S.root = main || own
    S.home = (await host.env('HOME').catch(() => undefined)) ?? ''
    // T-1016: a window that drove under the old id and now has a new one is still the same window
    const oldMe = S.me
    const wasDriving = S.driving && !S.fresh && !S.offHere && !!oldMe
    S.me = await host.session.id().catch(() => `session-${Math.random().toString(36).slice(2, 10)}`)
    S.chat = (await isDamSession(host)) ? 'dam' : ''
    // T-795: a new project (no board.json) stays off, like plain Claude, until the owner runs /<name>-init (T-844: no .<name> in this folder or above): nothing is
    // written, no lead is claimed, no scouts are seeded and no timer starts; only the band and status line say so.
    S.fresh = !(await host.fs.exists(path(S.N.boardFile)).catch(() => false))
    S.offHere = false
    S.driving = false
    if (S.fresh) {
      S.enabledNow = false
      await publish(host, await load(host).catch(() => emptyBoard())) // T-1582: load refuses a missing board.json next to an archive; the window stays off until /init
      return
    }
    // T-804: old data shapes are brought up to date first (backup kept), before anything below can save over them.
    // If that fails, nothing below that saves runs (the owner was told once).
    // The archive is left out of this check: both archive writers check it right before they write (T-1564).
    if (!(await migrateIfOld(host, true, false))) {
      // Finished tasks kept whole in board.json move to their parts files once (T-675).
      await saveMigrated(host).catch(() => undefined)
      await moveOldOrgMem(host).catch(() => undefined)
      await nameIfMissing(host)
    }
    // T-1041: with another live window driving, this one starts on and follows it (startHere), before it can claim the lead
    if (wasDriving && oldMe !== S.me) await carryDriver(host, oldMe).catch(() => undefined)
    await startHere(host).catch(() => undefined)
    // T-1417: until the claim settles (it may wait), a window that sees no other live driver doesn't say "another session drives"
    S.claiming = !S.driver
    // Become the driver if nobody drives the board. As the driver, old workers still running
    // from before a reload are stopped first and their tasks go back to "todo".
    const waits = new Promise<void>(r => (startWait.mark = r))
    leadDone = false
    lead = (S.followOnly ? Promise.resolve(false) : claimLead(host, true)) // T-1698: a follow-only session never claims
      .catch(async () => {
        S.driving = false
        S.claiming = false
        // T-1428: the view published while the claim was pending said "driving"; a failed claim must not leave it so
        if (await host.fs.exists(path(S.N.boardFile)).catch(() => false)) await load(host).then(b => publish(host, b)).catch(() => undefined)
      })
      .finally(() => {
        leadDone = true
        S.claiming = false
      })
    await Promise.race([lead, waits])
    startWait.mark = null
    if (!(await host.fs.exists(path(S.N.boardFile)))) await publish(host, await load(host).catch(() => emptyBoard())) // T-1582: a missing board.json next to an archive is refused by load; the window stays off until /init
    // A board.json that can't be read: load already kept a copy and told the owner (once); nothing
    // more happens now and board.json is left as it is. The heartbeat's pump starts work once it is fixed.
    // The board panel opens by itself every session, driver or not.
    await startSteps(host, { cleanTmp: true, unreadable: 'skip', openIf: b => openOnStart(b) && onHere(b) })
  } finally {
    holdBranchReads(false)
    startWait.mark = null
    const done = () => {
      if (run !== starts) return
      S.startupDone = true
      void checkForUpdate(host)
      void tellLeadWaits(host).catch(() => undefined)
      void pump(host).catch(() => undefined)
    }
    if (leadDone) done()
    else void lead.then(done)
  }
}

/**
 * The start steps sessionStart and initProject share, once the lead claim is under way: the example scouts (a new
 * project, no scouts folder yet, gets the plugin's, all paused; run now still runs them), the scouts' timers, the roles
 * and kinds, (with `cleanTmp`) the temp files a killed session left, the watchdog and heartbeat; then the board is read,
 * git looked at once (with no git, no repo or no commit, the lead is told once and nothing starts), the board published
 * and the panel opened when `openIf` says so, without taking the cursor from the prompt (on a narrow terminal Claude
 * Code may not place it; the band above the prompt and /<name> still work). None of the steps before the read stops
 * the start. `unreadable`: what a board.json that can't be read does: 'skip' the rest (answers null), or 'throw'.
 */
async function startSteps(host: Host, o: { cleanTmp: boolean; unreadable: 'skip' | 'throw'; openIf: (b: Board) => boolean | Promise<boolean> }): Promise<Board | null> {
  await seedExampleScouts(host).catch(() => undefined)
  await scheduleScouts(host).catch(() => undefined)
  await loadRoles(host).catch(() => undefined)
  await loadKinds(host).catch(() => undefined)
  if (o.cleanTmp) await cleanLeftoverTmp(host).catch(() => undefined)
  startTimers(host)
  const b = o.unreadable === 'skip' ? await load(host).catch(() => null) : await load(host)
  if (!b) return null
  await gitReady(host, b).catch(() => undefined)
  await checkProjects(host, b).catch(() => undefined)
  await publish(host, b)
  if (await o.openIf(b)) await openPane(host, { tab: 'live', focus: false, quiet: true })
  // T-1465: the task pages' Branch facts are read now, after the panel is open (they update the view when they end)
  holdBranchReads(false)
  taskBranchesView(host, b)
  return b
}

/** T-1914: how often the driver looks whether another process changed board.json (as `symcc serve` does, T-1715). */
export const BOARD_WATCH_MS = 2000

let boardWatch: { cancel(): void } | null = null
let watchSeen: number | null = null
let watchBusy = false
/** T-1927: the tasks "doing" at the watch's last look, with their worker ids. */
let watchDoing = new Map<string, string | undefined>()
/** T-1938: every task's status at the watch's last look. */
let watchStatus = new Map<string, string>()
/** T-1938: the board's mode and whether symcc was on here at the watch's last look (null: no look yet). */
let watchMode: SymccMode | null = null
let watchOn: boolean | null = null

/**
 * T-1914: the driver's 2 s look at board.json. Only when its mtime changed since the last look is the file read, and
 * only when it holds driver_requests does the driver pump, so a request from another window starts within seconds,
 * not at the next 30 s heartbeat. T-1927: it pumps too when a task it runs a worker for left "doing" (or names another
 * worker) since the last look, so a drop, pause, ask, change or "merged" in another window stops that worker within
 * seconds. T-1938: and when the board turned paused or symcc disabled since the last look, so the pump (reconcileOwn)
 * stops every worker, scout and check. The driver's own writes carry no requests (it only takes them off) and match
 * its workers, so they pump nothing (its own pause or disable leaves nothing running here, so it pumps nothing); the file is read
 * as text, so the session's own load and publish state are untouched. T-2064: a file another window changed (its text is
 * not this session's last save) is loaded and drawn, so the panel shows it at once (a question answered there leaves it).
 */
export async function boardWatchTick(host: Host): Promise<void> {
  if (watchBusy || !S.driving || S.followOnly || S.guardOnly || !S.startupDone) return
  watchBusy = true
  try {
    const m = await boardMtime(host)
    if (m === null || m === watchSeen) return
    watchSeen = m
    const text = await host.fs.read(path(S.N.boardFile)).catch(() => '')
    const raw = (() => {
      try {
        const v = JSON.parse(text) as { driver_requests?: unknown; tasks?: unknown; mode?: unknown; enabled?: boolean } | null
        return v && typeof v === 'object' ? v : undefined
      } catch {
        return undefined
      }
    })()
    const reqs = raw?.driver_requests
    const gone = workerGone(raw?.tasks)
    // only with something of its own still running: the driver's own pause or disable already stopped everything
    const stopped = (raw ? boardStopped(raw) : false) && runsAnything()
    // T-2064: another window's change this session has not drawn (a question answered on its board, say) is drawn
    // here, so the panel drops it now; the driver's own saves (the same text again too) are not. It is drawn but not
    // counted as seen (S.boardMtime), so serve's own look at another process's change (T-1715) still pumps for it
    if ((Array.isArray(reqs) && reqs.length) || gone || stopped) await pump(host)
    // Only a whole file (it parsed) is drawn, and loaded quietly: a file read mid-write is left to the next look, never
    // reported to the owner or the lead as broken
    if (raw && m !== S.boardMtime && text !== lastSavedBoardText()) {
      const seen = S.boardMtime
      await publish(host, await load(host, true))
      S.boardMtime = seen
    }
  } catch {
    // a failed look waits for the next one
  } finally {
    watchBusy = false
  }
}

const runsAnything = () => workers.size > 0 || queuedWorkers.size > 0 || finishing.size > 0 || approving.size > 0 || scoutRuns.size > 0

/** T-1938: true when board.json (as read) turned paused, or turned symcc off here, since the watch's last look. */
function boardStopped(raw: { mode?: unknown; enabled?: boolean }): boolean {
  const mode = modeOf(raw)
  const on = onHere(raw)
  const turned = (mode === 'paused' && watchMode !== null && watchMode !== 'paused') || (!on && watchOn === true)
  watchMode = mode
  watchOn = on
  return turned
}

/**
 * T-1927: true when a task this window runs (or queued) a worker for was "doing" at the watch's last look and now
 * is not in `tasks` (board.json as read), or names another live worker: another window dropped, paused, asked,
 * changed or marked it merged, and the pump (reconcileOwn) stops that worker. T-1938: a task whose status changed
 * since the last look to one that is not "doing" counts too, even when no look saw it "doing" (dropped within 2 s of
 * its worker starting). The driver takes a worker out of its list before it writes the task's next status (a
 * hand-back to review, say), so its own writes pump nothing, nor does a worker on a task whose status stays put or
 * that is not on the board (a test's, say).
 */
function workerGone(tasks: unknown): boolean {
  if (!Array.isArray(tasks)) return false
  const before = watchDoing
  const now = new Map<string, string | undefined>()
  const was = watchStatus
  const status = new Map<string, string>()
  for (const t of tasks as BoardTask[]) {
    if (!t || typeof t.id !== 'string') continue
    status.set(t.id, String(t.status))
    if (t.status === 'doing') now.set(t.id, workerIdOf(t))
  }
  watchDoing = now
  watchStatus = status
  const moved = (task: string) => was.has(task) && status.has(task) && was.get(task) !== status.get(task)
  const left = (task: string) => !now.has(task) && (before.has(task) || moved(task))
  for (const [agentId, w] of workers) {
    if (left(w.task)) return true
    const other = now.get(w.task)
    if (before.has(w.task) && other && other !== agentId) return true
  }
  for (const w of queuedWorkers.values()) if (left(w.task)) return true
  return false
}

/** The watchdog, the lead heartbeat and the board watch start (again). */
function startTimers(host: Host) {
  S.watchdog?.cancel()
  S.watchdog = host.clock.every(2 * 60_000, () => watchdogTick(host))
  S.beat?.cancel()
  S.beat = host.clock.every(LEAD_BEAT_MS, () => leadBeat(host))
  startBoardWatch(host)
  startLagTimer(host)
}

/** T-1914: starts (again) the driver's board watch; sessionEnd cancels it with the other beats. */
export function startBoardWatch(host: Host) {
  boardWatch?.cancel()
  watchSeen = null
  watchBusy = false
  watchDoing = new Map()
  watchStatus = new Map()
  watchMode = null
  watchOn = null
  boardWatch = everyMs(host, BOARD_WATCH_MS, () => void boardWatchTick(host))
}

/**
 * T-844: makes the board in `dir`, a folder the session may not even run in. It names `dir` everywhere and never reads or sets
 * the session's state (S.root, S.guardOnly, S.fresh, S.gitState, S.toldGit), so a running session's board is untouched
 * while it works. It sets up no git. Returns the error, '' when done.
 */
async function createBoardIn(host: Host, dir: string): Promise<string> {
  try {
    await host.run(['mkdir', '-p', `${dir}/${S.N.dir}`], { cwd: dir })
    // T-1582, T-1589: task ids never go back: a new board starts after the highest id used (archive, parts files, reports)
    const b = { ...emptyBoard(), next_id: await nextIdFree(host, dir) }
    await host.fs.write(`${dir}/${S.N.boardFile}`, JSON.stringify(b, null, 2) + '\n')
  } catch (err) {
    return (err as Error).message
  }
  return ''
}

/** A window that started with no board looks again for a board in its own folder; if one is there now, it starts the normal way (a follower when another window drives, a lead otherwise). */
export async function refreshFresh(host: Host) {
  if (!S.fresh || S.guardOnly) return
  const own = await sessionFolder(host)
  const main = (await projectRoot(host, own).catch(() => own)) || own
  if (await host.fs.exists(`${main}/${S.N.boardFile}`).catch(() => false)) await sessionStart(host).catch(() => undefined)
}

/**
 * T-844: /<name>-init, like the git command that starts a repo: creates the board in the folder the session started in,
 * turns symcc on, and starts what a normal start does (the lead claim, example scouts, timers, git check, the panel); the
 * lead is told it is the lead now. Where a board is found (here or above) it changes nothing. A folder with no .git of its
 * own still gets its board (T-861): the board shows a "no git" notice with a Set up git button (never a parent folder's
 * repo), and no worker starts until git is set up. Init never sets git up itself; the lead is told and asks the owner.
 * If another window already runs symcc here, this one follows it (see startHere).
 */
export async function initProject(host: Host, tell: (text: string) => void): Promise<string> {
  const own = (await sessionFolder(host)).replace(/[\\/]+$/, '') || '/'
  // like git init: only a board in this exact folder stops it; one in a folder above does not
  // T-1589: an empty board.json (only whitespace) counts as no board: the new one is written over it
  const there = await host.fs.exists(`${own}/${S.N.boardFile}`).catch(() => false)
  if (there && (await host.fs.read(`${own}/${S.N.boardFile}`).catch(() => 'x')).trim()) return S.offHere ? `${S.N.name} is already set up here, but it is off in this window. /${S.N.name}-enable turns it back on.` : `${S.N.name} is already set up here.`
  // T-861: init always makes the board and never sets up git; with no git the board shows a notice and its Set up git button does the git part
  const failed = await createBoardIn(host, own)
  if (failed) return `${S.N.name} was not set up here: ${failed}`
  // the session's own folder with no board: it switches itself on, like a new start
  S.root = own
  S.fresh = false
  S.enabledNow = true
  await nameIfMissing(host)
  await startHere(host).catch(() => undefined)
  S.startupDone = false
  try {
    if (!S.followOnly) await claimLead(host, true).catch(() => (S.driving = false))
    // no leftover temp files to clean in a board just made (the regular check cleans them anyway); the panel opens unless it is shown already
    const b = (await startSteps(host, { cleanTmp: false, unreadable: 'throw', openIf: async b => openOnStart(b) && !(await host.ui.panes().then(ps => ps.some(p => p.id === S.N.pane && p.isShown), () => false)) }))!
    // T-1451: no .git here at all: the git check calls that fine (a workspace over repos), so say it here; with no commits or no git the check told the lead already
    const noRepo = S.driving && S.gitRoot === 'no-repo' ? ` This folder has no git repo of its own. Ask the owner whether to set one up here (a .gitignore and a first commit); only on their yes run ${S.N.name} setup_git. If this is a control center over several repos, they can say no and add the repos as projects.` : ''
    tell(`The owner ran /${S.N.name}-init in this folder. You are the lead now; the board is in mode ${modeOf(b)}.${S.driving ? '' : ' Another window drives the board.'}${noRepo}`)
    return `${S.N.name} is on in this project, in mode ${settingShown('mode', modeOf(b))}: ${modeText(modeOf(b))}.`
  } finally {
    holdBranchReads(false)
    S.startupDone = true
    void pump(host).catch(() => undefined)
  }
}

/**
 * A "guard only" start, for a copy of the plugin running in a worker's folder (a worktree): S.root is the main project
 * (`root` when the host passes it, else from git, see mainRoot), and the roles, kinds and board are read, so toolCheck
 * and checkEdit can judge that copy's tool calls. It never claims lead.json, starts no timer, seeds no scouts, and
 * never publishes or creates board.json; the session that drives the board does all of that.
 */
export async function guardStart(host: Host, root?: string) {
  S.guardOnly = true
  S.driving = false
  await loadVersion(host).catch(() => undefined)
  S.root = root || (await projectRoot(host, await sessionFolder(host)).catch(() => '')) || S.root
  S.home = (await host.env('HOME').catch(() => undefined)) ?? ''
  S.me = await host.session.id().catch(() => `session-${Math.random().toString(36).slice(2, 10)}`)
  if (!S.root) return
  await loadRoles(host).catch(() => undefined)
  await loadKinds(host).catch(() => undefined)
  await load(host).catch(() => undefined)
}

/** What a guard-only copy (see guardStart) answers for symcc's own tools and commands: the board is run from the main project. */
export const guardOnlyText = () => `This ${S.N.name} copy runs in a worker's folder and only guards tool calls; use the ${S.N.name} board from the main project folder.`

/**
 * The chat was cleared (Claude Code's /clear): the session ends but the process goes on under a new session id, and
 * no session start follows: the timers, workers and scouts are kept, and the lead is handed over to the new id.
 */
export async function sessionCleared(host: Host) {
  // a guard-only copy only follows the new id: it never touches the lead or the board
  if (S.guardOnly) {
    S.me = (await host.session.id().catch(() => S.me)) || S.me
    return
  }
  await handOver(host).catch(() => undefined)
}

/** The session ends: the timers stop and the lead is let go. */
export async function sessionEnd(host: Host) {
  for (const t of timers.splice(0)) t.cancel()
  // T-1417: the merge and check heartbeats stop too, or they keep rewriting the board after a reload
  for (const t of [...beats]) t.cancel()
  S.watchdog?.cancel()
  S.watchdog = null
  S.beat?.cancel()
  S.beat = null
  // T-1521: agents started in containers (the container setting) end with the session
  await stopContainerAgents()
  // a guard-only copy never claimed the lead, so it has nothing to let go (and takes no board lock for it)
  if (!S.guardOnly) await releaseLead(host)
}
