import type { SymccStatus, SymccTask } from '../../types'
import { byRunOrder, idNumber, kindOf, OPEN, STATUS_WORD } from './board-file'
import { localOffset } from './days'
import { originOf } from './origin'
import { roleOf } from './roles'

/** The status words a search (status:) and the lead's board tool take; "open" stands for every OPEN status (not done, dropped or backlog). */
export const BOARD_STATUSES: SymccStatus[] = ['todo', 'doing', 'review', 'waiting', 'failed', 'paused', 'done', 'dropped', 'backlog']

/** A search, read once from its text (see parseSearch): the plain words, the filter words, and how many to keep in which order. */
export type SearchQuery = {
  /** Plain words: every one must match the task's text (see taskMatches). */
  words: string[]
  status?: SymccStatus[]
  kinds?: string[]
  roles?: string[]
  /** since:<when>: only tasks changed at or after this moment (ms). */
  sinceMs?: number
  /** last:N (newest: the most recently changed first) or top:N (order: what runs next first); `n` left out = all. */
  pick?: { by: 'newest' | 'order'; n?: number }
  /** waits-on:T-n: only tasks whose after list leads to one of these ids, directly or through a chain. */
  waitsOn?: string[]
  /** blocks:T-n: only the not-done tasks one of these ids waits for, directly or through a chain. */
  blocks?: string[]
  /** stuck: only todo tasks that can't start: something they wait for is failed, paused, in the backlog, waiting, dropped or missing. */
  stuck?: boolean
  /** What's wrong with a status: or type: word (an unknown status or task type); the panel ignores these and keeps the word plain. */
  errors: string[]
}

/** The filter words a search takes, for hints and help. */
export const SEARCH_WORDS = 'last:N top:N since:2d status: type: role: waits-on:T-n blocks:T-n stuck'

/** A search value read as a task id ("T-12", "t12" or "12" → "T-12"); undefined when it isn't one. */
const searchId = (v: string): string | undefined => {
  const m = /^(?:t-?)?(\d+)$/.exec(v)
  return m ? `T-${Number(m[1])}` : undefined
}

/** How long ago `when` points, in ms ("30m", "2h", "2d", "1w"), or the moment of a local day ("2026-11-18");
 *  undefined when it can't be read. */
function sinceOf(when: string, nowMs: number, offsetMin: number): number | undefined {
  const ago = /^(\d+)(m|h|d|w)$/.exec(when)
  if (ago) return nowMs - Number(ago[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 }[ago[2] as 'm']
  if (/^\d{4}-\d{2}-\d{2}$/.test(when)) {
    const at = Date.parse(`${when}T00:00:00Z`)
    return Number.isFinite(at) ? at - offsetMin * 60_000 : undefined
  }
  return undefined
}

/** Reads a search text: plain words, and the filter words last:N, top:N, since:<30m|2h|2d|1w|2026-11-18>,
 *  status:<word or open>, type:<task type>, role:<role>, waits-on:<id>, blocks:<id> and stuck (case-insensitive; a value
 *  may list several, "status:done,dropped").
 *  A word that isn't a filter word, or whose value can't be read (foo:bar, last:x), stays a plain word. An unknown
 *  status (or a kind not in `kinds`, when given) is noted in `errors` and the word stays plain too. */
export function parseSearch(query: string, nowMs: number = Date.now(), offsetMin: number = localOffset(nowMs), kinds?: readonly string[]): SearchQuery {
  const q: SearchQuery = { words: [], errors: [] }
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (w === 'stuck') {
      q.stuck = true
      continue
    }
    const m = /^(last|top|since|status|type|role|waits-on|blocks):(.+)$/.exec(w)
    if (!m) {
      q.words.push(w)
      continue
    }
    const [, key, value] = m as unknown as [string, string, string]
    const list = value.split(',').filter(Boolean)
    if (key === 'last' || key === 'top') {
      if (/^\d+$/.test(value) && Number(value) > 0) q.pick = { by: key === 'last' ? 'newest' : 'order', n: Number(value) }
      else q.words.push(w)
    } else if (key === 'since') {
      const at = sinceOf(value, nowMs, offsetMin)
      if (at === undefined) q.words.push(w)
      else q.sinceMs = Math.max(q.sinceMs ?? -Infinity, at)
    } else if (key === 'status') {
      const bad = list.filter(s => s !== 'open' && !(BOARD_STATUSES as string[]).includes(s))
      if (bad.length) {
        q.errors.push(`unknown status "${bad[0]}": use ${BOARD_STATUSES.join(', ')} or open`)
        q.words.push(w)
      } else q.status = [...new Set([...(q.status ?? []), ...list.flatMap(s => (s === 'open' ? OPEN : [s as SymccStatus]))])]
    } else if (key === 'type') {
      const bad = kinds ? list.filter(k => !kinds.includes(k)) : []
      if (bad.length) {
        q.errors.push(`unknown task type "${bad[0]}"; the task types are: ${kinds!.join(', ')}`)
        q.words.push(w)
      } else q.kinds = [...(q.kinds ?? []), ...list]
    } else if (key === 'waits-on' || key === 'blocks') {
      const found = list.map(searchId)
      if (!found.length || found.some(x => !x)) q.words.push(w)
      else if (key === 'waits-on') q.waitsOn = [...new Set([...(q.waitsOn ?? []), ...(found as string[])])]
      else q.blocks = [...new Set([...(q.blocks ?? []), ...(found as string[])])]
    } else q.roles = [...(q.roles ?? []), ...list]
  }
  return q
}

/** The statuses of a task that keeps a to-do task waiting on it from ever starting on its own (a missing task does too).
 *  The health check's stuck rule and the `stuck` search use this one list. */
export const BLOCKING_STATES: readonly SymccStatus[] = ['dropped', 'failed', 'backlog', 'paused']
/** The `stuck` search also counts "waiting" (for the owner); the health check reports those tasks on its own. */
const STUCK_ON: readonly SymccStatus[] = [...BLOCKING_STATES, 'waiting']

/** The tasks of `tasks` that pass the search's dependency words (waits-on:, blocks:, stuck), as a set of ids;
 *  undefined when the search has none. A task id that isn't in `tasks` counts as missing, unless it is in
 *  `archivedDone` (the board's archived done ids, done as in depDone). */
function dependencyHits(tasks: readonly SymccTask[], q: SearchQuery, archivedDone: readonly string[] = []): Set<string> | undefined {
  if (!q.waitsOn && !q.blocks && !q.stuck) return undefined
  const archived = new Set(archivedDone.map(a => searchId(a.toLowerCase()) ?? a))
  const byId = new Map(tasks.map(t => [t.id, t]))
  const afterOf = (id: string) => (byId.get(id)?.after ?? []).map(a => searchId(a.toLowerCase()) ?? a)
  // every id `id` waits for, directly or through a chain (each once; a loop stops)
  const reach = (id: string, through: (t: SymccTask | undefined) => boolean): Set<string> => {
    const seen = new Set<string>()
    const walk = (x: string) => {
      for (const a of afterOf(x)) {
        if (a === id || seen.has(a)) continue
        seen.add(a)
        if (through(byId.get(a))) walk(a)
      }
    }
    walk(id)
    return seen
  }
  // what still holds a task back: the not-done tasks (and missing ids) on its chain; a done one ends the chain there,
  // and an archived done id holds nothing back
  const holding = (id: string) => new Set([...reach(id, t => !!t && t.status !== 'done')].filter(a => !archived.has(a)))
  let hits: Set<string> = new Set(tasks.map(t => t.id))
  const keep = (ok: (t: SymccTask) => boolean) => (hits = new Set([...hits].filter(id => ok(byId.get(id)!))))
  if (q.waitsOn) keep(t => {
    const all = reach(t.id, () => true)
    return q.waitsOn!.some(x => all.has(x))
  })
  if (q.blocks) {
    const held = new Set(q.blocks.flatMap(x => [...holding(x)]))
    keep(t => held.has(t.id) && t.status !== 'done')
  }
  if (q.stuck) keep(t => t.status === 'todo' && [...holding(t.id)].some(a => !byId.has(a) || STUCK_ON.includes(byId.get(a)!.status)))
  return hits
}

/** More text a task's search words may match (T-891: a slimmed finished task's details and request), '' for none. */
export type SearchMore = (t: SymccTask) => string

/** When a task last changed (its updated_at, else created_at), in ms; NaN when neither can be read. */
export const changedMs = (t: Pick<SymccTask, 'updated_at' | 'created_at'>) => {
  const u = Date.parse(t.updated_at || '')
  return Number.isFinite(u) ? u : Date.parse(t.created_at || '')
}

/** Whether task `t` matches the board panel's search `query` (a text, read with parseSearch, or one already read):
 *  every filter word (status:, type:, role:, since:) and every plain word must match (AND); last: and top: pick from
 *  the list instead (see searchTasks). Plain words are case-insensitive. A word
 *  shaped like a task id ("T-12", "t12" or just "12") matches that task's id exactly (not T-120), or the word in its
 *  text; any other
 *  word matches part of the id, title, details, role, status (its word too, e.g. "waiting for you"), origin (owner,
 *  scout or worker, the scout's name, the task it came from), the owner's request, or `more(t)` (T-891: a finished
 *  task the view slimmed has no details or request; the list gives them from its parts file, see app/search-parts.ts).
 *  An empty query matches every task. */
export function taskMatches(t: SymccTask, query: string | SearchQuery, nowMs: number = Date.now(), more?: SearchMore): boolean {
  const q = typeof query === 'string' ? parseSearch(query, nowMs) : query
  if (q.status && !q.status.includes(t.status)) return false
  if (q.kinds && !q.kinds.includes(kindOf(t))) return false
  if (q.roles && !q.roles.includes(roleOf(t).toLowerCase())) return false
  if (q.sinceMs !== undefined && !(changedMs(t) >= q.sinceMs)) return false
  const words = q.words
  if (!words.length) return true
  const o = originOf(t)
  const text = [t.title, t.details, roleOf(t), kindOf(t), t.status, STATUS_WORD[t.status] ?? '', o?.by ?? '', o?.scout ?? '', o?.task ?? '', o?.request ?? '', more?.(t) ?? ''].join('\n').toLowerCase()
  const id = idNumber(t.id, 0)
  return words.every(w => {
    const asId = /^(?:t-?)?(\d+)$/.exec(w)
    if (asId) return Number(asId[1]) === id || text.includes(w)
    return t.id.toLowerCase().includes(w) || text.includes(w)
  })
}


/** The tasks of `tasks` that match the search `query` (see taskMatches). With last:N, the N changed most recently,
 *  newest first; with top:N, the first N in run order (lowest priority first, then oldest; what runs next: without a status: word only the tasks waiting
 *  to run, todo, are taken). Without either, the matches in the order given. The dependency words need the whole
 *  list, so only searchTasks (not taskMatches) applies them: waits-on:T-n (tasks whose after list leads to T-n,
 *  directly or through a chain), blocks:T-n (the not-done tasks T-n still waits for, a dropped one too) and stuck
 *  (todo tasks held back by a failed, paused, waiting or dropped task, or by an id not in `tasks`). `archivedDone`,
 *  the board's archived done ids (board.archived_done): they count as done there, not missing. */
export function searchTasks<T extends SymccTask>(tasks: T[], query: string | SearchQuery, nowMs: number = Date.now(), archivedDone: readonly string[] = [], more?: SearchMore): T[] {
  const q = typeof query === 'string' ? parseSearch(query, nowMs) : query
  const deps = dependencyHits(tasks, q, archivedDone)
  const hits = tasks.filter(t => (!deps || deps.has(t.id)) && taskMatches(t, q, nowMs, more))
  if (!q.pick) return hits
  const sorted = q.pick.by === 'newest'
    ? [...hits].sort((x, y) => (changedMs(y) || 0) - (changedMs(x) || 0) || idNumber(y.id, 0) - idNumber(x.id, 0))
    : waitOrder(q.status ? hits : hits.filter(t => t.status === 'todo'), byRunOrder)
  return q.pick.n === undefined ? sorted : sorted.slice(0, q.pick.n)
}

/** The line over the board list while a search filter is on: "search: notify · 3 of 144 tasks", or
 *  "search: notify · no tasks match". The [x] clear search button under it takes the filter off. */
export const searchLine = (query: string, shown: number, all: number): string =>
  `search: ${query.trim()} · ${shown ? `${shown} of ${all} tasks` : 'no tasks match'}`

/** The line under the open search box: how many match, and how to leave the box (Esc doesn't reach the panel
 *  from a text box). `count` is "3 of 144 tasks", "no tasks match" or "type to filter the tasks". */
export const searchBoxHint = (count: string): string => `${count} · Enter on empty clears`

/** `tasks` in dependency order: each one after every task of `tasks` it waits for (its `after`), ties broken by
 *  `tie` (lowest first). Waits on tasks not in `tasks` don't count. Tasks caught in a loop keep `tie` order at the end. */
export function waitOrder<T extends SymccTask>(tasks: T[], tie: (x: T, y: T) => number): T[] {
  const ids = new Set(tasks.map(t => t.id))
  const waits = new Map(tasks.map(t => [t.id, new Set((t.after ?? []).filter(a => a !== t.id && ids.has(a)))]))
  const left = [...tasks].sort(tie)
  const out: T[] = []
  const placed = new Set<string>()
  for (let i = 0; i < left.length; ) {
    const t = left[i]!
    if ([...waits.get(t.id)!].every(a => placed.has(a))) {
      out.push(t)
      placed.add(t.id)
      left.splice(i, 1)
      i = 0
    } else i++
  }
  return [...out, ...left]
}
