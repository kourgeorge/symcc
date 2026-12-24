// T-1720: a follow-only session (the MCP server) hands a scout run to the driving session: the request is written on the
// board with nothing started here, and the driver takes it off the board and runs it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { entry } from './fakes'
import { withStarts, turnNow } from './starts'
import { addTask, find, emptyBoard, leadText, parseBoard, readBoardValue, STEER_TEXT, WRAP_UP_TEXT } from '../engine/board'
import { moveStage } from '../engine/app/move'
import { approve } from '../engine/app/approve'
import { runScoutNow, scheduleScouts } from '../engine/app/scouts'
import { takeDriverRequests, sendToDriver, reconcileOwn } from '../engine/app/driver-requests'
import { dropTool, changeTool } from '../engine/app/change-tool'
import { markMerged } from '../engine/app/merged'
import { endCheck, stopAsked } from '../engine/app/limits'
import { setBoardMode, setSymcc } from '../engine/app/board-mode'
import { runNowTool, pauseTool, askTool } from '../engine/app/task-tools'
import { pump } from '../engine/app/workers'
import { takeReplies, claimLead, publish } from '../engine/app/lead'
import { S, scoutState, scoutRuns, timers, leadQueue, approving, workers, queuedWorkers, beats } from '../engine/app/state'
import { load, change } from '../engine/app/store'
import { startBoardWatch } from '../engine/app/session-start'
import { type Board } from '../engine/board'
import { fakeHost } from './fake-host'

const ROOT = '/repo'
const LEAD = `${ROOT}/.symcc/lead.json`
const BOARD = `${ROOT}/.symcc/board.json`
const sleep = (ms: number) => new Promise<void>(r => (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, ms))

/** In-memory files (a board in auto mode, one on-demand scout "gaps"). */
function world() {
  const files = new Map<string, string>()
  files.set(BOARD, JSON.stringify({ ...emptyBoard(), mode: 'auto' }))
  files.set(`${ROOT}/.symcc/scouts/gaps.md`, '---\nevery_minutes: 0\n---\nLook for gaps.\n')
  const w = fakeHost({
    session: { id: async () => S.me },
    fs: {
      exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async (p: string) => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p: string, t: string) => void files.set(p, t),
      list: async (d: string) => [...files.keys()].filter(k => k.startsWith(`${d}/`)).map(k => entry(k.slice(d.length + 1))),
    },
    run: async argv => {
      const args = argv.slice(1).filter(a => !a.startsWith('-'))
      if (argv[0] === 'mv') {
        files.set(args[1]!, files.get(args[0]!)!)
        files.delete(args[0]!)
      }
      if (argv[0] === 'ln' && !files.has(args[1]!)) files.set(args[1]!, files.get(args[0]!) ?? '')
      if (argv[0] === 'rm') for (const a of args) files.delete(a)
      return { exitCode: 0, stdout: argv[0] === 'git' ? 'main' : '', stderr: '' }
    },
    agents: { list: async () => [] },
    clock: { after: (_ms, _f) => ({ cancel() {} }) },
    lead: { send: async () => undefined },
  })
  S.root = ROOT
  S.me = 'a'
  S.driving = true
  S.followOnly = false
  S.gitState = 'ok'
  S.enabledNow = true
  S.leadTimer = null
  scoutState.clear()
  scoutRuns.clear()
  timers.splice(0)
  leadQueue.splice(0)
  return { ...w, files }
}

// T-1913: what a request asks, without who asked and when (those are checked in the T-1913 tests)
const requests = (files: Map<string, string>) => parseBoard(files.get(BOARD)!).driver_requests?.map(({ from: _f, at: _a, ...r }) => r)
const rawRequests = (files: Map<string, string>) => parseBoard(files.get(BOARD)!).driver_requests

test('a follow-only session writes a scout-run request for the driver (nothing starts here); the driving session takes it and starts the scout', async () => {
  const w = world()
  await scheduleScouts(w.host)
  S.driving = false
  S.followOnly = true
  // no driver (no lead.json): nothing is written
  expect(await runScoutNow(w.host, 'gaps')).toContain('no `symcc serve` is running')
  expect(requests(w.files)).toBeUndefined()
  // a driver beats: the request is written and answered at once; nothing starts here
  w.files.set(LEAD, leadText('serve-session', Date.now()))
  expect(await runScoutNow(w.host, 'gaps')).toBe('scout gaps: run sent to symcc serve; see news')
  expect(requests(w.files)).toEqual([{ action: 'scout', id: 'gaps' }])
  await turnNow(w.host)
  expect(w.spawns.length).toBe(0)
  // a follow-only session takes no request either
  await takeDriverRequests(w.host)
  expect(requests(w.files)?.length).toBe(1)
  // the driver takes it off the board and runs the scout
  S.followOnly = false
  S.driving = true
  w.files.set(LEAD, leadText(S.me, Date.now()))
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 100 && !w.spawns.length; i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  expect(w.spawns.length).toBe(1)
  expect(requests(w.files)).toBeUndefined()
  expect(scoutState.get('gaps')?.running).toBe(true)
})

// T-1721: the lead's move to tests or check from a follow-only session is handed whole to the driver; nothing is written here.
const failedBoard = (w: ReturnType<typeof world>) => {
  const [b, t] = addTask(emptyBoard(), { title: 'x', details: 'y', origin: { by: 'owner', why: 'a test' } }, new Date().toISOString())
  w.files.set(BOARD, JSON.stringify({ ...b, mode: 'auto', tasks: b.tasks.map(x => (x.id === t.id ? { ...x, status: 'failed', note: 'broke', attempts: 2 } : x)) }))
  w.files.set(`${ROOT}/.symcc/worktrees/${t.id}/.git`, 'gitdir')
  return t.id
}
const gitFake = (w: ReturnType<typeof world>) => {
  const run = w.host.run
  w.host.run = async (argv, o) => (argv[0] === 'git' && (argv.includes('--is-inside-work-tree') || argv.includes('--show-cdup')) ? { exitCode: 0, stdout: argv.includes('--show-cdup') ? '' : 'true\n', stderr: '' } : run(argv, o))
}
const taskOf = (files: Map<string, string>, id: string) => find(parseBoard(files.get(BOARD)!), id)!

test('T-1721: a move to tests from a follow-only session changes nothing with no driver, and is one request with a driver; check starts no checker here', async () => {
  const w = world()
  gitFake(w)
  const id = failedBoard(w)
  S.driving = false
  S.followOnly = true
  const before = JSON.stringify(taskOf(w.files, id))
  expect(await moveStage(w.host, id, 'tests')).toContain('was not sent')
  expect(await moveStage(w.host, id, 'check')).toContain('was not sent')
  expect(JSON.stringify(taskOf(w.files, id))).toBe(before)
  expect(requests(w.files)).toBeUndefined()
  w.files.set(LEAD, leadText('serve-session', Date.now()))
  expect(await moveStage(w.host, id, 'tests')).toContain('sent to symcc serve')
  expect(requests(w.files)).toEqual([{ action: 'move', id, stage: 'tests' }])
  // one request per task: a later move replaces it
  expect(await moveStage(w.host, id, 'check')).toContain('sent to symcc serve')
  expect(requests(w.files)).toEqual([{ action: 'move', id, stage: 'check' }])
  expect(JSON.stringify(taskOf(w.files, id))).toBe(before)
  expect(w.spawns.length).toBe(0)
})

test('T-1721: the driver runs a handed move to tests: it moves to review and goes into the merge line (the fake repo then fails it at prep)', async () => {
  const w = world()
  gitFake(w)
  const id = failedBoard(w)
  S.driving = false
  S.followOnly = true
  w.files.set(LEAD, leadText('serve-session', Date.now()))
  await moveStage(w.host, id, 'tests')
  S.followOnly = false
  S.driving = true
  w.files.set(LEAD, leadText(S.me, Date.now()))
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 100 && !taskOf(w.files, id).timeline.some(h => h.text.includes('prep → failed')); i++) await sleep(5)
  const t = taskOf(w.files, id)
  const texts = t.timeline.map(h => h.text)
  expect(texts.some(x => x.includes('failed → review') && x.includes('moved to tests by the lead'))).toBe(true)
  expect(texts.some(x => x.includes('prep → failed'))).toBe(true) // the merge line ran in the driver
  expect(requests(w.files)).toBeUndefined()
})

// T-1722: the failure paths of driver requests. A request waits on the board, so its task can change before the driver takes it.
/** A board in auto mode holding tasks T-1.. with the given statuses, and `reqs` waiting for the driver. */
const boardWith = (w: ReturnType<typeof world>, statuses: string[], reqs: unknown[]) => {
  let b = emptyBoard()
  for (const _ of statuses) b = addTask(b, { title: 'x', details: 'y', origin: { by: 'owner', why: 'a test' } }, new Date().toISOString())[0]
  w.files.set(BOARD, JSON.stringify({ ...b, mode: 'auto', tasks: b.tasks.map((t, i) => ({ ...t, status: statuses[i] })), driver_requests: reqs }))
}
const asDriver = (w: ReturnType<typeof world>) => {
  S.followOnly = false
  S.driving = true
  w.files.set(LEAD, leadText(S.me, Date.now()))
}
/** Waits (a bounded number of short pauses) until a lead line contains `part`. */
const leadLine = async (part: string) => {
  for (let i = 0; i < 200 && !leadQueue.some(l => l.includes(part)); i++) await sleep(5)
  return leadQueue.filter(l => l.includes(part))
}

test('T-1722: an approve request for a task that is no longer in review tells the lead it failed, and the request is gone', async () => {
  const w = world()
  boardWith(w, ['todo'], [{ action: 'approve', id: 'T-1' }])
  asDriver(w)
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: approve (asked through the MCP server): failed:')
  expect(lines.length).toBe(1)
  expect(lines[0]).toContain('not ready for review')
  expect(requests(w.files)).toBeUndefined()
})

test('T-1722: a move-to-tests request for a task that can no longer be moved tells the lead, and the task is unchanged', async () => {
  const w = world()
  boardWith(w, ['dropped'], [{ action: 'move', id: 'T-1', stage: 'tests' }])
  // the board is saved in parts once the driver takes the request, so compare what a move would change, read through load
  const facts = async () => {
    const t = find(await load(w.host), 'T-1')!
    return JSON.stringify({ status: t.status, note: t.note, attempts: t.attempts, test_tries: t.test_tries, timeline: t.timeline })
  }
  const before = await facts()
  asDriver(w)
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: move to tests (asked through the MCP server): failed:')
  expect(lines.length).toBe(1)
  expect(lines[0]).toContain('a task can be moved from')
  expect(await facts()).toBe(before)
  expect(requests(w.files)).toBeUndefined()
})

test('T-1722: a request for a task that is already done tells the lead nothing', async () => {
  const w = world()
  // T-2's failed approve is the marker: once the lead hears it, T-1's request has had the same time to answer
  boardWith(w, ['done', 'todo'], [{ action: 'approve', id: 'T-1' }, { action: 'approve', id: 'T-2' }])
  asDriver(w)
  await takeDriverRequests(w.host)
  expect((await leadLine('T-2: approve')).length).toBe(1)
  await sleep(20)
  expect(leadQueue.some(l => l.includes('T-1'))).toBe(false)
  expect(requests(w.files)).toBeUndefined()
})

test('T-1722: sendToDriver keeps one request per action and id', async () => {
  const w = world()
  S.driving = false
  S.followOnly = true
  w.files.set(LEAD, leadText('serve-session', Date.now()))
  expect(await sendToDriver(w.host, { action: 'run', id: 'T-4' })).toContain('sent to symcc serve')
  await sendToDriver(w.host, { action: 'run', id: 'T-4' })
  await sendToDriver(w.host, { action: 'approve', id: 'T-4' })
  expect(requests(w.files)).toEqual([
    { action: 'run', id: 'T-4' },
    { action: 'approve', id: 'T-4' },
  ])
})

test('T-1722: readBoardValue keeps only good driver requests (a known action, an id, anyway only when true)', () => {
  const r = readBoardValue({ ...emptyBoard(), driver_requests: [{ action: 'nuke', id: 'T-1' }, { action: 'run', id: '' }, { action: 'run', id: 'T-2', anyway: 'yes' }, 7] })
  expect(r.board.driver_requests).toEqual([{ action: 'run', id: 'T-2' }])
})

test('T-1722: readBoardValue drops the driver_requests key when no entry is good, and says it fixed it', () => {
  const r = readBoardValue({ ...emptyBoard(), driver_requests: [{ action: 'nuke', id: 'T-1' }, { action: 'run', id: '' }, 7] })
  expect('driver_requests' in r.board).toBe(false)
  expect(r.fixed).toContain('driver_requests')
})

// T-1724: a pause this session wrote itself (its own stops are done) is not "just paused" at the next pump: Run now's task keeps running.
test('T-1724: pause in this window, then run now: the next pump keeps the run now task running', async () => {
  const w = world()
  gitFake(w)
  w.files.set(BOARD, JSON.stringify(addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'One', files: ['src/'], merge_into: 'main' }, new Date().toISOString())[0]))
  S.startupDone = true
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!)) // a pump on the unpaused board
  // setBoardMode itself (every pause goes through it: /symcc-settings, the panel, the lead's settings tool) pumps nothing on pause
  expect(await setBoardMode(w.host, 'paused', 'you')).toContain('paused')
  expect(parseBoard(w.files.get(BOARD)!).mode).toBe('paused')
  expect(await runNowTool(w.host, 'T-1', false)).toContain('T-1 started now')
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  await pump(w.host)
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  expect(taskOf(w.files, 'T-1').note ?? '').not.toContain('stopped')
  expect(queuedWorkers.has('T-1') || [...workers.values()].some(x => x.task === 'T-1')).toBe(true)
})

// T-1724: a pause another process wrote (the board turns paused under this session) still stops this session's workers.
test('T-1724: a pause written by another process stops the workers at the next pump', async () => {
  const w = world()
  w.files.set(BOARD, JSON.stringify(addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'One', files: ['src/'], merge_into: 'main' }, new Date().toISOString())[0]))
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
  const b0 = parseBoard(w.files.get(BOARD)!)
  w.files.set(BOARD, JSON.stringify({ ...b0, mode: 'paused', tasks: b0.tasks.map(x => ({ ...x, status: 'doing' })) }))
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
  expect(workers.has('ag1')).toBe(false)
  expect(w.sent.map(x => x.to)).toContain('ag1')
  expect(taskOf(w.files, 'T-1').status).toBe('todo')
})

// T-1723: a drop from a follow-only session never removes the folder (serve may be merging in it); the driver stops the
// task's agents and removes the folder then.
test('T-1723: drop during a merge from a follow-only session keeps the folder; the driver stops the merge and removes it', async () => {
  const w = world()
  gitFake(w)
  const removed: string[] = []
  const run = w.host.run
  w.host.run = async (argv, o) => {
    if (argv[0] === 'git' && argv.includes('worktree') && argv.includes('remove')) removed.push(argv.at(-1)!)
    return run(argv, o)
  }
  const id = failedBoard(w)
  const b0 = parseBoard(w.files.get(BOARD)!)
  w.files.set(BOARD, JSON.stringify({ ...b0, tasks: b0.tasks.map(x => ({ ...x, status: 'review' })) }))
  S.driving = false
  S.followOnly = true
  expect(await dropTool(w.host, id, {})).toContain(`${id} dropped`)
  expect(taskOf(w.files, id).status).toBe('dropped')
  expect(removed).toEqual([])
  // the driver is merging it (approving): its next pump stops the merge, and the folder goes when that check ends
  S.followOnly = false
  S.driving = true
  approving.add(id)
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
  expect(stopAsked.get(id)).toBe('dropped')
  expect(removed).toEqual([])
  approving.delete(id)
  await endCheck(w.host, id)
  expect(removed.length).toBe(1)
  expect(removed[0]).toContain(id)
  expect(stopAsked.has(id)).toBe(false)
})

// T-1729: a note or "Stop it" from a follow-only session reaches the worker that runs in the driver (`symcc serve`).
/** A board with T-1 doing on try 1 (started 10 minutes ago), `live` as given. */
const doingBoard = (w: ReturnType<typeof world>, live: Record<string, unknown> = {}) => {
  const [b] = addTask(emptyBoard(), { title: 'x', details: 'y', origin: { by: 'owner', why: 'a test' } }, new Date().toISOString())
  const started = new Date(Date.now() - 600_000).toISOString()
  w.files.set(BOARD, JSON.stringify({ ...b, mode: 'auto', tasks: b.tasks.map(t => ({ ...t, status: 'doing', attempts: 1, note: 'worker on it', runs: [{ started }], live: { session: 'serve-session', phase: 'worker', ...live } })) }))
}
const asFollower = (w: ReturnType<typeof world>) => {
  S.driving = false
  S.followOnly = true
  w.files.set(LEAD, leadText('serve-session', Date.now()))
}

test('T-1729: a note-only change from a follow-only session keeps the task doing and writes one send request; the driver sends the note to its worker, no restart', async () => {
  const w = world()
  doingBoard(w)
  asFollower(w)
  const out = await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })
  expect(out).toContain('sent to symcc serve')
  const t = taskOf(w.files, 'T-1')
  expect(t.status).toBe('doing')
  expect(t.attempts).toBe(1)
  expect(t.details).toContain('use the new helper') // a later try still gets it
  expect(t.runs?.at(-1)?.ended).toBeUndefined()
  expect(requests(w.files)).toEqual([{ action: 'send', id: 'T-1', text: 'note', note: 'use the new helper' }])
  // the driver has the worker: the note goes to it, the task stays on the same try
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: note for its running worker')
  expect(lines[0]).toContain('no restart')
  expect(w.sent).toEqual([{ to: 'ag1', text: STEER_TEXT('use the new helper') }])
  expect(workers.has('ag1')).toBe(true)
  const after = taskOf(w.files, 'T-1')
  expect(after.status).toBe('doing')
  expect(after.attempts).toBe(1)
  expect(requests(w.files)).toBeUndefined()
  // and its next pump leaves the worker running
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
  expect(workers.has('ag1')).toBe(true)
  workers.delete('ag1')
})

test('T-1729: a note the driver has no worker for restarts the task with the note in its details, and the lead is told', async () => {
  const w = world()
  doingBoard(w)
  asFollower(w)
  await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })
  asDriver(w)
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: note for its running worker')
  expect(lines[0]).toContain('restarts with the note')
  const t = taskOf(w.files, 'T-1')
  expect(t.status === 'todo' || t.status === 'doing').toBe(true)
  expect(t.details).toContain('use the new helper')
  expect(t.timeline.some(h => h.kind === 'restarted')).toBe(true)
})

test('T-1810: a note whose send to the running worker fails stops that worker and restarts the task with the note, and the lead is told why', async () => {
  const w = world()
  w.host.agents.send = async () => Promise.reject(new Error('session gone'))
  doingBoard(w)
  asFollower(w)
  await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: note for its running worker')
  expect(lines[0]).toContain('the send failed (session gone)')
  expect(lines[0]).toContain('restarts with the note')
  expect(workers.has('ag1')).toBe(false)
  const t = taskOf(w.files, 'T-1')
  expect(t.status === 'todo' || t.status === 'doing').toBe(true)
  expect(t.details).toContain('use the new helper')
  expect(t.timeline.some(h => h.kind === 'restarted' && h.reason === 'changed')).toBe(true)
  expect(requests(w.files)).toBeUndefined()
  workers.delete('ag1')
})

test('T-1810: a "Stop it" whose send to the running worker fails keeps wrap_up on the board and tells the lead it stops when its time is up', async () => {
  const w = world()
  w.host.agents.send = async () => Promise.reject(new Error('session gone'))
  doingBoard(w, { time_ask: new Date().toISOString() })
  asFollower(w)
  await changeTool(w.host, 'T-1', { answer: 'Stop it' })
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: "time is up"')
  expect(lines[0]).toContain('not sent: the send failed')
  expect(lines[0]).toContain('it is stopped when its time is up')
  const t = taskOf(w.files, 'T-1')
  expect(t.live?.wrap_up).toBeDefined()
  expect(t.status).toBe('doing')
  expect(requests(w.files)).toBeUndefined()
  workers.delete('ag1')
})

test('T-1729: a note whose task handed back before the driver took it leaves the task and its check alone', async () => {
  const w = world()
  doingBoard(w)
  asFollower(w)
  await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })
  // the worker hands back before serve's next pump: its run ended, its check runs
  const b = parseBoard(w.files.get(BOARD)!)
  w.files.set(BOARD, JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, runs: [{ ...t.runs![0], ended: new Date().toISOString(), ended_by: 'handed back' }], live: { ...t.live, checking: new Date().toISOString() } })) }))
  asDriver(w)
  await takeDriverRequests(w.host)
  const lines = await leadLine('T-1: note for its running worker')
  expect(lines[0]).toContain('handed back')
  const t = taskOf(w.files, 'T-1')
  expect(t.status).toBe('doing')
  expect(t.runs?.at(-1)?.ended_by).toBe('handed back')
  expect(t.details).toContain('use the new helper')
  expect(t.timeline.some(h => h.kind === 'restarted')).toBe(false)
})

test('T-1729: "Stop it" from a follow-only session writes wrap_up and the driver tells its worker WRAP_UP_TEXT', async () => {
  const w = world()
  doingBoard(w, { time_ask: new Date().toISOString() })
  asFollower(w)
  const out = await changeTool(w.host, 'T-1', { answer: 'Stop it' })
  expect(out).toContain('sent to symcc serve')
  expect(taskOf(w.files, 'T-1').live?.wrap_up).toBeDefined()
  expect(requests(w.files)).toEqual([{ action: 'send', id: 'T-1', text: 'wrap-up' }])
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  await leadLine('T-1: "time is up"')
  expect(w.sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
  expect(requests(w.files)).toBeUndefined()
  workers.delete('ag1')
})

test('T-1729: with no driver running, a note or "Stop it" from a follow-only session writes nothing and says so', async () => {
  const w = world()
  doingBoard(w, { time_ask: new Date().toISOString() })
  S.driving = false
  S.followOnly = true
  const before = w.files.get(BOARD)
  expect(await changeTool(w.host, 'T-1', { answer: 'Stop it' })).toContain('no `symcc serve` is running')
  expect(w.files.get(BOARD)).toBe(before)
  doingBoard(w)
  const before2 = w.files.get(BOARD)
  expect(await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })).toContain('no `symcc serve` is running')
  expect(w.files.get(BOARD)).toBe(before2)
  expect(w.sent).toEqual([])
})

// T-1911: any window that doesn't drive (not only the follow-only MCP server) sends Run now and a scout run to the driving window.
/** This window follows (not follow-only); session "b" drives, named "VS Code" in lead.json. */
const asWindowFollower = (w: ReturnType<typeof world>) => {
  S.driving = false
  S.followOnly = false
  w.files.set(LEAD, leadText('b-session', Date.now(), { name: 'VS Code' }))
}

test('T-1911: Run now in a window that follows writes a run request for the driving window (nothing starts here); the driver starts the task', async () => {
  const w = world()
  gitFake(w)
  boardWith(w, ['todo'], [])
  asWindowFollower(w)
  expect(await runNowTool(w.host, 'T-1', false)).toBe('T-1: run now sent to the driving window "VS Code" (session b-sessio); see news')
  expect(requests(w.files)).toEqual([{ action: 'run', id: 'T-1' }])
  await turnNow(w.host)
  expect(w.spawns.length).toBe(0)
  expect(taskOf(w.files, 'T-1').status).toBe('todo')
  // the driver takes it off the board and starts the task through the same checks
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 100 && !w.spawns.length; i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  expect(w.spawns.length).toBe(1)
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  expect(requests(w.files)).toBeUndefined()
})

test('T-1911: a scout run in a window that follows writes a scout request for the driving window; the driver starts the scout', async () => {
  const w = world()
  await scheduleScouts(w.host)
  asWindowFollower(w)
  expect(await runScoutNow(w.host, 'gaps')).toBe('scout gaps: run sent to the driving window "VS Code" (session b-sessio); see news')
  expect(requests(w.files)).toEqual([{ action: 'scout', id: 'gaps' }])
  await turnNow(w.host)
  expect(w.spawns.length).toBe(0)
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 100 && !w.spawns.length; i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  expect(w.spawns.length).toBe(1)
  expect(scoutState.get('gaps')?.running).toBe(true)
  expect(requests(w.files)).toBeUndefined()
})

test('T-1911: with no live driver, Run now and a scout run in a window that follows say nothing drives, and the board gets no request', async () => {
  const w = world()
  await scheduleScouts(w.host)
  boardWith(w, ['todo'], [])
  S.driving = false
  S.followOnly = false
  // a stale heartbeat is no driver either
  w.files.set(LEAD, leadText('b-session', Date.now() - 10 * 60_000, { name: 'VS Code' }))
  const before = w.files.get(BOARD)
  expect(await runNowTool(w.host, 'T-1', false)).toBe('T-1: run now was not sent: nothing drives this board (no window drives it now), so nothing was asked; run /symcc-drive here and ask again.')
  expect(await runScoutNow(w.host, 'gaps')).toContain('scout gaps: run was not sent: nothing drives this board')
  expect(w.files.get(BOARD)).toBe(before)
  expect(requests(w.files)?.length ?? 0).toBe(0)
  expect(w.spawns.length).toBe(0)
})

// T-1913: a request says who asked and when; a stale one is dropped, and the outcome goes back to the asking window.
const repliesOf = (files: Map<string, string>) => parseBoard(files.get(BOARD)!).driver_replies

test('T-1913: a request older than 10 min is dropped, not run, and the news says how old it was', async () => {
  const w = world()
  gitFake(w)
  boardWith(w, ['todo'], [{ action: 'run', id: 'T-1', from: { session: 'c-session', app: 'Claude Code' }, at: Date.now() - 15 * 60_000 }])
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  const lines = await leadLine('T-1: run now (asked by Claude Code (session c-sessio)): dropped: asked 15 min ago')
  expect(lines.length).toBe(1)
  await turnNow(w.host)
  expect(w.spawns.length).toBe(0)
  expect(taskOf(w.files, 'T-1').status).toBe('todo')
  expect(requests(w.files)).toBeUndefined()
  // the asking window still hears it was dropped
  expect(repliesOf(w.files)?.map(r => r.to)).toEqual(['c-session'])
  expect(repliesOf(w.files)?.[0]?.text).toContain('dropped: asked 15 min ago')
})

test('T-1913: Run now in a follower carries who asked and when; the outcome reaches that follower once, labelled with its sender', async () => {
  const w = world()
  gitFake(w)
  boardWith(w, ['todo'], [])
  asWindowFollower(w)
  w.host.session.name = async () => 'my window'
  const toasts: string[] = []
  w.host.ui.toast = (t: string) => void toasts.push(t)
  const before = Date.now()
  expect(await runNowTool(w.host, 'T-1', false)).toContain('sent to the driving window "VS Code"')
  const [req] = rawRequests(w.files)!
  expect(req!.from).toEqual({ session: 'a', app: S.W.app, name: 'my window' })
  expect(req!.at! >= before && req!.at! <= Date.now()).toBe(true)
  // the driving window (session b-session) takes it and runs it
  S.me = 'b-session'
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 200 && !(repliesOf(w.files)?.length && w.spawns.length); i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  expect(w.spawns.length).toBe(1)
  expect(repliesOf(w.files)?.map(r => r.to)).toEqual(['a'])
  // back in the asking window: it shows the outcome once (a toast and its lead's news), and takes it off the board
  S.me = 'a'
  asWindowFollower(w)
  leadQueue.splice(0)
  const label = `T-1: run now (asked by ${S.W.app} "my window" (session a)): `
  const got = await takeReplies(w.host)
  expect(got.length).toBe(1)
  expect(got[0]!.startsWith(label)).toBe(true)
  expect(toasts.filter(t => t.includes(label)).length).toBe(1)
  expect(leadQueue.filter(l => l.startsWith(label)).length).toBe(1)
  expect(repliesOf(w.files)).toBeUndefined()
  expect(await takeReplies(w.host)).toEqual([])
  expect(toasts.filter(t => t.includes(label)).length).toBe(1)
})

test('T-1922: a reply the window\'s own load and redraw sees first is still shown once by its next heartbeat', async () => {
  const w = world()
  boardWith(w, ['todo'], [])
  let tick = 1
  const write = w.host.fs.write
  w.host.fs.write = async (p: string, t: string) => {
    tick++
    return write(p, t)
  }
  w.host.fs.stat = async (p: string) => {
    if (!w.files.has(p)) throw new Error(`no file ${p}`)
    return { kind: 'file', size: w.files.get(p)!.length, mtimeMs: tick, isLink: false }
  }
  asWindowFollower(w)
  const toasts: string[] = []
  w.host.ui.toast = (t: string) => void toasts.push(t)
  // the driving window writes a reply for window "a" (another process: board.json changes under this window)
  const b = parseBoard(w.files.get(BOARD)!)
  w.files.set(BOARD, JSON.stringify({ ...b, driver_replies: [{ to: 'a', text: 'T-1: run now: started', at: Date.now() }] }))
  tick++
  // window "a" loads and redraws the board (a board tool call) before its heartbeat
  await publish(w.host, await load(w.host))
  await claimLead(w.host)
  expect(toasts.filter(t => t.includes('T-1: run now: started')).length).toBe(1)
  expect(leadQueue.filter(l => l.includes('T-1: run now: started')).length).toBe(1)
  expect(repliesOf(w.files)).toBeUndefined()
  // a later heartbeat shows nothing again
  await claimLead(w.host)
  expect(toasts.filter(t => t.includes('T-1: run now: started')).length).toBe(1)
})

test('T-1913: an old request without from or at still runs, labelled as asked through the MCP server, with no reply on the board', async () => {
  const w = world()
  gitFake(w)
  boardWith(w, ['todo'], [{ action: 'run', id: 'T-1' }])
  expect(rawRequests(w.files)).toEqual([{ action: 'run', id: 'T-1' }])
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 100 && !w.spawns.length; i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  expect(w.spawns.length).toBe(1)
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  expect((await leadLine('T-1: run now (asked through the MCP server): ')).length).toBe(1)
  expect(repliesOf(w.files)).toBeUndefined()
})

// T-1915: approve, a move to tests or check, a note and "Stop it" from a window that follows go to the driving window too.
/** T-1 in review with its folder, for an approve. */
const reviewBoard = (w: ReturnType<typeof world>) => {
  const id = failedBoard(w)
  const b = parseBoard(w.files.get(BOARD)!)
  w.files.set(BOARD, JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'review', note: 'checks passed' })) }))
  return id
}
const mergeRan = (w: ReturnType<typeof world>, id: string) => taskOf(w.files, id).timeline.some(h => h.text.includes('prep → failed'))

test('T-1915: Approve in a window that follows puts an approve request on the board (nothing merges here); the driving window merges it', async () => {
  const w = world()
  gitFake(w)
  const id = reviewBoard(w)
  asWindowFollower(w)
  const before = JSON.stringify(taskOf(w.files, id))
  expect(await approve(w.host, id)).toBe(`${id}: approve sent to the driving window "VS Code" (session b-sessio); see news`)
  expect(requests(w.files)).toEqual([{ action: 'approve', id }])
  for (let i = 0; i < 10; i++) await sleep(5)
  expect(JSON.stringify(taskOf(w.files, id))).toBe(before)
  expect(approving.has(id)).toBe(false)
  S.me = 'b-session'
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  // the merge ran in the driver (the fake repo's folder is off the branch, so it stops at the commit step)
  const lines = await leadLine(`${id}: approve (asked by ${S.W.app} (session a)): ${id} was not merged`)
  expect(lines.length).toBe(1)
  expect(taskOf(w.files, id).timeline.some(h => h.text.includes('owner edited files before approving'))).toBe(true)
  expect(requests(w.files)).toBeUndefined()
  for (let i = 0; i < 200 && !repliesOf(w.files)?.length; i++) await sleep(5)
  expect(repliesOf(w.files)?.map(r => r.to)).toEqual(['a'])
})

test('T-1915: with nothing driving, Approve in a window that follows still merges here and writes no request', async () => {
  const w = world()
  gitFake(w)
  const id = reviewBoard(w)
  S.driving = false
  S.followOnly = false
  w.files.set(LEAD, leadText('b-session', Date.now() - 10 * 60_000, { name: 'VS Code' }))
  expect(await approve(w.host, id)).toContain(`${id} was not merged`) // the merge ran here (and stopped at the fake repo's commit step)
  expect(taskOf(w.files, id).timeline.some(h => h.text.includes('owner edited files before approving'))).toBe(true)
  expect(requests(w.files)).toBeUndefined()
})

test('T-1915: a move to tests or check in a window that follows is one request; the driving window runs it', async () => {
  const w = world()
  gitFake(w)
  const id = failedBoard(w)
  asWindowFollower(w)
  const before = JSON.stringify(taskOf(w.files, id))
  expect(await moveStage(w.host, id, 'check')).toBe(`${id}: move to check sent to the driving window "VS Code" (session b-sessio); see news`)
  expect(await moveStage(w.host, id, 'tests')).toContain('sent to the driving window')
  expect(requests(w.files)).toEqual([{ action: 'move', id, stage: 'tests' }])
  expect(JSON.stringify(taskOf(w.files, id))).toBe(before)
  expect(w.spawns.length).toBe(0)
  S.me = 'b-session'
  asDriver(w)
  await withStarts(w.host, takeDriverRequests(w.host))
  for (let i = 0; i < 200 && !mergeRan(w, id); i++) await sleep(5)
  const texts = taskOf(w.files, id).timeline.map(h => h.text)
  expect(texts.some(x => x.includes('failed → review') && x.includes('moved to tests by the lead'))).toBe(true)
  expect(mergeRan(w, id)).toBe(true)
  expect(requests(w.files)).toBeUndefined()
})

test("T-1915: a note in a window that follows reaches the driving window's running worker with no restart", async () => {
  const w = world()
  doingBoard(w)
  asWindowFollower(w)
  expect(await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })).toBe('T-1: note for its running worker sent to the driving window "VS Code" (session b-sessio); see news')
  const t = taskOf(w.files, 'T-1')
  expect(t.status).toBe('doing')
  expect(t.attempts).toBe(1)
  expect(t.runs?.at(-1)?.ended).toBeUndefined()
  expect(requests(w.files)).toEqual([{ action: 'send', id: 'T-1', text: 'note', note: 'use the new helper' }])
  S.me = 'b-session'
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  expect((await leadLine('T-1: note for its running worker'))[0]).toContain('no restart')
  expect(w.sent).toEqual([{ to: 'ag1', text: STEER_TEXT('use the new helper') }])
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  expect(taskOf(w.files, 'T-1').attempts).toBe(1)
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
  expect(workers.has('ag1')).toBe(true)
  workers.delete('ag1')
})

test('T-1915: "Stop it" in a window that follows writes wrap_up and the driving window tells its worker', async () => {
  const w = world()
  doingBoard(w, { time_ask: new Date().toISOString() })
  asWindowFollower(w)
  const out = await changeTool(w.host, 'T-1', { answer: 'Stop it' })
  expect(out).toContain('T-1: "time is up" sent to the driving window for its worker')
  expect(taskOf(w.files, 'T-1').live?.wrap_up).toBeDefined()
  expect(requests(w.files)).toEqual([{ action: 'send', id: 'T-1', text: 'wrap-up' }])
  expect(w.sent).toEqual([])
  S.me = 'b-session'
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  await takeDriverRequests(w.host)
  await leadLine('T-1: "time is up"')
  expect(w.sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
  expect(requests(w.files)).toBeUndefined()
  workers.delete('ag1')
})

// T-1923: a task that changes between the follower's load and its write gets nothing written: no request, no board change.
/** Changes T-1 on the board (as another process would) right before sendToDriver's write: its session-name read comes just before change(). */
const changeMeanwhile = (w: ReturnType<typeof world>, patch: Record<string, unknown>) => {
  w.host.session.name = async () => {
    const b = parseBoard(w.files.get(BOARD)!)
    w.files.set(BOARD, JSON.stringify({ ...b, tasks: b.tasks.map(t => (t.id === 'T-1' ? { ...t, ...patch } : t)) }))
    return undefined
  }
}

test('T-1923: a note in a window that follows, for a task restarted meanwhile (try 1 → 2), writes no request and no note', async () => {
  const w = world()
  doingBoard(w)
  asWindowFollower(w)
  changeMeanwhile(w, { attempts: 2 })
  expect(await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })).toBe('T-1: note for its running worker was not sent: T-1 changed meanwhile; nothing was written')
  expect(requests(w.files)).toBeUndefined()
  const t = taskOf(w.files, 'T-1')
  expect(t.attempts).toBe(2)
  expect(t.details).not.toContain('use the new helper')
  expect(w.sent).toEqual([])
})

test('T-1923: a note in a window that follows, for a task that stopped running meanwhile, writes no request and no note', async () => {
  const w = world()
  doingBoard(w)
  asWindowFollower(w)
  changeMeanwhile(w, { status: 'todo' })
  expect(await changeTool(w.host, 'T-1', { add_details: 'use the new helper' })).toBe('T-1: note for its running worker was not sent: T-1 changed meanwhile; nothing was written')
  expect(requests(w.files)).toBeUndefined()
  expect(taskOf(w.files, 'T-1').details).not.toContain('use the new helper')
})

test('T-1923: "Stop it" in a window that follows, for a task that left doing meanwhile, writes no wrap_up and no request', async () => {
  const w = world()
  doingBoard(w, { time_ask: new Date().toISOString() })
  asWindowFollower(w)
  changeMeanwhile(w, { status: 'todo' })
  expect(await changeTool(w.host, 'T-1', { answer: 'Stop it' })).toBe('T-1: "time is up" for its running worker was not sent: T-1 changed meanwhile; nothing was written')
  expect(requests(w.files)).toBeUndefined()
  const t = taskOf(w.files, 'T-1')
  expect(t.status).toBe('todo')
  expect(t.live?.wrap_up).toBeUndefined()
  expect(w.sent).toEqual([])
})

// T-1914: the driving window looks at board.json every few seconds, so a request another process wrote starts then,
// not at the next 30 s lead heartbeat; its own writes start no extra pump.
/** A clock whose repeating timers fire only when the test lets `ms` pass; board.json gets a new mtime on every write. */
const watchClock = (w: ReturnType<typeof world>) => {
  const every: { ms: number; f: () => void; on: boolean }[] = []
  w.host.clock.every = (ms, f) => {
    const t = { ms, f, on: true }
    every.push(t)
    return { cancel: () => void (t.on = false) }
  }
  let mtime = 1
  const write = w.host.fs.write
  w.host.fs.write = async (p, text) => {
    if (p === BOARD) mtime++
    return write(p, text)
  }
  w.host.fs.stat = async p => {
    if (!w.files.has(p)) throw new Error(`no file ${p}`)
    return { kind: 'file', size: w.files.get(p)!.length, mtimeMs: p === BOARD ? mtime : 0, isLink: false }
  }
  /** Lets `ms` pass: each timer due in that time fires as often as it would have. */
  const pass = async (ms: number) => {
    for (const t of every.filter(x => x.on && x.ms <= ms)) {
      for (let i = 0; i < Math.floor(ms / t.ms); i++) {
        t.f()
        for (let j = 0; j < 10; j++) await sleep(2)
      }
    }
  }
  const byOther = (text: string) => {
    mtime++
    w.files.set(BOARD, text)
  }
  return { pass, byOther }
}
const spawned = async (w: ReturnType<typeof world>) => {
  for (let i = 0; i < 100 && !w.spawns.length; i++) {
    await turnNow(w.host)
    await sleep(5)
  }
  return w.spawns.length
}

test('T-1914: a run request another process writes is taken by the driving window within 3 s, without the 30 s heartbeat', async () => {
  const w = world()
  gitFake(w)
  w.files.set(BOARD, JSON.stringify(addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'One', files: ['src/'], merge_into: 'main' }, new Date().toISOString())[0]))
  asDriver(w)
  S.startupDone = true
  const c = watchClock(w)
  startBoardWatch(w.host)
  await c.pass(3000)
  expect(w.spawns.length).toBe(0)
  const b = JSON.parse(w.files.get(BOARD)!)
  c.byOther(JSON.stringify({ ...b, driver_requests: [{ action: 'run', id: 'T-1' }] }))
  await withStarts(w.host, c.pass(3000))
  expect(await spawned(w)).toBe(1)
  expect(taskOf(w.files, 'T-1').status).toBe('doing')
  expect(requests(w.files)).toBeUndefined()
  for (const t of [...beats]) t.cancel()
})

test("T-1914: the driving window's own board write starts no pump from the board watch", async () => {
  const w = world()
  gitFake(w)
  w.files.set(BOARD, JSON.stringify(addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'One', files: ['src/'], merge_into: 'main' }, new Date().toISOString())[0]))
  asDriver(w)
  S.startupDone = true
  const c = watchClock(w)
  startBoardWatch(w.host)
  await c.pass(3000)
  // the task is todo in auto mode, so any pump would start it
  await change(w.host, (x: Board) => ({ ...x, tasks: x.tasks.map(t => ({ ...t, title: 'renamed' })) }))
  await withStarts(w.host, c.pass(3000))
  for (let i = 0; i < 20; i++) await sleep(5)
  expect(w.spawns.length).toBe(0)
  expect(taskOf(w.files, 'T-1').status).toBe('todo')
  // a pump does start it: the watch would have shown one
  await withStarts(w.host, pump(w.host))
  expect(await spawned(w)).toBe(1)
  for (const t of [...beats]) t.cancel()
})

// T-1925: Drop and "merged outside the board" in a window that follows never remove a running task's folder (the driving
// window's worker runs in it); the driving window's next pump stops that worker and cleans up.
const WT1 = `${ROOT}/.symcc/worktrees/T-1`
/** git as both windows see it: T-1's branch tip is in main (merged by hand); records the folders removed and branches deleted.
 * status is what `git status --porcelain` answers (clean by default). */
const mergedGit = (w: ReturnType<typeof world>, status: { exitCode: number; stdout: string; stderr: string } = { exitCode: 0, stdout: '', stderr: '' }) => {
  const gone = { folders: [] as string[], refs: [] as string[] }
  const [TIP, MAIN, BASE] = ['c2', 'e1', 'a0'].map(x => x.repeat(20)) as [string, string, string]
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const run = w.host.run
  w.host.run = async (argv, o) => {
    if (argv[0] !== 'git') return run(argv, o)
    const a = argv.slice(1)
    if (a.includes('--is-inside-work-tree')) return ok('true\n')
    if (a.includes('--show-cdup')) return ok()
    if (a[0] === 'rev-parse' && a.at(-1) === 'refs/heads/main') return ok(MAIN)
    if (a[0] === 'rev-parse' && a.at(-1)!.startsWith('refs/heads/')) return gone.refs.length ? { exitCode: 1, stdout: '', stderr: '' } : ok(TIP)
    if (a[0] === 'log') return ok(`${TIP}\x1fT-1: x (try 1)\n\nSymcc-Task: T-1\nSymcc-Try: 1\n\x1e`)
    if (a[0] === 'merge-base') return ok()
    if (a[0] === 'rev-list') return ok(`${MAIN} ${BASE} ${TIP}\n`)
    if (a[0] === 'status') return status
    if (a[0] === 'worktree' && a[1] === 'list') return ok(`worktree ${ROOT}\nbranch refs/heads/main\n`)
    if (a[0] === 'worktree' && a[1] === 'remove') {
      gone.folders.push(a.at(-1)!)
      w.files.delete(`${a.at(-1)!}/.git`)
      return ok()
    }
    if (a[0] === 'update-ref' && a[1] === '-d') {
      gone.refs.push(a[2]!)
      return ok()
    }
    return run(argv, o)
  }
  return gone
}
/** T-1 runs in the driving window (session b-session), its folder there; this window follows. */
const doingThere = (w: ReturnType<typeof world>) => {
  doingBoard(w, { session: 'b-session' })
  w.files.set(`${WT1}/.git`, 'gitdir')
  asWindowFollower(w)
}
/** The driving window (b-session), where T-1's worker runs, pumps: it lines its agents up with the board. */
const driverPump = async (w: ReturnType<typeof world>) => {
  S.me = 'b-session'
  asDriver(w)
  workers.set('ag1', { task: 'T-1', worktree: WT1, branch: 'symcc/T-1', since: Date.now() })
  await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
}

test("T-1925: Drop in a window that follows keeps a running task's folder and says the driving window cleans up; its pump stops the worker and removes it", async () => {
  const w = world()
  const gone = mergedGit(w)
  doingThere(w)
  expect(await dropTool(w.host, 'T-1', {})).toBe('T-1 dropped; the driving window stops its work within a few seconds and removes its folder')
  expect(taskOf(w.files, 'T-1').status).toBe('dropped')
  expect(gone.folders).toEqual([])
  expect(w.files.has(`${WT1}/.git`)).toBe(true)
  await driverPump(w)
  expect(workers.has('ag1')).toBe(false)
  expect(w.sent.map(x => x.to)).toContain('ag1')
  expect(gone.folders).toEqual([WT1])
})

test('T-1925: "merged outside the board" in a window that follows marks a running task done but keeps its folder and branch; the driving window stops the worker and cleans up', async () => {
  const w = world()
  const gone = mergedGit(w)
  doingThere(w)
  const out = await markMerged(w.host, 'T-1', 'the owner')
  expect(out).toContain('T-1 done: its work is already in main')
  expect(out).toContain('the driving window stops its worker within a few seconds and removes its folder (a folder with uncommitted changes is kept)')
  expect(taskOf(w.files, 'T-1').status).toBe('done')
  expect(gone).toEqual({ folders: [], refs: [] })
  expect(w.files.has(`${WT1}/.git`)).toBe(true)
  await driverPump(w)
  expect(workers.has('ag1')).toBe(false)
  expect(w.sent.map(x => x.to)).toContain('ag1')
  expect(gone.folders).toEqual([WT1])
  expect(gone.refs.length).toBe(1)
  expect(gone.refs[0]).toContain('T-1')
  expect(taskOf(w.files, 'T-1').status).toBe('done')
})

// T-1926: the driving window never deletes a stopped worker's uncommitted edits when the task was marked merged elsewhere.
for (const [what, status] of [
  ['has uncommitted changes', { exitCode: 0, stdout: ' M src/x.ts\n', stderr: '' }],
  ['cannot be read (git status fails)', { exitCode: 1, stdout: '', stderr: 'fatal: x' }],
] as const) {
  test(`T-1926: "merged outside the board" elsewhere, folder ${what}: the driving window stops the worker but keeps the folder and branch`, async () => {
    const w = world()
    const gone = mergedGit(w, status)
    doingThere(w)
    await markMerged(w.host, 'T-1', 'the owner')
    await driverPump(w)
    expect(workers.has('ag1')).toBe(false)
    expect(w.sent.map(x => x.to)).toContain('ag1')
    expect(gone).toEqual({ folders: [], refs: [] })
    expect(w.files.has(`${WT1}/.git`)).toBe(true)
    expect(taskOf(w.files, 'T-1').status).toBe('done')
  })
}

// T-1927: the driving window stops a worker within seconds when another window drops or pauses its task, through its
// board watch, not at the next 30 s heartbeat.
for (const status of ['dropped', 'paused'] as const) {
  test(`T-1927: another window writes the running T-1 as ${status}: the driving window's board watch stops its worker within 3 s`, async () => {
    const w = world()
    const gone = mergedGit(w)
    doingBoard(w, { session: 'b-session' })
    w.files.set(`${WT1}/.git`, 'gitdir')
    S.me = 'b-session'
    asDriver(w)
    S.startupDone = true
    workers.set('ag1', { task: 'T-1', worktree: WT1, branch: 'symcc/T-1', since: Date.now() })
    const c = watchClock(w)
    startBoardWatch(w.host)
    await c.pass(3000)
    expect(workers.has('ag1')).toBe(true)
    const b = JSON.parse(w.files.get(BOARD)!) as Board
    c.byOther(JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, status })) }))
    await c.pass(3000)
    for (let i = 0; i < 100 && workers.has('ag1'); i++) await sleep(5)
    expect(workers.has('ag1')).toBe(false)
    expect(w.sent.map(x => x.to)).toContain('ag1')
    expect(gone.folders).toEqual(status === 'dropped' ? [WT1] : [])
    expect(taskOf(w.files, 'T-1').status).toBe(status)
    for (const t of [...beats]) t.cancel()
  })
}

test('T-1927: Pause in a window that follows while another drives says the driving window stops the worker, not that it was stopped', async () => {
  const w = world()
  doingThere(w)
  const out = await pauseTool(w.host, 'T-1', {})
  expect(out).not.toContain('its worker was stopped')
  expect(out).toContain('the driving window stops its worker within a few seconds')
  expect(taskOf(w.files, 'T-1').status).toBe('paused')
})

test('T-1927: Ask in a window that follows while another drives says the driving window stops the work', async () => {
  const w = world()
  doingThere(w)
  expect(await askTool(w.host, 'T-1', { question: 'which way?' })).toBe('T-1 now waits for the owner; the driving window stops its work within a few seconds')
})

// T-1938: another window pausing the board or disabling symcc stops the driving window's work within seconds, through
// its board watch, not at the next 30 s heartbeat; so does a drop the watch never saw "doing".
/** T-1 is `status` in the driving window (b-session); the board watch has had its first look, then worker ag1 runs T-1. */
const drivingWatch = async (w: ReturnType<typeof world>, status: 'doing' | 'todo' = 'doing') => {
  doingBoard(w, { session: 'b-session' })
  if (status === 'todo') {
    const b = JSON.parse(w.files.get(BOARD)!) as Board
    w.files.set(BOARD, JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'todo' })) }))
  }
  w.files.set(`${WT1}/.git`, 'gitdir')
  S.me = 'b-session'
  asDriver(w)
  S.startupDone = true
  const c = watchClock(w)
  startBoardWatch(w.host)
  await c.pass(3000)
  workers.set('ag1', { task: 'T-1', worktree: WT1, branch: 'symcc/T-1', since: Date.now() })
  return c
}
/** Lets 3 s pass; the worker ag1 was stopped by then. */
const stoppedSoon = async (w: ReturnType<typeof world>, c: ReturnType<typeof watchClock>) => {
  await c.pass(3000)
  for (let i = 0; i < 100 && workers.has('ag1'); i++) await sleep(5)
  for (const t of [...beats]) t.cancel()
  expect(workers.has('ag1')).toBe(false)
  expect(w.sent.map(x => x.to)).toContain('ag1')
}

for (const [what, patch] of [
  ['pauses the board', { mode: 'paused' }],
  ['disables symcc', { enabled: false }],
] as const) {
  test(`T-1938: another window ${what}: the driving window's board watch stops its worker within 3 s`, async () => {
    const w = world()
    mergedGit(w)
    const c = await drivingWatch(w)
    await c.pass(3000)
    expect(workers.has('ag1')).toBe(true)
    const b = JSON.parse(w.files.get(BOARD)!) as Board
    c.byOther(JSON.stringify({ ...b, ...patch }))
    await stoppedSoon(w, c)
    expect(taskOf(w.files, 'T-1').status).toBe('todo')
  })
}

for (const [what, act] of [
  ['pause', (w: ReturnType<typeof world>) => setBoardMode(w.host, 'paused', 'the owner')],
  ['disable', (w: ReturnType<typeof world>) => setSymcc(w.host, false)],
] as const) {
  test(`T-1938: the driving window's own ${what} (its work already stopped) starts no pump from the board watch`, async () => {
    const w = world()
    mergedGit(w)
    const c = await drivingWatch(w)
    await act(w)
    expect(workers.size).toBe(0)
    const read = w.host.fs.read
    let reads = 0
    w.host.fs.read = async p => {
      if (p === BOARD) reads++
      return read(p)
    }
    // the board as the driver's own write left it, with the new mtime a real file gets
    c.byOther(w.files.get(BOARD)!)
    await c.pass(3000)
    for (let i = 0; i < 20; i++) await sleep(5)
    for (const t of [...beats]) t.cancel()
    // the watch's own look reads board.json once; a pump would load it again
    expect(reads).toBe(1)
  })
}

test('T-1938: a task dropped before the board watch saw it doing still has its worker stopped within 3 s', async () => {
  const w = world()
  const gone = mergedGit(w)
  const c = await drivingWatch(w, 'todo')
  const b = JSON.parse(w.files.get(BOARD)!) as Board
  c.byOther(JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'dropped' })) }))
  await stoppedSoon(w, c)
  expect(gone.folders).toEqual([WT1])
  expect(taskOf(w.files, 'T-1').status).toBe('dropped')
})

test('T-1938: a worker on a task that stays "todo" across the watch\'s looks is left running', async () => {
  const w = world()
  mergedGit(w)
  const c = await drivingWatch(w, 'todo')
  c.byOther(w.files.get(BOARD)!)
  await c.pass(3000)
  for (let i = 0; i < 20; i++) await sleep(5)
  for (const t of [...beats]) t.cancel()
  expect(workers.has('ag1')).toBe(true)
  workers.delete('ag1')
})

test('T-1938: pausing the board or disabling symcc in a window that follows says the driving window stops its work', async () => {
  const w = world()
  doingThere(w)
  const words = 'the driving window "VS Code" (session b-sessio) stops its work within a few seconds'
  expect(await setBoardMode(w.host, 'paused', 'the owner')).toContain(words)
  expect(await setSymcc(w.host, false)).toContain(`${words[0]!.toUpperCase()}${words.slice(1)}.`)
})

// T-1943: a worker still in the start queue (waiting for a free slot) when another window drops or pauses its task is
// taken out of the queue by the driving window, so it never starts in that task's folder.
/** T-1 is claimed in the driving window (b-session), its worker queued and not started; another window wrote it as `status`. */
const queuedThenOther = (w: ReturnType<typeof world>, status: 'dropped' | 'paused') => {
  doingBoard(w, { session: 'b-session', phase: 'claimed' })
  w.files.set(`${WT1}/.git`, 'gitdir')
  S.me = 'b-session'
  asDriver(w)
  queuedWorkers.set('T-1', { task: 'T-1', worktree: WT1, branch: 'symcc/T-1', since: Date.now() })
  const b = JSON.parse(w.files.get(BOARD)!) as Board
  return JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, status })) })
}

for (const status of ['dropped', 'paused'] as const) {
  test(`T-1943: queued worker whose task another window writes as ${status}: the driving window's pump takes it out of the start queue`, async () => {
    const w = world()
    const gone = mergedGit(w)
    w.files.set(BOARD, queuedThenOther(w, status))
    expect(workers.size).toBe(0)
    await reconcileOwn(w.host, parseBoard(w.files.get(BOARD)!))
    expect(queuedWorkers.has('T-1')).toBe(false)
    expect(w.sent).toEqual([])
    expect(taskOf(w.files, 'T-1').status).toBe(status)
    expect(gone.folders).toEqual(status === 'dropped' ? [WT1] : [])
  })
}

test("T-1943: queued worker whose task another window drops: the driving window's board watch takes it out of the start queue and removes its folder within 3 s", async () => {
  const w = world()
  const gone = mergedGit(w)
  const dropped = queuedThenOther(w, 'dropped')
  queuedWorkers.clear()
  S.startupDone = true
  const c = watchClock(w)
  startBoardWatch(w.host)
  await c.pass(3000)
  queuedWorkers.set('T-1', { task: 'T-1', worktree: WT1, branch: 'symcc/T-1', since: Date.now() })
  c.byOther(dropped)
  await c.pass(3000)
  for (let i = 0; i < 100 && queuedWorkers.has('T-1'); i++) await sleep(5)
  for (const t of [...beats]) t.cancel()
  expect(queuedWorkers.has('T-1')).toBe(false)
  expect(gone.folders).toEqual([WT1])
  expect(taskOf(w.files, 'T-1').status).toBe('dropped')
})
