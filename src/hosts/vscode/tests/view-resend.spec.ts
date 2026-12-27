// T-1833: the board view (MBs of JSON on a big board) goes to the VS Code panel, its sidebar and each web board client
// only when it changed: the 30 s redraw of an idle board hands nothing on, a task change or a running worker's clock does.
import { afterAll, test, expect, setSystemTime } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeClock, runCommand } from '../../node/host'
import type { Host } from '../../../engine/engine'
import { openCursorSession } from '../session'
import { SLOW_MS, SLOW_TEST_MS, fakeSdk, until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const pause = (ms: number) => new Promise<void>(r => void setTimeout(r, ms))

/**
 * Node's timers, but the 30 s ones only run when the test calls tick(), after moving the clock past them. The clock
 * keeps running at real speed from there, ahead by 31 s per tick: bun's setSystemTime alone stops Date.now(), and a
 * stopped clock left the engine and the waits below hanging on a busy machine, then, never set back after the test
 * timed out, broke every timing test after it in the same bun run (T-2040).
 */
function steppedClock() {
  const every30: (() => void)[] = []
  let ahead = 0
  let running: ReturnType<typeof setInterval> | undefined
  const set = () => setSystemTime(performance.timeOrigin + performance.now() + ahead)
  const clock: Host['clock'] = {
    ...nodeClock,
    every(ms, fn) {
      if (ms !== 30_000) return nodeClock.every(ms, fn)
      every30.push(fn)
      return { cancel: () => void every30.splice(every30.indexOf(fn), 1) }
    },
  }
  const tick = async () => {
    ahead += 31_000
    set()
    running ??= setInterval(set, 10)
    for (const fn of [...every30]) fn()
    await pause(400)
  }
  const stop = () => {
    clearInterval(running)
    running = undefined
    setSystemTime()
  }
  return { clock, tick, stop }
}

/** Waits until no new view has come for 1.5 s: long enough for a redraw on a busy machine. */
async function settled(count: () => number) {
  for (let n = -1; n !== count(); ) {
    n = count()
    await pause(1_500)
  }
}

let stopClock = () => setSystemTime()
// a test that timed out never gets to its finally: set the clock back for the files bun runs after this one
afterAll(() => stopClock())

test('the board view goes out again only when it changed, not on every 30 s redraw', async () => {
  const repo = await mkdtemp('/tmp/symcc-view-resend-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  let release!: () => void
  const working = new Promise<void>(r => (release = r))
  const sdk = fakeSdk(async t => {
    if ('ask_owner' in t.agent.tools && t.mode !== 'plan') {
      await Promise.race([working, t.onCancel])
      return { status: 'finished', result: 'stopped' }
    }
    return { status: 'finished', result: 'none' }
  })
  const { clock, tick, stop } = steppedClock()
  stopClock = stop
  let views = 0
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'view-resend', clock, onView: () => void views++ })
  try {
    await s.command('symcc-init')
    // T-2014: every board has the built-in scouts, which would start a minute in and change the view: pause them, as
    // the owner would, so the board stays idle
    for (const scout of ['org-mem-review', 'org-reflection']) expect(await s.command('symcc-scout', `${scout} pause`)).toContain(`${scout} paused`)
    await settled(() => views)
    const idle = views
    expect(idle).toBeGreaterThan(0)
    // an idle board: two 30 s redraws, nothing new to hand on
    await tick()
    await tick()
    await settled(() => views)
    expect(views).toBe(idle)

    // a task change goes out
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => views > idle, SLOW_MS, 'the new task in the view')
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools && a.turns.length > 0), SLOW_MS, 'the worker to start')
    await settled(() => views)
    // a running worker: its clock text changes as time goes by, and that goes out
    const running = views
    await tick()
    await tick()
    await until(() => views > running, SLOW_MS, 'the running clock in the view')
  } finally {
    release()
    stop()
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)
