// T-1730: one rule for every client to turn a role's or scout's `model:` into a model the client has (plan: T-1727).
// Pure: the client passes its model list (undefined when it has none) and the lead's model.

export type ModelRef = { id: string; provider?: string }
export type ModelPick = { model?: ModelRef; why?: string }

export const CLAUDE_FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'] as const

const label = (m: ModelRef): string => m.provider ? `${m.provider}/${m.id}` : m.id
const wordRe = (w: string): RegExp => new RegExp(`(?:^|[^a-z])${w}(?:[^a-z]|$)`)
const familyOf = (name: string): string | undefined => {
  const n = name.toLowerCase()
  return CLAUDE_FAMILIES.find(f => wordRe(f).test(n))
}

// major.minor of a model id for one family: sonnet-4-5 = 4.5, sonnet-4 = 4.0, claude-3-5-sonnet = 3.5.
// Date stamps (6+ digits), provider tails (-v1:0, @...) and size tags (1m, 200k) are dropped first. No version reads as [-1, -1].
export const modelVersion = (id: string, family: string): [number, number] => {
  const s = id.toLowerCase().replace(/@.*$/, '').replace(/-v\d+(?::\d+)?$/, '').replace(/\d{6,}/g, '').replace(/(^|[-_.[])\d+[a-z]+(?=$|[-_.\]:])/g, '$1')
  const after = new RegExp(`${family}[-_.]?(\\d+)(?:[-_.](\\d+))?`).exec(s)
  const before = after ? null : new RegExp(`(\\d+)(?:[-_.](\\d+))?[-_.]${family}`).exec(s)
  const m = after ?? before
  return m ? [Number(m[1]), m[2] === undefined ? 0 : Number(m[2])] : [-1, -1]
}

const isPreview = (id: string): boolean => /(?:^|[^a-z])(?:preview|beta)(?:[^a-z]|$)/.test(id.toLowerCase())
const byLabel = (a: ModelRef, b: ModelRef): number => label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0

/**
 * T-1758: the model a role's or scout's `model:` names: the trimmed name, or undefined for none, "inherit" or
 * "default" (any case). The engine starts agents with this, so a client never sees "inherit" or "default".
 */
export const namedModel = (name: string | undefined): string | undefined => {
  const n = (name ?? '').trim()
  return !n || /^(?:inherit|default)$/i.test(n) ? undefined : n
}

export const pickModel = (name: string | undefined, list: readonly ModelRef[] | undefined, lead?: ModelRef): ModelPick => {
  const n = namedModel(name)
  // 1. no name, inherit or default: the lead's model, else none (the client's default applies)
  if (!n) return lead ? { model: { ...lead } } : {}
  // 2. no list: the name as written
  if (!list) return { model: { id: n } }
  // 3. exact match
  const exact = list.find(m => m.id === n || label(m) === n)
  if (exact) return { model: { ...exact } }
  const leadFirst = (a: ModelRef, b: ModelRef): number => {
    const la = !!lead?.provider && a.provider === lead.provider, lb = !!lead?.provider && b.provider === lead.provider
    return la === lb ? 0 : la ? -1 : 1
  }
  const swapped = (m: ModelRef): ModelPick => ({ model: { ...m }, why: `${n} isn't available here; used ${label(m)}` })
  // 4. a Claude family word: the best listed model of that family
  const family = familyOf(n)
  if (family) {
    const re = wordRe(family)
    const best = list.filter(m => re.test(m.id.toLowerCase())).sort((a, b) => {
      const va = modelVersion(a.id, family), vb = modelVersion(b.id, family)
      return leadFirst(a, b) || vb[0] - va[0] || vb[1] - va[1] || Number(isPreview(a.id)) - Number(isPreview(b.id)) || byLabel(a, b)
    })[0]
    if (best) return swapped(best)
  }
  // 5. a listed id ending in /<name>
  const tail = list.filter(m => label(m).endsWith(`/${n}`)).sort((a, b) => leadFirst(a, b) || byLabel(a, b))[0]
  if (tail) return swapped(tail)
  // 6. the lead's model, else the first listed one
  const fallback = lead ?? list[0]
  return fallback ? swapped(fallback) : { why: `${n} isn't available here, and no model is listed; sent none` }
}
