// daemon: symcc's own lead and engine with no editor, driven by lines in and out (T-1664). Meant for tmux, reached from
// the phone over SSH:  bun src/hosts/vscode/daemon.ts --root <project> [--agents cursor|copilot|claude|direct] [--worker-agents ...]
//   [--lead-model <m>] [--worker-model <m>] [--sandbox on]
// A line goes to the lead, "/<command> [args]" runs a slash command (e.g. /symcc, /symcc-init), "/quit" ends.
// It prints the lead's answers, errors and toasts, and one "T-n needs you: <title>" line when a task starts to need you.
// It is not part of the editor build (scripts/build-editor.sh) and no other file imports it.
import { readFileSync, statSync } from 'node:fs'
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { openCursorSession, CURSOR_FEATURES, type CursorSession } from './session'
import { cursorSdk } from './sdk'
import { copilotSdk } from './copilot'
import { claudeSdk } from './claude-agent'
import { claudeGuard, copilotGuard, cursorGuard } from './guard'
import { SDK_KEYS, noSandboxHere, noSandboxHereText, sandboxSetting } from './sandboxes'
import { afterModels, modelsStore, scrubbed } from './models-config'
import { directSdk } from './direct'
import { DIRECT_TOOL_DEFS, runDirectTool } from './direct-tools'
import { modelOf, providersFrom } from './providers'
import { OWN_NO_CLI, routedSdk } from './sdk-router'
import type { LeadEvent } from './lead'
import type { Sdk } from './sdk'
import type { PanelView } from './protocol'
import { S } from '../../engine/engine'

const AGENT_IDS = ['cursor', 'copilot', 'claude']
/** --agents also takes "direct": symcc's own lead on an OpenAI-compatible provider (its workers are cursor, copilot or claude) */
const LEAD_IDS = [...AGENT_IDS, 'direct']

export type DaemonOptions = {
  sdk: Sdk
  /** the lines the owner types (a TTY or a pipe) */
  input: NodeJS.ReadableStream
  /** where it prints */
  output: { write: (text: string) => unknown }
  /** the project folder */
  root: string
  workerAgents?: string
  sdkFor?: (id: string) => Sdk | undefined
  leadModel?: string
  workerModel?: string
  pluginRoot?: string
  sessionId?: string
  /** --sandbox on, and the folders it may also write */
  sandbox?: string
  sandboxWritable?: string
  /** removes secrets from every printed line */
  scrub?: (text: string) => string
  log?: (line: string) => void
  /** each board view the session publishes (for tests) */
  onView?: (view: PanelView) => void
}

/** A lead event as a printed line. */
function leadLine(e: LeadEvent): string | undefined {
  if (e.type === 'answer') return `\nlead> ${e.text}\n`
  if (e.type === 'error') return `\n[lead error] ${e.text}\n`
  if (e.type === 'stopped') return '\n[lead stopped]\n'
  if (e.type === 'summarized') return `\n[lead summarized] ${e.text}\n`
  if (e.type === 'new-conversation') return `\n[lead] starts a new conversation on ${e.model}: ${e.why}\n`
  if (e.type === 'message' && e.from === 'symcc') return `\n[symcc -> lead] ${e.text.length > 400 ? `${e.text.slice(0, 400)}...` : e.text}`
  return undefined
}

/** Runs the daemon until /quit, the end of input, or another session already drives; answers the exit code. */
export async function runDaemon(o: DaemonOptions): Promise<number> {
  const scrub = o.scrub ?? ((t: string) => t)
  const say = (line: string) => void o.output.write(`${scrub(line)}\n`)
  const asked = sandboxSetting(o.sandbox, o.sandboxWritable, homedir())
  // workers run on the lead's SDK when nothing else is named (as in session.ts and main.ts)
  const workerCursor = (o.workerAgents?.trim().toLowerCase() || o.sdk.name.toLowerCase()) === 'cursor'
  const noSandboxWhy = !asked ? undefined : !workerCursor ? "symcc's sandbox is for Cursor's agents only: the workers run their shell commands without it" : await noSandboxHere()
  const noSandbox = noSandboxWhy === undefined ? undefined : workerCursor ? noSandboxHereText(noSandboxWhy) : `symcc.safety.sandbox is on, but ${noSandboxWhy}.`
  const sandbox = noSandbox ? undefined : asked

  // the same rule as notifyNew in board.ts: what needs the owner and wasn't seen before; the first view only sets the start
  const seenNeeds = new Set<string>()
  let firstView = true
  const notifyNew = (v: PanelView) => {
    const fresh = v.needs.filter(x => !seenNeeds.has(x.id))
    for (const x of v.needs) seenNeeds.add(x.id)
    for (const id of [...seenNeeds]) if (!v.needs.some(x => x.id === id)) seenNeeds.delete(id)
    if (firstView || !fresh.length) return
    const first = fresh[0]!
    say(fresh.length === 1 ? `${first.id} needs you: ${first.title}` : `${fresh.length} things need you, first ${first.id}: ${first.title}`)
  }

  const s: CursorSession = await openCursorSession({
    root: o.root,
    sdk: o.sdk,
    ...(o.workerAgents ? { workerAgents: o.workerAgents } : {}),
    ...(o.sdkFor ? { sdkFor: o.sdkFor } : {}),
    ...(o.pluginRoot ? { pluginRoot: o.pluginRoot } : {}),
    ...(o.workerModel ? { workerModel: o.workerModel } : {}),
    ...(o.leadModel ? { leadModel: o.leadModel } : {}),
    sessionId: o.sessionId ?? `daemon-${process.pid}`,
    features: { ...CURSOR_FEATURES, panel: false, wakeLead: 'now' },
    onLead: e => void (leadLine(e) && say(leadLine(e)!)),
    onToast: text => say(`* ${text}`),
    onView: v => {
      notifyNew(v)
      firstView = false
      o.onView?.(v)
    },
    ...(o.log ? { log: o.log } : {}),
    ...(sandbox ? { sandbox: { ...sandbox, hide: [join(homedir(), '.cursor', 'sdk')], unset: SDK_KEYS } } : {}),
    ...(asked && noSandboxWhy !== undefined ? { noSandbox: { why: noSandboxWhy, write: asked.write } } : {}),
  })

  // like `serve` on the Node host: wait for the start, and never take driving from another session
  for (const until = Date.now() + 120_000; !(S.startupDone || S.guardOnly) && Date.now() < until; ) await new Promise(r => setTimeout(r, 50))
  if (!S.fresh && S.enabledNow && !S.driving) {
    say('another session already drives this board; the daemon does not take driving away')
    await s.close('the daemon cannot drive').catch(() => undefined)
    return 1
  }
  say(`symcc daemon on ${o.sdk.name}, project ${o.root}. Type to the lead; /<command> [args], /quit.`)
  if (S.fresh) say('no symcc board here yet: run /symcc-init')
  if (noSandbox) say(`* ${noSandbox}`)

  const lines = createInterface({ input: o.input, terminal: false })
  const work = new Set<Promise<unknown>>()
  const quit = new Promise<void>(done => {
    lines.on('close', done)
    lines.on('line', line => {
      const t = line.trim()
      if (!t) return
      if (t === '/quit') return void lines.close()
      const run = async (): Promise<string | undefined> => {
        const cmd = /^\/(\S+)\s*(.*)$/.exec(t)
        if (cmd) return s.command(cmd[1]!, cmd[2] ?? '')
        return (await s.message(t)).said
      }
      const p = run()
        .then(text => void (text && say(text)))
        .catch(err => say(`error: ${(err as Error).message}`))
        .finally(() => work.delete(p))
      work.add(p)
    })
  })
  await quit
  await Promise.all([...work])
  await s.close('the daemon stopped').catch(err => say(`close failed: ${(err as Error).message}`))
  return 0
}

/** The same SDKs main.ts builds (Cursor's with the Copilot runtime for providers, or Copilot's alone). */
function sdkFor(agents: string, models: ReturnType<typeof modelsStore>): Sdk {
  if (agents === 'cursor') {
    const cursor = cursorSdk({ guard: cursorGuard, key: () => models.now().cursorKey })
    const copilot = () => copilotSdk({ guard: copilotGuard, models: models.now, capi: false, noCli: OWN_NO_CLI })
    return routedSdk({ cursor, copilot: { sdk: copilot, guard: copilotGuard }, providers: () => models.now().providers })
  }
  if (agents === 'copilot') return copilotSdk({ guard: copilotGuard, models: models.now })
  if (agents === 'claude') return claudeSdk({ guard: claudeGuard })
  throw new Error(`--agents is one of ${AGENT_IDS.join(', ')}, not ${agents}`)
}

/** The options the daemon reads; any other --name is refused. */
export const DAEMON_OPTIONS = ['root', 'agents', 'worker-agents', 'lead-model', 'worker-model', 'providers', 'sandbox', 'sandbox-writable']

/** The command line as options; throws a one-line message for a wrong word or a wrong agents id. */
export function daemonArgs(argv: string[]): { opts: Record<string, string>; lead: string; worker: string | undefined } {
  const opts: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 2) {
    const a = argv[i]!
    const v = argv[i + 1]
    if (!a.startsWith('--')) throw new Error(`unexpected word: ${a}`)
    if (!DAEMON_OPTIONS.includes(a.slice(2))) throw new Error(`unknown option ${a} (one of ${DAEMON_OPTIONS.map(o => `--${o}`).join(', ')})`)
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value after it`)
    opts[a.slice(2)] = v
  }
  const lead = (opts.agents ?? 'cursor').trim().toLowerCase()
  if (!LEAD_IDS.includes(lead)) throw new Error(`--agents is one of ${AGENT_IDS.join(', ')}, not ${lead}`)
  const worker = opts['worker-agents']?.trim().toLowerCase() || undefined
  if (worker && !AGENT_IDS.includes(worker)) throw new Error(`--worker-agents is one of ${AGENT_IDS.join(', ')}, not ${worker}`)
  if (lead === 'direct' && !worker) throw new Error('--agents direct needs --worker-agents cursor, copilot or claude (workers must edit files)')
  return { opts, lead, worker }
}

/** The environment variable a provider's key is read from: SYMCC_KEY_<PROVIDER ID> (upper case, "-" as "_"). Nothing else (OPENAI_API_KEY is never read): a key goes only to the provider it was set for. */
export const keyVariable = (id: string): string => `SYMCC_KEY_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`

/** What the direct lead's read-only tools read the project with (plain Node files). */
const nodeFs = {
  read: (p: string) => readFile(p, 'utf8'),
  stat: async (p: string, options?: { resolve: boolean }) => {
    const l = await lstat(p)
    const st = await stat(p).catch(() => l)
    return { kind: st.isDirectory() ? ('dir' as const) : st.isFile() ? ('file' as const) : ('other' as const), size: st.size, mtimeMs: st.mtimeMs, isLink: l.isSymbolicLink(), ...(options?.resolve ? { realPath: await realpath(p) } : {}) }
  },
  list: async (p: string) =>
    Promise.all(
      (await readdir(p)).map(async name => {
        const l = await lstat(`${p}/${name}`)
        const st = await stat(`${p}/${name}`).catch(() => l)
        return { name, kind: st.isDirectory() ? ('dir' as const) : st.isFile() ? ('file' as const) : ('other' as const), size: st.size, mtimeMs: st.mtimeMs, isLink: l.isSymbolicLink() }
      }),
    ),
}

/**
 * The lead for --agents direct: the provider and model --lead-model names (from the --providers file, a symcc.providers
 * list with no keys) on directSdk, with symcc's tools and the read-only ones. The key comes from the environment only.
 * Throws a one-line message for a missing option, a file that can't be read, or an unknown provider or model.
 */
export function directLead(opts: Record<string, string>, root: string, env: Record<string, string | undefined>, fetchFn?: typeof fetch): { sdk: Sdk; key: string | undefined } {
  const file = opts.providers
  const pick = opts['lead-model']
  if (!file) throw new Error('--agents direct needs --providers <file> (a JSON list like symcc.providers, with no keys)')
  if (!pick) throw new Error('--agents direct needs --lead-model <provider id>/<model id>')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(resolve(file), 'utf8'))
  } catch (e) {
    throw new Error(`--providers ${file} can't be read as JSON: ${(e as Error).name === 'SyntaxError' ? 'not valid JSON' : 'no such file'}`)
  }
  const { providers } = providersFrom(raw)
  const found = modelOf(pick, providers)
  if (!found) {
    const prov = providers.find(p => pick.startsWith(`${p.id}/`))
    throw new Error(prov ? `--lead-model: provider ${prov.id} has no model ${pick.slice(prov.id.length + 1)} (one of ${prov.models.map(m => m.id).join(', ')})` : `--lead-model: no provider for ${pick} (providers: ${providers.map(p => p.id).join(', ') || 'none'})`)
  }
  const { provider } = found
  if (provider.type !== 'openai') throw new Error(`--lead-model: provider ${provider.id} is type ${provider.type}; --agents direct needs an OpenAI-compatible one (type openai)`)
  const key = env[keyVariable(provider.id)]?.trim() || undefined
  const inner = directSdk(provider, pick, { ...(key ? { key } : {}), ...(fetchFn ? { fetch: fetchFn } : {}) })
  const sdk: Sdk = {
    ...inner,
    async create(a) {
      const read = Object.fromEntries(
        DIRECT_TOOL_DEFS.map(d => [d.name, { description: d.description, inputSchema: d.inputSchema, execute: async (input: Record<string, unknown>) => (await runDirectTool(nodeFs, root, d.name, input))?.text ?? '' }]),
      )
      return inner.create({ ...a, tools: { ...a.tools, ...read } })
    },
  }
  return { sdk, key }
}

/** A startup error as it is printed: one line, or the stack when SYMCC_DEBUG is set. */
export function startupError(err: unknown, debug = !!process.env.SYMCC_DEBUG): string {
  const e = err as Error
  return `symcc: ${debug ? (e?.stack ?? err) : (e?.message ?? err)}`
}

/** The project folder: --root (or the current folder) made absolute; throws a one-line error when it isn't an existing folder. */
export function daemonRoot(opts: Record<string, string>): string {
  const root = resolve(opts.root ?? process.cwd())
  let isDir = false
  try {
    isDir = statSync(root).isDirectory()
  } catch {}
  if (!isDir) throw new Error(`--root ${root} is not a folder`)
  return root
}

async function main(): Promise<number> {
  const { opts, lead, worker } = daemonArgs(process.argv.slice(2))
  const root = daemonRoot(opts)
  const models = modelsStore({ wait: false })
  const sdks = new Map<string, Sdk>()
  const resolveSdk = (id: string): Sdk | undefined => {
    const clean = id.trim().toLowerCase()
    if (!AGENT_IDS.includes(clean)) return undefined
    if (!sdks.has(clean)) sdks.set(clean, afterModels(sdkFor(clean, models), models.ready))
    return sdks.get(clean)
  }
  const direct = lead === 'direct' ? directLead(opts, root, process.env) : undefined
  const sdk = direct ? direct.sdk : resolveSdk(lead)
  if (!sdk) throw new Error(`--agents is one of ${AGENT_IDS.join(', ')}, not ${lead}`)
  const scrub = direct?.key ? (t: string) => scrubbed(models.scrub(t), [direct.key!]) : models.scrub
  const debug = process.env.SYMCC_DEBUG ? (line: string) => void process.stderr.write(`[symcc] ${scrub(line)}\n`) : undefined
  // a signal ends the input, so the daemon closes its session the same way /quit does
  const input = new PassThrough()
  process.stdin.pipe(input)
  for (const name of ['SIGINT', 'SIGTERM'] as const) process.on(name, () => input.end())
  return runDaemon({
    sdk,
    sdkFor: resolveSdk,
    input,
    output: process.stdout,
    root,
    ...(worker ? { workerAgents: worker } : {}),
    ...(opts['lead-model'] ? { leadModel: opts['lead-model'] } : {}),
    ...(opts['worker-model'] ? { workerModel: opts['worker-model'] } : {}),
    ...(opts.sandbox ? { sandbox: opts.sandbox } : {}),
    ...(opts['sandbox-writable'] ? { sandboxWritable: opts['sandbox-writable'] } : {}),
    scrub,
    ...(debug ? { log: debug } : {}),
  })
}

// started directly (not imported by a test): ends when the daemon does
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    code => process.exit(code),
    err => (process.stderr.write(`${startupError(err)}\n`), process.exit(1)),
  )
}
