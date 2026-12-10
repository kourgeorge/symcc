// The settings.
import type { SymccTask } from '../../types'
import { DEFAULT_NAME } from '../name'
import { type Board, DEFAULT_ARCHIVE_DAYS, DEFAULT_AUTO_RETRIES, DEFAULT_TEST_MINUTES, testMinutesOf, containerOf, idNumber, MODES, SCOUT_FINDINGS_CHOICES, TESTS_WITH_CHANGES_CHOICES, emptyBoard, isMode, isScoutFindings, isTestsWithChanges, modeOf, scoutFindingsOf, testsWithChangesOf } from './board-file'
import { type TestSet, isTestSets } from './test-sets'
import { ellipsis, joinWords, squash } from './text'
import { MODE_NAME } from './review'
import { settingWords } from './setting-notes'
import { MAX_TEST_MINUTES } from './test-timeout'
import { type Playable, openOnStart, notifyOf, readNotify, NOTIFY_MUST, notifyChoices, symccOn } from './on-off'

// ---------------- settings ----------------
// One list of settings, used by the lead's settings tool, /<name>-settings and the panel's Settings view.

export const SETTING_NAMES = ['test_sets', 'test_minutes', 'max_parallel', 'max_minutes', 'auto_retries', 'archive_days', 'open_on_start', 'notify', 'scout_findings', 'tests_with_changes', 'checker', 'container', 'mode', 'enabled'] as const
export type SettingName = (typeof SETTING_NAMES)[number]
/** sets: test_sets; number: a whole number within min-max; onoff: true/false; mode: paused/review/auto; notify: voice/sound 1 to sound 7/off; findings: auto/backlog; untested: off/ask/review */
export type SettingKind = 'sets' | 'number' | 'onoff' | 'mode' | 'notify' | 'findings' | 'untested' | 'text'
export type SettingInfo = { name: SettingName; label: string; kind: SettingKind; min?: number; max?: number; default: string; range: string }

/** Why test_minutes value `v` is refused ('' when it is a whole number of minutes from 1 to MAX_TEST_MINUTES). */
export const testMinutesRefusal = (v: unknown): string =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_TEST_MINUTES ? '' : `test_minutes must be a whole number of minutes from 1 to ${MAX_TEST_MINUTES} (got ${JSON.stringify(v)})`

/** The image named by container value `v`: '' (off) for empty, "off" or "none". */
export const containerValue = (v: string): string => (['off', 'none'].includes(v.trim().toLowerCase()) ? '' : v.trim())

/** Why container value `v` is refused ('' when it is empty, off or an image name: no spaces, no leading dash). */
export const containerRefusal = (v: unknown): string => (typeof v === 'string' && !/\s/.test(v.trim()) && !v.trim().startsWith('-') ? '' : `container must be a container image name, or "off" (got ${JSON.stringify(v)})`)

/** How many commands a test set keeps. */
export const MAX_TEST_COMMANDS = 5

export const SETTINGS: SettingInfo[] = [
  { name: 'test_sets', label: 'Test sets', kind: 'sets', default: 'none', range: 'a JSON list of {name, when, commands}' },
  { name: 'test_minutes', label: 'Time per test', kind: 'number', min: 1, max: MAX_TEST_MINUTES, default: String(DEFAULT_TEST_MINUTES), range: `1-${MAX_TEST_MINUTES}` },
  { name: 'max_parallel', label: 'Workers at once', kind: 'number', min: 1, max: 8, default: '3', range: '1-8' },
  { name: 'max_minutes', label: 'Time per worker', kind: 'number', min: 5, max: 600, default: '45', range: '5-600' },
  { name: 'auto_retries', label: 'Retries on failure', kind: 'number', min: 0, max: 10, default: String(DEFAULT_AUTO_RETRIES), range: '0-10' },
  { name: 'archive_days', label: 'Archive after', kind: 'number', min: 0, max: 3650, default: String(DEFAULT_ARCHIVE_DAYS), range: '0-3650 (0 = never)' },
  { name: 'open_on_start', label: 'Open on start', kind: 'onoff', default: 'on', range: 'on / off' },
  { name: 'notify', label: 'Alert', kind: 'notify', default: 'sound 2 (else voice if this computer can only speak, else off)', range: 'voice / sound 1 / sound 2 / sound 3 / sound 4 / sound 5 / sound 6 / sound 7 / off' },
  { name: 'scout_findings', label: 'Scout findings', kind: 'findings', default: 'auto', range: 'auto / backlog' },
  { name: 'tests_with_changes', label: 'Code without tests', kind: 'untested', default: 'ask', range: 'off / ask / review' },
  { name: 'checker', label: 'Checker', kind: 'onoff', default: 'off', range: 'off / on' },
  { name: 'container', label: 'Container', kind: 'text', default: 'off', range: 'a container image name, or off' },
  { name: 'mode', label: 'Mode', kind: 'mode', default: 'auto merge', range: 'paused / approve merge / auto merge' },
  { name: 'enabled', label: 'Symcc on', kind: 'onoff', default: 'on', range: 'on / off' },
]

/** Rows on the Settings page that open a page of their own instead of holding a value. */
export const SETTING_PAGES = ['roles', 'kinds'] as const
export type SettingPage = (typeof SETTING_PAGES)[number]
export type SettingGroup = { title: string; items: readonly (SettingName | SettingPage)[] }

/**
 * The settings in categories, in the order the Settings page, /<name>-settings and the lead's
 * settings tool show them. Every setting is in exactly one category (a test checks it).
 */
export const SETTING_GROUPS: readonly SettingGroup[] = [
  { title: 'Work', items: ['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled'] },
  { title: 'Checks before merging', items: ['test_sets', 'test_minutes', 'tests_with_changes', 'checker', 'container'] },
  { title: 'Workers', items: ['roles', 'kinds'] },
  { title: 'Scouts', items: ['scout_findings'] },
  { title: 'Board and alerts', items: ['notify', 'open_on_start', 'archive_days'] },
]

/** One line for a focused group heading on the Settings page (T-1042). */
export const groupHint = (title: string): string =>
  ({ Work: 'How work runs: the mode, how many workers, how long and how often they retry.', 'Checks before merging': 'The tests and checks a change passes before it is merged.', Workers: 'The worker roles and the task types.', Scouts: 'What scouts do with what they find.', 'Board and alerts': 'The board panel and how symcc tells you things.' })[title] ?? ''

export const isSettingPage = (x: string): x is SettingPage => (SETTING_PAGES as readonly string[]).includes(x)

/** A category's settings (not the page rows), in its order. */
export const groupSettings = (g: SettingGroup): SettingInfo[] => g.items.flatMap(x => (isSettingPage(x) ? [] : [settingInfo(x)!]))

/** The value as a settings row shows it (T-1042): units where they help ("45 min"), the mode as the owner reads it. */
export function settingRowValue(name: string, value: string): string {
  if (name === 'max_minutes' || name === 'test_minutes') return `${value} min`
  if (name === 'archive_days') return value === '0' ? 'never' : `${value} day${value === '1' ? '' : 's'}`
  if (name === 'mode') return settingShown(name, value)
  return value
}


/** The test sets for a Settings row (never JSON): "none", else "2 sets: code, site" (their names), cut to `room`. */
export function testSetsRowText(sets: readonly TestSet[], room: number): string {
  if (!sets.length) return 'none'
  return ellipsis(`${sets.length} ${sets.length === 1 ? 'set' : 'sets'}: ${sets.map(s => squash(s.name) || 'unnamed').join(', ')}`, room)
}

/**
 * A setting's value as its Settings row shows it, short (the same text on every board): units and the mode as
 * settingRowValue; test sets as a one-line summary of at most `room` characters, with each
 * project's own after it. The edit box still takes and shows the full value (settingValue).
 */
export function settingRowText(b: Partial<Board>, name: SettingName, room = 60): string {
  if (name === 'test_sets') {
    const projects = Object.entries(b.projects ?? {})
      .filter(([, x]) => x?.test_sets?.length || x?.path)
      .map(([p, x]) => `${p}: ${x.test_sets?.length ? testSetsRowText(x.test_sets, 24) : 'no test command'}`)
    const mine = b.test_sets ?? []
    if (!projects.length) return testSetsRowText(mine, room)
    return ellipsis([mine.length ? testSetsRowText(mine, 30) : 'none', ...projects].join(' · '), room)
  }
  return settingRowValue(name, settingWithProjects(b, name))
}

/** How many characters a Settings row's value may take on a page `w` columns wide, after the marker, label and dots. */
export const settingRowRoom = (label: string, w: number): number => Math.max(12, w - 2 - label.length - settingDots(label).length - 2)

/**
 * For the text outputs (/<name>-settings and the lead's settings tool): a setting that holds a list (the test
 * sets) shows "2 sets:" on its line and each entry on its own line under it, never
 * as one JSON line with escapes. `value` is what to print on the setting's line; `lines` come after it. Other values
 * stay as `plain`.
 */
export function settingTextParts(b: Partial<Board>, name: string, plain: string, indent = '    '): { value: string; lines: string[] } {
  if (name === 'test_sets' && b.test_sets?.length) return { value: `${setsCountText(b.test_sets.length)}, one per line below`, lines: b.test_sets.map(s => `${indent}${testSetLine(s)}`) }
  return { value: plain, lines: [] }
}

/**
 * The lines listing a setting's full value under the Settings list (no JSON): every test set on its own line, then each project's. Each is cut to `width`. [] for other settings.
 */
export function settingListLines(b: Partial<Board>, name: string, width = 80): string[] {
  const cut = (s: string) => ellipsis(squash(s), Math.max(10, width))
  const projects = Object.entries(b.projects ?? {})
  if (name === 'test_sets') return [...(b.test_sets ?? []).map(s => cut(testSetLine(s))), ...projects.flatMap(([p, x]) => (x?.test_sets?.length ? x.test_sets.map(s => cut(`${p}: ${testSetLine(s)}`)) : x?.path ? [cut(projectNoTestText(p, x.path))] : []))]
  return []
}

/** The help area under the Settings list for the focused row (T-1042): a setting's label, what it does, then "name · default X · range"; a page row's or a heading's hint. For test sets (given the board `b`) it then lists every set on its own line, cut to `width`. Both the Claude Code and OpenCode boards draw it. */
export function settingsHelpOf(f: { setting: string } | { group: string } | { page: SettingPage }, b?: Partial<Board>, width?: number): { name: string; lines: string[] } {
  if ('setting' in f) {
    const x = settingInfo(f.setting)
    return x ? { name: x.label, lines: [settingWords(x.name), `${x.name} · default ${x.default} · ${x.range}`, ...(b ? settingListLines(b, x.name, width) : [])] } : { name: '', lines: [] }
  }
  if ('page' in f) return f.page === 'roles' ? { name: 'Roles', lines: ['The worker roles: open, edit, turn off or add one.'] } : { name: 'Task types', lines: ['The kinds of task: open, edit, turn off or add one.'] }
  const g = SETTING_GROUPS.find(x => x.title === f.group)
  return { name: g?.title ?? '', lines: g ? [groupHint(g.title)] : [] }
}

export const settingInfo = (name: string): SettingInfo | undefined => SETTINGS.find(s => s.name === name)

/** The Settings list's label column (T-1042): wide enough for the longest label (and the "Task types" page row). */
const SETTING_LABEL_WIDTH = Math.max(...SETTINGS.map(x => x.label.length), 'Task types'.length)
/** The dot leaders between a Settings row's label and its value, so every value starts in one column. Both boards draw them. */
export const settingDots = (label: string): string => ` ${'.'.repeat(Math.max(2, SETTING_LABEL_WIDTH - label.length + 2))} `
/** The width of the thin rule over the Settings help area on a page `w` columns wide. */
export const settingsRuleWidth = (w: number): number => Math.max(10, Math.min(60, w - 2))

/** T-800: a setting's value as the owner reads it: the mode "review" / "auto" shows as "approve merge" / "auto merge"; the stored value is unchanged. */
export const settingShown = (name: string, value: string): string => (name === 'mode' && isMode(value) ? MODE_NAME[value] : value)

/** The values setting `name` is picked from: mode, scout_findings, tests_with_changes, and notify (only what this
 *  machine can play, `notifyChoices`; off always). [] for a setting that flips as on/off or is typed in a box. */
export function settingChoices(name: string, notifyChoices?: readonly string[]): string[] {
  const kind = settingInfo(name)?.kind
  if (kind === 'mode') return [...MODES]
  if (kind === 'findings') return [...SCOUT_FINDINGS_CHOICES]
  if (kind === 'untested') return [...TESTS_WITH_CHANGES_CHOICES]
  if (kind === 'notify') return notifyChoices?.length ? [...notifyChoices] : ['off']
  return []
}

/** True when notify is set to something this machine can't play (nothing plays then). */
export const cantPlayNotify = (v: { notify_now?: string; notify_choices?: readonly string[] }): boolean =>
  !!v.notify_choices && !!v.notify_now && !v.notify_choices.includes(v.notify_now)

/**
 * T-808: the published view as the board-shaped object the settings helpers read: the view's `on_here` is the value of
 * the "enabled" setting there (the board is on and this window is not turned off) and its `notify_now` the notify one.
 */
export const viewAsBoard = <V extends { on_here?: boolean; notify_now?: string }>(v: V): Omit<V, 'enabled' | 'notify'> & Partial<Pick<Board, 'enabled' | 'notify'>> =>
  ({ ...v, ...(v.on_here !== undefined ? { enabled: v.on_here } : {}), ...(v.notify_now !== undefined ? { notify: v.notify_now as Board['notify'] } : {}) }) as never

/** One setting's value in a few words, for a closed group's summary line ("3 at once", "45 min"); '' leaves it out. */
function shortValue(b: Partial<Board>, name: SettingName): string {
  const v = settingValue(b, name)
  switch (name) {
    case 'max_parallel':
      return `${v} at once`
    case 'max_minutes':
      return `${v} min`
    case 'test_minutes':
      return `tests ${v} min`
    case 'auto_retries':
      return `${v} ${v === '1' ? 'retry' : 'retries'}`
    case 'enabled':
      return v === 'on' ? '' : 'disabled'
    case 'test_sets': {
      const n = b.test_sets?.length ?? 0
      return !n ? 'no tests' : `${n} test set${n === 1 ? '' : 's'}`
    }
    case 'tests_with_changes':
      return `untested: ${v}`
    case 'checker':
      return `checker ${v}`
    case 'container':
      return v === 'off' ? '' : `container ${v}`
    case 'scout_findings':
      return `findings: ${v}`
    case 'notify':
      return `notify ${v}`
    case 'open_on_start':
      return `open on start ${v}`
    case 'archive_days':
      return v === '0' ? 'never archive' : `archive after ${v} day${v === '1' ? '' : 's'}`
    case 'mode':
      return settingShown('mode', v)
    default:
      return v
  }
}

/**
 * A closed group's line on the Settings page in two parts: its whole title (never cut) and its values in
 * short after it, cut so both fit in `width` (" · auto · 3 at once · 45 min · 2 retries"); the panel draws
 * the title bold and the values dim. `pages` gives the text of its page rows (roles, kinds), which are not on the board.
 */
export function groupSummaryParts(g: SettingGroup, b: Partial<Board>, width: number, pages: Partial<Record<SettingPage, string>> = {}): { title: string; values: string } {
  const parts = g.items.map(x => (isSettingPage(x) ? (pages[x] ?? '') : shortValue(b, x))).filter(Boolean)
  const room = width - g.title.length
  // too little room for even a word of the values: leave them out rather than show only " ·…"
  const values = !parts.length || room < 5 ? '' : ellipsis(` · ${parts.join(' · ')}`, room)
  return { title: g.title, values }
}

/** How many test sets a board or a project keeps. */
export const MAX_TEST_SETS = 10

/** T-1317: test sets as text: "none", else the JSON list (parseSettingValue reads the same text back). */
export const testSetsText = (sets: readonly TestSet[]): string => (!sets.length ? 'none' : JSON.stringify(sets))

/** T-1317: one set in one short line: `site [site/, docs/]: sh tests/build-site.sh`; no `when` shows as [always]. */
export const testSetLine = (s: TestSet): string => `${s.name} [${s.when?.length ? s.when.join(', ') : 'always'}]: ${s.commands.join(' ; ') || 'no commands'}`

/** T-1317: all sets, one short line each, joined with " · " ("none" for no set). */
export const testSetsShort = (sets: readonly TestSet[]): string => (!sets.length ? 'none' : sets.map(testSetLine).join(' · '))

/** T-1317: tidies test sets (trimmed, empty ones dropped, at most MAX_TEST_SETS sets of MAX_TEST_COMMANDS commands); `cut` says what was cut. */
export function cleanTestSets(list: readonly TestSet[]): { sets: TestSet[]; cut: string } {
  let cut = ''
  const all = list
    .map(s => {
      const commands = s.commands.map(c => c.trim()).filter(Boolean)
      if (commands.length > MAX_TEST_COMMANDS) cut = ` (only the first ${MAX_TEST_COMMANDS} commands of a set are kept)`
      let when = (s.when ?? []).map(w => w.trim()).filter(Boolean)
      if (when.some(w => w === '.' || w === './')) when = [] // the whole project: always runs
      return { name: s.name.trim(), ...(when.length ? { when } : {}), commands: commands.slice(0, MAX_TEST_COMMANDS) }
    })
    .filter(s => s.commands.length)
  if (all.length > MAX_TEST_SETS) cut = ` (only the first ${MAX_TEST_SETS} sets are kept)`
  return { sets: all.slice(0, MAX_TEST_SETS), cut }
}

/** T-1359: "1 set" / "2 sets": how many test sets, short, for the header's tests line. */
export const setsCountText = (n: number): string => `${n} ${n === 1 ? 'set' : 'sets'}`

/** T-1431: the tests for a header line: "2 sets", or "none set" when there are no sets. */
export const testsHeader = (sets: readonly unknown[] = []): string => (sets.length ? setsCountText(sets.length) : 'none set')

/** T-1229: the warning for a project with no test command of its own (it never runs the board's): "api: no test command (/code/api)". */
export const projectNoTestText = (name: string, path?: string): string => `${name}: no test command${path ? ` (${path})` : ''}`

/** T-1154: a setting's value as the Settings rows show it: the board's test sets, then each project's own ("2 sets: a, b · client: 1 set: x"). Not for edit boxes (settingValue). */
export function settingWithProjects(b: Partial<Board>, name: SettingName): string {
  const v = settingValue(b, name)
  if (name !== 'test_sets') return v
  const own = testSetsShort(b.test_sets ?? [])
  // T-1199: each project as "name → path" (its repo) with its own test sets when it has some
  const ps = Object.entries(b.projects ?? {})
    .filter(([, x]) => x?.test_sets?.length || x?.path)
    .map(([p, x]) => (x.test_sets?.length ? `${p}${x.path ? ` → ${x.path}` : ''}: ${testSetsShort(x.test_sets)}` : projectNoTestText(p, x.path)))
  return ps.length ? [own, ...ps].join(' · ') : own
}

/** A setting's current value as text: the test sets as a JSON list, "on", "5", "none". */
export function settingValue(b: Partial<Board>, name: SettingName): string {
  const d = emptyBoard()
  switch (name) {
    case 'test_sets':
      return testSetsText(b.test_sets ?? [])
    case 'open_on_start':
      return openOnStart(b) ? 'on' : 'off'
    case 'notify':
      return notifyOf(b)
    case 'enabled':
      return symccOn(b) ? 'on' : 'off'
    case 'mode':
      return modeOf(b)
    case 'scout_findings':
      return scoutFindingsOf(b)
    case 'tests_with_changes':
      return testsWithChangesOf(b)
    case 'checker':
      return b.checker === true ? 'on' : 'off'
    case 'test_minutes':
      return String(testMinutesOf(b))
    case 'container':
      return containerOf(b) || 'off'
    default:
      return String(b[name] ?? d[name])
  }
}

/** The refusal for two test sets with the same (trimmed) name. */
export const SAME_NAME_TEXT = 'Two sets have the same name'

/** T-1318: '' when `v` is a usable list of test sets, else the refusal text (naming the first bad set). */
export function testSetsRefusal(v: unknown, noEmpty = false): string {
  if (isTestSets(v)) {
    const seen = new Set<string>()
    for (const [i, s] of v.entries()) {
      const n = s.name.trim()
      if (noEmpty && !s.commands.some(c => c.trim())) return `Nothing changed: test set ${i + 1} "${n}" has no commands`
      if (seen.has(n)) return `Nothing changed: ${SAME_NAME_TEXT} ("${n}")`
      seen.add(n)
    }
    return ''
  }
  const bad = Array.isArray(v) ? v.findIndex(x => !isTestSets([x])) : -1
  const name = bad < 0 ? undefined : (v as { name?: unknown }[])[bad]?.name
  const which = bad < 0 ? '' : ` (set ${bad + 1}${typeof name === 'string' && name ? ` "${name}"` : ''} is wrong)`
  return `Nothing changed: test_sets must be a list of {name, when (optional list of file patterns), commands (list)}${which}`
}

/** What the settings tool takes: each key optional; anything of the wrong type is left alone. */
export type SettingsInput = Record<string, unknown>

/** One changed setting: `value` as text, `said` the lead's wording, `cut` a note when the value was cut to its limit ('' if not). */
export type SettingChange = { name: SettingName; value: string; said: string; cut: string }

/**
 * Applies the settings in `a` to the board, with the same limits for the lead and the owner:
 * max_parallel 1-8, max_minutes 5-600, auto_retries 0-10, test_minutes 1-120, up to 10 test sets of 5 commands. A value
 * outside its limit is cut to it, and the change says so. There is no branch setting: each task
 * merges into the branch it was made on. Mode and enabled are not set here (see setBoardMode and setEnabled).
 */
export function applySettings(b: Board, a: SettingsInput): { board: Board; changes: SettingChange[] } {
  const y = { ...b }
  const changes: SettingChange[] = []
  const add = (name: SettingName, said: string, cut = '') => changes.push({ name, value: settingValue(y, name), said, cut })
  if (isTestSets(a.test_sets)) {
    const { sets, cut } = cleanTestSets(a.test_sets)
    if (sets.length) y.test_sets = sets
    else delete y.test_sets
    add('test_sets', `test sets: ${testSetsShort(sets)}`, cut)
  }
  for (const name of ['max_parallel', 'max_minutes', 'auto_retries', 'archive_days', 'test_minutes'] as const) {
    const n = a[name]
    if (typeof n !== 'number' || !Number.isFinite(n)) continue
    const s = settingInfo(name)!
    const v = Math.max(s.min!, Math.min(s.max!, Math.round(n)))
    y[name] = v
    const cut = v !== Math.round(n) ? ` (cut from ${n} to the limit: ${name} must be ${s.range})` : ''
    const said =
      name === 'max_parallel' ? `up to ${v} at once`
      : name === 'max_minutes' ? `a worker may run ${v} min`
      : name === 'test_minutes' ? `each test command may run ${v} min before merging`
      : name === 'archive_days' ? (v ? `done and dropped tasks older than ${v} ${v === 1 ? 'day' : 'days'} are archived` : 'old tasks are never archived')
      : `${v} automatic ${v === 1 ? 'retry' : 'retries'} after failing tests`
    add(name, said, cut)
  }
  if (typeof a.open_on_start === 'boolean') ((y.open_on_start = a.open_on_start), add('open_on_start', a.open_on_start ? 'the board opens when a session starts' : 'the board no longer opens when a session starts'))
  const n = readNotify(a.notify)
  if (n) ((y.notify = n), add('notify', n === 'voice' ? 'merged tasks and questions are said out loud' : n === 'off' ? 'nothing plays when a task is merged or a question waits' : `a chime from sound set ${n.slice(6)} plays when a task is merged or a question waits`))
  if (isScoutFindings(a.scout_findings)) ((y.scout_findings = a.scout_findings), add('scout_findings', a.scout_findings === 'backlog' ? 'tasks from scout findings go to the backlog' : 'tasks from scout findings go where the lead decides (todo unless it says backlog)'))
  if (isTestsWithChanges(a.tests_with_changes)) ((y.tests_with_changes = a.tests_with_changes), add('tests_with_changes', a.tests_with_changes === 'review' ? 'a code change with no test file waits for review' : a.tests_with_changes === 'ask' ? 'a code change with no test file merges and the lead is told' : 'code changes with no test file are not flagged'))
  const checker = typeof a.checker === 'boolean' ? a.checker : a.checker === 'on' ? true : a.checker === 'off' ? false : undefined
  if (checker !== undefined) ((y.checker = checker), add('checker', checker ? 'a checker tries to break each change before it merges' : 'changes merge without a checker'))
  if (typeof a.container === 'string' && containerRefusal(a.container)) add('container', `container not changed: ${containerRefusal(a.container)}`)
  else if (typeof a.container === 'string') {
    const image = containerValue(a.container)
    if (image) y.container = image
    else delete y.container
    add('container', image ? `agents and merge tests run in a container of image ${image}` : 'agents and merge tests run on this machine (no container)')
  }
  return { board: y, changes }
}

/**
 * T-1137: the settings of one project (a repo folder below the board folder). Only test_sets for now: stored in
 * board.projects[project]; T-1153: a task of that project merges with them. [] clears it. Same limits as the board's test_sets.
 */
export function applyProjectSettings(b: Board, project: string, a: SettingsInput): { board: Board; text: string } {
  const hasSets = isTestSets(a.test_sets)
  if (!hasSets) return { board: b, text: '' }
  const projects = { ...(b.projects ?? {}) }
  // T-1196: the entry also holds the project's path: clearing the sets keeps it
  let entry = { ...(projects[project] ?? {}) }
  const texts: string[] = []
  if (hasSets) {
    const { sets, cut } = cleanTestSets(a.test_sets as TestSet[])
    const { test_sets: _gone, ...others } = entry
    entry = sets.length ? { ...others, test_sets: sets } : others
    texts.push(`${project}: test sets: ${testSetsShort(sets)}${cut}`)
  }
  if (Object.keys(entry).length) projects[project] = entry
  else delete projects[project]
  const { projects: _old, ...rest } = b
  const board: Board = Object.keys(projects).length ? { ...rest, projects } : rest
  return { board, text: texts.join('; ') }
}

/** With findings backlog, a task added from a scout finding (origin_by scout) always goes to the backlog. The scout's own choice (`own`) decides; without one, the board's scout_findings. */
export const findingToBacklog = (b: Partial<Pick<Board, 'scout_findings'>>, originBy: unknown, own?: 'auto' | 'backlog'): boolean => originBy === 'scout' && (own ?? scoutFindingsOf(b)) === 'backlog'

/** The owner's wording of a change: "max_parallel set to 5", plus the cut note. */
export const settingSetText = (c: SettingChange) => `${c.name} set to ${c.value}${c.cut}`

const unquoteValue = (s: string) => {
  const t = s.trim()
  const q = t[0]
  // strip outer quotes only when they wrap the whole value: that quote mark appears nowhere inside
  return t.length >= 2 && (q === '"' || q === "'") && t[t.length - 1] === q && !t.slice(1, -1).includes(q) ? t.slice(1, -1).trim() : t
}

/**
 * Reads a typed value for one setting into settings tool input: numbers as whole numbers
 * (outside the limit they are cut later, by applySettings), on/off, a mode,
 * or test sets: a JSON list of {name, when, commands}; "none" or "" for none.
 */
export function parseSettingValue(name: SettingName, raw: string): { ok: true; input: SettingsInput } | { ok: false; message: string } {
  const s = settingInfo(name)!
  const v = unquoteValue(String(raw ?? ''))
  const bad = (message: string) => ({ ok: false as const, message })
  switch (s.kind) {
    case 'number':
      return /^[+-]?\d+(\.\d+)?$/.test(v) ? { ok: true, input: { [name]: Number(v) } } : bad(`${name} must be a whole number, ${s.range}`)
    case 'onoff': {
      const w = v.toLowerCase()
      if (['on', 'true', 'yes'].includes(w)) return { ok: true, input: { [name]: true } }
      if (['off', 'false', 'no'].includes(w)) return { ok: true, input: { [name]: false } }
      return bad(`${name} must be on or off`)
    }
    case 'notify': {
      const n = readNotify(v)
      return n ? { ok: true, input: { notify: n } } : bad(NOTIFY_MUST)
    }
    case 'findings': {
      const w = v.toLowerCase()
      return isScoutFindings(w) ? { ok: true, input: { scout_findings: w } } : bad(`scout_findings must be ${joinWords(SCOUT_FINDINGS_CHOICES, 'or')}`)
    }
    case 'untested': {
      const w = v.toLowerCase()
      return isTestsWithChanges(w) ? { ok: true, input: { tests_with_changes: w } } : bad(`tests_with_changes must be ${joinWords(TESTS_WITH_CHANGES_CHOICES, 'or')}`)
    }
    case 'mode': {
      const w = v.toLowerCase()
      const stored = w === MODE_NAME.review ? 'review' : w === MODE_NAME.auto ? 'auto' : w
      return isMode(stored) ? { ok: true, input: { mode: stored } } : bad(`mode must be ${joinWords(MODES, 'or')}`)
    }
    case 'text': {
      const bad = containerRefusal(v)
      return bad ? { ok: false, message: bad } : { ok: true, input: { [name]: v } }
    }
    case 'sets': {
      if (v === '' || v.toLowerCase() === 'none') return { ok: true, input: { [name]: [] } }
      try {
        const a: unknown = JSON.parse(v)
        if (isTestSets(a)) return { ok: true, input: { [name]: a } }
      } catch {}
      return bad(`${name} must be none or a JSON list like [{"name": "site", "when": ["site/"], "commands": ["sh tests/build-site.sh"]}]`)
    }
  }
}

/**
 * /<name>-settings: no words opens the Settings view; "NAME VALUE" sets one setting
 * (e.g. "max_parallel 5", "notify sound 2", 'test_minutes 20').
 */
export function parseSettingsCommand(args: string, name: string = DEFAULT_NAME): { kind: 'settings' } | { kind: 'set'; setting: SettingName; input: SettingsInput } | { kind: 'bad'; message: string } {
  const s = String(args ?? '').trim()
  if (!s) return { kind: 'settings' }
  const word = s.split(/\s+/)[0]!
  const info = settingInfo(word.toLowerCase().replace(/-/g, '_'))
  if (!info) return { kind: 'bad', message: `There is no setting called ${word}; settings are: ${SETTING_NAMES.join(', ')}` }
  const rest = s.slice(word.length).trim()
  if (!rest) return { kind: 'bad', message: `Give a value: /${name}-settings ${info.name} <${info.range}> (${settingWords(info.name)})` }
  const r = parseSettingValue(info.name, rest)
  return r.ok ? { kind: 'set', setting: info.name, input: r.input } : { kind: 'bad', message: r.message }
}

/** The settings as text lines: name, value, default, range and what it does (when the panel can't be shown). */
export function settingsText(b: Partial<Board>, name: string = DEFAULT_NAME): string {
  const w = Math.max(...SETTING_NAMES.map(n => n.length))
  return [
    ...SETTING_GROUPS.flatMap(g => {
      const rows = groupSettings(g)
      const pages = g.items.some(isSettingPage) ? ['  roles and task types: open them from the Settings view, or tell the lead', `  org-mem (organizational memory): its notes are in .${name}/org-mem.md; the Organizational memory section at the bottom of the board's Live tab shows the newest notes and topics and opens the page that lists and deletes them (/${name}-settings orgmem delete N)`] : []
      return [`${g.title}:`, ...rows.flatMap(s => {
        const part = settingTextParts(b, s.name, settingShown(s.name, settingValue(b, s.name)))
        return [`  ${s.name.padEnd(w)}  ${part.value}  (default ${s.default} · ${s.range}) ${settingWords(s.name)}`, ...part.lines]
      }), ...pages]
    }),
    `Change one: /${name}-settings NAME VALUE, e.g. /${name}-settings max_parallel 5`,
  ].join('\n')
}

/**
 * The lead's settings tool called with nothing to change: every setting, one per line, with its
 * current value and default in plain words; notify also says which choices this machine can play.
 */
export function leadSettingsText(b: Partial<Board>, can: Pick<Playable, 'sound' | 'voice'>): string {
  return [
    'Settings now, by category (name: value, default, what it does):',
    ...SETTING_GROUPS.flatMap(g => [
      `## ${g.title}`,
      ...groupSettings(g).flatMap(s => {
        const value = s.name === 'notify' ? notifyOf(b, can) : s.name === 'test_sets' ? testSetsShort(b.test_sets ?? []) : settingValue(b, s.name)
        const part = { value, lines: [] as string[] }
        const extra = s.name === 'notify' ? `; this machine can play: ${notifyChoices(can).join(', ')}` : s.name === 'enabled' ? '; only the owner can change it' : ''
        const stored = s.name === 'mode' ? { default: 'auto', range: 'paused / review / auto', words: settingWords(s.name, true) + ' (the owner reads review as "approve merge" and auto as "auto merge")' } : s
        return [`${s.name}: ${part.value} (default ${stored.default}, can be ${stored.range}) ${'words' in stored ? stored.words : settingWords(s.name, true)}${extra}`, ...part.lines]
      }),
      ...(g.items.some(isSettingPage) ? ['roles and task types: use the roles and kinds tools (the owner sees roles and task types as pages in the Settings view)', 'org-mem (organizational memory): change it with the orgmem tool (the owner sees its notes on the Organizational memory page, opened from the Organizational memory section (newest notes and topics) at the bottom of the board\'s Live tab, and may delete them there)'] : []),
    ]),
    ...Object.entries(b.projects ?? {}).filter(([, v]) => v?.test_sets?.length || v?.path).map(([name, v]) => (v.test_sets?.length ? `project ${name}${v.path ? ` → ${v.path}` : ''}: ${v.test_sets.map(s => `test set ${testSetLine(s)}`).join(' · ')}` : `project ${projectNoTestText(name, v.path)}`)),
  ].join('\n')
}

/** For showing the board: newest task first (by when it was made, then by its number). */
export function newestFirst(x: SymccTask, y: SymccTask): number {
  return (y.created_at || '').localeCompare(x.created_at || '') || idNumber(y.id, 0) - idNumber(x.id, 0)
}
