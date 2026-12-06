// The Test sets page of the panel's Settings view (T-1361): what it keeps while it is open (testSetsView) and how an edit
// is saved. The rows, the checks and the refusal words are in core/test-sets-page.ts; a save goes through ownerSettings,
// so the board's sets and a project's sets are limited and tidied as the settings tool does it.
import { type TestSetEdit, type TestSetField, TEST_SET_FIELDS, editTestSets, fieldEditText, replaceTestSets, setsOfScope, testSetsInput, testSetsRawText, type TestSetsSource, type TestSetsResult } from '../core/test-sets-page'
import type { TestSet } from '../core/test-sets'
import { load } from './store'
import { ownerSettings } from './settings-save'
import type { Host } from '../host'

/** What the Test sets page shows: whether it is open at all (`list`), the set whose page is open (`open`: its scope, '' = the
 *  board, and its number from 0), the three boxes of that page as typed (`draft`), the delete question, the new set's page
 *  (`adding`: its scope; its boxes are `draft` too), the "Edit as JSON" box, and the refusal under a box (`errorField`,
 *  '' = under the page's buttons). */
export const testSetsView = {
  list: false,
  open: null as { scope: string; index: number; was: string } | null,
  draft: { name: '', when: '', commands: '' } as Record<TestSetField, string>,
  adding: null as { scope: string } | null,
  raw: null as { scope: string; value: string } | null,
  confirmDelete: false,
  error: '',
  errorField: '' as TestSetField | '',
}

/** Closes everything on the page: the set's page, the new set's page, the JSON box and the delete question. */
export function clearTestSetsBoxes() {
  testSetsView.open = null
  testSetsView.draft = { name: '', when: '', commands: '' }
  testSetsView.adding = null
  testSetsView.raw = null
  testSetsView.confirmDelete = false
  testSetsView.error = ''
  testSetsView.errorField = ''
}

/** Closes the Test sets page and everything on it. */
export function resetTestSetsView() {
  testSetsView.list = false
  clearTestSetsBoxes()
}

/** What a save answered: the sets now saved and what it did in words, or the refusal (and the box it is for). */
export type TestSetsSaved = { ok: true; text: string; sets: TestSet[] } | { ok: false; message: string; field?: TestSetField }

/** Saves the sets in `result` as the sets of `scope`; the refusal of an edit, or of the settings tool, comes back as it is. */
async function saveSets(host: Host, scope: string, result: TestSetsResult): Promise<TestSetsSaved> {
  if (!result.ok) return { ok: false, message: result.message, ...(result.field ? { field: result.field } : {}) }
  const text = await ownerSettings(host, testSetsInput(scope, result.sets), 'from the board')
  return /^Nothing changed/.test(text) ? { ok: false, message: text.replace(/^Nothing changed: /, '') } : { ok: true, text: `${result.said}: ${text}`, sets: result.sets }
}

/** The sets of `scope` as the board file has them now ('' = the board's); a project that is gone gives a refusal. */
async function setsNow(host: Host, scope: string): Promise<{ ok: true; sets: TestSet[] } | { ok: false; message: string }> {
  const b = (await load(host)) as TestSetsSource
  if (scope && !b.projects?.[scope]) return { ok: false, message: `project ${scope} is not on this board any more` }
  return { ok: true, sets: setsOfScope(b, scope) }
}

/** Applies `edit` (add a set, change one part of one, delete one) to the sets of `scope` and saves them. */
export async function saveTestSetsEdit(host: Host, scope: string, edit: TestSetEdit): Promise<TestSetsSaved> {
  const now = await setsNow(host, scope)
  if (!now.ok) return now
  return saveSets(host, scope, editTestSets(now.sets, edit))
}

/** Replaces all the sets of `scope` with the JSON in `text` ("none" or empty: no sets) and saves them. */
export async function saveTestSetsRaw(host: Host, scope: string, text: string): Promise<TestSetsSaved> {
  const now = await setsNow(host, scope)
  if (!now.ok) return now
  return saveSets(host, scope, replaceTestSets(text))
}

// ---------------- what the terminal's and VS Code's pages do (OpenCode asks through dialogs and sends commands) ----------------

/** Shows a refusal under its box ('' field: under the page's buttons) and redraws. */
function refuse(host: Host, message: string, field?: TestSetField): '' {
  testSetsView.error = message
  testSetsView.errorField = field ?? ''
  host.ui.refresh()
  return ''
}

/** Opens set number `index` of `scope` (its three boxes filled from it). */
export function openTestSet(host: Host, scope: string, set: TestSet, index: number) {
  clearTestSetsBoxes()
  testSetsView.open = { scope, index, was: set.name }
  testSetsView.draft = Object.fromEntries(TEST_SET_FIELDS.map(f => [f, fieldEditText(set, f)])) as Record<TestSetField, string>
  host.ui.refresh()
}

/** Opens the page of a new set for `scope`, its boxes empty. */
export function startNewTestSet(host: Host, scope: string) {
  clearTestSetsBoxes()
  testSetsView.adding = { scope }
  host.ui.refresh()
}

/** Opens the "Edit as JSON" box of `scope`, filled with its sets. */
export async function startRawTestSets(host: Host, scope: string) {
  const now = await setsNow(host, scope)
  clearTestSetsBoxes()
  testSetsView.raw = { scope, value: now.ok ? testSetsRawText(now.sets) : '' }
  host.ui.refresh()
}

/** Leaves the open set, new set or JSON box (the table stays). */
export function closeTestSetPage(host: Host) {
  clearTestSetsBoxes()
  host.ui.refresh()
}

/** Save on the set's page: a new set is added; for an open one each box that changed is applied (name, when, commands) and the
 *  result saved once. A refused value stays on the page under its box and saves nothing. Answers the words to show ('' when refused). */
export async function saveTestSetPage(host: Host): Promise<string> {
  const v = testSetsView
  const scope = v.adding?.scope ?? v.open?.scope
  if (scope === undefined) return ''
  const now = await setsNow(host, scope)
  if (!now.ok) return refuse(host, now.message)
  let result: TestSetsResult
  if (v.adding) result = editTestSets(now.sets, { op: 'add', ...v.draft })
  else {
    const at = now.sets[v.open!.index]
    if (!at) return refuse(host, `there is no test set ${v.open!.index + 1}`)
    if (at.name !== v.open!.was) return refuse(host, `test set ${v.open!.index + 1} changed meanwhile`)
    let sets = now.sets
    result = { ok: true, sets, said: `test set ${at.name}: nothing changed` }
    for (const f of TEST_SET_FIELDS) {
      if (v.draft[f] === fieldEditText(at, f)) continue
      result = editTestSets(sets, { op: f, index: v.open!.index, value: v.draft[f] })
      if (!result.ok) break
      sets = result.sets
    }
  }
  const saved = await saveSets(host, scope, result)
  if (!saved.ok) return refuse(host, saved.message, saved.field)
  clearTestSetsBoxes()
  host.ui.refresh()
  return saved.text
}

/** Yes on the delete question: deletes the open set. */
export async function deleteOpenTestSet(host: Host): Promise<string> {
  const o = testSetsView.open
  if (!o) return ''
  const saved = await saveTestSetsEdit(host, o.scope, { op: 'delete', index: o.index, was: o.was })
  if (!saved.ok) return refuse(host, saved.message)
  clearTestSetsBoxes()
  host.ui.refresh()
  return saved.text
}

/** Enter on the JSON box: replaces the sets of its scope with what was typed. */
export async function saveRawTestSets(host: Host): Promise<string> {
  const r = testSetsView.raw
  if (!r) return ''
  const saved = await saveTestSetsRaw(host, r.scope, r.value)
  if (!saved.ok) return refuse(host, saved.message)
  clearTestSetsBoxes()
  host.ui.refresh()
  return saved.text
}
