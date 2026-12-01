// The Settings page: every setting of the board, its roles, task types, projects and scouts, and the extension's own,
// in one place, drawn like VS Code's Settings editor: a search box over a table of contents and the sections, each
// setting a block with its label, where it is kept, what it does and its control, and VS Code's bar beside it while it
// is not at its default. The board's settings go to serve, which keeps them in the board's file; the extension's own
// (symcc.*) go to the extension, which restarts serve when serve runs with them.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { EditorSettingKey, EditorSettings, EngineState } from '../../contract'
import type { AgentChoice, BoardPage, DefFields, ModelInfo, PanelKind, PanelProject, PanelRole, PanelScout, PanelSetting, PanelSettingGroup, PanelView } from '../../protocol'
import type { EditorInfo, Lead, Say } from './App'
import { ask, onMessage, tell } from './bridge'
import { Icon } from './parts'
import { Button, Checkbox, Option, SingleSelect, Textarea, Textfield, focusMe, valueOf } from './ui'
import './settings.css'

/** The page's sections in order; the `section` prop names one to show. */
export type SettingsSection = 'agents' | 'work' | 'checks' | 'roles' | 'kinds' | 'projects' | 'scouts' | 'safety' | 'alerts' | 'advanced'

const TITLES: Record<SettingsSection, string> = {
  agents: 'Agents',
  work: 'Work',
  checks: 'Checks before merging',
  roles: 'Roles',
  kinds: 'Task types',
  projects: 'Projects',
  scouts: 'Scouts',
  safety: 'Safety',
  alerts: 'Board and alerts',
  advanced: 'Connection and advanced',
}

/** The section each of the board's setting groups goes in, found by a setting it holds; a group none of these names gets a section of its own. */
const GROUP_AT: Record<string, SettingsSection> = { mode: 'work', max_parallel: 'work', max_minutes: 'work', test_commands: 'checks', tests_with_changes: 'checks', checker: 'checks', scout_findings: 'scouts', notify: 'alerts', archive_days: 'alerts', open_on_start: 'alerts' }

/** The extension's own settings as symcc.* holds them when the owner set none (../package.json). */
const MACHINE_DEFAULT: Required<EditorSettings> = {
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
}

/** The ones serve runs with: changing one restarts it, and the workers running stop. */
const RESTARTS: readonly EditorSettingKey[] = ['agents', 'leadModel', 'workerModel', 'proxy', 'pluginPath', 'source', 'nodePath', 'safety.toolList', 'safety.checkCalls', 'safety.undoCheck', 'safety.sandbox', 'safety.sandboxWritable']

/** Each of the extension's settings in the page's words: its label, what it does, and more words for the search. */
const MACHINE: Record<EditorSettingKey, { label: string; about: string; more?: string }> = {
  agents: { label: 'Agents', about: 'Whose agents run the lead chat and the workers.' },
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
const SOURCES: { value: Value<'source'>; label: string; description: string }[] = [
  { value: 'auto', label: 'Automatic', description: 'The newest symcc this extension can run, from any harness' },
  { value: 'claude-code', label: 'Claude Code', description: 'The newest one Claude Code installed' },
  { value: 'copilot-cli', label: 'Copilot CLI', description: 'The newest one Copilot CLI installed' },
  { value: 'opencode', label: 'OpenCode', description: 'The newest one OpenCode installed, or the clone you linked' },
]

/** The safety switches in the order they act, with which agents each one limits (AgentChoice ids). */
const SAFETY: { key: 'safety.toolList' | 'safety.checkCalls' | 'safety.undoCheck' | 'safety.sandbox'; live: 'toolList' | 'checkCalls' | 'undoCheck' | 'sandbox'; agents: string[]; who: string }[] = [
  { key: 'safety.toolList', live: 'toolList', agents: ['cursor'], who: "Cursor's agents" },
  { key: 'safety.checkCalls', live: 'checkCalls', agents: ['cursor', 'copilot'], who: "Cursor's and GitHub Copilot's agents" },
  { key: 'safety.undoCheck', live: 'undoCheck', agents: ['cursor', 'copilot'], who: "Cursor's and GitHub Copilot's agents" },
  { key: 'safety.sandbox', live: 'sandbox', agents: ['cursor'], who: "Cursor's agents, on Linux and macOS" },
]

/** How a task type's workflow runs (hooks/core/workflows.ts summaries). */
const WORKFLOW: Record<string, string> = {
  code: 'the worker changes project files; then the optional check, the tests and the merge',
  investigation: 'the worker finds an answer and hands it back; nothing is committed or merged, and you read it',
  errand: 'work outside the project or with nothing to merge; the task ends done when the worker hands back',
}
const WORKFLOW_ICON: Record<string, string> = { code: 'git-merge', investigation: 'search', errand: 'checklist' }

/** The roles and task types that are always on (hooks/core/roles.ts, kinds.ts), and the role only the Checker setting uses. */
const ALWAYS_ON: Record<'role' | 'kind', string[]> = { role: ['general'], kind: ['change', 'investigation'] }
const CHECKER = 'checker'
const MAX_COMMANDS = 5
/** How many test sets a board keeps (hooks/core/settings.ts MAX_TEST_SETS). */
const MAX_SETS = 10
/** A role's or task type's name (hooks/core/def-files.ts DEF_NAME), and a project's (hooks/core/board-file.ts isProjectName). */
const DEF_NAME = /^[A-Za-z0-9_-]{1,64}$/
const PROJECT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/

/** How long a change that restarts serve waits for it to be back before the page stops saying so. */
const RESTART_WAIT_MS = 20_000
/** How long an answer stays under its control. */
const SAID_MS = 6000

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const words = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(' ').toLowerCase()
const trimPath = (p: string) => p.replace(/[\\/]+$/, '')
const samePath = (a: string, b: string) => trimPath(a) === trimPath(b)
const baseName = (p: string) => trimPath(p).split(/[\\/]/).pop() || p
/** The element id of what `key` names on the page (a setting, a role, a section), plain enough for a CSS selector. */
const domId = (key: string) => `settings-${key.replace(/[^\w-]/g, '-')}`

type Engine = { state: EngineState['state']; restarts: number }
type Scope = 'board' | 'machine'

/** What every part of the page reads. */
type Ctx = {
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
const Dir = createContext('.symcc')

/** What the search looks through for one thing on the page; `extra` for a row that adds one, which the count of what it found leaves out. */
type Entry = { key: string; words: string; extra?: true }
type Part = { id: string; title: string; group?: PanelSettingGroup; entries: Entry[] }

/** The sections the page has, each with what the search looks through: one entry per setting, role, task type, project or scout. */
function partsOf(view: PanelView, editor: EditorInfo | null, lead: Lead): Part[] {
  const s = view.settings
  const placed = new Map<string, PanelSettingGroup>()
  const extra: Part[] = []
  for (const g of s?.groups ?? []) {
    if (!g.settings.length) continue
    const at = g.settings.map(x => GROUP_AT[x.name]).find(Boolean)
    if (at && !placed.has(at)) placed.set(at, g)
    else extra.push({ id: `group-${g.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: g.title, group: g, entries: [] })
  }
  const value = (v: unknown) => (Array.isArray(v) ? v.join(' ') : typeof v === 'string' ? v : '')
  const machine = (k: EditorSettingKey, ...more: string[]): Entry => ({ key: `machine-${k}`, words: words(MACHINE[k].label, MACHINE[k].about, MACHINE[k].more, `symcc.${k}`, 'this machine', value(editor?.settings[k]), ...more) })
  const board = (g?: PanelSettingGroup): Entry[] =>
    (g?.settings ?? []).map(x => ({ key: `board-${x.name}`, words: words(x.label, x.about, x.name, x.value, x.shown, 'board', ...(x.lines ?? []), ...(x.choices ?? []).flatMap(c => [c.label, c.note])) }))
  const modelName = (id: string | undefined) => lead.models.find(m => m.id === id)?.label
  const roles = (s?.roles ?? []).map(r => ({ key: `role-${r.name}`, words: words('role', r.name, r.description, r.model, ...r.skills, r.file, r.source, r.off && 'off', r.web && 'web', r.prose && 'prose') }))
  const kinds = (s?.kinds ?? []).map(k => ({ key: `kind-${k.name}`, words: words('task type kind', k.name, k.description, k.workflow, k.file, k.source, k.off && 'off') }))
  const projects = (s?.projects ?? []).map(p => ({ key: `project-${p.name}`, words: words('project repository', p.name, p.path, ...p.testCommands) }))
  const folders = (editor?.folders ?? []).slice(1).filter(f => !(s?.projects ?? []).some(p => samePath(p.path, f)) && !(s && samePath(f, s.root)))
  const scouts = view.scouts.map(x => ({ key: `scout-${x.name}`, words: words('scout', x.name, x.summary, x.every, x.model, x.findings, ...(x.projects ?? []), x.paused && 'paused') }))
  const parts: Part[] = [
    { id: 'agents', title: TITLES.agents, entries: [machine('agents', ...lead.agents.list.map(a => a.name)), machine('leadModel', modelName(editor?.settings.leadModel) ?? ''), machine('workerModel', modelName(editor?.settings.workerModel) ?? '')] },
    ...(s
      ? ([
          { id: 'work', title: placed.get('work')?.title ?? TITLES.work, group: placed.get('work'), entries: board(placed.get('work')) },
          { id: 'checks', title: placed.get('checks')?.title ?? TITLES.checks, group: placed.get('checks'), entries: board(placed.get('checks')) },
          { id: 'roles', title: TITLES.roles, entries: [...roles, { key: 'role-new', words: 'new role add a role', extra: true }] },
          { id: 'kinds', title: TITLES.kinds, entries: [...kinds, { key: 'kind-new', words: 'new task type add a task type kind', extra: true }] },
          {
            id: 'projects',
            title: TITLES.projects,
            entries: [
              { key: 'project-root', words: words("project the board's folder", s.root), extra: true },
              ...projects,
              ...folders.map(f => ({ key: `folder-${f}`, words: words('add project folder workspace', baseName(f), f), extra: true as const })),
              { key: 'project-add', words: 'add a project folder repository', extra: true },
            ],
          },
        ] satisfies Part[])
      : []),
    { id: 'scouts', title: TITLES.scouts, group: placed.get('scouts'), entries: [...board(placed.get('scouts')), ...scouts, ...(scouts.length ? [] : [{ key: 'scout-none', words: 'no scouts yet', extra: true as const }])] },
    {
      id: 'safety',
      title: TITLES.safety,
      entries: [
        ...SAFETY.map(x => machine(x.key, x.who, x.key === 'safety.sandbox' ? words(MACHINE['safety.sandboxWritable'].label, MACHINE['safety.sandboxWritable'].about, value(editor?.settings['safety.sandboxWritable'])) : '')),
        ...(s ? [{ key: 'merge-checks', words: 'before anything merges merge checks tests checker code without tests your approval approve merge review' }] : []),
      ],
    },
    { id: 'alerts', title: placed.get('alerts')?.title ?? TITLES.alerts, group: placed.get('alerts'), entries: [...board(placed.get('alerts')), machine('notify')] },
    ...extra.map(p => ({ ...p, entries: board(p.group) })),
    {
      id: 'advanced',
      title: TITLES.advanced,
      entries: [
        machine('proxy'),
        ...(editor?.symcc ? [{ key: 'in-use', words: words('symcc in use where it comes from choose update', editor.symcc.version, editor.symcc.from, editor.symcc.root) }] : []),
        ...(editor?.settings.source ? [machine('source', ...SOURCES.map(x => x.label))] : []),
        machine('pluginPath'),
        machine('nodePath'),
        { key: 'actions', words: words('restart symcc show the log open in vs code settings extension version', editor?.version) },
      ],
    },
  ]
  return parts
}

/* ---------- the page ---------- */

export function SettingsPage({ view, editor, lead, onSay, onPage, section }: { view: PanelView; editor: EditorInfo | null; lead: Lead; onSay: Say; onPage: (page: BoardPage) => void; section?: string }) {
  const engine = useEngine()
  const [restartFrom, setRestartFrom] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState<string>(section ?? 'agents')
  const [scrolled, setScrolled] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const pinned = useRef<string | null>(null)
  const going = useRef<{ section: string } | { key: string } | null>(null)

  // a change that restarts serve is done once serve is back, or after a while when it never went
  useEffect(() => {
    if (restartFrom === null) return
    if (engine.restarts > restartFrom) return setRestartFrom(null)
    const t = setTimeout(() => setRestartFrom(null), RESTART_WAIT_MS)
    return () => clearTimeout(t)
  }, [restartFrom, engine.restarts])

  const terms = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query])
  const all = useMemo(() => partsOf(view, editor, lead), [view, editor, lead])
  const parts = terms.length ? all.map(p => ({ ...p, entries: p.entries.filter(e => terms.every(t => e.words.includes(t))) })).filter(p => p.entries.length) : all.filter(p => p.entries.length)
  const found = new Set(parts.flatMap(p => p.entries.map(e => e.key)))
  const count = parts.reduce((n, p) => n + p.entries.filter(e => !e.extra).length, 0)
  const show = (key: string) => !terms.length || found.has(key)
  const at = parts.some(p => p.id === current) ? current : (parts[0]?.id ?? '')

  /** Picks the section the top of the list is in for the table of contents; one just picked there stays while the list can't scroll to it. */
  const spy = useCallback(() => {
    const box = list.current
    if (!box) return
    setScrolled(box.scrollTop > 0)
    const top = box.getBoundingClientRect().top
    let here: string | null = null
    for (const el of box.querySelectorAll<HTMLElement>('[data-sec]')) {
      if (el.getBoundingClientRect().top - top > 40) break
      here = el.dataset.sec ?? here
    }
    here ??= box.querySelector<HTMLElement>('[data-sec]')?.dataset.sec ?? null
    const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 2
    if (pinned.current && (end || pinned.current === here)) return setCurrent(pinned.current)
    pinned.current = null
    if (here) setCurrent(here)
  }, [])

  const jump = useCallback((id: string) => {
    const box = list.current
    const el = box?.querySelector<HTMLElement>(`[data-sec="${id}"]`)
    if (!box || !el) return false
    pinned.current = id
    setCurrent(id)
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top
    return true
  }, [])

  /** Shows `key` and puts the focus in it; when the search hides it, the search is cleared and it is shown after (`again`). */
  const goTo = useCallback((key: string, again = true) => {
    const box = list.current
    const el = document.getElementById(domId(key))
    if (!box || !el) {
      if (again) (going.current = { key }), setQuery('')
      return
    }
    const sec = el.closest<HTMLElement>('[data-sec]')?.dataset.sec
    if (sec) {
      pinned.current = sec
      setCurrent(sec)
    }
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8
    el.querySelector<HTMLElement>('vscode-single-select, vscode-checkbox, vscode-textfield, vscode-textarea, vscode-button, button:not(.set-reset)')?.focus()
  }, [])

  // a section asked for from outside (the Guide, a banner): shown once the page has its size (its tab panel shows a
  // moment after it is drawn), after the search is cleared when it hides that section
  useEffect(() => {
    if (!section) return
    let tries = 0
    let frame = 0
    const attempt = () => {
      if (!list.current?.clientHeight && tries++ < 20) return void (frame = requestAnimationFrame(attempt))
      if (jump(section)) return
      going.current = { section }
      setQuery('')
    }
    attempt()
    return () => cancelAnimationFrame(frame)
  }, [section, jump])
  useEffect(() => {
    const go = going.current
    if (!go || query) return
    going.current = null
    requestAnimationFrame(() => ('key' in go ? goTo(go.key, false) : jump(go.section)))
  })
  // a new search starts at the top
  const searched = useRef(query)
  useEffect(() => {
    if (searched.current === query) return
    searched.current = query
    const box = list.current
    if (box) box.scrollTop = 0
    pinned.current = null
    spy()
  }, [query, spy])

  const ctx: Ctx = { view, editor, lead, onSay, onPage, engine, restarting: restartFrom !== null || engine.state !== 'ready', restarted: () => setRestartFrom(engine.restarts), goTo, show }
  const unpin = () => void (pinned.current = null)

  return (
    <Dir.Provider value={view.dir || '.symcc'}>
      <div className="set">
        <div className="set-bar">
          <Textfield className="set-search" aria-label="Search settings" placeholder="Search settings" value={query} onInput={e => setQuery(valueOf(e))} onKeyDown={e => e.key === 'Escape' && setQuery('')}>
            <span slot="content-before" className="codicon codicon-search" aria-hidden />
            {!!terms.length && (
              <span slot="content-after" className="set-found">
                <span role="status">{count ? `${plural(count, 'setting')} found` : 'No settings found'}</span>
                <button type="button" className="icon-btn" title="Clear the search" aria-label="Clear the search" onClick={() => setQuery('')}>
                  <Icon name="clear-all" />
                </button>
              </span>
            )}
          </Textfield>
        </div>
        <div className="set-body">
          <Toc parts={parts} current={at} counts={!!terms.length} onPick={jump} />
          <div className={`set-list${scrolled ? ' scrolled' : ''}`} ref={list} onScroll={spy} onWheel={unpin} onPointerDown={unpin} onKeyDown={unpin}>
            <div className="set-in">
              {!editor && (
                <p className="set-note-line">
                  <Icon name="info" />
                  <span>This symcc extension can't change its own settings here: the agents, the models, safety and the connection show as they are. Update the extension to change them on this page.</span>
                </p>
              )}
              {!view.settings && (
                <p className="set-note-line">
                  <Icon name="info" />
                  <span>symcc hasn't sent the board's settings. An older symcc doesn't: update it to change the board's settings, roles, task types and projects here.</span>
                </p>
              )}
              {parts.map(p => (
                <section key={p.id} className="set-sec" data-sec={p.id} id={domId(p.id)} aria-labelledby={domId(`${p.id}-title`)}>
                  <h2 className="set-sec-title" id={domId(`${p.id}-title`)}>
                    {p.title}
                  </h2>
                  <Hint ctx={ctx} part={p} />
                  <PartBody ctx={ctx} part={p} />
                </section>
              ))}
              {!!terms.length && !parts.length && (
                <div className="set-none">
                  <p>No setting matches “{query.trim()}”.</p>
                  <button type="button" className="link" onClick={() => setQuery('')}>
                    Clear the search
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Dir.Provider>
  )
}

/** The table of contents: a row per section, the one in view selected like a list's selection; arrow keys move through it. */
function Toc({ parts, current, counts, onPick }: { parts: Part[]; current: string; counts: boolean; onPick: (id: string) => void }) {
  const box = useRef<HTMLUListElement>(null)
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? parts.length - 1 : -1
    const p = parts[to]
    if (!p) return
    e.preventDefault()
    onPick(p.id)
    box.current?.querySelectorAll<HTMLButtonElement>('button')[to]?.focus()
  }
  return (
    <nav className="set-toc" aria-label="Sections">
      <ul ref={box}>
        {parts.map((p, i) => (
          <li key={p.id}>
            <button type="button" className="set-toc-row" data-toc={p.id} aria-current={p.id === current || undefined} tabIndex={p.id === current ? 0 : -1} onClick={() => onPick(p.id)} onKeyDown={e => move(e, i)}>
              <span>{p.title}</span>
              {counts && <span className="set-toc-count">{p.entries.filter(e => !e.extra).length || ''}</span>}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** The line under a section's title. */
function Hint({ ctx, part }: { ctx: Ctx; part: Part }) {
  const dir = useContext(Dir)
  const s = ctx.view.settings
  const text: ReactNode =
    part.id === 'agents' ? (
      'Whose agents do the work, and the models they run on. Changing one restarts symcc.'
    ) : part.id === 'roles' ? (
      <>What a task's worker is told, and the model and tools it gets. Changing one of symcc's own roles writes this project's copy in {dir}/roles.</>
    ) : part.id === 'kinds' ? (
      <>What kind of work a task is, and so what its worker is told and how it ends. Changing one of symcc's own writes this project's copy in {dir}/kinds.</>
    ) : part.id === 'projects' ? (
      <>
        Tasks that name a project work in that repository, each in its own worktree, and merge into that repository's branch; tasks without one work in the board's folder.
        {s?.workspace && ' That folder is no git repository, so each change task needs a project.'}
      </>
    ) : part.id === 'scouts' ? (
      <>
        Scouts look over the project on a timer and report what they find; the lead turns findings into tasks.{' '}
        <button type="button" className="link" onClick={() => ctx.onPage('scouts')}>
          Open the Scouts page
        </button>
      </>
    ) : part.id === 'safety' ? (
      <>
        What limits the agents, in the order it acts; the checks before a merge come last. Changing a switch restarts symcc.{' '}
        <button type="button" className="link" onClick={() => ctx.onPage('guide')}>
          How these work
        </button>
      </>
    ) : part.id === 'advanced' ? (
      'How this editor runs symcc, and which symcc it runs. Changing the proxy, the source or a path restarts symcc.'
    ) : (
      (part.group?.hint ?? '')
    )
  return text ? <p className="set-hint">{text}</p> : null
}

function PartBody({ ctx, part }: { ctx: Ctx; part: Part }) {
  switch (part.id) {
    case 'agents':
      return <AgentsPart ctx={ctx} />
    case 'roles':
      return <DefsPart ctx={ctx} noun="role" />
    case 'kinds':
      return <DefsPart ctx={ctx} noun="kind" />
    case 'projects':
      return <ProjectsPart ctx={ctx} />
    case 'scouts':
      return <ScoutsPart ctx={ctx} group={part.group} />
    case 'safety':
      return <SafetyPart ctx={ctx} />
    case 'alerts':
      return <AlertsPart ctx={ctx} group={part.group} />
    case 'advanced':
      return <AdvancedPart ctx={ctx} />
    default:
      return <>{part.group?.settings.map(x => ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />)}</>
  }
}

/* ---------- how a change goes ---------- */

/** Where serve is: the extension says so as it stops and starts again; `restarts` counts each time it came back. */
function useEngine(): Engine {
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

type Said = { busy: boolean; text: string; bad?: boolean }

/** How the latest change of one control went: on its way, then serve's answer (gone after a while), or what went wrong. */
function useSaid() {
  const [said, setSaid] = useState<Said | null>(null)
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
function useRestartSaid(ctx: Ctx, done: string, late: string | null) {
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
function useSent<V>(holds: V): [V, (v: V | null) => void] {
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
function SaidLine({ said }: { said: Said | null }) {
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
function Confirm({ text, yes, onYes, onNo }: { text: ReactNode; yes: string; onYes: () => void; onNo: () => void }) {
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
const restartWords = (running: number) => `Changing this restarts symcc: ${running === 1 ? 'the running worker stops and its task goes' : `the ${running} running workers stop and their tasks go`} back to the board. Change it?`

/* ---------- a setting ---------- */

const SCOPE: Record<Scope, { word: string; title: (dir: string) => string }> = {
  board: { word: 'Board', title: dir => `Kept in the board's file, ${dir}/board.json: the same in every window on this project` },
  machine: { word: 'This machine', title: () => "Kept in this editor's own settings (symcc.*), not in the project" },
}

/**
 * A setting as VS Code's Settings editor draws one: its label, where it is kept, what it does, its control and how its
 * latest change went; while it is not at its default, a bar on its left and a Reset.
 */
function Item({ id, label, scope, about, modified = false, reset, resetTitle, flags, said, className = '', children }: { id: string; label: ReactNode; scope?: Scope; about?: ReactNode; modified?: boolean; reset?: (() => void) | undefined; resetTitle?: string; flags?: ReactNode; said?: Said | null; className?: string; children?: ReactNode }) {
  const dir = useContext(Dir)
  return (
    <div className={`set-item${modified ? ' modified' : ''}${className ? ` ${className}` : ''}`} id={domId(id)}>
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
      {children && <div className="set-ctl">{children}</div>}
      <SaidLine said={said ?? null} />
    </div>
  )
}

type Opt = { value: string; label: string; description?: string | undefined }

/** Opens a select's list upwards when there is no room for it below. */
const place = (e: { currentTarget: EventTarget }) => {
  const el = e.currentTarget as HTMLElement & { position: 'above' | 'below' }
  el.position = el.getBoundingClientRect().bottom + 250 > window.innerHeight ? 'above' : 'below'
}

/** The value an empty choice ("Default") has inside a select, which takes '' for no choice at all. */
const NONE = '(none)'

/** VS Code's dropdown, as wide as its longest choice; `combobox` lets the owner type to find a choice, or a value of their own. */
function Select({ label, value, options, disabled, combobox = false, onChange }: { label: string; value: string; options: Opt[]; disabled?: boolean; combobox?: boolean; onChange: (v: string) => void }) {
  const longest = Math.max(8, ...options.map(o => o.label.length))
  return (
    <SingleSelect
      className="set-select"
      style={{ width: `min(100%, ${Math.min(340, Math.round(longest * 7.4 + (combobox ? 52 : 36)))}px)` }}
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

function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <Checkbox className="set-check" checked={checked} disabled={!!disabled} onChange={e => onChange((e.target as HTMLInputElement).checked)}>
      {children}
    </Checkbox>
  )
}

/** Why `text` can't be the number of a setting from `min` to `max` ('' when it can). */
function numberProblem(text: string, min?: number, max?: number): string {
  const n = /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN
  if (Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) return ''
  return `Use a whole number${min !== undefined && max !== undefined ? ` from ${min} to ${max}` : min !== undefined ? ` of ${min} or more` : max !== undefined ? ` up to ${max}` : ''}.`
}

/** A number field, saved on Enter or when the focus leaves it; a number out of range says so under it and isn't sent. */
function NumberField({ label, value, min, max, unit, disabled, onSave }: { label: string; value: string; min?: number | undefined; max?: number | undefined; unit?: string; disabled?: boolean; onSave: (v: string) => void }) {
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
function TextLine({ label, value, placeholder, mono = false, disabled, onSave }: { label: string; value: string; placeholder?: string; mono?: boolean; disabled?: boolean; onSave: (v: string) => void }) {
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
function ListEdit({ items, max, noun, placeholder, disabled, pick, onSave }: { items: string[]; max?: number; noun: string; placeholder: string; disabled?: boolean; pick?: () => Promise<string>; onSave: (next: string[]) => void }) {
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

/** One test set (hooks/core/board-file.ts TestSet): a name, the files whose change runs it (none: every change), its commands. */
type TestSet = { name: string; when?: string[]; commands: string[] }
/** A test set as the owner edits it: `when` as typed, the patterns joined by commas. */
type SetDraft = { name: string; when: string; commands: string[] }

/** The test sets in a test_sets value: its JSON list, '' for none. */
function setsOf(value: string): TestSet[] {
  try {
    const a: unknown = value ? JSON.parse(value) : []
    return Array.isArray(a) ? (a as TestSet[]) : []
  } catch {
    return []
  }
}
const draftOf = (s: TestSet): SetDraft => ({ name: s.name, when: (s.when ?? []).join(', '), commands: s.commands })
function setOf(d: SetDraft): TestSet {
  const when = d.when.split(',').map(w => w.trim()).filter(Boolean)
  return { name: d.name.trim(), ...(when.length ? { when } : {}), commands: d.commands }
}

/** Test sets, edited as a draft and saved all at once as the JSON list the board keeps ('' for none). */
function SetsEdit({ sets, onSave }: { sets: TestSet[]; onSave: (value: string) => void }) {
  const [drafts, setDrafts] = useState<SetDraft[] | null>(null)
  const list = drafts ?? sets.map(draftOf)
  const put = (i: number, d: SetDraft | null) => setDrafts(list.flatMap((x, j) => (j !== i ? [x] : d ? [d] : [])))
  const names = list.map(d => d.name.trim())
  const problem = names.some(n => !n) ? 'Each set needs a name.' : names.some((n, i) => names.indexOf(n) !== i) ? 'Two sets have the same name.' : list.some(d => !d.commands.length) ? 'Each set needs at least one command.' : ''
  const save = () => (onSave(drafts?.length ? JSON.stringify(drafts.map(setOf)) : ''), setDrafts(null))
  return (
    <div className="set-list-edit">
      {list.length ? (
        list.map((d, i) => (
          <div key={i} className="set-edit">
            <dl className="set-form">
              <dt>Name</dt>
              <dd>
                <Textfield className="set-mono" aria-label={`The name of set ${i + 1}`} value={d.name} onInput={e => put(i, { ...d, name: valueOf(e) })} />
              </dd>
              <dt>Runs when</dt>
              <dd>
                <Textfield className="set-wide set-mono" aria-label={`The files that run set ${i + 1}`} placeholder="site/, docs/" value={d.when} onInput={e => put(i, { ...d, when: valueOf(e) })} />
                <span className="set-note">A change touches one of these files or folders, joined by commas; empty: every change.</span>
              </dd>
              <dt>Commands</dt>
              <dd>
                <ListEdit items={d.commands} max={MAX_COMMANDS} noun="command" placeholder="Add a command, such as sh tests/build-site.sh" onSave={commands => put(i, { ...d, commands })} />
              </dd>
            </dl>
            <div className="set-actions">
              <Button secondary icon="trash" onClick={() => put(i, null)}>
                Remove the set
              </Button>
            </div>
          </div>
        ))
      ) : (
        <p className="set-empty">None yet: a merge runs the test commands only.</p>
      )}
      <div className="set-actions">
        {list.length < MAX_SETS && (
          <Button secondary icon="add" onClick={() => setDrafts([...list, { name: '', when: '', commands: [] }])}>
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
function defaultOf(x: PanelSetting): string | string[] | null {
  if (x.kind === 'commands') return []
  if (x.kind === 'sets') return ''
  const d = x.default.trim()
  const c = x.choices?.find(c => c.value === d || c.label === d) ?? x.choices?.find(c => d.startsWith(`${c.value} `) || d.startsWith(`${c.label} `))
  if (c) return c.value
  return x.kind === 'number' ? (/^\d+/.exec(d)?.[0] ?? null) : null
}

const UNIT: Record<string, string> = { max_minutes: 'minutes', test_minutes: 'minutes', archive_days: 'days' }

/** What switching the board's mode to `to` does, said before it happens. */
function modeWords(view: PanelView, to: string): string {
  const running = view.counts.running
  const into = view.branch ? ` into ${view.branch}` : ''
  if (to === 'paused') return running ? `${running === 1 ? 'The worker running now stops' : `The ${running} workers running now stop`} at once, and ${running === 1 ? 'its task goes' : 'their tasks go'} back to Up next. Nothing new starts until you switch back.` : 'Nothing new starts until you switch back. You can still approve or reject what waits for review.'
  if (to === 'review') return `Finished tasks wait for you to approve or reject them before they merge${into}.`
  return `Finished tasks that pass their checks merge${into} on their own, without your review.`
}

/** The question a board setting asks before a change that stops or starts work by itself, or null when it asks none. */
function boardAsks(view: PanelView, x: PanelSetting, value: string | string[]): { text: string; yes: string } | null {
  if (typeof value !== 'string') return null
  if (x.name === 'mode') {
    const to = x.choices?.find(c => c.value === value)?.label ?? value
    return { text: modeWords(view, value), yes: value === 'paused' ? 'Pause the board' : `Switch to ${to}` }
  }
  if (x.name === 'enabled' && value === 'off') return { text: 'Turn symcc off in this project? It rests, and nothing runs, until you turn it on again.', yes: 'Turn symcc off' }
  return null
}

/** One of the board's settings, with the control its kind needs; a change goes to serve, which keeps it in the board's file. */
function BoardItem({ ctx, x }: { ctx: Ctx; x: PanelSetting }) {
  const holds: string | string[] = x.kind === 'commands' ? (x.lines ?? (x.value ? x.value.split('\n') : [])) : x.value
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
      about={x.kind === 'onoff' ? undefined : x.about}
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
    >
      {x.kind === 'number' ? (
        <NumberField label={x.label} value={typeof value === 'string' ? value : ''} min={x.min} max={x.max} unit={unit} onSave={change} />
      ) : x.kind === 'commands' ? (
        <ListEdit items={Array.isArray(value) ? value : []} max={MAX_COMMANDS} noun="command" placeholder="Add a command, such as npm test" onSave={change} />
      ) : x.kind === 'sets' ? (
        <SetsEdit sets={setsOf(typeof value === 'string' ? value : '')} onSave={change} />
      ) : x.kind === 'onoff' ? (
        <Check checked={value === 'on'} onChange={on => change(on ? 'on' : 'off')}>
          {x.about}
        </Check>
      ) : (
        <>
          <Select label={x.label} value={typeof value === 'string' ? value : ''} options={(x.choices ?? []).map(c => ({ value: c.value, label: c.label, description: c.note }))} onChange={change} />
          {note && <span className="set-note">{note}</span>}
        </>
      )}
      {asking && <Confirm text={asking.text} yes={asking.yes} onYes={() => send(asking.value)} onNo={() => setAsking(null)} />}
    </Item>
  )
}

/* ---------- the extension's own settings ---------- */

/** What symcc.<key> holds; an extension from before a setting sends none of it, and the page shows its default. */
type Value<K extends EditorSettingKey> = Required<EditorSettings>[K]
type Machine<K extends EditorSettingKey> = { value: Value<K>; change: (v: Value<K>) => void }

/**
 * One of the extension's own settings (symcc.<key>): what it holds, and a change the extension writes; one serve runs
 * with restarts it, so while workers run the page asks first, then says when symcc is back.
 */
function useMachine<K extends EditorSettingKey>(ctx: Ctx, key: K) {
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

const defaultWords = (k: EditorSettingKey) => {
  const d = MACHINE_DEFAULT[k]
  return typeof d === 'boolean' ? (d ? 'on' : 'off') : Array.isArray(d) ? 'none' : d || 'empty'
}

/**
 * A setting of the extension's, drawn by `control`; with an extension from before these messages it shows `readOnly`
 * (what the board knows of it) or where to change it instead.
 */
function MachineItem<K extends EditorSettingKey>({ ctx, k, about = true, readOnly, extra, children }: { ctx: Ctx; k: K; about?: boolean; readOnly?: ReactNode; extra?: ReactNode; children: (m: Machine<K>) => ReactNode }) {
  const m = useMachine(ctx, k)
  const row = MACHINE[k]
  return (
    <Item id={`machine-${k}`} label={row.label} scope="machine" about={about || !ctx.editor ? row.about : undefined} modified={!!ctx.editor && m.modified} reset={ctx.editor ? m.reset : undefined} resetTitle={`Reset to the default: ${defaultWords(k)}`} said={m.said}>
      {ctx.editor ? (
        children(m)
      ) : (
        <p className="set-ro">
          {readOnly ?? (
            <>
              Change it in the editor's Settings: <code>symcc.{k}</code>
            </>
          )}
        </p>
      )}
      {extra}
      {m.confirm}
    </Item>
  )
}

/** "Default", the account's models, and the value in use when the list lacks it. */
function modelOptions(models: ModelInfo[], value: string): Opt[] {
  const list: Opt[] = [{ value: '', label: 'Default', description: "The agents' own default: Composer 2.5 on Cursor's, Auto on GitHub Copilot's" }, ...models.map(m => ({ value: m.id, label: m.label, description: m.description ?? m.id }))]
  return value && !list.some(o => o.value === value) ? [...list, { value, label: value, description: "Not in this account's list of models" }] : list
}

const agentOptions = (list: AgentChoice[], value: string): Opt[] => (list.some(a => a.id === value) || !value ? list : [...list, { id: value, name: value }]).map(a => ({ value: a.id, label: a.name }))

function AgentsPart({ ctx }: { ctx: Ctx }) {
  const { lead, show } = ctx
  const live = ctx.view.settings?.agents
  const list = lead.agents.list.length ? lead.agents.list : live ? [live] : []
  const nameOf = (id: string) => list.find(a => a.id === id)?.name ?? id
  return (
    <>
      {show('machine-agents') && (
        <MachineItem ctx={ctx} k="agents" readOnly={<>{nameOf(live?.id ?? lead.agents.current)} now. Change it in the editor's Settings: <code>symcc.agents</code></>}>
          {m => <Select label="Agents" value={m.value} options={agentOptions(list, m.value)} onChange={m.change} />}
        </MachineItem>
      )}
      {show('machine-leadModel') && (
        <MachineItem ctx={ctx} k="leadModel" extra={lead.settings.modelLabel && <p className="set-note">The chat runs on {lead.settings.modelLabel} now.</p>}>
          {m => <Select combobox label="Lead model" value={m.value} options={modelOptions(lead.models, m.value)} onChange={m.change} />}
        </MachineItem>
      )}
      {show('machine-workerModel') && (
        <MachineItem ctx={ctx} k="workerModel">
          {m => <Select combobox label="Worker model" value={m.value} options={modelOptions(lead.models, m.value)} onChange={m.change} />}
        </MachineItem>
      )}
    </>
  )
}

/* ---------- roles and task types ---------- */

type Def = PanelRole | PanelKind
type RoleDraft = { description: string; model: string; skills: string; web: boolean; prose: boolean; prompt: string }
type KindDraft = { description: string; body: string }

const roleDraft = (r: PanelRole): RoleDraft => ({ description: r.description, model: r.model ?? '', skills: r.skills.join(', '), web: r.web, prose: r.prose, prompt: r.prompt })
const kindDraft = (k: PanelKind): KindDraft => ({ description: k.description, body: k.body })
const skillList = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean)

/** The fields of draft `d` that differ from role `r`: what a save sends. */
function roleChanges(r: PanelRole, d: RoleDraft): DefFields {
  const f: DefFields = {}
  if (d.description.trim() !== r.description) f.description = d.description.trim()
  if (d.model.trim() !== (r.model ?? '')) f.model = d.model.trim()
  if (!same(skillList(d.skills), r.skills)) f.skills = skillList(d.skills)
  if (d.web !== r.web) f.web = d.web
  if (d.prose !== r.prose) f.prose = d.prose
  if (d.prompt !== r.prompt) f.prompt = d.prompt
  return f
}

function kindChanges(k: PanelKind, d: KindDraft): DefFields {
  const f: DefFields = {}
  if (d.description.trim() !== k.description) f.description = d.description.trim()
  if (d.body !== k.body) f.body = d.body
  return f
}

function DefsPart({ ctx, noun }: { ctx: Ctx; noun: 'role' | 'kind' }) {
  const s = ctx.view.settings
  const [made, setMade] = useState<string | null>(null)
  if (!s) return null
  const defs: Def[] = noun === 'role' ? s.roles : s.kinds
  return (
    <ul className="set-rows">
      {noun === 'role'
        ? s.roles.map(r => ctx.show(`role-${r.name}`) && <RoleRow key={r.name} ctx={ctx} role={r} made={made} />)
        : s.kinds.map(k => ctx.show(`kind-${k.name}`) && <KindRow key={k.name} ctx={ctx} kind={k} made={made} />)}
      {ctx.show(`${noun}-new`) && <NewDef ctx={ctx} noun={noun} names={defs.map(d => d.name)} onMade={setMade} />}
    </ul>
  )
}

/** A role's or task type's row: its name, what it is for, and at its end what sets it apart; it opens to its editor. */
function DefHead({ def, open, icon, end, dirty, onToggle }: { def: Def; open: boolean; icon: string; end?: ReactNode; dirty: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="set-row-head" aria-expanded={open} title={`${def.name}: ${def.description}`} onClick={onToggle}>
      <Icon name={open ? 'chevron-down' : 'chevron-right'} />
      <Icon name={def.warning ? 'warning' : icon} />
      <span className="set-name">{def.name}</span>
      <span className="set-desc">{def.description}</span>
      {end}
      {dirty && !open && <span className="set-end">not saved</span>}
      {def.off && def.name !== CHECKER && <span className="tag">off</span>}
      {def.source !== 'built-in' && <span className="tag">{def.source}</span>}
    </button>
  )
}

/** Where a role's or task type's file is and what saving does with it. */
function DefSource({ noun, def }: { noun: 'role' | 'kind'; def: Def }) {
  const dir = useContext(Dir)
  const word = noun === 'role' ? 'role' : 'task type'
  const own = `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/${def.name}.md`
  const file = (
    <button type="button" className="link set-file" onClick={() => tell({ type: 'open-file', path: def.path })}>
      {def.file}
    </button>
  )
  return (
    <p className="set-edit-about">
      {def.source === 'built-in' ? (
        <>
          symcc's own {word}, from {file}. Saving a change writes <code>{own}</code>, which this project then uses in its place.
        </>
      ) : def.source === 'replaced' ? (
        <>This project's {file}, in place of symcc's {word} of that name.</>
      ) : (
        <>This project's own {word}, in {file}.</>
      )}
    </p>
  )
}

/**
 * The buttons under a role's or task type's editor: Save and Cancel for the fields; Turn off or on, Use symcc's (for a
 * project's file in place of symcc's) and Remove (for the project's own) act at once, the last two after asking.
 */
function DefActions({ noun, def, dirty, valid, busy, canToggle, act, onSave, onCancel }: { noun: 'role' | 'kind'; def: Def; dirty: boolean; valid: boolean; busy: boolean; canToggle: boolean; act: (action: 'on' | 'off' | 'reset' | 'remove') => void; onSave: () => void; onCancel: () => void }) {
  const [asking, setAsking] = useState<'reset' | 'remove' | null>(null)
  const word = noun === 'role' ? 'role' : 'task type'
  return (
    <>
      <div className="set-actions">
        <Button disabled={!dirty || !valid || busy} onClick={onSave}>
          Save
        </Button>
        <Button secondary onClick={onCancel}>
          Cancel
        </Button>
        <span className="gap" />
        {canToggle && (
          <Button secondary disabled={busy} onClick={() => act(def.off ? 'on' : 'off')}>
            {def.off ? 'Turn on' : 'Turn off'}
          </Button>
        )}
        {def.source === 'replaced' && (
          <Button secondary disabled={busy} onClick={() => setAsking('reset')}>
            Use symcc's
          </Button>
        )}
        {def.source === 'project' && (
          <Button secondary disabled={busy} icon="trash" onClick={() => setAsking('remove')}>
            Remove
          </Button>
        )}
        <Button secondary icon="go-to-file" onClick={() => tell({ type: 'open-file', path: def.path })}>
          Open file
        </Button>
      </div>
      {asking === 'reset' && <Confirm text={`Use symcc's ${word} ${def.name} again? This deletes ${def.file}, and the changes made in it.`} yes="Use symcc's" onYes={() => (setAsking(null), act('reset'))} onNo={() => setAsking(null)} />}
      {asking === 'remove' && <Confirm text={`Remove the ${word} ${def.name}? This deletes ${def.file}.`} yes={`Remove the ${word}`} onYes={() => (setAsking(null), act('remove'))} onNo={() => setAsking(null)} />}
    </>
  )
}

/** Sends a role's or task type's change to serve; a removed one leaves the list, so its answer goes in a toast. */
function useDef(ctx: Ctx, noun: 'role' | 'kind', name: string) {
  const { said, run } = useSaid()
  const send = (action: 'add' | 'save' | 'on' | 'off' | 'reset' | 'remove', fields?: DefFields) => {
    const p = ask({ type: 'def', noun, name, action, ...(fields ? { fields } : {}) })
    if (action !== 'remove') return run(p)
    return p.then(
      t => (ctx.onSay(t || `Removed ${name}.`), true),
      (e: Error) => (ctx.onSay(e.message, true), false),
    )
  }
  return { said, send }
}

function RoleRow({ ctx, role, made }: { ctx: Ctx; role: PanelRole; made: string | null }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<RoleDraft | null>(null)
  const { said, send } = useDef(ctx, 'role', role.name)
  useEffect(() => {
    if (made === role.name) setOpen(true)
  }, [made, role.name])
  const d = draft ?? roleDraft(role)
  const fields = roleChanges(role, d)
  const dirty = Object.keys(fields).length > 0
  const set = (p: Partial<RoleDraft>) => setDraft({ ...d, ...p })
  const checker = role.name === CHECKER
  const facts = [role.model, ...role.skills].filter(Boolean).join(' · ')
  const save = () => void send('save', fields).then(ok => ok && setDraft(null))
  return (
    <li className={`set-row${open ? ' open' : ''}${role.off && !checker ? ' off' : ''}`} id={domId(`role-${role.name}`)}>
      <DefHead def={role} open={open} icon="person" dirty={dirty} onToggle={() => setOpen(o => !o)} end={checker ? <span className="set-end">used by the Checker setting</span> : facts && <span className="set-end set-mono-end">{facts}</span>} />
      {open && (
        <div className="set-edit">
          <DefSource noun="role" def={role} />
          {role.warning && <Warning text={role.warning} />}
          {checker && (
            <p className="set-edit-about">
              Only the{' '}
              <button type="button" className="link" onClick={() => ctx.goTo('board-checker')}>
                Checker setting
              </button>{' '}
              uses it, to look at each change before it merges; it is never a task's role and can't be turned off. Its checklist can still be changed.
            </p>
          )}
          {ALWAYS_ON.role.includes(role.name) && <p className="set-edit-about">A task with no role gets this one, so it is always on.</p>}
          <dl className="set-form">
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" value={d.description} invalid={!d.description.trim()} onInput={e => set({ description: valueOf(e) })} />
              {!d.description.trim() && <span className="set-invalid">A role needs a description: the lead picks roles by it.</span>}
            </dd>
            <dt>Model</dt>
            <dd>
              <Select combobox label="Model" value={d.model} options={modelOptions(ctx.lead.models, d.model)} onChange={v => set({ model: v })} />
            </dd>
            <dt>Skills</dt>
            <dd>
              <Textfield className="set-wide set-mono" aria-label="Skills" placeholder="none" value={d.skills} onInput={e => set({ skills: valueOf(e) })} />
              <span className="set-note">Skill names, separated by commas; its workers are pointed at them.</span>
            </dd>
            <dt>Tools</dt>
            <dd className="set-checks">
              <Check checked={d.web} onChange={on => set({ web: on })}>
                Web access: its workers can search and read the web
              </Check>
              <Check checked={d.prose} onChange={on => set({ prose: on })}>
                Prose only: its change tasks may only change prose files (.md), and their tests are skipped
              </Check>
            </dd>
            <dt>Checklist</dt>
            <dd>
              <Textarea className="set-wide" aria-label="Checklist" monospace rows={7} resize="vertical" value={d.prompt} onInput={e => set({ prompt: valueOf(e) })} />
            </dd>
          </dl>
          <DefActions noun="role" def={role} dirty={dirty} valid={!!d.description.trim()} busy={!!said?.busy} canToggle={!checker && !ALWAYS_ON.role.includes(role.name)} act={a => void send(a)} onSave={save} onCancel={() => (setDraft(null), setOpen(false))} />
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

function KindRow({ ctx, kind, made }: { ctx: Ctx; kind: PanelKind; made: string | null }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<KindDraft | null>(null)
  const { said, send } = useDef(ctx, 'kind', kind.name)
  useEffect(() => {
    if (made === kind.name) setOpen(true)
  }, [made, kind.name])
  const d = draft ?? kindDraft(kind)
  const fields = kindChanges(kind, d)
  const dirty = Object.keys(fields).length > 0
  const set = (p: Partial<KindDraft>) => setDraft({ ...d, ...p })
  const flow = kind.workflow ?? 'code'
  const save = () => void send('save', fields).then(ok => ok && setDraft(null))
  return (
    <li className={`set-row${open ? ' open' : ''}${kind.off ? ' off' : ''}`} id={domId(`kind-${kind.name}`)}>
      <DefHead def={kind} open={open} icon={WORKFLOW_ICON[flow] ?? 'git-merge'} dirty={dirty} onToggle={() => setOpen(o => !o)} end={flow !== 'code' && flow !== kind.name && <span className="set-end">{flow}</span>} />
      {open && (
        <div className="set-edit">
          <DefSource noun="kind" def={kind} />
          {kind.warning && <Warning text={kind.warning} />}
          {ALWAYS_ON.kind.includes(kind.name) && <p className="set-edit-about">It is one of the two ways a task runs, so it is always on.</p>}
          <dl className="set-form">
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" value={d.description} invalid={!d.description.trim()} onInput={e => set({ description: valueOf(e) })} />
              {!d.description.trim() && <span className="set-invalid">A task type needs a description: the lead picks task types by it.</span>}
            </dd>
            <dt>Workflow</dt>
            <dd className="set-ro-line">
              <code>{flow}</code>
              <span className="set-note">{WORKFLOW[flow] ?? ''}</span>
            </dd>
            <dt>Instructions</dt>
            <dd>
              <Textarea className="set-wide" aria-label="Instructions" monospace rows={5} resize="vertical" value={d.body} onInput={e => set({ body: valueOf(e) })} />
              <span className="set-note">What a worker on such a task is told, besides the task itself.</span>
            </dd>
          </dl>
          <DefActions noun="kind" def={kind} dirty={dirty} valid={!!d.description.trim()} busy={!!said?.busy} canToggle={!ALWAYS_ON.kind.includes(kind.name)} act={a => void send(a)} onSave={save} onCancel={() => (setDraft(null), setOpen(false))} />
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

/** The last row of the roles or the task types: a new one, by its name and what it is for; its editor opens once it is made. */
function NewDef({ ctx, noun, names, onMade }: { ctx: Ctx; noun: 'role' | 'kind'; names: string[]; onMade: (name: string) => void }) {
  const dir = useContext(Dir)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const { said, run } = useSaid()
  const word = noun === 'role' ? 'role' : 'task type'
  const n = name.trim()
  const problem = !n ? '' : !DEF_NAME.test(n) ? 'Use letters, digits, - and _ only.' : names.some(x => x.toLowerCase() === n.toLowerCase()) ? `There is a ${word} ${n} already.` : ''
  const close = () => (setOpen(false), setName(''), setDescription(''))
  const make = () =>
    void run(ask({ type: 'def', noun, name: n, action: 'add', fields: { description: description.trim() } })).then(ok => {
      if (!ok) return
      onMade(n)
      close()
    })
  return (
    <li className={`set-row${open ? ' open' : ''}`} id={domId(`${noun}-new`)}>
      <button type="button" className="set-row-head set-new" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name="add" />
        <span>New {word}…</span>
      </button>
      {open && (
        <div className="set-edit">
          <dl className="set-form">
            <dt>Name</dt>
            <dd>
              <Textfield className="set-mono" aria-label="Name" placeholder={noun === 'role' ? 'such as migrations' : 'such as chore'} value={name} invalid={!!problem} ref={focusMe} onInput={e => setName(valueOf(e))} />
              {problem ? <span className="set-invalid">{problem}</span> : <span className="set-note">Kept in {n ? `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/${n}.md` : `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/`}</span>}
            </dd>
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" placeholder={noun === 'role' ? 'what its workers are for, in a few words' : 'what such a task is, in a few words'} value={description} onInput={e => setDescription(valueOf(e))} onKeyDown={e => e.key === 'Enter' && n && !problem && description.trim() && make()} />
            </dd>
          </dl>
          <div className="set-actions">
            <Button disabled={!n || !!problem || !description.trim() || !!said?.busy} onClick={make}>
              Create the {word}
            </Button>
            <Button secondary onClick={close}>
              Cancel
            </Button>
          </div>
          <SaidLine said={said} />
        </div>
      )}
      {!open && <SaidLine said={said} />}
    </li>
  )
}

function Warning({ text }: { text: string }) {
  return (
    <p className="set-warn">
      <Icon name="warning" />
      <span>{text}</span>
    </p>
  )
}

/* ---------- projects ---------- */

/** A project name for folder `path`: its folder's name, made a valid one and not one the board has. */
function projectName(path: string, taken: (n: string) => boolean): string {
  const base = baseName(path).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'project'
  let name = base
  for (let i = 2; taken(name); i++) name = `${base}-${i}`
  return name
}

function ProjectsPart({ ctx }: { ctx: Ctx }) {
  const s = ctx.view.settings
  const [adding, setAdding] = useState<{ name: string; path: string } | null>(null)
  const { said, run } = useSaid()
  if (!s) return null
  const taken = (n: string) => s.projects.some(p => p.name.toLowerCase() === n.toLowerCase())
  const folders = (ctx.editor?.folders ?? []).slice(1).filter(f => !s.projects.some(p => samePath(p.path, f)) && !samePath(f, s.root))
  const add = (name: string, path: string) => void run(ask({ type: 'project', action: 'add', name, path })).then(ok => ok && setAdding(null))
  const pick = () => void ask({ type: 'pick-folder', title: "Choose the project's folder" }).then(path => path && setAdding({ name: projectName(path, taken), path }), (e: Error) => ctx.onSay(e.message, true))
  return (
    <>
      <ul className="set-rows">
        {ctx.show('project-root') && (
          <li className="set-row">
            <div className="set-row-head set-static" title={`The board's folder: ${s.root}`}>
              <Icon name="blank" />
              <Icon name="home" />
              <span className="set-name">{baseName(s.root)}</span>
              <span className="set-desc set-mono-end">{s.root}</span>
              <span className="set-end">{s.workspace ? "the board's folder, no git repository" : "the board's folder"}</span>
            </div>
          </li>
        )}
        {s.projects.map(p => ctx.show(`project-${p.name}`) && <ProjectRow key={p.name} ctx={ctx} p={p} />)}
        {folders.map(
          f =>
            ctx.show(`folder-${f}`) && (
              <li key={f} className="set-row">
                <button type="button" className="set-row-head set-new" title={`${f} is a folder of this workspace: add it to the board as a project`} onClick={() => add(projectName(f, taken), f)}>
                  <Icon name="blank" />
                  <Icon name="add" />
                  <span>
                    Add <span className="set-name">{baseName(f)}</span> as a project
                  </span>
                  <span className="set-desc set-mono-end">{f}</span>
                </button>
              </li>
            ),
        )}
        {ctx.show('project-add') && (
          <li className={`set-row${adding ? ' open' : ''}`} id={domId('project-add')}>
            <button type="button" className="set-row-head set-new" aria-expanded={!!adding} onClick={() => (adding ? setAdding(null) : ctx.editor ? pick() : setAdding({ name: '', path: '' }))}>
              <Icon name={adding ? 'chevron-down' : 'chevron-right'} />
              <Icon name="add" />
              <span>Add a project…</span>
            </button>
            {adding && <AddProject ctx={ctx} start={adding} taken={taken} busy={!!said?.busy} onAdd={add} onCancel={() => setAdding(null)} onPick={pick} />}
          </li>
        )}
      </ul>
      <SaidLine said={said} />
    </>
  )
}

function AddProject({ ctx, start, taken, busy, onAdd, onCancel, onPick }: { ctx: Ctx; start: { name: string; path: string }; taken: (n: string) => boolean; busy: boolean; onAdd: (name: string, path: string) => void; onCancel: () => void; onPick: () => void }) {
  const [name, setName] = useState(start.name)
  const [path, setPath] = useState(start.path)
  useEffect(() => (setName(start.name), setPath(start.path)), [start])
  const n = name.trim()
  const problem = !n ? 'A project needs a name; tasks name their project by it.' : !PROJECT_NAME.test(n) || n === '..' ? 'Use letters, digits, ., - and _ only.' : taken(n) ? `The board has a project ${n} already.` : ''
  const p = path.trim()
  const ready = !problem && !!p
  return (
    <div className="set-edit">
      <dl className="set-form">
        <dt>Folder</dt>
        <dd className={ctx.editor ? 'set-ro-line' : undefined}>
          {ctx.editor ? (
            <>
              <code className="set-path">{p}</code>
              <Button secondary icon="folder-opened" onClick={onPick}>
                Another…
              </Button>
            </>
          ) : (
            <Textfield className="set-wide set-mono" aria-label="Folder" placeholder="/full/path/of/the/repository" value={path} ref={focusMe} onInput={e => setPath(valueOf(e))} />
          )}
        </dd>
        <dt>Name</dt>
        <dd>
          <Textfield className="set-mono" aria-label="Name" value={name} invalid={!!problem} ref={ctx.editor ? focusMe : undefined} onInput={e => setName(valueOf(e))} onKeyDown={e => e.key === 'Enter' && ready && onAdd(n, p)} />
          {problem ? <span className="set-invalid">{problem}</span> : <span className="set-note">Tasks name their project by it.</span>}
        </dd>
      </dl>
      <div className="set-actions">
        <Button disabled={!ready || busy} onClick={() => onAdd(n, p)}>
          Add the project
        </Button>
        <Button secondary onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

function ProjectRow({ ctx, p }: { ctx: Ctx; p: PanelProject }) {
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const { said, run } = useSaid()
  const facts = [p.testCommands.length ? plural(p.testCommands.length, 'test command') : 'no test command', p.openTasks ? plural(p.openTasks, 'open task') : ''].filter(Boolean).join(' · ')
  const move = (path: string) => void run(ask({ type: 'project', action: 'path', name: p.name, path }))
  const pick = () => void ask({ type: 'pick-folder', title: `The folder of ${p.name}` }).then(path => path && !samePath(path, p.path) && move(path), (e: Error) => ctx.onSay(e.message, true))
  const remove = () => {
    setRemoving(false)
    ask({ type: 'project', action: 'remove', name: p.name }).then(
      t => ctx.onSay(t || `Removed the project ${p.name}.`),
      (e: Error) => ctx.onSay(e.message, true),
    )
  }
  const tasks = p.openTasks ? `${plural(p.openTasks, 'open task')} name${p.openTasks === 1 ? 's' : ''} it and can't run until you add it again.` : "Tasks that name it can't run until you add it again."
  return (
    <li className={`set-row${open ? ' open' : ''}`} id={domId(`project-${p.name}`)}>
      <button type="button" className="set-row-head" aria-expanded={open} title={`${p.name}: ${p.path}`} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={p.testCommands.length ? 'repo' : 'warning'} />
        <span className="set-name">{p.name}</span>
        <span className="set-desc set-mono-end">{p.path}</span>
        <span className="set-end">{facts}</span>
      </button>
      {open && (
        <div className="set-edit">
          <dl className="set-form">
            <dt>Folder</dt>
            <dd className={ctx.editor ? 'set-ro-line' : undefined}>
              {ctx.editor ? (
                <>
                  <code className="set-path">{p.path}</code>
                  <Button secondary icon="folder-opened" disabled={!!said?.busy} onClick={pick}>
                    Change…
                  </Button>
                </>
              ) : (
                <TextLine label="Folder" mono value={p.path} onSave={move} />
              )}
            </dd>
            <dt>Test commands</dt>
            <dd>
              <ListEdit items={p.testCommands} max={MAX_COMMANDS} noun="command" placeholder="Add a command, such as npm test" disabled={!!said?.busy} onSave={cmds => void run(ask({ type: 'project', action: 'tests', name: p.name, testCommands: cmds }))} />
              <span className="set-note">{p.testCommands.length ? 'They run in its folder before its tasks merge.' : 'None yet: its tasks merge without tests.'} A project never runs the board's test commands.</span>
            </dd>
          </dl>
          <div className="set-actions">
            <Button secondary icon="trash" onClick={() => setRemoving(true)}>
              Remove the project
            </Button>
          </div>
          {removing && <Confirm text={`Remove ${p.name} from the board? Its folder stays as it is. ${tasks}`} yes="Remove the project" onYes={remove} onNo={() => setRemoving(false)} />}
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

/* ---------- scouts ---------- */

function ScoutsPart({ ctx, group }: { ctx: Ctx; group: PanelSettingGroup | undefined }) {
  return (
    <>
      {group?.settings.map(x => ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />)}
      {ctx.view.scouts.map(s => ctx.show(`scout-${s.name}`) && <ScoutItem key={s.name} ctx={ctx} scout={s} findings={group?.settings.find(x => x.name === 'scout_findings')} />)}
      {!ctx.view.scouts.length && ctx.show('scout-none') && <p className="set-empty set-pad">No scouts yet. Ask the lead to add one, such as “a scout that looks for missing tests every day”.</p>}
    </>
  )
}

/** A scout's settings: paused or not, how often it runs, its model, where its findings go and the projects it looks at. */
function ScoutItem({ ctx, scout, findings }: { ctx: Ctx; scout: PanelScout; findings: PanelSetting | undefined }) {
  const { said, run } = useSaid()
  const projects = ctx.view.settings?.projects ?? []
  const set = (field: 'pause' | 'resume' | 'every' | 'model' | 'findings' | 'projects', value?: string) => void run(ask({ type: 'scout-set', name: scout.name, field, ...(value !== undefined ? { value } : {}) }))
  const [model, setModel] = useSent(scout.model ?? '')
  const [goes, setGoes] = useSent<string>(scout.findings ?? '')
  const [looks, setLooks] = useSent<string[]>(scout.projects ?? [])
  const board = findings?.choices?.find(c => c.value === findings.value)?.label ?? findings?.value ?? 'auto'
  const names = [...new Set([...projects.map(p => p.name), ...looks])]
  const toggle = (name: string, on: boolean) => {
    const next = names.filter(n => (n === name ? on : looks.includes(n)))
    setLooks(next)
    set('projects', next.join(','))
  }
  return (
    <div className="set-item set-scout" id={domId(`scout-${scout.name}`)}>
      <div className="set-head">
        <Icon name={scout.running ? 'loading' : scout.paused ? 'debug-pause' : 'telescope'} />
        <span className="set-label set-mono-label">{scout.name}</span>
        <span className="set-scope" title={`Kept in its file, ${scout.file ?? 'in the scouts folder'}`}>
          Board
        </span>
        <span className="set-flag">{scout.running ? 'running now' : scout.paused ? 'paused' : scout.every}</span>
        <Button secondary disabled={!!said?.busy} icon={scout.paused ? 'debug-continue' : 'debug-pause'} onClick={() => set(scout.paused ? 'resume' : 'pause')}>
          {scout.paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      {scout.summary && <p className="set-about">{scout.summary}</p>}
      {scout.warning && <Warning text={scout.warning} />}
      <dl className="set-form">
        <dt>Every</dt>
        <dd>
          {scout.everyMinutes === undefined ? (
            <span className="set-ro">{scout.every}</span>
          ) : (
            <>
              <NumberField label={`How often ${scout.name} runs`} value={String(scout.everyMinutes)} min={0} unit="minutes" onSave={v => set('every', v)} />
              <span className="set-note">0: only when you run it</span>
            </>
          )}
        </dd>
        <dt>Model</dt>
        <dd>
          <Select combobox label={`${scout.name}'s model`} value={model} options={modelOptions(ctx.lead.models, model)} onChange={v => (setModel(v), set('model', v))} />
        </dd>
        <dt>Findings</dt>
        <dd>
          <Select
            label={`Where ${scout.name}'s findings go`}
            value={goes}
            options={[
              { value: '', label: `Board default (${board})`, description: 'Follows the Scout findings setting above' },
              { value: 'auto', label: 'auto', description: 'The lead decides; bugs usually go to todo' },
              { value: 'backlog', label: 'backlog', description: 'Every task from this scout waits in the backlog' },
            ]}
            onChange={v => (setGoes(v), set('findings', v))}
          />
        </dd>
        <dt>Projects</dt>
        <dd className="set-checks">
          {names.length ? (
            <>
              <span className="set-check-row">
                {names.map(n => (
                  <Check key={n} checked={looks.includes(n)} onChange={on => toggle(n, on)}>
                    <span className="set-mono">{n}</span>
                  </Check>
                ))}
              </span>
              <span className="set-note">None ticked: every project.</span>
            </>
          ) : (
            <span className="set-note">The board's own folder; the board has no projects.</span>
          )}
        </dd>
      </dl>
      <SaidLine said={said} />
      {scout.file && (
        <p className="set-links">
          <button type="button" className="link" onClick={() => tell({ type: 'open-file', path: scout.file! })}>
            Open {scout.file}
          </button>
        </p>
      )}
    </div>
  )
}

/* ---------- safety ---------- */

function SafetyPart({ ctx }: { ctx: Ctx }) {
  return (
    <>
      {SAFETY.map(x => ctx.show(`machine-${x.key}`) && <SafetyItem key={x.key} ctx={ctx} x={x} />)}
      {ctx.show('merge-checks') && <MergeChecks ctx={ctx} />}
    </>
  )
}

/** A safety switch: what it does in one sentence, which agents it limits, and what serve runs with now when that differs. */
function SafetyItem({ ctx, x }: { ctx: Ctx; x: (typeof SAFETY)[number] }) {
  const live = ctx.view.settings?.safety
  const agents = ctx.view.settings?.agents ?? ctx.lead.agents.list.find(a => a.id === ctx.lead.agents.current)
  const idle = agents && !x.agents.includes(agents.id) ? `Not used now: the agents here are ${agents.name}'s.` : ''
  const sandbox = x.key === 'safety.sandbox'
  return (
    <MachineItem
      ctx={ctx}
      k={x.key}
      about={false}
      readOnly={live && <>{liveOn(live, x.live) ? 'On' : 'Off'} now. Change it in the editor's Settings: <code>symcc.{x.key}</code></>}
      extra={
        <>
          <p className="set-note">
            For {x.who}. {MACHINE[x.key].more}
            {idle && ` ${idle}`}
          </p>
          <LiveState ctx={ctx} x={x} />
          {sandbox && <Writable ctx={ctx} />}
        </>
      }
    >
      {m => (
        <Check checked={!!m.value} onChange={on => m.change(on)}>
          {MACHINE[x.key].about}
        </Check>
      )}
    </MachineItem>
  )
}

const liveOn = (live: NonNullable<PanelView['settings']>['safety'], key: (typeof SAFETY)[number]['live']) => (key === 'sandbox' ? live.sandbox !== 'off' : live[key])

/** What serve runs with now, when it isn't what the switch says: on its way back, no sandbox on this machine, or a symcc that keeps it as it was. */
function LiveState({ ctx, x }: { ctx: Ctx; x: (typeof SAFETY)[number] }) {
  const live = ctx.view.settings?.safety
  const want = ctx.editor?.settings[x.key]
  if (!live || want === undefined) return null
  if (x.live === 'sandbox' && want && live.sandbox === 'none' && !ctx.restarting)
    return (
      <p className="set-live">
        <Icon name="warning" />
        <span>This machine has no sandbox{live.sandboxWhy ? `: ${live.sandboxWhy}` : ''}. The commands run as before.</span>
      </p>
    )
  const on = liveOn(live, x.live)
  if (on === !!want) return null
  if (ctx.restarting)
    return (
      <p className="set-live">
        <Icon name="loading" />
        <span>Restarting symcc…</span>
      </p>
    )
  return (
    <p className="set-live">
      <Icon name="info" />
      {on ? (
        <span>symcc still runs with it on: this symcc keeps it on. Update symcc to turn it off.</span>
      ) : (
        <span>
          symcc runs with it off for now;{' '}
          <button type="button" className="link" onClick={() => ctx.goTo('actions')}>
            restart symcc
          </button>{' '}
          to turn it on.
        </span>
      )}
    </p>
  )
}

/** The more folders the sandboxed commands may write: a list with a folder picker. */
function Writable({ ctx }: { ctx: Ctx }) {
  const m = useMachine(ctx, 'safety.sandboxWritable')
  const row = MACHINE['safety.sandboxWritable']
  const live = ctx.view.settings?.safety.writable ?? []
  if (!ctx.editor)
    return live.length ? (
      <p className="set-ro">
        It may also write {live.map((f, i) => [i ? ', ' : '', <code key={f}>{f}</code>])}.
      </p>
    ) : null
  return (
    <div className={`set-sub${m.modified ? ' modified' : ''}`} id={domId('machine-safety.sandboxWritable')}>
      <p className="set-sub-label">
        {row.label}
        {m.modified && (
          <button type="button" className="link set-reset" title="Reset to the default: none" onClick={m.reset}>
            Reset
          </button>
        )}
      </p>
      <p className="set-note">
        {row.about} Full paths; ~ is your home folder.{!ctx.editor.settings['safety.sandbox'] && ' They count only while the sandbox is on.'}
      </p>
      <ListEdit items={m.value} noun="folder" placeholder="~/.npm" pick={() => ask({ type: 'pick-folder', title: 'A folder the sandboxed commands may write' })} onSave={m.change} />
      {m.confirm}
      <SaidLine said={m.said} />
    </div>
  )
}

/** The last layer: what a finished change passes before it merges, each with a link to its setting. */
function MergeChecks({ ctx }: { ctx: Ctx }) {
  const all = ctx.view.settings?.groups.flatMap(g => g.settings) ?? []
  const get = (name: string) => all.find(x => x.name === name)
  const tests = get('test_commands')
  const checker = get('checker')
  const untested = get('tests_with_changes')
  const mode = get('mode')
  const testsOn = !!tests && (tests.lines?.length ?? (tests.value ? 1 : 0)) > 0
  const rows: { on: boolean; label: string; text: string; key: string; link: string }[] = [
    { on: testsOn, label: 'Tests', text: testsOn ? (tests?.lines?.join(' · ') ?? tests?.value ?? '') : 'none: changes merge untested', key: 'board-test_commands', link: 'Test commands' },
    { on: checker?.value === 'on', label: 'Checker', text: checker?.choices?.find(c => c.value === checker.value)?.note ?? checker?.shown ?? '', key: 'board-checker', link: 'Checker' },
    { on: !!untested && untested.value !== 'off', label: 'Code without tests', text: untested?.choices?.find(c => c.value === untested.value)?.note ?? untested?.shown ?? '', key: 'board-tests_with_changes', link: 'Code without tests' },
    { on: ctx.view.mode === 'review', label: 'Your approval', text: ctx.view.mode === 'review' ? 'finished work waits for you to approve it' : `none asked in ${mode?.shown ?? ctx.view.mode} mode`, key: 'board-mode', link: 'Mode' },
  ]
  return (
    <Item id="merge-checks" label="Before anything merges" scope="board" about="A finished change passes these before it joins the project's branch.">
      <ul className="set-layers">
        {rows.map(r => (
          <li key={r.key} className={r.on ? 'on' : 'off'}>
            <Icon name={r.on ? 'pass' : 'circle-slash'} />
            <span className="set-layer-label">{r.label}</span>
            <span className="set-layer-text">{r.text}</span>
            <button type="button" className="link" onClick={() => ctx.goTo(r.key)}>
              {r.link}
            </button>
          </li>
        ))}
      </ul>
    </Item>
  )
}

/* ---------- board and alerts, connection ---------- */

function AlertsPart({ ctx, group }: { ctx: Ctx; group: PanelSettingGroup | undefined }) {
  const xs = group?.settings ?? []
  const notify = (
    <MachineItem
      key="editor-notify"
      ctx={ctx}
      k="notify"
      about={false}
      extra={<p className="set-note">The editor's own, on this machine. Alert above is the board's: a sound or a voice, the same in every window on this project.</p>}
    >
      {m => (
        <Check checked={!!m.value} onChange={on => m.change(on)}>
          {MACHINE.notify.about}
        </Check>
      )}
    </MachineItem>
  )
  return (
    <>
      {xs.map(x => [ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />, x.name === 'notify' && ctx.show('machine-notify') && notify])}
      {!xs.some(x => x.name === 'notify') && ctx.show('machine-notify') && notify}
    </>
  )
}

/** The symcc the extension runs: its version, where it came from and its folder; the editor's picker of another, and its update. */
function InUse({ ctx }: { ctx: Ctx }) {
  const [asking, setAsking] = useState(false)
  const { said, setSaid } = useSaid()
  const s = ctx.editor?.symcc
  if (!s) return null
  const running = ctx.view.counts.running
  const update = () => {
    setAsking(false)
    tell({ type: 'update-symcc' })
    setSaid({ busy: false, text: 'The update runs in the terminal panel; symcc restarts from the updated copy once it worked.' })
  }
  return (
    <Item id="in-use" label="symcc in use" about={`symcc ${s.version} from ${s.from}`} said={said}>
      <span className="set-ro-line">
        <code className="set-path">{s.root}</code>
        <span className="set-ro-line">
          <Button secondary icon="arrow-swap" onClick={() => tell({ type: 'choose-symcc' })}>
            Choose…
          </Button>
          <Button secondary icon="sync" onClick={() => (running ? setAsking(true) : update())}>
            Update
          </Button>
        </span>
      </span>
      {asking && <Confirm text={`Updating restarts symcc once it worked: ${running === 1 ? 'the running worker stops and its task goes' : `the ${running} running workers stop and their tasks go`} back to the board. Update it?`} yes="Update and restart" onYes={update} onNo={() => setAsking(false)} />}
    </Item>
  )
}

function AdvancedPart({ ctx }: { ctx: Ctx }) {
  const [asking, setAsking] = useState(false)
  const { said, wait } = useRestartSaid(ctx, 'symcc restarted.', null)
  const restart = () => {
    setAsking(false)
    tell({ type: 'restart' })
    wait('Restarting symcc…')
  }
  const source = ctx.editor?.settings.source
  const named = SOURCES.find(x => x.value === source && x.value !== 'auto')
  return (
    <>
      {ctx.show('machine-proxy') && <MachineItem ctx={ctx} k="proxy">{m => <TextLine label="Proxy" mono placeholder="http://proxy.example.com:912" value={m.value} onSave={m.change} />}</MachineItem>}
      {ctx.show('in-use') && <InUse ctx={ctx} />}
      {ctx.show('machine-source') && source && (
        <MachineItem ctx={ctx} k="source" extra={!!ctx.editor?.settings.pluginPath && <p className="set-note">The plugin path below is set, so symcc runs from that folder.</p>}>
          {m => <Select label="Source" value={m.value} options={SOURCES} onChange={v => m.change(SOURCES.find(x => x.value === v)?.value ?? 'auto')} />}
        </MachineItem>
      )}
      {ctx.show('machine-pluginPath') && (
        <MachineItem ctx={ctx} k="pluginPath">
          {m => (
            <span className="set-ro-line">
              {m.value ? <code className="set-path">{m.value}</code> : <span className="set-note">{named ? `The newest symcc ${named.label} installed` : 'The newest installed symcc'}</span>}
              <Button secondary icon="folder-opened" onClick={() => void ask({ type: 'pick-folder', title: 'Choose the symcc folder' }).then(p => p && m.change(p), (e: Error) => ctx.onSay(e.message, true))}>
                Choose…
              </Button>
            </span>
          )}
        </MachineItem>
      )}
      {ctx.show('machine-nodePath') && <MachineItem ctx={ctx} k="nodePath">{m => <TextLine label="Node path" mono placeholder="/usr/local/bin/node" value={m.value} onSave={m.change} />}</MachineItem>}
      {ctx.show('actions') && (
        <Item id="actions" label="symcc" flags={ctx.editor && <span className="set-flag">extension {ctx.editor.version}</span>} about="Restart symcc after a change it didn't pick up; the log says what it did and why it stopped." said={said}>
          <Button secondary icon="debug-restart" onClick={() => (ctx.view.counts.running ? setAsking(true) : restart())}>
            Restart symcc
          </Button>
          <Button secondary icon="output" onClick={() => tell({ type: 'log' })}>
            Show log
          </Button>
          {ctx.editor && (
            <Button secondary icon="settings-gear" onClick={() => tell({ type: 'open-settings' })}>
              Open in VS Code Settings
            </Button>
          )}
          {asking && <Confirm text={`Restart symcc? ${ctx.view.counts.running === 1 ? 'The running worker stops and its task goes' : `The ${ctx.view.counts.running} running workers stop and their tasks go`} back to the board.`} yes="Restart symcc" onYes={restart} onNo={() => setAsking(false)} />}
        </Item>
      )}
    </>
  )
}
