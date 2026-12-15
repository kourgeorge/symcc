import { S } from './state'
import type { Host } from '../host'

// ---------------- the project folder and worker folders ----------------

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
