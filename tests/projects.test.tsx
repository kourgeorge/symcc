// T-1137: projects. A task names its repo (a folder below the board folder that holds its own .git); the lead's add and
// change take `project` (a wrong name is refused with the folders that are projects); per-project test_sets are
// stored in board.json; rows and task pages show a small "[client]" tag; a board inside one repo has no projects.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { change, load } from '../hooks/app/store'
import { runTool } from '../hooks/app/tools'
import { S } from '../hooks/app/state'
import { projectNames, repoOf } from '../hooks/app/git'
import { bandItems, bannerLines, emptyBoard, settingWithProjects, rowTitle, readBoard, parseBoard, isProjectName, testCommandsOf, testSetsOf, testCommandsFor, mergeTestCount } from '../hooks/board'
import { workerTestText } from '../hooks/app/prompt-values'
import { chatTasksText } from '../hooks/core/chat-text'
import { tasksListText } from '../hooks/core/task-list'
import { fakeHost, memoryFs, done } from './fake-host'
import { PANE, BOARD_VIEW, BOARD_TASKS, seedBoard } from './board-fixture'

const WISH = { why: 'asked', origin_by: 'owner', request: 'do it' }

/** A board folder /ws; `repos` are the folders below it that hold a .git; `own` makes /ws a repo itself. */
async function world(repos: string[], own = false) {
  const files = new Map<string, string>()
  if (own) files.set('/ws/.git', '')
  for (const r of repos) files.set(`/ws/${r}/.git`, '')
  const w = fakeHost({
    fs: {
      ...memoryFs(files),
      exists: async p => files.has(p),
      list: async p => (p === '/ws' ? [...repos, 'notes', '.hidden'].map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) : []),
    },
    run: async ([cmd, ...a]) => {
      const [x, y] = a.filter(v => !v.startsWith('-'))
      if (cmd === 'ln') return files.has(y!) ? done({ exitCode: 1 }) : (files.set(y!, files.get(x!)!), done())
      if (cmd === 'mv') return (files.set(y!, files.get(x!)!), files.delete(x!), done())
      if (cmd === 'git' && a.includes('rev-parse')) return done({ exitCode: 1 }) // no branch of any task yet
      if (cmd === 'rm') for (const f of a.filter(v => !v.startsWith('-'))) files.delete(f)
      return done()
    },
  })
  S.root = '/ws'
  S.writing = Promise.resolve()
  S.enabledNow = true
  // T-1196: the project table (what the one-time move writes for repos below the board); a board that is its own repo has none
  await change(w.host, b => (own ? b : { ...b, projects: Object.fromEntries(repos.filter(isProjectName).map(r => [r, { path: `/ws/${r}` }])) }))
  return { w, files }
}

const boardOf = (files: Map<string, string>) => JSON.parse(files.get('/ws/.symcc/board.json')!) as { tasks: { id: string; project?: string }[]; projects?: Record<string, { test_commands?: string[] }> }

test('add with a project stores it; a wrong name is refused with the project folders; change sets and clears it', async () => {
  const { w, files } = await world(['server', 'client'])
  expect(projectNames()).toEqual(['client', 'server'])
  expect(await runTool(w.host, 'add', { ...WISH, title: 'Fix login', project: 'client' })).toContain('added T-1')
  expect(boardOf(files).tasks[0]!.project).toBe('client')
  const err = await runTool(w.host, 'add', { ...WISH, title: 'Nope', project: 'clinet' }).catch((e: Error) => e.message)
  expect(err).toContain('client')
  expect(err).toContain('server')
  expect(err).not.toContain('notes')
  expect(boardOf(files).tasks.length).toBe(1)
  // the board tool's task text shows it
  expect(await runTool(w.host, 'board', { task: 'T-1' })).toContain('project: client')
  expect(await runTool(w.host, 'change', { task: 'T-1', project: 'server' })).toContain('T-1')
  expect(boardOf(files).tasks[0]!.project).toBe('server')
  // T-1182: a change task can't be left with no project on such a board; an investigation or errand may have none
  const clear = await runTool(w.host, 'change', { task: 'T-1', project: '' }).catch((e: Error) => e.message)
  expect(clear).toContain('a change task needs a project: client, server')
  expect(boardOf(files).tasks[0]!.project).toBe('server')
  const none = await runTool(w.host, 'add', { ...WISH, title: 'Loose', ...{} }).catch((e: Error) => e.message)
  expect(none).toContain('a change task needs a project: client, server')
  expect(await runTool(w.host, 'add', { ...WISH, title: 'Question', kind: 'investigation' })).toContain('added T-2')
  expect(await runTool(w.host, 'add', { ...WISH, title: 'Errand', kind: 'errand' })).toContain('added T-3')
  await runTool(w.host, 'change', { task: 'T-1', kind: 'investigation', project: '' })
  expect(boardOf(files).tasks[0]!.project).toBe(undefined)
})

test('a repo folder whose name is not a safe project name (like "my app") is not offered as a project', async () => {
  const { w, files } = await world(['client', 'my app'])
  expect(projectNames()).toEqual(['client'])
  const err = await runTool(w.host, 'add', { ...WISH, title: 'Nope', project: 'my app' }).catch((e: Error) => e.message)
  expect(err).toContain('The projects are: client.')
  expect(boardOf(files).tasks.length).toBe(0)
})

test('a board inside one repo has no projects: add without project works, and a project name is refused', async () => {
  const { w, files } = await world(['server'], true)
  expect(projectNames()).toEqual([])
  expect(await runTool(w.host, 'add', { ...WISH, title: 'Plain' })).toContain('added T-1')
  expect(boardOf(files).tasks[0]!.project).toBe(undefined)
  expect(await runTool(w.host, 'add', { ...WISH, title: 'Other', project: 'server' }).catch((e: Error) => e.message)).toContain("no projects in its project table")
})

test('per-project test_sets round-trip through board.json, only for a project folder', async () => {
  const { w, files } = await world(['server', 'client'])
  expect(await runTool(w.host, 'settings', { project: 'client', test_sets: [{ name: 'always', commands: ['npm test', 'npm run lint'] }] })).toContain('npm test')
  expect(boardOf(files).projects?.client).toEqual({ path: '/ws/client', test_sets: [{ name: 'always', commands: ['npm test', 'npm run lint'] }] })
  const read = readBoard(files.get('/ws/.symcc/board.json')!)
  expect(read.board.projects?.client).toEqual({ path: '/ws/client', test_sets: [{ name: 'always', commands: ['npm test', 'npm run lint'] }] })
  expect((await load(w.host)).projects?.client?.test_sets).toEqual([{ name: 'always', commands: ['npm test', 'npm run lint'] }])
  // the board's own test sets are not touched
  expect((await load(w.host)).test_sets).toBe(undefined)
  // test_commands is no setting any more, with or without a project
  expect(await runTool(w.host, 'settings', { project: 'client', test_commands: ['x'] })).toContain('test_commands is not a setting')
  expect(await runTool(w.host, 'settings', { test_commands: ['x'] })).toContain('test_commands is not a setting')
  expect(await runTool(w.host, 'settings', { project: 'nope', test_sets: [{ name: 'always', commands: ['x'] }] })).toContain('server')
  expect(await runTool(w.host, 'settings', { project: 'client', max_parallel: 2 })).toContain('only test_sets')
  await runTool(w.host, 'settings', { project: 'client', test_sets: [] })
  expect(boardOf(files).projects?.client).toEqual({ path: '/ws/client' })
})

test('T-1318: a project call with an invalid test_sets is refused and changes nothing', async () => {
  const { w, files } = await world(['client'])
  await runTool(w.host, 'settings', { project: 'client', test_sets: [{ name: 'always', commands: ['npm test'] }] })
  const before = files.get('/ws/.symcc/board.json')
  expect(await runTool(w.host, 'settings', { project: 'client', test_sets: [{ name: 'site', when: 'site/', commands: ['x'] }] })).toContain('test_sets must be a list')
  expect(await runTool(w.host, 'settings', { project: 'client', test_sets: [{ commands: ['x'] }] })).toContain('test_sets must be a list')
  expect(files.get('/ws/.symcc/board.json')).toBe(before)
  const dup = [{ name: 'site', commands: ['a'] }, { name: ' site', commands: ['b'] }]
  expect(await runTool(w.host, 'settings', { project: 'client', test_sets: dup })).toContain('Nothing changed: Two sets have the same name ("site")')
  expect(files.get('/ws/.symcc/board.json')).toBe(before)
})

test('the chat list and chat page show the project tag; a task with none shows none', async () => {
  const tasks = [
    { ...BOARD_TASKS.find(t => t.id === 'T-406')!, title: 'Fix login', project: 'client' },
    { ...BOARD_TASKS.find(t => t.id === 'T-408')!, title: 'Plain one' },
  ]
  expect(rowTitle(tasks[0]!)).toBe('[client] Fix login')
  expect(rowTitle(tasks[1]!)).toBe('Plain one')
  const text = tasksListText({ ...(readBoard(null).board), tasks: tasks as never }, Date.parse('2026-11-18T12:00:00Z'))
  expect(text).toContain('[client] Fix login')
  expect(text).not.toContain('[client] Plain')
  expect(chatTasksText({ tasks: tasks as never }, Date.parse('2026-11-18T12:00:00Z'))).toContain('[client] Fix login')
})

for (const surface of ['terminal', 'vscode'] as const)
  test(`${surface}: a task row shows the project tag`, async ($, on) => {
    const tasks = BOARD_TASKS.map(t => (t.id === 'T-406' ? { ...t, title: 'Fix login', project: 'client' } : t))
    seedBoard(on, { view: { ...BOARD_VIEW, value: { ...BOARD_VIEW.value, tasks } }, tab: 'tasks' })
    const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: 100 } })
    expect(JSON.stringify(await ui.drawn())).toMatch(/\[client\\*\] Fix login/)
    await ui.unmount()
  })

test('T-1146: a change that sets only the project keeps a running or finished task as it is, and writes a timeline line', async () => {
  const { w, files } = await world(['server', 'client'])
  await runTool(w.host, 'add', { ...WISH, title: 'Fix login', project: 'client' })
  await runTool(w.host, 'add', { ...WISH, title: 'Other', project: 'client' })
  await change(w.host, b => ({ ...b, tasks: b.tasks.map(t => (t.id === 'T-1' ? { ...t, status: 'doing' as const } : { ...t, status: 'review' as const })) }))
  // T-1154: a task that already has a copy in client stays there: the change is refused
  files.set('/ws/.symcc/worktrees/T-1/.git', '')
  expect(await runTool(w.host, 'change', { task: 'T-1', project: 'server' }).catch((e: Error) => e.message)).toContain('T-1 already has a copy in client; drop and re-add it, or finish it first')
  expect((await load(w.host)).tasks.find(t => t.id === 'T-1')!.project).toBe('client')
  files.delete('/ws/.symcc/worktrees/T-1/.git')
  expect(await runTool(w.host, 'change', { task: 'T-1', project: 'server' })).toContain('keeps running')
  const doing = (await load(w.host)).tasks.find(t => t.id === 'T-1')!
  expect(doing.status).toBe('doing')
  expect(doing.timeline?.some(h => h.text.includes('project: server (was client)'))).toBe(true)
  expect(doing.timeline?.some(h => h.text.includes('restarted'))).toBe(false)
  await runTool(w.host, 'change', { task: 'T-2', project: 'server' })
  expect((await load(w.host)).tasks.find(t => t.id === 'T-2')!.status).toBe('review')
  expect(boardOf(files).tasks[1]!.project).toBe('server')
})

test('T-1146: settings with no input lists the per-project test sets; a project that is not text is refused', async () => {
  const { w } = await world(['server', 'client'])
  await runTool(w.host, 'settings', { project: 'server', test_sets: [{ name: 'always', commands: ['make test'] }] })
  expect(await runTool(w.host, 'settings', {})).toContain('project server → /ws/server: test set always [always]: make test')
  expect(await runTool(w.host, 'settings', { project: 5 })).toContain('Nothing changed')
})

test('T-1146: a running task in VS Code Live shows its tag', async ($, on) => {
  const tasks = BOARD_TASKS.map(t => (t.id === 'T-402' ? { ...t, title: 'Keep search open', project: 'client' } : t))
  seedBoard(on, { view: { ...BOARD_VIEW, value: { ...BOARD_VIEW.value, tasks } }, tab: 'live' })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode', props: { ...PANE.props, bodyColumns: 100 } })
  expect(JSON.stringify(await ui.drawn())).toMatch(/\[client\\*\] Keep search open/)
  await ui.unmount()
})

test('T-1153: a project that is not one plain folder name is dropped on load, and repoOf refuses it', async () => {
  const task = (id: string, project: unknown) => ({ id, title: id, status: 'todo', priority: 0, attempts: 0, branch: null, files: [], depends_on: [], created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', project })
  const names = ['../evil', '/etc', 'a/b', '..', '.hidden', 'a\\b', ' client', 'client']
  const b = parseBoard(JSON.stringify({ version: 1, next_id: 9, mode: 'auto', max_parallel: 1, max_minutes: 1, auto_retries: 0, open_on_start: true, tasks: names.map((p, i) => task(`T-${i + 1}`, p)) }))
  expect(b.tasks.map(t => (t as { project?: string }).project ?? null)).toEqual([null, null, null, null, null, null, null, 'client'])
  for (const p of ['client', 'my-app.v2', 'x_1']) expect(isProjectName(p)).toBe(true)
  for (const p of names.slice(0, 7)) expect(isProjectName(p)).toBe(false)
  S.root = '/ws'
  S.projects = { client: '/ws/client' }
  expect(repoOf({ project: 'client' })).toBe('/ws/client')
  expect(repoOf({})).toBe('/ws')
  let err = ''
  try {
    repoOf({ project: '../evil' })
  } catch (e) {
    err = (e as Error).message
  }
  expect(err).toContain('project table')
})

test("T-1229: a task of a project runs only that project's test sets; the board's are for a task with no project", async () => {
  const b = { test_sets: [{ name: 'always', commands: ['npm test'] }, { name: 'docs', when: ['docs/'], commands: ['lint docs'] }], projects: { client: { test_sets: [{ name: 'always', commands: ['test -f ok'] }] }, api: {} } }
  expect(testCommandsOf(b, { project: 'client' })).toEqual(['test -f ok'])
  expect(testCommandsOf(b, { project: 'api' })).toEqual([])
  expect(testCommandsOf(b, { project: 'server' })).toEqual([])
  // the commands a prompt lists: every command of the sets that may apply, each once
  expect(testCommandsOf(b, {})).toEqual(['npm test', 'lint docs'])
  expect(testSetsOf(b, { project: 'client' })).toEqual([{ name: 'always', commands: ['test -f ok'] }])
  expect(testCommandsFor(b, { project: 'client' }, ['docs/a.md'])).toEqual(['test -f ok'])
  expect(testCommandsFor(b, {}, ['docs/a.md'])).toEqual(['npm test', 'lint docs'])
  expect(testCommandsFor(b, {}, ['src/a.ts'])).toEqual(['npm test'])
  // T-1317: a project's own test_sets replace the board's
  const own = { ...b, test_sets: [{ name: 'always', commands: ['npm test'] }, { name: 'site', when: ['site/'], commands: ['board-site'] }], projects: { client: { test_sets: [{ name: 'always', commands: ['x'] }, { name: 'own', when: ['site/'], commands: ['own.sh'] }] } } }
  expect(testCommandsFor(own, { project: 'client' }, ['site/a.html'])).toEqual(['x', 'own.sh'])
  expect(testCommandsFor(own, {}, ['site/a.html'])).toEqual(['npm test', 'board-site'])
  expect(mergeTestCount({ ...b, test_sets: [{ name: 'always', commands: ['a', 'b', 'c'] }] }, { project: 'client' })).toBe(1)
  // a command repeated in two matching sets runs once
  expect(testCommandsFor({ test_sets: [{ name: 'a', commands: ['x', 'y'] }, { name: 'b', commands: ['y', 'z'] }] }, {}, [])).toEqual(['x', 'y', 'z'])
  expect(mergeTestCount(b, { project: 'api' })).toBe(0)
  expect(workerTestText('symcc', testCommandsOf(b, { project: 'api' }))).toContain('There is no test command')
})

test('T-1229: the banner and Settings warn "api: no test command" for a project with no commands', () => {
  const b = { ...emptyBoard(), test_sets: [{ name: 'always', commands: ['npm test'] }], projects: { api: { path: '/code/api' }, client: { test_sets: [{ name: 'always', commands: ['pytest'] }] } }, tasks: [] }
  const lines = bannerLines(b, '/ws', '/home', true, 160)
  expect(lines.map(l => l.parts.map(p => p.text).join('')).join('\n')).toContain('api: no test command')
  expect(lines.flatMap(l => l.parts).find(p => p.text === 'api: no test command')?.tone).toBe('warning')
  expect(settingWithProjects(b, 'test_sets')).toContain('api: no test command')
})

test('T-1154: the band\'s "yours" rows carry the project tag, and the banner shows a project\'s own test commands next to the board\'s', () => {
  const t = { ...BOARD_TASKS.find(x => x.status === 'review') ?? BOARD_TASKS[0]!, id: 'T-9', status: 'review' as const, title: 'Fix login', project: 'client' }
  const items = bandItems({ tasks: [t], checker: false, mode: 'auto' as const, max_parallel: 3 } as never, Date.now())
  expect(items.find(i => i.id === 'T-9')?.title).toBe('[client] Fix login')
  const b = { ...emptyBoard(), test_sets: [{ name: 'always', commands: ['npm test'] }], projects: { client: { test_sets: [{ name: 'always', commands: ['pytest'] }] } }, tasks: [] }
  const text = bannerLines(b, '/ws', '/home', true, 120).map(l => l.parts.map(p => p.text).join('')).join('\n')
  expect(text).toContain('tests: 1 set · client: 1 set')
  expect(settingWithProjects(b, 'test_sets')).toBe('always [always]: npm test · client: always [always]: pytest')
  expect(settingWithProjects({ ...b, projects: {} }, 'test_sets')).toBe('always [always]: npm test')
})
