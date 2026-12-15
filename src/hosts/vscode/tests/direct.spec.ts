// The direct runtime (src/hosts/vscode/direct.ts) against a fake OpenAI-compatible server with canned streamed answers.
// Run with `npx -y bun test ./tests/direct.spec.ts` in src/hosts/vscode/.
import { test, expect } from 'bun:test'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { directSdk } from '../direct'
import type { Provider } from '../contract'
import { serviceError } from '../retry'
import { leadChat } from '../lead'
import { NewAgentNeeded, type SdkStep, type SdkTool, type SdkToolGuard } from '../sdk'

const KEY = 'sk-test-0123456789abcdef'

type Req = { body: { model: string; messages: { role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string }[]; tools?: unknown[] } }
type Reply = (req: Req, res: ServerResponse, n: number) => void

async function server(reply: Reply) {
  const got: Req[] = []
  const s = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', c => (raw += String(c)))
    req.on('end', () => {
      const r = { body: JSON.parse(raw) } as Req
      got.push(r)
      reply(r, res, got.length)
    })
  })
  await new Promise<void>(done => s.listen(0, '127.0.0.1', () => done()))
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`
  return { got, url, close: () => new Promise<void>(done => s.close(() => done())) }
}

const sse = (res: ServerResponse, chunks: unknown[]) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`)
  res.end('data: [DONE]\n\n')
}
const say = (text: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) => [
  { choices: [{ delta: { content: text.slice(0, 2) } }] },
  { choices: [{ delta: { content: text.slice(2) } }] },
  { choices: [], usage },
]
const call = (id: string, name: string, args: string, usage = { prompt_tokens: 7, completion_tokens: 3 }) => [
  { choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args.slice(0, 3) } }] } }] },
  { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(3) } }] } }] },
  { choices: [], usage },
]

const provider = (baseUrl: string): Provider => ({ id: 'lab', name: 'Lab', type: 'openai', baseUrl, models: [{ id: 'qwen' }] })
const echo: Record<string, SdkTool> = {
  echo: { description: 'echo', inputSchema: { type: 'object' }, execute: async i => `echoed ${JSON.stringify(i)}` },
}
const agent = async (url: string, tools = echo, guard?: SdkToolGuard) =>
  directSdk(provider(url), 'lab/qwen', { key: KEY }).create({ model: 'lab/qwen', cwd: '/tmp', tools, disallowedTools: [], ...(guard ? { guard } : {}) })

test('a turn with two tool calls then text, with steps and summed usage', async () => {
  const s = await server((_r, res, n) => (n === 1 ? sse(res, call('c1', 'echo', '{"a":1}')) : n === 2 ? sse(res, call('c2', 'echo', '{"b":2}')) : sse(res, say('done'))))
  try {
    const a = await agent(s.url)
    const steps: SdkStep[] = []
    const r = await (await a.send('hi', { onStep: x => steps.push(x) })).wait()
    expect(r.status).toBe('finished')
    expect(r.result).toBe('done')
    expect(r.usage).toEqual({ inputTokens: 24, outputTokens: 11 })
    expect(s.got.length).toBe(3)
    expect(s.got[0]!.body.model).toBe('qwen')
    const last = s.got[2]!.body.messages
    expect(last.filter(m => m.role === 'tool').map(m => m.content)).toEqual(['echoed {"a":1}', 'echoed {"b":2}'])
    expect(steps.filter(x => x.kind === 'tool').map(x => `${x.callId}:${x.status}`)).toEqual(['c1:running', 'c1:completed', 'c2:running', 'c2:completed'])
    expect(steps.filter(x => x.kind === 'text').map(x => x.text).join('')).toBe('done')
  } finally {
    await s.close()
  }
})

test('cancel during a turn ends it as cancelled', async () => {
  const s = await server((_r, res) => void res.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'))
  try {
    const a = await agent(s.url)
    const run = await a.send('hi')
    await new Promise(r => setTimeout(r, 100))
    await run.cancel()
    expect((await run.wait()).status).toBe('cancelled')
  } finally {
    await s.close()
  }
})

test('a steer during a tool round is added at the next step; after the turn it reverts to a follow-up', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const tools: Record<string, SdkTool> = { echo: { description: 'e', inputSchema: {}, execute: async () => (await gate, 'ok') } }
  const s = await server((_r, res, n) => (n === 1 ? sse(res, call('c1', 'echo', '{}')) : sse(res, say('fine'))))
  try {
    const a = await agent(s.url, tools)
    const run = await a.send('hi')
    await new Promise(r => setTimeout(r, 100))
    expect(await run.steer!('also this')).toBe('complete_delivered')
    release()
    const r = await run.wait()
    expect(r.status).toBe('finished')
    expect(s.got[1]!.body.messages.map(m => m.content).includes('also this')).toBe(true)
    expect(await run.steer!('late')).toBe('revert_to_followup')
  } finally {
    await s.close()
  }
})

test('summarize squashes the history into one summary turn', async () => {
  const s = await server((_r, res, n) => sse(res, say(n === 1 ? 'hello' : 'SUMMARY')))
  try {
    const a = await agent(s.url)
    await (await a.send('hi')).wait()
    const r = await (await a.summarize!()).wait()
    expect(r.result).toBe('SUMMARY')
    await (await a.send('next')).wait()
    const msgs = s.got[2]!.body.messages
    expect(msgs.length).toBe(2)
    expect(String(msgs[0]!.content).includes('SUMMARY')).toBe(true)
  } finally {
    await s.close()
  }
})

test('a 504 is a service error, and the key never shows in an error', async () => {
  const s = await server((_r, res) => {
    res.writeHead(504)
    res.end(`gateway timeout for ${KEY}`)
  })
  try {
    const a = await agent(s.url)
    const r = await (await a.send('hi')).wait()
    expect(r.status).toBe('error')
    expect(serviceError(r) !== undefined).toBe(true)
    expect(JSON.stringify(r.error).includes(KEY)).toBe(false)
    expect(String(r.error).includes('[key]')).toBe(true)
  } finally {
    await s.close()
  }
})

test('a refused tool call goes back to the model as a tool error and the tool does not run', async () => {
  let ran = false
  const tools: Record<string, SdkTool> = { echo: { description: 'e', inputSchema: {}, execute: async () => ((ran = true), 'ok') } }
  const s = await server((_r, res, n) => (n === 1 ? sse(res, call('c1', 'echo', '{}')) : sse(res, say('ok'))))
  try {
    const a = await agent(s.url, tools, async () => ({ deny: 'not allowed here' }))
    const steps: SdkStep[] = []
    const r = await (await a.send('hi', { onStep: x => steps.push(x) })).wait()
    expect(r.status).toBe('finished')
    expect(ran).toBe(false)
    expect(s.got[1]!.body.messages.filter(m => m.role === 'tool')[0]!.content).toBe('Error: not allowed here')
    expect(steps.some(x => x.kind === 'tool' && x.status === 'error')).toBe(true)
  } finally {
    await s.close()
  }
})

test('too many tool rounds end the turn with an error', async () => {
  let text = false
  const s = await server((r, res) => {
    // like OpenAI: a tool call with no answer after it is a 400
    const ms = r.body.messages
    const bad = ms.some((m, i) => m.role === 'assistant' && m.tool_calls?.length && ms[i + 1]?.role !== 'tool')
    if (bad) {
      res.writeHead(400)
      res.end('tool_calls must be followed by tool messages')
    } else sse(res, text ? say('ok') : call('c', 'echo', '{}'))
  })
  try {
    const a = await directSdk(provider(s.url), 'qwen', { maxRounds: 2 }).create({ model: 'qwen', cwd: '/tmp', tools: echo, disallowedTools: [] })
    const r = await (await a.send('hi')).wait()
    expect(r.status).toBe('error')
    expect(String(r.error).includes('2 rounds')).toBe(true)
    text = true
    const r2 = await (await a.send('again')).wait()
    expect(r2.status).toBe('finished')
    expect(r2.result).toBe('ok')
  } finally {
    await s.close()
  }
})

test('a history over the context ends in NewAgentNeeded, and a fresh agent goes on', async () => {
  const N = 6
  const s = await server((r, res) => {
    if (r.body.messages.length > N) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end('{"error":{"message":"maximum context length is exceeded"}}')
    } else sse(res, say('ok'))
  })
  try {
    let a = await agent(s.url)
    for (let i = 0; i < 3; i++) expect((await (await a.send(`t${i}`)).wait()).status).toBe('finished')
    // 6 messages in the history: the next turn asks with 7 and is refused
    const err = await (await a.send('t3')).wait().then(() => undefined, (e: unknown) => e)
    expect(err instanceof NewAgentNeeded).toBe(true)
    // the refused turn left nothing behind in the history it came from
    a = await agent(s.url)
    const before = s.got.length
    expect((await (await a.send('fresh, with the guide')).wait()).status).toBe('finished')
    expect(s.got[before]!.body.messages.map(m => m.content)).toEqual(['fresh, with the guide'])
  } finally {
    await s.close()
  }
})

test('a turn cut off by the service keeps the owner message, so the retry still sees what was asked', async () => {
  const s = await server((_r, res, n) => (n === 1 ? (res.writeHead(500), res.end('internal server error')) : sse(res, say('ok'))))
  try {
    const events: { type: string; text?: string }[] = []
    const lead = leadChat({ sdk: directSdk(provider(s.url), 'lab/qwen', { key: KEY }), cwd: '/tmp', model: 'lab/qwen', tools: () => echo, guide: async () => 'GUIDE', onEvent: e => events.push(e as { type: string; text?: string }), retryDelaysMs: [10] })
    await lead.send('PLEASE DO X', 'owner')
    while (lead.busy()) await new Promise<void>(r => setTimeout(r, 5))
    expect(s.got.length).toBe(2)
    expect(events.some(e => e.type === 'error')).toBe(false)
    expect(s.got[1]!.body.messages.map(m => String(m.content)).some(c => c.includes('PLEASE DO X'))).toBe(true)
  } finally {
    await s.close()
  }
})

test('the lead chat starts a new conversation with the guide when the history is refused, and stop still cancels a slow first answer', async () => {
  const N = 6
  const s = await server((r, res, n) => {
    if (r.body.messages.length > N) {
      res.writeHead(400)
      res.end('maximum context length is exceeded')
    } else if (n === 6) setTimeout(() => sse(res, say('late')), 300)
    else sse(res, say('ok'))
  })
  try {
    const events: { type: string; text?: string }[] = []
    const lead = leadChat({ sdk: directSdk(provider(s.url), 'lab/qwen', { key: KEY }), cwd: '/tmp', model: 'lab/qwen', tools: () => echo, guide: async () => 'GUIDE', onEvent: e => events.push(e as { type: string; text?: string }), retryDelaysMs: [] })
    const turn = async (t: string) => {
      await lead.send(t, 'owner')
      while (lead.busy()) await new Promise<void>(r => setTimeout(r, 5))
    }
    for (const t of ['t0', 't1', 't2']) await turn(t)
    expect(events.filter(e => e.type === 'answer').length).toBe(3)
    const before = s.got.length
    await turn('t3')
    // refused (history of 4 + 1), then again on a fresh conversation that carries the guide
    expect(s.got.length).toBe(before + 2)
    const again = s.got[before + 1]!.body.messages
    expect(again.length).toBe(1)
    expect(String(again[0]!.content).startsWith('GUIDE')).toBe(true)
    expect(events.filter(e => e.type === 'answer').length).toBe(4)
    expect(events.some(e => e.type === 'error')).toBe(false)
    // a slow first answer: stop cancels it
    await lead.send('slow', 'owner')
    await new Promise<void>(r => setTimeout(r, 50))
    await lead.stop()
    while (lead.busy()) await new Promise<void>(r => setTimeout(r, 5))
    expect(events.some(e => e.type === 'stopped')).toBe(true)
  } finally {
    await s.close()
  }
})
