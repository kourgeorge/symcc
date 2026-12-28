// The board panel, drawn like Claude Code's (T-2058): the lead's chat on the left, always shown, and on the right the
// title (logo, version, project, counts, mode), VS Code's panel tabs (Now, Tasks, Worktrees, Scouts, Memory) with
// Settings and How symcc works at their right, and the tab's page under them; the divider between the two is dragged.
// Now holds the folding views, the way VS Code stacks views in a side bar: what needs the owner (each decided in place
// when opened), what runs, what's next. Settings, the Guide and a session open in place of the tab's page.
// A narrow panel (NARROW) keeps one column: the title and the buttons at the tabs' right, and a Chat tab with the chat
// under the Now views. On a phone (T-2043) the tabs move to a bottom bar (Chat, Now, Tasks, Scouts, More).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentChoice, BoardPage, ChatItem, EngineState, LeadSettings, ModelInfo, NetworkProblem, PanelFollows, PanelMode, PanelStep, PanelTask, PanelTodayRange, PanelView, SlashItem, SymccUpdate, ViewPart, WebBoardState } from '../../protocol'
import type { ExtensionToWebview } from '../../contract'
import { LEAD_AGENT, addStep, appendStep } from '../../steps'
import { ask, boundClient, boundTo, getDraft, getSelectedTask, getTimelineOpen, getWebviewState, onMessage, patchWebviewState, setDraft, setSelectedTask, setTimelineOpen, tell, webBoard } from './bridge'
import { BOUND_RETRY, DEVICE_SOUND_LABEL, boundBadge, boundClosed, boundHelp, boundReconnecting, boundSet } from '../../../web/web-words'
import { browserStore, deviceSoundOn, setDeviceSound } from '../../../web/web-notice'
import { useDismiss } from './use-dismiss'
import { GuidePage } from './guide'
import { LOGO_PLAY_MS, logoClicks } from './logo'
import { SettingsPage } from './settings'
import { Confirm, reloadWords, updateWords } from './settings-controls'
import { Icon, Linked, Mark, Size } from './parts'
import { SessionViewer, type SessionRequest } from './session'
import { Badge, Button, TabHeader, TabPanel, Tabs, Textfield, focusMe, valueOf } from './ui'
import { Worktrees, type WorktreeList } from './worktrees'
import { NARROW, Now, PHONE, useMedia } from './now'
import { Board } from './board-page'
import { type BackTo, pageRoot, restoreSpot, spotOf } from './back-to'
import { Scouts } from './scouts-page'
import { Memory } from './memory-page'
import { usePartsOpen, withFullTasks } from './open-parts'

export { Size }

type Page = BoardPage

/** T-2037: the parts of the view a page draws, sent only while it is open. */
const PAGE_PARTS: Partial<Record<Page, ViewPart[]>> = { settings: ['settings', 'scouts'], guide: ['settings'], memory: ['orgMem'], scouts: ['scouts'] }
/** A page with a tab; Settings and the Guide open from their buttons at the tabs' right. */
type TabPage = Exclude<Page, 'settings' | 'guide'>
/** What a page brings into view as it opens: a task or a need, by id. A new one each time, so asking twice works.
 *  `back`: it is the place a task page's Back returns to (T-2022), put back as it was, with no scroll of its own. */
export type Focus = { id: string; seq?: number; top?: number; back?: boolean }
type Notice = { text: string; bad: boolean; at: number }
export type Say = (text: string, bad?: boolean) => void
export type Steps = Record<string, PanelStep[]>
/** The lead chat's model and mode, the account's models (and cached lists per SDK), the slash commands, and whose agents run. */
export type Lead = { settings: LeadSettings; models: ModelInfo[]; modelsByAgent?: Record<string, ModelInfo[]>; slash: SlashItem[]; agents: { list: AgentChoice[]; current: string } }
/**
 * What the extension tells of itself: its version, its settings (symcc.*), the workspace's folders, the symcc it runs
 * and the owner's own model providers with which have a key; null from an extension from before. `web`: the page runs in
 * the web board, whose server sends this with the extension's defaults and drops every change (T-1840). `bound`: the
 * web board is VS Code's own chat (T-1987), whose project folder this is: VS Code's settings, shown read-only.
 * `webBoard` (T-2049): the web board the extension serves itself, as its own message last said (none from an older one).
 */
export type EditorInfo = Omit<Extract<ExtensionToWebview, { type: 'editor' }>, 'type'> & { web?: true; bound?: string; webBoard?: WebBoardState }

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
  const [clearedMs, setClearedMs] = useState(0)
  const [busy, setBusy] = useState(false)
  const [engine, setEngine] = useState<EngineState>({ state: 'starting' })
  const [network, setNetwork] = useState<NetworkProblem | null>(null)
  const [steps, setSteps] = useState<Steps>({})
  const [lead, setLead] = useState<Lead>({ settings: { mode: 'agent' }, models: [], modelsByAgent: {}, slash: [], agents: { list: [], current: '' } })
  const [trees, setTrees] = useState<WorktreeList | null>(null)
  const [editor, setEditor] = useState<EditorInfo | null>(null)
  const [update, setUpdate] = useState<SymccUpdate | null>(null)
  const [webBound, setWebBound] = useState<WebBoardState | null>(null)
  // T-2037: full tasks a get-task answered; the next view carries a watched task whole itself
  const [fullTasks, setFullTasks] = useState<Record<string, PanelTask>>({})
  const h = useRef<SymccHooks>({})
  h.current = typeof hooks === 'function' ? { onGo: hooks } : (hooks ?? {})

  useEffect(() => {
    const off = onMessage(m => {
      if (m.type === 'view') (setView(m.view), setFullTasks(f => (Object.keys(f).length ? {} : f)))
      else if (m.type === 'task') setFullTasks(f => ({ ...f, [m.task.id]: m.task }))
      else if (m.type === 'chat') (setChat(m.items), setBusy(m.busy), setClearedMs(m.clearedMs ?? 0))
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
      else if (m.type === 'symcc-update') setUpdate(m.update)
      else if (m.type === 'web-board') setWebBound(m.board)
      else if (m.type === 'editor') setEditor({ version: m.version, settings: m.settings, folders: m.folders, ...(m.symcc ? { symcc: m.symcc } : {}), ...(m.models ? { models: m.models } : {}), ...(webBoard ? { web: true as const } : {}), ...(boundTo() ? { bound: boundTo() } : {}) })
    })
    tell({ type: 'ready' })
    return off
  }, [])
  // The web board's own page never gets one (only VS Code's webviews do), and shows none if it did.
  const withWeb = useMemo(() => (editor && webBound && !webBoard ? { ...editor, webBoard: webBound } : editor), [editor, webBound])
  const merged = useMemo(() => withFullTasks(view, fullTasks), [view, fullTasks])
  return { view: merged, chat, clearedMs, busy, engine, network, steps, lead, trees, editor: withWeb, update }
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
          <span><Linked text={notice.text} /></span>
        </p>
      )}
    </div>
  )
}

/** The tabs' pages, with the icon the sidebar's Go to and the phone's bottom bar show for each. */
export const PAGES: { page: TabPage; icon: string; word: string }[] = [
  { page: 'now', icon: 'pulse', word: 'Now' },
  { page: 'board', icon: 'checklist', word: 'Tasks' },
  { page: 'trees', icon: 'repo-forked', word: 'Worktrees' },
  { page: 'scouts', icon: 'telescope', word: 'Scouts' },
  { page: 'memory', icon: 'book', word: 'Memory' },
]
const tabbed = (p: Page): p is TabPage => PAGES.some(x => x.page === p)

/** The pages the title-bar buttons open; a pressed button goes back to the tab it opened over. */
export const ASIDE: { page: Exclude<Page, TabPage>; icon: string; word: string }[] = [
  { page: 'settings', icon: 'settings-gear', word: 'Settings' },
  { page: 'guide', icon: 'question', word: 'How symcc works' },
]

/**
 * T-2043: a phone's bottom bar: Chat, Now (the Chat page's Now views as a page of their own), Tasks, Scouts, and More,
 * whose list holds the other pages. `now` is the Chat page with its chat or with its Now views.
 */
type PhoneTab = 'chat' | 'now' | 'board' | 'scouts' | 'more'
const tabOf = (page: TabPage) => PAGES.find(p => p.page === page)!
/** The 'now' page's tab where the chat is a page (a phone, a narrow panel): the lead's chat, with the Now views */
const CHAT = { icon: 'comment-discussion', word: 'Chat' }
const PHONE_TABS: { tab: PhoneTab; icon: string; word: string }[] = [
  { ...CHAT, tab: 'chat' },
  { ...tabOf('now'), tab: 'now' },
  { ...tabOf('board'), tab: 'board' },
  { ...tabOf('scouts'), tab: 'scouts' },
  { tab: 'more', icon: 'ellipsis', word: 'More' },
]
const MORE: { page: Page; icon: string; word: string }[] = [tabOf('trees'), tabOf('memory'), ...ASIDE]
const phoneTab = (page: Page, nowPane: boolean): PhoneTab => (page === 'now' ? (nowPane ? 'now' : 'chat') : page === 'board' || page === 'scouts' ? page : 'more')

/** How long after the last key the composer's draft is written to the webview state store. */
export const DRAFT_SAVE_MS = 300

/**
 * T-2120: the composer's unsent draft, kept out of App's state so a key redraws only the composer. `change` keeps the
 * text and writes it `ms` after the last change; `flush` writes a waiting one at once; `current` is the latest text
 * (a waiting one, else the store's), for a composer that mounts again.
 */
export function draftSaver(write: (text: string) => void, read: () => string, ms = DRAFT_SAVE_MS) {
  let waiting: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (waiting === null) return
    const text = waiting
    waiting = null
    write(text)
  }
  return {
    change: (text: string) => {
      waiting = text
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(flush, ms)
    },
    flush,
    current: (): string => waiting ?? read(),
  }
}

const drafts = draftSaver(text => setDraft(text), () => getDraft())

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
  const [, setSelectedTaskState] = useState<string | null>(() => getSelectedTask())
  const [timelineOpen, setTimelineOpenState] = useState<boolean | null>(() => getTimelineOpen())
  const [activeSession, setActiveSession] = useState<SessionRequest | null>(null)
  const [loadedSession, setLoadedSession] = useState<LoadedSession | null>(null)
  // T-1793: Today's chosen range, kept here (not in the Chat page, drawn only while shown) so it stays across tabs until a reload
  const [todayRange, setTodayRange] = useState<PanelTodayRange>('today')
  // T-2022: where the open task page came from, for its Back; and the place Back is putting back
  const [backTo, setBackTo] = useState<BackTo | null>(null)
  const [restoring, setRestoring] = useState<BackTo | null>(null)
  // T-2043: a phone's Chat page shows its chat (false) or its Now views (true), each a tab of the bottom bar
  const [nowPane, setNowPane] = useState(false)
  const phone = useMedia(PHONE)
  // T-2058: a wide panel is two columns, the chat on the left and the tabs on the right; a narrow one keeps one column
  const wide = !useMedia(NARROW) && !phone
  const pageRef = useRef(page)
  pageRef.current = page
  const backToRef = useRef(backTo)
  backToRef.current = backTo
  const focusSeq = useRef(0)
  const sessionSeq = useRef(0)
  const activeAgentRef = useRef<string | null>(null)
  activeAgentRef.current = activeSession?.agent ?? null

  // T-2120: a key only keeps the draft (written to the store soon after); a tab switch, a hidden page or leaving writes it now
  const onDraftChange = drafts.change
  useEffect(() => drafts.flush(), [page, tab, nowPane])
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return drafts.flush
    const hidden = () => {
      if (document.visibilityState === 'hidden') drafts.flush()
    }
    window.addEventListener('pagehide', drafts.flush)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', drafts.flush)
      document.removeEventListener('visibilitychange', hidden)
      drafts.flush()
    }
  }, [])
  const onSelectTask = useCallback((id: string) => {
    setSelectedTaskState(id)
    setSelectedTask(id)
  }, [])
  const onTimelineOpenChange = useCallback((open: boolean) => {
    setTimelineOpenState(open)
    setTimelineOpen(open)
  }, [])
  // T-2034: the Now pane's chosen width lives in the webview state (not App state, so a drag doesn't redraw the App)
  const onNowWidthChange = useCallback((width: number | null) => {
    patchWebviewState({ nowWidth: width })
  }, [])
  const go = useCallback((p: Page, at: { task?: string; section?: string; from?: BackTo | null; back?: BackTo } = {}) => {
    setActiveSession(null)
    setPage(p)
    if (tabbed(p)) setTab(p)
    setFocus(at.task ? { id: at.task, seq: ++focusSeq.current, ...(at.back ? { back: true } : {}) } : null)
    // T-2043: on a phone, a need opened from a toast or the sidebar shows on the Now tab; Back keeps the tab it left
    if (p === 'now' && at.task && !at.back) setNowPane(true)
    setBackTo(at.from ?? null)
    setRestoring(at.back ?? null)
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
  const { view, chat, clearedMs, busy, engine, network, steps, lead, trees, editor, update } = useSymcc({
    onGo: (p, task) => go(p, !task ? {} : p === 'settings' ? { section: task } : { task }),
    onSessionData,
    onStep,
  })
  const [notice, say] = useNotice()
  // the header Update button's question while workers run (T-1847)
  const [updateAsking, setUpdateAsking] = useState(false)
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
      // T-2022: a task page opened from another tab remembers it for Back; one opened from a task page keeps its place
      const from = pageRef.current
      go('board', { task: id, from: from === 'board' ? backToRef.current : { page: from, id, spot: spotOf(pageRoot(from)) } })
    },
    [go, say],
  )
  const goBackTo = useCallback((to: BackTo) => go(to.page, { task: to.id, back: to }), [go])
  const listOpened = useCallback(() => setBackTo(null), [])
  // Back's place, put back once its tab is drawn: its scrolls, and focus on what had it
  useEffect(() => {
    const spot = restoring?.spot
    if (!spot || restoring.page !== page) return
    const root = pageRoot(page)
    if (!root) return
    let gone = false
    void Promise.resolve((root.closest('vscode-tabs') as { updateComplete?: Promise<unknown> } | null)?.updateComplete).then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const now = pageRoot(page)
          if (!gone && now) restoreSpot(now, spot)
        }),
      ),
    )
    return () => {
      gone = true
    }
  }, [restoring, page])

  const openSettings = useCallback((s?: string) => go('settings', s ? { section: s } : {}), [go])
  const needs = view?.counts.needs ?? 0
  const at = Math.max(0, PAGES.findIndex(p => p.page === tab))
  const aside = ASIDE.find(a => a.page === page)
  const toggle = (p: Exclude<Page, TabPage>) => go(p === page ? tab : p)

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

  // the lead's chat and the Now views; `only` draws one of the two, `side` (T-2058) puts the tabs where the views were
  const now = (extra: { only?: 'chat' | 'now'; side?: ReactNode; width?: boolean }) =>
    view && (
      <Now
        view={view}
        chat={chat}
        clearedMs={clearedMs}
        busy={busy}
        steps={steps}
        lead={lead}
        ready={engine.state === 'ready'}
        focus={focus}
        draft={drafts.current()}
        onDraftChange={onDraftChange}
        onSelectTask={onSelectTask}
        timelineOpen={timelineOpen}
        onTimelineOpenChange={onTimelineOpenChange}
        {...(extra.width ? { nowWidth: getWebviewState().nowWidth ?? null, onNowWidthChange } : {})}
        onSay={say}
        onTask={openTask}
        onOpenSession={openSessionView}
        onScouts={() => go('scouts')}
        onMemory={() => go('memory')}
        todayRange={todayRange}
        onTodayRange={setTodayRange}
        {...(extra.only ? { only: extra.only } : {})}
        {...(extra.side ? { side: extra.side } : {})}
      />
    )

  const body = (p: Page): ReactNode =>
    !view ? null : sessionView ? (
      sessionView
    ) : p === 'now' ? (
      now(wide ? { only: 'now' } : phone ? { only: nowPane ? 'now' : 'chat', width: true } : { width: true })
    ) : p === 'board' ? (
      <Board view={view} steps={steps} focus={focus} from={backTo} onSay={say} onTask={openTask} onOpenSession={openSessionView} onBack={goBackTo} onList={listOpened} />
    ) : p === 'trees' ? (
      <Worktrees view={view} steps={steps} trees={trees} onSay={say} onTask={openTask} onOpenSession={openSessionView} />
    ) : p === 'scouts' ? (
      <Scouts scouts={view.scouts} onSay={say} onTask={openTask} />
    ) : p === 'settings' ? (
      <SettingsPage view={view} editor={editor} lead={lead} onSay={say} onPage={go} section={section} />
    ) : p === 'guide' ? (
      <GuidePage view={view} editor={editor} onSay={say} onPage={go} onSettings={openSettings} />
    ) : (
      <Memory {...(view.memory ? { memory: view.memory } : {})} {...(view.leadRules ? { rules: view.leadRules } : {})} mem={view.orgMem} onSay={say} onTask={openTask} />
    )
  usePartsOpen(view, sessionView ? [] : (PAGE_PARTS[page] ?? []))

  const bound = boundTo()
  // T-1987: page.html says this once the stream of a page bound to VS Code's chat drops (T-2118: 'starting' while it
  // reconnects, 'stopped' once there is no connection)
  const closed = !!bound && engine.state !== 'ready' && engine.text === boundClosed(boundClient())
  return (
    <div className="app">
      {bound && !closed && (
        <p className="bound-badge" role="status" title={boundHelp(boundClient()) || undefined}>
          <Icon name="link" />
          <span>{boundBadge(bound, boundClient())}</span>
        </p>
      )}
      {closed ? (
        <BoundClosed reconnecting={engine.state === 'starting'} />
      ) : engine.state !== 'ready' && !view ? (
        <EngineScreen engine={engine} />
      ) : view && !view.on ? (
        <OffScreen view={view} onSay={say} />
      ) : view && phone ? (
        <div className="phone">
          <PhoneHead view={view} editor={editor} onPage={p => go(p)} onSay={say} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} />
          <section className="page-panel" aria-label={PHONE_TABS.find(t => t.tab === phoneTab(page, nowPane))?.word} data-page={page}>
            <Banners view={view} network={network} onSay={say} />
            {body(page)}
          </section>
          <TabBar
            current={phoneTab(page, nowPane)}
            page={page}
            needs={needs}
            onTab={t => {
              if (t === 'more') return
              setNowPane(t === 'now')
              go(t === 'chat' ? 'now' : t)
            }}
            onPage={p => go(p)}
          />
        </div>
      ) : view && wide ? (
        now({
          width: true,
          side: (
            <>
              <div className="side-head">
                <Header view={view} editor={editor} page={page} onToggle={toggle} onSay={say} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} actions={false} />
              </div>
              {tabs(view)}
            </>
          ),
        })
      ) : view ? (
        tabs(view)
      ) : (
        <EngineScreen engine={{ state: 'starting' }} />
      )}
      <NoticeLine notice={notice} />
    </div>
  )

  /** VS Code's panel tabs and the page under them; on a wide panel only the buttons sit at their right (the title is above) */
  function tabs(view: PanelView) {
    return (
        <Tabs panel selectedIndex={at} onVscTabsSelect={e => go(PAGES[e.detail.selectedIndex]?.page ?? 'now')} className={`pages${aside ? ' aside' : ''}`}>
          {PAGES.map(p => (
            <TabHeader key={p.page} slot="header" panel aria-selected={p.page === page ? 'true' : 'false'}>
              {p.page === 'now' && !wide ? CHAT.word : p.word}
              {p.page === 'now' && !!needs && (
                <Badge variant="tab-header-counter" title={`${needs} need${needs === 1 ? 's' : ''} you`}>
                  {needs}
                </Badge>
              )}
            </TabHeader>
          ))}
          <div slot="addons" className="tab-addons">
            {wide ? (
              <HeadActions view={view} editor={editor} page={page} onToggle={toggle} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} />
            ) : (
              <Header view={view} editor={editor} page={page} onToggle={toggle} onSay={say} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} />
            )}
          </div>
          {PAGES.map(p => (
            <TabPanel key={p.page} panel className="page-panel" data-page={p.page}>
              {p.page === page && (
                <>
                  <Banners view={view} network={network} onSay={say} />
                  {body(p.page)}
                </>
              )}
            </TabPanel>
          ))}
          {aside && (
            <section className="page-panel" aria-label={aside.word} data-page={aside.page}>
              <Banners view={view} network={network} onSay={say} />
              {body(page)}
            </section>
          )}
        </Tabs>
    )
  }
}

/** The symcc the panel runs, as "v0.7.15", with a hover that names the extension's version too when the two differ. */
export function headVersion(editor: EditorInfo | null): { text: string; title: string } | null {
  const symcc = editor?.symcc?.version
  if (!symcc) return null
  const ext = editor?.version
  return { text: `v${symcc}`, title: ext && ext !== symcc ? `symcc ${symcc} (from ${editor.symcc!.from}), extension ${ext}` : `symcc ${symcc}` }
}

/**
 * T-1847: a newer symcc, next to Settings (the panel's header and the sidebar's head). Update does what Settings → symcc
 * in use's Update does, with its question while workers run; Reload restarts symcc from the newer copy installed already.
 * None in the web board, nor with no newer symcc. `asking` is kept by the page, so its question stays as the page draws again.
 */
export function UpdateButton({ update, editor, running, asking, onAsking }: { update: SymccUpdate | null; editor: EditorInfo | null; running: number; asking: boolean; onAsking: (on: boolean) => void }) {
  if (!update || editor?.web || webBoard) return null
  const reload = update.kind === 'reload'
  const word = reload ? 'Reload' : 'Update'
  const title = reload ? `symcc ${update.version} is installed (you run ${update.running}): reload to use it` : `symcc ${update.version} is out (you run ${update.running})`
  const go = () => {
    onAsking(false)
    tell(reload ? { type: 'restart' } : { type: 'update-symcc' })
  }
  return (
    <span className="head-update-wrap">
      <button type="button" className="chip head-update" data-action="header-update" title={title} aria-label={`${word} symcc: ${title}`} onClick={() => (running ? onAsking(!asking) : go())}>
        <Icon name="sync" />
        <span>{word}</span>
        <span className="head-update-dot" aria-hidden="true" />
      </button>
      {asking && (
        <span className="head-update-ask">
          <Confirm text={reload ? reloadWords(running) : updateWords(running)} yes={reload ? 'Reload and restart' : 'Update and restart'} onYes={go} onNo={() => onAsking(false)} />
        </span>
      )}
    </span>
  )
}

function Header({
  view,
  editor,
  page,
  onToggle,
  onSay,
  update,
  updateAsking,
  onUpdateAsking,
  actions = true,
}: {
  view: PanelView
  editor: EditorInfo | null
  page: Page
  onToggle: (p: Exclude<Page, TabPage>) => void
  onSay: Say
  update: SymccUpdate | null
  updateAsking: boolean
  onUpdateAsking: (on: boolean) => void
  /** T-2058: false on a wide panel, where the title sits above the tabs and HeadActions at their right */
  actions?: boolean
}) {
  const c = view.counts
  const version = headVersion(editor)
  return (
    <div className="head">
      <Logo onSay={onSay} />
      <span className="head-name">
        <span className="head-product">symcc</span>
        {version && (
          <span className="head-version dim" title={version.title}>
            {version.text}
          </span>
        )}
        <span className="head-sep dim">·</span>
      </span>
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
      {actions && <HeadActions view={view} editor={editor} page={page} onToggle={onToggle} update={update} updateAsking={updateAsking} onUpdateAsking={onUpdateAsking} />}
    </div>
  )
}

/** Update (when there is one), Settings and How symcc works: the header's buttons, at the tabs' right */
function HeadActions({ view, editor, page, onToggle, update, updateAsking, onUpdateAsking }: Omit<Parameters<typeof Header>[0], 'onSay' | 'actions'>) {
  return (
    <span className="head-actions">
      <UpdateButton update={update} editor={editor} running={view.counts.running} asking={updateAsking} onAsking={onUpdateAsking} />
      {ASIDE.map(a => (
        <button key={a.page} type="button" className="icon-btn" title={a.word} aria-label={a.word} aria-pressed={page === a.page} onClick={() => onToggle(a.page)}>
          <Icon name={a.icon} />
        </button>
      ))}
    </span>
  )
}

/** The logo: a double click plays this board's sound (/symcc-settings sound), and the logo bounces for a second. */
function Logo({ onSay }: { onSay: Say }) {
  const [playing, setPlaying] = useState(false)
  const click = useRef(
    logoClicks(() => {
      setPlaying(true)
      setTimeout(() => setPlaying(false), LOGO_PLAY_MS)
      ask({ type: 'command', name: 'symcc-settings', args: 'sound' }).then(t => t && onSay(t.split('\n')[0] ?? t), (e: Error) => onSay(e.message, true))
    }),
  )
  return (
    <button type="button" className={`head-logo${playing ? ' playing' : ''}`} title="Double-click to hear this board's sound" aria-label="symcc" onClick={() => click.current()}>
      {'\u{1D11E}'}
    </button>
  )
}

/**
 * T-2043: a phone's one-row header: "𝄞 symcc v0.7.x · project · branch" (the branch shortens first, the version never
 * goes), the mode as a chip, and ⋯ with Settings, How symcc works and Update (when there is one).
 */
function PhoneHead({
  view,
  editor,
  onPage,
  onSay,
  update,
  updateAsking,
  onUpdateAsking,
}: {
  view: PanelView
  editor: EditorInfo | null
  onPage: (p: Exclude<Page, TabPage>) => void
  onSay: Say
  update: SymccUpdate | null
  updateAsking: boolean
  onUpdateAsking: (on: boolean) => void
}) {
  const version = headVersion(editor)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, box, close)
  return (
    <div className="phone-head">
      <Logo onSay={onSay} />
      <span className="phone-head-name" title={view.branch ? `New tasks merge into ${view.branch}` : undefined}>
        <span className="head-product">symcc</span>
        {version && (
          <span className="head-version dim" title={version.title}>
            {version.text}
          </span>
        )}
        <span className="dim">·</span>
        <b className="phone-head-project">{view.project}</b>
        {view.branch && (
          <>
            <span className="dim">·</span>
            <span className="phone-head-branch dim">{view.branch}</span>
          </>
        )}
      </span>
      <ModeMenu view={view} onSay={onSay} short />
      <span className="phone-head-more" ref={box}>
        <button type="button" className="icon-btn" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="ellipsis" />
        </button>
        {open && (
          <div className="menu down" role="menu" aria-label="More actions">
            <ul className="menu-list">
              {ASIDE.map(a => (
                <li key={a.page}>
                  <button type="button" className="menu-item" role="menuitem" onClick={() => (close(), onPage(a.page))}>
                    <Icon name={a.icon} />
                    <span>{a.word}</span>
                  </button>
                </li>
              ))}
            </ul>
            {webBoard && <DeviceSoundMenu />}
            {webBoard && !boundTo() && <NewLink onSay={onSay} />}
            <UpdateButton update={update} editor={editor} running={view.counts.running} asking={updateAsking} onAsking={onUpdateAsking} />
          </div>
        )}
      </span>
    </div>
  )
}

/** T-2045: the phone ⋯ menu's "Sound on this device: on/off", kept in this browser (web-notice.ts); Settings has it too. */
export function DeviceSoundMenu() {
  const [on, setOn] = useState(() => deviceSoundOn(browserStore()))
  return (
    <ul className="menu-list">
      <li>
        <button type="button" className="menu-item" role="menuitemcheckbox" aria-checked={on} onClick={() => setOn(setDeviceSound(browserStore(), !on))}>
          <Icon name={on ? 'unmute' : 'mute'} />
          <span>{`${DEVICE_SOUND_LABEL}: ${on ? 'on' : 'off'}`}</span>
        </button>
      </li>
    </ul>
  )
}

/** T-2043: a phone's bottom tab bar; More opens the list of the other pages, and shows as selected while one is open. */
function TabBar({ current, page, needs, onTab, onPage }: { current: PhoneTab; page: Page; needs: number; onTab: (t: PhoneTab) => void; onPage: (p: Page) => void }) {
  const [more, setMore] = useState(false)
  const box = useRef<HTMLElement>(null)
  const close = useCallback(() => setMore(false), [])
  useDismiss(more, box, close)
  return (
    <nav className="tabbar" aria-label="Pages" ref={box}>
      {PHONE_TABS.map(t => (
        <button
          key={t.tab}
          type="button"
          className="tabbar-tab"
          data-tab={t.tab}
          aria-current={t.tab === current ? 'page' : undefined}
          {...(t.tab === 'more' ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': more } : {})}
          onClick={() => (t.tab === 'more' ? setMore(!more) : (close(), onTab(t.tab)))}
        >
          <Icon name={t.icon} />
          <span className="tabbar-word">{t.word}</span>
          {t.tab === 'now' && !!needs && (
            <span className="tabbar-badge" title={`${needs} need${needs === 1 ? 's' : ''} you`}>
              {needs}
            </span>
          )}
        </button>
      ))}
      {more && (
        <div className="menu up tabbar-more" role="menu" aria-label="More pages">
          <ul className="menu-list">
            {MORE.map(m => (
              <li key={m.page}>
                <button type="button" className="menu-item" role="menuitem" aria-current={m.page === page ? 'page' : undefined} onClick={() => (close(), onPage(m.page))}>
                  <Icon name={m.icon} />
                  <span>{m.word}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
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

/** The board's mode: a dropdown of the three modes; a change is said and confirmed before it happens. `short` (a phone's
 * header) names the mode in one word. */
export function ModeMenu({ view, onSay, short }: { view: PanelView; onSay: Say; short?: boolean }) {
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
        <span>{sentence(short ? view.mode : (current?.name ?? view.mode))}</span>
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

/** The engine can't reach Cursor's servers: what failed, and a place to give it the proxy. `web` (T-2073): a web board
 * can't open the log, so it says where the log is instead. */
export function NetworkCard({ problem, onSay, web = webBoard }: { problem: NetworkProblem; onSay: Say; web?: boolean }) {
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
          {boundTo() ? '' : problem.proxy ? `It ran through the proxy ${problem.proxy.replace(/\/\/[^@/]*@/, '//***@')}.` : 'It ran with no proxy.'} The lead and the workers need {problem.service}'s servers. On a network that needs a proxy, enter it here; symcc restarts with it. In a terminal, <code>echo $HTTPS_PROXY</code> shows the one your shell uses.
        </p>
        {boundTo() ? (
          <p className="dim">The proxy is {boundSet(boundClient())}.</p>
        ) : (
        <div className="field-row">
          <Textfield aria-label="Proxy" placeholder="http://proxy.example.com:912" value={text} disabled={saving} onInput={e => setText(valueOf(e))} onKeyDown={e => e.key === 'Enter' && save()} />
          <Button disabled={saving} onClick={save} {...(saving ? { icon: 'loading', iconSpin: true } : {})}>
            Use and restart
          </Button>
          {!web && (
            <Button secondary onClick={() => tell({ type: 'log' })}>
              Open the log
            </Button>
          )}
        </div>
        )}
        {web && !boundTo() && (
          <p className="dim">
            The log is in <code>&lt;project&gt;/.symcc/web.log</code> on the board's machine.
          </p>
        )}
        {web && !boundTo() && <NewLink onSay={onSay} />}
      </div>
    </div>
  )
}

/** T-2103: the web board's words for New link */
export const NEW_LINK_CONFIRM = 'Phones with the old link lose access'

/**
 * T-2103: the web board's "New link" (its own board only, never one bound to an editor's chat): after a short confirm,
 * a new token on the same port; this tab goes on at its new link, every other tab must open the new link.
 */
export function NewLink({ onSay, go = to => globalThis.location?.replace(to) }: { onSay: Say; go?: (url: string) => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const make = () => {
    setAsking(false)
    setBusy(true)
    ask({ type: 'new-link' })
      .then(to => go(to), (err: Error) => onSay(err.message, true))
      .finally(() => setBusy(false))
  }
  return (
    <div className="new-link">
      {asking ? (
        <Confirm text={`${NEW_LINK_CONFIRM}.`} yes="New link" onYes={make} onNo={() => setAsking(false)} />
      ) : (
        <Button secondary disabled={busy} onClick={() => setAsking(true)} {...(busy ? { icon: 'loading', iconSpin: true } : {})}>
          New link
        </Button>
      )}
    </div>
  )
}

/**
 * T-1987: a page bound to VS Code's chat that can't reach it: no board and no Start again, as nothing here serves one.
 * T-2118: while page.html still tries (`reconnecting`) it says so calmly; past its grace period it says there is no
 * connection, with Try again (page.html's window.symccReconnect; it keeps trying by itself too).
 */
export function BoundClosed({ reconnecting = false }: { reconnecting?: boolean }) {
  if (reconnecting)
    return (
      <section className="welcome" role="status" aria-busy="true">
        <Mark size={40} />
        <p className="dim">
          <Icon name="loading" /> {boundReconnecting(boundClient())}
        </p>
      </section>
    )
  return (
    <section className="welcome" role="alert">
      <Mark size={40} />
      <p>{boundClosed(boundClient())}</p>
      <Button icon="debug-restart" onClick={() => (globalThis as { symccReconnect?: () => void }).symccReconnect?.()}>
        {BOUND_RETRY}
      </Button>
    </section>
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
