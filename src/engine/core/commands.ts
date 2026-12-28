// The slash commands.
import type { SymccStatus, SymccTask } from '../../types'
import { DEFAULT_NAME } from '../name'
import { type BoardTask, normId } from './board-file'
import { taskPhase } from './phase'
import { type DiffFile, statCount, YOUR_EDITS } from './review'
import { parseSettingsCommand, parseSettingValue, type SettingName, type SettingsInput } from './settings'
import { isObj } from './text'

// ---------------- the slash commands ----------------

/**
 * What a slash command asks for (see parseCommand). Every command starts with the plugin's name:
 * /<name> opens the panel, /<name>-<word> does one thing.
 */
export type Command =
  | { kind: 'open' }
  /** /<name> tasks: the open tasks as text in the chat; never opens the panel */
  | { kind: 'tasks' }
  /** /<name> html: writes the board as a web page and opens it */
  | { kind: 'board'; html: true }
  /** /<name> status (T-902): the Live tab's picture as text in the chat; never opens the panel */
  | { kind: 'status' }
  /** /<name>-scout with no name: opens the panel on the Scouts view and reloads the scout files (a text list with no panel) */
  | { kind: 'scouts' }
  | { kind: 'show'; id: string; page?: number }
  /** /<name>-task T-5 <verb> [...]: one of the task page's actions, as the lead's tools do it (see TASK_VERBS) */
  | { kind: 'task-do'; id: string; verb: TaskVerb; reason?: string; role?: string; on?: boolean; anyway?: boolean }
  | { kind: 'approve'; id: string }
  | { kind: 'reject'; id: string; reason: string }
  | { kind: 'diff'; id: string; file?: string }
  /** /<name>-task T-5 report [N] (T-1972): writes the latest report (or try N's) as a formatted page and opens it */
  | { kind: 'report'; id: string; try?: number }
  | { kind: 'scout'; name: string }
  | { kind: 'scout-pause'; name: string; paused: boolean }
  /** /<name>-scout <name> every N | model M | prompt TEXT: changes one part of the scout's file (model none clears it) */
  | { kind: 'scout-edit'; name: string; field: ScoutEditField; value: string }
  /** /<name>-scout <name> new <instructions>: a new scout (its file), run every NEW_SCOUT_EVERY minutes, as the lead's
   *  scouts tool's add (the name comes first, as in every scout form, so any name works) */
  | { kind: 'scout-new'; name: string; prompt: string }
  /** /<name>-scout <name> remove [yes]: without yes it only asks (as the board's Remove), with yes it deletes the
   *  scout's file as the lead's scouts tool's remove */
  | { kind: 'scout-remove'; name: string; yes: boolean }
  /** T-2014: /<name>-scout <name> reset: removes the project's file of a built-in scout, so the built-in comes back */
  | { kind: 'scout-reset'; name: string }
  /** /<name>-settings roles|types: the Roles or Task types page's table as text */
  | { kind: 'def-list'; def: 'role' | 'kind' }
  /** /<name>-settings role|type <name>: one role or task type in full, as the lead's roles or kinds tool's list with a name */
  | { kind: 'def-show'; def: 'role' | 'kind'; name: string }
  /** /<name>-settings role|type <name> on|off|reset|remove: turns a role or task type on or off, back to the built-in one, or
   *  deletes an added one (the boards ask for a yes first) */
  | { kind: 'def'; def: 'role' | 'kind'; name: string; action: DefAction }
  /** /<name>-settings role|type <name> add: a new role or task type, from the panel's template (NEW_ROLE_TEMPLATE,
   *  NEW_KIND_TEMPLATE); the name comes first, as in every role|type form, so any name works */
  | { kind: 'def-add'; def: 'role' | 'kind'; name: string }
  /** /<name>-settings role|type <name> edit <field> <value>: changes one part of its file (a built-in is copied first);
   *  model, skills and tools "none" clear it */
  | { kind: 'def-edit'; def: 'role' | 'kind'; name: string; field: DefEditField; value: string }
  /** /<name>-settings role|type <name> save {"field":"value",...}: changes several parts at once, as the panel's Save
   *  (one edit of the lead's tool: a bad value saves none of them) */
  | { kind: 'def-save'; def: 'role' | 'kind'; name: string; fields: Partial<Record<DefEditField, string>> }
  /** /<name>-settings git setup: sets up git as the lead's setup_git does (the boards ask for a yes first) */
  | { kind: 'setup-git' }
  /** look at git again (the board's Check again button while git is missing) */
  | { kind: 'check-git' }
  /** /<name>-settings orgmem delete <n> [key]: deletes note n (its place in the file) from organizational memory
   *  (T-619); `key`: the note's check word (orgMemNoteKey), so a number that moved deletes nothing */
  | { kind: 'orgmem-delete'; n: number; key?: string }
  | { kind: 'disable'; here?: boolean }
  | { kind: 'enable' }
  | { kind: 'init' }
  | { kind: 'drive' }
  | { kind: 'help'; topic: string }
  | { kind: 'settings' }
  | { kind: 'set'; setting: SettingName; input: SettingsInput }
  | { kind: 'bad'; message: string }
  /** /<name>-stats, -doctor, -update, -web, -answer: their handlers read their own words; `args` as typed */
  | { kind: OwnArgsWord; args: string }

/** The commands whose handler reads its arguments itself (stats, doctor, web and answer check them there; update takes none). */
export const OWN_ARGS_WORDS = ['stats', 'doctor', 'update', 'web', 'answer'] as const
export type OwnArgsWord = (typeof OWN_ARGS_WORDS)[number]

/** The parts of a scout's file /<name>-scout <name> <part> <value> changes: how often it runs, its agents SDK, its model, its instructions. */
export const SCOUT_EDIT_FIELDS = ['every', 'cron', 'agents', 'model', 'prompt', 'projects'] as const
export type ScoutEditField = (typeof SCOUT_EDIT_FIELDS)[number]

/** How often a scout made with /<name>-scout <name> new runs, in minutes (the panel's new scout starts with it too). */
export const NEW_SCOUT_EVERY = 60

/** What /<name>-settings role|type <name> <action> does to a role or task type. */
export const DEF_ACTIONS = ['on', 'off', 'reset', 'remove'] as const
export type DefAction = (typeof DEF_ACTIONS)[number]

/** The parts of a role's or kind's file /<name>-settings role|type <name> edit <field> <value> changes (the lead's
 *  roles and task types tools' fields, in the order the edit pages show them). */
export const ROLE_EDIT_FIELDS = ['description', 'agents', 'model', 'skills', 'tools', 'code', 'checklist'] as const
export const KIND_EDIT_FIELDS = ['description', 'workflow', 'body'] as const
export type DefEditField = (typeof ROLE_EDIT_FIELDS)[number] | (typeof KIND_EDIT_FIELDS)[number]
/** The fields whose value "none" clears them (a list, the agents SDK or the model). */
export const CLEARED_BY_NONE: readonly DefEditField[] = ['agents', 'model', 'skills', 'tools']
/** The fields of a role or a kind. */
export const defEditFields = (def: 'role' | 'kind'): readonly DefEditField[] => (def === 'role' ? ROLE_EDIT_FIELDS : KIND_EDIT_FIELDS)

/** The usage line of /<name>-settings role|type. */
export const defUsage = (def: 'role' | 'kind', name: string = DEFAULT_NAME, word = def === 'kind' ? 'type' : 'role') =>
  `/${name}-settings ${word}s (all of them); /${name}-settings ${word} <name> (one in full); /${name}-settings ${word} <name> on, off, reset or remove; /${name}-settings ${word} <name> add (a new one); /${name}-settings ${word} <name> edit ${defEditFields(def).join('|')} <value>; or /${name}-settings ${word} <name> save {"<field>":"<value>",...}`

/** The fields of a save's JSON text (`{"description":"...","tools":"web"}`), or null when it is not an object of
 *  known fields with text values, or it empties the description. */
export function defSaveFields(def: 'role' | 'kind', text: string): Partial<Record<DefEditField, string>> | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(raw)) return null
  const out: Partial<Record<DefEditField, string>> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!defEditFields(def).includes(k as DefEditField) || typeof v !== 'string') return null
    out[k as DefEditField] = v
  }
  if (!Object.keys(out).length || (out.description !== undefined && !out.description.trim())) return null
  return out
}

/** What /<name>-task T-5 <verb> does to the task (each the same as the lead's tool): pause, resume, retry, drop
 *  [reason], merged (its work is already merged outside the board), review on|off (needs_review), stash (to the
 *  backlog), todo (out of the backlog), role <name>, analyze (an answered investigation: Done, and the lead is asked to analyze its answer), note (an
 *  answered investigation: Done and keep it as a note in the repo),
 *  run [anyway] (T-954: Run now; anyway = "Start anyway" when it waits on unfinished tasks). */
export const TASK_VERBS = ['pause', 'resume', 'retry', 'drop', 'merged', 'review', 'stash', 'todo', 'role', 'analyze', 'note', 'run'] as const
export type TaskVerb = (typeof TASK_VERBS)[number]

/** The usage line of /<name>-task. */
export const taskUsage = (name: string = DEFAULT_NAME) => `/${name}-task T-3 (open it), or /${name}-task T-3 approve|reject <reason>|diff [file]|report [N]|pause|resume|retry|drop [reason]|merged|review on|off|stash|todo|role <name>|analyze|note|run [anyway]`

/** The words after the plugin's name, one per command: /<name>-task, /<name>-scout, ... */
export const COMMAND_WORDS = ['task', 'scout', 'settings', 'help', 'disable', 'enable', 'init', 'drive', ...OWN_ARGS_WORDS] as const

/** Every slash command's name (without the slash): "<name>" and "<name>-<word>". */
export const commandNames = (name: string = DEFAULT_NAME): string[] => [name, ...COMMAND_WORDS.map(w => `${name}-${w}`)]

const isId = (s: string | undefined) => !!s && /^t-?\d+$/i.test(s)

/**
 * Reads a slash command: `command` is its name without the slash ("symcc-task"), `args` the
 * words after it. null when the
 * command is not one of this plugin's. Wrong use gives `bad` with a short usage line.
 */
export function parseCommand(command: string, args: string, name: string = DEFAULT_NAME): Command | null {
  const s = String(args ?? '').trim()
  const words = s ? s.split(/\s+/) : []
  const id = words[0]
  const use = (text: string): Command => ({ kind: 'bad', message: `Use: ${text}` })
  const c = String(command ?? '').trim().replace(/^\//, '')
  if (c === name) {
    if (!s) return { kind: 'open' }
    if (s === 'html') return { kind: 'board', html: true }
    if (s === 'tasks') return { kind: 'tasks' }
    if (s === 'status') return { kind: 'status' }
    return use(`/${name} (open the board), /${name} html, /${name} tasks or /${name} status, or /${name}-help for every command`)
  }
  if (!c.startsWith(`${name}-`)) return null
  switch (c.slice(name.length + 1)) {
    case 'task': {
      if (!isId(id)) return use(taskUsage(name))
      if (words.length === 1) return { kind: 'show', id: normId(id!) }
      const w1 = words[1]!.toLowerCase()
      if (w1 === 'more' && words.length === 2) return { kind: 'show', id: normId(id!), page: 2 }
      if (w1 === 'page' && words.length === 3 && /^\d+$/.test(words[2]!) && Number(words[2]) >= 1) return { kind: 'show', id: normId(id!), page: Number(words[2]) }
      if (w1 === 'approve') return words.length === 2 ? { kind: 'approve', id: normId(id!) } : use(`/${name}-task ${normId(id!)} approve`)
      if (w1 === 'reject') {
        const reason = s.replace(/^\S+\s+\S+\s*/, '').trim()
        return reason ? { kind: 'reject', id: normId(id!), reason } : { kind: 'bad', message: `Say why, so the next worker knows what to fix: /${name}-task ${normId(id!)} reject <reason>` }
      }
      if (w1 === 'diff') {
        const file = s.replace(/^\S+\s+\S+\s*/, '').trim()
        return file ? { kind: 'diff', id: normId(id!), file } : { kind: 'diff', id: normId(id!) }
      }
      if (w1 === 'report') {
        if (words.length === 2) return { kind: 'report', id: normId(id!) }
        const n = /^(?:try-?)?(\d+)$/i.exec(words[2] ?? '')
        return words.length === 3 && n && Number(n[1]) >= 1 ? { kind: 'report', id: normId(id!), try: Number(n[1]) } : use(`/${name}-task ${normId(id!)} report [N]`)
      }
      const verb = w1 as TaskVerb
      if (!TASK_VERBS.includes(verb)) return use(taskUsage(name))
      const rest = s.replace(/^\S+\s+\S+\s*/, '').trim()
      const at = { kind: 'task-do' as const, id: normId(id!), verb }
      if (verb === 'drop') return rest ? { ...at, reason: rest } : at
      if (verb === 'run') return words.length === 2 ? at : words.length === 3 && words[2]!.toLowerCase() === 'anyway' ? { ...at, anyway: true } : use(`/${name}-task ${at.id} run [anyway]`)
      if (verb === 'role') return words.length === 3 ? { ...at, role: words[2]! } : use(`/${name}-task ${at.id} role <name>`)
      if (verb === 'review') {
        const on = (words[2] ?? '').toLowerCase()
        return words.length === 3 && (on === 'on' || on === 'off') ? { ...at, on: on === 'on' } : use(`/${name}-task ${at.id} review on|off`)
      }
      return words.length === 2 ? at : use(taskUsage(name))
    }
    case 'scout': {
      if (!words.length) return { kind: 'scouts' }
      if (words.length === 1) return { kind: 'scout', name: id! }
      if (words.length === 2 && /^(pause|resume)$/i.test(words[1]!)) return { kind: 'scout-pause', name: id!, paused: words[1]!.toLowerCase() === 'pause' }
      if (words.length === 2 && /^reset$/i.test(words[1]!)) return { kind: 'scout-reset', name: id! }
      const field = (words[1] ?? '').toLowerCase() as ScoutEditField
      if (field === ('remove' as string) && (words.length === 2 || (words.length === 3 && words[2]!.toLowerCase() === 'yes'))) return { kind: 'scout-remove', name: id!, yes: words.length === 3 }
      // <name> new <instructions>: the name comes first, so a new scout may have any name
      if (words.length >= 3 && field === ('new' as string)) return { kind: 'scout-new', name: id!, prompt: s.replace(/^\S+\s+\S+\s*/, '').trim() }
      if (words.length >= 3 && SCOUT_EDIT_FIELDS.includes(field)) {
        // the value is the rest of the text as typed (the instructions keep their spacing)
        const value = s.replace(/^\S+\s+\S+\s*/, '').trim()
        return { kind: 'scout-edit', name: id!, field, value: (field === 'model' || field === 'cron' || field === 'agents') && value.toLowerCase() === 'none' ? '' : value }
      }
      return use(`/${name}-scout <name> (run it now), /${name}-scout <name> pause, or /${name}-scout <name> resume; to change it: /${name}-scout <name> every <minutes>, cron <5 fields|none>, agents <sdk|none>, model <model|none>, projects <names|none> or prompt <instructions>; a new one: /${name}-scout <name> new <instructions>; to delete it: /${name}-scout <name> remove; a built-in one back as it comes: /${name}-scout <name> reset`)
    }
    case 'settings': {
      const defWord = (id ?? '').toLowerCase()
      if (words.length === 1 && (defWord === 'roles' || defWord === 'types')) return { kind: 'def-list', def: defWord === 'types' ? 'kind' : 'role' }
      if (defWord === 'role' || defWord === 'type') {
        const def: 'role' | 'kind' = defWord === 'type' ? 'kind' : 'role'
        if (words.length === 2) return { kind: 'def-show', def, name: words[1]! }
        const action = (words[2] ?? '').toLowerCase()
        if (words.length === 3 && DEF_ACTIONS.includes(action as DefAction)) return { kind: 'def', def, name: words[1]!, action: action as DefAction }
        if (words.length === 3 && action === 'add') return { kind: 'def-add', def, name: words[1]! }
        if (words.length >= 4 && action === 'save') {
          const fields = defSaveFields(def, s.replace(/^\S+\s+\S+\s+\S+\s*/, '').trim())
          return fields ? { kind: 'def-save', def, name: words[1]!, fields } : use(defUsage(def, name))
        }
        const field = (words[3] ?? '').toLowerCase() as DefEditField
        if (words.length >= 4 && action === 'edit' && defEditFields(def).includes(field)) {
          // the value is the rest of the text as typed (a checklist keeps its lines)
          const value = s.replace(/^\S+\s+\S+\s+\S+\s+\S+\s*/, '').trim()
          if (field === 'description' && !value) return use(`/${name}-settings ${defWord} ${words[1]} edit description <a few words>`)
          return { kind: 'def-edit', def, name: words[1]!, field, value: CLEARED_BY_NONE.includes(field) && value.toLowerCase() === 'none' ? '' : value }
        }
        return use(defUsage(def, name))
      }
      // T-1361: /<name>-settings project <name> test_sets <JSON|none>: one project's own test sets (the Test sets page's save);
      if (defWord === 'project') {
        const rest = s.replace(/^\S+\s+\S+\s+\S+\s*/, '').trim()
        const which = (words[2] ?? '').toLowerCase()
        if (words.length >= 4 && which === 'test_sets') {
          const r = parseSettingValue(which, rest)
          return r.ok ? { kind: 'set', setting: which, input: { project: words[1]!, ...r.input } } : { kind: 'bad', message: r.message }
        }
        return use(`/${name}-settings project <name> test_sets <JSON list or none>`)
      }
      // /<name>-settings sound: plays this board's notify sound once (a double click on the logo of a board that can't play it itself)
      if (defWord === 'sound' && words.length === 1) return { kind: 'set', setting: 'notify', input: { play_sound: true } }
      // T-2133: /<name>-settings sound page: the web board's logo; the engine says which sound and the browser plays it
      if (defWord === 'sound' && words.length === 2 && words[1]!.toLowerCase() === 'page') return { kind: 'set', setting: 'notify', input: { play_sound: 'page' } }
      if (defWord === 'git') return words.length === 2 && words[1]!.toLowerCase() === 'check' ? { kind: 'check-git' } : words.length === 2 && words[1]!.toLowerCase() === 'setup' ? { kind: 'setup-git' } : use(`/${name}-settings git setup (git init on main if there is no repo, a .gitignore and a first commit; never pushes), or /${name}-settings git check (look at git again)`)
      if (defWord === 'orgmem') {
        const n = Number(words[2])
        const key = words[3]
        const ok = (words.length === 3 || (words.length === 4 && /^[0-9a-f]{6}$/i.test(key ?? ''))) && (words[1] ?? '').toLowerCase() === 'delete' && Number.isInteger(n) && n > 0
        return ok ? { kind: 'orgmem-delete', n, ...(key ? { key: key.toLowerCase() } : {}) } : use(`/${name}-settings orgmem delete <n> (n: the note's number on the Organizational memory page)`)
      }
      return parseSettingsCommand(s, name)
    }
    case 'help':
      return { kind: 'help', topic: s }
    case 'disable':
      if (s.toLowerCase() === 'here') return { kind: 'disable', here: true }
      return s ? use(`/${name}-disable [here] (turn ${name} off entirely, or only in this window; /${name}-enable turns it back on)`) : { kind: 'disable' }
    case 'enable':
      return s ? use(`/${name}-enable (turn ${name} on in this window)`) : { kind: 'enable' }
    case 'init':
      return s ? use(`/${name}-init (set up ${name} in this folder; set up git afterwards with the board's Set up git button, /${name}-settings git setup, or ask the lead)`) : { kind: 'init' }
    case 'drive':
      return s ? use(`/${name}-drive (make this session drive the board)`) : { kind: 'drive' }
    case 'stats':
    case 'doctor':
    case 'update':
    case 'web':
    case 'answer':
      return { kind: c.slice(name.length + 1) as OwnArgsWord, args: String(args ?? '') }
  }
  return null
}

/** The changed files as text lines for /<name>-task T-5 diff: "src/engine/board.ts  +12 -3", then a total. */
export function statText(id: string, files: DiffFile[], name: string = DEFAULT_NAME): string {
  if (!files.length) return `${id} has no changes against the target branch.`
  const w = Math.max(...files.map(f => f.file.length))
  const add = files.reduce((n, f) => n + f.added, 0)
  const del = files.reduce((n, f) => n + f.removed, 0)
  return [`${id} changes ${files.length} ${files.length === 1 ? 'file' : 'files'} (+${add} -${del})${files.some(f => f.edited) ? ` ${YOUR_EDITS}` : ''}:`, ...files.map(f => `  ${f.file.padEnd(w)}  ${statCount(f)}`), `One file in full: /${name}-task ${id} diff <file>`].join('\n')
}

/** Where the review/waiting/failed tasks go in the panel's list: those first (in this order), the rest after. */
export const NEEDS_YOU: SymccStatus[] = ['review', 'waiting', 'failed']

/** A task being worked on whose worker ran over its time limit while the owner is asked "give it more time?" (time_ask set). */
export const asksMoreTime = (t: Pick<SymccTask, 'status'> & Pick<BoardTask, 'live'>): boolean => t.status === 'doing' && !!t.live?.time_ask

/** Whether it is the owner's turn on task `t`: it is in review, waiting or failed (NEEDS_YOU) and no approve of it runs
 *  at `nowMs` (approveRunning: prep, in line, test, merge). The lists show such a task's title in bold; VS Code shows how
 *  long it has waited. */
export const ownersTurn = (t: Pick<SymccTask, 'status'> & Pick<BoardTask, 'live'>, nowMs: number = Date.now()): boolean => {
  const w = taskPhase(t, nowMs).waitsFor
  return !!w && w !== 'time'
}

/** Whether a task needs the owner: its owner's turn (ownersTurn), or a running task asking for more time. A task
 *  in review (or waiting) whose approve runs at `nowMs` does not: it is listed and counted with the running tasks
 *  until the approve ends. */
export const needsYou = (t: Pick<SymccTask, 'status'> & { time_ask?: string } & Pick<BoardTask, 'live'>, nowMs: number = Date.now()): boolean =>
  ownersTurn(t, nowMs) || asksMoreTime(t)

/** The lead's line after the owner answered task `t`'s question with `answer` on a board panel. */
export const answeredLeadLine = (t: { id: string }, answer: string, brief: (s: string) => string = s => s): string => `The owner answered ${t.id} ("${brief(answer)}"); it went back to work.`

/** For the panel: tasks that need the owner (see needsYou) first, the rest keep their order. A task asking for
 *  more time sorts with the waiting ones (both wait for an answer). */
export function needsYouFirst<T extends Pick<SymccTask, 'status'> & { time_ask?: string }>(tasks: T[]): T[] {
  const rank = (t: T) => {
    const i = NEEDS_YOU.indexOf(asksMoreTime(t) ? 'waiting' : t.status)
    return i < 0 ? NEEDS_YOU.length : i
  }
  return tasks.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([t]) => t)
}
