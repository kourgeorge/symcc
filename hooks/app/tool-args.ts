// The small readers of a tool call's input, shared by the lead's tools.
import { find } from '../board'
import type { Host } from '../host'
import { load } from './store'

export type In = Record<string, unknown>
export const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
export const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)

/** Task `id` from the board; throws "<id> is not on the board" if there is none. */
export async function taskOrThrow($: Host, id: string) {
  const t = find(await load($), id)
  if (!t) throw new Error(`${id} is not on the board`)
  return t
}
