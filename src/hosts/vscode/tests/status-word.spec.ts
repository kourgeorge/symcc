// T-1646 (moved here by T-1658): the Cursor host's status word says "waiting for the lead" for a file request the lead
// decides (ask.for_lead), and "waiting for you" once it is the owner's (Claude Code's words since T-1782). It lives here, not in src/tests/, so the Claude Code
// type check never pulls the Cursor host in.
import { test, expect } from 'bun:test'
import { emptyBoard } from '../../../engine/board'
import { addTask, patchTask } from '../../../engine/core/task'
import { makeAsk } from '../../../engine/core/questions'
import { statusWord } from '../view'

const now = Date.parse('2026-12-12T12:00:00Z')
const old = new Date(now - 5 * 3_600_000).toISOString()

function waiting(forLead: boolean) {
  let b = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Files', files: ['src/'], after: [] }, old)[0]
  const ask = makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', old, { files: ['README.md'], for_lead: forLead })
  b = patchTask(b, 'T-1', { status: 'waiting', ask, updated_at: old }, old)
  return b.tasks[0]!
}

test('T-1646: the status word names the lead for a lead-decided file request, and the owner otherwise', () => {
  expect(statusWord(waiting(true) as never, now)).toBe('waiting for the lead')
  expect(statusWord(waiting(false) as never, now)).toBe('waiting for you')
})
