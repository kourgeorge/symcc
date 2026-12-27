import { Fragment, useState, type ReactNode } from 'react'
import type { PanelLeadRules, PanelMemory, PanelOrgMem } from '../../protocol'
import type { Say } from './App'
import { ask, tell } from './bridge'
import { Icon, Linked } from './parts'
import { Button } from './ui'
import './scouts.css'

/* ---------- Memory: Lead rules, then Organizational memory ---------- */

type Part = PanelMemory['parts'][number]

/**
 * T-2084: the Memory page, what the organization learned (not what happens now): its parts in core's order (memoryPage),
 * Lead rules first, then Organizational memory, each under its title and one line on what it is. Read-only apart from
 * org-mem's delete. An older view without `memory` shows org-mem alone, and lead rules above it when it has them.
 */
export function Memory({ memory, rules, mem, onSay, onTask }: { memory?: PanelMemory; rules?: PanelLeadRules; mem: PanelOrgMem; onSay: Say; onTask: (id: string) => void }) {
  const parts: Part[] = memory?.parts ?? [
    ...(rules ? [{ key: 'lead-rules' as const, title: rules.title, about: '', count: 0 }] : []),
    { key: 'org-mem' as const, title: mem.title, about: '', count: mem.notes.length },
  ]
  // the parts are called, not mounted, so org-mem's hooks are Memory's own (its one part with hooks, always there)
  return (
    <div className="page memory">
      {parts.map(p => (
        <Fragment key={p.key}>{p.key === 'lead-rules' ? LeadRules({ part: p, ...(rules ? { rules } : {}) }) : OrgMem({ part: p, mem, onSay, onTask })}</Fragment>
      ))}
    </div>
  )
}

/** A part's heading: its title, `count` (dim) and its buttons. */
function PartHead({ part, count, children }: { part: Part; count?: string; children?: ReactNode }) {
  return (
    <>
      <div className="toolbar">
        <h3 className="memory-part-title" style={{ margin: 0, fontSize: 'inherit' }}>
          {part.title}
        </h3>
        {count ? <span className="dim">{count}</span> : null}
        <span className="gap" />
        {children}
      </div>
      {part.about ? <p className="page-about dim memory-part-about">{part.about}</p> : null}
    </>
  )
}

/**
 * T-2053: lead rules, read-only: each part (Decide on your own, Always ask, How to work) with its rules from
 * .symcc/lead.md, or one line when the file has none; then "Latest changes", the newest lines of
 * .symcc/lead-rules-history.jsonl with their date and reason. Every word and its order is core's (leadRulesLive).
 */
function LeadRules({ part, rules }: { part: Part; rules?: PanelLeadRules }) {
  const list = { margin: '2px 0 6px', paddingLeft: 18, overflowWrap: 'anywhere' as const }
  return (
    <section className="memory-part" data-memory-part={part.key} aria-label={part.title}>
      <PartHead part={part} />
      {rules && (
        <div className="lead-rules" style={{ padding: '0 20px 10px', fontSize: 12 }}>
          {rules.empty ? (
            <p className="dim lead-rules-empty" style={{ margin: '2px 0 6px' }}>
              {rules.empty}
            </p>
          ) : null}
          {rules.parts.map(p => (
            <section key={p.name} data-lead-part={p.name}>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{p.name}</div>
              {p.rules.length ? (
                <ul style={list}>
                  {p.rules.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              ) : (
                <div className="dim" style={{ margin: '2px 0 6px', paddingLeft: 18 }}>
                  {rules.none}
                </div>
              )}
            </section>
          ))}
          {rules.changes.length ? (
            <section className="lead-rules-changes">
              <div className="dim" style={{ marginTop: 4 }}>
                {rules.changesLabel}
              </div>
              <ul style={{ ...list, listStyle: 'none', paddingLeft: 8 }}>
                {rules.changes.map((c, i) => (
                  <li key={i} data-lead-change={i}>
                    {c.date ? <span className="dim">{c.date} </span> : null}
                    <span>{c.what}</span>
                    {c.reason ? <span className="dim">{`${rules.reasonSep}${c.reason}`}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </section>
  )
}

/**
 * Org-mem's notes, newest first, a topic at a time or all; each one a single line (head, topic, the text cut with "…")
 * that opens to the whole text on a click or Enter; each one deleted after the extension asks.
 */
function OrgMem({ part, mem, onSay, onTask }: { part: Part; mem: PanelOrgMem; onSay: Say; onTask: (id: string) => void }) {
  const [pick, setPick] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  // the notes shown whole (T-1839): each one is a single cut line until you click it
  const [open, setOpen] = useState<string[]>([])
  const toggle = (id: string) => setOpen(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]))
  const topic = pick && mem.topics.some(t => t.topic === pick) ? pick : null
  const notes = topic ? mem.notes.filter(x => x.topic === topic) : mem.notes
  const forget = (n: number) => {
    setDeleting(n)
    ask({ type: 'forget', n })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setDeleting(null))
  }
  return (
    <section className="memory-part" data-memory-part={part.key} aria-label={part.title}>
      <PartHead part={part} count={topic ? `${notes.length} of ${mem.notes.length}` : `${mem.notes.length} / ${mem.max}`}>
        <Button secondary icon="go-to-file" onClick={() => tell({ type: 'open-file', path: mem.file })}>
          Open {mem.file}
        </Button>
      </PartHead>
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
          {notes.map(x => {
            const id = `${x.n}-${x.key}`
            const isOpen = open.includes(id)
            return (
              <li key={id} className={`item mem-note${isOpen ? ' open' : ''}`}>
                <div className="mem-line">
                  <button type="button" className="mem-row" aria-expanded={isOpen} title={isOpen ? 'Hide the note' : 'Show the whole note'} onClick={() => toggle(id)}>
                    <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} />
                    <b className="mem-head">{x.head}</b>
                    <span className="tag">{x.topic}</span>
                    {!isOpen && <span className="mem-cut dim"><Linked text={x.text} /></span>}
                    {!isOpen && x.details && <span className="mem-has dim">details</span>}
                  </button>
                  <button type="button" className="icon-btn" title={`Delete note ${x.head}`} aria-label={`Delete note ${x.head}`} disabled={deleting !== null} onClick={() => forget(x.n)}>
                    <Icon name={deleting === x.n ? 'loading' : 'trash'} />
                  </button>
                </div>
                {isOpen && (
                  <p className="mem-text">
                    <Linked text={x.text} onTask={onTask} />
                  </p>
                )}
                {/* T-1850: the note's details, read-only (the lead changes them with orgmem replace) */}
                {isOpen && x.details && (
                  <p className="mem-text mem-details dim">
                    <Linked text={x.details} onTask={onTask} />
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="empty">{mem.empty}</p>
      )}
    </section>
  )
}
