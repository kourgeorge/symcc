// Claude's agents (@anthropic-ai/claude-agent-sdk) behind the host's Sdk (./sdk.ts), so the engine, the lead chat and
// the board can run on them as on Cursor's and Copilot's: each agent is one query() in its folder, fed its turns as a
// stream of messages; symcc's tools are served to it from this process as the in-process MCP server "symcc"; its
// messages are the board's steps; symcc's guard (./guard.ts claudeGuard, given in as `guard`) is its PreToolUse hook.
// The SDK runs the owner's installed claude (CLAUDE_CLI_PATH, else the PATH). Anthropic lets no other app sign in with
// a claude.ai subscription, so the agents run on an Anthropic API key (ANTHROPIC_API_KEY), paid per token. The SDK's
// license keeps it out of symcc, so it is loaded by name or fetched into symcc's cache (./sdk-fetch.ts), with zod,
// which turns symcc's JSON schemas into the SDK's tool shapes. symcc's sandbox doesn't wrap Claude's shell commands.
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CURSOR_SDK, cacheDir, cachedImport, type Pinned } from './sdk-fetch'
import type { Sdk, SdkAgent, SdkAgentOptions, SdkModelInfo, SdkRun, SdkRunResult, SdkSendOptions, SdkStep, SdkToolGuard, SdkUsage } from './sdk'
import { TURN_START, argWords, short } from './steps'

/** One message into an agent's conversation, as the SDK takes it. */
export type ClaudeUserMessage = { type: 'user'; message: { role: 'user'; content: string | unknown[] }; parent_tool_use_id: null; priority?: 'now' | 'next' | 'later' }

/** One message out of an agent's conversation (the fields symcc reads). */
export type ClaudeMessage = { type: string; subtype?: string; parent_tool_use_id?: string | null; [k: string]: unknown }

/** What the PreToolUse hook gets and answers. */
export type ClaudeHookInput = { hook_event_name?: string; tool_name: string; tool_input: unknown; tool_use_id?: string }
export type ClaudeHookOutput = { hookSpecificOutput?: { hookEventName: 'PreToolUse'; permissionDecision?: 'deny'; permissionDecisionReason?: string; updatedInput?: Record<string, unknown> } }
type ClaudeHook = (input: ClaudeHookInput, toolUseId: string | undefined, o: { signal: AbortSignal }) => Promise<ClaudeHookOutput>

/** The options of query() symcc sets. */
export type ClaudeOptions = {
  cwd: string
  model?: string
  /** a new conversation's id, or `resume`: a saved one's to go on with */
  sessionId?: string
  resume?: string
  tools: readonly string[] | { type: 'preset'; preset: 'claude_code' }
  allowedTools: readonly string[]
  disallowedTools: readonly string[]
  settingSources: readonly ('user' | 'project' | 'local')[]
  systemPrompt: { type: 'preset'; preset: 'claude_code' }
  permissionMode: string
  allowDangerouslySkipPermissions: boolean
  pathToClaudeCodeExecutable?: string
  env: Record<string, string | undefined>
  includePartialMessages: boolean
  abortController: AbortController
  mcpServers: Record<string, unknown>
  hooks?: { PreToolUse: { hooks: ClaudeHook[] }[] }
}

/** A running query(): its messages, and the controls symcc uses. */
export type ClaudeQuery = AsyncIterable<ClaudeMessage> & {
  interrupt(): Promise<unknown>
  setPermissionMode(mode: string): Promise<unknown>
  setModel(model?: string): Promise<unknown>
  close?(): void
}

/** The part of the SDK symcc uses. */
export type ClaudeModule = {
  query(a: { prompt: AsyncIterable<ClaudeUserMessage>; options: ClaudeOptions }): ClaudeQuery
  createSdkMcpServer(o: { name: string; version?: string; tools: unknown[] }): unknown
  tool(name: string, description: string, shape: Record<string, unknown>, handler: (args: Record<string, unknown>) => Promise<{ content: { type: 'text'; text: string }[] }>): unknown
  /** a saved conversation of folder `dir` (undefined: none by that id) */
  getSessionInfo?(sessionId: string, o?: { dir?: string }): Promise<unknown>
}

/** The part of zod symcc uses: a JSON schema as a zod object, whose shape the SDK's tool() takes. */
export type ZodModule = { z?: { fromJSONSchema(s: unknown): { shape?: Record<string, unknown> } }; fromJSONSchema?(s: unknown): { shape?: Record<string, unknown> } }

/** The SDK at the version symcc was tried with (its tarball has no dependencies to fetch). */
export const CLAUDE_SDK: readonly Pinned[] = [
  { name: '@anthropic-ai/claude-agent-sdk', version: '0.3.351', integrity: 'sha512-ejOUE4r91ZEwT914EpRVg94TX6NRQ29+iCuRSKSvc/9BKfwW56BCCN7QGTsuJQ0rBVxQAWlKcMwbtfFeq0ISug==' },
]
const ZOD = CURSOR_SDK.filter(p => p.name === 'zod')

/** The Cursor SDK's tool names, as the host allows and disallows them, in Claude's built-in tools (a name not here has none). */
export const CLAUDE_TOOLS: Record<string, readonly string[]> = {
  read: ['Read'],
  grep: ['Grep'],
  glob: ['Glob'],
  ls: [],
  semSearch: [],
  readLints: [],
  shell: ['Bash', 'BashOutput', 'KillShell', 'TaskOutput', 'TaskStop'],
  await: [],
  readTodos: ['TodoWrite'],
  updateTodos: ['TodoWrite'],
  mcp: [],
  edit: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'],
  delete: [],
  applyAgentDiff: [],
  generateImage: [],
  webSearch: ['WebSearch'],
  webFetch: ['WebFetch'],
  task: ['Agent', 'Task'],
}

/** Claude's tools made for its own chat with a person, never for symcc's agents: they would wait on no one, or outlive the turn. */
export const CLAUDE_ALWAYS_OFF = ['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode', 'EnterWorktree', 'ExitWorktree', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup', 'Monitor', 'RemoteTrigger', 'PushNotification']

const claudeNames = (names: readonly string[]) => [...new Set(names.flatMap(n => CLAUDE_TOOLS[n] ?? []))]

/** Agent `a`'s built-in tools in Claude's names: the allowed ones less the disallowed (all of Claude's own less those, with no list), and what is off. */
export function claudeTools(a: Pick<SdkAgentOptions, 'allowedTools' | 'disallowedTools'>): { tools: ClaudeOptions['tools']; disallowedTools: string[] } {
  const off = claudeNames(a.disallowedTools)
  const disallowedTools = [...new Set([...off, ...CLAUDE_ALWAYS_OFF])]
  if (!a.allowedTools) return { tools: { type: 'preset', preset: 'claude_code' }, disallowedTools }
  return { tools: claudeNames(a.allowedTools).filter(n => !disallowedTools.includes(n)), disallowedTools }
}

/** The models Claude Code names in words; each runs the newest of its family the key can use. */
export const CLAUDE_MODELS: readonly SdkModelInfo[] = [
  { id: 'default', label: 'Default', description: "Claude's recommended model", options: [], variants: [] },
  { id: 'opus', label: 'Opus', options: [], variants: [] },
  { id: 'sonnet', label: 'Sonnet', options: [], variants: [] },
  { id: 'haiku', label: 'Haiku', options: [], variants: [] },
]

/** What symcc says when no Anthropic API key is set. */
export const NO_KEY = "Claude's agents need an Anthropic API key: set ANTHROPIC_API_KEY, then restart symcc (a claude.ai sign-in can't be used by other apps)."

const NO_CLI = 'symcc on Claude runs your claude CLI, and found none. Install Claude Code, then restart symcc. Or set CLAUDE_CLI_PATH to it.'

/** The owner's claude CLI: CLAUDE_CLI_PATH, else the first on the PATH or in the folders its installer uses. */
export function claudeCli(env: Record<string, string | undefined> = process.env, exists: (p: string) => boolean = existsSync, real: (p: string) => string = realpathSync): string | undefined {
  if (env.CLAUDE_CLI_PATH) return env.CLAUDE_CLI_PATH
  const home = env.HOME || homedir()
  const win = process.platform === 'win32'
  const dirs = [...(env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter(Boolean), join(home, '.local', 'bin'), join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of dirs) {
    const p = join(dir, win ? 'claude.exe' : 'claude')
    if (exists(p)) return real(p)
  }
  return undefined
}

const named = async <T>(name: string): Promise<T | undefined> => {
  try {
    return (await import(name)) as T
  } catch (err) {
    if ((err as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw err
    return undefined
  }
}

/** The SDK and zod: found by name, else fetched into symcc's cache. */
async function loadClaude(env: Record<string, string | undefined>): Promise<{ sdk: ClaudeModule; zod: ZodModule }> {
  const fetched = <T>(files: readonly Pinned[]) => cachedImport<T>({ files, cache: cacheDir(env), ...(env.SYMCC_NPM_REGISTRY ? { registry: env.SYMCC_NPM_REGISTRY } : {}) })
  try {
    const sdk = (await named<ClaudeModule>('@anthropic-ai/claude-agent-sdk')) ?? (await fetched<ClaudeModule>(CLAUDE_SDK))
    const zod = (await named<ZodModule>('zod')) ?? (await fetched<ZodModule>(ZOD))
    return { sdk, zod }
  } catch (err) {
    throw new Error(`symcc couldn't get the Claude Agent SDK into ${cacheDir(env)}: ${(err as Error).message}`)
  }
}

/** A stream of messages the SDK reads as its prompt: pushed one by one, until it ends. */
function inbox() {
  const items: ClaudeUserMessage[] = []
  let wake: (() => void) | undefined
  let done = false
  return {
    push(m: ClaudeUserMessage) {
      items.push(m)
      wake?.()
    },
    end() {
      done = true
      wake?.()
    },
    async *[Symbol.asyncIterator](): AsyncGenerator<ClaudeUserMessage> {
      for (;;) {
        if (items.length) yield items.shift()!
        else if (done) return
        else await new Promise<void>(r => (wake = r))
      }
    },
  }
}

const userMessage = (content: string | unknown[], priority?: ClaudeUserMessage['priority']): ClaudeUserMessage => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...(priority ? { priority } : {}) })

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The query's running totals of tokens over every model: a result's modelUsage, else its usage. Input counts cache reads and writes, as on the other SDKs. */
function totalsOf(m: ClaudeMessage): Required<SdkUsage> {
  const models = m.modelUsage && typeof m.modelUsage === 'object' ? Object.values(m.modelUsage as Record<string, Record<string, unknown>>) : []
  if (models.length) {
    const sum = (k: string) => models.reduce((n, u) => n + num(u[k]), 0)
    const [read, write] = [sum('cacheReadInputTokens'), sum('cacheCreationInputTokens')]
    return { inputTokens: sum('inputTokens') + read + write, outputTokens: sum('outputTokens'), cacheReadTokens: read, cacheWriteTokens: write }
  }
  const u = (m.usage ?? {}) as Record<string, unknown>
  const [read, write] = [num(u.cache_read_input_tokens), num(u.cache_creation_input_tokens)]
  return { inputTokens: num(u.input_tokens) + read + write, outputTokens: num(u.output_tokens), cacheReadTokens: read, cacheWriteTokens: write }
}

/** symcc's guard as Claude's PreToolUse hook. */
export const hookOf =
  (guard: SdkToolGuard): ClaudeHook =>
  async input => {
    const v = await guard({ toolName: input.tool_name, toolArgs: input.tool_input })
    if (!v) return {}
    if ('deny' in v) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: v.deny } }
    if (!v.args || typeof v.args !== 'object' || Array.isArray(v.args)) return {}
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: v.args as Record<string, unknown> } }
  }

type Turn = { step: (s: SdkStep) => void; finish: (r: SdkRunResult) => void; cancelled: boolean; answer: string; streamed: { text: boolean; thinking: boolean }; tools: Map<string, { tool: string; args: string }> }

/** One query() as the host's agent: a turn is one message in, its messages out until its result. */
function claudeAgent(q: ClaudeQuery, input: ReturnType<typeof inbox>, id: string, model: string, abort: AbortController): SdkAgent {
  let turn: Turn | undefined
  let now = model
  let mode = 'bypassPermissions'
  // the result's cost and modelUsage are running totals of the query: a turn's own is the change since the last
  let spent = { cost: 0, ...totalsOf({ type: 'result' }) }
  let over: string | undefined
  const end = (t: Turn, m: ClaudeMessage) => {
    turn = undefined
    const totals = totalsOf(m)
    const cost = num(m.total_cost_usd)
    const usage: SdkUsage = {
      inputTokens: Math.max(0, totals.inputTokens - spent.inputTokens),
      outputTokens: Math.max(0, totals.outputTokens - spent.outputTokens),
      cacheReadTokens: Math.max(0, totals.cacheReadTokens - spent.cacheReadTokens),
      cacheWriteTokens: Math.max(0, totals.cacheWriteTokens - spent.cacheWriteTokens),
    }
    const turnCost = Math.max(0, cost - spent.cost)
    spent = { cost, ...totals }
    const result = str(m.result) || t.answer
    const errors = Array.isArray(m.errors) ? (m.errors as unknown[]).map(str).filter(Boolean) : []
    const failed = m.subtype !== 'success' || m.is_error === true
    const error = failed ? errors.join('; ') || str(m.result) || `Claude ended the turn with ${m.subtype ?? 'an error'}` : undefined
    const status = t.cancelled ? 'cancelled' : failed ? 'error' : 'finished'
    t.finish({ status, result, usage, cost: turnCost, ...(error && !t.cancelled ? { error } : {}) })
  }
  const read = (m: ClaudeMessage) => {
    const t = turn
    if (!t || m.parent_tool_use_id) return
    if (m.type === 'stream_event') {
      const e = (m.event ?? {}) as { type?: string; delta?: { type?: string; text?: unknown; thinking?: unknown } }
      if (e.type !== 'content_block_delta') return
      if (e.delta?.type === 'text_delta' && str(e.delta.text)) {
        t.streamed.text = true
        t.step({ kind: 'text', text: str(e.delta.text) })
      } else if (e.delta?.type === 'thinking_delta' && str(e.delta.thinking)) {
        t.streamed.thinking = true
        t.step({ kind: 'thinking', text: str(e.delta.thinking) })
      }
    } else if (m.type === 'assistant') {
      const blocks = ((m.message as { content?: unknown } | undefined)?.content ?? []) as Record<string, unknown>[]
      for (const b of Array.isArray(blocks) ? blocks : []) {
        if (b.type === 'text' && str(b.text)) {
          t.answer = str(b.text)
          if (!t.streamed.text) t.step({ kind: 'text', text: str(b.text) })
        } else if (b.type === 'thinking' && str(b.thinking) && !t.streamed.thinking) t.step({ kind: 'thinking', text: str(b.thinking) })
        else if (b.type === 'tool_use') {
          const call = { tool: str(b.name) || 'tool', args: short(argWords(b.input), 400) }
          t.tools.set(str(b.id), call)
          t.step({ kind: 'tool', tool: call.tool, callId: str(b.id), status: 'running', text: call.args })
        }
      }
      t.streamed = { text: false, thinking: false }
    } else if (m.type === 'user') {
      const blocks = ((m.message as { content?: unknown } | undefined)?.content ?? []) as Record<string, unknown>[]
      for (const b of Array.isArray(blocks) ? blocks : []) {
        if (b.type !== 'tool_result') continue
        const call = t.tools.get(str(b.tool_use_id))
        if (!call) continue
        const failed = b.is_error === true
        const why = failed ? (typeof b.content === 'string' ? b.content : argWords(b.content)) : ''
        t.step({ kind: 'tool', tool: call.tool, callId: str(b.tool_use_id), status: failed ? 'error' : 'completed', text: call.args + (why ? ` → ${short(why, 300)}` : '') })
      }
    } else if (m.type === 'system' && m.subtype === 'compact_boundary') t.step({ kind: 'status', text: 'summarizing the conversation so far' })
    // a message sent while the turn ran that it didn't take is a turn of its own, and its result follows: the turn goes on until then
    else if (m.type === 'result' && !(num(m.queued_turn_count) > 0)) end(t, m)
  }
  void (async () => {
    try {
      for await (const m of q) read(m)
      over = 'the Claude agent stopped'
    } catch (err) {
      over = (err as Error)?.message ?? String(err)
    }
    const t = turn
    turn = undefined
    t?.finish({ status: t.cancelled ? 'cancelled' : 'error', result: t.answer, error: over })
  })()
  return {
    id,
    async send(prompt, so?: SdkSendOptions): Promise<SdkRun> {
      if (over) throw new Error(over)
      const want = so?.model?.id ?? model
      if (want !== now) {
        await q.setModel(want === 'default' ? undefined : want)
        now = want
      }
      const wantMode = so?.mode === 'plan' ? 'plan' : 'bypassPermissions'
      if (wantMode !== mode) {
        await q.setPermissionMode(wantMode)
        mode = wantMode
      }
      let finish!: (r: SdkRunResult) => void
      const ended = new Promise<SdkRunResult>(r => (finish = r))
      const t: Turn = { step: s => so?.onStep?.(s), finish, cancelled: false, answer: '', streamed: { text: false, thinking: false }, tools: new Map() }
      turn = t
      t.step({ ...TURN_START })
      const images = (so?.images ?? []).map(i => ({ type: 'image', source: { type: 'base64', media_type: i.mimeType, data: i.data } }))
      input.push(userMessage(images.length ? [...images, { type: 'text', text: prompt }] : prompt))
      return {
        // a message sent while the turn runs is taken by it at its next step; once it ended, it is a new turn
        async steer(text) {
          if (turn !== t) return 'revert_to_followup'
          input.push(userMessage(text, 'now'))
          return 'complete_delivered'
        },
        async cancel() {
          if (turn !== t) return
          t.cancelled = true
          await q.interrupt()
        },
        wait: () => ended,
      }
    },
    async close() {
      over ??= 'the Claude agent was closed'
      input.end()
      q.close?.()
      abort.abort()
    },
  }
}

/**
 * `load`: the SDK and zod (a test's fake; the real ones when absent). `key`: the Anthropic API key (ANTHROPIC_API_KEY
 * when absent). `cli`: finds the owner's claude CLI.
 */
export type ClaudeSdkOptions = {
  load?: () => Promise<{ sdk: ClaudeModule; zod: ZodModule }>
  guard?: Sdk['guard']
  key?: () => string | undefined
  cli?: () => string | undefined
  env?: Record<string, string | undefined>
  defaultModel?: string
}

/** Claude's agents as the host's Sdk. */
export function claudeSdk(o: ClaudeSdkOptions = {}): Sdk {
  const env = o.env ?? process.env
  let loaded: Promise<{ sdk: ClaudeModule; zod: ZodModule }> | undefined
  const load = () =>
    (loaded ??= (o.load ?? (() => loadClaude(env)))().catch(err => {
      loaded = undefined
      throw err
    }))
  return {
    name: 'Claude',
    defaultModel: o.defaultModel ?? 'default',
    ...(o.guard ? { guard: o.guard } : {}),
    models: async () => [...CLAUDE_MODELS],
    async create(a: SdkAgentOptions) {
      const key = (o.key ?? (() => env.ANTHROPIC_API_KEY))()?.trim()
      if (!key) throw new Error(NO_KEY)
      const cli = (o.cli ?? (() => claudeCli(env)))()
      if (!cli) throw new Error(NO_CLI)
      const { sdk, zod } = await load()
      const fromJSONSchema = zod.z?.fromJSONSchema ?? zod.fromJSONSchema
      if (!fromJSONSchema) throw new Error("symcc couldn't read zod's fromJSONSchema, which Claude's tools need")
      const tools = Object.entries(a.tools).map(([name, t]) =>
        sdk.tool(name, t.description, fromJSONSchema(t.inputSchema).shape ?? {}, async args => ({ content: [{ type: 'text' as const, text: await t.execute(args ?? {}) }] })),
      )
      const { tools: builtIn, disallowedTools } = claudeTools(a)
      // a saved conversation goes on only when it is on disk: the CLI would only fail on the first turn
      if (a.resume && !(await sdk.getSessionInfo?.(a.resume, { dir: a.cwd }))) throw new Error(`no saved Claude conversation ${a.resume} for ${a.cwd}`)
      const id = a.resume ?? randomUUID()
      const abort = new AbortController()
      const input = inbox()
      const q = sdk.query({
        prompt: input,
        options: {
          cwd: a.cwd,
          ...(a.model && a.model !== 'default' ? { model: a.model } : {}),
          ...(a.resume ? { resume: a.resume } : { sessionId: id }),
          tools: builtIn,
          // symcc's tools run without asking, as on the other SDKs
          allowedTools: Object.keys(a.tools).map(n => `mcp__symcc__${n}`),
          disallowedTools,
          // the project's CLAUDE.md, settings and hooks only where the project's settings load; never the owner's own
          settingSources: a.settings?.includes('project') ? ['project'] : [],
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          // nothing waits on a person: what an agent may do is its tools and symcc's guard, which the hook asks first
          permissionMode: 'bypassPermissions',
          allowDangerouslySkipPermissions: true,
          pathToClaudeCodeExecutable: cli,
          env: { ...env, ANTHROPIC_API_KEY: key },
          includePartialMessages: true,
          abortController: abort,
          mcpServers: { symcc: sdk.createSdkMcpServer({ name: 'symcc', version: '1.0.0', tools }) },
          ...(a.guard ? { hooks: { PreToolUse: [{ hooks: [hookOf(a.guard)] }] } } : {}),
        },
      })
      const agent = claudeAgent(q, input, id, a.model, abort)
      return a.resume ? { ...agent, resumed: true } : agent
    },
  }
}
