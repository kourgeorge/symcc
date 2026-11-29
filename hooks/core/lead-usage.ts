// T-1293: the lead's tokens, kept in <dir>/lead-usage.json per day (UTC "YYYY-MM-DD", the day rule scouts.json uses), so the
// stats and the Live tab read one source that stays after the host deletes its logs. Each call is counted once.
// The file stays small: figures per day, and one "read up to here" marker per session (never a list of calls).
import type { SymccTokens } from '../../types'
import { dayOf } from './days'
import { isObj, jsonObj } from './text'
import { addTokens, cleanTokens } from './runs'

/** The lead's calls and tokens of one day. */
export type LeadDay = { calls: number; tokens: SymccTokens }
/** How far a session's log is read: the latest call time counted, and the ids of the calls at exactly that time. */
export type LeadMark = { at: number; ids: string[] }
/** The saved file: figures per day, and a marker per session so a log read again adds nothing. */
export type LeadUsageFile = { days: Record<string, LeadDay>; sessions: Record<string, LeadMark> }

const DAY = 86_400_000
const KEEP_DAYS = 365
const KEEP_SESSIONS = 200
const MAX_IDS = 20

/** The saved file's text read; empty days and sessions for a missing or broken file. */
export function parseLeadUsage(text: string | null | undefined): LeadUsageFile {
  const raw = jsonObj(text)
  const out: LeadUsageFile = { days: Object.create(null), sessions: Object.create(null) }
  if (isObj(raw?.days))
    for (const [k, v] of Object.entries(raw!.days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !isObj(v)) continue
      const o = v as Record<string, unknown>
      const calls = typeof o.calls === 'number' && Number.isFinite(o.calls) && o.calls >= 0 ? o.calls : 0
      out.days[k] = { calls, tokens: cleanTokens(o.tokens) ?? {} }
    }
  if (isObj(raw?.sessions))
    for (const [k, v] of Object.entries(raw!.sessions as Record<string, unknown>)) {
      if (!isObj(v)) continue
      const o = v as Record<string, unknown>
      if (typeof o.at !== 'number' || !Number.isFinite(o.at)) continue
      out.sessions[k] = { at: o.at, ids: Array.isArray(o.ids) ? o.ids.filter((x): x is string => typeof x === 'string') : [] }
    }
  return out
}

/**
 * The file's text `text` with the calls past each session's marker added; null when nothing changes. A call with no session (a total, not a dated call) is not saved. A call is new when its
 * session has no marker yet, or it is later than the marker, or at the marker's time with an id not yet counted.
 */
export function addLeadCalls(text: string | null | undefined, calls: readonly { id: string; atMs: number; session?: string; tokens: SymccTokens }[], nowMs: number): string | null {
  const f = parseLeadUsage(text)
  const marks: Record<string, LeadMark> = Object.create(null)
  for (const c of calls) {
    const day = dayOf(c.atMs, 0)
    const s = c.session
    const old = s ? f.sessions[s] : undefined
    if (!s || !c.id || !day || (old && (c.atMs < old.at || (c.atMs === old.at && old.ids.includes(c.id))))) continue
    const cur = f.days[day]
    f.days[day] = { calls: (cur?.calls ?? 0) + 1, tokens: addTokens(cur?.tokens, c.tokens) }
    const m = marks[s] ?? (marks[s] = old ? { at: old.at, ids: [...old.ids] } : { at: c.atMs, ids: [] })
    if (c.atMs > m.at) {
      m.at = c.atMs
      m.ids = []
    }
    if (c.atMs === m.at && m.ids.length < MAX_IDS) m.ids.push(c.id)
  }
  Object.assign(f.sessions, marks)
  const from = dayOf(nowMs - KEEP_DAYS * DAY, 0)
  for (const k of Object.keys(f.days)) if (from && k < from) delete f.days[k]
  const keep = Object.entries(f.sessions)
    .filter(([, m]) => !from || (dayOf(m.at, 0) ?? '') >= from)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, KEEP_SESSIONS)
  f.sessions = Object.fromEntries(keep)
  const next = JSON.stringify(f) + '\n'
  return next === text ? null : next
}

/** The lead's calls and tokens within span `s`, by whole UTC days (all of it when the span is open on both ends), as scoutTotals counts. */
export function leadDayTotals(days: Record<string, LeadDay>, s: { from?: number; to?: number }): LeadDay {
  const out: LeadDay = { calls: 0, tokens: {} }
  const lo = s.from === undefined ? '' : s.from === Infinity ? '9999' : dayOf(s.from, 0)
  const hi = s.to === undefined ? '9999' : dayOf(s.to, 0)
  for (const [d, f] of Object.entries(days))
    if (d >= lo && d <= hi) {
      out.calls += f.calls
      out.tokens = addTokens(out.tokens, f.tokens)
    }
  return out
}
