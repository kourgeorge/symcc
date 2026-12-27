// GitHub Copilot's agents (@microsoft/copilot-sdk) behind the host's Sdk (./sdk.ts), so the engine, the lead chat and
// the board run on them as on Cursor's: each agent is one Copilot session in its folder, symcc's tools are served to it
// from this process, its events are the board's steps, and symcc's guard (./guard.ts, given in as `guard`) is its
// onPreToolUse hook, so each tool call is judged before it runs. copilotSdk() starts the Copilot runtime on first use
// (COPILOT_CLI_PATH's, else the SDK's own, else the owner's copilot CLI), signed in as the copilot CLI is (`copilot
// login`, or GH_TOKEN). The SDK isn't typed here, and dist/engine.mjs loads it by name: its own runtime is some 200 MB,
// so it is an optional dependency. editor/serve.mjs bundles the SDK without that runtime and runs the owner's CLI.
// The owner's own providers (./providers.ts) go to each session as its inference providers, with their keys; with
// them, the runtime runs without a GitHub sign-in too, on the owner's models only. The SDK marks that experimental.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'
import { copilotModels, type CopilotModel } from './copilot-models'
import { copilotInference, modelKey, modelOf, providerModelInfos, providersOn, type CopilotProvider, type CopilotProviderModel } from './providers'
import type { ModelsConfig, Provider } from './contract'
import { scrubbed } from './models-config'
import { NewAgentNeeded, type Sdk, type SdkAgent, type SdkAgentOptions, type SdkModel, type SdkModelInfo, type SdkRun, type SdkRunResult, type SdkSendOptions, type SdkStep, type SdkToolGuard, type SdkUsage } from './sdk'
import { TURN_START, argWords, short } from './steps'

export { copilotModels, type CopilotModel }

/** A session event: `agentId` is set on a sub-agent's. */
export type CopilotEvent = { type: string; agentId?: string; data?: Record<string, unknown> }

/** What Copilot asks before one of its own tools runs (the fields symcc reads). */
export type CopilotPermissionRequest = {
  kind: string
  commands?: { identifier: string; readOnly: boolean }[]
  hasWriteFileRedirection?: boolean
  fileName?: string
  toolName?: string
  readOnly?: boolean
}
export type CopilotPermissionResult = { kind: 'approve-once' } | { kind: 'reject'; feedback?: string }

/** A tool served from this process: its parameters as JSON schema; it answers text. `defer: never` keeps it loaded. */
export type CopilotTool = { name: string; description: string; parameters: Record<string, unknown>; skipPermission: boolean; defer: 'auto' | 'never'; handler: (args: unknown) => Promise<string> }

/**
 * `tools.availableTools`: the only built-in tools (none for []); `inference`: the owner's own providers and models, a
 * model of theirs picked as "<provider>/<id>"; `github.capi.enabled` false: none of GitHub Copilot's own models.
 */
export type CopilotSessionConfig = {
  clientName: string
  model: string
  workingDirectory: string
  tools: { definitions: CopilotTool[]; excludedTools: string[]; availableTools?: string[] }
  permissions: { onRequest: (r: CopilotPermissionRequest) => CopilotPermissionResult }
  events: { streaming: boolean }
  instructions: { skipCustomInstructions: boolean }
  hooks: { enableRepositoryHooks: boolean; handlers?: { onPreToolUse: (input: { toolName: string; toolArgs: unknown }) => Promise<CopilotPreToolUseOutput | undefined> } }
  inference?: { providers: CopilotProvider[]; models: CopilotProviderModel[] }
  github?: { capi: { enabled: boolean } }
}

/** onPreToolUse's answer: refuse the call with a reason, or run it with changed arguments. */
export type CopilotPreToolUseOutput = { permissionDecision: 'deny'; permissionDecisionReason: string } | { modifiedArgs: unknown }

export type CopilotSession = {
  sessionId: string
  on: (handler: (e: CopilotEvent) => void) => () => void
  send: (o: { prompt: string; attachments?: { type: 'blob'; data: string; mimeType: string }[]; mode?: 'enqueue' | 'immediate' }) => Promise<string>
  abort: () => Promise<void>
  setModel: (model: string, o?: { reasoningEffort?: string }) => Promise<void>
  disconnect: () => Promise<void>
  rpc?: { timeline?: { compact?: () => Promise<{ success: boolean; summaryContent?: string; error?: unknown }> } }
}

export type CopilotClient = {
  start: () => Promise<void>
  stop: () => Promise<unknown>
  getAuthStatus: () => Promise<{ isAuthenticated: boolean; statusMessage?: string }>
  listModels: () => Promise<CopilotModel[]>
  createSession: (o: CopilotSessionConfig) => Promise<CopilotSession>
  /** a saved session (~/.copilot/session-state/<id>) again, with the same options as a new one; throws when it's gone */
  resumeSession?: (sessionId: string, o: CopilotSessionConfig) => Promise<CopilotSession>
  deleteSession?: (sessionId: string) => Promise<void>
}

/** The parts of the SDK's module copilotSdk() uses. */
export type CopilotModule = {
  CopilotClient: new (o: { mode: 'coding-agent'; runtime: unknown }) => CopilotClient
  RuntimeConnection: { forSpawnedStdio: (o?: { path?: string }) => unknown }
}

const COPILOT_SDK = '@microsoft/copilot-sdk'

async function loadCopilot(): Promise<CopilotModule> {
  try {
    return (await import(COPILOT_SDK)) as CopilotModule
  } catch (err) {
    throw new Error(`symcc on Copilot needs ${COPILOT_SDK}: run npm install in src/hosts/vscode (${(err as Error).message})`)
  }
}

export type CliFs = { exists: (p: string) => boolean; real: (p: string) => string; read: (p: string) => string }
const nodeFs: CliFs = { exists: existsSync, real: p => realpathSync(p), read: p => readFileSync(p, 'utf8') }

/**
 * The owner's copilot CLI: `copilot` on the PATH, else where its installers put it (an editor started from the desktop
 * may have a short PATH). An npm install answers its JavaScript entry, which the SDK runs with this Node.
 */
export function copilotCli(env: Record<string, string | undefined> = process.env, os: string = process.platform, fs: CliFs = nodeFs): string | undefined {
  const win = os === 'win32'
  const { join } = win ? win32 : posix
  const home = env.HOME || env.USERPROFILE || homedir()
  const known = win ? [join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'), join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'npm')] : [join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  const dirs = [...(env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter(Boolean), ...known]
  // an npm install on Windows is a copilot.cmd beside node_modules/@github/copilot, whose package names the entry
  const npmEntry = (dir: string) => {
    const pkg = join(dir, 'node_modules', '@github', 'copilot')
    try {
      const bin = (JSON.parse(fs.read(join(pkg, 'package.json'))) as { bin?: string | Record<string, string> }).bin
      const entry = typeof bin === 'string' ? bin : bin?.copilot
      return entry && fs.exists(join(pkg, entry)) ? join(pkg, entry) : undefined
    } catch {
      return undefined
    }
  }
  for (const dir of dirs) {
    if (!win && fs.exists(join(dir, 'copilot'))) return fs.real(join(dir, 'copilot'))
    if (win && fs.exists(join(dir, 'copilot.exe'))) return join(dir, 'copilot.exe')
    if (win && fs.exists(join(dir, 'copilot.cmd'))) {
      const entry = npmEntry(dir)
      if (entry) return entry
    }
  }
  return undefined
}

const UPDATE_SYMCC = 'In Claude Code: claude plugin marketplace update symcc && claude plugin update symcc@symcc. In Copilot CLI: copilot plugin marketplace update symcc && copilot plugin update symcc@symcc. From a clone: git pull.'

/** The SDK's protocol mismatch in the owner's words, with what to update (undefined: `message` is another error). */
export function protocolWords(message: string, cli: string): string | undefined {
  const m = /SDK supports versions (\d+)-(\d+), but server (?:reports version (\d+)|does not report)/.exec(message)
  if (!m) return undefined
  const [low, high, theirs] = [Number(m[1]), Number(m[2]), m[3] === undefined ? undefined : Number(m[3])]
  const ours = low === high ? `${high}` : `${low} to ${high}`
  if (theirs !== undefined && theirs > high) return `The copilot CLI at ${cli} is newer than this symcc: it speaks protocol ${theirs}, and symcc speaks ${ours}. Update symcc, then restart it. ${UPDATE_SYMCC}`
  return `The copilot CLI at ${cli} is older than this symcc: it speaks protocol ${theirs ?? 'none'}, and symcc speaks ${ours}. Update it with copilot update (or npm install -g @github/copilot), then restart symcc.`
}

const NO_CLI = 'symcc on Copilot runs your copilot CLI, and found none. Install it (npm install -g @github/copilot), sign in with copilot login, then restart symcc. Or set COPILOT_CLI_PATH to it.'

/** The Cursor SDK's tool names, as the host disallows them, in Copilot's built-in tools (a name not here is its own). */
export const COPILOT_TOOLS: Record<string, readonly string[]> = {
  task: ['task', 'read_agent', 'list_agents', 'write_agent'],
  shell: ['bash', 'read_bash', 'write_bash', 'stop_bash', 'list_bash'],
  edit: ['edit', 'create'],
  delete: [],
  applyAgentDiff: [],
  generateImage: [],
  webSearch: ['web_search'],
  webFetch: ['web_fetch'],
}

export const excludedTools = (disallowed: readonly string[]): string[] => [...new Set(disallowed.flatMap(n => COPILOT_TOOLS[n] ?? [n]))]

/** Copilot's tools that type into a running shell (src/hosts/copilot/guard.ts refuses them to symcc's agents). */
const SHELL_INPUT = ['write_bash', 'write_powershell']

/** symcc's guard as Copilot's onPreToolUse hook. */
export const guarded =
  (guard: SdkToolGuard) =>
  async (input: { toolName: string; toolArgs: unknown }): Promise<CopilotPreToolUseOutput | undefined> => {
    const v = await guard({ toolName: input.toolName, toolArgs: input.toolArgs })
    if (!v) return undefined
    return 'deny' in v ? { permissionDecision: 'deny', permissionDecisionReason: v.deny } : { modifiedArgs: v.args }
  }

/** What a plan turn is told first: Copilot's own plan mode waits on the owner to leave it, so a plan turn is a read-only one. */
export const PLAN_NOTE = 'This turn only reads: look, think and answer, but change no files and run nothing that changes anything (a change is refused).'

/** Why a read-only turn refuses Copilot's request `r` (undefined: it may go ahead). */
export function readOnlyRefusal(r: CopilotPermissionRequest): string | undefined {
  const why = 'This turn only reads'
  if (r.kind === 'write') return `${why}: ${r.fileName ?? 'the file'} stays as it is. Say what you would change instead.`
  if (r.kind === 'shell') return !r.hasWriteFileRedirection && r.commands?.length && r.commands.every(c => c.readOnly) ? undefined : `${why}: run only commands that change nothing.`
  if (r.kind === 'mcp' && !r.readOnly) return `${why}: ${r.toolName ?? 'that tool'} may change things.`
  return undefined
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')
const count = (v: unknown) => (typeof v === 'number' ? v : 0)

/**
 * How a session takes the owner's own models: `own` tells one of theirs, `refusal` why the session can't switch to a
 * model (undefined: it can try), `scrub` takes their keys out of the runtime's error text.
 */
type OwnModels = { own: (id: string) => boolean; refusal: (id: string) => string | undefined; scrub: (text: string) => string }

/**
 * One Copilot session as the host's agent. A turn on another model switches the session to it; a switch to or from one
 * of the owner's own models that the session can't make throws NewAgentNeeded, so a new session takes over.
 */
function copilotAgent(session: CopilotSession, model: string, turn: { readOnly: boolean }, mine?: OwnModels): SdkAgent {
  let now: { id: string; effort?: string } = { id: model }
  const useModel = async (m: SdkModel | undefined) => {
    const want = { id: m?.id ?? model, effort: m?.params?.find(p => p.id === 'reasoning')?.value }
    if (want.id === now.id && want.effort === now.effort) return
    const owners = !!mine && (mine.own(want.id) || mine.own(now.id))
    const no = owners ? mine!.refusal(want.id) : undefined
    if (no) throw new NewAgentNeeded(no)
    try {
      await session.setModel(want.id, want.effort ? { reasoningEffort: want.effort } : undefined)
    } catch (err) {
      if (owners) throw new NewAgentNeeded(`GitHub Copilot didn't switch this conversation to it (${short(mine!.scrub((err as Error).message), 200)})`)
      throw err
    }
    now = want
  }
  return {
    id: session.sessionId,
    async send(prompt, so?: SdkSendOptions): Promise<SdkRun> {
      await useModel(so?.model)
      turn.readOnly = so?.mode === 'plan'
      const step = (s: SdkStep) => so?.onStep?.(s)
      const usage: SdkUsage = {}
      const tools = new Map<string, { tool: string; args: string }>()
      const streamedMessages = new Set<string>()
      const streamedReasonings = new Set<string>()
      let pendingMessage = ''
      let pendingReasoning = ''
      let answer = ''
      let error: string | undefined
      let failed: string | undefined
      let live = true
      let finish!: (r: SdkRunResult) => void
      const ended = new Promise<SdkRunResult>(r => (finish = r))
      const off = session.on(e => {
        if (!live) return
        const d = e.data ?? {}
        if (e.type === 'assistant.usage') {
          usage.inputTokens = (usage.inputTokens ?? 0) + count(d.inputTokens)
          usage.outputTokens = (usage.outputTokens ?? 0) + count(d.outputTokens)
          usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + count(d.cacheReadTokens)
          usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + count(d.cacheWriteTokens)
          return
        }
        if (e.agentId) return
        // what the agent says and thinks streams a few words at a time; a message that didn't stream comes whole
        if (e.type === 'assistant.message_delta') {
          const id = text(d.messageId)
          const t = text(d.deltaContent)
          if (t) {
            if (id) streamedMessages.add(id)
            if (t.trim()) failed = undefined
            pendingMessage += t
            step({ kind: 'text', text: t })
          }
        } else if (e.type === 'assistant.reasoning_delta') {
          const id = text(d.reasoningId)
          const t = text(d.deltaContent)
          if (t) {
            if (id) streamedReasonings.add(id)
            pendingReasoning += t
            step({ kind: 'thinking', text: t })
          }
        } else if (e.type === 'assistant.message') {
          const id = text(d.messageId)
          const t = text(d.content)
          if (t.trim()) {
            answer = t
            failed = undefined
          }
          const already = (!!id && streamedMessages.has(id)) || (!!pendingMessage && pendingMessage.trim() === t.trim())
          if (t && !already) step({ kind: 'text', text: t })
          if (t || (id && streamedMessages.has(id))) pendingMessage = ''
        } else if (e.type === 'assistant.reasoning') {
          const id = text(d.reasoningId)
          const t = text(d.content)
          const already = (!!id && streamedReasonings.has(id)) || (!!pendingReasoning && pendingReasoning.trim() === t.trim())
          if (t && !already) step({ kind: 'thinking', text: t })
          if (t || (id && streamedReasonings.has(id))) pendingReasoning = ''
        } else if (e.type === 'tool.execution_start') {
          const call = { tool: text(d.toolName) || 'tool', args: short(argWords(d.arguments), 400) }
          tools.set(text(d.toolCallId), call)
          step({ kind: 'tool', tool: call.tool, callId: text(d.toolCallId), status: 'running', text: call.args })
        } else if (e.type === 'tool.execution_complete') {
          const call = tools.get(text(d.toolCallId)) ?? { tool: 'tool', args: '' }
          const failed = d.success === false
          const why = failed ? text((d.error as { message?: unknown } | undefined)?.message) : ''
          step({ kind: 'tool', tool: call.tool, callId: text(d.toolCallId), status: failed ? 'error' : 'completed', text: call.args + (why ? ` → ${short(why, 300)}` : '') })
        } else if (e.type === 'session.error') {
          const raw = text(d.message) || text((d.error as { message?: unknown } | undefined)?.message) || text(d.error) || text(d.errorType) || 'Copilot failed'
          const kind = text(d.errorType) || text((d.error as { code?: unknown } | undefined)?.code) || text(d.code)
          const said = kind && !raw.toLowerCase().includes(kind.toLowerCase()) && /context|token|length/i.test(kind) ? `${kind}: ${raw}` : raw
          error = mine ? mine.scrub(said) : said
          failed = error
          step({ kind: 'status', text: `error: ${error}` })
        } else if (e.type === 'session.compaction_start') {
          step({ kind: 'status', text: 'summarizing the conversation so far' })
        } else if (e.type === 'session.idle') {
          live = false
          off()
          turn.readOnly = false
          if (!answer && pendingMessage.trim()) answer = pendingMessage
          // a session.error after the last assistant output ends the turn as an error even when earlier steps spoke
          const status = d.aborted === true ? 'cancelled' : failed || (error && !answer) ? 'error' : 'finished'
          finish({ status, result: answer, usage, ...(error ? { error } : {}) })
        }
      })
      // a turn starts with its start, as each run of the Cursor SDK does (its RUNNING status)
      step({ ...TURN_START })
      try {
        const images = so?.images?.length ? { attachments: so.images.map(i => ({ type: 'blob' as const, data: i.data, mimeType: i.mimeType })) } : {}
        await session.send({ prompt: turn.readOnly ? `${PLAN_NOTE}\n\n${prompt}` : prompt, ...images })
      } catch (err) {
        live = false
        off()
        turn.readOnly = false
        if (mine && err instanceof Error) {
          const clean = mine.scrub(err.message)
          if (clean !== err.message) throw new Error(clean)
        }
        throw err
      }
      return {
        // a message sent while the turn runs is taken by it ("immediate"); once it ended, it is a new turn
        async steer(t) {
          if (!live) return 'revert_to_followup'
          await session.send({ prompt: t, mode: 'immediate' })
          return 'complete_delivered'
        },
        cancel: async () => void (live && (await session.abort())),
        wait: () => ended,
      }
    },
    ...(typeof session.rpc?.timeline?.compact === 'function'
      ? {
          async summarize() {
            const compact = session.rpc!.timeline!.compact!
            const usage: SdkUsage = {}
            let hasUsage = false
            const off = session.on(e => {
              if (e.type !== 'assistant.usage') return
              const d = e.data ?? {}
              hasUsage = true
              usage.inputTokens = (usage.inputTokens ?? 0) + count(d.inputTokens)
              usage.outputTokens = (usage.outputTokens ?? 0) + count(d.outputTokens)
              usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + count(d.cacheReadTokens)
              usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + count(d.cacheWriteTokens)
            })
            let settled = false
            const stopUsage = () => {
              if (settled) return
              settled = true
              off()
            }
            let cancel!: () => void
            const cancelled = new Promise<SdkRunResult>(r => (cancel = () => { stopUsage(); r({ status: 'cancelled', ...(hasUsage ? { usage } : {}) }) }))
            const done = compact().then(
              (r): SdkRunResult => {
                stopUsage()
                const u = hasUsage ? { usage } : {}
                if (r.success) return { status: 'finished', result: r.summaryContent ?? '', ...u }
                const why = text(r.error) || text((r.error as { message?: unknown } | undefined)?.message)
                return { status: 'error', error: why ? (mine ? mine.scrub(why) : why) : 'Copilot could not summarize the conversation', ...u }
              },
              (err): SdkRunResult => {
                stopUsage()
                const msg = err instanceof Error ? err.message : text(err) || text((err as { message?: unknown } | undefined)?.message) || String(err)
                return { status: 'error', error: mine ? mine.scrub(msg) : msg, ...(hasUsage ? { usage } : {}) }
              },
            )
            return { cancel: async () => cancel(), wait: () => Promise.race([done, cancelled]) }
          },
        }
      : {}),
    close: () => session.disconnect(),
  }
}

/**
 * `load`: the SDK's module (a test's fake; the real one when absent). `cli`: finds the owner's copilot CLI. `models`:
 * the owner's own providers and keys now (none when absent). `capi` false: only the owner's models, never GitHub
 * Copilot's, so no sign-in is asked for (Cursor's agents run the owner's models this way). `noCli`: what to say when no
 * copilot CLI is found.
 */
export type CopilotSdkOptions = {
  load?: () => Promise<CopilotModule>
  defaultModel?: string
  guard?: Sdk['guard']
  cli?: () => string | undefined
  env?: Record<string, string | undefined>
  models?: () => ModelsConfig
  capi?: boolean
  noCli?: string
}

/** One question to one model of a provider (saved or not), with its key, in a session of its own. */
export type CopilotAsk = { provider: Provider; key?: string; model: string; prompt: string; timeoutMs: number }

/** GitHub Copilot's agents as the host's Sdk; `start` starts the runtime (no sign-in needed), `ask` puts a CopilotAsk. */
export type CopilotSdk = Sdk & { start: () => Promise<void>; ask: (q: CopilotAsk) => Promise<string> }

/** GitHub Copilot's agents as the host's Sdk. One runtime serves every agent; it starts on first use. */
export function copilotSdk(o: CopilotSdkOptions = {}): CopilotSdk {
  let client: Promise<CopilotClient> | undefined
  // whether GitHub Copilot's own models run: the runtime is signed in (asked again for each agent while it isn't)
  let signedIn = false
  // whether the runtime has run a session: one that has is never stopped for want of a sign-in
  let used = false
  const env = o.env ?? process.env
  const config = (): ModelsConfig => o.models?.() ?? { providers: [], keys: {} }
  const runtime = () =>
    (client ??= (async () => {
      const m = await (o.load ?? loadCopilot)()
      const start = async (path?: string) => {
        const c = new m.CopilotClient({ mode: 'coding-agent', runtime: m.RuntimeConnection.forSpawnedStdio(path ? { path } : undefined) })
        try {
          await c.start()
          return c
        } catch (err) {
          await c.stop().catch(() => undefined)
          const words = protocolWords((err as Error).message, path ?? env.COPILOT_CLI_PATH ?? 'COPILOT_CLI_PATH')
          throw words ? new Error(words) : err
        }
      }
      let c: CopilotClient
      if (env.COPILOT_CLI_PATH) c = await start()
      else
        c = await start().catch(async (own: Error) => {
          // no runtime of the SDK's own (editor/serve.mjs has none): the owner's CLI
          if (/protocol/.test(own.message)) throw own
          const cli = (o.cli ?? (() => copilotCli(env)))()
          if (!cli) throw new Error(o.noCli ?? NO_CLI)
          return start(cli)
        })
      return c
    })().catch(err => {
      client = undefined
      throw err
    }))
  /** The runtime, signed in to GitHub Copilot or with models of the owner's own to run instead. */
  const started = async () => {
    const p = runtime()
    const c = await p
    if (o.capi === false || signedIn) return c
    const auth = await c.getAuthStatus()
    signedIn = auth.isAuthenticated
    if (signedIn || providersOn(config().providers).length) return c
    // the next agent tries again: the owner may have signed in since
    if (!used) {
      if (client === p) client = undefined
      await c.stop().catch(() => undefined)
    }
    throw new Error(`GitHub Copilot isn't signed in${auth.statusMessage ? ` (${auth.statusMessage})` : ''}: run \`copilot login\` in a terminal, or set GH_TOKEN, then restart symcc`)
  }
  const defaultModel = o.defaultModel ?? 'auto'
  /** The model a session runs `asked` on when GitHub Copilot's own models are off: one of the owner's (the first for the default). */
  const ownModel = (asked: string, on: readonly Provider[]): string => {
    if (modelOf(asked, on)) return asked
    if (asked === defaultModel && on[0]?.models[0]) return modelKey(on[0], on[0].models[0])
    if (o.capi === false) throw new Error(`${asked} is not one of your own models`)
    throw new Error(`GitHub Copilot isn't signed in, so ${asked} can't run: pick one of your own models for it, or run \`copilot login\` in a terminal (or set GH_TOKEN), then restart symcc`)
  }
  return {
    name: 'Copilot',
    defaultModel,
    ...(o.guard ? { guard: o.guard } : {}),
    async create(a: SdkAgentOptions) {
      const c = await started()
      const { providers, keys } = config()
      const on = providersOn(providers)
      const capi = o.capi !== false && signedIn
      const model = capi ? a.model : ownModel(a.model, on)
      const theirs = new Set(on.flatMap(p => p.models.map(m => modelKey(p, m))))
      const mine: OwnModels = {
        own: id => theirs.has(id) || !!modelOf(id, config().providers),
        refusal: id =>
          theirs.has(id) ? undefined : modelOf(id, config().providers) ? 'it was added after this conversation started' : capi ? undefined : "GitHub Copilot isn't signed in, so only your own models run",
        scrub: t => scrubbed(t, Object.values(keys)),
      }
      const turn = { readOnly: false }
      const project = a.settings?.includes('project') === true
      used = true
      const options: CopilotSessionConfig = {
        clientName: 'symcc',
        model,
        workingDirectory: a.cwd,
        tools: {
          // symcc's prompts name its tools, so they are always there rather than found through Copilot's tool search
          definitions: Object.entries(a.tools).map(([name, t]) => ({
            name,
            description: t.description,
            parameters: t.inputSchema,
            skipPermission: true,
            defer: 'never' as const,
            handler: (args: unknown) => t.execute((args ?? {}) as Record<string, unknown>),
          })),
          // symcc's guard judges each shell command whole, so a guarded agent can't type into a running shell
          excludedTools: excludedTools([...a.disallowedTools, ...(a.guard ? SHELL_INPUT : [])]),
        },
        permissions: {
          onRequest: r => {
            const no = turn.readOnly ? readOnlyRefusal(r) : undefined
            return no ? { kind: 'reject', feedback: no } : { kind: 'approve-once' }
          },
        },
        events: { streaming: true },
        // the project's instructions (AGENTS.md, .github/copilot-instructions.md) and hooks only where the project's settings load
        instructions: { skipCustomInstructions: !project },
        hooks: { enableRepositoryHooks: project, ...(a.guard ? { handlers: { onPreToolUse: guarded(a.guard) } } : {}) },
        ...(on.length ? { inference: copilotInference(on, keys) } : {}),
        ...(capi ? {} : { github: { capi: { enabled: false } } }),
      }
      // a saved conversation goes on where the runtime can resume it (a failed resume throws: the caller makes a new one)
      const resumed = !!a.resume && !!c.resumeSession
      const session = resumed ? await c.resumeSession!(a.resume!, options) : await c.createSession(options)
      const agent = copilotAgent(session, model, turn, o.models ? mine : undefined)
      return resumed ? { ...agent, resumed: true } : agent
    },
    // the account's models first, then the owner's own
    async models() {
      const c = await started()
      const account = o.capi !== false && signedIn ? copilotModels(await c.listModels()) : []
      return [...account, ...providerModelInfos(config().providers).filter(m => !account.some(x => x.id === m.id))]
    },
    async close() {
      const c = await client?.catch(() => undefined)
      await c?.stop()
    },
    start: async () => void (await runtime()),
    // no tool, no GitHub Copilot model, no project instructions: only the provider and the one model; always let go of
    async ask(q) {
      const c = await runtime()
      const provider: Provider = { ...q.provider, off: false, models: q.provider.models.some(m => m.id === q.model) ? q.provider.models : [...q.provider.models, { id: q.model }] }
      const scrub = (t: string) => scrubbed(t, q.key ? [q.key] : [])
      let session: CopilotSession | undefined
      let over = false
      const letGo = async (s: CopilotSession) => {
        await s.abort().catch(() => undefined)
        await s.disconnect().catch(() => undefined)
        await c.deleteSession?.(s.sessionId).catch(() => undefined)
      }
      used = true
      const answer = (async () => {
        const s = await c.createSession({
          clientName: 'symcc',
          model: modelKey(provider, { id: q.model }),
          workingDirectory: tmpdir(),
          tools: { definitions: [], excludedTools: [], availableTools: [] },
          permissions: { onRequest: () => ({ kind: 'reject', feedback: 'Answer in words only.' }) },
          events: { streaming: false },
          instructions: { skipCustomInstructions: true },
          hooks: { enableRepositoryHooks: false },
          inference: copilotInference([provider], q.key ? { [provider.id]: q.key } : {}),
          github: { capi: { enabled: false } },
        })
        if (over) return void (await letGo(s))
        session = s
        const r = await (await copilotAgent(s, modelKey(provider, { id: q.model }), { readOnly: false }, { own: () => true, refusal: () => undefined, scrub }).send(q.prompt)).wait()
        if (r.status !== 'finished' || !r.result?.trim()) throw new Error(typeof r.error === 'string' && r.error ? r.error : 'the model gave no answer')
        return r.result.trim()
      })()
      answer.catch(() => undefined)
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(q.timeoutMs / 1000)} s`)), q.timeoutMs)))
      try {
        return (await Promise.race([answer, late])) ?? ''
      } catch (err) {
        throw new Error(scrub((err as Error).message))
      } finally {
        over = true
        clearTimeout(timer)
        if (session) await letGo(session)
      }
    },
  }
}
