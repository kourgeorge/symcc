// host.agents as Cursor SDK local agents (or GitHub Copilot's, through the same Sdk): each worker, scout or checker is
// one agent in its folder, given its base prompt and its task's prompt as one turn. Unlike a `claude -p` process (src/engine/process/agents.ts) a running agent
// takes messages (send: the SDK's steer, e.g. "wrap up"), and symcc's own tools are served to it from this process
// (the workers' ask_owner; the scouts' board, stats and scouts), so its prompt names them as Claude Code's does.
import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'
import type { Host, HostAgent, HostAgentStart, AgentRunEnd } from '../../engine/engine'
import { SYMCC_WORDS, basePromptFor, ASK_TOOL_DEF, TOOLS, SCOUT_BOARD_TOOLS, SCOUT_LIST_TOOL, addTokens, cleanTokens, pickModel, S, workers, type ModelRef } from '../../engine/engine'
import type { Sdk, SdkAgent, SdkRun, SdkRunResult, SdkStep, SdkTool, SdkToolGuard } from './sdk'
import { RETRY_DELAYS_MS, pause, resumeText, retryingText, serviceError, serviceErrorText } from './retry'
import { listSkills, type Skill } from './skills'
import type { WorkerSandboxes } from './sandboxes'

/** How many more turns a worker gets to undo its files outside its task before it hands back. */
export const HAND_BACK_TURNS = 2

/** How many times a single SDK turn may compact its conversation and continue after a model context-limit error. */
export const MAX_CONTEXT_RECOVERIES = 2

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

/** Without a model list, a role model in Claude Code's words means "symcc's default" here; any other name is a model id of the SDK's. */
const CLAUDE_MODEL_WORDS = /^(opus|sonnet|haiku|inherit|default)$/i

/** How long a listed set of models is kept before an agent start lists them again. */
const MODELS_MS = 60_000

/** Single-line error text clipped to `max` characters. */
const clipLine = (s: string, max: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

/** Pulls a readable message out of an SDK or provider error (string, Error, JSON payload, or structured object). */
export function errorText(err: unknown): string {
  if (err === undefined || err === null) return ''
  if (err instanceof Error) return err.message.trim()
  if (typeof err === 'string') {
    const trimmed = err.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = errorText(JSON.parse(trimmed))
        if (parsed) return parsed
      } catch {
        // leave non-JSON strings as-is
      }
    }
    return trimmed
  }
  if (typeof err === 'object') {
    const o = err as Record<string, unknown>
    const nested = o.error && typeof o.error === 'object' ? (o.error as Record<string, unknown>) : undefined
    const msg =
      (typeof nested?.message === 'string' && nested.message.trim()) ||
      (typeof o.message === 'string' && o.message.trim()) ||
      (typeof o.error === 'string' && o.error.trim()) ||
      ''
    const code =
      (typeof nested?.code === 'string' && nested.code.trim()) ||
      (typeof o.code === 'string' && o.code.trim()) ||
      (typeof nested?.type === 'string' && nested.type.trim()) ||
      (typeof o.type === 'string' && o.type.trim()) ||
      ''
    if (msg) return code && !msg.toLowerCase().includes(code.toLowerCase()) ? `${code}: ${msg}` : msg
    if (code) return code
    try {
      return JSON.stringify(err)
    } catch {
      return String(err)
    }
  }
  return String(err).trim()
}

/** Transient service, rate-limit, auth, and billing/usage failures that must never be mistaken for a model context limit. */
const NOT_CONTEXT_LIMIT =
  /(?:^|\b(?:http(?:\/\d(?:\.\d)?)?|status(?:[\s_-]?code)?|code|error)[:\s/-]*)(?:401|403|429|500|502|503|504)\b|\b(rate[_\s-]?limit(?:ed|s|_exceeded)?|tokens?\s+per\s+(?:min(?:ute)?|sec(?:ond)?)|requests?\s+per\s+(?:min(?:ute)?|sec(?:ond)?)|tpm|rpm|too many requests|service unavailable|overloaded|bad gateway|gateway timeout|timed?\s*out|deadline exceeded|econnreset|econnrefused|socket hang up|stream closed|connection reset|network error|unauthorized|forbidden|invalid api key|authentication|insufficient[_\s-]?quota|billing|payment required|credits?\s+(?:exhausted|depleted)|(?:free |monthly |spending )?usage limit|out of (?:extra )?usage)\b/i

/** Provider and SDK error patterns that indicate the request hit the model's context window or input token limit. */
const CONTEXT_LIMIT_PATTERNS: readonly RegExp[] = [
  /\b(?:model[_\s-]?)?context[_\s-]?(?:length|window|size|limit)[_\s-]?exceeded(?:[_\s-]?error)?\b/i,
  /\b(?:prompt|input|messages?|conversation)[_\s-]?too[_\s-]?long(?:[_\s-]?error)?\b/i,
  /\b(?:model[_\s-]?)?max[_\s-]?prompt[_\s-]?tokens(?:[_\s-]?exceeded)?\b/i,
  /\bmaximum context (?:length|window|size|tokens?)\b/i,
  /\bcontext (?:length|window|size|limit) (?:exceeded|reached|overflow|full|is full|limit|error)\b/i,
  /\b(?:exceed(?:s|ed)?|reached|over|hit|ran out of|out of)\b[^.\n]{0,60}\b(?:model(?:'s)? )?context (?:length|window|size|limit)\b/i,
  /\b(?:prompt|input|conversation|message|messages|request) (?:is |are )?too long\b/i,
  /\btoo many (?:input |prompt )?tokens\b/i,
  /\b(?:input|prompt) token count\b[^.\n]{0,60}\b(?:exceed(?:s|ed)?|limit|maximum)\b/i,
  /\b(?:input|prompt) tokens?\b[^.\n]{0,60}\b(?:exceed(?:s|ed)?|greater than|more than)\b[^.\n]{0,40}\b(?:max(?:imum)?|limit|window|context)\b/i,
  /\b(?:context|prompt|input) token limit(?: exceeded| reached)?\b/i,
  /\btoken limit (?:exceeded|reached)\b/i,
  /\breduce the length of the (?:messages|prompt|conversation|input)\b/i,
  /\bexceeds? the (?:maximum )?(?:allowed )?(?:number of )?(?:input |prompt )?tokens\b/i,
]

/**
 * Returns the provider error text when `err` describes a terminal model context-window / input-token limit (and NOT a
 * transient service error, rate limit, auth failure, or account usage limit); otherwise undefined.
 */
export function contextLimitErrorText(err: unknown): string | undefined {
  const text = errorText(err)
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : text
  const probe = text === raw ? text : `${text} ${raw}`
  if (!probe.trim() || NOT_CONTEXT_LIMIT.test(probe)) return undefined
  return CONTEXT_LIMIT_PATTERNS.some(p => p.test(probe)) ? text || raw.trim() : undefined
}

/** Returns the context-limit error text when a finished SDK run failed on a model context limit, else undefined. */
export function contextLimitError(r: Pick<SdkRunResult, 'status' | 'error'>): string | undefined {
  if (r.status === 'finished' || r.status === 'cancelled') return undefined
  const fromError = contextLimitErrorText(r.error)
  if (fromError) return fromError
  if (/^context[_\s-]?(?:limit|length|window)/i.test(r.status)) return errorText(r.error) || r.status
  return undefined
}

/** Status line shown while symcc compacts the worker conversation after a context-limit failure. */
export const compactingText = (why: string, n: number, of: number): string =>
  `context limit reached (${clipLine(why, 120)}); compacting conversation to continue (${n} of ${of})`

/** Continuation prompt sent right after automatic compaction succeeds. */
export function contextContinueText(why: string, kind: HostAgentStart['kind'] = 'worker'): string {
  const brief = clipLine(why, 180)
  if (kind === 'worker') {
    return `The conversation was compacted after hitting the model's context limit (${brief}). Your earlier edits and files in this worktree are still intact. Check git status or your changes if needed, continue from where you stopped without redoing finished work, run the task's tests, and finish with your Result:/Done: report.`
  }
  return `The conversation was compacted after hitting the model's context limit (${brief}). Continue from where you stopped without redoing finished work, and give your final answer.`
}

type ContextFailureKind =
  | { kind: 'unavailable' }
  | { kind: 'failed'; reason: string }
  | { kind: 'exhausted'; attempts: number }

/** Builds an explicit, actionable error end when context-limit compaction cannot recover the run. */
function contextLimitFailure(who: string, kind: HostAgentStart['kind'], providerError: string, outcome: ContextFailureKind, tokens: AgentRunEnd['tokens']): AgentRunEnd {
  const shortProvider = clipLine(providerError, 100)
  const nextStep = kind === 'worker' ? 'retry to continue with a fresh worker' : `retry with a fresh ${kind}`
  let shortError: string
  let detail: string
  if (outcome.kind === 'unavailable') {
    shortError = `context limit (${who} has no compaction): ${shortProvider} — ${nextStep}`
    detail = `Automatic compaction is unavailable in the ${who} runtime.`
  } else if (outcome.kind === 'failed') {
    const shortReason = clipLine(outcome.reason, 70)
    shortError = `context limit (compaction failed: ${shortReason}; provider: ${clipLine(providerError, 70)}) — ${nextStep}`
    detail = `Automatic compaction failed: ${outcome.reason}`
  } else if (outcome.attempts <= 0) {
    shortError = `context limit (automatic compaction disabled): ${shortProvider} — ${nextStep}`
    detail = 'Automatic compaction is disabled for this host.'
  } else {
    const label = outcome.attempts === 1 ? '1 compaction' : `${outcome.attempts} compactions`
    shortError = `context limit after ${label}: ${shortProvider} — ${nextStep}`
    detail = `Reached the automatic compaction cap (${outcome.attempts} ${outcome.attempts === 1 ? 'attempt' : 'attempts'}) and hit the context limit again.`
  }
  const guidance =
    kind === 'worker'
      ? 'Work so far is kept in the task worktree/branch. Retry the task to continue safely with a fresh worker (or split the task into smaller pieces). If this is a custom provider model, set contextTokens in symcc.providers (Settings -> Models) so the runtime can compact before hitting the provider limit.'
      : `Retry to start a fresh ${kind} session. If this is a custom provider model, set contextTokens in symcc.providers (Settings -> Models) so the runtime can compact before hitting the provider limit.`
  const answer = [
    `The ${who} ${kind} stopped after hitting a model context limit.`,
    detail,
    `Provider error: ${providerError}`,
    guidance,
  ].join('\n\n')
  return { answer, end: { reason: 'error', error: shortError }, isAborted: false, tokens }
}

/** Converts SDK token usage into symcc's token counts (cache reads and writes live inside inputTokens on the SDKs). */
function tokensOf(u: SdkRunResult['usage']): AgentRunEnd['tokens'] {
  if (!u) return undefined
  const input = u.inputTokens === undefined ? undefined : Math.max(0, u.inputTokens - (u.cacheReadTokens ?? 0) - (u.cacheWriteTokens ?? 0))
  return cleanTokens({ input, output: u.outputTokens, cache_read: u.cacheReadTokens, cache_write: u.cacheWriteTokens })
}

/** How a run of `who`'s agent ended, in symcc's words. */
export function runEnd(r: SdkRunResult, killed: boolean, who = 'Cursor'): AgentRunEnd {
  const tokens = tokensOf(r.usage)
  const cost = r.cost !== undefined ? { cost: r.cost } : {}
  if (killed || r.status === 'cancelled') return { answer: r.result ?? '', end: { reason: 'aborted' }, isAborted: true, tokens, ...cost }
  if (r.status === 'finished') return { answer: r.result ?? '', end: { reason: 'answer' }, isAborted: false, tokens, ...cost }
  const err = errorText(r.error)
  const why = err ? `: ${err}`.slice(0, 500) : ''
  const endError = err ? clipLine(err, 300) : `the ${who} agent run ended with status ${r.status}`
  return { answer: r.result || `the ${who} agent run ended with status ${r.status}${why}`, end: { reason: 'error', error: endError }, isAborted: false, tokens, ...cost }
}

/** Normalizes an optional per-agent SDK id, returning undefined when absent or set to inherit/default/none. */
function cleanAgentId(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const s = value.replace(/\s+/g, ' ').trim().toLowerCase()
  return !s || s === 'inherit' || s === 'default' || s === 'none' ? undefined : s
}

export type SdkAgentsOptions = {
  sdk: Sdk
  /** the model for an agent whose role names none (or names a Claude Code model word); used when `workerModel` is absent and the agent runs on `sdk` */
  model?: string
  /** the lead's model now (the owner's pick in the chat), read at each start; wins over `model` when it answers one */
  leadModel?: () => string | undefined
  /** default SDK id for workers, checkers and scouts whose role/scout names none (empty inherits `sdk`) */
  workerAgents?: string
  /** explicit model override for workers, checkers and scouts whose role/scout names none (empty uses the chosen SDK's `defaultModel`) */
  workerModel?: string
  /** resolves an SDK by id (`cursor` | `copilot`) lazily for per-worker, per-role, and per-scout dispatch */
  sdkFor?: (id: string) => Sdk | undefined
  /** a run of agent `agentId` ended (once per run: its first run, and each follow-up) */
  onEnd: (agentId: string, end: AgentRunEnd) => void
  /** agent `agentId` called symcc's tool `tool`; answers the text it gets back */
  onTool: (agentId: string, tool: string, input: Record<string, unknown>) => Promise<string>
  /** symcc's guard for agent `agentId` in folder `dir`, when the SDK can check a call before it runs (Sdk.guard) */
  guard?: (agentId: string, dir: string) => SdkToolGuard
  /** symcc's guard bound to the resolved SDK for agent `agentId` in folder `dir` */
  guardFor?: (sdk: Sdk, agentId: string, dir: string) => SdkToolGuard | undefined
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
  /** max automatic conversation compactions per turn when the model hits its context limit (default: MAX_CONTEXT_RECOVERIES) */
  maxContextRecoveries?: number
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
  type Entry = { agent: HostAgent; start: HostAgentStart; who: string; sdk?: SdkAgent; run?: SdkRun; killed: boolean; ended: Promise<void>; wake?: () => void }
  const entries = new Map<string, Entry>()
  const log = o.log ?? (() => undefined)
  let n = 0
  const listed = new Map<Sdk, { at: number; list: Promise<ModelRef[] | undefined> }>()

  /** `sdk`'s models as pickModel takes them, kept MODELS_MS; undefined when it lists none or listing fails (a role's model then goes as today). */
  const modelsOf = (sdk: Sdk): Promise<ModelRef[] | undefined> => {
    const kept = listed.get(sdk)
    if (kept && Date.now() - kept.at < MODELS_MS) return kept.list
    if (!sdk.models) return Promise.resolve(undefined)
    const list = sdk.models().then(
      ms => (ms.length ? ms.map(m => ({ id: m.id })) : undefined),
      err => {
        log(`couldn't list ${sdk.name}'s models: ${(err as Error).message}`)
        if (listed.get(sdk)?.list === list) listed.delete(sdk)
        return undefined
      },
    )
    listed.set(sdk, { at: Date.now(), list })
    return list
  }
  const tools = (agentId: string, kind: HostAgentStart['kind']): Record<string, SdkTool> =>
    Object.fromEntries(
      agentToolDefs(kind).map(d => [
        d.name,
        { description: d.description, inputSchema: d.inputSchema as Record<string, unknown>, execute: (input: Record<string, unknown>) => o.onTool(agentId, d.name, input) },
      ]),
    )

  /** One run of `e` with `text`, recovering from transient service drops (with backoff) and model context limits (via compaction). */
  async function run(id: string, e: Entry, text: string, mode?: 'agent' | 'plan'): Promise<AgentRunEnd> {
    const delays = o.retryDelaysMs ?? RETRY_DELAYS_MS
    const maxCompactions = Math.max(0, o.maxContextRecoveries ?? MAX_CONTEXT_RECOVERIES)
    let spent: AgentRunEnd['tokens']
    let serviceTries = 0
    let contextTries = 0
    for (let attempt = 0, message = text; ; attempt++) {
      let end: AgentRunEnd
      let contextWhy: string | undefined
      let serviceWhy: string | undefined
      try {
        e.run = await e.sdk!.send(message, { ...(mode ? { mode } : {}), ...(attempt ? { force: true } : {}), ...(o.onStep ? { onStep: (s: SdkStep) => o.onStep!(id, s) } : {}) })
        if (e.killed) await e.run.cancel().catch(() => undefined)
        const r = await e.run.wait()
        end = runEnd(r, e.killed, e.who)
        if (!e.killed) {
          contextWhy = contextLimitError(r)
          serviceWhy = contextWhy ? undefined : serviceError(r)
        }
      } catch (err) {
        const msg = errorText(err) || 'unknown error'
        end = e.killed
          ? runEnd({ status: 'cancelled' }, true)
          : { answer: `the ${e.who} agent could not run: ${msg}`.slice(0, 800), end: { reason: 'error', error: clipLine(msg, 300) }, isAborted: false, tokens: undefined }
        if (!e.killed) {
          contextWhy = contextLimitErrorText(err)
          serviceWhy = contextWhy ? undefined : serviceErrorText(msg)
        }
      }
      e.run = undefined
      spent = end.tokens ? addTokens(spent, end.tokens) : spent

      if (contextWhy) {
        if (contextTries >= maxCompactions) {
          log(`${id}: hit context limit again after ${contextTries} compaction(s): ${contextWhy}`)
          o.onStep?.(id, { kind: 'status', text: maxCompactions > 0 ? `context limit reached again after ${contextTries} compaction attempts; stopping` : 'context limit reached; automatic compaction is disabled' })
          return contextLimitFailure(e.who, e.start.kind, contextWhy, { kind: 'exhausted', attempts: contextTries }, spent)
        }
        if (!e.sdk?.summarize) {
          log(`${id}: hit context limit (${contextWhy}); automatic compaction is unavailable`)
          o.onStep?.(id, { kind: 'status', text: `context limit reached; ${e.who} has no automatic compaction` })
          return contextLimitFailure(e.who, e.start.kind, contextWhy, { kind: 'unavailable' }, spent)
        }
        contextTries++
        log(`${id}: hit context limit (${contextWhy}); compacting conversation (${contextTries} of ${maxCompactions})`)
        o.onStep?.(id, { kind: 'status', text: compactingText(contextWhy, contextTries, maxCompactions) })
        let compactRes: SdkRunResult
        try {
          e.run = await e.sdk.summarize()
          if (e.killed) await e.run.cancel().catch(() => undefined)
          compactRes = await e.run.wait()
        } catch (err) {
          compactRes = e.killed ? { status: 'cancelled' } : { status: 'error', error: errorText(err) || 'compaction threw an error' }
        }
        e.run = undefined
        const compactTokens = tokensOf(compactRes.usage)
        spent = compactTokens ? addTokens(spent, compactTokens) : spent
        if (e.killed || compactRes.status === 'cancelled') return { ...runEnd({ status: 'cancelled' }, true), tokens: spent }
        if (compactRes.status !== 'finished') {
          const compactWhy = errorText(compactRes.error) || `compaction ended with status ${compactRes.status}`
          log(`${id}: compaction failed (${compactWhy})`)
          o.onStep?.(id, { kind: 'status', text: `compaction failed: ${clipLine(compactWhy, 160)}` })
          return contextLimitFailure(e.who, e.start.kind, contextWhy, { kind: 'failed', reason: compactWhy }, spent)
        }
        log(`${id}: conversation compacted (${contextTries} of ${maxCompactions}); continuing task`)
        o.onStep?.(id, { kind: 'status', text: `conversation compacted; continuing (${contextTries} of ${maxCompactions})` })
        message = contextContinueText(contextWhy, e.start.kind)
        continue
      }

      if (!serviceWhy || serviceTries >= delays.length) return { ...end, tokens: spent }
      const ms = delays[serviceTries]!
      serviceTries++
      log(`${id}: the service cut its run off (${serviceWhy}); trying again in ${ms} ms`)
      o.onStep?.(id, { kind: 'status', text: retryingText(serviceWhy, ms, serviceTries, delays.length) })
      const wait = pause(ms)
      e.wake = wait.wake
      await wait.done
      e.wake = undefined
      if (e.killed) return { ...runEnd({ status: 'cancelled' }, true), tokens: spent }
      message = resumeText(serviceWhy)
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
      const requestedAgents = cleanAgentId(a.agents) ?? cleanAgentId(o.workerAgents)
      const foundSdk = requestedAgents ? o.sdkFor?.(requestedAgents) : undefined
      const chosenSdk = foundSdk ?? o.sdk
      const slug = chosenSdk.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'agent'
      const id = `${slug}-${++n}-${Date.now().toString(36)}`
      const leadModel = o.leadModel?.() || o.model
      const fallback = o.workerModel || (chosenSdk === o.sdk && leadModel ? leadModel : chosenSdk.defaultModel)
      const named = a.model?.trim()
      const list = named && !/^(inherit|default)$/i.test(named) ? await modelsOf(chosenSdk) : undefined
      let model: string
      if (!named || !list) model = named && !CLAUDE_MODEL_WORDS.test(named) ? named : fallback
      else {
        const pick = pickModel(named, list, { id: fallback })
        model = pick.model?.id ?? fallback
        if (pick.why) log(`${id}: ${pick.why}`)
      }
      const cwd = a.cwd ?? S.root
      const runtime = chosenSdk.runtimeOf?.(model)
      const who = runtime?.name ?? chosenSdk.name
      const e: Entry = { agent: { id, kind: a.kind === 'worker' ? 'worker' : 'scout', status: 'pending', name: a.name, description: a.description }, start: a, who, killed: false, ended: Promise.resolve() }
      const supportsSandbox = runtime ? runtime.sandboxed : chosenSdk.name.toLowerCase() === 'cursor'
      const unboxed = a.kind === 'worker' && !!o.sandbox && !supportsSandbox
      const sandbox = a.kind === 'worker' && !unboxed ? o.sandbox : undefined
      const checked = o.guardFor ? o.guardFor(chosenSdk, id, cwd) : o.guard?.(id, cwd)
      const guard = sandbox ? sandbox.guard(checked ?? (async () => undefined), id, cwd, outsideFolders(a)) : checked
      e.sdk = await chosenSdk.create({ model, cwd, tools: tools(id, a.kind), disallowedTools: disallowedFor(a), ...(o.toolList === false ? {} : { allowedTools: allowedFor(a) }), ...(guard ? { guard } : {}) })
      entries.set(id, e)
      log(`${id} started (${a.kind}, ${who}, ${model}) in ${cwd}`)
      if (requestedAgents && !foundSdk) {
        // the engine names agents "<plugin>-T-33", "<plugin>-T-33-checker" and "<plugin>-scout-<name>"; say whose line it is
        const nm = a.name ?? ''
        const scoutName = a.kind === 'scout' ? /-scout-(.+)$/.exec(nm)?.[1] : undefined
        const task = /(T-\d+)(-checker)?$/.exec(nm)
        const whose = scoutName ? `scout ${scoutName}` : task ? `${task[1]}'s ${task[2] ? 'checker' : 'role'}` : `agent ${nm || '?'}`
        const text = `${whose} asks for agents ${requestedAgents}, which this extension doesn't have; it runs on ${chosenSdk.name}`
        log(`${id}: ${text}`)
        o.onStep?.(id, { kind: 'status', text })
      }
      if (unboxed) o.onStep?.(id, { kind: 'status', text: `not sandboxed: this worker runs on ${model} through the ${who} runtime, where symcc's sandbox can't wrap its shell commands. They run without it; symcc's guard still checks each one.` })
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
