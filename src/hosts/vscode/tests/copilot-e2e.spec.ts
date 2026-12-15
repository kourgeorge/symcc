// The owner's own model on the real GitHub Copilot runtime (../copilot.ts), with no GitHub sign-in: the copilot CLI on
// this machine, a fresh empty home for it, and an OpenAI-compatible server this test runs on 127.0.0.1 that answers
// every chat with one word. Nothing goes to a real model service: the runtime's proxy is a port where nothing answers,
// and only 127.0.0.1 is reached directly. Runs only with SYMCC_E2E_COPILOT=1, on COPILOT_CLI_PATH (else the copilot on
// the PATH or where its installers put it; "sdk": the SDK's own runtime); it prints which endpoints the runtime called.
// Run with `SYMCC_E2E_COPILOT=1 npx -y bun test ./tests/copilot-e2e.spec.ts` in src/hosts/vscode/.
import { test, expect } from 'bun:test'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { copilotCli, copilotSdk, type CopilotModule } from '../copilot'
import type { ModelsConfig, Provider } from '../contract'
import type { SdkStep } from '../sdk'

const ON = process.env.SYMCC_E2E_COPILOT === '1'
const KEY = 'sk-e2e-0123456789abcdef'
const WORD = 'Ready'

type Seen = { method: string; path: string; key: boolean; stream?: boolean; model?: string; messages?: number; tools?: number }

/** An OpenAI-compatible server: its model list, chat completions and responses, streamed or not, each answering WORD. */
async function fakeOpenAi() {
  const seen: Seen[] = []
  const s = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', d => (raw += String(d)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      } catch {
        body = {}
      }
      const path = (req.url ?? '').split('?')[0]!
      seen.push({
        method: req.method ?? '',
        path,
        key: req.headers.authorization === `Bearer ${KEY}`,
        ...(body.stream !== undefined ? { stream: body.stream === true } : {}),
        ...(typeof body.model === 'string' ? { model: body.model } : {}),
        ...(Array.isArray(body.messages) ? { messages: body.messages.length } : Array.isArray(body.input) ? { messages: body.input.length } : {}),
        ...(Array.isArray(body.tools) ? { tools: body.tools.length } : {}),
      })
      const model = typeof body.model === 'string' ? body.model : 'fake-model'
      if (req.method === 'GET' && path.endsWith('/models')) return json(res, { object: 'list', data: [{ id: 'fake-model', object: 'model', owned_by: 'test', max_model_len: 32768 }] })
      if (req.method === 'POST' && path.endsWith('/chat/completions')) return body.stream ? chatStream(res, model) : json(res, chat(model))
      if (req.method === 'POST' && path.endsWith('/responses')) return body.stream ? responsesStream(res, model) : json(res, response(model))
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `no ${path} here` } }))
    })
  })
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  return { port: (s.address() as AddressInfo).port, seen, close: () => new Promise<void>(r => s.close(() => r())) }
}

const json = (res: ServerResponse, body: unknown) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
const usage = { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 }
const chat = (model: string) => ({ id: 'chatcmpl-1', object: 'chat.completion', created: 1764600000, model, choices: [{ index: 0, message: { role: 'assistant', content: WORD }, finish_reason: 'stop' }], usage })
function chatStream(res: ServerResponse, model: string) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const chunk = (choices: unknown[], more: Record<string, unknown> = {}) => res.write(`data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1764600000, model, choices, ...more })}\n\n`)
  chunk([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }])
  chunk([{ index: 0, delta: { content: WORD }, finish_reason: null }])
  chunk([{ index: 0, delta: {}, finish_reason: 'stop' }])
  chunk([], { usage })
  res.end('data: [DONE]\n\n')
}
const item = { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: WORD, annotations: [] }] }
const response = (model: string) => ({ id: 'resp_1', object: 'response', created_at: 1764600000, status: 'completed', model, output: [item], usage: { input_tokens: 12, output_tokens: 1, total_tokens: 13 } })
function responsesStream(res: ServerResponse, model: string) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const event = (type: string, data: Record<string, unknown>) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  event('response.created', { response: { ...response(model), status: 'in_progress', output: [] } })
  event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } })
  event('response.content_part.added', { item_id: 'msg_1', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } })
  event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: WORD })
  event('response.output_text.done', { item_id: 'msg_1', output_index: 0, content_index: 0, text: WORD })
  event('response.output_item.done', { output_index: 0, item })
  event('response.completed', { response: response(model) })
  res.end()
}

/** A port where nothing listens: the runtime's proxy, so nothing leaves this machine. */
async function closedPort(): Promise<number> {
  const s = createServer()
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  await new Promise<void>(r => s.close(() => r()))
  return port
}

/** Every file under `dir` that holds `text`. */
async function filesWith(dir: string, text: string): Promise<string[]> {
  const found: string[] = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const p = join(dir, name)
    const st = await stat(p).catch(() => undefined)
    if (st?.isDirectory()) found.push(...(await filesWith(p, text)))
    else if (st?.isFile() && st.size < 20_000_000 && (await readFile(p, 'utf8').catch(() => '')).includes(text)) found.push(p)
  }
  return found
}

test.skipIf(!ON)(
  "the owner's model on the real Copilot runtime with no GitHub sign-in: an agent's turn, a provider's test (chat completions and responses) and an agent as Cursor's run it all get the server's answer, and no file holds the key",
  async () => {
    const server = await fakeOpenAi()
    const home = await mkdtemp('/tmp/symcc-e2e-copilot-')
    const own = process.env.COPILOT_CLI_PATH === 'sdk'
    const cli = own ? undefined : process.env.COPILOT_CLI_PATH || copilotCli()
    expect(own || typeof cli === 'string').toBe(true)
    const proxy = `http://127.0.0.1:${await closedPort()}`
    // the runtime's own environment: an empty home, no GitHub token, a proxy where nothing answers, 127.0.0.1 direct
    const env: Record<string, string | undefined> = { ...process.env, HOME: home, COPILOT_HOME: join(home, '.copilot'), XDG_CONFIG_HOME: join(home, '.config'), HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
    for (const k of Object.keys(env)) if (/^(gh_token|github_token|copilot_github_token|gh_enterprise_token|github_enterprise_token|copilot_cli_path)$/i.test(k)) delete env[k]
    const real = (await import('@microsoft/copilot-sdk')) as unknown as CopilotModule
    const signedIn: boolean[] = []
    const load = async (): Promise<CopilotModule> => ({
      CopilotClient: class {
        constructor(o: { mode: 'coding-agent'; runtime: unknown }) {
          const c = new real.CopilotClient(o)
          const auth = c.getAuthStatus.bind(c)
          c.getAuthStatus = async () => {
            const a = await auth()
            signedIn.push(a.isAuthenticated)
            return a
          }
          return c
        }
      } as unknown as CopilotModule['CopilotClient'],
      RuntimeConnection: { forSpawnedStdio: o => real.RuntimeConnection.forSpawnedStdio({ ...(o as object), ...(cli ? { path: cli } : {}), env, baseDirectory: join(home, '.copilot') } as never) },
    })
    const provider: Provider = { id: 'fake', name: 'Fake server', type: 'openai', baseUrl: `http://127.0.0.1:${server.port}/v1`, models: [{ id: 'fake-model', contextTokens: 32768, outputTokens: 4096 }] }
    const config: ModelsConfig = { providers: [provider], keys: { fake: KEY } }
    const sdk = copilotSdk({ load, env: {}, models: () => config })
    const report: Record<string, unknown> = { cli: cli ?? "the SDK's own runtime" }
    try {
      const agent = await sdk.create({ model: sdk.defaultModel, cwd: home, tools: {}, disallowedTools: ['task', 'webSearch', 'webFetch'] })
      report.signedIn = signedIn
      const steps: SdkStep[] = []
      const t0 = Date.now()
      const r = await (await agent.send('Say the word Ready, and nothing else.', { onStep: s => void steps.push(s) })).wait()
      report.turn = { status: r.status, result: r.result, error: r.error, ms: Date.now() - t0, steps: steps.map(s => `${s.kind}: ${s.text.slice(0, 120)}`) }
      await agent.close()
      const t1 = Date.now()
      const asked = await sdk.ask({ provider, key: KEY, model: 'fake-model', prompt: 'This is a connection test. Answer with one word.', timeoutMs: 60_000 }).then(
        words => ({ words }),
        (err: Error) => ({ error: err.message }),
      )
      report.ask = { ...asked, ms: Date.now() - t1 }
      // the same server as one that speaks OpenAI's responses API
      const responses = await sdk.ask({ provider: { ...provider, wireApi: 'responses' }, key: KEY, model: 'fake-model', prompt: 'This is a connection test. Answer with one word.', timeoutMs: 60_000 }).then(
        words => ({ words }),
        (err: Error) => ({ error: err.message }),
      )
      report.askResponses = responses
      // as Cursor's agents run the owner's models: GitHub Copilot's models off, no sign-in asked for
      const routed = copilotSdk({ load, env: {}, models: () => config, capi: false })
      const auths = signedIn.length
      const theirs = await routed.create({ model: 'fake/fake-model', cwd: home, tools: {}, disallowedTools: ['task'] })
      const rr = await (await theirs.send('Say the word Ready, and nothing else.')).wait()
      report.cursorEngine = { status: rr.status, result: rr.result, authChecks: signedIn.length - auths }
      await theirs.close()
      await routed.close?.()
      report.endpoints = server.seen
      report.keyInFiles = (await filesWith(home, KEY)).map(f => f.slice(home.length))
      expect(r.status).toBe('finished')
      expect(r.result).toContain(WORD)
      expect(asked).toEqual({ words: WORD })
      expect(responses).toEqual({ words: WORD })
      expect([rr.status, rr.result, signedIn.length - auths]).toEqual(['finished', WORD, 0])
      expect(server.seen.filter(x => x.method === 'POST' && x.key).map(x => x.path)).toEqual(['/v1/chat/completions', '/v1/chat/completions', '/v1/responses', '/v1/chat/completions'])
      expect(report.keyInFiles).toEqual([])
    } finally {
      report.endpoints ??= server.seen
      console.log(`copilot e2e: ${JSON.stringify(report, null, 2)}`)
      await sdk.close?.().catch(() => undefined)
      await server.close()
      await rm(home, { recursive: true, force: true })
    }
  },
  240_000,
)
