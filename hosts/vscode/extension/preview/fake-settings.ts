// Demo data for the Settings page and the Guide in the browser preview: the board's settings in the engine's words
// (hooks/core/settings.ts, hooks/core/setting-notes.ts), the built-in roles and task types, two projects, the scouts,
// the extension's own settings, the owner's own model providers and the symcc copies it could run.
import type { ExtensionToWebview, Provider } from '../../contract'
import type { PanelKind, PanelRole, PanelScout, PanelSetting, PanelSettingGroup, PanelSettings } from '../../protocol'
import { providersFrom } from '../../providers'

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
  test_sets: JSON.stringify([{ name: 'docs', when: ['docs/', 'README.md'], commands: ['npm run check-links'] }]),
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
  { name: 'test_sets', label: 'Test sets', kind: 'sets', about: 'Named sets of test commands, each run only when a change touches the files its "when" lists (no "when": always).', default: 'none', range: 'a JSON list of {name, when, commands}' },
  { name: 'test_minutes', label: 'Time per test', kind: 'number', about: 'How long each test command may run before it fails: 1-120 minutes.', default: '10', range: '1-120', min: 1, max: 120 },
  { name: 'tests_with_changes', label: 'Code without tests', kind: 'untested', about: 'What happens to a change that edits code but no test file.', default: 'ask', range: 'off / ask / review', choices: choices([['off', 'off', 'not checked'], ['ask', 'ask', 'it merges, and the lead is told it had no test'], ['review', 'review', 'it waits for your review instead of merging']]) },
  { name: 'checker', label: 'Checker', kind: 'onoff', about: 'Whether a fresh checker tries to break each change before it joins the merge queue.', default: 'off', range: 'off / on', choices: ONOFF('a checker looks at each change first', 'changes go straight on') },
  { name: 'scout_findings', label: 'Scout findings', kind: 'findings', about: 'Where the tasks made from a scout finding go, for scouts without their own choice.', default: 'auto', range: 'auto / backlog', choices: choices([['auto', 'auto', 'the lead decides; a new task goes to todo and runs'], ['backlog', 'backlog', 'a new task waits in the backlog for you']]) },
  { name: 'notify', label: 'Alert', kind: 'notify', about: 'What plays when a task is merged or a worker asks you something.', default: 'sound 2 (else voice if this computer can only speak, else off)', range: 'voice / sound 1 / sound 2 / sound 3 / sound 4 / sound 5 / sound 6 / sound 7 / off', choices: choices([['voice', 'voice', 'says what happened out loud'], ['sound 1', 'sound 1', 'a short chime, sound set 1'], ['sound 2', 'sound 2', 'a short chime, sound set 2'], ['sound 3', 'sound 3', 'a short chime, sound set 3'], ['sound 4', 'sound 4', 'a short chime, sound set 4'], ['sound 5', 'sound 5', 'a short chime, sound set 5'], ['sound 6', 'sound 6', 'a short chime, sound set 6'], ['sound 7', 'sound 7', 'a short chime, sound set 7'], ['off', 'off', 'nothing plays']]) },
  { name: 'open_on_start', label: 'Open on start', kind: 'onoff', about: 'Whether the board panel opens when a session starts.', default: 'on', range: 'on / off', choices: ONOFF('the panel opens with the session', 'the panel stays closed') },
  { name: 'archive_days', label: 'Archive after', kind: 'number', about: 'Done and dropped tasks older than this move to the archive: 0-3650 days (0 = never).', default: '14', range: '0-3650 (0 = never)', min: 0, max: 3650 },
]

const GROUPS: [string, string, string[]][] = [
  ['Work', 'How work runs: the mode, how many workers, how long and how often they retry.', ['mode', 'max_parallel', 'max_minutes', 'auto_retries', 'enabled']],
  ['Checks before merging', 'The tests and checks a change passes before it is merged.', ['test_commands', 'test_sets', 'test_minutes', 'tests_with_changes', 'checker']],
  ['Scouts', 'What scouts do with what they find.', ['scout_findings']],
  ['Board and alerts', 'The board panel and how symcc tells you something happened.', ['notify', 'open_on_start', 'archive_days']],
]

const UNIT: Record<string, string> = { max_minutes: ' min', test_minutes: ' min', archive_days: ' days' }
function setting(x: Info): PanelSetting {
  const v = board[x.name] ?? ''
  if (Array.isArray(v)) return { ...x, value: v.join('\n'), lines: v, shown: v.length ? v.join(' · ') : 'none', isDefault: !v.length }
  if (x.kind === 'sets') {
    const sets: { name: string; when?: string[]; commands: string[] }[] = v ? JSON.parse(v) : []
    return { ...x, value: v, shown: sets.map(s => `${s.name} [${s.when?.join(', ') ?? 'always'}]: ${s.commands.join(' ; ')}`).join(' · ') || 'none', isDefault: !sets.length }
  }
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
  path: `${PLUGIN}/kinds/${name}.ts`,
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

type Symcc = NonNullable<Extract<ExtensionToWebview, { type: 'editor' }>['symcc']>
/** The copies the editor's picker of which symcc to use goes through here, the next one each time. */
export const copies: Symcc[] = [
  { version: '0.6.9', from: 'Claude Code', root: '/home/dana/.claude/plugins/cache/symcc/symcc/0.6.9' },
  { version: '0.6.9', from: 'Copilot CLI', root: '/home/dana/.copilot/installed-plugins/symcc/symcc' },
  { version: '0.6.10', from: 'OpenCode', root: '/home/dana/src/symcc' },
]

/**
 * The owner's own providers as symcc.providers holds them: a vLLM server on this machine, Azure with its key kept,
 * OpenAI with none yet, Ollama switched off, and one a hand edit named wrong, which the extension leaves out.
 */
const written = [
  {
    id: 'lab',
    name: 'Lab vLLM',
    type: 'openai',
    baseUrl: 'http://localhost:8000/v1',
    models: [
      { id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct', name: 'Qwen3 Coder 30B', contextTokens: 262144, outputTokens: 32768 },
      { id: 'openai/gpt-oss-120b', name: 'gpt-oss 120B', contextTokens: 131072, efforts: ['low', 'medium', 'high'] },
    ],
  },
  { id: 'azure', name: 'Azure OpenAI', type: 'azure', baseUrl: 'https://dana-ai.openai.azure.com', models: [{ id: 'gpt-5-mini', name: 'GPT-5 mini', vision: true, efforts: ['low', 'medium', 'high'] }] },
  { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', wireApi: 'responses', models: [{ id: 'gpt-5.1', name: 'GPT-5.1', vision: true, efforts: ['low', 'medium', 'high'] }] },
  { id: 'ollama', name: 'Ollama', type: 'openai', baseUrl: 'http://localhost:11434/v1', models: [{ id: 'llama3.3:70b', name: 'Llama 3.3 70B' }, { id: 'qwen3:32b' }], off: true },
  { id: 'Team Gateway', name: 'Team gateway', type: 'openai', baseUrl: 'https://llm-gateway.example.com/v1', models: [{ id: 'claude-sonnet' }] },
] satisfies (Omit<Provider, 'type'> & { type: string })[]
/** The keys kept in the secret storage, by provider id; the page hears only which providers have one. */
export const secrets = new Set(['azure'])

export const editor: Omit<Extract<ExtensionToWebview, { type: 'editor' }>, 'type'> = {
  version: '0.2.0',
  symcc: copies[0]!,
  models: { ...providersFrom(written), keys: {}, cursorKey: false },
  settings: {
    agents: 'cursor',
    leadModel: '',
    workerModel: '',
    proxy: '',
    pluginPath: '',
    source: 'auto',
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

export let scouts: PanelScout[] = [
  { name: 'test-gaps', summary: 'Looks for modules with no tests and suggests the ones worth covering.', every: 'every day', running: false, paused: false, lastRunMs: Date.now() - 190 * 60_000, nextRunMs: Date.now() + 21 * 3_600_000, everyMinutes: 1440, findings: 'backlog', file: '.symcc/scouts/test-gaps.md' },
  { name: 'secrets', summary: 'Looks for keys and tokens committed by mistake.', every: 'every 2 days', running: true, paused: false, lastRunMs: Date.now() - 2900 * 60_000, everyMinutes: 2880, model: 'gpt-5.5', projects: ['billing-web'], file: '.symcc/scouts/secrets.md' },
]

export const setRoles = (r: PanelRole[]) => void (roles = r)
export const setKinds = (k: PanelKind[]) => void (kinds = k)
export const setProjects = (p: typeof projects) => void (projects = p)

/** A scout's setting as /symcc-scout changes it: paused, every N minutes, its model, findings or projects ('' for none). */
export function setScout(name: string, field: string, value = ''): string {
  const s = scouts.find(x => x.name === name)
  if (!s) throw new Error(`No scout ${name}.`)
  const every = (n: number) => (n === 0 ? 'only when asked' : n % 1440 === 0 ? (n === 1440 ? 'every day' : `every ${n / 1440} days`) : n % 60 === 0 ? (n === 60 ? 'every hour' : `every ${n / 60} hours`) : `every ${n} min`)
  const next: PanelScout = { ...s }
  if (field === 'pause' || field === 'resume') next.paused = field === 'pause'
  else if (field === 'every') (next.everyMinutes = Number(value)), (next.every = every(Number(value)))
  else if (field === 'model') value ? (next.model = value) : delete next.model
  else if (field === 'findings') value === 'auto' || value === 'backlog' ? (next.findings = value) : delete next.findings
  else if (field === 'projects') value ? (next.projects = value.split(',')) : delete next.projects
  scouts = scouts.map(x => (x === s ? next : x))
  const said: Record<string, string> = { pause: 'is paused', resume: 'runs on its timer again', every: `runs ${next.every}`, model: `runs on ${value || 'the default model'}`, findings: `sends its findings to ${value || "the board's default"}`, projects: `looks at ${value ? value.split(',').join(', ') : 'every project'}` }
  return `The scout ${name} ${said[field] ?? 'changed'}.`
}

// ?sandbox=none: the sandbox is asked for and this machine has none; ?safety=old: the tool list is turned off and a
// symcc from before the safety switches keeps them all on
const query = new URLSearchParams(location.search)
const noSandbox = query.get('sandbox') === 'none'
const oldSafety = query.get('safety') === 'old'
if (noSandbox) editor.settings['safety.sandbox'] = true
if (oldSafety) editor.settings['safety.toolList'] = false

// ?models=empty: no providers of the owner's own yet; ?models=none: an extension from before them, which sends none
const ownModels = query.get('models')
if (ownModels === 'none') delete editor.models
if (ownModels === 'empty') editor.models = { providers: [], keys: {}, cursorKey: false, problems: [] }

/** The editor message's models as the extension sends them: which providers have a key kept, never the key. */
export function withKeys(): void {
  const m = editor.models
  if (m) m.keys = Object.fromEntries(m.providers.filter(p => secrets.has(p.id)).map(p => [p.id, true]))
}
withKeys()

export function settings(agents: { id: string; name: string }): PanelSettings {
  const e = editor.settings
  const sandbox = !e['safety.sandbox'] ? 'off' : noSandbox ? 'none' : 'on'
  return {
    groups: groups(),
    roles,
    kinds,
    projects,
    workspace: false,
    root: ROOT,
    safety: { toolList: oldSafety || e['safety.toolList'], checkCalls: oldSafety || e['safety.checkCalls'], undoCheck: oldSafety || e['safety.undoCheck'], sandbox, ...(sandbox === 'none' ? { sandboxWhy: 'bubblewrap (bwrap) is not installed' } : {}), writable: e['safety.sandboxWritable'] },
    agents,
  }
}
