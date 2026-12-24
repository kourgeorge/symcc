// Cursor's agents with the owner's own models beside them (../sdk-router.ts): which runtime an agent runs on, the guard
// each runtime's agents get, the model list, a worker the sandbox can't wrap, and the lead moving between runtimes.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { routedSdk } from '../sdk-router'
import { sdkAgents } from '../agents'
import { openCursorSession } from '../session'
import { leadChat, type LeadEvent } from '../lead'
import { providersFrom } from '../providers'
import { NewAgentNeeded, type Sdk, type SdkModelInfo, type SdkStep, type SdkToolCall } from '../sdk'
import type { WorkerSandboxes } from '../sandboxes'
import type { AgentRunEnd } from '../../../engine/app/symcc'
import type { Host } from '../../../engine/host'
import { workerName, scoutAgentName } from '../../../engine/core/agents'
import { checkerName } from '../../../engine/app/checker'
import { fakeSdk, until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

const lab = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', models: [{ id: 'qwen3', name: 'Qwen 3' }] }
const COMPOSER: SdkModelInfo = { id: 'composer-2.5', label: 'Composer 2.5', options: [], variants: [{ params: {}, isDefault: true }] }

/** Cursor's and the Copilot runtime's fakes behind the router; each guard says whose it is and which agent it is bound to. */
function routed(o: { providers?: unknown; cursorModels?: () => Promise<SdkModelInfo[]> } = {}) {
  let providers = providersFrom(o.providers ?? [lab]).providers
  const judged: string[] = []
  const answer = async () => ({ status: 'finished', result: 'ok' })
  const cursor = { ...fakeSdk(answer, [COMPOSER]), guard: (a: { agentId?: string }) => async (c: SdkToolCall) => void judged.push(`cursor ${a.agentId ?? 'lead'} ${c.toolName}`) }
  if (o.cursorModels) cursor.models = o.cursorModels
  const copilot = { ...fakeSdk(answer), name: 'Copilot', defaultModel: 'auto' }
  let made = 0
  const sdk = routedSdk({
    cursor,
    copilot: { sdk: () => (made++, copilot), guard: a => async c => void judged.push(`copilot ${a.agentId ?? 'lead'} ${c.toolName}`) },
    providers: () => providers,
  })
  return { sdk, cursor, copilot, judged, made: () => made, setProviders: (v: unknown) => (providers = providersFrom(v).providers) }
}

const host = {} as Host

test("an agent on one of the owner's models runs on the Copilot runtime, made the first time one does; every other on Cursor's; the menus list Cursor's models, then the owner's", async () => {
  const r = routed()
  expect([r.sdk.name, r.sdk.defaultModel]).toEqual(['Cursor', 'composer-2.5'])
  await r.sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  expect(r.made()).toBe(0)
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/w', tools: {}, disallowedTools: [] })
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/w2', tools: {}, disallowedTools: [] })
  expect(r.made()).toBe(1)
  expect(r.cursor.agents.map(a => a.options.model)).toEqual(['composer-2.5'])
  expect(r.copilot.agents.map(a => a.options.model)).toEqual(['lab/qwen3', 'lab/qwen3'])
  expect(r.sdk.runtimeOf!('lab/qwen3')).toEqual({ id: 'copilot', name: 'GitHub Copilot', sandboxed: false })
  expect(r.sdk.runtimeOf!('lab/nope').id).toBe('cursor')
  expect((await r.sdk.models!()).map(m => [m.id, m.provider ?? ''])).toEqual([
    ['composer-2.5', ''],
    ['lab/qwen3', 'Lab vLLM'],
  ])
  // a provider that is off is neither listed nor run on the Copilot runtime
  r.setProviders([{ ...lab, off: true }])
  expect(r.sdk.runtimeOf!('lab/qwen3').id).toBe('cursor')
  expect((await r.sdk.models!()).map(m => m.id)).toEqual(['composer-2.5'])
})

test("the Copilot runtime a provider's test uses is the router's own, and closing the router lets go of it with Cursor's", async () => {
  const r = routed()
  let closed = 0
  r.copilot.close = async () => void closed++
  expect(r.sdk.copilot()).toBe(r.copilot)
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/w', tools: {}, disallowedTools: [] })
  expect(r.made()).toBe(1)
  await r.sdk.close!()
  expect(closed).toBe(1)
})

test("Cursor's model list failing still lists the owner's models; with none of theirs, its error is the list's", async () => {
  const down = async (): Promise<SdkModelInfo[]> => Promise.reject(new Error('not signed in to Cursor'))
  expect((await routed({ cursorModels: down }).sdk.models!()).map(m => m.id)).toEqual(['lab/qwen3'])
  const said = await routed({ providers: [], cursorModels: down })
    .sdk.models!()
    .then(
      () => '',
      (e: Error) => e.message,
    )
  expect(said).toBe('not signed in to Cursor')
})

test("each runtime's agents have their calls judged by the guard written for its tool names, through a wrapper that passes the call on (as the workers' sandbox does) too", async () => {
  const r = routed()
  const guardOf = (agentId?: string) => r.sdk.guard!({ host, dir: '/w', ...(agentId ? { agentId } : {}) })
  const passOn = (g: (c: SdkToolCall) => Promise<unknown>) => async (c: SdkToolCall) => g(c)
  await r.sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [], guard: passOn(guardOf('cursor-1')) as never })
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/w', tools: {}, disallowedTools: [], guard: passOn(guardOf('cursor-2')) as never })
  // the lead binds its guard anew for each call
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/p', tools: {}, disallowedTools: [], guard: c => guardOf()(c) })
  await r.cursor.agents[0]!.options.guard!({ toolName: 'shell', toolArgs: { command: 'ls', workingDirectory: '/w' } })
  await r.copilot.agents[0]!.options.guard!({ toolName: 'bash', toolArgs: { command: 'ls' } })
  await r.copilot.agents[1]!.options.guard!({ toolName: 'create', toolArgs: { path: 'a.txt' } })
  expect(r.judged).toEqual(['cursor cursor-1 shell', 'copilot cursor-2 bash', 'copilot lead create'])
  // no guard (serve's --check-calls off): none on either runtime
  await r.sdk.create({ model: 'lab/qwen3', cwd: '/w', tools: {}, disallowedTools: [] })
  expect(r.copilot.agents[2]!.options.guard).toBe(undefined)
})

test("a worker on one of the owner's models under symcc's sandbox: its commands can't be wrapped on the Copilot runtime, so its prompt doesn't claim a sandbox and the board is told; one on Cursor's is sandboxed", async () => {
  const r = routed()
  const wrapped: string[] = []
  const sandbox: WorkerSandboxes = {
    guard: (g, agentId) => async c => (wrapped.push(agentId), g(c)),
    note: () => 'Your shell commands run in a sandbox.',
    release: async () => undefined,
    close: async () => undefined,
  }
  const steps: [string, SdkStep][] = []
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk: r.sdk, model: 'composer-2.5', sandbox, onEnd: (_id, e) => ends.push(e), onTool: async () => '', onStep: (id, s) => steps.push([id, s]), guard: (agentId, dir) => r.sdk.guard!({ host, dir, agentId }) })
  const own = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp', model: 'lab/qwen3' })
  const theirs = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w2', description: 'T-2', cwd: '/tmp' })
  await until(() => ends.length === 2, 2000, 'both workers to end')
  expect(r.copilot.agents[0]!.turns[0]!.text).not.toContain('Your shell commands run in a sandbox.')
  expect(r.cursor.agents[0]!.turns[0]!.text).toContain('Your shell commands run in a sandbox.')
  const told = steps.filter(([id, s]) => id === own.agentId && s.kind === 'status').map(([, s]) => s.text)
  expect(told).toEqual(["not sandboxed: this worker runs on lab/qwen3 through the GitHub Copilot runtime, where symcc's sandbox can't wrap its shell commands. They run without it; symcc's guard still checks each one."])
  expect(steps.some(([id, s]) => id === theirs.agentId && s.kind === 'status')).toBe(false)
  await r.cursor.agents[0]!.options.guard!({ toolName: 'shell', toolArgs: { command: 'ls' } })
  await r.copilot.agents[0]!.options.guard!({ toolName: 'bash', toolArgs: { command: 'ls' } })
  expect(wrapped).toEqual([theirs.agentId])
  await agents.stopAll(100)
})

test("a role's Claude Code model word runs on the default model, on Cursor's runtime", async () => {
  const r = routed()
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk: r.sdk, model: 'composer-2.5', onEnd: (_id, e) => ends.push(e), onTool: async () => '' })
  await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp', model: 'opus' })
  await until(() => ends.length === 1, 2000, 'the worker to end')
  expect(r.cursor.agents.map(a => a.options.model)).toEqual(['composer-2.5'])
  expect(r.made()).toBe(0)
  await agents.stopAll(100)
})

test("an agent refuses a turn on a model the other runtime runs, before sending anything: a new agent has to take over", async () => {
  const r = routed()
  const agent = await r.sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  const e = await agent.send('go', { model: { id: 'lab/qwen3' } }).then(
    () => undefined,
    (err: unknown) => err,
  )
  expect(e instanceof NewAgentNeeded).toBe(true)
  expect((e as NewAgentNeeded).why).toBe('it runs on another runtime')
  expect(r.cursor.agents[0]!.turns.length).toBe(0)
  await (await agent.send('go', { model: { id: 'gpt-5' } })).wait()
  expect(r.cursor.agents[0]!.turns.length).toBe(1)
})

test("the lead's first turn on one of the owner's models starts on the Copilot runtime with no note; moving to Cursor's model and back starts a new conversation each time, told in the chat, with the guide again", async () => {
  const r = routed()
  const events: LeadEvent[] = []
  const lead = leadChat({ sdk: r.sdk as Sdk, cwd: '/p', model: 'composer-2.5', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => events.push(e) })
  const turn = async (text: string) => {
    await lead.send(text, 'owner')
    await lead.idle()
  }
  lead.configure({ model: { id: 'lab/qwen3', params: [] } })
  await turn('one')
  expect(r.cursor.agents.length).toBe(0)
  expect(r.copilot.agents.map(a => a.options.model)).toEqual(['lab/qwen3'])
  await turn('two')
  expect(r.copilot.agents[0]!.turns.map(t => t.text)).toEqual(['GUIDE\n\n---\n\none', 'two'])

  lead.configure({ model: undefined })
  await turn('three')
  expect(r.cursor.agents.map(a => a.options.model)).toEqual(['composer-2.5'])
  expect(r.copilot.agents[0]!.closed).toBe(true)
  expect(r.cursor.agents[0]!.turns[0]!.text).toBe('GUIDE\n\n---\n\nthree')

  lead.configure({ model: { id: 'gpt-5' } })
  await turn('four')
  expect(r.cursor.agents.length).toBe(1)
  expect(r.cursor.agents[0]!.turns[1]!.model).toEqual({ id: 'gpt-5' })

  lead.configure({ model: { id: 'lab/qwen3' } })
  await turn('five')
  expect(r.copilot.agents.length).toBe(2)
  expect(events.filter(e => e.type === 'new-conversation')).toEqual([
    { type: 'new-conversation', model: 'composer-2.5', why: 'it runs on another runtime' },
    { type: 'new-conversation', model: 'lab/qwen3', why: 'it runs on another runtime' },
  ])
  expect(events.filter(e => e.type === 'answer').length).toBe(5)
  await lead.close()
})

test('T-6: workerAgents, per-role and per-scout agents + model overrides dispatch to the right SDK, model, guard, and sandbox', async () => {
  const judged: string[] = []
  const wrapped: string[] = []
  const answer = async () => ({ status: 'finished' as const, result: 'ok' })
  const cursor = {
    ...fakeSdk(answer, [COMPOSER, { id: 'gpt-5', label: 'GPT-5', options: [], variants: [] }]),
    name: 'Cursor',
    defaultModel: 'composer-2.5',
    guard: (a: { agentId?: string }) => async (c: SdkToolCall) => void judged.push(`cursor ${a.agentId ?? 'lead'} ${c.toolName}`),
  }
  const copilot = {
    ...fakeSdk(answer, [{ id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] }]),
    name: 'GitHub Copilot',
    defaultModel: 'copilot-auto',
    guard: (a: { agentId?: string }) => async (c: SdkToolCall) => void judged.push(`copilot ${a.agentId ?? 'lead'} ${c.toolName}`),
  }
  let copilotLookups = 0
  const sdkFor = (id: string) => {
    if (id === 'copilot') {
      copilotLookups++
      return copilot
    }
    return cursor
  }
  const sandbox: WorkerSandboxes = {
    guard: (g, agentId) => async c => (wrapped.push(agentId), g(c)),
    note: () => 'Your shell commands run in a sandbox.',
    release: async () => undefined,
    close: async () => undefined,
  }
  const steps: [string, SdkStep][] = []
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({
    sdk: cursor,
    model: 'composer-2.5',
    workerAgents: 'copilot',
    workerModel: 'worker-default',
    sdkFor,
    sandbox,
    onEnd: (_id, e) => ends.push(e),
    onTool: async () => '',
    onStep: (id, s) => steps.push([id, s]),
    guardFor: (chosenSdk, agentId, dir) => chosenSdk.guard!({ host, dir, agentId }),
  })

  // 1. Default worker inherits workerAgents ('copilot') and workerModel ('worker-default')
  const wDefault = await agents.spawn({ kind: 'worker', prompt: 'do default', name: 'w-default', description: 'T-1', cwd: '/tmp' })
  // 2. Role with explicit agents: 'cursor' and model: 'gpt-5' overrides workerAgents and gets Cursor sandbox + guard
  const wCursor = await agents.spawn({ kind: 'worker', prompt: 'do cursor', name: 'w-cursor', description: 'T-2', cwd: '/tmp', agents: 'cursor', model: 'gpt-5' })
  // 3. Role with explicit agents: 'copilot' and Claude word 'sonnet', with no Sonnet listed, falls back to workerModel
  const wClaudeWord = await agents.spawn({ kind: 'worker', prompt: 'do word', name: 'w-word', description: 'T-3', cwd: '/tmp', agents: 'copilot', model: 'sonnet' })
  // 4. Checker with explicit agents: 'copilot' and model: 'gpt-5-mini'
  const checker = await agents.spawn({ kind: 'checker', prompt: 'check it', name: 'checker', description: 'T-4', cwd: '/tmp', agents: 'copilot', model: 'gpt-5-mini' })
  // 5. Scout with explicit agents: 'cursor' and model: 'composer-2.5' (not sandboxed since scout)
  const scout = await agents.spawn({ kind: 'scout', prompt: 'scout it', name: 'bugs', description: 'scout', cwd: '/tmp', agents: 'cursor', model: 'composer-2.5' })

  await until(() => ends.length === 5, 3000, 'all five agents to finish')
  expect(copilotLookups).toBe(3)
  expect(copilot.agents.map(a => a.options.model)).toEqual(['worker-default', 'worker-default', 'gpt-5-mini'])
  expect(cursor.agents.map(a => a.options.model)).toEqual(['gpt-5', 'composer-2.5'])

  // Sandbox prompt note and warning: only Cursor worker gets sandbox note; Copilot workers report unsandboxed
  expect(cursor.agents[0]!.turns[0]!.text).toContain('Your shell commands run in a sandbox.')
  expect(cursor.agents[1]!.turns[0]!.text).not.toContain('Your shell commands run in a sandbox.')
  expect(copilot.agents[0]!.turns[0]!.text).not.toContain('Your shell commands run in a sandbox.')
  expect(steps.some(([id, s]) => id === wDefault.agentId && s.kind === 'status' && s.text.includes('not sandboxed'))).toBe(true)
  expect(steps.some(([id, s]) => id === wCursor.agentId && s.kind === 'status' && s.text.includes('not sandboxed'))).toBe(false)
  expect(steps.some(([id, s]) => id === checker.agentId && s.kind === 'status' && s.text.includes('not sandboxed'))).toBe(false)

  // Each agent's guard routes to its chosen SDK's guard, and only the Cursor worker is wrapped by sandbox
  await copilot.agents[0]!.options.guard!({ toolName: 'bash', toolArgs: { command: 'ls' } })
  await cursor.agents[0]!.options.guard!({ toolName: 'shell', toolArgs: { command: 'ls' } })
  await copilot.agents[2]!.options.guard!({ toolName: 'bash', toolArgs: { command: 'git status' } })
  await cursor.agents[1]!.options.guard!({ toolName: 'shell', toolArgs: { command: 'ls' } })
  expect(judged).toEqual([
    `copilot ${wDefault.agentId} bash`,
    `cursor ${wCursor.agentId} shell`,
    `copilot ${checker.agentId} bash`,
    `cursor ${scout.agentId} shell`,
  ])
  expect(wrapped).toEqual([wCursor.agentId])

  // Without workerModel, a worker on another SDK falls back to the chosen SDK's defaultModel (not the lead SDK's model)
  const ends2: AgentRunEnd[] = []
  const agentsNoWorkerModel = sdkAgents({ sdk: cursor, model: 'composer-2.5', workerAgents: 'copilot', sdkFor, onEnd: (_id, e) => ends2.push(e), onTool: async () => '' })
  await agentsNoWorkerModel.spawn({ kind: 'worker', prompt: 'fallback', name: 'w-fb', description: 'T-5', cwd: '/tmp' })
  await until(() => ends2.length === 1, 2000, 'fallback worker to end')
  expect(copilot.agents.at(-1)!.options.model).toBe('copilot-auto')

  await agents.stopAll(100)
  await agentsNoWorkerModel.stopAll(100)
})

test('T-1583: a role or scout asking for an agents value the extension does not have gets a status step and runs on the lead SDK', async () => {
  const cursor = { ...fakeSdk(async () => ({ status: 'finished' as const, result: 'ok' }), [COMPOSER]), name: 'Cursor', defaultModel: 'composer-2.5' }
  const steps: [string, SdkStep][] = []
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk: cursor, model: 'composer-2.5', sdkFor: () => undefined, onEnd: (_id, e) => ends.push(e), onTool: async () => '', onStep: (id, s) => steps.push([id, s]) })
  const w = await agents.spawn({ kind: 'worker', prompt: 'x', name: workerName('symcc', 'T-33'), description: 'T-33', cwd: '/tmp', agents: 'copliot' })
  const s = await agents.spawn({ kind: 'scout', prompt: 'x', name: scoutAgentName('symcc', 'bugs'), description: 'scout', cwd: '/tmp', agents: 'copliot' })
  const c = await agents.spawn({ kind: 'checker', prompt: 'x', name: checkerName('symcc', 'T-33'), description: 'checker', cwd: '/tmp', agents: 'copliot' })
  await until(() => ends.length === 3, 3000, 'all agents to finish')
  expect(cursor.agents.length).toBe(3)
  const text = (id: string) => steps.filter(([i, st]) => i === id && st.kind === 'status').map(([, st]) => (st as { text: string }).text)
  expect(text(w.agentId!)).toEqual(["T-33's role asks for agents copliot, which this extension doesn't have; it runs on Cursor"])
  expect(text(s.agentId!)).toEqual(["scout bugs asks for agents copliot, which this extension doesn't have; it runs on Cursor"])
  expect(text(c.agentId!)).toEqual(["T-33's checker asks for agents copliot, which this extension doesn't have; it runs on Cursor"])
  await agents.stopAll(100)
})

test('T-6: openCursorSession keeps lead on one SDK and workers on workerAgents, lazily creates secondary SDKs, caches per-SDK models, and closes every initialized SDK', async () => {
  const repo = await mkdtemp('/tmp/symcc-multi-sdk-')
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
  await git('init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git('add', '.')
  await git('commit', '--no-verify', '-qm', 'init')
  const root = await realpath(repo)

  const closed: string[] = []
  const copilotModels: SdkModelInfo[] = [{ id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] }]
  let copilotCreated = 0
  let copilotModelFetches = 0
  const cursor = {
    ...fakeSdk(async () => ({ status: 'finished', result: 'ok' }), [COMPOSER]),
    name: 'Cursor',
    defaultModel: 'composer-2.5',
    close: async () => void closed.push('cursor'),
  }
  const copilot = {
    ...fakeSdk(async () => ({ status: 'finished', result: 'ok' }), copilotModels),
    name: 'GitHub Copilot',
    defaultModel: 'auto',
    models: async () => (copilotModelFetches++, copilotModels),
    close: async () => void closed.push('copilot'),
  }
  const sdkFor = (id: string) => {
    if (id === 'copilot') {
      copilotCreated++
      return copilot
    }
    return cursor
  }

  const session = await openCursorSession({
    root,
    sdk: cursor,
    agents: { id: 'cursor', name: 'Cursor' },
    workerAgents: 'copilot',
    workerAgentChoice: { id: 'copilot', name: 'GitHub Copilot' },
    sdkFor,
    pluginRoot: PLUGIN_ROOT,
    sessionId: 'multi-sdk-session',
  })
  try {
    await session.command('symcc-init')
    await until(() => !!session.view().settings, 10_000, 'settings view')
    // Secondary SDK is lazy: not instantiated yet just from opening the session
    expect(copilotCreated).toBe(0)
    expect(session.view().settings?.agents).toEqual({ id: 'cursor', name: 'Cursor' })
    expect(session.view().settings?.workerAgents).toEqual({ id: 'copilot', name: 'GitHub Copilot' })

    // Lead runs on Cursor; still does not instantiate Copilot
    await session.message('hello lead')
    await session.lead.idle()
    expect(cursor.agents.length).toBe(1)
    expect(copilotCreated).toBe(0)

    // Fetching per-SDK models lazily creates Copilot once and caches the list
    expect((await session.models('cursor')).map(m => m.id)).toEqual(['composer-2.5'])
    expect((await session.models('copilot')).map(m => m.id)).toEqual(['gpt-5-mini'])
    expect((await session.models('copilot')).map(m => m.id)).toEqual(['gpt-5-mini'])
    expect(copilotCreated).toBe(1)
    expect(copilotModelFetches).toBe(1)
  } finally {
    await session.close()
    await rm(repo, { recursive: true, force: true })
  }
  expect(closed.sort()).toEqual(['copilot', 'cursor'])
}, 60_000)
