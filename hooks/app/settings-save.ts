// Saving settings, for the lead's settings tool (runTool in tools.ts) and the owner (/<name>-settings, the Settings view).
import { settingShown, type SettingsInput, type SettingChange, testMinutesRefusal, isMode, readNotify, notifySet, notifyRefusal, applySettings, applyProjectSettings, testSetsRefusal, type Board, settingSetText, SETTING_NAMES, isScoutFindings, isTestsWithChanges, notifyOf, type TestSet } from '../board'
import { projectNames, projectRefusal } from './git'
import { addProject, changeProjectPath, removeProject } from './projects'
import { scheduleScouts } from './scouts'
import { type Host } from '../host'
import { load, change } from './store'
import { noteForLead, brief, tellLead } from './tell'
import { playable, playSample, playBoardSound } from './voice'
import { pump } from './workers'
import { setBoardMode, setSymcc } from './board-mode'
import { enableHere } from './lead'
import { joinWords, quoted } from '../core/text'
import { MODES, NOTIFY_CHOICES, SCOUT_FINDINGS_CHOICES, TESTS_WITH_CHANGES_CHOICES } from '../core/board-file'
import { str } from './tool-args'

/** What a settings call with the old sound_set is told (T-695: the sound set is part of notify now). */
export const SOUND_SET_GONE = 'there is no sound_set setting any more: use notify "sound 1" to "sound 7"'

/**
 * T-1431: the refusal for a test_* name that is not a setting (the old test list; the tests are test_sets), '' when there is none.
 * It is refused, not dropped, so a call that carries only that name does not look like a plain listing.
 */
export function unknownSetting(a: SettingsInput): string {
  const unknown = Object.keys(a).filter(k => a[k] !== undefined && k.startsWith('test_') && !(SETTING_NAMES as readonly string[]).includes(k))
  return unknown.length ? `Nothing changed: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not ${unknown.length === 1 ? 'a setting' : 'settings'}; settings are: ${SETTING_NAMES.join(', ')}` : ''
}

/**
 * Saves settings for the lead's settings tool and for the owner (/<name>-settings, the Settings
 * view): the same checks and limits (see applySettings). `error` when nothing changed because
 * mode or notify is wrong; `mode` is setBoardMode's answer when the mode was set.
 */
export async function saveSettings($: Host, a: SettingsInput, who: string): Promise<{ error?: string; changes: SettingChange[]; mode?: string }> {
  if (a.mode !== undefined && !isMode(a.mode)) return { error: `mode must be ${joinWords(quoted(MODES), 'or')} (got ${JSON.stringify(a.mode)})`, changes: [] }
  if (a.scout_findings !== undefined && !isScoutFindings(a.scout_findings)) return { error: `scout_findings must be ${joinWords(quoted(SCOUT_FINDINGS_CHOICES), 'or')} (got ${JSON.stringify(a.scout_findings)})`, changes: [] }
  if (a.tests_with_changes !== undefined && !isTestsWithChanges(a.tests_with_changes)) return { error: `tests_with_changes must be ${joinWords(quoted(TESTS_WITH_CHANGES_CHOICES), 'or')} (got ${JSON.stringify(a.tests_with_changes)})`, changes: [] }
  if (a.checker !== undefined && typeof a.checker !== 'boolean' && a.checker !== 'on' && a.checker !== 'off') return { error: `checker must be "off" or "on" (got ${JSON.stringify(a.checker)})`, changes: [] }
  if (a.sound_set !== undefined) return { error: SOUND_SET_GONE, changes: [] }
  const unknown = unknownSetting(a)
  if (unknown) return { error: unknown, changes: [] }
  if (a.test_minutes !== undefined && testMinutesRefusal(a.test_minutes)) return { error: testMinutesRefusal(a.test_minutes), changes: [] }
  if (a.notify !== undefined) {
    const n = readNotify(a.notify)
    if (!n) return { error: `notify must be ${joinWords(quoted(NOTIFY_CHOICES), 'or')} (got ${JSON.stringify(a.notify)})`, changes: [] }
    const refused = notifyRefusal(n, await playable($))
    if (refused) return { error: refused, changes: [] }
  }
  // T-1318: a bad test_sets refuses the whole call, at board level and for a project
  if (a.test_sets !== undefined && testSetsRefusal(a.test_sets, true)) return { error: testSetsRefusal(a.test_sets, true), changes: [] }
  // T-1137: with a project name, test_sets is that project's own (its merges run them); nothing else is set per project
  if (a.project !== undefined || a.path !== undefined) {
    const name = a.project === undefined ? null : (str(a.project)?.trim() ?? '')
    // T-1199: project + path adds the project (or moves its path); project + remove: true takes it out
    // T-1226: a path alone adds it under its folder's name; test_sets may come along with an add
    if (a.remove === true || a.path !== undefined) {
      if (a.remove === true && a.path !== undefined) return { error: 'Nothing changed: give path or remove, not both', changes: [] }
      if (a.path !== undefined && typeof a.path !== 'string') return { error: 'Nothing changed: path must be a full path (text)', changes: [] }
      if (a.remove === true && name === null) return { error: 'Nothing changed: remove needs project', changes: [] }
      const adding = a.remove !== true && (name === null || !projectNames().includes(name))
      if (SETTING_NAMES.some(k => a[k] !== undefined && !(adding && k === 'test_sets'))) return { error: `Nothing changed: with project and path (or remove) give no other setting${adding ? ' than test_sets' : ''}`, changes: [] }
      const r = a.remove === true ? await removeProject($, name as string) : adding ? await addProject($, name, a.path as string, a.test_sets as TestSet[] | undefined) : await changeProjectPath($, name as string, a.path as string)
      if ('error' in r) return { error: r.error, changes: [] }
      // T-1216: a scout's "unknown project" warning follows the project list
      await scheduleScouts($).catch(() => undefined)
      void pump($)
      return { changes: [{ name: 'test_sets', value: r.text, said: r.text, cut: '' }] }
    }
    const refusal = projectRefusal(name ?? '', projectNames())
    if (refusal) return { error: refusal, changes: [] }
    const other = SETTING_NAMES.filter(k => k !== 'test_sets' && a[k] !== undefined)
    if (other.length) return { error: `Nothing changed: with a project only test_sets can be set (not ${other.join(', ')}); set those without project.`, changes: [] }
    if (a.test_sets === undefined) return { error: 'Nothing changed: give test_sets with the project.', changes: [] }
    let text = ''
    await change($, b => {
      const r = applyProjectSettings(b, name ?? '', a)
      text = r.text
      return [r.board, null] as [Board, null]
    })
    return { changes: [{ name: 'test_sets', value: text, said: text, cut: '' }] }
  }
  const changes = await change($, b => {
    const r = applySettings(b, a)
    return [r.board, r.changes] as [Board, SettingChange[]]
  })
  const mode = isMode(a.mode) ? await setBoardMode($, a.mode, who) : undefined
  void pump($)
  return { changes, mode }
}

/** T-970: the settings whose change the lead is told of (ownerSettings): the ones that change the work. */
const WORK_SETTINGS = new Set(['mode', 'max_parallel', 'test_sets', 'test_minutes', 'checker', 'scout_findings', 'max_minutes', 'auto_retries', 'tests_with_changes'])

/** The owner double-clicked the logo: plays this board's notify sound once; `line` says what happened ("sound is off", or what played). */
export async function playOwnerSound($: Host) {
  const b = await load($)
  const r = await playBoardSound($, b.notify)
  return { ...r, line: r.line || `played ${notifyOf(b, await playable($))}` }
}

/** The owner changes settings (/<name>-settings or the Settings view): the answer to show, e.g. "max_parallel set to 5"; the lead is told too. */
export async function ownerSettings($: Host, a: SettingsInput, where: string): Promise<string> {
  // the on/off switch is the owner's alone and works like /<name>-disable and /<name>-enable
  if (typeof a.enabled === 'boolean') {
    const { enabled, ...rest } = a
    // T-880: on goes the same way as /<name>-enable (enableHere): the project AND this window, when it was off here
    const said = enabled ? await enableHere($, t => tellLead($, t)) : await setSymcc($, false)
    return Object.keys(rest).length ? `${said}; ${await ownerSettings($, rest, where)}` : said
  }
  // a double click on the logo (/<name>-settings sound): plays this board's notify sound once, nothing is saved
  if (a.play_sound === true) return (await playOwnerSound($)).line
  const r = await saveSettings($, a, 'you')
  if (r.error) return r.error
  // the owner just picked a sound: play its set's chime once so they hear it
  const n = r.changes.some(c => c.name === 'notify') ? readNotify(a.notify) : null
  const set = n ? notifySet(n) : null
  if (set) void playSample($, set)
  const modeLine = r.mode ? [`mode set to ${settingShown('mode', String(a.mode))}: ${r.mode}`] : []
  const parts = [...r.changes.map(settingSetText), ...modeLine]
  const text = parts.join('; ') || 'nothing changed'
  // T-970: the lead hears only of settings that change the work (not notify, open_on_start, archive_days)
  const told = [...r.changes.filter(c => WORK_SETTINGS.has(c.name)).map(settingSetText), ...modeLine]
  if (told.length) noteForLead(`The owner changed the settings: ${brief(told.join('; '))}`)
  return text
}
