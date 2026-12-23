import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PanelAction, PanelChecker, PanelLane, PanelNews, PanelTask, PanelView } from '../../protocol'
import type { Focus, Say, Steps } from './App'
import { ask, tell, webBoard } from './bridge'
import { WorkerReport } from './chat'
import { Icon, Linked, Markdown, Size } from './parts'
import { TaskSession, type SessionRequest } from './session'
import { TaskDepChips } from './deps'
import { TaskStageStepper, TaskTimelineList } from './timeline'
import { Badge, Button, Collapsible, type CollapsibleToggleEvent, Textarea, Textfield, focusMe, valueOf } from './ui'
import './board.css'

/** The words of the board's empty list (src/engine/core/panel.ts ALL_CLEAR). */
const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/* ---------- Board: every task, grouped ---------- */

const GROUPS: { key: string; title: string; has: (t: PanelTask) => boolean; open: boolean }[] = [
  { key: 'needs', title: 'Needs you', has: t => t.needsYou, open: true },
  { key: 'running', title: 'Running', has: t => !t.needsYou && t.status === 'doing', open: true },
  { key: 'next', title: 'Up next', has: t => !t.needsYou && t.status === 'todo', open: true },
  { key: 'paused', title: 'Paused and waiting', has: t => !t.needsYou && (t.status === 'paused' || t.status === 'waiting' || t.status === 'review'), open: true },
  { key: 'backlog', title: 'Backlog', has: t => t.status === 'backlog', open: false },
  { key: 'done', title: 'Done', has: t => t.status === 'done', open: false },
  { key: 'dropped', title: 'Dropped', has: t => !t.needsYou && (t.status === 'dropped' || t.status === 'failed'), open: false },
]

export const matchesTaskFilter = (t: PanelTask, filter: string): boolean => {
  const f = filter.trim().toLowerCase()
  if (!f) return true
  return `${t.id} ${t.title} ${t.kind} ${t.role} ${t.reportResult ?? ''} ${(t.after ?? []).join(' ')} ${(t.blocks ?? []).join(' ')}`.toLowerCase().includes(f)
}

export function Board({ view, steps, focus, onSay, onTask, onOpenSession }: { view: PanelView; steps: Steps; focus: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const [filter, setFilter] = useState('')
  // what the owner opened or closed (a group's key, or "done-<day>"), kept over new board views; unset keeps the default
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const toggled = (key: string, forced: boolean) => (e: CollapsibleToggleEvent) => {
    if (forced) return
    const next = Boolean(e.detail?.open)
    setOpened(o => (o[key] === next ? o : { ...o, [key]: next }))
  }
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
        // older days' done tasks sit inside the Done group, newest day first (view.doneDays comes in that order)
        const days = g.key === 'done' ? (view.doneDays ?? []).map(day => ({ day, xs: day.tasks.filter(t => !f || matchesTaskFilter(t, f)) })).filter(d => d.xs.length) : []
        const count = xs.length + days.reduce((n, d) => n + d.xs.length, 0)
        if (!count) return null
        const hasFocus = xs.some(t => t.id === focus?.id) || days.some(d => d.xs.some(t => t.id === focus?.id))
        const forced = !!f || hasFocus
        const open = forced || (opened[g.key] ?? g.open)
        const row = (t: PanelTask) => <TaskRow key={t.id} task={t} tasks={view.tasks} lane={view.lanes.find(l => l.id === t.id)} news={view.news} steps={steps} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
        return (
          <Collapsible key={hasFocus ? `${g.key}-focus-${focus?.seq ?? 0}` : `${g.key}-${forced}`} heading={g.title} open={open} onVscCollapsibleToggle={toggled(g.key, forced)} className={`view is-${g.key}`}>
            <Badge slot="decorations" variant={g.key === 'needs' ? 'activity-bar-counter' : 'counter'}>
              {count}
            </Badge>
            {!!xs.length && <ul className="rows">{xs.map(row)}</ul>}
            {days.map(({ day, xs: dayXs }) => {
              const dayFocus = dayXs.some(t => t.id === focus?.id)
              const dayKey = `done-${day.day}`
              const dayForced = !!f || dayFocus
              const dayOpen = dayForced || (opened[dayKey] ?? false)
              return (
                <Collapsible key={dayFocus ? `${dayKey}-focus-${focus?.seq ?? 0}` : `${dayKey}-${dayForced}`} heading={day.label} open={dayOpen} onVscCollapsibleToggle={toggled(dayKey, dayForced)} className="view is-done-day">
                  <Badge slot="decorations" variant="counter">
                    {dayXs.length}
                  </Badge>
                  <ul className="rows">{dayXs.map(row)}</ul>
                </Collapsible>
              )
            })}
          </Collapsible>
        )
      })}
    </div>
  )
}

const STATUS_ICON: Record<PanelTask['status'], string> = { backlog: 'archive', todo: 'circle-large-outline', doing: 'loading', paused: 'debug-pause', waiting: 'bell-dot', review: 'git-pull-request', failed: 'error', done: 'pass', dropped: 'circle-slash' }

type Drawn = { updateComplete?: Promise<unknown> }

/**
 * Scrolls a task opened from elsewhere (a click on Now) into view and focuses its row, once the page around it is drawn.
 * React runs a click's effects at once, before the tabs show the Tasks panel and before a new folding group draws its
 * content (those web components update a moment later), and a hidden row can't scroll or take focus: so this waits for
 * them, then for the next frame. Gives back the cancel for the effect.
 */
export function showWhenDrawn(li: HTMLElement | null): () => void {
  let gone = false
  if (!li) return () => {}
  const around = [li.closest('vscode-tabs'), li.closest('vscode-collapsible')] as (Drawn | null)[]
  void Promise.all(around.map(el => el?.updateComplete)).then(() =>
    requestAnimationFrame(() => {
      if (gone || !li.isConnected) return
      li.scrollIntoView({ block: 'center' })
      li.querySelector('button')?.focus()
    }),
  )
  return () => {
    gone = true
  }
}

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
    return showWhenDrawn(li.current)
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
        <span className="task-ref">{task.id}</span>
        <span className="title"><Linked text={task.title} /></span>
        {task.kind && <span className="tag">{task.kind}</span>}
        <span className="row-end">{task.word}</span>
      </button>
      {open && (
        <div className="task-body">
          <DetailSection task={task} part="progress" title="Progress">
            <TaskStageStepper task={task} lane={lane} />
          </DetailSection>
          {(task.done || task.note) && (
            <DetailSection task={task} part="work" title={workTitle(task)}>
              {task.done && <Markdown text={task.done} onTask={onTask} />}
              {task.note && (
                <p className="task-note">
                  <Linked text={task.note} onTask={onTask} />
                </p>
              )}
            </DetailSection>
          )}
          {/* T-1845: an investigation's report files (its answer), right under the work, as Claude Code's Answer */}
          {!!task.reports?.length && (
            <DetailSection task={task} part="reports" title="Report files">
              <ReportFiles reports={task.reports} onTask={onTask} />
            </DetailSection>
          )}
          <DetailSection task={task} part="facts" title="Details">
            <p className="facts">
              <span>role {task.role}</span>
              {task.attempts > 0 && <span>{task.attempts === 1 ? '1 try' : `${task.attempts} tries`}</span>}
              <WorkerReport result={task.reportResult} task={task} />
            </p>
          </DetailSection>
          {!!task.size?.length && (
            <DetailSection task={task} part="branch" title="Branch">
              <p className="facts">
                <Size size={task.size} />
              </p>
            </DetailSection>
          )}
          {!!(task.after?.length || task.blocks?.length) && (
            <DetailSection task={task} part="deps" title="Dependencies">
              <TaskDepChips task={task} tasks={tasks} onTask={onTask} />
            </DetailSection>
          )}
          {task.details && (
            <DetailSection task={task} part="what" title="What to do" className="details">
              <Markdown text={task.details} onTask={onTask} />
            </DetailSection>
          )}
          {/* the timeline and the session draw their own headings (they are shared with the Now pane) */}
          <div className="detail-section">
            <TaskTimelineList task={task} news={news} onTask={onTask} />
          </div>
          {task.checker && (
            <DetailSection task={task} part="checker" title="Checker report">
              <CheckerReport checker={task.checker} onTask={onTask} />
            </DetailSection>
          )}
          {!!task.sessions.length && (
            <div className="detail-section">
              <TaskSession task={task} steps={steps} onOpenSession={onOpenSession} />
            </div>
          )}
          {(box || !!task.actions.length) && (
            <DetailSection task={task} part="actions" title="Actions">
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
            </DetailSection>
          )}
        </div>
      )}
    </li>
  )
}

/** The heading of the worker's summary: what the task's state makes it (the Claude Code task page's words). */
const workTitle = (t: PanelTask): string => (t.status === 'done' ? 'Done' : t.status === 'dropped' ? 'Dropped' : t.status === 'failed' ? 'Failed' : 'Work so far')

/** One titled part of an open task: a real heading (screen readers can jump between them), a line above it, its content. */
function DetailSection({ task, part, title, className, children }: { task: PanelTask; part: string; title: string; className?: string; children: ReactNode }) {
  const id = `${task.id}-${part}-head`
  return (
    <section className={`detail-section is-${part}${className ? ` ${className}` : ''}`} aria-labelledby={id}>
      <h4 className="part-head" id={id}>
        {title}
      </h4>
      {children}
    </section>
  )
}

/**
 * T-1845: an investigation's saved reports, every try's: in an editor a link opens each file; on the web board (no
 * editor) View shows the whole report here, read-only, and says so when it can't be read.
 */
export function ReportFiles({ reports, onTask, web = webBoard }: { reports: { try: number; file: string }[]; onTask: (id: string) => void; web?: boolean }) {
  return (
    <div className="report-files">
      {reports.map(r => (
        <ReportFile key={r.file} report={r} onTask={onTask} web={web} />
      ))}
    </div>
  )
}

export function ReportFile({ report, onTask, web }: { report: { try: number; file: string }; onTask: (id: string) => void; web: boolean }) {
  const [shown, setShown] = useState<{ text: string; ok: boolean } | null>(null)
  const view = () =>
    shown
      ? setShown(null)
      : ask({ type: 'read-file', path: report.file }).then(
          text => setShown({ text, ok: true }),
          (e: Error) => setShown({ text: e.message, ok: false }),
        )
  return (
    <div className="report-file" data-report-file={report.file}>
      <p className="dim">
        Try {report.try}:{' '}
        {web ? (
          <>
            {report.file}{' '}
            <button type="button" className="link" aria-expanded={!!shown} onClick={view}>
              {shown ? 'Hide' : 'View'}
            </button>
          </>
        ) : (
          <button type="button" className="link" title={`Open ${report.file}`} onClick={() => tell({ type: 'open-file', path: report.file })}>
            Open {report.file}
          </button>
        )}
      </p>
      {shown && (shown.ok ? <Markdown text={shown.text} onTask={onTask} /> : <p className="empty">{shown.text}</p>)}
    </div>
  )
}

/** The checker's saved report of the task's latest try, and its file to open. */
function CheckerReport({ checker, onTask }: { checker: PanelChecker; onTask: (id: string) => void }) {
  return (
    <details className="fold-box">
      <summary>
        <Icon name="chevron-right" />
        <Icon name={checker.ok ? 'pass' : 'warning'} /> <Linked text={checker.title} onTask={onTask} />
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
