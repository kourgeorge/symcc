// T-1704: timeoutTry is the one builder for a timed-out failed try, shared by ranOverTry (limits.ts) and stuckTry (cleanup.ts).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { timeoutTry } from '../engine/app/limits'
import type { BoardTask } from '../engine/board'

const ISO = '2026-01-01T00:00:00.000Z'
const task = (over: Partial<BoardTask> = {}): BoardTask => ({
  id: 'T-1', title: 'x', status: 'doing', attempts: 2, created_at: ISO, updated_at: ISO,
  live: { phase: 'worker' }, test_output: 'old output',
  runs: [{ started: ISO }],
  ...over,
} as unknown as BoardTask)
const note = (retry: boolean, tries: number) => retry ? `slow; retry ${tries + 1}` : `slow; no retries (${tries})`

test('T-1704: timeoutTry uses one automatic retry: back to todo, live and test output cleared, a timeout timeline line, the try ended as stopped', () => {
  const next = timeoutTry(task({ test_tries: 1 }), 3, 'slow', note)
  expect(next.status).toBe('todo')
  expect(next.test_tries).toBe(2)
  expect(next.note).toBe('slow; retry 2')
  expect(next.live).toBeUndefined()
  expect(next.test_output).toBeUndefined()
  const last = next.timeline?.at(-1)
  expect(last?.kind).toBe('failed')
  expect(last?.reason).toBe('timeout')
  expect(last?.try).toBe(2)
  expect(next.runs?.at(-1)?.ended_by).toBe('stopped')
})

test('T-1704: timeoutTry fails the task once no automatic retry is left, and leaves runs alone when the task is not "doing"', () => {
  const failed = timeoutTry(task({ test_tries: 2 }), 2, 'slow', note)
  expect(failed.status).toBe('failed')
  expect(failed.test_tries).toBe(2)
  expect(failed.note).toBe('slow; no retries (2)')
  const notDoing = timeoutTry(task({ status: 'todo', test_tries: 0 }), 2, 'slow', note)
  expect(notDoing.runs?.at(-1)?.ended_by).toBeUndefined()
})
