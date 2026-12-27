// T-957: symcc's GitHub Copilot CLI host (src/hosts/copilot/), run on a fake joinSession and a fake session (no Copilot at
// all), with files in memory and a fake git, as the shared fake Host does: the extension joins with symcc's lead tools
// (named "symcc_<tool>", skipPermission) and its /symcc commands, a tool call reaches symcc's toolCall and answers its
// text, Copilot's own sub-agents are refused the lead's tools, /symcc writes the text board to the timeline
// (session.log), each prompt gets the lead's guide, and a board update wakes the lead with session.send (enqueue, and
// immediate when urgent). With no SDK given for the agents, a start is "not ready" (the agents: copilot-agents.test.ts).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { memoryFs, done } from './fake-host'
import { addTask, emptyBoard, boardText, shortHome, type Board } from '../engine/board'
import { S, heard, toolName } from '../engine/app/state'
import { TOOLS } from '../engine/app/tools'
import { COMMANDS, toolCall, toolCheck, leadGuideText, notLeadText } from '../engine/app/symcc'
import { tellLead, noteForLead } from '../engine/app/tell'
import { load } from '../engine/app/store'
import { notReadyYet } from '../engine/host'
import { startCopilot } from '../hosts/copilot/extension'
import { COPILOT_FEATURES, AGENTS_NOT_BUILT } from '../hosts/copilot/host'
import { leadSend, SYMCC_SOURCE, NOT_JOINED, copilotLead } from '../hosts/copilot/lead'
import type { CpJoinOptions, CpSend, CpSession, CpSessionEvent, CpTool } from '../hosts/copilot/sdk'
import { ROUTINE_LEAD_WINDOW_MS } from '../engine/app/tell'

const ROOT = '/repo'
const ISO = '2026-11-18T10:00:00.000Z'

/** A fake Copilot: joinSession keeps what the extension registers; the session records its sends and timeline lines. */
function fakeCopilot() {
  const joined: CpJoinOptions[] = []
  const sends: CpSend[] = []
  const logs: string[] = []
  const handlers: ((e: CpSessionEvent) => void)[] = []
  const session: CpSession = {
    sessionId: 'cp-1',
    send: async m => (sends.push(m), `msg-${sends.length}`),
    log: async text => void logs.push(text),
    on: h => (handlers.push(h), () => void handlers.splice(handlers.indexOf(h), 1)),
  }
  /** the session says `e` to everyone listening */
  const emit = (e: CpSessionEvent) => {
    for (const h of [...handlers]) h(e)
  }
  const joinSession = async (o: CpJoinOptions) => (joined.push(o), session)
  return { joined, sends, logs, session, joinSession, emit, handlers }
}

/** The program parts: files in memory, a git that says /repo is a repository, `mv` and `rm` on the files, timers kept. */
function fakeSystem(files: Map<string, string>) {
  const timers: { ms: number; fn: () => void }[] = []
  const timer = { cancel: () => undefined }
  return {
    timers,
    system: {
      fs: memoryFs(files),
      env: async () => undefined,
      run: async (argv: readonly string[]) => {
        const [cmd, ...rest] = argv
        if (cmd === 'git' && rest[0] === 'rev-parse') return done({ stdout: rest.includes('--show-toplevel') ? `${ROOT}\n` : rest.includes('--show-cdup') ? '\n' : rest.includes('HEAD') ? 'abc\n' : 'true\n' })
        const args = rest.filter(a => !a.startsWith('-'))
        if (cmd === 'mv') {
          const [from, to] = args as [string, string]
          if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
          files.set(to, files.get(from)!)
          files.delete(from)
        }
        if (cmd === 'rm') for (const a of args) files.delete(a)
        return done()
      },
      clock: {
        after: (ms: number, fn: () => void) => (timers.push({ ms, fn }), timer),
        every: () => timer,
        sleep: async () => undefined,
      },
    },
  }
}

/** A project with a board (one task, paused so nothing starts), the extension started on it. */
async function started() {
  const files = new Map<string, string>()
  files.set(`${ROOT}/.git`, '')
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Add search', details: 'Done when: a test shows it.', files: ['src/'] }, ISO)
  const board: Board = { ...b, mode: 'paused' }
  files.set(`${ROOT}/.symcc/board.json`, JSON.stringify(board, null, 2) + '\n')
  const cp = fakeCopilot()
  const sys = fakeSystem(files)
  const run = await startCopilot({ joinSession: cp.joinSession, dir: ROOT, system: sys.system, pluginRoot: '/plugin' })
  const opts = cp.joined[0]!
  const tool = (name: string) => opts.tools!.definitions!.find(t => t.name === name) as CpTool
  const command = (name: string) => opts.commands!.find(c => c.name === name)!
  /** fires the board update's timer (tellLead sends after 1.5 s) */
  const fireLeadTimer = () => {
    for (const t of sys.timers.splice(0)) if (t.ms === 1500) t.fn()
  }
  return { ...cp, ...sys, files, run, opts, tool, command, fireLeadTimer }
}

test('the Copilot extension joins with every lead tool (symcc_<name>, its schema, skipPermission) and every /symcc command, and starts the engine', async () => {
  const w = await started()
  expect(w.joined.length).toBe(1)
  const defs = w.opts.tools!.definitions!
  expect(defs.map(t => t.name)).toEqual(TOOLS().map(t => `symcc_${t.name}`))
  expect(defs.map(t => t.name)).toContain('symcc_rules')
  for (const t of TOOLS()) {
    const d = w.tool(`symcc_${t.name}`)
    expect(d.description).toBe(t.description)
    expect(d.parameters).toEqual({ ...t.inputSchema })
    expect(d.skipPermission).toBe(true)
  }
  // no workers yet, so no ask_owner
  expect(defs.some(t => t.name === 'symcc_ask_owner')).toBe(false)
  // every one of COMMANDS
  const names = COMMANDS(COPILOT_FEATURES).map(c => c.name)
  expect(w.opts.commands!.map(c => c.name)).toEqual(names)
  expect(w.opts.commands!.map(c => c.name)).toContain('symcc')
  // no command's description sends the owner to a panel Copilot doesn't have
  expect((w.command('symcc').description ?? '').includes('panel')).toBe(false)
  expect(typeof w.opts.hooks?.handlers?.onUserPromptSubmitted).toBe('function')
  expect(w.run.host.features).toEqual(COPILOT_FEATURES)
  expect(await w.run.host.session.id()).toBe('copilot-cp-1')
  expect(S.startupDone).toBe(true)
  expect(S.root).toBe(ROOT)
  await w.run.end()
})

test('a Copilot tool call reaches symcc\'s toolCall and answers its text; add changes the board; a Copilot sub-agent is refused the lead\'s tools', async () => {
  const w = await started()
  const inv = (agentId?: string) => ({ sessionId: 'cp-1', toolCallId: 'c1', toolName: 'x', arguments: {}, ...(agentId ? { agentId } : {}) })
  const r = await w.tool('symcc_board').handler({ task: 'T-1' }, inv())
  expect(r).toBe(((await toolCall(w.run.host, toolName('board'), undefined, { task: 'T-1' })) as { result: string }).result)
  expect(String(r)).toContain('Add search')
  const added = await w.tool('symcc_add').handler({ title: 'From Copilot', details: 'Done when: a test shows it.', why: 'a test', origin_by: 'owner' }, inv())
  expect(String(added)).toContain('T-2')
  expect((await load(w.run.host)).tasks.map(t => t.title)).toContain('From Copilot')
  // one of Copilot's own sub-agents (the built-in task tool) is not the lead
  expect(await w.tool('symcc_board').handler({}, inv('task-agent-1'))).toEqual({ textResultForLlm: notLeadText('board'), resultType: 'failure', error: notLeadText('board') })
  await w.run.end()
})

test('T-977: the lead\'s joined session has onPreToolUse, and it judges the lead as Claude Code and OpenCode do (toolCall and toolCheck with no agent id)', async () => {
  const w = await started()
  const hook = w.opts.hooks?.handlers?.onPreToolUse
  expect(typeof hook).toBe('function')
  const calls: { toolName: string; toolArgs: unknown }[] = [
    // ordinary lead calls
    { toolName: 'view', toolArgs: { path: 'README.md' } },
    { toolName: 'edit', toolArgs: { path: 'src/a.ts', old_str: 'a', new_str: 'b' } },
    // calls an agent is refused or has rewritten; the lead's rules (as in the other hosts) let them go on unchanged
    { toolName: 'bash', toolArgs: { command: 'cd / && ls' } },
    { toolName: 'write_bash', toolArgs: { shellId: 's1', input: 'ls\n' } },
    { toolName: 'mcp_fs_write', toolArgs: { path: '/repo/README.md' } },
    { toolName: 'apply_patch', toolArgs: '*** Begin Patch\n*** Update File: README.md\r\n*** End Patch' },
  ]
  for (const c of calls) {
    const out = await hook!({ ...c, sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
    // what the other hosts' lead hooks run: toolCall (here "copilot:<tool>") and toolCheck, both with no agent id
    const call = await toolCall(w.run.host, `copilot:${c.toolName}`, undefined, {})
    const check = await toolCheck(w.run.host, undefined, { path: `${ROOT}/README.md` })
    const other = call && 'deny' in call ? { permissionDecision: 'deny', permissionDecisionReason: call.deny } : check ? { permissionDecision: 'deny', permissionDecisionReason: check } : undefined
    expect(out).toEqual(other)
    // and no shell wrap: the lead's command is never rewritten
    expect(JSON.stringify(out ?? null).includes('modifiedArgs')).toBe(false)
  }
  // one of Copilot's own sub-agents in the lead's session still gets the lead's rules here (no worker shell wrap)
  expect(await hook!({ toolName: 'bash', toolArgs: { command: 'ls' }, agentId: 'task-agent-1' }, { sessionId: 'cp-1' })).toBe(undefined)
  await w.run.end()
})

test('/symcc writes the text board to the Copilot timeline (session.log) and sends nothing to the lead', async () => {
  const w = await started()
  await w.command('symcc').handler({ sessionId: 'cp-1', command: '/symcc', commandName: 'symcc', args: '' })
  const text = w.logs.at(-1)!
  expect(text).toContain('T-1')
  expect(text).toContain('Add search')
  expect(text).toBe(boardText(await load(w.run.host), Date.now(), shortHome(S.root, S.home), S.N.name, undefined, {}, S.version))
  expect(w.sends.length).toBe(0)
  // /symcc tasks lists the tasks and points at /symcc; the removed board and tasks commands are not registered
  await w.command('symcc').handler({ sessionId: 'cp-1', command: '/symcc tasks', commandName: 'symcc', args: 'tasks' })
  expect(w.logs.at(-1)!.includes('/symcc opens the board')).toBe(true)
  expect(w.opts.commands!.some(c => c.name === `symcc-${'board'}` || c.name === `symcc-${'tasks'}`)).toBe(false)
  // a task's command takes its args
  await w.command('symcc-task').handler({ sessionId: 'cp-1', command: '/symcc-task T-1', commandName: 'symcc-task', args: ' T-1 ' })
  expect(w.logs.at(-1)!).toContain('Add search')
  // T-1976: no saved report yet, so no formatted-page line
  expect(w.logs.at(-1)!.includes('Formatted:')).toBe(false)
  await w.run.end()
})

test('T-1976: /symcc-task T-1 of a task with a saved report names its formatted page: "Formatted: /symcc-task T-1 report"', async () => {
  const w = await started()
  const b = JSON.parse(w.files.get(`${ROOT}/.symcc/board.json`)!) as Board
  const runs = [{ started: ISO, report: '.symcc/reports/T-1-try-1.md' }]
  w.files.set(`${ROOT}/.symcc/board.json`, JSON.stringify({ ...b, tasks: b.tasks.map(t => ({ ...t, attempts: 1, runs })) }, null, 2) + '\n')
  w.files.set(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'Result: done\nUse postgres.')
  await w.command('symcc-task').handler({ sessionId: 'cp-1', command: '/symcc-task T-1', commandName: 'symcc-task', args: 'T-1' })
  const text = w.logs.at(-1)!
  expect(text).toContain('Use postgres.')
  expect(text.split('\n').at(-1)).toBe('Formatted: /symcc-task T-1 report')
  // another command's answer is left as it is
  await w.command('symcc').handler({ sessionId: 'cp-1', command: '/symcc', commandName: 'symcc', args: '' })
  expect(w.logs.at(-1)!.includes('Formatted:')).toBe(false)
  await w.run.end()
})

test('T-1967: Copilot registers /symcc-answer from COMMANDS(), and it answers a waiting task and a question for you (Copilot has no board panel)', async () => {
  const w = await started()
  expect(w.opts.commands!.filter(c => c.name === 'symcc-answer').length).toBe(1)
  const inv = { sessionId: 'cp-1', toolCallId: 'c1', toolName: 'x', arguments: {} }
  await w.tool('symcc_ask').handler({ task: 'T-1', question: 'Which database?' }, inv)
  expect((await load(w.run.host)).tasks.find(t => t.id === 'T-1')!.status).toBe('waiting')
  const answer = (args: string) => w.command('symcc-answer').handler({ sessionId: 'cp-1', command: `/symcc-answer ${args}`, commandName: 'symcc-answer', args })
  await answer('T-1 postgres')
  const t1 = (await load(w.run.host)).tasks.find(t => t.id === 'T-1')!
  expect(t1.status).not.toBe('waiting')
  expect(JSON.stringify(t1)).toContain('postgres')
  await w.tool('symcc_question').handler({ action: 'add', text: 'Add a scout?', options: ['yes', 'no'] }, inv)
  expect(((await load(w.run.host)).questions ?? []).length).toBe(1)
  await answer('Q-1 yes')
  expect(w.logs.at(-1)!).toContain('Q-1 answered: yes')
  expect(((await load(w.run.host)).questions ?? [])[0]!.answered_at).toBeTruthy()
  await w.run.end()
})

test('T-965: a command whose answer is for the lead sends it once through host.lead (enqueue, symcc\'s source), and it is not taken for the owner\'s', async () => {
  const w = await started()
  w.sends.length = 0
  const logged = w.logs.length
  await w.command('symcc-scout').handler({ sessionId: 'cp-1', command: '/symcc-scout', commandName: 'symcc-scout', args: '' })
  expect(w.logs.length).toBe(logged)
  expect(w.sends.length).toBe(1)
  expect(w.sends[0]!.mode).toBe('enqueue')
  expect(w.sends[0]!.source).toBe(SYMCC_SOURCE)
  expect(w.sends[0]!.prompt).toContain('No scouts yet')
  const hook = w.opts.hooks!.handlers!.onUserPromptSubmitted!
  const before = heard.owner?.text
  await hook({ prompt: w.sends[0]!.prompt, sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  expect(heard.owner?.text).toBe(before)
  await w.run.end()
})

test('each prompt gets the lead\'s guide as additionalContext; the owner\'s prompt is heard, symcc\'s own send is not', async () => {
  const w = await started()
  const hook = w.opts.hooks!.handlers!.onUserPromptSubmitted!
  const out = await hook({ prompt: 'please add a task', sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  const guide = await leadGuideText(w.run.host)
  expect(typeof guide).toBe('string')
  expect(guide!.length).toBeGreaterThan(100)
  expect(out).toEqual({ additionalContext: guide! })
  expect(heard.owner?.text).toBe('please add a task')
  // a board update symcc sent comes back through the same hook: it is not the owner's typing
  await w.run.host.lead.send('[symcc] Board update: T-1 merged')
  await hook({ prompt: '[symcc] Board update: T-1 merged', sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  expect(heard.owner?.text).toBe('please add a task')
  // T-968: an owner's board action waiting as a "Meanwhile" line goes with their next prompt, once
  noteForLead('The owner dropped T-6.')
  const next = await hook({ prompt: 'what now?', sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  expect((next as { additionalContext?: string }).additionalContext ?? '').toContain('Meanwhile (nothing to answer):\n- The owner dropped T-6.')
  const after = await hook({ prompt: 'and then?', sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  expect((after as { additionalContext?: string }).additionalContext ?? '').not.toContain('The owner dropped T-6.')
  await w.run.end()
})

test('a board update wakes the Copilot lead with session.send: enqueue, and immediate when urgent', async () => {
  const w = await started()
  w.sends.length = 0
  tellLead(w.run.host, 'T-1 merged')
  w.fireLeadTimer()
  await Promise.resolve()
  expect(w.sends.length).toBe(1)
  expect(w.sends[0]!.mode).toBe('enqueue')
  expect(w.sends[0]!.source).toBe(SYMCC_SOURCE)
  expect(w.sends[0]!.prompt).toContain('T-1 merged')
  tellLead(w.run.host, 'T-1 needs you', { urgent: true })
  w.fireLeadTimer()
  await Promise.resolve()
  expect(w.sends.length).toBe(2)
  expect(w.sends[1]!.mode).toBe('immediate')
  expect(w.sends[1]!.prompt).toContain('T-1 needs you')
  await w.run.end()
})

test('T-1761: a merge line held through the owner\'s turn goes to the Copilot lead once its session is idle, not on a sub-agent\'s idle', async () => {
  const w = await started()
  const hook = w.opts.hooks!.handlers!.onUserPromptSubmitted!
  await hook({ prompt: 'merge what is ready', sessionId: 'cp-1', workingDirectory: ROOT }, { sessionId: 'cp-1' })
  w.sends.length = 0
  tellLead(w.run.host, 'T-1 merged.', { kind: 'done' })
  /** runs the 1.5 s send and the 30 s routine window, never the owner-turn limit (5 minutes less the time gone by) */
  const fireShort = () => {
    for (const t of w.timers.splice(0)) if (t.ms <= ROUTINE_LEAD_WINDOW_MS) t.fn()
  }
  fireShort()
  await Promise.resolve()
  expect(w.sends.length).toBe(0)
  // one of Copilot's own sub-agents going idle is not the lead's turn ending
  w.emit({ type: 'session.idle', agentId: 'sub-1', data: {} })
  fireShort()
  await Promise.resolve()
  expect(w.sends.length).toBe(0)
  w.emit({ type: 'session.idle', data: {} })
  fireShort()
  await Promise.resolve()
  expect(w.sends.length).toBe(1)
  expect(w.sends[0]!.prompt).toContain('T-1 merged.')
  w.emit({ type: 'session.idle', data: {} })
  fireShort()
  await Promise.resolve()
  expect(w.sends.length).toBe(1)
  await w.run.end()
  expect(w.handlers.length).toBe(0)
})

test('Copilot lead and agents before they are built: a send before the join is refused, an agent start is "not ready"', async () => {
  expect(leadSend('x')).toEqual({ prompt: 'x', mode: 'enqueue', source: 'automation-symcc' })
  expect(leadSend('x', { urgent: true })).toEqual({ prompt: 'x', mode: 'immediate', source: 'automation-symcc' })
  const err = await copilotLead(() => undefined).send('x').then(() => '', (e: Error) => e.message)
  expect(err).toBe(NOT_JOINED)
  const w = await started()
  const start = await w.run.host.agents.spawn({ kind: 'worker', prompt: 'p', name: 'n', description: 'd' }).then(() => undefined, (e: unknown) => e)
  expect(notReadyYet(start)).toBe(true)
  expect((start as Error).message).toBe(AGENTS_NOT_BUILT)
  await w.run.end()
})

// T-1298: the lead's usage is read from the session's own events.jsonl
const rec = (id: string, at: string, extra: Record<string, unknown> = {}, tokens = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 5, reasoningTokens: 3 }) =>
  JSON.stringify({ type: 'session.usage_record', timestamp: at, ...extra, data: { sourceSessionId: 'cp-1', usage: { ...tokens, accounting: { usageId: id } } } })

test('Copilot lead usage: the lead calls are counted once, a sub-agent call is not, broken lines and a missing log are skipped', async () => {
  const log = [
    rec('c1', '2026-11-18T10:00:00.000Z'),
    'not json session.usage_record {',
    JSON.stringify({ type: 'assistant.message', data: { content: 'session.usage_record hello' } }),
    rec('sub', '2026-11-18T10:01:00.000Z', { agentId: 'a1' }),
    rec('c1', '2026-11-18T10:00:00.000Z'),
    rec('c2', '2026-11-19T10:00:00.000Z', {}, { inputTokens: 7, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }),
  ].join('\n')
  const files = new Map([['/home/u/.copilot/session-state/cp-1/events.jsonl', log]])
  const files$ = { fs: memoryFs(files), env: async (n: string) => (n === 'HOME' ? '/home/u' : undefined) }
  const session = { sessionId: 'cp-1', send: async () => '', log: async () => undefined } as CpSession
  const lead = copilotLead(() => session, undefined, files$)
  const u = await lead.usage('/repo', { kind: 'all' }, 0)
  expect(u.lead!.map(c => c.id)).toEqual(['c1', 'c2'])
  expect(u.lead![0]).toEqual({ id: 'c1', atMs: Date.parse('2026-11-18T10:00:00.000Z'), session: 'cp-1', tokens: { input: 100, output: 10, cache_read: 50, cache_write: 5 }, from: "Copilot's session log" })
  expect((await lead.usage('/repo', { kind: 'all' }, 0)).lead).toEqual(u.lead)
  const gone = await copilotLead(() => ({ ...session, sessionId: 'other' }), undefined, files$).usage('/repo', { kind: 'all' }, 0)
  expect(gone.lead).toBe(undefined)
  expect(typeof gone.leadProblem).toBe('string')
  expect((await copilotLead(() => undefined, undefined, files$).usage('/repo', { kind: 'all' }, 0)).lead).toBe(undefined)
})
