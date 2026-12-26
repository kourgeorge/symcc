// T-2031: the web front gzips the event stream, /poll's answers and the page when the browser asks for it (each event
// readable as soon as it is sent), and sends plain bytes as before when it does not.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import * as nodeHttp from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error: env.d.ts declares no node:zlib; the little used here is typed below
import * as nodeZlib from 'node:zlib'
import { startWebFront, type WebEvent, type WebFront } from '../web-front'

type Res = {
  statusCode?: number
  headers: Record<string, string | string[] | undefined>
  on(event: 'data', fn: (chunk: Uint8Array) => void): void
  on(event: 'end', fn: () => void): void
  destroy(): void
}
type GetOptions = { agent: false; host: string; port: number; path: string; headers: Record<string, string> }
const http = nodeHttp as unknown as { get(o: GetOptions, fn: (res: Res) => void): { on(event: 'error', fn: (e: Error) => void): void } }
const zlib = nodeZlib as { constants: { Z_SYNC_FLUSH: number }; gunzipSync(b: Uint8Array, o?: { finishFlush: number }): Uint8Array }
const { TextDecoder } = globalThis as unknown as { TextDecoder: new () => { decode(bytes: Uint8Array): string } }
const text = (b: Uint8Array) => new TextDecoder().decode(b)
const gunzip = (b: Uint8Array) => text(zlib.gunzipSync(b))
const concat = (chunks: Uint8Array[]) => {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.length
  }
  return all
}

const dirs: string[] = []
const fronts: WebFront[] = []
afterAll(async () => {
  for (const f of fronts) await f.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function fake(more: { beatMs?: number } = {}) {
  const webview = await mkdtemp(join(tmpdir(), 'symcc-gzip-'))
  dirs.push(webview)
  let on: (e: WebEvent) => void = () => undefined
  const front = await startWebFront(
    { state: () => ({ state: 'ready' }), send: () => undefined, onEvent: l => void (on = l) },
    { page: `<html>{{NONCE}} ${'page text '.repeat(500)}</html>`, webview, local: true, log: () => undefined, pollMs: 200, ...more },
  )
  fronts.push(front)
  return { front, emit: (e: WebEvent) => on(e) }
}

/** a GET with raw bytes kept: the response, and every byte received so far */
function open(front: WebFront, path: string, encoding?: string) {
  const chunks: Uint8Array[] = []
  return new Promise<{ res: Res; bytes: () => Uint8Array; ended: () => boolean }>((done, fail) => {
    let ended = false
    const req = http.get(
      { agent: false, host: '127.0.0.1', port: front.port, path: `${path}${path.includes('?') ? '&' : '?'}token=${front.token}`, headers: encoding ? { 'accept-encoding': encoding } : {} },
      res => {
        res.on('data', c => void chunks.push(c))
        res.on('end', () => void (ended = true))
        done({ res, bytes: () => concat(chunks), ended: () => ended })
      },
    )
    req.on('error', fail)
  })
}
const readAll = async (front: WebFront, path: string, encoding?: string) => {
  const got = await open(front, path, encoding)
  await new Promise<void>(done => (got.ended() ? done() : got.res.on('end', () => done())))
  return { res: got.res, bytes: got.bytes() }
}
/** what a gzip stream cut off mid-way says so far (a sync flush ends each event on a whole block) */
const gunzipSoFar = (b: Uint8Array) => text(zlib.gunzipSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }))
async function until(ok: () => boolean, ms = 2_000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise<void>(done => setTimeout(done, 10))
  }
}

test('T-2031: with Accept-Encoding: gzip, /events is gzipped and each event and beat is readable as soon as it is sent', async () => {
  const { front, emit } = await fake({ beatMs: 150 })
  const s = await open(front, '/events?client=a', 'gzip, deflate, br')
  expect(s.res.headers['content-encoding']).toBe('gzip')
  expect(s.res.headers['cache-control']).toContain('no-transform')
  expect(s.res.headers['x-accel-buffering']).toBe('no')
  await until(() => gunzipSoFar(s.bytes()).startsWith(': symcc\nretry: 1000\n\n'))
  const big = 'x'.repeat(400_000)
  emit({ kind: 'webview', message: { type: 'view', tasks: [big] } })
  await until(() => gunzipSoFar(s.bytes()).includes(`data: {"type":"view","tasks":["${big}"]}\n\n`))
  expect(s.bytes().length < 50_000).toBe(true)
  emit({ kind: 'webview', message: { type: 'chat', text: 'small' } })
  await until(() => gunzipSoFar(s.bytes()).includes('data: {"type":"chat","text":"small"}\n\n'))
  await until(() => gunzipSoFar(s.bytes()).includes('event: beat\ndata: {}\n\n'))
  expect(s.ended()).toBe(false)
  // a second stream for the same tab ends the first one cleanly, and the gzip comes out whole
  const again = await open(front, '/events?client=a', 'gzip')
  await until(() => s.ended())
  expect(gunzip(s.bytes())).toContain('"text":"small"')
  emit({ kind: 'webview', message: { type: 'chat', text: 'after' } })
  await until(() => gunzipSoFar(again.bytes()).includes('"text":"after"'))
  again.res.destroy()
  // a tab dropping its stream leaves the front working for the next one
  const next = await open(front, '/events?client=b', 'gzip')
  emit({ kind: 'webview', message: { type: 'chat', text: 'next' } })
  await until(() => gunzipSoFar(next.bytes()).includes('"text":"next"'))
  next.res.destroy()
})

test('T-2031: /poll and the page are gzipped when asked; q=0 or no Accept-Encoding gets plain bytes as before', async () => {
  const { front, emit } = await fake()
  emit({ kind: 'webview', message: { type: 'view', tasks: ['t'.repeat(10_000)] } })
  const poll = await readAll(front, '/poll?client=p', 'gzip')
  expect(poll.res.headers['content-encoding']).toBe('gzip')
  expect(JSON.parse(gunzip(poll.bytes)).messages[0].data.type).toBe('view')
  const page = await readAll(front, '/', 'br;q=1, gzip;q=0.5')
  expect(page.res.headers['content-encoding']).toBe('gzip')
  expect(gunzip(page.bytes)).toContain('page text page text')
  expect(String(page.res.headers['set-cookie'])).toContain('symcc_web_')

  for (const encoding of [undefined, 'gzip;q=0', 'identity']) {
    const plainPoll = await readAll(front, '/poll?client=q', encoding)
    expect(plainPoll.res.headers['content-encoding']).toBe(undefined)
    expect(JSON.parse(text(plainPoll.bytes)).messages[0].data.type).toBe('view')
    const plainPage = await readAll(front, '/', encoding)
    expect(plainPage.res.headers['content-encoding']).toBe(undefined)
    expect(text(plainPage.bytes).startsWith('<html>')).toBe(true)
    const s = await open(front, '/events?client=plain', encoding)
    expect(s.res.headers['content-encoding']).toBe(undefined)
    emit({ kind: 'webview', message: { type: 'chat', text: 'plain' } })
    await until(() => text(s.bytes()) === ': symcc\nretry: 1000\n\ndata: {"type":"chat","text":"plain"}\n\n')
    s.res.destroy()
  }
  // a short error answer is gzipped too, and still says what it did
  const empty = await readAll(front, '/poll?client=', 'gzip')
  expect(empty.res.statusCode).toBe(400)
  expect(empty.res.headers['content-encoding']).toBe('gzip')
  expect(gunzip(empty.bytes)).toBe('no client\n')
})
