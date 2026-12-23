import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import { SETTING_GROUPS, groupSummaryParts, listKeys, bandLeads } from '../engine/board'
import { keysFor } from './task-keys'
import { arrowTarget } from '../hosts/claude/ui/arrows'
import { ran, slash, print } from './fakes'
import { esc, stateOf, PANE, keyLines, task, scout, fakeFiles, ROLE_FILES, lines, COMPOSE, OFF_CASES, listScouts, scoutFiles, arrowKeys } from './pane-kit'

test('Settings groups start closed with the first heading focused; Enter opens and closes one; a closed one shows its summary and ↑↓ skip its rows; it stays open after leaving the page', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'One')], working: [], scouts: [], mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: 2, notify: 'off', notify_choices: ['off'] } } })
  fakeFiles(on, ROLE_FILES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-settings' })
  const isStop = (k: string) => k.startsWith('group:') || k.startsWith('setting:') || k === 'settings-roles' || k === 'settings-kinds'
  const stops = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key ?? '')).filter(isStop)
  // all closed: only the 5 headings, each a focusable row with its summary; the first one has the focus
  expect(await stops()).toEqual(SETTING_GROUPS.map(g => `group:${g.title}`))
  const work = await ui.find({ key: 'group:Work' })
  expect(work?.props.plain).toBe(true)
  expect(work?.props.autoFocus).toBe(true)
  expect((await ui.find({ key: 'group:Scouts' }))?.props.autoFocus).toBeUndefined()
  expect(work?.props.label).toBe('▸ Work · auto merge · 3 at onc…')
  expect(await ui.find({ type: 'Text', text: /^▸ Work\s+$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'auto merge · 3 at onc…' })).toBeDefined()
  expect(String((await ui.find({ key: 'group:Workers' }))?.props.label)).toMatch(/^▸ Workers · \d+ roles?/)
  expect(await ui.find({ key: 'setting:mode' })).toBeUndefined()
  // Enter opens Work: its rows show under "▾ Work"; ↑↓ go from its last row to the next heading, past nothing hidden
  await ui.press({ key: 'group:Work' })
  expect((await ui.find({ key: 'group:Work' }))?.props.label).toBe('▾ Work')
  const open = await stops()
  expect(open).toEqual(['group:Work', 'setting:mode', 'setting:max_parallel', 'setting:max_minutes', 'setting:auto_retries', 'setting:enabled', ...SETTING_GROUPS.slice(1).map(g => `group:${g.title}`)])
  expect(arrowTarget(open, 'setting:enabled', 1)).toBe('group:Checks before merging')
  expect(arrowTarget(open, 'group:Checks before merging', 1)).toBe('group:Workers')
  // a setting's pick list opens inside its open group, as before
  await ui.press({ key: 'setting:mode' })
  expect(await ui.find({ key: 'pick:review' })).toBeDefined()
  await ui.press({ key: 'setting-cancel' })
  // leaving the page and coming back keeps Work open and the rest closed
  await ui.press({ key: 'tab-tasks' })
  expect(await ui.find({ key: 'T-1' })).toBeDefined()
  await ui.press({ key: 'tab-settings' })
  expect(await stops()).toEqual(open)
  // Enter again closes it
  await ui.press({ key: 'group:Work' })
  expect(await ui.find({ key: 'setting:mode' })).toBeUndefined()
  expect((await ui.find({ key: 'group:Work' }))?.props.label).toMatch(/^▸ Work · /)
  await ui.unmount()
})

test('a closed group summary is cut to fit', () => {
  const work = SETTING_GROUPS[0]!
  expect(groupSummaryParts(work, { mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: 2 }, 80)).toEqual({ title: 'Work', values: ' · auto merge · 3 at once · 45 min · 2 retries' })
  expect(groupSummaryParts(work, { mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: 2 }, 20)).toEqual({ title: 'Work', values: ' · auto merge ·…' })
  expect(groupSummaryParts(work, { mode: 'auto', enabled: false }, 80).values).toContain('disabled')
  const board = SETTING_GROUPS.find(g => g.title === 'Board and alerts')!
  expect(groupSummaryParts(board, { archive_days: 0 }, 80).values).toContain('never archive')
  expect(groupSummaryParts(board, { archive_days: 0 }, 80).values).not.toContain('archive after')
  expect(groupSummaryParts(board, { archive_days: 1 }, 100).values).toContain('archive after 1 day')
  // a long title is kept whole even when narrow; the values that don't fit are left out
  const checks = SETTING_GROUPS.find(g => g.title === 'Checks before merging')!
  expect(groupSummaryParts(checks, { test_sets: [{ name: 'always', commands: ['npm test'] }] }, 20)).toEqual({ title: 'Checks before merging', values: '' })
  expect(groupSummaryParts(checks, { test_sets: [{ name: 'always', commands: ['npm test'] }] }, 21)).toEqual({ title: 'Checks before merging', values: '' })
  // test sets counted in plain words: no brackets or quotes
  const two = groupSummaryParts(checks, { test_sets: [{ name: 'always', commands: ['claude plugin test .', 'sh scripts/typecheck.sh'] }, { name: 'site', when: ['site/'], commands: ['sh tests/build-site.sh'] }] }, 90)
  expect(two).toEqual({ title: 'Checks before merging', values: ' · 2 test sets · tests 10 min · untested: ask · checker off' })
  expect(two.values).not.toMatch(/[[\]"]/)
  expect(groupSummaryParts(checks, { test_sets: [{ name: 'always', commands: ['claude plugin test .'] }] }, 80).values).toMatch(/^ · 1 test set · /)
  expect(groupSummaryParts(checks, { }, 80).values).toContain(' · no tests · ')
})

test('a closed group heading draws its title bold in the text colour and its values dim; an open one is bold', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto', max_parallel: 3, test_sets: [{ name: 'always', commands: ['claude plugin test .', 'sh scripts/typecheck.sh'] }] } } })
  fakeFiles(on, ROLE_FILES)
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-settings' })
  const title = await ui.find({ type: 'Text', text: /^▸ Work\s+$/ })
  expect(title?.props.bold).toBe(true)
  expect(title?.props.color).toBe('text')
  const values = await ui.find({ type: 'Text', text: /^auto merge · 3 at/ })
  expect(values?.props.color).toBe('inactive')
  expect(values?.props.bold).toBeFalsy()
  const checks = await ui.find({ key: 'group:Checks before merging' })
  expect(checks?.text).toMatch(/^▸ Checks before merging {3}1 test set/)
  expect(checks?.text).not.toMatch(/[[\]"]/)
  await ui.press({ key: 'group:Work' })
  const open = await ui.find({ type: 'Text', text: /^▾ Work$/ })
  expect(open?.props.bold).toBe(true)
  await ui.unmount()
})

test('the Settings key line says "Enter open/close" on a group heading and "Enter change" on a setting row', async ($, on) => {
  stateOf(on, { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto' } } })
  fakeFiles(on, ROLE_FILES)
  const keys = arrowKeys($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const heading = /^Enter open\/close · ↑↓ move/
  const change = /^Enter change · ↑↓ move/
  await ui.press({ key: 'tab-settings' })
  // the focus is not known yet (or is on a tab button): the normal page hint, not "open/close"
  expect(await ui.find({ type: 'Text', text: change })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: heading })).toBeUndefined()
  await keys.focus('tab-settings')
  expect(await ui.find({ type: 'Text', text: change })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: heading })).toBeUndefined()
  // a group heading gets the focus: "Enter open/close"
  await keys.focus('group:Work')
  expect(await ui.find({ type: 'Text', text: heading })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: change })).toBeUndefined()
  // the focus moves to a setting row of the open group: "Enter change"; back on a heading: "Enter open/close"
  // (the test kit can't stand in for the plugin's own ↑↓ focus move, so the moves are made as Tab would)
  await ui.press({ key: 'group:Work' })
  await keys.focus('setting:mode')
  expect(await ui.find({ type: 'Text', text: change })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: heading })).toBeUndefined()
  await keys.focus('group:Scouts')
  expect(await ui.find({ type: 'Text', text: heading })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: change })).toBeUndefined()
  await ui.unmount()
})

test('a running task shows its kind (never its role, T-722) at the right end in the inactive color; the list shows no try "↺n" (T-628), the band keeps it; a plain change shows no tag', async ($, on) => {
  const tasks = [task('T-1', 'doing', 'Plain work', { role: 'general', attempts: 2 }), task('T-12', 'doing', 'Cover the parser errors', { role: 'tester', attempts: 1 }), task('T-13', 'doing', 'Fix the parser', { kind: 'bug', role: 'tester', attempts: 3 }), task('T-14', 'todo', 'Write the guide', { kind: 'docs', role: 'docs' })]
  stateOf(on, { view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 60 }, surface: 'terminal' })
  const mark = await ui.find({ type: 'Text', text: /^ +\[bug\]$/ })
  expect(mark).toBeDefined()
  expect(mark?.props.color).toBe('inactive')
  expect((await ui.find({ key: 'T-14' }))?.text).toMatch(/Write the guide +\[docs\]$/)
  expect((await ui.find({ key: 'T-12' }))?.text).toMatch(/Cover the parser errors$/)
  expect(await ui.find({ type: 'Text', text: /tester/ })).toBeUndefined()
  // no try mark on any list row, not "↺n" and not "try n" (T-628: the band and the task page show it)
  expect(await ui.find({ type: 'Text', text: /^ ?↺[23]$/ })).toBeUndefined()
  expect((await ui.find({ key: 'T-1' }))?.text).toMatch(/T-1 +▶ +Plain work$/)
  expect((await ui.find({ key: 'T-13' }))?.text).toMatch(/T-13 ▶ +Fix the parser +\[bug\]$/)
  for (const id of ['T-1', 'T-12', 'T-13']) expect((await ui.find({ key: id }))?.text).not.toMatch(/try|↺\d/)
  // the titles still start in one column
  const starts = await Promise.all(['T-1', 'T-12', 'T-13'].map(async id => {
    const text = (await ui.find({ key: id }))!.text
    return text.indexOf(tasks.find(t => t.id === id)!.title)
  }))
  expect(new Set(starts).size).toBe(1)
  expect(await ui.find({ type: 'Text', text: /general/ })).toBeUndefined()
  await ui.unmount()
  // the band above the prompt keeps the try (bandLeads)
  const leads = bandLeads(tasks as Parameters<typeof bandLeads>[0], Date.now())
  expect(leads.get('T-13')).toMatch(/^T-13 ▶ ↺3$/)
  expect(leads.get('T-1')).toMatch(/^T-1 +▶ ↺2 *$/)
})

test('an open task shows its role and model; "Role" (l) opens a pick list of the roles, and picking one sets it', async ($, on) => {
  const board = { tasks: [task('T-1', 'todo', 'Write it up', { role: 'tester' })] }
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { ...board, working: [], scouts: [], mode: 'auto' } } })
  const written = fakeFiles(on, { ...ROLE_FILES, '/board.json': JSON.stringify(board), '/board.lock': null })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^Role:\s+tester — writes tests · model sonnet$/ })).toBeDefined()
  expect(await ui.find({ key: 'role' })).toBeDefined()
  expect((await ui.find({ key: 'role-key' }))?.props.hotkey).toBe('l')
  expect(await ui.find({ type: 'Text', text: /l role/ })).toBeDefined()
  await ui.press({ key: 'role' })
  for (const r of ['general', 'tester', 'security', 'docs']) expect(await ui.find({ key: `role:${r}` })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^● tester$/ })).toBeDefined()
  await ui.press({ key: 'role:docs' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => text)
  expect(saved.length).toBe(1)
  expect(JSON.parse(saved[0]!).tasks[0].role).toBe('docs')
  expect(toasts.some(t => /T-1 role: docs/.test(t))).toBe(true)
  expect(await ui.find({ key: 'role:docs' })).toBeUndefined()
  await ui.unmount()
})

test('a running task shows its role but has no Role button', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'doing', 'Busy')], working: [], scouts: [], mode: 'auto' } } })
  fakeFiles(on, ROLE_FILES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^Role:\s+general — a plain worker$/ })).toBeDefined()
  expect(await ui.find({ key: 'role' })).toBeUndefined()
  await ui.unmount()
})

test('a role file that is skipped is said once in a toast, with the reason', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto' } } })
  fakeFiles(on, { ...ROLE_FILES, '/roles/x.md': '---\nmodel: haiku\n---\nno description here' })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(String(e.text ?? JSON.stringify(e))), { value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'role' })
  await ui.press({ key: 'role-cancel' })
  await ui.press({ key: 'role' })
  expect(await ui.find({ key: 'role:x' })).toBeUndefined()
  expect(await ui.find({ key: 'role:docs' })).toBeDefined()
  expect(toasts.filter(t => t.includes('symcc: skipped src/roles/x.md: no description')).length).toBe(1)
  await ui.unmount()
})

test('the task page shows one labelled row per fact, From and Why on their own rows, and the full request', async ($, on) => {
  const request = 'improve the scouts so that they will find real issues and be less noisy about small doc nits that nobody cares about'
  const origin = { by: 'owner', request, why: 'Scouts mostly find small doc nits and repeat known items', evidence: 'last owner prompt at 2026-11-12 09:00 UTC', at: '' }
  stateOf(on, { opened: 'T-3', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Base work'), task('T-3', 'review', 'Better scouts', { origin, files: ['hooks/a.ts'], after: ['T-1'], branch: 'symcc/T-3', attempts: 2 })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  // the header (T-751): id and title in bold; the state line under them says the status, in its own color; no Status row
  const id = await ui.find({ type: 'Text', text: /^T-3$/ })
  expect(id?.props.bold).toBe(true)
  // (the "[☐ Needs review]" button, T-775, is no badge)
  expect(L.some(l => /^\[[^\]]*(ready for review|review)[^\]]*\]$/.test(l) && !/Needs review/.test(l))).toBe(false)
  expect(L.some(l => l.startsWith('Status:'))).toBe(false)
  // the state line wraps between its groups at 50 columns: the origin goes on to the next line
  const state = L.findIndex(l => l.startsWith('◆ ready for review'))
  expect(L.slice(state, state + 2)).toEqual(['◆ ready for review   change · general · try 2/4', '♟ from you'])
  const badge = (await ui.findAll({ type: 'Text', text: /^◆ ready for review$/ })).find(t => t.props.color)
  expect(badge?.props.color).toBe('warning')
  expect(badge?.props.bold).toBe(true)
  for (const label of ['Steps', 'Added', 'Role', 'From', 'Why', 'Request', 'Seen', 'Files', 'After', 'Branch', 'Tries', 'Priority']) {
    const row = L.find(l => l.startsWith(`${label}:`))
    expect(row).toBeDefined()
    // every value starts in the same column
    expect(row!.slice(0, 10).trim()).toBe(`${label}:`)
    expect(row![10]).not.toBe(' ')
  }
  expect(L.some(l => /^From:     ♟ owner$/.test(l))).toBe(true)
  expect(L.some(l => /^Why:\s+Scouts mostly find/.test(l))).toBe(true)
  expect(L.some(l => /·\s*why:/.test(l))).toBe(false)
  // the request in full, in quotes, wrapped within the panel, never cut mid-word
  const at = L.findIndex(l => l.startsWith('Request:'))
  const seen = L.findIndex(l => l.startsWith('Seen:'))
  const wrapped = L.slice(at, seen).map(l => l.slice(10))
  expect(wrapped.length).toBeGreaterThan(1)
  expect(L.slice(at + 1, seen).every(l => l.startsWith(' '.repeat(10)))).toBe(true)
  expect(wrapped.join(' ')).toBe(`“${request}”`)
  for (const l of L.slice(at, seen)) expect(l.length).toBeLessThanOrEqual(50)
  expect(L.some(l => /^Seen:\s+last owner prompt/.test(l))).toBe(true)
  const seenPiece = await ui.find({ type: 'Text', text: /^last owner prompt/ })
  expect(seenPiece?.props.color).toBe('inactive')
  const who = await ui.find({ type: 'Text', text: /^owner$/ })
  expect(who?.props.color).toBe('claude')
  expect(L.some(l => /^Branch:\s+symcc\/T-3$/.test(l))).toBe(true)
  expect(L.some(l => /^Tries:\s+2$/.test(l))).toBe(true)
  // T-966: a task in review shows only its priority number
  expect(L.some(l => /^Priority:\s+-?\d+$/.test(l))).toBe(true)
  // T-1044: the Priority row comes last, after Tries
  expect(L.findIndex(l => l.startsWith('Priority:'))).toBeGreaterThan(L.findIndex(l => l.startsWith('Tries:')))
  // the section headings, in order
  const heads = L.filter(l => /^▍/.test(l))
  expect(heads[0]).toBe('▍Details')
  expect(heads).toContain('▍What to do')
  await ui.unmount()
})

test('From shows a scout or a split task in its own color', async ($, on) => {
  stateOf(on, { opened: 'T-4', view: { shape: 'view-1', value: { tasks: [task('T-4', 'doing', 'Fix it', { origin: { by: 'scout', scout: 'bugs', why: 'it breaks', at: '' } }), task('T-5', 'todo', 'Part', { origin: { by: 'lead', task: 'T-4', how: 'split', why: 'too big', at: '' } })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^scout bugs$/ }))?.props.color).toBe('suggestion')
  expect((await ui.findAll({ type: 'Text', text: /^▶ doing$/ })).find(t => t.props.color)?.props.color).toBe('ide')
  expect((await lines(ui)).some(l => /^Request:/.test(l))).toBe(false)
  await ui.unmount()
})

test('T-587: the terminal task page Status row names the state (T-647), and its Stage row marks the step now, the steps before done; no badge under the title (T-693)', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const tasks = [task('T-4', 'doing', 'Fix it', { note: 'a checker agent is trying to break it before it merges', attempts: 1, runs: [{ started: iso(T0 - 9 * 60_000), ended: fresh }], live: { checking: { step: 'checker', at: fresh } }, })]
  stateOf(on, { opened: 'T-4', view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', checker: true } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L).not.toContain('[⌕ checker · 9m]')
  // T-751: the header's state line names the state, the step and the time; the Steps row in Details the way to the merge
  expect(L.find(l => l.startsWith('▶ doing'))).toMatch(/^▶ doing · checker · ⏱ 9m\b/)
  const at = L.findIndex(l => l.startsWith('Steps:'))
  expect(L.slice(at, at + 2).join(' ').replace(/\s+/g, ' ')).toMatch(/^Steps: worker ✓ → prep ✓ → ● checker → queue → test → merge/)
  await ui.unmount()
})

test('T-587: with the checker setting off the Stage row leaves "checker" out; a task in test shows the steps before done', async ($, on) => {
  const T0 = Date.parse('2026-03-02T10:00:00Z')
  mock.clock(on, { now: T0 })
  const iso = (ms: number) => new Date(ms).toISOString()
  const fresh = iso(T0 - 10_000)
  const tasks = [task('T-4', 'doing', 'Fix it', { note: 'running the tests', attempts: 1, runs: [{ started: iso(T0 - 9 * 60_000), ended: fresh }], live: { checking: { step: 'testing', at: fresh } }, })]
  stateOf(on, { opened: 'T-4', view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L).not.toContain('[⊛ test · 9m]')
  const at = L.findIndex(l => l.startsWith('Steps:'))
  expect(L.slice(at, at + 2).join(' ').replace(/\s+/g, ' ')).toMatch(/^Steps: worker ✓ → prep ✓ → queue ✓ → ● test → merge/)
  await ui.unmount()
})

// the From row on the task page starts with the mark of its origin, in the value column
{
  const kinds: [Record<string, unknown>, string][] = [
    [{ by: 'owner', request: 'go', why: 'w', at: '' }, '♟ owner'],
    [{ by: 'scout', scout: 'bugs', why: 'w', at: '' }, '⌕ scout bugs'],
    [{ by: 'scout', scout: 'bugs', task: 'T-1', how: 'follow-up', why: 'w', at: '' }, '⌕ scout bugs, T-1 (follow-up)'],
    [{ by: 'worker', task: 'T-1', why: 'w', at: '' }, '▸ T-1 (worker report)'],
    [{ by: 'lead', why: 'w', at: '' }, '◆ lead'],
    [{ by: 'lead', task: 'T-1', how: 'split', why: 'w', at: '' }, '↳ T-1 (split)'],
    [{ by: 'worker', task: 'T-1', how: 'follow-up', why: 'w', at: '' }, '↳ T-1 (follow-up)'],
  ]
  for (const [origin, want] of kinds) test(`the task page's From row shows "${want}"`, async ($, on) => {
    stateOf(on, { opened: 'T-2', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Base'), task('T-2', 'todo', 'Next', { origin })], working: [], scouts: [], mode: 'auto' } } })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const row = (await lines(ui)).find(l => l.startsWith('From:'))
    expect(row).toBe(`${'From:'.padEnd(10)}${want}`)
    await ui.unmount()
  })
}

test('an old task without an origin still opens, with From: unknown and no Why row', async ($, on) => {
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Old one', { origin: undefined })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L.some(l => /^From:\s+unknown/.test(l))).toBe(true)
  expect(L.some(l => /^Why:/.test(l))).toBe(false)
  expect(L.some(l => /^Files:\s+anywhere in the project$/.test(l))).toBe(true)
  expect(L.some(l => /^Tries:\s+0$/.test(l))).toBe(true)
  await ui.unmount()
})

test('the task page shows the Details rows in full with no fold and no e key', async ($, on) => {
  const origin = { by: 'owner', request: 'make it so', why: 'asked for it', at: '' }
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'review', 'Open one', { origin, attempts: 1, branch: 'symcc/T-1' })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // shown without pressing anything, under a plain heading
  expect(await ui.find({ type: 'Text', text: /^▍Details$/ })).toBeDefined()
  const L = await lines(ui)
  for (const label of ['Steps', 'Added', 'Role', 'From', 'Why', 'Request', 'Files', 'Branch', 'Tries']) expect(L.some(l => new RegExp(`^${label}:`).test(l))).toBe(true)
  // no fold: no toggle, no "press e" hint, no e in the key hints; d stays Show changes
  expect(await ui.find({ key: 'details-toggle' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /press e|show details|hide details/ })).toBeUndefined()
  expect(L.some(l => /press e|· e /.test(l))).toBe(false)
  expect((await ui.find({ key: 'show-changes-key' }))?.props.hotkey).toBe('d')
  await ui.unmount()
})

test('long "What to do" text is shown in full, with no fold hint', async ($, on) => {
  const details = Array.from({ length: 15 }, (_, i) => `step number ${i + 1}`).join('\n')
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Long one', { details })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (let n = 1; n <= 15; n++) expect(await ui.find({ type: 'Text', text: new RegExp(`^step number ${n}$`) })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /more lines|show all/ })).toBeUndefined()
  await ui.unmount()
})

test('the task page shows a Commits row: short ids, newest first, the merged one marked', async ($, on) => {
  const a = '1'.repeat(40)
  const b = '2'.repeat(40)
  stateOf(on, { opened: 'T-1', view: { shape: 'view-1', value: { tasks: [task('T-1', 'done', 'Merged one', { attempts: 1, runs: [{ started: '', ended: '', commits: [a, b] }], merged: b })], working: [], scouts: [], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const L = await lines(ui)
  expect(L.some(l => /^Commits:\s+22222222 \(merged\), 11111111 \(try 1\)$/.test(l))).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^22222222$/ }))?.props.color).toBe('success')
  await ui.unmount()
})

test('the lead guide is in the system prompt while symcc is enabled, and left out once it is disabled', async ($, on) => {
  const files: Record<string, string | null> = { '/board.json': JSON.stringify({ tasks: [] }), '/board.lock': null }
  fakeFiles(on, files)
  // the engine's own sections, beneath the plugin
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  const ids = async () => (await $.prompt.compose(COMPOSE)).sections.map(x => x.id)
  // an old board without "enabled" is on
  expect(await ids()).toContain('symcc:lead')
  files['/board.json'] = JSON.stringify({ tasks: [], enabled: false })
  expect(await ids()).not.toContain('symcc:lead')
  files['/board.json'] = JSON.stringify({ tasks: [], enabled: true })
  expect(await ids()).toContain('symcc:lead')
})

test('while symcc is disabled its tools answer that it is disabled and leave the board alone', async ($, on) => {
  const board = { tasks: [task('T-1', 'todo', 'Build it')], enabled: false }
  const written = fakeFiles(on, { '/board.json': JSON.stringify(board), '/board.lock': null })
  const r = (await $.tool.call({ tool: 'mcp__symcc__add', title: 'More', why: 'test' } as never)) as { result?: unknown }
  expect(JSON.stringify(r.result)).toContain('symcc is disabled. The owner can turn it back on with /symcc-enable.')
  expect(Object.keys(written).some(p => /board\.json/.test(p))).toBe(false)
})

test('the Tasks view: no workers/scouts strip in the banner, NEEDS YOU then one doing / to do list with extras, aligned folded rows, a short hint', async ($, on) => {
  const now = Date.now()
  const iso = (m: number) => new Date(now + m * 60_000).toISOString()
  const tasks = [
    task('T-94', 'review', 'Clearer board view'),
    task('T-95', 'doing', 'Secrets scout example', { role: 'frontend', kind: 'bug', attempts: 1, runs: [{ started: iso(-4) }] }),
    task('T-96', 'doing', 'Version 0.3.0', { role: 'docs', attempts: 1, runs: [{ started: iso(-1) }] }),
    task('T-97', 'todo', 'Rename "off" to "pause"', { after: ['T-96'] }),
    ...[1, 2, 3].map(n => task(`T-${n}`, 'backlog', `Idea ${n}`)),
    ...Array.from({ length: 12 }, (_, k) => task(`T-${k + 10}`, 'done', `Work ${k}`, { updated_at: iso(-5 - k) })),
  ]
  const scouts = [scout('secrets', { next_run: iso(38.2) }), scout('bugs', { next_run: iso(90) })]
  stateOf(on, { view: { shape: 'view-1', value: { tasks, working: [], scouts, mode: 'review', max_parallel: 3 } } })
  for (const w of [40, 60, 100]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: w }, surface: 'terminal' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    // no status strip in the banner (the workers and scouts are in the line above the prompt)
    expect(texts.some(t => /workers|\d+ scouts?\b/.test(t))).toBe(false)
    const counts = texts.findIndex(t => /^2 doing · /.test(t))
    expect(counts).toBeGreaterThan(-1)
    expect(texts.findIndex(t => /^━+$/.test(t))).toBeGreaterThan(counts)
    // the mode line is in the footer, after the list, not under the banner
    expect(texts.findIndex(t => /^⏸ approve merge $/.test(t))).toBeGreaterThan(texts.findIndex(t => /^━+$/.test(t)))
    // every task row fits the panel; the hint is whole and fits too
    for (const id of ['T-94', 'T-95', 'T-96', 'T-97']) expect((await ui.find({ key: id }))!.text.length).toBeLessThanOrEqual(w)
    const hint = keyLines(texts, listKeys(), w)
    for (const l of hint) expect(l.length).toBeLessThanOrEqual(w)
    expect(hint.join(' · ')).toBe('Enter open · ↑↓ move · l t s c views')
    expect(texts.some(t => /a\/x|a approve|x reject/.test(t))).toBe(false)
    // folded rows: no brackets, counts lined up
    const backlog = (await ui.find({ key: 'day:backlog' }))!.text
    const done = (await ui.find({ key: 'day:done' }))!.text
    expect(backlog).toBe('▸ Backlog   3')
    expect(done).toBe('▸ Done     12')
    expect(await ui.find({ key: 'day:dropped' })).toBeUndefined()
    await ui.unmount()
  }
  // at 100 columns the extras sit at the right end of each row
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 }, surface: 'terminal' })
  expect((await ui.find({ key: 'T-95' }))!.text).toMatch(/^T-95 ▶ 4m\s+Secrets scout example\s+\[bug\]$/)
  expect((await ui.find({ key: 'T-95' }))!.text.length).toBe(100)
  expect((await ui.find({ key: 'T-97' }))!.text).toMatch(/^T-97 ○\s+Rename "off" to "pause"\s+waits for T-96$/)
  expect((await ui.find({ key: 'T-94' }))!.text).toMatch(/^T-94 ◆ review\s+Clearer board view\s+Enter to review$/)
  // focus starts on the first task, and the order is tasks first, then folded rows
  const buttons = (await ui.findAll({ type: 'Button' })).filter(b => /^T-\d+$|^day:/.test(String(b.key)))
  expect(buttons.find(b => b.props.autoFocus)?.key).toBe('T-94')
  expect(buttons.map(b => String(b.key))).toEqual(['T-94', 'T-96', 'T-95', 'T-97', 'day:backlog', 'day:done'])
  await ui.unmount()
  // a narrow panel drops the extra first, then cuts the title
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 }, surface: 'terminal' })
  const row = (await narrow.find({ key: 'T-95' }))!.text
  expect(row).not.toMatch(/try 1/)
  expect(row).toMatch(/…$/)
  expect(row.length).toBeLessThanOrEqual(30)
  await narrow.unmount()
})

test('T-696: a long-title row in the terminal list keeps "waits for T-1" / "[feature]" at its end and cuts the title with "…"', async ($, on) => {
  const now = Date.now()
  const long = 'Board list: keep the row end visible by cutting the title instead of dropping the extra part'
  const tasks = [
    task('T-1', 'doing', 'Short one', { attempts: 1, runs: [{ started: new Date(now - 60_000).toISOString() }] }),
    task('T-2', 'todo', long, { after: ['T-1'] }),
    task('T-3', 'todo', long, { kind: 'feature' }),
  ]
  stateOf(on, { view: { shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'review', max_parallel: 3 } } })
  for (const w of [60, 100]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: w }, surface: 'terminal' })
    const t2 = (await ui.find({ key: 'T-2' }))!.text
    const t3 = (await ui.find({ key: 'T-3' }))!.text
    expect(t2).toMatch(/^T-2\s+○\s+Board list: .*…  +waits for T-1$/)
    expect(t3).toMatch(/^T-3\s+○\s+Board list: .*…  +\[feature\]$/)
    expect(t2.length).toBe(w)
    await ui.unmount()
  }
  // very narrow: the title keeps 20 columns and the extra is cut, then left out
  // (44: one column short of the whole "waits for T-1" since T-893 put one space, not two, before the title)
  for (const w of [44, 30]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: w }, surface: 'terminal' })
    const t2 = (await ui.find({ key: 'T-2' }))!.text
    expect(t2.length).toBeLessThanOrEqual(w)
    expect(t2).toMatch(w === 44 ? /^T-2\s+○\s+Board list: keep th…  waits.*…$/ : /^T-2\s+○\s+Board list: [^…]*…$/)
    await ui.unmount()
  }
})

for (const [when, extra, want] of OFF_CASES)
  test(`the banner's first line warns when ${when}`, async ($, on) => {
    stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [scout('bugs')], mode: 'auto', ...extra } } })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface: 'terminal' })
    const t = await ui.find({ type: 'Text', text: want })
    expect(t).toBeDefined()
    expect(t?.props.color).toBe('warning')
    expect(await ui.find({ type: 'Text', text: /workers · \d+ scouts?/ })).toBeUndefined()
    await ui.unmount()
  })

for (const surface of ['terminal', 'vscode'] as const)
  test(`symcc disabled (${surface}): the header says "symcc is disabled · /symcc-enable to turn it back on", the command in the accent color`, async ($, on) => {
    stateOf(on, { view: { shape: 'view-1', value: { tasks: [task('T-1', 'todo', 'Write it up')], working: [], scouts: [], mode: 'auto', on_here: false } } })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 }, surface })
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(all.some(t => /symcc is disabled · \/symcc-enable to turn it back on/.test(t))).toBe(true)
    expect(all.some(t => /symcc off|symcc: symcc/.test(t))).toBe(false)
    const cmd = await ui.find({ type: 'Text', text: /^\/symcc-enable$/ })
    expect(cmd?.props.color).toBe('ide')
    expect(cmd?.props.bold).toBe(true)
    await ui.unmount()
  })

test('a task in review on a narrow or wide panel shows every key and every button in full, keys first by importance', async ($, on) => {
  stateOf(on, { opened: 'T-5', view: { shape: 'view-1', value: { tasks: [task('T-5', 'review', 'Blue button', { branch: 'symcc/T-5' })], working: [], scouts: [], mode: 'auto' } } })
  for (const w of [30, 50, 80]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: w }, surface: 'terminal' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const lines = keyLines(texts, keysFor('review'), w)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(w)
    expect(lines.join(' · ')).toBe('a approve · d show changes · x reject · n needs review · y copy · ↑↓ scroll · b back')
    if (w === 30) expect(lines).toEqual(['a approve · d show changes', 'x reject · n needs review', 'y copy · ↑↓ scroll · b back'])
    if (w === 80) expect(lines).toEqual(['a approve · d show changes · x reject · n needs review · y copy · ↑↓ scroll', 'b back'])
    // the keys are bold, the words in the inactive color
    expect((await ui.find({ type: 'Text', text: /^a$/ }))?.props.bold).toBe(true)
    expect((await ui.find({ type: 'Text', text: /^ approve$/ }))?.props.color).toBe('inactive')
    // every action button is there, in the header's group order (T-751), then their hidden key Buttons
    const keys = (await ui.findAll({ type: 'Button' })).map(b => String(b.key))
    expect(keys).toEqual(['back', 'approve', 'show-changes', 'reject', 'drop', 'needs-review', 'copy', 'back-key', 'approve-key', 'show-changes-key', 'reject-key', 'needs-review-key', 'copy-key'])
    // no key inside a pill: only the hidden Buttons have one
    for (const k of keys.filter(x => !x.endsWith('-key'))) expect((await ui.find({ key: k }))?.props.hotkey, k).toBeUndefined()
    // T-575: the key hints are the buttons that have a key, in their order (b back and ↑↓ scroll last)
    const hotkeys = (await ui.findAll({ type: 'Button' })).map(b => b.props.hotkey).filter((k): k is string => typeof k === 'string' && k !== 'b')
    expect(hotkeys).toEqual(keysFor('review').map(k => k.key).filter(k => k !== 'b' && k !== '↑↓'))
    await ui.unmount()
  }
})

for (const width of [50, 90]) {
  test(`the Scouts list at ${width} columns: icons, aligned columns, one hint line`, async ($, on) => {
    stateOf(on, { tab: 'scouts', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: listScouts(), mode: 'auto' } } })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: width }, surface: 'terminal' })
    const names = ['recent-changes', 'gaps-bot', 'secrets', 'test-gaps', 'simplify']
    const rows: string[] = []
    for (const n of names) rows.push(String((await ui.find({ key: `scout:${n}` }))?.text).trimEnd())
    print(`Scouts list at ${width} columns:\n${rows.join('\n')}`)
    for (const r of rows) expect(r.length).toBeLessThanOrEqual(width)
    if (width === 90)
      expect(rows).toEqual([
        '  ◉ recent-changes  every 90 min    running now…                   board: auto',
        '  ◎ gaps-bot        every hour      next in 59m     last: found 1  board: auto',
        '  ◎ secrets         every 4 hours   next in 3h 59m  last: nothing  board: auto',
        '  ◎ test-gaps       every 4 hours   next in 3h 59m  never ran      board: auto  sonnet',
        '  ○ simplify        every 10 hours  paused          never ran      board: auto  sonnet',
      ])
    else
      expect(rows).toEqual([
        '  ◉ recent-changes  every 90 min    running now…',
        '  ◎ gaps-bot        every hour      next in 59m',
        '  ◎ secrets         every 4 hours   next in 3h 59m',
        '  ◎ test-gaps       every 4 hours   next in 3h 59m',
        '  ○ simplify        every 10 hours  paused',
      ])
    // icon colors: running blue, waiting plain, paused inactive; a finding in the warning color
    expect((await ui.findAll({ type: 'Text', text: /^  ◉ $/ }))[0]?.props.color).toBe('ide')
    expect((await ui.findAll({ type: 'Text', text: /^  ◎ $/ }))[0]?.props.color).toBe('text')
    expect((await ui.findAll({ type: 'Text', text: /^  ○ $/ }))[0]?.props.color).toBe('inactive')
    if (width === 90) {
      expect((await ui.find({ type: 'Text', text: /last: found 1/ }))?.props.color).toBe('warning')
      expect((await ui.find({ type: 'Text', text: /last: nothing/ }))?.props.color).toBe('inactive')
    }
    // a name for screen readers, "+ New scout" on top, and one hint line, no old help line
    expect((await ui.find({ key: 'scout:simplify' }))?.props.label).toBe('simplify: paused')
    expect(await ui.find({ type: 'Text', text: /^  \+ New scout$/ })).toBeDefined()
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(texts.filter(t => /^Enter open · /.test(t))).toEqual(['Enter open · ↑↓ move · l t s c views · b back'])
    expect(texts.some(t => /run now \/ edit on its page/.test(t))).toBe(false)
    await ui.unmount()
  })
}

test('"p" on a scout\'s page pauses it (saved in scouts.json, its file untouched), and again resumes it', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { prompt: 'Look for crashes.' })], mode: 'auto' } } })
  const files = scoutFiles(on, JSON.stringify({ scouts: {} }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // waiting: how often it runs on the header's state line, and p pause in the key hints
  expect(await ui.find({ type: 'Text', text: /^◷ every 30 min/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /p pause/ })).toBeDefined()
  expect((await ui.find({ key: 'scout-pause-key' }))?.props.hotkey).toBe('p')
  expect((await ui.find({ key: 'scout-pause' }))?.props.label).toBe('Pause')
  await ui.press({ key: 'scout-pause' })
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs).toEqual({ paused: true })
  expect(files['/scouts/bugs.md']).toBe('---\nevery_minutes: 30\n---\nLook for crashes.\n')
  expect(toasts.some(t => /bugs paused: it doesn't run on its timer until you resume it \(run now still runs it\)/.test(t))).toBe(true)
  // paused is said as a fact at the end of the buttons line
  expect((await ui.find({ type: 'Text', text: /^⏸ paused$/ }))?.props.color).toBe('inactive')
  expect(await ui.find({ type: 'Text', text: /p resume/ })).toBeDefined()
  expect((await ui.find({ key: 'scout-pause' }))?.props.label).toBe('Resume')
  // a paused scout still has Run now (button and r key); it isn't refused for the pause
  expect((await ui.find({ key: 'scout-run-key' }))?.props.hotkey).toBe('r')
  expect(await ui.find({ type: 'Text', text: /r run now/ })).toBeDefined()
  await ui.press({ key: 'scout-run' })
  expect(toasts.some(t => /is paused/.test(t))).toBe(false)
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs.paused).toBe(true)
  await ui.press({ key: 'scout-pause' })
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs?.paused).toBeUndefined()
  expect(toasts.some(t => /bugs resumed: it runs every 30 min again/.test(t))).toBe(true)
  expect((await ui.find({ key: 'scout-pause' }))?.props.label).toBe('Pause')
  await ui.unmount()
})

test('a running scout\'s page has no Run now button', async ($, on) => {
  stateOf(on, { tab: 'scouts', scout: 'bugs', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('bugs', { prompt: 'Look for crashes.', running: true })], mode: 'auto' } } })
  scoutFiles(on, null)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^◉ running now$/ })).toBeDefined()
  expect(await ui.find({ key: 'scout-edit' })).toBeDefined()
  expect(await ui.find({ key: 'scout-run' })).toBeUndefined()
  await ui.unmount()
})

test('/symcc-scout <name> pause and resume, and run now not refused while paused', async ($, on) => {
  const files = scoutFiles(on, null)
  stateOf(on, {})
  const run = async (args: string) => String((await $.command.run(slash('symcc-scout', args))).text)
  expect(await run('bugs pause')).toMatch(/^bugs paused: it doesn't run on its timer until you resume it/)
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs).toEqual({ paused: true })
  expect(await run('bugs pause')).toMatch(/^bugs is already paused/)
  // a pause only stops the timer: run now goes on to the other checks (this session doesn't drive the board)
  expect(await run('bugs')).toBe('scout bugs: run was not sent: nothing drives this board (no window drives it now), so nothing was asked; run /symcc-drive here and ask again.')
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs).toEqual({ paused: true })
  expect(await run('bugs resume')).toBe('bugs resumed: it runs every 30 min again')
  expect(JSON.parse(files['/scouts.json']!).scouts.bugs).toBeUndefined()
  expect(await run('bugs')).not.toMatch(/paused/)
  // this session doesn't drive the board and nothing else does (T-1911), so run now says so and never "started"
  expect(await run('bugs')).toBe('scout bugs: run was not sent: nothing drives this board (no window drives it now), so nothing was asked; run /symcc-drive here and ask again.')
  expect(await run('nope pause')).toMatch(/^no scout named nope/)
  expect(await run('bugs stop')).toMatch(/^Use: \/symcc-scout <name>/)
})

test('every_minutes 0 or a bad value: no timer, "on demand" in /symcc-scout with the warning, and run now still works', async ($, on) => {
  scoutFiles(on, null, { secrets: '---\nevery_minutes: 0\n---\nLook for keys.\n', bad: '---\nevery_minutes: -5\n---\nLook around.\n' })
  stateOf(on, {})
  const list = String((await $.command.run(slash('symcc-scout'))).text)
  expect(list).toMatch(/^bugs: every 30 min/m)
  expect(list).toMatch(/^secrets: on demand$/m)
  expect(list).toMatch(/^bad: on demand \(every_minutes "-5" is not valid: runs only on demand until fixed\)$/m)
  // only bugs is on the timer: the panel shows its next run, and none for secrets and bad
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140 }, surface: 'terminal' })
  await ui.press({ key: 'tab-scouts' })
  expect(String((await ui.find({ key: 'scout:bugs' }))?.text)).toMatch(/every 30 min\s+next in 1m/)
  expect(String((await ui.find({ key: 'scout:secrets' }))?.text).trimEnd()).toMatch(/^  ◎ secrets\s+on demand\s+never ran  board: auto$/)
  expect(String((await ui.find({ key: 'scout:bad' }))?.text).trimEnd()).toMatch(/^  ◎ bad\s+on demand\s+bad every_minutes\s+never ran  board: auto$/)
  await ui.unmount()
  // run now is not refused because the scout runs only on demand
  const run = String((await $.command.run(slash('symcc-scout', 'secrets'))).text)
  expect(run).not.toMatch(/no scout named|on demand|paused/)
})

test('an on-demand scout\'s page says "on demand" with no "next in", and a bad value shows its warning', async ($, on) => {
  const soon = new Date(Date.now() + 12 * 60_000).toISOString()
  const warning = 'every_minutes "-5" is not valid: runs only on demand until fixed'
  stateOf(on, { tab: 'scouts', view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [scout('secrets', { every_minutes: 0, prompt: 'Look for keys.' }), scout('bad', { every_minutes: 0, warning, prompt: 'Look around.' }), scout('bugs', { next_run: soon })], mode: 'auto' } } })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 90 }, surface: 'terminal' })
  expect(String((await ui.find({ key: 'scout:secrets' }))?.text).trimEnd()).toMatch(/^  ◎ secrets\s+on demand\s+never ran  board: auto$/)
  expect(String((await ui.find({ key: 'scout:bad' }))?.text).trimEnd()).toMatch(/^  ◎ bad\s+on demand\s+bad every_minutes\s+never ran  board: auto$/)
  expect((await ui.find({ type: 'Text', text: /bad every_minutes/ }))?.props.color).toBe('warning')
  await ui.press({ key: 'scout:secrets' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
  expect(texts).toMatch(/on demand/)
  expect(texts).not.toMatch(/next in/)
  expect(texts).not.toMatch(/not valid/)
  await ui.press({ key: 'scout-back' })
  await ui.press({ key: 'scout:bad' })
  expect((await ui.find({ type: 'Text', text: new RegExp(`^${esc(warning)}$`) }))?.props.color).toBe('warning')
  await ui.unmount()
})
