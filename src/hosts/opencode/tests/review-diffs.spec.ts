import { test, expect } from 'bun:test'
import { fakeHost, done } from '../../../tests/fake-host'
import { S } from '../../../engine/app/state'
import { changesOf } from '../view'

test('review diff reads start together and preserve file lists and errors', async () => {
  S.root = '/proj'
  S.fresh = false
  const started: string[] = []
  const waiting = new Map<string, (r: ReturnType<typeof done>) => void>()
  const { host } = fakeHost({
    fs: { exists: async () => false },
    run: argv => new Promise(resolve => {
      const text = argv.join(' ')
      const id = text.includes('T-100') ? 'T-100' : text.includes('T-101') ? 'T-101' : 'other'
      started.push(id)
      waiting.set(id, resolve)
    }),
  })
  const at = '2026-12-16T12:00:00.000Z'
  const tasks = [
    { id: 'T-100', title: 'One', status: 'review', updated_at: at, created_at: at, files: ['src/a.ts'], timeline: [] },
    { id: 'T-101', title: 'Two', status: 'review', updated_at: at, created_at: at, files: ['src/b.ts'], timeline: [] },
  ] as never

  const reading = changesOf(host, { tasks, working: [], scouts: [], mode: 'auto' } as never)
  for (let i = 0; i < 20 && started.length < 2; i++) await Promise.resolve()

  expect(started.sort()).toEqual(['T-100', 'T-101'])
  waiting.get('T-100')!(done({ stdout: 'src/a.ts | 2 +-\n', stderr: '' }))
  waiting.get('T-101')!(done({ exitCode: 1, stdout: '', stderr: 'diff denied' }))

  const result = await reading
  expect(result['T-100']).toEqual({ files: [{ file: 'src/a.ts', added: 1, removed: 1 }], error: '' })
  expect(result['T-101']?.files).toEqual([])
  expect(result['T-101']?.error).toContain('diff denied')
})
