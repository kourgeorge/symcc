// T-1954: the open questions for the owner, pinned right above the running-agents strip and the prompt box, as Claude
// Code shows its questions: one question is just its body; several are tabs (id and a short label, oldest first) over
// the selected one's body, switched with a click or Left/Right. The body is NeedBody, as on the question's stream card
// and on Needs you. Which questions are open and their words come from the view's asks (said: none means open).
import { useState, type KeyboardEvent } from 'react'
import type { PanelChatAsk } from '../../protocol'
import type { Say } from './chat-commands'
import { EMPTY_DRAFT, NeedBody, type NeedDraft } from './now-needs'
import { Icon, Linked, TaskId, clock } from './parts'

/** The tab picked last: its ask's key, and where it stood, so the one after it is picked once it is answered. */
export type DockPick = { key?: string; index: number }

/** The view's asks still open, oldest first. */
export function openAsks(asks: readonly PanelChatAsk[]): PanelChatAsk[] {
  return asks.filter(a => a.said === undefined).sort((a, b) => a.atMs - b.atMs)
}

/** Which open ask is selected: the picked one while open, else the one now standing where it stood (the next one). */
export function pickedIndex(open: readonly PanelChatAsk[], pick: DockPick): number {
  const i = open.findIndex(a => a.key === pick.key)
  return i >= 0 ? i : Math.max(0, Math.min(pick.index, open.length - 1))
}

const isTask = (id: string) => /^T-\d+$/.test(id)

export function QuestionDock({ asks, pick, onPick, onSay, onTask }: { asks: readonly PanelChatAsk[]; pick: DockPick; onPick: (p: DockPick) => void; onSay: Say; onTask: (id: string) => void }) {
  const open = openAsks(asks)
  // T-1959: each open question's draft, by ask key, so a tab switch (which remounts NeedBody) keeps it; an answered or
  // gone question's draft is dropped
  const [drafts, setDrafts] = useState<Record<string, NeedDraft>>({})
  const gone = Object.keys(drafts).filter(k => !open.some(a => a.key === k))
  if (gone.length) setDrafts(d => Object.fromEntries(Object.entries(d).filter(([k]) => !gone.includes(k))))
  // T-2142: the owner can fold the dock to one thin bar so it no longer covers the chat log; a question that was not
  // open at the last draw unfolds it, so a new one is never missed. Folding only hides the body (NeedBody stays mounted).
  const [foldedState, setFolded] = useState(false)
  const [seen, setSeen] = useState<readonly string[]>([])
  const keys = open.map(q => q.key)
  const fresh = keys.some(k => !seen.includes(k))
  if (fresh || seen.length !== keys.length) setSeen(keys)
  if (fresh && foldedState) setFolded(false)
  const folded = foldedState && !fresh
  if (!open.length) return null
  const sel = pickedIndex(open, pick)
  const a = open[sel]!
  const tabs = open.length > 1
  const who = tabs ? `${open.length} questions for you` : 'Asks you'
  const go = (i: number, focus?: HTMLElement | null) => {
    const to = (i + open.length) % open.length
    onPick({ key: open[to]!.key, index: to })
    ;(focus?.querySelectorAll?.('[role="tab"]')[to] as HTMLElement | undefined)?.focus?.()
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const to = step ? sel + step : e.key === 'Home' ? 0 : e.key === 'End' ? open.length - 1 : -1
    if (to < 0) return
    e.preventDefault?.()
    go(to, e.currentTarget)
  }
  return (
    <section className="question-dock" aria-label={tabs ? `${open.length} questions for you` : 'A question for you'} data-dock-count={open.length} data-folded={folded || undefined}>
      {folded && (
        <button type="button" className="dock-bar" aria-label="Show question" aria-expanded={false} aria-controls="dock-panel" title={`${a.need.id} ${a.need.title}`} data-ask={a.need.id} onClick={() => setFolded(false)}>
          <Icon name="question" />
          <span className="note-who">{who}</span>
          {isTask(a.need.id) ? <TaskId id={a.need.id} /> : <span className="dock-tab-id">{a.need.id}</span>}
          <span className="dock-bar-title">{a.need.title}</span>
          <Icon name="chevron-up" />
        </button>
      )}
      {tabs && (
        <div className="dock-tabs" role="tablist" aria-label="Open questions" onKeyDown={onKey} hidden={folded}>
          {open.map((q, i) => (
            <button
              key={q.key}
              type="button"
              role="tab"
              className="dock-tab"
              id={`dock-tab-${q.key}`}
              aria-selected={i === sel}
              aria-controls="dock-panel"
              tabIndex={i === sel ? 0 : -1}
              data-ask={q.need.id}
              title={q.need.title}
              onClick={() => go(i)}
            >
              {isTask(q.need.id) ? <TaskId id={q.need.id} /> : <span className="dock-tab-id">{q.need.id}</span>}
              <span className="dock-tab-label">{q.need.title}</span>
            </button>
          ))}
        </div>
      )}
      <div className="dock-body" id="dock-panel" data-ask={a.need.id} hidden={folded} {...(tabs ? { role: 'tabpanel', 'aria-labelledby': `dock-tab-${a.key}` } : {})}>
        <div className="dock-head">
          <Icon name="question" />
          <span className="note-who">Asks you</span>
          <time className="msg-time">{clock(a.atMs)}</time>
          <button type="button" className="icon-btn dock-fold" aria-label="Hide question" aria-expanded={true} aria-controls="dock-panel" title="Hide question" onClick={() => setFolded(true)}>
            <Icon name="chevron-down" />
          </button>
        </div>
        <p className="ask-title">
          <Linked text={a.need.title} onTask={onTask} />
        </p>
        <NeedBody
          key={a.key}
          need={a.need}
          onSay={onSay}
          onTask={onTask}
          draft={drafts[a.key] ?? EMPTY_DRAFT}
          onDraft={c => setDrafts(d => ({ ...d, [a.key]: { ...(d[a.key] ?? EMPTY_DRAFT), ...c } }))}
        />
      </div>
    </section>
  )
}
