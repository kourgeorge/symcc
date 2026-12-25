// T-1985: the web board's front (web-front.ts) over a fake backend: what a tab posts reaches the backend's send, serve's
// events reach the page, and with two tabs each one gets only its own reply, provider-checked and session-data.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineState, ExtensionLine, ExtensionToWebview } from '../../vscode/contract'
import { FRONT_IDS, startWebFront, type WebEvent, type WebFront } from '../web-front'
import { BOUND_CLOSED, BOUND_SET } from '../web-words'

type WebResponse = {
  status: number
  text(): Promise<string>
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<WebResponse>
  TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream: boolean }): string }
}

const dirs: string[] = []
const fronts: WebFront[] = []
afterAll(async () => {
  for (const f of fronts) await f.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** A backend that keeps what it is sent and lets the test say what serve says. */
async function fake(more: { page?: string; bound?: { folder: string }; editorInfo?: () => ExtensionToWebview } = {}) {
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
    { page: more.page ?? '<html>{{NONCE}}</html>', webview, local: true, log: () => undefined, ...(more.bound ? { bound: more.bound } : {}) },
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
    const until = Date.now() + ms
    for (;;) {
      const e = events.find(fits)
      if (e) return e
      if (Date.now() > until) throw new Error(`no such event; got ${events.map(e => String(e.data.type)).join(', ')}`)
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

/** page.html's own script, run on fakes of the browser bits it uses: what it tells the webview, and its stream. */
function runPageScript(html: string) {
  const script = /<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(html)![1]!
  const told: unknown[] = []
  const posted: unknown[] = []
  const streams: { onopen?: () => void; onerror?: () => void; addEventListener: () => void }[] = []
  const body = /<body\b([^>]*)>/.exec(html)![1]!
  const dataset: Record<string, string> = {}
  for (const [, k, v] of body.matchAll(/data-([a-z]+)="([^"]*)"/g)) dataset[k!] = v!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  const win: Record<string, unknown> = { dispatchEvent: (e: { data: unknown }) => void told.push(e.data), matchMedia: () => ({ matches: false }) }
  const fakes = {
    window: win,
    document: { body: { dataset, classList: { add: () => undefined } } },
    location: { port: '1' },
    localStorage: { getItem: () => null, setItem: () => undefined },
    fetch: (_: string, init: { body: string }) => (posted.push(JSON.parse(init.body)), Promise.resolve()),
    EventSource: class {
      onopen?: () => void
      onerror?: () => void
      constructor() {
        streams.push(this as never)
      }
      addEventListener() {}
    },
    MessageEvent: class {
      data: unknown
      constructor(_: string, o: { data: unknown }) {
        this.data = o.data
      }
    },
  }
  new Function(...Object.keys(fakes), script)(...Object.values(fakes))
  return { told, posted, stream: streams[0]! }
}

test('T-1987: when its event stream drops, a bound page says VS Code closed (once), and asks for the board again when it is back', async () => {
  const page = await readFile(pageFile, 'utf8')
  const bound = await fake({ page, bound: { folder: 'proj' } })
  const run = runPageScript(await (await fetch(`${bound.base}/?token=${bound.front.token}`)).text())
  run.stream.onopen!()
  run.stream.onerror!()
  run.stream.onerror!()
  expect(run.told).toEqual([{ type: 'engine', engine: { state: 'stopped', text: BOUND_CLOSED } }])
  expect(BOUND_CLOSED).toBe('VS Code closed — this board was bound to its chat. Reopen VS Code, or start an own web board with /symcc-web.')
  // nothing taken over: no restart, no lead of its own; only the board asked for again once the stream is back
  run.stream.onopen!()
  expect(run.posted).toEqual([{ type: 'ready' }])

  // an own web board's page says nothing when its stream drops (EventSource retries, as before)
  const own = await fake({ page })
  const plain = runPageScript(await (await fetch(`${own.base}/?token=${own.front.token}`)).text())
  plain.stream.onopen!()
  plain.stream.onerror!()
  plain.stream.onopen!()
  expect(plain.told).toEqual([])
  expect(plain.posted).toEqual([])
})
