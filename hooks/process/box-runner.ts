// T-1515: agents in containers. boxRunner wraps claudeRunner's command in `podman run` (or `docker run`): each worker,
// checker and scout is its own container of one image, which sees only its own folder (a scout: the project, read-only),
// the repo's .git (read-only) and an errand's outside folders. The box is the boundary, so inside it every tool is
// allowed (claudeRunner's `boxed`) and the merge-time scope check stays. The AgentRunner shape is the same, so stopping,
// .symcc/processes.json and result reading don't change. No Node import: it only builds a command line.
import type { HostAgentStart } from '../host'
import type { AgentRunner } from './agents'
import { claudeRunner } from './claude-runner'
import type { ProcessSystem } from './system'

/** The label every box of the board at `root` carries, so they can be found and removed. */
export const BOX_LABEL = 'symcc.root'

/** The login a box gets, by name only: the value comes from the host's environment and never shows on a command line. */
export const BOX_ENV = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY']

/** Fixed limits of one box. */
export const BOX_LIMITS = ['--cpus', '2', '--memory', '4g', '--pids-limit', '1024']

export type BoxRunnerOptions = {
  /** the image every agent runs in */
  image: string
  /** the project's top folder: the label's value */
  root: string
  model?: string
  /** a short unique word for a container's name (default: the time and a count) */
  unique?: () => string
}

const dirOf = (p: string) => (p.lastIndexOf('/') > 0 ? p.slice(0, p.lastIndexOf('/')) : '/')

/** Which container program runs the boxes: podman when it runs, else docker. */
export function boxProgram(sys: Pick<ProcessSystem, 'run'>): string {
  return sys.run(['podman', '--version'], undefined).status === 0 ? 'podman' : 'docker'
}

/** The folders an errand may write outside its own: the absolute names in its files (a file: its folder). */
function outsideFolders(files: readonly string[] | undefined): string[] {
  const out = (files ?? []).filter(f => f.startsWith('/')).map(f => (f.endsWith('/') ? f.replace(/\/+$/, '') : dirOf(f)))
  return [...new Set(out)].filter(f => f !== '')
}

/** Agents as `claude -p` processes inside containers of `o.image`. */
export function boxRunner(sys: Pick<ProcessSystem, 'run' | 'env'>, o: BoxRunnerOptions): AgentRunner {
  const inner = claudeRunner(sys, { bin: 'claude', ...(o.model ? { model: o.model } : {}), boxed: true })
  let n = 0
  const unique = o.unique ?? (() => `${Date.now().toString(36)}${++n}`)
  const label = `${BOX_LABEL}=${o.root}`
  return {
    name: 'box',
    command(a: HostAgentStart) {
      const prog = boxProgram(sys)
      const cwd = a.cwd
      const mounts: string[] = []
      const mount = (path: string, mode: 'rw' | 'ro') => {
        const v = `${path}:${path}${mode === 'ro' ? ':ro' : ''}`
        if (!mounts.includes(v)) mounts.push('-v', v)
      }
      if (cwd) {
        // a scout reads the project and edits nothing; a worker and a checker (its scratch folder) write in their own folder
        mount(cwd, a.kind === 'scout' ? 'ro' : 'rw')
        // the repo's .git (a worktree's is elsewhere), read-only; inside the folder it already is the folder's own
        const git = sys.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd)
        const gitDir = git.status === 0 ? git.stdout.trim() : ''
        if (gitDir.startsWith('/') && !gitDir.startsWith(`${cwd}/`)) mount(gitDir, 'ro')
      }
      for (const f of outsideFolders(a.files)) mount(f, 'rw')
      const name = `symcc-${(a.name.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'agent').slice(0, 40)}-${unique()}`
      const { argv, stdin } = inner.command(a)
      return {
        argv: [prog, 'run', '--rm', '-i', '--init', '--name', name, '--label', label, ...mounts, ...(cwd ? ['-w', cwd] : []), ...BOX_ENV.flatMap(e => ['-e', e]), ...BOX_LIMITS, o.image, ...argv],
        ...(stdin !== undefined ? { stdin } : {}),
      }
    },
    result: inner.result,
    /** Removes every container of this board (a killed `run` leaves its container running). */
    cleanup() {
      const prog = boxProgram(sys)
      const ids = sys.run([prog, 'ps', '-aq', '--filter', `label=${label}`], undefined).stdout.split('\n').map(l => l.trim()).filter(Boolean)
      if (ids.length) sys.run([prog, 'rm', '-f', ...ids], undefined)
    },
  }
}
