// T-1826: a scout's settings, the one list every client's scout edit shows (Claude Code's edit page, OpenCode's
// "Change scout" pick list, VS Code's Settings page): the same names, in the same order, with the same words when one
// is empty. Pause and resume are buttons beside them. A client leaves out Agents when it can't choose them, and
// Projects on a board with none (scoutSettingsFor). No imports but cron: the VS Code webview loads this file too.
import { cronNeverHappens, parseCron } from './cron'

/** A scout setting's id: the front matter part /<name>-scout <name> <id> <value> changes (prompt: the instructions). */
export type ScoutSettingId = 'every' | 'cron' | 'model' | 'agents' | 'findings' | 'projects' | 'prompt'

/** One scout setting: its name on every client, and the words shown when it is empty ('' when it is never empty). */
export type ScoutSetting = { id: ScoutSettingId; label: string; empty: string }

/** A scout's settings, in the order every client shows them. */
export const SCOUT_SETTINGS: readonly ScoutSetting[] = [
  { id: 'every', label: 'How often', empty: '' },
  { id: 'cron', label: 'Cron', empty: 'none' },
  { id: 'model', label: 'Model', empty: "the session's model" },
  { id: 'agents', label: 'Agents', empty: 'default (the worker agents setting)' },
  { id: 'findings', label: 'Findings', empty: 'default (the board setting)' },
  { id: 'projects', label: 'Projects', empty: 'every project' },
  { id: 'prompt', label: 'Instructions', empty: '' },
]

/** The pause and resume buttons' names. */
export const SCOUT_PAUSE_LABEL = { pause: 'Pause', resume: 'Resume' } as const

/** The settings a client shows: Agents only where it can choose them, Projects only on a board with projects (or
 *  when the scout names some, so they can be taken out). */
export function scoutSettingsFor(o: { agents: boolean; projects: boolean }): readonly ScoutSetting[] {
  return SCOUT_SETTINGS.filter(x => (x.id !== 'agents' || o.agents) && (x.id !== 'projects' || o.projects))
}

/** Setting `id`'s name ("How often", "Cron", ...). */
export const scoutSettingLabel = (id: ScoutSettingId): string => SCOUT_SETTINGS.find(x => x.id === id)!.label

/** Setting `id`'s value as shown: `value`, or its empty words when there is none. */
export const scoutSettingValue = (id: ScoutSettingId, value: string | undefined): string => value?.trim() || SCOUT_SETTINGS.find(x => x.id === id)!.empty

/** A cron as typed: spaces collapsed; "" or "none" (any case) is no cron (''). */
export const scoutCronOf = (text: string): string => {
  const t = text.trim().replace(/\s+/g, ' ')
  return /^none$/i.test(t) ? '' : t
}

/** Why cron `cron` (as scoutCronOf gives it) can't be saved, in the lead's scouts tool's words; '' when it can (no cron too). */
export function scoutCronError(cron: string): string {
  if (!cron) return ''
  if (cronNeverHappens(cron)) return `cron ${cron} never happens (no such date); "" removes it`
  if (!parseCron(cron)) return 'cron must be 5 fields (minute hour day-of-month month day-of-week), e.g. 0 9 * * 1-5 for weekdays at 9:00; "" removes it'
  return ''
}
