// T-1986: the web board served by an editor on its own serve ("symcc: Open this chat on the web"): one lead, one chat,
// one queue for the editor's webviews and every browser tab. The front (./web-front.ts) runs over the editor's engine:
// a tab's messages go to serve as the panel's do, and serve's posts to the webviews, its state and its confirms (while a
// tab is open) go to the tabs too. A confirm then has two answers, the editor's and a tab's: the first wins.
// The bound board keeps <project>/.symcc/web.json with `bound: true` and the editor's own pid, which /symcc-web never
// signals (src/engine/app/web-board.ts); it lives as long as the editor's window (no owner checks). This file has no
// vscode import, so it runs in tests with a fake engine.
// T-2027: with the machine setting `tunnel` on (~/.symcc/web-settings.json) it also starts cloudflared for a link from
// anywhere (./web-tunnel.ts), last among the links; a new one after a crash is posted in the chat.
// T-2172: with no port or token given, the link stays the same from start to start: the project's saved one in
// <project>/.symcc/web-link.json, which /symcc-web keeps too (./web-link.ts). A busy saved port gives a free one, saved.
// T-2175: the page's New link works here too, and a token `serve-web --new-link` wrote is taken within a second.

import { spawnSync } from 'node:child_process'
import { mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { EditorAction, EngineState, ExtensionLine, ExtensionToWebview, Surface } from '../vscode/contract'
import { reportPageIn, startWebFront, type WebEvent, type WebFront } from './web-front'
import { LAN_WARNING, type Network } from './web-host'
import { startOnLink, watchWebLink, writeWebToken } from './web-link'
import { missingLine, readTunnelSetting, startTunnel, TUNNEL_NOTE, TUNNEL_WAIT_MS, type Tunnel } from './web-tunnel'

/** What web.json holds: a board /symcc-web started (serve-web.ts) or, with `bound`, one an editor serves itself. */
/** T-2067: `client` 'claude': a Claude Code session's chat, served by the helper claude-bind.ts (pid: the helper's, owner: Claude Code's). */
export type BoardInfo = { pid: number; started: number; port: number; root: string; urls: string[]; warning: string; owner?: number; bound?: true; client?: 'claude' }

type Confirm = Extract<EditorAction, { do: 'confirm' }>

export type WebBindOptions = {
  /** the project folder */
  root: string
  /** page.html's text, from the symcc copy in use */
  page: string
  /** the copy's built webview files */
  webview: string
  /** true: this machine only; false: other devices on the network too */
  local: boolean
  /** the editor's own serve: its state now, and a line for it */
  engine: { state: () => EngineState; send: (line: ExtensionLine) => void }
  editorInfo?: () => ExtensionToWebview
  restart?: () => unknown
  /** told before a board /symcc-web started is stopped to make way for this one */
  replacing?: (info: BoardInfo) => void
  /** web.json (default: <root>/.symcc/web.json) */
  info?: string
  port?: number
  network?: () => Network
  token?: string
  log?: (line: string) => void
  /** T-2027: the web board's machine settings file, whose `tunnel` turns the link from anywhere on (default: ~/.symcc/web-settings.json) */
  settings?: string
  /** T-2027: the cloudflared program (default: cloudflared on the PATH; tests: a fake) */
  cloudflared?: string
  /** T-2027: how long the bind waits for the tunnel's address (default 20 s; tests) */
  tunnelWaitMs?: number
  /** T-2049: told when the board changes while it runs: a tab connects or leaves, or the link from anywhere changes */
  changed?: () => void
  /** T-2175: how often the board reads web-link.json for a token `serve-web --new-link` wrote (default 1 s; tests) */
  linkCheckMs?: number
  /**
   * T-2067: whose chat it is: 'claude', a Claude Code session's (claude-bind.ts serves it; the page says so). web.json
   * then names this process (the helper) as pid, and `owner`, Claude Code's own pid, which /symcc-web stop never signals.
   */
  client?: 'claude'
  owner?: number
}

export type WebBind = {
  url: string
  urls: () => string[]
  port: number
  token: string
  /** T-2049: when it started (ms) */
  since: number
  /** the warning under the links when other devices can reach the board ('' with local), and the tunnel's lines */
  warning: string
  /** T-2027: the Cloudflare tunnel, when one was started */
  tunnel?: Tunnel
  /** how many browser tabs are connected */
  tabs: () => number
  /** serve's post to the editor's webviews (`surface`: one of them; none: all) */
  webview: (message: unknown, surface?: Surface) => void
  /** serve's state */
  state: (s: EngineState) => void
  /** serve's editor action: a plain notice and read-only text are shown in the tabs too (a confirm: use confirm) */
  editor: (a: EditorAction) => void
  /**
   * With a tab open: the confirm goes to the tabs, and the promise resolves with a tab's answer once a tab answers
   * first (serve has it then; the editor's side closes). With no tab: undefined (the editor asks as ever).
   */
  confirm: (a: Confirm) => Promise<boolean> | undefined
  /** the editor's answer to a confirm sent to the tabs: sent to serve, unless a tab answered first (then false) */
  answer: (id: number, ok: boolean) => boolean
  /** stops listening and removes web.json; serve keeps running (it is the editor's) */
  close: () => Promise<void>
}

/** The BoardInfo in `text`, or undefined when it is not one. */
export function parseBoardInfo(text: string): BoardInfo | undefined {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return undefined
  }
  const i = j as Partial<BoardInfo> | null
  if (!i || typeof i !== 'object' || !Number.isInteger(i.pid) || typeof i.started !== 'number' || typeof i.port !== 'number' || !Array.isArray(i.urls)) return undefined
  return {
    pid: i.pid!,
    started: i.started,
    port: i.port,
    root: String(i.root ?? ''),
    urls: i.urls.map(String),
    warning: typeof i.warning === 'string' ? i.warning : '',
    ...(Number.isInteger(i.owner) && i.owner! > 0 ? { owner: i.owner } : {}),
    ...(i.bound === true ? { bound: true as const } : {}),
    ...(i.client === 'claude' ? { client: 'claude' as const } : {}),
  }
}

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM'
  }
}

/** Whether process `pid` is a web board's server (its command names serve-web): never signal a pid web.json names otherwise. */
function isWebServer(pid: number): boolean {
  const r = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5_000 })
  return r.status === 0 && /serve-web\.(mjs|ts)/.test(r.stdout ?? '')
}

/** Stops the board /symcc-web started (pid in `info`), as /symcc-web stop does; throws when it can't. */
async function stopUnbound(info: BoardInfo): Promise<void> {
  if (!isWebServer(info.pid)) throw new Error(`process ${info.pid} in .symcc/web.json is not a web board; stop it with /symcc-web stop`)
  process.kill(info.pid, 'SIGTERM')
  for (let waited = 0; running(info.pid) && waited < 5_000; waited += 100) await new Promise<void>(done => setTimeout(done, 100))
  if (running(info.pid)) throw new Error(`the web board (pid ${info.pid}) did not stop; stop it with /symcc-web stop`)
}

export async function startWebBind(o: WebBindOptions): Promise<WebBind> {
  const root = await realpath(resolve(o.root))
  const infoFile = resolve(o.info ?? join(root, '.symcc', 'web.json'))
  const log = o.log ?? (() => undefined)

  // only one web board per project
  const now = parseBoardInfo(await readFile(infoFile, 'utf8').catch(() => ''))
  if (now && now.pid !== process.pid && running(now.pid)) {
    if (now.bound) throw new Error(`${now.client === 'claude' ? 'another Claude Code session' : 'another editor window'} (pid ${now.owner ?? now.pid}) already serves this project's web board: ${now.urls[0] ?? ''}`)
    o.replacing?.(now)
    await stopUnbound(now)
  }

  const listeners = new Set<(e: WebEvent) => void>()
  const emit = (e: WebEvent) => {
    for (const l of listeners) l(e)
  }
  /** the confirms sent to the tabs that no one answered yet: the id → the tab's answer */
  const open = new Map<number, (ok: boolean) => void>()

  const projectText = async (file: string): Promise<string | null> => {
    try {
      const real = await realpath(resolve(root, file))
      if (real !== root && !real.startsWith(root + sep)) return null
      return await readFile(real, 'utf8')
    } catch {
      return null
    }
  }

  const heard = new Set(listeners)
  const startFront = (port: number | undefined, token: string, again: boolean): Promise<WebFront> => {
    // the front that couldn't listen hears nothing more
    if (again) for (const l of [...listeners]) if (!heard.has(l)) listeners.delete(l)
    return startWebFront(
      {
        state: o.engine.state,
        send: line => {
          if (line.op !== 'confirmed') return o.engine.send(line)
          // a tab's answer: only to a confirm still open, once
          const done = open.get(line.id)
          if (!done) return log(`a tab answered confirm ${line.id}, which was answered already`)
          open.delete(line.id)
          o.engine.send(line)
          done(line.ok)
        },
        onEvent: on => void listeners.add(on),
        ...(o.editorInfo ? { editorInfo: o.editorInfo } : {}),
        ...(o.restart ? { restart: o.restart } : {}),
        // the editor opens the files serve asks for
        openFile: () => undefined,
        readFile: projectText,
        // T-2005: a report's formatted page in a tab, by the same rules as /symcc-web's
        reportPage: reportPageIn(root),
        // T-2175: the page's New link, as /symcc-web's: saved first (a failure keeps the old one; a given --port isn't saved)
        newLink: async (t: string) => {
          linkWatch?.took(t)
          await writeWebToken(root, t, o.port === undefined ? front.port : undefined)
          log(`a new link was made on the board; phones with the old link lose access: http://127.0.0.1:${front.port}/?token=${t}`)
          // the front takes the token once every asking tab has heard it (at most a few seconds): then web.json and the editor
          void (async () => {
            for (let until = Date.now() + 10_000; front.token !== t && !closed && Date.now() < until; ) await new Promise<void>(done => setTimeout(done, 50))
            if (front.token === t) linkChanged()
          })()
        },
      },
      {
        page: o.page,
        webview: o.webview,
        local: o.local,
        // T-1987: the page says it is VS Code's chat, shows VS Code's settings read-only and says so when VS Code closes
        bound: { folder: basename(root), ...(o.client ? { client: o.client } : {}) },
        project: basename(root),
        ...(port !== undefined ? { port } : {}),
        ...(o.network ? { network: o.network } : {}),
        token,
        // T-2045: the engine's notices (voice.ts NOTICE_FILE), said or chimed in each tab
        notified: join(root, '.symcc', 'notified.json'),
        ...(o.changed ? { onTabs: () => o.changed?.() } : {}),
        log,
      },
    )
  }
  // T-2172: with no port or token given, the project's saved link (.symcc/web-link.json, as /symcc-web's), so a saved
  // phone link keeps working after the editor restarts
  const { front, token } = await startOnLink<WebFront>({
    root,
    ...(o.port !== undefined ? { port: o.port } : {}),
    ...(o.token !== undefined ? { token: o.token } : {}),
    log,
    start: startFront,
  })
  const notes: string[] = []
  let tunnel: Tunnel | undefined
  let closed: Promise<void> | undefined
  // T-2175: a new token (New link here, or `serve-web --new-link`): web.json's links and the editor's are redone
  const linkChanged = () => {
    if (closed) return
    void writeInfo().catch(() => undefined)
    o.changed?.()
  }
  // T-2175: a token `serve-web --new-link` wrote is taken here too, with the board running
  const linkWatch =
    o.token === undefined
      ? watchWebLink({
          root,
          token,
          ...(o.linkCheckMs !== undefined ? { everyMs: o.linkCheckMs } : {}),
          onToken: t => {
            if (closed) return
            front.setToken(t)
            log(`the link was changed (serve-web --new-link); phones with the old link lose access: ${front.url}`)
            linkChanged()
          },
        })
      : undefined
  const started = Date.now() - process.uptime() * 1000
  const infoNow = (): BoardInfo => ({ pid: process.pid, started, port: front.port, root, urls: front.urls(), warning: [...(front.address !== '127.0.0.1' ? [LAN_WARNING] : []), ...notes].join(' '), bound: true, ...(o.client ? { client: o.client } : {}), ...(o.owner ? { owner: o.owner } : {}) })
  const writeInfo = async () => {
    await mkdir(dirname(infoFile), { recursive: true })
    const tmp = `${infoFile}.${process.pid}.tmp`
    await writeFile(tmp, `${JSON.stringify(infoNow())}\n`)
    await rename(tmp, infoFile)
  }
  try {
    // T-2027: the link from anywhere, when the machine setting asks for it
    if (await readTunnelSetting(resolve(o.settings ?? join(homedir(), '.symcc', 'web-settings.json')))) {
      if (o.local) notes.push('No link from anywhere: this board is on this machine only.')
      else {
        tunnel = startTunnel({
          port: front.port,
          ...(o.cloudflared ? { bin: o.cloudflared } : {}),
          waitMs: o.tunnelWaitMs ?? TUNNEL_WAIT_MS,
          log,
          onHost: h => {
            if (closed) return
            front.setTunnel(h)
            const link = `https://${h}/?token=${front.token}`
            log(`cloudflared started again: the link from anywhere is now ${link}`)
            o.engine.send({ op: 'note', text: 'The web board\'s link from anywhere changed (cloudflared started again):', links: [link] })
            void writeInfo().catch(() => undefined)
            o.changed?.()
          },
        })
        const h = await tunnel.ready
        front.setTunnel(h)
        if (tunnel.missing()) notes.push(missingLine())
        else if (!h) notes.push('No link from anywhere yet: cloudflared gave no address in time.')
        else notes.push(TUNNEL_NOTE)
      }
    }
    await writeInfo()
  } catch (e) {
    linkWatch?.stop()
    await tunnel?.stop()
    await front.close()
    throw e
  }
  const warning = infoNow().warning

  const close = () =>
    (closed ??= (async () => {
      linkWatch?.stop()
      await tunnel?.stop()
      await front.close()
      const kept = parseBoardInfo(await readFile(infoFile, 'utf8').catch(() => ''))
      if (kept?.bound && kept.pid === process.pid && kept.port === front.port) await unlink(infoFile).catch(() => undefined)
    })())

  return {
    // T-2175: a new token changes both
    get url() {
      return front.url
    },
    urls: front.urls,
    port: front.port,
    get token() {
      return front.token
    },
    since: Date.now(),
    warning,
    ...(tunnel ? { tunnel } : {}),
    tabs: front.tabs,
    webview: (message, surface) => emit({ kind: 'webview', message, ...(surface ? { surface } : {}) }),
    state: s => emit({ kind: 'state', state: s }),
    editor: a => {
      if (a.do === 'show-text' || a.do === 'toast' || a.do === 'status' || (a.do === 'notify' && !a.board)) emit({ kind: 'editor', action: a })
    },
    confirm: a => {
      if (closed || !front.tabs()) return undefined
      const answered = new Promise<boolean>(done => open.set(a.id, done))
      emit({ kind: 'editor', action: a })
      return answered
    },
    answer: (id, ok) => {
      if (!open.has(id)) return false
      open.delete(id)
      o.engine.send({ op: 'confirmed', id, ok })
      return true
    },
    close,
  }
}

/**
 * T-1992: the window's one bound board, while it starts too. A second bind during a start waits for that start and gets
 * its board (no second server: startWebBind passes web.json naming this same pid); a stop during a start waits for it,
 * then closes what it started.
 */
export type BindSlot<T extends { close(): Promise<void> }> = {
  /** the bound board, once started */
  current: () => T | undefined
  /**
   * The bound board (`fresh`: false), the one a running start gives (false), or `start`'s (true). Undefined when the start
   * gave none, failed for another caller, or was stopped. Throws `start`'s error to its own caller.
   */
  bind: (start: () => Promise<T | undefined>) => Promise<{ web: T; fresh: boolean } | undefined>
  /** closes the bound board, waiting for a running start first; false when there was none */
  stop: () => Promise<boolean>
}

export function bindSlot<T extends { close(): Promise<void> }>(): BindSlot<T> {
  let bound: T | undefined
  let pending: Promise<T | undefined> | undefined
  let stopAsked = false
  return {
    current: () => bound,
    async bind(start) {
      if (bound) return { web: bound, fresh: false }
      if (pending) {
        const web = await pending.catch(() => undefined)
        return web && web === bound ? { web, fresh: false } : undefined
      }
      stopAsked = false
      const run = (async () => {
        const web = await start()
        // a stop asked meanwhile closes it (stop() does), so it is never bound
        if (web && !stopAsked) bound = web
        return web
      })()
      pending = run
      try {
        const web = await run
        return web && web === bound ? { web, fresh: true } : undefined
      } finally {
        if (pending === run) pending = undefined
      }
    },
    async stop() {
      if (pending) {
        stopAsked = true
        const web = await pending.catch(() => undefined)
        if (web && web !== bound) {
          await web.close()
          return true
        }
      }
      const web = bound
      if (!web) return false
      bound = undefined
      await web.close()
      return true
    },
  }
}
