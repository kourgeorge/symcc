// T-1521: a fake Host for the container setting's start path: in-memory files, a board with `container` set, and host.run that plays
// the container program: the long `sh -c ... exec podman run ...` of an agent process waits until the test ends it (`end`), a `kill`
// ends it with 143, and `podman rm -f` is logged. Shared by src/tests/container-agents.test.ts and the host tests that run the same start path.
import { emptyBoard } from '../engine/board'
import { S } from '../engine/app/state'
import { fakeHost, type HostParts } from './fake-host'
import type { HostRunResult } from '../engine/host'

export const ROOT = '/repo'

/** An agent process that waits for its end: the program and name it runs as, its prompt and the way to end it. */
export type FakeRun = { argv: readonly string[]; name: string; prompt: string; end: (stdout: string, exitCode?: number) => void }

/** The stream-json a finished `claude -p` prints (its result line). */
export const claudeEnd = (result: string) => `{"type":"system","subtype":"init","session_id":"s"}\n{"type":"result","subtype":"success","is_error":false,"result":${JSON.stringify(result)},"total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":2}}\n`

export function containerWorld(o: { container?: string; login?: boolean; check?: string; parts?: HostParts } = {}) {
  const files = new Map<string, string>()
  files.set(`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto', ...(o.container ? { container: o.container } : {}) }))
  const runs: FakeRun[] = []
  const rm: string[] = []
  const calls: string[][] = []
  const toasts: string[] = []
  const checks: string[] = []
  const w = fakeHost({
    ...o.parts,
    session: { id: async () => 'sess', ...o.parts?.session },
    env: async n => (o.login !== false && n === 'CLAUDE_CODE_OAUTH_TOKEN' ? 'tok' : undefined),
    fs: {
      exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async (p: string) => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p: string, t: string) => void files.set(p, t),
      ...o.parts?.fs,
    },
    run: async argv => {
      calls.push([...argv])
      const args = argv.slice(1).filter(a => !a.startsWith('-'))
      const ok = (r: Partial<HostRunResult> = {}): HostRunResult => ({ exitCode: 0, stdout: '', stderr: '', ...r })
      if (argv[0] === 'mv') {
        files.set(args[1]!, files.get(args[0]!)!)
        files.delete(args[0]!)
      }
      if (argv[0] === 'ln' && !files.has(args[1]!)) files.set(args[1]!, files.get(args[0]!) ?? '')
      if (argv[0] === 'rm') for (const a of args) files.delete(a)
      if (argv[0] === 'test') return ok({ exitCode: 1 })
      if (argv[0] === 'podman' && argv[1] === 'rm') {
        rm.push(argv.at(-1)!)
        return ok()
      }
      // an agent process: sh -c SCRIPT sh PIDFILE INFILE podman run ... (it runs until the test ends it, or a kill)
      if (argv[0] === 'sh' && argv[1] === '-c' && argv[3] === 'sh' && argv[6] === 'podman') {
        files.set(argv[4]!, '4242\n')
        // T-1526: the image check (`podman run --rm -i IMAGE sh -s`) answers at once: `check` is its output (default: a good image)
        if (argv.at(-2) === 'sh' && argv.at(-1) === '-s') {
          checks.push(files.get(argv[5]!) ?? '')
          return ok({ stdout: o.check ?? 'done\n' })
        }
        const name = argv[argv.indexOf('--name') + 1]!
        return new Promise<HostRunResult>(res => {
          const run: FakeRun = { argv, name, prompt: files.get(argv[5]!) ?? '', end: (stdout, exitCode = 0) => res(ok({ stdout, exitCode })) }
          runs.push(run)
        })
      }
      if (argv[0] === 'kill') {
        const last = runs.at(-1)
        last?.end('', 143)
        return ok()
      }
      return ok({ stdout: argv[0] === 'git' ? 'main' : '' })
    },
    ui: { toast: (t: unknown) => void toasts.push(String(t)), ...o.parts?.ui },
    // the image check's 2-minute limit (IMAGE_CHECK_MS) never runs out here: only the check's own answer ends it
    clock: { sleep: async (ms: number) => void (ms >= 60_000 && (await new Promise(() => {}))), after: () => ({ cancel() {} }), every: () => ({ cancel() {} }) },
  })
  S.root = ROOT
  S.container = o.container ?? ''
  S.me = 'a'
  S.driving = true
  S.gitState = 'ok'
  S.enabledNow = true
  return { ...w, files, runs, rm, calls, toasts, checks }
}
