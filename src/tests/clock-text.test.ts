// T-1590: the short date texts live in one file, src/engine/core/clock-text.ts; days.ts and driver-notice.ts re-export them,
// and the timeline's older-day time is startedText's text.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { MONTHS, localOffset as clockOffset, startedText as clockStarted, when as clockWhen } from '../engine/core/clock-text'
import { localOffset, when } from '../engine/core/days'
import { startedText } from '../engine/core/driver-notice'
import { timelineTime } from '../engine/core/timeline'

test('days.ts and driver-notice.ts re-export the clock-text functions', () => {
  expect(when === clockWhen).toBe(true)
  expect(localOffset === clockOffset).toBe(true)
  expect(startedText === clockStarted).toBe(true)
  expect(MONTHS.length).toBe(12)
})

test('startedText is the local "Mon D HH:MM" text, and the timeline shows it for an older day', () => {
  const ms = new Date(2026, 10, 18, 22, 49).getTime()
  expect(startedText(ms)).toBe('Nov 18 22:49')
  const later = new Date(2026, 10, 20, 9, 0).getTime()
  expect(timelineTime(new Date(ms).toISOString(), later)).toBe('Nov 18 22:49')
  expect(timelineTime(new Date(later).toISOString(), later)).toBe('09:00')
})

test('when gives "?" for an unreadable time', () => {
  expect(when('')).toBe('?')
  expect(when('not a time')).toBe('?')
})

// T-1920: when() formats with one cached Intl.DateTimeFormat; the text must match the old per-call toLocaleString.
const oldWhen = (iso: string, off: number) =>
  new Date(Date.parse(iso) + off * 60_000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })

test('when gives the same text as the old toLocaleString way, for several times and offsets', () => {
  const first = '2026-11-11T09:30:00.000Z'
  const isos = [first, '2026-01-01T00:00:00Z', '2026-12-31T23:59:59.999Z', '2026-06-15T12:05:00+03:00']
  for (const iso of isos) for (const off of [0, 120, -300, 330, 840, -720]) expect(when(iso, off)).toBe(oldWhen(iso, off))
  expect(when(first)).toBe(oldWhen(first, localOffset(Date.parse(first))))
  expect(when('', 60)).toBe('?')
  expect(when('bad value', 60)).toBe('?')
})

test('when gives "?" instead of throwing for a time shifted out of range or a NaN offset', () => {
  expect(when('+275760-09-13T00:00:00Z', 60)).toBe('?')
  expect(when('2026-01-01', NaN)).toBe('?')
  expect(when('2026-01-01T00:00:00Z', 0)).toBe(oldWhen('2026-01-01T00:00:00Z', 0))
})

test('2000 when calls take well under 50 ms', () => {
  when('2026-11-11T09:30:00Z', 0)
  // Fastest of 5 rounds, so a loaded machine stalling one round does not fail it.
  let best = Infinity
  for (let round = 0; round < 5; round++) {
    const start = Date.now()
    for (let i = 0; i < 2000; i++) when(new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString(), (i % 25) * 60 - 720)
    best = Math.min(best, Date.now() - start)
  }
  expect(best).toBeLessThan(50)
})
