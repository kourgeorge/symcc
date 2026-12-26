// T-1896, T-2010: the strip just above the prompt box, the same rows as Claude Code's band: core's band rows (the view's
// `band`, from bandItems: each running task, the next one to start, then each task that needs you), then each running
// scout. The webview only draws them; which rows there are and their words come from core.
import type { PanelBandRow, PanelScout } from '../../protocol'
import { Icon, TaskId, duration, useNow } from './parts'

function TaskRow({ r, now, onTask }: { r: PanelBandRow; now: number; onTask: (id: string) => void }) {
  const time = r.sinceMs !== undefined ? duration(now - r.sinceMs) : ''
  const state = [time, r.state].filter(Boolean).join(' ')
  return (
    <li className={`agent-row${r.kind === 'you' ? ' agent-you' : ''}`} data-agent={r.kind} data-task={r.id}>
      <button type="button" className="agent-btn" title={`${r.id} ${r.title}${state ? ` (${state})` : ''}`} onClick={() => onTask(r.id)}>
        <span className="agent-icon" aria-hidden="true">{r.icon}</span>
        <TaskId id={r.id} />
        {state ? <span className="agent-stage">{state}</span> : null}
        <span className="agent-title">{r.title}</span>
        {r.tail ? <span className="agent-tail dim">{r.tail}</span> : null}
      </button>
    </li>
  )
}

function ScoutRow({ s, now, onScout }: { s: PanelScout; now: number; onScout?: (name: string) => void }) {
  const body = (
    <>
      <Icon name="search" />
      <span className="agent-who dim">scout</span>
      <span className="agent-title">{s.name}</span>
      {s.lastRunMs !== undefined ? <span className="agent-time dim">{duration(now - s.lastRunMs)}</span> : null}
    </>
  )
  return (
    <li className="agent-row" data-agent="scout" data-scout={s.name}>
      {onScout ? (
        <button type="button" className="agent-btn" title={`Open the scout ${s.name}`} onClick={() => onScout(s.name)}>
          {body}
        </button>
      ) : (
        <span className="agent-btn">{body}</span>
      )}
    </li>
  )
}

/** The strip; nothing at all when no task is active and no scout runs. Every row shows, as in Claude Code's band. */
export function AgentsStrip({ band, scouts = [], onTask, onScout }: { band: readonly PanelBandRow[]; scouts?: readonly PanelScout[]; onTask: (id: string) => void; onScout?: (name: string) => void }) {
  const now = useNow(1000)
  const running = scouts.filter(s => s.running)
  if (!band.length && !running.length) return null
  return (
    <ul className="agents-strip" aria-label="Active tasks">
      {band.map(r => (
        <TaskRow key={`${r.kind}-${r.id}`} r={r} now={now} onTask={onTask} />
      ))}
      {running.map(s => (
        <ScoutRow key={`scout-${s.name}`} s={s} now={now} onScout={onScout} />
      ))}
    </ul>
  )
}
