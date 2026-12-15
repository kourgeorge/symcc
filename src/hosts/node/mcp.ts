// symcc's lead tools as an MCP server (stdio), so any MCP client (Codex, ...) can be the lead (T-1679).
//   bun src/hosts/node/mcp.ts [--root <project>] [--claude <bin>] [--model <model>]
// JSON-RPC 2.0, one message per line (the MCP stdio transport); it answers initialize, ping, tools/list and tools/call.
// Stdout carries only MCP messages; every log line goes to stderr.
// T-1698: this server NEVER drives the board (it dies with the client's turn). Only `symcc serve` runs the work: this
// server's tools change the board through the normal lock, news reads the log serve wrote, and it never touches lead.json.
// News (T-1680): each update for the lead is pushed as notifications/resources/updated (symcc://news) and kept in
// .symcc/lead-news.jsonl; the news tool returns what came after an id.
import { claudeRunner, TOOLS, leadGuideText, leadNewsSince, S, load, parseLead, LEAD_STALE_MS } from '../../engine/engine'
import { stdin } from 'node:process'
import { resolve } from 'node:path'
import { stat } from 'node:fs/promises'
import { nodeProcessSystem } from './system'
import { openSession, leadTool, slashCommand, closeSession, type NodeSession } from './session'
import { PLUGIN_ROOT } from './host'

/** The options (--name value); main.ts is not imported, it would run the CLI. */
function parseArgs(argv: readonly string[]): { opts: Record<string, string> } {
  const opts: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 2) {
    const a = argv[i]!
    const v = argv[i + 1]
    if (!a.startsWith('--') || v === undefined || v.startsWith('--')) throw new Error(`${a} needs to be --name <value>`)
    if (!MCP_OPTIONS.includes(a.slice(2))) throw new Error(`unknown option ${a}`)
    opts[a.slice(2)] = v
  }
  return { opts }
}

const MCP_OPTIONS = ['root', 'claude', 'model']

type Json = Record<string, unknown>
type Tool = { name: string; description: string; inputSchema: unknown }

const EXTRA_TOOLS: Tool[] = [
  {
    name: 'guide',
    description: "The lead's guide: how to run this board (what the tools are for, when to add tasks, how to answer the owner). Read it first.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'command',
    description: 'Run a slash command, e.g. name "symcc-settings" with args "mode review", or "symcc-init" to set up a board.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'The command without the slash, e.g. symcc-settings.' }, args: { type: 'string', description: 'Its arguments as one line.' } } },
  },
  {
    name: 'news',
    description: 'What happened on the board while you were away (T-1680): the updates after `since` (an id from an earlier call), oldest first, at most 20, and `last`, the id to pass next time. With no `since`, the latest few. Call it at the start of each turn, and after a symcc://news notification.',
    inputSchema: { type: 'object', properties: { since: { type: 'number', description: 'The last id you saw.' } } },
  },
]

const NEWS_URI = 'symcc://news'

/** The tools the server offers: every lead tool as it is, then guide and command. */
function mcpTools(): Tool[] {
  return [...(TOOLS() as Tool[]).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })), ...EXTRA_TOOLS]
}

/** Waits for the session start, then says why the board can't be used from here ('' = it can). */
async function boardWhyNot(s: NodeSession, root: string): Promise<string> {
  for (const until = Date.now() + 120_000; !(S.startupDone || S.guardOnly) && Date.now() < until; ) await s.host.clock.sleep(100)
  if (S.fresh) return `no symcc board in ${S.root || root} yet; run the command tool with symcc-init`
  const bad = await load(s.host).then(() => '', (err: unknown) => (err as Error).message)
  if (bad) return bad
  if (!S.enabledNow) return 'symcc is disabled for this project; the command tool with symcc-enable turns it on'
  return ''
}

async function main(): Promise<number> {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`error: ${(err as Error).message} (usage: mcp.ts [--root <project>] [--claude <bin>] [--model <model>])`)
    return 2
  }
  const { opts } = args
  const root = resolve(opts.root ?? process.cwd())
  if (!(await stat(root).then(st => st.isDirectory(), () => false))) {
    console.error(`error: --root ${root} is not a folder`)
    return 2
  }
  // a stray console.log from the engine must never reach the client as a non-JSON line
  console.log = (...a: unknown[]) => console.error(...a)
  const out = (m: Json) => void process.stdout.write(`${JSON.stringify(m)}\n`)
  const runner = claudeRunner(nodeProcessSystem, { ...(opts.claude ? { bin: opts.claude } : {}), ...(opts.model ? { model: opts.model } : {}) })
  const sessionId = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const s = await openSession({ root, runner, follow: true, sessionId }) // T-1698: never drives
  const why = await boardWhyNot(s, root)
  if (why) console.error(`symcc mcp: ${why}`)
  // T-1698: whether a `symcc serve` session drives is asked per call (serve may start or stop while this server lives)
  const serveRuns = async (): Promise<boolean> => Date.now() - (parseLead(await s.host.fs.read(`${S.root || root}/${S.N.leadFile}`).catch(() => null))?.heartbeat ?? 0) < LEAD_STALE_MS
  const noServe = `no \`symcc serve\` is running here, so nothing starts; start it with \`bun ${PLUGIN_ROOT}/src/hosts/node/main.ts serve --root ${S.root || root}\`.`
  const drivenBy = why
    ? `This server does not drive the board: ${why}.`
    : `This server never drives the board: a \`symcc serve\` session does the work (starts, checks, merges), so it keeps going between your turns. Every tool here works and changes the board. If ${noServe}`
  const instructions = `symcc is a task board with workers. You are its lead: call the guide tool first, then use the board, add and other tools. The command tool runs slash commands (symcc-settings, ...). ${drivenBy} The board's news (tasks that finished, questions for you) is kept in order: call the news tool at the start of each turn, and again after a notifications/resources/updated for ${NEWS_URI}; pass the \`last\` it gave you as \`since\` so you miss nothing.`

  const text = (t: string, isError = false): Json => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) })
  const call = async (name: string, input: Json): Promise<Json> => {
    if (name === 'guide') return text((await leadGuideText(s.host).catch(() => undefined)) ?? `${S.N.name}'s guide is not available now (${why || 'symcc is off for this project'}).`)
    if (name === 'command') {
      const cmd = typeof input.name === 'string' ? input.name.replace(/^\//, '') : ''
      if (!cmd) return text('command needs a name, e.g. symcc-settings', true)
      return text(await slashCommand(s, cmd, typeof input.args === 'string' ? input.args : ''))
    }
    const running = await serveRuns()
    if (name === 'news') return text(JSON.stringify({ ...(await leadNewsSince(s.host, typeof input.since === 'number' ? input.since : undefined)), ...(running ? {} : { note: noServe }) }))
    const r = await leadTool(s, name, input)
    return text(!running && name === 'board' ? `${noServe}\n\n${r}` : r, r.startsWith('refused: '))
  }

  const handle = async (msg: Json): Promise<void> => {
    const id = msg.id as string | number | undefined
    const method = msg.method
    if (typeof method !== 'string') return
    if (id === undefined) return // a notification (initialized, cancelled, ...): no answer
    const fail = (code: number, message: string) => out({ jsonrpc: '2.0', id, error: { code, message } })
    const ok = (result: Json) => out({ jsonrpc: '2.0', id, result })
    try {
      if (method === 'initialize') {
        const asked = (msg.params as Json | undefined)?.protocolVersion
        ok({ protocolVersion: typeof asked === 'string' ? asked : '2025-06-18', capabilities: { tools: {}, resources: { subscribe: true } }, serverInfo: { name: S.N.name, version: '0.1.0' }, instructions })
      } else if (method === 'ping') ok({})
      else if (method === 'resources/list') ok({ resources: [{ uri: NEWS_URI, name: 'news', description: "The lead's latest board updates (use the news tool to read from an id).", mimeType: 'application/json' }] })
      else if (method === 'resources/read') {
        if ((msg.params as Json | undefined)?.uri !== NEWS_URI) return fail(-32602, 'unknown resource')
        ok({ contents: [{ uri: NEWS_URI, mimeType: 'application/json', text: JSON.stringify(await leadNewsSince(s.host)) }] })
      } else if (method === 'resources/subscribe' || method === 'resources/unsubscribe') ok({})
      else if (method === 'tools/list') ok({ tools: mcpTools() })
      else if (method === 'tools/call') {
        const p = (msg.params ?? {}) as Json
        const name = String(p.name ?? '')
        if (!mcpTools().some(t => t.name === name)) return fail(-32602, `unknown tool: ${name}`)
        ok(await call(name, (p.arguments ?? {}) as Json))
      } else fail(-32601, `method not found: ${method}`)
    } catch (err) {
      if (method === 'tools/call') ok(text(`error: ${(err as Error).message}`, true))
      else fail(-32603, (err as Error).message)
    }
  }

  let chain: Promise<void> = Promise.resolve()
  let buf = ''
  const line = (l: string) => {
    if (!l.trim()) return
    let msg: Json
    try {
      msg = JSON.parse(l) as Json
    } catch {
      return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
    }
    if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) {
      return out({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request' } })
    }
    chain = chain.then(() => handle(msg)).catch(err => console.error(`symcc mcp: ${(err as Error).message}`))
  }
  const ended = new Promise<string>(resolve => {
    stdin.setEncoding('utf8')
    stdin.on('data', (chunk: string) => {
      buf += chunk
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        line(buf.slice(0, i))
        buf = buf.slice(i + 1)
      }
    })
    stdin.on('end', () => resolve('the client closed stdin'))
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name as 'SIGINT' | 'SIGTERM', () => resolve(name))
  })
  // T-1694: serve writes the news log; this server only watches the file for a new id and tells the client
  let seen = (await leadNewsSince(s.host).catch(() => ({ last: 0 }))).last
  const keepAlive = setInterval(() => {
    void leadNewsSince(s.host).then(r => {
      if (r.last === seen) return
      seen = r.last
      out({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: NEWS_URI } })
    }, () => undefined)
  }, 2000)
  const reason = await ended
  clearInterval(keepAlive)
  await chain.catch(() => undefined)
  await closeSession(s, `mcp server: ${reason}`).catch(() => undefined)
  return 0
}

main().then(
  code => process.exit(code),
  err => (console.error(err), process.exit(1)),
)
