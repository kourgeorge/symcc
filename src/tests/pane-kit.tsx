// Shared helpers of the board panel tests in pane.test.tsx and pane-2/3/4.test.tsx. They were one file of 138
// tests (each mounts the panel, ~1.3 s at a load of 400), whose total ran past the 600 s a full
// `claude plugin test .` gives one file (T-1857); keep each part to about 35 tests.
import { expect, mock, type Engine, type Mounted as TestMounted } from 'claude-code/testing'
import type { On } from 'claude-code'
import { ICON } from '../engine/name'
import { hintLines, hintLineText, type KeyHint } from '../engine/board'
import { keysFor } from './task-keys'
import { STEP_NOTE } from '../engine/board'
import { arrowTarget, rowStops } from '../hosts/claude/ui/arrows'
import { inProject } from './project'
import { ran, readText, entry } from './fakes'
import { hist } from './timeline-fixture'
import { askShape } from './ask-shape'

export const CHECKER_NOTE = STEP_NOTE.checker
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Seeds the plugin's state values; once the plugin writes one, the kit's own store answers it (and redraws). */
export function stateOf(on: On, seed: Record<string, unknown>) {
  const written = new Set<string>()
  on('state.set', (_, e, next) => (written.add(e.key), next(e)))
  // the project folder (the plugin's paths need it, see findRoot)
  inProject(on)
  on('state.get', (_, e, next) => (written.has(e.key) ? next(e) : e.key in seed ? { value: { value: seed[e.key], version: 1 } } : e.key === 'tab' ? { value: { value: 'tasks', version: 1 } } : next(e)))
}

export const PANE = {
  plugin: 'symcc',
  component: 'Pane',
  requestId: 'symcc-panel',
  props: { title: `${ICON} symcc board · symcc`, isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/** The lines of a key hint as the panel draws them at `width`, each found whole, in order, among its texts. */
export function keyLines(texts: string[], hints: KeyHint[], width: number): string[] {
  const want = hintLines(hints, width).map(hintLineText)
  let at = -1
  for (const l of want) {
    const k = texts.indexOf(l, at + 1)
    expect(k).toBeGreaterThan(at)
    at = k
  }
  return want
}

export const task = (id: string, status: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, details: '', files: [], status, note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, created_at: '', updated_at: '', origin: { by: 'owner', why: 'x', at: '' }, merge_into: 'main', ...askShape(extra) })

export const BAND = {
  plugin: 'symcc',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 80, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const


export type BandNode = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
/** A drawn node's text; a Button reads as "[ label ]", as the terminal draws it. */
export const bandTextOf = (n: unknown): string => {
  if (typeof n === 'string') return n
  if (!n || typeof n !== 'object') return ''
  const x = n as BandNode
  if (x.type === 'Button') return `[ ${String(x.props?.label ?? '')} ]`
  return (x.children ?? []).map(bandTextOf).join('')
}
/** The band's lines, top to bottom: a row Box is one line, a Text is one line. */
export const bandLinesOf = (n: unknown): string[] => {
  const x = n as BandNode
  if (!x || typeof x !== 'object') return []
  if (x.type === 'Box') return x.props?.flexDirection === 'row' ? [bandTextOf(x)] : (x.children ?? []).flatMap(bandLinesOf)
  return [bandTextOf(x)]
}
export const bandLines = async (ui: { drawn(): Promise<unknown> }) => bandLinesOf(await ui.drawn())

export const RUNS = [
  { started: '2026-11-09T10:00:00.000Z', ended: '2026-11-09T10:12:00.000Z', agents: [{ kind: 'worker' as const, started: '2026-11-09T10:00:00.000Z', ended: '2026-11-09T10:12:00.000Z', tokens: { input: 40_000 } }] },
  { started: '2026-11-09T11:00:00.000Z', ended: '2026-11-09T12:00:00.000Z', agents: [{ kind: 'worker' as const, started: '2026-11-09T11:00:00.000Z', ended: '2026-11-09T12:00:00.000Z', cost: 0.42 }] },
]

export const scout = (name: string, extra: Record<string, unknown> = {}) => ({ name, every_minutes: 30, last_run: null, running: false, ...extra })

export const MODE_CASES = [
  ['auto', /^⏵ auto merge $/, '[m] approve merge'],
  ['paused', /^⏸ paused $/, '[m] approve merge'],
  ['later', /^⏵ auto merge $/, '[m] approve merge'],
] as const
/**
 * A small fake of the files: `files` maps the end of a path (e.g. "/roles/docs.md") to its text; folders come
 * from those paths. Writes go to `written` (path → text). Other paths go on to the test kit.
 */
export function fakeFiles(on: On, files: Record<string, string | null>) {
  const written: Record<string, string> = {}
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  const dirOf = (p: string) => Object.keys(files).some(f => f.startsWith('/') && p.endsWith(f.slice(0, f.lastIndexOf('/'))))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : dirOf(e.path) ? { value: true } : next(e)))
  on('fs.list', (_, e, next) =>
    dirOf(e.path) ? { value: Object.keys(files).filter(f => e.path.endsWith(f.slice(0, f.lastIndexOf('/'))) && files[f] !== null).map(f => entry(f.slice(f.lastIndexOf('/') + 1))) } : next(e),
  )
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => ((written[e.path] = String(e.text)), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', () => ({ value: ran() }))
  // the project folder (tool calls need it, see findRoot)
  inProject(on)
  return written
}

export const ROLE_FILES = {
  '/roles/general.md': '---\ndescription: a plain worker\n---\n',
  '/roles/docs.md': '---\ndescription: writes the docs\n---\n- plain words\n',
  '/roles/tester.md': '---\ndescription: writes tests\nmodel: sonnet\n---\n- cover errors\n',
  '/roles/security.md': '---\ndescription: checks for holes\n---\n',
}

/** The whole lines of the panel, in order (without the colored pieces inside them). */
export const lines = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) => {
  const out: string[] = []
  // a colored piece comes right after the line it is part of: skip it
  for (const { text } of await ui.findAll({ type: 'Text' })) if (!out.length || !out[out.length - 1]!.includes(text)) out.push(text)
  return out
}

export const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as never

export const OFF_CASES = [
  ['symcc is disabled', { on_here: false }, /^symcc is disabled · $/],
  ['the board is paused', { mode: 'paused' }, /^⏸ paused: nothing starts$/],
] as const
/** The Scouts list of the task's example, for the list tests. */
export function listScouts() {
  const at = Date.now()
  const iso = (m: number) => new Date(at + m * 60_000 + 20_000).toISOString()
  return [
    scout('recent-changes', { every_minutes: 90, running: true, last_run: iso(-1), next_run: iso(89) }),
    scout('gaps-bot', { every_minutes: 60, last_run: iso(-30), next_run: iso(59), last_report: '**1. No test for parse()**' }),
    scout('secrets', { every_minutes: 240, last_run: iso(-60), next_run: iso(239), last_report: 'NOTHING' }),
    scout('test-gaps', { every_minutes: 240, next_run: iso(239), model: 'sonnet' }),
    scout('simplify', { every_minutes: 600, next_run: iso(599), model: 'sonnet', paused: true }),
  ]
}

/** Fake scout files, scouts.json and the board; a write to a scouts.json temp file becomes scouts.json (the mv). */
export function scoutFiles(on: On, memory: string | null, more: Record<string, string> = {}) {
  const files: Record<string, string | null> = {
    '/scouts/bugs.md': '---\nevery_minutes: 30\n---\nLook for crashes.\n',
    ...Object.fromEntries(Object.entries(more).map(([n, t]) => [`/scouts/${n}.md`, t])),
    '/scouts.json': memory,
    '/board.json': JSON.stringify({ tasks: [] }),
    '/board.lock': null,
  }
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  // the project's scouts folder only (T-2014: not the plugin's src/scouts/, the built-in ones, which this fake has none of)
  const projectScouts = (p: string) => p.endsWith('/.symcc/scouts')
  on('fs.exists', (_, e, next) => (fileOf(e.path) && !e.path.includes('/src/scouts/') ? { value: files[fileOf(e.path)!] !== null } : projectScouts(e.path) ? { value: true } : next(e)))
  on('fs.list', (_, e, next) => (projectScouts(e.path) ? { value: ['bugs', ...Object.keys(more)].map(n => entry(`${n}.md`)) } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => {
    if (/\/scouts\.json\..*\.tmp$/.test(e.path)) files['/scouts.json'] = String(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('process.run', () => ({ value: ran() }))
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return files
}

export const R1 = '.symcc/reports/T-1-try-1.md'
export const R2 = '.symcc/reports/T-1-try-2.md'
export const reportedTask = (extra: Record<string, unknown> = {}) =>
  task('T-1', 'done', 'Explore the market', { attempts: 2, runs: [{ started: '', ended: '', report: R1 }, { started: '', ended: '', report: R2 }], timeline: hist('try 1: first go → tests failed', 'try 2: second go → merged into main'), ...extra })

export const answeredTask = (extra: Record<string, unknown> = {}) =>
  task('T-1', 'review', 'Why is the cache slow', { kind: 'investigation', role: 'researcher', attempts: 1, note: 'answered; waiting for you to read it', answer: 'Saved short answer.', runs: [{ started: '', ended: '', report: R1 }], timeline: hist('try 1: answered: The cache is never cleared.'), ...extra })

export const ENDED_RUNS = [
  { started: '2026-11-09T10:00:00.000Z', ended: '2026-11-09T10:00:24.000Z', ended_by: 'restarted', ended_note: 'the task was changed (after, details)' },
  { started: '2026-11-09T11:00:00.000Z', ended: '2026-11-09T11:17:00.000Z', ended_by: 'finished', ended_note: 'clash with main', agents: [{ kind: 'worker' as const, started: '2026-11-09T11:00:00.000Z', ended: '2026-11-09T11:17:00.000Z', tokens: { cache_read: 5_000_000, input: 600_000 } }] },
  { started: '2026-11-09T12:00:00.000Z', ended: '2026-11-09T12:03:00.000Z', merge_main: true, ended_by: 'finished', ended_note: 'merged', agents: [{ kind: 'worker' as const, started: '2026-11-09T12:00:00.000Z', ended: '2026-11-09T12:03:00.000Z', tokens: { input: 232_500 } }] },
  { started: '2026-11-09T13:00:00.000Z', ended: '2026-11-09T13:01:00.000Z' },
]

export type Mounted = TestMounted<'terminal', 'Pane'>
/** The page's footer: there is exactly one, it is the last thing on the page, it starts with the light rule, and
 *  the page's key hints are in it and nowhere else. Returns its text without the rule. */
export async function footerOf(ui: Mounted, hints: KeyHint[], width = 50): Promise<string> {
  const boxes = await ui.findAll({ type: 'Box' })
  const feet = boxes.filter(b => String(b.key).endsWith('-footer'))
  expect(feet.length).toBe(1)
  const foot = feet[0]!.text
  expect(boxes[0]!.text.endsWith(foot)).toBe(true)
  expect(foot.startsWith('─'.repeat(width))).toBe(true)
  const lines = hintLines(hints, width).map(hintLineText)
  expect(foot.endsWith(lines.join(''))).toBe(true)
  // each hint line is drawn once on the page
  for (const l of lines) expect(boxes[0]!.text.split(l).length - 1).toBe(1)
  return foot.slice(width)
}

export const NO_MODE_PAGES: [string, Record<string, unknown>, string | null, KeyHint[]][] = [
  ['task page', { opened: 'T-5' }, null, keysFor('review')],
  ['diff view', { opened: 'T-5' }, 'show-changes', [{ key: 'a', word: 'approve' }, { key: 'x', word: 'reject' }, { key: '↑↓', word: 'scroll' }, { key: 'b', word: 'back to the task' }]],
  ['scouts list', { tab: 'scouts' }, null, [{ key: 'Enter', word: 'open' }, { key: '↑↓', word: 'move' }, { key: 'l t s y c', word: 'views' }, { key: 'b', word: 'back' }]],
  ['scout page', { tab: 'scouts', scout: 'bugs' }, null, [{ key: 'r', word: 'run now' }, { key: 'e', word: 'edit' }, { key: 'p', word: 'pause' }, { key: '↑↓', word: 'scroll' }, { key: 'b', word: 'back' }]],
  ['scout editor', { tab: 'scouts', scout: 'bugs' }, 'scout-edit', [{ key: '↑↓', word: 'move between boxes' }, { key: 'Cancel', word: 'leaves without saving' }]],
  ['settings', { tab: 'settings' }, null, [{ key: 'Enter', word: 'change' }, { key: '↑↓', word: 'move' }, { key: 'l t s y c', word: 'views' }, { key: 'b', word: 'back' }]],
]
/** Drives the board panel's real `ui.focus` and `ui.scroll` hooks (noteFocus, arrowMove in register.tsx) as the
 *  engine raises them for the person's Tab or click (`focus`) and ↑ or ↓ (`arrow`); what reaches the bottom (the
 *  engine) is kept: where the ring is, and the scrolls. The test kit has no stand-in for the plugin's own
 *  `$.ui.focus` call, so only the scrolls past the ends (and off the rows) are checked here; the moves between rows
 *  are checked on arrowTarget and rowStops above. */
export function arrowKeys($: Engine, on: On) {
  const seen = { focused: undefined as string | undefined, scrolls: [] as { by: number; offset: number }[] }
  // Match this plugin explicitly instead of `{ plugin: '*' }`, which older Claude Code runtimes treat literally.
  on('ui.focus', { plugin: 'symcc' }, (_, e) => ((seen.focused = e.element), {}))
  on('ui.log', () => ({ value: undefined }))
  on('ui.scroll', (_, e) => (seen.scrolls.push({ by: e.by, offset: e.offset }), {}))
  on('ui.toast', () => ({ value: undefined }))
  const focus = (element: string) => $.ui.focus({ component: 'Pane', requestId: PANE.requestId, plugin: 'symcc', element, origin: { kind: 'person' } })
  const arrow = (by: 1 | -1) => $.ui.scroll({ component: 'Pane', requestId: PANE.requestId, offset: 5 + by, by, bodyRows: 20, contentRows: 60, origin: { kind: 'person' } })
  return { seen, focus, arrow }
}

/** The list rows' keys among the drawn Buttons, in order. */
export const rowKeys = async (ui: { findAll: (q: { type: string }) => Promise<{ key: string | undefined }[]> }, isRow: (k: string) => boolean) =>
  (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(isRow)

/** ↓ on the last row and ↑ on the first scroll the panel (the scroll reaches the engine as sent) and the ring stays
 *  on the row; so do ↑↓ with the ring on a button that is not a row. */
export async function scrollsPastTheEnds(keys: ReturnType<typeof arrowKeys>, rows: string[], others: string[]) {
  expect(rows.length).toBeGreaterThan(1)
  const pressed = (by: 1 | -1, on: string) => async () => {
    const before = keys.seen.scrolls.length
    await keys.focus(on)
    await keys.arrow(by)
    expect(keys.seen.focused).toBe(on)
    expect(keys.seen.scrolls.slice(before)).toEqual([{ by, offset: 5 + by }])
  }
  await pressed(1, rows.at(-1)!)()
  await pressed(-1, rows[0]!)()
  for (const k of others) {
    await pressed(1, k)()
    await pressed(-1, k)()
  }
}
