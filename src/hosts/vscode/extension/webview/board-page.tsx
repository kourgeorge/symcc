import { useEffect, useRef, useState } from 'react'
import type { PanelAction, PanelChecker, PanelLane, PanelNews, PanelTask, PanelView } from '../../protocol'
import type { Focus, Say, Steps } from './App'
import { ask, tell } from './bridge'
import { ReportResultBadge } from './chat'
import { Icon, Linked, Markdown, Size } from './parts'
import { TaskSession, type SessionRequest } from './session'
import { TaskDepChips } from './deps'
import { TaskStageStepper, TaskTimelineList } from './timeline'
import { Badge, Button, Collapsible, Textarea, Textfield, focusMe, valueOf } from './ui'

/** The words of the board's empty list (src/engine/core/panel.ts ALL_CLEAR). */
const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/* ---------- Board: every task, grouped ---------- */

const GROUPS: { key: string; title: string; has: (t: PanelTask) => boolean; open: boolean }[] = [
  { key: 'needs', title: 'Needs you', has: t => t.needsYou, open: true },
  { key: 'running', title: 'Running', has: t => !t.needsYou && t.status === 'doing', open: true },
  { key: 'next', title: 'Up next', has: t => !t.needsYou && t.status === 'todo', open: true },
  { key: 'paused', title: 'Paused and waiting', has: t => !t.needsYou && (t.status === 'paused' || t.status === 'waiting' || t.status === 'review'), open: true },
  { key: 'backlog', title: 'Backlog', has: t => t.status === 'backlog', open: false },
  { key: 'done', title: 'Done today', has: t => t.status === 'done', open: false },
  { key: 'dropped', title: 'Dropped', has: t => !t.needsYou && (t.status === 'dropped' || t.status === 'failed'), open: false },
]

export const matchesTaskFilter = (t: PanelTask, filter: string): boolean => {
  const f = filter.trim().toLowerCase()
  if (!f) return true
  return `${t.id} ${t.title} ${t.kind} ${t.role} ${t.reportResult ?? ''} ${(t.after ?? []).join(' ')} ${(t.blocks ?? []).join(' ')}`.toLowerCase().includes(f)
}

export function Board({ view, steps, focus, onSay, onTask, onOpenSession }: { view: PanelView; steps: Steps; focus: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const [filter, setFilter] = useState('')
  useEffect(() => {
    if (focus) setFilter('')
  }, [focus])
  const f = filter.trim().toLowerCase()
  const tasks = f ? view.tasks.filter(t => matchesTaskFilter(t, f)) : view.tasks
  return (
    <div className="page board">
      <div className="toolbar">
        <Textfield type="search" aria-label="Filter tasks" placeholder="Filter by id, title, dependency, task type, role or result" value={filter} onInput={e => setFilter(valueOf(e))}>
          <span slot="content-before" className="codicon codicon-search" aria-hidden />
        </Textfield>
        <span className="dim">{f ? `${tasks.length} of ${view.tasks.length}` : tasks.length === 1 ? '1 task' : `${tasks.length} tasks`}</span>
      </div>
      {!tasks.length && <p className="empty">{f ? `No task matches “${filter}”.` : ALL_CLEAR.join(' ')}</p>}
      {GROUPS.map(g => {
        const xs = (g.key === 'done' ? (view.doneToday ?? tasks.filter(t => t.status === 'done')) : tasks.filter(g.has)).filter(t => !f || matchesTaskFilter(t, f))
        if (!xs.length) return null
        const hasFocus = xs.some(t => t.id === focus?.id)
        const open = g.open || !!f || hasFocus
        return (
          <Collapsible key={hasFocus ? `${g.key}-focus-${focus?.seq ?? 0}` : `${g.key}-${open}`} heading={g.title} open={open} className={`view is-${g.key}`}>
            <Badge slot="decorations" variant={g.key === 'needs' ? 'activity-bar-counter' : 'counter'}>
              {xs.length}
            </Badge>
            <ul className="rows">
              {xs.map(t => (
                <TaskRow key={t.id} task={t} tasks={view.tasks} lane={view.lanes.find(l => l.id === t.id)} news={view.news} steps={steps} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
              ))}
            </ul>
          </Collapsible>
        )
      })}
      {(view.doneDays ?? []).map(day => {
        const xs = day.tasks.filter(t => !f || matchesTaskFilter(t, f))
        if (!xs.length) return null
        const hasFocus = xs.some(t => t.id === focus?.id)
        return (
          <Collapsible key={`done-${day.day}`} heading={`Done ${day.label}`} open={!!f || hasFocus} className="view is-done-day">
            <Badge slot="decorations" variant="counter">
              {xs.length}
            </Badge>
            <ul className="rows">
              {xs.map(t => (
                <TaskRow key={t.id} task={t} tasks={view.tasks} lane={view.lanes.find(l => l.id === t.id)} news={view.news} steps={steps} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
              ))}
            </ul>
          </Collapsible>
        )
      })}
    </div>
  )
}

const STATUS_ICON: Record<PanelTask['status'], string> = { backlog: 'archive', todo: 'circle-large-outline', doing: 'loading', paused: 'debug-pause', waiting: 'bell-dot', review: 'git-pull-request', failed: 'error', done: 'pass', dropped: 'circle-slash' }

export function TaskRow({ task, tasks, lane, news, steps, focus, onSay, onTask, onOpenSession }: { task: PanelTask; tasks?: readonly PanelTask[]; lane?: PanelLane; news?: readonly PanelNews[]; steps: Steps; focus: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const focused = focus?.id === task.id
  const [open, setOpen] = useState(focused)
  const [box, setBox] = useState<PanelAction | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!focused) return
    setOpen(true)
    li.current?.scrollIntoView({ block: 'center' })
    li.current?.querySelector('button')?.focus()
  }, [focus])
  const act = (a: PanelAction, words = '') => {
    setSending(a.label)
    ask({ type: 'act', task: task.id, action: a.id, ...(words ? { text: words } : {}) })
      .then(t => (t && onSay(t), setBox(null), setText('')), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(null))
  }
  return (
    <li ref={li} className={`task is-${task.status}${task.needsYou ? ' needs' : ''}${open ? ' open' : ''}${focused ? ' focused' : ''}`}>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={STATUS_ICON[task.status]} />
        <span className="id">{task.id}</span>
        <span className="title">{task.title}</span>
        <ReportResultBadge result={task.reportResult} compact />
        {task.kind && <span className="tag">{task.kind}</span>}
        <span className="row-end">{task.word}</span>
      </button>
      {open && (
        <div className="task-body">
          <TaskStageStepper task={task} lane={lane} />
          <p className="facts">
            <span>role {task.role}</span>
            {task.attempts > 0 && <span>{task.attempts === 1 ? '1 try' : `${task.attempts} tries`}</span>}
            <ReportResultBadge result={task.reportResult} />
            {task.size && <Size size={task.size} />}
          </p>
          <TaskDepChips task={task} tasks={tasks} onTask={onTask} />
          {task.done && (
            <div className="part">
              <h4 className="part-head">
                Done
                <ReportResultBadge result={task.reportResult} compact />
              </h4>
              <Markdown text={task.done} onTask={onTask} />
            </div>
          )}
          {task.note && (
            <p className="task-note">
              <Linked text={task.note} onTask={onTask} />
            </p>
          )}
          {task.details && (
            <div className="part details">
              <Markdown text={task.details} onTask={onTask} />
            </div>
          )}
          <TaskTimelineList task={task} news={news} onTask={onTask} />
          {task.checker && <CheckerReport checker={task.checker} onTask={onTask} />}
          <TaskSession task={task} steps={steps} onOpenSession={onOpenSession} />
          {box ? (
            <div className="need-box">
              <Textarea aria-label={box.ask} rows={2} placeholder={box.ask} value={text} ref={focusMe} onInput={e => setText(valueOf(e))} onKeyDown={e => e.key === 'Escape' && setBox(null)} />
              <div className="actions">
                <Button disabled={!!sending || (!text.trim() && box.id !== 'drop')} onClick={() => (text.trim() || box.id === 'drop') && act(box, text.trim())}>
                  {box.label.replace('…', '')}
                </Button>
                <Button secondary onClick={() => setBox(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            !!task.actions.length && (
              <div className="actions">
                {task.actions.map(a => (
                  <Button key={a.id} secondary={!a.primary} disabled={!!sending} onClick={() => (a.ask ? setBox(a) : act(a))} {...(sending === a.label ? { icon: 'loading', iconSpin: true } : {})}>
                    {a.label}
                  </Button>
                ))}
              </div>
            )
          )}
        </div>
      )}
    </li>
  )
}

/** The checker's saved report of the task's latest try, and its file to open. */
function CheckerReport({ checker, onTask }: { checker: PanelChecker; onTask: (id: string) => void }) {
  return (
    <details className="fold-box">
      <summary>
        <Icon name="chevron-right" />
        <Icon name={checker.ok ? 'pass' : 'warning'} /> {checker.title}
      </summary>
      {checker.text === null ? <p className="empty">Could not read the checker report file.</p> : <Markdown text={checker.text} onTask={onTask} />}
      <p className="dim">
        {checker.cut ? 'The rest is in ' : ''}
        <button type="button" className="link" onClick={() => tell({ type: 'open-file', path: checker.file })}>
          {checker.file}
        </button>
      </p>
    </details>
  )
}
