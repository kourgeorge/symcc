// The view file (.<name>/view.json, T-466): its shape, what it carries for the Roles and Task types pages (viewDefs)
// and the scouts' runs, its text and its reader. The engine writes it (view.ts); OpenCode's TUI part reads it back
// (parseViewFile). board-view.ts re-exports all of this, so every client still imports it from there.
import type { PaneView } from './app/state'
import { type ScoutRunRecord, type RoleDef, type KindDef, isCheckerRole } from './board'
import { type DefSource, type BrokenDef, defSource, brokenNamed, brokenLabel, defNamed } from './core/def-files'
import type { TaskBranchFacts } from './core/task-branch'
import { leadRulesIn } from './core/live-lead-rules'
import { type RoleChange, changesOfRole } from './core/role-changes'
import { defActions } from './core/page-header'
import { isObj } from './core/text'
import type { DiffFile } from './core/review'
import { DEFAULT_NAME } from './name'
import type { OrgMemNote } from './core/org-mem'
import type { WorkflowName } from './core/workflows'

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
  view: PaneView & { scout_runs?: ScoutRuns; scout_results?: Record<string, string>; roles?: ViewDef[]; kinds?: ViewDef[]; changes?: ViewChanges; org_mem?: OrgMemNote[]; save_error?: string }
}

/** The files each task in review changed (not an answered investigation's), or why they can't be read (view.ts puts
 *  them in the view file, T-580: the TUI can't run git; its task page lists them under Changes). */
export type ViewChanges = Record<string, { files: DiffFile[]; error: string }>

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
    const plugin = def === 'role' ? `src/roles/${d.name}.md` : `src/kinds/${d.name}.ts`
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
    // T-2053: the Live tab's Lead rules section; a broken one is left out (no section)
    const lr = leadRulesIn(rest.lead_rules)
    if (lr) rest.lead_rules = lr
    else delete rest.lead_rules
    const view ={ ...rest, ...runs, working: Array.isArray(f.view.working) ? f.view.working : [], scouts: Array.isArray(f.view.scouts) ? f.view.scouts : [] }
    const om = f.open_now
    const open_now = om && typeof om === 'object' && typeof om.session === 'string' && Number.isFinite(om.at) ? { open_now: { session: om.session, at: om.at } } : {}
    return { root: s(f.root), home: s(f.home), name: s(f.name) || DEFAULT_NAME, version: s(f.version), written_at: Number(f.written_at) || 0, ...open_now, view }
  } catch {
    return null
  }
}
