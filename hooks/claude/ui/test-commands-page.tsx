// The Test commands page of the panel's Settings view on the terminal, desktop and mobile (T-1391; VS Code has its own, vscode-test-commands.tsx).
// Opened from Settings' Test commands row. A table, one numbered line per command (core/test-commands-page.ts):
//     #   COMMAND
//   ❯ 1.  npm test
//     2.  npm run lint
//     + New command
// the board's commands first, then each project's under its name. Enter opens a command's page: a box with the command as plain
// text, Save, Cancel (x) and Delete (d, asks first); a refused value shows under its box. On the table x on a command asks to
// delete it (its page opens with the question). A line too long for the panel is cut with "…"; the focused one is shown in full
// under the table. "Edit as list" is the raw box (the JSON list).
import { S } from '../../app/state'
import { type $ } from '../panel'
import type { PaneParts } from './parts'
import { arrows, row } from './arrows'
import { claudeHost } from '../host'
import { simplePageHeader } from './page-header'
import { CURSOR_MARK, TABLE_INDENT } from '../../core/def-table'
import {
  TEST_COMMANDS_ABOUT, TEST_COMMANDS_TITLE, TEST_COMMAND_LABEL, TEST_COMMAND_HELP, RAW_TEST_COMMANDS_TEXT, RAW_TEST_COMMANDS_HELP, NEW_TEST_COMMAND_TEXT, NO_TEST_COMMANDS_TEXT,
  testCommandGroups, testCommandsCountText, testCommandsLayout, testCommandCells, testCommandCellTone, testCommandId, newTestCommandId, testCommandsKeys, deleteTestCommandAsk, testCommandFullText, testCommandCursorScope, type TestCommandGroup,
} from '../../core/test-commands-page'
import { testCommandsView, openTestCommand, startNewTestCommand, startRawTestCommands, closeTestCommandPage, saveTestCommandPage, deleteOpenTestCommand, saveRawTestCommands, resetTestCommandsView } from '../../app/test-commands'
import { testCommandsPageVs } from './vscode-test-commands'

/** The keys under a command's page and the list box. */
const PAGE_KEYS = [{ key: 'Tab', word: 'next box' }, { key: 'x', word: 'cancel' }, { key: 'b', word: 'back' }]

/** The Test commands page, whichever of its pages is open: the table, one command's page, a new command's page, or the list box. */
export function testCommandsPage($: $, pane: PaneParts) {
  if (pane.vscode) return testCommandsPageVs($, pane)
  const { Box, Text, Button, Input, act, C, header, footer, heading } = pane
  const host = claudeHost($)
  const v = testCommandsView
  const redraw = () => $.ui.invalidate('ui.render')
  const say = (text: string) => void (text && $.ui.toast(S.N.toast(text)))
  const groups = testCommandGroups(pane.v)
  const back = () => (resetTestCommandsView(), redraw())

  // ---------------- the list box ----------------
  if (v.raw) {
    const r = v.raw
    return (
      <Box flexDirection="column" gap={1}>
        {simplePageHeader(pane, { from: 'testcmds', right: '', title: RAW_TEST_COMMANDS_TEXT, subtitle: r.scope ? `Project ${r.scope}` : 'Board', buttons: [], onBack: () => closeTestCommandPage(host), backKey: 'testcmd-back' })}
        <Box flexDirection="row" gap={1}>
          <Button key="testcmd-raw-save" label="Save" onPress={act(async () => say(await saveRawTestCommands(host)))} />
          <Button key="testcmd-cancel" label="Cancel (x)" hotkey="x" onPress={() => closeTestCommandPage(host)} />
        </Box>
        {v.error ? <Text key="testcmd-error" color={C('error')}>{v.error}</Text> : null}
        <Input key="testcmd-raw" value={r.value} rows={6} autoFocus placeholder={'["npm test", "npm run lint"], or empty for none'} submitLabel="keep" onInput={value => void (r.value = value)} onSubmit={value => void (r.value = value)} />
        <Text color={C('inactive')}>{RAW_TEST_COMMANDS_HELP}</Text>
        {footer(PAGE_KEYS, 'testcmd-keys')}
      </Box>
    )
  }

  // ---------------- one command's page, or a new one's ----------------
  const opened = v.open ? groups.find(g => g.scope === v.open!.scope)?.commands[v.open.index] : undefined
  if (v.adding || opened !== undefined) {
    const scope = v.adding?.scope ?? v.open!.scope
    const title = v.adding ? NEW_TEST_COMMAND_TEXT.replace(/^\+ /, '') : `Command ${v.open!.index + 1}`
    const askDelete = !v.adding && v.confirmDelete
    return (
      <Box flexDirection="column" gap={1}>
        {simplePageHeader(pane, { from: 'testcmds', right: '', title, subtitle: scope ? `Project ${scope}` : 'Board', buttons: [], onBack: () => closeTestCommandPage(host), backKey: 'testcmd-back' })}
        <Box flexDirection="row" gap={1}>
          <Button key="testcmd-save" label="Save" onPress={act(async () => say(await saveTestCommandPage(host)))} />
          <Button key="testcmd-cancel" label="Cancel (x)" hotkey="x" onPress={() => closeTestCommandPage(host)} />
          {v.adding || askDelete ? null : <Button key="testcmd-delete" label="Delete (d)" hotkey="d" onPress={() => ((v.confirmDelete = true), redraw())} />}
        </Box>
        {askDelete ? (
          <Box key="testcmd-delete-box" flexDirection="column" borderStyle="round" borderColor={C('warning')} paddingX={1}>
            <Text color={C('warning')}>{deleteTestCommandAsk(scope, v.open!.index, opened ?? '')}</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="testcmd-delete-yes" label="Yes, delete (y)" hotkey="y" autoFocus onPress={act(async () => say(await deleteOpenTestCommand(host)))} />
              <Button key="testcmd-delete-cancel" label="Cancel (x)" hotkey="x" onPress={() => ((v.confirmDelete = false), redraw())} />
            </Box>
          </Box>
        ) : null}
        <Box key="testcmd-field" flexDirection="column">
          {heading(TEST_COMMAND_LABEL)}
          <Input key="testcmd-command" value={v.draft} rows={3} autoFocus={askDelete ? undefined : true} placeholder={TEST_COMMAND_HELP} submitLabel="keep" onInput={value => void (v.draft = value)} onSubmit={value => void (v.draft = value)} />
          {v.error ? <Text key="testcmd-error" color={C('error')}>{v.error}</Text> : null}
        </Box>
        {footer(PAGE_KEYS, 'testcmd-keys')}
      </Box>
    )
  }

  // ---------------- the table ----------------
  const all = groups.flatMap(g => g.rows)
  const layout = testCommandsLayout(all, pane.width)
  const keys = groups.flatMap(g => [...g.rows.map(r => testCommandId(r.scope, r.index)), newTestCommandId(g.scope)])
  // the ❯ follows the focus: on a command line only while it has the focus; on a button of this page that is not a line (Edit as list, Back) on none;
  // before the focus is known (or left over from another page) on the first line, where the page starts it
  const focused = arrows.focused ?? ''
  const cursor = keys.includes(focused) ? keys.indexOf(focused) : /^(testcmd-raw:|testcmds-back$)/.test(focused) ? -1 : 0
  let n = 0
  const group = (g: TestCommandGroup) => [
    <Text key={`testcmd-group-${g.scope}`} bold color={C('text')}>{g.title}</Text>,
    ...(g.rows.length ? [] : [<Text key={`testcmd-none-${g.scope}`} color={C('inactive')}>{`  ${NO_TEST_COMMANDS_TEXT}`}</Text>]),
    ...g.rows.map(r => {
      const key = testCommandId(r.scope, r.index)
      const mine = n++ === cursor
      return (
        <Button key={row(key)} plain label={testCommandFullText(r)} autoFocus={n === 1 ? true : undefined} onPress={() => openTestCommand(host, r.scope, g.commands[r.index]!, r.index)}>
          <Text bold color={C('ide')}>{mine ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)}</Text>
          {testCommandCells(layout, r).map(c => <Text key={`${key}-${c.col}`} color={C(testCommandCellTone(c.col).color)}>{c.text}</Text>)}
        </Button>
      )
    }),
    <Button key={row(newTestCommandId(g.scope))} plain label={NEW_TEST_COMMAND_TEXT} autoFocus={n === 0 ? true : undefined} onPress={() => startNewTestCommand(host, g.scope)}>
      <Text bold color={C('ide')}>{n++ === cursor ? CURSOR_MARK : ' '.repeat(TABLE_INDENT)}</Text>
      <Text color={C('text')}>{NEW_TEST_COMMAND_TEXT}</Text>
    </Button>,
    <Button key={`testcmd-raw:${g.scope}`} plain label={`${RAW_TEST_COMMANDS_TEXT}${g.scope ? ` (${g.scope})` : ''}`} onPress={act(() => startRawTestCommands(host, g.scope))}>
      <Text color={C('inactive')}>{`${' '.repeat(TABLE_INDENT)}${RAW_TEST_COMMANDS_TEXT}`}</Text>
    </Button>,
    <Text key={`testcmd-gap-${g.scope}`}> </Text>,
  ]
  // x on the focused line (d is the banner's Drive here) asks to delete that command (its page opens with the question)
  const focusedCommand = (() => {
    const m = /^testcmd:([^:]*):(\d+)$/.exec(arrows.focused ?? '')
    const g = m ? groups.find(x => x.scope === m[1]) : undefined
    const i = m ? Number(m[2]) : -1
    return g?.commands[i] !== undefined ? { g, i } : undefined
  })()
  const cursorScope = groups.find(g => g.scope === testCommandCursorScope(arrows.focused ?? ''))?.scope ?? ''
  // the focused command in full, under the table (a long one is cut in its line)
  const full = focusedCommand ? testCommandFullText(groups.find(g => g === focusedCommand.g)!.rows[focusedCommand.i]!) : ''
  return (
    <Box flexDirection="column">
      {header('testcmds')}
      {simplePageHeader(pane, { from: 'settings', right: '', title: TEST_COMMANDS_TITLE, subtitle: testCommandsCountText(groups), buttons: [], onBack: back, backKey: 'testcmds-back' })}
      <Text key="testcmd-about" wrap="wrap" color={C('inactive')}>{TEST_COMMANDS_ABOUT}</Text>
      <Text key="testcmd-cols" wrap="truncate" color={C('inactive')}>{' '.repeat(TABLE_INDENT) + testCommandCells(layout, 'head').map(c => c.text).join('')}</Text>
      {groups.flatMap(group)}
      {full ? <Text key="testcmd-full" wrap="wrap" color={C('text')}>{full}</Text> : null}
      <Box key="testcmd-hidden-keys" display="none">
        <Button key="testcmd-new-key" label="n" hotkey="n" onPress={() => startNewTestCommand(host, cursorScope)} />
        <Button key="testcmd-raw-key" label="r" hotkey="r" onPress={act(() => startRawTestCommands(host, cursorScope))} />
        <Button key="testcmd-delete-key" label="x" hotkey="x" onPress={() => void (focusedCommand && (openTestCommand(host, focusedCommand.g.scope, focusedCommand.g.commands[focusedCommand.i]!, focusedCommand.i), (v.confirmDelete = true), redraw()))} />
      </Box>
      {footer(testCommandsKeys(), 'testcmds-keys')}
    </Box>
  )
}
