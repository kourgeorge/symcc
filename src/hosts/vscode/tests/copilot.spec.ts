// GitHub Copilot's agents behind the host's Sdk (src/hosts/vscode/copilot.ts), with a fake of the Copilot SDK: a session's
// options, a turn's events as steps and its end, a plan turn that only reads, steering, stopping, models and sign-in.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { PLAN_NOTE, copilotCli, copilotModels, copilotSdk, excludedTools, protocolWords, readOnlyRefusal, type CliFs, type CopilotClient, type CopilotEvent, type CopilotModule, type CopilotPermissionRequest, type CopilotSession, type CopilotSessionConfig } from '../copilot'
import { disallowedFor, sdkAgents } from '../agents'
import type { AgentRunEnd } from '../../../engine/app/symcc'
import { leadChat, type LeadEvent } from '../lead'
import type { PanelStep } from '../protocol'
import { NewAgentNeeded, type SdkStep, type SdkToolCall } from '../sdk'
import { addStep, isTurnStart, turnSteps } from '../steps'
import { providersFrom } from '../providers'
import { OWN_NO_CLI } from '../sdk-router'
import type { ModelsConfig } from '../contract'
import { until } from './fake-sdk'

type Emit = (type: string, data?: Record<string, unknown>, agentId?: string) => void
/** What a fake session does with a turn's prompt: the events it emits, as the runtime would. */
type Script = (prompt: string, emit: Emit, s: FakeSession) => Promise<void>

type FakeSession = CopilotSession & {
  config: CopilotSessionConfig
  sent: { prompt: string; attachments?: unknown[]; mode?: string }[]
  models: { model: string; effort?: string }[]
  aborted: boolean
  closed: boolean
  abortedNow: Promise<void>
}

function fakeCopilot(
  script: Script,
  o: {
    signedIn?: () => boolean
    models?: Parameters<typeof copilotModels>[0]
    setModel?: (model: string) => void
    compact?: null | ((emit: Emit, s: FakeSession) => Promise<{ success: boolean; summaryContent?: string; error?: unknown }>)
    /** sessions on disk from before (a session made here is on disk too): resumeSession takes only these */
    onDisk?: string[]
  } = {},
) {
  const sessions: FakeSession[] = []
  const deleted: string[] = []
  const resumed: string[] = []
  let starts = 0
  let stops = 0
  let auths = 0
  const client = (): CopilotClient => ({
    start: async () => void starts++,
    stop: async () => void stops++,
    getAuthStatus: async () => (auths++, o.signedIn?.() === false ? { isAuthenticated: false, statusMessage: 'no token' } : { isAuthenticated: true }),
    listModels: async () => [...(o.models ?? [])],
    deleteSession: async id => void deleted.push(id),
    async resumeSession(id, config) {
      if (![...(o.onDisk ?? []), ...sessions.map(s => s.sessionId)].includes(id)) throw new Error(`Session not found: ${id}`)
      resumed.push(id)
      return this.createSession({ ...config, resumedId: id } as CopilotSessionConfig)
    },
    async createSession(config) {
      const handlers = new Set<(e: CopilotEvent) => void>()
      const emit: Emit = (type, data = {}, agentId) => {
        for (const h of [...handlers]) h({ type, data, ...(agentId ? { agentId } : {}) })
      }
      let aborted!: () => void
      const s: FakeSession = {
        sessionId: (config as { resumedId?: string }).resumedId ?? `copilot-${sessions.length + 1}`,
        config,
        sent: [],
        models: [],
        aborted: false,
        closed: false,
        abortedNow: new Promise<void>(r => (aborted = r)),
        on: h => (handlers.add(h), () => void handlers.delete(h)),
        async send(m) {
          s.sent.push(m)
          if (m.mode !== 'immediate') setTimeout(() => void script(m.prompt, emit, s), 0)
          return `m-${s.sent.length}`
        },
        abort: async () => ((s.aborted = true), aborted()),
        setModel: async (model, mo) => (o.setModel?.(model), void s.models.push({ model, ...(mo?.reasoningEffort ? { effort: mo.reasoningEffort } : {}) })),
        disconnect: async () => void (s.closed = true),
        ...(o.compact === null
          ? {}
          : {
              rpc: {
                timeline: {
                  compact: async () => (o.compact ? o.compact(emit, s) : { success: true, summaryContent: 'We added a README.' }),
                },
              },
            }),
      }
      sessions.push(s)
      return s
    },
  })
  const module: CopilotModule = {
    CopilotClient: class {
      constructor() {
        return client()
      }
    } as unknown as CopilotModule['CopilotClient'],
    RuntimeConnection: { forSpawnedStdio: () => ({ kind: 'stdio' }) },
  }
  return { sessions, deleted, resumed, load: async () => module, starts: () => starts, stops: () => stops, auths: () => auths }
}

/** A turn that answers `answer`, streamed in two pieces. */
const answers =
  (answer: string): Script =>
  async (_p, emit) => {
    emit('assistant.message_delta', { messageId: 'a', deltaContent: answer.slice(0, 3) })
    emit('assistant.message_delta', { messageId: 'a', deltaContent: answer.slice(3) })
    emit('assistant.message', { messageId: 'a', content: answer })
    emit('session.idle', {})
  }

const tool = { description: 'the board', inputSchema: { type: 'object', properties: {} }, execute: async () => 'T-1 doing' }

test("a session gets symcc's tools, Copilot's tools in place of Cursor's names, and the project's settings only for the lead", async () => {
  const fake = fakeCopilot(answers('ok'))
  const sdk = copilotSdk({ load: fake.load })
  await sdk.create({ model: 'claude-sonnet-5.5', cwd: '/tmp/w', tools: { board: tool }, disallowedTools: disallowedFor({ kind: 'scout' }) })
  await sdk.create({ model: 'auto', cwd: '/tmp/p', tools: {}, disallowedTools: ['task'], settings: ['project', 'plugins'] })
  const [scout, lead] = fake.sessions.map(s => s.config)
  expect(fake.starts()).toBe(1)
  expect(scout!.model).toBe('claude-sonnet-5.5')
  expect(scout!.workingDirectory).toBe('/tmp/w')
  expect(scout!.tools.definitions.map(d => [d.name, d.skipPermission, d.defer])).toEqual([['board', true, 'never']])
  expect(await scout!.tools.definitions[0]!.handler({})).toBe('T-1 doing')
  for (const t of ['task', 'read_agent', 'web_fetch', 'edit', 'create']) expect(scout!.tools.excludedTools).toContain(t)
  expect(scout!.tools.excludedTools).not.toContain('bash')
  expect(scout!.events.streaming).toBe(true)
  expect([scout!.instructions.skipCustomInstructions, scout!.hooks.enableRepositoryHooks]).toEqual([true, false])
  expect([lead!.instructions.skipCustomInstructions, lead!.hooks.enableRepositoryHooks]).toEqual([false, true])
  expect(excludedTools(['task', 'task', 'shell', 'somethingElse'])).toEqual(['task', 'read_agent', 'list_agents', 'write_agent', 'bash', 'read_bash', 'write_bash', 'stop_bash', 'list_bash', 'somethingElse'])
  expect(sdk.name).toBe('Copilot')
  expect(sdk.defaultModel).toBe('auto')
})

test("symcc's guard is Copilot's onPreToolUse: a refusal is a deny with symcc's reason, changed arguments go back as modifiedArgs, and a guarded agent can't type into a running shell", async () => {
  const fake = fakeCopilot(answers('ok'))
  const calls: SdkToolCall[] = []
  const sdk = copilotSdk({ load: fake.load })
  const guard = async (c: SdkToolCall) => (calls.push(c), c.toolName === 'create' ? { deny: 'notes.txt is not in T-1 files' } : c.toolName === 'bash' ? { args: { command: 'wrapped' } } : undefined)
  await sdk.create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [], guard })
  await sdk.create({ model: 'auto', cwd: '/tmp/p', tools: {}, disallowedTools: [] })
  const [guarded, plain] = fake.sessions.map(s => s.config)
  const pre = guarded!.hooks.handlers!.onPreToolUse
  expect(await pre({ toolName: 'create', toolArgs: { path: 'notes.txt' } })).toEqual({ permissionDecision: 'deny', permissionDecisionReason: 'notes.txt is not in T-1 files' })
  expect(await pre({ toolName: 'bash', toolArgs: { command: 'ls' } })).toEqual({ modifiedArgs: { command: 'wrapped' } })
  expect(await pre({ toolName: 'view', toolArgs: { path: 'a' } })).toBe(undefined)
  expect(calls).toEqual([
    { toolName: 'create', toolArgs: { path: 'notes.txt' } },
    { toolName: 'bash', toolArgs: { command: 'ls' } },
    { toolName: 'view', toolArgs: { path: 'a' } },
  ])
  for (const t of ['write_bash', 'write_powershell']) expect(guarded!.tools.excludedTools).toContain(t)
  expect(guarded!.hooks.enableRepositoryHooks).toBe(false)
  expect(plain!.hooks.handlers).toBe(undefined)
  expect(plain!.tools.excludedTools).not.toContain('write_bash')
  expect(sdk.guard).toBe(undefined)
})

test("a turn's events are its steps after its start (a sub-agent's aside), and its end has the last answer and every model call's tokens", async () => {
  const fake = fakeCopilot(async (_p, emit) => {
    emit('assistant.reasoning_delta', { reasoningId: 'r', deltaContent: 'Looking at the board' })
    emit('assistant.reasoning', { reasoningId: 'r', content: 'Looking at the board' })
    emit('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: { command: 'npm test', description: 'tests' } })
    emit('tool.execution_complete', { toolCallId: 'c1', success: false, error: { message: 'exit 1' } })
    emit('tool.execution_start', { toolCallId: 'c2', toolName: 'view', arguments: { path: 'src/a.ts' } })
    emit('tool.execution_complete', { toolCallId: 'c2', success: true })
    emit('assistant.message_delta', { messageId: 'x', deltaContent: 'not mine' }, 'sub-1')
    emit('assistant.usage', { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50 })
    emit('assistant.usage', { inputTokens: 20, outputTokens: 5, cacheWriteTokens: 7 }, 'sub-1')
    emit('assistant.message', { messageId: 'm1', content: 'First, the tests.' })
    emit('assistant.message', { messageId: 'm2', content: '' })
    emit('assistant.message_delta', { messageId: 'm3', deltaContent: 'All ' })
    emit('assistant.message_delta', { messageId: 'm3', deltaContent: 'done.' })
    emit('assistant.message', { messageId: 'm3', content: 'All done.' })
    emit('session.idle', {})
  })
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const steps: SdkStep[] = []
  const r = await (await agent.send('go', { onStep: s => steps.push(s) })).wait()
  expect(r.status).toBe('finished')
  expect(r.result).toBe('All done.')
  expect(r.usage).toEqual({ inputTokens: 120, outputTokens: 15, cacheReadTokens: 50, cacheWriteTokens: 7 })
  expect(steps).toEqual([
    { kind: 'status', text: 'running' },
    { kind: 'thinking', text: 'Looking at the board' },
    { kind: 'tool', tool: 'bash', callId: 'c1', status: 'running', text: 'npm test' },
    { kind: 'tool', tool: 'bash', callId: 'c1', status: 'error', text: 'npm test → exit 1' },
    { kind: 'tool', tool: 'view', callId: 'c2', status: 'running', text: 'src/a.ts' },
    { kind: 'tool', tool: 'view', callId: 'c2', status: 'completed', text: 'src/a.ts' },
    { kind: 'text', text: 'First, the tests.' },
    { kind: 'text', text: 'All ' },
    { kind: 'text', text: 'done.' },
  ])
  expect(fake.sessions[0]!.sent).toEqual([{ prompt: 'go' }])
})

test("T-4: the lead on Copilot: each turn's steps are its own, though every step has the same time: the second turn has none of the first, its words aren't joined to the first's answer, and a stopped turn has only its own", async () => {
  const fake = fakeCopilot(async (prompt, emit, s) => {
    if (prompt === 'one') {
      emit('tool.execution_start', { toolCallId: 'c1', toolName: 'view', arguments: { path: 'a.ts' } })
      emit('tool.execution_complete', { toolCallId: 'c1', success: true })
      emit('assistant.message_delta', { messageId: 'a1', deltaContent: 'Turn one answer.' })
      emit('assistant.message', { messageId: 'a1', content: 'Turn one answer.' })
    } else if (prompt === 'two') {
      emit('assistant.message_delta', { messageId: 'a2', deltaContent: 'Turn two answer.' })
      emit('assistant.message', { messageId: 'a2', content: 'Turn two answer.' })
    } else {
      emit('tool.execution_start', { toolCallId: 'c3', toolName: 'bash', arguments: { command: 'sleep 40' } })
      await s.abortedNow
      emit('session.idle', { aborted: true })
      return
    }
    emit('session.idle', {})
  })
  const ev: LeadEvent[] = []
  let all: PanelStep[] = []
  const lead = leadChat({ sdk: copilotSdk({ load: fake.load }), cwd: '/tmp/p', model: 'auto', tools: () => ({}), guide: async () => undefined, onEvent: e => void ev.push(e), onStep: s => void (all = addStep(all, { ...s, atMs: 7 })) })
  const turn = () => turnSteps(all, 7).map(s => `${s.kind}:${s.text}`)

  await lead.send('one', 'owner')
  await lead.idle()
  expect(turn()).toEqual(['tool:a.ts', 'text:Turn one answer.'])
  await lead.send('two', 'owner')
  await lead.idle()
  expect(turn()).toEqual(['text:Turn two answer.'])
  await lead.send('three', 'owner')
  await until(() => turn().length === 1, 2000, 'the third turn to start its command')
  await lead.stop()
  await lead.idle()
  expect(turn()).toEqual(['tool:sleep 40'])

  // one start a turn: the lead's own, not Copilot's too
  expect(all.filter(isTurnStart).length).toBe(3)
  expect(ev.flatMap(e => (e.type === 'answer' ? [e.text] : e.type === 'stopped' ? ['stopped'] : []))).toEqual(['Turn one answer.', 'Turn two answer.', 'stopped'])
  await lead.close()
})

test('a plan turn is told it only reads, and Copilot is refused a write or a command that may change things', async () => {
  let ask!: (r: CopilotPermissionRequest) => string
  const fake = fakeCopilot(async (_p, emit, s) => {
    ask = r => s.config.permissions.onRequest(r).kind
    emit('session.idle', {})
  })
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const write: CopilotPermissionRequest = { kind: 'write', fileName: 'a.ts' }
  const ls: CopilotPermissionRequest = { kind: 'shell', commands: [{ identifier: 'ls', readOnly: true }] }
  const rm: CopilotPermissionRequest = { kind: 'shell', commands: [{ identifier: 'ls', readOnly: true }, { identifier: 'rm', readOnly: false }] }
  const redirect: CopilotPermissionRequest = { kind: 'shell', commands: [{ identifier: 'cat', readOnly: true }], hasWriteFileRedirection: true }
  const run = await agent.send('what would you change?', { mode: 'plan' })
  expect(fake.sessions[0]!.sent[0]!.prompt).toBe(`${PLAN_NOTE}\n\nwhat would you change?`)
  expect([write, ls, rm, redirect, { kind: 'mcp', toolName: 'db', readOnly: false }, { kind: 'read' }].map(r => fake.sessions[0]!.config.permissions.onRequest(r).kind)).toEqual(['reject', 'approve-once', 'reject', 'reject', 'reject', 'approve-once'])
  expect(readOnlyRefusal(write)).toMatch(/a\.ts stays as it is/)
  await run.wait()
  // once the plan turn ended, the next turn may change things again
  await (await agent.send('now do it')).wait()
  expect([ask(write), ask(rm)]).toEqual(['approve-once', 'approve-once'])
  expect(fake.sessions[0]!.sent[1]!.prompt).toBe('now do it')
})

test('a message while the turn runs goes into it; once it ended, the message is a new turn', async () => {
  let release!: () => void
  const fake = fakeCopilot(async (_p, emit) => {
    await new Promise<void>(r => (release = r))
    emit('assistant.message', { messageId: 'a', content: 'done, and wrapped up' })
    emit('session.idle', {})
  })
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const run = await agent.send('work')
  await until(() => release !== undefined, 2000, 'the turn to start')
  expect(await run.steer!('wrap up')).toBe('complete_delivered')
  release()
  expect((await run.wait()).result).toBe('done, and wrapped up')
  expect(await run.steer!('too late')).toBe('revert_to_followup')
  expect(fake.sessions[0]!.sent).toEqual([{ prompt: 'work' }, { prompt: 'wrap up', mode: 'immediate' }])
})

test('stopping a turn aborts it: it ends as cancelled', async () => {
  const fake = fakeCopilot(async (_p, emit, s) => {
    emit('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: { command: 'sleep 40' } })
    await s.abortedNow
    emit('abort', { reason: 'user' })
    emit('session.idle', { aborted: true })
  })
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const run = await agent.send('sleep')
  await run.cancel()
  expect((await run.wait()).status).toBe('cancelled')
  expect(fake.sessions[0]!.aborted).toBe(true)
  // a stop after the end does nothing
  await run.cancel()
})

test('an error with no answer ends the turn as an error; its message says why', async () => {
  const fake = fakeCopilot(async (_p, emit) => {
    emit('session.error', { errorType: 'model', message: 'The model claude-x is not available' })
    emit('session.idle', {})
  })
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'claude-x', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const steps: SdkStep[] = []
  const r = await (await agent.send('go', { onStep: s => steps.push(s) })).wait()
  expect(r.status).toBe('error')
  expect(r.error).toBe('The model claude-x is not available')
  expect(steps).toEqual([
    { kind: 'status', text: 'running' },
    { kind: 'status', text: 'error: The model claude-x is not available' },
  ])
})

test("a turn's model and reasoning are set when they change, back to the agent's own when none is named; pictures go along", async () => {
  const fake = fakeCopilot(answers('ok'))
  const agent = await copilotSdk({ load: fake.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const opus = { id: 'claude-opus-5.5', params: [{ id: 'reasoning', value: 'high' }] }
  await (await agent.send('one', { model: opus, images: [{ data: 'iVBOR', mimeType: 'image/png' }] })).wait()
  await (await agent.send('two', { model: opus })).wait()
  await (await agent.send('three')).wait()
  const s = fake.sessions[0]!
  expect(s.models).toEqual([{ model: 'claude-opus-5.5', effort: 'high' }, { model: 'auto' }])
  expect(s.sent[0]!.attachments).toEqual([{ type: 'blob', data: 'iVBOR', mimeType: 'image/png' }])
  expect(s.sent[1]!.attachments).toBe(undefined)
})

test("summarizing compacts the session's timeline; closing lets go of the session, then of the runtime", async () => {
  const fake = fakeCopilot(answers('ok'))
  const sdk = copilotSdk({ load: fake.load })
  const agent = await sdk.create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect(await (await agent.summarize!()).wait()).toEqual({ status: 'finished', result: 'We added a README.' })
  await agent.close()
  expect(fake.sessions[0]!.closed).toBe(true)
  await sdk.close!()
  expect(fake.stops()).toBe(1)
})

test("Copilot's models as the picker's: the account's own, each with its reasoning efforts, medium unless the model says", () => {
  const list = copilotModels([
    { id: 'auto', name: 'Auto' },
    { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'], billing: { multiplier: 3 } },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', supportedReasoningEfforts: ['none', 'low', 'high'], defaultReasoningEffort: 'high', policy: { state: 'enabled' } },
    { id: 'closed', name: 'Closed', policy: { state: 'disabled' } },
  ])
  expect(list.map(m => m.id)).toEqual(['auto', 'claude-opus-5.5', 'gpt-6-luna'])
  expect(list[0]).toEqual({ id: 'auto', label: 'Auto', options: [], variants: [{ params: {}, isDefault: true }] })
  expect(list[1]!.description).toBe('3× premium requests')
  expect(list[1]!.options[0]!.values.map(v => v.label)).toEqual(['Low', 'Medium', 'High', 'Extra high'])
  expect(list[1]!.variants.find(v => v.isDefault)?.params).toEqual({ reasoning: 'medium' })
  expect(list[2]!.variants.find(v => v.isDefault)?.params).toEqual({ reasoning: 'high' })
})

test('with no one signed in to Copilot an agent is refused with how to sign in; once signed in, the next one starts', async () => {
  let signedIn = false
  const fake = fakeCopilot(answers('ok'), { signedIn: () => signedIn })
  const sdk = copilotSdk({ load: fake.load })
  const why = await sdk.create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] }).then(
    () => '',
    (err: Error) => err.message,
  )
  expect(why).toMatch(/isn't signed in \(no token\): run `copilot login`/)
  signedIn = true
  await sdk.create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect(fake.starts()).toBe(2)
  expect(fake.sessions.length).toBe(1)
})

test("symcc's agents run on Copilot as on Cursor: a worker's turn ends with its answer and tokens", async () => {
  const fake = fakeCopilot(async (p, emit) => {
    emit('assistant.usage', { inputTokens: 40, outputTokens: 4 })
    emit('assistant.message', { messageId: 'a', content: p.includes('Add a README') ? 'Added the README.' : 'what task?' })
    emit('session.idle', {})
  })
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk: copilotSdk({ load: fake.load }), model: 'claude-sonnet-5.5', onEnd: (_id, e) => ends.push(e), onTool: async () => '' })
  await agents.spawn({ kind: 'worker', name: 'T-1', description: 'T-1', prompt: 'Add a README', cwd: '/tmp/w' })
  await until(() => ends.length === 1, 2000, 'the worker to end')
  expect(ends[0]!.answer).toBe('Added the README.')
  expect(ends[0]!.end.reason).toBe('answer')
  expect(fake.sessions[0]!.config.model).toBe('claude-sonnet-5.5')
  expect(fake.sessions[0]!.config.tools.definitions.map(d => d.name)).toEqual(['ask_owner'])
  await agents.stopAll(100)
})

test("with no check before each call (serve's --check-calls off), a Copilot worker has no onPreToolUse and may type into its shell, and its follow-up that only reads is still refused a write", async () => {
  let inPlan = ''
  const fake = fakeCopilot(async (p, emit, s) => {
    if (p.startsWith(PLAN_NOTE)) inPlan = s.config.permissions.onRequest({ kind: 'write', fileName: 'a.ts' }).kind
    emit('assistant.message', { messageId: 'a', content: 'Done.' })
    emit('session.idle', {})
  })
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk: copilotSdk({ load: fake.load }), model: 'auto', onEnd: (_id, e) => ends.push(e), onTool: async () => '' })
  const a = await agents.spawn({ kind: 'worker', name: 'T-1', description: 'T-1', prompt: 'Add a README', cwd: '/tmp/w' })
  await until(() => ends.length === 1, 2000, 'the worker to end')
  const config = fake.sessions[0]!.config
  expect([config.hooks.handlers, config.tools.excludedTools.includes('write_bash')]).toEqual([undefined, false])
  await agents.followUp!(a.agentId!, 'Anything for org-mem?')
  await until(() => ends.length === 2, 2000, 'the follow-up to end')
  expect(inPlan).toBe('reject')
  await agents.stopAll(100)
})

/** A Copilot SDK whose own runtime is missing (as in editor/serve.mjs); `cli` answers the start of a CLI at a path. */
function runtimes(cli: (path: string) => string | undefined) {
  const started: (string | undefined)[] = []
  const module: CopilotModule = {
    CopilotClient: class {
      constructor(o: { runtime: { path?: string } }) {
        const path = o.runtime.path
        return {
          start: async () => {
            started.push(path)
            if (!path) throw new Error('Could not resolve @microsoft/copilot-sdk-linux-x64. Reinstall @microsoft/copilot-sdk so its platform package is installed.')
            const err = cli(path)
            if (err) throw new Error(err)
          },
          stop: async () => undefined,
          getAuthStatus: async () => ({ isAuthenticated: true }),
          listModels: async () => [],
          createSession: async () => {
            throw new Error('not here')
          },
        } satisfies CopilotClient
      }
    } as unknown as CopilotModule['CopilotClient'],
    RuntimeConnection: { forSpawnedStdio: o => ({ ...o }) },
  }
  return { load: async () => module, started }
}

test("with no runtime of the SDK's own, Copilot runs the owner's copilot CLI; with none, it says how to get one", async () => {
  const r = runtimes(() => undefined)
  expect(await copilotSdk({ load: r.load, env: {}, cli: () => '/home/d/.local/bin/copilot' }).models!()).toEqual([])
  expect(r.started).toEqual([undefined, '/home/d/.local/bin/copilot'])

  const none = await copilotSdk({ load: runtimes(() => undefined).load, env: {}, cli: () => undefined })
    .models!()
    .then(
      () => '',
      (e: Error) => e.message,
    )
  expect(none).toBe('symcc on Copilot runs your copilot CLI, and found none. Install it (npm install -g @github/copilot), sign in with copilot login, then restart symcc. Or set COPILOT_CLI_PATH to it.')
})

test('a copilot CLI on another protocol is named, with what to update', async () => {
  const old = 'SDK protocol version mismatch: SDK supports versions 4-4, but server reports version 3. Please update your SDK or server to ensure compatibility.'
  const r = runtimes(() => old)
  const said = await copilotSdk({ load: r.load, env: {}, cli: () => '/usr/local/bin/copilot' })
    .models!()
    .then(
      () => '',
      (e: Error) => e.message,
    )
  expect(said).toBe('The copilot CLI at /usr/local/bin/copilot is older than this symcc: it speaks protocol 3, and symcc speaks 4. Update it with copilot update (or npm install -g @github/copilot), then restart symcc.')
  expect(protocolWords(old.replace('version 3', 'version 5'), '/c')).toBe('The copilot CLI at /c is newer than this symcc: it speaks protocol 5, and symcc speaks 4. Update symcc, then restart it. In Claude Code: claude plugin marketplace update symcc && claude plugin update symcc@symcc. In Copilot CLI: copilot plugin marketplace update symcc && copilot plugin update symcc@symcc. From a clone: git pull.')
  expect(protocolWords('fetch failed', '/c')).toBe(undefined)
})

test("the owner's copilot CLI is found on the PATH, else where its installers put it", () => {
  const fs = (files: Record<string, string>, links: Record<string, string> = {}): CliFs => ({
    exists: p => p in files || p in links,
    real: p => links[p] ?? p,
    read: p => files[p] ?? '',
  })
  // an npm install on Linux or macOS: a link to its JavaScript entry
  const npm = fs({}, { '/usr/local/bin/copilot': '/usr/local/lib/node_modules/@github/copilot/npm-loader.js' })
  expect(copilotCli({ PATH: '/usr/bin:/usr/local/bin', HOME: '/home/d' }, 'linux', npm)).toBe('/usr/local/lib/node_modules/@github/copilot/npm-loader.js')
  // the install script's ~/.local/bin, off the PATH of an editor started from the desktop
  expect(copilotCli({ PATH: '/usr/bin', HOME: '/home/d' }, 'darwin', fs({ '/home/d/.local/bin/copilot': '' }))).toBe('/home/d/.local/bin/copilot')
  // npm on Windows: copilot.cmd, beside the package that names its entry
  const appData = 'C:\\Users\\d\\AppData\\Roaming'
  const pkg = `${appData}\\npm\\node_modules\\@github\\copilot`
  const winNpm = fs({ [`${appData}\\npm\\copilot.cmd`]: '', [`${pkg}\\package.json`]: JSON.stringify({ bin: { copilot: 'npm-loader.js' } }), [`${pkg}\\npm-loader.js`]: '' })
  expect(copilotCli({ Path: 'C:\\Windows', APPDATA: appData, USERPROFILE: 'C:\\Users\\d' }, 'win32', winNpm)).toBe(`${pkg}\\npm-loader.js`)
  // winget's link
  const local = 'C:\\Users\\d\\AppData\\Local'
  expect(copilotCli({ LOCALAPPDATA: local, USERPROFILE: 'C:\\Users\\d' }, 'win32', fs({ [`${local}\\Microsoft\\WinGet\\Links\\copilot.exe`]: '' }))).toBe(`${local}\\Microsoft\\WinGet\\Links\\copilot.exe`)
  expect(copilotCli({ PATH: '/usr/bin', HOME: '/home/d' }, 'linux', fs({}))).toBe(undefined)
})

test('multi-turn Copilot + leadChat isolates each turn with a running boundary and deduplicates deltas with missing or differing ids', async () => {
  let turnNo = 0
  const fake = fakeCopilot(async (_p, emit) => {
    turnNo++
    if (turnNo === 1) {
      // Turn 1: reasoning delta with no id + non-streamed message with no id + streamed message with differing final id
      emit('assistant.reasoning_delta', { deltaContent: 'Check ' })
      emit('assistant.reasoning_delta', { deltaContent: 'turn 1.' })
      emit('assistant.reasoning', { content: 'Check turn 1.' })
      emit('assistant.message_delta', { messageId: 'delta-1', deltaContent: 'Turn 1 ' })
      emit('assistant.message_delta', { messageId: 'delta-1', deltaContent: 'answer.' })
      emit('assistant.message', { messageId: 'final-1', content: 'Turn 1 answer.' })
      emit('session.idle', {})
      return
    }
    // Turn 2: starts with text immediately after Turn 1 ended with text, runs a tool, then replies
    emit('assistant.message_delta', { deltaContent: 'Checking ' })
    emit('assistant.message_delta', { deltaContent: 'now.' })
    emit('assistant.message', { content: 'Checking now.' })
    emit('tool.execution_start', { toolCallId: 'c1', toolName: 'view', arguments: { path: 'src/b.ts' } })
    emit('tool.execution_complete', { toolCallId: 'c1', success: true })
    emit('assistant.message', { content: 'Turn 2 answer.' })
    emit('session.idle', {})
  })

  let allSteps: PanelStep[] = []
  const events: LeadEvent[] = []
  let now = 1000
  const lead = leadChat({
    sdk: copilotSdk({ load: fake.load }),
    model: 'auto',
    cwd: '/tmp/w',
    tools: () => ({}),
    guide: async () => '',
    onEvent: e => events.push(e),
    onStep: s => {
      allSteps = addStep(allSteps, { ...s, atMs: now++ })
    },
  })

  await lead.send('First prompt', 'owner')
  await lead.idle()
  expect(turnSteps(allSteps).map(s => [s.kind, s.text])).toEqual([
    ['thinking', 'Check turn 1.'],
    ['text', 'Turn 1 answer.'],
  ])

  await lead.send('Second prompt', 'owner')
  await lead.idle()
  // Turn 2's steps contain ONLY Turn 2's work & reply, never Turn 1's text or thinking
  expect(turnSteps(allSteps).map(s => [s.kind, s.text])).toEqual([
    ['text', 'Checking now.'],
    ['tool', 'src/b.ts'],
    ['text', 'Turn 2 answer.'],
  ])
  // Consecutive running markers from leadChat + copilotAgent coalesce into one per turn
  expect(allSteps.filter(s => s.kind === 'status' && s.text === 'running').length).toBe(2)
  expect(events.filter(e => e.type === 'answer')).toEqual([
    { type: 'answer', text: 'Turn 1 answer.' },
    { type: 'answer', text: 'Turn 2 answer.' },
  ])
  await lead.close()
})

const KEY = 'sk-lab-0123456789abcdef'
const lab = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'https://llm.example.com/v1', models: [{ id: 'meta-llama/Llama-3.3-70B', name: 'Llama 3.3 70B', contextTokens: 131072 }, { id: 'qwen3' }] }
const OWN: ModelsConfig = { providers: providersFrom([lab, { ...lab, id: 'old', off: true }]).providers, keys: { lab: KEY, old: 'sk-old-0123456789' } }
const ACCOUNT = [
  { id: 'auto', name: 'Auto' },
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5' },
]

test("with the owner's own providers, each session gets the ones that are on as its inference providers, with their keys, beside GitHub Copilot's models while signed in; the menus list the account's models, then the owner's", async () => {
  const fake = fakeCopilot(answers('ok'), { models: ACCOUNT })
  const sdk = copilotSdk({ load: fake.load, models: () => OWN })
  await sdk.create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const c = fake.sessions[0]!.config
  expect(c.model).toBe('lab/qwen3')
  expect(c.inference!.providers).toEqual([{ name: 'lab', type: 'openai', baseUrl: 'https://llm.example.com/v1', apiKey: KEY }])
  expect(c.inference!.models.map(m => [m.provider, m.id, m.maxContextWindowTokens])).toEqual([
    ['lab', 'meta-llama/Llama-3.3-70B', 131072],
    ['lab', 'qwen3', undefined],
  ])
  expect(c.github).toBe(undefined)
  expect((await sdk.models!()).map(m => [m.id, m.provider ?? ''])).toEqual([
    ['auto', ''],
    ['claude-opus-5.5', ''],
    ['lab/meta-llama/Llama-3.3-70B', 'Lab vLLM'],
    ['lab/qwen3', 'Lab vLLM'],
  ])

  // no providers: a session as before them
  const plain = fakeCopilot(answers('ok'))
  await copilotSdk({ load: plain.load, models: () => ({ providers: [], keys: {} }) }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect([plain.sessions[0]!.config.inference, plain.sessions[0]!.config.github]).toEqual([undefined, undefined])
})

test("not signed in to GitHub Copilot but with providers of the owner's own: agents run on those only, the default on the first of them; one of the account's models is refused with what to do; once signed in, the account's run again", async () => {
  let signedIn = false
  const fake = fakeCopilot(answers('ok'), { signedIn: () => signedIn, models: ACCOUNT })
  const sdk = copilotSdk({ load: fake.load, models: () => OWN })
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk, model: sdk.defaultModel, onEnd: (_id, e) => ends.push(e), onTool: async () => '' })
  // a role that names a Claude Code model word runs on the default
  await agents.spawn({ kind: 'worker', name: 'T-1', description: 'T-1', prompt: 'Add a README', cwd: '/tmp/w', model: 'sonnet' })
  await until(() => ends.length === 1, 2000, 'the worker to end')
  expect(ends[0]!.end.reason).toBe('answer')
  expect(fake.sessions[0]!.config.model).toBe('lab/meta-llama/Llama-3.3-70B')
  expect(fake.sessions[0]!.config.github).toEqual({ capi: { enabled: false } })
  expect(fake.sessions[0]!.config.inference!.providers[0]!.apiKey).toBe(KEY)
  const why = await sdk.create({ model: 'claude-opus-5.5', cwd: '/tmp/w', tools: {}, disallowedTools: [] }).then(
    () => '',
    (e: Error) => e.message,
  )
  expect(why).toBe("GitHub Copilot isn't signed in, so claude-opus-5.5 can't run: pick one of your own models for it, or run `copilot login` in a terminal (or set GH_TOKEN), then restart symcc")
  expect((await sdk.models!()).map(m => m.id)).toEqual(['lab/meta-llama/Llama-3.3-70B', 'lab/qwen3'])

  signedIn = true
  await sdk.create({ model: 'claude-opus-5.5', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect([fake.sessions.at(-1)!.config.model, fake.sessions.at(-1)!.config.github]).toEqual(['claude-opus-5.5', undefined])
  expect(fake.starts()).toBe(1)
  await agents.stopAll(100)
})

test("with the owner's providers gone and still no sign-in, the next agent is refused with how to sign in, and the runtime the agents before it run on keeps running", async () => {
  let config = OWN
  const fake = fakeCopilot(answers('ok'), { signedIn: () => false })
  const sdk = copilotSdk({ load: fake.load, models: () => config })
  await sdk.create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  config = { providers: [], keys: {} }
  const why = await sdk.create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] }).then(
    () => '',
    (e: Error) => e.message,
  )
  expect(why).toMatch(/isn't signed in \(no token\): run `copilot login`/)
  expect([fake.stops(), fake.starts(), fake.sessions[0]!.closed]).toEqual([0, 1, false])
})

test("the Copilot runtime as Cursor's agents run the owner's models on it asks for no sign-in, never runs GitHub Copilot's models, and says what to install when there's no copilot CLI", async () => {
  const fake = fakeCopilot(answers('ok'), { signedIn: () => false })
  const sdk = copilotSdk({ load: fake.load, models: () => OWN, capi: false })
  await sdk.create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect(fake.auths()).toBe(0)
  expect(fake.sessions[0]!.config.github).toEqual({ capi: { enabled: false } })
  const none = await copilotSdk({ load: runtimes(() => undefined).load, env: {}, cli: () => undefined, models: () => OWN, capi: false, noCli: OWN_NO_CLI })
    .create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
    .then(
      () => '',
      (e: Error) => e.message,
    )
  expect(none).toBe('symcc runs your own models on the GitHub Copilot runtime, and found no copilot CLI. Install it (npm install -g @github/copilot), then restart symcc. Or set COPILOT_CLI_PATH to it.')
})

test("a session switches between the account's models and the owner's with setModel; to one added since it started, or one the runtime won't switch to, a new session has to take over (NewAgentNeeded); between the account's own a refusal is the turn's error, as before", async () => {
  let config = OWN
  let refuse = ''
  const fake = fakeCopilot(answers('ok'), {
    setModel: m => {
      if (m === refuse) throw new Error(`model ${m} is not available here (key ${KEY})`)
    },
  })
  const agent = await copilotSdk({ load: fake.load, models: () => config }).create({ model: 'auto', cwd: '/tmp/p', tools: {}, disallowedTools: [] })
  await (await agent.send('one', { model: { id: 'lab/qwen3' } })).wait()
  await (await agent.send('two', { model: { id: 'claude-opus-5.5' } })).wait()
  expect(fake.sessions[0]!.models.map(m => m.model)).toEqual(['lab/qwen3', 'claude-opus-5.5'])

  config = { providers: providersFrom([lab, { ...lab, id: 'new' }]).providers, keys: {} }
  const added = await agent.send('three', { model: { id: 'new/qwen3' } }).then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(added instanceof NewAgentNeeded).toBe(true)
  expect((added as NewAgentNeeded).why).toBe('it was added after this conversation started')

  refuse = 'lab/qwen3'
  const refused = await agent.send('four', { model: { id: 'lab/qwen3' } }).then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(refused instanceof NewAgentNeeded).toBe(true)
  expect((refused as NewAgentNeeded).why).toBe("GitHub Copilot didn't switch this conversation to it (model lab/qwen3 is not available here (key [key]))")

  refuse = 'gpt-6'
  const plain = await agent.send('five', { model: { id: 'gpt-6' } }).then(
    () => undefined,
    (e: unknown) => e,
  )
  expect([plain instanceof NewAgentNeeded, (plain as Error).message]).toEqual([false, `model gpt-6 is not available here (key ${KEY})`])
  expect(fake.sessions.length).toBe(1)
})

test("the runtime's error in a turn has no key of the owner's in it", async () => {
  const fake = fakeCopilot(async (_p, emit) => {
    emit('session.error', { errorType: 'authentication', message: `401 from https://llm.example.com/v1: invalid key ${KEY}` })
    emit('session.idle', {})
  })
  const agent = await copilotSdk({ load: fake.load, models: () => OWN }).create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const steps: SdkStep[] = []
  const r = await (await agent.send('go', { onStep: s => steps.push(s) })).wait()
  expect(r.error).toBe('401 from https://llm.example.com/v1: invalid key [key]')
  expect(JSON.stringify(steps)).not.toContain(KEY)
})

test("on GitHub Copilot's agents, the lead switched to a model of the owner's its session can't take goes on in a new conversation, told in the chat, with the guide again", async () => {
  let config: ModelsConfig = { providers: [], keys: {} }
  const fake = fakeCopilot(answers('ok'))
  const events: LeadEvent[] = []
  const lead = leadChat({ sdk: copilotSdk({ load: fake.load, models: () => config }), cwd: '/tmp/p', model: 'auto', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => events.push(e) })
  await lead.send('hello', 'owner')
  await lead.idle()
  config = OWN
  lead.configure({ model: { id: 'lab/qwen3' } })
  await lead.send('now on mine', 'owner')
  await lead.idle()
  expect(fake.sessions.map(s => s.config.model)).toEqual(['auto', 'lab/qwen3'])
  expect(fake.sessions[0]!.closed).toBe(true)
  expect(events.filter(e => e.type === 'new-conversation')).toEqual([{ type: 'new-conversation', model: 'lab/qwen3', why: 'it was added after this conversation started' }])
  expect(fake.sessions[1]!.sent[0]!.prompt).toBe('GUIDE\n\n---\n\nnow on mine')
  expect(events.filter(e => e.type === 'answer').length).toBe(2)
  await lead.close()
})

test("a provider's test is a session of its own with only that provider (on, the model added when the page hasn't listed it yet) and its key, no GitHub Copilot model and no tool, needing no sign-in; it is always let go of, and a model that doesn't answer runs out of time", async () => {
  const fake = fakeCopilot(
    async (_p, emit) => {
      emit('assistant.message', { messageId: 'a', content: ' Ready. ' })
      emit('session.idle', {})
    },
    { signedIn: () => false },
  )
  const sdk = copilotSdk({ load: fake.load })
  const provider = { ...providersFrom([lab]).providers[0]!, off: true }
  expect(await sdk.ask({ provider, key: KEY, model: 'new-model', prompt: 'Answer with one word.', timeoutMs: 5000 })).toBe('Ready.')
  const c = fake.sessions[0]!.config
  expect(c.model).toBe('lab/new-model')
  expect(c.github).toEqual({ capi: { enabled: false } })
  expect([c.tools.definitions, c.tools.availableTools]).toEqual([[], []])
  expect(c.inference!.providers).toEqual([{ name: 'lab', type: 'openai', baseUrl: 'https://llm.example.com/v1', apiKey: KEY }])
  expect(c.inference!.models.map(m => m.id)).toEqual(['meta-llama/Llama-3.3-70B', 'qwen3', 'new-model'])
  expect(c.permissions.onRequest({ kind: 'shell', commands: [{ identifier: 'ls', readOnly: true }] }).kind).toBe('reject')
  expect([fake.sessions[0]!.closed, fake.deleted, fake.auths()]).toEqual([true, ['copilot-1'], 0])

  const slow = fakeCopilot(async () => undefined)
  const why = await copilotSdk({ load: slow.load })
    .ask({ provider, key: KEY, model: 'qwen3', prompt: 'Answer with one word.', timeoutMs: 1000 })
    .then(
      () => '',
      (e: Error) => e.message,
    )
  expect(why).toBe('no answer within 1 s')
  expect([slow.sessions[0]!.aborted, slow.sessions[0]!.closed, slow.deleted]).toEqual([true, true, ['copilot-1']])
})

test('a mid-turn session.error after earlier assistant output still ends as an error, and a custom-provider worker recovers via timeline.compact() with scrubbed errors and summed tokens', async () => {
  // 1. Mid-turn context limit after earlier commentary + tool call -> worker compacts via rpc.timeline.compact() and finishes
  let turn = 0
  let compacts = 0
  const fake = fakeCopilot(
    async (_p, emit) => {
      turn++
      if (turn === 1) {
        emit('assistant.message', { messageId: 'm1', content: 'Inspecting files first...' })
        emit('assistant.usage', { inputTokens: 1000, outputTokens: 100 })
        emit('session.error', { errorType: 'context_length_exceeded', message: `400 This model's maximum context length is 32768 tokens (key ${KEY})` })
        emit('session.idle', {})
        return
      }
      emit('assistant.usage', { inputTokens: 400, outputTokens: 60 })
      emit('assistant.message', { messageId: 'm2', content: 'Result: done\nDone: Finished after compacting.' })
      emit('session.idle', {})
    },
    {
      signedIn: () => false,
      compact: async emit => {
        compacts++
        emit('assistant.usage', { inputTokens: 200, outputTokens: 30 })
        return { success: true, summaryContent: 'Compacted timeline.' }
      },
    },
  )
  const sdk = copilotSdk({ load: fake.load, models: () => OWN, capi: false })
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk, model: 'lab/qwen3', onEnd: (_id, e) => ends.push(e), onTool: async () => '' })
  await agents.spawn({ kind: 'worker', name: 'T-1', description: 'T-1', prompt: 'Do work', cwd: '/tmp/w' })
  await until(() => ends.length === 1, 2000, 'the custom-provider worker to recover')
  expect(compacts).toBe(1)
  expect(fake.sessions[0]!.sent.length).toBe(2)
  expect(fake.sessions[0]!.sent[1]!.prompt).not.toContain(KEY)
  expect(ends[0]).toEqual({
    answer: 'Result: done\nDone: Finished after compacting.',
    end: { reason: 'answer' },
    isAborted: false,
    tokens: { input: 1600, output: 190 },
  })
  await agents.stopAll(100)

  // 2. If a session emits a new assistant message after a session.error, the turn still finishes normally
  const recovered = fakeCopilot(async (_p, emit) => {
    emit('session.error', { message: 'transient hiccup' })
    emit('assistant.message', { messageId: 'ok', content: 'Recovered internally.' })
    emit('session.idle', {})
  })
  const recAgent = await copilotSdk({ load: recovered.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const recRes = await (await recAgent.send('go')).wait()
  expect([recRes.status, recRes.result]).toEqual(['finished', 'Recovered internally.'])

  // 3. Compaction error (string or structured object) scrubs the owner's API key; missing rpc.timeline.compact omits agent.summarize
  const badCompact = fakeCopilot(answers('ok'), {
    signedIn: () => false,
    compact: async () => ({ success: false, error: { message: `400 compact failed with key ${KEY}` } }),
  })
  const badAgent = await copilotSdk({ load: badCompact.load, models: () => OWN, capi: false }).create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const badRes = await (await badAgent.summarize!()).wait()
  expect(badRes).toEqual({ status: 'error', error: '400 compact failed with key [key]' })

  // 4. Structured nested error.code on session.error is preserved for context-limit classification
  const codedErr = fakeCopilot(async (_p, emit) => {
    emit('session.error', { error: { code: 'context_length_exceeded', message: 'Request rejected by upstream' } })
    emit('session.idle', {})
  })
  const codedAgent = await copilotSdk({ load: codedErr.load }).create({ model: 'auto', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  const codedRes = await (await codedAgent.send('go')).wait()
  expect(codedRes).toEqual({ status: 'error', result: '', usage: {}, error: 'context_length_exceeded: Request rejected by upstream' })

  const noCompact = fakeCopilot(answers('ok'), { signedIn: () => false, compact: null })
  const noCompactAgent = await copilotSdk({ load: noCompact.load, models: () => OWN, capi: false }).create({ model: 'lab/qwen3', cwd: '/tmp/w', tools: {}, disallowedTools: [] })
  expect(noCompactAgent.summarize).toBe(undefined)
})


/** The lead's saved agent id as serve keeps it (Board.leadSession), with each save in order. */
const savedLead = (id?: string) => {
  const sets: (string | undefined)[] = []
  return { sets, now: () => id, saved: { get: async () => id, set: (next: string | undefined) => void sets.push((id = next)) } }
}

test('T-2065: after a reload the lead goes on with its saved Copilot session: a second start resumes the id the first saved, with no guide again', async () => {
  const fake = fakeCopilot(answers('ok'))
  const store = savedLead()
  const chat = () => leadChat({ sdk: copilotSdk({ load: fake.load }), cwd: '/tmp/p', model: 'auto', tools: () => ({}), guide: async () => 'GUIDE', onEvent: () => undefined, saved: store.saved })
  const first = chat()
  await first.send('hello', 'owner')
  await first.idle()
  await first.close()
  expect(store.sets).toEqual(['copilot-1'])
  expect(fake.resumed).toEqual([])
  const second = chat()
  await second.send('what did I say?', 'owner')
  await second.idle()
  expect(fake.resumed).toEqual(['copilot-1'])
  expect(fake.sessions.length).toBe(2)
  expect(fake.sessions[1]!.sessionId).toBe('copilot-1')
  expect(fake.sessions[1]!.sent[0]!.prompt).toBe('what did I say?')
  expect(store.sets).toEqual(['copilot-1'])
  await second.close()
})

test('T-2065: a saved session that is gone starts a new one with the guide, and saves its id instead', async () => {
  const fake = fakeCopilot(answers('ok'), { onDisk: [] })
  const store = savedLead('gone-7')
  const events: LeadEvent[] = []
  const lead = leadChat({ sdk: copilotSdk({ load: fake.load }), cwd: '/tmp/p', model: 'auto', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => void events.push(e), saved: store.saved })
  await lead.send('hello', 'owner')
  await lead.idle()
  expect(fake.resumed).toEqual([])
  expect(fake.sessions.map(s => s.sessionId)).toEqual(['copilot-1'])
  expect(fake.sessions[0]!.sent[0]!.prompt).toBe('GUIDE\n\n---\n\nhello')
  expect(store.now()).toBe('copilot-1')
  expect(events.filter(e => e.type === 'error')).toEqual([])
  await lead.close()
})

test('T-2065: a new conversation replaces the saved id: a clear forgets it at once, a model the session cannot take saves the new session', async () => {
  let config: ModelsConfig = { providers: [], keys: {} }
  const fake = fakeCopilot(answers('ok'), { onDisk: ['old-1'] })
  const store = savedLead('old-1')
  const events: LeadEvent[] = []
  const lead = leadChat({ sdk: copilotSdk({ load: fake.load, models: () => config }), cwd: '/tmp/p', model: 'auto', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => void events.push(e), saved: store.saved })
  await lead.send('hello', 'owner')
  await lead.idle()
  expect(fake.resumed).toEqual(['old-1'])
  // the resumed conversation is one the owner would lose: switching off it says so
  config = OWN
  lead.configure({ model: { id: 'lab/qwen3' } })
  await lead.send('now on mine', 'owner')
  await lead.idle()
  expect(events.filter(e => e.type === 'new-conversation').length).toBe(1)
  expect(store.sets).toEqual([undefined, 'copilot-2'])
  expect(fake.sessions[1]!.sent[0]!.prompt).toBe('GUIDE\n\n---\n\nnow on mine')
  await lead.clear()
  expect(store.now()).toBe(undefined)
  await lead.send('fresh', 'owner')
  await lead.idle()
  expect(store.now()).toBe('copilot-3')
  // only the chat's first agent resumes
  expect(fake.resumed).toEqual(['old-1'])
  await lead.close()
})
