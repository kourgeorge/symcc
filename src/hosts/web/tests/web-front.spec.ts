// T-1985: the web board's front (web-front.ts) over a fake backend: what a tab posts reaches the backend's send, serve's
// events reach the page, and with two tabs each one gets only its own reply, provider-checked and session-data.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EngineState, ExtensionLine } from '../../vscode/contract'
import { FRONT_IDS, startWebFront, type WebEvent, type WebFront } from '../web-front'

type WebResponse = {
  status: number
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
async function fake() {
  const webview = await mkdtemp(join(tmpdir(), 'symcc-front-'))
  dirs.push(webview)
  await writeFile(join(webview, 'webview.js'), '')
  const sent: ExtensionLine[] = []
  let on: (e: WebEvent) => void = () => undefined
  const state: EngineState = { state: 'ready' }
  const front = await startWebFront(
    { state: () => state, send: line => void sent.push(line), onEvent: l => void (on = l) },
    { page: '<html>{{NONCE}}</html>', webview, local: true, log: () => undefined },
  )
  fronts.push(front)
  const base = `http://127.0.0.1:${front.port}`
  const post = (client: string, m: unknown) =>
    fetch(`${base}/post?token=${front.token}&client=${client}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  return { front, base, sent, post, emit: (e: WebEvent) => on(e) }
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
