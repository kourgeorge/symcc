// The board panel's Scouts view: the list, one scout's page, and its edit mode.
import { scoutRow, scoutFile, scoutKeys, scoutListRows, scoutHowTo, scoutListKeys, scoutEditKeys, boxHint, scoutRunTasks, scoutRunLine, scoutOutcomeTone, scoutLastRunProblem, scoutProjectsHint, scoutProjectsLine, runScoutNow, setScoutPaused, loadScoutRunHistory, loadScoutResults, readScoutRunReport, scoutPlace, scoutPlaceValue, saveScout, cancelScoutEdit, editScout, newScout, S, resetPane, NAV_KEYS, navHint, placeIn, scoutAbout, scoutButtons, scoutListNames, scoutStateGroups, resetScout, scoutFileText, type ScoutSettingId } from '../../../engine/engine'
import { type $, panelValues } from '../panel'
import type { PaneParts } from './parts'
import type { RenderChildren } from 'claude-code'
import { row } from './arrows'
import { SCOUT_CRON_HINT, scoutEditPageVs, scoutEditSettings, scoutPageVs, scoutsListVs, scoutView, type ScoutResetAsk } from './vscode-scouts'
import { claudeHost } from '../host'
import { pageHeader, type PageHeader } from './page-header'

/** A scout's edit mode: the same header as its page, then a box per scout setting, named and ordered as on every
 *  client (SCOUT_SETTINGS, T-1826): How often, Cron, Model, Projects (on a board with projects),
 *  Instructions; then Claude Code's own Summary box. Its Cancel button leaves it
 *  without saving (its boxes take every letter, and Esc doesn't reach the panel from a text box). */
export function scoutEditPage($: $, pane: PaneParts) {
  // VS Code's side panel: one Save Button and a Cancel link, labelled boxes (see vscode-scouts.tsx)
  if (pane.vscode) return scoutEditPageVs($, pane)
  const { Box, Text, Button, Input, act, C, scouts, heading, footer } = pane
  // A scout's edit mode: the same header as its page, then a box per part of its file.
  // (renderPane calls this only while S.draft is set)
  const d = S.draft! as NonNullable<typeof S.draft> & { cron?: string }
  const sc = scouts.find(x => x.name === d.scout)
  const r = sc ? scoutRow(sc, pane.nowMs) : undefined
  const file = scoutFile(d.scout, S.N.name)
  const boxes: Record<ScoutSettingId, (label: string) => RenderChildren> = {
    every: (label: string) => (
      <Box key="scout-setting:every" flexDirection="column">
        {heading(label)}
        <Input key="scout-every" value={d.every} placeholder="minutes: a whole number, 0 or more" autoFocus submitLabel="keep" onInput={value => void (d.every = value)} onSubmit={value => void (d.every = value)} />
        <Text color={C('inactive')}>in minutes · 0 = only on demand</Text>
      </Box>
    ),
    cron: (label: string) => (
      <Box key="scout-setting:cron" flexDirection="column">
        {heading(label)}
        <Input key="scout-cron" value={d.cron ?? ''} placeholder={SCOUT_CRON_HINT} submitLabel="keep" onInput={value => void (d.cron = value)} onSubmit={value => void (d.cron = value)} />
        <Text color={C('inactive')}>5 fields, local time · empty or none: no cron</Text>
      </Box>
    ),
    model: (label: string) => (
      <Box key="scout-setting:model" flexDirection="column">
        {heading(label)}
        <Input key="scout-model" value={d.model} placeholder="empty: the session's model" submitLabel="keep" onInput={value => void (d.model = value)} onSubmit={value => void (d.model = value)} />
      </Box>
    ),
    agents: () => null,
    projects: (label: string) => (
      <Box key="scout-setting:projects" flexDirection="column">
        {heading(label)}
        <Input key="scout-projects" value={d.projects} placeholder="names separated by commas, e.g. api, web" submitLabel="keep" onInput={value => void (d.projects = value)} onSubmit={value => void (d.projects = value)} />
        <Text color={C('inactive')}>{scoutProjectsHint(pane.v.projects)}</Text>
      </Box>
    ),
    prompt: (label: string) => (
      <Box key="scout-setting:prompt" flexDirection="column">
        {heading(label)}
        <Input key="scout-body" value={d.body} rows={8} placeholder="what to look for, in plain words" submitLabel="keep" onInput={value => void (d.body = value)} onSubmit={value => void (d.body = value)} />
      </Box>
    ),
  }
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text>
          <Text bold color={C('claude')}>{d.scout}</Text>{' '}
          <Text bold color={C('warning')}>{d.isNew ? 'new scout' : 'editing'}</Text>
          {r ? <Text color={C('inactive')}> · {r.every}{r.model ? ` · ${r.model}` : ''} · {r.ran}</Text> : null}
        </Text>
        <Text color={C('inactive')}>save writes {file} · other front matter keys are kept</Text>
        <Text color={C('inactive')}>the name is the file's name: to rename the scout, rename {file}</Text>
      </Box>

      <Box flexDirection="row" gap={1}>
        <Button key="scout-save" label="Save" onPress={act(() => saveScout(claudeHost($)))} />
        <Button key="scout-cancel" label="Cancel (x)" hotkey="x" onPress={() => cancelScoutEdit(claudeHost($))} />
      </Box>

      {d.error ? <Text color={C('error')}>{d.error}</Text> : null}

      {scoutEditSettings(pane, d).map(x => boxes[x.id](x.label))}

      {/* Claude Code's own extra, after the shared list */}
      <Box flexDirection="column">
        {heading('Summary')}
        <Input key="scout-summary" value={d.summary} placeholder="empty: the scouts list shows the first line of the instructions" submitLabel="keep" onInput={value => void (d.summary = value)} onSubmit={value => void (d.summary = value)} />
      </Box>
      {footer(scoutEditKeys(), 'scout-edit-keys')}
    </Box>
  )
}

/** The Scouts view: one scout's page when one is open, else the list of scouts. */
export async function scoutsPage($: $, pane: PaneParts) {
  const { Box, Text, Button, Input, width, act, C, scouts, header, footer, buttonRows, heading, paragraphs } = pane
  const { nowMs } = pane
  const place = scoutPlace(await panelValues($).readScoutOpen())
  const sc = place.scout ? scouts.find(x => x.name === place.scout) : undefined
  // VS Code's side panel: readable rows and pages, with buttons and no key hints (see vscode-scouts.tsx)
  if (pane.vscode && !sc) return scoutsListVs($, pane)
  if (sc) {
    const file = scoutFileText(sc, S.N.name)
    const host = claudeHost($)
    // its runs, newest first, each with the tasks made from it (the board's tasks from this scout)
    const runs = await loadScoutRunHistory(host, sc.name)
    const made = scoutRunTasks(runs, pane.v.tasks ?? [], sc.name)
    const shown = runs.map((run, i) => ({ run, tasks: made[i]! })).reverse()
    const problem = scoutLastRunProblem(runs)
    const results = (await loadScoutResults(host, [sc.name], pane.v.tasks ?? [], nowMs))[sc.name] ?? ''
    const opened = place.run ? shown.find(x => x.run.ended === place.run) : undefined
    // the open run is kept in the panel's saved scout value, next to the scout (scoutPlace); then the page is drawn again
    const showRun = (run: string) => act(async () => (await panelValues($).updateScoutOpen(() => scoutPlaceValue(sc.name, run)), $.ui.invalidate('ui.render')))
    const closeRun = showRun('')
    // the page header (T-751): ‹ Scouts and its place in the list, its name and what it does, its state, its buttons
    const at = placeIn(scoutListNames(scouts), sc.name)
    const redraw = () => $.ui.invalidate('ui.render')
    const openScout = (name: string) => act(() => ((scoutView.confirmReset = ''), panelValues($).updateScoutOpen(() => name)))
    const buttons = scoutButtons(sc)
    // T-2028: Reset to built-in deletes the project's file (.symcc/ isn't in git), so it asks first, as roles and OpenCode do
    const resetAsk: ScoutResetAsk | null =
      scoutView.confirmReset === sc.name && buttons.some(b => b.id === 'scout-reset')
        ? {
            text: `Reset scout ${sc.name} to the built-in one and delete ${scoutFile(sc.name, S.N.name)}?`,
            yes: act(async () => {
              scoutView.confirmReset = ''
              $.ui.toast(S.N.toast(await resetScout(claudeHost($), sc.name)))
              redraw()
            }),
            no: () => ((scoutView.confirmReset = ''), redraw()),
          }
        : null
    const leave = (f: () => void) => () => ((scoutView.confirmReset = ''), f())
    const onPress: Record<string, () => void> = {
      'scout-run': leave(act(async () => $.ui.toast(S.N.toast(await runScoutNow(claudeHost($), sc.name))))),
      'scout-edit': leave(act(() => editScout(claudeHost($), sc))),
      'scout-pause': leave(act(async () => $.ui.toast(S.N.toast(await setScoutPaused(claudeHost($), sc.name, !sc.paused))))),
      // T-2014: a replaced built-in scout goes back to the plugin's one (T-2028: after the question)
      'scout-reset': () => ((scoutView.confirmReset = sc.name), redraw()),
    }
    const header: PageHeader = {
      from: 'scouts', label: sc.name, place: at, title: scoutAbout(sc), color: 'claude',
      state: scoutStateGroups(sc, nowMs, shown[0]),
      buttons: buttons.map(b => ({ ...b, onPress: onPress[b.id] ?? (() => undefined) })),
      onBack: openScout(''), onPrev: at ? openScout(at.prev) : () => undefined, onNext: at ? openScout(at.next) : () => undefined,
      backFocus: !resetAsk, nav: NAV_KEYS.claude, backKey: 'scout-back',
    }
    // VS Code's side panel: the same header, then its own sections (see vscode-scouts.tsx)
    if (pane.vscode) return scoutPageVs($, pane, sc, place.run, header, resetAsk)
    if (opened) {
      // one run's page: its line, then its full report (from its file)
      const text = (await readScoutRunReport(host, opened.run))?.trim() ?? ''
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text>
              <Text bold color={C('claude')}>{sc.name}</Text>
              <Text color={C('inactive')}> · run that ended {opened.run.ended}</Text>
            </Text>
            <Text color={C(scoutOutcomeTone(opened.run.outcome))}>{scoutRunLine(opened.run, opened.tasks, nowMs)}</Text>
            {opened.run.why ? <Text color={C('error')}>{opened.run.why}</Text> : null}
          </Box>
          {buttonRows([<Button key="scout-run-back" label="Back" hotkey="b" autoFocus onPress={closeRun} />], 'scout-run-buttons')}
          <Box flexDirection="column">
            {heading('Report')}
            {text ? paragraphs(text) : <Text color={C('inactive')}>{opened.run.report ? `(its report file ${opened.run.report} can't be read)` : '(this run reported nothing)'}</Text>}
          </Box>
          {opened.run.report ? (
            <Box flexDirection="column">
              {heading('File')}
              <Text>
                {'  '}
                <Text color={C('autoAccept')}>{opened.run.report}</Text>
              </Text>
            </Box>
          ) : null}
        </Box>
      )
    }
    return (
      <Box flexDirection="column" gap={1}>
        {pageHeader(pane, header)}
        {resetAsk ? (
          <Box key="scout-reset-box" flexDirection="column" borderStyle="round" borderColor={C('warning')} paddingX={1}>
            <Text color={C('warning')}>{resetAsk.text}</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="scout-reset-yes" label="Yes, reset (y)" hotkey="y" autoFocus onPress={resetAsk.yes} />
              <Button key="scout-reset-cancel" label="Cancel (x)" hotkey="x" onPress={resetAsk.no} />
            </Box>
          </Box>
        ) : null}
        <Text color={C('inactive')}>{scoutProjectsLine(sc.projects, pane.v.projects)}</Text>
        {sc.warning || (problem && !sc.running) ? (
          <Box flexDirection="column">
            {sc.warning ? <Text color={C('warning')}>{sc.warning}</Text> : null}
            {problem && !sc.running ? <Text color={C('error')}>{problem}</Text> : null}
          </Box>
        ) : null}

        <Box flexDirection="column">
          {heading('Instructions')}
          {sc.prompt?.trim() ? paragraphs(sc.prompt.trim()) : <Text color={C('inactive')}>(not loaded yet: run /{S.N.name}-scout)</Text>}
        </Box>

        {/* no report text here: a run's report shows on its page (Enter on the run); the newest run is first */}
        <Box key="scout-runs" flexDirection="column">
          {heading('Runs')}
          {shown.length ? <Text color={C('inactive')}>{'  Enter on a run shows its report'}</Text> : <Text color={C('inactive')}>{'  (no runs yet)'}</Text>}
          {shown.map(x => (
            <Button key={row(`scout-run:${x.run.ended}`)} plain label={`run ${scoutRunLine(x.run, x.tasks, nowMs)}`} onPress={showRun(x.run.ended)}>
              <Text color={C(scoutOutcomeTone(x.run.outcome))}>{`  ${scoutRunLine(x.run, x.tasks, nowMs)}`}</Text>
            </Button>
          ))}
        </Box>

        {/* T-686: its Results figures (last 7 days, then in all) in their own section, just before File */}
        {results ? (
          <Box key="scout-results" flexDirection="column">
            {heading('Results')}
            {results.split('\n').map((l, i) => (
              <Text key={`scout-results-${i}`} color={C('inactive')}>{`  ${l}`}</Text>
            ))}
          </Box>
        ) : null}

        <Box flexDirection="column">
          {heading('File')}
          <Text>
            {'  '}
            <Text color={C('autoAccept')}>{file}</Text>
          </Text>
        </Box>
        {footer(scoutKeys(sc.paused === true, sc.running === true, at && at.of > 1 ? navHint('claude') : null), 'scout-keys')}
      </Box>
    )
  }
  /** "New scout": a button, or (once pressed) the box that asks for its name; Enter on it empty, or its Cancel
   *  button (x), leaves it. */
  const newBox = () =>
    S.naming ? (
      <Box flexDirection="column">
        <Input
          key="scout-new-name"
          label="New scout's name"
          placeholder="letters, digits, - and _"
          value={S.naming.name}
          autoFocus
          submitLabel="next"
          onInput={value => void (S.naming && (S.naming.name = value))}
          onSubmit={value => (value.trim() ? act(() => newScout(claudeHost($), value, scouts.map(x => x.name)))() : cancelScoutEdit(claudeHost($)))}
        />
        {S.naming.error ? <Text color={C('error')}>{S.naming.error}</Text> : null}
        <Button key="scout-new-cancel" label="Cancel (x)" hotkey="x" onPress={() => cancelScoutEdit(claudeHost($))} />
        <Text color={C('inactive')}>{boxHint('Enter goes on')}</Text>
      </Box>
    ) : (
      <Button key="scout-new" label="+ New scout" hotkey="n" autoFocus={scouts.length === 0 ? true : undefined} onPress={() => ((S.naming = { name: '', error: '' }), $.ui.invalidate('ui.render'))}>
        <Text color={C('text')}>{'  + New scout'}</Text>
      </Button>
    )
  // the rows: icon, name, how often, state, last report, model; columns that don't fit are left out
  const rows = scoutListRows(scouts, nowMs, width, 2)
  return (
    <Box flexDirection="column">
      {header('scouts')}
      {scouts.length === 0 && scoutHowTo(S.N.name).map((line, i) => <Text color={C(i === 0 ? 'text' : 'inactive')}>{line}</Text>)}
      {newBox()}
      {scouts.length > 0 && <Text key="scouts-blank-top"> </Text>}
      {scouts.map((x, i) => {
        const r = rows[i]!
        return (
          <Button key={row(`scout:${x.name}`)} plain label={`${x.name}: ${scoutRow(x, nowMs).state || 'waiting'}`} autoFocus={i === 0 ? true : undefined} onPress={act(() => ((scoutView.confirmReset = ''), panelValues($).updateScoutOpen(() => x.name)))}>
            <Text color={C(r.tone)}>{`  ${r.icon} `}</Text>
            <Text bold={!x.paused} color={C(x.paused ? 'inactive' : 'claude')}>{r.name}</Text>
            {r.from ? <Text color={C(r.fromTone)}>{r.from}</Text> : null}
            <Text color={C('inactive')}>{r.every}</Text>
            <Text color={C(r.stateTone)}>{r.state}</Text>
            <Text color={C(r.lastTone)}>{r.last}</Text>
            <Text color={C('inactive')}>{r.model}</Text>
          </Button>
        )
      })}
      <Text key="scouts-blank"> </Text>
      <Button key="scouts-back" label="Back (b)" hotkey="b" onPress={act(() => resetPane(claudeHost($), 'tasks'))} />
      {footer(scoutListKeys(), 'scouts-keys')}
    </Box>
  )
}
