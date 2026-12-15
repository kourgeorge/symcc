// The owner's own models on the page, the parts that are plain data: a provider as the Settings page's form edits it
// and what the form checks before a save, what a server lists merged into the form, a provider's key in words, how a
// check went, and the model menus' groups. No DOM and no React, so the tests run them (src/tests/settings-page.spec.ts).
import type { Provider, ProviderModel, ProviderType } from '../../contract'
import { providerIdProblem, providersFrom, type ProviderCheckStep, type ProviderTemplate } from '../../providers'

export const TYPE_WORDS: Record<ProviderType, string> = { openai: 'OpenAI-compatible', azure: 'Azure OpenAI', anthropic: 'Anthropic', google: 'Google Gemini' }
/** The reasoning efforts the form offers; a model's others (from a hand edit or the server) are kept as they are. */
export const EFFORTS = ['low', 'medium', 'high'] as const

/** A model as its row in the form holds it: the numbers as typed. */
export type ModelDraft = { id: string; name: string; contextTokens: string; outputTokens: string; vision: boolean; efforts: string[] }
/** A provider as the form edits it: its headers as rows, in order. Whether it is on is the row's switch, not the form's. */
export type ProviderDraft = { id: string; name: string; type: ProviderType; baseUrl: string; wireApi: '' | 'responses'; azureApiVersion: string; headers: { name: string; value: string }[]; models: ModelDraft[] }

export const modelDraft = (m: ProviderModel): ModelDraft => ({
  id: m.id,
  name: m.name ?? '',
  contextTokens: m.contextTokens ? String(m.contextTokens) : '',
  outputTokens: m.outputTokens ? String(m.outputTokens) : '',
  vision: !!m.vision,
  efforts: m.efforts ?? [],
})

export const providerDraft = (p: Provider): ProviderDraft => ({
  id: p.id,
  name: p.name,
  type: p.type,
  baseUrl: p.baseUrl,
  wireApi: p.wireApi === 'responses' ? 'responses' : '',
  azureApiVersion: p.azureApiVersion ?? '',
  headers: Object.entries(p.headers ?? {}).map(([name, value]) => ({ name, value })),
  models: p.models.map(modelDraft),
})

/** A new provider's form from template `t`: its id is the template's, made one none of `taken` has; a server of the owner's is theirs to name. */
export function templateDraft(t: ProviderTemplate, taken: readonly string[]): ProviderDraft {
  const own = t.id === 'compatible'
  let id = own ? '' : t.id
  for (let i = 2; id && taken.includes(id); i++) id = `${t.id}-${i}`
  return { id, name: own ? '' : t.label, type: t.type, baseUrl: t.baseUrl, wireApi: t.wireApi === 'responses' ? 'responses' : '', azureApiVersion: '', headers: [], models: [] }
}

const tokens = (s: string): number | undefined => (/^\d+$/.test(s.trim()) && Number(s) > 0 ? Number(s.trim()) : undefined)

/** The provider draft `d` saves as, the way symcc.providers keeps one (providers.ts providersFrom); `off` as the row's switch has it. */
export function draftProvider(d: ProviderDraft, off = false): Provider {
  const id = d.id.trim()
  const headers = Object.fromEntries(d.headers.map(h => [h.name.trim(), h.value] as const).filter(([n]) => n))
  return {
    id,
    name: d.name.trim() || id,
    type: d.type,
    baseUrl: d.baseUrl.trim().replace(/\/+$/, ''),
    ...(d.wireApi && (d.type === 'openai' || d.type === 'azure') ? { wireApi: d.wireApi } : {}),
    ...(d.type === 'azure' && d.azureApiVersion.trim() ? { azureApiVersion: d.azureApiVersion.trim() } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
    models: d.models.map(m => {
      const mid = m.id.trim()
      const name = m.name.trim()
      const context = tokens(m.contextTokens)
      const output = tokens(m.outputTokens)
      const efforts = [...new Set(m.efforts)]
      return { id: mid, ...(name && name !== mid ? { name } : {}), ...(context ? { contextTokens: context } : {}), ...(output ? { outputTokens: output } : {}), ...(m.vision ? { vision: true } : {}), ...(efforts.length ? { efforts } : {}) }
    }),
    ...(off ? { off: true } : {}),
  }
}

/** Why the form can't be saved, by field; none when it can. */
export type DraftProblems = Partial<Record<'id' | 'baseUrl' | 'headers' | 'models', string>>

/** `t` as a sentence: a capital first, a full stop last. */
export const sentence = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`

/** Why `url` can't be a provider's address, or nothing when it can. */
export function addressProblem(url: string): string | undefined {
  const u = url.trim()
  if (!u) return 'Give the address of its API.'
  const left = /<[^>]*>/.exec(u)
  if (left) return `Put the real address in place of ${left[0]}.`
  let parsed: URL
  try {
    parsed = new URL(u)
  } catch {
    return 'Use an http or https address, such as https://llm.example.com/v1.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Use an http or https address, such as https://llm.example.com/v1.'
  if (parsed.username || parsed.password) return "The address holds a user name or password: keep the key in the provider's key instead."
  return undefined
}

/**
 * Why draft `d` can't be saved, by field: its id (only while `isNew`: it can't change once saved) among `taken`, the
 * other providers' ids; its address; its headers (none may carry a key) and its models, in providers.ts's own words.
 */
export function draftProblems(d: ProviderDraft, taken: readonly string[], isNew: boolean): DraftProblems {
  const out: DraftProblems = {}
  const id = d.id.trim()
  const idProblem = !isNew ? undefined : !id ? 'Give it an id: 1 to 40 lower-case letters, digits and -.' : providerIdProblem(id, taken)
  if (idProblem) out.id = sentence(idProblem)
  const address = addressProblem(d.baseUrl)
  if (address) out.baseUrl = address
  // providers.ts's checks of the headers and the models, with a stand-in id and address so that only those speak
  const said = providersFrom([{ ...draftProvider(d), id: 'x', baseUrl: 'https://x' }]).problems.map(t => sentence(t.replace(/^provider x: /, '')))
  const names = d.headers.map(h => h.name.trim().toLowerCase()).filter(Boolean)
  const headers = d.headers.some(h => !h.name.trim() && h.value.trim()) ? 'Each header needs a name.' : names.some((n, i) => names.indexOf(n) !== i) ? 'Two headers have the same name.' : said.find(t => t.startsWith('Header '))
  if (headers) out.headers = headers
  const ids = d.models.map(m => m.id.trim())
  const unsure = d.models.find(m => (m.contextTokens.trim() && !tokens(m.contextTokens)) || (m.outputTokens.trim() && !tokens(m.outputTokens)))
  const models = ids.some(x => !x) ? 'Each model needs its id, as the server knows it.' : unsure ? `Give ${unsure.id.trim()}'s tokens as a whole number, or leave them empty.` : said.find(t => t.startsWith('Model '))
  if (models) out.models = models
  return out
}

/**
 * The form's models with the `chosen` ones of what the server listed (`fetched`) after them. A model the form has
 * keeps the owner's words: the server's fill only the text the owner left empty (its name, its tokens).
 */
export function mergeModels(have: readonly ModelDraft[], fetched: readonly ProviderModel[], chosen: readonly string[]): ModelDraft[] {
  const listed = new Map(fetched.map(m => [m.id, modelDraft(m)]))
  const kept = have.map(m => {
    const f = listed.get(m.id.trim())
    return f ? { ...m, name: m.name || f.name, contextTokens: m.contextTokens || f.contextTokens, outputTokens: m.outputTokens || f.outputTokens } : m
  })
  const there = new Set(have.map(m => m.id.trim()))
  return [...kept, ...fetched.filter(m => chosen.includes(m.id) && !there.has(m.id)).map(modelDraft)]
}

/** The models of `fetched` the form doesn't have yet whose id or name holds `find` (any case). */
export function modelsToAdd(have: readonly ModelDraft[], fetched: readonly ProviderModel[], find = ''): ProviderModel[] {
  const there = new Set(have.map(m => m.id.trim()))
  const q = find.trim().toLowerCase()
  return fetched.filter(m => !there.has(m.id) && (!q || m.id.toLowerCase().includes(q) || !!m.name?.toLowerCase().includes(q)))
}

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** Provider `p`'s key in the page's words: set, not needed (a server on this machine), or missing; `warn` when it can't work without one (a service's own API). */
export function keyWords(p: Pick<Provider, 'type' | 'baseUrl'>, has: boolean): { text: string; warn?: true } {
  if (has) return { text: 'Key set' }
  const host = hostOf(p.baseUrl)
  if (LOCAL.test(host)) return { text: 'No key needed' }
  return p.type !== 'openai' || host === 'api.openai.com' ? { text: 'No key', warn: true } : { text: 'No key' }
}

/** What a serve from before provider checks answers one: an error naming it unknown, or nothing at all. */
export const OLD_SERVE = "This symcc can't check providers yet. Update symcc to fetch models and test a connection here."

/** How a check went, from serve's reply and the steps it sent first (none: it sent none, so it can't check providers). */
export function checkAnswer(r: { ok: boolean; text: string }, steps: readonly ProviderCheckStep[] | null): { text: string; bad: boolean } {
  if (!steps && (r.ok || /^unknown\b/i.test(r.text))) return { text: OLD_SERVE, bad: true }
  return { text: r.text || (r.ok ? 'Checked.' : "The check couldn't run."), bad: !r.ok || !!steps?.some(s => !s.ok) }
}

/** A model menu's groups: the agents' own models first, then the owner's under each provider's name, in the order they come. */
export function modelGroups<M extends { id: string; provider?: string | undefined }>(models: readonly M[]): { provider?: string; models: M[] }[] {
  const groups: { provider?: string; models: M[] }[] = []
  const own = models.filter(m => !m.provider)
  if (own.length) groups.push({ models: own })
  for (const m of models) {
    if (!m.provider) continue
    const g = groups.find(x => x.provider === m.provider)
    if (g) g.models.push(m)
    else groups.push({ provider: m.provider, models: [m] })
  }
  return groups
}
