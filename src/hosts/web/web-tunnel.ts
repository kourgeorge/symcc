// T-2027: the web board's link from anywhere, with no account: a Cloudflare Quick Tunnel. `cloudflared tunnel --url
// http://127.0.0.1:<port>` prints a https://<random>.trycloudflare.com address (on stderr) that reaches the board until
// cloudflared stops. It is the opt-in machine setting `tunnel` (off by default), kept beside the web board's other
// settings in ~/.symcc/web-settings.json (`/symcc-web tunnel on|off`; `--tunnel` turns it on for one start). serve-web.ts
// and web-bind.ts start it for the board's port, put its link last, stop it with the board, and start it again when it
// crashes (the new link is printed or posted). A Quick Tunnel carries no SSE: pages through it long-poll (T-2026).

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** How long a start waits for cloudflared's address before it goes on without it. */
export const TUNNEL_WAIT_MS = 20_000
/** What marks the Cloudflare link where the links are printed. */
export const TUNNEL_MARK = '(anywhere, via Cloudflare)'
/** Under the links while there is a tunnel (where the links can't be marked, as in an editor's chat). */
export const TUNNEL_NOTE = `The trycloudflare.com link works from anywhere, via Cloudflare.`
/** Said once when the setting is turned on (and on a start with --tunnel). */
export const TUNNEL_WARNING = "Anyone with the Cloudflare link can run your agents; don't share it."
const DOWNLOADS = 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'
/** How to install cloudflared on this machine. */
export const installLine = (platform: string = process.platform): string => (platform === 'darwin' ? 'brew install cloudflared' : `see ${DOWNLOADS}`)
/** The one line a start says when cloudflared is not installed. */
export const missingLine = (platform?: string): string => `No link from anywhere: cloudflared is not installed (${installLine(platform)}); the board runs on this machine and Wi-Fi only.`

/** The trycloudflare hostname in a line of cloudflared's output (its API host is not one), or undefined. */
export function tunnelHost(text: string): string | undefined {
  for (const m of text.matchAll(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/gi)) {
    const name = m[1]!.toLowerCase()
    if (name !== 'api.trycloudflare.com') return name
  }
  return undefined
}

/** Whether the settings file's text has the tunnel on. */
export function tunnelOn(text: string): boolean {
  try {
    const j = JSON.parse(text) as unknown
    return !!j && typeof j === 'object' && (j as { tunnel?: unknown }).tunnel === true
  } catch {
    return false
  }
}

/** Whether the tunnel setting is on in `file` (a missing or unreadable file: off). */
export const readTunnelSetting = async (file: string): Promise<boolean> => tunnelOn(await readFile(file, 'utf8').catch(() => ''))

/**
 * Sets the tunnel in `file`, keeping its other settings. Answers the line to tell the owner: with the warning when it
 * was off and is now on, and only then.
 */
export async function setTunnelSetting(file: string, on: boolean): Promise<string> {
  const text = await readFile(file, 'utf8').catch(() => '')
  let j: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) j = parsed as Record<string, unknown>
  } catch {}
  const was = j.tunnel === true
  if (on) j.tunnel = true
  else delete j.tunnel
  if (was !== on) {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.${Date.now()}.tmp`
    try {
      await writeFile(tmp, `${JSON.stringify(j, null, 2)}\n`)
      await rename(tmp, file)
    } catch (e) {
      // T-2042: a failed write or rename leaves no .tmp behind; the caller says why
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
      throw e
    }
  }
  if (!on) return was ? 'The link from anywhere is off: the next web board starts without cloudflared.' : 'The link from anywhere is already off.'
  if (was) return 'The link from anywhere is already on.'
  return `The link from anywhere is on: each web board start (and bind) also starts cloudflared and shows a https://….trycloudflare.com link, no account needed (${installLine()} if it is missing). ${TUNNEL_WARNING}`
}

export type TunnelOptions = {
  /** the board's port on 127.0.0.1 */
  port: number
  /** the cloudflared program (default: cloudflared on the PATH; tests: a fake) */
  bin?: string
  /** how long `ready` waits for the address (default TUNNEL_WAIT_MS) */
  waitMs?: number
  /** the wait before starting it again after a crash (default 2 s, doubling up to a minute) */
  restartMs?: number
  /** each address after the first (a restart after a crash) */
  onHost?: (host: string) => void
  log?: (line: string) => void
}

export type Tunnel = {
  /** the trycloudflare hostname now (none: not up, or cloudflared is missing) */
  host: () => string | undefined
  /** the first address, or undefined once waitMs passed, cloudflared exited first, or it is missing */
  ready: Promise<string | undefined>
  /** cloudflared could not be run (not installed) */
  missing: () => boolean
  /** the running cloudflared's pid */
  pid: () => number | undefined
  /** stops cloudflared (and its restarts) */
  stop: () => Promise<void>
}

export function startTunnel(o: TunnelOptions): Tunnel {
  const log = o.log ?? (() => undefined)
  const bin = o.bin ?? 'cloudflared'
  const firstWait = o.restartMs ?? 2_000
  let wait = firstWait
  let host: string | undefined
  let missing = false
  let stopped = false
  let child: ChildProcess | undefined
  let exited: Promise<void> = Promise.resolve()
  let again: ReturnType<typeof setTimeout> | undefined
  let first = true
  let settle: (h: string | undefined) => void = () => undefined
  const ready = new Promise<string | undefined>(done => (settle = done))
  // once `ready` has its answer (an address, none in time, or an early exit), each later address goes to onHost
  const done = (h: string | undefined) => {
    first = false
    clearTimeout(timer)
    settle(h)
  }
  const timer = setTimeout(() => done(undefined), o.waitMs ?? TUNNEL_WAIT_MS)

  const run = () => {
    if (stopped) return
    let seen = ''
    let c: ChildProcess
    try {
      c = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${o.port}`], { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch {
      missing = true
      log(missingLine())
      return done(undefined)
    }
    child = c
    const read = (chunk: { toString(): string }) => {
      if (host && child === c && seen === host) return
      const h = tunnelHost(chunk.toString())
      if (!h || child !== c) return
      seen = h
      host = h
      wait = firstWait
      log(`the link from anywhere is https://${h}/ (cloudflared, pid ${c.pid ?? '?'})`)
      if (first) done(h)
      else o.onHost?.(h)
    }
    c.stderr?.on('data', read)
    c.stdout?.on('data', read)
    exited = new Promise<void>(end => {
      let ended = false
      const over = (why: string) => {
        if (ended) return
        ended = true
        end()
        if (child === c) {
          child = undefined
          host = undefined
        }
        if (stopped) return
        if (first) done(undefined)
        if (missing) return
        log(`cloudflared ${why}; starting it again in ${Math.round(wait / 1000)} s`)
        again = setTimeout(run, wait)
        wait = Math.min(wait * 2, 60_000)
      }
      c.on('error', (e: Error) => {
        if ((e as { code?: string }).code === 'ENOENT') {
          missing = true
          log(missingLine())
        }
        over(`could not run: ${e.message}`)
      })
      c.on('exit', (code, signal) => over(`stopped (${signal ?? `exit ${code}`})`))
    })
  }
  run()

  return {
    host: () => host,
    ready,
    missing: () => missing,
    pid: () => child?.pid,
    stop: async () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(again)
      settle(undefined)
      const c = child
      if (!c) return
      c.kill('SIGTERM')
      const gone = await Promise.race([exited.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 3_000))])
      if (!gone) {
        c.kill('SIGKILL')
        await exited
      }
      child = undefined
      host = undefined
    },
  }
}
