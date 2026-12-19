// T-1293: the lead's tokens, kept in <dir>/lead-usage.json per day (UTC "YYYY-MM-DD", the day rule scouts.json uses), so the
// stats and the Live tab read one source that stays after the host deletes its logs. Each call is counted once.
// The file stays small: figures per day, and one "read up to here" marker per session (never a list of calls).
import type { SymccTokens } from '../../types'
import { dayOf } from './days'
import { isObj, jsonObj } from './text'
import { addTokens, cleanTokens } from './runs'

/** The lead's calls and tokens of one day. */
export type LeadDay = { calls: number; tokens: SymccTokens }
/** The span of call times of one session already counted (both ends included). */
export type LeadMark = { lo: number; hi: number }
/** The saved file: figures per day, and a marker per session so a log read again adds nothing. */
export type LeadUsageFile = { days: Record<string, LeadDay>; sessions: Record<string, LeadMark> }

const KEEP_SESSIONS = 1000

/** T-1814: true when `text` has content that isn't a JSON object (e.g. cut off mid-write): it must never be written over. */
export const leadUsageBroken = (text: string | null | undefined): boolean => !!text?.trim() && jsonObj(text) === null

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
      if (typeof o.lo !== 'number' || typeof o.hi !== 'number' || !Number.isFinite(o.lo) || !Number.isFinite(o.hi)) continue
      out.sessions[k] = { lo: o.lo, hi: o.hi }
    }
  return out
}

/**
 * The file's text `text` with the new calls added; null when nothing changes. A call with no session (a total, not a dated call) is not saved.
 * A session's marker is the span of call times already counted: a call inside it was counted before, one before or after it is new
 * (so a longer read adds the older calls, and a log read again adds nothing). Only the newest sessions keep a marker; a call of a session
 * that would lose its marker at once is not counted.
 */
export function addLeadCalls(text: string | null | undefined, calls: readonly { id: string; atMs: number; session?: string; tokens: SymccTokens }[], _nowMs: number): string | null {
  const f = parseLeadUsage(text)
  const fresh: Record<string, { mark: LeadMark; days: Record<string, LeadDay> }> = Object.create(null)
  for (const c of calls) {
    const day = dayOf(c.atMs, 0)
    const s = c.session
    const old = s ? f.sessions[s] : undefined
    if (!s || !c.id || !day || (old && c.atMs >= old.lo && c.atMs <= old.hi)) continue
    const n = fresh[s] ?? (fresh[s] = { mark: old ? { ...old } : { lo: c.atMs, hi: c.atMs }, days: Object.create(null) })
    n.mark.lo = Math.min(n.mark.lo, c.atMs)
    n.mark.hi = Math.max(n.mark.hi, c.atMs)
    const cur = n.days[day]
    n.days[day] = { calls: (cur?.calls ?? 0) + 1, tokens: addTokens(cur?.tokens, c.tokens) }
  }
  const all: Record<string, LeadMark> = { ...f.sessions }
  for (const [s, n] of Object.entries(fresh)) all[s] = n.mark
  const keep = new Set(Object.entries(all).sort((a, b) => b[1].hi - a[1].hi).slice(0, KEEP_SESSIONS).map(([k]) => k))
  f.sessions = Object.fromEntries(Object.entries(all).filter(([k]) => keep.has(k)))
  for (const [s, n] of Object.entries(fresh))
    if (keep.has(s))
      for (const [d, v] of Object.entries(n.days)) {
        const cur = f.days[d]
        f.days[d] = { calls: (cur?.calls ?? 0) + v.calls, tokens: addTokens(cur?.tokens, v.tokens) }
      }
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
