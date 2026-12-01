// Cursor's agents with the owner's own models beside them (../sdk-router.ts): which runtime an agent runs on, the guard
// each runtime's agents get, the model list, a worker the sandbox can't wrap, and the lead moving between runtimes.
// Run with `npx -y bun test ./tests/` in hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { routedSdk } from '../sdk-router'
import { sdkAgents } from '../agents'
import { leadChat, type LeadEvent } from '../lead'
import { providersFrom } from '../providers'
import { NewAgentNeeded, type Sdk, type SdkModelInfo, type SdkStep, type SdkToolCall } from '../sdk'
import type { WorkerSandboxes } from '../sandboxes'
import type { AgentRunEnd } from '../../../hooks/app/symcc'
import type { Host } from '../../../hooks/host'
import { fakeSdk, until } from './fake-sdk'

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
