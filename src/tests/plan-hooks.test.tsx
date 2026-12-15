// Plan mode read from agent.spawn and prompt.attachment (hooks/register.tsx → src/hosts/claude/plan.ts): only the main
// session's events count; a worker's sub-agent spawn (parentAgentId) or a worker's attachment (agentId) is skipped.
import { expect, mock, type Engine } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { inProject } from './project'
import { ran, readText } from './fakes'

const task = (id: string, status: string, title: string) => ({ id, title, details: '', files: [], status, note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, created_at: '', updated_at: '', origin: { by: 'owner', why: 'x', at: '' }, merge_into: 'main' })

/** A fake board in memory, the events beneath answered empty, the lead's lines in `told` and an `add` helper. */
function world($: Engine, on: On) {
  const clock = mock.clock(on, { now: Date.now() })
  const files: Record<string, string | null> = { '/board.json': JSON.stringify({ tasks: [task('T-1', 'done', 'Old')] }), '/board.lock': null }
  inProject(on)
  // the plugin writes board.json to a temp file, then moves it in place with mv: keep the fake board in step
  const temp: Record<string, string> = {}
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : /\/tasks\/T-\d+\.json$/.test(e.path) ? { value: false } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => ((temp[e.path] = String(e.text)), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    if (argv[0] === 'mv' && /board\.json$/.test(argv[3] ?? '') && temp[argv[2]!] !== undefined) files['/board.json'] = temp[argv[2]!]!
    return { value: ran() }
  })
  // nothing beneath answers these events in a test: answer them plainly
  on('agent.spawn', () => ({ model: 'sonnet' }) as never)
  on('prompt.attachment', (_, e) => ({ text: String((e as { text?: string }).text ?? '') }) as never)
  const told: string[] = []
  on('prompt.submit', (_, e) => (told.push(String((e as { text?: string }).text ?? '')), { text: '' } as never))
  const add = async (title: string) => JSON.stringify(((await $.tool.call({ tool: 'mcp__symcc__add', title, details: 'd', why: 'test', origin_by: 'owner' } as never)) as { result?: unknown }).result)
  const status = (id: string) => JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === id).status
  const attach = async (e: Record<string, unknown>) => (await $.prompt.attachment({ text: '', ...e } as never), await clock.advance(10))
  const spawn = async (e: Record<string, unknown>) => (await $.agent.spawn({ name: 'helper', subagentType: 'general-purpose', prompt: 'p', ...e } as never), await clock.advance(10))
  return { clock, told, add, status, attach, spawn }
}

test('plan mode: a main-session plan_mode attachment puts adds in the backlog; plan_mode_exit ends it and tells the lead once', async ($, on) => {
  const w = world($, on)
  await w.attach({ type: 'plan_mode' })
  expect(await w.add('Planned')).toContain('plan mode: T-2 Planned added to the backlog')
  expect(w.status('T-2')).toBe('backlog')
  await w.attach({ type: 'plan_mode_exit' })
  await w.clock.advance(5000)
  expect(await w.add('After')).toContain('added T-3 After')
  expect(w.status('T-3')).toBe('todo')
  const ends = w.told.filter(t => t.includes('Plan mode is off'))
  expect(ends.length).toBe(1)
  expect(ends[0]).toContain('- T-2 Planned')
})

test("plan mode: a worker's sub-agent spawn (parentAgentId) with acceptEdits does not turn plan mode off", async ($, on) => {
  const w = world($, on)
  await w.attach({ type: 'plan_mode' })
  await w.spawn({ parentAgentId: 'worker-1', permissionMode: 'acceptEdits' })
  expect(await w.add('Still planned')).toContain('plan mode: T-2 Still planned added to the backlog')
  expect(w.status('T-2')).toBe('backlog')
})

test('plan mode: a main-chat spawn (no parentAgentId) with acceptEdits turns plan mode off', async ($, on) => {
  const w = world($, on)
  await w.attach({ type: 'plan_mode' })
  await w.spawn({ permissionMode: 'acceptEdits' })
  expect(await w.add('Work')).toContain('added T-2 Work')
  expect(w.status('T-2')).toBe('todo')
})

test('plan mode: a main-chat spawn with permissionMode plan turns plan mode on', async ($, on) => {
  const w = world($, on)
  await w.spawn({ permissionMode: 'plan' })
  expect(await w.add('Planned')).toContain('plan mode: T-2 Planned added to the backlog')
})

test("plan mode: a worker's plan_mode attachment (agentId) does not turn plan mode on", async ($, on) => {
  const w = world($, on)
  await w.attach({ type: 'plan_mode', agentId: 'worker-1' })
  expect(await w.add('Work')).toContain('added T-2 Work')
  expect(w.status('T-2')).toBe('todo')
})

test("plan mode: a worker's plan_mode_exit attachment (agentId) does not turn plan mode off", async ($, on) => {
  const w = world($, on)
  await w.attach({ type: 'plan_mode' })
  await w.attach({ type: 'plan_mode_exit', agentId: 'worker-1' })
  expect(await w.add('Still planned')).toContain('plan mode: T-2 Still planned added to the backlog')
  expect(w.told.filter(t => t.includes('Plan mode is off')).length).toBe(0)
})
