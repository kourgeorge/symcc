// The Test sets page in VS Code's side panel (T-1361), opened from Settings' Test sets row. As VS Code's Roles page, the table has
// its columns in Boxes, nothing cut with "…" (a long command wraps under itself), the name a link that opens the set; each
// group (the board, then each project) has its "New test set" and "Edit as JSON" links. A set's page has one labelled box per
// part, a Save Button, Cancel and Delete links (Delete asks inline); a refused value shows under its box. No key hints.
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
  type TestSetField, TEST_SET_FIELDS, TEST_SET_FIELD_LABEL, TEST_SET_FIELD_HELP, TEST_SETS_ABOUT, TEST_SETS_HEADS, TEST_SETS_TITLE, NEW_TEST_SET_TEXT, RAW_TEST_SETS_TEXT, NO_TEST_SETS_TEXT,
  testSetGroups, testSetsCountText, testSetsLayout, testSetId, deleteTestSetAsk,
} from '../../core/test-sets-page'
import { testSetsView, openTestSet, startNewTestSet, startRawTestSets, closeTestSetPage, saveTestSetPage, deleteOpenTestSet, saveRawTestSets, resetTestSetsView } from '../../app/test-sets'

/** The Test sets page in VS Code: the table, or one set's page, a new set's page or the JSON box. */
export function testSetsPageVs($: $, pane: PaneParts) {
  const { Box, Text, Input, C, vs } = pane
  const host = claudeHost($)
  const v = testSetsView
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
  const groups = testSetGroups(pane.v)
  const top = (title: string, subtitle: string, onBack: () => void) =>
    vsSimplePageHeader(pane, { from: 'testsets', right: '', title, subtitle, buttons: [], onBack, backKey: 'testset-back' })

  if (v.raw) {
    const r = v.raw
    return (
      <Box flexDirection="column" gap={1}>
        {top(RAW_TEST_SETS_TEXT, r.scope ? `Project ${r.scope}` : 'Board', () => closeTestSetPage(host))}
        <Input key="testset-raw" label="Test sets as JSON" value={r.value} rows={8} autoFocus placeholder={'[{"name": "site", "when": ["site/"], "commands": ["sh tests/build-site.sh"]}], or empty for none'} submitLabel="Save" onInput={value => void (r.value = value)} onSubmit={value => ((r.value = value), pane.act(async () => say(await saveRawTestSets(host)))())} />
        {v.error ? plain('testset-error', v.error, 'error') : null}
        {plain('testset-raw-about', 'Save replaces this whole list; empty or none clears it.')}
        {link('testset-cancel', 'Cancel', 'cancel', () => closeTestSetPage(host))}
      </Box>
    )
  }

  const opened = v.open ? groups.find(g => g.scope === v.open!.scope)?.sets[v.open.index] : undefined
  if (v.adding || opened) {
    const scope = v.adding?.scope ?? v.open!.scope
    const box = (f: TestSetField) => (
      <Box key={`testset-field-${f}`} flexDirection="column">
        <Input key={`testset-${f}`} label={TEST_SET_FIELD_LABEL[f]} value={v.draft[f]} rows={f === 'commands' ? 4 : undefined} autoFocus={f === 'name' ? true : undefined} placeholder={TEST_SET_FIELD_HELP[f]} submitLabel="keep" onInput={value => void (v.draft[f] = value)} onSubmit={value => void (v.draft[f] = value)} />
        {v.errorField === f && v.error ? plain(`testset-error-${f}`, v.error, 'error') : null}
      </Box>
    )
    return (
      <Box flexDirection="column" gap={1}>
        {top(v.adding ? NEW_TEST_SET_TEXT.replace(/^\+ /, '') : opened!.name, scope ? `Project ${scope}` : 'Board', () => closeTestSetPage(host))}
        {TEST_SET_FIELDS.map(box)}
        {!v.errorField && v.error ? plain('testset-error', v.error, 'error') : null}
        <Box key="testset-buttons" flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
          <pane.Button key="testset-save" label="Save" variant="primary" onPress={pane.act(async () => say(await saveTestSetPage(host)))} />
          {link('testset-cancel', 'Cancel', 'cancel', () => closeTestSetPage(host))}
          {v.adding || v.confirmDelete ? null : link('testset-delete', 'Delete', 'delete', () => ((v.confirmDelete = true), redraw()))}
        </Box>
        {!v.adding && v.confirmDelete ? (
          <Box key="testset-delete-box" flexDirection="column">
            {plain('testset-delete-what', deleteTestSetAsk(scope, opened!), 'text')}
            <Box key="testset-delete-row" flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
              <pane.Button key="testset-delete-yes" label="Yes, delete" variant="primary" autoFocus onPress={pane.act(async () => say(await deleteOpenTestSet(host)))} />
              {link('testset-delete-cancel', 'Cancel', 'delete-cancel', () => ((v.confirmDelete = false), redraw()))}
            </Box>
          </Box>
        ) : null}
      </Box>
    )
  }

  const layout = testSetsLayout(groups.flatMap(g => g.rows), vsRowRoom(vs.width))
  const cell = (key: string, w: number | null, child: unknown) =>
    w === null ? <Box key={key} flexGrow={1} flexShrink={1}>{child as never}</Box> : <Box key={key} width={w + TABLE_GAP} flexShrink={0}>{child as never}</Box>
  const head = (
    <Box key="testset-cols" flexDirection="row">
      {cell('h-name', layout.name, <Text key="t" bold color={C('inactive')}>{TEST_SETS_HEADS.name}</Text>)}
      {cell('h-when', layout.when, <Text key="t" bold color={C('inactive')}>{TEST_SETS_HEADS.when}</Text>)}
      {cell('h-commands', null, <Text key="t" bold color={C('inactive')}>{TEST_SETS_HEADS.commands}</Text>)}
    </Box>
  )
  return (
    <Box flexDirection="column" gap={1}>
      {pane.header('testsets')}
      {top(TEST_SETS_TITLE, testSetsCountText(groups), () => (resetTestSetsView(), redraw()))}
      {plain('testset-about', TEST_SETS_ABOUT)}
      {groups.map(g => (
        <Box key={`vs-testset-group-${g.scope}`} flexDirection="column">
          {plain(`vs-testset-title-${g.scope}`, g.title, 'text', true)}
          {g.rows.length ? head : plain(`testset-none-${g.scope}`, `  ${NO_TEST_SETS_TEXT}`)}
          {g.rows.map(r => {
            const key = testSetId(r.scope, r.index)
            const href = vsHref('do', `${key}`)
            return (
              <Box key={`vs-${key}`} flexDirection="row">
                {cell(`${key}-name`, layout.name, vsLink(vs, row(key), `**${mdLink(r.name, href)}**`, [[href, () => openTestSet(host, r.scope, g.sets[r.index]!, r.index)]]))}
                {cell(`${key}-when`, layout.when, <Text key="t" wrap="wrap" color={C(r.when === 'always' ? 'subtle' : 'text')}>{r.when}</Text>)}
                {cell(`${key}-commands`, null, <Text key="t" wrap="wrap" color={C(r.commands === 'no commands' ? 'subtle' : 'text')}>{r.commands}</Text>)}
              </Box>
            )
          })}
          <Box key={`vs-testset-links-${g.scope}`} flexDirection="row" flexWrap="wrap" columnGap={2}>
            {link(`testset-new:${g.scope}`, NEW_TEST_SET_TEXT, `new:${g.scope}`, () => startNewTestSet(host, g.scope))}
            {link(`testset-raw:${g.scope}`, RAW_TEST_SETS_TEXT, `raw:${g.scope}`, pane.act(() => startRawTestSets(host, g.scope)))}
          </Box>
        </Box>
      ))}
      {vsFooter(vs, 'testsets-keys')}
    </Box>
  )
}
