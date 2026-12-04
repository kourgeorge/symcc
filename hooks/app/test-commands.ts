// The Test commands page of the panel's Settings view (T-1391): what it keeps while it is open (testCommandsView) and how an edit
// is saved. The rows, the checks and the refusal words are in core/test-commands-page.ts; a save goes through ownerSettings
// (the same path as /symcc-settings test_commands ...), so the board's commands and a project's commands are limited and tidied
// as the settings tool does it.
import { type TestCommandEdit, type TestCommandsResult, type TestCommandsSource, editTestCommands, replaceTestCommands, commandsOfScope, testCommandsInput, testCommandsRawText } from '../core/test-commands-page'
import { load } from './store'
import { ownerSettings } from './tools'
import type { Host } from '../host'

/** What the Test commands page shows: whether it is open at all (`list`), the command whose page is open (`open`: its scope, '' =
 *  the board, and its number from 0), the box of that page as typed (`draft`), the delete question, the new command's page
 *  (`adding`: its scope; its box is `draft` too), the "Edit as list" box, and the refusal under a box. */
export const testCommandsView = {
  list: false,
  open: null as { scope: string; index: number; was: string } | null,
  draft: '',
  adding: null as { scope: string } | null,
  raw: null as { scope: string; value: string } | null,
  confirmDelete: false,
  error: '',
}

/** Closes everything on the page: the command's page, the new command's page, the list box and the delete question. */
export function clearTestCommandsBoxes() {
  testCommandsView.open = null
  testCommandsView.draft = ''
  testCommandsView.adding = null
  testCommandsView.raw = null
  testCommandsView.confirmDelete = false
  testCommandsView.error = ''
}

/** Closes the Test commands page and everything on it. */
export function resetTestCommandsView() {
  testCommandsView.list = false
  clearTestCommandsBoxes()
}

/** What a save answered: the commands now saved and what it did in words, or the refusal. */
export type TestCommandsSaved = { ok: true; text: string; commands: string[] } | { ok: false; message: string }

/** Saves the commands in `result` as the commands of `scope`; the refusal of an edit, or of the settings tool, comes back as it is. */
async function saveCommands(host: Host, scope: string, result: TestCommandsResult): Promise<TestCommandsSaved> {
  if (!result.ok) return { ok: false, message: result.message }
  const text = await ownerSettings(host, testCommandsInput(scope, result.commands), 'from the board')
  return /^Nothing changed/.test(text) ? { ok: false, message: text.replace(/^Nothing changed: /, '') } : { ok: true, text: `${result.said}: ${text}`, commands: result.commands }
}

/** The commands of `scope` as the board file has them now ('' = the board's); a project that is gone gives a refusal. */
async function commandsNow(host: Host, scope: string): Promise<{ ok: true; commands: string[] } | { ok: false; message: string }> {
  const b = (await load(host)) as TestCommandsSource
  if (scope && !b.projects?.[scope]) return { ok: false, message: `project ${scope} is not on this board any more` }
  return { ok: true, commands: commandsOfScope(b, scope) }
}

/** Applies `edit` (add a command, change one, delete one) to the commands of `scope` and saves them. */
export async function saveTestCommandsEdit(host: Host, scope: string, edit: TestCommandEdit): Promise<TestCommandsSaved> {
  const now = await commandsNow(host, scope)
  if (!now.ok) return now
  return saveCommands(host, scope, editTestCommands(now.commands, edit))
}

/** Replaces all the commands of `scope` with the list in `text` ("none" or empty: no commands) and saves them. */
export async function saveTestCommandsRaw(host: Host, scope: string, text: string): Promise<TestCommandsSaved> {
  const now = await commandsNow(host, scope)
  if (!now.ok) return now
  return saveCommands(host, scope, replaceTestCommands(text))
}

// ---------------- what the terminal's and VS Code's pages do (OpenCode asks through dialogs and sends commands) ----------------

/** Shows a refusal under its box and redraws. */
function refuse(host: Host, message: string): '' {
  testCommandsView.error = message
  host.ui.refresh()
  return ''
}

/** Opens command number `index` of `scope` (its box filled with it). */
export function openTestCommand(host: Host, scope: string, command: string, index: number) {
  clearTestCommandsBoxes()
  testCommandsView.open = { scope, index, was: command }
  testCommandsView.draft = command
  host.ui.refresh()
}

/** Opens the page of a new command for `scope`, its box empty. */
export function startNewTestCommand(host: Host, scope: string) {
  clearTestCommandsBoxes()
  testCommandsView.adding = { scope }
  host.ui.refresh()
}

/** Opens the "Edit as list" box of `scope`, filled with its commands. */
export async function startRawTestCommands(host: Host, scope: string) {
  const now = await commandsNow(host, scope)
  clearTestCommandsBoxes()
  testCommandsView.raw = { scope, value: now.ok ? testCommandsRawText(now.commands) : '' }
  host.ui.refresh()
}

/** Leaves the open command, new command or list box (the table stays). */
export function closeTestCommandPage(host: Host) {
  clearTestCommandsBoxes()
  host.ui.refresh()
}

/** Save on the command's page: a new command is added, an open one changed, and the result saved. A refused value stays on the
 *  page under its box and saves nothing. Answers the words to show ('' when refused). */
export async function saveTestCommandPage(host: Host): Promise<string> {
  const v = testCommandsView
  const scope = v.adding?.scope ?? v.open?.scope
  if (scope === undefined) return ''
  const edit: TestCommandEdit = v.adding ? { op: 'add', command: v.draft } : { op: 'change', index: v.open!.index, command: v.draft, was: v.open!.was }
  const saved = await saveTestCommandsEdit(host, scope, edit)
  if (!saved.ok) return refuse(host, saved.message)
  clearTestCommandsBoxes()
  host.ui.refresh()
  return saved.text
}

/** Yes on the delete question: deletes the open command. */
export async function deleteOpenTestCommand(host: Host): Promise<string> {
  const o = testCommandsView.open
  if (!o) return ''
  const saved = await saveTestCommandsEdit(host, o.scope, { op: 'delete', index: o.index, was: o.was })
  if (!saved.ok) return refuse(host, saved.message)
  clearTestCommandsBoxes()
  host.ui.refresh()
  return saved.text
}

/** Enter on the list box: replaces the commands of its scope with what was typed. */
export async function saveRawTestCommands(host: Host): Promise<string> {
  const r = testCommandsView.raw
  if (!r) return ''
  const saved = await saveTestCommandsRaw(host, r.scope, r.value)
  if (!saved.ok) return refuse(host, saved.message)
  clearTestCommandsBoxes()
  host.ui.refresh()
  return saved.text
}
