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
/** The saved file: figures per day, and a marker per session so a log read again adds nothing. T-1962: the last days'
 *  figures per UTC slot too (within `days`), so the Live tab can count local days. T-1981: a slot is 15 minutes
 *  ("YYYY-MM-DDTHH:MM"), so each sits wholly in one local day in every zone; older files hold whole hours ("YYYY-MM-DDTHH"). */
export type LeadUsageFile = { days: Record<string, LeadDay>; sessions: Record<string, LeadMark>; hours?: Record<string, LeadDay> }

const KEEP_SESSIONS = 1000
/** T-1962: how many UTC days back hours are kept (the Live tab's 7 days before today, whatever the zone). */
export const KEEP_HOUR_DAYS = 9
/** T-1981: a saved slot's key: a 15-minute slot "YYYY-MM-DDTHH:MM" (MM 00/15/30/45), or an old file's whole hour "YYYY-MM-DDTHH". */
export const SLOT_KEY = /^\d{4}-\d{2}-\d{2}T\d{2}(:(00|15|30|45))?$/

/** T-1981: the UTC 15-minute slot of a moment, as "YYYY-MM-DDTHH:MM" (every real UTC offset is a multiple of 15 minutes,
 *  so a slot never spans a local midnight); '' when the time can't be read. */
export function slotOf(ms: number): string {
  if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) return ''
  const iso = new Date(ms).toISOString()
  return `${iso.slice(0, 14)}${String(Math.floor(Number(iso.slice(14, 16)) / 15) * 15).padStart(2, '0')}`
}

/** The start of a saved slot (a 15-minute or an old whole-hour key). */
const slotStart = (k: string): number => Date.parse(k.length > 13 ? `${k}:00Z` : `${k}:00:00Z`)

/** T-1962: the Live tab's past spans [from, to) for the local day at `nowMs` in zone `offMin` (minutes east of UTC):
 *  yesterday, and the 7 days before today. */
export function localPastSpans(nowMs: number, offMin: number) {
  const DAY = 86_400_000
  const dayStart = nowMs - ((((nowMs + offMin * 60_000) % DAY) + DAY) % DAY)
  return { dayStart, yesterday: { from: dayStart - DAY, to: dayStart }, week: { from: dayStart - 7 * DAY, to: dayStart } }
}

/**
 * T-1962: figures within [from, to) from UTC days and their slots (15 minutes, or an old file's hours). A slot counts when
 * its start is in the span; the part of a day no slot holds (old files, slots dropped) counts when the day's start is in it,
 * so nothing is counted twice.
 */
export function spanFromHours<F>(days: Record<string, F>, hours: Record<string, F> | undefined, s: { from: number; to: number }, add: (a: F | undefined, b: F, sign?: 1 | -1) => F): F[] {
  const inSpan = (ms: number) => ms >= s.from && ms < s.to
  const byDay: Record<string, [string, F][]> = Object.create(null)
  for (const [h, f] of Object.entries(hours ?? {})) (byDay[h.slice(0, 10)] ??= []).push([h, f])
  const out: F[] = []
  for (const [d, f] of Object.entries(days)) {
    const hs = byDay[d] ?? []
    let rest = f
    for (const [h, x] of hs) {
      rest = add(rest, x, -1)
      if (inSpan(slotStart(h))) out.push(x)
    }
    if (inSpan(Date.parse(`${d}T00:00:00Z`))) out.push(rest)
  }
  return out
}

const addDay = (a: LeadDay | undefined, b: LeadDay, sign: 1 | -1 = 1): LeadDay => ({ calls: Math.max(0, (a?.calls ?? 0) + sign * b.calls), tokens: addTokens(a?.tokens, b.tokens, sign) })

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
  if (isObj(raw?.hours)) {
    const hours: Record<string, LeadDay> = Object.create(null)
    for (const [k, v] of Object.entries(raw!.hours as Record<string, unknown>)) {
      if (!SLOT_KEY.test(k) || !isObj(v) || !out.days[k.slice(0, 10)]) continue
      const o = v as Record<string, unknown>
      hours[k] = { calls: typeof o.calls === 'number' && Number.isFinite(o.calls) && o.calls >= 0 ? o.calls : 0, tokens: cleanTokens(o.tokens) ?? {} }
    }
    if (Object.keys(hours).length) out.hours = hours
  }
  return out
}

/**
 * The file's text `text` with the new calls added; null when nothing changes. A call with no session (a total, not a dated call) is not saved.
 * A session's marker is the span of call times already counted: a call inside it was counted before, one before or after it is new
 * (so a longer read adds the older calls, and a log read again adds nothing). Only the newest sessions keep a marker; a call of a session
 * that would lose its marker at once is not counted.
 */
export function addLeadCalls(text: string | null | undefined, calls: readonly { id: string; atMs: number; session?: string; tokens: SymccTokens }[], nowMs: number): string | null {
  const f = parseLeadUsage(text)
  const fresh: Record<string, { mark: LeadMark; days: Record<string, LeadDay>; hours: Record<string, LeadDay> }> = Object.create(null)
  const hourFrom = dayOf(nowMs - KEEP_HOUR_DAYS * 86_400_000, 0)
  for (const c of calls) {
    const day = dayOf(c.atMs, 0)
    const s = c.session
    const old = s ? f.sessions[s] : undefined
    if (!s || !c.id || !day || (old && c.atMs >= old.lo && c.atMs <= old.hi)) continue
    const n = fresh[s] ?? (fresh[s] = { mark: old ? { ...old } : { lo: c.atMs, hi: c.atMs }, days: Object.create(null), hours: Object.create(null) })
    n.mark.lo = Math.min(n.mark.lo, c.atMs)
    n.mark.hi = Math.max(n.mark.hi, c.atMs)
    const one = { calls: 1, tokens: c.tokens }
    n.days[day] = addDay(n.days[day], one)
    const slot = slotOf(c.atMs)
    if (!hourFrom || day >= hourFrom) n.hours[slot] = addDay(n.hours[slot], one)
  }
  const all: Record<string, LeadMark> = { ...f.sessions }
  for (const [s, n] of Object.entries(fresh)) all[s] = n.mark
  const keep = new Set(Object.entries(all).sort((a, b) => b[1].hi - a[1].hi).slice(0, KEEP_SESSIONS).map(([k]) => k))
  f.sessions = Object.fromEntries(Object.entries(all).filter(([k]) => keep.has(k)))
  const hours: Record<string, LeadDay> = Object.create(null)
  for (const [h, v] of Object.entries(f.hours ?? {})) if (!hourFrom || h.slice(0, 10) >= hourFrom) hours[h] = v
  for (const [s, n] of Object.entries(fresh))
    if (keep.has(s)) {
      for (const [d, v] of Object.entries(n.days)) f.days[d] = addDay(f.days[d], v)
      for (const [h, v] of Object.entries(n.hours)) hours[h] = addDay(hours[h], v)
    }
  const { hours: _old, ...rest } = f
  const next = JSON.stringify(Object.keys(hours).length ? { ...rest, hours } : rest) + '\n'
  return next === text ? null : next
}

/** T-1962: the lead's calls and tokens within [from, to) by its saved hours (see spanFromHours): the Live tab's local days. */
export function leadSpanTotals(f: Pick<LeadUsageFile, 'days' | 'hours'>, s: { from: number; to: number }): LeadDay {
  return spanFromHours(f.days, f.hours, s, addDay).reduce<LeadDay>((a, b) => addDay(a, b), { calls: 0, tokens: {} })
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
