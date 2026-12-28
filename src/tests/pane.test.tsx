import { expect, mock, type Mounted as TestMounted } from 'claude-code/testing'
import { test } from './reset'
import { ICON, ICON_ART } from '../engine/name'
import { textWidth } from '../engine/core/width'
import { PREP_NOTE } from '../engine/board'
import { STEP_NOTE } from '../engine/board'
import { sayQueue } from '../engine/app/state'
import { inProject } from './project'
import { ran } from './fakes'
import { hist } from './timeline-fixture'
import { CHECKER_NOTE, esc, stateOf, PANE, task, BAND, bandLines, scout, fakeFiles, lines } from './pane-kit'

test('the panel shows the board, newest task first, with their question', async ($, on) => {
  on('state.get', () => ({
    value: {
      value: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Parser'), task('T-2', 'waiting', 'Search mode', { question: 'Case-sensitive?' }), task('T-3', 'doing', 'Search command', { note: 'worker on it' })], working: [], scouts: [{ name: 'tests', every_minutes: 30, last_run: null, running: true }], mode: 'auto', test_sets: [{ name: 'always', commands: ['npm test'] }] } },
      version: 1,
    },
  }))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^T-2\s*$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ \? waiting\s*$/ }))?.props.color).toBe('warning')
    expect((await ui.find({ type: 'Text', text: /Search mode/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Case-sensitive/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^T-3\s*$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ ▶ / }))?.props.color).toBe('ide')
    expect((await ui.find({ type: 'Text', text: /^symcc board$/ }))).toBeDefined()
    // every line of the clef drawing is drawn, in the accent color, all the same width so the text beside it lines up
    // (a line with only the drawing matches twice: the whole line, and the colored drawing in it)
    const art = await Promise.all(ICON_ART.map(async l => (await ui.findAll({ type: 'Text', text: new RegExp(`^ ${esc(l)}  $`) })).find(t => t.props.color === 'ide')))
    expect(art.every(t => t !== undefined)).toBe(true)
    expect(new Set(art.map(t => t!.text.length)).size).toBe(1)
    expect((await ui.find({ type: 'Text', text: /^tests: 1 set$/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /1 doing · 1 waiting for you · 1 done/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^━{50}$/ }))).toBeDefined()
    await ui.unmount()
  }
})

// T-643: the terminal panel of a session that doesn't drive: a warning line under the banner with how to take over
test('T-643: the terminal panel shows the yellow "another session drives" line when not driving, and none when driving', async ($, on) => {
  let driving = false
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks: [task('T-3', 'doing', 'Search command', { note: 'worker on it' })], working: [], scouts: [], mode: 'auto', test_sets: [{ name: 'always', commands: ['npm test'] }], driving } }, version: 1 } }))
  const warn = async () => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140 }, surface: 'terminal' })
    // the line's colored part (the outer Text of the line matches too, with no color of its own)
    const t = (await ui.findAll({ type: 'Text', text: /^⚠ this window follows/ })).find(x => x.props.color)
    await ui.unmount()
    return t
  }
  const t = await warn()
  expect(t?.text).toBe('⚠ this window follows; /symcc-drive to drive from here')
  expect(t?.props.color).toBe('warning')
  driving = true
  expect(await warn()).toBeUndefined()
})

test('T-773: a freshly opened board shows the Live tab; the tab row is Live, Tasks, Scouts, Memory, Settings (T-2110); t, l, s, y and c go to their tabs', async ($, on) => {
  inProject(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'live-keys' })).toBeDefined()
  const keys = (await ui.findAll({})).map(n => String(n.key ?? '')).filter(k => /^tab-(live|tasks|scouts|memory|settings)$/.test(k))
  expect(keys).toEqual(['tab-live', 'tab-tasks', 'tab-scouts', 'tab-memory', 'tab-settings'])
  const hotkeys = (await ui.findAll({})).filter(n => /^tab-key-/.test(String(n.key ?? ''))).map(n => n.props.hotkey)
  expect(hotkeys).toEqual(['l', 't', 's', 'y', 'c'])
  await ui.press({ key: 'tab-key-tasks' })
  expect(await ui.find({ key: 'live-keys' })).toBeUndefined()
  // T-2110: y opens the Memory tab from Tasks and from Scouts, not only from Live
  for (const from of ['tab-key-tasks', 'tab-key-scouts']) {
    await ui.press({ key: from })
    expect(await ui.find({ key: 'memory-title-row' })).toBeUndefined()
    await ui.press({ key: 'tab-key-memory' })
    expect(await ui.find({ key: 'memory-title-row' })).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /^\[y\]Mem$/ })).some(x => x.props.bold)).toBe(true)
  }
  await ui.press({ key: 'tab-key-live' })
  expect(await ui.find({ key: 'live-keys' })).toBeDefined()
  expect(await ui.find({ key: 'memory-title-row' })).toBeUndefined()
  // no Memory line and no y hint on the Live tab
  expect(await ui.find({ type: 'Text', text: /^Memory: / })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /\by memory\b/ })).toBeUndefined()
  await ui.unmount()
})

test('an empty board says what to do', async ($, on) => {
  stateOf(on, { tab: 'tasks' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^All clear\. Nothing running or waiting\.$/ }))?.props.color).toBe('inactive')
  expect((await ui.find({ type: 'Text', text: /^Tell the lead what you want next\.$/ }))?.props.color).toBe('inactive')
  expect((await ui.find({ type: 'Text', text: /^symcc board$/ }))).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^━{50}$/ }))).toBeDefined()
  await ui.unmount()
})

test('a narrow panel shows the banner without the drawing', async $ => {
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 }, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^symcc board$/ }))).toBeDefined()
  expect(await ui.find({ type: 'Text', text: new RegExp(esc(ICON_ART[0]!.trim())) })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^━{30}$/ }))).toBeDefined()
  await ui.unmount()
})

// T-776: line 1 is "𝄞 symcc", a short board summary and the button, no task; each running task on its own line under it
test('T-776: the band\'s first line has the brand, the board summary and the button; the work and what needs you are on the lines under it', async ($, on) => {
  on('state.get', () => ({
    value: {
      value: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Parser'), task('T-2', 'waiting', 'Search mode', { question: 'Case-sensitive?' }), task('T-3', 'doing', 'Search command', { note: 'worker on it' }), task('T-4', 'todo', 'Docs'), task('T-5', 'todo', 'Later')], working: [], scouts: [scout('bugs')], mode: 'auto', max_parallel: 3, driving: true } },
      version: 1,
    },
  }))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const lines = await bandLines(ui)
    // line 1: the brand, the summary (mode, agents busy of the slots, waiting, today's merged) and the button; no task
    expect(lines[0]).toMatch(new RegExp(`^${esc(ICON)} symcc  ⏵ auto merge · 1/3 agents busy · 2 tasks waiting +\\[ open board \\]$`, 'u'))
    expect(textWidth(lines[0]!)).toBe(80)
    expect(lines[0]).not.toMatch(/T-\d/)
    expect(await ui.find({ key: 'open-board' })).toBeDefined()
    // then the running task, next up (only the next task to start) and what needs you, each on its own line, indented 1 space
    expect(lines.slice(1)).toEqual([' ▶ T-3          Search command — worker on it',' ○ T-4  next up Docs', ' ? T-2  waiting Search mode — Case-sensitive?'])
    expect((await ui.find({ type: 'Text', text: /^T-2  waiting $/ }))?.props.color).toBe('warning')
    expect((await ui.find({ type: 'Text', text: /^▶$/ }))?.props.color).toBe('green')
    await ui.unmount()
  }
})

test('T-776: running scouts show on the band\'s first line, and a narrow band drops its summary parts from the end and cuts the titles, never past the width', async ($, on) => {
  const long = 'A rather long task title that cannot fit in a narrow band at all'
  on('state.get', () => ({
    value: {
      value: { shape: 'view-1', value: { tasks: [task('T-3', 'doing', long, { note: 'worker on it' }), task('T-4', 'todo', 'Docs'), task('T-6', 'review', 'Ready one')], working: [], scouts: [scout('bugs', { running: true })], questions: [{ id: 'Q-71', text: 'Raise the version of the plugin before the next release?', options: [], asked_at: new Date().toISOString() }], mode: 'auto', max_parallel: 3, driving: false } },
      version: 1,
    },
  }))
  const wide = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  expect((await bandLines(wide))[0]).toMatch(/⏵ auto merge · 1\/3 agents busy · 1 task waiting · 0 completed today · ⌕ 1 scout +board closed · \/symcc or \[ open board \]$/)
  await wide.unmount()
  for (const columns of [60, 44]) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
    const lines = await bandLines(ui)
    for (const l of lines) expect([columns, l, textWidth(l) <= columns]).toEqual([columns, l, true])
    // the mode always stays; parts go from the end
    expect(lines[0]).toMatch(/^\S+ symcc {2}⏵ auto merge/u)
    expect(lines[0]).not.toMatch(/scout/)
    expect(lines[0]).toMatch(/\[ open board \]$/)
    // the task row keeps its front and cuts its title
    expect(lines[1]).toMatch(/^ ▶ T-3 +A rather long.*…$/)
    // the needs-you rows come after the work: the question, the review task, then the drive warning
    expect(lines.findIndex(l => /^ ⚠ 1 question for you/.test(l))).toBeGreaterThan(1)
    expect(lines.findIndex(l => /^ ◆ T-6/.test(l))).toBeGreaterThan(lines.findIndex(l => /^ ⚠ 1 question/.test(l)))
    expect(lines.at(-1)).toMatch(/^ ⚠ this window follows/)
    await ui.unmount()
  }
  const tight = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 56 }, surface: 'terminal' })
  expect((await bandLines(tight))[0]).toMatch(/^\S+ symcc {2}⏵ auto merge · 1\/3 agents busy +\[ open board \]$/u)
  await tight.unmount()
})

test('T-748: the band lists the questions for you and the NEEDS YOU tasks in the warning color, and says when nothing runs', async ($, on) => {
  const questions = [{ id: 'Q-71', text: 'Raise the version?', options: ['Yes', 'No'], asked_at: new Date().toISOString() }]
  let tasks = [task('T-6', 'review', 'Ready one'), task('T-7', 'failed', 'Broke', { note: 'tests failed' }), task('T-1', 'done', 'Parser')]
  let mode = 'auto'
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode, questions, driving: true } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const q = await ui.find({ type: 'Text', text: /^ ⚠ 1 question for you: Q-71 Raise the version\?$/ })
  expect(q?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^T-6  review $/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^T-7  failed $/ }))?.props.color).toBe('warning')
  expect(await ui.find({ type: 'Text', text: /^ ✗ T-7  failed Broke — / })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /next up/ })).toBeUndefined()
  await ui.unmount()
  // T-903: nothing runs, nothing is next and nothing needs you: line 1, and the first of the Live tab's idle lines dim under it
  tasks = [task('T-1', 'done', 'Parser'), task('T-2', 'backlog', 'An idea')]
  questions.length = 0
  const idle = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const lines = await bandLines(idle)
  expect(lines[0]).toMatch(/\[ open board \]$/)
  expect(lines.slice(1)).toEqual([' All done'])
  expect((await idle.find({ type: 'Text', text: /^ All done$/ }))?.props.color).toBe('inactive')
  await idle.unmount()
  // paused: the band says so, and how to change it
  mode = 'paused'
  const paused = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await bandLines(paused)).slice(1)).toEqual([' Paused: nothing starts. /symcc-settings mode auto starts work again.'])
  // T-910: the band has no keys, so no bare "m" hint
  expect((await bandLines(paused)).slice(1).some(l => /(^|\s)m(\s|$)/.test(l))).toBe(false)
  await paused.unmount()
})

// T-643: a session that doesn't drive: a yellow warning row in the band, and a claimed doing task's row says it runs
// in the other session (not "starting at the next turn", which never comes here); "it looks idle" after 5 minutes.
test('T-643, T-952: the band of a session that does not drive has a yellow "this window follows" mark and "runs in the other session" rows', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const view = (driving: boolean, ago: number) => ({ tasks: [task('T-3', 'doing', 'Search command', { note: 'starting at the next turn', updated_at: iso(T0 - ago) }), task('T-4', 'todo', 'Docs')], working: [], scouts: [], mode: 'auto', driving })
  let v = view(false, 60_000)
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: v }, version: 1 } }))
  const band = async (columns = 80) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: columns }, surface: 'terminal' })
    const all = await ui.findAll({ type: 'Text' })
    await ui.unmount()
    return all
  }
  const mark = (all: Awaited<ReturnType<typeof band>>) => all.find(t => /^ ⚠ (this window )?follows/.test(String(t.text)))
  let all = await band()
  expect(mark(all)?.text).toBe(' ⚠ this window follows; /symcc-drive to drive from here')
  expect(mark(all)?.props.color).toBe('warning')
  expect(all.some(t => t.text === ' — runs in the other session')).toBe(true)
  expect(all.some(t => /starting at the next turn/.test(String(t.text)))).toBe(false)
  // still there when the band is narrow: it has its own row
  expect(mark(await band(50))).toBeDefined()
  // claimed 6 minutes ago and still not started there: it looks idle
  v = view(false, 6 * 60_000)
  expect(mark(await band(120))?.text).toBe(' ⚠ this window follows (the driver looks idle); /symcc-drive to drive from here')
  // T-952: the view names the driver (from lead.json): when it started and when it was last active; narrow: shorter
  v = { ...view(false, 60_000), driver: { heartbeat: T0 - 10_000, since: T0 - 9 * 3_600_000, active: T0 - 3 * 60_000 } } as typeof v
  expect(String(mark(await band(140))?.text)).toMatch(/^ ⚠ this window follows \(driver started \w{3} \d+ \d\d:\d\d, active 3 min ago\); \/symcc-drive to drive from here$/)
  expect(mark(await band(90))?.text).toBe(' ⚠ this window follows (driver active 3 min ago); /symcc-drive to drive from here')
  expect(mark(await band(70))?.text).toBe(' ⚠ this window follows (driver active 3 min ago) · /symcc-drive')
  expect(mark(await band(56))?.text).toBe(' ⚠ follows (driver active 3 min ago) · /symcc-drive')
  expect(mark(await band(45))?.text).toBe(' ⚠ this window follows · /symcc-drive')
  // the driving session: no mark, and the row keeps its own note
  v = view(true, 60_000)
  all = await band()
  expect(mark(all)).toBeUndefined()
  expect(all.some(t => t.text === ' — starting at the next turn')).toBe(true)
})

test("T-748: a running row shows its stage's icon (no stage name, T-893), the time in that stage and the try from try 2 on, lined up", async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  const clock = mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const tasks = [
    task('T-40', 'doing', 'Running worker', { note: 'worker on it', attempts: 1, runs: [{ started: iso(T0 - 12 * 60_000) }] }),
    task('T-41', 'doing', 'Being tested', { attempts: 1, runs: [{ started: iso(T0 - 20 * 60_000), ended: fresh }], live: { checking: { step: 'testing', at: fresh } }, }),
    task('T-42', 'doing', 'Being checked', { attempts: 2, runs: [{ started: iso(T0 - 20 * 60_000), ended: iso(T0 - 8 * 60_000) }], live: { checking: { step: 'checker', at: fresh } }, }),
    task('T-43', 'doing', 'Being merged', { attempts: 1, runs: [{ started: iso(T0 - 20 * 60_000), ended: fresh }], live: { checking: { step: 'merging', at: fresh } }, }),
    task('T-44', 'doing', 'Third try', { note: 'worker on it', attempts: 3, runs: [{ started: iso(T0 - 5 * 60_000) }] }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', driving: true } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  // "⌕" + "checker 8m · try 2": the checker started when the try handed back, 8 minutes ago
  // one line each, the one that started first at the top
  const rows = [['⊛', 'T-41', '10s', 'Being tested'], ['⌕', 'T-42', '8m ↺2', `Being checked — ${STEP_NOTE.checker}`], ['⇢', 'T-43', '10s', 'Being merged'], ['▶', 'T-40', '12m', 'Running worker'], ['▶', 'T-44', '5m ↺3', 'Third try']]
  const width = '8m ↺2'.length
  const want = rows.map(([icon, id, state, title]) => ` ${icon} ${id} ${state!.padEnd(width)} ${title}`)
  expect((await bandLines(ui)).slice(1)).toEqual(want)
  // no "doing" word and no "— worker on it" tail: the state says it
  expect(await ui.find({ type: 'Text', text: /doing/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /worker on it/ })).toBeUndefined()
  await ui.unmount()
  // narrow: the time goes first, then the try, so the titles keep their room
  const narrow = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 32 }, surface: 'terminal' })
  const n = await bandLines(narrow)
  expect(n.some(l => l.startsWith(' ⌕ T-42 ↺2 Being checked')), 'narrow 42').toBe(true)
  expect(n, 'narrow 40').toContain(' ▶ T-40' + ' '.repeat(4) + 'Running worker')
  expect(n.some(l => /12m/.test(l))).toBe(false)
  await narrow.unmount()
  const tight = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 26 }, surface: 'terminal' })
  const t = await bandLines(tight)
  expect(t.some(l => l.startsWith(' ⌕ T-42 ') && !l.includes('try 2')), 'tight').toBe(true)
  expect(t.some(l => /\(try/.test(l))).toBe(false)
  await tight.unmount()
  // the time follows the host clock
  await clock.set(T0 + 3 * 60_000)
  const later = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  expect(await later.find({ type: 'Text', text: /^T-40 15m +$/ }), 'later').toBeDefined()
  await later.unmount()
})

test("T-542: the band shows symcc's own pre-merge step as its icon with its plain note, and a running checker as its icon", async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const tasks = [
    task('T-50', 'doing', 'Prep one', { note: PREP_NOTE, attempts: 1, runs: [{ started: iso(T0 - 20 * 60_000), ended: fresh }], live: { checking: { step: 'prep', at: fresh } }, }),
    task('T-51', 'doing', 'Checked one', { note: CHECKER_NOTE, attempts: 1, runs: [{ started: iso(T0 - 20 * 60_000), ended: fresh }], live: { checking: { step: 'checker', at: fresh } }, }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 160 }, surface: 'terminal' })
  // the step's icon, no stage name (T-893); the note still says the step
  expect(await ui.find({ type: 'Text', text: new RegExp(`^ ✎ T-50 10s +Prep one — ${esc(PREP_NOTE)}`, 'u') })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: new RegExp(`^ ⌕ T-51 10s +Checked one — ${esc(CHECKER_NOTE)}`, 'u') })).toBeDefined()
  await ui.unmount()
})

test('T-648: a task in the queue shows ⧗ and one in the test step ⊛, on the terminal list and the band', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const ran = [{ started: iso(T0 - 20 * 60_000), ended: fresh }]
  const tasks = [
    task('T-71', 'doing', 'Queued one', { note: 'queue (2)', attempts: 1, runs: ran, live: { checking: { step: 'queue', place: 2, at: fresh } }, }),
    task('T-72', 'doing', 'Tested one', { note: 'running the tests', attempts: 1, runs: ran, live: { checking: { step: 'testing', at: fresh } }, }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } }, version: 1 } }))
  // the list's row is keyed by its id, with the total work time; the band's is one Text line, with the stage's time (no stage name, T-893); one space before the title
  const want = { pane: [/^T-71 ⧗ 20m Queued one/, /^T-72 ⊛ 20m Tested one/], band: [/^ ⧗ T-71 10s Queued one/, /^ ⊛ T-72 10s Tested one/] }
  for (const [name, where] of [['pane', { ...PANE, props: { ...PANE.props, bodyColumns: 160 } }], ['band', { ...BAND, props: { ...BAND.props, bodyColumns: 160 } }]] as const) {
    const ui = await $.ui.mount({ ...where, surface: 'terminal' } as never) as TestMounted<"terminal", "AbovePrompt">
    const line = async (id: string) => (await ui.find({ key: id }))?.text ?? (await ui.find({ type: 'Text', text: new RegExp(`^ . ${id} `, 'u') }))?.text
    expect(await line('T-71')).toMatch(want[name][0]!)
    expect(await line('T-72')).toMatch(want[name][1]!)
    expect(await ui.find({ type: 'Text', text: /⋯/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('T-787: a running band row has its id in the accent color, its stage part in green and its title in the normal color', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const tasks = [task('T-73', 'doing', 'Run title', { note: 'worker on it', attempts: 4, runs: [{ started: new Date(T0 - 7 * 60_000).toISOString() }] })]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', driving: true } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  const colorOf = async (text: RegExp) => (await ui.find({ type: 'Text', text }))?.props?.color
  expect(await colorOf(/^T-73$/)).toBe('claude')
  expect(await colorOf(/^7m ↺4$/)).toBe('green')
  expect(await colorOf(/^Run title$/)).toBeUndefined()
  await ui.unmount()
})

test('T-939: a band row shows a later try as "↺3" right after its time, nothing on try 1, and no "(try " (terminal and VS Code)', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const tasks = [
    task('T-80', 'doing', 'First try', { note: 'worker on it', attempts: 1, runs: [{ started: new Date(T0 - 12 * 60_000).toISOString() }] }),
    task('T-81', 'doing', 'Third try', { note: 'worker on it', attempts: 3, runs: [{ started: new Date(T0 - 3 * 60_000).toISOString() }] }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', driving: true } }, version: 1 } }))
  for (const surface of ['terminal', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface })
    const rows = (await bandLines(ui)).slice(1)
    expect(rows, surface).toContain(' ▶ T-81 3m ↺3 Third try')
    expect(rows, surface).toContain(' ▶ T-80 12m   First try')
    expect(rows.some(l => l.includes('(try ')), surface).toBe(false)
    await ui.unmount()
  }
})

test("every band row lines up in one title column: running rows, then the rows that need you (T-461)", async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const tasks = [
    task('T-62', 'doing', 'Run one', { note: 'worker on it', attempts: 1, runs: [{ started: iso(T0 - 12 * 60_000) }] }),
    task('T-63', 'doing', 'Run two', { note: 'worker on it', attempts: 2, runs: [{ started: iso(T0 - 3 * 60_000) }] }),
    task('T-60', 'waiting', 'Wait one', { question: 'Q?' }),
    task('T-61', 'review', 'Rev one', { note: 'ready for review' }),
    task('T-59', 'failed', 'Fail one', { note: 'tests failed' }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', driving: true } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  const leads = [['T-62', '12m'], ['T-63', '3m ↺2'], ['T-60', 'waiting'], ['T-61', 'review'], ['T-59', 'failed']].map(([id, state]) => `${id} ${state!.padEnd(7)} `)
  for (const lead of leads) expect(await ui.find({ type: 'Text', text: new RegExp(`^${esc(lead)}$`, 'u') }), lead).toBeDefined()
  // so every title starts in the same column, right after a lead of one width
  expect(new Set(leads.map(l => l.length)).size).toBe(1)
  const titles = ['Run one', 'Run two', 'Wait one', 'Rev one', 'Fail one']
  for (const [i, title] of titles.entries()) expect(await ui.find({ type: 'Text', text: new RegExp(`^ . ${esc(leads[i]!)}${esc(title)}`, 'u') })).toBeDefined()
  // the waiting row keeps its question as its tail
  expect(await ui.find({ type: 'Text', text: /Wait one — Q\?/ })).toBeDefined()
  await ui.unmount()
})

test("the band hides only the notes a doing row's state says; other notes stay as the row's tail (T-455)", async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const tasks = [
    task('T-50', 'doing', 'Wrap up', { note: 'time is up: the worker was told to hand back', attempts: 1, runs: [{ started: iso(T0 - 62 * 60_000) }] }),
    task('T-51', 'doing', 'Being checked', { note: 'running the tests', attempts: 1, runs: [{ started: iso(T0 - 20 * 60_000), ended: fresh }], live: { checking: { step: 'testing', at: fresh } }, }),
    task('T-52', 'doing', 'Queued', { note: 'starting at the next turn', attempts: 1, runs: [{ started: iso(T0 - 60_000) }] }),
    // T-470's claim note on a host with no start queue (OpenCode): the time says it, so no stray note (T-466)
    task('T-53', 'doing', 'Starting', { note: 'worker starting', attempts: 1, runs: [{ started: iso(T0 - 60_000) }] }),
  ]
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 140 }, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^ — time is up: the worker was told to hand back$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^T-50 1h2m *$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /running the tests/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /starting at the next turn/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /worker starting/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^T-53 1m/ })).toBeDefined()
  await ui.unmount()
})

test('with an empty board the band shows nothing of its own', async ($, on) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /symcc board/ })).toBeUndefined()
  await ui.unmount()
})

test('the board panel is interactive: open a task, see its details, go back', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'failed', 'Explore the market', { details: 'Research what is new.', note: 'the worker was stopped', timeline: hist('try 1: stopped') }), task('T-2', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'T-1' })
    expect((await ui.find({ type: 'Text', text: /Research what is new/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /try 1: stopped/ }))).toBeDefined()
    expect((await ui.find({ key: 'retry' }))).toBeDefined()
    expect((await ui.find({ key: 'drop' }))).toBeDefined()
    await ui.press({ key: 'back' })
    expect((await ui.find({ key: 'T-2' }))).toBeDefined()
    await ui.unmount()
  }
})

test('backlog tasks are a section folded by default under a short header; Enter opens it; one can move to todo or be dropped', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up'), task('T-2', 'backlog', 'Dark mode', { details: 'Maybe later: a dark theme.' }), task('T-3', 'backlog', 'Export')], working: [], scouts: [], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const header = await ui.find({ type: 'Text', text: /^▸ Backlog  2$/ })
  expect(header).toBeDefined()
  expect(header?.props.color).toBe('text')
  // the open tasks come first, then a blank line, then the Backlog row; no dotted rule, no brackets
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const at = texts.findIndex(t => /^▸ Backlog  2$/.test(t))
  expect(texts.findIndex(t => /Write it up/.test(t))).toBeLessThan(at)
  expect(texts[at - 1]).toBe(' ')
  expect(texts.some(t => /┄/.test(t))).toBe(false)
  expect(texts.some(t => /^Enter open · ↑↓ move · l t s y c views$/.test(t))).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^━+$/ }))?.props.color).toBe('ide')
  // folded by default: the items are hidden
  expect(await ui.find({ key: 'T-2' })).toBeUndefined()
  expect((await ui.find({ key: 'T-1' }))).toBeDefined()
  // Enter on the header opens it; again folds it
  await ui.press({ key: 'day:backlog' })
  expect((await ui.find({ type: 'Text', text: /^▾ Backlog  2$/ }))).toBeDefined()
  expect((await ui.find({ key: 'T-2' }))).toBeDefined()
  expect((await ui.find({ key: 'T-3' }))).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /◇/ }))).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /2 in backlog/ }))).toBeDefined()
  expect(await ui.find({ key: 'day:backlog-more' })).toBeUndefined()
  await ui.press({ key: 'day:backlog' })
  expect((await ui.find({ type: 'Text', text: /^▸ Backlog  2$/ }))).toBeDefined()
  expect(await ui.find({ key: 'T-2' })).toBeUndefined()
  await ui.press({ key: 'day:backlog' })
  await ui.press({ key: 'T-2' })
  expect((await ui.find({ type: 'Text', text: /Maybe later: a dark theme/ }))).toBeDefined()
  const toTodo = await ui.find({ key: 'to-todo' })
  // T-751: words only on the button; its key is on a hidden Button and in the footer
  expect(toTodo?.props.label).toBe('Move to todo')
  expect((await ui.find({ key: 'to-todo-key' }))?.props.hotkey).toBe('o')
  expect((await ui.find({ key: 'drop' }))).toBeDefined()
  expect(await ui.find({ key: 'stash' })).toBeUndefined()
  await ui.unmount()
})

test('the list goes: NEEDS YOU, then doing and to do as one untitled list, then Backlog, Done and Dropped, with blank lines and no rules', async ($, on) => {
  const now = new Date().toISOString()
  stateOf(on, {
    view: {
      shape: 'view-1',
      value: {
        tasks: [
          task('T-1', 'done', 'Parser', { updated_at: now }),
          task('T-2', 'backlog', 'Dark mode'),
          task('T-3', 'todo', 'Write it up', { priority: 9 }),
          task('T-4', 'doing', 'Search command'),
          task('T-5', 'waiting', 'Search mode', { question: 'Case-sensitive?' }),
          task('T-6', 'review', 'Blue button'),
          task('T-7', 'dropped', 'Old idea', { updated_at: now }),
          task('T-8', 'paused', 'Later work', { priority: 1 }),
          task('T-9', 'todo', 'First up', { priority: 2 }),
          task('T-10', 'failed', 'Broken', { note: 'tests failed' }),
        ],
        working: [],
        scouts: [],
        mode: 'auto',
      },
    },
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const keys = (await ui.findAll({ type: 'Button' })).map(b => String(b.key)).filter(k => /^T-\d+$|^day:/.test(k))
  // review, waiting, failed (needsYouFirst); then doing; then todo by run order, then paused; then the folded headers
  expect(keys).toEqual(['T-6', 'T-5', 'T-10', 'T-4', 'T-9', 'T-3', 'T-8', 'day:backlog', 'day:done', 'day:dropped'])
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const idx = (re: RegExp) => texts.findIndex(t => re.test(t))
  // the row's id is its own Text at the first column (no indent)
  const heads = [/^NEEDS YOU$/, /^T-4 $/, /^▸ Backlog  1$/, /^▸ Done     1/, /^▸ Dropped  1$/].map(idx)
  expect(heads.every(i => i > -1)).toBe(true)
  expect([...heads].sort((a, b) => a - b)).toEqual(heads)
  // no DOING or TO DO titles: the doing row follows one blank line, the to-do rows follow it with no gap
  expect(texts.some(t => /^DOING$|^TO DO$/.test(t))).toBe(false)
  expect(texts.slice(heads[1]! - 1, heads[1]! + 1)).toEqual([' ', 'T-4 '])
  expect(texts.slice(heads[1]!, heads[2]! - 1).filter(t => t === ' ')).toEqual([])
  expect(texts.filter(t => /^T-\d+ *$/.test(t))).toEqual(['T-6 ', 'T-5 ', 'T-10', 'T-4 ', 'T-9 ', 'T-3 ', 'T-8 '])
  // a blank line before the folded rows, which sit together; no rules, no brackets
  expect(texts[heads[2]! - 1]).toBe(' ')
  expect(texts.some(t => /┄/.test(t))).toBe(false)
  expect(texts.slice(heads[0]!).some(t => /[[\]]/.test(t))).toBe(false)
  // the rows are plain Buttons, so the terminal draws no "[ … ]" around them
  for (const b of (await ui.findAll({ type: 'Button' })).filter(b => /^T-\d+$|^day:/.test(String(b.key)))) expect(b.props.plain).toBe(true)
  // the NEEDS YOU label is bold, not a button
  expect((await ui.find({ type: 'Text', text: /^NEEDS YOU$/ }))?.props.bold).toBe(true)
  // review and the rest of the rows: the short status word, failed in red
  expect((await ui.find({ type: 'Text', text: /^ ✗ failed\s*$/ }))?.props.color).toBe('error')
  expect((await ui.find({ type: 'Text', text: /^ ‖ paused\s*$/ }))).toBeDefined()
  // even with a task in review the hint offers only keys that work in the list: no a or x
  expect(texts.some(t => /^Enter open · ↑↓ move · l t s y c views$/.test(t))).toBe(true)
  expect(texts.some(t => /a\/x|a approve|x reject/.test(t))).toBe(false)
  // folded by default: no done, dropped or backlog tasks shown
  for (const k of ['T-1', 'T-2', 'T-7']) expect(await ui.find({ key: k })).toBeUndefined()
  await ui.press({ key: 'day:done' })
  expect(await ui.find({ type: 'Text', text: /^▾ Done     1$/ })).toBeDefined()
  expect(await ui.find({ key: 'T-1' })).toBeDefined()
  expect(await ui.find({ key: 'T-7' })).toBeUndefined()
  await ui.press({ key: 'day:dropped' })
  expect(await ui.find({ type: 'Text', text: /^▾ Dropped  1$/ })).toBeDefined()
  expect(await ui.find({ key: 'T-7' })).toBeDefined()
  await ui.press({ key: 'day:done' })
  expect(await ui.find({ key: 'T-1' })).toBeUndefined()
  expect(await ui.find({ key: 'T-7' })).toBeDefined()
  await ui.unmount()
})

test('the Done row shows just the count, at any width', async ($, on) => {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
  stateOf(on, {
    view: {
      shape: 'view-1',
      value: {
        tasks: [
          task('T-1', 'done', 'Older work', { updated_at: day(1) }),
          task('T-2', 'done', 'Task page: collapse the Details rows', { updated_at: day(0) }),
          task('T-3', 'done', 'Made first', { updated_at: day(2), created_at: day(0) }),
          task('T-4', 'todo', 'Next'),
        ],
        working: [],
        scouts: [],
        mode: 'auto',
      },
    },
  })
  for (const cols of [80, 50, 30]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: cols }, surface: 'terminal' })
    expect((await ui.find({ key: 'day:done' }))?.text).toBe('▸ Done     3')
    expect(await ui.find({ type: 'Text', text: /last today/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('with nothing to do, need or run, two dimmer (inactive) "All clear" lines sit above the folded groups', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Parser', { updated_at: new Date().toISOString() }), task('T-2', 'backlog', 'Dark mode')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const line = texts.findIndex(t => t === 'All clear. Nothing running or waiting.')
  expect(line).toBeGreaterThan(-1)
  expect((await ui.find({ type: 'Text', text: /All clear/ }))?.props.color).toBe('inactive')
  expect(texts[line + 1]).toBe('Tell the lead what you want next.')
  expect(texts[line + 2]).toBe(' ')
  expect(line).toBeLessThan(texts.findIndex(t => /^▸ Backlog  1$/.test(t)))
  expect(texts.some(t => /┄|NEEDS YOU|DOING|TO DO/.test(t))).toBe(false)
  // the first button (the Backlog header) gets the focus
  expect((await ui.findAll({ type: 'Button' })).find(b => b.props.autoFocus)?.key).toBe('day:backlog')
  await ui.unmount()
})

test('a board with only active work has no folded rows, no All clear lines and no rules', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'T-1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^NEEDS YOU$|^DOING$|^TO DO$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /All clear/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /▸/ })).toBeUndefined()
  expect((await ui.findAll({ type: 'Text' })).filter(t => /┄/.test(t.text)).length).toBe(0)
  await ui.unmount()
})

test('over 5 backlog items the opened Backlog shows 5 and "… N more"', async ($, on) => {
  const ideas = [2, 3, 4, 5, 6, 7, 8].map(n => task(`T-${n}`, 'backlog', `Idea ${n}`))
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Parser'), ...ideas], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.key)
  const first = buttons.findIndex(k => k === 'day:backlog' || k === 'day:done' || /^T-\d$/.test(String(k)))
  expect(buttons[first]).toBe('day:backlog')
  expect((await ui.find({ type: 'Text', text: /^▸ Backlog  7$/ }))).toBeDefined()
  await ui.press({ key: 'day:backlog' })
  const opened = (await ui.findAll({ type: 'Button' })).map(b => b.key)
  expect(opened.filter(k => /^T-[2-8]$/.test(String(k))).length).toBe(5)
  expect((await ui.find({ type: 'Text', text: /^ *… 2 more \(Enter to show all\)$/ }))).toBeDefined()
  await ui.press({ key: 'day:backlog-more' })
  const all = (await ui.findAll({ type: 'Button' })).map(b => b.key)
  expect(all.filter(k => /^T-[2-8]$/.test(String(k))).length).toBe(7)
  expect(await ui.find({ key: 'day:backlog-more' })).toBeUndefined()
  await ui.unmount()
})

test('an empty backlog shows no Backlog section', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up'), task('T-2', 'done', 'Parser')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'day:backlog' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Backlog/ })).toBeUndefined()
  // only the strong rule under the header, and no dotted rule
  expect((await ui.findAll({ type: 'Text' })).filter(t => /^━+$/.test(t.text)).length).toBe(1)
  expect((await ui.findAll({ type: 'Text' })).filter(t => /┄/.test(t.text)).length).toBe(0)
  await ui.unmount()
})

test('an open task to do has a "Stash to backlog" button', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'stash' }))).toBeDefined()
  expect(await ui.find({ key: 'to-todo' })).toBeUndefined()
  await ui.unmount()
})

test('a waiting task opens with a box to answer it', async ($, on) => {
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { tasks: [task('T-2', 'waiting', 'Search mode', { question: 'Case-sensitive?' })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /asks: Case-sensitive/ }))).toBeDefined()
  expect((await ui.find({ key: 'answer' }))).toBeDefined()
  expect(await ui.find({ key: 'retry' })).toBeUndefined()
  await ui.unmount()
})

test("a task waiting only for the owner's files shows them and a Merge now button, with no answer box and no \"needs you\" sound", async ($, on) => {
  sayQueue.splice(0)
  const t = task('T-2', 'waiting', 'Search mode', { live: { merge_wait: { dirty: ['src/a.ts', 'README.md'], untracked: [], ignored: [] } }, note: 'waiting for your files on main: src/a.ts, README.md; commit or stash them' })
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto', notify: 'voice' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^waiting for your files on main: src\/a\.ts, README\.md; commit or stash them, it merges on its own$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /asks:/ })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  expect(await ui.find({ key: 'choice-1' })).toBeUndefined()
  expect((await ui.find({ key: 'merge-now-key' }))?.props.hotkey).toBe('r')
  expect((await ui.find({ key: 'back' }))?.props.autoFocus).toBe(true)
  expect(await ui.find({ type: 'Text', text: /r merge now/ })).toBeDefined()
  expect(sayQueue).toEqual([])
  await ui.unmount()
})

test("a task waiting for the owner's git-ignored file says move or rename it on its page, not commit or stash", async ($, on) => {
  const t = task('T-2', 'waiting', 'Search mode', { live: { merge_wait: { dirty: [], untracked: [], ignored: ['.env'] } }, note: 'waiting for your files on main: .env; move or rename them' })
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto', notify: 'voice' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^waiting for your files on main: \.env; move or rename them, it merges on its own$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /commit or stash/ })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await ui.unmount()
})

test('a file request (NEED FILES) shows Allow, Don\'t allow and Answer… on keys 1-3; Allow widens the files and sends it back', async ($, on) => {
  const board = { tasks: [task('T-2', 'waiting', 'Search mode', { files: ['src/'], question: 'T-2 needs to change files outside its list: README.md. Allow them?', asked_files: ['README.md'] })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const [n, label] of [[1, 'Allow'], [2, "Don't allow"], [3, 'Answer…']] as const) {
    const b = await ui.find({ key: `choice-${n}` })
    expect(b?.props.label).toBe(label)
    expect(b?.text).toBe(`${n}. ${label}`)
    expect((await ui.find({ key: `choice-key-${n}` }))?.props.hotkey).toBe(String(n))
  }
  // the keys are told once, in the dim line under the buttons, not again in the bottom key list (T-513)
  expect(await ui.find({ type: 'Text', text: 'keys 1-3 pick a choice' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^[\d-]+ allow/ })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await ui.press({ key: 'choice-3' })
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  await ui.press({ key: 'choice-1' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text))
  expect(saved.length).toBe(1)
  expect(saved[0].tasks[0]).toMatchObject({ status: 'todo', files: ['src/', 'README.md'] })
  expect(saved[0].tasks[0].timeline.at(-1)?.text).toBe('try 0  waiting for you (files) → to do  · you allowed the files')
  await ui.unmount()
})
