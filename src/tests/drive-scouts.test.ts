// T-759: after driving the board moves to another session, the old session starts no scout run (nor worker), a scout
// run in flight at the hand-over is stopped with a plain "driving moved" note (never refused as an agent symcc has no
// record of, nor told the board tool is only for the lead), and such a run reports no finding.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { pause, entry } from './fakes'
import { withStarts, turnNow } from './starts'
import { queuedStarts } from '../engine/app/starts'
import { emptyBoard, leadText, handRequest, parseLead, scoutsRunning, liveScoutMark } from '../engine/board'
import { claimLead } from '../engine/app/lead'
import { runScout, runScoutNow, scoutFinished, loadScoutRunHistory, scheduleScouts, stopAnswer, changeScoutMemory } from '../engine/app/scouts'
import { checkEdit, movedText, unknownAgentText } from '../engine/app/ask'
import { toolCall, notLeadText } from '../engine/app/symcc'
import { S, scoutState, scoutRuns, timers, leadQueue, stopped, movedAgents, movedRefused, DRIVING_MOVED } from '../engine/app/state'
import { fakeHost } from './fake-host'
import type { HostAgent } from '../engine/host'

const ROOT = '/repo'
const LEAD = `${ROOT}/.symcc/lead.json`

/** In-memory files (a board in auto mode, one on-demand scout "gaps"), what was started (`spawns`) and told to the lead. */
function world(o: { agents?: HostAgent[] } = {}) {
  const files = new Map<string, string>()
  files.set(`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto' }))
  files.set(`${ROOT}/.symcc/scouts/gaps.md`, '---\nevery_minutes: 0\n---\nLook for gaps.\n')
  const toasts: string[] = []
  const later: (() => void)[] = []
  const w = fakeHost({
    session: { id: async () => S.me },
    fs: {
      exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async (p: string) => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p: string, t: string) => void files.set(p, t),
      list: async (d: string) => [...files.keys()].filter(k => k.startsWith(`${d}/`)).map(k => entry(k.slice(d.length + 1))),
    },
    run: async argv => {
      const args = argv.slice(1).filter(a => !a.startsWith('-'))
      if (argv[0] === 'mv') {
        files.set(args[1]!, files.get(args[0]!)!)
        files.delete(args[0]!)
      }
      if (argv[0] === 'ln' && !files.has(args[1]!)) files.set(args[1]!, files.get(args[0]!) ?? '')
      if (argv[0] === 'rm') for (const a of args) files.delete(a)
      return { exitCode: 0, stdout: argv[0] === 'git' ? 'main' : '', stderr: '' }
    },
    agents: { list: async () => o.agents ?? [] },
    ui: { toast: (t: unknown) => void toasts.push(String(t)) },
    clock: { after: (_ms, f) => (later.push(f), { cancel() {} }) },
    lead: { send: async () => undefined },
  })
  S.root = ROOT
  S.me = 'a'
  S.driving = true
  S.gitState = 'ok'
  S.enabledNow = true
  S.leadTimer = null
  scoutState.clear()
  scoutRuns.clear()
  timers.splice(0)
  leadQueue.splice(0)
  return { ...w, files, toasts, later }
}

test('(a) after the owner moves driving to another session, the old session starts no scout run', async () => {
  const w = world()
  // session b asked for the board; a's heartbeat hands it over
  w.files.set(LEAD, handRequest(leadText('a', Date.now()), 'b', Date.now()))
  expect(await claimLead(w.host)).toBe(false)
  expect(parseLead(w.files.get(LEAD)!)).toMatchObject({ session: 'b', handFrom: 'a' })
  // T-1911: run now from here is sent to the session that drives now (b); nothing starts here
  expect(await runScoutNow(w.host, 'gaps')).toBe('scout gaps: run sent to the driving window (session b); see news')
  await withStarts(w.host, runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' }))
  expect(w.spawns.length).toBe(0)
  expect(scoutState.get('gaps')?.running).toBe(false)
})

test('T-1206: a board with newer data starts no scout (timed or run now), and scouts.json stays as it is', async () => {
  const w = world()
  await scheduleScouts(w.host)
  const before = new Map(w.files)
  S.newerData = 99
  const now = await runScoutNow(w.host, 'gaps')
  expect(now).toContain('Update symcc')
  const timed = await withStarts(w.host, runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' }))
  expect(timed).toContain('Update symcc')
  expect(w.spawns.length).toBe(0)
  expect(scoutState.get('gaps')?.running).toBe(false)
  await changeScoutMemory(w.host, () => '{"scouts":{}}')
  for (const [f, text] of before) expect(w.files.get(f)).toBe(text)
  expect([...w.files.keys()]).toEqual([...before.keys()])
  S.newerData = 0
})

test('(a) a copy whose S.driving is out of date starts no scout run once lead.json says another session drives, nor while a hand-over is asked', async () => {
  const w = world()
  await scheduleScouts(w.host)
  w.files.set(LEAD, leadText('b', Date.now()))
  const why = await withStarts(w.host, runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' }))
  expect(why).toContain('scouts run in the session that drives the board')
  w.files.set(LEAD, handRequest(leadText('a', Date.now()), 'b', Date.now()))
  await withStarts(w.host, runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' }))
  expect(w.spawns.length).toBe(0)
  expect(scoutRuns.size).toBe(0)
  // still driving, with no hand-over asked: it starts as before
  w.files.set(LEAD, leadText('a', Date.now()))
  expect(await withStarts(w.host, runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' }))).toBe('')
  expect(w.spawns.length).toBe(1)
})

test('(b) a scout run in flight at the hand-over is stopped with a plain "driving moved" note, not refused as unknown', async () => {
  const w = world({ agents: [{ id: 's1', kind: 'scout', status: 'running' }] })
  await scheduleScouts(w.host)
  scoutRuns.set('s1', 'gaps')
  w.files.set(LEAD, handRequest(leadText('a', Date.now()), 'b', Date.now()))
  expect(await claimLead(w.host)).toBe(false)
  expect(w.sent.some(s => s.to === 's1')).toBe(true)
  expect(movedText()).toContain(`answer "${DRIVING_MOVED}"`)
  for (const touch of [{ command: 'git log -3' }, { path: '/tmp/probe.ts' }]) {
    const r = await checkEdit(w.host, 's1', touch, async () => 'symcc')
    expect(r).toBe(movedText())
    expect(r === unknownAgentText()).toBe(false)
  }
  const board = await toolCall(w.host, 'board', 's1', {})
  expect(board).toEqual({ deny: movedText() })
})

test('(b) a scout of symcc this session has no record of, after driving moved, gets the "driving moved" note for its shell and its board call', async () => {
  const w = world({ agents: [{ id: 's9', kind: 'scout', status: 'running' }] })
  S.driving = false
  w.files.set(LEAD, leadText('b', Date.now()))
  expect(await checkEdit(w.host, 's9', { command: 'ls' }, async () => 'symcc')).toBe(movedText())
  expect(await toolCall(w.host, 'board', 's9', {})).toEqual({ deny: movedText() })
  // with this session still named the driver, an agent symcc has no record of keeps the old answers
  w.files.set(LEAD, leadText('a', Date.now()))
  expect(await checkEdit(w.host, 'x1', { command: 'ls' }, async () => 'symcc')).toBe(unknownAgentText())
  expect(await toolCall(w.host, 'board', 'x2', {})).toEqual({ deny: notLeadText('board') })
})

test('(c) a scout run that ends "stopped: driving moved to another session" reports no finding', async () => {
  const w = world()
  await scheduleScouts(w.host)
  scoutRuns.set('s1', 'gaps')
  scoutState.get('gaps')!.running = true
  await scoutFinished(w.host, 's1', DRIVING_MOVED)
  for (const f of w.later.splice(0)) f()
  await pause(0)
  expect(leadQueue.some(l => l.includes('found'))).toBe(false)
  expect(w.toLead.some(l => l.includes('found'))).toBe(false)
  const runs = await loadScoutRunHistory(w.host, 'gaps')
  expect(runs.at(-1)).toMatchObject({ outcome: 'stopped', findings: 0, why: DRIVING_MOVED })
  expect(w.toasts.some(t => t.includes(`scout gaps ${DRIVING_MOVED}; nothing reported`))).toBe(true)
  expect(scoutState.get('gaps')?.running).toBe(false)
})

test('(c) only the exact stop answers count as stopped; a real short finding that starts with "Stopped" is still a finding', async () => {
  expect(stopAnswer('stopped')).toBe(true)
  expect(stopAnswer(' "Stopped." ')).toBe(true)
  expect(stopAnswer(DRIVING_MOVED)).toBe(true)
  expect(stopAnswer(`**${DRIVING_MOVED}.**`)).toBe(true)
  expect(stopAnswer('Stopped workers keep their worktrees: engine/app/git.ts:120 never removes them. Fix: remove on stop.')).toBe(false)
  expect(stopAnswer('**Stopped** tasks lose notes (engine/app/x.ts:3)')).toBe(false)
  const w = world()
  await scheduleScouts(w.host)
  scoutRuns.set('s2', 'gaps')
  scoutState.get('gaps')!.running = true
  await scoutFinished(w.host, 's2', 'Stopped workers keep their worktrees: engine/app/git.ts:120 never removes them. Fix: remove on stop.')
  const runs = await loadScoutRunHistory(w.host, 'gaps')
  expect(runs.at(-1)?.outcome).toBe('found')
})

test('T-1494: a long scout report reaches the lead cut, naming the file the run history really saved', async () => {
  const w = world()
  await scheduleScouts(w.host)
  scoutRuns.set('s3', 'gaps')
  scoutState.get('gaps')!.running = true
  const long = `1. bug at hooks/a.ts:1 ${'x'.repeat(4000)}`
  await scoutFinished(w.host, 's3', long)
  const queued = [...leadQueue]
  for (const f of w.later.splice(0)) f()
  await pause(0)
  const file = (await loadScoutRunHistory(w.host, 'gaps')).at(-1)!.report!
  expect(file).toContain('reports/scouts/gaps-')
  expect(w.files.get(`${ROOT}/${file}`)?.trim()).toBe(long)
  const msg = [...queued, ...w.toLead].find(l => l.includes('Scout "gaps"'))!
  expect(msg).toContain(`the full report is in ${file}`)
})

test('(c) a scout another copy of symcc refused with the "driving moved" note ends as stopped, whatever it answers', async () => {
  const w = world()
  await scheduleScouts(w.host)
  S.driving = false
  w.files.set(LEAD, leadText('b', Date.now()))
  // the copy that refuses it has no record of it; its own sets are not this copy's (only movedRefused is shared)
  expect(await checkEdit(w.host, 's1', { command: 'ls' }, async () => 'symcc')).toBe(movedText())
  expect(movedRefused().has('s1')).toBe(true)
  stopped.delete('s1')
  movedAgents.delete('s1')
  scoutRuns.set('s1', 'gaps')
  scoutState.get('gaps')!.running = true
  await scoutFinished(w.host, 's1', 'Stopped: driving moved to another session. I did nothing.')
  for (const f of w.later.splice(0)) f()
  await pause(0)
  expect(leadQueue.some(l => l.includes('found'))).toBe(false)
  expect(w.toLead.some(l => l.includes('found'))).toBe(false)
  expect((await loadScoutRunHistory(w.host, 'gaps')).at(-1)).toMatchObject({ outcome: 'stopped', findings: 0, why: DRIVING_MOVED })
  expect(movedRefused().has('s1')).toBe(false)
  // a scout never refused that answers with a real finding starting "Stopped" stays a finding
  scoutRuns.set('s2', 'gaps')
  scoutState.get('gaps')!.running = true
  await scoutFinished(w.host, 's2', 'Stopped workers keep their worktrees: engine/app/git.ts:120 never removes them. Fix: remove on stop.')
  expect((await loadScoutRunHistory(w.host, 'gaps')).at(-1)?.outcome).toBe('found')
})

test("T-938: a running scout's time counts from this run's start, even when its record was made anew while the start was queued", async () => {
  const w = world()
  await scheduleScouts(w.host)
  const dayAgo = new Date(Date.now() - 24 * 3600_000 - 2 * 60_000).toISOString()
  scoutState.get('gaps')!.last_run = dayAgo
  const p = runScout(w.host, { name: 'gaps', every_minutes: 0, prompt: 'Look for gaps.' })
  for (let i = 0; !queuedStarts() && i < 10_000; i++) await Promise.resolve()
  expect(queuedStarts()).toBe(1)
  // the scouts folder is read again while the start waits: each scout gets a new record
  await scheduleScouts(w.host)
  await turnNow(w.host)
  expect(await p).toBe('')
  const shown = [...scoutState.values()].map(s => (s.running && [...scoutRuns.values()].includes(s.name) ? { ...s, started: true } : s))
  const runs = scoutsRunning(shown)
  expect(runs.map(r => r.name)).toEqual(['gaps'])
  expect(Date.now() - runs[0]!.since < 60_000).toBe(true)
  expect(liveScoutMark(runs, Date.now())?.text.includes('24h')).toBe(false)
})
