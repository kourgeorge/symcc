// T-1996: each task's dependency facts, worked out once here for the boards' dependency map: whether it is part of a
// loop (tasks that wait on each other), whether it is stuck (something it waits for, directly or through a chain,
// will not get done on its own) and why, and which of the tasks it waits on hold it back.
// The VS Code / Cursor map only draws these facts.
import type { SymccStatus } from '../../types'

/** A task's status, or "missing" for an id in an after list that is not on the board. */
export type DepState = SymccStatus | 'missing'

/** One task as the dependency facts read it: its id, status, the ids it waits for (after) and the ids waiting on it (blocks). */
export type DepTaskIn = { id: string; status: DepState; after?: readonly string[]; blocks?: readonly string[] }

/** What core worked out about one task's dependencies. `loop`: the loop's lowest id, the same for every task in one
 *  loop; `stuck`: the first task found up its chain that holds it back (`loop` when that one is in a loop); `held`:
 *  the ids in its after list whose state keeps it from starting on its own. */
export type DepFact = { loop?: string; stuck?: { id: string; status: DepState; loop: boolean }; held?: string[] }

/**
 * T-1998: the one "stuck" rule. Whether a prerequisite in state `prereq` keeps a task in state `waiter` from ever
 * starting on its own: a dropped, failed, paused or missing task, or one waiting for the owner, always does; a backlog
 * task holds back only a waiter that is not in the backlog itself (a backlog task waiting on a backlog task is fine).
 * The dependency map (depFacts), the health check's stuck findings and the board's `stuck` search all use it.
 */
export function holdsBack(waiter: DepState, prereq: DepState): boolean {
  if (prereq === 'backlog') return waiter !== 'backlog'
  return prereq === 'dropped' || prereq === 'failed' || prereq === 'paused' || prereq === 'waiting' || prereq === 'missing'
}

/** Sorts T-2 before T-10 (other ids by text). */
export function byTaskId(a: string, b: string): number {
  const ma = /^T-(\d+)$/i.exec(a)
  const mb = /^T-(\d+)$/i.exec(b)
  if (ma && mb) return Number(ma[1]) - Number(mb[1])
  return a.localeCompare(b)
}

/** The strongly connected groups of a graph (Tarjan), sinks first: ids that can each reach the others are one group. */
export function strongGroups(ids: readonly string[], outgoing: ReadonlyMap<string, readonly string[]>): string[][] {
  let index = 0
  const indices = new Map<string, number>()
  const lowlink = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const groups: string[][] = []

  const visit = (v: string) => {
    indices.set(v, index)
    lowlink.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of outgoing.get(v) ?? []) {
      if (!indices.has(w)) {
        visit(w)
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!))
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!))
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const group: string[] = []
      while (stack.length) {
        const w = stack.pop()!
        onStack.delete(w)
        group.push(w)
        if (w === v) break
      }
      groups.push(group)
    }
  }

  for (const id of ids) if (!indices.has(id)) visit(id)
  return groups
}

/**
 * The dependency facts of each of `tasks`; an id their after lists name that is not among them gets its state from
 * `stateOf` (a finished, archived or missing task). An edge runs from each after id to its task and from a task to each
 * id in its blocks that is known. Only a todo or backlog task outside a loop can be stuck.
 */
export function depFacts(tasks: readonly DepTaskIn[], stateOf: (id: string) => DepState): Map<string, DepFact> {
  const states = new Map<string, DepState>()
  for (const t of tasks) states.set(t.id, t.status)
  const edgeKeys = new Set<string>()
  const edges: { from: string; to: string }[] = []
  const addEdge = (from: string, to: string) => {
    const key = `${from}->${to}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push({ from, to })
  }
  for (const t of tasks) {
    for (const a of t.after ?? []) {
      if (!states.has(a)) states.set(a, stateOf(a))
      addEdge(a, t.id)
    }
    for (const b of t.blocks ?? []) if (states.has(b)) addEdge(t.id, b)
  }

  const ids = [...states.keys()].sort(byTaskId)
  const out = new Map<string, string[]>(ids.map(id => [id, []]))
  const into = new Map<string, string[]>(ids.map(id => [id, []]))
  for (const e of edges) {
    out.get(e.from)!.push(e.to)
    into.get(e.to)!.push(e.from)
  }
  for (const id of ids) {
    out.get(id)!.sort(byTaskId)
    into.get(id)!.sort(byTaskId)
  }

  const loopOf = new Map<string, string>()
  for (const group of strongGroups(ids, out)) {
    const selfLoop = group.length === 1 && out.get(group[0]!)!.includes(group[0]!)
    if (group.length < 2 && !selfLoop) continue
    const low = [...group].sort(byTaskId)[0]!
    for (const id of group) loopOf.set(id, low)
  }

  // the first task up `start`'s chain (not through a done one) that is in a loop or holds it back
  const stuckOn = (start: string): DepFact['stuck'] => {
    const seen = new Set<string>([start])
    const queue = [...into.get(start)!]
    while (queue.length) {
      const cur = queue.shift()!
      if (seen.has(cur)) continue
      seen.add(cur)
      const s = states.get(cur)!
      if (s === 'done') continue
      if (loopOf.has(cur)) return { id: cur, status: s, loop: true }
      if (holdsBack(states.get(start)!, s)) return { id: cur, status: s, loop: false }
      for (const prev of into.get(cur)!) if (!seen.has(prev)) queue.push(prev)
    }
    return undefined
  }

  const facts = new Map<string, DepFact>()
  for (const t of tasks) {
    const s = t.status
    const loop = loopOf.get(t.id)
    const stuck = !loop && (s === 'todo' || s === 'backlog') ? stuckOn(t.id) : undefined
    const held = (t.after ?? []).filter((a, i, all) => all.indexOf(a) === i && holdsBack(s, states.get(a)!))
    facts.set(t.id, { ...(loop ? { loop } : {}), ...(stuck ? { stuck } : {}), ...(held.length ? { held } : {}) })
  }
  return facts
}
