// The board panel's Settings view.
import { SETTING_GROUPS, groupSummaryParts, isSettingPage, settingChoices, settingShown, settingRowText, settingRowRoom, settingsHelpOf, settingInfo, settingDots, settingsRuleWidth, cantPlayNotify, type SettingsInput, type SettingName, type SettingPage, settingValue, viewAsBoard, parseSettingValue, settingsKeys, boxHint, pickHint, mergeRoles, mergeKinds, findKind, isCheckerRole, checkerOn, defSource, brokenNamed, S, resetPane, ownerSettings, roleLists, roleView, roleFileDay, changesOfRole, kindLists, kindView, plural, pickBoxParts, settingAbout, wrapWords, testSetsView } from '../../../engine/engine'
import { type $ } from '../panel'
import type { PaneParts } from './parts'
import { arrows, headingFocused, row } from './arrows'
import { settingsPageVs } from './vscode-settings'
import { claudeHost } from '../host'
import { testSetsPage } from './test-sets-page'
import { brokenRolePage, roleEditPage, rolePromptPage, rolePage, rolesPage, kindEditPage, kindPage, kindsPage } from './roles-page'

/** The Settings view: the settings under their category headings (SETTING_GROUPS), one row each; Enter changes it.
 *  Each heading is a row too: Enter opens or closes its group (S.settingsOpen, all closed at first, the first heading
 *  focused); a closed one shows its values in short on its line, and ↑↓ skip its rows (they aren't drawn). Every box and pick list has a Cancel button (x), and
 *  Enter on an empty edit box cancels it too; Back (b) goes to the board list. None of it needs Esc, which
 *  doesn't reach the panel from a text box. */
export async function settingsPage($: $, pane: PaneParts) {
  const { Box, Text, Button, Input, act, C, header, footer } = pane
  // every setting comes from the panel's view of the board (publish in lead.ts puts them there)
  const v = pane.v
  const { builtIn, project, broken } = await roleLists(claudeHost($))
  const roles = mergeRoles(builtIn, project)
  const openedBroken = roleView.open ? broken.find(b => b.name === roleView.open) : undefined
  if (openedBroken) return brokenRolePage($, pane, openedBroken, builtIn)
  const opened = roleView.open ? roles.find(r => r.name === roleView.open) : undefined
  if (roleView.open && !opened) resetRoleOpen()
  if (opened && roleView.draft) return roleEditPage($, pane, opened, defSource(opened.name, builtIn, project))
  if (opened && roleView.prompt) return rolePromptPage($, pane, opened, roleView.prompt)
  if (opened) return rolePage($, pane, opened, defSource(opened.name, builtIn, project)!, { names: roles.map(r => r.name), changes: changesOfRole(opened.name, builtIn, project), at: await roleFileDay(claudeHost($), opened.name), checker: checkerOn(v) })
  if (roleView.list) return rolesPage($, pane, roles, builtIn, project, broken)
  const kl = await kindLists(claudeHost($))
  const kinds = mergeKinds(kl.builtIn, kl.project)
  const openedKind = kindView.open ? findKind(kinds, kindView.open) : undefined
  const openedBrokenKind = kindView.open ? brokenNamed(kl.broken, kindView.open) : undefined
  if (kindView.open && !openedKind && !openedBrokenKind) ((kindView.open = ''), (kindView.draft = null), (kindView.confirmRemove = false))
  if (openedKind && kindView.draft && !openedBrokenKind) return kindEditPage($, pane, defSource(openedKind.name, kl.builtIn, kl.project))
  if (openedKind || openedBrokenKind) return kindPage($, pane, openedBrokenKind ? undefined : openedKind, openedKind ? defSource(openedKind.name, kl.builtIn, kl.project) : undefined, openedBrokenKind, kl.builtIn)
  if (kindView.list) return kindsPage($, pane, kinds, kl.builtIn, kl.project, kl.broken)
  if (testSetsView.list) return testSetsPage($, pane)
  const offCount = roles.filter(r => r.off && !isCheckerRole(r.name)).length
  const rolesCount = `${plural(roles.length, 'role')}${offCount ? ` · ${offCount} off` : ''}`
  const kindsOff = kinds.filter(k => k.off).length
  const kindsCount = `${plural(kinds.length, 'task type')}${kindsOff ? ` · ${kindsOff} off` : ''}`
  const cancel = () => ((S.settingEdit = null), (S.settingPick = null), $.ui.invalidate('ui.render'))
  const cancelButton = <Button key="setting-cancel" label="Cancel (x)" hotkey="x" onPress={cancel} />
  const saveIt = (input: SettingsInput) => act(async () => {
    const r = await ownerSettings(claudeHost($), input, 'from the board')
    S.settingEdit = null
    S.settingPick = null
    $.ui.toast(S.N.toast(r))
    $.ui.invalidate('ui.render')
  })
  const openTestSets = () => ((S.settingEdit = null), (S.settingPick = null), (testSetsView.list = true), $.ui.invalidate('ui.render'))
  /** Enter on a row: on/off flips, mode, notify, scout_findings and tests_with_changes open a pick list, the rest an edit box. */
  const pressRow = (name: SettingName) => act(async () => {
    const info = settingInfo(name)!
    const now = settingValue(viewAsBoard(v), name)
    if (info.kind === 'onoff') return saveIt({ [name]: now !== 'on' })()
    S.settingEdit = null
    S.settingPick = null
    // T-1361: the Test sets row opens its own page (a table; the raw JSON box is one choice there)
    if (info.kind === 'sets') return openTestSets()
    const options = settingChoices(name, v.notify_choices)
    if (options.length) S.settingPick = { name, options }
    else S.settingEdit = { name, value: now, error: '' }
    $.ui.invalidate('ui.render')
  })
  /** The setting's description in dim text, one Text per wrapped line, then an empty line (T-1105). */
  const aboutLines = (name: string, lines: string[]) => [
    ...lines.map((t, i) => <Text key={`about-${name}-${i}`} color={C('inactive')}>{t}</Text>),
    <Text key={`about-gap-${name}`}> </Text>,
  ]
  const editBox = (name: SettingName) => {
    if (S.settingEdit?.name !== name) return null
    const ed = S.settingEdit
    const info = settingInfo(name)!
    return (
      <Box key={`setting-box-${name}`} flexDirection="column" borderStyle="round" borderColor={C('ide')} paddingX={1}>
        {aboutLines(name, wrapWords(settingAbout(name), pane.width - 4))}
        <Input
          key="setting-edit"
          label={name}
          value={ed.value}
          placeholder={`a whole number, ${info.range}`}
          autoFocus
          onInput={value => void (ed.value = value)}
          onSubmit={value => {
            if (!value.trim()) return cancel()
            const r = parseSettingValue(name, value)
            if (r.ok === false) return void ((ed.error = r.message), $.ui.invalidate('ui.render'))
            saveIt(r.input)()
          }}
        />
        {ed.error ? <Text color={C('error')}>{ed.error}</Text> : null}
        {cancelButton}
        <Text color={C('inactive')}>{boxHint('Enter saves')}</Text>
      </Box>
    )
  }
  const pickBox = (name: SettingName) => {
    if (S.settingPick?.name !== name) return null
    const now = settingValue(viewAsBoard(v), name)
    const parts = pickBoxParts(name, S.settingPick.options, pane.width - 4)
    return (
      <Box key={`setting-pick-${name}`} flexDirection="column" borderStyle="round" borderColor={C('ide')} paddingX={1}>
        {aboutLines(name, parts.about)}
        {S.settingPick.options.map((o, i) => {
          const r = parts.rows[i]!
          const button = (
            <Button key={`pick:${o}`} autoFocus={o === now ? true : undefined} onPress={saveIt({ [name]: o })}>
              <Text bold={o === now} color={C(o === now ? 'ide' : 'text')}>{o === now ? `● ${settingShown(name, o)}` : `○ ${settingShown(name, o)}`}</Text>
            </Button>
          )
          if (!r.note.length) return button
          const rest = r.note.map((t, j) => <Text key={`note-${o}-${j}`} color={C('inactive')}>{`${j === 0 ? r.pad : '  '}${t}`}</Text>)
          return r.inline ? (
            <Box key={`pick-row:${o}`} flexDirection="row">{button}{rest}</Box>
          ) : (
            <Box key={`pick-row:${o}`} flexDirection="column">{button}{rest}</Box>
          )
        })}
        {cancelButton}
        <Text color={C('inactive')}>{pickHint('x')}</Text>
      </Box>
    )
  }
  /** Enter on a heading: opens or closes its group (and closes a box or pick list left open in it). */
  const toggleGroup = (title: string) => () => {
    const open = S.settingsOpen.includes(title)
    S.settingsOpen = open ? S.settingsOpen.filter(t => t !== title) : [...S.settingsOpen, title]
    const g = SETTING_GROUPS.find(x => x.title === title)
    const inIt = (n?: string) => !!n && !!g?.items.includes(n as SettingName)
    if (open && (inIt(S.settingEdit?.name) || inIt(S.settingPick?.name))) ((S.settingEdit = null), (S.settingPick = null))
    $.ui.invalidate('ui.render')
  }
  // T-1042: the row's label, dot leaders, then the value in one column; the focused row's help is under the list
  const focusedKey = arrows.focused
  const mark = (key: string) => (focusedKey === key ? '› ' : '  ')
  const settingRow = (name: SettingName) => {
    const x = settingInfo(name)!
    const key = row(`setting:${x.name}`)
    const shown = settingRowText(viewAsBoard(v), x.name, settingRowRoom(x.label, pane.width))
    return [
      <Button key={key} plain label={`${x.label}: ${shown}`} onPress={pressRow(x.name)}>
        <Text color={C('text')}>{`${mark(key)}${x.label}`}</Text>
        <Text color={C('inactive')}>{settingDots(x.label)}</Text>
        <Text bold color={C('claude')}>{shown}</Text>
        {x.name === 'notify' && cantPlayNotify(v) ? <Text color={C('warning')}> (can't play here: nothing plays)</Text> : null}
      </Button>,
      ...[editBox(x.name), pickBox(x.name)].filter(Boolean),
    ]
  }
  const openRoles = () => ((S.settingEdit = null), (S.settingPick = null), (roleView.list = true), $.ui.invalidate('ui.render'))
  const openKinds = () => ((S.settingEdit = null), (S.settingPick = null), (kindView.list = true), $.ui.invalidate('ui.render'))
  // VS Code's side panel: groups as headings, a Select or a box per setting, no key hints (see vscode-settings.tsx)
  if (pane.vscode) return settingsPageVs($, pane, { rolesCount, kindsCount, save: saveIt, openRoles, openKinds, openTestSets })
  const pageRow = (page: SettingPage) => {
    const isRoles = page === 'roles'
    const label = isRoles ? 'Roles' : 'Task types'
    const count = isRoles ? rolesCount : kindsCount
    const key = row(isRoles ? 'settings-roles' : 'settings-kinds')
    return (
      <Button key={key} plain label={`${label}: ${count}`} onPress={isRoles ? openRoles : openKinds}>
        <Text color={C('text')}>{`${mark(key)}${label}`}</Text>
        <Text color={C('inactive')}>{settingDots(label)}</Text>
        <Text bold color={C('claude')}>{count}</Text>
      </Button>
    )
  }
  // a closed group's title is padded to one column; on a narrow panel there is no room for that, so it falls back to "▸ Work · summary"
  const padWidth = Math.max(...SETTING_GROUPS.map(g => g.title.length)) + 3
  const stacked = pane.width - 4 - padWidth < 12
  // the help for the focused row: a setting's meaning, then its name, default and range; a heading's hint; the first heading before any focus
  const helpOf = (): { lines: string[]; name: string } => {
    const editing = S.settingEdit?.name ?? S.settingPick?.name
    const k = focusedKey === 'setting-edit' || focusedKey?.startsWith('pick:') || focusedKey === 'setting-cancel' ? (editing ? row(`setting:${editing}`) : undefined) : focusedKey
    const first = row(`group:${SETTING_GROUPS[0]!.title}`)
    return helpFor(k && (k.startsWith('setting:') || k.startsWith('group:') || k.startsWith('settings-r') || k.startsWith('settings-k')) ? k : first)
  }
  const helpFor = (k: string): { lines: string[]; name: string } => {
    if (k.startsWith('setting:')) return settingsHelpOf({ setting: k.slice(8) }, viewAsBoard(v), pane.width - 4)
    if (k === 'settings-roles') return settingsHelpOf({ page: 'roles' })
    if (k === 'settings-kinds') return settingsHelpOf({ page: 'kinds' })
    return settingsHelpOf({ group: SETTING_GROUPS.find(x => `group:${x.title}` === k)?.title ?? '' })
  }
  const help = helpOf()
  return (
    <Box flexDirection="column">
      {header('settings')}
      {SETTING_GROUPS.flatMap((g, gi) => {
        const open = S.settingsOpen.includes(g.title)
        const sum = groupSummaryParts(g, viewAsBoard(v), stacked ? pane.width - 4 : pane.width - 4 - padWidth + g.title.length + 3, { roles: rolesCount, kinds: kindsCount })
        const shortSum = stacked ? '' : sum.values.replace(/^ · /, '')
        const label = open ? `▾ ${g.title}` : `▸ ${sum.title}${sum.values}`
        return [
          ...(gi ? [<Text key={`group-blank:${g.title}`}> </Text>] : []),
          <Button key={row(`group:${g.title}`)} plain label={label} autoFocus={gi === 0 && !S.settingEdit && !S.settingPick ? true : undefined} onPress={toggleGroup(g.title)}>
            <Text bold color={C('text')}>{open ? `▾ ${g.title}` : `▸ ${stacked ? sum.title + sum.values : sum.title.padEnd(padWidth)}`}</Text>
            {open || !shortSum ? null : <Text color={C('inactive')}>{shortSum}</Text>}
          </Button>,
          ...(open ? g.items.flatMap(item => (isSettingPage(item) ? [pageRow(item)] : settingRow(item))) : []),
        ]
      })}
      <Text key="settings-blank"> </Text>
      <Text key="settings-rule" color={C('inactive')}>{'─'.repeat(settingsRuleWidth(pane.width))}</Text>
      {help.name ? <Text key="settings-help-name" bold color={C('text')}>{help.name}</Text> : null}
      {help.lines.map((l, i) => (
        <Text key={`settings-help-${i}`} wrap="wrap" color={C('inactive')}>{l}</Text>
      ))}
      <Text key="settings-back-blank"> </Text>
      <Button key="settings-back" label="Back (b)" hotkey="b" onPress={act(() => resetPane(claudeHost($), 'tasks'))} />
      {footer(settingsKeys(headingFocused(arrows.focused)), 'settings-keys')}
    </Box>
  )
}

/** Forgets the opened role (it is gone, e.g. its file was removed by hand). */
function resetRoleOpen() {
  roleView.open = ''
  roleView.draft = null
  roleView.confirmRemove = false
  roleView.prompt = ''
}
