// T-1986: "symcc: Open this chat on the web" (../../web/web-bind.ts): the web board served on the editor's own serve.
// The board's serve side (../board.ts) runs with a fake session, as in board.spec.ts, behind a fake engine that does what
// the extension's does (a line `webview` goes to board.fromWebview, `confirmed` to board.confirmed) and posts to the
// panel and to the bound board, as extension.ts does. A browser tab is a real SSE stream and POSTs.
import { afterAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { get as httpGet } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { openBoard, type BoardSession } from '../board'
import type { EditorAction, EngineState, ExtensionLine, Surface } from '../contract'
import type { ChatItem, PanelView, PanelWorktree, ToWebview } from '../protocol'
import { bindSlot, startWebBind, type WebBind } from '../../web/web-bind'
import { newWebLink } from '../../web/web-link'
import { until } from './fake-sdk'

type WebResponse = {
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<WebResponse>
  TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream: boolean }): string }
}

const dirs: string[] = []
const binds: WebBind[] = []
afterAll(async () => {
  for (const b of binds) await b.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

const view = (): PanelView =>
  ({ on: true, needs: [], lanes: [], counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 }, orgMem: { notes: [] }, dir: '.symcc' }) as unknown as PanelView

type Confirm = Extract<EditorAction, { do: 'confirm' }>

/** The editor's serve with a fake lead (each message gets one answer), its panel, and the board bound to it. */
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'symcc-bind-'))
  const webview = await mkdtemp(join(tmpdir(), 'symcc-bind-view-'))
  dirs.push(root, webview)
  await writeFile(join(webview, 'webview.js'), '')
  const dir = join(root, '.symcc', 'worktrees', 'T-1')
  const trees = [{ path: dir, where: '.symcc/worktrees/T-1', kind: 'task', branch: 'symcc/T-1', dirty: 2 } as PanelWorktree]
  const said: string[] = []
  const removed: string[] = []
  const confirmed: { id: number; ok: boolean }[] = []
  const panel: ToWebview[] = []
  /** the confirms VS Code's side showed, with the tabs' answer when they were asked too */
  const asked: { a: Confirm; browser?: Promise<boolean> }[] = []
  let bind: WebBind | undefined
  let b: ReturnType<typeof openBoard>
  const session = {
    lead: { configure: () => undefined, stop: async () => undefined, clear: async () => undefined, summarize: async () => '' },
    message: async (text: string) => {
      said.push(text)
      setTimeout(() => b.onLead({ type: 'answer', text: `Done: ${text}` }), 10)
      return { sent: 'started' }
    },
    slash: async () => [],
    models: async () => [],
    view,
    steps: () => ({}),
    worktrees: { list: async () => trees, diff: async () => '', remove: async (d: string) => (removed.push(d), `Removed ${d}.`), base: async () => '' },
  } as unknown as BoardSession
  b = openBoard({
    session: () => session,
    root,
    agents: 'cursor',
    choices: [],
    proxy: '',
    toWebview: (m: ToWebview, surface?: Surface) => {
      if (surface !== 'side') panel.push(m)
      bind?.webview(m, surface)
    },
    editor: a => {
      if (a.do !== 'confirm') return bind?.editor(a)
      asked.push({ a, ...(bind ? { browser: bind.confirm(a) } : {}) })
    },
  })
  const state: EngineState = { state: 'ready' }
  const engine = {
    state: () => state,
    send: (line: ExtensionLine) => {
      if (line.op === 'webview') return void b.fromWebview(line.message as never, line.surface)
      if (line.op === 'confirmed') {
        confirmed.push({ id: line.id, ok: line.ok })
        b.confirmed(line.id, line.ok)
      }
    },
  }
  await b.start()
  await b.fromWebview({ type: 'ready' }, 'panel')
  bind = await startWebBind({ root, page: '<html>{{NONCE}}</html>', webview, local: true, engine })
  binds.push(bind)
  const base = `http://127.0.0.1:${bind.port}`
  const post = (client: string, m: unknown) =>
    fetch(`${base}/post?token=${bind!.token}&client=${client}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  return { root, b, bind, base, post, said, removed, confirmed, panel, asked, dir, info: join(root, '.symcc', 'web.json') }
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
  return { events, stop: () => reader.cancel().catch(() => undefined) }
}

const chatOf = (ms: { type: string }[]) => {
  const last = ms.filter(m => m.type === 'chat').at(-1) as { items: ChatItem[] } | undefined
  return (last?.items ?? []).map(c => `${c.who}: ${c.text}`)
}
const tabChat = (t: { events: Event[] }) => chatOf(t.events.map(e => e.data as { type: string }))

test("T-1986: a message from a browser tab is the owner's in the panel's chat, gets exactly one lead answer, shown on both; a new tab gets the whole chat", async () => {
  const w = await world()
  const tab = await stream(w.base, w.bind.token, 'a')
  expect((await w.post('a', { type: 'ready' })).status).toBe(204)
  expect((await w.post('a', { type: 'send', id: 1, text: 'Add a CSV export' })).status).toBe(204)
  const both = ['owner: Add a CSV export', 'lead: Done: Add a CSV export']
  await until(() => chatOf(w.panel).join('\n') === both.join('\n'), 5000, "the panel's chat")
  await until(() => tabChat(tab).join('\n') === both.join('\n'), 5000, "the tab's chat")
  await new Promise<void>(done => setTimeout(done, 100))
  expect(w.said).toEqual(['Add a CSV export'])
  expect(chatOf(w.panel)).toEqual(both)
  // the tab's own reply, under its own id
  expect(tab.events.some(e => e.data.type === 'reply' && e.data.id === 1)).toBe(true)

  // a tab opened later gets the history (its ready: serve's whole state)
  const late = await stream(w.base, w.bind.token, 'b')
  await w.post('b', { type: 'ready' })
  await until(() => tabChat(late).join('\n') === both.join('\n'), 5000, "the late tab's chat")
  expect(w.said).toEqual(['Add a CSV export'])
  await tab.stop()
  await late.stop()
})

test('T-1986: a confirm answered in the browser is confirmed once; the VS Code side closes and its late answer is dropped; with no tab VS Code asks alone', async () => {
  const w = await world()
  // no tab: VS Code's side alone (the modal), the bound board takes no part
  const alone = w.b.fromWebview({ type: 'worktree', id: 3, path: w.dir, action: 'remove' }, 'panel')
  await until(() => w.asked.length === 1, 5000, 'the first confirm')
  expect(w.asked[0]!.browser).toBe(undefined)
  w.b.confirmed(w.asked[0]!.a.id, false)
  await alone

  const tab = await stream(w.base, w.bind.token, 'a')
  const other = await stream(w.base, w.bind.token, 'b')
  await until(() => w.bind.tabs() === 2, 5000, 'two tabs')
  const removing = w.b.fromWebview({ type: 'worktree', id: 4, path: w.dir, action: 'remove' }, 'panel')
  await until(() => w.asked.length === 2, 5000, 'the second confirm')
  const { a, browser } = w.asked[1]!
  expect(browser).toBeDefined()
  const isAsk = (e: Event) => e.event === 'host' && e.data.do === 'confirm'
  await until(() => tab.events.some(isAsk), 5000, "the tab's confirm")
  expect(tab.events.find(isAsk)!.data.id).toBe(a.id)
  expect((await w.post('a', { type: 'web-confirmed', id: a.id, ok: true })).status).toBe(204)
  expect(await browser!).toBe(true)
  await removing
  // the other tab and VS Code answer too late: nothing more reaches serve
  await w.post('b', { type: 'web-confirmed', id: a.id, ok: false })
  expect(w.bind.answer(a.id, false)).toBe(false)
  await new Promise<void>(done => setTimeout(done, 100))
  expect(w.confirmed).toEqual([{ id: a.id, ok: true }])
  expect(w.removed).toEqual([w.dir])

  // VS Code answers first: the tab's later answer is dropped
  const again = w.b.fromWebview({ type: 'worktree', id: 5, path: w.dir, action: 'remove' }, 'panel')
  await until(() => w.asked.length === 3, 5000, 'the third confirm')
  const third = w.asked[2]!.a
  expect(w.bind.answer(third.id, false)).toBe(true)
  await again
  await w.post('a', { type: 'web-confirmed', id: third.id, ok: true })
  await new Promise<void>(done => setTimeout(done, 100))
  expect(w.confirmed).toEqual([{ id: a.id, ok: true }, { id: third.id, ok: false }])
  expect(w.removed).toEqual([w.dir])
  await tab.stop()
  await other.stop()
})

test("T-1986: the bound board's web.json says bound with the editor's pid; closing it (the extension's dispose) closes the port and removes the file", async () => {
  const w = await world()
  const info = JSON.parse(await readFile(w.info, 'utf8')) as Record<string, unknown>
  expect(info.bound).toBe(true)
  expect(info.pid).toBe(process.pid)
  expect(info.port).toBe(w.bind.port)
  expect(info.urls).toEqual(w.bind.urls())
  // T-2184: web.json holds the token: only its owner may read it
  expect((await stat(w.info)).mode & 0o777).toBe(0o600)
  expect((await fetch(`${w.base}/?token=${w.bind.token}`)).status).toBe(200)
  await Promise.all([w.bind.close(), w.bind.close()])
  expect(await fetch(`${w.base}/?token=${w.bind.token}`).then(() => 'open', () => 'closed')).toBe('closed')
  expect(await readFile(w.info, 'utf8').then(() => 'there', () => 'gone')).toBe('gone')
  // a confirm after close is VS Code's alone
  expect(w.bind.confirm({ do: 'confirm', id: 99, text: 'Sure?', button: 'Yes' })).toBe(undefined)
})

test('T-1986: one web board per project: a second bind while one is bound by another window is refused; a stale file is replaced', async () => {
  const w = await world()
  await w.bind.close()
  // a live pid that is not this process: the test's parent (bun's runner) stands for another VS Code window
  const other = process.ppid
  await writeFile(w.info, JSON.stringify({ pid: other, started: 1, port: 1, root: w.root, urls: ['http://127.0.0.1:1/?token=x'], warning: '', bound: true }))
  const engine = { state: (): EngineState => ({ state: 'ready' }), send: () => undefined }
  const page = '<html></html>'
  const err = await startWebBind({ root: w.root, page, webview: w.root, local: true, engine }).then(() => undefined, (e: Error) => e.message)
  expect(err).toContain('another editor window')
  expect(JSON.parse(await readFile(w.info, 'utf8')).pid).toBe(other)
  // a file whose process is gone is taken over
  await writeFile(w.info, JSON.stringify({ pid: 2 ** 22 + 12345, started: 1, port: 1, root: w.root, urls: [], warning: '', bound: true }))
  const next = await startWebBind({ root: w.root, page, webview: w.root, local: true, engine })
  binds.push(next)
  expect(JSON.parse(await readFile(w.info, 'utf8')).port).toBe(next.port)
  await next.close()
})

const savedLink = async (root: string) => JSON.parse(await readFile(join(root, '.symcc', 'web-link.json'), 'utf8')) as { token?: string; port?: number }

test('T-2172: the bound board keeps its link from start to start (an editor restart): the same token and port, kept in .symcc/web-link.json', async () => {
  const w = await world()
  const { port, token } = w.bind
  expect(await savedLink(w.root)).toEqual({ token, port })
  await w.bind.close()
  const engine = { state: (): EngineState => ({ state: 'ready' }), send: () => undefined }
  const again = await startWebBind({ root: w.root, page: '<html></html>', webview: w.root, local: true, engine })
  binds.push(again)
  expect(again.port).toBe(port)
  expect(again.token).toBe(token)
  expect((await fetch(`http://127.0.0.1:${port}/?token=${token}`)).status).toBe(200)
  expect(await savedLink(w.root)).toEqual({ token, port })
  await again.close()
  // a port and token given win and aren't saved
  const given = await startWebBind({ root: w.root, page: '<html></html>', webview: w.root, local: true, engine, port: 0, token: 'c'.repeat(48) })
  binds.push(given)
  expect(given.token).toBe('c'.repeat(48))
  expect(await savedLink(w.root)).toEqual({ token, port })
  await given.close()
})

test('T-2172: a busy saved port gives the bound board a new one, saved, with the same token and a log line saying the link changed', async () => {
  const w = await world()
  const { port, token } = w.bind
  await w.bind.close()
  // the saved port held by another program
  const holder = createServer()
  await new Promise<void>((done, fail) => holder.once('error', fail).listen(port, '127.0.0.1', done))
  try {
    const lines: string[] = []
    const engine = { state: (): EngineState => ({ state: 'ready' }), send: () => undefined }
    const again = await startWebBind({ root: w.root, page: '<html></html>', webview: w.root, local: true, engine, log: l => void lines.push(l) })
    binds.push(again)
    expect(again.port === port).toBe(false)
    expect(again.token).toBe(token)
    expect(await savedLink(w.root)).toEqual({ token, port: again.port })
    expect(lines.some(l => l.includes(`port ${port}`) && l.includes('the link changed'))).toBe(true)
    await again.close()
  } finally {
    await new Promise<void>(done => holder.close(() => done()))
  }
})

const webJsonUrls = async (root: string) => (JSON.parse(await readFile(join(root, '.symcc', 'web.json'), 'utf8')) as { urls: string[] }).urls

test('T-2175: a bound board started with no token takes a token `serve-web --new-link` wrote within about a second: the old one is refused', async () => {
  const w = await world()
  const [old, port] = [w.bind.token, w.bind.port]
  const link = await newWebLink(w.root)
  expect(link.port).toBe(port)
  expect(link.token === old).toBe(false)
  const at = performance.now()
  await until(async () => (await fetch(`${w.base}/?token=${link.token}`)).status === 200, 3000, 'the new token taken')
  expect(performance.now() - at < 1500).toBe(true)
  expect((await fetch(`${w.base}/?token=${old}`)).status).toBe(403)
  expect([w.bind.token, w.bind.url]).toEqual([link.token!, `${w.base}/?token=${link.token}`])
  await until(async () => (await webJsonUrls(w.root))[0] === `${w.base}/?token=${link.token}`, 3000, "web.json's new link")
  expect(await savedLink(w.root)).toEqual({ token: link.token, port })
}, 30_000)

test("T-2175: New link on a bound board saves a new token (its port kept), tells the asking tab, and the old token is refused", async () => {
  const w = await world()
  const [old, port] = [w.bind.token, w.bind.port]
  const tab = await stream(w.base, old, 'tab1')
  expect((await w.post('tab1', { type: 'new-link', id: 1 })).status).toBe(204)
  await until(() => tab.events.some(e => e.data.type === 'reply' && e.data.id === 1), 5000, 'the reply')
  const reply = tab.events.find(e => e.data.type === 'reply' && e.data.id === 1)!.data
  expect(reply.ok).toBe(true)
  const next = String(reply.text).replace(`${w.base}/?token=`, '')
  expect(next === old).toBe(false)
  expect(await savedLink(w.root)).toEqual({ token: next, port })
  await until(() => w.bind.token === next, 5000, 'the new token taken')
  expect((await fetch(`${w.base}/?token=${old}`)).status).toBe(403)
  expect((await fetch(`${w.base}/?token=${next}`)).status).toBe(200)
  await until(async () => (await webJsonUrls(w.root))[0] === `${w.base}/?token=${next}`, 3000, "web.json's new link")
  await tab.stop()
  // the watch on web-link.json never brings the old token back
  await new Promise<void>(done => setTimeout(done, 1300))
  expect(w.bind.token).toBe(next)
}, 30_000)

/** A fake start for bindSlot: each call makes one server, after `ms`. */
function fakeStarts(ms = 30) {
  const servers: { urls: () => string[]; closed: number; close: () => Promise<void> }[] = []
  const start = async () => {
    const n = servers.length + 1
    const s = { urls: () => [`http://127.0.0.1:${4000 + n}/?token=t${n}`], closed: 0, close: async () => void s.closed++ }
    servers.push(s)
    await new Promise<void>(done => setTimeout(done, ms))
    return s
  }
  return { servers, start }
}

test('T-1992: two Opens at once start one web board; both get its links', async () => {
  const slot = bindSlot<ReturnType<typeof fakeStarts>['servers'][number]>()
  const f = fakeStarts()
  let calls = 0
  const start = () => (calls++, f.start())
  const [a, b] = await Promise.all([slot.bind(start), slot.bind(start)])
  expect(calls).toBe(1)
  expect(f.servers.length).toBe(1)
  expect(a?.web.urls()).toEqual(f.servers[0]!.urls())
  expect(b?.web.urls()).toEqual(f.servers[0]!.urls())
  expect(a?.fresh).toBe(true)
  expect(b?.fresh).toBe(false)
  expect(slot.current()).toBe(f.servers[0])
  // once bound, Open shows the same board again
  expect((await slot.bind(start))?.web).toBe(f.servers[0])
  expect(calls).toBe(1)
})

test('T-1992: Stop during a start waits for it, closes what it started and leaves nothing bound; the next Open starts anew', async () => {
  const slot = bindSlot<ReturnType<typeof fakeStarts>['servers'][number]>()
  const f = fakeStarts()
  const opening = slot.bind(f.start)
  const stopped = await slot.stop()
  expect(stopped).toBe(true)
  expect(f.servers.length).toBe(1)
  expect(f.servers[0]!.closed).toBe(1)
  expect(slot.current()).toBe(undefined)
  expect(await opening).toBe(undefined)
  expect(await slot.stop()).toBe(false)
  // a start that fails, then one that works
  const err = await slot.bind(async () => Promise.reject(new Error('no port'))).then(() => '', (e: Error) => e.message)
  expect(err).toBe('no port')
  const next = await slot.bind(f.start)
  expect(next?.fresh).toBe(true)
  expect(slot.current()).toBe(f.servers[1])
  expect(await slot.stop()).toBe(true)
  expect(f.servers[1]!.closed).toBe(1)
  expect(slot.current()).toBe(undefined)
})

test("T-2005: /report-page on the bound board serves a report's formatted page from .symcc/reports, as /symcc-web does; nothing else", async () => {
  const w = await world()
  await mkdir(join(w.root, '.symcc', 'reports'), { recursive: true })
  await writeFile(join(w.root, '.symcc', 'reports', 'T-7-try-2.html'), '<!doctype html><html><body>The answer</body></html>\n')
  await writeFile(join(w.root, '.symcc', 'reports', 'T-7-try-2.md'), '# The answer\n')
  await writeFile(join(w.root, 'page.html'), 'not a report')
  const outside = join(dirname(w.root), `outside-${w.bind.port}.html`)
  await writeFile(outside, 'secret')
  const page = (file: string, token = w.bind.token) => fetch(`${w.base}/report-page?token=${token}&file=${encodeURIComponent(file)}`)
  try {
    const ok = await page(join(w.root, '.symcc', 'reports', 'T-7-try-2.html'))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(ok.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await ok.text()).toContain('The answer')
    expect((await page('.symcc/reports/T-7-try-2.html')).status).toBe(200)
    for (const file of ['.symcc/reports/T-7-try-2.md', 'page.html', outside, '.symcc/reports/gone.html', '.symcc/reports/%2e%2e/%2e%2e/page.html', ''])
      expect([file, (await page(file)).status]).toEqual([file, 404])
    expect((await page('.symcc/reports/T-7-try-2.html', 'nope')).status).toBe(403)
    expect((await page('.symcc/reports/T-7-try-2.html')).status).toBe(200)
  } finally {
    await rm(outside, { force: true })
  }
})

test('T-2049: the bound board tells each time a tab connects or leaves (for the Settings part), and since when it is on', async () => {
  const root = await mkdtemp(join(tmpdir(), 'symcc-bind-tabs-'))
  const webview = await mkdtemp(join(tmpdir(), 'symcc-bind-tabs-view-'))
  dirs.push(root, webview)
  await writeFile(join(webview, 'webview.js'), '')
  /** the tab count at each time the board told */
  const seen: number[] = []
  let bind: WebBind | undefined
  const before = Date.now()
  bind = await startWebBind({
    root,
    page: '<html>{{NONCE}}</html>',
    webview,
    local: true,
    engine: { state: () => ({ state: 'ready' }), send: () => undefined },
    changed: () => void seen.push(bind?.tabs() ?? -1),
  })
  binds.push(bind)
  expect(bind.since >= before && bind.since <= Date.now()).toBe(true)
  const base = `http://127.0.0.1:${bind.port}`
  expect(seen).toEqual([])
  const told = (n: number, what: string) => until(() => seen.length >= n, 10_000, what).then(() => expect(seen.slice(0, n)).toEqual([1, 2, 1, 0].slice(0, n)))
  /** a browser tab's event stream that really closes its connection when it leaves, as closing a tab does */
  const open = (client: string) => {
    const req = httpGet(`${base}/events?token=${bind!.token}&client=${client}`, res => res.resume())
    req.on('error', () => undefined)
    return { stop: () => void req.destroy() }
  }
  const tab = open('a')
  await told(1, 'told of the first tab')
  const other = open('b')
  await told(2, 'told of the second tab')
  tab.stop()
  await told(3, 'told the first tab left')
  other.stop()
  await told(4, 'told the last tab left')
  expect(seen).toEqual([1, 2, 1, 0])
  expect(bind.tabs()).toBe(0)
}, 60_000)
