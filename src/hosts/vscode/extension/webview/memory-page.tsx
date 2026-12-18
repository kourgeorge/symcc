import { useState } from 'react'
import type { PanelOrgMem } from '../../protocol'
import type { Say } from './App'
import { ask, tell } from './bridge'
import { Icon, Linked } from './parts'
import { Button } from './ui'
import './scouts.css'

/* ---------- Organizational memory ---------- */

/** Org-mem's notes, newest first, a topic at a time or all; each one deleted after the extension asks. */
export function Memory({ mem, onSay, onTask }: { mem: PanelOrgMem; onSay: Say; onTask: (id: string) => void }) {
  const [pick, setPick] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const topic = pick && mem.topics.some(t => t.topic === pick) ? pick : null
  const notes = topic ? mem.notes.filter(x => x.topic === topic) : mem.notes
  const forget = (n: number) => {
    setDeleting(n)
    ask({ type: 'forget', n })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setDeleting(null))
  }
  return (
    <div className="page memory">
      <div className="toolbar">
        <b>{mem.title}</b>
        <span className="dim">{topic ? `${notes.length} of ${mem.notes.length}` : `${mem.notes.length} / ${mem.max}`}</span>
        <span className="gap" />
        <Button secondary icon="go-to-file" onClick={() => tell({ type: 'open-file', path: mem.file })}>
          Open {mem.file}
        </Button>
      </div>
      <p className="page-about dim">{mem.about}</p>
      {mem.topics.length > 1 && (
        <div className="filters" role="group" aria-label="Topics">
          <button type="button" className="filter-chip" aria-pressed={!topic} onClick={() => setPick(null)}>
            all <span className="dim">{mem.notes.length}</span>
          </button>
          {mem.topics.map(t => (
            <button key={t.topic} type="button" className="filter-chip" aria-pressed={topic === t.topic} onClick={() => setPick(t.topic)}>
              {t.topic} <span className="dim">{t.count}</span>
            </button>
          ))}
        </div>
      )}
      {notes.length ? (
        <ul className="cards-list">
          {notes.map(x => (
            <li key={`${x.n}-${x.key}`} className="item">
              <div className="item-head">
                <b>{x.head}</b>
                <span className="tag">{x.topic}</span>
                <span className="gap" />
                <button type="button" className="icon-btn" title={`Delete note ${x.head}`} aria-label={`Delete note ${x.head}`} disabled={deleting !== null} onClick={() => forget(x.n)}>
                  <Icon name={deleting === x.n ? 'loading' : 'trash'} />
                </button>
              </div>
              <p>
                <Linked text={x.text} onTask={onTask} />
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">{mem.empty}</p>
      )}
    </div>
  )
}
