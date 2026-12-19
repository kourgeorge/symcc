// The Settings page's part of serve (../settings.ts, ../session.ts): the board's settings in the board's words, the
// roles and task types with where each comes from, the projects, the scouts' settings and what limits the agents; and
// what the page's changes do, each as the owner, through the engine's own paths (/symcc-settings, /symcc-scout, the
// lead's settings tool with a project). Then the page's own plain parts (../extension/webview/models.ts): the Models
// section's form of a provider, the models a server lists merged into it, and the model menus' groups.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import type { PaneView } from '../../../engine/app/state'
import { builtInKinds, type KindDef, type RoleDef } from '../../../engine/board'
import { choiceNote, settingAbout } from '../../../engine/core/setting-notes'
import { defInput, openCursorSession, type CursorSession, type CursorSessionOptions } from '../session'
import { panelKinds, panelProjects, panelRoles, settingGroups } from '../settings'
import type { BoardPage, PanelSetting, PanelSettings } from '../protocol'
import { PROVIDER_TEMPLATES, providerModelInfos, providersFrom, type Provider } from '../providers'
import { OLD_SERVE, checkAnswer, draftProblems, draftProvider, keyWords, mergeModels, modelDraft, modelGroups, modelsToAdd, providerDraft, templateDraft, type ModelDraft } from '../extension/webview/models'
import { fakeSdk, until, type Turn } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

/** A scratch git repo with one commit, its .symcc/ ignored; at `at` when given (its folder is made). */
async function scratchRepo(at?: string): Promise<string> {
  const repo = at ?? (await mkdtemp('/tmp/symcc-settings-page-'))
  await mkdir(repo, { recursive: true })
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-qm', 'init')
  return realpath(repo)
}

const isLead = (t: Turn) => 'add' in t.agent.tools

/** A session on a scratch repo with a fake SDK whose agents answer at once; `fn` gets it with its repo, the lead's turns and the pages it opened. */
async function withSession(fn: (s: CursorSession, repo: string, x: { leadTurns: () => Turn[]; opened: (BoardPage | undefined)[] }) => Promise<void>, o: Partial<CursorSessionOptions> & { at?: string; git?: boolean } = {}) {
  const repo = o.git === false ? o.at! : await scratchRepo(o.at)
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const opened: (BoardPage | undefined)[] = []
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'settings-page', onOpen: page => void opened.push(page), ...o })
  try {
    await fn(s, repo, { leadTurns: () => sdk.agents.flatMap(a => a.turns).filter(isLead), opened })
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}

/** What the lead reads in its next turn, after the owner's `text` (the notes waiting for it come along, so a first call clears them). */
async function leadReads(s: CursorSession, leadTurns: () => Turn[], text: string): Promise<string> {
  await s.lead.idle()
  await s.message(text)
  await until(() => leadTurns().some(t => t.text.endsWith(text)), 20_000, "the owner's message")
  return leadTurns().find(t => t.text.endsWith(text))!.text
}

/**
 * How many times the lead heard each of `lines` ("The owner changed the settings: ..." lines) in its turns after the
 * owner's `after` message, once each has come. The lines can come in more than one turn: a board update goes out on its
 * own timer and takes the lines waiting then; the rest come with the owner's next prompt (which may reach the lead first).
 */
async function settingLinesHeard(leadTurns: () => Turn[], after: string, lines: readonly string[]): Promise<number[]> {
  const times = () => {
    const turns = leadTurns()
    const heard = turns.slice(turns.findIndex(t => t.text.endsWith(after)) + 1).map(t => t.text).join('\n')
    return lines.map(l => heard.split(`- The owner changed the settings: ${l}`).length - 1)
  }
  await until(() => times().every(n => n > 0), 20_000, 'the lead to hear of every change').catch(() => undefined)
  return times()
}

const ALL_PLAYABLE = ['voice', 'sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off']
const viewOf = (more: Partial<PaneView> = {}) =>
  ({ tasks: [], working: [], scouts: [], mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: 2, archive_days: 14, open_on_start: true, notify_now: 'sound 2', notify_choices: ALL_PLAYABLE, on_here: true, ...more }) as PaneView
const settingOf = (v: PaneView, name: string): PanelSetting => settingGroups(v).flatMap(g => g.settings).find(x => x.name === name)!

test("the board's settings come in the board's categories with their hints, each in the board's words: label, what it does, default, range, its choices with what each means, and its value as stored and as the owner reads it", () => {
  const v = viewOf({ mode: 'review', max_minutes: 90, archive_days: 0, checker: true })
  const groups = settingGroups(v)
  expect(groups.map(g => [g.title, g.hint])).toEqual([
    ['Work', 'How work runs: the mode, how many workers, how long and how often they retry.'],
    ['Checks before merging', 'The tests and checks a change passes before it is merged.'],
    ['Scouts', 'What scouts do with what they find.'],
    ['Board and alerts', 'The board panel and how symcc tells you things.'],
  ])
  expect(groups.map(g => g.settings.map(x => x.name))).toEqual([
    ['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled'],
    ['test_sets', 'test_minutes', 'tests_with_changes', 'checker', 'container'],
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
  expect(settingOf(v, 'test_sets')).toMatchObject({ kind: 'sets', value: '', shown: 'none', isDefault: true })
  const sets = [{ name: 'site', when: ['site/'], commands: ['sh tests/build-site.sh'] }]
  expect(settingOf(viewOf({ test_sets: sets }), 'test_sets')).toMatchObject({ value: JSON.stringify(sets), shown: 'site [site/]: sh tests/build-site.sh', isDefault: false })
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
    ['general', 'built-in', 'src/roles/general.md', '/symcc/src/roles/general.md', ''],
    ['billing', 'project', '.symcc/roles/billing.md', '/work/app/.symcc/roles/billing.md', "name: money is ignored; the role's name is its file name, billing"],
    ['docs', 'replaced', '.symcc/roles/docs.md', '/work/app/.symcc/roles/docs.md', "your file can't be read: no description"],
    ['researcher', 'built-in', 'src/roles/researcher.md', '/symcc/src/roles/researcher.md', ''],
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
    ['change', 'built-in', 'src/kinds/change.ts', '', false],
    ['bug', 'replaced', '.symcc/kinds/bug.md', '', true],
    ['feature', 'built-in', 'src/kinds/feature.ts', '', false],
    ['refactor', 'built-in', 'src/kinds/refactor.ts', '', false],
    ['docs', 'built-in', 'src/kinds/docs.ts', '', false],
    ['investigation', 'built-in', 'src/kinds/investigation.ts', 'investigation', false],
    ['errand', 'built-in', 'src/kinds/errand.ts', 'errand', false],
    ['chore', 'project', '.symcc/kinds/chore.md', 'errand', false],
    ['zzz', 'project', '.symcc/kinds/zzz.md', '', false],
  ])
  expect(kinds[0]!.path).toBe('/symcc/src/kinds/change.ts')
  expect([kinds[1]!.description, kinds[1]!.body, kinds.at(-1)!.warning]).toEqual(['our bugs', 'Fix it.', "your file can't be read: no description"])
})

test("the projects are the board's table, each with its own test sets and how many open tasks name it", () => {
  const task = (id: string, status: string, project?: string) => ({ id, title: id, status, details: '', attempts: 0, created_at: '', updated_at: '', ...(project ? { project } : {}) })
  const v = viewOf({
    projects: { api: { path: '/src/api', test_sets: [{ name: 'always', commands: ['npm test'] }] }, web: { path: '/src/web' } },
    tasks: [task('T-1', 'doing', 'api'), task('T-2', 'todo', 'api'), task('T-3', 'done', 'api'), task('T-4', 'backlog', 'web'), task('T-5', 'todo')] as never,
  })
  expect(panelProjects(v)).toEqual([
    { name: 'api', path: '/src/api', testSets: [{ name: 'always', commands: ['npm test'] }], openTasks: 2 },
    { name: 'web', path: '/src/web', testSets: [], openTasks: 1 },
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
    expect([roleAt('general').source, roleAt('general').path]).toEqual(['built-in', `${PLUGIN_ROOT}/src/roles/general.md`])
    expect(roleAt('billing')).toMatchObject({ source: 'project', file: '.symcc/roles/billing.md', path: `${repo}/.symcc/roles/billing.md`, model: 'gpt-5.5', skills: ['money-rules'], prompt: '- integer cents' })
    expect(roleAt('tester')).toMatchObject({ source: 'replaced', description: 'our tests', web: true })
    expect(roleAt('oops')).toMatchObject({ source: 'project', warning: "your file can't be read: no description" })
    expect(p.kinds.find(k => k.name === 'chore')).toMatchObject({ source: 'project', body: 'Keep it small.', path: `${repo}/.symcc/kinds/chore.md` })
    expect(p.kinds.find(k => k.name === 'change')!.path).toBe(`${PLUGIN_ROOT}/src/kinds/change.ts`)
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

test("a setting changed on the page goes as /symcc-settings NAME VALUE does: the board's file and the page follow, the lead hears of a change to the work; an unknown setting or a value it can't read asks nothing of the board", async () => {
  await withSession(async (s, repo, { leadTurns }) => {
    const board = async () => JSON.parse(await readFile(`${repo}/.symcc/board.json`, 'utf8')) as Record<string, unknown>
    await s.command('symcc-init')
    await leadReads(s, leadTurns, 'hello')
    expect(await s.setting({ name: 'max_parallel', value: '5' })).toEqual({ ok: true, text: 'max_parallel set to 5' })
    const sets = [{ name: 'site', when: ['site/'], commands: ['sh tests/build-site.sh'] }]
    expect((await s.setting({ name: 'test_sets', value: JSON.stringify(sets) })).ok).toBe(true)
    expect((await board()).test_sets).toEqual(sets)
    expect(await s.setting({ name: 'test_sets', value: '[{"name": "site"}]' })).toMatchObject({ ok: false })
    expect((await s.setting({ name: 'test_sets', value: '' })).ok).toBe(true)
    expect((await board()).test_sets).toBe(undefined)
    expect((await s.setting({ name: 'mode', value: 'review' })).text).toMatch(/^mode set to approve merge: /)
    expect(await s.setting({ name: 'checker', value: 'on' })).toEqual({ ok: true, text: 'checker set to on' })
    expect(await s.setting({ name: 'max_parallel', value: 'many' })).toEqual({ ok: false, text: 'max_parallel must be a whole number, 1-8' })
    expect(await s.setting({ name: 'branch', value: 'main' })).toEqual({ ok: false, text: 'There is no setting called branch; settings are: test_sets, test_minutes, max_parallel, max_minutes, auto_retries, archive_days, open_on_start, notify, scout_findings, tests_with_changes, checker, container, mode, enabled' })
    expect([(await board()).max_parallel, (await board()).mode, (await board()).checker]).toEqual([5, 'review', true])
    const shown = (name: string) => s.view().settings?.groups.flatMap(g => g.settings).find(x => x.name === name)
    await until(() => shown('max_parallel')?.value === '5' && shown('checker')?.value === 'on', 10_000, 'the page to show the new values')
    // each change reaches the lead once, none is lost
    await leadReads(s, leadTurns, 'anything new?')
    const told = [
      'max_parallel set to 5',
      'test_sets set to [{"name":"site","when":["site/"],"commands":["sh tests/build-site.sh"]}]',
      'test_sets set to none',
      'mode set to approve merge: ',
      'checker set to on',
    ]
    expect(await settingLinesHeard(leadTurns, 'hello', told)).toEqual(told.map(() => 1))
  })
}, 120_000)

test("a role or task type changed on the page goes as /symcc-settings role|type NAME ... does: add starts from the template with what the page gave, save is one edit of the fields given, on, off, reset and remove; one that can't be made says why and writes nothing, and the page follows", async () => {
  await withSession(async (s, repo) => {
    const file = (f: string) => readFile(`${repo}/.symcc/${f}`, 'utf8')
    await s.command('symcc-init')
    expect(await s.def({ noun: 'role', name: 'billing', action: 'add', fields: { description: 'money code', model: 'gpt-5.5', skills: ['money-rules'], web: true, prose: false, prompt: '- integer cents' } })).toEqual({ ok: true, text: 'added role billing (.symcc/roles/billing.md); it counts from the next worker on' })
    expect(await file('roles/billing.md')).toBe('---\ndescription: money code\nmodel: gpt-5.5\nskills: [money-rules]\ntools: web\n---\n- integer cents\n')
    expect((await s.def({ noun: 'role', name: 'billing', action: 'save', fields: { web: false, prose: true, prompt: '- cents only' } })).ok).toBe(true)
    expect(await file('roles/billing.md')).toBe('---\ndescription: money code\nmodel: gpt-5.5\nskills: [money-rules]\ncode: false\n---\n- cents only\n')
    // a new role with no words of its own is the template the boards start one with
    expect((await s.def({ noun: 'role', name: 'plain', action: 'add' })).ok).toBe(true)
    expect(await file('roles/plain.md')).toContain('description: what this role is for, in a few words')
    // symcc's own role is copied to the project first, then it is the project's in place of symcc's
    expect(await s.def({ noun: 'role', name: 'tester', action: 'save', fields: { model: 'gpt-5.5' } })).toEqual({ ok: true, text: 'saved role tester (.symcc/roles/tester.md) (copied the built-in role to .symcc/roles/tester.md first); it counts from the next worker on' })
    expect((await s.def({ noun: 'role', name: 'tester', action: 'off' })).text).toMatch(/^turned tester off: /)
    await until(() => s.view().settings?.roles.find(r => r.name === 'tester')?.off === true, 10_000, 'tester off on the page')
    expect(s.view().settings!.roles.find(r => r.name === 'tester')).toMatchObject({ source: 'replaced', model: 'gpt-5.5', file: '.symcc/roles/tester.md' })
    expect(await s.def({ noun: 'role', name: 'tester', action: 'reset' })).toEqual({ ok: true, text: 'tester is the built-in role again (your version .symcc/roles/tester.md is deleted); it counts from the next worker on' })
    expect(await s.def({ noun: 'role', name: 'plain', action: 'remove' })).toEqual({ ok: true, text: 'removed role plain (your file .symcc/roles/plain.md is deleted); it counts from the next worker on' })
    // refused, with why, and nothing written
    expect(await s.def({ noun: 'role', name: 'docs', action: 'add', fields: { description: 'ours' } })).toEqual({ ok: false, text: 'a role named docs already exists; use action "edit" to change it' })
    expect((await s.def({ noun: 'role', name: 'general', action: 'remove' })).ok).toBe(false)
    expect(await s.def({ noun: 'role', name: 'general', action: 'save', fields: { description: '  ' } })).toEqual({ ok: false, text: 'description is missing: say in a few words what the role is for' })
    expect(await s.def({ noun: 'role', name: '../x', action: 'add', fields: { description: 'x' } })).toEqual({ ok: false, text: '"../x" is not a valid role name: use letters, digits, - and _ only (no "/" or "..")' })
    expect(await s.def({ noun: 'role', name: 'billing', action: 'rename' as never })).toEqual({ ok: false, text: 'unknown action "rename": use add, save, on, off, reset, remove' })
    expect(await stat(`${repo}/.symcc/roles/docs.md`).then(() => true, () => false)).toBe(false)
    // a task type: its name is lower case, its workflow is saved unless its name fixes it
    expect(await s.def({ noun: 'kind', name: 'Chore', action: 'add', fields: { description: 'small upkeep', body: 'Keep it small.', workflow: 'errand' } })).toEqual({ ok: true, text: 'added task type chore (.symcc/kinds/chore.md); it counts for the next task on' })
    expect(await file('kinds/chore.md')).toBe('---\ndescription: small upkeep\nworkflow: errand\n---\nKeep it small.\n')
    expect((await s.def({ noun: 'kind', name: 'change', action: 'save', fields: { body: 'Ours.', workflow: 'errand' } })).ok).toBe(true)
    expect(await file('kinds/change.md')).toBe('---\ndescription: a general coding task (code, tests, config) when no other task type fits (the default)\n---\nOurs.\n')
    await until(() => {
      const p = s.view().settings
      return !!p && p.roles.find(r => r.name === 'tester')?.source === 'built-in' && !p.roles.some(r => r.name === 'plain') && p.kinds.find(k => k.name === 'chore')?.workflow === 'errand' && p.kinds.find(k => k.name === 'change')?.source === 'replaced'
    }, 10_000, 'the page to show the roles and task types as they are now')
  })
}, 60_000)

test("a role's fields from the page are the roles tool's: web is its tools, prose its code: false, prompt its checklist; a task type's workflow only where its name doesn't fix it", () => {
  expect(defInput('role', 'billing', { description: 'money', model: '', skills: ['a', 'b'], web: true, prose: true, prompt: '- x' })).toEqual({ description: 'money', model: '', skills: ['a', 'b'], tools: ['web'], code: false, checklist: '- x' })
  expect(defInput('role', 'billing', { web: false, prose: false }, ['web'])).toEqual({ tools: [], code: true })
  expect(defInput('role', 'billing', {})).toEqual({})
  expect(defInput('kind', 'chore', { description: 'upkeep', body: 'b', workflow: 'errand', prompt: 'not a kind field' })).toEqual({ description: 'upkeep', body: 'b', workflow: 'errand' })
  expect(defInput('kind', 'investigation', { workflow: 'code' })).toEqual({})
})

test("a project changed on the page goes as the lead's settings tool with a project: added under its folder's name, its test sets set, moved, removed, a taken name or a folder that is no repository refused in the engine's words; the page lists it, and the lead hears of each change", async () => {
  const base = await realpath(await mkdtemp('/tmp/symcc-settings-projects-'))
  const [api, web] = [await scratchRepo(`${base}/api`), await scratchRepo(`${base}/web`)]
  await mkdir(`${base}/board`)
  try {
    await withSession(
      async (s, root, { leadTurns }) => {
        await s.command('symcc-init')
        await leadReads(s, leadTurns, 'hello')
        expect(await s.project({ action: 'add', name: '', path: api })).toEqual({ ok: true, text: `project api added: ${api}` })
        expect(await s.project({ action: 'tests', name: 'api', testSets: [{ name: 'always', commands: ['npm test'] }] })).toEqual({ ok: true, text: 'api: test sets: always [always]: npm test' })
        expect((await s.project({ action: 'add', name: 'api', path: web })).text).toContain("Nothing changed: the project name 'api' is taken")
        expect(await s.project({ action: 'add', name: 'docs', path: `${base}/nowhere` })).toEqual({ ok: false, text: `Nothing changed: ${base}/nowhere does not exist` })
        expect(await s.project({ action: 'add', name: 'notes', path: root })).toEqual({ ok: false, text: `Nothing changed: ${root} is not a git repo` })
        expect(await s.project({ action: 'path', name: 'api', path: web })).toEqual({ ok: true, text: `project api now points at ${web}` })
        await until(() => s.view().settings?.projects[0]?.path === web && !!s.view().settings?.workspace, 10_000, 'the page to list the project')
        expect(s.view().settings!.projects).toEqual([{ name: 'api', path: web, testSets: [{ name: 'always', commands: ['npm test'] }], openTasks: 0 }])
        await leadReads(s, leadTurns, 'anything new?')
        const told = [`project api added: ${api}`, 'api: test sets: always [always]: npm test', `project api now points at ${web}`]
        expect(await settingLinesHeard(leadTurns, 'hello', told)).toEqual(told.map(() => 1))
        expect(await s.project({ action: 'tests', name: 'nope', testSets: [] })).toMatchObject({ ok: false })
        expect(await s.project({ action: 'remove', name: 'api' })).toEqual({ ok: true, text: 'project api removed' })
        await until(() => s.view().settings?.projects.length === 0, 10_000, 'the project gone from the page')
      },
      { at: `${base}/board`, git: false },
    )
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}, 120_000)

test("a scout changed on the page goes as /symcc-scout NAME ... does: paused, resumed, its timer, model, findings and projects; one the scout doesn't take says why and is not ok, and the page follows", async () => {
  await withSession(async s => {
    await s.command('symcc-init')
    const bugs = () => s.view().scouts.find(x => x.name === 'bugs')
    expect(await s.scoutSet({ name: 'bugs', field: 'resume' })).toEqual({ ok: true, text: 'bugs resumed: it runs every 4 hours again' })
    // a scout run may be going when this runs (the engine can start one at once), and then the text adds that its run finishes first
    const paused = await s.scoutSet({ name: 'bugs', field: 'pause' })
    expect(paused.ok).toBe(true)
    expect(paused.text.replace('; the run going now finishes first', '')).toBe("bugs paused: it doesn't run on its timer until you resume it (run now still runs it)")
    expect(await s.scoutSet({ name: 'bugs', field: 'every', value: '30' })).toEqual({ ok: true, text: 'saved scout bugs (.symcc/scouts/bugs.md): runs every 30 min' })
    expect(await s.scoutSet({ name: 'bugs', field: 'model', value: 'gpt-5.5' })).toEqual({ ok: true, text: 'saved scout bugs (.symcc/scouts/bugs.md): runs every 30 min, model gpt-5.5' })
    expect(await s.scoutSet({ name: 'bugs', field: 'findings', value: 'backlog' })).toEqual({ ok: true, text: 'saved scout bugs (.symcc/scouts/bugs.md): runs every 30 min, model gpt-5.5, findings → backlog' })
    await until(() => bugs()?.everyMinutes === 30 && bugs()?.model === 'gpt-5.5' && bugs()?.findings === 'backlog' && bugs()?.paused === true, 10_000, 'the page to show the scout as set')
    expect((await s.scoutSet({ name: 'bugs', field: 'model' })).ok).toBe(true)
    expect((await s.scoutSet({ name: 'bugs', field: 'findings', value: '' })).ok).toBe(true)
    await until(() => !!bugs() && bugs()!.model === undefined && bugs()!.findings === undefined, 10_000, 'the model and findings cleared')
    expect(await s.scoutSet({ name: 'bugs', field: 'projects', value: 'api' })).toEqual({ ok: false, text: 'projects refused: unknown project "api": the board\'s projects are (none: this board has no projects)' })
    expect(await s.scoutSet({ name: 'bugs', field: 'every', value: 'often' })).toEqual({ ok: false, text: 'every_minutes must be a whole number: 0 for only on demand, or 1 or more' })
    expect((await s.scoutSet({ name: 'nope', field: 'pause' })).ok).toBe(false)
    expect(await s.scoutSet({ name: '../x', field: 'pause' })).toEqual({ ok: false, text: '"../x" is not a scout name: use only letters, digits, ., - and _' })
    expect((await s.scoutSet({ name: 'bugs', field: 'new' as never, value: 'look around' })).ok).toBe(false)
    expect(bugs()?.everyMinutes).toBe(30)
  })
}, 60_000)

test('T-1826: the Settings page\'s Cron saves to the scout\'s file and shows "weekdays at 9:00"; none removes it; a bad cron says what the lead\'s tool says; Instructions go as /symcc-scout NAME prompt', async () => {
  await withSession(async (s, root) => {
    await s.command('symcc-init')
    const bugs = () => s.view().scouts.find(x => x.name === 'bugs')
    const file = () => readFile(`${root}/.symcc/scouts/bugs.md`, 'utf8')
    expect((await s.scoutSet({ name: 'bugs', field: 'every', value: '0' })).ok).toBe(true)
    const set = await s.scoutSet({ name: 'bugs', field: 'cron', value: '0 9 * * 1-5' })
    expect(set.ok).toBe(true)
    expect(set.text).toContain('weekdays at 9:00')
    expect(await file()).toContain('cron: 0 9 * * 1-5')
    await until(() => bugs()?.cron === '0 9 * * 1-5' && bugs()?.every === 'weekdays at 9:00', 10_000, 'the page to show the cron')
    expect(await s.scoutSet({ name: 'bugs', field: 'cron', value: '0 9 *' })).toEqual({ ok: false, text: 'cron must be 5 fields (minute hour day-of-month month day-of-week), e.g. 0 9 * * 1-5 for weekdays at 9:00; "" removes it' })
    expect(await s.scoutSet({ name: 'bugs', field: 'cron', value: '0 0 31 2 *' })).toEqual({ ok: false, text: 'cron 0 0 31 2 * never happens (no such date); "" removes it' })
    expect(await file()).toContain('cron: 0 9 * * 1-5')
    expect((await s.scoutSet({ name: 'bugs', field: 'cron', value: '' })).ok).toBe(true)
    expect(await file()).not.toContain('cron:')
    await until(() => !!bugs() && bugs()!.cron === undefined, 10_000, 'the cron gone from the page')
    expect(await s.command('symcc-scout', 'bugs prompt Look for slow tests.')).toContain('saved scout bugs')
    expect(await file()).toContain('Look for slow tests.')
    await until(() => bugs()?.prompt === 'Look for slow tests.', 10_000, 'the page to show the new instructions')
  })
}, 60_000)

test("in a folder with no board yet the page's changes are refused in the engine's words, and nothing is written there; /symcc-settings opens the board panel at its Settings page", async () => {
  await withSession(async (s, repo, { opened }) => {
    const notSetUp = { ok: false, text: 'no symcc board in this folder · /symcc-init to create one here' }
    expect(await s.setting({ name: 'max_parallel', value: '5' })).toEqual(notSetUp)
    expect(await s.def({ noun: 'role', name: 'billing', action: 'add', fields: { description: 'money code' } })).toEqual(notSetUp)
    expect(await s.project({ action: 'add', name: 'api', path: repo })).toEqual(notSetUp)
    expect(await s.scoutSet({ name: 'bugs', field: 'pause' })).toEqual(notSetUp)
    expect(await stat(`${repo}/.symcc`).then(() => true, () => false)).toBe(false)
    await s.command('symcc-init')
    opened.length = 0
    await s.message('/symcc-settings')
    await s.message('/symcc')
    expect(opened).toEqual(['settings', undefined])
  })
}, 60_000)

const lab: Provider = {
  id: 'lab',
  name: 'Lab vLLM',
  type: 'openai',
  baseUrl: 'http://localhost:8000/v1',
  headers: { 'X-Team': 'infra' },
  models: [{ id: 'Qwen/Qwen3-32B', name: 'Qwen3 32B', contextTokens: 131072, efforts: ['low', 'medium', 'high'] }, { id: 'gpt-oss', vision: true }],
}

test("the Models section's form holds a provider as symcc.providers keeps it and saves it back the same; a new one starts from its template, with an id no other provider has", () => {
  expect(draftProvider(providerDraft(lab))).toEqual(lab)
  expect(draftProvider(providerDraft({ ...lab, off: true }), true)).toEqual({ ...lab, off: true })
  // what the page sends is what the extension keeps: providersFrom changes nothing of it
  expect(providersFrom([draftProvider(providerDraft(lab))])).toEqual({ providers: [lab], problems: [] })
  const d = providerDraft(lab)
  const edited = draftProvider({ ...d, name: ' ', baseUrl: 'http://localhost:8000/v1/', wireApi: 'responses', azureApiVersion: '2025-04-01-preview', headers: [...d.headers, { name: ' ', value: '' }], models: [{ ...d.models[0]!, name: 'Qwen/Qwen3-32B', contextTokens: ' 4096 ', outputTokens: '0' }] })
  expect(edited).toEqual({ id: 'lab', name: 'lab', type: 'openai', baseUrl: 'http://localhost:8000/v1', wireApi: 'responses', headers: { 'X-Team': 'infra' }, models: [{ id: 'Qwen/Qwen3-32B', contextTokens: 4096, efforts: ['low', 'medium', 'high'] }] })
  // only Azure keeps an API version; Anthropic and Google take no wire API
  expect(draftProvider({ ...d, type: 'azure', azureApiVersion: '2025-04-01-preview' }).azureApiVersion).toBe('2025-04-01-preview')
  expect(draftProvider({ ...d, type: 'anthropic', wireApi: 'responses' }).wireApi).toBe(undefined)
  const template = (id: string) => PROVIDER_TEMPLATES.find(t => t.id === id)!
  expect(templateDraft(template('openai'), ['lab'])).toEqual({ id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', wireApi: 'responses', azureApiVersion: '', headers: [], models: [] })
  expect(templateDraft(template('ollama'), ['ollama', 'ollama-2']).id).toBe('ollama-3')
  // a server of the owner's own is theirs to name
  expect([templateDraft(template('compatible'), []).id, templateDraft(template('compatible'), []).name]).toEqual(['', ''])
})

test("the form says what stops a save, field by field: an id taken, reserved or malformed (only while the provider is new), an address left as the template's or no http address, a header that carries a key, a model with no id, listed twice or with tokens that are no number", () => {
  const d = providerDraft(lab)
  expect(draftProblems(d, ['azure'], false)).toEqual({})
  // a saved provider's id can't change, so it isn't checked again
  expect(draftProblems(d, ['lab'], false)).toEqual({})
  expect(draftProblems({ ...d, id: '' }, [], true).id).toBe('Give it an id: 1 to 40 lower-case letters, digits and -.')
  expect(draftProblems(d, ['lab'], true).id).toBe('A provider is named "lab" already.')
  expect(draftProblems({ ...d, id: 'cursor' }, [], true).id).toBe('"cursor" names something else in symcc: choose another name.')
  expect(draftProblems({ ...d, id: 'Lab' }, [], true).id).toMatch(/^"Lab" can't name a provider: /)
  const at = (baseUrl: string) => draftProblems({ ...d, baseUrl }, [], false).baseUrl
  expect([at('https://<host>/v1'), at('ftp://llm.example.com'), at('llm.example.com'), at('https://me:pw@llm.example.com/v1'), at(' ')]).toEqual([
    'Put the real address in place of <host>.',
    'Use an http or https address, such as https://llm.example.com/v1.',
    'Use an http or https address, such as https://llm.example.com/v1.',
    "The address holds a user name or password: keep the key in the provider's key instead.",
    'Give the address of its API.',
  ])
  const headers = (...h: [string, string][]) => draftProblems({ ...d, headers: h.map(([name, value]) => ({ name, value })) }, [], false).headers
  expect(headers(['authorization', 'Bearer x'])).toBe("Header authorization is left out: a key goes in the provider's key, kept in the editor's secret storage.")
  expect([headers(['', 'x']), headers(['X-Team', 'a'], ['x-team', 'b']), headers(['X-Team', 'a'])]).toEqual(['Each header needs a name.', 'Two headers have the same name.', undefined])
  const models = (...m: Partial<ModelDraft>[]) => draftProblems({ ...d, models: m.map(x => ({ ...modelDraft({ id: 'm' }), ...x })) }, [], false).models
  expect([models({ id: ' ' }), models({ id: 'a' }, { id: 'a' }), models({ id: 'a', contextTokens: 'lots' }), models({ id: 'a', outputTokens: '128k' }), models({ id: 'a', contextTokens: '8192' })]).toEqual([
    'Each model needs its id, as the server knows it.',
    'Model a is listed twice.',
    "Give a's tokens as a whole number, or leave them empty.",
    "Give a's tokens as a whole number, or leave them empty.",
    undefined,
  ])
})

test("the models a server lists merge into the form: the ticked ones come after the owner's, which keep the owner's words and take the server's only where left empty; the chooser lists only what the form lacks, found by id or name", () => {
  const have = [modelDraft({ id: 'qwen3', name: 'Mine' }), modelDraft({ id: 'llama' })]
  const listed = [{ id: 'qwen3', name: 'Qwen 3', contextTokens: 131072 }, { id: 'llama', name: 'Llama', contextTokens: 8192, outputTokens: 2048 }, { id: 'gemma', name: 'Gemma 3', vision: true }, { id: 'phi' }]
  expect(mergeModels(have, listed, ['gemma', 'qwen3'])).toEqual([
    { id: 'qwen3', name: 'Mine', contextTokens: '131072', outputTokens: '', vision: false, efforts: [] },
    { id: 'llama', name: 'Llama', contextTokens: '8192', outputTokens: '2048', vision: false, efforts: [] },
    { id: 'gemma', name: 'Gemma 3', contextTokens: '', outputTokens: '', vision: true, efforts: [] },
  ])
  expect(mergeModels([], listed, [])).toEqual([])
  expect(modelsToAdd(have, listed).map(m => m.id)).toEqual(['gemma', 'phi'])
  expect(modelsToAdd(have, listed, 'GEMMA 3').map(m => m.id)).toEqual(['gemma'])
  expect(modelsToAdd(have, listed, 'qwen')).toEqual([])
})

test("a provider's key in words, a check's answer (a serve from before checks sends no steps first), and the model menus' groups: the account's models, then each provider's that is on, under its name", () => {
  expect([
    keyWords({ type: 'openai', baseUrl: 'http://localhost:11434/v1' }, false),
    keyWords({ type: 'openai', baseUrl: 'http://127.0.0.1:8000/v1' }, false),
    keyWords({ type: 'openai', baseUrl: 'https://llm.example.com/v1' }, false),
    keyWords({ type: 'openai', baseUrl: 'https://api.openai.com/v1' }, false),
    keyWords({ type: 'azure', baseUrl: 'https://name.openai.azure.com' }, false),
    keyWords({ type: 'anthropic', baseUrl: 'https://api.anthropic.com' }, true),
  ]).toEqual([{ text: 'No key needed' }, { text: 'No key needed' }, { text: 'No key' }, { text: 'No key', warn: true }, { text: 'No key', warn: true }, { text: 'Key set' }])
  const step = (ok: boolean) => ({ step: 'Key', ok, text: '' })
  expect(checkAnswer({ ok: true, text: 'Found 3 models.' }, [step(true)])).toEqual({ text: 'Found 3 models.', bad: false })
  expect(checkAnswer({ ok: true, text: 'The check stopped at the key.' }, [step(true), step(false)])).toEqual({ text: 'The check stopped at the key.', bad: true })
  expect(checkAnswer({ ok: false, text: 'symcc restarted; try again.' }, null)).toEqual({ text: 'symcc restarted; try again.', bad: true })
  expect([checkAnswer({ ok: true, text: '' }, null), checkAnswer({ ok: false, text: 'unknown message: provider-check' }, null)]).toEqual([
    { text: OLD_SERVE, bad: true },
    { text: OLD_SERVE, bad: true },
  ])
  const own = providerModelInfos([lab, { ...lab, id: 'azure', name: 'Azure', models: [{ id: 'gpt-5-mini' }] }, { ...lab, id: 'off', name: 'Off', off: true }])
  const account = [{ id: 'auto', label: 'Auto', options: [], variants: [] }]
  expect(modelGroups([own[0]!, ...account, ...own.slice(1)]).map(g => [g.provider ?? '', g.models.map(m => m.id)])).toEqual([
    ['', ['auto']],
    ['Lab vLLM', ['lab/Qwen/Qwen3-32B', 'lab/gpt-oss']],
    ['Azure', ['azure/gpt-5-mini']],
  ])
  expect(modelGroups(account)).toEqual([{ models: account }])
  expect(modelGroups([])).toEqual([])
})

test('T-6: per-role (including checker) and per-scout agents + model settings persist through def and scoutSet and appear on the Settings view', async () => {
  expect(defInput('role', 'billing', { description: 'money', agents: 'copilot', model: 'gpt-5-mini' })).toEqual({
    description: 'money',
    agents: 'copilot',
    model: 'gpt-5-mini',
  })
  expect(defInput('role', 'billing', { agents: '' })).toEqual({ agents: '' })

  await withSession(async (s, repo) => {
    const file = (f: string) => readFile(`${repo}/.symcc/${f}`, 'utf8')
    await s.command('symcc-init')

    // Add a project role with both agents and model
    expect((await s.def({ noun: 'role', name: 'billing', action: 'add', fields: { description: 'money code', agents: 'copilot', model: 'gpt-5-mini' } })).ok).toBe(true)
    expect(await file('roles/billing.md')).toContain('agents: copilot')
    expect(await file('roles/billing.md')).toContain('model: gpt-5-mini')
    await until(() => s.view().settings?.roles.find(r => r.name === 'billing')?.agents === 'copilot', 10_000, 'billing agents on view')
    expect(s.view().settings!.roles.find(r => r.name === 'billing')).toMatchObject({ agents: 'copilot', model: 'gpt-5-mini' })

    // Override built-in checker role with agents + model, then clear agents
    expect((await s.def({ noun: 'role', name: 'checker', action: 'save', fields: { agents: 'copilot', model: 'gpt-5-mini' } })).ok).toBe(true)
    await until(() => s.view().settings?.roles.find(r => r.name === 'checker')?.agents === 'copilot', 10_000, 'checker agents on view')
    expect(s.view().settings!.roles.find(r => r.name === 'checker')).toMatchObject({ source: 'replaced', agents: 'copilot', model: 'gpt-5-mini' })
    expect((await s.def({ noun: 'role', name: 'checker', action: 'save', fields: { agents: '' } })).ok).toBe(true)
    await until(() => s.view().settings?.roles.find(r => r.name === 'checker')?.agents === undefined, 10_000, 'checker agents cleared')

    // Set scout agents + model via scoutSet and clear agents back to default
    const bugs = () => s.view().scouts.find(x => x.name === 'bugs')
    expect((await s.scoutSet({ name: 'bugs', field: 'agents', value: 'copilot' })).ok).toBe(true)
    expect((await s.scoutSet({ name: 'bugs', field: 'model', value: 'gpt-5-mini' })).ok).toBe(true)
    await until(() => bugs()?.agents === 'copilot' && bugs()?.model === 'gpt-5-mini', 10_000, 'scout agents and model on view')
    expect(await file('scouts/bugs.md')).toContain('agents: copilot')
    expect((await s.scoutSet({ name: 'bugs', field: 'agents', value: '' })).ok).toBe(true)
    await until(() => !!bugs() && bugs()!.agents === undefined, 10_000, 'scout agents cleared')
  })
}, 60_000)
