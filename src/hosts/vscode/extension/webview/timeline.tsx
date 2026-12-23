// Task progress stepper, vertical timeline, chat status strip, and inline Now timeline inspector.
// Reuses only the existing VS Code workbench primitives, codicons, and --vscode-* theme tokens while keeping the Board
// as the durable source of truth.
import { useState } from 'react'
import type { ChatItem, PanelLane, PanelNews, PanelStage, PanelStation, PanelStep, PanelTask, PanelTimeline, PanelView } from '../../protocol'
import { tell } from './bridge'
import { Icon, Linked, Markdown, Size, ago, clock, duration, stageWord, tokensWord, useNow } from './parts'
import { latestStep, openSession, stepIcon, stepWords, taskSessionRequest, type SessionRequest } from './session'
import { Badge, Collapsible } from './ui'
import './timeline.css'

export type StageState = 'passed' | 'active' | 'waiting' | 'failed' | 'paused' | 'pending' | 'skipped'

export type StageNode = {
  station: PanelStation
  label: string
  state: StageState
}

export type TaskStageModel = {
  nodes: StageNode[]
  currentIndex: number
  currentLabel: string
  completedCount: number
  totalCount: number
  summary: string
}

export type TaskChatRef = {
  key: string
  who: ChatItem['who']
  whoLabel: string
  atMs: number
  excerpt: string
}

export const TASK_STATUS_ICON: Record<PanelTask['status'], string> = {
  backlog: 'archive',
  todo: 'circle-large-outline',
  doing: 'loading',
  paused: 'debug-pause',
  waiting: 'bell-dot',
  review: 'git-pull-request',
  failed: 'error',
  done: 'pass',
  dropped: 'circle-slash',
}

const TIMELINE_ICON: Record<PanelTimeline['tone'], string> = {
  good: 'check',
  bad: 'close',
  step: 'circle-filled',
  other: 'circle-outline',
}

const WHO_LABEL: Record<ChatItem['who'], string> = {
  owner: 'You',
  lead: 'Lead',
  note: 'Board',
  error: 'Error',
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isFailedAtTests(task: PanelTask): boolean {
  const latestBad = task.timeline?.find(h => h.tone === 'bad')
  const sample = `${latestBad?.said ?? ''} ${latestBad?.result ?? ''} ${task.note ?? ''}`.toLowerCase()
  return /\btests?\b/.test(sample)
}

function isFailedAtChecker(task: PanelTask): boolean {
  if (task.checker && !task.checker.ok) return true
  const latestBad = task.timeline?.find(h => h.tone === 'bad')
  const sample = `${latestBad?.said ?? ''}`.toLowerCase()
  return sample.includes('checker')
}

/**
 * Derives a CLI-like railway stage model (`work → check → queue → tests → you → done`) for any task, using its live
 * lane when active/recently merged and falling back accurately to the durable Board task state otherwise. The stage
 * words come from core's stage list in the panel view (`stages`, view.stages).
 */
export function deriveTaskStages(task: PanelTask, lane?: PanelLane, stages?: readonly PanelStage[]): TaskStageModel {
  if (lane && lane.stations.length > 0) {
    const done = lane.doneMs !== undefined
    const at = Math.min(Math.max(0, done ? lane.stations.length - 1 : lane.at), lane.stations.length - 1)
    const nodes: StageNode[] = lane.stations.map((station, i) => {
      const skipped = lane.skipped.includes(station)
      let state: StageState
      if (skipped && !done && i !== at) state = 'skipped'
      else if (done || i < at) state = skipped ? 'skipped' : 'passed'
      // T-1888: a running task that waits for the owner waits at the stage it is in
      else if (i === at) state = station === 'you' || task.status === 'waiting' ? 'waiting' : task.status === 'paused' ? 'paused' : 'active'
      else state = 'pending'
      return { station, label: stageWord(station, stages), state }
    })
    const completedCount = nodes.filter(n => n.state === 'passed').length
    const currentLabel = done ? 'done' : nodes[at]!.label
    const summary = done
      ? `${task.id} completed (${completedCount} of ${nodes.length} stages)`
      : `${task.id} is at ${currentLabel}, stage ${at + 1} of ${nodes.length}`
    return { nodes, currentIndex: at, currentLabel, completedCount, totalCount: nodes.length, summary }
  }

  const investigation = task.kind === 'investigation'
  const hasCheck = !investigation && (Boolean(task.checker) || Boolean(task.timeline?.some(h => h.who === 'checker')))
  const hasYou = !investigation && (task.status === 'review' || (task.status === 'done' && Boolean(task.timeline?.some(h => h.who === 'you'))))
  const stations: PanelStation[] = investigation
    ? ['work', 'done']
    : (['work', ...(hasCheck ? ['check'] : []), 'tests', ...(hasYou ? ['you'] : []), 'done'] as PanelStation[])

  let currentIndex = 0
  let nodes: StageNode[]

  if (task.status === 'done') {
    currentIndex = stations.length - 1
    nodes = stations.map(station => ({ station, label: stageWord(station, stages), state: 'passed' }))
  } else if (task.status === 'review') {
    const youIdx = stations.indexOf('you')
    currentIndex = youIdx >= 0 ? youIdx : stations.length - 1
    nodes = stations.map((station, i) => ({
      station,
      label: stageWord(station, stages),
      state: i < currentIndex ? 'passed' : i === currentIndex ? 'waiting' : 'pending',
    }))
  } else if (task.status === 'waiting') {
    currentIndex = 0
    nodes = stations.map((station, i) => ({
      station,
      label: stageWord(station, stages),
      state: i === 0 ? 'waiting' : 'pending',
    }))
  } else if (task.status === 'failed') {
    const testsIdx = stations.indexOf('tests')
    const checkIdx = stations.indexOf('check')
    currentIndex = isFailedAtTests(task) && testsIdx >= 0 ? testsIdx : isFailedAtChecker(task) && checkIdx >= 0 ? checkIdx : 0
    nodes = stations.map((station, i) => ({
      station,
      label: stageWord(station, stages),
      state: i < currentIndex ? 'passed' : i === currentIndex ? 'failed' : 'pending',
    }))
  } else if (task.status === 'paused') {
    currentIndex = 0
    nodes = stations.map((station, i) => ({
      station,
      label: stageWord(station, stages),
      state: i === 0 ? 'paused' : 'pending',
    }))
  } else if (task.status === 'doing') {
    currentIndex = 0
    nodes = stations.map((station, i) => ({
      station,
      label: stageWord(station, stages),
      state: i === 0 ? 'active' : 'pending',
    }))
  } else {
    currentIndex = 0
    nodes = stations.map(station => ({
      station,
      label: stageWord(station, stages),
      state: task.status === 'dropped' ? 'skipped' : 'pending',
    }))
  }

  const completedCount = nodes.filter(n => n.state === 'passed').length
  const currentLabel = task.status === 'done' ? 'done' : task.status === 'dropped' ? 'dropped' : nodes[currentIndex]?.label ?? task.word
  const summary =
    task.status === 'done'
      ? `${task.id} completed (${completedCount} of ${nodes.length} stages)`
      : task.status === 'failed'
        ? `${task.id} failed at ${currentLabel} (stage ${currentIndex + 1} of ${nodes.length})`
        : task.status === 'review'
          ? `${task.id} ready for review (stage ${currentIndex + 1} of ${nodes.length})`
          : task.status === 'waiting'
            ? `${task.id} ${task.word === 'waiting for the lead' ? 'waiting for the lead' : 'waiting for you'} during ${currentLabel}`
            : `${task.id} ${task.word} (stage ${currentIndex + 1} of ${nodes.length})`

  return { nodes, currentIndex, currentLabel, completedCount, totalCount: nodes.length, summary }
}

/** Compact stage/status label used on the chat progress strip chips. */
export function stageShortLabel(task: PanelTask, lane?: PanelLane, stages?: readonly PanelStage[]): string {
  const model = deriveTaskStages(task, lane, stages)
  if (lane?.doneMs !== undefined || task.status === 'done') return 'merged'
  if (task.status === 'failed') return `failed · ${model.currentLabel}`
  if (task.status === 'review') return 'review'
  if (task.status === 'waiting' || (lane && lane.stations[lane.at] === 'you')) return 'needs you'
  if (lane) return `${model.currentLabel} ${model.currentIndex + 1}/${model.totalCount}`
  return task.word
}

function cleanExcerpt(text: string, taskId: string): string {
  const re = new RegExp(`\\b${escapeRegExp(taskId)}\\b`)
  const lines = text
    .split('\n')
    .map(l => l.replace(/^[#>*\-\d.\s]+/, '').replace(/[`*_]/g, '').trim())
    .filter(Boolean)
  const hit = lines.find(l => re.test(l)) ?? lines[0] ?? text.trim()
  return hit.length > 130 ? `${hit.slice(0, 127).trimEnd()}…` : hit
}

/** Extracts chat messages referencing `taskId` so the owner sees relevant conversation context alongside the timeline. */
export function taskConversationRefs(taskId: string, chat: readonly ChatItem[]): TaskChatRef[] {
  if (!taskId) return []
  const re = new RegExp(`\\b${escapeRegExp(taskId)}\\b`)
  const refs: TaskChatRef[] = []
  for (const item of chat) {
    if (!re.test(item.text)) continue
    refs.push({
      key: item.key,
      who: item.who,
      whoLabel: WHO_LABEL[item.who],
      atMs: item.atMs,
      excerpt: cleanExcerpt(item.text, taskId),
    })
  }
  return refs
}

/** Orders tasks for the Now progress strip and default timeline selection: active, needs-you, merged, then up next. */
export function prioritizedTasks(view: PanelView): PanelTask[] {
  const seen = new Set<string>()
  const out: PanelTask[] = []
  const byId = new Map(view.tasks.map(t => [t.id, t]))
  const push = (t: PanelTask | undefined) => {
    if (!t || seen.has(t.id)) return
    seen.add(t.id)
    out.push(t)
  }
  for (const l of view.lanes) if (l.doneMs === undefined) push(byId.get(l.id))
  for (const t of view.tasks) if (t.needsYou) push(t)
  for (const l of view.lanes) if (l.doneMs !== undefined) push(byId.get(l.id))
  for (const t of view.next) push(byId.get(t.id) ?? t)
  for (const t of view.tasks) push(t)
  return out
}

/** Returns timeline entries for `task` (newest first), falling back to board news or current status when empty. */
export function timelineEventsOf(task: PanelTask, news: readonly PanelNews[] = []): PanelTimeline[] {
  if (task.timeline?.length) return task.timeline
  const matched = news
    .filter(n => n.task === task.id)
    .slice()
    .reverse()
    .map(
      (n): PanelTimeline => ({
        mark: n.tone === 'good' ? '✓' : n.tone === 'bad' ? '✗' : '○',
        tone: n.tone === 'good' ? 'good' : n.tone === 'bad' ? 'bad' : 'other',
        at: clock(n.atMs),
        said: n.text || n.kind,
        ...(n.why ? { result: n.why } : {}),
      }),
    )
  if (matched.length) return matched
  const tone: PanelTimeline['tone'] = task.status === 'done' ? 'good' : task.status === 'failed' ? 'bad' : task.status === 'doing' ? 'step' : 'other'
  return [
    {
      mark: tone === 'good' ? '✓' : tone === 'bad' ? '✗' : tone === 'step' ? '●' : '○',
      tone,
      ...(task.updatedMs ? { at: clock(task.updatedMs) } : {}),
      said: task.done || task.note || `Current status: ${task.word}`,
    },
  ]
}

const isCurrentState = (state: StageState) => state !== 'passed' && state !== 'pending' && state !== 'skipped'

/** T-1888: one stop on a track: the line in from the stage before, the dot, the line out to the next; spans only, as it can sit in a button. */
function TrackStop({ state, lineIn, lineOut }: { state?: StageState; lineIn?: 'done' | 'todo'; lineOut?: 'done' | 'todo' }) {
  return (
    <>
      <span className={`track-line${lineIn ? ` is-${lineIn}` : ' is-none'}`} />
      {state ? <span className="track-dot" /> : <span className="track-gap" />}
      <span className={`track-line${lineOut ? ` is-${lineOut}` : ' is-none'}`} />
    </>
  )
}

/**
 * T-1888: a running lane's stage progress on its Now title row, as Claude Code's Live tab draws it: small dots on a line,
 * one cell per header column (`columns`, core's liveColumns in view.laneColumns), so each dot sits under its name in the
 * lanes' header; a column the lane doesn't have is a gap the line runs through. Done stages are green, the current one a
 * blue ring (orange when it waits for you), the ones to come grey. Spans only: it sits inside the lane's row button.
 */
export function LaneTrack({ task, lane, stages, columns }: { task: PanelTask; lane: PanelLane; stages?: readonly PanelStage[]; columns?: readonly PanelStation[] }) {
  const model = deriveTaskStages(task, lane, stages)
  const cols = columns?.length ? columns : model.nodes.map(n => n.station)
  const byStation = new Map(model.nodes.map(n => [n.station, n]))
  const first = cols.findIndex(c => byStation.has(c))
  let last = -1
  cols.forEach((c, i) => byStation.has(c) && (last = i))
  let passed = false
  return (
    <span className="lane-track" role="list" aria-label={model.summary}>
      {cols.map((station, i) => {
        const node = byStation.get(station)
        const lineIn = i <= first || i > last ? undefined : passed ? 'done' : 'todo'
        if (node) passed = node.state === 'passed' || node.state === 'skipped'
        const lineOut = i < first || i >= last ? undefined : passed ? 'done' : 'todo'
        if (!node) return <span key={station} className="track-stop is-blank" aria-hidden="true"><TrackStop lineIn={lineIn} lineOut={lineOut} /></span>
        return (
          <span key={station} role="listitem" className={`track-stop is-${node.state}`} title={`${node.label}: ${node.state}`} aria-label={`${node.label}: ${node.state}`} aria-current={node === model.nodes[model.currentIndex] && isCurrentState(node.state) ? 'step' : undefined}>
            <TrackStop state={node.state} lineIn={lineIn} lineOut={lineOut} />
          </span>
        )
      })}
    </span>
  )
}

/**
 * The task page's stage progress: the same dot track as a Now lane's, each stage's word (from core, view.stages) under
 * its dot on one row (`work — check — queue — tests — done`), accessible in all themes.
 */
export function TaskStageStepper({ task, lane, stages }: { task: PanelTask; lane?: PanelLane; stages?: readonly PanelStage[] }) {
  const model = deriveTaskStages(task, lane, stages)
  const n = model.nodes.length
  return (
    <ol className="stage-stepper" aria-label={model.summary}>
      {model.nodes.map((node, i) => {
        const prev = model.nodes[i - 1]
        const passed = (s?: StageState) => s === 'passed' || s === 'skipped'
        return (
          <li key={node.station} className={`stage-step track-stop is-${node.state}`} aria-current={i === model.currentIndex && isCurrentState(node.state) ? 'step' : undefined}>
            <span className="track-row">
              <TrackStop state={node.state} {...(i > 0 ? { lineIn: passed(prev?.state) ? 'done' : 'todo' } : {})} {...(i < n - 1 ? { lineOut: passed(node.state) ? 'done' : 'todo' } : {})} />
            </span>
            <span className="stage-name">{node.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Structured vertical event timeline with connected rail, status icons, and newest/oldest order toggle. */
export function TaskTimelineList({ task, news = [], defaultChronological = false, onTask }: { task: PanelTask; news?: readonly PanelNews[]; defaultChronological?: boolean; onTask?: (id: string) => void }) {
  const [chronological, setChronological] = useState(defaultChronological)
  const raw = timelineEventsOf(task, news)
  const lines = chronological ? [...raw].reverse() : raw
  const older = Math.max(0, (task.timelineCount ?? raw.length) - raw.length)

  return (
    <div className="vtimeline-wrap">
      <div className="vtimeline-head">
        <h4>
          Timeline <span className="dim">{task.timelineCount ?? raw.length}</span>
        </h4>
        {raw.length > 1 && (
          <button
            type="button"
            className="vtimeline-order"
            aria-pressed={chronological}
            onClick={() => setChronological(c => !c)}
            title={chronological ? 'Showing oldest first; click for newest first' : 'Showing newest first; click for oldest first'}
          >
            <Icon name="arrow-swap" />
            <span>{chronological ? 'Oldest first' : 'Newest first'}</span>
          </button>
        )}
      </div>
      <ol className="vtimeline" aria-label={`Timeline events for ${task.id}`}>
        {lines.map((h, i) => (
          <li key={`${h.at ?? ''}-${h.label ?? ''}-${h.said}-${i}`} className={`vtimeline-item is-${h.tone}`}>
            <span className="vtimeline-node" aria-hidden="true">
              <Icon name={TIMELINE_ICON[h.tone]} />
            </span>
            <div className="vtimeline-content">
              <div className="vtimeline-meta">
                {h.at && <time className="vtimeline-time">{h.at}</time>}
                {h.label && <span className="tag">{h.label}</span>}
              </div>
              <p className="vtimeline-text">
                <span className={h.tone === 'bad' && !h.result ? 'bad' : undefined}>
                  <Linked text={h.said} onTask={onTask} />
                </span>
                {h.result && (
                  <span className="vtimeline-result">
                    {' → '}
                    <Linked text={h.result} onTask={onTask} />
                  </span>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {older > 0 && <p className="vtimeline-older dim">and {older} older on the board</p>}
    </div>
  )
}

const STRIP_MAX = 8

/** Compact, clickable task progress bar at the top of the Now chat so task status is visible alongside the conversation. */
export function TaskStatusStrip({
  view,
  selectedTaskId,
  onSelectTask,
}: {
  view: PanelView
  selectedTaskId: string | null
  onSelectTask: (id: string) => void
}) {
  const active = prioritizedTasks(view)
    .filter(t => t.status === 'doing' || t.needsYou || view.lanes.some(l => l.id === t.id))
    .slice(0, STRIP_MAX)
  if (!active.length) return null
  return (
    <nav className="task-strip" aria-label="Active task progress">
      <span className="task-strip-label">
        <Icon name="pulse" />
        <span>Tasks</span>
      </span>
      <ul className="task-strip-list">
        {active.map(t => {
          const lane = view.lanes.find(l => l.id === t.id)
          const selected = selectedTaskId === t.id
          const stage = stageShortLabel(t, lane, view.stages)
          const tone = t.status === 'failed' ? 'bad' : t.needsYou ? 'ask' : t.status === 'done' || lane?.doneMs !== undefined ? 'good' : 'run'
          return (
            <li key={t.id}>
              <button
                type="button"
                className={`task-chip is-${tone}${selected ? ' selected' : ''}`}
                data-task-chip={t.id}
                aria-pressed={selected}
                onClick={() => onSelectTask(t.id)}
                title={`${t.id} ${t.title} — ${stage}. Click to open it on the Tasks tab`}
              >
                <Icon name={lane?.doneMs !== undefined ? 'git-merge' : TASK_STATUS_ICON[t.status]} />
                <span className="task-ref">{t.id}</span>
                <span className="task-chip-stage">{stage}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * Inline Task Timeline inspector rendered inside Now's side panel so the owner can inspect stage progress, live steps,
 * events, checker report, and related conversation turns without leaving the chat, with a direct link to the Board.
 */
export function TaskTimelinePanel({
  view,
  chat,
  steps,
  selectedTaskId,
  onSelectTask,
  onOpenBoard,
  onOpenSession,
  onJumpChat,
  stacked = false,
  timelineOpen,
  onTimelineOpenChange,
}: {
  view: PanelView
  chat: readonly ChatItem[]
  steps: Record<string, PanelStep[]>
  selectedTaskId: string | null
  onSelectTask: (id: string) => void
  onOpenBoard: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  onJumpChat?: (chatKey: string) => void
  stacked?: boolean
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
}) {
  const now = useNow(1000)
  const [localOpen, setLocalOpen] = useState<boolean | null>(null)
  const ordered = prioritizedTasks(view)
  if (!ordered.length) return null
  const task = (selectedTaskId ? view.tasks.find(t => t.id === selectedTaskId) : undefined) ?? ordered[0]!
  const lane = view.lanes.find(l => l.id === task.id)
  const model = deriveTaskStages(task, lane, view.stages)
  const liveStep = lane?.agentId ? latestStep(steps[lane.agentId]) : undefined
  const runningSession = task.sessions.find(s => s.running) ?? task.sessions[0]
  const openTaskSession = () => {
    if (!runningSession) return
    if (onOpenSession) onOpenSession(taskSessionRequest(task, runningSession))
    else openSession(task, runningSession)
  }
  const refs = taskConversationRefs(task.id, chat)
  const stageBadge = stageShortLabel(task, lane, view.stages)
  const userOpen = timelineOpen !== undefined ? timelineOpen : localOpen
  const isOpen = userOpen ?? (!stacked || Boolean(selectedTaskId))

  return (
    <Collapsible
      heading="Task timeline"
      open={isOpen}
      onVscCollapsibleToggle={e => {
        const next = Boolean(e.detail?.open)
        setLocalOpen(next)
        onTimelineOpenChange?.(next)
      }}
      description={`${task.id} · ${stageBadge}`}
      className="view is-timeline"
    >
      <Badge slot="decorations" variant="counter">
        {model.completedCount}/{model.totalCount}
      </Badge>
      <section className="timeline-panel" aria-label={`Task timeline for ${task.id}: ${task.title}`}>
        {ordered.length > 1 && (
          <div className="timeline-switcher" role="group" aria-label="Switch inspected task">
            {ordered.slice(0, 6).map(t => (
              <button
                key={t.id}
                type="button"
                className={`timeline-tab${t.id === task.id ? ' selected' : ''}`}
                aria-pressed={t.id === task.id}
                onClick={() => onSelectTask(t.id)}
                title={`${t.id} ${t.title} (${t.word})`}
              >
                <Icon name={TASK_STATUS_ICON[t.status]} />
                <span className="task-ref">{t.id}</span>
              </button>
            ))}
          </div>
        )}

        <div className="timeline-head">
          <div className={`timeline-title-row is-${task.status}${task.needsYou ? ' needs' : ''}`}>
            <Icon name={lane?.doneMs !== undefined ? 'git-merge' : TASK_STATUS_ICON[task.status]} />
            <span className="task-ref">{task.id}</span>
            <strong className="timeline-title">
              <Linked text={task.title} onTask={onOpenBoard} />
            </strong>
          </div>
          <div className="timeline-subhead">
            <span className={`timeline-status is-${task.status}${task.needsYou ? ' needs' : ''}`}>{task.word}</span>
            <span className="dim">·</span>
            <span className="dim">
              <Linked text={model.summary.replace(`${task.id} `, '')} />
            </span>
            <span className="gap" />
            {runningSession && (
              <button
                type="button"
                className="link timeline-session-link"
                onClick={openTaskSession}
                title={`Open ${task.id}'s session`}
              >
                Session
              </button>
            )}
            <button
              type="button"
              className="link timeline-board-link"
              onClick={() => onOpenBoard(task.id)}
              title={`Open ${task.id} on the Tasks tab`}
            >
              Open on Tasks
            </button>
          </div>
        </div>

        <TaskStageStepper task={task} lane={lane} stages={view.stages} />

        <p className="facts">
          <span>role {task.role}</span>
          {lane ? (
            <>
              {lane.tries > 1 && <span>try {lane.tryNo} of {lane.tries}</span>}
              {lane.sinceMs !== undefined && lane.doneMs === undefined && <span>{duration(now - lane.sinceMs)}</span>}
              {lane.doneMs !== undefined && <span>merged {ago(lane.doneMs, now) === 'now' ? 'just now' : `${ago(lane.doneMs, now)} ago`}</span>}
              {lane.tokens ? <span>{tokensWord(lane.tokens)} tokens</span> : null}
            </>
          ) : (
            task.attempts > 0 && <span>{task.attempts === 1 ? '1 try' : `${task.attempts} tries`}</span>
          )}
          {(task.size || lane?.size) && <Size size={(task.size ?? lane?.size)!} />}
        </p>

        {liveStep && lane?.doneMs === undefined && (
          <div className="timeline-live" role="status" aria-label="Current worker activity">
            <Icon name={stepIcon(liveStep)} />
            <span className="timeline-live-text" title={stepWords(liveStep)}>
              <Linked text={stepWords(liveStep)} onTask={onOpenBoard} />
            </span>
            {runningSession && (
              <button type="button" className="link" onClick={openTaskSession}>
                Session
              </button>
            )}
          </div>
        )}

        {task.done && (
          <div className="timeline-summary">
            <Markdown text={task.done} onTask={onOpenBoard} />
          </div>
        )}
        {!task.done && task.note && (
          <p className="task-note">
            <Linked text={task.note} onTask={onOpenBoard} />
          </p>
        )}

        <TaskTimelineList task={task} news={view.news} onTask={onOpenBoard} />

        {task.checker && (
          <div className={`timeline-checker${task.checker.ok ? ' is-good' : ' is-bad'}`}>
            <Icon name={task.checker.ok ? 'pass' : 'warning'} />
            <span className="timeline-checker-title">
              <Linked text={task.checker.title} onTask={onOpenBoard} />
            </span>
            <button type="button" className="link" onClick={() => tell({ type: 'open-file', path: task.checker!.file })}>
              Report
            </button>
          </div>
        )}

        {refs.length > 0 && (
          <div className="timeline-context">
            <h4>
              In this conversation <span className="dim">{refs.length}</span>
            </h4>
            <ul className="timeline-refs" aria-label={`Conversation references for ${task.id}`}>
              {refs.map(ref => (
                <li key={ref.key}>
                  <button
                    type="button"
                    className={`timeline-ref is-${ref.who}`}
                    onClick={() => onJumpChat?.(ref.key)}
                    title="Scroll to this message in the conversation"
                  >
                    <span className="timeline-ref-head">
                      <b>{ref.whoLabel}</b>
                      <time>{clock(ref.atMs)}</time>
                    </span>
                    <span className="timeline-ref-excerpt">
                      <Linked text={ref.excerpt} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </Collapsible>
  )
}
