// T-1928: the tasks a chat message is about (core's messageTasks), for the VS Code chat's chips: each id the text names
// once, in order of first mention, only ids the board or the archive knows, a news line's own task first.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { messageTasks } from '../engine/core/board-file'

const known = new Set(['T-5', 'T-7', 'T-9', 'T-12'])

test('messageTasks finds each named task once, in order of first mention', () => {
  expect(messageTasks('T-12 and T-7, again T-12', undefined, known)).toEqual(['T-12', 'T-7'])
})

test('messageTasks leaves out an id that is not on the board or in the archive', () => {
  expect(messageTasks('T-12 and T-404', undefined, known)).toEqual(['T-12'])
  expect(messageTasks('nothing about a task here', undefined, known)).toEqual([])
  // a longer id is not cut to a known one
  expect(messageTasks('T-120 and XT-5', undefined, known)).toEqual([])
})

test("messageTasks puts a news line's own task first, then the others it names", () => {
  expect(messageTasks('Follow-up of T-9 and T-5', 'T-5', known)).toEqual(['T-5', 'T-9'])
  expect(messageTasks('', 'T-7', known)).toEqual(['T-7'])
})
