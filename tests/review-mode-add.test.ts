// T-502: in mode review the lead asks the owner before every add; the add answer reminds it, in review mode only.
import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { inProject } from './project'
import { ran, readText } from './fakes'
import { TOOLS } from '../engine/app/tools'
import { leadGuide, REVIEW_ADD_REMINDER } from '../engine/app/manual'
import { S } from '../engine/app/state'

/** A fake board.json: a save (write to a temp file, then mv over it) is kept, so the next read sees it. */
function setup(on: On, board: Record<string, unknown>) {
  const files: Record<string, string | null> = { '/board.json': JSON.stringify(board), '/board.lock': null, '/scouts.json': null }
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  const temp: Record<string, string> = {}
  on('fs.write', (_, e) => {
    const f = fileOf(e.path)
    if (f) files[f] = String(e.text)
    else temp[e.path] = String(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    const [src, dest] = argv.slice(-2)
    if (argv[0] === 'mv' && src! in temp && fileOf(dest!)) files[fileOf(dest!)!] = temp[src!]!
    return { value: ran() }
  })
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return files
}

const call = async ($: { tool: { call(a: never): Promise<unknown> } }, tool: string, args: Record<string, unknown>) => {
  const r = (await $.tool.call({ tool: `mcp__symcc__${tool}`, ...args } as never)) as { result?: string } | string
  return String(typeof r === 'string' ? r : r?.result ?? '')
}

const wish = { title: 'Owner wish', details: 'd', why: 'asked', origin_by: 'owner', request: 'do it' }

test('the lead guide says: in mode review, ask the owner before every add', () => {
  const guide = leadGuide()
  expect(guide).toContain(`In mode "review", ask the owner before every ${S.N.name} add`)
  expect(guide).toContain("the owner's words, a scout finding, a worker's report, your own idea")
  expect(guide).toContain('add it only after a yes')
  expect(guide).toContain('In mode "auto" you add tasks as usual')
  expect(guide).toContain('need no asking')
})

test('mode review: the add answer reminds the lead to have the owner\'s yes, and still adds the task', async ($, on) => {
  const files = setup(on, { tasks: [], mode: 'review' })
  const out = await call($, 'add', wish)
  expect(out).toContain('added T-1 Owner wish')
  expect(out).toContain(REVIEW_ADD_REMINDER.trim())
  expect(JSON.parse(files['/board.json']!).tasks.map((t: { id: string }) => t.id)).toEqual(['T-1'])
})

test('mode auto (and the default): the add answer has no reminder', async ($, on) => {
  setup(on, { tasks: [], mode: 'auto' })
  expect(await call($, 'add', wish)).not.toContain('Review mode:')
})

test('no mode set: the add answer has no reminder', async ($, on) => {
  setup(on, { tasks: [] })
  expect(await call($, 'add', wish)).not.toContain('Review mode:')
})

test('T-1045: the lead guide says a short owner reply is quoted with the ask and the question', () => {
  const guide = leadGuide()
  expect(guide).toContain('when those words are a short reply like "yes", quote “<the owner\'s earlier ask, trimmed>” → lead: “<your question, short>” → “<the reply>”')
})

test('T-1045: the add tool\'s request description says a short reply is quoted with the ask and the question', () => {
  const add = TOOLS().find(t => t.name === 'add')!
  const props = (add.inputSchema as unknown as { properties: Record<string, { description: string }> }).properties
  expect(props.request!.description).toContain('When they are a short reply ("yes"), write: “<owner\'s earlier ask, trimmed>” → lead: “<your question, short>” → “<reply>”')
})

test('T-1280: add with an unknown after id is refused and adds nothing', async ($, on) => {
  const files = setup(on, { tasks: [] })
  const out = await call($, 'add', { ...wish, after: ['T-1'] })
  expect(out).toContain('T-1')
  expect(out).toContain('nothing was added')
  expect(JSON.parse(files['/board.json']!).tasks).toEqual([])
})

test('T-1280: change with an unknown or own after id is refused and keeps the old after', async ($, on) => {
  const task = (id: string, after: string[]) => ({ id, title: id, details: 'd', files: [], status: 'todo', after, note: '', priority: 0 })
  const files = setup(on, { tasks: [task('T-1', []), task('T-2', [])], next_id: 3 })
  const out = await call($, 'change', { task: 'T-2', after: ['T-1', 'T-77'] })
  expect(out).toContain('T-77')
  expect(out).toContain('nothing was changed')
  const self = await call($, 'change', { task: 'T-2', after: ['T-2'] })
  expect(self).toContain('T-2')
  expect(JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === 'T-2').after).toEqual([])
})
