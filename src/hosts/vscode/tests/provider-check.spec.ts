// The Settings page's checks of a provider of the owner's own (../provider-check.ts), against a server this test runs on
// 127.0.0.1: the model list of an OpenAI-compatible server, a refused key, an address where nothing answers, and the
// one-line test through the Copilot runtime. No key is ever in a step.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { listProviderModels, modelListRequest, modelsOfList, testProviderModel, unreachedWords, TEST_PROMPT } from '../provider-check'
import type { CopilotAsk, CopilotSdk } from '../copilot'
import type { Provider } from '../contract'

const KEY = 'sk-test-0123456789abcdef'

/** A server on 127.0.0.1 answering each request with `answer`; the requests it got are kept. */
async function server(answer: (req: IncomingMessage, res: ServerResponse) => void) {
  const got: { url: string; headers: IncomingMessage['headers'] }[] = []
  const s = createServer((req, res) => {
    got.push({ url: req.url ?? '', headers: req.headers })
    answer(req, res)
  })
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  return { port, got, close: () => new Promise<void>(r => s.close(() => r())) }
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const provider = (port: number, more: Partial<Provider> = {}): Provider => ({ id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, models: [], ...more })
const noProxy = { env: {} }

test("an OpenAI-compatible server's models, with the context size vLLM gives; the key goes as a bearer header, the provider's own headers along", async () => {
  const s = await server((_req, res) =>
    json(res, 200, { object: 'list', data: [{ id: 'meta-llama/Llama-3.3-70B', object: 'model', max_model_len: 131072 }, { id: 'qwen3', object: 'model' }, { id: 'qwen3' }] }),
  )
  try {
    const r = await listProviderModels(provider(s.port, { headers: { 'X-Team': 'infra' } }), KEY, noProxy)
    expect(r.steps.map(x => [x.step, x.ok, x.text])).toEqual([
      [`Reach 127.0.0.1:${s.port}`, true, `127.0.0.1:${s.port} answered (HTTP 200)`],
      ['The key', true, 'The server took the key'],
      ['The models', true, '2 models'],
    ])
    expect(typeof r.steps[0]!.ms).toBe('number')
    expect(r.models).toEqual([{ id: 'meta-llama/Llama-3.3-70B', contextTokens: 131072 }, { id: 'qwen3' }])
    expect(s.got[0]!.url).toBe('/v1/models')
    expect(s.got[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(s.got[0]!.headers['x-team']).toBe('infra')
    expect(JSON.stringify(r)).not.toContain(KEY)

    // with no key the server is asked without one
    const open = await listProviderModels(provider(s.port), undefined, noProxy)
    expect(open.steps[1]!.text).toBe('The server asked for no key')
    expect(s.got[1]!.headers.authorization).toBe(undefined)
  } finally {
    await s.close()
  }
})

test('a refused key is said in plain words, with what the server said, and the key the server echoed is not in it', async () => {
  const s = await server((_req, res) => json(res, 401, { error: { message: `Incorrect API key provided: ${KEY}`, type: 'invalid_request_error' } }))
  try {
    const r = await listProviderModels(provider(s.port), KEY, noProxy)
    expect(r.steps.map(x => [x.step, x.ok])).toEqual([
      [`Reach 127.0.0.1:${s.port}`, true],
      ['The key', false],
    ])
    expect(r.steps[1]!.text).toBe('The server refused the key: Incorrect API key provided: [key]')
    expect(r.models).toBe(undefined)
    expect(JSON.stringify(r)).not.toContain(KEY)
    const none = await listProviderModels(provider(s.port), undefined, noProxy)
    expect(none.steps[1]!.text).toBe('The server asks for a key, and Lab vLLM has none: set its key')
  } finally {
    await s.close()
  }
})

test('an address where nothing answers, a wrong path and an answer that is no model list each say what is wrong', async () => {
  const s = await server((req, res) => (req.url === '/v1/models' ? (res.writeHead(200, { 'content-type': 'text/html' }), res.end('<html>login</html>')) : json(res, 404, { detail: 'Not Found' })))
  const closed = await server(() => undefined)
  await closed.close()
  try {
    const gone = await listProviderModels(provider(closed.port), KEY, noProxy)
    expect(gone.steps.map(x => [x.step, x.ok, x.text])).toEqual([[`Reach 127.0.0.1:${closed.port}`, false, `Nothing answers at 127.0.0.1:${closed.port}: is the server running, and is the port right?`]])
    const path = await listProviderModels(provider(s.port, { baseUrl: `http://127.0.0.1:${s.port}` }), KEY, noProxy)
    expect(path.steps[2]).toEqual({ step: 'The models', ok: false, text: `There is no model list at http://127.0.0.1:${s.port}/models: check the address (an OpenAI-compatible one usually ends in /v1)` })
    const html = await listProviderModels(provider(s.port), KEY, noProxy)
    expect(html.steps[2]).toEqual({ step: 'The models', ok: false, text: `The answer at http://127.0.0.1:${s.port}/v1/models is no model list (text/html)` })
  } finally {
    await s.close()
  }
})

test("a server that doesn't answer in time, a name that isn't found, a certificate that isn't trusted", () => {
  const cause = (code: string, message = '') => Object.assign(new TypeError('fetch failed'), { cause: { code, message } })
  expect(unreachedWords(Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'llm.example.com', 15_000)).toBe("llm.example.com didn't answer within 15 s")
  expect(unreachedWords(cause('ENOTFOUND'), 'llm.example.com:8443', 15_000)).toBe("There is no llm.example.com (its name isn't found): check the address")
  expect(unreachedWords(cause('SELF_SIGNED_CERT_IN_CHAIN'), 'llm.example.com', 15_000)).toBe("llm.example.com's certificate isn't trusted on this machine (SELF_SIGNED_CERT_IN_CHAIN)")
  expect(unreachedWords(cause('ERR_SSL_WRONG_VERSION_NUMBER'), '127.0.0.1:8000', 15_000)).toBe("127.0.0.1:8000 doesn't speak https on that port: should the address start with http://?")
  expect(unreachedWords(new TypeError('Proxy response (407) !== 200 when HTTP Tunneling via http://me:pw@proxy:8080'), 'api.openai.com', 15_000)).not.toContain('pw@')
})

test("each API's model list: Anthropic's with x-api-key and its version, Gemini's with x-goog-api-key, Azure's with api-key and api-version; never the key in the address", () => {
  const base = { id: 'p', name: 'P', models: [] }
  const anthropic = modelListRequest({ ...base, type: 'anthropic', baseUrl: 'https://api.anthropic.com' }, KEY)
  expect(anthropic.url).toBe('https://api.anthropic.com/v1/models?limit=1000')
  expect([anthropic.headers['x-api-key'], anthropic.headers['anthropic-version']]).toEqual([KEY, '2023-06-01'])
  const google = modelListRequest({ ...base, type: 'google', baseUrl: 'https://generativelanguage.googleapis.com' }, KEY)
  expect(google.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000')
  expect(google.headers['x-goog-api-key']).toBe(KEY)
  const azure = modelListRequest({ ...base, type: 'azure', baseUrl: 'https://team.openai.azure.com', azureApiVersion: '2025-01-01-preview' }, KEY)
  expect(azure.url).toBe('https://team.openai.azure.com/openai/models?api-version=2025-01-01-preview')
  expect(azure.headers['api-key']).toBe(KEY)
  expect(modelListRequest({ ...base, type: 'azure', baseUrl: 'https://team.openai.azure.com/openai/v1' }, undefined).url).toBe('https://team.openai.azure.com/openai/v1/models?api-version=2024-10-21')
  for (const r of [anthropic, google, azure]) expect(r.url).not.toContain(KEY)
  expect(modelsOfList({ models: [{ name: 'models/gemini-3-pro', displayName: 'Gemini 3 Pro', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }] }, 'google')).toEqual([
    { id: 'gemini-3-pro', name: 'Gemini 3 Pro', contextTokens: 1048576, outputTokens: 65536 },
  ])
  expect(modelsOfList({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] }, 'anthropic')).toEqual([{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }])
})

/** A Copilot runtime for the test step: `start` and `ask` do what the test says; the questions are kept. */
function fakeRuntime(o: { start?: () => Promise<void>; ask?: (q: CopilotAsk) => Promise<string> }) {
  const asked: CopilotAsk[] = []
  const sdk = {
    start: o.start ?? (async () => undefined),
    ask: async (q: CopilotAsk) => (asked.push(q), (o.ask ?? (async () => 'Ready.'))(q)),
  } as unknown as CopilotSdk
  return { sdk, asked }
}

test("a model's test: the runtime starts, then the model answers one line, its words shown; or the runtime's error, with no key in it", async () => {
  const p = provider(1, { models: [{ id: 'qwen3' }] })
  const ok = fakeRuntime({ ask: async () => '  Ready.\n' })
  const r = await testProviderModel(p, KEY, 'qwen3', () => ok.sdk)
  expect(r.steps.map(x => [x.step, x.ok, x.text])).toEqual([
    ['Start the runtime', true, 'The GitHub Copilot runtime is running'],
    ['qwen3 answers', true, '"Ready."'],
  ])
  expect(ok.asked[0]).toMatchObject({ provider: p, key: KEY, model: 'qwen3', prompt: TEST_PROMPT, timeoutMs: 60_000 })

  const refused = fakeRuntime({ ask: async () => Promise.reject(new Error(`401 Unauthorized: bad key ${KEY}`)) })
  const no = await testProviderModel(p, KEY, 'qwen3', () => refused.sdk)
  expect(no.steps[1]).toMatchObject({ step: 'qwen3 answers', ok: false, text: '401 Unauthorized: bad key [key]' })

  const missing = fakeRuntime({ start: async () => Promise.reject(new Error('symcc runs your own models on the GitHub Copilot runtime, and found no copilot CLI.')) })
  const none = await testProviderModel(p, KEY, 'qwen3', () => missing.sdk)
  expect(none.steps.map(x => [x.step, x.ok])).toEqual([['Start the runtime', false]])
  expect(missing.asked.length).toBe(0)
})
