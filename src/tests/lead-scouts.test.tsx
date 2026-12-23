import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { parseScout, safeScoutFile, resolveRel, SCOUT_FILE_NAME } from '../engine/board'
import { runScoutNow, setScoutPaused } from '../engine/app/scouts'
import { inProject } from './project'
import { ran, readText, entry } from './fakes'

/**
 * Fake scouts folder, scouts.json and board: `files` maps the end of a path to its text (null = no file).
 * fs.write and `rm -f` change `files`, so what the lead's scouts tool writes or deletes is seen by the next read.
 */
function setup(on: On, files: Record<string, string | null>) {
  const views: string[] = []
  /** every path written or deleted, wherever it is */
  const touched: string[] = []
  const key = (p: string) => p.slice(p.indexOf('/.symcc/') >= 0 && p.includes('/scouts/') ? p.indexOf('/.symcc/') : p.lastIndexOf('/'))
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : /\/scouts$/.test(e.path) ? { value: true } : next(e)))
  on('fs.list', (_, e, next) =>
    e.path.endsWith('/.symcc/scouts') ? { value: Object.keys(files).filter(f => f.startsWith('/.symcc/scouts/') && files[f] !== null).map(f => entry(f.slice('/.symcc/scouts/'.length))) } : next(e),
  )
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => {
    if (!e.path.endsWith('.tmp') && !/\/(scouts\.json|board\.json|board\.lock)$/.test(e.path)) touched.push(e.path)
    if (e.path.includes('/.symcc/scouts/')) files[key(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('state.set', (_, e, next) => {
    if (e.key === 'view') views.push(JSON.stringify((e as { value?: unknown }).value))
    return next(e)
  })
  on('ui.status', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    if (argv[0] === 'rm') {
      const p = argv[argv.length - 1]!
      touched.push(p)
      if (p.includes('/.symcc/scouts/')) files[key(p)] = null
    }
    return { value: ran() }
  })
  // the project folder (tool calls need it, see findRoot)
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return { views, touched }
}

const call = async ($: { tool: { call(a: never): Promise<unknown> } }, args: Record<string, unknown>) => {
  const r = (await $.tool.call({ tool: 'mcp__symcc__scouts', ...args } as never)) as { result?: string } | string
  return String(typeof r === 'string' ? r : r?.result ?? '')
}
const base = () => ({ '/.symcc/scouts/bugs.md': '---\nevery_minutes: 30\n---\nLook for crashes.\n', '/scouts.json': null, '/board.json': JSON.stringify({ tasks: [] }), '/board.lock': null }) as Record<string, string | null>
const lastView = (views: string[]) => views[views.length - 1] ?? ''

test('scouts add writes a valid scout file, the board shows it, and list shows it in plain words', async ($, on) => {
  const files = base()
  const { views } = setup(on, files)
  const out = await call($, { action: 'add', name: 'docs-check', every_minutes: 2880, model: 'sonnet', prompt: 'Check the docs match the code.' })
  expect(out).toContain('added scout docs-check')
  const def = parseScout('docs-check', files['/.symcc/scouts/docs-check.md'] ?? '')
  expect(def).toMatchObject({ every_minutes: 2880, model: 'sonnet', prompt: 'Check the docs match the code.' })
  expect(lastView(views)).toContain('"name":"docs-check"')
  const list = await call($, {})
  expect(list).toContain('docs-check: every 2 days')
  expect(list).toContain('bugs: every 30 min')
  expect(list).toContain('not paused')
  expect(list).toContain('last run: never')
  const one = await call($, { action: 'list', name: 'docs-check' })
  expect(one).toContain('prompt:\nCheck the docs match the code.')
  // a taken name is refused
  expect(await call($, { action: 'add', name: 'bugs', every_minutes: 5, prompt: 'x' })).toContain('already exists')
})

test('T-862: the scouts tool shows and changes a scout\'s findings choice', async ($, on) => {
  const files = base()
  setup(on, files)
  expect(await call($, {})).toContain('findings: default (the board setting)')
  expect(await call($, { action: 'edit', name: 'bugs', findings: 'backlog' })).toContain('findings → backlog')
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: backlog')
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ findings: 'backlog', every_minutes: 30 })
  expect(await call($, {})).toContain('findings: backlog (own choice)')
  expect(await call($, { action: 'edit', name: 'bugs', findings: 'maybe' })).toContain('findings must be')
  expect(await call($, { action: 'edit', name: 'bugs', findings: 'default' })).toContain('saved scout bugs')
  expect(files['/.symcc/scouts/bugs.md']).not.toContain('findings:')
  expect(await call($, { action: 'add', name: 'docs', every_minutes: 5, findings: 'auto', prompt: 'Look.' })).toContain('findings → auto')
})

/** The board panel on the Scouts tab with scout bugs open (T-912). */
function scoutPageState(on: On, findings?: string) {
  const seed: Record<string, unknown> = {
    tab: 'scouts',
    scout: 'bugs',
    view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [{ name: 'bugs', every_minutes: 30, last_run: null, running: false, prompt: 'Look for crashes.', ...(findings ? { findings } : {}) }], mode: 'auto' } },
  }
  // the page stays on scout bugs (its file is what the tests check)
  on('state.get', (_, e, next) => (e.key in seed ? { value: { value: seed[e.key], version: 1 } } : next(e)))
  on('ui.toast', () => ({ value: undefined }))
}
const PANE = { plugin: 'symcc', component: 'Pane', requestId: 'symcc-panel', surface: 'terminal', props: { title: 'symcc board', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const

test('T-912: f on a scout\'s page moves its findings choice on and saves it in its file: default → auto → backlog → default', async ($, on) => {
  const files = base()
  setup(on, files)
  scoutPageState(on)
  const ui = await $.ui.mount(PANE as never)
  expect((await ui.find({ key: 'scout-findings' }))?.props.hotkey).toBe('f')
  await ui.press({ key: 'scout-findings' })
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: auto')
  await ui.press({ key: 'scout-findings' })
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: backlog')
  await ui.press({ key: 'scout-findings' })
  expect(files['/.symcc/scouts/bugs.md']).not.toContain('findings:')
  // the rest of the file is kept
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 30, prompt: 'Look for crashes.' })
  await ui.unmount()
})

test('T-912: the scout edit page\'s findings pick list saves the picked choice (and board default removes it)', async ($, on) => {
  const files = base()
  setup(on, files)
  scoutPageState(on)
  const ui = await $.ui.mount(PANE as never)
  await ui.press({ key: 'scout-edit' })
  await ui.press({ key: 'scout-findings:backlog' })
  await ui.press({ key: 'scout-save' })
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: backlog')
  await ui.unmount()
})

test('T-912: on the scout edit page, board default in the findings pick list takes the choice out of the file', async ($, on) => {
  const files = { ...base(), '/.symcc/scouts/bugs.md': '---\nevery_minutes: 30\nfindings: backlog\n---\nLook for crashes.\n' }
  setup(on, files)
  scoutPageState(on, 'backlog')
  const ui = await $.ui.mount(PANE as never)
  await ui.press({ key: 'scout-edit' })
  expect((await ui.find({ key: 'scout-findings:backlog' }))?.text).toContain('●')
  await ui.press({ key: 'scout-findings:default' })
  await ui.press({ key: 'scout-save' })
  expect(files['/.symcc/scouts/bugs.md']).not.toContain('findings:')
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 30, prompt: 'Look for crashes.' })
  await ui.unmount()
})


test('T-912: in VS Code a scout\'s page shows its Findings line, and its Change link moves the choice on in the file', async ($, on) => {
  const files = base()
  setup(on, files)
  scoutPageState(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' } as never)
  expect(await ui.find({ type: 'Text', text: 'Findings: board default: follows the board setting (now auto)' })).toBeDefined()
  const link = await ui.find({ key: 'scout-findings' })
  const href = (link?.props.pressableLinks as string[] | undefined)?.[0] ?? ''
  expect(href).toContain('scout-findings')
  await ui.press({ key: 'scout-findings', link: { href } } as never)
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: auto')
  await ui.press({ key: 'scout-findings', link: { href } } as never)
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: backlog')
  await ui.press({ key: 'scout-findings', link: { href } } as never)
  expect(files['/.symcc/scouts/bugs.md']).not.toContain('findings:')
  await ui.unmount()
})

for (const [findings, line] of [
  ['auto', 'Findings: auto: the lead decides; bugs usually go to todo'],
  ['backlog', 'Findings: backlog: every task from this scout waits in the backlog'],
] as const)
  test(`T-912: in VS Code a scout set to ${findings} says so on its page`, async ($, on) => {
    setup(on, base())
    scoutPageState(on, findings)
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' } as never)
    expect(await ui.find({ type: 'Text', text: line })).toBeDefined()
    await ui.unmount()
  })

test('T-912: in VS Code the scout edit page has a Findings pick list of the three choices, and a pick is saved', async ($, on) => {
  const files = base()
  setup(on, files)
  scoutPageState(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' } as never)
  await ui.press({ key: 'scout-edit' })
  const pick = await ui.find({ key: 'scout-findings' })
  expect(pick?.type).toBe('Select')
  expect((pick?.props.options as { value: string }[]).map(o => o.value)).toEqual(['default', 'auto', 'backlog'])
  expect(pick?.props.value).toBe('default')
  await ui.select({ key: 'scout-findings', value: 'auto' })
  await ui.press({ key: 'scout-save' })
  expect(files['/.symcc/scouts/bugs.md']).toContain('findings: auto')
  await ui.unmount()
})

test('scouts add refuses a bad name and writes nothing', async ($, on) => {
  const files = base()
  setup(on, files)
  for (const bad of ['Docs', 'docs_check', '../x', 'a b', ''])
    expect(await call($, { action: 'add', name: bad, every_minutes: 0, prompt: 'Look.' })).toMatch(/not a valid scout name|give the scout a name/)
  expect(Object.keys(files).filter(f => f.startsWith('/.symcc/scouts/'))).toEqual(['/.symcc/scouts/bugs.md'])
})

test('scouts edit changes what it is given and keeps the rest; on demand reads "on demand"', async ($, on) => {
  const files = base()
  setup(on, files)
  expect(await call($, { action: 'edit', name: 'bugs', every_minutes: 0 })).toContain('saved scout bugs')
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 0, prompt: 'Look for crashes.' })
  expect(await call($, {})).toContain('bugs: on demand')
  await call($, { action: 'edit', name: 'bugs', prompt: 'Look for hangs.' })
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 0, prompt: 'Look for hangs.' })
  expect(await call($, { action: 'edit', name: 'nope', prompt: 'x' })).toContain('no scout named nope')
  expect(await call($, { action: 'edit', name: 'bugs', every_minutes: -5 })).toContain('whole number')
})

test('scouts remove deletes the file and takes it off the board', async ($, on) => {
  const files = base()
  const { views } = setup(on, files)
  expect(await call($, {})).toContain('bugs: every 30 min')
  expect(await call($, { action: 'remove', name: 'bugs' })).toContain('removed scout bugs')
  expect(files['/.symcc/scouts/bugs.md']).toBeNull()
  expect(lastView(views)).not.toContain('"name":"bugs"')
  expect(await call($, {})).toContain('no scouts yet')
})

test('scouts run is not refused for a paused scout; pause and resume are for the owner only', async ($, on) => {
  const files = { ...base(), '/scouts.json': JSON.stringify({ scouts: { bugs: { last_run: null, paused: true } } }) }
  setup(on, files)
  // a pause only stops the timer: run goes on to the other checks (this session doesn't drive the board)
  const run = await call($, { action: 'run', name: 'bugs' })
  expect(run).not.toContain('paused')
  expect(run).toBe('scout bugs: run was not sent: nothing drives this board (no window drives it now), so nothing was asked; run /symcc-drive here and ask again.')
  expect(await call($, {})).toContain('bugs: every 30 min · paused')
  expect(await call($, { action: 'pause', name: 'bugs' })).toBe('only the owner pauses or resumes scouts')
  expect(await call($, { action: 'resume', name: 'bugs' })).toBe('only the owner pauses or resumes scouts')
})

test('scouts edit, remove, run and list refuse a name that could reach outside the scouts folder', async ($, on) => {
  const readme = '# the project\n'
  const files: Record<string, string | null> = { ...base(), '/README.md': readme, '/x.md': 'outside\n' }
  const { touched } = setup(on, files)
  for (const bad of ['../x', '../../README', 'a/b', '..', '../../.symcc/scouts/bugs', '/etc/passwd', 'a\\b', '.'])
    for (const action of ['edit', 'remove', 'run', 'list']) {
      const out = await call($, { action, name: bad, every_minutes: 5, prompt: 'Overwrite.' })
      expect(out).toContain('not a valid scout name')
    }
  expect(files['/README.md']).toBe(readme)
  expect(files['/x.md']).toBe('outside\n')
  expect(files['/.symcc/scouts/bugs.md']).toContain('Look for crashes.')
  expect(touched).toEqual([])
  // valid names still work
  expect(await call($, { action: 'list', name: 'bugs' })).toContain('Look for crashes.')
  expect(await call($, { action: 'edit', name: 'bugs', prompt: 'Look for hangs.' })).toContain('saved scout bugs')
  expect(await call($, { action: 'remove', name: 'bugs' })).toContain('removed scout bugs')
  expect(touched.every(p => p.includes('/.symcc/scouts/bugs.md'))).toBe(true)
  expect(touched.length).toBe(2)
  expect(files['/README.md']).toBe(readme)
})

test('the scout file path is refused unless it is directly inside the scouts folder', () => {
  expect(safeScoutFile('bugs')).toBe('.symcc/scouts/bugs.md')
  expect(safeScoutFile('My_Scout-2')).toBe('.symcc/scouts/My_Scout-2.md')
  for (const bad of ['../x', '../../README', 'a/b', '..', '.', '', 'a\\b', '/etc/passwd', 'a b', 'x'.repeat(65)]) expect(safeScoutFile(bad)).toBeNull()
  expect(resolveRel('.symcc/scouts/../../README.md')).toBe('README.md')
  expect(resolveRel('a\\..\\..\\b')).toBe('../b')
})

test("the owner's /symcc-scout refuses a name that is not a scout name", async ($, on) => {
  setup(on, base())
  expect(await runScoutNow($ as never, '../../README')).toContain('is not a scout name')
  expect(await setScoutPaused($ as never, 'a/b', true)).toContain('is not a scout name')
})

test('a scout made in the panel with any allowed name ("My_Scout") can be listed, run, edited and removed by the lead', async ($, on) => {
  const files = { ...base(), '/.symcc/scouts/My_Scout.md': '---\nevery_minutes: 0\n---\nLook for slow tests.\n' }
  setup(on, files)
  expect(await call($, {})).toContain('My_Scout: on demand')
  expect(await call($, { action: 'list', name: 'My_Scout' })).toContain('Look for slow tests.')
  const ran = await call($, { action: 'run', name: 'My_Scout' })
  expect(ran).not.toMatch(/not a valid scout name|no scout named/)
  expect(await call($, { action: 'edit', name: 'My_Scout', prompt: 'Look for flaky tests.' })).toContain('saved scout My_Scout')
  expect(parseScout('My_Scout', files['/.symcc/scouts/My_Scout.md']!)).toMatchObject({ every_minutes: 0, prompt: 'Look for flaky tests.' })
  expect(await call($, { action: 'remove', name: 'My_Scout' })).toContain('removed scout My_Scout')
  expect(files['/.symcc/scouts/My_Scout.md']).toBeNull()
  // the lead still adds only lowercase-and-dashes names
  expect(await call($, { action: 'add', name: 'My_Scout', every_minutes: 0, prompt: 'Look.' })).toContain('not a valid scout name')
})

test('a dotted scout file ("deps.v2.md") works everywhere: lead tool, and the same name rule as /symcc-scout and the panel', async ($, on) => {
  const files = { ...base(), '/.symcc/scouts/deps.v2.md': '---\nevery_minutes: 0\n---\nCheck the deps.\n' }
  setup(on, files)
  expect(safeScoutFile('deps.v2')).toBe('.symcc/scouts/deps.v2.md')
  expect(await call($, { action: 'list', name: 'deps.v2' })).toContain('Check the deps.')
  expect(await call($, { action: 'run', name: 'deps.v2' })).not.toMatch(/not a valid scout name|no scout named/)
  // /symcc-scout run, pause and resume and the panel editor all check names with SCOUT_FILE_NAME
  expect(SCOUT_FILE_NAME.test('deps.v2')).toBe(true)
  expect(await call($, { action: 'edit', name: 'deps.v2', prompt: 'Check the deps again.' })).toContain('saved scout deps.v2')
  expect(files['/.symcc/scouts/deps.v2.md']).toContain('Check the deps again.')
  expect(await call($, { action: 'remove', name: 'deps.v2' })).toContain('removed scout deps.v2')
  expect(files['/.symcc/scouts/deps.v2.md']).toBeNull()
  // dots never make "." or ".." or a path
  for (const bad of ['.', '..', '../x', 'a/../b', '..\\x']) expect(safeScoutFile(bad)).toBeNull()
  for (const bad of ['.', '..', 'a/b', 'a b']) expect(SCOUT_FILE_NAME.test(bad)).toBe(false)
  expect(await runScoutNow($ as never, '..')).toContain('is not a scout name')
  expect(await setScoutPaused($ as never, '..', true)).toContain('is not a scout name')
})

/** T-1219: the scout page on a board with projects api and web; `named` = what the scout's file says. */
function projectsBoard(named?: string) {
  const files: Record<string, string | null> = { ...base(), '/board.json': JSON.stringify({ tasks: [], projects: { api: { path: '/code/api' }, web: { path: '/code/web' } } }) }
  if (named !== undefined) files['/.symcc/scouts/bugs.md'] = `---\nevery_minutes: 30\nmodel: sonnet\nprojects: ${named}\n---\nLook for crashes.\n`
  return files
}
function projectsState(on: On, withProjects: boolean, named?: string[]) {
  const seed: Record<string, unknown> = {
    tab: 'scouts',
    scout: 'bugs',
    view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [{ name: 'bugs', every_minutes: 30, last_run: null, running: false, prompt: 'Look for crashes.', ...(named ? { projects: named } : {}) }], mode: 'auto', ...(withProjects ? { projects: { api: {}, web: {} } } : {}) } },
  }
  on('state.get', (_, e, next) => (e.key in seed ? { value: { value: seed[e.key], version: 1 } } : next(e)))
  on('ui.toast', () => ({ value: undefined }))
}

for (const surface of ['terminal', 'vscode'] as const)
  for (const withProjects of [true, false])
    test(`T-1219, T-1826: ${surface} scout edit page has a Projects box only on a board with projects (${withProjects ? 'board with projects' : 'no projects'})`, async ($, on) => {
      setup(on, withProjects ? projectsBoard() : base())
      projectsState(on, withProjects)
      const ui = await $.ui.mount({ ...PANE, surface } as never)
      await ui.press({ key: 'scout-edit' })
      if (withProjects) {
        expect(await ui.find({ key: 'scout-projects' })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: 'empty: every project' })).toBeDefined()
      } else expect(await ui.find({ key: 'scout-projects' })).toBeUndefined()
      if (surface === 'terminal') expect((await ui.findAll({ type: 'Text', text: /^▍/ })).map(x => x.text)).toEqual(withProjects ? ['▍How often', '▍Cron', '▍Model', '▍Findings', '▍Projects', '▍Instructions', '▍Summary'] : ['▍How often', '▍Cron', '▍Model', '▍Findings', '▍Instructions', '▍Summary'])
      await ui.unmount()
    })

/** T-1826: opens scout bugs' edit page on `surface`, types `cron` in the Cron box and saves. */
async function saveCron($: { ui: { mount: (p: never) => Promise<any> } }, on: On, surface: 'terminal' | 'vscode', cron: string, file = '---\nevery_minutes: 30\nmodel: sonnet\n---\nLook for crashes.\n') {
  const files = { ...base(), '/.symcc/scouts/bugs.md': file }
  setup(on, files)
  projectsState(on, false)
  const ui = await $.ui.mount({ ...PANE, surface } as never)
  await ui.press({ key: 'scout-edit' })
  await ui.input({ key: 'scout-cron', text: cron })
  await ui.press({ key: 'scout-save' })
  return { files, ui }
}

for (const surface of ['terminal', 'vscode'] as const) {
  test(`T-1826: ${surface} scout edit page: Cron 0 9 * * 1-5 is saved to the file and the scout runs weekdays at 9:00`, async ($, on) => {
    const { files, ui } = await saveCron($, on, surface, '0 9 * * 1-5')
    expect(files['/.symcc/scouts/bugs.md']).toContain('cron: 0 9 * * 1-5')
    expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 30, model: 'sonnet', cron: '0 9 * * 1-5' })
    expect(await call($, {})).toContain('bugs: weekdays at 9:00')
    await ui.unmount()
  })

  test(`T-1826: ${surface} scout edit page: the Cron box shows the file's cron, and none removes it`, async ($, on) => {
    const files = { ...base(), '/.symcc/scouts/bugs.md': '---\nevery_minutes: 30\ncron: 0 9 * * 1-5\n---\nLook for crashes.\n' }
    setup(on, files)
    projectsState(on, false)
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    await ui.press({ key: 'scout-edit' })
    expect((await ui.find({ key: 'scout-cron' }))?.props.value).toBe('0 9 * * 1-5')
    await ui.input({ key: 'scout-cron', text: 'none' })
    await ui.press({ key: 'scout-save' })
    expect(files['/.symcc/scouts/bugs.md']).not.toContain('cron:')
    expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)?.cron).toBeUndefined()
    await ui.unmount()
  })

  test(`T-1830: ${surface} scout edit page: None in the Model box clears the model`, async ($, on) => {
    const files = { ...base(), '/.symcc/scouts/bugs.md': '---\nevery_minutes: 30\nmodel: sonnet\n---\nLook for crashes.\n' }
    setup(on, files)
    projectsState(on, false)
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    await ui.press({ key: 'scout-edit' })
    await ui.input({ key: 'scout-model', text: 'None' })
    await ui.press({ key: 'scout-save' })
    expect(files['/.symcc/scouts/bugs.md']).not.toContain('model:')
    expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)?.model).toBeUndefined()
    await ui.unmount()
  })

  for (const bad of ['0 9 *', '0 0 31 2 *'])
    test(`T-1826: ${surface} scout edit page: a bad cron (${bad}) is refused with the lead's scouts tool's words, the file unchanged`, async ($, on) => {
      const before = '---\nevery_minutes: 30\nmodel: sonnet\n---\nLook for crashes.\n'
      const { files, ui } = await saveCron($, on, surface, bad, before)
      expect(files['/.symcc/scouts/bugs.md']).toBe(before)
      const said = await call($, { action: 'edit', name: 'bugs', cron: bad })
      expect(said).toMatch(/^cron /)
      expect(await ui.find({ type: 'Text', text: said })).toBeDefined()
      expect(files['/.symcc/scouts/bugs.md']).toBe(before)
      await ui.unmount()
    })
}

/** Opens scout bugs' edit page on a board with projects api and web (its file names `named`), types `text` in the Projects box and saves. */
async function saveProjects($: { ui: { mount: (p: never) => Promise<any> } }, on: On, named: string, text: string) {
  const files = projectsBoard(named)
  setup(on, files)
  projectsState(on, true, [named])
  const ui = await $.ui.mount(PANE as never)
  await ui.press({ key: 'scout-edit' })
  await ui.input({ key: 'scout-projects', text })
  await ui.press({ key: 'scout-save' })
  return { files, ui }
}

test('T-1219: saving api writes projects: api and keeps the other keys', async ($, on) => {
  const { files, ui } = await saveProjects($, on, 'web', 'api')
  expect(files['/.symcc/scouts/bugs.md']).toContain('projects: api')
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 30, model: 'sonnet', projects: ['api'] })
  await ui.unmount()
})

test('T-1219: an unknown project name is refused with the scouts tool reason and the file is unchanged', async ($, on) => {
  const before = projectsBoard('web')['/.symcc/scouts/bugs.md']
  const { files, ui } = await saveProjects($, on, 'web', 'api, nope')
  expect(await ui.find({ type: 'Text', text: "unknown project \"nope\": the board's projects are api, web" })).toBeDefined()
  expect(files['/.symcc/scouts/bugs.md']).toBe(before)
  await ui.unmount()
})

test('T-1219: saving the Projects box empty removes the projects line', async ($, on) => {
  const { files, ui } = await saveProjects($, on, 'web', '')
  expect(files['/.symcc/scouts/bugs.md']).not.toContain('projects:')
  expect(parseScout('bugs', files['/.symcc/scouts/bugs.md']!)).toMatchObject({ every_minutes: 30, model: 'sonnet' })
  await ui.unmount()
})

for (const surface of ['terminal', 'vscode'] as const)
  for (const [name, withProjects, named, line] of [
    ['names projects', true, ['api', 'web'], 'Projects: api, web'],
    ['names none on a board with projects', true, undefined, 'Projects: every project'],
    ['names none on a board without projects', false, undefined, "Projects: this board's repo"],
  ] as const)
    test(`T-1219: ${surface} scout page shows "${line}" for a scout that ${name}`, async ($, on) => {
      setup(on, base())
      projectsState(on, withProjects, named ? [...named] : undefined)
      const ui = await $.ui.mount({ ...PANE, surface } as never)
      expect(await ui.find({ type: 'Text', text: line })).toBeDefined()
      await ui.unmount()
    })
