// T-1293: the lead's usage is saved per day in lead-usage.json; the Live tab's yesterday / last 7 days and the stats read it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { readTodayTeam, resetTodayTeam } from '../hooks/app/lead'
import { statsText } from '../hooks/app/tools'
import { S } from '../hooks/app/state'
import { addLeadCalls, parseLeadUsage, leadDayTotals } from '../hooks/core/lead-usage'
import { addScoutRun } from '../hooks/core/scout-usage'
import { pastDays } from '../hooks/core/live-today'
import { teamData } from '../hooks/core/stats'
import { addTask, emptyBoard } from '../hooks/board'
import { dayOf } from '../hooks/core/days'
import { todayAt } from './day-clock'

const DAY = 86_400_000
const now = todayAt(12)
const YEST = now - DAY
const AGO3 = now - 3 * DAY
const AGO20 = now - 20 * DAY

test('a call recorded twice counts once; saved days stay when the host gives nothing', () => {
  const c = [{ id: 'a', atMs: YEST, tokens: { input: 100 } }]
  const one = addLeadCalls(null, c, now)!
  expect(addLeadCalls(one, c, now)).toBe(null)
  const two = addLeadCalls(one, [...c, { id: 'b', atMs: YEST, tokens: { input: 5 } }], now)!
  const f = parseLeadUsage(two)
  expect(f.days[dayOf(YEST, 0)!]).toEqual({ calls: 2, tokens: { input: 105 } })
  expect(leadDayTotals(f.days, { from: YEST, to: YEST }).calls).toBe(2)
})

test('several calls of one old day in one batch are all saved, and read again add nothing', () => {
  const t = now - 20 * DAY
  const batch = [{ id: 'a', atMs: t, tokens: { input: 10 } }, { id: 'b', atMs: t + 1000, tokens: { input: 20 } }, { id: 'c', atMs: t + 2000, tokens: { input: 30 } }]
  const one = addLeadCalls(null, batch, now)!
  expect(parseLeadUsage(one).days[dayOf(t, 0)!]).toEqual({ calls: 3, tokens: { input: 60 } })
  expect(addLeadCalls(one, batch, now)).toBe(null)
})

test('an old day saved partly gets an earlier call later; a short read after a long one keeps all days', () => {
  const t = now - 14 * DAY
  const a = addLeadCalls(null, [{ id: 'late', atMs: t, tokens: { input: 10 } }], now)!
  const b = addLeadCalls(a, [{ id: 'early', atMs: t - 3600000, tokens: { input: 5 } }, { id: 'late', atMs: t, tokens: { input: 10 } }], now)
  expect(b).not.toBe(null)
  const long = addLeadCalls(null, [{ id: 'x', atMs: now - 30 * DAY, tokens: { input: 1 } }, { id: 'y', atMs: now - 12 * DAY, tokens: { input: 2 } }], now)!
  const short = addLeadCalls(long, [{ id: 'y', atMs: now - 12 * DAY, tokens: { input: 2 } }, { id: 'z', atMs: now - DAY, tokens: { input: 3 } }], now)!
  expect(Object.keys(parseLeadUsage(short).days).length).toBe(3)
})

function world(lead: () => { id: string; atMs: number; tokens: { input: number } }[], features = {}) {
  const files = new Map<string, string>()
  files.set('/repo/.symcc/scouts.json', addScoutRun(null, 'bugs', { endMs: AGO3, ms: 1, tokens: { input: 7 } }))
  const g = fakeHost({ features, fs: memoryFs(files), lead: { send: async () => undefined, usage: async () => ({ lead: lead() }) } })
  return { g, files }
}

test('yesterday and last 7 days include lead and scouts, match the stats, and stay after the host forgets', async () => {
  resetTodayTeam()
  S.root = '/repo'
  let calls = [{ id: 'y', atMs: YEST, tokens: { input: 1000 } }, { id: 'w', atMs: AGO3, tokens: { input: 200 } }, { id: 'o', atMs: AGO20, tokens: { input: 9 } }]
  const { g, files } = world(() => calls)
  const t = await readTodayTeam(g.host, [], now)
  // yesterday: lead 1000; week: lead 1000 + 200 and the scout's 7
  expect(t?.past).toEqual({ yesterday: 1000, week: 1207 })
  expect(files.has('/repo/.symcc/lead-usage.json')).toBe(true)
  // the line: the tries' tokens (none here) plus the team's
  expect(pastDays([], now, 7, undefined, t?.past?.week).tokens).toBe(1207)
  expect(pastDays([], now, 7).tokens).toBe(0)
  // the stats' whole-team lead figure for the same days
  files.set(`/repo/${S.N.boardFile}`, JSON.stringify(addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Add search', details: 'Done when: x.', files: ['src/'] }, new Date(now).toISOString())[0]))
  const st = await statsText(g.host, '7d full')
  expect(st).toContain('1.2k tokens · 2 calls')
  const list = (f: string) => leadDayTotals(parseLeadUsage(f).days, { from: now - 7 * DAY, to: now })
  const lead = list(files.get('/repo/.symcc/lead-usage.json')!)
  const td = teamData({ leadDays: parseLeadUsage(files.get('/repo/.symcc/lead-usage.json')!).days }, { from: now - 7 * DAY, to: now }, { tokens: {}, tries: 0 }, 0)
  expect(td.lead?.tokens).toEqual(lead.tokens)
  // the host forgets its logs: the saved days stay
  calls = []
  resetTodayTeam()
  expect((await readTodayTeam(g.host, [], now))?.past).toEqual({ yesterday: 1000, week: 1207 })
})

test('a file holding the last days still gets older log history for a longer range, once', async () => {
  resetTodayTeam()
  S.root = '/repo'
  const old = [{ id: 'o1', atMs: now - 15 * DAY, tokens: { input: 40 } }, { id: 'o2', atMs: now - 25 * DAY, tokens: { input: 50 } }]
  const recent = [{ id: 'y', atMs: YEST, tokens: { input: 1000 } }]
  let calls = recent
  const { g, files } = world(() => calls)
  await readTodayTeam(g.host, [], now)
  expect(Object.keys(parseLeadUsage(files.get('/repo/.symcc/lead-usage.json')!).days).length).toBe(1)
  calls = [...recent, ...old]
  const day30 = (f: string) => leadDayTotals(parseLeadUsage(f).days, { from: now - 30 * DAY, to: now })
  files.set(`/repo/${S.N.boardFile}`, JSON.stringify(addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Add search', details: 'Done when: x.', files: ['src/'] }, new Date(now).toISOString())[0]))
  await statsText(g.host, '30d full')
  const first = files.get('/repo/.symcc/lead-usage.json')!
  expect(day30(first)).toEqual({ calls: 3, tokens: { input: 1090 } })
  await statsText(g.host, '30d full')
  expect(day30(files.get('/repo/.symcc/lead-usage.json')!)).toEqual({ calls: 3, tokens: { input: 1090 } })
})

test('a host with leadUsage off adds nothing and breaks nothing', async () => {
  resetTodayTeam()
  S.root = '/repo'
  const { g, files } = world(() => [{ id: 'y', atMs: YEST, tokens: { input: 1000 } }], { leadUsage: false })
  const t = await readTodayTeam(g.host, [], now)
  expect(t?.past).toEqual({ yesterday: 0, week: 7 })
  expect(files.has('/repo/.symcc/lead-usage.json')).toBe(false)
})
