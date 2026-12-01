// host.agents as Cursor SDK local agents (or GitHub Copilot's, through the same Sdk): each worker, scout or checker is
// one agent in its folder, given its base prompt and its task's prompt as one turn. Unlike a `claude -p` process (hooks/process/agents.ts) a running agent
// takes messages (send: the SDK's steer, e.g. "wrap up"), and symcc's own tools are served to it from this process
// (the workers' ask_owner; the scouts' board, stats and scouts), so its prompt names them as Claude Code's does.
import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'
import type { Host, HostAgent, HostAgentStart } from '../../hooks/host'
import { SYMCC_WORDS } from '../../hooks/host'
import type { AgentRunEnd } from '../../hooks/app/symcc'
import { basePromptFor } from '../../hooks/core/prompts'
import { ASK_TOOL_DEF } from '../../hooks/app/ask'
import { TOOLS } from '../../hooks/app/tools'
import { SCOUT_BOARD_TOOLS, SCOUT_LIST_TOOL } from '../../hooks/core/scouts'
import { addTokens, cleanTokens } from '../../hooks/core/runs'
import { S, workers } from '../../hooks/app/state'
import type { Sdk, SdkAgent, SdkRun, SdkRunResult, SdkStep, SdkTool, SdkToolGuard } from './sdk'
import { RETRY_DELAYS_MS, pause, resumeText, retryingText, serviceError, serviceErrorText } from './retry'
import { listSkills, type Skill } from './skills'
import type { WorkerSandboxes } from './sandboxes'

/** How many more turns a worker gets to undo its files outside its task before it hands back. */
export const HAND_BACK_TURNS = 2

/** A tool's definition as symcc lists it (TOOLS, ASK_TOOL_DEF). */
export type ToolDef = { name: string; description: string; inputSchema: unknown }

/** symcc's tools an agent of `kind` gets: a worker asks the owner; a scout or checker reads the board (a scout also lists the scouts). */
export function agentToolDefs(kind: HostAgentStart['kind']): ToolDef[] {
  if (kind === 'worker') return [ASK_TOOL_DEF()]
  const names = kind === 'scout' ? [...SCOUT_BOARD_TOOLS, SCOUT_LIST_TOOL] : [...SCOUT_BOARD_TOOLS]
  return TOOLS().filter(t => names.includes(t.name))
}

/** The SDK tools agent `a` may not use: no subagents; the web only when its role gives it web tools; a scout or checker never edits. */
export function disallowedFor(a: Pick<HostAgentStart, 'kind' | 'tools'>): string[] {
  const web = a.tools?.includes('web') ? [] : ['webSearch', 'webFetch']
  const edits = a.kind === 'worker' ? [] : ['edit', 'delete', 'applyAgentDiff']
  return ['task', 'generateImage', ...web, ...edits]
}

/**
 * The only built-in SDK tools agent `a` gets, so the ones made for Cursor's own chat (SwitchMode, SendToCall, CreateGoal,
 * ConnectScm) and any the service adds later stay away from symcc's agents: files, search, the shell and its todos, MCP
 * (symcc's own tools come through it), edits for a worker, and the web when its role gives it web tools. A worker gets
 * no delete tool: the SDK asks symcc's guard before each write but not before a delete, so a worker deletes with rm in
 * its shell, which is checked.
 */
export function allowedFor(a: Pick<HostAgentStart, 'kind' | 'tools'>): string[] {
  const edits = a.kind === 'worker' ? ['edit'] : []
  const web = a.tools?.includes('web') ? ['webSearch', 'webFetch'] : []
  return ['read', 'grep', 'glob', 'ls', 'semSearch', 'readLints', 'shell', 'await', 'readTodos', 'updateTodos', 'mcp', ...edits, ...web]
}

/** The prompt agent `a` runs with: its base prompt in symcc's words, naming its tools, then its task's prompt. */
export const withCursorPrompt = (a: Pick<HostAgentStart, 'kind' | 'prompt' | 'tools' | 'prose'>): string => {
  const tool = (t: string) => SYMCC_WORDS.tool(S.N.name, t)
  const base = basePromptFor(a.kind, S.N.name, tool, { symccTools: true, web: a.tools?.includes('web') === true, prose: a.prose === true })
  return `${base}\n\n${a.prompt}`
}

/**
 * What a worker is told of its role's skills `names`, found among `skills` by name or folder: each one's SKILL.md to read,
 * then the ones not found. Its agent loads no skills of its own (no settingSources: the user's would bring their hooks).
 */
export function roleSkillsText(names: readonly string[], skills: readonly Skill[]): string {
  const of = (n: string) => skills.find(s => s.name === n || basename(dirname(s.path)) === n)
  const found = names.flatMap(n => of(n) ?? [])
  const missing = names.filter(n => !of(n))
  return [
    ...(found.length ? ["Your role's skills: read each one's SKILL.md before you start, and follow it.", ...found.map(s => `- ${s.name}: ${s.path}`)] : []),
    ...(missing.length ? [`Your role's skills not found on this machine: ${missing.join(', ')}.`] : []),
  ].join('\n')
}

/** The folders outside the project worker `a` may write: an errand's, which its start names as full paths (a change task's files are relative to its folder). */
export const outsideFolders = (a: Pick<HostAgentStart, 'files'>): string[] => (a.files ?? []).filter(f => f.startsWith('/'))

/** Role models in Claude Code's words mean "symcc's default" here; any other name is a model id of the SDK's. */
const CLAUDE_MODEL_WORDS = /^(opus|sonnet|haiku|inherit|default)$/i

/** How a run of `who`'s agent ended, in symcc's words. */
export function runEnd(r: SdkRunResult, killed: boolean, who = 'Cursor'): AgentRunEnd {
  const u = r.usage
  // the SDKs count the cache reads and writes inside inputTokens; symcc's input is the rest, as Claude Code's is
  const input = u?.inputTokens === undefined ? undefined : Math.max(0, u.inputTokens - (u.cacheReadTokens ?? 0) - (u.cacheWriteTokens ?? 0))
  const tokens = u ? cleanTokens({ input, output: u.outputTokens, cache_read: u.cacheReadTokens, cache_write: u.cacheWriteTokens }) : undefined
  if (killed || r.status === 'cancelled') return { answer: r.result ?? '', end: { reason: 'aborted' }, isAborted: true, tokens }
  if (r.status === 'finished') return { answer: r.result ?? '', end: { reason: 'answer' }, isAborted: false, tokens }
  const why = r.error === undefined ? '' : `: ${typeof r.error === 'string' ? r.error : JSON.stringify(r.error)}`.slice(0, 500)
  return { answer: r.result || `the ${who} agent run ended with status ${r.status}${why}`, end: { reason: 'error' }, isAborted: false, tokens }
}

export type SdkAgentsOptions = {
  sdk: Sdk
  /** the model for an agent whose role names none (or names a Claude Code model word) */
  model: string
  /** a run of agent `agentId` ended (once per run: its first run, and each follow-up) */
  onEnd: (agentId: string, end: AgentRunEnd) => void
  /** agent `agentId` called symcc's tool `tool`; answers the text it gets back */
  onTool: (agentId: string, tool: string, input: Record<string, unknown>) => Promise<string>
  /** symcc's guard for agent `agentId` in folder `dir`, when the SDK can check a call before it runs (Sdk.guard) */
  guard?: (agentId: string, dir: string) => SdkToolGuard
  /** false: the agents get no allow list (allowedFor), only the deny list, as symcc 0.6.8 and earlier did (serve's --tool-list off) */
  toolList?: boolean
  /** symcc.safety.sandbox: each worker's shell commands run in its sandbox (./sandboxes.ts), and its first prompt says so; the lead, scouts and checkers are left as they are */
  sandbox?: WorkerSandboxes
  /** each step of agent `agentId`'s turns as it happens */
  onStep?: (agentId: string, s: SdkStep) => void
  /**
   * What worker `agentId` is told when its turn ends with an answer and its folder holds changes outside its task's
   * files (the merge refuses the whole try on them), or nothing. symcc's guard refuses an edit outside them before it
   * runs, but a file changed through the shell is only seen here, when the turn ends.
   */
  handBack?: (agentId: string) => Promise<string | undefined>
  /** how long to wait before each new try of a run the agent service cut off */
  retryDelaysMs?: readonly number[]
  /** the user's home, whose skill folders a role's skills are also looked for in (default: the system's) */
  home?: string
  /** a line for the debug log */
  log?: (line: string) => void
}

/** The agents sdkAgents keeps: Host['agents'], plus what the session waits on. */
export type SdkAgents = Host['agents'] & {
  /** how many runs go on now */
  running: () => number
  /** ends every run (they end as aborted) and lets go of every agent, and of the workers' sandboxes */
  stopAll: (graceMs?: number) => Promise<void>
}

export function sdkAgents(o: SdkAgentsOptions): SdkAgents {
  type Entry = { agent: HostAgent; start: HostAgentStart; sdk?: SdkAgent; run?: SdkRun; killed: boolean; ended: Promise<void>; wake?: () => void }
  const entries = new Map<string, Entry>()
  const log = o.log ?? (() => undefined)
  let n = 0

  const tools = (agentId: string, kind: HostAgentStart['kind']): Record<string, SdkTool> =>
    Object.fromEntries(
      agentToolDefs(kind).map(d => [
        d.name,
        { description: d.description, inputSchema: d.inputSchema as Record<string, unknown>, execute: (input: Record<string, unknown>) => o.onTool(agentId, d.name, input) },
      ]),
    )

  /** One run of `e` with `text`, sent on from where it stopped when the agent service cut it off. */
  async function run(id: string, e: Entry, text: string, mode?: 'agent' | 'plan'): Promise<AgentRunEnd> {
    const delays = o.retryDelaysMs ?? RETRY_DELAYS_MS
    let spent: AgentRunEnd['tokens']
    for (let n = 0, message = text; ; n++) {
      let end: AgentRunEnd
      let why: string | undefined
      try {
        e.run = await e.sdk!.send(message, { ...(mode ? { mode } : {}), ...(n ? { force: true } : {}), ...(o.onStep ? { onStep: (s: SdkStep) => o.onStep!(id, s) } : {}) })
        if (e.killed) await e.run.cancel().catch(() => undefined)
        const r = await e.run.wait()
        end = runEnd(r, e.killed, o.sdk.name)
        why = e.killed ? undefined : serviceError(r)
      } catch (err) {
        end = e.killed ? runEnd({ status: 'cancelled' }, true) : { answer: `the ${o.sdk.name} agent could not run: ${(err as Error).message}`.slice(0, 800), end: { reason: 'error' }, isAborted: false, tokens: undefined }
        why = e.killed ? undefined : serviceErrorText((err as Error).message)
      }
      e.run = undefined
      spent = end.tokens ? addTokens(spent, end.tokens) : spent
      if (!why || n >= delays.length) return { ...end, tokens: spent }
      const ms = delays[n]!
      log(`${id}: the service cut its run off (${why}); trying again in ${ms} ms`)
      o.onStep?.(id, { kind: 'status', text: retryingText(why, ms, n + 1, delays.length) })
      const wait = pause(ms)
      e.wake = wait.wake
      await wait.done
      e.wake = undefined
      if (e.killed) return { ...runEnd({ status: 'cancelled' }, true), tokens: spent }
      message = resumeText(why)
    }
  }

  /** Runs one turn of `e` with `text`, in `mode` when one is given (else in the mode of its turn before; a new agent's is agent); its end goes to onEnd once. */
  async function turn(id: string, e: Entry, text: string, mode?: 'agent' | 'plan') {
    e.agent = { ...e.agent, status: 'running' }
    let done!: () => void
    e.ended = new Promise<void>(r => (done = r))
    let end = await run(id, e, text, mode)
    // the merge refuses a worker's whole try when it changed files outside its task: it gets a turn or two to undo them
    for (let n = 0; o.handBack && e.start.kind === 'worker' && mode !== 'plan' && !e.killed && end.end.reason === 'answer' && n < HAND_BACK_TURNS; n++) {
      const say = await o.handBack(id).catch(err => void log(`${id}: couldn't check its files: ${(err as Error).message}`))
      if (!say) break
      log(`${id}: changed files outside its task; asking it to undo them`)
      o.onStep?.(id, { kind: 'status', text: 'checking: files outside the task; symcc asks the worker to undo them' })
      const again = await run(id, e, say, mode)
      const tokens = end.tokens || again.tokens ? addTokens(end.tokens, again.tokens) : undefined
      end = again.isAborted ? { ...again, tokens } : { ...end, tokens }
    }
    e.agent = { ...e.agent, status: end.isAborted ? 'killed' : end.end.reason === 'answer' ? 'completed' : 'failed' }
    done()
    log(`${id} ended: ${e.agent.status}`)
    // a worker's sandbox goes with its turn (its own /tmp is removed); what follows does not wait for that
    if (e.start.kind === 'worker') void o.sandbox?.release(id)
    try {
      o.onEnd(id, end)
    } catch (err) {
      log(`${id}: onEnd threw ${(err as Error).message}`)
    }
  }

  return {
    async spawn(a) {
      const id = `${o.sdk.name.toLowerCase()}-${++n}-${Date.now().toString(36)}`
      const e: Entry = { agent: { id, kind: a.kind === 'worker' ? 'worker' : 'scout', status: 'pending', name: a.name, description: a.description }, start: a, killed: false, ended: Promise.resolve() }
      const model = a.model && !CLAUDE_MODEL_WORDS.test(a.model) ? a.model : o.model
      const cwd = a.cwd ?? S.root
      const runtime = o.sdk.runtimeOf?.(model)
      const unboxed = a.kind === 'worker' && !!o.sandbox && runtime?.sandboxed === false
      const sandbox = a.kind === 'worker' && !unboxed ? o.sandbox : undefined
      const checked = o.guard?.(id, cwd)
      const guard = sandbox ? sandbox.guard(checked ?? (async () => undefined), id, cwd, outsideFolders(a)) : checked
      e.sdk = await o.sdk.create({ model, cwd, tools: tools(id, a.kind), disallowedTools: disallowedFor(a), ...(o.toolList === false ? {} : { allowedTools: allowedFor(a) }), ...(guard ? { guard } : {}) })
      entries.set(id, e)
      log(`${id} started (${a.kind}, ${model}) in ${cwd}`)
      if (unboxed) o.onStep?.(id, { kind: 'status', text: `not sandboxed: this worker runs on ${model} through the ${runtime!.name} runtime, where symcc's sandbox can't wrap its shell commands. They run without it; symcc's guard still checks each one.` })
      const home = o.home ?? homedir()
      const skills = a.skills?.length ? roleSkillsText(a.skills, [...(await listSkills(cwd, home)), ...(S.root && S.root !== cwd ? await listSkills(S.root, undefined) : [])]) : ''
      void turn(id, e, withCursorPrompt(a) + (skills ? `\n\n${skills}` : '') + (sandbox ? `\n\n${sandbox.note(outsideFolders(a))}` : ''))
      return { agentId: id }
    },
    list: async () => [...entries.values()].map(e => e.agent),
    async send(agentId, text) {
      const run = entries.get(agentId)?.run
      if (!run?.steer) throw new Error(`${agentId} can't take a message now`)
      const outcome = await run.steer(text)
      log(`${agentId}: message ${outcome === 'complete_delivered' ? 'delivered' : 'not delivered (the turn ended first)'}`)
      if (outcome !== 'complete_delivered') throw new Error(`${agentId}'s turn ended before the message reached it`)
    },
    async stop(agentId) {
      const e = entries.get(agentId)
      if (!e || (e.agent.status !== 'running' && e.agent.status !== 'pending')) return
      e.killed = true
      e.wake?.()
      await e.run?.cancel().catch(() => undefined)
    },
    // T-656: a finished agent gets one more turn with its whole memory of the task. The follow-up after a hand-back
    // only reads: a plan turn, in which the SDK's edit tool writes no file of the project. T-1244: the owner's answer
    // to a worker's question comes the same way and carries its task on. The engine holds the agent as a running
    // worker again before it sends the answer, so that turn is a working one, which ends with the check of its files
    // like its first. It says so (agent): the SDK keeps the plan mode of the follow-up before it, and in a plan turn
    // the worker could not write what the owner answered.
    async followUp(agentId, text) {
      const e = entries.get(agentId)
      if (!e?.sdk || e.agent.status !== 'completed') throw new Error(`${agentId} is no finished agent`)
      e.killed = false
      void turn(agentId, e, text, workers.has(agentId) ? 'agent' : 'plan')
    },
    running: () => [...entries.values()].filter(e => e.agent.status === 'running' || e.agent.status === 'pending').length,
    async stopAll(graceMs = 10_000) {
      const live = [...entries.values()].filter(e => e.agent.status === 'running' || e.agent.status === 'pending')
      for (const e of live) {
        e.killed = true
        e.wake?.()
        await e.run?.cancel().catch(() => undefined)
      }
      await Promise.race([Promise.all(live.map(e => e.ended)), new Promise(r => setTimeout(r, graceMs))])
      await Promise.all([...entries.values()].map(e => e.sdk?.close().catch(() => undefined)))
      await o.sandbox?.close()
    },
  }
}
