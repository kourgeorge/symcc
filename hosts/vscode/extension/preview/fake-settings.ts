// Demo data for the Settings page and the Guide in the browser preview: the board's settings in the engine's words
// (hooks/core/settings.ts, hooks/core/setting-notes.ts), the built-in roles and task types, two projects, and the
// extension's own settings.
import type { EditorSettings } from '../../contract'
import type { PanelKind, PanelRole, PanelSetting, PanelSettingGroup, PanelSettings } from '../../protocol'

const ROOT = '/home/dana/src/billing-service'
const PLUGIN = '/home/dana/.symcc'

type Board = Record<string, string | string[]>
export const board: Board = {
  mode: 'review',
  max_parallel: '3',
  max_minutes: '45',
  auto_retries: '2',
  enabled: 'on',
  test_commands: ['npm test', 'npm run lint'],
  docs_test_commands: [],
  test_minutes: '10',
  tests_with_changes: 'ask',
  checker: 'on',
  scout_findings: 'auto',
  notify: 'sound 2',
  open_on_start: 'on',
  archive_days: '14',
}

const choices = (pairs: [string, string, string][]) => pairs.map(([value, label, note]) => ({ value, label, note }))
const MODE = choices([
  ['paused', 'paused', 'nothing starts; running work stops'],
  ['review', 'approve merge', 'finished work waits for you to approve'],
  ['auto', 'auto merge', 'finished work that passes merges on its own'],
])
const ONOFF = (on: string, off: string) => choices([['on', 'on', on], ['off', 'off', off]])

type Info = Omit<PanelSetting, 'value' | 'lines' | 'shown' | 'isDefault'>
const INFO: Info[] = [
  { name: 'mode', label: 'Mode', kind: 'mode', about: 'Whether work runs, and whether finished work merges on its own or waits for you.', default: 'auto merge', range: 'paused / approve merge / auto merge', choices: MODE },
  { name: 'max_parallel', label: 'Workers at once', kind: 'number', about: 'How many agents (workers and checkers) run at once: 1-8.', default: '3', range: '1-8', min: 1, max: 8 },
  { name: 'max_minutes', label: 'Time per worker', kind: 'number', about: 'How long a worker runs before symcc asks you for more time: 5-600 minutes.', default: '45', range: '5-600', min: 5, max: 600 },
  { name: 'auto_retries', label: 'Retries on failure', kind: 'number', about: 'How many new tries a task gets on its own after failing tests: 0-10.', default: '2', range: '0-10', min: 0, max: 10 },
  { name: 'enabled', label: 'Symcc on', kind: 'onoff', about: 'Whether symcc works at all in this project.', default: 'on', range: 'on / off', choices: ONOFF('symcc works as normal', 'symcc rests'), ownerOnly: true },
  { name: 'test_commands', label: 'Test commands', kind: 'commands', about: 'Shell commands that must all pass before work is merged: one line, or up to 5 as a list.', default: 'none', range: 'one shell line, or a list of up to 5 lines' },
  { name: 'docs_test_commands', label: 'Docs test commands', kind: 'commands', about: 'Run instead of the test commands when only prose changed, such as a docs link check.', default: 'none', range: 'one shell line, or a list of up to 5 lines' },
  { name: 'test_minutes', label: 'Time per test', kind: 'number', about: 'How long each test command may run before it fails: 1-120 minutes.', default: '10', range: '1-120', min: 1, max: 120 },
  { name: 'tests_with_changes', label: 'Code without tests', kind: 'untested', about: 'What happens to a change that edits code but no test file.', default: 'ask', range: 'off / ask / review', choices: choices([['off', 'off', 'not checked'], ['ask', 'ask', 'it merges, and the lead is told it had no test'], ['review', 'review', 'it waits for your review instead of merging']]) },
  { name: 'checker', label: 'Checker', kind: 'onoff', about: 'Whether a fresh checker tries to break each change before it joins the merge queue.', default: 'off', range: 'off / on', choices: ONOFF('a checker looks at each change first', 'changes go straight on') },
  { name: 'scout_findings', label: 'Scout findings', kind: 'findings', about: 'Where the tasks made from a scout finding go, for scouts without their own choice.', default: 'auto', range: 'auto / backlog', choices: choices([['auto', 'auto', 'the lead decides; a new task goes to todo and runs'], ['backlog', 'backlog', 'a new task waits in the backlog for you']]) },
  { name: 'notify', label: 'Alert', kind: 'notify', about: 'What plays when a task is merged or a worker asks you something.', default: 'sound 2 (else voice if this computer can only speak, else off)', range: 'voice / sound 1 / sound 2 / sound 3 / off', choices: choices([['voice', 'voice', 'says what happened out loud'], ['sound 1', 'sound 1', 'a short chime, sound set 1'], ['sound 2', 'sound 2', 'a short chime, sound set 2'], ['sound 3', 'sound 3', 'a short chime, sound set 3'], ['off', 'off', 'nothing plays']]) },
  { name: 'open_on_start', label: 'Open on start', kind: 'onoff', about: 'Whether the board panel opens when a session starts.', default: 'on', range: 'on / off', choices: ONOFF('the panel opens with the session', 'the panel stays closed') },
  { name: 'archive_days', label: 'Archive after', kind: 'number', about: 'Done and dropped tasks older than this move to the archive: 0-3650 days (0 = never).', default: '14', range: '0-3650 (0 = never)', min: 0, max: 3650 },
]

const GROUPS: [string, string, string[]][] = [
  ['Work', 'How work runs: the mode, how many workers, how long and how often they retry.', ['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled']],
  ['Checks before merging', 'The tests and checks a change passes before it is merged.', ['test_commands', 'docs_test_commands', 'test_minutes', 'tests_with_changes', 'checker']],
  ['Scouts', 'What scouts do with what they find.', ['scout_findings']],
  ['Board and alerts', 'The board panel and how symcc tells you something happened.', ['notify', 'open_on_start', 'archive_days']],
]

const UNIT: Record<string, string> = { max_minutes: ' min', test_minutes: ' min', archive_days: ' days' }
function setting(x: Info): PanelSetting {
  const v = board[x.name] ?? ''
  if (Array.isArray(v)) return { ...x, value: v.join('\n'), lines: v, shown: v.length ? v.join(' · ') : 'none', isDefault: !v.length }
  const label = x.choices?.find(c => c.value === v)?.label
  const isDefault = x.kind === 'mode' ? v === 'auto' : x.name === 'notify' ? v === 'sound 2' : v === x.default
  return { ...x, value: v, shown: label ?? `${v}${UNIT[x.name] ?? ''}`, isDefault }
}
const groups = (): PanelSettingGroup[] => GROUPS.map(([title, hint, names]) => ({ title, hint, settings: names.map(n => setting(INFO.find(i => i.name === n)!)) }))

const role = (name: string, description: string, more: Partial<PanelRole> = {}): PanelRole => ({
  name,
  description,
  skills: [],
  web: false,
  prose: false,
  off: false,
  prompt: `- [ ] Read the task and the files it names\n- [ ] Make the change; keep it to the task's files\n- [ ] Run {test_commands} and fix what fails\n- [ ] Hand back with what you changed and why`,
  source: 'built-in',
  file: `roles/${name}.md`,
  path: `${PLUGIN}/roles/${name}.md`,
  ...more,
})
export let roles: PanelRole[] = [
  role('general', 'a plain worker for any task; use it when no other role fits'),
  role('tester', 'writing or fixing tests - edge cases, error paths, no flaky tests'),
  role('refactor', 'cleaning up code without changing what it does'),
  role('docs', 'documentation - README, guides and comments, in plain English', { model: 'sonnet' }),
  role('security', 'security review and fixes - inputs, secrets, shell commands, permissions', { skills: ['security-review'] }),
  role('researcher', 'finding things out - investigates a question and hands back the answer (an investigation by default), no code changes', { web: true }),
  role('writer', 'plain-English writing - guides, plans, articles and notes; prose only, never code', { web: true, prose: true }),
  role('checker', 'checks a finished change before it merges and tries to break it (used only by the checker setting, never for a task)', { off: true }),
  role('billing', 'changes to money code: integer cents, rounding, tax tables', { source: 'project', file: '.symcc/roles/billing.md', path: `${ROOT}/.symcc/roles/billing.md`, model: 'gpt-5.5', skills: ['money-rules'] }),
]

const kind = (name: string, description: string, more: Partial<PanelKind> = {}): PanelKind => ({
  name,
  description,
  body: 'Say what you changed and how you checked it.',
  off: false,
  source: 'built-in',
  file: `kinds/${name}`,
  path: `${PLUGIN}/hooks/kinds/${name}.ts`,
  ...more,
})
export let kinds: PanelKind[] = [
  kind('change', 'a general coding task (code, tests, config) when no other task type fits (the default)'),
  kind('bug', 'something that works wrongly'),
  kind('feature', 'new behavior for the owner'),
  kind('refactor', 'cleaning up code without changing what it does'),
  kind('docs', 'documentation only'),
  kind('investigation', 'find an answer and hand it back; nothing is merged', { workflow: 'investigation' }),
  kind('errand', 'work outside the project or with nothing to merge (make or tidy files elsewhere such as ~/Desktop, gather, write, run something); ends done with a report', { workflow: 'errand' }),
]

export let projects = [
  { name: 'billing-web', path: '/home/dana/src/billing-web', testCommands: ['npm test'], openTasks: 2 },
  { name: 'tax-tables', path: '/home/dana/src/tax-tables', testCommands: [], openTasks: 0 },
]

export const editor: { version: string; settings: EditorSettings; folders: string[] } = {
  version: '0.2.0',
  settings: {
    agents: 'cursor',
    leadModel: '',
    workerModel: '',
    proxy: '',
    pluginPath: '',
    nodePath: '',
    notify: true,
    'safety.toolList': true,
    'safety.checkCalls': true,
    'safety.undoCheck': true,
    'safety.sandbox': false,
    'safety.sandboxWritable': [],
  },
  folders: [ROOT, '/home/dana/src/billing-web', '/home/dana/src/invoice-pdf'],
}

export const setRoles = (r: PanelRole[]) => void (roles = r)
export const setKinds = (k: PanelKind[]) => void (kinds = k)
export const setProjects = (p: typeof projects) => void (projects = p)

export function settings(agents: { id: string; name: string }): PanelSettings {
  const e = editor.settings
  return {
    groups: groups(),
    roles,
    kinds,
    projects,
    workspace: false,
    root: ROOT,
    safety: { toolList: e['safety.toolList'], checkCalls: e['safety.checkCalls'], undoCheck: e['safety.undoCheck'], sandbox: e['safety.sandbox'] ? 'on' : 'off', writable: e['safety.sandboxWritable'] },
    agents,
  }
}
