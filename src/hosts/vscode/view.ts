// The board panel's view for the Cursor extension, worked out from the view each publish hands the host
// (app/lead.ts publish -> ui.panel.updateView): what needs the owner, the running lanes, the tasks, today's news and
// the scouts, in the board's own words. The webview only draws it; every rule about what a task needs lives in core/.
import type { SymccScout, SymccTask, PaneView, Host, ScoutRuns, LiveLane, SectionLine } from '../../engine/engine'
import { laneRight, scoutListRows, sortScouts, scoutRunLine, scoutRunTasks, scoutOutcomeTone, scoutLastRunProblem, loadScoutRunHistory, VIEW_RUNS_KEPT, S, detailRows, taskSections, when, hasMergedChanges, type mergedChanges } from '../../engine/engine'
import { type BoardTask, type DiffFile, type TaskAction, isAnswered, kindOf, isFinished, needsYou, newestFirst, taskAsks, taskActions, whyFailed, liveLanes, liveFinishedLanes, onDemand, everyText, scoutFile, shownStatus, roleOf, TIMELINE_KINDS, isTimelineKind, MODE_NAME, MODE_MEANING, driveNoticeParts, showsDriveButton, DRIVE_HERE_LABEL, sizeText, type ChangeSize, type Seg, timelineEvent, timelineTime, taskReports, showsAnswer, DEFAULT_NAME, sizeSegs, checkerReportOf, isMultiPick, isOpenQuestion, viewMarks, byRunOrder, normId, liveIdle, liveIdleFacts, liveTrains, trainRows, laneLines, liveLayout, ORG_MEM_EMPTY, ORG_MEM_MAX_LINES, ORG_MEM_SUBTITLE, ORG_MEM_TITLE, orgMemAbout, orgMemDeleteAsk, orgMemNoteHead, orgMemNoteKey, orgMemTopicCounts, type OrgMemNote, panelSections, localOffset, rowMark, statusMark, statusCell, rowCell, statusWordOf, bandNote, liveBranchBlocks, liveTodayRows, TODAY_RANGES, type LiveSeg, liveNowSegs, emptyBoard, LANE_STAGES, STAGE_LABEL_SETS, STAGE_IDS, STAGE_FALLBACK, type StageId, liveColumns, modeOf, workflowOf, messageTasks, closedAsks, whereLine, taskStateGroups, sessionNote } from '../../engine/engine'
import type { PanelAction, PanelActionId, PanelBranches, PanelChatAsk, PanelChecker, PanelDepRef, PanelDetailRow, PanelDoneDay, PanelFollows, PanelTimeline, PanelIdle, PanelLane, PanelNeed, PanelNews, PanelOrgMem, PanelReportResult, PanelScout, PanelScoutRun, PanelSeg, PanelSession, PanelSize, PanelTask, PanelTaskBranch, PanelTaskChanges, PanelToday, PanelTrain, PanelUpNext, PanelNow, PanelStage, PanelStation, PanelTrack, PanelView, PanelPageNav } from './protocol'

const ms = (iso: unknown): number | undefined => {
  const n = typeof iso === 'string' ? Date.parse(iso) : NaN
  return Number.isFinite(n) ? n : undefined
}

/** T-1892: the Scouts list's findings badge from core's "last:" cell (scoutListRows): "2 findings" when the last run
 *  found some ("found something" when its report numbers none), '' when it found nothing, never ran or runs now. */
const foundBadge = (last: string, tone: string): string => {
  if (tone !== 'warning') return ''
  const n = /found (\d+)$/.exec(last)?.[1]
  return n ? `${n} finding${n === '1' ? '' : 's'}` : last.replace(/^last: /, '')
}

/**
 * Each scout's recent runs, newest first (VIEW_RUNS_KEPT of them), with the tasks made from each: what Claude Code's
 * scout page reads (loadScoutRunHistory, scoutRunTasks). A scout with none, or whose runs file can't be read, is left out.
 */
export async function panelScoutRuns(host: Host, v: Pick<PaneView, 'scouts' | 'tasks'>): Promise<ScoutRuns> {
  const out: ScoutRuns = {}
  for (const sc of v.scouts ?? []) {
    const runs = await loadScoutRunHistory(host, sc.name).catch(() => [])
    if (!runs.length) continue
    const made = scoutRunTasks(runs, v.tasks ?? [], sc.name)
    out[sc.name] = runs.map((run, i) => ({ run, tasks: made[i]! })).reverse().slice(0, VIEW_RUNS_KEPT)
  }
  return out
}

/** One scout's runs for its page (newest first), from `runs` (panelScoutRuns). */
function panelRuns(runs: ScoutRuns[string] | undefined, nowMs: number): PanelScoutRun[] {
  return (runs ?? []).flatMap(({ run, tasks }): PanelScoutRun[] => {
    const endedMs = ms(run.ended)
    if (endedMs === undefined) return []
    const outcome = scoutRunLine(run, tasks, nowMs).split(' · ')[1] ?? run.outcome
    return [{ ended: run.ended, endedMs, outcome, tone: scoutOutcomeTone(run.outcome), findings: run.findings, tasks: [...tasks], ...(run.report ? { report: run.report } : {}), ...(run.why ? { why: run.why } : {}) }]
  })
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
const meta = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ')

const reportResultOf = (t: BoardTask | undefined): PanelReportResult | undefined =>
  t?.report_result === 'done' || t?.report_result === 'partial' || t?.report_result === 'blocked' ? t.report_result : undefined

function taskNeed(t: BoardTask, v: PaneView, changes: Record<string, DiffFile[]>): PanelNeed {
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
function chatAsks(needs: readonly PanelNeed[], v: PaneView, tasks: readonly BoardTask[], nowMs: number): PanelChatAsk[] {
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
function laneSize(z: ChangeSize): PanelSize {
  const [added = '', removed = ''] = sizeText(z, false).split(' ')
  return sizePieces([{ text: added, color: 'success' }, { text: ' ', color: 'text' }, { text: removed, color: 'error' }])
}

/** The most timeline lines of a task the panel gets, newest first. */
export const TIMELINE_SHOWN = 30
/** The most of a checker's report the panel gets; the rest is in its file. */
export const CHECKER_SHOWN_CHARS = 12_000

/** A task's timeline, newest first, each line with who wrote it, as the task page draws it (core/task-sections.ts timelineLines). */
function panelTimeline(t: BoardTask, nowMs: number): PanelTimeline[] {
  return t.timeline
    .slice(-TIMELINE_SHOWN)
    .reverse()
    .map(h => {
      const e = timelineEvent(h)
      const at = timelineTime(e.at, nowMs)
      return { mark: e.mark, tone: e.tone, said: e.said, ...(at ? { at } : {}), ...(e.who ? { who: e.who } : {}), ...(e.label ? { label: e.label } : {}), ...(e.result ? { result: e.result } : {}) }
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

type DepIndex = {
  byId: ReadonlyMap<string, BoardTask>
  archivedDone: ReadonlySet<string>
  blocksById: ReadonlyMap<string, string[]>
}

function depIndex(allTasks: readonly BoardTask[], openTasks: readonly BoardTask[], archivedDone: readonly string[] = []): DepIndex {
  const byId = new Map<string, BoardTask>()
  for (const t of allTasks) byId.set(normId(t.id), t)
  const archivedSet = new Set(archivedDone.map(normId))
  const blocksSets = new Map<string, Set<string>>()
  for (const t of openTasks) {
    const selfId = normId(t.id)
    for (const raw of t.after ?? []) {
      const depId = normId(raw)
      if (!depId || depId === selfId) continue
      let set = blocksSets.get(depId)
      if (!set) blocksSets.set(depId, (set = new Set()))
      set.add(t.id)
    }
  }
  const blocksById = new Map<string, string[]>()
  for (const [k, set] of blocksSets) blocksById.set(k, [...set])
  return { byId, archivedDone: archivedSet, blocksById }
}

function taskDeps(t: BoardTask, deps: DepIndex | undefined): Pick<PanelTask, 'after' | 'blocks' | 'afterInfo'> {
  if (!deps) return {}
  const selfId = normId(t.id)
  const after: string[] = []
  const seen = new Set<string>()
  for (const raw of t.after ?? []) {
    const depId = normId(raw)
    if (!depId || depId === selfId || seen.has(depId)) continue
    seen.add(depId)
    after.push(depId)
  }
  const blocks = deps.blocksById.get(selfId)
  const afterInfo: Record<string, PanelDepRef> = {}
  for (const depId of after) {
    const target = deps.byId.get(depId)
    if (target) afterInfo[depId] = { status: target.status, ...(target.title ? { title: target.title } : {}) }
    else if (deps.archivedDone.has(depId)) afterInfo[depId] = { status: 'done' }
    else afterInfo[depId] = { status: 'missing' }
  }
  return {
    ...(after.length ? { after, afterInfo } : {}),
    ...(blocks?.length ? { blocks } : {}),
  }
}

type TrackBoard = { maxMinutes?: number; checker?: unknown; mode?: unknown; working?: readonly { task: string; since?: number | string }[]; runningLanes?: readonly LiveLane[]; page?: TaskPageFacts }
/** T-1917: what the task page's Details rows and Branch section are worked out from (as Claude Code's task page has them). */
type TaskPageFacts = { all: BoardTask[]; archivedDone?: string[]; driving?: boolean; branches?: PaneView['task_branches']; autoRetries?: number; merged?: Record<string, MergedRead> }
/** T-1953: a done task's merged changes as session.ts read them (engine's mergedChanges, for an editor); null: nothing to show */
type MergedRead = Awaited<ReturnType<typeof mergedChanges>>
/** T-1953: the hint under a done task's files on this page, where a click opens the editor's diff */
export const MERGED_HINT = 'Click a file to see its diff · All files'

/** Wide enough that core cuts no Branch title (the webview wraps its own lines). */
const PAGE_COLS = 400

/**
 * T-1917: task `t`'s Details rows and Branch section, core's own: the rows of Claude Code's task page (detailRows, in its
 * order and words) and its Branch section's title and picture (taskSections, from the branch facts the view has).
 */
function taskPage(t: BoardTask, nowMs: number, board: TrackBoard): Pick<PanelTask, 'rows' | 'branch' | 'state' | 'phase' | 'changes'> {
  const p = board.page
  if (!p) return {}
  const detail = { roles: S.roles, kinds: S.kinds, all: p.all, when, nowMs, board: { mode: board.mode, checker: board.checker }, driving: p.driving ?? false, ...(p.archivedDone ? { archivedDone: p.archivedDone } : {}) }
  const full: BoardTask = { ...t, files: t.files ?? [], after: t.after ?? [], details: t.details ?? '' }
  const seg = (s: Seg) => ({ text: s.text, color: s.color, ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}) })
  const rows: PanelDetailRow[] = detailRows(full, detail).map(r => ({ label: r.label, segs: r.segs.map(seg) }))
  // T-1945: the state line of Claude Code's task page (core's taskStateGroups); its note (sessionNote) goes on a line of its own
  const state = taskStateGroups(full, { nowMs, ...(p.autoRetries !== undefined ? { autoRetries: p.autoRetries } : {}) }).map(g => g.map(seg))
  const phase = sessionNote(full, p.driving ?? false, nowMs).trim()
  const facts = p.branches?.[t.id]
  const section = facts ? taskSections(full, { width: PAGE_COLS, nowMs, detail, branch: facts }).find(s => s.id === 'branch') : undefined
  const branch: PanelTaskBranch | undefined = section?.graph ? { title: section.title, ...section.graph } : undefined
  const changes = mergedSection(full, nowMs, detail, p.merged)
  return { rows, state, ...(phase ? { phase } : {}), ...(branch ? { branch } : {}), ...(changes ? { changes } : {}) }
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

function panelTask(t: BoardTask, nowMs: number, checkers: Record<string, string> = {}, deps?: DepIndex, board: TrackBoard = {}): PanelTask {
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

/** The kinds of timeline entry that are news for the owner. */
const NEWS_KINDS: ReadonlySet<string> = new Set(['created', 'merged', 'done', 'failed', 'checker-problems', 'rejected', 'approve-failed', 'stopped'])
/** Outcome news kinds that surface the worker's informational report_result when set on the task. */
const OUTCOME_NEWS_KINDS: ReadonlySet<string> = new Set(['merged', 'done', 'failed', 'rejected', 'approve-failed'])
/** How far back the stream's board news goes. */
export const NEWS_DAYS = 3
const NEWS_MAX = 80

function newsOf(tasks: readonly BoardTask[], nowMs: number, known: ReadonlySet<string>): PanelNews[] {
  const from = nowMs - NEWS_DAYS * 86_400_000
  const out: PanelNews[] = []
  for (const t of tasks) {
    const reportResult = reportResultOf(t)
    // a finished task's timeline is kept in its own part file; the board keeps only its marks (merged, failed)
    const lines = t.timeline?.length ? t.timeline : (viewMarks(t) ?? []).map(m => ({ kind: m.kind, at: m.at, text: m.reason ?? '' }))
    lines.forEach((h, i) => {
      const at = ms(h.at)
      if (at === undefined || at < from || !NEWS_KINDS.has(h.kind)) return
      const tone = isTimelineKind(h.kind) ? TIMELINE_KINDS[h.kind] : 'other'
      // a long command in it (the test command that failed) is the board's own setting, not news
      const why = typeof (h as { result?: unknown }).result === 'string' ? (h as { result: string }).result.replace(/`[^`]{60,}`/g, '`…`') : undefined
      out.push({
        key: `${t.id}:${i}:${h.kind}`,
        task: t.id,
        title: t.title,
        tone: tone === 'good' ? 'good' : tone === 'bad' ? 'bad' : 'other',
        kind: h.kind,
        text: h.text,
        atMs: at,
        ...(why ? { why } : {}),
        ...(reportResult && OUTCOME_NEWS_KINDS.has(h.kind) ? { reportResult } : {}),
        tasks: messageTasks(`${t.title} ${why ?? ''}`, t.id, known),
      })
    })
  }
  return out.sort((a, b) => a.atMs - b.atMs).slice(-NEWS_MAX)
}

type LiveTrains = ReturnType<typeof liveTrains>
type LiveTrain = Parameters<typeof trainRows>[0][number]

/** Wide enough that core's laneLines keeps every part of a lane's second line (the webview cuts it to fit). */
const META_WIDTH = 1000

/** Every train under a lane, at any depth, by its task's id. */
function trainsById(trains: readonly LiveTrain[], out = new Map<string, LiveTrain>()): Map<string, LiveTrain> {
  for (const x of trains) {
    out.set(x.id, x)
    trainsById(x.trains, out)
  }
  return out
}

/** T-1956: a waiting row: core's line, plus the train's uncut title and core's words after the title (its tone `wait`). */
function panelTrain(r: ReturnType<typeof trainRows>[number], byId: ReadonlyMap<string, LiveTrain>): PanelTrain {
  const segs = panelSegs(r.segs)
  const x = r.id ? byId.get(r.id) : undefined
  if (!r.id || !x) return { ...(r.id ? { id: r.id } : {}), depth: r.depth, segs }
  const at = r.segs.findIndex(s => s.tone === 'wait')
  const state = panelSegs(at < 0 ? r.segs.slice(r.segs.findIndex(s => s.text === r.id) + 1) : r.segs.slice(at + 1))
  return { id: r.id, depth: r.depth, segs, title: x.title, ...(state.length ? { state } : {}) }
}

function panelLane(l: ReturnType<typeof liveLanes>[number], t: BoardTask | undefined, nowMs: number, trains: readonly LiveTrain[] = []): PanelLane {
  const now = t ? taskSessions(t).find(x => x.running) : undefined
  const reportResult = reportResultOf(t)
  // T-1789: the Live tab's second line ("try 4/4 · ⏱ 41m · ⌀ 7.3M (7.6×median) · …  bug"), drawn by core's laneLines;
  // T-1792: a merged lane's too, without its "merged 3m ago" (noTime: the client draws the time as it passes)
  const meta = panelSegs(laneLines(l, liveLayout([l], l.stations, META_WIDTH), { nowMs, frame: 0, steady: true, ...(l.done ? { noTime: true } : {}) })[1])
  // T-1907: the running-agents strip's word for it: core's label of the stage it runs at (an agent on it, tests, merging)
  const runs = !l.done && l.station !== 'you' && l.station !== 'done' && (l.agent || l.station === 'tests' || (l.station === 'queue' && !l.place))
  const running = runs ? LANE_STAGES.find(s => s.id === l.station)?.label : undefined
  // T-1951: and its stage's icon, the one Claude Code's band shows (rowMark: the check step's icon, else ▶)
  const icon = running && t ? rowMark(t, nowMs) : undefined
  // T-1792: the tasks waiting on it, as the Live tab hangs them under its lane (same depth limit, "+N more waiting")
  const byId = trainsById(trains)
  const waiting = l.done ? [] : trainRows(trains, META_WIDTH).map(r => panelTrain(r, byId))
  return {
    id: l.id,
    title: l.title,
    kind: l.kind === 'change' ? '' : l.kind,
    stations: l.stations,
    at: l.at,
    skipped: l.skipped ?? [],
    ...(l.sinceMs !== undefined ? { sinceMs: l.sinceMs } : {}),
    tryNo: l.tryNo,
    tries: l.tries,
    ...(l.tokens ? { tokens: l.tokens } : {}),
    ...(l.station === 'queue' && l.place ? { place: l.place } : {}),
    ...(meta.length ? { meta } : {}),
    ...(waiting.length ? { waiting } : {}),
    agent: l.agent,
    ...(running ? { running } : {}),
    ...(icon ? { icon } : {}),
    ...(now ? { agentId: now.agent } : {}),
    ...(l.done ? { doneMs: l.done.atMs } : {}),
    ...(l.done && l.size ? { size: laneSize(l.size) } : {}),
    ...(reportResult ? { reportResult } : {}),
  }
}

/** T-1888: core's stage list as the webview draws it: each stage's word and its header names, widest first ("work✧", "wrk✧", "w✧"). */
const PANEL_STAGES: PanelStage[] = LANE_STAGES.map(s => ({ id: s.id, label: s.label, names: STAGE_LABEL_SETS.slice(0, 3).map(set => set[s.id]), agent: s.agent }))

function panelOrgMem(notes: OrgMemNote[], file: string): PanelOrgMem {
  return {
    file,
    max: ORG_MEM_MAX_LINES,
    title: ORG_MEM_TITLE,
    subtitle: ORG_MEM_SUBTITLE,
    about: orgMemAbout(file),
    empty: ORG_MEM_EMPTY,
    topics: orgMemTopicCounts(notes),
    notes: notes.map(x => ({ ...x, key: orgMemNoteKey(x.text), head: orgMemNoteHead(x), ask: orgMemDeleteAsk(x, file) })),
  }
}

function panelIdle(view: Parameters<typeof liveIdleFacts>[0], nowMs: number): PanelIdle {
  const f = liveIdleFacts(view, nowMs)
  const hint = f.kind === 'done' ? liveIdle(view, nowMs, Infinity)[1] : undefined
  return { kind: f.kind, text: f.text, ...(hint ? { hint } : {}), next: f.next, more: f.more }
}

/**
 * T-1770: the Live tab's next up (core's liveTrains), a stuck task marked "waits T-3, failed". T-1792: the tasks hung
 * under a running lane show there (PanelLane.waiting), so they are not in "+N more"; those under a lane at the "you"
 * station are, as the Running view leaves that lane out.
 */
function panelUpNext(t: LiveTrains, lanes: readonly { id: string; station: string }[], todo: readonly { id: string }[]): PanelUpNext {
  const count = (xs: readonly LiveTrain[]): number => xs.reduce((n, x) => n + 1 + count(x.trains), 0)
  const unshown = lanes.filter(l => l.station === 'you').reduce((n, l) => n + count(t.lanes[l.id] ?? []), 0)
  const more = t.more + unshown
  // the first task "+N more" counts: a todo task neither in the list nor hung under a lane the Running view shows
  const skip = new Set(t.next.map(x => x.id))
  const hang = (xs: readonly LiveTrain[]): void => xs.forEach(x => (skip.add(x.id), hang(x.trains)))
  for (const l of lanes) if (l.station !== 'you') hang(t.lanes[l.id] ?? [])
  const firstMore = more > 0 ? todo.find(x => !skip.has(x.id))?.id : undefined
  return { tasks: t.next.map(x => ({ id: x.id, title: x.title, ...(x.stuck.length ? { stuck: `waits ${x.stuck.map(s => `${s.id}, ${s.status}`).join('; ')}` } : {}) })), more, ...(firstMore ? { firstMore } : {}) }
}

/**
 * T-1790: the Now line (core's liveNowSegs) without its "Now: " label and mode line: the agents at work out of
 * max_parallel (liveHeader's count), and the scout part after the mode line's " · " gap.
 */
function panelNow(view: Parameters<typeof liveLanes>[0] & { max_parallel?: number }, lanes: ReturnType<typeof liveLanes>, scouts: readonly SymccScout[], nowMs: number): PanelNow {
  const tail = liveNowSegs({ ...view, scouts }, lanes, nowMs).slice(2)
  return {
    busy: lanes.filter(l => l.agent).length,
    max: view.max_parallel ?? emptyBoard().max_parallel,
    scouts: (tail[0]?.text.trim() === '·' ? tail.slice(1) : tail).map(x => ({ text: x.text, tone: x.tone })),
  }
}

/** Live pieces as the panel's, the first one's leading blanks off (the client lays the rows out, not spaces). */
function panelSegs(xs: readonly LiveSeg[]): PanelSeg[] {
  return xs.map((x, i) => ({ text: i ? x.text : x.text.replace(/^\s+/, ''), tone: x.tone })).filter(x => x.text)
}

/** Claude Code's Branches section (core's liveBranchBlocks) in its widest wording: the client cuts what doesn't fit. */
function panelBranches(view: Parameters<typeof liveBranchBlocks>[0], nowMs: number): PanelBranches[] {
  return liveBranchBlocks(view, nowMs, 200).map(b => ({
    ...(b.repoHead ? { repo: panelSegs(b.repoHead) } : {}),
    name: b.name,
    commits: b.commits.length,
    right: b.right,
    drops: b.drops,
    rows: b.rows.map(r => ({ ...(r.id ? { id: r.id } : {}), kind: r.kind, ...(r.cells.length ? { cells: r.cells } : {}), segs: panelSegs(r.label), ...(r.tone === 'dim' ? { dim: true as const } : {}) })),
  }))
}

/** Claude Code's Today section (core's liveTodayRows) for each of its ranges, so the client switches without asking;
 *  T-1897: each starts with core's Now row (`now`, liveNowSegs without its label), which the client draws from `PanelView.now`. */
function panelToday(view: Parameters<typeof liveTodayRows>[0], nowMs: number, now: readonly LiveSeg[]): PanelToday[] {
  const offset = localOffset(nowMs)
  return TODAY_RANGES.map(r => ({ range: r.range, label: r.label, name: r.name, rows: liveTodayRows(view, nowMs, offset, r.range, now).map(x => ({ key: x.key, label: x.label, segs: panelSegs(x.segs), ...(x.chart ? { chart: x.chart } : {}), ...(x.bar ? { bar: x.bar } : {}) })) }))
}

/** Another window drives the board and this one is on: the board's notice and its Drive here button; none while this
 *  window drives, and none before the first publish says (driving unknown). */
function followsOf(v: PaneView, name: string, nowMs: number): PanelFollows | undefined {
  if (!showsDriveButton(v, v.driving ?? true)) return undefined
  return { parts: driveNoticeParts(v.tasks ?? [], nowMs, name, Infinity, v.driver), button: DRIVE_HERE_LABEL.replace(/\s*\(\w\)$/, ''), command: `${name}-drive` }
}

/** `tasks` with its backlog tasks newest first, as Claude Code's board lists them (core/days.ts boardSections); every
 *  other task keeps its place. */
function backlogNewestFirst(tasks: BoardTask[]): BoardTask[] {
  const backlog = tasks.filter(t => t.status === 'backlog').sort(newestFirst as (a: SymccTask, b: SymccTask) => number)
  let i = 0
  return tasks.map(t => (t.status === 'backlog' ? backlog[i++]! : t))
}

/** T-1937: the task page's ‹ › and "N of M" in core's words: the pieces core's page header (whereLine) draws on
 *  Claude Code's task page, its numbers made `{n}` and `{of}` for the webview to fill in. */
export function pageNav(): PanelPageNav {
  const [prev, place, next] = whereLine('tasks', '', { n: 1, of: 2, prev: '', next: '' }, 0).right
  return {
    prev: prev!.text,
    next: next!.text,
    place: place!.text
      .trim()
      .replace(/^1(?!\d)/, '{n}')
      .replace(/(?<!\d)2$/, '{of}'),
  }
}
const PAGE_NAV = pageNav()

/**
 * The panel's view of published view `v` at `nowMs`. `changes` holds the changed files of each task in review (read
 * with git by the caller, see session.ts); `project` is the project folder's name; `name` the plugin's (its commands'
 * prefix); `orgMem` org-mem's notes and file (src/engine/app/org-mem.ts orgMemNow, also read by the caller); `checkers` the
 * texts of the checker reports (checkerOf) read so far, by file; `scoutRuns` each scout's recent runs (panelScoutRuns,
 * read by the caller; else the view's own scout_runs), for its page; `merged` the done tasks' merged changes read so far
 * (session.ts, engine's mergedChanges), for their Changes sections (a done task left out: not read yet).
 */
export function panelView(v: PaneView, o: { project: string; dir: string; nowMs: number; name?: string; changes?: Record<string, DiffFile[]>; orgMem?: { notes: OrgMemNote[]; file: string }; checkers?: Record<string, string>; scoutRuns?: ScoutRuns; merged?: Record<string, MergedRead> }): PanelView {
  const nowMs = o.nowMs
  const follows = followsOf(v, o.name ?? DEFAULT_NAME, nowMs)
  const tasks = (v.tasks ?? []) as BoardTask[]
  // T-1928: the ids a chat message's chips may name: the board's tasks and the archive's
  const taskIds = [...new Set([...tasks.map(t => t.id), ...(v.archived_done ?? [])])]
  const questions = (v.questions ?? []).filter(q => isOpenQuestion(q))
  const needs: PanelNeed[] = [
    ...questions.map((q): PanelNeed => ({ id: q.id, kind: 'question', title: q.text, meta: meta(q.id, q.notice ? 'notice from the lead' : 'question from the lead', isMultiPick(q) ? 'pick one or more' : undefined), choices: q.notice ? [...q.options] : [...q.options, 'Answer…'], ...(isMultiPick(q) ? { multiSelect: true as const } : {}), actions: [], ...(ms(q.asked_at) !== undefined ? { sinceMs: ms(q.asked_at)! } : {}) })),
    ...tasks.filter(t => needsYou(t, nowMs)).sort(newestFirst as (a: SymccTask, b: SymccTask) => number).map(t => taskNeed(t, v, o.changes ?? {})),
  ]
  const asks = chatAsks(needs, v, tasks, nowMs)
  const view = { tasks, checker: v.checker, auto_retries: v.auto_retries, max_parallel: v.max_parallel, mode: v.mode, ...(v.archived_done ? { archived_done: v.archived_done } : {}) }
  const byId = new Map(tasks.map(t => [t.id, t]))
  const runningLanes = liveLanes(view, nowMs)
  const trains = liveTrains(view, nowMs, runningLanes)
  const lanes = [...runningLanes.map(l => panelLane(l, byId.get(l.id), nowMs, trains.lanes[l.id])), ...liveFinishedLanes(view, nowMs).map(l => panelLane(l, byId.get(l.id), nowMs))]
  const branches = panelBranches({ ...view, ...(v.branches ? { branches: v.branches } : {}) }, nowMs)
  const today = panelToday({ tasks, ...(v.today_team ? { today_team: v.today_team } : {}), ...(v.archived ? { archived: v.archived } : {}) }, nowMs, liveNowSegs({ ...view, scouts: v.scouts ?? [] }, runningLanes, nowMs).slice(1))
  const sections = panelSections(tasks, nowMs, localOffset(nowMs))
  const done = [...sections.doneToday, ...sections.doneDays.flatMap(day => day.tasks)]
  const doneIds = new Set(done.map(t => t.id))
  const droppedIds = new Set(sections.dropped.map(t => t.id))
  let doneIndex = 0
  let droppedIndex = 0
  const open = backlogNewestFirst(
    tasks
      .filter(t => !isFinished(t) || doneIds.has(t.id) || droppedIds.has(t.id))
      .map(t => (t.status === 'dropped' ? sections.dropped[droppedIndex++]! : t.status === 'done' ? done[doneIndex++]! : t)),
  )
  const next = tasks.filter(t => t.status === 'todo').sort(byRunOrder)
  const deps = depIndex(tasks, open, v.archived_done ?? [])
  const rowBoard: TrackBoard = { ...(typeof v.max_minutes === 'number' ? { maxMinutes: v.max_minutes } : {}), checker: v.checker, mode: v.mode, working: v.working, runningLanes, page: { all: tasks.map(x => ({ ...x, files: x.files ?? [], after: x.after ?? [] })), driving: v.driving ?? S.driving, ...(typeof v.auto_retries === 'number' ? { autoRetries: v.auto_retries } : {}), ...(v.archived_done ? { archivedDone: v.archived_done } : {}), ...(v.task_branches ? { branches: v.task_branches } : {}), ...(o.merged ? { merged: o.merged } : {}) } }
  const doneDays: PanelDoneDay[] = sections.doneDays.map(day => ({ day: day.day, label: day.label, tasks: day.tasks.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)) }))
  const rawScouts = sortScouts(v.scouts ?? [])
  const rows = scoutListRows(rawScouts, nowMs, Number.MAX_SAFE_INTEGER, 0)
  const allRuns = o.scoutRuns ?? (v as { scout_runs?: ScoutRuns }).scout_runs ?? {}
  const scouts = rawScouts.map(
    (s: SymccScout, i: number): PanelScout => {
      const r = rows[i]!
      const last = r.last.trim()
      const state = r.state.trim()
      const found = foundBadge(last, r.lastTone)
      const row = { mark: r.icon, every: r.every.trim(), state, ...(found ? { found } : {}) }
      const runs = panelRuns(Array.isArray(allRuns[s.name]) ? allRuns[s.name] : undefined, nowMs)
      const problem = s.running ? '' : scoutLastRunProblem([...(allRuns[s.name] ?? [])].reverse().map(x => x.run))
      return {
      name: s.name,
      ...(s.summary ? { summary: s.summary } : {}),
      every: onDemand(s) ? 'on demand' : everyText(s.every_minutes, s.cron),
      running: !!s.running,
      paused: !!s.paused,
      ...(ms(s.last_run) !== undefined ? { lastRunMs: ms(s.last_run)! } : {}),
      ...(ms(s.next_run) !== undefined ? { nextRunMs: ms(s.next_run)! } : {}),
      ...(s.last_report ? { lastReport: s.last_report } : {}),
      ...(s.warning ? { warning: s.warning } : {}),
      everyMinutes: onDemand(s) ? 0 : s.every_minutes,
      ...(s.cron ? { cron: s.cron } : {}),
      ...(s.model ? { model: s.model } : {}),
      ...(s.projects?.length ? { projects: [...s.projects] } : {}),
      file: scoutFile(s.name, o.name ?? DEFAULT_NAME),
      ...(last ? { last, lastTone: r.lastTone } : {}),
      row,
      ...(r.stateTone === 'warning' && state ? { bad: state } : {}),
      ...(s.prompt?.trim() ? { prompt: s.prompt.trim() } : {}),
      ...(runs.length ? { runs } : {}),
      ...(problem ? { problem } : {}),
      }
    },
  )
  const off = v.on_here === false ? (v.off_here === 'new' ? 'symcc is not set up in this project yet.' : typeof v.off_here === 'string' ? v.off_here : 'symcc is off in this project.') : undefined
  return {
    on: v.on_here !== false,
    ...(off ? { off } : {}),
    project: o.project,
    branch: v.home_branch ?? '',
    mode: v.mode,
    modes: (['paused', 'review', 'auto'] as const).map(m => ({ mode: m, name: MODE_NAME[m], meaning: MODE_MEANING[m] })),
    maxParallel: v.max_parallel ?? 0,
    needs,
    asks,
    lanes,
    stages: PANEL_STAGES,
    laneColumns: liveColumns(runningLanes, v.checker === true) as PanelStation[],
    next: next.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)),
    tasks: open.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)),
    doneToday: sections.doneToday.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)),
    doneDays,
    news: newsOf(tasks, nowMs, new Set(taskIds)),
    scouts,
    counts: {
      needs: needs.length,
      running: lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you').length,
      next: next.length,
      doneToday: sections.doneToday.length,
      backlog: tasks.filter(t => t.status === 'backlog').length,
    },
    idle: panelIdle(view, nowMs),
    upNext: panelUpNext(trains, runningLanes, next),
    now: panelNow(view, runningLanes, v.scouts ?? [], nowMs),
    pageNav: PAGE_NAV,
    ...(branches.length ? { branches } : {}),
    today,
    orgMem: panelOrgMem(o.orgMem?.notes ?? [], o.orgMem?.file ?? `${o.dir}/org-mem.md`),
    ...(v.branch_note ? { note: v.branch_note } : {}),
    taskIds,
    ...(follows ? { follows } : {}),
    dir: o.dir,
    nowMs,
  }
}
