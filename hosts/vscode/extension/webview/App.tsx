// The board panel, drawn like the workbench around it: VS Code's panel tabs (Now, Board, Worktrees, Scouts, Memory)
// with the project, its counts, the mode switch and two title-bar buttons (Settings, How symcc works) at their right,
// and the page under them. Now is the lead's chat in the main area and the work beside it as folding views, the way
// VS Code stacks views in a side bar: what needs the owner (each decided in place when opened), what runs, what's next.
// Settings and the Guide open in place of the tab's page, with no tab shown as selected.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentChoice, BoardPage, ChatItem, EngineState, LeadSettings, ModelInfo, NetworkProblem, PanelAction, PanelActionId, PanelChecker, PanelFollows, PanelLane, PanelMode, PanelNeed, PanelNews, PanelOrgMem, PanelScout, PanelSize, PanelStep, PanelTask, PanelTimeline, PanelView, SlashItem } from '../../protocol'
import type { EditorSettings, ExtensionToWebview } from '../../contract'
import { LEAD_AGENT, addStep, appendStep } from '../../steps'
import { ask, getDraft, getSelectedTask, getTimelineOpen, onMessage, setDraft, setSelectedTask, setTimelineOpen, tell } from './bridge'
import { LeadChat, ReportResultBadge, useDismiss } from './chat'
export { ReportResultBadge }
import { GuidePage } from './guide'
import { LOGO_PLAY_MS, logoClicks } from './logo'
import { SettingsPage } from './settings'
import { Icon, IdleNote, Linked, Mark, Markdown, STATION_WORD, Size, ago, duration, tokensWord, useNow } from './parts'
import { SessionViewer, TaskSession, latestStep, leadSessionRequest, openSession, stepIcon, stepWords, taskSessionRequest, type SessionRequest } from './session'
import { DependenciesPanel, TaskDepChips } from './deps'
import { TaskStageStepper, TaskStatusStrip, TaskTimelineList, TaskTimelinePanel } from './timeline'
import { Badge, Button, Collapsible, TabHeader, TabPanel, Tabs, Textarea, Textfield, focusMe, valueOf } from './ui'
import { Worktrees, type WorktreeList } from './worktrees'

export { Size }

type Page = BoardPage
/** A page with a tab; Settings and the Guide open from their buttons at the tabs' right. */
type TabPage = Exclude<Page, 'settings' | 'guide'>
/** What a page brings into view as it opens: a task or a need, by id. A new one each time, so asking twice works. */
export type Focus = { id: string; seq?: number }
type Notice = { text: string; bad: boolean; at: number }
export type Say = (text: string, bad?: boolean) => void
export type Steps = Record<string, PanelStep[]>
/** The lead chat's model and mode, the account's models (and cached lists per SDK), the slash commands, and whose agents run. */
export type Lead = { settings: LeadSettings; models: ModelInfo[]; modelsByAgent?: Record<string, ModelInfo[]>; slash: SlashItem[]; agents: { list: AgentChoice[]; current: string } }
/**
 * What the extension tells of itself: its version, its settings (symcc.*), the workspace's folders, the symcc it runs
 * and the owner's own model providers with which have a key; null from an extension from before.
 */
export type EditorInfo = Omit<Extract<ExtensionToWebview, { type: 'editor' }>, 'type'>

/** The words of the board's empty list (hooks/core/panel.ts ALL_CLEAR). */
const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

type SessionDataMsg = { id: number; agent: string; steps: PanelStep[]; source: 'file' | 'memory' | 'empty' }
type SymccHooks = {
  onGo?: (page: Page, task?: string) => void
  onSessionData?: (data: SessionDataMsg) => void
  onStep?: (agent: string, step: PanelStep) => void
}

/** What serve and the extension send, kept as it comes: the board, the lead's chat, serve's state, every agent's steps. */
export function useSymcc(hooks?: ((page: Page, task?: string) => void) | SymccHooks) {
  const [view, setView] = useState<PanelView | null>(null)
  const [chat, setChat] = useState<ChatItem[]>([])
  const [busy, setBusy] = useState(false)
  const [engine, setEngine] = useState<EngineState>({ state: 'starting' })
  const [network, setNetwork] = useState<NetworkProblem | null>(null)
  const [steps, setSteps] = useState<Steps>({})
  const [lead, setLead] = useState<Lead>({ settings: { mode: 'agent' }, models: [], modelsByAgent: {}, slash: [], agents: { list: [], current: '' } })
  const [trees, setTrees] = useState<WorktreeList | null>(null)
  const [editor, setEditor] = useState<EditorInfo | null>(null)
  const h = useRef<SymccHooks>({})
  h.current = typeof hooks === 'function' ? { onGo: hooks } : (hooks ?? {})

  useEffect(() => {
    const off = onMessage(m => {
      if (m.type === 'view') setView(m.view)
      else if (m.type === 'chat') (setChat(m.items), setBusy(m.busy))
      else if (m.type === 'engine') setEngine(m.engine)
      else if (m.type === 'network') setNetwork(m.problem)
      else if (m.type === 'steps') setSteps(m.all)
      else if (m.type === 'step') (setSteps(s => ({ ...s, [m.agent]: addStep(s[m.agent] ?? [], m.step) })), h.current.onStep?.(m.agent, m.step))
      else if (m.type === 'session-data') h.current.onSessionData?.(m)
      else if (m.type === 'lead') setLead(l => ({ ...l, settings: m.settings }))
      else if (m.type === 'models') setLead(l => ({ ...l, models: m.models, modelsByAgent: l.agents.current ? { ...l.modelsByAgent, [l.agents.current]: m.models } : l.modelsByAgent }))
      else if (m.type === 'agent-models') setLead(l => ({ ...l, modelsByAgent: { ...l.modelsByAgent, [m.agents]: m.models } }))
      else if (m.type === 'slash') setLead(l => ({ ...l, slash: m.items }))
      else if (m.type === 'agents') setLead(l => ({ ...l, agents: { list: m.list, current: m.current }, modelsByAgent: m.current && l.models.length ? { ...l.modelsByAgent, [m.current]: l.models } : l.modelsByAgent }))
      else if (m.type === 'worktrees') setTrees({ list: m.list, atMs: m.atMs, ...(m.error ? { error: m.error } : {}) })
      else if (m.type === 'go') h.current.onGo?.(m.page, m.task)
      else if (m.type === 'editor') setEditor({ version: m.version, settings: m.settings, folders: m.folders, ...(m.symcc ? { symcc: m.symcc } : {}), ...(m.models ? { models: m.models } : {}) })
    })
    tell({ type: 'ready' })
    return off
  }, [])
  return { view, chat, busy, engine, network, steps, lead, trees, editor }
}

/** A short line that says how an action went, gone after a few seconds (an error stays longer). */
export function useNotice(): [Notice | null, Say] {
  const [notice, setNotice] = useState<Notice | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(n => (n === notice ? null : n)), notice.bad ? 9000 : 5000)
    return () => clearTimeout(t)
  }, [notice])
  const say: Say = useCallback((text, bad = false) => setNotice({ text: text.replace(/^symcc: /, ''), bad, at: Date.now() }), [])
  return [notice, say]
}

/** How an action went, as a notification in the corner like the editor's own. */
export function NoticeLine({ notice }: { notice: Notice | null }) {
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {notice && (
        <p className={`toast${notice.bad ? ' bad' : ''}`}>
          <Icon name={notice.bad ? 'error' : 'info'} />
          <span>{notice.text}</span>
        </p>
      )}
    </div>
  )
}

const PAGES: { page: TabPage; word: string }[] = [
  { page: 'now', word: 'Now' },
  { page: 'board', word: 'Board' },
  { page: 'trees', word: 'Worktrees' },
  { page: 'scouts', word: 'Scouts' },
  { page: 'memory', word: 'Memory' },
]
const tabbed = (p: Page): p is TabPage => PAGES.some(x => x.page === p)

/** The pages the title-bar buttons open; a pressed button goes back to the tab it opened over. */
const ASIDE: { page: Exclude<Page, TabPage>; icon: string; word: string }[] = [
  { page: 'settings', icon: 'settings-gear', word: 'Settings' },
  { page: 'guide', icon: 'question', word: 'How symcc works' },
]

type LoadedSession = {
  agent: string
  steps: PanelStep[]
  source: 'file' | 'memory' | 'empty'
  loading: boolean
  error?: string
}

export function App() {
  const [page, setPage] = useState<Page>('now')
  // the tab Settings and the Guide show over: vscode-tabs keeps it selected, so the tab list stays in the Tab order
  const [tab, setTab] = useState<TabPage>('now')
  const [focus, setFocus] = useState<Focus | null>(null)
  const [section, setSection] = useState<string | undefined>()
  const [draft, setDraftState] = useState<string>(() => getDraft())
  const [selectedTask, setSelectedTaskState] = useState<string | null>(() => getSelectedTask())
  const [timelineOpen, setTimelineOpenState] = useState<boolean | null>(() => getTimelineOpen())
  const [activeSession, setActiveSession] = useState<SessionRequest | null>(null)
  const [loadedSession, setLoadedSession] = useState<LoadedSession | null>(null)
  const focusSeq = useRef(0)
  const sessionSeq = useRef(0)
  const activeAgentRef = useRef<string | null>(null)
  activeAgentRef.current = activeSession?.agent ?? null

  const onDraftChange = useCallback((text: string) => {
    setDraftState(text)
    setDraft(text)
  }, [])
  const onSelectTask = useCallback((id: string) => {
    setSelectedTaskState(id)
    setSelectedTask(id)
  }, [])
  const onTimelineOpenChange = useCallback((open: boolean) => {
    setTimelineOpenState(open)
    setTimelineOpen(open)
  }, [])
  const go = useCallback((p: Page, at: { task?: string; section?: string } = {}) => {
    setActiveSession(null)
    setPage(p)
    if (tabbed(p)) setTab(p)
    setFocus(at.task ? { id: at.task, seq: ++focusSeq.current } : null)
    if (at.task) {
      setSelectedTaskState(at.task)
      setSelectedTask(at.task)
    }
    setSection(at.section)
  }, [])

  const onSessionData = useCallback((data: SessionDataMsg) => {
    if (activeAgentRef.current !== data.agent) return
    setLoadedSession({ agent: data.agent, steps: data.steps, source: data.source, loading: false })
  }, [])

  const onStep = useCallback((agent: string, step: PanelStep) => {
    if (activeAgentRef.current !== agent) return
    setLoadedSession(cur => (cur && cur.agent === agent ? { ...cur, steps: appendStep(cur.steps, step), source: cur.source === 'empty' ? 'memory' : cur.source } : cur))
  }, [])

  // the extension opens Settings at a section by naming it as the go message's task
  const { view, chat, busy, engine, network, steps, lead, trees, editor } = useSymcc({
    onGo: (p, task) => go(p, !task ? {} : p === 'settings' ? { section: task } : { task }),
    onSessionData,
    onStep,
  })
  const [notice, say] = useNotice()
  const stepsRef = useRef(steps)
  stepsRef.current = steps
  const viewRef = useRef(view)
  viewRef.current = view

  const openSessionView = useCallback((req: SessionRequest) => {
    const seq = ++sessionSeq.current
    const initial = stepsRef.current[req.agent] ?? []
    setActiveSession(req)
    setLoadedSession({
      agent: req.agent,
      steps: initial,
      source: initial.length ? 'memory' : 'empty',
      loading: true,
    })
    void ask({ type: 'session-read', agent: req.agent }).then(
      () => {
        if (sessionSeq.current !== seq) return
        setLoadedSession(cur => (cur && cur.agent === req.agent ? { ...cur, loading: false } : cur))
      },
      (err: Error) => {
        if (sessionSeq.current !== seq) return
        setLoadedSession(cur => (cur && cur.agent === req.agent ? { ...cur, loading: false, error: err.message } : cur))
      },
    )
  }, [])

  const closeSessionView = useCallback(() => setActiveSession(null), [])

  const openTask = useCallback(
    (id: string) => {
      const current = viewRef.current
      if (current && !current.tasks.some(t => t.id === id)) {
        say(`${id} is not on the board.`)
        return
      }
      go('board', { task: id })
    },
    [go, say],
  )

  const openSettings = useCallback((s?: string) => go('settings', s ? { section: s } : {}), [go])
  const toggleLeadSession = useCallback(() => {
    if (activeAgentRef.current === LEAD_AGENT) closeSessionView()
    else openSessionView(leadSessionRequest(busy))
  }, [busy, closeSessionView, openSessionView])
  const needs = view?.counts.needs ?? 0
  const at = Math.max(0, PAGES.findIndex(p => p.page === tab))
  const aside = ASIDE.find(a => a.page === page)

  const sessionView = activeSession ? (
    <SessionViewer
      session={activeSession.agent === LEAD_AGENT ? { ...activeSession, running: busy } : activeSession}
      steps={loadedSession?.agent === activeSession.agent ? loadedSession.steps : (steps[activeSession.agent] ?? [])}
      source={loadedSession?.agent === activeSession.agent ? loadedSession.source : (steps[activeSession.agent]?.length ? 'memory' : 'empty')}
      loading={loadedSession?.agent === activeSession.agent ? loadedSession.loading : false}
      error={loadedSession?.agent === activeSession.agent ? loadedSession.error : undefined}
      chat={activeSession.agent === LEAD_AGENT ? chat : undefined}
      onClose={closeSessionView}
      onSelectSession={openSessionView}
      onTask={openTask}
    />
  ) : null

  const body = (p: Page): ReactNode =>
    !view ? null : sessionView ? (
      sessionView
    ) : p === 'now' ? (
      <Now
        view={view}
        chat={chat}
        busy={busy}
        steps={steps}
        lead={lead}
        ready={engine.state === 'ready'}
        focus={focus}
        draft={draft}
        onDraftChange={onDraftChange}
        selectedTask={selectedTask}
        onSelectTask={onSelectTask}
        timelineOpen={timelineOpen}
        onTimelineOpenChange={onTimelineOpenChange}
        onSay={say}
        onTask={openTask}
        onOpenSession={openSessionView}
      />
    ) : p === 'board' ? (
      <Board view={view} steps={steps} focus={focus} onSay={say} onTask={openTask} onOpenSession={openSessionView} />
    ) : p === 'trees' ? (
      <Worktrees view={view} steps={steps} trees={trees} onSay={say} onTask={openTask} onOpenSession={openSessionView} />
    ) : p === 'scouts' ? (
      <Scouts scouts={view.scouts} onSay={say} onTask={openTask} />
    ) : p === 'settings' ? (
      <SettingsPage view={view} editor={editor} lead={lead} onSay={say} onPage={go} section={section} />
    ) : p === 'guide' ? (
      <GuidePage view={view} editor={editor} onSay={say} onPage={go} onSettings={openSettings} />
    ) : (
      <Memory mem={view.orgMem} onSay={say} onTask={openTask} />
    )

  return (
    <div className="app">
      {engine.state !== 'ready' && !view ? (
        <EngineScreen engine={engine} />
      ) : view && !view.on ? (
        <OffScreen view={view} onSay={say} />
      ) : view ? (
        <Tabs panel selectedIndex={at} onVscTabsSelect={e => go(PAGES[e.detail.selectedIndex]?.page ?? 'now')} className={`pages${aside ? ' aside' : ''}`}>
          {PAGES.map(p => (
            <TabHeader key={p.page} slot="header" panel aria-selected={p.page === page ? 'true' : 'false'}>
              {p.word}
              {p.page === 'now' && !!needs && (
                <Badge variant="tab-header-counter" title={`${needs} need${needs === 1 ? 's' : ''} you`}>
                  {needs}
                </Badge>
              )}
            </TabHeader>
          ))}
          <div slot="addons" className="tab-addons">
            <Header view={view} page={page} sessionOpen={activeSession?.agent === LEAD_AGENT} onOpenLeadSession={toggleLeadSession} onToggle={p => go(p === page ? tab : p)} onSay={say} />
          </div>
          {PAGES.map(p => (
            <TabPanel key={p.page} panel className="page-panel">
              {p.page === page && (
                <>
                  <Banners view={view} network={network} onSay={say} />
                  {body(p.page)}
                </>
              )}
            </TabPanel>
          ))}
          {aside && (
            <section className="page-panel" aria-label={aside.word}>
              <Banners view={view} network={network} onSay={say} />
              {body(page)}
            </section>
          )}
        </Tabs>
      ) : (
        <EngineScreen engine={{ state: 'starting' }} />
      )}
      <NoticeLine notice={notice} />
    </div>
  )
}

function Header({
  view,
  page,
  sessionOpen,
  onOpenLeadSession,
  onToggle,
  onSay,
}: {
  view: PanelView
  page: Page
  sessionOpen: boolean
  onOpenLeadSession: () => void
  onToggle: (p: Exclude<Page, TabPage>) => void
  onSay: Say
}) {
  const c = view.counts
  const [playing, setPlaying] = useState(false)
  // a double click on the logo: the engine plays this board's sound (/symcc-settings sound), the logo bounces for a second
  const click = useRef(
    logoClicks(() => {
      setPlaying(true)
      setTimeout(() => setPlaying(false), LOGO_PLAY_MS)
      ask({ type: 'command', name: 'symcc-settings', args: 'sound' }).then(t => t && onSay(t.split('\n')[0] ?? t), (e: Error) => onSay(e.message, true))
    }),
  )
  return (
    <div className="head">
      <button type="button" className={`head-logo${playing ? ' playing' : ''}`} title="Double-click to hear this board's sound" aria-label="symcc" onClick={() => click.current()}>
        {'\u{1D11E}'}
      </button>
      <span className="head-project" title={view.branch ? `New tasks merge into ${view.branch}` : undefined}>
        <b>{view.project}</b>
        {view.branch && (
          <span className="dim">
            <Icon name="git-branch" />
            {view.branch}
          </span>
        )}
      </span>
      <span className="head-counts dim">
        {c.running} running · {c.next} up next · {c.doneToday} done today
      </span>
      <ModeMenu view={view} onSay={onSay} />
      <span className="head-actions">
        <button type="button" className={`chip head-session${sessionOpen ? ' is-active' : ''}`} data-action="header-lead-session" title="Open the lead's session" aria-label="Lead session" aria-pressed={sessionOpen} onClick={onOpenLeadSession}>
          <Icon name="comment-discussion" />
          <span>Lead session</span>
        </button>
        {ASIDE.map(a => (
          <button key={a.page} type="button" className="icon-btn" title={a.word} aria-label={a.word} aria-pressed={page === a.page} onClick={() => onToggle(a.page)}>
            <Icon name={a.icon} />
          </button>
        ))}
      </span>
    </div>
  )
}

/** What the owner should know before anything else on the page: another window drives, a setup note, no network. */
export function Banners({ view, network, onSay }: { view: PanelView | null; network: NetworkProblem | null; onSay: Say }) {
  return (
    <>
      {network && <NetworkCard key={network.text + network.proxy} problem={network} onSay={onSay} />}
      {view?.follows && <DriveNotice follows={view.follows} onSay={onSay} />}
      {view?.note && (
        <div className="banner" role="status">
          <Icon name="warning" />
          <p>{view.note}</p>
        </div>
      )}
    </>
  )
}

/** Another window drives the board: the board's notice, its slash command and the Drive here button both make this window drive. */
export function DriveNotice({ follows, onSay }: { follows: PanelFollows; onSay: Say }) {
  const [busy, setBusy] = useState(false)
  const drive = () => {
    setBusy(true)
    ask({ type: 'command', name: follows.command })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setBusy(false))
  }
  return (
    <div className="banner" role="status">
      <Icon name="warning" />
      <p>
        {follows.parts.map((p, i) =>
          p.command ? (
            <button key={i} type="button" className="link" disabled={busy} onClick={drive}>
              {p.text}
            </button>
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </p>
      <Button disabled={busy} onClick={drive} {...(busy ? { icon: 'loading', iconSpin: true } : {})}>
        {follows.button}
      </Button>
    </div>
  )
}

const MODE_ICON: Record<PanelMode, string> = { paused: 'debug-pause', review: 'eye', auto: 'rocket' }
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const tasks = (n: number) => `${n} task${n === 1 ? '' : 's'}`

/** What switching the board from its mode to `to` does, said before it happens. */
function modeEffect(view: PanelView, to: PanelMode): string {
  const running = view.counts.running
  const into = view.branch ? ` into ${view.branch}` : ''
  if (to === 'paused')
    return running
      ? `The ${running === 1 ? 'agent' : `${running} agents`} working now stop${running === 1 ? 's' : ''} at once, and ${running === 1 ? 'its task goes' : 'their tasks go'} back to Up next. Nothing new starts until you switch back. You can still approve or reject what waits for review.`
      : 'Nothing new starts until you switch back. You can still approve or reject what waits for review.'
  const starts = view.mode === 'paused' && view.counts.next ? `Work starts: up to ${view.maxParallel || 1} of the ${tasks(view.counts.next)} up next begin at once. ` : ''
  if (to === 'review') return `${starts}Finished tasks wait for you to approve or reject them before they merge${into}.`
  return `${starts}Finished tasks that pass their checks merge${into} on their own, without your review.`
}

/** The board's mode: a dropdown of the three modes; a change is said and confirmed before it happens. */
export function ModeMenu({ view, onSay }: { view: PanelView; onSay: Say }) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<PanelMode | null>(null)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const current = view.modes.find(m => m.mode === view.mode)
  const close = useCallback(() => (setOpen(false), setPick(null)), [])
  useDismiss(open, box, close)
  const confirm = () => {
    if (!pick) return
    setSaving(true)
    ask({ type: 'mode', mode: pick })
      .then(t => (onSay(t), close()), (e: Error) => onSay(e.message, true))
      .finally(() => setSaving(false))
  }
  const chosen = view.modes.find(m => m.mode === pick)
  return (
    <div className="mode" ref={box}>
      <button type="button" className="dropdown" aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} title={current ? `${sentence(current.name)}: ${current.meaning}` : undefined}>
        <Icon name={MODE_ICON[view.mode]} />
        <span>{sentence(current?.name ?? view.mode)}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="menu down" role="dialog" aria-label="Board mode">
          {!chosen ? (
            <>
              <p className="menu-group">How the board runs</p>
              <ul className="menu-list">
                {view.modes.map(m => (
                  <li key={m.mode}>
                    <button type="button" className="menu-item" aria-current={m.mode === view.mode || undefined} disabled={m.mode === view.mode} onClick={() => setPick(m.mode)}>
                      <Icon name={MODE_ICON[m.mode]} />
                      <span>
                        <b>{sentence(m.name)}</b>
                        <small>{sentence(m.meaning)}.</small>
                      </span>
                      {m.mode === view.mode && <Icon name="check" />}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="menu-confirm">
              <p className="menu-title">
                <Icon name={MODE_ICON[chosen.mode]} /> Switch to {chosen.name}?
              </p>
              <p>{modeEffect(view, chosen.mode)}</p>
              <div className="actions">
                <Button disabled={saving} onClick={confirm} {...(saving ? { icon: 'loading', iconSpin: true } : {})}>
                  {chosen.mode === 'paused' ? 'Pause the board' : `Switch to ${chosen.name}`}
                </Button>
                <Button secondary disabled={saving} onClick={() => setPick(null)} ref={focusMe}>
                  Back
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** The engine can't reach Cursor's servers: what failed, and a place to give it the proxy. */
export function NetworkCard({ problem, onSay }: { problem: NetworkProblem; onSay: Say }) {
  const [text, setText] = useState(problem.proxy)
  const [saving, setSaving] = useState(false)
  const save = () => {
    setSaving(true)
    ask({ type: 'proxy', proxy: text })
      .then(t => onSay(t), (err: Error) => onSay(err.message, true))
      .finally(() => setSaving(false))
  }
  return (
    <div className="banner bad network" role="alert">
      <Icon name="error" />
      <div className="banner-body">
        <p>
          <b>symcc can't reach {problem.service}.</b> {problem.text}
        </p>
        <p className="dim">
          {problem.proxy ? `It ran through the proxy ${problem.proxy.replace(/\/\/[^@/]*@/, '//***@')}.` : 'It ran with no proxy.'} The lead and the workers need {problem.service}'s servers. On a network that needs a proxy, enter it here; symcc restarts with it. In a terminal, <code>echo $HTTPS_PROXY</code> shows the one your shell uses.
        </p>
        <div className="field-row">
          <Textfield aria-label="Proxy" placeholder="http://proxy.example.com:912" value={text} disabled={saving} onInput={e => setText(valueOf(e))} onKeyDown={e => e.key === 'Enter' && save()} />
          <Button disabled={saving} onClick={save} {...(saving ? { icon: 'loading', iconSpin: true } : {})}>
            Use and restart
          </Button>
          <Button secondary onClick={() => tell({ type: 'log' })}>
            Open the log
          </Button>
        </div>
      </div>
    </div>
  )
}

export function EngineScreen({ engine }: { engine: EngineState }) {
  if (engine.state === 'failed' || engine.state === 'stopped')
    return (
      <section className="welcome">
        <Mark size={40} />
        <h2>{engine.state === 'failed' ? 'symcc stopped' : 'symcc is not running'}</h2>
        <p>{engine.text ?? 'The engine is not running in this window.'} Its log is under “symcc: Show the log” in the command palette.</p>
        <Button icon="debug-restart" onClick={() => tell({ type: 'restart' })}>
          Start symcc again
        </Button>
      </section>
    )
  return (
    <section className="welcome" aria-busy="true">
      <p className="dim">
        <Icon name="loading" /> Starting symcc…
      </p>
    </section>
  )
}

/** view.ts's words for a project with no board yet, and for a board turned off; any other `off` is a board turned off too. */
const NOT_SET_UP = 'symcc is not set up in this project yet.'
const TURNED_OFF = 'symcc is off in this project.'

/** symcc is not on here: a project with no board is set up (/symcc-init), a board turned off is turned on (/symcc-enable). */
export function OffScreen({ view, onSay }: { view: PanelView; onSay: Say }) {
  const [busy, setBusy] = useState(false)
  const run = (name: string) => {
    setBusy(true)
    ask({ type: 'command', name })
      .then(t => onSay(t.split('\n')[0] ?? t), (e: Error) => onSay(e.message, true))
      .finally(() => setBusy(false))
  }
  if (view.off !== NOT_SET_UP)
    return (
      <section className="welcome">
        <Mark size={40} />
        <h2>symcc is off in {view.project}</h2>
        {/* a window turned off with /symcc-disable comes as the bare word 'off' (view.ts passes off_here on) */}
        {view.off === 'off' ? <p>It was turned off in this window.</p> : view.off && view.off !== TURNED_OFF && <p>{view.off}</p>}
        <p className="dim">The board and its tasks are kept as they are. Turn symcc on and the lead and the workers carry on.</p>
        <Button disabled={busy} onClick={() => run('symcc-enable')} icon={busy ? 'loading' : 'play'} iconSpin={busy}>
          Turn symcc on
        </Button>
      </section>
    )
  return (
    <section className="welcome">
      <Mark size={40} />
      <h2>Set up symcc in {view.project}</h2>
      <p>{view.off}</p>
      <p className="dim">symcc keeps its board in .symcc/ in this project. You tell the lead what you want; it plans tasks, and workers do each one in its own git worktree. You decide what merges.</p>
      <Button disabled={busy} onClick={() => run('symcc-init')} icon={busy ? 'loading' : 'play'} iconSpin={busy}>
        Set up symcc here
      </Button>
    </section>
  )
}

/* ---------- Now: the chat, and the work beside it ---------- */

const STACKED = '(max-width: 720px)'

/** Whether the page is narrow enough that the views stack above the chat (styles.css's same media query). */
function useStacked() {
  const [on, setOn] = useState(() => matchMedia(STACKED).matches)
  useEffect(() => {
    const q = matchMedia(STACKED)
    const change = () => setOn(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [])
  return on
}

function Now({
  view,
  chat,
  busy,
  steps,
  lead,
  ready,
  focus,
  draft,
  onDraftChange,
  selectedTask,
  onSelectTask,
  timelineOpen,
  onTimelineOpenChange,
  onSay,
  onTask,
  onOpenSession,
}: {
  view: PanelView
  chat: ChatItem[]
  busy: boolean
  steps: Steps
  lead: Lead
  ready: boolean
  focus: Focus | null
  draft: string
  onDraftChange: (text: string) => void
  selectedTask: string | null
  onSelectTask: (id: string) => void
  timelineOpen: boolean | null
  onTimelineOpenChange: (open: boolean) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
}) {
  const stacked = useStacked()
  const chatRef = useRef<HTMLElement>(null)
  const jumpChat = useCallback((chatKey: string) => {
    const root = chatRef.current
    if (!root) return
    const target = Array.from(root.querySelectorAll<HTMLElement>('[data-chat-key]')).find(el => el.dataset.chatKey === chatKey)
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.remove('flash')
    void target.offsetWidth
    target.classList.add('flash')
  }, [])
  return (
    <div className="now">
      <section className="now-chat" aria-label="The lead" ref={chatRef}>
        <TaskStatusStrip view={view} selectedTaskId={selectedTask} onSelectTask={onSelectTask} />
        <LeadChat
          chat={chat}
          news={view.news}
          lanes={view.lanes}
          busy={busy}
          lead={steps[LEAD_AGENT] ?? []}
          ready={ready}
          settings={lead.settings}
          models={lead.models}
          slash={lead.slash}
          agents={lead.agents}
          draft={draft}
          onDraftChange={onDraftChange}
          onSay={onSay}
          onTask={onTask}
          onOpenSession={onOpenSession}
        />
      </section>
      <aside className="now-views" aria-label="The work">
        <WorkViews
          view={view}
          chat={chat}
          steps={steps}
          focus={focus}
          selectedTask={selectedTask}
          onSelectTask={onSelectTask}
          timelineOpen={timelineOpen}
          onTimelineOpenChange={onTimelineOpenChange}
          onJumpChat={jumpChat}
          onSay={onSay}
          onTask={onTask}
          onOpenSession={onOpenSession}
          stacked={stacked}
        />
      </aside>
    </div>
  )
}

const NEXT_SHOWN = 8

/**
 * The work as folding views, like a side bar's: what needs the owner (each opens to be decided in place, `focus` among
 * them opened and scrolled to), an inline task timeline for the selected/active task, what runs with what its agent
 * does now, paused tasks (with inline resume), what's next, and the task dependency graph; merged and backlog sit
 * folded below. `stacked` (the views above the chat on a narrow page) folds Running, Paused, Up next and Dependencies
 * to their headers and counts.
 */
export function WorkViews({
  view,
  chat,
  steps,
  focus,
  selectedTask,
  onSelectTask,
  timelineOpen,
  onTimelineOpenChange,
  onJumpChat,
  onSay,
  onTask,
  onOpenSession,
  stacked = false,
}: {
  view: PanelView
  chat: ChatItem[]
  steps: Steps
  focus: Focus | null
  selectedTask: string | null
  onSelectTask: (id: string) => void
  timelineOpen?: boolean | null
  onTimelineOpenChange?: (open: boolean) => void
  onJumpChat: (chatKey: string) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  stacked?: boolean
}) {
  const running = view.lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you')
  const paused = view.tasks.filter(t => t.status === 'paused')
  const merged = view.lanes.filter(l => l.doneMs !== undefined)
  const next = view.next.slice(0, NEXT_SHOWN)
  const backlog = view.tasks.filter(t => t.status === 'backlog')
  return (
    <div className="views">
      <Collapsible heading="Needs you" open className="view is-needs">
        {!!view.needs.length && (
          <Badge slot="decorations" variant="activity-bar-counter">
            {view.needs.length}
          </Badge>
        )}
        {view.needs.length ? (
          <ul className="rows">
            {view.needs.map((n, i) => (
              <NeedItem key={n.id} need={n} task={view.tasks.find(t => t.id === n.id)} first={i === 0} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
            ))}
          </ul>
        ) : (
          <p className="empty">
            <Icon name="pass" /> Nothing needs you.
          </p>
        )}
      </Collapsible>
      <TaskTimelinePanel
        view={view}
        chat={chat}
        steps={steps}
        selectedTaskId={selectedTask}
        onSelectTask={onSelectTask}
        onOpenBoard={onTask}
        onOpenSession={onOpenSession}
        onJumpChat={onJumpChat}
        stacked={stacked}
        timelineOpen={timelineOpen}
        onTimelineOpenChange={onTimelineOpenChange}
      />
      <Collapsible heading="Running" open={!stacked} className="view">
        {!!view.counts.running && (
          <Badge slot="decorations" variant="counter">
            {view.counts.running}
          </Badge>
        )}
        {running.length ? (
          <ul className="rows">
            {running.map(l => (
              <LaneRow key={l.id} lane={l} step={l.agentId ? latestStep(steps[l.agentId]) : undefined} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        ) : (
          <IdleNote idle={view.idle} onTask={onSelectTask} />
        )}
      </Collapsible>
      <Collapsible heading="Paused" open={!stacked && paused.length > 0} className="view is-paused">
        {!!paused.length && (
          <Badge slot="decorations" variant="counter">
            {paused.length}
          </Badge>
        )}
        {paused.length ? (
          <ul className="rows">
            {paused.map(t => (
              <PausedRow key={t.id} task={t} selected={selectedTask === t.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        ) : (
          <p className="empty">No paused tasks.</p>
        )}
      </Collapsible>
      <Collapsible heading="Up next" open={!stacked} className="view">
        {!!view.counts.next && (
          <Badge slot="decorations" variant="counter">
            {view.counts.next}
          </Badge>
        )}
        {next.length ? (
          <ul className="rows">
            {next.map(t => (
              <li key={t.id}>
                <button type="button" className={`row${selectedTask === t.id ? ' selected' : ''}`} onClick={() => onSelectTask(t.id)} title={`${t.id} ${t.title}`}>
                  <Icon name="circle-large-outline" />
                  <span className="id">{t.id}</span>
                  <span className="title">{t.title}</span>
                </button>
              </li>
            ))}
            {view.next.length > next.length && (
              <li>
                <button type="button" className="row more" onClick={() => onTask(view.next[next.length]!.id)}>
                  and {view.next.length - next.length} more on the board
                </button>
              </li>
            )}
          </ul>
        ) : (
          <p className="empty">Nothing waits to start.</p>
        )}
      </Collapsible>
      <DependenciesPanel tasks={view.tasks} selectedTaskId={selectedTask} onSelectTask={onSelectTask} onOpenBoard={onTask} stacked={stacked} />
      {!!merged.length && (
        <Collapsible heading="Just merged" className="view">
          <Badge slot="decorations" variant="counter">
            {merged.length}
          </Badge>
          <ul className="rows">
            {merged.map(l => (
              <LaneRow key={l.id} lane={l} task={view.tasks.find(t => t.id === l.id)} selected={selectedTask === l.id} onSay={onSay} onTask={onSelectTask} />
            ))}
          </ul>
        </Collapsible>
      )}
      {!!view.counts.backlog && (
        <Collapsible heading="Backlog" className="view">
          <Badge slot="decorations" variant="counter">
            {view.counts.backlog}
          </Badge>
          <ul className="rows">
            {backlog.slice(0, NEXT_SHOWN).map(t => (
              <li key={t.id}>
                <button type="button" className={`row${selectedTask === t.id ? ' selected' : ''}`} onClick={() => onSelectTask(t.id)} title={`${t.id} ${t.title}`}>
                  <Icon name="archive" />
                  <span className="id">{t.id}</span>
                  <span className="title">{t.title}</span>
                  {t.kind && <span className="row-end">{t.kind}</span>}
                </button>
              </li>
            ))}
            {backlog.length > NEXT_SHOWN && <li className="empty">and {backlog.length - NEXT_SHOWN} more on the board</li>}
            {!backlog.length && <li className="empty">They show on the board.</li>}
          </ul>
        </Collapsible>
      )}
    </div>
  )
}

/** A paused task row in Now's Paused section: clicking selects it, and a Resume icon button restarts it in place. */
export function PausedRow({ task, selected = false, onSay, onTask }: { task: PanelTask; selected?: boolean; onSay: Say; onTask: (id: string) => void }) {
  const [sending, setSending] = useState(false)
  const resume = task.actions.find(a => a.id === 'resume')
  const doResume = () => {
    if (!resume || sending) return
    setSending(true)
    ask({ type: 'act', task: task.id, action: 'resume' })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(false))
  }
  return (
    <li className={`paused-item${selected ? ' selected' : ''}`}>
      <div className="row-line">
        <button type="button" className={`row${selected ? ' selected' : ''}`} aria-pressed={selected} onClick={() => onTask(task.id)} title={`${task.id} ${task.title}`}>
          <Icon name="debug-pause" />
          <span className="id">{task.id}</span>
          <span className="title">{task.title}</span>
        </button>
        {resume && (
          <span className="row-actions">
            <button type="button" className="icon-btn" title={`Resume ${task.id}`} aria-label={`Resume ${task.id}`} disabled={sending} onClick={doResume}>
              <Icon name={sending ? 'loading' : 'debug-continue'} />
            </button>
          </span>
        )}
      </div>
    </li>
  )
}

export const NEED_ICON: Record<PanelNeed['kind'], string> = { question: 'comment-discussion', asks: 'question', files: 'file-add', time: 'watch', review: 'git-pull-request', answer: 'book', failed: 'error' }

/** One thing that needs the owner: a row that opens to decide it in place (the first one opens by itself, and so does the one in `focus`). */
export function NeedItem({ need, task, first = false, focus, onSay, onTask, onOpenSession }: { need: PanelNeed; task?: PanelTask; first?: boolean; focus?: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const now = useNow(30_000)
  const [open, setOpen] = useState(first || focus?.id === need.id)
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focus?.id !== need.id) return
    setOpen(true)
    li.current?.scrollIntoView({ block: 'nearest' })
    li.current?.querySelector('button')?.focus()
  }, [focus])
  return (
    <li ref={li} className={`need is-${need.kind}${open ? ' open' : ''}`}>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)} title={need.reportResult ? `${need.title} (Worker reported: ${need.reportResult})` : need.title}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={NEED_ICON[need.kind]} />
        <span className="title">{need.title}</span>
        <ReportResultBadge result={need.reportResult} compact />
        <span className="row-end">
          {need.id}
          {need.sinceMs !== undefined && ` · ${ago(need.sinceMs, now)}`}
        </span>
      </button>
      {open && <NeedBody need={need} task={task} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />}
    </li>
  )
}

export function NeedBody({ need, task: of, onSay, onTask, onOpenSession }: { need: PanelNeed; task?: PanelTask; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const [box, setBox] = useState<{ action?: PanelAction; hint: string } | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const [nudge, setNudge] = useState(false)

  const run = (label: string, p: Promise<string>) => {
    setSending(label)
    p.then(
      t => (t && onSay(t), setBox(null), setText('')),
      (e: Error) => onSay(e.message, true),
    ).finally(() => setSending(null))
  }
  const answer = (words: string) => run(words, ask({ type: 'answer', need: need.id, text: words }))
  const act = (a: PanelAction, words = '') => run(a.label, ask({ type: 'act', task: need.id, action: a.id, ...(words ? { text: words } : {}) }))
  const press = (a: PanelAction) => (a.ask ? setBox({ action: a, hint: a.ask }) : act(a))
  const submit = () => {
    const words = text.trim()
    if (box?.action) return box.action.id === 'drop' || words ? act(box.action, words) : undefined
    if (words) answer(words)
    else setNudge(true)
  }
  const choices = need.choices.filter(c => c !== 'Answer…')
  const ownAnswer = need.choices.includes('Answer…') || (!need.choices.length && !need.actions.length)
  const isTask = /^T-\d+$/.test(need.id)
  const spin = (label: string) => (sending === label ? { icon: 'loading', iconSpin: true } : {})

  return (
    <div className="need-body" aria-busy={!!sending}>
      <p className="meta">
        {isTask ? (
          <button type="button" className="task-ref" onClick={() => onTask(need.id)}>
            {need.id}
          </button>
        ) : (
          <span className="id">{need.id}</span>
        )}
        <span>{need.meta.replace(`${need.id} · `, '')}</span>
        <ReportResultBadge result={need.reportResult} />
        {of?.sessions[0] && (
          <button
            type="button"
            className="link"
            onClick={() => (onOpenSession ? onOpenSession(taskSessionRequest(of, of.sessions[0]!)) : openSession(of, of.sessions[0]!))}
          >
            What the agent did
          </button>
        )}
      </p>
      {need.text && (
        <p className={`need-text${need.kind === 'failed' ? ' bad' : ''}`}>
          <Linked text={need.text} onTask={onTask} />
        </p>
      )}
      {need.files && need.files.length > 1 && (
        <ul className="files">
          {need.files.slice(0, 3).map(f => (
            <li key={f.file}>
              <span className="file">{f.file}</span>
              <span className="add">+{f.added}</span>
              <span className="del">−{f.removed}</span>
            </li>
          ))}
          {need.files.length > 3 && <li className="dim">and {need.files.length - 3} more</li>}
        </ul>
      )}
      {box ? (
        <div className="need-box">
          <Textarea aria-label={box.hint} rows={2} placeholder={box.hint} value={text} ref={focusMe} onInput={e => setText(valueOf(e))} onKeyDown={e => (e.key === 'Escape' ? setBox(null) : e.key === 'Enter' && (e.metaKey || e.ctrlKey) && submit())} />
          <div className="actions">
            <Button disabled={!!sending || (!text.trim() && box.action?.id !== 'drop')} onClick={submit} {...(sending ? { icon: 'loading', iconSpin: true } : {})}>
              {box.action ? box.action.label.replace('…', '') : 'Send answer'}
            </Button>
            <Button secondary onClick={() => setBox(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        (!!choices.length || !!need.actions.length) && (
          <div className="actions">
            {need.actions.map(a => (
              <Button key={a.id} secondary={!a.primary} disabled={!!sending} onClick={() => press(a)} {...spin(a.label)}>
                {a.label}
              </Button>
            ))}
            {choices.map(c => (
              <Button key={c} secondary disabled={!!sending} onClick={() => answer(c)} {...spin(c)}>
                {c}
              </Button>
            ))}
          </div>
        )
      )}
      {ownAnswer && !box && (
        <div className="field-row">
          <Textfield
            aria-label="Your answer"
            invalid={nudge}
            placeholder={nudge ? 'Type your answer here first' : choices.length ? 'Or write your own answer' : 'Write your answer'}
            value={text}
            disabled={!!sending}
            onInput={e => (setText(valueOf(e)), setNudge(false))}
            onKeyDown={e => e.key === 'Enter' && submit()}
          />
          <Button disabled={!!sending} onClick={submit} {...(sending && !choices.includes(sending) ? { icon: 'loading', iconSpin: true } : {})}>
            Answer
          </Button>
        </div>
      )}
    </div>
  )
}

export const LANE_ICON: Partial<Record<string, string>> = { queue: 'clock', tests: 'beaker', you: 'bell-dot' }

/**
 * A running or just merged task as one row: where it is and for how long, and under it what its agent does now. A
 * running one always shows the board's own Pause and Drop (the engine stops its worker either way); Drop asks first.
 */
export function LaneRow({ lane, step, task, selected = false, onSay, onTask }: { lane: PanelLane; step?: PanelStep; task?: PanelTask; selected?: boolean; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(1000)
  const [confirm, setConfirm] = useState(false)
  const [why, setWhy] = useState('')
  const [sending, setSending] = useState<PanelActionId | null>(null)
  const station = lane.stations[lane.at]
  const done = lane.doneMs !== undefined
  const what = done ? (ago(lane.doneMs, now) === 'now' ? 'just now' : `${ago(lane.doneMs, now)} ago`) : station === 'you' ? 'waits for you' : `${STATION_WORD[station!]}${lane.sinceMs !== undefined ? ` ${duration(now - lane.sinceMs)}` : ''}`
  const facts = [lane.tries > 1 ? `try ${lane.tryNo} of ${lane.tries}` : '', lane.tokens ? `${tokensWord(lane.tokens)} tokens` : ''].filter(Boolean).join(' · ')
  const pause = done ? undefined : task?.actions.find(a => a.id === 'pause')
  const drop = done ? undefined : task?.actions.find(a => a.id === 'drop')
  const act = (a: PanelAction, words = '') => {
    setSending(a.id)
    ask({ type: 'act', task: lane.id, action: a.id, ...(words ? { text: words } : {}) })
      .then(t => (t && onSay(t), setConfirm(false), setWhy('')), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(null))
  }
  return (
    <li className={`lane${done ? ' merged' : ''}${selected ? ' selected' : ''}`}>
      <div className="row-line">
        <button type="button" className="row" aria-pressed={selected} onClick={() => onTask(lane.id)} title={`${lane.id} ${lane.title}${facts ? ` · ${facts}` : ''}${lane.reportResult ? ` · Worker reported: ${lane.reportResult}` : ''}`}>
          <Icon name={done ? 'git-merge' : lane.agent ? 'loading' : (LANE_ICON[station!] ?? 'circle-large-outline')} />
          <span className="id">{lane.id}</span>
          <span className="title">{lane.title}</span>
          <ReportResultBadge result={lane.reportResult} compact />
          <span className="row-end">{what}</span>
        </button>
        {(pause || drop) && (
          <span className="row-actions">
            {pause && (
              <button type="button" className="icon-btn" title={`Pause ${lane.id}: its worker stops, and Resume starts it again`} aria-label={`Pause ${lane.id}`} disabled={!!sending} onClick={() => act(pause)}>
                <Icon name={sending === 'pause' ? 'loading' : 'debug-pause'} />
              </button>
            )}
            {drop && (
              <button type="button" className="icon-btn" title={`Stop ${lane.id} and drop it`} aria-label={`Stop and drop ${lane.id}`} aria-expanded={confirm} disabled={!!sending} onClick={() => setConfirm(c => !c)}>
                <Icon name="debug-stop" />
              </button>
            )}
          </span>
        )}
      </div>
      {!done && task && (
        <div className="lane-stepper">
          <TaskStageStepper task={task} lane={lane} compact />
        </div>
      )}
      {step && !done && (
        <p className="row-sub" title={stepWords(step)}>
          <Icon name={stepIcon(step)} />
          <span>{stepWords(step)}</span>
        </p>
      )}
      {confirm && drop && (
        <div className="row-confirm">
          <p>
            Stop {lane.id} and drop it? Its worker stops now and the task leaves the board.
          </p>
          <Textfield aria-label={drop.ask ?? 'Why (optional)'} placeholder={drop.ask ?? 'Why (optional)'} value={why} ref={focusMe} onInput={e => setWhy(valueOf(e))} onKeyDown={e => (e.key === 'Enter' ? act(drop, why.trim()) : e.key === 'Escape' && setConfirm(false))} />
          <div className="actions">
            <Button disabled={!!sending} onClick={() => act(drop, why.trim())} {...(sending === 'drop' ? { icon: 'loading', iconSpin: true } : {})}>
              Drop it
            </Button>
            <Button secondary onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {done && lane.size && (
        <p className="row-sub">
          <Size size={lane.size} />
          {facts && <span className="dim"> · {facts}</span>}
        </p>
      )}
    </li>
  )
}

/* ---------- Board: every task, grouped ---------- */

const GROUPS: { key: string; title: string; has: (t: PanelTask) => boolean; open: boolean }[] = [
  { key: 'needs', title: 'Needs you', has: t => t.needsYou, open: true },
  { key: 'running', title: 'Running', has: t => !t.needsYou && t.status === 'doing', open: true },
  { key: 'next', title: 'Up next', has: t => !t.needsYou && t.status === 'todo', open: true },
  { key: 'paused', title: 'Paused and waiting', has: t => !t.needsYou && (t.status === 'paused' || t.status === 'waiting' || t.status === 'review'), open: true },
  { key: 'backlog', title: 'Backlog', has: t => t.status === 'backlog', open: false },
  { key: 'done', title: 'Done today', has: t => t.status === 'done', open: false },
  { key: 'dropped', title: 'Dropped', has: t => !t.needsYou && (t.status === 'dropped' || t.status === 'failed'), open: false },
]

export const matchesTaskFilter = (t: PanelTask, filter: string): boolean => {
  const f = filter.trim().toLowerCase()
  if (!f) return true
  return `${t.id} ${t.title} ${t.kind} ${t.role} ${t.reportResult ?? ''} ${(t.after ?? []).join(' ')} ${(t.blocks ?? []).join(' ')}`.toLowerCase().includes(f)
}

export function Board({ view, steps, focus, onSay, onTask, onOpenSession }: { view: PanelView; steps: Steps; focus: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const [filter, setFilter] = useState('')
  useEffect(() => {
    if (focus) setFilter('')
  }, [focus])
  const f = filter.trim().toLowerCase()
  const tasks = f ? view.tasks.filter(t => matchesTaskFilter(t, f)) : view.tasks
  return (
    <div className="page board">
      <div className="toolbar">
        <Textfield type="search" aria-label="Filter tasks" placeholder="Filter by id, title, dependency, task type, role or result" value={filter} onInput={e => setFilter(valueOf(e))}>
          <span slot="content-before" className="codicon codicon-search" aria-hidden />
        </Textfield>
        <span className="dim">{f ? `${tasks.length} of ${view.tasks.length}` : tasks.length === 1 ? '1 task' : `${tasks.length} tasks`}</span>
      </div>
      {!tasks.length && <p className="empty">{f ? `No task matches “${filter}”.` : ALL_CLEAR.join(' ')}</p>}
      {GROUPS.map(g => {
        const xs = tasks.filter(g.has)
        if (!xs.length) return null
        const hasFocus = xs.some(t => t.id === focus?.id)
        const open = g.open || !!f || hasFocus
        return (
          <Collapsible key={hasFocus ? `${g.key}-focus-${focus?.seq ?? 0}` : `${g.key}-${open}`} heading={g.title} open={open} className={`view is-${g.key}`}>
            <Badge slot="decorations" variant={g.key === 'needs' ? 'activity-bar-counter' : 'counter'}>
              {xs.length}
            </Badge>
            <ul className="rows">
              {xs.map(t => (
                <TaskRow key={t.id} task={t} tasks={view.tasks} lane={view.lanes.find(l => l.id === t.id)} news={view.news} steps={steps} focus={focus} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />
              ))}
            </ul>
          </Collapsible>
        )
      })}
    </div>
  )
}

const STATUS_ICON: Record<PanelTask['status'], string> = { backlog: 'archive', todo: 'circle-large-outline', doing: 'loading', paused: 'debug-pause', waiting: 'bell-dot', review: 'git-pull-request', failed: 'error', done: 'pass', dropped: 'circle-slash' }

export function TaskRow({ task, tasks, lane, news, steps, focus, onSay, onTask, onOpenSession }: { task: PanelTask; tasks?: readonly PanelTask[]; lane?: PanelLane; news?: readonly PanelNews[]; steps: Steps; focus: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const focused = focus?.id === task.id
  const [open, setOpen] = useState(focused)
  const [box, setBox] = useState<PanelAction | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!focused) return
    setOpen(true)
    li.current?.scrollIntoView({ block: 'center' })
    li.current?.querySelector('button')?.focus()
  }, [focus])
  const act = (a: PanelAction, words = '') => {
    setSending(a.label)
    ask({ type: 'act', task: task.id, action: a.id, ...(words ? { text: words } : {}) })
      .then(t => (t && onSay(t), setBox(null), setText('')), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(null))
  }
  return (
    <li ref={li} className={`task is-${task.status}${task.needsYou ? ' needs' : ''}${open ? ' open' : ''}${focused ? ' focused' : ''}`}>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={STATUS_ICON[task.status]} />
        <span className="id">{task.id}</span>
        <span className="title">{task.title}</span>
        <ReportResultBadge result={task.reportResult} compact />
        {task.kind && <span className="tag">{task.kind}</span>}
        <span className="row-end">{task.word}</span>
      </button>
      {open && (
        <div className="task-body">
          <TaskStageStepper task={task} lane={lane} />
          <p className="facts">
            <span>role {task.role}</span>
            {task.attempts > 0 && <span>{task.attempts === 1 ? '1 try' : `${task.attempts} tries`}</span>}
            <ReportResultBadge result={task.reportResult} />
            {task.size && <Size size={task.size} />}
          </p>
          <TaskDepChips task={task} tasks={tasks} onTask={onTask} />
          {task.done && (
            <div className="part">
              <h4 className="part-head">
                Done
                <ReportResultBadge result={task.reportResult} compact />
              </h4>
              <Markdown text={task.done} onTask={onTask} />
            </div>
          )}
          {task.note && (
            <p className="task-note">
              <Linked text={task.note} onTask={onTask} />
            </p>
          )}
          {task.details && (
            <div className="part details">
              <Markdown text={task.details} onTask={onTask} />
            </div>
          )}
          <TaskTimelineList task={task} news={news} onTask={onTask} />
          {task.checker && <CheckerReport checker={task.checker} onTask={onTask} />}
          <TaskSession task={task} steps={steps} onOpenSession={onOpenSession} />
          {box ? (
            <div className="need-box">
              <Textarea aria-label={box.ask} rows={2} placeholder={box.ask} value={text} ref={focusMe} onInput={e => setText(valueOf(e))} onKeyDown={e => e.key === 'Escape' && setBox(null)} />
              <div className="actions">
                <Button disabled={!!sending || (!text.trim() && box.id !== 'drop')} onClick={() => (text.trim() || box.id === 'drop') && act(box, text.trim())}>
                  {box.label.replace('…', '')}
                </Button>
                <Button secondary onClick={() => setBox(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            !!task.actions.length && (
              <div className="actions">
                {task.actions.map(a => (
                  <Button key={a.id} secondary={!a.primary} disabled={!!sending} onClick={() => (a.ask ? setBox(a) : act(a))} {...(sending === a.label ? { icon: 'loading', iconSpin: true } : {})}>
                    {a.label}
                  </Button>
                ))}
              </div>
            )
          )}
        </div>
      )}
    </li>
  )
}

/** The checker's saved report of the task's latest try, and its file to open. */
function CheckerReport({ checker, onTask }: { checker: PanelChecker; onTask: (id: string) => void }) {
  return (
    <details className="fold-box">
      <summary>
        <Icon name="chevron-right" />
        <Icon name={checker.ok ? 'pass' : 'warning'} /> {checker.title}
      </summary>
      {checker.text === null ? <p className="empty">Could not read the checker report file.</p> : <Markdown text={checker.text} onTask={onTask} />}
      <p className="dim">
        {checker.cut ? 'The rest is in ' : ''}
        <button type="button" className="link" onClick={() => tell({ type: 'open-file', path: checker.file })}>
          {checker.file}
        </button>
      </p>
    </details>
  )
}

/* ---------- Scouts ---------- */

function Scouts({ scouts, onSay, onTask }: { scouts: PanelScout[]; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(30_000)
  const [running, setRunning] = useState<string | null>(null)
  const run = (name: string) => {
    setRunning(name)
    ask({ type: 'scout', name })
      .then(t => onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setRunning(null))
  }
  return (
    <div className="page scouts">
      <p className="page-about dim">Scouts look over the project on a timer and report what they find; the lead turns findings into tasks. Ask the lead to add or change one.</p>
      {!scouts.length && <p className="empty">No scouts yet. Ask the lead to add one, for example “add a scout that looks for missing tests every day”.</p>}
      <ul className="cards-list">
        {scouts.map(s => (
          <li key={s.name} className="item">
            <div className="item-head">
              <Icon name={s.running ? 'loading' : s.paused ? 'debug-pause' : 'telescope'} />
              <b>{s.name}</b>
              <span className="dim">{s.running ? 'running' : s.paused ? 'paused' : s.every}</span>
              <span className="gap" />
              <Button secondary disabled={s.running || running === s.name} onClick={() => run(s.name)} icon={running === s.name ? 'loading' : 'play'} iconSpin={running === s.name}>
                Run now
              </Button>
            </div>
            {s.summary && (
              <p>
                <Linked text={s.summary} onTask={onTask} />
              </p>
            )}
            <p className="facts">
              <span>{s.lastRunMs ? `last run ${ago(s.lastRunMs, now)} ago`.replace('now ago', 'just now') : 'not run yet'}</span>
              {s.nextRunMs && !s.paused && <span>{s.nextRunMs > now ? `next in ${duration(s.nextRunMs - now).replace(/ \d+s$/, '')}` : 'next: now'}</span>}
            </p>
            {s.warning && (
              <p className="bad">
                <Icon name="warning" /> {s.warning}
              </p>
            )}
            {s.lastReport && (
              <details className="fold-box">
                <summary>
                  <Icon name="chevron-right" /> Last report
                </summary>
                <Markdown text={s.lastReport} onTask={onTask} />
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ---------- Organizational memory ---------- */

/** Org-mem's notes, newest first, a topic at a time or all; each one deleted after the extension asks. */
function Memory({ mem, onSay, onTask }: { mem: PanelOrgMem; onSay: Say; onTask: (id: string) => void }) {
  const [pick, setPick] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const topic = pick && mem.topics.some(t => t.topic === pick) ? pick : null
  const notes = topic ? mem.notes.filter(x => x.topic === topic) : mem.notes
  const forget = (n: number) => {
    setDeleting(n)
    ask({ type: 'forget', n })
      .then(t => t && onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setDeleting(null))
  }
  return (
    <div className="page memory">
      <div className="toolbar">
        <b>{mem.title}</b>
        <span className="dim">{topic ? `${notes.length} of ${mem.notes.length}` : `${mem.notes.length} / ${mem.max}`}</span>
        <span className="gap" />
        <Button secondary icon="go-to-file" onClick={() => tell({ type: 'open-file', path: mem.file })}>
          Open {mem.file}
        </Button>
      </div>
      <p className="page-about dim">{mem.about}</p>
      {mem.topics.length > 1 && (
        <div className="filters" role="group" aria-label="Topics">
          <button type="button" className="filter-chip" aria-pressed={!topic} onClick={() => setPick(null)}>
            all <span className="dim">{mem.notes.length}</span>
          </button>
          {mem.topics.map(t => (
            <button key={t.topic} type="button" className="filter-chip" aria-pressed={topic === t.topic} onClick={() => setPick(t.topic)}>
              {t.topic} <span className="dim">{t.count}</span>
            </button>
          ))}
        </div>
      )}
      {notes.length ? (
        <ul className="cards-list">
          {notes.map(x => (
            <li key={`${x.n}-${x.key}`} className="item">
              <div className="item-head">
                <b>{x.head}</b>
                <span className="tag">{x.topic}</span>
                <span className="gap" />
                <button type="button" className="icon-btn" title={`Delete note ${x.head}`} aria-label={`Delete note ${x.head}`} disabled={deleting !== null} onClick={() => forget(x.n)}>
                  <Icon name={deleting === x.n ? 'loading' : 'trash'} />
                </button>
              </div>
              <p>
                <Linked text={x.text} onTask={onTask} />
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">{mem.empty}</p>
      )}
    </div>
  )
}
