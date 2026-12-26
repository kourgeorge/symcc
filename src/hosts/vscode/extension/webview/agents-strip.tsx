// T-1896, T-2010, T-2025: the strip just above the prompt box: core's band rows (the view's `band`, from bandItems) less
// the up-next row (kind 'next', which Claude Code's band keeps), so each running task and each task that needs you,
// then each running scout. The webview only draws them; which rows there are and their words come from core.
import type { PanelBandRow, PanelScout } from '../../protocol'
import { Icon, TaskId, duration, useNow } from './parts'

function TaskRow({ a, now, onTask }: { a: PanelBandRow; now: number; onTask: (id: string) => void }) {
  const time = a.sinceMs !== undefined ? duration(now - a.sinceMs) : ''
  const state = [time, a.state].filter(Boolean).join(' ')
  return (
    <li className={`agent-row${a.kind === 'you' ? ' agent-you' : ''}`} data-agent={a.kind} data-task={a.id}>
      <button type="button" className="agent-btn" title={`${a.id} ${a.title}${state ? ` (${state})` : ''}`} onClick={() => onTask(a.id)}>
        <span className="agent-icon" aria-hidden="true">{a.icon}</span>
        <TaskId id={a.id} />
        {state ? <span className="agent-stage">{state}</span> : null}
        <span className="agent-title">{a.title}</span>
        {a.tail ? <span className="agent-tail dim">{a.tail}</span> : null}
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

/** The strip; nothing at all when no task runs or needs you and no scout runs. Every such row shows, with no cap. */
export function AgentsStrip({ band, scouts = [], onTask, onScout }: { band: readonly PanelBandRow[]; scouts?: readonly PanelScout[]; onTask: (id: string) => void; onScout?: (name: string) => void }) {
  const now = useNow(1000)
  const rows = band.filter(r => r.kind !== 'next')
  const running = scouts.filter(s => s.running)
  if (!rows.length && !running.length) return null
  return (
    <ul className="agents-strip" aria-label="Active tasks">
      {rows.map(r => (
        <TaskRow key={`${r.kind}-${r.id}`} a={r} now={now} onTask={onTask} />
      ))}
      {running.map(s => (
        <ScoutRow key={`scout-${s.name}`} s={s} now={now} onScout={onScout} />
      ))}
    </ul>
  )
}
