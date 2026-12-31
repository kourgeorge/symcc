// /symcc-web (T-1829): starts the web board once for the project and answers its URLs (with the token); a second call
// answers the same URLs without starting another; stop stops it and removes .symcc/web.json; a file whose process is
// gone is replaced; when it can't start, the answer is the one-line command. Runs on the fake Host: `bun ... --background`
// writes web.json as serve-web.ts does, `ps` answers from the live pids, `kill` ends one.
import { expect } from 'claude-code/testing'
import { emptyBoard } from '../engine/board'
import { runCommand, COMMANDS } from '../engine/app/symcc'
import { manual, leadGuide } from '../engine/app/manual'
import { S } from '../engine/app/state'
import { ownerPid, webAgents, webRuntime } from '../engine/app/web-board'
import { SYMCC_WORDS } from '../engine/host'
import { test } from './reset'
import { CHAT_LINE_MAX, narrowText } from '../engine/core/chat-text'
import { fakeHost, done } from './fake-host'

const ROOT = '/repo'
const INFO = `${ROOT}/.symcc/web.json`
const SCRIPT = '/plugin/src/hosts/web/serve-web.ts'
const BUNDLE = '/plugin/editor/serve-web.mjs'
const OWNER = 3333

function world(opts: { bun?: boolean; bundle?: boolean } = {}) {
  const files = new Map<string, string>([[`${ROOT}/.symcc/board.json`, JSON.stringify(emptyBoard())], [SCRIPT, '// serve-web']])
  if (opts.bundle) files.set(BUNDLE, '// serve-web built')
  const live = new Set<number>()
  const starts: string[][] = []
  const kills: number[] = []
  const sets: string[][] = []
  let tunnelSetting = false
  let setFails = ''
  let bun = opts.bun ?? true
  let nextPid = 4100
  const run = async (argv: readonly string[]) => {
    const a = [...argv]
    if (a.includes('--set-tunnel')) {
      sets.push(a)
      if (setFails) return done({ exitCode: 1, stderr: setFails })
      const on = a[a.indexOf('--set-tunnel') + 1] === 'on'
      const was = tunnelSetting
      tunnelSetting = on
      return done({ stdout: on ? (was ? 'The link from anywhere is already on.\n' : "The link from anywhere is on. Anyone with the Cloudflare link can run your agents; don't share it.\n") : 'The link from anywhere is off.\n' })
    }
    if (a.includes('--background')) {
      starts.push(a)
      if (!bun) return done({ exitCode: 127, stderr: `${a[0]}: command not found` })
      const pid = ++nextPid
      live.add(pid)
      const token = `tok${pid}`
      const owner = a.includes('--owner-pid') ? { owner: Number(a[a.indexOf('--owner-pid') + 1]) } : {}
      const cf = a.includes('--tunnel') || tunnelSetting ? [`https://abc-def.trycloudflare.com/?token=${token}`] : []
      const info = { pid, started: Date.now() - 1000, port: 5000 + pid, root: ROOT, urls: [`http://127.0.0.1:${5000 + pid}/?token=${token}`, `http://192.168.1.7:${5000 + pid}/?token=${token}`, ...cf], warning: 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.', ...owner }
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
    if (a[0] === 'mv') {
      const [from, to] = a.slice(-2) as [string, string]
      if (!files.has(from)) return done({ exitCode: 1, stderr: `no file ${from}` })
      files.set(to, files.get(from)!)
      files.delete(from)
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
  // T-1858: the program this session runs in (host.processes.self)
  w.host.processes = { self: () => ({ pid: OWNER, started: Date.now() - 60_000 }), alive: async () => undefined }
  return { ...w, files, live, starts, kills, sets, setBun: (on: boolean) => void (bun = on), failSets: (stderr: string) => void (setFails = stderr) }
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

test('T-2140: typed on a web tab, /symcc-disable here is refused with one line and turns nothing off; without the flag it turns this window off', async () => {
  const w = world()
  for (const args of ['here', ' HERE ']) {
    const said = (await runCommand(w.host, 'symcc-disable', args, { web: true }))!.text
    expect(said).toBe('/symcc-disable here only works in an editor window or terminal; /symcc-disable turns symcc off for the whole project.')
  }
  expect(S.offHere).toBe(false)
  expect((await runCommand(w.host, 'symcc-disable', 'here'))!.text).not.toContain('only works in an editor window')
  expect(S.offHere).toBe(true)
})

const KEY_HINTS = [/\bEnter\b/, /\bEsc\b/, /↑↓/, / t tasks/, /\bb back\b/, /\bp on its page\b/, /press g\b/, /the c tab\b/, /button \(g\)/, /\bdisable here\b/, /off here\b/]

test('T-2140: on a web tab /symcc-help, the scouts, settings and board answers have no keyboard hints and no "here"; without the flag they are as before', async () => {
  const w = world()
  w.host.ui = { ...w.host.ui, open: async () => ({ isPlaced: true }) }
  const ask = async (command: string, args: string, web: boolean) => (await runCommand(w.host, command, args, web ? { web: true } : {}))!.text
  const help = await ask('symcc-help', '', true)
  expect(KEY_HINTS.filter(k => k.test(help)).map(String)).toEqual([])
  expect(help).toContain('/symcc-disable: disable symcc for this project')
  expect(help).toContain('nothing needs a key')
  expect(help).toBe(manual('', w.host.features, true))
  const scouts = await ask('symcc-scout', '', true)
  expect(scouts).toBe('Scouts opened.')
  expect(await ask('symcc-settings', '', true)).toBe('Settings opened.')
  expect(await ask('symcc', '', true)).toBe('Board opened.')
  const plain = await ask('symcc-help', '', false)
  expect(plain).toBe(manual('', w.host.features))
  expect(KEY_HINTS.filter(k => !k.test(plain)).map(String)).toEqual([])
  expect(await ask('symcc-scout', '', false)).toBe('Scouts opened: Enter opens a scout, t tasks, b goes back to the tasks.')
  expect(await ask('symcc-settings', '', false)).toBe('Settings opened: Enter on a row changes it, t tasks, s scouts, b goes back to the tasks.')
  expect(await ask('symcc', '', false)).toContain('Board opened: ↑↓ to move, Enter to open')
  // a host with no panel: the web flag changes only the "here" lines
  expect(manual('', { ...w.host.features, panel: false }, true)).not.toContain('disable here')
  expect(manual('', { ...w.host.features, panel: false }, true)).toContain('There is no board panel here')
})

test('T-2141: on a web tab /symcc-help answers narrow lines: no indents, no padded columns, none wider than the chat shape; without the flag it is the terminal manual', async () => {
  const w = world()
  const wide = (l: string) => /^\s|\S {2,}\S/.test(l) || l.length > CHAT_LINE_MAX
  const words = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/(\S):(?= )/g, '$1')
  for (const topic of ['', 'commands', 'tasks', 'lead', 'workers', 'scouts', 'safety', 'nope']) {
    for (const features of [w.host.features, { ...w.host.features, panel: false }]) {
      expect(manual(topic, features, true).split('\n').filter(wide)).toEqual([])
      // the reflow keeps every word of the text it narrows, in the same order
      const plain = manual(topic, features)
      expect(plain.split('\n').some(wide)).toBe(topic !== 'nope')
      expect(narrowText(plain).split('\n').filter(wide)).toEqual([])
      expect(words(narrowText(plain))).toBe(words(plain))
    }
  }
  const help = (await runCommand(w.host, 'symcc-help', '', { web: true }))!.text
  expect(help).toBe(manual('', w.host.features, true))
  expect(help).toContain('\n/symcc tasks: list the open tasks in the chat')
  expect(help).toContain('\npaused: stop every worker and scout now, start nothing new\n')
  expect(help).toContain('\n---\nevery_minutes: 60\nmodel: sonnet\n---\n')
  expect(help).toContain('\n\nScouts\nA scout is a file')
  expect((await runCommand(w.host, 'symcc-help', 'scouts', { opens: false }))!.text).toBe(manual('scouts', w.host.features, true))
  const plain = (await runCommand(w.host, 'symcc-help', ''))!.text
  expect(plain).toBe(manual('', w.host.features))
  expect(plain).toContain('/symcc-disable             disable symcc for this project')
})

test('T-2139: typed on a web tab, /symcc-web stop is refused and stops nothing; other words still run; without the flag it stops', async () => {
  const w = world()
  await web(w)
  for (const args of ['stop', ' STOP ', 'stop --tunnel']) {
    const said = (await runCommand(w.host, 'symcc-web', args, { web: true }))!.text
    expect(said).toBe('That would close this page. Run /symcc-web stop on the computer.')
  }
  expect(w.kills).toEqual([])
  expect(w.files.has(INFO)).toBe(true)
  expect((await runCommand(w.host, 'symcc-web', '', { opens: false }))!.text).toContain('already running')
  expect((await runCommand(w.host, 'symcc-web', 'tunnel on', { web: true }))!.text).toContain('The link from anywhere is on.')
  expect(await web(w, 'stop')).toContain('Stopped the web board (pid 4101)')
  expect(w.kills).toEqual([4101])
})

test('T-2161: typed on a web tab, /symcc-web bind is refused with one line and starts nothing', async () => {
  const w = world()
  for (const args of ['bind', ' BIND ', 'bind --tunnel']) {
    const said = (await runCommand(w.host, 'symcc-web', args, { web: true }))!.text
    expect(said).toBe("This page is already a web board. To show a client's own chat on the web, run /symcc-web bind on the computer, in that client.")
    expect(said.includes('Update the symcc extension')).toBe(false)
    expect(said.includes('VS Code serves')).toBe(false)
  }
  expect(w.files.has(INFO)).toBe(false)
  expect(w.kills).toEqual([])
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

test('T-2006: a board still running after the stop wait keeps web.json and says so; a following /symcc-web starts no second board', async () => {
  const w = world()
  await web(w)
  const run = w.host.run
  // kill is recorded but the server keeps running (it is still saving)
  w.host.run = async (argv, o) => (argv[0] === 'kill' ? (w.kills.push(Number(argv[1])), done()) : run(argv, o))
  const said = await web(w, 'stop')
  expect(said).toContain('Asked the web board (pid 4101) to stop; it is still running after 5 s. Run /symcc-web stop again in a moment.')
  expect(said).not.toContain('Stopped')
  expect(w.kills).toEqual([4101])
  expect(w.files.has(INFO)).toBe(true)
  expect(await web(w)).toContain('already running')
  expect(w.starts.length).toBe(1)
  // once it really ends, the next stop says Stopped and removes web.json
  w.host.run = run
  expect(await web(w, 'stop')).toContain('Stopped the web board (pid 4101)')
  expect(w.files.has(INFO)).toBe(false)
})

test('T-2006: a kill that fails keeps web.json and says why; the next stop still works', async () => {
  const w = world()
  await web(w)
  const run = w.host.run
  w.host.run = async (argv, o) => (argv[0] === 'kill' ? done({ exitCode: 1, stderr: 'Operation not permitted\n' }) : run(argv, o))
  expect(await web(w, 'stop')).toBe('Could not stop the web board (pid 4101): Operation not permitted.')
  expect(w.files.has(INFO)).toBe(true)
  expect(w.live.has(4101)).toBe(true)
  expect(w.starts.length).toBe(1)
  w.host.run = run
  expect(await web(w, 'stop')).toContain('Stopped the web board (pid 4101)')
  expect(w.files.has(INFO)).toBe(false)
})

/** T-1986: web.json of a board a VS Code window serves on its own serve (src/hosts/web/web-bind.ts) */
function boundWorld() {
  const w = world()
  const pid = 7777
  w.live.add(pid)
  const urls = ['http://127.0.0.1:6100/?token=bnd', 'http://192.168.1.7:6100/?token=bnd']
  w.files.set(INFO, JSON.stringify({ pid, started: Date.now() - 1000, port: 6100, root: ROOT, urls, warning: 'Anyone on your network who has this link can control the board.', bound: true }))
  return { ...w, pid, urls }
}

test('T-1986: /symcc-web stop on a board bound to VS Code never signals its pid (the extension host) and says to stop it from VS Code', async () => {
  const w = boundWorld()
  const said = await web(w, 'stop')
  expect(said).toContain('bound to VS Code')
  expect(said).toContain('symcc: Stop web board')
  expect(w.kills).toEqual([])
  expect(w.live.has(w.pid)).toBe(true)
  expect(w.files.has(INFO)).toBe(true)
  await web(w, 'stop')
  expect(w.kills).toEqual([])
})

test('T-1986: /symcc-web (and keep) on a board bound to VS Code says so and shows its links; it starts no other board', async () => {
  const w = boundWorld()
  for (const args of ['', 'keep']) {
    const said = await web(w, args)
    expect(said).toContain('bound to VS Code')
    for (const u of w.urls) expect(said).toContain(u)
    expect(said).toContain('VS Code window closes')
  }
  expect(w.starts).toEqual([])
  expect(JSON.parse(w.files.get(INFO)!).bound).toBe(true)
})

test('T-1986: a bound web.json whose window is gone is stale: /symcc-web starts its own board', async () => {
  const w = boundWorld()
  w.live.delete(w.pid)
  expect(await web(w, 'stop')).toContain('No web board is running')
  expect(w.kills).toEqual([])
  w.files.set(INFO, JSON.stringify({ pid: w.pid, started: 1, port: 6100, root: ROOT, urls: w.urls, warning: '', bound: true }))
  expect(await web(w)).toContain('Started the web board')
  expect(w.starts.length).toBe(1)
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
  expect(text).not.toContain('install Node')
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
  expect(text).toContain('install Node (https://nodejs.org), then run /symcc-web again')
  w.setBun(true)
  expect(await web(w)).toContain('Started the web board')
})

type Proc = { execPath?: string; env?: Record<string, string | undefined>; ppid?: number }
/** Runs `f` with symcc's runtime seen as `p` (webRuntime reads globalThis.process), then puts the real one back. */
async function asRuntime<T>(p: Proc, f: () => Promise<T>): Promise<T> {
  const g = globalThis as { process?: Proc }
  const real = g.process
  g.process = p
  try {
    return await f()
  } finally {
    g.process = real
  }
}

test('T-1837: when the start fails inside the editor\'s Electron, the by-hand command is node, not the Electron program; node and bun stay', async () => {
  const electron = '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)'
  // the start fails (non-zero exit)
  const w = world({ bundle: true, bun: false })
  const text = await asRuntime({ execPath: electron, env: { ELECTRON_RUN_AS_NODE: '1' } }, () => web(w))
  expect(w.starts[0]![0]).toBe(electron)
  const line = text.split('\n').find(l => l.includes('--root'))!.trim()
  expect(line).toBe(`node ${BUNDLE} --root ${ROOT}`)
  expect(text).not.toContain(`'${electron}' ${BUNDLE}`)
  // the start writes no web.json
  const quiet = world({ bundle: true })
  const noInfo = await asRuntime({ execPath: electron, env: { ELECTRON_RUN_AS_NODE: '1' } }, async () => {
    quiet.files.delete(INFO)
    const run = quiet.host.run
    quiet.host.run = async (argv, o) => (argv.includes('--background') ? done() : run(argv, o))
    return web(quiet)
  })
  expect(noInfo).toContain('wrote no')
  expect(noInfo.split('\n').find(l => l.includes('--root'))!.trim()).toBe(`node ${BUNDLE} --root ${ROOT}`)
  // a real node or bun stays as it is
  for (const exe of ['/usr/local/bin/node', '/Users/me/.bun/bin/bun']) {
    const n = world({ bundle: true, bun: false })
    const t = await asRuntime({ execPath: exe, env: {} }, () => web(n))
    expect(t.split('\n').find(l => l.includes('--root'))!.trim()).toBe(`${exe} ${BUNDLE} --root ${ROOT}`)
  }
  // the next call still works
  w.setBun(true)
  expect(await asRuntime({ execPath: electron, env: { ELECTRON_RUN_AS_NODE: '1' } }, () => web(w))).toContain('Started the web board')
})

test('T-1829: /symcc-web is a command of every client, in /symcc-help', async () => {
  world()
  expect(COMMANDS().some(c => c.name === 'symcc-web' && c.argumentHint === '[keep|stop|bind|--tunnel|tunnel on|off]' && c.description.includes('keep') && c.description.includes('tunnel on|off'))).toBe(true)
  expect(manual('')).toContain('/symcc-web [keep|stop|bind|--tunnel|tunnel on|off]')
  expect(leadGuide()).toContain('/symcc-web')
  // T-1995: both say a board VS Code serves stops only from VS Code
  expect(manual('')).toContain('symcc: Stop web board')
  expect(leadGuide()).toContain('stops only with symcc: Stop web board in VS Code')
})

const optionOf = (argv: string[], name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)

test("T-1843: /symcc-web from Claude Code starts the web board on claude's agents, and keeps its chat in .symcc/web", async () => {
  const w = world()
  S.W = { ...SYMCC_WORDS, updateWith: 'claude' }
  expect(await web(w)).toContain('Started the web board')
  expect(optionOf(w.starts[0]!, '--agents')).toBe('claude')
  expect(optionOf(w.starts[0]!, '--state-dir')).toBe(`${ROOT}/.symcc/web`)
})

test("T-1843: from Copilot CLI it passes copilot; from VS Code the window's own agents; from OpenCode (or a host that says nothing) no --agents, so Cursor's", async () => {
  const copilot = world()
  S.W = { ...SYMCC_WORDS, updateWith: 'copilot' }
  await web(copilot)
  expect(optionOf(copilot.starts[0]!, '--agents')).toBe('copilot')
  const opencode = world()
  S.W = { ...SYMCC_WORDS, updateWith: 'opencode' }
  await asRuntime({ env: { SYMCC_SERVE_AGENTS: 'claude' } }, () => web(opencode))
  expect(opencode.starts[0]!.includes('--agents')).toBe(false)
  const vscode = world()
  S.W = { ...SYMCC_WORDS, updateWith: '' }
  await asRuntime({ env: { SYMCC_SERVE_AGENTS: 'copilot' } }, () => web(vscode))
  expect(optionOf(vscode.starts[0]!, '--agents')).toBe('copilot')
  // a host that is no editor's serve says nothing: Cursor's, which serve-web explains in the chat
  expect(webAgents('', { env: {} })).toBe(undefined)
  expect(webAgents('', undefined)).toBe(undefined)
  expect(webAgents('claude', undefined)).toBe('claude')
})

test('T-1858: /symcc-web passes the session\'s program as --owner-pid; /symcc-web keep passes none; any other argument gives the usage line', async () => {
  const w = world()
  const text = await web(w)
  expect(optionOf(w.starts[0]!, '--owner-pid')).toBe(String(OWNER))
  expect(text).toContain('It stops when the session that started it ends; /symcc-web keep keeps it running.')
  await web(w, 'stop')
  const kept = await web(w, 'keep')
  expect(w.starts.length).toBe(2)
  expect(w.starts[1]!.includes('--owner-pid')).toBe(false)
  expect(kept).toContain('It keeps running until /symcc-web stop.')
  for (const bad of ['nonsense', 'keep stop', 'start']) expect(await web(w, bad)).toContain('Usage: /symcc-web [keep|stop|bind|--tunnel|tunnel on|off]')
  expect(w.starts.length).toBe(2)
  // the next call still works
  expect(await web(w, 'keep')).toContain('already running')
})

test('T-1858: a second /symcc-web keeps the first owner; /symcc-web keep on a running board with an owner drops it from web.json and says so', async () => {
  const w = world()
  await web(w)
  expect(JSON.parse(w.files.get(INFO)!).owner).toBe(OWNER)
  // another session (another program) asks: same links, same owner
  w.host.processes = { self: () => ({ pid: 4444, started: Date.now() }), alive: async () => undefined }
  const second = await web(w)
  expect(w.starts.length).toBe(1)
  expect(second).toContain('tok4101')
  expect(second).toContain('It stops when the session that started it ends')
  expect(JSON.parse(w.files.get(INFO)!).owner).toBe(OWNER)
  const kept = await web(w, 'keep')
  expect(w.starts.length).toBe(1)
  expect(kept).toContain('tok4101')
  expect(kept).toContain('Switched it to keep running')
  const after = JSON.parse(w.files.get(INFO)!)
  expect(after.owner).toBe(undefined)
  expect(after.pid).toBe(4101)
  expect(after.urls[0]).toContain('tok4101')
  expect(await web(w, 'keep')).toContain('It keeps running until /symcc-web stop.')
  expect(await web(w)).toContain('It keeps running until /symcc-web stop.')
})

test('T-2185: /symcc-web keep on a running board with an owner chmods the new web.json 600 before the rename; a failed chmod keeps the old file and leaves no temp', async () => {
  const w = world()
  await web(w)
  const real = w.host.run
  const runs: string[][] = []
  w.host.run = async (argv, opts) => {
    runs.push([...argv])
    return real(argv, opts)
  }
  expect(await web(w, 'keep')).toContain('Switched it to keep running')
  const chmod = runs.findIndex(a => a[0] === 'chmod')
  const mv = runs.findIndex(a => a[0] === 'mv' && a[a.length - 1] === INFO)
  expect(chmod >= 0 && mv > chmod).toBe(true)
  expect(runs[chmod]!.slice(0, 2)).toEqual(['chmod', '600'])
  expect(runs[chmod]![2]).toBe(runs[mv]![runs[mv]!.length - 2])
  expect(JSON.parse(w.files.get(INFO)!).owner).toBe(undefined)
  // a failed chmod: web.json keeps its owner, no temp file is left, the answer says it couldn't switch
  const w2 = world()
  await web(w2)
  const real2 = w2.host.run
  w2.host.run = async (argv, opts) => (argv[0] === 'chmod' ? done({ exitCode: 1, stderr: 'chmod: not permitted' }) : real2(argv, opts))
  expect(await web(w2, 'keep')).toContain('Could not switch it to keep running')
  expect(JSON.parse(w2.files.get(INFO)!).owner).toBe(OWNER)
  expect([...w2.files.keys()].filter(k => k.startsWith(`${ROOT}/.symcc/`) && k !== INFO && !k.endsWith('board.json'))).toEqual([])
  // Windows (no chmod on PATH, no POSIX modes): keep runs no chmod and still switches
  const w3 = world()
  await web(w3)
  const real3 = w3.host.run
  const env3 = w3.host.env
  const runs3: string[][] = []
  w3.host.env = async name => (name === 'OS' ? 'Windows_NT' : env3(name))
  w3.host.run = async (argv, opts) => {
    runs3.push([...argv])
    return argv[0] === 'chmod' ? Promise.reject(new Error('spawn chmod ENOENT')) : real3(argv, opts)
  }
  expect(await web(w3, 'keep')).toContain('Switched it to keep running')
  expect(runs3.some(a => a[0] === 'chmod')).toBe(false)
  expect(JSON.parse(w3.files.get(INFO)!).owner).toBe(undefined)
})

test("T-1858: a host that can't tell its program starts the board with no owner and says it keeps running", async () => {
  const w = world()
  delete w.host.processes
  const text = await web(w)
  expect(w.starts[0]!.includes('--owner-pid')).toBe(false)
  expect(text).toContain("It keeps running until /symcc-web stop (this client can't tell which program runs this session).")
})

test("T-1858: in VS Code and Cursor the owner is the editor serve's parent (the window's extension host), not serve, which restarts on a settings change", async () => {
  const w = world()
  S.W = { ...SYMCC_WORDS, updateWith: '' }
  await asRuntime({ env: { SYMCC_SERVE_AGENTS: 'copilot' }, ppid: 2222 }, () => web(w))
  expect(optionOf(w.starts[0]!, '--owner-pid')).toBe('2222')
  // with no parent to name, no owner (it runs until stop), never serve itself
  expect(await ownerPid(w.host, '', { env: { SYMCC_SERVE_AGENTS: 'claude' } })).toBe(undefined)
  // the Node CLI (no serve) and the other clients keep their own program
  expect(await ownerPid(w.host, '', { env: {}, ppid: 2222 })).toBe(OWNER)
  expect(await ownerPid(w.host, 'copilot', { env: { SYMCC_SERVE_AGENTS: 'copilot' }, ppid: 2222 })).toBe(OWNER)
})

test('T-1988: /symcc-web bind asks an editor that can bind to serve this chat on the web; it starts and stops no board of its own', async () => {
  const w = world()
  let asked = 0
  w.host.webBind = () => (asked++, true)
  const said = await web(w, 'bind')
  expect(asked).toBe(1)
  expect(said).toContain('VS Code serves this chat on the web for this machine and phones on the same Wi-Fi, and posts the links in this chat.')
  expect(said).not.toContain('asks who can open')
  expect(said).toContain('same chat')
  expect(said).toContain('symcc: Stop web board')
  expect(w.starts).toEqual([])
  expect(w.kills).toEqual([])
  // the next call still works, and bind again asks again (the editor shows the running board's links)
  expect(await web(w, 'BIND ')).toContain('VS Code serves this chat')
  expect(asked).toBe(2)
  expect(await web(w)).toContain('Started the web board')
})

test("T-1988: /symcc-web bind with an editor extension too old to bind says to update it, and starts nothing", async () => {
  const w = world()
  w.host.webBind = () => false
  const said = await web(w, 'bind')
  expect(said).toContain('Update the symcc extension to bind')
  expect(said).toContain('/symcc-web starts a web board with its own lead')
  expect(w.starts).toEqual([])
})

test('T-1988: /symcc-web bind from a client with no editor and no chat to bind (OpenCode, Copilot CLI) says it works from VS Code/Cursor and Claude Code only for now', async () => {
  const w = world()
  delete w.host.webBind
  const said = await web(w, 'bind')
  expect(said).toContain('bind works from VS Code/Cursor and Claude Code only for now')
  expect(w.starts).toEqual([])
  expect(w.files.has(INFO)).toBe(false)
})

test("T-2027: /symcc-web tunnel on|off sets the web board's tunnel setting through serve-web --set-tunnel, warning once; it starts no board", async () => {
  const w = world()
  const on = await web(w, 'tunnel on')
  expect(w.sets).toEqual([['bun', SCRIPT, '--set-tunnel', 'on']])
  expect(on).toContain("Anyone with the Cloudflare link can run your agents; don't share it.")
  expect(await web(w, 'tunnel on')).toContain('already on')
  expect(await web(w, 'TUNNEL off')).toContain('off')
  expect(w.sets.at(-1)).toEqual(['bun', SCRIPT, '--set-tunnel', 'off'])
  expect(w.starts).toEqual([])
  for (const bad of ['tunnel', 'tunnel maybe', 'tunnel on off', 'stop --tunnel', 'bind --tunnel']) expect(await web(w, bad)).toContain('Usage: /symcc-web')
  expect(w.starts).toEqual([])
})

test("T-2042: /symcc-web tunnel on says why serve-web couldn't write the setting, and the command to run; the next call still works", async () => {
  const w = world()
  w.failSets('symcc web: could not write /home/me/.symcc/web-settings.json: EACCES\n')
  const said = await web(w, 'tunnel on')
  expect(w.sets).toEqual([['bun', SCRIPT, '--set-tunnel', 'on']])
  expect(said).toContain('Could not change the setting from here (symcc web: could not write /home/me/.symcc/web-settings.json: EACCES)')
  expect(said).toContain(`bun ${SCRIPT} --root ${ROOT} --set-tunnel on`)
  expect(said).not.toContain('Bun v')
  w.failSets('')
  expect(await web(w, 'tunnel on')).toContain("don't share it")
  expect(w.starts).toEqual([])
})

test('T-2042: /symcc-web tunnel on with serve-web missing says it is missing and runs nothing', async () => {
  const w = world()
  w.files.delete(SCRIPT)
  const said = await web(w, 'tunnel on')
  expect(said).toContain(`(${SCRIPT} is missing)`)
  expect(said).toContain('--set-tunnel on')
  expect(w.sets).toEqual([])
  expect(w.starts).toEqual([])
})

test('T-2042: /symcc-web tunnel on|off with a web board running says the running board keeps its links', async () => {
  const w = world()
  await web(w)
  const on = await web(w, 'tunnel on')
  expect(on).toContain('The running web board keeps its links')
  expect(on).toContain('/symcc-web stop, then /symcc-web')
  expect(await web(w, 'tunnel off')).toContain('The running web board keeps its links')
  expect(w.starts.length).toBe(1)
})

test('T-2156: /symcc-web tunnel off typed on a web tab, with a board running, says to stop it on the computer; off the web it does not', async () => {
  const w = world()
  await web(w)
  const said = (await runCommand(w.host, 'symcc-web', 'tunnel off', { web: true }))!.text
  expect(said).toContain('The running web board keeps its links; on the computer, /symcc-web stop, then /symcc-web, starts it with the new setting.')
  expect(await web(w, 'tunnel on')).not.toContain('on the computer')
  expect(w.starts.length).toBe(1)
  expect(w.kills).toEqual([])
})

test('T-2027: /symcc-web --tunnel (and keep --tunnel) starts with --tunnel and shows the Cloudflare link last, marked; a plain start passes none', async () => {
  const w = world()
  const plain = await web(w)
  expect(w.starts[0]!.includes('--tunnel')).toBe(false)
  expect(plain).not.toContain('trycloudflare')
  // on a running board without one, --tunnel says how to get one and starts nothing
  const again = await web(w, '--tunnel')
  expect(w.starts.length).toBe(1)
  expect(again.split('\n')[1]).toBe('Tunnel: none. This board started without one; /symcc-web stop, then /symcc-web --tunnel starts it with one.')
  await web(w, 'stop')
  const said = await web(w, '--tunnel')
  expect(w.starts[1]!.includes('--tunnel')).toBe(true)
  const lines = said.split('\n').filter(l => l.startsWith('  http'))
  expect(lines.at(-1)).toMatch(/^ {2}https:\/\/abc-def\.trycloudflare\.com\/\?token=tok\d+ \(anywhere, via Cloudflare\)$/)
  await web(w, 'stop')
  await web(w, 'keep --tunnel')
  expect(w.starts[2]!.includes('--tunnel')).toBe(true)
  expect(w.starts[2]!.includes('--owner-pid')).toBe(false)
})

// T-2069: the missing-cloudflared note as serve-web.ts and web-bind.ts put it in web.json (web-tunnel.ts's missingLine on macOS)
const LAN = 'Anyone on your network who has this link can control the board.'
const MISSING = 'No link from anywhere: cloudflared is not installed (brew install cloudflared); the board runs on this machine and Wi-Fi only.'
const count = (text: string, part: string) => text.split(part).length - 1

test('T-2069: /symcc-web --tunnel on a bound board without cloudflared says "Tunnel: none." second, with the install and the VS Code stop step, once', async () => {
  const w = boundWorld()
  const info = JSON.parse(w.files.get(INFO)!)
  w.files.set(INFO, JSON.stringify({ ...info, warning: `${LAN} ${MISSING}` }))
  for (const args of ['--tunnel', '']) {
    const said = await web(w, args)
    const lines = said.split('\n')
    expect(lines[1]).toBe('Tunnel: none. cloudflared is not installed: run brew install cloudflared, then symcc: Stop web board in VS Code and /symcc-web --tunnel again.')
    expect(count(said, 'cloudflared is not installed')).toBe(1)
    expect(said).toContain(LAN)
    for (const u of w.urls) expect(said).toContain(u)
  }
  // a bound board with no tunnel note and --tunnel: it started without one
  w.files.set(INFO, JSON.stringify({ ...info, warning: LAN }))
  expect((await web(w, '--tunnel')).split('\n')[1]).toBe('Tunnel: none. This board started without one; symcc: Stop web board in VS Code, then /symcc-web --tunnel starts it with one.')
  // no address in time
  w.files.set(INFO, JSON.stringify({ ...info, warning: `${LAN} No link from anywhere yet: cloudflared gave no address in time.` }))
  const late = await web(w, '--tunnel')
  expect(late.split('\n')[1]).toBe('Tunnel: none yet. cloudflared gave no address in time; see the log.')
  expect(count(late, 'no address in time')).toBe(1)
  expect(w.starts).toEqual([])
})

test('T-2069: /symcc-web --tunnel on a running board without a tunnel link says "Tunnel: none." second with the /symcc-web stop step; the next call still works', async () => {
  const w = world()
  await web(w)
  for (const args of ['--tunnel', 'keep --tunnel']) {
    const said = await web(w, args)
    const lines = said.split('\n')
    expect(lines[0]).toContain('already running')
    expect(lines[1]).toBe('Tunnel: none. This board started without one; /symcc-web stop, then /symcc-web --tunnel starts it with one.')
    expect(lines[2]).toMatch(/^ {2}http:\/\/127\.0\.0\.1:/)
  }
  expect(w.starts.length).toBe(1)
  // the running board's web.json says cloudflared is missing: that line instead, said once
  const info = JSON.parse(w.files.get(INFO)!)
  w.files.set(INFO, JSON.stringify({ ...info, warning: `${LAN} ${MISSING}` }))
  const missing = await web(w, '--tunnel')
  expect(missing.split('\n')[1]).toBe('Tunnel: none. cloudflared is not installed: run brew install cloudflared, then /symcc-web stop and /symcc-web --tunnel again.')
  expect(count(missing, 'cloudflared is not installed')).toBe(1)
})

test('T-2069: a fresh /symcc-web --tunnel start that got no tunnel link says "Tunnel: none." second', async () => {
  const w = world()
  const run = w.host.run
  w.host.run = async (argv, o) => {
    const r = await run(argv, o)
    if (argv.includes('--background')) {
      const info = JSON.parse(w.files.get(INFO)!)
      w.files.set(INFO, JSON.stringify({ ...info, urls: info.urls.filter((u: string) => !u.includes('trycloudflare')), warning: `${LAN} ${MISSING}` }))
    }
    return r
  }
  const said = await web(w, '--tunnel')
  expect(said.split('\n')[0]).toContain('Started the web board')
  expect(said.split('\n')[1]).toBe('Tunnel: none. cloudflared is not installed: run brew install cloudflared, then /symcc-web stop and /symcc-web --tunnel again.')
  expect(count(said, 'cloudflared is not installed')).toBe(1)
})

test('T-2069: with a trycloudflare link there is no Tunnel line; without --tunnel the answer is as before', async () => {
  const w = world()
  const plain = await web(w)
  expect(plain).not.toContain('Tunnel:')
  expect(plain.split('\n')[1]).toBe('  http://127.0.0.1:9101/?token=tok4101')
  const again = await web(w)
  expect(again).not.toContain('Tunnel:')
  expect(again.split('\n')[1]).toBe('  http://127.0.0.1:9101/?token=tok4101')
  await web(w, 'stop')
  const withLink = await web(w, '--tunnel')
  expect(withLink).toContain('trycloudflare.com')
  expect(withLink).not.toContain('Tunnel:')
  expect(await web(w, '--tunnel')).not.toContain('Tunnel:')
  const b = boundWorld()
  expect(await web(b)).not.toContain('Tunnel:')
})
