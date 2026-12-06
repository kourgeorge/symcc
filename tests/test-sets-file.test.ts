// T-1469: the test-set code (which test sets a merge runs for the changed files, and the file pattern matcher) moved
// out of hooks/core/board-file.ts into hooks/core/test-sets.ts. Each name lives in test-sets.ts only, and hooks/board.ts
// re-exports that very value (board-file.ts must not export it too: a name exported twice through `export *` is an error).
import { expect, test } from 'claude-code/testing'
import * as testSets from '../hooks/core/test-sets'
import * as boardFile from '../hooks/core/board-file'
import * as board from '../hooks/board'

const MOVED = ['hasTestSets', 'isProjectName', 'isTestSets', 'matchesPath', 'matchesWhen', 'mergeTestCount', 'skippedWhy', 'testCommandsFor', 'testCommandsOf', 'testPlan', 'testSetsOf', 'whenOf', 'whenWords']

test('T-1469: core/test-sets.ts exports the test-set names, and only those (projectOf stays private)', () => {
  expect(Object.keys(testSets).sort()).toEqual(MOVED)
})

test('T-1469: board-file.ts no longer exports them, and hooks/board.ts re-exports the same values from test-sets.ts', () => {
  const B = board as Record<string, unknown>
  const T = testSets as Record<string, unknown>
  for (const name of MOVED) {
    expect(name in boardFile).toBe(false)
    expect(B[name]).toBe(T[name])
  }
  // what stays in board-file.ts: the test time limit
  expect(boardFile.DEFAULT_TEST_MINUTES).toBe(10)
  expect(boardFile.testMinutesOf({})).toBe(10)
})
