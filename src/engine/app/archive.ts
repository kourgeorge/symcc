import { nextIdAbove, type Archive, type BoardTask, ARCHIVE_EVERY_MS, addToArchive, bringBack, brokenArchiveText, emptyArchive, find, normId, readArchive, removeArchived, toArchive } from '../board'
import { archiveChunkFile, archiveChunks } from '../core/board-parts'
import { publish } from './lead'
import { S, onHere } from './state'
import type { Host } from '../host'
import { fileName, isStubbed, load, locked, now, path, readWhole, removeFile, safeWrite, writeBoard } from './store'
import { emitTaskEvents } from './events'
import { tellLead } from './tell'
import { migrateIfOld } from './migrate-data'

// ---------------- old tasks: archive.json ----------------
// Done and dropped tasks older than archive_days move from board.json to archive.json, so the board
// file stays small. The archive is written first; only then are the tasks taken off the board.

/** The most archive files read (archive.json, archive-2.json, ...): far more than a project fills. */
export const MOST_ARCHIVE_FILES = 1000

/**
 * The archive files that are there in the project folder `root` (archive.json, archive-2.json, ...), in order: the list
 * stops at the first one missing (a file that can't be checked counts as missing).
 */
export async function archiveFiles(host: Pick<Host, 'fs'>, root: string = S.root): Promise<string[]> {
  const base = root ? `${root}/${S.N.archiveFile}` : path(S.N.archiveFile)
  const files: string[] = []
  for (let i = 0; i < MOST_ARCHIVE_FILES; i++) {
    const file = archiveChunkFile(base, i)
    if (!(await host.fs.exists(file).catch(() => false))) break
    files.push(file)
  }
  return files
}

/** The clashing ids the lead was told about last (once per set). */
let toldClash = ''

/**
 * The archive as it is now (T-675: archive.json, then archive-2.json, archive-3.json, ... while they are there, each
 * kept under ARCHIVE_FILE_BYTES; see archiveChunks): missing is an empty archive; `broken` (the reason, `text` that
 * file's text) when one can't be read. An id in two files (a save cut short) counts once, the later one.
 * `texts`: each file read, in order.
 */
export async function readArchiveFile(host: Host, root: string = S.root): Promise<{ archive: Archive; text: string | null; texts: { file: string; text: string }[]; broken?: string }> {
  const texts: { file: string; text: string }[] = []
  const tasks = new Map<string, BoardTask>()
  const files = await archiveFiles(host, root)
  for (let i = 0; i < files.length; i++) {
    const file = files[i]!
    const text = await readWhole(host, file)
    texts.push({ file, text })
    const r = readArchive(text)
    if (r.broken) return { archive: emptyArchive(), text, texts, broken: i ? `${fileName(file)}: ${r.broken}` : r.broken }
    for (const t of r.archive.tasks) {
      tasks.delete(t.id)
      tasks.set(t.id, t)
    }
  }
  return { archive: { version: 1, tasks: [...tasks.values()] }, text: texts[0]?.text ?? null, texts }
}

/**
 * T-1589: the first task number nobody has used in the project folder `root`: above the ids in `archived` (or the archive
 * files, when not given), the task keys in the parts files and the T-<n> that report file names start with.
 */
export async function nextIdFree(host: Host, root: string, archived?: string[]): Promise<number> {
  const ids: string[] = [...(archived ?? [])]
  if (!archived) {
    // a broken archive file is skipped; the ids in the other files still count
    for (const file of await archiveFiles(host, root)) {
      const text = await readWhole(host, file).catch(() => '')
      ids.push(...readArchive(text).archive.tasks.map(t => t.id))
    }
  }
  const names = async (dir: string) => (await host.fs.list(`${root}/${S.N.dir}/${dir}`).catch(() => [])).map(e => e.name)
  for (const name of await names('tasks')) {
    if (!/^T-\d+\.json$/.test(name)) continue
    const text = await host.fs.read(`${root}/${S.N.dir}/tasks/${name}`).catch(() => '')
    try { ids.push(...Object.keys((JSON.parse(text) as { tasks?: object }).tasks ?? {})) } catch { /* a broken parts file has no ids to count */ }
  }
  for (const name of await names('reports')) ids.push(/^(T-\d+)-/.exec(name)?.[1] ?? '')
  // a task on its first try has no report or parts file yet; its folder is the only trace
  for (const name of await names('worktrees')) ids.push(/^T-\d+$/.test(name) ? name : '')
  return nextIdAbove(ids)
}

/** Keeps a copy of a broken archive.json beside it and tells the owner and the lead, once per text. */
async function reportBroken(host: Host, text: string, reason: string) {
  // the key starts with a mark so an empty file is not mistaken for "nothing reported" ('' is that value)
  const key = `broken:${text}`
  if (S.archiveBroken === key) return
  S.archiveBroken = key
  const copy = `${S.N.archiveFile}.broken-${now().replace(/[:.]/g, '-')}`
  const ok = await host.fs.write(path(copy), text).then(() => true, () => false)
  const msg = brokenArchiveText(S.N.archiveFile, reason, ok ? copy : undefined)
  host.ui.toast(S.N.toast(msg))
  tellLead(host, msg)
}

/**
 * Writes the archive through a temp file and a rename, like board.json, so a crash never leaves half a file. It is
 * split by size (T-675, see archiveChunks) into archive.json, archive-2.json, ...; only the files whose text changed
 * are written, in order (a task moving to an earlier file is there before it leaves the later one), then any file
 * after the last one is removed.
 */
export async function saveArchive(host: Host, a: Archive) {
  const base = path(S.N.archiveFile)
  const chunks = archiveChunks(a.tasks)
  for (let i = 0; i < chunks.length; i++) {
    const file = archiveChunkFile(base, i)
    const now = await host.fs.exists(file).catch(() => false) ? await readWhole(host, file).catch(() => null) : null
    if (now !== chunks[i]) await safeWrite(host, file, chunks[i]!, i ? `the archive (${fileName(file)})` : 'the archive')
  }
  for (const file of (await archiveFiles(host)).slice(chunks.length)) await removeFile(host, file).catch(() => undefined)
}

/**
 * Moves old done and dropped tasks to archive.json (see toArchive): only in the driving session,
 * at most once an hour (`force` skips that wait). The archive is written first; if that fails, or
 * archive.json can't be read, nothing leaves the board. Returns the ids moved.
 */
export async function archiveOld(host: Host, nowMs = Date.now(), force = false): Promise<string[]> {
  if (!S.driving) return []
  if (!force && nowMs - S.lastArchive < ARCHIVE_EVERY_MS) return []
  S.lastArchive = nowMs
  if (await migrateIfOld(host)) return []
  const moved = await locked(host, async () => {
    const b = await load(host)
    if (!onHere(b)) return null
    // T-681: a task loaded as a stub (its parts file missing) stays: archived now, it would keep no timeline, and
    // putting the good parts file back would no longer restore it
    const old = toArchive(b, nowMs).filter(t => !isStubbed(t.id))
    if (!old.length) return null
    const r = await readArchiveFile(host)
    if (r.broken) {
      await reportBroken(host, r.text ?? '', r.broken)
      return null
    }
    S.archiveBroken = ''
    // T-1582: never replace an archived task that is a different one (same id, other created_at): it stays on the board,
    // and next_id goes above every archived id
    const nextId = await nextIdFree(host, S.root, r.archive.tasks.map(t => t.id))
    const clash = old.filter(t => r.archive.tasks.some(a => a.id === t.id && a.created_at !== t.created_at))
    const raised = b.next_id < nextId ? { ...b, next_id: nextId } : b
    if (clash.length) {
      const ids = clash.map(t => t.id).join(', ')
      if (toldClash !== ids) {
        toldClash = ids
        const msg = `${ids} not archived: ${clash.length > 1 ? 'those ids are' : 'that id is'} already used by other tasks in ${S.N.archiveFile}. They stay on the board.`
        host.ui.toast(S.N.toast(msg))
        tellLead(host, msg)
      }
    }
    const old2 = old.filter(t => !clash.includes(t))
    if (!old2.length) {
      if (raised !== b) await writeBoard(host, b, raised)
      return null
    }
    try {
      await saveArchive(host, addToArchive(r.archive, old2))
    } catch (e) {
      host.ui.toast(S.N.toast(`old tasks were not archived: ${(e as Error).message}`))
      return null
    }
    const { board: after, events } = await writeBoard(host, b, removeArchived(raised, old2))
    return [after, old2.map(t => t.id), events] as const
  })
  if (!moved) return []
  await emitTaskEvents(host, moved[2])
  await publish(host, moved[0])
  return [...moved[1]]
}

/** The archived tasks last read, with the key (each archive file's name, size and mtime) they were read under. */
let archiveCache: { key: string; tasks: BoardTask[] } | null = null

export function forgetArchiveCache() { archiveCache = null }

/**
 * The archived tasks (T-1649), read again only when an archive file's size or mtime changed. `broken` (the reason) when
 * the archive can't be read: then there are no tasks and nothing is cached.
 */
export async function archivedTasksCached(host: Pick<Host, 'fs'>): Promise<{ tasks: BoardTask[]; broken?: string }> {
  const files = await archiveFiles(host)
  const parts: string[] = []
  let key: string | null = null
  try {
    for (const file of files) {
      const st = await host.fs.stat(file)
      parts.push(`${file}:${st.size}:${st.mtimeMs}`)
    }
    key = parts.join('|')
  } catch { /* a file that can't be checked is read every time */ }
  if (key !== null && archiveCache?.key === key) return { tasks: archiveCache.tasks }
  const r = await readArchiveFile(host as Host).catch((e: Error) => ({ broken: e?.message ?? 'unreadable', archive: emptyArchive() }))
  if (r.broken) {
    archiveCache = null
    return { tasks: [], broken: r.broken }
  }
  archiveCache = key === null ? null : { key, tasks: r.archive.tasks }
  return { tasks: r.archive.tasks }
}

/** Task `id` from archive.json, or undefined when it isn't there (or the archive can't be read). */
export async function findArchived(host: Host, id: string): Promise<BoardTask | undefined> {
  const n = normId(id)
  return (await archivedTasksCached(host)).tasks.find(t => t.id === n)
}

/** What a tool that changes a task answers for an archived one. */
export const archivedText = (id: string) => `${id} is archived (in ${S.N.archiveFile}); archived tasks can't be changed. Add a new task instead.`

/**
 * Brings an archived dropped task back to the board as "todo", with a timeline line. The board is
 * saved first, then the task leaves the archive (so it is never lost on the way). Throws for a done one.
 */
export async function bringBackArchived(host: Host, id: string): Promise<string> {
  const failed = await migrateIfOld(host)
  if (failed) throw new Error(failed)
  const t = await findArchived(host, id)
  if (!t) throw new Error(`${normId(id)} is not on the board`)
  if (t.status !== 'dropped') throw new Error(archivedText(t.id))
  const [after, events] = await locked(host, async () => {
    const b = await load(host)
    if (find(b, t.id)) return [b, []] as const
    const y = await writeBoard(host, b, bringBack(b, t, now()))
    const r = await readArchiveFile(host)
    if (!r.broken) await saveArchive(host, { version: 1, tasks: r.archive.tasks.filter(x => x.id !== t.id) }).catch(() => undefined)
    return [y.board, y.events] as const
  })
  await emitTaskEvents(host, events)
  await publish(host, after)
  return `${t.id} brought back from the archive and queued`
}
