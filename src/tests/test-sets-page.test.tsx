// T-1361: the Test sets page of Settings, in Claude Code's board (the terminal, and VS Code's side panel): one line per set
// (name, when, commands), the board's sets and each project's under its name; add a set, change its name, when or commands,
// delete one (asked first), a bad value refused under its box, the limits, and the raw JSON box. The shared rows and checks are
// also tested alone (core/test-sets-page.ts). OpenCode's page is tested in src/hosts/opencode/tests/opencode-tui.spec.ts.
import { expect, type Engine } from 'claude-code/testing'
import { test } from './reset'
import { PANE, BOARD_VIEW, seedBoard } from './board-fixture'
import { ran, readText } from './fakes'
import type { On } from 'claude-code'
import {
  MAX_TEST_SETS, MAX_TEST_COMMANDS, testSetGroups, testSetIds, editTestSets, parseWhen, parseCommands, testSetsLayout, testSetLineText, testSetsInput, replaceTestSets, parseTestSetsRaw,
  type TestSet, testSetsRefusal, parseCommand, ALWAYS_WHEN,
} from '../engine/board'
import { mdLink, vsHref } from '../hosts/claude/ui/vscode'

const SITE: TestSet = { name: 'site', when: ['site/', 'docs/'], commands: ['sh tests/build-site.sh'] }
const ALL: TestSet = { name: 'all', commands: ['claude plugin test .', 'sh scripts/typecheck.sh'] }
const NODE: TestSet = { name: 'node', when: ['hosts/'], commands: ['sh tests/node.sh'] }

/** The board view with test sets, and a project with its own. */
const view = (extra: Record<string, unknown> = {}) => ({
  shape: 'view-1',
  value: { ...BOARD_VIEW.value, test_sets: [SITE, ALL], projects: { web: { path: '/p/web', test_sets: [NODE] }, api: { path: '/p/api' } }, ...extra },
})

/** A fake board.json: a save (a temp file, then mv over it) is kept, so the next read sees it. */
function boardFile(on: On, board: Record<string, unknown>) {
  const files: Record<string, string | null> = { '/board.json': JSON.stringify(board), '/board.lock': null }
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(`.symcc${f}`))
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
  return () => JSON.parse(files['/board.json']!) as Record<string, unknown> & { test_sets?: TestSet[]; projects?: Record<string, { test_sets?: TestSet[]; path?: string }> }
}

const BOARD = { tasks: [], mode: 'auto', test_sets: [SITE, ALL], projects: { web: { path: '/p/web', test_sets: [NODE] }, api: { path: '/p/api' } } }

/** The panel on Settings (every group open) with its Test sets page opened; the board's file is kept in memory. */
async function open($: Engine, on: On, surface: 'terminal' | 'vscode', board: Record<string, unknown> = BOARD, v = view()) {
  seedBoard(on, { view: v, tab: 'settings' })
  const saved = boardFile(on, board)
  const ui = await $.ui.mount({ ...PANE, surface })
  if (surface === 'terminal') {
    await ui.press({ key: 'group:Checks before merging' })
    await ui.press({ key: 'setting:test_sets' })
  } else await ui.press({ key: 'setting:test_sets', link: { href: vsHref('page', 'test_sets') } })
  return { ui, saved }
}

/** The text of every Text under the drawn page. */
async function pageText(ui: { drawn: () => Promise<unknown> }): Promise<string> {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (!n || typeof n !== 'object') return
    const x = n as { children?: unknown[]; props?: Record<string, unknown> }
    for (const c of x.children ?? []) typeof c === 'string' ? out.push(c) : walk(c)
    for (const p of ['label', 'placeholder', 'text', 'value'] as const) if (typeof x.props?.[p] === 'string') out.push(x.props[p] as string)
  }
  walk(await ui.drawn())
  return out.join('\n')
}

// ---------------- the shared helper alone ----------------

test('T-1361: the rows: the board first, then each project by name (a project with none still has its group); the count and the lines', () => {
  const g = testSetGroups(view().value as never)
  expect(g.map(x => [x.scope, x.title, x.rows.length])).toEqual([['', 'Board', 2], ['api', 'Project api', 0], ['web', 'Project web', 1]])
  expect(g[0]!.rows[0]).toEqual({ scope: '', index: 0, name: 'site', when: 'site/, docs/', commands: 'sh tests/build-site.sh' })
  // no "when" says always; several commands are joined
  expect(g[0]!.rows[1]).toEqual({ scope: '', index: 1, name: 'all', when: ALWAYS_WHEN, commands: 'claude plugin test . ; sh scripts/typecheck.sh' })
  // the lines the cursor goes over: each group's sets, then its "+ New test set"
  expect(testSetIds(g)).toEqual(['testset::0', 'testset::1', 'testset-new:', 'testset-new:api', 'testset:web:0', 'testset-new:web'])
  const layout = testSetsLayout(g.flatMap(x => x.rows), 100)
  expect(testSetLineText(layout, 'head')).toMatch(/^ {2}NAME +WHEN +COMMANDS$/)
  expect(testSetLineText(layout, g[0]!.rows[0]!, true)).toMatch(/^❯ site +site\/, docs\/ +sh tests\/build-site\.sh$/)
  // a narrow page keeps room for the commands
  const narrow = testSetsLayout(g.flatMap(x => x.rows), 40)
  expect(narrow.name + narrow.when + narrow.commands + 4 + 2).toBeLessThanOrEqual(40)
})

test('T-1361: the typed values: when is comma-separated ("always" or nothing: no patterns); commands are one per line, or comma-separated', () => {
  expect(parseWhen('site/, docs/')).toEqual(['site/', 'docs/'])
  expect(parseWhen('')).toEqual([])
  expect(parseWhen('always')).toEqual([])
  expect(parseCommands('sh a.sh\nsh b.sh')).toEqual(['sh a.sh', 'sh b.sh'])
  expect(parseCommands('sh a.sh, sh b.sh')).toEqual(['sh a.sh', 'sh b.sh'])
  expect(parseCommands('["a, b", "c"]')).toEqual(['a, b', 'c'])
})

test('T-1361: add, change each field and delete (the sets after each edit, as the settings tool tidies them)', () => {
  const add = editTestSets([SITE], { op: 'add', name: ' lint ', when: 'src/, tests/', commands: 'sh lint.sh\nsh lint2.sh' })
  expect(add).toEqual({ ok: true, sets: [SITE, { name: 'lint', when: ['src/', 'tests/'], commands: ['sh lint.sh', 'sh lint2.sh'] }], said: 'added test set lint' })
  // a set added with no when always runs
  const always = editTestSets([], { op: 'add', name: 'x', when: '', commands: 'sh x.sh' })
  expect(always.ok && always.sets).toEqual([{ name: 'x', commands: ['sh x.sh'] }])
  const name = editTestSets([SITE, ALL], { op: 'name', index: 1, value: 'everything' })
  expect(name.ok && name.sets[1]).toEqual({ ...ALL, name: 'everything' })
  const when = editTestSets([SITE, ALL], { op: 'when', index: 1, value: 'README.md' })
  expect(when.ok && when.sets[1]).toEqual({ ...ALL, when: ['README.md'] })
  // an empty when makes it always run again
  const cleared = editTestSets([SITE], { op: 'when', index: 0, value: '' })
  expect(cleared.ok && cleared.sets[0]).toEqual({ name: 'site', commands: ['sh tests/build-site.sh'] })
  const commands = editTestSets([SITE, ALL], { op: 'commands', index: 0, value: 'a\nb' })
  expect(commands.ok && commands.sets[0]).toEqual({ ...SITE, commands: ['a', 'b'] })
  const gone = editTestSets([SITE, ALL], { op: 'delete', index: 0 })
  expect(gone.ok && gone.sets).toEqual([ALL])
  // T-1399: a set that is not the one opened (its name) is refused, for a delete and for a change
  expect(editTestSets([ALL], { op: 'delete', index: 0, was: SITE.name })).toEqual({ ok: false, message: 'test set 1 changed meanwhile' })
  expect(editTestSets([ALL], { op: 'commands', index: 0, value: 'x', was: SITE.name })).toEqual({ ok: false, message: 'test set 1 changed meanwhile' })
  expect(editTestSets([SITE, ALL], { op: 'delete', index: 0, was: SITE.name }).ok).toBe(true)
  // the list it was given is not changed
  expect(SITE.commands).toEqual(['sh tests/build-site.sh'])
})

test('T-1361: a bad value is refused with its reason and the field; the limits are the settings tool\'s', () => {
  expect(editTestSets([], { op: 'add', name: '  ', when: '', commands: 'x' })).toEqual({ ok: false, message: 'a test set needs a name', field: 'name' })
  expect(editTestSets([], { op: 'add', name: 'x', when: '', commands: ' , ' })).toEqual({ ok: false, message: 'a test set needs at least one command', field: 'commands' })
  expect(editTestSets([SITE], { op: 'name', index: 0, value: '' })).toEqual({ ok: false, message: 'a test set needs a name', field: 'name' })
  expect(editTestSets([SITE], { op: 'commands', index: 0, value: '' })).toEqual({ ok: false, message: 'a test set needs at least one command', field: 'commands' })
  expect(editTestSets([SITE], { op: 'name', index: 4, value: 'x' })).toEqual({ ok: false, message: 'there is no test set 5' })
  const many = Array.from({ length: MAX_TEST_COMMANDS + 1 }, (_, i) => `c${i}`).join('\n')
  expect(editTestSets([SITE], { op: 'commands', index: 0, value: many })).toEqual({ ok: false, message: `a test set holds up to ${MAX_TEST_COMMANDS} commands (got ${MAX_TEST_COMMANDS + 1})`, field: 'commands' })
  const full = Array.from({ length: MAX_TEST_SETS }, (_, i) => ({ name: `s${i}`, commands: ['x'] }))
  const r = editTestSets(full, { op: 'add', name: 'one more', when: '', commands: 'x' })
  expect(r).toEqual({ ok: false, message: `up to ${MAX_TEST_SETS} test sets are kept (there are ${MAX_TEST_SETS} already): delete one first` })
  // exactly the limits are fine
  const exact = Array.from({ length: MAX_TEST_COMMANDS }, (_, i) => `c${i}`).join('\n')
  expect(editTestSets([SITE], { op: 'commands', index: 0, value: exact }).ok).toBe(true)
  expect(editTestSets(full.slice(1), { op: 'add', name: 'last', when: '', commands: 'x' }).ok).toBe(true)
})

test('T-1361: the JSON box: none or empty clears, a good list is kept, a bad one is refused with the tool\'s words; the save input names the project', () => {
  expect(parseTestSetsRaw('none')).toEqual({ ok: true, sets: [] })
  expect(parseTestSetsRaw('')).toEqual({ ok: true, sets: [] })
  expect(parseTestSetsRaw(JSON.stringify([SITE]))).toEqual({ ok: true, sets: [SITE] })
  const bad = parseTestSetsRaw('[{"commands": ["x"]}]')
  expect(bad.ok === false && bad.message).toContain('test_sets must be a list of {name')
  expect(bad.ok === false && bad.message).toContain('set 1 is wrong')
  expect(parseTestSetsRaw('nonsense').ok).toBe(false)
  expect(replaceTestSets('[{"name":"a","commands":["x"]}]')).toEqual({ ok: true, sets: [{ name: 'a', commands: ['x'] }], said: 'test sets changed' })
  expect(testSetsInput('', [SITE])).toEqual({ test_sets: [SITE] })
  expect(testSetsInput('web', [SITE])).toEqual({ project: 'web', test_sets: [SITE] })
  expect(testSetsRefusal([SITE])).toBe('')
})

test('T-1361: /settings project NAME test_sets JSON|none reads as one project\'s test sets', () => {
  expect(parseCommand('symcc-settings', `project web test_sets ${JSON.stringify([NODE])}`)).toEqual({ kind: 'set', setting: 'test_sets', input: { project: 'web', test_sets: [NODE] } })
  expect(parseCommand('symcc-settings', 'project web test_sets none')).toEqual({ kind: 'set', setting: 'test_sets', input: { project: 'web', test_sets: [] } })
  expect(parseCommand('symcc-settings', 'project web test_sets nonsense')?.kind).toBe('bad')
  expect(parseCommand('symcc-settings', 'project web')?.kind).toBe('bad')
})

// ---------------- the terminal page ----------------

test('T-1361: the Test sets row opens the page: a table, a line per set, then each project\'s group, and Back returns to Settings', async ($, on) => {
  const { ui } = await open($, on, 'terminal')
  expect((await ui.find({ key: 'testset::0' }))?.text).toMatch(/^❯ site +site\/, docs\/ +sh tests\/build-site\.sh$/)
  expect((await ui.find({ key: 'testset::1' }))?.text).toMatch(/^ +all +always +claude plugin test \. ; sh s…$/)
  expect((await ui.find({ key: 'testset:web:0' }))?.text).toMatch(/node +hosts\/ +sh tests\/node\.sh/)
  expect(await ui.find({ key: 'testset-new:' })).toBeDefined()
  expect(await ui.find({ key: 'testset-new:api' })).toBeDefined()
  expect(await ui.find({ key: 'testset-new:web' })).toBeDefined()
  const text = await pageText(ui)
  expect(text).toContain('3 test sets')
  expect(text).toContain('Project web')
  expect(text).toContain('Project api')
  expect(text).toMatch(/NAME +WHEN +COMMANDS/)
  await ui.press({ key: 'testsets-back' })
  expect(await ui.find({ key: 'setting:test_sets' })).toBeDefined()
  expect(await ui.find({ key: 'testset::0' })).toBeUndefined()
  await ui.unmount()
})

test('T-1361: a new set is added from its boxes; a bad value stays under its box with the reason and saves nothing', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testset-new:' })
  await ui.input({ key: 'testset-name', text: 'lint', kind: 'change' })
  await ui.input({ key: 'testset-when', text: 'src/, tests/', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  // the commands are still empty: refused under the Commands box
  expect(await pageText(ui)).toContain('a test set needs at least one command')
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.input({ key: 'testset-commands', text: 'sh lint.sh\nsh lint2.sh', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets).toEqual([SITE, ALL, { name: 'lint', when: ['src/', 'tests/'], commands: ['sh lint.sh', 'sh lint2.sh'] }])
  // the page is back at the table
  expect(await ui.find({ key: 'testset-save' })).toBeUndefined()
  await ui.unmount()
})

test('T-1361: Enter on a set opens its boxes; each of name, when and commands is changed and saved; an empty name is refused', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testset::0' })
  expect((await ui.find({ key: 'testset-name' }))?.props.value).toBe('site')
  expect((await ui.find({ key: 'testset-when' }))?.props.value).toBe('site/, docs/')
  expect((await ui.find({ key: 'testset-commands' }))?.props.value).toBe('sh tests/build-site.sh')
  await ui.input({ key: 'testset-name', text: '', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(await pageText(ui)).toContain('a test set needs a name')
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.input({ key: 'testset-name', text: 'website', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets).toEqual([{ ...SITE, name: 'website' }, ALL])
  await ui.press({ key: 'testset::0' })
  await ui.input({ key: 'testset-when', text: 'site/', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets).toEqual([{ name: 'website', when: ['site/'], commands: ['sh tests/build-site.sh'] }, ALL])
  await ui.press({ key: 'testset::1' })
  await ui.input({ key: 'testset-commands', text: 'a\nb', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets![1]).toEqual({ name: 'all', commands: ['a', 'b'] })
  await ui.unmount()
})

test('T-1361: the limits: too many commands in a set, and a full list of sets, are refused with their reason', async ($, on) => {
  const full = Array.from({ length: MAX_TEST_SETS }, (_, i) => ({ name: `s${i}`, commands: ['x'] }))
  const { ui, saved } = await open($, on, 'terminal', { ...BOARD, test_sets: full }, view({ test_sets: full }))
  await ui.press({ key: 'testset::0' })
  await ui.input({ key: 'testset-commands', text: Array.from({ length: MAX_TEST_COMMANDS + 1 }, (_, i) => `c${i}`).join('\n'), kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(await pageText(ui)).toContain(`a test set holds up to ${MAX_TEST_COMMANDS} commands (got ${MAX_TEST_COMMANDS + 1})`)
  expect(saved().test_sets).toEqual(full)
  await ui.press({ key: 'testset-cancel' })
  await ui.press({ key: `testset-new:` })
  await ui.input({ key: 'testset-name', text: 'one more', kind: 'change' })
  await ui.input({ key: 'testset-commands', text: 'x', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(await pageText(ui)).toContain(`up to ${MAX_TEST_SETS} test sets are kept`)
  expect(saved().test_sets).toEqual(full)
  await ui.unmount()
})

test('T-1361: Delete asks first: Cancel keeps the set, Yes deletes it', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testset::0' })
  await ui.press({ key: 'testset-delete' })
  expect(await pageText(ui)).toContain('Delete test set site?')
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.press({ key: 'testset-delete-cancel' })
  expect(await ui.find({ key: 'testset-delete-yes' })).toBeUndefined()
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.press({ key: 'testset-delete' })
  await ui.press({ key: 'testset-delete-yes' })
  expect(saved().test_sets).toEqual([ALL])
  await ui.unmount()
})

test('T-1361: a project\'s sets are on the same page under its name, and are added, changed and deleted for that project only', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  // add to api (which had none)
  await ui.press({ key: 'testset-new:api' })
  expect(await pageText(ui)).toContain('Project api')
  await ui.input({ key: 'testset-name', text: 'api-tests', kind: 'change' })
  await ui.input({ key: 'testset-commands', text: 'npm run api', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().projects!.api).toEqual({ path: '/p/api', test_sets: [{ name: 'api-tests', commands: ['npm run api'] }] })
  expect(saved().test_sets).toEqual([SITE, ALL])
  // change web's set
  await ui.press({ key: 'testset:web:0' })
  await ui.input({ key: 'testset-when', text: 'hosts/node/', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().projects!.web!.test_sets).toEqual([{ ...NODE, when: ['hosts/node/'] }])
  // delete web's set: the project keeps its path
  await ui.press({ key: 'testset:web:0' })
  await ui.press({ key: 'testset-delete' })
  await ui.press({ key: 'testset-delete-yes' })
  expect(saved().projects!.web).toEqual({ path: '/p/web' })
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.unmount()
})

test('T-1361: Edit as JSON is one extra choice: its box has the sets as JSON, a bad text is refused, none clears them', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testset-raw:' })
  expect((await ui.find({ key: 'testset-raw' }))?.props.value).toBe(JSON.stringify([SITE, ALL]))
  await ui.input({ key: 'testset-raw', text: '[{"commands": ["x"]}]', kind: 'change' })
  await ui.press({ key: 'testset-raw-save' })
  expect(await pageText(ui)).toContain('test_sets must be a list of {name')
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.input({ key: 'testset-raw', text: '[{"name": "one", "commands": ["x"]}]', kind: 'change' })
  await ui.press({ key: 'testset-raw-save' })
  expect(saved().test_sets).toEqual([{ name: 'one', commands: ['x'] }])
  await ui.press({ key: 'testset-raw:web' })
  await ui.input({ key: 'testset-raw', text: 'none', kind: 'change' })
  await ui.press({ key: 'testset-raw-save' })
  expect(saved().projects!.web).toEqual({ path: '/p/web' })
  await ui.unmount()
})

// ---------------- VS Code's page ----------------

test('T-1409: n and r use the cursor\'s project: on its + New or Edit as JSON line they open that project\'s page, on a board line the board\'s', async ($, on) => {
  on('ui.focus', { plugin: 'symcc' }, () => ({}))
  const { ui, saved } = await open($, on, 'terminal')
  const focus = (element: string) => $.ui.focus({ component: 'Pane', requestId: PANE.requestId, plugin: 'symcc', element, origin: { kind: 'person' } })
  // n on api's + New line: a new set for api, saved to api
  await focus('testset-new:api')
  await ui.press({ key: 'testset-new-key' })
  expect(await pageText(ui)).toContain('Project api')
  await ui.input({ key: 'testset-name', text: 'api-tests', kind: 'change' })
  await ui.input({ key: 'testset-commands', text: 'npm run api', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().projects!.api!.test_sets).toEqual([{ name: 'api-tests', commands: ['npm run api'] }])
  expect(saved().test_sets).toEqual([SITE, ALL])
  // r on api's Edit as JSON line: api's list
  await focus('testset-raw:api')
  await ui.press({ key: 'testset-raw-key' })
  expect(await pageText(ui)).toContain('Project api')
  expect((await ui.find({ key: 'testset-raw' }))?.props.value).toBe(JSON.stringify([{ name: 'api-tests', commands: ['npm run api'] }]))
  await ui.input({ key: 'testset-raw', text: '[{"name": "one", "commands": ["x"]}]', kind: 'change' })
  await ui.press({ key: 'testset-raw-save' })
  expect(saved().projects!.api!.test_sets).toEqual([{ name: 'one', commands: ['x'] }])
  expect(saved().test_sets).toEqual([SITE, ALL])
  // on a board line, and on the board's own Edit as JSON line, they go to the board
  await focus('testset::1')
  await ui.press({ key: 'testset-new-key' })
  expect(await pageText(ui)).toContain('Board')
  expect(await pageText(ui)).not.toContain('Project api')
  await ui.press({ key: 'testset-cancel' })
  await focus('testset-raw:')
  await ui.press({ key: 'testset-raw-key' })
  expect((await ui.find({ key: 'testset-raw' }))?.props.value).toBe(JSON.stringify([SITE, ALL]))
  await ui.unmount()
})

// ---------------- VS Code's page ----------------

test('T-1361: in VS Code the Test sets row is a link; the page lists a line per set, each project\'s group, and keeps no key hints', async ($, on) => {
  const { ui } = await open($, on, 'vscode')
  const text = await pageText(ui)
  expect(text).toContain('Test sets')
  expect(text).toContain('3 test sets')
  expect(text).toContain('Project web')
  expect(text).toContain('sh tests/build-site.sh')
  expect(text).toContain('claude plugin test . ; sh scripts/typecheck.sh')
  expect(text).toContain('always')
  expect(text).not.toContain('…')
  expect((await ui.find({ key: 'testset::0' }))?.props.pressableLinks).toEqual([vsHref('do', 'testset::0')])
  expect((await ui.find({ key: 'testset-new:web' }))?.props.text).toBe(mdLink('+ New test set', vsHref('do', 'testset-new:web/new:web')))
  await ui.unmount()
})

test('T-1361: in VS Code a set is added, its name, when and commands changed, a bad value refused under its box, and it is deleted after a question', async ($, on) => {
  const { ui, saved } = await open($, on, 'vscode')
  const follow = (key: string, id: string) => ui.press({ key, link: { href: vsHref('do', `${key}/${id}`) } })
  await follow('testset-new:', 'new:')
  await ui.input({ key: 'testset-name', text: 'lint', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(await pageText(ui)).toContain('a test set needs at least one command')
  await ui.input({ key: 'testset-commands', text: 'sh lint.sh, sh lint2.sh', kind: 'change' })
  await ui.input({ key: 'testset-when', text: 'src/', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets).toEqual([SITE, ALL, { name: 'lint', when: ['src/'], commands: ['sh lint.sh', 'sh lint2.sh'] }])
  // change each field of the first
  await ui.press({ key: 'testset::0', link: { href: vsHref('do', 'testset::0') } })
  await ui.input({ key: 'testset-name', text: 'website', kind: 'change' })
  await ui.input({ key: 'testset-when', text: '', kind: 'change' })
  await ui.input({ key: 'testset-commands', text: 'sh a.sh\nsh b.sh', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().test_sets![0]).toEqual({ name: 'website', commands: ['sh a.sh', 'sh b.sh'] })
  // delete asks first
  await ui.press({ key: 'testset::1', link: { href: vsHref('do', 'testset::1') } })
  await follow('testset-delete', 'delete')
  expect(await pageText(ui)).toContain('Delete test set all?')
  await follow('testset-delete-cancel', 'delete-cancel')
  expect(saved().test_sets!.length).toBe(3)
  await follow('testset-delete', 'delete')
  await ui.press({ key: 'testset-delete-yes' })
  expect(saved().test_sets!.map(s => s.name)).toEqual(['website', 'lint'])
  await ui.unmount()
})

test('T-1361: in VS Code the limits and a project\'s sets: too many commands refused; a project\'s set is added', async ($, on) => {
  const { ui, saved } = await open($, on, 'vscode')
  await ui.press({ key: 'testset:web:0', link: { href: vsHref('do', 'testset:web:0') } })
  await ui.input({ key: 'testset-commands', text: Array.from({ length: MAX_TEST_COMMANDS + 1 }, (_, i) => `c${i}`).join(', '), kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(await pageText(ui)).toContain(`up to ${MAX_TEST_COMMANDS} commands`)
  expect(saved().projects!.web!.test_sets).toEqual([NODE])
  await ui.press({ key: 'testset-cancel', link: { href: vsHref('do', 'testset-cancel/cancel') } })
  await ui.press({ key: 'testset-new:api', link: { href: vsHref('do', 'testset-new:api/new:api') } })
  await ui.input({ key: 'testset-name', text: 'api', kind: 'change' })
  await ui.input({ key: 'testset-commands', text: 'npm run api', kind: 'change' })
  await ui.press({ key: 'testset-save' })
  expect(saved().projects!.api!.test_sets).toEqual([{ name: 'api', commands: ['npm run api'] }])
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.unmount()
})

test('T-1361: in VS Code the JSON box saves the sets, and a bad text is refused', async ($, on) => {
  const { ui, saved } = await open($, on, 'vscode')
  await ui.press({ key: 'testset-raw:', link: { href: vsHref('do', 'testset-raw:/raw:') } })
  await ui.input({ key: 'testset-raw', text: 'oops' })
  expect(await pageText(ui)).toContain('test sets must be none or a JSON list')
  expect(saved().test_sets).toEqual([SITE, ALL])
  await ui.input({ key: 'testset-raw', text: '[{"name": "one", "commands": ["x"]}]' })
  expect(saved().test_sets).toEqual([{ name: 'one', commands: ['x'] }])
  await ui.unmount()
})

// ---------------- T-1372: follow-ups ----------------

test('T-1372: a new or renamed set with another set\'s name is refused; the same set keeping its name is fine', () => {
  expect(editTestSets([SITE, ALL], { op: 'add', name: ' site ', when: '', commands: 'x' })).toEqual({ ok: false, message: 'Two sets have the same name', field: 'name' })
  expect(editTestSets([SITE, ALL], { op: 'name', index: 1, value: 'site' })).toEqual({ ok: false, message: 'Two sets have the same name', field: 'name' })
  expect(editTestSets([SITE, ALL], { op: 'name', index: 1, value: 'all' }).ok).toBe(true)
  expect(editTestSets([SITE, ALL], { op: 'name', index: 1, value: 'other' }).ok).toBe(true)
})

test('T-1375: Edit as JSON refuses two sets with the same (trimmed) name, naming it; different names are fine', () => {
  const a = { name: 'site', commands: ['a'] }
  const text = (second: string) => JSON.stringify([a, { name: second, commands: ['b'] }])
  expect(replaceTestSets(text('site'))).toEqual({ ok: false, message: 'Two sets have the same name ("site")' })
  expect(replaceTestSets(text(' site '))).toEqual({ ok: false, message: 'Two sets have the same name ("site")' })
  expect(replaceTestSets(text('docs')).ok).toBe(true)
  expect(testSetsRefusal([a, { ...a }])).toBe('Nothing changed: Two sets have the same name ("site")')
})

test('T-1372: a saved set with no commands that is dropped is said in the result', () => {
  const empty: TestSet = { name: 'A', commands: [] }
  const r = editTestSets([empty, SITE], { op: 'name', index: 1, value: 'site2' })
  expect(r.ok && r.sets).toEqual([{ ...SITE, name: 'site2' }])
  expect(r.ok && r.said).toBe('test set site2: name changed (set A had no commands and was removed)')
  const raw = replaceTestSets(JSON.stringify([empty, SITE]))
  expect(raw.ok && raw.said).toBe('test sets changed (set A had no commands and was removed)')
})

test('T-1372: the terminal page draws ❯ only on the focused set line, none while Edit as JSON has the focus', async ($, on) => {
  const seen = { focused: undefined as string | undefined }
  on('ui.focus', { plugin: 'symcc' }, (_, e) => ((seen.focused = e.element), {}))
  const { ui } = await open($, on, 'terminal')
  const focus = (element: string) => $.ui.focus({ component: 'Pane', requestId: PANE.requestId, plugin: 'symcc', element, origin: { kind: 'person' } })
  const marked = async () => (await Promise.all(['testset::0', 'testset::1', 'testset-new:'].map(async k => [k, ((await ui.find({ key: k }))?.text ?? '').startsWith('❯')] as const))).filter(x => x[1]).map(x => x[0])
  expect(await marked()).toEqual(['testset::0'])
  await focus('testset::1')
  expect(await marked()).toEqual(['testset::1'])
  await focus('testset-raw:')
  expect(await marked()).toEqual([])
  await focus('testset::0')
  expect(await marked()).toEqual(['testset::0'])
  await focus('testset-raw:')
  expect(await marked()).toEqual([])
  await focus('testset-new:')
  expect(await marked()).toEqual(['testset-new:'])
  await ui.unmount()
})

test('T-1372: with no sets the terminal page starts its focus on + New test set', async ($, on) => {
  const { ui } = await open($, on, 'terminal', { ...BOARD, test_sets: [], projects: {} }, view({ test_sets: [], projects: {} }))
  const focused = (await ui.findAll({ type: 'Button' })).filter(b => b.props.autoFocus === true).map(b => String(b.key ?? ''))
  expect(focused).toEqual(['testset-new:'])
  await ui.unmount()
})
