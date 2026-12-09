import { type Board, type BoardRead, parseBoard, readBoard, readBoardValue, brokenBoardText, emptyBoard, lockText, lockHolder, isLockStale, tmpName } from '../board'
import { VIEW_LEFT_OUT, PARTS_DIR, PARTS_KEY, safePartsFile, viewStubFilled, withViewParts, READ_LIMIT_BYTES, SIZE_WARN_BYTES, hasWholeFinished, joinParts, partsFileOf, partsFilesNamed, partsText, readParts, sizeWarnText, splitBoard, tooBigText, utf8Bytes } from '../core/board-parts'
import { containerOf } from '../core/board-file'
import { checkHealth } from './health'
import { publish } from './lead'
import { tellLead } from './tell'
import { migrateIfOld, newerDataText } from './migrate-data'
import { S, onHere, sizeNotes, saveProblem } from './state'
import { timed } from './slow-log'
import { newFriendlyName, useFriendly } from './board-name'
import { boardEvents, withTransitionTimeline } from '../core/events'
import { emitTaskEvents, logTaskEvents, type TaskEvent } from './events'
import type { Host } from '../host'

// ---------------- the board on disk ----------------

export const now = () => new Date().toISOString()
/** What a tool answers while the project folder (S.root) is not known yet, e.g. during a plugin reload. */
export const startingText = () => `${S.N.name} is still starting, try again in a moment`

/**
 * A path inside the project. The hooks that can run before session.start (tool.call, command.run) call findRoot first (T-271).
 * Throws while the project folder is unknown, so nothing is ever read or written from the disk root (T-274).
 */
export const path = (rel: string) => {
  if (!S.root) throw new Error(`the project folder is not known yet, so ${rel} has no place`)
  return `${S.root}/${rel}`
}

/**
 * The main project folder for `dir` when `dir` is one of symcc's own worker folders (T-472), else `dir` itself.
 * git's shared folder (`git rev-parse --git-common-dir`) is the main project's .git, so its parent is the main
 * project; `dir` is in the main project only when its `git rev-parse --show-toplevel` is that project. Else `dir` only counts as a worker's folder when it lies inside <main project>/.<name>/worktrees/ (real paths
 * compared), so an owner's own second checkout (another `git worktree`) keeps its own root. When git can't tell (no
 * git, a bare repo, a host that runs nothing), a path inside .<name>/worktrees/ is cut back to the project above it.
 */
export async function mainRoot(host: Host, dir: string): Promise<string> {
  if (!dir) return ''
  const clean = dir.replace(/\/+$/, '') || '/'
  // T-1133: a folder under <X>/.<name>/worktrees/<id>/ with a board at X is X's worker, whatever git says (a worktree of
  // a repo below a workspace board points git at that repo, which has no board and no worktrees folder of its own)
  const board = await boardAbove(host, clean)
  if (board) return board
  const r = await host.run(['git', 'rev-parse', '--git-common-dir'], { cwd: clean, timeoutMs: 15_000 }).catch(() => null)
  const common = r && r.exitCode === 0 ? r.stdout.trim().replace(/\/+$/, '') : ''
  if (common && /(^|[\\/])\.git$/.test(common)) {
    // git answers ".git" (or a relative path) in the main project, an absolute path (/..., C:/... or \\server\...) from a worktree
    const abs = isAbsolute(common) ? common : `${clean}/${common}`
    const main = normalPath(abs.slice(0, -'.git'.length))
    // git's own answer: the main project (or a folder inside it) has the main project as its toplevel; any other
    // toplevel is a worktree, which is a worker's folder (guard-only) or the owner's own worktree (keeps its own root)
    const t = await host.run(['git', 'rev-parse', '--show-toplevel'], { cwd: clean, timeoutMs: 15_000 }).catch(() => null)
    const top = t && t.exitCode === 0 ? t.stdout.trim() : ''
    const inMain = top && isAbsolute(top) ? within(normalPath(top), main) && within(main, normalPath(top)) : !isAbsolute(common)
    if (inMain) return main
    return (await isWorkerFolder(host, clean, main)) ? main : clean
  }
  const mark = `/${S.N.worktrees}/`
  const at = clean.indexOf(mark)
  return at > 0 ? clean.slice(0, at) : clean
}

/** Where `p` really is (symbolic links followed), with "/" between its parts; `p` as written when the disk can't tell. */
async function realOf(host: Host, p: string): Promise<string> {
  const real = await Promise.resolve()
    .then(() => host.fs.stat(p, { resolve: true }))
    .then(st => st.realPath, () => undefined)
  return normalPath(real || p).replace(/\\/g, '/')
}

/** True when path `p` is folder `dir` or inside it ("\" read as "/"). */
const within = (p: string, dir: string) => {
  const slash = (x: string) => x.replace(/\\/g, '/').replace(/\/+$/, '')
  const a = slash(p)
  const d = slash(dir)
  return a === d || a.startsWith(`${d}/`)
}

/**
 * True when folder `dir` lies inside `main`'s .<name>/worktrees/ folder (real paths compared): one of symcc's worker
 * folders, where a copy of the plugin only guards (see guardStart). Any other folder, an owner's own second checkout too, is not.
 */
export async function isWorkerFolder(host: Host, dir: string, main: string): Promise<boolean> {
  if (!dir || !main) return false
  const [d, w] = await Promise.all([realOf(host, dir), realOf(host, `${main}/${S.N.worktrees}`)])
  return d !== w && within(d, w)
}

/**
 * T-1133: the folder X when `dir` is <X>/.<name>/worktrees/<id> (or a folder inside it) and X has a board
 * (<X>/.<name>/board.json), else ''. The outermost such X wins. Read from the path only, so git's answer can't
 * move it; ".." parts are worked out first, so "<X>/.<name>/worktrees/.." is not a worker's folder.
 */
export async function boardAbove(host: Host, dir: string): Promise<string> {
  if (!dir) return ''
  const clean = normalPath(dir)
  const slashed = clean.replace(/\\/g, '/')
  const mark = `/${S.N.worktrees}/`
  let at = slashed.indexOf(mark)
  while (at > 0) {
    // the worker's own folder name (<id>) must follow the mark
    const id = slashed.slice(at + mark.length).split('/')[0]
    const top = clean.slice(0, at)
    if (id) {
      const sep = clean.includes('\\') && !clean.includes('/') ? '\\' : '/'
      const has = await host.fs.exists(`${top}${sep}${S.N.boardFile.split('/').join(sep)}`).catch(() => false)
      if (has) return top
    }
    at = slashed.indexOf(mark, at + 1)
  }
  return ''
}

/** True for a path from the top of a disk: "/...", a Windows drive ("C:/..." or "C:\...") or a share ("\\server\..."). */
export const isAbsolute = (p: string) => /^([\\/]|[A-Za-z]:[\\/])/.test(p)

/**
 * `p` with its "." and ".." parts worked out (git may answer e.g. "../../.git" from a folder inside the project).
 * Its start is kept as written: "/", a drive "C:/" or a share "\\" (so "C:/proj/x/../" gives "C:/proj").
 */
export function normalPath(p: string): string {
  const start = /^[A-Za-z]:[\\/]/.test(p) ? p.slice(0, 3) : /^[\\/]{2}[^\\/]/.test(p) ? p.slice(0, 2) : p.startsWith('/') ? '/' : ''
  const out: string[] = []
  for (const part of p.slice(start.length).split(/[\\/]/)) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  const sep = start.includes('\\') ? '\\' : '/'
  return `${start}${out.join(sep)}` || '/'
}

/**
 * Sets S.root from the session (its git repo, else its folder) when it is not set yet, as session.start does. It is
 * always the main project, also for a session in a worker's worktree (see mainRoot).
 * A hook that runs before session.start (a plugin reload starts the module over) uses this; true once the root is known.
 */
export async function findRoot(host: Host): Promise<boolean> {
  if (S.root) return true
  const root = await projectRoot(host, await sessionFolder(host)).catch(() => '')
  if (root && !S.root) S.root = root
  return !!S.root
}

/** The folder the session started in (T-844: not its git repo's top); its git repo's top when the host has no folder. */
export async function sessionFolder(host: Host): Promise<string> {
  const own = await host.session.root().catch(() => '')
  if (own && own !== '/') return own
  return (await host.session.repo().catch(() => null))?.root || own || ''
}

/**
 * T-860: the project folder for a session in `dir`: `dir` itself (the folder the session started in); never a folder above
 * it. For a worker's folder (inside the main project's worktrees folder) it is the main project, found from the repo (see mainRoot).
 * Whether a board is there is for the caller to look at: with none, symcc is off (and /<name>-init makes one in `dir`).
 */
export async function projectRoot(host: Host, dir: string): Promise<string> {
  if (!dir) return ''
  const own = dir.replace(/[\\/]+$/, '') || '/'
  // only a path through <name>/worktrees can be a worker's folder (either slash); any other folder is not looked up in the repo
  if (!own.replace(/\\/g, '/').includes(`/${S.N.worktrees}/`)) return own
  const main = await mainRoot(host, own).catch(() => own)
  if (main && main !== own && (await isWorkerFolder(host, own, main).catch(() => false))) return main
  return own
}

/** T-1454: a tool symcc runs to save can't start (the run threw): remember why, and tell the lead once per session. Never throws. */
export function cantRun(host: Host, e: unknown) {
  saveProblem.reason = String((e as Error)?.message ?? e).slice(0, 200)
  if (saveProblem.told || S.guardOnly) return
  saveProblem.told = true
  try {
    tellLead(host, `symcc can't save anything in this project: ${saveProblem.reason}. Tell the owner; nothing new can be saved until it's fixed.`)
  } catch {
    // the view file still says it
  }
}

/** Counts this copy of the plugin's temp files, so each save gets its own (see tmpName). */
let tmpCount = 0

/** A new temp file name for one save of `file` (never the same twice, in this session or another). */
export const tmpFor = (file: string) => tmpName(file, S.me || 'unknown', `${++tmpCount}-${Math.random().toString(36).slice(2, 8)}`)

/**
 * Writes `text` to `file` safely: first to a temp file of its own (tmpFor), then renamed over `file`, so a crash
 * mid-write never leaves half a file and two saves at once never break each other. A failed rename throws
 * "couldn't save <what>: ..."; a failed write throws its own error. Either way the temp file is removed.
 */
export async function safeWrite(host: Host, file: string, text: string, what: string, defer?: Deferred): Promise<void> {
  const tmp = tmpFor(file)
  const bytes = text.length * 3 > SIZE_WARN_BYTES ? utf8Bytes(text) : text.length
  noteSize(host, file, bytes)
  let r: { exitCode: number; stdout: string; stderr: string }
  try {
    await host.fs.write(tmp, text).catch((e: Error) => {
      throw bytes > READ_LIMIT_BYTES ? new Error(`couldn't save ${what}: ${tooBigText(fileName(file), bytes, 'write')}`) : e
    })
    // T-1446: the caller holds the board lock and renames it together with letting the lock go (see `locked`)
    if (defer) {
      defer.final = { tmp, file, what, done: false }
      return
    }
    // host.fs has no rename; mv within one folder is an atomic rename
    r = await host.run(['mv', '-f', tmp, file]).catch(e => {
      cantRun(host, e)
      throw e
    })
  } catch (e) {
    await host.run(['rm', '-f', tmp]).catch(() => undefined)
    throw e
  }
  if (r.exitCode === 0) {
    saveProblem.reason = ''
    return
  }
  await host.run(['rm', '-f', tmp]).catch(() => undefined)
  throw new Error(`couldn't save ${what}: ${(r.stderr || r.stdout).trim().slice(0, 200) || `mv exit ${r.exitCode}`}`)
}

/** T-1446: a saved temp file whose rename over `file` waits for the end of `locked` (one process with the lock release). */
export type Deferred = { final?: { tmp: string; file: string; what: string; done: boolean } }

/** File `file` as the owner knows it: inside the project from its top (".symcc/board.json"), else the full path. */
export const fileName = (file: string) => (S.root && file.startsWith(`${S.root}/`) ? file.slice(S.root.length + 1) : file)

/**
 * Notes how big data file `file` is, as read or written whole (T-675): past SIZE_WARN_BYTES the owner (a toast) and the
 * lead are told once (until it is smaller again) and the board shows the warning (sizeNotes, see publish). Never throws.
 */
export function noteSize(host: Host, file: string, bytes: number, refused?: string) {
  const name = fileName(file)
  if (bytes <= SIZE_WARN_BYTES) {
    sizeNotes.delete(name)
    toldTooBig.delete(name)
    return
  }
  // `refused`: a read refused for size (readWhole), said once more even after the "close to the limit" warning
  const told = sizeNotes.has(name) && (!refused || toldTooBig.has(name))
  const msg = refused ?? sizeWarnText(name, bytes)
  sizeNotes.set(name, msg)
  if (refused) toldTooBig.add(name)
  if (told || S.guardOnly) return
  try {
    host.ui.toast(S.N.toast(msg))
    tellLead(host, `${msg}. Tell the owner.`)
  } catch {
    // a host that can't show it: the board still does
  }
}

/** Files symcc already told the owner and the lead it can't read (once each, until they are small again). */
const toldTooBig = new Set<string>()

/**
 * Reads data file `file` whole, noting its size (noteSize; `quiet`: the caller notes it, see noteRead). A read refused
 * because the file is over the 4 MB limit throws a clear error saying so (the owner and the lead are told once, in one
 * message), never a bare host error.
 */
export async function readWhole(host: Host, file: string, quiet = false): Promise<string> {
  let text: string
  try {
    text = await host.fs.read(file)
  } catch (e) {
    const st = await host.fs.stat(file).catch(() => null)
    if (!st || !(st.size > READ_LIMIT_BYTES)) throw e
    const msg = tooBigText(fileName(file), st.size)
    noteSize(host, file, st.size, msg)
    throw new Error(msg)
  }
  if (!quiet) noteRead(host, file, text)
  return text
}

/** Notes the size of `text`, just read whole from `file` (counted only when it may be near the warning, or was). */
function noteRead(host: Host, file: string, text: string) {
  if (typeof text === 'string' && (text.length * 3 > SIZE_WARN_BYTES || sizeNotes.has(fileName(file)))) noteSize(host, file, utf8Bytes(text))
}

/** The last job queued for each key (see oneAtATime). */
const queues = new Map<string, Promise<unknown>>()

/**
 * Runs `fn` after every job queued before it with the same key has finished (failed or not), so read-change-write
 * jobs on one file in this session never overlap and never lose each other's changes.
 */
export function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => undefined)
  queues.set(key, tail)
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })
  return run
}

/** board.json texts already reported (broken, or with skipped entries or bad settings), and the copy kept of each */
const reported = new Map<string, string>()

/** Forgets the job queues and the board texts already reported (what a reload starts with); for the tests' resetPlugin() only. */
export function resetStore() {
  queues.clear()
  reported.clear()
  partsSeen.clear()
  stubbed = new Set()
  missingParts = new Set()
  toldMissing.clear()
  sizeNotes.clear()
  toldTooBig.clear()
  saveProblem.reason = ''
  saveProblem.told = false
}

/**
 * Keep a copy of board.json's text beside it (board.json.<what>-<time>) and tell the owner
 * (a toast) and the lead, once per distinct text. Returns the copy's name ('' if it couldn't be written).
 */
async function keepCopy(host: Host, text: string, what: string, say: (copy: string) => string): Promise<string> {
  // the same board.json text can come with other news (T-675: its parts files changed), so the news is part of the key
  const key = `${what}\n${say('')}\n${text}`
  const known = reported.get(key)
  if (known !== undefined) return known
  // a guard-only copy (guardStart, in a worker's folder) never writes; the copy that drives the board keeps it
  if (S.guardOnly) return ''
  const copy = `${S.N.boardFile}.${what}-${now().replace(/[:.]/g, '-')}`
  // an empty file is not worth a copy (restoring it would give the same empty file)
  const ok = !text.trim() ? false : await host.fs.write(path(copy), text).then(() => true, () => false)
  const name = ok ? copy : ''
  reported.set(key, name)
  const msg = say(name)
  host.ui.toast(S.N.toast(msg))
  tellLead(host, msg)
  return name
}

/**
 * What readBoard fixed, in words: skipped task entries, settings set to their default (plain names
 * like "mode"), and whole-sentence fixes inside tasks (like "T-1: 2 bad files entries dropped") as they are.
 */
export function fixText(skipped: number, fixed: string[]): string {
  const names = fixed.filter(f => /^\w+$/.test(f))
  const notes = fixed.filter(f => !/^\w+$/.test(f))
  return [
    skipped ? `skipped ${skipped} task entr${skipped > 1 ? 'ies' : 'y'} that ${skipped > 1 ? 'are' : 'is'} not a task` : '',
    names.length ? `bad value${names.length > 1 ? 's' : ''} for ${names.join(', ')} set to the default` : '',
    ...notes,
  ].filter(Boolean).join('; ')
}

/** board.json's mtime (ms) now, or null when it is missing or can't be looked at. Never throws. */
export async function boardMtime(host: Host): Promise<number | null> {
  const st = await host.fs.stat(path(S.N.boardFile)).catch(() => null)
  return st ? st.mtimeMs : null
}

/**
 * Notes board.json's mtime as read by this session (its own load or save). Only publish (which draws that state) counts
 * it as seen, by copying it to S.boardMtime; a save counts at once, as its publish follows (T-429, T-431).
 */
async function noteMtime(host: Host, seen = false) {
  S.readMtime = await boardMtime(host).catch(() => null)
  if (seen) S.boardMtime = S.readMtime
}

export async function load(host: Host): Promise<Board> {
  await noteMtime(host)
  const exists = await host.fs.exists(path(S.N.boardFile))
  if (!exists) {
    // T-1582: a lost board.json next to an archive must not restart the task ids (it would overwrite archived tasks)
    if (await host.fs.exists(path(S.N.archiveFile)).catch(() => false)) {
      throw new Error(`${S.N.boardFile} is missing, but ${S.N.archiveFile} holds this project's older tasks; put ${S.N.boardFile} back, or run /${S.N.name}-init to start a new board after them. Nothing is saved, started or merged until then.`)
    }
    const b = emptyBoard()
    S.enabledNow = onHere(b)
    S.projects = {}
    // T-1218: a new board gets its friendly name now (kept in this window until the first save writes it)
    if (!S.N.friendly) useFriendly(await newFriendlyName(host).catch(() => ''))
    if (S.N.friendly) b.name = S.N.friendly
    return b
  }
  const { text, read: r, missing, missingFiles } = await readJoined(host)
  if (r.broken) {
    // Never go on with a stand-in board: it would be saved over the file and lose every task.
    // Throwing here refuses every change, start and merge until the file is fixed; workers already running are left alone.
    const copy = await keepCopy(host, text, 'broken', c => brokenBoardText(S.N.boardFile, r.broken!, c || undefined))
    throw new Error(brokenBoardText(S.N.boardFile, r.broken, copy || undefined))
  }
  // T-681: a missing parts file is warned about (and a copy kept) once per session, not on every load and save
  for (const f of toldMissing) if (!missingFiles.has(f)) toldMissing.delete(f)
  const fixed = [...r.fixed, ...missing.filter(m => !toldMissing.has(m.file)).map(m => m.text)]
  for (const f of missingFiles) toldMissing.add(f)
  if (r.skipped || fixed.length)
    await keepCopy(host, text, 'before-fix', c => `${S.N.boardFile}: ${fixText(r.skipped, fixed)}${c ? `. The file as it was is kept in ${c}` : ''}.`)
  S.enabledNow = onHere(r.board)
  S.projects = projectPaths(r.board)
  S.container = containerOf(r.board)
  useFriendly(r.board.name ?? '')
  return r.board
}

/** T-1196: the project table of `b` as name -> path (entries with no path are not projects yet). */
const projectPaths = (b: { projects?: Record<string, { path?: string }> }): Record<string, string> =>
  Object.fromEntries(Object.entries(b.projects ?? {}).flatMap(([n, p]) => (p?.path ? [[n, p.path] as const] : [])))

/**
 * Moves done and dropped tasks kept whole in board.json to their parts files once (T-675), keeping a copy of the file
 * as it was. Nothing happens for a board already current. (Old data shapes are not changed here: /<name>-doctor fix migrate-data does that.)
 */
export async function saveMigrated(host: Host): Promise<void> {
  if (!(await host.fs.exists(path(S.N.boardFile)).catch(() => false))) return
  const got = await readJoined(host).catch(() => null)
  if (!got) return
  const { text, read: r, whole } = got
  if (r.broken || !whole) return
  const what = `the done and dropped tasks' timeline, tries and details were moved to ${S.N.dir}/${PARTS_DIR}/, so the board file stays small`
  await keepCopy(host, text, 'before-migrate', c => `${S.N.boardFile}: ${what}${c ? `. The file as it was is kept in ${c}` : ''}.`)
  await change(host, b => b)
}

/** The parts files last read or written (path → their text and tasks), so a save writes only the ones that changed. */
const partsSeen = new Map<string, { text: string; tasks: Record<string, Record<string, unknown>>; stamp?: string }>()

/** A file's mtime and size as one text (T-1029): a parts file with the same stamp as when last read or written is not read again. */
async function stampOf(host: Host, file: string): Promise<string | undefined> {
  const st = await host.fs.stat(file).catch(() => null)
  return st ? `${st.mtimeMs}|${st.size}` : undefined
}

/**
 * The finished tasks the last read loaded as stubs, their parts missing (T-681): a save leaves them out of their parts
 * files, so it never writes their empty parts over the real ones (a file deleted by hand and put back later, or one
 * still being written). A parts file that would hold only such tasks is not written at all.
 */
let stubbed = new Set<string>()

/** Whether task `id` loaded as a stub in the last read, its parts file missing (T-681: archiveOld leaves it on the board). */
export const isStubbed = (id: string) => stubbed.has(id)

/**
 * The parts files (relative, "tasks/T-600.json") that board.json named but the last read did not find (T-681). Until
 * one is back, a save never writes it: a task newly finished in its range stays whole in board.json instead, so
 * putting the good file back restores every task (the next save then moves that task's parts into it).
 */
let missingParts = new Set<string>()

/** A parts file's path, from its name in board.json ("tasks/T-600.json"). */
const partsPath = (rel: string) => path(`${S.N.dir}/${rel}`)

/**
 * View task `t` for a task page (T-829): a task the view slimmed (it has `parts`) comes back with its details, timeline
 * and the other left-out parts read from its parts file; the stored view is not touched. When the file can't be read,
 * `t` comes back with empty details and timeline (so the page can still draw). Any other task comes back as it is.
 */
export async function taskWithParts<T extends object>(host: Host, t: T): Promise<T> {
  const rel = (t as Record<string, unknown>)[PARTS_KEY]
  if (!safePartsFile(rel)) return viewStubFilled(t)
  const text = await host.fs.read(partsPath(rel)).catch(() => null)
  // the stored view carries empty stand-ins (viewStubFilled) for details and timeline; they must not win over the real ones
  const bare = { ...(t as Record<string, unknown>) }
  for (const k of VIEW_LEFT_OUT) delete bare[k]
  return viewStubFilled(withViewParts(bare as T, text))
}

/**
 * Reads board.json and joins each done or dropped task's stub with its parts from .<name>/tasks/ (T-675, see
 * core/board-parts.ts), then reads it as a board (readBoardValue). A parts file that is there but is not one makes the
 * board broken (never saved over), and so does one whose exists check fails (T-681: it may well be there); a task
 * whose parts are missing loads as its stub, and that is said in `fixed` (and kept in `stubbed`).
 * `whole`: board.json still keeps a finished task whole (saveMigrated moves its parts out once); then its size is not
 * warned about, as the migration's save makes it small (and notes its new size).
 * A read without the board lock can see another session's save half done (its new board.json, or the old one with
 * the parts files already trimmed for the new one), so parts found missing are read once more (board.json and all)
 * before they count as missing.
 */
async function readJoined(host: Host, again = true): Promise<{ text: string; raw?: unknown; read: BoardRead; whole: boolean; missing: { text: string; file: string }[]; missingFiles: Set<string> }> {
  const file = path(S.N.boardFile)
  const text = await readWhole(host, file, true)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    noteRead(host, file, text)
    return { text, read: readBoard(text), whole: false, missing: [], missingFiles: new Set<string>() }
  }
  const files = new Map<string, Record<string, Record<string, unknown>>>()
  const missingNow = new Set<string>()
  for (const rel of partsFilesNamed(raw)) {
    const file = partsPath(rel)
    const there = await host.fs.exists(file).then(
      x => x,
      (e: unknown) => ({ failed: String((e as Error)?.message ?? e).slice(0, 120) }),
    )
    if (typeof there === 'object') return { text, read: { ...readBoard(null), broken: `its parts file ${S.N.dir}/${rel} can't be checked (${there.failed})` }, whole: false, missing: [], missingFiles: new Set<string>() }
    if (!there) {
      partsSeen.delete(file)
      missingNow.add(rel)
      continue
    }
    const stamp = await stampOf(host, file)
    const had = partsSeen.get(file)
    if (had && stamp !== undefined && had.stamp === stamp) {
      noteRead(host, file, had.text)
      files.set(rel, had.tasks)
      continue
    }
    const t = await readWhole(host, file)
    const p = readParts(t)
    if (p.broken) return { text, read: { ...readBoard(null), broken: `its parts file ${S.N.dir}/${rel} can't be read (${p.broken})` }, whole: false, missing: [], missingFiles: new Set<string>() }
    files.set(rel, p.tasks)
    partsSeen.set(file, { text: t, tasks: p.tasks, stamp })
  }
  const j = joinParts(raw, files)
  if (j.missing.length && again) return readJoined(host, false)
  stubbed = new Set(j.stubbed.map(s => s.id))
  missingParts = missingNow
  // a finished task kept whole only because its parts file is missing is not one to migrate (see missingParts)
  const whole = hasWholeFinished(raw, missingNow)
  if (!whole) noteRead(host, file, text)
  const read = readBoardValue(j.raw)
  return { text, raw: j.raw, read, whole, missing: j.missing.map((text, i) => ({ text, file: j.stubbed[i]!.file })), missingFiles: missingNow }
}

/** board.json joined with its parts files, as parsed JSON and in whatever shape the files have (for /<name>-doctor's migrate-data); null when it can't be read. */
export async function readBoardRaw(host: Host): Promise<unknown | null> {
  const got = await readJoined(host).catch(() => null)
  return got && !got.read.broken && got.raw !== undefined ? got.raw : null
}

/**
 * The missing parts files (relative) this session already warned about (T-681): while one stays missing, every load
 * and save would warn and keep a board.json copy again (board.json's text changes with each save), so it is said once.
 * A file that comes back is taken out, so losing it again is warned about again.
 */
const toldMissing = new Set<string>()

/** Is the plugin on for this project? Read from the board file each time (a missing or broken board: on). Never throws. */
export async function isOn(host: Host): Promise<boolean> {
  const text = await readWhole(host, path(S.N.boardFile)).catch(() => null)
  return (S.enabledNow = onHere(parseBoard(typeof text === 'string' ? text : null)))
}

/**
 * session.start sets `mark` while it runs claimLead: a clock wait in claimLead's path (the board
 * lock, old workers ending, the reload settle) calls it first, so session.start can go on
 * without waiting (see sessionStart in app/symcc.ts). Called from other hooks meanwhile it does no harm.
 */
export const startWait: { mark: (() => void) | null } = { mark: null }
export const aboutToWait = () => startWait.mark?.()

/**
 * Take .<name>/board.lock so no other session reads or writes the board meanwhile.
 * The lock is written to its own temp file first and then hard-linked into place:
 * `ln` fails if the lock exists, so only one session can win, and nobody ever sees
 * a half-written lock. A stale lock (its session died) is removed and taken over.
 */
export async function takeLock(host: Host): Promise<string> {
  const lock = path(S.N.lockFile)
  const me = `${await host.session.id().catch(() => 'unknown')}:${Math.random().toString(36).slice(2, 10)}`
  const mine = lockText(me, Date.now(), selfProcess(host))
  const tmp = tmpFor(lock)
  await host.fs.write(tmp, mine)
  let linked = false
  try {
    const until = Date.now() + 5_000
    let noLock = 0
    for (;;) {
      // T-1463: plain ln, then rm of the temp file (no `sh -c`: it is slower than two plain processes)
      const ln = await host.run(['ln', tmp, lock]).catch(e => {
        cantRun(host, e)
        throw e
      })
      if (ln.exitCode === 0) {
        saveProblem.reason = ''
        linked = true
        await host.run(['rm', '-f', tmp]).catch(() => undefined)
        return mine
      }
      const held = await host.fs.read(lock).catch(() => null)
      if (held === null) {
        // nothing holds the lock, so the link itself failed: one quick retry, then say why
        if (noLock++ >= 1) {
          const why = (ln.stderr || ln.stdout).trim().slice(0, 300)
          throw new Error(`symcc couldn't create ${S.N.lockFile}: exit ${ln.exitCode}${why ? ` ${why}` : ''}`)
        }
        await host.clock.sleep(50)
        continue
      }
      const st = await host.fs.stat(lock).catch(() => null)
      if (held !== null && isLockStale(held, Date.now(), st?.mtimeMs, undefined, await holderAlive(host, held))) {
        // remove it only if it is still the same stale lock we just read
        await dropIfSame(host, lock, held)
        continue
      }
      if (Date.now() > until) throw new Error(`the board is busy (another session holds ${S.N.lockFile}); try again`)
      aboutToWait()
      await host.clock.sleep(100)
    }
  } finally {
    if (!linked) await host.run(['rm', '-f', tmp]).catch(() => undefined)
  }
}

/** This program's process for a lock it writes (host.processes.self), or undefined when the host can't tell. Never throws. */
function selfProcess(host: Host): { pid: number; started: number } | undefined {
  try {
    return host.processes?.self()
  } catch {
    return undefined
  }
}

/**
 * Whether the process lock text `held` names still runs (T-659): undefined when the lock names none, or the host
 * can't tell (then the lock's age decides). Never throws.
 */
export async function holderAlive(host: Host, held: string): Promise<boolean | undefined> {
  const p = lockHolder(held)
  if (!p || !host.processes) return undefined
  return host.processes.alive(p).catch(() => undefined)
}

export async function dropLock(host: Host, mine: string) {
  await dropIfSame(host, path(S.N.lockFile), mine)
}

/** Removes lock file `file` only while it still holds `text` (ours, or the stale one just read). Never throws. */
export async function dropIfSame(host: Host, file: string, text: string) {
  if ((await host.fs.read(file).catch(() => null)) === text) await host.run(['rm', '-f', file]).catch(() => undefined)
}

/** The parts folders known to exist this session (a failed write forgets it, see safeWriteIn). */
const partsDirsMade = new WeakMap<Host, Set<string>>()

/** Makes the parts folder when it is missing; asks the disk only once per session. */
async function ensurePartsDir(host: Host) {
  const dir = path(`${S.N.dir}/${PARTS_DIR}`)
  const made = partsDirsMade.get(host) ?? new Set<string>()
  partsDirsMade.set(host, made)
  if (made.has(dir)) return
  if (!(await host.fs.exists(dir).catch(() => false))) await host.run(['mkdir', '-p', dir]).catch(() => undefined)
  made.add(dir)
}

/** safeWrite into the parts folder; when it fails the folder may have been deleted, so make it again and try once more. */
async function safeWriteIn(host: Host, file: string, text: string, what: string) {
  try {
    await safeWrite(host, file, text, what)
  } catch (e) {
    partsDirsMade.delete(host)
    await ensurePartsDir(host)
    await safeWrite(host, file, text, what).catch(() => { throw e })
  }
}

/**
 * Write to a temp file, then rename it over board.json, so a crash mid-write never leaves a broken board. Done and
 * dropped tasks keep only a stub in board.json; the rest goes to their parts files (T-675, see core/board-parts.ts),
 * and only the parts files that changed are written. The parts files are written first and still keep what the board
 * file on disk needs, so a crash between the writes never loses a task's parts; once board.json is saved, the
 * entries no task needs any more are taken out (a file left with none is removed).
 */
function slimOf(b: Board) {
  // a finished task whose parts file is missing stays whole, unless it loaded as a stub (it keeps pointing there)
  const hold = new Set(b.tasks.filter(t => !stubbed.has(t.id) && missingParts.has(partsFileOf(t.id))).map(t => t.id))
  const { board: slim, parts } = splitBoard(b, hold)
  return { slim, parts, text: JSON.stringify(slim, null, 2) + '\n' }
}

export async function saveBoard(host: Host, b: Board, defer?: Deferred) {
  // T-1202: data in a newer shape than this symcc knows is never written over
  const newer = await newerDataText(host)
  if (newer) throw new Error(newer)
  const { slim, parts, text: boardText } = slimOf(b)
  const want = new Map<string, Record<string, Record<string, unknown>>>()
  for (const [rel, all] of parts) {
    const file = partsPath(rel)
    const seen = partsSeen.get(file)?.tasks ?? {}
    // a task loaded as a stub whose parts file is wholly missing keeps no parts here: the real file may come back
    // (T-681). Accepted losses while its file is missing: timeline added to it meanwhile is not kept, and a stubbed
    // task reopened meanwhile is saved whole with an empty timeline and details (it then no longer points to the parts
    // file put back later). A parts file that is there but lacks the task's entry gets its stub entry written, as before.
    const gone = missingParts.has(rel)
    const tasks = Object.fromEntries(Object.entries(all).filter(([id]) => !gone || !stubbed.has(id) || id in seen))
    if (Object.keys(tasks).length) want.set(file, tasks)
  }
  if (want.size) await ensurePartsDir(host)
  const first = new Map<string, string>()
  for (const [file, tasks] of want) {
    const seen = partsSeen.get(file)
    const text = partsText({ ...(seen?.tasks ?? {}), ...tasks })
    if (text !== seen?.text) await safeWriteIn(host, file, text, `the board's ${fileName(file)}`)
    first.set(file, text)
  }
  const partsDir = path(`${S.N.dir}/${PARTS_DIR}/`)
  // the rename waits for the lock release only when nothing has to be written or removed after board.json
  const lastOne = !!defer && [...want].every(([file, tasks]) => partsText(tasks) === first.get(file))
    && ![...partsSeen.keys()].some(file => !want.has(file) && file.startsWith(partsDir))
  await safeWrite(host, path(S.N.boardFile), boardText, 'the board', lastOne ? defer : undefined)
  S.projects = projectPaths(b)
  S.container = containerOf(b)
  for (const [file, tasks] of want) {
    const text = partsText(tasks)
    if (text !== first.get(file)) await safeWriteIn(host, file, text, `the board's ${fileName(file)}`)
    partsSeen.set(file, { text, tasks, stamp: await stampOf(host, file) })
  }
  for (const file of [...partsSeen.keys()]) {
    if (want.has(file) || !file.startsWith(partsDir)) continue
    partsSeen.delete(file)
    await host.run(['rm', '-f', file]).catch(() => undefined)
  }
  // a deferred rename notes the board's mtime and stamp once it is done (commitFinal)
  if (defer?.final) return
  await noteMtime(host, true)
  currentStamp = await boardStamp(host)
}

/**
 * Saves board `after` over `before` (read under the board lock, which the caller holds): the task events of the write
 * (boardEvents) put one line for each change in the tasks' timeline (withTransitionTimeline), the board is saved and the events are
 * added to the activity log (logTaskEvents, never throws). Answers the board as saved and the events; the caller hands
 * the events to the listeners (emitTaskEvents) only after it lets go of the lock, so a listener may write the board.
 * Every board write goes through here (change, the archive).
 */
export async function writeBoard(host: Host, before: Board, after: Board, defer?: Deferred): Promise<{ board: Board; events: TaskEvent[] }> {
  const nowMs = Date.now()
  const events = boardEvents(before, after, nowMs)
  const saved = withTransitionTimeline(before, after, events, nowMs)
  await saveBoard(host, saved, defer)
  await logTaskEvents(host, events)
  return { board: saved, events }
}

/** board.json's mtime when it was last seen in today's shape (our own save, or a check that found nothing to migrate). */
let currentStamp: string | null = null

/** board.json's identity for that check: project, mtime and size. */
const boardStamp = async (host: Host) => {
  const st = await host.fs.stat(path(S.N.boardFile)).catch(() => null)
  return st ? `${S.root}|${st.mtimeMs}|${st.size}` : null
}

/**
 * T-804: a board still in an old shape is migrated (backup first) before a change saves it; reading never changes the
 * file, so without this a save would write bad-value fallbacks (mode 'off' as 'auto', target_branch dropped, ...).
 * Checked again only when board.json changed since the last check or save.
 */
async function migratedBoard(host: Host) {
  const m = await boardStamp(host)
  if (m !== null && m === currentStamp) return
  const failed = await migrateIfOld(host, false)
  if (failed) throw new Error(failed)
  currentStamp = await boardStamp(host)
}

/**
 * Every change goes through here, one at a time, so two workers finishing together
 * never lose an update; the lock file does the same between sessions.
 */
export function change<T>(host: Host, fn: (b: Board) => [Board, T] | Board, always = false): Promise<T> {
  return timed(host, 'change', () => changeBoard(host, fn, always))
}

/** `always`: the caller counts on the save (a failed save must fail it), so a change that changes nothing is written too. */
async function changeBoard<T>(host: Host, fn: (b: Board) => [Board, T] | Board, always: boolean): Promise<T> {
  await migratedBoard(host)
  const defer: Deferred = {}
  return locked(host, async () => {
    const before = await load(host)
    // T-1563: the text before the change runs (a change may edit the board in place)
    const textBefore = JSON.stringify(before)
    const out = fn(before)
    const [next, value] = Array.isArray(out) ? out : [out, undefined as T]
    // nothing changed and board.json already holds exactly this text: no write, no events, no publish
    if (!always && JSON.stringify(next) === textBefore && (await host.fs.read(path(S.N.boardFile)).catch(() => null)) === slimOf(next).text)
      return [null, value, []] as const
    const { board: after, events } = await writeBoard(host, before, next, defer)
    return [after, value, events] as const
  }, defer).then(async ([after, value, events]) => {
    if (!after) return value
    // after the lock is let go (S.writing no longer waits on this write), so a listener may change the board itself
    await emitTaskEvents(host, events)
    // a guard-only copy (guardStart, in a worker's folder) saves the board but never shows it: no panel, no status line
    if (S.guardOnly) return value
    // T-1029: held (see holdPublish): the view is drawn once, at the end
    if (heldViews > 0) {
      heldBoard = after
      return value
    }
    await publish(host, after)
    checkHealth(host, after)
    return value
  })
}

let heldViews = 0
let heldBoard: Board | null = null

/**
 * T-1029: from now on, board changes do not draw the view; the last one is drawn once when the answered function is
 * called (a hand-back makes several changes back to back; drawing after each one kept the hooks worker busy).
 * Calling it again does nothing.
 */
export function holdPublish(host: Host): () => Promise<void> {
  heldViews++
  let done = false
  return async () => {
    if (done) return
    done = true
    heldViews--
    if (heldViews > 0 || !heldBoard) return
    const b = heldBoard
    heldBoard = null
    await publish(host, b)
    checkHealth(host, b)
  }
}

/**
 * T-1446: renames the saved board over board.json and lets the lock go in one process (`mv && rm`), when the lock is
 * still ours; the rename comes first, and when it fails the lock stays for the normal release. A lock that is no longer
 * ours is left alone (only the rename runs).
 */
async function commitFinal(host: Host, mine: string, fin: NonNullable<Deferred['final']>) {
  fin.done = true
  const lock = path(S.N.lockFile)
  const ours = (await host.fs.read(lock).catch(() => null)) === mine
  const cmd = ['mv', '-f', fin.tmp, fin.file]
  let r: { exitCode: number; stdout: string; stderr: string }
  try {
    r = await host.run(cmd)
  } catch (e) {
    await host.run(['rm', '-f', fin.tmp]).catch(() => undefined)
    throw e
  }
  if (r.exitCode !== 0) {
    await host.run(['rm', '-f', fin.tmp]).catch(() => undefined)
    throw new Error(`couldn't save ${fin.what}: ${(r.stderr || r.stdout).trim().slice(0, 200) || `mv exit ${r.exitCode}`}`)
  }
  // T-1463: the rename is done; now let the lock go (only when it is still ours)
  if (ours && (await host.fs.read(lock).catch(() => null)) === mine) await host.run(['rm', '-f', lock]).catch(() => undefined)
  await noteMtime(host, true)
  currentStamp = await boardStamp(host)
}

/** Runs fn while holding the board lock, one at a time within this session too. `defer`: see Deferred, T-1446. */
export function locked<T>(host: Host, fn: () => Promise<T>, defer?: Deferred): Promise<T> {
  const run = S.writing.then(async () => {
    const mine = await takeLock(host)
    try {
      const v = await fn()
      if (defer?.final) await commitFinal(host, mine, defer.final)
      return v
    } catch (e) {
      if (defer?.final && !defer.final.done) await host.run(['rm', '-f', defer.final.tmp]).catch(() => undefined)
      throw e
    } finally {
      await dropLock(host, mine)
    }
  })
  S.writing = run.catch(() => undefined)
  return run
}
