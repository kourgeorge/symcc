// The task rows and task page of the board panel's view (split out of view.ts, T-1960): each task's row, its
// actions, needs, timeline, checker report, dependencies and page sections, in the board's own words.
import type { SymccTask, PaneView, LiveLane, SectionLine } from '../../engine/engine'
import { laneRight, S, detailRows, taskSections, when, hasMergedChanges, type mergedChanges, depFacts, type DepFact, type DepState } from '../../engine/engine'
import { type BoardTask, type DiffFile, type TaskAction, isAnswered, kindOf, needsYou, taskAsks, taskActions, whyFailed, shownStatus, roleOf, sizeText, type ChangeSize, type Seg, timelineEvent, timelineTime, taskReports, showsAnswer, sizeSegs, checkerReportOf, normId, rowMark, statusMark, statusCell, rowCell, statusWordOf, bandNote, STAGE_IDS, STAGE_FALLBACK, type StageId, modeOf, workflowOf, closedAsks, taskStateGroups } from '../../engine/engine'
// T-2020: engine.ts does not pass triesRows on; the webview files import core this way too (deps.tsx core/dep-facts)
import { triesRows, type TryRow } from '../../engine/core/tries-table'
import type { PanelAction, PanelActionId, PanelChatAsk, PanelChecker, PanelDepRef, PanelDetailRow, PanelTimeline, PanelNeed, PanelReportResult, PanelSession, PanelSize, PanelTask, PanelTaskBranch, PanelTaskChanges, PanelStation, PanelTrack } from './protocol'

export const ms = (iso: unknown): number | undefined => {
  const n = typeof iso === 'string' ? Date.parse(iso) : NaN
  return Number.isFinite(n) ? n : undefined
}

/** The task actions the panel has a button for (taskActions' others need the terminal: copy, role, watch). */
const PANEL_ACTIONS: ReadonlySet<string> = new Set<PanelActionId>(['approve', 'reject', 'done', 'analyze', 'keep-note', 'ask-more', 'retry', 'run-now', 'drop', 'pause', 'resume', 'show-changes', 'to-todo', 'merge-now'])

/** The box hint of an action that needs the owner's words first. */
const ASKS: Partial<Record<PanelActionId, string>> = { reject: 'What is wrong, for the next worker', 'ask-more': 'Your follow-up question', drop: 'Why (optional)' }

function panelAction(x: TaskAction): PanelAction | null {
  if (!PANEL_ACTIONS.has(x.id)) return null
  const id = x.id as PanelActionId
  const label = id === 'reject' || id === 'ask-more' ? `${x.label}…` : x.label
  return { id, label, group: x.group, ...(x.group === 'main' ? { primary: true } : {}), ...(ASKS[id] ? { ask: ASKS[id] } : {}) }
}

const actionsOf = (t: BoardTask): PanelAction[] => taskActions(t).map(panelAction).filter((a): a is PanelAction => !!a)

/**
 * The status as the owner reads it, in Claude Code's words (its task header, core/details.ts statusBadge): the check
 * step a task is in ("prep", "checker", "queue", "test", "merge", STEP_WORD via statusCell), "worker" while a worker
 * agent works on it, else its status word (STATUS_WORD via statusWordOf: "to do", "ready for review", "waiting for you",
 * "done"...). "done" only for a task that is done. An answered investigation in review: "answer to read".
 */
export function statusWord(t: BoardTask, nowMs: number): string {
  const s = shownStatus(t, nowMs)
  // in a check step the row's mark is the step's icon, not the task's own mark; statusCell then says the step's word
  if (rowMark(t, nowMs) !== statusMark(t)) return statusCell(t, nowMs)
  if (s === 'doing') return 'worker'
  if (s === 'review' && isAnswered(t)) return 'answer to read'
  return statusWordOf({ ...t, status: s })
}

const kindWord = (t: { kind?: unknown }) => (kindOf(t) === 'change' ? '' : kindOf(t))
const tryWord = (t: { attempts?: number }) => (Number(t.attempts) > 1 ? `try ${t.attempts}` : '')
export const meta = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ')

export const reportResultOf = (t: BoardTask | undefined): PanelReportResult | undefined =>
  t?.report_result === 'done' || t?.report_result === 'partial' || t?.report_result === 'blocked' ? t.report_result : undefined

export function taskNeed(t: BoardTask, v: PaneView, changes: Record<string, DiffFile[]>): PanelNeed {
  const reportResult = reportResultOf(t)
  const base = { id: t.id, choices: [] as string[], actions: [] as PanelAction[], ...(reportResult ? { reportResult } : {}) }
  if (t.status === 'review') {
    const answer = isAnswered(t)
    const files = (changes[t.id] ?? []).map(f => ({ file: f.file, added: f.added, removed: f.removed }))
    const add = files.reduce((n, f) => n + f.added, 0)
    const del = files.reduce((n, f) => n + f.removed, 0)
    return {
      ...base,
      kind: answer ? 'answer' : 'review',
      title: t.title,
      meta: meta(t.id, answer ? 'answer to read' : 'ready for review', tryWord(t)),
      ...(answer && t.answer ? { text: t.answer } : files.length ? { text: `+${add} −${del} in ${files.length} file${files.length === 1 ? '' : 's'} · tests passed` } : {}),
      ...(files.length ? { files } : {}),
      sinceMs: ms(t.runs?.[t.runs.length - 1]?.ended) ?? ms(t.updated_at),
      actions: actionsOf(t).filter(a => ['approve', 'done', 'analyze', 'keep-note', 'show-changes', 'reject', 'ask-more'].includes(a.id)),
    }
  }
  if (t.status === 'failed')
    return { ...base, kind: 'failed', title: t.title, meta: meta(t.id, 'failed', tryWord(t)), text: whyFailed(t), sinceMs: ms(t.updated_at), actions: actionsOf(t).filter(a => a.id === 'retry' || a.id === 'drop') }
  const a = taskAsks(t, v.max_minutes)
  return {
    ...base,
    kind: a?.overtime ? 'time' : a?.allow ? 'files' : 'asks',
    title: a?.text ?? t.title,
    meta: meta(t.id, t.title, a?.overtime ? 'more time?' : a?.files.length ? 'asks for files' : a?.allow ? 'asks to run a git command' : 'question from the worker'),
    ...(a?.files.length ? { text: a.files.join(', ') } : a?.allow && t.ask?.git ? { text: t.ask.git.command } : {}),
    choices: a?.choices ?? [],
    sinceMs: ms(t.ask?.asked_at) ?? ms(t.updated_at),
  }
}

/**
 * T-1930: the chat's question cards: each open need that asks the owner something (all but a failed task) as it is on
 * Needs you, and each closed question core finds (closedAsks: the lead's answered or dropped ones, a task's answered
 * ones), oldest asked first. The webview only draws them.
 */
export function chatAsks(needs: readonly PanelNeed[], v: PaneView, tasks: readonly BoardTask[], nowMs: number): PanelChatAsk[] {
  const isQ = (id: string) => /^Q-\d+$/.test(id)
  const about = (id: string) => (isQ(id) ? {} : { tasks: [id] })
  const key = (id: string, atMs: number) => (isQ(id) ? `ask-${id}` : `ask-${id}-${atMs}`)
  const open = needs
    .filter(n => n.kind !== 'failed')
    .map((need): PanelChatAsk => {
      const atMs = need.sinceMs ?? nowMs
      return { key: key(need.id, atMs), atMs, need, ...about(need.id) }
    })
  const openQs = new Set(needs.filter(n => isQ(n.id)).map(n => n.id))
  const closed = closedAsks({ questions: v.questions ?? [], tasks })
    .filter(c => !openQs.has(c.id))
    .map((c): PanelChatAsk => ({ key: key(c.id, c.askedMs), atMs: c.askedMs, need: { id: c.id, kind: isQ(c.id) ? 'question' : 'asks', title: c.title, meta: c.id, choices: [], actions: [], sinceMs: c.askedMs }, said: c.said, ...about(c.id) }))
  return [...open, ...closed].sort((a, b) => a.atMs - b.atMs)
}

/** The agents that worked on task `t`, newest first: "Try 5", and "Try 4 (2)" for a try's second agent (a restart). */
export function taskSessions(t: BoardTask): PanelSession[] {
  const out: PanelSession[] = []
  ;(t.runs ?? []).forEach((r, i) => {
    const agents = (r.agents ?? []).filter((a): a is typeof a & { id: string } => typeof a.id === 'string' && !!a.id)
    agents.forEach((a, j) => out.push({ label: `Try ${i + 1}${agents.length > 1 ? ` (${j + 1})` : ''}${a.kind && a.kind !== 'worker' ? ` ${a.kind}` : ''}`, agent: a.id, running: !r.ended && !a.ended }))
  })
  return out.reverse()
}

/** The board's pieces of a size as the panel's: its added lines and its removed lines marked. */
const sizePieces = (segs: readonly Seg[]): PanelSize => segs.map(s => ({ text: s.text, ...(s.color === 'success' ? { tone: 'added' as const } : s.color === 'error' ? { tone: 'removed' as const } : {}) }))

/** A merged lane's size as the Live row ends with it: the lines added and removed, no files part. */
export function laneSize(z: ChangeSize): PanelSize {
  const [added = '', removed = ''] = sizeText(z, false).split(' ')
  return sizePieces([{ text: added, color: 'success' }, { text: ' ', color: 'text' }, { text: removed, color: 'error' }])
}

/** The most timeline lines of a task the panel gets, newest first. */
export const TIMELINE_SHOWN = 30
/** The most of a checker's report the panel gets; the rest is in its file. */
export const CHECKER_SHOWN_CHARS = 12_000

/** T-2020: the mark of a checker send-back, as Claude Code's board draws it (core/live-today.ts "↺ n sent back"). */
export const SENT_BACK_MARK = '↺'

type TimelineFacts = { kind: string; reason?: string; try?: number }
const BACK_AT_WORK: ReadonlySet<string> = new Set(['todo', 'doing', 'paused'])
/** The latest try of `t`: its tries count or the highest try its timeline names. */
export const latestTry = (t: Pick<BoardTask, 'attempts'>, lines: readonly TimelineFacts[]): number => Math.max(t.attempts ?? 0, ...lines.map(h => h.try ?? 0))

/** T-2020: the tries of `t` the checker sent back to their worker, from the timeline's saved facts (never its words): a try
 *  with a `reason: 'checker'` line or a checker's problems line that went back to work, i.e. a later try started or the
 *  task is at work again (todo, doing, paused). On its last try the checker's problems end the task failed (or waiting,
 *  or with the lead): that try is not sent back. A line with no try is the task's latest try. */
export function sentBackTries(t: Pick<BoardTask, 'status' | 'attempts'>, lines: readonly TimelineFacts[]): ReadonlySet<number> {
  const latest = latestTry(t, lines)
  const out = new Set<number>()
  for (const h of lines) {
    if (h.reason !== 'checker' && h.kind !== 'checker-problems') continue
    const n = h.try ?? latest
    if (n < latest || BACK_AT_WORK.has(t.status)) out.add(n)
  }
  return out
}

/** T-2020: whether timeline line `h` is a checker send-back: a checker line (see sentBackTries) of a try in `sent`. A try
 *  that failed its tests, clashed or timed out is not, nor a last try the checker failed. */
export const isSentBack = (h: TimelineFacts, sent: ReadonlySet<number>, latest: number): boolean =>
  (h.reason === 'checker' || h.kind === 'checker-problems') && sent.has(h.try ?? latest)

/** T-2020: each try of `t` in core's words (core/tries-table.ts triesRows: "sent back by the checker", its first finding). */
export const tryRowsOf = (t: Pick<BoardTask, 'timeline'>): ReadonlyMap<number, TryRow> => new Map(triesRows(t, Infinity).map(r => [r.try, r]))

/** A task's timeline, newest first, each line with who wrote it, as the task page draws it (core/task-sections.ts timelineLines). */
function panelTimeline(t: BoardTask, nowMs: number): PanelTimeline[] {
  const rows = tryRowsOf(t)
  const sent = sentBackTries(t, t.timeline)
  const latest = latestTry(t, t.timeline)
  return t.timeline
    .slice(-TIMELINE_SHOWN)
    .reverse()
    .map(h => {
      const e = timelineEvent(h)
      const at = timelineTime(e.at, nowMs)
      const base = { said: e.said, ...(at ? { at } : {}), ...(e.who ? { who: e.who } : {}), ...(e.label ? { label: e.label } : {}) }
      if (isSentBack(h, sent, latest)) {
        // the try's line ends in core's word for it; the checker's own line keeps what it found
        const result = h.kind === 'checker-problems' ? e.result : (rows.get(h.try ?? e.try)?.ended ?? e.result)
        return { mark: SENT_BACK_MARK, tone: 'warn' as const, ...base, ...(result ? { result } : {}) }
      }
      return { mark: e.mark, tone: e.tone, ...base, ...(e.result ? { result: e.result } : {}) }
    })
}

/** The checker's report a task's page shows: the latest checker's of the try its latest report is about. */
export const checkerOf = (t: SymccTask) => checkerReportOf(t, taskReports(t).at(-1)?.try ?? t.attempts)

function panelChecker(t: BoardTask, texts: Record<string, string>): PanelChecker | undefined {
  const c = checkerOf(t)
  if (!c) return undefined
  const text = texts[c.file]?.trimEnd()
  const cut = text !== undefined && text.length > CHECKER_SHOWN_CHARS
  return { title: `Checker (try ${c.try})${c.agent ? ` · ${c.agent}` : ''}`, ok: c.ok, file: c.file, text: text === undefined ? null : cut ? text.slice(0, CHECKER_SHOWN_CHARS) : text, ...(cut ? { cut } : {}) }
}

export type DepIndex = {
  byId: ReadonlyMap<string, BoardTask>
  archivedDone: ReadonlySet<string>
  blocksById: ReadonlyMap<string, string[]>
  /** T-1996: each open task's dependency facts, engine core's depFacts */
  facts: ReadonlyMap<string, DepFact>
}

/** The ids task `t` waits on: normalised, each once, never itself. */
function afterIds(t: BoardTask): string[] {
  const selfId = normId(t.id)
  const after: string[] = []
  for (const raw of t.after ?? []) {
    const depId = normId(raw)
    if (!depId || depId === selfId || after.includes(depId)) continue
    after.push(depId)
  }
  return after
}

export function depIndex(allTasks: readonly BoardTask[], openTasks: readonly BoardTask[], archivedDone: readonly string[] = []): DepIndex {
  const byId = new Map<string, BoardTask>()
  for (const t of allTasks) byId.set(normId(t.id), t)
  const archivedSet = new Set(archivedDone.map(normId))
  const blocksSets = new Map<string, Set<string>>()
  for (const t of openTasks) {
    for (const depId of afterIds(t)) {
      let set = blocksSets.get(depId)
      if (!set) blocksSets.set(depId, (set = new Set()))
      set.add(t.id)
    }
  }
  const blocksById = new Map<string, string[]>()
  for (const [k, set] of blocksSets) blocksById.set(k, [...set])
  const stateOf = (id: string): DepState => byId.get(id)?.status ?? (archivedSet.has(id) ? 'done' : 'missing')
  // the open tasks, as the dependency map draws them (view.ts: PanelView.tasks)
  const facts = depFacts(openTasks.map(t => ({ id: t.id, status: t.status, after: afterIds(t), blocks: blocksById.get(normId(t.id)) ?? [] })), stateOf)
  return { byId, archivedDone: archivedSet, blocksById, facts }
}

function taskDeps(t: BoardTask, deps: DepIndex | undefined): Pick<PanelTask, 'after' | 'blocks' | 'afterInfo' | 'depFacts'> {
  if (!deps) return {}
  const after = afterIds(t)
  const blocks = deps.blocksById.get(normId(t.id))
  const afterInfo: Record<string, PanelDepRef> = {}
  for (const depId of after) {
    const target = deps.byId.get(depId)
    if (target) afterInfo[depId] = { status: target.status, ...(target.title ? { title: target.title } : {}) }
    else if (deps.archivedDone.has(depId)) afterInfo[depId] = { status: 'done' }
    else afterInfo[depId] = { status: 'missing' }
  }
  const facts = deps.facts.get(t.id)
  return {
    ...(after.length ? { after, afterInfo } : {}),
    ...(blocks?.length ? { blocks } : {}),
    ...(facts && Object.keys(facts).length ? { depFacts: facts } : {}),
  }
}

export type TrackBoard = { maxMinutes?: number; checker?: unknown; mode?: unknown; working?: readonly { task: string; since?: number | string }[]; runningLanes?: readonly LiveLane[]; page?: TaskPageFacts }
/** T-1917: what the task page's Details rows and Branch section are worked out from (as Claude Code's task page has them). */
type TaskPageFacts = { all: BoardTask[]; archivedDone?: string[]; driving?: boolean; branches?: PaneView['task_branches']; autoRetries?: number; merged?: Record<string, MergedRead> }
/** T-1953: a done task's merged changes as session.ts read them (engine's mergedChanges, for an editor); null: nothing to show */
export type MergedRead = Awaited<ReturnType<typeof mergedChanges>>
/** T-1953: the hint under a done task's files on this page, where a click opens the editor's diff */
export const MERGED_HINT = 'Click a file to see its diff · All files'

/** Wide enough that core cuts no Branch title (the webview wraps its own lines). */
const PAGE_COLS = 400

/**
 * T-1917: task `t`'s Details rows and Branch section, core's own: the rows of Claude Code's task page (detailRows, in its
 * order and words) and its Branch section's title and picture (taskSections, from the branch facts the view has).
 */
function taskPage(t: BoardTask, nowMs: number, board: TrackBoard): Pick<PanelTask, 'rows' | 'branch' | 'state' | 'changes'> {
  const p = board.page
  if (!p) return {}
  const detail = { roles: S.roles, kinds: S.kinds, all: p.all, when, nowMs, board: { mode: board.mode, checker: board.checker }, driving: p.driving ?? false, ...(p.archivedDone ? { archivedDone: p.archivedDone } : {}) }
  const full: BoardTask = { ...t, files: t.files ?? [], after: t.after ?? [], details: t.details ?? '' }
  const seg = (s: Seg) => ({ text: s.text, color: s.color, ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}) })
  const rows: PanelDetailRow[] = detailRows(full, detail).map(r => ({ label: r.label, segs: r.segs.map(seg) }))
  // T-1945: the state line of Claude Code's task page (core's taskStateGroups); T-1964: no phase line under it
  const state = taskStateGroups(full, { nowMs, ...(p.autoRetries !== undefined ? { autoRetries: p.autoRetries } : {}) }).map(g => g.map(seg))
  const facts = p.branches?.[t.id]
  const section = facts ? taskSections(full, { width: PAGE_COLS, nowMs, detail, branch: facts }).find(s => s.id === 'branch') : undefined
  const branch: PanelTaskBranch | undefined = section?.graph ? { title: section.title, ...section.graph } : undefined
  const changes = mergedSection(full, nowMs, detail, p.merged)
  return { rows, state, ...(branch ? { branch } : {}), ...(changes ? { changes } : {}) }
}

/**
 * T-1953: done task `t`'s Changes section, core's (taskSections from the merged changes session.ts read): its heading,
 * one row per file and the hint; `gone` with core's one dim line when git no longer has its commits; `unread` when they
 * weren't read yet. None for a task with no merged change (an investigation, an errand, no commits) or nothing to show.
 */
function mergedSection(t: BoardTask, nowMs: number, detail: Parameters<typeof taskSections>[1]['detail'], merged: Record<string, MergedRead> | undefined): PanelTaskChanges | undefined {
  if (!hasMergedChanges(t)) return undefined
  if (!merged || !(t.id in merged)) return { title: '', rows: [], hint: '', unread: true }
  const m = merged[t.id]
  if (!m) return undefined
  const section = taskSections(t, { width: PAGE_COLS, nowMs, detail, changes: { files: m.files, error: m.error, ...(m.gone ? { gone: true } : {}) }, changesHint: `  ${MERGED_HINT}` }).find(s => s.id === 'changes')
  if (!section) return undefined
  const text = (l: SectionLine) => l.segs.map(s => s.text).join('').trim()
  if (m.gone) return { title: section.title, rows: [], hint: '', note: section.lines.map(text).join(' '), gone: true }
  const rows = section.lines.filter(l => l.action?.diff).map(l => ({ file: l.action!.diff!, segs: l.segs.map(s => ({ text: s.text, color: s.color })) }))
  const last = section.lines[section.lines.length - 1]
  const note = section.lines.filter(l => !l.action?.diff && l !== last).map(text).filter(Boolean).join(' ')
  return { title: section.title, rows, hint: last ? text(last) : '', ...(note ? { note } : {}) }
}

/**
 * T-1916: the time cell at a running task's row end, core's words: its place in the merge queue as its Now lane shows
 * it (laneRight, "#2"), else the state cell of Claude Code's Tasks list (rowCell with the same "since", this session's
 * worker start: "12m", "more time?"). Only for a row shown running: the others' cell ("review", "waiting") is their
 * status word, which the row already shows. A running time changes each minute, so the 30 s redraw sends the view
 * again then (T-1833).
 */
function rowStateOf(t: BoardTask, nowMs: number, board: TrackBoard): string {
  const queued = board.runningLanes?.find(l => l.id === t.id && l.station === 'queue' && l.place)
  if (queued) return laneRight(queued, nowMs)
  if (shownStatus(t, nowMs) !== 'doing') return ''
  return rowCell(t, nowMs, board.working?.find(w => w.task === t.id)?.since).trim()
}

/**
 * T-1907: task `t`'s stages from core's stage list (as core/live.ts laneStations: check only when the checker is on, you
 * only when it needs review; an investigation work → done) and the stage it is at: done, review at you, a failed one at
 * the stage core says it failed in (whyFailed), any other at core's fallback stage (work).
 */
function taskTrack(t: BoardTask, board: TrackBoard): PanelTrack {
  const review = t.status === 'review' || modeOf(board) !== 'auto' || t.needs_review === true
  const stations: StageId[] = workflowOf(t).end !== 'merge' ? ['work', 'done'] : STAGE_IDS.filter(s => (s !== 'check' || board.checker === true) && (s !== 'you' || review))
  const why = t.status === 'failed' ? whyFailed(t) : ''
  const station: StageId =
    t.status === 'done' ? 'done'
    : t.status === 'review' ? 'you'
    : why.startsWith('The tests failed') ? 'tests'
    : why.startsWith('The checker found problems') ? 'check'
    : STAGE_FALLBACK
  const at = stations.indexOf(station)
  return { stations: stations as PanelStation[], at: at >= 0 ? at : t.status === 'review' ? stations.length - 1 : 0 }
}

export function panelTask(t: BoardTask, nowMs: number, checkers: Record<string, string> = {}, deps?: DepIndex, board: TrackBoard = {}): PanelTask {
  const size = sizeSegs(t)
  const checker = panelChecker(t, checkers)
  const reportResult = reportResultOf(t)
  const rowState = rowStateOf(t, nowMs, board)
  const asks = taskAsks(t, board.maxMinutes)
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    word: statusWord(t, nowMs),
    ...(rowState ? { rowState } : {}),
    kind: kindWord(t),
    role: roleOf(t),
    attempts: Number(t.attempts) || 0,
    ...(ms(t.updated_at) !== undefined ? { updatedMs: ms(t.updated_at)! } : {}),
    // the note, but not one the step already says ("worker on it" once the worker handed back), as Claude Code's band
    ...(bandNote(t, nowMs).trim() ? { note: bandNote(t, nowMs).trim() } : {}),
    ...(t.details?.trim() ? { details: t.details.trim() } : {}),
    ...(t.done?.trim() ? { done: t.done.trim() } : {}),
    ...(reportResult ? { reportResult } : {}),
    ...taskDeps(t, deps),
    ...(size ? { size: sizePieces(size) } : {}),
    ...taskPage(t, nowMs, board),
    ...(t.timeline?.length ? { timeline: panelTimeline(t, nowMs), timelineCount: t.timeline.length } : {}),
    ...(checker ? { checker } : {}),
    // T-1845: an investigation's report files, every try's, for their Open (or, on the web board, View) links
    ...(showsAnswer(t) && taskReports(t).length ? { reports: taskReports(t) } : {}),
    needsYou: needsYou(t, nowMs),
    actions: actionsOf(t),
    ...(asks ? { asks: { text: asks.text, choices: asks.choices } } : {}),
    sessions: taskSessions(t),
    track: taskTrack(t, board),
  }
}
