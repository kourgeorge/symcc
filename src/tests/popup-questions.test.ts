// T-579: the lead's pop-up question (AskUserQuestion) also goes on the board, and whichever the owner answers first
// closes the other. popupCall is driven here with a fake next(e) (`open`), as register.tsx's tool.call hook calls it.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'
import { pause } from './fakes'
import { type Board, readBoard, openQuestions } from '../engine/board'
import { S, leadQueue, meanwhile } from '../engine/app/state'
import { runTool, allowAskedFiles } from '../engine/app/tools'
import { answerOnBoard, boardAnswered, popupCall } from '../engine/app/questions'
import { change } from '../engine/app/store'
import { answerCommand } from '../engine/app/answer'
import { taskAsks, rowExtra, liveNeeds, gitRequestQuestion } from '../engine/board'
import { CLAUDE_WORDS } from '../hosts/claude/host'
import { joinPicks } from '../engine/core/questions'

const ROOT = '/repo'
const ISO = '2026-11-18T10:00:00.000Z'

/** The fake Host with its board in memory, set up as the lead's session in Claude Code's words. */
function world() {
  const files = new Map<string, string>()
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
  })
  // a board answer would wake the lead at once: so any extra board update shows in toLead
  f.host.features = { ...f.host.features, wakeLead: 'now' }
  f.host.clock = { ...f.host.clock, after: (_ms, job) => (void Promise.resolve().then(job), { cancel: () => undefined }) }
  S.root = ROOT
  S.driving = true
  S.enabledNow = true
  S.W = CLAUDE_WORDS
  const board = (): Board => readBoard(files.get(`${ROOT}/${S.N.boardFile}`) ?? null).board
  const notices: (string | undefined)[] = []
  return { ...f, files, board, notices, notice: (t: string | undefined) => void notices.push(t) }
}

/** A fake next(e): the dialog, open until `answer` is called (or it is never answered). */
function dialog() {
  let calls = 0
  let answer: (answers: Record<string, string>) => void = () => undefined
  const shown = new Promise<{ ref: string; result: { questions: unknown; answers: Record<string, string> }; text: string }>(res => (answer = answers => res({ ref: 'r1', result: { questions: [], answers }, text: 'answered' })))
  return { open: () => (calls++, shown), answer: (a: Record<string, string>) => answer(a), calls: () => calls }
}

const ask = (question: string, labels: string[], more: Record<string, unknown> = {}) => ({ question, header: 'Pick', options: labels.map(label => ({ label })), multiSelect: false, ...more })

/** A task waiting for the owner with `extra` (a question, a file request), put on the board. */
async function waitingTask(host: never, extra: Record<string, unknown>) {
  const { question, options, asked_files, git, ...rest } = extra as { question?: string; options?: string[]; asked_files?: string[]; git?: { command: string; reason: string; places?: string[] } }
  const ask = git ? { by: "symcc", text: question ?? "git?", asked_at: ISO, git } : question !== undefined || asked_files ? { by: asked_files ? 'symcc' : 'worker', text: question ?? 'files?', asked_at: ISO, ...(options ? { options } : {}), ...(asked_files ? { files: asked_files } : {}) } : undefined
  const t = { id: 'T-1', title: 'Pick the color', details: '', files: ['a.ts'], status: 'waiting', note: '', priority: 1, after: [], attempts: 1, timeline: [], branch: null, created_at: ISO, updated_at: ISO, ...rest, ...(ask ? { ask } : {}) }
  await change(host, x => ({ ...x, tasks: [...x.tasks, t as never], next_id: 2 }))
}

test('a board answer first is returned as the pop-up answer, closes the Q-n, and sends the lead no extra update', async () => {
  const w = world()
  const d = dialog()
  const questions = [ask('Which color?', ['Red', 'Blue'])]
  const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
  await pause(0)
  expect(d.calls()).toBe(1)
  expect(openQuestions(w.board()).map(q => [q.id, q.text, q.options])).toEqual([['Q-1', 'Which color?', ['Red', 'Blue']]])
  expect(w.notices).toEqual(['or answer on the board (Q-1)'])
  expect(await answerOnBoard(w.host, 'Q-1', 'Blue')).toBe("Q-1 answered: Blue; the lead's pop-up got it")
  const out = (await r) as { result: unknown; context: string[] }
  expect(out.result).toEqual({ questions, answers: { 'Which color?': 'Blue' } })
  expect(out.context[0]).toContain('The owner answered on the symcc board (Q-1)')
  expect(w.board().questions![0]).toMatchObject({ answer: 'Blue', answered_by: 'board' })
  await pause(0)
  expect(w.toLead).toEqual([])
  // the dialog answering after that changes nothing
  d.answer({ 'Which color?': 'Red' })
  await pause(0)
  expect(w.board().questions![0]!.answer).toBe('Blue')
})

test('a dialog answer first closes the Q-n with it; a later board answer finds it closed', async () => {
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, d.open, w.notice)
  await pause(0)
  d.answer({ 'Which color?': 'Red' })
  const out = (await r) as unknown as { ref: string; result: { answers: Record<string, string> }; context: string[] }
  // core's own result, with what symcc did as context
  expect(out.ref).toBe('r1')
  expect(out.result.answers).toEqual({ 'Which color?': 'Red' })
  expect(out.context).toEqual(['symcc closed Q-1 on the board with the owner\'s answer "Red".'])
  expect(w.board().questions![0]).toMatchObject({ answer: 'Red', answered_by: 'chat' })
  expect(await answerOnBoard(w.host, 'Q-1', 'Blue')).toBe('Q-1 was already closed (answered in the chat: "Red")')
})

test("the lead's own open question with the same text is reused, not added again", async () => {
  const w = world()
  await runTool(w.host, 'question', { action: 'add', text: 'Which one?', options: ['A', 'B', 'C', 'D', 'E'] })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which one?', ['A', 'B', 'the rest on the board'])] }, d.open, w.notice)
  await pause(0)
  expect(w.board().questions!.length).toBe(1)
  expect(w.notices).toEqual(['or answer on the board (Q-1)'])
  await answerOnBoard(w.host, 'Q-1', 'E')
  expect(((await r) as { result: { answers: unknown } }).result.answers).toEqual({ 'Which one?': 'E' })
})

test('T-1794: a multiSelect pop-up question becomes a multiSelect Q-n; 3 picks on the board or in the pop-up close the other with all 3', async () => {
  // the board answers first with 3 picks: the pop-up gets "A, B, C", and so does the Q-n
  const w = world()
  const d = dialog()
  const questions = [ask('Which parts?', ['A', 'B', 'C', 'D'], { multiSelect: true })]
  const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
  await pause(0)
  expect(openQuestions(w.board()).map(q => [q.id, q.options, q.multiSelect])).toEqual([['Q-1', ['A', 'B', 'C', 'D'], true]])
  await answerOnBoard(w.host, 'Q-1', 'A, B, C')
  expect(((await r) as { result: unknown }).result).toEqual({ questions, answers: { 'Which parts?': 'A, B, C' } })
  expect(w.board().questions![0]).toMatchObject({ answer: 'A, B, C', answered_by: 'board', multiSelect: true })

  // the pop-up answers first with 3 picks: the Q-n closes with all 3
  const w2 = world()
  const d2 = dialog()
  const r2 = popupCall(w2.host, undefined, { questions }, d2.open, w2.notice)
  await pause(0)
  d2.answer({ 'Which parts?': 'A, B, C' })
  await r2
  expect(w2.board().questions![0]).toMatchObject({ id: 'Q-1', answer: 'A, B, C', answered_by: 'chat', multiSelect: true })

  // a single-choice pop-up question stays single-choice; the lead's own Q-n asked again with multiSelect turns multiSelect
  const w3 = world()
  void popupCall(w3.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, dialog().open, w3.notice)
  await pause(0)
  expect('multiSelect' in w3.board().questions![0]!).toBe(false)
  await runTool(w3.host, 'question', { action: 'add', text: 'Which size?', options: ['S', 'M', 'L'] })
  expect('multiSelect' in w3.board().questions![1]!).toBe(false)
  void popupCall(w3.host, undefined, { questions: [ask('Which size?', ['S', 'M', 'L'], { multiSelect: true })] }, dialog().open, w3.notice)
  await pause(0)
  expect(w3.board().questions!.map(q => [q.id, q.multiSelect])).toEqual([['Q-1', undefined], ['Q-2', true]])
  // the board file keeps the flag; an old question without it reads as single-choice
  expect(readBoard(JSON.stringify({ ...w3.board(), questions: [...w3.board().questions!, { id: 'Q-9', by: 'lead', text: 'Old?', options: ['Y', 'N'], asked_at: ISO }] })).board.questions!.map(q => q.multiSelect)).toEqual([undefined, true, undefined])
})

test('a call of several questions: the board must answer each; a multi-select answer comes comma-joined', async () => {
  const w = world()
  const d = dialog()
  const questions = [ask('Which color?', ['Red', 'Blue']), ask('Which parts?', ['Top', 'Side', 'Back'], { multiSelect: true })]
  const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
  await pause(0)
  expect(w.notices).toEqual(['or answer on the board (Q-1, Q-2)'])
  await answerOnBoard(w.host, 'Q-1', 'Blue')
  await answerOnBoard(w.host, 'Q-2', 'Top, Back')
  expect(((await r) as { result: unknown }).result).toEqual({ questions, answers: { 'Which color?': 'Blue', 'Which parts?': 'Top, Back' } })
  await pause(0)
  expect(w.toLead).toEqual([])

  // one answered on the board, then the dialog answers both: the board's answer stands for its question
  const w2 = world()
  const d2 = dialog()
  const r2 = popupCall(w2.host, undefined, { questions: [ask('Size?', ['S', 'M']), ask('Which parts?', ['Top', 'Side', 'Back'], { multiSelect: true })] }, d2.open, w2.notice)
  await pause(0)
  await answerOnBoard(w2.host, 'Q-1', 'M')
  d2.answer({ 'Size?': 'S', 'Which parts?': 'Top, Side' })
  const out = (await r2) as { context: string[] }
  expect(out.context).toEqual(['Q-1 was already answered on the board: "M" (that answer stands for it).', 'symcc closed Q-2 on the board with the owner\'s answer "Top, Side".'])
  expect(w2.board().questions!.map(q => q.answer)).toEqual(['M', 'Top, Side'])
})

test('closing the pop-up without an answer keeps the Q-n open, and a later board answer wakes the lead as usual', async () => {
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, d.open, w.notice)
  await pause(0)
  d.answer({})
  await r
  expect(openQuestions(w.board()).length).toBe(1)
  expect(await answerOnBoard(w.host, 'Q-1', 'Blue')).toBe('Q-1 answered: Blue; the lead will take it from here')
  await pause(0)
  expect(w.toLead.length).toBe(1)
})

test("a question about a task waiting for the owner is tied to that task's board question: no Q-n", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  // the board answers first (the task page's buttons call boardAnswered)
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('T-1 asks: red or blue?', ['Red', 'Blue'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  expect(w.board().questions ?? []).toEqual([])
  expect(w.notices).toEqual(['or answer on the board (T-1)'])
  expect(boardAnswered('T-1', 'Blue')).toBe(true)
  expect(((await r) as { result: { answers: unknown } }).result.answers).toEqual({ 'T-1 asks: red or blue?': 'Blue' })
  expect(boardAnswered('T-1', 'Blue')).toBe(false)

  // the dialog answers first: the answer goes into the task, as the board's answer would
  const d2 = dialog()
  const r2 = popupCall(w.host, undefined, { questions: [ask('T-1 asks: red or blue?', ['Red', 'Blue'], { header: 'T-1' })] }, d2.open, w.notice)
  await pause(0)
  d2.answer({ 'T-1 asks: red or blue?': 'Red' })
  const out = (await r2) as { context: string[] }
  expect(out.context[0]).toMatch(/^symcc put the owner's answer into T-1: /)
  const t = w.board().tasks[0]!
  expect(t.status).not.toBe('waiting')
  expect(t.timeline.map(h => h.text).join('\n')).toContain('Red')
})

test("a file request answered Allow in the pop-up allows the files; the lead hears it only in the pop-up's result, with no board update (T-968)", async () => {
  const w = world()
  await waitingTask(w.host as never, { asked_files: ['b.ts'], note: 'asks to change b.ts' })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('T-1 wants to change b.ts. Allow?', ['Allow', "Don't allow"], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  d.answer({ 'T-1 wants to change b.ts. Allow?': 'Allow' })
  expect(((await r) as { context: string[] }).context[0]).toContain('files allowed (b.ts)')
  expect(w.board().tasks[0]!.files).toContain('b.ts')
  expect(leadQueue).toEqual([])
  expect(meanwhile).toEqual([])
})

test("a worker's call and a question with no options are passed on untouched", async () => {
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, 'agent-1', { questions: [ask('Which color?', ['Red', 'Blue'])] }, d.open, w.notice)
  d.answer({ 'Which color?': 'Red' })
  const out = await r
  expect(out).toEqual({ ref: 'r1', result: { questions: [], answers: { 'Which color?': 'Red' } }, text: 'answered' })
  expect(w.notices).toEqual([])
  expect(w.files.has(`${ROOT}/${S.N.boardFile}`)).toBe(false)
  const d2 = dialog()
  const r2 = popupCall(w.host, undefined, { questions: [{ question: 'Anything else?', header: 'More', kind: 'text', options: [], multiSelect: false }] }, d2.open, w.notice)
  await pause(0)
  d2.answer({ 'Anything else?': 'no' })
  expect(await r2).toMatchObject({ ref: 'r1' })
  expect(w.notices).toEqual([])
  expect(w.board().questions ?? []).toEqual([])
})

test('picking "the rest on the board" in the pop-up is no answer: the Q-n or the task stays open for the board', async () => {
  const w = world()
  await runTool(w.host, 'question', { action: 'add', text: 'Which one?', options: ['A', 'B', 'C', 'D', 'E'] })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which one?', ['A', 'B', 'C', 'the rest on the board'])] }, d.open, w.notice)
  await pause(0)
  d.answer({ 'Which one?': 'the rest on the board' })
  expect(((await r) as { context: string[] }).context[0]).toContain('Q-1 stays open on the board')
  expect(openQuestions(w.board()).map(q => q.id)).toEqual(['Q-1'])
  expect(await answerOnBoard(w.host, 'Q-1', 'E')).toBe('Q-1 answered: E; the lead will take it from here')

  // a task's question: the task keeps waiting
  const w2 = world()
  await waitingTask(w2.host as never, { question: 'Which color?', options: ['Red', 'Blue', 'Green', 'Pink', 'Gray'] })
  const d2 = dialog()
  const r2 = popupCall(w2.host, undefined, { questions: [ask('T-1 asks: which color?', ['Red', 'Blue', 'Green', 'the rest on the board'], { header: 'T-1' })] }, d2.open, w2.notice)
  await pause(0)
  d2.answer({ 'T-1 asks: which color?': 'the rest on the board' })
  expect(((await r2) as { context: string[] }).context[0]).toContain('T-1 stays open on the board')
  expect(w2.board().tasks[0]!.status).toBe('waiting')
})

test('repeated or blank option labels are dropped before the board question is made', async () => {
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Same?', ['Yes', 'Yes'])] }, d.open, w.notice)
  await pause(0)
  // one real option left: no board question, the dialog opens as usual
  expect(d.calls()).toBe(1)
  expect(w.board().questions ?? []).toEqual([])
  d.answer({ 'Same?': 'Yes' })
  expect(await r).toMatchObject({ ref: 'r1' })

  const w2 = world()
  const d2 = dialog()
  const r2 = popupCall(w2.host, undefined, { questions: [ask('Which?', ['A', '  ', 'a ', 'A', 'B', 'the rest on the board'])] }, d2.open, w2.notice)
  await pause(0)
  expect(openQuestions(w2.board()).map(q => q.options)).toEqual([['A', 'a', 'B']])
  d2.answer({ 'Which?': 'B' })
  await r2
})

test("only a header that is exactly the task's id ties a pop-up to it; an id in the question text doesn't", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d = dialog()
  const q = 'Should I start the docs task first, while T-1 waits for you?'
  const r = popupCall(w.host, undefined, { questions: [ask(q, ['Yes, start it', 'No, wait'])] }, d.open, w.notice)
  await pause(0)
  // a Q-n of its own, not T-1's question
  expect(w.notices).toEqual(['or answer on the board (Q-1)'])
  d.answer({ [q]: 'Yes, start it' })
  expect(((await r) as { context: string[] }).context).toEqual(['symcc closed Q-1 on the board with the owner\'s answer "Yes, start it".'])
  const t = w.board().tasks[0]!
  expect(t.status).toBe('waiting')
  expect(t.details).not.toContain('Yes, start it')
  // a header with more than the id doesn't tie it either
  const d2 = dialog()
  const r2 = popupCall(w.host, undefined, { questions: [ask('Red or blue for it?', ['Red', 'Blue'], { header: 'T-1 color' })] }, d2.open, w.notice)
  await pause(0)
  expect(w.notices[1]).toBe('or answer on the board (Q-2)')
  d2.answer({})
  await r2
})

test('with an untied question in the call, a board answer is kept but the dialog stays open for the rest', async () => {
  const w = world()
  const d = dialog()
  const questions = [ask('Which color?', ['Red', 'Blue']), { question: 'Anything else to add?', header: 'More', kind: 'text', options: [], multiSelect: false }]
  const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
  let settled = false
  void r.then(() => (settled = true))
  await pause(0)
  expect(await answerOnBoard(w.host, 'Q-1', 'Blue')).toBe("Q-1 answered: Blue; the lead's pop-up got it")
  await pause(0)
  expect(settled).toBe(false)
  d.answer({ 'Which color?': 'Red', 'Anything else to add?': 'no' })
  const out = (await r) as unknown as { ref: string; result: { answers: Record<string, string> }; context: string[] }
  // the dialog's own result, with the board's answer for Q-1 in the context
  expect(out.ref).toBe('r1')
  expect(out.result.answers).toEqual({ 'Which color?': 'Red', 'Anything else to add?': 'no' })
  expect(out.context).toEqual(['Q-1 was already answered on the board: "Blue" (that answer stands for it).'])
  expect(w.board().questions![0]).toMatchObject({ answer: 'Blue', answered_by: 'board' })
  await pause(0)
  expect(w.toLead).toEqual([])
})

/** A fake next(e) whose dialog the owner answers by typing (only `response`, no answers). */
const typedDialog = (response: string) => {
  let answer = () => undefined as void
  const shown = new Promise<{ ref: number; result: { questions: unknown[]; answers: Record<string, string>; response: string }; text: string }>(res => (answer = () => res({ ref: 1, result: { questions: [], answers: {}, response }, text: 'x' })))
  return { open: () => shown, answer: () => answer() }
}

test("a typed answer (only response) answers a one-question call; with more the lead is told what is still open", async () => {
  const w = world()
  const d = typedDialog('Green please')
  const r = popupCall(w.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, d.open, w.notice)
  await pause(0)
  d.answer()
  const out = (await r) as unknown as { ref: number; context: string[] }
  expect(out.ref).toBe(1)
  expect(out.context).toEqual(['symcc closed Q-1 on the board with the owner\'s answer "Green please".'])
  expect(w.board().questions![0]).toMatchObject({ answer: 'Green please', answered_by: 'chat' })

  // a task's question: the typed words go into the task
  const w2 = world()
  await waitingTask(w2.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d2 = typedDialog('Green please')
  const r2 = popupCall(w2.host, undefined, { questions: [ask('T-1 asks: red or blue?', ['Red', 'Blue'], { header: 'T-1' })] }, d2.open, w2.notice)
  await pause(0)
  d2.answer()
  expect(((await r2) as { context: string[] }).context[0]).toMatch(/^symcc put the owner's answer into T-1: /)
  expect(w2.board().tasks[0]!.status).not.toBe('waiting')

  // two questions: which one the words answer is unknown, so both stay open and the lead is told
  const w3 = world()
  const d3 = typedDialog('Green, and the top')
  const r3 = popupCall(w3.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue']), ask('Which part?', ['Top', 'Side'])] }, d3.open, w3.notice)
  await pause(0)
  d3.answer()
  const out3 = (await r3) as { context: string[] }
  expect(out3.context.length).toBe(1)
  expect(out3.context[0]).toContain('Q-1, Q-2 still wait on the board')
  expect(openQuestions(w3.board()).map(q => q.id)).toEqual(['Q-1', 'Q-2'])
})

/** A fake next(e) whose dialog (or turn) ends without a result: `end` rejects it. */
function endedDialog() {
  let end: () => void = () => undefined
  const shown = new Promise<never>((_, rej) => (end = () => rej(new Error('aborted'))))
  return { open: () => shown, end: () => end() }
}

test('a board answer taken while the dialog waits reaches the lead once if the dialog ends without a result', async () => {
  const cases = [
    [ask('Which color?', ['Red', 'Blue']), { question: 'Anything else?', header: 'More', kind: 'text', options: [], multiSelect: false }],
    [ask('Which color?', ['Red', 'Blue']), ask('Which part?', ['Top', 'Side'])],
  ]
  for (const questions of cases) {
    const w = world()
    const d = endedDialog()
    const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
    await pause(0)
    expect(await answerOnBoard(w.host, 'Q-1', 'Blue')).toBe("Q-1 answered: Blue; the lead's pop-up got it")
    await pause(0)
    expect(w.toLead).toEqual([])
    d.end()
    await expect(r).rejects.toThrow('aborted')
    await pause(0)
    expect(w.toLead.length).toBe(1)
    expect(JSON.stringify(w.toLead)).toContain('The owner answered your question Q-1')
    expect(JSON.stringify(w.toLead)).toContain('Blue')
    // later board answers go the usual way, and Q-1's update is not sent again
    if (questions[1]!.options!.length) {
      await answerOnBoard(w.host, 'Q-2', 'Top')
      await pause(0)
      expect(w.toLead.length).toBe(2)
      expect(JSON.stringify(w.toLead).split('Q-1 (').length).toBe(2)
    }
  }

  // the dialog resolves after a board answer: the lead reads it in the result's context, with no board update too
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: cases[1]! }, d.open, w.notice)
  await pause(0)
  await answerOnBoard(w.host, 'Q-1', 'Blue')
  d.answer({ 'Which color?': 'Red', 'Which part?': 'Side' })
  expect(((await r) as { context: string[] }).context[0]).toContain('Q-1 was already answered on the board')
  await pause(0)
  expect(w.toLead).toEqual([])
})

// T-753: Claude Code's result when the owner turns the pop-up down
const REFUSAL = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."

/** A fake next(e) the owner turns down: it ends with the refusal as an error result. */
function refusedDialog() {
  let refuse: () => void = () => undefined
  const shown = new Promise<{ ref: number; result: string; text: string; isError: true }>(res => (refuse = () => res({ ref: 1, result: REFUSAL, text: REFUSAL, isError: true })))
  return { open: () => shown, refuse: () => refuse() }
}

test('T-753: a pop-up the owner turns down drops its Q-ns, and the lead is told their ids', async () => {
  const w = world()
  const d = refusedDialog()
  const questions = [ask('Which color?', ['Red', 'Blue']), ask('Which part?', ['Top', 'Side']), ask('Which size?', ['S', 'M'])]
  const r = popupCall(w.host, undefined, { questions }, d.open, w.notice)
  await pause(0)
  expect(openQuestions(w.board()).map(q => q.id)).toEqual(['Q-1', 'Q-2', 'Q-3'])
  d.refuse()
  const out = (await r) as unknown as { ref: number; isError: boolean; context: string[] }
  // the refusal itself still reaches the lead, with what symcc did as context
  expect(out.ref).toBe(1)
  expect(out.isError).toBe(true)
  expect(out.context).toEqual(['symcc dropped Q-1, Q-2, Q-3 from the board because the owner turned the pop-up down; ask again in the chat if it still matters.'])
  expect(openQuestions(w.board())).toEqual([])
  expect(w.board().questions!.map(q => [q.dropped, q.drop_note])).toEqual([0, 1, 2].map(() => [true, 'the owner turned the question down in the chat']))
  expect(await runTool(w.host, 'question', { action: 'drop', id: 'Q-2' })).toContain('dropped: the owner turned the question down in the chat')
  await pause(0)
  expect(w.toLead).toEqual([])
  expect(await answerOnBoard(w.host, 'Q-1', 'Red')).toContain('Q-1 was already closed')

  // a call refused before it opened ({ deny }) drops them too; the lead hears it in a note
  const w2 = world()
  const r2 = popupCall(w2.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, async () => ({ deny: 'no' }), w2.notice)
  expect(await r2).toEqual({ deny: 'no' })
  expect(openQuestions(w2.board())).toEqual([])
})

test('T-753: closed with no answer keeps the Q-ns open; answered closes them with the answer', async () => {
  const w = world()
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue']), ask('Which part?', ['Top', 'Side'])] }, d.open, w.notice)
  await pause(0)
  d.answer({})
  const out = (await r) as unknown as { context?: string[] }
  expect(out.context ?? []).toEqual([])
  expect(openQuestions(w.board()).map(q => q.id)).toEqual(['Q-1', 'Q-2'])

  const w2 = world()
  const d2 = dialog()
  const r2 = popupCall(w2.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, d2.open, w2.notice)
  await pause(0)
  d2.answer({ 'Which color?': 'Blue' })
  expect(((await r2) as { context: string[] }).context).toEqual(['symcc closed Q-1 on the board with the owner\'s answer "Blue".'])
  expect(w2.board().questions![0]).toMatchObject({ answer: 'Blue', answered_by: 'chat' })
  expect(w2.board().questions![0]!.dropped).toBe(undefined)
})

test("T-753: a turned-down pop-up tied to a task's own question leaves the task waiting", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d = refusedDialog()
  const r = popupCall(w.host, undefined, { questions: [ask('T-1 asks: red or blue?', ['Red', 'Blue'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  d.refuse()
  const out = (await r) as unknown as { ref: number; context?: string[] }
  expect(out.ref).toBe(1)
  expect(out.context ?? []).toEqual([])
  expect(w.board().questions ?? []).toEqual([])
  expect(w.board().tasks[0]!.status).toBe('waiting')
  expect(boardAnswered('T-1', 'Blue')).toBe(false)
})

/** A fake next(e) answered at once with `answers`, its text repeating them as Claude Code's does. */
const answeredWith = (answers: Record<string, string>) => async () => ({
  ref: 1,
  result: { questions: [], answers },
  text: `User has answered your questions: ${Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`).join(', ')}.`,
})

test('T-753: an answer or a question with the refusal words is an answer, not a turned-down pop-up', async () => {
  // the owner's answer has the words
  const w = world()
  const said = "No, the client doesn't want to proceed with that"
  const out = (await popupCall(w.host, undefined, { questions: [ask('Go on?', ['Yes', 'No'])] }, answeredWith({ 'Go on?': said }), w.notice)) as { context: string[] }
  expect(out.context).toEqual([`symcc closed Q-1 on the board with the owner's answer "${said}".`])
  expect(w.board().questions![0]).toMatchObject({ answer: said, answered_by: 'chat' })
  expect(w.board().questions![0]!.dropped).toBe(undefined)

  // the question has the words
  const w2 = world()
  const q = 'The tool use was rejected last time: retry?'
  const out2 = (await popupCall(w2.host, undefined, { questions: [ask(q, ['Yes', 'No'])] }, answeredWith({ [q]: 'Yes' }), w2.notice)) as { context: string[] }
  expect(out2.context).toEqual(['symcc closed Q-1 on the board with the owner\'s answer "Yes".'])
  expect(w2.board().questions![0]).toMatchObject({ answer: 'Yes', answered_by: 'chat' })
  expect(w2.board().questions![0]!.dropped).toBe(undefined)
})

test("T-753: a task-tied pop-up answered with the refusal words puts the answer into the task", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const said = "No: the client doesn't want to proceed"
  const q = 'T-1 asks: red or blue?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Red', 'Blue'], { header: 'T-1' })] }, answeredWith({ [q]: said }), w.notice)) as { context: string[] }
  expect(out.context[0]).toMatch(/^symcc put the owner's answer into T-1: /)
  const t = w.board().tasks[0]!
  expect(t.status).not.toBe('waiting')
  expect(t.timeline.map(h => h.text).join('\n')).toContain(said)
})

// T-801: the lead's wording of a task's question goes on the task and shows on the board in place of symcc's text
test("a tied pop-up for a file request puts the lead's wording on the task: it shows alone, the buttons stay, and it goes with the question", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'T-1 needs to change files outside its list: b.ts. Allow them?', asked_files: ['b.ts'], note: 'asks to change b.ts' })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('May T-1 touch b.ts?', ['Allow', "Don't allow"], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  const t = w.board().tasks[0]!
  // symcc's own text stays in the data; the lead's is next to it
  expect(t.ask?.text).toContain('needs to change files')
  expect(t.ask?.lead?.text).toBe('May T-1 touch b.ts?')
  const asks = taskAsks(t)!
  expect(asks.text).toBe('May T-1 touch b.ts?')
  expect(asks.choices).toEqual(['Allow', "Don't allow", 'Answer…'])
  expect(rowExtra(t, [t])).toBe('May T-1 touch b.ts?')
  const need = liveNeeds({ tasks: [t], questions: [] } as never, Date.now(), 200).find(x => x.id === 'T-1')!
  expect(need.segs.map(s => s.text).join('')).toContain('May T-1 touch b.ts?')
  // the Allow button's action still works, and the lead's text goes with the question
  d.answer({})
  void r
  await allowAskedFiles(w.host, 'T-1', true)
  const after = w.board().tasks[0]!
  expect(after.files).toContain('b.ts')
  expect(after.ask).toBeUndefined()
})

test('T-968: Allow from the board with a tied pop-up open gives the answer to the pop-up and sends no separate board update', async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'T-1 needs to change files outside its list: b.ts. Allow them?', asked_files: ['b.ts'] })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('May T-1 touch b.ts?', ['Allow', "Don't allow"], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  // what the board's Allow button (and OpenCode's panel) does
  await allowAskedFiles(w.host, 'T-1', true)
  const out = (await r) as { context: string[] }
  expect(out.context[0]).toContain('The owner answered on the symcc board (T-1)')
  expect(w.board().tasks[0]!.files).toContain('b.ts')
  await pause(0)
  await pause(0)
  expect(w.toLead.filter(t => t.includes('allowed b.ts'))).toEqual([])
})

test('T-968: Allow from the board with no pop-up open sends the lead one board update', async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'T-1 needs to change files outside its list: b.ts. Allow them?', asked_files: ['b.ts'] })
  await allowAskedFiles(w.host, 'T-1', true)
  await pause(0)
  await pause(0)
  expect(w.toLead.filter(t => t.includes('allowed b.ts')).length).toBe(1)
})

test("a worker's question with options shows the lead's question and options, an answer is that option's text, and the lead's text goes when answered", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d = dialog()
  void popupCall(w.host, undefined, { questions: [ask('Which color do you want for it?', ['Crimson', 'Navy'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  const t = w.board().tasks[0]!
  const asks = taskAsks(t)!
  expect(asks.text).toBe('Which color do you want for it?')
  expect(asks.choices).toEqual(['Crimson', 'Navy', 'Answer…'])
  await runTool(w.host, 'change', { task: 'T-1', answer: 'Navy' })
  const after = w.board().tasks[0]!
  expect(after.status).not.toBe('waiting')
  expect(after.ask).toBeUndefined()
  expect(after.timeline.map(h => h.text).join('\n')).toContain('Navy')
})

test("a tied pop-up keeps the task's waiting time, and a second one without options drops the first one's buttons", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d = dialog()
  void popupCall(w.host, undefined, { questions: [ask('Which color?', ['Crimson', 'Navy'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  expect(w.board().tasks[0]!.updated_at).toBe(ISO)
  expect(w.board().tasks[0]!.ask?.lead?.options).toEqual(['Crimson', 'Navy'])
  const d2 = dialog()
  void popupCall(w.host, undefined, { questions: [{ question: 'Tell me in your words', header: 'T-1', options: [], multiSelect: false }] }, d2.open, w.notice)
  await pause(0)
  const t = w.board().tasks[0]!
  expect(t.ask?.lead?.text).toBe('Tell me in your words')
  expect(t.ask?.lead?.options).toBeUndefined()
  expect(t.updated_at).toBe(ISO)
})

// T-801: the NEEDS YOU row keeps the lead's wording whole (the task id is not cut out of it)
test("the NEEDS YOU row for a more-time task shows the lead's text whole", () => {
  const t = { id: 'T-1', title: 'x', status: 'doing', live: { time_ask: 'over' }, ask: { by: 'symcc', text: 'more time?', asked_at: 'over', lead: { text: 'Give T-1 more time?' } }, started_at: new Date(Date.now() - 3600_000).toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as never
  const need = liveNeeds({ tasks: [t], questions: [] } as never, Date.now(), 200).find(x => x.id === 'T-1')
  expect(need?.segs.map(s => s.text).join('')).toBe('⚠ T-1 Give T-1 more time?')
})

/** An answered investigation in review (T-1), put on the board. */
async function answeredTask(host: never) {
  const t = { id: 'T-1', title: 'Why is the cache slow', details: 'Find out why.', files: [], status: 'review', kind: 'investigation', note: 'answered; waiting for you to read it', answer: 'It is never cleared.', priority: 1, after: [], attempts: 1, timeline: [{ at: ISO, text: 'try 1: answered: It is never cleared.' }], branch: 'symcc/T-1', created_at: ISO, updated_at: ISO }
  await change(host, x => ({ ...x, tasks: [...x.tasks, t as never], next_id: 2 }))
}

test('T-899: Ask more picked in the pop-up of an answered investigation never ends it Done: alone it stays in review and the lead asks for the question', async () => {
  const w = world()
  await answeredTask(w.host as never)
  const q = 'T-1 is answered: what now?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Keep as a note', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: 'Ask more' }), w.notice)) as { context: string[] }
  expect(out.context[0]).toMatch(/^The owner picked Ask more on T-1: symcc left it in review \(it is not done\)\. Ask the owner for their follow-up question now/)
  expect(out.context[0]).not.toMatch(/did not apply/)
  await pause(0)
  expect(w.board().tasks[0]!.status).toBe('review')
})

for (const label of ['Ask more?', 'Ask more (send it back with a question)', 'Ask more — a fresh try with your question', 'Ask moreover'])
  test(`T-899: the pop-up answer "${label}" is a bare Ask more: the task stays in review and the lead asks for the question`, async () => {
    const w = world()
    await answeredTask(w.host as never)
    const q = 'T-1 is answered: what now?'
    const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Keep as a note', label], { header: 'T-1' })] }, answeredWith({ [q]: label }), w.notice)) as { context: string[] }
    expect(out.context[0]).toMatch(/^The owner picked Ask more on T-1: symcc left it in review \(it is not done\)/)
    await pause(0)
    const t = w.board().tasks[0]!
    expect(t.status).toBe('review')
    expect(t.details).toBe('Find out why.')
  })

for (const [label, how] of [['Done', 'approve'], ['Analyze by leader', 'approve with analyze'], ['Keep as a note in repo', 'approve with keep_note']] as const)
  test(`T-1844: "${label}" picked in the pop-up of an answered investigation is ${how}`, async () => {
    const w = world()
    await answeredTask(w.host as never)
    const q = 'T-1 is answered: what now?'
    const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Analyze by leader', 'Keep as a note in repo', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: label }), w.notice)) as { context: string[] }
    expect(out.context[0]).toBe(`symcc is applying the owner's answer to T-1 (${how}); a board update says how it ends. Don't approve it again.`)
  })

for (const [label, how] of [['analyze by leader.', 'approve with analyze'], ['Keep as a note', 'approve with keep_note']] as const)
  test(`T-1846: "${label}" (the whole label, any case, punctuation after it) is still ${how}`, async () => {
    const w = world()
    await answeredTask(w.host as never)
    const q = 'T-1 is answered: what now?'
    const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Analyze by leader', 'Keep as a note in repo', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: label }), w.notice)) as { context: string[] }
    expect(out.context[0]).toBe(`symcc is applying the owner's answer to T-1 (${how}); a board update says how it ends. Don't approve it again.`)
  })

for (const label of ['Analyze the second option more deeply', 'Keep as a note but also check the cache'])
  test(`T-1846: a typed answer "${label}" is not a label pick: the investigation stays in review and is not approved`, async () => {
    const w = world()
    await answeredTask(w.host as never)
    const q = 'T-1 is answered: what now?'
    const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Analyze by leader', 'Keep as a note in repo', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: label }), w.notice)) as { context: string[] }
    expect(out.context[0]).toMatch(/symcc did not apply this answer to T-1: do it yourself/)
    expect(out.context[0]).not.toMatch(/approve/i)
    await pause(0)
    const t = w.board().tasks[0]!
    expect(t.status).toBe('review')
    expect(t.branch).toBe('symcc/T-1')
  })

test('T-1848: a typed "Done? not yet, first check the cache" on an answered investigation does not end it', async () => {
  const w = world()
  await answeredTask(w.host as never)
  const q = 'T-1 is answered: what now?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Analyze by leader', 'Keep as a note in repo', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: 'Done? not yet, first check the cache' }), w.notice)) as { context: string[] }
  expect(out.context[0]).toMatch(/symcc did not apply this answer to T-1: do it yourself/)
  expect(out.context[0]).not.toMatch(/approve\)/i)
  await pause(0)
  expect(w.board().tasks[0]!.status).toBe('review')
  expect(w.board().tasks[0]!.branch).toBe('symcc/T-1')
})

/** A finished (not investigation) task in review (T-1), put on the board. */
async function reviewTask(host: never) {
  const t = { id: 'T-1', title: 'Fix the cache', details: 'Clear it.', files: ['a.ts'], status: 'review', note: 'ready for review', priority: 1, after: [], attempts: 1, timeline: [{ at: ISO, text: 'try 1: done' }], branch: 'symcc/T-1', created_at: ISO, updated_at: ISO }
  await change(host, x => ({ ...x, tasks: [...x.tasks, t as never], next_id: 2 }))
}

test('T-1848: a typed "Approve once the Linux test passes" on a review task does not approve it', async () => {
  const w = world()
  await reviewTask(w.host as never)
  const q = 'T-1 is ready: approve?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Approve', 'Reject'], { header: 'T-1' })] }, answeredWith({ [q]: 'Approve once the Linux test passes' }), w.notice)) as { context: string[] }
  expect(out.context[0]).toMatch(/symcc did not apply this answer to T-1: do it yourself/)
  expect(out.context[0]).not.toMatch(/is applying/)
  await pause(0)
  expect(w.board().tasks[0]!.status).toBe('review')
  expect(w.board().tasks[0]!.branch).toBe('symcc/T-1')
})

for (const label of ['Approve', 'approve.'])
  test(`T-1848: the whole label "${label}" on a review task still approves it`, async () => {
    const w = world()
    await reviewTask(w.host as never)
    const q = 'T-1 is ready: approve?'
    const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Approve', 'Reject'], { header: 'T-1' })] }, answeredWith({ [q]: label }), w.notice)) as { context: string[] }
    expect(out.context[0]).toBe("symcc is applying the owner's answer to T-1 (approve); a board update says how it ends. Don't approve it again.")
  })

const GIT_ASK = { question: 'T-1 wants to run `git push --force origin feat`, which the guard refuses (git push). Allow it?', git: { command: 'git push --force origin feat', reason: 'git push' } }

test('T-1848: a typed "Allowing a force push is too risky, just push normally" on a git request does not allow it: it goes to the task as an answer', async () => {
  const w = world()
  await waitingTask(w.host as never, GIT_ASK)
  const q = 'T-1 wants to force push. Allow?'
  const typed = 'Allowing a force push is too risky, just push normally'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Allow', "Don't allow"], { header: 'T-1' })] }, answeredWith({ [q]: typed }), w.notice)) as { context: string[] }
  expect(out.context[0]).not.toContain('git command allowed')
  expect(out.context[0]).toContain("Don't send it again with symcc change")
  const t = w.board().tasks[0]! as { git_allows?: unknown; timeline: { text: string }[] }
  expect(t.git_allows).toBeUndefined()
  expect(t.timeline.map(h => h.text).join('\n')).toContain(typed)
})

test('T-1848: a typed "Allow it after you pull" on a file request does not allow the files: it goes to the task as an answer', async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'T-1 needs to change files outside its list: b.ts. Allow them?', asked_files: ['b.ts'] })
  const q = 'May T-1 touch b.ts?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Allow', "Don't allow"], { header: 'T-1' })] }, answeredWith({ [q]: 'Allow it after you pull' }), w.notice)) as { context: string[] }
  expect(out.context[0]).toContain("Don't send it again with symcc change")
  expect(w.board().tasks[0]!.files).toEqual(['a.ts'])
})

test('T-1848: the whole label "don\'t allow." on a git request still refuses it, and "Allow." on a file request still allows the files', async () => {
  const w = world()
  await waitingTask(w.host as never, GIT_ASK)
  const q = 'T-1 wants to force push. Allow?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Allow', "Don't allow"], { header: 'T-1' })] }, answeredWith({ [q]: "don't allow." }), w.notice)) as { context: string[] }
  expect(out.context[0]).toContain('T-1: git command not allowed')
  expect((w.board().tasks[0]! as { git_allows?: unknown }).git_allows).toBeUndefined()
  const w2 = world()
  await waitingTask(w2.host as never, { question: 'T-1 needs to change files outside its list: b.ts. Allow them?', asked_files: ['b.ts'] })
  const q2 = 'May T-1 touch b.ts?'
  await popupCall(w2.host, undefined, { questions: [ask(q2, ['Allow', "Don't allow"], { header: 'T-1' })] }, answeredWith({ [q2]: 'Allow.' }), w2.notice)
  expect(w2.board().tasks[0]!.files).toContain('b.ts')
})

test('T-899: Ask more with a question typed after it in the pop-up sends the task to todo with that question', async () => {
  const w = world()
  await answeredTask(w.host as never)
  const q = 'T-1 is answered: what now?'
  const out = (await popupCall(w.host, undefined, { questions: [ask(q, ['Done', 'Keep as a note', 'Ask more'], { header: 'T-1' })] }, answeredWith({ [q]: 'Ask more: a test question with a' }), w.notice)) as { context: string[] }
  expect(out.context[0]).toMatch(/^symcc put the owner's answer into T-1: /)
  const t = w.board().tasks[0]!
  expect(t.status).toBe('todo')
  expect(t.details).toContain('a test question with a')
})

test("T-1479: a git request answered Allow in the pop-up saves the command and sends the task back to work, as the board's button does", async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'T-1 wants to run `git push origin feat`, which the guard refuses (git push). Allow it?', git: { command: 'git push origin feat', reason: 'git push' } })
  const d = dialog()
  const q = 'T-1 wants to push. Allow?'
  const r = popupCall(w.host, undefined, { questions: [ask(q, ['Allow', "Don't allow"], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  d.answer({ [q]: 'Allow' })
  expect(((await r) as { context: string[] }).context[0]).toContain('git command allowed (git push origin feat)')
  const t = w.board().tasks[0]! as { status: string; git_allows?: unknown }
  expect(t.status).toBe('todo')
  expect(t.git_allows).toEqual([{ command: 'git push origin feat' }])
})

test('T-1490: a long git request shows in the pop-up and the lead\'s text with its end, the reason and "Allow it?"', async () => {
  const w = world()
  const command = `git add -A && git commit -m "${'word '.repeat(240).trim()}" && git push origin feat`
  const question = gitRequestQuestion('T-1', command, 'git push')
  await waitingTask(w.host as never, { question, git: { command, reason: 'git push' } })
  const a = taskAsks(w.board().tasks[0]! as never)!
  for (const text of [question, a.text]) {
    expect(text.length <= 1000).toBe(true)
    expect(text.startsWith('T-1 wants to run `git add -A && git commit -m "word word')).toBe(true)
    expect(text).toContain('…')
    expect(text.endsWith('word" && git push origin feat`, which the guard refuses (git push). Allow it?')).toBe(true)
  }
  expect(a.allow).toBe(true)
})

test('T-1504: a pop-up for a task the board already answered (or that is done) is not opened and adds no Q-n', async () => {
  const q = [ask('T-1 wants to run `git push`. Allow it?', ['Allow', "Don't allow"], { header: 'T-1' })]
  const git = { command: 'git push', reason: 'git push' }
  const files = { asked_files: ['b.ts'] }
  const recent = (kind: string) => [{ at: new Date().toISOString(), kind, text: 'x', from: 'board' }]
  const cases: [string, Record<string, unknown>][] = [
    ['git allowed, now todo', { status: 'todo', git, timeline: recent('git-allowed') }],
    ['git refused', { status: 'todo', git, timeline: recent('git-refused') }],
    ['git allowed, now doing', { status: 'doing', git, timeline: recent('git-allowed') }],
    ['file request allowed', { status: 'todo', ...files, timeline: recent('files-widened') }],
    ['file request refused', { status: 'todo', ...files, timeline: recent('files-refused') }],
    ['answered', { status: 'todo', timeline: recent('answer') }],
    ['done', { status: 'done', timeline: recent('answer') }],
  ]
  for (const [name, extra] of cases) {
    const w = world()
    // the board answer already cleared the ask: the task has no question any more
    await waitingTask(w.host as never, { status: extra.status, timeline: extra.timeline })
    const d = dialog()
    const out = (await popupCall(w.host, undefined, { questions: q }, d.open, w.notice)) as { result: { answers: Record<string, string> }; context: string[] }
    expect(`${name} ${d.calls()}`).toBe(`${name} 0`)
    expect(out.context[0]).toContain("T-1 doesn't wait for the owner any more")
    expect(out.result.answers[q[0]!.question]).toContain('symcc board task T-1')
    expect(openQuestions(w.board()).length).toBe(0)
    expect(w.notices).toEqual([])
  }
})

test('T-1516: a pop-up for a task that is not waiting opens and adds a Q-n when no board answer is recent', async () => {
  const old = [{ at: new Date(Date.now() - 11 * 60 * 1000).toISOString(), kind: 'answer', text: 'x' }]
  for (const status of ['failed', 'todo', 'paused', 'backlog', 'done']) {
    for (const timeline of [[], old]) {
      const w = world()
      await waitingTask(w.host as never, { status, timeline })
      const d = dialog()
      void popupCall(w.host, undefined, { questions: [ask('T-1 failed. Retry it?', ['Retry', 'Leave'], { header: 'T-1' })] }, d.open, w.notice)
      await pause(0)
      expect(`${status} ${d.calls()}`).toBe(`${status} 1`)
      expect(openQuestions(w.board()).length).toBe(1)
    }
  }
})

test('T-1529: a pop-up opens when the latest timeline entry is not a board answer (pop-up or lead answer, a failure after, a lead files change)', async () => {
  const at = new Date().toISOString()
  const cases: [string, Record<string, unknown>[]][] = [
    ['dialog answer then failed', [{ at, kind: 'answer', text: 'x' }, { at, kind: 'failed', text: 'try 1: x' }]],
    ['lead answer then failed', [{ at, kind: 'answer', text: 'x', by: 'lead' }, { at, kind: 'failed', text: 'try 1: x' }]],
    ['board answer then failed', [{ at, kind: 'answer', text: 'x', from: 'board' }, { at, kind: 'failed', text: 'try 1: x' }]],
    ['lead files change, no answer', [{ at, kind: 'files-widened', text: 'x', by: 'lead' }]],
  ]
  for (const [name, timeline] of cases) {
    const w = world()
    await waitingTask(w.host as never, { status: 'todo', timeline })
    const d = dialog()
    void popupCall(w.host, undefined, { questions: [ask('T-1 failed. Retry it?', ['Retry', 'Leave'], { header: 'T-1' })] }, d.open, w.notice)
    await pause(0)
    expect(`${name} ${d.calls()}`).toBe(`${name} 1`)
    expect(openQuestions(w.board()).length).toBe(1)
  }
})

test("T-1539: symcc's own progress lines (kind stage) after a recent board answer don't make the pop-up open", async () => {
  const at = new Date().toISOString()
  const old = new Date(Date.now() - 11 * 60 * 1000).toISOString()
  const started = { at, kind: 'stage', text: 'try 2: worker started', try: 2, step: 'worker-start' }
  const same = { at, kind: 'stage', text: "the owner's answer went to the same worker", try: 2 }
  const cases: [string, Record<string, unknown>[], number][] = [
    ['allow then worker started', [{ at, kind: 'git-allowed', text: 'x', from: 'board' }, started], 0],
    ['answer then same worker', [{ at, kind: 'answer', text: 'x', from: 'board' }, same], 0],
    ['answer, worker started, failed', [{ at, kind: 'answer', text: 'x', from: 'board' }, started, { at, kind: 'failed', text: 'try 2: x' }], 1],
    ['old answer then worker started', [{ at: old, kind: 'answer', text: 'x', from: 'board' }, { ...started, at: old }], 1],
  ]
  for (const [name, timeline, opens] of cases) {
    const w = world()
    await waitingTask(w.host as never, { status: 'doing', timeline })
    const d = dialog()
    void popupCall(w.host, undefined, { questions: [ask('T-1 wants to run `git push`. Allow it?', ['Allow', "Don't allow"], { header: 'T-1' })] }, d.open, w.notice)
    await pause(0)
    expect(`${name} ${d.calls()}`).toBe(`${name} ${opens}`)
    expect(openQuestions(w.board()).length).toBe(opens)
  }
})

test('T-1504: a pop-up for a task that still waits opens as before; one with no task header too', async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'red or blue?', options: ['Red', 'Blue'] })
  const d = dialog()
  void popupCall(w.host, undefined, { questions: [ask('T-1 asks: red or blue?', ['Red', 'Blue'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  expect(d.calls()).toBe(1)
  expect(w.notices).toEqual(['or answer on the board (T-1)'])

  const w2 = world()
  const d2 = dialog()
  void popupCall(w2.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'])] }, d2.open, w2.notice)
  await pause(0)
  expect(d2.calls()).toBe(1)
  expect(openQuestions(w2.board()).map(x => x.id)).toEqual(['Q-1'])

  // mixed: the gone task's question adds no Q-n, the other is linked as usual
  const w3 = world()
  await waitingTask(w3.host as never, { status: 'todo', timeline: [{ at: new Date().toISOString(), kind: 'answer', text: 'x', from: 'board' }] })
  const d3 = dialog()
  void popupCall(w3.host, undefined, { questions: [ask('T-1 gone?', ['A', 'B'], { header: 'T-1' }), ask('Which color?', ['Red', 'Blue'])] }, d3.open, w3.notice)
  await pause(0)
  expect(d3.calls()).toBe(1)
  expect(openQuestions(w3.board()).map(x => x.text)).toEqual(['Which color?'])
})

// T-1508: the owner's answer to a task's question on the board reaches the lead as a board update (not a "Meanwhile" line)
test('T-1508: /symcc-answer to a waiting task sends the lead one board update and no Meanwhile line', async () => {
  boardAnswered('T-1', '') // an earlier test's pop-up for T-1 may still be open
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  await answerCommand(w.host, '', 'T-1 Blue')
  for (let i = 0; i < 6; i++) await pause(0)
  expect(w.toLead.filter(t => t.includes('The owner answered T-1')).length).toBe(1)
  expect(meanwhile.length).toBe(0)
})

test('T-1508: with a lead pop-up open for the task, /symcc-answer gives the answer to the pop-up and sends no board update', async () => {
  const w = world()
  await waitingTask(w.host as never, { question: 'Red or blue?', options: ['Red', 'Blue'] })
  const d = dialog()
  const r = popupCall(w.host, undefined, { questions: [ask('Which color?', ['Red', 'Blue'], { header: 'T-1' })] }, d.open, w.notice)
  await pause(0)
  await answerCommand(w.host, '', 'T-1 Blue')
  const out = (await r) as { context: string[] }
  expect(out.context[0]).toContain('The owner answered on the symcc board (T-1)')
  await pause(0)
  await pause(0)
  expect(w.toLead.filter(t => t.includes('The owner answered T-1'))).toEqual([])
  expect(meanwhile.length).toBe(0)
})

test('T-1508: an answer that changes nothing (the task no longer waits) sends nothing', async () => {
  const w = world()
  await waitingTask(w.host as never, { status: 'doing' })
  await answerCommand(w.host, '', 'T-1 Blue')
  await pause(0)
  await pause(0)
  expect(w.toLead).toEqual([])
  expect(meanwhile.length).toBe(0)
})

test('T-1508: the "more time?" answer is sent to the lead as a board update too', async () => {
  const w = world()
  await waitingTask(w.host as never, { status: 'doing', live: { time_ask: ISO } })
  await answerCommand(w.host, '', 'T-1 10')
  await pause(0)
  await pause(0)
  expect(w.toLead.filter(t => t.includes('"more time?"')).length).toBe(1)
  expect(meanwhile.length).toBe(0)
})

// T-1805: the one shared joinPicks (core/questions.ts) every board sends a pick-several answer with: the picks in
// the question's option order (not the order ticked), then the owner's typed words last, joined with ", ".
test('joinPicks keeps the option order and puts the typed words last', () => {
  const options = ['red', 'green', 'blue']
  expect(joinPicks(options, ['blue', 'red'])).toBe('red, blue')
  expect(joinPicks(options, new Set(['blue', 'green']), '  and pink ')).toBe('green, blue, and pink')
  expect(joinPicks(options, [], 'only words')).toBe('only words')
  expect(joinPicks(options, ['not an option'])).toBe('')
})
