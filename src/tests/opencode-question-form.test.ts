// T-1360: in OpenCode the lead asks the owner's questions with OpenCode's own `question` form (buttons in the lead
// chat), not as numbered plain text. Claude Code's guide and notes stay as they were.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'
import { S } from '../engine/app/state'
import { runTool } from '../engine/app/tools'
import { leadGuide } from '../engine/app/manual'
import { workerQuestionText, secretFilesLeadText, reviewLeadText } from '../engine/app/finish'
import { overtimeLeadText } from '../engine/app/cleanup'
import { form } from '../engine/app/questions'
import { change } from '../engine/app/store'
import { type Board, readBoard } from '../engine/board'
import { ALL_FEATURES, SYMCC_WORDS, type HostWords } from '../engine/host'
import { CLAUDE_WORDS } from '../hosts/claude/host'

// OpenCode's words (src/hosts/opencode/host.ts OPENCODE_WORDS), copied so this test doesn't load the OpenCode host.
const OPENCODE_WORDS: HostWords = { tool: (name, tool) => `${name}_${tool}`, fileTools: 'read, edit and write', planMode: 'Plan', askPopup: '', updateWith: 'opencode' }
const OPENCODE_FEATURES = { ...ALL_FEATURES, panel: false, band: false, planMode: false, startQueue: false }

const ROOT = '/repo'
const ISO = '2026-11-18T10:00:00.000Z'

test('the OpenCode lead guide says to ask the owner with the question tool; the Claude Code guide does not', () => {
  S.W = { ...SYMCC_WORDS, ...OPENCODE_WORDS }
  expect(form()).toBe('question')
  const guide = leadGuide(OPENCODE_FEATURES)
  expect(guide).toContain('ask it in the chat with the question tool (one question per form, a short header, the same options as its choices; the owner can always type their own words)')
  expect(guide).toContain('you ask in the chat with the question tool, not as plain text: one question per form, a short header (the task id)')
  expect(guide).toContain('If they dismiss the form, put nothing in: the question stays on the board for them. If they answered on the board first (a "Meanwhile" line), don\'t ask again.')
  expect(guide).toContain('offer the four choices with the question tool (Done, Analyze by leader, Keep as a note in repo, Ask more')
  expect(guide).toContain('offer them with the question tool (one question, the options as its choices;')
  expect(guide).toContain('offering those choices with the question tool')
  expect(guide).toContain('- Question for the owner (with the question tool): the question in one sentence, a short header, the choices as buttons.')
  expect(guide.includes('numbered plain chat text')).toBe(false)
  expect(guide.includes('AskUserQuestion')).toBe(false)

  S.W = CLAUDE_WORDS
  expect(form()).toBe('')
  const claude = leadGuide()
  expect(claude.includes('with the question tool')).toBe(false)
  expect(claude).toContain('with AskUserQuestion')
  expect(workerQuestionText('T-2', 'Which one?', ['A', 'B']).includes('question tool')).toBe(false)
  expect(overtimeLeadText('T-3', 'Add search', 30).includes('question tool')).toBe(false)

  // a host with neither a pop-up nor OpenCode's form keeps numbered text; so does a chat app (S.chat)
  S.W = SYMCC_WORDS
  expect(form()).toBe('')
  expect(leadGuide(OPENCODE_FEATURES).includes('numbered plain chat text')).toBe(true)
  S.W = { ...SYMCC_WORDS, ...OPENCODE_WORDS }
  S.chat = 'telegram'
  expect(form()).toBe('')
  expect(leadGuide(OPENCODE_FEATURES).includes('with the question tool')).toBe(false)
})

test("the lead's notes for a worker's question, more time and a checker send-back name the question tool in OpenCode", () => {
  S.W = { ...SYMCC_WORDS, ...OPENCODE_WORDS }
  const q = workerQuestionText('T-5', 'Which one?', ['A', 'B'])
  expect(q).toContain('offering the options with the question tool (one question in the form, the options as its choices), plus "or answer on the board"')
  expect(q).toContain('Ask it with the question tool: one question per form, the header T-5, the options as its choices')
  expect(q).toContain('If they dismiss the form, put nothing in: the question stays on the board for them.')
  expect(q).toContain("If they answer on the board first (a \"Meanwhile\" line), don't ask again.")
  expect(q).not.toContain('numbered plain chat text')
  const t = overtimeLeadText('T-5', 'Add search', 30)
  expect(t).toContain('with the question tool')
  expect(t).toContain('the header T-5')
  expect(t).not.toContain('numbered plain chat text')
})

test('the secret-files and ready-for-review notes name the question tool in OpenCode, and stay as they were in Claude Code', () => {
  const t = { id: 'T-7', title: 'Add search', branch: null, role: 'general', attempts: 1 } as never
  const ask = 'T-7 only changed files that look like secrets: .env. Keep them?'
  S.W = CLAUDE_WORDS
  const claudeSecret = secretFilesLeadText('T-7', ask)
  const claudeReview = reviewLeadText(t, { ok: true, detail: '', review: true })
  expect(claudeSecret).toBe(`${ask} The task now waits for the owner. Ask them in the chat, plain and short (they can also answer on the board); put their answer into the task with ${S.N.name} change T-7 with answer: their words, or ${S.N.name} drop T-7.`)
  expect(claudeReview.includes('question tool')).toBe(false)
  expect(claudeReview.endsWith('approve then commits those edits with the task and runs the tests again.')).toBe(true)

  S.W = { ...SYMCC_WORDS, ...OPENCODE_WORDS }
  const opencodeSecret = secretFilesLeadText('T-7', ask)
  const opencodeReview = reviewLeadText(t, { ok: true, detail: '', review: true })
  for (const text of [opencodeSecret, opencodeReview]) {
    expect(text).toContain('Ask it with the question tool: one question per form, the header T-7')
    expect(text).toContain('If they dismiss the form, put nothing in: the question stays on the board for them.')
  }
  expect(opencodeSecret.startsWith(claudeSecret)).toBe(true)
  expect(opencodeReview.startsWith(claudeReview)).toBe(true)
})

/** The fake Host with its board in memory, and task T-1 waiting for the owner with `ask`. */
async function world(ask: Record<string, unknown>) {
  const files = new Map<string, string>()
  const f = fakeHost({
    session: { repo: async () => ({ root: ROOT }), root: async () => ROOT },
    fs: memoryFs(files),
    run: async argv => {
      const [cmd, ...rest] = argv
      if (cmd === 'ln') files.set(rest[1]!, files.get(rest[0]!) ?? '')
      if (cmd === 'mv') {
        files.set(rest[2]!, files.get(rest[1]!) ?? '')
        files.delete(rest[1]!)
      }
      return done()
    },
  })
  S.root = ROOT
  S.driving = true
  S.enabledNow = true
  S.W = { ...SYMCC_WORDS, ...OPENCODE_WORDS }
  const t = { id: 'T-1', title: 'Pick the color', details: '', files: ['a.ts'], status: 'waiting', note: '', priority: 1, after: [], attempts: 1, timeline: [], branch: null, created_at: ISO, updated_at: ISO, ask: { by: 'worker', text: 'Red or blue?', asked_at: ISO, ...ask } }
  await change(f.host, x => ({ ...x, tasks: [...x.tasks, t as never], next_id: 2 }))
  const board = (): Board => readBoard(files.get(`${ROOT}/${S.N.boardFile}`) ?? null).board
  return { ...f, board }
}

test("the owner's pick from the question form goes into the task as a chat answer", async () => {
  const w = await world({ options: ['Red', 'Blue'] })
  // what the lead does with the form's answer: symcc change with answer
  const r = await runTool(w.host, 'change', { task: 'T-1', answer: 'Blue' })
  expect(r).not.toContain('error')
  const t = w.board().tasks[0]!
  expect(t.status).toBe('todo')
  expect(t.details).toContain('Blue')
  // an answer on the board first: the same call changes nothing and says so
  const again = await runTool(w.host, 'change', { task: 'T-1', answer: 'Red' })
  expect(again).toContain('already answered')
  expect(w.board().tasks[0]!.details.includes(': Red')).toBe(false)
})

test('Allow or Not allow from the question form on a file request acts like the board buttons', async () => {
  const allow = await world({ by: 'symcc', text: 'T-1 needs to change files outside its list: b.ts. Allow them?', files: ['b.ts'] })
  await runTool(allow.host, 'change', { task: 'T-1', answer: 'Allow' })
  const t = allow.board().tasks[0]!
  expect(t.files).toContain('b.ts')
  expect(t.status).toBe('todo')

  const refuse = await world({ by: 'symcc', text: 'T-1 needs to change files outside its list: b.ts. Allow them?', files: ['b.ts'] })
  await runTool(refuse.host, 'change', { task: 'T-1', answer: "Don't allow" })
  const u = refuse.board().tasks[0]!
  expect(u.files).toEqual(['a.ts'])
  expect(u.status).toBe('waiting')
})
