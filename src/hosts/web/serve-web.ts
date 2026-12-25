// The symcc board in a browser tab, with no editor: a small server that runs serve (editor/serve.mjs) for
// one project and gives a browser the board's own webview (editor/webview/webview.js, as built) in page.html, which
// stands in for VS Code's webview API (postMessage → POST /post, serve's messages back on the event stream /events).
//
// Run:  node editor/serve-web.mjs [--root <project>] [--port <n>] [--local] [--node <node>] [--symcc <folder with editor/>]
//       (editor/serve-web.mjs is this file built for Node by scripts/build-editor.sh, T-1836; bun runs this file as it is)
//       then open one of the URLs it prints (no package.json script: the root one must stay script-free, T-497).
//       --root defaults to the current folder. Or type /symcc-web in a client: it runs this with --background, which
//       starts the server as a process of its own (its output in <project>/.symcc/web.log), waits until it writes
//       --info (<project>/.symcc/web.json: its pid, port and URLs), prints the URLs and exits (T-1829).
//       It listens on every network address (a phone on the same Wi-Fi can open the board); --local keeps it on
//       127.0.0.1. Only that URL's token gets in: every request and the event stream must carry it, name this
//       machine in its Host (one of its addresses or its hostname) and, for a page, come from a page of this server.
//       Any other argument (--agents cursor, --state-dir <dir>, ...) is passed on to serve. Ctrl-C stops both.
//       T-1843: the web board is a host of its own, a client like the others. Its machine settings (./web-settings.ts:
//       the agents, the models, the proxy, the Node, safety) are kept in --settings (~/.symcc/web-settings.json, made on
//       the first change from the board's Settings page), which wins over the --agents given (the starting client's,
//       from /symcc-web). A change restarts serve with it. Keys are never typed in the browser: serve reads them from
//       this process's environment (ANTHROPIC_API_KEY, CURSOR_API_KEY, ...). With no --state-dir, the chat is kept in
//       <project>/.symcc/web/. It drives the board by the normal lead rules, like any other client.
//       T-1858: --owner-pid <pid> (from /symcc-web) makes it stop, as on SIGTERM, once that process is gone; it checks
//       every 10 s (--owner-check-ms). Each check also reads --info: a file of this server with no owner (written by
//       /symcc-web keep) means it keeps running from then on. Started by hand it has no owner and runs until Ctrl-C.

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { delimiter, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EditorAction, EditorSettings, ExtensionToWebview } from '../vscode/contract'
import { Engine } from '../vscode/extension/src/engine'
import { agentsNote, optionOf, parseWebSettings, shownSettings, webAgents, webServeArgs, webSettingValue, type WebSettings } from './web-settings'

export type WebOptions = {
  /** the project serve runs for */
  root: string
  /** the symcc folder whose editor/serve.mjs and editor/webview/ are used (default: this checkout) */
  symcc?: string
  /** 0 (the default): any free port */
  port?: number
  /** true: listen on 127.0.0.1 only, and take only 127.0.0.1 and localhost as Host (default: every address) */
  local?: boolean
  /** this machine's name and its non-loopback addresses (default: read from the OS on each request; tests) */
  network?: () => Network
  /** the Node serve runs with (default: the Node this runs in, or `node` on the PATH under bun) */
  node?: string
  /** more of serve's command line, and of its environment */
  args?: string[]
  env?: Record<string, string>
  /** the token (default: a random one) */
  token?: string
  log?: (line: string) => void
  /** false: open-file does not run `code -g` (tests) */
  code?: boolean
  /** the command line only: start the server as a process of its own and exit once it is up (see background) */
  background?: boolean
  /** the command line only: the file the running server keeps its WebInfo in (removed when it stops) */
  info?: string
  /** the command line only, with background: the file the server's output goes to */
  logFile?: string
  /** T-1843: the file the web board's machine settings are kept in (default: ~/.symcc/web-settings.json) */
  settings?: string
  /** T-1858, the command line only: the process (the client of the session that started it) whose end stops the server */
  ownerPid?: number
  /** T-1858: how often the owner is checked (default 10 s; tests) */
  ownerCheckMs?: number
}

/** T-1843: where the web board keeps its machine settings when --settings names no file. */
export const defaultSettingsFile = () => join(homedir(), '.symcc', 'web-settings.json')

/** T-1843: the web board's settings as `file` holds them (none when it is missing or unreadable). */
export async function readWebSettings(file: string): Promise<WebSettings> {
  return parseWebSettings(await readFile(file, 'utf8').catch(() => ''))
}

/** T-1843: writes `set` to `file` whole (a temp file renamed over it), making its folder when needed. */
export async function writeWebSettings(file: string, set: WebSettings): Promise<void> {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(set, null, 2)}\n`)
  await rename(tmp, file)
}
/** What a running server keeps in its --info file (/symcc-web reads it): who it is, where, and the URLs it printed. */
export type WebInfo = { pid: number; started: number; port: number; root: string; urls: string[]; warning: string; owner?: number }
export type WebServer = {
  /** the 127.0.0.1 URL, with the token */
  url: string
  /** every URL that reaches the board, with the token: 127.0.0.1 first, then one per LAN address (IPv4 before IPv6) */
  urls: () => string[]
  port: number
  token: string
  /** the address listened on: 127.0.0.1 with local, else :: (or 0.0.0.0 where there is no IPv6) */
  address: string
  close: () => Promise<void>
}
export type Network = { hostname: string; addresses: string[] }

/** The line printed under the URLs when the board can be reached from other devices. */
export const LAN_WARNING = 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.'

/** This machine's hostname and its non-loopback, non-link-local addresses, IPv4 first. */
export function machineNetwork(): Network {
  const v4: string[] = []
  const v6: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.internal) continue
      const family = String(a.family)
      if (family === 'IPv4' || family === '4') v4.push(a.address)
      else if ((family === 'IPv6' || family === '6') && !/^fe[89ab]/i.test(a.address)) v6.push(a.address)
    }
  }
  let name = ''
  try {
    name = hostname()
  } catch {}
  return { hostname: name, addresses: [...new Set([...v4, ...v6])] }
}

/** An address as it goes in a URL's host: IPv6 in brackets. */
const urlHost = (address: string) => (address.includes(':') ? `[${address}]` : address)

/** The names a Host header may carry (lower case, no port): loopback, and with lan this machine's names and addresses. */
function machineNames(lan: boolean, net: () => Network): Set<string> {
  const names = new Set(['127.0.0.1', 'localhost'])
  if (!lan) return names
  names.add('[::1]')
  const n = net()
  const host = n.hostname.toLowerCase()
  if (/^[a-z0-9.-]+$/.test(host) && host !== '') {
    names.add(host)
    if (host.endsWith('.local')) names.add(host.slice(0, -'.local'.length))
    else if (!host.includes('.')) names.add(`${host}.local`)
  }
  for (const a of n.addresses) names.add(urlHost(a.toLowerCase()))
  return names
}

/** A Host header split into its name and port (80 when it gives none), or undefined when it is not one. */
export function splitHost(host: string): { name: string; port: number } | undefined {
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(host.toLowerCase())
  if (!m) return undefined
  return { name: m[1]!, port: m[2] === undefined ? 80 : Number(m[2]) }
}

/** What the command prints on start: each URL, and the warning when other devices can reach it. */
export function startLines(root: string, web: WebServer): string[] {
  const urls = web.urls()
  const lines = [`symcc board for ${root}:`, ...urls.map(u => `  ${u}`)]
  if (web.address !== '127.0.0.1') lines.push(LAN_WARNING)
  return lines
}

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
/** The largest message the page may post. */
const MAX_POST = 1024 * 1024
/**
 * The webview messages only an editor can act on: dropped here. A provider's key (api-key) and the providers are never
 * taken from the browser, which may reach this server over plain http on the network (T-1843).
 */
const EDITOR_ONLY = new Set(['log', 'open-settings', 'choose-symcc', 'update-symcc', 'providers-set', 'api-key'])

const here = dirname(fileURLToPath(import.meta.url))
/** T-1836: the symcc folder this script is in, as src/hosts/web/serve-web.ts or as its Node build editor/serve-web.mjs */
const home = resolve(here, ...(fileURLToPath(import.meta.url).endsWith('.mjs') ? ['..'] : ['..', '..', '..']))
/** The Node serve runs with when --node names none: this process's own when it is Node, else `node` on the PATH. */
const defaultNode = (): string => (process.versions?.bun ? 'node' : process.execPath)
/** Whether this file is the one run: bun sets import.meta.main, Node only names it in process.argv[1]. */
function isMain(): boolean {
  if ((import.meta as { main?: boolean }).main) return true
  const run = process.argv[1]
  if (!run) return false
  try {
    return realpathSync(resolve(run)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

/** The extension's defaults (editor-settings.ts), under what the web board's settings file holds (T-1843). */
const DEFAULTS: EditorSettings = {
  agents: 'cursor',
  workerAgents: '',
  leadModel: '',
  workerModel: '',
  proxy: '',
  pluginPath: '',
  source: 'auto',
  nodePath: '',
  notify: true,
  'safety.toolList': true,
  'safety.checkCalls': true,
  'safety.undoCheck': true,
  'safety.sandbox': false,
  'safety.sandboxWritable': [],
}

/** Same length and same characters, in a time that does not tell how much of it matched. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (header(req, 'cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return undefined
}

export async function startWebServer(o: WebOptions): Promise<WebServer> {
  const root = await realpath(resolve(o.root))
  const symcc = resolve(o.symcc ?? home)
  const webview = join(symcc, 'editor', 'webview')
  const token = o.token ?? randomBytes(24).toString('hex')
  const log = o.log ?? (line => process.stderr.write(`symcc web: ${line}\n`))
  const page = await readFile(join(home, 'src', 'hosts', 'web', 'page.html'), 'utf8')
  const version = await readFile(join(symcc, '.claude-plugin', 'plugin.json'), 'utf8')
    .then(t => String((JSON.parse(t) as { version?: unknown }).version ?? ''))
    .catch(() => '')

  type Client = { id: string; res: ServerResponse }
  const clients = new Map<string, Client>()
  const write = (c: Client, data: unknown, event?: string) => c.res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`)
  const toAll = (data: unknown, event?: string) => {
    for (const c of clients.values()) write(c, data, event)
  }
  // T-1843: the web board's own machine settings, read at start and kept as the page changes them
  const settingsFile = resolve(o.settings ?? defaultSettingsFile())
  let set = await readWebSettings(settingsFile)
  /** the agents note the chat was last given (each start passes a new one only) */
  let noted = ''
  const given = () => o.args ?? []
  const serveEnv = (): Record<string, string> => {
    const p = set.proxy
    return { ...(o.env ?? {}), ...(p ? { HTTPS_PROXY: p, https_proxy: p, HTTP_PROXY: p, http_proxy: p } : {}) }
  }
  const serveArgs = (): string[] => {
    const base = optionOf(given(), 'state-dir') ? given() : [...given(), '--state-dir', join(root, '.symcc', 'web')]
    const args = webServeArgs(set, base, delimiter)
    const note = agentsNote(webAgents(set, given()), { ...process.env, ...serveEnv() })
    if (!note || note === noted) return args
    noted = note
    return [...args, '--note', note]
  }
  const editorInfo = (): ExtensionToWebview => ({
    type: 'editor',
    version,
    settings: shownSettings(DEFAULTS, set, given()),
    folders: [root],
    symcc: { version, from: 'web', root: symcc },
  })
  let saving = Promise.resolve()
  /** The page changed one of the web board's settings: kept in the file, shown to every tab, and serve restarts with it. */
  const changeSetting = (key: unknown, value: unknown) => {
    const v = webSettingValue(key, value)
    if ('why' in v) return log(`the board asked to change a setting: ${v.why}`)
    const next: Record<string, unknown> = { ...set }
    if (v.value === '') delete next[v.key]
    else next[v.key] = v.value
    set = next as WebSettings
    saving = saving
      .then(() => writeWebSettings(settingsFile, set))
      .then(
        () => log(`${v.key} is kept in ${settingsFile}; serve restarts with it`),
        (e: Error) => log(`couldn't write ${settingsFile}: ${e.message}`),
      )
    toAll(editorInfo())
    return engine.restart()
  }

  /** T-1845: a file of the project, read for the page (null: outside the project, a folder, or it can't be read). */
  const projectText = async (file: string): Promise<string | null> => {
    try {
      const real = await realpath(resolve(root, file))
      if (real !== root && !real.startsWith(root + sep)) return null
      return await readFile(real, 'utf8')
    } catch {
      return null
    }
  }
  /** T-1976: a formatted report page's text: only an .html file in the project's .symcc/reports (null: anything else). */
  const reportPage = async (file: string): Promise<string | null> => {
    try {
      const real = await realpath(resolve(root, file))
      if (!real.startsWith(join(root, '.symcc', 'reports') + sep) || extname(real) !== '.html') return null
      return await readFile(real, 'utf8')
    } catch {
      return null
    }
  }
  /** T-1845: with no editor to open a file in, the page gets it read-only (show-text), or a notice that it can't. */
  const showInstead = async (a: Extract<EditorAction, { do: 'open-file' }>, why: string) => {
    const text = a.folder ? null : await projectText(a.path)
    log(`open-file: ${why}; ${text === null ? 'told the page' : 'shown in the page instead'}`)
    if (text === null) toAll({ do: 'notify', level: 'warning', text: `Could not open ${a.path} here (${why}).` }, 'host')
    else toAll({ do: 'show-text', name: a.path, language: 'markdown', content: text }, 'host')
  }
  const openFile = (a: Extract<EditorAction, { do: 'open-file' }>) => {
    if (o.code === false) return void showInstead(a, 'no editor')
    const args = a.folder ? [a.path] : ['-g', a.line ? `${a.path}:${a.line}` : a.path]
    try {
      const child = spawn('code', args, { cwd: root, stdio: 'ignore' })
      child.on('error', () => void showInstead(a, 'no `code` command on the PATH'))
    } catch {
      void showInstead(a, 'could not run `code`')
    }
  }

  const engine = new Engine(
    {
      root,
      serve: () => join(symcc, 'editor', 'serve.mjs'),
      node: () => set.nodePath || o.node || defaultNode(),
      args: serveArgs,
      env: serveEnv,
    },
    {
      state: s => toAll({ type: 'engine', engine: s }),
      ready: r => log(`serve ${r.version} is running for ${root}`),
      webview: (m, surface) => {
        if (surface !== 'side') toAll(m)
      },
      editor: a => {
        if (a.do === 'confirm') {
          if (clients.size) toAll(a, 'host')
          else engine.send({ op: 'confirmed', id: a.id, ok: false })
        } else if (a.do === 'show-text' || a.do === 'copy') toAll(a, 'host')
        else if (a.do === 'open-board') toAll({ type: 'go', page: a.page ?? 'tasks', ...(a.task ? { task: a.task } : {}) })
        else if (a.do === 'open-file') openFile(a)
        // T-1845: a plain notice (a file that is not there, ...) is said in the page; one that only points at the board is not
        else if (a.do === 'notify' && !a.board) toAll(a, 'host')
      },
      log,
    },
  )

  const fromPage = (client: Client | undefined, m: { type: string } & Record<string, unknown>) => {
    if (m.type === 'ready') {
      if (client) {
        write(client, { type: 'engine', engine: engine.state })
        write(client, editorInfo())
      }
    } else if (m.type === 'restart') return engine.restart()
    else if (m.type === 'editor-setting') return void changeSetting(m.key, m.value)
    else if (m.type === 'open-board') {
      if (client) write(client, { type: 'go', page: typeof m.page === 'string' ? m.page : 'tasks', ...(typeof m.task === 'string' ? { task: m.task } : {}) })
      return
    } else if (m.type === 'pick-folder') {
      if (client && typeof m.id === 'number') write(client, { type: 'reply', id: m.id, ok: true, text: '' })
      return
    } else if (m.type === 'read-file') {
      // T-1845: the page's View link: a project file's text, read-only, for this tab only
      if (!client || typeof m.id !== 'number') return
      const id = m.id
      const file = typeof m.path === 'string' ? m.path : ''
      return void projectText(file).then(text =>
        write(client, text === null ? { type: 'reply', id, ok: false, text: `Could not read ${file}.` } : { type: 'reply', id, ok: true, text }),
      )
    } else if (m.type === 'web-confirmed') {
      if (typeof m.id === 'number') engine.send({ op: 'confirmed', id: m.id, ok: m.ok === true })
      return
    } else if (EDITOR_ONLY.has(m.type)) return log(`${m.type}: only an editor can do that; ignored`)
    engine.send({ op: 'webview', surface: 'panel', message: m })
  }

  let port = 0
  const lan = o.local !== true
  const net = o.network ?? machineNetwork
  const cookieName = () => `symcc_web_${port}`

  /** Why a request is refused, or undefined when it names this machine, comes from a page of this server, with the token. */
  const refusal = (req: IncomingMessage, url: URL): string | undefined => {
    const host = (header(req, 'host') ?? '').toLowerCase()
    const at = splitHost(host)
    if (!at || at.port !== port || !machineNames(lan, net).has(at.name)) return 'wrong Host'
    const origin = header(req, 'origin')
    if (origin !== undefined && origin.toLowerCase() !== `http://${host}`) return 'wrong Origin'
    if (req.method === 'POST' && origin === undefined) return 'a POST with no Origin'
    if (header(req, 'sec-fetch-site') === 'cross-site') return 'cross-site'
    const given = url.searchParams.get('token') ?? cookie(req, cookieName()) ?? ''
    if (!sameText(given, token)) return 'no token'
    return undefined
  }

  const send = (res: ServerResponse, status: number, body: string | Uint8Array, type = 'text/plain; charset=utf-8', more: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...more })
    res.end(body)
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      return send(res, 400, 'bad request\n')
    }
    const why = refusal(req, url)
    if (why) {
      log(`refused ${req.method} ${url.pathname}: ${why}`)
      return send(res, 403, 'forbidden\n')
    }
    const clientId = (url.searchParams.get('client') ?? '').slice(0, 64)
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const nonce = randomBytes(16).toString('base64')
      const html = page.replaceAll('{{NONCE}}', nonce).replaceAll('{{TOKEN}}', token)
      const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
      return send(res, 200, html, 'text/html; charset=utf-8', {
        'content-security-policy': csp,
        'set-cookie': `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/`,
      })
    }
    if (req.method === 'GET' && url.pathname.startsWith('/webview/')) {
      let file: string
      try {
        file = resolve(webview, decodeURIComponent(url.pathname.slice('/webview/'.length)))
      } catch {
        return send(res, 400, 'bad path\n')
      }
      const type = TYPES[extname(file)]
      if (!file.startsWith(webview + sep) || !type) return send(res, 404, 'not found\n')
      const body = await readFile(file).catch(() => undefined)
      return body ? send(res, 200, body, type) : send(res, 404, 'not found\n')
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      if (!clientId) return send(res, 400, 'no client\n')
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'keep-alive' })
      res.write(': symcc\n\n')
      const client = { id: clientId, res }
      clients.get(clientId)?.res.end()
      clients.set(clientId, client)
      res.on('close', () => {
        if (clients.get(clientId) === client) clients.delete(clientId)
      })
      return
    }
    if (req.method === 'POST' && url.pathname === '/post') {
      const body = await new Promise<string | undefined>(done => {
        let text = ''
        let size = 0
        req.on('data', chunk => {
          size += chunk.length
          if (size > MAX_POST) {
            done(undefined)
            req.destroy()
          } else text += chunk.toString()
        })
        req.on('end', () => done(text))
        req.on('error', () => done(undefined))
      })
      if (body === undefined) return send(res, 413, 'too large\n')
      let m: unknown
      try {
        m = JSON.parse(body)
      } catch {
        return send(res, 400, 'not JSON\n')
      }
      if (!m || typeof m !== 'object' || Array.isArray(m) || typeof (m as { type?: unknown }).type !== 'string') return send(res, 400, 'not a message\n')
      fromPage(clients.get(clientId), m as { type: string } & Record<string, unknown>)
      return send(res, 204, '')
    }
    if (req.method === 'GET' && url.pathname === '/report-page') {
      // T-1976: a report's formatted page (`/symcc-task T-n report N` wrote it) in a tab of the board's browser: only an
      // .html file in the project's reports folder, with no script allowed to run in it
      const html = await reportPage(url.searchParams.get('file') ?? '')
      if (html === null) return send(res, 404, 'not found\n')
      return send(res, 200, html, 'text/html; charset=utf-8', { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" })
    }
    return send(res, 404, 'not found\n')
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(e => {
      log(`error: ${(e as Error).message}`)
      try {
        send(res, 500, 'error\n')
      } catch {}
    })
  })
  const listen = (address: string) =>
    new Promise<void>((done, fail) => {
      server.on('error', fail)
      server.listen(o.port ?? 0, address, () => {
        server.off('error', fail)
        done()
      })
    })
  let address = lan ? '::' : '127.0.0.1'
  try {
    await listen(address)
  } catch (e) {
    const code = (e as { code?: unknown }).code
    if (address !== '::' || (code !== 'EAFNOSUPPORT' && code !== 'EADDRNOTAVAIL')) throw e
    address = '0.0.0.0'
    await listen(address)
  }
  const at = server.address()
  port = typeof at === 'object' && at ? at.port : 0
  const beat = setInterval(() => {
    for (const c of clients.values()) c.res.write(': beat\n\n')
  }, 25_000)
  engine.start()

  let closed: Promise<void> | undefined
  const close = () =>
    (closed ??= (async () => {
      clearInterval(beat)
      for (const c of clients.values()) c.res.end()
      clients.clear()
      await engine.stop()
      await saving
      await new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections?.()
      })
    })())
  const url = (host: string) => `http://${host}:${port}/?token=${token}`
  const urls = () => [url('127.0.0.1'), ...(lan ? net().addresses.filter(a => address === '::' || !a.includes(':')).map(a => url(urlHost(a))) : [])]
  return { url: url('127.0.0.1'), urls, port, token, address, close }
}

/** A startWebServer failure as the one line the command prints: what to fix, no stack trace. */
export function startupError(e: unknown, o: WebOptions): string {
  const err = (e ?? {}) as { code?: unknown; path?: unknown; port?: unknown; message?: unknown }
  const onRoot = typeof err.path !== 'string' || resolve(err.path) === resolve(o.root)
  if ((err.code === 'ENOENT' || err.code === 'ENOTDIR') && onRoot) return `symcc web: ${o.root} is not a folder`
  if (err.code === 'EADDRINUSE') return `symcc web: port ${typeof err.port === 'number' ? err.port : (o.port ?? 0)} is in use; pick another --port, or 0 for any free port`
  return `symcc web: ${typeof err.message === 'string' ? err.message : String(e)}`
}

export const USAGE = 'usage: node editor/serve-web.mjs (or bun src/hosts/web/serve-web.ts) [--root <project>] [--port <n>] [--local] [--node <node>] [--symcc <folder>] [--settings <file>] [--owner-pid <pid>] [--owner-check-ms <ms>] [--background] [serve options]'

/** The command line as WebOptions, or the line to print instead; --root defaults to `cwd` (the current folder). */
export function parseArgs(argv: string[], cwd: string = process.cwd()): WebOptions | string {
  const o: WebOptions = { root: '', args: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--root') o.root = value()
    else if (a === '--port') o.port = Number(value())
    else if (a === '--local') o.local = true
    else if (a === '--node') o.node = value()
    else if (a === '--symcc') o.symcc = value()
    else if (a === '--background') o.background = true
    else if (a === '--info') o.info = value()
    else if (a === '--log') o.logFile = value()
    else if (a === '--settings') o.settings = value()
    else if (a === '--owner-pid') o.ownerPid = Number(value())
    else if (a === '--owner-check-ms') o.ownerCheckMs = Number(value())
    else if (a === '--help' || a === '-h') return USAGE
    else if (a !== undefined) o.args!.push(a)
  }
  if (!o.root) o.root = cwd
  if (o.port !== undefined && !(Number.isInteger(o.port) && o.port >= 0 && o.port < 65536)) return 'symcc web: --port takes a number from 0 to 65535'
  if (o.ownerPid !== undefined && !(Number.isInteger(o.ownerPid) && o.ownerPid > 1)) return 'symcc web: --owner-pid takes a process id'
  if (o.ownerCheckMs !== undefined && !(Number.isInteger(o.ownerCheckMs) && o.ownerCheckMs > 0)) return 'symcc web: --owner-check-ms takes a number of milliseconds'
  return o
}

/** The WebInfo in `text`, or undefined when it is not one. */
export function parseWebInfo(text: string): WebInfo | undefined {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return undefined
  }
  const i = j as Partial<WebInfo> | null
  if (!i || typeof i !== 'object' || !Number.isInteger(i.pid) || typeof i.started !== 'number' || typeof i.port !== 'number' || !Array.isArray(i.urls)) return undefined
  return {
    pid: i.pid!,
    started: i.started,
    port: i.port,
    root: String(i.root ?? ''),
    urls: i.urls.map(String),
    warning: typeof i.warning === 'string' ? i.warning : '',
    ...(Number.isInteger(i.owner) && i.owner! > 0 ? { owner: i.owner } : {}),
  }
}

/** Writes `info` to `file` whole (a temp file renamed over it), making its folder when needed. */
export async function writeWebInfo(file: string, info: WebInfo): Promise<void> {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(info)}\n`)
  await rename(tmp, file)
}

/** Removes `file` if it still names process `pid` (a newer server may have written over it). */
export async function removeWebInfo(file: string, pid: number): Promise<void> {
  const now = parseWebInfo(await readFile(file, 'utf8').catch(() => ''))
  if (now?.pid === pid) await unlink(file).catch(() => undefined)
}

/** Whether process `pid` runs (EPERM: it runs, as another user). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM'
  }
}

/** T-1858: the default time between two owner checks. */
export const OWNER_CHECK_MS = 10_000

/**
 * T-1858: every `everyMs`, calls `gone` once process `owner` has ended. Before each check it reads `info` (when given):
 * a file of this server (its pid) that names no owner means /symcc-web keep was asked, and the checks end. Answers a
 * function that ends the checks.
 */
export function watchOwner(owner: number, o: { info?: string; everyMs?: number; log?: (line: string) => void }, gone: () => void): () => void {
  const log = o.log ?? (line => process.stderr.write(`symcc web: ${line}\n`))
  let busy = false
  const t = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      if (o.info) {
        const now = parseWebInfo(await readFile(o.info, 'utf8').catch(() => ''))
        if (now && now.pid === process.pid && now.owner === undefined) {
          clearInterval(t)
          return log(`kept running after process ${owner} ends (/symcc-web keep)`)
        }
      }
      if (!pidAlive(owner)) {
        clearInterval(t)
        log(`process ${owner}, the session that started this board, ended; stopping`)
        gone()
      }
    } finally {
      busy = false
    }
  }, o.everyMs ?? OWNER_CHECK_MS)
  return () => clearInterval(t)
}

/** How long --background waits for the server to write its info file. */
const BACKGROUND_WAIT_MS = 25_000

/**
 * --background: starts this script again, with the same options, as a process of its own (detached: it keeps running
 * after this one exits; its output goes to the log file), and waits until it writes its info file. Answers the lines
 * to print and the exit code: the URLs and 0, or why it did not start (the log's last lines) and 2.
 */
export async function startInBackground(argv: string[], o: WebOptions, wait: number = BACKGROUND_WAIT_MS): Promise<{ lines: string[]; code: number }> {
  const root = await realpath(resolve(o.root))
  const info = resolve(o.info ?? join(root, '.symcc', 'web.json'))
  const logFile = resolve(o.logFile ?? join(dirname(info), 'web.log'))
  mkdirSync(dirname(logFile), { recursive: true })
  const fd = openSync(logFile, 'w')
  const script = fileURLToPath(import.meta.url)
  const rest = argv.filter(a => a !== '--background')
  const child = spawn(process.execPath, [script, ...rest, '--root', root, '--info', info], { cwd: root, detached: true, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  let exited = false
  child.on('exit', () => void (exited = true))
  child.on('error', () => void (exited = true))
  child.unref()
  const until = Date.now() + wait
  while (Date.now() < until) {
    const now = parseWebInfo(await readFile(info, 'utf8').catch(() => ''))
    if (now && now.pid === child.pid) return { lines: [`symcc board for ${now.root}:`, ...now.urls.map(u => `  ${u}`), ...(now.warning ? [now.warning] : [])], code: 0 }
    if (exited) break
    await new Promise<void>(done => setTimeout(done, 100))
  }
  if (!exited) {
    try {
      child.kill()
    } catch {}
  }
  const tail = (await readFile(logFile, 'utf8').catch(() => '')).trim().split('\n').slice(-5).filter(Boolean)
  return { lines: tail.length ? tail : [`symcc web: the server did not start in ${Math.round(wait / 1000)} s; see ${logFile}`], code: 2 }
}

if (isMain()) {
  const argv = process.argv.slice(2)
  let o: WebOptions | string
  try {
    o = parseArgs(argv)
  } catch (e) {
    o = `symcc web: ${(e as Error).message}`
  }
  if (typeof o === 'string') {
    process.stderr.write(`${o}\n`)
    process.exit(o.startsWith('usage') ? 0 : 2)
  }
  if (o.background) {
    let r: { lines: string[]; code: number }
    try {
      r = await startInBackground(argv, o)
    } catch (e) {
      r = { lines: [startupError(e, o)], code: 2 }
    }
    ;(r.code ? process.stderr : process.stdout).write(`${r.lines.join('\n')}\n`)
    process.exit(r.code)
  }
  let web: WebServer
  try {
    web = await startWebServer(o)
  } catch (e) {
    process.stderr.write(`${startupError(e, o)}\n`)
    process.exit(2)
  }
  const lines = startLines(o.root, web)
  process.stdout.write(`${lines.join('\n')}\n`)
  const info = o.info ? resolve(o.info) : undefined
  if (info) {
    const root = await realpath(resolve(o.root))
    await writeWebInfo(info, {
      pid: process.pid,
      started: Date.now() - process.uptime() * 1000,
      port: web.port,
      root,
      urls: web.urls(),
      warning: web.address !== '127.0.0.1' ? LAN_WARNING : '',
      ...(o.ownerPid ? { owner: o.ownerPid } : {}),
    })
  }
  const stop = () =>
    void web
      .close()
      .then(() => (info ? removeWebInfo(info, process.pid) : undefined))
      .then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  if (o.ownerPid) watchOwner(o.ownerPid, { ...(info ? { info } : {}), ...(o.ownerCheckMs ? { everyMs: o.ownerCheckMs } : {}) }, stop)
}
