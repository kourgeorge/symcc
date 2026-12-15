// T-1668: waitsForLead / leadWaits are the one "waiting for the lead" check; statusWordOf names it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { type Board, emptyBoard, waitsForLead, leadWaits, statusWordOf } from '../engine/board'
import { addTask, patchTask } from '../engine/core/task'
import { makeAsk } from '../engine/core/questions'

const at = '2026-12-13T10:00:00.000Z'

test('waitsForLead is true only for a waiting task whose ask is for the lead', () => {
  const lead = makeAsk('symcc', 'more files?', at, { files: ['a.ts'], for_lead: true })
  const owner = makeAsk('symcc', 'more files?', at, { files: ['a.ts'] })
  expect(waitsForLead({ status: 'waiting', ask: lead })).toBe(true)
  expect(waitsForLead({ status: 'waiting', ask: owner })).toBe(false)
  expect(waitsForLead({ status: 'waiting', ask: null })).toBe(false)
  expect(waitsForLead({ status: 'todo', ask: lead })).toBe(false)
  expect(statusWordOf({ status: 'waiting', ask: lead })).toBe('waiting for the lead')
  expect(statusWordOf({ status: 'waiting', ask: owner })).toBe('waiting for you')
})

test('leadWaits lists the board tasks that wait for the lead', () => {
  const add = (b: Board, title: string) => addTask(b, { origin: { why: 'a test' }, title, files: ['src/'], after: [] }, at)
  let [b, t1] = add(emptyBoard(), 'one')
  let t2
  ;[b, t2] = add(b, 'two')
  ;[b] = add(b, 'three')
  b = patchTask(b, t1.id, { status: 'waiting', ask: makeAsk('symcc', 'q', at, { files: ['a.ts'], for_lead: true }) }, at)
  b = patchTask(b, t2.id, { status: 'waiting', ask: makeAsk('symcc', 'q', at, { files: ['a.ts'] }) }, at)
  expect(leadWaits(b).map(t => t.id)).toEqual([t1.id])
})
