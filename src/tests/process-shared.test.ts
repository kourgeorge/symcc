// T-1437: processShared keeps one value per key on globalThis for every plugin copy; the "must be" texts come from the choice lists.
import { expect } from 'claude-code/testing'
import { processShared, isMap, isSet, isString } from '../engine/core/process-shared'
import { joinWords, quoted } from '../engine/core/text'
import { MODES, NOTIFY_CHOICES } from '../engine/core/board-file'
import { NOTIFY_MUST } from '../engine/core/on-off'
import { test } from './reset'

test('T-1437: two calls with the same key give the same value; a wrong type is replaced', () => {
  const key = '__symccTestProcessShared'
  const g = globalThis as unknown as Record<string, unknown>
  delete g[key]
  const a = processShared(key, isSet, () => new Set<string>())
  a.add('x')
  const b = processShared(key, isSet, () => new Set<string>())
  expect(b === a).toBe(true)
  expect([...b]).toEqual(['x'])
  g[key] = 'not a set'
  const c = processShared(key, isSet, () => new Set<string>())
  expect(c instanceof Set).toBe(true)
  expect(c.size).toBe(0)
  g[key] = new Set()
  expect(processShared(key, isMap, () => new Map()) instanceof Map).toBe(true)
  g[key] = 5
  expect(processShared(key, isString, () => 'id')).toBe('id')
  expect(processShared(key, isString, () => 'other')).toBe('id')
  delete g[key]
})

test('T-1437: the must-be texts read as before', () => {
  expect(NOTIFY_MUST).toBe('notify must be voice, sound 1, sound 2, sound 3, sound 4, sound 5, sound 6, sound 7 or off')
  expect(joinWords(quoted(MODES), 'or')).toBe('"paused", "review" or "auto"')
  expect(joinWords(quoted(NOTIFY_CHOICES), 'or')).toBe('"voice", "sound 1", "sound 2", "sound 3", "sound 4", "sound 5", "sound 6", "sound 7" or "off"')
})
