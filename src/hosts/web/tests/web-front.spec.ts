// T-1985: the web board's front (web-front.ts) over a fake backend: what a tab posts reaches the backend's send, serve's
// events reach the page, and with two tabs each one gets only its own reply, provider-checked and session-data.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineState, ExtensionLine, ExtensionToWebview } from '../../vscode/contract'
import * as front from '../web-front'
import { BEAT_MS, FRONT_IDS, noticeOf, startWebFront, type WebEvent, type WebFront } from '../web-front'
import * as host from '../web-host'
import { APPEARANCE_KEY, APPEARANCES, BOUND_CLOSED, BOUND_GRACE_MS, BOUND_SET, type AppearanceApi } from '../web-words'

type WebResponse = {
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; redirect?: 'manual' | 'follow' }) => Promise<WebResponse>
  TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream: boolean }): string }
}
// the times below are real time, which another test's setSystemTime in the same bun run can't stop, as it does Date.now() (T-2040)
const { performance } = globalThis as unknown as { performance: { now(): number } }

const dirs: string[] = []
const fronts: WebFront[] = []
afterAll(async () => {
  for (const f of fronts) await f.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** A backend that keeps what it is sent and lets the test say what serve says. */
async function fake(more: { page?: string; bound?: { folder: string }; project?: string; editorInfo?: () => ExtensionToWebview; poll?: boolean; pollMs?: number; notified?: string } = {}) {
  const webview = await mkdtemp(join(tmpdir(), 'symcc-front-'))
  dirs.push(webview)
  await writeFile(join(webview, 'webview.js'), '')
  const sent: ExtensionLine[] = []
  const settings: [string, unknown][] = []
  let on: (e: WebEvent) => void = () => undefined
  const state: EngineState = { state: 'ready' }
  const front = await startWebFront(
    {
      state: () => state,
      send: line => void sent.push(line),
      onEvent: l => void (on = l),
      setting: (k, v) => void settings.push([String(k), v]),
      ...(more.editorInfo ? { editorInfo: more.editorInfo } : {}),
    },
    {
      page: more.page ?? '<html>{{NONCE}}</html>',
      webview,
      local: true,
      log: () => undefined,
      ...(more.bound ? { bound: more.bound } : {}),
      ...(more.project !== undefined ? { project: more.project } : {}),
      ...(more.poll ? { poll: true } : {}),
      ...(more.pollMs ? { pollMs: more.pollMs } : {}),
      ...(more.notified ? { notified: more.notified, noticeMs: 20 } : {}),
    },
  )
  fronts.push(front)
  const base = `http://127.0.0.1:${front.port}`
  const post = (client: string, m: unknown) =>
    fetch(`${base}/post?token=${front.token}&client=${client}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  return { front, base, sent, settings, post, emit: (e: WebEvent) => on(e) }
}

type Event = { event: string; data: Record<string, unknown> }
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
  const waitFor = async (fits: (e: Event) => boolean, ms = 10_000): Promise<Event> => {
    const until = performance.now() + ms
    for (;;) {
      const e = events.find(fits)
      if (e) return e
      if (performance.now() > until) throw new Error(`no such event; got ${events.map(e => String(e.data.type)).join(', ')}`)
      await new Promise<void>(done => setTimeout(done, 20))
    }
  }
  return { events, waitFor, stop: () => reader.cancel().catch(() => undefined) }
}

const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms))
const webviewSent = (sent: ExtensionLine[]) =>
  sent.flatMap(l => (l.op === 'webview' ? [l.message as { type: string; id?: number } & Record<string, unknown>] : []))

test('a tab posts to the backend and gets serve events; the token and Origin checks still hold', async () => {
  const { front, base, sent, post, emit } = await fake()
  expect((await fetch(`${base}/events?client=a`)).status).toBe(403)
  expect((await fetch(`${base}/post?token=${front.token}&client=a`, { method: 'POST', body: '{"type":"ready"}' })).status).toBe(403)

  const tab = await stream(base, front.token, 'a')
  // bad input first; the next message is taken as ever
  expect((await post('a', [1])).status).toBe(400)
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  expect((await tab.waitFor(e => e.data.type === 'engine')).data.engine).toEqual({ state: 'ready' })
  expect(webviewSent(sent).map(m => m.type)).toEqual(['ready'])

  emit({ kind: 'webview', message: { type: 'view', tasks: [] } })
  expect((await tab.waitFor(e => e.data.type === 'view')).event).toBe('message')
  emit({ kind: 'editor', action: { do: 'show-text', name: 'a.md', language: 'markdown', content: 'hi' } })
  expect((await tab.waitFor(e => e.data.do === 'show-text')).event).toBe('host')
  await tab.stop()
})

test('T-2105: a tap on the link in another app (cross-site page open) gets the page and a Lax cookie; every other cross-site request is 403', async () => {
  const { front, base, post } = await fake()
  const cookieName = `symcc_web_${front.port}`
  const open = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  for (const path of ['/', '/index.html']) {
    const page = await fetch(`${base}${path}?token=${front.token}`, { redirect: 'manual', headers: open })
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('<html>')
    const set = page.headers.get('set-cookie') ?? ''
    expect(set.startsWith(`${cookieName}=${front.token};`)).toBe(true)
    expect(set).toContain('SameSite=Lax')
    expect(set).not.toContain('SameSite=Strict')
  }
  // a later open from another app carries the Lax cookie alone
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: { ...open, cookie: `${cookieName}=${front.token}` } })).status).toBe(200)
  // a wrong or missing token is still refused
  expect((await fetch(`${base}/?token=nope`, { redirect: 'manual', headers: open })).status).toBe(403)
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: open })).status).toBe(403)
  expect((await fetch(`${base}/`, { redirect: 'manual', headers: { ...open, cookie: `${cookieName}=nope` } })).status).toBe(403)
  // not a top-level page open: refused even with the right token
  expect((await fetch(`${base}/?token=${front.token}`, { redirect: 'manual', headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
  expect((await fetch(`${base}/?token=${front.token}`, { redirect: 'manual', headers: { ...open, 'sec-fetch-dest': 'iframe' } })).status).toBe(403)
  expect((await fetch(`${base}/?token=${front.token}`, { redirect: 'manual', headers: { ...open, 'sec-fetch-mode': 'no-cors' } })).status).toBe(403)
  for (const path of ['/events', '/poll', '/webview/webview.js', '/nothing']) {
    expect((await fetch(`${base}${path}?token=${front.token}&client=a`, { redirect: 'manual', headers: open })).status).toBe(403)
  }
  const crossPost = await fetch(`${base}/post?token=${front.token}&client=a`, {
    method: 'POST',
    headers: { ...open, origin: base, 'content-type': 'application/json' },
    body: '{"type":"ready"}',
  })
  expect(crossPost.status).toBe(403)
  // the next same-site requests still work
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  expect((await fetch(`${base}/?token=${front.token}`, { headers: { 'sec-fetch-site': 'none' } })).status).toBe(200)
})

test('two tabs, each asking with id 1: each gets only its own reply, provider-checked and session-data', async () => {
  const { front, base, sent, post, emit } = await fake()
  const a = await stream(base, front.token, 'a')
  const b = await stream(base, front.token, 'b')
  expect((await post('a', { type: 'send', id: 1, text: 'from a' })).status).toBe(204)
  expect((await post('b', { type: 'send', id: 1, text: 'from b' })).status).toBe(204)

  const asks = webviewSent(sent)
  const idA = asks.find(m => m.text === 'from a')!.id!
  const idB = asks.find(m => m.text === 'from b')!.id!
  expect(idA >= FRONT_IDS && idB >= FRONT_IDS).toBe(true)
  expect(idA).not.toBe(idB)

  // a reply for no request (or one already answered) goes to no tab
  emit({ kind: 'webview', message: { type: 'reply', id: 1, ok: true, text: 'stray' }, surface: 'panel' })
  for (const [id, who] of [[idB, 'b'], [idA, 'a']] as const) {
    emit({ kind: 'webview', message: { type: 'provider-checked', id, ok: true, text: `checked ${who}` }, surface: 'panel' })
    emit({ kind: 'webview', message: { type: 'session-data', id, text: `data ${who}` }, surface: 'panel' })
    emit({ kind: 'webview', message: { type: 'reply', id, ok: true, text: `reply ${who}` }, surface: 'panel' })
  }
  emit({ kind: 'webview', message: { type: 'reply', id: idA, ok: true, text: 'again' }, surface: 'panel' })
  emit({ kind: 'webview', message: { type: 'view', tasks: [] } })
  await a.waitFor(e => e.data.type === 'view')
  await b.waitFor(e => e.data.type === 'view')
  await pause(50)

  const kinds = new Set(['reply', 'provider-checked', 'session-data'])
  for (const [tab, who] of [[a, 'a'], [b, 'b']] as const) {
    const got = tab.events.filter(e => kinds.has(String(e.data.type))).map(e => [e.data.type, e.data.id, e.data.text])
    expect(got).toEqual([
      ['provider-checked', 1, `checked ${who}`],
      ['session-data', 1, `data ${who}`],
      ['reply', 1, `reply ${who}`],
    ])
  }

  // the next request still works, and gets an id of its own
  expect((await post('b', { type: 'send', id: 2, text: 'b again' })).status).toBe(204)
  const idB2 = webviewSent(sent).find(m => m.text === 'b again')!.id!
  expect(idB2).not.toBe(idA)
  expect(idB2).not.toBe(idB)
  emit({ kind: 'webview', message: { type: 'reply', id: idB2, ok: true, text: 'b2' }, surface: 'panel' })
  expect((await b.waitFor(e => e.data.text === 'b2')).data.id).toBe(2)
  await pause(50)
  expect(a.events.some(e => e.data.text === 'b2')).toBe(false)
  await a.stop()
  await b.stop()
})

const pageFile = join(dirname(dirname(fileURLToPath(import.meta.url))), 'page.html')

test('T-2176: web-host, web-patch and web-gzip are web-front re-exports and never import web-front', async () => {
  expect(front.LAN_WARNING).toBe(host.LAN_WARNING)
  expect(front.machineNetwork).toBe(host.machineNetwork)
  expect(front.splitHost).toBe(host.splitHost)
  for (const f of ['web-host.ts', 'web-patch.ts', 'web-gzip.ts']) {
    const text = await readFile(join(dirname(pageFile), f), 'utf8')
    expect(/from '\.\/web-front'/.test(text)).toBe(false)
  }
})
const editorMessage = (proxy: string) =>
  ({ type: 'editor', version: '1.0.0', settings: { agents: 'cursor', proxy, notify: true }, folders: ['/proj'] }) as unknown as ExtensionToWebview

test('T-1987: a bound page says so on its body and an unbound one does not; its editor info and network news carry no proxy', async () => {
  const page = await readFile(pageFile, 'utf8')
  const proxy = 'http://user:secret@corp-proxy.internal:8080'
  const bound = await fake({ page, bound: { folder: 'my "proj"' }, editorInfo: () => editorMessage(proxy) })
  const html = await (await fetch(`${bound.base}/?token=${bound.front.token}`)).text()
  expect(html).toContain('data-host="web" data-bound="my &quot;proj&quot;"')
  expect(html).toContain(`data-closed="${BOUND_CLOSED}"`)

  const tab = await stream(bound.base, bound.front.token, 'a')
  expect((await bound.post('a', { type: 'ready' })).status).toBe(204)
  const info = (await tab.waitFor(e => e.data.type === 'editor')).data as { settings: { proxy: string; agents: string } }
  expect(info.settings).toEqual({ agents: 'cursor', proxy: '', notify: true } as never)
  // VS Code's own editor message reaches the tab with it blank too
  bound.emit({ kind: 'webview', message: editorMessage(proxy), surface: 'panel' })
  await tab.waitFor(e => e.data.type === 'editor' && e !== tab.events.find(x => x.data.type === 'editor'))
  // and so does VS Code's network news, which carries the proxy its symcc ran with
  bound.emit({ kind: 'webview', message: { type: 'network', problem: { text: 'fetch failed', proxy, service: 'Cursor' } } as unknown as ExtensionToWebview, surface: 'panel' })
  expect((await tab.waitFor(e => e.data.type === 'network')).data).toEqual({ type: 'network', problem: { text: 'fetch failed', proxy: '', service: 'Cursor' } } as never)
  bound.emit({ kind: 'webview', message: { type: 'network', problem: null } as unknown as ExtensionToWebview, surface: 'panel' })
  await tab.waitFor(e => e.data.type === 'network' && (e.data as { problem: unknown }).problem === null)
  expect(JSON.stringify(tab.events)).not.toContain('secret')
  await tab.stop()

  const unbound = await fake({ page, editorInfo: () => editorMessage(proxy) })
  const plain = await (await fetch(`${unbound.base}/?token=${unbound.front.token}`)).text()
  expect(plain).toContain('<body data-surface="panel" data-host="web">')
  expect(plain).not.toContain('data-bound=')
  expect(plain).not.toContain('data-closed=')
  const own = await stream(unbound.base, unbound.front.token, 'a')
  expect((await unbound.post('a', { type: 'ready' })).status).toBe(204)
  expect(((await own.waitFor(e => e.data.type === 'editor')).data as { settings: { proxy: string } }).settings.proxy).toBe(proxy)
  unbound.emit({ kind: 'webview', message: { type: 'network', problem: { text: 'fetch failed', proxy, service: 'Cursor' } } as unknown as ExtensionToWebview, surface: 'panel' })
  expect(((await own.waitFor(e => e.data.type === 'network')).data as { problem: { proxy: string } }).problem.proxy).toBe(proxy)
  await own.stop()
})

test("T-1987: a bound page changes none of VS Code's settings, whose agents run or its proxy; the next message still goes through", async () => {
  const bound = await fake({ bound: { folder: 'proj' } })
  const tab = await stream(bound.base, bound.front.token, 'a')
  expect((await bound.post('a', { type: 'editor-setting', key: 'leadModel', value: 'opus' })).status).toBe(204)
  expect((await bound.post('a', { type: 'agents-set', agents: 'claude' })).status).toBe(204)
  expect((await bound.post('a', { type: 'proxy', id: 7, proxy: 'http://x' })).status).toBe(204)
  // the editor-only messages stay dropped as on any web board
  expect((await bound.post('a', { type: 'open-settings' })).status).toBe(204)
  const no = (await tab.waitFor(e => e.data.type === 'reply' && e.data.id === 7)).data
  expect(no.ok).toBe(false)
  expect(String(no.text)).toContain(BOUND_SET)
  expect((await bound.post('a', { type: 'send', text: 'hi' })).status).toBe(204)
  await pause(50)
  expect(bound.settings).toEqual([])
  expect(webviewSent(bound.sent).map(m => m.type)).toEqual(['send'])
  await tab.stop()

  // an own web board (not bound) still takes its settings
  const own = await fake()
  expect((await own.post('a', { type: 'editor-setting', key: 'leadModel', value: 'opus' })).status).toBe(204)
  expect((await own.post('a', { type: 'agents-set', agents: 'claude' })).status).toBe(204)
  await pause(50)
  expect(own.settings).toEqual([['leadModel', 'opus']])
  expect(webviewSent(own.sent).map(m => m.type)).toEqual(['agents-set'])
})

test("T-2074: serve's setting (chat agent picker, proxy's Use and restart) reaches an own board's backend, not a bound one's", async () => {
  const own = await fake()
  own.emit({ kind: 'editor', action: { do: 'setting', key: 'agents', value: 'claude' } })
  own.emit({ kind: 'editor', action: { do: 'setting', key: 'proxy', value: 'http://proxy:3128' } })
  // an empty proxy (none) goes through too
  own.emit({ kind: 'editor', action: { do: 'setting', key: 'proxy', value: '' } })
  expect(own.settings).toEqual([['agents', 'claude'], ['proxy', 'http://proxy:3128'], ['proxy', '']])
  // the next action still goes through
  const tab = await stream(own.base, own.front.token, 'a')
  own.emit({ kind: 'editor', action: { do: 'show-text', name: 'a.md', language: 'markdown', content: 'hi' } })
  expect((await tab.waitFor(e => e.data.do === 'show-text')).event).toBe('host')
  await tab.stop()

  const bound = await fake({ bound: { folder: 'proj' } })
  bound.emit({ kind: 'editor', action: { do: 'setting', key: 'agents', value: 'claude' } })
  bound.emit({ kind: 'editor', action: { do: 'setting', key: 'proxy', value: 'http://proxy:3128' } })
  expect(bound.settings).toEqual([])
})

/** T-2077: a stand-in for the few DOM element parts page.html uses to draw its text panel and notice line. */
class FakeEl {
  className = ''
  textContent = ''
  value = ''
  type = ''
  selected = false
  children: FakeEl[] = []
  parent: FakeEl | undefined
  attrs: Record<string, string> = {}
  on: Record<string, () => void> = {}
  constructor(public tag: string) {}
  append(...kids: FakeEl[]) {
    for (const k of kids) (k.parent = this), this.children.push(k)
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(k => k !== this)
    this.parent = undefined
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v
  }
  addEventListener(k: string, f: () => void) {
    this.on[k] = f
  }
  select() {
    this.selected = true
  }
  get text(): string {
    return this.textContent + this.children.map(k => k.text).join('')
  }
  find(cls: string): FakeEl | undefined {
    for (const k of this.children) {
      if (k.className.split(' ').includes(cls)) return k
      const deeper = k.find(cls)
      if (deeper) return deeper
    }
    return undefined
  }
}

/** page.html's own script, run on fakes of the browser bits it uses: what it tells the webview, its streams, polls and timers. */
function runPageScript(
  html: string,
  search = '',
  o: { light?: boolean; store?: Map<string, string>; clipboard?: { writeText: (t: string) => Promise<void> }; execOk?: boolean } = {},
) {
  const script = /<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(html)![1]!
  const told: unknown[] = []
  const posted: unknown[] = []
  // T-2026: each /poll the page makes, for the test to answer (a JSON body, or a failed fetch)
  type FakePoll = { url: string; answer: (body: unknown) => void; fail: () => void }
  const polls: FakePoll[] = []
  type FakeStream = { onopen?: () => void; onerror?: () => void; onmessage?: (e: { data: string }) => void; on: Record<string, (e: { data: string }) => void>; closed: boolean }
  const streams: FakeStream[] = []
  const body = /<body\b([^>]*)>/.exec(html)![1]!
  const dataset: Record<string, string> = {}
  for (const [, k, v] of body.matchAll(/data-([a-z]+)="([^"]*)"/g)) dataset[k!] = v!.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  // T-2038: the device's light or dark setting, which the test can change while the page is open
  const media = { matches: !!o.light, listeners: [] as (() => void)[], addEventListener: (_: string, f: () => void) => void media.listeners.push(f) }
  const device = (light: boolean) => {
    media.matches = light
    for (const f of media.listeners) f()
  }
  // T-2077: what the page pops up (none, it draws in the page) and copies with execCommand
  const popped: string[] = []
  const execs: { command: string; text: string }[] = []
  const win: Record<string, unknown> = {
    dispatchEvent: (e: { data: unknown }) => void told.push(e.data),
    matchMedia: () => media,
    open: (url: string) => (popped.push('open ' + url), null),
    alert: (t: string) => void popped.push('alert ' + t),
    getSelection: () => ({ removeAllRanges: () => undefined, addRange: () => undefined }),
  }
  const classes = new Set<string>()
  const store = o.store ?? new Map<string, string>()
  const doc: Record<string, unknown> = {}
  const bodyEl = Object.assign(new FakeEl('body'), { dataset, classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c) } })
  const document = {
    body: bodyEl,
    title: 'symcc',
    visibilityState: 'visible',
    addEventListener: (k: string, f: () => void) => void (doc[k] = f),
    createElement: (tag: string) => new FakeEl(tag),
    createRange: () => ({ selectNodeContents: () => undefined }),
    execCommand: (command: string) => {
      const box = bodyEl.children.find(k => k.tag === 'textarea' && k.selected)
      execs.push({ command, text: box?.value ?? '' })
      return o.execOk !== false
    },
  }
  const navigator: Record<string, unknown> = o.clipboard ? { clipboard: o.clipboard } : {}
  // one fake clock: the watchdog's and the polls' timers, run by `wait`
  let now = 0
  let timers: { id: number; at: number; f: () => void }[] = []
  let ids = 0
  const fakes = {
    window: win,
    document,
    navigator,
    location: { port: '1', search },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) },
    fetch: (url: string, init: { body?: string }) => {
      if (!url.startsWith('/poll?')) return (posted.push(JSON.parse(init.body!)), Promise.resolve())
      return new Promise((done, fail) =>
        polls.push({ url, answer: body => done({ ok: true, json: () => Promise.resolve(body) }), fail: () => fail(new Error('down')) }),
      )
    },
    setTimeout: (f: () => void, ms: number) => (timers.push({ id: ++ids, at: now + ms, f }), ids),
    clearTimeout: (id: number) => void (timers = timers.filter(t => t.id !== id)),
    EventSource: class {
      onopen?: () => void
      onerror?: () => void
      on: Record<string, (e: { data: string }) => void> = {}
      closed = false
      constructor() {
        streams.push(this as never)
      }
      addEventListener(k: string, f: (e: { data: string }) => void) {
        this.on[k] = f
      }
      close() {
        this.closed = true
      }
    },
    MessageEvent: class {
      data: unknown
      constructor(_: string, o: { data: unknown }) {
        this.data = o.data
      }
    },
  }
  new Function(...Object.keys(fakes), script)(...Object.values(fakes))
  const wait = (ms: number) => {
    now += ms
    for (;;) {
      const t = timers.filter(t => t.at <= now).sort((a, b) => a.at - b.at)[0]
      if (!t) break
      timers = timers.filter(x => x !== t)
      t.f()
    }
  }
  const visible = (state: 'visible' | 'hidden') => {
    document.visibilityState = state
    ;(doc.visibilitychange as () => void)()
  }
  const send = (win.acquireVsCodeApi as () => { postMessage: (m: unknown) => void })().postMessage
  const appearance = win.symccAppearance as AppearanceApi
  const theme = () => [...classes].filter(c => c.startsWith('vscode-')).join(' ')
  return { told, posted, streams, polls, get stream() { return streams.at(-1)! }, get poll() { return polls.at(-1)! }, wait, visible, send, appearance, theme, device, store, body: bodyEl, document, navigator, popped, execs, window: win }
}

/** T-2077: serve's editor action `a` as the page gets it on its stream ('host') */
const hostSays = (run: ReturnType<typeof runPageScript>, a: Record<string, unknown>) => run.stream.on.host!({ data: JSON.stringify(a) })

test('T-2038: the page paints the Appearance picked (dark on a light device), System follows the device live, and the pick is kept across a reload', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const html = await (await fetch(`${own.base}/?token=${own.front.token}`)).text()
  // nothing picked: System, as the device says, and it follows the device's change while open
  const first = runPageScript(html, '', { light: true })
  expect(first.appearance.get()).toBe('system')
  expect(first.theme()).toBe('vscode-light')
  first.device(false)
  expect(first.theme()).toBe('vscode-dark')
  first.device(true)
  expect(first.theme()).toBe('vscode-light')
  // Dark on a light device swaps the class at once and holds through the device's changes
  expect(first.appearance.set('dark')).toBe('dark')
  expect(first.theme()).toBe('vscode-dark')
  first.device(true)
  expect(first.theme()).toBe('vscode-dark')
  expect(first.store.get(APPEARANCE_KEY)).toBe('dark')
  // a reload on the same browser (its localStorage) paints dark from the start, the device still light
  const again = runPageScript(html, '', { light: true, store: first.store })
  expect(again.appearance.get()).toBe('dark')
  expect(again.theme()).toBe('vscode-dark')
  expect(again.appearance.set('light')).toBe('light')
  again.device(false)
  expect(again.theme()).toBe('vscode-light')
  // a choice it does not know changes nothing, and the next one still works
  expect(again.appearance.set('purple' as never)).toBe('light')
  expect(again.appearance.set('system')).toBe('system')
  expect(again.theme()).toBe('vscode-dark')
  expect(again.store.has(APPEARANCE_KEY)).toBe(false)
  // a broken or unknown kept value is System
  const odd = runPageScript(html, '', { light: true, store: new Map([[APPEARANCE_KEY, 'neon']]) })
  expect(odd.appearance.get()).toBe('system')
  expect(odd.theme()).toBe('vscode-light')
  // the webview's words are the page's own
  for (const a of APPEARANCES) expect(page).toContain(`'${a.value}'`)
  expect(page).toContain(`'${APPEARANCE_KEY}'`)
})

test('T-1987: when its event stream drops, a bound page says it is reconnecting (once), and asks for the board again when it is back', async () => {
  const page = await readFile(pageFile, 'utf8')
  const bound = await fake({ page, bound: { folder: 'proj' } })
  const run = runPageScript(await (await fetch(`${bound.base}/?token=${bound.front.token}`)).text())
  run.stream.onopen!()
  run.stream.onerror!()
  run.stream.onerror!()
  expect(run.told).toEqual([{ type: 'engine', engine: { state: 'starting', text: BOUND_CLOSED } }])
  expect(BOUND_CLOSED).toBe('No connection to VS Code. It may be closed, or the network or link is down. Reopen VS Code, or start an own web board with /symcc-web.')
  // nothing taken over: no restart, no lead of its own; only the board asked for again once the stream is back
  run.stream.onopen!()
  expect(run.posted).toEqual([{ type: 'ready' }])
})

test('T-2118: a drop says reconnecting, past the grace period no connection, and a reopen clears either at once', async () => {
  const page = await readFile(pageFile, 'utf8')
  const bound = await fake({ page, bound: { folder: 'proj' } })
  const run = runPageScript(await (await fetch(`${bound.base}/?token=${bound.front.token}`)).text())
  const engine = (state: string) => ({ type: 'engine', engine: { state, text: BOUND_CLOSED } })
  const ready = { type: 'engine', engine: { state: 'ready' } }
  run.stream.onopen!()
  run.stream.onmessage!({ data: JSON.stringify(ready) })
  run.told.length = 0
  // a short drop (a phone's background tab): reconnecting, never the no-connection words, and back before the grace
  run.stream.onerror!()
  expect(run.told).toEqual([engine('starting')])
  run.wait(BOUND_GRACE_MS - 1_000)
  expect(run.told).toEqual([engine('starting')])
  run.stream.onopen!()
  // the last engine news told again at once, so the screen goes; the grace timer gone with it
  expect(run.told).toEqual([engine('starting'), ready])
  run.wait(BOUND_GRACE_MS * 2)
  expect(run.told).toEqual([engine('starting'), ready])
  run.told.length = 0
  // a drop that stays down: reconnecting, then no connection past the grace period, and the page keeps trying
  run.stream.onerror!()
  run.wait(BOUND_GRACE_MS)
  expect(run.told).toEqual([engine('starting'), engine('stopped')])
  const streams = run.streams.length
  ;(run.stream as { readyState?: number }).readyState = 2
  run.wait(3_000)
  expect(run.streams.length).toBe(streams + 1)
  expect(run.streams[streams - 1]!.closed).toBe(true)
  // Try again: reconnecting once more and a new stream now
  run.told.length = 0
  ;(run.window.symccReconnect as () => void)()
  expect(run.told).toEqual([engine('starting')])
  expect(run.streams.length).toBe(streams + 2)
  run.wait(BOUND_GRACE_MS)
  expect(run.told).toEqual([engine('starting'), engine('stopped')])
  // back: the no-connection screen goes at once too, and the board is asked for again
  run.posted.length = 0
  run.stream.onopen!()
  expect(run.told.at(-1)).toEqual(ready)
  expect(run.posted).toEqual([{ type: 'ready' }])
  // a tab back on screen with its stream down reconnects at once
  run.told.length = 0
  run.visible('hidden')
  run.stream.onerror!()
  const before = run.streams.length
  run.visible('visible')
  expect(run.streams.length).toBe(before + 1)
  expect(run.told).toEqual([engine('starting'), engine('starting')])
  run.stream.onopen!()
  expect(run.told.at(-1)).toEqual(ready)
  // a tab shown again with its stream up opens no new one
  run.visible('hidden')
  run.visible('visible')
  expect(run.streams.length).toBe(before + 1)
})

test('T-2118: an unbound page says nothing on a drop, and still reconnects a stream the browser gave up on', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.stream.onopen!()
  run.stream.onmessage!({ data: '{"type":"view"}' })
  run.told.length = 0
  run.stream.onerror!()
  ;(run.stream as { readyState?: number }).readyState = 2
  run.wait(BOUND_GRACE_MS * 2)
  expect(run.told).toEqual([])
  expect(run.streams.length > 1).toBe(true)
  run.stream.onopen!()
  expect(run.told).toEqual([])
})

test('T-2017: an unbound page, after its stream errors and reopens, asks for everything again and holds posts while down', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.send({ type: 'ready' })
  run.stream.onopen!()
  run.send({ type: 'send', text: 'up' })
  expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'up' }])
  run.posted.length = 0
  run.stream.onerror!()
  run.stream.onerror!()
  // said nothing (it is not bound), and what is typed while down waits for the stream
  expect(run.told).toEqual([])
  run.send({ type: 'send', text: 'from the phone' })
  expect(run.posted).toEqual([])
  run.stream.onopen!()
  expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'from the phone' }])
  // a plain reopen after that asks for nothing more
  run.posted.length = 0
  run.stream.onopen!()
  expect(run.posted).toEqual([])
})

test('T-2017: a stream silent for 35 s is closed and reopened, then asks again; a beat or a message keeps it', async () => {
  const page = await readFile(pageFile, 'utf8')
  for (const bound of [undefined, { folder: 'proj' }]) {
    const f = await fake({ page, ...(bound ? { bound } : {}) })
    const run = runPageScript(await (await fetch(`${f.base}/?token=${f.front.token}`)).text())
    run.stream.onopen!()
    run.wait(30_000)
    run.stream.on.beat!({ data: '{}' })
    run.wait(30_000)
    run.stream.onmessage!({ data: '{"type":"view"}' })
    run.wait(30_000)
    expect(run.streams.length).toBe(1)
    expect(run.posted).toEqual([])
    run.wait(6_000)
    expect(run.streams.length).toBe(2)
    expect(run.streams[0]!.closed).toBe(true)
    run.send({ type: 'send', text: 'wait' })
    expect(run.posted).toEqual([])
    run.stream.onopen!()
    expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'wait' }])
    expect(run.told).toEqual([{ type: 'view' }, ...(bound ? [{ type: 'engine', engine: { state: 'starting', text: BOUND_CLOSED } }, { type: 'engine', engine: { state: 'starting' } }] : [])])
    // a reopen that never opens is tried again
    run.stream.onerror!()
    run.wait(35_000)
    expect(run.streams.length).toBe(3)
  }
})

test('T-2017: a tab shown again after being hidden asks for everything again; one never hidden does not', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.stream.onopen!()
  run.visible('visible')
  expect(run.posted).toEqual([])
  run.visible('hidden')
  run.visible('visible')
  expect(run.posted).toEqual([{ type: 'ready' }])
  run.visible('visible')
  expect(run.posted).toEqual([{ type: 'ready' }])
  // shown again while the stream is down: it asks once the stream is back
  run.visible('hidden')
  run.stream.onerror!()
  run.visible('visible')
  run.stream.onopen!()
  expect(run.posted).toEqual([{ type: 'ready' }, { type: 'ready' }])
})

test('T-2017: a stream starts with retry: 1000 and gets a beat event every beatMs (15 s by default)', async () => {
  expect(BEAT_MS).toBe(15_000)
  const webview = await mkdtemp(join(tmpdir(), 'symcc-front-'))
  dirs.push(webview)
  const front = await startWebFront(
    { state: () => ({ state: 'ready' }), send: () => undefined, onEvent: () => undefined },
    { page: '', webview, local: true, log: () => undefined, beatMs: 100 },
  )
  fronts.push(front)
  const res = await fetch(`http://127.0.0.1:${front.port}/events?token=${front.token}&client=a`)
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const started = performance.now()
  while ((text.match(/event: beat\n/g) ?? []).length < 3) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  const took = performance.now() - started
  await reader.cancel().catch(() => undefined)
  expect(text.startsWith(': symcc\nretry: 1000\n\n')).toBe(true)
  expect(text).toContain('event: beat\ndata: {}\n\n')
  expect(took >= 250 && took < 5_000).toBe(true)
})

type PollAnswer = { seq: number; gap?: true; messages: { event?: string; data: Record<string, unknown> }[] }
/** T-2026: one /poll, as a promise of its answer, and whether it has come yet */
function pollOnce(base: string, token: string, client: string, after?: number, more: Record<string, string> = {}) {
  let came = false
  const res = fetch(`${base}/poll?token=${token}&client=${client}${after === undefined ? '' : `&after=${after}`}`, { headers: more })
  const answer = res.then(async r => {
    came = true
    return { status: r.status, body: r.status === 200 ? (JSON.parse(await r.text()) as PollAnswer) : undefined }
  })
  return { answer, came: () => came }
}

test('T-2026: a poll with nothing new waits and answers as soon as serve sends one, or the tab gets a reply', async () => {
  const { front, base, post, emit } = await fake()
  emit({ kind: 'webview', message: { type: 'view', tasks: ['old'] } })
  // the first poll (no after) answers at once with the newest view, as after a gap
  const first = (await pollOnce(base, front.token, 'a').answer).body!
  expect(first.gap).toBe(true)
  expect(first.messages).toEqual([{ data: { type: 'view', tasks: ['old'] } }])

  const held = pollOnce(base, front.token, 'a', first.seq)
  await pause(150)
  expect(held.came()).toBe(false)
  emit({ kind: 'webview', message: { type: 'chat', items: [], busy: false } })
  const got = (await held.answer).body!
  expect(got.gap).toBe(undefined)
  expect(got.messages).toEqual([{ data: { type: 'chat', items: [], busy: false } }])
  expect(got.seq > first.seq).toBe(true)

  // a post from the tab: its answer (ready → engine) goes to this tab's poll only; serve's host actions keep their event
  const mine = pollOnce(base, front.token, 'a', got.seq)
  const other = pollOnce(base, front.token, 'b', got.seq)
  await pause(50)
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  expect((await mine.answer).body!.messages).toEqual([{ data: { type: 'engine', engine: { state: 'ready' } } }])
  await pause(50)
  expect(other.came()).toBe(false)
  emit({ kind: 'editor', action: { do: 'copy', text: 'x' } })
  expect((await other.answer).body!.messages).toEqual([{ event: 'host', data: { do: 'copy', text: 'x' } }])
  expect(front.tabs()).toBe(2)
})

test('T-2026: a poll with nothing new times out empty; a new poll from the same tab ends the old one', async () => {
  const { front, base } = await fake({ pollMs: 300 })
  const { seq } = (await pollOnce(base, front.token, 'a').answer).body!
  const started = performance.now()
  const empty = (await pollOnce(base, front.token, 'a', seq).answer).body!
  const took = performance.now() - started
  expect(empty).toEqual({ seq, messages: [] })
  expect(took >= 250 && took < 5_000).toBe(true)

  const old = pollOnce(base, front.token, 'a', seq)
  await pause(50)
  const next = pollOnce(base, front.token, 'a', seq)
  expect((await old.answer).body).toEqual({ seq, messages: [] })
  await pause(100)
  expect(next.came()).toBe(false)
  expect((await next.answer).body).toEqual({ seq, messages: [] })
})

test('T-2026: a poll whose after is older than the backlog gets the newest view and chat only; one inside it gets what came after', async () => {
  const { front, base, emit } = await fake()
  emit({ kind: 'webview', message: { type: 'view', n: 1 } })
  emit({ kind: 'webview', message: { type: 'chat', n: 1 } })
  const { seq: before } = (await pollOnce(base, front.token, 'a').answer).body!
  for (let i = 0; i < 300; i++) emit({ kind: 'webview', message: { type: 'step', i } })
  emit({ kind: 'webview', message: { type: 'view', n: 2 } })
  emit({ kind: 'webview', message: { type: 'chat', n: 2 } })
  const old = (await pollOnce(base, front.token, 'a', before).answer).body!
  expect(old.gap).toBe(true)
  expect(old.messages.map(m => m.data)).toEqual([{ type: 'view', n: 2 }, { type: 'chat', n: 2 }])

  // inside the backlog: every other message after it, and of the views and chats only the newest
  emit({ kind: 'webview', message: { type: 'step', i: 300 } })
  emit({ kind: 'webview', message: { type: 'view', n: 3 } })
  emit({ kind: 'webview', message: { type: 'step', i: 301 } })
  emit({ kind: 'webview', message: { type: 'view', n: 4 } })
  const recent = (await pollOnce(base, front.token, 'a', old.seq).answer).body!
  expect(recent.gap).toBe(undefined)
  expect(recent.messages.map(m => m.data)).toEqual([{ type: 'step', i: 300 }, { type: 'step', i: 301 }, { type: 'view', n: 4 }])
  // an after from beyond what this front sent (another start) is a gap too
  expect((await pollOnce(base, front.token, 'a', recent.seq + 1000).answer).body!.gap).toBe(true)
})

test('T-2026: a poll with a wrong token, Host or Origin gets 403; with no client 400; the next good one still works', async () => {
  const { front, base } = await fake()
  expect((await pollOnce(base, 'wrong', 'a').answer).status).toBe(403)
  expect((await pollOnce(base, `${front.token}x`, 'a').answer).status).toBe(403)
  expect((await pollOnce(base, front.token, 'a', undefined, { origin: 'https://evil.example' }).answer).status).toBe(403)
  expect((await pollOnce(base, front.token, 'a', undefined, { host: 'evil.example' }).answer).status).toBe(403)
  expect((await fetch(`${base}/poll?token=${front.token}`)).status).toBe(400)
  expect((await pollOnce(base, front.token, 'a').answer).status).toBe(200)
})

const settle = () => pause(5)

test('T-2026: a page told to poll (data-poll or ?poll=1) long-polls, handles each message as the stream would, and asks again after a gap or error', async () => {
  const page = await readFile(pageFile, 'utf8')
  const server = await fake({ page, poll: true })
  const plain = await fake({ page })
  const pollPage = await (await fetch(`${server.base}/?token=${server.front.token}`)).text()
  const plainPage = await (await fetch(`${plain.base}/?token=${plain.front.token}`)).text()
  expect(/<body\b[^>]*data-poll="1"/.test(pollPage)).toBe(true)
  expect(/<body\b[^>]*data-poll/.test(plainPage)).toBe(false)
  expect(runPageScript(plainPage).streams.length).toBe(1)
  for (const run of [runPageScript(pollPage), runPageScript(plainPage, '?token=t&poll=1')]) {
    expect(run.streams.length).toBe(0)
    // what the webview posts waits for the first answer; its own ready is not asked twice
    run.send({ type: 'ready' })
    expect(run.posted).toEqual([])
    expect(run.poll.url.includes('after=')).toBe(false)
    run.poll.answer({ seq: 4, gap: true, messages: [{ data: { type: 'view', n: 1 } }] })
    await settle()
    expect(run.told).toEqual([{ type: 'view', n: 1 }])
    expect(run.posted).toEqual([{ type: 'ready' }])
    expect(run.polls.length).toBe(2)
    expect(run.poll.url.endsWith('&after=4')).toBe(true)
    // an empty answer (timed out) polls again from the same seq, and asks for nothing
    run.poll.answer({ seq: 4, messages: [] })
    await settle()
    run.send({ type: 'send', text: 'up' })
    run.poll.answer({ seq: 6, messages: [{ data: { type: 'chat', n: 1 } }, { data: { type: 'step', n: 2 } }] })
    await settle()
    expect(run.told).toEqual([{ type: 'view', n: 1 }, { type: 'chat', n: 1 }, { type: 'step', n: 2 }])
    expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'up' }])
    expect(run.poll.url.endsWith('&after=6')).toBe(true)
    // a gap: it asks for everything again
    run.poll.answer({ seq: 900, gap: true, messages: [{ data: { type: 'view', n: 2 } }] })
    await settle()
    expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'up' }, { type: 'ready' }])
    // an error: posts wait, retried after 1 s, then 2 s, ... up to 5 s; back, it asks again
    run.posted.length = 0
    const polls = run.polls.length
    run.poll.fail()
    await settle()
    run.send({ type: 'send', text: 'while down' })
    run.wait(999)
    expect(run.polls.length).toBe(polls)
    run.wait(1)
    await settle()
    expect(run.polls.length).toBe(polls + 1)
    for (const ms of [2_000, 4_000, 5_000, 5_000]) {
      run.poll.fail()
      await settle()
      run.wait(ms - 1)
      await settle()
      expect(run.polls.length).toBe(polls + 1)
      run.wait(1)
      await settle()
      expect(run.polls.length).toBe(polls + 2)
      run.polls.splice(polls, 1)
    }
    run.poll.answer({ seq: 901, messages: [] })
    await settle()
    expect(run.posted).toEqual([{ type: 'ready' }, { type: 'send', text: 'while down' }])
  }
})

test('T-2026: a page whose stream fails to open twice falls back to polling; one that opened once never does', async () => {
  const page = await readFile(pageFile, 'utf8')
  const f = await fake({ page })
  const html = await (await fetch(`${f.base}/?token=${f.front.token}`)).text()
  const run = runPageScript(html)
  run.stream.onerror!()
  expect(run.polls.length).toBe(0)
  run.stream.onerror!()
  expect(run.streams[0]!.closed).toBe(true)
  expect(run.polls.length).toBe(1)
  run.poll.answer({ seq: 1, gap: true, messages: [] })
  await settle()
  expect(run.posted).toEqual([{ type: 'ready' }])
  // the watchdog is off: no stream is reopened
  run.wait(100_000)
  expect(run.streams.length).toBe(1)

  // a stream that opens but never hears a thing, twice (a link that holds the stream back), falls back too
  const held = runPageScript(html)
  held.stream.onopen!()
  held.wait(35_000)
  expect(held.streams.length).toBe(2)
  held.stream.onopen!()
  held.wait(35_000)
  expect(held.polls.length).toBe(1)
  expect(held.streams.length).toBe(2)

  const ok = runPageScript(html)
  ok.stream.onopen!()
  ok.stream.onmessage!({ data: '{"type":"view"}' })
  for (let i = 0; i < 5; i++) ok.stream.onerror!()
  expect(ok.polls.length).toBe(0)
})

// T-2032: board views, as serve builds them: top-level keys, some lists of tasks with ids
type View = Record<string, unknown>
const boardView = (nowMs: number, tasks = 3, more: View = {}): View => ({
  nowMs,
  project: 'p',
  tasks: Array.from({ length: tasks }, (_, i) => ({ id: `T-${i + 1}`, title: `task ${i + 1}`, stage: 'todo', text: 'x'.repeat(200) })),
  next: [{ id: 'T-1', title: 'task 1' }],
  needs: [],
  lanes: [{ name: 'a' }],
  ...more,
})
const viewOf = (v: View) => ({ kind: 'webview', message: { type: 'view', view: v } }) as unknown as WebEvent
const messagesOf = (tab: { events: Event[] }, from = 0) => tab.events.slice(from).filter(e => e.event === 'message' && /^view/.test(String(e.data.type))).map(e => e.data)

test('T-2032: a stream tab gets the view whole once, then only the top-level keys that changed (tasks by id); the same view again sends nothing', async () => {
  const { front, base, post, emit } = await fake()
  const a = await stream(base, front.token, 'a')
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  const v1 = boardView(1, 500)
  emit(viewOf(v1))
  await a.waitFor(e => e.data.type === 'view')
  const v2 = { ...v1, nowMs: 2 }
  emit(viewOf(v2))
  await a.waitFor(e => e.data.type === 'view-patch')
  // serve's answer to a ready, the very same view: no tab is sent it again
  emit(viewOf({ ...v2 }))
  const tasks = (v1.tasks as View[]).slice()
  tasks[7] = { ...tasks[7], stage: 'doing' }
  tasks.push({ id: 'T-501', title: 'new' })
  const v3: View = { ...v2, tasks, needs: [{ text: 'a key' }] }
  delete v3.lanes
  emit(viewOf(v3))
  await a.waitFor(e => e.data.type === 'view-patch' && e.data.vn === 3)
  await pause(50)
  expect(messagesOf(a)).toEqual([
    { type: 'view', view: v1, vn: 1 },
    { type: 'view-patch', base: 1, vn: 2, set: { nowMs: 2 }, del: [] },
    {
      type: 'view-patch',
      base: 2,
      vn: 3,
      set: { needs: [{ text: 'a key' }] },
      del: ['lanes'],
      items: { tasks: { ids: tasks.map(t => String(t.id)), set: { 'T-8': tasks[7], 'T-501': tasks[500] } } },
    },
  ])
  // what goes out for a change in one key is a small part of the whole
  const sizes = messagesOf(a).map(m => JSON.stringify(m).length)
  expect(sizes[1]! * 100 < sizes[0]!).toBe(true)
  await a.stop()
})

test('T-2032: a new tab and a reconnect get the view whole; a tab on the old view goes on getting patches', async () => {
  const { front, base, post, emit } = await fake()
  const a = await stream(base, front.token, 'a')
  emit(viewOf(boardView(1)))
  emit(viewOf(boardView(2)))
  await a.waitFor(e => e.data.type === 'view-patch')
  // a new tab: whole, before and after its ready
  const b = await stream(base, front.token, 'b')
  expect((await post('b', { type: 'ready' })).status).toBe(204)
  await b.waitFor(e => e.data.type === 'view')
  emit(viewOf(boardView(3)))
  await b.waitFor(e => e.data.type === 'view-patch')
  const c = await stream(base, front.token, 'c')
  emit(viewOf(boardView(4)))
  await c.waitFor(e => e.data.type === 'view')
  // a: reconnected (a new stream for the same tab): whole again on its ready, then patches from there
  await a.stop()
  const again = await stream(base, front.token, 'a')
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  await again.waitFor(e => e.data.type === 'view')
  emit(viewOf(boardView(5)))
  await again.waitFor(e => e.data.type === 'view-patch')
  await pause(50)
  expect(messagesOf(b)).toEqual([
    { type: 'view', view: boardView(2), vn: 2 },
    { type: 'view-patch', base: 2, vn: 3, set: { nowMs: 3 }, del: [] },
    { type: 'view-patch', base: 3, vn: 4, set: { nowMs: 4 }, del: [] },
    { type: 'view-patch', base: 4, vn: 5, set: { nowMs: 5 }, del: [] },
  ])
  expect(messagesOf(c)).toEqual([
    { type: 'view', view: boardView(4), vn: 4 },
    { type: 'view-patch', base: 4, vn: 5, set: { nowMs: 5 }, del: [] },
  ])
  expect(messagesOf(again)).toEqual([
    { type: 'view', view: boardView(4), vn: 4 },
    { type: 'view-patch', base: 4, vn: 5, set: { nowMs: 5 }, del: [] },
  ])
  // a ready on a stream that holds the view gets it whole again
  const seen = again.events.length
  expect((await post('a', { type: 'ready' })).status).toBe(204)
  await again.waitFor(e => e.data.type === 'view' && again.events.indexOf(e) >= seen)
  expect(messagesOf(again, seen)).toEqual([{ type: 'view', view: boardView(5), vn: 5 }])
  for (const t of [b, c, again]) await t.stop()
})

test('T-2032: on /poll the first answer and a gap have the view whole, a tab a view behind gets a patch, and a ready after a patch the view whole', async () => {
  const { front, base, post, emit } = await fake()
  emit(viewOf(boardView(1)))
  const first = (await pollOnce(base, front.token, 'p').answer).body!
  expect(first.messages.map(m => m.data)).toEqual([{ type: 'view', view: boardView(1), vn: 1 }])
  // its ready (the page posts one after the first answer) adds no second view
  const afterReady = pollOnce(base, front.token, 'p', first.seq)
  await pause(30)
  expect((await post('p', { type: 'ready' })).status).toBe(204)
  const ready = (await afterReady.answer).body!
  expect(ready.messages.map(m => m.data.type)).toEqual(['engine'])
  // two views while it was away: one patch, from the view it holds to the newest
  emit(viewOf(boardView(2)))
  emit(viewOf(boardView(3, 4)))
  const next = (await pollOnce(base, front.token, 'p', ready.seq).answer).body!
  expect(next.messages.map(m => m.data)).toEqual([
    { type: 'view-patch', base: 1, vn: 3, set: { nowMs: 3 }, del: [], items: { tasks: { ids: ['T-1', 'T-2', 'T-3', 'T-4'], set: { 'T-4': (boardView(3, 4).tasks as View[])[3] } } } },
  ])
  // a page that asks again (its base did not match): the next answer has the view whole
  expect((await post('p', { type: 'ready' })).status).toBe(204)
  const whole = (await pollOnce(base, front.token, 'p', next.seq).answer).body!
  expect(whole.messages.map(m => m.data)).toEqual([{ type: 'view', view: boardView(3, 4), vn: 3 }, { type: 'engine', engine: { state: 'ready' } }])
  // a gap: whole
  for (let i = 0; i < 300; i++) emit({ kind: 'webview', message: { type: 'step', i } })
  emit(viewOf(boardView(4, 4)))
  const gap = (await pollOnce(base, front.token, 'p', whole.seq).answer).body!
  expect(gap.gap).toBe(true)
  expect(gap.messages.map(m => m.data)).toEqual([{ type: 'view', view: boardView(4, 4), vn: 4 }])
  // a poll that lost its answer asks from the seq before it: whole again, never a patch from a view it may not hold
  emit(viewOf(boardView(5, 4)))
  const lost = (await pollOnce(base, front.token, 'p', gap.seq).answer).body!
  expect(lost.messages.map(m => m.data.type)).toEqual(['view-patch'])
  const retry = (await pollOnce(base, front.token, 'p', gap.seq).answer).body!
  expect(retry.messages.map(m => m.data)).toEqual([{ type: 'view', view: boardView(5, 4), vn: 5 }])
})

test('T-2032: the page rebuilds each view from the patches, equal to the whole one, and tells the webview a plain view (stream and poll)', async () => {
  const page = await readFile(pageFile, 'utf8')
  const f = await fake({ page })
  const html = await (await fetch(`${f.base}/?token=${f.front.token}`)).text()
  const views: View[] = [boardView(1, 300), boardView(2, 300), boardView(2, 301, { lanes: [] }), boardView(3, 2, { more: { x: 1 } })]
  const noNext = boardView(4, 2)
  delete noNext.next
  views.push(noNext, { ...noNext, tasks: (noNext.tasks as View[]).slice().reverse() })

  // stream: what the real front sends, put into the page as its stream would
  const run = runPageScript(html)
  run.stream.onopen!()
  const tab = await stream(f.base, f.front.token, 'a')
  for (const v of views) {
    f.emit(viewOf(v))
    await tab.waitFor(e => e.data.vn === views.indexOf(v) + 1)
  }
  const sent = tab.events.filter(e => e.event === 'message')
  expect(sent.map(e => e.data.type)).toEqual(['view', 'view-patch', 'view-patch', 'view-patch', 'view-patch', 'view-patch'])
  for (const e of sent) run.stream.onmessage!({ data: JSON.stringify(e.data) })
  expect(run.told).toEqual(views.map(view => ({ type: 'view', view })))
  expect(run.posted).toEqual([])
  await tab.stop()

  // poll: the page's own polls, answered by the real front
  const polled = runPageScript(html, '?poll=1')
  const pump = async () => {
    const at = /after=(\d+)/.exec(polled.poll.url)
    const asked = pollOnce(f.base, f.front.token, 'p', at ? Number(at[1]) : undefined)
    await pause(20)
    for (const m of polled.posted.splice(0)) await f.post('p', m)
    polled.poll.answer((await asked.answer).body!)
    await settle()
  }
  await pump()
  for (const v of views.slice().reverse()) {
    f.emit(viewOf(v))
    await pump()
  }
  expect(polled.told.filter(m => (m as { type: string }).type === 'view')).toEqual(views.slice().reverse().map(view => ({ type: 'view', view })))
  expect(polled.posted).toEqual([])
})

test('T-2032: a patch for another view than the page holds makes it post ready (once) and drop the patch; the front then sends the view whole', async () => {
  const page = await readFile(pageFile, 'utf8')
  const f = await fake({ page })
  const html = await (await fetch(`${f.base}/?token=${f.front.token}`)).text()
  const run = runPageScript(html)
  run.stream.onopen!()
  const tab = await stream(f.base, f.front.token, 'a')
  f.emit(viewOf(boardView(1)))
  f.emit(viewOf(boardView(2)))
  f.emit(viewOf(boardView(3)))
  await tab.waitFor(e => e.data.vn === 3)
  const [whole, , patch3] = tab.events.filter(e => e.event === 'message').map(e => e.data)
  run.stream.onmessage!({ data: JSON.stringify(whole) })
  // the patch to 2 is lost: the one to 3 does not fit what the page holds
  run.stream.onmessage!({ data: JSON.stringify(patch3) })
  run.stream.onmessage!({ data: JSON.stringify(patch3) })
  expect(run.told).toEqual([{ type: 'view', view: boardView(1) }])
  expect(run.posted).toEqual([{ type: 'ready' }])
  // a patch before any whole view is the same
  const fresh = runPageScript(html)
  fresh.stream.onopen!()
  fresh.stream.onmessage!({ data: JSON.stringify(patch3) })
  expect([fresh.told, fresh.posted]).toEqual([[], [{ type: 'ready' }]])
  // the ready goes to the front, which answers with the view whole; the page tells it, and takes patches again
  const seen = tab.events.length
  expect((await f.post('a', run.posted[0])).status).toBe(204)
  const again = await tab.waitFor(e => e.data.type === 'view' && tab.events.indexOf(e) >= seen)
  run.stream.onmessage!({ data: JSON.stringify(again.data) })
  f.emit(viewOf(boardView(4)))
  const patch4 = await tab.waitFor(e => e.data.vn === 4)
  run.stream.onmessage!({ data: JSON.stringify(patch4.data) })
  expect(run.told).toEqual([1, 3, 4].map(n => ({ type: 'view', view: boardView(n) })))
  expect(run.posted).toEqual([{ type: 'ready' }])
  // and a later mismatch asks again
  run.stream.onmessage!({ data: JSON.stringify(patch3) })
  expect(run.posted).toEqual([{ type: 'ready' }, { type: 'ready' }])
  await tab.stop()
})

test('T-2045: a new notice in the engine notice file reaches the tabs listening then, with its line, needs you and set', async () => {
  const notified = join(await mkdtemp(join(tmpdir(), 'symcc-notice-')), 'notified.json')
  dirs.push(dirname(notified))
  const note = (n: Record<string, unknown>) => writeFile(notified, JSON.stringify(n) + '\n')
  // the notice already there when the board starts is old news: no tab gets it
  await note({ at: Date.now(), line: 'symcc: T-1 done', needs_you: false, notify: 'voice', set: 1 })
  const { front, base } = await fake({ notified })
  const tab = await stream(base, front.token, 'a')
  const { seq } = (await pollOnce(base, front.token, 'p').answer).body!
  const polled = pollOnce(base, front.token, 'p', seq)
  await pause(150)
  expect(tab.events.some(e => e.data.type === 'web-notice')).toBe(false)

  await note({ at: Date.now(), line: 'symcc: T-3 done', needs_you: false, notify: 'sound 4', set: 4 })
  const got = await tab.waitFor(e => e.data.type === 'web-notice')
  expect(got.data).toEqual({ type: 'web-notice', line: 'symcc: T-3 done', needsYou: false, notify: 'sound 4', set: 4 })
  expect((await polled.answer).body!.messages.map(m => m.data)).toEqual([got.data])

  // bad text, an older one and the same one again send nothing; the next good one still goes
  await writeFile(notified, '{not json')
  await pause(120)
  await note({ at: Date.now() - 60_000, line: 'symcc: T-4 done', needs_you: false, notify: 'voice', set: 1 })
  await pause(120)
  await note({ at: Date.now(), line: 'symcc: T-5 failed its tests', needs_you: true, notify: 'voice', set: 2 })
  const next = await tab.waitFor(e => e.data.type === 'web-notice' && e.data.line !== 'symcc: T-3 done')
  expect(next.data).toEqual({ type: 'web-notice', line: 'symcc: T-5 failed its tests', needsYou: true, notify: 'voice', set: 2 })
  await pause(120)
  expect(tab.events.filter(e => e.data.type === 'web-notice').length).toBe(2)

  // a tab that comes later does not get a notice sent before it came
  const late = await stream(base, front.token, 'b')
  await pause(150)
  expect(late.events.some(e => e.data.type === 'web-notice')).toBe(false)
  await tab.stop()
  await late.stop()
})

test('T-2045: noticeOf takes only a whole notice', () => {
  const good = { at: 5, line: 'symcc: T-3 done', needs_you: true, notify: 'sound 7', set: 7 }
  expect(noticeOf(JSON.stringify(good))).toEqual({ at: 5, message: { type: 'web-notice', line: 'symcc: T-3 done', needsYou: true, notify: 'sound 7', set: 7 } })
  expect(noticeOf(null)).toBe(undefined)
  expect(noticeOf('')).toBe(undefined)
  expect(noticeOf(JSON.stringify({ ...good, notify: 'off' }))).toBe(undefined)
  expect(noticeOf(JSON.stringify({ ...good, notify: 'sound 9' }))).toBe(undefined)
  expect(noticeOf(JSON.stringify({ ...good, needs_you: 'yes' }))).toBe(undefined)
  expect(noticeOf(JSON.stringify({ ...good, line: 'x'.repeat(5000) }))!.message.line.length).toBe(300)
  expect(noticeOf(JSON.stringify({ ...good, set: 99 }))!.message.set).toBe(1)
})

test('T-2077: show-text is drawn in the page as a read-only panel with Close (a diff coloured by line), never window.open or alert', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.stream.onopen!()
  const long = Array.from({ length: 5000 }, (_, i) => `line ${i} ${'x'.repeat(200)}`).join('\n')
  hostSays(run, { do: 'show-text', name: 'session T-7.md', language: 'markdown', content: long })
  const panel = run.body.find('web-text')!
  expect(panel.attrs.role).toBe('dialog')
  expect(panel.find('web-text-name')!.text).toBe('session T-7.md')
  expect(panel.find('web-text-body')!.text).toBe(long)
  // a second one takes the first one's place
  const diff = ['diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts', '@@ -1,2 +1,2 @@', ' same', '-old', '+new'].join('\n')
  hostSays(run, { do: 'show-text', name: 'x.ts', language: 'diff', content: diff })
  expect(run.body.children.filter(k => k.className === 'web-text').length).toBe(1)
  const body = run.body.find('web-text-body')!
  expect(body.className).toBe('web-text-body diff')
  expect(body.children.map(k => k.className)).toEqual(['', 'file', 'file', 'hunk', '', 'del', 'add'])
  expect(body.text).toBe(diff + '\n')
  // Close takes it away; the next one still opens
  run.body.find('web-text-close')!.on.click!()
  expect(run.body.find('web-text')).toBe(undefined)
  hostSays(run, { do: 'show-text', name: 'empty.md', language: 'markdown', content: '' })
  expect(run.body.find('web-text-name')!.text).toBe('empty.md')
  expect(run.popped).toEqual([])
})

test('T-2077: notify and the engine toast are one line at the bottom of the page (tap closes it, it goes by itself), no alert', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.stream.onopen!()
  hostSays(run, { do: 'toast', text: 'old tasks were not archived: disk full' })
  const lines = () => run.body.children.filter(k => k.className.startsWith('web-line'))
  expect(lines().map(l => [l.className, l.text, l.attrs.role])).toEqual([['web-line warning', 'old tasks were not archived: disk full', 'status']])
  // a newer one takes its place
  hostSays(run, { do: 'notify', level: 'info', text: 'The link from anywhere changed' })
  expect(lines().map(l => [l.className, l.text])).toEqual([['web-line', 'The link from anywhere changed']])
  lines()[0]!.on.click!()
  expect(lines()).toEqual([])
  hostSays(run, { do: 'notify', level: 'warning', text: 'Could not open a.md here (no editor).' })
  expect(lines().map(l => l.className)).toEqual(['web-line warning'])
  run.wait(10_000)
  expect(lines()).toEqual([])
  expect(run.popped).toEqual([])
})

test('T-2077: with no navigator.clipboard (http on a phone) copy uses a hidden textarea and execCommand, or shows the text to copy by hand', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const html = await (await fetch(`${own.base}/?token=${own.front.token}`)).text()
  const run = runPageScript(html)
  run.stream.onopen!()
  hostSays(run, { do: 'copy', text: 'T-7 Fix the thing' })
  expect(run.execs).toEqual([{ command: 'copy', text: 'T-7 Fix the thing' }])
  expect(run.body.children.filter(k => k.tag === 'textarea')).toEqual([])
  // the webview's own Copy buttons (navigator.clipboard.writeText) get the same fallback
  const clip = run.navigator.clipboard as { writeText: (t: string) => Promise<void> }
  await clip.writeText('/proj/.symcc/worktrees/T-7')
  expect(run.execs.at(-1)).toEqual({ command: 'copy', text: '/proj/.symcc/worktrees/T-7' })
  expect(run.body.find('web-text')).toBe(undefined)

  // a browser that copies nothing: the text is drawn selected, to copy by hand; writeText says it failed
  const refused = runPageScript(html, '', { execOk: false })
  refused.stream.onopen!()
  let failed = false
  await (refused.navigator.clipboard as { writeText: (t: string) => Promise<void> }).writeText('http://192.168.1.5:7700/?token=abc').catch(() => (failed = true))
  expect(failed).toBe(true)
  expect(refused.body.find('web-text-name')!.text).toBe('Copy this by hand')
  expect(refused.body.find('web-text-body')!.text).toBe('http://192.168.1.5:7700/?token=abc')

  // a clipboard that is there is used; one that refuses (no tap just before) falls back too
  const used: string[] = []
  const secure = runPageScript(html, '', { clipboard: { writeText: t => (used.push(t), Promise.resolve()) } })
  secure.stream.onopen!()
  hostSays(secure, { do: 'copy', text: 'a' })
  expect(used).toEqual(['a'])
  expect(secure.execs).toEqual([])
  const blocked = runPageScript(html, '', { clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) } })
  blocked.stream.onopen!()
  hostSays(blocked, { do: 'copy', text: 'b' })
  await pause(10)
  expect(blocked.execs).toEqual([{ command: 'copy', text: 'b' }])
  expect(run.popped.concat(refused.popped, secure.popped, blocked.popped)).toEqual([])
})

test('T-2126: the tab is titled "symcc | <project>" and the status gives "(N) symcc | <project>"; odd or blank names are safe', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page, project: 'api' })
  const html = await (await fetch(`${own.base}/?token=${own.front.token}`)).text()
  expect(html).toContain('<title>symcc | api</title>')
  const run = runPageScript(html)
  run.stream.onopen!()
  hostSays(run, { do: 'status', text: '$(bell-dot) symcc: 2 need you', tooltip: '', tone: 'warning', needs: 2 })
  expect(run.document.title).toBe('(2) symcc | api')
  hostSays(run, { do: 'status', text: 'symcc: 1 running', tooltip: '', needs: 0 })
  expect(run.document.title).toBe('symcc | api')

  // a name with HTML in it is escaped, never markup; a long one is kept whole; a blank one is "symcc"
  const odd = await fake({ page, project: 'a "b" <i>&c' })
  const oddHtml = await (await fetch(`${odd.base}/?token=${odd.front.token}`)).text()
  expect(oddHtml).toContain('<title>symcc | a &quot;b&quot; &lt;i&gt;&amp;c</title>')
  const oddRun = runPageScript(oddHtml)
  oddRun.stream.onopen!()
  hostSays(oddRun, { do: 'status', text: '', tooltip: '', needs: 12 })
  expect(oddRun.document.title).toBe('(12) symcc | a "b" <i>&c')
  // "$&", "$'" and "$`" are legal in folder names and are kept as they are, never read as replace patterns
  for (const name of ["my$&proj", "x$'y", 'x$`y', 'a$$b']) {
    const dollar = await fake({ page, project: name })
    const dollarHtml = await (await fetch(`${dollar.base}/?token=${dollar.front.token}`)).text()
    expect(dollarHtml).toContain(`<title>symcc | ${name.replace('&', '&amp;')}</title>`)
    const dollarRun = runPageScript(dollarHtml)
    dollarRun.stream.onopen!()
    hostSays(dollarRun, { do: 'status', text: '', tooltip: '', needs: 2 })
    expect(dollarRun.document.title).toBe(`(2) symcc | ${name}`)
  }
  const long = 'x'.repeat(200)
  const longOwn = await fake({ page, project: long })
  expect(await (await fetch(`${longOwn.base}/?token=${longOwn.front.token}`)).text()).toContain(`<title>symcc | ${long}</title>`)
  const blank = await fake({ page, project: ' ' })
  const blankRun = runPageScript(await (await fetch(`${blank.base}/?token=${blank.front.token}`)).text())
  blankRun.stream.onopen!()
  hostSays(blankRun, { do: 'status', text: '', tooltip: '', needs: 1 })
  expect(blankRun.document.title).toBe('(1) symcc')
})

test('T-2077: the status titles the tab "(N) symcc" from its needs, "symcc" at 0; the front tells a tab that comes later the last one', async () => {
  const page = await readFile(pageFile, 'utf8')
  const own = await fake({ page })
  const run = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  run.stream.onopen!()
  hostSays(run, { do: 'status', text: '$(bell-dot) symcc: 2 need you', tooltip: '', tone: 'warning', needs: 2 })
  expect(run.document.title).toBe('(2) symcc')
  hostSays(run, { do: 'status', text: '$(pulse) symcc: 1 running', tooltip: '', needs: 0 })
  expect(run.document.title).toBe('symcc')

  // the front sends status and toast to the tabs as host actions, and the last status again to a tab that is ready later
  const tab = await stream(own.base, own.front.token, 'a')
  own.emit({ kind: 'editor', action: { do: 'toast', text: 'could not remove leftover temp files' } })
  expect((await tab.waitFor(e => e.data.do === 'toast')).event).toBe('host')
  own.emit({ kind: 'editor', action: { do: 'status', text: 'symcc: 3 need you', tooltip: '', needs: 3 } })
  expect((await tab.waitFor(e => e.data.do === 'status')).event).toBe('host')
  const late = await stream(own.base, own.front.token, 'b')
  expect((await own.post('b', { type: 'ready' })).status).toBe(204)
  const got = await late.waitFor(e => e.data.do === 'status')
  expect([got.event, got.data.needs]).toEqual(['host', 3])
  await tab.stop()
  await late.stop()
})
