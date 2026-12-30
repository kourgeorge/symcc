// The board panel, drawn like Claude Code's (T-2058): the lead's chat on the left, always shown, and on the right the
// title (logo, version, project, counts, mode), VS Code's panel tabs (Now, Tasks, Worktrees, Scouts, Memory) with
// Settings and How symcc works at their right, and the tab's page under them; the divider between the two is dragged.
// Now holds the folding views, the way VS Code stacks views in a side bar: what needs the owner (each decided in place
// when opened), what runs, what's next. Settings, the Guide and a session open in place of the tab's page.
// A narrow panel (NARROW) keeps one column: the title and the buttons at the tabs' right, and a Chat tab with the chat
// under the Now views. On a phone (T-2043) the tabs move to a bottom bar (Chat, Now, Tasks, Scouts, More).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentChoice, BoardPage, ChatItem, EngineState, LeadSettings, ModelInfo, NetworkProblem, PanelStep, PanelTask, PanelTodayRange, PanelView, SlashItem, SymccUpdate, ViewPart, WebBoardState } from '../../protocol'
import type { ExtensionToWebview } from '../../contract'
import { LEAD_AGENT, addStep, appendStep } from '../../steps'
import { ask, boundClient, boundTo, getDraft, getSelectedTask, getTimelineOpen, getWebviewState, onMessage, patchWebviewState, setDraft, setSelectedTask, setTimelineOpen, tell, webBoard } from './bridge'
import { boundBadge, boundClosed, boundHelp } from '../../../web/web-words'
import { GuidePage } from './guide'
import { SettingsPage } from './settings'
import { Icon, Linked, Size } from './parts'
import { SessionViewer, type SessionRequest } from './session'
import { Badge, TabHeader, TabPanel, Tabs } from './ui'
import { Worktrees, type WorktreeList } from './worktrees'
import { NARROW, Now, PHONE, useMedia } from './now'
import { Board } from './board-page'
import { type BackTo, pageRoot, restoreSpot, spotOf } from './back-to'
import { Scouts } from './scouts-page'
import { Memory } from './memory-page'
import { usePartsOpen, withFullTasks } from './open-parts'
import { ASIDE, CHAT, Header, HeadActions, PAGES, PHONE_TABS, PhoneHead, TabBar, phoneTab } from './chrome'
import { Banners, BoundClosed, EngineScreen, OffScreen } from './screens'

export { Size }

export type Page = BoardPage

/** T-2037: the parts of the view a page draws, sent only while it is open. */
const PAGE_PARTS: Partial<Record<Page, ViewPart[]>> = { settings: ['settings', 'scouts'], guide: ['settings'], memory: ['orgMem'], scouts: ['scouts'] }
/** A page with a tab; Settings and the Guide open from their buttons at the tabs' right. */
export type TabPage = Exclude<Page, 'settings' | 'guide'>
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

const tabbed = (p: Page): p is TabPage => PAGES.some(x => x.page === p)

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

  // the lead's chat and the Now views; `only` draws one of the two, `side` (T-2058) puts the tabs where the views were,
  // `head` (T-2128) the title over the chat, on one row with the tabs
  const now = (extra: { only?: 'chat' | 'now'; side?: ReactNode; head?: ReactNode; width?: boolean }) =>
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
        {...(extra.head ? { head: extra.head } : {})}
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
      <Scouts scouts={view.scouts} board={{ view, editor, lead }} onSay={say} onTask={openTask} />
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
          head: <Header view={view} editor={editor} page={page} onToggle={toggle} onSay={say} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} actions={false} />,
          side: tabs(view),
        })
      ) : view ? (
        <div className="pages-row">
          <Header view={view} editor={editor} page={page} onToggle={toggle} onSay={say} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} actions={false} />
          {tabs(view)}
        </div>
      ) : (
        <EngineScreen engine={{ state: 'starting' }} />
      )}
      <NoticeLine notice={notice} />
    </div>
  )

  /** VS Code's panel tabs and the page under them, with only the buttons at their right: the title is on their row, at
   *  their left (T-2128: over the chat on a wide panel, before the tabs on a narrow one) */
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
            <HeadActions view={view} editor={editor} page={page} onToggle={toggle} update={update} updateAsking={updateAsking} onUpdateAsking={setUpdateAsking} />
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
