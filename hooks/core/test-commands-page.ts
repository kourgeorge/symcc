// The Test commands page (T-1391), the same in every client (the terminal, VS Code's side panel, OpenCode): one numbered line
// per command, the board's commands first and then each project's own under its name (a project's commands replace the
// board's), and the edits the page makes (add a command, change one, delete one, or replace the whole list). The clients
// draw the lines and ask for the values; what a value may be, and the refusal text when it may not, are here, with the limit
// of the settings tool (MAX_TEST_COMMANDS), so the three pages stay alike:
//     #   COMMAND
//   ❯ 1.  npm test
//     2.  npm run lint
import { MAX_TEST_COMMANDS, parseSettingValue } from './settings'
import { LIVE_VIEW_KEYS, type KeyHint } from './panel'
import { CURSOR_MARK, TABLE_GAP, TABLE_INDENT } from './def-table'
import { textWidth, padWidth, cutTitle } from './width'
import { plural, squash } from './text'

/** What the page reads: the board's commands and each project's (the published view has both). */
export type TestCommandsSource = { test_commands?: readonly string[]; projects?: Record<string, { test_commands?: readonly string[] } | undefined> }

/** One line of the table: the command's place ('' = the board, else the project's name and its number in that list from 0), its number as shown and its text. */
export type TestCommandRow = { scope: string; index: number; number: string; command: string }

/** The board's commands, or one project's, with their lines. */
export type TestCommandGroup = { scope: string; title: string; commands: string[]; rows: TestCommandRow[] }


/** The commands of the board (scope ''), or of the project `scope`, in `v`. */
export const commandsOfScope = (v: TestCommandsSource, scope: string): string[] => [...((scope ? v.projects?.[scope]?.test_commands : v.test_commands) ?? [])]

/** The board's commands first (group ''), then each project's, by name; a project with none still has its group, to add one. */
export function testCommandGroups(v: TestCommandsSource): TestCommandGroup[] {
  const make = (scope: string, title: string): TestCommandGroup => {
    const commands = commandsOfScope(v, scope)
    return { scope, title, commands, rows: commands.map((c, index) => ({ scope, index, number: `${index + 1}.`, command: squash(c) })) }
  }
  return [make('', 'Board'), ...Object.keys(v.projects ?? {}).sort().map(p => make(p, `Project ${p}`))]
}

/** "3 test commands" / "no test commands" for all the groups. */
export const testCommandsCountText = (groups: readonly TestCommandGroup[]): string => {
  const n = groups.reduce((t, g) => t + g.commands.length, 0)
  return n ? plural(n, 'test command') : 'no test commands'
}

export const TEST_COMMANDS_TITLE = 'Test commands'
export const TEST_COMMANDS_ABOUT = "Every command must pass before a change merges, and they run in order. Test sets add more commands for the files a change touches. A project's own commands replace the board's."
export const NO_TEST_COMMANDS_TEXT = 'no test commands'
export const NEW_TEST_COMMAND_TEXT = '+ New command'
export const RAW_TEST_COMMANDS_TEXT = 'Edit as list'
export const TEST_COMMAND_LABEL = 'Command'
export const TEST_COMMAND_HELP = 'one shell command, run as one line from the task\'s folder, like: cd web && npm test'
export const RAW_TEST_COMMANDS_HELP = `the whole list as JSON, like ["npm test", "npm run lint"] (up to ${MAX_TEST_COMMANDS}); one line is one command; none or empty clears them`

/** What each column's head says. */
export const TEST_COMMANDS_HEADS = { number: '#', command: 'COMMAND' } as const
type Col = keyof typeof TEST_COMMANDS_HEADS
const COLS: readonly Col[] = ['number', 'command']

/** How wide each column is on a page `width` columns wide: the number as wide as its head or widest number, the command what is left. */
export type TestCommandsLayout = Record<Col, number>
export function testCommandsLayout(rows: readonly TestCommandRow[], width: number): TestCommandsLayout {
  const number = Math.max(textWidth(TEST_COMMANDS_HEADS.number), ...rows.map(r => textWidth(r.number)))
  return { number, command: Math.max(2, width - TABLE_INDENT - number - TABLE_GAP) }
}

/** One cell as drawn: its column and its text (the number padded to its column and the gap; the command cut with "…" to fit). */
export type TestCommandCell = { col: Col; text: string }

/** The cells of `row` (or of the head line, 'head') in `layout`, without the cursor room. */
export function testCommandCells(layout: TestCommandsLayout, row: TestCommandRow | 'head'): TestCommandCell[] {
  return COLS.map(c => {
    const text = row === 'head' ? TEST_COMMANDS_HEADS[c] : c === 'number' ? row.number : row.command
    return { col: c, text: c === 'number' ? padWidth(text, layout.number + TABLE_GAP) : cutTitle(text, layout.command) }
  })
}

/** A whole line as text, the cursor mark or its room first (tests and the plain pictures). */
export const testCommandLineText = (layout: TestCommandsLayout, row: TestCommandRow | 'head', cursor = false): string => (cursor ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)) + testCommandCells(layout, row).map(c => c.text).join('')

/** The color of a cell: the number dim, the command plain. */
export const testCommandCellTone = (col: Col): { color: string; bold?: boolean } => ({ color: col === 'number' ? 'inactive' : 'text' })

/** A command in full, for the line under the table that shows the focused one: "2. npm run lint". */
export const testCommandFullText = (row: Pick<TestCommandRow, 'number' | 'command'>): string => `${row.number} ${row.command}`

/** A line's id on the OpenCode page and its Button key on the Claude page: "testcmd:web:0" (the board's: "testcmd::0"). */
export const testCommandId = (scope: string, index: number): string => `testcmd:${scope}:${index}`
/** The "+ New command" line of a group. */
export const newTestCommandId = (scope: string): string => `testcmd-new:${scope}`
/** What an id of either kind names: its scope, and the command's number from 0 (-1 for a "+ New command" line); null for any other id. */
export function parseTestCommandId(id: string): { scope: string; index: number } | null {
  const m = /^testcmd(-new)?:([^:]*)(?::(\d+))?$/.exec(id)
  if (!m) return null
  return m[1] ? { scope: m[2]!, index: -1 } : m[3] !== undefined ? { scope: m[2]!, index: Number(m[3]) } : null
}
/** The scope of the group a line belongs to: a command line, "+ New command" or "Edit as list" ("testcmd-raw:web"); null for any other id (the board's lines give ''). */
export function testCommandCursorScope(id: string): string | null {
  const m = /^testcmd(?:-new|-raw)?:([^:]*)/.exec(id)
  return m ? m[1]! : null
}

/** The keys at the bottom of the page. */
export const testCommandsKeys = (): KeyHint[] => [
  { key: 'Enter', word: 'edit' },
  { key: 'n', word: 'new command' },
  { key: 'x', word: 'delete' },
  { key: 'r', word: 'as list' },
  { key: '↑↓', word: 'move' },
  { key: LIVE_VIEW_KEYS, word: 'views' },
  { key: 'b', word: 'back' },
]

/** The refusal for an empty command. */
export const EMPTY_TEST_COMMAND_TEXT = 'a test command can\'t be empty'
/** The refusal for a command typed over several lines. */
export const ONE_LINE_TEST_COMMAND_TEXT = 'a test command is one line: use + New command for the next one'

/** Why more than MAX_TEST_COMMANDS commands are refused (`n` = how many were given). */
export const tooManyTestCommandsText = (n: number): string => `up to ${MAX_TEST_COMMANDS} test commands are kept (got ${n})`

/** Why one more command can't be added to `commands`; '' when it can. */
export const addTestCommandRefusal = (commands: readonly string[]): string => (commands.length >= MAX_TEST_COMMANDS ? `up to ${MAX_TEST_COMMANDS} test commands are kept (there are ${commands.length} already): delete one first` : '')

/** Why `value` can't be a command, in plain words; '' when it can. */
export function testCommandRefusal(value: string): string {
  const t = value.trim()
  if (!t) return EMPTY_TEST_COMMAND_TEXT
  return /\r?\n/.test(t) ? ONE_LINE_TEST_COMMAND_TEXT : ''
}

/** What a page asks of the commands: add one, change one (its number from 0), or delete one. `was` is the command the owner opened:
 *  when the command at that number is a different one now, the edit is refused. */
export type TestCommandEdit = { op: 'add'; command: string } | { op: 'change'; index: number; command: string; was?: string } | { op: 'delete'; index: number; was?: string }

/** The commands after an edit, with what it did in words; or why the edit is refused (the commands stay as they were). */
export type TestCommandsResult = { ok: true; commands: string[]; said: string } | { ok: false; message: string }

/** The commands after edit `e`; a value the settings tool would refuse or cut is refused here, with the reason: an empty command, a 6th one, one that isn't there. */
export function editTestCommands(commands: readonly string[], e: TestCommandEdit): TestCommandsResult {
  const no = (message: string): TestCommandsResult => ({ ok: false, message })
  const list = [...commands]
  if (e.op === 'add') {
    const full = addTestCommandRefusal(list)
    if (full) return no(full)
    const bad = testCommandRefusal(e.command)
    if (bad) return no(bad)
    return { ok: true, commands: [...list, e.command.trim()], said: `added test command ${list.length + 1}` }
  }
  if (list[e.index] === undefined) return no(`there is no test command ${e.index + 1}`)
  if (e.was !== undefined && list[e.index] !== e.was) return no(`test command ${e.index + 1} changed meanwhile`)
  if (e.op === 'delete') return { ok: true, commands: list.filter((_, i) => i !== e.index), said: `deleted test command ${e.index + 1}` }
  const bad = testCommandRefusal(e.command)
  if (bad) return no(bad)
  list[e.index] = e.command.trim()
  return { ok: true, commands: list, said: `test command ${e.index + 1} changed` }
}

/** The commands as the "Edit as list" box starts: their JSON list, or empty for none. */
export const testCommandsRawText = (commands: readonly string[]): string => (commands.length ? JSON.stringify(commands) : '')

/** The commands after the "Edit as list" box's text replaces all the commands of a scope (read as /symcc-settings test_commands reads it:
 *  a JSON list, one line as one command, none or empty for none); or why the text is refused (the commands stay as they were). */
export function replaceTestCommands(text: string): TestCommandsResult {
  const r = parseSettingValue('test_commands', text)
  if (!r.ok) return { ok: false, message: r.message }
  const commands = (r.input.test_commands as string[]).map(c => c.trim()).filter(Boolean)
  for (const [i, c] of commands.entries()) {
    const bad = testCommandRefusal(c)
    if (bad) return { ok: false, message: `test command ${i + 1}: ${bad}` }
  }
  if (commands.length > MAX_TEST_COMMANDS) return { ok: false, message: tooManyTestCommandsText(commands.length) }
  return { ok: true, commands, said: 'test commands changed' }
}

/** The settings input that saves `commands` for the board (scope ''), or for the project `scope`. */
export const testCommandsInput = (scope: string, commands: readonly string[]): { test_commands: string[]; project?: string } => (scope ? { project: scope, test_commands: [...commands] } : { test_commands: [...commands] })

/** What a delete asks first. */
export const deleteTestCommandAsk = (scope: string, index: number, command: string): string => `Delete test command ${index + 1}${scope ? ` of project ${scope}` : ''}: ${cutTitle(squash(command), 40)}?`

/** The Test commands row in VS Code (where nothing is cut with "…"): "none", the one command whole, or "3 commands"; each project's own after it ("client: pytest"). */
export function testCommandsRowFull(v: TestCommandsSource): string {
  const one = (list: readonly string[]): string => {
    const cmds = list.map(squash).filter(Boolean)
    return !cmds.length ? 'none' : cmds.length === 1 ? cmds[0]! : `${cmds.length} commands`
  }
  const projects = Object.entries(v.projects ?? {}).filter(([, x]) => x?.test_commands?.length).map(([p, x]) => `${p}: ${one(x!.test_commands!)}`)
  return projects.length ? [...((v.test_commands ?? []).length ? [one(v.test_commands ?? [])] : []), ...projects].join(' · ') : one(v.test_commands ?? [])
}
