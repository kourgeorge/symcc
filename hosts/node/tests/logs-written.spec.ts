// T-1650: the Node command line keeps every activity-log line at a quick exit, and the wait for the logs gives up after its cap.
import { test, expect } from 'bun:test'
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises'
import { runCommand, PLUGIN_ROOT } from '../host'
import { openSession, closeSession, leadTool } from '../session'
import { claudeRunner } from '../../../hooks/process/claude-runner'
import { nodeProcessSystem } from '../system'
import { logEvents, onTaskEvent, resetEvents } from '../../../hooks/app/events'
import { logsWritten } from '../../../hooks/app/evidence'

const FAKE = `${PLUGIN_ROOT}/hosts/node/tests/fake-claude.sh`
const MAIN = `${PLUGIN_ROOT}/hosts/node/main.ts`

test('T-1650: closeSession waits for the activity log: every event of the session is in events.jsonl', async () => {
  const root = await realpath(await mkdtemp('/tmp/symcc-node-logs-'))
  try {
    await runCommand(['git', 'init', '-q', '-b', 'main'], { cwd: root })
    await runCommand(['bun', MAIN, '--root', root, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: root, timeoutMs: 120_000 })
    const s = await openSession({ root, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1650' })
    let seen = 0
    const stop = onTaskEvent(events => void (seen += events.length))
    try {
      for (let i = 1; i <= 6; i++) await leadTool(s, 'add', { title: `Task ${i}`, details: 'Do it', files: ['a.txt'], why: 'test', origin_by: 'owner', request: 'test' })
      await closeSession(s)
    } finally {
      stop()
    }
    const lines = (await readFile(`${root}/.symcc/events.jsonl`, 'utf8')).split('\n').filter(Boolean)
    expect(seen).toBeGreaterThan(5)
    expect(lines.length).toBe(seen)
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
