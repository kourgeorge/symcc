// T-2067: /symcc-web bind in Claude Code (host.chatBind): it starts the helper (src/hosts/vscode/claude-bind.ts) that
// serves this session's chat as the web board, and takes the page's asks from <data dir>/web-bind/in once each
// (src/engine/app/chat-bind.ts): a message goes to the chat with chatBind.say exactly once, its answer to out/. stop
// stops the helper, never Claude Code's own pid. Runs on the fake Host: the helper's `--background` start writes
// web.json as web-bind.ts does, `ps` answers from the live pids, `kill` ends one.
import { expect } from 'claude-code/testing'
import { emptyBoard } from '../engine/board'
import { runCommand } from '../engine/app/symcc'
import { S } from '../engine/app/state'
import { answerAsk, endChatBind, pollChatBind } from '../engine/app/chat-bind'
import { test } from './reset'
import { fakeHost, done } from './fake-host'

const ROOT = '/repo'
const INFO = `${ROOT}/.symcc/web.json`
const DIR = `${ROOT}/.symcc/web-bind`
const SCRIPT = '/plugin/src/hosts/vscode/claude-bind.ts'
const BUNDLE = '/plugin/editor/claude-bind.mjs'
const LOG ='/home/me/.claude/projects/-repo/s1.jsonl'
const OWNER = 3333

/**
 * The fake world. `log`: what chatBind.log() answers (a string, or 'throw'); `exitCode`: the helper start's exit;
 * `noInfo`: the start writes no web.json; `bundle`: the Node bundle (editor/claude-bind.mjs) is there; `board`: the
 * board.json to start with. `readErrors` (returned): a file's read throws the error kept for it.
 */
function world(o: { tunnel?: boolean; drop?: string; log?: string; exitCode?: number; noInfo?: boolean; bundle?: boolean; board?: object } = {}) {
  const files = new Map<string, string>([[`${ROOT}/.symcc/board.json`, JSON.stringify(o.board ?? emptyBoard())], [SCRIPT, '// claude-bind']])
  if (o.bundle) files.set(BUNDLE, '// claude-bind bundle')
  const readErrors = new Map<string, unknown>()
  const live = new Set<number>([OWNER])
  const starts: string[][] = []
  /** the files under web-bind/ when each helper start ran */
  const leftAtStart: string[][] = []
  const kills: number[] = []
  const said: string[] = []
  const ticks: (() => void)[] = []
  let nextPid = 4100
  const run = async (argv: readonly string[]) => {
    const a = [...argv]
    if (a.includes('--background')) {
      starts.push(a)
      leftAtStart.push([...files.keys()].filter(f => f.startsWith(`${DIR}/`)))
      if (o.exitCode !== undefined && o.exitCode !== 0) return done({ exitCode: o.exitCode, stderr: 'env: bun: No such file or directory' })
      if (o.noInfo) return done()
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
        if (readErrors.has(p)) throw readErrors.get(p)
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
  const log = async () => {
    if (o.log === 'throw') throw new Error('no session log')
    return o.log ?? LOG
  }
  w.host.chatBind = { log, say: async text => (said.push(text), o.drop) }
  S.root = ROOT
  S.me = 'me'
  S.writing = Promise.resolve()
  S.W = { ...S.W, app: 'Claude Code' }
  w.host.processes = { self: () => ({ pid: OWNER, started: Date.now() - 60_000 }), alive: async () => undefined }
  return { ...w, files, live, starts, leftAtStart, kills, said, ticks, readErrors }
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

test('T-2067: a client with neither an editor nor a chat to bind (OpenCode, Copilot CLI) still says bind works from VS Code/Cursor and Claude Code only', async () => {
  const w = world()
  delete w.host.chatBind
  delete w.host.webBind
  expect(await web(w, 'bind')).toContain('bind works from VS Code/Cursor and Claude Code only for now')
  expect(w.starts).toEqual([])
})

const ask = (w: ReturnType<typeof world>, n: number, text: string) => w.files.set(`${DIR}/in/${n}.json`, JSON.stringify({ kind: 'say', text }))
const polls = async (w: ReturnType<typeof world>, n: number) => {
  for (let i = 0; i < n; i++) await pollChatBind(w.host)
}

test('T-2080: web.json rewritten with another pid ends the polling at the 10th poll; a new ask is not taken', async () => {
  const w = world()
  await web(w, 'bind')
  await polls(w, 9)
  w.files.set(INFO, JSON.stringify({ ...JSON.parse(w.files.get(INFO)!), pid: 4999 }))
  ask(w, 1, 'too late')
  await polls(w, 3)
  expect(w.said).toEqual([])
  expect(w.files.has(`${DIR}/in/1.json`)).toBe(true)
})

test('T-2080: web.json deleted ends the polling at the 10th poll; a new ask is not taken', async () => {
  const w = world()
  await web(w, 'bind')
  await polls(w, 9)
  w.files.delete(INFO)
  ask(w, 1, 'too late')
  await polls(w, 3)
  expect(w.said).toEqual([])
  expect(w.files.has(`${DIR}/in/1.json`)).toBe(true)
})

test("T-2080: a passing read error on web.json (EACCES) at the 10th poll doesn't end the bind; the ask is still taken", async () => {
  const w = world()
  await web(w, 'bind')
  await polls(w, 9)
  w.readErrors.set(INFO, Object.assign(new Error('permission denied'), { code: 'EACCES' }))
  ask(w, 1, 'still here')
  await pollChatBind(w.host)
  w.readErrors.clear()
  ask(w, 2, 'and here')
  await pollChatBind(w.host)
  expect(w.said).toEqual(['still here', 'and here'])
})

const openQ1 = () => ({ ...emptyBoard(), questions: [{ id: 'Q-1', by: 'lead', text: 'Add a scout?', options: ['yes', 'no'], asked_at: new Date().toISOString() }] })
const q1 = async (w: ReturnType<typeof world>) => (JSON.parse(w.files.get(`${ROOT}/.symcc/board.json`)!) as { questions: { id: string; answer?: string; answered_at?: string }[] }).questions.find(q => q.id === 'Q-1')!

test("T-2080: a command the page asks that isn't symcc's answers that, ok false", async () => {
  const w = world()
  expect(await answerAsk(w.host, JSON.stringify({ kind: 'command', name: 'symcc-nope' }))).toEqual({ ok: false, text: "/symcc-nope is not one of symcc's commands." })
  expect(w.said).toEqual([])
})

test('T-2080: a message "/symcc-answer Q-1 yes" runs here (not sent to the chat), its answer is said, and Q-1 is answered', async () => {
  const w = world({ board: openQ1() })
  const r = await answerAsk(w.host, JSON.stringify({ kind: 'say', text: '/symcc-answer Q-1 yes' }))
  expect(r.ok).toBe(true)
  expect(r.said ?? '').toContain('Q-1')
  expect(w.said).toEqual([])
  const q = await q1(w)
  expect(q.answer).toBe('yes')
  expect(Boolean(q.answered_at)).toBe(true)
})

test('T-2080: an answer ask (kind answer) answers Q-1 and sends nothing to the chat', async () => {
  const w = world({ board: openQ1() })
  const r = await answerAsk(w.host, JSON.stringify({ kind: 'answer', id: 'Q-1', text: 'yes' }))
  expect(r.ok).toBe(true)
  expect(r.text).toContain('Q-1')
  expect(w.said).toEqual([])
  expect((await q1(w)).answer).toBe('yes')
})

test('T-2080: a command ask /symcc status answers its text, ok true, and sends nothing to the chat', async () => {
  const w = world()
  const r = await answerAsk(w.host, JSON.stringify({ kind: 'command', name: 'symcc', args: 'status' }))
  expect(r.ok).toBe(true)
  expect(r.text.length > 0).toBe(true)
  expect(w.said).toEqual([])
})

test('T-2080: a plain /symcc-web board running is stopped first, and the bind says so', async () => {
  const w = world()
  w.live.add(4050)
  w.files.set(INFO, JSON.stringify({ pid: 4050, started: Date.now() - 1000, port: 9050, root: ROOT, urls: ['http://127.0.0.1:9050/?token=t'], warning: '' }))
  const said = await web(w, 'bind')
  expect(w.kills).toEqual([4050])
  expect(said).toContain('Stopped the web board /symcc-web started (pid 4050), to bind this chat instead.')
  expect(said).toContain('Bound this Claude Code session')
  expect(w.starts.length).toBe(1)
})

test("T-2080: another session's bind is not touched; the answer says to stop it first", async () => {
  const w = world()
  w.live.add(4050)
  w.files.set(INFO, JSON.stringify({ pid: 4050, started: Date.now() - 1000, port: 9050, root: ROOT, urls: ['http://127.0.0.1:9050/?token=t'], warning: '', bound: true, client: 'claude', owner: 7777 }))
  const said = await web(w, 'bind')
  expect(said).toContain("bound to another Claude Code session's chat (pid 7777)")
  expect(said).toContain('/symcc-web stop')
  expect(w.kills).toEqual([])
  expect(w.starts).toEqual([])
})

test("T-2080: chatBind.log() answering '' or throwing: the bind says Claude Code did not say where the chat is kept", async () => {
  for (const log of ['', 'throw']) {
    const w = world({ log })
    expect(await web(w, 'bind')).toBe("Could not bind: Claude Code did not say where this session's chat is kept.")
    expect(w.starts).toEqual([])
  }
})

test('T-2080: the helper exiting 127 says bun was not found (no Node hint without the bundle)', async () => {
  const w = world({ exitCode: 127 })
  const said = await web(w, 'bind')
  expect(said).toContain('Could not bind this chat to the web board (bun was not found).')
  expect(said).not.toContain('install Node')
})

test('T-2080: with the Node bundle, the helper exiting 127 adds the install-Node hint', async () => {
  const w = world({ exitCode: 127, bundle: true })
  const said = await web(w, 'bind')
  expect(w.starts[0]![1]).toBe(BUNDLE)
  expect(said).toContain('was not found')
  expect(said).toContain('If you have no Node, install Node (https://nodejs.org), then run /symcc-web bind again.')
})

test('T-2080: the helper exiting 0 with no web.json: the bind says it wrote none', async () => {
  const w = world({ noInfo: true })
  expect(await web(w, 'bind')).toBe('Could not bind: it wrote no .symcc/web.json; see .symcc/web.log')
})

test("T-2080: asks and answers an earlier bind left in in/ and out/ are cleared before the helper starts", async () => {
  const w = world()
  w.files.set(`${DIR}/in/7.json`, JSON.stringify({ kind: 'say', text: 'old' }))
  w.files.set(`${DIR}/out/7.json`, JSON.stringify({ ok: true, text: '' }))
  await web(w, 'bind')
  expect(w.leftAtStart[0]!.filter(f => f.startsWith(`${DIR}/in/`) || f.startsWith(`${DIR}/out/`))).toEqual([])
  await pollChatBind(w.host)
  expect(w.said).toEqual([])
})

test('T-2186: asks waiting at once reach the chat in number order (9 before 10), and each gets an ok answer', async () => {
  const w = world()
  await web(w, 'bind')
  ask(w, 10, 'second')
  ask(w, 9, 'first')
  await pollChatBind(w.host)
  expect(w.said).toEqual(['first', 'second'])
  expect(JSON.parse(w.files.get(`${DIR}/out/9.json`)!)).toEqual({ ok: true, text: '' })
  expect(JSON.parse(w.files.get(`${DIR}/out/10.json`)!)).toEqual({ ok: true, text: '' })
})

test("T-2186: an ask whose file can't be removed reaches the chat once over three polls, and its answer is written once", async () => {
  const w = world()
  await web(w, 'bind')
  w.host.fs.remove = async () => {
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
  }
  const write = w.host.fs.write
  const outWrites: string[] = []
  w.host.fs.write = async (p, text) => {
    if (p.startsWith(`${DIR}/out/4.json`)) outWrites.push(p)
    return write(p, text)
  }
  ask(w, 4, 'only once')
  await polls(w, 3)
  expect(w.said).toEqual(['only once'])
  expect(w.files.has(`${DIR}/in/4.json`)).toBe(true)
  expect(outWrites.length).toBe(1)
  expect(JSON.parse(w.files.get(`${DIR}/out/4.json`)!)).toEqual({ ok: true, text: '' })
})
