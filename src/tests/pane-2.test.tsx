import { expect } from 'claude-code/testing'
import { test } from './reset'
import { SETTINGS, SETTING_GROUPS, settingsHelpOf } from '../engine/board'
import { settingWords } from '../engine/core/setting-notes'
import { arrowTarget } from '../hosts/claude/ui/arrows'
import { ran } from './fakes'
import { hist } from './timeline-fixture'
import { stateOf, PANE, task, RUNS, scout, MODE_CASES, fakeFiles, ROLE_FILES, lines, arrowKeys } from './pane-kit'

test('a question with options shows one button per option plus Answer…; picking one is the answer', async ($, on) => {
  const board = { tasks: [task('T-2', 'waiting', 'Search mode', { question: 'Which colour?', options: ['red', 'blue'] })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'choice-1' }))?.props.label).toBe('red')
  expect((await ui.find({ key: 'choice-2' }))?.props.label).toBe('blue')
  expect((await ui.find({ key: 'choice-3' }))?.props.label).toBe('Answer…')
  expect(await ui.find({ type: 'Text', text: 'keys 1-3 pick a choice' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: / pick$/ })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await ui.press({ key: 'choice-2' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text))
  expect(saved.length).toBe(1)
  expect(saved[0].tasks[0].status).toBe('todo')
  expect(saved[0].tasks[0].timeline.at(-1)?.text).toBe('try 0  waiting for you (question) → to do  · you answered: “blue”')
  expect(saved[0].tasks[0]).not.toHaveProperty('options')
  await ui.unmount()
})

test('the answer keys are told once on the task page: the dim line under the buttons, not the bottom key list (terminal, desktop, mobile)', async ($, on) => {
  const options = ['Keep as is', 'Once a day', 'Every 2 days', 'Only on demand']
  const board = { tasks: [task('T-2', 'waiting', 'Checks', { question: 'How often?', options })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const tree = JSON.stringify(await ui.drawn())
    expect(tree.match(/pick/g)?.length, surface).toBe(1)
    expect(tree, surface).toContain('keys 1-5 pick a choice')
    expect(tree, surface).not.toContain('" answer"')
    await ui.unmount()
  }
})

test('the answer buttons show only the choice (no number key inside); keys 1-5 still pick, told in a dim line under them', async ($, on) => {
  const options = ['Keep as is', 'Once a day', 'Every 2 days', 'Only on demand']
  const board = { tasks: [task('T-2', 'waiting', 'Checks', { question: 'How often?', options })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const [i, label] of [...options, 'Answer…'].entries()) {
    const b = await ui.find({ key: `choice-${i + 1}` })
    expect(b?.props.label).toBe(label)
    expect(b?.props.hotkey).toBe(undefined)
    expect((await ui.find({ key: `choice-key-${i + 1}` }))?.props.hotkey).toBe(String(i + 1))
  }
  expect(await ui.find({ type: 'Text', text: 'keys 1-5 pick a choice' })).toBeDefined()
  await ui.press({ key: 'choice-2' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text))
  expect(saved[0].tasks[0].timeline.at(-1)?.text).toBe('try 0  waiting for you (question) → to do  · you answered: “Once a day”')
  await ui.unmount()
})

test('T-651: the choices are numbered lines like the question pop-up; a long one wraps inside the box, and a click on any of its lines or its number key answers', async ($, on) => {
  const options = ["Invalid: doctor and run reject it (scout's suggestion)", 'Unlimited: run until another cap stops it']
  const board = { tasks: [task('T-2', 'waiting', 'Caps', { question: 'What should a cap of 0 mean?', options })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 44 }, surface: 'terminal' })
  // each choice in its own Box, one line under the other (a column), numbered, wrapped to the 40 columns inside the box
  const rows = await ui.find({ key: 'answer-choices' })
  expect(rows?.props.flexDirection).toBe('column')
  const shown = async (key: string) => !!(await ui.find({ key }))
  expect([await shown('choice-row-1'), await shown('choice-row-2'), await shown('choice-row-3'), await shown('choice-row-4')]).toEqual([true, true, true, false])
  expect([await shown('choice-1-line-2'), await shown('choice-1-line-3'), await shown('choice-2-line-2'), await shown('choice-3-line-2')]).toEqual([true, false, true, false])
  const text = async (key: string) => (await ui.find({ key }))?.text
  expect(await text('choice-1')).toBe('1. Invalid: doctor and run reject it')
  expect(await text('choice-1-line-2')).toBe("   (scout's suggestion)")
  expect(await text('choice-2')).toBe('2. Unlimited: run until another cap')
  expect(await text('choice-2-line-2')).toBe('   stops it')
  expect(await text('choice-3')).toBe('3. Answer…')
  for (const key of ['choice-1', 'choice-1-line-2', 'choice-2', 'choice-2-line-2', 'choice-3']) expect((await text(key))!.length <= 40, key).toBe(true)
  // no "[ … ]" around them: plain lines, and the number keys on hidden Buttons
  expect((await ui.find({ key: 'choice-1-line-2' }))?.props.plain).toBe(true)
  expect((await ui.find({ key: 'choice-key-1' }))?.props.hotkey).toBe('1')
  expect((await ui.find({ key: 'choice-key-2' }))?.props.hotkey).toBe('2')
  const answered = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, t]) => JSON.parse(t).tasks[0].timeline.at(-1)?.text)
  // a click on the second line of choice 1 answers with choice 1
  await ui.press({ key: 'choice-1-line-2' })
  expect(answered()).toEqual([`try 0  waiting for you (question) → to do  · you answered: “${options[0]}”`])
  await ui.unmount()
})

test('T-651: on a task page the number key answers too (its hidden Button sends the same answer)', async ($, on) => {
  const options = ["Invalid: doctor and run reject it (scout's suggestion)", 'Unlimited: run until another cap stops it']
  const board = { tasks: [task('T-2', 'waiting', 'Caps', { question: 'What should a cap of 0 mean?', options })] }
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'choice-key-2' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, t]) => JSON.parse(t))
  expect(saved[0].tasks[0].timeline.at(-1)?.text).toBe(`try 0  waiting for you (question) → to do  · you answered: “${options[1]}”`)
  await ui.unmount()
})

test('an opened task shows its details in full, in clear sections', async ($, on) => {
  const long = 'First line of the plan.\n\nSecond paragraph that is long. '.repeat(20)
  stateOf(on, { opened: 'T-3', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Base work'), task('T-3', 'todo', 'Build on it', { details: long + 'THE END', files: ['src/a.ts', 'test/'], after: ['T-1'], timeline: hist('try 1: old', 'try 2: new') })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /What to do/ })).toBeDefined()
  // long "What to do" text and the Details rows are both shown in full
  expect(await ui.find({ type: 'Text', text: /THE END/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /src\/a\.ts/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^After:\s+T-1 ✓ done · Base work$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Base work/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /newest first/ })).toBeDefined()
  await ui.unmount()
})

test('a task that is not running can be paused from the board', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Build it')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'pause' })).toBeDefined()
  expect(await ui.find({ key: 'resume' })).toBeUndefined()
  await ui.unmount()
})

test('a paused task shows as paused and can be resumed from the board', async ($, on) => {
  stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { tasks: [task('T-2', 'paused', 'Later')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /paused/ })).toBeDefined()
  expect(await ui.find({ key: 'resume' })).toBeDefined()
  expect(await ui.find({ key: 'pause' })).toBeUndefined()
  await ui.unmount()
})

test('an opened task shows the time of each try and the total', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Timed', { runs: RUNS })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // T-774: the ▍Runs heading sums this task's own tries
  expect(await ui.find({ type: 'Text', text: /Runs\s+2 tries · 1h 12m · 40k tokens/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /try 1: 12m · 40k tokens in all/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /try 2: 1h 00m · ~\$0\.42/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /total: 1h 12m · 40k tokens in all · ~\$0\.42/ })).toBeDefined()
  // no Σ note any more: the rows show only the total (T-557)
  expect(await ui.find({ type: 'Text', text: /Σ/ })).toBeUndefined()
  await ui.unmount()
})

test('the banner shows the counts but no all-time total of the tries (T-630: /symcc-stats has it)', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Timed', { runs: RUNS }), task('T-2', 'todo', 'Other')], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50 }, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^1 to do · 1 done$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /tokens|total:|1h 12m/ })).toBeUndefined()
  await ui.unmount()
})

test('inside the opened Done, older days fold into one row per day, which opens on Enter', async ($, on) => {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
  const old = new Date(Date.now() - 3 * 86_400_000)
  const oldKey = `day:${new Date(old.getTime() - old.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)}`
  stateOf(on, {
    view: {
      shape: 'view-1',
      value: {
        tasks: [
          task('T-1', 'done', 'Old work', { updated_at: day(3) }),
          task('T-2', 'dropped', 'Old idea', { updated_at: day(3) }),
          task('T-3', 'failed', 'Old but open', { updated_at: day(5) }),
          task('T-4', 'done', 'Fresh work', { updated_at: day(0) }),
        ],
        working: [],
        scouts: [],
        mode: 'auto',
      },
    },
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'T-3' })).toBeDefined()
  // Done is folded: no task and no day row until it is opened
  expect(await ui.find({ key: 'T-4' })).toBeUndefined()
  expect(await ui.find({ key: oldKey })).toBeUndefined()
  await ui.press({ key: 'day:done' })
  // opened: today's done task in full, then one folded row per older day (done only; dropped ones are in Dropped)
  expect(await ui.find({ key: 'T-4' })).toBeDefined()
  // no base indent (T-556): Done at column 0, the rows inside it 2 in, a day's tasks 4 in
  expect((await ui.find({ key: 'day:done' }))!.text).toMatch(/^▾ Done/)
  expect((await ui.find({ key: 'T-4' }))!.text).toMatch(/^ {2}T-4 /)
  expect(await ui.find({ type: 'Text', text: /^ {2}▸ \w{3} \d+ \w{3}(?: \d{4})? · 1 done$/ })).toBeDefined()
  expect(await ui.find({ key: 'T-1' })).toBeUndefined()
  await ui.press({ key: oldKey })
  expect(await ui.find({ type: 'Text', text: /^ {2}▾ \w{3} \d+ \w{3}(?: \d{4})? · 1 done$/ })).toBeDefined()
  expect((await ui.find({ key: 'T-1' }))!.text).toMatch(/^ {4}T-1 /)
  expect(await ui.find({ key: 'T-2' })).toBeUndefined()
  await ui.press({ key: oldKey })
  expect(await ui.find({ key: 'T-1' })).toBeUndefined()
  await ui.press({ key: 'day:dropped' })
  expect(await ui.find({ key: 'T-2' })).toBeDefined()
  await ui.unmount()
})

test('"s" and the Scouts tab switch the panel to the scouts, and Enter opens one', async ($, on) => {
  const soon = new Date(Date.now() + 12 * 60_000 + 20_000).toISOString()
  const ran = new Date(Date.now() - 8 * 60_000).toISOString()
  stateOf(on, {
    view: {
      shape: 'view-1',
      value: {
        tasks: [task('T-1', 'todo', 'Build it')],
        working: [],
        scouts: [scout('bugs', { model: 'sonnet', next_run: soon, last_run: ran, prompt: 'Look for crashes.', last_report: '- crash in parser | src/p.ts:3 | src/p.ts' }), scout('tests', { running: true })],
        mode: 'auto',
      },
    },
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // the tab row: both tabs, Tasks active; each a plain Button with no hotkey (so no "t: " and no "[ ]" frame is drawn)
    const tasksTab = await ui.find({ key: 'tab-tasks' })
    const scoutsTab = await ui.find({ key: 'tab-scouts' })
    expect(tasksTab?.props.plain).toBe(true)
    expect(scoutsTab?.props.plain).toBe(true)
    expect(tasksTab?.props.hotkey).toBeUndefined()
    expect(scoutsTab?.props.hotkey).toBeUndefined()
    // the letter keys sit on hidden Buttons in a Box drawn display="none"
    expect((await ui.find({ key: 'tab-keys' }))?.props.display).toBe('none')
    expect((await ui.find({ key: 'tab-key-tasks' }))?.props.hotkey).toBe('t')
    expect((await ui.find({ key: 'tab-key-scouts' }))?.props.hotkey).toBe('s')
    // each tab's one Text reads "[t] Tasks (1)" (at 50 columns the four tabs drop the ":", see tabRow), so the underline covers the key too
    expect(await ui.find({ type: 'Text', text: /^\[t\] Tasks \(1\)$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^\[s\] Scouts \(2\)$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Enter open · ↑↓ move · l t s c views$/ })).toBeDefined()
    expect(await ui.find({ key: 'T-1' })).toBeDefined()
    // the Tasks view no longer lists the scouts at the bottom (they have their own view)
    expect(await ui.find({ type: 'Text', text: /^scouts: / })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /\/symcc-scout / })).toBeUndefined()
    // "s" (its hidden Button) switches to the Scouts tab, and so does a click on the tab
    await ui.press({ key: 'tab-key-scouts' })
    expect(await ui.find({ key: 'T-1' })).toBeUndefined()
    await ui.press({ key: 'tab-key-tasks' })
    expect(await ui.find({ key: 'T-1' })).toBeDefined()
    await ui.press({ key: 'tab-scouts' })
    expect(await ui.find({ key: 'T-1' })).toBeUndefined()
    const active = (await ui.findAll({ type: 'Text', text: /^\[s\] Scouts \(2\)$/ })).find(x => x.props.bold)
    expect(active?.props.color).toBe('ide')
    // the active tab is underlined too; the others are not
    expect(active?.props.underline).toBe(true)
    for (const other of [/^\[t\] Tasks \(1\)$/, /^\[c\]: Settings$/]) expect((await ui.find({ type: 'Text', text: other }))?.props.underline).toBeFalsy()
    // one row per scout, by name (T-1891: a running scout keeps its place)
    const rows = await ui.findAll({ type: 'Button' })
    const keys = rows.map(r => r.props.key).filter(k => String(k).startsWith('scout:'))
    expect(keys).toEqual(['scout:bugs', 'scout:tests'])
    expect(await ui.find({ type: 'Text', text: /every 30 min/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /next in 12m/ })).toBeDefined()
    // 50 columns: the model and "last:" columns don't fit, so they are left out
    expect(await ui.find({ type: 'Text', text: /sonnet/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /last:/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^Enter open · ↑↓ move · l t s c views · b back$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Enter opens a scout/ })).toBeUndefined()
    expect(await ui.find({ key: 'scout-new' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^  \+ New scout$/ })).toBeDefined()
    const running = (await ui.findAll({ type: 'Text', text: /running now…/ })).find(x => x.props.color === 'ide')
    expect(running).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /^  ◉ $/ })).find(x => x.props.color === 'ide')).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^  ◎ $/ })).toBeDefined()
    // Enter on a scout opens its detail
    await ui.press({ key: 'scout:bugs' })
    // laid out like an opened task: no tabs, sections with headings
    expect(await ui.find({ key: 'tab-tasks' })).toBeUndefined()
    expect(await ui.find({ key: 'tab-scouts' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^▍Instructions$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Last report/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^▍Runs$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^▍File$/ })).toBeDefined()
    expect(await ui.find({ key: 'scout-back' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\.symcc\/scouts\/bugs\.md/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Look for crashes/ })).toBeDefined()
    // T-516: the last report shows only on a run's page, not here
    expect(await ui.find({ type: 'Text', text: /crash in parser/ })).toBeUndefined()
    expect(await ui.find({ key: 'scout-run' })).toBeDefined()
    expect(await ui.find({ key: 'scout-edit' })).toBeDefined()
    await ui.press({ key: 'scout-back' })
    expect(await ui.find({ key: 'scout:bugs' })).toBeDefined()
    // "t" goes back to the tasks
    await ui.press({ key: 'tab-tasks' })
    expect(await ui.find({ key: 'T-1' })).toBeDefined()
    await ui.unmount()
  }
})

test('a scout\'s page shows its summary as the subheader', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { summary: 'Crash hunter', prompt: 'Look for crashes.\nAnd leaks.' }), scout('docs', { prompt: 'Read the docs.\nFix typos.' })], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const sub = await ui.find({ type: 'Text', text: /^Crash hunter$/ })
  expect(sub?.props.color).toBe('text')
  // Instructions is always the whole text
  expect(await ui.find({ type: 'Text', text: /Look for crashes/ })).toBeDefined()
  const heads = (await ui.findAll({ type: 'Text', text: /^▍/ })).map(x => x.text)
  expect(heads).toEqual(['▍Instructions', '▍Runs', '▍Results', '▍File'])
  await ui.press({ key: 'scout-edit' })
  expect((await ui.find({ key: 'scout-summary' }))?.props.value).toBe('Crash hunter')
  await ui.unmount()
})

test('with no summary, a scout\'s page has no subheader: the first line of its instructions shows only under Instructions (T-686)', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'docs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('docs', { prompt: 'Read the docs.\nFix typos.' })], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.findAll({ type: 'Text', text: /^Read the docs\.$/ })).find(x => x.props.color === 'inactive')).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Read the docs/ })).toBeDefined()
  await ui.unmount()
})

test('a scout with no runs kept says so under Runs, and shows no report text', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { last_run: new Date().toISOString(), last_report: 'NOTHING' })], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^  \(no runs yet\)$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /nothing found|NOTHING/ })).toBeUndefined()
  await ui.unmount()
})

test('with no scouts the Scouts view shows how to add one', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-scouts' })
  expect(await ui.find({ type: 'Text', text: /No scouts yet/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\.symcc\/scouts\/<name>\.md/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /every_minutes: 30/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /examples\/scouts\// })).toBeDefined()
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})

test('"Edit" on a scout\'s page opens its edit mode, and "Cancel" goes back', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { model: 'sonnet', prompt: 'Look for crashes.\nAnd leaks.' })], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'scout-edit' })
  expect(await ui.find({ type: 'Text', text: /^editing$/ })).toBeDefined()
  expect((await ui.find({ key: 'scout-every' }))?.props.value).toBe('30')
  expect((await ui.find({ key: 'scout-model' }))?.props.value).toBe('sonnet')
  const body = await ui.find({ key: 'scout-body' })
  expect(body?.props.value).toBe('Look for crashes.\nAnd leaks.')
  expect(Number(body?.props.rows)).toBeGreaterThan(1)
  expect(await ui.find({ key: 'scout-save' })).toBeDefined()
  // under the box, a hint that 0 means only on demand
  expect(await ui.find({ type: 'Text', text: /^in minutes · 0 = only on demand$/ })).toBeDefined()
  // T-1826: the shared scout settings, named and ordered as on every client, then Claude Code's own Summary;
  // no Projects on a board without projects
  const heads = (await ui.findAll({ type: 'Text', text: /^▍/ })).map(x => x.text)
  expect(heads).toEqual(['▍How often', '▍Cron', '▍Model', '▍Findings', '▍Instructions', '▍Summary'])
  expect(await ui.find({ key: 'scout-projects' })).toBeUndefined()
  // no summary in the file: its box is empty and says the scouts list uses the first line of the instructions
  const summary = await ui.find({ key: 'scout-summary' })
  expect(summary?.props.value).toBe('')
  expect(summary?.props.placeholder).toBe('empty: the scouts list shows the first line of the instructions')
  // the panel can't rename: it says how
  expect(await ui.find({ type: 'Text', text: /to rename the scout, rename \.symcc\/scouts\/bugs\.md/ })).toBeDefined()
  // a bad every_minutes is refused with a short error
  await ui.input({ key: 'scout-every', text: '-5' })
  await ui.press({ key: 'scout-save' })
  expect(await ui.find({ type: 'Text', text: /^How often must be a whole number of minutes: 0 for only on demand, or 1 or more$/ })).toBeDefined()
  expect(await ui.find({ key: 'scout-save' })).toBeDefined()
  await ui.press({ key: 'scout-cancel' })
  expect(await ui.find({ key: 'scout-save' })).toBeUndefined()
  expect(await ui.find({ key: 'scout-edit' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Instructions/ })).toBeDefined()
  await ui.unmount()
})

for (const board of ['auto', 'backlog'] as const)
  test(`T-912: the Scouts list says the board default (${board}) on top and each row shows its scout's findings choice`, async ($, on) => {
    stateOf(on, { tab: 'scouts', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { findings: 'backlog', prompt: 'Look.' }), scout('docs', { prompt: 'Docs.' }), scout('lint', { findings: 'auto', prompt: 'Lint.' })], mode: 'auto', scout_findings: board } } })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 100 } })
    expect(await ui.find({ type: 'Text', text: `  scout findings by default: ${board}` })).toBeDefined()
    expect((await ui.find({ key: 'scout:bugs' }))?.text).toContain('→ backlog')
    expect((await ui.find({ key: 'scout:lint' }))?.text).toContain('→ todo (auto)')
    expect((await ui.find({ key: 'scout:docs' }))?.text).toContain(`board: ${board}`)
    await ui.unmount()
  })

{
  const cases: [Record<string, unknown>, string, RegExp][] = [
    [{ findings: 'auto' }, 'auto', /^Findings: auto: the lead decides; bugs usually go to todo  \(f changes it\)$/],
    [{ findings: 'backlog' }, 'auto', /^Findings: backlog: every task from this scout waits in the backlog  \(f changes it\)$/],
    [{}, 'auto', /^Findings: board default: follows the board setting \(now auto\)  \(f changes it\)$/],
    [{}, 'backlog', /^Findings: board default: follows the board setting \(now backlog\)  \(f changes it\)$/],
  ]
  for (const [more, board, re] of cases)
  test(`T-912: a scout's page has a Findings line (${JSON.stringify(more)}, board ${board})`, async ($, on) => {
    stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { ...more, prompt: 'Look.' })], mode: 'auto', scout_findings: board } } })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 120 } })
    const line = await ui.find({ key: 'scout-findings' })
    expect(line?.text).toMatch(re)
    expect(line?.props.hotkey).toBe('f')
    await ui.unmount()
  })
}

test('T-912: the scout edit page offers the three findings choices as a pick list, and the pick is saved', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { findings: 'backlog', prompt: 'Look.' })], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'scout-edit' })
  expect((await ui.find({ key: 'scout-findings:backlog' }))?.text).toBe('  ● backlog (every task waits)')
  expect((await ui.find({ key: 'scout-findings:auto' }))?.text).toBe('  ○ auto (the lead decides)')
  expect((await ui.find({ key: 'scout-findings:default' }))?.text).toBe('  ○ board default (now auto)')
  await ui.press({ key: 'scout-findings:default' })
  expect((await ui.find({ key: 'scout-findings:default' }))?.text).toBe('  ● board default (now auto)')
  expect((await ui.find({ key: 'scout-findings:backlog' }))?.text).toBe('  ○ backlog (every task waits)')
  await ui.unmount()
})

test('"New scout" asks for a name, refuses a bad or taken one, then opens the edit mode', async ($, on) => {
  stateOf(on, { tab: 'scouts', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs')], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'scout-new' })
  // the terminal draws "label: text", so the label itself has no separator: one colon on screen
  const box = await ui.find({ key: 'scout-new-name' })
  expect(`${box?.props.label}: docs`).toBe("New scout's name: docs")
  await ui.input({ key: 'scout-new-name', text: 'bugs' })
  expect(await ui.find({ type: 'Text', text: /already exists/ })).toBeDefined()
  await ui.input({ key: 'scout-new-name', text: 'bad name' })
  expect(await ui.find({ type: 'Text', text: /letters, digits, - and _/ })).toBeDefined()
  await ui.input({ key: 'scout-new-name', text: 'docs' })
  expect(await ui.find({ type: 'Text', text: /^new scout$/ })).toBeDefined()
  expect((await ui.find({ key: 'scout-every' }))?.props.value).toBe('60')
  expect((await ui.find({ key: 'scout-body' }))?.props.value).toBe('')
  await ui.press({ key: 'scout-cancel' })
  expect(await ui.find({ key: 'scout:bugs' })).toBeDefined()
  await ui.unmount()
})

test('a task in review is listed near the top as "review" with its keys, and the banner shows the board mode', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'doing', 'Busy'), task('T-2', 'todo', 'Later'), task('T-5', 'review', 'Blue button')], working: [], scouts: [], mode: 'review' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^ ◆ review\s*$/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^\s*Enter to review$/ }))?.props.color).toBe('inactive')
  // a and x only work on the task's own page, so the list never offers them
  expect(await ui.find({ type: 'Text', text: /a approve|x reject|a\/x/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^⏸ approve merge $/ })).toBeDefined()
  expect((await ui.find({ key: 'mode' }))!.props.label).toBe('[m] auto merge')
  const rows = (await ui.findAll({ type: 'Text', text: /^T-\d+\s*$/ })).map(x => x.text.trim())
  expect(rows[0]).toBe('T-5')
  await ui.unmount()
})

for (const [mode, text, label] of MODE_CASES)
  test(`the banner shows mode "${mode}" with its label, and m switches only between review and auto`, async ($, on) => {
    stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Later')], working: [], scouts: [], mode } } })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
    expect((await ui.find({ key: 'mode' }))!.props.label).toBe(label)
    await ui.unmount()
  })

test('a task in review opens with Approve, Reject and Show changes; Reject asks for a reason', async ($, on) => {
  stateOf(on, { opened: 'T-5', view: { shape: 'view-1', value: { tasks: [task('T-5', 'review', 'Blue button', { branch: 'symcc/T-5' })], working: [], scouts: [], mode: 'auto' } } })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /ready for review/ })).toBeDefined()
  expect(await ui.find({ key: 'approve' })).toBeDefined()
  expect(await ui.find({ key: 'reject' })).toBeDefined()
  expect(await ui.find({ key: 'show-changes' })).toBeDefined()
  expect(await ui.find({ key: 'needs-review' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Changes \(/ })).toBeDefined()
  expect(await ui.find({ key: 'reject-reason' })).toBeUndefined()
  await ui.press({ key: 'reject' })
  expect(await ui.find({ key: 'reject-reason' })).toBeDefined()
  // Show changes opens the diff view (here git can't run, so it says so), with Approve and Reject still there
  await ui.press({ key: 'show-changes' })
  expect(await ui.find({ key: 'diff-back' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /changes in all files/ })).toBeDefined()
  expect(await ui.find({ key: 'approve' })).toBeDefined()
  expect(await ui.find({ key: 'reject' })).toBeDefined()
  await ui.press({ key: 'diff-back' })
  expect(await ui.find({ key: 'show-changes' })).toBeDefined()
  await ui.press({ key: 'back' })
  await ui.unmount()
})

test('a task not in review has a needs_review toggle but no review buttons', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Build it', { needs_review: true })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'needs-review' })).toBeDefined()
  expect((await ui.find({ key: 'needs-review' }))!.props.label).toBe('☑ Needs review')
  expect(await ui.find({ key: 'approve' })).toBeUndefined()
  expect(await ui.find({ key: 'show-changes' })).toBeUndefined()
  await ui.unmount()
})

test('the Tasks / Scouts tabs sit in the header, above the line, in both views', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [scout('bugs')], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const view of ['tasks', 'scouts'] as const) {
    if (view === 'scouts') await ui.press({ key: 'tab-scouts' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const tab = texts.findIndex(t => t === '[t] Tasks (1)')
    const rule = texts.findIndex(t => /^━{50}$/.test(t))
    const hint = texts.findIndex(t => (view === 'tasks' ? /^Enter open · ↑↓ move/ : /^Enter open · ↑↓ move · l t s c views · b back$/).test(t))
    const row = texts.findIndex(t => (view === 'tasks' ? /Write it up/ : /^bugs/).test(t))
    expect(tab).toBeGreaterThan(-1)
    expect(rule).toBeGreaterThan(tab)
    // the hint sits at the bottom, after the last row, not between the line and the list
    expect(row).toBeGreaterThan(rule)
    expect(texts.slice(rule + 1, row).some(t => /^Enter open/.test(t))).toBe(false)
    expect(hint).toBeGreaterThan(row)
    expect(texts.slice(hint + 1).some(t => /Write it up|^bugs/.test(t))).toBe(false)
  }
  expect(await ui.find({ key: 'scout:bugs' })).toBeDefined()
  await ui.unmount()
})

test('"c" and the Settings tab show one row per setting: label, dot leaders, value; the focused one has its help below', async ($, on) => {
  const focusKeys = arrowKeys($, on)
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Build it')], working: [], scouts: [], mode: 'review', test_sets: [{ name: 'always', commands: ['npm test'] }], branch: 'main', max_parallel: 5, max_minutes: 45, auto_retries: 2, open_on_start: true, notify: 'off', notify_choices: ['sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off'] } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const settingsTab = await ui.find({ key: 'tab-settings' })
  expect(settingsTab?.props.hotkey).toBeUndefined()
  expect((await ui.find({ key: 'tab-key-settings' }))?.props.hotkey).toBe('c')
  expect(await ui.find({ type: 'Text', text: /^\[c\] Settings$/ })).toBeDefined()
  await ui.press({ key: 'tab-settings' })
  expect(await ui.find({ key: 'T-1' })).toBeUndefined()
  const active = (await ui.findAll({ type: 'Text', text: /^\[c\] Settings$/ })).find(x => x.props.bold)
  expect(active?.props.color).toBe('ide')
  expect(active?.props.underline).toBe(true)
  expect((await ui.find({ key: 'tab-settings' }))?.props.plain).toBe(true)
  const tasksTab = await ui.find({ type: 'Text', text: /^\[t\] Tasks \(1\)$/ })
  expect(tasksTab?.props.bold).toBeFalsy()
  expect(tasksTab?.props.color).toBe('inactive')
  for (const g of SETTING_GROUPS) await ui.press({ key: `group:${g.title}` })
  const keys = (await ui.findAll({ type: 'Button' })).map(r => String(r.props.key)).filter(k => k.startsWith('setting:'))
  expect(keys).toEqual(['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled', 'test_sets', 'test_minutes', 'tests_with_changes', 'checker', 'container', 'scout_findings', 'notify', 'open_on_start', 'archive_days'].map(n => `setting:${n}`))
  // T-1042: "label ... value", values in one column, no default/range on the row
  expect(SETTINGS.every(x => x.label.length > 0 && x.label !== x.name)).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^1 set: always$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^5$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^45 min$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^approve merge$/ })).toBeDefined()
  expect(await ui.find({ key: 'setting:max_parallel' })?.then(b => b?.text)).toMatch(/^ {2}Workers at once \.{2,} 5$/)
  expect(await ui.find({ key: 'setting:max_minutes' })?.then(b => b?.text)).toMatch(/^ {2}Time per worker \.{2,} 45 min$/)
  const col = async (k: string) => String((await ui.find({ key: k }))?.text).search(/(?<=\.\s)\S/)
  expect(await col('setting:max_parallel')).toBe(await col('setting:max_minutes'))
  expect(await ui.find({ type: 'Text', text: /· default / })).toBeUndefined()
  // the help area is for the focused row only: its meaning, then the name, default and range
  expect(await ui.find({ type: 'Text', text: /^Work$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /how many workers run at once/i })).toBeUndefined()
  const [meaning, facts] = settingsHelpOf({ setting: 'max_parallel' }).lines
  const help = { meaning: meaning!, facts: facts! }
  expect(help.meaning).toBe(settingWords('max_parallel'))
  expect(help.facts).toBe('max_parallel · default 3 · 1-8')
  // moving the focus to the row shows that meaning, default and range in the drawn page
  await focusKeys.focus('setting:max_parallel')
  expect(await ui.find({ type: 'Text', text: help.meaning })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: help.facts })).toBeDefined()
  // Enter on a number opens an edit box; on mode a pick list of paused / approve merge / auto merge (stored review / auto)
  await ui.press({ key: 'setting:max_parallel' })
  expect(await ui.find({ key: 'setting-edit' })).toBeDefined()
  // the help stays on the setting being edited while its box has the focus
  await focusKeys.focus('setting-edit')
  expect(await ui.find({ type: 'Text', text: help.facts })).toBeDefined()
  await ui.press({ key: 'setting:mode' })
  expect(await ui.find({ key: 'setting-edit' })).toBeUndefined()
  expect(await ui.find({ key: 'pick:paused' })).toBeDefined()
  expect(await ui.find({ key: 'pick:off' })).toBeUndefined()
  expect(await ui.find({ key: 'pick:review' })).toBeDefined()
  expect(await ui.find({ key: 'pick:auto' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '○ paused' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '● approve merge' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '○ auto merge' })).toBeDefined()
  await ui.press({ key: 'setting-cancel' })
  expect(await ui.find({ key: 'pick:paused' })).toBeUndefined()
  // notify: a pick list of only what this machine can play (here no speech program: no voice)
  await ui.press({ key: 'setting:notify' })
  // T-695: one notify row holds the sound set too: sound 1 / sound 2 / sound 3, and off
  expect(await ui.find({ key: 'pick:off' })).toBeDefined()
  for (const n of [1, 2, 3]) expect(await ui.find({ key: `pick:sound ${n}` })).toBeDefined()
  expect(await ui.find({ key: 'pick:sound' })).toBeUndefined()
  expect(await ui.find({ key: 'pick:voice' })).toBeUndefined()
  await ui.press({ key: 'setting-cancel' })
  // "t" goes back to the tasks
  await ui.press({ key: 'tab-tasks' })
  expect(await ui.find({ key: 'T-1' })).toBeDefined()
  await ui.unmount()
})

test('Settings closed group lines fit a narrow panel (30 columns)', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto', notify: 'off', notify_choices: ['off'] } } })
  fakeFiles(on, ROLE_FILES)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 }, surface: 'terminal' })
  await ui.press({ key: 'tab-settings' })
  for (const g of SETTING_GROUPS) {
    const t = (await ui.find({ key: `group:${g.title}` }))?.text ?? ''
    expect(t.length).toBeGreaterThan(0)
    expect(t.length).toBeLessThanOrEqual(30)
  }
  await ui.unmount()
})

test('Settings groups its rows under 5 headings, in order; with every group open ↑↓ go heading, its rows, next heading', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto', notify: 'off', notify_choices: ['off'] } } })
  fakeFiles(on, ROLE_FILES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-settings' })
  const titles = ['Work', 'Checks before merging', 'Workers', 'Scouts', 'Board and alerts']
  expect(SETTING_GROUPS.map(g => g.title)).toEqual(titles)
  for (const t of titles) await ui.press({ key: `group:${t}` })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const at = titles.map(t => texts.indexOf(`▾ ${t}`))
  expect(at.every(i => i >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
  // each row's name sits under its own heading, before the next one
  const under: Record<string, string[]> = {
    Work: ['Mode', 'Workers at once', 'Time per worker', 'Retries on failure', 'Symcc on'],
    'Checks before merging': ['Test sets', 'Time per test', 'Code without tests', 'Checker', 'Container'],
    Workers: ['Roles', 'Task types'],
    Scouts: ['Scout findings'],
    'Board and alerts': ['Alert', 'Open on start', 'Archive after'],
  }
  titles.forEach((t, i) => {
    const from = at[i]!
    const to = at[i + 1] ?? texts.length
    for (const name of under[t]!) {
      const k = texts.findIndex((x, j) => j > from && x.replace(/^[› ]+/, '').trimEnd() === name)
      expect(k).toBeGreaterThan(from)
      expect(k).toBeLessThan(to)
    }
  })
  // the ↑↓ stops are each heading then its rows, category after category
  const rows = titles.flatMap(t => [`group:${t}`, ...under[t]!.map(n => (n === 'Roles' ? 'settings-roles' : n === 'Task types' ? 'settings-kinds' : `setting:${SETTINGS.find(x => x.label === n)!.name}`))])
  const isStop = (k: string) => k.startsWith('group:') || k.startsWith('setting:') || k === 'settings-roles' || k === 'settings-kinds'
  const stops = (await ui.findAll({ type: 'Button' })).map(b => String(b.key ?? '')).filter(isStop)
  expect(stops).toEqual(rows)
  expect(arrowTarget(stops, 'setting:enabled', 1)).toBe('group:Checks before merging')
  expect(arrowTarget(stops, 'group:Checks before merging', 1)).toBe('setting:test_sets')
  expect(arrowTarget(stops, 'settings-kinds', 1)).toBe('group:Scouts')
  await ui.unmount()
})
