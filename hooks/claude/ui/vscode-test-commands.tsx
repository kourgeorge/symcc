// The Test commands page in VS Code's side panel (T-1391), opened from Settings' Test commands row. As the Test sets page there, the
// table has its columns in Boxes, nothing cut with "…" (a long command wraps under itself), the number a link that opens the
// command; each group (the board, then each project) has its "New command" and "Edit as list" links. A command's page has one
// labelled box, a Save Button, Cancel and Delete links (Delete asks inline); a refused value shows under its box. No key hints.
import { S } from '../../app/state'
import { type $ } from '../panel'
import type { PaneParts } from './parts'
import { claudeHost } from '../host'
import { row } from './arrows'
import { vsRowRoom } from './vscode-list'
import { vsFooter, vsHref, vsLink, mdLink } from './vscode'
import { vsSimplePageHeader } from './page-header'
import { TABLE_GAP } from '../../core/def-table'
import {
  TEST_COMMANDS_ABOUT, TEST_COMMANDS_HEADS, TEST_COMMANDS_TITLE, TEST_COMMAND_LABEL, TEST_COMMAND_HELP, RAW_TEST_COMMANDS_TEXT, RAW_TEST_COMMANDS_HELP, NEW_TEST_COMMAND_TEXT, NO_TEST_COMMANDS_TEXT,
  testCommandGroups, testCommandsCountText, testCommandsLayout, testCommandId, deleteTestCommandAsk,
} from '../../core/test-commands-page'
import { testCommandsView, openTestCommand, startNewTestCommand, startRawTestCommands, closeTestCommandPage, saveTestCommandPage, deleteOpenTestCommand, saveRawTestCommands, resetTestCommandsView } from '../../app/test-commands'

/** The Test commands page in VS Code: the table, or one command's page, a new command's page or the list box. */
export function testCommandsPageVs($: $, pane: PaneParts) {
  const { Box, Text, Input, C, vs } = pane
  const host = claudeHost($)
  const v = testCommandsView
  const redraw = () => $.ui.invalidate('ui.render')
  const say = (text: string) => void (text && $.ui.toast(S.N.toast(text)))
  const plain = (key: string, text: string, color = 'inactive', bold?: true) => (
    <Text key={key} wrap="wrap" bold={bold} color={C(color)}>
      {text}
    </Text>
  )
  const link = (key: string, label: string, id: string, onPress: () => void) => {
    const href = vsHref('do', `${key}/${id}`)
    return vsLink(vs, key, mdLink(label, href), [[href, onPress]])
  }
  const groups = testCommandGroups(pane.v)
  const top = (title: string, subtitle: string, onBack: () => void) =>
    vsSimplePageHeader(pane, { from: 'testcmds', right: '', title, subtitle, buttons: [], onBack, backKey: 'testcmd-back' })

  if (v.raw) {
    const r = v.raw
    return (
      <Box flexDirection="column" gap={1}>
        {top(RAW_TEST_COMMANDS_TEXT, r.scope ? `Project ${r.scope}` : 'Board', () => closeTestCommandPage(host))}
        <Input key="testcmd-raw" label="Test commands as a list" value={r.value} rows={6} autoFocus placeholder={'["npm test", "npm run lint"], or empty for none'} submitLabel="Save" onInput={value => void (r.value = value)} onSubmit={value => ((r.value = value), pane.act(async () => say(await saveRawTestCommands(host)))())} />
        {v.error ? plain('testcmd-error', v.error, 'error') : null}
        {plain('testcmd-raw-about', RAW_TEST_COMMANDS_HELP)}
        {link('testcmd-cancel', 'Cancel', 'cancel', () => closeTestCommandPage(host))}
      </Box>
    )
  }

  const opened = v.open ? groups.find(g => g.scope === v.open!.scope)?.commands[v.open.index] : undefined
  if (v.adding || opened !== undefined) {
    const scope = v.adding?.scope ?? v.open!.scope
    return (
      <Box flexDirection="column" gap={1}>
        {top(v.adding ? NEW_TEST_COMMAND_TEXT.replace(/^\+ /, '') : `Command ${v.open!.index + 1}`, scope ? `Project ${scope}` : 'Board', () => closeTestCommandPage(host))}
        <Box key="testcmd-field" flexDirection="column">
          <Input key="testcmd-command" label={TEST_COMMAND_LABEL} value={v.draft} rows={3} autoFocus placeholder={TEST_COMMAND_HELP} submitLabel="keep" onInput={value => void (v.draft = value)} onSubmit={value => void (v.draft = value)} />
          {v.error ? plain('testcmd-error', v.error, 'error') : null}
        </Box>
        <Box key="testcmd-buttons" flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
          <pane.Button key="testcmd-save" label="Save" variant="primary" onPress={pane.act(async () => say(await saveTestCommandPage(host)))} />
          {link('testcmd-cancel', 'Cancel', 'cancel', () => closeTestCommandPage(host))}
          {v.adding || v.confirmDelete ? null : link('testcmd-delete', 'Delete', 'delete', () => ((v.confirmDelete = true), redraw()))}
        </Box>
        {!v.adding && v.confirmDelete ? (
          <Box key="testcmd-delete-box" flexDirection="column">
            {plain('testcmd-delete-what', deleteTestCommandAsk(scope, v.open!.index, opened ?? ''), 'text')}
            <Box key="testcmd-delete-row" flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
              <pane.Button key="testcmd-delete-yes" label="Yes, delete" variant="primary" autoFocus onPress={pane.act(async () => say(await deleteOpenTestCommand(host)))} />
              {link('testcmd-delete-cancel', 'Cancel', 'delete-cancel', () => ((v.confirmDelete = false), redraw()))}
            </Box>
          </Box>
        ) : null}
      </Box>
    )
  }

  const layout = testCommandsLayout(groups.flatMap(g => g.rows), vsRowRoom(vs.width))
  const cell = (key: string, w: number | null, child: unknown) =>
    w === null ? <Box key={key} flexGrow={1} flexShrink={1}>{child as never}</Box> : <Box key={key} width={w + TABLE_GAP} flexShrink={0}>{child as never}</Box>
  const head = (
    <Box key="testcmd-cols" flexDirection="row">
      {cell('h-number', layout.number, <Text key="t" bold color={C('inactive')}>{TEST_COMMANDS_HEADS.number}</Text>)}
      {cell('h-command', null, <Text key="t" bold color={C('inactive')}>{TEST_COMMANDS_HEADS.command}</Text>)}
    </Box>
  )
  return (
    <Box flexDirection="column" gap={1}>
      {pane.header('testcmds')}
      {top(TEST_COMMANDS_TITLE, testCommandsCountText(groups), () => (resetTestCommandsView(), redraw()))}
      {plain('testcmd-about', TEST_COMMANDS_ABOUT)}
      {groups.map(g => (
        <Box key={`vs-testcmd-group-${g.scope}`} flexDirection="column">
          {plain(`vs-testcmd-title-${g.scope}`, g.title, 'text', true)}
          {g.rows.length ? head : plain(`testcmd-none-${g.scope}`, `  ${NO_TEST_COMMANDS_TEXT}`)}
          {g.rows.map(r => {
            const key = testCommandId(r.scope, r.index)
            const href = vsHref('do', `${key}`)
            return (
              <Box key={`vs-${key}`} flexDirection="row">
                {cell(`${key}-number`, layout.number, vsLink(vs, row(key), `**${mdLink(r.number, href)}**`, [[href, () => openTestCommand(host, r.scope, g.commands[r.index]!, r.index)]]))}
                {cell(`${key}-command`, null, <Text key="t" wrap="wrap" color={C('text')}>{r.command}</Text>)}
              </Box>
            )
          })}
          <Box key={`vs-testcmd-links-${g.scope}`} flexDirection="row" flexWrap="wrap" columnGap={2}>
            {link(`testcmd-new:${g.scope}`, NEW_TEST_COMMAND_TEXT, `new:${g.scope}`, () => startNewTestCommand(host, g.scope))}
            {link(`testcmd-raw:${g.scope}`, RAW_TEST_COMMANDS_TEXT, `raw:${g.scope}`, pane.act(() => startRawTestCommands(host, g.scope)))}
          </Box>
        </Box>
      ))}
      {vsFooter(vs, 'testcmds-keys')}
    </Box>
  )
}
