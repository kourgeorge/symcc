// The Host type (src/engine/host.ts, T-240): the plugin's logic asks for a Host, not for Claude Code's `$`.
// Claude Code's real `$` with the adapter's parts added (claude/host.ts) must fit a Host (checked by the type check, below), and a Host written by hand,
// as another program (an OpenCode plugin, a standalone app) would build one, must be enough to run the logic.
import { expect } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'
import { type Host, type HostProcess, type HostRunResult, type PanelValues, ALL_FEATURES, SYMCC_WORDS, noUi, notReadyYet } from '../engine/host'
import { S, type PaneView } from '../engine/app/state'
import { load, saveBoard, takeLock, dropLock, change } from '../engine/app/store'
import { findRoot } from '../engine/app/project-root'
import { tellLead } from '../engine/app/tell'
import { addTask, emptyBoard, type Board, lockText, parseLock, lockHolder, isLockStale, LOCK_STALE_MS } from '../engine/board'
import { test } from './reset'
import { linkArgv } from './fakes'
import { claudeHost, selfFromScript } from '../hosts/claude/host'

// Fails the type check (scripts/typecheck.sh) if Claude Code's `$`, with the adapter's agents added, stops fitting a Host.
const fromClaude = (claude: EngineInterface): Host => claudeHost(claude)

/**
 * A Host over files kept in memory, written out in full with no casts: what a second adapter has to give. `ui` is
 * noUi (no screen at all) unless given; `later` runs a timer's function at once (else timers never fire). What the
 * lead was sent is kept in `sent`.
 */
function memoryHost(root: string, ui: Host['ui'] = noUi, later = false) {
  const files = new Map<string, string>()
  const ran: string[] = []
  const sent: string[] = []
  const done = (r: Partial<HostRunResult> = {}): HostRunResult => ({ exitCode: 0, stdout: '', stderr: '', ...r })
  const timer = { cancel: () => undefined }
  const host: Host = {
    features: ALL_FEATURES,
    plugin: { name: 'symcc', root: '/plugin' },
    session: {
      id: async () => 'session-1',
      repo: async () => ({ root }),
      root: async () => root,
      usage: async () => ({}),
    },
    lead: { send: async text => void sent.push(text), usage: async () => ({}) },
    agents: { spawn: async () => ({ agentId: 'agent-1' }), list: async () => [], send: async () => undefined, stop: async () => undefined },
    words: SYMCC_WORDS,
    env: async () => undefined,
    fs: {
      read: async p => {
        const text = files.get(p)
        if (text === undefined) throw new Error(`no file ${p}`)
        return text
      },
      write: async (p, text) => void files.set(p, text),
      exists: async p => files.has(p),
      list: async () => [],
      stat: async p => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return { kind: 'file', size: files.get(p)!.length, mtimeMs: 0, isLink: false }
      },
    },
    run: async argv => {
      ran.push(argv[0]!)
      const [cmd, ...rest] = linkArgv(argv)
      const args = rest.filter(a => !a.startsWith('-'))
      if (cmd === 'mv' || cmd === 'ln') {
        const [from, to] = args as [string, string]
        if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
        if (cmd === 'ln' && files.has(to)) return done({ exitCode: 1, stderr: 'File exists' })
        files.set(to, files.get(from)!)
        if (cmd === 'mv' && argv[0] === 'sh') files.delete(rest[rest.length - 1]!) // sh: the save's mv && rm of the lock
        if (cmd === 'mv' || argv[0] === 'sh') files.delete(from) // sh: the lock's ln && rm
        return done()
      }
      if (cmd === 'rm') {
        for (const a of args) files.delete(a)
        return done()
      }
      return done({ exitCode: 127, stderr: `${cmd}: not in this fake` })
    },
    clock: { after: (_ms, fn) => (later && fn(), timer), every: () => timer, sleep: async () => undefined },
    ui,
  }
  return { host, files, ran, sent }
}

test("Claude Code's $ fits a Host once the adapter adds the agents (the type check proves it; nothing to run)", () => {
  expect(typeof fromClaude).toBe('function')
})

test('a Host written by hand runs the board store: find the project, take the lock, save and load the board', async () => {
  const { host, files, ran } = memoryHost('/proj')
  expect(await findRoot(host)).toBe(true)
  expect(S.root).toBe('/proj')

  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Do it', files: ['src/'] }, '2026-11-18T00:00:00Z')
  await saveBoard(host, b)
  expect(files.has(`/proj/${S.N.boardFile}`)).toBe(true)
  expect((await load(host)).tasks.map(t => t.title)).toEqual(['Do it'])

  // the lock is taken with ln (a second take would wait) and let go with rm; no temp file is left behind
  const mine = await takeLock(host)
  expect(files.get(`/proj/${S.N.lockFile}`)).toBe(mine)
  await saveBoard(host, { ...b, max_parallel: 3 })
  await dropLock(host, mine)
  expect((await load(host)).max_parallel).toBe(3)
  expect(ran).toEqual(['mv', 'ln', 'rm', 'mv', 'rm'])
  expect([...files.keys()]).toEqual([`/proj/${S.N.boardFile}`])
})

test('T-659: the board lock names its holder process; a lock whose process is gone is taken at once, a live one is waited for, one with no pid keeps the 30 s rule', async () => {
  const { host, files } = memoryHost('/proj')
  expect(await findRoot(host)).toBe(true)
  const lock = `/proj/${S.N.lockFile}`
  const asked: HostProcess[] = []
  let answer: boolean | undefined = false
  host.processes = { self: () => ({ pid: 4242, started: 1_000 }), alive: async p => (asked.push(p), answer) }
  // a sleep means "it waits for the lock": the test stops it there
  host.clock.sleep = async () => Promise.reject(new Error('waited'))

  // ours names this process
  const mine = await takeLock(host)
  expect(parseLock(mine)).toMatchObject({ pid: 4242, started: 1_000 })
  await dropLock(host, mine)

  // a fresh lock whose holder is gone: taken over at once, with no wait
  files.set(lock, lockText('other:1', Date.now(), { pid: 777, started: 5_000 }))
  const taken = await takeLock(host)
  expect(asked).toEqual([{ pid: 777, started: 5_000 }])
  expect(files.get(lock)).toBe(taken)
  await dropLock(host, taken)

  // a fresh lock whose holder runs: respected (it waits)
  answer = true
  files.set(lock, lockText('other:2', Date.now(), { pid: 778, started: 5_000 }))
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
  // the host can't tell: the lock's age decides, and it is fresh
  answer = undefined
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
  // a live holder still can't keep a lock older than LOCK_STALE_MS
  answer = true
  files.set(lock, lockText('other:3', Date.now() - LOCK_STALE_MS - 1_000, { pid: 779, started: 5_000 }))
  await dropLock(host, await takeLock(host))

  // a fresh lock with no pid (an older copy, or a host that can't see processes): the 30 s rule, the host isn't asked
  asked.length = 0
  answer = false
  files.set(lock, lockText('other:4', Date.now()))
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
  expect(asked).toEqual([])
  files.set(lock, lockText('other:5', Date.now() - LOCK_STALE_MS - 1_000))
  await dropLock(host, await takeLock(host))
  expect(files.has(lock)).toBe(false)
})

/** Claude Code's `$` with only $.process.run, answered by `answer`; the calls are kept in `calls`. */
function claudePsWorld(answer: (argv: readonly string[]) => Promise<{ exitCode: number; stdout: string }>) {
  const calls: { argv: readonly string[]; timeoutMs?: number }[] = []
  const claude = {
    process: {
      run: async (argv: readonly string[], init?: { timeoutMs?: number }) => {
        calls.push({ argv, timeoutMs: init?.timeoutMs })
        return { stderr: '', isStdoutTruncated: false, isStderrTruncated: false, ...(await answer(argv)) }
      },
    },
  }
  return { host: claudeHost(claude as unknown as EngineInterface), calls }
}

test("T-662: Claude Code's host checks a lock holder with ps: alive, gone, or can't tell (never throws, 2 s limit)", async () => {
  const now = Date.now()
  let reply: () => Promise<{ exitCode: number; stdout: string }> = async () => ({ exitCode: 0, stdout: '   01:40\n' })
  const w = claudePsWorld(() => reply())
  const alive = w.host.processes!.alive
  // ps says it has run 100 s, and the lock says it started 100 s ago: the same process
  expect(await alive({ pid: 4321, started: now - 100_000 })).toBe(true)
  expect(w.calls).toEqual([{ argv: ['ps', '-o', 'etime=', '-p', '4321'], timeoutMs: 2_000 }])
  // the pid now belongs to a process started an hour later: gone
  expect(await alive({ pid: 4321, started: now - 3_700_000 })).toBe(false)
  // ps found no such process
  reply = async () => ({ exitCode: 1, stdout: '' })
  expect(await alive({ pid: 4321, started: now })).toBe(false)
  // ps failed, timed out, isn't there (Windows), or said something odd: can't tell
  reply = async () => Promise.reject(new Error('aborted: still running after 2000ms'))
  expect(await alive({ pid: 4321, started: now })).toBe(undefined)
  reply = async () => ({ exitCode: 127, stdout: '' })
  expect(await alive({ pid: 4321, started: now })).toBe(undefined)
  reply = async () => ({ exitCode: 0, stdout: 'what\n' })
  expect(await alive({ pid: 4321, started: now })).toBe(undefined)
  // a pid that can't be one, or no start time: can't tell, ps isn't asked
  w.calls.length = 0
  expect(await alive({ pid: 1, started: now })).toBe(undefined)
  expect(await alive({ pid: 4321, started: Number.NaN })).toBe(undefined)
  expect(w.calls).toEqual([])
})

test("T-662: Claude Code's self() is the Claude Code process (the shell's parent), timed by ps; anything else names no holder", async () => {
  const w = claudePsWorld(async () => ({ exitCode: 0, stdout: '60274\n 1-02:03:04\n/Users/me/.local/bin/claude --resume\n' }))
  // self() can't wait: the first call asks and names none; the answer is kept for later locks (asked once)
  expect(w.host.processes!.self()).toBe(undefined)
  for (let i = 0; i < 10; i++) await Promise.resolve()
  const me = w.host.processes!.self()!
  expect(me.pid).toBe(60274)
  expect(Math.abs(Date.now() - 93_784_000 - 500 - me.started)).toBeLessThan(1_000)
  expect(w.calls).toEqual([{ argv: ['sh', '-c', 'p=$PPID; echo "$p"; ps -o etime= -p "$p"; ps -o args= -p "$p"'], timeoutMs: 2_000 }])
  // a fresh host in the same load still knows it
  expect(claudePsWorld(async () => ({ exitCode: 1, stdout: '' })).host.processes!.self()).toEqual(me)

  expect(selfFromScript({ exitCode: 0, stdout: '77\n00:05\nnode /opt/claude-code/cli.js\n' })?.pid).toBe(77)
  // the parent isn't Claude Code (a wrapper shell), ps can't time it, or the script failed: no holder
  expect(selfFromScript({ exitCode: 0, stdout: '77\n00:05\n/bin/sh -c x\n' })).toBe(undefined)
  expect(selfFromScript({ exitCode: 0, stdout: '77\n\n/usr/bin/claude\n' })).toBe(undefined)
  expect(selfFromScript({ exitCode: 127, stdout: '' })).toBe(undefined)
  expect(selfFromScript(undefined)).toBe(undefined)
})

test("T-662: in a Claude Code session a dead holder's lock is taken at once, a live one is waited for, and a ps error keeps the 30 s rule", async () => {
  const { host, files } = memoryHost('/proj')
  expect(await findRoot(host)).toBe(true)
  const lock = `/proj/${S.N.lockFile}`
  let reply: () => Promise<{ exitCode: number; stdout: string }> = async () => ({ exitCode: 1, stdout: '' })
  host.processes = claudePsWorld(() => reply()).host.processes
  host.clock.sleep = async () => Promise.reject(new Error('waited'))
  const started = Date.now() - 60_000

  // its process is gone: taken over at once
  files.set(lock, lockText('other:1', Date.now(), { pid: 777, started }))
  const taken = await takeLock(host)
  expect(files.get(lock)).toBe(taken)
  await dropLock(host, taken)
  // its process runs (ps: up for a minute): respected
  reply = async () => ({ exitCode: 0, stdout: '01:00\n' })
  files.set(lock, lockText('other:2', Date.now(), { pid: 778, started }))
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
  // ps fails: can't tell, so the fresh lock is waited for, and an old one is taken
  reply = async () => Promise.reject(new Error('ps: not found'))
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
  files.set(lock, lockText('other:3', Date.now() - LOCK_STALE_MS - 1_000, { pid: 779, started }))
  await dropLock(host, await takeLock(host))
  expect(files.has(lock)).toBe(false)
})

test('T-659: the lock text keeps a holder pid and start time; a pid that is not a whole positive number is left out', () => {
  expect(parseLock(lockText('s', 10, { pid: 5, started: 3 }))).toEqual({ session: 's', at: 10, pid: 5, started: 3 })
  expect(lockHolder(lockText('s', 10, { pid: 5, started: 3 }))).toEqual({ pid: 5, started: 3 })
  expect(parseLock(lockText('s', 10))).toEqual({ session: 's', at: 10 })
  expect(lockHolder(lockText('s', 10))).toBe(undefined)
  for (const bad of ['{"session":"s","at":10,"pid":0,"started":3}', '{"session":"s","at":10,"pid":1.5,"started":3}', '{"session":"s","at":10,"pid":5}']) expect(lockHolder(bad)).toBe(undefined)
  // a holder known gone makes even a fresh lock stale; known alive or unknown keeps the time rule
  expect(isLockStale(lockText('s', 10), 10, undefined, LOCK_STALE_MS, false)).toBe(true)
  expect(isLockStale(lockText('s', 10), 10, undefined, LOCK_STALE_MS, true)).toBe(false)
  expect(isLockStale(lockText('s', 10), 10 + LOCK_STALE_MS + 1, undefined, LOCK_STALE_MS, true)).toBe(true)
})

const addOne = (b: Board) => addTask(b, { origin: { why: 'a test' }, title: 'Do it', files: ['src/'] }, '2026-11-18T00:00:00Z')[0]

test('change() runs on a Host with no screen at all (noUi): the board is saved, and publishing it goes nowhere', async () => {
  const { host } = memoryHost('/proj')
  expect(await findRoot(host)).toBe(true)
  await change(host, addOne)
  expect((await load(host)).tasks.map(t => t.title)).toEqual(['Do it'])
})

test("change() publishes the board to a hand-written host's panel and status line, settings included", async () => {
  let view = { tasks: [], working: [], scouts: [], mode: 'auto' } as PaneView
  const status: (string | undefined)[] = []
  const keep = () => {
    let value = ''
    return { read: async () => value, update: async (f: (v: string) => string) => void (value = f(value)) }
  }
  const [opened, tab, scout] = [keep(), keep(), keep()]
  const panel: PanelValues = {
    readOpened: opened.read,
    updateOpened: opened.update,
    readTab: tab.read,
    updateTab: tab.update,
    readScoutOpen: scout.read,
    updateScoutOpen: scout.update,
    readView: async () => view,
    updateView: async f => void (view = f(view)),
  }
  const { host } = memoryHost('/proj', { ...noUi, status: text => void status.push(text), panel })
  expect(await findRoot(host)).toBe(true)
  await saveBoard(host, { ...emptyBoard(), scout_findings: 'backlog', tests_with_changes: 'review', checker: true })
  await change(host, addOne)
  expect(view.tasks.map(t => t.title)).toEqual(['Do it'])
  // the Settings view draws these from the published view, as it does the other settings
  expect([view.scout_findings, view.tests_with_changes, view.checker]).toEqual(['backlog', 'review', true])
  expect(status.length).toBeGreaterThan(0)
})

test('tellLead gives the board update to host.lead.send', async () => {
  const { host, sent } = memoryHost('/proj', noUi, true)
  tellLead(host, 'T-1 is done')
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain(`[${S.N.name}] Board update:`)
  expect(sent[0]).toContain('T-1 is done')
})

test("Claude Code's adapter: host.lead.send submits a prompt, ui.refresh redraws on 'ui.render', and ui.panel is there", async () => {
  const prompts: unknown[] = []
  const redraws: unknown[] = []
  const claude = { prompt: { submit: async (input: unknown) => void prompts.push(input) }, ui: { invalidate: (event: unknown) => void redraws.push(event) } }
  const host = claudeHost(claude as unknown as EngineInterface)
  await host.lead.send('hello lead')
  host.ui.refresh()
  expect(prompts).toEqual([{ text: 'hello lead' }])
  expect(redraws).toEqual(['ui.render'])
  expect(typeof host.ui.panel?.readView).toBe('function')
})

/** Claude Code's `$`, only the agent parts claudeHost's `agents` use: what it was asked to spawn and send, and what spawn and list answer. */
function claudeAgentsWorld(
  answer: (input: Record<string, unknown>) => Promise<{ agentId?: string; deny?: string }> = async () => ({ agentId: 'ag1' }),
  teams?: string,
  envSetAnswer: { deny?: string } = {},
) {
  const spawns: Record<string, unknown>[] = []
  const sends: { to: { agentId: string }; text: string }[] = []
  let listed: { id: string; type: string; status: string; description: string }[] = []
  const envNow = { teams }
  const toolCalls: Record<string, unknown>[] = []
  const envSets: (string | undefined)[] = []
  const teamsDuringSpawn: (string | undefined)[] = []
  const claude = {
    agent: { spawn: async (input: Record<string, unknown>) => (spawns.push(input), teamsDuringSpawn.push(envNow.teams), answer(input)), list: async () => listed },
    session: { send: async (m: { to: { agentId: string }; text: string }) => void sends.push(m) },
    tool: { call: async (c: Record<string, unknown>) => (toolCalls.push(c), {}) },
    env: {
      get: async () => envNow.teams,
      set: async (_name: string, value: string | undefined) => {
        envSets.push(value)
        if (!envSetAnswer.deny) envNow.teams = value
        return envSetAnswer
      },
    },
  }
  return { host: claudeHost(claude as unknown as EngineInterface), spawns, sends, toolCalls, envNow, envSets, teamsDuringSpawn, list: (l: typeof listed) => void (listed = l) }
}

const aWorker = { kind: 'worker' as const, prompt: 'p', name: 'symcc-T-1', description: 'Do it' }

test('T-1264: spawn and startTrigger turn agent teams off while the agent starts, then put the old value back, also when the start throws', async () => {
  for (const start of [(h: Host) => h.agents.spawn(aWorker), (h: Host) => h.agents.startTrigger!()]) {
    const w = claudeAgentsWorld(async () => ({ agentId: 'ag1' }), '1')
    await start(w.host)
    expect(w.teamsDuringSpawn).toEqual(['0'])
    expect(w.envNow.teams).toBe('1')
    expect(w.envSets).toEqual(['0', '1'])
    const bad = claudeAgentsWorld(async () => Promise.reject(new Error('boom')), '1')
    let threw = false
    try { await start(bad.host) } catch { threw = true }
    expect(threw).toBe(true)
    expect(bad.teamsDuringSpawn).toEqual(['0'])
    expect(bad.envNow.teams).toBe('1')
  }
})

test('T-1264: with agent teams unset or "0", spawn and startTrigger leave the variable alone', async () => {
  for (const teams of [undefined, '0']) {
    for (const start of [(h: Host) => h.agents.spawn(aWorker), (h: Host) => h.agents.startTrigger!()]) {
      const w = claudeAgentsWorld(async () => ({ agentId: 'ag1' }), teams)
      await start(w.host)
      expect(w.envSets).toEqual([])
      expect(w.spawns.length).toBe(1)
    }
  }
})

test('T-1264: a refused env.set does not stop the start', async () => {
  for (const start of [(h: Host) => h.agents.spawn(aWorker), (h: Host) => h.agents.startTrigger!()]) {
    const w = claudeAgentsWorld(async () => ({ agentId: 'ag1' }), '1', { deny: 'managed' })
    expect(await start(w.host)).toEqual({ agentId: 'ag1' })
    expect(w.spawns.length).toBe(1)
    expect(w.envNow.teams).toBe('1')
  }
})

test("host.agents.spawn starts a Claude Code subagent of the agent type that fits: a worker's by its role's tools, a scout as the scout type, a checker as the checker type (T-905)", async () => {
  const w = claudeAgentsWorld()
  expect(await w.host.agents.spawn({ kind: 'worker', prompt: 'p', name: 'symcc-T-1', description: 'Do it', cwd: '/wt/T-1' })).toEqual({ agentId: 'ag1' })
  await w.host.agents.spawn({ kind: 'worker', prompt: 'p', name: 'symcc-T-2', description: 'Look', tools: ['web'], cwd: '/wt/T-2', model: 'sonnet' })
  // T-900: a worker of a code: false role is the prose type of its tools
  await w.host.agents.spawn({ kind: 'worker', prompt: 'p', name: 'symcc-T-3', description: 'Write', tools: ['web'], prose: true, cwd: '/wt/T-3' })
  await w.host.agents.spawn({ kind: 'scout', prompt: 'p', name: 'symcc-scout-bugs', description: 'Look for bugs' })
  await w.host.agents.spawn({ kind: 'checker', prompt: 'p', name: 'symcc-check-T-1', description: 'symcc checker for T-1', cwd: '/wt/T-1' })
  expect(w.spawns).toEqual([
    { prompt: 'p', name: 'symcc-T-1', description: 'Do it', subagentType: 'symcc:worker', cwd: '/wt/T-1' },
    { prompt: 'p', name: 'symcc-T-2', description: 'Look', subagentType: 'symcc:worker-web', cwd: '/wt/T-2', model: 'sonnet' },
    { prompt: 'p', name: 'symcc-T-3', description: 'Write', subagentType: 'symcc:worker-web-prose', cwd: '/wt/T-3' },
    { prompt: 'p', name: 'symcc-scout-bugs', description: 'Look for bugs', subagentType: 'symcc:scout' },
    { prompt: 'p', name: 'symcc-check-T-1', description: 'symcc checker for T-1', subagentType: 'symcc:checker', cwd: '/wt/T-1' },
  ])
})

test("a refused or failed start rejects; only Claude Code's \"agent type not found\" for symcc's own type is marked not ready", async () => {
  const fails = (why: string, how: 'deny' | 'throw') => claudeAgentsWorld(async () => (how === 'deny' ? { deny: why } : Promise.reject(new Error(why)))).host.agents
  const caught = (p: Promise<unknown>) => p.then(() => null, (e: Error) => ({ message: e.message, notReady: notReadyYet(e) }))
  const worker = { kind: 'worker', prompt: 'p', name: 'symcc-T-1', description: 'Do it' } as const
  const scout = { kind: 'scout', prompt: 'p', name: 'symcc-scout-bugs', description: 'Look' } as const
  expect(await caught(fails("Agent type 'symcc:worker' not found", 'throw').spawn(worker))).toEqual({ message: "Agent type 'symcc:worker' not found", notReady: true })
  expect(await caught(fails("Agent type 'symcc:worker' not found", 'deny').spawn(worker))).toEqual({ message: "Agent type 'symcc:worker' not found", notReady: true })
  expect(await caught(fails('no agents allowed here', 'deny').spawn(worker))).toEqual({ message: 'no agents allowed here', notReady: false })
  expect(await caught(fails("Agent type 'symcc:scout' not found", 'throw').spawn(scout))).toEqual({ message: "Agent type 'symcc:scout' not found", notReady: true })
  expect(await caught(fails("Agent type 'symcc:scout' not found", 'throw').spawn(worker))).toEqual({ message: "Agent type 'symcc:scout' not found", notReady: false })
  // no id and no refusal: it answers no id, and the caller says it didn't start
  expect(await claudeAgentsWorld(async () => ({})).host.agents.spawn(worker)).toEqual({})
})

test("host.agents lists every worker type as a 'worker' and the scout type as a 'scout', and send and stop are messages to the agent", async () => {
  const w = claudeAgentsWorld()
  w.list([
    { id: 'a1', type: 'symcc:worker-web', status: 'running', description: 'T-1' },
    { id: 'a2', type: 'symcc:worker', status: 'completed', description: 'T-2' },
    { id: 'a3', type: 'symcc:scout', status: 'waiting', description: 'bugs' },
    { id: 'a4', type: 'general-purpose', status: 'running', description: 'other' },
  ])
  expect((await w.host.agents.list()).map(a => [a.id, a.kind, a.status])).toEqual([
    ['a1', 'worker', 'running'],
    ['a2', 'worker', 'completed'],
    ['a3', 'scout', 'waiting'],
    ['a4', 'other', 'running'],
  ])
  await w.host.agents.send('a1', 'wrap up')
  await w.host.agents.stop('a1', 'Stop now')
  expect(w.sends).toEqual([
    { to: { agentId: 'a1' }, text: 'wrap up' },
    { to: { agentId: 'a1' }, text: 'Stop now' },
  ])
  // T-1432: a stop also ends the agent through TaskStop, so it can't take the message for a prompt injection and go on
  expect(w.toolCalls).toEqual([{ tool: 'TaskStop', task_id: 'a1' }])
})

test("Claude Code's adapter maps symcc's words to its `$`: run is $.process.run, env is $.env.get, and tools are mcp__<name>__<tool>", async () => {
  const runs: unknown[] = []
  const envs: string[] = []
  const claude = {
    process: { run: async (argv: readonly string[], init?: unknown) => (runs.push([argv, init]), { exitCode: 0, stdout: 'ok', stderr: '' }) },
    env: { get: async (name: string) => (envs.push(name), name === 'HOME' ? '/h' : undefined) },
  }
  const host = claudeHost(claude as unknown as EngineInterface)
  expect(await host.run(['git', 'status'], { cwd: '/p' })).toEqual({ exitCode: 0, stdout: 'ok', stderr: '' })
  expect(runs).toEqual([[['git', 'status'], { cwd: '/p' }]])
  expect(await host.env('HOME')).toBe('/h')
  // a name symcc doesn't read is never asked for
  expect(await host.env('SHELL')).toBe(undefined)
  expect(envs).toEqual(['OS', 'HOME']) // OS: run asks whether this is Windows
  expect(host.words.tool('symcc', 'board')).toBe('mcp__symcc__board')
})

test("T-926: Claude Code's adapter passes every name symcc reads to $.env.get (DAM's PLATFORM_HARNESS, TMPDIR, OS too)", async () => {
  const envs: string[] = []
  const claude = { env: { get: async (name: string) => (envs.push(name), `v-${name}`) } }
  const host = claudeHost(claude as unknown as EngineInterface)
  const names = ['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'PLATFORM_HARNESS', 'TMPDIR', 'OS', 'PATH']
  for (const n of names) expect(await host.env(n)).toBe(`v-${n}`)
  expect(envs).toEqual(names)
})

test('T-1546: two claudeHost objects share the lead log cache: an unchanged log is not read again, a changed one is', async () => {
  const dir = '/h/.claude/projects/-t1546-app'
  const line = (id: string) => JSON.stringify({ type: 'assistant', timestamp: new Date(1000).toISOString(), message: { id, usage: { input_tokens: 1, output_tokens: 1 } } })
  const logs = new Map([['a.jsonl', { text: line('m1'), size: 100 }], ['b.jsonl', { text: line('m2'), size: 200 }]])
  const reads: string[] = []
  const claude = {
    env: { get: async (name: string) => (name === 'HOME' ? '/h' : undefined) },
    fs: {
      list: async () => [...logs].map(([name, l]) => ({ name, kind: 'file', size: l.size, mtimeMs: 5, isLink: false })),
      read: async (p: string) => (reads.push(p), logs.get(p.slice(dir.length + 1))!.text),
    },
  }
  const host1 = claudeHost(claude as unknown as EngineInterface)
  const host2 = claudeHost(claude as unknown as EngineInterface)
  await host1.lead.usage('/t1546/app', { kind: 'all' }, 0)
  expect(reads.length).toBe(2)
  await host2.lead.usage('/t1546/app', { kind: 'all' }, 0)
  expect(reads.length).toBe(2)
  logs.set('a.jsonl', { text: line('m1') + '\n' + line('m3'), size: 150 })
  await claudeHost(claude as unknown as EngineInterface).lead.usage('/t1546/app', { kind: 'all' }, 0)
  expect(reads.slice(2)).toEqual([`${dir}/a.jsonl`])
})

test("Claude Code's adapter: host.lead.usage reads the lead's calls from Claude Code's session logs through the same host", async () => {
  const listed: string[] = []
  const claude = {
    env: { get: async (name: string) => (name === 'HOME' ? '/h' : undefined) },
    fs: { list: async (d: string) => (listed.push(d), []) },
  }
  const host = claudeHost(claude as unknown as EngineInterface)
  expect(await host.lead.usage('/p/app', { kind: 'all' }, 0)).toEqual({ lead: [], leadSessions: 0, leadFrom: "Claude Code's session logs" })
  expect(listed).toEqual(['/h/.claude/projects/-p-app'])
})

test("T-1303: a test limit over $.process.run's ten minutes goes through $.process.spawn, which collects the output and stops at the limit", async () => {
  const runs: unknown[] = []
  const timers: Array<() => void> = []
  const mk = (pieces: Array<{ stream: 'stdout' | 'stderr'; text: string }>, hang = false) => async function* () {
    for (const p of pieces) yield p
    if (hang) await new Promise(() => {})
    return { code: 3, signal: null }
  }
  const claude = (gen: () => AsyncGenerator<unknown, unknown>, spawned: unknown[]) => ({
    session: { root: async () => '/p' },
    process: { run: async (argv: readonly string[], init?: unknown) => (runs.push([argv, init]), { exitCode: 0, stdout: 'capped', stderr: '' }), spawn: (r: unknown) => (spawned.push(r), gen()) },
    clock: { after: (_ms: number, fn: () => void) => (timers.push(fn), { cancel: () => {} }) },
  })
  const spawned: unknown[] = []
  const host = claudeHost(claude(mk([{ stream: 'stdout', text: 'a' }, { stream: 'stderr', text: 'b' }, { stream: 'stdout', text: 'c' }]), spawned) as unknown as EngineInterface)
  // within ten minutes: $.process.run as before
  expect((await host.run(['sh'], { cwd: '/p', timeoutMs: 600_000 })).stdout).toBe('capped')
  // over: spawn, output collected, exit code kept
  expect(await host.run(['sh', '-c', 'x'], { cwd: '/p', timeoutMs: 1_800_000 })).toEqual({ exitCode: 3, stdout: 'ac', stderr: 'b' })
  expect(spawned).toEqual([{ argv: ['/bin/sh', '-c', 'echo "__symcc_pid__$$" >&2; exec "$@"', 'sh', 'sh', '-c', 'x'], cwd: '/p' }])
  expect(runs.length).toBe(1)
  // past the limit: throws the words the timeout check reads, with the real limit
  // a command that hangs and prints nothing but its pid: next() never settles, so the host kills it by that pid
  const hung = claudeHost(claude(mk([{ stream: 'stderr', text: '__symcc_pid__4242\n' }], true), []) as unknown as EngineInterface)
  const p = hung.run(['sh'], { cwd: '/p', timeoutMs: 1_800_000 }).catch((e: Error) => e.message)
  for (let i = 0; i < 20; i++) await Promise.resolve()
  timers[timers.length - 1]!()
  expect(await p).toMatch(/still running after 1800000ms/)
  // T-1476: the whole group (kill -- -pid) and every level of children go, not just one level
  const killed = JSON.stringify(runs[runs.length - 1])
  expect(killed).toContain('kill -KILL -- -4242')
  expect(killed).toContain('pgrep -P')
  expect(killed).toContain('k 4242')
})

/** T-1475: Claude Code has no `process`, so Windows and PATH come from $.env (OS = Windows_NT). */
const winClaude = (os: string | undefined) => {
  const runs: Array<[readonly string[], { env?: Record<string, string> } | undefined]> = []
  const spawned: Array<{ argv: string[]; env?: Record<string, string> }> = []
  const GIT = 'C:\\Program Files\\Git'
  const claude = {
    env: { get: async (n: string) => (n === 'OS' ? os : n === 'PATH' ? 'C:\\Windows;C:\\Program Files\\Git\\cmd' : undefined) },
    session: { root: async () => 'C:\\p' },
    process: {
      run: async (argv: readonly string[], init?: { env?: Record<string, string> }) => {
        runs.push([argv, init])
        return { exitCode: 0, stdout: argv[0] === 'git' ? `${GIT}\\mingw64\\libexec\\git-core\n` : '', stderr: '' }
      },
      spawn: (r: { argv: string[]; env?: Record<string, string> }) => (spawned.push(r), (async function* () { return { code: 0, signal: null } })()),
    },
    clock: { after: () => ({ cancel: () => {} }) },
  }
  return { host: claudeHost(claude as unknown as EngineInterface), runs, spawned, GIT }
}

test('T-1475: Claude Code on Windows runs Unix tools from Git usr\\bin, with Git first on the PATH from $.env', async () => {
  const w = winClaude('Windows_NT')
  await w.host.run(['mkdir', '-p', 'x'])
  await w.host.run(['/bin/sh', '-c', 'npm test'])
  const tools = w.runs.filter(r => r[0][0] !== 'git')
  expect(tools[0]![0]).toEqual([`${w.GIT}\\usr\\bin\\mkdir.exe`, '-p', 'x'])
  expect(tools[1]![0]).toEqual([`${w.GIT}\\usr\\bin\\sh.exe`, '-c', 'npm test'])
  expect(tools[1]![1]!.env).toEqual({ PATH: `${w.GIT}\\usr\\bin;C:\\Windows;C:\\Program Files\\Git\\cmd` })
  expect(w.runs.filter(r => r[0][1] === '--exec-path').length).toBe(1)
})

test('T-1475: Claude Code with OS unset changes nothing', async () => {
  const w = winClaude(undefined)
  await w.host.run(['mkdir', 'x'])
  await w.host.run(['/bin/sh', '-c', 'true'])
  expect(w.runs.map(r => r[0])).toEqual([['mkdir', 'x'], ['/bin/sh', '-c', 'true']])
})

test("T-1475: runLong on Windows starts Git's sh.exe, not /bin/sh", async () => {
  const w = winClaude('Windows_NT')
  await w.host.run(['npm', 'test'], { cwd: 'C:\\p', timeoutMs: 1_800_000 })
  expect(w.spawned.length).toBe(1)
  expect(w.spawned[0]!.argv[0]).toBe(`${w.GIT}\\usr\\bin\\sh.exe`)
  expect(w.spawned[0]!.env!.PATH).toBe(`${w.GIT}\\usr\\bin;C:\\Windows;C:\\Program Files\\Git\\cmd`)
})
