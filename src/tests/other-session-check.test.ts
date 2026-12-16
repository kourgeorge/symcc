// T-1725: a check or merge that another session (symcc serve) runs on a task is refused by change and reject
// here the same way as a local one: this process's own finishing/approving sets are empty, the board's mark says it.
import { expect } from 'claude-code/testing'
import { addTask, emptyBoard, patchTask, find, parseBoard, type CheckStep } from '../engine/board'
import { S, leadQueue, meanwhile } from '../engine/app/state'
import { changeTool } from '../engine/app/change-tool'
import { rejectTool } from '../engine/app/task-tools'
import { test } from './reset'
import { entry } from './fakes'
import { fakeHost } from './fake-host'

const ROOT = '/repo'
const BOARD = `${ROOT}/.symcc/board.json`
const ISO = '2026-11-13T00:00:00.000Z'

function world(status: 'doing' | 'review', step: CheckStep, at: string) {
  const files = new Map<string, string>()
  let b = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Do it', files: ['src/'], merge_into: 'main' }, ISO)[0]
  b = patchTask(b, 'T-1', { status, attempts: 1, live: { session: 'serve-session', checking: { step, at } } }, ISO)
  files.set(BOARD, JSON.stringify(b))
  const { host } = fakeHost({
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
  S.me = 'mcp-session'
  S.driving = false
  S.followOnly = true
  S.gitState = 'ok'
  S.enabledNow = true
  leadQueue.splice(0)
  meanwhile.splice(0)
  return { host, board: () => files.get(BOARD)! }
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

test('T-1725: with a fresh mark from another session, change and reject are refused with the local texts and the board is unchanged', async () => {
  const doing = world('doing', 'testing', ago(1000))
  const before = doing.board()
  await expect(changeTool(doing.host, 'T-1', { title: 'New title' })).rejects.toThrow('T-1 is being tested and merged; try again in a moment')
  await expect(rejectTool(doing.host, 'T-1', { reason: 'no' })).rejects.toThrow()
  expect(doing.board()).toBe(before)

  const review = world('review', 'merging', ago(1000))
  const before2 = review.board()
  await expect(rejectTool(review.host, 'T-1', { reason: 'no' })).rejects.toThrow('T-1 is being merged; wait a moment')
  await expect(changeTool(review.host, 'T-1', { title: 'New title' })).rejects.toThrow('T-1 is being merged; wait a moment')
  expect(review.board()).toBe(before2)
})

test('T-1725: a move to work is refused while another session checks or merges the task, and goes on with a stale mark', async () => {
  const doing = world('doing', 'testing', ago(1000))
  const before = doing.board()
  await expect(changeTool(doing.host, 'T-1', { stage: 'work' })).rejects.toThrow('T-1 is being tested and merged; try again in a moment')
  expect(doing.board()).toBe(before)
  const review = world('review', 'merging', ago(1000))
  const before2 = review.board()
  await expect(changeTool(review.host, 'T-1', { stage: 'work' })).rejects.toThrow('T-1 is being merged; wait a moment')
  expect(review.board()).toBe(before2)

  const stale = world('review', 'merging', ago(10 * 60_000))
  expect(await changeTool(stale.host, 'T-1', { stage: 'work' })).toContain('T-1 moved to work')
  expect(find(parseBoard(stale.board()), 'T-1')!.status).toBe('todo')
})

test('T-1725: a stale mark does not block change and reject', async () => {
  const doing = world('doing', 'testing', ago(10 * 60_000))
  await changeTool(doing.host, 'T-1', { title: 'New title' })
  expect(find(parseBoard(doing.board()), 'T-1')!.title).toBe('New title')

  const review = world('review', 'merging', ago(10 * 60_000))
  await rejectTool(review.host, 'T-1', { reason: 'no' })
  expect(find(parseBoard(review.board()), 'T-1')!.status).toBe('todo')
  // the next call still works
  await changeTool(review.host, 'T-1', { title: 'Again' })
  expect(find(parseBoard(review.board()), 'T-1')!.title).toBe('Again')
})
