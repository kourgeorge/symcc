// The Settings page's checks of a provider of the owner's own (protocol.ts provider-check): "models" asks its endpoint
// for its model list through serve's proxy, as the agents' runtime would reach it; "test" has one of its models answer
// a short line through that runtime. Each says how every step went, in plain words; its key is never in one.
import type { Provider, ProviderModel } from './contract'
import type { CopilotSdk } from './copilot'
import type { ProviderCheckStep } from './providers'
import { scrubbed } from './models-config'
import { short } from './steps'

export type ProviderCheck = { steps: ProviderCheckStep[]; models?: ProviderModel[] }

/** Azure's api-version for the model list when the provider names none. */
export const AZURE_API_VERSION = '2024-10-21'
const LIST_TIMEOUT_MS = 15_000
export const TEST_TIMEOUT_MS = 60_000
export const TEST_PROMPT = 'This is a connection test. Answer with one word.'

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; statusText: string; headers: { get: (n: string) => string | null }; text: () => Promise<string> }>

/** `env`: where the proxy is read from (the process's when absent); `fetch`: a test's. */
export type ListOptions = { env?: Record<string, string | undefined>; fetch?: Fetch; timeoutMs?: number }

/** undici's fetch through the proxy `env` names (HTTPS_PROXY, HTTP_PROXY, NO_PROXY), as the agents' calls go. */
async function proxiedFetch(env: Record<string, string | undefined>): Promise<Fetch> {
  const { fetch, EnvHttpProxyAgent } = await import('undici')
  const dispatcher = new EnvHttpProxyAgent({
    httpProxy: env.http_proxy ?? env.HTTP_PROXY ?? '',
    httpsProxy: env.https_proxy ?? env.HTTPS_PROXY ?? '',
    noProxy: env.no_proxy ?? env.NO_PROXY ?? '',
  })
  return (url, init) => fetch(url, { ...init, dispatcher }) as never
}

/** The address of `p`'s model list, and the headers to ask it with (`key` among them, never in the address). */
export function modelListRequest(p: Provider, key: string | undefined): { url: string; headers: Record<string, string> } {
  const base = p.baseUrl.replace(/\/+$/, '')
  const headers: Record<string, string> = { accept: 'application/json', ...(p.headers ?? {}) }
  if (p.type === 'anthropic') {
    if (key) headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
    return { url: `${/\/v1$/.test(base) ? base : `${base}/v1`}/models?limit=1000`, headers }
  }
  if (p.type === 'google') {
    if (key) headers['x-goog-api-key'] = key
    return { url: `${/\/v1(beta)?$/.test(base) ? base : `${base}/v1beta`}/models?pageSize=1000`, headers }
  }
  if (p.type === 'azure') {
    if (key) headers['api-key'] = key
    const root = /\/openai(\/v1)?$/.test(base) ? base : `${base}/openai`
    return { url: `${root}/models?api-version=${encodeURIComponent(p.azureApiVersion || AZURE_API_VERSION)}`, headers }
  }
  if (key) headers.authorization = `Bearer ${key}`
  return { url: `${base}/models`, headers }
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined)
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The models an endpoint's list names, with their context size where it says it (vLLM's max_model_len, Gemini's inputTokenLimit, ...). */
export function modelsOfList(body: unknown, type: Provider['type']): ProviderModel[] | undefined {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const list = Array.isArray(b.data) ? b.data : Array.isArray(b.models) ? b.models : undefined
  if (!list) return undefined
  const out: ProviderModel[] = []
  for (const x of list) {
    const m = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
    if (type === 'google' && Array.isArray(m.supportedGenerationMethods) && !m.supportedGenerationMethods.includes('generateContent')) continue
    const id = type === 'google' ? str(m.name).replace(/^models\//, '') || str(m.id) : str(m.id) || str(m.name)
    if (!id || out.some(o => o.id === id)) continue
    const name = str(m.display_name) || str(m.displayName)
    const contextTokens = num(m.max_model_len) ?? num(m.context_length) ?? num(m.context_window) ?? num(m.max_context_length) ?? num(m.inputTokenLimit) ?? num(m.max_input_tokens)
    const outputTokens = num(m.outputTokenLimit) ?? num(m.max_output_tokens)
    out.push({ id, ...(name && name !== id ? { name } : {}), ...(contextTokens ? { contextTokens } : {}), ...(outputTokens ? { outputTokens } : {}) })
  }
  return out
}

/** Why `host` couldn't be reached, in plain words, from the error fetch threw. */
export function unreachedWords(err: unknown, host: string, timeoutMs: number): string {
  const e = err as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string; name?: string } }
  // Node's fetch names the system's error in its cause; Bun's (in tests) its own, on the error
  const code = e?.cause?.code ?? ({ ConnectionRefused: 'ECONNREFUSED', ConnectionClosed: 'ECONNRESET' } as Record<string, string>)[e?.code ?? ''] ?? e?.code ?? ''
  const said = `${e?.cause?.message ?? ''} ${e?.message ?? ''}`
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT') return `${host} didn't answer within ${Math.round(timeoutMs / 1000)} s`
  if (code === 'ENOTFOUND') return `There is no ${host.replace(/:\d+$/, '')} (its name isn't found): check the address`
  if (code === 'EAI_AGAIN') return `The name ${host.replace(/:\d+$/, '')} couldn't be looked up now (DNS): try again, or check the network`
  if (code === 'ECONNREFUSED') return `Nothing answers at ${host}: is the server running, and is the port right?`
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE') return `${host} closed the connection`
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return `${host} can't be reached from this machine (no route to it)`
  if (/wrong version number|ERR_SSL_WRONG_VERSION_NUMBER|packet length too long/i.test(`${code} ${said}`)) return `${host} doesn't speak https on that port: should the address start with http://?`
  if (/^(CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|ERR_TLS_)/.test(code)) return `${host}'s certificate isn't trusted on this machine (${code})`
  if (/bad port/i.test(said)) return `symcc can't connect to that port: fetch refuses it, pick another one`
  if (/proxy/i.test(said)) return `The proxy didn't let the request through (${short(said.replace(/\/\/[^@/\s]*@/g, '//').trim(), 200)})`
  return `${host} couldn't be reached: ${short(said.trim() || String(err), 200)}`
}

/** What the endpoint said went wrong (its error message), in a few words. */
function errorOf(text: string): string {
  try {
    const b = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown }
    const said = typeof b.error === 'string' ? b.error : (b.error?.message ?? b.message ?? b.detail)
    if (typeof said === 'string' && said.trim()) return short(said.trim(), 200)
  } catch {
    // not JSON: its first line
  }
  return short(text.split('\n').find(l => l.trim())?.trim() ?? '', 120)
}

/** Asks `p`'s endpoint for its models with `key`: reaching it, the key, the list. */
export async function listProviderModels(p: Provider, key: string | undefined, o: ListOptions = {}): Promise<ProviderCheck> {
  const timeoutMs = o.timeoutMs ?? LIST_TIMEOUT_MS
  const { url, headers } = modelListRequest(p, key)
  const at = new URL(url)
  const host = at.host
  const scrub = (t: string) => scrubbed(t, key ? [key] : [])
  const steps: ProviderCheckStep[] = []
  const fetch = o.fetch ?? (await proxiedFetch(o.env ?? process.env))
  const t0 = Date.now()
  let res: Awaited<ReturnType<Fetch>>
  let body: string
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
    body = await res.text()
  } catch (err) {
    steps.push({ step: `Reach ${host}`, ok: false, text: scrub(unreachedWords(err, host, timeoutMs)), ms: Date.now() - t0 })
    return { steps }
  }
  const ms = Date.now() - t0
  steps.push({ step: `Reach ${host}`, ok: true, text: `${host} answered (HTTP ${res.status})`, ms })
  const said = scrub(errorOf(body))
  if (res.status === 401 || res.status === 403) {
    const why = key ? `The server refused the key${said ? `: ${said}` : ''}` : `The server asks for a key, and ${p.name} has none: set its key`
    steps.push({ step: 'The key', ok: false, text: why })
    return { steps }
  }
  steps.push({ step: 'The key', ok: true, text: key ? 'The server took the key' : 'The server asked for no key' })
  const where = `${at.origin}${at.pathname}`
  if (res.status === 404) {
    steps.push({ step: 'The models', ok: false, text: `There is no model list at ${where}: check the address${p.type === 'openai' ? ' (an OpenAI-compatible one usually ends in /v1)' : ''}` })
    return { steps }
  }
  if (res.status < 200 || res.status >= 300) {
    steps.push({ step: 'The models', ok: false, text: `The server answered HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${said ? `: ${said}` : ''}` })
    return { steps }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    parsed = undefined
  }
  const models = modelsOfList(parsed, p.type)
  if (!models) {
    steps.push({ step: 'The models', ok: false, text: `The answer at ${where} is no model list (${res.headers.get('content-type')?.split(';')[0] || 'no content type'})` })
    return { steps }
  }
  steps.push({ step: 'The models', ok: models.length > 0, text: models.length ? `${models.length} model${models.length === 1 ? '' : 's'}` : 'The server lists no models' })
  return { steps, models }
}

/** Has `model` of `p` answer TEST_PROMPT through the Copilot runtime, with `key`: the runtime starting, the answer. */
export async function testProviderModel(p: Provider, key: string | undefined, model: string, copilot: () => CopilotSdk, timeoutMs = TEST_TIMEOUT_MS): Promise<ProviderCheck> {
  const scrub = (t: string) => scrubbed(t, key ? [key] : [])
  const steps: ProviderCheckStep[] = []
  let t0 = Date.now()
  let sdk: CopilotSdk
  try {
    sdk = copilot()
    await sdk.start()
  } catch (err) {
    steps.push({ step: 'Start the runtime', ok: false, text: scrub((err as Error).message), ms: Date.now() - t0 })
    return { steps }
  }
  steps.push({ step: 'Start the runtime', ok: true, text: 'The GitHub Copilot runtime is running', ms: Date.now() - t0 })
  t0 = Date.now()
  try {
    const words = await sdk.ask({ provider: p, ...(key ? { key } : {}), model, prompt: TEST_PROMPT, timeoutMs })
    steps.push({ step: `${model} answers`, ok: true, text: `"${short(scrub(words.trim()), 200)}"`, ms: Date.now() - t0 })
  } catch (err) {
    steps.push({ step: `${model} answers`, ok: false, text: scrub((err as Error).message), ms: Date.now() - t0 })
  }
  return { steps }
}
