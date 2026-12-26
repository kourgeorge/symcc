// T-1985: the web board's front: the HTTP server a browser tab talks to (the page, the webview's files, POST /post in and
// the event stream /events out), with its token, Host and Origin checks, over any backend that runs serve: serve-web's
// own serve (./serve-web.ts), or, later, an editor's (T-1984's bind). The backend is serve's state, a way to send it a
// line, and its events; the front knows nothing of how serve runs.
//
// Each tab's requests (a webview message with a numeric id) go to serve with an id of the front's own, from 1e9 up, so
// two tabs (each counting from 1, bridge.ts) and an editor's own webviews never share one; serve's reply,
// provider-checked and session-data for it go back to the asking tab only, with the tab's own id.

import { randomBytes } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import type { EditorAction, EngineState, ExtensionLine, ExtensionToWebview, Surface } from '../vscode/contract'
import { BOUND_CLOSED, BOUND_SET } from './web-words'

/** What serve says, as the front gets it from the backend. */
export type WebEvent =
  | { kind: 'state'; state: EngineState }
  | { kind: 'webview'; message: unknown; surface?: Surface }
  | { kind: 'editor'; action: EditorAction }

export type WebBackend = {
  /** serve's state now (a tab that opens is told it first) */
  state: () => EngineState
  /** a line for serve: a webview message ({op:'webview'}) or a confirm's answer ({op:'confirmed'}) */
  send: (line: ExtensionLine) => void
  /** calls `on` with each of serve's events from now on */
  onEvent: (on: (e: WebEvent) => void) => void
  /** what a tab is told after its ready: the editor message (none: the page shows no editor settings) */
  editorInfo?: () => ExtensionToWebview
  /** the board's Restart */
  restart?: () => unknown
  /** the Settings page changed one of the host's own settings (editor-setting) */
  setting?: (key: unknown, value: unknown) => unknown
  /** serve asked to open a file (none: the page is told it can't) */
  openFile?: (a: Extract<EditorAction, { do: 'open-file' }>) => void
  /** a project file's text for the page's View link (null: it can't be read) */
  readFile?: (path: string) => Promise<string | null>
  /** T-1976: a formatted report page's HTML for /report-page (null, or none: not found) */
  reportPage?: (path: string) => Promise<string | null>
}

export type WebFrontOptions = {
  /** page.html's text ({{NONCE}} and {{TOKEN}} are filled in for each load) */
  page: string
  /** the folder the webview's built files are served from, under /webview/ */
  webview: string
  /** 0 (the default): any free port */
  port?: number
  /** true: listen on 127.0.0.1 only, and take only 127.0.0.1 and localhost as Host (default: every address) */
  local?: boolean
  /** this machine's name and its non-loopback addresses (default: read from the OS on each request; tests) */
  network?: () => Network
  /** the token (default: a random one) */
  token?: string
  /**
   * T-1987: the page is an editor's own chat (web-bind.ts): it says so (data-bound, with `folder`), shows the editor's
   * settings with proxy blank, and changes none of them
   */
  bound?: { folder: string }
  log?: (line: string) => void
  /** how often a tab's stream gets a heartbeat (default BEAT_MS; tests) */
  beatMs?: number
}

export type WebFront = {
  /** the 127.0.0.1 URL, with the token */
  url: string
  /** every URL that reaches the board, with the token: 127.0.0.1 first, then one per LAN address (IPv4 before IPv6) */
  urls: () => string[]
  port: number
  token: string
  /** the address listened on: 127.0.0.1 with local, else :: (or 0.0.0.0 where there is no IPv6) */
  address: string
  /** how many tabs are connected now (T-1986: a bound board sends confirms to them only then) */
  tabs: () => number
  /** ends every tab's stream and stops listening (the backend is the caller's to stop) */
  close: () => Promise<void>
}
export type Network = { hostname: string; addresses: string[] }

/** T-1976, T-2005: a backend's reportPage for the project `root` (a real path): a formatted report page's text, only for
 *  an .html file whose real path is inside <root>/.symcc/reports (null: anything else). serve-web and web-bind share it. */
export function reportPageIn(root: string): (file: string) => Promise<string | null> {
  return async file => {
    try {
      const real = await realpath(resolve(root, file))
      if (!real.startsWith(join(root, '.symcc', 'reports') + sep) || extname(real) !== '.html') return null
      return await readFile(real, 'utf8')
    } catch {
      return null
    }
  }
}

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
/** T-1987: what a page bound to an editor's chat may not change either: the editor's settings, whose agents run, its proxy. */
const BOUND_ONLY = new Set(['editor-setting', 'agents-set', 'proxy'])

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** T-1987: the editor's message with the proxy blank: it may hold a user name and password, and the page is a browser's. */
function proxyBlank(m: ExtensionToWebview): ExtensionToWebview {
  if (m.type === 'editor') return { ...m, settings: { ...m.settings, proxy: '' } }
  // VS Code's network news (vscode/board.ts setNetwork) carries the proxy its symcc ran with
  const n = m as { type: string; problem?: { proxy?: unknown } | null }
  if (n.type === 'network' && n.problem) return { ...n, problem: { ...n.problem, proxy: '' } } as unknown as ExtensionToWebview
  return m
}
/** T-1985: serve's messages that answer one request (its id): they go to the tab that asked only. */
const REPLIES = new Set(['reply', 'provider-checked', 'session-data'])
/** T-1985: the first id the front gives a tab's request; below it are the ids an editor's own webviews use. */
export const FRONT_IDS = 1e9
/**
 * T-2017: how often each tab's stream gets a `beat` event, well under page.html's 35 s watchdog, which reopens a
 * stream it heard nothing on; `retry: 1000` makes a browser reconnect a dropped stream after 1 s
 */
export const BEAT_MS = 15_000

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

export async function startWebFront(backend: WebBackend, o: WebFrontOptions): Promise<WebFront> {
  const webview = resolve(o.webview)
  const token = o.token ?? randomBytes(24).toString('hex')
  const log = o.log ?? (line => process.stderr.write(`symcc web: ${line}\n`))

  type Client = { id: string; res: ServerResponse }
  const clients = new Map<string, Client>()
  const write = (c: Client, data: unknown, event?: string) => c.res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`)
  const toAll = (data: unknown, event?: string) => {
    for (const c of clients.values()) write(c, data, event)
  }

  /** T-1985: the front's id of each request still waiting for serve's reply → the tab that asked and its own id */
  const asked = new Map<number, { client: string; id: number }>()
  let nextId = FRONT_IDS
  const toTab = (m: { type: string; id: number } & Record<string, unknown>) => {
    const to = asked.get(m.id)
    if (!to) return
    if (m.type === 'reply') asked.delete(m.id)
    const c = clients.get(to.client)
    if (c) write(c, { ...m, id: to.id })
  }

  backend.onEvent(e => {
    if (e.kind === 'state') {
      // a serve that stopped or restarted answers nothing it was asked before (the page gives up on those too)
      if (e.state.state !== 'ready') asked.clear()
      return toAll({ type: 'engine', engine: e.state })
    }
    if (e.kind === 'webview') {
      if (e.surface === 'side') return
      const m = e.message as { type?: unknown; id?: unknown } | null
      if (m && typeof m.type === 'string' && REPLIES.has(m.type) && typeof m.id === 'number') return toTab(m as { type: string; id: number })
      return toAll(o.bound && m ? proxyBlank(m as ExtensionToWebview) : e.message)
    }
    const a = e.action
    if (a.do === 'confirm') {
      if (clients.size) toAll(a, 'host')
      else backend.send({ op: 'confirmed', id: a.id, ok: false })
    } else if (a.do === 'show-text' || a.do === 'copy') toAll(a, 'host')
    else if (a.do === 'open-board') toAll({ type: 'go', page: a.page ?? 'tasks', ...(a.task ? { task: a.task } : {}) })
    else if (a.do === 'open-file') {
      if (backend.openFile) backend.openFile(a)
      else toAll({ do: 'notify', level: 'warning', text: `Could not open ${a.path} here (no editor).` }, 'host')
    }
    // T-1845: a plain notice (a file that is not there, ...) is said in the page; one that only points at the board is not
    else if (a.do === 'notify' && !a.board) toAll(a, 'host')
  })

  const fromPage = (clientId: string, client: Client | undefined, m: { type: string } & Record<string, unknown>) => {
    if (m.type === 'ready') {
      if (client) {
        write(client, { type: 'engine', engine: backend.state() })
        if (backend.editorInfo) write(client, o.bound ? proxyBlank(backend.editorInfo()) : backend.editorInfo())
      }
    } else if (m.type === 'restart') return void backend.restart?.()
    else if (o.bound && BOUND_ONLY.has(m.type)) {
      log(`${m.type}: a board bound to the editor's chat changes none of its settings; ignored`)
      if (client && typeof m.id === 'number') write(client, { type: 'reply', id: m.id, ok: false, text: `This board is bound to VS Code's chat: that is ${BOUND_SET}.` })
      return
    }
    else if (m.type === 'editor-setting') return void backend.setting?.(m.key, m.value)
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
      const read = backend.readFile ?? (async () => null)
      return void read(file).then(text =>
        write(client, text === null ? { type: 'reply', id, ok: false, text: `Could not read ${file}.` } : { type: 'reply', id, ok: true, text }),
      )
    } else if (m.type === 'web-confirmed') {
      if (typeof m.id === 'number') backend.send({ op: 'confirmed', id: m.id, ok: m.ok === true })
      return
    } else if (EDITOR_ONLY.has(m.type)) return log(`${m.type}: only an editor can do that; ignored`)
    if (typeof m.id === 'number') {
      const id = nextId++
      asked.set(id, { client: clientId, id: m.id })
      return backend.send({ op: 'webview', surface: 'panel', message: { ...m, id }, web: true })
    }
    backend.send({ op: 'webview', surface: 'panel', message: m, web: true })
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
      let html = o.page.replaceAll('{{NONCE}}', nonce).replaceAll('{{TOKEN}}', token)
      // T-1987: page.html's script and the webview read these off the body (web-words.ts has the words)
      if (o.bound) html = html.replace(/<body\b([^>]*)>/, (_, a: string) => `<body${a} data-bound="${attr(o.bound!.folder)}" data-closed="${attr(BOUND_CLOSED)}">`)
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
      res.write(': symcc\nretry: 1000\n\n')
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
      fromPage(clientId, clients.get(clientId), m as { type: string } & Record<string, unknown>)
      return send(res, 204, '')
    }
    if (req.method === 'GET' && url.pathname === '/report-page') {
      // T-1976: a report's formatted page (`/symcc-task T-n report N` wrote it) in a tab of the board's browser, with no
      // script allowed to run in it; the backend says which files may be served
      const html = (await backend.reportPage?.(url.searchParams.get('file') ?? '')) ?? null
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
  // an event, not a comment: EventSource tells the page nothing of comments, and its watchdog must hear the beat
  const beat = setInterval(() => toAll({}, 'beat'), o.beatMs ?? BEAT_MS)

  let closed: Promise<void> | undefined
  const close = () =>
    (closed ??= (async () => {
      clearInterval(beat)
      for (const c of clients.values()) c.res.end()
      clients.clear()
      await new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections?.()
      })
    })())
  const url = (host: string) => `http://${host}:${port}/?token=${token}`
  const urls = () => [url('127.0.0.1'), ...(lan ? net().addresses.filter(a => address === '::' || !a.includes(':')).map(a => url(urlHost(a))) : [])]
  return { url: url('127.0.0.1'), urls, port, token, address, tabs: () => clients.size, close }
}
