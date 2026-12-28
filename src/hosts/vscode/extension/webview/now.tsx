import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ChatItem, PanelTodayRange, PanelView } from '../../protocol'
import { LEAD_AGENT } from '../../steps'
import type { Focus, Lead, Say, Steps } from './App'
import { LeadChat } from './chat'
import { IdleNote } from './parts'
import { latestStep, type SessionRequest } from './session'
import { Badge, Collapsible } from './ui'
import { TodayView } from './now-today'
import { BranchesView } from './now-branches'
import { NeedItem } from './now-needs'
import { LaneHeader, LaneRow, UpNextList } from './now-lanes'
import './now.css'

/* ---------- Chat: the lead's chat, and the Now pane (or, T-2058, the panel's tabs) beside it ---------- */

/** Under this width the Now views fold above the chat */
const STACKED = '(max-width: 720px)'
/** T-2058: under this width App keeps one column with a Chat tab; above it the chat is the left column and the tabs the
 *  right one: the chat's 320px, the divider and the right column's 440px (MIN_SIDE_WIDTH) */
export const NARROW = '(max-width: 799px)'
/** T-1828's phone (the web board; the same query in styles.css, now.css and chat.css): T-2043's bottom tab bar, Chat and Now as two pages */
export const PHONE = '(max-width: 480px) and (pointer: coarse)'
const MIN_CHAT_WIDTH = 320
const MIN_WORK_WIDTH = 280
/** T-2058: the right column's least width, so the five tabs and their buttons fit (now.css's .now.split) */
const MIN_SIDE_WIDTH = 440
const DIVIDER_WIDTH = 8

/** Whether the page matches `query` (now.css's same media queries): STACKED, the views above the chat; PHONE, App's phone layout. */
export function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const q = matchMedia(query)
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
  nowWidth,
  onNowWidthChange,
  onSay,
  onTask,
  onOpenSession,
  onScouts,
  onMemory,
  todayRange,
  onTodayRange,
  only,
  side,
}: {
  /** T-2058: what the right column shows instead of the Now views (App's title, tabs and page); the chat stays on the left */
  side?: ReactNode
  /** T-2043: on a phone, Chat and Now are two tabs: only the chat, or only the Now views filling the page */
  only?: 'chat' | 'now'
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
  onSelectTask: (id: string) => void
  /** the old inline task timeline's open state; the work pane no longer has one (a task click opens it on the board) */
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
  /** T-2034: the Now pane's (T-2058: the right column's) width the owner chose, kept outside Now so a tab switch (which unmounts it) keeps it */
  nowWidth?: number | null
  onNowWidthChange?: (width: number | null) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** opens the Scouts page (the Now line's scout part) */
  onScouts?: () => void
  /** T-2084: opens the Memory page (the Now views' summary line) */
  onMemory?: () => void
}) {
  const stacked = useMedia(STACKED)
  const minWork = side ? MIN_SIDE_WIDTH : MIN_WORK_WIDTH
  const [workWidth, setWorkWidthState] = useState<number | null>(() => nowWidth ?? null)
  const setWorkWidth = (width: number | null) => {
    setWorkWidthState(width)
    onNowWidthChange?.(width)
  }
  const [resizing, setResizing] = useState(false)
  const nowRef = useRef<HTMLDivElement>(null)
  const viewsRef = useRef<HTMLElement>(null)
  const dragPointer = useRef<number | null>(null)
  const chatRef = useRef<HTMLElement>(null)
  // The owner's chosen width stays as chosen (null = the CSS default clamp); the panel's width only caps what is shown,
  // like the CSS's own `min(…, calc(100% - 328px))`, so a panel that narrows and widens again gives the chosen width back.
  const [, setPanelWidth] = useState(0)
  const maxWidthNow = () => Math.max(minWork, (nowRef.current?.getBoundingClientRect().width ?? 0) - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
  const shownWorkWidth = () => {
    if (workWidth !== null) return Math.min(workWidth, maxWidthNow())
    const containerWidth = nowRef.current?.getBoundingClientRect().width ?? 0
    return viewsRef.current?.getBoundingClientRect().width ?? Math.min(380, Math.max(minWork, containerWidth * 0.31))
  }
  const maxWorkWidth = maxWidthNow()
  const currentWorkWidth = shownWorkWidth()
  const resizeWork = (width: number) => {
    const availableWidth = nowRef.current?.getBoundingClientRect().width ?? 0
    if (stacked || availableWidth <= 0) return
    const maxWidth = Math.max(minWork, availableWidth - MIN_CHAT_WIDTH - DIVIDER_WIDTH)
    setWorkWidth(Math.min(maxWidth, Math.max(minWork, width)))
  }
  useEffect(() => {
    const root = nowRef.current
    if (!root || stacked) return
    const observer = new ResizeObserver(() => setPanelWidth(root.getBoundingClientRect().width))
    observer.observe(root)
    return () => observer.disconnect()
  }, [stacked])
  return (
    <div className={`now${side ? ' split' : ''}${resizing ? ' is-resizing' : ''}`} ref={nowRef} style={workWidth === null ? undefined : { '--now-views-width': `${workWidth}px` } as CSSProperties}>
      {only !== 'now' && (
      <section className="now-chat" aria-label="The lead" ref={chatRef}>
        <LeadChat
          chat={chat}
          news={view.news}
          asks={view.asks}
          clearedMs={clearedMs}
          lanes={view.lanes}
          band={view.band ?? []}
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
          scouts={view.scouts}
          {...(onScouts ? { onScout: () => onScouts() } : {})}
        />
      </section>
      )}
      {!stacked && !only && <div
        className="now-divider"
        role="separator"
        aria-label={side ? 'Resize the chat and the tabs' : 'Resize Now pane'}
        aria-orientation="vertical"
        aria-valuemin={minWork}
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
      {side ? (
        <section className="now-side" aria-label="symcc" ref={viewsRef}>
          {side}
        </section>
      ) : only !== 'chat' && (
      <aside className="now-views" aria-label="Now" ref={viewsRef}>
        <WorkViews view={view} steps={steps} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} onScouts={onScouts} onMemory={onMemory} stacked={stacked && !only} {...(todayRange ? { todayRange } : {})} {...(onTodayRange ? { onTodayRange } : {})} />
        {/* T-1793: what the marks mean (no ✧ here: Cursor draws no agent mark); T-2035: outside the scrolling views, on the pane's bottom edge */}
        <p className="dim now-legend">{NOW_LEGEND}</p>
      </aside>
      )}
    </div>
  )
}

/** T-1793: the Now pane's last line, what its marks mean (Claude Code's liveLegend, without its ✧ agent mark). */
export const NOW_LEGEND = '⌀ = tokens · ⌕ = checker'

/**
 * The work as folding views, like Claude Code's Live tab: what needs the owner (each opens to be decided in place,
 * `focus` among them opened and scrolled to), what runs with what its agent does now and, under it, what just merged
 * and what's next (or, with nothing running, why), the branches, and the Today figures. Paused and backlog tasks, and
 * the task dependency graph (T-1908), are on the Tasks tab.
 * A click on a task opens it on the board (`onTask`). `stacked` (the views above the chat on a narrow page) folds the
 * views but Needs you and Running (T-2095) to their headers and counts.
 */
export function WorkViews({
  view,
  steps,
  focus,
  onSay,
  onTask,
  onOpenSession,
  onScouts,
  onMemory,
  stacked = false,
  todayRange,
  onTodayRange,
}: {
  view: PanelView
  steps: Steps
  focus: Focus | null
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** opens the Scouts page (the Now line's scout part) */
  onScouts?: () => void
  /** T-2084: opens the Memory page (the summary line) */
  onMemory?: () => void
  stacked?: boolean
  /** T-1793: Today's chosen range, kept by App so it stays across tabs until a reload */
  todayRange?: PanelTodayRange
  onTodayRange?: (range: PanelTodayRange) => void
}) {
  const running = view.lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you')
  const merged = view.lanes.filter(l => l.doneMs !== undefined)
  return (
    <div className="views">
      {/* T-1931: Needs you shows only when something waits for the owner */}
      {!!view.needs.length && (
        <Collapsible heading="Needs you" open className="view is-needs">
          <Badge slot="decorations" variant="activity-bar-counter">
            {view.needs.length}
          </Badge>
          <ul className="rows">
            {view.needs.map((n, i) => (
              <NeedItem key={n.id} need={n} task={view.tasks.find(t => t.id === n.id)} first={i === 0} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
            ))}
          </ul>
        </Collapsible>
      )}
      <Collapsible heading="Running" open className="view">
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
                <LaneRow key={l.id} lane={l} step={l.agentId ? latestStep(steps[l.agentId]) : undefined} task={view.tasks.find(t => t.id === l.id)} stages={view.stages} columns={view.laneColumns} focus={focus} onSay={onSay} onTask={onTask} />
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
              <LaneRow key={l.id} lane={l} task={view.tasks.find(t => t.id === l.id)} focus={focus} onSay={onSay} onTask={onTask} />
            ))}
          </ul>
        )}
        <UpNextList view={view} onTask={onTask} />
      </Collapsible>
      <BranchesView blocks={view.branches} stacked={stacked} onTask={onTask} />
      <TodayView today={view.today} now={view.now} onScouts={onScouts} stacked={stacked} {...(todayRange ? { range: todayRange } : {})} {...(onTodayRange ? { onRange: onTodayRange } : {})} />
      {/* T-2084: lead rules and org-mem are on the Memory page; here only core's one summary line that opens it */}
      {view.memory && (
        <button type="button" className="memory-summary dim" title="Open the Memory page" onClick={() => onMemory?.()} style={{ display: 'block', background: 'none', border: 0, padding: '6px 20px', color: 'inherit', font: 'inherit', fontSize: 12, textAlign: 'left', cursor: 'pointer' }}>
          {view.memory.summary}
        </button>
      )}
    </div>
  )
}
