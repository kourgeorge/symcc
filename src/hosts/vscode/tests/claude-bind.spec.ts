// T-2067: /symcc-web bind in Claude Code (../claude-bind.ts): the helper serves the web board whose chat is a Claude Code
// session's log and whose board is the view its engine writes; the page's asks go to the engine through files. Here the
// engine is a fake loop over <dir>/in and <dir>/out (src/engine/app/chat-bind.ts does it for real, see
// src/tests/web-bind-claude.test.ts); a browser tab is a real SSE stream and POSTs.
import { afterAll, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { appendFile, chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startClaudeBind, type ClaudeBind } from '../claude-bind'
import type { ChatItem } from '../protocol'
import { boundBadge, boundClosed, notInClaude } from '../../web/web-words'
import { until } from './fake-sdk'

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
const binds: ClaudeBind[] = []
const kids: { kill(): unknown }[] = []
afterAll(async () => {
  for (const b of binds) await b.close()
  for (const k of kids) k.kill()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

const line = (o: Record<string, unknown>) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`
const owner = (text: string, uuid: string) => line({ type: 'user', uuid, turnOrigin: 'human', message: { role: 'user', content: text } })
const lead = (text: string, uuid: string) => line({ type: 'assistant', uuid, message: { role: 'assistant', content: [{ type: 'text', text }] } })

/** A Claude Code process stand-in, the board's owner */
function claudeProcess() {
  const c = spawn('sleep', ['60'])
  kids.push(c)
  return c
}

async function world(o: { answer?: (ask: Record<string, unknown>) => Record<string, unknown> } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'symcc-cbind-'))
  const webview = await mkdtemp(join(tmpdir(), 'symcc-cbind-view-'))
  dirs.push(root, webview)
  await writeFile(join(webview, 'webview.js'), '')
  const dir = join(root, '.symcc', 'web-bind')
  await mkdir(dir, { recursive: true })
  const chatLog = join(root, 'session.jsonl')
  await writeFile(chatLog, owner('What runs now?', 'u1') + lead('Nothing runs.', 'a1'))
  await writeFile(join(dir, 'view.json'), JSON.stringify({ root, name: 'symcc', dir: '.symcc', view: { tasks: [], working: [], scouts: [], mode: 'auto' } }))
  const claude = claudeProcess()
  // the engine: takes each ask once, answers it
  const asks: Record<string, unknown>[] = []
  const answer = o.answer ?? (() => ({ ok: true, text: '' }))
  let on = true
  void (async () => {
    while (on) {
      for (const f of await readdir(join(dir, 'in')).catch(() => [] as string[])) {
        if (!/^\d+\.json$/.test(f)) continue
        const a = JSON.parse(await readFile(join(dir, 'in', f), 'utf8')) as Record<string, unknown>
        await rm(join(dir, 'in', f))
        asks.push(a)
        await writeFile(join(dir, 'out', f), JSON.stringify(answer(a)))
      }
      await new Promise<void>(done => setTimeout(done, 30))
    }
  })()
  const b = await startClaudeBind({ root, dir, chatLog, page: '<html><body>{{NONCE}}</body></html>', webview, local: true, owner: claude.pid!, ownerCheckMs: 100, pollMs: 50, log: () => undefined })
  binds.push(b)
  const base = `http://127.0.0.1:${b.web.port}`
  const post = (client: string, m: unknown) =>
    fetch(`${base}/post?token=${b.web.token}&client=${client}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  return { root, dir, chatLog, b, base, post, asks, claude, info: join(root, '.symcc', 'web.json'), end: () => void (on = false) }
}

type Event = { event: string; data: Record<string, unknown> }
async function stream(base: string, token: string, client: string) {
  const res = await fetch(`${base}/events?token=${token}&client=${client}`)
  expect(res.status).toBe(200)
  const events: Event[] = []
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let ended = false
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
      if (done) return void (ended = true)
      buffer += decoder.decode(value, { stream: true })
      let at: number
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        let event = 'message'
        let data = ''
        for (const l of block.split('\n')) {
          if (l.startsWith('event: ')) event = l.slice(7)
          else if (l.startsWith('data: ')) data += l.slice(6)
        }
        if (data) events.push({ event, data: JSON.parse(data) as Record<string, unknown> })
      }
    }
  })()
  return { events, ended: () => ended }
}
const chatOf = (t: { events: Event[] }) => {
  const last = t.events.map(e => e.data).filter(m => m.type === 'chat').at(-1) as { items: ChatItem[] } | undefined
  return (last?.items ?? []).map(c => `${c.who}: ${c.text}`)
}
const replyOf = (t: { events: Event[] }, id: number) => t.events.map(e => e.data).find(m => m.type === 'reply' && m.id === id) as { ok: boolean; text: string } | undefined

test('T-2067: bind starts a front bound to Claude Code: its page says so, web.json is bound with the helper pid and Claude Code as owner', async () => {
  const w = await world()
  const res = await fetch(`${w.b.web.url}`)
  const html = await res.text()
  expect(html).toContain('data-bound-client="claude"')
  expect(html).toContain(`data-closed="${boundClosed('claude')}"`)
  expect(boundBadge('proj', 'claude')).toBe('Bound to Claude Code · proj — the same chat as the terminal')
  const info = JSON.parse(await readFile(w.info, 'utf8')) as Record<string, unknown>
  expect(info.bound).toBe(true)
  expect(info.client).toBe('claude')
  expect(info.pid).toBe(process.pid)
  expect(info.owner).toBe(w.claude.pid)
  w.end()
})

test("T-2067: a tab gets the session's chat and the engine's board; a new log line reaches it live", async () => {
  const w = await world()
  const tab = await stream(w.base, w.b.web.token, 'a')
  expect((await w.post('a', { type: 'ready' })).status).toBe(204)
  await until(() => chatOf(tab).join('\n') === 'owner: What runs now?\nlead: Nothing runs.', 5000, 'the history')
  await until(() => tab.events.some(e => e.data.type === 'view'), 5000, 'the board')
  expect(tab.events.some(e => e.data.type === 'engine' && (e.data.engine as { state: string }).state === 'ready')).toBe(true)
  await appendFile(w.chatLog, owner('From the web board: Add a CSV export', 'u2') + lead('Added T-9.', 'a2'))
  await until(() => chatOf(tab).at(-1) === 'lead: Added T-9.', 5000, 'the new line')
  expect(chatOf(tab).slice(-2)).toEqual(['owner: Add a CSV export', 'lead: Added T-9.'])
  w.end()
})

test('T-2067: a message from the page reaches the engine exactly once, as the owner saying it; its answer is the reply', async () => {
  const w = await world({ answer: a => (a.text === 'drop me' ? { ok: false, text: "Claude Code didn't take the message: a hook said no" } : { ok: true, text: '' }) })
  const tab = await stream(w.base, w.b.web.token, 'a')
  await w.post('a', { type: 'ready' })
  await w.post('a', { type: 'send', id: 1, text: 'Add a CSV export' })
  await until(() => !!replyOf(tab, 1), 5000, 'the reply')
  expect(replyOf(tab, 1)!.ok).toBe(true)
  await new Promise<void>(done => setTimeout(done, 300))
  expect(w.asks).toEqual([{ kind: 'say', text: 'Add a CSV export' }])
  await w.post('a', { type: 'send', id: 2, text: 'drop me' })
  await until(() => !!replyOf(tab, 2), 5000, 'the refusal')
  expect(replyOf(tab, 2)).toMatchObject({ ok: false, text: "Claude Code didn't take the message: a hook said no" })
  // a task action and an answer go as the engine's commands
  await w.post('a', { type: 'act', id: 3, task: 'T-4', action: 'approve' })
  await w.post('a', { type: 'answer', id: 4, need: 'T-5', text: 'yes' })
  await until(() => !!replyOf(tab, 3) && !!replyOf(tab, 4), 5000, 'the answers')
  expect(w.asks.slice(2)).toEqual([{ kind: 'command', name: 'symcc-task', args: 'T-4 approve' }, { kind: 'answer', id: 'T-5', text: 'yes' }])
  w.end()
})

test("T-2067: the chat's commands that steer an editor's lead and the settings are refused; nothing reaches the engine", async () => {
  const w = await world()
  const tab = await stream(w.base, w.b.web.token, 'a')
  await w.post('a', { type: 'ready' })
  let id = 0
  for (const c of ['model', 'plan', 'agent', 'stop', 'clear', 'summarize']) await w.post('a', { type: 'send', id: ++id, text: `/${c}` })
  await w.post('a', { type: 'summarize', id: ++id })
  await w.post('a', { type: 'chat-clear', id: ++id })
  await w.post('a', { type: 'setting', id: ++id, name: 'max_parallel', value: '3' })
  await w.post('a', { type: 'lead-stop' })
  await w.post('a', { type: 'lead-set', settings: { mode: 'plan' } })
  await until(() => !!replyOf(tab, id), 5000, 'the refusals')
  for (let i = 1; i <= 6; i++) expect(replyOf(tab, i)).toMatchObject({ ok: false, text: notInClaude(`/${['model', 'plan', 'agent', 'stop', 'clear', 'summarize'][i - 1]}`) })
  expect(replyOf(tab, 7)).toMatchObject({ ok: false, text: notInClaude('/summarize') })
  expect(replyOf(tab, 8)).toMatchObject({ ok: false, text: notInClaude('/clear') })
  expect(replyOf(tab, 9)!.ok).toBe(false)
  expect(replyOf(tab, 9)!.text).toContain('set in Claude Code')
  await new Promise<void>(done => setTimeout(done, 200))
  expect(w.asks).toEqual([])
  w.end()
})

test("T-2168: a scout's Pause/Resume and settings rows go to Claude Code as /symcc-scout; a field it doesn't take is refused with its own line", async () => {
  const w = await world()
  const tab = await stream(w.base, w.b.web.token, 'a')
  await w.post('a', { type: 'ready' })
  const sent: [Record<string, unknown>, string][] = [
    [{ field: 'pause' }, 'bugs pause'],
    [{ field: 'resume' }, 'bugs resume'],
    [{ field: 'every', value: '30' }, 'bugs every 30'],
    [{ field: 'reset' }, 'bugs reset'],
    [{ field: 'cron', value: '0 9 * * 1-5' }, 'bugs cron 0 9 * * 1-5'],
    [{ field: 'cron', value: '' }, 'bugs cron none'],
    [{ field: 'model', value: ' sonnet ' }, 'bugs model sonnet'],
    [{ field: 'agents', value: '' }, 'bugs agents none'],
    [{ field: 'projects', value: 'api, web' }, 'bugs projects api, web'],
  ]
  let id = 0
  for (const [m] of sent) await w.post('a', { type: 'scout-set', id: ++id, name: 'bugs', ...m })
  await until(() => sent.every((_, i) => !!replyOf(tab, i + 1)), 5000, 'the answers')
  await w.post('a', { type: 'scout-set', id: ++id, name: 'bugs', field: 'color', value: 'red' })
  await until(() => !!replyOf(tab, id), 5000, 'the refusal')
  expect(replyOf(tab, id)).toMatchObject({ ok: false, text: "A scout's color can't be set from this board: change it in Claude Code with /symcc-scout bugs every|cron|agents|model|projects|prompt …, or in its file (.symcc/scouts/bugs.md)." })
  expect(replyOf(tab, id)!.text).not.toContain('settings')
  for (let i = 1; i < id; i++) expect(replyOf(tab, i)!.ok).toBe(true)
  // the fake engine reads its in/ folder in name order, not the order sent
  const args = (xs: Record<string, unknown>[]) => xs.map(a => `${a.kind} ${a.name} ${a.args}`).sort()
  expect(args(w.asks)).toEqual(args(sent.map(([, a]) => ({ kind: 'command', name: 'symcc-scout', args: a }))))
  w.end()
})

test('T-2067: when Claude Code ends, the board stops (the page then shows its closed notice) and web.json is gone', async () => {
  const w = await world()
  const tab = await stream(w.base, w.b.web.token, 'a')
  w.claude.kill()
  await w.b.closed
  await until(() => tab.ended(), 5000, 'the stream to end')
  expect(await readFile(w.info, 'utf8').catch(() => null)).toBe(null)
  w.end()
})

test('T-2187: --background writes its log (it holds the board URLs with their token) so only its owner may read it, also over an older readable one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'symcc-cbind-bg-'))
  dirs.push(root)
  const dir = join(root, '.symcc', 'web-bind')
  await mkdir(dir, { recursive: true })
  const chatLog = join(root, 'session.jsonl')
  await writeFile(chatLog, owner('Hi', 'u1'))
  const log = join(root, '.symcc', 'web.log')
  await writeFile(log, 'old\n', { mode: 0o644 })
  await chmod(log, 0o644)
  const claude = claudeProcess()
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'claude-bind.ts')
  const bg = spawn(process.execPath, [script, '--background', '--local', '--root', root, '--dir', dir, '--chat-log', chatLog, '--owner-pid', String(claude.pid)])
  kids.push(bg)
  await new Promise<void>(done => bg.on('exit', () => done()))
  const info = JSON.parse(await readFile(join(root, '.symcc', 'web.json'), 'utf8').catch(() => '{}')) as { pid?: number }
  try {
    expect((await stat(log)).mode & 0o777).toBe(0o600)
  } finally {
    if (info.pid)
      try {
        process.kill(info.pid, 'SIGTERM')
      } catch {}
  }
}, 60_000)
