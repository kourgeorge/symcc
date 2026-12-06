// The small readers of a tool call's input, shared by the lead's tools.
import { find } from '../board'
import type { Host } from '../host'
import { load } from './store'

export type In = Record<string, unknown>
export const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
export const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)

/**
 * Claude Code sometimes sends a list (or object) argument as a JSON string. For each argument the schema types
 * `array` or `object`: the right kind is kept, a JSON string of it is replaced by the parsed value, anything else
 * is an error text ("after must be a list (got "T-1")"). Returns `{ args }` (the fixed input) or `{ error }`.
 */
export function fixArgs(schema: unknown, input: In): { args: In } | { error: string } {
  const props = ((schema as { properties?: Record<string, { type?: string }> } | undefined)?.properties) ?? {}
  const out: In = { ...input }
  for (const [k, p] of Object.entries(props)) {
    const v = input[k]
    if (v === undefined || v === null || (p.type !== 'array' && p.type !== 'object')) continue
    const ok = (x: unknown) => (p.type === 'array' ? Array.isArray(x) : typeof x === 'object' && x !== null && !Array.isArray(x))
    if (ok(v)) continue
    let parsed: unknown
    if (typeof v === 'string') {
      try { parsed = JSON.parse(v) } catch { parsed = undefined }
    }
    if (ok(parsed)) { out[k] = parsed; continue }
    const got = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? String(v)
    return { error: `${k} must be ${p.type === 'array' ? 'a list' : 'an object'} (got ${got.length > 80 ? got.slice(0, 80) + '…' : got}). Nothing was changed.` }
  }
  return { args: out }
}

/** Task `id` from the board; throws "<id> is not on the board" if there is none. */
export async function taskOrThrow($: Host, id: string) {
  const t = find(await load($), id)
  if (!t) throw new Error(`${id} is not on the board`)
  return t
}
