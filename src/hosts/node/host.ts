// A Host (src/engine/host.ts) made of plain Node/Bun APIs, with no Claude Code at all (T-377): files are node:fs, commands
// and git are child processes, timers are setTimeout/setInterval, the environment is process.env. It has no screen
// (no panel, no band, no plan mode, no lead usage): the board is the text board, and a board update for the lead is
// kept until the CLI takes it (wakeLead 'next-turn', see leadUpdate in src/engine/app/symcc.ts) and prints it. The agents
// are external processes (src/engine/process/, with src/hosts/node/system.ts). This is the proof that src/engine/app/ and src/engine/core/ run outside Claude Code; an
// OpenCode plugin or a standalone client builds its Host the same way.
import { readFile, writeFile, mkdir, readdir, lstat, stat, realpath, access } from 'node:fs/promises'
import * as fsPromises from 'node:fs/promises'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Host, type HostFeatures, type HostFileEntry, type HostFileStat, type HostProcess, type HostProcesses, type HostRunResult, SYMCC_WORDS, etimeArgv, gitRepoRoot, holderFromPs, manifestVersion, noUi, startFromEtime, withWindowsTools } from '../../engine/engine'

/** What this host can do: no screen, and the lead is told when the CLI asks (it prints the update). */
export const NODE_FEATURES: HostFeatures = { panel: false, band: false, wakeLead: 'next-turn', planMode: false, leadUsage: false, startQueue: false }

/** The symcc folder this file ships in (where src/roles/, examples/ and .claude-plugin/plugin.json are): three folders up from src/hosts/node/. */
export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

export type NodeHostOptions = {
  /** the project folder (a git repository, or the folder to make one in) */
  root: string
  /** the workers, scouts and checkers (src/engine/process/agents.ts processAgents) */
  agents: Host['agents']
  /** this session's id; the CLI uses one fixed id, so each run takes the board over from the last one */
  sessionId?: string
  /** symcc's own folder (default: the one this file ships in) */
  pluginRoot?: string
  /** where notices and debug lines go (default: stderr; debug lines only with SYMCC_DEBUG set) */
  say?: (line: string) => void
  /** what this session has cost so far (the runner adds up its processes' costs) */
  cost?: () => number | undefined
  /** runs commands (default: runCommand); tests pass a fake one */
  runner?: Host['run']
  /** the system's name (default: this one); on 'win32' commands go through withWindowsTools, as in the OpenCode host */
  platform?: string
}

/** Runs `argv` (no shell) and answers its exit code and output; a timeout kills it (exit code 124). */
export function runCommand(argv: readonly string[], init: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<HostRunResult> {
  return new Promise(resolve => {
    const [cmd, ...args] = argv
    if (!cmd) return resolve({ exitCode: 127, stdout: '', stderr: 'no command' })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (r: HostRunResult) => void (done || ((done = true), timer && clearTimeout(timer), resolve(r)))
    // On POSIX the command leads its own process group, so a timeout stops everything it started (npm, node, workers).
    // On Windows groups work differently: the tree is stopped with taskkill.
    const posix = process.env.OS !== 'Windows_NT'
    // OpenCode's background server may have no console for these helpers to inherit.
    const child = spawn(cmd, args, { cwd: init.cwd, env: { ...process.env, ...init.env }, stdio: ['ignore', 'pipe', 'pipe'], detached: posix, windowsHide: true })
    const killAll = () => {
      try {
        if (posix && child.pid) process.kill(-child.pid, 'SIGKILL')
        else if (child.pid) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { encoding: 'utf8', windowsHide: true })
        else child.kill('SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    const timer = init.timeoutMs ? setTimeout(() => (killAll(), finish({ exitCode: 124, stdout, stderr: `${stderr}\ntimed out after ${init.timeoutMs} ms` })), init.timeoutMs) : null
    child.stdout.on('data', c => void (stdout += c.toString()))
    child.stderr.on('data', c => void (stderr += c.toString()))
    // 127 only when the command does not exist (ENOENT); another start failure is 126, so a caller can tell "not found" from "could not run"
    child.on('error', err => finish({ exitCode: (err as { code?: string }).code === 'ENOENT' ? 127 : 126, stdout, stderr: err.message }))
    child.on('close', code => finish({ exitCode: code ?? 1, stdout, stderr }))
  })
}

const kindOf = (s: { isFile(): boolean; isDirectory(): boolean }): HostFileEntry['kind'] => (s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other')

/** T-1781: the node:fs calls behind host.fs.link, rename and remove (typed here; env.d.ts declares only what the rest uses). */
const moreFs = fsPromises as unknown as {
  link(from: string, to: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  unlink(path: string): Promise<void>
}

/** host.fs over node:fs: write makes the file's folder first (as Claude Code's $.fs.write does). */
export const nodeFs: Host['fs'] = {
  read: p => readFile(p, 'utf8'),
  async write(p, text) {
    const dir = p.slice(0, p.lastIndexOf('/'))
    if (dir) await mkdir(dir, { recursive: true })
    await writeFile(p, text, 'utf8')
  },
  exists: p => access(p).then(() => true, () => false),
  async list(p) {
    const out: HostFileEntry[] = []
    for (const e of await readdir(p, { withFileTypes: true })) {
      const s = await lstat(`${p}/${e.name}`).catch(() => null)
      if (!s) continue
      const link = s.isSymbolicLink()
      const real = link ? await stat(`${p}/${e.name}`).catch(() => null) : s
      out.push({ name: e.name, kind: real ? kindOf(real) : 'other', size: s.size, mtimeMs: s.mtimeMs, isLink: link })
    }
    return out
  },
  async stat(p, options) {
    const s = await lstat(p)
    const link = s.isSymbolicLink()
    if (!options?.resolve) return { kind: link ? 'other' : kindOf(s), size: s.size, mtimeMs: s.mtimeMs, isLink: link }
    const real = await stat(p)
    const out: HostFileStat = { kind: kindOf(real), size: real.size, mtimeMs: real.mtimeMs, isLink: link, realPath: await realpath(p) }
    return out
  },
  /** T-1781: board.lock and saves with no ln, mv or rm process (see Host['fs']) */
  link: (from, to) => moreFs.link(from, to),
  rename: (from, to) => moreFs.rename(from, to),
  remove: p => moreFs.unlink(p).catch((e: { code?: string }) => {
    if (e?.code !== 'ENOENT') throw e
  }),
}

/** How the Node processes ask ps (tests swap these to make ps fail). */
export type PsRunners = {
  /** for self(), which can't wait: runs ps at once */
  runSync: (argv: readonly string[]) => { exitCode: number; stdout: string }
  /** for alive() */
  run: (argv: readonly string[]) => Promise<HostRunResult>
}

const realPs: PsRunners = {
  runSync(argv) {
    const [cmd, ...args] = argv
    const r = spawnSync(cmd ?? 'ps', args, { encoding: 'utf8', windowsHide: true })
    return { exitCode: r.status ?? 1, stdout: r.stdout ?? '' }
  },
  run: argv => runCommand(argv, { timeoutMs: 5_000 }),
}

/**
 * host.processes over Node (T-659): this process is the board lock's holder; a holder is alive while `kill -0` finds
 * its pid and ps says that process started at about the lock's `started` (else the pid was given to another program).
 * When ps can't tell, the answer is undefined and the lock's age decides.
 *
 * T-669: self()'s start time comes from ps too (the same source alive() checks against), asked once and kept. Not
 * process.uptime(): inside a Bun Worker (OpenCode runs plugins in its TUI worker) that counts from the worker's start,
 * so a live holder looked gone. When ps can't answer, self() names no holder, and the 30 s rule applies.
 */
export function nodeProcessesWith(ps: PsRunners): HostProcesses {
  let mine: HostProcess | null | undefined
  return {
    self() {
      if (mine === undefined) {
        let r: { exitCode: number; stdout: string } | undefined
        try {
          r = ps.runSync(etimeArgv(process.pid))
        } catch {
          r = undefined
        }
        const started = r && r.exitCode === 0 ? startFromEtime(r.stdout) : undefined
        mine = started === undefined ? null : { pid: process.pid, started }
      }
      return mine ?? undefined
    },
    async alive({ pid, started }) {
      if (!Number.isInteger(pid) || pid <= 1) return undefined
      try {
        process.kill(pid, 0)
      } catch (err) {
        // EPERM: it runs, as another user; anything else (ESRCH): no such process
        if ((err as { code?: string }).code !== 'EPERM') return false
      }
      // the pid runs; with no start time to compare, can't tell
      if (typeof started !== 'number' || !Number.isFinite(started)) return undefined
      // ps found no such process (it ended just now): gone; ps could not run or its line can't be read: can't tell (src/engine/host.ts)
      return holderFromPs(await ps.run(etimeArgv(pid)).catch(() => undefined), started)
    },
  }
}

/** host.processes over Node, with the real ps (see nodeProcessesWith). */
export const nodeProcesses: HostProcesses = nodeProcessesWith(realPs)

/** A timer that doesn't keep the process alive by itself (the CLI ends when its command is done). */
const loose = <T extends { unref?: () => unknown }>(t: T): T => (t.unref?.(), t)

/** host.clock over setTimeout/setInterval. */
export const nodeClock: Host['clock'] = {
  after(ms, fn) {
    const t = loose(setTimeout(fn, ms))
    return { cancel: () => clearTimeout(t) }
  },
  every(ms, fn) {
    const t = loose(setInterval(fn, ms))
    return { cancel: () => clearInterval(t) }
  },
  sleep: ms => new Promise<void>(r => void setTimeout(r, ms)),
}

/** The Host for project `o.root`, with plain Node/Bun APIs and `o.agents` (src/engine/process/agents.ts). */
export function nodeHost(o: NodeHostOptions): Host {
  const pluginRoot = o.pluginRoot ?? PLUGIN_ROOT
  const say = o.say ?? ((line: string) => void process.stderr.write(`${line}\n`))
  const id = o.sessionId ?? 'node-host'
  return {
    features: NODE_FEATURES,
    plugin: { name: 'symcc', root: pluginRoot, version: () => manifestVersion(nodeFs, pluginRoot) },
    session: {
      id: async () => id,
      repo: () => gitRepoRoot(runCommand, o.root),
      root: async () => o.root,
      usage: async () => {
        const usd = o.cost?.()
        return usd === undefined ? {} : { cost: { usd } }
      },
    },
    // The CLI prints the board update itself (leadUpdate); a send only happens on a host whose wakeLead is 'now'.
    lead: { send: async text => say(`[lead] ${text}`), usage: async () => ({}) },
    agents: o.agents,
    words: SYMCC_WORDS,
    env: async name => process.env[name],
    fs: nodeFs,
    processes: nodeProcesses,
    run: withWindowsTools(o.runner ?? runCommand, ...(o.platform === undefined ? [] : [o.platform])),
    clock: nodeClock,
    ui: {
      ...noUi,
      toast: text => say(text),
      log: text => void (process.env.SYMCC_DEBUG ? say(`[debug] ${text}`) : undefined),
    },
  }
}
