import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { BoardPage, PanelAction, PanelChecker, PanelDoneDay, PanelLane, PanelNews, PanelPageNav, PanelTask, PanelView } from '../../protocol'
import { TASK_TAB_GROUPS, type TaskTabGroup } from '../../../../engine/core/task-tab'
import type { Focus, Say, Steps } from './App'
import type { BackTo } from './back-to'
import { ask, tell, webBoard } from './bridge'
import { WorkerReport } from './chat'
import { Icon, Linked, Markdown, Size } from './parts'
import { TaskSession, type SessionRequest } from './session'
import { DependenciesPanel, TaskDepChips } from './deps'
import { TaskStageStepper, TaskTimelineList } from './timeline'
import { BranchGraph, DetailRows } from './task-branch'
import { Badge, Button, Collapsible, type CollapsibleToggleEvent, Textarea, Textfield, focusMe, valueOf } from './ui'
import './board.css'

/** The words of the board's empty list (src/engine/core/panel.ts ALL_CLEAR). */
const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/* ---------- Board: every task, grouped ---------- */

type Shown = { g: TaskTabGroup; xs: PanelTask[]; days: { day: PanelDoneDay; xs: PanelTask[] }[]; count: number }

export const matchesTaskFilter = (t: PanelTask, filter: string): boolean => {
  const f = filter.trim().toLowerCase()
  if (!f) return true
  return `${t.id} ${t.title} ${t.kind} ${t.role} ${t.reportResult ?? ''} ${(t.after ?? []).join(' ')} ${(t.blocks ?? []).join(' ')}`.toLowerCase().includes(f)
}

let backSeq = 0

/** T-2022: `from` is the tab the open task page came from (App keeps it): Back goes there with `onBack`, the list
 *  says it opened a page itself with `onList`. */
export function Board({ view, steps, focus, from, onSay, onTask, onOpenSession, onBack, onList }: { view: PanelView; steps: Steps; focus: Focus | null; from?: BackTo | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void; onBack?: (to: BackTo) => void; onList?: () => void }) {
  const [filter, setFilter] = useState('')
  // what the owner opened or closed (a group's key, or "done-<day>"), kept over new board views; unset keeps the default
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const toggled = (key: string, forced: boolean) => (e: CollapsibleToggleEvent) => {
    if (forced) return
    const next = Boolean(e.detail?.open)
    setOpened(o => (o[key] === next ? o : { ...o, [key]: next }))
  }
  // T-1882: the task whose page is open (it takes the list's place), and the row Back brings into view
  const [page, setPage] = useState<string | null>(focus?.id ?? null)
  const [back, setBack] = useState<Focus | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const listTop = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!focus) return
    setFilter('')
    setPage(focus.id)
    setBack(null)
    listTop.current = undefined
  }, [focus])
  const f = filter.trim().toLowerCase()
  const tasks = f ? view.tasks.filter(t => matchesTaskFilter(t, f)) : view.tasks
  // the row Back focuses wins over the task opened from elsewhere; only the latter forces its group open
  const rowFocus = back ?? focus
  const forcing = back ? null : focus
  // T-2036: the done groups are ids into view.tasks
  const byId = new Map(view.tasks.map(t => [t.id, t]))
  const ofIds = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? [])
  const pick = (g: TaskTabGroup): Shown => {
    const xs = (g.key === 'done' ? (view.doneToday ? ofIds(view.doneToday) : tasks.filter(t => t.status === 'done')) : tasks.filter(g.has)).filter(t => !f || matchesTaskFilter(t, f))
    // older days' done tasks sit inside the Done group, newest day first (view.doneDays comes in that order)
    const days = g.key === 'done' ? (view.doneDays ?? []).map(day => ({ day, xs: ofIds(day.ids).filter(t => !f || matchesTaskFilter(t, f)) })).filter(d => d.xs.length) : []
    return { g, xs, days, count: xs.length + days.reduce((n, d) => n + d.xs.length, 0) }
  }
  const shown = TASK_TAB_GROUPS.map(pick).filter(s => s.count)
  const tasksOf = (s: Shown): PanelTask[] => [...s.xs, ...s.days.flatMap(d => d.xs)]
  // the list's order under the filter, closed groups too: what [ and ] step through
  const order = shown.flatMap(tasksOf).map(t => t.id)
  const openPage = (id: string) => {
    if (!page) {
      listTop.current = list.current?.scrollTop
      onList?.()
    }
    setBack(null)
    setPage(id)
  }
  if (page) {
    const all = view.tasks
    const task = all.find(t => t.id === page)
    // T-2022: opened from another tab, Back goes back there, however many tasks were stepped through or linked to since
    const away = from && from.page !== 'board' && onBack ? from : null
    const goBack = () => {
      if (away) {
        setPage(null)
        return onBack!(away)
      }
      const s = shown.find(x => !x.g.plain && tasksOf(x).some(t => t.id === page))
      const day = s?.days.find(d => d.xs.some(t => t.id === page))
      // the row must be seen to take focus: open its group (and day) if they are closed; every other group stays as it was
      if (s && !f)
        setOpened(o => {
          const n = { ...o }
          if (!(o[s.g.key] ?? s.g.open)) n[s.g.key] = true
          if (day && !o[`done-${day.day.day}`]) n[`done-${day.day.day}`] = true
          return n
        })
      setPage(null)
      setBack({ id: page, seq: ++backSeq, ...(listTop.current !== undefined ? { top: listTop.current } : {}) })
    }
    // a task link on the page opens that task's page here, keeping the filter; one not on the board goes the usual way
    const onLink = (id: string) => (all.some(t => t.id === id) ? openPage(id) : onTask(id))
    return <TaskPage id={page} task={task} order={order} nav={view.pageNav} from={away?.page} tasks={view.tasks} lane={view.lanes.find(l => l.id === page)} stages={view.stages} news={view.news} steps={steps} onSay={onSay} onTask={onLink} onOpen={openPage} onBack={goBack} onOpenSession={onOpenSession} />
  }
  const row = (t: PanelTask) => <TaskRow key={t.id} task={t} focus={rowFocus} onOpen={openPage} />
  const group = (s: Shown): ReactNode => {
    const { g, xs, days, count } = s
    // T-2021: what runs is always in sight, as plain rows with no heading or fold
    if (g.plain)
      return (
        <ul key={g.key} className={`rows is-${g.key}`}>
          {xs.map(row)}
        </ul>
      )
    const hasFocus = !!forcing && tasksOf(s).some(t => t.id === forcing.id)
    const forced = !!f || hasFocus
    const open = forced || (opened[g.key] ?? g.open)
    return (
      <Collapsible key={hasFocus ? `${g.key}-focus-${forcing?.seq ?? 0}` : `${g.key}-${forced}`} heading={g.title} open={open} onVscCollapsibleToggle={toggled(g.key, forced)} className={`view is-${g.key}`}>
        <Badge slot="decorations" variant={g.key === 'needs' ? 'activity-bar-counter' : 'counter'}>
          {count}
        </Badge>
        {!!xs.length && <ul className="rows">{xs.map(row)}</ul>}
        {days.map(({ day, xs: dayXs }) => {
          const dayFocus = dayXs.some(t => t.id === forcing?.id)
          const dayKey = `done-${day.day}`
          const dayForced = !!f || dayFocus
          const dayOpen = dayForced || (opened[dayKey] ?? false)
          return (
            <Collapsible key={dayFocus ? `${dayKey}-focus-${forcing?.seq ?? 0}` : `${dayKey}-${dayForced}`} heading={day.label} open={dayOpen} onVscCollapsibleToggle={toggled(dayKey, dayForced)} className="view is-done-day">
              <Badge slot="decorations" variant="counter">
                {dayXs.length}
              </Badge>
              <ul className="rows">{dayXs.map(row)}</ul>
            </Collapsible>
          )
        })}
      </Collapsible>
    )
  }
  return (
    <div className="page board" ref={list}>
      <div className="toolbar">
        <Textfield type="search" aria-label="Filter tasks" placeholder="Filter by id, title, dependency, task type, role or result" value={filter} onInput={e => setFilter(valueOf(e))}>
          <span slot="content-before" className="codicon codicon-search" aria-hidden />
        </Textfield>
        <span className="dim">{f ? `${tasks.length} of ${view.tasks.length}` : tasks.length === 1 ? '1 task' : `${tasks.length} tasks`}</span>
      </div>
      {!tasks.length && <p className="empty">{f ? `No task matches “${filter}”.` : ALL_CLEAR.join(' ')}</p>}
      {shown.map(group)}
      {/* T-1908: the dependency graph of every task, whatever the filter; a node opens its task's page here */}
      <DependenciesPanel tasks={view.tasks} selectedTaskId={rowFocus?.id ?? null} onSelectTask={openPage} onOpenBoard={openPage} openLabel="Open task" />
    </div>
  )
}

const STATUS_ICON: Record<PanelTask['status'], string> = { backlog: 'archive', todo: 'circle-large-outline', doing: 'loading', paused: 'debug-pause', waiting: 'bell-dot', review: 'git-pull-request', failed: 'error', done: 'pass', dropped: 'circle-slash' }

type Drawn = { updateComplete?: Promise<unknown> }

/**
 * Brings a task's row into view and focuses it, once the page around it is drawn: a task opened from elsewhere (a
 * click on Now) scrolls to the middle; Back from a task's page (`top`, T-1882) puts the list's scroll back where it
 * was. React runs a click's effects at once, before the tabs show the Tasks panel and before a new folding group draws
 * its content (those web components update a moment later), and a hidden row can't scroll or take focus: so this
 * waits for them, then for the next frame. Gives back the cancel for the effect.
 */
export function showWhenDrawn(li: HTMLElement | null, top?: number): () => void {
  return afterDrawn(li, el => {
    const scroller = top === undefined ? null : el.closest('.page')
    if (scroller) {
      scroller.scrollTop = top!
      el.querySelector('button')?.focus({ preventScroll: true })
      return
    }
    el.scrollIntoView({ block: 'center' })
    el.querySelector('button')?.focus()
  })
}

function afterDrawn(el: HTMLElement | null, then: (el: HTMLElement) => void): () => void {
  let gone = false
  if (!el) return () => {}
  const around = [el.closest('vscode-tabs'), el.closest('vscode-collapsible')] as (Drawn | null)[]
  void Promise.all(around.map(x => x?.updateComplete)).then(() =>
    requestAnimationFrame(() => {
      if (!gone && el.isConnected) then(el)
    }),
  )
  return () => {
    gone = true
  }
}

/** One task in the list: a click (or Enter) opens its page (T-1882). */
export function TaskRow({ task, focus, onOpen }: { task: PanelTask; focus: Focus | null; onOpen: (id: string) => void }) {
  const focused = focus?.id === task.id
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!focused) return
    return showWhenDrawn(li.current, focus?.top)
  }, [focus])
  return (
    <li ref={li} className={`task is-${task.status}${task.needsYou ? ' needs' : ''}${focused ? ' focused' : ''}`}>
      <button type="button" className="row" title={`Open ${task.id}`} onClick={() => onOpen(task.id)}>
        <Icon name={STATUS_ICON[task.status]} />
        <span className="task-ref">{task.id}</span>
        <span className="title"><Linked text={task.title} /></span>
        {task.kind && <span className="tag">{task.kind}</span>}
        <span className="row-end">{task.word}</span>
        {task.rowState && <span className="row-end">{task.rowState}</span>}
      </button>
    </li>
  )
}

/** Keys typed into a box are the box's, not the page's. */
const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null
  return !!el && (/^(input|textarea|select|vscode-textarea|vscode-textfield)$/i.test(el.tagName ?? '') || !!el.isContentEditable)
}

/**
 * A task's page (T-1882): it takes the Tasks list's place, as Claude Code's task page does. The header: "‹ Tasks"
 * back to the list, then core's ‹ and › (view.pageNav, as Claude Code's "‹ 4 of 194 ›") on either side of where the
 * task sits in the list's order, for the one before and after it; then its id,
 * title and status, and the task's sections. Keys: [ and ] step, b or Escape go back. It reads the task from each new
 * board view, so it updates in place; a task gone from the board (archived) says so.
 */
/** T-1977: the task page's Copy: serve puts the task (core's taskCopyText, with its latest report) on the clipboard and answers the toast. */
const COPY_LABEL = 'Copy'
const askCopy = (id: string) => ask({ type: 'copy-task', task: id })

export function TaskPage({ id, task, order, nav, from = 'board', tasks, lane, stages, news, steps, onSay, onTask, onOpen, onBack, onOpenSession }: { id: string; task: PanelTask | undefined; order: readonly string[]; nav?: PanelPageNav; from?: BoardPage; tasks?: readonly PanelTask[]; lane?: PanelLane; stages?: PanelView['stages']; news?: readonly PanelNews[]; steps: Steps; onSay: Say; onTask: (id: string) => void; onOpen: (id: string) => void; onBack: () => void; onOpenSession?: (req: SessionRequest) => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => afterDrawn(root.current, el => el.contains(document.activeElement) || el.focus({ preventScroll: true })), [id])
  const at = order.indexOf(id)
  const prev = at > 0 ? order[at - 1] : undefined
  const next = at >= 0 && at < order.length - 1 ? order[at + 1] : undefined
  // T-2022: Back names where it goes in core's page-header words ("‹ Tasks", "‹ Chat")
  const backLabel = nav?.back?.[from] ?? '‹ Tasks'
  const backWord = backLabel.replace(/^‹\s*/, '')
  const keys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
    if (e.key === '[') prev && onOpen(prev)
    else if (e.key === ']') next && onOpen(next)
    else if (e.key === 'b' || e.key === 'Escape') onBack()
    else if (e.key === 'y' && task) askCopy(task.id).then(t => onSay(t), (err: Error) => onSay(err.message, true))
    else return
    e.preventDefault()
  }
  return (
    <div ref={root} className="page board task-page" data-task={id} tabIndex={-1} onKeyDown={keys}>
      <div className="item-head task-page-head">
        <button type="button" className="link" data-action="tasks-back" title={`Back to ${backWord} (b)`} onClick={onBack}>
          {backLabel}
        </button>
        <span className="gap" />
        {at >= 0 && nav && (
          <>
            <button type="button" className="icon-btn" data-action="task-prev" title="Previous task ([)" aria-label="Previous task" disabled={!prev} onClick={() => prev && onOpen(prev)}>
              {nav.prev}
            </button>
            <span className="dim">{nav.place.replace('{n}', String(at + 1)).replace('{of}', String(order.length))}</span>
            <button type="button" className="icon-btn" data-action="task-next" title="Next task (])" aria-label="Next task" disabled={!next} onClick={() => next && onOpen(next)}>
              {nav.next}
            </button>
          </>
        )}
      </div>
      {task ? (
        <>
          <h2 className={`task-page-title is-${task.status}${task.needsYou ? ' needs' : ''}`}>
            <span className="task-ref">{task.id}</span> <span className="title"><Linked text={task.title} onTask={onTask} /></span>
          </h2>
          <p className={`task-page-state is-${task.status}${task.needsYou ? ' needs' : ''}`}>
            {/* the owner: no spinner before "doing", only the status word as on Claude Code's task page */}
            {task.status !== 'doing' && (
              <>
                <Icon name={STATUS_ICON[task.status]} />{' '}
              </>
            )}
            {task.state?.length ? (
              // T-1945: core's state line (taskStateGroups), its groups apart as on Claude Code's task page
              task.state.map((g, i) => (
                <span key={i} className="state-group">
                  {g.map((s, j) => (
                    <span key={j} className={`dseg-${s.color}${s.bold ? ' is-bold' : ''}${s.italic ? ' is-italic' : ''}`}>
                      {s.text}
                    </span>
                  ))}
                </span>
              ))
            ) : (
              <>
                <b className="word">{task.word}</b>
                {task.kind && <span className="tag">{task.kind}</span>}
              </>
            )}
          </p>
          <TaskHeadActions key={`${task.id}-actions`} task={task} onSay={onSay} onTask={onTask} />
          <TaskBody key={task.id} task={task} tasks={tasks} lane={lane} stages={stages} news={news} steps={steps} onTask={onTask} onOpenSession={onOpenSession} />
        </>
      ) : (
        <p className="empty task-gone">
          <span className="task-ref">{id}</span> is no longer on the board (it was archived).{' '}
          <button type="button" className="link" onClick={onBack}>
            {`Back to ${backWord}`}
          </button>
        </p>
      )}
    </div>
  )
}

/**
 * T-1918: the task page's buttons, in its header under the title and state and before the first section, as on
 * Claude Code's task page: core's taskActions in core's order, each run of one group (main, task, danger, page) set
 * apart by a gap; then what the task asks (core's taskAsks: its question and answer buttons). A box an action or the
 * "Answer…" button opens (Drop's confirm, Reject's reason, the owner's own answer) shows right under the buttons.
 */
export function TaskHeadActions({ task, onSay, onTask }: { task: PanelTask; onSay: Say; onTask: (id: string) => void }) {
  const [box, setBox] = useState<PanelAction | null>(null)
  const [own, setOwn] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const done = (t: string) => (t && onSay(t), setBox(null), setOwn(false), setText(''))
  const send = (label: string, sent: Promise<string>) => {
    setSending(label)
    sent.then(done, (e: Error) => onSay(e.message, true)).finally(() => setSending(null))
  }
  const act = (a: PanelAction, words = '') => send(a.label, ask({ type: 'act', task: task.id, action: a.id, ...(words ? { text: words } : {}) }))
  const answer = (words: string) => send(words, ask({ type: 'answer', need: task.id, text: words }))
  const asks = task.asks
  const choices = asks?.choices ?? []
  // core's last choice, "Answer…", opens a box for the owner's own words; a plain question (no choices) is only that box
  const ownWords = !!asks && (!choices.length || own)
  const groups = task.actions.reduce<PanelAction[][]>((gs, a) => {
    const last = gs[gs.length - 1]
    if (last && (last[0]!.group ?? 'task') === (a.group ?? 'task')) last.push(a)
    else gs.push([a])
    return gs
  }, [])
  const busy = (label: string) => (sending === label ? { icon: 'loading', iconSpin: true } : {})
  // T-1977: Copy (Claude Code's y), last of the page group as core's taskActions has it; serve puts the text on the clipboard
  const copyIt = () => send(COPY_LABEL, askCopy(task.id))
  const copyButton = (
    <Button key="copy" data-act="copy" title="Copy the task as plain text, with its latest report (y)" secondary disabled={!!sending} onClick={copyIt} {...busy(COPY_LABEL)}>
      {COPY_LABEL}
    </Button>
  )
  const pageLast = (groups[groups.length - 1]?.[0]?.group ?? 'task') === 'page'
  return (
    <div className="task-page-actions">
      <div className="actions action-groups">
        {groups.map((g, i) => (
          <div key={g[0]!.id} className={`action-group is-${g[0]!.group ?? 'task'}`}>
            {g.map(a => (
              <Button key={a.id} data-act={a.id} secondary={!a.primary} disabled={!!sending} onClick={() => (a.ask ? (setOwn(false), setText(''), setBox(a)) : act(a))} {...busy(a.label)}>
                {a.label}
              </Button>
            ))}
            {pageLast && i === groups.length - 1 && copyButton}
          </div>
        ))}
        {!pageLast && <div className="action-group is-page">{copyButton}</div>}
      </div>
      {asks && (
        <div className="task-asks">
          <p className="task-ask">
            <Linked text={asks.text} onTask={onTask} />
          </p>
          {!!choices.length && (
            <div className="actions">
              {choices.map((c, i) => (
                <Button key={c} data-choice={c} secondary={i > 0} disabled={!!sending} onClick={() => (i === choices.length - 1 ? (setBox(null), setText(''), setOwn(true)) : answer(c))} {...busy(c)}>
                  {c}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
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
        ownWords && (
          <div className="need-box">
            <Textarea aria-label="Your answer" rows={2} placeholder="Your answer" value={text} ref={focusMe} onInput={e => setText(valueOf(e))} onKeyDown={e => e.key === 'Escape' && setOwn(false)} />
            <div className="actions">
              <Button disabled={!!sending || !text.trim()} onClick={() => text.trim() && answer(text.trim())}>
                Send
              </Button>
              {!!choices.length && (
                <Button secondary onClick={() => setOwn(false)}>
                  Cancel
                </Button>
              )}
            </div>
          </div>
        )
      )}
    </div>
  )
}

/** A task's sections, in the Claude Code task page's order (its buttons are in the page's header, TaskHeadActions). */
export function TaskBody({ task, tasks, lane, stages, news, steps, onTask, onOpenSession }: { task: PanelTask; tasks?: readonly PanelTask[]; lane?: PanelLane; stages?: PanelView['stages']; news?: readonly PanelNews[]; steps: Steps; onSay?: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  return (
    <div className="task-body">
      <DetailSection task={task} part="progress" title="Progress">
        <TaskStageStepper task={task} lane={lane} stages={stages} />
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
          <ReportFiles task={task.id} reports={task.reports} onTask={onTask} />
        </DetailSection>
      )}
      <DetailSection task={task} part="facts" title="Details">
        {!!task.rows?.length && <DetailRows rows={task.rows} onTask={onTask} />}
        <p className="facts">
          <WorkerReport result={task.reportResult} task={task} />
        </p>
      </DetailSection>
      {(task.branch || !!task.size?.length) && (
        <DetailSection task={task} part="branch" title={branchTitle(task)}>
          {task.branch ? (
            <BranchGraph branch={task.branch} />
          ) : (
            <p className="facts">
              <Size size={task.size!} />
            </p>
          )}
        </DetailSection>
      )}
      {task.changes && !task.changes.unread && (
        <DetailSection task={task} part="changes" title={task.changes.title}>
          <MergedChanges task={task} changes={task.changes} />
        </DetailSection>
      )}
      {task.changes?.unread && <MergedRead task={task.id} />}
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
    </div>
  )
}

/** The heading of the worker's summary: what the task's state makes it (the Claude Code task page's words). */
const workTitle = (t: PanelTask): string => (t.status === 'done' ? 'Done' : t.status === 'dropped' ? 'Dropped' : t.status === 'failed' ? 'Failed' : 'Work so far')

/** T-1953: asks serve once for a done task's merged files the view has none of yet (it sends the view again with them). */
function MergedRead({ task }: { task: string }) {
  useEffect(() => void ask({ type: 'merged-read', task }).catch(() => undefined), [task])
  return null
}

/**
 * T-1953: a done task's Changes, core's section: a button per file (its name, +added in green, -removed in red) that
 * opens the file's side-by-side diff in the editor, and All files for the editor's multi-file diff; one dim line when
 * git no longer has the task's commits. The web board (no editor) lists the files only.
 */
export function MergedChanges({ task, changes, web = webBoard }: { task: PanelTask; changes: NonNullable<PanelTask['changes']>; web?: boolean }) {
  const [problem, setProblem] = useState('')
  const open = (file?: string) => {
    setProblem('')
    ask({ type: 'diff-ref', task: task.id, ...(file ? { file } : {}) }).catch((e: Error) => setProblem(e.message))
  }
  if (changes.gone) return <p className="dim merged-gone">{changes.note}</p>
  const segs = (r: (typeof changes.rows)[number]) =>
    r.segs.map((s, j) => (
      <span key={j} className={`dseg-${s.color}${s.bold ? ' is-bold' : ''}`}>
        {s.text}
      </span>
    ))
  return (
    <div className="merged-changes">
      {changes.note && <p className="dim">{changes.note}</p>}
      <div className="merged-files">
        {changes.rows.map(r =>
          web ? (
            <div key={r.file} className="merged-file">
              {segs(r)}
            </div>
          ) : (
            <button key={r.file} type="button" className="merged-file" data-file={r.file} title={`Show ${r.file}'s diff`} onClick={() => open(r.file)}>
              {segs(r)}
            </button>
          ),
        )}
      </div>
      {!web && !!changes.rows.length && (
        <p className="merged-hint">
          <Button secondary onClick={() => open()}>
            All files
          </Button>{' '}
          <span className="dim">{changes.hint}</span>
        </p>
      )}
      {problem && <p className="empty">{problem}</p>}
    </div>
  )
}


/** T-1917: the Branch section's heading: core's title line (taskBranchTitle) and the change's size after it; with no
 *  branch facts (an older done task, facts not read yet) the plain heading, the size drawn below it as before. */
const branchTitle = (task: PanelTask) =>
  task.branch ? (
    <>
      <span className="branch-title">{task.branch.title}</span>
      {!!task.size?.length && <Size size={task.size} />}
    </>
  ) : (
    'Branch'
  )

/** One titled part of an open task: a real heading (screen readers can jump between them), a line above it, its content. */
function DetailSection({ task, part, title, className, children }: { task: PanelTask; part: string; title: ReactNode; className?: string; children: ReactNode }) {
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
 * T-1845: an investigation's saved reports, every try's: View shows the whole report here, read-only (and says so when
 * it can't be read); in an editor Open source opens the file. T-1976: Open formatted runs `/symcc-task T-n report N`,
 * the one engine path every client uses: it writes the formatted page and opens it in the browser; on the web board
 * the page is also opened in a new tab of this browser (the server serves it at /report-page).
 */
export function ReportFiles({ task, reports, onTask, web = webBoard }: { task: string; reports: { try: number; file: string }[]; onTask: (id: string) => void; web?: boolean }) {
  return (
    <div className="report-files">
      {reports.map(r => (
        <ReportFile key={r.file} task={task} report={r} onTask={onTask} web={web} />
      ))}
    </div>
  )
}

/** T-1976: the web board's address of a formatted report page the engine wrote (its full path, the reply's first line). */
export const reportPageHref = (file: string) => `/report-page?file=${encodeURIComponent(file)}`

export function ReportFile({ task, report, onTask, web }: { task: string; report: { try: number; file: string }; onTask: (id: string) => void; web: boolean }) {
  const [shown, setShown] = useState<{ text: string; ok: boolean } | null>(null)
  const [formatted, setFormatted] = useState<{ text: string; href?: string; ok: boolean } | null>(null)
  const view = () =>
    shown
      ? setShown(null)
      : ask({ type: 'read-file', path: report.file }).then(
          text => setShown({ text, ok: true }),
          (e: Error) => setShown({ text: e.message, ok: false }),
        )
  const openFormatted = () =>
    ask({ type: 'command', name: 'symcc-task', args: `${task} report ${report.try}` }).then(
      text => {
        const [first = '', ...rest] = (text ?? '').split('\n')
        const page = /\.html$/.test(first.trim()) ? first.trim() : ''
        if (!page) return setFormatted({ text: text || `${task} has no formatted report.`, ok: false })
        const href = web ? reportPageHref(page) : undefined
        if (href) window.open(href, '_blank', 'noopener')
        setFormatted({ text: rest.join(' ').trim() || page, href, ok: true })
      },
      (e: Error) => setFormatted({ text: e.message, ok: false }),
    )
  return (
    <div className="report-file" data-report-file={report.file}>
      <p className="dim">
        Try {report.try}: {report.file}{' '}
        <button type="button" className="link" aria-expanded={!!shown} onClick={view}>
          {shown ? 'Hide' : 'View'}
        </button>{' '}
        <button type="button" className="link" title={`Open try ${report.try}'s report as a formatted page`} onClick={openFormatted}>
          Open formatted
        </button>
        {!web && (
          <>
            {' '}
            <button type="button" className="link" title={`Open ${report.file}`} onClick={() => tell({ type: 'open-file', path: report.file })}>
              Open source
            </button>
          </>
        )}
      </p>
      {formatted && (
        <p className={formatted.ok ? 'dim' : 'empty'} role="status">
          {formatted.text}
          {formatted.href && (
            <>
              {' '}
              <a href={formatted.href} target="_blank" rel="noopener noreferrer">
                Open the formatted page
              </a>
            </>
          )}
        </p>
      )}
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
