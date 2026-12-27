// The few parts of the Cursor SDK (@cursor/sdk) the Cursor host uses, behind a small interface so tests can hand in a
// fake (src/tests/fake-sdk.ts) and GitHub Copilot's agents can stand in (./copilot.ts). cursorSdk() loads the real SDK on
// first use. It isn't bundled: its license keeps it out of symcc, so ./sdk-fetch.ts fetches it when Node can't find it.
// The SDK asks symcc's guard before each shell command and file write of its agents through two options it reads but
// doesn't publish (providerGuards), so the stream is watched for a command or write it ran without asking.
import type { Host } from '../../engine/engine'
import { loadCursorSdk } from './sdk-fetch'
import { argWords, short } from './steps'

/** A tool served from this process to an agent (the SDK's custom tools): it answers text. */
export type SdkTool = { description: string; inputSchema: Record<string, unknown>; execute: (input: Record<string, unknown>) => Promise<string> }

export type SdkUsage = { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }

/** How a run ended: `status` is "finished", "cancelled" or "error"; `cost` in US dollars, where the SDK says (Claude's). */
export type SdkRunResult = { status: string; result?: string; usage?: SdkUsage; cost?: number; error?: unknown }

/**
 * One turn of an agent. `steer` puts a message into the running turn and answers "complete_delivered" when the turn
 * took it, or "revert_to_followup" when it ended first (then the message is the caller's to send as a new turn).
 */
export type SdkRun = { steer?: (text: string) => Promise<string>; cancel: () => Promise<void>; wait: () => Promise<SdkRunResult> }

/**
 * One step of a turn as the board shows it: what the agent said or thought, a tool it called (`callId` ties a call's
 * start to its end, `status` says which), or the run's status.
 */
export type SdkStep = { kind: 'text' | 'thinking' | 'tool' | 'status'; text: string; tool?: string; callId?: string; status?: 'running' | 'completed' | 'error' }

/** A model as the SDK takes it: its id, and the choice of its parameters (reasoning effort, ...) when it has any. */
export type SdkModel = { id: string; params?: { id: string; value: string }[]; maxMode?: boolean }

/**
 * A model the account can use, as Cursor's model picker shows it: its name, its options (context, reasoning, fast, ...)
 * with the values each can take, and the combinations of them the model has (`variants`, `params` by option id), one
 * of them its default; a `maxMode` variant costs more. `provider`: the name of the owner's own provider it comes from
 * (./providers.ts), which menus group it under; none for the agents' own models.
 */
export type SdkModelInfo = {
  id: string
  label: string
  description?: string
  provider?: string
  options: { id: string; label: string; values: { value: string; label: string }[] }[]
  variants: { params: Record<string, string>; maxMode?: boolean; isDefault?: boolean }[]
}

/** A picture sent with a message: base64 `data` of type `mimeType` (image/png, ...). */
export type SdkImage = { data: string; mimeType: string }

/**
 * `plan`: a read-only turn; `model`: this turn's model, instead of the agent's; `images`: pictures with the message;
 * `onStep`: each step of the turn as it happens; `force`: first end a run the service left open (a new try after it cut
 * one off). Only one turn runs at a time: send waits for none, so the caller keeps them apart.
 * The Cursor SDK keeps a turn's mode for the agent's next turns: a turn sent with no mode after a plan turn is a plan
 * turn too, in which the edit tool writes no file of the project. So a turn that must not be one says `agent`.
 */
export type SdkSendOptions = { mode?: 'agent' | 'plan'; model?: SdkModel; images?: readonly SdkImage[]; onStep?: (s: SdkStep) => void; force?: boolean }

/** `summarize` condenses the conversation to free context (a run, like a turn), where the SDK can; `resumed`: it goes on
 *  with the saved conversation SdkAgentOptions.resume named (absent: a new one). */
export type SdkAgent = { id: string; resumed?: boolean; send: (text: string, o?: SdkSendOptions) => Promise<SdkRun>; summarize?: () => Promise<SdkRun>; close: () => Promise<void> }

/**
 * What an agent's send throws, before anything is sent, when its conversation can't go on on the turn's model (another
 * runtime runs it, or its runtime can't switch to it): a new agent on that model has to take over. `why` in a few words.
 */
export class NewAgentNeeded extends Error {
  constructor(readonly why: string) {
    super(`a new conversation is needed: ${why}`)
  }
}

/** Which of Cursor's own settings an agent loads: the project's rules, skills, AGENTS.md and MCP servers, the plugins'. */
export type SdkSettingSource = 'project' | 'plugins'

/** A tool call an agent is about to make, in its SDK's own tool names and arguments. */
export type SdkToolCall = { toolName: string; toolArgs: unknown }

/** symcc's word on a tool call before it runs: refuse it (the agent reads `deny`), run it with `args` instead, or nothing (it runs). */
export type SdkToolVerdict = { deny: string } | { args: unknown } | undefined

export type SdkToolGuard = (call: SdkToolCall) => Promise<SdkToolVerdict>

/**
 * `disallowedTools` in the Cursor SDK's tool names (shell, edit, delete, webSearch, task, ...), which another SDK maps to
 * its own; `allowedTools`: the only built-in tools the agent gets, in the same names (disallowedTools still wins; "mcp"
 * keeps `tools`, symcc's own), used by the Cursor SDK only: Copilot's keeps its own set less disallowedTools;
 * `settings`: none when absent; `guard`: symcc's check before a call runs: Copilot's SDK asks it before each tool call,
 * Cursor's before each shell command and each file write (providerGuards); `resume`: the id of a saved conversation
 * (an earlier agent's SdkAgent.id) to go on with, where the SDK can (Copilot's, Claude's): create throws when it can't
 * be resumed; an SDK that can't resume makes a new agent.
 */
export type SdkAgentOptions = { model: string; cwd: string; tools: Record<string, SdkTool>; disallowedTools: readonly string[]; allowedTools?: readonly string[]; settings?: readonly SdkSettingSource[]; guard?: SdkToolGuard; resume?: string }

/**
 * `name`: whose agents these are, in the owner's words ("Cursor"); `defaultModel`: the model of an agent nothing names
 * one for; `models` lists the models the account can use, where the SDK can; `close` lets go of what the SDK started;
 * `guard`: symcc's guard for this SDK's tool names, bound to one agent and the folder it runs in (no `agentId`: the
 * lead), handed to each agent as its SdkAgentOptions.guard; absent, nothing is checked before a call runs.
 * `runtimeOf`: which runtime runs model `model`, where the Sdk has more than one (absent: one runs them all); an
 * agent's conversation can't move to a model another runtime runs, and the shell commands of an agent on one where
 * `sandboxed` says false can't be wrapped in symcc's sandbox.
 */
export type Sdk = {
  name: string
  defaultModel: string
  create: (o: SdkAgentOptions) => Promise<SdkAgent>
  models?: () => Promise<SdkModelInfo[]>
  close?: () => Promise<void>
  guard?: (agent: { host: Host; dir: string; agentId?: string }) => SdkToolGuard
  runtimeOf?: (model: string) => { id: string; name: string; sandboxed: boolean }
}

type CursorSdkModule = typeof import('@cursor/sdk')
type SdkMessage = { type: string; [k: string]: unknown }

type ModelListItem = {
  id: string
  displayName: string
  description?: string
  parameters?: { id: string; displayName?: string; values: { value: string; displayName?: string }[] }[]
  variants?: { params: { id: string; value: string }[]; isDefault?: boolean; isMaxMode?: boolean }[]
}

/** The SDK's model list as the host's: names fall back to ids, an option value without a name (fast's "false") is "Off". */
export function modelInfos(list: readonly ModelListItem[]): SdkModelInfo[] {
  return list.map(m => ({
    id: m.id,
    label: m.displayName || m.id,
    ...(m.description ? { description: m.description } : {}),
    options: (m.parameters ?? []).map(p => ({
      id: p.id,
      label: p.displayName || p.id,
      values: p.values.map(v => ({ value: v.value, label: v.displayName || (v.value === 'false' ? 'Off' : v.value) })),
    })),
    variants: (m.variants ?? []).map(v => ({
      params: Object.fromEntries(v.params.map(p => [p.id, p.value])),
      ...(v.isMaxMode ? { maxMode: true } : {}),
      ...(v.isDefault ? { isDefault: true } : {}),
    })),
  }))
}

/** One command for the SDK's shell: its text and the folder it runs in, and more that is passed on as it is. */
export type ShellArgs = { command: string; workingDirectory: string; [k: string]: unknown }

/** What the SDK's shell yields as a command runs ({ type: 'stdout', data }, { type: 'exit', code, ... }, ...). */
export type ShellEvent = { type: string; [k: string]: unknown }

/** The SDK's inner shell, as its local tool provider hands it to shellCoreWrapper (its type isn't published). */
export type ShellCore = {
  execute: (ctx: unknown, args: ShellArgs) => AsyncIterable<ShellEvent>
  getCwd: (...a: unknown[]) => unknown
  getWorkspacePath: (...a: unknown[]) => unknown
}

type ToolCounts = { shell: number; edit: number }

/**
 * One agent's shell commands and file writes: how many the SDK asked symcc's guard about, the ones that ran (their
 * tool call ids: the stream can tell of one call's end twice), and whether the board heard of one it ran without asking.
 */
type Tally = { asked: ToolCounts; ran: { shell: Set<string>; edit: Set<string> }; told: boolean }

/**
 * The two options of the SDK's local tool provider that make it ask symcc's `guard` before each shell command
 * (shellCoreWrapper) and each file write of its edit tool (writeFileMutationGuard); `asked` counts how often each is
 * entered. A refused command doesn't run: the agent gets the reason as its error output, with exit code 1. A command
 * the guard changes (`args`: its command, its workingDirectory) runs changed. A refused write throws, so nothing is
 * written and the agent reads the reason; the SDK can't change a write, so one the guard wants changed is refused. A
 * guard that throws refuses the call too: nothing runs unchecked. Two limits: the SDK makes a new file's missing
 * folders before it asks, so a refused write can leave an empty folder behind, and its delete tool never asks.
 */
export function providerGuards(guard: SdkToolGuard, asked: ToolCounts = { shell: 0, edit: 0 }) {
  const ask = (call: SdkToolCall, what: string): Promise<SdkToolVerdict> =>
    Promise.resolve()
      .then(() => guard(call))
      .catch((err: unknown) => ({ deny: `Refused: symcc couldn't check this ${what} (${short(String((err as Error)?.message ?? err), 200)}).` }))
  return {
    // a plain object with the shell's three members, so a member a later SDK adds fails loudly instead of running a command unchecked
    shellCoreWrapper: (core: ShellCore): ShellCore => ({
      async *execute(ctx, args) {
        asked.shell++
        const v = await ask({ toolName: 'shell', toolArgs: { command: args.command, workingDirectory: args.workingDirectory } }, 'command')
        if (v && 'deny' in v) {
          yield { type: 'stderr', data: `${v.deny}\n` }
          yield { type: 'exit', code: 1, aborted: false, localExecutionTimeMs: 0 }
          return
        }
        const to = v && 'args' in v && v.args && typeof v.args === 'object' ? (v.args as { command?: unknown; workingDirectory?: unknown }) : {}
        const command = typeof to.command === 'string' ? to.command : args.command
        const workingDirectory = typeof to.workingDirectory === 'string' ? to.workingDirectory : args.workingDirectory
        const same = command === args.command && workingDirectory === args.workingDirectory
        return yield* core.execute(ctx, same ? args : { ...args, command, workingDirectory })
      },
      getCwd: (...a) => core.getCwd(...a),
      getWorkspacePath: (...a) => core.getWorkspacePath(...a),
    }),
    writeFileMutationGuard: {
      async runExclusive<T>(path: string, write: () => Promise<T>): Promise<T> {
        asked.edit++
        const v = await ask({ toolName: 'edit', toolArgs: { path } }, 'file write')
        if (v && 'deny' in v) throw new Error(v.deny)
        // the SDK only lets a write be refused or let through: one the guard wants changed doesn't run as it is
        if (v && 'args' in v) throw new Error("Refused: symcc can't change what this file write does, so it doesn't run.")
        return write()
      },
    },
  }
}

/**
 * The board's note when stream message `m` is a shell command that ran, or a file the edit tool wrote, beyond the ones
 * the SDK asked symcc's guard about (`t`): the options it asks through aren't published, so a later SDK could stop
 * reading them. Once per agent, and never for a call that didn't run (a refused command still ran, with exit code 1;
 * a refused write ends as an error).
 */
function uncheckedNote(m: SdkMessage, t: Tally): string | undefined {
  if (m.type !== 'tool_call' || m.status !== 'completed') return undefined
  const r = m.result as { status?: unknown; value?: { exitCode?: unknown } } | undefined
  const tool = m.name === 'shell' && typeof r?.value?.exitCode === 'number' ? 'shell' : m.name === 'edit' && r?.status === 'success' ? 'edit' : undefined
  if (!tool) return undefined
  t.ran[tool].add(String(m.call_id ?? ''))
  if (t.told || t.ran[tool].size <= t.asked[tool]) return undefined
  t.told = true
  return `symcc's check did not run before this agent's ${tool === 'shell' ? 'shell command' : 'file write'}: the Cursor SDK seems to have changed. A worker's files are still checked when its turn ends and at the merge.`
}

/** How long a run's end waits for the rest of its stream (the SDK ends the run a moment before its stream). */
export const STREAM_END_MS = 1000

/** A run of the SDK as the host's SdkRun, its steps going to `onStep` when the run can stream; `tally`: the agent's, when it has symcc's guard (see uncheckedNote). */
function hostRun(run: import('@cursor/sdk').Run, onStep?: (s: SdkStep) => void, tally?: Tally): SdkRun {
  let streamError: string | undefined
  const streamed =
    onStep && run.supports('stream')
      ? (async () => {
          for await (const m of run.stream()) {
            const msg = m as unknown as SdkMessage
            if (
              ((msg.type === 'status' && typeof msg.status === 'string' && msg.status.toLowerCase() === 'error') || msg.type === 'error') &&
              typeof msg.message === 'string' &&
              msg.message.trim()
            ) {
              streamError = msg.message.trim()
            }
            const s = stepOf(msg)
            if (s) onStep(s)
            const note = tally && uncheckedNote(msg, tally)
            if (note) onStep({ kind: 'status', text: note })
          }
        })().catch(() => undefined)
      : undefined
  return {
    ...(run.steer ? { steer: (t: string) => run.steer!(t) } : {}),
    cancel: () => run.cancel(),
    async wait() {
      const r = await run.wait()
      // the run's last steps go before its end, so the turn's answer has them and the next turn none of them
      if (streamed) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([streamed, new Promise<void>(done => (timer = setTimeout(done, STREAM_END_MS)))])
        clearTimeout(timer)
      }
      return { status: r.status, result: r.result, usage: r.usage, error: r.error ?? (r.status !== 'finished' && r.status !== 'cancelled' ? streamError : undefined) }
    },
  }
}

/**
 * Why tool call `m` failed, in a few words ('' when the SDK gives none); undefined: it didn't fail, or hasn't ended. The
 * SDK ends some failed calls as completed, and only their result tells: a file write that failed or that symcc's guard
 * refused (an error with a message), and a shell command that exited with an error (its exit code; a command symcc's
 * guard refused has the reason as its error output).
 */
function failure(m: SdkMessage): string | undefined {
  const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))
  if (m.status === 'error') return m.result === undefined ? '' : text(m.result)
  const r = m.result as { status?: unknown; error?: { message?: unknown }; value?: { exitCode?: unknown; stderr?: unknown } } | undefined
  if (m.status !== 'completed' || !r || typeof r !== 'object') return undefined
  if (r.status === 'error') return typeof r.error?.message === 'string' && r.error.message ? r.error.message : text(r)
  const code = r.value?.exitCode
  if (m.name !== 'shell' || typeof code !== 'number' || code === 0) return undefined
  const said = typeof r.value?.stderr === 'string' ? r.value.stderr.split('\n').find(l => l.trim()) : undefined
  return `exit ${code}${said ? `: ${said.trim()}` : ''}`
}

/** A stream message of the SDK as a step (none for the ones the board has no use for: usage, requests, summaries). */
export function stepOf(m: SdkMessage): SdkStep | undefined {
  // what the agent says and thinks comes a few words at a time: kept as they are, spaces and all (steps.ts joins them)
  if (m.type === 'assistant') {
    const text = ((m.message as { content?: { type: string; text?: string }[] } | undefined)?.content ?? []).map(b => (b.type === 'text' ? (b.text ?? '') : '')).join('')
    return text ? { kind: 'text', text } : undefined
  }
  if (m.type === 'thinking') return typeof m.text === 'string' && m.text ? { kind: 'thinking', text: m.text } : undefined
  if (m.type === 'tool_call') {
    const why = failure(m)
    const status = why !== undefined ? 'error' : m.status === 'completed' ? 'completed' : 'running'
    return { kind: 'tool', tool: String(m.name ?? 'tool'), callId: String(m.call_id ?? ''), status, text: short(argWords(m.args), 400) + (why ? ` → ${short(why, 300)}` : '') }
  }
  if (m.type === 'status' && typeof m.status === 'string') return { kind: 'status', text: [m.status.toLowerCase(), typeof m.message === 'string' ? m.message : ''].filter(Boolean).join(': ') }
  return undefined
}

/**
 * `env`: where the proxy is read from (the process's when absent); `load`: the SDK's module (a test's fake; the real one
 * when absent); `key`: the Cursor API key the owner keeps in the editor now, else the SDK's own sign-in.
 */
export type CursorSdkOptions = { env?: Record<string, string | undefined>; guard?: Sdk['guard']; load?: () => Promise<CursorSdkModule>; key?: () => string | undefined }

/**
 * Cursor's agents as the host's Sdk. Behind a proxy (HTTPS_PROXY), fetch and node:https go through it and the agent
 * streams use HTTP/1.1: before Node 24 neither fetch nor node:https reads HTTPS_PROXY, and node:http2 never can. An
 * agent made with symcc's guard has it asked before each shell command and file write (providerGuards).
 */
export function cursorSdk(o: CursorSdkOptions = {}): Sdk {
  const env = o.env ?? process.env
  let loaded: Promise<CursorSdkModule> | undefined
  const load = () =>
    (loaded ??= (async () => {
      const proxy = env.HTTPS_PROXY || env.https_proxy
      if (proxy) {
        const { setGlobalDispatcher, EnvHttpProxyAgent } = await import('undici')
        setGlobalDispatcher(new EnvHttpProxyAgent())
        const https = (await import('node:https')).default
        const { HttpsProxyAgent } = await import('https-proxy-agent')
        https.globalAgent = new HttpsProxyAgent(proxy) as unknown as typeof https.globalAgent
      }
      const sdk = await (o.load ?? (() => loadCursorSdk(env)))()
      if (proxy) sdk.configureCursorSdk({ local: { useHttp1ForAgent: true } })
      return sdk
    })())
  return {
    name: 'Cursor',
    defaultModel: 'composer-2.5',
    ...(o.guard ? { guard: o.guard } : {}),
    async create(a) {
      const { Agent } = await load()
      const customTools = Object.fromEntries(
        Object.entries(a.tools).map(([name, t]) => [
          name,
          { description: t.description, inputSchema: t.inputSchema as never, execute: (input: Record<string, unknown>) => t.execute(input) },
        ]),
      )
      const tally: Tally = { asked: { shell: 0, edit: 0 }, ran: { shell: new Set(), edit: new Set() }, told: false }
      // the SDK's local tool provider reads providerGuards' two options from resourceProviderOptions, but its published
      // types list only the override*Executor fields there, hence the cast
      const guarded = a.guard ? { resourceProviderOptions: providerGuards(a.guard, tally.asked) as never } : {}
      const local = { cwd: a.cwd, customTools, ...(a.settings?.length ? { settingSources: [...a.settings] } : {}), ...guarded }
      const apiKey = o.key?.()
      const agent = await Agent.create({ model: { id: a.model }, local, disallowedTools: [...a.disallowedTools], ...(a.allowedTools ? { tools: [...a.allowedTools] } : {}), ...(apiKey ? { apiKey } : {}) })
      return {
        id: agent.agentId,
        async send(text, so) {
          const message = so?.images?.length ? { text, images: so.images.map(i => ({ data: i.data, mimeType: i.mimeType })) } : text
          const options = { ...(so?.mode ? { mode: so.mode } : {}), ...(so?.model ? { model: so.model } : {}), ...(so?.force ? { local: { force: true } } : {}) }
          return hostRun(await agent.send(message, Object.keys(options).length ? options : undefined), so?.onStep, a.guard ? tally : undefined)
        },
        ...(typeof agent.summarize === 'function' ? { summarize: async () => hostRun(await agent.summarize()) } : {}),
        close: async () => void (await agent[Symbol.asyncDispose]()),
      }
    },
    async models() {
      const { Cursor } = await load()
      const apiKey = o.key?.()
      return modelInfos((await (apiKey ? Cursor.models.list({ apiKey }) : Cursor.models.list())) as unknown as ModelListItem[])
    },
  }
}
