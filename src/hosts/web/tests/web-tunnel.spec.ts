// T-2027: the web board's link from anywhere (web-tunnel.ts): with the machine setting `tunnel` on, a start also runs
// cloudflared (a fake script here) and adds its trycloudflare link last; only that exact Host gets in, its pages
// long-poll, the first open trades the token for a cookie, wrong tokens slow down and then get 429, and stopping the
// board stops cloudflared. With the setting off nothing starts; with cloudflared missing the board says how to install it.
import { afterAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ExtensionLine } from '../../vscode/contract'
import { browserCommand, parseArgs, startLines, startWebServer, type WebOptions, type WebServer } from '../serve-web'
import { startWebBind } from '../web-bind'
import { startWebFront, WRONG_PER_MINUTE, type WebFront } from '../web-front'
import { installLine, missingLine, readTunnelSetting, setTunnelSetting, TUNNEL_MARK, TUNNEL_WARNING, tunnelHost } from '../web-tunnel'

type WebResponse = { status: number; headers: { get(name: string): string | null }; text(): Promise<string> }
const { fetch } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; redirect?: 'manual' }) => Promise<WebResponse>
}

const HOST = 'abc-def-ghi.trycloudflare.com'
const dirs: string[] = []
const servers: WebServer[] = []
const fronts: WebFront[] = []
afterAll(async () => {
  for (const s of servers) await s.close()
  for (const f of fronts) await f.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'symcc-tunnel-'))
  dirs.push(d)
  return d
}

/** A cloudflared that writes its pid to `mark`, prints a Quick Tunnel's banner on stderr as the real one does, and waits. */
async function fakeCloudflared(dir: string): Promise<{ bin: string; mark: string }> {
  const bin = join(dir, 'cloudflared')
  const mark = join(dir, 'started')
  await writeFile(
    bin,
    [
      '#!/bin/sh',
      `echo "$$ $*" >> '${mark}'`,
      `echo "2026-12-27T10:00:00Z INF Requesting new quick Tunnel on trycloudflare.com..." >&2`,
      `echo "2026-12-27T10:00:01Z INF |  https://${HOST}                     |" >&2`,
      'exec sleep 60',
      '',
    ].join('\n'),
  )
  spawnSync('chmod', ['+x', bin], { encoding: 'utf8' })
  return { bin, mark }
}

async function start(settings: object | undefined, more: Partial<WebOptions> = {}): Promise<{ web: WebServer; mark: string }> {
  const dir = await tmp()
  const root = join(dir, 'project')
  for (const args of [['init', '-q', root], ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'first']]) {
    const r = spawnSync('git', args, { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  }
  const state = join(dir, 'state')
  const file = join(dir, 'web-settings.json')
  if (settings) await writeFile(file, JSON.stringify(settings))
  const { bin, mark } = await fakeCloudflared(dir)
  const dead = 'http://127.0.0.1:9'
  const web = await startWebServer({
    root,
    args: ['--state-dir', state],
    settings: file,
    env: { SYMCC_CACHE: join(state, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead },
    log: () => undefined,
    network: () => ({ hostname: 'box', addresses: ['192.168.1.5'] }),
    cloudflared: bin,
    tunnelWaitMs: 10_000,
    ...more,
  })
  servers.push(web)
  return { web, mark }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('with the setting on, the links end with the trycloudflare one, marked, and only that exact Host gets in', async () => {
  const { web, mark } = await start({ tunnel: true })
  const link = `https://${HOST}/?token=${web.token}`
  expect(web.urls().at(-1)).toBe(link)
  expect(startLines('/p', web)).toContain(`  ${link} ${TUNNEL_MARK}`)
  expect((await readFile(mark, 'utf8')).includes(`--url http://127.0.0.1:${web.port}`)).toBe(true)
  const base = `http://127.0.0.1:${web.port}`
  const cookieName = `symcc_web_${web.port}`
  // the first open: a cookie with the token, and back to the address without it
  const first = await fetch(`${base}/?token=${web.token}`, { redirect: 'manual', headers: { host: HOST, 'cf-connecting-ip': '203.0.113.7' } })
  expect(first.status).toBe(302)
  expect(first.headers.get('location')).toBe('/')
  const set = first.headers.get('set-cookie') ?? ''
  expect(set.startsWith(`${cookieName}=${web.token};`)).toBe(true)
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax']) expect(set).toContain(part)
  // T-2105: the same first open tapped in another app (cross-site), and its redirect carrying the Lax cookie
  const open = { host: HOST, 'cf-connecting-ip': '203.0.113.7', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  const tapped = await fetch(`${base}/?token=${web.token}`, { redirect: 'manual', headers: open })
  expect(tapped.status).toBe(302)
  expect(tapped.headers.get('set-cookie') ?? '').toContain('SameSite=Lax')
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: { ...open, cookie: `${cookieName}=${web.token}` } })).status).toBe(200)
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: open })).status).toBe(403)
  // then the cookie alone gets in, and the page long-polls
  const page = await fetch(`${base}/`, { redirect: 'manual', headers: { host: HOST, cookie: `${cookieName}=${web.token}` } })
  expect(page.status).toBe(200)
  expect(await page.text()).toContain('data-poll="1"')
  const state = await fetch(`${base}/nothing`, { headers: { host: HOST, cookie: `${cookieName}=${web.token}` } })
  expect(state.status).toBe(404)
  // another trycloudflare name, or none of either, doesn't
  expect((await fetch(`${base}/?token=${web.token}`, { redirect: 'manual', headers: { host: 'other-name.trycloudflare.com' } })).status).toBe(403)
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: { host: HOST } })).status).toBe(403)
  // the LAN page is as before: no poll flag, no redirect
  const lan = await fetch(`${base}/?token=${web.token}`, { redirect: 'manual' })
  expect(lan.status).toBe(200)
  expect(await lan.text()).not.toContain('data-poll="1"')
}, 60_000)

test('stopping the board stops cloudflared', async () => {
  const { web } = await start({ tunnel: true })
  const pid = web.tunnel!.pid()!
  expect(alive(pid)).toBe(true)
  await web.close()
  expect(alive(pid)).toBe(false)
}, 60_000)

test('with the setting off no cloudflared starts; --tunnel starts one for this start and warns', async () => {
  const off = await start({ tunnel: false })
  expect(off.web.tunnel).toBe(undefined)
  expect(off.web.urls().some(u => u.includes('trycloudflare'))).toBe(false)
  expect(await readFile(off.mark, 'utf8').catch(() => 'none')).toBe('none')
  const none = await start(undefined)
  expect(none.web.tunnel).toBe(undefined)
  expect(await readFile(none.mark, 'utf8').catch(() => 'none')).toBe('none')
  const once = await start(undefined, { tunnel: true })
  expect(once.web.urls().at(-1)).toBe(`https://${HOST}/?token=${once.web.token}`)
  expect(once.web.warning()).toContain(TUNNEL_WARNING)
}, 60_000)

test('with cloudflared missing the board starts on Wi-Fi and says how to install it', async () => {
  const dir = await tmp()
  const { web } = await start({ tunnel: true }, { cloudflared: join(dir, 'no-such-cloudflared') })
  expect(web.urls().some(u => u.includes('trycloudflare'))).toBe(false)
  expect(web.urls().some(u => u.includes('192.168.1.5'))).toBe(true)
  expect(web.warning()).toContain(missingLine())
  expect(startLines('/p', web).join('\n')).toContain(installLine())
  expect(installLine('darwin')).toBe('brew install cloudflared')
}, 60_000)

test('the eleventh wrong token in a minute gets 429, then even the right one does', async () => {
  const dir = await tmp()
  const front = await startWebFront(
    { state: () => ({ state: 'ready' }), send: () => undefined, onEvent: () => undefined, setting: () => undefined },
    { page: '<html><body>{{NONCE}}</body></html>', webview: dir, local: true, log: () => undefined, wrongWaitMs: 1 },
  )
  fronts.push(front)
  front.setTunnel(HOST)
  const base = `http://127.0.0.1:${front.port}`
  const as = (ip: string, token: string) => fetch(`${base}/nothing?token=${token}`, { headers: { host: HOST, 'cf-connecting-ip': ip } })
  for (let i = 0; i < WRONG_PER_MINUTE; i++) expect((await as('198.51.100.1', `wrong${i}`)).status).toBe(403)
  expect((await as('198.51.100.1', 'wrong-again')).status).toBe(429)
  expect((await as('198.51.100.1', front.token)).status).toBe(429)
  // another client through the tunnel is not held back
  expect((await as('198.51.100.2', front.token)).status).toBe(404)
}, 30_000)

test('wrong tokens not through the tunnel are never counted: local and Wi-Fi opens get no 429', async () => {
  const dir = await tmp()
  const front = await startWebFront(
    { state: () => ({ state: 'ready' }), send: () => undefined, onEvent: () => undefined, setting: () => undefined },
    { page: '<html><body>{{NONCE}}</body></html>', webview: dir, local: true, log: () => undefined, wrongWaitMs: 1 },
  )
  fronts.push(front)
  const base = `http://127.0.0.1:${front.port}`
  const local = (token: string) => fetch(`${base}/nothing?token=${token}`)
  for (let i = 0; i <= WRONG_PER_MINUTE + 2; i++) expect((await local(`stale${i}`)).status).toBe(403)
  expect((await local(front.token)).status).toBe(404)
  // with a tunnel too, the local ones still don't count
  front.setTunnel(HOST)
  for (let i = 0; i <= WRONG_PER_MINUTE + 2; i++) expect((await local(`stale${i}`)).status).toBe(403)
  expect((await local(front.token)).status).toBe(404)
}, 30_000)

test('a crashed cloudflared is started again and its new link is posted; the VS Code bind starts one too', async () => {
  const dir = await tmp()
  // the first run prints one name and exits when the test says crash; the next prints another and stays
  const bin = join(dir, 'cloudflared')
  const runs = join(dir, 'runs')
  const crash = join(dir, 'crash')
  await writeFile(
    bin,
    [
      '#!/bin/sh',
      `echo x >> '${runs}'`,
      `if [ "$(wc -l < '${runs}' | tr -d ' ')" = 1 ]; then echo "INF |  https://first-one.trycloudflare.com  |" >&2; while [ ! -f '${crash}' ]; do sleep 0.1; done; exit 1; fi`,
      `echo "INF |  https://second-one.trycloudflare.com  |" >&2`,
      'exec sleep 60',
      '',
    ].join('\n'),
  )
  spawnSync('chmod', ['+x', bin], { encoding: 'utf8' })
  const root = join(dir, 'project')
  spawnSync('git', ['init', '-q', root], { encoding: 'utf8' })
  await writeFile(join(dir, 'web.js'), '')
  const settings = join(dir, 'web-settings.json')
  await writeFile(settings, JSON.stringify({ tunnel: true }))
  const notes: ExtensionLine[] = []
  const bind = await startWebBind({
    root,
    page: '<html><body>{{NONCE}}</body></html>',
    webview: dir,
    local: false,
    network: () => ({ hostname: 'box', addresses: ['192.168.1.5'] }),
    engine: { state: () => ({ state: 'ready' }), send: line => void notes.push(line) },
    info: join(dir, 'web.json'),
    settings,
    cloudflared: bin,
    tunnelWaitMs: 10_000,
  })
  try {
    expect(bind.urls().at(-1)).toBe(`https://first-one.trycloudflare.com/?token=${bind.token}`)
    expect(bind.warning).toContain('via Cloudflare')
    await writeFile(crash, '')
    for (let i = 0; i < 300 && !bind.urls().at(-1)!.includes('second-one'); i++) await new Promise<void>(done => setTimeout(done, 100))
    expect(bind.urls().at(-1)).toBe(`https://second-one.trycloudflare.com/?token=${bind.token}`)
    const note = notes.find(l => l.op === 'note')
    expect(note && note.op === 'note' ? note.links : []).toEqual([`https://second-one.trycloudflare.com/?token=${bind.token}`])
    const info = async () => JSON.parse(await readFile(join(dir, 'web.json'), 'utf8')).urls.at(-1)
    for (let i = 0; i < 50 && !(await info()).includes('second-one'); i++) await new Promise<void>(done => setTimeout(done, 100))
    expect(await info()).toBe(`https://second-one.trycloudflare.com/?token=${bind.token}`)
    // the old name is no longer let in, the new one is
    const base = `http://127.0.0.1:${bind.port}`
    expect((await fetch(`${base}/nothing?token=${bind.token}`, { headers: { host: 'first-one.trycloudflare.com' } })).status).toBe(403)
    expect((await fetch(`${base}/nothing?token=${bind.token}`, { headers: { host: 'second-one.trycloudflare.com' } })).status).toBe(404)
    const pid = bind.tunnel!.pid()!
    await bind.close()
    expect(alive(pid)).toBe(false)
  } finally {
    await bind.close()
  }
}, 60_000)

test('the setting: off by default, the warning once when turned on, other keys kept; and the flags', async () => {
  const dir = await tmp()
  const file = join(dir, 'web-settings.json')
  expect(await readTunnelSetting(file)).toBe(false)
  await writeFile(file, JSON.stringify({ agents: 'claude' }))
  expect(await setTunnelSetting(file, true)).toContain(TUNNEL_WARNING)
  expect(await readTunnelSetting(file)).toBe(true)
  expect(JSON.parse(await readFile(file, 'utf8')).agents).toBe('claude')
  expect(await setTunnelSetting(file, true)).not.toContain(TUNNEL_WARNING)
  await setTunnelSetting(file, false)
  expect(await readTunnelSetting(file)).toBe(false)
  expect(tunnelHost('INF |  https://a-b.trycloudflare.com  |')).toBe('a-b.trycloudflare.com')
  expect(tunnelHost('ERR https://api.trycloudflare.com/tunnel failed')).toBe(undefined)
  const o = parseArgs(['--tunnel'], '/p')
  expect(typeof o === 'string' ? o : o.tunnel).toBe(true)
  const s = parseArgs(['--set-tunnel', 'on'], '/p')
  expect(typeof s === 'string' ? s : s.setTunnel).toBe('on')
  expect(typeof parseArgs(['--set-tunnel', 'maybe'], '/p')).toBe('string')
})

test('T-2042: --set-tunnel on with a settings file that cannot be written says why in one stderr line (file and code), exits 1, no stack trace, no .tmp left', async () => {
  const dir = await tmp()
  const locked = join(dir, 'locked')
  await mkdir(locked, { recursive: true })
  spawnSync('chmod', ['555', locked], { encoding: 'utf8' })
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'serve-web.ts')
  try {
    const file = join(locked, 'web-settings.json')
    const r = spawnSync(process.execPath, [script, '--set-tunnel', 'on', '--settings', file], { encoding: 'utf8', timeout: 30_000 })
    expect(r.status).toBe(1)
    const lines = r.stderr.trim().split('\n')
    expect(lines.at(-1)).toBe(`symcc web: could not write ${file}: EACCES`)
    expect(lines.length).toBe(1)
    expect(/\bat\s|Bun v/.test(r.stderr)).toBe(false)
    expect(spawnSync('ls', ['-A', locked], { encoding: 'utf8' }).stdout).toBe('')
    // a folder that can't be made (under a plain file) takes the same path
    await writeFile(join(dir, 'plain'), '')
    const under = join(dir, 'plain', 'web-settings.json')
    const r2 = spawnSync(process.execPath, [script, '--set-tunnel', 'on', '--settings', under], { encoding: 'utf8', timeout: 30_000 })
    expect(r2.status).toBe(1)
    expect(r2.stderr.startsWith(`symcc web: could not write ${under}: E`)).toBe(true)
    expect(r2.stderr.trim().split('\n').length).toBe(1)
    // a rename that fails (the settings path is a folder) removes its .tmp
    const folder = join(dir, 'as-folder')
    await mkdir(folder, { recursive: true })
    const r3 = spawnSync(process.execPath, [script, '--set-tunnel', 'on', '--settings', folder], { encoding: 'utf8', timeout: 30_000 })
    expect(r3.status).toBe(1)
    expect(r3.stderr.startsWith(`symcc web: could not write ${folder}: E`)).toBe(true)
    expect(spawnSync('ls', ['-A', dir], { encoding: 'utf8' }).stdout.includes('.tmp')).toBe(false)
  } finally {
    spawnSync('chmod', ['755', locked], { encoding: 'utf8' })
  }
}, 60_000)

test('T-2078: --open opens only the link for this computer (127.0.0.1), never the Wi-Fi or tunnel one; with no --open nothing is opened', async () => {
  expect(parseArgs(['--root', '/p', '--open'])).toEqual({ root: '/p', open: true, args: [] })
  const opened: string[] = []
  const { web } = await start({ tunnel: true }, { open: true, opener: url => void opened.push(url) })
  expect(web.urls()).toEqual([`http://127.0.0.1:${web.port}/?token=${web.token}`, `http://192.168.1.5:${web.port}/?token=${web.token}`, `https://${HOST}/?token=${web.token}`])
  expect(opened).toEqual([`http://127.0.0.1:${web.port}/?token=${web.token}`])
  const none: string[] = []
  await start({ tunnel: true }, { opener: url => void none.push(url) })
  expect(none).toEqual([])
}, 60_000)

test('T-2078: the browser is opened with open on a Mac, start on Windows and xdg-open elsewhere', () => {
  const url = 'http://127.0.0.1:5/?token=t'
  expect(browserCommand('darwin', url)).toEqual(['open', [url]])
  expect(browserCommand('win32', url)).toEqual(['cmd', ['/c', 'start', '', url]])
  expect(browserCommand('linux', url)).toEqual(['xdg-open', [url]])
})
