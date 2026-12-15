// T-1454: when a tool symcc needs to save can't start (Windows without Git's tools), the lead is told once, plainly.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost } from './fake-host'
import { S, leadQueue, saveProblem } from '../engine/app/state'
import { locked } from '../engine/app/store'

const NEEDS = "symcc on Windows needs Git for Windows' tools (mkdir, rm, mv, sh); install Git for Windows"

test('a save that cannot run its tools tells the lead once, with the reason', async () => {
  const { host } = fakeHost({
    run: async () => {
      throw new Error(NEEDS)
    },
  })
  S.root = '/proj'
  S.enabledNow = true
  await expect(locked(host, async () => 1)).rejects.toThrow('needs Git for Windows')
  expect(leadQueue.length).toBe(1)
  expect(leadQueue[0]).toContain("symcc can't save anything in this project")
  expect(leadQueue[0]).toContain(NEEDS)
  expect(saveProblem.reason).toBe(NEEDS)
  await expect(locked(host, async () => 1)).rejects.toThrow('needs Git for Windows')
  expect(leadQueue.length).toBe(1)
})
