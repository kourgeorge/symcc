// serve: symcc for an editor, one long-running process per project. The engine with its agents and lead chat on the
// Cursor SDK (./session.ts), or on GitHub Copilot's (--agents copilot, ./copilot.ts), and the board's serve side
// (./board.ts). It speaks JSON lines with the editor extension that starts it: what the extension may rely on is
// ./contract.ts (the command line, the ready line, the webview messages it passes on unread, the editor actions).
// Built to editor/serve.mjs by scripts/build-editor.sh.
// For tests and debugging it also answers these (not part of the contract):
//   {"id":1,"op":"tool","name":"add","input":{...}}  {"id":2,"op":"message","text":"..."}  {"id":3,"op":"view"}
//   {"id":4,"op":"steps"}  {"id":5,"op":"act","task":"T-5","action":"approve"}  {"op":"answer"|"mode"|"scout"|"forget",...}
//   {"op":"slash"|"models"|"worktrees"|"lead-set"|"lead-stop"|"summarize"|"worktree-diff"|"worktree-remove",...}
// In a terminal (stdin is a TTY) it is a small chat instead: a line goes to the lead, "/tool <name> [json]" runs one of
// the lead's tools, "/<command> [args]" a slash command (e.g. /symcc-init), and "/quit" ends.
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { openCursorSession, type CursorSession } from './session'
import { cursorSdk } from './sdk'
import { copilotSdk, type CopilotSdk } from './copilot'
import { claudeSdk } from './claude-agent'
import { claudeGuard, copilotGuard, cursorGuard } from './guard'
import { SDK_KEYS, noSandboxHere, noSandboxHereText, sandboxSetting } from './sandboxes'
import { MODES, PANEL_ACTIONS, openBoard } from './board'
import { afterModels, modelsStore, type ModelsStore } from './models-config'
import { listProviderModels, testProviderModel } from './provider-check'
import { OWN_NO_CLI, routedSdk } from './sdk-router'
import type { LeadChoice, LeadEvent } from './lead'
import type { Sdk, SdkImage, SdkModel } from './sdk'
import { PROTOCOL, type EditorAction, type ModelsConfig, type ReadyEvent, type ServeLine, type Surface } from './contract'
import type { AgentChoice, FromWebview, PanelActionId, PanelMode, ToWebview } from './protocol'
import { manifestVersion } from '../../engine/engine'
import { nodeFs } from '../node/host'

/** The symcc folder this file ships in: src/hosts/vscode/main.ts, its bundle in src/hosts/vscode/dist/, or editor/serve.mjs. */
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, basename(HERE) === 'editor' ? '..' : basename(HERE) === 'dist' ? '../../../..' : '../../..')

/** `--name value` options; a bare option with no value after it is refused. */
export function parseOptions(argv: readonly string[]): Record<string, string> {
  const opts: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) throw new Error(`unexpected word: ${a}`)
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value after it`)
    opts[a.slice(2)] = v
    i++
  }
  return opts
}

/** Whose agents serve can run the lead and the workers on; the first when nothing says. */
export const AGENT_CHOICES: readonly AgentChoice[] = [
  { id: 'cursor', name: 'Cursor' },
  { id: 'copilot', name: 'GitHub Copilot' },
  { id: 'claude', name: 'Claude' },
]

/** What --tool-list, --check-calls and --undo-check leave on: each one is on unless it says "off". */
export function safetyOf(opts: Readonly<Record<string, string>>): { toolList: boolean; checkCalls: boolean; undoCheck: boolean } {
  return { toolList: opts['tool-list'] !== 'off', checkCalls: opts['check-calls'] !== 'off', undoCheck: opts['undo-check'] !== 'off' }
}

/**
 * Whose agents run the lead and the workers: Cursor's when nothing says, with the owner's own models (`models`) on the
 * GitHub Copilot runtime, which Copilot's agents run them on too; `copilot`: that runtime, for a provider's test;
 * `claude`: the Claude Agent SDK on an Anthropic API key, with no symcc sandbox.
 */
export function sdkFor(agents: string | undefined, models: () => ModelsConfig = () => ({ providers: [], keys: {} }), log?: (line: string) => void): { sdk: Sdk; copilot: () => CopilotSdk } {
  if (agents === undefined || agents === 'cursor') {
    const cursor = cursorSdk({ guard: cursorGuard, key: () => models().cursorKey })
    const copilot = () => copilotSdk({ guard: copilotGuard, models, capi: false, noCli: OWN_NO_CLI })
    const sdk = routedSdk({ cursor, copilot: { sdk: copilot, guard: copilotGuard }, providers: () => models().providers, ...(log ? { log } : {}) })
    return { sdk, copilot: sdk.copilot }
  }
  if (agents === 'copilot') {
    const sdk = copilotSdk({ guard: copilotGuard, models })
    return { sdk, copilot: () => sdk }
  }
  if (agents === 'claude') {
    const sdk = claudeSdk({ guard: claudeGuard })
    return { sdk, copilot: () => copilotSdk({ guard: copilotGuard, models, capi: false, noCli: OWN_NO_CLI }) }
  }
  throw new Error(`--agents is one of ${AGENT_CHOICES.map(c => c.id).join(', ')}, not ${agents}`)
}

type Request = { id?: unknown; op?: unknown; name?: unknown; input?: unknown; args?: unknown; text?: unknown; task?: unknown; action?: unknown; need?: unknown; mode?: unknown; model?: unknown; images?: unknown; path?: unknown; file?: unknown; ref?: unknown; n?: unknown; key?: unknown; surface?: unknown; message?: unknown; web?: unknown; ok?: unknown; providers?: unknown; keys?: unknown; links?: unknown; after?: unknown }

/** Whether `r` is the extension's models line (contract.ts ExtensionLine "models"), not the debug request that lists the models. */
const isModelsLine = (r: Request): boolean => r.op === 'models' && (r.providers !== undefined || r.keys !== undefined)

/** Takes a models line into `store`; the debug log hears what came, never a key. */
function takeModels(store: ModelsStore, r: Request, log?: (line: string) => void) {
  const problems = store.set(r)
  const { providers, keys, cursorKey } = store.now()
  log?.(`the owner's providers: ${providers.map(p => `${p.id}${p.off ? ' (off)' : ''}${keys[p.id] ? ' (with a key)' : ''}`).join(', ') || 'none'}${cursorKey ? '; a Cursor API key' : ''}`)
  for (const p of problems) log?.(`symcc.providers: ${p}`)
}

const word = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is missing`)
  return v.trim()
}

/** Runs one request; answers its text. */
async function handle(s: CursorSession, r: Request, stop: () => void): Promise<string> {
  switch (r.op) {
    case 'act': {
      const action = word(r.action, 'action') as PanelActionId
      if (!PANEL_ACTIONS.includes(action)) throw new Error(`unknown action: ${action}`)
      return s.act(word(r.task, 'task'), action, typeof r.text === 'string' ? r.text : '')
    }
    case 'answer':
      return s.answer(word(r.need, 'need'), word(r.text, 'text'))
    case 'mode': {
      const mode = word(r.mode, 'mode') as PanelMode
      if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`)
      return s.mode(mode)
    }
    case 'scout':
      return s.runScout(word(r.name, 'name'))
    case 'forget': {
      if (typeof r.n !== 'number' || !Number.isInteger(r.n) || r.n < 1) throw new Error('forget needs a note number')
      return s.forget(r.n, word(r.key, 'key'))
    }
    case 'tool':
      if (typeof r.name !== 'string') throw new Error('tool needs a name')
      return s.tool(r.name, r.input && typeof r.input === 'object' ? (r.input as Record<string, unknown>) : {})
    case 'command':
      if (typeof r.name !== 'string') throw new Error('command needs a name')
      return s.command(r.name, typeof r.args === 'string' ? r.args : '')
    case 'lead-stop':
      await s.lead.stop()
      return 'stopped'
    case 'summarize':
      return (await s.lead.summarize()) ?? 'summarizing'
    case 'worktree-diff':
      return s.worktrees.diff(word(r.path, 'path'))
    case 'worktree-remove':
      return s.worktrees.remove(word(r.path, 'path'))
    case 'stop':
      stop()
      return 'stopping'
    default:
      throw new Error(`unknown op: ${String(r.op)}`)
  }
}

/** The pictures of a message request (base64 data with its type); anything else in the list is left out. */
const imagesOf = (v: unknown): SdkImage[] =>
  Array.isArray(v) ? v.filter((i): i is SdkImage => !!i && typeof i.data === 'string' && typeof i.mimeType === 'string' && i.mimeType.startsWith('image/')) : []

/** The lead's model and mode in a lead-set request: a model is an id with its options; null goes back to the chat's own. */
function choiceOf(r: Request): Partial<LeadChoice> {
  const c: Partial<LeadChoice> = {}
  if (r.mode === 'agent' || r.mode === 'plan') c.mode = r.mode
  if (r.model === null) c.model = undefined
  else if (r.model && typeof r.model === 'object' && typeof (r.model as SdkModel).id === 'string') {
    const m = r.model as SdkModel
    c.model = { id: m.id, ...(Array.isArray(m.params) ? { params: m.params.filter(p => typeof p?.id === 'string' && typeof p?.value === 'string') } : {}), ...(m.maxMode ? { maxMode: true } : {}) }
  }
  return c
}

/** A lead event as a terminal line. */
function leadLine(e: LeadEvent): string | undefined {
  if (e.type === 'answer') return `\nlead> ${e.text}\n`
  if (e.type === 'error') return `\n[lead error] ${e.text}\n`
  if (e.type === 'stopped') return '\n[lead stopped]\n'
  if (e.type === 'summarized') return `\n[lead summarized] ${e.text}\n`
  if (e.type === 'new-conversation') return `\n[lead] starts a new conversation on ${e.model}: ${e.why}\n`
  if (e.type === 'message' && e.from === 'symcc') return `\n[symcc -> lead] ${e.text.length > 400 ? `${e.text.slice(0, 400)}...` : e.text}`
  return undefined
}

async function main() {
  const opts = parseOptions(process.argv.slice(2))
  const tty = process.stdin.isTTY === true
  const models = modelsStore({ wait: !tty && opts.models === 'stdin' })
  // no key goes out in a line, whatever carries it there (a runtime's error, a step, a chat line)
  const out = (o: ServeLine | Record<string, unknown>) => void process.stdout.write(`${models.scrub(JSON.stringify(o))}\n`)
  const say = (line: string) => void process.stdout.write(`${models.scrub(line)}\n`)
  const debug = process.env.SYMCC_DEBUG ? (line: string) => void process.stderr.write(`[symcc] ${models.scrub(line)}\n`) : undefined
  const leadAgentsId = opts.agents ?? AGENT_CHOICES[0]!.id
  // T-1843: /symcc-web in this window starts the web board on this serve's lead agents (src/engine/app/web-board.ts)
  process.env.SYMCC_SERVE_AGENTS = leadAgentsId
  // T-1988: an extension that does the web-bind action says so; dropped here so a web board's own serve, started from
  // this one, doesn't think its host can bind
  const editorBinds = process.env.SYMCC_EDITOR_WEB_BIND === '1'
  delete process.env.SYMCC_EDITOR_WEB_BIND
  const workerAgentsId = opts['worker-agents']?.trim() || undefined
  if (workerAgentsId && !AGENT_CHOICES.some(c => c.id === workerAgentsId)) {
    throw new Error(`--worker-agents is one of ${AGENT_CHOICES.map(c => c.id).join(', ')}, not ${workerAgentsId}`)
  }
  const engine = sdkFor(leadAgentsId, models.now, debug)
  const sdk = afterModels(engine.sdk, models.ready)
  const sdks = new Map<string, Sdk>([[leadAgentsId, sdk]])
  const resolveSdk = (id: string): Sdk | undefined => {
    const clean = id.trim().toLowerCase()
    if (!AGENT_CHOICES.some(c => c.id === clean)) return undefined
    const cached = sdks.get(clean)
    if (cached) return cached
    const created = afterModels(sdkFor(clean, models.now, debug).sdk, models.ready)
    sdks.set(clean, created)
    return created
  }
  // stdin is read from the start: a models line is taken at once, while the session opens; any other waits for it
  const lines = createInterface({ input: process.stdin, terminal: false })
  const early: string[] = []
  let onLine = (line: string) => {
    if (!tty && line.includes('"models"')) {
      try {
        const r = JSON.parse(line) as Request
        if (isModelsLine(r)) return takeModels(models, r, debug)
      } catch {
        // not JSON: answered once the session is open
      }
    }
    early.push(line)
  }
  let ended = false
  lines.on('line', line => onLine(line))
  lines.on('close', () => ((ended = true), models.giveUp()))
  const asked = sandboxSetting(opts.sandbox, opts['sandbox-writable'], homedir())
  // the workers' sandbox wraps the Cursor SDK's shell calls only (./sandboxes.ts): GitHub Copilot's workers have none
  const effectiveWorkerAgents = workerAgentsId ?? leadAgentsId
  const workerCursor = effectiveWorkerAgents === 'cursor'
  const workerSdkName = workerAgentsId ? (AGENT_CHOICES.find(c => c.id === workerAgentsId)?.name ?? workerAgentsId) : sdk.name
  // why the workers' commands run without the sandbox the owner asked for (said once, when serve starts): the default
  // worker agents are not Cursor's, or this machine can't make one
  const noSandboxWhy = !asked ? undefined : !workerCursor ? `symcc's sandbox is for Cursor's agents only: ${workerSdkName}'s workers run their shell commands without it` : await noSandboxHere()
  const noSandbox = noSandboxWhy === undefined ? undefined : workerCursor ? noSandboxHereText(noSandboxWhy) : `symcc.safety.sandbox is on, but ${noSandboxWhy}.`
  const sandbox = noSandbox ? undefined : asked
  if (noSandbox) debug?.(noSandbox)
  const root = opts.root ?? process.cwd()
  const pluginRoot = opts['plugin-root'] ?? PLUGIN_ROOT
  const safety = safetyOf(opts)
  // the ready line says what became of --sandbox on and the three switches, so an extension that asked knows this symcc heard it
  const ready: ReadyEvent = { event: 'ready', version: await manifestVersion(nodeFs, pluginRoot), protocol: PROTOCOL, ...(asked ? { sandbox: !!sandbox } : {}), safety, models: true, notes: true }
  const env = process.env
  let session: CursorSession | undefined
  const board = openBoard({
    session: () => {
      if (!session) throw new Error('symcc is still starting')
      return session
    },
    root,
    agents: opts.agents ?? AGENT_CHOICES[0]!.id,
    choices: AGENT_CHOICES,
    proxy: env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || '',
    ...(opts['state-dir'] ? { stateDir: opts['state-dir'] } : {}),
    toWebview: (message: ToWebview, surface?: Surface) => out({ event: 'webview', message, ...(surface ? { surface } : {}) }),
    editor: (action: EditorAction) => out({ event: 'editor', action }),
    ...(debug ? { log: debug } : {}),
    modelsKnown: models.known,
    checkProvider: (p, what, model) => (what === 'test' && model ? testProviderModel(p, models.now().keys[p.id], model, engine.copilot) : listProviderModels(p, models.now().keys[p.id])),
  })
  models.onChange(() => {
    if (!session) return
    session.forgetModels()
    void board.modelsChanged()
  })
  const s = (session = await openCursorSession({
    root,
    sdk,
    ...(workerAgentsId ? { workerAgents: workerAgentsId } : {}),
    sdkFor: resolveSdk,
    pluginRoot,
    ...(opts['worker-model'] ? { workerModel: opts['worker-model'] } : {}),
    ...(opts['lead-model'] ? { leadModel: opts['lead-model'] } : {}),
    sessionId: `cursor-${process.pid}`,
    // the lead goes on with its conversation after a window reload, as the chat shows it
    ...(tty ? {} : { leadSession: board.leadSession }),
    onLead: e => (tty ? void (leadLine(e) && say(leadLine(e)!)) : board.onLead(e)),
    onToast: text => (tty ? say(`* ${text}`) : board.onToast(text)),
    onStatus: text => (tty ? text && say(`[status] ${text}`) : undefined),
    onView: view => (tty ? undefined : board.onView(view)),
    onOpen: page => (tty ? undefined : board.onOpen(page)),
    onStep: (agent, step) => (tty ? undefined : board.onStep(agent, step)),
    // T-1988: /symcc-web bind; in a terminal there is no editor to ask
    ...(tty ? {} : { webBind: () => (editorBinds ? (out({ event: 'editor', action: { do: 'web-bind' } }), true) : false) }),
    ...(debug ? { log: debug } : {}),
    // the Cursor SDK's login is not for the workers' commands: the folder it is kept in shows empty to them, and the
    // key in the environment is dropped from theirs
    ...(sandbox ? { sandbox: { ...sandbox, hide: [join(homedir(), '.cursor', 'sdk')], unset: SDK_KEYS } } : {}),
    ...(asked && noSandboxWhy !== undefined ? { noSandbox: { why: noSandboxWhy, write: asked.write } } : {}),
    ...safety,
    agents: AGENT_CHOICES.find(c => c.id === leadAgentsId) ?? AGENT_CHOICES[0]!,
    ...(workerAgentsId ? { workerAgentChoice: AGENT_CHOICES.find(c => c.id === workerAgentsId) } : {}),
  }))
  let stopping: Promise<void> | undefined
  const stop = (why?: string) =>
    void (stopping ??= s
      .close(why)
      .catch(err => void process.stderr.write(`[symcc] close failed: ${models.scrub((err as Error).message)}\n`))
      // T-1843: the chat written just before (chat.json) is on disk before serve exits
      .then(() => board.idle())
      .finally(() => process.exit(0)))
  process.on('SIGTERM', () => stop('the editor stopped symcc'))
  process.on('SIGINT', () => stop('symcc got Ctrl-C'))
  // an editor that went away no longer reads stdout
  process.stdout.on('error', () => stop('the editor closed symcc'))

  /** Takes the lines that waited for the session, then each new one, with `take`; stops once stdin ended. */
  const listen = (take: (line: string) => void) => {
    onLine = take
    for (const line of early.splice(0)) take(line)
    lines.on('close', () => stop('the editor closed symcc'))
    if (ended) stop('the editor closed symcc')
  }
  if (!tty) {
    out(ready)
    if (noSandbox) out({ event: 'editor', action: { do: 'notify', level: 'warning', text: noSandbox } })
    // T-1843: --note (from the web board, src/hosts/web/serve-web.ts; not part of the contract) is one line the chat
    // shows once it has loaded what was kept, such as why its agents can't run
    void board
      .start()
      .then(() => opts.note?.trim() && board.onLead({ type: 'retry', text: opts.note.trim() }))
      .catch(err => debug?.(`the board didn't start: ${(err as Error).message}`))
    listen(line => {
      if (!line.trim()) return
      let r: Request
      try {
        r = JSON.parse(line) as Request
      } catch {
        return out({ ok: false, error: 'not JSON' })
      }
      if (isModelsLine(r)) return takeModels(models, r, debug)
      if (r.op === 'webview') {
        if ((r.surface !== 'panel' && r.surface !== 'side') || !r.message || typeof r.message !== 'object') return
        return void board.fromWebview(r.message as FromWebview, r.surface, { web: r.web === true }).catch(err => debug?.(`a webview message failed: ${(err as Error).message}`))
      }
      if (r.op === 'confirmed') return typeof r.id === 'number' && board.confirmed(r.id, r.ok === true)
      if (r.op === 'say') {
        if (typeof r.text !== 'string' || !r.text.trim()) return
        return void board.say(r.text).catch(err => out({ event: 'editor', action: { do: 'notify', level: 'warning', text: (err as Error).message } }))
      }
      if (r.op === 'note') {
        if (typeof r.text !== 'string') return
        const links = Array.isArray(r.links) ? r.links.filter((l): l is string => typeof l === 'string') : []
        return board.note(r.text, links, typeof r.after === 'string' ? r.after : '')
      }
      if (r.op === 'view') return out({ id: r.id ?? null, ok: true, view: s.view() })
      if (r.op === 'steps') return out({ id: r.id ?? null, ok: true, steps: s.steps() })
      const answer = (p: Promise<Record<string, unknown>>) => void p.then(a => out({ id: r.id ?? null, ok: true, ...a })).catch(err => out({ id: r.id ?? null, ok: false, error: (err as Error).message }))
      if (r.op === 'message') {
        if (typeof r.text !== 'string' || !r.text.trim()) return out({ id: r.id ?? null, ok: false, error: 'message needs text' })
        return answer(s.message(r.text, imagesOf(r.images)).then(m => ({ text: m.said ?? 'sent', said: m.said ?? null })))
      }
      if (r.op === 'slash') return answer(s.slash().then(slash => ({ slash })))
      if (r.op === 'models') return answer(s.models().then(list => ({ models: list })))
      if (r.op === 'worktrees') return answer(s.worktrees.list().then(worktrees => ({ worktrees })))
      if (r.op === 'worktree-base') return answer(Promise.resolve().then(() => s.worktrees.base(word(r.path, 'path'), word(r.file, 'file'))))
      if (r.op === 'git-show') return answer(Promise.resolve().then(async () => ({ text: await s.worktrees.show(word(r.path, 'path'), word(r.ref, 'ref'), word(r.file, 'file')) })))
      if (r.op === 'lead-set') return answer(Promise.resolve({ lead: s.lead.configure(choiceOf(r)) }))
      handle(s, r, () => stop())
        .then(text => out({ id: r.id ?? null, ok: true, text }))
        .catch(err => out({ id: r.id ?? null, ok: false, error: (err as Error).message }))
    })
    return
  }
  say(`symcc on ${sdk.name}, project ${opts.root ?? process.cwd()}. Type to the lead; /tool <name> [json], /<command> [args], /quit.`)
  if (noSandbox) say(`* ${noSandbox}`)
  listen(line => {
    const t = line.trim()
    if (!t) return
    const run = async (): Promise<string | undefined> => {
      if (t === '/quit') return void stop()
      const tool = /^\/tool\s+(\S+)\s*(.*)$/.exec(t)
      if (tool) return s.tool(tool[1]!, tool[2] ? (JSON.parse(tool[2]) as Record<string, unknown>) : {})
      const cmd = /^\/(\S+)\s*(.*)$/.exec(t)
      if (cmd) return s.command(cmd[1]!, cmd[2] ?? '')
      return (await s.message(t)).said
    }
    run()
      .then(text => text && say(text))
      .catch(err => say(`error: ${(err as Error).message}`))
  })
}

main().catch(err => {
  process.stderr.write(`symcc: ${(err as Error).stack ?? err}\n`)
  process.exit(1)
})
