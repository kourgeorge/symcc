// /symcc-web (T-1829): starts the web board once for the project and answers its URLs (with the token); a second call
// answers the same URLs without starting another; stop stops it and removes .symcc/web.json; a file whose process is
// gone is replaced; when it can't start, the answer is the one-line command. Runs on the fake Host: `bun ... --background`
// writes web.json as serve-web.ts does, `ps` answers from the live pids, `kill` ends one.
import { expect } from 'claude-code/testing'
import { emptyBoard } from '../engine/board'
import { runCommand, COMMANDS } from '../engine/app/symcc'
import { manual, leadGuide } from '../engine/app/manual'
import { S } from '../engine/app/state'
import { webRuntime } from '../engine/app/web-board'
import { test } from './reset'
import { fakeHost, done } from './fake-host'

const ROOT = '/repo'
const INFO = `${ROOT}/.symcc/web.json`
const SCRIPT = '/plugin/src/hosts/web/serve-web.ts'
const BUNDLE = '/plugin/editor/serve-web.mjs'

function world(opts: { bun?: boolean; bundle?: boolean } = {}) {
  const files = new Map<string, string>([[`${ROOT}/.symcc/board.json`, JSON.stringify(emptyBoard())], [SCRIPT, '// serve-web']])
  if (opts.bundle) files.set(BUNDLE, '// serve-web built')
  const live = new Set<number>()
  const starts: string[][] = []
  const kills: number[] = []
  let bun = opts.bun ?? true
  let nextPid = 4100
  const run = async (argv: readonly string[]) => {
    const a = [...argv]
    if (a.includes('--background')) {
      starts.push(a)
      if (!bun) return done({ exitCode: 127, stderr: `${a[0]}: command not found` })
      const pid = ++nextPid
      live.add(pid)
      const token = `tok${pid}`
      const info = { pid, started: Date.now() - 1000, port: 5000 + pid, root: ROOT, urls: [`http://127.0.0.1:${5000 + pid}/?token=${token}`, `http://192.168.1.7:${5000 + pid}/?token=${token}`], warning: 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.' }
      files.set(a[a.indexOf('--info') + 1]!, JSON.stringify(info))
      return done({ stdout: `symcc board for ${ROOT}:\n  ${info.urls.join('\n  ')}\n` })
    }
    if (a[0] === 'ps') {
      const pid = Number(a[a.indexOf('-p') + 1])
      return live.has(pid) ? done({ stdout: '00:01\n' }) : done({ exitCode: 1 })
    }
    if (a[0] === 'kill') {
      const pid = Number(a[1])
      kills.push(pid)
      live.delete(pid)
      return done()
    }
    if (a[0] === 'rm') {
      files.delete(a[a.length - 1]!)
      return done()
    }
    return done()
  }
  const w = fakeHost({
    run,
    fs: {
      read: async p => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p, text) => void files.set(p, text),
      exists: async p => files.has(p),
      list: async () => [],
      stat: async p => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return { kind: 'file', size: files.get(p)!.length, mtimeMs: 0, isLink: false }
      },
    },
  })
  S.root = ROOT
  S.me = 'me'
  S.writing = Promise.resolve()
  return { ...w, files, live, starts, kills, setBun: (on: boolean) => void (bun = on) }
}

const web = async (w: ReturnType<typeof world>, args = '') => (await runCommand(w.host, 'symcc-web', args))!.text

test('T-1829: /symcc-web starts the web board once and answers its URLs with the token; a second call answers the same ones', async () => {
  const w = world()
  const first = await web(w)
  expect(w.starts.length).toBe(1)
  expect(w.starts[0]!.slice(0, 5)).toEqual(['bun', SCRIPT, '--background', '--root', ROOT])
  expect(first).toContain('Started the web board')
  expect(first).toContain('http://127.0.0.1:9101/?token=tok4101')
  expect(first).toContain('http://192.168.1.7:9101/?token=tok4101')
  expect(first).toContain('Anyone on your network who has this link')
  expect(first).toContain('/symcc-web stop')
  expect(w.files.has(INFO)).toBe(true)
  const second = await web(w)
  expect(w.starts.length).toBe(1)
  expect(second).toContain('already running')
  expect(second).toContain('http://127.0.0.1:9101/?token=tok4101')
  expect(second).toContain('http://192.168.1.7:9101/?token=tok4101')
})

test('T-1829: two /symcc-web at once start one board', async () => {
  const w = world()
  const [a, b] = await Promise.all([web(w), web(w)])
  expect(w.starts.length).toBe(1)
  expect(a + b).toContain('already running')
})

test('T-1829: /symcc-web stop stops it and removes web.json; the next /symcc-web starts a new one', async () => {
  const w = world()
  await web(w)
  const stopped = await web(w, 'stop')
  expect(stopped).toContain('Stopped the web board (pid 4101)')
  expect(w.kills).toEqual([4101])
  expect(w.live.size).toBe(0)
  expect(w.files.has(INFO)).toBe(false)
  expect(await web(w, 'stop')).toContain('No web board is running')
  expect(w.kills).toEqual([4101])
  const again = await web(w)
  expect(w.starts.length).toBe(2)
  expect(again).toContain('tok4102')
})

test('T-1829: a web.json whose process is gone is ignored and replaced', async () => {
  const w = world()
  w.files.set(INFO, JSON.stringify({ pid: 999, started: Date.now() - 60_000, port: 7, root: ROOT, urls: ['http://127.0.0.1:7/?token=old'], warning: '' }))
  const text = await web(w)
  expect(w.starts.length).toBe(1)
  expect(text).toContain('Started the web board')
  expect(text).not.toContain('token=old')
  expect(JSON.parse(w.files.get(INFO)!).pid).toBe(4101)
  // stop with a stale file: nothing to kill, the file goes
  w.files.set(INFO, JSON.stringify({ pid: 999, started: Date.now() - 60_000, port: 7, root: ROOT, urls: [], warning: '' }))
  expect(await web(w, 'stop')).toContain('No web board is running')
  expect(w.kills).toEqual([])
  expect(w.files.has(INFO)).toBe(false)
})

test('T-1829: where it cannot start (no bun), /symcc-web answers the one-line command; the next call still works', async () => {
  const w = world({ bun: false })
  const text = await web(w)
  expect(text).toContain('bun was not found')
  expect(text).toContain(`bun ${SCRIPT} --root ${ROOT}`)
  expect(w.files.has(INFO)).toBe(false)
  w.setBun(true)
  expect(await web(w)).toContain('Started the web board')
  expect(await web(w, 'nonsense')).toContain('Usage: /symcc-web')
})

test('T-1836: with the Node build there, /symcc-web starts it with the runtime symcc runs in, not bun; without it, bun and the source', async () => {
  const w = world({ bundle: true })
  expect(await web(w)).toContain('Started the web board')
  expect(w.starts[0]![0]).toBe(webRuntime())
  expect(w.starts[0]![0]).not.toBe('bun')
  expect(w.starts[0]!.slice(1, 5)).toEqual([BUNDLE, '--background', '--root', ROOT])
  const old = world()
  await web(old)
  expect(old.starts[0]!.slice(0, 3)).toEqual(['bun', SCRIPT, '--background'])
})

test('T-1836: the runtime is a real node or bun (or Electron run as Node), never the copilot or opencode program', () => {
  expect(webRuntime({ execPath: '/usr/local/bin/node', env: {} })).toBe('/usr/local/bin/node')
  expect(webRuntime({ execPath: '/Users/me/.bun/bin/bun', env: {} })).toBe('/Users/me/.bun/bin/bun')
  expect(webRuntime({ execPath: 'C:\\Program Files\\nodejs\\node.exe', env: {} })).toBe('C:\\Program Files\\nodejs\\node.exe')
  const electron = '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)'
  expect(webRuntime({ execPath: electron, env: { ELECTRON_RUN_AS_NODE: '1' } })).toBe(electron)
  expect(webRuntime({ execPath: '/opt/homebrew/bin/copilot', env: {} })).toBe('node')
  expect(webRuntime({ execPath: '/Users/me/.opencode/bin/opencode', env: {} })).toBe('node')
  expect(webRuntime({})).toBe('node')
  expect(webRuntime(undefined)).toBe('node')
})

test('T-1836: where the runtime is not found, /symcc-web answers the Node command to run by hand; the next call still works', async () => {
  const w = world({ bundle: true, bun: false })
  const text = await web(w)
  expect(text).toContain(`${webRuntime()} was not found`)
  expect(text).toContain(` ${BUNDLE} --root ${ROOT}`)
  expect(text).not.toContain('bun ')
  w.setBun(true)
  expect(await web(w)).toContain('Started the web board')
})

test('T-1829: /symcc-web is a command of every client, in /symcc-help', async () => {
  world()
  expect(COMMANDS().some(c => c.name === 'symcc-web' && c.argumentHint === '[stop]')).toBe(true)
  expect(manual('')).toContain('/symcc-web [stop]')
  expect(leadGuide()).toContain('/symcc-web')
})
