// T-1896: the agents running right now, in a compact strip just above the prompt box (as OpenCode has it): a row per
// worker or checker (its task, short title and stage) and per running scout, each with its time and tokens.
import { useState } from 'react'
import type { PanelLane, PanelScout, PanelStation } from '../../protocol'
import { Icon, TaskId, duration, tokensWord, useNow } from './parts'

/** The rows shown before "+N more". */
export const STRIP_MAX = 3

export type StripAgent =
  | { kind: 'worker' | 'checker'; id: string; title: string; stage: string; sinceMs?: number; tokens?: number }
  | { kind: 'scout'; name: string; sinceMs?: number }

const STAGE: Partial<Record<PanelStation, string>> = { work: 'work', check: 'check', tests: 'tests', queue: 'merge' }

/** Who runs now: each lane an agent works on (or whose tests run or that merges now), then each running scout. */
export function runningAgents(lanes: readonly PanelLane[], scouts: readonly PanelScout[] = []): StripAgent[] {
  const tasks = lanes.flatMap((l): StripAgent[] => {
    const at = l.stations[l.at]
    if (l.doneMs !== undefined || !at) return []
    const stage = STAGE[at]
    if (!stage || !(l.agent || at === 'tests' || (at === 'queue' && l.place === undefined))) return []
    return [{ kind: at === 'check' ? 'checker' : 'worker', id: l.id, title: l.title, stage, ...(l.sinceMs !== undefined ? { sinceMs: l.sinceMs } : {}), ...(l.tokens ? { tokens: l.tokens } : {}) }]
  })
  const running = scouts.filter(s => s.running).map((s): StripAgent => ({ kind: 'scout', name: s.name, ...(s.lastRunMs !== undefined ? { sinceMs: s.lastRunMs } : {}) }))
  return [...tasks, ...running]
}

function AgentRow({ a, now, onTask, onScout }: { a: StripAgent; now: number; onTask: (id: string) => void; onScout?: (name: string) => void }) {
  const time = a.sinceMs !== undefined ? <span className="agent-time dim">{duration(now - a.sinceMs)}</span> : null
  if (a.kind === 'scout') {
    const body = (
      <>
        <Icon name="search" />
        <span className="agent-who dim">scout</span>
        <span className="agent-title">{a.name}</span>
        {time}
      </>
    )
    return (
      <li className="agent-row" data-agent="scout" data-scout={a.name}>
        {onScout ? (
          <button type="button" className="agent-btn" title={`Open the scout ${a.name}`} onClick={() => onScout(a.name)}>
            {body}
          </button>
        ) : (
          <span className="agent-btn">{body}</span>
        )}
      </li>
    )
  }
  return (
    <li className="agent-row" data-agent={a.kind} data-task={a.id}>
      <button type="button" className="agent-btn" title={`${a.id} ${a.title} (${a.kind}, ${a.stage})`} onClick={() => onTask(a.id)}>
        <Icon name="loading" />
        <TaskId id={a.id} />
        <span className="agent-title">{a.title}</span>
        <span className="agent-stage">{a.stage}</span>
        {time}
        {a.tokens ? <span className="agent-tokens dim">⌀ {tokensWord(a.tokens)}</span> : null}
      </button>
    </li>
  )
}

/** The strip; nothing at all when no agent runs. "+N more" opens `onMore` (the Running view) when given, else unfolds the rest. */
export function AgentsStrip({ lanes, scouts, onTask, onScout, onMore }: { lanes: readonly PanelLane[]; scouts?: readonly PanelScout[]; onTask: (id: string) => void; onScout?: (name: string) => void; onMore?: () => void }) {
  const now = useNow(1000)
  const [open, setOpen] = useState(false)
  const agents = runningAgents(lanes, scouts)
  if (!agents.length) return null
  const shown = open ? agents : agents.slice(0, STRIP_MAX)
  const more = agents.length - shown.length
  return (
    <ul className="agents-strip" aria-label="Running agents">
      {shown.map(a => (
        <AgentRow key={a.kind === 'scout' ? `scout-${a.name}` : `${a.kind}-${a.id}`} a={a} now={now} onTask={onTask} onScout={onScout} />
      ))}
      {more > 0 && (
        <li className="agent-row agent-more">
          <button type="button" className="agent-btn" data-action="agents-more" onClick={() => (onMore ? onMore() : setOpen(true))}>
            +{more} more
          </button>
        </li>
      )}
    </ul>
  )
}
