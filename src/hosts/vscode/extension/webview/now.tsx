import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ChatItem, PanelAction, PanelActionId, PanelLane, PanelNeed, PanelStep, PanelTask, PanelView } from '../../protocol'
import { LEAD_AGENT } from '../../steps'
import type { Focus, Lead, Say, Steps } from './App'
import { ask } from './bridge'
import { LeadChat, ReportResultBadge } from './chat'
import { Icon, IdleNote, Linked, STATION_WORD, Size, ago, duration, tokensWord, useNow } from './parts'
import { latestStep, openSession, stepIcon, stepWords, taskSessionRequest, type SessionRequest } from './session'
import { DependenciesPanel } from './deps'
import { TaskStageStepper, TaskStatusStrip, TaskTimelinePanel } from './timeline'
import { Badge, Button, Collapsible, Textarea, Textfield, focusMe, valueOf } from './ui'

/* ---------- Now: the chat, and the work beside it ---------- */

const STACKED = '(max-width: 720px)'
const MIN_CHAT_WIDTH = 320
const MIN_WORK_WIDTH = 280
const DIVIDER_WIDTH = 8

/** Whether the page is narrow enough that the views stack above the chat (styles.css's same media query). */
function useStacked() {
  const [on, setOn] = useState(() => matchMedia(STACKED).matches)
  useEffect(() => {
    const q = matchMedia(STACKED)
    const change = () => setOn(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [])
  return on
}

export function Now({
  view,
  chat,
  busy,
  steps,
  lead,
  ready,
  focus,
  draft,
  onDraftChange,
  selectedTask,
  onSelectTask,
  timelineOpen,
  onTimelineOpenChange,
  onSay,
  onTask,
  onOpenSession,
}: {
  view: PanelView
  chat: ChatItem[]
  busy: boolean
  steps: Steps
  lead: Lead
  ready: boolean
  focus: Focus | null
  draft: string
  onDraftChange: (text: string) => void
  selectedTask: string | null
  onSelectTask: (id: string) => void
  timelineOpen: boolean | null
  onTimelineOpenChange: (open: boolean) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
}) {
  const stacked = useStacked()
  const [workWidth, setWorkWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const nowRef = useRef<HTMLDivElement>(null)
  const viewsRef = useRef<HTMLElement>(null)
  const dragPointer = useRef<number | null>(null)
  const chatRef = useRef<HTMLElement>(null)
  const containerWidth = nowRef.current?.getBoundingClientRect().width ?? 0
  const defaultWorkWidth = Math.min(380, Math.max(MIN_WORK_WIDTH, containerWidth * 0.31))
  const currentWorkWidth = workWidth ?? viewsRef.current?.getBoundingClientRect().width ?? defaultWorkWidth
  const maxWorkWidth = Math.max(MIN_WORK_WIDTH, containerWidth - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
  const resizeWork = (width: number) => {
    const availableWidth = nowRef.current?.getBoundingClientRect().width ?? 0
    if (stacked || availableWidth <= 0) return
    const maxWidth = Math.max(MIN_WORK_WIDTH, availableWidth - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
    setWorkWidth(Math.min(maxWidth, Math.max(MIN_WORK_WIDTH, width)))
  }
  useEffect(() => {
    const width = viewsRef.current?.getBoundingClientRect().width
    if (!stacked && width) setWorkWidth(width)
  }, [])
  useEffect(() => {
    const root = nowRef.current
    if (!root || stacked) return
    const observer = new ResizeObserver(() => {
      const maxWidth = Math.max(MIN_WORK_WIDTH, root.getBoundingClientRect().width - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
      setWorkWidth(width => width === null ? null : Math.min(width, maxWidth))
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [stacked])
  const jumpChat = useCallback((chatKey: string) => {
    const root = chatRef.current
    if (!root) return
    const target = Array.from(root.querySelectorAll<HTMLElement>('[data-chat-key]')).find(el => el.dataset.chatKey === chatKey)
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.remove('flash')
    void target.offsetWidth
    target.classList.add('flash')
  }, [])
  return (
    <div className={`now${resizing ? ' is-resizing' : ''}`} ref={nowRef} style={workWidth === null ? undefined : { '--now-views-width': `${workWidth}px` } as CSSProperties}>
      <section className="now-chat" aria-label="The lead" ref={chatRef}>
        <TaskStatusStrip view={view} selectedTaskId={selectedTask} onSelectTask={onSelectTask} />
        <LeadChat
          chat={chat}
          news={view.news}
          lanes={view.lanes}
          busy={busy}
          lead={steps[LEAD_AGENT] ?? []}
          ready={ready}
          settings={lead.settings}
          models={lead.models}
          slash={lead.slash}
          agents={lead.agents}
          draft={draft}
          onDraftChange={onDraftChange}
          onSay={onSay}
          onTask={onTask}
          onOpenSession={onOpenSession}
        />
      </section>
      {!stacked && <div
        className="now-divider"
        role="separator"
        aria-label="Resize work pane"
        aria-orientation="vertical"
        aria-valuemin={MIN_WORK_WIDTH}
        aria-valuemax={maxWorkWidth}
        aria-valuenow={currentWorkWidth}
        tabIndex={0}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.preventDefault()
          dragPointer.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId)
          setResizing(true)
        }}
        onPointerMove={event => {
          if (dragPointer.current !== event.pointerId) return
          const bounds = nowRef.current?.getBoundingClientRect()
          if (bounds) resizeWork(bounds.right - event.clientX - DIVIDER_WIDTH / 2)
        }}
        onPointerUp={event => {
          if (dragPointer.current !== event.pointerId) return
          dragPointer.current = null
          setResizing(false)
        }}
        onPointerCancel={event => {
          if (dragPointer.current !== event.pointerId) return
          dragPointer.current = null
          setResizing(false)
        }}
        onLostPointerCapture={() => {
          dragPointer.current = null
          setResizing(false)
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            const width = workWidth ?? viewsRef.current?.getBoundingClientRect().width ?? defaultWorkWidth
            resizeWork(width + 16)
          } else if (event.key === 'ArrowRight') {
            event.preventDefault()
            const width = workWidth ?? viewsRef.current?.getBoundingClientRect().width ?? defaultWorkWidth
            resizeWork(width - 16)
          }
        }}
      />}
      <aside className="now-views" aria-label="The work" ref={viewsRef}>
        <WorkViews
          view={view}
          chat={chat}
          steps={steps}
          focus={focus}
          selectedTask={selectedTask}
          onSelectTask={onSelectTask}
          timelineOpen={timelineOpen}
          onTimelineOpenChange={onTimelineOpenChange}
          onJumpChat={jumpChat}
          onSay={onSay}
          onTask={onTask}
          onOpenSession={onOpenSession}
          stacked={stacked}
        />
      </aside>
    </div>
  )
}

const NEXT_SHOWN = 8

/**
 * The work as folding views, like a side bar's: what needs the owner (each opens to be decided in place, `focus` among
 * them opened and scrolled to), an inline task timeline for the selected/active task, what runs with what its agent
 * does now, paused tasks (with inline resume), what's next, and the task dependency graph; merged and backlog sit
 * folded below. `stacked` (the views above the chat on a narrow page) folds Running, Paused, Up next and Dependencies
 * to their headers and counts.
 */
export function WorkViews({
  view,
  chat,
  steps,
  focus,
  selectedTask,
  onSelectTask,
  timelineOpen,
  onTimelineOpenChange,
  onJumpChat,
  onSay,
  onTask,
  onOpenSession,
  stacked = false,
}: {
  view: PanelView
  chat: ChatItem[]
  steps: Steps
  focus: Focus | null
  selectedTask: string | null
  onSelectTask: (id: string) => void
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
  onJumpChat: (chatKey: string) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  stacked?: boolean
}) {
  const running = view.lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you')
  const paused = view.tasks.filter(t => t.status === 'paused')
  const merged = view.lanes.filter(l => l.doneMs !== undefined)
  const next = view.next.slice(0, NEXT_SHOWN)
  const backlog = view.tasks.filter(t => t.status === 'backlog')
  return (
    <div className="views">
      <Collapsible heading="Needs you" open className="view is-needs">
        {!!view.needs.length && (
          <Badge slot="decorations" variant="activity-bar-counter">
            {view.needs.length}
          </Badge>
        )}
        {view.needs.length ? (
          <ul className="rows">
            {view.needs.map((n, i) => (
              <NeedItem key={n.id} need={n} task={view.tasks.find(t => t.id === n.id)} first={i === 0} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
            ))}
          </ul>
        ) : (
          <p className="empty">
            <Icon name="pass" /> Nothing needs you.
          </p>
        )}
      </Collapsible>
      <TaskTimelinePanel
        view={view}
        chat={chat}
        steps={steps}
        selectedTaskId={selectedTask}
        onSelectTask={onSelectTask}
        onOpenBoard={onTask}
        onOpenSession={onOpenSession}
        onJumpChat={onJumpChat}
        stacked={stacked}
        timelineOpen={timelineOpen}
        onTimelineOpenChange={onTimelineOpenChange}
      />
      <Collapsible heading="Running" open={!stacked} className="view">
        {!!view.counts.running && (
          <Badge slot="decorations" variant="counter">
            {view.counts.running}
          </Badge>
        )}
        {running.length ? (
          <ul className="rows">
            {running.map(l => (
              <LaneRow key={l.id} lane={l} step={l.agentId ? latestStep(steps[l.agentId]) : undefined} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        ) : (
          <IdleNote idle={view.idle} onTask={onSelectTask} />
        )}
      </Collapsible>
      <Collapsible heading="Paused" open={!stacked && paused.length > 0} className="view is-paused">
        {!!paused.length && (
          <Badge slot="decorations" variant="counter">
            {paused.length}
          </Badge>
        )}
        {paused.length ? (
          <ul className="rows">
            {paused.map(t => (
              <PausedRow key={t.id} task={t} selected={selectedTask === t.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        ) : (
          <p className="empty">No paused tasks.</p>
        )}
      </Collapsible>
      <Collapsible heading="Up next" open={!stacked} className="view">
        {!!view.counts.next && (
          <Badge slot="decorations" variant="counter">
            {view.counts.next}
          </Badge>
        )}
        {next.length ? (
          <ul className="rows">
            {next.map(t => (
              <li key={t.id}>
                <button type="button" className={`row${selectedTask === t.id ? ' selected' : ''}`} onClick={() => onSelectTask(t.id)} title={`${t.id} ${t.title}`}>
                  <Icon name="circle-large-outline" />
                  <span className="id">{t.id}</span>
                  <span className="title">{t.title}</span>
                </button>
              </li>
            ))}
            {view.next.length > next.length && (
              <li>
                <button type="button" className="row more" onClick={() => onTask(view.next[next.length]!.id)}>
                  and {view.next.length - next.length} more on the board
                </button>
              </li>
            )}
          </ul>
        ) : (
          <p className="empty">Nothing waits to start.</p>
        )}
      </Collapsible>
      <DependenciesPanel tasks={view.tasks} selectedTaskId={selectedTask} onSelectTask={onSelectTask} onOpenBoard={onTask} stacked={stacked} />
      {!!merged.length && (
        <Collapsible heading="Just merged" className="view">
          <Badge slot="decorations" variant="counter">
            {merged.length}
          </Badge>
          <ul className="rows">
            {merged.map(l => (
              <LaneRow key={l.id} lane={l} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        </Collapsible>
      )}
      {!!view.counts.backlog && (
        <Collapsible heading="Backlog" className="view">
          <Badge slot="decorations" variant="counter">
            {view.counts.backlog}
          </Badge>
          <ul className="rows">
            {backlog.slice(0, NEXT_SHOWN).map(t => (
              <li key={t.id}>
                <button type="button" className={`row${selectedTask === t.id ? ' selected' : ''}`} onClick={() => onSelectTask(t.id)} title={`${t.id} ${t.title}`}>
                  <Icon name="archive" />
                  <span className="id">{t.id}</span>
                  <span className="title">{t.title}</span>
                  {t.kind && <span className="row-end">{t.kind}</span>}
                </button>
              </li>
            ))}
            {backlog.length > NEXT_SHOWN && <li className="empty">and {backlog.length - NEXT_SHOWN} more on the board</li>}
            {!backlog.length && <li className="empty">They show on the board.</li>}
          </ul>
        </Collapsible>
      )}
    </div>
  )
}

/** A paused task row in Now's Paused section: clicking selects it, and a Resume icon button restarts it in place. */
export function PausedRow({ task, selected = false, onSay, onTask }: { task: PanelTask; selected?: boolean; onSay: Say; onTask: (id: string) => void }) {
  const [sending, setSending] = useState(false)
  const resume = task.actions.find(a => a.id === 'resume')
  const doResume = () => {
    if (!resume || sending) return
    setSending(true)
    ask({ type: 'act', task: task.id, action: 'resume' })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(false))
  }
  return (
    <li className={`paused-item${selected ? ' selected' : ''}`}>
      <div className="row-line">
        <button type="button" className={`row${selected ? ' selected' : ''}`} aria-pressed={selected} onClick={() => onTask(task.id)} title={`${task.id} ${task.title}`}>
          <Icon name="debug-pause" />
          <span className="id">{task.id}</span>
          <span className="title">{task.title}</span>
        </button>
        {resume && (
          <span className="row-actions">
            <button type="button" className="icon-btn" title={`Resume ${task.id}`} aria-label={`Resume ${task.id}`} disabled={sending} onClick={doResume}>
              <Icon name={sending ? 'loading' : 'debug-continue'} />
            </button>
          </span>
        )}
      </div>
    </li>
  )
}

export const NEED_ICON: Record<PanelNeed['kind'], string> = { question: 'comment-discussion', asks: 'question', files: 'file-add', time: 'watch', review: 'git-pull-request', answer: 'book', failed: 'error' }

/** One thing that needs the owner: a row that opens to decide it in place (the first one opens by itself, and so does the one in `focus`). */
export function NeedItem({ need, task, first = false, focus, onSay, onTask, onOpenSession }: { need: PanelNeed; task?: PanelTask; first?: boolean; focus?: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const now = useNow(30_000)
  const [open, setOpen] = useState(first || focus?.id === need.id)
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focus?.id !== need.id) return
    setOpen(true)
    li.current?.scrollIntoView({ block: 'nearest' })
    li.current?.querySelector('button')?.focus()
  }, [focus])
  return (
    <li ref={li} className={`need is-${need.kind}${open ? ' open' : ''}`}>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)} title={need.reportResult ? `${need.title} (Worker reported: ${need.reportResult})` : need.title}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={NEED_ICON[need.kind]} />
        <span className="title">{need.title}</span>
        <ReportResultBadge result={need.reportResult} compact />
        <span className="row-end">
          {need.id}
          {need.sinceMs !== undefined && ` · ${ago(need.sinceMs, now)}`}
        </span>
      </button>
      {open && <NeedBody need={need} task={task} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />}
    </li>
  )
}

export function NeedBody({ need, task: of, onSay, onTask, onOpenSession }: { need: PanelNeed; task?: PanelTask; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const [box, setBox] = useState<{ action?: PanelAction; hint: string } | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const [nudge, setNudge] = useState(false)

  const run = (label: string, p: Promise<string>) => {
    setSending(label)
    p.then(
      t => (t && onSay(t), setBox(null), setText('')),
      (e: Error) => onSay(e.message, true),
    ).finally(() => setSending(null))
  }
  const answer = (words: string) => run(words, ask({ type: 'answer', need: need.id, text: words }))
  const act = (a: PanelAction, words = '') => run(a.label, ask({ type: 'act', task: need.id, action: a.id, ...(words ? { text: words } : {}) }))
  const press = (a: PanelAction) => (a.ask ? setBox({ action: a, hint: a.ask }) : act(a))
  const submit = () => {
    const words = text.trim()
    if (box?.action) return box.action.id === 'drop' || words ? act(box.action, words) : undefined
    if (words) answer(words)
    else setNudge(true)
  }
  const choices = need.choices.filter(c => c !== 'Answer…')
  const ownAnswer = need.choices.includes('Answer…') || (!need.choices.length && !need.actions.length)
  const isTask = /^T-\d+$/.test(need.id)
  const spin = (label: string) => (sending === label ? { icon: 'loading', iconSpin: true } : {})

  return (
    <div className="need-body" aria-busy={!!sending}>
      <p className="meta">
        {isTask ? (
          <button type="button" className="task-ref" onClick={() => onTask(need.id)}>
            {need.id}
          </button>
        ) : (
          <span className="id">{need.id}</span>
        )}
        <span>{need.meta.replace(`${need.id} · `, '')}</span>
        <ReportResultBadge result={need.reportResult} />
        {of?.sessions[0] && (
          <button
            type="button"
            className="link"
            onClick={() => (onOpenSession ? onOpenSession(taskSessionRequest(of, of.sessions[0]!)) : openSession(of, of.sessions[0]!))}
          >
            What the agent did
          </button>
        )}
      </p>
      {need.text && (
        <p className={`need-text${need.kind === 'failed' ? ' bad' : ''}`}>
          <Linked text={need.text} onTask={onTask} />
        </p>
      )}
      {need.files && need.files.length > 1 && (
        <ul className="files">
          {need.files.slice(0, 3).map(f => (
            <li key={f.file}>
              <span className="file">{f.file}</span>
              <span className="add">+{f.added}</span>
              <span className="del">−{f.removed}</span>
            </li>
          ))}
          {need.files.length > 3 && <li className="dim">and {need.files.length - 3} more</li>}
        </ul>
      )}
      {box ? (
        <div className="need-box">
          <Textarea aria-label={box.hint} rows={2} placeholder={box.hint} value={text} ref={focusMe} onInput={e => setText(valueOf(e))} onKeyDown={e => (e.key === 'Escape' ? setBox(null) : e.key === 'Enter' && (e.metaKey || e.ctrlKey) && submit())} />
          <div className="actions">
            <Button disabled={!!sending || (!text.trim() && box.action?.id !== 'drop')} onClick={submit} {...(sending ? { icon: 'loading', iconSpin: true } : {})}>
              {box.action ? box.action.label.replace('…', '') : 'Send answer'}
            </Button>
            <Button secondary onClick={() => setBox(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        (!!choices.length || !!need.actions.length) && (
          <div className="actions">
            {need.actions.map(a => (
              <Button key={a.id} secondary={!a.primary} disabled={!!sending} onClick={() => press(a)} {...spin(a.label)}>
                {a.label}
              </Button>
            ))}
            {choices.map(c => (
              <Button key={c} secondary disabled={!!sending} onClick={() => answer(c)} {...spin(c)}>
                {c}
              </Button>
            ))}
          </div>
        )
      )}
      {ownAnswer && !box && (
        <div className="field-row">
          <Textfield
            aria-label="Your answer"
            invalid={nudge}
            placeholder={nudge ? 'Type your answer here first' : choices.length ? 'Or write your own answer' : 'Write your answer'}
            value={text}
            disabled={!!sending}
            onInput={e => (setText(valueOf(e)), setNudge(false))}
            onKeyDown={e => e.key === 'Enter' && submit()}
          />
          <Button disabled={!!sending} onClick={submit} {...(sending && !choices.includes(sending) ? { icon: 'loading', iconSpin: true } : {})}>
            Answer
          </Button>
        </div>
      )}
    </div>
  )
}

export const LANE_ICON: Partial<Record<string, string>> = { queue: 'clock', tests: 'beaker', you: 'bell-dot' }

/**
 * A running or just merged task as one row: where it is and for how long, and under it what its agent does now. A
 * running one always shows the board's own Pause and Drop (the engine stops its worker either way); Drop asks first.
 */
export function LaneRow({ lane, step, task, selected = false, onSay, onTask }: { lane: PanelLane; step?: PanelStep; task?: PanelTask; selected?: boolean; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(1000)
  const [confirm, setConfirm] = useState(false)
  const [why, setWhy] = useState('')
  const [sending, setSending] = useState<PanelActionId | null>(null)
  const station = lane.stations[lane.at]
  const done = lane.doneMs !== undefined
  const what = done ? (ago(lane.doneMs, now) === 'now' ? 'just now' : `${ago(lane.doneMs, now)} ago`) : station === 'you' ? 'waits for you' : `${STATION_WORD[station!]}${lane.sinceMs !== undefined ? ` ${duration(now - lane.sinceMs)}` : ''}`
  const facts = [lane.tries > 1 ? `try ${lane.tryNo} of ${lane.tries}` : '', lane.tokens ? `${tokensWord(lane.tokens)} tokens` : ''].filter(Boolean).join(' · ')
  const pause = done ? undefined : task?.actions.find(a => a.id === 'pause')
  const drop = done ? undefined : task?.actions.find(a => a.id === 'drop')
  const act = (a: PanelAction, words = '') => {
    setSending(a.id)
    ask({ type: 'act', task: lane.id, action: a.id, ...(words ? { text: words } : {}) })
      .then(t => (t && onSay(t), setConfirm(false), setWhy('')), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(null))
  }
  return (
    <li className={`lane${done ? ' merged' : ''}${selected ? ' selected' : ''}`}>
      <div className="row-line">
        <button type="button" className="row" aria-pressed={selected} onClick={() => onTask(lane.id)} title={`${lane.id} ${lane.title}${facts ? ` · ${facts}` : ''}${lane.reportResult ? ` · Worker reported: ${lane.reportResult}` : ''}`}>
          <Icon name={done ? 'git-merge' : lane.agent ? 'loading' : (LANE_ICON[station!] ?? 'circle-large-outline')} />
          <span className="id">{lane.id}</span>
          <span className="title">{lane.title}</span>
          <ReportResultBadge result={lane.reportResult} compact />
          <span className="row-end">{what}</span>
        </button>
        {(pause || drop) && (
          <span className="row-actions">
            {pause && (
              <button type="button" className="icon-btn" title={`Pause ${lane.id}: its worker stops, and Resume starts it again`} aria-label={`Pause ${lane.id}`} disabled={!!sending} onClick={() => act(pause)}>
                <Icon name={sending === 'pause' ? 'loading' : 'debug-pause'} />
              </button>
            )}
            {drop && (
              <button type="button" className="icon-btn" title={`Stop ${lane.id} and drop it`} aria-label={`Stop and drop ${lane.id}`} aria-expanded={confirm} disabled={!!sending} onClick={() => setConfirm(c => !c)}>
                <Icon name="debug-stop" />
              </button>
            )}
          </span>
        )}
      </div>
      {!done && task && (
        <div className="lane-stepper">
          <TaskStageStepper task={task} lane={lane} compact />
        </div>
      )}
      {step && !done && (
        <p className="row-sub" title={stepWords(step)}>
          <Icon name={stepIcon(step)} />
          <span>{stepWords(step)}</span>
        </p>
      )}
      {confirm && drop && (
        <div className="row-confirm">
          <p>
            Stop {lane.id} and drop it? Its worker stops now and the task leaves the board.
          </p>
          <Textfield aria-label={drop.ask ?? 'Why (optional)'} placeholder={drop.ask ?? 'Why (optional)'} value={why} ref={focusMe} onInput={e => setWhy(valueOf(e))} onKeyDown={e => (e.key === 'Enter' ? act(drop, why.trim()) : e.key === 'Escape' && setConfirm(false))} />
          <div className="actions">
            <Button disabled={!!sending} onClick={() => act(drop, why.trim())} {...(sending === 'drop' ? { icon: 'loading', iconSpin: true } : {})}>
              Drop it
            </Button>
            <Button secondary onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {done && lane.size && (
        <p className="row-sub">
          <Size size={lane.size} />
          {facts && <span className="dim"> · {facts}</span>}
        </p>
      )}
    </li>
  )
}
