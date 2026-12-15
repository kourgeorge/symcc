// The extension's own settings (symcc.<key> in the editor's settings, ../../contract.ts EditorSettings) as the board's
// Settings page reads and changes them: what each one holds when it isn't set, the settings as read from the editor,
// and what the page may write. No vscode here, so the host's tests (src/hosts/vscode/tests/settings.spec.ts) run it.
import type { EditorSettingKey, EditorSettings } from '../../contract'
import { SOURCES } from './find'

/** Each setting with its value when it isn't set, as package.json's contributes.configuration has it. */
export const EDITOR_DEFAULTS: Readonly<EditorSettings> = {
  agents: 'cursor',
  workerAgents: '',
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
}

export const isEditorSettingKey = (key: unknown): key is EditorSettingKey => typeof key === 'string' && Object.prototype.hasOwnProperty.call(EDITOR_DEFAULTS, key)

/** The settings that hold one of a few words, and those words (package.json's enum). */
export const EDITOR_CHOICES: Readonly<Partial<Record<EditorSettingKey, readonly string[]>>> = { source: ['auto', ...Object.keys(SOURCES)] }

/** The settings as read with `get` (the editor's value of symcc.<key>); a value of the wrong kind reads as the default. */
export function editorSettings(get: (key: EditorSettingKey) => unknown): EditorSettings {
  const out = { ...EDITOR_DEFAULTS } as Record<EditorSettingKey, unknown>
  for (const key of Object.keys(EDITOR_DEFAULTS) as EditorSettingKey[]) {
    const v = get(key)
    const d = EDITOR_DEFAULTS[key]
    const words = EDITOR_CHOICES[key]
    if (Array.isArray(d)) out[key] = Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : []
    else if (words) out[key] = typeof v === 'string' && words.includes(v) ? v : d
    else if (typeof v === typeof d) out[key] = v
  }
  return out as EditorSettings
}

/** What the page may write to symcc.`key`: `value` as the setting holds it (text trimmed, a list without its empty lines), or why not. */
export function editorSettingValue(key: unknown, value: unknown): { key: EditorSettingKey; value: string | boolean | string[] } | { why: string } {
  if (!isEditorSettingKey(key)) return { why: `symcc has no setting ${String(key)}` }
  const d = EDITOR_DEFAULTS[key]
  const words = EDITOR_CHOICES[key]
  if (typeof d === 'boolean') return typeof value === 'boolean' ? { key, value } : { why: `symcc.${key} is on or off, not ${JSON.stringify(value)}` }
  if (Array.isArray(d)) return Array.isArray(value) && value.every(f => typeof f === 'string') ? { key, value: value.map(f => f.trim()).filter(Boolean) } : { why: `symcc.${key} is a list of folders, not ${JSON.stringify(value)}` }
  if (words) return typeof value === 'string' && words.includes(value.trim()) ? { key, value: value.trim() } : { why: `symcc.${key} is ${words.slice(0, -1).join(', ')} or ${words.at(-1)}, not ${JSON.stringify(value)}` }
  return typeof value === 'string' ? { key, value: value.trim() } : { why: `symcc.${key} is a text, not ${JSON.stringify(value)}` }
}
