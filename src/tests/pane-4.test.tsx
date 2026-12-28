import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import { hintLines, hintLineText, listKeys, scoutKeys, scoutListKeys, settingsKeys, rolesKeys } from '../engine/board'
import { keysFor } from './task-keys'
import { arrowTarget, focusStops, isArrow, rowStops, saysArrowsMove } from '../hosts/claude/ui/arrows'
import { inProject } from './project'
import { ran, readText, slash } from './fakes'
import { hist } from './timeline-fixture'
import { rowEndBoard, ROW_END, ROW_END_NOW } from './row-end-cases'
import { esc, stateOf, PANE, task, BAND, scout, fakeFiles, ROLE_FILES, lines, listScouts, R1, R2, reportedTask, answeredTask, ENDED_RUNS, footerOf, NO_MODE_PAGES, arrowKeys, rowKeys, scrollsPastTheEnds } from './pane-kit'

test('a broken board.json is never saved over: a change is refused, a copy is kept, and the owner is told', async ($, on) => {
  const text = JSON.stringify({ version: 1, next_id: 2, mode: 'review', tasks: [task('T-1', 'todo', 'Write it up')] }).replace(/]}$/, ',]}')
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'review' } } })
  const written = fakeFiles(on, { ...ROLE_FILES, '/board.json': text, '/board.lock': null })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'role' })
  await ui.press({ key: 'role:docs' })
  // nothing was written to board.json or its temp file
  expect(Object.keys(written).some(p => /board\.json(\..*\.tmp)?$/.test(p))).toBe(false)
  // one copy of the file as it was, and the owner is told why
  const copies = Object.entries(written).filter(([p]) => /board\.json\.broken-/.test(p))
  expect(copies.length).toBe(1)
  expect(copies[0]![1]).toBe(text)
  expect(toasts.some(t => /board\.json can't be read/.test(t))).toBe(true)
  expect(toasts.some(t => /T-1 role: docs/.test(t))).toBe(false)
  await ui.unmount()
})

test('archived tasks are only counted on the Done row, and /symcc-task still finds one in archive.json', async ($, on) => {
  const archived = { done: 96, dropped: 3, tries: 0, ms: 0 }
  const board = { version: 1, next_id: 13, tasks: [task('T-11', 'done', 'Still here'), task('T-12', 'todo', 'Waits on an old one', { after: ['T-5'] })], archived, archived_done: ['T-5'] }
  stateOf(on, { view: { shape: 'view-1', value: { tasks: board.tasks, working: [], scouts: [], mode: 'auto', archived, archived_done: ['T-5'] } } })
  fakeFiles(on, { ...ROLE_FILES, '/board.json': JSON.stringify(board), '/board.lock': null, '/archive.json': JSON.stringify({ version: 1, tasks: [task('T-5', 'done', 'An old one')] }), '/archive-2.json': null })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^▸ Done +1 \(\+96 archived\)$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /An old one/ })).toBeUndefined()
  // T-12 waits on T-5, which is archived as done: no "waits for T-5"
  expect(await ui.find({ type: 'Text', text: /waits for T-5/ })).toBeUndefined()
  await ui.unmount()
  const shown = String((await $.command.run(slash('symcc-task', 'T-5'))).text)
  expect(shown).toMatch(/^T-5 is archived \(in \.symcc\/archive\.json; read-only\)/)
  expect(shown).toMatch(/An old one/)
  expect(String((await $.command.run(slash('symcc-task', 'T-5 approve'))).text)).toBe('T-5 is archived.')
  expect(String((await $.command.run(slash('symcc-task', 'T-6'))).text)).toBe('T-6 is not on the board.')
})

// ---------------- each try's report on the task page ----------------

test('the task page shows the latest try\'s full report, and a try\'s number key shows that try\'s report', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-1.md': 'First try report: the tests failed.\n', '/reports/T-1-try-2.md': `Second try report.\n\n${'A long line of words that must wrap. '.repeat(6)}\nLast line.\n` })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [reportedTask()], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  let L = await lines(ui)
  expect(L.some(l => /^▍Report · try 2 · worker$/.test(l))).toBe(true)
  expect(L.some(l => /Second try report\./.test(l))).toBe(true)
  expect(L.some(l => /Last line\./.test(l))).toBe(true)
  expect(L.some(l => /First try report/.test(l))).toBe(false)
  // wrapped to the panel width
  for (const l of L.filter(x => /A long line/.test(x))) expect(l.length).toBeLessThanOrEqual(50)
  // T-1104: the keys 1-9 stay, with Enter on a Runs line; the Try buttons and the Checker section are gone
  expect(L.some(l => /1-2 a try's report/.test(l))).toBe(true)
  expect(L.some(l => /Enter on a Runs line: its report/.test(l))).toBe(true)
  expect(L.some(l => /\[Try \d\]|Try \d/.test(l))).toBe(false)
  expect(L.some(l => /^▍Checker/.test(l))).toBe(false)
  expect((await ui.find({ key: 'report-try-1-key' }))?.props.hotkey).toBe('1')
  // an old try that keeps no agent lines is one "try N" line, a button; the one shown has the ●
  expect(L.filter(l => /^\s*(● )?try \d:/.test(l)).map(l => l.trim().slice(0, 8))).toEqual(['try 1: 0', '● try 2:'])
  await ui.press({ key: 'report-try-1-key' })
  L = await lines(ui)
  expect(L.some(l => /^▍Report · try 1 · worker$/.test(l))).toBe(true)
  expect(L.some(l => /First try report: the tests failed\./.test(l))).toBe(true)
  expect(L.some(l => /Second try report/.test(l))).toBe(false)
  expect(L.some(l => /^\s*● try 1:/.test(l))).toBe(true)
  await ui.press({ key: 'run-1' })
  expect((await lines(ui)).some(l => /Second try report\./.test(l))).toBe(true)
  await ui.unmount()
})

test('T-1104: on mobile the "try N" lines of Runs are Buttons too and pick that try\'s report', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-1.md': 'First try report: the tests failed.\n', '/reports/T-1-try-2.md': 'Second try report.\n' })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [reportedTask()], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'mobile' })
  const b = await ui.find({ key: 'run-0' })
  expect(b?.type).toBe('Button')
  expect((await ui.find({ key: 'report-try-1' }))).toBeUndefined()
  expect((await ui.find({ key: 'report-try-1-key' }))?.props.hotkey).toBe('1')
  await ui.press({ key: 'run-0' })
  expect((await lines(ui)).some(l => /First try report: the tests failed\./.test(l))).toBe(true)
  await ui.unmount()
})

test('an answered investigation opens with its full answer and Done, Keep as a note and Ask more instead of Approve and Reject', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-1.md': `The cache is never cleared.\n\n${'It grows with every request and is never trimmed. '.repeat(4)}\nChecked in src/cache.ts.\n` })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [answeredTask()], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L.some(l => /^▍Answer \(try 1\)$/.test(l))).toBe(true)
  expect(L.some(l => /The cache is never cleared\./.test(l))).toBe(true)
  expect(L.some(l => /Checked in src\/cache\.ts\./.test(l))).toBe(true)
  // the full answer from the report, not the short saved one; wrapped to the panel width
  expect(L.some(l => /Saved short answer/.test(l))).toBe(false)
  for (const l of L.filter(x => /grows with every request/.test(x))) expect(l.length).toBeLessThanOrEqual(50)
  // T-899: Done and Keep as a note end the task: buttons only, no letter key (a typed word could press them)
  expect(await ui.find({ key: 'done-key' })).toBeUndefined()
  expect(await ui.find({ key: 'analyze-key' })).toBeUndefined()
  expect(await ui.find({ key: 'keep-note-key' })).toBeUndefined()
  expect(await ui.find({ key: 'analyze' })).toBeDefined()
  expect((await ui.find({ key: 'ask-more-key' }))?.props.hotkey).toBe('x')
  expect(await ui.find({ key: 'approve' })).toBeUndefined()
  expect(await ui.find({ key: 'reject' })).toBeUndefined()
  expect(await ui.find({ key: 'show-changes' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Changes \(/ })).toBeUndefined()
  expect(L.some(l => /^x ask more/.test(l))).toBe(true)
  expect(L.some(l => /a done|e analyze|v keep as a note/.test(l))).toBe(false)
  expect(L.some(l => /^Type:\s+investigation — nothing is merged$/.test(l))).toBe(true)
  // no badge under the title (T-693); the header's state line says it is answered (T-701, T-751)
  expect(L.some(l => /^\[◆ answered: read it\]$/.test(l))).toBe(false)
  expect(L.some(l => l.startsWith('◆ answered: read it'))).toBe(true)
  // one try: its report is the answer, so it is not shown twice
  expect(L.filter(l => /Checked in src\/cache\.ts\./.test(l)).length).toBe(1)
  // Ask more opens a box for the follow-up question
  expect(await ui.find({ key: 'reject-reason' })).toBeUndefined()
  await ui.press({ key: 'ask-more' })
  expect((await ui.find({ key: 'reject-reason' }))?.props.label).toBe('Your follow-up question')
  await ui.unmount()
})

test('an answered investigation without a readable report shows the answer saved on the task', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [answeredTask({ runs: [] })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L.some(l => /^▍Answer$/.test(l))).toBe(true)
  expect(L.some(l => /Saved short answer\./.test(l))).toBe(true)
  await ui.unmount()
})

test('the board list shows an answered investigation with ◆ "answer" and [investigation]; a change task in review still says review', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [answeredTask({ title: 'Cache slow?' }), task('T-2', 'review', 'Blue button')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'T-1' }))!.text).toMatch(/^T-1\s+◆ answer\s+Cache slow\?\s+\[investigation\]$/)
  expect((await ui.find({ key: 'T-2' }))!.text).toMatch(/^T-2\s+◆ review\s+Blue button\s+Enter to review$/)
  await ui.unmount()
})

test('the board list and the task page show ● for a to do task worked on before, ○ for a fresh one (T-528)', async ($, on) => {
  const tasks = [task('T-1', 'todo', 'Fresh one'), task('T-2', 'todo', 'Tried one', { attempts: 1 }), task('T-3', 'review', 'Blue button', { attempts: 1 })]
  stateOf(on, { view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'T-1' }))!.text).toMatch(/^T-1\s+○ /)
  expect((await ui.find({ key: 'T-2' }))!.text).toMatch(/^T-2\s+● /)
  expect((await ui.find({ key: 'T-3' }))!.text).toMatch(/^T-3\s+◆ review/)
  await ui.press({ key: 'T-2' })
  expect((await lines(ui)).some(l => l.startsWith('● to do   '))).toBe(true)
  await ui.unmount()
})

test('an old task without saved reports still opens and says "no saved report"', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Old one', { attempts: 1, runs: [{ started: '', ended: '' }], timeline: hist('try 1: did it → merged into main') })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L.some(l => /^▍Report$/.test(l))).toBe(true)
  expect(L.some(l => /no saved report/.test(l))).toBe(true)
  expect(await ui.find({ key: 'run-0' })).toBeUndefined()
  await ui.unmount()
})

test('a research task shows its note as a row in Details', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-2.md': 'Wrote it.\n', '/reports/T-1-try-1.md': 'Tried.\n' })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [reportedTask({ research_notes: ['docs/research/market.md'] })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await lines(ui)).some(l => /^Research:\s+docs\/research\/market\.md$/.test(l))).toBe(true)
  await ui.unmount()
})

test('the Runs rows say how each try ended; a run with no reason shows none', async ($, on) => {
  const t = task('T-1', 'done', 'Ended', { attempts: 4, runs: ENDED_RUNS })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /try 1: 24s · restarted: the task was changed \(after, details\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /try 2: 17m · 5\.6M tokens in all · finished: clash with main/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /try 3: 3m · 232\.5k tokens in all · merged main in \(clash with main\) · finished: merged/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ {2}try 4: 1m$/ })).toBeDefined()
  await ui.unmount()
})

test('/symcc-task says how each try ended next to its time and tokens', async ($, on) => {
  const t = task('T-1', 'done', 'Ended', { attempts: 4, runs: ENDED_RUNS })
  const board = { version: 1, next_id: 2, mode: 'auto', tasks: [t] }
  fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  stateOf(on, {})
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'the test has no terminal to place it in' } }))
  const text = String((await $.command.run(slash('symcc-task', 'T-1'))).text)
  expect(text).toContain('  try 1: 24s · restarted: the task was changed (after, details)\n')
  expect(text).toContain('  try 3: 3m · 232.5k tokens in all · merged main in (clash with main) · finished: merged\n')
  expect(text).toContain('  try 4: 1m\n')
})

test('/symcc-task shows the latest report, or its first 40 lines and where the full one is', async ($, on) => {
  const many = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n')
  const board = { version: 1, next_id: 2, mode: 'auto', tasks: [reportedTask({ research_notes: ['docs/research/market.md'] })] }
  fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null, '/reports/T-1-try-1.md': 'Old.\n', '/reports/T-1-try-2.md': many })
  stateOf(on, {})
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'the test has no terminal to place it in' } }))
  const text = String((await $.command.run(slash('symcc-task', 'T-1'))).text)
  expect(text).toContain(`Report (try 2, ${R2}):`)
  expect(text).toContain('  line 40')
  expect(text).not.toContain('line 41\n')
  expect(text).toContain(`… (20 more lines) full report: ${R2}`)
  expect(text).toContain('Research: docs/research/market.md')
})

test('plan mode: add puts the task in the backlog and says so; leaving plan mode tells the lead once with the list', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const files: Record<string, string | null> = { '/board.json': JSON.stringify({ tasks: [task('T-1', 'done', 'Old')] }), '/board.lock': null }
  inProject(on)
  // the plugin writes board.json to a temp file, then moves it in place with mv: keep the fake board in step
  const temp: Record<string, string> = {}
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  // the fake keeps only board.json: a parts file (.symcc/tasks/T-0.json) is never there (an exists check that fails
  // would make the board broken, T-681)
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : /\/tasks\/T-\d+\.json$/.test(e.path) ? { value: false } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => ((temp[e.path] = String(e.text)), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    if (argv[0] === 'mv' && /board\.json$/.test(argv[3] ?? '') && temp[argv[2]!] !== undefined) files['/board.json'] = temp[argv[2]!]!
    return { value: ran() }
  })
  // nothing beneath answers the classic events in a test: answer them empty
  on('classic.UserPromptSubmit', () => ({}) as never)
  on('classic.Stop', () => ({}) as never)
  const told: string[] = []
  on('prompt.submit', (_, e) => (told.push(String((e as { text?: string }).text ?? '')), { text: '' } as never))
  const add = async (title: string) => JSON.stringify(((await $.tool.call({ tool: 'mcp__symcc__add', title, details: 'd', why: 'test', origin_by: 'owner' } as never)) as { result?: unknown }).result)
  // no signal yet: behaves as today
  expect(await add('Before')).toContain('added T-2 Before')
  expect(JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === 'T-2').status).toBe('todo')
  await $.classic.UserPromptSubmit({ prompt: 'plan it', permission_mode: 'plan' } as never)
  await clock.advance(10)
  expect(await add('Planned')).toContain('plan mode: T-3 Planned added to the backlog; nothing starts')
  expect(JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === 'T-3').status).toBe('backlog')
  // a worker's event (agent_id) does not count for the main session
  await $.classic.Stop({ permission_mode: 'acceptEdits', agent_id: 'w1' } as never)
  await clock.advance(10)
  expect(await add('Also planned')).toContain('plan mode: T-4')
  await $.classic.Stop({ permission_mode: 'default' } as never)
  await $.classic.Stop({ permission_mode: 'default' } as never)
  await clock.advance(5000)
  const ends = told.filter(t => t.includes('Plan mode is off'))
  expect(ends.length).toBe(1)
  expect(ends[0]).toContain('- T-3 Planned')
  expect(ends[0]).toContain('- T-4 Also planned')
  // not moved by itself
  expect(JSON.parse(files['/board.json']!).tasks.find((t: { id: string }) => t.id === 'T-3').status).toBe('backlog')
  expect(await add('After')).toContain('added T-5 After')
})

test('the Tasks page ends with a footer: the light rule, the mode line with [m], then its key hints; the header has no mode line', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-5', 'review', 'Blue button')], working: [], scouts: [], mode: 'review' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const foot = await footerOf(ui, listKeys())
  expect(foot).toBe('⏸ approve merge [m] auto merge  [f] search' + 'Enter open · ↑↓ move · l t s y c views')
  expect((await ui.findAll({ type: 'Text', text: /^⏸ approve merge $/ })).length).toBe(1)
  expect((await ui.findAll({ key: 'mode' })).length).toBe(1)
  // the mode line comes after the list, not under the banner
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.indexOf('⏸ approve merge ')).toBeGreaterThan(texts.findIndex(t => /^\s*Enter to review$/.test(t)))
  await ui.unmount()
})

for (const [name, seed, press, hints] of NO_MODE_PAGES)
  test(`the ${name} ends with a footer of its own key hints and has no mode line`, async ($, on) => {
    stateOf(on, { ...seed, view: { shape: 'view-1', value: { tasks: [task('T-5', 'review', 'Blue button', { branch: 'symcc/T-5' })], working: [], scouts: [scout('bugs', { prompt: 'Look for crashes.' })], mode: 'review' } } })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    if (press) await ui.press({ key: press })
    expect(await footerOf(ui, hints)).toBe(hintLines(hints, 50).map(hintLineText).join(''))
    expect(await ui.find({ key: 'mode' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^⏸ approve merge/ })).toBeUndefined()
    await ui.unmount()
  })

test('the banner text is in the unselected tabs\' color, not bold; warnings keep the warning color', async ($, on) => {
  const tasks = [task('T-1', 'doing', 'One'), task('T-2', 'todo', 'Two')]
  stateOf(on, { view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'review', max_parallel: 3 } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const re of [/^this session drives$|^driven by another session$/, /^3 at once$/, /^1 doing$/]) {
    const t = await ui.find({ type: 'Text', text: re })
    expect(t?.props.color).toBe('inactive')
    expect(t?.props.bold).toBeFalsy()
  }
  // the tabs that aren't selected use the same color
  expect((await ui.find({ type: 'Text', text: /^\[s\]Scouts \(/ }))?.props.color).toBe('inactive')
  expect((await ui.find({ type: 'Text', text: /^no test command$/ }))?.props.color).toBe('warning')
  await ui.unmount()
})

test('Copy (y) on a task page puts the task on the clipboard as plain text and says so; a no says why', async ($, on) => {
  const board = { tasks: [task('T-12', 'failed', 'Copy a task', { details: 'Add a Copy button.', files: ['docs/guide.md'], attempts: 1, origin: undefined, runs: [{ started: '', ended: '', report: '.symcc/reports/T-12-try-1.md' }] })] }
  stateOf(on, { opened: 'T-12', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  fakeFiles(on, { ...ROLE_FILES, '/board.json': JSON.stringify(board), '/reports/T-12-try-1.md': 'Did the button.\n' })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  const copied: string[] = []
  let answer: { isCopied: true } | { isCopied: false; reason: 'no-clipboard' } = { isCopied: true }
  on('ui.copy', (_, e) => (copied.push(e.text), { value: answer }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'copy-key' }))?.props.hotkey).toBe('y')
  await ui.press({ key: 'copy' })
  expect(copied.length).toBe(1)
  expect(copied[0]).toMatch(/^T-12  Copy a task\nfailed · general · from: unknown\nWhat to do:\nAdd a Copy button\.\nMay change: docs\/guide\.md\nLatest report:\nDid the button\.\n$/)
  expect(toasts.some(t => /T-12 copied/.test(t))).toBe(true)
  answer = { isCopied: false, reason: 'no-clipboard' }
  await ui.press({ key: 'copy' })
  expect(copied.length).toBe(2)
  expect(toasts.some(t => /couldn't copy: this terminal has no clipboard access/.test(t))).toBe(true)
  await ui.unmount()
})

test('↑↓ move between the elements Tab walks, in order; past the first or last they scroll; the wheel and page keys scroll', () => {
  const stops = ['tab-tasks', 'T-1', 'T-2', 'mode']
  expect(arrowTarget(stops, 'T-1', 1)).toBe('T-2')
  expect(arrowTarget(stops, 'T-2', -1)).toBe('T-1')
  expect(arrowTarget(stops, 'mode', 1)).toBeUndefined()
  expect(arrowTarget(stops, 'tab-tasks', -1)).toBeUndefined()
  expect(arrowTarget(stops, undefined, 1)).toBeUndefined()
  expect(arrowTarget(stops, 'gone', 1)).toBeUndefined()
  const person = { kind: 'person' }
  expect(isArrow({ origin: person, by: 1 })).toBe(true)
  expect(isArrow({ origin: person, by: -1 })).toBe(true)
  expect(isArrow({ origin: person, by: 1, pointer: { column: 0, row: 0 } })).toBe(false)
  expect(isArrow({ origin: person, by: 20 })).toBe(false)
  expect(isArrow({ origin: { kind: 'plugin' }, by: 1 })).toBe(false)
  expect(saysArrowsMove(listKeys())).toBe(true)
  expect(saysArrowsMove(scoutListKeys())).toBe(true)
  expect(saysArrowsMove(settingsKeys())).toBe(true)
  expect(saysArrowsMove(rolesKeys())).toBe(true)
  expect(saysArrowsMove(keysFor('todo'))).toBe(false)
  expect(saysArrowsMove(scoutKeys())).toBe(false)
})

test('the focus stops of a drawn page are its Buttons and Inputs in order, without the hidden hotkey Buttons', () => {
  const el = (type: string, props: Record<string, unknown>, ...children: unknown[]) => ({ type, props, children })
  const tree = el('Box', {}, [el('Box', { key: 'tabs' }, el('Button', { key: 'tab-tasks' }), el('Box', { display: 'none' }, el('Button', { key: 'tab-key-tasks' })))], el('Input', { key: 'search' }), [el('Button', { key: 'T-1' }, el('Text', {}, 'T-1')), null, 'x'], el('Box', {}, el('Button', { key: 'mode' })))
  expect(focusStops(tree)).toEqual(['tab-tasks', 'search', 'T-1', 'mode'])
})

test('every list page says "↑↓ move" in its key line; a task page says "↑↓ scroll"', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'One')], working: [], scouts: [scout('a')], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^Enter open · ↑↓ move · l t s y c views$/ })).toBeDefined()
  await ui.press({ key: 'tab-scouts' })
  expect(await ui.find({ type: 'Text', text: /^Enter open · ↑↓ move · l t s y c views · b back$/ })).toBeDefined()
  await ui.press({ key: 'tab-settings' })
  expect(await ui.find({ type: 'Text', text: /^Enter change · ↑↓ move · l t s y c views · b back$/ })).toBeDefined()
  await ui.press({ key: 'tab-tasks' })
  await ui.press({ key: 'T-1' })
  expect(await ui.find({ type: 'Text', text: /↑↓ scroll/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /↑↓ move/ })).toBeUndefined()
  await ui.unmount()
})

test('the ↑↓ stops of a drawn page are only its list rows: the tabs, search, mode and Back are left to Tab', () => {
  const el = (type: string, props: Record<string, unknown>, ...children: unknown[]) => ({ type, props, children })
  const tree = el('Box', {}, el('Box', { key: 'tabs' }, el('Button', { key: 'tab-tasks' }), el('Button', { key: 'tab-scouts' })), el('Button', { key: 'search-open' }), el('Button', { key: 'T-1' }), el('Button', { key: 'day:done' }), el('Button', { key: 'T-2' }), el('Button', { key: 'mode' }), el('Button', { key: 'scouts-back' }))
  const stops = rowStops(tree, new Set(['T-1', 'T-2', 'day:done']))
  expect(stops).toEqual(['T-1', 'day:done', 'T-2'])
  expect(arrowTarget(stops, 'T-1', 1)).toBe('day:done')
  expect(arrowTarget(stops, 'T-2', -1)).toBe('day:done')
  // past the last row ↓ and past the first row ↑ scroll (no target): never onto [m] mode, search or a tab
  expect(arrowTarget(stops, 'T-2', 1)).toBeUndefined()
  expect(arrowTarget(stops, 'T-1', -1)).toBeUndefined()
  // on a button that is not a row (Tab put the ring there), ↑↓ scroll
  expect(arrowTarget(stops, 'mode', -1)).toBeUndefined()
  expect(arrowTarget(stops, 'tab-tasks', 1)).toBeUndefined()
})

test('↑↓ on the Tasks list stop at the first and last task and scroll there: they never reach a tab, [m] mode or [f] search', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'One'), task('T-2', 'todo', 'Two'), task('T-3', 'done', 'Three')], working: [], scouts: [], mode: 'auto' } } })
  const keys = arrowKeys($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'mode' })).toBeDefined()
  expect(await ui.find({ key: 'search-open' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /↑↓ move/ })).toBeDefined()
  const rows = await rowKeys(ui, k => /^T-\d+$/.test(k) || k.startsWith('day:'))
  await scrollsPastTheEnds(keys, rows, ['mode', 'search-open', 'tab-tasks'])
  await ui.unmount()
})

test('↑↓ on the Scouts, Settings and Roles lists stop at their first and last row: never onto a tab or Back', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'One')], working: [], scouts: [scout('a'), scout('b')], mode: 'auto' } } })
  fakeFiles(on, ROLE_FILES)
  const keys = arrowKeys($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-scouts' })
  expect(await ui.find({ key: 'scouts-back' })).toBeDefined()
  await scrollsPastTheEnds(keys, await rowKeys(ui, k => k.startsWith('scout:')), ['scouts-back', 'tab-scouts'])
  await ui.press({ key: 'tab-settings' })
  expect(await ui.find({ key: 'settings-back' })).toBeDefined()
  await ui.press({ key: 'group:Workers' })
  await scrollsPastTheEnds(keys, await rowKeys(ui, k => k.startsWith('group:') || k.startsWith('setting:') || k === 'settings-roles'), ['settings-back', 'tab-settings'])
  await ui.press({ key: 'settings-roles' })
  expect(await ui.find({ key: 'roles-back' })).toBeDefined()
  await scrollsPastTheEnds(keys, await rowKeys(ui, k => k.startsWith('roleRow:')), ['roles-back'])
  await ui.unmount()
})

test('the Scouts, Settings and Roles rows are plain Buttons like the task rows: no "[ ]" around them, and Enter still opens a scout', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'One')], working: [], scouts: listScouts(), mode: 'auto' } } })
  fakeFiles(on, ROLE_FILES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const plainRows = async (isRow: (k: string) => boolean) => {
    const rows = (await ui.findAll({ type: 'Button' })).filter(b => isRow(String(b.key)))
    expect(rows.length).toBeGreaterThan(0)
    for (const b of rows) {
      expect(b.props.plain).toBe(true)
      expect(String(b.text)).not.toMatch(/[[\]]/)
    }
  }
  await ui.press({ key: 'tab-scouts' })
  await plainRows(k => k.startsWith('scout:'))
  expect(String((await ui.find({ key: 'scout:gaps-bot' }))?.text).trimEnd()).toMatch(/^  ◎ gaps-bot\s+every hour/)
  await ui.press({ key: 'tab-settings' })
  await ui.press({ key: 'group:Work' })
  await ui.press({ key: 'group:Workers' })
  await plainRows(k => k.startsWith('group:') || k.startsWith('setting:') || k === 'settings-roles')
  await ui.press({ key: 'settings-roles' })
  await plainRows(k => k.startsWith('roleRow:'))
  await ui.press({ key: 'roles-back' })
  await ui.press({ key: 'tab-scouts' })
  await ui.press({ key: 'scout:gaps-bot' })
  expect(await ui.find({ key: 'scout-back' })).toBeDefined()
  expect(await ui.find({ key: 'scout:secrets' })).toBeUndefined()
  await ui.unmount()
})

// ---------------- a failed task's "Why it failed" block ----------------

test('a failed task page starts with "Why it failed": the reason, what the report asks and what to do next, before Details', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-1.md': 'Found the cause: the cache key ignores the user.\nNo code change needed.\nNEED FILES: src/cache.ts\n' })
  const t = task('T-1', 'failed', 'Fix the cache', { attempts: 1, note: 'the worker made no change', runs: [{ started: '', ended: '', report: R1 }], timeline: hist('try 1: Found the cause: the cache key ignores the user. No code change needed. NEED FILES: src/cache.ts → the worker made no change') })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  const head = L.findIndex(l => l === '▍Why it failed')
  expect(head).toBeGreaterThan(-1)
  expect(head).toBeLessThan(L.findIndex(l => l === '▍Details'))
  const block = L.slice(head, L.findIndex(l => l === '▍Details')).join(' ').replace(/\s+/g, ' ')
  expect(block).toContain('The worker finished without changing any files. Its report says: Found the cause: the cache key ignores the user.')
  expect(block).toContain('The worker asks for more files: src/cache.ts.')
  expect(block).toContain('Next: Read the report below; Retry if it should try again')
  for (const l of L.slice(head, L.findIndex(l => l === '▍Details'))) expect(l.length).toBeLessThanOrEqual(50)
  await ui.unmount()
})

test('the "Why it failed" block does not show an earlier try\'s file request when the failed try left no report', async ($, on) => {
  fakeFiles(on, { '/reports/T-1-try-1.md': 'I need one more file.\nNEED FILES: src/cache.ts\n' })
  const t = task('T-1', 'failed', 'Fix the cache', { attempts: 2, note: 'the worker ended without a result', runs: [{ started: '', ended: '', report: R1 }, { started: '', ended: '' }], timeline: hist('try 1: worker asked for more files: src/cache.ts', 'try 2: the worker ended without a result') })
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  const head = L.findIndex(l => l === '▍Why it failed')
  expect(head).toBeGreaterThan(-1)
  const block = L.slice(head, L.findIndex(l => l === '▍Details')).join(' ').replace(/\s+/g, ' ')
  expect(block).toContain('The worker ended without handing back a result')
  expect(block).not.toContain('asks for more files')
  await ui.unmount()
})

test('a task that did not fail has no "Why it failed" block', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await lines(ui)).some(l => l === '▍Why it failed')).toBe(false)
  await ui.unmount()
})

test('T-615: the band ends each row with the same text as OpenCode\'s band and the lead\'s board (rowEndText)', async ($, on) => {
  mock.clock(on, { now: ROW_END_NOW })
  const tasks = rowEndBoard().tasks
  // the band shows six rows at most, so one task at a time
  let shown = tasks
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks: shown, working: [], scouts: [], mode: 'auto' } }, version: 1 } }))
  for (const t of tasks) {
    shown = [t]
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 200 }, surface: 'terminal' })
    expect([t.id, !!(await ui.find({ type: 'Text', text: new RegExp(`^ — ${esc(ROW_END[t.id]!)}$`, 'u') }))]).toEqual([t.id, true])
    await ui.unmount()
  }
})
