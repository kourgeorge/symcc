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
