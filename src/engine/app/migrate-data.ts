// T-804: /<name>-doctor's `migrate-data` item. symcc no longer brings old data shapes up to date when it reads a file;
// this counts what is still in an old shape (read-only, core/old-data.ts has the rules) and, on `fix`, keeps a dated
// backup of the data files and saves every file once in today's shape. migrateIfOld does the same on its own (at session
// start, before every board save and in the hourly archive step) when it finds old data, with at most one backup an hour;
// old data that comes back soon after a migration means an older symcc copy writes to the board, and the owner is told (T-886).
import { DATA_VERSION, readBoardValue } from '../core/board-file'
import { isProjectName } from '../core/test-sets'
import { PARTS_DIR } from '../core/board-parts'
import { orgMemFile } from '../core/org-mem'
import { readArchive, archiveText } from '../core/archive'
import { safeScoutFile, scoutRunReportFile, scoutRunsText } from '../core/scouts'
import { type OldInput, migratedScoutRun, oldDataRows, upgradeArchiveTask, upgradeBoard, upgradeScoutFile, upgradeScoutUsage } from '../core/old-data'
import { BACKUP_MARK } from '../core/doctor'
import { isObj } from '../core/text'
import { isBoardName } from '../core/board-name'
import { newFriendlyName, renameOldBranches, useFriendly } from './board-name'
import type { Host } from '../host'
import { S, loadVersion } from './state'
import { fileName, isStubbed, locked, now, path, readBoardRaw, readWhole, safeWrite, saveBoard } from './store'
import { archiveFiles, saveArchive } from './archive'
import { changeScoutMemory, runsPath, scoutMemoryFile, writeRunReport } from './scouts'
import { tellLead } from './tell'

const jsonOf = (text: string | null): unknown => {
  try { return JSON.parse(text ?? '') } catch { return null }
}

/** The tasks of every archive file, as parsed JSON (the files' own shape), with each file's name and text. */
async function archiveRaw(host: Host): Promise<{ file: string; text: string; tasks: unknown[] }[]> {
  const out: { file: string; text: string; tasks: unknown[] }[] = []
  for (const file of await archiveFiles(host)) {
    const text = await readWhole(host, file).catch(() => '')
    const raw = jsonOf(text) as { tasks?: unknown } | null
    out.push({ file, text, tasks: Array.isArray(raw?.tasks) ? raw!.tasks : [] })
  }
  return out
}

/** board.json joined with its parts, without the tasks that loaded as bare stubs (their parts file is missing: nothing of them to count). */
async function boardForCount(host: Host): Promise<unknown | null> {
  const raw = await readBoardRaw(host)
  const b = raw as { tasks?: unknown } | null
  if (!b || !Array.isArray(b.tasks)) return raw
  return { ...b, tasks: b.tasks.filter(t => !(t && typeof t === 'object' && isStubbed(String((t as { id?: unknown }).id)))) }
}

/**
 * T-1196: the folders directly below the board that hold their own .git (names that can be a project name), sorted;
 * none when the board folder is itself a repo (a board in one repo needs no project table).
 */
async function repoFolders(host: Host): Promise<string[]> {
  if (await host.fs.exists(`${S.root}/.git`).catch(() => false)) return []
  const dirs = (await host.fs.list(S.root).catch(() => [])).filter(e => e.kind === 'dir' && !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== S.N.dir).map(e => e.name)
  const found: string[] = []
  for (const d of dirs) if (isProjectName(d) && (await host.fs.exists(`${S.root}/${d}/.git`).catch(() => false))) found.push(d)
  return found.sort()
}

/** T-1202: the data shape number in board.json (the old `version: 1` counts as 1); null when the file is missing, unreadable or has none. Never throws. */
export async function boardDataVersion(host: Host): Promise<number | null> {
  const raw = jsonOf(await host.fs.read(path(S.N.boardFile)).catch(() => null))
  if (!isObj(raw)) return null
  if (typeof raw.data_version === 'number') return raw.data_version
  return raw.version === 1 ? 1 : null
}

let toldNewer = 0

/**
 * T-1202: when board.json's data shape is newer than this symcc knows, the board is read-only here: sets S.newerData, tells
 * the owner and the lead once, and answers the message (the caller must not write); '' when the data is not newer.
 */
export async function newerDataText(host: Host): Promise<string> {
  const v = await boardDataVersion(host)
  if (v === null || v <= DATA_VERSION) return (S.newerData = 0), ''
  S.newerData = v
  const msg = `This board's data is newer than this symcc (shape ${v}, this window knows ${DATA_VERSION}). Update symcc (claude plugin update symcc@symcc) and reload.`
  if (toldNewer !== v) {
    toldNewer = v
    host.ui.toast(S.N.toast(msg))
    tellLead(host, msg)
  }
  return msg
}

/** Everything the count reads (read-only). */
async function oldInput(host: Host, all = true, archive = true): Promise<OldInput> {
  if (!all) return { board: await boardForCount(host), archive: [], scouts: null, withRuns: new Set<string>(), fieldGuide: false, orgMem: false, repoFolders: await repoFolders(host), root: S.root }
  const scoutsText = await host.fs.read(scoutMemoryFile()).catch(() => null)
  const scouts = jsonOf(scoutsText)
  const names = Object.keys((scouts as { scouts?: Record<string, unknown> } | null)?.scouts ?? {})
  const withRuns = new Set<string>()
  const unsafeScouts = names.filter(n => safeScoutFile(n, S.N.name) === null)
  for (const n of names) if (safeScoutFile(n, S.N.name) !== null && (await host.fs.exists(runsPath(n)).catch(() => false))) withRuns.add(n)
  return {
    board: await boardForCount(host),
    archive: archive ? (await archiveRaw(host)).flatMap(a => a.tasks) : [],
    scouts,
    withRuns,
    unsafeScouts,
    fieldGuide: await host.fs.exists(path(`${S.N.dir}/field-guide.md`)).catch(() => false),
    orgMem: await host.fs.exists(path(orgMemFile(S.N.dir))).catch(() => false),
    repoFolders: await repoFolders(host),
    root: S.root,
  }
}

/** What is still in an old shape: the lines (see oldDataRows), and whether the fix would change any of them. */
export async function oldDataFound(host: Host): Promise<{ rows: ReturnType<typeof oldDataRows>; fixable: boolean }> {
  const rows = oldDataRows(await oldInput(host))
  return { rows, fixable: rows.some(r => r.fix) }
}

/** The count as one sentence part: "3 tries with tokens saved as one number, 2 tasks with an old role". */
export const oldRowsText = (rows: ReturnType<typeof oldDataRows>): string => rows.map(r => `${r.n} ${r.text}`).join('; ')

/**
 * Brings old data shapes up to date before anything saves over them (T-804): when the board (and with `all`, the archive,
 * scouts.json and the old files too) is still in an old shape, it runs the migration (backup first) and tells the owner
 * and the lead once what it did. With `archive` false the archive files are left out of the check (session start: both
 * archive writers call this with the default, so they check right before they write; T-1564). Nothing happens for data
 * already current. Never throws; answers '' when all is well, or
 * the text of why the data could not be moved (then the caller must not save anything).
 */
export async function migrateIfOld(host: Host, all = true, archive = true): Promise<string> {
  let why = ''
  backupOfThisTry = undefined
  try {
    if (S.guardOnly || !S.root) return ''
    const newer = await newerDataText(host)
    if (newer) return newer
    const input = await oldInput(host, all, archive)
    if (!oldDataRows(input).some(r => r.fix)) return ''
    // A migration that failed once is not tried again until the data files change (or the owner runs the doctor's fix).
    if (lastFailure && lastFailure.sig === (await filesSignature(host))) return lastFailure.msg
    // after a failure the last backup is kept and reused (the data it holds is the old shape anyway)
    // (only when the folder is still there: the doctor or the owner may have deleted it)
    let reuse = failedBackup?.backup
    if (reuse && (await host.fs.list(path(reuse)).catch(() => [])).length === 0) {
      failedBackup = null
      reuse = undefined
    }
    // T-886: at most one automatic backup an hour (an older symcc copy writing old data would make one on every run)
    const newest = await newestBackup(host)
    const nowMs = Date.parse(now())
    if (!reuse && newest && nowMs - newest.ms < BACKUP_EVERY_MS) reuse = newest.backup
    // old data again soon after a successful migration by this same symcc version: an older symcc copy is writing to
    // this board. Only backups marked by a success count (a failed try's or an older migration's backup is no sign of
    // that), and a mark left by another version means an update brought a new old-shape rule.
    await loadVersion(host)
    const lastMs = Math.max(migratedAt, await lastMigratedMs(host, nowMs))
    const cameBack = lastMs > 0 && nowMs - lastMs < CAME_BACK_MS
    const r = await migrateData(host, reuse)
    if (r.failed) why = r.failed
    else {
      failedBackup = null
      migratedAt = nowMs
      if (cameBack) {
        if (!toldOlderCopy) {
          toldOlderCopy = true
          const msg = `an older symcc copy is writing to this board (old-shaped data came back after it was moved to the current shape; close windows still on an older symcc and restart any long-running server that loads symcc); a backup is in ${r.backup}/`
          host.ui.toast(S.N.toast(msg))
          tellLead(host, msg)
        }
        return ''
      }
      const msg = `symcc moved your old data to the current shape; a backup is in ${r.backup}/`
      host.ui.toast(S.N.toast(msg))
      tellLead(host, msg)
      return ''
    }
  } catch (e) {
    why = String((e as Error)?.message ?? e).slice(0, 150)
  }
  const failBackup = backupOfThisTry
  const msg = `symcc couldn't move your old data to the current shape (${why}); nothing was saved. Run /${S.N.name}-doctor.`
  lastFailure = { sig: await filesSignature(host), msg }
  // told once: the same reason, whatever the time or backup folder in it
  const plain = msg
    .replace(/\S*data\.before-migrate-\S*?\//g, '<backup>')
    .replace(/[^\s/'"()]*\.\d+-[a-z0-9]+\.tmp/g, '<tmp>')
    .replace(/(^|[\s'"(])\/[^\s'"()]*/g, '$1<path>')
  // a changed reason gets a fresh backup next time
  failedBackup = failBackup && (!failedBackup || failedBackup.plain === plain) ? { plain, backup: failBackup } : null
  if (plain !== toldFailure) {
    toldFailure = plain
    host.ui.toast(S.N.toast(msg))
    tellLead(host, msg)
  }
  return msg
}

/** The last failure text told to the owner (without the backup folder), so a repeated failure is told once. */
let toldFailure = ''

/** The backup folder the current migration try uses (set by migrateData, also when it throws later). */
let backupOfThisTry: string | undefined

/** The backup folder of the last failed migration and its cleaned reason: reused while the same failure repeats. */
let failedBackup: { plain: string; backup: string } | null = null

/** Forgets what the last failed migration left (tests start each world clean). */
export function forgetMigrationFailure(): void {
  failedBackup = null
  lastFailure = null
  toldFailure = ''
  migratedAt = 0
  toldOlderCopy = false
  toldNewer = 0
  S.newerData = 0
}

/** An automatic migration reuses a backup folder younger than this (T-886). */
const BACKUP_EVERY_MS = 60 * 60_000
/** Old data found again within this time of a migration (or its backup) means an older symcc copy writes to the board. */
const CAME_BACK_MS = 24 * 60 * 60_000
/** When this copy last migrated old data successfully (ms), 0 for never. */
let migratedAt = 0
/** Whether the owner was told an older symcc copy writes to the board (told once). */
let toldOlderCopy = false

/** The time in a backup folder's name (data.before-migrate-2026-11-01T08-00-00-000Z), as ms; NaN when it has none. */
export const backupTimeMs = (name: string): number => {
  const m = /(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/.exec(name)
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : NaN
}

/** The file backUp writes last into a backup folder: the folder holds every data file. */
const COMPLETE_FILE = 'backup-complete.json'

/** The newest whole backup folder (one backUp finished, or a migration succeeded with), with its time (from its name). */
async function newestBackup(host: Host): Promise<{ backup: string; ms: number } | null> {
  const dir = path(S.N.dir)
  let best: { name: string; ms: number } | null = null
  for (const f of await host.fs.list(dir).catch(() => [])) {
    if (f.kind !== 'dir' || !f.name.startsWith(`data${BACKUP_MARK}`)) continue
    const ms = backupTimeMs(f.name)
    if (!Number.isFinite(ms) || (best && ms <= best.ms)) continue
    const names = new Set((await host.fs.list(`${dir}/${f.name}`).catch(() => [])).map(e => e.name))
    if (names.has(COMPLETE_FILE) || names.has(MIGRATED_FILE)) best = { name: f.name, ms }
  }
  return best ? { backup: fileName(`${dir}/${best.name}`), ms: best.ms } : null
}

/** The file a successful migration leaves in its backup folder: { at, version } (T-886). */
const MIGRATED_FILE = 'migrated.json'

/** When this symcc version last migrated successfully (ms, from the marks in backup folders under a day old), 0 for none. */
async function lastMigratedMs(host: Host, nowMs: number): Promise<number> {
  const dir = path(S.N.dir)
  let best = 0
  for (const f of await host.fs.list(dir).catch(() => [])) {
    if (f.kind !== 'dir' || !f.name.startsWith(`data${BACKUP_MARK}`)) continue
    const named = backupTimeMs(f.name)
    if (!Number.isFinite(named) || nowMs - named >= CAME_BACK_MS) continue
    const mark = jsonOf(await host.fs.read(`${dir}/${f.name}/${MIGRATED_FILE}`).catch(() => null)) as { at?: unknown; version?: unknown } | null
    const at = typeof mark?.at === 'string' ? Date.parse(mark.at) : NaN
    if (Number.isFinite(at) && mark?.version === S.version && at > best) best = at
  }
  return best
}

/** The last failed migration: what the data files looked like then, and the message. */
let lastFailure: { sig: string; msg: string } | null = null

/** Names, sizes and times of the data files: it changes when a file is written. Backup folders are not part of it. */
async function filesSignature(host: Host): Promise<string> {
  const dir = path(S.N.dir)
  const out: string[] = []
  const add = async (folder: string, keep: (n: string) => boolean) => {
    for (const f of await host.fs.list(folder).catch(() => [])) if (f.kind === 'file' && keep(f.name)) out.push(`${folder}/${f.name}:${f.size}:${f.mtimeMs}`)
  }
  await add(dir, n => /^(board|archive(-\d+)?|scouts)\.json$|^(org-mem|field-guide)\.md$/.test(n))
  await add(`${dir}/${PARTS_DIR}`, n => n.endsWith('.json'))
  await add(path(S.N.scouts), n => n.endsWith('.runs.json'))
  return out.sort().join('\n')
}

/** Copies the data files into a dated backup folder (data.before-migrate-<time>/) beside them. Throws when one can't be copied. */
async function backUp(host: Host): Promise<string> {
  const dir = path(S.N.dir)
  const to = `${dir}/data${BACKUP_MARK}${now().replace(/[:.]/g, '-')}`
  const copy = async (from: string, rel: string) => {
    const text = await host.fs.read(from)
    await host.fs.write(`${to}/${rel}`, text)
  }
  await host.run(['mkdir', '-p', `${to}/${PARTS_DIR}`, `${to}/scouts`])
  const top = await host.fs.list(dir).catch(() => [])
  for (const f of top) if (f.kind === 'file' && /^(board|archive(-\d+)?|scouts)\.json$|^(org-mem|field-guide)\.md$/.test(f.name)) await copy(`${dir}/${f.name}`, f.name)
  for (const f of await host.fs.list(`${dir}/${PARTS_DIR}`).catch(() => [])) if (f.kind === 'file' && f.name.endsWith('.json')) await copy(`${dir}/${PARTS_DIR}/${f.name}`, `${PARTS_DIR}/${f.name}`)
  for (const f of await host.fs.list(path(S.N.scouts)).catch(() => [])) if (f.kind === 'file' && f.name.endsWith('.runs.json')) await copy(`${path(S.N.scouts)}/${f.name}`, `scouts/${f.name}`)
  // written last: only a folder holding every file has it, so a half-made backup is never reused (T-886)
  await host.fs.write(`${to}/${COMPLETE_FILE}`, JSON.stringify({ at: now() }))
  return fileName(to)
}

/**
 * T-1218: a board with no name (whatever made it: an empty new board, an old shape, a hand-written file) gets one now:
 * the migration names it, moves its open branches and saves it. Nothing happens for a named board. Never throws.
 */
export async function nameIfMissing(host: Host): Promise<void> {
  try {
    if (S.guardOnly || !S.root) return
    const raw = await readBoardRaw(host)
    if (isObj(raw) && !isBoardName(raw.name)) await migrateData(host, undefined, true)
  } catch {
    // the board stays as it is; the next start tries again
  }
}

/**
 * Saves every data file once in today's shape, after a backup: board.json and its parts, the archive files, scouts.json
 * (usage totals, each scout's last report into its runs file) and field-guide.md as org-mem.md. Answers '' failed and
 * the lines of what it changed in `done`; a failure before the backup is complete changes nothing.
 */
export async function migrateData(host: Host, reuseBackup?: string, nameIt = false): Promise<{ failed: string; done: string[]; backup?: string }> {
  if (S.guardOnly) return { failed: 'this window only guards a worker folder', done: [] }
  lastFailure = null // the owner (or a changed file) asks for it: try again
  const done: string[] = []
  let backup: string
  try {
    backup = reuseBackup ?? (await backUp(host))
  } catch (e) {
    return { failed: `the backup could not be made, nothing was changed (${String((e as Error)?.message ?? e).slice(0, 120)})`, done: [] }
  }
  backupOfThisTry = backup
  done.push(`backup of the data files kept in ${backup}/`)
  const before = oldDataRows(await oldInput(host))
  const failed = await locked(host, async () => {
    // 1. board.json and its parts files
    const raw = await readBoardRaw(host)
    if (raw !== null) {
      // T-1218: a board without a name gets one (a name no repo of the board has branches under)
      // (an old shape here; any other unnamed board is named by nameIfMissing)
      const unnamed = isObj(raw) && !isBoardName(raw.name) && (nameIt || (typeof raw.data_version === 'number' ? raw.data_version < 3 : raw.version === 1))
      const upgraded = upgradeBoard(raw, S.root, await repoFolders(host))
      // the project repos count too (the window's table is not loaded yet when the migration runs at session start)
      if (isObj(upgraded) && isObj(upgraded.projects))
        S.projects = Object.fromEntries(Object.entries(upgraded.projects).flatMap(([n, p]) => (isObj(p) && typeof p.path === 'string' && p.path ? [[n, p.path] as const] : [])))
      const named = unnamed && isObj(upgraded) ? { ...upgraded, name: await newFriendlyName(host) } : upgraded
      const read = readBoardValue(named)
      if (read.broken) return `board.json: ${read.broken}`
      if (read.board.name) {
        useFriendly(read.board.name)
        if (unnamed) done.push(`board.json: the board is named ${read.board.name}`)
        // and its open symcc/T-n branches (this board's tasks only) move to symcc/<name>/T-n
        const moved = await renameOldBranches(host, read.board, read.board.name)
        read.board = moved.board
        for (const l of moved.lines) done.push(l)
      }
      await saveBoard(host, read.board)
      done.push(`board.json: ${read.board.tasks.length} tasks saved in the current shape`)
      if (read.skipped || read.fixed.length) done.push(`board.json: ${read.skipped} entries skipped, fixed: ${read.fixed.join('; ') || 'none'}`)
    }
    // 2. the archive files
    const files = await archiveRaw(host)
    const changed = new Map<string, unknown>()
    let n = 0
    for (const f of files)
      for (const t of f.tasks) {
        const up = isObj(t) ? upgradeArchiveTask(t) : null
        if (up) n++
        changed.set(String((t as { id?: unknown })?.id), up ?? t)
      }
    if (n) {
      const tasks = files.flatMap(f => f.tasks).map(t => changed.get(String((t as { id?: unknown })?.id)))
      const r = readArchive(archiveText({ version: 1, tasks: tasks as never }))
      if (r.broken) return `the archive: ${r.broken}`
      await saveArchive(host, r.archive)
      done.push(`archive: ${n} tasks brought to the current shape`)
    }
    return ''
  }).catch((e: Error) => String(e?.message ?? e).slice(0, 150))
  if (failed) return { failed: `${failed} (the backup is in ${backup}/)`, done, backup }
  // 3. scouts.json: usage totals, then each last report into its runs file
  let usage = false
  await changeScoutMemory(host, old => {
    const next = upgradeScoutUsage(old)
    usage = next !== null
    return next
  })
  if (usage) done.push('scouts.json: usage totals with one-number tokens made unsplit')
  const saved = jsonOf(await host.fs.read(scoutMemoryFile()).catch(() => null)) as { scouts?: Record<string, { last_run?: unknown; last_report?: unknown }> } | null
  for (const [name, v] of Object.entries(saved?.scouts ?? {})) {
    const mem = { last_run: typeof v?.last_run === 'string' ? v.last_run : null, ...(typeof v?.last_report === 'string' ? { last_report: v.last_report } : {}) }
    if (safeScoutFile(name, S.N.name) === null || (await host.fs.exists(runsPath(name)).catch(() => false))) continue
    const m = migratedScoutRun(mem, ended => scoutRunReportFile(name, ended, S.N.name), now())
    if (!m) continue
    if (m.run.report) await writeRunReport(host, m.run.report, m.text)
    await host.run(['mkdir', '-p', path(S.N.scouts)])
    await safeWrite(host, runsPath(name), scoutRunsText([m.run]), `${name}'s runs file`)
    done.push(`scout ${name}: its last report is now its first run`)
  }
  // then the last run and report leave scouts.json (they are read from the runs file), and old usage days are cut
  let stripped = false
  await changeScoutMemory(host, old => {
    const next = upgradeScoutFile(old, name => safeScoutFile(name, S.N.name) !== null, Date.now())
    stripped = next !== null
    return next
  })
  if (stripped) done.push('scouts.json: last_run and last_report left out (read from the runs files), usage days older than a year cut')
  // 4. field-guide.md → org-mem.md
  const from = path(`${S.N.dir}/field-guide.md`)
  const to = path(orgMemFile(S.N.dir))
  // T-1905: only when org-mem.md really isn't there; a failed check or a file there but unreadable is never moved over
  const toMissing = async () => {
    try {
      await host.fs.read(to)
      return false
    } catch (e) {
      // the error's code, or the start of its message (never the path in it), says the file is there
      const code = (e as { code?: unknown })?.code
      if (typeof code === 'string' && code) {
        if (code !== 'ENOENT' && code !== 'ENOTDIR') return false
      } else if (/^(?:\w*Error:\s*)?(?:EACCES|EPERM|EISDIR|EIO|EMFILE|ENFILE|EBUSY)\b|^(?:\w*Error:\s*)?permission denied/i.test(String((e as Error)?.message ?? e))) return false
      return !(await Promise.resolve().then(() => host.fs.exists(to)).catch(() => true))
    }
  }
  if ((await host.fs.exists(from).catch(() => false)) && (await toMissing())) {
    await host.run(['mv', '-f', from, to])
    done.push('field-guide.md moved to org-mem.md')
  }
  const after = oldDataRows(await oldInput(host)).filter(r => r.fix)
  if (after.length) return { failed: `still in an old shape: ${oldRowsText(after)} (the backup is in ${backup}/)`, done, backup }
  if (!before.length) done.push('nothing was in an old shape')
  failedBackup = null // a success: the next failure makes a new backup
  // the mark that tells a later run (also after a reload) old data came back after a success (T-886)
  await host.fs.write(path(`${backup}/${MIGRATED_FILE}`), JSON.stringify({ at: now(), version: S.version })).catch(() => {})
  return { failed: '', done, backup }
}
