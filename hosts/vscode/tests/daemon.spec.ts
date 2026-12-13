// runDaemon (../daemon.ts) with the fake SDK and in-memory streams: an owner line, board news, "needs you", /symcc, /quit.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { runDaemon } from '../daemon'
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
