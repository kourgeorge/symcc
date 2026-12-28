// host.agents as external processes (T-377, shared since T-474): each worker, scout or checker is one process started
// in its folder with its prompt, listed while it runs, and stopped by ending its process group. What the process is
// comes from an AgentRunner: claudeRunner (./claude-runner.ts) runs `claude -p --output-format stream-json` and reads the
// answer, tokens and cost from its last "result" line. Another CLI agent (e.g. `codex exec --json`) is one more
// AgentRunner: its command and its result reader. No Node, Claude Code or OpenCode import: the program it runs in
// hands it a ProcessSystem (./system.ts), e.g. src/hosts/node/system.ts.
import type { Host, HostAgent, HostAgentStart } from '../host'
import type { AgentRunEnd } from '../app/symcc'
import { basePromptFor, withoutSymccTools } from '../core/prompts'
import { scoutWithoutSymccTools } from '../core/scouts'
import { SYMCC_WORDS, setupError } from '../host'
import { DEFAULT_NAME } from '../name'
import type { ProcessChild, ProcessSignal, ProcessSystem } from './system'
import { recordEditor, taskInName, type ProcessEntry, type ProcessRecord } from './record'

/**
 * The prompt agent `a` is run with: its base prompt (WORKER_BASE for a worker, SCOUT_BASE for a scout or checker, in
 * symcc's own words, as this host names its tools), then its task's prompt. Claude Code gives the base as the agent
 * type's prompt instead; a process has no agent type, so the base goes in front. A process agent has none of symcc's
 * tools (its permissions are the runner's, e.g. claudePermissions), so neither part names them (T-474): no ask_owner (it
 * writes its question in its report), no board or stats tools, and the web only when its role gives it web tools.
 */
export const withBasePrompt = (a: Pick<HostAgentStart, 'kind' | 'prompt' | 'tools' | 'prose'>): string => {
  const tool = (t: string) => SYMCC_WORDS.tool(DEFAULT_NAME, t)
  const web = a.tools?.includes('web') === true
  const base = basePromptFor(a.kind, DEFAULT_NAME, tool, { symccTools: false, web, prose: a.prose === true })
  const prompt = withoutSymccTools(a.prompt, tool)
  return `${base}\n\n${a.kind === 'worker' ? prompt : scoutWithoutSymccTools(prompt, web)}`
}

/** What a finished agent process gave: its output, exit code, and whether symcc ended it (stop). */
export type ProcessOutput = { stdout: string; stderr: string; exitCode: number; killed: boolean }

/** How a run ended, in symcc's words, plus what the agent's own permission rules refused (for the log). */
export type RunnerEnd = AgentRunEnd & { denied?: string[] }

/** One kind of agent process: the command for an agent, and how to read its end from its output. */
export interface AgentRunner {
  /** a short name, used in the agents' ids */
  name: string
  /** the command that runs agent `a` in its folder (a.cwd); `stdin`, when given, is written to it and closed */
  command(a: HostAgentStart): { argv: string[]; stdin?: string; env?: Record<string, string> }
  /** how the run ended, from the process's output */
  result(out: ProcessOutput): RunnerEnd
  /**
   * T-656, only a runner that can continue a finished agent: the session a run's output names (`session`), and the
   * command that gives that session one more turn with `text` (`followUp`), in agent `a`'s folder. Without them the
   * agents have no followUp, so the prompts ask for org-mem suggestions at the end of the report instead.
   */
  session?(out: ProcessOutput): string | undefined
  followUp?(session: string, text: string, a: HostAgentStart): { argv: string[]; stdin?: string; env?: Record<string, string> }
  /** T-2112: followUp's turn may only read (see Host['agents'].followUpReadsOnly) */
  followUpReadsOnly?: boolean
  /** T-1515: removes what a stopped or killed process leaves behind (containerRunner: its containers); called after stopAll (this session's own) and, with `all`, when this session takes over driving (every container of the board) */
  cleanup?(all?: boolean): void
  /** T-1526: before a start: a message when nothing may start (containerRunner: the image can't be used), else undefined */
  check?(): Promise<string | undefined>
  /** T-1543: the session label its containers carry (see Host['agents'].containerSession) */
  containerSession?: string
}

/** The agents processAgents keeps: Host['agents'], plus what a host waits on. */
export type ProcessAgents = Host['agents'] & {
  /** how many agent processes run now */
  running: () => number
  /** what the finished runs cost together (US dollars), when any said */
  cost: () => number | undefined
  /**
   * Ends every agent process still running (and what it started), and waits until they are gone (after `graceMs` they
   * are killed outright) and the record says so, so none keeps editing its folder after the host has quit.
   */
  stopAll: (graceMs?: number) => Promise<void>
  /** see Host['agents'].stopLeftovers: the recorded processes this copy didn't start */
  stopLeftovers: () => Promise<string[]>
}

export type ProcessAgentsOptions = {
  system: ProcessSystem
  /** where the running processes are recorded (see ./record.ts); none: nothing is recorded, and no leftover is found */
  record?: ProcessRecord
  /** how long a leftover process gets to end after SIGTERM before it is killed outright */
  leftoverGraceMs?: number
}

/** host.agents over `runner`'s processes; `onEnd` is called once per run when its process has ended. */
export function processAgents(runner: AgentRunner, onEnd: (agentId: string, end: RunnerEnd) => void, o: ProcessAgentsOptions): ProcessAgents {
  const sys = o.system
  // `start`: what it was started with, and `session`: what its last run's output named (both for a follow-up, T-656)
  type Run = { agent: HostAgent; child: ProcessChild; killed: boolean; closed: Promise<void>; start: HostAgentStart; session?: string }
  const runs = new Map<string, Run>()
  let tookOver = false
  const rec = o.record ? recordEditor(o.record) : undefined
  const note = (fn: (entries: ProcessEntry[]) => ProcessEntry[]) => rec?.edit(e => ({ entries: fn(e), out: undefined })).catch(() => undefined)
  let n = 0
  let cost: number | undefined
  // Each agent runs in its own process group, so a stop ends what it started too (e.g. a shell's commands).
  const signal = (r: Run, sig: ProcessSignal) => {
    try {
      if (r.child.pid) sys.signalGroup(r.child.pid, sig)
      else r.child.kill(sig)
    } catch {
      r.child.kill(sig)
    }
  }
  const stop = (r: Run) => {
    if (r.agent.status !== 'running') return
    r.killed = true
    signal(r, 'SIGTERM')
  }
  return {
    ...(runner.containerSession ? { containerSession: runner.containerSession } : {}),
    async spawn(a) {
      const problem = await runner.check?.()
      if (problem) throw setupError(problem)
      const { argv, stdin, env } = runner.command({ ...a, prompt: withBasePrompt(a) })
      const id = `${runner.name}-${++n}-${Date.now().toString(36)}`
      launch(id, a, argv, stdin, env)
      return { agentId: id }
    },
    list: async () => [...runs.values()].map(r => r.agent),
    // A process started with -p takes no more messages: symcc cannot message a running agent (callers fall back).
    send: async () => {
      throw new Error('this runner takes no messages to a running agent')
    },
    // T-656: a finished agent whose runner names its session gets one more run of that session, under the same id
    ...(runner.followUp && runner.session
      ? {
          async followUp(agentId: string, text: string) {
            const r = runs.get(agentId)
            if (!r || r.agent.status !== 'completed' || !r.session) throw new Error(`${agentId} is no finished agent with a session`)
            const { argv, stdin, env } = runner.followUp!(r.session, text, r.start)
            launch(agentId, r.start, argv, stdin, env)
          },
          ...(runner.followUpReadsOnly ? { followUpReadsOnly: true } : {}),
        }
      : {}),
    async stop(agentId) {
      const r = runs.get(agentId)
      if (r) stop(r)
    },
    running: () => [...runs.values()].filter(r => r.agent.status === 'running').length,
    cost: () => cost,
    async stopAll(graceMs = 5000) {
      const live = [...runs.values()].filter(r => r.agent.status === 'running' || r.killed)
      for (const r of live) stop(r)
      // the group is ended outright after the grace time, and also when its leader closed early (its children may live on)
      await Promise.all(
        live.map(async r => {
          await Promise.race([r.closed, sys.sleep(graceMs)])
          signal(r, 'SIGKILL')
          await Promise.race([r.closed, sys.sleep(1000)])
        }),
      )
      await rec?.idle()
      runner.cleanup?.()
    },
    async stopLeftovers() {
      // T-1532: the first look for leftovers is the take-over: the old driver's containers go too (later looks leave other sessions' alone)
      if (!tookOver) {
        tookOver = true
        runner.cleanup?.(true)
      }
      if (!rec) return []
      const grace = o.leftoverGraceMs ?? 3000
      return rec
        .edit(async entries => {
          const mine = entries.filter(e => runs.has(e.agent))
          const theirs = entries.filter(e => !runs.has(e.agent) && sys.alive(e.pid, e.command, e.started))
          const send = (e: ProcessEntry, sig: ProcessSignal) => {
            try {
              sys.signalGroup(e.pid, sig)
            } catch {
              // the group is gone already
            }
          }
          for (const e of theirs) send(e, 'SIGTERM')
          for (let waited = 0; waited < grace && theirs.some(e => sys.alive(e.pid, e.command, e.started)); waited += 100) await sys.sleep(100)
          for (const e of theirs) if (sys.alive(e.pid, e.command, e.started)) send(e, 'SIGKILL')
          // the dead entries, and the ones just stopped, are dropped; this copy's own stay
          return { entries: mine, out: theirs.map(e => e.agent) }
        })
        .catch(() => [] as string[])
    },
  }

  /** Runs `argv` as agent `id`'s process (started as `a`), recorded while it runs; its end goes to `onEnd` once. */
  function launch(id: string, a: HostAgentStart, argv: string[], stdin?: string, env?: Record<string, string>) {
    const [cmd, ...args] = argv
    if (!cmd) throw new Error(`${runner.name}: no command for ${a.name}`)
    const child = sys.spawn(cmd, args, { ...(a.cwd ? { cwd: a.cwd } : {}), ...(env ? { env } : {}), stdin: stdin !== undefined })
    const closed = new Promise<void>(res => {
      child.on('close', () => res())
      child.on('error', () => res())
    })
    const run: Run = { agent: { id, kind: a.kind === 'worker' ? 'worker' : 'scout', status: 'running', name: a.name, description: a.description }, child, killed: false, closed, start: a }
    runs.set(id, run)
    const record = (pid: number) => {
      const task = taskInName(a.name)
      const entry: ProcessEntry = { pid, agent: id, ...(task ? { task } : {}), ...(a.cwd ? { folder: a.cwd } : {}), started: new Date().toISOString(), command: cmd }
      void note(e => [...e.filter(x => x.pid !== pid), entry])
    }
    if (child.pid) record(child.pid)
    // T-1521: a child started through host.run learns its pid a little later; an ended run is not recorded
    else child.onPid?.(pid => (run.agent.status === 'running' ? record(pid) : undefined))
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', c => void (stdout += c.toString()))
    child.stderr.on('data', c => void (stderr += c.toString()))
    let ended = false
    const end = (exitCode: number, why = '') => {
      if (ended) return
      ended = true
      run.agent = { ...run.agent, status: run.killed ? 'killed' : exitCode === 0 ? 'completed' : 'failed' }
      void note(e => e.filter(x => x.agent !== id))
      const out = { stdout, stderr: stderr + why, exitCode, killed: run.killed }
      const r = runner.result(out)
      run.session = runner.session?.(out)
      if (r.cost !== undefined) cost = (cost ?? 0) + r.cost
      onEnd(id, r)
    }
    child.on('error', err => end(127, err.message))
    child.on('close', code => end(code ?? 1))
    if (stdin !== undefined) child.stdin?.end(stdin)
  }
}
