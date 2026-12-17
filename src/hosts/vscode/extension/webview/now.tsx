import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ChatItem, PanelAction, PanelActionId, PanelBranchRow, PanelBranches, PanelLane, PanelNeed, PanelSeg, PanelStep, PanelTask, PanelToday, PanelTodayChart, PanelTodayRange, PanelTodayShare, PanelView } from '../../protocol'
import { LEAD_AGENT } from '../../steps'
import type { Focus, Lead, Say, Steps } from './App'
import { ask } from './bridge'
import { LeadChat, WorkerReport } from './chat'
import { Icon, IdleNote, Linked, STATION_WORD, Size, ago, duration, tokensWord, useNow } from './parts'
import { latestStep, openSession, stepIcon, stepWords, taskSessionRequest, type SessionRequest } from './session'
import { DependenciesPanel } from './deps'
import { TaskStageStepper, TaskStatusStrip } from './timeline'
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

/** T-1770: at most this many Next up tasks under the running ones; the rest are "+N more". */
const NEXT_SHOWN = 3

/** T-1793: the Now pane's last line, what its marks mean (Claude Code's liveLegend, without its ✧ agent mark). */
export const NOW_LEGEND = '⌀ = tokens · ⌕ = checker'

/**
 * T-1770: the Running view's Next up, under all the running tasks, like the Live tab's next up: the tasks free to start
 * and the stuck ones ("waits T-3, failed"), in start order, at most NEXT_SHOWN, then "+N more" for the other todo tasks.
 */
export function UpNextList({ view, selectedTask, onTask }: { view: PanelView; selectedTask: string | null; onTask: (id: string) => void }) {
  const up = view.upNext ?? { tasks: view.next.map(t => ({ id: t.id, title: t.title })), more: 0 }
  if (!up.tasks.length && !up.more) return null
  const shown = up.tasks.slice(0, NEXT_SHOWN)
  const more = up.tasks.length - shown.length + up.more
  const firstHidden = up.tasks[shown.length]?.id ?? up.firstMore
  return (
    <div className="up-next">
      <p className="row-sub dim" style={{ padding: '4px 12px 2px 16px', margin: 0, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        Up next
      </p>
      <ul className="rows" aria-label="Up next">
        {shown.map(t => (
          <li key={t.id}>
            <button type="button" className={`row${selectedTask === t.id ? ' selected' : ''}`} onClick={() => onTask(t.id)} title={t.stuck ? `${t.id} ${t.title} (${t.stuck})` : `${t.id} ${t.title}`}>
              <Icon name="circle-large-outline" />
              <span className="id">{t.id}</span>
              <span className="title">{t.title}</span>
              {t.stuck && <span className="row-end stuck" style={{ color: 'var(--warn)' }}>({t.stuck})</span>}
            </button>
          </li>
        ))}
        {more > 0 && (
          <li>
            {firstHidden ? (
              <button type="button" className="row more dim" onClick={() => onTask(firstHidden)}>
                +{more} more
              </button>
            ) : (
              <span className="empty">+{more} more</span>
            )}
          </li>
        )}
      </ul>
    </div>
  )
}

/** The colour of each Live tone the work pane marks (src/engine/core/live-seg.ts LiveTone); the rest keep the text's. */
/** T-1786: who spent the tokens, in the Tokens row's text and its stacked bar (Claude Code's LIVE_TONE hues). */
const WHO_COLOR: Record<string, string> = { lead: 'var(--good)', workers: 'var(--vscode-charts-blue, #3794ff)', checkers: 'var(--vscode-charts-purple, #b180d7)', scouts: 'var(--vscode-charts-yellow, #cca700)' }

const TONE_COLOR: Partial<Record<string, string>> = { passed: 'var(--good)', failed: 'var(--bad)', warning: 'var(--warn)', paused: 'var(--warn)', dim: 'var(--dim)', future: 'var(--dim)', wait: 'var(--dim)', run: 'var(--run)', now: 'var(--run)', current: 'var(--ask)', bar: 'var(--ask)', ...WHO_COLOR }

/** Live pieces in their tones; a task id is an `id` span, like the rows'. */
export function Segs({ segs }: { segs: readonly PanelSeg[] }) {
  return (
    <>
      {segs.map((s, i) => (
        <span key={i} className={s.tone === 'id' ? 'id' : undefined} style={TONE_COLOR[s.tone] ? { color: TONE_COLOR[s.tone] } : undefined}>
          {s.text}
        </span>
      ))}
    </>
  )
}

const segsText = (segs: readonly PanelSeg[]) => segs.map(s => s.text).join('')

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

/** The joint a task row hangs from main by: a tee (├) for every row but the last, a corner (╰) for the last. */
const branchJoints = (rows: readonly PanelBranchRow[]) => {
  const last = rows.reduce((at, r, i) => (r.kind === 'more' ? at : i), -1)
  return rows.map((r, i) => (r.kind === 'more' ? undefined : i === last ? 'corner' : 'tee'))
}

/**
 * Claude Code's Branches section (core's liveBranchBlocks), drawn as a graph: per repo its main line (the branch tasks
 * merge into as a line of commit dots, then its newest commit and age), then a row per task branch hanging off the
 * line's end by a tee or a corner and a hollow dot; a task's row opens it on the board. None when git shows no branch.
 */
export function BranchesView({ blocks, stacked = false, onTask }: { blocks?: readonly PanelBranches[]; stacked?: boolean; onTask: (id: string) => void }) {
  if (!blocks?.length) return null
  const open = blocks.reduce((n, b) => n + b.rows.filter(r => r.kind === 'branch').length, 0)
  return (
    <Collapsible heading="Branches" open={!stacked} className="view is-branches">
      {!!open && (
        <Badge slot="decorations" variant="counter">
          {open}
        </Badge>
      )}
      {blocks.map((b, bi) => {
        const joints = branchJoints(b.rows)
        return (
          <ul key={bi} className="rows branch-graph" aria-label={`Branches merging into ${b.name}`} style={{ '--branch-name': `${[...b.name].length}ch` } as CSSProperties}>
            {b.repo && (
              <li className="row-sub branch-repo" style={{ paddingLeft: 16 }}>
                <Segs segs={b.repo} />
              </li>
            )}
            <li className="branch-main" title={b.right ? `${b.name} · ${b.right}` : b.name}>
              <span className="branch-name">{b.name}</span>
              <span className="branch-line" aria-hidden="true">
                {/* the real recent commits (core shows at most 7, as Claude Code's line); a narrow panel clips the oldest */}
                {Array.from({ length: b.commits }, (_, i) => (
                  <span key={i} className="branch-commit" />
                ))}
              </span>
              {b.right && <span className="branch-right row-end">{b.right}</span>}
            </li>
            {b.rows.map((r, ri) =>
              r.id ? (
                <li key={r.id} className={`branch is-${r.kind} is-${joints[ri]}`} data-joint={joints[ri]}>
                  <button type="button" className="row branch-row" onClick={() => onTask(r.id!)} title={`${segsText(r.segs)} · open on the Tasks tab`}>
                    <span className="branch-cell">
                      <span className={`branch-joint is-${joints[ri]}`} aria-hidden="true" />
                      <span className="branch-dot" aria-hidden="true" />
                      <span className="title">
                        <Segs segs={r.segs} />
                      </span>
                    </span>
                  </button>
                </li>
              ) : (
                <li key={`more-${ri}`} className="empty branch-more">
                  {segsText(r.segs)}
                </li>
              ),
            )}
          </ul>
        )
      })}
    </Collapsible>
  )
}

/**
 * T-1786: the Tokens row's stacked bar: one part per who (lead, workers, checkers, scouts), as wide as its share of the
 * tokens, in the who's color, its share on hover. Drawn above the row's text, which keeps the shares in words.
 */
export function ShareBar({ bar }: { bar: readonly PanelTodayShare[] }) {
  const all = bar.reduce((s, x) => s + x.tokens, 0)
  if (!(all > 0)) return null
  const parts = bar.filter(x => x.tokens > 0)
  return (
    <div className="today-share" role="img" aria-label={parts.map(x => `${x.who} ${x.share}`).join(', ')} style={{ display: 'flex', height: 6, maxWidth: 360, margin: '4px 0 2px', borderRadius: 2, overflow: 'hidden' }}>
      {parts.map(x => {
        const pct = Math.round((x.tokens / all) * 1000) / 10
        return <div key={x.who} data-who={x.who} data-pct={pct} title={`${x.who} ${x.share}`} style={{ width: `${pct}%`, flex: 'none', background: WHO_COLOR[x.who] ?? 'var(--dim)' }} />
      })}
    </div>
  )
}

/** T-1769: the tick labels under the Hours chart. */
const HOUR_TICKS = ['00', '06', '12', '18', '24']

/**
 * T-1769: the Hours row as a real bar chart: 24 bars (00 to 23) flexing to the panel's width, each as tall as its share of
 * the busiest hour (a past hour with none a thin floor, an hour still to come faint and empty), its tokens on hover, the
 * ticks 00 · 06 · 12 · 18 · 24 under it and the busiest hour on its own line.
 */
export function HoursChart({ chart }: { chart: PanelTodayChart }) {
  const max = Math.max(0, ...chart.hours)
  const last = chart.hours.length - 1
  return (
    <div className="today-hours" style={{ minWidth: 0, maxWidth: 360 }}>
      <div className="today-hours-bars" role="img" aria-label={chart.busiest} style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 28, minWidth: 0, borderBottom: '1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent))' }}>
        {Array.from({ length: 24 }, (_, h) => {
          const n = chart.hours[h]
          const future = n === undefined
          const pct = future || max <= 0 ? 0 : Math.round((n / max) * 100)
          const now = chart.current && h === last
          return (
            <div
              key={h}
              data-hour={h}
              data-pct={future ? undefined : pct}
              title={future ? undefined : chart.tips[h]}
              style={{
                flex: '1 1 0',
                minWidth: 0,
                height: future ? '100%' : `${Math.max(pct, 4)}%`,
                background: future ? 'transparent' : pct > 0 ? (now ? 'var(--vscode-charts-orange)' : 'var(--vscode-charts-blue)') : 'var(--vscode-disabledForeground)',
                opacity: future ? 1 : pct > 0 ? 1 : 0.4,
                outline: future ? '1px dotted var(--vscode-disabledForeground)' : undefined,
                outlineOffset: -1,
                borderRadius: '1px 1px 0 0',
              }}
            />
          )
        })}
      </div>
      <div className="today-hours-ticks dim" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, lineHeight: '12px' }}>
        {HOUR_TICKS.map(t => (
          <span key={t}>{t}</span>
        ))}
      </div>
      <div className="today-hours-busiest dim">{chart.busiest}</div>
    </div>
  )
}

/**
 * Claude Code's Today section (core's liveTodayRows) with its range choices (today · yesterday · 7 days · all): the
 * results, the tokens and who spent them, agent time and cost, per task (first try, tries), the hours and the past days.
 */
/**
 * Native listeners for the range choices on a Collapsible's header (slot "decorations"). vscode-collapsible stops every
 * native click on that slot, so React's onClick (handled at the root) never sees it, and Enter on the header folds the
 * section. So: a native click picks the range of the button it hit; click and keydown stop here, before the header.
 */
export function rangeHeaderRef(pick: (range: PanelTodayRange) => void) {
  return (el: HTMLElement | null) => {
    if (!el) return
    const click = (e: Event) => {
      e.stopPropagation()
      const button = (e.target as Element | null)?.closest?.('button[data-range]')
      const range = button?.getAttribute('data-range')
      if (range) pick(range as PanelTodayRange)
    }
    const key = (e: Event) => e.stopPropagation()
    el.addEventListener('click', click)
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('click', click)
      el.removeEventListener('keydown', key)
    }
  }
}

export function TodayView({ today, stacked = false, range: kept, onRange }: { today?: readonly PanelToday[]; stacked?: boolean; /** T-1793: the range the panel keeps across tabs (App's), with its setter; else this view's own */ range?: PanelTodayRange; onRange?: (range: PanelTodayRange) => void }) {
  const [own, setOwn] = useState<PanelTodayRange>('today')
  const range = kept ?? own
  const setRange = onRange ?? setOwn
  if (!today?.length) return null
  const shown = today.find(x => x.range === range) ?? today[0]!
  return (
    <Collapsible heading={shown.name} open={!stacked} className="view is-today">
      {/* on the header row, right-aligned (shown folded too); a click or key here must not fold the section (rangeHeaderRef) */}
      <span slot="decorations" className="today-ranges" role="group" aria-label="Range" ref={rangeHeaderRef(setRange)}>
        {today.map((x, i) => (
          <span key={x.range}>
            {i ? <span className="dim">· </span> : null}
            <button type="button" className="link" data-range={x.range} aria-pressed={x.range === shown.range} style={x.range === shown.range ? { fontWeight: 600 } : undefined}>
              {x.label}
            </button>
          </span>
        ))}
      </span>
      <dl className="today-rows" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 8, rowGap: 2, margin: 0, padding: '0 12px 8px 16px', fontSize: 12 }}>
        {shown.rows.map(r =>
          r.key === 'gap' ? (
            <div key="gap" style={{ gridColumn: '1 / -1', height: 6 }} />
          ) : (
            <div key={r.key} data-today-row={r.key} style={{ display: 'contents' }}>
              <dt className="dim">{r.label}</dt>
              <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere' }}>
                {r.key === 'hours' && r.chart ? (
                  <HoursChart chart={r.chart} />
                ) : (
                  <>
                    {r.bar?.length ? <ShareBar bar={r.bar} /> : null}
                    <Segs segs={r.segs} />
                  </>
                )}
              </dd>
            </div>
          ),
        )}
      </dl>
    </Collapsible>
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
          <ul className="rows">
            {running.map(l => (
              <LaneRow key={l.id} lane={l} step={l.agentId ? latestStep(steps[l.agentId]) : undefined} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onTask} />
            ))}
          </ul>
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
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)} title={need.title}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={NEED_ICON[need.kind]} />
        <span className="title">{need.title}</span>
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
  // T-1794: the choices ticked so far on a multiSelect question
  const [picks, setPicks] = useState<string[]>([])

  const run = (label: string, p: Promise<string>) => {
    setSending(label)
    p.then(
      t => (t && onSay(t), setBox(null), setText(''), setPicks([])),
      (e: Error) => onSay(e.message, true),
    ).finally(() => setSending(null))
  }
  const answer = (words: string) => run(words, ask({ type: 'answer', need: need.id, text: words }))
  const act = (a: PanelAction, words = '') => run(a.label, ask({ type: 'act', task: need.id, action: a.id, ...(words ? { text: words } : {}) }))
  const press = (a: PanelAction) => (a.ask ? setBox({ action: a, hint: a.ask }) : act(a))
  const submit = () => {
    const words = text.trim()
    if (box?.action) return box.action.id === 'drop' || words ? act(box.action, words) : undefined
    if (words) answer(multi ? joined(words) : words)
    else setNudge(true)
  }
  const choices = need.choices.filter(c => c !== 'Answer…')
  const multi = !!need.multiSelect
  /** a multiSelect answer: the ticked choices in their order, then the owner's own words, joined with ", " (as the pop-up joins them) */
  const joined = (typed = '') => [...choices.filter(c => picks.includes(c)), typed.trim()].filter(Boolean).join(', ')
  const toggle = (c: string) => setPicks(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]))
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
        <WorkerReport result={need.reportResult} {...(of ? { task: of } : {})} />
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
            {multi
              ? [
                  ...choices.map(c => (
                    <Button key={c} secondary={!picks.includes(c)} aria-pressed={picks.includes(c)} disabled={!!sending} onClick={() => toggle(c)} {...(picks.includes(c) ? { icon: 'check' } : {})}>
                      {c}
                    </Button>
                  )),
                  <Button key="send-picks" disabled={!!sending || !picks.length} onClick={() => answer(joined())} {...(sending && sending === joined() ? { icon: 'loading', iconSpin: true } : {})}>
                    Send picks
                  </Button>,
                ]
              : choices.map(c => (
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
  // T-1792: a merged lane says when, as the Live tab's: "merged 3m ago" ("merged just now" in its first minute)
  const mergedAgo = done ? (ago(lane.doneMs, now) === 'now' ? 'merged just now' : `merged ${ago(lane.doneMs, now)} ago`) : ''
  const what = done ? '' : station === 'you' ? 'waits for you' : station === 'queue' && lane.place ? `#${lane.place}` : `${STATION_WORD[station!]}${lane.sinceMs !== undefined ? ` ${duration(now - lane.sinceMs)}` : ''}`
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
        <button type="button" className="row" aria-pressed={selected} onClick={() => onTask(lane.id)} title={`${lane.id} ${lane.title}${facts ? ` · ${facts}` : ''}`}>
          <Icon name={done ? 'check' : lane.agent ? 'loading' : (LANE_ICON[station!] ?? 'circle-large-outline')} />
          <span className="id">{lane.id}</span>
          <span className="title">{lane.title}</span>
          {what && <span className="row-end">{what}</span>}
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
      {!done && lane.meta && (
        <p className="row-sub lane-meta" title={segsText(lane.meta)}>
          <span>
            <Segs segs={lane.meta} />
          </span>
        </p>
      )}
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
      {done && (
        <p className="row-sub lane-meta dim" title={`${mergedAgo}${lane.meta ? ` · ${segsText(lane.meta)}` : ''}`}>
          <span>
            {mergedAgo}
            {lane.meta ? (
              <>
                {' · '}
                <Segs segs={lane.meta.map(s => ({ ...s, tone: 'dim' }))} />
              </>
            ) : lane.size ? (
              <>
                {' · '}
                <Size size={lane.size} />
              </>
            ) : null}
          </span>
        </p>
      )}
      {!done && !!lane.waiting?.length && (
        <ul className="rows lane-waiting" aria-label={`Waiting on ${lane.id}`}>
          {lane.waiting.map((w, i) => (
            <li key={w.id ?? `more-${i}`} style={{ '--train-depth': w.depth } as CSSProperties}>
              {w.id ? (
                <button type="button" className="row train" onClick={() => onTask(w.id!)} title={segsText(w.segs)}>
                  <span>
                    <Segs segs={w.segs} />
                  </span>
                </button>
              ) : (
                <span className="row train more dim">{segsText(w.segs)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
