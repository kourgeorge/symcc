// T-1521: a ProcessSystem made of a Host (src/engine/process/system.ts asks for one). A host that is not a program of its own
// (Claude Code, OpenCode, Cursor) has no spawn, no sync command and no sync environment, only host.run (waits for the end),
// host.fs, host.env and host.clock. So:
//  - an agent process is one long host.run of `sh -c 'echo $$ > pidfile; exec "$@" < stdinfile' ...`: the pid file gives the
//    pid (for the record and for a stop), the prompt goes through a file, and the output comes in one piece when it ends;
//  - the sync `run` and `env` answer from what was fetched before: `settle(fn)` runs `fn`, runs the commands it asked for
//    that were not known yet (through host.run), and runs `fn` again, until every answer is known.
import type { Host } from '../host'
import type { ProcessChild, ProcessSignal, ProcessSystem } from './system'

/** How long an agent process may run (host.run needs a limit). */
const RUN_LIMIT_MS = 24 * 3600 * 1000

/** How long a fetched command answer is used again (a start's own commands, asked a moment apart, see settle). */
const ANSWER_MS = 10_000

/** The shell script of an agent process: its pid to `$1`, its standard input from file `$2` (none when empty), then the program. */
const SCRIPT = 'echo $$ > "$1"; f=$2; shift 2; if [ -n "$f" ]; then exec "$@" < "$f"; else exec "$@" < /dev/null; fi'

/** The environment variables the runners read (fetched by `settle`'s caller with `know`). */
export const KNOWN_ENV = ['HOME', 'NODE_EXTRA_CA_CERTS']

export type HostSystem = {
  system: ProcessSystem
  /** Runs `fn` (which uses system.run and system.env), fetching what it asked for until every answer is known, and answers what the last run gave. */
  settle<T>(fn: () => T): Promise<T>
}

/** `host()` is the host to use now (a host may be a new object at every hook); `dir()` is the folder for the pid and prompt files. */
export function hostProcessSystem(host: () => Host, dir: () => string): HostSystem {
  const answers = new Map<string, { at: number; status: number | null; stdout: string }>()
  const env = new Map<string, string | undefined>()
  let missing: { argv: readonly string[]; cwd: string | undefined }[] = []
  let n = 0
  const keyOf = (argv: readonly string[], cwd: string | undefined) => JSON.stringify([cwd ?? '', argv])
  const send = (pid: number, sig: ProcessSignal) => void host().run(['kill', `-${sig.slice(3)}`, String(pid)]).catch(() => undefined)

  const spawn: ProcessSystem['spawn'] = (cmd, args, o) => {
    const id = `${Date.now().toString(36)}-${++n}`
    const pidFile = `${dir()}/${id}.pid`
    const inFile = `${dir()}/${id}.in`
    const outs: ((c: { toString(): string }) => void)[] = []
    const errs: ((c: { toString(): string }) => void)[] = []
    const closes: ((code: number | null) => void)[] = []
    const fails: ((err: Error) => void)[] = []
    const pidFns: ((pid: number) => void)[] = []
    let text: string | undefined
    let pid: number | undefined
    let want: ProcessSignal | undefined
    let done = false
    const kill = (sig?: string) => {
      const s: ProcessSignal = sig === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM'
      if (pid && !done) send(pid, s)
      else if (!pid) want = s
      return true
    }
    const child: ProcessChild = {
      get pid() {
        return pid
      },
      stdout: { on: (_e, fn) => void outs.push(fn) },
      stderr: { on: (_e, fn) => void errs.push(fn) },
      stdin: o.stdin ? { end: t => void (text = t ?? '') } : null,
      kill,
      on: ((e: 'close' | 'error', fn: never) => void (e === 'close' ? closes : fails).push(fn)) as ProcessChild['on'],
      onPid: fn => void pidFns.push(fn),
    }
    // a pid is learned from the pid file, which the shell writes first
    const watch = async () => {
      for (let i = 0; i < 100 && !done && !pid; i++) {
        const p = Number((await host().fs.read(pidFile).catch(() => '')).trim())
        if (Number.isInteger(p) && p > 1) {
          pid = p
          pidFns.forEach(f => f(p))
          if (want) send(p, want)
          return
        }
        await host().clock.sleep(100)
      }
    }
    void Promise.resolve().then(async () => {
      try {
        const h = host()
        await h.run(['mkdir', '-p', dir()])
        if (o.stdin) await h.fs.write(inFile, text ?? '')
        void watch()
        const r = await h.run(['sh', '-c', SCRIPT, 'sh', pidFile, o.stdin ? inFile : '', cmd, ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.env ? { env: o.env } : {}), timeoutMs: RUN_LIMIT_MS })
        done = true
        void h.run(['rm', '-f', pidFile, inFile]).catch(() => undefined)
        if (r.stdout) outs.forEach(f => f(r.stdout))
        if (r.stderr) errs.forEach(f => f(r.stderr))
        closes.forEach(f => f(r.exitCode))
      } catch (e) {
        done = true
        fails.forEach(f => f(e instanceof Error ? e : new Error(String(e))))
      }
    })
    return child
  }

  const system: ProcessSystem = {
    spawn,
    signalGroup: (pid, sig) => send(pid, sig),
    // no sync look at processes: a recorded process is never counted as alive (a leftover's container is removed by label instead)
    alive: () => false,
    run(argv, cwd) {
      const a = answers.get(keyOf(argv, cwd))
      if (a && Date.now() - a.at < ANSWER_MS) return { status: a.status, stdout: a.stdout }
      missing.push({ argv, cwd })
      return { status: null, stdout: '' }
    },
    env: name => env.get(name),
    sleep: ms => host().clock.sleep(ms),
  }

  return {
    system,
    async settle<T>(fn: () => T): Promise<T> {
      for (const name of KNOWN_ENV) if (!env.has(name)) env.set(name, await host().env(name).catch(() => undefined))
      for (let round = 0; round < 5; round++) {
        missing = []
        const r = fn()
        if (!missing.length) return r
        for (const m of missing) {
          const got = await host().run(m.argv, { ...(m.cwd ? { cwd: m.cwd } : {}), timeoutMs: 30_000 }).catch(() => undefined)
          answers.set(keyOf(m.argv, m.cwd), { at: Date.now(), status: got ? got.exitCode : null, stdout: got?.stdout ?? '' })
        }
      }
      missing = []
      return fn()
    },
  }
}
