import { useState } from 'react'
import type { PanelScout } from '../../protocol'
import type { Say } from './App'
import { ask } from './bridge'
import { Icon, Linked, Markdown, ago, duration, useNow } from './parts'
import { Button } from './ui'

/* ---------- Scouts ---------- */

export function Scouts({ scouts, onSay, onTask }: { scouts: PanelScout[]; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(30_000)
  const [running, setRunning] = useState<string | null>(null)
  const run = (name: string) => {
    setRunning(name)
    ask({ type: 'scout', name })
      .then(t => onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setRunning(null))
  }
  return (
    <div className="page scouts">
      <p className="page-about dim">Scouts look over the project on a timer and report what they find; the lead turns findings into tasks. Ask the lead to add or change one.</p>
      {!scouts.length && <p className="empty">No scouts yet. Ask the lead to add one, for example “add a scout that looks for missing tests every day”.</p>}
      <ul className="cards-list">
        {scouts.map(s => (
          <li key={s.name} className="item">
            <div className="item-head">
              <Icon name={s.running ? 'loading' : s.paused ? 'debug-pause' : 'telescope'} />
              <b>{s.name}</b>
              <span className="dim">{s.running ? 'running' : s.paused ? 'paused' : s.every}</span>
              <span className="gap" />
              <Button secondary disabled={s.running || running === s.name} onClick={() => run(s.name)} icon={running === s.name ? 'loading' : 'play'} iconSpin={running === s.name}>
                Run now
              </Button>
            </div>
            {s.summary && (
              <p>
                <Linked text={s.summary} onTask={onTask} />
              </p>
            )}
            <p className="facts">
              <span>{s.lastRunMs ? `last run ${ago(s.lastRunMs, now)} ago`.replace('now ago', 'just now') : 'not run yet'}</span>
              {s.nextRunMs && !s.paused && <span>{s.nextRunMs > now ? `next in ${duration(s.nextRunMs - now).replace(/ \d+s$/, '')}` : 'next: now'}</span>}
            </p>
            {s.warning && (
              <p className="bad">
                <Icon name="warning" /> {s.warning}
              </p>
            )}
            {s.lastReport && (
              <details className="fold-box">
                <summary>
                  <Icon name="chevron-right" /> Last report
                </summary>
                <Markdown text={s.lastReport} onTask={onTask} />
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
