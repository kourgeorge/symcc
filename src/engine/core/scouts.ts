// Scout files, and scouts in the board panel.
import type { SymccMode, SymccScout, SymccTask, SymccTokens } from '../../types'
import { DEFAULT_NAME, namesFor } from '../name'
import { originOf } from './origin'
import { fmtDuration } from './runs'
import { offAnswer } from './on-off'
import { isFinished } from './board-file'
import { planScoutText } from './plan'
import { cronNeverHappens, cronWords, parseCron } from './cron'
import { cleanAgents } from './roles'
import { frontMatterLine, isObj, splitFrontMatter, plural } from './text'
import type { DefSource } from './def-files'

/**
 * The symcc tools a scout (and a checker, which runs as the scout type) may call, in symcc's own words: both only read
 * the board. Every other symcc tool changes something and is refused for them (see scoutToolRefusal).
 */
export const SCOUT_BOARD_TOOLS: readonly string[] = ['board', 'stats']

/** T-895: the tool a scout (not a checker) may also call, with action "list" only (with or without a name): it sees the other scouts. */
export const SCOUT_LIST_TOOL = 'scouts'

/** The scouts tool's action in `input` as that tool reads it: "list" when none is given. */
const scoutsAction = (input: Record<string, unknown>): string => (typeof input.action === 'string' && input.action.trim() ? input.action.trim().toLowerCase() : 'list')

/**
 * Why a scout's or checker's call of symcc tool `tool` with `input` is refused, or null when it may run: board and
 * stats for both; for a scout (`who` 'scout') also scouts with action list (T-895). Any other action is refused.
 */
export function scoutToolRefusal(tool: string, name: string = DEFAULT_NAME, input: Record<string, unknown> = {}, who: 'scout' | 'checker' = 'scout'): string | null {
  // T-1110: the board's html view writes a file, so it is only for the lead
  if (tool === 'board' && (input.view === 'html' || input.view === 'report')) return `Refused: ${name} scouts and checkers can only read the board; board view ${input.view} writes a file and is only for the lead.`
  if (SCOUT_BOARD_TOOLS.includes(tool)) return null
  if (tool === SCOUT_LIST_TOOL && who === 'scout' && scoutsAction(input) === 'list') return null
  const what = tool === SCOUT_LIST_TOOL && who === 'scout' ? `scouts with action "${scoutsAction(input)}"` : `"${tool}"`
  return `Refused: ${name} scouts can only read the board (board, stats${who === 'scout' ? ' and scouts with action list' : ''}); ${what} is only for the lead. Put what you would change in your report instead.`
}

/** A scout file: `.<plugin name>/scouts/<name>.md`, front matter + instructions. */
/** `every_minutes` 0 means "only on demand" (never on the timer). A bad value in the file also gives 0, with
 *  `warning` saying so and `bad_every` holding the value as written. */
/** `summary` is the optional one-line subheader shown on the scout's page (front matter `summary:`). */
export type ScoutDef = { name: string; every_minutes: number; agents?: string; model?: string; summary?: string; prompt: string; warning?: string; bad_every?: string
  /** T-1356: front matter `cron:` (5 fields, local time) when it is valid: the scout runs at those times; with every_minutes, only when that long has passed since its last run */
  cron?: string
  /** T-1356: the `cron:` text as written, when it is not valid (the scout then runs only on demand) */
  bad_cron?: string
  /** T-1356: with a bad cron, the every_minutes as the file has it (every_minutes itself is 0 then), so an edit does not lose it */
  bad_cron_every?: number
  /** T-1200: front matter `projects: api, web`: the board's projects this scout looks at (none named: every project) */
  projects?: string[]
  /** T-2143: front matter `orgmem: edit`: the scout may remove and replace org-mem notes itself, with an "org-mem changes:" block at the end of its report (see parseOrgMemChanges) */
  orgmem?: 'edit'
  /** T-2014: where it comes from (built-in in the plugin, replaced by the project's file of that name, or added by the project); set by loadScouts */
  source?: ScoutSource }

// ---------------- built-in scouts (T-2014) ----------------

/** Where a scout comes from, as for roles and task types: the plugin (built-in), the project's file with a built-in's
 *  name (replaced: it wins), or the project's own (added). */
export type ScoutSource = DefSource

/** A scout as the boards get it (the view's scouts): with where it comes from. */
export type ViewScout = SymccScout & { source?: ScoutSource }

/** The plugin's folder of built-in scouts (same file format as the project's scouts folder). */
export const BUILT_IN_SCOUTS_DIR = 'src/scouts'

/** The scouts of a board: the built-in ones with the project's over them (same name: the project's file wins,
 *  "replaced"), and the project's own ("added"). In name order. */
export function mergeScouts(builtIn: readonly ScoutDef[], project: readonly ScoutDef[]): ScoutDef[] {
  const isBuiltIn = (n: string) => builtIn.some(b => b.name === n)
  return [
    ...builtIn.filter(b => !project.some(p => p.name === b.name)).map(b => ({ ...b, source: 'built-in' as const })),
    ...project.map(p => ({ ...p, source: isBuiltIn(p.name) ? ('replaced' as const) : ('added' as const) })),
  ].sort((a, b) => a.name.localeCompare(b.name))
}

/** Where a scout comes from, in words: "built-in", "replaced" or "added" ('' when not known). */
export const scoutSourceText = (s: { source?: ScoutSource }): string => s.source ?? ''

/** The theme color of a scout's source words: replaced suggestion, added success, built-in inactive (as the Roles table's FROM). */
export const scoutSourceTone = (s: { source?: ScoutSource }): string => (s.source === 'replaced' ? 'suggestion' : s.source === 'added' ? 'success' : 'inactive')

/** True when scout `s` is a built-in one (as it comes, or replaced by the project's file): it can't be removed. */
export const hasBuiltIn = (s: { source?: ScoutSource }): boolean => s.source === 'built-in' || s.source === 'replaced'

/** What remove on a built-in scout answers. */
export const BUILT_IN_REMOVE_TEXT = "a built-in scout can't be removed; pause it instead"

/** Where a scout's file is, as its page's File section says it: the project's file, or for a built-in one the
 *  plugin's (an edit writes the project's file, which then replaces it). */
export const scoutFileText = (s: { name: string; source?: ScoutSource }, name: string = DEFAULT_NAME): string =>
  s.source === 'built-in' ? `${BUILT_IN_SCOUTS_DIR}/${s.name}.md (in the plugin; Edit copies it to ${scoutFile(s.name, name)})` : scoutFile(s.name, name)

/** The warning for a scout file whose every_minutes can't be used. */
export const badEveryWarning = (value: string): string => `every_minutes "${value}" is not valid: runs only on demand until fixed`

/** The warning for a scout file whose cron can't be used. */
export const badCronWarning = (value: string): string =>
  cronNeverHappens(value) ? `cron "${value}" never happens (no such date): runs only on demand until fixed` : `cron "${value}" is not valid: runs only on demand until fixed`

/** True when a scout runs only on demand ("run now" or /<name>-scout), never on its timer: no interval of 1 minute or more and no cron. */
export const onDemand = (s: { every_minutes: number; cron?: string }): boolean => !(Number.isFinite(s.every_minutes) && s.every_minutes >= 1) && !s.cron

/** T-1200: the project names of a scout's `projects:` line ("api, web"), in order, each once. */
export const scoutProjectNames = (v: unknown): string[] => [...new Set((typeof v === 'string' ? v : '').split(/[\s,]+/).filter(Boolean))]

/** T-1200: why scout projects `names` can't be used with the board's project table `table` ('' when they can). */
export function scoutProjectsError(names: readonly string[], table: Readonly<Record<string, string>>): string {
  const bad = names.filter(n => !Object.prototype.hasOwnProperty.call(table, n))
  if (!bad.length) return ''
  const have = Object.keys(table).sort()
  return `unknown project ${bad.map(n => `"${n}"`).join(', ')}: the board's projects are ${have.length ? have.join(', ') : '(none: this board has no projects)'}`
}

/** T-1219: the hint under the edit page's Projects box. */
export const scoutProjectsHint = (table: Readonly<Record<string, unknown>> | undefined): string => (Object.keys(table ?? {}).length ? 'empty: every project' : "empty: this board's own repo")

/** T-1219: the scout page's Projects line. */
export const scoutProjectsLine = (names: readonly string[] | undefined, table: Readonly<Record<string, unknown>> | undefined): string =>
  `Projects: ${names?.length ? names.join(', ') : Object.keys(table ?? {}).length ? 'every project' : "this board's repo"}`

/** T-1200: the projects a scout looks at: the ones it names, else every project of the table (name -> path). */
export function scoutProjectTable(names: readonly string[] | undefined, table: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const n of names?.length ? names : Object.keys(table)) if (Object.prototype.hasOwnProperty.call(table, n)) out[n] = table[n]!
  return out
}

/** `table` (the board's projects, name -> path): when given, a `projects:` name not in it adds a warning. */
export function parseScout(name: string, text: string, table?: Readonly<Record<string, string>>): ScoutDef | null {
  const fm = splitFrontMatter(text)
  const meta: Record<string, string> = {}
  for (const line of fm.lines ?? []) {
    const kv = frontMatterLine(line)
    if (kv) meta[kv.key] = kv.value.replace(/^["']|["']$/g, '')
  }
  const prompt = fm.body.trim()
  if (!prompt) return null
  const raw = (meta.every_minutes ?? '').trim()
  const agents = cleanAgents(meta.agents)
  const base: Pick<ScoutDef, 'name' | 'agents' | 'model' | 'summary' | 'prompt' | 'projects' | 'warning' | 'orgmem'> = { name: meta.name || name, ...(agents ? { agents } : {}), model: meta.model || undefined, prompt }
  if (meta.summary?.trim()) base.summary = meta.summary.trim()
  if ((meta.orgmem ?? '').trim().toLowerCase() === 'edit') base.orgmem = 'edit'
  const projects = scoutProjectNames(meta.projects)
  if (projects.length) base.projects = projects
  const badProjects = table ? scoutProjectsError(projects, table) : ''
  if (badProjects) base.warning = badProjects
  // T-1356: cron (alone: at those times; with every_minutes: only when that long has passed since the last run)
  const cronRaw = (meta.cron ?? '').trim()
  const cron = cronRaw ? parseCron(cronRaw) : null
  const badCron = cronRaw && !cron ? cronRaw : ''
  // missing: every hour (no cron) or none (cron only); a whole number (0 = only on demand); anything else: only on demand, with a warning
  const every = raw ? everyMinutesOf(raw) : cronRaw ? 0 : 60
  if (every === null || badCron) {
    const warnings = [every === null ? badEveryWarning(raw) : '', badCron ? badCronWarning(badCron) : '', base.warning].filter(Boolean).join('; ')
    return { ...base, every_minutes: 0, warning: warnings, ...(every === null ? { bad_every: raw } : {}), ...(badCron ? { bad_cron: badCron } : {}), ...(badCron && every !== null ? { bad_cron_every: every } : {}) }
  }
  return { ...base, every_minutes: every, ...(cron ? { cron: cron.text } : {}) }
}

/**
 * A scout file's text from its front matter and body, as the panel's edit mode saves it.
 * `old` is the file as it was (or null for a new scout): every front matter line it has is kept
 * as it was, except the keys below. Each key's first line takes the new value and later ones go;
 * keys the file lacks are added in this order. An undefined value keeps the file's line as it was,
 * '' removes it.
 */
export function scoutText(old: string | null, set: { every_minutes: number; agents?: string; model?: string; summary?: string; projects?: string[]; cron?: string }, body: string): string {
  const want: [string, string | undefined][] = [
    ['every_minutes', String(set.every_minutes)],
    ['cron', set.cron?.trim()],
    ['agents', set.agents === undefined ? undefined : cleanAgents(set.agents) ?? ''],
    ['model', (set.model ?? '').trim()],
    ['summary', set.summary?.replace(/\s+/g, ' ').trim()],
    ['projects', set.projects?.join(', ')],
  ]
  const value = new Map(want.filter(([, v]) => v !== undefined))
  const done = new Set<string>()
  const put = (k: string): string[] => (done.has(k) ? [] : (done.add(k), value.get(k) ? [`${k}: ${value.get(k)}`] : []))
  const lines = ((old ? splitFrontMatter(old).lines : null) ?? []).flatMap(line => {
    const key = frontMatterLine(line)?.key
    // T-1895: an old findings line (no longer a scout setting) is ignored on reading and dropped here
    return key === 'findings' ? [] : key !== undefined && value.has(key) ? put(key) : [line]
  })
  for (const [k] of want) if (value.has(k)) lines.push(...put(k))
  return `---\n${lines.join('\n')}\n---\n\n${body.trim()}\n`
}

/** Why a new scout's name can't be used ('' when it can): letters, digits, - and _ only, and not one that exists. */
export function scoutNameError(name: string, existing: string[]): string {
  const s = name.trim()
  if (!s) return 'give the scout a name'
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) return 'use only letters, digits, - and _'
  if (existing.some(x => x.toLowerCase() === s.toLowerCase())) return `a scout named ${s} already exists`
  return ''
}

/** every_minutes as typed: a whole number, 0 (only on demand) or more, or null. */
export function everyMinutesOf(text: string): number | null {
  const s = text.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isSafeInteger(n) ? n : null
}

/** Why a scout's edit can't be saved ('' when it can). */
export function scoutDraftError(d: { every: string; body: string }): string {
  if (everyMinutesOf(d.every) === null) return 'How often must be a whole number of minutes: 0 for only on demand, or 1 or more'
  if (!d.body.trim()) return 'write what the scout looks for'
  return ''
}

// ---------------- the lead's scouts tool ----------------

/** Why the lead's scouts tool can't add a scout with this name ('' when it can): lowercase letters, digits and
 *  dashes. Only for add: list, run, edit and remove take any scout that is there (see safeScoutFile). */
export function leadScoutNameError(name: string): string {
  const s = name.trim()
  if (!s) return 'give the scout a name'
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) || s.length > 64) return `"${s}" is not a valid scout name: use only lowercase letters, digits and dashes (like docs-check)`
  return ''
}

/** How many lines of a scout's last report the lead's scouts list shows. */
export const SCOUT_LIST_REPORT_LINES = 3

/** When: "in 38m", "now", or "8m ago". */
const fromNow = (iso: string | null | undefined, nowMs: number): string => {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return ''
  if (at > nowMs) return `in ${fmtDuration(at - nowMs)}`
  return nowMs - at < 1000 ? 'now' : `${fmtDuration(nowMs - at)} ago`
}

/** A scout for the lead's scouts tool: name, how often, paused, running, next run, last run, and its last report
 *  (the first SCOUT_LIST_REPORT_LINES lines, or all of it with `full`, which also shows its model and prompt).
 *  With `full`, `runs` (newest first, each with the tasks made from it) adds its recent runs, one line each. */
export function leadScoutText(s: ViewScout, nowMs: number, full = false, runs: { run: ScoutRunRecord; tasks: string[] }[] = []): string {
  const parts = [everyText(s.every_minutes, s.cron), s.paused ? 'paused' : 'not paused', s.running ? 'running now' : 'not running']
  const next = onDemand({ every_minutes: s.every_minutes, cron: s.cron }) ? 'only when run' : s.paused ? 'none while paused' : fromNow(s.next_run, nowMs) || 'not planned'
  parts.push(`next run: ${next}`, `last run: ${fromNow(s.last_run, nowMs) || 'never'}`)
  if (s.agents) parts.push(`agents: ${s.agents}`)
  if (s.model) parts.push(`model: ${s.model}`)
  if (s.projects?.length) parts.push(`projects: ${s.projects.join(', ')}`)
  // T-2014: where it comes from (built-in, replaced = the project's file over a built-in, added = the project's own)
  if (s.source) parts.push(`source: ${s.source}`)
  const lines = [`${s.name}: ${parts.join(' · ')}`]
  if (s.warning) lines.push(`  warning: ${s.warning}`)
  const report = String(s.last_report ?? '').trim()
  if (full) {
    lines.push('prompt:', s.prompt?.trim() || '(none)', 'last report:', report || '(none yet)')
    lines.push('recent runs (newest first: when · outcome · findings · tasks made · report file):')
    if (!runs.length) lines.push('  (none yet)')
    for (const r of runs.slice(0, SCOUT_LEAD_RUNS)) lines.push(`  ${scoutRunLine(r.run, r.tasks, nowMs)}${r.run.why ? ` (${r.run.why})` : ''}${r.run.report ? ` · ${r.run.report}` : ''}`)
    return lines.join('\n')
  }
  if (report) {
    const all = report.split('\n').filter(l => l.trim())
    for (const l of all.slice(0, SCOUT_LIST_REPORT_LINES)) lines.push(`  | ${l}`)
    if (all.length > SCOUT_LIST_REPORT_LINES) lines.push('  | …')
  }
  return lines.join('\n')
}

/** The lead's scouts list: every scout (see leadScoutText), in the boards' order (sortScouts). */
export function leadScoutsText(scouts: ViewScout[], nowMs: number, scoutsDir: string): string {
  if (!scouts.length) return `no scouts yet (add one with action "add"; they live in ${scoutsDir}/)`
  return sortScouts(scouts).map(s => leadScoutText(s, nowMs)).join('\n')
}

// ---------------- scouts in the board panel ----------------

/** How much of a scout's last answer is kept (SymccScout.last_report). */
export const SCOUT_REPORT_CHARS = 2000

/** What is kept about one scout between restarts (in <dir>/scouts.json): only that the owner paused it. Its last run and report are read from its runs file (T-808). */
export type ScoutMemory = { paused?: boolean }

/**
 * Reads scouts.json. A missing, empty or broken file means "no scout is paused" ({}), never an error;
 * entries with a bad shape are skipped one by one.
 */
export function parseScoutMemory(text: string | null | undefined): Record<string, ScoutMemory> {
  const out: Record<string, ScoutMemory> = {}
  if (!text || !text.trim()) return out
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return out
  }
  const scouts = isObj(raw) ? raw.scouts : undefined
  if (!isObj(scouts)) return out
  for (const [name, v] of Object.entries(scouts as Record<string, unknown>)) {
    if (!name || !isObj(v)) continue
    if ((v as { paused?: unknown }).paused === true) out[name] = { paused: true }
  }
  return out
}

/** The text of scouts.json for these scouts; only the names in `keep` (if given) are written. */
export function scoutMemoryText(scouts: Iterable<{ name: string; paused?: boolean }>, keep?: string[]): string {
  const out: Record<string, ScoutMemory> = {}
  for (const s of scouts) {
    if (keep && !keep.includes(s.name)) continue
    if (s.paused) out[s.name] = { paused: true }
  }
  return JSON.stringify({ scouts: out }, null, 2) + '\n'
}

/** The text of scouts.json once scout `name` is paused (or resumed), everything else in `saved` kept as it is. */
export function scoutPausedText(saved: Record<string, ScoutMemory>, name: string, paused: boolean): string {
  const all = { ...saved, [name]: { paused } }
  return scoutMemoryText(Object.entries(all).map(([n, m]) => ({ name: n, ...m })))
}

/** A scout's last real run read from its runs (oldest first): when it started (else ended) and the file of its report; null when none reported. */
export function lastRunOf(runs: readonly ScoutRunRecord[]): { last_run: string; report?: string } | null {
  const r = [...runs].reverse().find(x => x.outcome === 'found' || x.outcome === 'nothing')
  return r ? { last_run: r.started ?? r.ended, ...(r.report ? { report: r.report } : {}) } : null
}

/** How often a scout runs: "every 30 min", "every hour", "every 2 hours", "every 90 min", or "on demand" for 0.
 *  T-1356: with a valid `cron`: "weekdays at 9:00" (or "cron 0 9 * * 1-5"), and with minutes too
 *  "weekdays at 9:00, at most every 2 hours". */
export function everyText(minutes: number, cron?: string): string {
  const spec = cron ? parseCron(cron) : null
  if (spec) {
    const words = cronWords(spec)
    return Number.isFinite(minutes) && minutes >= 1 ? `${words}, at most ${everyText(minutes)}` : words
  }
  if (onDemand({ every_minutes: minutes })) return 'on demand'
  const m = Math.max(1, Math.round(minutes))
  if (m === 1440) return 'every day'
  if (m % 1440 === 0) return `every ${m / 1440} days`
  if (m === 60) return 'every hour'
  if (m % 60 === 0) return `every ${m / 60} hours`
  return `every ${m} min`
}

/** What a scout is doing: "running now…", "paused" (its timer is stopped; run now still runs it), "next in 12m", "due now", or '' when no run is planned (as
 *  for a scout that runs only on demand). A scout paused while it runs finishes that run, so it still says
 *  "running now…". */
export function scoutStateText(s: Pick<SymccScout, 'running' | 'next_run' | 'paused'> & { every_minutes?: number; cron?: string }, nowMs: number): string {
  if (s.running) return 'running now…'
  if (s.paused) return 'paused'
  if (s.every_minutes !== undefined && onDemand({ every_minutes: s.every_minutes, cron: s.cron })) return ''
  const at = Date.parse(s.next_run ?? '')
  if (!Number.isFinite(at)) return ''
  return at <= nowMs ? 'due now' : `next in ${fmtDuration(at - nowMs)}`
}

/** When a scout last ran: "ran 8m ago", or "never ran". */
export function scoutRanText(s: Pick<SymccScout, 'last_run'>, nowMs: number): string {
  const at = Date.parse(s.last_run ?? '')
  return Number.isFinite(at) ? `ran ${fmtDuration(Math.max(0, nowMs - at))} ago` : 'never ran'
}

/** The pieces of a scout's row in the panel; `model` and `state` are '' when there is none (`agents` is omitted when unset). */
export function scoutRow(s: SymccScout, nowMs: number): { name: string; every: string; agents?: string; model: string; state: string; ran: string } {
  return { name: s.name, every: everyText(s.every_minutes, s.cron), ...(s.agents ? { agents: s.agents } : {}), model: s.model ?? '', state: scoutStateText(s, nowMs), ran: scoutRanText(s, nowMs) }
}

/** The one order of scouts on every board and in the lead's list: active (not paused) ones first, paused ones
 *  second, each group by name (case-insensitive). Running or the next run don't move a scout. */
export function scoutOrder(a: Pick<SymccScout, 'name' | 'paused'>, b: Pick<SymccScout, 'name' | 'paused'>): number {
  if (!!a.paused !== !!b.paused) return a.paused ? 1 : -1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name)
}

/** Why scout `s` can't start a run now ('' when it can): one clear message for each thing that stops it. It may run
 *  when it is not running already, in the session that drives the board, with a usable git repo, the board on and
 *  not paused. A scout's own pause doesn't matter here: it only stops the timer (the timer checks it itself), so
 *  "run now" still runs a paused scout. */
export function scoutWhyNot(s: Pick<SymccScout, 'name' | 'running' | 'paused'>, o: { driving: boolean; gitOk: boolean; mode: SymccMode; on: boolean; plan?: boolean; newerData?: number }, name: string = DEFAULT_NAME): string {
  if (o.newerData) return `this board's data is newer than this symcc (shape ${o.newerData}); no scout runs. Update symcc (claude plugin update symcc@symcc) and reload.`
  if (s.running) return `${s.name} is already running`
  if (!o.driving) return `scouts run in the session that drives the board; run /${name}-scout ${s.name} there`
  if (!o.gitOk) return "git isn't set up in this folder yet (no repo or no commit); nothing runs until it is"
  if (!o.on) return offAnswer(name)
  if (o.mode === 'paused') return `the board is paused, so no scout runs; start work again with /${name}-settings mode review or /${name}-settings mode auto`
  if (o.plan) return planScoutText(s.name)
  return ''
}

/** How long to wait before trying a scout again whose type wasn't ready yet (see scoutNotReady in claude/agents.ts). */
export const SCOUT_RETRY_MS = 5_000

/** A scout's state icon (one column wide): ◉ running, ○ paused, ◎ waiting for its next run or for "run now" (a
 *  scout that runs only on demand). */
export const scoutIcon = (s: Pick<SymccScout, 'running' | 'paused'>): string => (s.running ? '◉' : s.paused ? '○' : '◎')

/** The theme color of a scout's icon and state: running blue (ide), paused inactive (readable, less bright), waiting plain text. */
export const scoutTone = (s: Pick<SymccScout, 'running' | 'paused'>): string => (s.running ? 'ide' : s.paused ? 'inactive' : 'text')

/** How many findings a report numbers ("1. …", "**2. …**", "## 3) …" at the start of a line, each number counted
 *  once); 0 when it numbers none. */
export function countFindings(report: string | undefined): number {
  const seen = new Set<string>()
  for (const line of String(report ?? '').split('\n')) {
    const m = /^(?:#{1,6}\s*)?(?:\*\*|__)?(?:finding\s*)?(\d{1,2})[.):]\s/i.exec(line)
    if (m) seen.add(m[1]!)
  }
  return seen.size
}

/** The "last:" column of a scout row: "found 2" (or "found something" when the report numbers nothing) in the
 *  warning color, "nothing" (inactive) for a NOTHING report, "never ran" when it has no last run. */
export function scoutLastText(s: Pick<SymccScout, 'last_run' | 'last_report'>): { text: string; tone: string } {
  if (!s.last_run && s.last_report === undefined) return { text: 'never ran', tone: 'inactive' }
  if (isNothing(s.last_report)) return { text: 'last: nothing', tone: 'inactive' }
  const n = countFindings(s.last_report)
  return { text: n ? `last: found ${n}` : 'last: found something', tone: 'warning' }
}

/** One row of the Scouts list, its cells already padded so the columns line up. `stateTone` is the state's color
 *  (the warning color for a scout whose every_minutes is not valid). */
export type ScoutListRow = { icon: string; tone: string; name: string; every: string; state: string; stateTone: string; last: string; lastTone: string; agents?: string; model: string
  /** T-2014: where it comes from ("built-in", "replaced", "added"), padded like the others ('' when it doesn't fit), and its color */
  from: string; fromTone: string }

/** The short state shown in the Scouts list for a scout whose every_minutes is not valid. */
export const BAD_EVERY_STATE = 'bad every_minutes'
/** T-1356: the short state for a scout whose cron is not valid. */
export const BAD_CRON_STATE = 'bad cron'
/** The short state for a scout whose projects: names an unknown project (its every_minutes is fine). */
export const BAD_PROJECT_STATE = 'unknown project'
const badState = (s: { warning?: string }): string => (s.warning?.startsWith('every_minutes ') ? BAD_EVERY_STATE : s.warning?.startsWith('cron ') ? BAD_CRON_STATE : BAD_PROJECT_STATE)

/** The cells of the Scouts list at `width` columns (`indent` columns before each row): icon, name, where it comes from
 *  (T-2014: built-in, replaced, added; only on a board that has a built-in scout, as every board with the plugin's
 *  src/scouts/ does: when all are the project's own the column says nothing), how often, state, "last:", agents (when set) and model, two spaces between columns.
 *  When a row would not fit, agents goes first, then model, then where it comes from, then "last:", then the state, then
 *  how often; the name is never cut. A running scout shows no "last:" (it is making a new one). */
export function scoutListRows(scouts: ViewScout[], nowMs: number, width: number, indent = 2): ScoutListRow[] {
  const sourced = scouts.some(hasBuiltIn)
  const raw = scouts.map(s => ({
    s,
    every: everyText(s.every_minutes, s.cron) + (s.projects?.length ? `, projects ${s.projects.join(', ')}` : ''),
    state: s.warning && !s.running && !s.paused ? badState(s) : scoutStateText(s, nowMs),
    last: s.running ? { text: '', tone: 'inactive' } : scoutLastText(s),
    agents: s.agents ?? '',
    model: s.model ?? '',
    from: sourced ? scoutSourceText(s) : '',
  }))
  const w = (f: (r: (typeof raw)[number]) => string) => Math.max(0, ...raw.map(r => f(r).length))
  const cols = { name: w(r => r.s.name), from: w(r => r.from), every: w(r => r.every), state: w(r => r.state), last: w(r => r.last.text), agents: w(r => r.agents), model: w(r => r.model) }
  const shown = { from: cols.from > 0, every: cols.every > 0, state: cols.state > 0, last: cols.last > 0, agents: cols.agents > 0, model: cols.model > 0 }
  const ORDER = ['from', 'every', 'state', 'last', 'agents', 'model'] as const
  const total = () => indent + 2 + cols.name + ORDER.reduce((n, k) => n + (shown[k] ? 2 + cols[k] : 0), 0)
  for (const k of ['agents', 'model', 'from', 'last', 'state', 'every'] as const) if (total() > width) shown[k] = false
  // the last shown column is not padded, so a row has no spaces at its end
  const lastCol = [...ORDER].reverse().find(k => shown[k])
  const cell = (k: (typeof ORDER)[number], text: string) => (!shown[k] ? '' : `  ${k === lastCol ? text : text.padEnd(cols[k])}`)
  return raw.map(r => ({
    icon: scoutIcon(r.s),
    tone: scoutTone(r.s),
    name: lastCol ? r.s.name.padEnd(cols.name) : r.s.name,
    every: cell('every', r.every),
    state: cell('state', r.state),
    stateTone: r.s.warning && !r.s.running && !r.s.paused ? 'warning' : scoutTone(r.s),
    last: cell('last', r.last.text),
    lastTone: r.last.tone,
    ...(shown.agents ? { agents: cell('agents', r.agents) } : {}),
    model: cell('model', r.model),
    from: cell('from', r.from),
    fromTone: scoutSourceTone(r.s),
  }))
}

/** A Scouts list row as plain text (what the panel draws). */
export const scoutListText = (r: ScoutListRow, indent = 2): string => `${' '.repeat(indent)}${r.icon} ${r.name}${r.from}${r.every}${r.state}${r.last}${r.agents ?? ''}${r.model}`.trimEnd()

/** Sorted for the panel; see scoutOrder. */
export const sortScouts = <S extends SymccScout>(scouts: S[]): S[] => [...scouts].sort(scoutOrder)

/** A scout's file in the project: ".<plugin name>/scouts/<scout>.md". */
export const scoutFile = (scout: string, name: string = DEFAULT_NAME) => `${namesFor(name).scouts}/${scout}.md`

/** A scout name that is safe to put in a file path: letters, digits, ., - and _ only (no slashes or spaces, and not
 *  "." or ".."), 1 to 64 long. Any scout file the scouts folder can hold under such a name (e.g. "deps.v2.md") loads,
 *  runs, pauses and edits the same way everywhere. */
export const SCOUT_FILE_NAME = /^(?!\.\.?$)[A-Za-z0-9._-]{1,64}$/

/** What is said when a scout name can't be a scout file's name. */
export const SCOUT_FILE_NAME_RULE = 'use only letters, digits, ., - and _'

/** What /<name>-scout and the panel's editor say when `name` can't be a scout file's name (see SCOUT_FILE_NAME). */
export const scoutFileNameError = (name: string): string => `"${name}" is not a scout name: ${SCOUT_FILE_NAME_RULE}`

/** `rel` with "." and ".." parts worked out and doubled or backward slashes made single forward ones. ".." above the start stays as "..". */
export function resolveRel(rel: string): string {
  const out: string[] = []
  for (const part of rel.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop()
    else out.push(part)
  }
  return `${rel.startsWith('/') ? '/' : ''}${out.join('/')}`
}

/**
 * The scout's file (as scoutFile), or null when it would not be a file directly inside the scouts folder:
 * a bad name ("..", "a/b", "../../README", ...) or a path that, once resolved, lands anywhere else.
 * Use this, not scoutFile, before reading, writing or deleting a scout file.
 */
export function safeScoutFile(scout: string, name: string = DEFAULT_NAME): string | null {
  if (typeof scout !== 'string' || !SCOUT_FILE_NAME.test(scout)) return null
  const dir = resolveRel(namesFor(name).scouts)
  const file = resolveRel(scoutFile(scout, name))
  if (!file.startsWith(`${dir}/`) || file.slice(dir.length + 1).includes('/')) return null
  return file
}

/**
 * True when a scout's answer means "nothing to report": empty, or its first non-empty line
 * is just NOTHING (any case, with an optional "." or ":"), whatever follows (e.g. what it checked).
 */
export const isNothing = (answer: string | undefined): boolean => {
  const first = String(answer ?? '').split('\n').map(l => l.trim()).find(l => l) ?? ''
  return !first || /^NOTHING[.:]?$/i.test(first)
}

/** How many recently finished or dropped tasks a scout is shown. */
export const SCOUT_CLOSED_SHOWN = 20

/**
 * The most recently finished and dropped tasks, newest first, as "T-5 title (done)" lines,
 * so a scout doesn't report what was just fixed or turned down. Tasks with no readable time go last.
 */
export function recentClosed(tasks: Pick<SymccTask, 'id' | 'title' | 'status' | 'updated_at' | 'created_at'>[], n = SCOUT_CLOSED_SHOWN): string[] {
  const at = (t: Pick<SymccTask, 'updated_at' | 'created_at'>) => {
    const v = Date.parse(t.updated_at ?? t.created_at ?? '')
    return Number.isFinite(v) ? v : -Infinity
  }
  return tasks
    .filter(isFinished)
    .sort((a, b) => at(b) - at(a))
    .slice(0, Math.max(0, Math.floor(Number.isFinite(n) ? n : SCOUT_CLOSED_SHOWN)))
    .map(t => `${t.id} ${t.title} (${t.status})`)
}

/**
 * The two lines of scoutPrompt's rules that depend on the scout's tools: what it may use (`may`: the web only when
 * `o.web`, default true) and how it looks at the board (`board`: symcc's board and stats tools, or, with `o.symccTools`
 * false, e.g. a `claude -p` process with only Read, Glob, Grep and Bash (T-474), the board file itself).
 */
export function scoutToolLines(name: string, o: { symccTools?: boolean; web?: boolean } = {}): { may: string; board: string } {
  const may = o.web === false ? '- You may read files and run shell commands that only look.' : '- You may read files, run shell commands that only look, and search or fetch pages on the web.'
  const board =
    o.symccTools === false
      ? `- To look at the board, read ${namesFor(name).dir}/board.json yourself (only read it, never change it): its tasks list has each task's id, title and status, and a try's report file is named in its runs. A done or dropped task there is short: its timeline, runs and details are in the file its parts field names (e.g. ${namesFor(name).dir}/tasks/T-600.json, under its id).`
      : `- To look at the board, use the ${name} tools board and stats rather than reading ${namesFor(name).dir}/board.json: board with no arguments lists the open tasks; status (e.g. ["done"]) and search (words) narrow it; task (e.g. "T-12") shows one task in full with its latest report. stats shows time and token use. scouts with action list shows the other scouts (how often each runs, paused or not, last run, the start of its last report); add name for one scout in full with its last runs. They only read: every ${name} tool that changes the board (add, change, drop, approve, ...) is refused for you.`
  return { may, board }
}

/**
 * Scout prompt `prompt` (from scoutPrompt with symcc's tools and the web) for a scout started with only the host's own
 * tools (T-474): its tool lines (see scoutToolLines) become the ones for no symcc tools, and the web only when `web`.
 * A prompt without those lines (a checker's, say) comes back as it was.
 */
export function scoutWithoutSymccTools(prompt: string, web: boolean): string {
  return prompt.replace(/^- To look at the board, use the (\S+) tools board and stats .*$/m, (_l, name: string) => scoutToolLines(name, { symccTools: false }).board).replace(scoutToolLines(DEFAULT_NAME).may, scoutToolLines(DEFAULT_NAME, { web }).may)
}

/**
 * The prompt a scout run gets: its file's instructions as its job, the project folder,
 * the open tasks on the board (`open`: "T-3 title" lines), the recently closed ones (`closed`),
 * its own last report and last run time (both optional), and the rules for a good finding.
 */
export function scoutPrompt(o: {
  scout: string
  root: string
  instructions: string
  open: string[]
  name?: string
  closed?: string[]
  lastReport?: string | null
  lastRun?: string | null
  /** the scout can call symcc's board and stats tools (default true); false: it reads the board file itself */
  symccTools?: boolean
  /** the scout has web tools (default true, as a scout agent type has); false: the web is not named */
  web?: boolean
  /** T-600: organizational memory (org-mem) as a prompt shows it (orgMemSection), '' or left out for none */
  guide?: string
  /** T-1155/T-1196: the board's projects (name -> repo path, each its own repo, anywhere on disk); none for a board in one repo */
  projects?: Readonly<Record<string, string>>
}): string {
  const name = o.name ?? DEFAULT_NAME
  const lines = scoutToolLines(name, o)
  const closed = Array.isArray(o.closed) ? o.closed : []
  const report = typeof o.lastReport === 'string' && !isNothing(o.lastReport) ? o.lastReport.trim() : ''
  const runAt = typeof o.lastRun === 'string' && Number.isFinite(Date.parse(o.lastRun)) ? o.lastRun : ''
  const since = runAt
    ? `You last ran at ${runAt}. Start with what changed since then, since new code is where new bugs are:\n  git log --since=${runAt} --stat`
    : 'This is your first run (or the time of your last run is not known). Look at the whole project, starting with the most recent changes (git log --stat -n 20).'
  return `You are the ${name} scout "${o.scout}". The project is in ${o.root}.${Object.keys(o.projects ?? {}).length ? ` The board's projects, each its own git repo (name: path), are: ${Object.entries(o.projects ?? {}).map(([n, p]) => `${n}: ${p}`).join(', ')}. Look in each (run git commands inside a project folder). Read each project's own rules first: Read its CLAUDE.md and AGENTS.md by full path (<path>/CLAUDE.md) if they exist, as they are not loaded on their own. For a suggested task name its project (the project name) and give its files relative to that repo.` : ''} Your job, from your scout file:

${o.instructions.trim()}

Tasks already open on the board (don't suggest these again):
${o.open.length ? o.open.join('\n') : '(none)'}

Tasks recently finished or dropped (don't report these again: they were just fixed or turned down):
${closed.length ? closed.join('\n') : '(none)'}

Your last report (don't repeat it unless it is still true and still not on the board):
${report || '(none)'}

Since when to look:
${since}
${o.guide ? o.guide : ''}
What makes a good finding:
- Check before you report. Read the code around it. Reproduce it if you can: run the tests, run a command that only looks, or try the input. Check that it isn't already handled somewhere else or already on the board.
- For each finding give: where (file:line); the proof (the command and its output, or the exact lines); what goes wrong for a user, and when; how sure you are (sure or likely); and a suggested task written in full, ready for the board.
- A suggested task has: a title; what to change, in a few plain sentences (the approach, not just the problem); the files it may change, including the tests; a "Done when" line that names the test that will show it works; and anything still open (a choice the owner must make, a risk). Fewer findings, each specified in full, are better than many thin ones.
- Report at most 3 findings, the most important first. Real bugs, broken promises (the docs say one thing, the code does another), missing error handling and missing tests for risky code matter more than style, naming or typos.
- Leave out anything you can't show proof for.
- If nothing passes this bar, answer exactly: NOTHING. That is a good result, not a failure.

Rules:
- Don't change, create or delete files in the project: no edits, no installs, no git commands that change anything (commit, checkout, reset, stash, ...). Changes are made through board tasks, not by you.
${lines.may}
- Don't run long commands in the background. If you do, wait for them to finish before you answer: ending your turn ends your work, so never answer that you will continue later.
${lines.board}
- End with a short plain report of your findings. If there is nothing worth reporting, answer exactly: NOTHING`
}

const LEAD_REPORT_CHARS = 3000
/** T-1173: an agent's report as the board update carries it (agent reports are muted): the text, cut when long. */
export const reportPart = (text: string | undefined): string => {
  const t = (text ?? '').trim()
  return t.length > LEAD_REPORT_CHARS ? `${t.slice(0, LEAD_REPORT_CHARS - 1)}… (cut)` : t
}

/**
 * What the lead is told when a scout finishes, or null for a NOTHING report. The scout's report is muted
 * (it never reaches the lead as a message), so it is carried here.
 */
export function scoutLeadMessage(scout: string, answer: string | undefined, paused = false, reportFile?: string): string | null {
  if (isNothing(answer)) return null
  const n = countFindings(answer)
  const found = n ? `found ${n} thing${n > 1 ? 's' : ''}` : 'found something'
  const note = paused ? `\nThe owner has paused "${scout}": it doesn't run on its timer until the owner resumes it (run now still runs it once).` : ''
  const cut = (answer ?? '').trim().length > LEAD_REPORT_CHARS
  const head = cut
    ? reportFile ? `Its report (cut; the full report is in ${reportFile}: read it before you add a task from it)` : 'Its report (cut)'
    : reportFile ? `Its report (full report: ${reportFile})` : 'Its report'
  return `Scout "${scout}" ${found}. ${head}:\n${reportPart(answer)}\n\nA scout's finding is a rough idea, not a ready task. Before you add a task from it, write it properly: the files it may change, a "Done when" line that names the test, the role and kind; read the code it points at to check the scout is right. If you cannot, put it in the backlog and say it needs a design, or add an investigation. Then tell the owner what matters, or ignore it.${note}`
}

// ---------------- T-2143: a scout's own org-mem changes ----------------

/** One change an `orgmem: edit` scout asks for: remove note #n, or replace its text with `text`. */
export type ScoutOrgMemChange = { action: 'remove'; n: number } | { action: 'replace'; n: number; text: string }

/** At most this many changes from one report; the rest are not applied, and the lead is told (T-2150). */
export const SCOUT_ORG_MEM_CHANGES_MAX = 10

const CHANGES_HEAD = /^\s*(?:#+\s*)?\**\s*org-mem changes\s*:?\s*\**\s*:?\s*$/i
// T-2148: one number or a short list ("#12, #13", "#12 and #13", "#12 #13"), then the end or a reason after — – ( : or " - "
const REMOVE_LINE = /^remove\s+(?:notes?\s+)?(#?\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+)#?\d+)*)(?:\s*[—–(:].*|\s+-(?:\s.*)?)?$/i
const REPLACE_LINE = /^replace\s+(?:note\s+)?#?(\d+)\s+with\s+["“](.+?)["”]\s*(?:[—–(:-].*)?$/i

/**
 * The report's last "org-mem changes:" block: `found` when the heading is there, the `changes` read from the list
 * lines right under it (`- remove #12`, `- remove 12`, `- remove #12, #13`, `- replace #45 with "new text"`), up to the first line that is
 * neither a list line nor a code fence (```), and the list lines it could not read (`unread`, as written). Line ends
 * may be \r\n. Only remove and replace; the first change per note number wins. T-2150: a later change to the same
 * note, or one past SCOUT_ORG_MEM_CHANGES_MAX, is not applied and is listed in `dropped` with its reason.
 */
export function readOrgMemChanges(answer: string | undefined): { found: boolean; changes: ScoutOrgMemChange[]; unread: string[]; dropped: ScoutOrgMemDropped[] } {
  const lines = (answer ?? '').split('\n').map(l => l.replace(/\r/g, ''))
  let at = -1
  for (let i = lines.length - 1; i >= 0; i--) if (CHANGES_HEAD.test(lines[i]!)) { at = i; break }
  if (at < 0) return { found: false, changes: [], unread: [], dropped: [] }
  const out: ScoutOrgMemChange[] = []
  const unread: string[] = []
  const dropped: ScoutOrgMemDropped[] = []
  const seen = new Set<number>()
  for (const raw of lines.slice(at + 1)) {
    if (!raw.trim() || /^\s*(?:```|~~~)/.test(raw)) continue
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw)
    if (!item) break
    const body = item[1]!.trim().replace(/^`(.*)`$/, '$1')
    const rm = REMOVE_LINE.exec(body)
    const rp = rm ? null : REPLACE_LINE.exec(body)
    const ns = rm ? rm[1]!.match(/\d+/g)!.map(Number) : [Number(rp?.[1])]
    const text = rp?.[2]?.trim()
    if (!ns.every(n => n > 0) || (rp && !text)) { unread.push(body); continue }
    for (const n of ns) {
      const line = rp ? body : `remove #${n}`
      if (seen.has(n)) { dropped.push({ line, reason: `note #${n} already changed in this block` }); continue }
      if (out.length >= SCOUT_ORG_MEM_CHANGES_MAX) { dropped.push({ line, reason: `over the ${SCOUT_ORG_MEM_CHANGES_MAX}-change limit` }); continue }
      seen.add(n)
      out.push(rp ? { action: 'replace', n, text: text! } : { action: 'remove', n })
    }
  }
  return { found: true, changes: out, unread, dropped }
}

/** A change of the block that was read but not applied: `line` (a replace as written, a remove as `remove #n`) and why. */
export type ScoutOrgMemDropped = { line: string; reason: string }

/** The changes in the report's last "org-mem changes:" block (see readOrgMemChanges). */
export function parseOrgMemChanges(answer: string | undefined): ScoutOrgMemChange[] {
  return readOrgMemChanges(answer).changes
}

/** The lead's line about list lines of an "org-mem changes:" block that were not understood, or null when there are none. */
export function orgMemUnreadNews(unread: readonly string[]): string | null {
  if (!unread.length) return null
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
  return `org-mem changes: ${unread.length} line${unread.length === 1 ? '' : 's'} not understood, not applied: ${cut(unread.map(l => `"${cut(l, 80)}"`).join(', '), 300)}`
}

/** T-2150: the lead's line about changes of the block that were read but not applied (see readOrgMemChanges), or null. */
export function orgMemDroppedNews(dropped: readonly ScoutOrgMemDropped[]): string | null {
  if (!dropped.length) return null
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
  return `org-mem changes: ${dropped.length} not applied: ${cut(dropped.map(d => `"${cut(d.line, 60)}" (${d.reason})`).join(', '), 600)}`
}

/**
 * What an `orgmem: edit` scout reads after its own instructions: the whole org-mem, numbered as at its start (`list`,
 * as orgmem list shows it), and how to write the block the engine applies after the run.
 */
export function orgMemEditPart(list: string): string {
  return [
    'You may change org-mem yourself (this scout has `orgmem: edit`): remove a note, or replace its text. To do it, end your report with this block, one change per line (only remove and replace):',
    '',
    'org-mem changes:',
    '- remove #12',
    '- replace #45 with "the new text, at most 100 characters"',
    '',
    `At most ${SCOUT_ORG_MEM_CHANGES_MAX} changes a run, and one change per note: later ones are not applied (the lead is told).`,
    'The numbers are the ones in the list below (org-mem as it is now). After your run symcc applies each change with the same checks as the lead\'s orgmem tool (100 characters, no duplicates); a note that changed in the meantime is skipped. Every change can be undone by the lead. New notes and topic changes stay suggestions for the lead: write them in your report, not in the block. No changes: leave the block out.',
    '',
    'Org-mem now:',
    list.trim() || '(empty)',
  ].join('\n')
}

/** The how-to shown when there are no scouts. */
export function scoutHowTo(name: string = DEFAULT_NAME): string[] {
  return [
    'No scouts yet. A scout runs on a timer, does what its file asks and reports to the lead.',
    `Add one as ${namesFor(name).scouts}/<name>.md:`,
    '  ---',
    '  every_minutes: 30   (0 = only on demand)',
    '  cron: 0 9 * * 1-5   (optional: at these times, local time)',
    '  model: sonnet        (optional)',
    '  ---',
    '  What to do, in plain words.',
    `examples/scouts/ in the plugin has examples to copy. Then run /${name}-scout.`,
    'Or press "New scout" (n) to write one right here.',
  ]
}

// ---------------- a scout's run history ----------------

/** How a scout run ended: it reported findings, reported NOTHING, was stopped, ended on an API error or a refusal
 *  (both: nothing reported), or could not start at all. */
export type ScoutRunOutcome = 'found' | 'nothing' | 'stopped' | 'error' | 'refusal' | 'not started'

const OUTCOMES: readonly ScoutRunOutcome[] = ['found', 'nothing', 'stopped', 'error', 'refusal', 'not started']

/**
 * One run of a scout, kept in <dir>/scouts/<scout>.runs.json: when it started (null when not known) and ended, how it
 * ended, how many findings its report numbers, its tokens, the file its full report is in (<dir>/reports/scouts/…;
 * none when it said nothing), why it could not start (`why`, only for "not started"), and the ids of the tasks made
 * from it (`tasks`, saved when the lead adds them, so archived tasks still count). A run recorded before `tasks` was
 * saved (the one moved from scouts.json) has none: its tasks are worked out from the board (see scoutRunTasks).
 */
export type ScoutRunRecord = { started: string | null; ended: string; outcome: ScoutRunOutcome; findings: number; tokens?: SymccTokens; report?: string; why?: string; tasks?: string[] }

/** How many runs each scout keeps; older ones (and their report files) are removed. */
export const SCOUT_RUNS_KEPT = 50

/** How many recent runs the lead's scouts list with a name shows. */
export const SCOUT_LEAD_RUNS = 5

/** Where scout `scout` keeps its runs, relative to the project: "<dir>/scouts/<scout>.runs.json". */
export const scoutRunsFile = (scout: string, name: string = DEFAULT_NAME) => `${namesFor(name).scouts}/${scout}.runs.json`

/** Where the full report of scout `scout`'s run that ended at `ended` (ISO time) goes: "<dir>/reports/scouts/<scout>-<time>.md". */
export const scoutRunReportFile = (scout: string, ended: string, name: string = DEFAULT_NAME) => `${namesFor(name).dir}/reports/scouts/${scout}-${ended.replace(/[:.]/g, '-')}.md`

/** True when `rel` is a scout report file (as scoutRunReportFile makes), so a hand-edited runs file can't point elsewhere. */
export const isScoutRunReport = (rel: unknown): rel is string => typeof rel === 'string' && /^\.?[\w-]+\/reports\/scouts\/[\w.-]+\.md$/.test(rel) && !rel.includes('..')

/** How a run ended, from why its turn ended (`reason`) and what it answered. */
export function scoutRunOutcome(reason: 'answer' | 'aborted' | 'refusal' | 'error', answer: string | undefined): ScoutRunOutcome {
  if (reason === 'aborted') return 'stopped'
  if (reason === 'error' || reason === 'refusal') return reason
  return isNothing(answer) ? 'nothing' : 'found'
}

/** A scout's runs from its runs file, oldest first; a missing or broken file (or entry) is skipped, never an error. */
export function parseScoutRuns(text: string | null | undefined): ScoutRunRecord[] {
  if (!text || !text.trim()) return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  const list = isObj(raw) ? raw.runs : undefined
  if (!Array.isArray(list)) return []
  const out: ScoutRunRecord[] = []
  for (const v of list) {
    if (!isObj(v)) continue
    const e = v as Record<string, unknown>
    if (typeof e.ended !== 'string' || !Number.isFinite(Date.parse(e.ended)) || !OUTCOMES.includes(e.outcome as ScoutRunOutcome)) continue
    const r: ScoutRunRecord = {
      started: typeof e.started === 'string' && Number.isFinite(Date.parse(e.started)) ? e.started : null,
      ended: e.ended,
      outcome: e.outcome as ScoutRunOutcome,
      findings: typeof e.findings === 'number' && Number.isSafeInteger(e.findings) && e.findings >= 0 ? e.findings : 0,
    }
    if (isObj(e.tokens)) r.tokens = e.tokens as SymccTokens
    if (isScoutRunReport(e.report)) r.report = e.report
    if (typeof e.why === 'string' && e.why) r.why = e.why
    if (Array.isArray(e.tasks)) r.tasks = [...new Set(e.tasks.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,40}$/.test(x)))]
    out.push(r)
  }
  return trimScoutRuns(out, SCOUT_RUNS_KEPT).runs
}

/** The text of a scout's runs file. */
export const scoutRunsText = (runs: ScoutRunRecord[]): string => JSON.stringify({ runs }, null, 2) + '\n'

/** `all` cut to the newest `keep`, plus the newest run that reported (found or nothing) when it is older: that one is the scout's "last run". `dropped` fell out. Used when adding and when reading. */
export function trimScoutRuns(all: ScoutRunRecord[], keep = SCOUT_RUNS_KEPT): { runs: ScoutRunRecord[]; dropped: ScoutRunRecord[] } {
  const max = Math.max(1, keep)
  if (all.length <= max) return { runs: all, dropped: [] }
  let pin = -1
  for (let i = all.length - 1; i >= 0; i--) if (all[i]!.outcome === 'found' || all[i]!.outcome === 'nothing') { pin = i; break }
  const recent = all.length - max
  if (pin < 0 || pin >= recent) return { runs: all.slice(recent), dropped: all.slice(0, recent) }
  return { runs: [all[pin]!, ...all.slice(recent)], dropped: all.slice(0, recent).filter((_, i) => i !== pin) }
}

/** `runs` with `run` added at the end, trimmed as trimScoutRuns does; `dropped` are the ones that fell out (their report files go too). */
export const addScoutRunRecord = (runs: ScoutRunRecord[], run: ScoutRunRecord, keep = SCOUT_RUNS_KEPT) => trimScoutRuns([...runs, run], keep)

/** Only a run that found something can be the source of a task. */
const foundRun = (r: ScoutRunRecord) => r.outcome === 'found'
const byNumber = (ids: string[]) => {
  const num = (id: string) => Number(/\d+/.exec(id)?.[0] ?? 0)
  return [...new Set(ids)].sort((a, b) => num(a) - num(b))
}

/**
 * The ids of the tasks made from each run of scout `scout` (same order as `runs`). A run's saved `tasks` when it has
 * them (they stay even once the tasks are archived). Only a run recorded before those were saved (no `tasks`) gets
 * them worked out from the board: the tasks whose origin names this scout, each linked to the last run that
 * found something and ended before the task was made.
 */
export function scoutRunTasks(runs: ScoutRunRecord[], tasks: Pick<SymccTask, 'id' | 'created_at' | 'origin'>[], scout: string): string[][] {
  const out = runs.map(r => [...(r.tasks ?? [])])
  const ends = runs.map(r => (foundRun(r) ? Date.parse(r.ended) : NaN))
  for (const t of tasks) {
    const o = originOf(t)
    if (o?.by !== 'scout' || o.scout !== scout) continue
    const made = Date.parse(t.created_at || o.at || '')
    if (!Number.isFinite(made)) continue
    let best = -1
    for (let i = 0; i < runs.length; i++) if (Number.isFinite(ends[i]!) && ends[i]! <= made && (best < 0 || ends[i]! >= ends[best]!)) best = i
    if (best >= 0 && !runs[best]!.tasks) out[best]!.push(t.id)
  }
  return out.map(byNumber)
}

/**
 * `runs` with task `id` saved in the scout's latest run that found something: the report the
 * lead made it from. A run recorded before tasks were saved first takes the ones worked out from the board
 * (`boardTasks`), so none are lost. Null when no run reported anything, or it is already there.
 */
export function linkScoutRunTask(runs: ScoutRunRecord[], id: string, scout: string, boardTasks: Pick<SymccTask, 'id' | 'created_at' | 'origin'>[]): ScoutRunRecord[] | null {
  let i = runs.length - 1
  while (i >= 0 && !foundRun(runs[i]!)) i--
  if (i < 0) return null
  const had = runs[i]!.tasks ?? scoutRunTasks(runs, boardTasks.filter(t => t.id !== id), scout)[i]!
  if (had.includes(id)) return runs[i]!.tasks ? null : runs.map((r, j) => (j === i ? { ...r, tasks: had } : r))
  return runs.map((r, j) => (j === i ? { ...r, tasks: byNumber([...had, id]) } : r))
}

/** A run's outcome in words: "found", "nothing", "stopped", "API error", "refusal", "couldn't start". */
export const scoutOutcomeText = (o: ScoutRunOutcome): string => ({ found: 'found', nothing: 'nothing', stopped: 'stopped', error: 'API error', refusal: 'refusal', 'not started': "couldn't start" })[o]

/** The theme color of a run's outcome: found warning; an API error, a refusal or a failed start error; else inactive. */
export const scoutOutcomeTone = (o: ScoutRunOutcome): string => (o === 'found' ? 'warning' : o === 'error' || o === 'refusal' || o === 'not started' ? 'error' : 'inactive')

/** One run as a line: "8m ago · found · 2 findings · tasks T-3, T-4" (time · outcome · findings · tasks made). */
export function scoutRunLine(r: ScoutRunRecord, tasks: string[], nowMs: number): string {
  const when = fromNow(r.ended, nowMs) || r.ended
  const n = plural(r.findings, 'finding')
  const made = tasks.length ? `task${tasks.length > 1 ? 's' : ''} ${tasks.join(', ')}` : 'no tasks'
  return `${when} · ${scoutOutcomeText(r.outcome)} · ${n} · ${made}`
}

/** What the scout's page says when its last run reported nothing because it ended on an API error or a refusal
 *  (or could not start); '' otherwise. `runs` oldest first. */
export function scoutLastRunProblem(runs: ScoutRunRecord[]): string {
  const last = runs[runs.length - 1]
  if (!last) return ''
  if (last.outcome === 'error') return 'Its last run ended on an API error, so nothing was reported.'
  if (last.outcome === 'refusal') return 'Its last run ended on a refusal, so nothing was reported.'
  if (last.outcome === 'not started') return `Its last run couldn't start${last.why ? ` (${last.why})` : ''}, so nothing was reported.`
  return ''
}
