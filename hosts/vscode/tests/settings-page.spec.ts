// The Settings page's part of serve (../settings.ts, ../session.ts): the board's settings in the board's words, the
// roles and task types with where each comes from, the projects, the scouts' settings and what limits the agents.
// Run with `npx -y bun test ./tests/` in hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import type { PaneView } from '../../../hooks/app/state'
import { builtInKinds, type KindDef, type RoleDef } from '../../../hooks/board'
import { choiceNote, settingAbout } from '../../../hooks/core/setting-notes'
import { openCursorSession, type CursorSessionOptions } from '../session'
import { panelKinds, panelProjects, panelRoles, settingGroups } from '../settings'
import type { PanelSetting, PanelSettings } from '../protocol'
import { fakeSdk, until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

/** A scratch git repo with one commit, its .symcc/ ignored. */
async function scratchRepo(): Promise<string> {
  const repo = await mkdtemp('/tmp/symcc-settings-page-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-qm', 'init')
  return repo
}

const ALL_PLAYABLE = ['voice', 'sound 1', 'sound 2', 'sound 3', 'off']
const viewOf = (more: Partial<PaneView> = {}) =>
  ({ tasks: [], working: [], scouts: [], mode: 'auto', test_commands: [], max_parallel: 3, max_minutes: 45, auto_retries: 2, archive_days: 14, open_on_start: true, notify_now: 'sound 2', notify_choices: ALL_PLAYABLE, on_here: true, ...more }) as PaneView
const settingOf = (v: PaneView, name: string): PanelSetting => settingGroups(v).flatMap(g => g.settings).find(x => x.name === name)!

test("the board's settings come in the board's categories with their hints, each in the board's words: label, what it does, default, range, its choices with what each means, and its value as stored and as the owner reads it", () => {
  const v = viewOf({ mode: 'review', test_commands: ['npm test', 'npm run lint'], max_minutes: 90, archive_days: 0, checker: true })
  const groups = settingGroups(v)
  expect(groups.map(g => [g.title, g.hint])).toEqual([
    ['Work', 'How work runs: the mode, how many workers, how long and how often they retry.'],
    ['Checks before merging', 'The tests and checks a change passes before it is merged.'],
    ['Scouts', 'What scouts do with what they find.'],
    ['Board and alerts', 'The board panel and how symcc tells you things.'],
  ])
  expect(groups.map(g => g.settings.map(x => x.name))).toEqual([
    ['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled'],
    ['test_commands', 'docs_test_commands', 'test_minutes', 'tests_with_changes', 'checker'],
    ['scout_findings'],
    ['notify', 'open_on_start', 'archive_days'],
  ])
  expect(settingOf(v, 'mode')).toEqual({
    name: 'mode',
    label: 'Mode',
    kind: 'mode',
    value: 'review',
    shown: 'approve merge',
    about: 'Whether work runs, and whether finished work merges on its own or waits for you.',
    default: 'auto merge',
    range: 'paused / approve merge / auto merge',
    choices: [
      { value: 'paused', label: 'paused', note: 'nothing starts; running work stops' },
      { value: 'review', label: 'approve merge', note: 'finished work waits for you to approve' },
      { value: 'auto', label: 'auto merge', note: 'finished work that passes merges on its own' },
    ],
    isDefault: false,
  })
  expect(settingOf(v, 'max_minutes')).toEqual({ name: 'max_minutes', label: 'Time per worker', kind: 'number', value: '90', shown: '90 min', about: settingAbout('max_minutes'), default: '45', range: '5-600', min: 5, max: 600, isDefault: false })
  expect(settingOf(v, 'max_parallel')).toMatchObject({ value: '3', shown: '3', isDefault: true })
  expect([settingOf(v, 'archive_days').shown, settingOf(viewOf(), 'archive_days').shown, settingOf(viewOf({ archive_days: 1 }), 'archive_days').shown]).toEqual(['never', '14 days', '1 day'])
  expect(settingOf(v, 'test_commands')).toMatchObject({ value: 'npm test\nnpm run lint', lines: ['npm test', 'npm run lint'], shown: 'npm test · npm run lint', isDefault: false })
  expect(settingOf(v, 'docs_test_commands')).toMatchObject({ value: '', lines: [], shown: 'none', isDefault: true })
  expect(settingOf(v, 'checker')).toMatchObject({ value: 'on', isDefault: false, choices: [{ value: 'on', label: 'on', note: choiceNote('checker', 'on') }, { value: 'off', label: 'off', note: choiceNote('checker', 'off') }] })
  // only the owner turns symcc on or off; the lead can't
  expect(groups.flatMap(g => g.settings).filter(x => x.ownerOnly).map(x => [x.name, x.value])).toEqual([['enabled', 'on']])
  expect(settingOf(viewOf({ on_here: false }), 'enabled')).toMatchObject({ value: 'off', shown: 'off', isDefault: false })
})

test("notify offers what this machine can play; a choice it can't play stays, marked, and its default is the best this machine can play", () => {
  expect(settingOf(viewOf({ notify_now: 'sound 3' }), 'notify')).toMatchObject({ value: 'sound 3', shown: 'sound 3', isDefault: false })
  expect(settingOf(viewOf(), 'notify').choices!.map(c => c.value)).toEqual(ALL_PLAYABLE)
  expect(settingOf(viewOf(), 'notify').isDefault).toBe(true)
  const speechOnly = viewOf({ notify_now: 'sound 2', notify_choices: ['voice', 'off'] })
  expect(settingOf(speechOnly, 'notify').choices).toEqual([
    { value: 'voice', label: 'voice', note: 'says what happened out loud' },
    { value: 'off', label: 'off', note: 'nothing plays' },
    { value: 'sound 2', label: "sound 2 (can't play here)", note: "can't play here: nothing plays" },
  ])
  expect(settingOf(speechOnly, 'notify').isDefault).toBe(false)
  expect(settingOf(viewOf({ notify_now: 'voice', notify_choices: ['voice', 'off'] }), 'notify').isDefault).toBe(true)
})

const role = (name: string, more: Partial<RoleDef> = {}): RoleDef => ({ name, description: `${name} work`, skills: [], prompt: '', ...more })

test("the roles say where each comes from: symcc's own file, the project's own, or the project's in place of symcc's; a project file that can't be read shows with why, in place of symcc's or on its own", () => {
  const builtIn = [role('general'), role('docs'), role('researcher', { tools: ['web'] }), role('tester', { prompt: '- edge cases' })]
  const project = [role('tester', { description: 'our tests', model: 'gpt-5.5', skills: ['tdd'], off: true, prompt: '- ours' }), role('billing', { code: false, warning: "name: money is ignored; the role's name is its file name, billing" })]
  const broken = [
    { name: 'docs', file: '.symcc/roles/docs.md', reason: 'no description' },
    { name: 'Oops', file: '.symcc/roles/Oops.md', reason: 'no front matter' },
  ]
  const roles = panelRoles({ builtIn, project, broken, dir: '.symcc/roles' }, { pluginRoot: '/symcc', root: '/work/app' })
  expect(roles.map(r => [r.name, r.source, r.file, r.path, r.warning ?? ''])).toEqual([
    ['general', 'built-in', 'roles/general.md', '/symcc/roles/general.md', ''],
    ['billing', 'project', '.symcc/roles/billing.md', '/work/app/.symcc/roles/billing.md', "name: money is ignored; the role's name is its file name, billing"],
    ['docs', 'replaced', '.symcc/roles/docs.md', '/work/app/.symcc/roles/docs.md', "your file can't be read: no description"],
    ['researcher', 'built-in', 'roles/researcher.md', '/symcc/roles/researcher.md', ''],
    ['tester', 'replaced', '.symcc/roles/tester.md', '/work/app/.symcc/roles/tester.md', ''],
    ['Oops', 'project', '.symcc/roles/Oops.md', '/work/app/.symcc/roles/Oops.md', "your file can't be read: no front matter"],
  ])
  const by = (name: string) => roles.find(r => r.name === name)!
  expect(by('tester')).toMatchObject({ description: 'our tests', model: 'gpt-5.5', skills: ['tdd'], off: true, prompt: '- ours', web: false, prose: false })
  expect([by('researcher').web, by('billing').prose, by('general').model]).toEqual([true, true, undefined])
  // the docs file can't be read, so symcc's docs role is in use meanwhile
  expect(by('docs').description).toBe('docs work')
})

test("the task types say where each comes from as the roles do; symcc's own are its kinds/ texts, and a workflow other than a change's is named", () => {
  const builtIn = builtInKinds()
  const project: KindDef[] = [{ name: 'bug', description: 'our bugs', body: 'Fix it.', workflow: 'code', off: true }, { name: 'chore', description: 'small upkeep', body: '', workflow: 'errand' }]
  const broken = [{ name: 'zzz', file: '.symcc/kinds/zzz.md', reason: 'no description' }]
  const kinds = panelKinds({ builtIn, project, broken, dir: '.symcc/kinds' }, { pluginRoot: '/symcc', root: '/work/app' })
  expect(kinds.map(k => [k.name, k.source, k.file, k.workflow ?? '', k.off])).toEqual([
    ['change', 'built-in', 'kinds/change.ts', '', false],
    ['bug', 'replaced', '.symcc/kinds/bug.md', '', true],
    ['feature', 'built-in', 'kinds/feature.ts', '', false],
    ['refactor', 'built-in', 'kinds/refactor.ts', '', false],
    ['docs', 'built-in', 'kinds/docs.ts', '', false],
    ['investigation', 'built-in', 'kinds/investigation.ts', 'investigation', false],
    ['errand', 'built-in', 'kinds/errand.ts', 'errand', false],
    ['chore', 'project', '.symcc/kinds/chore.md', 'errand', false],
    ['zzz', 'project', '.symcc/kinds/zzz.md', '', false],
  ])
  expect(kinds[0]!.path).toBe('/symcc/kinds/change.ts')
  expect([kinds[1]!.description, kinds[1]!.body, kinds.at(-1)!.warning]).toEqual(['our bugs', 'Fix it.', "your file can't be read: no description"])
})

test("the projects are the board's table, each with its own test commands and how many open tasks name it", () => {
  const task = (id: string, status: string, project?: string) => ({ id, title: id, status, details: '', attempts: 0, created_at: '', updated_at: '', ...(project ? { project } : {}) })
  const v = viewOf({
    projects: { api: { path: '/src/api', test_commands: ['npm test'] }, web: { path: '/src/web' } },
    tasks: [task('T-1', 'doing', 'api'), task('T-2', 'todo', 'api'), task('T-3', 'done', 'api'), task('T-4', 'backlog', 'web'), task('T-5', 'todo')] as never,
  })
  expect(panelProjects(v)).toEqual([
    { name: 'api', path: '/src/api', testCommands: ['npm test'], openTasks: 2 },
    { name: 'web', path: '/src/web', testCommands: [], openTasks: 1 },
  ])
  expect(panelProjects(viewOf())).toEqual([])
})

test("a session's panel view carries the Settings page's part: the project's own roles and task types read from their files, symcc's from its folder, the scouts' settings, whose agents run and what limits them", async () => {
  const repo = await scratchRepo()
  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'settings-view' })
  const settings = () => s.view().settings
  try {
    await s.command('symcc-init')
    await mkdir(`${repo}/.symcc/roles`, { recursive: true })
    await mkdir(`${repo}/.symcc/kinds`, { recursive: true })
    await writeFile(`${repo}/.symcc/roles/billing.md`, '---\ndescription: money code\nmodel: gpt-5.5\nskills: money-rules\n---\n- integer cents\n')
    await writeFile(`${repo}/.symcc/roles/tester.md`, '---\ndescription: our tests\ntools: web\n---\n')
    await writeFile(`${repo}/.symcc/roles/oops.md`, '---\nmodel: x\n---\n')
    await writeFile(`${repo}/.symcc/kinds/chore.md`, '---\ndescription: small upkeep\n---\nKeep it small.\n')
    // the engine reads the files again (here through the lead's tools); the page follows at its next redraw
    await s.tool('roles', { action: 'list' })
    await s.tool('kinds', { action: 'list' })
    await s.mode('review')
    await until(() => !!settings()?.roles.some(r => r.name === 'oops') && !!settings()?.kinds.some(k => k.name === 'chore') && settings()?.groups[0]?.settings[0]?.value === 'review', 10_000, 'the files and the mode on the page')
    const p = settings()!
    const roleAt = (name: string) => p.roles.find(r => r.name === name)!
    expect([roleAt('general').source, roleAt('general').path]).toEqual(['built-in', `${PLUGIN_ROOT}/roles/general.md`])
    expect(roleAt('billing')).toMatchObject({ source: 'project', file: '.symcc/roles/billing.md', path: `${repo}/.symcc/roles/billing.md`, model: 'gpt-5.5', skills: ['money-rules'], prompt: '- integer cents' })
    expect(roleAt('tester')).toMatchObject({ source: 'replaced', description: 'our tests', web: true })
    expect(roleAt('oops')).toMatchObject({ source: 'project', warning: "your file can't be read: no description" })
    expect(p.kinds.find(k => k.name === 'chore')).toMatchObject({ source: 'project', body: 'Keep it small.', path: `${repo}/.symcc/kinds/chore.md` })
    expect(p.kinds.find(k => k.name === 'change')!.path).toBe(`${PLUGIN_ROOT}/kinds/change.ts`)
    expect(p.groups.flatMap(g => g.settings).find(x => x.name === 'mode')).toMatchObject({ value: 'review', shown: 'approve merge' })
    expect([p.root, p.workspace, p.projects, p.agents]).toEqual([repo, false, [], { id: 'cursor', name: 'Cursor' }])
    expect(p.safety).toEqual({ toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] })
    // a new board's example scouts: how often each runs, its model, and its file
    const deps = s.view().scouts.find(x => x.name === 'deps')!
    expect([deps.everyMinutes, deps.model, deps.file]).toEqual([1440, 'sonnet', '.symcc/scouts/deps.md'])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, 60_000)

test("the Safety part says what serve runs with: the three switches as serve was started, and the sandbox on, off, or asked for where there is none, with why and the folders it opens", async () => {
  const settingsWith = async (o: Partial<CursorSessionOptions>): Promise<PanelSettings> => {
    const repo = await scratchRepo()
    const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'settings-safety', ...o })
    try {
      await s.command('symcc-init')
      await until(() => !!s.view().settings, 10_000, 'the Settings part')
      return s.view().settings!
    } finally {
      await s.close()
      await rm(repo, { recursive: true, force: true })
    }
  }
  expect((await settingsWith({ toolList: false, checkCalls: false, undoCheck: false })).safety).toEqual({ toolList: false, checkCalls: false, undoCheck: false, sandbox: 'off', writable: [] })
  expect((await settingsWith({ noSandbox: { why: 'Windows has no sandbox tool symcc can use', write: ['/home/u/.npm'] } })).safety).toEqual({ toolList: true, checkCalls: true, undoCheck: true, sandbox: 'none', sandboxWhy: 'Windows has no sandbox tool symcc can use', writable: ['/home/u/.npm'] })
  const on = await settingsWith({ sandbox: { write: ['/home/u/.npm'] }, agents: { id: 'copilot', name: 'GitHub Copilot' } })
  expect([on.safety.sandbox, on.safety.writable, on.agents]).toEqual(['on', ['/home/u/.npm'], { id: 'copilot', name: 'GitHub Copilot' }])
}, 60_000)
