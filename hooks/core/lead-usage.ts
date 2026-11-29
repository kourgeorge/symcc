// T-1293: the lead's tokens, kept in <dir>/lead-usage.json per day (UTC "YYYY-MM-DD", the day rule scouts.json uses), so the
// stats and the Live tab read one source that stays after the host deletes its logs. Each call is counted once.
import type { SymccTokens } from '../../types'
import { dayOf } from './days'
import { isObj, jsonObj } from './text'
import { addTokens, cleanTokens } from './runs'

/** The lead's calls and tokens of one day. */
export type LeadDay = { calls: number; tokens: SymccTokens }
/** The saved file: figures per day, and the calls counted lately (id → time) so a log read again adds nothing. */
export type LeadUsageFile = { days: Record<string, LeadDay>; seen: Record<string, number> }

const DAY = 86_400_000
/** A call older than this (before the file's first fill) is not added, and its id is no longer remembered. */
const SEEN_DAYS = 10
const KEEP_DAYS = 365

/** The saved file's text read; {} days and seen for a missing or broken file. */
export function parseLeadUsage(text: string | null | undefined): LeadUsageFile {
  const raw = jsonObj(text)
  const out: LeadUsageFile = { days: Object.create(null), seen: Object.create(null) }
  if (isObj(raw?.days))
    for (const [k, v] of Object.entries(raw!.days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !isObj(v)) continue
      const o = v as Record<string, unknown>
      const calls = typeof o.calls === 'number' && Number.isFinite(o.calls) && o.calls >= 0 ? o.calls : 0
      out.days[k] = { calls, tokens: cleanTokens(o.tokens) ?? {} }
    }
  if (isObj(raw?.seen))
    for (const [k, v] of Object.entries(raw!.seen as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out.seen[k] = v
  return out
}

/**
 * The file's text `text` with the calls not yet counted added (each call by its id, once); `text` unchanged (same string) when
 * none is new. Calls of the last 10 days are taken once each (by id); an older call only when the file has no figure for its day
 * yet (history the host still holds is saved once; a saved old day is never changed).
 */
export function addLeadCalls(text: string | null | undefined, calls: readonly { id: string; atMs: number; tokens: SymccTokens }[], nowMs: number): string | null {
  const f = parseLeadUsage(text)
  const cutoff = nowMs - SEEN_DAYS * DAY
  let added = 0
  // the days the file had before this batch: an old call is judged by these, not by days this batch fills
  const had = new Set(Object.keys(f.days))
  for (const c of calls) {
    const day = dayOf(c.atMs, 0)
    // an old call is only taken for a day the file did not have yet (a day of the host's log history not saved before)
    if (!c.id || !day || f.seen[c.id] !== undefined || (c.atMs < cutoff && had.has(day))) continue
    f.seen[c.id] = c.atMs
    const cur = f.days[day]
    f.days[day] = { calls: (cur?.calls ?? 0) + 1, tokens: addTokens(cur?.tokens, c.tokens) }
    added++
  }
  if (!added) return null
  for (const [id, at] of Object.entries(f.seen)) if (at < cutoff) delete f.seen[id]
  const from = dayOf(nowMs - KEEP_DAYS * DAY, 0)
  for (const k of Object.keys(f.days)) if (from && k < from) delete f.days[k]
  return JSON.stringify(f, null, 2) + '\n'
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
