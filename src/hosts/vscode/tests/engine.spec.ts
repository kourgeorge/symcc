// The engine (extension/src/engine.ts) when its Node can't be started: "failed" at once, stop() ends, a restart with a
// working Node comes up (T-1815).
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../extension/src/engine'
import type { EngineState } from '../contract'

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test("a Node that can't be started shows failed, stop() ends at once, and a restart with a working Node is ready", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'symcc-engine-'))
  const serve = join(dir, 'serve.mjs')
  await writeFile(serve, "process.stdout.write(JSON.stringify({ event: 'ready', version: '9.9.9', protocol: 1 }) + '\\n'); setInterval(() => {}, 1000)\n")
  let node = join(dir, 'no-such-node')
  const states: EngineState[] = []
  const engine = new Engine(
    { root: dir, serve: () => serve, node: () => node },
    { state: s => void states.push(s), ready: () => undefined, webview: () => undefined, editor: () => undefined, log: () => undefined },
  )
  const until = async (word: string) => {
    for (let i = 0; i < 200 && engine.state.state !== word; i++) await wait(25)
  }
  try {
    engine.start()
    await until('failed')
    expect(engine.state.state).toBe('failed')
    expect((engine.state as { text: string }).text).toMatch(/^couldn't start symcc: .*ENOENT.*\. Check symcc\.nodePath\.$/)
    await wait(100)
    // 'close' came too: still one start and one failed, no retry
    expect(states.map(s => s.state)).toEqual(['starting', 'failed'])
    const at = Date.now()
    await engine.stop()
    expect(Date.now() - at < 1000).toBe(true)

    // stopped while it is still trying to start: stop() ends too, and nothing turns it to failed later
    engine.start()
    const at2 = Date.now()
    await engine.stop()
    expect(Date.now() - at2 < 1000).toBe(true)
    await wait(100)
    expect(engine.state.state).toBe('stopped')

    node = process.execPath
    await engine.restart()
    await until('ready')
    expect(engine.state.state).toBe('ready')
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
  expect(engine.state.state).toBe('stopped')
})

/** An engine on a serve that exits at once, with its states and log lines. */
const crashing = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'symcc-engine-'))
  const serve = join(dir, 'serve.mjs')
  await writeFile(serve, 'process.exit(3)\n')
  const states: EngineState[] = []
  const logs: string[] = []
  const engine = new Engine(
    { root: dir, serve: () => serve, node: () => process.execPath },
    { state: s => void states.push(s), ready: () => undefined, webview: () => undefined, editor: () => undefined, log: l => void logs.push(l) },
  )
  return { dir, engine, states, logs }
}

test('stop() after "failed" (a Node that can\'t be started) turns it to stopped, so a start can run again (T-1816)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'symcc-engine-'))
  const engine = new Engine(
    { root: dir, serve: () => join(dir, 'serve.mjs'), node: () => '/tmp/no-such-node' },
    { state: () => undefined, ready: () => undefined, webview: () => undefined, editor: () => undefined, log: () => undefined },
  )
  try {
    engine.start()
    for (let i = 0; i < 200 && engine.state.state !== 'failed'; i++) await wait(25)
    expect(engine.state.state).toBe('failed')
    await engine.stop()
    expect(engine.state.state).toBe('stopped')
    // the next start runs again (and fails again the same way)
    engine.start()
    expect(engine.state.state).toBe('starting')
    for (let i = 0; i < 200 && engine.state.state !== 'failed'; i++) await wait(25)
    expect(engine.state.state).toBe('failed')
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('stop() after "symcc stopped 4 times" turns it to stopped (T-1816)', async () => {
  const { dir, engine } = await crashing()
  try {
    engine.start()
    for (let i = 0; i < 400 && engine.state.state !== 'failed'; i++) await wait(25)
    expect(engine.state.state).toBe('failed')
    expect((engine.state as { text: string }).text).toBe('symcc stopped 4 times. Its log has the reason.')
    await engine.stop()
    expect(engine.state.state).toBe('stopped')
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
}, 20_000)

test('stop() during the crash backoff stays stopped: no start comes after the backoff (T-1816)', async () => {
  const { dir, engine, states, logs } = await crashing()
  try {
    engine.start()
    for (let i = 0; i < 200 && !logs.some(l => l.startsWith('symcc ended')); i++) await wait(25)
    expect(logs.some(l => l.startsWith('symcc ended'))).toBe(true)
    await engine.stop()
    expect(engine.state.state).toBe('stopped')
    const starts = states.filter(s => s.state === 'starting').length
    // the first backoff is 1s
    await wait(1500)
    expect(states.filter(s => s.state === 'starting').length).toBe(starts)
    expect(engine.state.state).toBe('stopped')
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
}, 10_000)

test('stop() then start() after "symcc stopped 4 times" gets its 3 crash restarts again (T-1821)', async () => {
  const { dir, engine, states } = await crashing()
  const failed = async () => {
    for (let i = 0; i < 400 && engine.state.state !== 'failed'; i++) await wait(25)
    expect(engine.state.state).toBe('failed')
    expect((engine.state as { text: string }).text).toBe('symcc stopped 4 times. Its log has the reason.')
  }
  try {
    engine.start()
    await failed()
    await engine.stop()
    states.length = 0
    engine.start()
    await failed()
    expect(states.map(s => s.state)).toEqual(['starting', 'starting', 'starting', 'starting', 'failed'])
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
}, 30_000)
