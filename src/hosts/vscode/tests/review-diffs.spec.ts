import { test, expect } from 'bun:test'
import { fakeHost, done } from '../../../tests/fake-host'
import { S } from '../../../engine/app/state'
import { reviewDiffs } from '../session'

test('review diff reads start together and publish file lists or empty errors', async () => {
  S.root = '/proj'
  S.fresh = false
  const started: string[] = []
  const waiting = new Map<string, (r: ReturnType<typeof done>) => void>()
  const { host } = fakeHost({
    fs: { exists: async () => false },
    run: argv => new Promise(resolve => {
      const text = argv.join(' ')
      const id = text.includes('T-200') ? 'T-200' : text.includes('T-201') ? 'T-201' : 'other'
      started.push(id)
      waiting.set(id, resolve)
    }),
  })
  const at = '2026-12-16T12:00:00.000Z'
  const tasks = [
    { id: 'T-200', title: 'One', status: 'review', updated_at: at, created_at: at, files: ['src/c.ts'], timeline: [] },
    { id: 'T-201', title: 'Two', status: 'review', updated_at: at, created_at: at, files: ['src/d.ts'], timeline: [] },
  ] as never
  const changes = new Map()

  const reading = reviewDiffs(host, tasks, changes)
  for (let i = 0; i < 20 && started.length < 2; i++) await Promise.resolve()

  expect(started.sort()).toEqual(['T-200', 'T-201'])
  waiting.get('T-200')!(done({ stdout: 'src/c.ts | 3 ++-\n', stderr: '' }))
  waiting.get('T-201')!(done({ exitCode: 1, stdout: '', stderr: 'diff denied' }))

  await reading
  expect(changes.get('T-200')).toEqual({
    at,
    files: [{ file: 'src/c.ts', added: 2, removed: 1 }],
  })
  expect(changes.get('T-201')).toEqual({ at, files: [] })

  started.length = 0
  await reviewDiffs(host, tasks, changes)
  expect(started).toEqual([])
})
