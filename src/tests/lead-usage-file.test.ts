// T-1293: the lead's usage is saved per day in lead-usage.json; the Live tab's yesterday / last 7 days and the stats read it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { readTodayTeam, resetTodayTeam } from '../engine/app/lead'
import { statsText } from '../engine/app/tools'
import { recordLeadUsage } from '../engine/app/lead-usage-file'
import { S } from '../engine/app/state'
import { addLeadCalls, parseLeadUsage, leadDayTotals, leadSpanTotals, localPastSpans } from '../engine/core/lead-usage'
import { addScoutRun, parseScoutUsage, scoutSpanTotals, scoutTotals } from '../engine/core/scout-usage'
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

// T-1962: the Live tab's "Yesterday" and "7 days" count the lead and the scouts by local days, in any time zone
const HOUR = 3_600_000
/** Moments in zone `off` (minutes east of UTC): 00:30 and 23:30 of local days D-8 … D, each with its own token count. */
function zoneDays(off: number) {
  const sp = localPastSpans(now, off)
  const at: { ms: number; ago: number; n: number }[] = []
  for (let ago = 8; ago >= 0; ago--)
    for (const [i, h] of [0.5, 23.5].entries()) at.push({ ms: sp.dayStart - ago * DAY + h * HOUR, ago, n: 10 ** (8 - ago) * (i + 1) })
  const sum = (f: (ago: number) => boolean) => at.filter(x => f(x.ago)).reduce((s, x) => s + x.n, 0)
  return { sp, at, yesterday: sum(a => a === 1), week: sum(a => a >= 1 && a <= 7) }
}

for (const [off, zone] of [[120, '+02:00'], [-300, '−05:00']] as const)
  test(`T-1962: at ${zone}, "Yesterday" counts local D-1 and "7 days" 7 local days, for the lead and the scouts`, () => {
    const z = zoneDays(off)
    const lead = parseLeadUsage(addLeadCalls(null, z.at.map((x, i) => ({ session: 's', id: `c${i}`, atMs: x.ms, tokens: { input: x.n } })), now)!)
    expect(leadSpanTotals(lead, z.sp.yesterday)).toEqual({ calls: 2, tokens: { input: z.yesterday } })
    expect(leadSpanTotals(lead, z.sp.week)).toEqual({ calls: 14, tokens: { input: z.week } })
    let text: string | null = null
    for (const x of z.at) text = addScoutRun(text, x.ago % 2 ? 'a' : 'b', { endMs: x.ms, ms: x.n, tokens: { input: x.n } })
    const u = parseScoutUsage(text)
    expect(scoutSpanTotals(u, z.sp.yesterday)).toEqual({ runs: 2, tokens: { input: z.yesterday }, ms: z.yesterday })
    expect(scoutSpanTotals(u, z.sp.week)).toEqual({ runs: 14, tokens: { input: z.week }, ms: z.week })
    // the stats stay by UTC days; all time is every saved day
    expect(leadDayTotals(lead.days, {}).calls).toBe(18)
    expect(scoutTotals(u, {}).runs).toBe(18)
  })

test('T-1962: old files with no hours still load and count each UTC day once; new calls on top of them too', () => {
  const z = zoneDays(120)
  const calls = z.at.map((x, i) => ({ session: 's', id: `c${i}`, atMs: x.ms, tokens: { input: x.n } }))
  const lead0 = JSON.stringify({ ...JSON.parse(addLeadCalls(null, calls, now)!), hours: undefined }) + '\n'
  expect(lead0).not.toContain('hours')
  expect(addLeadCalls(lead0, calls, now)).toBe(null)
  let scouts: string | null = null
  for (const x of z.at) scouts = addScoutRun(scouts, 'a', { endMs: x.ms, ms: x.n, tokens: { input: x.n } })
  const o = JSON.parse(scouts!)
  delete o.usage.a.hours
  const scouts0 = JSON.stringify(o)
  // a newer call / run on top of the old file: hours for the new one only
  const late = { session: 's2', id: 'late', atMs: z.sp.dayStart - 2 * HOUR, tokens: { input: 7 } }
  const lead1 = addLeadCalls(lead0, [late], now)!
  const scouts1 = addScoutRun(scouts0, 'a', { endMs: late.atMs, ms: 7, tokens: { input: 7 } })
  // one-day spans over all the files' days add up to every saved figure exactly: nothing counted twice or lost
  const days = Array.from({ length: 12 }, (_, i) => ({ from: z.sp.dayStart - (10 - i) * DAY, to: z.sp.dayStart - (9 - i) * DAY }))
  for (const text of [lead0, lead1]) {
    const f = parseLeadUsage(text)
    const parts = days.map(s => leadSpanTotals(f, s))
    expect(parts.reduce((s, p) => s + p.calls, 0)).toBe(leadDayTotals(f.days, {}).calls)
    expect(parts.reduce((s, p) => s + (p.tokens.input ?? 0), 0)).toBe(leadDayTotals(f.days, {}).tokens.input)
  }
  for (const text of [scouts0, scouts1]) {
    const u = parseScoutUsage(text)
    const parts = days.map(s => scoutSpanTotals(u, s))
    expect(parts.reduce((s, p) => s + p.runs, 0)).toBe(scoutTotals(u, {}).runs)
    expect(parts.reduce((s, p) => s + p.ms, 0)).toBe(scoutTotals(u, {}).ms)
  }
  // an old file's "Yesterday" is the one UTC day starting inside it (not both edge days), "7 days" seven of them
  const f0 = parseLeadUsage(lead0)
  const utc = (ago: number) => f0.days[dayOf(z.sp.dayStart - ago * DAY + 12 * HOUR, 0)]?.tokens.input ?? 0
  expect(leadSpanTotals(f0, z.sp.yesterday).tokens.input).toBe(utc(1))
  expect(leadSpanTotals(f0, z.sp.week).tokens.input).toBe([1, 2, 3, 4, 5, 6, 7].reduce((s, a) => s + utc(a), 0))
  const u0 = parseScoutUsage(scouts0)
  expect(scoutSpanTotals(u0, z.sp.yesterday).ms).toBe(u0.a!.days[dayOf(z.sp.dayStart - DAY + 12 * HOUR, 0)]!.ms)
  // the mixed file counts the new call in its local day
  expect(leadSpanTotals(parseLeadUsage(lead1), z.sp.yesterday).tokens.input).toBe(utc(1) + 7)
})

// T-1981: in +05:30 / +05:45 local midnight falls inside a UTC hour; 15-minute slots keep each call on its own local day
for (const [off, zone, mins] of [[330, '+05:30', 15], [345, '+05:45', 10]] as const)
  test(`T-1981: at ${zone}, a call / scout run at local 00:${mins} counts in today, one at 23:50 the day before in Yesterday`, () => {
    const day = localPastSpans(now, off).dayStart
    const noon = day + 12 * HOUR
    const sp = localPastSpans(noon, off)
    const today = { from: sp.dayStart, to: sp.dayStart + DAY }
    const early = sp.dayStart + mins * 60_000
    const late = sp.dayStart - 10 * 60_000
    const lead = parseLeadUsage(addLeadCalls(null, [{ session: 's', id: 'a', atMs: early, tokens: { input: 1 } }, { session: 's', id: 'b', atMs: late, tokens: { input: 10 } }], noon)!)
    expect(leadSpanTotals(lead, today)).toEqual({ calls: 1, tokens: { input: 1 } })
    expect(leadSpanTotals(lead, sp.yesterday)).toEqual({ calls: 1, tokens: { input: 10 } })
    let text: string | null = addScoutRun(null, 'a', { endMs: early, ms: 1, tokens: { input: 1 } })
    text = addScoutRun(text, 'a', { endMs: late, ms: 10, tokens: { input: 10 } })
    const u = parseScoutUsage(text)
    expect(scoutSpanTotals(u, today)).toEqual({ runs: 1, tokens: { input: 1 }, ms: 1 })
    expect(scoutSpanTotals(u, sp.yesterday)).toEqual({ runs: 1, tokens: { input: 10 }, ms: 10 })
    expect(Object.keys(u.a!.hours!).every(k => /T\d{2}:(00|15|30|45)$/.test(k))).toBe(true)
  })

test('T-1981: a file with old whole-hour keys gives the same totals as before, and new calls / runs add on top once', () => {
  const off = 330
  const noon = localPastSpans(now, off).dayStart + 12 * HOUR
  const sp = localPastSpans(noon, off)
  // UTC day d: local midnight of today is 18:30 UTC of the day before
  const d = dayOf(sp.dayStart - 12 * HOUR, 0)!
  // hour 18 starts at local 23:30 (Yesterday), hour 20 at local 01:30 (today); the rest of d by the day's start (Yesterday)
  const oldLead = JSON.stringify({ days: { [d]: { calls: 6, tokens: { input: 111 } } }, sessions: { s: { lo: 0, hi: 1 } }, hours: { [`${d}T18`]: { calls: 1, tokens: { input: 10 } }, [`${d}T20`]: { calls: 2, tokens: { input: 100 } } } }) + '\n'
  const today = { from: sp.dayStart, to: sp.dayStart + DAY }
  const f = parseLeadUsage(oldLead)
  expect(Object.keys(f.hours!).sort()).toEqual([`${d}T18`, `${d}T20`])
  expect(leadSpanTotals(f, sp.yesterday)).toEqual({ calls: 4, tokens: { input: 11 } })
  expect(leadSpanTotals(f, today)).toEqual({ calls: 2, tokens: { input: 100 } })
  const scoutsOld = JSON.stringify({ scouts: {}, usage: { a: { runs: 6, tokens: { input: 111 }, ms: 111, days: { [d]: { runs: 6, tokens: { input: 111 }, ms: 111 } }, hours: { [`${d}T18`]: { runs: 1, tokens: { input: 10 }, ms: 10 }, [`${d}T20`]: { runs: 2, tokens: { input: 100 }, ms: 100 } } } } })
  const u = parseScoutUsage(scoutsOld)
  expect(scoutSpanTotals(u, sp.yesterday)).toEqual({ runs: 4, tokens: { input: 11 }, ms: 11 })
  expect(scoutSpanTotals(u, today)).toEqual({ runs: 2, tokens: { input: 100 }, ms: 100 })
  // a new call / run at local 00:15 today, inside old hour 18 of d: saved in its own slot, counted in today only
  const at = sp.dayStart + 15 * 60_000
  const lead1 = addLeadCalls(oldLead, [{ session: 's2', id: 'n', atMs: at, tokens: { input: 1000 } }], noon)!
  expect(addLeadCalls(lead1, [{ session: 's2', id: 'n', atMs: at, tokens: { input: 1000 } }], noon)).toBe(null)
  const f1 = parseLeadUsage(lead1)
  expect(leadSpanTotals(f1, sp.yesterday)).toEqual({ calls: 4, tokens: { input: 11 } })
  expect(leadSpanTotals(f1, today)).toEqual({ calls: 3, tokens: { input: 1100 } })
  const u1 = parseScoutUsage(addScoutRun(scoutsOld, 'a', { endMs: at, ms: 1000, tokens: { input: 1000 } }))
  expect(scoutSpanTotals(u1, sp.yesterday)).toEqual({ runs: 4, tokens: { input: 11 }, ms: 11 })
  expect(scoutSpanTotals(u1, today)).toEqual({ runs: 3, tokens: { input: 1100 }, ms: 1100 })
})
