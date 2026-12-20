// T-1843: the web board is a host of its own, with the machine settings the VS Code extension has (../vscode/contract.ts
// EditorSettings), the keys in WEB_KEYS. serve-web.ts keeps them in one small file on this machine
// (~/.symcc/web-settings.json, made on the first change) and runs serve with them; the board's Settings page shows and
// changes them with the extension's own controls (the editor-setting message). No Node here: the webview imports
// WEB_KEYS too.
import type { EditorSettingKey, EditorSettings } from '../vscode/contract'

/** The machine settings the web board keeps and the page may change; the others (which symcc, editor notifications) are the editor's. */
export const WEB_KEYS = ['agents', 'workerAgents', 'leadModel', 'workerModel', 'proxy', 'nodePath', 'safety.toolList', 'safety.checkCalls', 'safety.undoCheck', 'safety.sandbox', 'safety.sandboxWritable'] as const satisfies readonly EditorSettingKey[]
export type WebKey = (typeof WEB_KEYS)[number]
/** What the settings file holds: only the keys set, each as the page wrote it. */
export type WebSettings = Partial<Pick<Required<EditorSettings>, WebKey>>

export const isWebKey = (key: unknown): key is WebKey => typeof key === 'string' && (WEB_KEYS as readonly string[]).includes(key)

/** Whose agents serve runs (main.ts AGENT_CHOICES); '' in the file leaves the choice to the default. */
export const WEB_AGENTS = ['cursor', 'copilot', 'claude'] as const
const BOOLEAN: readonly WebKey[] = ['safety.toolList', 'safety.checkCalls', 'safety.undoCheck', 'safety.sandbox']

/** What the file may hold for `key`: `value` as kept (text trimmed, a list without its empty lines), or why not. */
export function webSettingValue(key: unknown, value: unknown): { key: WebKey; value: string | boolean | string[] } | { why: string } {
  if (!isWebKey(key)) return { why: `the web board keeps no setting ${String(key)}` }
  if (BOOLEAN.includes(key)) return typeof value === 'boolean' ? { key, value } : { why: `${key} is on or off, not ${JSON.stringify(value)}` }
  if (key === 'safety.sandboxWritable')
    return Array.isArray(value) && value.every(f => typeof f === 'string') ? { key, value: value.map(f => f.trim()).filter(Boolean) } : { why: `${key} is a list of folders, not ${JSON.stringify(value)}` }
  if (typeof value !== 'string') return { why: `${key} is a text, not ${JSON.stringify(value)}` }
  const v = value.trim()
  if ((key === 'agents' || key === 'workerAgents') && v && !(WEB_AGENTS as readonly string[]).includes(v)) return { why: `${key} is one of ${WEB_AGENTS.join(', ')}, not ${JSON.stringify(v)}` }
  return { key, value: v }
}

/** The settings in a file's text: each key that holds a value it may hold; anything else (or no JSON) is left out. */
export function parseWebSettings(text: string): WebSettings {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return {}
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
    const ok = webSettingValue(k, v)
    if (!('why' in ok)) out[ok.key] = ok.value
  }
  return out as WebSettings
}

/** The value of `--name` in a command line (the last one wins, as serve reads it), or undefined. */
export function optionOf(args: readonly string[], name: string): string | undefined {
  let v: string | undefined
  for (let i = 0; i < args.length - 1; i++) if (args[i] === `--${name}`) v = args[i + 1]
  return v
}

const SWITCHES: [WebKey, string][] = [
  ['safety.toolList', '--tool-list'],
  ['safety.checkCalls', '--check-calls'],
  ['safety.undoCheck', '--undo-check'],
]

/**
 * serve's command line: `args` (what the command line or /symcc-web gave: --agents is the starting client's, the
 * default) and after them what `set` holds, which wins (serve takes an option's last value). The models, the safety
 * switches and the sandbox go as the extension passes them (extension.ts serveArgs).
 */
export function webServeArgs(set: WebSettings, args: readonly string[], delimiter = ':'): string[] {
  const out = [...args]
  const text = (key: 'agents' | 'workerAgents' | 'leadModel' | 'workerModel', option: string) => {
    const v = set[key]
    if (v) out.push(option, v)
  }
  text('agents', '--agents')
  text('workerAgents', '--worker-agents')
  text('leadModel', '--lead-model')
  text('workerModel', '--worker-model')
  for (const [key, option] of SWITCHES) if (set[key] !== undefined) out.push(option, set[key] ? 'on' : 'off')
  if (set['safety.sandbox'] !== undefined) out.push('--sandbox', set['safety.sandbox'] ? 'on' : 'off')
  const writable = set['safety.sandboxWritable'] ?? []
  if (set['safety.sandbox'] && writable.length) out.push('--sandbox-writable', writable.join(delimiter))
  return out
}

/** Where the lead agents serve runs come from: the settings file, the command line (the starting client's), or neither (Cursor's). */
export type AgentsFrom = 'file' | 'args' | 'none'

/** The lead agents serve runs with `set` after `args`, and where that came from. */
export function webAgents(set: WebSettings, args: readonly string[]): { id: string; from: AgentsFrom } {
  if (set.agents) return { id: set.agents, from: 'file' }
  const a = optionOf(args, 'agents')?.trim()
  return a ? { id: a, from: 'args' } : { id: WEB_AGENTS[0], from: 'none' }
}

/** The line the browser chat says when the agents chosen can't run, or were picked for want of the starting client's; undefined when none is needed. */
export function agentsNote(agents: { id: string; from: AgentsFrom }, env: Record<string, string | undefined>): string | undefined {
  if (agents.id === 'claude' && !env.ANTHROPIC_API_KEY?.trim()) return 'The claude agents need ANTHROPIC_API_KEY; set it, or pick other agents in Settings.'
  if (agents.from === 'none') return "This web board runs Cursor's agents: the client that started it (OpenCode, or a start by hand) has none the web board can run. Pick other agents in Settings."
  return undefined
}

/**
 * The settings as the board's Settings page shows them: the extension's defaults (`defaults`), the models the command
 * line gave, the agents actually used, then what the file holds.
 */
export function shownSettings(defaults: EditorSettings, set: WebSettings, args: readonly string[]): EditorSettings {
  const fromArgs = (name: string) => optionOf(args, name)?.trim() || undefined
  const shown: EditorSettings = { ...defaults, 'safety.sandboxWritable': [...defaults['safety.sandboxWritable']] }
  const argsWorker = fromArgs('worker-agents')
  const argsLead = fromArgs('lead-model')
  const argsWorkerModel = fromArgs('worker-model')
  if (argsWorker) shown.workerAgents = argsWorker
  if (argsLead) shown.leadModel = argsLead
  if (argsWorkerModel) shown.workerModel = argsWorkerModel
  Object.assign(shown, set)
  shown.agents = webAgents(set, args).id
  return shown
}
