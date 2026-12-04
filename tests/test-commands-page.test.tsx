// T-1391: the Test commands page of Settings, in Claude Code's board (the terminal, and VS Code's side panel): one numbered line per
// command (plain text, no JSON quotes or escapes), the board's commands and each project's under its name; add a command, change
// one, delete one (asked first), an empty command and a 6th one refused with the shared words, and the "Edit as list" box. The
// shared rows and checks are also tested alone (core/test-commands-page.ts). OpenCode's page is tested in
// hooks/opencode/tests/opencode-tui.spec.ts.
import { expect, type Engine } from 'claude-code/testing'
import { test } from './reset'
import { PANE, BOARD_VIEW, seedBoard } from './board-fixture'
import { ran, readText } from './fakes'
import type { On } from 'claude-code'
import {
  MAX_TEST_COMMANDS, testCommandGroups, editTestCommands, testCommandsLayout, testCommandLineText, testCommandsInput, replaceTestCommands, parseCommand, parseTestCommandId, testCommandId, newTestCommandId,
  EMPTY_TEST_COMMAND_TEXT, ONE_LINE_TEST_COMMAND_TEXT, tooManyTestCommandsText, testCommandsRowFull,
} from '../hooks/board'
import { mdLink, vsHref } from '../hooks/claude/ui/vscode'

const THREE = ['claude plugin test .', 'sh scripts/typecheck.sh', 'PYTHONPATH=core python -m pytest core/tests -q --basetemp "$(mktemp -d)"']

/** The board view with test commands, and projects: web has its own, api has none. */
const view = (extra: Record<string, unknown> = {}) => ({
  shape: 'view-1',
  value: { ...BOARD_VIEW.value, test_commands: THREE, projects: { web: { path: '/p/web', test_commands: ['npm run web'] }, api: { path: '/p/api' } }, ...extra },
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
  const read = () => JSON.parse(files['/board.json']!) as Record<string, unknown> & { test_commands?: string[]; projects?: Record<string, { test_commands?: string[]; path?: string }> }
  /** Another edit of the board's commands, made while a page is open (the settings tool, another window). */
  read.setCommands = (commands: string[]) => void (files['/board.json'] = JSON.stringify({ ...read(), test_commands: commands }))
  return read
}

const BOARD = { tasks: [], mode: 'auto', test_commands: THREE, projects: { web: { path: '/p/web', test_commands: ['npm run web'] }, api: { path: '/p/api' } } }

/** The panel on Settings (every group open) with its Test commands page opened; the board's file is kept in memory. */
async function open($: Engine, on: On, surface: 'terminal' | 'vscode', board: Record<string, unknown> = BOARD, v = view()) {
  seedBoard(on, { view: v, tab: 'settings' })
  const saved = boardFile(on, board)
  const ui = await $.ui.mount({ ...PANE, surface })
  if (surface === 'terminal') {
    await ui.press({ key: 'group:Checks before merging' })
    await ui.press({ key: 'setting:test_commands' })
  } else await ui.press({ key: 'setting:test_commands', link: { href: vsHref('page', 'test_commands') } })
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

test('T-1391: the rows: the board first, then each project by name (a project with none still has its group); numbered plain lines, never JSON', () => {
  const g = testCommandGroups(view().value as never)
  expect(g.map(x => [x.scope, x.title, x.rows.length])).toEqual([['', 'Board', 3], ['api', 'Project api', 0], ['web', 'Project web', 1]])
  expect(g[0]!.rows[0]).toEqual({ scope: '', index: 0, number: '1.', command: 'claude plugin test .' })
  expect(g[0]!.rows[2]!.command).toBe(THREE[2])
  const layout = testCommandsLayout(g.flatMap(x => x.rows), 100)
  expect(testCommandLineText(layout, 'head')).toMatch(/^ {2}# +COMMAND$/)
  expect(testCommandLineText(layout, g[0]!.rows[0]!, true)).toBe('❯ 1.  claude plugin test .')
  expect(testCommandLineText(layout, g[2]!.rows[0]!)).toBe('  1.  npm run web')
  // one command, three commands: no JSON marks anywhere
  for (const list of [[THREE[0]!], THREE]) {
    const rows = testCommandGroups({ test_commands: list }).flatMap(x => x.rows)
    const text = rows.map(r => testCommandLineText(testCommandsLayout(rows, 100), r)).join('\n')
    expect(text).not.toContain('["')
    expect(text).not.toContain('\\"')
    expect(rows.map(r => r.number)).toEqual(list.map((_, i) => `${i + 1}.`))
  }
  // a narrow page cuts a long command with …, the full text stays in the row
  const narrow = testCommandsLayout(g.flatMap(x => x.rows), 40)
  expect(testCommandLineText(narrow, g[0]!.rows[2]!).length).toBeLessThanOrEqual(40)
  expect(testCommandLineText(narrow, g[0]!.rows[2]!)).toContain('…')
  expect(g[0]!.rows[2]!.command).toBe(THREE[2])
  expect(parseTestCommandId(testCommandId('web', 2))).toEqual({ scope: 'web', index: 2 })
  expect(parseTestCommandId(newTestCommandId('web'))).toEqual({ scope: 'web', index: -1 })
  expect(parseTestCommandId('testset:web:2')).toBe(null)
})

test('T-1391: add, change and delete (the commands after each edit); an empty command and a 6th one are refused with the shared words', () => {
  expect(editTestCommands(['a'], { op: 'add', command: ' b ' })).toEqual({ ok: true, commands: ['a', 'b'], said: 'added test command 2' })
  expect(editTestCommands(['a', 'b'], { op: 'change', index: 1, command: 'cd web && npm test' })).toEqual({ ok: true, commands: ['a', 'cd web && npm test'], said: 'test command 2 changed' })
  expect(editTestCommands(['a', 'b'], { op: 'delete', index: 0 })).toEqual({ ok: true, commands: ['b'], said: 'deleted test command 1' })
  expect(editTestCommands(['a'], { op: 'delete', index: 0 })).toMatchObject({ ok: true, commands: [] })
  expect(editTestCommands(['a'], { op: 'add', command: '  ' })).toEqual({ ok: false, message: EMPTY_TEST_COMMAND_TEXT })
  expect(editTestCommands(['a'], { op: 'change', index: 0, command: '' })).toEqual({ ok: false, message: EMPTY_TEST_COMMAND_TEXT })
  expect(editTestCommands(['a'], { op: 'change', index: 3, command: 'x' })).toEqual({ ok: false, message: 'there is no test command 4' })
  const five = Array.from({ length: MAX_TEST_COMMANDS }, (_, i) => `c${i}`)
  expect(editTestCommands(five, { op: 'add', command: 'sixth' })).toEqual({ ok: false, message: `up to ${MAX_TEST_COMMANDS} test commands are kept (there are ${MAX_TEST_COMMANDS} already): delete one first` })
  expect(editTestCommands(five.slice(1), { op: 'add', command: 'fifth' }).ok).toBe(true)
  // the list it was given is not changed
  expect(five.length).toBe(MAX_TEST_COMMANDS)
})

test('T-1391: Edit as list: a JSON list, one line or none; a broken list or more than the limit is refused; the save goes the settings way', () => {
  expect(replaceTestCommands('["npm test", "npm run lint"]')).toEqual({ ok: true, commands: ['npm test', 'npm run lint'], said: 'test commands changed' })
  expect(replaceTestCommands('cd web && npm test')).toMatchObject({ ok: true, commands: ['cd web && npm test'] })
  expect(replaceTestCommands('none')).toMatchObject({ ok: true, commands: [] })
  expect(replaceTestCommands('')).toMatchObject({ ok: true, commands: [] })
  expect(replaceTestCommands("['npm test', 'x']").ok).toBe(false)
  expect(replaceTestCommands('["npm test\\nnpm run lint"]')).toEqual({ ok: false, message: `test command 1: ${ONE_LINE_TEST_COMMAND_TEXT}` })
  expect(replaceTestCommands('["npm test", "a\\r\\nb"]')).toEqual({ ok: false, message: `test command 2: ${ONE_LINE_TEST_COMMAND_TEXT}` })
  const six = JSON.stringify(Array.from({ length: MAX_TEST_COMMANDS + 1 }, (_, i) => `c${i}`))
  expect(replaceTestCommands(six)).toEqual({ ok: false, message: tooManyTestCommandsText(MAX_TEST_COMMANDS + 1) })
  expect(testCommandsInput('', ['a'])).toEqual({ test_commands: ['a'] })
  expect(testCommandsInput('web', ['a'])).toEqual({ project: 'web', test_commands: ['a'] })
  expect(testCommandsRowFull({ test_commands: THREE, projects: { web: { test_commands: ['npm run web'] } } })).toBe('3 commands · web: npm run web')
  expect(testCommandsRowFull({ test_commands: [] })).toBe('none')
})

test('T-1391: /settings project NAME test_commands LIST|none reads as one project\'s test commands (as /settings test_commands does for the board)', () => {
  expect(parseCommand('symcc-settings', 'project web test_commands ["npm run web", "npm run lint"]')).toEqual({ kind: 'set', setting: 'test_commands', input: { project: 'web', test_commands: ['npm run web', 'npm run lint'] } })
  expect(parseCommand('symcc-settings', 'project web test_commands cd web && npm test')).toEqual({ kind: 'set', setting: 'test_commands', input: { project: 'web', test_commands: ['cd web && npm test'] } })
  expect(parseCommand('symcc-settings', 'project web test_commands none')).toEqual({ kind: 'set', setting: 'test_commands', input: { project: 'web', test_commands: [] } })
  expect(parseCommand('symcc-settings', 'project web test_commands ["oops')?.kind).toBe('bad')
  expect(parseCommand('symcc-settings', 'project web nothing')?.kind).toBe('bad')
})

// ---------------- the terminal page ----------------

test('T-1391: Enter on the Test commands row opens the page: a numbered plain line per command, each project under its name, and Back returns to Settings', async ($, on) => {
  const { ui } = await open($, on, 'terminal')
  expect((await ui.find({ key: 'testcmd::0' }))?.text).toBe('❯ 1.  claude plugin test .')
  expect((await ui.find({ key: 'testcmd::1' }))?.text).toBe('  2.  sh scripts/typecheck.sh')
  expect((await ui.find({ key: 'testcmd::2' }))?.text).toMatch(/^ {2}3\. {2}PYTHONPATH=core python/)
  expect((await ui.find({ key: 'testcmd:web:0' }))?.text).toBe('  1.  npm run web')
  expect(await ui.find({ key: 'testcmd-new:' })).toBeDefined()
  expect(await ui.find({ key: 'testcmd-new:api' })).toBeDefined()
  expect(await ui.find({ key: 'testcmd-new:web' })).toBeDefined()
  const text = await pageText(ui)
  expect(text).toContain('Test commands')
  expect(text).toContain('4 test commands')
  expect(text).toContain('Project web')
  expect(text).toContain('Project api')
  expect(text).toContain('Every command must pass before a change merges')
  expect(text).not.toContain('["')
  expect(text).not.toContain('\\"')
  await ui.press({ key: 'testcmds-back' })
  expect(await ui.find({ key: 'setting:test_commands' })).toBeDefined()
  expect(await ui.find({ key: 'testcmd::0' })).toBeUndefined()
  await ui.unmount()
})

test('T-1391: the page lists one command as one plain numbered line', async ($, on) => {
  const one = { ...BOARD, test_commands: ['npm test'], projects: {} }
  const { ui } = await open($, on, 'terminal', one, view({ test_commands: ['npm test'], projects: {} }))
  expect((await ui.find({ key: 'testcmd::0' }))?.text).toBe('❯ 1.  npm test')
  expect(await ui.find({ key: 'testcmd::1' })).toBeUndefined()
  expect(await pageText(ui)).toContain('1 test command')
  await ui.unmount()
})

test('T-1391: a new command is added from its box; an empty one is refused under the box and saves nothing', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testcmd-new:' })
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain(EMPTY_TEST_COMMAND_TEXT)
  expect(saved().test_commands).toEqual(THREE)
  await ui.input({ key: 'testcmd-command', text: 'npm run lint', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().test_commands).toEqual([...THREE, 'npm run lint'])
  expect(saved().projects!.web!.test_commands).toEqual(['npm run web'])
  expect(await ui.find({ key: 'testcmd-save' })).toBeUndefined()
  await ui.unmount()
})

test('T-1391: Enter on a command opens its box with the command as plain text; it is changed and saved, an empty one refused', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testcmd::2' })
  expect((await ui.find({ key: 'testcmd-command' }))?.props.value).toBe(THREE[2])
  await ui.input({ key: 'testcmd-command', text: '', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain(EMPTY_TEST_COMMAND_TEXT)
  expect(saved().test_commands).toEqual(THREE)
  await ui.input({ key: 'testcmd-command', text: 'cd web && npm test', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().test_commands).toEqual([THREE[0], THREE[1], 'cd web && npm test'])
  await ui.unmount()
})

test('T-1399: Delete and change refuse when the opened command is not at its number any more; the list stays as the other edit left it', async ($, on) => {
  const abc = ['a', 'b', 'c']
  const { ui, saved } = await open($, on, 'terminal', { ...BOARD, test_commands: abc }, view({ test_commands: abc }))
  await ui.press({ key: 'testcmd::1' })
  saved.setCommands(['b', 'c'])
  await ui.press({ key: 'testcmd-delete' })
  await ui.press({ key: 'testcmd-delete-yes' })
  expect(await pageText(ui)).toContain('test command 2 changed meanwhile')
  expect(saved().test_commands).toEqual(['b', 'c'])
  await ui.input({ key: 'testcmd-command', text: 'new b', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain('test command 2 changed meanwhile')
  expect(saved().test_commands).toEqual(['b', 'c'])
  await ui.unmount()
})

test('T-1391: a 6th command is refused with the shared words and saves nothing', async ($, on) => {
  const five = Array.from({ length: MAX_TEST_COMMANDS }, (_, i) => `c${i}`)
  const { ui, saved } = await open($, on, 'terminal', { ...BOARD, test_commands: five }, view({ test_commands: five }))
  await ui.press({ key: 'testcmd-new:' })
  await ui.input({ key: 'testcmd-command', text: 'one more', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain(`up to ${MAX_TEST_COMMANDS} test commands are kept (there are ${MAX_TEST_COMMANDS} already): delete one first`)
  expect(saved().test_commands).toEqual(five)
  await ui.unmount()
})

test('T-1391: Delete asks first: Cancel keeps the command, Yes deletes it', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testcmd::0' })
  await ui.press({ key: 'testcmd-delete' })
  expect(await pageText(ui)).toContain('Delete test command 1: claude plugin test .?')
  expect(saved().test_commands).toEqual(THREE)
  await ui.press({ key: 'testcmd-delete-cancel' })
  expect(await ui.find({ key: 'testcmd-delete-yes' })).toBeUndefined()
  expect(saved().test_commands).toEqual(THREE)
  await ui.press({ key: 'testcmd-delete' })
  await ui.press({ key: 'testcmd-delete-yes' })
  expect(saved().test_commands).toEqual([THREE[1], THREE[2]])
  await ui.unmount()
})

test('T-1391: a project\'s commands are on the same page under its name, and are added, changed and deleted for that project only', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  // add to api (which had none)
  await ui.press({ key: 'testcmd-new:api' })
  expect(await pageText(ui)).toContain('Project api')
  await ui.input({ key: 'testcmd-command', text: 'pytest', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().projects!.api).toEqual({ path: '/p/api', test_commands: ['pytest'] })
  expect(saved().test_commands).toEqual(THREE)
  // change web's command
  await ui.press({ key: 'testcmd:web:0' })
  await ui.input({ key: 'testcmd-command', text: 'npm run web -- --ci', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().projects!.web!.test_commands).toEqual(['npm run web -- --ci'])
  // delete web's only command: the project keeps its path
  await ui.press({ key: 'testcmd:web:0' })
  await ui.press({ key: 'testcmd-delete' })
  await ui.press({ key: 'testcmd-delete-yes' })
  expect(saved().projects!.web).toEqual({ path: '/p/web' })
  expect(saved().test_commands).toEqual(THREE)
  await ui.unmount()
})

test('T-1391: Edit as list has the commands as JSON, a bad text is refused, a good one replaces the list, none clears it', async ($, on) => {
  const { ui, saved } = await open($, on, 'terminal')
  await ui.press({ key: 'testcmd-raw:' })
  expect((await ui.find({ key: 'testcmd-raw' }))?.props.value).toBe(JSON.stringify(THREE))
  await ui.input({ key: 'testcmd-raw', text: "['npm test']", kind: 'change' })
  await ui.press({ key: 'testcmd-raw-save' })
  expect(await pageText(ui)).toContain('looks like a list but')
  expect(saved().test_commands).toEqual(THREE)
  await ui.input({ key: 'testcmd-raw', text: '["npm test\\nnpm run lint"]', kind: 'change' })
  await ui.press({ key: 'testcmd-raw-save' })
  expect(await pageText(ui)).toContain(ONE_LINE_TEST_COMMAND_TEXT)
  expect(saved().test_commands).toEqual(THREE)
  await ui.input({ key: 'testcmd-raw', text: '["npm test", "npm run lint"]', kind: 'change' })
  await ui.press({ key: 'testcmd-raw-save' })
  expect(saved().test_commands).toEqual(['npm test', 'npm run lint'])
  await ui.press({ key: 'testcmd-raw:web' })
  await ui.input({ key: 'testcmd-raw', text: 'none', kind: 'change' })
  await ui.press({ key: 'testcmd-raw-save' })
  expect(saved().projects!.web).toEqual({ path: '/p/web' })
  await ui.unmount()
})

// ---------------- VS Code's page ----------------

test('T-1409: n and r use the cursor\'s project: on its + New or Edit as list line they open that project\'s page, on a board line the board\'s', async ($, on) => {
  on('ui.focus', { plugin: '*' }, () => ({}))
  const { ui, saved } = await open($, on, 'terminal')
  const focus = (element: string) => $.ui.focus({ component: 'Pane', requestId: PANE.requestId, plugin: 'symcc', element, origin: { kind: 'person' } })
  // n on api's + New line: a new command for api, saved to api
  await focus('testcmd-new:api')
  await ui.press({ key: 'testcmd-new-key' })
  expect(await pageText(ui)).toContain('Project api')
  await ui.input({ key: 'testcmd-command', text: 'pytest', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().projects!.api).toEqual({ path: '/p/api', test_commands: ['pytest'] })
  expect(saved().test_commands).toEqual(THREE)
  // r on api's Edit as list line: api's list
  await focus('testcmd-raw:api')
  await ui.press({ key: 'testcmd-raw-key' })
  expect(await pageText(ui)).toContain('Project api')
  expect((await ui.find({ key: 'testcmd-raw' }))?.props.value).toBe(JSON.stringify(['pytest']))
  await ui.input({ key: 'testcmd-raw', text: '["pytest", "ruff check"]', kind: 'change' })
  await ui.press({ key: 'testcmd-raw-save' })
  expect(saved().projects!.api!.test_commands).toEqual(['pytest', 'ruff check'])
  expect(saved().test_commands).toEqual(THREE)
  // on a board line, and on the board's own + New and Edit as list lines, they go to the board
  await focus('testcmd::1')
  await ui.press({ key: 'testcmd-new-key' })
  expect(await pageText(ui)).toContain('Board')
  expect(await pageText(ui)).not.toContain('Project api')
  await ui.press({ key: 'testcmd-cancel' })
  await focus('testcmd-raw:')
  await ui.press({ key: 'testcmd-raw-key' })
  expect((await ui.find({ key: 'testcmd-raw' }))?.props.value).toBe(JSON.stringify(THREE))
  await ui.unmount()
})

// ---------------- VS Code's page ----------------

test('T-1391: in VS Code the Test commands row is a link; the page lists a numbered plain line per command, each project\'s group, nothing cut', async ($, on) => {
  const { ui } = await open($, on, 'vscode')
  const text = await pageText(ui)
  expect(text).toContain('Test commands')
  expect(text).toContain('4 test commands')
  expect(text).toContain('Project web')
  expect(text).toContain('claude plugin test .')
  expect(text).toContain(THREE[2]!)
  expect(text).not.toContain('["')
  expect(text).not.toContain('\\"')
  expect(text).not.toContain('…')
  expect((await ui.find({ key: 'testcmd::0' }))?.props.pressableLinks).toEqual([vsHref('do', 'testcmd::0')])
  expect((await ui.find({ key: 'testcmd::0' }))?.props.text).toBe(mdLink('1.', vsHref('do', 'testcmd::0')).replace(/^\[/, '**[').replace(/$/, '**'))
  expect((await ui.find({ key: 'testcmd-new:web' }))?.props.text).toBe(mdLink('+ New command', vsHref('do', 'testcmd-new:web/new:web')))
  await ui.unmount()
})

test('T-1391: in VS Code a command is added, changed, refused when empty or a 6th, and deleted after a question', async ($, on) => {
  const { ui, saved } = await open($, on, 'vscode')
  const follow = (key: string, id: string) => ui.press({ key, link: { href: vsHref('do', `${key}/${id}`) } })
  await follow('testcmd-new:', 'new:')
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain(EMPTY_TEST_COMMAND_TEXT)
  await ui.input({ key: 'testcmd-command', text: 'npm run lint', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().test_commands).toEqual([...THREE, 'npm run lint'])
  // change the first
  await ui.press({ key: 'testcmd::0', link: { href: vsHref('do', 'testcmd::0') } })
  expect((await ui.find({ key: 'testcmd-command' }))?.props.value).toBe('claude plugin test .')
  await ui.input({ key: 'testcmd-command', text: 'sh a.sh', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().test_commands![0]).toBe('sh a.sh')
  // the board now has 4 commands: a 5th is fine, a 6th is refused
  await follow('testcmd-new:', 'new:')
  await ui.input({ key: 'testcmd-command', text: 'fifth', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().test_commands!.length).toBe(MAX_TEST_COMMANDS)
  await follow('testcmd-new:', 'new:')
  await ui.input({ key: 'testcmd-command', text: 'sixth', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(await pageText(ui)).toContain(`up to ${MAX_TEST_COMMANDS} test commands are kept`)
  expect(saved().test_commands!.length).toBe(MAX_TEST_COMMANDS)
  await follow('testcmd-cancel', 'cancel')
  // delete asks first
  await ui.press({ key: 'testcmd::1', link: { href: vsHref('do', 'testcmd::1') } })
  await follow('testcmd-delete', 'delete')
  expect(await pageText(ui)).toContain('Delete test command 2: sh scripts/typecheck.sh?')
  await follow('testcmd-delete-cancel', 'delete-cancel')
  expect(saved().test_commands!.length).toBe(MAX_TEST_COMMANDS)
  await follow('testcmd-delete', 'delete')
  await ui.press({ key: 'testcmd-delete-yes' })
  expect(saved().test_commands!.length).toBe(MAX_TEST_COMMANDS - 1)
  expect(saved().test_commands).not.toContain('sh scripts/typecheck.sh')
  await ui.unmount()
})

test('T-1391: in VS Code a project\'s command is added and the list box saves a list, a bad text is refused', async ($, on) => {
  const { ui, saved } = await open($, on, 'vscode')
  await ui.press({ key: 'testcmd-new:api', link: { href: vsHref('do', 'testcmd-new:api/new:api') } })
  await ui.input({ key: 'testcmd-command', text: 'pytest', kind: 'change' })
  await ui.press({ key: 'testcmd-save' })
  expect(saved().projects!.api).toEqual({ path: '/p/api', test_commands: ['pytest'] })
  expect(saved().test_commands).toEqual(THREE)
  await ui.press({ key: 'testcmd-raw:', link: { href: vsHref('do', 'testcmd-raw:/raw:') } })
  await ui.input({ key: 'testcmd-raw', text: "['oops']" })
  expect(await pageText(ui)).toContain('looks like a list but')
  expect(saved().test_commands).toEqual(THREE)
  await ui.input({ key: 'testcmd-raw', text: '["npm test"]' })
  expect(saved().test_commands).toEqual(['npm test'])
  await ui.unmount()
})
