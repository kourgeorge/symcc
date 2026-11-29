// The Tasks view of the board panel: sections, rows and key hints; and the workers and scouts of the line above the prompt.
import type { SymccMode, SymccScout, SymccStatus, SymccTask } from '../../types'
import { openAfter } from './archive'
import { asBlockers, byRunOrder, type BoardTask, type CheckStep, type TurnStep, emptyBoard, OPEN, intoOf, isFinished, hasMergedChanges, workflowOf, kindOf, STATUS_WORD, waitsForFiles } from './board-file'
import { asksMoreTime, needsYou, needsYouFirst } from './commands'
import { boardSections, type DayGroup, dayLabel, dayOf, localOffset, taskDay } from './days'
import { approveRunning, checkStepNow, finishingNow, shownStatus } from './lead'
import { originOf } from './origin'
import { askText } from './questions'
import { isAnswered, OVERTIME_OPTIONS, overtimeQuestion, timeLimitOf } from './task'
import { waitFilesNote } from './review'
import { kindMark } from './kinds'
import { roleOf, tryTag } from './roles'
import { onDemand } from './scouts'
import { fmtDuration, runMs, sumRuns } from './runs'
import { ellipsis, num } from './text'
import { whyFailed } from './failure'
import { canRunNow, RUN_NOW_KEY, RUN_NOW_LABEL, RUN_NOW_WORD } from './run-now'
import { statusMark, wrapSegs } from './details'
import { type PhaseStage, type PhaseTask, stageStep, taskPhase } from './phase'

export * from './failure'

/** The pages of the board panel (every board: the terminal panel, VS Code's side panel, OpenCode's panel): the four
 *  tabs' lists, the lists under Settings (Roles, Kinds), the Organizational memory page (opened from the Live tab),
 *  and the pages of one thing. */
export type BoardPage =
  | 'tasks' | 'live' | 'scouts' | 'settings' | 'roles' | 'kinds' | 'orgmem'
  | 'task' | 'question' | 'scout' | 'scout-run' | 'scout-edit' | 'role' | 'role-edit' | 'role-prompt' | 'kind' | 'kind-edit'

/** The pages that list things, and so show the board header. */
const HEADER_PAGES: ReadonlySet<BoardPage> = new Set(['tasks', 'live', 'scouts', 'settings', 'roles', 'kinds'])

/** Whether page `p` shows the board header (the banner with its tests/limits line and drive warning, then the tabs
 *  row), on every board (the terminal panel, VS Code, OpenCode): only the lists show it (Live, Tasks, Scouts, Settings,
 *  and Settings' Roles and Task types lists). A page you open (a task, a question, a scout, a scout's run or edit, a role,
 *  a kind, a role's prompt, and since T-704 the Organizational memory page opened from the Live tab) starts with its
 *  own title instead; its footer and buttons stay. */
export const showsHeader = (p: BoardPage): boolean => HEADER_PAGES.has(p)

/** A section's header in the board panel: "▸ Done (42)" folded, "▾ Done (42)" open; with `opened` left out (a section
 *  that is always open, like "Doing") there is no arrow: "Doing (1)". */
export const sectionHeader = (label: string, n: number, opened?: boolean): string => `${opened === undefined ? '' : opened ? '▾ ' : '▸ '}${label} (${n})`

/** The backlog group's row in the board panel: "▸ Backlog (3)", "▾ Backlog (3)" when opened. */
export const backlogLabel = (n: number, opened = false): string => sectionHeader('Backlog', n, opened)

/** How many backlog items the board panel lists before a "… N more" line. */
export const BACKLOG_SHOWN = 5
/** The backlog section's header in the board panel, folded by default: "▸ Backlog (3)", "▾ Backlog (3)" when opened. */
export const backlogHeader = (n: number, opened = false): string => backlogLabel(n, opened)
/** The line under the first BACKLOG_SHOWN backlog items when there are more. */
export const backlogMoreLabel = (more: number): string => `… ${more} more (Enter to show all)`

/** The two secondary-color (inactive) lines shown in the board panel when nothing needs the owner, runs or waits to run. */
export const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/** The bold label over the board panel's NEEDS YOU section; doing and to-do tasks follow as one untitled list. */
export const SECTION_LABEL = { needsYou: 'NEEDS YOU' } as const

/** What the next scout run is: "secrets in 38m", "secrets now", "running: secrets", or '' when none is planned.
 *  Paused scouts and scouts that run only on demand (every_minutes 0) are skipped. */
export function nextScoutText(scouts: (Pick<SymccScout, 'name' | 'running' | 'next_run' | 'paused'> & { every_minutes?: number })[], nowMs: number): string {
  const running = scouts.find(s => s.running)
  if (running) return `running: ${running.name}`
  const next = scouts
    .filter(s => !s.paused && !(s.every_minutes !== undefined && onDemand({ every_minutes: s.every_minutes })))
    .map(s => ({ name: s.name, at: Date.parse(s.next_run ?? '') }))
    .filter(s => Number.isFinite(s.at))
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name))[0]
  if (!next) return ''
  return next.at <= nowMs ? `next: ${next.name} now` : `next: ${next.name} in ${fmtDuration(next.at - nowMs)}`
}

/** What the workers and scouts part of the line above the prompt needs. Busy workers are the tasks being worked on;
 *  a doing task whose work symcc is checking and merging now (see finishingNow) is counted at its step, not as a worker. */
export type CrewBoard = { mode?: SymccMode; plan_mode?: boolean; max_parallel?: number; tasks: (Pick<BoardTask, 'status' | 'live'> & Partial<Pick<BoardTask, 'live'>>)[]; scouts: (Pick<SymccScout, 'name' | 'running' | 'next_run' | 'paused'> & { every_minutes?: number })[] }

/** The check steps in the order a task goes through them, and how the line above the prompt counts each: "1 in checker". */
const CREW_STEPS = ['prep', 'checker', 'queue', 'test', 'merge'] as const
const CREW_STEP_WORD: Record<(typeof CREW_STEPS)[number], string> = { prep: 'in prep', checker: 'in checker', queue: 'in queue', test: 'testing', merge: 'merging' }

/** The workers and scouts, each '' when there is nothing to say: `workers` "1/3 workers", then the tasks symcc
 *  checks and merges counted by their step in pipeline order, "1 in prep · 1 in checker · 1 in queue · 1 testing · 1 merging" (each left out while there are none: "all done" or the counts already say so), `scouts` "5 scouts", and `next` "next: gaps-bot in 1h 00m" or
 *  "running: gaps-bot" (no "next" in plan mode or board mode paused, as no scout starts then). */
export function crewParts(c: CrewBoard, nowMs: number): { workers: string; scouts: string; next: string } {
  const finishing = c.tasks.filter(t => finishingNow(t, nowMs))
  const busy = c.tasks.filter(t => t.status === 'doing').length - finishing.length
  // each finishing task (and an approved task in review whose approve runs, approveRunning) counts at its real step;
  // one with no fresh check step yet is in prep
  const counts: Partial<Record<PhaseStage, number>> = {}
  for (const t of [...finishing, ...c.tasks.filter(t => approveRunning(t, nowMs))]) {
    const st = taskPhase(t, nowMs).stage
    const at = st && st !== 'worker' ? st : 'prep'
    counts[at] = (counts[at] ?? 0) + 1
  }
  const steps = CREW_STEPS.filter(s => counts[s]).map(s => `${counts[s]} ${CREW_STEP_WORD[s]}`)
  const n = c.scouts.length
  const running = c.scouts.find(s => s.running)
  const next = !n ? '' : running ? `running: ${running.name}` : c.plan_mode || c.mode === 'paused' ? '' : nextScoutText(c.scouts, nowMs)
  const workers = [busy ? `${busy}/${c.max_parallel ?? emptyBoard().max_parallel} workers` : '', ...steps].filter(Boolean).join(' · ')
  return { workers, scouts: !n ? '' : n === 1 ? '1 scout' : `${n} scouts`, next }
}

/** Builds a line with the workers and scouts in it (`build` gets the workers text and the scouts text) so it fits in
 *  `width` columns: the full line, else without the "(next: …)" part, else without the scouts. When even that is
 *  too long it is given back as it is (Claude Code cuts it). No `crew`: the line without them. */
export function withCrew(build: (workers: string, scouts: string) => string, crew: CrewBoard | undefined, nowMs: number, width = Infinity): string {
  if (!crew) return build('', '')
  const p = crewParts(crew, nowMs)
  const tries = [build(p.workers, p.next ? `${p.scouts} (${p.next})` : p.scouts), build(p.workers, p.scouts), build(p.workers, '')]
  return tries.find(t => t.length <= width) ?? tries[tries.length - 1]!
}

/** The status column of a task whose worker ran over its time limit while the owner is asked for more time. */
export const MORE_TIME_CELL = 'more time?'

/** The short word every board view (terminal list, band, VS Code, OpenCode, text board) shows for each check step:
 *  "prep" for symcc's own pre-merge step, "checker" only while a checker agent runs (the checker setting). */
export const STEP_WORD: Record<CheckStep, string> = { prep: 'prep', testing: 'test', checker: 'checker', queue: 'queue', merging: 'merge' }

/** The row icon of a task waiting for its turn in the merge line (its check step is "queue"): "⧗ 2h5m". */
export const IN_LINE_ICON = '⧗'

/** The one-column icon every row view (band, terminal list, VS Code list, OpenCode band and panel, the lead's text
 *  board) shows in place of the mark ▶ and the step word while a task is in a check step: "⌕ 5m", not "▶ checker 5m".
 *  The word (STEP_WORD) stays on the task page and in the notes; STEP_LEGEND explains the icons. */
export const STEP_ICON: Record<CheckStep, string> = { prep: '✎', testing: '⊛', checker: '⌕', queue: IN_LINE_ICON, merging: '⇢' }

/** What the row of an approved task in review says while its approve runs (approveRunning), in place of "Enter to review". */
export const APPROVED_NOTE = 'approved, merging'

/** The one-line legend of the row icons (task page and guide). */
export const STEP_LEGEND = `▶ working · ${IN_LINE_ICON} queue · ${STEP_ICON.prep} prep · ${STEP_ICON.testing} test · ${STEP_ICON.checker} checker · ${STEP_ICON.merging} merge`

/** The mark at the front of a task's row: ⧗ while it waits in the merge line, its step's icon (STEP_ICON) during a
 *  check step, else its own mark (statusMark: ▶ while its worker works). */
export function rowMark(t: Pick<SymccTask, 'status'> & { note?: string; runs?: readonly unknown[]; attempts?: number } & Pick<BoardTask, 'live'>, nowMs: number): string {
  const step = stageStep(taskPhase(t as PhaseTask, nowMs).stage)
  return step ? STEP_ICON[step] : statusMark(t)
}

/**
 * The one small set of notes a task shows between its hand-back (or the owner's approve, or "your files are clear") and its
 * merge, the same in every board view (terminal list, band, VS Code, OpenCode, text board):
 * - while it waits for its merge turn (its check step "queue"): "queue (n)" (inLineNote, in board-file.ts);
 * - during its turn, the note of its step: prep, test, merge (and checker, only while a checker agent runs);
 * - once the turn is over, how it went: merged (done), failed with the reason, waiting for your files (waitFilesNote), or in review.
 */
export const STEP_NOTE: Record<TurnStep, string> = {
  prep: 'preparing to merge: committing and checking files',
  testing: 'running the tests',
  checker: 'a checker agent is trying to break it before it merges',
  merging: 'merging',
}

/** The note of a finished task in symcc's own pre-merge step (step "prep"); set at the hand-back and on approve. */
export const PREP_NOTE = STEP_NOTE.prep


/** The short status column of a task row in the board list: the step while symcc checks its finished work
 *  ("prep", "test", "checker", "merge", the short words for checkStepNow's steps), else the time of the running try ("4m") for a task being
 *  worked on ("more time?" while its worker, over its time limit, waits for the owner's answer), "review", "waiting",
 *  "failed" or "paused", and '' for the rest (the mark says enough). `since` is when
 *  this session's worker started, used when the task has no open try. */
export function statusCell(t: Pick<SymccTask, 'status' | 'runs'> & Pick<BoardTask, 'live' | 'kind'>, nowMs: number, since?: number | string): string {
  const p = taskPhase(t, nowMs)
  const step = stageStep(p.stage)
  if (step) return STEP_WORD[step]
  if (asksMoreTime(t)) return MORE_TIME_CELL
  if (t.status === 'doing') {
    const last = t.runs?.[t.runs.length - 1]
    if (last && !last.ended) return fmtDuration(runMs(last, nowMs))
    const at = typeof since === 'number' ? since : Date.parse(since ?? '')
    return Number.isFinite(at) ? fmtDuration(Math.max(0, nowMs - at)) : ''
  }
  // an answered investigation waits for the owner to read its answer, not to review a change
  if (t.status === 'review' && workflowOf(t).end !== 'merge') return ANSWER_CELL
  return ({ review: 'review', waiting: 'waiting', failed: 'failed', paused: 'paused' } as Partial<Record<SymccStatus, string>>)[t.status] ?? ''
}

/** Whether a doing row shows its time (the total work time of all tries, see rowTime) or leaves it out (narrow rows). */
export type TotalForm = 'total' | 'none'
/** The forms in the order a too narrow row tries them: with the time, then without it. */
export const TOTAL_FORMS: readonly TotalForm[] = ['total', 'none']

/** A time for a row, short and without inner spaces: "45s", "9m", "1h40m", "2h5m", "3h". */
export const rowDuration = (ms: number): string => fmtDuration(ms).replace(/h 0?(\d+)m$/, (_, m: string) => (m === '0' ? 'h' : `h${m}m`))

/**
 * The time a doing row shows: the total work time of all its tries, "1h40m" (on the first try just this try's time).
 * Work time is each try's started→ended added up (the one running now up to `nowMs`), the same number as the task
 * page's "Time and cost" total (sumRuns), so time paused, waiting for the owner or other tasks, or in todo between
 * tries is not counted. With no open try, `since` (when this session's worker started) counts as the running try.
 * '' for a task not doing, or with nothing to count.
 */
export function rowTime(t: Pick<SymccTask, 'status' | 'runs'> & Pick<BoardTask, 'live'>, nowMs: number, since?: number | string): string {
  if (shownStatus(t, nowMs) !== 'doing') return ''
  const runs = t.runs ?? []
  const last = runs[runs.length - 1]
  const at = typeof since === 'number' ? since : Date.parse(since ?? '')
  const open = (!last || last.ended) && Number.isFinite(at) && !checkStepNow(t, nowMs)
  if (!runs.length && !open) return ''
  return rowDuration(sumRuns(runs, nowMs).ms + (open ? Math.max(0, nowMs - at) : 0))
}

/** The status cell of a list or band row (see statusCell): a doing task shows the total work time of all its tries,
 *  "1h40m", also in a check step or in the merge line, where the row's mark (rowMark) is the step's icon in place of
 *  the step word ("⊛ 9m"); with `form` 'none' (narrow rows) the time is left out (''). A task in review or waiting in
 *  a check step (an approve, approveRunning) shows the total work time too, like a doing row. The other rows: just statusCell. */
export function rowCell(t: Parameters<typeof statusCell>[0] & { note?: string }, nowMs: number, since?: number | string, form: TotalForm = 'total'): string {
  const p = taskPhase(t, nowMs)
  // an approve (or files-merge) running: shown doing while its status is not (approveRunning)
  if (p.shown !== p.state) return form === 'none' ? '' : rowTime(t, nowMs, since)
  const cell = statusCell(t, nowMs, since)
  if (p.state !== 'doing' || (!cell && p.stage !== 'queue') || cell === MORE_TIME_CELL) return cell
  return form === 'none' ? '' : rowTime(t, nowMs, since)
}

/** The status cells of a list's rows (rowCell), with the time when the widest cell still fits in `room`
 *  characters, else without it. */
export function fittedCells<T extends Parameters<typeof statusCell>[0] & { id: string }>(tasks: T[], nowMs: number, since: (id: string) => number | string | undefined, room: number): Map<string, string> {
  let cells = new Map<string, string>()
  for (const form of TOTAL_FORMS) {
    cells = new Map(tasks.map(x => [x.id, rowCell(x, nowMs, since(x.id), form)]))
    if (Math.max(0, ...[...cells.values()].map(c => c.length)) <= room) break
  }
  return cells
}

/** One row's state column (see rowStates): `front` (its status cell, and the space before a try tag), `tag` (its
 *  try tag, "↺3", or ''), `back` (the padding), so a view can draw the tag in its own colour (tryTone). */
export type RowState = { front: string; tag: string; back: string }

/** The forms a too narrow row's state tries, in order: the time and the try, then the try alone, then neither. */
const STATE_FORMS: readonly { form: TotalForm; tries: boolean }[] = [
  { form: 'total', tries: true },
  { form: 'none', tries: true },
  { form: 'none', tries: false },
]

/**
 * The state column of list or band rows, lined up: each row's status cell (rowCell) and, on a doing row's later try,
 * its try tag right after the time ("▶ 1h40m ↺3", tryTag), or right after the step icon with no time ("⊛ ↺3"). The
 * doing rows' cells share one width so their tags line up; every state is padded to `width`. The first form whose
 * `width` passes `fits` is used: with the time, then without it, then without the try too (narrow rows).
 * `withTries` false leaves every try tag out (the board's task lists, T-628: only the band and the task page show it).
 */
export function rowStates<T extends Parameters<typeof statusCell>[0] & Pick<SymccTask, 'id' | 'attempts'>>(tasks: T[], nowMs: number, since: (id: string) => number | string | undefined, fits: (width: number) => boolean, withTries = true): { states: Map<string, RowState>; width: number } {
  let out = { states: new Map<string, RowState>(), width: 0 }
  const forms = withTries ? STATE_FORMS : STATE_FORMS.filter(f => f.form === 'total' || !f.tries).map(f => ({ ...f, tries: false }))
  for (const { form, tries } of forms) {
    const cells = new Map(tasks.map(x => [x.id, rowCell(x, nowMs, since(x.id), form)]))
    const tags = new Map(tasks.map(x => [x.id, tries ? tryTag(x) : '']))
    const doing = tasks.filter(x => x.status === 'doing')
    const cellWidth = Math.max(0, ...doing.map(x => cells.get(x.id)!.length))
    const sep = cellWidth ? ' ' : ''
    const tagWidth = Math.max(0, ...doing.map(x => (tags.get(x.id) ? sep.length + tags.get(x.id)!.length : 0)))
    const parts = new Map(
      tasks.map(x => {
        const cell = cells.get(x.id)!
        if (x.status !== 'doing') return [x.id, { front: cell, tag: '' }]
        const tag = tags.get(x.id)!
        return [x.id, { front: tag ? `${cell.padEnd(cellWidth)}${sep}` : cell.padEnd(cellWidth + tagWidth), tag }]
      }),
    )
    const width = Math.max(0, ...[...parts.values()].map(p => p.front.length + p.tag.length))
    out = { states: new Map([...parts].map(([id, p]) => [id, { ...p, back: ' '.repeat(width - p.front.length - p.tag.length) }])), width }
    if (fits(width)) break
  }
  return out
}

/** A row's whole state text (see rowStates). */
export const stateText = (s: RowState | undefined): string => (s ? s.front + s.tag + s.back : '')

/** Room for a list row's title that a status cell must leave (see fittedCells). */
export const TITLE_ROOM = 20

/** The status column of an answered investigation in review (see statusCell). */
export const ANSWER_CELL = 'answer'

/** The tag of a task's kind in the board list: "[investigation]", "[bug]"; '' for a plain change (to keep lines short). */
export const kindTag = (t: { kind?: unknown }): string => (kindMark(t) ? `[${kindMark(t)}]` : '')

/** T-1137: the small tag of a task's project, "[client]"; '' for a task with no project. */
export const projectTag = (t: { project?: unknown }): string => (typeof t.project === 'string' && t.project.trim() ? `[${t.project.trim()}]` : '')

/** T-1137: a task's title with its project tag in front ("[client] Fix login"); the plain title when it has no project. */
export const rowTitle = (t: { title: string; project?: unknown }): string => [projectTag(t), t.title].filter(Boolean).join(' ')

/** The tag at the right end of a task row (doing, to do, paused): only its kind, "[bug]", "[docs]"; '' for a plain
 *  change. The role is not in it (T-722): the task page's Role row shows it. */
export const roleTag = (t: { kind?: unknown }): string => kindTag(t)

/** The secondary-color (inactive) text at the right end of a task row: "tester" for a task being worked on (its try shows
 *  after its time instead, see rowStates; its
 *  question, "T-4 has run 50 min. Give it more time?", while it asks the owner for more time), "waits for T-3" for
 *  one waiting on unfinished tasks (else its role; an investigation's starts with "[investigation]"), "Enter to review"
 *  in review ("[investigation]" for an answered investigation, whose status column says "answer"; a and x only work on the task's
 *  own page, so the list does not offer them), the question of a
 *  waiting task, why a failed one failed (whyFailed, the same sentence as the lead's board and its page), the note of a backlog one, and '' for finished ones. With `here` (the branch checked
 *  out now), a task that merges into another branch starts with "→ that-branch", so the usual case stays clean.
 *  `maxMinutes`: the board's max_minutes, for the time limit in the more-time question. */
export function rowExtra(t: BoardTask, tasks: Pick<SymccTask, 'id' | 'status'>[], here = '', maxMinutes: number = emptyBoard().max_minutes, nowMs: number = Date.now()): string {
  const into = intoOf(t)
  const other = here && into !== here ? `→ ${into}` : ''
  // an approved task whose approve runs: nothing to review any more, its row says so (APPROVED_NOTE)
  const rest = approveRunning(t, nowMs) ? APPROVED_NOTE : fileWaitText(t) || rowExtraOf(t, tasks, maxMinutes)
  return [other, rest].filter(Boolean).join(' · ')
}

/** The words before the ids a task to do still waits for, on a board row ("waits for T-3, T-4"); the VS Code list
 *  reads them back to keep that part whole and to make its short form ("waits for T-3 +1"). */
export const WAITS_FOR = 'waits for'

function rowExtraOf(t: BoardTask, tasks: Pick<SymccTask, 'id' | 'status'>[], maxMinutes: number): string {
  switch (t.status) {
    case 'doing':
      if (asksMoreTime(t)) return t.ask?.lead?.text || overtimeQuestion(t.id, timeLimitOf(maxMinutes, t))
      return roleTag(t)
    case 'todo':
    case 'paused': {
      const open = openAfter({ tasks, archived_done: t.after }, t)
      return open.length ? `${WAITS_FOR} ${open.join(', ')}` : roleTag(t)
    }
    case 'review':
      return workflowOf(t).end !== 'merge' ? kindTag(t) : 'Enter to review'
    case 'waiting':
      return askText(t.ask)
    case 'failed':
      return whyFailed(t)
    case 'backlog':
      return t.note && t.note !== 'in the backlog' ? t.note : ''
    default:
      return ''
  }
}

/** What a task whose finished work waits only for the owner's files (BoardTask.live?.merge_wait) says, in the board list,
 *  on its page and above the prompt: "waiting for your files on main: a.ts, b.ts; commit or stash them, it merges on
 *  its own" (or "move or rename them" for untracked or ignored files, as the task's note says). '' for any other task. */
export function fileWaitText(t: Pick<BoardTask, 'status' | 'live' | 'merge_into'>): string {
  if (!waitsForFiles(t)) return ''
  return `${waitFilesNote(intoOf(t), asBlockers(t.live?.merge_wait)!)}, it merges on its own`
}

/** Cuts text to `n` columns, ending with "…" when cut. */
const cutTo = (s: string, n: number) => (n <= 0 ? '' : ellipsis(s, n))

/** The fewest columns a cut extra keeps (see fitRow): less than that says nothing, so the extra goes instead. */
const EXTRA_ROOM = 8

/** A cut row whose `pad` comes from the cut parts' real lengths, so the extra ends right at the room's end even when
 *  a cut (ellipsis trims a trailing space) leaves a part a column shorter than asked for. */
const padded = (title: string, extra: string, room: number) =>
  ({ title, pad: ' '.repeat(Math.max(2, room - title.length - extra.length)), extra })

/** Fits a task row's title and extra after `lead` columns (indent, id, mark and status) in `width` columns: the
 *  extra goes to the right end (`pad` fills the gap, at least two spaces) when the whole title fits beside it;
 *  otherwise the title is cut with "…" so the whole extra still shows, as long as TITLE_ROOM columns (or the whole
 *  title, when shorter) stay for it; then the extra is cut with "…" too (its start kept, at least EXTRA_ROOM
 *  columns); only when even that does not fit is the extra left out and the title cut to the room. With `cutExtra`
 *  (a failed task's reason) the extra is cut first, keeping the whole title, when that leaves it 12 columns or more. */
export function fitRow(lead: number, title: string, extra: string, width: number, cutExtra = false): { title: string; pad: string; extra: string } {
  const room = Math.max(1, width - lead)
  if (!extra) return { title: cutTo(title, room), pad: '', extra: '' }
  if (title.length + 2 + extra.length <= room) return { title, pad: ' '.repeat(room - title.length - extra.length), extra }
  // `cutExtra` (a failed task's reason): the extra is cut with "…" to the room the whole title leaves, when that is 12 columns or more
  if (cutExtra && room - title.length - 2 >= 12) return { title, pad: '  ', extra: cutTo(extra, room - title.length - 2) }
  const floor = Math.min(title.length, TITLE_ROOM)
  // the title is cut so the whole extra stays at the right end
  if (room - 2 - extra.length >= floor) return padded(cutTo(title, room - 2 - extra.length), extra, room)
  // the title keeps its floor and the extra is cut, keeping its start
  if (room - floor - 2 >= EXTRA_ROOM) return padded(cutTo(title, floor), cutTo(extra, room - floor - 2), room)
  return { title: cutTo(title, room), pad: '', extra: '' }
}

/** The longest label of a folded section, so their counts line up. */
const FOLDED_LABEL = 7
/** A folded section's row: "▸ Backlog   3", "▾ Done     87"; the counts right-aligned in `countWidth` columns. */
export const foldedRow = (label: string, n: number, opened: boolean, countWidth = 1): string =>
  `${opened ? '▾' : '▸'} ${label.padEnd(FOLDED_LABEL)}  ${String(n).padStart(countWidth)}`

/** One key hint: the key to press and a short word for what it does ("a" "approve"). */
export type KeyHint = { key: string; word: string }

/** The columns a hint takes: "a approve". */
export const hintText = (h: KeyHint): string => `${h.key} ${h.word}`

/** The hints on one line, as plain text: "a approve · x reject". */
export const hintLineText = (line: KeyHint[]): string => line.map(hintText).join(' · ')

/** Lays hints out over as many lines as needed to fit `width` columns, " · " between them on a line. A line breaks
 *  only between hints, so no hint is ever split or cut (one wider than the panel gets a line of its own). */
export function hintLines(hints: KeyHint[], width: number): KeyHint[][] {
  return packRows(hints.map(h => hintText(h).length), width, 3).map(row => row.map(i => hints[i]!))
}

/** Packs items of the given widths into rows of at most `width` columns, `gap` columns between items on a row,
 *  keeping their order; returns each row's item indexes. An item wider than `width` gets a row of its own. */
export function packRows(widths: number[], width: number, gap: number): number[][] {
  const rows: number[][] = []
  let used = 0
  widths.forEach((w, i) => {
    const row = rows[rows.length - 1]
    if (row && used + gap + w <= width) {
      row.push(i)
      used += gap + w
    } else {
      rows.push([i])
      used = w
    }
  })
  return rows
}

/** The status words a search (status:) and the lead's board tool take; "open" stands for every OPEN status (not done, dropped or backlog). */
export const BOARD_STATUSES: SymccStatus[] = ['todo', 'doing', 'review', 'waiting', 'failed', 'paused', 'done', 'dropped', 'backlog']

/** A search, read once from its text (see parseSearch): the plain words, the filter words, and how many to keep in which order. */
export type SearchQuery = {
  /** Plain words: every one must match the task's text (see taskMatches). */
  words: string[]
  status?: SymccStatus[]
  kinds?: string[]
  roles?: string[]
  /** since:<when>: only tasks changed at or after this moment (ms). */
  sinceMs?: number
  /** last:N (newest: the most recently changed first) or top:N (order: what runs next first); `n` left out = all. */
  pick?: { by: 'newest' | 'order'; n?: number }
  /** waits-on:T-n: only tasks whose after list leads to one of these ids, directly or through a chain. */
  waitsOn?: string[]
  /** blocks:T-n: only the not-done tasks one of these ids waits for, directly or through a chain. */
  blocks?: string[]
  /** stuck: only todo tasks that can't start: something they wait for is failed, paused, waiting, dropped or missing. */
  stuck?: boolean
  /** What's wrong with a status: or type: word (an unknown status or task type); the panel ignores these and keeps the word plain. */
  errors: string[]
}

/** The filter words a search takes, for hints and help. */
export const SEARCH_WORDS = 'last:N top:N since:2d status: type: role: waits-on:T-n blocks:T-n stuck'

/** A search value read as a task id ("T-12", "t12" or "12" → "T-12"); undefined when it isn't one. */
const searchId = (v: string): string | undefined => {
  const m = /^(?:t-?)?(\d+)$/.exec(v)
  return m ? `T-${Number(m[1])}` : undefined
}

/** How long ago `when` points, in ms ("30m", "2h", "2d", "1w"), or the moment of a local day ("2026-11-18");
 *  undefined when it can't be read. */
function sinceOf(when: string, nowMs: number, offsetMin: number): number | undefined {
  const ago = /^(\d+)(m|h|d|w)$/.exec(when)
  if (ago) return nowMs - Number(ago[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 }[ago[2] as 'm']
  if (/^\d{4}-\d{2}-\d{2}$/.test(when)) {
    const at = Date.parse(`${when}T00:00:00Z`)
    return Number.isFinite(at) ? at - offsetMin * 60_000 : undefined
  }
  return undefined
}

/** Reads a search text: plain words, and the filter words last:N, top:N, since:<30m|2h|2d|1w|2026-11-18>,
 *  status:<word or open>, type:<task type>, role:<role>, waits-on:<id>, blocks:<id> and stuck (case-insensitive; a value
 *  may list several, "status:done,dropped").
 *  A word that isn't a filter word, or whose value can't be read (foo:bar, last:x), stays a plain word. An unknown
 *  status (or a kind not in `kinds`, when given) is noted in `errors` and the word stays plain too. */
export function parseSearch(query: string, nowMs: number = Date.now(), offsetMin: number = localOffset(nowMs), kinds?: readonly string[]): SearchQuery {
  const q: SearchQuery = { words: [], errors: [] }
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (w === 'stuck') {
      q.stuck = true
      continue
    }
    const m = /^(last|top|since|status|type|role|waits-on|blocks):(.+)$/.exec(w)
    if (!m) {
      q.words.push(w)
      continue
    }
    const [, key, value] = m as unknown as [string, string, string]
    const list = value.split(',').filter(Boolean)
    if (key === 'last' || key === 'top') {
      if (/^\d+$/.test(value) && Number(value) > 0) q.pick = { by: key === 'last' ? 'newest' : 'order', n: Number(value) }
      else q.words.push(w)
    } else if (key === 'since') {
      const at = sinceOf(value, nowMs, offsetMin)
      if (at === undefined) q.words.push(w)
      else q.sinceMs = Math.max(q.sinceMs ?? -Infinity, at)
    } else if (key === 'status') {
      const bad = list.filter(s => s !== 'open' && !(BOARD_STATUSES as string[]).includes(s))
      if (bad.length) {
        q.errors.push(`unknown status "${bad[0]}": use ${BOARD_STATUSES.join(', ')} or open`)
        q.words.push(w)
      } else q.status = [...new Set([...(q.status ?? []), ...list.flatMap(s => (s === 'open' ? OPEN : [s as SymccStatus]))])]
    } else if (key === 'type') {
      const bad = kinds ? list.filter(k => !kinds.includes(k)) : []
      if (bad.length) {
        q.errors.push(`unknown task type "${bad[0]}"; the task types are: ${kinds!.join(', ')}`)
        q.words.push(w)
      } else q.kinds = [...(q.kinds ?? []), ...list]
    } else if (key === 'waits-on' || key === 'blocks') {
      const found = list.map(searchId)
      if (!found.length || found.some(x => !x)) q.words.push(w)
      else if (key === 'waits-on') q.waitsOn = [...new Set([...(q.waitsOn ?? []), ...(found as string[])])]
      else q.blocks = [...new Set([...(q.blocks ?? []), ...(found as string[])])]
    } else q.roles = [...(q.roles ?? []), ...list]
  }
  return q
}

/** The statuses that keep a task waiting on them from starting until someone acts (see `stuck`). */
const STUCK_ON: readonly SymccStatus[] = ['failed', 'paused', 'waiting', 'dropped']

/** The tasks of `tasks` that pass the search's dependency words (waits-on:, blocks:, stuck), as a set of ids;
 *  undefined when the search has none. A task id that isn't in `tasks` counts as missing, unless it is in
 *  `archivedDone` (the board's archived done ids, done as in depDone). */
function dependencyHits(tasks: readonly SymccTask[], q: SearchQuery, archivedDone: readonly string[] = []): Set<string> | undefined {
  if (!q.waitsOn && !q.blocks && !q.stuck) return undefined
  const archived = new Set(archivedDone.map(a => searchId(a.toLowerCase()) ?? a))
  const byId = new Map(tasks.map(t => [t.id, t]))
  const afterOf = (id: string) => (byId.get(id)?.after ?? []).map(a => searchId(a.toLowerCase()) ?? a)
  // every id `id` waits for, directly or through a chain (each once; a loop stops)
  const reach = (id: string, through: (t: SymccTask | undefined) => boolean): Set<string> => {
    const seen = new Set<string>()
    const walk = (x: string) => {
      for (const a of afterOf(x)) {
        if (a === id || seen.has(a)) continue
        seen.add(a)
        if (through(byId.get(a))) walk(a)
      }
    }
    walk(id)
    return seen
  }
  // what still holds a task back: the not-done tasks (and missing ids) on its chain; a done one ends the chain there,
  // and an archived done id holds nothing back
  const holding = (id: string) => new Set([...reach(id, t => !!t && t.status !== 'done')].filter(a => !archived.has(a)))
  let hits: Set<string> = new Set(tasks.map(t => t.id))
  const keep = (ok: (t: SymccTask) => boolean) => (hits = new Set([...hits].filter(id => ok(byId.get(id)!))))
  if (q.waitsOn) keep(t => {
    const all = reach(t.id, () => true)
    return q.waitsOn!.some(x => all.has(x))
  })
  if (q.blocks) {
    const held = new Set(q.blocks.flatMap(x => [...holding(x)]))
    keep(t => held.has(t.id) && t.status !== 'done')
  }
  if (q.stuck) keep(t => t.status === 'todo' && [...holding(t.id)].some(a => !byId.has(a) || STUCK_ON.includes(byId.get(a)!.status)))
  return hits
}

/** More text a task's search words may match (T-891: a slimmed finished task's details and request), '' for none. */
export type SearchMore = (t: SymccTask) => string

/** When a task last changed (its updated_at, else created_at), in ms; NaN when neither can be read. */
export const changedMs = (t: Pick<SymccTask, 'updated_at' | 'created_at'>) => {
  const u = Date.parse(t.updated_at || '')
  return Number.isFinite(u) ? u : Date.parse(t.created_at || '')
}

/** Whether task `t` matches the board panel's search `query` (a text, read with parseSearch, or one already read):
 *  every filter word (status:, type:, role:, since:) and every plain word must match (AND); last: and top: pick from
 *  the list instead (see searchTasks). Plain words are case-insensitive. A word
 *  shaped like a task id ("T-12", "t12" or just "12") matches that task's id exactly (not T-120), or the word in its
 *  text; any other
 *  word matches part of the id, title, details, role, status (its word too, e.g. "waiting for you"), origin (owner,
 *  scout or worker, the scout's name, the task it came from), the owner's request, or `more(t)` (T-891: a finished
 *  task the view slimmed has no details or request; the list gives them from its parts file, see app/search-parts.ts).
 *  An empty query matches every task. */
export function taskMatches(t: SymccTask, query: string | SearchQuery, nowMs: number = Date.now(), more?: SearchMore): boolean {
  const q = typeof query === 'string' ? parseSearch(query, nowMs) : query
  if (q.status && !q.status.includes(t.status)) return false
  if (q.kinds && !q.kinds.includes(kindOf(t))) return false
  if (q.roles && !q.roles.includes(roleOf(t).toLowerCase())) return false
  if (q.sinceMs !== undefined && !(changedMs(t) >= q.sinceMs)) return false
  const words = q.words
  if (!words.length) return true
  const o = originOf(t)
  const text = [t.title, t.details, roleOf(t), kindOf(t), t.status, STATUS_WORD[t.status] ?? '', o?.by ?? '', o?.scout ?? '', o?.task ?? '', o?.request ?? '', more?.(t) ?? ''].join('\n').toLowerCase()
  const id = num(t.id)
  return words.every(w => {
    const asId = /^(?:t-?)?(\d+)$/.exec(w)
    if (asId) return Number(asId[1]) === id || text.includes(w)
    return t.id.toLowerCase().includes(w) || text.includes(w)
  })
}


/** The tasks of `tasks` that match the search `query` (see taskMatches). With last:N, the N changed most recently,
 *  newest first; with top:N, the first N in run order (lowest priority first, then oldest; what runs next: without a status: word only the tasks waiting
 *  to run, todo, are taken). Without either, the matches in the order given. The dependency words need the whole
 *  list, so only searchTasks (not taskMatches) applies them: waits-on:T-n (tasks whose after list leads to T-n,
 *  directly or through a chain), blocks:T-n (the not-done tasks T-n still waits for, a dropped one too) and stuck
 *  (todo tasks held back by a failed, paused, waiting or dropped task, or by an id not in `tasks`). `archivedDone`,
 *  the board's archived done ids (board.archived_done): they count as done there, not missing. */
export function searchTasks<T extends SymccTask>(tasks: T[], query: string | SearchQuery, nowMs: number = Date.now(), archivedDone: readonly string[] = [], more?: SearchMore): T[] {
  const q = typeof query === 'string' ? parseSearch(query, nowMs) : query
  const deps = dependencyHits(tasks, q, archivedDone)
  const hits = tasks.filter(t => (!deps || deps.has(t.id)) && taskMatches(t, q, nowMs, more))
  if (!q.pick) return hits
  const sorted = q.pick.by === 'newest'
    ? [...hits].sort((x, y) => (changedMs(y) || 0) - (changedMs(x) || 0) || num(y.id) - num(x.id))
    : waitOrder(q.status ? hits : hits.filter(t => t.status === 'todo'), byRunOrder)
  return q.pick.n === undefined ? sorted : sorted.slice(0, q.pick.n)
}

/** The line over the board list while a search filter is on: "search: notify · 3 of 144 tasks", or
 *  "search: notify · no tasks match". The [x] clear search button under it takes the filter off. */
export const searchLine = (query: string, shown: number, all: number): string =>
  `search: ${query.trim()} · ${shown ? `${shown} of ${all} tasks` : 'no tasks match'}`

/** The line under the open search box: how many match, and how to leave the box (Esc doesn't reach the panel
 *  from a text box). `count` is "3 of 144 tasks", "no tasks match" or "type to filter the tasks". */
export const searchBoxHint = (count: string): string => `${count} · Enter on empty clears`

/** The hint under a text box that Enter on empty cancels: what Enter does, then "Enter on empty cancels"
 *  ("goes back" when there is nothing to cancel back to but the page). `key` is the box's Cancel button's hotkey,
 *  named here since the button's label is just "[Cancel]": "Enter on empty or c cancels". Kept within 50 columns. */
export const boxHint = (enter: string, empty: 'cancels' | 'goes back' = 'cancels', key?: string): string =>
  `${enter} · Enter on empty ${key ? `or ${key} ` : ''}${empty}`

/** The hint under a pick list: Enter picks, `key` (its Cancel button's hotkey) cancels. */
export const pickHint = (key: string): string => `Enter picks · ${key} cancels`

/** The views hint: the keys of the Live, Tasks, Scouts and Settings tabs. */
export const LIVE_VIEW_KEYS = 'l t s c'

/** The keys under the board list: only keys that work in the list (a and x work only on a task's own page). */
export const listKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'open' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
]

/** One action of a task's page (taskActions): `id` names it for each host (the terminal's and VS Code's button key);
 *  `label` is the button's words (never its key: the keys are only in the footer, T-751), `key` the terminal's
 *  hotkey (none: a button without one), `word` the key hint's word, `main` the one action to press (at most one, none
 *  while the task asks something), `group` its group in the page header's button line (see core/page-header.ts):
 *  main (the next step), task, danger (throws work away: Drop, Reject) or page (needs review, copy). */
export type TaskActionId = 'done' | 'keep-note' | 'ask-more' | 'approve' | 'reject' | 'show-changes' | 'watch' | 'pause' | 'resume' | 'merge-now' | 'retry' | 'run-now' | 'to-todo' | 'stash' | 'role' | 'already-merged' | 'drop' | 'needs-review' | 'copy'
/** Which group of a page header's button line an action is in (in this order, T-751): the one next step, the other
 *  task actions, the ones that throw work away (set apart), and the page's settings and actions (at the end). All
 *  are drawn alike (T-775); the order and the gaps between groups tell them apart. */
export type ActionGroup = 'main' | 'task' | 'danger' | 'page'
export const GROUP_ORDER: readonly ActionGroup[] = ['main', 'task', 'danger', 'page']
export type TaskAction = { id: TaskActionId; label: string; word: string; key?: string; main?: boolean; group: ActionGroup }

/** What a task's page knows beside the task: `worker`, a worker is on it now (Watch worker); `merging`, its
 *  Approve, Done, Keep as a note or Merge now still runs (no Approve, Reject, Done, Keep as a note, Ask more or
 *  Merge now meanwhile; Show changes stays). */
export type TaskActionCtx = { worker?: boolean; merging?: boolean }

/** The statuses whose page offers "Already merged (h)": work that stopped short of the board's merge (the lead's tool takes more). */
export const MARK_MERGED_FROM: readonly SymccStatus[] = ['failed', 'waiting', 'paused', 'dropped']

/** Whether task `t`'s role can be picked on its page (Role (l)). */
export const canPickRole = (t: Pick<SymccTask, 'status'>): boolean => ['todo', 'paused', 'failed', 'backlog'].includes(t.status)

/** Whether task `t`'s page offers "Already merged" (T-514): its work stopped short of the board's merge and was tried. */
export const canMarkMerged = (t: Pick<BoardTask, 'status' | 'kind' | 'attempts'>): boolean => MARK_MERGED_FROM.includes(t.status) && workflowOf(t).end === 'merge' && t.attempts > 0

/** Whether task `t` asks the owner something (see taskAsks): a running worker over its time limit, or a waiting task
 *  whose finished work does not wait only for the owner's files. */
export const asksOwner = (t: BoardTask): boolean => asksMoreTime(t) || (t.status === 'waiting' && !fileWaitText(t))

/** What task `t` asks the owner, and the answer buttons (answerChoices: [] for a plain question, then only a text box
 *  is shown); null when it asks nothing. A running worker over its time limit asks for more time (the board's
 *  `maxMinutes`, 45 when unknown); a waiting task asks its question, else its note, else "it waits for your answer".
 *  `files`: the files it asks to change (Allow / Don't allow), `overtime`: the "more time?" question. */
export function taskAsks(t: BoardTask, maxMinutes?: number): { text: string; choices: string[]; files: string[]; overtime: boolean } | null {
  if (!asksOwner(t)) return null
  if (asksMoreTime(t)) return { text: t.ask?.lead?.text || overtimeQuestion(t.id, timeLimitOf(maxMinutes ?? 45, t)), choices: answerChoices(undefined, [...OVERTIME_OPTIONS]), files: [], overtime: true }
  const files = t.ask?.files ?? []
  // T-801: the lead's own wording replaces the text; its options are the buttons of a worker's question (not a file request's)
  return { text: askText(t.ask) || t.note || 'it waits for your answer', choices: answerChoices(files, files.length ? undefined : t.ask?.lead?.options?.length ? t.ask.lead.options : t.ask?.options), files: [...files], overtime: false }
}

/** The actions a task's page offers now, in the order its buttons show (the terminal's, VS Code's and OpenCode's,
 *  which keeps those it has a slash command for): by group (GROUP_ORDER: the next step, the other task actions, the
 *  ones that throw work away, the page's), each group in its own order. An answered investigation in review gets
 *  Done, Keep as a note and Ask more instead of Approve, Reject and Show changes. */
export function taskActions(t: BoardTask, ctx: TaskActionCtx = {}): TaskAction[] {
  const s = t.status
  const open = !isFinished(t)
  const inReview = s === 'review'
  const fileWait = !!fileWaitText(t)
  const a = (id: TaskActionId, label: string, word: string, key?: string, more: Partial<TaskAction> = {}): TaskAction => ({ id, label, word, ...(key ? { key } : {}), group: 'task', ...more })
  const out: (TaskAction | false)[] = ctx.merging
    ? []
    : isAnswered(t)
      ? [a('done', 'Done', 'done', 'a', { main: true }), a('keep-note', 'Keep as a note', 'keep as a note', 'v'), a('ask-more', 'Ask more', 'ask more', 'x')]
      : [inReview && a('approve', 'Approve', 'approve', 'a', { main: true }), inReview && a('reject', 'Reject', 'reject', 'x', { group: 'danger' })]
  out.push(
    // the changes stay open to look at while the merge runs
    ((inReview && !isAnswered(t)) || hasMergedChanges(t)) && a('show-changes', 'Show changes', 'show changes', 'd'),
    !!ctx.worker && a('watch', 'Watch worker', 'watch worker', 'w'),
    // pausing is the next step of a running or waiting-to-run task (T-751)
    (s === 'doing' || s === 'todo') && a('pause', 'Pause', 'pause', 'p', { main: true }),
    s === 'paused' && a('resume', 'Resume', 'resume', 'u', { main: true }),
    fileWait && !ctx.merging && a('merge-now', 'Merge now', 'merge now', 'r', { main: true }),
    (s === 'failed' || s === 'dropped') && a('retry', 'Retry', 'retry', 'r', s === 'failed' ? { main: true } : {}),
    s === 'backlog' && a('to-todo', 'Move to todo', 'move to todo', 'o', { main: true }),
    // T-954: start a worker at once (past the slots, a paused board and, once confirmed, its after list)
    !ctx.merging && canRunNow(t) && a('run-now', RUN_NOW_LABEL, RUN_NOW_WORD, RUN_NOW_KEY),
    (s === 'todo' || s === 'paused' || s === 'failed') && a('stash', 'Stash to backlog', 'stash to backlog', 'z'),
    canPickRole(t) && a('role', 'Role', 'role', 'l'),
    canMarkMerged(t) && a('already-merged', 'Already merged', 'already merged', 'h'),
    // in review x is Reject (or Ask more), so Drop has no key there
    open && a('drop', 'Drop', 'drop', inReview ? undefined : 'x', { group: 'danger' }),
    open && a('needs-review', `${t.needs_review ? '☑' : '☐'} Needs review`, 'needs review', 'n', { group: 'page' }),
    a('copy', 'Copy', 'copy', 'y', { group: 'page' }),
  )
  // one main action at most: the first, and none while the task asks something (its first answer is the one to press)
  let main = !asksOwner(t)
  const list = out.filter((x): x is TaskAction => !!x).map((x): TaskAction => (x.main && main ? ((main = false), { ...x, group: 'main' }) : (({ main: _, ...rest }) => rest)(x)))
  return GROUP_ORDER.flatMap(g => list.filter(x => x.group === g))
}

/** A task action's button words: its label (the keys are in the footer only, T-751). */
export const actionButtonLabel = (x: TaskAction): string => x.label

/** The keys at the bottom of a task's page: one hint per action button with a key (taskActions), in the buttons'
 *  order; then, when more than one try has a saved report (`reports`, their try numbers), "1-3 a try's report"
 *  (unless the answer buttons take the number keys, `answering`: the dim line under them tells those keys,
 *  choiceKeysHint); `runsReport` (T-1104): "Enter on a Runs line: its report"; "y copy", `nav` (T-751: "k j prev/next" when the page has others in its list, see
 *  core/page-header.ts navHint), "↑↓ scroll" and "b back" always come last. */
export function taskKeys(actions: readonly TaskAction[], reports: readonly number[] = [], answering = false, nav: KeyHint | null = null, runsReport = false): KeyHint[] {
  const k = (key: string, word: string): KeyHint => ({ key, word })
  const keys: KeyHint[] = actions.filter(x => x.key && x.id !== 'copy').map(x => k(x.key!, x.word))
  const keyed = answering ? [] : reports.filter(n => n >= 1 && n <= 9)
  if (reports.length > 1 && keyed.length) keys.push(k(keyed.length > 1 ? `${keyed[0]}-${keyed[keyed.length - 1]}` : `${keyed[0]}`, "a try's report"))
  // T-1104: Enter on an agent line of the Runs part shows its report
  if (runsReport) keys.push(k('Enter', 'on a Runs line: its report'))
  return [...keys, k('y', 'copy'), ...(nav ? [nav] : []), k('↑↓', 'scroll'), k('b', 'back')]
}

/** The answer buttons of a waiting task, keyed 1, 2, 3...: Allow / Don't allow / Answer… for a file
 *  request (`files`), else the worker's `options` and Answer…; none (the text box) for a plain question. */
export function answerChoices(files: readonly string[] | undefined, options: readonly string[] | undefined): string[] {
  if (files?.length) return ['Allow', "Don't allow", 'Answer…']
  if (options?.length) return [...options.slice(0, 8), 'Answer…']
  return []
}

/** Answer choice number `n` as the numbered lines of a question page, like Claude Code's question pop-up:
 *  "1. Invalid: doctor and run reject it" wrapped at spaces to `width` columns, the next lines under its text
 *  (after the "1. "); a word longer than the room is cut. Every line starts with `indent`. */
export function choiceLines(text: string, n: number, width: number, indent = ''): string[] {
  const mark = `${n}. `
  const room = Math.max(1, width - indent.length - mark.length)
  const lines = wrapSegs([{ text, color: 'text' }], room).map(l => l.map(s => s.text).join(''))
  return (lines.length ? lines : ['']).map((l, i) => `${indent}${i ? ' '.repeat(mark.length) : mark}${l}`)
}

/** The keys at the bottom of a task's diff view: a and x while it is in review, d when one file is shown. */
export const diffKeys = (review: boolean, oneFile: boolean): KeyHint[] => [
  ...(review ? [{ key: 'a', word: 'approve' }, { key: 'x', word: 'reject' }] : []),
  ...(oneFile ? [{ key: 'd', word: 'all files' }] : []),
  { key: '↑↓', word: 'scroll' },
  { key: 'b', word: 'back to the task' },
]

/** The keys at the bottom of the Settings page; `heading`: a group heading has the focus, so Enter opens or closes it. */
export const settingsKeys = (heading = false): KeyHint[] => [
  { key: 'Enter', word: heading ? 'open/close' : 'change' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** The keys at the bottom of the Roles page (opened from Settings). */
export const rolesKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'open' },
  { key: 'n', word: 'new role' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** The keys at the bottom of the view of the built-in prompt a role goes in (view only). */
export const rolePromptKeys = (): KeyHint[] => [{ key: 'b', word: 'back' }]

/** The keys at the bottom of the Kinds page (opened from Settings): the same as the Roles page's. A kind's own page and
 *  edit page use roleKeys and roleEditKeys. */
export const kindsKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'open' },
  { key: 'n', word: 'new type' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** The keys at the bottom of a role's page; which ones depend on its buttons. */
export function roleKeys(o: { canEdit?: boolean; canOff: boolean; off: boolean; canReset: boolean; canRemove: boolean; canSeePrompt?: boolean }): KeyHint[] {
  return [
    ...(o.canEdit === false ? [] : [{ key: 'e', word: 'edit' }]),
    ...(o.canSeePrompt ? [{ key: 'p', word: 'the prompt it goes in' }] : []),
    ...(o.canOff ? [{ key: 'o', word: o.off ? 'turn on' : 'turn off' }] : []),
    ...(o.canReset ? [{ key: 'r', word: 'reset to built-in' }] : []),
    ...(o.canRemove ? [{ key: 'd', word: 'remove' }] : []),
    { key: 'b', word: 'back' },
  ]
}

/** The keys at the bottom of a role's edit page: its boxes take every letter, so the way out is its Cancel button. */
export const roleEditKeys = (): KeyHint[] => [
  { key: '↑↓', word: 'move between boxes' },
  { key: 'Cancel', word: 'leaves without saving' },
]

/** The keys at the bottom of a scout's edit page: its boxes take every letter, so the way out is its Cancel button. */
export const scoutEditKeys = (): KeyHint[] => [
  { key: '↑↓', word: 'move between boxes' },
  { key: 'Cancel', word: 'leaves without saving' },
]

/** The keys under the Scouts list. */
export const scoutListKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'open' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** The keys at the bottom of a scout's page; p pauses its timer, or resumes it when `paused`; f moves its findings
 *  choice on (T-912). "r run now" shows
 *  for a paused scout too (run now still runs it), but not while the scout is `running` (like the button). */
export const scoutKeys = (paused = false, running = false, nav: KeyHint | null = null): KeyHint[] => [
  ...(running ? [] : [{ key: 'r', word: 'run now' }]),
  { key: 'e', word: 'edit' },
  { key: 'p', word: paused ? 'resume' : 'pause' },
  { key: 'f', word: 'findings' },
  ...(nav ? [nav] : []),
  { key: '↑↓', word: 'scroll' },
  { key: 'b', word: 'back' },
]

/** When a task finished (its updated_at, else created_at), in ms; NaN when neither can be read. */
const finishedMs = changedMs
/** Finished tasks, the one that finished last first (then the higher number). */
const finishedFirst = (x: SymccTask, y: SymccTask) => (finishedMs(y) || 0) - (finishedMs(x) || 0) || num(y.id) - num(x.id)

/** `tasks` in dependency order: each one after every task of `tasks` it waits for (its `after`), ties broken by
 *  `tie` (lowest first). Waits on tasks not in `tasks` don't count. Tasks caught in a loop keep `tie` order at the end. */
export function waitOrder<T extends SymccTask>(tasks: T[], tie: (x: T, y: T) => number): T[] {
  const ids = new Set(tasks.map(t => t.id))
  const waits = new Map(tasks.map(t => [t.id, new Set((t.after ?? []).filter(a => a !== t.id && ids.has(a)))]))
  const left = [...tasks].sort(tie)
  const out: T[] = []
  const placed = new Set<string>()
  for (let i = 0; i < left.length; ) {
    const t = left[i]!
    if ([...waits.get(t.id)!].every(a => placed.has(a))) {
      out.push(t)
      placed.add(t.id)
      left.splice(i, 1)
      i = 0
    } else i++
  }
  return [...out, ...left]
}

/** The board panel's list, top to bottom: what needs the owner, what runs, what waits to run, the backlog, then
 *  the finished work. `done` is split into `doneToday` (today's, and any whose day can't be read) and `doneDays`
 *  (older days, newest day first); `dropped` and the done lists put the task that finished last first. */
export type PanelSections<T extends SymccTask = SymccTask> = {
  needsYou: T[]
  doing: T[]
  todo: T[]
  backlog: T[]
  done: T[]
  doneToday: T[]
  doneDays: DayGroup<T>[]
  dropped: T[]
}

/** Sorts tasks into the board panel's sections (see PanelSections), seen at `nowMs` in time zone `offsetMin`. */
export function panelSections<T extends SymccTask>(tasks: T[], nowMs: number, offsetMin: number): PanelSections<T> {
  const s = boardSections(tasks, nowMs, offsetMin)
  const runOrder = byRunOrder
  const today = dayOf(nowMs, offsetMin)
  const done = tasks.filter(t => t.status === 'done').sort(finishedFirst)
  const isOld = (t: T) => {
    const d = taskDay(t, offsetMin)
    return !!today && !!d && d < today
  }
  const byDay = new Map<string, T[]>()
  for (const t of done.filter(isOld)) {
    const d = taskDay(t, offsetMin)
    byDay.set(d, [...(byDay.get(d) ?? []), t])
  }
  const doneDays = [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, ts]) => ({ day, label: dayLabel(day, today), done: ts.length, dropped: 0, tasks: ts }))
  return {
    needsYou: needsYouFirst(s.open.filter(t => needsYou(t, nowMs))),
    // with the running tasks: an approved task in review (or waiting) while its approve runs (approveRunning)
    doing: s.open.filter(t => shownStatus(t, nowMs) === 'doing' && !asksMoreTime(t)),
    todo: waitOrder(s.open.filter(t => t.status === 'todo' || t.status === 'paused'), (x, y) => +(x.status === 'paused') - +(y.status === 'paused') || runOrder(x, y)),
    backlog: s.backlog,
    done,
    doneToday: done.filter(t => !isOld(t)),
    doneDays,
    dropped: tasks.filter(t => t.status === 'dropped').sort(finishedFirst),
  }
}

