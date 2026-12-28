// T-1999: "Open formatted" on the web board. A browser tab (../../web/web-front.ts) asks the real engine, through the board's serve
// side (../board.ts) and a real session (../session.ts), for `symcc-task T-n report N`: the engine
// writes the page but opens nothing on this machine (the tab opens its own, maybe on a phone), and its reply has no
// "opened in your browser". The editor's own webview asks the same and the engine still opens it.
import { afterAll, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { openBoard } from '../board'
import type { EngineState, ExtensionLine } from '../contract'
import type { ToWebview } from '../protocol'
import { CURSOR_FEATURES, openCursorSession, type CursorSession } from '../session'
import { fakeSdk } from './fake-sdk'
import { load, locked, saveBoard } from '../../../engine/app/store'
import { reportPageIn, startWebFront, type WebEvent, type WebFront } from '../../web/web-front'

type WebResponse = {
  status: number
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null
}
const { fetch, TextDecoder } = globalThis as unknown as {
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<WebResponse>
  TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream: boolean }): string }
}

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

const dirs: string[] = []
const fronts: WebFront[] = []
const sessions: CursorSession[] = []
afterAll(async () => {
  for (const f of fronts) await f.close()
  for (const s of sessions) await s.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** Whether `argv` opens a file in the browser (stats-html.ts openCommands: open, xdg-open, cmd /c start). */
const opensBrowser = (argv: readonly string[]) => argv[0] === 'open' || argv[0] === 'xdg-open' || (argv[0] === 'cmd' && argv.includes('start'))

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
  const waitFor = async (fits: (e: Event) => boolean, ms = 20_000): Promise<Event> => {
    const until = Date.now() + ms
    for (;;) {
      const e = events.find(fits)
      if (e) return e
      if (Date.now() > until) throw new Error(`no such event; got ${events.map(e => String(e.data.type)).join(', ')}`)
      await pause(20)
    }
  }
  return { events, waitFor, stop: () => reader.cancel().catch(() => undefined) }
}

test("T-1999: a web tab's \"Open formatted\" (and /symcc-task T-n report N typed in its chat) writes the page but opens nothing on the server's machine; the editor's own webview still opens it", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'symcc-report-open-'))
  const webview = await mkdtemp(join(tmpdir(), 'symcc-report-open-view-'))
  dirs.push(repo, webview)
  await writeFile(join(webview, 'webview.js'), '')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')

  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'report-open', features: CURSOR_FEATURES })
  sessions.push(s)
  // every command the engine runs; one that would open a browser is only noted (never run, so no tab pops up here)
  const opened: string[][] = []
  const run = s.host.run.bind(s.host)
  Object.assign(s.host, {
    run: async (argv: readonly string[], init?: Parameters<typeof run>[1]) => {
      if (opensBrowser(argv)) return (opened.push([...argv]), { exitCode: 0, stdout: '', stderr: '' })
      return run(argv, init)
    },
  })
  await s.command('symcc-init')
  await s.tool('add', { title: 'Report me', details: 'Done when: x.', why: 'a test', origin_by: 'owner' })
  await mkdir(join(repo, '.symcc', 'reports'), { recursive: true })
  for (const n of [1, 2]) await writeFile(join(repo, '.symcc', 'reports', `T-1-try-${n}.md`), `# Try ${n}\n\nUse postgres.\n`)
  await locked(s.host, async () => {
    const b = await load(s.host)
    const t = b.tasks.find(x => x.id === 'T-1')!
    t.runs = [1, 2].map(n => ({ started: t.created_at, ended: t.created_at, report: `.symcc/reports/T-1-try-${n}.md` })) as typeof t.runs
    await saveBoard(s.host, b)
  })

  // serve's board side, behind a backend that passes lines on as serve's main.ts does
  let on: (e: WebEvent) => void = () => undefined
  const panel: ToWebview[] = []
  const b = openBoard({
    session: () => s,
    root: repo,
    agents: 'cursor',
    choices: [],
    proxy: '',
    toWebview: m => {
      panel.push(m)
      on({ kind: 'webview', message: m })
    },
    editor: () => undefined,
  })
  await b.start()
  const state: EngineState = { state: 'ready' }
  const send = (line: ExtensionLine) => {
    if (line.op === 'webview') void b.fromWebview(line.message as never, line.surface, { web: line.web === true })
  }
  const front = await startWebFront({ state: () => state, send, onEvent: l => void (on = l) }, { page: '<html>{{NONCE}}</html>', webview, local: true, log: () => undefined })
  fronts.push(front)
  const base = `http://127.0.0.1:${front.port}`
  const post = (m: unknown) => fetch(`${base}/post?token=${front.token}&client=tab1`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  const tab = await stream(base, front.token, 'tab1')
  const replyOf = async (id: number) => (await tab.waitFor(e => e.data.type === 'reply' && e.data.id === id)).data as { ok: boolean; text: string }
  const page = (n: number) => `/.symcc/reports/T-1-try-${n}.html`

  // the tab's "Open formatted": the page is written and named first, nothing opens here, no "opened" note
  expect((await post({ type: 'command', id: 1, name: 'symcc-task', args: 'T-1 report 2' })).status).toBe(204)
  const one = await replyOf(1)
  expect(one.ok).toBe(true)
  expect(one.text.split('\n')[0]!.endsWith(page(2))).toBe(true)
  expect(one.text).not.toContain('opened in your browser')
  expect(one.text).not.toContain('open it in your browser')
  expect(opened).toEqual([])

  // the same typed into the tab's chat
  expect((await post({ type: 'send', id: 2, text: '/symcc-task T-1 report 1' })).status).toBe(204)
  const two = await replyOf(2)
  expect(two.text.split('\n')[0]!.endsWith(page(1))).toBe(true)
  expect(two.text).not.toContain('opened in your browser')
  expect(opened).toEqual([])

  // the editor's own webview (no web mark): the engine opens it on this machine, as before
  await b.fromWebview({ type: 'command', id: 3, name: 'symcc-task', args: 'T-1 report 2' }, 'panel')
  const editor = panel.find(m => m.type === 'reply' && m.id === 3) as { ok: boolean; text: string } | undefined
  expect(editor?.text).toContain('opened in your browser')
  expect(opened.length).toBe(1)
  expect(opened[0]!.at(-1)!.endsWith(page(2))).toBe(true)

  // and the tab's next ask still works, still opening nothing
  expect((await post({ type: 'command', id: 4, name: 'symcc-task', args: 'T-1 report 7' })).status).toBe(204)
  expect((await replyOf(4)).text).toContain('T-1 has no report of try 7')
  expect(opened.length).toBe(1)
  await tab.stop()
}, 60_000)

test('T-2003, T-2138: /symcc-stats html with opens: false (a web tab) writes stats.html and answers a link to it, opening nothing here; without it, it still opens', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'symcc-stats-open-'))
  dirs.push(repo)
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'stats-open', features: CURSOR_FEATURES })
  sessions.push(s)
  const opened: string[][] = []
  const run = s.host.run.bind(s.host)
  Object.assign(s.host, {
    run: async (argv: readonly string[], init?: Parameters<typeof run>[1]) => {
      if (opensBrowser(argv)) return (opened.push([...argv]), { exitCode: 0, stdout: '', stderr: '' })
      return run(argv, init)
    },
  })
  await s.command('symcc-init')
  await s.tool('add', { title: 'Count me', details: 'Done when: x.', why: 'a test', origin_by: 'owner' })

  // from a web tab: the page is written, the answer links to it as the web board serves it (no path here), nothing opens
  const web = await s.command('symcc-stats', 'html', { opens: false })
  expect(decodeURIComponent(/\]\(\/report-page\?file=([^)]+)\)/.exec(web)?.[1] ?? '').endsWith('/.symcc/stats.html')).toBe(true)
  expect(web).not.toContain('written to')
  expect(web).not.toContain('opened in your browser')
  expect(web).not.toContain('open it in your browser')
  expect(opened).toEqual([])

  // the editor's own ask (no option): it still opens on this machine
  const editor = await s.command('symcc-stats', 'html')
  expect(editor).toContain('opened in your browser')
  expect(opened.length).toBe(1)
  expect(opened[0]!.at(-1)!.endsWith('/.symcc/stats.html')).toBe(true)

  // and a web tab's next ask still opens nothing
  expect(await s.command('symcc-stats', 'html', { opens: false })).not.toContain('opened in your browser')
  expect(opened.length).toBe(1)
}, 60_000)

test("T-2138: /symcc html and /symcc-stats html typed in a web tab answer an Open link (no path here) that the web board serves; the editor's own webview still opens the file", async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'symcc-page-open-')))
  const webview = await mkdtemp(join(tmpdir(), 'symcc-page-open-view-'))
  dirs.push(repo, webview)
  await writeFile(join(webview, 'webview.js'), '')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'page-open', features: CURSOR_FEATURES })
  sessions.push(s)
  const opened: string[][] = []
  const run = s.host.run.bind(s.host)
  Object.assign(s.host, {
    run: async (argv: readonly string[], init?: Parameters<typeof run>[1]) => {
      if (opensBrowser(argv)) return (opened.push([...argv]), { exitCode: 0, stdout: '', stderr: '' })
      return run(argv, init)
    },
  })
  await s.command('symcc-init')
  await s.tool('add', { title: 'Show me on the phone', details: 'Done when: x.', why: 'a test', origin_by: 'owner' })
  let on: (e: WebEvent) => void = () => undefined
  const panel: ToWebview[] = []
  const b = openBoard({
    session: () => s,
    root: repo,
    agents: 'cursor',
    choices: [],
    proxy: '',
    toWebview: m => {
      panel.push(m)
      on({ kind: 'webview', message: m })
    },
    editor: () => undefined,
  })
  await b.start()
  const state: EngineState = { state: 'ready' }
  const send = (line: ExtensionLine) => {
    if (line.op === 'webview') void b.fromWebview(line.message as never, line.surface, { web: line.web === true })
  }
  const front = await startWebFront({ state: () => state, send, onEvent: l => void (on = l), reportPage: reportPageIn(repo) }, { page: '<html>{{NONCE}}</html>', webview, local: true, log: () => undefined })
  fronts.push(front)
  const base = `http://127.0.0.1:${front.port}`
  const post = (m: unknown) => fetch(`${base}/post?token=${front.token}&client=tab1`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(m) })
  const tab = await stream(base, front.token, 'tab1')
  const replyOf = async (id: number) => (await tab.waitFor(e => e.data.type === 'reply' && e.data.id === id)).data as { ok: boolean; text: string }
  const get = (href: string) => fetch(`${base}${href}&token=${front.token}`) as Promise<WebResponse & { headers: { get(n: string): string | null }; text(): Promise<string> }>

  for (const [id, text, file, words] of [[1, '/symcc html', 'board.html', 'Show me on the phone'], [2, '/symcc-stats html', 'stats.html', '<svg']] as const) {
    expect((await post({ type: 'send', id, text })).status).toBe(204)
    const said = (await replyOf(id)).text
    const href = /\[Open\]\((\/report-page\?file=[^)]+)\)/.exec(said)?.[1]
    expect([text, href]).toEqual([text, `/report-page?file=${encodeURIComponent(join(repo, '.symcc', file))}`])
    expect(said).not.toContain(`${repo}/`)
    expect(said).not.toContain('in your browser')
    const page = await get(href!)
    expect([text, page.status]).toEqual([text, 200])
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await page.text()).toContain(words)
  }
  expect(opened).toEqual([])
  // only those pages under .symcc/: its other files and anything outside are still not found
  await writeFile(join(repo, 'page.html'), 'not a page')
  for (const f of [join(repo, '.symcc', 'board.json'), join(repo, 'page.html'), join(repo, '.symcc', 'other.html'), '.symcc/reports/../board.json'])
    expect([f, (await get(`/report-page?file=${encodeURIComponent(f)}`)).status]).toEqual([f, 404])

  // the editor's own webview (no web mark): the engine opens the file on this machine and names its path, as before
  await b.fromWebview({ type: 'send', id: 3, text: '/symcc html' }, 'panel')
  for (let i = 0; i < 200 && !panel.some(m => m.type === 'reply' && m.id === 3); i++) await pause(20)
  const editor = panel.find(m => m.type === 'reply' && m.id === 3) as { text: string } | undefined
  expect(editor?.text.split('\n')[0]).toBe(join(repo, '.symcc', 'board.html'))
  expect(editor?.text).toContain('opened in your browser')
  expect(opened.length).toBe(1)
  await tab.stop()
}, 60_000)