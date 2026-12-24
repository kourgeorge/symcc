// T-1293: the lead's usage is saved per day in lead-usage.json; the Live tab's yesterday / last 7 days and the stats read it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { readTodayTeam, resetTodayTeam } from '../engine/app/lead'
import { statsText } from '../engine/app/tools'
import { recordLeadUsage } from '../engine/app/lead-usage-file'
import { S } from '../engine/app/state'
import { addLeadCalls, parseLeadUsage, leadDayTotals } from '../engine/core/lead-usage'
import { addScoutRun } from '../engine/core/scout-usage'
import { pastDays } from '../engine/core/live-today'
import { teamData } from '../engine/core/stats'
import { addTask, emptyBoard } from '../engine/board'
import { dayOf } from '../engine/core/days'
import { todayAt } from './day-clock'

const DAY = 86_400_000
const now = todayAt(12)
const YEST = now - DAY
const AGO3 = now - 3 * DAY
const AGO20 = now - 20 * DAY

test('a call recorded twice counts once; saved days stay when the host gives nothing', () => {
  const c = [{ session: 's', id: 'a', atMs: YEST, tokens: { input: 100 } }]
  const one = addLeadCalls(null, c, now)!
  expect(addLeadCalls(one, c, now)).toBe(null)
  const two = addLeadCalls(one, [...c, { session: 's', id: 'b', atMs: YEST + 1000, tokens: { input: 5 } }], now)!
  const f = parseLeadUsage(two)
  expect(f.days[dayOf(YEST, 0)!]).toEqual({ calls: 2, tokens: { input: 105 } })
  expect(leadDayTotals(f.days, { from: YEST, to: YEST }).calls).toBe(2)
})

test('several calls of one old day in one batch are all saved, and read again add nothing', () => {
  const t = now - 20 * DAY
  const batch = [{ session: 's', id: 'a', atMs: t, tokens: { input: 10 } }, { session: 's', id: 'b', atMs: t + 1000, tokens: { input: 20 } }, { session: 's', id: 'c', atMs: t + 2000, tokens: { input: 30 } }]
  const one = addLeadCalls(null, batch, now)!
  expect(parseLeadUsage(one).days[dayOf(t, 0)!]).toEqual({ calls: 3, tokens: { input: 60 } })
  expect(addLeadCalls(one, batch, now)).toBe(null)
})

test('an old day saved partly gets an earlier call of another session later; a short read after a long one keeps all days', () => {
  const t = now - 14 * DAY
  const a = addLeadCalls(null, [{ session: 's', id: 'late', atMs: t, tokens: { input: 10 } }], now)!
  const b = addLeadCalls(a, [{ session: 's2', id: 'early', atMs: t - 3600000, tokens: { input: 5 } }, { session: 's', id: 'late', atMs: t, tokens: { input: 10 } }], now)
  expect(b).not.toBe(null)
  const long = addLeadCalls(null, [{ session: 's', id: 'x', atMs: now - 30 * DAY, tokens: { input: 1 } }, { session: 's', id: 'y', atMs: now - 12 * DAY, tokens: { input: 2 } }], now)!
  const short = addLeadCalls(long, [{ session: 's', id: 'y', atMs: now - 12 * DAY, tokens: { input: 2 } }, { session: 's', id: 'z', atMs: now - DAY, tokens: { input: 3 } }], now)!
  expect(Object.keys(parseLeadUsage(short).days).length).toBe(3)
})

function world(lead: () => { session: string; id: string; atMs: number; tokens: { input: number } }[], features = {}) {
  const files = new Map<string, string>()
  files.set('/repo/.symcc/scouts.json', addScoutRun(null, 'bugs', { endMs: AGO3, ms: 1, tokens: { input: 7 } }))
  const fs = { ...memoryFs(files), rename: async (a: string, b: string) => void (files.set(b, files.get(a)!), files.delete(a)), remove: async (p: string) => void files.delete(p) }
  const g = fakeHost({ features, fs, lead: { send: async () => undefined, usage: async () => ({ lead: lead() }) } })
  return { g, files }
}

test('yesterday and last 7 days include lead and scouts, match the stats, and stay after the host forgets', async () => {
  resetTodayTeam()
  S.root = '/repo'
  let calls = [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }, { session: 's', id: 'w', atMs: AGO3, tokens: { input: 200 } }, { session: 's', id: 'o', atMs: AGO20, tokens: { input: 9 } }]
  const { g, files } = world(() => calls)
  const t = await readTodayTeam(g.host, [], now)
  // yesterday: lead 1000; week: lead 1000 + 200 and the scout's 7
  // T-1948: the lead's and the scouts' parts apart too (all: every saved day)
  expect(t?.past).toEqual({ yesterday: 1000, week: 1207, lead: { yesterday: 1000, week: 1200, all: 1209 }, scouts: { yesterday: 0, week: 7, all: 7 }, scout_ms: { yesterday: 0, week: 1, all: 1 } })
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
  expect((await readTodayTeam(g.host, [], now))?.past).toEqual({ yesterday: 1000, week: 1207, lead: { yesterday: 1000, week: 1200, all: 1209 }, scouts: { yesterday: 0, week: 7, all: 7 }, scout_ms: { yesterday: 0, week: 1, all: 1 } })
})

test('a file holding the last days still gets older log history for a longer range, once', async () => {
  resetTodayTeam()
  S.root = '/repo'
  const old = [{ session: 'old', id: 'o1', atMs: now - 15 * DAY, tokens: { input: 40 } }, { session: 'old2', id: 'o2', atMs: now - 25 * DAY, tokens: { input: 50 } }]
  const recent = [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }]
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
  const { g, files } = world(() => [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }], { leadUsage: false })
  const t = await readTodayTeam(g.host, [], now)
  expect(t?.past).toEqual({ yesterday: 0, week: 7, scouts: { yesterday: 0, week: 7, all: 7 }, scout_ms: { yesterday: 0, week: 1, all: 1 } })
  expect(files.has('/repo/.symcc/lead-usage.json')).toBe(false)
})

test('100,000 calls over 60 days keep the file small; a log read twice or in two parts counts each call once', () => {
  const all = Array.from({ length: 100_000 }, (_, i) => ({ session: `s${i % 30}`, id: `m${i}`, atMs: now - 60 * DAY + Math.floor((i / 100_000) * 60 * DAY), tokens: { input: 1 } }))
  const text = addLeadCalls(null, all, now)!
  expect(text.length).toBeLessThan(100_000)
  expect(leadDayTotals(parseLeadUsage(text).days, {}).calls).toBe(100_000)
  expect(addLeadCalls(text, all, now)).toBe(null)
  const calls = [1, 2, 3, 4].map(i => ({ session: 'p', id: `c${i}`, atMs: YEST + i, tokens: { input: i } }))
  const a = addLeadCalls(null, calls.slice(0, 2), now)!
  const b = addLeadCalls(a, calls, now)!
  expect(leadDayTotals(parseLeadUsage(b).days, {}).calls).toBe(4)
})

test('a lead-usage.json the host cannot read is not overwritten', async () => {
  resetTodayTeam()
  S.root = '/repo'
  const { g, files } = world(() => [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }])
  files.set('/repo/.symcc/lead-usage.json', '{}')
  const read = g.host.fs.read
  g.host.fs.read = async (p: string) => (p.endsWith('lead-usage.json') ? Promise.reject(new Error('too big')) : read(p))
  await readTodayTeam(g.host, [], now)
  expect(files.get('/repo/.symcc/lead-usage.json')).toBe('{}')
})

test('T-1814: a cut-off lead-usage.json is kept byte for byte; the host usage is still given', async () => {
  S.root = '/repo'
  const { g, files } = world(() => [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }])
  const cut = '{"days":{"2026-12-01":{"calls":5'
  files.set('/repo/.symcc/lead-usage.json', cut)
  const r = await recordLeadUsage(g.host, { kind: 'all' }, now)
  expect(files.get('/repo/.symcc/lead-usage.json')).toBe(cut)
  expect(r.usage?.lead?.length).toBe(1)
  expect(r.file.days).toEqual({})
  // the next call still refuses, and saves again once the file is fixed
  await recordLeadUsage(g.host, { kind: 'all' }, now)
  expect(files.get('/repo/.symcc/lead-usage.json')).toBe(cut)
  files.set('/repo/.symcc/lead-usage.json', '{}')
  expect((await recordLeadUsage(g.host, { kind: 'all' }, now)).file.days[dayOf(YEST, 0)!]?.calls).toBe(1)
})

test('T-1814: board data newer than this symcc leaves lead-usage.json unchanged', async () => {
  S.root = '/repo'
  const { g, files } = world(() => [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }])
  files.set('/repo/.symcc/lead-usage.json', '{}')
  S.newerData = 99
  try {
    await recordLeadUsage(g.host, { kind: 'all' }, now)
  } finally {
    S.newerData = 0
  }
  expect(files.get('/repo/.symcc/lead-usage.json')).toBe('{}')
})

test('T-1814: a normal save goes through a temp file and leaves none behind', async () => {
  S.root = '/repo'
  const { g, files } = world(() => [{ session: 's', id: 'y', atMs: YEST, tokens: { input: 1000 } }])
  const writes: string[] = []
  const write = g.host.fs.write
  g.host.fs.write = async (p: string, t: string) => (writes.push(p), write(p, t))
  await recordLeadUsage(g.host, { kind: 'all' }, now)
  expect(writes.includes('/repo/.symcc/lead-usage.json')).toBe(false)
  expect([...files.keys()].filter(k => k.includes('lead-usage') && k !== '/repo/.symcc/lead-usage.json')).toEqual([])
  expect(parseLeadUsage(files.get('/repo/.symcc/lead-usage.json')!).days[dayOf(YEST, 0)!]?.calls).toBe(1)
})
