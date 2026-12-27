// T-727: the Live tab's Branches section: core/live.ts's liveBranches lays it out, app/branches.ts reads the figures
// with git (here a fake git), and the terminal and VS Code Live tabs draw it (OpenCode's: src/hosts/opencode/tests).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { liveFinishedLanes } from '../engine/core/live'
import { LIVE_INDENT, liveInner, LIVE_TONE, segText } from '../engine/core/live-seg'
import { BRANCH_ROWS_MAX, branchLayout, liveBranches } from '../engine/core/live-branches'
import { LIST_TONE } from '../engine/core/details'
import { textWidth } from '../engine/core/width'
import { branchFacts, readBranches, BRANCH_CACHE_MS } from '../engine/app/branches'
import { publish } from '../engine/app/lead'
import { S } from '../engine/app/state'
import { emptyBoard } from '../engine/core/board-file'
import { branchKey } from '../hosts/claude/ui/live'
import { vsHref } from '../hosts/claude/ui/vscode'
import { tabBar } from './vscode-tabs'
import { done, fakeHost } from './fake-host'
import { PANE, T0, seedBoard } from './board-fixture'
import { BRANCH_LINES_100, BRANCH_STATE_ROWS_100, branchFactsAt, branchStateFactsAt, branchStateTasks, branchTasks, sha } from './branches-fixture'

const sample = (now = T0) => ({ tasks: branchTasks(now) as never[], branches: branchFactsAt(now) })
/** The section's lines as the Live tab draws them: its heading, then the lines under it indented (T-747). */
const linesOf = (b: NonNullable<ReturnType<typeof liveBranches>>) => [segText(b.head), ...[b.main, ...b.rows.map(r => r.segs)].map(x => LIVE_INDENT + segText(x))]

test('T-727: the Branches section at 100 and 40 columns: main\'s commits, a row per branch where it forked, not started, just merged; nothing wider than the panel', () => {
  const wide = liveBranches(sample(), T0, 100)!
  expect(linesOf(wide)).toEqual(BRANCH_LINES_100)
  expect(wide.rows.map(r => [r.id, r.kind])).toEqual([['T-724', 'merged'], ['T-721', 'branch'], ['T-725', 'branch'], ['T-726', 'new']])
  const narrow = liveBranches(sample(), T0, 40)!
  expect(linesOf(narrow)).toEqual([
    `─── ❯ BRANCHES ${'─'.repeat(25)}`,
    '  main   ●─●─●─●   c1c1c1c · 2 min ago',
    '         │   │ ╰─◀ T-724  merged 3m ago',
    '         │   ╰───○ T-721 ▶ +3 · 1 behind',
    '         ├───────○ T-725 ◆ +0 · 4 behind',
    '         ╰───────○ T-726  not started',
  ])
  for (const w of [100, 60, 40, 30, 20, 12])
    for (const l of linesOf(liveBranches(sample(), T0, w)!)) expect(textWidth(l), `${w}: ${l}`).toBeLessThanOrEqual(w)
  // far behind: a warning; the merge shows only for about a minute; no figures: no section
  const late = { ...sample(), branches: { ...branchFactsAt(T0), tasks: { ...branchFactsAt(T0).tasks, 'T-725': { ahead: 2, behind: 9, base: sha('c9') } } } }
  const row = liveBranches(late, T0, 100)!.rows.find(r => r.id === 'T-725')!
  expect(row.segs.find(s => s.text === '9 behind')?.tone).toBe('warning')
  // c9 isn't shown: it hangs at the left edge
  expect(row.col).toBe(0)
  expect(liveBranches(sample(), T0 + 6 * 60_000, 100)!.rows.some(r => r.kind === 'merged')).toBe(true)
  expect(liveBranches(sample(), T0 + 7 * 60_000, 100)!.rows.some(r => r.kind === 'merged')).toBe(false)
  expect(liveBranches({ tasks: sample().tasks }, T0, 100)).toBe(null)
  // many branches: at most BRANCH_ROWS_MAX rows, then "+N more"
  const many = Array.from({ length: 11 }, (_, i) => ({ ...branchTasks(T0)[0]!, id: `T-${800 + i}`, branch: `symcc/T-${800 + i}` }))
  const lots = liveBranches({ tasks: many as never[], branches: { ...branchFactsAt(T0), tasks: Object.fromEntries(many.map(t => [t.id, { ahead: 1, behind: 0, base: sha('c1') }])) } }, T0, 60)!
  expect(lots.rows.filter(r => r.id).length).toBe(BRANCH_ROWS_MAX)
  expect(segText(lots.rows[lots.rows.length - 1]!.segs).trim()).toBe('+3 more')
})

test('T-913: each branch row says its task\'s state after the id, in the board\'s mark and colour; narrow rows drop the word, keep the mark and stay inside the width', () => {
  const v = { tasks: branchStateTasks(T0) as never[], branches: branchStateFactsAt(T0) }
  const wide = liveBranches(v, T0, 100)!
  expect(wide.rows.map(r => LIVE_INDENT + segText(r.segs))).toEqual(BRANCH_STATE_ROWS_100)
  // the state's colour is the board list's (LIST_TONE) for the same status
  const color = (id: string) => LIVE_TONE[wide.rows.find(r => r.id === id)!.label[1]!.tone]
  expect([color('T-5'), color('T-6'), color('T-7'), color('T-8'), color('T-47')]).toEqual([LIST_TONE.failed, LIST_TONE.waiting, LIST_TONE.review, LIST_TONE.doing, LIST_TONE.paused])
  // narrow: the word goes, the mark stays, nothing wider than the panel
  const marks: Record<string, string> = { 'T-5': '✗', 'T-6': '?', 'T-7': '◆', 'T-8': '⊛', 'T-47': '‖' }
  for (const w of [60, 40, 30, 24]) {
    for (const r of liveBranches(v, T0, w)!.rows) {
      const l = LIVE_INDENT + segText(r.segs)
      expect(textWidth(l), `${w}: ${l}`).toBeLessThanOrEqual(w)
      expect(l, `${w}`).toContain(`${r.id} ${marks[r.id!]}`)
    }
  }
  expect(liveBranches(v, T0, 40)!.rows.map(r => segText(r.label))).toEqual([' T-5 ✗ +1 · 155 behind', ' T-6 ? +1 · 155 behind', ' T-7 ◆ +1 · 155 behind', ' T-8 ⊛ +1 · 155 behind', ' T-47 ‖ +1 ↓155'])
  // a running task without a check step: "▶ work"
  const worker = { ...v, tasks: branchStateTasks(T0).map(t => (t.id === 'T-8' ? { ...t, live: undefined, runs: [{ started: new Date(T0 - 60_000).toISOString() }] } : t)) as never[] }
  expect(segText(liveBranches(worker, T0, 100)!.rows.find(r => r.id === 'T-8')!.label)).toBe(' T-8 ▶ work · +1 commit · 155 behind')
})

test('T-1889: a doing task\'s branch row says the station its lane is at (work, check, queue, tests), never "running"', () => {
  const at = new Date(T0 - 30_000).toISOString()
  const ran = { runs: [{ started: new Date(T0 - 600_000).toISOString(), ended: new Date(T0 - 120_000).toISOString() }] }
  const base = branchStateTasks(T0)[3]!
  const doing = (id: string, x: Record<string, unknown>) => ({ ...base, id, branch: `symcc/${id}`, live: undefined, ...x })
  const tasks = [
    doing('T-11', { runs: [{ started: new Date(T0 - 60_000).toISOString() }] }),
    doing('T-12', { ...ran, live: { checking: { step: 'checker', at } } }),
    doing('T-13', { ...ran, live: { checking: { step: 'queue', at, place: 2 } } }),
    doing('T-14', { ...ran, live: { checking: { step: 'testing', at } } }),
  ]
  const v = { tasks: tasks as never[], checker: true, branches: { ...branchFactsAt(T0), tasks: Object.fromEntries(tasks.map(t => [t.id, { ahead: 1, behind: 0, base: sha('c1') }])) } }
  const words = liveBranches(v, T0, 100)!.rows.map(r => segText(r.label))
  expect(words).toEqual([' T-11 ▶ work · +1 commit · 0 behind', ' T-12 ⌕ check · +1 commit · 0 behind', ' T-13 ⧗ queue · +1 commit · 0 behind', ' T-14 ⊛ tests · +1 commit · 0 behind'])
  expect(words.some(w => w.includes('running'))).toBe(false)
})

test('T-1899: core works out the branch graph as data (fork dot, passing lines, tee or corner) and its text is built from it', () => {
  const at = new Date(T0 - 30_000).toISOString()
  const base = branchStateTasks(T0)[3]!
  const doing = (id: string, x: Record<string, unknown> = {}) => ({ ...base, id, branch: `symcc/${id}`, live: undefined, runs: [{ started: new Date(T0 - 60_000).toISOString() }], ...x })
  const tasks = [doing('T-1894', { live: { checking: { step: 'testing', at } } }), doing('T-1892', { live: { checking: { step: 'queue', at, place: 1 } } }), doing('T-1896'), doing('T-1889', { live: { checking: { step: 'queue', at, place: 2 } } })]
  const facts = { 'T-1894': { ahead: 2, behind: 0, base: sha('c1') }, 'T-1892': { ahead: 1, behind: 3, base: sha('c2') }, 'T-1896': { ahead: 0, behind: 3, base: sha('c2') }, 'T-1889': { ahead: 5, behind: 5, base: sha('c6') } }
  const b = liveBranches({ tasks: tasks as never[], checker: true, branches: { ...branchFactsAt(T0), tasks: facts } }, T0, 100)!
  // T-1889 started from an older commit of main: it forks at an earlier dot than the three others
  expect(b.rows.map(r => [r.id, r.col, r.tee ? 'tee' : 'corner'])).toEqual([['T-1894', 6, 'corner'], ['T-1892', 5, 'tee'], ['T-1896', 5, 'corner'], ['T-1889', 1, 'corner']])
  // each row's cells: the lines of the rows under it passing down, its tee or corner, then its line on to its dot
  const N = 'none', P = 'pass', L = 'line'
  expect(b.rows.map(r => r.cells)).toEqual([
    [N, P, N, N, N, P, 'corner'],
    [N, P, N, N, N, 'tee', L],
    [N, P, N, N, N, 'corner', L],
    [N, 'corner', L, L, L, L, L],
  ])
  // main's dots a line goes down from to the first row
  expect(b.drops).toEqual([1, 5, 6])
  expect(branchLayout([6, 5, 5, 1], 7).map(p => p.cells)).toEqual(b.rows.map(r => r.cells))
  // the text is the same cells, as Claude Code draws them
  const [, main, ...rows] = linesOf(b)
  expect(main!.startsWith('  main   ●───●───●───●───●───●───●   ')).toBe(true)
  expect(rows.map(l => l.replace(/[○◀] .*$/, ''))).toEqual([
    '             │               │   ╰─',
    '             │               ├─────',
    '             │               ╰─────',
    '             ╰─────────────────────',
  ])
  expect(b.rows.map(r => segText(r.label))).toEqual([' T-1894 ⊛ tests · +2 commits · 0 behind', ' T-1892 ⧗ queue · +1 commit · 3 behind', ' T-1896 ▶ work · +0 commits · 3 behind', ' T-1889 ⧗ queue · +5 commits · 5 behind'])
})

/** A fake git for the sample: main's log, and each branch's counts and fork point; T-725's count fails. */
function fakeGit(calls: string[][], failing = 'symcc/T-725') {
  return async (argv: readonly string[]) => {
    calls.push([...argv])
    const a = argv.slice(1)
    if (a[0] === 'log') return done({ stdout: branchFactsAt(T0).commits.slice(0, 7).map(c => `${c.sha} ${Math.floor(c.at / 1000)}`).join('\n') + '\n' })
    if (a[0] === 'rev-list') {
      if (a[3] === `main...${failing}`) return done({ exitCode: 128, stderr: 'fatal: bad revision' })
      return done({ stdout: a[3] === 'main...symcc/T-721' ? '1\t3\n' : '4\t0\n' })
    }
    if (a[0] === 'merge-base') return done({ stdout: `${a[2] === 'symcc/T-721' ? sha('c2') : sha('c5')}\n` })
    return done()
  }
}

test('T-727: the app reads the branch figures with read-only git, keeps them ~30 s, and a failing git command drops only that row', async () => {
  S.root = '/repo'
  S.gitState = 'ok'
  const calls: string[][] = []
  const f = fakeHost({ run: fakeGit(calls, 'symcc/none') })
  const board = { ...emptyBoard(), tasks: branchTasks(T0) as never[] }
  const facts = await readBranches(f.host, 'main', board, T0)
  expect(facts!.commits.map(c => c.sha)).toEqual(branchFactsAt(T0).commits.slice(0, 7).map(c => c.sha))
  expect(facts!.commits[0]!.at).toBe(Math.floor(branchFactsAt(T0).commits[0]!.at / 1000) * 1000)
  expect(facts!.tasks).toEqual({ 'T-721': { ahead: 3, behind: 1, base: sha('c2') }, 'T-725': { ahead: 0, behind: 4, base: sha('c5') } })
  // only read-only commands, in the project's folder
  for (const c of calls) expect(['log', 'rev-list', 'merge-base']).toContain(c[1])
  expect(calls.some(c => c.join(' ') === 'git rev-list --left-right --count main...symcc/T-721')).toBe(true)

  // a failing count drops only T-725; the section still shows the others
  const g = fakeHost({ run: fakeGit([]) })
  const first = branchFacts(g.host, board, 'main', T0)
  expect(first.facts).toBe(undefined)
  await first.done
  const view = g.panel.view() as unknown as { branches: ReturnType<typeof branchFactsAt> }
  expect(Object.keys(view.branches.tasks)).toEqual(['T-721'])
  const rows = liveBranches({ tasks: branchTasks(T0) as never[], branches: view.branches }, T0, 100)!.rows.map(r => r.id)
  expect(rows).toEqual(['T-724', 'T-721', 'T-726'])
  // kept: no new read within BRANCH_CACHE_MS, and publish puts them in the view at once
  const again = branchFacts(g.host, board, 'main', T0 + 1000)
  expect(again.done).toBe(undefined)
  expect(again.facts?.tasks['T-721']?.ahead).toBe(3)
  expect(branchFacts(g.host, board, 'main', T0 + BRANCH_CACHE_MS + 1).done).toBeDefined()
  // the main line's log failing: no section at all
  const h = fakeHost({ run: async argv => (argv[1] === 'log' ? done({ exitCode: 128 }) : done()) })
  expect(await readBranches(h.host, 'main', board, T0)).toBe(null)
})

test('T-727: publish puts the last branch figures in the board view (as OpenCode reads view.json)', async () => {
  S.root = '/repo'
  S.gitState = 'ok'
  const g = fakeHost({ run: fakeGit([], 'symcc/none') })
  const now = Date.now()
  const board = { ...emptyBoard(), tasks: branchTasks(now) as never[] }
  await branchFacts(g.host, board, 'main', now).done
  await publish(g.host, board)
  const v = g.panel.view() as unknown as { branches?: { tasks: Record<string, unknown> } }
  expect(Object.keys(v.branches?.tasks ?? {}).sort()).toEqual(['T-721', 'T-725'])
  // no git: no figures
  S.gitState = 'no-git'
  await publish(g.host, board)
  expect('branches' in g.panel.view()).toBe(false)
})

type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const textOf = (n: unknown): string => (typeof n === 'string' ? n : !n || typeof n !== 'object' ? '' : ((n as Node).children ?? []).map(textOf).join(''))
/** The lines of a drawn page, top to bottom (a row Box is one line; hidden Boxes draw nothing). */
const pageLines = (n: unknown): string[] => {
  const x = n as Node
  if (!x || typeof x !== 'object') return []
  if (x.type === 'Box') {
    if (x.props?.display === 'none') return []
    return x.props?.flexDirection === 'row' ? [textOf(x)] : (x.children ?? []).flatMap(pageLines)
  }
  return [textOf(x)]
}

const liveView = () => ({ shape: 'view-1', value: { tasks: branchTasks(T0), working: [], scouts: [], mode: 'auto', home_branch: 'main', test_sets: [{ name: 'always', commands: ['npm test'] }], driving: true, checker: true, max_parallel: 3, branches: branchFactsAt(T0) } })

for (const bodyColumns of [100, 40])
  test(`T-727: the terminal Live tab draws the Branches section at ${bodyColumns} columns, and Enter on a row opens its task`, async ($, on) => {
    seedBoard(on, { view: liveView() })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'terminal' })
    await ui.press({ key: 'tab-live' })
    const want = linesOf(liveBranches({ tasks: branchTasks(T0) as never[], branches: branchFactsAt(T0) }, T0, bodyColumns)!)
    // the section's lines, in order, right under the lane (and over the rule)
    const lines = pageLines(await ui.drawn())
    const at = lines.indexOf(want[0]!)
    expect(at).toBeGreaterThan(0)
    // T-933: the key line is the last lines, after the BRANCHES section and the footer
    const legendAt = lines.findIndex(l => l.trimStart().startsWith('✧ = an agent works here'))
    expect(legendAt).toBeGreaterThan(at)
    // T-789: an empty line under the heading, then the section's lines
    expect(lines[at + 1]!.trim()).toBe('')
    expect([lines[at], ...lines.slice(at + 2, at + 1 + want.length)]).toEqual(want)
    for (const l of lines) expect(textWidth(l)).toBeLessThanOrEqual(bodyColumns)
    // each task row is a row Button that opens its task (Enter on it)
    const rows: string[] = []
    for (const id of ['T-724', 'T-721', 'T-725', 'T-726']) rows.push((await ui.find({ key: branchKey(id) }))!.text)
    expect(rows).toEqual(want.slice(2))
    await ui.press({ key: branchKey('T-725') })
    expect(pageLines(await ui.drawn()).includes(want[0]!)).toBe(false)
    expect(await ui.find({ type: 'Text', text: /Guide: Live tab/ })).toBeDefined()
    await ui.press({ key: 'back' })
    expect(pageLines(await ui.drawn()).includes(want[0]!)).toBe(true)
    await ui.press({ key: 'tab-tasks' })
    await ui.unmount()
  })

for (const bodyColumns of [40, 64, 100])
  test(`T-1004: the VS Code Live tab draws main and each branch on one line, no SVG, nothing wider than the panel (${bodyColumns} columns)`, async ($, on) => {
    seedBoard(on, { view: liveView() })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'vscode' })
    await ui.press({ key: 'tab-live' })
    expect((await ui.find({ key: 'live-br-head' }))?.text).toBe('Branches')
    const keys = (await ui.findAll({})).map(n => String(n.key))
    expect(keys.indexOf('live-lanes')).toBeLessThan(keys.indexOf('live-br-head'))
    expect(keys.indexOf('live-divider')).toBe(-1)
    // no graph pictures in the section
    // (the only pictures left are the lanes' tracks and their station header)
    expect((await ui.findAll({ type: 'Svg' })).filter(x => !/^T-\d+ at /.test(String(x.props.alt)) && !String(x.props.source).includes('<text')).map(x => x.props.alt)).toEqual([])
    // one line each: main and the task branches, the id cell then the figures
    const row = async (k: string) => (await ui.find({ key: k }))
    for (const k of ['live-br-main-row', 'live-br-line:T-724', 'live-br-line:T-721', 'live-br-line:T-725', 'live-br-line:T-726']) expect([k, (await row(k))?.props.flexDirection ?? 'row']).toEqual([k, 'row'])
    const inner = liveInner(bodyColumns)
    const cell = Number((await row('live-br-main-row-id'))?.props.width)
    expect(cell).toBeGreaterThanOrEqual(5)
    const figs = [['live-br-main-text', 'c1c1c1c · 2 min ago'], ['live-br-note:T-721', '▶ work · +3 commits · 1 behind'], ['live-br-note:T-726', 'not started']] as const
    for (const [k, want] of figs) {
      const t = String((await row(k))?.text)
      expect(t.length + cell + 1).toBeLessThanOrEqual(inner)
      if (bodyColumns >= 64) expect(t).toBe(want)
    }
    expect(String((await row('live-br-note:T-724'))?.text)).toMatch(/^merged 3m ago/)
    // a narrow panel gets core's shorter wording, so the "behind" count stays
    expect(String((await row('live-br-note:T-725'))?.text)).toMatch(/\d+ behind$|↓\d+$/)
    for (const id of ['T-724', 'T-721', 'T-725', 'T-726']) expect((await ui.find({ key: branchKey(id) }))?.props.pressableLinks).toEqual([vsHref('task', id)])
  await ui.press({ key: branchKey('T-721'), link: { href: vsHref('task', 'T-721') } })
  expect(await ui.find({ key: 'live-br-head' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Record which test failed/ })).toBeDefined()
  await ui.press({ key: 'back' })
  expect(await ui.find({ key: 'live-br-head' })).toBeDefined()
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})

// T-738, T-747, T-789: each section of the Live tab starts with a bold UPPERCASE heading, no "▍" (Tasks first, right under the tab row: T-938 put the mode line in Today as its "Now:" row; then
// Branches, Today; T-820: Branches, then Today; T-2085: Organizational memory moved to the Memory page, one "Memory:" line ends Today), with one empty line just above it, none above the first, never two, and one under it; no
// "── Name ──" rules and no full-width rule between the sections (only the footer's, under the last one).
const LIVE_HEADS = ['BRANCHES', 'TODAY'].map(h => (l: string) => l.startsWith(`─── ❯ ${h}`))
for (const surface of ['terminal', 'desktop', 'mobile'] as const)
  test(`T-738, T-747: the ${surface} Live tab has an UPPERCASE heading for each section, one empty line above and under each, none above the first`, async ($, on) => {
    const all = liveView()
    // T-786: nothing waits for the owner here (▍Needs you has its own tests)
    seedBoard(on, { view: { ...all, value: { ...all.value, tasks: all.value.tasks.filter(t => !['review', 'waiting', 'failed'].includes(t.status)) } } })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface })
    await ui.press({ key: 'tab-live' })
    const lines = pageLines(await ui.drawn())
    const first = lines.findIndex(l => l.startsWith('─── ❯ TASKS '))
    expect(first).toBeGreaterThan(0)
    expect(lines[first - 1]!.trim() === '').toBe(false)
    const live = lines.slice(first)
    expect(live[0]).toMatch(/^─── ❯ TASKS ─+$/)
    // T-938: the mode line only as ▍Today's first row
    expect(lines.filter(l => l.includes(' busy'))).toEqual([live[live.findIndex(l => l.startsWith('─── ❯ TODAY')) + 2]])
    expect(live[live.findIndex(l => l.startsWith('─── ❯ TODAY')) + 2]).toMatch(/^ Now: ⏵ /)
    expect(live.some(l => l.includes('▍'))).toBe(false)
    const heads = live.filter(l => LIVE_HEADS.some(h => h(l)) || l.startsWith('─── ❯ TASKS '))
    expect(heads.slice(0, 3).map(h => h.split(' ')[2])).toEqual(['TASKS', 'BRANCHES', 'TODAY'])
    // T-810: every heading ends in a thin rule to the page width (80)
    for (const h of heads) expect([h, textWidth(h)]).toEqual([h, 80])
    // T-2085: no Lead rules or Organizational memory section, only the Memory summary line
    expect(heads.length).toBe(3)
    expect(live.some(l => l.startsWith('─── ❯ ORGANIZATIONAL MEMORY') || l.startsWith('─── ❯ LEAD RULES'))).toBe(false)
    expect(live.some(l => /^.Memory: \d+ rules · \d+ notes {2}m opens$/.test(l))).toBe(true)
    expect(live.filter(l => (!l.startsWith('─── ❯ ') && l.includes('── ')) || /^─+$/.test(l)).length).toBe(1)
    // the lines under a heading are indented by 1 (T-767; a running lane starts "▶ ")
    for (const l of [' ▶ T-7', '  main ', ' ✓ ', ' Memory: ']) expect([l, live.some(x => x.startsWith(l))]).toEqual([l, true])
    for (const isHead of LIVE_HEADS) {
      const at = live.findIndex(isHead)
      expect([at, at > 0]).toEqual([at, true])
      expect([live[at], live[at - 1]!.trim()]).toEqual([live[at], ''])
      expect([live[at], live[at - 2]!.trim() === '']).toEqual([live[at], false])
      expect([live[at], live[at + 1]!.trim()]).toEqual([live[at], ''])
      expect([live[at], live[at + 2]!.trim() === '']).toEqual([live[at], false])
    }
    await ui.press({ key: 'tab-tasks' })
    await ui.unmount()
  })

type VsNode = { type?: string; key?: unknown; props?: Record<string, unknown>; children?: unknown[] }
/** Every node of a drawn tree, depth first. */
const vsNodes = (n: unknown): VsNode[] => (Array.isArray(n) ? n.flatMap(vsNodes) : !n || typeof n !== 'object' ? [] : [n as VsNode, ...((n as VsNode).children ?? []).flatMap(vsNodes)])
const vsKey = (n: VsNode | undefined) => String(n?.key ?? n?.props?.key ?? '')
const vsText = (n: unknown): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : !n || typeof n !== 'object' ? '' : ((n as VsNode).children ?? []).map(vsText).join(''))

// T-973: the VS Code Live tab in sections like VS Code's side bar (the owner's pick "native sections"): Status, Tasks,
// Branches, Today, Organizational memory, each a small bold UPPERCASE heading with a chevron, spaced by the page Box's
// gap (no blank Text lines, no padding), no divider rules anywhere.
test('T-973: the VS Code Live tab has the Status, Tasks, Branches, Today and Organizational memory sections, with headings and no rules or blank rows', async ($, on) => {
  seedBoard(on, { view: liveView() })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 }, surface: 'vscode' })
  await ui.press({ key: 'tab-live' })
  const tree = await ui.drawn()
  const page = vsNodes(tree).find(n => n.type === 'Box' && ((n.children ?? []) as VsNode[]).some(k => vsKey(k) === 'live-tasks'))!
  expect(page.props?.gap).toBe(1)
  expect(((page.children ?? []) as VsNode[]).map(vsKey)).toEqual(['vs-header', 'live-status', 'live-sep-1', 'live-tasks', 'live-sep-2', 'live-br', 'live-sep-3', 'live-today', 'live-sep-4', 'live-om', 'live-foot', 'live-key'])
  // T-1003: each heading is plain bold words (no Button, no chevron, no UPPERCASE), nothing folds; the Tasks heading has its dim backlog count
  const heads: [string, string][] = [['live-status-head', 'Status'], ['live-tasks-head', 'Tasks'], ['live-br-head', 'Branches'], ['live-today-head', 'Today']]
  const backlog = liveView().value.tasks.filter(t => t.status === 'backlog').length
  for (const [k, label] of heads) {
    const b = await ui.find({ key: k })
    expect([k, b?.type, b?.props.label, b?.text]).toEqual([k, 'Box', undefined, k === 'live-tasks-head' && backlog ? `${label}${backlog} backlog` : k === 'live-today-head' ? `${label}${String((await ui.find({ key: 'live-today-range' }))?.props.text)}` : label])
    expect([k, vsNodes(b).find(n => n.type === 'Text')?.props?.bold]).toEqual([k, true])
  }
  expect((await ui.findAll({ type: 'Button' })).filter(b => /^[▾▸]/.test(String(b.props.label)))).toEqual([])
  // Organizational memory is one line: its name, "n / 60", and an "All notes" link
  const om = await ui.find({ key: 'live-om' })
  expect([om?.type, /^Organizational memory\d+ \/ 60$/.test(String((await ui.find({ key: 'live-om-head' }))?.text))]).toEqual(['Box', true])
  const all = await ui.find({ key: 'live-om-all' })
  expect([all?.type, all?.props.text]).toEqual(['Markdown', `[All notes](${vsHref('page', 'orgmem')})`])
  // Status: Mode (with "change" a link), Scouts, Branch, Tests as label/value rows
  const status = async (k: string) => [(await ui.find({ key: `live-status-rows-${k}-label` }))?.text, (await ui.find({ key: `live-status-rows-${k}-value` }))?.text]
  expect((await status('mode'))[0]).toBe('Mode')
  expect((await status('mode'))[1]).toMatch(/^⏵ auto merge · agents \d\/3 busy/)
  expect((await ui.find({ key: 'live-mode-switch' }))?.props.text).toBe(`[change](${vsHref('mode', 'review')})`)
  expect((await status('scouts'))[0]).toBe('Scouts')
  expect((await status('branch'))[0]).toBe('Branch')
  expect((await status('branch'))[1]).toMatch(/^main\s*· (this|another) window drives$/)
  expect((await status('tests'))[0]).toBe('Tests')
  expect((await status('tests'))[1]).toMatch(/· \d+ min · \d+ retr(y|ies)$/)
  // Today: its rows
  for (const k of ['results', 'tokens', 'time']) expect([k, !!(await ui.find({ key: `live-today-rows-${k}` }))]).toEqual([k, true])
  // no divider rules, no blank Text rows, no padding or margin on top of the page's gap
  const ruleTexts = new Set(vsNodes(page).filter(n => vsKey(n) === 'tabs-rule' || vsKey(n).startsWith('live-sep-')).flatMap(n => vsNodes(n)))
  const texts = vsNodes(page).filter(n => n.type === 'Text' && !ruleTexts.has(n)).map(vsText)
  expect(texts.filter(t => /[─—]{3,}/.test(t))).toEqual([])
  expect(texts.filter(t => t.length > 0 && !t.trim())).toEqual([])
  for (const c of (page.children ?? []) as VsNode[]) expect([vsKey(c), c?.props?.paddingTop ?? 0, c?.props?.marginTop ?? 0, c?.props?.paddingBottom ?? 0]).toEqual([vsKey(c), 0, 0, 0])
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})

// T-1037: one thin separator between each pair of shown sections: none on top or at the bottom, none doubled when Branches is hidden
for (const hideBranches of [false, true])
  test(`T-1037: the VS Code Live tab has one separator between each pair of sections${hideBranches ? ' (no Branches)' : ''}`, async ($, on) => {
    const view = liveView()
    if (hideBranches) (view.value as { branches?: unknown }).branches = undefined
    seedBoard(on, { view })
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface: 'vscode' })
    await ui.press({ key: 'tab-live' })
    const page = vsNodes(await ui.drawn()).find(n => n.type === 'Box' && ((n.children ?? []) as VsNode[]).some(k => vsKey(k) === 'live-tasks'))!
    const keys = ((page.children ?? []) as VsNode[]).map(vsKey).filter(k => k !== 'vs-header' && k !== 'live-foot' && k !== 'live-key')
    const sections = hideBranches ? ['live-status', 'live-tasks', 'live-today', 'live-om'] : ['live-status', 'live-tasks', 'live-br', 'live-today', 'live-om']
    expect(keys.filter(k => !k.startsWith('live-sep-'))).toEqual(sections)
    expect(keys.map(k => (k.startsWith('live-sep-') ? '-' : 's')).join('')).toBe(sections.map(() => 's').join('-'))
    const sep = vsNodes(page).find(n => vsKey(n) === 'live-sep-1')!
    expect(vsText(sep)).toMatch(/^─+$/)
    await ui.press({ key: 'tab-tasks' })
    await ui.unmount()
  })

test('T-1003: nothing folds on the VS Code Live tab: a heading is not pressable, every section stays open', async ($, on) => {
  seedBoard(on, { view: liveView() })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 }, surface: 'vscode' })
  await ui.press({ key: 'tab-live' })
  for (const k of ['live-status-rows', 'live-today-rows', 'live-lanes']) expect([k, !!(await ui.find({ key: k }))]).toEqual([k, true])
  for (const k of ['live-status-head', 'live-today-head', 'live-om-head']) expect([k, (await ui.find({ key: k }))?.type]).toEqual([k, 'Box'])
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})

test('T-773: a freshly opened VS Code board (no tab saved) shows the Live tab and draws the Live page', async ($, on) => {
  seedBoard(on, { view: liveView(), tab: undefined })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 }, surface: 'vscode' })
  const tabs = await tabBar(ui)
  expect(tabs.text?.startsWith('**Live**')).toBe(true)
  expect((await ui.find({ key: 'live-br-head' }))?.text).toBe('Branches')
  await ui.unmount()
})

test('T-794: a task merged 3 minutes ago keeps a dim Branches row joining main; 11 minutes ago it has none; only finished rows still show the section; the same tasks as the Tasks lanes', () => {
  const tasks = branchTasks(T0) as { id: string; status: string; timeline: { kind: string; at: string; text: string }[] }[]
  const merged = (id: string, minAgo: number) => ({ ...tasks[3]!, id, timeline: [{ kind: 'merged', at: new Date(T0 - minAgo * 60_000).toISOString(), text: 'merged' }] })
  const only = [merged('T-724', 3), merged('T-730', 11), merged('T-731', 1), merged('T-732', 2), merged('T-733', 4)]
  const view = { tasks: only as never[], branches: { ...branchFactsAt(T0), tasks: {} } }
  const b = liveBranches(view, T0, 100)!
  // (c) only finished rows: the section shows; (b) 11 minutes: none; at most 3, newest first
  expect(b.rows.map(r => r.id)).toEqual(['T-731', 'T-732', 'T-724'])
  const row = b.rows.find(r => r.id === 'T-724')!
  // (a) dim, joins main at its merge commit (c1 = the newest)
  expect(segText(row.segs)).toContain('◀ T-724  merged 3m ago (c1c1c1c)')
  expect(row.segs.filter(s => s.text.includes('merged') || s.text === '◀').every(s => s.tone === 'dim')).toBe(true)
  expect(row.col).toBe(b.commits.length - 1)
  // (d) the same tasks as ▍Tasks
  expect(b.rows.map(r => r.id)).toEqual(liveFinishedLanes(view, T0).map(l => l.id))
  // the newest finished one first
  const mixed = liveBranches({ ...sample(), tasks: [...(sample().tasks as never[]), merged('T-740', 2) as never] }, T0, 100)!
  expect(mixed.rows.map(r => r.id)).toEqual(['T-740', 'T-724', 'T-721', 'T-725', 'T-726'])
  // a merge commit not among the commits shown: joins at the left edge, like open branches
  const far = branchTasks(T0).map(t => (t.id === 'T-724' ? { ...t, merged: 'c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6' } : t))
  const narrow = liveBranches({ tasks: far as never[], branches: branchFactsAt(T0) }, T0, 40)!
  expect(narrow.rows.find(r => r.id === 'T-724')!.col).toBe(0)
})

test('T-1004: the VS Code branch figures keep their colors: far behind is the warning color', async ($, on) => {
  const base = liveView()
  const late = { ...base, value: { ...base.value, branches: { ...branchFactsAt(T0), tasks: { ...branchFactsAt(T0).tasks, 'T-725': { ahead: 2, behind: 9, base: sha('c9') } } } } }
  seedBoard(on, { view: late })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 64 }, surface: 'vscode' })
  await ui.press({ key: 'tab-live' })
  const texts = (await ui.findAll({ type: 'Text' })).filter(t => /9 behind/.test(String(t.text)))
  expect(texts.length).toBe(1)
  const dim = (await ui.findAll({ type: 'Text' })).find(t => /^\+3 commits$/.test(String(t.text)))
  expect(dim).toBeDefined()
  expect(texts[0]!.props.color).not.toBe(dim!.props.color)
})

test('T-1212: the figures are read again when a project path moves', async () => {
  S.root = '/repo'
  S.gitState = 'ok'
  S.projects = { api: '/r/one' }
  const g = fakeHost({ run: fakeGit([], 'symcc/none') })
  const board = { ...emptyBoard(), tasks: branchTasks(T0).map(t => ({ ...t, project: 'api' })) as never[] }
  await branchFacts(g.host, board, 'main', T0).done
  expect(branchFacts(g.host, board, 'main', T0 + 1000).done).toBe(undefined)
  S.projects = { api: '/r/two' }
  expect(branchFacts(g.host, board, 'main', T0 + 2000).done).toBeDefined()
})

// T-1234: the VS Code Live tab's Tests row uses the banner's facts: the board's test sets, then each project's, a warning per
// project with none; the board-wide warning only when the board and every project have none.
const TESTS_CASES: [string, Record<string, unknown>, (t: string) => void][] = [
  ['two projects with tests: no warning', { api: { test_sets: [{ name: 'always', commands: ['go test'] }] }, web: { test_sets: [{ name: 'always', commands: ['pytest'] }] } }, t => { expect(t).toContain('api: 1 set'); expect(t).not.toContain('no test command') }],
  ['a project without tests: its own warning', { api: {}, web: { test_sets: [{ name: 'always', commands: ['pytest'] }] } }, t => { expect(t).toContain('api: no test command'); expect(t).toContain('web: 1 set') }],
  ['no projects: the board-wide warning', {}, t => { expect(t).toContain('no test command'); expect(t).not.toContain(': no test command') }],
]
for (const cols of [40, 64, 100])
  for (const [name, projects, check] of TESTS_CASES)
    test(`T-1234: the VS Code Tests row, ${name}, at ${cols} columns`, async ($, on) => {
      const view = liveView()
      Object.assign(view.value as Record<string, unknown>, { test_sets: [], projects })
      seedBoard(on, { view })
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: cols }, surface: 'vscode' })
      await ui.press({ key: 'tab-live' })
      check(String((await ui.find({ key: 'live-status-rows-tests-value' }))?.text))
      await ui.press({ key: 'tab-tasks' })
      await ui.unmount()
    })
