// T-1715: serve's 2 s timer pumps when board.json was changed by another process (the MCP server), once per change.
import { test, expect } from 'bun:test'
import { boardChangedByOther } from '../main'

test('T-1715: a change by another process is pumped; serve\'s own save is not; the same change is pumped once', () => {
  // another process wrote it: mtime differs from serve's own last save
  expect(boardChangedByOther(200, 100, null)).toBe(true)
  // serve's own save
  expect(boardChangedByOther(100, 100, null)).toBe(false)
  // the same mtime a second tick: already pumped
  expect(boardChangedByOther(200, 100, 200)).toBe(false)
  // a later change is pumped again
  expect(boardChangedByOther(300, 100, 200)).toBe(true)
  // no board.json
  expect(boardChangedByOther(null, 100, null)).toBe(false)
  // serve has not saved yet
  expect(boardChangedByOther(200, null, null)).toBe(true)
})
