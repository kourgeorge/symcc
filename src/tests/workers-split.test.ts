// T-603: board mode / stopping moved out of src/engine/app/workers.ts into board-mode.ts, and leftover / overtime
// cleanup into cleanup.ts (dropLeadUpdates and waitingOnOld moved too but stay private). Each name lives in one place only, so importers can't pick up a stale copy.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import * as workers from '../engine/app/workers'
import * as boardMode from '../engine/app/board-mode'
import * as cleanup from '../engine/app/cleanup'
import * as approveMod from '../engine/app/approve'
import * as watch from '../engine/app/watch'
import * as limits from '../engine/app/limits'
import * as finish from '../engine/app/finish'

const BOARD_MODE = ['haltWorkers', 'haltAll', 'stopWorker', 'setBoardMode', 'setSymcc', 'stopForQuit']
const CLEANUP = ['LIVE', 'stopOrphans', 'RELOAD_SETTLE_MS', 'cleanLeftoverTmp', 'timedOut', 'overtimeLeadText', 'askOvertime', 'wrapUp', 'answerOvertime']

test('T-603: board mode and stop functions come from board-mode.ts, cleanup ones from cleanup.ts, none from workers.ts', () => {
  for (const name of BOARD_MODE) {
    expect(name in boardMode).toBe(true)
    expect(name in workers).toBe(false)
  }
  for (const name of CLEANUP) {
    expect(name in cleanup).toBe(true)
    expect(name in workers).toBe(false)
  }
  // the main flow stays in workers.ts
  for (const name of ['pump', 'stopChecks', 'stoppedChecksText', 'onPurpose']) expect(name in workers).toBe(true)
})

// T-755: Approve / Merge now moved into approve.ts, the regular check and reload recovery into watch.ts. Both import
// workers.ts, never the other way, so endInvestigation (Done), fullAnswer and the restartCheckers group stay in workers.ts.
const APPROVE = ['mergeOutcome', 'approve', 'mergeWaiting', 'mergeFinished']
const WATCH = ['check', 'sendBackIdle', 'stoppedHandBack', 'seenEnded', 'ENDED_GRACE_MS', 'retryFileWaits']

test('T-755: approve and merge functions come from approve.ts, the regular check from watch.ts, none from workers.ts', () => {
  for (const name of APPROVE) {
    expect(name in approveMod).toBe(true)
    expect(name in workers).toBe(false)
  }
  for (const name of WATCH) {
    expect(name in watch).toBe(true)
    expect(name in workers).toBe(false)
  }
  for (const name of ['restartCheckers', 'checkAgain', 'mergeAgain', 'onPurpose', 'unclaimQueued']) expect(name in workers).toBe(true)
})

// T-1322: the time-limit helpers and shared check marks moved to limits.ts, finishing a try and settling its check to finish.ts.
// The imports go limits.ts <- finish.ts <- workers.ts: neither new file imports workers.ts (finish.ts reaches pump through limits.ts's startNext).
const LIMITS = ['OVER', 'withLimit', 'afterMs', 'everyMs', 'ranOverTry', 'timeoutTry', 'ranOverText', 'finishRanOver', 'markChecking', 'markFinishing', 'endCheck', 'stoppedBySymcc', 'notThisTry', 'sameTry']
const FINISH = ['finishWork', 'saveReport', 'endFailure', 'settle', 'holdForFiles', 'endInvestigation', 'fullAnswer', 'landIfMerged', 'waitIfBranchGone']

test('T-1322: limit helpers come from limits.ts, finish and settle from finish.ts, none from workers.ts', () => {
  for (const name of LIMITS) {
    expect(name in limits).toBe(true)
    expect(name in workers).toBe(false)
  }
  for (const name of FINISH) {
    expect(name in finish).toBe(true)
    expect(name in workers).toBe(false)
  }
})
