// The web host (serve-web.ts) against a real serve: the page needs the token, foreign requests are refused, and a
// webview's ready posted in gets the board's view back on the event stream.
import { afterAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LAN_WARNING, machineNetwork, parseArgs, parseWebInfo, startLines, startupError, startWebServer, type WebOptions, type WebServer } from '../serve-web'

// Bun's fetch and TextDecoder, typed here only: a global declaration would reach the engine's own code too
type WebResponse = {
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder, AbortSignal } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: unknown }) => Promise<WebResponse>
  TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream: boolean }): string }
  AbortSignal: { timeout(ms: number): unknown }
}

const dirs: string[] = []
const servers: WebServer[] = []
afterAll(async () => {
  for (const s of servers) await s.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function project(): Promise<{ root: string; state: string }> {
  const tmp = await mkdtemp(join(tmpdir(), 'symcc-web-'))
  dirs.push(tmp)
  const root = join(tmp, 'project')
  for (const args of [['init', '-q', root], ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first']]) {
    const r = spawnSync('git', args, { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  }
  return { root, state: join(tmp, 'state') }
}

async function start(more: Partial<WebOptions> = {}): Promise<WebServer> {
  const { root, state } = await project()
  const dead = 'http://127.0.0.1:9'
  const web = await startWebServer({
    root,
    args: ['--state-dir', state],
    env: { SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead },
    code: false,
    log: () => undefined,
    ...more,
  })
  servers.push(web)
  return web
}

type Event = { event: string; data: Record<string, unknown> }
/** The event stream as a list that fills as events come, and a wait for the first event that fits. */
async function stream(base: string, token: string, client: string) {
  const res = await fetch(`${base}/events?token=${token}&client=${client}`)
  expect(res.status).toBe(200)
  const events: Event[] = []
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let at: number
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        let event = 'message'
        let data = ''
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) event = line.slice(7)
          else if (line.startsWith('data: ')) data += line.slice(6)
        }
        if (data) events.push({ event, data: JSON.parse(data) as Record<string, unknown> })
      }
    }
  })()
  const waitFor = async (fits: (e: Event) => boolean, ms = 30_000): Promise<Event> => {
    const until = Date.now() + ms
    for (;;) {
      const e = events.find(fits)
      if (e) return e
      if (Date.now() > until) throw new Error(`no such event; got ${events.map(e => String(e.data.type)).join(', ')}`)
      await new Promise<void>(done => setTimeout(done, 50))
    }
  }
  return { events, waitFor, stop: () => reader.cancel().catch(() => undefined) }
}

test('the board page needs the token; a ready posted in gets the view back on the stream', async () => {
  const web = await start()
  const base = `http://127.0.0.1:${web.port}`
  const origin = { origin: base, 'content-type': 'application/json' }

  const page = await fetch(web.url)
  expect(page.status).toBe(200)
  const html = await page.text()
  expect(html).toContain('acquireVsCodeApi')
  expect(html).toContain('/webview/webview.js')
  expect(html).toContain('--vscode-editor-background')
  expect(page.headers.get('content-security-policy') ?? '').toContain("script-src 'nonce-")
  expect((await fetch(`${base}/webview/webview.js?token=${web.token}`)).status).toBe(200)

  // refused: no token, a wrong one, another site's page, a POST from no page, a name other than this machine's
  expect((await fetch(`${base}/`)).status).toBe(403)
  expect((await fetch(`${base}/?token=${web.token.slice(1)}x`)).status).toBe(403)
  expect((await fetch(`${base}/events?client=a`)).status).toBe(403)
  expect((await fetch(web.url, { headers: { origin: 'http://evil.example' } })).status).toBe(403)
  expect((await fetch(`${base}/post?token=${web.token}`, { method: 'POST', body: '{"type":"ready"}' })).status).toBe(403)
  expect((await fetch(web.url, { headers: { host: `evil.example:${web.port}` } })).status).toBe(403)
  expect((await fetch(`${base}/webview/%2e%2e/serve.mjs?token=${web.token}`)).status).toBe(404)

  const s = await stream(base, web.token, 'tab1')
  // bad input first: not JSON, then not a message; the server answers the next one as ever
  expect((await fetch(`${base}/post?token=${web.token}&client=tab1`, { method: 'POST', headers: origin, body: '{nope' })).status).toBe(400)
  expect((await fetch(`${base}/post?token=${web.token}&client=tab1`, { method: 'POST', headers: origin, body: '[1]' })).status).toBe(400)
  expect((await fetch(`${base}/post?token=${web.token}&client=tab1`, { method: 'POST', headers: origin, body: '{"type":"ready"}' })).status).toBe(204)

  expect((await s.waitFor(e => e.data.type === 'engine')).event).toBe('message')
  const editor = await s.waitFor(e => e.data.type === 'editor')
  expect((editor.data.folders as string[]).length).toBe(1)
  const view = await s.waitFor(e => e.data.type === 'view', 60_000)
  expect(view.event).toBe('message')
  await s.stop()

  // a tab that comes back (a reload) still gets the board
  const again = await stream(base, web.token, 'tab2')
  expect((await fetch(`${base}/post?token=${web.token}&client=tab2`, { method: 'POST', headers: origin, body: '{"type":"ready"}' })).status).toBe(204)
  await again.waitFor(e => e.data.type === 'view', 60_000)
  await again.stop()

  // serve stopped and started again (the board's Restart): the next ready still gets the board
  const after = await stream(base, web.token, 'tab3')
  expect((await fetch(`${base}/post?token=${web.token}&client=tab3`, { method: 'POST', headers: origin, body: '{"type":"restart"}' })).status).toBe(204)
  await after.waitFor(e => e.data.type === 'engine' && (e.data.engine as { state?: string }).state === 'stopped')
  await after.waitFor(e => e.data.type === 'engine' && (e.data.engine as { state?: string }).state === 'ready')
  const seen = after.events.length
  expect((await fetch(`${base}/post?token=${web.token}&client=tab3`, { method: 'POST', headers: origin, body: '{"type":"ready"}' })).status).toBe(204)
  await after.waitFor(e => e.data.type === 'view' && after.events.indexOf(e) >= seen, 60_000)
  await after.stop()
}, 120_000)

/** What startWebServer threw, or undefined when it started. */
async function failed(starting: Promise<WebServer>): Promise<unknown> {
  try {
    servers.push(await starting)
  } catch (e) {
    return e
  }
  return undefined
}

test('a missing --root and a busy --port each give one plain line', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'symcc-web-'))
  dirs.push(tmp)
  const missing = join(tmp, 'does-not-exist')
  const noRoot = { root: missing, code: false, log: () => undefined }
  expect(startupError(await failed(startWebServer(noRoot)), noRoot)).toBe(`symcc web: ${missing} is not a folder`)

  const first = await start()
  const { root, state } = await project()
  const busy = { root, port: first.port, args: ['--state-dir', state], code: false, log: () => undefined }
  expect(startupError(await failed(startWebServer(busy)), busy)).toBe(`symcc web: port ${first.port} is in use; pick another --port, or 0 for any free port`)
  // the first server still answers after the second one failed
  expect((await fetch(first.url)).status).toBe(200)
  expect(startupError(new Error('boom'), busy)).toBe('symcc web: boom')
}, 60_000)

test('the command exits 2 with that line and no stack trace for a missing --root', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'symcc-web-'))
  dirs.push(tmp)
  const missing = join(tmp, 'does-not-exist')
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'serve-web.ts')
  const r = spawnSync(process.execPath, [script, '--root', missing], { encoding: 'utf8' })
  expect(r.status).toBe(2)
  expect(r.stderr).toBe(`symcc web: ${missing} is not a folder\n`)
  expect(r.stdout).toBe('')
}, 30_000)

// T-1836: the Node build (scripts/build-editor.sh writes it) starts under Node, with no bun
const bundle = join(dirname(dirname(fileURLToPath(import.meta.url))), '..', '..', '..', 'editor', 'serve-web.mjs')

test('T-1836: node editor/serve-web.mjs --help prints the usage and exits 0', () => {
  const r = spawnSync('node', [bundle, '--help'], { encoding: 'utf8', timeout: 30_000 })
  expect(r.status).toBe(0)
  expect(r.stderr).toMatch(/^usage: node editor\/serve-web\.mjs /)
  // a bad option still answers, with the line and exit 2
  const bad = spawnSync('node', [bundle, '--port', 'x'], { encoding: 'utf8', timeout: 30_000 })
  expect(bad.status).toBe(2)
  expect(bad.stderr).toContain('--port takes a number')
  expect(spawnSync('node', [bundle, '--help'], { encoding: 'utf8', timeout: 30_000 }).status).toBe(0)
}, 60_000)

test('T-1836: node editor/serve-web.mjs --background starts the board under Node; it stops on SIGTERM', async () => {
  const { root, state } = await project()
  const dead = 'http://127.0.0.1:9'
  const env = { ...process.env, SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead }
  const r = spawnSync('node', [bundle, '--background', '--local', '--state-dir', state], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
  const info = parseWebInfo(await readFile(join(root, '.symcc', 'web.json'), 'utf8').catch(() => ''))
  try {
    expect(r.status).toBe(0)
    expect(info).toBeDefined()
    expect((await fetch(info!.urls[0]!)).status).toBe(200)
  } finally {
    if (info && alive(info.pid)) process.kill(info.pid, 'SIGTERM')
  }
  for (let i = 0; i < 100 && alive(info!.pid); i++) await new Promise<void>(done => setTimeout(done, 100))
  expect(alive(info!.pid)).toBe(false)
}, 90_000)

test('T-1829: --root defaults to the current folder', () => {
  expect(parseArgs([], '/here')).toEqual({ root: '/here', args: [] })
  expect(parseArgs(['--local'])).toEqual({ root: process.cwd(), local: true, args: [] })
  expect(parseArgs(['--root', '/p'], '/here')).toEqual({ root: '/p', args: [] })
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('T-1829: --background with no --root starts the board for the current folder as a process of its own, which keeps .symcc/web.json until it stops', async () => {
  const { root, state } = await project()
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'serve-web.ts')
  const dead = 'http://127.0.0.1:9'
  const env = { ...process.env, SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead }
  const r = spawnSync(process.execPath, [script, '--background', '--local', '--state-dir', state], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
  const infoFile = join(root, '.symcc', 'web.json')
  const info = parseWebInfo(await readFile(infoFile, 'utf8').catch(() => ''))
  try {
    expect(r.status).toBe(0)
    expect(info).toBeDefined()
    expect(info!.root).toBe(await realpath(root))
    expect(info!.urls.length).toBe(1)
    expect(info!.urls[0]).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${info!.port}/\\?token=\\w+`))
    expect(r.stdout).toContain(info!.urls[0]!)
    expect(alive(info!.pid)).toBe(true)
    expect((await fetch(info!.urls[0]!)).status).toBe(200)
    expect(await readFile(join(root, '.symcc', 'web.log'), 'utf8')).toContain(info!.urls[0]!)
  } finally {
    if (info && alive(info.pid)) process.kill(info.pid, 'SIGTERM')
  }
  for (let i = 0; i < 100 && alive(info!.pid); i++) await new Promise<void>(done => setTimeout(done, 100))
  expect(alive(info!.pid)).toBe(false)
  expect(await readFile(infoFile, 'utf8').catch(() => 'gone')).toBe('gone')
}, 90_000)

test("close() ends quickly for a server whose --node can't be started", async () => {
  const { root, state } = await project()
  const web = await startWebServer({ root, node: join(state, 'no-such-node'), args: ['--state-dir', state], code: false, log: () => undefined })
  servers.push(web)
  await new Promise<void>(r => setTimeout(r, 300))
  const at = Date.now()
  await web.close()
  expect(Date.now() - at < 1000).toBe(true)
}, 30_000)

/** A request's status, or 0 when nothing answers on that address within 3 s (a refused connect can hang, not fail). */
async function status(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<number> {
  try {
    return (await fetch(url, { ...init, signal: AbortSignal.timeout(3000) })).status
  } catch {
    return 0
  }
}
const LAN = { hostname: 'board-box', addresses: ['192.168.77.5', 'fd00::5'] }

test("by default other devices reach it by this machine's LAN address or name, with the token, from its own page", async () => {
  const web = await start({ network: () => LAN })
  expect(web.address === '::' || web.address === '0.0.0.0').toBe(true)
  const base = `http://127.0.0.1:${web.port}`
  const lanHost = `192.168.77.5:${web.port}`
  const asLan = (more: Record<string, string> = {}) => ({ headers: { host: lanHost, ...more } })

  // a phone opening http://192.168.77.5:<port>/?token=… (the Host and Origin it sends)
  expect(await status(web.url, asLan())).toBe(200)
  expect(await status(web.url, asLan({ origin: `http://${lanHost}` }))).toBe(200)
  const post = { origin: `http://${lanHost}`, 'content-type': 'application/json' }
  expect(await status(`${base}/post?token=${web.token}`, { method: 'POST', ...asLan(post), body: '{"type":"web-confirmed"}' })).toBe(204)
  expect(await status(web.url, { headers: { host: `board-box.local:${web.port}` } })).toBe(200)
  expect(await status(web.url, { headers: { host: `[fd00::5]:${web.port}` } })).toBe(200)

  // refused: no token, a wrong one, another host's page, a page of this machine under another of its names, a POST
  // with no Origin, and a Host that is not one of this machine's names (DNS rebinding) or not this port
  expect(await status(`${base}/`, asLan())).toBe(403)
  expect(await status(`${base}/events?client=a`, asLan())).toBe(403)
  expect(await status(`${base}/?token=${web.token.slice(1)}x`, asLan())).toBe(403)
  expect(await status(web.url, asLan({ origin: 'http://evil.example' }))).toBe(403)
  expect(await status(web.url, asLan({ origin: `http://192.168.77.6:${web.port}` }))).toBe(403)
  expect(await status(web.url, asLan({ origin: base }))).toBe(403)
  expect(await status(`${base}/post?token=${web.token}`, { method: 'POST', ...asLan(), body: '{"type":"web-confirmed"}' })).toBe(403)
  for (const host of [`evil.example:${web.port}`, `192.168.77.6:${web.port}`, `192.168.77.5:${web.port + 1}`, '192.168.77.5', `board-box.evil.example:${web.port}`, `192.168.77.5@evil:${web.port}`])
    expect(await status(web.url, { headers: { host } })).toBe(403)

  // the start output: the 127.0.0.1 URL, one per LAN address (IPv4 first), each with the token, and the warning
  const v6 = web.address === '::' ? [`  http://[fd00::5]:${web.port}/?token=${web.token}`] : []
  expect(startLines('/p', web)).toEqual(['symcc board for /p:', `  ${web.url}`, `  http://192.168.77.5:${web.port}/?token=${web.token}`, ...v6, LAN_WARNING])

  // and a real LAN address of this machine, when it has one, answers too
  const real = machineNetwork().addresses.find(a => !a.includes(':'))
  if (real) {
    const mine = await start()
    expect(await status(`http://${real}:${mine.port}/?token=${mine.token}`)).toBe(200)
    expect(await status(`http://${real}:${mine.port}/`)).toBe(403)
    expect(mine.urls()).toContain(`http://${real}:${mine.port}/?token=${mine.token}`)
  }
}, 60_000)

test('--local listens on 127.0.0.1 only and takes no LAN name', async () => {
  expect(parseArgs(['--root', '/p', '--local', '--port', '8123'])).toEqual({ root: '/p', local: true, port: 8123, args: [] })
  expect(parseArgs(['--root', '/p'])).toEqual({ root: '/p', args: [] })

  const web = await start({ local: true, network: () => LAN })
  expect(web.address).toBe('127.0.0.1')
  expect(await status(web.url)).toBe(200)
  expect(await status(web.url, { headers: { host: `192.168.77.5:${web.port}` } })).toBe(403)
  expect(await status(web.url, { headers: { host: `board-box:${web.port}` } })).toBe(403)
  expect(web.urls()).toEqual([web.url])
  expect(startLines('/p', web)).toEqual(['symcc board for /p:', `  ${web.url}`])
  const real = machineNetwork().addresses.find(a => !a.includes(':'))
  if (real) expect(await status(`http://${real}:${web.port}/?token=${web.token}`)).toBe(0)
}, 60_000)
