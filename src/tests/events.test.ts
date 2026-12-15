// T-616: task events. phaseEvents compares a task's phase before and after a board write and gives one event per
// change (state, stage, wait, created, removed); emitTaskEvents hands them to the listeners and never lets one that
// throws stop the write. The real flow (finish → checker → queue → test → merge) is in checker.test.ts.
import { expect } from 'claude-code/testing'
import type { BoardTask } from '../engine/board'
import { phaseEvents, boardEvents, transitionLine, withTransitionTimeline, type TaskEvent } from '../engine/core/events'
import { EVENTS_MAX_BYTES, emitTaskEvents, eventsArchiveFile, eventsWritten, logEvents, onTaskEvent } from '../engine/app/events'
import { change, load, saveBoard } from '../engine/app/store'
import { addTask, emptyBoard, find } from '../engine/board'
import { S } from '../engine/app/state'
import { appendLineRun, fakeHost, memoryFs, done } from './fake-host'
import { test } from './reset'
import { pause } from './fakes'

const NOW = Date.parse('2026-11-20T12:00:00.000Z')
const AT = new Date(NOW).toISOString()
const iso = (ms: number) => new Date(ms).toISOString()
const FRESH = iso(NOW - 30_000)
const STALE = iso(NOW - 10 * 60_000)

const task = (status: BoardTask['status'], extra: Partial<BoardTask> = {}): BoardTask =>
  ({ id: 'T-1', title: 'Do it', details: '', files: [], status, attempts: 1, note: '', updated_at: iso(NOW - 60_000), timeline: [], ...extra }) as BoardTask
const ev = (kind: TaskEvent['kind'], from: string | null, to: string | null, more: Partial<TaskEvent> = {}): TaskEvent => ({ task: 'T-1', kind, from, to, at: AT, try: 1, ...more })
const step = (s: 'prep' | 'checker' | 'testing' | 'merging', at = FRESH) => ({ live: { checking: { step: s, at } } })

test('phaseEvents: one event for each kind of change, and none when nothing changed', () => {
  const rows: [string, BoardTask | undefined, BoardTask | undefined, TaskEvent[]][] = [
    ['created', undefined, task('todo', { attempts: 0 }), [ev('created', null, 'todo', { try: 0 })]],
    ['removed', task('done'), undefined, [ev('removed', 'done', null)]],
    ['no change', task('todo'), task('todo', { title: 'Other' }), []],
    ['state and stage: todo → doing', task('todo'), task('doing'), [ev('state', 'todo', 'doing'), ev('stage', null, 'worker')]],
    ['stage: worker → prep', task('doing'), task('doing', step('prep')), [ev('stage', 'worker', 'prep')]],
    ['stage: prep → checker', task('doing', step('prep')), task('doing', step('checker')), [ev('stage', 'prep', 'checker')]],
    ['stage: checker → queue, with its place', task('doing', step('checker')), task('doing', { live: { checking: { step: 'queue', place: 2, at: FRESH } }, }), [ev('stage', 'checker', 'queue', { place: 2 })]],
    ['a new place in the queue is no stage change', task('doing', { live: { checking: { step: 'queue', place: 2, at: FRESH } }, }), task('doing', { live: { checking: { step: 'queue', place: 1, at: FRESH } }, }), []],
    ['wait: a question', task('doing'), task('waiting', { ask: { by: 'lead', text: 'A or B?', asked_at: '' } }), [ev('state', 'doing', 'waiting'), ev('stage', 'worker', null), ev('wait', null, 'answer')]],
    ['wait: answered', task('waiting', { ask: { by: 'lead', text: 'A or B?', asked_at: '' } }), task('todo'), [ev('state', 'waiting', 'todo'), ev('wait', 'answer', null)]],
    ['a stale step (an approve) taken away: one stage change to none, and it waits for a review again', task('review', step('checker', STALE)), task('review'), [ev('stage', 'checker', null), ev('wait', null, 'review')]],
    ['a stale step left on the board changes nothing', task('review', step('checker', STALE)), task('review', { ...step('checker', STALE), note: 'x' }), []],
  ]
  for (const [name, before, after, want] of rows) expect([name, phaseEvents(before, after, NOW)]).toEqual([name, want])
  // the stale step, once gone, gives nothing more
  expect(phaseEvents(task('review'), task('review'), NOW + 60_000)).toEqual([])
})

test('boardEvents covers every task of a write; each change goes into the timeline once, as one line (prep has none: its pass is in the next line)', () => {
  const before = { tasks: [task('doing'), task('done', { id: 'T-2' })] }
  const after = { tasks: [task('doing', step('prep')), task('todo', { id: 'T-3', attempts: 0 })] }
  const events = boardEvents(before, after, NOW)
  expect(events.map(e => [e.task, e.kind, e.from, e.to])).toEqual([['T-1', 'stage', 'worker', 'prep'], ['T-3', 'created', null, 'todo'], ['T-2', 'removed', 'done', null]])
  expect(transitionLine({ try: 1, from: 'checker', to: 'queue (place 2)' })).toBe('try 1  checker → queue (place 2)')
  expect(transitionLine({ try: 2, from: 'to do', to: 'worker', role: 'refactor', why: 'merges main in first' })).toBe('try 2  to do → worker  · role refactor  · merges main in first')
  expect(transitionLine({ try: 2, from: 'tests', to: 'to do', why: 'conflicts with the latest main', next: 'try 3 (2 of 2 automatic retries)' })).toBe('try 2  tests → to do  · conflicts with the latest main  · next: try 3 (2 of 2 automatic retries)')
  // the worker's hand-back (prep) writes no line; the move on to the checker writes one, saying prep passed
  const prep = withTransitionTimeline({ ...emptyBoard(), tasks: before.tasks }, { ...emptyBoard(), tasks: after.tasks }, events, NOW)
  expect(prep.tasks[0]!.timeline).toEqual([])
  const checker = [task('doing', { ...step('checker'), live: { checking: { step: 'checker', at: FRESH } } })]
  const moved = withTransitionTimeline({ ...emptyBoard(), tasks: after.tasks }, { ...emptyBoard(), tasks: checker }, boardEvents({ tasks: after.tasks }, { tasks: checker }, NOW), NOW)
  expect(moved.tasks[0]!.timeline).toEqual([{ at: AT, kind: 'stage', text: 'try 1  worker → checker  · handed back; prep passed', try: 1, to: 'checker', step: 'checker' }])
  expect(prep.tasks[1]!.timeline).toEqual([])
})

test('a line holds no length of time and none of the worker\'s own words', () => {
  const line = (to: BoardTask['status'], extra: Partial<BoardTask>, e: { kind: string; text: string; [k: string]: unknown }) => {
    const a = { ...emptyBoard(), tasks: [task('doing')] }
    const z = { ...emptyBoard(), tasks: [task(to, { ...extra, timeline: [{ at: AT, try: 1, ...e } as never] })] }
    return withTransitionTimeline(a, z, boardEvents(a, z, NOW), NOW).tasks[0]!.timeline.map(x => x.text)
  }
  expect(line('review', {}, { kind: 'answered', text: 'try 1: answered (time ran out after 30 min): I found the bug in foo.ts' })).toEqual(['try 1  worker → review  · answered (time ran out)'])
  expect(line('todo', { test_tries: 1 }, { kind: 'failed', text: 'try 1: its checking and merging ran over 25 min and was stopped; a new try will look at it (1 of 2)' })).toEqual(['try 1  worker → to do  · its checking and merging ran over its time and was stopped  · next: try 2 (1 of 2 automatic retries)'])
  expect(line('done', {}, { kind: 'merged', text: 'try 1: its work was already merged into main (abc12345) when it was about to be stopped after 42 min, so it is done' })).toEqual(['try 1  worker → done  · its work was already merged into main (abc12345), so it is done'])
})

test('a listener that throws never stops the board write; the owner is told once, and the other listeners still get the events', async () => {
  const files = new Map<string, string>()
  const toasts: string[] = []
  const { host } = fakeHost({
    fs: memoryFs(files),
    ui: { toast: (t: string) => void toasts.push(t) },
    run: async argv => {
      const [cmd, ...a] = argv
      if (appendLineRun(files, argv)) return done()
      const [x, y] = a.filter(v => !v.startsWith('-'))
      if (cmd === 'ln') return files.has(y!) ? done({ exitCode: 1 }) : (files.set(y!, files.get(x!)!), done())
      if (cmd === 'mv') return (files.set(y!, files.get(x!)!), files.delete(x!), done())
      if (cmd === 'rm') for (const f of a.filter(v => !v.startsWith('-'))) files.delete(f)
      return done()
    },
  })
  S.root = '/repo'
  S.writing = Promise.resolve()
  await saveBoard(host, addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Do it', details: 'x', files: ['src/'] }, AT)[0])
  const got: TaskEvent[] = []
  const offBad = onTaskEvent(() => {
    throw new Error('boom')
  })
  const offGood = onTaskEvent(es => void got.push(...es))
  try {
    await change(host, b => ({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'doing' as const, attempts: 1 })) }))
    await change(host, b => ({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'review' as const })) }))
  } finally {
    offBad()
    offGood()
  }
  expect(find(await load(host), 'T-1')!.status).toBe('review')
  expect(got.map(e => `${e.kind} ${e.from}→${e.to}`)).toEqual(['state todo→doing', 'stage null→worker', 'state doing→review', 'stage worker→null', 'wait null→review'])
  expect(toasts.filter(t => t.includes('a task event listener failed: boom')).length).toBe(1)
  // the activity log got them too, one JSON line each
  await eventsWritten()
  const log = files.get('/repo/.symcc/events.jsonl')!.trim().split('\n').map(l => JSON.parse(l) as TaskEvent)
  expect(log.map(e => `${e.kind} ${e.to}`)).toEqual(['state doing', 'stage worker', 'state review', 'stage null', 'wait review'])
  await emitTaskEvents(host, [])
})

test('a listener that writes the board itself (change) gets its own write done: listeners run after the board lock is let go', async () => {
  const files = new Map<string, string>()
  const { host } = fakeHost({
    fs: memoryFs(files),
    run: async ([cmd, ...a]) => {
      const [x, y] = a.filter(v => !v.startsWith('-'))
      if (cmd === 'ln') return files.has(y!) ? done({ exitCode: 1 }) : (files.set(y!, files.get(x!)!), done())
      if (cmd === 'mv') return (files.set(y!, files.get(x!)!), files.delete(x!), done())
      if (cmd === 'rm') for (const f of a.filter(v => !v.startsWith('-'))) files.delete(f)
      return done()
    },
  })
  S.root = '/repo'
  S.writing = Promise.resolve()
  await saveBoard(host, addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Do it', details: 'x', files: ['src/'] }, AT)[0])
  let n = 0
  const off = onTaskEvent(async () => {
    if (n++ === 0) await change(host, b => ({ ...b, tasks: b.tasks.map(t => ({ ...t, note: 'seen' })) }))
  })
  try {
    const hung = Symbol('hung')
    const r = await Promise.race([
      change(host, b => ({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'doing' as const, attempts: 1 })) })).then(() => 'done'),
      pause(2000).then(() => hung),
    ])
    expect(r).toBe('done')
    // and later writes still go through
    await change(host, b => ({ ...b, tasks: b.tasks.map(t => ({ ...t, status: 'review' as const })) }))
  } finally {
    off()
  }
  const t = find(await load(host), 'T-1')!
  expect([t.status, t.note]).toEqual(['review', 'seen'])
})

test('T-1599: an answer that sends a task to to do is not an automatic retry; a failing-test retry still is', () => {
  const ask = { by: 'symcc', text: 'Sent back twice', options: ['Merge as is', 'Keep fixing', 'Drop'] } as never
  const a = { ...emptyBoard(), tasks: [task('waiting' as never, { attempts: 2, test_tries: 1, ask })] }
  const z = { ...emptyBoard(), tasks: [task('todo', { attempts: 2, test_tries: 1, timeline: [{ at: AT, try: 2, kind: 'answered', text: 'try 2: answered: Keep fixing', by: 'owner' } as never] })] }
  const out = withTransitionTimeline(a, z, boardEvents(a, z, NOW), NOW).tasks[0]!.timeline.map(x => x.text).join('\n')
  expect(out).toContain('next: try 3')
  expect(out.includes('automatic retries')).toBe(false)
  const t0 = { ...emptyBoard(), tasks: [task('doing', { attempts: 1, live: { checking: { step: 'testing', at: FRESH } } })] }
  const t1 = { ...emptyBoard(), tasks: [task('todo', { attempts: 1, test_tries: 1, timeline: [{ at: AT, try: 1, kind: 'failed', text: 'try 1: tests failed: `x` (exit 1)' } as never] })] }
  expect(withTransitionTimeline(t0, t1, boardEvents(t0, t1, NOW), NOW).tasks[0]!.timeline.map(x => x.text).join('\n')).toContain('next: try 2 (1 of 2 automatic retries)')
})

test('T-1602: a resume or a change restart (test_tries not raised by the write) says only "next: try N"', () => {
  const run = (a: BoardTask, z: BoardTask) => withTransitionTimeline({ ...emptyBoard(), tasks: [a] }, { ...emptyBoard(), tasks: [z] }, boardEvents({ tasks: [a] }, { tasks: [z] }, NOW), NOW).tasks[0]!.timeline.map(x => x.text).join('\n')
  const resumed = run(task('paused' as never, { attempts: 2, test_tries: 1 }), task('todo', { attempts: 2, test_tries: 1, timeline: [{ at: AT, try: 2, kind: 'resumed', text: 'try 2: resumed after a pause' } as never] }))
  expect(resumed).toContain('next: try 3')
  expect(resumed.includes('automatic retries')).toBe(false)
  const changed = run(
    task('doing', { attempts: 2, test_tries: 1, live: { checking: { step: 'testing', at: FRESH } } }),
    task('todo', { attempts: 2, test_tries: 1, timeline: [{ at: AT, try: 2, kind: 'failed', text: 'try 2: restarted: the task was changed (details)' } as never] }),
  )
  expect(changed).toContain('next: try 3')
  expect(changed.includes('automatic retries')).toBe(false)
})

/** A host whose commands are logged, with the activity log's appends done on `files`; `slow` holds each append back. */
function logWorld(slow = false) {
  const files = new Map<string, string>()
  const calls: string[][] = []
  const writes: string[] = []
  const fs = memoryFs(files)
  const { host } = fakeHost({
    fs: { ...fs, write: async (p: string, t: string) => (writes.push(p), fs.write(p, t)) },
    run: async argv => {
      calls.push([...argv])
      if (slow) await pause(argv[4]!.includes('first') ? 20 : 0)
      appendLineRun(files, argv)
      return done()
    },
  })
  S.root = '/repo'
  return { host, files, calls, writes }
}
const state = (n: string) => ev('state', 'todo', 'doing', { task: n })

test('the activity log is appended, never read or rewritten, and the board write does not wait for it', async () => {
  const { host, files, calls, writes } = logWorld(true)
  files.set('/repo/.symcc/events.jsonl', 'old\n')
  const t0 = Date.now()
  const done1 = logEvents([state('first'), state('second')], host)
  // the call answers before the append has run
  expect(calls.length).toBe(0)
  await done1
  expect(Date.now() - t0 >= 15).toBe(true)
  expect(files.get('/repo/.symcc/events.jsonl')).toBe(`old\n${JSON.stringify(state('first'))}\n${JSON.stringify(state('second'))}\n`)
  expect(writes).toEqual([])
  expect(calls.every(c => c[0] === 'sh')).toBe(true)
})

test('two writes in a row keep their order, even when the first is slower', async () => {
  const { host, files } = logWorld(true)
  void logEvents([state('first')], host)
  void logEvents([state('second')], host)
  await eventsWritten()
  expect(files.get('/repo/.symcc/events.jsonl')!.trim().split('\n').map(l => (JSON.parse(l) as TaskEvent).task)).toEqual(['first', 'second'])
})

test('past the size limit the activity log is moved to an archive and a new one started', async () => {
  const { host, files } = logWorld()
  const full = 'x'.repeat(EVENTS_MAX_BYTES + 1) + '\n'
  files.set('/repo/.symcc/events.jsonl', full)
  await logEvents([state('first')], host)
  const arch = [...files.keys()].filter(f => f.startsWith('/repo/.symcc/events-archive-'))
  expect(arch.length).toBe(1)
  expect(files.get(arch[0]!)).toBe(full)
  expect(files.get('/repo/.symcc/events.jsonl')).toBe(`${JSON.stringify(state('first'))}\n`)
  expect(eventsArchiveFile(new Date('2026-11-20T10:00:00.000Z'))).toBe('/repo/.symcc/events-archive-2026-11-20T10-00-00-000Z.jsonl')
})
