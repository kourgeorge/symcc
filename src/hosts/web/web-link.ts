// T-2103: a project's web board link, kept between starts in <project>/.symcc/web-link.json ({"token","port"}, mode 0600)
// so a saved phone link keeps working. T-2172: shared by /symcc-web (./serve-web.ts) and the editor's and Claude Code's
// bound boards (./web-bind.ts): with no port or token given, startOnLink uses the saved ones and saves what it got.
// T-2175: watchWebLink, both kinds' every-second read of a token `serve-web --new-link` wrote.

import { mkdirSync } from 'node:fs'
import { chmod, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { newToken } from './web-front'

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
  await writePrivateJson(webLinkFile(root), link)
}

/**
 * T-2184: writes `value` as JSON to `file` whole, only its owner may read it (0600): a uniquely named temp file made
 * 0600 and renamed over the file (removed if anything fails); its folder is made when needed. web-link.json and
 * web.json (both hold the board's token) are written this way.
 */
export async function writePrivateJson(file: string, value: unknown): Promise<void> {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 })
    await chmod(tmp, 0o600)
    await rename(tmp, file)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

/** T-2103/T-2175: saves `token` as the project's new one, the saved port kept (`port` given: that one instead). */
export async function writeWebToken(root: string, token: string, port?: number): Promise<void> {
  await writeWebLink(root, { ...(await readWebLink(root)), token, ...(port !== undefined ? { port } : {}) })
}

/** T-2103: `serve-web --new-link`: a new token for the project (its port kept); a running board takes it within a second. */
export async function newWebLink(root: string): Promise<WebLink> {
  const real = await realpath(resolve(root))
  const token = newToken()
  await writeWebToken(real, token)
  return readWebLink(real)
}

/** T-2103: how often a running board reads web-link.json for a token `--new-link` wrote */
export const LINK_CHECK_MS = 1000

/**
 * T-2103/T-2175: a running board's watch on web-link.json (/symcc-web's and the bound boards'): every `everyMs` it reads
 * the file, and a token there that isn't the board's (nor one it left behind) is told to `onToken`. `took` tells it of a
 * token the board made itself (New link), before it is saved, so a read that started before never brings the old one back.
 * The timer keeps no process alive; `stop` ends it.
 */
export function watchWebLink(o: { root: string; token: string; everyMs?: number; onToken: (token: string) => void }): { took: (token: string) => void; stop: () => void } {
  let known = o.token
  const gone = new Set<string>()
  let stopped = false
  const took = (t: string) => {
    if (t === known) return
    gone.add(known)
    known = t
  }
  const timer = setInterval(() => {
    void readWebLink(o.root).then(l => {
      if (stopped || !l.token || l.token === known || gone.has(l.token)) return
      took(l.token)
      o.onToken(l.token)
    })
  }, o.everyMs ?? LINK_CHECK_MS)
  ;(timer as unknown as { unref?: () => void }).unref?.()
  return {
    took,
    stop: () => {
      stopped = true
      clearInterval(timer)
    },
  }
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

/**
 * T-2103/T-2172: starts a web front on the project's link. A `port` or `token` given wins and isn't saved; for what isn't
 * given, the saved one in web-link.json (or a new token). A busy saved port gives a free one (`start` is called again with
 * `again` true), saved, and one log line saying the link changed.
 */
export async function startOnLink<F extends { port: number; url: string }>(o: {
  root: string
  port?: number
  token?: string
  log: (line: string) => void
  /** `port` undefined: the one the caller asked for (none: any free one); 0: any free one */
  start: (port: number | undefined, token: string, again: boolean) => Promise<F>
}): Promise<{ front: F; token: string }> {
  const saved = o.port === undefined || o.token === undefined ? await readWebLink(o.root) : {}
  const token = o.token ?? saved.token ?? newToken()
  const savedPort = o.port === undefined ? saved.port : undefined
  let front: F
  try {
    // a program on 127.0.0.1 alone doesn't stop a listen on :: (macOS), yet would get the 127.0.0.1 link and its token
    if (savedPort !== undefined && (await portAnswers(savedPort))) throw Object.assign(new Error(`port ${savedPort} is in use`), { code: 'EADDRINUSE' })
    front = await o.start(o.port ?? savedPort, token, false)
  } catch (e) {
    if (savedPort === undefined || (e as { code?: unknown })?.code !== 'EADDRINUSE') throw e
    front = await o.start(0, token, true)
    o.log(`port ${savedPort} (this project's saved one) is busy, so the link changed: ${front.url}`)
  }
  if (o.token === undefined || o.port === undefined) {
    const keep: WebLink = { ...saved, ...(o.token === undefined ? { token } : {}), ...(o.port === undefined ? { port: front.port } : {}) }
    if (keep.token !== saved.token || keep.port !== saved.port)
      await writeWebLink(o.root, keep).catch((e: Error) => o.log(`couldn't save the link in ${webLinkFile(o.root)}: ${e.message}`))
  }
  return { front, token }
}
