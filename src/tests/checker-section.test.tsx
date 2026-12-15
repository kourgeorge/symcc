// T-1079: the task page says who said what. The worker's hand-back and the checker's verdict are separate timeline
// lines, each starting with who wrote it (and the agent's name); T-1104: there is one ▍Report, and pressing the checker's
// line in ▍Runs shows the checker's full saved report there (its heading says whose); a checker with no report is not pressable. Drawn by the Claude Code panel
// (terminal), the VS Code board and the plain text view (the Node and OpenCode hosts' /symcc-task).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { PANE, T0, seedBoard } from './board-fixture'
import { readText } from './fakes'
import { timelineEntry, timelineTime } from '../engine/core/timeline'
import { taskText } from '../engine/app/tools'
import { checkerEntry } from '../engine/core/checker'
import type { SymccTask } from '../types'
import { vsHref } from '../hosts/claude/ui/vscode'

const iso = (ms: number) => new Date(ms).toISOString()
const WORKER_REPORT = 'I fixed the three problems and ran the tests.'
const CHECKER_FULL = 'I checked T-505 by importing the module from /tmp and running it.\n\nProblems:\n- the empty input still throws\n- the docs name no example'
const REPORT_FILE = '.symcc/reports/T-505-try-2.md'
const CHECKER_FILE = '.symcc/reports/T-505-try-2-checker.md'

const at = iso(T0 - 600_000)
const [, , facts] = checkerEntry('try 2', { ok: false, report: CHECKER_FULL }, '', 2, { agent: 'symcc-T-505-checker', report: CHECKER_FILE })
// T-1575: each line is one change in the engine's words; no agent name, no worker report text
const TIMELINE = [
  timelineEntry('stage', 'try 2  to do → worker  · role general', at, { try: 2, step: 'worker-start', to: 'worker' }),
  timelineEntry('stage', 'try 2  worker → checker  · handed back; prep passed', at, { try: 2, step: 'checker', to: 'checker' }),
  timelineEntry('checker-problems', 'try 2  checker → to do  · checker found problems: the empty input still throws  · next: try 3 (1 of 2 automatic retries)', at, { ...facts!, to: 'to do' }),
]
const WORKER_ID = 'w0123456789'
const CHECKER_ID = 'c0123456789'
const AGENT_RUNS = [{ started: iso(T0 - 1_900_000), ended: iso(T0 - 1_000_000) }, { started: iso(T0 - 900_000), ended: at, report: REPORT_FILE, agents: [{ id: WORKER_ID, kind: 'worker' as const, started: iso(T0 - 900_000), ended: iso(T0 - 700_000) }, { id: CHECKER_ID, kind: 'checker' as const, started: iso(T0 - 700_000), ended: at }] }]
const TASK = (timeline = TIMELINE, runs: unknown[] = AGENT_RUNS) =>
  ({
    id: 'T-505', title: 'Say who said what', details: '', files: ['tests/'], status: 'todo', note: '', priority: 0, after: [], attempts: 2, timeline, runs,
    branch: null, created_at: iso(T0 - 86_400_000), updated_at: iso(T0 - 60_000), role: 'general',
  }) as unknown as SymccTask

const seed = (on: Parameters<typeof seedBoard>[0], t: SymccTask) => {
  seedBoard(on, { opened: t.id, view: { shape: 'view-1', value: { tasks: [t], working: [], scouts: [], mode: 'auto', home_branch: 'main' } } })
  on('fs.read', (_, e, next) => (e.path.endsWith(CHECKER_FILE) ? readText(CHECKER_FULL) : e.path.endsWith(REPORT_FILE) ? readText(WORKER_REPORT) : next(e)))
  on('fs.exists', () => ({ value: false }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

type Node = { type?: string; children?: unknown[] }
const textOf = (n: unknown): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as Node).children ?? []) : '')
/** The children of the first Box whose first child's text starts with `head` (a page section, its heading first). */
function section(tree: unknown, head: string): unknown[] | undefined {
  const walk = (n: unknown): unknown[] | undefined => {
    if (Array.isArray(n)) return n.map(walk).find(Boolean)
    if (!n || typeof n !== 'object') return undefined
    const ch = (n as Node).children ?? []
    if ((n as Node).type === 'Box' && ch.length && textOf(ch[0]).replace(/^▍/, '').startsWith(head)) return ch
    return walk(ch)
  }
  return walk(tree)
}
const firstLines = (s: unknown[]) => s.slice(1).map(textOf).filter(l => /^[✓✗●○] /.test(l))

test('T-1079, T-1575: the Claude Code panel draws each timeline line as saved (no agent name), and shows the checker\'s full report under the Report', async ($, on) => {
  seed(on, TASK())
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const tree = await ui.drawn()
  // newest first: the checker's verdict (its first problem), the worker's hand-back (no checker words), the worker's start
  // (the terminal cuts each line to its first cells, so the lines are read by their start)
  const lines = firstLines(section(tree, 'Timeline')!)
  expect(lines.length).toBe(3)
  expect(lines[0]).toMatch(/^✗ \d\d:\d\d try 2 checker → to do · checker found/)
  expect(lines[1]).toMatch(/^● \d\d:\d\d try 2 worker → checker/)
  expect(lines[2]).toMatch(/^● \d\d:\d\d try 2 to do → worker/)
  // one Report, with the worker's words only; no separate Checker section
  expect(section(tree, 'Checker')).toBeUndefined()
  expect(section(tree, 'Report · try 2 · worker w01…789')!.map(textOf).join('\n')).toContain(WORKER_REPORT)
  expect(section(tree, 'Report')!.map(textOf).join('\n')).not.toContain('docs name no example')
  // pressing the checker's line in Runs shows the checker's full report under the heading that names it, and marks the line
  await ui.press({ key: 'run-1-agent-1' })
  const after = await ui.drawn()
  const checker = section(after, 'Report · try 2 · checker c01…789')!.map(textOf).join('\n')
  expect(checker).toContain(CHECKER_FILE)
  expect(checker).toContain('I checked T-505 by importing the module')
  expect(checker).toContain('the docs name no example')
  expect(checker).not.toContain(WORKER_REPORT)
  expect(textOf(section(after, 'Runs')!)).toMatch(/● ⌕ checker/)
  // and the worker's line brings the worker's report back
  await ui.press({ key: 'run-1-agent-0' })
  expect(section(await ui.drawn(), 'Report · try 2 · worker w01…789')!.map(textOf).join('\n')).toContain(WORKER_REPORT)
  await ui.unmount()
})

test('T-1079: the Claude Code panel has no ▍Checker section when the try had no checker', async ($, on) => {
  seed(on, TASK(TIMELINE.slice(0, 2)))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const tree = await ui.drawn()
  expect(section(tree, 'Checker')).toBeUndefined()
  // no checker report: the checker's line is not pressable
  expect(await ui.find({ type: 'Text', text: /⌕ checker/ })).toBeDefined()
  expect(await ui.find({ key: 'run-1-agent-1' })).toBeUndefined()
  expect(await ui.find({ key: 'run-1-agent-0' })).toMatchObject({ type: 'Button' })
  await ui.unmount()
})

test('T-1079: an old timeline entry is drawn as it was saved', async ($, on) => {
  const old = [timelineEntry('checker-ok', 'try 2: checker: OK', at, { try: 2 })]
  seed(on, TASK(old, []))
  const ui2 = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = firstLines(section(await ui2.drawn(), 'Timeline')!)
  await ui2.unmount()
  expect(lines.length).toBe(1)
  expect(lines[0]).toMatch(/^✓ \d\d:\d\d try 2: checker: OK$/)
})

test('T-1575: the VS Code board draws each timeline line as saved, and the Checker section with the full report', async ($, on) => {
  seed(on, TASK())
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const tree = await ui.drawn()
  await ui.unmount()
  const timeline = textOf(section(tree, 'Timeline')!)
  expect(timeline).toContain(`${timelineTime(at, T0)}`)
  expect(timeline).toContain('checker → to do  · checker found problems: the empty input still throws')
  expect(timeline).toContain('to do → worker  · role general')
  expect(timeline).not.toContain('symcc-T-505')
  expect(timeline).not.toContain('docs name no example')
  expect(section(tree, 'Checker')).toBeUndefined()
  expect(JSON.stringify(tree)).not.toContain('the docs name no example')
})

test('T-1104: in VS Code the agent lines of Runs are link-style buttons; the checker\'s shows its report (Markdown) under ▍Report · try 2 · checker', async ($, on) => {
  seed(on, TASK())
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'fold-time', link: { href: vsHref('fold', 'fold-time') } })
  const checkerLine = await ui.find({ key: 'vs-run-1-agent-1' })
  expect(checkerLine?.type).toBe('Button')
  expect(checkerLine?.props.plain).toBe(true)
  await ui.press({ key: 'vs-run-1-agent-1' })
  const tree = await ui.drawn()
  expect(textOf(section(tree, 'Report · try 2 · checker c01…789')!)).toContain(CHECKER_FILE)
  // its full text is drawn as Markdown (not plain Text), so it is in the tree's props
  expect(JSON.stringify(tree)).toContain('the docs name no example')
  expect(JSON.stringify(tree)).toContain('● ⌕ checker')
  await ui.unmount()
})

test('T-1079: the VS Code board has no Checker section when the try had no checker', async ($, on) => {
  seed(on, TASK(TIMELINE.slice(0, 2)))
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const tree = await ui.drawn()
  await ui.unmount()
  expect(section(tree, 'Checker')).toBeUndefined()
})

test('T-1079, T-1575: the text task view (Node and OpenCode hosts) draws each line as saved and has a Checker section', () => {
  const t = TASK()
  const out = taskText(t, false, [t], { file: REPORT_FILE, try: 2, text: WORKER_REPORT, checker: { file: CHECKER_FILE, agent: 'symcc-T-505-checker', text: CHECKER_FULL } })
  expect(out).toContain('try 2  checker → to do  · checker found problems: the empty input still throws')
  expect(out).not.toContain(WORKER_REPORT + ' →')
  expect(out).toContain(`Checker (try 2 · symcc-T-505-checker, ${CHECKER_FILE}):`)
  expect(out).toContain('  - the docs name no example')
  // no checker on that try: no section
  expect(taskText(t, false, [t], { file: REPORT_FILE, try: 2, text: WORKER_REPORT })).not.toContain('Checker (try')
})

// ---------------- T-1104: three tries, each with a worker and a checker report ----------------

const ids3 = [1, 2, 3].map(n => [`w${n}00000000${n}`, `c${n}00000000${n}`] as const)
const file = (n: number, checker = false) => `.symcc/reports/T-505-try-${n}${checker ? '-checker' : ''}.md`
const THREE = () =>
  ({
    id: 'T-505', title: 'Three tries', details: '', files: ['tests/'], status: 'todo', note: '', priority: 0, after: [], attempts: 3,
    timeline: [1, 2, 3].map(n => timelineEntry('checker-problems', `try ${n}: checker found problems`, at, { try: n, agent: 'symcc-T-505-checker', report: file(n, true) })),
    runs: [1, 2, 3].map(n => ({ started: iso(T0 - 900_000), ended: at, report: file(n), agents: [{ id: ids3[n - 1]![0], kind: 'worker' as const, started: iso(T0 - 900_000), ended: iso(T0 - 700_000) }, { id: ids3[n - 1]![1], kind: 'checker' as const, started: iso(T0 - 700_000), ended: at }] })),
    branch: null, created_at: iso(T0 - 86_400_000), updated_at: iso(T0 - 60_000), role: 'general',
  }) as unknown as SymccTask

test('T-1104: the Claude Code panel with three tries: one ▍Report, six pressable agent lines, press a checker line to read it, key 2 for try 2', async ($, on) => {
  seedBoard(on, { opened: 'T-505', view: { shape: 'view-1', value: { tasks: [THREE()], working: [], scouts: [], mode: 'auto', home_branch: 'main' } } })
  on('fs.read', (_, e, next) => {
    const m = /T-505-try-(\d)(-checker)?\.md$/.exec(e.path)
    return m ? readText(`${m[2] ? 'CHECKER' : 'WORKER'} text of try ${m[1]}`) : next(e)
  })
  on('fs.exists', () => ({ value: false }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  let tree = await ui.drawn()
  expect(section(tree, 'Checker')).toBeUndefined()
  // it opens on the latest worker report
  expect(textOf(section(tree, 'Report · try 3 · worker w30…003')!)).toContain('WORKER text of try 3')
  for (const n of [0, 1, 2]) for (const k of [0, 1]) expect((await ui.find({ key: `run-${n}-agent-${k}` }))?.type, `run-${n}-agent-${k}`).toBe('Button')
  // press try 1's checker line
  await ui.press({ key: 'run-0-agent-1' })
  tree = await ui.drawn()
  const report = section(tree, 'Report · try 1 · checker c10…001')!
  expect(textOf(report)).toContain('CHECKER text of try 1')
  expect(textOf(report)).toContain(file(1, true))
  expect(textOf(section(tree, 'Runs')!).match(/●/g)?.length).toBe(1)
  expect(textOf(section(tree, 'Runs')!)).toMatch(/● ⌕ checker +c10…001/)
  // key 2: try 2's worker report
  await ui.press({ key: 'report-try-2-key' })
  tree = await ui.drawn()
  expect(textOf(section(tree, 'Report · try 2 · worker w20…002')!)).toContain('WORKER text of try 2')
  expect(textOf(section(tree, 'Runs')!)).toMatch(/● ▸ worker +w20…002/)
  await ui.unmount()
})

// ---------------- T-1358: which test sets ran for a try, and which were skipped ----------------

const TESTS = { parts: [{ name: 'test_commands', ran: true, ok: true }, { name: 'site', ran: true, ok: true }, { name: 'node', ran: false, why: 'no hosts/ file changed' }] }
const TESTS_LINE = 'tests: test_commands ✓ · site ✓ · node (skipped: no hosts/ file changed)'
const WITH_TESTS = () => TASK(TIMELINE, AGENT_RUNS.map((r, i) => (i === 1 ? { ...r, tests: TESTS } : r)))

test('T-1358: the Claude Code panel shows the tests line under the try in Runs and a Tests row in Details; none without test sets', async ($, on) => {
  seed(on, WITH_TESTS())
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const tree = await ui.drawn()
  expect(textOf(section(tree, 'Runs')!)).toContain(TESTS_LINE)
  expect(textOf(section(tree, 'Details')!).replace(/\s+/g, ' ')).toContain('Tests: try 2: test_commands ✓ · site ✓ · node (skipped: no hosts/ file changed)')
  await ui.unmount()
})

test('T-1358: the Tests row shows only the last try\'s tests, never an older try\'s', async ($, on) => {
  seed(on, TASK(TIMELINE, [{ ...AGENT_RUNS[0], tests: TESTS }, AGENT_RUNS[1]]))
  const old = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(textOf(section(await old.drawn(), 'Details')!)).not.toContain('Tests:')
  await old.unmount()
})

test('T-1358: with no test sets saved, the Claude Code panel shows no tests line (none saved at all)', async ($, on) => {
  seed(on, TASK())
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const tree = await ui.drawn()
  expect(textOf(section(tree, 'Runs')!)).not.toContain('tests:')
  expect(textOf(section(tree, 'Details')!)).not.toContain('Tests:')
  await ui.unmount()
})

test('T-1358: the VS Code board shows the tests line in Time and cost and the Tests row', async ($, on) => {
  seed(on, WITH_TESTS())
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'fold-time', link: { href: vsHref('fold', 'fold-time') } })
  const json = JSON.stringify(await ui.drawn())
  await ui.unmount()
  expect(json).toContain(TESTS_LINE)
  expect(json).toContain('test_commands ✓ · site ✓ · node (skipped: no hosts/ file changed)')
})

test('T-1358: the text task view (Node and OpenCode hosts, the lead\'s board task) shows the tests line', () => {
  const out = taskText(WITH_TESTS(), false, [WITH_TESTS()])
  expect(out).toContain(`    ${TESTS_LINE}`)
  expect(taskText(TASK(), false, [TASK()])).not.toContain('tests:')
})
