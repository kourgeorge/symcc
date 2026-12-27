// runDaemon (../daemon.ts) with the fake SDK and in-memory streams: an owner line, board news, "needs you", /symcc, /quit.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer, type ServerResponse } from 'node:http'
import { runDaemon, daemonArgs, daemonRoot, startupError, directLead, keyVariable } from '../daemon'
import { scrubbed } from '../models-config'
import { SLOW_MS, SLOW_TEST_MS, fakeSdk, until, type Turn } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const isLead = (t: Turn) => 'add' in t.agent.tools
const isWorker = (t: Turn) => 'ask_owner' in t.agent.tools

async function scratchRepo(): Promise<string> {
  const repo = await mkdtemp('/tmp/symcc-daemon-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  return repo
}

function start(repo: string, sdk: ReturnType<typeof fakeSdk>) {
  const input = new PassThrough()
  let printed = ''
  const done = runDaemon({ sdk, input, output: { write: t => void (printed += t) }, root: repo, pluginRoot: PLUGIN_ROOT, sessionId: 'daemon-test' })
  return { input, text: () => printed, done, send: (line: string) => void input.write(`${line}\n`) }
}

test('the daemon: lines reach the lead, news wakes it, a need prints once, /symcc is text, /quit closes', async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isLead(t)) return { status: 'finished', result: t.text.endsWith('hi lead') ? 'Hello owner.' : 'Noted the news.' }
    if (isWorker(t) && t.mode !== 'plan') {
      await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?' })
      return { status: 'finished', result: 'I asked.' }
    }
    return { status: 'finished', result: 'none' }
  })
  const d = start(repo, sdk)
  try {
    d.send('/symcc-init')
    await until(() => d.text().includes('symcc is on'), SLOW_MS, 'init answer')

    d.send('hi lead')
    await until(() => d.text().includes('lead> Hello owner.'), SLOW_MS, 'the lead answer')
    expect(sdk.agents.flatMap(a => a.turns).some(t => isLead(t) && t.text.endsWith('hi lead'))).toBe(true)

    d.send('/symcc')
    await until(() => /T-|board|Board/i.test(d.text().split('/symcc').at(-1) ?? ''), SLOW_MS, '/symcc text')
    expect(d.text().includes('Board opened')).toBe(false)

  } catch (e) {
    d.send('/quit')
    throw e
  }
  d.send('/quit')
  expect(await d.done).toBe(0)
  await rm(repo, { recursive: true, force: true })
}, SLOW_TEST_MS)

test('the daemon wakes the lead on board news and prints one "needs you" line', async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isLead(t)) {
      if (!t.text.endsWith('please add a hello task')) return { status: 'finished', result: 'Noted the news.' }
      await t.agent.tools.add!.execute({ title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
      return { status: 'finished', result: 'Added it.' }
    }
    if (isWorker(t) && t.mode !== 'plan') {
      await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?' })
      return { status: 'finished', result: 'I asked.' }
    }
    return { status: 'finished', result: 'none' }
  })
  const d = start(repo, sdk)
  d.send('/symcc-init')
  await until(() => d.text().includes('symcc is on'), SLOW_MS, 'init answer')
  const noted = () => d.text().split('lead> Noted the news.').length
  const before = noted()
  d.send('please add a hello task')
  await until(() => d.text().includes('lead> Added it.'), SLOW_MS, 'the lead added a task')
  // nobody types now: the worker asks, the board tells the lead, and the owner is told what needs them
  await until(() => noted() > before, SLOW_MS, 'the lead woken by news')
  await until(() => d.text().includes('T-1 needs you: '), SLOW_MS, 'the needs-you line')
  expect(d.text().split('T-1 needs you: ').length).toBe(2)
  d.send('/quit')
  expect(await d.done).toBe(0)
  await rm(repo, { recursive: true, force: true })
}, SLOW_TEST_MS)

async function sandboxRun(name: string, workerAgents?: string) {
  const repo = await scratchRepo()
  const sdk = { ...fakeSdk(async () => ({ status: 'finished', result: 'ok' })), name }
  const input = new PassThrough()
  let printed = ''
  let safety: { sandbox: string; sandboxWhy?: string } | undefined
  const done = runDaemon({
    sdk, input, output: { write: t => void (printed += t) }, root: repo, pluginRoot: PLUGIN_ROOT, sessionId: 'daemon-test',
    sandbox: 'on', ...(workerAgents ? { workerAgents } : {}), onView: v => void (v.settings && (safety = v.settings.safety)),
  })
  await until(() => printed.includes('symcc daemon on'), SLOW_MS, 'the start line')
  await until(() => safety !== undefined, SLOW_MS, 'a view')
  input.write('/quit\n')
  await done
  await rm(repo, { recursive: true, force: true })
  return { printed, safety: safety! }
}

test('--sandbox on with Copilot as the lead and no worker agents: the sandbox is off, with the reason', async () => {
  const r = await sandboxRun('Copilot')
  expect(r.printed.includes("* symcc.safety.sandbox is on, but symcc's sandbox is for Cursor's agents only")).toBe(true)
  expect(r.safety.sandbox).toBe('none')
  expect(r.safety.sandboxWhy?.includes("Cursor's agents only")).toBe(true)
}, SLOW_TEST_MS)

test('--sandbox on with Cursor workers does not say the sandbox is for Cursor only', async () => {
  const r = await sandboxRun('Cursor')
  expect(r.printed.includes("Cursor's agents only")).toBe(false)
  const w = await sandboxRun('Copilot', 'cursor')
  expect(w.printed.includes("Cursor's agents only")).toBe(false)
}, SLOW_TEST_MS)

test('daemonArgs: an unknown option is refused, every known one is taken', () => {
  const msg = (argv: string[]) => {
    try {
      daemonArgs(argv)
      return 'no error'
    } catch (e) {
      return (e as Error).message
    }
  }
  expect(msg(['--project', '/x']).startsWith('unknown option --project (one of --root,')).toBe(true)
  expect(msg(['--sandbx', 'on']).startsWith('unknown option --sandbx')).toBe(true)
  expect(msg(['--worker-modle', 'gpt']).startsWith('unknown option --worker-modle')).toBe(true)
  expect(msg(['--sandbox'])).toBe('--sandbox needs a value after it')
  for (const name of ['root', 'agents', 'worker-agents', 'lead-model', 'worker-model', 'sandbox', 'sandbox-writable']) {
    const v = name.endsWith('agents') ? 'copilot' : 'x'
    expect(msg([`--${name}`, v])).toBe('no error')
  }
})

test('daemonRoot: a missing root is one "is not a folder" line and makes no folder; a real folder is kept', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'symcc-root-'))
  try {
    const missing = resolve(dir, 'no-such-folder')
    let msg = 'no error'
    try {
      daemonRoot({ root: missing })
    } catch (e) {
      msg = (e as Error).message
    }
    expect(msg).toBe(`--root ${missing} is not a folder`)
    expect(msg.includes('\n')).toBe(false)
    expect(existsSync(missing)).toBe(false)
    const file = resolve(dir, 'a-file')
    await writeFile(file, 'x')
    let fileMsg = 'no error'
    try {
      daemonRoot({ root: file })
    } catch (e) {
      fileMsg = (e as Error).message
    }
    expect(fileMsg.endsWith('is not a folder')).toBe(true)
    expect(daemonRoot({ root: dir })).toBe(dir)
    // a real folder with no board still starts, with the /symcc-init hint
    const d = start(daemonRoot({ root: dir }), fakeSdk(async () => ({ status: 'finished', result: 'none' })))
    await until(() => d.text().includes('/symcc-init'), SLOW_MS, 'the init hint')
    d.send('/quit')
    await d.done
    expect(d.text().includes('no symcc board here yet')).toBe(true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('startupError: one line, or the stack with SYMCC_DEBUG', () => {
  const err = new Error('boom')
  expect(startupError(err, false)).toBe('symcc: boom')
  expect(startupError(err, true).includes('at ')).toBe(true)
})

test('daemonArgs: a wrong --agents is a one-line error', () => {
  const fails = (argv: string[]) => {
    try {
      daemonArgs(argv)
      return 'no error'
    } catch (e) {
      return (e as Error).message
    }
  }
  expect(fails(['--agents', 'gemini'])).toBe('--agents is one of cursor, copilot, claude, not gemini')
  expect(fails(['--agents', ' Copilot '])).toBe('no error')
  expect(daemonArgs(['--agents', 'Copilot', '--root', '/x']).lead).toBe('copilot')
  expect(daemonArgs(['--agents', 'Claude', '--worker-agents', 'claude']).worker).toBe('claude')
  expect(fails(['--worker-agents', 'x'])).toBe('--worker-agents is one of cursor, copilot, claude, not x')
})

// --agents direct (T-1685): the lead on a fake OpenAI-compatible server
const KEY = 'sk-secret-key-12345'

type Wire = { messages: { role: string; content?: string | null }[] }

async function fakeServer() {
  const requests: { auth: string | undefined; body: Wire }[] = []
  const sse = (res: ServerResponse, delta: unknown) => {
    res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  }
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => {
      const body = JSON.parse(raw) as Wire
      requests.push({ auth: req.headers.authorization, body })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const last = body.messages.at(-1)!
      const text = last.content ?? ''
      if (last.role === 'tool') return sse(res, { content: 'Added it.' })
      if (text.endsWith('please add a hello task')) {
        const args = JSON.stringify({ title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
        return sse(res, { tool_calls: [{ index: 0, id: 'c1', function: { name: 'add', arguments: args } }] })
      }
      if (text.endsWith('hi lead')) return sse(res, { content: `Hello owner. (key ${KEY})` })
      sse(res, { content: 'Noted the news.' })
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return { requests, port, close: () => void server.close() }
}

async function providersFile(dir: string, port: number): Promise<string> {
  const file = `${dir}/providers.json`
  await writeFile(file, JSON.stringify([{ id: 'local', name: 'Local', type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, models: [{ id: 'm1' }] }]))
  return file
}

test('--agents direct: a lead turn on a fake OpenAI server, board news wakes it, the key is never printed', async () => {
  const repo = await scratchRepo()
  const srv = await fakeServer()
  try {
    const file = await providersFile(repo, srv.port)
    const { sdk, key } = directLead({ providers: file, 'lead-model': 'local/m1' }, repo, { SYMCC_KEY_LOCAL: KEY })
    expect(key).toBe(KEY)
    const worker = fakeSdk(async t => {
      if (isWorker(t) && t.mode !== 'plan') {
        await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?' })
        return { status: 'finished', result: 'I asked.' }
      }
      return { status: 'finished', result: 'none' }
    })
    const input = new PassThrough()
    let printed = ''
    const done = runDaemon({
      sdk, input, output: { write: t => void (printed += t) }, root: repo, pluginRoot: PLUGIN_ROOT, sessionId: 'daemon-test',
      leadModel: 'local/m1', workerAgents: 'copilot', sdkFor: () => worker, scrub: t => scrubbed(t, [key!]),
    })
    const send = (l: string) => void input.write(`${l}\n`)
    send('/symcc-init')
    await until(() => printed.includes('symcc is on'), SLOW_MS, 'init answer')
    send('hi lead')
    await until(() => printed.includes('lead> Hello owner.'), SLOW_MS, 'the lead answer')
    expect(srv.requests.length > 0).toBe(true)
    expect(srv.requests.every(r => r.auth === `Bearer ${KEY}`)).toBe(true)
    const noted = () => printed.split('lead> Noted the news.').length
    const before = noted()
    send('please add a hello task')
    await until(() => printed.includes('lead> Added it.'), SLOW_MS, 'the lead added a task')
    await until(() => noted() > before, SLOW_MS, 'the lead woken by news')
    await until(() => printed.includes('T-1 needs you: '), SLOW_MS, 'the needs-you line')
    send('/quit')
    expect(await done).toBe(0)
    expect(printed.includes(KEY)).toBe(false)
    expect(printed.includes('[key]')).toBe(true)
  } finally {
    srv.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('--agents direct: refused without --worker-agents, with an unknown provider or model, and the key rule', async () => {
  const dir = await mkdtemp('/tmp/symcc-direct-')
  try {
    const file = await providersFile(dir, 1234)
    const fails = (f: () => unknown) => {
      try {
        f()
        return 'no error'
      } catch (e) {
        return (e as Error).message
      }
    }
    expect(fails(() => daemonArgs(['--agents', 'direct', '--lead-model', 'local/m1']))).toBe('--agents direct needs --worker-agents cursor, copilot or claude (workers must edit files)')
    expect(daemonArgs(['--agents', 'direct', '--worker-agents', 'cursor', '--providers', file]).lead).toBe('direct')
    expect(fails(() => directLead({ providers: file, 'lead-model': 'local/nope' }, dir, {}))).toBe('--lead-model: provider local has no model nope (one of m1)')
    expect(fails(() => directLead({ providers: file, 'lead-model': 'x/m1' }, dir, {}))).toBe('--lead-model: no provider for x/m1 (providers: local)')
    expect(fails(() => directLead({ 'lead-model': 'local/m1' }, dir, {})).includes('needs --providers')).toBe(true)
    // no key needed (Ollama); OPENAI_API_KEY is never sent to a provider; only SYMCC_KEY_<ID> gives a key
    expect(directLead({ providers: file, 'lead-model': 'local/m1' }, dir, {}).key).toBe(undefined)
    expect(directLead({ providers: file, 'lead-model': 'local/m1' }, dir, { OPENAI_API_KEY: 'a' }).key).toBe(undefined)
    expect(directLead({ providers: file, 'lead-model': 'local/m1' }, dir, { SYMCC_KEY_LOCAL: 'b' }).key).toBe('b')
    expect(directLead({ providers: file, 'lead-model': 'local/m1' }, dir, { SYMCC_KEY_OTHER: 'c' }).key).toBe(undefined)
    expect(directLead({ providers: file, 'lead-model': 'local/m1' }, dir, { OPENAI_API_KEY: 'a', SYMCC_KEY_LOCAL: 'b' }).key).toBe('b')
    expect(keyVariable('my-ollama')).toBe('SYMCC_KEY_MY_OLLAMA')
    // the real command line: one line, exit 1 (SYMCC_DEBUG emptied: the caller's environment must not turn the line into a stack)
    const run = await runCommand(['bun', resolve(PLUGIN_ROOT, 'src/hosts/vscode/daemon.ts'), '--root', dir, '--agents', 'direct', '--providers', file, '--lead-model', 'local/m1'], { cwd: dir, env: { SYMCC_DEBUG: '' } })
    expect(run.exitCode).toBe(1)
    expect(run.stderr.trim()).toBe('symcc: --agents direct needs --worker-agents cursor, copilot or claude (workers must edit files)')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
