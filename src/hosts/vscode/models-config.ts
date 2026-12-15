// The owner's own model providers and their keys as serve holds them: what the extension's newest models line on stdin
// said (contract.ts ExtensionLine "models"), never anything from the command line or the environment. Started with
// --models stdin, serve waits a few seconds for the first line before an agent starts or the models are listed; else
// it has no providers, as before them. A key is never written anywhere: scrub takes it out of any text going out.
import type { ModelsConfig } from './contract'
import { providersFrom } from './providers'
import type { Sdk } from './sdk'

/** How long serve waits for the first models line. */
export const MODELS_WAIT_MS = 3000

/** A key shorter than this is no secret worth taking out of text (an Ollama-style placeholder). */
const SECRET_MIN = 8

export type ModelsStore = {
  /** the providers and keys now */
  now: () => ModelsConfig
  /** resolves once the first models line came or the wait is over; at once when serve waits for none */
  ready: Promise<void>
  /** whether the owner's providers are known: the first line came, or serve waits for none */
  known: () => boolean
  /** takes a models line's providers and keys in place of the ones before; answers what was left out and why */
  set: (line: unknown) => string[]
  /** stops waiting for the first line (stdin ended) */
  giveUp: () => void
  /** `f` runs after each models line */
  onChange: (f: () => void) => void
  /** `text` with every key in it replaced */
  scrub: (text: string) => string
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** `text` with each of `secrets` in it (as it is, and as JSON writes it) replaced by [key]. */
export function scrubbed(text: string, secrets: readonly string[]): string {
  let out = text
  for (const s of secrets) {
    if (s.length < SECRET_MIN) continue
    for (const form of new Set([s, JSON.stringify(s).slice(1, -1)])) out = out.split(form).join('[key]')
  }
  return out
}

/** `wait`: serve was started with --models stdin. */
export function modelsStore(o: { wait?: boolean; waitMs?: number } = {}): ModelsStore {
  let config: ModelsConfig = { providers: [], keys: {} }
  let came = false
  let settled = !o.wait
  const listeners: (() => void)[] = []
  let resolve!: () => void
  const ready = new Promise<void>(r => (resolve = r))
  const settle = () => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve()
  }
  const timer = o.wait ? setTimeout(settle, o.waitMs ?? MODELS_WAIT_MS) : undefined
  if (!o.wait) resolve()
  const secrets = () => [...Object.values(config.keys), ...(config.cursorKey ? [config.cursorKey] : [])]
  return {
    now: () => config,
    ready,
    known: () => came || !o.wait,
    set(line) {
      const l = obj(line)
      const { providers, problems } = providersFrom(l.providers)
      const keys = Object.fromEntries(Object.entries(obj(l.keys)).flatMap(([id, k]) => (typeof k === 'string' && k.trim() ? [[id, k.trim()]] : [])))
      const cursorKey = typeof l.cursorKey === 'string' && l.cursorKey.trim() ? l.cursorKey.trim() : undefined
      config = { providers, keys, ...(cursorKey ? { cursorKey } : {}) }
      came = true
      settle()
      for (const f of listeners) f()
      return problems.map(p => scrubbed(p, secrets()))
    },
    giveUp: settle,
    onChange: f => void listeners.push(f),
    scrub: text => scrubbed(text, secrets()),
  }
}

/** `sdk` whose agents and model list wait for the owner's providers first (ModelsStore.ready). */
export function afterModels(sdk: Sdk, ready: Promise<void>): Sdk {
  return {
    ...sdk,
    create: async a => (await ready, sdk.create(a)),
    ...(sdk.models ? { models: async () => (await ready, sdk.models!()) } : {}),
  }
}
