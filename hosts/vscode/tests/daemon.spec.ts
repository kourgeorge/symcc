// runDaemon (../daemon.ts) with the fake SDK and in-memory streams: an owner line, board news, "needs you", /symcc, /quit.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { runDaemon, daemonArgs, daemonRoot, startupError } from '../daemon'
import { fakeSdk, until, type Turn } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const isLead = (t: Turn) => 'add' in t.agent.tools
const isWorker = (t: Turn) => 'ask_owner' in t.agent.tools

async function scratchRepo(): Promise<string> {
  const repo = await mkdtemp('/tmp/symcc-daemon-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-qm', 'init')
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
    await until(() => d.text().includes('symcc is on'), 30_000, 'init answer')

    d.send('hi lead')
    await until(() => d.text().includes('lead> Hello owner.'), 30_000, 'the lead answer')
    expect(sdk.agents.flatMap(a => a.turns).some(t => isLead(t) && t.text.endsWith('hi lead'))).toBe(true)

    d.send('/symcc')
    await until(() => /T-|board|Board/i.test(d.text().split('/symcc').at(-1) ?? ''), 30_000, '/symcc text')
    expect(d.text().includes('Board opened')).toBe(false)

  } catch (e) {
    d.send('/quit')
    throw e
  }
  d.send('/quit')
  expect(await d.done).toBe(0)
  await rm(repo, { recursive: true, force: true })
}, 120_000)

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
  await until(() => d.text().includes('symcc is on'), 30_000, 'init answer')
  const noted = () => d.text().split('lead> Noted the news.').length
  const before = noted()
  d.send('please add a hello task')
  await until(() => d.text().includes('lead> Added it.'), 30_000, 'the lead added a task')
  // nobody types now: the worker asks, the board tells the lead, and the owner is told what needs them
  await until(() => noted() > before, 60_000, 'the lead woken by news')
  await until(() => d.text().includes('T-1 needs you: '), 60_000, 'the needs-you line')
  expect(d.text().split('T-1 needs you: ').length).toBe(2)
  d.send('/quit')
  expect(await d.done).toBe(0)
  await rm(repo, { recursive: true, force: true })
}, 180_000)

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
  await until(() => printed.includes('symcc daemon on'), 30_000, 'the start line')
  await until(() => safety !== undefined, 30_000, 'a view')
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
}, 120_000)

test('--sandbox on with Cursor workers does not say the sandbox is for Cursor only', async () => {
  const r = await sandboxRun('Cursor')
  expect(r.printed.includes("Cursor's agents only")).toBe(false)
  const w = await sandboxRun('Copilot', 'cursor')
  expect(w.printed.includes("Cursor's agents only")).toBe(false)
}, 120_000)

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
    await until(() => d.text().includes('/symcc-init'), 30_000, 'the init hint')
    d.send('/quit')
    await d.done
    expect(d.text().includes('no symcc board here yet')).toBe(true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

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
  expect(fails(['--agents', 'claude'])).toBe('--agents is one of cursor, copilot, not claude')
  expect(fails(['--agents', ' Copilot '])).toBe('no error')
  expect(daemonArgs(['--agents', 'Copilot', '--root', '/x']).lead).toBe('copilot')
  expect(fails(['--worker-agents', 'x'])).toBe('--worker-agents is one of cursor, copilot, not x')
})
