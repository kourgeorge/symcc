import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { inProject } from './project'
import { ran, readText } from './fakes'
import { parseSettingsCommand, applySettings, emptyBoard, matchesWhen, cleanTestSets, testPlan } from '../engine/board'

/** A fake board.json: a save (write to a temp file, then mv over it) is kept, so the next read sees it. */
function setup(on: On, board: Record<string, unknown>) {
  const files: Record<string, string | null> = { '/board.json': JSON.stringify(board), '/board.lock': null, '/scouts.json': null }
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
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
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    const [src, dest] = argv.slice(-2)
    if (argv[0] === 'mv' && src! in temp && fileOf(dest!)) files[fileOf(dest!)!] = temp[src!]!
    return { value: ran() }
  })
  // the project folder (tool calls need it, see findRoot)
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return files
}

const call = async ($: { tool: { call(a: never): Promise<unknown> } }, args: Record<string, unknown>) => {
  const r = (await $.tool.call({ tool: 'mcp__symcc__settings', ...args } as never)) as { result?: string } | string
  return String(typeof r === 'string' ? r : r?.result ?? '')
}

test('settings with no params lists every setting with its value and default, incl. notify', async ($, on) => {
  setup(on, { tasks: [], max_parallel: 5, notify: 'sound 1', test_sets: [{ name: 'always', commands: ['npm test'] }] })
  const out = await call($, {})
  for (const name of ['mode', 'test_sets', 'max_parallel', 'max_minutes', 'auto_retries', 'archive_days', 'open_on_start', 'notify', 'enabled']) expect(out).toMatch(new RegExp(`^${name}: `, 'm'))
  expect(out).toContain('max_parallel: 5 (default 3')
  expect(out).toContain('test_sets: always [always]: npm test (default none')
  expect(out).not.toContain('test_commands')
  expect(out).toMatch(/^notify: sound 1 \(default .*this machine can play: /m)
  expect(out).not.toContain('nothing changed')
})

test('settings still changes a setting, and the list shows the new value', async ($, on) => {
  const files = setup(on, { tasks: [] })
  expect(await call($, { max_parallel: 4 })).toContain('up to 4 at once')
  expect(JSON.parse(files['/board.json']!).max_parallel).toBe(4)
  expect(await call($, {})).toContain('max_parallel: 4 (default 3')
})

test('T-1317: test_sets is listed under "Checks before merging" (default none), set by the tool and by /symcc-settings; test_commands is refused', async ($, on) => {
  const files = setup(on, { tasks: [] })
  let out = await call($, {})
  expect(out).toMatch(/^test_sets: none \(default none/m)
  expect(out).not.toContain('docs_test_commands')
  expect(out.indexOf('test_sets:')).toBeGreaterThan(out.indexOf('Checks before merging'))
  expect(out.indexOf('test_sets:')).toBeLessThan(out.indexOf('Workers'))
  const set = { name: 'site', when: ['site/'], commands: ['sh tests/build-site.sh'] }
  expect(await call($, { test_sets: [set] })).toContain('test sets: site [site/]: sh tests/build-site.sh')
  const saved = JSON.parse(files['/board.json']!)
  expect(saved.test_sets).toEqual([set])
  expect(saved.test_commands).toBe(undefined)
  expect(await call($, { test_commands: ['npm test'] })).toContain("test_commands is not a setting")
  out = await call($, {})
  expect(out).toMatch(/^test_sets: site \[site\/\]: sh tests\/build-site.sh \(default none/m)
  expect(parseSettingsCommand(`test_sets ${JSON.stringify([set])}`)).toEqual({ kind: 'set', setting: 'test_sets', input: { test_sets: [set] } })
  expect(parseSettingsCommand('test_sets none')).toEqual({ kind: 'set', setting: 'test_sets', input: { test_sets: [] } })
  expect(parseSettingsCommand('test_sets nonsense').kind).toBe('bad')
})

test('T-1318: a bad test_sets is refused with a clear message and nothing changes', async ($, on) => {
  const files = setup(on, { tasks: [], test_sets: [{ name: 'always', commands: ['npm test'] }] })
  const before = files['/board.json']
  const out1 = await call($, { test_sets: [{ name: 'site', when: 'site/', commands: ['x'] }] })
  expect(out1).toContain('test_sets must be a list')
  expect(out1).toContain('"site"')
  expect(files['/board.json']).toBe(before)
  expect(await call($, { test_sets: [{ commands: ['x'] }] })).toContain('test_sets must be a list')
  expect(await call($, { test_sets: 'oops' })).toContain('test_sets must be a list')
  expect(await call($, { max_parallel: 2, test_sets: [{ commands: ['x'] }] })).toContain('test_sets must be a list')
  expect(files['/board.json']).toBe(before)
})

test('T-1447: a test set with no commands (or blank ones) is refused, naming it; [] still clears', async ($, on) => {
  const files = setup(on, { tasks: [], test_sets: [{ name: 'always', commands: ['npm test'] }] })
  const before = files['/board.json']
  for (const commands of [[], ['  ']]) {
    const out = await call($, { test_sets: [{ name: 'all', commands }] })
    expect(out).toContain('test set 1 "all" has no commands')
    const p = await call($, { project: 'client', test_sets: [{ name: 'all', commands }] })
    expect(p).toContain('test set 1 "all" has no commands')
    expect(files['/board.json']).toBe(before)
  }
  expect(await call($, { test_sets: [] })).toContain('test sets: none')
  expect(JSON.parse(files['/board.json']!).test_sets).toBe(undefined)
})

test('T-1375: the settings tool refuses two test sets with the same name (trimmed) and changes nothing', async ($, on) => {
  const files = setup(on, { tasks: [], test_sets: [{ name: 'always', commands: ['npm test'] }] })
  const before = files['/board.json']
  const out = await call($, { test_sets: [{ name: 'site', commands: ['a'] }, { name: ' site ', commands: ['b'] }] })
  expect(out).toContain('Nothing changed: Two sets have the same name ("site")')
  expect(files['/board.json']).toBe(before)
  expect(await call($, { test_sets: [{ name: 'site', commands: ['a'] }, { name: 'docs', commands: ['b'] }] })).toContain('test sets:')
})

test('T-1318: applySettings leaves test_sets alone for a bad value; matchesWhen and cleanTestSets limits', () => {
  const set = { name: 'site', when: ['site/'], commands: ['x'] }
  const b = { ...emptyBoard(), test_sets: [set] }
  expect(applySettings(b, { test_sets: 'oops' }).board.test_sets).toEqual([set])
  expect(applySettings(b, { test_sets: 'oops' }).changes).toEqual([])
  expect(matchesWhen('./site/', 'site/a.js')).toBe(true)
  expect(matchesWhen('site', 'site/a.js')).toBe(true)
  expect(matchesWhen('site', 'sitemap.xml')).toBe(false)
  expect(matchesWhen('', 'site/a.js')).toBe(false)
  expect(matchesWhen('README.md', 'README.md')).toBe(true)
  // T-1441: globs work like a task's files
  expect(matchesWhen('src/**', 'src/a.ts')).toBe(true)
  expect(matchesWhen('src/**', 'docs/x.md')).toBe(false)
  expect(matchesWhen('*.ts', 'b.ts')).toBe(true)
  expect(matchesWhen('*.ts', 'docs/x.md')).toBe(false)
  const plan = (when: string[], f: string) => testPlan({ test_sets: [{ name: 'x', when, commands: ['c'] }] }, null, [f])[0]!.ran
  expect(plan(['src/**'], 'src/a.ts')).toBe(true)
  expect(plan(['*.ts'], 'b.ts')).toBe(true)
  expect(plan(['src/**', '*.ts'], 'docs/x.md')).toBe(false)
  expect(plan(['', '  '], 'docs/x.md')).toBe(true)
  expect(cleanTestSets([{ name: 'x', when: ['', '  '], commands: ['c'] }]).sets).toEqual([{ name: 'x', commands: ['c'] }])
  // T-1442: "." and "./" mean the whole project
  expect(plan(['.'], 'src/a.ts')).toBe(true)
  expect(plan(['./'], 'docs/x.md')).toBe(true)
  expect(cleanTestSets([{ name: 'x', when: ['.', 'site/'], commands: ['c'] }]).sets).toEqual([{ name: 'x', commands: ['c'] }])
  // more than 10 sets: only the first 10 are kept, and the note says so
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `s${i}`, commands: ['x'] }))
  const m = cleanTestSets(many)
  expect(m.sets.map(s => s.name)).toEqual(many.slice(0, 10).map(s => s.name))
  expect(m.cut).toContain('only the first 10 sets')
  // more than 5 commands in a set: only the first 5 are kept, and the note says so
  const c = cleanTestSets([{ name: 'a', commands: ['1', '2', '3', '4', '5', '6', '7'] }])
  expect(c.sets[0]!.commands).toEqual(['1', '2', '3', '4', '5'])
  expect(c.cut).toContain('only the first 5 commands')
})

test('T-510: test_minutes is listed under "Checks before merging" (default 10), can be set, and a bad value is refused', async ($, on) => {
  const files = setup(on, { tasks: [] })
  let out = await call($, {})
  expect(out).toMatch(/^test_minutes: 10 \(default 10/m)
  expect(out.indexOf('test_minutes:')).toBeGreaterThan(out.indexOf('Checks before merging'))
  expect(out.indexOf('test_minutes:')).toBeLessThan(out.indexOf('Workers'))
  expect(await call($, { test_minutes: 20 })).toContain('each test command may run 20 min before merging')
  expect(JSON.parse(files['/board.json']!).test_minutes).toBe(20)
  expect(await call($, {})).toMatch(/^test_minutes: 20 \(default 10/m)
  for (const [bad, cut] of [[0, 1], [121, 120], [2.5, 3], [-3, 1]] as const) {
    const r = await call($, { test_minutes: bad })
    expect(r).toContain(`each test command may run ${cut} min before merging`)
    if (bad !== 2.5) expect(r).toContain(`cut from ${bad} to the limit: test_minutes must be 1-120`)
    expect(JSON.parse(files['/board.json']!).test_minutes).toBe(cut)
  }
})
