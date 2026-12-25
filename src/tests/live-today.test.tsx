// T-769: the Live tab's ▍Today in 3 lines: today's figures; the medians per merged task, the agent work time and the
// cost (only when known); a stacked bar of who spent the tokens with their shares, and the tokens per hour.
// core/live.ts works it out (todayMore, todayMoreLines, liveTodayLines), app/lead.ts reads the lead's, scouts' and cost
// figures (readTodayTeam), and the terminal and VS Code Live tabs draw it (OpenCode's: src/hosts/opencode/tests).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { liveLegend } from '../engine/core/live'
import { LIVE_INDENT, LIVE_TONE, liveInner, segText, type LiveSeg } from '../engine/core/live-seg'
import { liveTodayLines, liveTodayRows, sparkSegs, squeezeHours, todayBar, todayMore, todayMoreLines, type TodayTeam } from '../engine/core/live-today'
import { textWidth } from '../engine/core/width'
import { dayOf, localOffset } from '../engine/core/days'
import { publish, readTodayTeam, resetTodayTeam, todayTeam } from '../engine/app/lead'
import { S } from '../engine/app/state'
import { viewTask } from '../engine/core/board-parts'
import { emptyBoard } from '../engine/core/board-file'
import { scoutRunsFile } from '../engine/core/scouts'
import { fakeHost, memoryFs } from './fake-host'
import { inToday, todayAt } from './day-clock'
import { PANE, T0, seedBoard } from './board-fixture'
import { TODAY_LINE_3, todayTasks, todayTeamOf } from './live-today-fixture'
import { oldTimelineFacts } from '../engine/core/old-data'
import { fmtTokens } from '../engine/core/runs'

// T0 is 12:00 UTC: every time of the fixture is within today (UTC)
const TASKS = todayTasks(T0)
const TEAM: TodayTeam = todayTeamOf(T0, 0, { 11: 1_000_000 })
const texts = (xs: LiveSeg[][]) => xs.map(segText)

test('T-769: todayMore: the medians per merged task, the agent work time, who spent the tokens and the tokens per hour', () => {
  const m = todayMore(TASKS as never[], TEAM, T0, 0)
  expect(m.perTask).toEqual({ tokens: 2_000_000, workMs: 15 * 60_000, mergeMs: 30 * 60_000 })
  // the tries' 45m plus the scouts' 30m
  expect(m.workMs).toBe(90 * 60_000)
  expect(m.usd).toBe(12.4)
  // the workers' part is the tries' tokens without the checkers'
  expect(m.who).toEqual([{ who: 'lead', tokens: 1_000_000 }, { who: 'workers', tokens: 5_700_000 }, { who: 'checkers', tokens: 300_000 }, { who: 'scouts', tokens: 3_000_000 }])
  // each try's tokens at its end hour, plus the lead's and scouts' hours: 00 to now (12)
  expect(m.hours).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 2_000_000, 0, 1_000_000, 4_000_000, 0])
  // figures of another day are not shown; no team: no cost, no lead or scouts (no guessing)
  const old = todayMore(TASKS as never[], { ...TEAM, day: '2001-01-01' }, T0, 0)
  expect([old.usd, old.who.map(w => w.who)]).toEqual([undefined, ['workers', 'checkers']])
  expect(todayMore(TASKS as never[], undefined, T0, 0).usd).toBe(undefined)
})

test('T-769: ▍Today in 4 lines at a wide panel: the figures, the per-task medians with work time and cost, the stacked bar with shares and the hour sparkline', () => {
  const lines = liveTodayLines({ tasks: TASKS as never[], today_team: TEAM }, T0, 140, 0)
  expect(texts(lines)).toEqual([
    '✓ 3 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 10M',
    '⌀ ████████████████ lead 10% · workers 57% · checkers 3% · scouts 30%',
    TODAY_LINE_3,
    '⏱ 1h 30m agent work · ≈ $12 this session   busiest hour 11:00 · ⌀ 4M   ⌀/h 00▕▁▁▁▁▁▁▁▁▄▁▂█▁···········▏24',
  ])
  // T-809: the bar is not directly above the sparkline; the sparkline and its labels end line 4
  expect(/[▁▂▃▄▅▆▇]/.test(texts(lines)[1]!)).toBe(false)
  expect(/[▁▂▃▄▅▆▇]/.test(texts(lines)[2]!)).toBe(false)
  expect(/ 00▕[▁▂▃▄▅▆▇█]+·{11}▏24$/.test(texts(lines)[3]!)).toBe(true)
  // the bar's parts and the shares in their board colors
  const bar = lines[1]!.filter(s => /^█+$/.test(s.text))
  expect(bar.map(s => [s.text[0], LIVE_TONE[s.tone]])).toEqual([['█', 'success'], ['█', 'ide'], ['█', 'autoAccept'], ['█', 'suggestion']])
  expect(lines[1]!.find(s => s.text === 'checkers 3%')?.tone).toBe('checkers')
  // the hour labels dim
  expect(lines[3]!.filter(s => ['⌀/h 00', '24'].includes(s.text.trim())).map(s => s.tone)).toEqual(['dim', 'dim'])
  // T-817: the current hour's bar (12, blank here: no tokens yet) is in the accent tone, the hours to come are dim dots
  expect(lines[3]!.filter(s => s.tone === 'now' || /^·+▏$/.test(s.text)).map(s => [s.text, s.tone])).toEqual([['▁', 'now'], ['···········▏', 'dim']])
  // no cost known: none shown
  const free = liveTodayLines({ tasks: TASKS as never[], today_team: { ...TEAM, usd: undefined } }, T0, 140, 0)
  expect(segText(free[3]!)).toBe('⏱ 1h 30m agent work   busiest hour 11:00 · ⌀ 4M   ⌀/h 00▕▁▁▁▁▁▁▁▁▄▁▂█▁···········▏24')
  // a part with few tokens still gets a cell
  expect(segText(todayBar([{ who: 'lead', tokens: 1 }, { who: 'workers', tokens: 999 }]))).toBe('█'.repeat(16))
})

test('T-809: on a narrower panel line 4 drops busiest, then the cost, then squeezes the sparkline (labels stay, at the end); line 3 drops from its end; never wider', () => {
  const m = todayMore(TASKS as never[], TEAM, T0, 0)
  for (let w = 140; w >= 8; w--) {
    const [two = [], three = [], four = []] = todayMoreLines(m, w)
    for (const l of [two, three, four]) expect([w, segText(l), textWidth(segText(l)) <= w]).toEqual([w, segText(l), true])
    const s4 = segText(four)
    // both hour labels and a sparkline end the line
    if (w >= 11) expect([w, s4, /⌀(?:\/h)? 00▕[▁▂▃▄▅▆▇█]+[·┊]*▏24$/.test(s4)]).toEqual([w, s4, true])
    expect([w, /[▁▂▃▄▅▆▇]/.test(segText(two)) || /[▁▂▃▄▅▆▇]/.test(segText(three))]).toEqual([w, false])
    expect([w, /^⌀ █+|^█+/.test(segText(two))]).toEqual([w, true])
    // busiest goes before the cost
    expect([w, s4.includes('busiest') && !s4.includes('≈ $')]).toEqual([w, false])
  }
  const t = (w: number) => segText(todayMoreLines(m, w)[2]!)
  expect(t(110)).toBe('⏱ 1h 30m agent work · ≈ $12 this session   busiest hour 11:00 · ⌀ 4M   ⌀/h 00▕▁▁▁▁▁▁▁▁▄▁▂█▁···········▏24')
  const full = t(110)
  expect(full).toBe('⏱ 1h 30m agent work · ≈ $12 this session   busiest hour 11:00 · ⌀ 4M   ⌀/h 00▕▁▁▁▁▁▁▁▁▄▁▂█▁···········▏24')
  // T-864: one column less and the busiest hour goes first, then the cost; the ⌀ label stays with the sparkline
  expect(t(textWidth(full) - 1)).toBe(full.replace('   busiest hour 11:00 · ⌀ 4M', ''))
  expect(t(70)).toBe('⏱ 1h 30m agent work   ⌀/h 00▕▁▁▁▁▁▁▁▁▄▁▂█▁···········▏24')
  expect(t(40)).toBe('⏱ 1h 30m agent work   ⌀ 00▕▁▁▄█▁···▏24')
  // the label is never dropped while the sparkline shows, at any width from 60 up
  for (let w = 140; w >= 60; w--) expect([w, /⌀(\/h)? 00▕/.test(t(w))]).toEqual([w, true])
  // the sparkline has borders; a zero past hour is a dim ▁, a future hour a dim ·, an hour with tokens its bar
  const four = todayMoreLines(m, 140)[2]!
  const spark = four.slice(four.findIndex(x => x.text.startsWith('▕')), -1).map((x): [string, string] => [x.text, x.tone])
  expect(spark).toEqual([['▕▁▁▁▁▁▁▁▁', 'dim'], ['▄', 'bar'], ['▁', 'dim'], ['▂█', 'bar'], ['▁', 'now'], ['···········▏', 'dim']])
  expect(segText(todayMoreLines(m, 40)[1]!)).toBe('median ⌀ 2M/task · 15m work')
  // a squeezed day: neighbouring hours merged, `per` hours to a cell (the last cell of the past is the current hour)
  expect(squeezeHours([1, 2, 3, 4, 5, 6], 3)).toEqual([6, 15])
  expect(squeezeHours([1, 2], 5)).toEqual([3])
  // at 07:30 and 23:30 the sparkline spans 00 to 24 whatever the width: dots after the current hour, none at 23
  for (const [h, now] of [[7, todayAt(7, 30)], [23, todayAt(23, 30)]] as const) {
    const day = todayMore(todayTasks(now) as never[], undefined, now, localOffset(now))
    expect(day.hours.length).toBe(h + 1)
    for (const w of [140, 60, 40, 30, 20, 12]) {
      const four = todayMoreLines({ ...day, workMs: 0, usd: undefined }, w).at(-1)!
      const text = segText(four)
      expect([w, textWidth(text) <= w, /(^| )⌀(\/h)? 00▕.+▏24$/.test(text)]).toEqual([w, true, true])
      expect([w, four.filter(x => x.tone === 'now').length]).toEqual([w, 1])
      // dim dots for the hours to come: none at 23:30
      expect([w, four.some(x => x.tone === 'dim' && /^[·┊]+▏?$/.test(x.text))]).toEqual([w, h === 7])
    }
    // wide: one cell an hour, 24 cells
    expect(segText(todayMoreLines({ ...day, workMs: 0, usd: undefined }, 140).at(-1)!).split('00').pop()!.length).toBe(24 + 2 + 2)
  }
  // all of ▍Today fits a tiny panel too
  for (const w of [30, 12, 4]) for (const l of liveTodayLines({ tasks: TASKS as never[], today_team: TEAM }, T0, w, 0)) expect([w, textWidth(segText(l)) <= w]).toEqual([w, true])
})

test('T-781: line 1 counts every send-back today, line 3 only the checker\'s; an empty day shows no more lines', () => {
  const at = new Date(T0 - 60_000).toISOString()
  const h = (kind: string, text: string) => ({ at, kind, text, ...oldTimelineFacts({ kind, text }) })
  const t = { id: 'T-1', status: 'todo', timeline: [h('checker-problems', 'try 1: checker found problems: x'), h('checker-problems', 'try 2: checker found problems: y'), h('failed', 'try 3: did it → tests failed: z')], runs: [] }
  const lines = texts(liveTodayLines({ tasks: [t] as never[], today_team: undefined }, T0, 140, 0))
  expect(lines[0]).toContain('↺ 3 sent back')
  expect(lines.at(-1)).toBe('⌕ 2 sent back by the checker')
  expect(texts(liveTodayLines({ tasks: [], today_team: undefined }, T0, 140, 0)).length).toBe(1)
})

test('T-781: a done task keeps its tests-failed and checker send-backs on the slim board view (OpenCode)', () => {
  const at = new Date(T0 - 60_000).toISOString()
  const h = (kind: string, text: string) => ({ at, kind, text, ...oldTimelineFacts({ kind, text }) })
  const t = { id: 'T-1', status: 'done' as const, timeline: [h('failed', 'try 1: did it → tests failed: z'), h('checker-problems', 'try 2: checker found problems: y'), h('failed', 'try 3: did it → the worker made no change'), h('merged', 'try 4: did it → merged')], runs: [] }
  const top = (x: unknown) => texts(liveTodayLines({ tasks: [x] as never[], today_team: undefined }, T0, 140, 0))[0]
  expect(top(t)).toContain('↺ 2 sent back')
  expect(top(viewTask(t))).toContain('↺ 2 sent back')
})

test('T-769: line 3 keeps the parts that fit its own width, whatever line 2 had to drop', () => {
  const M = 60_000
  const example = { perTask: { tokens: 2_800_000, workMs: 9 * M, mergeMs: 23 * M }, workMs: (13 * 60 + 6) * M, usd: 64, who: [{ who: 'lead' as const, tokens: 3 }, { who: 'workers' as const, tokens: 84 }, { who: 'checkers' as const, tokens: 8 }, { who: 'scouts' as const, tokens: 5 }], hours: [1, 2, 3, 5, 7, 6, 5, 3, 5, 7, 8, 6, 3], firstHour: 8 }
  for (let w = 66; w <= 70; w++) {
    const three = segText(todayMoreLines(example, w)[0] ?? [])
    expect([w, three.includes('lead 3% · workers 84% · checkers 8% · scouts 5%'), textWidth(three) <= w]).toEqual([w, true, true])
  }
  const solo = { ...example, who: [{ who: 'workers' as const, tokens: 10 }], hours: [10] }
  expect(todayMoreLines(solo, 40).map(segText)).toEqual(['⌀ ████████████████ workers 100%', 'median ⌀ 2.8M/task · 9m work', '⏱ 13h 06m agent work   ⌀ 00▕█···┊···▏24'])
})

// T-792: the host for readTodayTeam at `now`: a scout run and a lead answer inside today (placed between local midnight
// and now, so they never land on yesterday just after midnight), one of each 3 days ago, and a session cost
function todayTeamHost(now: number) {
  const started = inToday(now, 0.2)
  const ended = inToday(now, 0.6)
  const files = new Map([[`/repo/${scoutRunsFile('bugs', 'symcc')}`, JSON.stringify({ runs: [{ started: new Date(started).toISOString(), ended: new Date(ended).toISOString(), outcome: 'found', findings: 1, tokens: { input: 400_000 } }, { started: null, ended: new Date(now - 3 * 86_400_000).toISOString(), outcome: 'found', findings: 1, tokens: { input: 9 } }] })]])
  const g = fakeHost({
    fs: memoryFs(files),
    lead: { send: async () => undefined, usage: async () => ({ lead: [{ session: 's', id: 'a', atMs: inToday(now, 0.9), tokens: { input: 70_000 } }, { session: 's', id: 'b', atMs: now - 3 * 86_400_000, tokens: { input: 5 } }] }) },
    session: { id: async () => 'me', repo: async () => null, root: async () => '/', usage: async () => ({ cost: { usd: 3.5 } }) },
  })
  return { g, scoutMs: ended - started }
}

test('T-769: readTodayTeam reads the lead\'s tokens today, the scouts\' runs of today and the session\'s cost; publish puts them in the view', async () => {
  resetTodayTeam()
  S.root = '/repo'
  // T-792: a clock pinned to today's noon, not the real one (which may be just past midnight)
  const now = todayAt(12)
  const { g, scoutMs } = todayTeamHost(now)
  const t = await readTodayTeam(g.host, ['bugs'], now)
  expect([t?.day, t?.lead, t?.scouts, t?.scout_ms, t?.usd]).toEqual([dayOf(now, localOffset(now)), 70_000, 400_000, scoutMs, 3.5])
  expect(t?.hours?.reduce((s, n) => s + n, 0)).toBe(470_000)
  // no lead usage, no scouts, no cost: nothing (no guessing)
  expect(await readTodayTeam(fakeHost().host, [], now)).toBe(undefined)
  // publish puts the last read in the view; the read itself runs in the background
  await todayTeam(g.host, ['bugs'], now).done
  await publish(g.host, emptyBoard())
  expect((g.panel.view() as unknown as { today_team?: TodayTeam }).today_team?.lead).toBe(70_000)
  resetTodayTeam()
})

test('T-792: readTodayTeam finds today\'s lead, scout and hour figures just after midnight (00:05) and just before it (23:55)', async () => {
  S.root = '/repo'
  for (const [h, m] of [[0, 5], [23, 55]] as const) {
    const now = todayAt(h, m)
    const { g, scoutMs } = todayTeamHost(now)
    const t = await readTodayTeam(g.host, ['bugs'], now)
    const at = `${h}:${m}`
    expect([at, t?.day, t?.lead, t?.scouts, t?.scout_ms, t?.usd]).toEqual([at, dayOf(now, localOffset(now)), 70_000, 400_000, scoutMs, 3.5])
    expect([at, t?.hours?.reduce((s, n) => s + n, 0)]).toEqual([at, 470_000])
  }
})

test('T-1929: with no scouts loaded (a window that doesn\'t drive), today\'s scout tokens come from the runs files in the scouts folder; the Tokens row then has a scouts share and no "(tries only)"', async () => {
  resetTodayTeam()
  S.root = '/repo'
  const now = todayAt(12)
  const ended = inToday(now, 0.6)
  const files = new Map([[`/repo/${scoutRunsFile('bugs', 'symcc')}`, JSON.stringify({ runs: [{ started: new Date(inToday(now, 0.2)).toISOString(), ended: new Date(ended).toISOString(), outcome: 'found', findings: 1, tokens: { input: 400_000 } }] })]])
  const dir = `/repo/${S.N.scouts}`
  const fs = { ...memoryFs(files), list: async (d: string) => (d === dir ? [{ name: 'bugs.runs.json', kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false }] : []) }
  // a host that can't tell the lead's tokens (as Cursor's): only the scouts make the team known
  const g = fakeHost({ fs, features: { leadUsage: false } })
  const t = await readTodayTeam(g.host, [], now)
  expect([t?.scouts, t?.hours?.reduce((s, n) => s + n, 0), (t?.scout_ms ?? 0) > 0]).toEqual([400_000, 400_000, true])
  // todayTeam (what publish and status use, with scoutState's names) reads them the same way
  await todayTeam(g.host, [], now).done
  const team = todayTeam(g.host, [], now).team
  expect(team?.scouts).toBe(400_000)
  const tok = liveTodayRows({ tasks: TASKS as never[], today_team: team }, now, localOffset(now)).find(r => r.key === 'tokens')!
  expect(segText(tok.segs)).toContain('scouts ')
  expect(segText(tok.segs)).not.toContain('tries only')
  resetTodayTeam()
})

test('T-769: publish itself reads ▍Today\'s team figures on a host with no panel (OpenCode draws ▍Today from the published view)', async () => {
  resetTodayTeam()
  S.root = '/repo'
  // publish reads at the real clock, so the lead's answer goes between local midnight and now (never yesterday)
  const now = Date.now()
  const g = fakeHost({
    features: { panel: false, band: false, leadUsage: true },
    lead: { send: async () => undefined, usage: async () => ({ lead: [{ session: 's', id: 'a', atMs: inToday(now, 0.5), tokens: { input: 70_000 } }] }) },
    session: { id: async () => 'me', repo: async () => null, root: async () => '/', usage: async () => ({ cost: { usd: 3.5 } }) },
  })
  await publish(g.host, emptyBoard())
  // the read runs in the background and then updates the view
  for (let i = 0; i < 500 && !(g.panel.view() as unknown as { today_team?: TodayTeam }).today_team; i++) await Promise.resolve()
  const t = (g.panel.view() as unknown as { today_team?: TodayTeam }).today_team
  expect([t?.lead, t?.usd]).toEqual([70_000, 3.5])
  resetTodayTeam()
})

const liveView = (tasks: unknown[], team?: TodayTeam) => ({ shape: 'view-1', value: { tasks, working: [], scouts: [], mode: 'auto', home_branch: 'main', test_sets: [{ name: 'always', commands: ['npm test'] }], driving: true, checker: true, max_parallel: 3, ...(team ? { today_team: team } : {}) } })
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
// the team for the test machine's own day (the tabs use its time zone)
const localTeam = (): TodayTeam => ({ ...TEAM, day: dayOf(T0, localOffset(T0)), hours: undefined })

test('T-769: the terminal and VS Code Live tabs show ▍Today\'s 4 lines, and a narrow terminal panel drops parts without going past its width', async ($, on) => {
  seedBoard(on, { view: liveView(TASKS, localTeam()) })
  on('ui.toast', () => ({ value: undefined }))
  for (const bodyColumns of [140, 80, 70, 60, 50]) {
    const t = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'terminal' })
    await t.press({ key: 'tab-live' })
    const all = pageLines(await t.drawn())
    const at = all.findIndex(l => l.startsWith('─── ❯ TODAY ─'))
    expect(all[at + 1]!.trim()).toBe('')
    // T-938: the first row is "Now:" the mode line; the figures follow it
    expect(all[at + 2]!.startsWith(`${LIVE_INDENT}Now: ⏵ `)).toBe(true)
    // T-1325: exactly one empty line between the Now row and the figures
    expect(all[at + 3]!.trim()).toBe('')
    expect(all[at + 4]!.trim()).not.toBe('')
    const today = all.slice(at + 4, at + 8)
    for (const l of all) expect([bodyColumns, l, textWidth(l) <= bodyColumns]).toEqual([bodyColumns, l, true])
    if (bodyColumns === 140) {
      expect(today[0]).toBe(`${LIVE_INDENT}✓ 3 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 10M`)
      expect(today[1]).toBe(`${LIVE_INDENT}⌀ ████████████████ lead 10% · workers 57% · checkers 3% · scouts 30%`)
      expect(today[2]).toBe(`${LIVE_INDENT}${TODAY_LINE_3}`)
      // (the hours depend on the machine's time zone: only the sparkline's end is compared)
      expect(today[3]!.startsWith(`${LIVE_INDENT}⏱ 1h 30m agent work · ≈ $12 this session   busiest hour `)).toBe(true)
      expect(/ ⌀(?:\/h)? 00▕[▁▂▃▄▅▆▇█]+·*▏24$/.test(today[3]!)).toBe(true)
    } else {
      // narrow (T-864: the owner's 60-80 columns too): the busiest hour goes first, then the cost; the bar kept,
      // and the sparkline always keeps its ⌀ label and borders at the end of line 4
      if (bodyColumns <= 60) expect(all.some(l => l.includes('≈ $'))).toBe(false)
      expect(all.some(l => l.startsWith(`${LIVE_INDENT}⌀ ████████████████`))).toBe(true)
      expect([bodyColumns, today[3], / ⌀(?:\/h)? 00▕[▁▂▃▄▅▆▇█]+·*▏24$/.test(today[3] ?? '')]).toEqual([bodyColumns, today[3], true])
      expect([bodyColumns, today[3]?.includes('busiest')]).toEqual([bodyColumns, false])
    }
    // T-1285: no "⌀ = tokens" line inside ▍Today; the full legend is the page's last line(s), with no lane too
    expect(all.slice(at, all.findIndex(l => l.startsWith('─── ❯ ORGANIZATIONAL MEMORY'))).some(l => l.includes('= tokens'))).toBe(false)
    expect(all.slice(-liveLegend(liveInner(bodyColumns)).length)).toEqual(liveLegend(liveInner(bodyColumns)).map(x => LIVE_INDENT + x))
    await t.press({ key: 'tab-tasks' })
    await t.unmount()
  }
  // T-973: VS Code shows the same figures as label/value rows (core's liveTodayRows), the labels in one column
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 140 }, surface: 'vscode' })
  await ui.press({ key: 'tab-live' })
  const row = async (k: string) => [(await ui.find({ key: `live-today-rows-${k}-label` }))?.text, (await ui.find({ key: `live-today-rows-${k}-value` }))?.text]
  expect(await row('results')).toEqual(['Results', '✓ 3 merged · ↺ 0 sent back · ✗ 0 failed'])
  expect(await row('tokens')).toEqual(['Tokens', '10M · lead 10% · workers 57% · checkers 3% · scouts 30%'])
  expect(await row('time')).toEqual(['Agent time', '1h 30m · ≈ $12 this session'])
  // T-1965: the label says "Per task", so its values have no "/task" (the terminal's line 3, TODAY_LINE_3, keeps it)
  expect(await row('per-task')).toEqual(['Per task', 'median 2M tokens · 15m work · 30m start-to-merge · first try 67% · avg 1.3 tries'])
  expect(TODAY_LINE_3).toContain('/task')
  const [hl, hours] = await row('hours')
  expect([hl, /^00▕[▁▂▃▄▅▆▇█]+·*▏24 {3}busiest \d\d:00 · \S+$/.test(hours ?? '')]).toEqual(['Hours', true])
  // the colors: merged green, sent back amber, failed red; the label column one width for every row
  const results = JSON.stringify(await ui.find({ key: 'live-today-rows-results-value' }))
  for (const c of ['"success"', '"warning"', '"error"']) expect(results).toContain(c)
  const widths = new Set(await Promise.all(['results', 'tokens', 'time', 'per-task', 'hours'].map(async k => (await ui.find({ key: `live-today-rows-${k}-label` }))?.props.width)))
  expect(widths.size).toBe(1)
  // no ⌀ sign under a "Tokens" label, so no "⌀ = tokens" note
  expect(JSON.stringify(await ui.find({ key: 'live-today' }))).not.toContain('= tokens')
  await ui.press({ key: 'tab-tasks' })
  await ui.unmount()
})

test('T-799: Σ is everyone\'s tokens (never below the busiest hour); without the lead and scouts it is the tries only, marked dim', () => {
  const full = liveTodayLines({ tasks: TASKS as never[], today_team: TEAM }, T0, 140, 0)
  const m = todayMore(TASKS as never[], TEAM, T0, 0)
  const all = m.who.reduce((s, x) => s + x.tokens, 0)
  expect(all).toBe(5_700_000 + 300_000 + 3_000_000 + 1_000_000)
  expect(segText(full[0]!)).toContain('Σ ⌀ 10M')
  expect(segText(full[0]!)).not.toContain('tries only')
  expect(all).toBeGreaterThanOrEqual(Math.max(...m.hours))
  const bare = liveTodayLines({ tasks: TASKS as never[], today_team: undefined }, T0, 140, 0)
  expect(segText(bare[0]!)).toBe('✓ 3 merged   ↺ 0 sent back   ✗ 0 failed   Σ ⌀ 6M (tries only)')
  expect(bare[0]!.at(-1)).toEqual({ text: ' (tries only)', tone: 'dim' })
})

test('T-806: the slim view\'s marks carry the reason, so a clash and a failed test are told apart (OpenCode)', () => {
  const at = new Date(T0 - 60_000).toISOString()
  const t = { id: 'T-1', status: 'done' as const, timeline: [{ at, kind: 'failed', text: 'try 1: x → y', reason: 'tests' }, { at, kind: 'failed', text: 'try 2: x → y', reason: 'clash' }, { at, kind: 'failed', text: 'try 3: x → y', reason: 'nochange' }, { at, kind: 'checker-problems', text: 'try 4: checker found problems: y' }], runs: [] }
  const slim = viewTask(t as never) as unknown as { timeline_marks: { kind: string; reason?: string }[] }
  expect(slim.timeline_marks.map(m => [m.kind, m.reason])).toEqual([['failed', 'tests'], ['failed', 'clash'], ['checker-problems', undefined]])
})

test('T-1769: the Hours row carries its chart: the hours, a hover text per hour and the busiest line; its text segs stay', () => {
  const rows = liveTodayRows({ tasks: TASKS as never[], today_team: TEAM }, T0, 0)
  const hours = rows.find(r => r.key === 'hours')!
  const m = todayMore(TASKS as never[], TEAM, T0, 0)
  const top = m.hours.indexOf(Math.max(...m.hours))
  expect(hours.chart?.hours).toEqual(m.hours)
  expect(hours.chart?.tips.length).toBe(m.hours.length)
  expect(hours.chart?.tips[top]).toBe(`${String(top).padStart(2, '0')}:00 · ${fmtTokens(m.hours[top]!)}`)
  expect(hours.chart?.current).toBe(true)
  expect(segText(hours.segs)).toEndWith(hours.chart!.busiest)
  // a day later, today's tries are in the 7 days before: the hours add up 7 days, with no current hour
  const week = liveTodayRows({ tasks: TASKS as never[], today_team: TEAM }, T0 + 24 * 3_600_000, 0, 'week').find(r => r.key === 'hours')!
  expect([week.chart?.days, week.chart?.current, week.chart?.hours.length]).toEqual([7, false, 24])
  expect(week.chart?.busiest).toContain('/day)')
  expect(rows.filter(r => r.key !== 'hours').every(r => r.chart === undefined)).toBe(true)
})

test('T-1786: the Tokens row carries who spent the tokens for its stacked bar, the same shares as its text', () => {
  const rows = liveTodayRows({ tasks: TASKS as never[], today_team: TEAM }, T0, 0)
  const tok = rows.find(r => r.key === 'tokens')!
  const m = todayMore(TASKS as never[], TEAM, T0, 0)
  expect(m.who.length).toBeGreaterThan(1)
  expect(tok.bar?.map(x => [x.who, x.tokens])).toEqual(m.who.map(x => [x.who, x.tokens]))
  for (const x of tok.bar!) expect(segText(tok.segs)).toContain(`${x.who} ${x.share}`)
  expect(tok.bar!.map(x => x.share).every(s => /^(<1|\d+)%$/.test(s))).toBe(true)
  expect(rows.filter(r => r.key !== 'tokens').every(r => r.bar === undefined)).toBe(true)
})

test('T-1159: the VS Code Per task row starts with "median" even when no task has a token figure', () => {
  const tasks = (todayTasks(T0) as any[]).map(t => ({ ...t, runs: t.runs.map((r: any) => ({ ...r, agents: r.agents.map(({ tokens: _t, ...a }: any) => a) })) }))
  const rows = liveTodayRows({ tasks: tasks as never, today_team: undefined }, T0, 0)
  const per = rows.find(r => r.key === 'per-task')
  expect(per ? segText(per.segs).startsWith('median 15m work') : per).toBe(true)
})

test('T-1597: noon is a dim ┊ while still to come', () => {
  const str = (h: number, per: number, cur = true) => sparkSegs(Array(h).fill(5), per, cur).map(s => s.text).join('')
  const before = [...str(8, 1)]
  expect(before[1 + 12]).toBe('┊')
  expect(before.filter(c => c === '┊').length).toBe(1)
  expect(before.filter(c => c === '·').length).toBe(15)
  expect(before.length).toBe(26)
  expect(str(13, 1).includes('┊')).toBe(false)
  expect(str(24, 1, false).includes('┊')).toBe(false)
  for (const per of [2, 3, 4]) {
    const s = [...str(1, per)]
    expect(s[1 + 12 / per]).toBe('┊')
    expect(s.length).toBe(2 + Math.ceil(24 / per))
    expect(str(13, per).includes('┊')).toBe(false)
  }
})

test('T-1793: no Agent time row at 0, as the terminal leaves out "⏱ … agent work"; with agent work the row shows', () => {
  const none = liveTodayRows({ tasks: [], today_team: undefined }, T0, 0)
  expect(none.map(r => r.key)).not.toContain('time')
  expect(liveTodayLines({ tasks: [], today_team: undefined }, T0, 140, 0).some(l => segText(l).includes('agent work'))).toBe(false)
  const some = liveTodayRows({ tasks: todayTasks(T0) as never[], today_team: undefined }, T0, 0)
  expect(some.find(r => r.key === 'time')?.label).toBe('Agent time')
})

test('T-1897: given the Now line, Today\'s first row is Now in every range, as the terminal\'s ▍Today starts with it', () => {
  const now = [{ text: 'agents 1/3 busy', tone: 'text' as const }]
  for (const range of ['today', 'yesterday', 'week', 'all'] as const) {
    const rows = liveTodayRows({ tasks: todayTasks(T0) as never[], today_team: undefined }, T0, 0, range, now)
    expect(rows[0]).toEqual({ key: 'now', label: 'Now', segs: now })
    expect(rows.slice(1)).toEqual(liveTodayRows({ tasks: todayTasks(T0) as never[], today_team: undefined }, T0, 0, range))
  }
})

test('T-1793: at 0 agent time a known cost keeps a Cost row, as the terminal still prints "≈ $… this session"', () => {
  const team = { day: dayOf(T0, 0), lead: 300_000, usd: 4.2 }
  const rows = liveTodayRows({ tasks: [], today_team: team }, T0, 0)
  expect(rows.map(r => r.key)).not.toContain('time')
  const cost = rows.find(r => r.key === 'cost')
  expect(cost?.label).toBe('Cost')
  expect(cost?.segs.map(s => s.text).join('')).toBe('≈ $4.20 this session')
  expect(liveTodayLines({ tasks: [], today_team: team }, T0, 140, 0).some(l => segText(l).includes('≈ $4.20 this session'))).toBe(true)
  // with agent work the cost stays on the Agent time row, and no Cost row
  const some = liveTodayRows({ tasks: todayTasks(T0) as never[], today_team: team }, T0, 0)
  expect(some.find(r => r.key === 'time')?.segs.map(s => s.text).join('')).toContain('≈ $4.20 this session')
  expect(some.map(r => r.key)).not.toContain('cost')
})

test("T-1948: yesterday, 7 days and all count the lead and the scouts from the team's past figures; an old-shape past adds nothing", () => {
  const past = { yesterday: 4000, week: 9000, lead: { yesterday: 1000, week: 2000, all: 5000 }, scouts: { yesterday: 3000, week: 7000, all: 8000 }, scout_ms: { yesterday: 60_000, week: 120_000, all: 600_000 } }
  const team: TodayTeam = { day: dayOf(T0, 0), past }
  const tok = (m: ReturnType<typeof todayMore>, w: string) => m.who.find(x => x.who === w)?.tokens
  for (const range of ['yesterday', 'week', 'all'] as const) {
    const base = todayMore(TASKS as never[], undefined, T0, 0, range)
    const m = todayMore(TASKS as never[], team, T0, 0, range)
    expect([tok(m, 'lead'), tok(m, 'scouts')]).toEqual([past.lead[range], past.scouts[range]])
    expect(m.workMs - base.workMs).toBe(past.scout_ms[range])
    expect(m.teamKnown).toBe(true)
    // the old shape (only the combined numbers): the tries only, as before
    const old = todayMore(TASKS as never[], { day: dayOf(T0, 0), past: { yesterday: 4000, week: 9000 } }, T0, 0, range)
    expect([old.who, old.workMs]).toEqual([base.who, base.workMs])
    // another day's team is not read
    expect(todayMore(TASKS as never[], { ...team, day: '2001-01-01' }, T0, 0, range).who).toEqual(base.who)
  }
  // the Tokens row names them, and its total is the tries plus the lead and scouts once
  const next = T0 + 86_400_000
  const tries = todayMore(TASKS as never[], undefined, next, 0, 'yesterday').who.reduce((s, x) => s + x.tokens, 0)
  const row = liveTodayRows({ tasks: TASKS as never[], today_team: { ...team, day: dayOf(next, 0) } }, next, 0, 'yesterday').find(r => r.key === 'tokens')!
  expect(row.bar?.map(b => b.who)).toEqual(['lead', 'workers', 'checkers', 'scouts'])
  expect(row.segs[0]?.text).toBe(fmtTokens(tries + 4000))
  // the today range still reads today's figures only
  expect(todayMore(TASKS as never[], { ...TEAM, past }, T0, 0)).toEqual(todayMore(TASKS as never[], TEAM, T0, 0))
})
