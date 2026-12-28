// The Settings page: every setting of the board, its roles, task types, projects and scouts, and the extension's own,
// in one place, drawn like VS Code's Settings editor: a search box over a table of contents and the sections, each
// setting a row with its label, where it is kept and what it does on the left and its control on the right, and VS
// Code's bar beside it while it is not at its default. T-2050: the sections are in the other clients' categories, in
// their order (SETTING_GROUPS: Work, Checks before merging, Workers, Board and alerts), then the parts only this page
// has (Projects and scouts, This editor); a category of more parts holds them as sub-parts. The board's settings go to
// serve, which keeps them in the board's file; the extension's own (symcc.*) go to the extension, which restarts serve
// when serve runs with them.
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { EditorSettingKey } from '../../contract'
import type { BoardPage, PanelSettingGroup, PanelView } from '../../protocol'
import type { EditorInfo, Lead, Say } from './App'
import { Icon } from './parts'
import { Section } from './section'
import { Textfield, valueOf } from './ui'
import { MACHINE, SOURCES, SAFETY, RESTART_WAIT_MS, plural, words, samePath, baseName, domId, Ctx, Dir, Entry, Part, useEngine, Select, BoardItem, MachineItem, agentName, agentOptions, effectiveWorkerAgents, modelOptions, useAgentModels, editorSettings } from './settings-controls'
import { DefsPart } from './settings-defs'
import { ProjectsPart } from './settings-projects'
import { ScoutsPart, SafetyPart, AlertsPart, AdvancedPart, MergeChecks, WEB_BOARD_ABOUT } from './settings-scouts-safety'
import { ModelsPart } from './settings-models'
import { PROVIDER_TEMPLATES } from '../../providers'
import { TYPE_WORDS } from './models'
import { APPEARANCE_ABOUT, BOUND_SET, DEVICE_SOUND_ABOUT, DEVICE_SOUND_LABEL, boundSet } from '../../../web/web-words'
import { boundClient } from './bridge'
import './settings.css'

/** The page's parts; the `section` prop names one, or one of the categories that hold them (CATEGORIES), to show. */
export type SettingsSection = 'agents' | 'models' | 'work' | 'checks' | 'roles' | 'kinds' | 'projects' | 'scouts' | 'safety' | 'alerts' | 'advanced' | 'workers' | 'projects-scouts' | 'editor'

const TITLES: Record<SettingsSection, string> = {
  agents: 'Agents',
  models: 'Models',
  work: 'Work',
  checks: 'Checks before merging',
  roles: 'Roles',
  kinds: 'Task types',
  projects: 'Projects',
  scouts: 'Scouts',
  safety: 'Safety',
  alerts: 'Board and alerts',
  advanced: 'Connection and advanced',
  workers: 'Workers',
  'projects-scouts': 'Projects and scouts',
  editor: 'This editor',
}

/**
 * T-2050: the page's categories in order, each with its parts: first the other clients' (SETTING_GROUPS), then the
 * ones only this page has. A board group none of the page's parts takes goes after Board and alerts, a category of its own.
 */
export const CATEGORIES: readonly { id: SettingsSection; parts: readonly string[] }[] = [
  { id: 'work', parts: ['work'] },
  { id: 'checks', parts: ['checks'] },
  { id: 'workers', parts: ['roles', 'kinds'] },
  { id: 'alerts', parts: ['alerts'] },
  { id: 'projects-scouts', parts: ['projects', 'scouts'] },
  { id: 'editor', parts: ['agents', 'models', 'safety', 'advanced'] },
]

export type Category = { id: string; title: string; parts: Part[] }

/** The categories `parts` (partsOf, maybe cut by a search) fall in, in order; one with none of them left is not there. */
export function categoriesOf(parts: Part[]): Category[] {
  const by = new Map(parts.map(p => [p.id, p]))
  const named = new Set(CATEGORIES.flatMap(c => c.parts))
  const out: Category[] = []
  for (const c of CATEGORIES) {
    const ps = c.parts.map(id => by.get(id)).filter((p): p is Part => !!p)
    if (ps.length) out.push({ id: c.id, title: c.parts.length === 1 ? ps[0]!.title : TITLES[c.id], parts: ps })
    if (c.id === 'alerts') out.push(...parts.filter(p => !named.has(p.id)).map(p => ({ id: p.id, title: p.title, parts: [p] })))
  }
  return out
}

/** How many settings `parts` hold (a search's matches when cut by one): the entries that are settings, not the page's own extras. */
const settingsIn = (parts: Part[]) => parts.reduce((n, p) => n + p.entries.filter(e => !e.extra).length, 0)

/** A category drawn as one section: a single part with the category's own id. */
const flat = (c: Category) => c.parts.length === 1 && c.parts[0]!.id === c.id

/** The section each of the board's setting groups goes in, found by a setting it holds; a group none of these names gets a section of its own. */
const GROUP_AT: Record<string, SettingsSection> = { mode: 'work', max_parallel: 'work', max_minutes: 'work', test_sets: 'checks', tests_with_changes: 'checks', checker: 'checks', notify: 'alerts', archive_days: 'alerts', open_on_start: 'alerts' }

/** The merge-checks summary: in Checks before merging, or under Safety while the board sends no settings. */
const MERGE_CHECKS: Entry = { key: 'merge-checks', words: 'before anything merges merge checks tests checker code without tests your approval approve merge review safety' }

/** The sections the page has, each with what the search looks through: one entry per setting, role, task type, project or scout. */
export function partsOf(view: PanelView, editor: EditorInfo | null, lead: Lead): Part[] {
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
    (g?.settings ?? []).map(x => ({ key: `board-${x.name}`, words: words(x.label, x.about, x.name, x.value, x.shown, 'board', ...(x.choices ?? []).flatMap(c => [c.label, c.note])) }))
  const allModels = [...lead.models, ...Object.values(lead.modelsByAgent ?? {}).flat()]
  const modelName = (id: string | undefined) => allModels.find(m => m.id === id)?.label
  const roles = (s?.roles ?? []).map(r => ({ key: `role-${r.name}`, words: words('role', r.name, r.description, r.agents, r.model, ...r.skills, r.file, r.source, r.off && 'off', r.web && 'web', r.prose && 'prose') }))
  const kinds = (s?.kinds ?? []).map(k => ({ key: `kind-${k.name}`, words: words('task type kind', k.name, k.description, k.workflow, k.file, k.source, k.off && 'off') }))
  const projects = (s?.projects ?? []).map(p => ({ key: `project-${p.name}`, words: words('project repository', p.name, p.path, ...p.testSets.map(s => s.name)) }))
  const folders = (editor?.folders ?? []).slice(1).filter(f => !(s?.projects ?? []).some(p => samePath(p.path, f)) && !(s && samePath(f, s.root)))
  const scouts = view.scouts.map(x => ({ key: `scout-${x.name}`, words: words('scout', x.name, x.summary, x.every, x.agents, x.model, ...(x.projects ?? []), x.paused && 'paused') }))
  const own = editor?.models
  const providers: Entry[] = own
    ? [
        ...(own.problems.length ? [{ key: 'provider-problems', words: words('provider problems', ...own.problems), extra: true as const }] : []),
        ...own.providers.map(p => ({ key: `provider-${p.id}`, words: words('model provider', p.name, p.id, TYPE_WORDS[p.type], p.baseUrl, own.keys[p.id] ? 'key set' : 'no key', p.off && 'off', ...p.models.flatMap(m => [m.id, m.name])) })),
        { key: 'provider-add', words: words('add a provider model server api key', ...PROVIDER_TEMPLATES.flatMap(t => [t.label, t.detail])), extra: true },
        { key: 'cursor-key', words: words('cursor api key account', own.cursorKey ? 'set' : 'not set') },
      ]
    : [{ key: 'provider-old', words: 'models providers api key update the extension', extra: true }]
  const safety: Part = { id: 'safety', title: TITLES.safety, entries: [...SAFETY.map(x => machine(x.key, x.who, x.key === 'safety.sandbox' ? words(MACHINE['safety.sandboxWritable'].label, MACHINE['safety.sandboxWritable'].about, value(editor?.settings['safety.sandboxWritable'])) : '')), ...(s ? [] : [MERGE_CHECKS])] }
  const parts: Part[] = [
    ...(s
      ? ([
          { id: 'work', title: placed.get('work')?.title ?? TITLES.work, group: placed.get('work'), entries: board(placed.get('work')) },
          { id: 'checks', title: placed.get('checks')?.title ?? TITLES.checks, group: placed.get('checks'), entries: [...board(placed.get('checks')), { key: 'merge-checks', words: MERGE_CHECKS.words }] },
          { id: 'roles', title: TITLES.roles, entries: [...roles, { key: 'role-new', words: 'new role add a role', extra: true }] },
          { id: 'kinds', title: TITLES.kinds, entries: [...kinds, { key: 'kind-new', words: 'new task type add a task type kind', extra: true }] },
        ] satisfies Part[])
      : []),
    { id: 'alerts', title: placed.get('alerts')?.title ?? TITLES.alerts, group: placed.get('alerts'), entries: [...board(placed.get('alerts')), machine('notify'), ...(editor?.web ? [{ key: 'web-appearance', words: words('appearance theme dark light system mode colour color', APPEARANCE_ABOUT) }, { key: 'web-sound', words: words(DEVICE_SOUND_LABEL, 'mute voice chime phone browser', DEVICE_SOUND_ABOUT) }] : [])] },
    ...extra.map(p => ({ ...p, entries: board(p.group) })),
    ...(s
      ? ([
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
    { id: 'agents', title: TITLES.agents, entries: [machine('agents', ...lead.agents.list.map(a => a.name)), machine('leadModel', modelName(editor?.settings.leadModel) ?? ''), machine('workerAgents', ...lead.agents.list.map(a => a.name)), machine('workerModel', modelName(editor?.settings.workerModel) ?? '')] },
    ...(editor ? [{ id: 'models', title: TITLES.models, entries: providers }] : []),
    safety,
    {
      id: 'advanced',
      title: TITLES.advanced,
      entries: [
        ...(editor?.webBoard || editor?.web ? [{ key: 'web-board', words: words('web board phone link links copy open browser tabs start stop on off wi-fi anywhere tunnel', WEB_BOARD_ABOUT, ...(editor.webBoard?.on ? editor.webBoard.links : [])) }] : []),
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
  const [current, setCurrent] = useState<string>(section ?? '')
  const [scrolled, setScrolled] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const pinned = useRef<string | null>(null)
  const going = useRef<{ section: string } | { key: string } | null>(null)
  // T-2107: each category is a fold. `folds` is the owner's open and close, kept while the page is open (a board refresh
  // too); a category the owner never touched is open only when it is the first. A search opens every category it
  // leaves (each holds a match); a fold closed during a search is that search's own, gone when the search changes.
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [searchFolds, setSearchFolds] = useState<{ query: string; folds: Record<string, boolean> }>({ query: '', folds: {} })
  const opening = useRef<{ section: string } | { key: string } | null>(null)
  const openNow = useRef<(cat: string) => boolean>(() => true)
  const openCat = useRef<(cat: string, open: boolean) => void>(() => undefined)
  const catOf = useRef<(x: string) => string | undefined>(() => undefined)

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
  const cats = categoriesOf(parts)
  const at = cats.some(c => c.id === current || c.parts.some(p => p.id === current)) ? current : (cats[0]?.id ?? '')
  const first = categoriesOf(all.filter(p => p.entries.length))[0]?.id
  const asked = terms.length && searchFolds.query === query ? searchFolds.folds : {}
  const isOpen = (cat: string) => asked[cat] ?? (terms.length ? true : (folds[cat] ?? cat === first))
  const setOpen = (cat: string, open: boolean) => {
    if (terms.length) setSearchFolds(s => ({ query, folds: { ...(s.query === query ? s.folds : {}), [cat]: open } }))
    else setFolds(f => ({ ...f, [cat]: open }))
  }
  openNow.current = isOpen
  openCat.current = setOpen
  catOf.current = x => cats.find(c => c.id === x || c.parts.some(p => p.id === x || p.entries.some(e => e.key === x)))?.id

  /** Opens the category part or setting `x` is in when it is closed, and says so: the caller goes to it once it is drawn open. */
  const opened = (x: string) => {
    const cat = catOf.current(x)
    if (!cat || openNow.current(cat)) return false
    openCat.current(cat, true)
    return true
  }

  /** Picks the section the top of the list is in for the table of contents; one just picked there stays while the list can't scroll to it. */
  const spy = useCallback(() => {
    const box = list.current
    if (!box) return
    setScrolled(box.scrollTop > 0)
    const top = box.getBoundingClientRect().top
    let here: string | null = null
    for (const el of box.querySelectorAll<HTMLElement>('[data-sec]')) {
      if (!el.getClientRects().length) continue // a part in a closed fold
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
    if (opened(id)) {
      opening.current = { section: id }
      pinned.current = id
      setCurrent(id)
      return true
    }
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
    if (opened(key)) {
      opening.current = { key }
      return
    }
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
  // a category opened to go to a part or a setting in it: gone to once it is drawn open
  useEffect(() => {
    const go = opening.current
    if (!go) return
    opening.current = null
    if ('key' in go) goTo(go.key, false)
    else jump(go.section)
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
          <Toc cats={cats} current={at} counts={!!terms.length} onPick={jump} />
          <div className={`set-list${scrolled ? ' scrolled' : ''}`} ref={list} onScroll={spy} onWheel={unpin} onPointerDown={unpin} onKeyDown={unpin}>
            <div className="set-in">
              {editor?.bound || boundClient() === 'claude' ? (
                <p className="set-note-line">
                  <Icon name="link" />
                  <span>{boundSettingsLine()}</span>
                </p>
              ) : editor?.web && (
                <p className="set-note-line">
                  <Icon name="info" />
                  <span>{WEB_HOST_LINE}</span>
                </p>
              )}
              {!editor && boundClient() !== 'claude' && (
                <p className="set-note-line">
                  <Icon name="info" />
                  <span>This symcc extension can't change its own settings here: the agents, the models, safety and the connection show as they are. Update the extension to change them on this page.</span>
                </p>
              )}
              {!view.settings && (
                <p className="set-note-line">
                  <Icon name="info" />
                  <span>{view.out?.includes('settings') ? "Getting the board's settings…" : "symcc hasn't sent the board's settings. An older symcc doesn't: update it to change the board's settings, roles, task types and projects here."}</span>
                </p>
              )}
              {cats.map(c => (
                <div key={c.id} className="set-cat" data-cat={c.id} data-sec={c.id} id={domId(c.id)}>
                  <Section heading={c.title} count={settingsIn(c.parts)} open={isOpen(c.id)} className="set-fold" onOpenChange={open => setOpen(c.id, open)}>
                    {flat(c) ? (
                      <>
                        <Hint ctx={ctx} part={c.parts[0]!} />
                        <PartBody ctx={ctx} part={c.parts[0]!} />
                      </>
                    ) : (
                      <>
                        <CatHint ctx={ctx} id={c.id} />
                        {c.parts.map(p => (
                          <PartSection key={p.id} ctx={ctx} part={p} />
                        ))}
                      </>
                    )}
                  </Section>
                </div>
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

/** A part of a category of more parts, in its fold: its title, the line under it and its settings. */
function PartSection({ ctx, part }: { ctx: Ctx; part: Part }) {
  return (
    <section className="set-sec set-part" data-sec={part.id} id={domId(part.id)} aria-labelledby={domId(`${part.id}-title`)}>
      <h3 className="set-sec-title set-part-title" id={domId(`${part.id}-title`)}>
        {part.title}
      </h3>
      <Hint ctx={ctx} part={part} />
      <PartBody ctx={ctx} part={part} />
    </section>
  )
}

/** The line under a category of more parts: the board's own words for its group when it has them. */
function CatHint({ ctx, id }: { ctx: Ctx; id: string }) {
  const text = id === 'workers' ? ctx.view.settings?.groups.find(g => g.title === TITLES.workers)?.hint : id === 'editor' ? "Kept on this machine, not in the project: whose agents run and on which models, what limits them, and how symcc runs here." : ''
  return text ? <p className="set-hint">{text}</p> : null
}

/**
 * The table of contents: a row per category and, under one of more parts, a row per part; the one in view selected
 * like a list's selection (its category's row marked too); arrow keys move through it.
 */
function Toc({ cats, current, counts, onPick }: { cats: Category[]; current: string; counts: boolean; onPick: (id: string) => void }) {
  const box = useRef<HTMLUListElement>(null)
  const count = settingsIn
  const rows = cats.flatMap(c => [
    { id: c.id, title: c.title, n: count(c.parts), sub: false, in: !flat(c) && c.parts.some(p => p.id === current) },
    ...(flat(c) ? [] : c.parts.map(p => ({ id: p.id, title: p.title, n: count([p]), sub: true, in: false }))),
  ])
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1
    const r = rows[to]
    if (!r) return
    e.preventDefault()
    onPick(r.id)
    box.current?.querySelectorAll<HTMLButtonElement>('button')[to]?.focus()
  }
  return (
    <nav className="set-toc" aria-label="Sections">
      <ul ref={box}>
        {rows.map((r, i) => (
          <li key={r.id}>
            <button type="button" className={`set-toc-row${r.sub ? ' set-toc-sub' : ' set-toc-cat'}${r.in ? ' in' : ''}`} data-toc={r.id} aria-current={r.id === current || undefined} tabIndex={r.id === current ? 0 : -1} onClick={() => onPick(r.id)} onKeyDown={e => move(e, i)}>
              <span>{r.title}</span>
              {counts && <span className="set-toc-count">{r.n || ''}</span>}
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
    ) : part.id === 'models' ? (
      "Run the lead and the agents on models of your own: a company or local server, or a service you have an API key for. Keys stay in the editor's secret storage, never in settings or the project."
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
        What limits the agents, in the order it acts; the checks a change passes before it merges are under {TITLES.checks}. Changing a switch restarts symcc.{' '}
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
    case 'models':
      return <ModelsPart ctx={ctx} />
    case 'roles':
      return <DefsPart ctx={ctx} noun="role" />
    case 'kinds':
      return <DefsPart ctx={ctx} noun="kind" />
    case 'projects':
      return <ProjectsPart ctx={ctx} />
    case 'scouts':
      return <ScoutsPart ctx={ctx} group={part.group} />
    case 'safety':
      return (
        <>
          <SafetyPart ctx={ctx} />
          {!ctx.view.settings && ctx.show('merge-checks') && <MergeChecks ctx={ctx} />}
        </>
      )
    case 'checks':
      return (
        <>
          {part.group?.settings.map(x => ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />)}
          {ctx.show('merge-checks') && <MergeChecks ctx={ctx} />}
        </>
      )
    case 'alerts':
      return <AlertsPart ctx={ctx} group={part.group} />
    case 'advanced':
      return <AdvancedPart ctx={ctx} />
    default:
      return <>{part.group?.settings.map(x => ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />)}</>
  }
}

/**
 * T-1843: what the web board's Settings page says first: it is a host of its own, where its machine settings are kept,
 * and when a change takes effect.
 */
export const WEB_HOST_LINE =
  'This board runs in the browser as a host of its own, like any other client of this project. Its agents, models, safety and connection are kept on this machine in ~/.symcc/web-settings.json; a change restarts its symcc, so the next lead turn runs with it. Which symcc it runs and editor notifications are set in VS Code or Cursor.'
/** T-1987: what a web board bound to VS Code's chat says first on its Settings page. */
export const boundSettingsLine = () =>
  boundClient() === 'claude'
    ? `This board is a Claude Code session's own chat, so its settings are ${boundSet('claude')} (/symcc-settings there) and show here read-only. Permission prompts stay in the terminal.`
    : `This board is VS Code's own chat, so its settings are VS Code's: each is ${BOUND_SET}, and shows here read-only.`

/* ---------- how a change goes ---------- */

export function AgentsPart({ ctx }: { ctx: Ctx }) {
  const { lead, show } = ctx
  const live = ctx.view.settings?.agents
  const liveWorker = ctx.view.settings?.workerAgents
  const leadAgent = editorSettings(ctx)?.agents?.trim() || live?.id || lead.agents.current
  const workerAgent = effectiveWorkerAgents(ctx)
  useAgentModels(ctx, leadAgent)
  useAgentModels(ctx, workerAgent)
  const sameLeadLabel = leadAgent ? `Same as lead (${agentName(ctx, leadAgent)})` : 'Same as lead'
  return (
    <>
      {show('machine-agents') && (
        <MachineItem ctx={ctx} k="agents" readOnly={<>{agentName(ctx, live?.id ?? lead.agents.current)} now. Change it in the editor's Settings: <code>symcc.agents</code></>}>
          {m => <Select label="Lead agents" value={m.value} options={agentOptions(ctx, m.value)} onChange={m.change} />}
        </MachineItem>
      )}
      {show('machine-leadModel') && (
        <MachineItem ctx={ctx} k="leadModel" extra={lead.settings.modelLabel && <p className="set-note">The chat runs on {lead.settings.modelLabel} now.</p>}>
          {m => <Select combobox label="Lead model" value={m.value} options={modelOptions(ctx, m.value, leadAgent)} onChange={m.change} />}
        </MachineItem>
      )}
      {show('machine-workerAgents') && (
        <MachineItem ctx={ctx} k="workerAgents" readOnly={<>{liveWorker?.name ?? agentName(ctx, workerAgent)} now. Change it in the editor's Settings: <code>symcc.workerAgents</code></>}>
          {m => <Select label="Worker agents" value={m.value} options={agentOptions(ctx, m.value, sameLeadLabel, 'Uses the Lead agents setting above')} onChange={m.change} />}
        </MachineItem>
      )}
      {show('machine-workerModel') && (
        <MachineItem ctx={ctx} k="workerModel">
          {m => <Select combobox label="Worker model" value={m.value} options={modelOptions(ctx, m.value, workerAgent)} onChange={m.change} />}
        </MachineItem>
      )}
    </>
  )
}

/* ---------- roles and task types ---------- */
