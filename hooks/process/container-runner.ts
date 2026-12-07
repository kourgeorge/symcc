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
  /** the folders to mount at their own path */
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
  return [c.prog, 'run', '--rm', '-i', '--init', '--name', c.name, '--label', `${CONTAINER_LABEL}=${c.root}`, ...tmpfs, ...mounts, ...(c.cwd ? ['-w', c.cwd] : []), ...(c.set ?? []).flatMap(e => ['-e', e]), ...(c.env ?? CONTAINER_ENV).flatMap(e => ['-e', e]), ...CONTAINER_LIMITS, c.image, ...c.run]
}

export type ContainerRunnerOptions = {
  /** the image every agent runs in */
  image: string
  /** the project's top folder: the label's value */
  root: string
  model?: string
  /** a short unique word for a container's name (default: the time and a count) */
  unique?: () => string
}

const dirOf = (p: string) => (p.lastIndexOf('/') > 0 ? p.slice(0, p.lastIndexOf('/')) : '/')

/** Which container program runs the containers: podman when it runs, else docker. */
export function containerProgram(sys: Pick<ProcessSystem, 'run'>): string {
  return sys.run(['podman', '--version'], undefined).status === 0 ? 'podman' : 'docker'
}

/** The folders an errand may write outside its own: the absolute names in its files (a file: its folder). */
function outsideFolders(files: readonly string[] | undefined): string[] {
  const out = (files ?? []).filter(f => f.startsWith('/')).map(f => (f.endsWith('/') ? f.replace(/\/+$/, '') : dirOf(f)))
  return [...new Set(out)].filter(f => f !== '')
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
      for (const f of outsideFolders(a.files)) mounts.push({ path: f, mode: 'rw' })
      // the owner's Claude settings, read-only, into a fresh writable HOME/.claude of the container (never the whole ~/.claude)
      const home = sys.env('HOME')
      const mine = home ? CONTAINER_SETTINGS.filter(x => sys.run(['test', '-e', `${home}/.claude/${x}`], undefined).status === 0) : []
      for (const x of mine) mounts.push({ path: `${home}/.claude/${x}`, to: `${CONTAINER_HOME}/.claude/${x}`, mode: 'ro' })
      // behind a company proxy claude needs its certificate file: read-only at the same path, the variable passed by name
      const ca = sys.env('NODE_EXTRA_CA_CERTS')
      if (ca) mounts.push({ path: ca, mode: 'ro' })
      const name = `symcc-${(a.name.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'agent').slice(0, 40)}-${unique()}`
      const { argv, stdin } = inner.command(a)
      return {
        argv: containerCommand({
          prog, image, name, root: o.root, mounts, ...(cwd ? { cwd } : {}),
          tmpfs: [CONTAINER_HOME, `${CONTAINER_HOME}/.claude`], set: [`HOME=${CONTAINER_HOME}`],
          env: ca ? [...CONTAINER_ENV, 'NODE_EXTRA_CA_CERTS'] : CONTAINER_ENV, run: argv,
        }),
        ...(stdin !== undefined ? { stdin } : {}),
      }
    },
    result: inner.result,
    /** Removes every container of this board (a killed `run` leaves its container running). */
    cleanup() {
      const prog = containerProgram(sys)
      const ids = sys.run([prog, 'ps', '-aq', '--filter', `label=${CONTAINER_LABEL}=${o.root}`], undefined).stdout.split('\n').map(l => l.trim()).filter(Boolean)
      if (ids.length) sys.run([prog, 'rm', '-f', ...ids], undefined)
    },
  }
}
