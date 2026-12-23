// Task dependency layered DAG for the Now right-hand sidebar (`WorkViews`) and clickable dependency chips for Board rows.
// Pure layout and cycle/stuck analysis live alongside the components so tests can exercise both directly.
import { useState } from 'react'
import type { PanelDepStatus, PanelTask } from '../../protocol'
import { Icon, Linked } from './parts'
import { Badge, Collapsible } from './ui'
import './deps.css'

export type DepNodeCue = 'ready' | 'waiting' | 'stuck' | 'cycle' | 'active' | 'paused' | 'failed' | 'done' | 'dropped' | 'missing'

export type DepNode = {
  id: string
  title: string
  status: PanelDepStatus
  word: string
  cue: DepNodeCue
  cueLabel: string
  cueDetail?: string
  external: boolean
  standalone: boolean
  inCycle: boolean
  after: string[]
  blocks: string[]
  col: number
  row: number
  x: number
  y: number
}

export type DepEdge = {
  id: string
  from: string
  to: string
  inCycle: boolean
  isBackEdge: boolean
  isStuck: boolean
  path: string
}

export type DepGraph = {
  nodes: DepNode[]
  edges: DepEdge[]
  width: number
  height: number
  colCount: number
  totalEdges: number
  linkedCount: number
  standaloneCount: number
  doneCount: number
  cycleCount: number
  stuckCount: number
  hasCycles: boolean
}

export type DepHighlight = {
  active: string | null
  upstream: Set<string>
  downstream: Set<string>
  nodes: Set<string>
  edges: Set<string>
}

export const DEP_NODE_W = 148
export const DEP_NODE_H = 52
const COL_GAP = 36
const ROW_GAP = 10
const PAD_X = 10
const PAD_Y = 12
const CYCLE_TOP_PAD = 24

const STUCK_STATUSES: ReadonlySet<PanelDepStatus> = new Set(['paused', 'failed', 'dropped', 'missing'])

export const DEP_STATUS_ICON: Record<PanelDepStatus, string> = {
  backlog: 'archive',
  todo: 'circle-large-outline',
  doing: 'loading',
  paused: 'debug-pause',
  waiting: 'bell-dot',
  review: 'git-pull-request',
  failed: 'error',
  done: 'pass',
  dropped: 'circle-slash',
  missing: 'warning',
}

export function depStatusIcon(status: PanelDepStatus): string {
  return DEP_STATUS_ICON[status] ?? 'circle-large-outline'
}

export function depStatusWord(status: PanelDepStatus): string {
  if (status === 'doing') return 'running'
  if (status === 'todo') return 'up next'
  if (status === 'waiting') return 'waits for you'
  if (status === 'review') return 'in review'
  return status
}

/** Deterministic comparator that sorts T-2 before T-10. */
function compareTaskIds(a: string, b: string): number {
  const ma = /^T-(\d+)$/i.exec(a)
  const mb = /^T-(\d+)$/i.exec(b)
  if (ma && mb) return Number(ma[1]) - Number(mb[1])
  return a.localeCompare(b)
}

type RawNode = {
  id: string
  title: string
  status: PanelDepStatus
  word: string
  external: boolean
  after: string[]
  blocks: string[]
}

/** Tarjan's strongly connected components, returning SCCs in reverse-topological order (sinks first). */
function tarjanScc(nodeIds: readonly string[], outgoing: ReadonlyMap<string, readonly string[]>): string[][] {
  let index = 0
  const indices = new Map<string, number>()
  const lowlink = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const sccs: string[][] = []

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
      const comp: string[] = []
      while (stack.length) {
        const w = stack.pop()!
        onStack.delete(w)
        comp.push(w)
        if (w === v) break
      }
      sccs.push(comp)
    }
  }

  for (const id of nodeIds) {
    if (!indices.has(id)) visit(id)
  }
  return sccs
}

function edgePath(from: { x: number; y: number; col: number }, to: { x: number; y: number; col: number }, isBackEdge: boolean): string {
  if (isBackEdge) {
    // Self-loop or cycle back-edge: arch cleanly above the two nodes so it never crosses card text.
    const startX = from.x + DEP_NODE_W * 0.7
    const startY = from.y
    const endX = to.x + DEP_NODE_W * 0.3
    const endY = to.y - 2
    const archY = Math.min(startY, endY) - 18
    if (from.x === to.x && from.y === to.y) {
      return `M ${startX} ${startY} C ${startX + 18} ${archY - 6}, ${endX - 18} ${archY - 6}, ${endX} ${endY}`
    }
    return `M ${startX} ${startY} C ${startX} ${archY}, ${endX} ${archY}, ${endX} ${endY}`
  }
  const startX = from.x + DEP_NODE_W
  const startY = from.y + DEP_NODE_H / 2
  const endX = to.x - 2
  const endY = to.y + DEP_NODE_H / 2
  const dx = Math.max(16, (endX - startX) * 0.48)
  return `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`
}

/**
 * Builds a left-to-right layered DAG from `PanelTask[]`, handling finished/archived/missing prerequisites,
 * linear chains, diamonds, stuck propagation, cycles, and show/hide toggles for done & standalone tasks.
 */
export function buildDepGraph(tasks: readonly PanelTask[], options: { showStandalone?: boolean; showDone?: boolean } = {}): DepGraph {
  const showStandalone = options.showStandalone ?? false
  const showDone = options.showDone ?? true

  const rawNodes = new Map<string, RawNode>()
  for (const t of tasks) {
    rawNodes.set(t.id, {
      id: t.id,
      title: t.title,
      status: t.status,
      word: t.word,
      external: false,
      after: [],
      blocks: [],
    })
  }

  // Collect all directed edges (prerequisite -> dependent) and synthesize external nodes for archived/older/missing prerequisites.
  const edgeKeys = new Set<string>()
  const rawEdges: { from: string; to: string }[] = []
  const addEdge = (from: string, to: string) => {
    const key = `${from}->${to}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    rawEdges.push({ from, to })
  }

  for (const t of tasks) {
    for (const depId of t.after ?? []) {
      if (!rawNodes.has(depId)) {
        const ref = t.afterInfo?.[depId]
        const status: PanelDepStatus = ref?.status ?? 'missing'
        rawNodes.set(depId, {
          id: depId,
          title: ref?.title ?? (status === 'done' ? 'Archived done task' : 'Missing prerequisite'),
          status,
          word: status === 'done' ? 'archived' : depStatusWord(status),
          external: true,
          after: [],
          blocks: [],
        })
      }
      addEdge(depId, t.id)
    }
    for (const blockedId of t.blocks ?? []) {
      if (rawNodes.has(blockedId)) addEdge(t.id, blockedId)
    }
  }

  const allIds = [...rawNodes.keys()].sort(compareTaskIds)
  const fullOut = new Map<string, string[]>()
  const fullIn = new Map<string, string[]>()
  for (const id of allIds) {
    fullOut.set(id, [])
    fullIn.set(id, [])
  }
  for (const e of rawEdges) {
    fullOut.get(e.from)!.push(e.to)
    fullIn.get(e.to)!.push(e.from)
  }
  for (const id of allIds) {
    fullOut.get(id)!.sort(compareTaskIds)
    fullIn.get(id)!.sort(compareTaskIds)
    const node = rawNodes.get(id)!
    node.after = fullIn.get(id)!
    node.blocks = fullOut.get(id)!
  }

  // Cycle detection on the full graph via Tarjan's SCC.
  const fullSccs = tarjanScc(allIds, fullOut)
  const cycleIds = new Set<string>()
  const cycleSccOf = new Map<string, number>()
  let cycleCount = 0
  fullSccs.forEach((comp, idx) => {
    const selfLoop = comp.length === 1 && (fullOut.get(comp[0]!) ?? []).includes(comp[0]!)
    if (comp.length > 1 || selfLoop) {
      cycleCount++
      for (const id of comp) {
        cycleIds.add(id)
        cycleSccOf.set(id, idx)
      }
    }
  })

  // Classify each node's cue on the full graph before filtering so hidden done prerequisites still count as satisfied.
  const findStuckBlocker = (startId: string): { id: string; status: PanelDepStatus; cycle: boolean } | null => {
    const visited = new Set<string>([startId])
    const queue = [...(fullIn.get(startId) ?? [])]
    while (queue.length) {
      const cur = queue.shift()!
      if (visited.has(cur)) continue
      visited.add(cur)
      const n = rawNodes.get(cur)
      if (!n || n.status === 'done') continue
      if (cycleIds.has(cur)) return { id: cur, status: n.status, cycle: true }
      if (STUCK_STATUSES.has(n.status)) return { id: cur, status: n.status, cycle: false }
      for (const prev of fullIn.get(cur) ?? []) {
        if (!visited.has(prev)) queue.push(prev)
      }
    }
    return null
  }

  const cueMap = new Map<string, { cue: DepNodeCue; cueLabel: string; cueDetail?: string }>()
  for (const id of allIds) {
    const n = rawNodes.get(id)!
    if (cycleIds.has(id)) {
      cueMap.set(id, { cue: 'cycle', cueLabel: 'cycle', cueDetail: 'Part of a dependency cycle' })
      continue
    }
    if (n.status === 'missing') {
      cueMap.set(id, { cue: 'missing', cueLabel: 'missing', cueDetail: 'Referenced prerequisite is not on the board' })
      continue
    }
    if (n.status === 'done') {
      cueMap.set(id, { cue: 'done', cueLabel: n.external ? 'archived' : 'done' })
      continue
    }
    if (n.status === 'dropped') {
      cueMap.set(id, { cue: 'dropped', cueLabel: 'dropped' })
      continue
    }
    if (n.status === 'failed') {
      cueMap.set(id, { cue: 'failed', cueLabel: 'failed' })
      continue
    }
    if (n.status === 'paused') {
      cueMap.set(id, { cue: 'paused', cueLabel: 'paused' })
      continue
    }
    if (n.status === 'doing' || n.status === 'review' || n.status === 'waiting') {
      cueMap.set(id, { cue: 'active', cueLabel: n.status === 'doing' ? 'running' : n.status === 'review' ? 'review' : 'asks' })
      continue
    }
    // todo or backlog: classify by prerequisite state
    const stuck = findStuckBlocker(id)
    if (stuck) {
      cueMap.set(id, {
        cue: 'stuck',
        cueLabel: 'stuck',
        cueDetail: stuck.cycle ? `Blocked by cycle involving ${stuck.id}` : `Blocked by ${depStatusWord(stuck.status)} ${stuck.id}`,
      })
      continue
    }
    const openPrereqs = (fullIn.get(id) ?? []).filter(pid => rawNodes.get(pid)?.status !== 'done')
    if (openPrereqs.length) {
      cueMap.set(id, {
        cue: 'waiting',
        cueLabel: 'waiting',
        cueDetail: `Waiting on ${openPrereqs.join(', ')}`,
      })
      continue
    }
    cueMap.set(id, { cue: 'ready', cueLabel: 'ready', cueDetail: n.after.length ? 'All prerequisites done' : 'No prerequisites' })
  }

  // Counts on the full set of real + linked nodes for filter badges/toggles
  const linkedIds = new Set<string>()
  for (const e of rawEdges) {
    linkedIds.add(e.from)
    linkedIds.add(e.to)
  }
  const standaloneCount = tasks.filter(t => !linkedIds.has(t.id)).length
  const doneCount = allIds.filter(id => rawNodes.get(id)!.status === 'done' && (linkedIds.has(id) || showStandalone)).length
  const stuckCount = allIds.filter(id => cueMap.get(id)?.cue === 'stuck').length

  // Filter visible nodes
  const visibleIds = allIds.filter(id => {
    const n = rawNodes.get(id)!
    const isLinked = linkedIds.has(id)
    if (!isLinked && !showStandalone) return false
    if (!showDone && n.status === 'done') return false
    return true
  })
  const visibleSet = new Set(visibleIds)

  if (!visibleIds.length) {
    return {
      nodes: [],
      edges: [],
      width: 0,
      height: 0,
      colCount: 0,
      totalEdges: rawEdges.length,
      linkedCount: linkedIds.size,
      standaloneCount,
      doneCount,
      cycleCount,
      stuckCount,
      hasCycles: cycleCount > 0,
    }
  }

  // Visible subgraph adjacency
  const visOut = new Map<string, string[]>()
  const visIn = new Map<string, string[]>()
  for (const id of visibleIds) {
    visOut.set(id, [])
    visIn.set(id, [])
  }
  const visEdgesRaw = rawEdges.filter(e => visibleSet.has(e.from) && visibleSet.has(e.to))
  for (const e of visEdgesRaw) {
    visOut.get(e.from)!.push(e.to)
    visIn.get(e.to)!.push(e.from)
  }

  // Topological layering on condensation DAG of visible subgraph (SCCs in reverse-topo order -> reverse for roots first)
  const visSccs = tarjanScc(visibleIds, visOut).reverse()
  const sccOfNode = new Map<string, number>()
  visSccs.forEach((comp, idx) => {
    comp.sort(compareTaskIds)
    for (const id of comp) sccOfNode.set(id, idx)
  })

  const colOf = new Map<string, number>()
  for (let sIdx = 0; sIdx < visSccs.length; sIdx++) {
    const comp = visSccs[sIdx]!
    let baseCol = 0
    for (const id of comp) {
      for (const prev of visIn.get(id) ?? []) {
        if (sccOfNode.get(prev) !== sIdx) {
          baseCol = Math.max(baseCol, (colOf.get(prev) ?? 0) + 1)
        }
      }
    }
    comp.forEach((id, offset) => {
      colOf.set(id, baseCol + offset)
    })
  }

  // Group nodes into columns and order rows using barycenter of incoming neighbors to minimize edge crossings.
  const colCount = Math.max(...[...colOf.values()], 0) + 1
  const columns: string[][] = Array.from({ length: colCount }, () => [])
  for (const id of visibleIds) columns[colOf.get(id)!]!.push(id)

  const rowOf = new Map<string, number>()
  columns[0]!.sort((a, b) => {
    const aLinked = linkedIds.has(a) ? 0 : 1
    const bLinked = linkedIds.has(b) ? 0 : 1
    if (aLinked !== bLinked) return aLinked - bLinked
    return compareTaskIds(a, b)
  })
  columns[0]!.forEach((id, r) => rowOf.set(id, r))

  for (let c = 1; c < colCount; c++) {
    const col = columns[c]!
    const bary = (id: string): number => {
      const parents = (visIn.get(id) ?? []).filter(p => (colOf.get(p) ?? 0) < c)
      if (!parents.length) return Number.MAX_SAFE_INTEGER
      return parents.reduce((sum, p) => sum + (rowOf.get(p) ?? 0), 0) / parents.length
    }
    col.sort((a, b) => {
      const diff = bary(a) - bary(b)
      return diff !== 0 ? diff : compareTaskIds(a, b)
    })
    col.forEach((id, r) => rowOf.set(id, r))
  }

  const hasBackEdges = visEdgesRaw.some(e => (colOf.get(e.from) ?? 0) >= (colOf.get(e.to) ?? 0))
  const padTop = hasBackEdges ? CYCLE_TOP_PAD : PAD_Y

  const maxRows = Math.max(...columns.map(c => c.length), 1)
  const width = PAD_X * 2 + colCount * DEP_NODE_W + Math.max(0, colCount - 1) * COL_GAP
  const height = padTop + PAD_Y + maxRows * DEP_NODE_H + Math.max(0, maxRows - 1) * ROW_GAP

  const nodeMap = new Map<string, DepNode>()
  const nodes: DepNode[] = []
  for (let c = 0; c < colCount; c++) {
    for (const id of columns[c]!) {
      const raw = rawNodes.get(id)!
      const row = rowOf.get(id)!
      const x = PAD_X + c * (DEP_NODE_W + COL_GAP)
      const y = padTop + row * (DEP_NODE_H + ROW_GAP)
      const cueInfo = cueMap.get(id)!
      const node: DepNode = {
        id,
        title: raw.title,
        status: raw.status,
        word: raw.word,
        cue: cueInfo.cue,
        cueLabel: cueInfo.cueLabel,
        ...(cueInfo.cueDetail ? { cueDetail: cueInfo.cueDetail } : {}),
        external: raw.external,
        standalone: !linkedIds.has(id),
        inCycle: cycleIds.has(id),
        after: raw.after,
        blocks: raw.blocks,
        col: c,
        row,
        x,
        y,
      }
      nodeMap.set(id, node)
      nodes.push(node)
    }
  }

  const edges: DepEdge[] = visEdgesRaw.map(e => {
    const from = nodeMap.get(e.from)!
    const to = nodeMap.get(e.to)!
    const inCycle = cycleIds.has(e.from) && cycleIds.has(e.to) && cycleSccOf.get(e.from) === cycleSccOf.get(e.to)
    const isBackEdge = from.col >= to.col
    const isStuck = !inCycle && to.status !== 'done' && to.status !== 'dropped' && (STUCK_STATUSES.has(from.status) || from.cue === 'stuck')
    return {
      id: `${e.from}->${e.to}`,
      from: e.from,
      to: e.to,
      inCycle,
      isBackEdge,
      isStuck,
      path: edgePath(from, to, isBackEdge),
    }
  })

  return {
    nodes,
    edges,
    width,
    height,
    colCount,
    totalEdges: rawEdges.length,
    linkedCount: linkedIds.size,
    standaloneCount,
    doneCount,
    cycleCount,
    stuckCount,
    hasCycles: cycleCount > 0,
  }
}

/** Computes upstream prerequisites, downstream blocked tasks, and connecting edges for an active (hovered/selected) node. */
export function depHighlight(graph: Pick<DepGraph, 'nodes' | 'edges'>, activeId: string | null): DepHighlight {
  const empty: DepHighlight = { active: null, upstream: new Set(), downstream: new Set(), nodes: new Set(), edges: new Set() }
  if (!activeId || !graph.nodes.some(n => n.id === activeId)) return empty

  const outMap = new Map<string, string[]>()
  const inMap = new Map<string, string[]>()
  for (const e of graph.edges) {
    let o = outMap.get(e.from)
    if (!o) outMap.set(e.from, (o = []))
    o.push(e.to)
    let i = inMap.get(e.to)
    if (!i) inMap.set(e.to, (i = []))
    i.push(e.from)
  }

  const bfs = (adj: Map<string, string[]>): Set<string> => {
    const seen = new Set<string>()
    const queue = [...(adj.get(activeId) ?? [])]
    while (queue.length) {
      const cur = queue.shift()!
      if (cur === activeId || seen.has(cur)) continue
      seen.add(cur)
      for (const next of adj.get(cur) ?? []) {
        if (next !== activeId && !seen.has(next)) queue.push(next)
      }
    }
    return seen
  }

  const upstream = bfs(inMap)
  const downstream = bfs(outMap)
  const upSet = new Set([activeId, ...upstream])
  const downSet = new Set([activeId, ...downstream])
  const nodes = new Set([activeId, ...upstream, ...downstream])
  const edges = new Set<string>()
  for (const e of graph.edges) {
    if ((upSet.has(e.from) && upSet.has(e.to)) || (downSet.has(e.from) && downSet.has(e.to))) {
      edges.add(e.id)
    }
  }
  return { active: activeId, upstream, downstream, nodes, edges }
}

/**
 * Collapsible Dependencies DAG section for the Now tab's right-hand sub-view (`WorkViews`).
 */
export function DependenciesPanel({
  tasks,
  selectedTaskId,
  onSelectTask,
  onOpenBoard,
  stacked = false,
  openLabel = 'Open on Tasks',
}: {
  tasks: readonly PanelTask[]
  selectedTaskId: string | null
  onSelectTask: (id: string) => void
  onOpenBoard: (id: string) => void
  stacked?: boolean
  /** the selected node's footer button */
  openLabel?: string
}) {
  const [showDone, setShowDone] = useState(true)
  const [showStandalone, setShowStandalone] = useState(false)
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const graph = buildDepGraph(tasks, { showDone, showStandalone })
  const focusId = hoveredId && graph.nodes.some(n => n.id === hoveredId) ? hoveredId : selectedTaskId && graph.nodes.some(n => n.id === selectedTaskId) ? selectedTaskId : null
  const hi = depHighlight(graph, focusId)
  const selectedNode = selectedTaskId ? graph.nodes.find(n => n.id === selectedTaskId && !n.external) : undefined

  const markerFor = (e: DepEdge, highlighted: boolean): string => {
    if (e.inCycle) return 'url(#dep-arrow-cycle)'
    if (e.isStuck) return 'url(#dep-arrow-stuck)'
    if (highlighted) return 'url(#dep-arrow-hi)'
    return 'url(#dep-arrow)'
  }

  return (
    <Collapsible heading="Dependencies" open={!stacked && graph.totalEdges > 0} className="view is-deps">
      {graph.linkedCount > 0 && (
        <Badge slot="decorations" variant="counter">
          {graph.linkedCount}
        </Badge>
      )}
      <div className="dep-panel">
        {(graph.doneCount > 0 || graph.standaloneCount > 0 || graph.cycleCount > 0 || graph.stuckCount > 0) && (
          <div className="dep-toolbar">
            {graph.doneCount > 0 && (
              <button type="button" className="dep-toggle" aria-pressed={showDone} onClick={() => setShowDone(v => !v)} title={showDone ? 'Hide done tasks' : 'Show done tasks'}>
                <Icon name="pass" /> Done
              </button>
            )}
            {graph.standaloneCount > 0 && (
              <button
                type="button"
                className="dep-toggle"
                aria-pressed={showStandalone}
                onClick={() => setShowStandalone(v => !v)}
                title={showStandalone ? 'Hide tasks with no dependencies' : 'Show standalone tasks'}
              >
                <Icon name="circle-large-outline" /> Standalone
              </button>
            )}
            {graph.cycleCount > 0 && (
              <span className="dep-alert is-cycle" title="Dependency cycle detected">
                <Icon name="sync-ignored" /> {graph.cycleCount === 1 ? '1 cycle' : `${graph.cycleCount} cycles`}
              </span>
            )}
            {graph.stuckCount > 0 && (
              <span className="dep-alert is-stuck" title="Tasks blocked by a paused, failed, dropped, missing, or cyclic prerequisite">
                <Icon name="warning" /> {graph.stuckCount} stuck
              </span>
            )}
          </div>
        )}
        {!graph.nodes.length ? (
          <p className="empty">{graph.totalEdges === 0 ? 'No task dependencies yet' : 'All linked tasks are done.'}</p>
        ) : (
          <>
            <div className="dep-viewport" role="region" aria-label="Task dependency graph">
              <div className="dep-canvas" style={{ width: `${graph.width}px`, height: `${graph.height}px` }}>
                <svg className="dep-svg" width={graph.width} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} aria-hidden="true">
                  <defs>
                    <marker id="dep-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M 0 1 L 8 4 L 0 7 z" className="dep-marker" />
                    </marker>
                    <marker id="dep-arrow-hi" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M 0 1 L 8 4 L 0 7 z" className="dep-marker is-hi" />
                    </marker>
                    <marker id="dep-arrow-stuck" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M 0 1 L 8 4 L 0 7 z" className="dep-marker is-stuck" />
                    </marker>
                    <marker id="dep-arrow-cycle" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M 0 1 L 8 4 L 0 7 z" className="dep-marker is-cycle" />
                    </marker>
                  </defs>
                  {graph.edges.map(e => {
                    const highlighted = !!hi.active && hi.edges.has(e.id)
                    const dimmed = !!hi.active && !highlighted
                    const cls = `dep-edge${e.inCycle ? ' is-cycle' : ''}${e.isBackEdge ? ' is-back' : ''}${e.isStuck ? ' is-stuck' : ''}${highlighted ? ' is-hi' : ''}${dimmed ? ' is-dim' : ''}`
                    return <path key={e.id} d={e.path} className={cls} markerEnd={markerFor(e, highlighted)} data-dep-edge={e.id} />
                  })}
                </svg>
                {graph.nodes.map(n => {
                  const isSelected = selectedTaskId === n.id
                  const isActive = hi.active === n.id
                  const isUp = hi.upstream.has(n.id)
                  const isDown = hi.downstream.has(n.id)
                  const dimmed = !!hi.active && !hi.nodes.has(n.id)
                  const cls = `dep-node is-status-${n.status} is-cue-${n.cue}${n.external ? ' is-external' : ''}${isSelected ? ' selected' : ''}${isActive ? ' is-active' : ''}${isUp ? ' is-upstream' : ''}${isDown ? ' is-downstream' : ''}${dimmed ? ' is-dim' : ''}`
                  const tip = `${n.id} ${n.title} (${n.word}${n.cueDetail ? ` · ${n.cueDetail}` : ''})`
                  const style = { left: `${n.x}px`, top: `${n.y}px`, width: `${DEP_NODE_W}px`, height: `${DEP_NODE_H}px` }
                  const inner = (
                    <>
                      <span className="dep-node-top">
                        <Icon name={depStatusIcon(n.status)} />
                        <span className="task-ref">{n.id}</span>
                        <span className={`dep-cue is-${n.cue}`}>{n.cueLabel}</span>
                      </span>
                      <span className="dep-node-title"><Linked text={n.title} /></span>
                    </>
                  )
                  if (n.external) {
                    return (
                      <div
                        key={n.id}
                        role="group"
                        tabIndex={0}
                        className={cls}
                        style={style}
                        title={tip}
                        data-dep-node={n.id}
                        data-dep-cue={n.cue}
                        data-dep-status={n.status}
                        onMouseEnter={() => setHoveredId(n.id)}
                        onMouseLeave={() => setHoveredId(cur => (cur === n.id ? null : cur))}
                        onFocus={() => setHoveredId(n.id)}
                        onBlur={() => setHoveredId(cur => (cur === n.id ? null : cur))}
                      >
                        {inner}
                      </div>
                    )
                  }
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={cls}
                      style={style}
                      title={tip}
                      aria-pressed={isSelected}
                      data-dep-node={n.id}
                      data-dep-cue={n.cue}
                      data-dep-status={n.status}
                      onClick={() => onSelectTask(n.id)}
                      onMouseEnter={() => setHoveredId(n.id)}
                      onMouseLeave={() => setHoveredId(cur => (cur === n.id ? null : cur))}
                      onFocus={() => setHoveredId(n.id)}
                      onBlur={() => setHoveredId(cur => (cur === n.id ? null : cur))}
                    >
                      {inner}
                    </button>
                  )
                })}
              </div>
            </div>
            {selectedNode && (
              <div className="dep-footer">
                <span className="dep-footer-info" title={selectedNode.cueDetail ?? selectedNode.title}>
                  <span className="task-ref">{selectedNode.id}</span>
                  <span className="dim">
                    {selectedNode.cueDetail
                      ? <Linked text={selectedNode.cueDetail} />
                      : [
                          selectedNode.after.length ? `waits on ${selectedNode.after.length}` : '',
                          selectedNode.blocks.length ? `blocks ${selectedNode.blocks.length}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || selectedNode.word}
                  </span>
                </span>
                <button type="button" className="link dep-board-link" onClick={() => onOpenBoard(selectedNode.id)}>
                  {openLabel}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Collapsible>
  )
}

/**
 * Clickable `Waits on` / `Blocks` dependency chips shown on a Board task's page (`TaskPage`).
 */
export function TaskDepChips({ task, tasks, onTask }: { task: PanelTask; tasks?: readonly PanelTask[]; onTask: (id: string) => void }) {
  const after = task.after ?? []
  const blocks = task.blocks ?? []
  if (!after.length && !blocks.length) return null
  const byId = tasks ? new Map(tasks.map(t => [t.id, t])) : null

  return (
    <div className="task-deps">
      {!!after.length && (
        <div className="task-dep-row">
          <span className="task-dep-label">Waits on</span>
          <span className="task-dep-chips">
            {after.map(depId => {
              const live = byId?.get(depId)
              const ref = task.afterInfo?.[depId]
              const status: PanelDepStatus = live?.status ?? ref?.status ?? 'missing'
              const title = live?.title ?? ref?.title
              const stuck = STUCK_STATUSES.has(status)
              const clickable = live ? true : byId ? false : status !== 'missing'
              const tip = `${depId}${title ? ` · ${title}` : ''} (${depStatusWord(status)})`
              const content = (
                <>
                  <Icon name={depStatusIcon(status)} />
                  <span className="task-ref">{depId}</span>
                  {(stuck || status === 'done') && <span className="dep-chip-state">{status === 'done' && !live && byId ? 'archived' : status}</span>}
                </>
              )
              if (!clickable) {
                return (
                  <span key={depId} className={`dep-chip is-status-${status}${stuck ? ' is-stuck' : ''} is-static`} title={tip} data-dep-kind="after" data-dep-id={depId}>
                    {content}
                  </span>
                )
              }
              return (
                <button key={depId} type="button" className={`dep-chip is-status-${status}${stuck ? ' is-stuck' : ''}`} title={tip} data-dep-kind="after" data-dep-id={depId} onClick={() => onTask(depId)}>
                  {content}
                </button>
              )
            })}
          </span>
        </div>
      )}
      {!!blocks.length && (
        <div className="task-dep-row">
          <span className="task-dep-label">Blocks</span>
          <span className="task-dep-chips">
            {blocks.map(blockedId => {
              const live = byId?.get(blockedId)
              const status: PanelDepStatus = live?.status ?? 'todo'
              const tip = `${blockedId}${live?.title ? ` · ${live.title}` : ''}`
              return (
                <button key={blockedId} type="button" className={`dep-chip is-status-${status}`} title={tip} data-dep-kind="blocks" data-dep-id={blockedId} onClick={() => onTask(blockedId)}>
                  <Icon name={depStatusIcon(status)} />
                  <span className="task-ref">{blockedId}</span>
                </button>
              )
            })}
          </span>
        </div>
      )}
    </div>
  )
}
