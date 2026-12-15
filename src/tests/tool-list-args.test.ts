// T-1459: a list argument that arrives as a JSON string is read as that list; any other non-list is refused.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { change, load } from '../engine/app/store'
import { toolCall } from '../engine/app/symcc'
import { S, toolName } from '../engine/app/state'
import { patchTask } from '../engine/board'
import { fixArgs } from '../engine/app/tool-args'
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
  const call = async (tool: string, input: Record<string, unknown>) => {
    const r = await toolCall(w.host, toolName(tool), undefined, input)
    return r && 'result' in r ? r.result : JSON.stringify(r)
  }
  const wish = { details: 'd', why: 'asked', origin_by: 'owner', request: 'do it' }
  return { w, call, wish }
}

test('add with after and files as JSON strings saves the lists and waits', async () => {
  const { w, call, wish } = await world()
  expect(await call('add', { ...wish, title: 'One' })).toContain('added T-1')
  expect(await call('add', { ...wish, title: 'Two', after: '["T-1"]', files: '["hooks/a.ts"]' })).toContain('added T-2')
  const t = (await load(w.host)).tasks.find(x => x.id === 'T-2')!
  expect(t.after).toEqual(['T-1'])
  expect(t.files).toEqual(['hooks/a.ts'])
})

test('add with files as plain text is refused and adds nothing', async () => {
  const { w, call, wish } = await world()
  const r = await call('add', { ...wish, title: 'One', files: 'hooks/a.ts' })
  expect(r).toContain('files must be a list')
  expect((await load(w.host)).tasks.length).toBe(0)
})

test('change with after as plain text is refused on a running task; a JSON list is saved', async () => {
  const { w, call, wish } = await world()
  await call('add', { ...wish, title: 'One' })
  await call('add', { ...wish, title: 'Two' })
  await change(w.host, b => patchTask(b, 'T-2', { status: 'doing', attempts: 1, branch: 'symcc/T-2', runs: [{ started: '2026-01-01T00:00:00.000Z' }] }, '2026-01-01T00:00:00.000Z'))
  const bad = await call('change', { task: 'T-2', after: 'T-1' })
  expect(bad).toContain('after must be a list')
  expect(bad).not.toContain('updated')
  expect((await load(w.host)).tasks.find(x => x.id === 'T-2')!.after).toEqual([])
  expect(await call('change', { task: 'T-2', after: '["T-1"]' })).toContain('T-2 updated')
  expect((await load(w.host)).tasks.find(x => x.id === 'T-2')!.after).toEqual(['T-1'])
})

// T-1472: the ask tool gets the same list fix; a field really named `error` is no refusal.
test("a worker's ask_owner with options as a JSON string asks with those options", async () => {
  const { w, wish } = await world()
  const ISO = '2026-01-01T00:00:00.000Z'
  await toolCall(w.host, toolName('add'), undefined, { ...wish, title: 'One' })
  await change(w.host, b => patchTask(b, 'T-1', { status: 'doing', attempts: 1, branch: 'symcc/T-1', live: { session: 'other' }, runs: [{ started: ISO, agents: [{ id: 'w9', kind: 'worker', started: ISO }] }] }, ISO))
  const r = await toolCall(w.host, toolName('ask_owner'), 'w9', { question: 'Which?', options: '["A","B"]' })
  expect(r).toEqual({ result: 'Sent to the owner. Stop now and hand back.' })
  expect((await load(w.host)).tasks.find(x => x.id === 'T-1')!.live?.ask?.options).toEqual(['A', 'B'])
})

test('fixArgs: an input with a real error field is kept, a bad list is the error', () => {
  expect(fixArgs({ properties: {} }, { error: 'x' })).toEqual({ args: { error: 'x' } })
  expect('error' in fixArgs({ properties: { a: { type: 'array' } } }, { a: 'T-1' })).toBe(true)
})
