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
