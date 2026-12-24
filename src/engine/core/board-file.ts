// The board file itself: its shape, loading it safely, the lock, and finding a task.
import type { SymccMode, SymccRun, SymccStatus, SymccTask, SymccTokens } from '../../types'
import { dataDir } from '../name'
import { cleanTokens, keepAgentIds } from './runs'
import { isNum, isObj, parseStamp } from './text'
import { timelineEntryOk } from './timeline'
import { type OwnerQuestion, type Ask, cleanAsk, cleanQuestions } from './questions'
import { workflowOf, isWorkflowName } from './workflows'
import { type ProjectSettings, type TestSet, isProjectName, isTestSets } from './test-sets'
export { workflowOf }

/**
 * T-1202: the number of the data shape this symcc writes (board.json's `data_version`). Raise it in any release that
 * changes the data shape (a new or renamed field, anything an older copy would drop or misread when it saves), together
 * with a step in core/old-data.ts that moves old data. The move writes it; a normal save keeps the number it read; a
 * symcc that finds a higher number in the file does not write (it is older than the data). Shape 1 is the board's old
 * `version: 1`; 2 is the shape after the history -> timeline move (T-1192); 3 adds the board's `name` (T-1218); 4 adds
 * a task's git request (`ask.git`) and allowed git commands (`git_allowed`, T-1479), which an older copy drops from the ask.
 * T-1490 keeps 4: the allowed commands moved to a new task field (`git_allows`), which an older copy of shape 4 keeps
 * when it saves (it keeps a task's unknown fields).
 */
export const DATA_VERSION = 4

export type Board = {
  data_version: number
  /** T-1218: the board's own friendly name ("power-falcon"), picked once; its task branches are symcc/<name>/T-n */
  name?: string
  next_id: number
  /** paused: nothing runs; review: work runs and finished work waits for the owner; auto (the default): finished work that passes merges on its own */
  mode: SymccMode
  /** T-1317: named sets of shell commands that must pass before a task's work is merged; a set runs when a changed file matches its `when` (none: before every merge) */
  test_sets?: TestSet[]
  max_parallel: number
  /** a worker running longer than this (plus its task's extra_minutes) makes symcc ask the owner for more time (see overtimeQuestion) */
  max_minutes: number
  /** how many new tries a task gets on its own after its tests fail, before it is marked failed */
  auto_retries: number
  /** how many minutes each test command may run before merging (see testMinutesOf); absent: 10 */
  test_minutes?: number
  /** open the board panel by itself when a session starts (true unless turned off) */
  open_on_start: boolean
  /**
   * what plays when a task is merged or a question waits for the owner: voice ("T-3 done"), sound 1 / 2 / 3
   * (a chime from that sound set) or off; absent: the best this machine can play (see notifyOf)
   */
  notify?: Notify
  /** the whole plugin enabled or disabled (/<name>-enable, /<name>-disable); disabled: Claude works as normal, the board is kept. true unless disabled */
  enabled: boolean
  /** done and dropped tasks older than this many days move to archive.json (0 = never) */
  archive_days: number
  /**
   * a change task whose commit edits code but no test file: off (nothing), ask (the default; absent = ask:
   * it merges and the lead is told) or review (it waits for the owner's review instead of merging)
   */
  tests_with_changes?: TestsWithChanges
  /**
   * the checker setting: true (on) makes a fresh checker try to break each change after the prep step, before it
   * joins the merge line where its tests run (see core/checker.ts); absent or false: off, the default
   */
  checker?: boolean
  /** the container setting (T-1520): the container image every agent and merge test runs in (see process/container-runner.ts); absent: off, the default */
  container?: string
  /** T-1137: the settings of a project (a repo folder below the board folder), by folder name; only test_sets for now (T-1153: used by that project's merges) */
  projects?: Record<string, ProjectSettings>
  tasks: BoardTask[]
  /** what was moved to archive.json: counts and the tries' totals, so views don't read the archive */
  archived?: ArchivedTotals
  /** the ids of archived tasks that were done, so a task waiting on one still starts */
  archived_done?: string[]
  /** the lead's questions for the owner that are not about one task (see core/questions.ts); absent until the first one */
  questions?: OwnerQuestion[]
  /** the next question number ("Q-n"); absent until the first question */
  next_question?: number
  /** T-1720: what a follow-only session (the MCP server) asked the driving session to run for it (see DriverRequest); absent when none */
  driver_requests?: DriverRequest[]
  /** T-1913: what the driver answered a window that asked it (see DriverReply); the asking window shows each once and takes it off; absent when none */
  driver_replies?: DriverReply[]
}

/**
 * T-1720: work only the driving session runs (`symcc serve`), asked by a follow-only session (the MCP server): `approve`,
 * `merge` (a merge that waited for the owner's files) and `tests` (the stage move to tests) of task `id`; `run` (run now,
 * `anyway`: past what it waits on) of task `id`; `scout` (run now) of the scout named `id`. The driver takes each one
 * off the board, runs it as a local call would, and tells the lead the outcome. T-1729: `send` gives task `id`'s running
 * worker a message: `text` 'note' (the lead's `note`, already in the details) or 'wrap-up' (its time is up).
 */
export type DriverRequest = { action: 'approve' | 'merge' | 'move' | 'run' | 'scout' | 'send'; id: string; anyway?: boolean; stage?: 'tests' | 'check'; text?: 'note' | 'wrap-up'; note?: string; from?: DriverAsker; at?: number }
/**
 * T-1913: the window that asked a driver request: its session id, its app ("Claude Code", "MCP server") and its name
 * when its host told one. A request written before T-1913 has no `from` (nor `at`, the ms it was asked).
 */
export type DriverAsker = { session: string; app: string; name?: string }
/** T-1913: the driver's outcome of a request, for the window (session `to`) that asked it; `at`: ms it was written. */
export type DriverReply = { to: string; text: string; at: number }
const DRIVER_ACTIONS: readonly string[] = ['approve', 'merge', 'move', 'run', 'scout', 'send']

/** `v` as a list of driver requests: the good entries (a bad one is dropped); undefined when none is left. */
function cleanDriverRequests(v: unknown): DriverRequest[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v.flatMap((r): DriverRequest[] => {
    if (!isObj(r) || !DRIVER_ACTIONS.includes(r.action as string) || typeof r.id !== 'string' || !r.id.trim()) return []
    // a send says what it sends: a note (with its text) or the wrap-up
    if (r.action === 'send' && !(r.text === 'wrap-up' || (r.text === 'note' && typeof r.note === 'string' && r.note.trim()))) return []
    const from = isObj(r.from) && typeof r.from.session === 'string' && r.from.session && typeof r.from.app === 'string' && r.from.app
      ? { session: r.from.session, app: r.from.app, ...(typeof r.from.name === 'string' && r.from.name ? { name: r.from.name } : {}) }
      : undefined
    return [{ action: r.action as DriverRequest['action'], id: r.id, ...(r.anyway === true ? { anyway: true } : {}), ...(r.stage === 'tests' || r.stage === 'check' ? { stage: r.stage } : {}), ...(r.action === 'send' ? { text: r.text as 'note' | 'wrap-up', ...(r.text === 'note' ? { note: r.note as string } : {}) } : {}), ...(from ? { from } : {}), ...(isNum(r.at) && r.at > 0 ? { at: r.at } : {}) }]
  })
  return out.length ? out : undefined
}

/** `v` as a list of driver replies: the good entries (a bad one is dropped); undefined when none is left. */
function cleanDriverReplies(v: unknown): DriverReply[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v.flatMap((r): DriverReply[] => (isObj(r) && typeof r.to === 'string' && r.to && typeof r.text === 'string' && r.text && isNum(r.at) ? [{ to: r.to, text: r.text, at: r.at }] : []))
  return out.length ? out : undefined
}

/** The 7 sound sets a "sound N" notify can play, so the owner can tell which project chimed. */
export type SoundSet = 1 | 2 | 3 | 4 | 5 | 6 | 7
export const SOUND_SETS: SoundSet[] = [1, 2, 3, 4, 5, 6, 7]
/** The sets a project with no choice can get by default: only 1-3, so adding sets never moves an existing project (T-1406). */
export const DEFAULT_SOUND_SETS: SoundSet[] = [1, 2, 3]
export const isSoundSet = (x: unknown): x is SoundSet => SOUND_SETS.includes(x as SoundSet)

/** What plays when a task is merged or waits for the owner: the voice, a chime of sound set N, or nothing. */
export type Notify = 'voice' | `sound ${SoundSet}` | 'off'
export const NOTIFY_CHOICES: Notify[] = ['voice', 'sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off']
export const isNotify = (x: unknown): x is Notify => NOTIFY_CHOICES.includes(x as Notify)
/** The notify choice that chimes sound set `set` ("sound 2"). */
export const soundNotify = (set: SoundSet): Notify => `sound ${set}`
/** The sound set a notify choice chimes (2 for "sound 2"), or null for voice and off. */
export const notifySet = (n: Notify): SoundSet | null => (n.startsWith('sound ') ? (Number(n.slice(6)) as SoundSet) : null)
/** What kind of thing a notify choice plays: off, sound (any set) or voice. */
export const notifyKind = (n: Notify): 'off' | 'sound' | 'voice' => (n === 'off' || n === 'voice' ? n : 'sound')

/** The project's folder name: the last part of `root` ('' when there is none). */
export const projectFolder = (root: string): string => String(root ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

/**
 * The sound set a project gets when none is chosen: a stable hash (FNV-1a) of its folder name, as 1, 2 or 3 (never a later set),
 * so two projects usually chime differently with no setup. The same name always gives the same set.
 */
export function soundSetFor(root: string): SoundSet {
  const name = projectFolder(root).toLowerCase()
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0
  return DEFAULT_SOUND_SETS[h % DEFAULT_SOUND_SETS.length]!
}

/** What happens to a change task that edits code but no test file: off, ask (merge and tell the lead) or review (wait for the owner). */
export type TestsWithChanges = 'off' | 'ask' | 'review'
export const TESTS_WITH_CHANGES_CHOICES: TestsWithChanges[] = ['off', 'ask', 'review']
export const isTestsWithChanges = (x: unknown): x is TestsWithChanges => TESTS_WITH_CHANGES_CHOICES.includes(x as TestsWithChanges)
/** The tests_with_changes setting in use: the board's choice, else ask. */
export const testsWithChangesOf = (b: { tests_with_changes?: unknown } | null | undefined): TestsWithChanges => (isTestsWithChanges(b?.tests_with_changes) ? b!.tests_with_changes as TestsWithChanges : 'ask')

/** The running totals of archived tasks: how many were done and dropped, and their tries' time, tokens and cost. */
export type ArchivedTotals = { done: number; dropped: number; tries: number; ms: number; tokens?: SymccTokens; cost?: number }

/**
 * What a task keeps only while one try of it lives (T-807), all in `task.live`, which patchTask cleans in one place
 * (the task's status or try changed: what no longer holds is dropped):
 * `session`: while "doing", the session whose worker owns it.
 * `phase`: while "doing", how far the try got before its hand-back: "claimed" (claimed, the worker is queued or being
 * started), "worker" (the worker is on it). After the hand-back it is "checker" while the task's
 * checker runs (it stays when the check mark is cleared, so a reloaded copy finds a task whose checker it lost), else none; the step is `checking.step`.
 * `checking`: the step symcc is in while it checks the task's finished work (a finished try, an approve or a merge that
 * waited for the owner's files), with `at`: when that copy of the plugin last said it is still at it (an ISO time,
 * refreshed often), so a reloaded copy doesn't send the task back meanwhile. A "doing" task with `checking` is one
 * whose worker handed back. Only while "doing", "review" or "waiting", on the same try.
 * `merge_wait`: its work is finished and checked (on its branch), and only the merge waits for these files of the
 * owner on the branch it merges into (uncommitted changes, untracked or ignored files in the way); only while
 * "waiting" (a finished worker's try) or "review" (an approve). The regular check, a retry or an approve then only
 * merges it, with no new worker.
 * Over time (a worker running past max_minutes, see overtimeQuestion), all only while "doing" on one try:
 * `extra_minutes`: the minutes the owner added to this try's limit; `time_ask`: when the owner was asked
 * for more time (the worker keeps working meanwhile); `wrap_up`: when the worker was told its time is up
 * and to hand back (it is stopped WRAP_UP_GRACE_MS later).
 * What the running try recorded for its hand-back, kept here (not only in the plugin's memory) so a plugin
 * reload mid-try doesn't lose it; only while "doing" on one try: `ask`: its worker's ask_owner call (an Ask record by 'worker')
 * (the last one wins), or a git request (by 'symcc', T-1479), which a later ask_owner call never replaces (T-1490); `refused`: the paths of its edits refused as outside the task's files.
 * `tested` (T-1068): the commit the checker was started on (the tested HEAD), so a checker kept over a plugin reload is put back there too.
 */
export type Live = { session?: string; phase?: Phase; checking?: Checking; merge_wait?: Blockers; extra_minutes?: number; time_ask?: string; wrap_up?: string; ask?: Ask; refused?: string[]; tested?: string }
/** How far a "doing" try got before its worker handed back (see Live). */
export type Phase = 'claimed' | 'worker' | 'checker'
const PHASES: readonly Phase[] = ['claimed', 'worker', 'checker']

/**
 * A task as the board file keeps it: `live`: what only one running try holds (see Live). `failed_on`: why a "failed" task failed, when a later step needs to
 * know (only "clash": its branch conflicts with the one it merges into, so its next try merges that in first).
 */
export type BoardTask = SymccTask & { /** T-1479: its question may carry a git request (see Ask) */ ask?: Ask; /** T-1490: git commands the owner allowed for this task's workers, kept for every try (see GitAllow) */ git_allows?: GitAllow[]; /** T-1137: the folder below the board folder (a repo of its own) the task belongs to; missing = no project */ project?: string; live?: Live; failed_on?: 'clash'; answer?: string; suggested?: string[]; size?: ChangeSize; done?: string; /** T-1351: the word of the worker's `Result:` line; only shown, never used to decide anything */ report_result?: 'done' | 'partial' | 'blocked'; /** T-1817: a to-do task starts no sooner than this ISO time (the pause before an automatic retry after an API error); only while "todo" */ not_before?: string; /** T-1817: the try whose API error got the one automatic retry, so a second one in a row fails */ api_retried?: number }

/** T-1490: a git command the owner allowed for a task: the exact command text (trimmed). It passes the guard only as the same text. */
export type GitAllow = { command: string }

/** T-1080: how big a task's change is: files changed, lines added and lines removed (git diff --shortstat); saved at each hand-back and at the merge. */
export type ChangeSize = { files: number; added: number; removed: number }

/**
 * What a task is for: the name of a kind file (see core/kinds.ts), e.g. "bug" or "docs". Every task type ends in a
 * commit, tests and a merge like a "change" (the default), except "investigation", which ends in its worker's
 * hand-back (the answer), with nothing committed, tested or merged. Stored only when it is not "change".
 */
export type TaskKind = string
/** The kind a task has when none is set. */
export const DEFAULT_KIND = 'change'
/** The kind whose task hands back an answer and merges nothing. */
export const INVESTIGATION = 'investigation'
/** The kind whose task is general work: it runs like an investigation, but ends done on its own with its report kept. */
export const ERRAND = 'errand'
/** A kind's name: letters, digits, - and _ only (it is a file name), stored in lowercase. */
export const KIND_NAME = /^[a-z0-9_-]{1,64}$/
/** Whether `k` could be a kind's name (whether such a kind file exists is checked where the kinds are loaded). */
export const isKind = (k: unknown): k is TaskKind => typeof k === 'string' && KIND_NAME.test(k.trim().toLowerCase())
/** A task's kind, in lowercase: "change" when it has none. */
export const kindOf = (t: { kind?: unknown } | undefined): TaskKind => {
  const k = t?.kind
  return isKind(k) ? k.trim().toLowerCase() : DEFAULT_KIND
}
/** The most of an investigation's answer kept on the task (the full text stays in its report file). */
export const ANSWER_MAX_CHARS = 4000

/** The step of checking a task's finished work: "prep" (symcc's own commit, secret-name and scope check before the merge),
 *  "checker" (a checker agent tries to break it; only with the checker setting on), "queue" (waiting for its turn in
 *  the merge line, see inMergeLine), "testing" (catching up with its target branch and running the test commands),
 *  "merging" (moving the branch). */
export type CheckStep = 'prep' | 'testing' | 'checker' | 'queue' | 'merging'
/** The check steps a merge turn marks with markStep (the queue is marked by the merge line itself). */
export type TurnStep = Exclude<CheckStep, 'queue'>
/** A task's check step and when it was last marked fresh; `place` only in the queue (1 = its turn is next). */
export type Checking = { step: CheckStep; at: string; place?: number; queued?: true }
export const CHECK_STEPS: readonly CheckStep[] = ['prep', 'testing', 'checker', 'queue', 'merging']
/** The statuses a task may be checked in: a finished try ("doing"), an approve ("review"), a merge waiting for the owner's files ("waiting"). */
export const CHECKED_STATUSES: readonly SymccStatus[] = ['doing', 'review', 'waiting']
/** The statuses of a finished task: done or dropped. */
export const FINISHED: readonly SymccStatus[] = ['done', 'dropped']
/** Whether task `t` is finished (done or dropped). */
/** A task's priority (T-967, like Unix nice): a whole number from PRIORITY_MIN to PRIORITY_MAX; every task starts at 0, lower runs first. */
export const PRIORITY_MIN = -20
export const PRIORITY_MAX = 19
/** Whether `v` is a priority a task may have. */
export const isPriority = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= PRIORITY_MIN && (v as number) <= PRIORITY_MAX
/** The reason priority `v` is refused, or '' when it is fine. */
export const priorityError = (v: unknown): string => (isPriority(v) ? '' : `priority must be a whole number from ${PRIORITY_MIN} to ${PRIORITY_MAX} (0 is normal; lower runs first), not ${JSON.stringify(v) ?? String(v)}`)
/** A priority as the board shows it: '' for 0, else "p-1", "p+2". */
export const priorityMark = (p: number | undefined): string => (!p ? '' : `p${p > 0 ? '+' : ''}${p}`)
/** Run order: the lower priority first, then the older task (the lower number). */
export const byRunOrder = (x: Pick<SymccTask, 'id' | 'priority'>, y: Pick<SymccTask, 'id' | 'priority'>): number => (x.priority ?? 0) - (y.priority ?? 0) || idNumber(x.id) - idNumber(y.id)
/** The number in a task id ("T-12" is 12); `none` for anything else. */
export const idNumber = (id: string, none: number = Number.MAX_SAFE_INTEGER) => Number(/^T-(\d+)$/.exec(id)?.[1] ?? none)

/** The next id number: above every id in `ids` and never below `from`. */
export const nextIdAbove = (ids: readonly string[], from = 1) => Math.max(from, ...ids.map(id => idNumber(id, 0) + 1))
export const isFinished = (t: { status?: unknown } | null | undefined): boolean => FINISHED.includes(t?.status as SymccStatus)

/** `c` when it is a proper checking step, else undefined. */
export function asChecking(c: unknown): Checking | undefined {
  if (!c || typeof c !== 'object') return undefined
  const { step, at, place, queued } = c as Checking
  if (!CHECK_STEPS.includes(step) || typeof at !== 'string' || !at) return undefined
  if (step === 'checker' && queued === true) return { step, at, queued }
  return step === 'queue' && Number.isInteger(place) && place! > 0 ? { step, at, place } : { step, at }
}

/** The owner's files that stop a merge: uncommitted changes (`dirty`), untracked and git-ignored files, each only where the merge changes files. */
export type Blockers = { dirty: string[]; untracked: string[]; ignored: string[] }

/** All the owner's files in `b`, in the order dirty, untracked, ignored. */
export const blockerFiles = (b: Blockers): string[] => [...b.dirty, ...b.untracked, ...b.ignored]

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')

/** `v` as Blockers when it is one, else undefined. */
export function asBlockers(v: unknown): Blockers | undefined {
  if (!isObj(v)) return undefined
  const o = v as Record<string, unknown>
  const pick = (k: string) => (o[k] === undefined ? [] : strings(o[k]) ? (o[k] as string[]) : null)
  const dirty = pick('dirty'), untracked = pick('untracked'), ignored = pick('ignored')
  return dirty && untracked && ignored ? { dirty, untracked, ignored } : undefined
}

/** Whether task `t` only waits for the owner's files before its finished work is merged (see Live.merge_wait). */
export const waitsForFiles = (t: { status?: unknown; live?: { merge_wait?: unknown } } | undefined): boolean => {
  if (!t || (t.status !== 'waiting' && t.status !== 'review')) return false
  const b = asBlockers(t.live?.merge_wait)
  return !!b && blockerFiles(b).length > 0
}

/** The data folder for the default name. For another name use namesFor(name). */
export const DATA_DIR = dataDir()
/** a lock older than this was left by a session that died, and may be taken over */
export const LOCK_STALE_MS = 30_000

/** A board lock: who holds it, since when, and (T-659, when the host can tell) the holder's process: its pid and start time. */
export type Lock = { session: string; at: number; pid?: number; started?: number }

export const lockText = (session: string, at: number, holder?: { pid: number; started: number }) =>
  JSON.stringify(holder ? { session, at, pid: holder.pid, started: holder.started } : { session, at }) + '\n'

export function parseLock(text: string | null): Lock | null {
  const l = parseStamp(text, 'at', true)
  if (!l) return null
  const o = JSON.parse(text ?? '') as { pid?: unknown; started?: unknown }
  return isNum(o.pid) && Number.isInteger(o.pid) && o.pid > 0 && isNum(o.started) ? { ...l, pid: o.pid, started: o.started } : l
}

/** The process lock text `text` names as its holder, or undefined (an older lock, or one from a host that can't see processes). */
export function lockHolder(text: string | null): { pid: number; started: number } | undefined {
  const l = parseLock(text)
  return l?.pid !== undefined && l.started !== undefined ? { pid: l.pid, started: l.started } : undefined
}

/**
 * Whether a lock may be taken over: its holder's process is gone (`holderAlive` false, T-659), or it is older than
 * LOCK_STALE_MS (or dated far in the future, a broken clock). `holderAlive` undefined (no pid in the lock, or the host
 * can't tell) keeps the time rule alone. A lock we can't read is judged by the file's own time.
 */
export function isLockStale(text: string | null, nowMs: number, fileMs?: number, maxAgeMs = LOCK_STALE_MS, holderAlive?: boolean): boolean {
  if (holderAlive === false) return true
  const at = parseLock(text)?.at ?? fileMs
  if (at === undefined || !Number.isFinite(at)) return true
  return nowMs - at > maxAgeMs || at - nowMs > maxAgeMs
}

/** The container image of board `b` ('' when it is off). */
export const containerOf = (b: { container?: unknown }): string => (typeof b?.container === 'string' ? b.container.trim() : '')

/** How many minutes one test command may run before merging, on a board without test_minutes. */
export const DEFAULT_TEST_MINUTES = 10

/** The minutes one test command of board `b` may run before merging: its test_minutes (absent or not usable: DEFAULT_TEST_MINUTES). */
export const testMinutesOf = (b: { test_minutes?: unknown }): number => (typeof b?.test_minutes === 'number' && Number.isFinite(b.test_minutes) && b.test_minutes >= 1 ? Math.round(b.test_minutes) : DEFAULT_TEST_MINUTES)

/**
 * The merge line, one merge at a time per repo (<data folder>/merge-line.json, T-546): every way into a merge (a hand-back, an approve, a
 * finished work whose files are clear again, a checker's pass) joins it, across tasks and sessions, and only
 * the task at its front has its turn: catch up with the target branch, run the tests, move the branch (see inMergeLine
 * in app/merge-line.ts). Entries are kept oldest first: the task, a key for that one go, its session, when it joined,
 * and `at`, the last time its copy of the plugin said it is still alive. An entry dated more than mergeLineStaleMs
 * ago (twice one test command's time limit, the board's test_minutes) is stale. The file survives a reload; a task
 * that was in line then simply joins again.
 */
export const MERGE_LINE_FILE = 'merge-line.json'
export const mergeLineStaleMs = (testMinutes: number) => 2 * testMinutes * 60_000
/** `repo` is the task's repo (T-1181): each repo has its own line inside the file; none is the line of a board that is its own repo. */
export type LineEntry = { task: string; key: string; session: string; joined: string; at: number; repo?: string }
export const mergeLineText = (line: readonly LineEntry[]) => JSON.stringify({ line }, null, 2) + '\n'
/** The entries of merge line file text `text`, oldest first; malformed data is skipped for callers that need tolerant display/compatibility. */
export function parseMergeLine(text: string | null): LineEntry[] {
  if (text === null) return []
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return [] }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { line?: unknown }).line)) {
    return []
  }
  const raw = (parsed as { line: unknown[] }).line
  const str = (v: unknown) => typeof v === 'string' && v.length > 0
  return raw.filter((e): e is LineEntry => !!e && typeof e === 'object'
    && str((e as Partial<LineEntry>).task)
    && str((e as Partial<LineEntry>).key)
    && str((e as Partial<LineEntry>).session)
    && str((e as Partial<LineEntry>).joined)
    && typeof (e as Partial<LineEntry>).at === 'number'
    && Number.isFinite((e as Partial<LineEntry>).at)
    && ((e as Partial<LineEntry>).repo === undefined || typeof (e as Partial<LineEntry>).repo === 'string'))
}

/** Strict queue parsing: malformed JSON or any invalid root/entry shape is rejected. */
export function parseMergeLineStrict(text: string): LineEntry[] {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('invalid merge-line.json: invalid JSON') }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { line?: unknown }).line)) {
    throw new Error('invalid merge-line.json: queue shape is invalid')
  }
  const raw = (parsed as { line: unknown[] }).line
  const str = (v: unknown) => typeof v === 'string' && v.length > 0
  const valid = raw.every(e => !!e && typeof e === 'object'
    && str((e as Partial<LineEntry>).task)
    && str((e as Partial<LineEntry>).key)
    && str((e as Partial<LineEntry>).session)
    && str((e as Partial<LineEntry>).joined)
    && typeof (e as Partial<LineEntry>).at === 'number'
    && Number.isFinite((e as Partial<LineEntry>).at)
    && ((e as Partial<LineEntry>).repo === undefined || typeof (e as Partial<LineEntry>).repo === 'string'))
  if (!valid) throw new Error('invalid merge-line.json: queue entry shape is invalid')
  return raw as LineEntry[]
}
/** Whether line entry `e` is older (or dated further ahead) than `maxAgeMs`. */
export const lineEntryStale = (e: Pick<LineEntry, 'at'>, nowMs: number, maxAgeMs: number) => nowMs - e.at > maxAgeMs || e.at - nowMs > maxAgeMs
/** A task's note while it waits in the merge queue ("queue (n)"), `n` being its place in it (the task whose turn it is now is 1). */
export const inLineNote = (n: number) => `queue (${n})`

/**
 * The temp file a save of `file` writes first (then renames over `file`): `<file>.<session>.<n>.tmp`, where `n`
 * is new for every save (a counter and a random part). Two saves of one file at the same time, in one session
 * or two, never share a temp file, so neither can rename the other's away.
 */
export function tmpName(file: string, session: string, n: string): string {
  const safe = (x: string) => String(x ?? '').replace(/[^\w-]/g, '_') || 'unknown'
  return `${file}.${safe(session)}.${safe(n)}.tmp`
}

/** Names of the temp files a save leaves behind if its session is killed mid-save (see tmpName): <name>.json (.lock, .md) + .<session>.<n>.tmp. T-804: any file, not a list of owners. */
const LEFTOVER_TMP = /^[\w-][\w.-]*\.(?:json|lock|md)\.[\w-][\w.-]*\.tmp$/

/**
 * Which files in the data folder are leftover temp files that may be deleted: only
 * <file>.<session>[.<n>].tmp of any .json, .lock or .md file symcc saves (see tmpName), and only once they are older than maxAgeMs (a fresh one may still be in use by another
 * session). A file with no usable time, or dated in the future, is kept. Anything else (board.json, lead.json,
 * ...) is never chosen.
 */
export function leftoverTmpFiles(files: { name: string; mtimeMs?: number }[], nowMs: number, maxAgeMs = LOCK_STALE_MS): string[] {
  if (!Array.isArray(files) || !Number.isFinite(nowMs)) return []
  return files
    .filter(f => typeof f?.name === 'string' && LEFTOVER_TMP.test(f.name))
    .filter(f => typeof f.mtimeMs === 'number' && Number.isFinite(f.mtimeMs) && f.mtimeMs <= nowMs && nowMs - f.mtimeMs > maxAgeMs)
    .map(f => f.name)
}
/** Open work. Backlog tasks are not open: they never start and block nothing (see BACKLOG_FROM). */
export const OPEN: SymccStatus[] = ['todo', 'doing', 'paused', 'waiting', 'review', 'failed']

/** The states a task may be stashed into the backlog from ("doing" only after its worker is stopped). */
export const BACKLOG_FROM: SymccStatus[] = ['todo', 'doing', 'paused', 'failed']

/** How many automatic retries after failing tests a new board allows. */
export const DEFAULT_AUTO_RETRIES = 2

/** How many days a done or dropped task stays on the board before it is archived, on a new board (0 = never). */
export const DEFAULT_ARCHIVE_DAYS = 14

/** A new board. There is no board-wide branch: each task merges into the branch it was made on (see intoOf). */
export function emptyBoard(): Board {
  return { data_version: DATA_VERSION, next_id: 1, mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: DEFAULT_AUTO_RETRIES, open_on_start: true, enabled: true, archive_days: DEFAULT_ARCHIVE_DAYS, tasks: [] }
}

/** What reading board.json found: the board, and what was wrong with the file (if anything). */
export type BoardRead = {
  board: Board
  /** set when the file can't be read at all (not JSON, or not a board): the reason. Never save over such a file. */
  broken?: string
  /** how many task entries were skipped because they were not a task (null, wrong shape, a repeated id) */
  skipped: number
  /** the settings whose value was bad and were set to their default */
  fixed: string[]
}

const STATUSES: SymccStatus[] = ['backlog', 'todo', 'doing', 'paused', 'waiting', 'review', 'failed', 'done', 'dropped']


/** Each setting with the test its value must pass; a value that fails is replaced by the default. */
const SETTING_OK: { [K in Exclude<keyof Board, 'data_version' | 'tasks' | 'next_id' | 'archived' | 'archived_done' | 'questions' | 'next_question' | 'driver_requests' | 'driver_replies'>]: (v: unknown) => boolean } = {
  name: v => typeof v === 'string' && /^[a-z]+-[a-z]+$/.test(v),
  mode: v => isMode(v),
  test_sets: v => isTestSets(v),
  max_parallel: v => isNum(v) && v >= 0,
  max_minutes: v => isNum(v) && v >= 0,
  auto_retries: v => isNum(v) && v >= 0,
  test_minutes: v => isNum(v) && v >= 1,
  open_on_start: v => typeof v === 'boolean',
  notify: v => isNotify(v),
  enabled: v => typeof v === 'boolean',
  archive_days: v => isNum(v) && v >= 0,
  tests_with_changes: v => isTestsWithChanges(v),
  checker: v => typeof v === 'boolean',
  container: v => typeof v === 'string',
  projects: v => isObj(v) && Object.values(v).every(p => isObj(p) && (p.path === undefined || (typeof p.path === 'string' && p.path.startsWith('/'))) && (p.test_sets === undefined || isTestSets(p.test_sets))),
}

/**
 * The archived totals from the file, or undefined when missing or not usable (they then start from zero).
 */
function cleanArchived(v: unknown): ArchivedTotals | undefined {
  if (!isObj(v)) return undefined
  const n = (x: unknown) => (isNum(x) && x >= 0 ? x : 0)
  const out: ArchivedTotals = { done: n(v.done), dropped: n(v.dropped), tries: n(v.tries), ms: n(v.ms) }
  const tok = cleanTokens(v.tokens)
  if (tok) out.tokens = tok
  if (isNum(v.cost) && v.cost >= 0) out.cost = v.cost
  return out
}

/** What each list field of a task may hold; anything else in it is dropped (see cleanTask). */
const LIST_OK: Record<'files' | 'after' | 'timeline', (v: unknown) => boolean> = {
  files: v => typeof v === 'string' && !!v.trim(),
  after: v => typeof v === 'string' && /^T-\d+$/.test(normId(v)),
  timeline: timelineEntryOk,
}

/** `v` as GitAllow entries: those with a command, the rest dropped. */
const cleanGitAllows = (v: unknown): GitAllow[] =>
  (Array.isArray(v) ? v : []).flatMap(a => (isObj(a) && typeof a.command === 'string' && a.command.trim() ? [{ command: a.command }] : []))

/**
 * A task entry from the file made usable, or null when it is not a task (it is then skipped).
 * What it had to drop from inside the task (bad list entries, bad tries) is added to `fixed`.
 */
function cleanTask(t: unknown, fixed: string[] = []): BoardTask | null {
  if (!isObj(t) || typeof t.id !== 'string' || !t.id.trim() || !STATUSES.includes(t.status as SymccStatus)) return null
  const x = { ...t } as Record<string, unknown>
  const id = normId(t.id)
  if (!/^T-\d+$/.test(id)) return null
  if (id !== t.id) {
    fixed.push(`${t.id.trim()}: id read as ${id}`)
    x.id = id
  }
  for (const k of ['title', 'details', 'note']) if (typeof x[k] !== 'string') x[k] = ''
  for (const k of ['files', 'after', 'timeline'] as const) {
    if (!Array.isArray(x[k])) {
      x[k] = []
      continue
    }
    const all = x[k] as unknown[]
    const ok = all.filter(LIST_OK[k])
    if (ok.length < all.length) fixed.push(`${id}: ${all.length - ok.length} bad ${k} ${all.length - ok.length === 1 ? 'entry' : 'entries'} dropped`)
    x[k] = k === 'after' ? [...new Set((ok as string[]).map(normId))] : ok
  }
  if ('runs' in x) {
    if (!Array.isArray(x.runs)) {
      fixed.push(`${id}: runs was not a list, cleared`)
      x.runs = []
    } else {
      const bad = x.runs.filter(r => !isObj(r)).length
      if (bad) fixed.push(`${id}: ${bad} bad ${bad === 1 ? 'try' : 'tries'} dropped`)
      // T-479: the agent ids kept on its tries, cleaned (a bad or extra one is dropped)
      const kept = keepAgentIds(x.runs as SymccRun[])
      if (kept !== x.runs) {
        fixed.push(`${id}: bad agent ids on its tries dropped`)
        x.runs = kept
      }
    }
  }
  if (!isPriority(x.priority)) x.priority = 0
  if (!isNum(x.attempts)) x.attempts = 0
  if (x.branch !== null && typeof x.branch !== 'string') x.branch = null
  if ('ask' in x) {
    const ask = cleanAsk(x.ask)
    if (ask) x.ask = ask
    else delete x.ask
  }
  if ('git_allows' in x) {
    const allows = cleanGitAllows(x.git_allows)
    if (allows.length) x.git_allows = allows
    else delete x.git_allows
  }
  // T-1490: T-1479's allowed commands had no folders, so none can be bound to the folder it was asked in: dropped
  delete x.git_allowed
  // T-1153: a project must be a plain folder name ("../x", "/abs", "a/b" are dropped): its git work runs in that folder
  if ('project' in x && !isProjectName(x.project)) delete x.project
  if ('merge_into' in x && !(typeof x.merge_into === 'string' && x.merge_into.trim())) delete x.merge_into
  if ('kind' in x) {
    if (kindOf(x) === DEFAULT_KIND) delete x.kind
    else x.kind = kindOf(x)
  }
  // the workflow saved when the kind was set (see workflowOf); only a known one that is not change is kept
  if ('workflow' in x && !(isWorkflowName(x.workflow) && x.workflow !== 'code')) delete x.workflow
  if ('answer' in x && typeof x.answer !== 'string') delete x.answer
  // T-632: org-mem suggestions from its reports (see addSuggestions), kept until it is done or dropped
  if ('suggested' in x && !(strings(x.suggested) && (x.suggested as string[]).length)) delete x.suggested
  if ('report_result' in x && !(x.report_result === 'done' || x.report_result === 'partial' || x.report_result === 'blocked')) delete x.report_result
  if (x.merge_main !== true) delete x.merge_main
  if (x.failed_on !== 'clash' || x.status !== 'failed') delete x.failed_on
  if ('not_before' in x && !(x.status === 'todo' && typeof x.not_before === 'string' && Number.isFinite(Date.parse(x.not_before)))) delete x.not_before
  if ('api_retried' in x && !(Number.isInteger(x.api_retried) && (x.api_retried as number) > 0)) delete x.api_retried
  const live = cleanLive(x.live, x.status as SymccStatus)
  if (live) x.live = live
  else delete x.live
  return cleanCommitFields(x) as BoardTask
}

/** `v` as a task's live object (see Live) for a task in `status`, with only what holds there; undefined when nothing does. */
export function cleanLive(v: unknown, status: SymccStatus): Live | undefined {
  if (!isObj(v)) return undefined
  const out: Live = {}
  const doing = status === 'doing'
  if (doing && typeof v.session === 'string' && v.session) out.session = v.session
  if (doing && PHASES.includes(v.phase as Phase)) out.phase = v.phase as Phase
  const checking = CHECKED_STATUSES.includes(status) ? asChecking(v.checking) : undefined
  if (checking) out.checking = checking
  const mw = asBlockers(v.merge_wait)
  if (mw && (status === 'waiting' || status === 'review') && blockerFiles(mw).length) out.merge_wait = mw
  if (doing && isNum(v.extra_minutes) && v.extra_minutes > 0) out.extra_minutes = v.extra_minutes
  if (doing && typeof v.time_ask === 'string' && v.time_ask) out.time_ask = v.time_ask
  if (doing && typeof v.wrap_up === 'string' && v.wrap_up) out.wrap_up = v.wrap_up
  const ask = doing ? cleanAsk(v.ask) : undefined
  if (ask) out.ask = ask
  if (doing && strings(v.refused) && v.refused.length) out.refused = v.refused
  if (doing && typeof v.tested === 'string' && /^[0-9a-f]{7,64}$/.test(v.tested)) out.tested = v.tested
  return Object.keys(out).length ? out : undefined
}

/** The branch a task merges into (see SymccTask.merge_into); "main" for a task that has none (made by hand or in a test). */
export const intoOf = (t: { merge_into?: unknown }): string => (typeof t?.merge_into === 'string' && t.merge_into.trim() ? t.merge_into.trim() : 'main')

/**
 * Reads board.json's text. No text (no file) is a new, empty board. Text that is not JSON, or
 * not a board object, is `broken`: the board returned then is only a stand-in and must never be
 * saved over the file. Inside a readable file it is forgiving: a bad task entry is skipped (and
 * counted), a bad setting gets its default (and is named in `fixed`), every good value is kept.
 */
export function readBoard(text: string | null): BoardRead {
  if (text === null || text === undefined) return { board: emptyBoard(), skipped: 0, fixed: [] }
  if (!String(text).trim()) return { board: emptyBoard(), skipped: 0, fixed: [], broken: 'the file is empty' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { board: emptyBoard(), broken: `not valid JSON (${String((e as Error)?.message ?? e).slice(0, 120)})`, skipped: 0, fixed: [] }
  }
  return readBoardValue(raw)
}

/** readBoard for board.json's content already parsed (e.g. joined with its finished tasks' parts, see core/board-parts.ts). */
/**
 * T-1431: the board (or one project's settings) `o` read from a file: an old `test_commands` list becomes a first test set
 * named "always" with no `when`, put before its test_sets, and `test_commands` is gone (the next save writes it so). `o` itself is not changed.
 */
function withTestSetsOnly(o: Record<string, unknown>): Record<string, unknown> {
  if (!('test_commands' in o)) return o
  const { test_commands, ...rest } = o
  const commands = (Array.isArray(test_commands) ? test_commands : []).filter((c): c is string => typeof c === 'string' && c.trim() !== '')
  return commands.length ? { ...rest, test_sets: [{ name: 'always', commands }, ...(Array.isArray(rest.test_sets) ? rest.test_sets : [])] } : rest
}

export function readBoardValue(file: unknown): BoardRead {
  const raw = isObj(file) ? withTestSetsOnly({ ...file, ...(isObj(file.projects) ? { projects: Object.fromEntries(Object.entries(file.projects).map(([k, p]) => [k, isObj(p) ? withTestSetsOnly(p) : p])) } : {}) }) : file
  if (!isObj(raw)) return { board: emptyBoard(), broken: 'it is not a board (the file holds no JSON object)', skipped: 0, fixed: [] }
  if ('tasks' in raw && !Array.isArray(raw.tasks)) return { board: emptyBoard(), broken: '"tasks" is not a list', skipped: 0, fixed: [] }
  const board = emptyBoard()
  // the file's own shape number (an old `version: 1` is shape 1); a file with neither is taken as today's
  if (isNum(raw.data_version) && Number.isInteger(raw.data_version) && raw.data_version >= 1) board.data_version = raw.data_version
  else if (raw.version === 1) board.data_version = 1
  const fixed: string[] = []
  // keys that are no setting any more (e.g. scout_findings, removed in T-1895) are not read, so the next save drops them
  for (const k of Object.keys(SETTING_OK) as (keyof typeof SETTING_OK)[]) {
    if (!(k in raw)) continue // a setting not in the file: the default, nothing to report
    if (SETTING_OK[k](raw[k])) (board as Record<string, unknown>)[k] = raw[k]
    else fixed.push(k)
  }
  const archived = cleanArchived(raw.archived)
  if (archived) board.archived = archived
  else if ('archived' in raw) fixed.push('archived')
  if (Array.isArray(raw.archived_done)) board.archived_done = [...new Set(raw.archived_done.filter((x): x is string => typeof x === 'string').map(normId))]
  else if ('archived_done' in raw) fixed.push('archived_done')
  const questions = cleanQuestions(raw.questions)
  if (questions) board.questions = questions
  else if ('questions' in raw) fixed.push('questions')
  if (questions?.length || 'next_question' in raw) {
    const top = Math.max(0, ...(questions ?? []).map(q => Number(/^Q-(\d+)$/.exec(q.id)?.[1] ?? 0)))
    board.next_question = Math.max(isNum(raw.next_question) && Number.isInteger(raw.next_question) && raw.next_question >= 1 ? raw.next_question : 1, top + 1)
  }
  const requests = cleanDriverRequests(raw.driver_requests)
  if (requests) board.driver_requests = requests
  else if ('driver_requests' in raw) fixed.push('driver_requests')
  const replies = cleanDriverReplies(raw.driver_replies)
  if (replies) board.driver_replies = replies
  else if ('driver_replies' in raw) fixed.push('driver_replies')
  let skipped = 0
  const seen = new Set<string>()
  for (const t of (raw.tasks as unknown[] | undefined) ?? []) {
    const c = cleanTask(t, fixed)
    if (!c || seen.has(c.id)) {
      skipped++
      continue
    }
    seen.add(c.id)
    board.tasks.push(c)
  }
  // next_id never goes back below a task already on the board (a new task must not reuse an id)
  // (nor an archived one: archived done ids count too)
  if ('next_id' in raw && !(isNum(raw.next_id) && Number.isInteger(raw.next_id) && raw.next_id >= 1)) fixed.push('next_id')
  board.next_id = nextIdAbove([...board.tasks.map(t => t.id), ...(board.archived_done ?? [])], isNum(raw.next_id) && Number.isInteger(raw.next_id) && raw.next_id >= 1 ? raw.next_id : 1)
  return { board, skipped, fixed }
}

/** The board in board.json's text (see readBoard); a file that can't be read gives an empty stand-in. */
export function parseBoard(text: string | null): Board {
  return readBoard(text).board
}

/** What the owner and the lead are told about a board.json that can't be read. */
export const brokenBoardText = (file: string, reason: string, copy?: string) =>
  `${file} can't be read: ${reason}. Nothing is saved, started or merged until it is fixed; fix it${copy ? ` or restore the copy ${copy}` : ''}.`
  + (reason === 'the file is empty' ? ' Or run /symcc-init to start a new board after the old tasks.' : '')

/** "t3", "T-003", " 3 " and "003" all become "T-3"; anything else is only trimmed. */
export const normId = (id: string) => {
  const m = /^(?:t-?)?0*(\d+)$/i.exec(String(id ?? '').trim())
  return m ? `T-${m[1]}` : String(id ?? '').trim()
}

/**
 * T-1928: the tasks a chat message is about, for its chips: `ownTask` first (a board news line's own task), then each
 * task id the text names, in order of first mention, each once; a named id only when `known` has it (the board's tasks
 * and the archive's).
 */
export function messageTasks(text: string, ownTask: string | undefined, known: ReadonlySet<string>): string[] {
  const out: string[] = ownTask ? [normId(ownTask)] : []
  for (const m of String(text ?? '').matchAll(/\bT-(\d+)\b/g)) {
    const id = normId(m[0])
    if (known.has(id) && !out.includes(id)) out.push(id)
  }
  return out
}

export const find = (b: Board, id: string) => b.tasks.find(t => t.id === normId(id))

/** Repository-relative paths only (an errand, with `outside`, may also list absolute folders outside the project, T-1129;"." anywhere in the list means the whole project, so the list is empty); never the plugin's data folder `dir` (the board) or Git internals. */
export function cleanFiles(files: unknown, dir: string = DATA_DIR, outside = false): string[] {
  if (!Array.isArray(files)) return []
  const all = files.map(f => String(f).trim().replace(/\\/g, '/'))
  // "." or "./" is the whole project: the same as an empty list (anywhere).
  if (all.some(f => f === '.' || f === './')) return []
  return all
    .map(f => f.replace(/^\.\//, ''))
    .filter(f => f && (outside || !f.startsWith('/')) && !f.split('/').includes('..') && f !== dir && !f.startsWith(`${dir}/`) && !f.startsWith('.git/') && f !== '.git')
  // T-713: no limit on how many files a task lists. A silent cut here made allowFiles say "allowed"
  // for files it dropped, and the worker was refused the same file again, round after round.
}
/**
 * T-1129: the absolute folders an errand's worker may write in. A leading "~/" is the home folder; an
 * absolute path that is the project folder or inside it (its board, `.git`), is "/" or is the home folder
 * itself is dropped. Relative paths are not returned (they never leave the project).
 */
export function errandFolders(files: readonly string[] | undefined, root: string, home: string, projectPaths: readonly string[] = []): string[] {
  // Like path.resolve: collapse repeated slashes, drop "." parts, no trailing slash; null when it has "..".
  const norm = (p: string): string | null => {
    const parts = p.replace(/\\/g, '/').split('/').filter(s => s && s !== '.')
    return parts.includes('..') ? null : `/${parts.join('/')}`
  }
  const r = norm(root)?.toLowerCase() ?? ''
  const h = home ? norm(home)?.toLowerCase() ?? '' : ''
  const inside = projectPaths.map(x => norm(x)?.toLowerCase() ?? '').filter(x => x && x !== '/')
  const out: string[] = []
  for (const f0 of files ?? []) {
    const f = f0.startsWith('~/') && home ? `${home}/${f0.slice(2)}` : f0
    if (!f.startsWith('/')) continue
    const n = norm(f)
    if (n === null || n === '/') continue
    const p = n.toLowerCase()
    if ((h && p === h) || (r && r !== '/' && (p === r || p.startsWith(`${r}/`)))) continue
    if (inside.some(x => p === x || p.startsWith(`${x}/`))) continue
    out.push(f.endsWith('/') ? `${n}/` : n)
  }
  return out
}

/** The three board modes, in the order they are shown. */
export const MODES: SymccMode[] = ['paused', 'review', 'auto']

/** Whether `m` is one of the board modes. */
export const isMode = (m: unknown): m is SymccMode => typeof m === 'string' && (MODES as string[]).includes(m)

/** The board's mode: "paused", "review" or "auto"; a missing or bad value is "auto". */
export const modeOf = (b: { mode?: unknown } | null | undefined): SymccMode => (isMode(b?.mode) ? b!.mode as SymccMode : 'auto')
/** A full git commit id: 40 hex characters (SHA-1) or 64 (SHA-256). */
export const isSha = (x: unknown): x is string => typeof x === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(x)

/** T-1086: whether a done task has something merged to show under Changes: a change task (not an investigation or errand) with its merged commit recorded. */
export const hasMergedChanges = (t: { status?: unknown; kind?: unknown; merged?: unknown }): boolean => t.status === 'done' && workflowOf(t).end === 'merge' && isSha(t.merged)

/**
 * A task from board.json with its commit fields made safe: `runs[].commits` keeps only full
 * commit ids (a broken list is dropped), a run that is not an object is dropped, and a `merged`
 * that is not a full commit id is dropped (only full ids ever reach git).
 */
export function cleanCommitFields<T extends { runs?: unknown; merged?: unknown }>(t: T): T {
  if (!t || typeof t !== 'object') return t
  const out = { ...t } as T & { runs?: unknown; merged?: unknown }
  if ('merged' in out && !isSha(out.merged)) delete out.merged
  if (Array.isArray(out.runs)) {
    // a run that is not an object (hand-edited) is dropped: totals and the task page read every run
    out.runs = out.runs.filter(r => isObj(r)).map(r => {
      if (!('commits' in r)) return r
      const { commits, ...rest } = r as SymccRun
      const ok = Array.isArray(commits) ? commits.filter(isSha) : []
      return ok.length ? { ...rest, commits: ok } : rest
    })
  }
  return out
}

/** The word the owner sees for each status. */
/** T-1641: the word for a task's status; a file request the lead decides (mode auto) waits for the lead, not you. */
export const statusWordOf = (t: { status: SymccStatus; ask?: { for_lead?: boolean } | null }): string => (waitsForLead(t) ? 'waiting for the lead' : STATUS_WORD[t.status])
/** T-1641: a task waiting for the lead's decision (a file request or a checker stop in mode auto), not the owner's. */
export const waitsForLead = (t: { status: SymccStatus; ask?: { for_lead?: boolean } | null }): boolean => t.status === 'waiting' && !!t.ask?.for_lead
/** The board's tasks that wait for the lead's decision. */
export const leadWaits = (b: Board): BoardTask[] => b.tasks.filter(waitsForLead) as BoardTask[]
export const STATUS_WORD: Record<SymccStatus, string> = { backlog: 'backlog', review: 'ready for review', waiting: 'waiting for you', failed: 'failed', doing: 'doing', paused: 'paused', todo: 'to do', done: 'done', dropped: 'dropped' }
