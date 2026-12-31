// T-2176: the view patches a polling tab gets (T-2032), split from web-front.ts.

/**
 * T-2032: what changed in the board's view, for a tab that holds view `base`: page.html applies it and gets view `vn`.
 * `set` has each changed top-level key whole, `del` the keys gone; a changed list of items with ids (the tasks) is in
 * `items` instead: its ids in order and the items whose JSON changed.
 */
export type ViewPatch = {
  type: 'view-patch'
  base: number
  vn: number
  set: Record<string, unknown>
  del: string[]
  items?: Record<string, { ids: string[]; set: Record<string, unknown> }>
}
/** T-2032: a view as the front keeps it: its number and each top-level key's JSON (keys set to undefined left out) */
export type HeldView = { n: number; view: Record<string, unknown>; json: Map<string, string> }

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** a list whose items all have a string id, none twice */
function idList(v: unknown): v is { id: string }[] {
  if (!Array.isArray(v)) return false
  const ids = new Set<string>()
  for (const x of v) {
    if (!isRecord(x) || typeof x.id !== 'string' || ids.has(x.id)) return false
    ids.add(x.id)
  }
  return true
}
export function viewJson(view: Record<string, unknown>): Map<string, string> {
  const json = new Map<string, string>()
  for (const [k, v] of Object.entries(view)) {
    const text = JSON.stringify(v)
    if (text !== undefined) json.set(k, text)
  }
  return json
}
export const sameJson = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

/** T-2032: the patch that takes a tab from view `from` to view `to` */
export function viewPatch(from: HeldView, to: HeldView): ViewPatch {
  const set: Record<string, unknown> = {}
  const items: NonNullable<ViewPatch['items']> = {}
  for (const [k, text] of to.json) {
    if (from.json.get(k) === text) continue
    const was = from.view[k]
    const now = to.view[k]
    if (from.json.has(k) && idList(was) && idList(now)) {
      const old = new Map(was.map(x => [x.id, JSON.stringify(x)]))
      const changed: Record<string, unknown> = {}
      for (const x of now) if (old.get(x.id) !== JSON.stringify(x)) changed[x.id] = x
      items[k] = { ids: now.map(x => x.id), set: changed }
    } else set[k] = now
  }
  const del = [...from.json.keys()].filter(k => !to.json.has(k))
  return { type: 'view-patch', base: from.n, vn: to.n, set, del, ...(Object.keys(items).length ? { items } : {}) }
}
