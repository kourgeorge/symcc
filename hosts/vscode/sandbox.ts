// The operating-system sandbox around one shell command of a worker, the way T-357 found it can be done
// (docs/research/research-can-symcc-start-each-worker-in-a-sandbox-that-only.md, way (A)): the command may write only
// in the worker's own folder (its git worktree, or the plain folder symcc made for a task with no project), the few
// git and temp places a commit needs and the folders the caller adds, and reads the rest of the disk as it is. bwrap
// (bubblewrap) makes it on Linux and WSL2, /usr/bin/sandbox-exec on macOS; Windows has none, and neither has a Linux
// without bwrap. The host (./sandboxes.ts) calls sandboxFor once per worker, then for each of the worker's shell
// commands makeNeeded, and runs the line sandboxedCommand gives. The parts that only build text take all they need as
// arguments and read or start nothing, so they can move into the engine as they are; the few that read the disk or
// start a process are kept apart.
// What the sandbox opens is never the worker's to choose. Its file tool is not in the sandbox and can write anything
// in its folder, the .git file too: so the branch is the one the caller names, a folder with symcc's marker is a plain
// one whatever else it holds, and a worktree's .git file is believed only when it leads to the git folder of a
// repository the caller names (the board's), where git itself recorded the worktree (findPlaces). And a sandbox that
// can't start for a folder refuses the folder's commands; only a tool that can't start at all leaves a machine
// without one (sandboxFor).
// It keeps a command's writes in the worker's own places, and is no jail. The command reads the whole disk but the
// folders the caller hides; the network stays open, and so do the machine's sockets (a D-Bus, docker or ssh-agent
// socket), through which a command can ask a program outside to act. And what a command leaves in the worktree is
// read and run outside later: its scripts by whoever runs them, and by git the config of a repository nested there
// (for one added to the index, at every status or diff of the worktree).
import { execFile, type ExecFileException } from 'node:child_process'
import { constants } from 'node:fs'
import { access, appendFile, mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { PLAIN_MARKER } from '../../hooks/app/worktree'

/** Where a worker's folder and its git data are, all as real paths (no link on the way): bwrap can't open a path through a link, and macOS matches real paths. */
export type Places = {
  /** the worker's folder: a linked git worktree */
  worktree: string
  /** the project's git folder, which all its worktrees share */
  git: string
  /** the worktree's own folder in it (<git>/worktrees/<name>), with its HEAD, index and logs */
  own: string
  /** the worker's branch ('symcc/power-falcon/T-12'), as symcc names it. The worktree's HEAD is not asked: a command can change it, and after an earlier try it may name another branch, or none */
  branch: string
  /** the project's main checkout, when <git> is its .git folder */
  checkout?: string
}

/** A plain folder symcc made for a task with no project (it holds PLAIN_MARKER and no .git): only the folder, as its real path. It has no git places and no branch. */
export type PlainPlaces = { worktree: string; plain: true }

/** A machine's sandbox tool, and where it is. */
export type Tool = { kind: 'bwrap' | 'sandbox-exec'; path: string }

/** One worker's sandbox, ready for its commands: sandboxFor makes it once per agent. */
export type Sandbox = {
  tool: Tool
  /** the shell that runs each command */
  shell: string
  /** the worker's folder as the caller named it, maybe through a link, so a start folder named the same way is known */
  folder: string
  places: Places | PlainPlaces
  /** a real folder each command sees as /tmp; without it, each command gets an empty /tmp of its own */
  tmp?: string
  /** real folders the commands must not read */
  hide: string[]
  /** more real folders (or files) the commands may write, such as a tool's cache */
  write: string[]
  /** environment variables the commands don't get */
  unset: string[]
  /** the real temp folder ($TMPDIR), which commands may write on macOS (under bwrap, /tmp is theirs instead) */
  tmpdir: string
}

/** Why sandboxFor has no sandbox for a folder. */
export type NoSandbox = {
  /** a sentence the owner can read */
  why: string
  /** 'folder': this folder can't be sandboxed (it is no worker's worktree, say); 'machine': no folder can be on this machine, so tell the owner once */
  cause: 'folder' | 'machine'
}

/** What a caller of sandboxFor may choose. */
export type SandboxOptions = {
  /**
   * the repositories the folder may be a worktree of (the board's folder and its projects): its .git file must lead to
   * the git folder of one of them (gitFolderOf). With none, no worktree gets a sandbox; a plain folder needs none
   */
  repos?: readonly string[]
  /** a folder kept for the agent and shown as its /tmp, so a file one command leaves in /tmp is there for the next; on macOS, where /tmp can't be swapped, one more folder the commands may write */
  tmp?: string
  /** folders the commands must not read, such as the one where the agent service keeps its login: shown empty under bwrap, refused on macOS; one that does not exist is skipped */
  hide?: readonly string[]
  /**
   * more folders the commands may write, such as a tool's cache (~/.npm), as full paths (a file works too): one that
   * does not exist is skipped, and one that would open more of the project than the worker's own places is refused
   * (see opensProject)
   */
  write?: readonly string[]
  /** environment variables the commands don't get, such as the agent service's key */
  unset?: readonly string[]
  /** the shell that runs each command: /bin/bash on Linux, /bin/zsh on macOS */
  shell?: string
  /** the operating system, as process.platform names it (for tests) */
  os?: string
  /** the PATH bwrap is looked for in (for tests) */
  path?: string
}

/** Where macOS keeps sandbox-exec. T-357 calls it there, not through the PATH. */
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Whether real path `p` is folder `dir` or lies in it. */
const inside = (dir: string, p: string) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`)

/** Whether `branch` can be a branch's name, as far as its path goes: an empty, "." or ".." piece would lead its ref files out of refs/heads. */
const plainBranch = (branch: string) => branch.split('/').every(piece => piece !== '' && piece !== '.' && piece !== '..')

/** The branch whose ref files the sandbox opens: the worker's, when its name can't lead out of refs/heads. */
const openBranch = (p: Places) => (plainBranch(p.branch) ? p.branch : undefined)

// bwrap can open for writing only what already exists, and git writes a new <branch>.lock beside the branch's ref
// before it moves the branch. So bwrap opens the whole folder the ref is in (refs/heads/symcc/<board>), and the one its
// ref log is in. That also lets a command move the other branches in that folder: the other workers' branches of this
// board. This is the Linux gap T-357 describes; main and every other branch stay closed. A branch right in refs/heads
// has no folder of its own, and opening refs/heads would open main too, so sandboxFor refuses it. macOS names the
// files themselves, and has no such gap.
function refFolders(p: Places): string[] {
  const branch = openBranch(p)
  const dir = branch?.includes('/') ? dirname(branch) : undefined
  return dir ? [join(p.git, 'refs/heads', dir), join(p.git, 'logs/refs/heads', dir)] : []
}

/** The worktree's own config file. Git reads it only where the project turned that on (extensions.worktreeConfig, as a sparse checkout does). */
const ownConfig = (p: Places) => join(p.own, 'config.worktree')

// The files that tie the worktree to the project's git stay read-only, though they lie in folders the command may
// write, and so does the worktree's own config file. A command that rewrote one could cut the worktree off from the
// project, or give git a config of its own; a config can name programs, which git would run when symcc reads this
// folder later, outside the sandbox. bwrap can keep a file closed only when it exists, so the config file is made
// first (makeNeeded). A plain folder has none of them.
const closedFiles = (p: Places | PlainPlaces) => ('plain' in p ? [] : [join(p.worktree, '.git'), join(p.own, 'commondir'), join(p.own, 'gitdir'), ownConfig(p)])

/** bwrap's options every sandbox starts with: the whole disk read-only, and its own /dev, /proc and process ids. */
const BWRAP_BASE = [
  '--ro-bind', '/', '/',
  '--dev', '/dev',
  '--proc', '/proc',
  // its own process ids: it sees and signals only the processes it started
  '--unshare-pid',
  // when the shell that runs the line is killed, what runs inside ends too (see sandboxedCommand)
  '--die-with-parent',
  // no terminal of its own: a program could push keys into one, for the shell outside to run
  '--new-session',
  // programs make temporary files in $TMPDIR, which may name a folder the sandbox keeps closed
  '--setenv', 'TMPDIR', '/tmp',
]

/**
 * bwrap's options for one command of the worker at places `p`, started in folder `start` (all real paths): the whole
 * disk read-only, its own /dev, /proc and process ids, an empty /tmp (or the folder `o.tmp` shown there), the places
 * it may write and the folders `o.write`, the few git files in them it may not, the folders `o.hide` shown empty, and
 * its environment without the variables `o.unset`. The network is left as it is. bwrap fails when a folder or file
 * named here is missing: see makeNeeded.
 */
export function bwrapArgs(p: Places | PlainPlaces, start: string, o: { tmp?: string; hide?: readonly string[]; write?: readonly string[]; unset?: readonly string[] } = {}): string[] {
  // what it may write: the worker's folder (for a worktree also git's objects, the worktree's own git folder and the
  // branch's ref folders), and the folders the caller adds
  const write = [p.worktree, ...('plain' in p ? [] : [join(p.git, 'objects'), p.own, ...refFolders(p)]), ...(o.write ?? [])]
  // a project under /tmp would vanish under the private /tmp, so it is shown again, read-only
  const back = 'plain' in p ? [] : [p.checkout ?? p.git].filter(d => inside('/tmp', d))
  // bwrap sets up its options in turn, and each covers what an earlier one put in its place: so /tmp comes first, then
  // each folder before what lies in it (sorting by path does that), and the hidden folders last
  const shown = [...back.map(at => ({ at, how: '--ro-bind' })), ...write.map(at => ({ at, how: '--bind' })), ...closedFiles(p).map(at => ({ at, how: '--ro-bind' }))]
  shown.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  return [
    ...BWRAP_BASE,
    ...(o.unset ?? []).flatMap(name => ['--unsetenv', name]),
    ...(o.tmp ? ['--bind', o.tmp, '/tmp'] : ['--tmpfs', '/tmp']),
    ...shown.flatMap(m => [m.how, m.at, m.at]),
    ...(o.hide ?? []).flatMap(d => ['--tmpfs', d]),
    '--chdir', start,
  ]
}

/** `path` as a string in a sandbox-exec profile: in double quotes, with \ and " escaped. */
const sbString = (path: string) => `"${path.replace(/[\\"]/g, c => `\\${c}`)}"`

/**
 * sandbox-exec's profile for the worker at places `p`: everything is allowed but writing, and writing only in the
 * worker's folder (for a worktree also git's objects, the worktree's own git folder, the branch's ref file, its .lock
 * and its ref log), the real temp folder `temp` (and `o.tmp`), the folders `o.write`, /dev/null, /dev/zero, the
 * terminals and /dev/fd, but not the few git files that stay closed. The folders `o.hide` can't be read either. Paths
 * must be real (/private/var/..., not /var/...): that is what macOS matches.
 */
export function seatbeltProfile(p: Places | PlainPlaces, temp: string, o: { tmp?: string; hide?: readonly string[]; write?: readonly string[] } = {}): string {
  const git = 'plain' in p ? undefined : p
  const branch = git && openBranch(git)
  const refs = git && branch ? [join(git.git, 'refs/heads', branch), join(git.git, 'refs/heads', `${branch}.lock`), join(git.git, 'logs/refs/heads', branch)] : []
  const write = [
    ...[p.worktree, ...(git ? [join(git.git, 'objects'), git.own] : [])].map(d => `(subpath ${sbString(d)})`),
    ...refs.map(f => `(literal ${sbString(f)})`),
    ...[temp, ...(o.tmp ? [o.tmp] : []), ...(o.write ?? [])].map(d => `(subpath ${sbString(d)})`),
    '(literal "/dev/null")',
    '(literal "/dev/zero")',
    '(regex #"^/dev/tty")',
    '(regex #"^/dev/fd/")',
  ]
  const rule = (head: string, items: string[]) => `(${head}\n${items.map(i => `  ${i}`).join('\n')})`
  const closed = closedFiles(p)
  // of the rules that fit an action, the last one wins; a rule with nothing in it would fit every action
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    rule('allow file-write*', write),
    ...(closed.length ? [rule('deny file-write*', closed.map(f => `(literal ${sbString(f)})`))] : []),
    ...(o.hide?.length ? [rule('deny file-read* file-write*', o.hide.map(d => `(subpath ${sbString(d)})`))] : []),
    '',
  ].join('\n')
}

/** `word` in single quotes, where a POSIX shell takes every character as it is; a ' in it is closed, escaped and opened again. */
const sq = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`

/** `word` as one word for a POSIX shell (sh, bash, zsh): as it is when it holds only plain characters (and starts with no =, which zsh reads as a program's path), else in single quotes. */
export const shellQuote = (word: string): string => (/^[\w./:@%+,-][\w./:@%+,=-]*$/.test(word) ? word : sq(word))

/**
 * The sandbox tool for operating system `os` (as process.platform names it), given the tools `found` on the machine:
 * sandbox-exec on macOS, bwrap on Linux and WSL2. Answers why there is none on Windows, and on a Linux without bwrap.
 */
export function pickBackend(os: string, found: { bwrap?: string; sandboxExec?: string }): Tool | { why: string } {
  if (os === 'darwin') return found.sandboxExec ? { kind: 'sandbox-exec', path: found.sandboxExec } : { why: `${SANDBOX_EXEC} is missing on this Mac` }
  if (os === 'linux') return found.bwrap ? { kind: 'bwrap', path: found.bwrap } : { why: 'bwrap (bubblewrap) is not installed; install the bubblewrap package to sandbox workers' }
  if (os === 'win32') return { why: 'Windows has no sandbox tool symcc can use' }
  return { why: `symcc has no sandbox tool for ${os}` }
}

/**
 * Where a command starts: the worktree, or folder `cwd` when the call names one, taken from the worktree when it is
 * relative. One inside the worktree is given by its real path, also when it was named the way the caller named the
 * worktree (through a link).
 */
function startFolder(s: Pick<Sandbox, 'folder' | 'places'>, cwd: string | undefined): string {
  const real = s.places.worktree
  if (!cwd) return real
  const at = resolve(real, cwd)
  const base = [real, s.folder].find(b => inside(b, at))
  return base === undefined ? at : real + at.slice(base.length)
}

/**
 * The one line a POSIX shell runs for worker command `command` in sandbox `s`: the sandbox tool and its options, then
 * the shell with the command as one quoted word. The command starts in the worktree, or in folder `cwd` when the call
 * names one: any folder, since where a command starts opens nothing (a command told to run in a folder it may only
 * read runs there, and writes nothing). Run the line in the answer's `cwd`: bwrap moves to the start folder by itself,
 * as it lies inside the sandbox (where /tmp is the worker's own), and fails when there is none; sandbox-exec can't
 * move, so its line runs in the start folder. Before each run make what the sandbox needs to find (makeNeeded). To
 * stop a command, kill the shell's whole process group: bwrap ties the command to the shell only once it has set up,
 * so killing just the shell in the first moments can leave the command running (in its sandbox still).
 */
export function sandboxedCommand(s: Sandbox, command: string, cwd?: string): { line: string; cwd: string } {
  const start = startFolder(s, cwd)
  const bwrap = s.tool.kind === 'bwrap'
  // sandbox-exec has no option that drops a variable: env does it, inside the sandbox
  const words = bwrap ? [s.tool.path, ...bwrapArgs(s.places, start, s), '--'] : [s.tool.path, '-p', seatbeltProfile(s.places, s.tmpdir, s), ...(s.unset.length ? ['/usr/bin/env', ...s.unset.flatMap(name => ['-u', name])] : [])]
  return { line: `${[...words, s.shell, '-c'].map(shellQuote).join(' ')} ${sq(command)}`, cwd: bwrap ? s.places.worktree : start }
}

/** A hint for the owner, from what bwrap or sandbox-exec printed when it failed. */
function hintFor(said: string): string {
  if (/uid map/i.test(said)) return ' On Ubuntu 24.04 and later this is most likely AppArmor, which keeps bwrap from setting up its sandbox: give bwrap an AppArmor profile, or run sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0.'
  if (/mount proc/i.test(said)) return ' Inside a container bwrap may not mount a fresh /proc; the container has to allow it (podman --privileged, for example).'
  if (/sandbox_apply/i.test(said)) return " This process already runs in a sandbox (Cursor's or Claude Code's own), and macOS can't start one sandbox inside another."
  return ''
}

/** A file's text without its last line break; undefined when it can't be read. */
const readText = (file: string) => readFile(file, 'utf8').then(t => t.replace(/[\r\n]+$/, ''), () => undefined)
const real = (p: string) => realpath(p).catch(() => undefined)

/**
 * The places of worker folder `folder`, whose worker works on `branch`, read from git's own files (no git process):
 * the worktree's .git file names its own git folder (gitdir: <git>/worktrees/<name>), whose commondir leads to the
 * project's git folder, which must be one of `gits` (real paths: the git folders of the caller's repositories). A
 * folder with symcc's marker in it (PLAIN_MARKER, which symcc writes at the start of each try of a task with no
 * project) is a plain one, only that folder, whatever else it holds: a worker may have made a repository of its own
 * there. Its `branch` and `gits` are not looked at. Any other folder that is no linked worktree (its .git is a
 * folder, or missing) has no places, and neither has a branch whose name would lead out of refs/heads: then why.
 */
export async function findPlaces(folder: string, branch: string, gits: readonly string[]): Promise<Places | PlainPlaces | { why: string }> {
  const worktree = await real(folder)
  if (!worktree) return { why: `${folder} does not exist` }
  if (await stat(join(worktree, PLAIN_MARKER)).catch(() => undefined)) return { worktree, plain: true }
  const dotGit = await stat(join(worktree, '.git')).catch(() => undefined)
  if (!dotGit) return { why: `${folder} is not a git worktree: it has no .git` }
  if (dotGit.isDirectory()) return { why: `${folder} is a main checkout (its .git is a folder), not a worker's worktree` }
  const text = (await readText(join(worktree, '.git'))) ?? ''
  if (!text.startsWith('gitdir: ')) return { why: `${folder}/.git does not name a git folder (it has no "gitdir: " line)` }
  const own = await real(resolve(worktree, text.slice(8)))
  if (!own) return { why: `${folder}/.git names ${text.slice(8)}, which does not exist` }
  const common = await readText(join(own, 'commondir'))
  if (!common) return { why: `${folder} is not a linked worktree: ${own} has no commondir` }
  const git = await real(resolve(own, common))
  if (!git) return { why: `${own}/commondir names ${common}, which does not exist` }
  // The worker's file tool can rewrite the .git file, and write the files it names in the worker's own folder. Read
  // alone, such a link could make "the git folder" any folder the worker picks: another project's, whose objects and
  // branches its commands could then write, or the folder two above its own (symcc's data folder, as worker folders
  // are <data folder>/worktrees/<id>). So the link is believed only as far as a git folder the caller knows bears it
  // out: it leads to one of `gits`; the folder it names is one of that git folder's records of a worktree
  // (<git>/worktrees/<name>: no worker's command or file tool can add a record there, or change a record's link
  // files); and that record's gitdir file names this worktree back, so it is not another worker's.
  if (!gits.includes(git)) return { why: `${folder}/.git leads to the git folder ${git}, which is not one of the board's (${gits.join(', ') || 'none found'})` }
  if (dirname(own) !== join(git, 'worktrees')) return { why: `${folder}/.git names ${own}, which is not a worktree's folder in the git folder it leads to (${git})` }
  const back = await readText(join(own, 'gitdir'))
  if (!back || (await real(resolve(own, back))) !== join(worktree, '.git')) return { why: `${folder}/.git names ${own}, which is not this worktree's: its gitdir file names ${back || 'none'}` }
  if (!plainBranch(branch)) return { why: `"${branch}" can't be the branch of ${folder}: a branch's name has no empty, "." or ".." piece` }
  return { worktree, git, own, branch, ...(basename(git) === '.git' ? { checkout: dirname(git) } : {}) }
}

/**
 * The git folder of the repository `repo` (a checkout, or a folder inside one), as a real path, the way git itself
 * answers there: the one all its worktrees share, where `git worktree add` run in `repo` records a new one. Undefined
 * where there is no repository, or git can't say.
 */
export async function gitFolderOf(repo: string, timeoutMs = 15_000): Promise<string | undefined> {
  const said = await new Promise<string>(done =>
    execFile('git', ['rev-parse', '--git-common-dir'], { cwd: repo, timeout: timeoutMs, killSignal: 'SIGKILL' }, (err, stdout) => done(err ? '' : stdout.trim())),
  )
  // git answers with a path from the folder it ran in (".git", "../.git"), or with a full one (from a worktree)
  return said ? real(resolve(repo, said)) : undefined
}

/**
 * Makes what a sandbox with tool `s.tool` for places `s.places` needs to find when a command starts: the folder of the
 * branch's ref and the one of its ref log, which a command can't make from inside (and bwrap won't start without
 * them), and under bwrap the worktree's own config file, empty where there is none (one that is there stays as it is),
 * since bwrap keeps a file read-only only when it exists. Git removes the ref's folder when it packs its refs, which
 * any git command in the project may do: so sandboxFor does this once, and the caller again before each command. A
 * plain folder needs nothing.
 */
export async function makeNeeded(s: Pick<Sandbox, 'tool' | 'places'>): Promise<void> {
  const p = s.places
  if ('plain' in p) return
  for (const d of refFolders(p)) await mkdir(d, { recursive: true })
  // sandbox-exec closes a file by its name, there or not
  if (s.tool.kind === 'bwrap') await appendFile(ownConfig(p), '')
}

/** Whether `file` is a program this process may run. */
const runnable = async (file: string) => (await stat(file).catch(() => undefined))?.isFile() === true && (await access(file, constants.X_OK).then(() => true, () => false))

/** This machine's sandbox tool (see pickBackend): sandbox-exec where macOS keeps it, bwrap from the PATH `path`. */
export async function findBackend(os: string = process.platform, path: string = process.env.PATH ?? ''): Promise<Tool | { why: string }> {
  let bwrap: string | undefined
  if (os === 'linux') for (const dir of path.split(':')) if (!bwrap && dir.startsWith('/') && (await runnable(join(dir, 'bwrap')))) bwrap = join(dir, 'bwrap')
  const sandboxExec = os === 'darwin' && (await runnable(SANDBOX_EXEC)) ? SANDBOX_EXEC : undefined
  return pickBackend(os, { bwrap, sandboxExec })
}

/** Runs shell line `line` in folder `cwd`: nothing when it worked, else how it failed and a hint for the known causes. */
async function tryLine(line: string, cwd: string, timeoutMs: number): Promise<{ how: string; hint: string } | undefined> {
  const r = await new Promise<{ err: ExecFileException | null; said: string }>(done =>
    execFile('/bin/sh', ['-c', line], { cwd, timeout: timeoutMs, killSignal: 'SIGKILL' }, (err, stdout, stderr) => done({ err, said: stderr.trim() || stdout.trim() })),
  )
  if (!r.err) return undefined
  const how = r.err.killed ? `no answer in ${timeoutMs / 1000}s` : typeof r.err.code === 'number' ? `exit ${r.err.code}` : String(r.err.code ?? r.err.signal)
  // a process that could not even start (no /bin/sh) says why only in the error
  const said = (r.said || (typeof r.err.code === 'string' ? r.err.message : '')).split('\n').slice(0, 3).join(' ').slice(0, 300)
  return { how: `${how}${said ? `: ${said}` : ''}`, hint: hintFor(said) }
}

/**
 * The tool's start-up test: runs `true` with shell `shell` in the barest sandbox `tool` makes (for bwrap the options
 * every sandbox starts with, for sandbox-exec a profile that allows all), and answers why that failed, or nothing
 * when it worked. bwrap fails where AppArmor blocks it (Ubuntu 24.04 and later) and in a container that won't let it
 * mount /proc; sandbox-exec fails inside another sandbox. A tool that fails this can sandbox no folder here.
 */
export async function checkTool(tool: Tool, shell: string, timeoutMs = 15_000): Promise<string | undefined> {
  const words = tool.kind === 'bwrap' ? [tool.path, ...BWRAP_BASE, '--tmpfs', '/tmp', '--'] : [tool.path, '-p', '(version 1)\n(allow default)\n']
  const no = await tryLine([...words, shell, '-c', 'true'].map(shellQuote).join(' '), '/', timeoutMs)
  return no && `${tool.kind} could not start a sandbox here (${no.how}).${no.hint}`
}

/** The sandbox's own start-up test: runs `true` in sandbox `s`, with all its places, and answers why that failed, or nothing when it worked. */
export async function checkSandbox(s: Sandbox, timeoutMs = 15_000): Promise<string | undefined> {
  const { line, cwd } = sandboxedCommand(s, 'true')
  const no = await tryLine(line, cwd, timeoutMs)
  return no && `${s.tool.kind} could not start the sandbox of ${s.folder} (${no.how}).${no.hint}`
}

/** The shell that runs each command on operating system `os`. */
const shellOf = (os: string) => (os === 'darwin' ? '/bin/zsh' : '/bin/bash')

/**
 * This machine's sandbox tool, when it starts here (findBackend, then the tool's start-up test); else why the
 * machine can sandbox no folder.
 */
export async function workingTool(o: Pick<SandboxOptions, 'os' | 'path' | 'shell'> = {}): Promise<Tool | { why: string }> {
  const os = o.os ?? process.platform
  const tool = await findBackend(os, o.path ?? process.env.PATH ?? '')
  if ('why' in tool) return tool
  const why = await checkTool(tool, o.shell ?? shellOf(os))
  return why ? { why } : tool
}

/**
 * Whether letting the commands write `at` (a real path) would open more of the project than the worker's own places:
 * `at` holds the worker's folder (and with it the board, or the other workers' folders beside it), or is, holds or
 * lies in the project's main checkout (the owner's files) or its git folder (every branch).
 */
const opensProject = (p: Places | PlainPlaces, at: string) =>
  inside(at, p.worktree) || ('plain' in p ? [] : [p.git, ...(p.checkout ? [p.checkout] : [])]).some(d => inside(at, d) || inside(d, at))

/**
 * The sandbox for the commands of the worker in `folder` (its git worktree, or a plain folder symcc made) on `branch`,
 * made once per agent: this machine's tool, the folder's places (for a worktree, in the git folder of one of the
 * repositories `o.repos`, which git is asked for), what it needs to find there made (makeNeeded), and the start-up
 * test run in it. Answers why there is none instead, and whose fault that is. Only a tool that is
 * missing, or can't start even its barest sandbox, is the machine's ('machine'): a caller may then run the commands
 * without a sandbox, as on any machine that has none. A sandbox that can't start with this folder's places is the
 * folder's ('folder'), like every other answer: what makes it fail may be the worker's own doing, so the caller must
 * not run its commands without one.
 */
export async function sandboxFor(folder: string, branch: string, o: SandboxOptions = {}): Promise<Sandbox | NoSandbox> {
  const os = o.os ?? process.platform
  const tool = await findBackend(os, o.path ?? process.env.PATH ?? '')
  if ('why' in tool) return { why: tool.why, cause: 'machine' }
  const gits = (await Promise.all((o.repos ?? []).map(repo => gitFolderOf(repo)))).filter((g): g is string => g !== undefined)
  const places = await findPlaces(folder, branch, gits)
  if ('why' in places) return { why: places.why, cause: 'folder' }
  if (tool.kind === 'bwrap' && !('plain' in places) && !branch.includes('/'))
    return { why: `the worker in ${folder} works on branch ${branch}, which bwrap could let move only by opening every branch, main too`, cause: 'folder' }
  const hide: string[] = []
  for (const h of o.hide ?? []) {
    const at = await real(h)
    if (!at) continue
    if (!(await stat(at).catch(() => undefined))?.isDirectory()) return { why: `${h} is to be hidden, but only a folder can be`, cause: 'folder' }
    // hidden folders are set up last, so one that held the worktree would hide it from its own commands
    if (inside(at, places.worktree) || ('plain' in places ? false : inside(at, places.git))) return { why: `${h} is to be hidden, but it holds the worker's folder or its git folder`, cause: 'folder' }
    hide.push(at)
  }
  const write: string[] = []
  for (const w of o.write ?? []) {
    // a relative path would be taken from wherever this process runs
    if (!isAbsolute(w)) return { why: `${w} is to be writable, but only a full path can be`, cause: 'folder' }
    const at = await real(w)
    if (!at) continue
    if (opensProject(places, at)) return { why: `${w} is to be writable, but it holds the worker's folder, or lies in or holds the project's checkout or git folder`, cause: 'folder' }
    if (!write.includes(at)) write.push(at)
  }
  try {
    if (o.tmp) await mkdir(o.tmp, { recursive: true })
    await makeNeeded({ tool, places })
  } catch (err) {
    return { why: `symcc could not make the folders the sandbox opens: ${(err as Error).message}`, cause: 'folder' }
  }
  const tmp = o.tmp ? await real(o.tmp) : undefined
  const s: Sandbox = { tool, shell: o.shell ?? shellOf(os), folder: resolve(folder), places, ...(tmp ? { tmp } : {}), hide, write, unset: [...new Set(o.unset ?? [])], tmpdir: (await real(tmpdir())) ?? tmpdir() }
  const why = await checkSandbox(s)
  if (!why) return s
  // the tool alone tells whose fault it is
  const noTool = await checkTool(tool, s.shell)
  return noTool ? { why: noTool, cause: 'machine' } : { why, cause: 'folder' }
}
