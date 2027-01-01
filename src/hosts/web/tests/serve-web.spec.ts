// The web host (serve-web.ts) against a real serve: the page needs the token, foreign requests are refused, and a
// webview's ready posted in gets the board's view back on the event stream.
import { afterAll, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyBoard } from '../../../engine/engine'
import { agentsNote, parseWebSettings, shownSettings, webAgents, webServeArgs, webSettingValue } from '../web-settings'
import { LAN_WARNING, machineNetwork, newWebLink, parseArgs, parseWebInfo, startLines, startupError, startWebServer, webLinkFile, writeWebInfo, type WebOptions, type WebServer } from '../serve-web'

// Bun's fetch and TextDecoder, typed here only: a global declaration would reach the engine's own code too
type WebResponse = {
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder, AbortSignal } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: unknown; keepalive?: boolean }) => Promise<WebResponse>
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
    // T-1843: never the owner's own ~/.symcc/web-settings.json
    settings: join(state, 'web-settings.json'),
    env: { SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead },
    log: () => undefined,
    ...more,
  })
  servers.push(web)
  return web
}

type Event = { event: string; data: Record<string, unknown> }
/** The event stream as a list that fills as events come, and a wait for the first event that fits. */
async function stream(base: string, token: string, client: string) {
  // T-2103: a connection of its own: a board started again keeps its port, and a pooled one could still be the old board's
  const res = await fetch(`${base}/events?token=${token}&client=${client}`, { keepalive: false })
  expect(res.status).toBe(200)
  const events: Event[] = []
  // T-2032: the front sends the view whole once, then patches; rebuild each into the whole view, as the page does
  let held: Record<string, unknown> | undefined
  let heldN: unknown
  const whole = (e: Event): Event => {
    const d = e.data
    if (d.type === 'view' && typeof d.vn === 'number') [held, heldN] = [d.view as Record<string, unknown>, d.vn]
    if (d.type !== 'view-patch') return e
    if (!held || d.base !== heldN) return e
    const next: Record<string, unknown> = { ...held }
    for (const k of (d.del as string[]) ?? []) delete next[k]
    Object.assign(next, d.set ?? {})
    for (const [k, l] of Object.entries((d.items ?? {}) as Record<string, { ids: string[]; set: Record<string, unknown> }>)) {
      const was = new Map(((held[k] ?? []) as { id: string }[]).map(x => [x.id, x]))
      next[k] = l.ids.map(id => (id in l.set ? l.set[id] : was.get(id)))
    }
    ;[held, heldN] = [next, d.vn]
    return { event: e.event, data: { type: 'view', view: next } }
  }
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
        if (data) events.push(whole({ event, data: JSON.parse(data) as Record<string, unknown> }))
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
  // T-2126: the tab is titled with the project's folder name, and the page keeps it for the status
  expect(html).toContain('<title>symcc | project</title>')
  expect(html).toContain('data-title="symcc | project"')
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
  // T-2126: the tab's name is the very one the board's header shows
  expect((view.data.view as { project: string }).project).toBe('project')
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
  const noRoot = { root: missing, log: () => undefined }
  expect(startupError(await failed(startWebServer(noRoot)), noRoot)).toBe(`symcc web: ${missing} is not a folder`)

  const first = await start()
  const { root, state } = await project()
  const busy = { root, port: first.port, args: ['--state-dir', state], log: () => undefined }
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
  const r = spawnSync('node', [bundle, '--background', '--local', '--state-dir', state, '--settings', join(state, 'web-settings.json')], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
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
  const r = spawnSync(process.execPath, [script, '--background', '--local', '--state-dir', state, '--settings', join(state, 'web-settings.json')], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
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

/** T-1858: starts the board with --background (the source, with bun) and `more` options; answers its info file and WebInfo. */
async function background(more: string[]) {
  const { root, state } = await project()
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'serve-web.ts')
  const dead = 'http://127.0.0.1:9'
  const env = { ...process.env, SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead }
  const r = spawnSync(process.execPath, [script, '--background', '--local', '--state-dir', state, '--settings', join(state, 'web-settings.json'), ...more], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
  const infoFile = join(root, '.symcc', 'web.json')
  const info = parseWebInfo(await readFile(infoFile, 'utf8').catch(() => ''))
  expect(r.status).toBe(0)
  expect(info).toBeDefined()
  return { infoFile, info: info! }
}

const CHECK_MS = 300
/** T-1858: how long a board whose owner ended may take to be gone (a few checks and its close, on a busy machine) */
const GONE_WAIT_MS = 8_000

test('T-1858: with --owner-pid the board stops once that process ends, and removes its info file, within the check time', async () => {
  const owner = spawn('sleep', ['60'], { stdio: 'ignore' })
  const { infoFile, info } = await background(['--owner-pid', String(owner.pid), '--owner-check-ms', String(CHECK_MS)])
  try {
    expect(info.owner).toBe(owner.pid)
    await new Promise<void>(done => setTimeout(done, CHECK_MS * 3))
    expect(alive(info.pid)).toBe(true)
    await new Promise<void>(done => {
      owner.on('exit', () => done())
      owner.kill()
    })
    for (let i = 0; i < GONE_WAIT_MS / 100 && alive(info.pid); i++) await new Promise<void>(done => setTimeout(done, 100))
    expect(alive(info.pid)).toBe(false)
    expect(await readFile(infoFile, 'utf8').catch(() => 'gone')).toBe('gone')
  } finally {
    owner.kill()
    if (alive(info.pid)) process.kill(info.pid, 'SIGTERM')
  }
}, 120_000)

/** Stops `pid` with SIGTERM and checks it ends. */
async function stopBoard(pid: number) {
  if (alive(pid)) process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 150 && alive(pid); i++) await new Promise<void>(done => setTimeout(done, 100))
  expect(alive(pid)).toBe(false)
}

test('T-1858: with no --owner-pid it is still running after the same wait, and so is one whose web.json dropped its owner (what /symcc-web keep writes) after that owner ends', async () => {
  const plain = (await background(['--owner-check-ms', String(CHECK_MS)])).info
  const owner = spawn('sleep', ['60'], { stdio: 'ignore' })
  const kept = await background(['--owner-pid', String(owner.pid), '--owner-check-ms', String(CHECK_MS)])
  try {
    expect(plain.owner).toBe(undefined)
    const { owner: _o, ...noOwner } = kept.info
    await writeFile(kept.infoFile, JSON.stringify(noOwner))
    await new Promise<void>(done => setTimeout(done, CHECK_MS * 3))
    await new Promise<void>(done => {
      owner.on('exit', () => done())
      owner.kill()
    })
    await new Promise<void>(done => setTimeout(done, GONE_WAIT_MS))
    expect(alive(plain.pid)).toBe(true)
    expect(alive(kept.info.pid)).toBe(true)
  } finally {
    owner.kill()
    await stopBoard(plain.pid)
    await stopBoard(kept.info.pid)
  }
}, 150_000)

test('T-1858: --owner-pid and --owner-check-ms take numbers', () => {
  expect(parseArgs(['--owner-pid', '4242', '--owner-check-ms', '500'], '/here')).toEqual({ root: '/here', args: [], ownerPid: 4242, ownerCheckMs: 500 })
  expect(parseArgs(['--owner-pid', 'x'], '/here')).toContain('--owner-pid takes a process id')
  expect(parseArgs(['--owner-check-ms', '0'], '/here')).toContain('--owner-check-ms takes')
})

test("close() ends quickly for a server whose --node can't be started", async () => {
  const { root, state } = await project()
  const web = await startWebServer({ root, node: join(state, 'no-such-node'), args: ['--state-dir', state], settings: join(state, 'web-settings.json'), log: () => undefined })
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
/** Prints a visible note in the test output (test files have no typed console). */
const note = (line: string) => (globalThis as unknown as { console: { warn(s: string): void } }).console.warn(line)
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
  // (start() puts it in servers, so afterAll closes it)
  if (real) await realLanChecks(real, await start())
}, 60_000)

/** The real-LAN-address checks. A status of 0 (no connection) on any request is the environment, not the server: a
 *  VPN, a firewall, an interface going away or a connect hanging under load can stop the machine reaching itself on
 *  that address at any point, so it notes that and skips the rest. Any other wrong status still fails. */
async function realLanChecks(real: string, mine: WebServer): Promise<void> {
  const base = `http://${real}:${mine.port}`
  const checks: Array<[string, number]> = [[`${base}/`, 403], [`${base}/?token=${mine.token}`, 200], [`${base}/`, 403]]
  for (const [url, want] of checks) {
    const got = await status(url)
    if (got === 0) {
      note(`serve-web.spec: skipping the real-LAN-address checks: this machine can't reach itself on ${real} (VPN, firewall or a network change)`)
      return
    }
    expect(got).toBe(want)
  }
  expect(mine.urls()).toContain(`${base}/?token=${mine.token}`)
}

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

// ---------------- T-1843: the web board is a host of its own ----------------

const post = (web: WebServer, client: string, m: Record<string, unknown>) =>
  fetch(`http://127.0.0.1:${web.port}/post?token=${web.token}&client=${client}`, { method: 'POST', headers: { origin: `http://127.0.0.1:${web.port}`, 'content-type': 'application/json' }, body: JSON.stringify(m) })
const settingsOf = (e: Event) => e.data.settings as Record<string, unknown>
const DEFAULTS = { agents: 'cursor', workerAgents: '', leadModel: '', workerModel: '', proxy: '', pluginPath: '', source: 'auto' as const, nodePath: '', notify: true, 'safety.toolList': true, 'safety.checkCalls': true, 'safety.undoCheck': true, 'safety.sandbox': false, 'safety.sandboxWritable': [] as string[] }

test("T-1843: serve runs the starting client's agents (--agents) when the settings file names none; the file's agents win when set", () => {
  // /symcc-web from Claude Code passes --agents claude
  const fromClaude = ['--state-dir', '/p/.symcc/web', '--agents', 'claude']
  expect(webServeArgs({}, fromClaude)).toEqual(fromClaude)
  expect(webAgents({}, fromClaude)).toEqual({ id: 'claude', from: 'args' })
  expect(shownSettings(DEFAULTS, {}, fromClaude).agents).toBe('claude')
  // the saved agents setting wins: it comes last, and serve takes an option's last value
  const args = webServeArgs({ agents: 'copilot', leadModel: 'gpt-5', 'safety.checkCalls': false, 'safety.sandbox': true, 'safety.sandboxWritable': ['~/.npm', '/opt/c'] }, fromClaude, ':')
  expect(args).toEqual([...fromClaude, '--agents', 'copilot', '--lead-model', 'gpt-5', '--check-calls', 'off', '--sandbox', 'on', '--sandbox-writable', '~/.npm:/opt/c'])
  expect(webAgents({ agents: 'copilot' }, fromClaude)).toEqual({ id: 'copilot', from: 'file' })
  expect(shownSettings(DEFAULTS, { agents: 'copilot', proxy: 'http://p:1' }, fromClaude)).toEqual({ ...DEFAULTS, agents: 'copilot', proxy: 'http://p:1' })
  // no --agents and no file (OpenCode, or by hand): Cursor's, and the chat says why
  expect(webAgents({}, [])).toEqual({ id: 'cursor', from: 'none' })
  expect(agentsNote({ id: 'cursor', from: 'none' }, {})).toContain("This web board runs Cursor's agents")
  expect(agentsNote({ id: 'cursor', from: 'args' }, {})).toBe(undefined)
  // claude with no key says plainly what to do; with one, nothing
  expect(agentsNote({ id: 'claude', from: 'args' }, {})).toBe('The claude agents need ANTHROPIC_API_KEY; set it, or pick other agents in Settings.')
  expect(agentsNote({ id: 'claude', from: 'args' }, { ANTHROPIC_API_KEY: 'k' })).toBe(undefined)
})

test('T-1843: the settings file takes only the web keys, each of the right kind; bad input is refused and the next one is taken', () => {
  expect(webSettingValue('agents', ' copilot ')).toEqual({ key: 'agents', value: 'copilot' })
  expect(webSettingValue('agents', 'zed')).toEqual({ why: 'agents is one of cursor, copilot, claude, not "zed"' })
  expect(webSettingValue('safety.toolList', 'off')).toEqual({ why: 'safety.toolList is on or off, not "off"' })
  expect(webSettingValue('pluginPath', '/x')).toEqual({ why: 'the web board keeps no setting pluginPath' })
  expect(webSettingValue('notify', false)).toEqual({ why: 'the web board keeps no setting notify' })
  expect(webSettingValue('safety.sandboxWritable', [' ~/.npm ', ''])).toEqual({ key: 'safety.sandboxWritable', value: ['~/.npm'] })
  expect(parseWebSettings('{nope')).toEqual({})
  expect(parseWebSettings(JSON.stringify({ agents: 'claude', pluginPath: '/x', 'safety.sandbox': 'yes', proxy: 'http://p:1' }))).toEqual({ agents: 'claude', proxy: 'http://p:1' })
})

test('T-1843: the Settings page changes a web setting: serve-web writes it to the file and reads it back after a restart; a key or the providers are never taken', async () => {
  const { root, state } = await project()
  const file = join(state, 'web-settings.json')
  const lines: string[] = []
  const web = await start({ root, settings: file, args: ['--state-dir', state, '--agents', 'cursor'], log: l => void lines.push(l) })
  const s = await stream(`http://127.0.0.1:${web.port}`, web.token, 'tab1')
  expect((await post(web, 'tab1', { type: 'ready' })).status).toBe(204)
  expect(settingsOf(await s.waitFor(e => e.data.type === 'editor')).agents).toBe('cursor')
  expect(await readFile(file, 'utf8').catch(() => 'none')).toBe('none')

  // bad input first: refused, the file stays as it was; the next change is taken
  expect((await post(web, 'tab1', { type: 'editor-setting', key: 'agents', value: 'zed' })).status).toBe(204)
  expect((await post(web, 'tab1', { type: 'editor-setting', key: 'pluginPath', value: '/elsewhere' })).status).toBe(204)
  expect(await readFile(file, 'utf8').catch(() => 'none')).toBe('none')
  const seen = s.events.length
  expect((await post(web, 'tab1', { type: 'editor-setting', key: 'agents', value: 'copilot' })).status).toBe(204)
  expect((await post(web, 'tab1', { type: 'editor-setting', key: 'safety.checkCalls', value: false })).status).toBe(204)
  const shown = await s.waitFor(e => e.data.type === 'editor' && s.events.indexOf(e) >= seen && settingsOf(e)['safety.checkCalls'] === false)
  expect(settingsOf(shown).agents).toBe('copilot')
  // a change restarts serve with it
  await s.waitFor(e => e.data.type === 'engine' && s.events.indexOf(e) >= seen && (e.data.engine as { state?: string }).state === 'stopped')
  // never a key or providers from the browser
  expect((await post(web, 'tab1', { type: 'api-key', id: 'openai', key: 'sk-secret' })).status).toBe(204)
  expect((await post(web, 'tab1', { type: 'providers-set', providers: [{ id: 'x' }] })).status).toBe(204)
  await s.stop()
  await web.close()
  expect(parseWebSettings(await readFile(file, 'utf8'))).toEqual({ agents: 'copilot', 'safety.checkCalls': false })
  expect(await readFile(file, 'utf8')).not.toContain('sk-secret')
  expect(lines.some(l => l.includes('api-key: only an editor can do that'))).toBe(true)
  expect(lines.some(l => l.includes('providers-set: only an editor can do that'))).toBe(true)

  // started again: it reads the file back, and the saved agents win over the --agents given
  const again = await start({ root, settings: file, args: ['--state-dir', state, '--agents', 'cursor'] })
  const t = await stream(`http://127.0.0.1:${again.port}`, again.token, 'tab2')
  expect((await post(again, 'tab2', { type: 'ready' })).status).toBe(204)
  // since T-2037 the settings come only once the page asks for them
  expect((await post(again, 'tab2', { type: 'get-part', part: 'settings' })).status).toBe(204)
  const back = settingsOf(await t.waitFor(e => e.data.type === 'editor'))
  expect([back.agents, back['safety.checkCalls'], back['safety.toolList']]).toEqual(['copilot', false, true])
  const view = await t.waitFor(e => e.data.type === 'view' && !!(e.data.view as { settings?: unknown }).settings, 60_000)
  expect((view.data.view as { settings: { agents: { id: string } } }).settings.agents.id).toBe('copilot')
  await t.stop()
}, 120_000)

test("T-1843: the browser chat is kept in .symcc/web/ and is there again after a restart; started by hand, it says why it runs Cursor's agents", async () => {
  const { root, state } = await project()
  const why = "This web board runs Cursor's agents"
  const chatOf = (e: Event) => (e.data.items as { who: string; text: string }[]) ?? []
  const web = await start({ root, args: [], settings: join(state, 'web-settings.json') })
  const s = await stream(`http://127.0.0.1:${web.port}`, web.token, 'tab1')
  expect((await post(web, 'tab1', { type: 'ready' })).status).toBe(204)
  await s.waitFor(e => e.data.type === 'chat' && chatOf(e).some(i => i.who === 'note' && i.text.startsWith(why)), 60_000)
  await s.stop()
  await web.close()
  expect(await readFile(join(root, '.symcc', 'web', 'chat.json'), 'utf8')).toContain(why)

  const again = await start({ root, args: [], settings: join(state, 'web-settings.json') })
  const t = await stream(`http://127.0.0.1:${again.port}`, again.token, 'tab2')
  expect((await post(again, 'tab2', { type: 'ready' })).status).toBe(204)
  const chat = await t.waitFor(e => e.data.type === 'chat' && chatOf(e).length > 0, 60_000)
  expect(chatOf(chat)[0]!.text.startsWith(why)).toBe(true)
  await t.stop()
}, 120_000)

test('T-1843: the web host follows while another session drives, and takes over by the normal rules once that one is gone', async () => {
  const lead = (root: string) => join(root, '.symcc', 'lead.json')
  const driver = async (root: string) => (JSON.parse(await readFile(lead(root), 'utf8').catch(() => '{}')) as { session?: string }).session ?? ''
  /** a project symcc is on in (it has a board), whose lead.json names another session with a heartbeat `ago` ms old */
  const driven = async (ago: number) => {
    const p = await project()
    await mkdir(dirname(lead(p.root)), { recursive: true })
    await writeFile(join(p.root, '.symcc', 'board.json'), JSON.stringify(emptyBoard()))
    await writeFile(lead(p.root), `${JSON.stringify({ session: 'claude-other', heartbeat: Date.now() - ago })}\n`)
    return p
  }
  // another client drives: a fresh heartbeat
  const busy = await driven(0)
  const follows = await start({ root: busy.root, settings: join(busy.state, 'web-settings.json') })
  const s = await stream(`http://127.0.0.1:${follows.port}`, follows.token, 'tab1')
  expect((await post(follows, 'tab1', { type: 'ready' })).status).toBe(204)
  await s.waitFor(e => e.data.type === 'view' && !!(e.data.view as { follows?: unknown }).follows, 60_000)
  expect(await driver(busy.root)).toBe('claude-other')
  await s.stop()

  // that client is gone (its heartbeat is stale): the web host takes over, as any client would
  const gone = await driven(10 * 60_000)
  const takes = await start({ root: gone.root, settings: join(gone.state, 'web-settings.json') })
  const t = await stream(`http://127.0.0.1:${takes.port}`, takes.token, 'tab2')
  expect((await post(takes, 'tab2', { type: 'ready' })).status).toBe(204)
  await t.waitFor(e => e.data.type === 'view', 60_000)
  for (let i = 0; i < 200 && (await driver(gone.root)) === 'claude-other'; i++) await new Promise<void>(done => setTimeout(done, 100))
  expect(await driver(gone.root)).toMatch(/^cursor-\d+$/)
  await t.stop()
}, 120_000)

test('T-1845, T-2073: View reads a report for the tab that asked (only files in the project); open-file never starts `code`: it shows the file in the page, or says it is not there', async () => {
  const { root, state } = await project()
  // T-2073: a `code` on the PATH that leaves a mark if anything starts it
  const bin = join(state, 'bin')
  const mark = join(state, 'code-ran')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'code'), `#!/bin/sh\necho "$@" >> '${mark}'\n`)
  spawnSync('chmod', ['+x', join(bin, 'code')], { encoding: 'utf8' })
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path ?? ''}`
  await mkdir(join(root, '.symcc', 'reports'), { recursive: true })
  await writeFile(join(root, '.symcc', 'reports', 'T-7-try-2.md'), '# The answer\n\nUse postgres.\n')
  await writeFile(join(dirname(root), 'outside.md'), 'secret')
  const web = await start({ root, args: ['--state-dir', state] })
  const s = await stream(`http://127.0.0.1:${web.port}`, web.token, 'tab1')
  const other = await stream(`http://127.0.0.1:${web.port}`, web.token, 'tab2')
  expect((await post(web, 'tab1', { type: 'read-file', id: 1, path: '.symcc/reports/T-7-try-2.md' })).status).toBe(204)
  expect((await s.waitFor(e => e.data.type === 'reply' && e.data.id === 1)).data).toEqual({ type: 'reply', id: 1, ok: true, text: '# The answer\n\nUse postgres.\n' })
  // a file outside the project, or one that is not there: refused with a plain line, and the next ask is answered as ever
  for (const [id, path] of [[2, join(dirname(root), 'outside.md')], [3, 'outside.md'], [4, '.symcc/reports/gone.md']] as const) {
    expect((await post(web, 'tab1', { type: 'read-file', id, path })).status).toBe(204)
    expect((await s.waitFor(e => e.data.type === 'reply' && e.data.id === id)).data).toEqual({ type: 'reply', id, ok: false, text: `Could not read ${path}.` })
  }
  expect((await post(web, 'tab1', { type: 'read-file', id: 5, path: '.symcc/reports/T-7-try-2.md' })).status).toBe(204)
  expect((await s.waitFor(e => e.data.type === 'reply' && e.data.id === 5)).data.ok).toBe(true)
  expect(other.events.some(e => e.data.type === 'reply')).toBe(false)
  // the board's open-file goes through serve; with no editor the page gets the file read-only, or a notice
  expect((await post(web, 'tab1', { type: 'ready' })).status).toBe(204)
  await s.waitFor(e => e.data.type === 'view', 60_000)
  expect((await post(web, 'tab1', { type: 'open-file', path: '.symcc/reports/T-7-try-2.md' })).status).toBe(204)
  const shown = await s.waitFor(e => e.event === 'host' && e.data.do === 'show-text')
  expect([shown.data.content, String(shown.data.name).endsWith('.symcc/reports/T-7-try-2.md')]).toEqual(['# The answer\n\nUse postgres.\n', true])
  expect((await post(web, 'tab1', { type: 'open-file', path: '.symcc/reports/gone.md' })).status).toBe(204)
  const notice = await s.waitFor(e => e.event === 'host' && e.data.do === 'notify')
  expect(String(notice.data.text)).toContain('gone.md')
  // a folder (Show it in the file manager): only a notice
  expect((await post(web, 'tab1', { type: 'open-file', path: '.symcc', folder: true })).status).toBe(204)
  const folder = await s.waitFor(e => e.event === 'host' && e.data.do === 'notify' && String(e.data.text).includes('.symcc here'))
  expect(String(folder.data.text)).toContain('no editor')
  await new Promise<void>(done => setTimeout(done, 500))
  process.env.PATH = path
  expect(await readFile(mark, 'utf8').catch(() => 'not run')).toBe('not run')
  await s.stop()
  await other.stop()
}, 120_000)

test("T-1976: /report-page serves a formatted report page from the project's reports folder in a tab, with no script allowed; nothing else", async () => {
  const { root, state } = await project()
  await mkdir(join(root, '.symcc', 'reports'), { recursive: true })
  await writeFile(join(root, '.symcc', 'reports', 'T-7-try-2.html'), '<!doctype html><html><body>The answer</body></html>\n')
  await writeFile(join(root, '.symcc', 'reports', 'T-7-try-2.md'), '# The answer\n')
  await writeFile(join(root, 'page.html'), 'not a report')
  await writeFile(join(dirname(root), 'outside.html'), 'secret')
  const web = await start({ root, args: ['--state-dir', state] })
  const base = `http://127.0.0.1:${web.port}`
  const page = (file: string, token = web.token) => fetch(`${base}/report-page?token=${token}&file=${encodeURIComponent(file)}`)
  const ok = await page(join(root, '.symcc', 'reports', 'T-7-try-2.html'))
  expect(ok.status).toBe(200)
  expect(ok.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect(await ok.text()).toContain('The answer')
  // the same file named from the project, too
  expect((await page('.symcc/reports/T-7-try-2.html')).status).toBe(200)
  for (const file of ['.symcc/reports/T-7-try-2.md', 'page.html', join(dirname(root), 'outside.html'), '.symcc/reports/gone.html', '.symcc/reports/%2e%2e/%2e%2e/page.html', ''])
    expect([file, (await page(file)).status]).toEqual([file, 404])
  expect((await page('.symcc/reports/T-7-try-2.html', 'nope')).status).toBe(403)
  // and the next page is served as ever
  expect((await page('.symcc/reports/T-7-try-2.html')).status).toBe(200)
}, 120_000)

test('T-2138: /report-page also serves the board page and the stats page under .symcc/ (no script allowed), and no other file there', async () => {
  const { root, state } = await project()
  await mkdir(join(root, '.symcc'), { recursive: true })
  await writeFile(join(root, '.symcc', 'board.html'), '<!doctype html><html><body>The board</body></html>\n')
  await writeFile(join(root, '.symcc', 'stats.html'), '<!doctype html><html><body><svg></svg>The stats</body></html>\n')
  await writeFile(join(root, '.symcc', 'other.html'), 'not a page')
  await writeFile(join(root, '.symcc', 'board.json'), '{}')
  await writeFile(join(root, 'board.html'), 'not the board page')
  const web = await start({ root, args: ['--state-dir', state] })
  const base = `http://127.0.0.1:${web.port}`
  const page = (file: string, token = web.token) => fetch(`${base}/report-page?token=${token}&file=${encodeURIComponent(file)}`)
  for (const [file, words] of [[join(root, '.symcc', 'board.html'), 'The board'], ['.symcc/stats.html', 'The stats'], ['.symcc/reports/../board.html', 'The board']] as const) {
    const ok = await page(file)
    expect([file, ok.status]).toEqual([file, 200])
    expect(ok.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await ok.text()).toContain(words)
  }
  for (const file of ['.symcc/other.html', '.symcc/board.json', 'board.html', '.symcc/Board.HTML.md', join(dirname(root), 'board.html')])
    expect([file, (await page(file)).status]).toEqual([file, 404])
  expect((await page('.symcc/board.html', 'nope')).status).toBe(403)
  expect((await page('.symcc/stats.html')).status).toBe(200)
}, 120_000)

test("T-2127: the page links the tab's icon, and that link gives the website's favicon.svg; it needs the token like the page's other files", async () => {
  const { root, state } = await project()
  const web = await startWebServer({ root, node: join(state, 'no-such-node'), args: ['--state-dir', state], settings: join(state, 'web-settings.json'), log: () => undefined })
  servers.push(web)
  const base = `http://127.0.0.1:${web.port}`
  const html = await (await fetch(web.url)).text()
  const href = html.match(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)">/)?.[1]
  expect(href).toBe(`/favicon.svg?token=${web.token}`)
  const icon = await fetch(`${base}${href}`)
  expect(icon.status).toBe(200)
  expect(icon.headers.get('content-type')).toBe('image/svg+xml')
  const want = await readFile(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'website', 'media', 'favicon.svg'), 'utf8')
  expect(await icon.text()).toBe(want)
  expect(want).toContain('<svg')
  // no token or a wrong one: refused; the next good fetch still gets it
  expect((await fetch(`${base}/favicon.svg`)).status).toBe(403)
  expect((await fetch(`${base}/favicon.svg?token=${web.token.slice(1)}x`)).status).toBe(403)
  expect((await fetch(`${base}${href}`)).status).toBe(200)
}, 60_000)

// ---------------- T-2103: the same link and token per project, and a New link ----------------

/** A board for `root` with no serve behind it (the link is all these tests look at), closed by the test. */
async function linkBoard(root: string, state: string, more: Partial<WebOptions> = {}): Promise<WebServer> {
  const web = await startWebServer({ root, node: join(state, 'no-such-node'), args: ['--state-dir', state], settings: join(state, 'web-settings.json'), log: () => undefined, ...more })
  servers.push(web)
  return web
}
const savedLink = async (root: string) => JSON.parse(await readFile(webLinkFile(root), 'utf8')) as { token?: string; port?: number }

test('T-2103: two starts on the same project give the same token and port, kept in .symcc/web-link.json (only its owner may read it); two projects get different tokens', async () => {
  const a = await project()
  const first = await linkBoard(a.root, a.state)
  const [token, port] = [first.token, first.port]
  expect(await savedLink(a.root)).toEqual({ token, port })
  expect((await stat(webLinkFile(a.root))).mode & 0o777).toBe(0o600)
  await first.close()
  const again = await linkBoard(a.root, a.state)
  expect([again.token, again.port, again.url]).toEqual([token, port, `http://127.0.0.1:${port}/?token=${token}`])
  expect((await fetch(again.url)).status).toBe(200)
  const b = await project()
  const other = await linkBoard(b.root, b.state)
  expect(other.token === token).toBe(false)
  expect(other.port === port).toBe(false)
  // a given --port or token is used as ever, and leaves the saved one of that kind alone
  await again.close()
  const given = await linkBoard(a.root, a.state, { port: 0 })
  expect(given.token).toBe(token)
  expect(await savedLink(a.root)).toEqual({ token, port })
  // a broken file is no link: a new one is made and saved over it
  await given.close()
  await writeFile(webLinkFile(a.root), '{nope')
  const fresh = await linkBoard(a.root, a.state)
  expect(fresh.token === token).toBe(false)
  expect(await savedLink(a.root)).toEqual({ token: fresh.token, port: fresh.port })
}, 60_000)

test('T-2103: a busy saved port gives a free one, saved, with one plain line that the link changed', async () => {
  const holder = await project()
  const busy = await linkBoard(holder.root, holder.state)
  const { root, state } = await project()
  await mkdir(join(root, '.symcc'), { recursive: true })
  const token = 'a'.repeat(48)
  await writeFile(webLinkFile(root), JSON.stringify({ token, port: busy.port }))
  const lines: string[] = []
  const web = await linkBoard(root, state, { log: l => void lines.push(l) })
  expect(web.port === busy.port).toBe(false)
  expect(web.token).toBe(token)
  expect(await savedLink(root)).toEqual({ token, port: web.port })
  expect(lines.filter(l => l.includes('busy'))).toEqual([`port ${busy.port} (this project's saved one) is busy, so the link changed: http://127.0.0.1:${web.port}/?token=${token}`])
  // the holder still answers, and the next start takes the new saved port
  expect((await fetch(busy.url)).status).toBe(200)
  const port = web.port
  await web.close()
  expect((await linkBoard(root, state)).port).toBe(port)
}, 60_000)

test('T-2103: a saved port another program holds on 127.0.0.1 alone is busy too (its link and token never reach that program)', async () => {
  const other = createServer((_q, r) => void r.end('OTHER'))
  await new Promise<void>(done => other.listen(0, '127.0.0.1', done))
  const held = (other.address() as { port: number }).port
  try {
    const { root, state } = await project()
    await mkdir(join(root, '.symcc'), { recursive: true })
    await writeFile(webLinkFile(root), JSON.stringify({ token: 'b'.repeat(48), port: held }))
    const lines: string[] = []
    const web = await linkBoard(root, state, { log: l => void lines.push(l) })
    expect(web.port === held).toBe(false)
    expect(await (await fetch(web.url)).text() === 'OTHER').toBe(false)
    expect(lines.filter(l => l.includes('busy')).length).toBe(1)
    expect((await savedLink(root)).port).toBe(web.port)
  } finally {
    await new Promise<void>(done => other.close(() => done()))
  }
}, 60_000)

test('T-2103: two New link asks at once share one new token: both askers are told it, and it works', async () => {
  const { root, state } = await project()
  const lines: string[] = []
  const web = await linkBoard(root, state, { linkCheckMs: 50, log: l => void lines.push(l) })
  const [old, port] = [web.token, web.port]
  const base = `http://127.0.0.1:${port}`
  const a = await stream(base, old, 'tabA')
  const b = await stream(base, old, 'tabB')
  await Promise.all([post(web, 'tabA', { type: 'new-link', id: 1 }), post(web, 'tabB', { type: 'new-link', id: 1 })])
  const said = await Promise.all([a, b].map(async s => (await s.waitFor(e => e.data.type === 'reply' && e.data.id === 1)).data))
  expect(said.map(r => r.ok)).toEqual([true, true])
  expect(said[0]!.text).toBe(said[1]!.text)
  for (let until = Date.now() + 5000; web.token === old && Date.now() < until; ) await new Promise<void>(done => setTimeout(done, 50))
  expect(String(said[0]!.text)).toBe(web.url)
  expect((await fetch(String(said[0]!.text))).status).toBe(200)
  expect((await savedLink(root)).token).toBe(web.token)
  await new Promise<void>(done => setTimeout(done, 300))
  expect(lines.filter(l => l.includes('--new-link')).length).toBe(0)
  await a.stop()
  await b.stop()
}, 60_000)

test('T-2103: New link makes a new token on the same port, saved; the old token is refused and its tabs are closed; the next start keeps it', async () => {
  const { root, state } = await project()
  const web = await linkBoard(root, state)
  const [old, port] = [web.token, web.port]
  const base = `http://127.0.0.1:${port}`
  const s = await stream(base, old, 'tab1')
  const other = await stream(base, old, 'tab2')
  // a third tab's own stream, read to its end: the New link closes it
  const raw = (await fetch(`${base}/events?token=${old}&client=tab5`)).body!.getReader()
  const ended = (async () => {
    for (;;) if ((await raw.read().catch(() => ({ done: true }))).done) return true
  })()
  expect((await post(web, 'tab1', { type: 'new-link', id: 1 })).status).toBe(204)
  const reply = (await s.waitFor(e => e.data.type === 'reply' && e.data.id === 1)).data
  expect(reply.ok).toBe(true)
  const next = String(reply.text).replace(`${base}/?token=`, '')
  expect(String(reply.text)).toBe(`${base}/?token=${next}`)
  expect(next === old).toBe(false)
  expect(other.events.some(e => e.data.type === 'reply')).toBe(false)
  for (let until = Date.now() + 5000; web.token === old && Date.now() < until; ) await new Promise<void>(done => setTimeout(done, 50))
  expect([web.token, web.port, web.url]).toEqual([next, port, `${base}/?token=${next}`])
  expect(await Promise.race([ended, new Promise<boolean>(done => setTimeout(() => done(false), 5000))])).toBe(true)
  expect((await fetch(`${base}/?token=${old}`)).status).toBe(403)
  expect((await fetch(`${base}/events?token=${old}&client=tab3`)).status).toBe(403)
  expect((await fetch(`${base}/?token=${next}`)).status).toBe(200)
  expect(await savedLink(root)).toEqual({ token: next, port })
  await s.stop()
  await other.stop()
  // the next ask on the new link is answered as ever
  const after = await stream(base, next, 'tab4')
  expect((await post(web, 'tab4', { type: 'read-file', id: 2, path: 'gone.md' })).status).toBe(204)
  expect((await after.waitFor(e => e.data.type === 'reply' && e.data.id === 2)).data.ok).toBe(false)
  await after.stop()
  await web.close()
  const again = await linkBoard(root, state)
  expect([again.token, again.port]).toEqual([next, port])
}, 60_000)

test('T-2135: New link on a board started with --port keeps the saved port and saves the new token', async () => {
  const { root, state } = await project()
  const first = await linkBoard(root, state)
  const saved = first.port
  await first.close()
  const web = await linkBoard(root, state, { port: 0 })
  expect(web.port === saved).toBe(false)
  const old = web.token
  const s = await stream(`http://127.0.0.1:${web.port}`, old, 'tab1')
  expect((await post(web, 'tab1', { type: 'new-link', id: 1 })).status).toBe(204)
  expect((await s.waitFor(e => e.data.type === 'reply' && e.data.id === 1)).data.ok).toBe(true)
  for (let until = Date.now() + 5000; web.token === old && Date.now() < until; ) await new Promise<void>(done => setTimeout(done, 50))
  expect(web.token === old).toBe(false)
  expect(await savedLink(root)).toEqual({ token: web.token, port: saved })
  await s.stop()
}, 60_000)

test('T-2103: serve-web --new-link saves a new token (port kept); a running board takes it and refuses the old one', async () => {
  expect((parseArgs(['--new-link']) as WebOptions).newLink).toBe(true)
  const { root, state } = await project()
  const lines: string[] = []
  const web = await linkBoard(root, state, { linkCheckMs: 50, log: l => void lines.push(l) })
  const [old, port] = [web.token, web.port]
  const link = await newWebLink(root)
  expect(link.port).toBe(port)
  expect(link.token === old).toBe(false)
  for (let until = Date.now() + 5000; web.token === old && Date.now() < until; ) await new Promise<void>(done => setTimeout(done, 50))
  expect([web.token, web.port]).toEqual([link.token!, port])
  expect((await fetch(`http://127.0.0.1:${port}/?token=${old}`)).status).toBe(403)
  expect((await fetch(web.url)).status).toBe(200)
  expect(lines.filter(l => l.includes('--new-link')).length).toBe(1)
}, 60_000)
test('T-2184: writeWebInfo writes web.json (it holds the token) so only its owner may read it, also over an older readable one; no temp file left', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'symcc-web-'))
  dirs.push(tmp)
  const file = join(tmp, '.symcc', 'web.json')
  const info = { pid: process.pid, started: 1, port: 4321, root: tmp, urls: ['http://127.0.0.1:4321/?token=x'], warning: '' }
  await writeWebInfo(file, info)
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  await writeFile(file, '{}', { mode: 0o644 })
  await writeWebInfo(file, info)
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(parseWebInfo(await readFile(file, 'utf8'))?.port).toBe(4321)
  expect(spawnSync('ls', ['-A', dirname(file)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)).toEqual(['web.json'])
})

test('T-2187: --background writes web.log (it holds the board URLs with their token) so only its owner may read it, also over an older readable one', async () => {
  const { root, state } = await project()
  const log = join(root, '.symcc', 'web.log')
  await mkdir(dirname(log), { recursive: true })
  await writeFile(log, 'old\n', { mode: 0o644 })
  await chmod(log, 0o644)
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'serve-web.ts')
  const dead = 'http://127.0.0.1:9'
  const env = { ...process.env, SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead }
  const r = spawnSync(process.execPath, [script, '--background', '--local', '--state-dir', state, '--settings', join(state, 'web-settings.json')], { cwd: root, env, encoding: 'utf8', timeout: 60_000 })
  const info = parseWebInfo(await readFile(join(root, '.symcc', 'web.json'), 'utf8').catch(() => ''))
  try {
    expect(r.status).toBe(0)
    expect((await stat(log)).mode & 0o777).toBe(0o600)
    expect(await readFile(log, 'utf8')).toContain(info!.urls[0]!)
  } finally {
    if (info && alive(info.pid)) process.kill(info.pid, 'SIGTERM')
  }
}, 90_000)
