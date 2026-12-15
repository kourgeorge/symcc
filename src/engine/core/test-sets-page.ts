// The Test sets page (T-1361), the same in every client (the terminal, VS Code's side panel, OpenCode): one line per set
// (name · when · commands), the board's sets first and then each project's own under its name, and the edits the page
// makes (add a set, change its name, when or commands, delete it). The clients draw the lines and ask for the values;
// what a value may be, and the refusal text when it may not, are here, with the limits of the settings tool
// (MAX_TEST_SETS sets, MAX_TEST_COMMANDS commands a set), so the three pages stay alike:
//     NAME   WHEN              COMMANDS
//   ❯ site   site/, docs/      sh src/tests/build-site.sh
//     all    always            claude plugin test .
import { type TestSet, isTestSets } from './test-sets'
import { MAX_TEST_SETS, MAX_TEST_COMMANDS, SAME_NAME_TEXT, cleanTestSets, testSetsRefusal } from './settings'
import { LIVE_VIEW_KEYS, type KeyHint } from './panel'
import { CURSOR_MARK, TABLE_GAP, TABLE_INDENT } from './def-table'
import { textWidth, padWidth, cutTitle } from './width'
import { plural } from './text'

/** What the page reads: the board's sets and each project's (the published view has both). */
export type TestSetsSource = { test_sets?: readonly TestSet[]; projects?: Record<string, { test_sets?: readonly TestSet[] } | undefined> }

/** One line of the table: the set's place ('' = the board, else the project's name and its number in that list) and its cells. */
export type TestSetRow = { scope: string; index: number; name: string; when: string; commands: string }

/** The board's sets, or one project's, with their lines. */
export type TestSetGroup = { scope: string; title: string; sets: TestSet[]; rows: TestSetRow[] }

/** What the WHEN cell says for a set that always runs. */
export const ALWAYS_WHEN = 'always'

/** A set's WHEN cell: its patterns joined with ", ", or "always". */
export const whenText = (s: Pick<TestSet, 'when'>): string => (s.when?.length ? s.when.join(', ') : ALWAYS_WHEN)

/** A set's COMMANDS cell: its commands joined with " ; ". */
export const commandsText = (s: Pick<TestSet, 'commands'>): string => s.commands.join(' ; ') || 'no commands'

/** The board's sets first (group ''), then each project's, by name; a project with none still has its group, to add one. */
export function testSetGroups(v: TestSetsSource): TestSetGroup[] {
  const make = (scope: string, title: string, list: readonly TestSet[] | undefined): TestSetGroup => {
    const sets = [...(list ?? [])]
    return { scope, title, sets, rows: sets.map((s, index) => ({ scope, index, name: s.name, when: whenText(s), commands: commandsText(s) })) }
  }
  return [make('', 'Board', v.test_sets), ...Object.keys(v.projects ?? {}).sort().map(p => make(p, `Project ${p}`, v.projects?.[p]?.test_sets))]
}

/** "3 test sets" / "no test sets" for all the groups. */
export const testSetsCountText = (groups: readonly TestSetGroup[]): string => {
  const n = groups.reduce((t, g) => t + g.sets.length, 0)
  return n ? plural(n, 'test set') : 'no test sets'
}

export const TEST_SETS_TITLE = 'Test sets'
export const TEST_SETS_ABOUT = 'A set runs before merging when the task changed a file its WHEN lists (always: no WHEN). A project\'s own sets replace the board\'s.'
export const NO_TEST_SETS_TEXT = 'no test sets'
export const NEW_TEST_SET_TEXT = '+ New test set'
export const RAW_TEST_SETS_TEXT = 'Edit as JSON'

/** The three parts of a set the page edits, with the words that say what each takes. */
export type TestSetField = 'name' | 'when' | 'commands'
export const TEST_SET_FIELDS: readonly TestSetField[] = ['name', 'when', 'commands']
export const TEST_SET_FIELD_LABEL: Record<TestSetField, string> = { name: 'Name', when: 'When', commands: 'Commands' }
export const TEST_SET_FIELD_HELP: Record<TestSetField, string> = {
  name: 'a short name for the set',
  when: 'file patterns like a task\'s files, comma-separated: a folder ("site/"), a file ("README.md") or a glob ("src/**/*.ts"); empty: always',
  commands: `shell commands, one per line or comma-separated, up to ${MAX_TEST_COMMANDS}`,
}

/** What each column's head says. */
export const TEST_SETS_HEADS = { name: 'NAME', when: 'WHEN', commands: 'COMMANDS' } as const
type Col = keyof typeof TEST_SETS_HEADS
const COLS: readonly Col[] = ['name', 'when', 'commands']

/** The fewest columns of commands a line keeps before NAME and WHEN are cut. */
const MIN_COMMANDS = 12
const MAX_NAME = 20
const MAX_WHEN = 26

/** How wide each column is on a page `width` columns wide: as wide as its head or widest cell (NAME and WHEN at most
 *  MAX_NAME and MAX_WHEN), COMMANDS what is left; NAME and WHEN are cut when too little is left for the commands. */
export type TestSetsLayout = Record<Col, number>
export function testSetsLayout(rows: readonly TestSetRow[], width: number): TestSetsLayout {
  const widest = (c: Col) => Math.max(textWidth(TEST_SETS_HEADS[c]), ...rows.map(r => textWidth(r[c])))
  let name = Math.min(widest('name'), MAX_NAME)
  let when = Math.min(widest('when'), MAX_WHEN)
  const room = width - TABLE_INDENT
  const left = () => room - name - when - 2 * TABLE_GAP
  while (left() < MIN_COMMANDS && (name > 6 || when > 6)) {
    if (when >= name && when > 6) when--
    else name--
  }
  return { name, when, commands: Math.max(2, left()) }
}

/** One cell as drawn: its column and its text (padded to the column and the gap; the last one cut, not padded). */
export type TestSetCell = { col: Col; text: string }

/** The cells of `row` (or of the head line, 'head') in `layout`, without the cursor room. */
export function testSetCells(layout: TestSetsLayout, row: TestSetRow | 'head'): TestSetCell[] {
  return COLS.map((c, i) => {
    const text = row === 'head' ? TEST_SETS_HEADS[c] : row[c]
    const cut = cutTitle(text, layout[c])
    return { col: c, text: i === COLS.length - 1 ? cut : padWidth(cut, layout[c] + TABLE_GAP) }
  })
}

/** A whole line as text, the cursor mark or its room first (tests and the plain pictures). */
export const testSetLineText = (layout: TestSetsLayout, row: TestSetRow | 'head', cursor = false): string => (cursor ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)) + testSetCells(layout, row).map(c => c.text).join('')

/** The color of a cell: the name bold in the accent color, the rest plain; "always" and "no commands" dim. */
export function testSetCellTone(row: TestSetRow, col: Col): { color: string; bold?: boolean } {
  if (col === 'name') return { color: 'claude', bold: true }
  return { color: row[col] === ALWAYS_WHEN || row[col] === 'no commands' ? 'subtle' : 'text' }
}

/** A line's id on the OpenCode page and its Button key on the Claude page: "testset:site:0" (the board's: "testset::0"). */
export const testSetId = (scope: string, index: number): string => `testset:${scope}:${index}`
/** The "+ New test set" line of a group. */
export const newTestSetId = (scope: string): string => `testset-new:${scope}`
/** What an id of either kind names: its scope, and the set's number (-1 for a "+ New test set" line); null for any other id. */
export function parseTestSetId(id: string): { scope: string; index: number } | null {
  const m = /^testset(-new)?:([^:]*)(?::(\d+))?$/.exec(id)
  if (!m) return null
  return m[1] ? { scope: m[2]!, index: -1 } : m[3] !== undefined ? { scope: m[2]!, index: Number(m[3]) } : null
}
/** The scope of the group a line belongs to: a set line, "+ New test set" or "Edit as JSON" ("testset-raw:web"); null for any other id (the board's lines give ''). */
export function testSetCursorScope(id: string): string | null {
  const m = /^testset(?:-new|-raw)?:([^:]*)/.exec(id)
  return m ? m[1]! : null
}
/** Every line the cursor goes over, group by group: each set, then the group's "+ New test set". */
export const testSetIds = (groups: readonly TestSetGroup[]): string[] => groups.flatMap(g => [...g.rows.map(r => testSetId(r.scope, r.index)), newTestSetId(g.scope)])

/** The keys at the bottom of the page. */
export const testSetsKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'edit' },
  { key: 'n', word: 'new set' },
  { key: 'x', word: 'delete' },
  { key: 'r', word: 'as JSON' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** Typed patterns as a list: comma-separated; "always" or "none" alone, or nothing, is no pattern (the set always runs). */
export function parseWhen(text: string): string[] {
  const t = text.trim()
  if (!t || /^(always|none)$/i.test(t)) return []
  return t.split(',').map(x => x.trim()).filter(Boolean)
}

/**
 * Typed commands as a list: one per line, else comma-separated; a JSON list of text (["a, b", "c"]) keeps a comma in a
 * command (commandsEditText writes that form back when a command has a comma).
 */
export function parseCommands(text: string): string[] {
  const t = text.trim()
  if (t.startsWith('[')) {
    try {
      const a: unknown = JSON.parse(t)
      if (Array.isArray(a) && a.every(x => typeof x === 'string')) return a.map(x => x.trim()).filter(Boolean)
    } catch {}
  }
  return (/\r?\n/.test(t) ? t.split(/\r?\n/) : t.split(',')).map(x => x.trim()).filter(Boolean)
}

/** A set's patterns as an edit box shows them ("site/, docs/"; empty for always). */
export const whenEditText = (s: Pick<TestSet, 'when'>): string => (s.when ?? []).join(', ')

/** A set's commands as an edit box shows them: comma-separated, or as a JSON list when a command has a comma in it. */
export const commandsEditText = (s: Pick<TestSet, 'commands'>): string => (s.commands.some(c => c.includes(',') || c.trim().startsWith('[')) ? JSON.stringify(s.commands) : s.commands.join(', '))

/** The value a field starts with in its edit box. */
export const fieldEditText = (s: TestSet, f: TestSetField): string => (f === 'name' ? s.name : f === 'when' ? whenEditText(s) : commandsEditText(s))

/** Why `value` can't be the set's `field`, in plain words; '' when it can. */
export function testSetFieldRefusal(field: TestSetField, value: string): string {
  if (field === 'name') return value.trim() ? '' : 'a test set needs a name'
  if (field === 'when') return ''
  const n = parseCommands(value).length
  if (!n) return 'a test set needs at least one command'
  return n > MAX_TEST_COMMANDS ? `a test set holds up to ${MAX_TEST_COMMANDS} commands (got ${n})` : ''
}

/** Why one more set can't be added to `sets`; '' when it can. */
export const addTestSetRefusal = (sets: readonly TestSet[]): string => (sets.length >= MAX_TEST_SETS ? `up to ${MAX_TEST_SETS} test sets are kept (there are ${sets.length} already): delete one first` : '')

export { SAME_NAME_TEXT }

/** What a page asks of the sets: add one, change one part of one (its number from 0), or delete one. `was` is the name of the set the
 *  owner opened: when the set at that number has another name now, the edit is refused. */
export type TestSetEdit =
  | { op: 'add'; name: string; when: string; commands: string }
  | { op: 'name' | 'when' | 'commands'; index: number; value: string; was?: string }
  | { op: 'delete'; index: number; was?: string }

/** The sets after an edit, with what it did in words; or why the edit is refused (the sets stay as they were). */
export type TestSetsResult = { ok: true; sets: TestSet[]; said: string } | { ok: false; message: string; field?: TestSetField }

/**
 * The sets after edit `e`, tidied as the settings tool tidies them (cleanTestSets); a value the tool would refuse or
 * cut is refused here, with the reason: no name, no command, more than MAX_TEST_COMMANDS commands, more than
 * MAX_TEST_SETS sets, a set that isn't there.
 */
export function editTestSets(sets: readonly TestSet[], e: TestSetEdit): TestSetsResult {
  const no = (message: string, field?: TestSetField): TestSetsResult => ({ ok: false, message, ...(field ? { field } : {}) })
  const list: TestSet[] = sets.map(s => ({ ...s, ...(s.when ? { when: [...s.when] } : {}), commands: [...s.commands] }))
  if (e.op === 'add') {
    const full = addTestSetRefusal(list)
    if (full) return no(full)
    for (const f of ['name', 'commands'] as const) {
      const bad = testSetFieldRefusal(f, e[f])
      if (bad) return no(bad, f)
    }
    if (list.some(s => s.name.trim() === e.name.trim())) return no(SAME_NAME_TEXT, 'name')
    const when = parseWhen(e.when)
    return done(no, [...list, { name: e.name.trim(), ...(when.length ? { when } : {}), commands: parseCommands(e.commands) }], `added test set ${e.name.trim()}`)
  }
  const at = list[e.index]
  if (!at) return no(`there is no test set ${e.index + 1}`)
  if (e.was !== undefined && at.name !== e.was) return no(`test set ${e.index + 1} changed meanwhile`)
  if (e.op === 'delete') return done(no, list.filter((_, i) => i !== e.index), `deleted test set ${at.name}`)
  const bad = testSetFieldRefusal(e.op, e.value)
  if (bad) return no(bad, e.op)
  if (e.op === 'name' && list.some((s, i) => i !== e.index && s.name.trim() === e.value.trim())) return no(SAME_NAME_TEXT, 'name')
  if (e.op === 'name') at.name = e.value.trim()
  else if (e.op === 'when') {
    const when = parseWhen(e.value)
    if (when.length) at.when = when
    else delete at.when
  } else at.commands = parseCommands(e.value)
  return done(no, list, `test set ${at.name}: ${e.op} changed`)
}

function done(no: (m: string, f?: TestSetField) => TestSetsResult, list: TestSet[], said: string): TestSetsResult {
  const refusal = testSetsRefusal(list)
  if (refusal) return no(refusal.replace(/^Nothing changed: /, ''))
  const { sets, cut } = cleanTestSets(list)
  const empty = list.filter(s => !s.commands.some(c => c.trim())).map(s => s.name.trim())
  const dropped = empty.length ? ` (${empty.map(n => `set ${n} had no commands and was removed`).join('; ')})` : ''
  return { ok: true, sets, said: `${said}${dropped}${cut}` }
}

/** The sets after the "Edit as JSON" box's text `text` replaces all the sets of a scope (tidied as the settings tool tidies
 *  them: a longer list is cut, and `said` says so); or why the text is refused (the sets stay as they were). */
export function replaceTestSets(text: string): TestSetsResult {
  const r = parseTestSetsRaw(text)
  return r.ok ? done((message, field) => ({ ok: false, message, ...(field ? { field } : {}) }), r.sets, 'test sets changed') : { ok: false, message: r.message }
}

/** The sets of the board (scope ''), or of the project `scope`, in `v`. */
export const setsOfScope = (v: TestSetsSource, scope: string): TestSet[] => [...((scope ? v.projects?.[scope]?.test_sets : v.test_sets) ?? [])]

/** The settings input that saves `sets` for the board (scope ''), or for the project `scope`. */
export const testSetsInput = (scope: string, sets: readonly TestSet[]): { test_sets: TestSet[]; project?: string } => (scope ? { project: scope, test_sets: [...sets] } : { test_sets: [...sets] })

/** The sets as the "Edit as JSON" box starts: their JSON, or empty for none. */
export const testSetsRawText = (sets: readonly TestSet[]): string => (sets.length ? JSON.stringify(sets) : '')

/** Typed JSON (or "none") as sets, or why it is not usable. Empty is none. */
export function parseTestSetsRaw(text: string): { ok: true; sets: TestSet[] } | { ok: false; message: string } {
  const t = text.trim()
  if (!t || t.toLowerCase() === 'none') return { ok: true, sets: [] }
  try {
    const a: unknown = JSON.parse(t)
    if (isTestSets(a)) return { ok: true, sets: a }
    return { ok: false, message: testSetsRefusal(a).replace(/^Nothing changed: /, '') }
  } catch {
    return { ok: false, message: 'test sets must be none or a JSON list like [{"name": "site", "when": ["site/"], "commands": ["sh src/tests/build-site.sh"]}]' }
  }
}

/** What a delete asks first. */
export const deleteTestSetAsk = (scope: string, s: Pick<TestSet, 'name'>): string => `Delete test set ${s.name}${scope ? ` of project ${scope}` : ''}?`
