// T-1985: the web board's front: the HTTP server a browser tab talks to (the page, the webview's files, POST /post in and
// the event stream /events out, or T-2026's long poll /poll for a link that carries no stream), with its token, Host
// and Origin checks, over any backend that runs serve: serve-web's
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
// @ts-ignore: the root and extension typechecks see node types differently (one has node:zlib, one not); typed below (T-2031)
import * as nodeZlib from 'node:zlib'
import type { EditorAction, EngineState, ExtensionLine, ExtensionToWebview, Surface } from '../vscode/contract'
import type { WebNotice } from './web-notice'
import { boundClosed, boundSet, type BoundClient } from './web-words'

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
  /** T-2103: the page's New link: keep `token` as the board's new one (none: this board can't make one) */
  newLink?: (token: string) => Promise<void>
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
   * T-2127: the tab's icon, served as /favicon.svg (default: the website's website/media/favicon.svg of the symcc copy
   * whose editor/webview is `webview`; every host passes that folder, so all of them get it)
   */
  icon?: string
  /**
   * T-1987: the page is an editor's own chat (web-bind.ts): it says so (data-bound, with `folder`), shows the editor's
   * settings with proxy blank, and changes none of them
   */
  bound?: { folder: string; client?: BoundClient }
  /** T-2126: the project's name (its folder's, as the board's title shows it), in each tab's title: "symcc | api" */
  project?: string
  log?: (line: string) => void
  /** T-2049: told the number of tabs connected whenever it changes (a tab connects or leaves) */
  onTabs?: (n: number) => void
  /** how often a tab's stream gets a heartbeat (default BEAT_MS; tests) */
  beatMs?: number
  /** T-2026: the page long-polls /poll instead of opening /events (data-poll on its body): for a link with no SSE */
  poll?: boolean
  /** T-2026: how long a /poll with nothing new is held open (default POLL_MS; tests) */
  pollMs?: number
  /** T-2027: the wait added for each wrong token in the last minute from a client (default WRONG_WAIT_MS; tests) */
  wrongWaitMs?: number
  /**
   * T-2045: the engine's notice file (<root>/.symcc/notified.json, voice.ts NOTICE_FILE): each new notice in it goes to
   * every tab listening now as {type:'web-notice'}, for the page to say or chime (webview/web-notice.ts); none: no notices
   */
  notified?: string
  /** T-2045: how often the notice file is read (default NOTICE_MS; tests) */
  noticeMs?: number
}

export type WebFront = {
  /** the 127.0.0.1 URL, with the token */
  url: string
  /**
   * every URL that reaches the board, with the token: 127.0.0.1 first, then one per LAN address (IPv4 before IPv6), then
   * the Cloudflare one when there is a tunnel
   */
  urls: () => string[]
  /**
   * T-2027: the Cloudflare Quick Tunnel's hostname (none: no tunnel). Only that exact name is let in as a Host, over
   * https, and its pages long-poll.
   */
  setTunnel: (host: string | undefined) => void
  port: number
  /** the token now (T-2103: setToken changes it) */
  readonly token: string
  /** T-2103: the board's new token: every tab (on the old one) is closed, and the old token is refused from now on */
  setToken: (token: string) => void
  /** the address listened on: 127.0.0.1 with local, else :: (or 0.0.0.0 where there is no IPv6) */
  address: string
  /** how many tabs are connected now (T-1986: a bound board sends confirms to them only then) */
  tabs: () => number
  /** ends every tab's stream and stops listening (the backend is the caller's to stop) */
  close: () => Promise<void>
}
export type Network = { hostname: string; addresses: string[] }

/** T-1976, T-2005: a backend's reportPage for the project `root` (a real path): a formatted report page's text, only for
 *  an .html file whose real path is inside <root>/.symcc/reports (null: anything else). serve-web and web-bind share it.
 *  T-2138: also the board page (/symcc html) and the stats page (/symcc-stats html), <root>/.symcc/board.html and
 *  stats.html, and no other file there (all three kinds are self-contained: no script, so the strict CSP fits). */
export function reportPageIn(root: string): (file: string) => Promise<string | null> {
  const pages = ['board.html', 'stats.html'].map(f => join(root, '.symcc', f))
  return async file => {
    try {
      const real = await realpath(resolve(root, file))
      const ok = pages.includes(real) || (real.startsWith(join(root, '.symcc', 'reports') + sep) && extname(real) === '.html')
      if (!ok) return null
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

/** T-2126: a tab's title: "symcc | <project>", or "symcc" with no project name (page.html puts "(N) " before it). */
export const tabTitle = (project?: string): string => (project?.trim() ? `symcc | ${project.trim()}` : 'symcc')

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
/**
 * T-2026: the long-poll path beside the stream, for links that carry no SSE (a Cloudflare Quick Tunnel): a /poll with
 * nothing new is held this long, then answered empty
 */
export const POLL_MS = 25_000
/** T-2026: how many of serve's other messages (not the view or chat, of which only the newest is kept) a poll can catch up on */
export const BACKLOG = 200
/** T-2026: a polling tab that has not polled for this long is gone */
const POLL_GONE_MS = 60_000
/** T-2026: the most messages kept for one polling tab alone (its replies) until it polls for them */
const POLL_PENDING = 1000
/** T-2027: wrong tokens a client may send in a minute; past them each of its requests gets 429 until the minute is over */
export const WRONG_PER_MINUTE = 10
/** T-2027: the wait before answering a wrong token, times the client's wrong ones in the last minute */
export const WRONG_WAIT_MS = 200
/** T-2027: the most clients whose wrong tokens are counted at once */
const WRONG_CLIENTS = 10_000
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/** T-2032: how many of the last views the front keeps, to patch a polling tab a view or two behind */
const VIEWS_KEPT = 4

/** T-2045: how often the engine's notice file is read for a new notice */
export const NOTICE_MS = 1000
/** T-2045: a notice older than this when it is first seen is not played (nothing is kept for later) */
const NOTICE_STALE_MS = 30_000
/** T-2045: a polling tab whose last answer went this recently is still listening (its next poll comes at once) */
const NOTICE_POLL_GAP_MS = 5_000
/** T-2045: the notice file's text as a tab's message and its time, or undefined when it is not one */
export function noticeOf(text: string | null): { at: number; message: WebNotice } | undefined {
  let n: unknown
  try {
    n = JSON.parse(text ?? '')
  } catch {
    return undefined
  }
  if (!isRecord(n) || typeof n.at !== 'number' || typeof n.line !== 'string' || typeof n.needs_you !== 'boolean') return undefined
  const notify = n.notify
  if (notify !== 'voice' && !(typeof notify === 'string' && /^sound [1-7]$/.test(notify))) return undefined
  const set = typeof n.set === 'number' && n.set >= 1 && n.set <= 7 ? Math.floor(n.set) : 1
  return { at: n.at, message: { type: 'web-notice', line: n.line.slice(0, 300), needsYou: n.needs_you, notify, set } }
}

/**
 * T-2032: what changed in the board's view, for a tab that holds view `base`: page.html applies it and gets view `vn`.
 * `set` has each changed top-level key whole, `del` the keys gone; a changed list of items with ids (the tasks) is in
 * `items` instead: its ids in order and the items whose JSON changed.
 */
export type ViewPatch = {
  type: 'view-patch'
  base: number
  vn: number
  set: Record<string, unknown>
  del: string[]
  items?: Record<string, { ids: string[]; set: Record<string, unknown> }>
}
/** T-2032: a view as the front keeps it: its number and each top-level key's JSON (keys set to undefined left out) */
type HeldView = { n: number; view: Record<string, unknown>; json: Map<string, string> }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** a list whose items all have a string id, none twice */
function idList(v: unknown): v is { id: string }[] {
  if (!Array.isArray(v)) return false
  const ids = new Set<string>()
  for (const x of v) {
    if (!isRecord(x) || typeof x.id !== 'string' || ids.has(x.id)) return false
    ids.add(x.id)
  }
  return true
}
function viewJson(view: Record<string, unknown>): Map<string, string> {
  const json = new Map<string, string>()
  for (const [k, v] of Object.entries(view)) {
    const text = JSON.stringify(v)
    if (text !== undefined) json.set(k, text)
  }
  return json
}
const sameJson = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

/** T-2032: the patch that takes a tab from view `from` to view `to` */
function viewPatch(from: HeldView, to: HeldView): ViewPatch {
  const set: Record<string, unknown> = {}
  const items: NonNullable<ViewPatch['items']> = {}
  for (const [k, text] of to.json) {
    if (from.json.get(k) === text) continue
    const was = from.view[k]
    const now = to.view[k]
    if (from.json.has(k) && idList(was) && idList(now)) {
      const old = new Map(was.map(x => [x.id, JSON.stringify(x)]))
      const changed: Record<string, unknown> = {}
      for (const x of now) if (old.get(x.id) !== JSON.stringify(x)) changed[x.id] = x
      items[k] = { ids: now.map(x => x.id), set: changed }
    } else set[k] = now
  }
  const del = [...from.json.keys()].filter(k => !to.json.has(k))
  return { type: 'view-patch', base: from.n, vn: to.n, set, del, ...(Object.keys(items).length ? { items } : {}) }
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

/** T-2031: the browser's Accept-Encoding takes gzip (by name or `*`, with a q above 0) */
function acceptsGzip(req: IncomingMessage): boolean {
  let star = false
  for (const part of (header(req, 'accept-encoding') ?? '').toLowerCase().split(',')) {
    const [name = '', ...params] = part.split(';').map(s => s.trim())
    const q = params.find(p => p.startsWith('q='))
    const ok = q === undefined || Number(q.slice(2)) > 0
    if (name === 'gzip' || name === 'x-gzip') return ok
    if (name === '*') star = ok
  }
  return star
}
/** T-2031: the types worth gzipping (fonts and pictures are packed already) */
const packs = (type: string) => /^(text\/|application\/json|image\/svg)/.test(type)
type Gzip = {
  write(text: string): boolean
  flush(kind: number): void
  end(): void
  destroy(): void
  pipe(to: ServerResponse): void
  on(event: 'error', fn: () => void): void
  readonly destroyed: boolean
  readonly writableEnded: boolean
}
const zlib = nodeZlib as { constants: { Z_SYNC_FLUSH: number }; createGzip(): Gzip; gzipSync(body: string | Uint8Array): Uint8Array }

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (header(req, 'cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return undefined
}

/** A new random token for a board's link. */
export const newToken = () => randomBytes(24).toString('hex')

export async function startWebFront(backend: WebBackend, o: WebFrontOptions): Promise<WebFront> {
  const webview = resolve(o.webview)
  const icon = resolve(o.icon ?? join(webview, '..', '..', 'website', 'media', 'favicon.svg'))
  let token = o.token ?? newToken()
  const log = o.log ?? (line => process.stderr.write(`symcc web: ${line}\n`))

  /** T-2026: one of the front's messages, numbered; `event` is the stream's event name (none: a plain message) */
  // T-2032: n is the view's number, on the newest view's entry when it is one the front patches
  type Entry = { seq: number; data: unknown; event?: string; n?: number }
  type Waiting = { res: ServerResponse; after: number | undefined; timer: ReturnType<typeof setTimeout> }
  /** a tab: on the event stream (res), or polling (what was sent to it alone, and its one open poll) */
  // T-2031: gz is the stream's gzip in front of res, when the tab asked for it
  // T-2032: view is the view a stream tab holds (none: it gets the next one whole); a polling tab's viewAt is the view
  // its answer `seq` brought (whole: a full one), and full says it asked (ready) for the whole view again
  type Client = {
    id: string
    res?: ServerResponse
    gz?: Gzip
    view?: number
    poll?: { pending: Entry[]; waiting?: Waiting; seenMs: number; full?: boolean; viewAt?: { n: number; seq: number; whole: boolean } }
  }
  /** T-2031: the responses whose request takes gzip */
  const gzipped = new WeakSet<ServerResponse>()
  const clients = new Map<string, Client>()
  let tabsTold = 0
  const tabsChanged = () => {
    if (clients.size === tabsTold) return
    tabsTold = clients.size
    o.onTabs?.(tabsTold)
  }

  // T-2026: the backlog a poll catches up from: the newest view and chat, and the last BACKLOG other messages; a poll
  // whose `after` is below `floor` has missed some, and gets the view and chat anew
  let seq = 0
  let floor = 0
  let lastView: Entry | undefined
  let lastChat: Entry | undefined
  const others: Entry[] = []
  const record = (data: unknown, event?: string) => {
    const e: Entry = { seq: ++seq, data, ...(event ? { event } : {}) }
    const type = !event && data && typeof data === 'object' ? (data as { type?: unknown }).type : undefined
    if (type === 'view') lastView = e
    else if (type === 'chat') lastChat = e
    else {
      others.push(e)
      if (others.length > BACKLOG) floor = others.shift()!.seq
    }
  }
  // T-2032: the views serve sent, newest last, and the patches to the newest from the ones before it (by base)
  const views: HeldView[] = []
  const patches = new Map<number, ViewPatch>()
  /** the newest view for a tab that holds view `base`: a patch from it, or whole (base none or no longer kept) */
  const viewMessage = (base: number | undefined): unknown => {
    const now = views.at(-1)!
    const from = base === undefined ? undefined : views.find(v => v.n === base)
    if (!from || from === now) return lastView!.data
    let patch = patches.get(from.n)
    if (!patch) patches.set(from.n, (patch = viewPatch(from, now)))
    return patch
  }
  let viewN = 0
  const newView = (m: { type: 'view' } & Record<string, unknown>) => {
    if (!isRecord(m.view)) {
      // not a board view the page can patch (none of serve's): it goes out as it is, and the next view whole
      views.length = 0
      patches.clear()
      for (const c of clients.values()) c.view = undefined
      return toAll(m)
    }
    const json = viewJson(m.view)
    const last = views.at(-1)
    // the same view again (serve answers each tab's ready with one): the tabs have it
    if (last && sameJson(last.json, json)) return
    const held: HeldView = { n: ++viewN, view: m.view, json }
    views.push(held)
    if (views.length > VIEWS_KEPT) views.shift()
    patches.clear()
    record({ ...m, vn: held.n })
    lastView!.n = held.n
    for (const c of clients.values()) {
      if (!c.res) {
        flush(c)
        continue
      }
      write(c, viewMessage(c.view))
      c.view = held.n
    }
  }
  /** T-2032: a stream tab's ready: the whole newest view again (a polling tab's next answer has it: poll.full) */
  const viewAgain = (c: Client) => {
    const now = views.at(-1)
    if (!c.res || !now) return
    write(c, lastView!.data)
    c.view = now.n
  }
  const missed = (c: Client, after: number | undefined) => {
    const gap = after === undefined || after < floor || after > seq
    const p = c.poll!
    // T-2032: the newest view as this tab needs it: whole, as a patch from the one it holds, or not at all (it has it)
    let view = lastView
    if (lastView?.n !== undefined) {
      const knows = !gap && p.viewAt !== undefined && after! >= p.viewAt.seq
      const base = knows && (!p.full || p.viewAt!.whole) ? p.viewAt!.n : undefined
      p.full = false
      view = base === lastView.n ? undefined : { seq: lastView.seq, data: viewMessage(base), n: lastView.n }
    } else if (!gap && lastView && lastView.seq <= after!) view = undefined
    const from = gap ? [view, lastChat] : [view, lastChat, ...others].filter(e => e && (e === view || e.seq > after!))
    const own = gap ? p.pending : p.pending.filter(e => e.seq > after!)
    const messages = [...from, ...own].filter((e): e is Entry => e !== undefined).sort((a, b) => a.seq - b.seq)
    return { gap, messages }
  }
  const answer = (c: Client, got: { gap: boolean; messages: Entry[] }) => {
    const w = c.poll!.waiting
    if (!w) return
    clearTimeout(w.timer)
    c.poll!.waiting = undefined
    c.poll!.seenMs = Date.now()
    const sent = got.messages.find(e => e.n !== undefined)
    if (sent) c.poll!.viewAt = { n: sent.n!, seq, whole: (sent.data as { type?: unknown }).type === 'view' }
    const body = { seq, messages: got.messages.map(e => (e.event ? { event: e.event, data: e.data } : { data: e.data })), ...(got.gap ? { gap: true } : {}) }
    send(w.res, 200, JSON.stringify(body), 'application/json; charset=utf-8')
  }
  const flush = (c: Client) => {
    const w = c.poll?.waiting
    if (!w) return
    const got = missed(c, w.after)
    if (got.gap || got.messages.length) answer(c, got)
  }
  const end = (c: Client) => {
    if (c.gz) c.gz.end()
    else c.res?.end()
    if (c.poll?.waiting) answer(c, { gap: false, messages: [] })
  }

  const write = (c: Client, data: unknown, event?: string) => {
    if (c.res) {
      const text = `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`
      if (!c.gz) return void c.res.write(text)
      if (c.gz.destroyed || c.gz.writableEnded) return
      c.gz.write(text)
      // each event goes out whole at once, not when gzip's buffer fills
      return void c.gz.flush(zlib.constants.Z_SYNC_FLUSH)
    }
    const p = c.poll!
    p.pending.push({ seq: ++seq, data, ...(event ? { event } : {}) })
    if (p.pending.length > POLL_PENDING) p.pending.shift()
    flush(c)
  }
  const toAll = (data: unknown, event?: string) => {
    record(data, event)
    for (const c of clients.values()) {
      if (c.res) write(c, data, event)
      else flush(c)
    }
  }

  /** T-1985: the front's id of each request still waiting for serve's reply → the tab that asked and its own id */
  const asked = new Map<number, { client: string; id: number }>()
  /** T-2077: serve's last status action (its `needs` titles each tab) */
  let lastStatus: EditorAction | undefined
  let nextId = FRONT_IDS
  // T-2103: the New link being made: its token, its save, and each asker's reply (and wait for a polling tab)
  type LinkRun = { next: string; saved: Promise<void>; holds: Promise<void>[] }
  let linkRun: LinkRun | undefined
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
      if (m && m.type === 'view') return newView(m as { type: 'view' } & Record<string, unknown>)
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
    // T-2077: the engine's toasts are said in the page too; the status (how many need you) titles the tab, and a tab
    // that comes later is told the last one when it is ready
    else if (a.do === 'toast') toAll(a, 'host')
    else if (a.do === 'status') {
      lastStatus = a
      toAll(a, 'host')
    }
    // T-2074: the chat's agent picker and the proxy's "Use and restart"; a board bound to VS Code's chat changes neither
    else if (a.do === 'setting') {
      if (o.bound) log(`setting ${a.key}: a board bound to the editor's chat changes none of its settings; ignored`)
      else void backend.setting?.(a.key, a.value)
    }
  })

  const fromPage = (clientId: string, client: Client | undefined, m: { type: string } & Record<string, unknown>, base: string) => {
    if (m.type === 'ready') {
      if (client) {
        // T-2032: a polling tab gets it with the engine's state, in the same answer
        if (client.poll) client.poll.full = true
        write(client, { type: 'engine', engine: backend.state() })
        if (backend.editorInfo) write(client, o.bound ? proxyBlank(backend.editorInfo()) : backend.editorInfo())
        // T-2032: and the whole view again (serve's answer to ready is mostly the same view, which goes to no tab)
        viewAgain(client)
        if (lastStatus) write(client, lastStatus, 'host')
      }
    } else if (m.type === 'restart') return void backend.restart?.()
    else if (o.bound && BOUND_ONLY.has(m.type)) {
      log(`${m.type}: a board bound to the editor's chat changes none of its settings; ignored`)
      if (client && typeof m.id === 'number') write(client, { type: 'reply', id: m.id, ok: false, text: `This board is bound to ${o.bound.client === 'claude' ? "Claude Code's" : "VS Code's"} chat: that is ${boundSet(o.bound.client)}.` })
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
    } else if (m.type === 'new-link') {
      // T-2103: the asking tab is told its own new link (the address it came by) just before every tab is closed
      const id = typeof m.id === 'number' ? m.id : undefined
      const reply = (ok: boolean, text: string) => client && id !== undefined && write(client, { type: 'reply', id, ok, text })
      if (!backend.newLink) return void reply(false, 'This board has no New link: its link is the one its editor gave.')
      // two asks at once share one new token: each asker is told it, and the old one goes once every asker has heard
      if (!linkRun) {
        const next = newToken()
        const run: LinkRun = { next, saved: backend.newLink(next), holds: [] }
        linkRun = run
        void run.saved.then(
          async () => {
            for (let n = -1; n !== run.holds.length; ) {
              n = run.holds.length
              await Promise.all(run.holds)
            }
            linkRun = undefined
            setToken(next)
          },
          () => {
            linkRun = undefined
          },
        )
      }
      const run = linkRun
      run.holds.push(
        run.saved.then(
          async () => {
            const seen = client?.poll?.seenMs
            reply(true, `${base}/?token=${run.next}`)
            // a polling tab between two polls gets the reply in its next one (at most 3 s), then the old token goes
            for (let until = Date.now() + 3000; client?.poll && client.poll.seenMs === seen && clients.get(clientId) === client && Date.now() < until; )
              await new Promise<void>(done => setTimeout(done, 50))
          },
          (e: Error) => {
            log(`new-link: ${e.message}`)
            reply(false, `Could not make a new link: ${e.message}`)
          },
        ),
      )
      return
    } else if (EDITOR_ONLY.has(m.type)) return log(`${m.type}: only an editor can do that; ignored`)
    // T-2037: serve keeps what each tab has open apart (a tab's page that closes takes back only its own)
    if (m.type === 'get-task' || m.type === 'get-part') return backend.send({ op: 'webview', surface: 'panel', message: { ...m, tab: clientId }, web: true })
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
  let tunnel: string | undefined
  /** T-2027: the request came through the tunnel: its Host is the tunnel's exact name (https: no port, or 443) */
  const viaTunnel = (req: IncomingMessage) => {
    const host = (header(req, 'host') ?? '').toLowerCase()
    return tunnel !== undefined && (host === tunnel || host === `${tunnel}:443`)
  }
  /** T-2027: who sent it: through the tunnel cloudflared's Cf-Connecting-IP (only from cloudflared, on loopback) */
  const clientIp = (req: IncomingMessage) => {
    const socket = req.socket?.remoteAddress ?? ''
    const cf = header(req, 'cf-connecting-ip')
    return cf && LOOPBACK.has(socket) && viaTunnel(req) ? `cf ${cf.trim().slice(0, 64)}` : socket
  }
  /** T-2027: each client's wrong tokens in the last minute (times) */
  const wrong = new Map<string, number[]>()
  const wrongNow = (ip: string) => {
    const since = Date.now() - 60_000
    const list = (wrong.get(ip) ?? []).filter(t => t > since)
    if (list.length) wrong.set(ip, list)
    else wrong.delete(ip)
    return list
  }

  /** Why a request is refused, or undefined when it names this machine, comes from a page of this server, with the token. */
  const refusal = (req: IncomingMessage, url: URL): string | undefined => {
    const host = (header(req, 'host') ?? '').toLowerCase()
    const tunneled = viaTunnel(req)
    const at = splitHost(host)
    if (!tunneled && (!at || at.port !== port || !machineNames(lan, net).has(at.name))) return 'wrong Host'
    const origin = header(req, 'origin')
    if (origin !== undefined && origin.toLowerCase() !== (tunneled ? `https://${tunnel}` : `http://${host}`)) return 'wrong Origin'
    if (req.method === 'POST' && origin === undefined) return 'a POST with no Origin'
    // T-2105: a tap on the link in another app is a cross-site top-level open of the page; it still needs the token
    const pageOpen = req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')
      && header(req, 'sec-fetch-mode') === 'navigate' && header(req, 'sec-fetch-dest') === 'document'
    if (header(req, 'sec-fetch-site') === 'cross-site' && !pageOpen) return 'cross-site'
    const given = url.searchParams.get('token') ?? cookie(req, cookieName())
    if (given === undefined) return 'no token'
    if (!sameText(given, token)) return 'wrong token'
    return undefined
  }

  const send = (res: ServerResponse, status: number, body: string | Uint8Array, type = 'text/plain; charset=utf-8', more: Record<string, string> = {}) => {
    const gz = gzipped.has(res) && packs(type) && body.length > 0
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...(packs(type) ? { vary: 'Accept-Encoding' } : {}),
      ...(gz ? { 'content-encoding': 'gzip' } : {}),
      ...more,
    })
    res.end(gz ? zlib.gzipSync(body) : body)
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      return send(res, 400, 'bad request\n')
    }
    // T-2027: only requests through the public tunnel are counted, so local and Wi-Fi opens never get 429
    const ip = viaTunnel(req) ? clientIp(req) : undefined
    if (ip !== undefined && wrongNow(ip).length >= WRONG_PER_MINUTE) {
      log(`refused ${req.method} ${url.pathname}: too many wrong tokens from ${ip} in a minute`)
      return send(res, 429, 'too many wrong tokens; try again in a minute\n', undefined, { 'retry-after': '60' })
    }
    const why = refusal(req, url)
    if (why) {
      log(`refused ${req.method} ${url.pathname}: ${why}`)
      if (why === 'wrong token' && ip !== undefined) {
        // T-2027: a guess waits longer each time, and the eleventh in a minute gets 429 (above)
        const list = wrongNow(ip)
        list.push(Date.now())
        if (!wrong.has(ip) && wrong.size >= WRONG_CLIENTS) wrong.delete(wrong.keys().next().value!)
        wrong.set(ip, list)
        await new Promise<void>(done => setTimeout(done, list.length * (o.wrongWaitMs ?? WRONG_WAIT_MS)))
      }
      return send(res, 403, 'forbidden\n')
    }
    if (acceptsGzip(req)) gzipped.add(res)
    const clientId = (url.searchParams.get('client') ?? '').slice(0, 64)
    const tunneled = viaTunnel(req)
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      if (tunneled && url.searchParams.has('token')) {
        // T-2027: the public link's first open: the token goes into a cookie, and off the address (history, screenshots)
        url.searchParams.delete('token')
        const rest = url.searchParams.toString()
        return send(res, 302, '', undefined, {
          location: `${url.pathname}${rest ? `?${rest}` : ''}`,
          'set-cookie': `${cookieName()}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/`,
        })
      }
      const nonce = randomBytes(16).toString('base64')
      let html = o.page.replaceAll('{{NONCE}}', nonce).replaceAll('{{TOKEN}}', token)
      // T-1987: page.html's script and the webview read these off the body (web-words.ts has the words)
      if (o.bound) html = html.replace(/<body\b([^>]*)>/, (_, a: string) => `<body${a} data-bound="${attr(o.bound!.folder)}"${o.bound!.client === 'claude' ? ' data-bound-client="claude"' : ''} data-closed="${attr(boundClosed(o.bound!.client))}">`)
      // T-2027: a Quick Tunnel carries no SSE: its pages long-poll
      // T-2126: the tab's title names the project, so several boards in tabs can be told apart; the page's status keeps it
      if (o.project?.trim()) {
        const title = attr(tabTitle(o.project))
        html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`).replace(/<body\b([^>]*)>/, (_, a: string) => `<body${a} data-title="${title}">`)
      }
      if (o.poll || tunneled) html = html.replace(/<body\b([^>]*)>/, (_, a: string) => `<body${a} data-poll="1">`)
      const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
      return send(res, 200, html, 'text/html; charset=utf-8', {
        'content-security-policy': csp,
        'set-cookie': `${cookieName()}=${token}; HttpOnly;${tunneled ? ' Secure;' : ''} SameSite=Lax; Path=/`,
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
    if (req.method === 'GET' && url.pathname === '/favicon.svg') {
      const body = await readFile(icon).catch(() => undefined)
      return body ? send(res, 200, body, 'image/svg+xml') : send(res, 404, 'not found\n')
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      if (!clientId) return send(res, 400, 'no client\n')
      const zip = gzipped.has(res)
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        // no-transform and no buffering: a proxy on the way must pass each event on at once, as it is
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
        'x-content-type-options': 'nosniff',
        vary: 'Accept-Encoding',
        ...(zip ? { 'content-encoding': 'gzip' } : {}),
        connection: 'keep-alive',
      })
      const client: Client = { id: clientId, res }
      if (zip) {
        const gz = zlib.createGzip()
        gz.on('error', () => res.end())
        gz.pipe(res)
        res.on('close', () => gz.destroy())
        client.gz = gz
        gz.write(': symcc\nretry: 1000\n\n')
        gz.flush(zlib.constants.Z_SYNC_FLUSH)
      } else res.write(': symcc\nretry: 1000\n\n')
      const old = clients.get(clientId)
      if (old) end(old)
      clients.set(clientId, client)
      tabsChanged()
      // a tab that leaves: Node closes res; bun 1.3 closes only req
      const left = () => {
        if (clients.get(clientId) === client) clients.delete(clientId)
        tabsChanged()
      }
      res.on('close', left)
      req.on('close', left)
      return
    }
    if (req.method === 'GET' && url.pathname === '/poll') {
      // T-2026: what the tab has not had yet (after `after`), at once, or as soon as there is some, or empty after pollMs;
      // a tab has one poll open: a new one ends the old
      if (!clientId) return send(res, 400, 'no client\n')
      const raw = url.searchParams.get('after')
      const after = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : undefined
      let client = clients.get(clientId)
      if (!client?.poll) {
        if (client) end(client)
        client = { id: clientId, poll: { pending: [], seenMs: Date.now() } }
        clients.set(clientId, client)
        tabsChanged()
      }
      const p = client.poll!
      if (p.waiting) answer(client, { gap: false, messages: [] })
      p.seenMs = Date.now()
      if (after !== undefined && after <= seq) p.pending = p.pending.filter(e => e.seq > after)
      const c = client
      const timer = setTimeout(() => answer(c, { gap: false, messages: [] }), o.pollMs ?? POLL_MS)
      const waiting: Waiting = { res, after, timer }
      p.waiting = waiting
      res.on('close', () => {
        if (p.waiting !== waiting) return
        clearTimeout(timer)
        p.waiting = undefined
      })
      return flush(client)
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
      fromPage(clientId, clients.get(clientId), m as { type: string } & Record<string, unknown>, tunneled ? `https://${tunnel}` : `http://${(header(req, 'host') ?? '').toLowerCase()}`)
      return send(res, 204, '')
    }
    if (req.method === 'GET' && url.pathname === '/report-page') {
      // T-1976: a report's formatted page (`/symcc-task T-n report N` wrote it) in a tab of the board's browser, with no
      // script allowed to run in it; the backend says which files may be served (T-2138: the board and stats pages too)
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
  const beat = setInterval(() => {
    const now = Date.now()
    for (const c of clients.values()) {
      if (c.res) write(c, {}, 'beat')
      else if (!c.poll!.waiting && now - c.poll!.seenMs > POLL_GONE_MS) clients.delete(c.id)
    }
    tabsChanged()
  }, o.beatMs ?? BEAT_MS)

  // T-2045: each new notice in the engine's file goes to the tabs listening now: a stream, or a poll held open. It is
  // kept for none (no backlog, nothing for a tab that comes later), and the one already there at start is not played
  let noticeAt: number | undefined
  let reading = false
  const readNotice = async () => (o.notified ? noticeOf(await readFile(o.notified, 'utf8').catch(() => null)) : undefined)
  if (o.notified) noticeAt = (await readNotice())?.at ?? 0
  const notices = o.notified
    ? setInterval(async () => {
        if (reading) return
        reading = true
        try {
          const n = await readNotice()
          if (!n || n.at === noticeAt) return
          const fresh = noticeAt === undefined || n.at > noticeAt
          noticeAt = n.at
          if (!fresh || Date.now() - n.at > NOTICE_STALE_MS) return
          // a polling tab between two polls (its last answer just went) gets it in its next one
          const now = Date.now()
          for (const c of clients.values()) if (c.res || c.poll?.waiting || now - (c.poll?.seenMs ?? 0) < NOTICE_POLL_GAP_MS) write(c, n.message)
        } finally {
          reading = false
        }
      }, o.noticeMs ?? NOTICE_MS)
    : undefined

  let closed: Promise<void> | undefined
  const close = () =>
    (closed ??= (async () => {
      clearInterval(beat)
      if (notices) clearInterval(notices)
      for (const c of clients.values()) end(c)
      clients.clear()
      await new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections?.()
      })
    })())
  const url = (host: string) => `http://${host}:${port}/?token=${token}`
  const urls = () => [
    url('127.0.0.1'),
    ...(lan ? net().addresses.filter(a => address === '::' || !a.includes(':')).map(a => url(urlHost(a))) : []),
    ...(tunnel ? [`https://${tunnel}/?token=${token}`] : []),
  ]
  const setTunnel = (host: string | undefined) => {
    tunnel = host?.toLowerCase()
  }
  const setToken = (next: string) => {
    if (next === token) return
    token = next
    for (const c of clients.values()) end(c)
    clients.clear()
    tabsChanged()
  }
  return {
    get url() {
      return url('127.0.0.1')
    },
    urls,
    setTunnel,
    port,
    get token() {
      return token
    },
    setToken,
    address,
    tabs: () => clients.size,
    close,
  }
}
