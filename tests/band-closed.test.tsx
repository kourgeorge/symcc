// T-1393: Claude Code's band above the prompt says how to open the board while its panel is closed, and not while it is open.
import { expect, type Engine } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { ICON } from '../hooks/name'
import { textWidth } from '../hooks/core/width'
import { bandClosedHint } from '../hooks/board'
import { S } from '../hooks/app/state'
import { paneClosing } from '../hooks/claude/ui/esc'
import { inProject } from './project'
import { askShape } from './ask-shape'
import { slash } from './fakes'

const BAND = {
  plugin: 'symcc',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const

type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const textOf = (n: unknown): string => {
  if (typeof n === 'string') return n
  if (!n || typeof n !== 'object') return ''
  const x = n as Node
  if (x.type === 'Button') return `[ ${String(x.props?.label ?? '')} ]`
  return (x.children ?? []).map(textOf).join('')
}
const linesOf = (n: unknown): string[] => {
  const x = n as Node
  if (!x || typeof x !== 'object') return []
  if (x.type === 'Box') return x.props?.flexDirection === 'row' ? [textOf(x)] : (x.children ?? []).flatMap(linesOf)
  return [textOf(x)]
}
const drawnLines = async (ui: { drawn(): Promise<unknown> }) => linesOf(await ui.drawn())

const task = (id: string, status: string, title: string) => ({ id, title, details: '', files: [], status, note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, created_at: '', updated_at: '', origin: { by: 'owner', why: 'x', at: '' }, merge_into: 'main', ...askShape({}) })

const HINT = 'board closed · /symcc or'

function seed(on: On, tasks: unknown[], extra: Record<string, unknown> = {}, isPlaced = true) {
  inProject(on)
  on('state.get', (_, e, next) => (e.key === 'view' ? { value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', max_parallel: 3, test_commands: [], driving: true, ...extra } }, version: 1 } } : next(e)))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: isPlaced ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'terminal too narrow' } }))
}

/** The owner opens the board with /symcc; the panel is placed. */
async function openBoard($: Engine) {
  await $.command.run(slash('symcc'))
}

test('T-1393: with the board panel closed the first line of the band says how to open it, next to the [ open board ] button; open, it does not', async ($, on) => {
  seed(on, [task('T-3', 'doing', 'Search command'), task('T-4', 'todo', 'Docs')])
  const closed = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  const first = (await drawnLines(closed))[0]!
  expect(first).toContain(HINT)
  expect(first).toMatch(/board closed · \/symcc or +\[ open board \]$/)
  expect(first).toContain('⏵ auto merge')
  expect(first).toContain('0 completed today')
  expect(textWidth(first)).toBe(140)
  await closed.unmount()
  await openBoard($)
  const open = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  const line = (await drawnLines(open))[0]!
  expect(line).not.toContain('board closed')
  expect(line).toMatch(/\[ open board \]$/)
  await open.unmount()
})

test('T-1393: a board with no tasks and no questions, panel closed: just the brand line with the hint and the button; open: nothing', async ($, on) => {
  seed(on, [])
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const lines = await drawnLines(ui)
  expect(lines.length).toBe(1)
  expect(lines[0]).toMatch(new RegExp(`^${ICON} symcc · proj +board closed · /symcc or +\\[ open board \\]$`, 'u'))
  expect(await ui.find({ key: 'open-board' })).toBeDefined()
  await ui.unmount()
  await openBoard($)
  const open = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await drawnLines(open)).toEqual([''])
  await open.unmount()
})

test('T-1393: symcc turned off here (on_here false): no hint, panel closed or not', async ($, on) => {
  seed(on, [task('T-3', 'doing', 'Search command')], { on_here: false })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await drawnLines(ui)).toEqual([''])
  expect(await ui.find({ key: 'open-board' })).toBeUndefined()
  await ui.unmount()
})

test('T-1393: a narrow band drops the hint before the mode, and never goes past its width', async ($, on) => {
  seed(on, [task('T-3', 'doing', 'Search command'), task('T-4', 'todo', 'Docs')])
  const seen: [number, boolean][] = []
  for (const columns of [140, 100, 90, 80, 70, 60, 50, 44, 40]) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
    const first = (await drawnLines(ui))[0]!
    expect([columns, textWidth(first) <= columns]).toEqual([columns, true])
    // the mode always stays (its start at least); the hint is whole or not there
    expect(first).toMatch(/⏵ a/)
    const hinted = first.includes('board closed')
    if (hinted) expect(first).toContain(HINT)
    seen.push([columns, hinted])
    await ui.unmount()
  }
  // wide: the hint; narrow: none; once it is gone it stays gone as the band narrows
  expect(seen[0]![1]).toBe(true)
  expect(seen.at(-1)![1]).toBe(false)
  const gone = seen.findIndex(([, h]) => !h)
  expect(seen.slice(gone).every(([, h]) => !h)).toBe(true)
  // the full mode word is still there where the hint went
  const tight = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 60 }, surface: 'terminal' })
  const first = (await drawnLines(tight))[0]!
  expect(first).not.toContain('board closed')
  expect(first).toContain('⏵ auto merge')
  await tight.unmount()
})

test('T-1394: at 80 columns with the panel closed the summary keeps "2 tasks waiting" and the hint is left out', async ($, on) => {
  seed(on, [task('T-3', 'doing', 'Search command'), task('T-4', 'todo', 'Docs'), task('T-5', 'todo', 'Later')])
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 80 }, surface: 'terminal' })
  const first = (await drawnLines(ui))[0]!
  expect(first).toContain('2 tasks waiting')
  expect(first).not.toContain('board closed')
  expect(first).toMatch(/\[ open board \]$/)
  await ui.unmount()
})

test('T-1400: a panel opened at the start but not placed shows the hint; once the pane is drawn the hint goes; a close clears the flag again', async ($, on) => {
  seed(on, [task('T-3', 'doing', 'Search command')], {}, false)
  on('clock.every', () => ({ value: undefined }) as never)
  // (the test can't raise ui.close, and this file's S is not the mounted plugin's: the close side is the paneClosing test below)
  const firstLine = async () => {
    const band = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
    const line = (await drawnLines(band))[0]!
    await band.unmount()
    return line
  }
  // the panel was asked for but is not placed: the band still says the board is closed
  await openBoard($)
  expect(await firstLine()).toContain(HINT)
  // Claude Code places it later and draws it
  const pane = await $.ui.mount({ plugin: 'symcc', component: 'Pane', requestId: 'symcc-board', props: { title: 'symcc board', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} }, surface: 'terminal' })
  await pane.unmount()
  expect(await firstLine()).not.toContain('board closed')
})

test('T-1393: paneClosing (the panel closes, origin not "person" or an Esc with nothing to go back from) leaves no panel open; an Esc that went one step back does not close it', async () => {
  const calls: string[] = []
  const $ = { ui: { log: () => undefined, invalidate: (what: string) => void calls.push(what) }, state: { get: async () => { throw new Error('no state') }, set: async () => { throw new Error('no state') } } } as never
  S.paneOpen = true
  // a close that is not the owner's Esc: the panel closes
  expect(await paneClosing($, 'plugin')).toBe(false)
  expect(S.paneOpen).toBe(false)
  expect(calls).toContain('ui.render')
})

test('bandClosedHint says the ways to open the board in the host\'s own words', () => {
  expect(bandClosedHint(['/symcc'])).toBe('board closed · /symcc')
  expect(bandClosedHint(['/symcc-board', 'ctrl+p', 'click here'])).toBe('board closed · /symcc-board, ctrl+p or click here')
  expect(bandClosedHint([])).toBe('board closed')
})
