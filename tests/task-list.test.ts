// T-901: /symcc tasks prints the open tasks as a short grouped list in the chat and never opens the panel (with a
// panel or without); /symcc opens the panel on Live where there is one.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { type HostFeatures, ALL_FEATURES } from '../engine/host'
import { emptyBoard, addQuestion, type Board } from '../engine/board'
import { S } from '../engine/app/state'
import { BOARD_OPENED, COMMANDS, runCommand } from '../engine/app/symcc'
import { tasksListText } from '../engine/core/task-list'
import { taskListBoard, TASK_LIST_TEXT, EMPTY_TASK_LIST_TEXT } from './task-list-fixture'

const ROOT = '/repo'
const BARE: HostFeatures = { panel: false, band: false, wakeLead: 'next-turn', planMode: false, leadUsage: false, startQueue: true }

function world(features: Partial<HostFeatures>, b: Board) {
  const files = new Map<string, string>()
  const opened: { id: string; tab?: unknown }[] = []
  const f = fakeHost({
    features,
    session: { repo: async () => ({ root: ROOT }), root: async () => ROOT },
    fs: memoryFs(files),
    ui: { open: async p => (opened.push({ id: p.id }), { isPlaced: true }) },
  })
  S.root = ROOT
  files.set(`${ROOT}/${S.N.boardFile}`, JSON.stringify(b, null, 2) + '\n')
  return { ...f, opened }
}

test('T-901: the tasks list groups the open tasks as the board does, then the counts and the hint', () => {
  const now = Date.now()
  expect(tasksListText(taskListBoard(now), now)).toBe(TASK_LIST_TEXT)
  expect(tasksListText(emptyBoard(), now)).toBe(EMPTY_TASK_LIST_TEXT)
  // open questions come first; a long title is cut to the width
  const [q] = addQuestion(taskListBoard(now), 'Raise the version?', ['yes', 'no'], new Date(now).toISOString())
  const text = tasksListText({ ...q, tasks: q.tasks.map(t => (t.id === 'T-5' ? { ...t, title: 'x'.repeat(200) } : t)) }, now, 'symcc', 60)
  expect(text.split('\n').slice(0, 3)).toEqual(['Questions for you (1)', '  ? Q-1 Raise the version? (yes | no)', ''])
  expect(text.split('\n').slice(0, -1).every(l => l.length <= 60)).toBe(true)
  expect(text).toContain('  ○ T-5  to do      xxx')
})

test('T-901: /symcc tasks answers with the list and opens no panel, with a panel and without', async () => {
  for (const features of [ALL_FEATURES, BARE]) {
    const w = world(features, taskListBoard(Date.now()))
    const r = await runCommand(w.host, S.N.name, 'tasks')
    expect(r?.text).toBe(TASK_LIST_TEXT)
    expect(r?.isTextDisplayOnly).toBe(true)
    expect(w.opened).toEqual([])
    const e = world(features, emptyBoard())
    expect((await runCommand(e.host, S.N.name, 'tasks'))?.text).toBe(EMPTY_TASK_LIST_TEXT)
    expect(e.opened).toEqual([])
  }
})

test('T-901: /symcc opens the panel where there is one; the removed board, tasks and status commands are not registered', async () => {
  const c = world(ALL_FEATURES, taskListBoard(Date.now()))
  expect((await runCommand(c.host, S.N.name, ''))?.text).toBe(BOARD_OPENED)
  expect(c.opened).toEqual([{ id: S.N.pane }])
  for (const word of ['board', 'tasks', 'status']) expect(await runCommand(c.host, `${S.N.name}-${word}`, '')).toBeNull()
})

test('T-901: the command list has /symcc with tasks, status and html, and no board, tasks or status commands', () => {
  for (const features of [ALL_FEATURES, BARE]) {
    const list = COMMANDS(features)
    expect(list.find(c => c.name === S.N.name)?.argumentHint).toBe('[tasks|status|html]')
    for (const word of ['board', 'tasks', 'status', 'mode', 'approve', 'reject', 'diff']) expect(list.some(c => c.name === `${S.N.name}-${word}`)).toBe(false)
  }
})
