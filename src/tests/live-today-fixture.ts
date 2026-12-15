// T-769: a board with three tasks merged today and the lead's, scouts' and cost figures, for the ▍Today tests
// (src/tests/live-today.test.tsx and the OpenCode one in src/hosts/opencode/tests).
import type { TodayTeam } from '../engine/core/live-today'
import { dayOf } from '../engine/core/days'

/**
 * Three tasks merged by `t0` (tokens 1M, 3M, 2M; work 10m, 30m, 5m; first start to merge 20m, 170m, 30m), the
 * checkers' part kept apart; every time within 200 minutes before `t0` (so within its day when `t0` is 12:00 UTC).
 */
export function todayTasks(t0: number) {
  const iso = (minAgo: number) => new Date(t0 - minAgo * 60_000).toISOString()
  const task = (id: string, x: Record<string, unknown>) => ({ id, title: id, details: '', files: [], status: 'done', note: '', priority: 1, after: [], attempts: 1, timeline: [], branch: null, created_at: iso(200), updated_at: iso(1), ...x })
  const merged = (minAgo: number) => [{ kind: 'merged', at: iso(minAgo), text: 'try 1 → merged into main' }]
  return [
    task('T-1', { runs: [{ started: iso(100), ended: iso(90), agents: [{ kind: 'worker' as const, started: iso(100), ended: iso(90), tokens: { input: 900_000 } }, { kind: 'checker', started: iso(95), ended: iso(90), tokens: { input: 100_000 } }] }], timeline: merged(80) }),
    task('T-2', { attempts: 2, runs: [{ started: iso(200), ended: iso(190), agents: [{ kind: 'worker' as const, started: iso(200), ended: iso(190), tokens: { input: 2_000_000 } }] }, { started: iso(60), ended: iso(40), agents: [{ kind: 'worker' as const, started: iso(60), ended: iso(40), tokens: { input: 800_000 } }, { kind: 'checker', started: iso(50), ended: iso(40), tokens: { input: 200_000 } }] }], timeline: merged(30) }),
    task('T-3', { runs: [{ started: iso(50), ended: iso(45), agents: [{ kind: 'worker' as const, started: iso(50), ended: iso(45), tokens: { input: 2_000_000 } }] }], timeline: merged(20) }),
  ]
}

/** The lead's 1M, the scouts' 3M and 30m, the session's $12.40, for the day of `t0` at `offsetMin`; `hours` the lead's and scouts' hours (none: left out). */
export const todayTeamOf = (t0: number, offsetMin: number, hours?: Record<number, number>): TodayTeam => ({
  day: dayOf(t0, offsetMin),
  lead: 1_000_000,
  scouts: 3_000_000,
  scout_ms: 30 * 60_000,
  usd: 12.4,
  ...(hours ? { hours: Array.from({ length: 24 }, (_, h) => hours[h] ?? 0) } : {}),
})

/** T-809: the lines these give at a wide panel (the bar's shares: workers 5.7M, checkers 0.3M, scouts 3M, lead 1M): 2 the bar alone, 3 the medians, 4 work, cost, busiest hour, sparkline. */
export const TODAY_LINE_3 = 'median ⌀ 2M/task · 15m work · 30m start-to-merge   first try 67% · avg 1.3 tries/task'
export const TODAY_BAR_START = '⌀ ████████████████ lead 10% · workers 57% · checkers 3% · scouts 30%'

/** T-1281: the totals of the archived tasks: 5 done, 1 dropped, 10M tokens, 60m, $7. */
export const ARCHIVED = { done: 5, dropped: 1, tries: 6, ms: 60 * 60_000, tokens: { input: 10_000_000 }, cost: 7 }

/**
 * T-1281: the fixture's three tasks (todayTasks) merged today, again yesterday, 3 days ago and 20 days ago (ids T-1..3,
 * Y-1..3, D3-1..3, D20-1..3), each set around 12:00 of its day when `t0` is 12:00. Each set: 6M tokens (5.7M workers,
 * 0.3M checkers), 1h of agent work, medians 2M / 15m / 30m.
 */
export function rangeTasks(t0: number) {
  const DAY = 86_400_000
  const set = (prefix: string, days: number) => todayTasks(t0 - days * DAY).map(t => ({ ...t, id: `${prefix}-${t.id.slice(2)}`, title: `${prefix}-${t.id.slice(2)}` }))
  return [...todayTasks(t0), ...set('Y', 1), ...set('D3', 3), ...set('D20', 20)]
}
