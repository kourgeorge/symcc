// T-1627: the retry, ask, pause, resume, reject and run-now tools live in src/engine/app/task-tools.ts; runTool calls them.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { change, load } from '../engine/app/store'
import { runTool, runNowTool as runNowFromTools } from '../engine/app/tools'
import { resumeTool, runNowTool } from '../engine/app/task-tools'
import { S } from '../engine/app/state'
import { find, addTask } from '../engine/board'

const ISO = '2026-01-01T00:00:00.000Z'
import { fakeHost, memoryFs, done } from './fake-host'

async function world() {
  const files = new Map<string, string>()
  const w = fakeHost({
    fs: memoryFs(files),
    run: async ([cmd, ...a]) => {
      const [x, y] = a.filter(v => !v.startsWith('-'))
      if (cmd === 'ln') return files.has(y!) ? done({ exitCode: 1 }) : (files.set(y!, files.get(x!)!), done())
      if (cmd === 'mv') return (files.set(y!, files.get(x!)!), files.delete(x!), done())
      if (cmd === 'rm') for (const f of a.filter(v => !v.startsWith('-'))) files.delete(f)
      return done()
    },
  })
  S.root = '/repo'
  S.writing = Promise.resolve()
  S.enabledNow = true
  await change(w.host, b => b)
  return w
}

test('tools.ts still offers runNowTool, the same function as task-tools.ts', () => {
  expect(runNowFromTools).toBe(runNowTool)
})

test('runTool resume and pause go through task-tools.ts with the same answers', async () => {
  const w = await world()
  await change(w.host, b => addTask(b, { origin: { why: 'a test' }, title: 'One', files: ['src/'], merge_into: 'main' }, ISO)[0])
  const id = 'T-1'
  expect(await runTool(w.host, 'resume', { task: id })).toBe(await resumeTool(w.host, id))
  expect(await runTool(w.host, 'resume', { task: id })).toBe(`${id} is not paused (it is todo)`)
  await runTool(w.host, 'pause', { task: id, reason: 'later' })
  expect(find(await load(w.host), id)?.status).toBe('paused')
  expect(await runTool(w.host, 'resume', { task: id })).toBe(`${id} resumed`)
  expect(find(await load(w.host), id)?.status).toBe('todo')
})
