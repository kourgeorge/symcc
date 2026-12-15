// The sandbox around each shell command of a session's workers (./sandbox.ts), when the owner turns it on
// (symcc.safety.sandbox, serve's --sandbox on): it wraps symcc's guard of each worker agent. A command the guard lets
// run runs as the sandbox's line instead, so it can write only in the worker's own folder, /tmp and the folders the
// owner adds (and, for an errand, the folders outside the project its task names); a command the guard refuses stays
// refused, as it is. The sandbox is made at the worker's first shell command, once per agent, from what the engine
// itself holds (src/engine/app/state.ts): the folder and branch it records for the worker, and the board's repositories,
// which the folder must be a worktree of. It has a /tmp of its own that lasts until the agent's turn ends.
// A session is given these only on a machine that can sandbox: serve asks first (noSandboxHere), and tells the owner
// when it can't. Should the tool stop working later, the commands run as before and the owner is told once; where
// the worker's folder can't have a sandbox, or symcc has no record of the worker, its commands are refused. It reads
// a call in the Cursor SDK's words (a shell call, with command and workingDirectory) and hands back the SDK's kind of
// verdict (args); file writes of the edit tool pass as they are, since the guard checks them.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { S, workers, type Worker } from '../../engine/engine'
import { makeNeeded, sandboxedCommand, sandboxFor, workingTool, type NoSandbox, type Sandbox, type SandboxOptions } from './sandbox'
import { shellFolder } from './guard'
import type { SdkToolCall, SdkToolGuard, SdkToolVerdict } from './sdk'

export type WorkerSandboxesOptions = {
  /** more folders the commands may write, such as tool caches (the owner's symcc.safety.sandboxWritable) */
  write?: readonly string[]
  /** folders the commands must not read, such as the one where the agent service keeps its login */
  hide?: readonly string[]
  /** environment variables the commands don't get, such as the agent service's key */
  unset?: readonly string[]
  /** where each agent's own /tmp is made (the system's temp folder when absent) */
  tmpRoot?: string
  /** this machine can't make a sandbox (`why`): said once per session, at the command of worker `agentId` */
  onNoSandbox?: (agentId: string, why: string) => void
  /** a line for the debug log */
  log?: (line: string) => void
  /** the folder and branch the engine records for worker `agentId` (the engine's workers when absent) */
  worker?: (agentId: string) => Pick<Worker, 'worktree' | 'branch'> | undefined
  /** the repositories a worker's folder may be a worktree of (when absent, the engine's: the board's folder and the projects in its table) */
  repos?: () => readonly string[]
  /** the operating system, the PATH bwrap is looked for in, and the shell (for tests) */
  machine?: Pick<SandboxOptions, 'os' | 'path' | 'shell'>
}

export type WorkerSandboxes = {
  /** guard `guard` of worker `agentId` in folder `dir`, with its shell commands run in the worker's sandbox; `also`: more folders this worker may write (an errand's) */
  guard: (guard: SdkToolGuard, agentId: string, dir: string, also?: readonly string[]) => SdkToolGuard
  /** what a worker is told of its sandbox in its first prompt; `also` as for guard */
  note: (also?: readonly string[]) => string
  /** lets go of worker `agentId`'s sandbox, when its turn has ended: its own /tmp is removed. A later command of its gets a new one */
  release: (agentId: string) => Promise<void>
  /** lets go of every worker's sandbox: each agent's own /tmp is removed, and no command runs after it */
  close: () => Promise<void>
}

/** `text` as a sentence: with a full stop at its end. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/**
 * What a worker is told in its first prompt when its shell commands run in the sandbox, on operating system `os`:
 * bwrap gives it a /tmp of its own and ends what a command leaves running, macOS keeps /tmp closed and opens $TMPDIR
 * instead; `also`: the folders outside the project it may write too.
 */
export function sandboxText(os: string, also: readonly string[] = []): string {
  const mac = os === 'darwin'
  const temp = mac ? 'in the temp folder $TMPDIR (not in /tmp)' : 'in /tmp'
  const places = also.length ? `in your folder, ${temp} and in ${also.join(', ')}` : `in your folder and ${temp}`
  const own = mac ? '' : " That /tmp is your own: it starts empty, and what other programs keep in the machine's /tmp is not in it."
  const gone = mac ? 'a cd or a variable is' : 'a cd, a variable and a program left running in the background are'
  return `Your shell commands run in a sandbox: they can write only ${places}, and the rest of the disk is read-only to them.${own} Each command starts fresh, in your folder unless the call names another one, so ${gone} gone in the next command: chain the steps that belong together with && in one command. If a tool must write somewhere else, don't work around it: say so to the owner.`
}

/** What the owner is told when symcc.safety.sandbox is on and this machine can't sandbox the workers (`why`). */
export const noSandboxHereText = (why: string) =>
  `symcc.safety.sandbox is on, but this machine can't sandbox the workers: ${sentence(why)} Their shell commands run as before, without the sandbox; symcc's guard still checks each one.`

/** What the board says once when the sandbox tool stops working while symcc runs (`why`). */
export const noSandboxText = (why: string) =>
  `not sandboxed: ${sentence(why)} So on this machine the workers' shell commands run as before, without the sandbox; symcc's guard still checks each one.`

/** The error a worker's shell command gets when symcc can't make its sandbox (`why`). */
export const noWorkerSandboxText = (why: string) =>
  `Refused: symcc runs your shell commands in a sandbox, and can't make one for you: ${sentence(why)} So no shell command of yours can run; say so to the owner in your report.`

/** The error of a shell call whose command is no text: the sandbox can't wrap it. */
export const unreadShellText = "Refused: symcc can't read this shell command, so it can't run it in your sandbox."

/** The error of a worker's shell command after symcc let go of its sandbox. */
export const closedText = 'Refused: your sandbox is closed (your turn ended, or symcc is stopping), so no shell command runs now.'

/** Where the Cursor SDK finds its key in the environment (it reads either name in any case): not for the workers' commands. */
export const SDK_KEYS: readonly string[] = ['GROK_BUILD_API_KEY', 'CURSOR_API_KEY', 'grok_build_api_key', 'cursor_api_key']

/**
 * The command and folder a shell call runs with: the guard's change of them where it made one (the way providerGuards
 * takes it), else the call's own; undefined when the command is no text.
 */
function shellArgs(call: SdkToolCall, v: SdkToolVerdict): { command: string; workingDirectory?: string } | undefined {
  const of = (x: unknown) => (x && typeof x === 'object' ? (x as { command?: unknown; workingDirectory?: unknown }) : {})
  const asked = of(call.toolArgs)
  const to = v && 'args' in v ? of(v.args) : {}
  const command = typeof to.command === 'string' ? to.command : asked.command
  const folder = typeof to.workingDirectory === 'string' ? to.workingDirectory : asked.workingDirectory
  return typeof command === 'string' ? { command, ...(typeof folder === 'string' && folder ? { workingDirectory: folder } : {}) } : undefined
}

/**
 * Why this machine can't sandbox the workers, or nothing when it can: it has no sandbox tool (Windows, a Linux without
 * bwrap), or the tool can't start here (see checkTool). serve asks this once, before it opens a session.
 */
export async function noSandboxHere(machine: Pick<SandboxOptions, 'os' | 'path' | 'shell'> = {}): Promise<string | undefined> {
  const tool = await workingTool(machine)
  return 'why' in tool ? tool.why : undefined
}

/**
 * The repositories the engine makes its workers' worktrees in (src/engine/app/git.ts repoOf): the board's own folder, and
 * each project in its table. A worker's folder is believed to be a worktree only of one of them.
 */
const boardRepos = (): string[] => [...new Set([S.root, ...Object.values(S.projects)].filter(Boolean))]

/**
 * The workers' sandboxes of one session. Each agent's own /tmp is a private folder (mode 0700) in the system's temp
 * folder, removed when the agent's turn ends (release) and at the latest by close. The owner hears once (onNoSandbox)
 * when the machine can't make one after all.
 */
export function workerSandboxes(o: WorkerSandboxesOptions = {}): WorkerSandboxes {
  /** One agent's sandbox, as it is being made or made; `tmp`: the /tmp kept for it; `gone`: symcc let go of it. */
  type Box = { sandbox?: Promise<Sandbox | NoSandbox>; tmp?: string; gone?: boolean }
  const log = o.log ?? (() => undefined)
  const workerOf = o.worker ?? ((agentId: string) => workers.get(agentId))
  const boxes = new Map<string, Box>()
  /** the removals that still run, for close to wait on */
  const removing = new Set<Promise<void>>()
  let told = false
  let closed = false

  function remove(dir: string): Promise<void> {
    const gone: Promise<void> = rm(dir, { recursive: true, force: true })
      .catch(() => undefined)
      .finally(() => removing.delete(gone))
    removing.add(gone)
    return gone
  }

  /** The sandbox of worker `agentId` (`w`) for `box`, with its own /tmp; or why there is none. */
  async function make(box: Box, agentId: string, w: Pick<Worker, 'worktree' | 'branch'>, also: readonly string[]): Promise<Sandbox | NoSandbox> {
    let tmp: string
    try {
      // made for this user only (0700)
      tmp = await mkdtemp(join(o.tmpRoot ?? tmpdir(), 'symcc-tmp-'))
    } catch (err) {
      return { why: `symcc could not make a /tmp for the worker's commands: ${(err as Error).message}`, cause: 'folder' }
    }
    box.tmp = tmp
    const s = await sandboxFor(w.worktree, w.branch, { ...o.machine, repos: (o.repos ?? boardRepos)(), tmp, hide: o.hide ?? [], write: [...(o.write ?? []), ...also], unset: o.unset ?? [] })
    // no /tmp is kept for a sandbox that can't be made, nor for one symcc let go of while it was being made
    if ('why' in s || box.gone) {
      box.tmp = undefined
      await remove(tmp)
    }
    if ('why' in s) log(`${agentId}: no sandbox for ${w.worktree} (${s.cause}): ${s.why}`)
    else log(`${agentId}: its shell commands run in a sandbox for ${w.worktree} on ${w.branch}, its /tmp in ${tmp}`)
    return s
  }

  /** Lets go of `box`, the sandbox of `agentId`: a command that waits for it is refused, and its /tmp is removed. */
  async function letGo(agentId: string, box: Box) {
    box.gone = true
    if (boxes.get(agentId) === box) boxes.delete(agentId)
    const tmp = box.tmp
    box.tmp = undefined
    if (tmp) await remove(tmp)
  }

  return {
    guard(guard, agentId, dir, also = []) {
      return async call => {
        const v = await guard(call)
        if (call.toolName !== 'shell' || (v && 'deny' in v)) return v
        const args = shellArgs(call, v)
        if (!args) return { deny: unreadShellText }
        if (closed) return { deny: closedText }
        const w = workerOf(agentId)
        if (!w) return { deny: noWorkerSandboxText('it has no record of your folder') }
        let box = boxes.get(agentId)
        if (!box) {
          box = {}
          boxes.set(agentId, box)
          box.sandbox = make(box, agentId, w, also)
        }
        const s = await box.sandbox!
        if (box.gone) return { deny: closedText }
        if ('why' in s) {
          if (s.cause === 'folder') return { deny: noWorkerSandboxText(s.why) }
          if (!told) {
            told = true
            o.onNoSandbox?.(agentId, s.why)
          }
          return v
        }
        try {
          await makeNeeded(s)
        } catch (err) {
          return { deny: noWorkerSandboxText(`symcc could not make the folders the sandbox opens: ${(err as Error).message}`) }
        }
        const c = sandboxedCommand(s, args.command, args.workingDirectory ? shellFolder(dir, args.workingDirectory) : undefined)
        return { args: { command: c.line, workingDirectory: c.cwd } }
      }
    },
    note: (also = []) => sandboxText(o.machine?.os ?? process.platform, also),
    async release(agentId) {
      const box = boxes.get(agentId)
      if (box) await letGo(agentId, box)
    },
    async close() {
      closed = true
      await Promise.all([...boxes].map(([agentId, box]) => letGo(agentId, box)))
      await Promise.all([...removing])
    },
  }
}

/**
 * The workers' sandbox serve's command line asks for: `on` is --sandbox's value, "on" or "off" (off when absent), and
 * `writable` --sandbox-writable's, full paths joined by ":" (";" on Windows), where a leading ~ is the home folder
 * `home`. Undefined: off.
 */
export function sandboxSetting(on: string | undefined, writable: string | undefined, home: string): { write: string[] } | undefined {
  if (on === undefined || on === 'off') return undefined
  if (on !== 'on') throw new Error(`--sandbox is on or off, not ${on}`)
  const folders = (writable ?? '').split(delimiter).map(f => f.trim()).filter(Boolean)
  return { write: folders.map(f => f.replace(/^~(?=$|\/)/, () => home)) }
}
