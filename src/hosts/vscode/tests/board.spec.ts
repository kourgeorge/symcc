// The board's serve side (../board.ts) with a fake session: what a webview gets when it opens, what is kept between
// runs, a network problem and the proxy, files and sessions the lead names, worktree actions and their confirms, the
// notices and the status bar item. Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openBoard, type BoardOptions, type BoardSession } from '../board'
import type { EditorAction, Provider, Surface } from '../contract'
import { leadChat, type LeadChoice, type LeadEvent } from '../lead'
import { NewAgentNeeded, type SdkSendOptions } from '../sdk'
import type { ChatItem, ModelInfo, PanelNeed, PanelOrgNote, PanelStep, PanelView, PanelWorktree, ToWebview } from '../protocol'
import { LEAD_AGENT, addStep, turnSteps } from '../steps'
import { fakeSdk, until } from './fake-sdk'
import { panelView } from '../view'
import { addTask } from '../../../engine/core/task'
import { emptyBoard } from '../../../engine/core/board-file'
import { splitBoard } from '../../../engine/core/board-parts'
import { addQuestion } from '../../../engine/core/questions'
import { S, liveTodayRows, parseBoard, taskCopyText, TODAY_RANGES } from '../../../engine/engine'
import { todayAt } from '../../../tests/day-clock'
import { STAGES_LABEL } from '../../../engine/core/details'

test('T-1891: the panel view lists the scouts active first, paused second, each by name, so the webview draws them as given', () => {
  const scouts = [
    { name: 'b', every_minutes: 60, last_run: null, running: false },
    { name: 'a', every_minutes: 60, last_run: null, running: false, paused: true },
    { name: 'c', every_minutes: 60, last_run: null, running: false, next_run: new Date(Date.now() + 5 * 60_000).toISOString() },
    { name: 'd', every_minutes: 60, last_run: null, running: true, paused: true },
  ]
  const v = panelView({ ...emptyBoard(), scouts } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() })
  expect(v.scouts.map(s => s.name)).toEqual(['b', 'c', 'a', 'd'])
})

test("T-1756: an open task on the Board tab has a titled, separated part for each kind of content, Claude Code's task page order, and keeps all of it", async () => {
  // the webview pulls in lit web components that need a browser, so this reads the page's source and its styles
  const webview = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'webview')
  const page = await readFile(join(webview, 'board-page.tsx'), 'utf8')
  const css = await readFile(join(webview, 'board.css'), 'utf8')
  const row = page.slice(page.indexOf('export function TaskRow'), page.indexOf('const workTitle'))
  const body = row.slice(row.indexOf('<div className="task-body">'))

  // the titled parts, in this order; the timeline and the session keep the headings they draw themselves
  const parts = [...body.matchAll(/<DetailSection task=\{task\} part="(\w+)" title=\{?"?([^"}]+)"?\}?/g)].map(m => [m[1], m[2]])
  expect(parts).toEqual([
    ['progress', 'Progress'],
    ['work', 'workTitle(task)'],
    ['reports', 'Report files'],
    ['facts', 'Details'],
    ['branch', 'branchTitle(task)'],
    ['changes', 'task.changes.title'],
    ['deps', 'Dependencies'],
    ['what', 'What to do'],
    ['checker', 'Checker report'],
  ])
  expect(page).toContain("t.status === 'done' ? 'Done'")
  expect(page).toContain("'Work so far'")
  expect(body.match(/<div className="detail-section">/g)?.length).toBe(2)

  // each part is a section named by a real heading
  const section = page.slice(page.indexOf('function DetailSection'))
  expect(section).toContain('<section className={`detail-section')
  expect(section).toContain('aria-labelledby={id}')
  expect(section).toContain('<h4 className="part-head" id={id}>')

  // nothing the open task showed before is lost, and each sits in its own part
  const inPart = (part: string, what: string) => {
    const from = body.indexOf(`part="${part}"`)
    const to = body.indexOf('</DetailSection>', from)
    expect(from).toBeGreaterThan(-1)
    expect(body.slice(from, to)).toContain(what)
  }
  inPart('progress', '<TaskStageStepper task={task} lane={lane} stages={stages} />')
  inPart('work', '<Markdown text={task.done} onTask={onTask} />')
  inPart('work', '<Linked text={task.note} onTask={onTask} />')
  inPart('reports', '<ReportFiles task={task.id} reports={task.reports} onTask={onTask} />')
  inPart('facts', '<DetailRows rows={rows} onTask={onTask} />')
  inPart('facts', '<WorkerReport result={task.reportResult} task={task} />')
  inPart('branch', '<BranchGraph branch={task.branch} />')
  inPart('branch', '<Size size={task.size!} />')
  inPart('deps', '<TaskDepChips task={task} tasks={tasks} onTask={onTask} />')
  inPart('what', '<Markdown text={task.details} onTask={onTask} />')
  inPart('checker', '<CheckerReport checker={task.checker} onTask={onTask} />')
  // T-1918: the buttons left the body for the page's header (TaskHeadActions), none at the bottom
  expect(body).not.toContain('part="actions"')
  expect(body).not.toContain('task.actions')
  expect(body).toContain('<TaskTimelineList task={task} news={news} onTask={onTask} />')
  expect(body).toContain('<TaskSession task={task} steps={steps} onOpenSession={onOpenSession} />')

  // separated by the theme's own line, the first part without one; the headings in the theme's colors
  const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)))
  expect(rule('.task-body > .detail-section')).toContain('border-top: 1px solid var(--line)')
  expect(rule('.task-body > .detail-section:first-child')).toContain('border-top: 0')
  expect(css).toMatch(/\.task-body > \.detail-section \.part-head,[^{]*\.vtimeline-head h4,[^{]*\.session-head h4 \{[^}]*var\(--vscode-settings-headerForeground, var\(--fg\)\)/)
})

test('T-2097: the open task page draws the way to the merge once, in Progress: its Details leave out core\'s Stages row', async () => {
  const webview = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'webview')
  const page = await readFile(join(webview, 'board-page.tsx'), 'utf8')
  const body = page.slice(page.indexOf('export function TaskBody'), page.indexOf('const workTitle'))
  // core names the row Stages; the page drops that very row from Details and keeps the Progress part
  expect(STAGES_LABEL).toBe('Stages')
  expect(page).toContain(`export const STAGES_ROW = '${STAGES_LABEL}'`)
  expect(page).toMatch(/const factRows = \(task: PanelTask\) => \(task\.rows \?\? \[\]\)\.filter\(r => r\.label !== STAGES_ROW\)/)
  expect(body).toContain('const rows = factRows(task)')
  expect(body).toContain('<DetailRows rows={rows} onTask={onTask} />')
  expect(body).not.toContain('rows={task.rows}')
  expect(body).toContain('<DetailSection task={task} part="progress" title="Progress">')
  expect(body).toContain('<TaskStageStepper task={task} lane={lane} stages={stages} />')
  // the panel view still sends the row (Claude Code's task pages draw it), so only the page leaves it out
  const nowMs = Date.now()
  const at = new Date(nowMs - 60_000).toISOString()
  const t = { id: 'T-1', title: 'x', status: 'doing', created_at: at, updated_at: at, files: ['src/'], after: [], timeline: [], runs: [{ started: at }] }
  const v = panelView({ ...emptyBoard(), tasks: [t] } as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(v.tasks[0]!.rows?.[0]?.label).toBe('Stages')
  expect(v.tasks[0]!.rows?.some(r => r.label === 'Steps')).toBe(false)
})

test('T-1735: the backlog is newest first, as Claude Code lists it; the other tasks keep their order', () => {
  const nowMs = Date.now()
  const at = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const task = (id: string, status: string, created: string) => ({ id, title: id, status, created_at: created, updated_at: created, files: ['src/'], timeline: [] })
  const tasks = [task('T-3', 'backlog', at(30)), task('T-2', 'todo', at(25)), task('T-7', 'backlog', at(20)), task('T-1', 'todo', at(15)), task('T-5', 'backlog', at(10)), task('T-4', 'done', at(5))]
  const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(v.tasks.filter(t => t.status === 'backlog').map(t => t.id)).toEqual(['T-5', 'T-7', 'T-3'])
  expect(v.tasks.filter(t => t.status !== 'backlog').map(t => t.id)).toEqual(['T-2', 'T-1', 'T-4'])
  expect(v.counts.backlog).toBe(3)
})

test("T-1753: panelView gives the Now pane Claude Code's Branches and its Today rows for every range, from the engine's own figures", () => {
  const nowMs = todayAt(12)
  const iso = (ago: number) => new Date(nowMs - ago).toISOString()
  const tasks = [
    { id: 'T-1', title: 'Shipped one', status: 'done', created_at: iso(7_200_000), updated_at: iso(600_000), files: ['src/'], merged: 'abcdef1234567', timeline: [{ kind: 'merged', at: iso(600_000), text: 'merged' }] },
    { id: 'T-2', title: 'Busy one', status: 'doing', branch: 'symcc/x/T-2', created_at: iso(3_600_000), updated_at: iso(60_000), files: ['src/'], attempts: 1, runs: [{ started: iso(1_800_000) }], timeline: [] },
  ]
  const branches = { into: 'main', commits: [{ sha: 'abcdef1234567', at: nowMs - 600_000 }, { sha: '1234567abcdef', at: nowMs - 7_200_000 }], tasks: { 'T-2': { ahead: 3, behind: 1, base: '1234567abcdef' } }, at: nowMs }
  const board = { ...emptyBoard(), tasks, branches }
  const v = panelView(board as never, { project: 'p', dir: '/tmp/p', nowMs })

  // Branches: the main line and a row per task branch, each with its task id (the client opens it on the board)
  expect(v.branches?.length).toBe(1)
  const block = v.branches![0]!
  expect(block.name).toBe('main')
  expect(block.right).toContain('abcdef1')
  // T-1793: the real number of recent commits, for the main line's dots
  expect(block.commits).toBe(2)
  const row = block.rows.find(r => r.id === 'T-2')!
  expect(row.kind).toBe('branch')
  expect(row.segs.map(s => s.text).join('')).toContain('+3 commits · 1 behind')
  expect(row.segs[0]!.text).toBe('T-2')

  // Today: the four ranges in Claude Code's order, each the engine's liveTodayRows for it, Now first (T-1897)
  expect(v.today?.map(t => [t.range, t.label, t.name])).toEqual(TODAY_RANGES.map(r => [r.range, r.label, r.name]))
  for (const t of v.today!) {
    const engine = liveTodayRows({ tasks: tasks as never }, nowMs, undefined, t.range)
    expect(t.rows[0]!.key).toBe('now')
    expect(t.rows.slice(1).map(r => [r.key, r.label, r.segs.map(s => s.text).join('')])).toEqual(engine.map(r => [r.key, r.label, r.segs.map(s => s.text).join('').replace(/^\s+/, '')]))
  }
  const results = (range: string) => v.today!.find(t => t.range === range)!.rows.find(r => r.key === 'results')!.segs.map(s => s.text).join('')
  expect(results('today')).toContain('✓ 1 merged')
  expect(results('yesterday')).toContain('✓ 0 merged')
  expect(v.today![0]!.rows.map(r => r.key)).toContain('tokens')
  expect(v.today![0]!.rows.map(r => r.key)).toContain('time')

  // No branch figures (git not read yet): no Branches; Today is always there
  const bare = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(bare.branches).toBeUndefined()
  expect(bare.today?.length).toBe(4)
})

test("T-1786: panelView passes the Tokens row's who shares on to the panel for its stacked bar", () => {
  const nowMs = todayAt(12)
  const tasks = [{ id: 'T-1', title: 'One', status: 'done', created_at: new Date(nowMs - 7_200_000).toISOString(), updated_at: new Date(nowMs - 600_000).toISOString(), files: [], runs: [{ started: new Date(nowMs - 3_600_000).toISOString(), ended: new Date(nowMs - 1_800_000).toISOString(), agents: [{ kind: 'worker', started: new Date(nowMs - 3_600_000).toISOString(), ended: new Date(nowMs - 2_400_000).toISOString(), tokens: { input: 750_000 } }, { kind: 'checker', started: new Date(nowMs - 2_400_000).toISOString(), ended: new Date(nowMs - 1_800_000).toISOString(), tokens: { input: 250_000 } }] }], timeline: [] }]
  const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const bar = v.today![0]!.rows.find(r => r.key === 'tokens')!.bar
  expect(bar?.map(x => [x.who, x.tokens, x.share])).toEqual([['workers', 750_000, '75%'], ['checkers', 250_000, '25%']])
  expect(v.today![0]!.rows.filter(r => r.key !== 'tokens').every(r => r.bar === undefined)).toBe(true)
})

test('panelView keeps every dropped task newest-finished first and leaves other groups unchanged', () => {
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const nowMs = today.getTime()
  const at = (days: number, hours = 0) => {
    const date = new Date(nowMs)
    date.setDate(date.getDate() - days)
    date.setHours(12 - hours, 0, 0, 0)
    return date.toISOString()
  }
  const task = (id: string, status: string, updated: string) => ({ id, title: id, status, created_at: updated, updated_at: updated, files: ['src/'], timeline: [] })
  const tasks = [
    task('T-1', 'dropped', at(2)),
    task('T-2', 'dropped', at(0, 2)),
    task('T-3', 'done', at(3)),
    task('T-4', 'todo', at(3)),
    task('T-5', 'failed', at(3)),
    task('T-6', 'done', at(3, 6)),
    task('T-7', 'done', at(4)),
  ]
  const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })

  expect(v.tasks.filter(t => t.status === 'dropped').map(t => t.id)).toEqual(['T-2', 'T-1'])
  expect(v.doneToday).toEqual([])
  expect(v.doneDays?.map(day => day.ids)).toEqual([['T-3', 'T-6'], ['T-7']])
  expect(v.tasks.filter(t => t.status === 'todo').map(t => t.id)).toEqual(['T-4'])
  expect(v.tasks.filter(t => t.status === 'failed').map(t => t.id)).toEqual(['T-5'])
})

test('T-2036: the done groups are ids into tasks, and the view holds each done task once', () => {
  const nowMs = todayAt(12)
  const iso = (days: number) => new Date(nowMs - days * 86_400_000).toISOString()
  const tasks = Array.from({ length: 120 }, (_, i) => {
    const id = `T-${i + 1}`
    const at = iso(i % 6)
    return { id, title: id, status: i % 10 === 9 ? 'todo' : 'done', details: `details of ${id} ${'x'.repeat(i % 7 === 0 ? 5000 : 50)}.`, created_at: at, updated_at: at, files: [], timeline: [] }
  })
  const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const ids = [...(v.doneToday ?? []), ...(v.doneDays ?? []).flatMap(d => d.ids)]
  expect(ids.every(id => typeof id === 'string')).toBe(true)
  expect(ids.length).toBe(108)
  expect(new Set(ids).size).toBe(108)
  expect(v.doneDays?.length).toBe(5)
  // each one is a done task in tasks
  const byId = new Map(v.tasks.map(t => [t.id, t]))
  expect(ids.every(id => byId.get(id)?.status === 'done')).toBe(true)
  const json = JSON.stringify(v)
  for (const t of tasks.filter(t => t.status === 'done')) expect(json.split(`details of ${t.id} `).length - 1).toBe(1)
})

test('T-1228: a doing task asking for more time keeps its lane and counts as running (the pause warning)', () => {
  const nowMs = Date.now()
  const iso = new Date(nowMs).toISOString()
  let b = emptyBoard()
  for (const title of ['Asks', 'Runs']) b = addTask(b, { origin: { why: 'a test' }, title, files: ['src/'] }, iso)[0]
  const run = { started: iso, agents: [{ id: 'a', role: 'worker', started: iso }] }
  const tasks = b.tasks.map(t => ({ ...t, status: 'doing', runs: [run], ...(t.id === 'T-1' ? { live: { time_ask: iso } } : {}) }))
  const v = panelView({ ...b, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(v.lanes.map(l => l.id).sort()).toEqual(['T-1', 'T-2'])
  expect(v.needs.map(n => n.id)).toEqual(['T-1'])
  expect(v.counts.running).toBe(2)
})

test("T-1789: a running lane carries the Live tab's second-line facts and core's line; a queued one its place", () => {
  const nowMs = Date.now()
  const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString()
  const base = { details: '', files: [], note: '', priority: 0, after: [], timeline: [], branch: null, created_at: iso(300), updated_at: iso(1) }
  const tasks = [
    { ...base, id: 'T-1', title: 'Done at 1M', status: 'done', attempts: 1, runs: [{ started: iso(300), ended: iso(200), agents: [{ kind: 'worker', started: iso(300), ended: iso(200), tokens: { input: 1_000_000 } }] }], timeline: [{ kind: 'merged', at: iso(200), text: 'try 1 → merged into main' }] },
    { ...base, id: 'T-2', title: 'Runs again', kind: 'bug', status: 'doing', attempts: 2, timeline: [{ kind: 'checker-problems', at: iso(40), text: 'sent back' }, { kind: 'checker-problems', at: iso(35), text: 'sent back' }], runs: [{ started: iso(60), ended: iso(30), agents: [{ kind: 'worker', started: iso(60), ended: iso(35), tokens: { input: 5_400_000 } }, { kind: 'checker', started: iso(35), ended: iso(30), tokens: { input: 1_900_000 } }] }, { started: iso(11) }] },
    { ...base, id: 'T-3', title: 'Queued', status: 'doing', attempts: 1, runs: [{ started: iso(20), ended: iso(10), agents: [{ kind: 'worker', started: iso(20), ended: iso(10), tokens: { input: 500_000 } }] }], live: { checking: { step: 'queue', at: iso(0), place: 2 } }, timeline: [{ kind: 'stage', at: iso(5), text: 'try 1: waits in the merge queue (place 2)', try: 1, step: 'queue' }] },
  ]
  const v = panelView({ ...emptyBoard(), checker: true, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const lane = v.lanes.find(l => l.id === 'T-2')!
  expect([lane.tryNo, lane.tokens, lane.place]).toEqual([2, 7_300_000, undefined])
  // the second-line facts reach the client only through meta, the text the user sees
  const text = (lane.meta ?? []).map(s => s.text).join('')
  expect(text).toMatch(/^try 2\/\d+ · ⏱ 41m · ⌀ 7\.3M \(7\.3×median\) · worker 5\.4M · checker 1\.9M · ⌕ × 2  bug$/)
  expect(lane.meta?.find(s => s.text.includes('×median'))?.tone).toBe('warning')
  const queued = v.lanes.find(l => l.id === 'T-3')!
  expect(queued.stations[queued.at]).toBe('queue')
  expect(queued.place).toBe(2)
  expect((queued.meta ?? []).map(s => s.text).join('')).not.toContain('⌕')
})

test('T-1794: a multiSelect board question is a multiSelect need; a single-choice one is not', () => {
  const nowMs = Date.now()
  const iso = new Date(nowMs).toISOString()
  const [b1] = addQuestion(emptyBoard(), 'Which parts?', ['A', 'B', 'C'], iso, true)
  const [b] = addQuestion(b1, 'Which color?', ['Red', 'Blue'], iso)
  const v = panelView(b as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(v.needs.map(n => [n.id, n.multiSelect, n.meta, n.choices])).toEqual([
    ['Q-1', true, 'Q-1 · question from the lead · pick one or more', ['A', 'B', 'C', 'Answer…']],
    ['Q-2', undefined, 'Q-2 · question from the lead', ['Red', 'Blue', 'Answer…']],
  ])
  expect('multiSelect' in v.needs[1]!).toBe(false)
})

test("T-1977: the task page's Copy puts core's taskCopyText of the task, with its latest report, on the clipboard and answers the toast", async () => {
  const root = await mkdtemp('/tmp/symcc-copy-')
  const iso = new Date().toISOString()
  let b = emptyBoard()
  for (const title of ['Open one', 'Done one']) b = addTask(b, { origin: { why: 'T-1977 test' }, title, details: `Details of ${title}.`, files: ['src/'] }, iso)[0]
  const run = (n: number, id: string) => ({ try: n, started_at: iso, ended_at: iso, result: 'done', report: `.symcc/reports/${id}-try-${n}.md` })
  b = { ...b, tasks: b.tasks.map(t => ({ ...t, ...(t.id === 'T-2' ? { status: 'done' } : {}), runs: [run(1, t.id), run(2, t.id)] })) } as unknown as typeof b
  // T-2 is finished: board.json keeps its stub, the rest is in its parts file
  const { board: raw, parts } = splitBoard(b)
  await mkdir(join(root, '.symcc/reports'), { recursive: true })
  await mkdir(join(root, S.N.dir, 'tasks'), { recursive: true })
  await writeFile(join(root, S.N.boardFile), JSON.stringify(raw))
  for (const [rel, tasks] of parts) await writeFile(join(root, S.N.dir, rel), JSON.stringify({ tasks }))
  for (const id of ['T-1', 'T-2']) for (const n of [1, 2]) await writeFile(join(root, `.symcc/reports/${id}-try-${n}.md`), `# ${id} try ${n}\n\nReport ${n} of ${id}.`)
  const was = S.root
  S.root = root
  try {
    const t = board({ root })
    for (const [n, id] of [[1, 'T-1'], [2, 'T-2']] as const) {
      await t.b.fromWebview({ type: 'copy-task', id: n, task: id }, 'panel')
      const task = parseBoard(JSON.stringify(b)).tasks.find(x => x.id === id)!
      const text = taskCopyText(task, { roles: S.roles, report: `# ${id} try 2\n\nReport 2 of ${id}.` })
      expect(text).toContain(`Report 2 of ${id}.`)
      expect(t.editor.at(-1)).toEqual({ do: 'copy', text })
      expect(t.replies().at(-1)).toEqual({ type: 'reply', id: n, ok: true, text: `${id} copied` })
    }
    t.editor.length = 0
    await t.b.fromWebview({ type: 'copy-task', id: 3, task: 'T-404' }, 'panel')
    expect(t.editor).toEqual([])
    expect(t.replies().at(-1)).toMatchObject({ type: 'reply', id: 3, ok: false })
    // and the next copy still works
    await t.b.fromWebview({ type: 'copy-task', id: 4, task: 'T-1' }, 'panel')
    expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 4, ok: true, text: 'T-1 copied' })
  } finally {
    S.root = was
  }
})

test("T-1976: a report's View in the editor reads a project file for the page, never one outside the project", async () => {
  const root = await mkdtemp('/tmp/symcc-read-')
  await mkdir(join(root, '.symcc/reports'), { recursive: true })
  await writeFile(join(root, '.symcc/reports/T-7-try-2.md'), '# The answer\n\nUse postgres.')
  const outside = await mkdtemp('/tmp/symcc-read-out-')
  await writeFile(join(outside, 'secret.md'), 'secret')
  const t = board({ root })
  await t.b.fromWebview({ type: 'read-file', id: 1, path: '.symcc/reports/T-7-try-2.md' }, 'panel')
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 1, ok: true, text: '# The answer\n\nUse postgres.' })
  for (const [id, path] of [[2, join(outside, 'secret.md')], [3, '.symcc/reports/gone.md'], [4, '.symcc']] as const) {
    await t.b.fromWebview({ type: 'read-file', id, path }, 'panel')
    expect(t.replies().at(-1)).toEqual({ type: 'reply', id, ok: false, text: `Could not read ${path}.` })
  }
  // and the next read still works
  await t.b.fromWebview({ type: 'read-file', id: 5, path: '.symcc/reports/T-7-try-2.md' }, 'panel')
  expect(t.replies().at(-1)).toMatchObject({ type: 'reply', id: 5, ok: true })
})

test('T-1487: a waiting task with a git request gets the request card with the command', () => {
  const nowMs = Date.now()
  const iso = new Date(nowMs).toISOString()
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Git', files: ['src/'] }, iso)
  const ask = { by: 'worker', text: 'May I run git push?', asked_at: iso, git: { command: 'git push', reason: 'to share' } }
  const v = panelView({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'waiting', ask })) } as never, { project: 'p', dir: '/tmp/p', nowMs })
  expect(v.needs.length).toBe(1)
  expect(v.needs[0]?.kind).toBe('files')
  expect(v.needs[0]?.text).toBe('git push')
  expect(v.needs[0]?.choices).toEqual(['Allow', "Don't allow", 'Answer…'])
})

test("T-1782: a task in its test step says the step, not \"reported done\" or a stale \"worker on it\"; done is only for a done task; a blocked report stays on the task page", async () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z')
  const iso = new Date(nowMs - 60_000).toISOString()
  const justNow = new Date(nowMs - 5_000).toISOString()
  let b = emptyBoard()
  for (const title of ['In its tests', 'Merged', 'Blocked']) b = addTask(b, { origin: { why: 'T-1782 test' }, title, files: ['src/'] }, iso)[0]
  const handedBack = { started: iso, ended: justNow, agents: [{ id: 'a', role: 'worker', started: iso, ended: justNow }] }
  const tasks = b.tasks.map(t =>
    t.id === 'T-1'
      ? { ...t, status: 'doing', note: 'worker on it', runs: [handedBack], report_result: 'done' as const, live: { checking: { step: 'testing', at: justNow } } }
      : t.id === 'T-2'
        ? { ...t, status: 'done', merged: true, finished: justNow, report_result: 'done' as const }
        : { ...t, status: 'failed', runs: [handedBack], report_result: 'blocked' as const, done: 'Could not reach the server' },
  )
  const v = panelView({ ...b, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const task = (id: string) => v.tasks.find(t => t.id === id)!

  // the doing task in its tests: the step word, as Claude Code's task header says it, and no note the step already says
  expect(task('T-1').word).toBe('test')
  expect(task('T-1').note).toBeUndefined()
  // a done task is the only one that says done
  expect(task('T-2').word).toBe('done')
  expect(task('T-3').word).toBe('failed')
  expect(task('T-3').reportResult).toBe('blocked')

  // the page: no report in the row or the headings; one plain report in Details, worded as a report
  const webview = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'webview')
  const page = await readFile(join(webview, 'board-page.tsx'), 'utf8')
  const chat = await readFile(join(webview, 'chat.tsx'), 'utf8')
  const row = page.slice(page.indexOf('export function TaskRow'), page.indexOf('const workTitle'))
  const head = row.slice(row.indexOf('<button type="button" className="row"'), row.indexOf('</button>'))
  expect(head).toContain('{task.word}')
  expect(head).not.toContain('reportResult')
  const facts = row.slice(row.indexOf('part="facts"'), row.indexOf('</DetailSection>', row.indexOf('part="facts"')))
  expect(row.split('reportResult').length - 1).toBe(1)
  expect(facts).toContain('<WorkerReport result={task.reportResult} task={task} />')
  expect(page).not.toMatch(/head=\{/)
  const report = chat.slice(chat.indexOf('export function WorkerReport'), chat.indexOf('export function NewsLine'))
  expect(report).toContain('data-report-result={result}')
  expect(report).toContain('result-pill result-${result}')
  expect(chat).toContain("`Worker's report: ${result}`")
  expect(chat).not.toMatch(/reported \$\{/)
  const news = chat.slice(chat.indexOf('export function NewsLine'))
  expect(news.slice(0, news.indexOf('\n}\n'))).not.toContain('reportResult')
})

test('T-3: panelView maps report_result onto tasks, needs, lanes, and outcome news without altering status or actions', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z')
  const iso = new Date(nowMs - 60_000).toISOString()
  const mergedIso = new Date(nowMs - 30_000).toISOString()
  const mkBoard = (withResults: boolean) => {
    let b = emptyBoard()
    for (const title of ['Merged done', 'Review partial', 'Failed blocked', 'Running partial', 'Asks blocked', 'Plain review']) {
      b = addTask(b, { origin: { why: 'report_result test' }, title, files: ['src/'] }, iso)[0]
    }
    const run = { started: iso, agents: [{ id: 'a', role: 'worker', started: iso }] }
    const tasks = b.tasks.map(t => {
      if (t.id === 'T-1')
        return {
          ...t,
          status: 'done',
          merged: true,
          finished: mergedIso,
          done: 'Finished cleanly',
          ...(withResults ? { report_result: 'done' as const } : {}),
          timeline: [
            { at: iso, kind: 'created', text: 'created' },
            { at: mergedIso, kind: 'merged', text: 'merged' },
          ],
        }
      if (t.id === 'T-2')
        return {
          ...t,
          status: 'review',
          done: 'Handled part A; part B left',
          ...(withResults ? { report_result: 'partial' as const } : {}),
          timeline: [
            { at: iso, kind: 'created', text: 'created' },
            { at: mergedIso, kind: 'done', text: 'ready for review' },
          ],
        }
      if (t.id === 'T-3')
        return {
          ...t,
          status: 'failed',
          failed_reason: 'Tests failed',
          ...(withResults ? { report_result: 'blocked' as const } : {}),
          timeline: [
            { at: iso, kind: 'created', text: 'created' },
            { at: mergedIso, kind: 'failed', text: 'tests failed' },
          ],
        }
      if (t.id === 'T-4')
        return {
          ...t,
          status: 'doing',
          runs: [run],
          ...(withResults ? { report_result: 'partial' as const } : {}),
          timeline: [
            { at: iso, kind: 'created', text: 'created' },
            { at: mergedIso, kind: 'rejected', text: 'sent back' },
          ],
        }
      if (t.id === 'T-5')
        return {
          ...t,
          status: 'doing',
          runs: [run],
          live: { time_ask: mergedIso },
          ...(withResults ? { report_result: 'blocked' as const } : {}),
          timeline: [
            { at: iso, kind: 'created', text: 'created' },
            { at: mergedIso, kind: 'stopped', text: 'stopped' },
          ],
        }
      return {
        ...t,
        status: 'review',
        done: 'No report_result field set',
        timeline: [{ at: mergedIso, kind: 'done', text: 'ready for review' }],
      }
    })
    return panelView({ ...b, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  }

  const withRes = mkBoard(true)
  const withoutRes = mkBoard(false)

  // Tasks carry reportResult for all three values and omit it when absent
  const taskById = (v: PanelView, id: string) => v.tasks.find(t => t.id === id)
  expect(taskById(withRes, 'T-1')?.reportResult).toBe('done')
  expect(taskById(withRes, 'T-2')?.reportResult).toBe('partial')
  expect(taskById(withRes, 'T-3')?.reportResult).toBe('blocked')
  expect(taskById(withRes, 'T-4')?.reportResult).toBe('partial')
  expect(taskById(withRes, 'T-5')?.reportResult).toBe('blocked')
  expect(taskById(withRes, 'T-6')?.reportResult).toBeUndefined()
  expect('reportResult' in taskById(withRes, 'T-6')!).toBe(false)

  // Needs carry reportResult across review, failed, and time kinds, and omit when absent
  const needById = (v: PanelView, id: string) => v.needs.find(n => n.id === id)
  expect(needById(withRes, 'T-2')).toMatchObject({ kind: 'review', reportResult: 'partial' })
  expect(needById(withRes, 'T-3')).toMatchObject({ kind: 'failed', reportResult: 'blocked' })
  expect(needById(withRes, 'T-5')).toMatchObject({ kind: 'time', reportResult: 'blocked' })
  expect(needById(withRes, 'T-6')?.reportResult).toBeUndefined()
  expect('reportResult' in needById(withRes, 'T-6')!).toBe(false)

  // Lanes carry reportResult on both running lanes and Just merged lanes
  const laneById = (v: PanelView, id: string) => v.lanes.find(l => l.id === id)
  expect(laneById(withRes, 'T-1')?.doneMs).toBeDefined()
  expect(laneById(withRes, 'T-1')?.reportResult).toBe('done')
  expect(laneById(withRes, 'T-4')?.doneMs).toBeUndefined()
  expect(laneById(withRes, 'T-4')?.reportResult).toBe('partial')
  expect(laneById(withRes, 'T-5')?.doneMs).toBeUndefined()
  expect(laneById(withRes, 'T-5')?.reportResult).toBe('blocked')
  expect(laneById(withoutRes, 'T-1')?.reportResult).toBeUndefined()
  expect(laneById(withoutRes, 'T-4')?.reportResult).toBeUndefined()

  // News attaches reportResult only to outcome kinds (merged, done, failed, rejected), never created/stopped or absent
  const newsFor = (id: string, kind: string) => withRes.news.find(n => n.task === id && n.kind === kind)
  expect(newsFor('T-1', 'merged')?.reportResult).toBe('done')
  expect(newsFor('T-2', 'done')?.reportResult).toBe('partial')
  expect(newsFor('T-3', 'failed')?.reportResult).toBe('blocked')
  expect(newsFor('T-4', 'rejected')?.reportResult).toBe('partial')
  expect(newsFor('T-1', 'created')?.reportResult).toBeUndefined()
  expect(newsFor('T-5', 'stopped')?.reportResult).toBeUndefined()
  expect(newsFor('T-6', 'done')?.reportResult).toBeUndefined()

  // Purely informational: status, word, needsYou, counts, and actions are identical with or without report_result
  expect(withRes.counts).toEqual(withoutRes.counts)
  const stripResult = <T extends { reportResult?: unknown }>(xs: T[]) => xs.map(({ reportResult: _, ...rest }) => rest)
  expect(stripResult(withRes.tasks)).toEqual(stripResult(withoutRes.tasks))
  expect(stripResult(withRes.needs)).toEqual(stripResult(withoutRes.needs))
  expect(stripResult(withRes.lanes)).toEqual(stripResult(withoutRes.lanes))
  expect(stripResult(withRes.news)).toEqual(stripResult(withoutRes.news))
})

const CHOICES = [
  { id: 'cursor', name: 'Cursor' },
  { id: 'copilot', name: 'GitHub Copilot' },
]
const MODEL = { id: 'm-1', label: 'Model one', options: [], variants: [] } as unknown as ModelInfo

const need = (id: string, title: string): PanelNeed => ({ id, kind: 'question', title, meta: '', choices: [], actions: [] })
const note = (n: number): PanelOrgNote => ({ n, date: '2026-11-01', topic: 'tests', text: 'Run the tests twice.', key: `k${n}`, head: `#${n}`, ask: `Delete note #${n}?` })
const viewOf = (more: Partial<PanelView> = {}): PanelView =>
  ({
    on: true,
    needs: [],
    lanes: [],
    counts: { needs: more.needs?.length ?? 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
    orgMem: { notes: [note(1)] },
    dir: '.symcc',
    ...more,
  }) as PanelView

type Calls = { said: string[]; configured: Partial<LeadChoice>[]; acts: string[]; removed: string[]; forgot: number[]; owner: unknown[] }

function fakeSession(view: () => PanelView, trees: PanelWorktree[] = []): { session: BoardSession; calls: Calls } {
  const calls: Calls = { said: [], configured: [], acts: [], removed: [], forgot: [], owner: [] }
  // the Settings page's changes: made unless their name says "bad"
  const owner = (kind: string) => async (m: { name: string }) => (calls.owner.push({ kind, ...m }), m.name.includes('bad') ? { ok: false, text: `${m.name}: not made` } : { ok: true, text: `${m.name}: made` })
  const session = {
    lead: { configure: (c: Partial<LeadChoice>) => void calls.configured.push(c), stop: async () => undefined, clear: async () => undefined, summarize: async () => 'summarizing' },
    message: async (text: string, _images?: unknown, queue?: boolean) => (calls.said.push(queue ? `queued: ${text}` : text), text.startsWith('/') ? { said: `${text}: done.` } : { sent: queue ? 'queued' : 'steered' }),
    slash: async () => [{ name: 'symcc-task', description: 'The board in a few lines', kind: 'symcc' }],
    models: async () => [MODEL],
    view,
    steps: () => ({}),
    act: async (task: string, action: string, words?: string) => {
      calls.acts.push(`${task} ${action} ${words ?? ''}`.trim())
      if (action === 'run-now' && !words) return `${task} waits on T-3 (running). Start anyway?`
      return action === 'show-changes' ? 'diff --git a/x b/x' : `${task}: ${action}`
    },
    answer: async (id: string) => `${id} got your answer.`,
    mode: async (m: string) => `The board is now in ${m} mode.`,
    runScout: async (name: string) => `${name} started.`,
    forget: async (n: number) => (calls.forgot.push(n), `Deleted note ${n}.`),
    command: async (name: string) => `${name}: ok`,
    setting: owner('setting'),
    def: owner('def'),
    project: owner('project'),
    scoutSet: owner('scout-set'),
    worktrees: {
      list: async () => trees,
      diff: async () => 'diff --git a/y b/y',
      remove: async (dir: string) => (calls.removed.push(dir), `Removed ${dir}.`),
      base: async () => '',
    },
  }
  return { session: session as unknown as BoardSession, calls }
}

type Sent = { m: ToWebview; surface?: Surface }

function board(o: Partial<BoardOptions> & { view?: () => PanelView; trees?: PanelWorktree[] } = {}) {
  let view = o.view ?? (() => viewOf())
  const { session, calls } = fakeSession(() => view(), o.trees)
  const sent: Sent[] = []
  const editor: EditorAction[] = []
  const b = openBoard({ session: () => session, root: '/nowhere', agents: 'cursor', choices: CHOICES, proxy: '', toWebview: (m, surface) => void sent.push({ m, ...(surface ? { surface } : {}) }), editor: a => void editor.push(a), ...o })
  const replies = () => sent.flatMap(x => (x.m.type === 'reply' ? [x.m] : []))
  return { b, sent, editor, calls, replies, setView: (v: () => PanelView) => (view = v) }
}

test('a webview that opens gets the whole state, and only that webview', async () => {
  const t = board()
  await t.b.start()
  await until(() => t.sent.some(x => x.m.type === 'slash'), 5000, 'the slash commands')
  t.sent.length = 0
  await t.b.fromWebview({ type: 'ready' }, 'side')
  expect(t.sent.map(x => x.m.type)).toEqual(['chat', 'network', 'steps', 'lead', 'agents', 'models', 'slash', 'view'])
  expect(t.sent.every(x => x.surface === 'side')).toBe(true)
  expect(t.sent.find(x => x.m.type === 'agents')!.m).toEqual({ type: 'agents', list: CHOICES, current: 'cursor' })
})

// T-2037: the list's tasks go out as rows; a task page asks for its task whole, and gets it again with every change
test('T-2037: the Tasks list gets slim rows, an open task page its full task kept fresh, an open tab its settings, notes and scouts', async () => {
  const now = Date.now()
  const at = new Date(now - 60_000).toISOString()
  const task = (n: number, status: string, more: object = {}) => ({ id: `T-${n}`, title: `Task ${n} ${'with a long title '.repeat(3)}`, status, kind: 'change', created_at: at, updated_at: at, files: ['src/a.ts'], details: 'Do this. '.repeat(40), timeline: [{ at, text: 'started' }], ...more })
  const tasks = [...Array.from({ length: 60 }, (_, i) => task(i + 1, 'done')), task(61, 'todo'), task(62, 'backlog')]
  const scouts = [{ name: 'scout-a', every_minutes: 60, last_run: null, running: false, prompt: 'Look for flaky tests. '.repeat(20) }]
  const make = (title = 'Task 5') => {
    const v = panelView({ ...emptyBoard(), tasks: tasks.map(t => (t.id === 'T-5' ? { ...t, title } : t)), scouts } as never, { project: 'p', dir: '/tmp/p', nowMs: now })
    return { ...v, settings: { layers: [] }, orgMem: { ...v.orgMem, notes: [note(1), note(2), note(3)] } } as unknown as PanelView
  }
  const t = board()
  const views = () => t.sent.flatMap(x => (x.m.type === 'view' ? [x.m.view] : []))
  const last = () => views().at(-1)!
  const byId = (v: PanelView, id: string) => v.tasks.find(x => x.id === id)!
  const full = make()
  t.b.onView(full)
  const v = last()
  const next = new Set(full.next.map(x => x.id))
  expect(next.has('T-61')).toBe(true)
  expect(v.tasks.length).toBe(full.tasks.length)
  for (const row of v.tasks.filter(x => !next.has(x.id))) {
    expect(row.slim).toBe(true)
    expect(row.sessions).toEqual([])
    expect(Object.keys(row).every(k => ['id', 'title', 'status', 'kind', 'word', 'rowState', 'role', 'reportResult', 'after', 'blocks', 'afterInfo', 'depFacts', 'needsYou', 'attempts', 'sessions', 'actions', 'slim'].includes(k))).toBe(true)
  }
  expect(byId(v, 'T-61')).toEqual(byId(full, 'T-61'))
  expect({ settings: v.settings, notes: v.orgMem.notes, count: v.orgMem.count, prompt: v.scouts[0]!.prompt, out: v.out }).toEqual({ settings: undefined, notes: [], count: 3, prompt: undefined, out: ['settings', 'orgMem', 'scouts'] })
  expect(JSON.stringify(v).length * 3 < JSON.stringify(full).length).toBe(true)

  // the task page opens: the full task to the page that asked, and a view that carries it whole
  t.sent.length = 0
  await t.b.fromWebview({ type: 'get-task', task: 'T-5' }, 'panel')
  expect(t.sent.find(x => x.m.type === 'task')).toEqual({ m: { type: 'task', task: byId(full, 'T-5') }, surface: 'panel' })
  expect(byId(last(), 'T-5')).toEqual(byId(full, 'T-5'))
  expect(byId(last(), 'T-6').slim).toBe(true)
  // a change to it comes whole with the next view; another page on it keeps it whole when the first closes
  t.b.onView(make('Task 5, renamed'))
  expect(byId(last(), 'T-5').title).toBe('Task 5, renamed')
  expect(byId(last(), 'T-5').slim).toBeUndefined()
  await t.b.fromWebview({ type: 'get-task', task: 'T-5' }, 'side')
  await t.b.fromWebview({ type: 'get-task', task: 'T-5', open: false }, 'panel')
  expect(byId(last(), 'T-5').slim).toBeUndefined()
  await t.b.fromWebview({ type: 'get-task', task: 'T-5', open: false }, 'side')
  expect(byId(last(), 'T-5').slim).toBe(true)
  // a task that isn't there gets no answer
  t.sent.length = 0
  await t.b.fromWebview({ type: 'get-task', task: 'T-999' }, 'panel')
  expect(t.sent.some(x => x.m.type === 'task')).toBe(false)

  // each tab's part comes while the tab is open
  await t.b.fromWebview({ type: 'get-part', part: 'settings' }, 'panel')
  expect(last().settings).toEqual(full.settings)
  expect(last().out).toEqual(['orgMem', 'scouts'])
  await t.b.fromWebview({ type: 'get-part', part: 'orgMem' }, 'panel')
  await t.b.fromWebview({ type: 'get-part', part: 'scouts' }, 'panel')
  expect({ notes: last().orgMem.notes.length, prompt: last().scouts[0]!.prompt, out: last().out }).toEqual({ notes: 3, prompt: full.scouts[0]!.prompt, out: undefined })
  await t.b.fromWebview({ type: 'get-part', part: 'settings', open: false }, 'panel')
  expect({ settings: last().settings, out: last().out }).toEqual({ settings: undefined, out: ['settings'] })
})

test("the chat and the lead's model are kept per project, the model per agents", async () => {
  const stateDir = await mkdtemp('/tmp/symcc-board-')
  const t = board({ stateDir })
  await t.b.start()
  await t.b.fromWebview({ type: 'send', id: 1, text: 'Add a CSV export' }, 'panel')
  t.b.onLead({ type: 'answer', text: 'Added T-1.' })
  await t.b.fromWebview({ type: 'lead-set', settings: { mode: 'plan', model: { id: 'm-1' }, modelLabel: 'Model one' } }, 'panel')
  expect(t.calls.said).toEqual(['Add a CSV export'])
  expect(t.calls.configured.at(-1)).toEqual({ model: { id: 'm-1' }, mode: 'plan' })
  expect(t.replies()).toEqual([{ type: 'reply', id: 1, ok: true, text: '' }])
  await t.b.idle()

  const again = board({ stateDir })
  await again.b.start()
  const chat = again.sent.find(x => x.m.type === 'chat')!.m as Extract<ToWebview, { type: 'chat' }>
  expect(chat.items.map(c => `${c.who}: ${c.text}`)).toEqual(['owner: Add a CSV export', 'lead: Added T-1.'])
  expect(again.calls.configured[0]).toEqual({ model: { id: 'm-1' }, mode: 'plan' })

  const copilot = board({ stateDir, agents: 'copilot' })
  await copilot.b.start()
  expect(copilot.calls.configured[0]).toEqual({ model: undefined, mode: 'agent' })
})

test('a message to the working lead goes into its turn, or waits with queue, and the chat marks which; a turn the service cut off is a note', async () => {
  const t = board()
  await t.b.start()
  await t.b.fromWebview({ type: 'send', id: 1, text: 'Use the CSV module' }, 'panel')
  await t.b.fromWebview({ type: 'send', id: 2, text: 'Then add docs', queue: true }, 'panel')
  t.b.onLead({ type: 'retry', text: "The agent service cut the lead's turn off (HTTP 504). symcc sends it on in 15s (1 of 3)." })
  const chat = t.sent.filter(x => x.m.type === 'chat').at(-1)!.m as Extract<ToWebview, { type: 'chat' }>
  expect(chat.items.map(c => [c.who, c.sent ?? '', c.text.slice(0, 18)])).toEqual([
    ['owner', 'steered', 'Use the CSV module'],
    ['owner', 'queued', 'Then add docs'],
    ['note', '', 'The agent service '],
  ])
  expect(t.calls.said).toEqual(['Use the CSV module', 'queued: Then add docs'])
})

test("T-4: each lead answer keeps only its own turn's steps, though every step has the same time; the chat with a turn's end (an answer, a stop, an error) says the lead isn't busy, a retry note in the turn doesn't", async () => {
  const t = board()
  await t.b.start()
  // later than the turns' starts, so only each turn's start step tells the turns apart
  const atMs = Date.now() + 60_000
  const step = (s: Omit<PanelStep, 'atMs'>) => t.b.onStep('lead', { ...s, atMs } as PanelStep)
  const lastChat = () => t.sent.filter(x => x.m.type === 'chat').at(-1)!.m as Extract<ToWebview, { type: 'chat' }>
  const starts = () => (step({ kind: 'status', text: 'running' }), t.b.onLead({ type: 'busy', busy: true }))
  const ends: boolean[] = []
  const end = (e: Parameters<typeof t.b.onLead>[0]) => (t.b.onLead(e), ends.push(lastChat().busy), t.b.onLead({ type: 'busy', busy: false }))

  starts()
  step({ kind: 'tool', tool: 'read', callId: 'r1', status: 'completed', text: 'a.ts' })
  step({ kind: 'text', text: 'Turn one.' })
  end({ type: 'answer', text: 'Turn one.' })

  starts()
  step({ kind: 'text', text: 'Turn two.' })
  t.b.onLead({ type: 'retry', text: "The agent service cut the lead's turn off (HTTP 504)." })
  expect(lastChat().busy).toBe(true)
  step({ kind: 'tool', tool: 'shell', callId: 's1', status: 'completed', text: 'npm test' })
  step({ kind: 'text', text: ' Done.' })
  end({ type: 'answer', text: 'Turn two. Done.' })

  starts()
  step({ kind: 'tool', tool: 'shell', callId: 's2', status: 'running', text: 'sleep 40' })
  end({ type: 'stopped' })

  starts()
  end({ type: 'error', text: 'the lead could not run: bad api key' })

  expect(ends).toEqual([false, false, false, false])
  expect(lastChat().items.map(c => [c.who, c.text, (c.steps ?? []).map(s => `${s.kind}:${s.text}`)])).toEqual([
    ['lead', 'Turn one.', ['tool:a.ts', 'text:Turn one.']],
    ['note', "The agent service cut the lead's turn off (HTTP 504).", []],
    ['lead', 'Turn two. Done.', ['text:Turn two.', 'tool:npm test', 'text: Done.']],
    ['note', 'You stopped the lead.', ['tool:sleep 40']],
    ['error', 'the lead could not run: bad api key', []],
  ])
})

test("a lead model the account doesn't have any more goes back to the default", async () => {
  const stateDir = await mkdtemp('/tmp/symcc-board-')
  await writeFile(join(stateDir, 'lead-cursor.json'), JSON.stringify({ mode: 'agent', model: { id: 'gone' }, modelLabel: 'Gone' }))
  const t = board({ stateDir })
  await t.b.start()
  await until(() => t.sent.some(x => x.m.type === 'lead' && !x.m.settings.model), 5000, 'the default model')
})

test('a network error shows the problem with the proxy; a new proxy is a setting serve restarts with', async () => {
  const t = board({ agents: 'copilot', proxy: 'http://proxy:8080' })
  await t.b.start()
  t.b.onLead({ type: 'error', text: 'the lead could not run: fetch failed' })
  expect(t.sent.find(x => x.m.type === 'network' && x.m.problem)!.m).toEqual({ type: 'network', problem: { text: 'the lead could not run: fetch failed', proxy: 'http://proxy:8080', service: 'GitHub Copilot' } })
  await t.b.fromWebview({ type: 'proxy', id: 2, proxy: ' http://other:3128 ' }, 'panel')
  expect(t.editor.at(-1)).toEqual({ do: 'setting', key: 'proxy', value: 'http://other:3128' })
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 2, ok: true, text: 'symcc restarts with the new proxy.' })
  expect(t.sent.at(-2)!.m).toEqual({ type: 'network', problem: null })
})

test('the agents choice is a setting, only for another agents serve knows', async () => {
  const t = board()
  await t.b.fromWebview({ type: 'agents-set', agents: 'cursor' }, 'panel')
  await t.b.fromWebview({ type: 'agents-set', agents: 'nobody' }, 'panel')
  expect(t.editor).toEqual([])
  await t.b.fromWebview({ type: 'agents-set', agents: 'copilot' }, 'panel')
  expect(t.editor).toEqual([{ do: 'setting', key: 'agents', value: 'copilot' }])
})

test("a file the lead names opens in the project, else in the one worker's folder that has it; a missing one warns", async () => {
  const root = await mkdtemp('/tmp/symcc-board-')
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src/a.ts'), '')
  await mkdir(join(root, '.symcc/worktrees/T-1'), { recursive: true })
  await writeFile(join(root, '.symcc/worktrees/T-1/new.ts'), '')
  const t = board({ root })
  t.b.onView(viewOf())
  const opened = () => t.editor.filter(a => a.do !== 'status')
  for (const [i, path] of ['src/a.ts', 'new.ts', 'src', 'gone.ts'].entries()) {
    await t.b.fromWebview({ type: 'open-file', path, ...(i ? {} : { line: 7 }) }, 'panel')
    await until(() => opened().length === i + 1, 5000, `an editor action for ${path}`)
  }
  expect(opened()).toEqual([
    { do: 'open-file', path: join(root, 'src/a.ts'), line: 7 },
    { do: 'open-file', path: join(root, '.symcc/worktrees/T-1/new.ts') },
    { do: 'open-file', path: join(root, 'src'), folder: true },
    { do: 'notify', level: 'warning', text: "There's no gone.ts in this project." },
  ])
})

test("an agent's session opens as markdown, from what serve has in memory when nothing was saved", async () => {
  const t = board()
  t.b.onStep('T-1', { kind: 'text', text: 'Reading the tests.', atMs: 1 } as never)
  await t.b.fromWebview({ type: 'session', agent: 'T-1', title: 'T-1 Say hello' }, 'panel')
  await until(() => t.editor.some(a => a.do === 'show-text'), 5000, 'the session')
  const shown = t.editor.find(a => a.do === 'show-text') as Extract<EditorAction, { do: 'show-text' }>
  expect(shown.name).toBe('T-1.md')
  expect(shown.language).toBe('markdown')
  expect(shown.content).toContain('T-1 Say hello')
  expect(shown.content).toContain('Reading the tests.')
})

test('removing a worktree asks first; refused, nothing is removed', async () => {
  const dir = '/repo/.symcc/worktrees/T-1'
  const tree = { path: dir, where: '.symcc/worktrees/T-1', kind: 'task', branch: 'symcc/T-1', dirty: 2 } as PanelWorktree
  const t = board({ trees: [tree] })
  const refused = t.b.fromWebview({ type: 'worktree', id: 3, path: dir, action: 'remove' }, 'panel')
  await until(() => t.editor.some(a => a.do === 'confirm'), 5000, 'the confirm')
  const ask = t.editor.find(a => a.do === 'confirm') as Extract<EditorAction, { do: 'confirm' }>
  expect(ask).toEqual({ do: 'confirm', id: ask.id, text: 'Remove the folder .symcc/worktrees/T-1? Its 2 uncommitted files will be lost.', button: 'Remove', detail: 'Its branch symcc/T-1 stays, with its commits.' })
  t.b.confirmed(ask.id, false)
  await refused
  expect(t.calls.removed).toEqual([])
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 3, ok: true, text: '' })

  const agreed = t.b.fromWebview({ type: 'worktree', id: 4, path: dir, action: 'remove' }, 'panel')
  await until(() => t.editor.filter(a => a.do === 'confirm').length === 2, 5000, 'the second confirm')
  t.b.confirmed((t.editor.at(-1) as Extract<EditorAction, { do: 'confirm' }>).id, true)
  await agreed
  expect(t.calls.removed).toEqual([dir])

  await t.b.fromWebview({ type: 'worktree', id: 5, path: dir, action: 'terminal' }, 'panel')
  await t.b.fromWebview({ type: 'worktree', id: 6, path: dir, action: 'copy' }, 'panel')
  expect(t.editor.slice(-2)).toEqual([
    { do: 'terminal', cwd: dir, name: 'T-1 worktree' },
    { do: 'copy', text: dir },
  ])
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 6, ok: true, text: "Copied the folder's path." })
})

test('deleting a note and Run now on a waiting task ask first', async () => {
  const t = board()
  t.b.onView(viewOf())
  const forget = t.b.fromWebview({ type: 'forget', id: 7, n: 1 }, 'panel')
  await until(() => t.editor.some(a => a.do === 'confirm'), 5000, 'the confirm')
  t.b.confirmed((t.editor.at(-1) as Extract<EditorAction, { do: 'confirm' }>).id, true)
  await forget
  expect(t.calls.forgot).toEqual([1])

  const run = t.b.fromWebview({ type: 'act', id: 8, task: 'T-5', action: 'run-now' }, 'panel')
  await until(() => t.editor.filter(a => a.do === 'confirm').length === 2, 5000, 'the run-now confirm')
  const ask = t.editor.at(-1) as Extract<EditorAction, { do: 'confirm' }>
  expect(ask.text).toBe('T-5 waits on T-3 (running). Start anyway?')
  t.b.confirmed(ask.id, false)
  await run
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 8, ok: true, text: 'Nothing started; T-5 waits its turn.' })
  expect(t.calls.acts).toEqual(['T-5 run-now'])
})

test("the Settings page's changes go to the session as the owner, and the reply goes to the surface that asked; one that wasn't made replies not ok, in the engine's words", async () => {
  const t = board()
  await t.b.fromWebview({ type: 'setting', id: 1, name: 'max_parallel', value: '5' }, 'panel')
  await t.b.fromWebview({ type: 'setting', id: 2, name: 'max_parallel', value: '5' }, 'panel')
  await t.b.fromWebview({ type: 'def', id: 3, noun: 'role', name: 'billing', action: 'save', fields: { description: 'money code', web: true } }, 'side')
  await t.b.fromWebview({ type: 'project', id: 4, action: 'add', name: 'api', path: '/src/api' }, 'panel')
  await t.b.fromWebview({ type: 'scout-set', id: 5, name: 'bad-scout', field: 'every', value: '30' }, 'panel')
  expect(t.calls.owner).toEqual([
    { kind: 'setting', type: 'setting', id: 1, name: 'max_parallel', value: '5' },
    { kind: 'setting', type: 'setting', id: 2, name: 'max_parallel', value: '5' },
    { kind: 'def', type: 'def', id: 3, noun: 'role', name: 'billing', action: 'save', fields: { description: 'money code', web: true } },
    { kind: 'project', type: 'project', id: 4, action: 'add', name: 'api', path: '/src/api' },
    { kind: 'scout-set', type: 'scout-set', id: 5, name: 'bad-scout', field: 'every', value: '30' },
  ])
  expect(t.sent.filter(x => x.m.type === 'reply')).toEqual([
    { m: { type: 'reply', id: 1, ok: true, text: 'max_parallel: made' }, surface: 'panel' },
    { m: { type: 'reply', id: 2, ok: true, text: 'max_parallel: made' }, surface: 'panel' },
    { m: { type: 'reply', id: 3, ok: true, text: 'billing: made' }, surface: 'side' },
    { m: { type: 'reply', id: 4, ok: true, text: 'api: made' }, surface: 'panel' },
    { m: { type: 'reply', id: 5, ok: false, text: 'bad-scout: not made' }, surface: 'panel' },
  ])
})

test("picking a folder and the extension's own settings are the extension's: a pick-folder that reached serve (an extension from before) is answered at once, so the page doesn't wait, and the others are left alone", async () => {
  const t = board()
  await t.b.fromWebview({ type: 'pick-folder', id: 9, title: 'The project to add' }, 'panel')
  await t.b.fromWebview({ type: 'editor-setting', key: 'safety.toolList', value: false }, 'panel')
  await t.b.fromWebview({ type: 'open-settings', key: 'proxy' }, 'side')
  expect(t.sent).toEqual([{ m: { type: 'reply', id: 9, ok: false, text: 'Update the symcc extension to pick a folder here.' }, surface: 'panel' }])
  expect([t.editor, t.calls.owner]).toEqual([[], []])
})

test('symcc opens the board panel at the page it names: /symcc-settings at the Settings page, the others where it is', () => {
  const t = board()
  t.b.onOpen('settings')
  t.b.onOpen()
  expect(t.editor).toEqual([
    { do: 'open-board', page: 'settings', quiet: true },
    { do: 'open-board', quiet: true },
  ])
})

test('a new need notifies once, the first view notifies nothing, and the status bar item follows the board', async () => {
  const t = board()
  t.b.onView(viewOf({ needs: [need('T-1', 'Which format?')] }))
  expect(t.editor).toEqual([{ do: 'status', text: '$(bell-dot) symcc: 1 needs you', tooltip: '**T-1** Which format?', tone: 'warning', needs: 1 }])
  t.b.onView(viewOf({ needs: [need('T-1', 'Which format?'), need('T-2', 'May I add a package?')] }))
  t.b.onView(viewOf({ needs: [need('T-1', 'Which format?'), need('T-2', 'May I add a package?')] }))
  expect(t.editor.filter(a => a.do === 'notify')).toEqual([{ do: 'notify', text: 'T-2 needs you: May I add a package?', board: { page: 'now' } }])
  expect(t.editor.filter(a => a.do === 'status').length).toBe(2)
  t.b.onView(viewOf({ on: false, off: 'symcc is off here' }))
  expect(t.editor.at(-1)).toEqual({ do: 'status', text: 'symcc: off', tooltip: 'symcc is off here', needs: 0 })
})

test('multi-turn lead chat isolates each turn in board.leadTurn() even within the same millisecond or after stop/error', async () => {
  const t = board()
  const sameMs = Date.now()
  const lastChat = (): ChatItem[] => {
    const msg = [...t.sent].reverse().find(x => x.m.type === 'chat')
    return msg && msg.m.type === 'chat' ? msg.m.items : []
  }

  // Turn 1 ends with text (no status:running emitted by caller)
  t.b.onLead({ type: 'busy', busy: true })
  t.b.onStep(LEAD_AGENT, { kind: 'thinking', text: 'Turn 1 thought', atMs: sameMs })
  t.b.onStep(LEAD_AGENT, { kind: 'text', text: 'Turn 1 reply', atMs: sameMs })
  t.b.onLead({ type: 'answer', text: 'Turn 1 reply' })
  t.b.onLead({ type: 'busy', busy: false })

  // A delayed word flush arrives while idle between turns
  t.b.onStep(LEAD_AGENT, { kind: 'text', text: ' late flush', atMs: sameMs })

  // Turn 2 runs in the exact same millisecond with a tool and text
  t.b.onLead({ type: 'busy', busy: true })
  t.b.onStep(LEAD_AGENT, { kind: 'tool', tool: 'read', callId: 'c1', status: 'completed', text: 'a.ts', atMs: sameMs })
  t.b.onStep(LEAD_AGENT, { kind: 'text', text: 'Turn 2 reply', atMs: sameMs })
  t.b.onLead({ type: 'answer', text: 'Turn 2 reply' })
  t.b.onLead({ type: 'busy', busy: false })

  // Turn 3 is stopped with one tool step, then Turn 4 errors immediately with no steps
  t.b.onLead({ type: 'busy', busy: true })
  t.b.onStep(LEAD_AGENT, { kind: 'tool', tool: 'bash', callId: 'c2', status: 'running', text: 'sleep 10', atMs: sameMs })
  t.b.onLead({ type: 'stopped' })
  t.b.onLead({ type: 'busy', busy: false })

  t.b.onLead({ type: 'busy', busy: true })
  t.b.onLead({ type: 'error', text: 'offline' })
  t.b.onLead({ type: 'busy', busy: false })

  const items = lastChat()
  expect(items.map(x => [x.who, x.text])).toEqual([
    ['lead', 'Turn 1 reply'],
    ['lead', 'Turn 2 reply'],
    ['note', 'You stopped the lead.'],
    ['error', 'offline'],
  ])
  expect(items[0]!.steps?.map(s => [s.kind, s.text])).toEqual([
    ['thinking', 'Turn 1 thought'],
    ['text', 'Turn 1 reply'],
  ])
  expect(items[1]!.steps?.map(s => [s.kind, s.text])).toEqual([
    ['tool', 'a.ts'],
    ['text', 'Turn 2 reply'],
  ])
  expect(items[2]!.steps?.map(s => [s.kind, s.text])).toEqual([['tool', 'sleep 10']])
  expect(items[3]!.steps).toBe(undefined)
})

test('leadChat + openBoard isolates Turn 2 steps and live turn even when the SDK itself never emits status:running', async () => {
  let n = 0
  const sdk = fakeSdk(async turn => {
    n++
    if (n === 1) {
      turn.step({ kind: 'text', text: 'First answer.' })
      return { status: 'finished', result: 'First answer.' }
    }
    turn.step({ kind: 'text', text: 'Looking into it.' })
    turn.step({ kind: 'tool', tool: 'read', callId: 'r1', status: 'completed', text: 'chat.tsx' })
    turn.step({ kind: 'text', text: 'Second answer.' })
    return { status: 'finished', result: 'Second answer.' }
  })
  const t = board()
  let webviewLeadSteps: PanelStep[] = []
  const origOnStep = t.b.onStep
  const lead = leadChat({
    sdk,
    model: 'm',
    cwd: '/tmp/w',
    tools: () => ({}),
    guide: async () => '',
    onEvent: e => t.b.onLead(e),
    onStep: s => {
      const step: PanelStep = { ...s, atMs: Date.now() }
      webviewLeadSteps = addStep(webviewLeadSteps, step)
      origOnStep(LEAD_AGENT, step)
    },
  })

  await lead.send('Prompt 1', 'owner')
  await lead.idle()
  await lead.send('Prompt 2', 'owner')
  await lead.idle()

  const chats = [...t.sent].reverse().find(x => x.m.type === 'chat')
  const items = chats && chats.m.type === 'chat' ? chats.m.items : []
  expect(items.length).toBe(2)
  expect(items[0]!.text).toBe('First answer.')
  expect(items[0]!.steps?.map(s => [s.kind, s.text])).toEqual([['text', 'First answer.']])
  expect(items[1]!.text).toBe('Second answer.')
  expect(items[1]!.steps?.map(s => [s.kind, s.text])).toEqual([
    ['text', 'Looking into it.'],
    ['tool', 'chat.tsx'],
    ['text', 'Second answer.'],
  ])
  expect(turnSteps(webviewLeadSteps).map(s => [s.kind, s.text])).toEqual([
    ['text', 'Looking into it.'],
    ['tool', 'chat.tsx'],
    ['text', 'Second answer.'],
  ])
  await lead.close()
})

test('T-1763: /clear empties the chat (kept empty), stops a running turn first, and the lead starts a new conversation with its guide; waiting updates go to it', async () => {
  const stateDir = await mkdtemp('/tmp/symcc-board-')
  const sdk = fakeSdk(async turn => (turn.text.includes('long') ? await turn.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished', result: 'ok' }))
  const { session } = fakeSession(() => viewOf())
  let onLead: (e: LeadEvent) => void = () => undefined
  const lead = leadChat({ sdk, model: 'm', cwd: '/tmp/w', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => onLead(e) })
  const message = async (text: string) => ({ sent: await lead.send(text, 'owner') })
  const t = board({ stateDir, session: () => ({ ...session, lead, message }) as unknown as BoardSession })
  onLead = e => t.b.onLead(e)
  const lastChat = () => t.sent.filter(x => x.m.type === 'chat').at(-1)!.m as Extract<ToWebview, { type: 'chat' }>
  const savedChat = async () => JSON.parse(await readFile(join(stateDir, 'chat.json'), 'utf8')) as ChatItem[]
  await t.b.start()

  // an idle lead: the chat empties, is kept empty, and the next owner message is a new agent's first, with the guide
  await t.b.fromWebview({ type: 'send', id: 1, text: 'first' }, 'panel')
  await lead.idle()
  expect(lastChat().items.map(c => c.who)).toEqual(['owner', 'lead'])
  await t.b.fromWebview({ type: 'chat-clear', id: 9 }, 'panel')
  expect(lastChat()).toEqual({ type: 'chat', items: [], busy: false, clearedMs: lastChat().clearedMs })
  await t.b.idle()
  expect(await savedChat()).toEqual([])
  expect(sdk.agents[0]!.closed).toBe(true)
  await t.b.fromWebview({ type: 'send', id: 2, text: 'second' }, 'panel')
  await lead.idle()
  expect(sdk.agents.length).toBe(2)
  expect(sdk.agents[1]!.turns.map(x => x.text)).toEqual(['GUIDE\n\n---\n\nsecond'])
  // the cleared chat says nothing of a new conversation
  expect(lastChat().items.map(c => `${c.who}: ${c.text}`)).toEqual(['owner: second', 'lead: ok'])

  // a running turn: it is stopped first, and a board update waiting for the lead goes to the new conversation
  await t.b.fromWebview({ type: 'send', id: 3, text: 'a long job' }, 'panel')
  await until(() => sdk.agents[1]!.turns.length === 2)
  expect(await lead.send('update A', 'symcc')).toBe('queued')
  const before = t.sent.length
  await t.b.fromWebview({ type: 'chat-clear', id: 10 }, 'panel')
  expect(t.replies().filter(r => r.id === 9 || r.id === 10)).toEqual([{ type: 'reply', id: 9, ok: true, text: '' }, { type: 'reply', id: 10, ok: true, text: '' }])
  expect(sdk.agents[1]!.closed).toBe(true)
  // empty; busy again, as the waiting update already started the new conversation's turn
  expect(lastChat()).toEqual({ type: 'chat', items: [], busy: true, clearedMs: lastChat().clearedMs })
  // the turn ended as stopped before the chat was emptied
  const chats = t.sent.slice(before).flatMap(x => (x.m.type === 'chat' ? [x.m.items.map(c => c.text)] : []))
  expect(chats.at(-2)).toEqual(['second', 'ok', 'a long job', 'You stopped the lead.'])
  await lead.idle()
  expect(sdk.agents.length).toBe(3)
  expect(sdk.agents[2]!.turns.map(x => x.text)).toEqual(['GUIDE\n\n---\n\nupdate A'])
  await t.b.idle()
  await lead.close()
})

test('T-1811: /clear sends when it cleared with the chat, keeps it next to chat.json for a reopened board, and a later clear moves it on', async () => {
  const stateDir = await mkdtemp('/tmp/symcc-board-')
  const lastChat = (sent: { m: ToWebview }[]) => sent.filter(x => x.m.type === 'chat').at(-1)!.m as Extract<ToWebview, { type: 'chat' }>
  const t = board({ stateDir })
  await t.b.start()
  // never cleared: nothing to hide
  expect(lastChat(t.sent).clearedMs).toBeUndefined()
  const before = Date.now()
  await t.b.fromWebview({ type: 'chat-clear', id: 1 }, 'panel')
  const first = lastChat(t.sent).clearedMs!
  expect(first).toBeGreaterThanOrEqual(before)
  await t.b.idle()
  expect(JSON.parse(await readFile(join(stateDir, 'chat-cleared.json'), 'utf8'))).toBe(first)

  // a reopened board sends the kept moment, on start and to a webview that opens
  const again = board({ stateDir })
  await again.b.start()
  expect(lastChat(again.sent).clearedMs).toBe(first)
  again.sent.length = 0
  await again.b.fromWebview({ type: 'ready' }, 'side')
  expect(lastChat(again.sent).clearedMs).toBe(first)
  // a message after it keeps the moment
  await again.b.fromWebview({ type: 'send', id: 2, text: 'hello' }, 'panel')
  expect(lastChat(again.sent).clearedMs).toBe(first)

  await until(() => Date.now() > first)
  await again.b.fromWebview({ type: 'chat-clear', id: 3 }, 'panel')
  const second = lastChat(again.sent).clearedMs!
  expect(second).toBeGreaterThan(first)
  await again.b.idle()
  const third = board({ stateDir })
  await third.b.start()
  expect(lastChat(third.sent).clearedMs).toBe(second)

  // a damaged file counts as never cleared; the board still opens and the next clear works
  await writeFile(join(stateDir, 'chat-cleared.json'), '{not json')
  const damaged = board({ stateDir })
  await damaged.b.start()
  expect(lastChat(damaged.sent).clearedMs).toBeUndefined()
  await damaged.b.fromWebview({ type: 'chat-clear', id: 4 }, 'panel')
  expect(lastChat(damaged.sent).clearedMs).toBeGreaterThanOrEqual(second)
})

test('T-1772: after /clear the lead has no conversation to lose, so a new agent needed on the first turn tells nothing of a new conversation; one needed after a turn does', async () => {
  const base = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  // a message saying "full" asks for a new agent the first time it is sent
  const refused = new Set<string>()
  const sdk = {
    ...base,
    async create(options: Parameters<typeof base.create>[0]) {
      const a = await base.create(options)
      const send = (text: string, so?: SdkSendOptions) => {
        const said = text.split('\n').at(-1)!
        if (!said.includes('full') || refused.has(said)) return a.send(text, so)
        refused.add(said)
        return Promise.reject(new NewAgentNeeded('it is full'))
      }
      return { ...a, send, close: () => a.close() }
    },
  }
  const events: LeadEvent[] = []
  const lead = leadChat({ sdk, model: 'm', cwd: '/tmp/w', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => events.push(e) })
  await lead.send('first', 'owner')
  await lead.idle()
  await lead.clear()
  await lead.send('second full', 'owner')
  await lead.idle()
  expect(events.filter(e => e.type === 'new-conversation')).toEqual([])
  expect(base.agents.map(a => a.closed)).toEqual([true, true, false])
  expect(base.agents[2]!.turns.map(x => x.text)).toEqual(['GUIDE\n\n---\n\nsecond full'])
  await lead.send('third full', 'owner')
  await lead.idle()
  expect(events.filter(e => e.type === 'new-conversation')).toEqual([{ type: 'new-conversation', model: 'm', why: 'it is full' }])
  expect(base.agents[3]!.turns.map(x => x.text)).toEqual(['GUIDE\n\n---\n\nthird full'])
  await lead.close()
})

const QWEN = { id: 'lab/qwen3', label: 'Qwen 3', provider: 'Lab vLLM', options: [], variants: [] } as unknown as ModelInfo
const LAB: Provider = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', models: [{ id: 'qwen3' }] }

/** A board whose session lists `list()` as the models. */
function boardListing(list: () => ModelInfo[], o: Partial<BoardOptions> = {}) {
  const { session } = fakeSession(() => viewOf())
  return board({ ...o, session: () => ({ ...session, models: async () => list() }) as BoardSession })
}

test("the owner's own models: the menus get the list again when their providers change; a saved lead model of theirs stays until their providers are known, and goes back to the default once they don't list it", async () => {
  const stateDir = await mkdtemp('/tmp/symcc-board-')
  await writeFile(join(stateDir, 'lead-cursor.json'), JSON.stringify({ mode: 'agent', model: { id: 'lab/qwen3' }, modelLabel: 'Qwen 3' }))
  let list = [MODEL]
  let known = false
  const t = boardListing(() => list, { stateDir, modelsKnown: () => known })
  const leadModel = () => (t.sent.filter(x => x.m.type === 'lead').at(-1)!.m as Extract<ToWebview, { type: 'lead' }>).settings.model?.id
  const listed = () => (t.sent.filter(x => x.m.type === 'models').at(-1)?.m as Extract<ToWebview, { type: 'models' }> | undefined)?.models.map(m => m.id)
  await t.b.start()
  await until(() => listed() !== undefined, 5000, 'the models')
  expect(leadModel()).toBe('lab/qwen3')

  known = true
  list = [MODEL, QWEN]
  await t.b.modelsChanged()
  expect([listed(), leadModel()]).toEqual([['m-1', 'lab/qwen3'], 'lab/qwen3'])

  list = [MODEL]
  await t.b.modelsChanged()
  expect([listed(), leadModel()]).toEqual([['m-1'], undefined])
})

test("the lead's new conversation on another runtime is a note in the chat, naming the model as the menus do", async () => {
  const t = boardListing(() => [MODEL, QWEN])
  await t.b.start()
  await until(() => t.sent.some(x => x.m.type === 'models'), 5000, 'the models')
  t.b.onLead({ type: 'new-conversation', model: 'lab/qwen3', why: 'it runs on another runtime' })
  t.b.onLead({ type: 'new-conversation', model: 'gone/x', why: 'it runs on another runtime' })
  const chat = t.sent.filter(x => x.m.type === 'chat').at(-1)!.m as Extract<ToWebview, { type: 'chat' }>
  expect(chat.items.slice(-2).map(c => [c.who, c.text])).toEqual([
    ['note', 'The lead starts a new conversation on Qwen 3 (Lab vLLM): it runs on another runtime.'],
    ['note', 'The lead starts a new conversation on gone/x: it runs on another runtime.'],
  ])
})

test("a provider's check: its steps go to the page that asked, then the reply says in a line how it went; one that can't be checked at all is not ok, in plain words", async () => {
  const checked: unknown[] = []
  const check: BoardOptions['checkProvider'] = async (p, what, model) => {
    checked.push([p.id, what, model])
    if (what === 'models')
      return {
        steps: [
          { step: 'Reach 127.0.0.1:8000', ok: true, text: '127.0.0.1:8000 answered (HTTP 200)', ms: 4 },
          { step: 'The key', ok: true, text: 'The server took the key' },
          { step: 'The models', ok: true, text: '2 models' },
        ],
        models: [{ id: 'qwen3', contextTokens: 32768 }, { id: 'llama' }],
      }
    return {
      steps: [
        { step: 'Start the runtime', ok: true, text: 'The GitHub Copilot runtime is running', ms: 900 },
        { step: `${model} answers`, ok: false, text: 'the model gave no answer', ms: 1200 },
      ],
    }
  }
  const t = board({ checkProvider: check })
  await t.b.fromWebview({ type: 'provider-check', id: 4, provider: LAB, what: 'models' }, 'side')
  expect(t.sent.map(x => [x.m.type, x.surface])).toEqual([
    ['provider-checked', 'side'],
    ['reply', 'side'],
  ])
  expect(t.sent[0]!.m).toEqual({ type: 'provider-checked', id: 4, provider: 'lab', steps: (await check(LAB, 'models')).steps, models: [{ id: 'qwen3', contextTokens: 32768 }, { id: 'llama' }] })
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 4, ok: true, text: '2 models' })

  // a test with no model named takes the provider's first
  await t.b.fromWebview({ type: 'provider-check', id: 5, provider: LAB, what: 'test' }, 'panel')
  expect(checked.at(-1)).toEqual(['lab', 'test', 'qwen3'])
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 5, ok: true, text: 'qwen3 answers: the model gave no answer' })

  await t.b.fromWebview({ type: 'provider-check', id: 6, provider: { ...LAB, id: 'Lab Server' }, what: 'models' }, 'panel')
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 6, ok: false, text: `"Lab Server" can't name a provider: use 1 to 40 lower-case letters, digits and -, starting with a letter or digit` })
  await t.b.fromWebview({ type: 'provider-check', id: 7, provider: { ...LAB, models: [] }, what: 'test' }, 'panel')
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 7, ok: false, text: 'Lab vLLM has no model to test: add one first.' })
  expect(t.sent.filter(x => x.m.type === 'provider-checked').length).toBe(2)

  const old = board()
  await old.b.fromWebview({ type: 'provider-check', id: 8, provider: LAB, what: 'models' }, 'panel')
  expect(old.replies()).toEqual([{ type: 'reply', id: 8, ok: false, text: "This symcc can't check a provider." }])
})

test('T-6: models-for fetches, caches, replays, and refreshes per-SDK model lists as agent-models', async () => {
  const COPILOT_MODEL = { id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] } as unknown as ModelInfo
  let copilotList = [COPILOT_MODEL]
  let copilotCalls = 0
  const { session } = fakeSession(() => viewOf())
  const t = board({
    session: () =>
      ({
        ...session,
        models: async (agentId?: string) => {
          if (agentId === 'copilot') {
            copilotCalls++
            return [...copilotList]
          }
          return [MODEL]
        },
      }) as BoardSession,
  })
  await t.b.start()
  // Unknown agent id is ignored without calling session.models
  await t.b.fromWebview({ type: 'models-for', agents: 'unknown' }, 'panel')
  expect(copilotCalls).toBe(0)

  // Requesting copilot models fetches once and caches subsequent requests
  await t.b.fromWebview({ type: 'models-for', agents: 'copilot' }, 'panel')
  await t.b.fromWebview({ type: 'models-for', agents: 'copilot' }, 'panel')
  expect(copilotCalls).toBe(1)
  expect(t.sent.filter(x => x.m.type === 'agent-models').at(-1)?.m).toEqual({
    type: 'agent-models',
    agents: 'copilot',
    models: [COPILOT_MODEL],
  })

  // A newly opened webview gets cached agent-models replayed on ready
  t.sent.length = 0
  await t.b.fromWebview({ type: 'ready' }, 'side')
  expect(t.sent.filter(x => x.m.type === 'agent-models')).toEqual([
    { m: { type: 'agent-models', agents: 'copilot', models: [COPILOT_MODEL] }, surface: 'side' },
  ])

  // modelsChanged refreshes previously requested secondary SDKs
  copilotList = [COPILOT_MODEL, QWEN]
  t.sent.length = 0
  await t.b.modelsChanged()
  expect(copilotCalls).toBe(2)
  expect(t.sent.filter(x => x.m.type === 'agent-models').map(x => x.m)).toEqual([
    { type: 'agent-models', agents: 'copilot', models: [COPILOT_MODEL, QWEN] },
  ])
})

test('T-10: panelView populates after, blocks, and afterInfo across active, done, archived_done, paused, failed, dropped, and missing prerequisites', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z')
  const iso = new Date(nowMs - 60_000).toISOString()
  let b = emptyBoard()
  for (const title of [
    'Done base',
    'Running worker',
    'Paused task',
    'Failed task',
    'Dropped task',
    'Blocked downstream',
    'Standalone task',
  ]) {
    b = addTask(b, { origin: { why: 'deps test' }, title, files: ['src/'] }, iso)[0]
  }
  const run = { started: iso, agents: [{ id: 'a', role: 'worker', started: iso }] }
  const tasks = b.tasks.map(t => {
    if (t.id === 'T-1') return { ...t, status: 'done', merged: true, finished: iso }
    if (t.id === 'T-2') return { ...t, status: 'doing', runs: [run], after: ['t-1', 'T-90'] }
    if (t.id === 'T-3') return { ...t, status: 'paused' }
    if (t.id === 'T-4') return { ...t, status: 'failed', failed_reason: 'boom' }
    if (t.id === 'T-5') return { ...t, status: 'dropped' }
    if (t.id === 'T-6') return { ...t, status: 'todo', after: ['T-2', 'T-3', 'T-4', 'T-5', 'T-999'] }
    return t
  })
  const v = panelView({ ...b, tasks, archived_done: ['T-90'] } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const byId = (id: string) => v.tasks.find(t => t.id === id)

  // Normalized after & afterInfo (including archived_done resolved as done)
  expect(byId('T-2')?.after).toEqual(['T-1', 'T-90'])
  expect(byId('T-2')?.blocks).toEqual(['T-6'])
  expect(byId('T-2')?.afterInfo).toEqual({
    'T-1': { status: 'done', title: 'Done base' },
    'T-90': { status: 'done' },
  })

  // Downstream task carries statuses for doing, paused, failed, dropped, and missing prerequisites
  expect(byId('T-6')?.after).toEqual(['T-2', 'T-3', 'T-4', 'T-5', 'T-999'])
  expect(byId('T-6')?.afterInfo).toEqual({
    'T-2': { status: 'doing', title: 'Running worker' },
    'T-3': { status: 'paused', title: 'Paused task' },
    'T-4': { status: 'failed', title: 'Failed task' },
    'T-5': { status: 'dropped', title: 'Dropped task' },
    'T-999': { status: 'missing' },
  })

  // Reverse blocks links populated on upstream tasks (including done/paused/failed)
  expect(byId('T-1')?.blocks).toEqual(['T-2'])
  expect(byId('T-3')?.blocks).toEqual(['T-6'])
  expect(byId('T-4')?.blocks).toEqual(['T-6'])
  expect(byId('T-5')?.blocks).toEqual(['T-6'])

  // Paused task exposes resume action
  expect(byId('T-3')?.actions.some(a => a.id === 'resume')).toBe(true)

  // Standalone task omits after/blocks/afterInfo
  expect(byId('T-7')?.after).toBeUndefined()
  expect(byId('T-7')?.blocks).toBeUndefined()
  expect(byId('T-7')?.afterInfo).toBeUndefined()
  expect('after' in byId('T-7')!).toBe(false)

  // v.next also carries dependency links
  const nextT6 = v.next.find(t => t.id === 'T-6')
  expect(nextT6?.after).toEqual(['T-2', 'T-3', 'T-4', 'T-5', 'T-999'])
})

test('T-13: session-read returns full structured steps from saved JSONL or memory, and session keeps optional raw Markdown', async () => {
  const dir = await mkdtemp('/tmp/symcc-session-read-')
  const sessionsDir = join(dir, '.symcc', 'sessions')
  await mkdir(sessionsDir, { recursive: true })
  const baseMs = Date.parse('2026-12-06T10:00:00Z')
  const savedSteps: PanelStep[] = [
    { kind: 'status', text: 'running', atMs: baseMs },
    { kind: 'thinking', text: 'Inspect T-13 first.', atMs: baseMs + 100 },
    { kind: 'tool', tool: 'read', callId: 'c1', status: 'running', text: 'src/app.ts', atMs: baseMs + 200 },
    { kind: 'tool', tool: 'read', callId: 'c1', status: 'completed', text: 'src/app.ts', atMs: baseMs + 300 },
    { kind: 'text', text: 'Fixed T-13 and verified.', atMs: baseMs + 400 },
    { kind: 'status', text: 'finished', atMs: baseMs + 500 },
  ]
  await writeFile(join(sessionsDir, 'worker-1.jsonl'), savedSteps.map(s => JSON.stringify(s)).join('\n') + '\n')

  const t = board({ root: dir })
  t.b.onStep(LEAD_AGENT, { kind: 'status', text: 'running', atMs: baseMs })
  t.b.onStep(LEAD_AGENT, { kind: 'text', text: 'Lead reply referencing T-13.', atMs: baseMs + 50 })

  // 1. Saved JSONL file returns full merged steps with source: 'file' to requesting surface only
  t.sent.length = 0
  await t.b.fromWebview({ type: 'session-read', id: 11, agent: 'worker-1' }, 'panel')
  expect(t.sent.map(x => [x.m.type, x.surface])).toEqual([
    ['session-data', 'panel'],
    ['reply', 'panel'],
  ])
  const fileData = t.sent[0]!.m as Extract<ToWebview, { type: 'session-data' }>
  expect(fileData.id).toBe(11)
  expect(fileData.agent).toBe('worker-1')
  expect(fileData.source).toBe('file')
  expect(fileData.steps.map(s => [s.kind, s.status ?? '', s.text])).toEqual([
    ['status', '', 'running'],
    ['thinking', '', 'Inspect T-13 first.'],
    ['tool', 'completed', 'src/app.ts'],
    ['text', '', 'Fixed T-13 and verified.'],
    ['status', '', 'finished'],
  ])
  expect(t.replies().at(-1)).toEqual({ type: 'reply', id: 11, ok: true, text: '' })

  // 2. In-memory fallback when no saved JSONL file exists (e.g. live lead session)
  t.sent.length = 0
  await t.b.fromWebview({ type: 'session-read', id: 12, agent: LEAD_AGENT }, 'side')
  const memData = t.sent[0]!.m as Extract<ToWebview, { type: 'session-data' }>
  expect(t.sent[0]!.surface).toBe('side')
  expect(memData.source).toBe('memory')
  expect(memData.steps.map(s => s.text)).toEqual(['running', 'Lead reply referencing T-13.'])

  // 3. Unknown / empty agent returns empty steps cleanly
  t.sent.length = 0
  await t.b.fromWebview({ type: 'session-read', id: 13, agent: 'missing-agent' }, 'panel')
  const emptyData = t.sent[0]!.m as Extract<ToWebview, { type: 'session-data' }>
  expect(emptyData).toEqual({ type: 'session-data', id: 13, agent: 'missing-agent', steps: [], source: 'empty' })

  // 4. Optional raw Markdown editor view still works via { type: 'session' }
  await t.b.fromWebview({ type: 'session', agent: 'worker-1', title: 'T-13: Try 1' }, 'panel')
  await until(() => t.editor.some(a => a.do === 'show-text'), 5000, 'raw markdown session')
  const shown = t.editor.find(a => a.do === 'show-text') as Extract<EditorAction, { do: 'show-text' }>
  expect(shown.language).toBe('markdown')
  expect(shown.content).toContain('Fixed T-13 and verified.')
})
