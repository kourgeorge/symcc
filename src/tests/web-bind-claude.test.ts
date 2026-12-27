// T-2067: /symcc-web bind in Claude Code (host.chatBind): it starts the helper (src/hosts/vscode/claude-bind.ts) that
// serves this session's chat as the web board, and takes the page's asks from <data dir>/web-bind/in once each
// (src/engine/app/chat-bind.ts): a message goes to the chat with chatBind.say exactly once, its answer to out/. stop
// stops the helper, never Claude Code's own pid. Runs on the fake Host: the helper's `--background` start writes
// web.json as web-bind.ts does, `ps` answers from the live pids, `kill` ends one.
import { expect } from 'claude-code/testing'
import { emptyBoard } from '../engine/board'
import { runCommand } from '../engine/app/symcc'
import { S } from '../engine/app/state'
import { endChatBind, pollChatBind } from '../engine/app/chat-bind'
import { test } from './reset'
import { fakeHost, done } from './fake-host'

const ROOT = '/repo'
const INFO = `${ROOT}/.symcc/web.json`
const DIR = `${ROOT}/.symcc/web-bind`
const SCRIPT = '/plugin/src/hosts/vscode/claude-bind.ts'
const LOG = '/home/me/.claude/projects/-repo/s1.jsonl'
const OWNER = 3333

function world(o: { tunnel?: boolean; drop?: string } = {}) {
  const files = new Map<string, string>([[`${ROOT}/.symcc/board.json`, JSON.stringify(emptyBoard())], [SCRIPT, '// claude-bind']])
  const live = new Set<number>([OWNER])
  const starts: string[][] = []
  const kills: number[] = []
  const said: string[] = []
  const ticks: (() => void)[] = []
  let nextPid = 4100
  const run = async (argv: readonly string[]) => {
    const a = [...argv]
    if (a.includes('--background')) {
      starts.push(a)
      const pid = ++nextPid
      live.add(pid)
      const token = `tok${pid}`
      const cf = o.tunnel ? [`https://abc-def.trycloudflare.com/?token=${token}`] : []
      const info = { pid, started: Date.now() - 1000, port: 5000 + pid, root: ROOT, urls: [`http://127.0.0.1:${5000 + pid}/?token=${token}`, ...cf], warning: '', bound: true, client: 'claude', owner: Number(a[a.indexOf('--owner-pid') + 1]) }
      files.set(a[a.indexOf('--info') + 1]!, JSON.stringify(info))
      return done({ stdout: `symcc board bound to Claude Code for ${ROOT}:\n` })
    }
    if (a[0] === 'ps') return live.has(Number(a[a.indexOf('-p') + 1])) ? done({ stdout: '00:01\n' }) : done({ exitCode: 1 })
    if (a[0] === 'kill') {
      kills.push(Number(a[1]))
      live.delete(Number(a[1]))
      files.delete(INFO)
      return done()
    }
    if (a[0] === 'rm') {
      files.delete(a[a.length - 1]!)
      return done()
    }
    if (a[0] === 'mv') {
      const [from, to] = a.slice(-2) as [string, string]
      if (!files.has(from)) return done({ exitCode: 1 })
      files.set(to, files.get(from)!)
      files.delete(from)
      return done()
    }
    return done()
  }
  const timer = { cancel: () => undefined }
  const w = fakeHost({
    run,
    clock: { every: (_ms, fn) => (ticks.push(fn), timer) },
    fs: {
      read: async p => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p, text) => void files.set(p, text),
      exists: async p => files.has(p),
      list: async p => [...files.keys()].filter(f => f.startsWith(`${p}/`) && !f.slice(p.length + 1).includes('/')).map(f => ({ name: f.slice(p.length + 1), kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false })),
      stat: async p => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return { kind: 'file', size: files.get(p)!.length, mtimeMs: 0, isLink: false }
      },
    },
  })
  w.host.chatBind = { log: async () => LOG, say: async text => (said.push(text), o.drop) }
  S.root = ROOT
  S.me = 'me'
  S.writing = Promise.resolve()
  S.W = { ...S.W, app: 'Claude Code' }
  w.host.processes = { self: () => ({ pid: OWNER, started: Date.now() - 60_000 }), alive: async () => undefined }
  return { ...w, files, live, starts, kills, said, ticks }
}

const web = async (w: ReturnType<typeof world>, args = '') => (await runCommand(w.host, 'symcc-web', args))!.text

test('T-2067: /symcc-web bind in Claude Code starts the helper for this session’s chat and answers its links; no "VS Code/Cursor only"', async () => {
  const w = world()
  const said = await web(w, 'bind')
  expect(w.starts.length).toBe(1)
  const a = w.starts[0]!
  expect(a.slice(0, 5)).toEqual(['bun', SCRIPT, '--background', '--root', ROOT])
  expect(a[a.indexOf('--dir') + 1]).toBe(DIR)
  expect(a[a.indexOf('--chat-log') + 1]).toBe(LOG)
  expect(a[a.indexOf('--owner-pid') + 1]).toBe(String(OWNER))
  expect(said).toContain("Bound this Claude Code session's chat to the web board (pid 4101")
  expect(said).toContain('http://127.0.0.1:9101/?token=tok4101')
  expect(said).toContain('Permission prompts stay in the terminal')
  expect(said).not.toContain('VS Code/Cursor only')
  expect(said).not.toContain('Warning')
  // a second bind answers the same board, and plain /symcc-web says it is bound
  expect(await web(w, 'bind')).toContain('already bound')
  expect(await web(w)).toContain("bound to a Claude Code session's chat")
  expect(w.starts.length).toBe(1)
})

test('T-2067: a message the page left reaches the chat exactly once; its answer is written for the page; a drop is said', async () => {
  const w = world()
  await web(w, 'bind')
  expect(w.ticks.length).toBe(1)
  w.files.set(`${DIR}/in/1.json`, JSON.stringify({ kind: 'say', text: 'Add a CSV export' }))
  w.files.set(`${DIR}/in/2.json.tmp`, 'half')
  await pollChatBind(w.host)
  await pollChatBind(w.host)
  expect(w.said).toEqual(['Add a CSV export'])
  expect(w.files.has(`${DIR}/in/1.json`)).toBe(false)
  expect(JSON.parse(w.files.get(`${DIR}/out/1.json`)!)).toEqual({ ok: true, text: '' })
  // two at once (as the ticker could call it) still take it once
  w.files.set(`${DIR}/in/3.json`, JSON.stringify({ kind: 'say', text: 'and tests' }))
  await Promise.all([pollChatBind(w.host), pollChatBind(w.host)])
  await pollChatBind(w.host)
  expect(w.said).toEqual(['Add a CSV export', 'and tests'])
})

test("T-2067: a message the chat doesn't take answers why; a command not symcc's is not sent", async () => {
  const w = world({ drop: 'a hook said no' })
  await web(w, 'bind')
  w.files.set(`${DIR}/in/1.json`, JSON.stringify({ kind: 'say', text: 'hello' }))
  w.files.set(`${DIR}/in/2.json`, JSON.stringify({ kind: 'say', text: '/compact' }))
  w.files.set(`${DIR}/in/3.json`, 'not json')
  await pollChatBind(w.host)
  expect(JSON.parse(w.files.get(`${DIR}/out/1.json`)!)).toEqual({ ok: false, text: "Claude Code didn't take the message: a hook said no" })
  expect(JSON.parse(w.files.get(`${DIR}/out/2.json`)!).ok).toBe(false)
  expect(JSON.parse(w.files.get(`${DIR}/out/2.json`)!).text).toContain('Type /compact in the terminal')
  expect(JSON.parse(w.files.get(`${DIR}/out/3.json`)!).ok).toBe(false)
  expect(w.said).toEqual(['hello'])
})

test("T-2067: /symcc-web stop stops the helper, never Claude Code's own pid; the asks are no longer taken", async () => {
  const w = world()
  await web(w, 'bind')
  const said = await web(w, 'stop')
  expect(said).toContain('Stopped the web board bound to the chat (pid 4101); Claude Code keeps running.')
  expect(w.kills).toEqual([4101])
  expect(w.kills).not.toContain(OWNER)
  expect(w.live.has(OWNER)).toBe(true)
  w.files.set(`${DIR}/in/1.json`, JSON.stringify({ kind: 'say', text: 'late' }))
  await pollChatBind(w.host)
  expect(w.said).toEqual([])
  // bind again starts a new one
  expect(await web(w, 'bind')).toContain('pid 4102')
})

test('T-2067: with the link from anywhere on, the bind answer starts with the warning that anyone with it can type into this session', async () => {
  const w = world({ tunnel: true })
  const said = await web(w, 'bind')
  expect(said.split('\n')[0]).toContain('Warning: the link from anywhere is on. Anyone who has that link can type into this Claude Code session, with its permissions')
  expect(said).toContain('token')
  expect(said).toContain('https://abc-def.trycloudflare.com/?token=tok4101 (anywhere, via Cloudflare)')
})

test("T-2067: the session's end stops the helper, not Claude Code", async () => {
  const w = world()
  await web(w, 'bind')
  await endChatBind(w.host)
  expect(w.kills).toEqual([4101])
  w.files.set(`${DIR}/in/1.json`, JSON.stringify({ kind: 'say', text: 'late' }))
  await pollChatBind(w.host)
  expect(w.said).toEqual([])
})

test('T-2067: a client with neither an editor nor a chat to bind (OpenCode, Copilot CLI) still says bind works from VS Code/Cursor only', async () => {
  const w = world()
  delete w.host.chatBind
  delete w.host.webBind
  expect(await web(w, 'bind')).toContain('bind works from VS Code/Cursor only for now')
  expect(w.starts).toEqual([])
})
