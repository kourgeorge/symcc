import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { parseCron, cronNext, cronWords, cronAfterRun } from '../engine/core/cron'
import { parseScout, everyText, onDemand, scoutText, scoutStateText, leadScoutText } from '../engine/board'
import { SCOUT_SOON_MS, nextRunFor, nextAfterRun } from '../engine/app/scouts'
import { inProject } from './project'
import { ran, readText, entry, pause } from './fakes'

const MIN = 60_000
const HOUR = 60 * MIN
/** local time: Wed 2 Dec 2026 at h:m (the cron runs in the machine's local time) */
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m, 0, 0).getTime()
const cron = (text: string) => parseCron(text)!
const WEEKDAYS = '0 9 * * 1-5'

test('cron: five fields, lists, ranges, steps and names; anything else is not a cron', () => {
  expect(parseCron('0 9 * * 1-5')).not.toBeNull()
  expect(parseCron('*/15 8-18 * jan,feb mon')).not.toBeNull()
  expect(parseCron('  0   9 * * 1-5 ')?.text).toBe('0 9 * * 1-5')
  for (const bad of ['', 'nonsense', '0 9 * *', '0 9 * * 1-5 *', '60 9 * * *', '0 24 * * *', '0 9 32 * *', '0 9 * 13 *', '0 9 * * 8', '5-1 * * * *', '*/0 * * * *', '0 9 * * foo'])
    expect(parseCron(bad), bad).toBeNull()
})

test('cron: the next time, in local time, skips the weekend', () => {
  // Fri 4 Dec 2026 10:00: the next weekday 9:00 is Mon 7 Dec
  expect(cronNext(cron(WEEKDAYS), at(4, 10))).toBe(at(7, 9))
  expect(cronNext(cron(WEEKDAYS), at(2, 8, 59))).toBe(at(2, 9))
  expect(cronNext(cron(WEEKDAYS), at(2, 9))).toBe(at(2, 9))
  expect(cronNext(cron('*/30 * * * *'), at(2, 9, 1))).toBe(at(2, 9, 30))
})

test('cron: a time the clocks skip runs right after the jump; a time they repeat runs once', () => {
  // the spring-forward and fall-back days of 2027 in the machine's zone, if it has them
  const hourAt = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTimezoneOffset()
  const days: Date[] = []
  for (let d = new Date(2027, 0, 1); d.getFullYear() === 2027; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d)
  const change = (forward: boolean) => days.find((d, i) => i > 0 && (forward ? hourAt(d) < hourAt(days[i - 1]!) : hourAt(d) > hourAt(days[i - 1]!)))
  const spring = change(true)
  const fall = change(false)
  if (spring) {
    // the hour that is skipped: the one built with new Date(y, m, d, h) that comes out as another hour
    const gapHour = [...Array(24).keys()].find(h => new Date(spring.getFullYear(), spring.getMonth(), spring.getDate(), h, 30).getHours() !== h)
    if (gapHour !== undefined) {
      const before = new Date(spring.getFullYear(), spring.getMonth(), spring.getDate() - 1, 12).getTime()
      const next = cronNext(cron(`30 ${gapHour} * * *`), before)!
      const got = new Date(next)
      expect(got.getDate()).toBe(spring.getDate())
      expect(got.getHours() > gapHour).toBe(true)
      expect(got.getHours() <= gapHour + 1).toBe(true)
      // the next run after it is the next day's, not a second one that day
      expect(new Date(cronNext(cron(`30 ${gapHour} * * *`), next + 1)!).getDate()).toBe(spring.getDate() + 1)
    }
  }
  if (fall) {
    const before = new Date(fall.getFullYear(), fall.getMonth(), fall.getDate() - 1, 12).getTime()
    for (const h of [0, 1, 2]) {
      const first = cronNext(cron(`30 ${h} * * *`), before)!
      expect(new Date(first).getDate()).toBe(fall.getDate())
      expect(new Date(cronNext(cron(`30 ${h} * * *`), first + 1)!).getDate()).toBe(new Date(fall.getFullYear(), fall.getMonth(), fall.getDate() + 1).getDate())
    }
  }
})

test('cron: words for it', () => {
  expect(cronWords(cron('0 9 * * 1-5'))).toBe('weekdays at 9:00')
  expect(cronWords(cron('30 6 * * *'))).toBe('every day at 6:30')
  expect(cronWords(cron('0 9 * * mon'))).toBe('Mondays at 9:00')
  expect(cronWords(cron('0 9 * * 6,0'))).toBe('weekends at 9:00')
  expect(cronWords(cron('*/15 * * * *'))).toBe('cron */15 * * * *')
  expect(everyText(0, WEEKDAYS)).toBe('weekdays at 9:00')
  expect(everyText(120, WEEKDAYS)).toBe('weekdays at 9:00, at most every 2 hours')
  expect(everyText(0, '0 9 1 * *')).toBe('cron 0 9 1 * *')
  expect(everyText(30)).toBe('every 30 min')
  expect(everyText(0)).toBe('on demand')
})

test('a scout file: cron alone, cron with every_minutes, every_minutes alone (as before)', () => {
  expect(parseScout('s', `---\ncron: ${WEEKDAYS}\n---\nLook.\n`)).toMatchObject({ every_minutes: 0, cron: WEEKDAYS })
  expect(parseScout('s', `---\ncron: ${WEEKDAYS}\nevery_minutes: 120\n---\nLook.\n`)).toMatchObject({ every_minutes: 120, cron: WEEKDAYS })
  expect(parseScout('s', '---\nevery_minutes: 30\n---\nLook.\n')).toEqual({ name: 's', every_minutes: 30, model: undefined, prompt: 'Look.' })
  expect(onDemand({ every_minutes: 0, cron: WEEKDAYS })).toBe(false)
  expect(onDemand({ every_minutes: 0 })).toBe(true)
})

test('a bad cron: only on demand, with a warning', () => {
  const s = parseScout('s', '---\ncron: every morning\nevery_minutes: 30\n---\nLook.\n')!
  expect(s.every_minutes).toBe(0)
  expect(s.cron).toBeUndefined()
  expect(s.bad_cron).toBe('every morning')
  expect(s.warning).toBe('cron "every morning" is not valid: runs only on demand until fixed')
  expect(onDemand(s)).toBe(true)
  expect(s.bad_cron_every).toBe(30)
  // editing the scout does not lose the written every_minutes
  expect(scoutText(null, { every_minutes: s.bad_cron_every!, cron: WEEKDAYS }, 'Look.')).toContain('every_minutes: 30')
})

test('scout text keeps, sets and removes the cron line', () => {
  const old = `---\nevery_minutes: 30\ncron: ${WEEKDAYS}\n---\nLook.\n`
  expect(scoutText(old, { every_minutes: 30 }, 'Look.')).toContain(`cron: ${WEEKDAYS}`)
  expect(scoutText(old, { every_minutes: 30, cron: '' }, 'Look.')).not.toContain('cron')
  expect(scoutText(old, { every_minutes: 30, cron: '0 6 * * *' }, 'Look.')).toContain('cron: 0 6 * * *')
  expect(scoutText(null, { every_minutes: 0, cron: WEEKDAYS }, 'Look.')).toContain(`cron: ${WEEKDAYS}`)
})

test('next run, cron only: the next cron time after the last run', () => {
  const s = { every_minutes: 0, cron: WEEKDAYS }
  expect(nextAfterRun(s, at(2, 9, 0))).toBe(at(3, 9))
  expect(nextAfterRun(s, at(4, 9, 0))).toBe(at(7, 9))
  expect(nextAfterRun(s, at(2, 7, 0))).toBe(at(2, 9))
})

test('next run, cron + every_minutes: inside the window, outside it, and a run too recent', () => {
  const hourly = '0 9-17 * * 1-5'
  const s = { every_minutes: 120, cron: hourly }
  // inside the window: last ran 9:00, 2 hours later is 11:00, a cron time
  expect(nextAfterRun(s, at(2, 9))).toBe(at(2, 11))
  // too recent: it ran at 10:30, so 10:00 and 11:00 are cron times but 11:00 is not 2 hours after: 12:30 -> next cron time is 13:00
  expect(nextAfterRun(s, at(2, 10, 30))).toBe(at(2, 13))
  // outside the window: it ran at 16:00, 2 hours later is 18:00 (past the window), so the next cron time is tomorrow 9:00
  expect(nextAfterRun(s, at(2, 16))).toBe(at(3, 9))
  // Friday evening: the weekend is skipped
  expect(nextAfterRun(s, at(4, 17))).toBe(at(7, 9))
  expect(cronAfterRun(cron(hourly), 120, at(2, 9))).toBe(at(2, 11))
})

test('cron + every_minutes equal to the cron period: a start a few seconds late does not skip a slot', () => {
  const late = 2_000
  expect(nextAfterRun({ every_minutes: 60, cron: '0 * * * *' }, at(2, 9) + late)).toBe(at(2, 10))
  expect(nextAfterRun({ every_minutes: 1440, cron: WEEKDAYS }, at(1, 9) + late)).toBe(at(2, 9))
  expect(nextAfterRun({ every_minutes: 1440, cron: WEEKDAYS }, at(2, 9) + late)).toBe(at(3, 9))
  expect(cronAfterRun(cron('0 * * * *'), 60, at(2, 9) + late)).toBe(at(2, 10))
})

test('a cron that never happens is a bad cron: only on demand, with a warning', () => {
  for (const never of ['0 0 31 2 *', '0 0 30 2 *']) {
    expect(parseCron(never), never).toBeNull()
    const s = parseScout('s', `---\ncron: ${never}\n---\nLook.\n`)!
    expect(s.cron).toBeUndefined()
    expect(s.bad_cron).toBe(never)
    expect(s.warning).toBe(`cron "${never}" never happens (no such date): runs only on demand until fixed`)
    expect(onDemand(s)).toBe(true)
  }
  expect(parseCron('0 0 29 2 *')).not.toBeNull()
})

test('a restart: a cron time missed runs once, soon; a time still to come waits; a never-run scout waits for its cron time', () => {
  const s = { every_minutes: 0, cron: WEEKDAYS }
  let spread = 0
  const now = at(2, 14)
  const soon = () => now + SCOUT_SOON_MS + 30_000 * spread++
  // last ran Mon 9:00; Tue 9:00 and Wed 9:00 were missed: one run, soon (not one per slot)
  expect(nextRunFor(s, new Date(at(2, 9) - 2 * 24 * HOUR).toISOString(), soon, now)).toBe(now + SCOUT_SOON_MS)
  expect(nextRunFor(s, new Date(at(2, 9, 0)).toISOString(), soon, now)).toBe(at(3, 9))
  expect(nextRunFor(s, null, soon, now)).toBe(at(3, 9))
  // the second overdue scout is spread out like any overdue scout
  expect(nextRunFor(s, new Date(at(1, 9)).toISOString(), soon, now)).toBe(now + SCOUT_SOON_MS + 30_000)
  // every_minutes alone: as before
  expect(nextRunFor({ every_minutes: 60 }, null, soon, now)).toBe(now + SCOUT_SOON_MS + 60_000)
})

test('the state and the lead text say cron times', () => {
  const now = at(2, 8)
  expect(scoutStateText({ every_minutes: 0, cron: WEEKDAYS, running: false, next_run: new Date(at(2, 9)).toISOString() }, now)).toBe('next in 1h 00m')
  const text = leadScoutText({ name: 'docs', every_minutes: 0, cron: WEEKDAYS, last_run: null, running: false, next_run: new Date(at(2, 9)).toISOString() } as never, now)
  expect(text).toContain('docs: weekdays at 9:00')
  expect(text).toContain('next run: in 1h')
})

// ---- through the plugin: the scouts tool, and a restart ----

function setup(on: On, files: Record<string, string | null>) {
  const views: { scouts?: { name: string; next_run?: string; cron?: string; every_minutes?: number; warning?: string }[] }[] = []
  const key = (p: string) => p.slice(p.indexOf('/.symcc/') >= 0 && p.includes('/scouts/') ? p.indexOf('/.symcc/') : p.lastIndexOf('/'))
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : /\/scouts$/.test(e.path) ? { value: true } : next(e)))
  on('fs.list', (_, e, next) => (e.path.endsWith('/.symcc/scouts') ? { value: Object.keys(files).filter(f => f.startsWith('/.symcc/scouts/') && files[f] !== null).map(f => entry(f.slice('/.symcc/scouts/'.length))) } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => {
    if (e.path.includes('/.symcc/scouts/')) files[key(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('state.set', (_, e, next) => {
    if (e.key === 'view') views.push(JSON.parse(JSON.stringify((e as { value?: { value?: unknown } }).value?.value ?? (e as { value?: unknown }).value)))
    return next(e)
  })
  on('ui.status', () => ({ value: undefined }))
  on('process.run', () => ({ value: ran() }))
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return { views }
}

const call = async ($: { tool: { call(a: never): Promise<unknown> } }, args: Record<string, unknown>) => {
  const r = (await $.tool.call({ tool: 'mcp__symcc__scouts', ...args } as never)) as { result?: string } | string
  return String(typeof r === 'string' ? r : r?.result ?? '')
}
const base = (): Record<string, string | null> => ({ '/.symcc/scouts/bugs.md': '---\nevery_minutes: 30\n---\nLook for crashes.\n', '/scouts.json': null, '/board.json': JSON.stringify({ tasks: [] }), '/board.lock': null })

test('the scouts tool adds a scout with a cron, lists it in words, edits it and clears it with ""', async ($, on) => {
  const files = base()
  const { views } = setup(on, files)
  expect(await call($, { action: 'add', name: 'morning', cron: WEEKDAYS, prompt: 'Look.' })).toContain('runs weekdays at 9:00')
  expect(parseScout('morning', files['/.symcc/scouts/morning.md']!)).toMatchObject({ every_minutes: 0, cron: WEEKDAYS })
  expect(await call($, {})).toContain('morning: weekdays at 9:00')
  const shown = views[views.length - 1]!.scouts!.find(s => s.name === 'morning')!
  expect(shown.cron).toBe(WEEKDAYS)
  expect(Date.parse(shown.next_run ?? '')).toBe(cronNext(cron(WEEKDAYS), Date.now())!)
  // with every_minutes as the gap
  expect(await call($, { action: 'edit', name: 'morning', every_minutes: 120 })).toContain('weekdays at 9:00, at most every 2 hours')
  expect(parseScout('morning', files['/.symcc/scouts/morning.md']!)).toMatchObject({ every_minutes: 120, cron: WEEKDAYS })
  // a bad cron is refused and nothing changes
  expect(await call($, { action: 'edit', name: 'morning', cron: 'every morning' })).toContain('cron must be 5 fields')
  expect(await call($, { action: 'edit', name: 'morning', cron: 'soon' })).toContain('cron must be 5 fields')
  const never = await call($, { action: 'edit', name: 'morning', cron: '0 0 31 2 *' })
  expect(never).toContain('cron 0 0 31 2 * never happens (no such date)')
  expect(never).not.toContain('5 fields')
  expect(parseScout('morning', files['/.symcc/scouts/morning.md']!)).toMatchObject({ cron: WEEKDAYS })
  // "" removes it
  expect(await call($, { action: 'edit', name: 'morning', cron: '' })).toContain('runs every 2 hours')
  expect(files['/.symcc/scouts/morning.md']).not.toContain('cron')
  expect(parseScout('morning', files['/.symcc/scouts/morning.md']!)).toMatchObject({ every_minutes: 120 })
  // an every_minutes-only scout is unchanged
  expect(await call($, { action: 'edit', name: 'bugs', prompt: 'Look for hangs.' })).toContain('runs every 30 min')
})

test('a bad cron in a file: the scout runs on demand with a warning on the board', async ($, on) => {
  const files = { ...base(), '/.symcc/scouts/bad.md': '---\ncron: soon\n---\nLook.\n' }
  const { views } = setup(on, files)
  expect(await call($, { action: 'list', name: 'bad' })).toContain('bad: on demand')
  expect(await call($, { action: 'list', name: 'bad' })).toContain('cron "soon" is not valid')
  await call($, { action: 'edit', name: 'bugs', prompt: 'Look.' })
  const s = views[views.length - 1]!.scouts!.find(x => x.name === 'bad')!
  expect(s.warning).toContain('cron "soon" is not valid')
  expect(s.next_run).toBeUndefined()
})

test('a bad cron in a file: fixing the cron keeps the file\'s every_minutes', async ($, on) => {
  const files = { ...base(), '/.symcc/scouts/typo.md': '---\ncron: soon\nevery_minutes: 30\n---\nLook.\n' }
  setup(on, files)
  expect(await call($, { action: 'edit', name: 'typo', cron: WEEKDAYS })).toContain('weekdays at 9:00, at most every 30 min')
  expect(parseScout('typo', files['/.symcc/scouts/typo.md']!)).toMatchObject({ every_minutes: 30, cron: WEEKDAYS })
  files['/.symcc/scouts/typo.md'] = '---\ncron: soon\nevery_minutes: 30\n---\nLook.\n'
  await call($, { action: 'edit', name: 'typo', prompt: 'Look again.' })
  expect(files['/.symcc/scouts/typo.md']).toContain('every_minutes: 30')
})

test('after a restart a cron scout that missed its time runs once, soon', async ($, on) => {
  const start = Date.now()
  const last = new Date(start - 3 * 24 * HOUR).toISOString()
  const files = {
    ...base(),
    '/.symcc/scouts/daily.md': '---\ncron: 0 9 * * *\n---\nLook.\n',
    '/.symcc/scouts/daily.runs.json': JSON.stringify({ runs: [{ started: last, ended: last, outcome: 'nothing', findings: 0 }] }),
  }
  const { views } = setup(on, files)
  await call($, { action: 'edit', name: 'bugs', prompt: 'Look.' })
  await pause(5)
  const next = Date.parse(views[views.length - 1]!.scouts!.find(s => s.name === 'daily')!.next_run ?? '')
  expect(next - start).toBeGreaterThanOrEqual(SCOUT_SOON_MS)
  expect(next - Date.now()).toBeLessThanOrEqual(SCOUT_SOON_MS + 30_000 * 2)
})
