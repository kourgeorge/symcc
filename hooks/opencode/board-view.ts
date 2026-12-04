// What OpenCode's TUI part (opencode/tui.ts, T-466) draws, as plain data: the band above the prompt
// (session.composer.top) and the board panel (session.panel), each as lines of colored text (core's Seg), made from
// the view file the engine writes (view.ts) with hooks/core's own helpers: the band's row fronts and notes
// (bandLeads, bandNote), the list's sections, marks and short states (panelSections, rowMark, rowStates,
// rowExtra, fitRow), the banner (bannerLines) and a task's page sections (taskSections, T-580). Nothing here draws or reads a file, so
// the tests check exactly what the TUI shows (hooks/opencode/tests/opencode-tui.spec.ts). The panel's actions go back
// to the engine as symcc's slash commands (actionCommand), run in the TUI's session (R6 of T-468). Like the Claude Code
// board it has four tabs (T-559, T-692): Live (core/live.ts's lanes and today), Tasks, Scouts (the list, a scout's page with its runs, a run's report) and
// Settings (every setting in its group, with its value and default; the groups open and close as on the Claude Code
// board, T-585). Like it, Settings opens the Roles and Task types
// pages (a list, then one role's or kind's page: turn it off or on, reset it to the built-in one, T-562) and a
// scout's page edits the scout (how often, model, instructions); the roles and task types come in the view file too.
// The Live tab's Organizational memory section at its bottom (T-718, core's liveOrgMem: the count and a fill bar, the
// 3 newest notes, the topics with their counts) opens the Organizational memory page (T-619): Enter on a topic its
// notes only ("orgmem:tests"), on a newest note all notes with the cursor on it, (T-866) the "[all]" button next to "newest" all notes.
// x deletes one (after a yes) with /<name>-settings orgmem delete N; Back returns to the Live tab; the notes come in the
// view file too (org_mem). Every screen has the
// Claude Code panel's buttons (T-680, T-685): its tab row, the list's [m] mode and [f] search buttons, Back (b) on the
// list pages, a role's or kind's page buttons (T-706: with Edit, its edit page's Save and Cancel, and Remove), + New
// role, + New kind and + New scout, and the banner's Set up git (g); each a click on it presses its key.
import type { SymccTask, SymccScout, SymccMode } from '../../types'
import type { PaneView } from '../app/state'
import type { OwnerQuestion } from '../core/questions'
import {
  gitNotice, isFinished, boardBrand, modeLabel, modeOf,
  bannerLines, bannerRule, footerRule, type BannerTone, panelSections, localOffset, when, SECTION_LABEL, BACKLOG_SHOWN, foldedRow, backlogMoreLabel, ALL_CLEAR,
  rowStates, rowTitle, rowMark, TITLE_ROOM, fitRow, rowExtra, questionsLabel, archivedOf, archivedNote, wrapSegs, hintLineText,
  type KeyHint, type Seg, type BoardTask, intoOf, taskActions, taskAsks, fileWaitText, actionButtonLabel, packRows, type TaskAction, type TaskActionId,
  ownersTurn, shownStatus,
  type SettingName, type SettingPage, type ScoutRunRecord, type RoleDef, type KindDef, type ScoutEditField, type DefAction, type DefEditField, type TaskVerb, settingsKeys, rolesKeys, kindsKeys, testSetsKeys, testCommandsKeys, type TestSet,
  DEFAULT_ROLE, isCheckerRole, checkStepNow, taskPhase, choiceLines, DRIVE_HERE_LABEL, showsDriveButton,
  searchTasks, showsHeader, type BoardPage, groupLabel,
  LIVE_TABS, tabRow, LIVE_VIEW_KEYS, liveKeys, searchLine, modeButton, hintLines, roleKeys, rolePromptKeys,
} from '../board'
import { notSetUpAnswer } from '../core/on-off'
import { type DefSource, type BrokenDef, defSource, brokenNamed, brokenLabel, defNamed } from '../core/def-files'
import { restFrame, type LogoFrame } from '../core/logo'
import { taskSections, runLines, type ReportPick, type TaskSection } from '../core/task-sections'
import { taskReports } from '../core/reports'
import type { TaskBranchFacts } from '../core/task-branch'
import { type RoleChange, changesOfRole } from '../core/role-changes'
import { defActions } from '../core/page-header'
import { type ActionGroup, groupSegLines, headerRule, inGroups, navHint, packGroups, type PageFrom, PILL_COLOR, pillText, placeIn, scoutButtons as headerScoutButtons, scoutListNames, sizeSegs, TASK_ID_COLOR, taskPlace, taskStateGroups, titleLines, whereLine } from '../core/page-header'
import { LIST_TONE, sessionNote } from '../core/details'
import type { SearchMore } from '../core/search'
import { isObj } from '../core/text'
import type { DiffFile } from '../core/review'
import { DEFAULT_NAME, dataDir } from '../name'
import { orgMemKeys, orgMemOfTopic, type OrgMemNote } from '../core/org-mem'
// T-798: the band, the Scouts tab and the Settings tab live in their own files (T-1251: the Live tab and the
// Organizational memory page too); their names are re-exported here, so every client still imports the board's view
// from this one file
import { type DefDraft, defsIn, settingsPlace, editOf, defEditPage, rolePromptPage, defPage, defsList, settingsBody, testSetsBody, testCommandsBody, TEST_SETS_PAGE, TEST_COMMANDS_PAGE, SETTINGS_OPEN, defEditKeys, settingGroupOf, roleListIds } from './board-view-settings'
import { scoutsBody } from './board-view-scouts'
import { orgMemPageTopic, orgMemIn, liveBody, orgMemBody } from './board-view-live'
import type { TodayRange } from '../core/live-today'
export * from './board-view-band'
export * from './board-view-live'
export * from './board-view-scouts'
export * from './board-view-settings'

/** The view file's name, in the data folder (.<name>/view.json). */
export const VIEW_FILE = 'view.json'

/** What the view file holds: the published view, and what the TUI needs to draw the banner and band. */
export type ViewFile = {
  /** the project's main folder */
  root: string
  home: string
  /** the plugin's name ("symcc") */
  name: string
  /** the plugin's version ('' = not known) */
  version: string
  /** when it was written (ms) */
  written_at: number
  /** T-841: /enable ran in this session: its TUI window opens the board once (at: when, ms) */
  open_now?: { session: string; at: number }
  view: PaneView & { scout_runs?: ScoutRuns; scout_results?: Record<string, string>; roles?: ViewDef[]; kinds?: ViewDef[]; changes?: ViewChanges; org_mem?: OrgMemNote[] }
}

/** The files each task in review changed (not an answered investigation's), or why they can't be read (view.ts puts
 *  them in the view file, T-580: the TUI can't run git; its task page lists them under Changes). */
export type ViewChanges = Record<string, { files: DiffFile[]; error: string }>

import type { WorkflowName } from '../core/workflows'

/** One role or task type as the Roles and Task types pages show it(view.ts puts them in the view file, made with viewDefs). */
export type ViewDef = {
  name: string
  description: string
  /** built-in, replaced (the owner's copy of a built-in) or added; '' when the owner's file can't be read */
  source: DefSource | ''
  /** turned off (the checker role never shows as off: its off only keeps it out of the task roles) */
  off: boolean
  /** a role's model ('' = the session's), skills and extra tools */
  model?: string
  skills?: string[]
  tools?: string[]
  /** a task type's workflow (T-1292) */
  workflow?: WorkflowName
  /** a prose-only role (code: false, T-900) */
  code?: false
  /** a role's checklist, or a kind's body */
  text: string
  warning?: string
  /** why the owner's file can't be read (brokenLabel) */
  broken?: string
  /** its file, as the pages name it */
  file: string
  /** whether it can be turned off and on here (not general, the checker role, change or investigation) */
  canOff: boolean
  /** whether Reset to built-in works: the owner's copy of a built-in (or a broken file with a built-in's name) */
  canReset: boolean
  /** whether Remove works (T-706, as on Claude Code's page): an added one, or a broken file with no built-in's name */
  canRemove: boolean
  /** T-871: a replaced role's differences from the built-in role (core's roleChanges) */
  changes?: RoleChange[]
  /** T-871: the day the owner's file was last changed ("2026-11-22") */
  changed_at?: string
}

/** The roles or task types as the view file carries them: each merged one (built-in, or the owner's over it) in order, then
 *  the owner's files that can't be read. `dir` is the owner's folder for them (".symcc/roles"). */
export function viewDefs(def: 'role' | 'kind', all: readonly (RoleDef | KindDef)[], builtIn: readonly { name: string }[], project: readonly { name: string }[], broken: readonly BrokenDef[], dir: string, days: Record<string, string> = {}): ViewDef[] {
  const brokenRow = (b: BrokenDef): ViewDef => {
    const { canOff, canReset, canRemove } = defActions(def, b.name, undefined, true, builtIn)
    return { name: b.name, description: '', source: '', off: false, text: '', broken: brokenLabel(b), file: b.file, canOff, canReset, canRemove }
  }
  const rows = all.map((d): ViewDef => {
    const bad = brokenNamed(broken, d.name)
    if (bad) return brokenRow(bad)
    const source = defSource(d.name, builtIn, project) ?? 'built-in'
    const checker = def === 'role' && isCheckerRole(d.name)
    const { canOff, canReset, canRemove } = defActions(def, d.name, source, false, builtIn)
    const plugin = def === 'role' ? `roles/${d.name}.md` : `kinds/${d.name}.ts`
    const file = source === 'built-in' ? `${plugin} (in the plugin)` : `${dir}/${d.name}.md`
    const role = def === 'role' ? (d as RoleDef) : null
    const changes = role && source === 'replaced' ? changesOfRole(d.name, builtIn as readonly RoleDef[], project as readonly RoleDef[]) : null
    const at = role && source !== 'built-in' ? days[d.name] : ''
    return {
      name: d.name,
      description: d.description,
      source,
      off: !!d.off && !checker,
      ...(role ? { model: role.model ?? '', skills: [...role.skills], tools: [...(role.tools ?? [])], ...(role.code === false ? { code: false as const } : {}) } : {}),
      ...(role ? {} : { workflow: (d as KindDef).workflow ?? 'code' }),
      text: role ? role.prompt : (d as KindDef).body,
      ...(role?.warning ? { warning: role.warning } : {}),
      file,
      canOff,
      canReset,
      canRemove,
      ...(changes ? { changes } : {}),
      ...(at ? { changed_at: at } : {}),
    }
  })
  return [...rows, ...broken.filter(b => !defNamed(all, b.name)).map(brokenRow)]
}

/** One scout run as the scout's page lists it, with the ids of the tasks made from it. */
export type ScoutRun = { run: ScoutRunRecord; tasks: string[] }

/** Each scout's recent runs, newest first (view.ts puts them in the view file; a scout with none is left out). */
export type ScoutRuns = Record<string, ScoutRun[]>

/** How many runs of each scout the view file keeps. */
export const VIEW_RUNS_KEPT = 20

/** The panel's four views, as the Claude Code board's tabs: Live (T-692), Tasks, Scouts and Settings (keys l, t, s and c). */
export type PanelTab = 'tasks' | 'live' | 'scouts' | 'settings'

/** The tabs in order, with their keys (core's LIVE_TABS, as the Claude Code board's tab row). */
export const PANEL_TABS: readonly { tab: PanelTab; label: string; key: 't' | 'l' | 's' | 'c' }[] = LIVE_TABS

/** The view file's text. */
export const viewFileText = (f: ViewFile) => JSON.stringify(f) + '\n'

/** The view file read back, or null when the text is no view file (missing, half written, from another version). */
export function parseViewFile(text: string | null | undefined): ViewFile | null {
  if (!text) return null
  try {
    const f = JSON.parse(text) as Partial<ViewFile> | null
    if (!f || typeof f !== 'object' || !f.view || !Array.isArray(f.view.tasks)) return null
    const s = (x: unknown) => (typeof x === 'string' ? x : '')
    const { scout_runs, ...rest } = f.view
    const runs = isObj(scout_runs) ? { scout_runs } : {}
    if (!rest.scout_results || typeof rest.scout_results !== 'object' || Array.isArray(rest.scout_results)) delete rest.scout_results
    if (!Array.isArray(rest.roles)) delete rest.roles
    if (!Array.isArray(rest.kinds)) delete rest.kinds
    if (!Array.isArray(rest.org_mem)) delete rest.org_mem
    // T-727: the Live tab's Branches figures; a broken value is left out (no section)
    const br = rest.branches as Partial<NonNullable<PaneView['branches']>> | undefined
    if (!br || typeof br !== 'object' || typeof br.into !== 'string' || !Array.isArray(br.commits) || !br.tasks || typeof br.tasks !== 'object') delete rest.branches
    // T-1199: a broken per-repo list is left out (the one-repo figures stay)
    else if (br.repos !== undefined && !(Array.isArray(br.repos) && br.repos.every(x => x && typeof x === 'object' && typeof x.name === 'string' && typeof x.project === 'string' && typeof x.into === 'string' && Array.isArray(x.commits) && x.tasks && typeof x.tasks === 'object'))) rest.branches = { ...br, repos: undefined } as never
    // T-769: ▍Today's lead, scout and cost figures; a broken value is left out
    const team = rest.today_team as Partial<NonNullable<PaneView['today_team']>> | undefined
    if (!team || typeof team !== 'object' || typeof team.day !== 'string') delete rest.today_team
    if (!isObj(rest.changes)) delete rest.changes
    // T-761: each task page's Branch section facts; a broken one is left out (that task's page has no section)
    if (isObj(rest.task_branches)) {
      const ok = (x: Partial<TaskBranchFacts> | null) => !!x && typeof x === 'object' && typeof x.branch === 'string' && typeof x.into === 'string' && !!x.tip && typeof x.tip.sha === 'string' && Array.isArray(x.main) && Array.isArray(x.commits)
      rest.task_branches = Object.fromEntries(Object.entries(rest.task_branches).filter(([, x]) => ok(x as Partial<TaskBranchFacts> | null)))
    } else delete rest.task_branches
    const view ={ ...rest, ...runs, working: Array.isArray(f.view.working) ? f.view.working : [], scouts: Array.isArray(f.view.scouts) ? f.view.scouts : [], test_commands: Array.isArray(f.view.test_commands) ? f.view.test_commands : [] }
    const om = f.open_now
    const open_now = om && typeof om === 'object' && typeof om.session === 'string' && Number.isFinite(om.at) ? { open_now: { session: om.session, at: om.at } } : {}
    return { root: s(f.root), home: s(f.home), name: s(f.name) || DEFAULT_NAME, version: s(f.version), written_at: Number(f.written_at) || 0, ...open_now, view }
  } catch {
    return null
  }
}

/** The panel's keys (see panelKeys for which ones each page offers). */
/** `prev` and `next` (T-751, keys [ and ]): the previous and the next task or scout of the list a page was opened from. */
export type PanelKey = 'up' | 'down' | 'open' | 'back' | 'close' | 'prev' | 'next' | LetterKey | ChoiceKey

/** The letter keys the panel takes, each pressed as itself (the task page's take core's taskActions keys: u resume,
 *  z stash to backlog, v keep as a note, l role, h already merged, n needs review); and on the list (T-685) f search
 *  and m the board mode, as on Claude Code's list; (T-706) g Set up git (the banner's button), n a new role, kind or
 *  scout, e and d a role's or kind's Edit and Remove. j and k are not here: they always move (KEY_BINDS). */
export const LETTER_KEYS = ['a', 'x', 'd', 't', 's', 'c', 'r', 'p', 'o', 'e', 'u', 'z', 'v', 'l', 'h', 'n', 'f', 'm', 'g'] as const
export type LetterKey = (typeof LETTER_KEYS)[number]
const isLetterKey = (k: string): k is LetterKey => (LETTER_KEYS as readonly string[]).includes(k)

/** The number keys that pick a page's answer choice (T-583): 1 is the first choice. */
export type ChoiceKey = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
export const CHOICE_KEYS: readonly ChoiceKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

/** The list's groups that open and close (▸ Backlog, ▸ Done, ▸ Dropped). */
export type PanelGroup = 'backlog' | 'done' | 'dropped'

/** What a mouse click on a line or a piece of it does (T-558): open a task or question, open or close a group, or
 *  press one of the panel's keys (a key hint in the footer works as a button); and (T-559) go to a tab, open a scout
 *  or one of its runs, or change a setting; and (T-562) open a page under Settings: the Roles or Kinds list ("roles", "kinds") or one
 *  role's or kind's page ("role:tester", "kind:bug", see settingsPlace); and (T-583) pick answer choice `choice`
 *  (1 = the first of answerOptions) of the open task or question; and (T-585) open or close a Settings group (its title);
 *  and (T-680) press a task page's button that has no key (Drop in review): `action`, its id in core's taskActions;
 *  and (T-706) on a role's or kind's edit page, change one of its boxes (`editField`) or press Save (`save`);
 *  and (T-946) open or fold an older day's row in the open Done group (`day`, "2026-11-22"). */
export type PanelHit = { logo: true } | { open: string } | { group: PanelGroup } | { more: 'backlog' } | { day: string } | { key: PanelKey } | { tab: PanelTab } | { scout: string } | { run: string } | { setting: SettingName } | { page: string } | { choice: number } | { settingGroup: string } | { action: TaskActionId } | { editField: DefEditField } | { testSet: string } | { testCmd: string } | { save: true } | { report: ReportPick } | { range: TodayRange }

/** One colored piece of a line, with what a click on it does (only the footer's key hints have one). */
export type DrawSeg = Seg & { hit?: PanelHit }

/** One drawn line: colored pieces of text (colors are core's names: 'ide', 'inactive', 'warning', ...). */
export type Line = DrawSeg[]

/** A line's plain text (for tests and plain output). */
export const lineText = (l: Line) => l.map(s => s.text).join('')

// ---------------- the board panel ----------------

/** What the panel has chosen: the task or question open ('' = the list), the row the cursor is on in the list, the
 *  groups opened or closed (GROUPS_OPEN when left out), how many lines the list or page is scrolled down, and the
 *  panel's height in rows when known (it bounds the scroll). */
export type PanelChoice = {
  opened: string
  cursor: number
  groups?: Partial<Record<PanelGroup, boolean>>
  scroll?: number
  rows?: number
  /** the tab shown (default: tasks); on the Scouts tab `opened` is the open scout's name and `cursor` the row on its page */
  tab?: PanelTab
  /** the open run of the open scout (its end time, '' = the scout's page) */
  run?: string
  /** that run's report text: undefined while it is read, null when it can't be read */
  report?: string | null
  /** the Settings groups open (their titles, T-585; SETTINGS_OPEN when left out) */
  settingsOpen?: readonly string[]
  /** the answer the owner just sent from this panel (T-583): the open page says it was sent */
  sent?: { id: string; answer: string }
  /** the open task's latest report (T-580), read from its file: its text undefined while it is read, null when it can't be */
  taskReport?: { file: string; text: string | null | undefined }
  /** T-1104: the agent picked in the Runs section whose report the Report section shows (left out: the latest worker report) */
  taskPick?: ReportPick
  /** T-1104: the cursor over the task page's pressable Runs lines (Enter shows that line's report) */
  pageCursor?: number
  /** the task whose approve this panel just sent, and when (ms): its page shows the approve's first step at once (see
   *  approveSent), as Claude Code's task page does */
  approving?: ApproveSent
  /** the task list's search (T-685, core's searchTasks words, as Claude Code's [f] search); '' or left out = none */
  search?: string
  /** T-904: what the search may match beyond a view task's own fields (a slim finished task's details and request,
   *  read from its parts file while a search is on, core's searchParts); none when left out */
  searchMore?: SearchMore
  /** the open role's or kind's edit mode (T-706, Claude Code's Edit), when it is for the open page */
  edit?: DefDraft
  /** the tab the open task's page was opened from (T-751: its Back link says "‹ Live", and prev/next go through the
   *  Live tab's tasks); the Tasks list when left out */
  from?: PageFrom
  /** T-945: the whole backlog is shown, not only its first BACKLOG_SHOWN rows (Enter or a click on "… N more") */
  backlogAll?: boolean
  /** T-946: the older days open in the Done group ("2026-11-22"), as the terminal's openDays; none when left out */
  openDays?: string[]
  /** T-1281: the range the Live tab's Today section shows (today when left out) */
  range?: TodayRange
}

/** An approve this panel sent: the task and when (ms). */
export type ApproveSent = { id: string; at: number }
/** How long an approve sent from the panel shows as started while the board shows none of its steps yet. */
export const APPROVE_SENT_MS = 60_000

/** Whether approve `a` (sent from this panel) still counts as started before its first step is on the board: its task
 *  is still in review with no check step yet, and it was sent less than APPROVE_SENT_MS ago. Once a step shows, the
 *  board carries it (and when that step ends with the task back in review, the approve is over). */
export function approveSent(f: ViewFile | null, a: ApproveSent | undefined, nowMs: number): boolean {
  const t = a ? f?.view.tasks.find(x => x.id === a.id) : undefined
  return !!a && !!t && t.status === 'review' && !checkStepNow(t, nowMs) && nowMs - a.at < APPROVE_SENT_MS
}

/** The panel as drawn: its lines, what a click on each line does (null: nothing), the ids of the rows the cursor
 *  goes over (tasks, questions and the groups' rows, see groupId; in order), the one under the cursor, its keys, and
 *  the scroll it was drawn with (kept within the list's or page's length). */
export type PanelDraw = {
  lines: Line[]
  hits: (PanelHit | null)[]
  ids: string[]
  selected: string
  keys: KeyHint[]
  scroll: number
  /** how many of the first lines stay put when the body scrolls (the banner, the tabs, the rule and the page's title) */
  fixed: number
  /** how many drawn lines the body has in all (what scrolls) */
  bodyLines: number
  /** how many of the last lines are the footer (its rule, the list's mode row, the key hints), which never scroll */
  footer: number
}

/** Which groups are open at first: the backlog (its first rows), not Done and Dropped. */
export const GROUPS_OPEN: Record<PanelGroup, boolean> = { backlog: true, done: false, dropped: false }

/** A group's row as a cursor id ("group:done"), and back (null for a task's or question's id). */
export const groupId = (g: PanelGroup) => `group:${g}`
export const groupOf = (id: string): PanelGroup | null => (id.startsWith('group:') ? (id.slice(6) as PanelGroup) : null)
/** T-945: the backlog's "… N more (Enter to show all)" row as a cursor id. */
export const BACKLOG_MORE_ID = 'backlog-more'
/** T-946: an older day's row in the open Done group as a cursor id ("day:2026-11-22"), and back (null for others). */
export const dayId = (day: string) => `day:${day}`
export const dayOfId = (id: string): string | null => (id.startsWith('day:') ? id.slice(4) : null)

/** The key a key hint's word stands for, so a click on the hint does what the key does ('' for "move"). */
const HINT_KEY: Record<string, PanelKey> = { open: 'open', edit: 'open', 'open/close': 'open', close: 'close', back: 'back', change: 'open', report: 'open' }

/** What a click on key hint `k` presses: its own letter key, else the key its word stands for (Enter opens, b back...). */
export const hintKey = (k: KeyHint): PanelKey | undefined => (isLetterKey(k.key) ? k.key : HINT_KEY[k.word])

/** The footer's key hints as pieces, each a button for its key: "a approve · x reject · b back". */
export function hintSegs(keys: KeyHint[]): Line {
  return keys.flatMap((k, i) => [
    ...(i ? [{ text: ' · ', color: 'inactive' }] : []),
    { text: hintLineText([k]), color: 'inactive', ...(hintKey(k) ? { hit: { key: hintKey(k)! } } : {}) },
  ])
}

/** The banner's tones in core's color names. */
const TONE: Record<BannerTone, string> = { accent: 'ide', plain: 'text', dim: 'inactive', warning: 'warning' }

/** Whether the view still has a page for this id (a task or a question); an open task that left the view
 *  (archived, removed, or the view file gone) falls back to the list. */
export function hasPage(f: ViewFile | null, id: string, tab: PanelTab = 'tasks'): boolean {
  if (!id || !f) return false
  // the Live tab's one page: the Organizational memory page (T-687)
  if (tab === 'live') return orgMemPageTopic(id) !== null
  if (tab === 'scouts') return (f.view.scouts ?? []).some(x => x.name === id)
  if (tab === 'settings') return id === TEST_SETS_PAGE || id === TEST_COMMANDS_PAGE || !!settingsPlace(f, id)
  return f.view.tasks.some(x => x.id === id) || (f.view.questions ?? []).some(x => x.id === id)
}

/** Scout `scout`'s recent runs in the view file, newest first. */
export const scoutRunsIn = (f: ViewFile | null, scout: string): ScoutRun[] => (Array.isArray(f?.view.scout_runs?.[scout]) ? f!.view.scout_runs![scout]! : [])

/** The Settings pages that list roles or task types. */
type DefList = SettingPage

/** The banner's git row (T-706, as Claude Code's): with no git repo or no commit yet, what is wrong and the
 *  "[ Set up git (g) ]" button, which asks for a yes before /<name>-settings git setup; no row otherwise. */
export function gitRowLines(v: Pick<PaneView, 'git_state'> & Partial<Pick<PaneView, 'git_install'>>, w: number, name: string = DEFAULT_NAME): Line[] {
  const missing = v.git_state === 'no-git'
  if (!missing && v.git_state !== 'no-commits') return []
  // the panel clips long lines, so the notice wraps; the button goes at the end of the last line when it fits, else on its own line
  const lines: Line[] = wrapSegs([{ text: gitNotice(v.git_state!, v.git_install ?? '', name), color: 'warning' }], w)
  const b = missing ? CHECK_GIT_BUTTON : SETUP_GIT_BUTTON
  const button = buttonText(b)
  const last = lines[lines.length - 1]
  const used = last ? last.reduce((n, p) => n + p.text.length, 0) + 1 : 0
  const piece: DrawSeg = { text: button, color: 'ide', hit: b.hit }
  if (last && used + button.length <= w) last.push({ text: ' ', color: 'warning' }, piece)
  else lines.push([piece])
  return lines
}

/** T-1052: the banner's Drive here button (d), shown while another session drives (and this window is on). */
export const DRIVE_HERE_BUTTON: PanelButton = { label: DRIVE_HERE_LABEL, hit: { key: 'd' } }

/** The banner's Check again button (g) while git is not installed: looks again, so installing git by hand moves the notice on. */
export const CHECK_GIT_BUTTON: PanelButton = { label: 'Check again (g)', hit: { key: 'g' } }

/** The banner's Set up git button (g). */
export const SETUP_GIT_BUTTON: PanelButton = { label: 'Set up git (g)', hit: { key: 'g' } }

/** What the Set up git button asks before it sends the command (setup_git's own steps, in short). */
export const SETUP_GIT_ASK = 'Set up git here? It runs git init on main (if there is no repo), writes a .gitignore and makes a first commit of the current files, leaving out ones that look like secrets; it never pushes.'

/** The open scout, when the Scouts tab shows one's page. */
export const scoutNamed = (f: ViewFile | null, name: string): SymccScout | undefined => (name ? f?.view.scouts?.find(x => x.name === name) : undefined)

/**
 * The keys of the list, and of a task's or question's page (the main actions only); on the Scouts tab, of the list,
 * (`merging`: the task's approve is in progress, see approveInProgress, so no approve, reject or merge now),
 * a scout's page (r run now, p pause or resume, e edit) and a run's page; on the Settings tab, of the settings list,
 * the Roles and Task types lists and a role's or kind's page (o turn off or on, r reset to the built-in one).
 */
export function panelKeys(f: ViewFile | null, opened: string, tab: PanelTab = 'tasks', run = '', heading = false, merging = false): KeyHint[] {
  return tabKeys(f, opened, tab, run, heading, merging)
}

/** The keys of the Live tab (core's liveKeys), but w (watch worker: OpenCode's panel can't show a worker's session). */
export const panelLiveKeys = (): KeyHint[] => liveKeys().filter(k => k.key !== 'w')

/** T-1104: whether task `t`'s Runs section has a line to press (an agent or try with a report file). */
export const taskHasRunLines = (t: BoardTask): boolean => !!t.runs?.some((r, i) => runLines(t, r, i, 0, null).some(l => l.pick))

function tabKeys(f: ViewFile | null, opened: string, tab: PanelTab, run: string, heading: boolean, merging: boolean): KeyHint[] {
  if (tab === 'live') return orgMemPageTopic(opened) !== null ? orgMemKeys(false, orgMemOfTopic(orgMemIn(f), orgMemPageTopic(opened)).length > 0) : panelLiveKeys()
  const move = { key: '↑↓', word: 'move' }
  const views = { key: LIVE_VIEW_KEYS, word: 'views' }
  const close = { key: 'Esc', word: 'close' }
  const back = { key: 'b', word: 'back' }
  if (tab === 'settings') {
    if (opened === TEST_SETS_PAGE) return testSetsKeys()
    if (opened === TEST_COMMANDS_PAGE) return testCommandsKeys()
    const place = settingsPlace(f, opened)
    // the settings list: core's keys, as Claude Code's (Enter open/close on a group heading, else change)
    if (!place) return settingsKeys(heading)
    // the Roles and Task types lists: Claude Code's keys (n makes a new one)
    if (!place.def) return place.list === 'roles' ? rolesKeys() : kindsKeys()
    if (place.prompt) return rolePromptKeys()
    // core's keys of Claude Code's role page (T-706: with Edit and Remove); a role's page has none (T-871: its header
    // has the buttons, as Claude Code's)
    const d = place.def
    if (place.list === 'roles' && !d.broken) return []
    return roleKeys({ canEdit: !d.broken, canOff: d.canOff, off: d.off, canReset: d.canReset, canRemove: d.canRemove, canSeePrompt: place.list === 'roles' && !d.broken })
  }
  if (tab === 'scouts') {
    const sc = scoutNamed(f, opened)
    if (!sc) return [move, { key: 'Enter', word: 'open' }, views, close]
    if (run && scoutRunsIn(f, sc.name).some(x => x.run.ended === run)) return [back]
    const runs = scoutRunsIn(f, sc.name).length ? [move, { key: 'Enter', word: 'report' }] : []
    return [...(sc.running ? [] : [{ key: 'r', word: 'run now' }]), { key: 'p', word: sc.paused ? 'resume' : 'pause' }, { key: 'e', word: 'edit' }, { key: 'f', word: 'findings' }, ...runs, back]
  }
  if (!opened) return [move, { key: 'Enter', word: 'open' }, views, close]
  const t = f?.view.tasks.find(x => x.id === opened)
  const q = f?.view.questions?.find(x => x.id === opened)
  if (q) return [{ key: 'a', word: 'answer' }, back]
  if (!t) return [back]
  const asks = !!taskAsks(t, f?.view.max_minutes)
  // T-1104: 1-9 a try's worker report (when no question takes the number keys), and Enter on a pressable Runs line its report
  const tries = taskReports(t).map(r => r.try).filter(n => n >= 1 && n <= 9)
  const reportKeys = [
    ...(!asks && taskReports(t).length > 1 && tries.length ? [{ key: tries.length > 1 ? `${tries[0]}-${tries.at(-1)}` : `${tries[0]}`, word: "a try's report" }] : []),
    ...(taskHasRunLines(t) ? [move, { key: 'Enter', word: 'on a Runs line: its report' }] : []),
  ]
  return [...(asks ? [{ key: 'a', word: 'answer' }] : []), ...panelTaskActions(t, merging).map(a => ({ key: a.key!, word: a.word })), ...reportKeys, back]
}

/** Whether task `t`'s approve is in progress at `nowMs`: this panel just sent it (approveSent, `approving`), or the board
 *  shows it running (taskPhase's `approved` with a step). Its page then offers no approve, reject or merge now, as the
 *  terminal's while its merging line shows. */
export function approveInProgress(f: ViewFile | null, t: BoardTask, approving: ApproveSent | undefined, nowMs: number): boolean {
  const p = taskPhase(t, nowMs, undefined, { merging: approving?.id === t.id && approveSent(f, approving, nowMs) })
  return p.approved && !!p.stage
}

/** The panel's lines: the banner and rule, then the list or the open task's (or question's) page, then the keys. */
export function panelLines(f: ViewFile | null, choice: PanelChoice, nowMs: number, width: number, logo: LogoFrame = restFrame()): PanelDraw {
  const w = Math.max(20, Math.floor(width))
  if (!f) {
    const lines: Line[] = [[{ text: `${boardBrand(DEFAULT_NAME)}`, color: 'ide', bold: true }], [{ text: notSetUpAnswer(), color: 'inactive' }]]
    return { lines, hits: lines.map(() => null), ids: [], selected: '', keys: [], scroll: 0, fixed: lines.length, bodyLines: 0, footer: 0 }
  }
  // the shared note says "set up git (g)": this panel has the g key and the Set up git button too (T-706)
  const v = f.view
  const banner: Line[] = bannerLines({ ...v, max_parallel: v.max_parallel ?? 0, max_minutes: v.max_minutes ?? 0, auto_retries: v.auto_retries ?? 0, mode: v.mode }, f.root, f.home, v.driving ?? false, w, nowMs, f.name, logo, f.version).map(l => [
    // a double click on the logo plays the board's sound (tui.ts)
    ...(l.art ? [{ text: l.art, color: 'ide', hit: { logo: true } as PanelHit }] : []),
    ...l.parts.map(p => ({ text: p.text, color: TONE[p.tone], ...(p.bold ? { bold: true } : {}) })),
  ])
  if (showsDriveButton(v, v.driving ?? false)) banner.push([{ text: buttonText(DRIVE_HERE_BUTTON), color: 'ide', hit: DRIVE_HERE_BUTTON.hit }])
  banner.push(...gitRowLines(v, w, f.name))
  const tab = choice.tab ?? 'tasks'
  // T-700: the header (banner, tabs, rule) only on a list page, as on the terminal panel and VS Code (core's showsHeader)
  const top = showsHeader(boardPageOf(f, choice)) ? [...banner, ...tabsLines(tab, w, v.tasks.length, (v.scouts ?? []).length), [{ text: bannerRule(w), color: 'ide' }]] : []
  // the list's footer has Claude Code's board-mode row (T-685): the mode, its [m] button and (no search on) [f] search
  let modeRow: Line[] = []
  let body: { lines: Line[]; hits?: (PanelHit | null)[] | null; ids: string[]; selected: string; head?: number; bottom?: Line[] }
  let keys: KeyHint[]
  if (tab === 'live') {
    // T-687: the Organizational memory page, opened from the button at the tab's bottom
    const topic = orgMemPageTopic(choice.opened)
    body = topic !== null ? orgMemBody(f, choice.cursor, w, topic) : liveBody(f, choice.cursor, nowMs, w, choice.range)
    keys = panelKeys(f, topic !== null ? choice.opened : '', 'live')
  } else if (tab === 'scouts') {
    body = scoutsBody(f, choice, nowMs, w)
    keys = panelKeys(f, choice.opened, 'scouts', choice.run ?? '')
  } else if (tab === 'settings') {
    const place = settingsPlace(f, choice.opened)
    const editing = editOf(f, choice)
    const testCmds = choice.opened === TEST_COMMANDS_PAGE
    const testSets = choice.opened === TEST_SETS_PAGE || testCmds
    body = testCmds ? testCommandsBody(f, choice.cursor, w) : testSets ? testSetsBody(f, choice.cursor, w) : editing && place?.def ? defEditPage(f, place.list as DefList, place.def, editing, choice.cursor, w) : place?.prompt && place.def ? rolePromptPage(place.def, place.prompt, w) : place?.def ? defPage(f, place.list as DefList, place.def, w) : place ? defsList(f, place.list as DefList, choice.cursor, w) : settingsBody(f, choice.cursor, choice.settingsOpen ?? SETTINGS_OPEN, w)
    keys = editing ? defEditKeys() : panelKeys(f, place || testSets ? choice.opened : '', 'settings', '', !place && !testSets && !!settingGroupOf(body.selected))
  } else {
    const t = choice.opened ? f.view.tasks.find(x => x.id === choice.opened) : undefined
    // the approve in progress takes the same buttons and keys away (approveInProgress)
    const busy = !!t && approveInProgress(f, t, choice.approving, nowMs)
    const page = choice.opened ? openedPage(f, choice.opened, nowMs, w, choice.sent?.id === choice.opened ? choice.sent.answer : '', choice.taskReport, choice.approving?.id === choice.opened && approveSent(f, choice.approving, nowMs), busy, choice.from ?? 'tasks', choice.search ?? '', choice.searchMore, choice.taskPick, choice.pageCursor ?? 0) : null
    body = page ?? listBody(f, choice.cursor, { ...GROUPS_OPEN, ...choice.groups }, nowMs, w, choice.search ?? '', choice.searchMore, choice.backlogAll ?? false, choice.openDays ?? [])
    keys = panelKeys(f, page ? choice.opened : '', 'tasks', '', false, !!page && busy)
    if (!page) modeRow = modeLines(f, !!choice.search?.trim(), w)
  }
  // T-751: "[ ] prev/next" on a task's or scout's page with others in its list, before "b back"
  const place = pagePlace(f, choice, nowMs)
  if (place && place.of > 1 && keys.at(-1)?.key === 'b') keys = [...keys.slice(0, -1), navHint('opencode'), keys.at(-1)!]
  // T-933: the page's bottom lines (the Live tab's legend) come last, below the key line, cut to the panel's width
  const foot: Line[] = [[{ text: footerRule(w), color: 'subtle' }], ...modeRow, ...hintLines(keys, w).map(hintSegs), ...(body.bottom ?? []).flatMap(l => drawnLines(l, w))]
  // T-627: every line is cut into the rows it really takes (drawn lines: no line wider than the panel, none with a
  // line break inside), so the scroll counts what is on screen. The page's own title stays with
  // the banner and the tabs at the top; the mouse wheel scrolls only the rest, between them and the footer, down to its
  // last screenful (its last line when the panel's height isn't known).
  const hits0 = body.hits ?? body.lines.map(() => null)
  const drawnHead: Line[] = []
  const drawnBody: Line[] = []
  const bodyHits: (PanelHit | null)[] = []
  body.lines.forEach((l, i) => {
    for (const d of drawnLines(l, w)) {
      if (i < (body.head ?? 0)) drawnHead.push(d)
      else drawnBody.push(d), bodyHits.push(hits0[i] ?? null)
    }
  })
  // a panel too low to keep the page's title and still show 3 lines of the rest: the title scrolls with the rest
  if (choice.rows && drawnHead.length && Math.floor(choice.rows) - top.length - drawnHead.length - foot.length < 3) {
    drawnBody.unshift(...drawnHead)
    bodyHits.unshift(...drawnHead.map(() => null))
    drawnHead.length = 0
  }
  const fixed = [...top, ...drawnHead]
  const room = choice.rows ? Math.max(1, Math.floor(choice.rows) - fixed.length - foot.length) : 0
  const scroll = Math.max(0, Math.min(Math.floor(choice.scroll ?? 0), drawnBody.length - Math.max(1, room)))
  // with the height known, exactly one screenful: the window of the body, then blank rows down to the footer, so the
  // footer stays at the bottom and every row is drawn again (nothing left over from a longer page)
  const shown = room ? drawnBody.slice(scroll, scroll + room) : drawnBody.slice(scroll)
  const pad = room ? room - shown.length : 0
  return {
    lines: [...fixed, ...shown, ...Array.from({ length: pad }, (): Line => [{ text: ' ', color: 'text' }]), ...foot],
    hits: [...fixed.map(() => null), ...bodyHits.slice(scroll, scroll + shown.length), ...Array.from({ length: pad }, () => null), ...foot.map(() => null)],
    ids: body.ids,
    selected: body.selected,
    keys,
    scroll,
    fixed: fixed.length,
    bodyLines: drawnBody.length,
    footer: foot.length,
  }
}

/** The place of the open task's or scout's page in the list it was opened from (core's taskPlace, placeIn): what
 *  prev and next ([ and ]) go through; null on any other page. */
export function pagePlace(f: ViewFile | null, choice: Pick<PanelChoice, 'tab' | 'opened' | 'run' | 'search' | 'from' | 'searchMore'>, nowMs: number) {
  const page = boardPageOf(f, choice)
  if (!f) return null
  if (page === 'task') return taskPlace(f.view, choice.opened, choice.from ?? 'tasks', nowMs, choice.search ?? '', choice.searchMore)
  if (page === 'scout') return placeIn(scoutListNames(f.view.scouts ?? []), choice.opened)
  if (page === 'role') return placeIn(roleListIds(f), choice.opened)
  return null
}

/** Which page the panel shows for `choice` (core's BoardPage, the same names on every board): a tab's list, a list
 *  under Settings, or the page of one task, question, scout, scout run, role, kind or role prompt. */
export function boardPageOf(f: ViewFile | null, choice: Pick<PanelChoice, 'tab' | 'opened' | 'run' | 'edit'>): BoardPage {
  const tab = choice.tab ?? 'tasks'
  if (tab === 'live') return orgMemPageTopic(choice.opened) !== null ? 'orgmem' : 'live'
  if (tab === 'scouts') {
    const sc = scoutNamed(f, choice.opened)
    if (!sc) return 'scouts'
    return choice.run && scoutRunsIn(f, sc.name).some(x => x.run.ended === choice.run) ? 'scout-run' : 'scout'
  }
  if (tab === 'settings') {
    if (choice.opened === TEST_SETS_PAGE) return 'testsets'
    if (choice.opened === TEST_COMMANDS_PAGE) return 'testcmds'
    const place = settingsPlace(f, choice.opened)
    if (!place) return 'settings'
    if (place.prompt && place.def) return 'role-prompt'
    if (place.def && editOf(f, choice)) return place.list === 'roles' ? 'role-edit' : 'kind-edit'
    if (place.def) return place.list === 'roles' ? 'role' : 'kind'
    return place.list
  }
  if (!choice.opened || !f) return 'tasks'
  if (f.view.tasks.some(x => x.id === choice.opened)) return 'task'
  return (f.view.questions ?? []).some(x => x.id === choice.opened) ? 'question' : 'tasks'
}

/** The list footer's board-mode row, as Claude Code's (T-685): the mode in its color, its "[m] approve merge" button
 *  (it sends /<name>-mode with the mode it switches to), and "[f] search" when no search is on; going on to another row
 *  when it doesn't fit, never cutting a button. */
function modeLines(f: ViewFile, searching: boolean, w: number): Line[] {
  const mode = modeOf(f.view)
  const label: DrawSeg = { text: modeLabel(mode), color: mode === 'paused' ? 'warning' : mode === 'review' ? 'suggestion' : 'text', bold: true }
  const buttons: PanelButton[] = [{ label: modeButton(mode), hit: { key: 'm' } }, ...(searching ? [] : [SEARCH_BUTTON])]
  const pieces: DrawSeg[] = [label, ...buttons.map(b => ({ text: buttonText(b), color: 'inactive', hit: b.hit }))]
  return packRows(pieces.map(p => p.text.length), Math.max(1, Math.floor(w)), 2).map(row => row.flatMap((k, i) => [...(i ? [{ text: i === 1 ? ' ' : '  ', color: 'inactive' }] : []), pieces[k]!]))
}

/** Line `l` as the rows it takes in a panel `w` wide: split at its line breaks, and a row wider than `w` broken
 *  (between words when it can) with the next row starting under the line's own indent. Each piece keeps its color,
 *  bold and hit. An empty line is one blank row. */
export function drawnLines(l: Line, w: number): Line[] {
  const width = Math.max(1, Math.floor(w))
  // split at line breaks first
  const rows: Line[] = [[]]
  for (const s of l) {
    s.text.replace(/\r/g, '').split('\n').forEach((part, i) => {
      if (i) rows.push([])
      if (part) rows[rows.length - 1]!.push({ ...s, text: part.replace(/\t/g, '  ') })
    })
  }
  const out: Line[] = []
  for (const row of rows) {
    const chars = row.flatMap((s, si) => [...s.text].map(c => ({ c, si })))
    if (chars.length <= width) {
      out.push(row.length ? row : [{ text: ' ', color: l[0]?.color ?? 'text' }])
      continue
    }
    // the line's own indent (at most half the width), repeated in front of each row it goes on to
    const firstText = chars.findIndex(x => x.c !== ' ')
    const lead = Math.min(Math.max(0, firstText), Math.floor(width / 2))
    let rest = chars
    let first = true
    while (rest.length) {
      const room = first ? width : width - lead
      let take = rest
      if (rest.length > room) {
        // break at the last space within the room, after the indent; a word longer than the room is cut
        const space = rest.slice(0, room + 1).map(x => x.c).lastIndexOf(' ')
        take = rest.slice(0, space > (first ? lead : 0) ? space : room)
      }
      rest = rest.slice(take.length)
      while (rest.length && rest[0]!.c === ' ') rest = rest.slice(1)
      // the row's pieces: runs of characters from the same piece of the line
      const pieces: { si: number; text: string }[] = []
      for (const x of take) {
        const last = pieces[pieces.length - 1]
        if (last && last.si === x.si) last.text += x.c
        else pieces.push({ si: x.si, text: x.c })
      }
      const out1: Line = [...(first || !lead ? [] : [{ text: ' '.repeat(lead), color: row[0]!.color }]), ...pieces.map(p => ({ ...row[p.si]!, text: p.text }))]
      const end = out1[out1.length - 1]
      if (end) end.text = end.text.trimEnd() || ' '
      out.push(out1.length ? out1 : [{ text: ' ', color: 'text' }])
      first = false
    }
  }
  return out
}

/** The tabs under the banner, as Claude Code's tab row (T-685, T-692): "[l]: Live │ [t]: Tasks (12) │ [s]: Scouts (3) │ [c]: Settings"
 *  (core's LIVE_TABS and tabRow: shorter words when narrow), the shown one bright and bold; each one a button for its
 *  tab. A panel too narrow even for the shortest words puts them on more rows, never cutting one. */
export function tabsLines(tab: PanelTab, w: number, tasks: number, scouts: number): Line[] {
  const count: Record<PanelTab, number | undefined> = { tasks, live: undefined, scouts, settings: undefined }
  const width = Math.max(1, Math.floor(w))
  const row = tabRow(PANEL_TABS.map(t => ({ key: t.key, label: t.label, count: count[t.tab] })), width)
  const segs: DrawSeg[] = PANEL_TABS.map((t, i) => ({ text: row.labels[i]!, color: t.tab === tab ? 'ide' : 'inactive', ...(t.tab === tab ? { bold: true } : {}), hit: { tab: t.tab } }))
  return packRows(segs.map(s => s.text.length), width, row.gap.length).map(r => r.flatMap((k, i) => [...(i ? [{ text: row.gap, color: 'subtle' }] : []), segs[k]!]))
}

/** What a body of the panel holds (between the tabs and the footer); its first `head` lines (the page's title) stay
 *  at the top while the rest scrolls. */
/** `head`: how many first lines are the page's title (they stay put); `bottom` (T-933): lines drawn below the footer's
 *  key line, the very last of the page (they stay put too). */
export type Body = { lines: Line[]; hits: (PanelHit | null)[]; ids: string[]; selected: string; head?: number; bottom?: Line[] }

/** The Back (b) button at the end of a list page (Scouts, Settings, Roles, Kinds, Organizational memory), as Claude Code's. */
export const backButton = (b: ReturnType<typeof bodyMaker>, w: number) => buttonLines([LIST_BACK_BUTTON], w).forEach(l => b.add(l))

/** A body being made: lines, each with what a click on it does. */
export function bodyMaker() {
  const lines: Line[] = []
  const hits: (PanelHit | null)[] = []
  const add = (l: Line, hit: PanelHit | null = null) => (lines.push(l), hits.push(hit))
  const blank = () => lines.length && add([{ text: ' ', color: 'text' }])
  const heading = (text: string) => add([{ text, color: 'text', bold: true }])
  return { lines, hits, add, blank, heading }
}

/** Text as lines of one color, each of its own lines wrapped to `w` after `indent` spaces. */
export const textLines = (text: string, color: string, w: number, indent = 2): Line[] =>
  text.split('\n').flatMap(l => (l.trim() ? wrapSegs([{ text: l, color }], w - indent).map(x => [{ text: ' '.repeat(indent), color }, ...x]) : [[{ text: ' ', color }]]))

/** The list: the questions for the owner, NEEDS YOU, what runs and waits to run, then the groups: the backlog (its
 *  first rows when open), done and dropped (their rows when open); the row under the cursor is marked with "›".
 *  With a search on (`search`, core's searchTasks words, T-685) only the matching tasks are listed, as on Claude Code's
 *  list: no questions, every group with a match open (the whole backlog), none without one; the search line and the
 *  [f] change search and [x] clear search buttons stay at the top. */
function listBody(f: ViewFile, cursor: number, open0: Record<PanelGroup, boolean>, nowMs: number, w: number, search = '', more?: SearchMore, backlogAll = false, openDays: readonly string[] = []): Body {
  const v = f.view
  const query = search.trim()
  const filtering = query !== ''
  const matching = filtering ? searchTasks(v.tasks, query, nowMs, v.archived_done, more) : v.tasks
  const parts = panelSections(matching, nowMs, localOffset(nowMs))
  const questions = filtering ? [] : (v.questions ?? [])
  const open: Record<PanelGroup, boolean> = filtering ? { backlog: true, done: true, dropped: true } : open0
  const backlog = open.backlog ? (filtering || backlogAll ? parts.backlog : parts.backlog.slice(0, BACKLOG_SHOWN)) : []
  // T-946: the open Done group lists today's tasks, then a folded row per older day ("▸ Yesterday · 6 done") whose
  // tasks show when that day is open (a search opens them all), as the terminal's and VS Code's lists
  const dayOpen = (day: string) => filtering || openDays.includes(day)
  const doneToday = open.done ? parts.doneToday : []
  const doneDays = open.done ? parts.doneDays : []
  const done = [...doneToday, ...doneDays.flatMap(g => (dayOpen(g.day) ? g.tasks : []))]
  const dropped = open.dropped ? parts.dropped : []
  const gone = filtering ? 0 : archivedOf(v).done
  const groups: { g: PanelGroup; label: string; all: SymccTask[]; rows: SymccTask[] }[] = [
    { g: 'backlog' as const, label: 'Backlog', all: parts.backlog, rows: backlog },
    { g: 'done' as const, label: 'Done', all: parts.done, rows: done },
    { g: 'dropped' as const, label: 'Dropped', all: parts.dropped, rows: dropped },
  ].filter(x => x.all.length || (x.g === 'done' && gone))
  const running = [...parts.doing, ...parts.todo]
  const listed = [...parts.needsYou, ...running, ...groups.flatMap(x => x.rows)]
  // the cursor's rows in the order drawn: questions, tasks, and each group's row before its tasks
  // T-945: the backlog's "… N more" row is a cursor stop after its tasks
  const hasMore = (x: (typeof groups)[number]) => x.g === 'backlog' && x.rows.length > 0 && x.all.length > x.rows.length
  const rowIds = (x: (typeof groups)[number]) =>
    x.g === 'done' ? [...doneToday.map(t => t.id), ...doneDays.flatMap(g => [dayId(g.day), ...(dayOpen(g.day) ? g.tasks.map(t => t.id) : [])])] : x.rows.map(t => t.id)
  const ids = [...questions.map(q => q.id), ...parts.needsYou.map(t => t.id), ...running.map(t => t.id), ...groups.flatMap(x => [groupId(x.g), ...rowIds(x), ...(hasMore(x) ? [BACKLOG_MORE_ID] : [])])]
  const at = ids.length ? Math.min(Math.max(0, cursor), ids.length - 1) : -1
  const selected = at >= 0 ? ids[at]! : ''
  const since = (id: string) => v.working.find(x => x.task === id)?.since
  const idWidth = Math.max(4, ...ids.filter(id => !groupOf(id) && !dayOfId(id) && id !== BACKLOG_MORE_ID).map(id => id.length))
  // a doing task: the total work time of all tries, "1h40m", "⊛ 9m", with no try mark (T-628: the band and the task
  // page show it); narrow, the time is left out (see rowStates)
  // T-893: one space between the state and the title ("T-888 ⊛ 1m title"), none when no row has a state
  const { states, width: cellWidth } = rowStates(listed, nowMs, since, cw => cw <= w - (4 + idWidth + 3 + 1) - TITLE_ROOM, false)
  const gap = cellWidth ? ' ' : ''
  const pointer = (id: string, indent: number) => (id === selected ? `${' '.repeat(Math.max(0, indent - 2))}› ` : ' '.repeat(indent))
  const lines: Line[] = []
  const hits: (PanelHit | null)[] = []
  const add = (l: Line, hit: PanelHit | null = null) => (lines.push(l), hits.push(hit))
  const blank = () => lines.length > top && add([{ text: ' ', color: 'text' }])
  const head = (text: string) => add([{ text, color: 'text', bold: true }])
  // the search line and its buttons, as Claude Code's (two columns between the buttons)
  if (filtering) {
    add([{ text: searchLine(query, matching.length, v.tasks.length), color: 'warning', bold: true }])
    for (const l of buttonLines([CHANGE_SEARCH_BUTTON, CLEAR_SEARCH_BUTTON], w, 2, 'inactive')) add(l)
  }
  const top = lines.length
  if (questions.length) {
    head(questionsLabel(questions.length))
    for (const q of questions) add(questionRow(q, pointer(q.id, 2), idWidth, w), { open: q.id })
  }
  const row = (x: SymccTask, indent: number): Line => {
    const closed = isFinished(x) || x.status === 'backlog'
    const lead = indent + idWidth + 3 + cellWidth + gap.length
    const fit = fitRow(lead, rowTitle(x), rowExtra(x, v.tasks, v.home_branch ?? '', v.max_minutes, nowMs), w, x.status === 'failed')
    const state = states.get(x.id) ?? { front: '', tag: '', back: '' }
    const sel = x.id === selected
    return [
      { text: pointer(x.id, indent), color: 'ide', bold: true },
      { text: x.id.padEnd(idWidth), color: closed ? 'inactive' : 'claude', bold: !closed || sel },
      // an approved task whose approve runs is shown as running (shownStatus): the doing tone, not bold
      { text: ` ${rowMark(x, nowMs)} ${state.front}${state.back}${gap}`, color: LIST_TONE[shownStatus(x, nowMs)]! },
      { text: fit.title, color: closed ? 'inactive' : 'text', ...(sel || ownersTurn(x, nowMs) ? { bold: true } : {}) },
      ...(fit.extra ? [{ text: `${fit.pad}${fit.extra}`, color: 'inactive' }] : []),
    ]
  }
  const task = (t: SymccTask, indent: number) => add(row(t, indent), { open: t.id })
  if (parts.needsYou.length) {
    blank()
    head(SECTION_LABEL.needsYou)
    for (const t of parts.needsYou) task(t, 2)
  }
  if (running.length) {
    blank()
    for (const t of running) task(t, 2)
  }
  if (!filtering && !questions.length && !parts.needsYou.length && !running.length) for (const l of ALL_CLEAR) add([{ text: `  ${l}`, color: 'inactive' }])
  const countWidth = Math.max(1, ...[parts.backlog, parts.done, parts.dropped].map(ts => String(ts.length).length))
  if (groups.length) blank()
  for (const x of groups) {
    const label = foldedRow(x.label, x.all.length, open[x.g], countWidth)
    add([{ text: `${pointer(groupId(x.g), 2)}${[label, x.g === 'done' ? archivedNote(gone) : ''].filter(Boolean).join(' ')}`, color: 'text', ...(groupId(x.g) === selected ? { bold: true } : {}) }], { group: x.g })
    if (x.g === 'done' && open.done) {
      for (const t of doneToday) task(t, 4)
      for (const g of doneDays) {
        const id = dayId(g.day)
        add([{ text: `${pointer(id, 4)}${groupLabel(g, dayOpen(g.day))}`, color: 'text', ...(id === selected ? { bold: true } : {}) }], { day: g.day })
        if (dayOpen(g.day)) for (const t of g.tasks) task(t, 6)
      }
    } else for (const t of x.rows) task(t, 4)
    if (hasMore(x)) add([{ text: `${pointer(BACKLOG_MORE_ID, 4)}${backlogMoreLabel(x.all.length - x.rows.length)}`, color: 'inactive', ...(BACKLOG_MORE_ID === selected ? { bold: true } : {}) }], { more: 'backlog' })
  }
  return { lines, hits, ids, selected, head: top }
}

/** A question's row in the list: "  Q-3 ? Which database?". */
function questionRow(q: OwnerQuestion, front: string, idWidth: number, w: number): Line {
  return [
    { text: front, color: 'ide', bold: true },
    { text: q.id.padEnd(idWidth), color: 'claude', bold: true },
    { text: q.notice ? ' ! ' : ' ? ', color: 'warning' },
    { text: fitRow(front.length + idWidth + 3, q.text, '', w).title, color: 'text', bold: true },
  ]
}

/** T-1104: the id of a pressable Runs line (its cursor id): "report:2:checker:a6f1" (no agent id: "report:2:worker:"). */
export const reportPickId = (p: ReportPick) => `report:${p.try}:${p.kind}:${p.id ?? ''}`

/** T-1104: the pick of a pressable Runs line's cursor id; undefined for any other id. */
export function reportPickOf(id: string): ReportPick | undefined {
  const m = /^report:(\d+):(worker|checker):(.*)$/.exec(id)
  return m ? { try: Number(m[1]), kind: m[2] as 'worker' | 'checker', ...(m[3] ? { id: m[3] } : {}) } : undefined
}

/** How many lines of a long Timeline or Report section the task page shows; the rest is cut with "… (n more lines)"
 *  (the whole report stays in its file, named in the section). */
export const SECTION_LINES: Partial<Record<TaskSection['id'], number>> = { timeline: 30, report: 40 }

/** The page of the task or question `id`: its title, its question and its choices, each a clickable line (T-583),
 *  and the answer just sent (`sent`); then a task's sections as on Claude Code's task page (core's taskSections,
 *  T-580: Why it failed, Answer, Details, Changes, What to do, Timeline, Runs, Report), with the latest report's text
 *  (`report`, read by the TUI) and the changed files from the view file; null when it is gone. */
function openedPage(f: ViewFile, id: string, nowMs: number, w: number, sent = '', report?: PanelChoice['taskReport'], merging = false, busy = false, from: PageFrom = 'tasks', search = '', more?: SearchMore, pick?: ReportPick, pageCursor = 0): Body | null {
  const v = f.view
  const b = bodyMaker()
  const addAll = (ls: Line[]) => ls.forEach(l => b.add(l))
  const choices = () => {
    answerOptions(f, id).forEach((c, i) => choiceLine(c, i, w).forEach(l => b.add(l, { choice: i + 1 })))
    if (sent) addAll(wrapSegs([{ text: '  answer sent: ', color: 'success', bold: true }, { text: sent, color: 'text' }], w))
  }
  const q = v.questions?.find(x => x.id === id)
  if (q) {
    // T-894: the title and the dim "asked by the lead · <when>" line, as on Claude Code's question page
    addAll(wrapSegs([{ text: q.id, color: 'claude', bold: true }, { text: '  Question for you', color: 'text', bold: true }], w))
    addAll(wrapSegs([{ text: `asked by the lead · ${when(q.asked_at)}`, color: 'inactive' }], w))
    // its Back button, as Claude Code's question page has; it stays at the top with the question
    addAll(buttonLines([BACK_BUTTON], w))
    const head = b.lines.length
    b.add([{ text: ' ', color: 'text' }])
    addAll(wrapSegs([{ text: q.text, color: 'text', bold: true }], w))
    choices()
    return { ...b, ids: [], selected: id, head }
  }
  const t = v.tasks.find(x => x.id === id)
  if (!t) return null
  // T-751: the page header, as on Claude Code's task page: where you are (‹ Tasks or ‹ Live, its place in that list),
  // the title, the state, the buttons in groups (core's taskActions), a thin rule; it stays at the top while the rest scrolls
  addAll(headerLines({
    from, label: t.id, place: taskPlace(v, t.id, from, nowMs, search, more), title: rowTitle(t), color: TASK_ID_COLOR, size: sizeSegs(t),
    state: taskStateGroups(t, { nowMs, merging, ...(v.auto_retries !== undefined ? { autoRetries: v.auto_retries } : {}), note: sessionNote(t, v.driving ?? false, nowMs) }),
    buttons: taskButtons(t, busy),
  }, w))
  const head = b.lines.length
  // T-894: finished work waiting only for the owner's files says which files and what to do, like the terminal's
  // yellow box and VS Code's "Waiting for your files" callout; r runs just the merge now
  const fileWait = fileWaitText(t)
  if (fileWait) {
    b.add([{ text: ' ', color: 'text' }])
    b.add([{ text: '▍⧗ Waiting for your files', color: 'warning', bold: true }])
    addAll(wrapSegs([{ text: fileWait, color: 'text' }], w - 2).map(l => [{ text: '  ', color: 'text' }, ...l]))
    if (!merging) b.add([{ text: '  r (Merge now) merges it now', color: 'inactive' }])
  }
  const asked = taskAsks(t, v.max_minutes)
  if (asked) {
    b.add([{ text: ' ', color: 'text' }])
    addAll(wrapSegs([{ text: 'asks: ', color: 'warning', bold: true }, { text: asked.text, color: 'text' }], w))
    choices()
  } else if (sent) addAll(wrapSegs([{ text: 'answer sent: ', color: 'success', bold: true }, { text: sent, color: 'text' }], w))
  const sections = taskSections(t, {
    width: w,
    nowMs,
    detail: { roles: defsIn(f, 'roles'), kinds: defsIn(f, 'kinds'), all: v.tasks, when: iso => when(iso), board: v, merging, driving: v.driving ?? false, ...(v.archived_done ? { archivedDone: v.archived_done } : {}) },
    ...(report ? { texts: { [report.file]: report.text } } : {}),
    ...(pick ? { shown: pick } : {}),
    changes: v.changes?.[t.id] ?? null,
    // T-761: the Branch section, from the facts the server side read with git (app/branches.ts)
    ...(v.task_branches?.[t.id] ? { branch: v.task_branches[t.id] } : {}),
    target: intoOf(t),
    dataDir: dataDir(f.name || DEFAULT_NAME),
    // here a click on a file, like d, shows all the task's changes (there is no one-file diff)
    changesHint: '  d (or a click on a file) shows the changes',
  })
  // T-1104: the agent lines of Runs with a report file are lines to press (a click, or Enter with the cursor on them)
  const pressable = sections.flatMap(sec => (sec.id === 'runs' ? sec.lines.filter(l => l.pick).map(l => l.pick!) : []))
  const ids = pressable.map(reportPickId)
  const selected = ids.length ? ids[Math.min(Math.max(0, pageCursor), ids.length - 1)]! : ''
  for (const sec of sections) {
    b.add([{ text: ' ', color: 'text' }])
    b.add([{ text: `▍${sec.title}`, color: 'suggestion', bold: true }])
    const most = SECTION_LINES[sec.id] ?? Infinity
    sec.lines.slice(0, most).forEach(l => {
      if (!l.pick) return b.add(l.segs.length ? l.segs : [{ text: ' ', color: 'text' }], l.action ? { key: 'd' } : null)
      const hit: PanelHit = { report: l.pick }
      const mark = reportPickId(l.pick) === selected
      const first = l.segs[0]!
      b.add([{ ...first, text: mark ? `›${first.text.slice(1)}` : first.text, hit }], hit)
    })
    if (sec.lines.length > most) b.add([{ text: `  … (${sec.lines.length - most} more lines)`, color: 'inactive' }])
  }
  return { ...b, ids, selected: selected || id, head }
}

/** A numbered choice of a question as Claude Code's question pop-up shows it ("  1. Allow", "  3. Answer…"; T-651):
 *  a long one wraps under its text (core's choiceLines), and a click on any of its lines picks it. */
const choiceLine = (c: string, i: number, w: number): Line[] => choiceLines(c, i + 1, w, '  ').map(text => [{ text, color: c === OWN_ANSWER ? 'inactive' : 'text' }])

/** The last choice of a question: the owner types their own answer. */
export const OWN_ANSWER = 'Answer…'

/** The choices to answer task or question `id` with (a task's from core's taskAsks; a question's own options),
 *  OWN_ANSWER last; [] when it asks nothing. */
export function answerOptions(f: ViewFile | null, id: string): string[] {
  const q = f?.view.questions?.find(x => x.id === id)
  if (q) return q.notice ? [...q.options] : [...q.options.slice(0, 8), OWN_ANSWER]
  const t: BoardTask | undefined = f?.view.tasks.find(x => x.id === id)
  const asks = t ? taskAsks(t, f?.view.max_minutes) : null
  if (!asks) return []
  return asks.choices.length ? asks.choices : [OWN_ANSWER]
}

/** What sends each of core's task actions: /<name>-approve, -reject (it asks the reason) or -diff, else a word of
 *  /<name>-task T-5 (TaskVerb: merge now is retry, as on the terminal's page). Copy and Watch worker have none: this
 *  panel can't copy or show a worker, so it leaves them out. */
export const TASK_ACTION_COMMANDS: Partial<Record<TaskActionId, 'approve' | 'reject' | 'diff' | TaskVerb>> = {
  approve: 'approve', done: 'approve', reject: 'reject', 'ask-more': 'reject', 'show-changes': 'diff', 'keep-note': 'note',
  pause: 'pause', resume: 'resume', 'merge-now': 'retry', retry: 'retry', 'run-now': 'run', 'to-todo': 'todo', stash: 'stash', role: 'role', 'already-merged': 'merged', drop: 'drop', 'needs-review': 'review',
}

/** The actions of task `t`'s page (core's taskActions, the terminal's and VS Code's buttons) this panel sends, each
 *  with its key: every one but Copy and Watch worker (and Drop in review, which has no key there). */
export const panelTaskActions = (t: BoardTask, merging = false): TaskAction[] => taskActions(t, { merging }).filter(a => a.key && TASK_ACTION_COMMANDS[a.id])

/** One button of a page's row of buttons (T-680, as on Claude Code's terminal page): its words, and what a click on
 *  it does (its key, or a task action that has no key). */
export type PanelButton = { label: string; hit: PanelHit }

/** The Back button every page starts with (b). */
export const BACK_BUTTON: PanelButton = { label: 'Back', hit: { key: 'back' } }

/** The buttons of the list pages (T-685), with Claude Code's words: the task list's search buttons ([f] search in
 *  the footer; [f] change search and [x] clear search under the search line while one is on), and the Back (b) and
 *  Delete (x) buttons at the end of the Scouts, Settings, Roles, Kinds and Organizational memory pages. */
export const SEARCH_BUTTON: PanelButton = { label: '[f] search', hit: { key: 'f' } }
export const CHANGE_SEARCH_BUTTON: PanelButton = { label: '[f] change search', hit: { key: 'f' } }
export const CLEAR_SEARCH_BUTTON: PanelButton = { label: '[x] clear search', hit: { key: 'x' } }
export const LIST_BACK_BUTTON: PanelButton = { label: 'Back (b)', hit: { key: 'back' } }
export const DELETE_NOTE_BUTTON: PanelButton = { label: 'Delete', hit: { key: 'x' } }
/** The edit page's Save and Cancel (x) buttons (T-706, Claude Code's). */
export const SAVE_BUTTON: PanelButton = { label: 'Save', hit: { save: true } }
export const CANCEL_EDIT_BUTTON: PanelButton = { label: 'Cancel (x)', hit: { key: 'x' } }

/** How a button looks: "[ Back ]". */
export const buttonText = (b: PanelButton) => `[ ${b.label} ]`

/** A button of a page header (T-751): its words, what a click on it does, its group (core's ActionGroup); `fact`:
 *  words that only say something (a scout's "⏸ paused"), no button. */
export type HeadButton = PanelButton & { group: ActionGroup; fact?: boolean }

/** The buttons of task `t`'s page header, in Claude Code's order and groups (core's taskActions, words only: the keys
 *  are in the footer), but Copy and Watch worker, which this panel can't do (`merging`: see panelKeys). A button with
 *  a key presses that key; one without (Drop in review) sends its action. Back is the header's "‹ Tasks". */
export const taskButtons = (t: BoardTask, merging = false): HeadButton[] =>
  taskActions(t, { merging }).filter(a => TASK_ACTION_COMMANDS[a.id]).map(a => ({ label: actionButtonLabel(a), group: a.group, hit: a.key ? { key: a.key as PanelKey } : { action: a.id } }))

/** The buttons of scout `sc`'s page header, as Claude Code's (core's scoutButtons): Run now (not while it runs),
 *  Edit, Pause or Resume, and "⏸ paused" while it is paused. */
export const scoutButtons = (sc: Pick<SymccScout, 'running' | 'paused'>): HeadButton[] =>
  headerScoutButtons(sc).map(x => ({ label: x.label, group: x.group, ...(x.fact ? { fact: true } : {}), hit: { key: (x.key ?? 'p') as PanelKey } }))

/** A page header's lines (T-751, core/page-header.ts): where you are (Back and, with a place, "‹ 2 of 6 ›": each a
 *  click), the title, the state (wrapping between its groups), the buttons in their groups (each "[Pause]" in the
 *  text color, T-775; wrapping between groups, never inside a button), then a thin rule. */
export function headerLines(hd: { from: PageFrom; label: string; place: ReturnType<typeof placeIn>; title: string; color: string; size?: Seg[] | null; state: Seg[][]; buttons: HeadButton[] }, w: number): Line[] {
  const where = whereLine(hd.from, hd.label, hd.place, w)
  const go: Record<string, PanelHit> = { back: { key: 'back' }, prev: { key: 'prev' }, next: { key: 'next' } }
  // Back is a button like the others ("[Tasks]", the text color); the arrow and the pager stay dim
  const first: Line = [...where.left, { text: ' '.repeat(where.pad) }, ...where.right].map(p => ({ text: p.text, color: 'go' in p && p.go === 'back' ? PILL_COLOR : 'inactive', ...('go' in p && p.go ? { hit: go[p.go]! } : {}) }))
  const groups = inGroups(hd.buttons)
  const rows = packGroups(groups.map(g => g.map(x => pillText(x).length)), w).map(row =>
    row.flatMap(({ g, i, gap }): DrawSeg[] => {
      const x = groups[g]![i]!
      return [...(gap ? [{ text: ' '.repeat(gap), color: 'text' }] : []), { text: pillText(x), color: x.fact ? 'inactive' : PILL_COLOR, ...(x.fact ? {} : { hit: x.hit }) }]
    }),
  )
  return [first, ...titleLines(hd.label, hd.title, hd.color, w), ...(hd.size ? wrapSegs(hd.size, Math.max(8, Math.floor(w) - hd.label.length - 2)).map(l => [{ text: ' '.repeat(hd.label.length + 2), color: 'text' }, ...l]) : []), ...groupSegLines(hd.state, w), ...rows, [{ text: headerRule(w), color: 'ide' }]]
}

/** A row of buttons, going on to more rows when it doesn't fit `w` (core's packRows, as Claude Code's buttonRows),
 *  never cutting a button; each button is a piece a click presses. */
export function buttonLines(buttons: readonly PanelButton[], w: number, gap = 1, color = 'ide'): Line[] {
  return packRows(buttons.map(b => buttonText(b).length), Math.max(1, Math.floor(w)), gap).map(row =>
    row.flatMap((k, i) => [...(i ? [{ text: ' '.repeat(gap), color: 'inactive' }] : []), { text: buttonText(buttons[k]!), color, hit: buttons[k]!.hit }]),
  )
}

/** The roles a task's role can be set to (Role on its page): those turned on, general first, never the checker role. */
export const panelRoleChoices = (f: ViewFile | null): string[] => {
  const names = defsIn(f, 'roles').filter(d => !d.off && !d.broken && !isCheckerRole(d.name)).map(d => d.name)
  return names.some(n => n.toLowerCase() === DEFAULT_ROLE) ? names : [DEFAULT_ROLE, ...names]
}

/** A panel action as the slash command that does it, run in the TUI's session: approve, reject (with the reason), diff or answer. */
export type PanelAction =
  | { kind: 'approve'; id: string }
  | { kind: 'reject'; id: string; reason: string }
  /** show the files a task in review changed */
  | { kind: 'diff'; id: string }
  /** (T-1113) tell the engine which task page is open, so its Changes are read: /<name>-task T-5 */
  | { kind: 'show'; id: string }
  | { kind: 'answer'; id: string; answer: string }
  /** one of the task page's other actions: /<name>-task T-5 <verb> [arg] (drop's reason, role's name, review's on|off) */
  | { kind: 'task'; id: string; verb: TaskVerb; arg?: string }
  /** run a scout now, or (with `paused`) pause or resume its timer */
  | { kind: 'scout'; scout: string; paused?: boolean }
  | { kind: 'setting'; setting: SettingName; value: string }
  /** (T-1361) the Test sets page's save: all the sets of the board ('' scope) or of project `scope`, as one change */
  | { kind: 'test-sets'; scope: string; sets: TestSet[] }
  /** (T-1391) the Test commands page's save: all the commands of the board ('' scope) or of project `scope`, as one change */
  | { kind: 'test-commands'; scope: string; commands: string[] }
  /** change one part of a scout's file: how often it runs, its model ('' = the session's), its instructions */
  | { kind: 'scout-edit'; scout: string; field: ScoutEditField; value: string }
  /** turn a role or task type off or on, or reset it to the built-in one */
  | { kind: 'def'; def: 'role' | 'kind'; name: string; action: DefAction }
  /** delete note `n` (its place in the file) from organizational memory (T-619); `key`: its check word
   *  (orgMemNoteKey), so a note that moved meanwhile is not the one deleted */
  | { kind: 'orgmem-delete'; n: number; key?: string }
  /** set the board mode (the list's [m] button, T-685): /<name>-mode review|auto */
  | { kind: 'mode'; mode: SymccMode }
  /** (T-706) a new role or task type from the template, one part of a role's or kind's file, a new scout, and setting up git */
  | { kind: 'def-add'; def: 'role' | 'kind'; name: string }
  /** the edit page's Save: its changed boxes in one edit (a bad value saves none) */
  | { kind: 'def-save'; def: 'role' | 'kind'; name: string; fields: Partial<Record<DefEditField, string>> }
  | { kind: 'scout-new'; scout: string; prompt: string }
  | { kind: 'setup-git' }
  | { kind: 'check-git' }
  /** (T-1052) the banner's Drive here button: /<name>-drive */
  | { kind: 'drive' }
  /** a double click on the logo: /<name>-settings sound plays this board's notify sound once */
  | { kind: 'sound' }

/**
 * T-888: the hidden mark the board panel puts at the end of the text of every slash command it sends (an invisible
 * separator, U+2063, which trim() keeps). A typed command (TUI or web page) answers in a normal chat message, which
 * the web page shows in full but which wakes the lead; a command with this mark keeps the quiet synthetic note, so a
 * panel key press doesn't cost a lead turn (the panel shows its own result).
 */
export const PANEL_MARK = '⁣'

/** The word the settings command takes for a role or a task type (the engine's `kind`): role or type. */
const defCommandWord = (def: 'role' | 'kind') => (def === 'kind' ? 'type' : def)

/** The slash command (its name, without the slash, and its text) that does `a` for plugin `name`. */
export function actionCommand(a: PanelAction, name: string = DEFAULT_NAME): { name: string; text: string } {
  if (a.kind === 'approve') return { name: `${name}-approve`, text: a.id }
  if (a.kind === 'reject') return { name: `${name}-reject`, text: `${a.id} ${a.reason.trim()}` }
  if (a.kind === 'show') return { name: `${name}-task`, text: a.id }
  if (a.kind === 'diff') return { name: `${name}-diff`, text: a.id }
  if (a.kind === 'task') return { name: `${name}-task`, text: `${a.id} ${a.verb} ${a.arg?.trim() ?? ''}`.trim() }
  if (a.kind === 'scout') return { name: `${name}-scout`, text: a.paused === undefined ? a.scout : `${a.scout} ${a.paused ? 'pause' : 'resume'}` }
  if (a.kind === 'test-commands') return { name: `${name}-settings`, text: `${a.scope ? `project ${a.scope} ` : ''}test_commands ${a.commands.length ? JSON.stringify(a.commands) : 'none'}` }
  if (a.kind === 'test-sets') return { name: `${name}-settings`, text: `${a.scope ? `project ${a.scope} ` : ''}test_sets ${a.sets.length ? JSON.stringify(a.sets) : 'none'}` }
  if (a.kind === 'setting') return { name: `${name}-settings`, text: `${a.setting} ${a.value.trim()}` }
  if (a.kind === 'scout-edit') return { name: `${name}-scout`, text: `${a.scout} ${a.field} ${a.value.trim() || (a.field === 'model' || a.field === 'cron' ? 'none' : '')}`.trim() }
  if (a.kind === 'def') return { name: `${name}-settings`, text: `${defCommandWord(a.def)} ${a.name} ${a.action}` }
  if (a.kind === 'mode') return { name: `${name}-mode`, text: a.mode }
  if (a.kind === 'orgmem-delete') return { name: `${name}-settings`, text: `orgmem delete ${a.n}${a.key ? ` ${a.key}` : ''}` }
  if (a.kind === 'def-add') return { name: `${name}-settings`, text: `${defCommandWord(a.def)} ${a.name} add` }
  if (a.kind === 'def-save') return { name: `${name}-settings`, text: `${defCommandWord(a.def)} ${a.name} save ${JSON.stringify(a.fields)}` }
  if (a.kind === 'scout-new') return { name: `${name}-scout`, text: `${a.scout} new ${a.prompt.trim()}` }
  if (a.kind === 'setup-git') return { name: `${name}-settings`, text: 'git setup' }
  if (a.kind === 'drive') return { name: `${name}-drive`, text: '' }
  if (a.kind === 'sound') return { name: `${name}-settings`, text: 'sound' }
  if (a.kind === 'check-git') return { name: `${name}-settings`, text: 'git check' }
  return { name: `${name}-answer`, text: `${a.id} ${a.answer.trim()}` }
}

/** The next cursor after moving `by` rows in a list of `n` (it stops at the ends). */
export const moveCursor = (cursor: number, by: number, n: number) => (n ? Math.min(n - 1, Math.max(0, cursor + by)) : 0)
