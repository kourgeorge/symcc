// T-1720: a follow-only session (the MCP server) hands a scout run to the driving session: the request is written on the
// board with nothing started here, and the driver takes it off the board and runs it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { entry } from './fakes'
import { withStarts, turnNow } from './starts'
import { addTask, find, emptyBoard, leadText, parseBoard } from '../engine/board'
import { moveStage } from '../engine/app/move'
import { runScoutNow, scheduleScouts } from '../engine/app/scouts'
import { takeDriverRequests, reconcileOwn } from '../engine/app/driver-requests'
import { dropTool } from '../engine/app/change-tool'
import { endCheck, stopAsked } from '../engine/app/limits'
import { S, scoutState, scoutRuns, timers, leadQueue, approving } from '../engine/app/state'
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

const requests = (files: Map<string, string>) => parseBoard(files.get(BOARD)!).driver_requests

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
