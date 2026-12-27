// The board panel's view for the Cursor extension, worked out from the view each publish hands the host
// (app/lead.ts publish -> ui.panel.updateView): what needs the owner, the running lanes, the tasks, today's news and
// the scouts, in the board's own words. The webview only draws it; every rule about what a task needs lives in core/.
import type { SymccTask, PaneView, Host, ScoutRuns } from '../../engine/engine'
import { memoryPage } from '../../engine/engine'
import { scoutListRows, scoutButtons, scoutSourceText, scoutSourceTone, type ViewScout, sortScouts, scoutRunLine, scoutRunTasks, scoutOutcomeTone, scoutLastRunProblem, loadScoutRunHistory, VIEW_RUNS_KEPT, S } from '../../engine/engine'
import { type BoardTask, type DiffFile, isFinished, needsYou, newestFirst, liveLanes, liveFinishedLanes, onDemand, everyText, scoutFile, TIMELINE_KINDS, isTimelineKind, MODE_NAME, MODE_MEANING, driveNoticeParts, showsDriveButton, DRIVE_HERE_LABEL, DEFAULT_NAME, isMultiPick, isOpenQuestion, viewMarks, byRunOrder, liveTrains, type OrgMemNote, panelSections, localOffset, liveNowSegs, liveColumns, messageTasks, whereLine, BACK_ARROW, backText, type PageFrom, bandItems, bandNote } from '../../engine/engine'
import type { PanelBandRow, PanelDoneDay, PanelFollows, PanelNeed, PanelNews, PanelScout, PanelScoutRun, PanelStation, PanelView, PanelPageNav, BoardPage } from './protocol'
import { ms, meta, reportResultOf, taskNeed, chatAsks, depIndex, type TrackBoard, type MergedRead, panelTask, isSentBack, sentBackTries, latestTry, tryRowsOf, SENT_BACK_MARK } from './view-task'
import { panelLane, PANEL_STAGES, panelOrgMem, panelIdle, panelUpNext, panelNow, panelBranches, panelToday } from './view-live'
export { checkerOf, statusWord, taskSessions, TIMELINE_SHOWN, CHECKER_SHOWN_CHARS, MERGED_HINT } from './view-task'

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
    const facts = (h: (typeof lines)[number]) => h as { try?: number; reason?: string }
    // T-2020: a send-back is one line, the try's (reason 'checker'); the checker's own line of that try is not repeated.
    // A last try the checker failed is no send-back: its lines stay failed, as before
    const fl = lines.map(h => ({ kind: h.kind, ...facts(h) }))
    const latest = latestTry(t, fl)
    const sentBack = sentBackTries(t, fl)
    const backs = (h: (typeof lines)[number]) => isSentBack({ kind: h.kind, ...facts(h) }, sentBack, latest)
    const sentTries = new Set(lines.filter(h => h.kind === 'failed' && facts(h).reason === 'checker' && backs(h)).map(h => facts(h).try ?? latest))
    const rows = sentBack.size ? tryRowsOf(t) : undefined
    lines.forEach((h, i) => {
      const at = ms(h.at)
      if (at === undefined || at < from || !NEWS_KINDS.has(h.kind)) return
      if (h.kind === 'checker-problems' && sentTries.has(facts(h).try ?? latest)) return
      const tone = isTimelineKind(h.kind) ? TIMELINE_KINDS[h.kind] : 'other'
      // a long command in it (the test command that failed) is the board's own setting, not news
      const said = typeof (h as { result?: unknown }).result === 'string' ? (h as { result: string }).result.replace(/`[^`]{60,}`/g, '`…`') : undefined
      const back = backs(h)
      const row = back ? rows?.get(facts(h).try ?? latest) : undefined
      const sent = back ? { mark: SENT_BACK_MARK, ...(row?.ended ? { word: row.ended } : {}) } : undefined
      const why = row?.finding || said
      out.push({
        key: `${t.id}:${i}:${h.kind}`,
        task: t.id,
        title: t.title,
        tone: sent ? 'warn' : tone === 'good' ? 'good' : tone === 'bad' ? 'bad' : 'other',
        kind: h.kind,
        text: h.text,
        atMs: at,
        ...(sent ?? {}),
        ...(why ? { why } : {}),
        ...(reportResult && OUTCOME_NEWS_KINDS.has(h.kind) ? { reportResult } : {}),
        tasks: messageTasks(`${t.title} ${why ?? ''}`, t.id, known),
      })
    })
  }
  return out.sort((a, b) => a.atMs - b.atMs).slice(-NEWS_MAX)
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

/** T-2022: the board's tabs as core's page header names them; its Now pane sits under the Chat tab. */
const BACK_FROM: Record<BoardPage, PageFrom> = { now: 'chat', board: 'tasks', trees: 'worktrees', scouts: 'scouts', memory: 'memory', settings: 'settings', guide: 'guide' }
/** T-1937: the task page's ‹ › and "N of M" in core's words: the pieces core's page header (whereLine) draws on
 *  Claude Code's task page, its numbers made `{n}` and `{of}` for the webview to fill in. */
export function pageNav(): PanelPageNav {
  const [prev, place, next] = whereLine('tasks', '', { n: 1, of: 2, prev: '', next: '' }, 0).right
  const back = Object.fromEntries(Object.entries(BACK_FROM).map(([p, from]) => [p, `${BACK_ARROW}${backText(from)}`])) as Record<BoardPage, string>
  return {
    prev: prev!.text,
    next: next!.text,
    place: place!.text
      .trim()
      .replace(/^1(?!\d)/, '{n}')
      .replace(/(?<!\d)2$/, '{of}'),
    back,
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
  const driving = v.driving ?? S.driving
  const band = bandItems(view, nowMs, undefined, t => bandNote(t, nowMs, undefined, driving)).map((x): PanelBandRow => ({ id: x.id, title: x.title, kind: x.kind, icon: x.icon, state: x.kind === 'run' ? (x.sinceMs !== undefined ? (x.tries ?? '') : (x.forms[0] ?? '')) : (x.forms[0] ?? ''), ...(x.sinceMs !== undefined ? { sinceMs: x.sinceMs } : {}), tail: x.tail }))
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
  // T-2036: done tasks are in `tasks` already; the done groups carry only their ids
  const doneDays: PanelDoneDay[] = sections.doneDays.map(day => ({ day: day.day, label: day.label, ids: day.tasks.map(t => t.id) }))
  const rawScouts = sortScouts(v.scouts ?? [])
  const rows = scoutListRows(rawScouts, nowMs, Number.MAX_SAFE_INTEGER, 0)
  const allRuns = o.scoutRuns ?? (v as { scout_runs?: ScoutRuns }).scout_runs ?? {}
  const scouts = rawScouts.map(
    (s: ViewScout, i: number): PanelScout => {
      const r = rows[i]!
      const last = r.last.trim()
      const state = r.state.trim()
      const found = foundBadge(last, r.lastTone)
      const row = { mark: r.icon, every: r.every.trim(), state, ...(found ? { found } : {}), ...(r.from.trim() ? { from: r.from.trim() } : {}) }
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
      // a built-in scout has no file in the project (its file is in the plugin; an edit writes the project's one)
      ...(s.source === 'built-in' ? {} : { file: scoutFile(s.name, o.name ?? DEFAULT_NAME) }),
      ...(s.source ? { source: scoutSourceText(s), sourceTone: scoutSourceTone(s) } : {}),
      ...(scoutButtons(s).some(b => b.id === 'scout-reset') ? { canReset: true } : {}),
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
    band,
    stages: PANEL_STAGES,
    laneColumns: liveColumns(runningLanes, v.checker === true) as PanelStation[],
    next: next.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)),
    tasks: open.map(t => panelTask(t, nowMs, o.checkers, deps, rowBoard)),
    doneToday: sections.doneToday.map(t => t.id),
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
    ...memoryOf(v.lead_rules, o.orgMem?.notes ?? []),
    orgMem: panelOrgMem(o.orgMem?.notes ?? [], o.orgMem?.file ?? `${o.dir}/org-mem.md`),
    ...(v.branch_note ? { note: v.branch_note } : {}),
    taskIds,
    ...(follows ? { follows } : {}),
    dir: o.dir,
    nowMs,
  }
}

/** T-2084: the Memory page's frame and its Lead rules part (core's memoryPage); an empty lead.md says so on the page. */
function memoryOf(rules: PaneView['lead_rules'], notes: readonly OrgMemNote[]): Pick<PanelView, 'leadRules' | 'memory'> {
  const page = memoryPage(rules, notes)
  return { leadRules: page.parts[0].rules, memory: { title: page.title, parts: page.parts.map(({ key, title, about, count }) => ({ key, title, about, count })), summary: page.summary } }
}
