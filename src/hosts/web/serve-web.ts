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
//       T-2027: with the machine setting `tunnel` on (--set-tunnel on|off sets it; --tunnel: on for this start) it also
//       starts cloudflared (./web-tunnel.ts) for a https://….trycloudflare.com link from anywhere, put last, waiting at
//       most 20 s for it; with no cloudflared it starts anyway and says how to install it. --local keeps it off.
//       T-2078: --open opens the 127.0.0.1 link (never a LAN or tunnel one) in the default browser once it is up;
//       bin/symcc (`symcc web [folder]`) passes it unless --no-open.
//       T-2103: the link stays the same from start to start: with no --port (or token) given, the project's saved ones in
//       <project>/.symcc/web-link.json ({"token","port"}, mode 0600; made on the first start) are used. A busy saved
//       port gives a free one, saved, and one log line saying the link changed. The board's New link (or --new-link,
//       which prints the new link and exits; a running board takes it within a second) makes a new token on the same
//       port and closes every tab on the old one.

import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { chmod, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EditorAction, EditorSettings, ExtensionToWebview } from '../vscode/contract'
import { Engine } from '../vscode/extension/src/engine'
import { LAN_WARNING, newToken, reportPageIn, startWebFront, type Network, type WebBackend, type WebEvent } from './web-front'
import { missingLine, readTunnelSetting, setTunnelSetting, startTunnel, TUNNEL_MARK, TUNNEL_NOTE, TUNNEL_WAIT_MS, TUNNEL_WARNING, tunnelOn, type Tunnel } from './web-tunnel'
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
  /** T-2027: start the Cloudflare tunnel this time, whatever the setting (--tunnel) */
  tunnel?: boolean
  /** T-2027, the command line only: turn the tunnel setting on or off in --settings, and exit (--set-tunnel on|off) */
  setTunnel?: 'on' | 'off'
  /** T-2027: the cloudflared program (default: cloudflared on the PATH; tests: a fake) */
  cloudflared?: string
  /** T-2027: how long a start waits for the tunnel's address (default 20 s; tests) */
  tunnelWaitMs?: number
  /** T-2027: the links changed after the start (cloudflared started again with a new address) */
  onLinks?: () => void
  /** T-2078: open the 127.0.0.1 link in the default browser once the board is up (--open) */
  open?: boolean
  /** T-2078: what opens a link (default: openInBrowser; tests: a fake) */
  opener?: (url: string, log: (line: string) => void) => void
  /** T-2103, the command line only: give the project's board a new token (its port kept), print the link, and exit (--new-link) */
  newLink?: boolean
  /** T-2103: how often the running board reads web-link.json for a new token (default 1 s; tests) */
  linkCheckMs?: number
}

/** T-2078: the command that opens a link in the default browser on this platform: open, start or xdg-open. */
export function browserCommand(platform: string, url: string): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]]
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]]
  return ['xdg-open', [url]]
}

/** T-2078: opens `url` in the default browser, on its own (never waited for); a failure is one log line. */
export function openInBrowser(url: string, log: (line: string) => void): void {
  const [cmd, args] = browserCommand(process.platform, url)
  const failed = (why: string) => log(`couldn't open a browser (${cmd}: ${why}); open the link yourself`)
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.on('error', err => failed(err.message))
    child.unref()
  } catch (e) {
    failed((e as Error)?.message ?? String(e))
  }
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
  // T-2027: the tunnel setting is kept beside the page's settings, and stays as it is
  const tunnel = tunnelOn(await readFile(file, 'utf8').catch(() => ''))
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(tunnel ? { ...set, tunnel: true } : set, null, 2)}\n`)
  await rename(tmp, file)
}
/** What a running server keeps in its --info file (/symcc-web reads it): who it is, where, and the URLs it printed. */
export type WebInfo = { pid: number; started: number; port: number; root: string; urls: string[]; warning: string; owner?: number }

/** T-2103: a project's web board link, kept between starts in <project>/.symcc/web-link.json so a saved phone link keeps working. */
export type WebLink = { token?: string; port?: number }
export const webLinkFile = (root: string) => join(root, '.symcc', 'web-link.json')
const goodToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(t)
const goodPort = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 65536

/** T-2103: the saved link of the project at `root` (a missing, unreadable or wrong file, or field, is none). */
export async function readWebLink(root: string): Promise<WebLink> {
  try {
    const j = JSON.parse(await readFile(webLinkFile(root), 'utf8')) as Record<string, unknown>
    return { ...(goodToken(j.token) ? { token: j.token } : {}), ...(goodPort(j.port) ? { port: j.port } : {}) }
  } catch {
    return {}
  }
}

/** T-2103: saves `link` whole for the project at `root`: a temp file (only its owner may read it) renamed over the file. */
export async function writeWebLink(root: string, link: WebLink): Promise<void> {
  const file = webLinkFile(root)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify(link)}\n`, { mode: 0o600 })
    await chmod(tmp, 0o600)
    await rename(tmp, file)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

/** T-2103: `serve-web --new-link`: a new token for the project (its port kept); a running board takes it within a second. */
export async function newWebLink(root: string): Promise<WebLink> {
  const real = await realpath(resolve(root))
  const link = { ...(await readWebLink(real)), token: newToken() }
  await writeWebLink(real, link)
  return link
}

/** T-2103: whether some program already answers on 127.0.0.1:`port` (or ::1): then the saved port is busy, even where a listen on :: would work */
export async function portAnswers(port: number): Promise<boolean> {
  const at = (host: string) =>
    new Promise<boolean>(done => {
      const s = connect({ host, port })
      const end = (yes: boolean) => {
        clearTimeout(timer)
        s.destroy()
        done(yes)
      }
      const timer = setTimeout(() => end(false), 500)
      s.once('connect', () => end(true))
      s.once('error', () => end(false))
    })
  return (await Promise.all([at('127.0.0.1'), at('::1')])).some(Boolean)
}

/** T-2103: how often a running board reads web-link.json for a token `--new-link` wrote */
const LINK_CHECK_MS = 1000
export type WebServer = {
  /** the 127.0.0.1 URL, with the token (T-2103: the token now, after a New link) */
  readonly url: string
  /** every URL that reaches the board, with the token: 127.0.0.1 first, then one per LAN address (IPv4 before IPv6) */
  urls: () => string[]
  port: number
  readonly token: string
  /** the address listened on: 127.0.0.1 with local, else :: (or 0.0.0.0 where there is no IPv6) */
  address: string
  /** T-2027: the lines under the URLs: the LAN warning when other devices can reach it, and the tunnel's */
  warning: () => string
  /** T-2027: the Cloudflare tunnel, when one was started */
  tunnel?: Tunnel
  close: () => Promise<void>
}
export type { Network } from './web-front'
export { LAN_WARNING, machineNetwork, splitHost } from './web-front'

/** T-2027: a URL as printed: the Cloudflare one marked. */
export const linkLine = (u: string) => (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\//.test(u) ? `  ${u} ${TUNNEL_MARK}` : `  ${u}`)

/** What the command prints on start: each URL, and the warning when other devices can reach it. */
export function startLines(root: string, web: WebServer): string[] {
  const urls = web.urls()
  const lines = [`symcc board for ${root}:`, ...urls.map(linkLine)]
  const warning = web.warning()
  if (warning) lines.push(warning)
  return lines
}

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

export async function startWebServer(o: WebOptions): Promise<WebServer> {
  const root = await realpath(resolve(o.root))
  const symcc = resolve(o.symcc ?? home)
  const webview = join(symcc, 'editor', 'webview')
  const log = o.log ?? (line => process.stderr.write(`symcc web: ${line}\n`))
  const page = await readFile(join(home, 'src', 'hosts', 'web', 'page.html'), 'utf8')
  const version = await readFile(join(symcc, '.claude-plugin', 'plugin.json'), 'utf8')
    .then(t => String((JSON.parse(t) as { version?: unknown }).version ?? ''))
    .catch(() => '')

  // T-1843: the web board's own machine settings, read at start and kept as the page changes them
  const settingsFile = resolve(o.settings ?? defaultSettingsFile())
  let set = await readWebSettings(settingsFile)
  /** the agents note the chat was last given (each start passes a new one only) */
  let noted = ''
  const given = () => o.args ?? []
  const serveEnv = (): Record<string, string> => {
    const p = set.proxy
    // T-2161: never inherit the extension's SYMCC_EDITOR_WEB_BIND=1: no editor here serves a bind
    return { ...(o.env ?? {}), ...(p ? { HTTPS_PROXY: p, https_proxy: p, HTTP_PROXY: p, http_proxy: p } : {}), SYMCC_EDITOR_WEB_BIND: '0' }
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
    emit({ kind: 'webview', message: editorInfo() })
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
  /** T-1845: with no editor to open a file in (always, on the web), the page gets it read-only (show-text), or a notice that it can't. */
  const showInstead = async (a: Extract<EditorAction, { do: 'open-file' }>, why: string) => {
    const text = a.folder ? null : await projectText(a.path)
    log(`open-file: ${why}; ${text === null ? 'told the page' : 'shown in the page instead'}`)
    if (text === null) emit({ kind: 'editor', action: { do: 'notify', level: 'warning', text: `Could not open ${a.path} here (${why}).` } })
    else emit({ kind: 'editor', action: { do: 'show-text', name: a.path, language: 'markdown', content: text } })
  }
  /** T-2073: never `code -g` on the board's machine: the person at the page may be on another one */
  const openFile = (a: Extract<EditorAction, { do: 'open-file' }>) => void showInstead(a, 'a web board has no editor')

  /** serve's events, for the front (startWebFront listens once) */
  const listeners = new Set<(e: WebEvent) => void>()
  const emit = (e: WebEvent) => {
    for (const l of listeners) l(e)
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
      state: s => emit({ kind: 'state', state: s }),
      ready: r => log(`serve ${r.version} is running for ${root}`),
      webview: (message, surface) => emit({ kind: 'webview', message, ...(surface ? { surface } : {}) }),
      editor: action => emit({ kind: 'editor', action }),
      log,
    },
  )

  const backend: WebBackend = {
    state: () => engine.state,
    send: line => engine.send(line),
    onEvent: (on: (e: WebEvent) => void) => void listeners.add(on),
    editorInfo,
    restart: () => engine.restart(),
    setting: changeSetting,
    openFile,
    readFile: projectText,
    reportPage: reportPageIn(root),
    // T-2103: the page's New link: saved first (a failure keeps the old one), then the front closes every tab
    newLink: async (t: string) => {
      gone.add(known)
      known = t
      // a one-off --port start keeps the saved port, as startup does (T-2135)
      await writeWebLink(root, { ...(await readWebLink(root)), token: t, ...(o.port === undefined ? { port: front.port } : {}) })
      log(`a new link was made on the board; phones with the old link lose access: ${linkAt(t)}`)
      setTimeout(() => o.onLinks?.(), 0)
    },
  }
  const frontOptions = (port: number | undefined, token: string | undefined) => ({
    page,
    webview,
    ...(port !== undefined ? { port } : {}),
    ...(o.local !== undefined ? { local: o.local } : {}),
    ...(o.network ? { network: o.network } : {}),
    ...(token !== undefined ? { token } : {}),
    // T-2045: the engine's notices (voice.ts NOTICE_FILE), said or chimed in each tab
    notified: join(root, '.symcc', 'notified.json'),
    // T-2126: the project's folder name in each tab's title, as the board's own title shows it
    project: basename(root),
    log,
  })
  // T-2103: with no --port or token given, this project's saved ones, so its link stays the same from start to start
  const saved = o.port === undefined || o.token === undefined ? await readWebLink(root) : {}
  const token = o.token ?? saved.token ?? newToken()
  let known = token
  // tokens this board left behind: a file read that started before a New link never brings one back
  const gone = new Set<string>()
  const linkAt = (t: string) => `http://127.0.0.1:${front.port}/?token=${t}`
  const savedPort = o.port === undefined ? saved.port : undefined
  let front: Awaited<ReturnType<typeof startWebFront>>
  const heard = new Set(listeners)
  try {
    // a program on 127.0.0.1 alone doesn't stop a listen on :: (macOS), yet would get the 127.0.0.1 link and its token
    if (savedPort !== undefined && (await portAnswers(savedPort))) throw Object.assign(new Error(`port ${savedPort} is in use`), { code: 'EADDRINUSE' })
    front = await startWebFront(backend, frontOptions(o.port ?? savedPort, token))
  } catch (e) {
    if (savedPort === undefined || (e as { code?: unknown })?.code !== 'EADDRINUSE') throw e
    // the front that couldn't listen hears nothing more
    for (const l of [...listeners]) if (!heard.has(l)) listeners.delete(l)
    front = await startWebFront(backend, frontOptions(0, token))
    log(`port ${savedPort} (this project's saved one) is busy, so the link changed: ${front.url}`)
  }
  if (o.token === undefined || o.port === undefined) {
    const keep: WebLink = { ...saved, ...(o.token === undefined ? { token } : {}), ...(o.port === undefined ? { port: front.port } : {}) }
    if (keep.token !== saved.token || keep.port !== saved.port)
      await writeWebLink(root, keep).catch((e: Error) => log(`couldn't save the link in ${webLinkFile(root)}: ${e.message}`))
  }
  let closed: Promise<void> | undefined
  // T-2103: a token `serve-web --new-link` wrote is taken here, with the board running
  const linkCheck =
    o.token === undefined
      ? setInterval(() => {
          void readWebLink(root).then(l => {
            if (!l.token || l.token === known || gone.has(l.token) || closed) return
            gone.add(known)
            known = l.token
            front.setToken(l.token)
            log(`the link was changed (serve-web --new-link); phones with the old link lose access: ${front.url}`)
            o.onLinks?.()
          })
        }, o.linkCheckMs ?? LINK_CHECK_MS)
      : undefined
  ;(linkCheck as unknown as { unref?: () => void } | undefined)?.unref?.()
  engine.start()

  // T-2027: the link from anywhere, when the setting or --tunnel asks for it
  const wanted = o.tunnel === true || (await readTunnelSetting(settingsFile))
  const notes: string[] = []
  let tunnel: Tunnel | undefined
  if (wanted && o.local) notes.push('No link from anywhere with --local: the board stays on this machine.')
  else if (wanted) {
    tunnel = startTunnel({
      port: front.port,
      ...(o.cloudflared ? { bin: o.cloudflared } : {}),
      waitMs: o.tunnelWaitMs ?? TUNNEL_WAIT_MS,
      log,
      onHost: h => {
        front.setTunnel(h)
        const link = `https://${h}/?token=${front.token}`
        log(`cloudflared started again: the link from anywhere is now ${link}`)
        emit({ kind: 'editor', action: { do: 'notify', level: 'info', text: `The link from anywhere changed (cloudflared started again): ${link}` } })
        o.onLinks?.()
      },
    })
    const h = await tunnel.ready
    front.setTunnel(h)
    if (tunnel.missing()) notes.push(missingLine())
    else if (!h) notes.push('No link from anywhere yet: cloudflared gave no address in time; see the log.')
    else notes.push(TUNNEL_NOTE, ...(o.tunnel ? [TUNNEL_WARNING] : []))
  }
  const warning = () => [...(front.address !== '127.0.0.1' ? [LAN_WARNING] : []), ...notes].join(' ')
  // T-2078: the link for this computer only: a LAN or tunnel link would leave the token on another address
  if (o.open) (o.opener ?? openInBrowser)(front.url, log)

  const close = () =>
    (closed ??= (async () => {
      if (linkCheck) clearInterval(linkCheck)
      await tunnel?.stop()
      await front.close()
      await engine.stop()
      await saving
    })())
  return {
    get url() {
      return front.url
    },
    urls: front.urls,
    port: front.port,
    get token() {
      return front.token
    },
    address: front.address,
    warning,
    ...(tunnel ? { tunnel } : {}),
    close,
  }
}

/** A startWebServer failure as the one line the command prints: what to fix, no stack trace. */
export function startupError(e: unknown, o: WebOptions): string {
  const err = (e ?? {}) as { code?: unknown; path?: unknown; port?: unknown; message?: unknown }
  const onRoot = typeof err.path !== 'string' || resolve(err.path) === resolve(o.root)
  if ((err.code === 'ENOENT' || err.code === 'ENOTDIR') && onRoot) return `symcc web: ${o.root} is not a folder`
  if (err.code === 'EADDRINUSE') return `symcc web: port ${typeof err.port === 'number' ? err.port : (o.port ?? 0)} is in use; pick another --port, or 0 for any free port`
  return `symcc web: ${typeof err.message === 'string' ? err.message : String(e)}`
}

export const USAGE = 'usage: node editor/serve-web.mjs (or bun src/hosts/web/serve-web.ts) [--root <project>] [--port <n>] [--local] [--node <node>] [--symcc <folder>] [--settings <file>] [--owner-pid <pid>] [--owner-check-ms <ms>] [--tunnel] [--open] [--set-tunnel on|off] [--new-link] [--background] [serve options]'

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
    else if (a === '--tunnel') o.tunnel = true
    else if (a === '--open') o.open = true
    else if (a === '--new-link') o.newLink = true
    else if (a === '--set-tunnel') {
      const v = value()
      if (v !== 'on' && v !== 'off') return 'symcc web: --set-tunnel takes on or off'
      o.setTunnel = v
    } else if (a === '--cloudflared') o.cloudflared = value()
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
    if (now && now.pid === child.pid) return { lines: [`symcc board for ${now.root}:`, ...now.urls.map(linkLine), ...(now.warning ? [now.warning] : [])], code: 0 }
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
  if (o.setTunnel) {
    const file = resolve(o.settings ?? defaultSettingsFile())
    let said = ''
    try {
      said = await setTunnelSetting(file, o.setTunnel === 'on')
    } catch (e) {
      // T-2042: one line with the reason (no stack trace), the last line /symcc-web tunnel shows
      const why = (e as { code?: unknown })?.code ?? (e as Error)?.message ?? String(e)
      process.stderr.write(`symcc web: could not write ${file}: ${String(why)}\n`)
      process.exit(1)
    }
    process.stdout.write(`${said}\n`)
    process.exit(0)
  }
  if (o.newLink) {
    try {
      const link = await newWebLink(o.root)
      const where = link.port ? `http://127.0.0.1:${link.port}/?token=${link.token}` : `?token=${link.token} (the port comes at the board's first start)`
      process.stdout.write(`symcc web: a new link: ${where}\nPhones with the old link lose access; a running board takes it within a second.\n`)
      process.exit(0)
    } catch (e) {
      process.stderr.write(`${startupError(e, o)}\n`)
      process.exit(2)
    }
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
  const info = o.info ? resolve(o.info) : undefined
  let root = ''
  let web: WebServer | undefined
  const writeInfo = () =>
    info && web
      ? writeWebInfo(info, {
          pid: process.pid,
          started: Date.now() - process.uptime() * 1000,
          port: web.port,
          root,
          urls: web.urls(),
          warning: web.warning(),
          ...(o.ownerPid ? { owner: o.ownerPid } : {}),
        })
      : Promise.resolve()
  // T-2027: a new tunnel address goes into --info, for /symcc-web to show (keeping /symcc-web keep's choice)
  const relink = async () => {
    if (!info) return
    const now = parseWebInfo(await readFile(info, 'utf8').catch(() => ''))
    if (now && now.pid === process.pid && now.owner === undefined) o.ownerPid = undefined
    await writeInfo()
  }
  try {
    web = await startWebServer({ ...o, onLinks: () => void relink() })
  } catch (e) {
    process.stderr.write(`${startupError(e, o)}\n`)
    process.exit(2)
  }
  const lines = startLines(o.root, web!)
  process.stdout.write(`${lines.join('\n')}\n`)
  root = await realpath(resolve(o.root))
  await writeInfo()
  const stop = () =>
    void web!
      .close()
      .then(() => (info ? removeWebInfo(info, process.pid) : undefined))
      .then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  if (o.ownerPid) watchOwner(o.ownerPid, { ...(info ? { info } : {}), ...(o.ownerCheckMs ? { everyMs: o.ownerCheckMs } : {}) }, stop)
}
