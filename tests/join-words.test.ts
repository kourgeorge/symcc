// T-1396: joinWords writes a list as "a", "a and b", "a, b and c" (or with "or").
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { joinWords } from '../engine/core/text'

test('joinWords joins 0, 1, 2 and 3 items with "and"', () => {
  expect(joinWords([])).toBe('')
  expect(joinWords(['a'])).toBe('a')
  expect(joinWords(['a', 'b'])).toBe('a and b')
  expect(joinWords(['a', 'b', 'c'])).toBe('a, b and c')
})

test('joinWords takes another last word, like "or"', () => {
  expect(joinWords([], 'or')).toBe('')
  expect(joinWords(['a'], 'or')).toBe('a')
  expect(joinWords(['a', 'b'], 'or')).toBe('a or b')
  expect(joinWords(['a', 'b', 'c'], 'or')).toBe('a, b or c')
})
