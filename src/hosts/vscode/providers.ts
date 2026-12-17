// Model providers of the owner's own: an endpoint they run or pay for (an OpenAI-compatible server such as vLLM,
// LiteLLM or Ollama, OpenAI, Azure OpenAI, Anthropic, Google) with its models. The extension keeps them in
// symcc.providers (a machine setting, so a project's settings can't send the owner's requests elsewhere) and their keys
// in the editor's secret storage; serve gets both on stdin (contract.ts, ExtensionLine "models"), never on its command
// line or in its environment, and runs agents on them through the GitHub Copilot runtime, the one agent runtime that
// takes a provider of the owner's own. Plain data and pure functions: the webview bundle imports this file too.
import type { SdkModelInfo } from './sdk'
import type { ModelsConfig, Provider, ProviderModel, ProviderType } from './contract'
import { EFFORT_WORDS } from './copilot-models'

export type { ModelsConfig, Provider, ProviderModel, ProviderType }
export const PROVIDER_TYPES: readonly ProviderType[] = ['openai', 'azure', 'anthropic', 'google']

/** A starting point for a new provider: its API, its endpoint with <placeholders>, and whether it takes a key. */
export type ProviderTemplate = { id: string; label: string; detail: string; type: ProviderType; baseUrl: string; key: 'needed' | 'optional' | 'none'; wireApi?: 'completions' | 'responses' }

export const PROVIDER_TEMPLATES: readonly ProviderTemplate[] = [
  { id: 'compatible', label: 'OpenAI-compatible server', detail: 'vLLM, LiteLLM, LM Studio, a company gateway: any server with /v1/chat/completions', type: 'openai', baseUrl: 'https://<host>/v1', key: 'optional' },
  { id: 'openai', label: 'OpenAI', detail: 'api.openai.com with an API key', type: 'openai', baseUrl: 'https://api.openai.com/v1', key: 'needed', wireApi: 'responses' },
  { id: 'azure', label: 'Azure OpenAI', detail: 'Your Azure resource; each model is a deployment', type: 'azure', baseUrl: 'https://<resource>.openai.azure.com', key: 'needed' },
  { id: 'anthropic', label: 'Anthropic', detail: 'api.anthropic.com with an API key', type: 'anthropic', baseUrl: 'https://api.anthropic.com', key: 'needed' },
  { id: 'google', label: 'Google Gemini', detail: 'The Gemini API with an API key', type: 'google', baseUrl: 'https://generativelanguage.googleapis.com', key: 'needed' },
  { id: 'ollama', label: 'Ollama', detail: 'Models on this machine, through Ollama', type: 'openai', baseUrl: 'http://localhost:11434/v1', key: 'none' },
]

/** Provider ids the menus and settings use for something else. */
const RESERVED = new Set(['cursor', 'copilot', 'claude', 'auto', 'default', 'symcc'])
/** Headers that carry a key, which belongs in the secret storage. */
const KEY_HEADERS = new Set(['authorization', 'api-key', 'x-api-key', 'proxy-authorization'])
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined)

/** Why `id` can't name a new provider among `taken` (the ids in use), or nothing when it can. */
export function providerIdProblem(id: string, taken: readonly string[] = []): string | undefined {
  if (!ID.test(id)) return `"${id}" can't name a provider: use 1 to 40 lower-case letters, digits and -, starting with a letter or digit`
  if (RESERVED.has(id)) return `"${id}" names something else in symcc: choose another name`
  if (taken.includes(id)) return `a provider is named "${id}" already`
  return undefined
}

/** Model `v` as symcc keeps it, or why it can't. */
function modelFrom(v: unknown): ProviderModel | string {
  const m = obj(v)
  const id = text(m.id)
  if (!id) return 'a model has no id'
  const name = text(m.name)
  const efforts = Array.isArray(m.efforts) ? [...new Set(m.efforts.map(text).filter(Boolean))] : []
  return {
    id,
    ...(name && name !== id ? { name } : {}),
    ...(count(m.contextTokens) ? { contextTokens: count(m.contextTokens) } : {}),
    ...(count(m.outputTokens) ? { outputTokens: count(m.outputTokens) } : {}),
    ...(m.vision === true ? { vision: true } : {}),
    ...(efforts.length ? { efforts } : {}),
  }
}

/** Provider `v` as symcc keeps it, or why it can't; `taken`: the ids of the ones before it. */
function providerFrom(v: unknown, taken: readonly string[]): { provider?: Provider; problems: string[] } {
  const p = obj(v)
  const id = text(p.id)
  const idProblem = providerIdProblem(id, taken)
  if (idProblem) return { problems: [idProblem] }
  const type = p.type === undefined ? 'openai' : p.type
  if (!PROVIDER_TYPES.includes(type as ProviderType)) return { problems: [`provider ${id}: its type is one of ${PROVIDER_TYPES.join(', ')}, not ${JSON.stringify(p.type)}`] }
  const baseUrl = text(p.baseUrl).replace(/\/+$/, '')
  let url: URL | undefined
  try {
    url = new URL(baseUrl)
  } catch {
    url = undefined
  }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || /[<>]/.test(baseUrl)) return { problems: [`provider ${id}: "${baseUrl}" is no http or https address`] }
  if (url.username || url.password) return { problems: [`provider ${id}: its address holds a user name or password; keep the key in its key instead`] }
  const problems: string[] = []
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(obj(p.headers))) {
    const n = name.trim()
    if (!n || typeof value !== 'string') continue
    if (KEY_HEADERS.has(n.toLowerCase())) problems.push(`provider ${id}: header ${n} is left out: a key goes in the provider's key, kept in the editor's secret storage`)
    else headers[n] = value
  }
  const models: ProviderModel[] = []
  for (const m of Array.isArray(p.models) ? p.models : []) {
    const model = modelFrom(m)
    if (typeof model === 'string') problems.push(`provider ${id}: ${model}`)
    else if (models.some(x => x.id === model.id)) problems.push(`provider ${id}: model ${model.id} is listed twice`)
    else models.push(model)
  }
  const wireApi = p.wireApi === 'responses' || p.wireApi === 'completions' ? p.wireApi : undefined
  const azureApiVersion = type === 'azure' ? text(p.azureApiVersion) : ''
  const name = text(p.name) || id
  const provider: Provider = {
    id,
    name,
    type: type as ProviderType,
    baseUrl,
    ...(wireApi && type !== 'anthropic' && type !== 'google' ? { wireApi } : {}),
    ...(azureApiVersion ? { azureApiVersion } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    models,
    ...(p.off === true ? { off: true } : {}),
  }
  return { provider, problems }
}

/**
 * symcc.providers as symcc uses it: each provider and model that is well formed, and why the others are left out (or
 * changed). Read from settings and from the webview alike, so a hand edit can't hand serve something it can't run.
 */
export function providersFrom(value: unknown): { providers: Provider[]; problems: string[] } {
  const providers: Provider[] = []
  const problems: string[] = []
  if (value !== undefined && !Array.isArray(value)) return { providers, problems: ['symcc.providers is a list of providers'] }
  for (const v of value ?? []) {
    const r = providerFrom(v, providers.map(p => p.id))
    if (r.provider) providers.push(r.provider)
    problems.push(...r.problems)
  }
  return { providers, problems }
}

/** The id a model of provider `p` is picked by, in every model menu and setting: "<provider id>/<model id>". */
export const modelKey = (p: Pick<Provider, 'id'>, m: Pick<ProviderModel, 'id'>): string => `${p.id}/${m.id}`

/** The provider and model `key` names (a model id may hold "/" too), when it is one of `providers`' (on or off). */
export function modelOf(key: string, providers: readonly Provider[]): { provider: Provider; model: ProviderModel } | undefined {
  const cut = key.indexOf('/')
  if (cut < 1) return undefined
  const provider = providers.find(p => p.id === key.slice(0, cut))
  const model = provider?.models.find(m => m.id === key.slice(cut + 1))
  return provider && model ? { provider, model } : undefined
}

/** The providers that are on, with at least one model. */
export const providersOn = (providers: readonly Provider[]): Provider[] => providers.filter(p => !p.off && p.models.length)

/** The models of the providers that are on, as the host lists models: each under its provider's name, with its efforts (medium by default). */
export function providerModelInfos(providers: readonly Provider[]): SdkModelInfo[] {
  return providersOn(providers).flatMap(p =>
    p.models.map(m => {
      const efforts = m.efforts ?? []
      const def = efforts.includes('medium') ? 'medium' : efforts[0]
      return {
        id: modelKey(p, m),
        label: m.name || m.id,
        provider: p.name,
        options: efforts.length ? [{ id: 'reasoning', label: 'Reasoning', values: efforts.map(v => ({ value: v, label: EFFORT_WORDS[v] ?? v })) }] : [],
        variants: efforts.length ? efforts.map(v => ({ params: { reasoning: v }, ...(v === def ? { isDefault: true } : {}) })) : [{ params: {}, isDefault: true }],
      }
    }),
  )
}

/** A provider as the Copilot runtime takes it in a session's inference.providers (its SDK's NamedProviderConfig). */
export type CopilotProvider = { name: string; type: ProviderType; baseUrl: string; apiKey?: string; wireApi?: 'completions' | 'responses'; azure?: { apiVersion: string }; headers?: Record<string, string> }
/** A model as the Copilot runtime takes it in a session's inference.models (its SDK's ProviderModelConfig); picked as <provider>/<id>. */
export type CopilotProviderModel = {
  id: string
  provider: string
  name: string
  maxContextWindowTokens?: number
  maxOutputTokens?: number
  capabilities: { supports: { toolCalls: boolean; vision: boolean; reasoningEffort: boolean } }
}

/** The providers that are on, and their models, as a Copilot session's `inference` takes them, with each one's key from `keys` (by provider id). */
export function copilotInference(providers: readonly Provider[], keys: Readonly<Record<string, string>>): { providers: CopilotProvider[]; models: CopilotProviderModel[] } {
  const on = providersOn(providers)
  return {
    providers: on.map(p => ({
      name: p.id,
      type: p.type,
      baseUrl: p.baseUrl,
      ...(keys[p.id] ? { apiKey: keys[p.id] } : {}),
      ...(p.wireApi ? { wireApi: p.wireApi } : {}),
      ...(p.azureApiVersion ? { azure: { apiVersion: p.azureApiVersion } } : {}),
      ...(p.headers ? { headers: { ...p.headers } } : {}),
    })),
    models: on.flatMap(p =>
      p.models.map(m => ({
        id: m.id,
        provider: p.id,
        name: m.name || m.id,
        ...(m.contextTokens ? { maxContextWindowTokens: m.contextTokens } : {}),
        ...(m.outputTokens ? { maxOutputTokens: m.outputTokens } : {}),
        capabilities: { supports: { toolCalls: true, vision: m.vision === true, reasoningEffort: !!m.efforts?.length } },
      })),
    ),
  }
}

/** One step of a provider's check, as the Settings page shows it: what was tried, whether it worked, and what came back. */
export type ProviderCheckStep = { step: string; ok: boolean; text: string; ms?: number }
