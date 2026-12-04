// The Test sets page of the panel's Settings view on the terminal, desktop and mobile (T-1361; VS Code has its own, vscode-test-sets.tsx).
// Opened from Settings' Test sets row. A table, one line per set (core/test-sets-page.ts):
//     NAME   WHEN            COMMANDS
//   ❯ site   site/, docs/    sh tests/build-site.sh
//     + New test set
// the board's sets first, then each project's under its name. Enter opens a set's page: a box each for its name, when and
// commands, Save, Cancel (x) and Delete (d, asks first); a refused value shows under its box. On the table x on a set asks
// to delete it (its page opens with the question). "Edit as JSON" is the raw box.
import { S } from '../../app/state'
import { type $ } from '../panel'
import type { PaneParts } from './parts'
import { arrows, row } from './arrows'
import { claudeHost } from '../host'
import { simplePageHeader } from './page-header'
import { CURSOR_MARK, TABLE_INDENT } from '../../core/def-table'
import {
  type TestSetField, TEST_SET_FIELDS, TEST_SET_FIELD_LABEL, TEST_SET_FIELD_HELP, TEST_SETS_ABOUT, TEST_SETS_TITLE, NEW_TEST_SET_TEXT, RAW_TEST_SETS_TEXT, NO_TEST_SETS_TEXT,
  testSetGroups, testSetsCountText, testSetsLayout, testSetCells, testSetCellTone, testSetId, newTestSetId, testSetCursorScope, testSetsKeys, deleteTestSetAsk, type TestSetGroup,
} from '../../core/test-sets-page'
import { testSetsView, openTestSet, startNewTestSet, startRawTestSets, closeTestSetPage, saveTestSetPage, deleteOpenTestSet, saveRawTestSets, resetTestSetsView } from '../../app/test-sets'
import { testSetsPageVs } from './vscode-test-sets'

/** The keys under a set's page and the JSON box. */
const SET_PAGE_KEYS = [{ key: 'Tab', word: 'next box' }, { key: 'x', word: 'cancel' }, { key: 'b', word: 'back' }]

/** The Test sets page, whichever of its pages is open: the table, one set's page, a new set's page, or the JSON box. */
export function testSetsPage($: $, pane: PaneParts) {
  if (pane.vscode) return testSetsPageVs($, pane)
  const { Box, Text, Button, Input, act, C, header, footer, heading } = pane
  const host = claudeHost($)
  const v = testSetsView
  const redraw = () => $.ui.invalidate('ui.render')
  const say = (text: string) => void (text && $.ui.toast(S.N.toast(text)))
  const groups = testSetGroups(pane.v)
  const view = pane.v
  const back = () => (resetTestSetsView(), redraw())

  // ---------------- the JSON box ----------------
  if (v.raw) {
    const r = v.raw
    return (
      <Box flexDirection="column" gap={1}>
        {simplePageHeader(pane, { from: 'testsets', right: '', title: RAW_TEST_SETS_TEXT, subtitle: r.scope ? `Project ${r.scope}` : 'Board', buttons: [], onBack: () => closeTestSetPage(host), backKey: 'testset-back' })}
        <Box flexDirection="row" gap={1}>
          <Button key="testset-raw-save" label="Save" onPress={act(async () => say(await saveRawTestSets(host)))} />
          <Button key="testset-cancel" label="Cancel (x)" hotkey="x" onPress={() => closeTestSetPage(host)} />
        </Box>
        {v.error ? <Text key="testset-error" color={C('error')}>{v.error}</Text> : null}
        <Input key="testset-raw" value={r.value} rows={8} autoFocus placeholder={'[{"name": "site", "when": ["site/"], "commands": ["sh tests/build-site.sh"]}], or empty for none'} submitLabel="keep" onInput={value => void (r.value = value)} onSubmit={value => void (r.value = value)} />
        <Text color={C('inactive')}>the whole list as JSON; Save replaces this list, empty or none clears it</Text>
        {footer(SET_PAGE_KEYS, 'testset-keys')}
      </Box>
    )
  }

  // ---------------- one set's page, or a new set's ----------------
  const opened = v.open ? groups.find(g => g.scope === v.open!.scope)?.sets[v.open.index] : undefined
  if (v.adding || opened) {
    const scope = v.adding?.scope ?? v.open!.scope
    const title = v.adding ? NEW_TEST_SET_TEXT.replace(/^\+ /, '') : opened!.name
    const askDelete = !v.adding && v.confirmDelete
    const box = (f: TestSetField) => (
      <Box key={`testset-field-${f}`} flexDirection="column">
        {heading(TEST_SET_FIELD_LABEL[f])}
        <Input key={`testset-${f}`} value={v.draft[f]} rows={f === 'commands' ? 4 : undefined} autoFocus={f === 'name' && !askDelete ? true : undefined} placeholder={TEST_SET_FIELD_HELP[f]} submitLabel="keep" onInput={value => void (v.draft[f] = value)} onSubmit={value => void (v.draft[f] = value)} />
        {v.errorField === f && v.error ? <Text key={`testset-error-${f}`} color={C('error')}>{v.error}</Text> : null}
      </Box>
    )
    return (
      <Box flexDirection="column" gap={1}>
        {simplePageHeader(pane, { from: 'testsets', right: '', title, subtitle: scope ? `Project ${scope}` : 'Board', buttons: [], onBack: () => closeTestSetPage(host), backKey: 'testset-back' })}
        <Box flexDirection="row" gap={1}>
          <Button key="testset-save" label="Save" onPress={act(async () => say(await saveTestSetPage(host)))} />
          <Button key="testset-cancel" label="Cancel (x)" hotkey="x" onPress={() => closeTestSetPage(host)} />
          {v.adding || askDelete ? null : <Button key="testset-delete" label="Delete (d)" hotkey="d" onPress={() => ((v.confirmDelete = true), redraw())} />}
        </Box>
        {askDelete ? (
          <Box key="testset-delete-box" flexDirection="column" borderStyle="round" borderColor={C('warning')} paddingX={1}>
            <Text color={C('warning')}>{deleteTestSetAsk(scope, opened!)}</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="testset-delete-yes" label="Yes, delete (y)" hotkey="y" autoFocus onPress={act(async () => say(await deleteOpenTestSet(host)))} />
              <Button key="testset-delete-cancel" label="Cancel (x)" hotkey="x" onPress={() => ((v.confirmDelete = false), redraw())} />
            </Box>
          </Box>
        ) : null}
        {!v.errorField && v.error ? <Text key="testset-error" color={C('error')}>{v.error}</Text> : null}
        {TEST_SET_FIELDS.map(box)}
        {footer(SET_PAGE_KEYS, 'testset-keys')}
      </Box>
    )
  }

  // ---------------- the table ----------------
  const all = groups.flatMap(g => g.rows)
  const layout = testSetsLayout(all, pane.width)
  const keys = groups.flatMap(g => [...g.rows.map(r => testSetId(r.scope, r.index)), newTestSetId(g.scope)])
  // the ❯ follows the focus: on a set line only while it has the focus; on a button of this page that is not a line (Edit as JSON, Back) on none;
  // before the focus is known (or left over from another page) on the first line, where the page starts it
  const focused = arrows.focused ?? ''
  const cursor = keys.includes(focused) ? keys.indexOf(focused) : /^(testset-raw:|testsets-back$)/.test(focused) ? -1 : 0
  let n = 0
  const group = (g: TestSetGroup) => [
    <Text key={`testset-group-${g.scope}`} bold color={C('text')}>{g.title}</Text>,
    ...(g.rows.length ? [] : [<Text key={`testset-none-${g.scope}`} color={C('inactive')}>{`  ${NO_TEST_SETS_TEXT}`}</Text>]),
    ...g.rows.map(r => {
      const key = testSetId(r.scope, r.index)
      const mine = n++ === cursor
      return (
        <Button key={row(key)} plain label={`${r.name}: ${r.when}`} autoFocus={n === 1 ? true : undefined} onPress={() => openTestSet(host, r.scope, g.sets[r.index]!, r.index)}>
          <Text bold color={C('ide')}>{mine ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)}</Text>
          {testSetCells(layout, r).map(c => {
            const tone = testSetCellTone(r, c.col)
            return <Text key={`${key}-${c.col}`} bold={tone.bold} color={C(tone.color)}>{c.text}</Text>
          })}
        </Button>
      )
    }),
    <Button key={row(newTestSetId(g.scope))} plain label={NEW_TEST_SET_TEXT} autoFocus={n === 0 ? true : undefined} onPress={() => startNewTestSet(host, g.scope)}>
      <Text bold color={C('ide')}>{n++ === cursor ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)}</Text>
      <Text color={C('text')}>{NEW_TEST_SET_TEXT}</Text>
    </Button>,
    <Button key={`testset-raw:${g.scope}`} plain label={`${RAW_TEST_SETS_TEXT}${g.scope ? ` (${g.scope})` : ''}`} onPress={act(() => startRawTestSets(host, g.scope))}>
      <Text color={C('inactive')}>{`${' '.repeat(TABLE_INDENT)}${RAW_TEST_SETS_TEXT}`}</Text>
    </Button>,
    <Text key={`testset-gap-${g.scope}`}> </Text>,
  ]
  // x on the focused line (d is the banner's Drive here) asks to delete that set (its page opens with the question)
  const focusedSet = (() => {
    const m = /^testset:([^:]*):(\d+)$/.exec(arrows.focused ?? '')
    const g = m ? groups.find(x => x.scope === m[1]) : undefined
    return m && g?.sets[Number(m[2])] ? { g, i: Number(m[2]) } : undefined
  })()
  const cursorScope = groups.find(g => g.scope === testSetCursorScope(arrows.focused ?? ''))?.scope ?? ''
  return (
    <Box flexDirection="column">
      {header('testsets')}
      {simplePageHeader(pane, { from: 'settings', right: '', title: TEST_SETS_TITLE, subtitle: testSetsCountText(groups), buttons: [], onBack: back, backKey: 'testsets-back' })}
      <Text key="testset-about" wrap="wrap" color={C('inactive')}>{TEST_SETS_ABOUT}</Text>
      <Text key="testset-cols" wrap="truncate" color={C('inactive')}>{' '.repeat(TABLE_INDENT) + testSetCells(layout, 'head').map(c => c.text).join('')}</Text>
      {groups.flatMap(group)}
      <Box key="testset-hidden-keys" display="none">
        <Button key="testset-new-key" label="n" hotkey="n" onPress={() => startNewTestSet(host, cursorScope)} />
        <Button key="testset-raw-key" label="r" hotkey="r" onPress={act(() => startRawTestSets(host, cursorScope))} />
        <Button key="testset-delete-key" label="x" hotkey="x" onPress={() => void (focusedSet && (openTestSet(host, focusedSet.g.scope, focusedSet.g.sets[focusedSet.i]!, focusedSet.i), (v.confirmDelete = true), redraw()))} />
      </Box>
      {footer(testSetsKeys(), 'testsets-keys')}
    </Box>
  )
}
