// T-409: the lead's questions for the owner that are not about one task live on the board (board.questions), so
// they don't scroll away in the chat: "Questions for you" in the panel, a count in the band,
// "needs you" once, a board answer wakes the lead at once with an act-on-it block (T-434), and a chat answer closes it through the tool.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { fakeHost, memoryFs, done } from './fake-host'
import { ran, readText, entry, pause } from './fakes'
import { inProject } from './project'
import { type Board, emptyBoard, readBoard, statusLine, boardText, addQuestion, answerQuestion, openQuestions, askedForYou, NEEDS_YOU_MARK } from '../engine/board'
import { boardAnswerLine } from '../engine/core/questions'
import { S, sayQueue, meanwhile } from '../engine/app/state'
import { runTool, TOOLS } from '../engine/app/tools'
import { leadGuide } from '../engine/app/manual'
import { answerOnBoard } from '../engine/app/questions'
import { SYMCC_WORDS } from '../engine/host'
import { CLAUDE_WORDS } from '../hosts/claude/host'
import { tellLead, noteForLead } from '../engine/app/tell'
import { vsHref, mdLink } from '../hosts/claude/ui/vscode'

const ROOT = '/repo'
const ISO = '2026-11-18T10:00:00.000Z'

/** The fake Host with its files in memory (the board's lock and its save through a temp file work), and the status lines it showed. */
function world() {
  const files = new Map<string, string>()
  const status: (string | undefined)[] = []
  const f = fakeHost({
    session: { repo: async () => ({ root: ROOT }), root: async () => ROOT },
    fs: memoryFs(files),
    run: async argv => {
      const [cmd, ...rest] = argv
      if (cmd === 'ln') {
        if (files.has(rest[1]!)) return done({ exitCode: 1, stderr: 'File exists' })
        files.set(rest[1]!, files.get(rest[0]!) ?? '')
      }
      if (cmd === 'mv') {
        files.set(rest[2]!, files.get(rest[1]!) ?? '')
        files.delete(rest[1]!)
      }
      if (cmd === 'rm') for (const p of rest.filter(x => !x.startsWith('-'))) files.delete(p)
      return done()
    },
    ui: { status: text => void status.push(text) },
  })
  S.root = ROOT
  S.driving = true
  S.enabledNow = true
  const board = (): Board => readBoard(files.get(`${ROOT}/${S.N.boardFile}`) ?? null).board
  return { ...f, files, status, board }
}

const call = (host: unknown, args: Record<string, unknown>) => runTool(host as never, 'question', args as never)

// T-570: with a pop-up question tool the add reply says to ask with it too (at most 4 options); with none, numbered text.
test('the add reply says to ask with the pop-up when the host has one, else as numbered plain chat text', async () => {
  const w = world()
  S.W = SYMCC_WORDS
  const plain = await call(w.host, { action: 'add', text: 'Raise the version?', options: ['Yes', 'No'] })
  expect(plain).toContain('offering the options as numbered plain chat text, plus "or answer on the board"')
  expect(plain).not.toContain('pop-up')
  S.W = CLAUDE_WORDS
  const popup = await call(w.host, { action: 'add', text: 'Add a scout?', options: ['Yes', 'No'] })
  expect(popup).toContain('offering the options with AskUserQuestion, with the same question text: symcc ties that pop-up to Q-2')
  expect(popup).not.toContain('numbered plain chat text')
  expect(popup).not.toContain('you can close the pop-up')
  const many = await call(w.host, { action: 'add', text: 'Which one?', options: ['A', 'B', 'C', 'D', 'E'] })
  expect(many).toContain('show the first 3 plus "the rest on the board"')
})

test('a question the lead adds is saved on the board, shown to the panel, in the status line, and says "needs you" once', async () => {
  const w = world()
  const said = await call(w.host, { action: 'add', text: 'Raise the version?', options: ['Yes', 'No', 'Later'] })
  expect(said).toContain('added Q-1 "Raise the version?"')
  expect(said).toContain('Ask it briefly in the chat too')
  const q = w.board().questions?.[0]
  expect(q).toMatchObject({ id: 'Q-1', text: 'Raise the version?', options: ['Yes', 'No', 'Later'] })
  expect(q?.asked_at).toBeTruthy()
  expect(q?.answer).toBeUndefined()
  // the panel's view has the open question; the status line has no count and no "⚠" of its own (T-748: the band lists it)
  expect((w.panel.view() as { questions?: unknown[] }).questions).toEqual([q])
  expect(w.status.at(-1)).toMatch(/^⏵ auto merge · drives here/)
  expect(w.status.at(-1)).not.toContain('question')
  // the same "needs you" as a waiting task, once per question
  expect(sayQueue).toEqual([`${NEEDS_YOU_MARK}Q-1`])
  await call(w.host, { action: 'add', text: 'Add a docs scout?', options: ['Yes', 'No'] })
  expect(sayQueue).toEqual([`${NEEDS_YOU_MARK}Q-1`, `${NEEDS_YOU_MARK}Q-2`])
  expect(w.status.at(-1)).not.toContain('⚠')
  // the list action and the board tool's text show them
  expect(await call(w.host, { action: 'list' })).toContain('Open questions for the owner (2):\n- Q-1 Raise the version? (Yes | No | Later)')
  expect(await runTool(w.host, 'board', {})).toContain('Questions for you (2):')
})

// T-1801: leads with no pop-up (VS Code, Copilot, chat mode) ask pick-several questions through the question tool
test('T-1801: the question tool adds a multiSelect question with multiSelect true; a notice or a plain add never gets it', async () => {
  const w = world()
  S.W = SYMCC_WORDS
  expect((TOOLS().find(t => t.name === 'question')!.inputSchema as { properties: Record<string, unknown> }).properties.multiSelect).toMatchObject({ type: 'boolean' })
  const said = await call(w.host, { action: 'add', text: 'Which parts?', options: ['A', 'B', 'C'], multiSelect: true })
  expect(said).toContain('The owner may pick more than one: the answer is their picks joined with ", " (e.g. "A, B").')
  await call(w.host, { action: 'add', text: 'Which color?', options: ['Red', 'Blue'] })
  await call(w.host, { action: 'notice', text: 'Tests on main are broken', multiSelect: true })
  await call(w.host, { action: 'add', text: 'Go?', options: ['Yes', 'No'], multiSelect: 'yes' })
  expect(w.board().questions!.map(q => [q.id, q.multiSelect])).toEqual([['Q-1', true], ['Q-2', undefined], ['Q-3', undefined], ['Q-4', undefined]])
  expect(w.board().questions![2]!.notice).toBe(true)
  // the owner's picks come back as one answer
  expect(await answerOnBoard(w.host, 'Q-1', 'A, C')).toContain('Q-1 answered: A, C')
  expect(w.board().questions![0]).toMatchObject({ answer: 'A, C', answered_by: 'board', multiSelect: true })
  expect(leadGuide()).toContain('multiSelect true when the owner may pick several')
})

test('a question needs a text and 2 to 6 options', async () => {
  const w = world()
  await expect(call(w.host, { action: 'add', text: 'Go?', options: ['Yes'] })).rejects.toThrow('options: give 2 to 6 short choices')
  await expect(call(w.host, { action: 'add', text: 'Go?', options: ['1', '2', '3', '4', '5', '6', '7'] })).rejects.toThrow('got 7')
  await expect(call(w.host, { action: 'add', text: '  ', options: ['Yes', 'No'] })).rejects.toThrow('text is missing')
  expect(w.board().questions).toBeUndefined()
})

test('answering on the board closes the question and wakes the lead at once with an act-on-it block (T-434)', async () => {
  const w = world()
  // a host that wakes the lead at once; its timer runs the job a moment later
  w.host.features = { ...w.host.features, wakeLead: 'now' }
  w.host.clock = { ...w.host.clock, after: (_ms, job) => (void Promise.resolve().then(job), { cancel: () => undefined }) }
  await call(w.host, { action: 'add', text: 'Raise the version?', options: ['Yes', 'No'] })
  expect(await answerOnBoard(w.host, 'Q-1', 'Yes')).toBe('Q-1 answered: Yes; the lead will take it from here')
  const q = w.board().questions![0]!
  expect(q).toMatchObject({ answer: 'Yes', answered_by: 'board' })
  expect(openQuestions(w.board())).toEqual([])
  // gone from the panel's list and the status line, kept in the file as timeline
  expect((w.panel.view() as { questions?: unknown[] }).questions).toBeUndefined()
  expect(w.status.at(-1) ?? '').not.toContain('question')
  // with nothing else happening on the board: one board update right away, the answer in its own block
  await pause(0)
  expect(w.toLead).toEqual([`[${S.N.name}] Board update:\n\nThe owner answered your question Q-1 ("Raise the version?"): Yes. The question is closed. Act on it.\n\nLead: decide what happens next on the board (use the ${S.N.name} tools), then tell the owner briefly.\nReply shape: one line per task ("✓ T-5  merged   what it means"); a routine update with no news is one short line at most.`])
  expect(w.toLead[0]).not.toContain('Meanwhile')
  expect(meanwhile).toEqual([])
  // other owner actions still come only as Meanwhile lines: no message of their own, at the top of the next update
  noteForLead('The owner approved T-1')
  await pause(0)
  expect(w.toLead.length).toBe(1)
  expect(meanwhile).toEqual(['The owner approved T-1'])
  tellLead(w.host, 'T-3 was merged.')
  await pause(0)
  expect(w.toLead.length).toBe(2)
  expect(w.toLead[1]).toContain('Meanwhile (nothing to answer):\n- The owner approved T-1\n\nT-3 was merged.')
  // the lead closing it again from the chat changes nothing and says the board answer was used
  expect(await call(w.host, { action: 'answer', id: 'Q-1', answer: 'No' })).toBe('Q-1 was already closed (answered on the board: "Yes"); nothing changed. Use that answer and tell the owner it was taken.')
  expect(w.board().questions![0]!.answer).toBe('Yes')
})

test('an answer in the chat closes the question through the tool; drop takes one back', async () => {
  const w = world()
  await call(w.host, { action: 'add', text: 'Raise the version?', options: ['Yes', 'No'] })
  await call(w.host, { action: 'add', text: 'Add a scout?', options: ['Yes', 'No'] })
  expect(await call(w.host, { action: 'answer', id: 'q1', answer: 'Yes, to 0.4' })).toBe('Q-1 closed with the owner\'s answer: "Yes, to 0.4" (1 question for you still open)')
  expect(w.board().questions![0]).toMatchObject({ answer: 'Yes, to 0.4', answered_by: 'chat' })
  expect(await call(w.host, { action: 'drop', id: 'Q-2' })).toBe('Q-2 dropped; it is off the board')
  expect(openQuestions(w.board())).toEqual([])
  expect(await call(w.host, { action: 'list' })).toContain('- Q-1 Raise the version?: answered in the chat: "Yes, to 0.4"')
  await expect(call(w.host, { action: 'answer', id: 'Q-9', answer: 'x' })).rejects.toThrow('Q-9 is not on the board')
  // a new question never reuses a number
  expect(await call(w.host, { action: 'add', text: 'Again?', options: ['Yes', 'No'] })).toContain('added Q-3')
})

test('the board file keeps questions as they were and drops broken entries', () => {
  const [b] = addQuestion(emptyBoard(), 'Go?', ['Yes', 'No'], ISO)
  const [b2] = answerQuestion(b, 'Q-1', 'No', 'board', ISO)
  const text = JSON.stringify({ ...b2, questions: [...b2.questions!, { id: 'nope' }, null] })
  const r = readBoard(text)
  expect(r.board.questions).toEqual(b2.questions)
  expect(r.board.next_question).toBe(2)
  // a board with no questions stays without the fields
  expect('questions' in readBoard(JSON.stringify(emptyBoard())).board).toBe(false)
  // an open question keeps the status line on an empty board, with no "⚠" of symcc's own (T-748: the band names it)
  expect(statusLine({ tasks: [], questions: b.questions }, true)).toBe('⏵ auto merge · drives here')
  expect(statusLine({ tasks: [], questions: b2.questions }, true)).toBeUndefined()
  expect(boardText(b2)).not.toContain('Questions for you')
})

test('the lead guide says every question for the owner that is not about one task goes on the board', () => {
  const guide = leadGuide()
  expect(guide).toContain('Put every question for the owner that isn\'t about one task')
  expect(guide).toContain('on the board with symcc question')
  expect(guide).toContain('ask it briefly in the chat too')
  expect(guide).toContain('Never leave a question only in the chat')
  expect(guide).toContain('close it with symcc question action answer')
  expect(TOOLS().map(t => t.name)).toContain('question')
})

// ---------------- the panel and the band ----------------

const PANE = {
  plugin: 'symcc',
  component: 'Pane',
  requestId: 'symcc-panel',
  props: { title: 'symcc board · symcc', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const BAND = {
  plugin: 'symcc',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 100, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const

const task = (id: string, status: string, title: string) => ({ id, title, origin: { by: 'owner', why: 'x', at: '' }, merge_into: 'main', details: '', files: [], status, note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, created_at: '', updated_at: '' })

/** Seeds the plugin's state values; once the plugin writes one, the kit's own store answers it. */
function stateOf(on: On, seed: Record<string, unknown>) {
  const written = new Set<string>()
  on('state.set', (_, e, next) => (written.add(e.key), next(e)))
  inProject(on)
  on('state.get', (_, e, next) => (written.has(e.key) ? next(e) : e.key in seed ? { value: { value: seed[e.key], version: 1 } } : e.key === 'tab' ? { value: { value: 'tasks', version: 1 } } : next(e)))
}

/** The board's files (keyed by their end); what is written is kept in `written`. */
function fakeFiles(on: On, files: Record<string, string | null>) {
  const written: Record<string, string> = {}
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : next(e)))
  on('fs.list', (_, e, next) => (fileOf(e.path) ? { value: [entry('board.json')] } : next(e)))
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', (_, e) => ((written[e.path] = String(e.text)), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('process.run', () => ({ value: ran() }))
  inProject(on)
  return written
}

test('the panel lists the open questions above the tasks; a button answers one and it leaves the list', async ($, on) => {
  const [b] = addQuestion({ ...emptyBoard(), tasks: [task('T-1', 'todo', 'Docs')] as never }, 'Raise the version?', ['Yes', 'No'], ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // "Questions for you (1)" comes before the tasks
  const tree = JSON.stringify(await ui.drawn())
  expect(tree.indexOf('Questions for you (1)')).toBeGreaterThan(-1)
  expect(tree.indexOf('Questions for you (1)')).toBeLessThan(tree.indexOf('Docs'))
  expect(await ui.find({ type: 'Text', text: /Raise the version\?/ })).toBeDefined()
  // the question row and the task row start at the first column, no indent (T-556)
  expect((await ui.find({ key: 'Q-1' }))!.text).toMatch(/^Q-1 +\? Raise the version\?/)
  expect((await ui.find({ key: 'T-1' }))!.text).toMatch(/^T-1 /)
  // its page: the question, one button per option plus Answer…
  await ui.press({ key: 'Q-1' })
  expect(await ui.find({ type: 'Text', text: /Question for you/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^asks: $/ })).toBeDefined()
  expect((await ui.find({ key: 'choice-1' }))?.props.label).toBe('Yes')
  expect((await ui.find({ key: 'choice-2' }))?.props.label).toBe('No')
  expect((await ui.find({ key: 'choice-3' }))?.props.label).toBe('Answer…')
  // T-651: numbered lines, as Claude Code's question pop-up, Answer… the last one
  expect([(await ui.find({ key: 'choice-1' }))?.text, (await ui.find({ key: 'choice-2' }))?.text, (await ui.find({ key: 'choice-3' }))?.text]).toEqual(['1. Yes', '2. No', '3. Answer…'])
  expect((await ui.find({ key: 'choice-key-1' }))?.props.hotkey).toBe('1')
  expect(await ui.find({ type: 'Text', text: 'keys 1-3 pick a choice' })).toBeDefined()
  // told once: the bottom key list has only b back (T-513)
  expect(JSON.stringify(await ui.drawn()).match(/pick/g)?.length).toBe(1)
  expect(await ui.find({ type: 'Text', text: ' answer' })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await ui.press({ key: 'choice-3' })
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  await ui.press({ key: 'answer-cancel' })
  // a button is the answer: the question is closed on the board (the lead's board update for it is checked
  // above, in "answering on the board ..."), and the panel goes back to the list, where it is gone
  await ui.press({ key: 'choice-1' })
  const saved = Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text))
  expect(saved.length).toBe(1)
  expect(saved[0].questions[0]).toMatchObject({ id: 'Q-1', answer: 'Yes', answered_by: 'board' })
  // the press doesn't wait for the toast and the way back after the save
  for (let i = 0; i < 100 && !toasts.length; i++) await pause(10)
  expect(toasts).toEqual([JSON.stringify({ text: 'symcc: Q-1 answered: Yes; the lead will take it from here' })])
  expect(await ui.find({ type: 'Text', text: /Questions for you/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Docs/ })).toBeDefined()
  await ui.unmount()
})

test("T-651: a question's page with long options shows them as numbered lines inside the box; a click on any line answers", async ($, on) => {
  const options = ["Invalid: doctor and run reject it (scout's suggestion)", 'Unlimited: run until another cap stops it']
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'What should a cap of 0 mean?', options, ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const answers = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text).questions[0].answer)
  // the terminal, 44 columns: 40 inside the box; each option wraps under its text, never past the border
  const term = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 44 }, surface: 'terminal' })
  const keys = ['choice-1', 'choice-1-line-2', 'choice-2', 'choice-2-line-2', 'choice-3']
  const shown: string[] = []
  for (const key of keys) shown.push(String((await term.find({ key }))?.text))
  expect(shown).toEqual(['1. Invalid: doctor and run reject it', "   (scout's suggestion)", '2. Unlimited: run until another cap', '   stops it', '3. Answer…'])
  expect(shown.every(l => l.length <= 40)).toBe(true)
  expect((await term.find({ key: 'choice-key-2' }))?.props.hotkey).toBe('2')
  await term.press({ key: 'choice-2-line-2' })
  expect(answers()).toEqual([options[1]])
  await term.unmount()
})

test("T-651: on desktop and mobile each long option is one native Button labelled \"1. …\" (it wraps by itself); a press answers", async ($, on) => {
  const options = ["Invalid: doctor and run reject it (scout's suggestion)", 'Unlimited: run until another cap stops it']
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'What should a cap of 0 mean?', options, ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const answers = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text).questions[0].answer)
  // mobile first: the press on desktop (the last) answers the question, and its page then goes away
  for (const surface of ['mobile', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 44 }, surface })
    const buttons = (await ui.findAll({ type: 'Button' })).filter(x => /^choice-\d/.test(String(x.props.key ?? '')))
    expect(buttons.map(x => [x.props.key, x.props.label]), surface).toEqual([
      ['choice-1', `1. ${options[0]}`],
      ['choice-2', `2. ${options[1]}`],
      ['choice-3', '3. Answer…'],
    ])
    expect(await ui.find({ key: 'choice-1-line-2' }), surface).toBeUndefined()
    expect((await ui.find({ key: 'choice-key-2' }))?.props.hotkey, surface).toBe('2')
    if (surface === 'desktop') {
      await ui.press({ key: 'choice-2' })
      expect(answers()).toEqual([options[1]])
    }
    await ui.unmount()
  }
})

test("T-651: in VS Code a question's options are numbered link lines, one under the other; a click on one answers", async ($, on) => {
  const options = ["Invalid: doctor and run reject it (scout's suggestion)", 'Unlimited: run until another cap stops it']
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'What should a cap of 0 mean?', options, ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const vs = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await vs.find({ key: 'vs-answers' }))?.props.flexDirection).toBe('column')
  for (const [i, c] of options.entries()) {
    const line = await vs.find({ key: `choice-${i + 1}` })
    expect([line?.type, line?.props.text]).toEqual(['Markdown', mdLink(`${i + 1}. ${c}`, vsHref('choice', String(i + 1)))])
  }
  // the keyboard: key 2 belongs to a hidden Button (a Markdown link can't take the focus) that sends the same answer
  const key2 = await vs.find({ key: 'choice-key-2' })
  expect([key2?.type, key2?.props.hotkey]).toEqual(['Button', '2'])
  expect((await vs.find({ key: 'vs-choice-keys' }))?.props.display).toBe('none')
  await vs.press({ key: 'choice-1', link: { href: vsHref('choice', '1') } })
  const saved = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text))
  expect(saved().map(x => x.questions[0].answer)).toEqual([options[0]])
  await vs.unmount()
})

test('T-1794: a multiSelect question\'s page ticks several options and Send picks sends them together', async ($, on) => {
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'Which parts?', ['A', 'B', 'C', 'D'], ISO, true)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(String((e as { text?: string }).text)), { value: undefined }))
  const answers = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text).questions[0].answer)
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const labels = async () => Promise.all([1, 2, 3, 4, 5, 6].map(async i => (await term.find({ key: `choice-${i}` }))?.props.label))
  expect(await labels()).toEqual(['[ ] A', '[ ] B', '[ ] C', '[ ] D', 'Send picks', 'Answer…'])
  // Send picks with nothing ticked sends nothing
  await term.press({ key: 'choice-5' })
  expect(answers()).toEqual([])
  for (let i = 0; i < 100 && !toasts.length; i++) await pause(10)
  expect(toasts).toEqual(['symcc: pick one or more options first'])
  // ticking does not send; a second press unticks
  await term.press({ key: 'choice-3' })
  await term.press({ key: 'choice-2' })
  await term.press({ key: 'choice-4' })
  await term.press({ key: 'choice-4' })
  await term.press({ key: 'choice-1' })
  expect(await labels()).toEqual(['[x] A', '[x] B', '[x] C', '[ ] D', 'Send picks', 'Answer…'])
  expect(answers()).toEqual([])
  await term.press({ key: 'choice-5' })
  expect(answers()).toEqual(['A, B, C'])
  await term.unmount()
})

test('T-1794: in VS Code a multiSelect question\'s numbered links tick options and Send picks sends them together', async ($, on) => {
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'Which parts?', ['A', 'B', 'C', 'D'], ISO, true)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const answers = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text).questions[0].answer)
  const vs = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await vs.find({ key: 'choice-1' }))?.props.text).toBe(mdLink('1. [ ] A', vsHref('choice', '1')))
  expect((await vs.find({ key: 'choice-5' }))?.props.text).toBe(mdLink('5. Send picks', vsHref('choice', '5')))
  for (const i of [1, 2, 4]) await vs.press({ key: `choice-${i}`, link: { href: vsHref('choice', String(i)) } })
  expect((await vs.find({ key: 'choice-4' }))?.props.text).toBe(mdLink('4. [x] D', vsHref('choice', '4')))
  await vs.press({ key: 'choice-5', link: { href: vsHref('choice', '5') } })
  expect(answers()).toEqual(['A, B, D'])
  await vs.unmount()
})

test('T-1794: own words typed on a multiSelect question go after the picks; a single-choice question answers at the first press', async ($, on) => {
  const [b1] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'Which parts?', ['A', 'B', 'C'], ISO, true)
  const [b] = addQuestion(b1, 'Which color?', ['Red', 'Blue'], ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: 'Q-1', view: { shape: 'view-1', value: view } })
  const written = fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  on('ui.toast', () => ({ value: undefined }))
  const saved = () => Object.entries(written).filter(([p]) => /board\.json\..*\.tmp$/.test(p)).map(([, text]) => JSON.parse(text).questions as { id: string; answer?: string }[])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'choice-1' })
  await ui.press({ key: 'choice-3' })
  await ui.press({ key: 'choice-5' })
  await ui.input({ key: 'answer', text: 'and the lid' })
  expect(saved().at(-1)!.find(q => q.id === 'Q-1')?.answer).toBe('A, C, and the lid')
  await ui.unmount()
  // the single-choice question: its options have no marks, and a press answers
  const one = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await one.press({ key: 'Q-2' })
  expect([(await one.find({ key: 'choice-1' }))?.props.label, (await one.find({ key: 'choice-3' }))?.props.label]).toEqual(['Red', 'Answer…'])
  await one.press({ key: 'choice-2' })
  expect(saved().at(-1)!.find(q => q.id === 'Q-2')?.answer).toBe('Blue')
  await one.unmount()
})

test('the band says "2 questions for you" and lists them in the warning color, also with no task on the board', async ($, on) => {
  const [b1] = addQuestion(emptyBoard(), 'Raise the version?', ['Yes', 'No'], ISO)
  const [b2] = addQuestion(b1, 'Add a scout?', ['Yes', 'No'], ISO)
  on('state.get', () => ({ value: { value: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'auto', questions: b2.questions } }, version: 1 } }))
  on('ui.render', ($, e) => $.ui.resolve(e).Text({ children: 'engine' }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^ ⚠ 2 questions for you: Q-1 Raise the version\?$/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Text', text: /^ ⚠ Q-2 Add a scout\?$/ }))?.props.color).toBe('warning')
  // the mode is on the first line now (T-776), the questions under it
  expect(await ui.find({ type: 'Text', text: /^ ⏵ auto merge/ })).toBeUndefined()
  await ui.unmount()
})

test('the act-on-it block adds a full stop only when the answer has no end mark of its own (T-434)', () => {
  const q = { id: 'Q-3', by: 'lead' as const, text: 'Raise the version?', options: [], asked_at: ISO }
  const start = 'The owner answered your question Q-3 ("Raise the version?"): '
  const end = ' The question is closed. Act on it.'
  expect(boardAnswerLine({ ...q, answer: 'Yes' })).toBe(`${start}Yes.${end}`)
  expect(boardAnswerLine({ ...q, answer: 'Yes, raise it to 0.5.' })).toBe(`${start}Yes, raise it to 0.5.${end}`)
  expect(boardAnswerLine({ ...q, answer: 'Why?' })).toBe(`${start}Why?${end}`)
  expect(boardAnswerLine({ ...q, answer: 'Do it now!' })).toBe(`${start}Do it now!${end}`)
})

test("a question's page tells the answer keys once: the dim line under the buttons, not the bottom key list (terminal, desktop, mobile)", async ($, on) => {
  const [b] = addQuestion({ ...emptyBoard(), tasks: [] as never }, 'Raise the version?', ['Yes', 'No'], ISO)
  const view = { tasks: b.tasks, working: [], scouts: [], mode: 'auto', questions: b.questions }
  stateOf(on, { opened: b.questions![0]!.id, view: { shape: 'view-1', value: view } })
  fakeFiles(on, { '/board.json': JSON.stringify(b), '/board.lock': null })
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const tree = JSON.stringify(await ui.drawn())
    expect(tree, surface).toContain('Question for you')
    expect(tree.match(/pick/g)?.length, surface).toBe(1)
    expect(tree, surface).toContain('keys 1-3 pick a choice')
    expect(tree, surface).not.toContain('" answer"')
    await ui.unmount()
  }
})

// T-1241: a notice is a question with one Got it button; it stays until the owner marks it read.
test('T-1241: a notice has one Got it choice, counts in the band text and Needs you, and stays open', async () => {
  const w = world()
  const said = await call(w.host, { action: 'notice', text: 'Tests on main are broken' })
  expect(said).toContain('added notice Q-1')
  expect(said).toContain('never closes on its own')
  const q = w.board().questions![0]!
  expect(q).toMatchObject({ id: 'Q-1', text: 'Tests on main are broken', options: ['Got it'], notice: true })
  expect(sayQueue).toEqual([`${NEEDS_YOU_MARK}Q-1`])
  expect((w.panel.view() as { questions?: unknown[] }).questions).toEqual([q])
  expect(askedForYou([q])).toBe('1 notice for you')
  expect(askedForYou([q, { notice: undefined }])).toBe('1 question and 1 notice for you')
  expect(boardText(w.board())).toContain('Questions for you (1):\n  Q-1 notice: Tests on main are broken')
  expect(await call(w.host, { action: 'list' })).toContain('Q-1 notice: Tests on main are broken')
  await expect(call(w.host, { action: 'notice', text: ' ' })).rejects.toThrow('text is missing')
  // time passing closes nothing
  await pause(50)
  expect(openQuestions(w.board()).map(x => x.id)).toEqual(['Q-1'])
})

test('T-1241: Got it on the board closes the notice and the lead hears it was read', async () => {
  const w = world()
  w.host.features = { ...w.host.features, wakeLead: 'now' }
  w.host.clock = { ...w.host.clock, after: (_ms, job) => (void Promise.resolve().then(job), { cancel: () => undefined }) }
  await call(w.host, { action: 'notice', text: 'The guard now auto-allows reads in project repos' })
  await answerOnBoard(w.host, 'Q-1', 'Got it')
  expect(w.board().questions![0]).toMatchObject({ answer: 'Got it', answered_by: 'board' })
  expect(w.board().questions![0]!.answered_at).toBeTruthy()
  expect(openQuestions(w.board())).toEqual([])
  await pause(0)
  expect(w.toLead[0]).toContain('The owner read notice Q-1 (The guard now auto-allows reads in)')
})

test('T-1241: the lead closes a notice from the chat with answer read', async () => {
  const w = world()
  await call(w.host, { action: 'notice', text: 'A release renamed your branches' })
  expect(await call(w.host, { action: 'answer', id: 'Q-1', answer: 'read' })).toBe('notice Q-1 closed: the owner read it')
  expect(w.board().questions![0]).toMatchObject({ answer: 'read', answered_by: 'chat' })
  expect(openQuestions(w.board())).toEqual([])
  expect(await call(w.host, { action: 'list' })).toContain('Q-1 A release renamed your branches: read in the chat')
})
