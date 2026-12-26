import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ChatItem, PanelTodayRange, PanelView } from '../../protocol'
import { LEAD_AGENT } from '../../steps'
import type { Focus, Lead, Say, Steps } from './App'
import { LeadChat } from './chat'
import { Icon, IdleNote } from './parts'
import { latestStep, type SessionRequest } from './session'
import { Badge, Collapsible } from './ui'
import { TodayView } from './now-today'
import { BranchesView } from './now-branches'
import { NeedItem } from './now-needs'
import { LaneHeader, LaneRow, UpNextList } from './now-lanes'
import './now.css'

/* ---------- Chat: the lead's chat, and the Now pane beside it ---------- */

const STACKED = '(max-width: 720px)'
/** T-2018: a phone (the web board, T-1828's query in now.css and chat.css): the chat fills the page, Now is a drawer */
const PHONE = '(max-width: 480px) and (pointer: coarse)'
const MIN_CHAT_WIDTH = 320
const MIN_WORK_WIDTH = 280
const DIVIDER_WIDTH = 8

/** Whether the page matches `query` (now.css's same media queries): STACKED, the views above the chat; PHONE, the drawer. */
function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const q = matchMedia(query)
    const change = () => setOn(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [])
  return on
}

/** T-2018: the phone bar's words, "Now · 1 needs you · 2 running · 3 up next" (only the parts that are not zero). */
export function nowSummary(view: PanelView): { needs: string; rest: string } {
  const needs = view.needs.length ? `${view.needs.length} needs you` : ''
  const parts = [view.counts.running ? `${view.counts.running} running` : '', view.counts.next ? `${view.counts.next} up next` : ''].filter(Boolean)
  return { needs, rest: parts.length || needs ? parts.join(' · ') : 'nothing running' }
}

/** T-2018: on a phone, the one line pinned above the chat stream that sums up Now and opens it as a drawer. */
export function NowBar({ view, open, onOpen }: { view: PanelView; open: boolean; onOpen: () => void }) {
  const { needs, rest } = nowSummary(view)
  return (
    <button type="button" className={`now-bar${needs ? ' has-needs' : ''}`} aria-expanded={open} aria-controls="now-drawer" onClick={onOpen} title="Open Now">
      <span className="now-bar-text">
        <span className="now-bar-name">Now</span>
        {needs && (
          <>
            {' · '}
            <span className="now-bar-needs">{needs}</span>
          </>
        )}
        {rest && ` · ${rest}`}
      </span>
      {!!view.needs.length && <span className="now-bar-badge" aria-hidden="true">{view.needs.length}</span>}
      <Icon name="layout-sidebar-right" />
    </button>
  )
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
  onSelectTask: (id: string) => void
  /** the old inline task timeline's open state; the work pane no longer has one (a task click opens it on the board) */
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
  /** T-2034: the Now pane's width the owner chose, kept outside Now so a tab switch (which unmounts it) keeps it */
  nowWidth?: number | null
  onNowWidthChange?: (width: number | null) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** opens the Scouts page (the Now line's scout part) */
  onScouts?: () => void
}) {
  const stacked = useMedia(STACKED)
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
  // T-2018: after the hooks above, so their order stays as before
  const phone = useMedia(PHONE)
  const [drawer, setDrawer] = useState(false)
  const drawerOpen = phone && drawer
  useEffect(() => {
    if (!drawerOpen) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [drawerOpen])
  // a need opened from the sidebar or a toast (`focus`) shows in the drawer, so it is not hidden behind the chat;
  // T-2022: Back's focus puts the chat back as it was, so the drawer stays shut
  useEffect(() => {
    if (phone && focus && !focus.back) setDrawer(true)
  }, [focus])
  const drawerTask = (id: string) => {
    setDrawer(false)
    onTask(id)
  }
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
        {phone && <NowBar view={view} open={drawerOpen} onOpen={() => setDrawer(true)} />}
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
      {!stacked && <div
        className="now-divider"
        role="separator"
        aria-label="Resize Now pane"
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
      {drawerOpen && <div className="now-scrim" aria-hidden="true" onClick={() => setDrawer(false)} />}
      <aside className={`now-views${drawerOpen ? ' is-open' : ''}`} aria-label="Now" ref={viewsRef} {...(phone ? { id: 'now-drawer' } : {})}>
        {phone && (
          <div className="now-drawer-head">
            <span className="now-drawer-title">Now</span>
            <button type="button" className="icon-btn" aria-label="Close Now" title="Close Now" onClick={() => setDrawer(false)}>
              <Icon name="close" />
            </button>
          </div>
        )}
        <WorkViews view={view} steps={steps} focus={focus} onSay={onSay} onTask={phone ? drawerTask : onTask} onOpenSession={onOpenSession} onScouts={onScouts} stacked={stacked && !phone} {...(todayRange ? { todayRange } : {})} {...(onTodayRange ? { onTodayRange } : {})} />
        {/* T-1793: what the marks mean (no ✧ here: Cursor draws no agent mark); T-2035: outside the scrolling views, on the pane's bottom edge */}
        <p className="dim now-legend">{NOW_LEGEND}</p>
      </aside>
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
 * views but Needs you to their headers and counts.
 */
export function WorkViews({
  view,
  steps,
  focus,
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
    </div>
  )
}
