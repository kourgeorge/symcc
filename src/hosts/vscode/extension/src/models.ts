// The owner's own model providers as the extension keeps them (../../providers.ts has their format): symcc.providers
// holds them without their keys, the editor's secret storage holds one key per provider id ("cursor": the Cursor API
// key), and serve gets both in a models line on stdin (../../contract.ts). Also the steps of symcc: Add a model
// provider…. No vscode here, so the host's tests (src/hosts/vscode/tests/models.spec.ts) run it.
import type { ExtensionLine, ExtensionToWebview, Provider } from '../../contract'
import { providerIdProblem, providersFrom, type ProviderTemplate } from '../../providers'

/** The id the Cursor API key is kept under, beside the providers' keys (no provider may take it). */
export const CURSOR_KEY = 'cursor'
const SECRET = 'symcc.apiKey.'
/** The secret storage's name for the key of `id`. */
export const secretName = (id: string): string => `${SECRET}${id}`
/** The id a secret storage name holds the key of, when it is one of these. */
export const secretId = (name: string): string | undefined => (name.startsWith(SECRET) && name.length > SECRET.length ? name.slice(SECRET.length) : undefined)

/** Where the extension's global state lists the ids that have a key: the secret storage can't list what it holds. */
export const KEPT = 'symcc.apiKeys'
/** Why `id` can have no key, or nothing when it can: "cursor", or a provider id. */
export const keyIdProblem = (id: string): string | undefined => (id === CURSOR_KEY ? undefined : providerIdProblem(id))
/** The ids the global state lists, as it may hold anything. */
export const keptIds = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === 'string' && !keyIdProblem(id)))] : [])

/** The models line serve gets: the well-formed providers of `setting` (symcc.providers), every key kept by id, and the Cursor API key apart. */
export function modelsLine(setting: unknown, keys: ReadonlyMap<string, string>): Extract<ExtensionLine, { op: 'models' }> {
  const cursorKey = keys.get(CURSOR_KEY)
  return { op: 'models', providers: providersFrom(setting).providers, keys: Object.fromEntries([...keys].filter(([id]) => id !== CURSOR_KEY)), ...(cursorKey ? { cursorKey } : {}) }
}

export type EditorModels = NonNullable<Extract<ExtensionToWebview, { type: 'editor' }>['models']>
/** What the Settings page is told of the providers: the well-formed ones, which ids have a key (`kept`; never the key), and what was left out of `setting`. */
export function editorModels(setting: unknown, kept: Iterable<string>): EditorModels {
  const { providers, problems } = providersFrom(setting)
  const has = new Set(kept)
  const ids = new Set([...providers.map(p => p.id), ...[...has].filter(id => id !== CURSOR_KEY)])
  return { providers, keys: Object.fromEntries([...ids].map(id => [id, has.has(id)])), cursorKey: has.has(CURSOR_KEY), problems }
}

/** What the Settings page may write to symcc.providers: `value` as symcc keeps it, or why not. */
export function providersToWrite(value: unknown): { providers: Provider[] } | { why: string } {
  if (!Array.isArray(value)) return { why: 'symcc.providers is a list of providers' }
  const { providers, problems } = providersFrom(value)
  return problems.length ? { why: problems.join('; ') } : { providers }
}

/** Where the first <placeholder> of `text` is, to select it in the input box. */
export function placeholderAt(text: string): [number, number] | undefined {
  const m = /<[^>]*>/.exec(text)
  return m ? [m.index, m.index + m[0].length] : undefined
}

/** Why `text` can't be a provider's address, or nothing when it can. */
export function addressProblem(text: string): string | undefined {
  const v = text.trim()
  const hole = /<[^>]*>/.exec(v)
  if (hole) return `Put the real value in place of ${hole[0]}`
  const plain = 'An http or https address, such as https://llm.example.com/v1'
  let url: URL
  try {
    url = new URL(v)
  } catch {
    return plain
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || /[<>]/.test(v)) return plain
  if (url.username || url.password || [...url.searchParams.keys()].some(k => /key|token|secret|password/i.test(k)))
    return "Leave the key out of the address: symcc keeps it apart, in the editor's secret storage"
  return undefined
}

/** The ids symcc.providers uses already, its ill-formed entries' too. */
export const takenIds = (setting: unknown): string[] =>
  (Array.isArray(setting) ? setting : []).flatMap(p => (p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string' ? [(p as { id: string }).id.trim()] : []))

const hostOf = (baseUrl: string): { name: string; host: string } | undefined => {
  try {
    const u = new URL(baseUrl.trim())
    return { name: u.hostname, host: u.host }
  } catch {
    return undefined
  }
}
const local = (hostname: string) => hostname === 'localhost' || hostname.startsWith('[') || /^[\d.]+$/.test(hostname)

/** The id a new provider from template `t` at `baseUrl` is offered: the template's, or for a server of the owner's its host's first word; one not `taken`. */
export function suggestedId(t: ProviderTemplate, baseUrl: string, taken: readonly string[]): string {
  const h = hostOf(baseUrl)
  const word = !h || local(h.name) ? 'local' : (h.name.split('.').find(w => w !== 'www' && w !== 'api') ?? h.name)
  const slug = (t.id === 'compatible' ? word : t.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').slice(0, 36).replace(/-+$/, '') || 'server'
  for (let n = 1; ; n++) {
    const id = n === 1 ? slug : `${slug}-${n}`
    if (!providerIdProblem(id, taken)) return id
  }
}

/** The name a new provider from template `t` at `baseUrl` is offered: the template's, or for a server of the owner's its host. */
export const suggestedName = (t: ProviderTemplate, baseUrl: string): string => (t.id === 'compatible' ? (hostOf(baseUrl)?.host ?? t.label) : t.label)

/** The model ids of a comma-separated answer, each once. */
export const modelIdsOf = (text: string): string[] => [...new Set(text.split(',').map(s => s.trim()).filter(Boolean))]

/** The provider the owner's answers make of template `t`. */
export function templateProvider(t: ProviderTemplate, a: { baseUrl: string; id: string; name: string; models: readonly string[] }): Provider {
  const id = a.id.trim()
  return { id, name: a.name.trim() || id, type: t.type, baseUrl: a.baseUrl.trim().replace(/\/+$/, ''), ...(t.wireApi ? { wireApi: t.wireApi } : {}), models: a.models.map(m => ({ id: m })) }
}

/** symcc.providers with `p` added after what it holds, as it holds it. */
export const withProvider = (setting: unknown, p: Provider): unknown[] => [...(Array.isArray(setting) ? setting : []), p]
