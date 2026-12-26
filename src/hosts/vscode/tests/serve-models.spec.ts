// serve's --models stdin (../main.ts), as the extension runs it: the models line first on stdin and again whenever it
// changes, a provider's check from the Settings page against a server this test runs on 127.0.0.1, the wait for the
// first line, and no key in any line serve writes or in its log. serve runs with a home folder of its own and a proxy
// where nothing answers, so it signs in to no service and reaches none but the test's server.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const KEY = 'sk-first-0123456789abcdef'
const NEW_KEY = 'sk-second-0123456789abcdef'

type Line = { event?: string; id?: number; ok?: boolean; error?: string; models?: { id: string }[]; message?: { type?: string; id?: number; ok?: boolean; text?: string; steps?: { ok: boolean; text: string }[]; models?: { id: string }[] } }

/** A port where nothing listens. */
async function closedPort(): Promise<number> {
  const s = createServer()
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  await new Promise<void>(r => s.close(() => r()))
  return port
}

/** An OpenAI-compatible server's model list on 127.0.0.1 that takes either test key; the keys it was sent are kept. */
async function modelServer() {
  const sent: string[] = []
  const s = createServer((req, res) => {
    const auth = req.headers.authorization ?? ''
    sent.push(auth)
    const ok = auth === `Bearer ${KEY}` || auth === `Bearer ${NEW_KEY}`
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify(ok ? { data: [{ id: 'qwen3', max_model_len: 32768 }] } : { error: { message: 'bad key' } }))
  })
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  return { port: (s.address() as AddressInfo).port, sent, close: () => new Promise<void>(r => s.close(() => r())) }
}

/** serve on a scratch repository with `args`, its lines read as they come. */
async function serve(args: string[]) {
  const base = await mkdtemp('/tmp/symcc-serve-models-')
  const repo = `${base}/repo`
  await runCommand(['git', 'init', '-q', '-b', 'main', repo], { cwd: base })
  const proxy = `http://127.0.0.1:${await closedPort()}`
  const env: Record<string, string | undefined> = { ...process.env, HOME: base, SYMCC_DEBUG: '1', HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  for (const k of Object.keys(env)) if (/^(cursor_api_key|grok_build_api_key|gh_token|github_token|copilot_github_token)$/i.test(k)) delete env[k]
  // real time, which no other test's setSystemTime in the same bun run can stop (T-2040)
  const startedAt = performance.now()
  const child = spawn(process.execPath, [`${PLUGIN_ROOT}/src/hosts/vscode/main.ts`, '--root', repo, ...args], { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines: { line: Line; atMs: number }[] = []
  const raw: string[] = []
  let log = ''
  createInterface({ input: child.stdout! }).on('line', l => {
    raw.push(l)
    try {
      lines.push({ line: JSON.parse(l) as Line, atMs: performance.now() })
    } catch {
      // not a JSON line: kept in raw
    }
  })
  child.stderr!.on('data', d => (log += String(d)))
  const exited = new Promise<number | null>(r => child.on('exit', code => r(code)))
  const next = async (is: (l: Line) => boolean, what: string) => {
    await until(() => lines.some(x => is(x.line)), 90_000, what)
    return lines.find(x => is(x.line))!
  }
  return {
    startedAt,
    write: (o: unknown) => void child.stdin!.write(`${JSON.stringify(o)}\n`),
    next,
    lines: () => lines.map(x => x.line),
    everything: () => `${raw.join('\n')}\n${log}`,
    log: () => log,
    async end() {
      child.stdin!.end()
      const code = await Promise.race([exited, new Promise<null>(r => setTimeout(() => (child.kill('SIGKILL'), r(null)), 60_000))])
      await rm(base, { recursive: true, force: true })
      return code
    },
  }
}

const providerAt = (port: number) => ({ id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, models: [{ id: 'qwen3' }] })

test("serve takes the extension's models line first on stdin and again whenever it changes: the models list has the owner's, a provider's check asks with the newest key, an unknown op is still answered, and no key is ever in a line serve writes or in its log", async () => {
  const server = await modelServer()
  const s = await serve(['--models', 'stdin'])
  try {
    s.write({ op: 'models', providers: [providerAt(server.port)], keys: { lab: KEY } })
    const ready = await s.next(l => l.event === 'ready', 'the ready line')
    expect((ready.line as { models?: boolean }).models).toBe(true)

    s.write({ id: 2, op: 'models' })
    const listed = await s.next(l => l.id === 2, 'the models')
    expect(listed.line.ok).toBe(true)
    expect(listed.line.models!.map(m => m.id)).toContain('lab/qwen3')

    const check = (id: number) => s.write({ op: 'webview', surface: 'panel', message: { type: 'provider-check', id, provider: providerAt(server.port), what: 'models' } })
    check(3)
    const checked = await s.next(l => l.message?.type === 'provider-checked' && l.message.id === 3, 'the check')
    const reply = await s.next(l => l.message?.type === 'reply' && l.message.id === 3, 'the reply')
    expect(checked.line.message!.steps!.map(x => x.ok)).toEqual([true, true, true])
    expect(checked.line.message!.models).toEqual([{ id: 'qwen3', contextTokens: 32768 }] as never)
    expect([reply.line.message!.ok, reply.line.message!.text]).toEqual([true, '1 model'])
    expect(checked.atMs <= reply.atMs).toBe(true)
    expect(server.sent).toEqual([`Bearer ${KEY}`])

    // a new key, live: the next check uses it, and the menus get the models again
    const before = s.lines().filter(l => l.message?.type === 'models').length
    s.write({ op: 'models', providers: [providerAt(server.port), { ...providerAt(server.port), id: 'two', models: [{ id: 'llama' }] }], keys: { lab: NEW_KEY } })
    await until(() => s.lines().filter(l => l.message?.type === 'models').length > before, 90_000, 'the models posted again')
    expect(s.lines().filter(l => l.message?.type === 'models').at(-1)!.message!.models!.map(m => m.id)).toContain('two/llama')
    check(4)
    await s.next(l => l.message?.type === 'reply' && l.message.id === 4, 'the second reply')
    expect(server.sent).toEqual([`Bearer ${KEY}`, `Bearer ${NEW_KEY}`])

    s.write({ id: 5, op: 'nope' })
    expect((await s.next(l => l.id === 5, 'the unknown op')).line).toEqual({ id: 5, ok: false, error: 'unknown op: nope' })
    expect(s.log()).toContain("the owner's providers: lab (with a key)\n")
    expect(s.log()).toContain("the owner's providers: lab (with a key), two")
  } finally {
    const code = await s.end()
    await server.close()
    expect(code).toBe(0)
    for (const k of [KEY, NEW_KEY]) expect(s.everything()).not.toContain(k)
  }
}, 300_000)

test('with --models stdin and no models line, serve waits a few seconds before it lists the models, then goes on without the owner\'s; a line that comes later still counts', async () => {
  const s = await serve(['--models', 'stdin'])
  try {
    await s.next(l => l.event === 'ready', 'the ready line')
    s.write({ id: 2, op: 'models' })
    const first = await s.next(l => l.id === 2, 'the models')
    expect(first.atMs - s.startedAt).toBeGreaterThan(2900)
    expect(JSON.stringify(first.line)).not.toContain('lab/')
    s.write({ op: 'models', providers: [providerAt(1)], keys: {} })
    s.write({ id: 3, op: 'models' })
    const later = await s.next(l => l.id === 3, 'the models again')
    expect(later.line.models!.map(m => m.id)).toContain('lab/qwen3')
  } finally {
    expect(await s.end()).toBe(0)
  }
}, 300_000)
