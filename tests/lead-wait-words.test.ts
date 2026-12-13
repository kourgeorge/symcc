// T-1646: one table of every place that names or counts a file request the lead decides (mode auto, ask.for_lead).
// Rows are the places; columns are (a) a lead-decided file request, (b) the same request after the lead handed it to the
// owner with symcc ask, (c) a file request in mode review. (a) says "the lead", (b) and (c) say "you".
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { emptyBoard } from '../hooks/board'
import { addTask, patchTask } from '../hooks/core/task'
import { makeAsk } from '../hooks/core/questions'
import { statusCounts } from '../hooks/core/banner'
import { chatTaskText } from '../hooks/core/chat-text'
import { taskStateGroups } from '../hooks/core/page-header'
import { boardHtml } from '../hooks/core/board-html'
import { stateWord } from '../hooks/core/events'
import { digestText } from '../hooks/core/digest'
import { boardHealth } from '../hooks/core/health'
import { taskStages } from '../hooks/core/stats'
import { taskText } from '../hooks/app/tools'
import { liveNeeds } from '../hooks/core/live'
import { statusWord } from '../hosts/vscode/view'
import type { BoardTask } from '../hooks/board'
import type { SymccTask } from '../types'

const now = Date.parse('2026-12-12T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const old = iso(now - 5 * 3_600_000)

function mk(kind: 'a' | 'b' | 'c'): BoardTask {
  let b = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Files', files: ['src/'], after: [] }, old)[0]
  const base = makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', old, { files: ['README.md'], for_lead: kind === 'a' })
  const ask = kind === 'b' ? { ...base, lead: { text: 'Should T-1 also touch README.md?' } } : base
  b = patchTask(b, 'T-1', { status: 'waiting', ask, updated_at: old }, old)
  return b.tasks[0]! as BoardTask
}

/** T-1657: the same three columns for a task the checker sent back twice. */
function mkChecker(kind: 'a' | 'b' | 'c'): BoardTask {
  let b = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Files', files: ['src/'], after: [] }, old)[0]
  const ask = makeAsk('symcc', 'T-1 was sent back twice by the checker: src/a.ts:1 hole. Merge as is / Keep fixing / Drop', old, { options: ['Merge as is', 'Keep fixing', 'Drop'], for_lead: kind === 'a' })
  b = patchTask(b, 'T-1', { status: 'waiting', ask: kind === 'b' ? { ...ask, lead: { text: 'Merge it or drop it?' } } : ask, updated_at: old }, old)
  return b.tasks[0]! as BoardTask
}

const segText = (s: readonly { text: string }[]) => s.map(x => x.text).join('')

/** A done task that waited on `to` (the word the timeline gave the wait) for 30 minutes: its time on the owner. */
function ownerMs(to: string): number {
  const t0 = Date.parse('2026-12-10T10:00:00Z')
  const m = (n: number) => iso(t0 + n * 60_000)
  const task = {
    id: 'T-1', title: 't', status: 'done', created_at: m(0), updated_at: m(50), attempts: 2, files: [], after: [],
    runs: [{ started: m(1), ended: m(10) }, { started: m(40), ended: m(49) }],
    timeline: [
      { at: m(0), kind: 'stage', text: 'created', to: 'to do' },
      { at: m(1), kind: 'stage', text: 'try 1  to do → worker', to: 'worker' },
      { at: m(10), kind: 'asked', text: `try 1  worker → ${to}`, to },
      { at: m(40), kind: 'stage', text: 'try 1  waiting → to do', to: 'to do' },
      { at: m(50), kind: 'merged', text: 'merged' },
    ],
  } as unknown as SymccTask
  return taskStages(task, () => undefined)?.ms.owner ?? -1
}

/** `a`: what the (a) text must match (default: it names the lead); counts and the owner-only lists just leave it out. */
type Row = { place: string; text: (t: BoardTask) => string; a?: RegExp }
const ROWS: Row[] = [
  { place: 'timeline word', text: t => stateWord(t, now) },
  { place: 'lead board tool and /symcc-task text', text: t => taskText(t, false, [t]).split('\n')[0] ?? '' },
  { place: 'chat status line', text: t => chatTaskText(t, null, now) },
  { place: 'page header', text: t => segText(taskStateGroups(t, { nowMs: now }).flat()) },
  { place: 'html board', text: t => boardHtml({ tasks: [t] } as never, 'p', now) },
  { place: 'status counts', text: t => statusCounts([t], ['doing', 'todo', 'waiting'], now).join(' '), a: /1 to do/ },
  { place: 'digest', text: t => digestText([t], now - 10 * 3_600_000, now) ?? '', a: /^$/ },
  { place: 'health check', text: t => boardHealth({ tasks: [t] } as never, now).map(f => f.text).join(' '), a: /^$/ },
  { place: 'NEEDS YOU', text: t => liveNeeds({ tasks: [t] as never[], max_parallel: 3 }, now, 100).map(r => segText(r.segs)).join(' '), a: /^$/ },
  { place: 'VS Code word', text: t => statusWord(t, now) },
]

test('T-1646: every place says "the lead" for a lead-decided file request, and "you" once it is the owner\'s', () => {
  for (const row of ROWS) {
    const a = row.text(mk('a'))
    const b = row.text(mk('b'))
    const c = row.text(mk('c'))
    // (a) names the lead, never the owner
    expect(`${row.place} (a): ${(row.a ?? /lead/).test(a)}`).toBe(`${row.place} (a): true`)
    expect(`${row.place} (a): ${/for you|the owner|needs you/.test(a)}`).toBe(`${row.place} (a): false`)
    // (b) and (c) are the owner's wait, as before
    for (const [col, s] of [['b', b], ['c', c]] as const) expect(`${row.place} (${col}): ${/waits? for the lead|waiting for the lead/.test(s)}`).toBe(`${row.place} (${col}): false`)
  }
  // the owner-side rows keep naming the owner (a count, a wait)
  expect(statusCounts([mk('b')], ['doing', 'todo', 'waiting'], now).join(' ')).toContain('waiting')
  expect(statusCounts([mk('c')], ['doing', 'todo', 'waiting'], now).join(' ')).toContain('waiting')
  expect(statusCounts([mk('a')], ['doing', 'todo', 'waiting'], now).join(' ')).not.toContain('waiting')
  expect(stateWord(mk('b'), now)).toBe('waiting for you (files)')
  expect(stateWord(mk('c'), now)).toBe('waiting for you (files)')
  expect(stateWord(mk('a'), now)).toBe('waiting for the lead (files)')
})

test('T-1646: stats count a wait for the lead as waiting to start, not as time on the owner', () => {
  expect(ownerMs('waiting for the lead (files)')).toBe(0)
  expect(ownerMs('waiting for you (files)')).toBe(30 * 60_000)
})

test('T-1657: every place says "the lead" for a checker stop the lead decides (mode auto), and "you" once it is the owner\'s or in mode review', () => {
  for (const row of ROWS) {
    const [a, b, c] = [row.text(mkChecker('a')), row.text(mkChecker('b')), row.text(mkChecker('c'))]
    expect(`${row.place} (a): ${(row.a ?? /lead/).test(a)}`).toBe(`${row.place} (a): true`)
    expect(`${row.place} (a): ${/for you|the owner|needs you/.test(a)}`).toBe(`${row.place} (a): false`)
    for (const [col, x] of [['b', b], ['c', c]] as const) expect(`${row.place} (${col}): ${/waits? for the lead|waiting for the lead/.test(x)}`).toBe(`${row.place} (${col}): false`)
  }
  expect(stateWord(mkChecker('a'), now)).toBe('waiting for the lead (checker sent it back twice)')
  expect(stateWord(mkChecker('b'), now)).toBe('waiting for you (checker sent it back twice)')
  expect(stateWord(mkChecker('c'), now)).toBe('waiting for you (checker sent it back twice)')
  expect(liveNeeds({ tasks: [mkChecker('c')] as never[], max_parallel: 3 }, now, 100).length).toBe(1)
})

test('T-1657: stats count a wait for the lead (checker sent it back twice) as waiting to start', () => {
  expect(ownerMs('waiting for the lead (checker sent it back twice)')).toBe(0)
  expect(ownerMs('waiting for you (checker sent it back twice)')).toBe(30 * 60_000)
})
