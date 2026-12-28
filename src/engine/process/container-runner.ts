// T-1515: agents in containers. containerRunner wraps claudeRunner's command in `podman run` (or `docker run`): each worker,
// checker and scout is its own container of one image, which sees only its own folder (a scout: the project, read-only),
// the repo's .git (read-only) and an errand's outside folders. The container is the boundary, so inside it every tool is
// allowed (claudeRunner's `contained`) and the merge-time scope check stays. The AgentRunner shape is the same, so stopping,
// .symcc/processes.json and result reading don't change. No Node import: it only builds a command line.
// T-1520: the image is the board's `container` setting; containerCommand is the one container command, also used by the merge tests.
import type { HostAgentStart } from '../host'
import type { AgentRunner } from './agents'
import { claudeRunner } from './claude-runner'
import type { ProcessSystem } from './system'

/** The label every container of the board at `root` carries, so they can be found and removed. */
export const CONTAINER_LABEL = 'symcc.root'

/** T-1532: the label with the id of the session that started a container, so a stop removes only that session's own. */
export const SESSION_LABEL = 'symcc.session'

/** The login a container gets, by name only: the value comes from the host's environment and never shows on a command line. */
export const CONTAINER_ENV = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']

/** Fixed limits of one container. */
export const CONTAINER_LIMITS = ['--cpus', '2', '--memory', '4g', '--memory-swap', '4g', '--pids-limit', '1024']

/** The HOME inside an agent container: a fresh writable folder, so claude can write its own session files. */
export const CONTAINER_HOME = '/tmp/symcc-home'

/** What of the owner's ~/.claude an agent container gets, each only when it exists, read-only. Never the sign-in files, history or projects/. */
export const CONTAINER_SETTINGS = ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands']

/** One container command (T-1520), shared by the agents' containers and the merge tests' containers. */
export type ContainerCommand = {
  /** podman or docker */
  prog: string
  image: string
  name: string
  /** the board's root: the label's value */
  root: string
  /** T-1532: the starting session's id: the second label's value */
  session?: string
  /** the folders (or single files) to mount at their own path */
  mounts: readonly { path: string; mode: 'rw' | 'ro'; /** where it appears in the container (default: the same path) */ to?: string }[]
  /** fresh writable in-memory folders */
  tmpfs?: readonly string[]
  cwd?: string
  /** variables set to a value, as "NAME=value" (not logins) */
  set?: readonly string[]
  /** the login variables passed by name only (default CONTAINER_ENV) */
  env?: readonly string[]
  /** what runs in the container */
  run: readonly string[]
}

/** The `podman run` (else docker) command line for a container: label, name, mounts, folder, variables, limits, image, then what runs. */
export function containerCommand(c: ContainerCommand): string[] {
  const seen = new Set<string>()
  const mounts = c.mounts.flatMap(m => {
    const v = `${m.path}:${m.to ?? m.path}${m.mode === 'ro' ? ':ro' : ''}`
    if (seen.has(v)) return []
    seen.add(v)
    return ['-v', v]
  })
  const tmpfs = (c.tmpfs ?? []).flatMap(t => ['--tmpfs', `${t}:rw,mode=1777`])
  return [c.prog, 'run', '--rm', '-i', '--init', '--name', c.name, '--label', `${CONTAINER_LABEL}=${c.root}`, ...(c.session ? ['--label', `${SESSION_LABEL}=${c.session}`] : []), ...tmpfs, ...mounts, ...(c.cwd ? ['-w', c.cwd] : []), ...(c.set ?? []).flatMap(e => ['-e', e]), ...(c.env ?? CONTAINER_ENV).flatMap(e => ['-e', e]), ...CONTAINER_LIMITS, c.image, ...c.run]
}

/**
 * T-1526: the fixed script sent on stdin to `<prog> run --rm -i --name symcc-check-<unique> <labels> <image> sh -s`. One `bad <what>` line per failed check; nothing
 * is built into it. claude's help goes to a file first (piped Node output can be cut) and is read from there.
 */
export const IMAGE_CHECK_SCRIPT = `f=/tmp/symcc-help-$$
if claude --version >/dev/null 2>&1; then
  claude --help >"$f" 2>&1
  for o in --output-format --verbose --permission-mode --allowedTools --disallowedTools --resume --model; do grep -q -e "$o" "$f" || echo "bad option $o"; done
  rm -f "$f"
else
  echo "bad claude"
fi
git --version >/dev/null 2>&1 || echo "bad git"
[ "$(id -u)" != 0 ] || echo "bad root"
[ -n "$HOME" ] && [ -d "$HOME" ] && [ -w "$HOME" ] || echo "bad home"
echo done
`

/** The owner's words for what the check found, or undefined when the image can be used. `out` is the script's output, `err` the first line it wrote to stderr (or why it stopped). */
export function imageProblem(image: string, out: string, err = ''): string | undefined {
  const lines = out.split('\n').map(l => l.trim())
  if (!lines.includes('done')) return `the container image ${image} can't be checked: the check did not run${err ? ` (${err})` : ''}`
  const words = lines.flatMap(l => {
    if (l === 'bad claude') return ['claude is missing']
    if (l.startsWith('bad option ')) return [`claude --help lacks ${l.slice('bad option '.length)}`]
    if (l === 'bad git') return ['git is missing']
    if (l === 'bad root') return ['it runs as root']
    if (l === 'bad home') return ['its home folder is not writable']
    return []
  })
  return words.length ? `the container image ${image} can't be used: ${words.join('; ')}` : undefined
}

/**
 * T-1526: one check of an image before the first container starts. The answer (undefined: fine, else the message) is kept for the
 * image it was for, so it runs once for many starts and again when the image changes. A check that did not run is not kept.
 * A check that takes longer than `limitMs` (a stuck container program, a pull that hangs) is stopped and counts as not run,
 * so it can't hold up every start behind it.
 */
export const IMAGE_CHECK_MS = 120_000

/** T-2093: what names and labels the check's container: the board's root and session labels (as on the agents' containers; a function is read at each check) and a unique word for its name. */
export type ImageCheckOptions = { root?: string | (() => string); session?: string | (() => string); unique?: () => string }

/** The line of a container program's stderr that says what went wrong: the first naming an error (podman and docker print pull progress first), else the first. */
export function errorLine(err: string): string {
  const lines = err.split('\n').map(l => l.trim()).filter(Boolean)
  return lines.find(l => /error/i.test(l)) ?? lines[0] ?? ''
}

export function imageChecker(sys: Pick<ProcessSystem, 'run' | 'spawn' | 'sleep'>, limitMs = IMAGE_CHECK_MS, o: ImageCheckOptions = {}): (image: string) => Promise<string | undefined> {
  let kept: { image: string; answer: Promise<string | undefined> } | undefined
  let n = 0
  const unique = o.unique ?? (() => `${Date.now().toString(36)}${++n}`)
  const run = (image: string): Promise<string | undefined> =>
    new Promise(resolve => {
      const prog = containerProgram(sys)
      const name = `symcc-check-${unique()}`
      let out = ''
      let err = ''
      let why = ''
      let done = false
      let child: ReturnType<typeof sys.spawn> | undefined
      const end = () => {
        if (done) return
        done = true
        const first = why || errorLine(err)
        const answer = imageProblem(image, out, first.slice(0, 300))
        if (answer?.includes('did not run') && kept?.image === image) kept = undefined
        resolve(answer)
      }
      void sys.sleep(limitMs).then(() => {
        if (done) return
        const minutes = Math.max(1, Math.round(limitMs / 60_000))
        why = `it took over ${minutes} minute${minutes > 1 ? 's' : ''}`
        try {
          child?.kill('SIGKILL')
        } catch {}
        // killing the program leaves its container running: remove it by name. T-2102: spawn, not run: a host's sync run
        // only answers from a cache (host-system.ts), so it never ran there; spawn is async on every system.
        try {
          const rm = sys.spawn(prog, ['rm', '-f', name], { stdin: false })
          rm.on('error', () => undefined)
          rm.on('close', () => undefined)
        } catch {}
        end()
      })
      try {
        const root = typeof o.root === 'function' ? o.root() : o.root
        const session = typeof o.session === 'function' ? o.session() : o.session
        const labels = [...(root ? ['--label', `${CONTAINER_LABEL}=${root}`] : []), ...(session ? ['--label', `${SESSION_LABEL}=${session}`] : [])]
        child = sys.spawn(prog, ['run', '--rm', '-i', '--name', name, ...labels, image, 'sh', '-s'], { stdin: true })
        child.stdout.on('data', c => void (out += c.toString()))
        child.stderr.on('data', c => void (err += c.toString()))
        child.on('close', end)
        child.on('error', e => {
          why ||= e.message
          end()
        })
        child.stdin?.end(IMAGE_CHECK_SCRIPT)
      } catch (e) {
        why ||= e instanceof Error ? e.message : String(e)
        end()
      }
    })
  return image => {
    if (kept?.image !== image) kept = { image, answer: run(image) }
    return kept.answer
  }
}

export type ContainerRunnerOptions = {
  /** the image every agent runs in */
  image: string
  /** the project's top folder: the label's value */
  root: string
  /** T-1532: this session's id, put on every container as a label (a stop removes only these) */
  session?: string
  /** T-1532: the other projects' folders an errand must not mount (or a folder holding them) */
  projects?: readonly string[]
  model?: string
  /** a short unique word for a container's name (default: the time and a count) */
  unique?: () => string
  /** T-1526: the image check (from imageChecker, which keeps its answer); processAgents runs it before each start */
  check?: (image: string) => Promise<string | undefined>
}

/** Which container program runs the containers: podman only when `podman info` works (it can be installed and still unable to run containers), else docker. */
export function containerProgram(sys: Pick<ProcessSystem, 'run'>): string {
  return programFor(sys.run(['podman', 'info'], undefined).status === 0)
}

/** The one choice: podman when `podman info` worked (a caller with only an async run asks it itself), else docker. */
export function programFor(podmanInfoWorked: boolean): string {
  return podmanInfoWorked ? 'podman' : 'docker'
}

/**
 * T-1532: what an errand's container may write outside its own folder, from the absolute names in its files (a leading "~/" is the home
 * folder). A file is mounted as that one file. A folder (ending "/") is mounted unless it is "/", the home folder, a folder holding the
 * home folder or the project, or inside the project. Everything else is `skipped`.
 */
export function outsideMounts(files: readonly string[] | undefined, home: string, root: string, projects: readonly string[] = []): { mounts: string[]; skipped: string[] } {
  const norm = (p: string): string | null => {
    const parts = p.split('/').filter(x => x && x !== '.')
    return parts.includes('..') ? null : `/${parts.join('/')}`
  }
  const h = home ? norm(home) : null
  const keep = [root, ...projects].map(norm).filter((x): x is string => !!x && x !== '/')
  const inside = (p: string, base: string) => p === base || p.startsWith(`${base}/`)
  const mounts: string[] = []
  const skipped: string[] = []
  for (const f0 of files ?? []) {
    const f = f0.startsWith('~/') && home ? `${home}/${f0.slice(2)}` : f0
    if (!f.startsWith('/')) continue
    const n = norm(f)
    const folder = f.endsWith('/')
    const bad = n === null || n === '/' || keep.some(k => inside(n, k)) || (folder && ((h && (n === h || inside(h, n))) || keep.some(k => inside(k, n))))
    if (bad) skipped.push(f0)
    else if (!mounts.includes(n)) mounts.push(n)
  }
  return { mounts, skipped }
}

/** Agents as `claude -p` processes inside containers of `o.image`. */
export function containerRunner(sys: Pick<ProcessSystem, 'run' | 'env'>, o: ContainerRunnerOptions): AgentRunner {
  const model = o.model ? { model: o.model } : {}
  const inner = claudeRunner(sys, { bin: 'claude', ...model, contained: true })
  let n = 0
  const unique = o.unique ?? (() => `${Date.now().toString(36)}${++n}`)
  return {
    name: 'container',
    command(a: HostAgentStart) {
      const image = o.image
      const prog = containerProgram(sys)
      const cwd = a.cwd
      const mounts: { path: string; mode: 'rw' | 'ro'; to?: string }[] = []
      if (cwd) {
        // a scout reads the project and edits nothing; a worker and a checker (its scratch folder) write in their own folder
        mounts.push({ path: cwd, mode: a.kind === 'scout' ? 'ro' : 'rw' })
        // the repo's .git (a worktree's is elsewhere), read-only; inside the folder it already is the folder's own
        const git = sys.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)
        const gitDir = git.status === 0 ? git.stdout.trim() : ''
        if (gitDir.startsWith('/') && !gitDir.startsWith(`${cwd}/`)) mounts.push({ path: gitDir, mode: 'ro' })
      }
      const home = sys.env('HOME')
      const outside = outsideMounts(a.files, home ?? '', o.root, o.projects)
      for (const f of outside.mounts) mounts.push({ path: f, mode: 'rw' })
      // the owner's Claude settings, read-only, into a fresh writable HOME/.claude of the container (never the whole ~/.claude)
      const mine = home ? CONTAINER_SETTINGS.filter(x => sys.run(['test', '-e', `${home}/.claude/${x}`], undefined).status === 0) : []
      for (const x of mine) mounts.push({ path: `${home}/.claude/${x}`, to: `${CONTAINER_HOME}/.claude/${x}`, mode: 'ro' })
      // behind a company proxy claude needs its certificate file: read-only at the same path, the variable passed by name
      const ca = sys.env('NODE_EXTRA_CA_CERTS')
      if (ca) mounts.push({ path: ca, mode: 'ro' })
      const name = `symcc-${(a.name.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'agent').slice(0, 40)}-${unique()}`
      const skippedNote = outside.skipped.length ? `\n\nNote: these named paths are not available in your container (a folder that holds the home folder or the project, or the project itself): ${outside.skipped.join(', ')}. Say in your report that they were skipped.` : ''
      const { argv, stdin } = inner.command(skippedNote ? { ...a, prompt: a.prompt + skippedNote } : a)
      return {
        argv: containerCommand({
          prog, image, name, root: o.root, ...(o.session ? { session: o.session } : {}), mounts, ...(cwd ? { cwd } : {}),
          tmpfs: [CONTAINER_HOME, `${CONTAINER_HOME}/.claude`], set: [`HOME=${CONTAINER_HOME}`],
          env: ca ? [...CONTAINER_ENV, 'NODE_EXTRA_CA_CERTS'] : CONTAINER_ENV, run: argv,
        }),
        ...(stdin !== undefined ? { stdin } : {}),
      }
    },
    result: inner.result,
    ...(o.check ? { check: () => o.check!(o.image) } : {}),
    /**
     * Removes containers (a killed `run` leaves its container running): this session's own, or with `all` every container of the
     * board (when this session takes over driving). It needs only a container program, not the `container` setting.
     */
    cleanup(all?: boolean) {
      if (!all && !o.session) return
      const prog = containerProgram(sys)
      const label = all ? `${CONTAINER_LABEL}=${o.root}` : `${SESSION_LABEL}=${o.session}`
      const ids = sys.run([prog, 'ps', '-aq', '--filter', `label=${label}`], undefined).stdout.split('\n').map(l => l.trim()).filter(Boolean)
      if (ids.length) sys.run([prog, 'rm', '-f', ...ids], undefined)
    },
  }
}
