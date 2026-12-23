import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { ICON } from '../engine/name'
import { parseScout, parseSettingsCommand, readBoard, scoutText } from '../engine/board'
import { inProject } from './project'
import { ran, readText } from './fakes'

/** A fake board.json: a save (write to a temp file, then mv over it) is kept, so the next read sees it. */
function setup(on: On, board: Record<string, unknown>, scoutFile = '---\nevery_minutes: 30\n---\nLook for crashes.\n') {
  const files: Record<string, string | null> = { '/board.json': JSON.stringify(board), '/board.lock': null, '/scouts.json': null, '/scouts/bugs.md': scoutFile }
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
  // the project folder (tool calls need it, see findRoot)
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return files
}

const call = async ($: { tool: { call(a: never): Promise<unknown> } }, tool: string, args: Record<string, unknown>) => {
  const r = (await $.tool.call({ tool: `mcp__symcc__${tool}`, ...args } as never)) as { result?: string } | string
  return String(typeof r === 'string' ? r : r?.result ?? '')
}

const statusOf = (files: Record<string, string | null>, id: string) => JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === id)?.status

const scoutAdd = (title: string, extra: Record<string, unknown> = {}) => ({ title, details: 'd', why: 'a scout saw it', origin_by: 'scout', scout: 'bugs', ...extra })

// T-1895: the board's scout_findings and each scout's findings are gone; the lead decides where every finding's task goes.
const OLD_SCOUT = '---\nevery_minutes: 30\nfindings: backlog\n---\nLook for crashes.\n'

test('T-1895: an old board.json with scout_findings and an old scout file with findings: still load, the fields ignored', () => {
  const r = readBoard(JSON.stringify({ tasks: [], scout_findings: 'backlog' }))
  expect(r.broken).toBeUndefined()
  expect(r.fixed).toEqual([])
  expect('scout_findings' in r.board).toBe(false)
  const def = parseScout('bugs', OLD_SCOUT)!
  expect(def.every_minutes).toBe(30)
  expect(def.prompt).toBe('Look for crashes.')
  expect('findings' in def).toBe(false)
  // the next save of the scout's file drops the old line
  expect(scoutText(OLD_SCOUT, { every_minutes: 60 }, 'Look for crashes.')).not.toContain('findings')
  expect(parseSettingsCommand('scout_findings backlog').kind).toBe('bad')
})

test('T-1895: with old backlog fields on the board and the scout, a scout-origin add goes where the lead says', async ($, on) => {
  const files = setup(on, { tasks: [], scout_findings: 'backlog' }, OLD_SCOUT)
  const out = await call($, 'add', scoutAdd('Fix the crash'))
  expect(out).toContain('added T-1 Fix the crash')
  expect(out).not.toContain('backlog')
  expect(statusOf(files, 'T-1')).toBe('todo')
  await call($, 'add', scoutAdd('Maybe later', { backlog: true }))
  expect(statusOf(files, 'T-2')).toBe('backlog')
  // the next board save drops the old field
  expect('scout_findings' in JSON.parse(files['/board.json']!)).toBe(false)
})

test('T-1895: the settings tool has no scout_findings any more', async ($, on) => {
  const files = setup(on, { tasks: [] })
  expect(await call($, 'settings', {})).not.toContain('scout_findings')
  await call($, 'settings', { scout_findings: 'backlog' })
  expect('scout_findings' in JSON.parse(files['/board.json']!)).toBe(false)
})

const PANE = {
  plugin: 'symcc',
  component: 'Pane',
  requestId: 'symcc-panel',
  props: { title: `${ICON} symcc board · symcc`, isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

test('T-1895: the Settings view has no Scout findings row', async ($, on) => {
  setup(on, { tasks: [], scout_findings: 'backlog' })
  const written = new Set<string>()
  const seed: Record<string, unknown> = { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto', branch: 'main', max_parallel: 3, max_minutes: 45, auto_retries: 2, open_on_start: true, notify: 'off', notify_choices: ['off'], scout_findings: 'backlog' } } }
  on('state.set', (_, e, next) => (written.add(e.key), next(e)))
  on('state.get', (_, e, next) => (written.has(e.key) ? next(e) : e.key in seed ? { value: { value: seed[e.key], version: 1 } } : e.key === 'tab' ? { value: { value: 'tasks', version: 1 } } : next(e)))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-settings' })
  expect(await ui.find({ key: 'group:Work' })).toBeDefined()
  expect(await ui.find({ key: 'group:Scouts' })).toBeUndefined()
  expect(await ui.find({ key: 'setting:scout_findings' })).toBeUndefined()
  await ui.unmount()
})
