import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ChatItem, PanelTodayRange, PanelView } from '../../protocol'
import { LEAD_AGENT } from '../../steps'
import type { Focus, Lead, Say, Steps } from './App'
import { LeadChat } from './chat'
import { IdleNote, Icon } from './parts'
import { latestStep, type SessionRequest } from './session'
import { DependenciesPanel } from './deps'
import { TaskStatusStrip } from './timeline'
import { Badge, Collapsible } from './ui'
import { Segs, segsText } from './now-segs'
import { TodayView } from './now-today'
import { BranchesView } from './now-branches'
import { NeedItem } from './now-needs'
import { LaneHeader, LaneRow, UpNextList } from './now-lanes'
import './now.css'

/* ---------- Now: the chat, and the work beside it ---------- */

const STACKED = '(max-width: 720px)'
const MIN_CHAT_WIDTH = 320
const MIN_WORK_WIDTH = 280
const DIVIDER_WIDTH = 8

/** Whether the page is narrow enough that the views stack above the chat (now.css's same media query). */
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
  clearedMs,
  busy,
  steps,
  lead,
  ready,
  focus,
  draft,
  onDraftChange,
  selectedTask,
  onSay,
  onTask,
  onOpenSession,
  onScouts,
  todayRange,
  onTodayRange,
}: {
  todayRange?: PanelTodayRange
  onTodayRange?: (range: PanelTodayRange) => void
  view: PanelView
  chat: ChatItem[]
  /** when /clear last emptied the chat (the chat leaves out older board news) */
  clearedMs?: number
  busy: boolean
  steps: Steps
  lead: Lead
  ready: boolean
  focus: Focus | null
  draft: string
  onDraftChange: (text: string) => void
  selectedTask: string | null
  onSelectTask: (id: string) => void
  /** the old inline task timeline's open state; the work pane no longer has one (a task click opens it on the board) */
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** opens the Scouts page (the Now line's scout part) */
  onScouts?: () => void
}) {
  const stacked = useStacked()
  const [workWidth, setWorkWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const nowRef = useRef<HTMLDivElement>(null)
  const viewsRef = useRef<HTMLElement>(null)
  const dragPointer = useRef<number | null>(null)
  const chatRef = useRef<HTMLElement>(null)
  // The owner's chosen width stays as chosen (null = the CSS default clamp); the panel's width only caps what is shown,
  // like the CSS's own `min(…, calc(100% - 328px))`, so a panel that narrows and widens again gives the chosen width back.
  const [, setPanelWidth] = useState(0)
  const maxWidthNow = () => Math.max(MIN_WORK_WIDTH, (nowRef.current?.getBoundingClientRect().width ?? 0) - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
  const shownWorkWidth = () => {
    if (workWidth !== null) return Math.min(workWidth, maxWidthNow())
    const containerWidth = nowRef.current?.getBoundingClientRect().width ?? 0
    return viewsRef.current?.getBoundingClientRect().width ?? Math.min(380, Math.max(MIN_WORK_WIDTH, containerWidth * 0.31))
  }
  const maxWorkWidth = maxWidthNow()
  const currentWorkWidth = shownWorkWidth()
  const resizeWork = (width: number) => {
    const availableWidth = nowRef.current?.getBoundingClientRect().width ?? 0
    if (stacked || availableWidth <= 0) return
    const maxWidth = Math.max(MIN_WORK_WIDTH, availableWidth - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
    setWorkWidth(Math.min(maxWidth, Math.max(MIN_WORK_WIDTH, width)))
  }
  useEffect(() => {
    const root = nowRef.current
    if (!root || stacked) return
    const observer = new ResizeObserver(() => setPanelWidth(root.getBoundingClientRect().width))
    observer.observe(root)
    return () => observer.disconnect()
  }, [stacked])
  return (
    <div className={`now${resizing ? ' is-resizing' : ''}`} ref={nowRef} style={workWidth === null ? undefined : { '--now-views-width': `${workWidth}px` } as CSSProperties}>
      <section className="now-chat" aria-label="The lead" ref={chatRef}>
        <TaskStatusStrip view={view} selectedTaskId={selectedTask} onSelectTask={onTask} />
        <LeadChat
          chat={chat}
          news={view.news}
          clearedMs={clearedMs}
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
            resizeWork(shownWorkWidth() + 16)
          } else if (event.key === 'ArrowRight') {
            event.preventDefault()
            resizeWork(shownWorkWidth() - 16)
          }
        }}
      />}
      <aside className="now-views" aria-label="The work" ref={viewsRef}>
        <WorkViews view={view} steps={steps} focus={focus} selectedTask={selectedTask} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} onScouts={onScouts} stacked={stacked} {...(todayRange ? { todayRange } : {})} {...(onTodayRange ? { onTodayRange } : {})} />
      </aside>
    </div>
  )
}

/** T-1793: the Now pane's last line, what its marks mean (Claude Code's liveLegend, without its ✧ agent mark). */
export const NOW_LEGEND = '⌀ = tokens · ⌕ = checker'

/**
 * T-1790: Claude Code's Live tab "Now:" line without the mode (the title bar's mode menu shows it): "Now: agents 1/3 busy
 * · ⌕ gaps-bot 4m · next: simplify in 40m". The scout part is a button to the Scouts page.
 */
export function NowLine({ now, onScouts }: { now?: PanelView['now']; onScouts?: () => void }) {
  if (!now) return null
  return (
    <p className="now-line">
      <span className="dim">Now: </span>
      <span>
        agents {now.busy}/{now.max} busy
      </span>
      {!!now.scouts.length && (
        <>
          <span className="dim"> · </span>
          <button type="button" className="now-line-scouts" title={`${segsText(now.scouts).trim()} (open Scouts)`} onClick={() => onScouts?.()}>
            <Segs segs={now.scouts} />
          </button>
        </>
      )}
    </p>
  )
}

/**
 * The work as folding views, like Claude Code's Live tab: what needs the owner (each opens to be decided in place,
 * `focus` among them opened and scrolled to), what runs with what its agent does now and, under it, what's next (or,
 * with nothing running, why), the branches, and the Today figures; then the task dependency graph and what just merged.
 * Paused and backlog tasks are on the board.
 * A click on a task opens it on the board (`onTask`). `stacked` (the views above the chat on a narrow page) folds the
 * views but Needs you to their headers and counts.
 */
export function WorkViews({
  view,
  steps,
  focus,
  selectedTask,
  onSay,
  onTask,
  onOpenSession,
  onScouts,
  stacked = false,
  todayRange,
  onTodayRange,
}: {
  view: PanelView
  steps: Steps
  focus: Focus | null
  selectedTask: string | null
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** opens the Scouts page (the Now line's scout part) */
  onScouts?: () => void
  stacked?: boolean
  /** T-1793: Today's chosen range, kept by App so it stays across tabs until a reload */
  todayRange?: PanelTodayRange
  onTodayRange?: (range: PanelTodayRange) => void
}) {
  const running = view.lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you')
  const merged = view.lanes.filter(l => l.doneMs !== undefined)
  return (
    <div className="views">
      <NowLine now={view.now} onScouts={onScouts} />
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
      <Collapsible heading="Running" open={!stacked} className="view">
        {!!view.counts.running && (
          <Badge slot="decorations" variant="counter">
            {view.counts.running}
          </Badge>
        )}
        {running.length ? (
          <div className="lanes-board">
            <LaneHeader stages={view.stages} columns={view.laneColumns} />
            <ul className="rows lanes-running">
              {running.map(l => (
                <LaneRow key={l.id} lane={l} step={l.agentId ? latestStep(steps[l.agentId]) : undefined} task={view.tasks.find(t => t.id === l.id)} stages={view.stages} columns={view.laneColumns} selected={selectedTask === l.id} onSay={onSay} onTask={onTask} />
              ))}
            </ul>
          </div>
        ) : (
          <IdleNote idle={view.idle} onTask={onTask} />
        )}
        {/* T-1792: what just merged, under the running lanes and dim, as the Live tab's Tasks section has it */}
        {!!merged.length && (
          <ul className="rows lanes-merged" aria-label="Just merged">
            {merged.map(l => (
              <LaneRow key={l.id} lane={l} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onTask} />
            ))}
          </ul>
        )}
        <UpNextList view={view} selectedTask={selectedTask} onTask={onTask} />
      </Collapsible>
      <BranchesView blocks={view.branches} stacked={stacked} onTask={onTask} />
      <TodayView today={view.today} stacked={stacked} {...(todayRange ? { range: todayRange } : {})} {...(onTodayRange ? { onRange: onTodayRange } : {})} />
      <DependenciesPanel tasks={view.tasks} selectedTaskId={selectedTask} onSelectTask={onTask} onOpenBoard={onTask} stacked={stacked} />
      {/* T-1793: what the marks mean, as the Live tab's last line (no ✧ here: Cursor draws no agent mark) */}
      <p className="dim now-legend">{NOW_LEGEND}</p>
    </div>
  )
}
