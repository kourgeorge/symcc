// T-1281: the Live tab's ▍Today range: today, yesterday, 7 days, all. core/live-today.ts works the figures out
// (liveToday, todayMore, todayHeading, nextRange); the terminal's r key changes the range (OpenCode's are in
// src/hosts/opencode/tests). A fixed board: tasks merged today, yesterday, 3 days ago and 20 days ago, and an archive.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { segText, type LiveSeg } from '../engine/core/live-seg'
import { TODAY_RANGES, liveToday, liveTodayLines, liveTodayRows, nextRange, todayHeading, todayMore, type TodayRange } from '../engine/core/live-today'
import { PANE, T0, seedBoard } from './board-fixture'
import { ARCHIVED, rangeTasks, todayTeamOf } from './live-today-fixture'
import { dayOf, localOffset } from '../engine/core/days'
import { mdLink, vsHref } from '../hosts/claude/ui/vscode'

const TASKS = rangeTasks(T0) as never[]
const TEAM = todayTeamOf(T0, 0)
const texts = (xs: LiveSeg[][]) => xs.map(segText)
const M = 1_000_000

test('T-1281: the key cycles today, yesterday, 7 days, all, and back to today', () => {
  let r: TodayRange = 'today'
  const seen: TodayRange[] = []
  for (let i = 0; i < 5; i++) seen.push((r = nextRange(r)))
  expect(seen).toEqual(['yesterday', 'week', 'all', 'today', 'yesterday'])
  expect(TODAY_RANGES.map(x => x.label)).toEqual(['today', 'yesterday', '7 days', 'all'])
})

test('T-1281: each range counts its own days: today, yesterday, the 7 days before today, all with the archive', () => {
  const fig = (range: TodayRange) => {
    const d = liveToday(TASKS, T0, 0, range, ARCHIVED)
    const m = todayMore(TASKS, TEAM, T0, 0, range, ARCHIVED)
    return { merged: d.merged, tokens: d.tokens, workMin: m.workMs / 60_000, who: m.who.map(w => `${w.who} ${w.tokens / M}`), median: m.perTask }
  }
  const median = { tokens: 2 * M, workMs: 15 * 60_000, mergeMs: 30 * 60_000 }
  // today keeps the lead's and scouts' figures; the others have only the tries' (the team is kept for today only)
  expect(fig('today')).toEqual({ merged: 3, tokens: 6 * M, workMin: 60 + 30, who: ['lead 1', 'workers 5.7', 'checkers 0.3', 'scouts 3'], median })
  const one = { merged: 3, tokens: 6 * M, workMin: 60, who: ['workers 5.7', 'checkers 0.3'], median }
  expect(fig('yesterday')).toEqual(one)
  // the 7 days before today: yesterday's and 3 days ago's, not 20 days ago's
  expect(fig('week')).toEqual({ ...one, merged: 6, tokens: 12 * M, workMin: 120, who: ['workers 11.4', 'checkers 0.6'] })
  // all: the 4 sets, plus the archive's 5 done tasks, 10M tokens and 60m
  expect(fig('all')).toEqual({ ...one, merged: 12 + 5, tokens: 24 * M + 10 * M, workMin: 240 + 60, who: ['workers 32.8', 'checkers 1.2'] })
  // the cost: today's is the session's; the others only when the tries or the archive report one
  expect(todayMore(TASKS, TEAM, T0, 0, 'today').usd).toBe(12.4)
  expect(todayMore(TASKS, TEAM, T0, 0, 'yesterday').usd).toBe(undefined)
  expect(todayMore(TASKS, TEAM, T0, 0, 'all', ARCHIVED).usd).toBe(7)
  // the hours: today and yesterday as before; 7 days and all add each hour of the day over their days (T-1295)
  expect(todayMore(TASKS, TEAM, T0, 0, 'today').hours.length).toBe(13)
  expect(todayMore(TASKS, TEAM, T0, 0, 'yesterday').hours.length).toBe(24)
  const sums = (range: TodayRange) => todayMore(TASKS, TEAM, T0, 0, range).hours.map(n => n / M)
  const week = sums('week')
  expect([week.length, week[8], week[10], week[11], week[12]]).toEqual([24, 4, 2, 6, 0])
  expect(todayMore(TASKS, TEAM, T0, 0, 'week').days).toBe(7)
  // all: four sets (today, yesterday, 3 and 20 days ago); 21 days from the first try to today
  const all = sums('all')
  expect([all[8], all[10], all[11], todayMore(TASKS, TEAM, T0, 0, 'all').days]).toEqual([8, 4, 12, 21])
})

test('T-1281: the lines of each range: today as before, the yesterday and last 7 days lines stay, no "(tries only)" note off today', () => {
  const lines = (range: TodayRange) => texts(liveTodayLines({ tasks: TASKS, today_team: TEAM, archived: ARCHIVED }, T0, 140, 0, range))
  const today = lines('today')
  expect(today).toEqual(texts(liveTodayLines({ tasks: TASKS, today_team: TEAM }, T0, 140, 0)))
  expect(today[0]).toBe('✓ 3 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 10M')
  const yesterday = lines('yesterday')
  expect(yesterday[0]).toBe('✓ 3 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 6M')
  expect(yesterday.some(l => l.includes('this session') || l.includes('(tries only)'))).toBe(false)
  expect(yesterday.some(l => l.includes('⏱ 1h 00m agent work'))).toBe(true)
  // yesterday's hours: the sparkline spans the whole day, with no dots for hours to come
  expect(yesterday.some(l => /00▕[▁▂▃▄▅▆▇█ ]+▏24$/.test(l))).toBe(true)
  expect(lines('week')[0]).toBe('✓ 6 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 12M')
  // T-1295: the by-hour line for 7 days and all: the busiest hour's sum and its average per day
  expect(lines('week').some(l => l.includes('busiest hour 11:00 · ⌀ 6M (857.1k/day)') && /⌀\/h 00▕[▁▂▃▄▅▆▇█ ]+▏24$/.test(l))).toBe(true)
  expect(lines('all').some(l => l.includes('busiest hour 11:00 · ⌀ 12M (571.4k/day)'))).toBe(true)
  // at 40, 64 and 100 columns the sparkline is still there for 7 days and all
  for (const w of [40, 64, 100]) for (const r of ['week', 'all'] as const) {
    const ls = texts(liveTodayLines({ tasks: TASKS, today_team: TEAM, archived: ARCHIVED }, T0, w, 0, r))
    expect([w, r, ls.some(l => /00▕[▁▂▃▄▅▆▇█ ]+▏24$/.test(l)), ls.every(l => l.length <= w)]).toEqual([w, r, true, true])
  }
  // the VS Code hours row says the same
  const hoursRow = (r: TodayRange) => liveTodayRows({ tasks: TASKS, today_team: TEAM, archived: ARCHIVED }, T0, 0, r).find(x => x.key === 'hours')!.segs.map(x => x.text).join('')
  expect(hoursRow('week').endsWith('busiest 11:00 · 6M (857.1k/day)')).toBe(true)
  expect(lines('all')[0]).toBe('✓ 17 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 34M')
  expect(lines('all').some(l => l.includes('≈ $7') && !l.includes('session'))).toBe(true)
  // the dim "yesterday:" and "last 7 days:" lines are in every range, as they are
  for (const r of ['today', 'yesterday', 'week', 'all'] as const) {
    expect([r, lines(r).some(l => l.startsWith('yesterday:   ✓ 3 merged')), lines(r).some(l => l.startsWith('last 7 days: ✓ 6 merged'))]).toEqual([r, true, true])
  }
  // the VS Code rows follow the range
  const rows = (range: TodayRange) => liveTodayRows({ tasks: TASKS, today_team: TEAM, archived: ARCHIVED }, T0, 0, range).find(r => r.key === 'results')!.segs.map(s => s.text).join('')
  expect([rows('today'), rows('week'), rows('all')]).toEqual(['✓ 3 merged · ↺ 0 sent back · ✗ 0 failed', '✓ 6 merged · ↺ 0 sent back · ✗ 0 failed', '✓ 17 merged · ↺ 0 sent back · ✗ 0 failed'])
})

test('T-1281: the heading names the range and shows the choices with the chosen one marked; too narrow, the heading alone', () => {
  const head = (range: TodayRange, w: number) => segText(todayHeading(range, w))
  expect(head('today', 70)).toMatch(/^─── ❯ TODAY ─+ today · yesterday · 7 days · all$/)
  expect(head('week', 70)).toMatch(/^─── ❯ LAST 7 DAYS ─+ today · yesterday · 7 days · all$/)
  expect(head('yesterday', 70)).toContain('❯ YESTERDAY')
  expect(head('all', 70)).toContain('❯ ALL ')
  expect([...head('week', 70)].length).toBe(70)
  expect(head('week', 40)).toMatch(/^─── ❯ LAST 7 DAYS ─+$/)
  // the chosen choice has its own tone and carries its range
  const segs = todayHeading('yesterday', 70).filter(s => s.range)
  expect(segs.map(s => [s.range, s.tone])).toEqual([['today', 'dim'], ['yesterday', 'now'], ['week', 'dim'], ['all', 'dim']])
})

const liveView = (tasks: unknown[], team: unknown, archived: unknown) => ({ shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', home_branch: 'main', test_sets: [{ name: 'always', commands: ['npm test'] }], driving: true, checker: true, max_parallel: 3, today_team: team, archived } })
type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const textOf = (n: unknown): string => (typeof n === 'string' ? n : !n || typeof n !== 'object' ? '' : ((n as Node).children ?? []).map(textOf).join(''))
const pageLines = (n: unknown): string[] => {
  const x = n as Node
  if (!x || typeof x !== 'object') return []
  if (x.type === 'Box') {
    if (x.props?.display === 'none') return []
    return x.props?.flexDirection === 'row' ? [textOf(x)] : (x.children ?? []).flatMap(pageLines)
  }
  return [textOf(x)]
}

test('T-1281: the terminal Live tab: r cycles the range (the heading and the figures follow)', async ($, on) => {
  const team = { ...TEAM, day: dayOf(T0, localOffset(T0)), hours: undefined }
  seedBoard(on, { view: liveView(TASKS, team, ARCHIVED) })
  on('ui.toast', () => ({ value: undefined }))
  const t = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 100 }, surface: 'terminal' })
  await t.press({ key: 'tab-live' })
  const shown = async () => {
    const all = pageLines(await t.drawn())
    const head = all.find(l => l.includes(' today · yesterday · 7 days · all'))
    return `${head?.split(' ─')[0]} ${all.find(l => /✓ \d+ merged {3}/.test(l))?.trim().split(' ').slice(0, 3).join(' ')}`
  }
  const seen: string[] = [(await shown()).split(' ✓')[0]!]
  for (let i = 0; i < 4; i++) {
    await t.press({ key: 'live-range' })
    seen.push(await shown())
  }
  // today's own count depends on the machine's time zone (its day); the others' do not
  expect(seen[0]).toBe('─── ❯ TODAY')
  expect(seen[1]).toBe('─── ❯ YESTERDAY ✓ 3 merged')
  expect(seen[2]).toBe('─── ❯ LAST 7 DAYS ✓ 6 merged')
  expect(seen[3]).toBe('─── ❯ ALL ✓ 17 merged')
  expect(seen[4]).toMatch(/^─── ❯ TODAY ✓ \d+ merged$/)
  // T-1310: each choice in the heading is a button: a press on "yesterday" shows yesterday's figures
  await t.press({ key: 'live-today-range:yesterday' })
  expect(await shown()).toBe('─── ❯ YESTERDAY ✓ 3 merged')
  await t.press({ key: 'live-today-range:all' })
  expect(await shown()).toBe('─── ❯ ALL ✓ 17 merged')
  await t.press({ key: 'live-today-range:today' })
  await t.press({ key: 'tab-tasks' })
  await t.unmount()

  // VS Code: the choices next to the heading are links; the chosen one is bold, a press on another picks it
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140 }, surface: 'vscode' })
  await ui.press({ key: 'tab-live' })
  const choices = async () => String((await ui.find({ key: 'live-today-range' }))?.props.text)
  expect(await choices()).toBe(`**today** · ${mdLink('yesterday', vsHref('do', 'today-range/yesterday'))} · ${mdLink('7 days', vsHref('do', 'today-range/week'))} · ${mdLink('all', vsHref('do', 'today-range/all'))}`)
  const results = async () => (await ui.find({ key: 'live-today-rows-results-value' }))?.text
  await ui.press({ key: 'live-today-range', link: { href: vsHref('do', 'today-range/week') } })
  expect(await results()).toBe('✓ 6 merged · ↺ 0 sent back · ✗ 0 failed')
  expect(String((await ui.find({ key: 'live-today-range' }))?.props.text)).toContain('**7 days**')
  await ui.press({ key: 'live-today-range', link: { href: vsHref('do', 'today-range/all') } })
  expect(await results()).toBe('✓ 17 merged · ↺ 0 sent back · ✗ 0 failed')
  await ui.press({ key: 'live-today-range', link: { href: vsHref('do', 'today-range/today') } })
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})
