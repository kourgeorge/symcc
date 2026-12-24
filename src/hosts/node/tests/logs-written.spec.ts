// T-1650: the Node command line keeps every activity-log line at a quick exit, and the wait for the logs gives up after its cap.
import { test, expect } from 'bun:test'
import { mkdtemp, readFile, rm, realpath, writeFile } from 'node:fs/promises'
import { runCommand, PLUGIN_ROOT } from '../host'
import { openSession, closeSession, leadTool } from '../session'
import { claudeRunner } from '../../../engine/process/claude-runner'
import { nodeProcessSystem } from '../system'
import { drained, logEvents, onTaskEvent, resetEvents } from '../../../engine/app/events'
import { logsWritten } from '../../../engine/app/evidence'
import { pump } from '../../../engine/app/workers'

test('T-1669: drained waits for a write started while it waits, and a failed pending promise does not make it fail', async () => {
  const done: string[] = []
  let pending: Promise<unknown> = Promise.resolve()
  const add = (name: string, ms: number) => {
    const run = new Promise((ok) => setTimeout(() => (done.push(name), ok(name)), ms))
    pending = Promise.all([pending, run])
  }
  add('first', 20)
  const wait = drained(() => pending)
  setTimeout(() => add('late', 40), 5)
  await wait
  expect(done).toEqual(['first', 'late'])
  pending = Promise.reject(new Error('failed write'))
  await drained(() => pending)
})

const FAKE = `${PLUGIN_ROOT}/src/hosts/node/tests/fake-claude.sh`
const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`

test('T-1650: closeSession waits for the activity log: every event of the session, stopForQuit sending a task back included, is in events.jsonl', async () => {
  const root = await realpath(await mkdtemp('/tmp/symcc-node-logs-'))
  const pidFile = `${root}/.symcc/fake.pid`
  const old = { FAKE_SLEEP: process.env.FAKE_SLEEP, FAKE_PID: process.env.FAKE_PID }
  try {
    const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root })
    await git('init', '-q', '-b', 'main')
    await writeFile(`${root}/.gitignore`, '.symcc/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', root, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: root, timeoutMs: 120_000 })
    // the fake worker waits 600 s, so its task is still "doing" when the session closes
    process.env.FAKE_SLEEP = '600'
    process.env.FAKE_PID = pidFile
    const messages: string[] = []
    const s = await openSession({ root, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: m => void messages.push(m), sessionId: 'node-t1650' })
    // each activity-log append takes 40 ms, so none is done by the time closeSession would end without the wait
    const run = s.host.run.bind(s.host)
    s.host.run = (async (cmd: string[], ...rest: unknown[]) => {
      if (cmd.some(a => a.endsWith('/events.jsonl'))) await new Promise<void>(r => void setTimeout(r, 40))
      return (run as (...a: unknown[]) => unknown)(cmd, ...rest)
    }) as typeof s.host.run
    let seen = 0
    const stop = onTaskEvent(events => void (seen += events.length))
    try {
      for (let i = 1; i <= 4; i++) await leadTool(s, 'add', { title: `Task ${i}`, details: 'Do it', files: [`a${i}.txt`], why: 'test', origin_by: 'owner', request: 'test' })
      const board = async () => JSON.parse(await readFile(`${root}/.symcc/board.json`, 'utf8')).tasks as { status: string }[]
      s.working = true
      // T-1666: the pump is waited for, as the command line's tick does (waitIdle); left running, it could claim a
      // task after closeSession's checks, and that board write could start after every wait in closeSession was over
      await pump(s.host).catch(() => undefined)
      for (const end = Date.now() + 120_000; !(await readFile(pidFile, 'utf8').catch(() => '')).trim() && Date.now() < end; ) await new Promise<void>(r => void setTimeout(r, 5))
      expect((await board()).some(t => t.status === 'doing')).toBe(true)
      expect((await readFile(pidFile, 'utf8').catch(() => '')).trim()).not.toBe('')
      await closeSession(s)
    } finally {
      stop()
    }
    // read at once: no pause for the appends
    const lines = (await readFile(`${root}/.symcc/events.jsonl`, 'utf8')).split('\n').filter(Boolean)
    expect(messages.some(m => m.includes('back to todo'))).toBe(true)
    expect(seen).toBeGreaterThan(5)
    expect(lines.length).toBe(seen)
  } finally {
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]
    else process.env[k] = v
    const group = Number((await readFile(pidFile, 'utf8').catch(() => '')).trim())
    if (group > 1) await runCommand(['sh', '-c', 'kill -s KILL -- -"$1"', 'sh', String(group)])
    await rm(root, { recursive: true, force: true })
  }
}, 300_000)

test('T-1666: logsWritten also waits for an append that starts while it waits', async () => {
  const root = await realpath(await mkdtemp('/tmp/symcc-node-logs-'))
  try {
    await runCommand(['bun', MAIN, '--root', root, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: root, timeoutMs: 120_000 })
    const s = await openSession({ root, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1666' })
    try {
      resetEvents()
      // each append waits until the test lets it go
      const gates: (() => void)[] = []
      const gated = { ...s.host, run: () => new Promise<{ code: number; stdout: string; stderr: string }>(r => void gates.push(() => r({ code: 0, stdout: '', stderr: '' }))) } as unknown as typeof s.host
      void logEvents([{ type: 'first' } as never], gated)
      let over = false
      const wait = logsWritten(s.host, 120_000).then(() => void (over = true))
      for (let i = 0; i < 50 && gates.length < 1; i++) await new Promise<void>(r => void setTimeout(r, 1))
      void logEvents([{ type: 'second' } as never], gated)
      gates[0]?.()
      for (let i = 0; i < 50 && gates.length < 2; i++) await new Promise<void>(r => void setTimeout(r, 1))
      expect(gates.length).toBe(2)
      expect(over).toBe(false)
      gates[1]?.()
      await wait
      expect(over).toBe(true)
    } finally {
      resetEvents()
      await closeSession(s)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 180_000)

test('T-1650: logsWritten gives up after its cap when an append hangs', async () => {
  const root = await realpath(await mkdtemp('/tmp/symcc-node-logs-'))
  try {
    await runCommand(['bun', MAIN, '--root', root, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: root, timeoutMs: 120_000 })
    const s = await openSession({ root, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1650b' })
    try {
      resetEvents()
      const hung = { ...s.host, run: () => new Promise<never>(() => undefined) } as typeof s.host
      void logEvents([{ type: 'x' } as never], hung)
      const t0 = Date.now()
      await logsWritten(s.host, 200)
      const took = Date.now() - t0
      expect(took).toBeGreaterThan(150)
      expect(took).toBeLessThan(3000)
    } finally {
      resetEvents()
      await closeSession(s)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 180_000)
