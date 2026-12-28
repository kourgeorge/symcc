// The building blocks of the Settings page: the shared types, the hooks and the controls (text, number, list, select) its sections are made of.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { EditorSettingKey, EditorSettings, EngineState } from '../../contract'
import type { AgentChoice, BoardPage, ModelInfo, PanelSetting, PanelSettingGroup, PanelView } from '../../protocol'
import type { EditorInfo, Lead, Say } from './App'
import { ask, onMessage, tell } from './bridge'
import { Icon } from './parts'
import { Section } from './section'
import { Button, Checkbox, Option, SingleSelect, Textfield, focusMe, valueOf } from './ui'
import { modelOf } from '../../providers'
import { modelGroups } from './models'
import { isWebKey } from '../../../web/web-settings'
import { BOUND_SET } from '../../../web/web-words'

/** The extension's own settings as symcc.* holds them when the owner set none (../package.json). */
export const MACHINE_DEFAULT: Required<EditorSettings> = {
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

/** The ones serve runs with: changing one restarts it, and the workers running stop. */
export const RESTARTS: readonly EditorSettingKey[] = ['agents', 'workerAgents', 'leadModel', 'workerModel', 'proxy', 'pluginPath', 'source', 'nodePath', 'safety.toolList', 'safety.checkCalls', 'safety.undoCheck', 'safety.sandbox', 'safety.sandboxWritable']

/** Each of the extension's settings in the page's words: its label, what it does, and more words for the search. */
export const MACHINE: Record<EditorSettingKey, { label: string; about: string; more?: string }> = {
  agents: { label: 'Lead agents', about: "Whose agents run the lead chat, and workers when Worker agents isn't set.", more: 'sdk provider agents' },
  workerAgents: { label: 'Worker agents', about: 'Whose agents run workers, checkers and scouts whose role or scout names none. Empty: same as Lead agents.', more: 'sdk provider agents' },
  leadModel: { label: 'Lead model', about: "The model the lead chat starts on. The chat's own model menu switches it for this window." },
  workerModel: { label: 'Worker model', about: "The model of the workers whose role names none. A role's own model comes first." },
  proxy: { label: 'Proxy', about: "The proxy symcc's network calls go through, such as http://proxy.example.com:912. Empty: the editor's http.proxy setting, then HTTPS_PROXY." },
  pluginPath: { label: 'Plugin path', about: 'The symcc folder to run: a clone, or an installed copy. Empty: the newest symcc that Claude Code, Copilot CLI or OpenCode installed.', more: 'symcc folder' },
  source: { label: 'Source', about: 'The harness whose symcc runs: the newest one this extension can run, from any harness or from the one named. The plugin path, when set, wins over it.', more: 'harness claude code copilot cli opencode automatic' },
  nodePath: { label: 'Node path', about: "The Node.js to run symcc with, 22.13 or newer. Empty: the editor's own." },
  notify: { label: 'Editor notifications', about: "Show a notification in the editor's corner when something needs you and no board is in view.", more: 'notify' },
  'safety.toolList': { label: 'Tool list', about: "Give Cursor's agents only the tools symcc's work needs.", more: "Off: they get all of the SDK's tools but the few symcc never gives." },
  'safety.checkCalls': { label: 'Check each call', about: 'Check each shell command and file write before it runs.', more: 'Off: they run without that check; the checks when a worker hands back and before a merge stay.' },
  'safety.undoCheck': { label: 'Undo check', about: "Before a worker hands back, have it undo changes outside its task's files.", more: 'Off: it hands back as it is, and the merge refuses a try that changed other files.' },
  'safety.sandbox': { label: 'Sandbox', about: "Run workers' shell commands in the operating system's sandbox, writing only in their own folder and /tmp.", more: 'It limits where they write: they still read the disk and reach the network.' },
  'safety.sandboxWritable': { label: 'More folders the sandbox may write', about: 'Such as tool caches: ~/.npm for npm, ~/.bun/install/cache for bun.' },
}

/** symcc.source's choices (package.json's enum), each with the harness it names. */
export const SOURCES: { value: Value<'source'>; label: string; description: string }[] = [
  { value: 'auto', label: 'Automatic', description: 'The newest symcc this extension can run, from any harness' },
  { value: 'claude-code', label: 'Claude Code', description: 'The newest one Claude Code installed' },
  { value: 'copilot-cli', label: 'Copilot CLI', description: 'The newest one Copilot CLI installed' },
  { value: 'opencode', label: 'OpenCode', description: 'The newest one OpenCode installed, or the clone you linked' },
]

/** The safety switches in the order they act, with which agents each one limits (AgentChoice ids). */
export const SAFETY: { key: 'safety.toolList' | 'safety.checkCalls' | 'safety.undoCheck' | 'safety.sandbox'; live: 'toolList' | 'checkCalls' | 'undoCheck' | 'sandbox'; agents: string[]; who: string }[] = [
  { key: 'safety.toolList', live: 'toolList', agents: ['cursor'], who: "Cursor's agents" },
  { key: 'safety.checkCalls', live: 'checkCalls', agents: ['cursor', 'copilot'], who: "Cursor's and GitHub Copilot's agents" },
  { key: 'safety.undoCheck', live: 'undoCheck', agents: ['cursor', 'copilot'], who: "Cursor's and GitHub Copilot's agents" },
  { key: 'safety.sandbox', live: 'sandbox', agents: ['cursor'], who: "Cursor's agents, on Linux and macOS" },
]

export const CHECKER = 'checker'
export const MAX_COMMANDS = 5
/** How many test sets a board keeps (src/engine/core/settings.ts MAX_TEST_SETS). */
export const MAX_SETS = 10
/** How long a change that restarts serve waits for it to be back before the page stops saying so. */
export const RESTART_WAIT_MS = 20_000
/** How long an answer stays under its control. */
export const SAID_MS = 6000

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export const words = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(' ').toLowerCase()
export const trimPath = (p: string) => p.replace(/[\\/]+$/, '')
export const samePath = (a: string, b: string) => trimPath(a) === trimPath(b)
export const baseName = (p: string) => trimPath(p).split(/[\\/]/).pop() || p
/** The element id of what `key` names on the page (a setting, a role, a section), plain enough for a CSS selector. */
export const domId = (key: string) => `settings-${key.replace(/[^\w-]/g, '-')}`

export type Engine = { state: EngineState['state']; restarts: number }
export type Scope = 'board' | 'machine' | 'secret'

/** What every part of the page reads. */
export type Ctx = {
  view: PanelView
  editor: EditorInfo | null
  lead: Lead
  onSay: Say
  onPage: (page: BoardPage) => void
  engine: Engine
  /** a change that restarts serve went out, and serve is not back yet */
  restarting: boolean
  /** a change that restarts serve went out */
  restarted: () => void
  /** shows the setting with element id settings-`key` and puts the focus in it */
  goTo: (key: string) => void
  /** whether `key` is in what the search finds (everything while there is no search) */
  show: (key: string) => boolean
}

/** The data folder in the project (".symcc"), for the words about where things are kept. */
export const Dir = createContext('.symcc')

/** What the search looks through for one thing on the page; `extra` for a row that adds one, which the count of what it found leaves out. */
export type Entry = { key: string; words: string; extra?: true }
export type Part = { id: string; title: string; group?: PanelSettingGroup; entries: Entry[] }

/** Where serve is: the extension says so as it stops and starts again; `restarts` counts each time it came back. */
export function useEngine(): Engine {
  const [engine, setEngine] = useState<Engine>({ state: 'ready', restarts: 0 })
  useEffect(
    () =>
      onMessage(m => {
        if (m.type === 'engine') setEngine(e => ({ state: m.engine.state, restarts: e.restarts + (m.engine.state === 'ready' && e.state !== 'ready' ? 1 : 0) }))
      }),
    [],
  )
  return engine
}

export type Said = { busy: boolean; text: string; bad?: boolean }

/** How the latest change of one control went: on its way, then serve's answer (gone after a while), or what went wrong; `first`: a line to start with. */
export function useSaid(first: Said | null = null) {
  const [said, setSaid] = useState<Said | null>(first)
  useEffect(() => {
    if (!said || said.busy || said.bad) return
    const t = setTimeout(() => setSaid(s => (s === said ? null : s)), SAID_MS)
    return () => clearTimeout(t)
  }, [said])
  /** shows `p` on its way, then its answer; resolves whether it went through */
  const run = useCallback((p: Promise<string>, busy = 'Saving…'): Promise<boolean> => {
    setSaid({ busy: true, text: busy })
    return p.then(
      t => (setSaid({ busy: false, text: t || 'Saved.' }), true),
      (e: Error) => (setSaid({ busy: false, text: e.message, bad: true }), false),
    )
  }, [])
  return { said, setSaid, run }
}

/** A line that follows a restart of serve: on its way, then `done` once serve is back, or `late` (none: no line) when it doesn't come back in a while. */
export function useRestartSaid(ctx: Ctx, done: string, late: string | null) {
  const { said, setSaid } = useSaid()
  const [from, setFrom] = useState<number | null>(null)
  const { restarts: back, state } = ctx.engine
  useEffect(() => {
    if (from === null) return
    if (back > from) return void (setFrom(null), setSaid({ busy: false, text: done }))
    if (state !== 'ready') setSaid({ busy: true, text: 'Restarting symcc…' })
    const t = setTimeout(() => (setFrom(null), setSaid(late === null ? null : { busy: false, text: late })), RESTART_WAIT_MS)
    return () => clearTimeout(t)
  }, [from, back, state, setSaid, done, late])
  const wait = (text: string) => {
    setFrom(back)
    ctx.restarted()
    setSaid({ busy: true, text })
  }
  return { said, setSaid, wait }
}

/** The value a control shows: the one just sent until what it holds catches up (or a while has passed), else what it holds. */
export function useSent<V>(holds: V): [V, (v: V | null) => void] {
  const [sent, setSent] = useState<{ v: V } | null>(null)
  const key = JSON.stringify(holds)
  useEffect(() => setSent(null), [key])
  useEffect(() => {
    if (!sent) return
    const t = setTimeout(() => setSent(null), 4000)
    return () => clearTimeout(t)
  }, [sent])
  return [sent ? sent.v : holds, useCallback((v: V | null) => setSent(v === null ? null : { v }), [])]
}

/** The line under a control that says how its latest change went; always on the page, so a screen reader hears it change. */
export function SaidLine({ said }: { said: Said | null }) {
  return (
    <div aria-live="polite">
      {said && (
        <p className={`set-said${said.bad ? ' bad' : ''}`}>
          {said.busy && <Icon name="loading" />}
          {said.bad && <Icon name="error" />}
          <span>{said.text.replace(/^symcc: /, '')}</span>
        </p>
      )}
    </div>
  )
}

/** A question before a change that stops work, in VS Code's warning box: what happens, and the two answers. */
export function Confirm({ text, yes, onYes, onNo }: { text: ReactNode; yes: string; onYes: () => void; onNo: () => void }) {
  return (
    <div className="set-confirm" role="group" aria-label={yes}>
      <p>{text}</p>
      <div className="actions">
        <Button onClick={onYes}>{yes}</Button>
        <Button secondary onClick={onNo} ref={focusMe}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/** What a change that restarts serve does to the work running now. */
export const restartWords = (running: number) => `Changing this restarts symcc: ${running === 1 ? 'the running worker stops and its task goes' : `the ${running} running workers stop and their tasks go`} back to the board. Change it?`

/** What updating symcc does to the work running now (Settings → symcc in use, and the header's Update button). */
export const updateWords = (running: number) => `Updating restarts symcc once it worked: ${running === 1 ? 'the running worker stops and its task goes' : `the ${running} running workers stop and their tasks go`} back to the board. Update it?`
/** What reloading symcc from the copy installed does to the work running now (the header's Reload button). */
export const reloadWords = (running: number) => `Reloading restarts symcc: ${running === 1 ? 'the running worker stops and its task goes' : `the ${running} running workers stop and their tasks go`} back to the board. Reload it?`

/* ---------- a setting ---------- */

export const SCOPE: Record<Scope, { word: string; title: (dir: string) => string }> = {
  board: { word: 'Board', title: dir => `Kept in the board's file, ${dir}/board.json: the same in every window on this project` },
  machine: { word: 'This machine', title: () => "Kept in this editor's own settings (symcc.*), not in the project" },
  secret: { word: 'This machine', title: () => "Kept in this editor's secret storage, never in a settings file or the project" },
}

/**
 * A setting as VS Code's Settings editor draws one: its label, where it is kept, what it does, its control and how its
 * latest change went; while it is not at its default, a bar on its left and a Reset.
 * T-2050: one row: the label and what it does on the left, the control on the same line on the right; a `wide` control
 * (a list, links, a note) goes full width under the label instead. `below` (a note, an "are you sure?") goes under the row.
 */
export function Item({ id, label, scope, about, modified = false, reset, resetTitle, flags, said, className = '', wide = false, below, children }: { id: string; label: ReactNode; scope?: Scope; about?: ReactNode; modified?: boolean; reset?: (() => void) | undefined; resetTitle?: string; flags?: ReactNode; said?: Said | null; className?: string; wide?: boolean; below?: ReactNode; children?: ReactNode }) {
  const dir = useContext(Dir)
  return (
    <div className={`set-item${modified ? ' modified' : ''}${className ? ` ${className}` : ''}`} id={domId(id)}>
      <div className={`set-line${wide ? ' wide' : ''}`}>
        <div className="set-say">
          <div className="set-head">
            <span className="set-label">{label}</span>
            {modified && <span className="sr">(changed)</span>}
            {scope && (
              <span className="set-scope" title={SCOPE[scope].title(dir)}>
                {SCOPE[scope].word}
              </span>
            )}
            {flags}
            {modified && reset && (
              <button type="button" className="link set-reset" title={resetTitle} onClick={reset}>
                Reset
              </button>
            )}
          </div>
          {about && <p className="set-about">{about}</p>}
        </div>
        {children && <div className="set-ctl">{children}</div>}
      </div>
      {below && <div className="set-below">{below}</div>}
      <SaidLine said={said ?? null} />
    </div>
  )
}

export type Opt = { value: string; label: string; description?: string | undefined }

/** Opens a select's list upwards when there is no room for it below. */
export const place = (e: { currentTarget: EventTarget }) => {
  const el = e.currentTarget as HTMLElement & { position: 'above' | 'below' }
  el.position = el.getBoundingClientRect().bottom + 250 > window.innerHeight ? 'above' : 'below'
}

/** The value an empty choice ("Default") has inside a select, which takes '' for no choice at all. */
export const NONE = '(none)'

/** VS Code's dropdown, as wide as its longest choice; `combobox` lets the owner type to find a choice, or a value of their own. */
export function Select({ label, value, options, disabled, combobox = false, onChange }: { label: string; value: string; options: Opt[]; disabled?: boolean; combobox?: boolean; onChange: (v: string) => void }) {
  const longest = Math.max(8, ...options.map(o => o.label.length))
  return (
    <SingleSelect
      className="set-select"
      style={{ width: `${Math.min(340, Math.round(longest * 7.4 + (combobox ? 52 : 36)))}px` }}
      label={label}
      aria-label={label}
      value={value || NONE}
      disabled={!!disabled}
      combobox={combobox}
      creatable={combobox}
      filter="contains"
      onFocus={place}
      onPointerDown={place}
      onChange={e => {
        const v = (e.target as HTMLSelectElement).value
        onChange(v === NONE ? '' : v)
      }}
    >
      {options.map(o => (
        <Option key={o.value} value={o.value || NONE} description={o.description ?? ''}>
          {o.label}
        </Option>
      ))}
    </SingleSelect>
  )
}

/** A checkbox; T-2050: on a row with its label on the left it has no text of its own, and `label` names it for a screen reader. */
export function Check({ checked, disabled, label, onChange, children }: { checked: boolean; disabled?: boolean; label?: string; onChange: (on: boolean) => void; children?: ReactNode }) {
  return (
    <Checkbox className="set-check" checked={checked} disabled={!!disabled} {...(label ? { 'aria-label': label } : {})} onChange={e => onChange((e.target as HTMLInputElement).checked)}>
      {children}
    </Checkbox>
  )
}

/** Why `text` can't be the number of a setting from `min` to `max` ('' when it can). */
export function numberProblem(text: string, min?: number, max?: number): string {
  const n = /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN
  if (Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) return ''
  return `Use a whole number${min !== undefined && max !== undefined ? ` from ${min} to ${max}` : min !== undefined ? ` of ${min} or more` : max !== undefined ? ` up to ${max}` : ''}.`
}

/** A number field, saved on Enter or when the focus leaves it; a number out of range says so under it and isn't sent. */
/** T-1520: a one-line text setting (the container image): saved on Enter or leaving the field; "off" for none. */
export function TextField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => setDraft(null), [value])
  const commit = () => {
    if (draft === null) return
    const v = draft.trim() || 'off'
    if (v === value) return setDraft(null)
    onSave(v)
  }
  return <Textfield className="set-text" aria-label={label} value={draft ?? value} onInput={e => setDraft(valueOf(e))} onChange={commit} onKeyDown={e => (e.key === 'Enter' ? commit() : e.key === 'Escape' && setDraft(null))} />
}

export function NumberField({ label, value, min, max, unit, disabled, onSave }: { label: string; value: string; min?: number | undefined; max?: number | undefined; unit?: string; disabled?: boolean; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const sent = useRef<string | null>(null)
  useEffect(() => ((sent.current = null), setDraft(null)), [value])
  const problem = draft === null ? '' : numberProblem(draft, min, max)
  const commit = () => {
    if (draft === null || problem) return
    const v = String(Number(draft.trim()))
    if (v === value) return setDraft(null)
    if (sent.current === v) return
    sent.current = v
    onSave(v)
  }
  return (
    <span className="set-num-wrap">
      <span className="set-num-row">
        <Textfield className="set-num" aria-label={label} value={draft ?? value} invalid={!!problem} disabled={!!disabled} onInput={e => setDraft(valueOf(e))} onChange={commit} onKeyDown={e => (e.key === 'Enter' ? commit() : e.key === 'Escape' && setDraft(null))} />
        {unit && <span className="set-unit">{unit}</span>}
      </span>
      {problem && (
        <span className="set-invalid" role="alert">
          {problem}
        </span>
      )}
    </span>
  )
}

/** A line of text, saved on Enter or when the focus leaves it; Escape puts back what it holds. */
export function TextLine({ label, value, placeholder, mono = false, disabled, onSave }: { label: string; value: string; placeholder?: string; mono?: boolean; disabled?: boolean; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => setDraft(null), [value])
  const commit = () => {
    if (draft === null) return
    if (draft.trim() === value) return setDraft(null)
    onSave(draft.trim())
  }
  return <Textfield className={`set-text${mono ? ' set-mono' : ''}`} aria-label={label} placeholder={placeholder} value={draft ?? value} disabled={!!disabled} onInput={e => setDraft(valueOf(e))} onChange={commit} onKeyDown={e => (e.key === 'Enter' ? commit() : e.key === 'Escape' && setDraft(null))} />
}

/**
 * A list the owner edits in place, like VS Code's list settings: a row per item with Change and Remove, then a field to
 * add one (and a folder picker when `pick` is given); at most `max` items.
 */
export function ListEdit({ items, max, noun, placeholder, disabled, pick, onSave }: { items: string[]; max?: number; noun: string; placeholder: string; disabled?: boolean; pick?: () => Promise<string>; onSave: (next: string[]) => void }) {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<{ at: number; text: string } | null>(null)
  const [problem, setProblem] = useState('')
  const full = max !== undefined && items.length >= max
  const why = (v: string, except = -1) => (!v ? `Type a ${noun} first.` : items.some((x, i) => i !== except && x === v) ? `That ${noun} is in the list already.` : '')
  const add = (raw: string) => {
    const v = raw.trim()
    const no = why(v)
    if (no) return setProblem(no)
    setText('')
    setProblem('')
    onSave([...items, v])
  }
  const change = () => {
    if (!editing) return
    const v = editing.text.trim()
    const no = why(v, editing.at)
    if (no) return setProblem(no)
    setEditing(null)
    setProblem('')
    if (v !== items[editing.at]) onSave(items.map((x, i) => (i === editing.at ? v : x)))
  }
  return (
    <div className="set-list-edit">
      {items.length ? (
        <ul className="set-entries">
          {items.map((x, i) =>
            editing?.at === i ? (
              <li key={i} className="set-entry editing">
                <Textfield className="set-mono" aria-label={`Change the ${noun}`} value={editing.text} ref={focusMe} onInput={e => setEditing({ at: i, text: valueOf(e) })} onKeyDown={e => (e.key === 'Enter' ? change() : e.key === 'Escape' && (setEditing(null), setProblem('')))} />
                <Button onClick={change}>OK</Button>
                <Button secondary onClick={() => (setEditing(null), setProblem(''))}>
                  Cancel
                </Button>
              </li>
            ) : (
              <li key={i} className="set-entry">
                <code title={x}>{x}</code>
                <span className="set-entry-actions">
                  <button type="button" className="icon-btn" title={`Change this ${noun}`} aria-label={`Change ${x}`} disabled={disabled} onClick={() => setEditing({ at: i, text: x })}>
                    <Icon name="edit" />
                  </button>
                  <button type="button" className="icon-btn" title={`Remove this ${noun}`} aria-label={`Remove ${x}`} disabled={disabled} onClick={() => onSave(items.filter((_, j) => j !== i))}>
                    <Icon name="close" />
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="set-empty">None yet.</p>
      )}
      {full ? (
        <p className="set-empty">That's the most there can be: {plural(max ?? 0, noun)}.</p>
      ) : (
        <div className="set-add">
          <Textfield className="set-mono" aria-label={`Add a ${noun}`} placeholder={placeholder} value={text} disabled={!!disabled} onInput={e => (setText(valueOf(e)), setProblem(''))} onKeyDown={e => e.key === 'Enter' && add(text)} />
          <Button secondary disabled={!!disabled} onClick={() => add(text)}>
            Add
          </Button>
          {pick && (
            <Button secondary icon="folder-opened" disabled={!!disabled} onClick={() => void pick().then(p => p && add(p))}>
              Choose…
            </Button>
          )}
        </div>
      )}
      {problem && (
        <p className="set-invalid" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/* ---------- test sets ---------- */

/** One test set (src/engine/core/test-sets.ts TestSet): a name, the files whose change runs it (none: every change), its commands. */
export type TestSet = { name: string; when?: string[]; commands: string[] }
/** A test set as the owner edits it: `when` as typed, the patterns joined by commas. */
export type SetDraft = { name: string; when: string; commands: string[] }

/** The test sets in a test_sets value: its JSON list, '' for none. */
export function setsOf(value: string): TestSet[] {
  try {
    const a: unknown = value ? JSON.parse(value) : []
    return Array.isArray(a) ? (a as TestSet[]) : []
  } catch {
    return []
  }
}
export const draftOf = (s: TestSet): SetDraft => ({ name: s.name, when: (s.when ?? []).join(', '), commands: s.commands })
export function setOf(d: SetDraft): TestSet {
  const when = d.when.split(',').map(w => w.trim()).filter(Boolean)
  return { name: d.name.trim(), ...(when.length ? { when } : {}), commands: d.commands }
}

/** A set's fold title (T-2108): its name ("New set" while it has none), the files that run it ("always": none) and how many commands. */
export function setTitle(d: SetDraft): string {
  const when = d.when.split(',').map(w => w.trim()).filter(Boolean)
  return [d.name.trim() || 'New set', when.length ? `when ${when.join(', ')}` : 'always', d.commands.length ? plural(d.commands.length, 'command') : 'no commands'].join(' · ')
}

/** A set in the editor: its draft and the key its fold is kept under (its saved name; a new set gets one of its own). */
type SetRow = SetDraft & { key: string }
let newSetKeys = 0

/**
 * Test sets, edited as a draft and saved all at once as the JSON list the board keeps ('' for none). T-2108: each set is
 * a fold (section.tsx), closed at first; one just added, or one a problem names, opens. The owner's folds are kept by
 * the set's key through edits, Save and Cancel; a fold a problem opened and the owner closed stays closed for that problem.
 */
export function SetsEdit({ sets, onSave }: { sets: TestSet[]; onSave: (value: string) => void }) {
  const [drafts, setDrafts] = useState<SetRow[] | null>(null)
  // a set's key: true open, false closed, a problem's word closed while that problem stands; none: closed
  const [folds, setFolds] = useState<Record<string, boolean | string>>({})
  const list: SetRow[] = drafts ?? sets.map(s => ({ ...draftOf(s), key: s.name }))
  const put = (i: number, d: SetRow | null) => setDrafts(list.flatMap((x, j) => (j !== i ? [x] : d ? [d] : [])))
  const names = list.map(d => d.name.trim())
  const problem = names.some(n => !n) ? 'Each set needs a name.' : names.some((n, i) => names.indexOf(n) !== i) ? 'Two sets have the same name.' : list.some(d => !d.commands.length) ? 'Each set needs at least one command.' : ''
  const why = (d: SetRow, i: number) => (!names[i] ? 'name' : names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? 'same' : !d.commands.length ? 'commands' : '')
  const isOpen = (d: SetRow, i: number) => {
    const w = why(d, i)
    return w ? folds[d.key] !== w : folds[d.key] === true
  }
  const fold = (d: SetRow, i: number, open: boolean) => setFolds({ ...folds, [d.key]: open || (why(d, i) || false) })
  const add = () => {
    const key = `\0new ${++newSetKeys}`
    setDrafts([...list, { name: '', when: '', commands: [], key }])
    setFolds({ ...folds, [key]: true })
  }
  const save = () => {
    // the folds follow each set to the name it is saved under
    const kept: Record<string, boolean> = {}
    list.forEach(d => {
      if (folds[d.key] === true) kept[d.name.trim()] = true
    })
    setFolds(kept)
    onSave(drafts?.length ? JSON.stringify(drafts.map(setOf)) : '')
    setDrafts(null)
  }
  return (
    <div className="set-list-edit">
      {list.length ? (
        list.map((d, i) => (
          <Section key={i} heading={setTitle(d)} open={isOpen(d, i)} className="set-set-fold" onOpenChange={open => fold(d, i, open)}>
            <div className="set-edit">
              <dl className="set-form">
                <dt>Name</dt>
                <dd>
                  <Textfield className="set-mono" aria-label={`The name of set ${i + 1}`} value={d.name} onInput={e => put(i, { ...d, name: valueOf(e) })} />
                </dd>
                <dt>Runs when</dt>
                <dd>
                  <Textfield className="set-wide set-mono" aria-label={`The files that run set ${i + 1}`} placeholder="site/, docs/" value={d.when} onInput={e => put(i, { ...d, when: valueOf(e) })} />
                  <span className="set-note">A change touches one of these files or folders, joined by commas; empty: always (every change).</span>
                </dd>
                <dt>Commands</dt>
                <dd>
                  <ListEdit items={d.commands} max={MAX_COMMANDS} noun="command" placeholder="Add a command, such as sh src/tests/build-site.sh" onSave={commands => put(i, { ...d, commands })} />
                </dd>
              </dl>
              <div className="set-actions">
                <Button secondary icon="trash" onClick={() => put(i, null)}>
                  Remove the set
                </Button>
              </div>
            </div>
          </Section>
        ))
      ) : (
        <p className="set-empty">None yet: a merge runs the test commands only.</p>
      )}
      <div className="set-actions">
        {list.length < MAX_SETS && (
          <Button secondary icon="add" onClick={add}>
            Add a test set
          </Button>
        )}
        {drafts && (
          <>
            <Button disabled={!!problem} onClick={save}>
              Save the test sets
            </Button>
            <Button secondary onClick={() => setDrafts(null)}>
              Cancel
            </Button>
          </>
        )}
      </div>
      {drafts && problem && (
        <p className="set-invalid" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/* ---------- the board's settings ---------- */

/** The value a board setting holds when the owner set none, from its `default` in the owner's words ("auto merge", "45", "none"). */
export function defaultOf(x: PanelSetting): string | string[] | null {
  if (x.kind === 'sets') return ''
  const d = x.default.trim()
  const c = x.choices?.find(c => c.value === d || c.label === d) ?? x.choices?.find(c => d.startsWith(`${c.value} `) || d.startsWith(`${c.label} `))
  if (c) return c.value
  return x.kind === 'number' ? (/^\d+/.exec(d)?.[0] ?? null) : null
}

export const UNIT: Record<string, string> = { max_minutes: 'minutes', test_minutes: 'minutes', archive_days: 'days' }

/** What switching the board's mode to `to` does, said before it happens. */
export function modeWords(view: PanelView, to: string): string {
  const running = view.counts.running
  const into = view.branch ? ` into ${view.branch}` : ''
  if (to === 'paused') return running ? `${running === 1 ? 'The worker running now stops' : `The ${running} workers running now stop`} at once, and ${running === 1 ? 'its task goes' : 'their tasks go'} back to Up next. Nothing new starts until you switch back.` : 'Nothing new starts until you switch back. You can still approve or reject what waits for review.'
  if (to === 'review') return `Finished tasks wait for you to approve or reject them before they merge${into}.`
  return `Finished tasks that pass their checks merge${into} on their own, without your review.`
}

/** The question a board setting asks before a change that stops or starts work by itself, or null when it asks none. */
export function boardAsks(view: PanelView, x: PanelSetting, value: string | string[]): { text: string; yes: string } | null {
  if (typeof value !== 'string') return null
  if (x.name === 'mode') {
    const to = x.choices?.find(c => c.value === value)?.label ?? value
    return { text: modeWords(view, value), yes: value === 'paused' ? 'Pause the board' : `Switch to ${to}` }
  }
  if (x.name === 'enabled' && value === 'off') return { text: 'Turn symcc off in this project? It rests, and nothing runs, until you turn it on again.', yes: 'Turn symcc off' }
  return null
}

/** One of the board's settings, with the control its kind needs; a change goes to serve, which keeps it in the board's file. */
export function BoardItem({ ctx, x }: { ctx: Ctx; x: PanelSetting }) {
  const holds: string | string[] = x.value
  const [shown, setSent] = useSent<string | string[]>(holds)
  const { said, run } = useSaid()
  const [asking, setAsking] = useState<{ value: string | string[]; text: string; yes: string } | null>(null)
  const send = (value: string | string[]) => {
    setAsking(null)
    setSent(value)
    void run(ask({ type: 'setting', name: x.name, value })).then(ok => ok || setSent(null))
  }
  const change = (value: string | string[]) => {
    if (same(value, holds)) return (setAsking(null), setSent(null))
    const q = boardAsks(ctx.view, x, value)
    return q ? setAsking({ value, ...q }) : send(value)
  }
  const value = asking ? asking.value : shown
  const def = defaultOf(x)
  const unit = UNIT[x.name] ?? (x.shown.startsWith(`${x.value} `) ? x.shown.slice(x.value.length + 1) : '')
  const note = x.choices?.find(c => c.value === value)?.note
  return (
    <Item
      id={`board-${x.name}`}
      label={x.label}
      scope="board"
      about={x.about}
      modified={!x.isDefault}
      reset={def === null ? undefined : () => change(def)}
      resetTitle={`Reset to the default: ${x.default}`}
      flags={
        x.ownerOnly && (
          <span className="set-flag" title="Only you can change this; the lead can't.">
            <Icon name="lock" /> only you
          </span>
        )
      }
      said={said}
      wide={x.kind === 'sets'}
      below={
        (note || asking) && (
          <>
            {note && <p className="set-note">{note}</p>}
            {asking && <Confirm text={asking.text} yes={asking.yes} onYes={() => send(asking.value)} onNo={() => setAsking(null)} />}
          </>
        )
      }
    >
      {x.kind === 'number' ? (
        <NumberField label={x.label} value={typeof value === 'string' ? value : ''} min={x.min} max={x.max} unit={unit} onSave={change} />
      ) : x.kind === 'text' ? (
        <TextField label={x.label} value={typeof value === 'string' ? value : ''} onSave={change} />
      ) : x.kind === 'sets' ? (
        <SetsEdit sets={setsOf(typeof value === 'string' ? value : '')} onSave={change} />
      ) : x.kind === 'onoff' ? (
        <Check label={x.label} checked={value === 'on'} onChange={on => change(on ? 'on' : 'off')} />
      ) : (
        <Select label={x.label} value={typeof value === 'string' ? value : ''} options={(x.choices ?? []).map(c => ({ value: c.value, label: c.label, description: c.note }))} onChange={change} />
      )}
    </Item>
  )
}

/* ---------- the extension's own settings ---------- */

/** What symcc.<key> holds; an extension from before a setting sends none of it, and the page shows its default. */
export type Value<K extends EditorSettingKey> = Required<EditorSettings>[K]
export type Machine<K extends EditorSettingKey> = { value: Value<K>; change: (v: Value<K>) => void }

/**
 * One of the extension's own settings (symcc.<key>): what it holds, and a change the extension writes; one serve runs
 * with restarts it, so while workers run the page asks first, then says when symcc is back.
 */
export function useMachine<K extends EditorSettingKey>(ctx: Ctx, key: K) {
  const holds = (ctx.editor?.settings[key] ?? MACHINE_DEFAULT[key]) as Value<K>
  const [shown, setSent] = useSent<Value<K>>(holds)
  const { said, setSaid, wait } = useRestartSaid(ctx, 'Saved; symcc restarted with it.', 'Saved.')
  const [asking, setAsking] = useState<{ v: Value<K> } | null>(null)
  const restarts = RESTARTS.includes(key)
  const send = (v: Value<K>) => {
    setAsking(null)
    setSent(v)
    tell({ type: 'editor-setting', key, value: v })
    if (restarts) wait('Saved; symcc restarts with it…')
    else setSaid({ busy: false, text: 'Saved.' })
  }
  const change = (v: Value<K>) => {
    if (same(v, holds)) return (setAsking(null), setSent(null))
    if (restarts && ctx.view.counts.running > 0) return setAsking({ v })
    send(v)
  }
  const confirm = asking ? <Confirm text={restartWords(ctx.view.counts.running)} yes="Change and restart" onYes={() => send(asking.v)} onNo={() => setAsking(null)} /> : null
  return { value: asking ? asking.v : shown, change, said, confirm, modified: !same(holds, MACHINE_DEFAULT[key]), reset: () => change(MACHINE_DEFAULT[key]) }
}

/** Whether an editor is behind the page (it picks folders, opens its own Settings, shows its log); the web board has none. */
export const editable = (ctx: Ctx): boolean => !!ctx.editor && !ctx.editor.web
/**
 * Whether machine setting `k` can change here: in an editor, each one; in the web board (T-1843), the ones it keeps in
 * its own settings file (src/hosts/web/web-settings.ts WEB_KEYS).
 */
export const canSet = (ctx: Ctx, k: EditorSettingKey): boolean => !ctx.editor?.bound && (editable(ctx) || (!!ctx.editor?.web && isWebKey(k)))
/** The machine settings as they hold (the editor's, or the web board's own), when the host sent them. */
export const editorSettings = (ctx: Ctx): EditorSettings | undefined => ctx.editor?.settings
/** The web board's line for what only VS Code or Cursor sets. */
export const WEB_ONLY_EDITOR = 'Set in the symcc extension in VS Code or Cursor.'

export const defaultWords = (k: EditorSettingKey) => {
  const d = MACHINE_DEFAULT[k]
  return typeof d === 'boolean' ? (d ? 'on' : 'off') : Array.isArray(d) ? 'none' : d || 'empty'
}

/** T-1987: a setting's value as a bound page shows it, read-only. */
const valueWords = (v: unknown): string =>
  typeof v === 'boolean' ? (v ? 'on' : 'off') : Array.isArray(v) ? v.join(', ') || 'none' : typeof v === 'string' ? v || 'empty' : v === undefined || v === null ? 'empty' : JSON.stringify(v)

/**
 * A setting of the extension's, drawn by `control`; with an extension from before these messages it shows `readOnly`
 * (what the board knows of it) or where to change it instead.
 */
export function MachineItem<K extends EditorSettingKey>({ ctx, k, about = true, wide = false, readOnly, extra, children }: { ctx: Ctx; k: K; about?: boolean; wide?: boolean; readOnly?: ReactNode; extra?: ReactNode; children: (m: Machine<K>) => ReactNode }) {
  const m = useMachine(ctx, k)
  const row = MACHINE[k]
  const can = canSet(ctx, k)
  const below = (extra || m.confirm) && (
    <>
      {extra}
      {m.confirm}
    </>
  )
  return (
    <Item id={`machine-${k}`} label={row.label} scope="machine" about={about || !can ? row.about : undefined} modified={can && m.modified} reset={can ? m.reset : undefined} resetTitle={`Reset to the default: ${defaultWords(k)}`} said={m.said} wide={wide || !can} below={below}>
      {can ? (
        children(m)
      ) : ctx.editor?.bound ? (
        // T-1987: VS Code's value (the front sends its proxy blank, as it may hold a password)
        <p className="set-ro set-ro-line">
          {k !== 'proxy' && <code>{valueWords(m.value)}</code>}
          <span>{BOUND_SET}</span>
        </p>
      ) : ctx.editor?.web ? (
        <p className="set-ro">
          {WEB_ONLY_EDITOR} <code>symcc.{k}</code>
        </p>
      ) : (
        <p className="set-ro">
          {readOnly ?? (
            <>
              Change it in the editor's Settings: <code>symcc.{k}</code>
            </>
          )}
        </p>
      )}
    </Item>
  )
}

/** The SDKs this symcc knows, falling back to what the board's settings reported. */
export function agentChoices(ctx: Ctx): AgentChoice[] {
  if (ctx.lead.agents.list.length) return ctx.lead.agents.list
  const out: AgentChoice[] = []
  for (const a of [ctx.view.settings?.agents, ctx.view.settings?.workerAgents]) if (a && !out.some(x => x.id === a.id)) out.push(a)
  return out
}

export const agentName = (ctx: Ctx, id: string): string => agentChoices(ctx).find(a => a.id === id)?.name ?? id

/** Choices for an SDK/provider dropdown; when `defaultLabel` is given, prepends an empty ("Default") choice. */
export function agentOptions(ctx: Ctx, value: string, defaultLabel?: string, defaultDesc?: string): Opt[] {
  const list = agentChoices(ctx)
  const opts: Opt[] = [
    ...(defaultLabel ? [{ value: '', label: defaultLabel, ...(defaultDesc ? { description: defaultDesc } : {}) }] : []),
    ...list.map(a => ({ value: a.id, label: a.name })),
  ]
  if (value && !opts.some(o => o.value === value)) opts.push({ value, label: value })
  return opts
}

/** Effective SDK id for a worker, role, or scout: its own override -> symcc.workerAgents -> symcc.agents. */
export function effectiveWorkerAgents(ctx: Ctx, override?: string): string {
  const set = editorSettings(ctx)
  return override?.trim() || set?.workerAgents?.trim() || ctx.view.settings?.workerAgents?.id || set?.agents?.trim() || ctx.view.settings?.agents?.id || ctx.lead.agents.current || ''
}

const requestedAgentModels = new Set<string>()

/** Asks serve for `agentId`'s model list once per restart when it isn't cached yet. */
export function useAgentModels(ctx: Ctx, agentId: string | undefined) {
  const id = agentId?.trim() || ''
  const cached = !!(id && (id === ctx.lead.agents.current || ctx.lead.modelsByAgent?.[id]))
  const restarts = ctx.engine.restarts
  useEffect(() => {
    if (!id || cached) return
    const key = `${restarts}:${id}`
    if (requestedAgentModels.has(key)) return
    requestedAgentModels.add(key)
    tell({ type: 'models-for', agents: id })
  }, [id, cached, restarts])
}

/** The cached models for `agentId`, or the lead's list when `agentId` is the lead's SDK (falling back to custom providers while loading). */
export function modelsForAgent(ctx: Ctx, agentId?: string): ModelInfo[] {
  const id = agentId?.trim()
  if (id && ctx.lead.modelsByAgent?.[id]) return ctx.lead.modelsByAgent[id]
  if (!id || id === ctx.lead.agents.current) return ctx.lead.models
  return ctx.lead.models.filter(m => !!m.provider)
}

/**
 * "Default", the account's models for `agentId` (or the lead's SDK), the owner's own after them with their provider's
 * name (two can name a model the same), and the value in use when the list lacks it: one of the owner's (its provider
 * switched off, or a symcc that doesn't list them yet) by its name.
 */
export function modelOptions(ctx: Ctx, value: string, agentId?: string): Opt[] {
  const id = agentId?.trim()
  const defDesc = id === 'cursor' ? "Cursor's own default: Composer 2.5" : id === 'copilot' ? "GitHub Copilot's own default: Auto" : "The agents' own default: Composer 2.5 on Cursor's, Auto on GitHub Copilot's"
  const list: Opt[] = [
    { value: '', label: 'Default', description: defDesc },
    ...modelGroups(modelsForAgent(ctx, id)).flatMap(g => g.models.map(m => (g.provider ? { value: m.id, label: `${m.label} · ${g.provider}`, description: m.id } : { value: m.id, label: m.label, description: m.description ?? m.id }))),
  ]
  if (!value || list.some(o => o.value === value)) return list
  const own = modelOf(value, ctx.editor?.models?.providers ?? [])
  return [...list, own ? { value, label: `${own.model.name || own.model.id} · ${own.provider.name}`, description: own.provider.off ? `${own.provider.name} is switched off under Models` : value } : { value, label: value, description: "Not in this account's list of models" }]
}
