// T-2177: a scout run whose full report can't be saved (a full disk under .symcc/reports/scouts/) still reaches the
// lead, and the owner is told once a session, not on every run (the catch in addRunToHistory, src/engine/app/scouts.ts).
// Like src/tests/scout-report.test.tsx, the run is set up by hand (scoutRuns, scoutState) and scoutFinished is called.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import type { SymccScout } from '../types'
import { emptyBoard } from '../engine/board'
import { scoutFinished } from '../engine/app/scouts'
import { S, scoutRuns, scoutState, leadQueue, meanwhile } from '../engine/app/state'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'
const REPORTS = `${ROOT}/.symcc/reports/scouts/`

/** In-memory files whose writes (and mkdir) under .symcc/reports/scouts/ fail as on a full disk; what reached the lead and the owner. */
function world() {
  const files = new Map<string, string>([[`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto' })]])
  const timers: (() => void)[] = []
  const sent: string[] = []
  const toasts: string[] = []
  const mem = memoryFs(files)
  const full = (p: string) => p.startsWith(REPORTS) || p.startsWith(REPORTS.slice(0, -1))
  const { host } = fakeHost({
    fs: {
      ...mem,
      write: async (p, text) => {
        if (full(p)) throw new Error('ENOSPC: no space left on device')
        return mem.write(p, text)
      },
    },
    run: async argv => {
      if (argv[0] === 'mkdir' && argv.slice(1).some(a => full(a))) return done({ exitCode: 1, stderr: 'No space left on device' })
      if (argv[0] === 'mv') {
        const [from, to] = argv.slice(-2) as [string, string]
        if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
        files.set(to, files.get(from)!)
        files.delete(from)
      }
      return done()
    },
    ui: { toast: (t: unknown) => void toasts.push(JSON.stringify(t)) },
    clock: { after: (_ms, f) => (timers.push(f), { cancel() {} }) },
    lead: { send: async text => void sent.push(text) },
  })
  S.root = ROOT
  S.leadTimer = null
  S.writing = Promise.resolve()
  S.driving = false
  S.enabledNow = true
  S.players = Promise.resolve({ system: 'other', voice: [], sound: [] }) as never
  leadQueue.splice(0)
  meanwhile.splice(0)
  const st: SymccScout = { name: 'bugs', every_minutes: 30, last_run: null, running: true, prompt: 'Look for crashes.' }
  scoutState.set('bugs', st)
  /** Fires the timers set so far (the lead's wait), then returns what reached the lead. */
  const toLead = () => {
    for (const f of timers.splice(0)) f()
    return sent
  }
  return { host, toasts, toLead, st }
}

const historyToasts = (toasts: string[]) => toasts.filter(t => t.includes('could not save this run in its history'))

test('T-2177: two scout runs whose reports cannot be saved both reach the lead, with one toast and no report path', async () => {
  const w = world()
  scoutRuns.set('s1', 'bugs')
  await scoutFinished(w.host, 's1', '1. Crash in a.ts:10 when the list is empty.')
  expect(w.st.running).toBe(false)
  const first = [...w.toLead()]
  w.st.running = true
  scoutRuns.set('s2', 'bugs')
  await scoutFinished(w.host, 's2', '1. Crash in b.ts:20 when the name is missing.')
  const second = w.toLead().slice(first.length)
  expect(historyToasts(w.toasts).length).toBe(1)
  expect(first.join('\n')).toContain('a.ts:10')
  expect(second.join('\n')).toContain('b.ts:20')
  expect([...first, ...second].join('\n')).not.toContain('.symcc/reports/scouts')
  expect(w.st.running).toBe(false)
  expect(scoutRuns.has('s1') || scoutRuns.has('s2')).toBe(false)
})
