import type { SymccTask } from '../../types'
import type { Host } from '../host'
import { type Checking, MERGE_LINE_FILE, type LineEntry, parseMergeLineStrict, mergeLineText, mergeLineStaleMs, lineEntryStale, testMinutesOf, find, checkStepNow, patchTask } from '../board'
import { S } from './state'
import { change, load, locked, now, path, removeFile, safeWrite } from './store'

// ---------------- the merge line: one task's merge turn at a time per repo (T-546) ----------------

/** How often a task whose line has another session's task in front looks again. */
export const MERGE_LINE_POLL_MS = 2_000

/** How old this copy's entries may get before a waiting task dates them again (well under MERGE_LINE_STALE_MS). */
const REDATE_MS = 60_000

/** One go of a task in the line, from this copy of the plugin. */
type Mine = { entry: LineEntry; gone: boolean }

/** This copy's entries in the line, in the order they joined (the place in line comes from the file's order, see place). */
const local: Mine[] = []
let count = 0

/**
 * The keys of this copy's entries that left the line. Their removal from the file waits for the board lock, so for a
 * moment the file may still have them: they are skipped when the line is read, or the next task of this copy would
 * take such an entry as another session's task in front of it (and wait for nothing).
 */
const departed = new Set<string>()

/** Settles when one of this copy's entries leaves the line, so the ones behind it look again at once (no polling between tasks of one copy). */
let wake: () => void = () => {}
let woken = new Promise<void>(r => (wake = r))
function signal() {
  const w = wake
  woken = new Promise<void>(r => (wake = r))
  w()
}

/** T-2122: a task waiting in line was stopped (sent to the owner, dropped, paused): the waiting ones look again now, so it leaves the line at once instead of when the merge in front of it ends. */
export const wakeMergeLine = () => signal()

/** Forgets this copy's entries (what a reload starts with); for the tests' resetPlugin() only. The file stays, as it does over a reload. */
export function resetMergeLine() {
  local.length = 0
  departed.clear()
  signal()
}

const lineFile = () => path(`${S.N.dir}/${MERGE_LINE_FILE}`)

/** The merge line file can't be read or is broken: every merge of the repo stops until it is removed, so the message says where it is and that it may go. */
export class MergeQueueError extends Error {
  constructor(detail: string) {
    super(`the merge queue file ${lineFile()} can't be read (${detail.slice(0, 120)}); if no merge is running, remove it and retry the task`)
    this.name = 'MergeQueueError'
  }
}

/** The line as the file has it; empty only for a genuinely missing file. */
async function readFile($: Host): Promise<LineEntry[]> {
  // no project folder yet: the queue file has no place, so there is no file another session could share
  if (!S.root) return []
  let text: string
  try {
    text = await $.fs.read(lineFile())
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'could not read the queue file'
    let files
    try {
      files = await $.fs.list(path(S.N.dir))
    } catch (listError) {
      const listing = listError instanceof Error ? listError.message : 'could not list the queue folder'
      throw new MergeQueueError(`${detail}; could not verify whether the queue file exists (${listing})`)
    }
    if (!files.some(file => file.name === MERGE_LINE_FILE)) return []
    throw new MergeQueueError(detail)
  }
  try {
    return parseMergeLineStrict(text)
  } catch (e) {
    throw new MergeQueueError(e instanceof Error ? e.message : 'could not parse the queue file')
  }
}

/** The line as the file has it, less this copy's entries that already left (departed); missing files are empty. */
export async function readMergeLine($: Host): Promise<LineEntry[]> {
  return (await readFile($)).filter(e => !departed.has(e.key))
}

/** Changes the line file under the board lock (so two sessions never lose each other's change); an empty line removes the file. Never throws: null when it could not be done. */
async function editLine($: Host, fn: (line: LineEntry[]) => LineEntry[]): Promise<LineEntry[] | null> {
  try {
    return await locked($, async () => {
      const before = await readFile($)
      const after = fn(before.filter(e => !departed.has(e.key)))
      if (after.length === before.length && after.every((e, i) => e === before[i])) return after
      if (after.length) await safeWrite($, lineFile(), mergeLineText(after), 'the merge queue')
      else await removeFile($, lineFile())
      return after
    })
  } catch (e) {
    if (e instanceof MergeQueueError) throw e
    return null
  }
}

const liveKeys = () => new Set(local.filter(m => !m.gone).map(m => m.entry.key))

/**
 * The keys of the entries in `others` (not this copy's) that are stale: dated longer ago than mergeLineStaleMs (from the
 * board's test_minutes), or their task is no longer being checked by any copy of the plugin
 * (gone from the board, or its check mark is no longer refreshed: its check ended or was given up, or its session died),
 * or their task is one this copy checks now (an earlier go of it, say one cut short by a reload). A board that can't be read: only the age counts.
 */
async function staleOf($: Host, others: readonly LineEntry[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (!others.length) return out
  const b = await load($).catch(() => null)
  const mineNow = new Set(local.filter(m => !m.gone).map(m => m.entry.task))
  const at = Date.now()
  for (const e of others) {
    const cur = b ? find(b, e.task) : undefined
    if (mineNow.has(e.task) || lineEntryStale(e, at, mergeLineStaleMs(testMinutesOf(b ?? {})))) out.add(e.key)
    else if (b && (!cur || !checkStepNow(cur, at))) out.add(e.key)
  }
  return out
}

/** Task `task` joins the back of the line. Its place among this copy's tasks is taken at once (before any wait), so calls in a row keep their order. */
function join($: Host, task: string, repo: string): { me: Mine; joined: Promise<unknown> } {
  const entry: LineEntry = { task, repo, key: `${S.me || 'unknown'}:${++count}:${Math.random().toString(36).slice(2, 8)}`, session: S.me || 'unknown', joined: now(), at: Date.now() }
  const me: Mine = { entry, gone: false }
  local.push(me)
  // an entry of the same task not of a go running now is an earlier go's (a task that was in line before a reload joins again)
  const joined = editLine($, line => {
    const keys = liveKeys()
    const kept = line.filter(e => e.task !== task || keys.has(e.key))
    // let go (`release`) before its place was written: it stays out
    return me.gone ? kept : [...kept, entry]
  })
  return { me, joined }
}

/** Takes go `me` out of the line (once; later calls do nothing), so the next one has its turn. */
async function leave($: Host, me: Mine) {
  if (me.gone) return
  me.gone = true
  departed.add(me.entry.key)
  const at = local.indexOf(me)
  if (at >= 0) local.splice(at, 1)
  signal()
  try {
    if (await editLine($, line => line.filter(e => e.key !== me.entry.key))) departed.delete(me.entry.key)
  } catch (e) {
    if (!(e instanceof MergeQueueError)) throw e
  }
}

/** Dates this copy's entries again, so no other session takes them as stale while a long turn (or wait) goes on. */
async function redate($: Host) {
  const at = Date.now()
  const keys = liveKeys()
  for (const m of local) m.entry = { ...m.entry, at }
  await editLine($, line => line.map(e => (keys.has(e.key) ? { ...e, at } : e)))
}

/**
 * How many tasks are in front of go `me`, taken from the file's order alone (so every session sees the same order and
 * no two tasks wait for each other), and how many of those are other sessions' tasks. Stale entries of others are taken
 * out of the file on the way; an entry of ours that is no longer in the file (taken out by another session, or the file
 * was removed) joins again at the back. When the file can't be written, this copy's missing entries count as at the
 * back in the order they joined, so its own tasks still keep one order among them.
 */
async function place($: Host, me: Mine): Promise<{ ahead: number; others: number }> {
  const keys = liveKeys()
  let line = await readMergeLine($)
  const stale = await staleOf($, line.filter(e => !keys.has(e.key)))
  if (stale.size) line = (await editLine($, l => l.filter(e => !stale.has(e.key)))) ?? line.filter(e => !stale.has(e.key))
  if (!line.some(e => e.key === me.entry.key)) {
    const missing = (l: LineEntry[]) => local.filter(m => !m.gone && !l.some(e => e.key === m.entry.key)).map(m => m.entry)
    line = (await editLine($, l => (l.some(e => e.key === me.entry.key) ? l : [...l, me.entry]))) ?? line
    if (!line.some(e => e.key === me.entry.key)) line = [...line, ...missing(line)]
  }
  const at = Math.max(0, line.findIndex(e => e.key === me.entry.key))
  // only tasks of the same repo are in front: other repos' tasks merge at the same time (T-1181)
  const ahead = line.slice(0, at).filter(e => (e.repo ?? '') === (me.entry.repo ?? ''))
  return { ahead: ahead.length, others: ahead.filter(e => !keys.has(e.key)).length }
}

/**
 * Sets task `t`'s check step to what `mark` makes of it (like markStep in review.ts, for the queue step), while the task
 * is still as it was and its check not stopped. Going into the queue also ends the checker phase (the checker's verdict is
 * in, so a reload must not start a second checker). Never throws.
 */
async function markLine($: Host, t: Pick<SymccTask, 'id' | 'status' | 'attempts'>, mark: (cur: Checking | undefined) => Checking | undefined, stopped?: () => unknown) {
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || cur.status !== t.status || cur.attempts !== t.attempts || stopped?.() !== undefined) return x
    const checking = mark(cur.live?.checking)
    if (checking === cur.live?.checking) return x
    return patchTask(x, t.id, { live: { checking, ...(checking?.step === 'queue' && cur.live?.phase === 'checker' ? { phase: undefined } : {}) } }, now())
  }).catch(() => undefined)
}

export type LineOptions<T> = {
  /** the task as its check began: while it waits, its check step is the queue with its place (checking { step: 'queue',
   *  place }) */
  t?: Pick<SymccTask, 'id' | 'status' | 'attempts'>
  /** asked before each look: when it gives a value (the task was dropped, paused or given up), the task leaves the line and that value is returned, `run` never runs */
  stopped?: () => T | undefined
  /** settles when the caller gave this go up as stuck: it leaves the line then, even if `run` is still going, so the ones behind it go on */
  release?: Promise<unknown>
  /** the turn's time limit (see TurnLimit): started when the turn begins, stopped when it ends, so waiting in line never counts */
  limit?: TurnLimit
  /** the task's repo (repoOf): only tasks of the same repo wait for each other; none is the board's own repo */
  repo?: string
}

/**
 * The time limit of a merge turn (finishLimitMs, core/lead.ts): `start` starts it from zero when a turn begins (each
 * go of a check is a turn of its own), `stop` stops it when the turn ends. Nothing runs it while the task waits in line.
 */
export type TurnLimit = { start(): void; stop(): void }

/**
 * Runs `run` (task `task`'s turn: catch up with its target branch, test, move the branch) once it is at the front of
 * the merge line of its repo (MERGE_LINE_FILE keeps one line per repo), so only one task of a repo merges at a time,
 * across tasks, target branches and sessions, oldest first; tasks of other repos take their turns at the same time. `run` gets `refresh`, which dates this copy's entries again (call it before each long
 * step, say each test command). The task leaves the line however `run` ends. See LineOptions for the rest.
 */
export async function inMergeLine<T>($: Host, task: string, run: (refresh: () => Promise<void>) => Promise<T>, o: LineOptions<T> = {}): Promise<T> {
  const { me, joined } = join($, task, o.repo && o.repo !== S.root ? o.repo : '')
  void o.release?.then(() => leave($, me), () => leave($, me))
  let shown = 0
  let before: Checking | undefined
  let turn = false
  try {
    await joined
    // a go given up as stuck (`release`) is out of the line: the ones behind it no longer wait, and it waits for no one
    while (!me.gone) {
      const s = o.stopped?.()
      if (s !== undefined) {
        await leave($, me)
        return s
      }
      const next = woken
      const { ahead, others } = await place($, me)
      if (ahead === 0) break
      const n = ahead + 1
      if (o.t && n !== shown) {
        const first = !shown
        shown = n
        await markLine($, o.t, cur => {
          if (first) before = cur
          return { step: 'queue', place: n, at: now() }
        }, o.stopped)
      }
      if (Date.now() - me.entry.at > REDATE_MS) await redate($)
      // another session's task is in front: look again in a while; else one of ours is, and its leaving wakes this one
      if (others) await $.clock.sleep(MERGE_LINE_POLL_MS)
      else await next
    }
    turn = true
  } catch (e) {
    await leave($, me)
    throw e
  } finally {
    // the queue step goes back to what it was. A task going on to its turn
    // keeps the queue step until the turn's first step (markStep 'testing') replaces it, so the Stage line never steps
    // back from the queue; a task leaving the line without its turn (stopped, failed) gets its old step back, fresh.
    if (o.t && shown) {
      const was = before
      await markLine($, o.t, cur => (!turn && cur?.step === 'queue' ? was && { ...was, at: now() } : cur))
    }
  }
  o.limit?.start()
  try {
    return await run(() => redate($))
  } finally {
    o.limit?.stop()
    await leave($, me)
  }
}
