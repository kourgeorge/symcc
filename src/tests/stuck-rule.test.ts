import { expect, test } from 'claude-code/testing'
import type { SymccTask } from '../types'
import { type Board, type BoardTask, emptyBoard, boardHealth, healthText, searchTasks } from '../engine/board'
import { depFacts, type DepState } from '../engine/core/dep-facts'
import { TOOLS } from '../engine/app/tools'

// T-1998: one "stuck" rule in core (holdsBack). The dependency map (depFacts), the health check and the board's
// `stuck` search give the same answer for the same board.

const NOW = Date.parse('2026-11-13T12:00:00Z')
const iso = new Date(NOW - 10 * 60_000).toISOString()

function task(id: string, status: string, after: string[] = []): BoardTask {
  return { id, title: `task ${id}`, details: '', files: [`src/${id}.ts`], status, note: '', priority: 0, after, attempts: 0, timeline: [], branch: null, created_at: iso, updated_at: iso } as unknown as BoardTask
}
const board = (tasks: BoardTask[]): Board => ({ ...emptyBoard(), tasks })

const mapStuck = (b: Board): string[] => {
  const facts = depFacts(b.tasks.map(t => ({ id: t.id, status: t.status, after: t.after })), () => 'missing')
  return b.tasks.filter(t => facts.get(t.id)?.stuck).map(t => t.id).sort()
}
const healthStuck = (b: Board): string[] => [...new Set(boardHealth(b, NOW).filter(f => f.reason === 'stuck').map(f => f.tasks[0]!))].sort()
const searchStuck = (b: Board): string[] => searchTasks(b.tasks as unknown as SymccTask[], 'stuck', NOW).map(t => t.id).sort()

test('T-1998: the map marks a todo task after a backlog or waiting task stuck', () => {
  const b = board([task('T-1', 'backlog'), task('T-2', 'todo', ['T-1']), task('T-4', 'waiting'), task('T-3', 'todo', ['T-4'])])
  const facts = depFacts(b.tasks.map(t => ({ id: t.id, status: t.status, after: t.after })), () => 'missing')
  expect(facts.get('T-2')).toEqual({ stuck: { id: 'T-1', status: 'backlog', loop: false }, held: ['T-1'] })
  expect(facts.get('T-3')).toEqual({ stuck: { id: 'T-4', status: 'waiting', loop: false }, held: ['T-4'] })
})

test('T-1998: a backlog task waiting on a backlog task is not stuck, in all three', () => {
  const b = board([task('T-1', 'backlog'), task('T-2', 'backlog', ['T-1'])])
  expect(depFacts(b.tasks.map(t => ({ id: t.id, status: t.status, after: t.after })), () => 'missing').get('T-2')).toEqual({})
  expect(mapStuck(b)).toEqual([])
  expect(healthStuck(b)).toEqual([])
  expect(searchStuck(b)).toEqual([])
})

test('T-1998: the map, the health check and the stuck search agree for every prerequisite status', () => {
  const prereqs: DepState[] = ['todo', 'doing', 'review', 'waiting', 'failed', 'paused', 'done', 'dropped', 'backlog', 'missing']
  const holding = new Set<DepState>(['waiting', 'failed', 'paused', 'dropped', 'backlog', 'missing'])
  for (const waiter of ['todo', 'backlog'] as const) {
    for (const p of prereqs) {
      const b = board([...(p === 'missing' ? [] : [task('T-1', p)]), task('T-2', waiter, ['T-1'])])
      const want = holding.has(p) && !(waiter === 'backlog' && p === 'backlog') ? ['T-2'] : []
      const got = { map: mapStuck(b), health: healthStuck(b), search: searchStuck(b) }
      expect({ waiter, p, ...got }).toEqual({ waiter, p, map: want, health: want, search: want })
    }
  }
  // the health check says why for a waiting prerequisite too
  expect(healthText(boardHealth(board([task('T-4', 'waiting'), task('T-3', 'todo', ['T-4'])]), NOW))).toContain('T-3 waits on T-4, which waits for you')
})

// T-2003: the lead's board tool says what stuck finds now (T-1998): todo or backlog tasks, by holdsBack's rule
test("the board tool's search description names backlog tasks for stuck, and the backlog-on-backlog exception", () => {
  const tool = TOOLS().find(t => t.name === 'board')!
  const search = (tool.inputSchema.properties as Record<string, { description: string }>).search!.description
  const stuck = search.slice(search.indexOf('stuck ('))
  expect(stuck).toContain("todo or backlog tasks that can't start")
  expect(stuck).toContain('a backlog task waiting only on another backlog task does not count')
})
