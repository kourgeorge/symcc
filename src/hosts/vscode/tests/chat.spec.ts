// Visual and structural distinction between owner, lead, live turn, board note/error, and board news messages in the
// extension chat stream, plus theme-token compliance of the chat stylesheet and rebuilt editor bundle.
import { describe, expect, mock, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatItem, LeadSettings, ModelInfo, PanelBandRow, PanelBranchCell, PanelChatAsk, PanelLane, PanelNeed, PanelNews, PanelReportResult, PanelStation, PanelStep, PanelTask, PanelTaskBranch, PanelTimeline, PanelView, SlashItem } from '../protocol'
import { createWebviewStateStore, normalizeWebviewState } from '../extension/webview/state'
// input-history.ts has no React, so its tests import it directly, without the React mocks loadChat sets up
import { INITIAL_INPUT_HISTORY, ownerHistory, stepInputHistory } from '../extension/webview/input-history'
import { TURN_START, addStep, turnSteps } from '../steps'
import { pageNav, panelView } from '../view'
import { settingGroups } from '../settings'
import type { PaneView, ScoutRuns } from '../../../engine/engine'
import { nodeHost } from '../../node/host'
import { bandItems, LANE_STAGES, S, STAGE_LABEL_SETS, detailRows, emptyBoard, liveBranchBlocks, load, rowCell, runTool, scoutListRows, sortScouts, taskActions, when } from '../../../engine/engine'
import { depFacts } from '../../../engine/core/dep-facts'
import { BACK_ARROW, backText } from '../../../engine/core/page-header'
import { taskBranchTitle, type TaskBranchFacts } from '../../../engine/core/task-branch'
import { todayAt } from '../../../tests/day-clock'
import { leadRulesLive } from '../../../engine/core/live-lead-rules'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

type VNode = { type: unknown; props: Record<string, unknown> }
type Renderable = VNode | string | number | boolean | null | undefined | Renderable[]

const FRAGMENT = Symbol.for('symcc.test.fragment')

/** Picks Today's range labelled `label` from its range group on the section's title row (now-today.tsx's onClick). */
function pressRange(tree: Renderable, label: string): void {
  const group = findVNode(tree, v => v.props.className === 'today-ranges')!
  const button = findVNode(group, v => v.type === 'button' && v.props.children === label)!
  ;(button.props.onClick as () => void)()
}

function makeElement(type: unknown, props: Record<string, unknown> | null, key?: unknown): VNode {
  return { type, props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) } }
}

function escapeHtml(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function renderToHtml(node: Renderable): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return escapeHtml(String(node))
  if (Array.isArray(node)) return node.map(renderToHtml).join('')
  if (typeof node !== 'object' || !('type' in node)) return ''
  const { type, props } = node
  const children = props.children as Renderable
  if (type === FRAGMENT) return renderToHtml(children)
  if (typeof type === 'function') return renderToHtml((type as (p: Record<string, unknown>) => Renderable)(props))
  if (typeof type !== 'string') return renderToHtml(children)
  const attrs = Object.entries(props)
    .filter(([k, v]) => k !== 'children' && k !== 'key' && v !== undefined && (v !== false || k.startsWith('aria-')) && typeof v !== 'function')
    .map(([k, v]) => {
      const name = k === 'className' ? 'class' : k
      if (name.startsWith('aria-') && typeof v === 'boolean') return `${name}="${String(v)}"`
      if (name === 'style' && typeof v === 'object' && v) return `style="${escapeHtml(Object.entries(v).map(([p, x]) => `${p.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}:${String(x)}`).join(';'))}"`
      return v === true ? name : `${name}="${escapeHtml(String(v))}"`
    })
    .join(' ')
  const open = attrs ? `<${type} ${attrs}>` : `<${type}>`
  return `${open}${renderToHtml(children)}</${type}>`
}

type ChatExports = {
  LeadChat: (props: {
    chat: ChatItem[]
    news: PanelNews[]
    lanes: PanelLane[]
    band?: PanelBandRow[]
    busy: boolean
    lead: PanelStep[]
    ready: boolean
    settings: LeadSettings
    models: ModelInfo[]
    slash: SlashItem[]
    agents: { list: { id: string; name: string }[]; current: string }
    onSay: (text: string, bad?: boolean) => void
    onTask: (id: string) => void
    asks?: PanelChatAsk[]
  }) => Renderable
  ChatLine: (props: { c: ChatItem }) => Renderable
  OneMessage: () => Renderable
  TaskChips: (props: { ids?: readonly string[]; onTask: (id: string) => void; onOnly: (id: string) => void }) => Renderable
  LiveTurn: (props: { steps: PanelStep[] }) => Renderable
  NewsLine: (props: { n: PanelNews; lane?: PanelLane }) => Renderable
  WorkerReport: (props: { result?: PanelReportResult; task?: { status: string; word: string } }) => Renderable
  workOf: (steps: readonly PanelStep[], answer?: string) => { work: PanelStep[]; said: string }
  liveTurnSteps: (chat: readonly ChatItem[], lead: readonly PanelStep[]) => PanelStep[]
  streamMessages: (chat: readonly ChatItem[], news: readonly PanelNews[], lanes: readonly PanelLane[], busy: boolean, turn: PanelStep[], now: number, clearedMs?: number, only?: string, asks?: readonly PanelChatAsk[]) => { metadata?: { custom?: Record<string, unknown> } }[]
  AskCard: (props: { ask: PanelChatAsk }) => Renderable
  Composer: (props: {
    ready: boolean
    busy: boolean
    settings: LeadSettings
    models: ModelInfo[]
    slash: SlashItem[]
    agents: { list: { id: string; name: string }[]; current: string }
    history: readonly string[]
    draft?: string
    onDraftChange?: (text: string) => void
    queueNext: { current: boolean }
    resetHistory: { current: (() => void) | null }
    onSay: (text: string, bad?: boolean) => void
  }) => Renderable
}

type TimelineExports = {
  deriveTaskStages: (task: PanelTask, lane?: PanelLane) => {
    nodes: { station: PanelStation; label: string; state: 'passed' | 'active' | 'waiting' | 'failed' | 'paused' | 'pending' | 'skipped' }[]
    currentIndex: number
    currentLabel: string
    completedCount: number
    totalCount: number
    summary: string
  }
  stageShortLabel: (task: PanelTask, lane?: PanelLane) => string
  taskConversationRefs: (taskId: string, chat: readonly ChatItem[]) => { key: string; who: ChatItem['who']; whoLabel: string; atMs: number; excerpt: string }[]
  timelineEventsOf: (task: PanelTask, news?: readonly PanelNews[]) => PanelTimeline[]
  TaskTimelinePanel: (props: {
    view: PanelView
    chat: readonly ChatItem[]
    steps: Record<string, PanelStep[]>
    selectedTaskId: string | null
    onSelectTask: (id: string) => void
    onOpenBoard: (id: string) => void
    onJumpChat?: (chatKey: string) => void
    stacked?: boolean
    timelineOpen?: boolean | null
    onTimelineOpenChange?: (open: boolean) => void
  }) => Renderable
}

let composerText = ''
let runEffects = false
let deferredEffects: (() => void)[] | null = null
let hookSlots: unknown[] | null = null
let hookIndex = 0
const setTextCalls: string[] = []
const sendCalls: string[] = []
const askCalls: Record<string, unknown>[] = []
/** T-2120: what the mocked bridge's draft store holds, what was written to it, and how many state setters ran */
let storedDraft = ''
const setDraftCalls: string[] = []
let stateSets = 0
const tellCalls: Record<string, unknown>[] = []
/** What the mocked bridge's ask resolves with (a test may set it; T-1845) */
let askReply: (m: Record<string, unknown>) => unknown = () => undefined
/** The stream's messages LeadChat last handed assistant-ui (T-1928) */
let lastMessages: { id?: string; metadata?: { custom?: Record<string, unknown> } }[] = []
let lastOnNew: ((m: { content: { type: string; text?: string }[]; attachments?: unknown[] }) => Promise<void>) | undefined
/** What the webview's bridge last listened with (App's useSymcc): a test sends the extension's messages through it. */
let toWebview: ((m: Record<string, unknown>) => void) | undefined
/** The folder the mocked bridge says this page is bound to (T-1987: a web board bound to VS Code's chat) */
let boundFolder: string | undefined
/** T-2067: whose chat the bound page is */
let boundApp: 'vscode' | 'claude' = 'vscode'
/** The message assistant-ui's mocked useAuiState hands a message part (T-2001: OneMessage) */
let auiMessage: Record<string, unknown> = {}
let loadedChat: Promise<ChatExports> | undefined
let loadedTimeline: Promise<TimelineExports> | undefined

/**
 * Mocks package `name` for the webview files. Once npm ci ran in src/hosts/vscode/extension, react and friends live in its
 * node_modules, and the mock goes on the path the webview files resolve them to. A folder where nobody ran npm ci there
 * (a task's worktree whose change is not in the extension) has none of them: then the mock goes on the bare name, which
 * the webview files' imports find too. Every package the tests load is mocked, so they never need the real ones.
 */
function mockPackage(name: string, factory: () => Record<string, unknown>, from = resolve(root, 'src/hosts/vscode/extension/webview/chat.tsx')) {
  let at = name
  try {
    at = createRequire(from).resolve(name)
  } catch {
    // not installed: the bare name
  }
  mock.module(at, factory)
}

function loadChat(): Promise<ChatExports> {
  if (loadedChat) return loadedChat
  loadedChat = (async () => {
    const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => makeElement(type, props, key)
    const reactMock = {
      Fragment: FRAGMENT,
      createElement: (type: unknown, props: Record<string, unknown> | null, ...children: Renderable[]) =>
        makeElement(type, { ...(props ?? {}), children: children.length <= 1 ? children[0] : children }),
      createContext: <T,>(value: T) => ({ _currentValue: value, Provider: ({ children }: { children?: Renderable }) => children ?? null }),
      useContext: <T,>(ctx: { _currentValue: T }) => ctx._currentValue,
      useState: <T,>(init: T | (() => T)) => {
        if (!hookSlots) return [typeof init === 'function' ? (init as () => T)() : init, () => undefined] as const
        const idx = hookIndex++
        if (!(idx in hookSlots)) hookSlots[idx] = typeof init === 'function' ? (init as () => T)() : init
        const slots = hookSlots
        const set = (next: T | ((prev: T) => T)) => {
          stateSets++
          slots[idx] = typeof next === 'function' ? (next as (prev: T) => T)(slots[idx] as T) : next
        }
        return [slots[idx] as T, set] as const
      },
      useEffect: (fn: () => void) => {
        if (deferredEffects) deferredEffects.push(fn)
        else if (runEffects) fn()
      },
      useLayoutEffect: () => undefined,
      useMemo: <T,>(fn: () => T) => fn(),
      useCallback: <T,>(fn: T) => fn,
      useRef: <T,>(current: T) => ({ current }),
      useId: () => 'test-id',
      memo: <T,>(fn: T) => fn,
    }
    const jsxRuntime = { Fragment: FRAGMENT, jsx, jsxs: jsx, jsxDEV: jsx }
    const passthrough = (tag: string) => (props: Record<string, unknown>) => makeElement(tag, props)
    const triggerPopover = Object.assign(passthrough('div'), { Action: passthrough('div') })
    const assistantUiMock = {
      ActionBarPrimitive: { Root: passthrough('div'), Copy: passthrough('button') },
      AssistantRuntimeProvider: ({ children }: { children?: Renderable }) => children ?? null,
      ComposerPrimitive: {
        Root: passthrough('form'),
        Input: passthrough('textarea'),
        Send: passthrough('button'),
        Attachments: passthrough('div'),
        AddAttachment: passthrough('button'),
        TriggerPopoverRoot: passthrough('div'),
        TriggerPopover: triggerPopover,
        TriggerPopoverItems: passthrough('div'),
        TriggerPopoverItem: passthrough('button'),
      },
      MessagePrimitive: { Root: passthrough('article') },
      ThreadPrimitive: { Root: passthrough('div'), Viewport: passthrough('div'), Messages: passthrough('div') },
      useAui: () => ({
        composer: () => ({
          setText: (text: string) => {
            composerText = text
            setTextCalls.push(text)
          },
          getState: () => ({ text: composerText }),
          send: () => {
            const text = composerText
            sendCalls.push(text)
            if (lastOnNew) {
              composerText = ''
              void lastOnNew({ content: [{ type: 'text', text }], attachments: [] })
            }
          },
        }),
      }),
      useAuiState: (sel: (s: { message: Record<string, unknown>; composer: { text: string; attachments: unknown[] } }) => unknown) =>
        sel({ message: { isCopied: false, ...auiMessage }, composer: { text: composerText, attachments: [] } }),
      useExternalStoreRuntime: (opts: { messages?: unknown[]; onNew?: (m: { content: { type: string; text?: string }[]; attachments?: unknown[] }) => Promise<void> }) => {
        lastOnNew = opts.onNew
        lastMessages = (opts.messages ?? []) as typeof lastMessages
        return {}
      },
      useThreadViewportStore: () => ({ getState: () => ({ scrollToBottom: () => undefined }) }),
    }
    const markdownMock = {
      default: ({ children }: { children?: Renderable }) => makeElement('div', { className: 'md-content', children }),
    }
    const bridgeMock = {
      ask: async (msg: Record<string, unknown>) => {
        askCalls.push(msg)
        return askReply(msg)
      },
      tell: (msg: Record<string, unknown>) => {
        tellCalls.push(msg)
      },
      onMessage: (fn: (m: Record<string, unknown>) => void) => {
        toWebview = fn
        return () => undefined
      },
      getDraft: () => storedDraft,
      setDraft: (text: string) => {
        setDraftCalls.push(text)
        storedDraft = text
      },
      getSelectedTask: () => null,
      setSelectedTask: () => undefined,
      getTimelineOpen: () => null,
      setTimelineOpen: () => undefined,
      getWebviewState: () => ({}),
      patchWebviewState: () => ({}),
      surface: 'panel' as const,
      webBoard: false,
      boundTo: () => boundFolder,
      boundClient: () => boundApp,
    }
    const uiMock = {
      Badge: passthrough('span'),
      Button: passthrough('button'),
      Collapsible: passthrough('section'),
      ProgressRing: passthrough('span'),
      TabHeader: passthrough('button'),
      TabPanel: passthrough('div'),
      Tabs: passthrough('div'),
      Textarea: passthrough('textarea'),
      Textfield: passthrough('input'),
      ToolbarButton: passthrough('button'),
      Checkbox: passthrough('input'),
      Option: passthrough('option'),
      SingleSelect: passthrough('select'),
      markCodicons: () => undefined,
      focusMe: () => undefined,
      valueOf: (e: { target: { value?: string } | null }) => e.target?.value ?? '',
    }
    mockPackage('react', () => reactMock)
    mockPackage('react/jsx-runtime', () => jsxRuntime)
    mockPackage('react/jsx-dev-runtime', () => jsxRuntime)
    mockPackage('@assistant-ui/react', () => assistantUiMock)
    mockPackage('react-markdown', () => markdownMock)
    mockPackage('remark-gfm', () => ({ default: () => undefined }))
    mock.module(resolve(root, 'src/hosts/vscode/extension/webview/bridge.ts'), () => bridgeMock)
    mock.module(resolve(root, 'src/hosts/vscode/extension/webview/ui.ts'), () => uiMock)
    const chatPath = resolve(root, 'src/hosts/vscode/extension/webview/chat.tsx')
    return (await import(chatPath)) as ChatExports
  })()
  return loadedChat
}

type DockExports = {
  QuestionDock: (props: { asks: readonly PanelChatAsk[]; pick: { key?: string; index: number }; onPick: (p: { key?: string; index: number }) => void; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
}
/** T-1954: the question dock, with loadChat's React mocks in place */
async function loadDock(): Promise<DockExports> {
  await loadChat()
  return (await import(resolve(root, 'src/hosts/vscode/extension/webview/question-dock.tsx'))) as DockExports
}

/** What the tests use of the Chat page (now.tsx) and the Board page (board-page.tsx). */
type PageExports = {
  Now: (props: Parameters<typeof import('../extension/webview/now').Now>[0]) => Renderable
  Board:(props: { view: PanelView; steps: Record<string, PanelStep[]>; focus: { id: string } | null; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
  TaskRow: (props: { task: PanelTask; focus: { id: string } | null; onOpen: (id: string) => void }) => Renderable
  TaskBody: (props: { task: PanelTask; tasks?: readonly PanelTask[]; lane?: PanelLane; news?: readonly PanelNews[]; steps: Record<string, PanelStep[]>; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
  NeedItem: (props: { need: PanelNeed; task?: PanelTask; first?: boolean; focus?: { id: string } | null; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
  NeedBody: (props: { need: PanelNeed; task?: PanelTask; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
  LaneRow: (props: { lane: PanelLane; step?: PanelStep; task?: PanelTask; stages?: PanelView['stages']; columns?: readonly PanelStation[]; focus?: { id: string; seq?: number; back?: boolean } | null; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable
  matchesTaskFilter: (t: PanelTask, filter: string) => boolean
}

type SidebarExports = {
  Needs: (props: { view: PanelView }) => Renderable
  Running: (props: { view: PanelView }) => Renderable
}

let loadedViews: Promise<{ chat: ChatExports; pages: PageExports; sidebar: SidebarExports }> | undefined
function loadViews() {
  if (loadedViews) return loadedViews
  loadedViews = (async () => {
    const chat = await loadChat()
    const now = await import(resolve(root, 'src/hosts/vscode/extension/webview/now.tsx'))
    const needs = await import(resolve(root, 'src/hosts/vscode/extension/webview/now-needs.tsx'))
    const lanes = await import(resolve(root, 'src/hosts/vscode/extension/webview/now-lanes.tsx'))
    const board = await import(resolve(root, 'src/hosts/vscode/extension/webview/board-page.tsx'))
    const pages = { ...now, ...needs, ...lanes, ...board } as PageExports
    const sidebar = (await import(resolve(root, 'src/hosts/vscode/extension/webview/sidebar.tsx'))) as SidebarExports
    return { chat, pages, sidebar }
  })()
  return loadedViews
}

function loadTimeline(): Promise<TimelineExports> {
  if (loadedTimeline) return loadedTimeline
  loadedTimeline = (async () => {
    await loadChat()
    return (await import(resolve(root, 'src/hosts/vscode/extension/webview/timeline.tsx'))) as TimelineExports
  })()
  return loadedTimeline
}

/** The webview's CSS files with these names (styles.css holds the shared parts, each page has its own file), joined. */
async function webviewCss(...names: string[]): Promise<string> {
  const texts = await Promise.all(names.map(name => readFile(resolve(root, 'src/hosts/vscode/extension/webview', name), 'utf8')))
  return texts.join('\n')
}

/** Find any raw colour literals in CSS that are not inside a var(--vscode-..., <fallback>) fallback argument. */
function unThemedColourLiterals(css: string): string[] {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const colorRe = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/g
  const bad: string[] = []
  for (const m of noComments.matchAll(colorRe)) {
    const idx = m.index ?? 0
    // Walk backwards to find the nearest enclosing var(...) that has not yet closed before idx.
    let depth = 0
    let insideVsCodeVarFallback = false
    for (let i = idx - 1; i >= 0; i--) {
      const ch = noComments[i]
      if (ch === ')') depth++
      else if (ch === '(') {
        if (depth === 0) {
          const before = noComments.slice(Math.max(0, i - 3), i)
          if (before === 'var') {
            const inside = noComments.slice(i + 1, idx)
            if (/^\s*--vscode-[A-Za-z0-9-]+\s*,/.test(inside)) {
              insideVsCodeVarFallback = true
              break
            }
          }
        } else {
          depth--
        }
      }
    }
    if (!insideVsCodeVarFallback) bad.push(m[0])
  }
  return bad
}

describe('webview packages in a folder where npm ci never ran', () => {
  test('mockPackage puts the mock of a package that is not installed on its bare name, and a file in another folder that imports it loads the mock', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'symcc-chat-mock-'))
    try {
      const file = join(dir, 'uses-package.ts')
      await writeFile(file, "export { said } from 'symcc-test-package-never-installed'\n")
      mockPackage('symcc-test-package-never-installed', () => ({ said: 'from the mock' }), file)
      expect(((await import(file)) as { said: string }).said).toBe('from the mock')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('T-1811: /clear hides the board news from before it', () => {
  test('the stream leaves out news from before the clear and shows news after it; a later clear moves the moment on', async () => {
    const { streamMessages } = await loadChat()
    const atMs = Date.UTC(2026, 3, 10, 14, 5)
    const news = (key: string, task: string, at: number): PanelNews => ({ key, task, title: 'Fix the thing', tone: 'good', kind: 'merged', text: 'merged', atMs: at })
    const all = [news('a', 'T-1801', atMs - 60_000), news('b', 'T-1802', atMs + 60_000), news('c', 'T-1803', atMs + 120_000)]
    const chat: ChatItem[] = [{ key: 'o1', who: 'owner', text: 'after the clear', atMs: atMs + 30_000 }]
    const tasks = (clearedMs?: number) =>
      streamMessages(chat, all, [], false, [], atMs, clearedMs).flatMap(m => {
        const row = m.metadata!.custom as { kind: string; news?: PanelNews }
        return row.kind === 'news' ? [row.news!.task] : []
      })
    expect(tasks()).toEqual(['T-1801', 'T-1802', 'T-1803'])
    expect(tasks(atMs)).toEqual(['T-1802', 'T-1803'])
    expect(tasks(atMs + 90_000)).toEqual(['T-1803'])
  })
})

describe('T-2001: sending a picture never blanks the chat', () => {
  const draw = (OneMessage: () => Renderable, message: Record<string, unknown>) => {
    auiMessage = message
    try {
      return renderToHtml(OneMessage())
    } finally {
      auiMessage = {}
    }
  }

  test("assistant-ui's submission row (metadata { custom: {} }, owner role) draws a dim sending line, not a crash", async () => {
    const { OneMessage } = await loadChat()
    // Shaped like assistant-ui 0.3.38's real row: the message's own attachments are empty, the pictures are on `submission`.
    const one = draw(OneMessage, { role: 'user', content: [], attachments: [], submission: { attachments: [{ id: 'a' }] }, metadata: { custom: {} } })
    expect(one).toContain('data-sending="owner"')
    expect(one).toContain('You · sending picture…')
    const said = draw(OneMessage, { role: 'user', content: [{ type: 'text', text: 'look at this' }], attachments: [], submission: { attachments: [{ id: 'a' }, { id: 'b' }] }, metadata: { custom: {} } })
    expect(said).toContain('You · sending pictures… look at this')
  })

  test('a row with no symcc kind and no owner role draws nothing', async () => {
    const { OneMessage } = await loadChat()
    expect(draw(OneMessage, { role: 'assistant', content: [], metadata: { custom: {} } })).toBe('')
    expect(draw(OneMessage, { role: 'system', content: [] })).toBe('')
  })

  test("symcc's own owner row with pictures still draws its bubble and pictures", async () => {
    const { OneMessage, ChatLine } = await loadChat()
    const item: ChatItem = { key: 'o1', who: 'owner', text: 'see the picture', images: ['data:image/png;base64,AAAA'], atMs: Date.UTC(2026, 3, 10, 14, 5) }
    const html = draw(OneMessage, { role: 'user', content: [], metadata: { custom: { kind: 'chat', item } } })
    expect(html).toContain('data-role="owner"')
    expect(html).toContain('alt="Picture 1 you sent"')
    expect(html).not.toContain('data-sending')
    expect(renderToHtml(ChatLine({ c: item }))).toContain('alt="Picture 1 you sent"')
  })
})

describe("T-4: the lead's running turn in the stream", () => {
  test("shows only its own steps, never the turn before's, though every step and line has the same time; it shows while the lead is busy, a note in the turn (a retry) too, and goes with the turn's end", async () => {
    const { streamMessages, LiveTurn } = await loadChat()
    const atMs = Date.UTC(2026, 3, 10, 14, 5)
    const s = (more: Omit<PanelStep, 'atMs'>): PanelStep => ({ ...more, atMs }) as PanelStep
    const first = [s(TURN_START), s({ kind: 'tool', tool: 'read', callId: 'r1', status: 'completed', text: 'src/first.ts' }), s({ kind: 'text', text: 'Turn one answer.' })]
    let lead: PanelStep[] = []
    for (const x of [...first, s(TURN_START), s({ kind: 'text', text: 'Checking the tests.' }), s({ kind: 'tool', tool: 'shell', callId: 'c2', status: 'running', text: 'npm test' })]) lead = addStep(lead, x)
    const chat: ChatItem[] = [
      { key: 'o1', who: 'owner', text: 'first', atMs },
      { key: 'l1', who: 'lead', text: 'Turn one answer.', atMs, steps: turnSteps(first) },
      { key: 'o2', who: 'owner', text: 'second', atMs },
      { key: 'n1', who: 'note', text: "The agent service cut the lead's turn off (HTTP 504).", atMs },
    ]
    const rows = (busy: boolean) => streamMessages(chat, [], [], busy, turnSteps(lead), atMs).map(m => m.metadata!.custom as { kind: string; steps?: PanelStep[] })

    const live = rows(true).filter(r => r.kind === 'live')
    expect(live.length).toBe(1)
    expect(rows(true).at(-1)!.kind).toBe('live')
    expect(live[0]!.steps!.map(x => x.text)).toEqual(['Checking the tests.', 'npm test'])
    const html = renderToHtml(LiveTurn({ steps: live[0]!.steps! }))
    expect(html).toContain('npm test')
    expect(html).not.toContain('Turn one answer.')
    expect(html).not.toContain('src/first.ts')
    expect(rows(false).some(r => r.kind === 'live')).toBe(false)
  })
})

describe('extension chat visual distinction', () => {
  test('renders distinct speaker headers, avatars, roles and classes for owner, lead, live, note, error, and board news', async () => {
    const { ChatLine, LiveTurn, NewsLine } = await loadChat()
    const atMs = Date.UTC(2026, 3, 10, 14, 5)

    const ownerHtml = renderToHtml(ChatLine({ c: { key: 'c1', who: 'owner', text: 'Ship T-42 today', sent: 'steered', atMs } }))
    expect(ownerHtml).toContain('class="msg owner"')
    expect(ownerHtml).toContain('data-role="owner"')
    expect(ownerHtml).toContain('class="bubble"')
    expect(ownerHtml).toContain('class="msg-head"')
    expect(ownerHtml).toContain('class="msg-avatar"')
    expect(ownerHtml).toContain('codicon-account')
    expect(ownerHtml).toContain('<span class="msg-who">You</span>')
    expect(ownerHtml).toContain('class="msg-body"')
    expect(ownerHtml).toContain("Went into the lead&#39;s running turn".replace('&#39;', "'"))

    const leadHtml = renderToHtml(ChatLine({ c: { key: 'c2', who: 'lead', text: 'Done with T-42.', model: 'Composer 2.5', atMs } }))
    expect(leadHtml).toContain('class="msg lead"')
    expect(leadHtml).toContain('data-role="lead"')
    expect(leadHtml).not.toContain('class="bubble"')
    expect(leadHtml).toContain('class="msg-head"')
    expect(leadHtml).toContain('class="msg-avatar"')
    expect(leadHtml).toMatch(/class="msg-avatar"[^>]*><span class="codicon codicon-robot"/)
    expect(leadHtml).not.toContain('class="mark"')
    expect(leadHtml).toContain('<span class="msg-who">Lead</span>')
    expect(leadHtml).toContain('<span class="msg-meta">Composer 2.5</span>')
    expect(leadHtml).toContain('class="msg-body"')

    const liveHtml = renderToHtml(LiveTurn({ steps: [{ atMs, kind: 'tool', tool: 'read', callId: 'r1', status: 'running', text: 'src/a.ts' }] }))
    expect(liveHtml).toContain('class="msg lead live"')
    expect(liveHtml).toContain('data-role="lead"')
    expect(liveHtml).toContain('class="msg-head"')
    expect(liveHtml).toContain('<span class="msg-who">Lead</span>')
    expect(liveHtml).toContain('<span class="msg-meta">working</span>')
    expect(liveHtml).toMatch(/class="msg-avatar"[^>]*><span class="codicon codicon-robot"/)
    expect(liveHtml).not.toContain('class="mark"')
    expect(liveHtml).toContain('class="msg-body"')

    const noteHtml = renderToHtml(ChatLine({ c: { key: 'c3', who: 'note', text: 'Running (1)', atMs } }))
    expect(noteHtml).toContain('class="msg note"')
    expect(noteHtml).toContain('data-role="note"')
    expect(noteHtml).not.toContain('role="alert"')
    expect(noteHtml).toContain('class="note-head"')
    expect(noteHtml).toContain('codicon-info')
    expect(noteHtml).toContain('<span class="note-who">Board</span>')
    expect(noteHtml).toContain('class="note-body"')

    const errorHtml = renderToHtml(ChatLine({ c: { key: 'c4', who: 'error', text: 'Runner offline', atMs } }))
    expect(errorHtml).toContain('class="msg error"')
    expect(errorHtml).toContain('data-role="error"')
    expect(errorHtml).toContain('role="alert"')
    expect(errorHtml).toContain('class="note-head"')
    expect(errorHtml).toContain('codicon-error')
    expect(errorHtml).toContain('<span class="note-who">Error</span>')
    expect(errorHtml).toContain('Runner offline')

    const newsHtml = renderToHtml(
      NewsLine({
        n: { key: 'n1', task: 'T-42', title: 'CSV export', tone: 'good', kind: 'merged', text: 'merged', atMs },
        lane: { id: 'T-42', title: 'CSV export', kind: '', stations: ['work', 'done'], at: 1, skipped: [], sinceMs: atMs, tryNo: 1, tries: 3, agent: false, tokens: 12_000 },
      }),
    )
    expect(newsHtml).toContain('class="news good"')
    expect(newsHtml).toContain('data-role="board"')
    expect(newsHtml).toContain('codicon-git-merge')
    expect(newsHtml).toContain('T-42')
    expect(newsHtml).toContain('first try')
  })

  test('styles.css and the pages\' CSS files use only --vscode-* theme tokens; the chat separates owner, lead, note/error, and board news visually', async () => {
    const css = await webviewCss('styles.css', 'now.css', 'chat.css', 'board.css', 'timeline.css', 'scouts.css', 'worktrees.css', 'sidebar.css', 'deps.css', 'session.css')
    expect(unThemedColourLiterals(css)).toEqual([])

    // Owner bubble uses reliable theme-backed tint + focus accent + HC contrast border rather than faint requestBackground alone
    expect(css).toMatch(/--chat-owner-bg:\s*var\(--vscode-chat-requestBubbleBackground,\s*color-mix\(in srgb,\s*var\(--vscode-editor-selectionBackground,/)
    expect(css).toMatch(/--chat-owner-border:\s*var\(--vscode-contrastBorder,/)
    expect(css).toMatch(/--chat-avatar-bg:\s*var\(--vscode-chat-avatarBackground,/)
    expect(css).toMatch(/--chat-avatar-fg:\s*var\(--vscode-chat-avatarForeground,/)

    expect(css).toMatch(/\.bubble\s*\{[^}]*background:\s*var\(--chat-owner-bg\);[^}]*border:\s*1px solid var\(--chat-owner-border\);[^}]*border-left:\s*3px solid var\(--focus\);/s)
    expect(css).toMatch(/\.msg\.owner \.msg-avatar\s*\{[^}]*background:\s*var\(--vscode-button-background,/s)
    expect(css).toMatch(/\.msg\.lead \.msg-avatar\s*\{[^}]*background:\s*var\(--chat-avatar-bg\);/s)
    expect(css).toMatch(/\.note-line\s*\{[^}]*background:\s*var\(--side\);[^}]*border-left:\s*1px dashed var\(--vscode-contrastBorder,\s*var\(--dim\)\);/s)
    expect(css).toMatch(/\.msg\.error \.note-line\s*\{[^}]*border-left-color:\s*var\(--bad\);/s)
    expect(css).toMatch(/\.news\s*\{[^}]*background:\s*var\(--side\);[^}]*border-left:\s*1px dashed var\(--vscode-contrastBorder,\s*var\(--line\)\);/s)
  })

  test('preview fixture shows all message kinds and editor bundle is in sync', async () => {
    const [fake, builtCss, builtJs] = await Promise.all([
      readFile(resolve(root, 'src/hosts/vscode/extension/preview/fake.ts'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.css'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.js'), 'utf8'),
    ])
    for (const who of ["who: 'owner'", "who: 'lead'", "who: 'note'", "who: 'error'"]) expect(fake).toContain(who)
    expect(fake).toContain("sent: 'steered'")
    expect(fake).toContain("tone: 'good'")
    expect(fake).toContain("tone: 'bad'")

    expect(builtCss).toContain('--chat-owner-bg')
    expect(builtCss).toContain('.msg-avatar')
    expect(builtCss).toContain('.note-who')
    expect(builtCss).toContain('.stage-stepper')
    expect(builtCss).toContain('.vtimeline')
    expect(builtJs).toContain('data-role')
    expect(builtJs).toContain('msg-avatar')
    expect(builtJs).toContain('note-who')
    // T-1753 dropped the Now pane's inline task timeline, so 'Task timeline' is no longer in the bundle; the board's timeline is
    expect(builtJs).toContain('vtimeline')
    expect(fake).toContain('getState')
    expect(fake).toContain('setState')
  })
})

/** T-2167: what the Scouts page's scout settings read from App (view, editor, lead): an empty board, no SDKs listed */
const scoutBoard = {
  view: { on: true, needs: [], lanes: [], tasks: [], scouts: [], counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 }, news: [] },
  editor: null,
  lead: { settings: { mode: 'agent' }, models: [], modelsByAgent: {}, slash: [], agents: { list: [], current: '' } },
} as never

function findVNode(node: Renderable, match: (v: VNode) => boolean): VNode | undefined {
  if (node == null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findVNode(child, match)
      if (found) return found
    }
    return undefined
  }
  if (!('type' in node)) return undefined
  if (match(node)) return node
  if (typeof node.type === 'function') return findVNode((node.type as (p: Record<string, unknown>) => Renderable)(node.props), match)
  return findVNode(node.props.children as Renderable, match)
}

describe('T-1932: the Chat tab has no Tasks strip above the chat', () => {
  test('a running task shows in the agents strip above the prompt, and no "Active task progress" strip is drawn', async () => {
    const { pages } = await loadViews()
    const originalMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    })
    const lane: PanelLane = { id: 'T-7', title: 'Title of T-7', kind: 'feature', stations: ['work', 'check', 'queue', 'tests', 'done'], at: 0, skipped: [], sinceMs: Date.now() - 60_000, tryNo: 1, tries: 3, agent: true, running: 'work' }
    const view: PanelView = {
      on: true, project: 'project', branch: 'branch', mode: 'review', modes: [], maxParallel: 1,
      needs: [], lanes: [lane], band: [{ id: 'T-7', title: 'Title of T-7', kind: 'run', icon: '▶', state: '', sinceMs: Date.now() - 60_000, tail: '' }], next: [], tasks: [sampleTask('T-7', 'doing', 'running', { title: 'Title of T-7' })], news: [], scouts: [],
      counts: { needs: 0, running: 1, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'idle', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      dir: '', nowMs: Date.now(),
    }
    try {
      const html = renderToHtml(pages.Now({
        view, chat: [], busy: false, steps: {},
        lead: { settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: '' } },
        ready: true, focus: null, draft: '', onDraftChange: () => undefined,
        onSelectTask: () => undefined, timelineOpen: null, onTimelineOpenChange: () => undefined,
        onSay: () => undefined, onTask: () => undefined,
      }))
      expect(html).not.toContain('Active task progress')
      expect(html).not.toContain('task-strip')
      expect(html).toContain('aria-label="Active tasks"')
      expect(html).toMatch(/class="agents-strip"[^]*data-task="T-7"/)
    } finally {
      if (originalMatchMedia) Object.defineProperty(globalThis, 'matchMedia', originalMatchMedia)
      else Reflect.deleteProperty(globalThis, 'matchMedia')
    }
  })

  test('the agents strip has a thin full-width line above it, in the theme border colour', async () => {
    const css = await webviewCss('chat.css')
    const rule = /\n\.agents-strip \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toContain('border-top: 1px solid var(--vscode-contrastBorder, var(--line))')
    expect(rule).not.toContain('max-width')
  })
})

describe("T-1951: the agents strip starts each task row with core's stage icon", () => {
  const nowMs = Date.now()
  const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString()
  const base = { details: '', files: [], note: '', priority: 0, after: [], timeline: [], branch: null, created_at: iso(60), updated_at: iso(1), attempts: 1 }
  const handedBack = (step: string) => ({ runs: [{ started: iso(20), agents: [{ kind: 'worker', started: iso(20), ended: iso(10) }, ...(step === 'checker' ? [{ id: 'checker-2', kind: 'checker', started: iso(5) }] : [])] }], live: { checking: { step, at: iso(0) } } })
  const tasks = [
    { ...base, id: 'T-1', title: 'Works', status: 'doing', runs: [{ started: iso(10), agents: [{ kind: 'worker', started: iso(10) }] }] },
    { ...base, id: 'T-2', title: 'Checked', status: 'doing', ...handedBack('checker') },
    { ...base, id: 'T-3', title: 'Tested', status: 'doing', ...handedBack('testing') },
  ]
  const panel = () => panelView({ ...emptyBoard(), checker: true, max_parallel: 3, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })

  test("view.ts sends each running lane core's band icon with its stage word", () => {
    const lanes = panel().lanes
    expect(['T-1', 'T-2', 'T-3'].map(id => { const l = lanes.find(x => x.id === id); return [id, l?.icon, l?.running] })).toEqual([
      ['T-1', '▶', 'work'],
      ['T-2', '⌕', 'check'],
      ['T-3', '⊛', 'tests'],
    ])
  })

  test('T-2010: a worker row reads "▶ T-n <time> …", a checker row "⌕", a tests row "⊛", as Claude Code\'s band (the icon says the stage)', async () => {
    const { pages } = await loadViews()
    const originalMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    })
    try {
      const html = renderToHtml(pages.Now({
        view: panel(), chat: [], busy: false, steps: {},
        lead: { settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: '' } },
        ready: true, focus: null, draft: '', onDraftChange: () => undefined,
        onSelectTask: () => undefined, timelineOpen: null, onTimelineOpenChange: () => undefined,
        onSay: () => undefined, onTask: () => undefined,
      }))
      const strip = html.slice(html.indexOf('aria-label="Active tasks"'))
      const row = (id: string) => strip.split('<li ').find(p => p.includes(`data-task="${id}"`))?.split('</li>')[0] ?? ''
      const text = (id: string) => row(id).replace(/^[^>]*>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      expect(html).toContain('aria-label="Active tasks"')
      expect(strip).not.toContain('codicon-loading')
      expect(text('T-1')).toMatch(/^▶ T-1 \d[\dhms ]*s Works\b/)
      expect(text('T-2')).toMatch(/^⌕ T-2 \d[\dhms ]*s Checked\b/)
      expect(text('T-3')).toMatch(/^⊛ T-3 \d[\dhms ]*s Tested\b/)
      expect(row('T-1')).toMatch(/class="agent-icon"[^>]*>▶<[^]*class="task-ref[^]*class="agent-stage">[^<]+<[^]*class="agent-title"/)
    } finally {
      if (originalMatchMedia) Object.defineProperty(globalThis, 'matchMedia', originalMatchMedia)
      else Reflect.deleteProperty(globalThis, 'matchMedia')
    }
  })
})

describe('Now work pane resizing', () => {
  test('drags and keyboard-resizes the work pane, but omits the divider when stacked', async () => {
    const { pages } = await loadViews()
    const originalMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
    const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
    const originalDeferredEffects = deferredEffects
    let onResize: (() => void) | undefined
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        constructor(callback: () => void) { onResize = callback }
        observe() {}
        disconnect() {}
      },
    })
    const view: PanelView = {
      on: true, project: 'project', branch: 'branch', mode: 'review', modes: [], maxParallel: 1,
      needs: [], lanes: [], next: [], tasks: [], news: [], scouts: [],
      counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'idle', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      dir: '', nowMs: 0,
    }
    const props: Parameters<typeof pages.Now>[0] = {
      view, chat: [], busy: false, steps: {},
      lead: { settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: '' } },
      ready: true, focus: null, draft: '', onDraftChange: () => undefined,
      onSelectTask: () => undefined, timelineOpen: null, onTimelineOpenChange: () => undefined,
      onSay: () => undefined, onTask: () => undefined,
    }
    const makeTree = (stacked: boolean) => {
      Object.defineProperty(globalThis, 'matchMedia', {
        configurable: true,
        value: () => ({ matches: stacked, addEventListener: () => undefined, removeEventListener: () => undefined }),
      })
      hookSlots = []
      hookIndex = 0
      return pages.Now(props) as VNode
    }

    try {
      deferredEffects = []
      const tree = makeTree(false)
      const children = tree.props.children as Renderable[]
      const divider = children.find(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-divider') as VNode
      expect(divider).toBeDefined()
      expect(divider.props.role).toBe('separator')
      expect(divider.props['aria-orientation']).toBe('vertical')
      expect(divider.props.tabIndex).toBe(0)

      let rootWidth = 1000
      const rootRef = tree.props.ref as { current: unknown }
      rootRef.current = { getBoundingClientRect: () => ({ width: rootWidth, right: rootWidth }) }
      const aside = children.find(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-views') as VNode
      // T-1909: the right pane is called Now: its label and its resize handle
      expect(aside.props['aria-label']).toBe('Now')
      // T-1931: no "Now" title is drawn above the views; the pane holds WorkViews and (T-2035) the legend under them
      const asideKids = ([] as Renderable[]).concat(aside.props.children as Renderable).filter(node => typeof node === 'object' && node !== null)
      expect(asideKids.length).toBe(2)
      expect(((asideKids[0] as VNode).type as { name?: string }).name).toBe('WorkViews')
      expect((asideKids[1] as VNode).props.className).toBe('dim now-legend')
      expect(asideKids.some(node => !Array.isArray(node) && ((node as VNode).type === 'h2' || (node as VNode).props.className === 'now-title'))).toBe(false)
      expect(divider.props['aria-label']).toBe('Resize Now pane')
      const lead = children.find(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-chat') as VNode
      expect(lead.props['aria-label']).toBe('The lead')
      ;(aside.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 310 }) }
      for (const effect of deferredEffects) effect()
      deferredEffects = null
      // Before any drag the CSS default clamp(280px, 31%, 380px) stays in charge: no width is saved or set inline.
      expect(tree.props.style).toBeUndefined()
      expect(hookSlots?.[1]).toBe(null)
      onResize?.()
      expect(hookSlots?.[1]).toBe(null)

      let capturedPointer: number | undefined
      const keyEvent = { key: 'ArrowLeft', preventDefault: () => undefined }
      ;(divider.props.onKeyDown as (event: typeof keyEvent) => void)(keyEvent)
      expect(hookSlots?.[1]).toBe(326)

      ;(divider.props.onPointerDown as (event: Record<string, unknown>) => void)({
        button: 0, pointerId: 7, preventDefault: () => undefined,
        currentTarget: { setPointerCapture: (id: number) => { capturedPointer = id } },
      })
      expect(capturedPointer).toBe(7)
      ;(divider.props.onPointerMove as (event: Record<string, unknown>) => void)({ pointerId: 7, clientX: 650 })
      expect(hookSlots?.[1]).toBe(346)
      ;(divider.props.onPointerMove as (event: Record<string, unknown>) => void)({ pointerId: 7, clientX: 999 })
      expect(hookSlots?.[1]).toBe(280)
      ;(divider.props.onPointerMove as (event: Record<string, unknown>) => void)({ pointerId: 7, clientX: 0 })
      expect(hookSlots?.[1]).toBe(672)
      // A narrower panel caps the shown width but keeps the chosen one, so widening again gives it back.
      rootWidth = 721
      onResize?.()
      expect(hookSlots?.[1]).toBe(672)
      expect(hookSlots?.[3]).toBe(721)
      rootWidth = 1000
      onResize?.()
      expect(hookSlots?.[1]).toBe(672)
      expect(hookSlots?.[3]).toBe(1000)
      // The keys start from the shown (capped) width: 721 - 320 - 8 = 393, one step narrower is 377.
      rootWidth = 721
      hookIndex = 0
      const again = pages.Now(props) as VNode
      expect((again.props.style as Record<string, string>)['--now-views-width']).toBe('672px')
      const againChildren = again.props.children as Renderable[]
      ;(again.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: rootWidth, right: rootWidth }) }
      const againDivider = againChildren.find(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-divider') as VNode
      ;(againDivider.props.onKeyDown as (event: typeof keyEvent) => void)({ key: 'ArrowRight', preventDefault: () => undefined })
      expect(hookSlots?.[1]).toBe(377)

      const stackedTree = makeTree(true)
      const stackedChildren = stackedTree.props.children as Renderable[]
      expect(stackedChildren.some(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-divider')).toBe(false)

      const css = await webviewCss('now.css')
      expect(css).toContain('minmax(280px, min(var(--now-views-width, clamp(280px, 31%, 380px)), calc(100% - 328px)))')
      expect(css).toContain('@media (max-width: 720px) {')
      expect(css).toContain('.now {\n    grid-template-columns: minmax(0, 1fr);\n    grid-template-rows: auto minmax(0, 1fr);\n  }')
      expect(css).toContain('.now-divider {\n    display: none;\n  }')
    } finally {
      hookSlots = null
      deferredEffects = originalDeferredEffects
      if (originalMatchMedia) Object.defineProperty(globalThis, 'matchMedia', originalMatchMedia)
      else Reflect.deleteProperty(globalThis, 'matchMedia')
      if (originalResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
      else Reflect.deleteProperty(globalThis, 'ResizeObserver')
    }
  })

  test('T-2034: the width the Now pane is resized to is kept when Now unmounts and mounts again (a tab switch)', async () => {
    const { pages } = await loadViews()
    const originalMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
    const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class { observe() {} disconnect() {} },
    })
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    })
    let persisted: unknown
    const store = createWebviewStateStore({ getState: () => persisted, setState: next => { persisted = next } })
    const view: PanelView = {
      on: true, project: 'project', branch: 'branch', mode: 'review', modes: [], maxParallel: 1,
      needs: [], lanes: [], next: [], tasks: [], news: [], scouts: [],
      counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'idle', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      dir: '', nowMs: 0,
    }
    // built the way App builds it: the width read from the webview state, a change written back to it
    const props = (): Parameters<typeof pages.Now>[0] => ({
      view, chat: [], busy: false, steps: {},
      lead: { settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: '' } },
      ready: true, focus: null, draft: '', onDraftChange: () => undefined,
      onSelectTask: () => undefined, timelineOpen: null, onTimelineOpenChange: () => undefined,
      onSay: () => undefined, onTask: () => undefined,
      nowWidth: store.get().nowWidth ?? null,
      onNowWidthChange: width => { store.patch({ nowWidth: width }) },
    })
    const mount = () => {
      hookSlots = []
      hookIndex = 0
      const tree = pages.Now(props()) as VNode
      ;(tree.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 1000, right: 1000 }) }
      return tree
    }
    const divider = (tree: VNode) => (tree.props.children as Renderable[]).find(node => typeof node === 'object' && node !== null && !Array.isArray(node) && node.props.className === 'now-divider') as VNode
    try {
      const first = mount()
      expect(first.props.style).toBeUndefined()
      const drag = divider(first)
      ;(drag.props.onPointerDown as (event: Record<string, unknown>) => void)({
        button: 0, pointerId: 3, preventDefault: () => undefined, currentTarget: { setPointerCapture: () => undefined },
      })
      ;(drag.props.onPointerMove as (event: Record<string, unknown>) => void)({ pointerId: 3, clientX: 550 })
      expect(store.getNowWidth()).toBe(446)
      // switching tabs unmounts Now; coming back mounts it afresh (new hook slots)
      const back = mount()
      expect((back.props.style as Record<string, string>)['--now-views-width']).toBe('446px')
      // the arrow keys save too
      ;(divider(back).props.onKeyDown as (event: Record<string, unknown>) => void)({ key: 'ArrowLeft', preventDefault: () => undefined })
      expect(store.getNowWidth()).toBe(462)
      // and a recreated webview (a new store on the same host state) still has it
      const again = createWebviewStateStore({ getState: () => persisted })
      expect(again.getNowWidth()).toBe(462)
      expect((mount().props.style as Record<string, string>)['--now-views-width']).toBe('462px')
    } finally {
      hookSlots = null
      if (originalMatchMedia) Object.defineProperty(globalThis, 'matchMedia', originalMatchMedia)
      else Reflect.deleteProperty(globalThis, 'matchMedia')
      if (originalResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
      else Reflect.deleteProperty(globalThis, 'ResizeObserver')
    }
  })
})

describe('T-2043: on a phone Chat and Now are two pages: Now shows the chat only or the Now views only', () => {
  const need = (id: string): PanelNeed => ({ id, kind: 'review', title: `Review ${id}` }) as PanelNeed
  const phoneView = (needs: PanelNeed[], running: number, next: number): PanelView => ({
    on: true, project: 'project', branch: 'branch', mode: 'review', modes: [], maxParallel: 1,
    needs, lanes: [], next: [], tasks: [], news: [], scouts: [],
    counts: { needs: needs.length, running, next, doneToday: 0, backlog: 0 },
    idle: { kind: 'done', text: 'idle', next: [], more: 0 },
    upNext: { tasks: [], more: 0 },
    orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
    dir: '', nowMs: 0,
  })
  const isNode = (n: unknown): n is VNode => typeof n === 'object' && n !== null && !Array.isArray(n)
  const kids = (n: VNode) => ([] as Renderable[]).concat(n.props.children as Renderable).flat(3).filter(isNode)
  const byClass = (n: VNode, cls: string) => kids(n).find(k => String(k.props.className ?? '').split(' ').includes(cls))
  const withMedia = async <T,>(phone: boolean, run: () => Promise<T> | T) => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: () => ({ matches: phone, addEventListener: () => undefined, removeEventListener: () => undefined }) })
    try {
      return await run()
    } finally {
      if (had) Object.defineProperty(globalThis, 'matchMedia', had)
      else Reflect.deleteProperty(globalThis, 'matchMedia')
    }
  }

  test('only chat: no Now views and no divider; only now: the views at full height and no chat; neither: both side by side', async () => {
    const { pages } = await loadViews()
    const tasks: string[] = []
    const props = (only?: 'chat' | 'now'): Parameters<typeof pages.Now>[0] => ({
      view: phoneView([need('T-1')], 1, 0), chat: [], busy: false, steps: {},
      lead: { settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: '' } },
      ready: true, focus: null, draft: '', onDraftChange: () => undefined,
      onSelectTask: () => undefined, timelineOpen: null, onTimelineOpenChange: () => undefined,
      onSay: () => undefined, onTask: id => void tasks.push(id),
      ...(only ? { only } : {}),
    })
    const hadDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { addEventListener: () => undefined, removeEventListener: () => undefined } })
    const render = (only?: 'chat' | 'now') => {
      hookSlots = []
      hookIndex = 0
      runEffects = true
      try {
        return pages.Now(props(only)) as VNode
      } finally {
        runEffects = false
      }
    }
    const workViews = (n: VNode) => findVNode(n, v => (v.type as { name?: string }).name === 'WorkViews')
    try {
      await withMedia(true, () => {
        const chat = render('chat')
        expect(byClass(chat, 'now-chat')).toBeDefined()
        expect(byClass(chat, 'now-views')).toBeUndefined()
        expect(byClass(chat, 'now-divider')).toBeUndefined()
        const now = render('now')
        expect(byClass(now, 'now-chat')).toBeUndefined()
        expect(byClass(now, 'now-divider')).toBeUndefined()
        const aside = byClass(now, 'now-views')!
        expect(aside.props.className).toBe('now-views')
        expect(aside.props['aria-label']).toBe('Now')
        expect(aside.props.id).toBeUndefined()
        // the page has the screen's full height: the views open as on a wide page, with the legend under them
        expect(workViews(aside)?.props.stacked).toBe(false)
        expect(kids(aside).length).toBe(2)
        ;(workViews(aside)!.props.onTask as (id: string) => void)('T-1')
        expect(tasks).toEqual(['T-1'])
      })
      await withMedia(false, () => {
        const tree = render()
        expect(byClass(tree, 'now-chat')).toBeDefined()
        expect(byClass(tree, 'now-divider')).toBeDefined()
        const aside = byClass(tree, 'now-views')!
        expect(kids(aside).length).toBe(2)
        expect(workViews(aside)?.props.stacked).toBe(false)
      })
    } finally {
      hookSlots = null
      if (hadDocument) Object.defineProperty(globalThis, 'document', hadDocument)
      else Reflect.deleteProperty(globalThis, 'document')
    }
  })
})

describe('extension chat input history navigation', () => {
  test('ownerHistory keeps only non-empty submitted owner messages in chronological order without consecutive duplicates', () => {
    const chat: ChatItem[] = [
      { key: '1', who: 'owner', text: 'First prompt', atMs: 1 },
      { key: '2', who: 'lead', text: 'Lead reply', atMs: 2 },
      { key: '3', who: 'note', text: 'Board note', atMs: 3 },
      { key: '4', who: 'error', text: 'Error note', atMs: 4 },
      { key: '5', who: 'owner', text: '   ', atMs: 5 },
      { key: '6', who: 'owner', text: 'Second prompt', atMs: 6 },
      { key: '7', who: 'owner', text: 'Second prompt', atMs: 7 },
      { key: '8', who: 'owner', text: 'First prompt', atMs: 8 },
    ]
    expect(ownerHistory(chat)).toEqual(['First prompt', 'Second prompt', 'First prompt'])
  })

  test('traverses history up/down from empty input and clamps at oldest and newest boundaries', () => {
    const history = ['first', 'second', 'third']

    // Empty history is a no-op
    expect(stepInputHistory(INITIAL_INPUT_HISTORY, [], { key: 'ArrowUp', value: '', selectionStart: 0, selectionEnd: 0 }).handled).toBe(false)
    expect(stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowDown', value: '', selectionStart: 0, selectionEnd: 0 }).handled).toBe(false)

    // Walk newest -> oldest
    const s1 = stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowUp', value: '', selectionStart: 0, selectionEnd: 0 })
    expect(s1).toMatchObject({ handled: true, text: 'third', caret: 5, state: { index: 2, draft: '', recalled: 'third' } })

    const s2 = stepInputHistory(s1.state, history, { key: 'ArrowUp', value: 'third', selectionStart: 5, selectionEnd: 5 })
    expect(s2).toMatchObject({ handled: true, text: 'second', caret: 6, state: { index: 1, draft: '', recalled: 'second' } })

    const s3 = stepInputHistory(s2.state, history, { key: 'ArrowUp', value: 'second', selectionStart: 6, selectionEnd: 6 })
    expect(s3).toMatchObject({ handled: true, text: 'first', caret: 5, state: { index: 0, draft: '', recalled: 'first' } })

    // Oldest boundary stays clamped at index 0 without replacing text
    const sOldest = stepInputHistory(s3.state, history, { key: 'ArrowUp', value: 'first', selectionStart: 5, selectionEnd: 5 })
    expect(sOldest).toEqual({ handled: true, state: { index: 0, draft: '', recalled: 'first' } })

    // Walk oldest -> newest -> empty draft
    const s4 = stepInputHistory(sOldest.state, history, { key: 'ArrowDown', value: 'first', selectionStart: 5, selectionEnd: 5 })
    expect(s4).toMatchObject({ handled: true, text: 'second', caret: 6, state: { index: 1, draft: '', recalled: 'second' } })

    const s5 = stepInputHistory(s4.state, history, { key: 'ArrowDown', value: 'second', selectionStart: 6, selectionEnd: 6 })
    expect(s5).toMatchObject({ handled: true, text: 'third', caret: 5, state: { index: 2, draft: '', recalled: 'third' } })

    const s6 = stepInputHistory(s5.state, history, { key: 'ArrowDown', value: 'third', selectionStart: 5, selectionEnd: 5 })
    expect(s6).toEqual({ handled: true, text: '', caret: 0, state: INITIAL_INPUT_HISTORY })

    // Newest boundary after restoring draft is inert
    const sAfter = stepInputHistory(s6.state, history, { key: 'ArrowDown', value: '', selectionStart: 0, selectionEnd: 0 })
    expect(sAfter).toEqual({ handled: false, state: INITIAL_INPUT_HISTORY })
  })

  test('preserves and restores an in-progress draft, and resets browsing if a recalled entry is edited', () => {
    const history = ['Add CSV export', 'Retry T-40']
    const draft = 'Work in progress'

    const s1 = stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowUp', value: draft, selectionStart: draft.length, selectionEnd: draft.length })
    expect(s1).toMatchObject({ handled: true, text: 'Retry T-40', state: { index: 1, draft, recalled: 'Retry T-40' } })

    const s2 = stepInputHistory(s1.state, history, { key: 'ArrowUp', value: 'Retry T-40', selectionStart: 10, selectionEnd: 10 })
    expect(s2).toMatchObject({ handled: true, text: 'Add CSV export', state: { index: 0, draft, recalled: 'Add CSV export' } })

    const s3 = stepInputHistory(s2.state, history, { key: 'ArrowDown', value: 'Add CSV export', selectionStart: 14, selectionEnd: 14 })
    expect(s3).toMatchObject({ handled: true, text: 'Retry T-40', state: { index: 1, draft, recalled: 'Retry T-40' } })

    const restored = stepInputHistory(s3.state, history, { key: 'ArrowDown', value: 'Retry T-40', selectionStart: 10, selectionEnd: 10 })
    expect(restored).toEqual({ handled: true, text: draft, caret: draft.length, state: INITIAL_INPUT_HISTORY })

    // Editing a recalled entry exits history mode so ArrowDown will not discard the edit
    const editedDown = stepInputHistory(s1.state, history, { key: 'ArrowDown', value: 'Retry T-40 now', selectionStart: 14, selectionEnd: 14 })
    expect(editedDown).toEqual({ handled: false, state: INITIAL_INPUT_HISTORY })
  })

  test('preserves normal multiline cursor movement and selection behavior', () => {
    const history = ['first', 'line one\nline two', 'third']

    // Multiline draft with caret on line 2: ArrowUp must move caret to line 1, not recall history
    const multilineDraft = 'draft line 1\ndraft line 2'
    const upOnLine2 = stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowUp', value: multilineDraft, selectionStart: 18, selectionEnd: 18 })
    expect(upOnLine2.handled).toBe(false)

    // Non-collapsed selection never hijacks ArrowUp/ArrowDown
    const withSelection = stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowUp', value: 'draft', selectionStart: 0, selectionEnd: 3 })
    expect(withSelection.handled).toBe(false)

    // Recalling a multiline entry via ArrowUp places caret at end of line 1
    const s1 = stepInputHistory(INITIAL_INPUT_HISTORY, history, { key: 'ArrowUp', value: '', selectionStart: 0, selectionEnd: 0 })
    const s2 = stepInputHistory(s1.state, history, { key: 'ArrowUp', value: 'third', selectionStart: 5, selectionEnd: 5 })
    expect(s2).toMatchObject({ handled: true, text: 'line one\nline two', caret: 8 })

    // On line 1 of the multiline entry, ArrowDown yields to normal multiline cursor movement
    const downOnLine1 = stepInputHistory(s2.state, history, { key: 'ArrowDown', value: 'line one\nline two', selectionStart: 8, selectionEnd: 8 })
    expect(downOnLine1.handled).toBe(false)

    // On line 1 of the multiline entry, ArrowUp continues stepping to older history
    const upOnLine1 = stepInputHistory(s2.state, history, { key: 'ArrowUp', value: 'line one\nline two', selectionStart: 8, selectionEnd: 8 })
    expect(upOnLine1).toMatchObject({ handled: true, text: 'first', caret: 5 })

    // Stepping back down into a multiline entry places caret on the last line
    const downToMulti = stepInputHistory(upOnLine1.state, history, { key: 'ArrowDown', value: 'first', selectionStart: 5, selectionEnd: 5 })
    expect(downToMulti).toMatchObject({ handled: true, text: 'line one\nline two', caret: 17 })

    // On line 2 of the multiline entry, ArrowUp yields to normal cursor movement, while ArrowDown steps forward
    const upFromLine2 = stepInputHistory(downToMulti.state, history, { key: 'ArrowUp', value: 'line one\nline two', selectionStart: 17, selectionEnd: 17 })
    expect(upFromLine2.handled).toBe(false)
    const downFromLine2 = stepInputHistory(downToMulti.state, history, { key: 'ArrowDown', value: 'line one\nline two', selectionStart: 17, selectionEnd: 17 })
    expect(downFromLine2).toMatchObject({ handled: true, text: 'third', caret: 5 })
  })

  test('Composer wires ArrowUp/ArrowDown to composer text, yields to slash popover/IME/modifiers, and resets on submit', async () => {
    const { Composer } = await loadChat()
    composerText = ''
    setTextCalls.length = 0
    const resetHistory = { current: null as (() => void) | null }
    const tree = Composer({
      ready: true,
      busy: false,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: ['older ask', 'latest ask'],
      queueNext: { current: false },
      resetHistory,
      onSay: () => undefined,
    })
    const inputNode = findVNode(tree, v => v.type === 'textarea' && v.props.id === 'composer')
    expect(inputNode).toBeDefined()
    const onKeyDown = inputNode!.props.onKeyDown as (e: Record<string, unknown>) => void

    let caret = 0
    let slashOpen = false
    const press = (key: string, opts: { value?: string; start?: number; end?: number; shiftKey?: boolean; isComposing?: boolean; ariaControls?: string } = {}) => {
      const val = opts.value ?? composerText
      const start = opts.start ?? caret
      const end = opts.end ?? start
      let prevented = false
      const textarea = {
        value: val,
        selectionStart: start,
        selectionEnd: end,
        setSelectionRange: (s: number) => {
          caret = s
        },
        closest: () => ({ querySelector: () => (slashOpen ? {} : null) }),
        getAttribute: (name: string) => (name === 'aria-controls' ? (opts.ariaControls ?? null) : null),
      }
      onKeyDown({
        key,
        defaultPrevented: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: opts.shiftKey ?? false,
        nativeEvent: { isComposing: opts.isComposing ?? false },
        currentTarget: textarea,
        preventDefault: () => {
          prevented = true
        },
      })
      return prevented
    }

    // Yield when slash popover is open, during IME composition, or with Shift held
    slashOpen = true
    expect(press('ArrowUp', { value: '/', start: 1 })).toBe(false)
    slashOpen = false
    expect(press('ArrowUp', { value: '/', start: 1, ariaControls: 'slash-menu' })).toBe(false)
    expect(press('ArrowUp', { value: '', start: 0, isComposing: true })).toBe(false)
    expect(press('ArrowUp', { value: '', start: 0, shiftKey: true })).toBe(false)
    expect(setTextCalls).toEqual([])

    // Recall latest -> older -> restore draft
    composerText = 'in progress'
    caret = composerText.length
    expect(press('ArrowUp')).toBe(true)
    expect(composerText).toBe('latest ask')
    expect(caret).toBe('latest ask'.length)

    expect(press('ArrowUp')).toBe(true)
    expect(composerText).toBe('older ask')

    expect(press('ArrowDown')).toBe(true)
    expect(composerText).toBe('latest ask')

    expect(press('ArrowDown')).toBe(true)
    expect(composerText).toBe('in progress')

    // Resetting history (as on submit) starts the next ArrowUp back at the newest entry
    expect(press('ArrowUp')).toBe(true)
    expect(press('ArrowUp')).toBe(true)
    expect(composerText).toBe('older ask')
    resetHistory.current?.()
    composerText = ''
    caret = 0
    expect(press('ArrowUp')).toBe(true)
    expect(composerText).toBe('latest ask')
  })
})

describe('extension chat draft persistence across tab switches and webview recreation', () => {
  test('webview state store persists draft and selectedTask across webview disposal/recreation and handles corrupt/throwing APIs', () => {
    let persisted: unknown = undefined
    const hostApi = {
      getState: <T,>() => persisted as T | undefined,
      setState: <T,>(next: T) => {
        persisted = next
        return next
      },
    }

    // First webview instance: type a draft, select a task, and collapse Task timeline before switching to Board
    const store1 = createWebviewStateStore(hostApi)
    expect(store1.getDraft()).toBe('')
    expect(store1.getSelectedTask()).toBeNull()
    expect(store1.getTimelineOpen()).toBeNull()
    store1.setDraft('Keep this draft while checking Board')
    store1.setSelectedTask('T-45')
    store1.setTimelineOpen(false)
    expect(store1.get()).toEqual({ draft: 'Keep this draft while checking Board', selectedTask: 'T-45', timelineOpen: false })

    // Second webview instance (webview disposed and recreated by VS Code): hydrates prior state
    const store2 = createWebviewStateStore(hostApi)
    expect(store2.getDraft()).toBe('Keep this draft while checking Board')
    expect(store2.getSelectedTask()).toBe('T-45')
    expect(store2.getTimelineOpen()).toBe(false)

    // Clearing draft on submit keeps selectedTask and timelineOpen intact
    store2.setDraft('')
    expect(store2.get()).toEqual({ draft: '', selectedTask: 'T-45', timelineOpen: false })

    // Malformed persisted payload normalizes safely
    expect(normalizeWebviewState(null)).toEqual({})
    expect(normalizeWebviewState({ draft: 123, selectedTask: '   ', timelineOpen: 'yes' })).toEqual({ selectedTask: null })
    expect(normalizeWebviewState({ draft: 'ok', selectedTask: 'T-7', timelineOpen: false })).toEqual({ draft: 'ok', selectedTask: 'T-7', timelineOpen: false })
    expect(normalizeWebviewState({ timelineOpen: true })).toEqual({ timelineOpen: true })
    expect(normalizeWebviewState({ timelineOpen: null })).toEqual({ timelineOpen: null })
    // T-2034: the Now pane's width keeps a number and drops a bad one
    expect(normalizeWebviewState({ nowWidth: 446 })).toEqual({ nowWidth: 446 })
    expect(normalizeWebviewState({ nowWidth: null })).toEqual({ nowWidth: null })
    expect(normalizeWebviewState({ draft: 'ok', nowWidth: '446px' })).toEqual({ draft: 'ok' })
    expect(normalizeWebviewState({ nowWidth: Number.NaN })).toEqual({})
    expect(normalizeWebviewState({ nowWidth: -5 })).toEqual({})
    expect(createWebviewStateStore({ getState: () => ({ nowWidth: 'wide' }) }).getNowWidth()).toBeNull()

    // Throwing host getState/setState never crashes and falls back to in-memory mirror
    const brokenStore = createWebviewStateStore({
      getState: () => {
        throw new Error('denied')
      },
      setState: () => {
        throw new Error('quota')
      },
    })
    brokenStore.setDraft('safe in memory')
    expect(brokenStore.getDraft()).toBe('safe in memory')
  })

  test('Composer hydrates a persisted draft on mount without clobbering it, syncs history navigation, clears on submit, and omits the keyboard hint footer', async () => {
    const { Composer, ChatLine } = await loadChat()
    const draftUpdates: string[] = []
    composerText = ''
    setTextCalls.length = 0
    const resetHistory = { current: null as (() => void) | null }

    // Simulate returning from Board tab (or webview recreation) with a saved draft while assistant-ui starts empty
    runEffects = true
    let tree: Renderable
    try {
      tree = Composer({
        ready: true,
        busy: false,
        settings: { mode: 'agent' },
        models: [],
        slash: [],
        agents: { list: [], current: 'cursor' },
        history: ['prior message'],
        draft: 'Unsent draft text',
        onDraftChange: text => draftUpdates.push(text),
        queueNext: { current: false },
        resetHistory,
        onSay: () => undefined,
      })
    } finally {
      runEffects = false
    }

    // Hydrated into assistant-ui composer text and never overwritten with ''
    expect(composerText).toBe('Unsent draft text')
    expect(setTextCalls).toEqual(['Unsent draft text'])
    expect(draftUpdates).toEqual([])

    // No keyboard instruction footer under the composer
    const composerHtml = renderToHtml(tree)
    expect(composerHtml).not.toContain('composer-hint')
    expect(composerHtml).not.toContain('Enter sends')
    expect(composerHtml).not.toContain('Shift+Enter')
    expect(composerHtml).not.toContain('prior messages')

    // ArrowUp recalls prior message and persists it; ArrowDown restores the unsent draft
    const inputNode = findVNode(tree, v => v.type === 'textarea' && v.props.id === 'composer')
    const onKeyDown = inputNode!.props.onKeyDown as (e: Record<string, unknown>) => void
    const triggerKey = (key: 'ArrowUp' | 'ArrowDown') =>
      onKeyDown({
        key,
        defaultPrevented: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        nativeEvent: { isComposing: false },
        currentTarget: {
          value: composerText,
          selectionStart: composerText.length,
          selectionEnd: composerText.length,
          setSelectionRange: () => undefined,
          closest: () => ({ querySelector: () => null }),
          getAttribute: () => null,
        },
        preventDefault: () => undefined,
      })

    triggerKey('ArrowUp')
    expect(composerText).toBe('prior message')
    expect(draftUpdates.at(-1)).toBe('prior message')

    triggerKey('ArrowDown')
    expect(composerText).toBe('Unsent draft text')
    expect(draftUpdates.at(-1)).toBe('Unsent draft text')

    // Submit reset clears the persisted draft
    resetHistory.current?.()
    expect(draftUpdates.at(-1)).toBe('')

    // Chat lines expose data-chat-key for timeline conversation jump links and clickable task refs in errors
    const errHtml = renderToHtml(ChatLine({ c: { key: 'err-40', who: 'error', text: 'Runner failed on T-40.', atMs: 1_732_356_000_000 } }))
    expect(errHtml).toContain('data-chat-key="err-40"')
    expect(errHtml).toContain('class="task-ref"')
    expect(errHtml).toContain('T-40')
  })

  test('T-2120: typing in the composer sets no App state (so App and the chat log are not drawn again) and writes the draft store once, after the last key; a chat drawn again, a tab switch and a hidden page get the latest text', async () => {
    const { pages } = await loadViews()
    const { App, DRAFT_SAVE_MS } = await import('../extension/webview/App')
    const view = panelView({ ...emptyBoard(), tasks: [] } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() })
    const g = globalThis as Record<string, unknown>
    const had = (['window', 'document', 'matchMedia'] as const).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const)
    const on: Record<string, ((e?: unknown) => void)[]> = {}
    const listen = (type: string, fn: (e?: unknown) => void) => void (on[type] ??= []).push(fn)
    const unlisten = (type: string, fn: (e?: unknown) => void) => void (on[type] = (on[type] ?? []).filter(f => f !== fn))
    const doc = { visibilityState: 'visible', body: { dataset: {} }, addEventListener: listen, removeEventListener: unlisten, querySelector: () => null }
    for (const [k, v] of [
      ['window', { addEventListener: listen, removeEventListener: unlisten }],
      ['document', doc],
      ['matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })],
    ] as const)
      Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v })
    const slots: unknown[] = []
    let cleanups: (() => void)[] = []
    const render = (effects = false) => {
      hookSlots = slots
      hookIndex = 0
      deferredEffects = effects ? [] : null
      try {
        const tree = App()
        for (const fx of deferredEffects ?? []) {
          const undo = (fx as () => unknown)()
          if (typeof undo === 'function') cleanups.push(undo as () => void)
        }
        return tree
      } finally {
        hookSlots = null
        deferredEffects = null
      }
    }
    const nowOf = (tree: Renderable) => findVNode(tree, v => v.type === pages.Now)!.props as { draft: string; onDraftChange: (text: string) => void }
    try {
      storedDraft = 'saved before'
      render(true)
      toWebview?.({ type: 'engine', engine: { state: 'ready' } })
      toWebview?.({ type: 'view', view })
      const first = nowOf(render())
      expect(first.draft).toBe('saved before')

      stateSets = 0
      setDraftCalls.length = 0
      for (const text of ['h', 'he', 'hel', 'hell', 'hello']) first.onDraftChange(text)
      expect(stateSets).toBe(0)
      expect(setDraftCalls).toEqual([])
      // the chat drawn again (a tab switch, a wide panel turning narrow) gets the text not yet written
      expect(nowOf(render()).draft).toBe('hello')
      await new Promise(r => setTimeout(r, DRAFT_SAVE_MS + 100))
      expect(setDraftCalls).toEqual(['hello'])
      expect(storedDraft).toBe('hello')

      // a hidden page, a closing page and App's own end write a waiting draft at once
      first.onDraftChange('hello w')
      doc.visibilityState = 'hidden'
      for (const fn of on.visibilitychange ?? []) fn()
      expect(setDraftCalls).toEqual(['hello', 'hello w'])
      first.onDraftChange('hello wo')
      for (const fn of on.pagehide ?? []) fn()
      expect(setDraftCalls).toEqual(['hello', 'hello w', 'hello wo'])
      first.onDraftChange('')
      for (const undo of cleanups) undo()
      cleanups = []
      expect(setDraftCalls.at(-1)).toBe('')
      expect(on.pagehide ?? []).toEqual([])
      await new Promise(r => setTimeout(r, DRAFT_SAVE_MS + 100))
      expect(setDraftCalls).toEqual(['hello', 'hello w', 'hello wo', ''])
      expect(stateSets).toBe(0)
    } finally {
      for (const undo of cleanups) undo()
      for (const [k, d] of had) {
        if (d) Object.defineProperty(globalThis, k, d)
        else Reflect.deleteProperty(g, k)
      }
      storedDraft = ''
    }
  })
})

function sampleTask(id: string, status: PanelTask['status'], word: string, more: Partial<PanelTask> = {}): PanelTask {
  return {
    id,
    title: `Task ${id}`,
    status,
    word,
    kind: 'feature',
    role: 'general',
    attempts: 1,
    needsYou: status === 'review' || status === 'waiting' || status === 'failed',
    actions: [],
    sessions: [],
    ...more,
  }
}

function sampleLane(id: string, at: number, more: Partial<PanelLane> = {}): PanelLane {
  return {
    id,
    title: `Task ${id}`,
    kind: 'feature',
    stations: ['work', 'check', 'queue', 'tests', 'done'],
    at,
    skipped: [],
    sinceMs: Date.now() - 120_000,
    tryNo: 1,
    tries: 3,
    agent: at === 0 || at === 1,
    ...more,
  }
}

describe('extension task timeline, stage stepper, conversation context, and accessibility', () => {
  test('deriveTaskStages maps active lanes, merged lanes, failed tests/checker, review, and investigations accurately', async () => {
    const { deriveTaskStages, stageShortLabel } = await loadTimeline()

    const running = sampleTask('T-45', 'doing', 'running', { title: 'Webhook retry backoff' })
    const runningLane = sampleLane('T-45', 3, { agent: false })
    const runningModel = deriveTaskStages(running, runningLane)
    expect(runningModel.nodes.map(n => `${n.station}:${n.state}`)).toEqual(['work:passed', 'check:passed', 'queue:passed', 'tests:active', 'done:pending'])
    expect(runningModel.completedCount).toBe(3)
    expect(stageShortLabel(running, runningLane)).toBe('tests 4/5')

    const merged = sampleTask('T-38', 'done', 'done')
    const mergedLane = sampleLane('T-38', 4, { doneMs: Date.now() - 60_000, agent: false })
    expect(deriveTaskStages(merged, mergedLane).nodes.every(n => n.state === 'passed')).toBe(true)
    expect(stageShortLabel(merged, mergedLane)).toBe('merged')

    const failedTests = sampleTask('T-40', 'failed', 'failed', {
      timeline: [{ mark: '✗', tone: 'bad', at: '10:05', said: 'tests failed', result: '2 timeouts' }],
      track: { stations: ['work', 'queue', 'tests', 'done'], at: 2 },
    })
    const failedModel = deriveTaskStages(failedTests)
    expect(failedModel.nodes.map(n => `${n.station}:${n.state}`)).toEqual(['work:passed', 'queue:passed', 'tests:failed', 'done:pending'])
    expect(stageShortLabel(failedTests)).toBe('failed · tests')

    const review = sampleTask('T-39', 'review', 'ready for review', { track: { stations: ['work', 'queue', 'tests', 'you', 'done'], at: 3 } })
    const reviewModel = deriveTaskStages(review)
    expect(reviewModel.nodes.map(n => `${n.station}:${n.state}`)).toEqual(['work:passed', 'queue:passed', 'tests:passed', 'you:waiting', 'done:pending'])
    expect(stageShortLabel(review)).toBe('review')

    const investigation = sampleTask('T-50', 'backlog', 'backlog', { kind: 'investigation', needsYou: false, track: { stations: ['work', 'done'], at: 0 } })
    expect(deriveTaskStages(investigation).nodes.map(n => `${n.station}:${n.state}`)).toEqual(['work:pending', 'done:pending'])
    // without core's track the page draws no stages of its own
    expect(deriveTaskStages(sampleTask('T-51', 'todo', 'todo')).nodes).toEqual([])
  })

  test('T-1657: the timeline says "waiting for the lead" for a lead-decided checker stop, "waiting for you" otherwise', async () => {
    const { deriveTaskStages } = await loadTimeline()
    const lead = sampleTask('T-9', 'waiting', 'waiting for the lead')
    const owner = sampleTask('T-9', 'waiting', 'waiting for you')
    expect(deriveTaskStages(lead).summary.startsWith('T-9 waiting for the lead')).toBe(true)
    expect(deriveTaskStages(owner).summary.startsWith('T-9 waiting for you')).toBe(true)
  })

  test('T-1907: a task page with no live lane draws the stages the view works out (core\'s list: queue, "check")', async () => {
    await loadChat()
    const { TaskBody } = await import('../extension/webview/board-page')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, status: string, more: Record<string, unknown> = {}) => ({ id, title: id, status, created_at: iso(60), updated_at: iso(5), files: ['src/'], attempts: 1, timeline: [], ...more })
    const tasks = [
      t('T-1', 'failed', { note: 'tests failed: `npm test` (exit 1): 2 tests time out' }),
      t('T-2', 'backlog'),
      t('T-3', 'failed', { note: 'the checker found problems: no test for the new path' }),
    ]
    const v = panelView({ ...emptyBoard(), mode: 'review', checker: true, tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const page = (id: string) => {
      const task = v.tasks.find(x => x.id === id)!
      expect(v.lanes.find(l => l.id === id)).toBeUndefined()
      const html = renderToHtml(TaskBody({ task, tasks: v.tasks, stages: v.stages, steps: {}, onSay: () => undefined, onTask: () => undefined }))
      const steps = [...html.matchAll(/class="stage-step track-stop is-(\w+)"[^]*?<span class="stage-name">([^<]*)<\/span>/g)].map(m => `${m[2]}:${m[1]}`)
      return { task, html, steps }
    }
    const label = (s: string) => v.stages!.find(x => x.id === s)!.label
    const failed = page('T-1')
    expect(failed.steps).toEqual(['work:passed', 'check:passed', 'queue:passed', 'tests:failed', 'you:pending', 'done:pending'])
    expect(failed.steps.map(s => s.split(':')[0])).toEqual(failed.task.track!.stations.map(label))
    expect(failed.html).not.toContain('>checker<')
    expect(page('T-2').steps).toEqual(['work:pending', 'check:pending', 'queue:pending', 'tests:pending', 'you:pending', 'done:pending'])
    expect(page('T-3').steps).toEqual(['work:passed', 'check:failed', 'queue:pending', 'tests:pending', 'you:pending', 'done:pending'])
  })

  /** T-1917: a running task with a request, files, an after-task and a branch (a fork, two catch-ups, three commits). */
  const pageTask = (withBranch: boolean) => {
    const nowMs = todayAt(21, 0)
    const at = (h: number, m: number) => todayAt(h, m, nowMs)
    const iso = (h: number, m: number) => new Date(at(h, m)).toISOString()
    const task = {
      id: 'T-1895', title: 'Draw the branch', status: 'doing', role: 'general', created_at: iso(17, 30), updated_at: iso(20, 40), files: ['src/a.ts', 'src/b/'], after: ['T-1880'], attempts: 3, timeline: [],
      origin: { by: 'owner', request: 'show me the branch like Claude Code does', why: 'the board lacks the branch graph', at: iso(17, 30) },
      runs: [{ started: iso(17, 40), ended: iso(18, 0), ended_by: 'finished' }, { started: iso(18, 30), ended: iso(19, 0), ended_by: 'finished' }, { started: iso(19, 30) }],
    }
    const dep = { id: 'T-1880', title: 'the dep', status: 'done', created_at: iso(10, 0), updated_at: iso(12, 0), files: [], after: [], timeline: [] }
    const c = (sha: string, h: number, m: number) => ({ sha: sha.padEnd(40, '0'), at: at(h, m) })
    const facts: TaskBranchFacts = {
      branch: 'symcc/noble-planet/T-1895', into: 'main', tip: c('9b8816c', 20, 32), fork: c('1111111', 17, 34),
      main: [c('2222222', 18, 0), c('3333333', 19, 0), c('4444444', 20, 0)],
      commits: [{ ...c('f42fd84', 18, 50), try: 2 }, { ...c('5555555', 19, 21), catchUp: true }, { ...c('9d8180f', 19, 40), try: 3 }, { ...c('6666666', 20, 3), catchUp: true }, { ...c('2d6575e', 20, 30), try: 3 }],
      ahead: 3, behind: 0, at: nowMs,
    }
    const tasks = [task, dep]
    const v = panelView({ ...emptyBoard(), tasks, ...(withBranch ? { task_branches: { 'T-1895': facts } } : {}) } as never, { project: 'p', dir: '/tmp/p', nowMs })
    return { nowMs, task, tasks, facts, v, shown: v.tasks.find(x => x.id === 'T-1895')! }
  }
  const bodyHtml = async (shown: PanelTask, tasks: readonly PanelTask[]) => {
    await loadChat()
    const { TaskBody } = await import('../extension/webview/board-page')
    return renderToHtml(TaskBody({ task: shown, tasks, steps: {}, onSay: () => undefined, onTask: () => undefined }))
  }
  const plain = (html: string) => html.replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')

  test("T-1917: the task page's Details are core's detailRows, row by row in its order and words, but the Stages row (T-2097)", async () => {
    const { nowMs, task, tasks, v, shown } = pageTask(true)
    const all = detailRows(task as never, { roles: S.roles, kinds: S.kinds, all: tasks as never, when, nowMs, board: { mode: v.mode, checker: undefined }, driving: S.driving })
    for (const label of ['Stages', 'Added', 'Role', 'From', 'Why', 'Request', 'Files', 'After', 'Tries', 'Priority']) expect(all.map(r => r.label)).toContain(label)
    // T-2097: the Progress part draws the way to the merge, so Details leave out core's Stages row
    const core = all.filter(r => r.label !== 'Stages')
    const html = await bodyHtml(shown, v.tasks)
    const facts = html.slice(html.indexOf('id="T-1895-facts-head"'), html.indexOf('</section>', html.indexOf('id="T-1895-facts-head"')))
    const drawn = [...facts.matchAll(/<div class="detail-row(?: is-more)?" data-label="([^"]*)"><dt>[^]*?<\/dt><dd>([^]*?)<\/dd><\/div>/g)].map(m => ({ label: m[1]!, text: plain(m[2]!) }))
    expect(drawn.map(r => r.label)).toEqual(core.map(r => r.label))
    expect(plain(facts)).not.toMatch(/Stages|Steps/)
    expect(html).toContain('id="T-1895-progress-head"')
    expect(html).toContain('stage-step track-stop')
    for (const [i, r] of core.entries()) expect(`${r.label}: ${drawn[i]?.text}`).toBe(`${r.label}: ${r.segs.map(s => s.text).join('')}`)
    // the request, the after-task and the running try in the owner's words, and no facts line of the webview's own
    expect(drawn.find(r => r.label === 'Request')?.text).toContain('show me the branch like Claude Code does')
    expect(drawn.find(r => r.label === 'After')?.text).toContain('T-1880')
    expect(drawn.find(r => r.label === 'Tries')?.text).toContain('(running)')
    expect(facts).not.toContain('role general</span>')
  })

  test('T-1917: the Branch section draws core\'s branch: its title, the fork time, the catch-ups, each commit\'s sha and try', async () => {
    const { facts, v, shown } = pageTask(true)
    const html = await bodyHtml(shown, v.tasks)
    const from = html.indexOf('id="T-1895-branch-head"')
    expect(from).toBeGreaterThan(-1)
    const branch = html.slice(from, html.indexOf('</section>', from))
    expect(taskBranchTitle(facts)).toBe('Branch  symcc/noble-planet/T-1895 · 3 commits · up to date')
    expect(plain(branch)).toContain(taskBranchTitle(facts))
    expect(branch).toContain('<span class="tb-label">17:34</span>')
    expect(branch).toContain('<span class="tb-label">caught up 19:21</span>')
    expect(branch).toContain('<span class="tb-label">caught up 20:03</span>')
    const commits = [...branch.matchAll(/class="tb-cell tb-sha" style="[^"]*">(\w+)<\/span>/g)].map(m => m[1])
    const tries = [...branch.matchAll(/class="tb-cell tb-try" style="[^"]*">([^<]+)<\/span>/g)].map(m => m[1])
    expect(commits).toEqual(['f42fd84', '9d8180f', '2d6575e'])
    expect(tries).toEqual(['try 2', 'try 3', 'try 3'])
    expect(branch).toContain('class="task-branch-box"')
  })

  test("T-1979: the Branch picture marks only the merge's parts is-merge (green), not a catch-up's", async () => {
    const { BranchGraph } = await import('../extension/webview/task-branch')
    const html = renderToHtml(BranchGraph({ branch: { title: '', into: 'main', tip: 'abc', fork: '10:00', dim: false, points: [{ kind: 'own', sha: 'a1' }, { kind: 'catch', sha: 'c1', label: 'caught up' }, { kind: 'own', sha: 'a2' }, { kind: 'merged', sha: 'm1', label: 'merged' }] } }))
    const marks = [...html.matchAll(/class="tb-cell tb-mark ([^"]*)"/g)].map(m => m[1])
    const lines = [...html.matchAll(/class="tb-cell tb-line ([^"]*)"/g)].map(m => m[1])
    expect(marks).toEqual(['is-fork', 'is-catch'])
    expect(lines).toEqual(['is-corner', 'is-line has-dot', 'is-line is-up', 'is-line has-dot', 'is-end is-up is-merge'])
  })

  // T-2024: the merged one-commit branch of the owner's screenshot, and the other shapes the picture takes
  const SHAPES: Record<string, PanelTaskBranch> = {
    merged: { title: '', into: 'main', tip: 'ea6905e · 1h ago', fork: '14:34', dim: false, points: [{ kind: 'own', sha: '14ff837', try: 'try 1' }, { kind: 'merged', sha: 'ea6905e', label: 'merged 15:25 (ea6905e)' }] },
    open: { title: '', into: 'main', tip: 'abc1234 · 2 min ago', fork: '09:10', dim: false, points: [{ kind: 'main', sha: 'm1' }, { kind: 'own', sha: 'a1b2c3d', try: 'try 1' }] },
    many: { title: '', into: 'main', tip: 'abc1234 · now', fork: '10:00', dim: false, points: [{ kind: 'own', sha: 'a1a1a1a', try: 'try 1' }, { kind: 'main', sha: 'm1' }, { kind: 'catch', sha: 'c1c1c1c', label: 'caught up 11:00' }, { kind: 'own', sha: 'a2a2a2a', try: 'try 2' }, { kind: 'own', sha: 'a3a3a3a' }, { kind: 'merged', sha: 'm2m2m2m', label: 'merged 12:00 (m2m2m2m)' }, { kind: 'main', sha: 'm3' }] },
    noFork: { title: '', into: 'main', tip: 'abc1234 · now', dim: true, points: [{ kind: 'own', sha: 'a1a1a1a' }, { kind: 'catch', sha: 'c1c1c1c', label: 'caught up 11:00' }] },
    empty: { title: '', into: 'main', tip: 'abc1234 · now', fork: '10:00', dim: false, points: [{ kind: 'main', sha: 'm1' }], empty: 'no commits yet' },
  }
  const cellsOf = (tree: Renderable): { cls: string; row: number; col: number; text: string }[] => {
    const out: { cls: string; row: number; col: number; text: string }[] = []
    const walk = (n: Renderable) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (n == null || typeof n !== 'object') return
      const style = n.props.style as { gridRow?: number; gridColumn?: number } | undefined
      const cls = String(n.props.className ?? '')
      if (cls.startsWith('tb-cell')) out.push({ cls, row: style?.gridRow ?? 0, col: style?.gridColumn ?? 0, text: plain(renderToHtml(n.props.children as Renderable)) })
      walk(n.props.children as Renderable)
    }
    walk(tree)
    return out
  }

  test("T-2024: a merged one-commit branch: the corner, the task's line, its dot and the merge's rise on one row, the rise under main's merge dot", async () => {
    await loadChat()
    const { BranchGraph } = await import('../extension/webview/task-branch')
    const cells = cellsOf(BranchGraph({ branch: SHAPES.merged! }) as Renderable)
    const one = (f: (c: (typeof cells)[number]) => boolean) => cells.filter(f)
    const fork = one(c => c.cls.includes('tb-main is-fork'))[0]!
    const corner = one(c => c.cls.includes('tb-line is-corner'))[0]!
    const own = one(c => c.cls.includes('tb-line') && c.cls.includes('has-dot'))[0]!
    const rise = one(c => c.cls.includes('tb-line') && c.cls.includes('is-up is-merge'))[0]!
    expect([corner.row, own.row, rise.row]).toEqual([3, 3, 3])
    expect(one(c => c.cls.includes('tb-line')).map(c => c.row)).toEqual([3, 3, 3])
    expect(corner.col).toBe(fork.col)
    expect(one(c => c.row === 1 && c.cls.includes('has-dot')).map(c => c.col)).toEqual([fork.col, rise.col])
    // the fork time under main beside the drop; the merge's words beside the rise on the task's row, none under main
    expect(one(c => c.cls.includes('tb-mark')).map(c => `${c.row}/${c.col} ${c.text}`)).toEqual([`2/${fork.col} 14:34`])
    expect(rise.text).toBe('merged 15:25 (ea6905e)')
    // the sha and try under the commit's dot
    expect(one(c => c.cls.includes('tb-sha') || c.cls.includes('tb-try')).map(c => `${c.row}/${c.col} ${c.text}`)).toEqual([`4/${own.col} 14ff837`, `5/${own.col} try 1`])
  })

  const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  // every vertical piece meets main's line and the task's line, every dot sits on its line, in Chrome's real layout
  const MEET = `(() => {
    const bad = []
    const near = (a, b) => Math.abs(a - b) <= 0.5
    for (const g of document.querySelectorAll('.task-branch')) {
      const shape = g.dataset.shape
      const box = el => el.getBoundingClientRect()
      const st = (el, p) => getComputedStyle(el, p)
      const n = (el, p, k) => parseFloat(st(el, p)[k])
      const at = (el, row, col) => [...g.querySelectorAll('.tb-cell')].find(c => c.style.gridRow === String(row) && c.style.gridColumn === String(col))
      const colOf = el => el.style.gridColumn
      const mainY = el => box(el).top + n(el, '::before', 'top') + 1
      const lines = [...g.querySelectorAll('.tb-line')]
      const taskY = []
      for (const c of lines) {
        const r = box(c)
        const main = at(g, 1, colOf(c))
        const my = mainY(main)
        const dotX = box(main).left + n(main, '::after', 'left') + n(main, '::after', 'width') / 2
        if (c.matches('.is-corner') || c.matches('.is-end.is-merge')) {
          const top = r.top + n(c, '::before', 'top')
          const bottomBorder = r.bottom - n(c, '::before', 'bottom') - 1
          const x = c.matches('.is-corner') ? r.left + n(c, '::before', 'left') + 1 : r.left + n(c, '::before', 'left') + n(c, '::before', 'width') + 1
          if (!(top <= my + 0.5 && top >= my - 1.5)) bad.push(shape + ': ' + c.className + ' starts at ' + top + ', main line at ' + my)
          if (!near(x, dotX)) bad.push(shape + ': ' + c.className + ' at x ' + x + ', main dot at ' + dotX)
          taskY.push([c.className, bottomBorder])
        } else {
          taskY.push([c.className, r.top + n(c, '::before', 'top') + 1])
          if (c.matches('.has-dot')) taskY.push([c.className + ' dot', r.top + n(c, '::after', 'top') + n(c, '::after', 'height') / 2])
          if (c.matches('.is-up')) {
            const bottom = r.bottom - n(c, '::after', 'bottom')
            if (!near(bottom, taskY[taskY.length - 1][1] + 1)) bad.push(shape + ': catch-up stub ends at ' + bottom)
          }
        }
        if (!near(my, box(at(g, 1, 2)).top + n(at(g, 1, 2), '::before', 'top') + 1)) bad.push(shape + ': main line moves')
      }
      for (const [cls, y] of taskY) if (!near(y, taskY[0][1])) bad.push(shape + ': ' + cls + ' at y ' + y + ', the task line at ' + taskY[0][1])
      if (!lines.length || !shape) bad.push((shape || '?') + ': nothing measured')
      const forkLabel = g.querySelector('.tb-mark.is-fork .tb-label')
      const corner = g.querySelector('.tb-line.is-corner')
      if (forkLabel && corner) {
        const f = box(forkLabel)
        const x = box(corner).left + n(corner, '::before', 'left') + 2
        if (!(f.left > x && f.top >= mainY(at(g, 1, 2)) && f.bottom <= taskY[0][1])) bad.push(shape + ': fork time not under main beside the drop')
      }
      const merged = g.querySelector('.tb-merged')
      if (merged) {
        const rise = merged.parentElement
        const m = box(merged)
        if (!(m.top >= box(rise).top - 0.5 && m.bottom <= box(rise).bottom + 0.5)) bad.push(shape + ': merged label off the task row')
        if (!near((m.top + m.bottom) / 2, taskY[0][1])) bad.push(shape + ': merged label not level with the task line')
        if (m.left + n(merged, null, 'paddingLeft') <= box(rise).left + n(rise, '::before', 'width') + 2) bad.push(shape + ': merged label over the rise')
      }
    }
    return JSON.stringify(bad)
  })()`

  test.skipIf(!existsSync(CHROME))("T-2024: in Chrome, the fork's corner and the merge's rise meet main's line and the task's line with no gap, in each shape", async () => {
    await loadChat()
    const { BranchGraph } = await import('../extension/webview/task-branch')
    const css = (await readFile(join(root, 'src/hosts/vscode/extension/webview/styles.css'), 'utf8')) + (await readFile(join(root, 'src/hosts/vscode/extension/webview/board.css'), 'utf8'))
    const graphs = Object.entries(SHAPES)
      .map(([shape, branch]) => renderToHtml(BranchGraph({ branch }) as Renderable).replace(/<div class="task-branch( is-dim)?"/, `<div data-shape="${shape}" class="task-branch$1"`))
      .join('<br>')
    const profile = await mkdtemp(join(tmpdir(), 'symcc-tb-'))
    const page = join(profile, 'branch.html')
    await writeFile(page, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${graphs}</body></html>`)
    const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' })
    const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
    try {
      let port = ''
      for (let i = 0; i < 300 && !port; i++) {
        await pause(100)
        port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0] ?? '', () => '')
      }
      expect(port ? 'chrome started' : 'chrome gave no port').toBe('chrome started')
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
      const ws = new WebSocket(targets.find(t => t.type === 'page')?.webSocketDebuggerUrl ?? '')
      await new Promise(done => (ws.onopen = done))
      let id = 0
      const waiting = new Map<number, (m: { result?: { result?: { value?: string } } }) => void>()
      ws.onmessage = e => {
        const m = JSON.parse(String(e.data))
        waiting.get(m.id)?.(m)
        waiting.delete(m.id)
      }
      const cdp = (method: string, params: object = {}) =>
        new Promise<{ result?: { result?: { value?: string } } }>(done => {
          waiting.set(++id, done)
          ws.send(JSON.stringify({ id, method, params }))
        })
      await cdp('Page.navigate', { url: `file://${page}` })
      let seen = ''
      for (let i = 0; i < 50 && !seen; i++) {
        await pause(100)
        const r = await cdp('Runtime.evaluate', { expression: `document.querySelectorAll('.task-branch').length === ${Object.keys(SHAPES).length} ? ${MEET} : ''`, returnByValue: true })
        seen = r.result?.result?.value ?? ''
      }
      expect(seen).toBe('[]')
      ws.close()
    } finally {
      chrome.kill()
      await pause(300)
      await rm(profile, { recursive: true, force: true })
    }
  }, 60000)

  test('T-1917: a task with no branch has no Branch section', async () => {
    const { v, shown } = pageTask(false)
    expect(shown.branch).toBeUndefined()
    const html = await bodyHtml(shown, v.tasks)
    expect(html).not.toContain('-branch-head')
    expect(html).toContain('id="T-1895-facts-head"')
  })

  test('T-1917: a done task with a size but no branch facts still shows its size under Branch', async () => {
    const nowMs = todayAt(21, 0)
    const iso = new Date(todayAt(12, 0, nowMs)).toISOString()
    const task = { id: 'T-7', title: 'old one', status: 'done', role: 'general', created_at: iso, updated_at: iso, files: [], after: [], timeline: [], merged: 'abc1234def', size: { files: 3, added: 12, removed: 4 } }
    const v = panelView({ ...emptyBoard(), tasks: [task] } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const shown = v.tasks.find(x => x.id === 'T-7')!
    expect(shown.branch).toBeUndefined()
    const html = await bodyHtml(shown, v.tasks)
    const from = html.indexOf('id="T-7-branch-head"')
    expect(from).toBeGreaterThan(-1)
    const branch = plain(html.slice(from, html.indexOf('</section>', from)))
    expect(branch).toContain('Branch')
    expect(branch).toContain('merged abc1234')
    expect(branch).toContain('+12')
  })

  test('T-1917: the task session heading keeps its small, dim, uppercase look', async () => {
    const css = await readFile(join(root, 'src/hosts/vscode/extension/webview/board.css'), 'utf8')
    expect(css).toMatch(/\.task-session h4,\s*\.tree-part h4 \{[^}]*text-transform: uppercase/)
  })

  test('taskConversationRefs matches exact task IDs without prefix collisions and timelineEventsOf falls back gracefully', async () => {
    const { taskConversationRefs, timelineEventsOf } = await loadTimeline()
    const chat: ChatItem[] = [
      { key: 'm1', who: 'owner', text: 'Check T-42 and T-40 please.', atMs: 1_732_356_000_000 },
      { key: 'm2', who: 'lead', text: 'Working on **T-4**: separate issue.', atMs: 1_732_356_060_000 },
      { key: 'm3', who: 'error', text: 'Runner timed out on T-40.', atMs: 1_732_356_120_000 },
    ]
    const refsT4 = taskConversationRefs('T-4', chat)
    expect(refsT4.map(r => r.key)).toEqual(['m2'])
    expect(refsT4[0]?.whoLabel).toBe('Lead')

    const refsT40 = taskConversationRefs('T-40', chat)
    expect(refsT40.map(r => r.key)).toEqual(['m1', 'm3'])

    // Falls back to matching board news when task.timeline is empty
    const noTimeline = sampleTask('T-42', 'doing', 'running')
    const news: PanelNews[] = [{ key: 'n1', task: 'T-42', title: 'CSV export', tone: 'other', kind: 'created', text: 'created by owner', atMs: 1_732_356_000_000 }]
    expect(timelineEventsOf(noTimeline, news)[0]?.said).toBe('created by owner')
    // Falls back to status note when neither timeline nor news exist
    expect(timelineEventsOf(noTimeline, [])[0]?.said).toContain('Current status: running')
  })

  test('renders accessible TaskStageStepper, TaskTimelineList, and TaskTimelinePanel with Board handoff and conversation context', async () => {
    const { TaskTimelinePanel } = await loadTimeline()
    const t45 = sampleTask('T-45', 'doing', 'running', {
      title: 'Webhook retry backoff',
      attempts: 2,
      needsYou: false,
      sessions: [{ label: 'Try 2', agent: 'cursor-2-b', running: true }],
      timelineCount: 5,
      timeline: [
        { mark: '●', tone: 'step', at: '10:12', who: 'worker', label: 'try 2', said: 'worker started' },
        { mark: '✗', tone: 'bad', at: '10:05', who: 'checker', label: 'try 1', said: 'found problems', result: 'missing backoff' },
      ],
      checker: { title: 'Checker (try 1)', ok: false, file: '.symcc/reports/T-45.md', text: 'Needs backoff' },
    })
    const t39 = sampleTask('T-39', 'review', 'ready for review', { title: 'Rate-limit login attempts' })
    const lane45 = sampleLane('T-45', 0, { agentId: 'cursor-2-b', tryNo: 2, tries: 3, tokens: 31_900 })
    const view: PanelView = {
      on: true,
      project: 'billing-service',
      branch: 'main',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      needs: [],
      lanes: [lane45],
      next: [],
      tasks: [t45, t39],
      news: [],
      scouts: [],
      counts: { needs: 1, running: 1, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'idle', hint: '', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      orgMem: { file: '.symcc/org-mem.md', max: 60, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      dir: '.symcc',
      nowMs: Date.now(),
    }
    const chat: ChatItem[] = [
      { key: 'c-45', who: 'lead', text: 'T-45 is on try 2 adding exponential backoff.', atMs: 1_732_356_000_000 },
    ]
    const steps: Record<string, PanelStep[]> = {
      'cursor-2-b': [{ atMs: Date.now() - 5000, kind: 'tool', tool: 'shell', status: 'running', text: 'npm test -- webhooks' }],
    }

    const openedOnBoard: string[] = []
    const jumpedToChat: string[] = []
    const panelTree = TaskTimelinePanel({
      view,
      chat,
      steps,
      selectedTaskId: 'T-45',
      onSelectTask: () => undefined,
      onOpenBoard: id => openedOnBoard.push(id),
      onJumpChat: key => jumpedToChat.push(key),
    })
    const panelHtml = renderToHtml(panelTree)

    // Accessible landmarks, stage stepper, active step, live worker status, vertical timeline, checker, conversation context
    expect(panelHtml).toContain('aria-label="Task timeline for T-45: Webhook retry backoff"')
    expect(panelHtml).toContain('class="stage-stepper"')
    expect(panelHtml).toContain('aria-current="step"')
    expect(panelHtml).toContain('role="status" aria-label="Current worker activity"')
    expect(panelHtml).toContain('aria-label="Timeline events for T-45"')
    expect(panelHtml).toContain('and 3 older on the board')
    expect(panelHtml).toContain('Checker (try 1)')
    expect(panelHtml).toContain('aria-label="Conversation references for T-45"')
    expect(panelHtml).toContain('<span class="task-ref">T-45</span> is on try 2 adding exponential backoff.')
    expect(panelHtml).toContain('Open on Tasks')
    expect(panelHtml).not.toContain('Open on Board')

    // Clicking "Open on Tasks" navigates to the Tasks tab as durable source of truth; clicking context ref jumps to chat
    const boardBtn = findVNode(panelTree, v => v.type === 'button' && String(v.props.className ?? '').includes('timeline-board-link'))
    expect(boardBtn).toBeDefined()
    ;(boardBtn!.props.onClick as () => void)()
    expect(openedOnBoard).toEqual(['T-45'])

    const refBtn = findVNode(panelTree, v => v.type === 'button' && String(v.props.className ?? '').includes('timeline-ref'))
    expect(refBtn).toBeDefined()
    ;(refBtn!.props.onClick as () => void)()
    expect(jumpedToChat).toEqual(['c-45'])
  })

  test('T-2020: a try the checker sent back draws "↺ sent back by the checker" in the warning tone; a tests-failed try still draws failed', async () => {
    const { TaskTimelinePanel } = await loadTimeline()
    const { NewsLine } = await loadChat()
    const nowMs = Date.now()
    const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString()
    const base = { role: 'general', created_at: iso(60), updated_at: iso(1), files: [], after: [] }
    const sent = {
      ...base,
      id: 'T-61',
      title: 'Sent back one',
      status: 'todo',
      attempts: 1,
      timeline: [
        { at: iso(50), kind: 'created', text: 'created by owner' },
        { at: iso(10), kind: 'checker-problems', text: 'checker found problems: the button has no label', try: 1, problems: ['the button has no label'] },
        { at: iso(9), kind: 'failed', text: 'try 1: added the button → the checker found problems', try: 1, result: 'the checker found problems', reason: 'checker' },
      ],
    }
    const failed = {
      ...base,
      id: 'T-62',
      title: 'Tests failed one',
      status: 'failed',
      attempts: 1,
      timeline: [
        { at: iso(50), kind: 'created', text: 'created by owner' },
        { at: iso(8), kind: 'failed', text: 'try 1: changed the parser → tests failed', try: 1, result: 'tests failed', reason: 'tests' },
      ],
    }
    const v = panelView({ ...emptyBoard(), checker: true, tasks: [sent, failed] } as never, { project: 'p', dir: '/tmp/p', nowMs })

    // the task page's timeline: the send-back is ↺ in the warning tone with core's words; the tests fail stays ✗ bad
    const t61 = v.tasks.find(t => t.id === 'T-61')!
    const sentLines = t61.timeline!.filter(h => !h.said.includes('created'))
    expect(sentLines.length).toBe(2)
    for (const h of sentLines) {
      expect(h.mark).toBe('↺')
      expect(h.tone).toBe('warn')
    }
    expect(sentLines.some(h => h.result === 'sent back by the checker')).toBe(true)
    const t62 = v.tasks.find(t => t.id === 'T-62')!
    const failLine = t62.timeline!.find(h => !h.said.includes('created'))!
    expect(failLine.mark).toBe('✗')
    expect(failLine.tone).toBe('bad')
    expect(failLine.result).toBe('tests failed')

    const pageOf = (id: string) => renderToHtml(TaskTimelinePanel({ view: v, chat: [], steps: {}, selectedTaskId: id, onSelectTask: () => undefined, onOpenBoard: () => undefined, onJumpChat: () => undefined }))
    const list = (html: string) => html.slice(html.indexOf('class="vtimeline"'), html.indexOf('</ol>', html.indexOf('class="vtimeline"')))
    const sentHtml = list(pageOf('T-61'))
    expect(sentHtml).toContain('vtimeline-item is-warn')
    expect(sentHtml).toContain('<span class="vtimeline-mark">↺</span>')
    expect(sentHtml).toContain('sent back by the checker')
    expect(sentHtml).not.toContain('is-bad')
    const failHtml = list(pageOf('T-62'))
    expect(failHtml).toContain('vtimeline-item is-bad')
    expect(failHtml).toContain('codicon-close')
    expect(failHtml).not.toContain('is-warn')

    // the chat's board news: one ↺ "sent back by the checker" line in the warning tone, the checker's finding as its detail
    const sentNews = v.news.filter(n => n.task === 'T-61' && n.kind !== 'created')
    expect(sentNews.length).toBe(1)
    expect(sentNews[0]!.tone).toBe('warn')
    expect(sentNews[0]!.mark).toBe('↺')
    const sentNewsHtml = renderToHtml(NewsLine({ n: sentNews[0]! }))
    expect(sentNewsHtml).toContain('class="news warn"')
    expect(sentNewsHtml).toContain('<span class="news-mark" aria-hidden="true">↺</span>')
    expect(sentNewsHtml).toContain('<span class="news-word">sent back by the checker</span>')
    expect(sentNewsHtml).toContain('the button has no label')
    expect(sentNewsHtml).not.toContain('failed')
    const failNews = v.news.filter(n => n.task === 'T-62' && n.kind === 'failed')
    expect(failNews.length).toBe(1)
    expect(failNews[0]!.tone).toBe('bad')
    const failNewsHtml = renderToHtml(NewsLine({ n: failNews[0]! }))
    expect(failNewsHtml).toContain('class="news bad"')
    expect(failNewsHtml).toContain('<span class="news-word">failed</span>')
    expect(failNewsHtml).not.toContain('sent back')

    const css = await webviewCss('timeline.css', 'chat.css')
    expect(css).toMatch(/\.vtimeline-item\.is-warn \.vtimeline-node \{[^}]*var\(--warn\)/)
    expect(css).toMatch(/\.news\.warn > \.news-mark[^{]*\{[^}]*var\(--warn\)/)
  })

  test('T-2020: a last try the checker failed (no tries left, the task failed) still draws failed, not sent back', async () => {
    const { NewsLine } = await loadChat()
    const nowMs = Date.now()
    const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString()
    const base = { role: 'general', created_at: iso(60), updated_at: iso(1), files: [], after: [] }
    const ended = {
      ...base,
      id: 'T-63',
      title: 'Out of tries',
      status: 'failed',
      attempts: 3,
      timeline: [
        { at: iso(50), kind: 'created', text: 'created by owner' },
        { at: iso(30), kind: 'checker-problems', text: 'checker found problems: x is wrong', try: 2, problems: ['x is wrong'] },
        { at: iso(29), kind: 'failed', text: 'try 2: did x → the checker found problems', try: 2, result: 'the checker found problems', reason: 'checker' },
        { at: iso(10), kind: 'checker-problems', text: 'checker found problems: x broke', try: 3, problems: ['x broke'] },
        { at: iso(9), kind: 'failed', text: 'try 3: fixed x → the checker found problems', try: 3, result: 'the checker found problems', reason: 'checker' },
      ],
    }
    const v = panelView({ ...emptyBoard(), checker: true, tasks: [ended] } as never, { project: 'p', dir: '/tmp/p', nowMs })

    // try 2 went back to work (try 3 followed): sent back; try 3 had nothing to go back to: failed, both its lines ✗ bad
    const lines = v.tasks.find(t => t.id === 'T-63')!.timeline!.filter(h => !h.said.includes('created'))
    expect(lines.length).toBe(4)
    for (const h of lines.slice(0, 2)) {
      expect(h.mark).toBe('✗')
      expect(h.tone).toBe('bad')
    }
    for (const h of lines.slice(2)) {
      expect(h.mark).toBe('↺')
      expect(h.tone).toBe('warn')
    }

    const news = v.news.filter(n => n.task === 'T-63' && n.kind !== 'created')
    const last = news.filter(n => n.atMs >= nowMs - 11 * 60_000)
    expect(last.map(n => n.kind)).toEqual(['checker-problems', 'failed'])
    for (const n of last) {
      expect(n.tone).toBe('bad')
      expect(n.mark).toBe(undefined)
    }
    const failedHtml = renderToHtml(NewsLine({ n: last[1]! }))
    expect(failedHtml).toContain('class="news bad"')
    expect(failedHtml).toContain('<span class="news-word">failed</span>')
    expect(failedHtml).not.toContain('sent back')
    const earlier = news.filter(n => n.atMs < nowMs - 11 * 60_000)
    expect(earlier.length).toBe(1)
    expect(earlier[0]!.tone).toBe('warn')
    expect(earlier[0]!.mark).toBe('↺')
  })

  test('Task timeline stays collapsed across live updates and preserves default open behavior', async () => {
    const { TaskTimelinePanel } = await loadTimeline()
    const { WorkViews } = await import('../extension/webview/now')

    const makeLiveView = (opts: { stage: 'work' | 'tests'; extraEvent?: string; extraTask?: boolean }): PanelView => {
      const task = {
        id: 'T-45',
        title: 'Webhook retry backoff',
        status: 'doing',
        kind: 'bug',
        role: 'general',
        try: 1,
        max: 3,
        timeline: [
          { atMs: 1_700_000_000_000, kind: 'start', text: 'started' },
          ...(opts.extraEvent ? [{ atMs: 1_700_000_005_000, kind: 'tool', text: opts.extraEvent }] : []),
        ],
        sessions: [{ id: 'cursor-1', label: 'worker · try 1', running: true }],
        actions: [],
      }
      const extra = (opts.extraTask
        ? [{ id: 'T-46', title: 'Follow-up cleanup', status: 'todo', kind: 'feature', role: 'general', try: 0, max: 3, timeline: [], sessions: [], actions: [] }]
        : []) as unknown as Array<{ id: string; title: string; kind: string; role: string }>
      const lane = {
        id: 'T-45',
        title: task.title,
        kind: 'bug',
        role: 'general',
        try: 1,
        max: 3,
        stations: ['work', 'check', 'queue', 'tests', 'done'],
        skipped: [],
        at: opts.stage === 'tests' ? 3 : 0,
        sinceMs: 1_700_000_000_000,
        agentId: 'cursor-1',
      }
      return {
        goal: 'Ship retries',
        counts: { todo: extra.length, doing: 1, done: 0, needs: 0, running: 1 },
        needs: [],
        lanes: [lane],
        next: extra.map(t => ({ id: t.id, title: t.title, kind: t.kind, role: t.role, ready: true })),
        tasks: [task, ...extra],
        news: [],
        memory: [],
        idle: { kind: 'running', text: '1 running' },
      } as unknown as PanelView
    }

    const findTimelineCollapsible = (tree: Renderable) =>
      findVNode(tree, v => v.props.heading === 'Task timeline' && String(v.props.className ?? '').includes('is-timeline'))

    // Default behavior preserved: open in wide layout, closed in narrow stacked layout unless a task is selected
    const wideDefault = findTimelineCollapsible(
      TaskTimelinePanel({
        view: makeLiveView({ stage: 'work' }),
        chat: [],
        steps: {},
        selectedTaskId: null,
        onSelectTask: () => undefined,
        onOpenBoard: () => undefined,
      }),
    )
    expect(wideDefault?.props.open).toBe(true)

    const stackedDefault = findTimelineCollapsible(
      TaskTimelinePanel({
        view: makeLiveView({ stage: 'work' }),
        chat: [],
        steps: {},
        selectedTaskId: null,
        onSelectTask: () => undefined,
        onOpenBoard: () => undefined,
        stacked: true,
      }),
    )
    expect(stackedDefault?.props.open).toBe(false)

    const stackedSelected = findTimelineCollapsible(
      TaskTimelinePanel({
        view: makeLiveView({ stage: 'work' }),
        chat: [],
        steps: {},
        selectedTaskId: 'T-45',
        onSelectTask: () => undefined,
        onOpenBoard: () => undefined,
        stacked: true,
      }),
    )
    expect(stackedSelected?.props.open).toBe(true)

    // Uncontrolled stateful renders: collapsing via vsc-collapsible-toggle stays collapsed across live updates
    const renderStateful = (slots: unknown[], props: Parameters<TimelineExports['TaskTimelinePanel']>[0]) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TaskTimelinePanel(props)
      } finally {
        hookSlots = null
      }
    }

    const slots: unknown[] = []
    const initialTree = renderStateful(slots, {
      view: makeLiveView({ stage: 'work' }),
      chat: [],
      steps: { 'cursor-1': [{ atMs: 1_700_000_001_000, kind: 'tool', tool: 'read', status: 'running', text: 'retry.ts' }] },
      selectedTaskId: 'T-45',
      onSelectTask: () => undefined,
      onOpenBoard: () => undefined,
    })
    const initialCollapsible = findTimelineCollapsible(initialTree)
    expect(initialCollapsible?.props.open).toBe(true)
    expect(initialCollapsible?.props.description).toBe('T-45 · work 1/5')

    // User collapses "Task timeline"
    const onToggle = initialCollapsible!.props.onVscCollapsibleToggle as (e: { detail: { open: boolean } }) => void
    expect(typeof onToggle).toBe('function')
    onToggle({ detail: { open: false } })

    // Live updates arrive: stage advances, new timeline event, new worker step, new chat item, new task
    const afterUpdateTree = renderStateful(slots, {
      view: makeLiveView({ stage: 'tests', extraEvent: 'running test suite', extraTask: true }),
      chat: [{ key: 'c-new', who: 'lead', atMs: 1_700_000_006_000, text: 'T-45 moved to tests.' }],
      steps: { 'cursor-1': [{ atMs: 1_700_000_006_000, kind: 'tool', tool: 'shell', status: 'running', text: 'bun test' }] },
      selectedTaskId: 'T-45',
      onSelectTask: () => undefined,
      onOpenBoard: () => undefined,
    })
    const afterUpdateCollapsible = findTimelineCollapsible(afterUpdateTree)
    expect(afterUpdateCollapsible?.props.open).toBe(false)
    expect(afterUpdateCollapsible?.props.description).toBe('T-45 · tests 4/5')

    // User explicitly re-expands "Task timeline", and it stays open across another live update
    ;(afterUpdateCollapsible!.props.onVscCollapsibleToggle as (e: { detail: { open: boolean } }) => void)({ detail: { open: true } })
    const reExpandedTree = renderStateful(slots, {
      view: makeLiveView({ stage: 'tests', extraEvent: 'all checks passed', extraTask: true }),
      chat: [],
      steps: {},
      selectedTaskId: 'T-45',
      onSelectTask: () => undefined,
      onOpenBoard: () => undefined,
    })
    expect(findTimelineCollapsible(reExpandedTree)?.props.open).toBe(true)

    // T-1753: the Now work pane has no inline task timeline any more (a task click opens it on the board)
    const views = WorkViews({
      view: makeLiveView({ stage: 'tests', extraEvent: 'live refresh', extraTask: true }),
      steps: { 'cursor-1': [{ atMs: 1_700_000_010_000, kind: 'status', text: 'running' }] },
      focus: null,
      onSay: () => undefined,
      onTask: () => undefined,
    })
    expect(findTimelineCollapsible(views)).toBeUndefined()
  })

  test('timeline styles follow DESIGN.md theme tokens and high-contrast border conventions', async () => {
    const css = await webviewCss('timeline.css')
    expect(unThemedColourLiterals(css)).toEqual([])
    expect(css).not.toContain('.task-strip')
    expect(css).toContain('.stage-stepper')
    expect(css).toContain('.vtimeline')
    expect(css).toContain('var(--vscode-contrastBorder,')
    expect(css).toContain('var(--vscode-contrastActiveBorder,')
  })
})

describe('multi-turn lead chat isolation', () => {
  test('addStep keeps turn boundaries intact, coalesces consecutive running statuses, and scopes tool callIds to the current turn', () => {
    let steps: PanelStep[] = []
    for (const s of [
      { atMs: 100, kind: 'status', text: 'running' },
      { atMs: 101, kind: 'status', text: 'running' },
      { atMs: 110, kind: 'tool', tool: 'read', callId: 'c1', status: 'completed', text: 'turn1.ts' },
      { atMs: 120, kind: 'text', text: 'Turn 1 reply.' },
      { atMs: 200, kind: 'status', text: 'running' },
      { atMs: 201, kind: 'status', text: 'running' },
      { atMs: 210, kind: 'text', text: 'Turn 2 ' },
      { atMs: 211, kind: 'text', text: 'starts.' },
      { atMs: 220, kind: 'tool', tool: 'read', callId: 'c1', status: 'completed', text: 'turn2.ts' },
      { atMs: 230, kind: 'text', text: 'Turn 2 reply.' },
    ] as PanelStep[])
      steps = addStep(steps, s)

    expect(steps.filter(s => s.kind === 'status' && s.text === 'running').map(s => s.atMs)).toEqual([101, 201])
    expect(turnSteps(steps).map(s => [s.kind, s.text])).toEqual([
      ['text', 'Turn 2 starts.'],
      ['tool', 'turn2.ts'],
      ['text', 'Turn 2 reply.'],
    ])
    // Turn 1's tool call with the same callId was preserved rather than overwritten by Turn 2
    expect(steps.filter(s => s.kind === 'tool').map(s => s.text)).toEqual(['turn1.ts', 'turn2.ts'])
  })

  test('liveTurnSteps and LiveTurn never replay prior turns before or after Turn 2 starts', async () => {
    const { LiveTurn, liveTurnSteps } = await loadChat()
    const chat: ChatItem[] = [
      { key: '1', who: 'owner', text: 'Prompt 1', atMs: 100 },
      { key: '2', who: 'lead', text: 'Turn 1 reply', atMs: 200 },
      { key: '3', who: 'owner', text: 'Prompt 2', atMs: 300 },
    ]
    const priorOnly: PanelStep[] = [
      { atMs: 100, kind: 'status', text: 'running' },
      { atMs: 150, kind: 'text', text: 'Turn 1 reply' },
    ]
    // Even before Turn 2 emits status:running, LiveTurn must not replay Turn 1
    expect(liveTurnSteps(chat, priorOnly)).toEqual([])

    // Once Turn 2 starts and streams steps, only Turn 2's steps appear
    const withTurn2: PanelStep[] = [
      ...priorOnly,
      { atMs: 305, kind: 'status', text: 'running' },
      { atMs: 310, kind: 'tool', tool: 'read', callId: 'r1', status: 'running', text: 'chat.tsx' },
      { atMs: 320, kind: 'text', text: 'Turn 2 partial' },
    ]
    const turn2 = liveTurnSteps(chat, withTurn2)
    expect(turn2.map(s => [s.kind, s.text])).toEqual([
      ['tool', 'chat.tsx'],
      ['text', 'Turn 2 partial'],
    ])
    const html = renderToHtml(LiveTurn({ steps: withTurn2 }))
    expect(html).toContain('Turn 2 partial')
    expect(html).not.toContain('Turn 1 reply')
  })

  test('workOf and ChatLine render only the current turn and never duplicate c.text', async () => {
    const { ChatLine, workOf } = await loadChat()
    // Defense-in-depth: even if steps contain a prior turn before status:running, only the newest turn renders
    const html = renderToHtml(
      ChatLine({
        c: {
          key: 'c-turn2',
          who: 'lead',
          text: 'Turn 2 reply.',
          atMs: 500,
          steps: [
            { atMs: 100, kind: 'status', text: 'running' },
            { atMs: 120, kind: 'text', text: 'Turn 1 reply.' },
            { atMs: 300, kind: 'status', text: 'running' },
            { atMs: 320, kind: 'tool', tool: 'read', callId: 'r1', status: 'completed', text: 'a.ts' },
            { atMs: 340, kind: 'text', text: 'Turn 2 reply.' },
          ],
        },
      }),
    )
    expect(html).not.toContain('Turn 1 reply.')
    expect(html.split('Turn 2 reply.').length - 1).toBe(1)

    // If a turn spoke before a tool call and ended with no text after the tool, c.text is not duplicated in work
    const toolLast = workOf(
      [
        { atMs: 10, kind: 'text', text: 'All done.' },
        { atMs: 20, kind: 'tool', tool: 'bash', callId: 'b1', status: 'completed', text: 'npm test' },
      ],
      'All done.',
    )
    expect(toolLast.work.map(s => [s.kind, s.text])).toEqual([['tool', 'npm test']])
    expect(toolLast.said).toBe('')
  })
})

describe('extension chat busy-state composer controls', () => {
  const baseLeadChatProps = {
    chat: [] as ChatItem[],
    news: [] as PanelNews[],
    lanes: [] as PanelLane[],
    lead: [] as PanelStep[],
    settings: { mode: 'agent' as const },
    models: [] as ModelInfo[],
    slash: [] as SlashItem[],
    agents: { list: [], current: 'cursor' },
    onSay: () => undefined,
    onTask: () => undefined,
  }

  test('busy with draft shows Steer (queue: false), Queue (queue: true), and Stop (preserves draft) through LeadChat', async () => {
    const { LeadChat } = await loadChat()
    askCalls.length = 0
    tellCalls.length = 0
    sendCalls.length = 0
    lastOnNew = undefined

    composerText = 'Focus on the flaky test first'
    const tree = LeadChat({ ...baseLeadChatProps, busy: true, ready: true })
    const html = renderToHtml(tree)
    expect(html).toContain('data-action="steer"')
    expect(html).toContain('data-action="queue"')
    expect(html).toContain('data-action="stop"')
    expect(html).not.toContain('data-action="send"')
    expect(html).toContain('Steer')
    expect(html).toContain('Queue')
    expect(html).toContain('codicon-send')
    expect(html).toContain('codicon-clock')
    expect(html).not.toContain('codicon-debug-step-into')
    expect(html).not.toContain('codicon-history')
    expect(html).toContain('codicon-debug-stop')
    expect(html).toContain('Stop the lead (Esc)')
    expect(html).not.toContain('composer-hint')
    expect(html).not.toContain('Shift+Enter')

    const stopBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'stop')
    const queueBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'queue')
    const steerBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'steer')
    expect(stopBtn?.props.type).toBe('button')
    expect(queueBtn?.props.type).toBe('button')
    expect(steerBtn?.props.type).toBe('button')
    expect(queueBtn?.props.disabled).toBe(false)
    expect(steerBtn?.props.disabled).toBe(false)
    // T-2149: Steer is the send icon (now), Queue the clock (later); each keeps its aria-label and title, the word sits in .composer-btn-word
    const btnHtml = (b: typeof steerBtn) => renderToHtml(b as never)
    expect(btnHtml(steerBtn)).toMatch(/aria-label="Steer the lead"[^]*codicon-send[^]*class="composer-btn-word">Steer</)
    expect(btnHtml(queueBtn)).toMatch(/aria-label="Queue message"[^]*codicon-clock[^]*class="composer-btn-word">Queue</)
    expect(`${steerBtn?.props.className} | ${queueBtn?.props.className}`).toBe('composer-btn primary | composer-btn secondary')
    const chatCss = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/chat.css'), 'utf8')
    const phoneCss = chatCss.slice(chatCss.indexOf('@media (max-width: 480px) and (pointer: coarse)'))
    expect(/\n {2}\.composer-btn-word \{([^}]*)\}/.exec(phoneCss)?.[1] ?? '').toContain('display: none')

    // Clicking Stop sends lead-stop and keeps the owner's draft intact
    ;(stopBtn!.props.onClick as () => void)()
    expect(tellCalls).toEqual([{ type: 'lead-stop' }])
    expect(composerText).toBe('Focus on the flaky test first')
    expect(sendCalls).toEqual([])

    // Clicking Queue sends with queue: true
    ;(queueBtn!.props.onClick as () => void)()
    expect(sendCalls).toEqual(['Focus on the flaky test first'])
    expect(askCalls).toEqual([{ type: 'send', text: 'Focus on the flaky test first', queue: true }])

    // Subsequent Steer sends without queue: true (queueNext was cleanly reset and explicitly set to false)
    composerText = 'Also check high-contrast borders'
    ;(steerBtn!.props.onClick as () => void)()
    expect(askCalls[1]).toEqual({ type: 'send', text: 'Also check high-contrast borders' })
    expect(Boolean(askCalls[1]?.queue)).toBe(false)
  })

  test('busy with draft disables Steer and Queue when !ready while keeping Stop active', async () => {
    const { Composer } = await loadChat()
    tellCalls.length = 0
    sendCalls.length = 0
    lastOnNew = undefined
    composerText = 'Draft while reconnecting'
    const queueNext = { current: false }
    const tree = Composer({
      ready: false,
      busy: true,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: [],
      queueNext,
      resetHistory: { current: null },
      onSay: () => undefined,
    })

    const steerBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'steer')
    const queueBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'queue')
    const stopBtn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'stop')
    expect(steerBtn?.props.disabled).toBe(true)
    expect(queueBtn?.props.disabled).toBe(true)
    expect(stopBtn?.props.disabled).toBeUndefined()

    ;(steerBtn!.props.onClick as () => void)()
    ;(queueBtn!.props.onClick as () => void)()
    expect(sendCalls).toEqual([])

    ;(stopBtn!.props.onClick as () => void)()
    expect(tellCalls).toEqual([{ type: 'lead-stop' }])
    expect(composerText).toBe('Draft while reconnecting')
  })

  test('busy with empty input shows disabled Steer and Queue alongside active Stop; idle shows normal Send and no hint footer', async () => {
    const { Composer } = await loadChat()
    tellCalls.length = 0
    sendCalls.length = 0
    lastOnNew = undefined

    composerText = ''
    const busyEmptyTree = Composer({
      ready: true,
      busy: true,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: [],
      queueNext: { current: false },
      resetHistory: { current: null },
      onSay: () => undefined,
    })
    const busyEmptyHtml = renderToHtml(busyEmptyTree)
    expect(busyEmptyHtml).toContain('data-action="stop"')
    expect(busyEmptyHtml).toContain('codicon-debug-stop')
    expect(busyEmptyHtml).toContain('data-action="steer"')
    expect(busyEmptyHtml).toContain('data-action="queue"')
    expect(busyEmptyHtml).toContain('Steer')
    expect(busyEmptyHtml).toContain('Queue')
    expect(busyEmptyHtml).not.toContain('data-action="send"')
    expect(busyEmptyHtml).not.toContain('composer-hint')

    const steerEmpty = findVNode(busyEmptyTree, v => v.type === 'button' && v.props['data-action'] === 'steer')
    const queueEmpty = findVNode(busyEmptyTree, v => v.type === 'button' && v.props['data-action'] === 'queue')
    const stopBtn = findVNode(busyEmptyTree, v => v.type === 'button' && v.props['data-action'] === 'stop')
    expect(steerEmpty?.props.disabled).toBe(true)
    expect(queueEmpty?.props.disabled).toBe(true)
    expect(stopBtn?.props.disabled).toBeUndefined()

    ;(steerEmpty!.props.onClick as () => void)()
    ;(queueEmpty!.props.onClick as () => void)()
    expect(sendCalls).toEqual([])

    ;(stopBtn!.props.onClick as () => void)()
    expect(tellCalls).toEqual([{ type: 'lead-stop' }])

    // Idle state shows normal Send button (disabled when empty, enabled with draft) and no composer-hint footer
    const idleEmptyTree = Composer({
      ready: true,
      busy: false,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: [],
      queueNext: { current: false },
      resetHistory: { current: null },
      onSay: () => undefined,
    })
    const idleEmptyHtml = renderToHtml(idleEmptyTree)
    expect(idleEmptyHtml).toContain('data-action="send"')
    expect(idleEmptyHtml).toContain('codicon-arrow-up')
    expect(idleEmptyHtml).not.toContain('data-action="steer"')
    expect(idleEmptyHtml).not.toContain('data-action="queue"')
    expect(idleEmptyHtml).not.toContain('data-action="stop"')
    expect(idleEmptyHtml).not.toContain('composer-hint')
    expect(idleEmptyHtml).not.toContain('Shift+Enter')
    const sendEmpty = findVNode(idleEmptyTree, v => v.type === 'button' && v.props['data-action'] === 'send')
    expect(sendEmpty?.props.disabled).toBe(true)

    composerText = 'Ready to send'
    const idleDraftTree = Composer({
      ready: true,
      busy: false,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: [],
      queueNext: { current: false },
      resetHistory: { current: null },
      onSay: () => undefined,
    })
    const sendDraft = findVNode(idleDraftTree, v => v.type === 'button' && v.props['data-action'] === 'send')
    expect(sendDraft?.props.disabled).toBe(false)
  })

  test('keyboard shortcuts keep working while busy (Enter steers, Alt+Enter queues, Esc stops only when slash closed)', async () => {
    const { Composer } = await loadChat()
    tellCalls.length = 0
    composerText = 'Hello lead'
    const queueNext = { current: false }
    const tree = Composer({
      ready: true,
      busy: true,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      history: [],
      queueNext,
      resetHistory: { current: null },
      onSay: () => undefined,
    })
    const inputNode = findVNode(tree, v => v.type === 'textarea' && v.props.id === 'composer')
    const onKeyDown = inputNode!.props.onKeyDown as (e: Record<string, unknown>) => void

    const fire = (key: string, opts: { altKey?: boolean; shiftKey?: boolean; slashOpen?: boolean } = {}) => {
      let prevented = false
      onKeyDown({
        key,
        defaultPrevented: false,
        altKey: opts.altKey ?? false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: opts.shiftKey ?? false,
        nativeEvent: { isComposing: false },
        currentTarget: {
          value: composerText,
          selectionStart: composerText.length,
          selectionEnd: composerText.length,
          closest: () => ({ querySelector: () => (opts.slashOpen ? {} : null) }),
          getAttribute: () => null,
        },
        preventDefault: () => {
          prevented = true
        },
      })
      return prevented
    }

    fire('Enter', { altKey: true })
    expect(queueNext.current).toBe(true)

    fire('Enter')
    expect(queueNext.current).toBe(false)

    // Shift+Enter newline does not queue
    fire('Enter', { altKey: true, shiftKey: true })
    expect(queueNext.current).toBe(false)

    // Esc does not stop while slash menu is open, and stops when closed
    expect(fire('Escape', { slashOpen: true })).toBe(false)
    expect(tellCalls).toEqual([])
    expect(fire('Escape', { slashOpen: false })).toBe(true)
    expect(tellCalls).toEqual([{ type: 'lead-stop' }])
  })

  test('composer CSS uses VS Code button tokens, preview supports ?busy=1, and editor bundle is in sync', async () => {
    const [css, fake, builtCss, builtJs] = await Promise.all([
      webviewCss('chat.css'),
      readFile(resolve(root, 'src/hosts/vscode/extension/preview/fake.ts'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.css'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.js'), 'utf8'),
    ])

    expect(unThemedColourLiterals(css)).toEqual([])
    expect(css).toMatch(/\.composer-btn\.primary\s*\{[^}]*--vscode-button-foreground[^}]*--vscode-button-background/s)
    expect(css).toMatch(/\.composer-btn\.primary:hover:not\(:disabled\)\s*\{[^}]*--vscode-button-hoverBackground/s)
    expect(css).toMatch(/\.composer-btn\.secondary\s*\{[^}]*--vscode-button-secondaryForeground[^}]*--vscode-button-secondaryBackground/s)
    expect(css).toMatch(/\.composer-btn\.secondary:hover:not\(:disabled\)\s*\{[^}]*--vscode-button-secondaryHoverBackground/s)

    expect(fake).toContain("get('busy')")
    expect(css).not.toContain('.composer-hint')
    expect(builtCss).toContain('.composer-btn')
    expect(builtCss).toContain('.composer-stop')
    expect(builtCss).not.toContain('.composer-hint')
    expect(builtJs).toContain('data-action')
    expect(builtJs).toContain('Steer')
    expect(builtJs).toContain('Queue')
    expect(builtJs).not.toContain('composer-hint')
    expect(builtJs).not.toContain('Shift+Enter')
  })
})

describe('extension views report_result surfacing (done / partial / blocked)', () => {
  const RESULTS: PanelReportResult[] = ['done', 'partial', 'blocked']
  const EXPECTED_ICON: Record<PanelReportResult, string> = {
    done: 'codicon-pass',
    partial: 'codicon-warning',
    blocked: 'codicon-error',
  }

  const mkTask = (id: string, reportResult?: PanelReportResult, extra: Partial<PanelTask> = {}): PanelTask => ({
    id,
    title: `Task ${id}`,
    status: 'review',
    word: 'ready for review',
    kind: 'feature',
    role: 'general',
    attempts: 1,
    needsYou: true,
    done: `Summary for ${id}`,
    actions: [{ id: 'approve', label: 'Approve', primary: true }],
    sessions: [],
    ...(reportResult ? { reportResult } : {}),
    ...extra,
  })

  const mkNeed = (id: string, reportResult?: PanelReportResult, kind: PanelNeed['kind'] = 'review'): PanelNeed => ({
    id,
    kind,
    title: `Need ${id}`,
    meta: '1 file · 1m',
    choices: [],
    actions: [{ id: 'approve', label: 'Approve', primary: true }],
    ...(reportResult ? { reportResult } : {}),
  })

  const mkLane = (id: string, running: boolean, reportResult?: PanelReportResult): PanelLane => ({
    id,
    title: `Lane ${id}`,
    kind: 'feature',
    stations: ['work', 'check', 'tests', 'done'],
    at: running ? 0 : 3,
    skipped: [],
    sinceMs: Date.now() - 60_000,
    tryNo: 1,
    tries: 3,
    agent: running,
    ...(running ? {} : { doneMs: Date.now() - 10_000 }),
    ...(reportResult ? { reportResult } : {}),
  })

  const mkView = (tasks: PanelTask[], needs: PanelNeed[] = [], lanes: PanelLane[] = []): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: { needs: needs.length, running: lanes.filter(l => l.doneMs === undefined).length, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      needs,
      lanes,
      next: [],
      tasks,
      news: [],
      scouts: [],
      orgMem: { file: '.symcc/org-mem.md', max: 100, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
    }) as PanelView

  test('T-1782: WorkerReport words the report as a report, and NewsLine never shows it', async () => {
    const { WorkerReport, NewsLine } = await loadChat()

    expect(renderToHtml(WorkerReport({ result: undefined }))).toBe('')

    for (const r of RESULTS) {
      const html = renderToHtml(WorkerReport({ result: r, task: { status: 'doing', word: 'test' } }))
      expect(html).toContain(`data-report-result="${r}"`)
      expect(html).toContain(`result-${r}`)
      expect(html).toContain(EXPECTED_ICON[r])
      expect(html).toContain(`>Worker's report: ${r} (its part; the task now: test)<`)
      expect(html).not.toContain('reported')
      // a task that is done: just the report
      expect(renderToHtml(WorkerReport({ result: r, task: { status: 'done', word: 'done' } }))).toContain(`>Worker's report: ${r}<`)

      const newsHtml = renderToHtml(
        NewsLine({ n: { key: `T-1:0:done`, atMs: 1, task: 'T-1', title: 'Update API', tone: 'good', kind: 'done', text: 'ready for review', reportResult: r } }),
      )
      expect(newsHtml).not.toContain('data-report-result')
      expect(newsHtml).not.toContain('reported')
    }
  })

  test('T-1782: a task row and its headings never show the report; its Details does, once', async () => {
    const { pages } = await loadViews()
    const { matchesTaskFilter, Board, TaskBody } = pages
    const tDone = mkTask('T-1', 'done')
    const tPartial = mkTask('T-2', 'partial')
    const tBlocked = mkTask('T-3', 'blocked', { status: 'failed', word: 'failed' })
    const tPlain = mkTask('T-4', undefined)
    const tasks = [tDone, tPartial, tBlocked, tPlain]

    expect(tasks.filter(t => matchesTaskFilter(t, 'partial')).map(t => t.id)).toEqual(['T-2'])
    expect(tasks.filter(t => matchesTaskFilter(t, 'BLOCKED')).map(t => t.id)).toEqual(['T-3'])

    const boardHtml = renderToHtml(Board({ view: mkView(tasks), steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    expect(boardHtml).not.toContain('data-report-result')
    expect(boardHtml).not.toContain('reported')

    for (const [task, r] of [
      [tDone, 'done'],
      [tPartial, 'partial'],
      [tBlocked, 'blocked'],
    ] as const) {
      const html = renderToHtml(TaskBody({ task, steps: {}, onSay: () => undefined, onTask: () => undefined }))
      expect(html.split(`data-report-result="${r}"`).length - 1).toBe(1)
      const facts = html.slice(html.indexOf('class="facts"'))
      expect(facts).toContain(`data-report-result="${r}"`)
      expect(facts).toContain(`Worker's report: ${r} (its part; the task now: ${task.word})`)
      expect(html).not.toContain('reported')
    }
    // blocked keeps its error tone
    expect(renderToHtml(TaskBody({ task: tBlocked, steps: {}, onSay: () => undefined, onTask: () => undefined }))).toContain('result-pill result-blocked')

    const plainHtml = renderToHtml(TaskBody({ task: tPlain, steps: {}, onSay: () => undefined, onTask: () => undefined }))
    expect(plainHtml).not.toContain('data-report-result')
  })

  test('T-1782: Now rows and lanes never show the report; the need body does', async () => {
    const { pages } = await loadViews()
    const { NeedItem, NeedBody, LaneRow } = pages

    for (const r of RESULTS) {
      const need = mkNeed(`T-${r}`, r, r === 'blocked' ? 'failed' : 'review')
      const itemHtml = renderToHtml(NeedItem({ need, first: false, onSay: () => undefined, onTask: () => undefined }))
      expect(itemHtml).not.toContain('data-report-result')
      expect(itemHtml).not.toContain('reported')

      const bodyHtml = renderToHtml(NeedBody({ need, onSay: () => undefined, onTask: () => undefined }))
      expect(bodyHtml).toContain(`data-report-result="${r}"`)
      expect(bodyHtml).toContain(`Worker's report: ${r}`)

      for (const running of [true, false]) {
        const laneHtml = renderToHtml(LaneRow({ lane: mkLane(`L-${r}`, running, r), onSay: () => undefined, onTask: () => undefined }))
        expect(laneHtml).not.toContain('data-report-result')
        expect(laneHtml).not.toContain('reported')
      }
    }
  })

  test("T-2022: a lane takes the focus only from Back; a Needs-you click on a task that also has a lane stays on its need", async () => {
    const { pages } = await loadViews()
    const { LaneRow } = pages
    const lane = mkLane('T-5', true, 'done')
    const html = (focus: { id: string; seq?: number; back?: boolean } | null) => renderToHtml(LaneRow({ lane, focus, onSay: () => undefined, onTask: () => undefined }))
    expect(html({ id: 'T-5', seq: 1 })).not.toMatch(/class="lane[^"]*focused"/)
    expect(html(null)).not.toMatch(/class="lane[^"]*focused"/)
    expect(html({ id: 'T-6', seq: 2, back: true })).not.toMatch(/class="lane[^"]*focused"/)
    expect(html({ id: 'T-5', seq: 3, back: true })).toMatch(/class="lane[^"]*focused"/)
    const src = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/now-lanes.tsx'), 'utf8')
    expect(src).not.toContain('scrollIntoView')
  })

  test('T-1933: an open need shows its whole long question, wrapped, with its options below it', async () => {
    const { pages } = await loadViews()
    const { NeedItem } = pages
    const question = `Should the worker change ${'src/hosts/vscode/extension/webview/a-very-long-path-without-any-spaces/'.repeat(3)} as well? ${'It would touch several files and the tests that cover them. '.repeat(6)}The end.`
    expect(question.length).toBeGreaterThan(400)
    const need: PanelNeed = { id: 'T-5', kind: 'asks', title: question, meta: 'T-5 · question from the worker', choices: ['Yes', 'No', 'Answer…'], actions: [] }
    const html = renderToHtml(NeedItem({ need, first: true, onSay: () => undefined, onTask: () => undefined }))
    expect(html).toContain('need is-asks open')
    expect(html).toContain('The end.')
    expect(html).toContain(`<span class="title">${question}</span>`)
    expect(html.indexOf('>Yes<')).toBeGreaterThan(html.indexOf('The end.'))

    const css = (await webviewCss('now.css')).replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = css.match(/\.need\.open > \.row \.title \{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('overflow-wrap: anywhere')
    expect(rule).toContain('white-space: pre-wrap')
    expect(rule).toContain('text-overflow: clip')
    expect(css).toMatch(/\.need\.open > \.row \{[^}]*white-space: normal/)
  })

  test('T-1782: a running task whose worker reported done never says done on Board, Now or the sidebar; a done task does', async () => {
    const { pages, sidebar } = await loadViews()
    const { TaskRow, LaneRow } = pages
    const running = mkTask('T-9', 'done', { status: 'doing', word: 'test', needsYou: false, done: undefined, actions: [] })
    const rowHtml = renderToHtml(TaskRow({ task: running, focus: null, onOpen: () => undefined }))
    expect(rowHtml).toContain('is-doing')
    expect(rowHtml).toContain('<span class="row-end">test</span>')
    expect(rowHtml).not.toContain('>done<')
    expect(rowHtml).not.toContain('reported')

    const laneHtml = renderToHtml(LaneRow({ lane: mkLane('T-9', true, 'done'), onSay: () => undefined, onTask: () => undefined }))
    expect(laneHtml).not.toContain('reported')
    const view = mkView([], [mkNeed('T-1', 'done')], [mkLane('T-9', true, 'done')])
    for (const html of [renderToHtml(sidebar.Running({ view })), renderToHtml(sidebar.Needs({ view }))]) {
      expect(html).not.toContain('data-report-result')
      expect(html).not.toContain('reported')
    }

    const finished = mkTask('T-10', 'done', { status: 'done', word: 'done', needsYou: false, actions: [] })
    const doneHtml = renderToHtml(TaskRow({ task: finished, focus: null, onOpen: () => undefined }))
    expect(doneHtml).toContain('is-done')
    expect(doneHtml).toContain('<span class="row-end">done</span>')
  })

  test('result pill CSS uses theme tokens only, DESIGN.md & preview/fake.ts document/demo all values, and editor bundle is rebuilt', async () => {
    const [css, design, fake, builtCss, builtJs] = await Promise.all([
      webviewCss('styles.css'),
      readFile(resolve(root, 'src/hosts/vscode/extension/DESIGN.md'), 'utf8'),
      readFile(resolve(root, 'src/hosts/vscode/extension/preview/fake.ts'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.css'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.js'), 'utf8'),
    ])

    expect(unThemedColourLiterals(css)).toEqual([])
    expect(css).toContain('.result-pill')
    expect(css).toContain('.result-done')
    expect(css).toContain('.result-partial')
    expect(css).toContain('.result-blocked')

    expect(design).toContain('result-pill')
    expect(fake).toContain("reportResult: 'done'")
    expect(fake).toContain("reportResult: 'partial'")
    expect(fake).toContain("reportResult: 'blocked'")

    expect(builtCss).toContain('.result-pill')
    expect(builtCss).toContain('.result-blocked')
    expect(builtJs).toContain('data-report-result')
    expect(builtJs).toContain("Worker's report:")
  })
})

describe('T-1840: the web board (no editor behind it) says where the editor-only settings are set', () => {
  const editorSettings = {
    agents: 'cursor',
    workerAgents: '',
    leadModel: '',
    workerModel: '',
    proxy: '',
    notify: true,
    pluginPath: '',
    nodePath: '',
    source: 'auto',
    'safety.toolList': true,
    'safety.checkCalls': true,
    'safety.undoCheck': true,
    'safety.sandbox': false,
    'safety.sandboxWritable': [],
  }
  const ctxWith = (editor: Record<string, unknown> | null) =>
    ({
      view: {
        on: true,
        needs: [],
        lanes: [],
        tasks: [],
        scouts: [],
        counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
        news: [],
        settings: {
          root: '/repo',
          workspace: false,
          groups: [],
          roles: [],
          kinds: [],
          projects: [],
          agents: { id: 'cursor', name: 'Cursor' },
          workerAgents: { id: 'cursor', name: 'Cursor' },
          safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] },
        },
      },
      lead: { settings: { mode: 'agent' }, models: [], modelsByAgent: { cursor: [] }, slash: [], agents: { current: 'cursor', list: [{ id: 'cursor', name: 'Cursor' }] } },
      editor,
      engine: { state: 'ready', restarts: 0 },
      restarting: false,
      restarted: () => undefined,
      onSay: () => undefined,
      onPage: () => undefined,
      goTo: () => undefined,
      show: () => true,
    }) as never
  const web = { version: '1.0.0', settings: editorSettings, folders: ['/repo'], symcc: { version: '1.0.0', from: 'web', root: '/symcc' }, web: true }
  const oldExtension = { version: '0.9.0', settings: editorSettings, folders: ['/repo'] }

  async function machineHtml(ctx: never): Promise<string> {
    const [settingsMod, safetyMod, controlsMod] = await Promise.all([import('../extension/webview/settings'), import('../extension/webview/settings-scouts-safety'), import('../extension/webview/settings-controls')])
    return [
      renderToHtml(settingsMod.AgentsPart({ ctx })),
      renderToHtml(safetyMod.AdvancedPart({ ctx })),
      renderToHtml(safetyMod.AlertsPart({ ctx, group: undefined })),
      ...controlsMod.SAFETY.map(x => renderToHtml(safetyMod.SafetyItem({ ctx, x }))),
    ].join('\n')
  }

  test('T-1843: with the web-board flag, Models says the keys come from the environment, takes no key, and no "Update the extension"', async () => {
    await loadChat()
    const { ModelsPart } = await import('../extension/webview/settings-models')
    const html = renderToHtml(ModelsPart({ ctx: ctxWith({ ...web, models: { providers: [{ id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', models: [] }], keys: ['openai'] } }) }))
    expect(html).toContain("Keys are never typed in the browser: the web board's agents read them from the environment it was started in")
    expect(html).toContain('ANTHROPIC_API_KEY')
    expect(html).toContain('Your own model providers are set in the symcc extension in VS Code or Cursor.')
    // no field takes a key (or anything else) here
    for (const control of ['<input', '<vscode-textfield', 'type="password"', 'API key']) expect(html).not.toContain(control)
    expect(html).not.toContain('Update the extension')
  })

  test('without the flag and without models, VS Code still says "Update the extension"', async () => {
    await loadChat()
    const { ModelsPart } = await import('../extension/webview/settings-models')
    const html = renderToHtml(ModelsPart({ ctx: ctxWith(oldExtension) }))
    expect(html).toContain('Update the extension to run the lead and the agents on your own models.')
    expect(html).not.toContain('VS Code or Cursor')
  })

  test('T-1843: with the web-board flag, its own machine settings have their controls; only the editor-only ones say "set in VS Code or Cursor"', async () => {
    await loadChat()
    const html = await machineHtml(ctxWith(web))
    // the agents, the models, the Node and safety are the web board's own: their controls are there
    for (const id of ['machine-agents', 'machine-workerAgents', 'machine-leadModel', 'machine-workerModel', 'machine-nodePath']) expect(html).toContain(id)
    expect(html).toContain('aria-label="Lead agents"')
    expect(html).toContain('aria-label="Node path"')
    expect(html).not.toContain('Set in the symcc extension in VS Code or Cursor. <code>symcc.agents</code>')
    expect(html).not.toContain('Set in the symcc extension in VS Code or Cursor. <code>symcc.safety.')
    // which symcc runs and editor notifications stay the editor's
    expect(html).toContain('Set in the symcc extension in VS Code or Cursor. <code>symcc.notify</code>')
    for (const control of ['Show log', 'Open in VS Code Settings', 'Choose…', 'Update<']) expect(html).not.toContain(control)
    expect(html).toContain('Restart symcc')
  })

  test('T-1987: a page bound to VS Code shows VS Code\'s settings read-only, each "set in VS Code", and never the proxy', async () => {
    await loadChat()
    const { BOUND_SET } = await import('../../web/web-words')
    const bound = { ...web, bound: 'proj', settings: { ...editorSettings, leadModel: 'opus', proxy: 'http://user:secret@corp-proxy.internal' } }
    const html = await machineHtml(ctxWith(bound))
    expect(html).toContain(BOUND_SET)
    expect(html).toContain('<code>opus</code>')
    // no control changes a setting here, the web board's own ones included (T-2038: the browser's own Appearance aside, which is no setting of VS Code's)
    // (T-2045: nor this browser's own "Sound on this device")
    const shown = html.replace(/<div class="set-item" id="settings-web-(appearance|sound)">[\s\S]*?<\/select>/g, '')
    expect(shown).not.toBe(html)
    for (const control of ['aria-label="Lead agents"', 'aria-label="Node path"', 'aria-label="Proxy"', '<vscode-checkbox', '<input', '<select', 'Choose…']) expect(shown).not.toContain(control)
    for (const secret of ['secret', 'corp-proxy.internal']) expect(html).not.toContain(secret)
    const { ModelsPart } = await import('../extension/webview/settings-models')
    const models = renderToHtml(ModelsPart({ ctx: ctxWith({ ...bound, models: { providers: [], keys: [] } }) }))
    expect(models).toContain(BOUND_SET)
    expect(models).not.toContain('<input')
    const unbound = await machineHtml(ctxWith(web))
    expect(unbound).not.toContain(BOUND_SET)
  })

  describe('T-2049: the Web board part', () => {
    const vscode = { version: '1.0.0', settings: editorSettings, folders: ['/repo'] }
    const on = (tabs: number) => ({
      on: true,
      since: Date.now(),
      links: ['http://127.0.0.1:5171/?t=tok123', 'http://192.168.1.20:5171/?t=tok123', 'https://sea-otter.trycloudflare.com/?t=tok123'],
      tabs,
      warning: 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.',
    })
    const advanced = async (editor: Record<string, unknown>) => {
      const { AdvancedPart } = await import('../extension/webview/settings-scouts-safety')
      return AdvancedPart({ ctx: ctxWith(editor) })
    }
    const labelled = (tree: Renderable, label: string) => findVNode(tree, v => v.props.children === label)

    test('off: it says Off with Start, and Start sends the bind message', async () => {
      await loadChat()
      const tree = await advanced({ ...vscode, webBoard: { on: false } })
      const html = renderToHtml(tree)
      expect(html).toContain('id="settings-web-board"')
      expect(html).toContain('Off')
      expect(html).toContain("Serves this window's own chat on the web")
      expect(html).not.toContain('Stop<')
      askCalls.length = 0
      ;(labelled(tree, 'Start')!.props.onClick as () => void)()
      expect(askCalls).toEqual([{ type: 'web-bind' }])
    })

    test('on: each link on its own line with Copy and Open, the tab count, Stop and the warning; Stop sends the stop message', async () => {
      await loadChat()
      const board = on(2)
      const tree = await advanced({ ...vscode, webBoard: board })
      const html = renderToHtml(tree)
      const { webSince } = await import('../extension/webview/settings-scouts-safety')
      expect(html).toContain(webSince(board.since))
      expect(html).toContain('2 browser tabs connected now')
      for (const [where, url] of [['This computer', board.links[0]], ['Wi-Fi / phone', board.links[1]], ['Anywhere', board.links[2]]]) {
        const line = findVNode(tree, v => v.type === 'li' && renderToHtml(v).includes(`<code class="set-path">${url}</code>`))!
        const row = renderToHtml(line)
        expect(row).toContain(where)
        expect(row).toContain('Copy')
        expect(findVNode(line, v => v.type === 'a' && v.props.href === url && v.props.children === 'Open')).toBeTruthy()
      }
      expect(html).toContain(board.warning)
      expect(html).not.toContain('Start<')
      askCalls.length = 0
      ;(labelled(tree, 'Stop')!.props.onClick as () => void)()
      expect(askCalls).toEqual([{ type: 'web-stop' }])
    })

    test('the tab count follows what the extension posts', async () => {
      await loadChat()
      expect(renderToHtml(await advanced({ ...vscode, webBoard: on(0) }))).toContain('No browser tab connected now')
      expect(renderToHtml(await advanced({ ...vscode, webBoard: on(1) }))).toContain('1 browser tab connected now')
      expect(renderToHtml(await advanced({ ...vscode, webBoard: on(3) }))).toContain('3 browser tabs connected now')
    })

    test('the web board page says it is the web board and offers no Start', async () => {
      await loadChat()
      for (const webBoard of [undefined, { on: false }]) {
        const html = renderToHtml(await advanced({ ...web, ...(webBoard ? { webBoard } : {}) }))
        expect(html).toContain('This page is the web board.')
        expect(html).not.toContain('Start<')
      }
      // an extension from before never posts the state: no part at all
      expect(renderToHtml(await advanced(oldExtension))).not.toContain('settings-web-board')
    })

    test('T-2137: the unbound web board on a laptop has New link in Settings › Web board, with no network problem; a bound one has none', async () => {
      await loadChat()
      const item = (html: string) => html.slice(html.indexOf('settings-web-board'), html.indexOf('settings-machine-proxy'))
      for (const webBoard of [undefined, { on: false }]) {
        const tree = await advanced({ ...web, ...(webBoard ? { webBoard } : {}) })
        expect(item(renderToHtml(tree))).toContain('New link<')
        expect(renderToHtml(tree)).toContain('Makes a new address; phones with the old one lose access.')
        askCalls.length = 0
        ;(labelled(tree, 'New link')!.props.onClick as () => void)()
        expect(askCalls).toEqual([])
      }
      boundFolder = 'proj'
      try {
        const html = renderToHtml(await advanced(web))
        expect(html).toContain('This page is the web board.')
        expect(html).not.toContain('New link')
      } finally {
        boundFolder = undefined
      }
      // VS Code's own panel is unchanged
      expect(renderToHtml(await advanced({ ...vscode, webBoard: on(1) }))).not.toContain('New link')
    })

    test('the search finds it', async () => {
      await loadChat()
      const { partsOf } = await import('../extension/webview/settings')
      const ctx = ctxWith({ ...vscode, webBoard: on(1) }) as unknown as { view: never; lead: never; editor: never }
      const entry = partsOf(ctx.view, ctx.editor, ctx.lead).find(p => p.id === 'advanced')!.entries[0]!
      expect(entry.key).toBe('web-board')
      for (const t of 'web board phone link copy browser'.split(' ')) expect(entry.words.includes(t)).toBe(true)
      const old = ctxWith(oldExtension) as unknown as { view: never; lead: never; editor: never }
      expect(partsOf(old.view, old.editor, old.lead).find(p => p.id === 'advanced')!.entries.some(e => e.key === 'web-board')).toBe(false)
    })
  })

  test('T-2038: the web board has an Appearance row (System, Dark, Light) under Board and alerts that sets the page\'s own; VS Code has none', async () => {
    await loadChat()
    const { AlertsPart } = await import('../extension/webview/settings-scouts-safety')
    const g = globalThis as { symccAppearance?: unknown }
    const was = g.symccAppearance
    const picked: string[] = []
    g.symccAppearance = { get: () => 'dark', set: (v: string) => (picked.push(v), v) }
    try {
      const html = renderToHtml(AlertsPart({ ctx: ctxWith(web), group: undefined }))
      expect(html).toContain('id="settings-web-appearance"')
      expect(html).toContain('aria-label="Appearance"')
      for (const label of ['System', 'Dark', 'Light']) expect(html).toContain(`>${label}<`)
      expect(html).toContain('value="dark"')
      const bound = renderToHtml(AlertsPart({ ctx: ctxWith({ ...web, bound: 'proj' }), group: undefined }))
      expect(bound).toContain('id="settings-web-appearance"')
      for (const editor of [{ ...web, web: undefined }, oldExtension, null]) {
        const vscode = renderToHtml(AlertsPart({ ctx: ctxWith(editor as never), group: undefined }))
        expect(vscode).not.toContain('settings-web-appearance')
        expect(vscode).not.toContain('Appearance')
      }
    } finally {
      g.symccAppearance = was
    }
  })

  test("T-2073: the web board leaves out the buttons a browser can't do: no window, terminal or file manager on the Worktrees page (Copy stays), no Open the log", async () => {
    await loadChat()
    const { Worktrees } = await import('../extension/webview/worktrees')
    const { NetworkCard } = await import('../extension/webview/screens')
    const tree = (web: boolean) => {
      const page = Worktrees({
        view: { dir: '.symcc', tasks: [], lanes: [] } as unknown as PanelView,
        steps: {},
        trees: { list: [{ path: '/repo/.symcc/worktrees/T-12', where: '.symcc/worktrees/T-12', kind: 'task', task: 'T-12', branch: 'symcc/x/T-12', head: 'abc', base: 'main', ahead: 1, behind: 0, files: [{ file: 'a.ts', added: 1, removed: 0 }], dirty: 1, untracked: 0, commits: [] }], atMs: Date.now() },
        onSay: () => undefined,
        onTask: () => undefined,
        web,
      })
      const row = findVNode(page, v => typeof v.type === 'function' && (v.type as { name?: string }).name === 'TreeRow')!
      // the row opened (its first state), so the Folder line and the actions below show too
      hookSlots = [true]
      hookIndex = 0
      try {
        return renderToHtml((row.type as (p: Record<string, unknown>) => Renderable)(row.props))
      } finally {
        hookSlots = null
      }
    }
    const dead = ['Open in a new window', 'Open a terminal here', 'Terminal here', 'Show it in the file manager']
    const vscode = tree(false)
    for (const word of [...dead, 'Copy the path']) expect([word, vscode.includes(word)]).toEqual([word, true])
    const web = tree(true)
    for (const word of dead) expect([word, web.includes(word)]).toEqual([word, false])
    expect(web).toContain('aria-label="Copy the path"')
    expect(web).toContain('Show its changes')
    // the network card: VS Code opens the log; the web board says where it is
    const problem = { text: 'It timed out.', proxy: '', service: 'Cursor' }
    expect(renderToHtml(NetworkCard({ problem, onSay: () => undefined, web: false }))).toContain('Open the log')
    const card = renderToHtml(NetworkCard({ problem, onSay: () => undefined, web: true }))
    expect(card).not.toContain('Open the log')
    expect(card).toContain('&lt;project&gt;/.symcc/web.log')
  })

  test('T-2103: the web board\'s network card has New link; after its confirm ("Phones with the old link lose access") it sends new-link and goes to the new link', async () => {
    await loadChat()
    const { NetworkCard, NewLink } = await import('../extension/webview/screens')
    const problem = { text: 'It timed out.', proxy: '', service: 'Cursor' }
    expect(renderToHtml(NetworkCard({ problem, onSay: () => undefined, web: true }))).toContain('New link')
    expect(renderToHtml(NetworkCard({ problem, onSay: () => undefined, web: false }))).not.toContain('New link')
    const went: string[] = []
    const said: string[] = []
    const was = askReply
    askReply = m => (m.type === 'new-link' ? 'http://127.0.0.1:51234/?token=new' : undefined)
    hookSlots = []
    const render = () => {
      hookIndex = 0
      return NewLink({ onSay: t => void said.push(t), go: to => void went.push(to) })
    }
    try {
      askCalls.length = 0
      const first = render()
      expect(renderToHtml(first)).not.toContain('lose access')
      ;(findVNode(first, v => v.props.children === 'New link')!.props.onClick as () => void)()
      // the button alone sends nothing: it asks first
      expect(askCalls).toEqual([])
      const asking = render()
      expect(renderToHtml(asking)).toContain('Phones with the old link lose access')
      ;(findVNode(asking, v => v.props.children === 'New link')!.props.onClick as () => void)()
      expect(askCalls).toEqual([{ type: 'new-link' }])
      await new Promise(done => setTimeout(done, 0))
      expect(went).toEqual(['http://127.0.0.1:51234/?token=new'])
      expect(said).toEqual([])
    } finally {
      hookSlots = null
      askReply = was
    }
  })

  test('T-2045: the web board has "Sound on this device" (on/off, kept in this browser, on by default) in Settings and the ⋯ menu; VS Code has none', async () => {
    await loadChat()
    const { AlertsPart } = await import('../extension/webview/settings-scouts-safety')
    const { DeviceSoundMenu } = await import('../extension/webview/chrome')
    const { DEVICE_SOUND_KEY, DEVICE_SOUND_LABEL } = await import('../../web/web-words')
    const g = globalThis as { localStorage?: unknown }
    const was = g.localStorage
    const store: Record<string, string> = {}
    g.localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) }
    try {
      const html = renderToHtml(AlertsPart({ ctx: ctxWith(web), group: undefined }))
      expect(DEVICE_SOUND_LABEL).toBe('Sound on this device')
      expect(html).toContain('id="settings-web-sound"')
      expect(html).toContain('aria-label="Sound on this device"')
      expect(html).toMatch(/id="settings-web-sound"[\s\S]*value="on"/)
      expect(renderToHtml(AlertsPart({ ctx: ctxWith({ ...web, bound: 'proj' }), group: undefined }))).toContain('id="settings-web-sound"')
      expect(renderToHtml(DeviceSoundMenu())).toContain('Sound on this device: on')
      store[DEVICE_SOUND_KEY] = 'off'
      expect(renderToHtml(DeviceSoundMenu())).toContain('Sound on this device: off')
      expect(renderToHtml(AlertsPart({ ctx: ctxWith(web), group: undefined }))).toMatch(/id="settings-web-sound"[\s\S]*value="off"/)
      for (const editor of [{ ...web, web: undefined }, oldExtension, null]) {
        const vscode = renderToHtml(AlertsPart({ ctx: ctxWith(editor as never), group: undefined }))
        expect(vscode).not.toContain('settings-web-sound')
        expect(vscode).not.toContain('Sound on this device')
      }
    } finally {
      g.localStorage = was
    }
  })

  test('T-1843: the web board says on its Settings page that it is a host of its own, where its settings are kept, and when a change counts', async () => {
    await loadChat()
    const { WEB_HOST_LINE } = await import('../extension/webview/settings')
    expect(WEB_HOST_LINE).toContain('a host of its own')
    expect(WEB_HOST_LINE).toContain('~/.symcc/web-settings.json')
    expect(WEB_HOST_LINE).toContain('a change restarts its symcc, so the next lead turn runs with it')
  })

  test('with the web-board flag, adding a project is the typed folder and name form, with no folder picker', async () => {
    await loadChat()
    const { AddProject } = await import('../extension/webview/settings-projects')
    const html = renderToHtml(AddProject({ ctx: ctxWith(web), start: { name: '', path: '' }, taken: () => false, busy: false, onAdd: () => undefined, onCancel: () => undefined, onPick: () => undefined }))
    expect(html).toContain('aria-label="Folder"')
    expect(html).not.toContain('Another…')
  })

  test('in VS Code the same machine settings keep their controls', async () => {
    await loadChat()
    const html = await machineHtml(ctxWith({ ...web, web: undefined, symcc: { version: '1.0.0', from: 'Claude Code', root: '/symcc' } }))
    expect(html).not.toContain('VS Code or Cursor')
    for (const control of ['<select', '<input', 'Show log', 'Open in VS Code Settings', 'Choose…']) expect(html).toContain(control)
  })

  describe("T-2050: the other clients' categories, one line per setting", () => {
    // the board's groups as the engine sends them: the real settingGroups of a board view (Workers holds no setting of its own)
    const boardView = { tasks: [], working: [], scouts: [], mode: 'auto', max_parallel: 3, max_minutes: 45, auto_retries: 2, archive_days: 14, open_on_start: true, notify_now: 'sound 2', notify_choices: ['sound 2', 'off'], on_here: true } as unknown as PaneView
    const groups = settingGroups(boardView)
    const tree = async (section?: string) => {
      await loadChat()
      const { SettingsPage } = await import('../extension/webview/settings')
      const ctx = ctxWith({ version: '1.0.0', settings: editorSettings, folders: ['/repo'], symcc: { version: '1.0.0', from: 'Claude Code', root: '/symcc' } }) as unknown as { view: PanelView; editor: never; lead: never }
      const view = { ...ctx.view, settings: { ...ctx.view.settings!, groups } } as PanelView
      return SettingsPage({ view, editor: ctx.editor, lead: ctx.lead, onSay: () => undefined, onPage: () => undefined, ...(section ? { section } : {}) }) as Renderable
    }
    const page = async (section?: string) => renderToHtml(await tree(section))
    const toc = (html: string) => [...html.matchAll(/<button type="button" class="set-toc-row([^"]*)" data-toc="([^"]+)"[^>]*><span>([^<]+)<\/span>/g)].map(m => `${m[1]!.includes('set-toc-sub') ? '  ' : ''}${m[2]}=${m[3]}`)

    test("the contents list is the other clients' categories in their order, then this page's own, each with its parts under it", async () => {
      expect(toc(await page())).toEqual([
        'work=Work',
        'checks=Checks before merging',
        'workers=Workers',
        '  roles=Roles',
        '  kinds=Task types',
        'alerts=Board and alerts',
        'projects-scouts=Projects and scouts',
        '  projects=Projects',
        '  scouts=Scouts',
        'editor=This editor',
        '  agents=Agents',
        '  models=Models',
        '  safety=Safety',
        '  advanced=Connection and advanced',
      ])
    })

    test('T-2071: the Workers heading shows its line from the real settingGroups, and the page has no empty Workers settings section', async () => {
      expect(groups.find(g => g.title === 'Workers')?.hint).toBe('The worker roles and the task types.')
      const html = await page()
      const at = html.indexOf('data-sec="workers"')
      const end = html.indexOf('<div class="set-cat"', at + 1)
      const workers = html.slice(at, end < 0 ? undefined : end)
      expect(at > 0).toBe(true)
      expect(workers).toMatch(/<span class="section-title">Workers<\/span>[\s\S]*?<div class="section-body"[^>]*><p class="set-hint">The worker roles and the task types\.<\/p>/)
      expect(html).not.toContain('group-workers')
      expect(html.split('>Workers<').length - 1).toBe(2) // once in the contents list, once as the heading
    })

    test("a select row's control sits on its label's line, on the right; a list editor stays under its label", async () => {
      const html = await page()
      const row = html.match(/<div class="set-item[^"]*" id="settings-board-mode">([\s\S]*?)<\/div><\/div><\/div>/)?.[1] ?? ''
      // one line: the label (and its help) on the left, then the control, in the same row element
      expect(row).toMatch(/^<div class="set-line"><div class="set-say">[\s\S]*Mode[\s\S]*Whether work runs, and whether finished work merges[\s\S]*<\/div><div class="set-ctl">[\s\S]*aria-label="Mode"/)
      for (const id of ['settings-board-checker', 'settings-board-notify', 'settings-machine-agents', 'settings-machine-safety-toolList']) expect(html).toMatch(new RegExp(`id="${id}"><div class="set-line"><div class="set-say">`))
      const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/settings.css'), 'utf8')
      expect(css).toMatch(/\.set-line\s*\{[^}]*display: flex;/)
      expect(css).toMatch(/\.set-say\s*\{[^}]*flex: 1 1 0;/)
    })

    test('inline, a text field keeps its 420px and a select its own width: neither shrinks to its content', async () => {
      const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/settings.css'), 'utf8')
      // the control box takes its content's full width, never less; a text field's box asks for 420px of the line
      expect(css).toMatch(/\.set-line > \.set-ctl\s*\{[^}]*flex: 0 0 auto;/)
      expect(css).toMatch(/\.set-line > \.set-ctl:has\(> vscode-textfield\.set-text\)\s*\{[^}]*flex: 0 1 420px;/)
      // a select's width is a length, not min(100%, …), which a content-sized box resolves to the select's smallest
      const widths: string[] = []
      findVNode(await tree(), v => {
        if (v.props.className === 'set-select') widths.push(String((v.props.style as { width?: string } | undefined)?.width))
        return false
      })
      expect(widths.length > 0).toBe(true)
      for (const w of widths) expect(w).toMatch(/^\d+px$/)
    })

    test("with no board settings, Safety has no merge-checks box", async () => {
      await loadChat()
      const { SettingsPage } = await import('../extension/webview/settings')
      const ctx = ctxWith({ version: '1.0.0', settings: editorSettings, folders: ['/repo'], symcc: { version: '1.0.0', from: 'Claude Code', root: '/symcc' } }) as unknown as { view: PanelView; editor: never; lead: never }
      const html = renderToHtml(SettingsPage({ view: { ...ctx.view, settings: undefined } as PanelView, editor: ctx.editor, lead: ctx.lead, onSay: () => undefined, onPage: () => undefined }) as Renderable)
      expect(html.indexOf('data-sec="safety"') > 0).toBe(true)
      expect(html).not.toContain('settings-merge-checks')
      expect(html).not.toContain('Before anything merges')
    })

    test('the old section ids still land: safety and advanced are inside This editor, alerts is its own, Checks before merging has no merge-checks box', async () => {
      const html = await page('safety')
      const inside = (outer: string, inner: string) => {
        const at = html.indexOf(`data-sec="${outer}"`)
        const end = html.indexOf('<div class="set-cat"', at + 1)
        const i = html.indexOf(`data-sec="${inner}"`)
        return at >= 0 && i > at && (end < 0 || i < end)
      }
      for (const id of ['agents', 'models', 'safety', 'advanced']) expect(inside('editor', id)).toBe(true)
      for (const id of ['roles', 'kinds']) expect(inside('workers', id)).toBe(true)
      for (const id of ['work', 'checks', 'alerts', 'projects', 'scouts']) expect(html).toContain(`data-sec="${id}"`)
      expect(html).not.toContain('settings-merge-checks')
      expect(html).not.toContain('Before anything merges')
      // opened at an old id, the contents list marks that part, and its category as the one it is in
      expect(html).toMatch(/<button type="button" class="set-toc-row set-toc-sub[^"]*" data-toc="safety" aria-current="true"/)
      expect(html).toMatch(/<button type="button" class="set-toc-row set-toc-cat in[^"]*" data-toc="editor"/)
      expect(await page('alerts')).toMatch(/<button type="button" class="set-toc-row set-toc-cat[^"]*" data-toc="alerts" aria-current="true"/)
    })

    describe('T-2107: each category is a fold, the first one open', () => {
      /** The page drawn the way React would: its own hooks keep their slots from one render to the next. */
      const mount = async () => {
        await loadChat()
        const { SettingsPage } = await import('../extension/webview/settings')
        const ctx = ctxWith({ version: '1.0.0', settings: editorSettings, folders: ['/repo'], symcc: { version: '1.0.0', from: 'Claude Code', root: '/symcc' } }) as unknown as { view: PanelView; editor: never; lead: never }
        let view = { ...ctx.view, settings: { ...ctx.view.settings!, groups } } as PanelView
        hookSlots = []
        const render = (next?: PanelView) => {
          if (next) view = next
          hookIndex = 0
          const tree = SettingsPage({ view, editor: ctx.editor, lead: ctx.lead, onSay: () => undefined, onPage: () => undefined }) as Renderable
          hookSlots!.length = hookIndex
          return tree
        }
        return { render, view: () => view }
      }
      /** Each category's fold, open or not, in the page's order. */
      const folds = (tree: Renderable) => {
        const out: string[] = []
        findVNode(tree, v => {
          if (v.props.className === 'set-cat') out.push(`${String(v.props['data-cat'])}:${(v.props.children as VNode).props.open ? 'open' : 'closed'}`)
          return false
        })
        return out
      }
      const cat = (tree: Renderable, id: string) => findVNode(tree, v => v.props.className === 'set-cat' && v.props['data-cat'] === id)!
      const tap = (tree: Renderable, id: string) => (findVNode(cat(tree, id), v => v.props.className === 'section-toggle')!.props.onClick as () => void)()
      const search = (tree: Renderable, text: string) => (findVNode(tree, v => v.props['aria-label'] === 'Search settings')!.props.onInput as (e: { target: { value: string } }) => void)({ target: { value: text } })
      const ctxOf = (tree: Renderable) => findVNode(tree, v => typeof (v.props.ctx as { goTo?: unknown } | undefined)?.goTo === 'function')!.props.ctx as { goTo: (key: string) => void }
      const closed = ['checks:closed', 'workers:closed', 'alerts:closed', 'projects-scouts:closed', 'editor:closed']
      /** Runs one check on a freshly mounted page, then leaves the hooks as the other tests expect them. */
      const onPage = async (check: (p: Awaited<ReturnType<typeof mount>>) => void) => {
        try {
          check(await mount())
        } finally {
          hookSlots = null
        }
      }

      test('at start only the first category is open; its title row shows its name and how many settings it holds', () => onPage(({ render }) => {
        const tree = render()
        expect(folds(tree)).toEqual(['work:open', ...closed])
        const html = renderToHtml(cat(tree, 'workers'))
        expect(html).toMatch(/<button type="button" class="section-toggle" aria-expanded="false"><span class="codicon codicon-chevron-right section-chevron" aria-hidden="true"><\/span><span class="section-title">Workers<\/span><\/button>/)
        expect(renderToHtml(cat(tree, 'checks'))).toMatch(/aria-expanded="false">[\s\S]*?<span class="section-title">Checks before merging<\/span><span class="section-count">[1-9]\d*<\/span><\/button>/)
        // a closed fold keeps its settings in the page, only hidden
        expect(html).toMatch(/<div class="section-body" hidden>[\s\S]*data-sec="roles"/)
        // a category that is one part (Work) is a fold with the same title row
        expect(renderToHtml(cat(tree, 'work'))).toMatch(/aria-expanded="true">[\s\S]*<span class="section-title">Work<\/span>[\s\S]*<div class="section-body">[\s\S]*id="settings-board-mode"/)
      }))

      test("the owner's open and close stay after a re-render with new settings", () => onPage(({ render, view }) => {
        tap(render(), 'workers')
        tap(render(), 'work')
        expect(folds(render())).toEqual(['work:closed', 'checks:closed', 'workers:open', 'alerts:closed', 'projects-scouts:closed', 'editor:closed'])
        const fresh = settingGroups({ ...boardView, max_parallel: 5, mode: 'manual' } as unknown as PaneView)
        expect(folds(render({ ...view(), settings: { ...view().settings!, groups: fresh } } as PanelView))).toEqual(['work:closed', 'checks:closed', 'workers:open', 'alerts:closed', 'projects-scouts:closed', 'editor:closed'])
      }))

      test("a search opens every category it matches in; clearing it goes back to the owner's folds", () => onPage(({ render }) => {
        tap(render(), 'workers')
        search(render(), 'checker')
        const found = folds(render())
        expect(found).toContain('checks:open')
        expect(found.every(f => f.endsWith(':open'))).toBe(true)
        search(render(), '')
        expect(folds(render())).toEqual(['work:open', 'checks:closed', 'workers:open', 'alerts:closed', 'projects-scouts:closed', 'editor:closed'])
      }))

      test('going to a setting or a part in a closed category opens it first', () => onPage(({ render }) => {
        ctxOf(render()).goTo('board-checker')
        expect(folds(render())).toContain('checks:open')
        // the table of contents: a part of a closed category
        ;(findVNode(render(), v => typeof v.props.onPick === 'function')!.props.onPick as (id: string) => void)('kinds')
        const tree = render()
        expect(folds(tree)).toContain('workers:open')
        expect(renderToHtml(tree)).toMatch(/data-toc="kinds" aria-current="true"/)
      }))
    })

    describe('T-2108: each test set is a fold of its own', () => {
      const saved = [
        { name: 'site', when: ['site/', 'docs/'], commands: ['sh website/tests/build-site.sh', 'sh scripts/lint.sh'] },
        { name: 'unit', commands: ['npm test'] },
      ]
      /** SetsEdit drawn the way React would, its own hooks keeping their slots from one render to the next. */
      const onSets = async (sets: { name: string; when?: string[]; commands: string[] }[], check: (render: () => Renderable, saves: string[]) => void) => {
        await loadChat()
        const { SetsEdit } = await import('../extension/webview/settings-controls')
        const saves: string[] = []
        hookSlots = []
        const render = () => {
          hookIndex = 0
          // as the page does, a save becomes the sets the editor is handed
          const tree = SetsEdit({ sets, onSave: v => void (saves.push(v), (sets = v ? JSON.parse(v) : [])) }) as Renderable
          hookSlots!.length = hookIndex
          return tree
        }
        try {
          check(render, saves)
        } finally {
          hookSlots = null
        }
      }
      /** Each set's fold in order: its title, open or closed. */
      const folds = (tree: Renderable) => {
        const out: VNode[] = []
        findVNode(tree, v => (v.props.className === 'set-set-fold' && out.push(v), false))
        return out
      }
      const shown = (tree: Renderable) => folds(tree).map(f => `${String(f.props.heading)}:${f.props.open ? 'open' : 'closed'}`)
      const tap = (tree: Renderable, at: number) => {
        const f = folds(tree)[at]!
        ;(f.props.onOpenChange as (open: boolean) => void)(!f.props.open)
      }
      const press = (tree: Renderable, label: string) => (findVNode(tree, v => v.props.children === label && typeof v.props.onClick === 'function')!.props.onClick as () => void)()

      test('two saved sets are two closed folds, each titled with its name and what runs it', () => onSets(saved, render => {
        const tree = render()
        expect(shown(tree)).toEqual(['site · when site/, docs/ · 2 commands:closed', 'unit · always · 1 command:closed'])
        const html = renderToHtml(tree)
        expect(html).toMatch(/<button type="button" class="section-toggle" aria-expanded="false"><span class="codicon codicon-chevron-right section-chevron" aria-hidden="true"><\/span><span class="section-title">site · when site\/, docs\/ · 2 commands<\/span><\/button>/)
        expect(html).toMatch(/<div class="section-body" hidden><div class="set-edit">/)
      }))

      test('"Add a test set" adds an open fold titled "New set", with the problem line', () => onSets(saved, render => {
        press(render(), 'Add a test set')
        const tree = render()
        expect(shown(tree)).toEqual(['site · when site/, docs/ · 2 commands:closed', 'unit · always · 1 command:closed', 'New set · always · no commands:open'])
        expect(renderToHtml(tree)).toContain('Each set needs a name.')
      }))

      test('a set with no commands is open with the problem line; one saved so is open too', () => onSets(saved, render => {
        const list = findVNode(folds(render())[1], v => v.props.noun === 'command')!
        ;(list.props.onSave as (items: string[]) => void)([])
        const tree = render()
        expect(shown(tree)).toEqual(['site · when site/, docs/ · 2 commands:closed', 'unit · always · no commands:open'])
        expect(renderToHtml(tree)).toContain('<p class="set-invalid" role="alert">Each set needs at least one command.</p>')
      }).then(() => onSets([{ name: 'empty', commands: [] }], render => expect(shown(render())).toEqual(['empty · always · no commands:open']))))

      test("a fold the owner opens stays open after a re-render, an edit, Cancel and Save", () => onSets(saved, (render, saves) => {
        tap(render(), 1)
        expect(shown(render())).toEqual(['site · when site/, docs/ · 2 commands:closed', 'unit · always · 1 command:open'])
        press(render(), 'Add a test set')
        press(render(), 'Cancel')
        expect(shown(render())).toEqual(['site · when site/, docs/ · 2 commands:closed', 'unit · always · 1 command:open'])
        // renamed and saved, the set keeps its fold
        const name = findVNode(folds(render())[1], v => v.props['aria-label'] === 'The name of set 2')!
        ;(name.props.onInput as (e: { target: { value: string } }) => void)({ target: { value: 'tests' } })
        expect(shown(render())).toEqual(['site · when site/, docs/ · 2 commands:closed', 'tests · always · 1 command:open'])
        press(render(), 'Save the test sets')
        expect(saves).toEqual([JSON.stringify([saved[0], { name: 'tests', commands: ['npm test'] }])])
        expect(shown(render())).toEqual(['site · when site/, docs/ · 2 commands:closed', 'tests · always · 1 command:open'])
        tap(render(), 1)
        expect(shown(render())).toEqual(['site · when site/, docs/ · 2 commands:closed', 'tests · always · 1 command:closed'])
      }))
    })
  })
})

describe('T-6: Settings UI controls for workerAgents and per-role/scout SDK & model', () => {
  test('AgentsPart renders Lead SDK, Lead model, Worker SDK (workerAgents), and Worker model with per-SDK model lists and custom BYOK models', async () => {
    await loadChat()
    const [settingsMod, controlsMod] = await Promise.all([
      import('../extension/webview/settings'),
      import('../extension/webview/settings-controls'),
    ])
    const { AgentsPart } = settingsMod
    const { effectiveWorkerAgents, modelOptions } = controlsMod

    const cursorModels: ModelInfo[] = [{ id: 'composer-2.5', label: 'Composer 2.5', options: [], variants: [] }]
    const copilotModels: ModelInfo[] = [
      { id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] },
      { id: 'lab/qwen3', label: 'Qwen 3', provider: 'Lab vLLM', options: [], variants: [] },
    ]
    const ctx = {
      view: {
        on: true,
        needs: [],
        lanes: [],
        tasks: [],
        scouts: [],
        counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
        news: [],
        settings: {
          root: '/repo',
          workspace: false,
          groups: [],
          roles: [],
          kinds: [],
          projects: [],
          agents: { id: 'cursor', name: 'Cursor' },
          workerAgents: { id: 'copilot', name: 'GitHub Copilot' },
          safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] },
        },
      },
      lead: {
        settings: { mode: 'agent', model: { id: 'composer-2.5' } },
        models: cursorModels,
        modelsByAgent: { cursor: cursorModels, copilot: copilotModels },
        slash: [],
        agents: {
          current: 'cursor',
          list: [
            { id: 'cursor', name: 'Cursor' },
            { id: 'copilot', name: 'GitHub Copilot' },
          ],
        },
      },
      editor: {
        settings: {
          agents: 'cursor',
          workerAgents: 'copilot',
          workerModel: 'gpt-5-mini',
          proxy: '',
          notify: true,
          pluginPath: '',
          nodePath: '',
          source: 'auto',
          'safety.toolList': true,
          'safety.checkCalls': true,
          'safety.undoCheck': true,
          'safety.sandbox': false,
          'safety.sandboxWritable': [],
        },
        providers: [],
        providerKeys: {},
        symcc: { where: '/plugin', source: 'auto', found: [] },
      },
      engine: { state: 'ready', restarts: 0 },
      restarting: false,
      restarted: () => undefined,
      onSay: () => undefined,
      onPage: () => undefined,
      goTo: () => undefined,
      show: () => true,
    } as never

    // effectiveWorkerAgents resolves workerAgents when set, falling back to lead SDK
    expect(effectiveWorkerAgents(ctx)).toBe('copilot')
    expect(modelOptions(ctx, 'gpt-5-mini', 'copilot').map(o => o.value)).toEqual(['', 'gpt-5-mini', 'lab/qwen3'])
    // Custom/BYOK model IDs remain selectable
    expect(modelOptions(ctx, 'custom/gemini-neon', 'copilot').map(o => o.value)).toEqual(['', 'gpt-5-mini', 'lab/qwen3', 'custom/gemini-neon'])
    expect(modelOptions(ctx, '', 'cursor').map(o => o.value)).toEqual(['', 'composer-2.5'])

    const html = renderToHtml(AgentsPart({ ctx }))
    expect(html).toContain('Lead agents')
    expect(html).toContain('Lead model')
    expect(html).toContain('Worker agents')
    expect(html).toContain('Worker model')
    expect(html).toContain('Same as lead (Cursor)')
    expect(html).toContain('GPT-5 mini')
    expect(html).toContain('Qwen 3')
    expect(html).toContain('Composer 2.5')
  })

  test('RoleRow and ScoutItem expose SDK/Provider (agents) and Model controls and persist edits via def / scout-set', async () => {
    await loadChat()
    const [defsMod, scoutsMod] = await Promise.all([
      import('../extension/webview/settings-defs'),
      import('../extension/webview/settings-scouts-safety'),
    ])
    const { RoleRow, roleDraft, roleChanges } = defsMod
    const { ScoutItem } = scoutsMod

    const role = {
      name: 'checker',
      description: 'reviews every task',
      source: 'replaced' as const,
      file: '.symcc/roles/checker.md',
      path: '/repo/.symcc/roles/checker.md',
      agents: 'copilot',
      model: 'gpt-5-mini',
      skills: [],
      web: false,
      prose: false,
      off: false,
      prompt: '',
    }
    const draft = roleDraft(role)
    expect(draft.agents).toBe('copilot')
    expect(roleChanges(role, { ...draft, agents: 'cursor', model: 'composer-2.5' })).toEqual({ agents: 'cursor', model: 'composer-2.5' })
    expect(roleChanges(role, { ...draft, agents: '' })).toEqual({ agents: '' })

    const copilotModels: ModelInfo[] = [{ id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] }]
    const cursorModels: ModelInfo[] = [{ id: 'composer-2.5', label: 'Composer 2.5', options: [], variants: [] }]
    const ctx = {
      view: {
        on: true,
        needs: [],
        lanes: [],
        tasks: [],
        scouts: [],
        counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
        news: [],
        settings: {
          root: '/repo',
          workspace: false,
          groups: [],
          roles: [role],
          kinds: [],
          projects: [],
          agents: { id: 'cursor', name: 'Cursor' },
          safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] },
        },
      },
      lead: {
        settings: { mode: 'agent' },
        models: cursorModels,
        modelsByAgent: { cursor: cursorModels, copilot: copilotModels },
        slash: [],
        agents: {
          current: 'cursor',
          list: [
            { id: 'cursor', name: 'Cursor' },
            { id: 'copilot', name: 'GitHub Copilot' },
          ],
        },
      },
      editor: {
        settings: {
          agents: 'cursor',
          workerAgents: '',
          workerModel: '',
          proxy: '',
          notify: true,
          pluginPath: '',
          nodePath: '',
          source: 'auto',
          'safety.toolList': true,
          'safety.checkCalls': true,
          'safety.undoCheck': true,
          'safety.sandbox': false,
          'safety.sandboxWritable': [],
        },
        providers: [],
        providerKeys: {},
        symcc: { where: '/plugin', source: 'auto', found: [] },
      },
      engine: { state: 'ready', restarts: 0 },
      restarting: false,
      restarted: () => undefined,
      onSay: () => undefined,
      onPage: () => undefined,
      goTo: () => undefined,
      show: () => true,
    } as never

    // Closed RoleRow shows both SDK name and model in facts; open (made === 'checker') renders Agents + Model fields
    const closedHtml = renderToHtml(RoleRow({ ctx, role, made: null }))
    expect(closedHtml).toContain('GitHub Copilot')
    expect(closedHtml).toContain('gpt-5-mini')

    const openHtml = renderToHtml(RoleRow({ ctx, role, made: 'checker' }))
    expect(openHtml).toContain('Agents')
    expect(openHtml).toContain('Model')
    expect(openHtml).toContain('GPT-5 mini')

    // ScoutItem renders Agents + Model fields and fires scout-set with field: 'agents' on change
    askCalls.length = 0
    const scout = {
      name: 'bugs',
      description: 'finds bugs',
      everyMinutes: 60,
      agents: 'copilot',
      model: 'gpt-5-mini',
      file: '.symcc/scouts/bugs.md',
      path: '/repo/.symcc/scouts/bugs.md',
      paused: false,
      running: false,
      findingsCount: 0,
    }
    const scoutTree = ScoutItem({ ctx, scout: scout as never })
    const scoutHtml = renderToHtml(scoutTree)
    expect(scoutHtml).toContain('Agents')
    expect(scoutHtml).toContain('Model')
    expect(scoutHtml).toContain('GPT-5 mini')

    const agentsSelect = findVNode(scoutTree, v => v.props.label === "bugs's agents" && typeof v.props.onChange === 'function')
    expect(agentsSelect).toBeDefined()
    ;(agentsSelect!.props.onChange as (v: string) => void)('cursor')
    expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'agents', value: 'cursor' })
  })

  test('T-1826: ScoutItem shows the shared scout settings in order; Cron sends scout-set, none clears it, a bad cron says the lead tool\'s words; Instructions go as /symcc-scout NAME prompt', async () => {
    await loadChat()
    const { ScoutItem } = await import('../extension/webview/settings-scouts-safety')
    const models: ModelInfo[] = [{ id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] }]
    const ctxOn = (projects: { name: string; path: string }[]) =>
      ({
        view: { on: true, needs: [], lanes: [], tasks: [], scouts: [], counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 }, news: [], settings: { root: '/repo', workspace: false, groups: [], roles: [], kinds: [], projects, agents: { id: 'copilot', name: 'GitHub Copilot' }, safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] } } },
        lead: { settings: { mode: 'agent' }, models, modelsByAgent: { copilot: models }, slash: [], agents: { current: 'copilot', list: [{ id: 'copilot', name: 'GitHub Copilot' }] } },
        editor: { settings: { agents: 'copilot', workerAgents: '', workerModel: '', proxy: '', notify: true, pluginPath: '', nodePath: '', source: 'auto' }, providers: [], providerKeys: {}, symcc: { where: '/plugin', source: 'auto', found: [] } },
        engine: { state: 'ready', restarts: 0 },
        restarting: false,
        restarted: () => undefined,
        onSay: () => undefined,
        onPage: () => undefined,
        goTo: () => undefined,
        show: () => true,
      }) as never
    const scout = { name: 'bugs', every: 'weekdays at 9:00', everyMinutes: 0, cron: '0 9 * * 1-5', prompt: 'Look for bugs.', file: '.symcc/scouts/bugs.md', paused: false, running: false }
    const textOf = (v: Renderable): string => (Array.isArray(v) ? v.map(textOf).join('') : typeof v === 'string' ? v : v && typeof v === 'object' && 'props' in v ? textOf(v.props.children as Renderable) : '')
    const heads = (html: string) => [...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map(m => m[1])
    hookSlots = []
    try {
      const render = (projects: { name: string; path: string }[] = []) => {
        hookIndex = 0
        return ScoutItem({ ctx: ctxOn(projects), scout: scout as never })
      }
      const html = renderToHtml(render())
      expect(heads(html)).toEqual(['How often', 'Cron', 'Model', 'Agents', 'Instructions'])
      expect(html).toContain('weekdays at 9:00')
      expect(html).toContain('Pause')
      hookSlots = []
      expect(heads(renderToHtml(render([{ name: 'api', path: '/api' }])))).toEqual(['How often', 'Cron', 'Model', 'Agents', 'Projects', 'Instructions'])
      expect(renderToHtml(render([{ name: 'api', path: '/api' }]))).toContain('None ticked: every project.')

      hookSlots = []
      askCalls.length = 0
      const cron = () => findVNode(render(), v => v.props.label === "bugs's cron" && typeof v.props.onSave === 'function')!.props.onSave as (v: string) => void
      cron()('0  9 * * 1-5')
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'cron', value: '0 9 * * 1-5' })
      cron()('none')
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'cron', value: '' })
      askCalls.length = 0
      cron()('0 9 *')
      expect(askCalls).toEqual([])
      expect(renderToHtml(render())).toContain('cron must be 5 fields (minute hour day-of-month month day-of-week), e.g. 0 9 * * 1-5 for weekdays at 9:00; &quot;&quot; removes it')
      cron()('0 0 31 2 *')
      expect(askCalls).toEqual([])
      expect(renderToHtml(render())).toContain('cron 0 0 31 2 * never happens (no such date); &quot;&quot; removes it')

      const box = () => findVNode(render(), v => v.props['aria-label'] === "bugs's instructions")!
      expect(box().props.value).toBe('Look for bugs.')
      ;(box().props.onInput as (e: unknown) => void)({ target: { value: 'Look for slow tests.' } })
      const save = findVNode(render(), v => typeof v.props.onClick === 'function' && textOf(v.props.children as Renderable).trim() === 'Save')
      expect(save).toBeDefined()
      ;(save!.props.onClick as () => void)()
      expect(askCalls.at(-1)).toEqual({ type: 'command', name: 'symcc-scout', args: 'bugs prompt Look for slow tests.' })
    } finally {
      hookSlots = null
    }
  })
})

describe('T-10: task dependency graph, Paused section in WorkViews, and Board dependency chips', () => {
  const mkTask = (id: string, status: PanelTask['status'], extra: Partial<PanelTask> = {}): PanelTask => ({
    id,
    title: `Task ${id}`,
    status,
    word: status,
    kind: 'feature',
    role: 'general',
    attempts: status === 'todo' || status === 'backlog' ? 0 : 1,
    needsYou: false,
    actions: [],
    sessions: [],
    ...extra,
  })
  // T-1996: engine core's dependency facts on hand-made panel tasks, as view-task.ts sends them
  const withFacts = (list: PanelTask[]): PanelTask[] => {
    const refs = new Map(list.flatMap(t => Object.entries(t.afterInfo ?? {})))
    const facts = depFacts(list, id => refs.get(id)?.status ?? 'missing')
    return list.map(t => {
      const f = facts.get(t.id)
      return { ...t, ...(f && Object.keys(f).length ? { depFacts: f } : {}) }
    })
  }

  const mkView = (tasks: PanelTask[]): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: {
        needs: 0,
        running: tasks.filter(t => t.status === 'doing').length,
        next: tasks.filter(t => t.status === 'todo').length,
        doneToday: tasks.filter(t => t.status === 'done').length,
        backlog: tasks.filter(t => t.status === 'backlog').length,
      },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      upNext: { tasks: tasks.filter(t => t.status === 'todo').map(t => ({ id: t.id, title: t.title })), more: 0 },
      needs: [],
      lanes: [],
      next: tasks.filter(t => t.status === 'todo'),
      tasks,
      news: [],
      scouts: [],
      orgMem: { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [], notes: [] },
    }) as PanelView

  test('buildDepGraph lays out linear chains, diamonds, stuck prerequisites, cycles, and standalone toggles', async () => {
    await loadChat()
    const { buildDepGraph, depHighlight } = await import('../extension/webview/deps')

    // 1. Linear chain: T-1 (done) -> T-2 (todo, ready) -> T-3 (todo, waiting) + standalone T-4
    const chain = withFacts([
      mkTask('T-1', 'done', { blocks: ['T-2'] }),
      mkTask('T-2', 'todo', { after: ['T-1'], blocks: ['T-3'], afterInfo: { 'T-1': { status: 'done', title: 'Task T-1' } } }),
      mkTask('T-3', 'todo', { after: ['T-2'], afterInfo: { 'T-2': { status: 'todo', title: 'Task T-2' } } }),
      mkTask('T-4', 'todo'),
    ])
    const gChain = buildDepGraph(chain)
    expect(gChain.totalEdges).toBe(2)
    expect(gChain.hasCycles).toBe(false)
    expect(gChain.nodes.map(n => [n.id, n.col, n.cue])).toEqual([
      ['T-1', 0, 'done'],
      ['T-2', 1, 'ready'],
      ['T-3', 2, 'waiting'],
    ])
    expect(gChain.edges.map(e => `${e.from}->${e.to}`)).toEqual(['T-1->T-2', 'T-2->T-3'])
    expect(gChain.standaloneCount).toBe(1)

    // Standalone toggle includes unlinked tasks; showDone: false hides done nodes
    const gWithStandalone = buildDepGraph(chain, { showStandalone: true, showDone: false })
    expect(gWithStandalone.nodes.map(n => n.id)).toEqual(['T-2', 'T-4', 'T-3'])
    expect(gWithStandalone.doneCount).toBe(1)

    // 2. Diamond: T-1 -> T-2, T-3 -> T-4 + upstream/downstream path highlighting
    const diamond = withFacts([
      mkTask('T-1', 'doing', { blocks: ['T-2', 'T-3'] }),
      mkTask('T-2', 'todo', { after: ['T-1'], blocks: ['T-4'], afterInfo: { 'T-1': { status: 'doing' } } }),
      mkTask('T-3', 'todo', { after: ['T-1'], blocks: ['T-4'], afterInfo: { 'T-1': { status: 'doing' } } }),
      mkTask('T-4', 'todo', { after: ['T-2', 'T-3'], afterInfo: { 'T-2': { status: 'todo' }, 'T-3': { status: 'todo' } } }),
    ])
    const gDiamond = buildDepGraph(diamond)
    const byId = new Map(gDiamond.nodes.map(n => [n.id, n]))
    expect(byId.get('T-1')?.col).toBe(0)
    expect(byId.get('T-2')?.col).toBe(1)
    expect(byId.get('T-3')?.col).toBe(1)
    expect(byId.get('T-2')?.row).not.toBe(byId.get('T-3')?.row)
    expect(byId.get('T-4')?.col).toBe(2)

    const hi = depHighlight(gDiamond, 'T-2')
    expect([...hi.upstream]).toEqual(['T-1'])
    expect([...hi.downstream]).toEqual(['T-4'])
    expect(hi.nodes.has('T-3')).toBe(false)
    expect(hi.edges.has('T-1->T-2')).toBe(true)
    expect(hi.edges.has('T-2->T-4')).toBe(true)
    expect(hi.edges.has('T-1->T-3')).toBe(false)

    // 3. Stuck prerequisites: paused, failed, dropped, missing propagate stuck downstream
    const stuck = withFacts([
      mkTask('T-10', 'paused', { blocks: ['T-11'] }),
      mkTask('T-11', 'todo', { after: ['T-10'], blocks: ['T-12'], afterInfo: { 'T-10': { status: 'paused' } } }),
      mkTask('T-12', 'todo', { after: ['T-11'], afterInfo: { 'T-11': { status: 'todo' } } }),
      mkTask('T-13', 'todo', { after: ['T-99'], afterInfo: { 'T-99': { status: 'missing' } } }),
    ])
    const gStuck = buildDepGraph(stuck)
    const stuckById = new Map(gStuck.nodes.map(n => [n.id, n]))
    expect(stuckById.get('T-11')?.cue).toBe('stuck')
    expect(stuckById.get('T-12')?.cue).toBe('stuck')
    expect(stuckById.get('T-99')?.status).toBe('missing')
    expect(stuckById.get('T-99')?.external).toBe(true)
    expect(stuckById.get('T-13')?.cue).toBe('stuck')
    expect(gStuck.stuckCount).toBe(3)

    // 4. Cycles: T-20 <-> T-21 detected with back-edge and cycle cue
    const cyclic = withFacts([
      mkTask('T-20', 'todo', { after: ['T-21'], blocks: ['T-21'], afterInfo: { 'T-21': { status: 'todo' } } }),
      mkTask('T-21', 'todo', { after: ['T-20'], blocks: ['T-20'], afterInfo: { 'T-20': { status: 'todo' } } }),
    ])
    const gCycle = buildDepGraph(cyclic)
    expect(gCycle.hasCycles).toBe(true)
    expect(gCycle.cycleCount).toBe(1)
    expect(gCycle.nodes.every(n => n.inCycle && n.cue === 'cycle')).toBe(true)
    expect(gCycle.edges.some(e => e.isBackEdge && e.inCycle)).toBe(true)
  })

  test("T-1996: stuck and loop come from engine core's depFacts, ride in the panel data, and the map draws them", async () => {
    await loadChat()
    const { buildDepGraph } = await import('../extension/webview/deps')
    const nowMs = Date.now()
    const iso = new Date(nowMs - 60_000).toISOString()
    const base = { details: '', files: [], note: '', priority: 0, after: [] as string[], timeline: [], branch: null, created_at: iso, updated_at: iso, attempts: 0 }
    const tasks = [
      { ...base, id: 'T-1', title: 'Dropped one', status: 'dropped' },
      { ...base, id: 'T-2', title: 'Waits on dropped', status: 'todo', after: ['T-1'] },
      { ...base, id: 'T-3', title: 'Loop a', status: 'todo', after: ['T-4'] },
      { ...base, id: 'T-4', title: 'Loop b', status: 'todo', after: ['T-3'] },
    ]

    // core's facts
    const facts = depFacts(tasks.map(t => ({ id: t.id, status: t.status as PanelTask['status'], after: t.after })), () => 'missing')
    expect(facts.get('T-2')).toEqual({ stuck: { id: 'T-1', status: 'dropped', loop: false }, held: ['T-1'] })
    expect(facts.get('T-3')).toEqual({ loop: 'T-3' })
    expect(facts.get('T-4')).toEqual({ loop: 'T-3' })
    expect(facts.get('T-1')).toEqual({})

    // the panel data carries them
    const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const byId = (id: string) => v.tasks.find(t => t.id === id)
    expect(byId('T-2')?.depFacts).toEqual({ stuck: { id: 'T-1', status: 'dropped', loop: false }, held: ['T-1'] })
    expect(byId('T-3')?.depFacts).toEqual({ loop: 'T-3' })
    expect(byId('T-4')?.depFacts).toEqual({ loop: 'T-3' })
    expect(byId('T-1')?.depFacts).toBeUndefined()

    // the map draws them
    const g = buildDepGraph(v.tasks)
    const node = (id: string) => g.nodes.find(n => n.id === id)
    expect(node('T-2')?.cue).toBe('stuck')
    expect(node('T-2')?.cueDetail).toBe('Blocked by dropped T-1')
    expect(node('T-3')?.cue).toBe('cycle')
    expect(node('T-4')?.cue).toBe('cycle')
    expect(g.cycleCount).toBe(1)
    expect(g.stuckCount).toBe(1)
    expect(g.edges.find(e => e.id === 'T-1->T-2')?.isStuck).toBe(true)
    expect(g.edges.filter(e => e.inCycle).map(e => e.id).sort()).toEqual(['T-3->T-4', 'T-4->T-3'])
  })

  test('T-1998: the map draws a todo task after a backlog or waiting task stuck, with its word and a stuck edge; backlog after backlog is fine', async () => {
    await loadChat()
    const { buildDepGraph } = await import('../extension/webview/deps')
    const nowMs = Date.now()
    const iso = new Date(nowMs - 60_000).toISOString()
    const base = { details: '', files: [], note: '', priority: 0, after: [] as string[], timeline: [], branch: null, created_at: iso, updated_at: iso, attempts: 0 }
    const tasks = [
      { ...base, id: 'T-1', title: 'In the backlog', status: 'backlog' },
      { ...base, id: 'T-2', title: 'Waits on backlog', status: 'todo', after: ['T-1'] },
      { ...base, id: 'T-4', title: 'Asks the owner', status: 'waiting' },
      { ...base, id: 'T-3', title: 'Waits on waiting', status: 'todo', after: ['T-4'] },
      { ...base, id: 'T-5', title: 'Backlog after backlog', status: 'backlog', after: ['T-1'] },
    ]
    const v = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const g = buildDepGraph(v.tasks)
    const node = (id: string) => g.nodes.find(n => n.id === id)
    expect(node('T-2')?.cue).toBe('stuck')
    expect(node('T-2')?.cueDetail).toBe('Blocked by backlog T-1')
    expect(node('T-3')?.cue).toBe('stuck')
    expect(node('T-3')?.cueDetail).toBe('Blocked by T-4, which waits for you')
    expect(node('T-5')?.cue).not.toBe('stuck')
    expect(g.stuckCount).toBe(2)
    expect(g.edges.find(e => e.id === 'T-1->T-2')?.isStuck).toBe(true)
    expect(g.edges.find(e => e.id === 'T-4->T-3')?.isStuck).toBe(true)
    expect(g.edges.find(e => e.id === 'T-1->T-5')?.isStuck).toBe(false)
  })

  test('WorkViews has no Dependencies view, leaves Paused and Backlog to the board, and removes Organizational memory', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')

    const tasks = withFacts([
      mkTask('T-1', 'done', { title: 'Schema migration', blocks: ['T-2'] }),
      mkTask('T-2', 'paused', {
        title: 'Webhook v2 worker',
        after: ['T-1'],
        blocks: ['T-3'],
        afterInfo: { 'T-1': { status: 'done', title: 'Schema migration' } },
        actions: [{ id: 'resume', label: 'Resume', primary: true }],
      }),
      mkTask('T-3', 'todo', {
        title: 'Cleanup legacy routes',
        after: ['T-2'],
        afterInfo: { 'T-2': { status: 'paused', title: 'Webhook v2 worker' } },
      }),
      mkTask('T-4', 'backlog', { title: 'Someday idea' }),
    ])
    const opened: string[] = []

    const tree = WorkViews({
      view: mkView(tasks),
      steps: {},
      focus: null,
      onSay: () => undefined,
      onTask: id => opened.push(id),
    })
    const html = renderToHtml(tree)

    // Organizational memory removed from WorkViews
    expect(html).not.toContain('Organizational memory')

    // T-1753: paused and backlog tasks are on the board (Tasks tab), not in the work pane
    expect(html).not.toContain('heading="Paused"')
    expect(html).not.toContain('heading="Backlog"')
    expect(html).not.toContain('aria-label="Resume T-2"')
    expect(html).not.toContain('Someday idea')

    // T-1908: the dependency graph is on the Tasks tab now, not in the work pane
    expect(html).not.toContain('heading="Dependencies"')
    expect(html).not.toContain('data-dep-node')
    expect(html).not.toContain('No task dependencies yet')
    expect(opened).toEqual([])
  })

  test('T-1908: the Tasks list page ends with the Dependencies view of every task; a node opens its page there; a task page has none', async () => {
    await loadChat()
    const { Board } = await import('../extension/webview/board-page')
    const tasks = withFacts([
      mkTask('T-1', 'done', { title: 'Schema migration', blocks: ['T-2'] }),
      mkTask('T-2', 'paused', { title: 'Webhook v2 worker', after: ['T-1'], blocks: ['T-3'], afterInfo: { 'T-1': { status: 'done', title: 'Schema migration' } } }),
      mkTask('T-3', 'todo', { title: 'Cleanup legacy routes', after: ['T-2'], afterInfo: { 'T-2': { status: 'paused', title: 'Webhook v2 worker' } } }),
      mkTask('T-4', 'backlog', { title: 'Someday idea' }),
    ])
    const view = mkView(tasks)
    const onTask: string[] = []
    // the Board's own state: filter, opened groups, open page, Back focus
    const slots: unknown[] = ['', {}, null, null]
    const draw = () => {
      hookSlots = slots
      hookIndex = 0
      try {
        return Board({ view, steps: {}, focus: null, onSay: () => undefined, onTask: id => void onTask.push(id) })
      } finally {
        hookSlots = null
      }
    }

    const list = draw()
    const html = renderToHtml(list)
    expect(html).toContain('heading="Dependencies"')
    expect(html).toContain('<svg')
    expect(html).toContain('dep-edge')
    // T-1950: done T-1 is hidden by default
    expect(html).not.toContain('data-dep-node="T-1"')
    expect(html).toContain('data-dep-node="T-2"')
    expect(html).toContain('data-dep-node="T-3"')
    expect(html).toContain('data-dep-cue="stuck"')
    // after the task groups
    const headings = [...html.matchAll(/heading="([^"]+)"/g)].map(m => m[1])
    expect(headings.length).toBeGreaterThan(1)
    expect(headings[headings.length - 1]).toBe('Dependencies')

    // a search filter narrows the list, not the graph
    slots[0] = 'Someday'
    const filtered = renderToHtml(draw())
    expect(filtered).toContain('heading="Dependencies"')
    expect(filtered).toContain('data-dep-node="T-3"')
    slots[0] = ''

    // a click on a node opens that task's page in the Tasks tab, as a row click does
    const node = findVNode(draw(), v => v.type === 'button' && v.props['data-dep-node'] === 'T-3')
    expect(node).toBeDefined()
    ;(node!.props.onClick as () => void)()
    expect(slots[2]).toBe('T-3')
    expect(onTask).toEqual([])
    const page = renderToHtml(draw())
    expect(page).toContain('data-action="tasks-back"')
    expect(page).toContain('Cleanup legacy routes')
    expect(page).not.toContain('heading="Dependencies"')
    expect(page).not.toContain('data-dep-node')
  })

  test('T-1950: the Dependencies panel hides done tasks at first; the Done toggle shows them; all done shows the empty text', async () => {
    await loadChat()
    const { DependenciesPanel } = await import('../extension/webview/deps')
    const tasks = withFacts([
      mkTask('T-1', 'done', { title: 'Schema migration', blocks: ['T-2'] }),
      mkTask('T-2', 'todo', { title: 'Webhook v2 worker', after: ['T-1'], afterInfo: { 'T-1': { status: 'done', title: 'Schema migration' } } }),
    ])
    const slots: unknown[] = []
    const draw = (list = tasks) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return DependenciesPanel({ tasks: list, selectedTaskId: null, onSelectTask: () => undefined, onOpenBoard: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    const first = renderToHtml(draw())
    expect(first).not.toContain('data-dep-node="T-1"')
    expect(first).toContain('data-dep-node="T-2"')
    // a done prerequisite still counts as satisfied
    expect(first).toContain('data-dep-cue="ready"')
    expect(first).toContain('aria-pressed="false"')
    const toggle = findVNode(draw(), v => v.type === 'button' && v.props.className === 'dep-toggle' && v.props.title === 'Show done tasks')
    expect(toggle).toBeDefined()
    ;(toggle!.props.onClick as () => void)()
    const shown = renderToHtml(draw())
    expect(shown).toContain('data-dep-node="T-1"')
    expect(shown).toContain('data-dep-node="T-2"')
    expect(shown).toContain('aria-pressed="true"')

    // every linked task done: the open panel says so and keeps the Done toggle
    slots.length = 0
    const allDone = withFacts([mkTask('T-1', 'done', { blocks: ['T-2'] }), mkTask('T-2', 'done', { after: ['T-1'], afterInfo: { 'T-1': { status: 'done', title: 'x' } } })])
    const empty = draw(allDone)
    const emptyHtml = renderToHtml(empty)
    expect(emptyHtml).toContain('All linked tasks are done.')
    expect(emptyHtml).toContain('Show done tasks')
    expect(emptyHtml).not.toContain('data-dep-node')
    expect(findVNode(empty, v => v.props.heading === 'Dependencies')?.props.open).toBeUndefined()
  })

  test('T-2095: the Dependencies section starts closed even when tasks have links', async () => {
    await loadChat()
    const { DependenciesPanel } = await import('../extension/webview/deps')
    const tasks = withFacts([
      mkTask('T-1', 'doing', { title: 'Schema migration', blocks: ['T-2', 'T-3'] }),
      mkTask('T-2', 'todo', { title: 'Webhook v2 worker', after: ['T-1'], afterInfo: { 'T-1': { status: 'doing', title: 'Schema migration' } } }),
      mkTask('T-3', 'todo', { title: 'Docs', after: ['T-1'], afterInfo: { 'T-1': { status: 'doing', title: 'Schema migration' } } }),
    ])
    const tree = DependenciesPanel({ tasks, selectedTaskId: 'T-2', onSelectTask: () => undefined, onOpenBoard: () => undefined })
    const section = findVNode(tree, v => v.props.heading === 'Dependencies')
    expect(section).toBeDefined()
    expect(section!.props.open).toBeUndefined()
    expect(renderToHtml(tree)).toContain('data-dep-node="T-2"')
  })

  test('a task page renders clickable Waits on / Blocks dependency chips and matchesTaskFilter matches dependency IDs', async () => {
    await loadChat()
    const { TaskBody, matchesTaskFilter } = await import('../extension/webview/board-page')

    const t1 = mkTask('T-1', 'done', { title: 'Base API', blocks: ['T-2'] })
    const t2 = mkTask('T-2', 'todo', {
      title: 'Consumer UI',
      after: ['T-1', 'T-99'],
      blocks: ['T-3'],
      afterInfo: {
        'T-1': { status: 'done', title: 'Base API' },
        'T-99': { status: 'missing' },
      },
    })
    const t3 = mkTask('T-3', 'todo', { title: 'Docs', after: ['T-2'], afterInfo: { 'T-2': { status: 'todo', title: 'Consumer UI' } } })

    expect(matchesTaskFilter(t2, 'T-1')).toBe(true)
    expect(matchesTaskFilter(t2, 't-3')).toBe(true)
    expect(matchesTaskFilter(t2, 'T-99')).toBe(true)
    expect(matchesTaskFilter(t2, 'T-404')).toBe(false)

    const clicked: string[] = []
    const rowTree = TaskBody({
      task: t2,
      tasks: [t1, t2, t3],
      steps: {},
      onSay: () => undefined,
      onTask: id => clicked.push(id),
    })
    const html = renderToHtml(rowTree)
    expect(html).toContain('Waits on')
    expect(html).toContain('Blocks')
    expect(html).toContain('T-1')
    expect(html).toContain('T-99')
    expect(html).toContain('T-3')

    // Linked task chip is a clickable button calling onTask; missing prereq is a static span
    const chipT1 = findVNode(rowTree, v => v.type === 'button' && String(v.props.title ?? '').startsWith('T-1'))
    const chipT3 = findVNode(rowTree, v => v.type === 'button' && String(v.props.title ?? '').startsWith('T-3'))
    const chipMissing = findVNode(rowTree, v => v.type === 'span' && String(v.props.title ?? '').startsWith('T-99'))
    expect(chipT1).toBeDefined()
    expect(chipT3).toBeDefined()
    expect(chipMissing).toBeDefined()
    ;(chipT1!.props.onClick as () => void)()
    ;(chipT3!.props.onClick as () => void)()
    expect(clicked).toEqual(['T-1', 'T-3'])
  })

  test('dependency/paused CSS uses --vscode-* tokens only, preview/fake.ts demos them, and editor bundle is in sync', async () => {
    const [css, fake, design, builtCss, builtJs] = await Promise.all([
      webviewCss('deps.css'),
      readFile(resolve(root, 'src/hosts/vscode/extension/preview/fake.ts'), 'utf8'),
      readFile(resolve(root, 'src/hosts/vscode/extension/DESIGN.md'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.css'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.js'), 'utf8'),
    ])
    expect(unThemedColourLiterals(css)).toEqual([])
    expect(fake).toContain("after: ['T-42']")
    expect(fake).toContain("'paused'")
    expect(design).toContain('Dependencies')
    expect(design).toContain('Paused')
    expect(builtCss).toContain('.dep-node')
    expect(builtCss).toContain('.task-deps')
    expect(builtJs).toContain('No task dependencies yet')
    // T-1753 dropped the Now pane's Paused section; paused tasks now show in the board's "Paused and waiting" group
    expect(builtJs).toContain('Paused and waiting')
  })
})

describe("T-1753: the Now work pane follows Claude Code's Live tab", () => {
  const task = (id: string, status: PanelTask['status'], title: string): PanelTask => ({ id, title, status, word: status, kind: 'feature', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })
  const rows = (merged: number) => [
    { key: 'results', label: 'Results', segs: [{ text: `✓ ${merged} merged`, tone: 'passed' }, { text: ' · ', tone: 'dim' }, { text: '↺ 0 sent back', tone: 'warning' }] },
    { key: 'tokens', label: 'Tokens', segs: [{ text: '1.2M', tone: 'text' }, { text: ' · ', tone: 'dim' }, { text: 'workers 80%', tone: 'workers' }] },
    { key: 'per-task', label: 'Per task', segs: [{ text: `first try ${merged * 10}%`, tone: 'text' }] },
    { key: 'gap', label: '', segs: [] },
    { key: 'week', label: '7 days', segs: [{ text: '9 merged', tone: 'text' }] },
  ]
  const view = (): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'auto',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: { needs: 0, running: 1, next: 1, doneToday: 0, backlog: 1 },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      needs: [],
      lanes: [{ id: 'T-2', title: 'Busy one', kind: '', stations: ['work', 'tests', 'done'], at: 0, skipped: [], tryNo: 1, tries: 1, agent: true }],
      next: [task('T-5', 'todo', 'Next one')],
      tasks: [task('T-2', 'doing', 'Busy one'), task('T-3', 'paused', 'Resting one'), task('T-4', 'backlog', 'Someday one'), task('T-5', 'todo', 'Next one')],
      news: [],
      scouts: [],
      orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      branches: [{ name: 'main', commits: 7, right: 'abcdef1 · 3 min ago', rows: [{ id: 'T-2', kind: 'branch', segs: [{ text: 'T-2', tone: 'id' }, { text: ' ● running · ', tone: 'run' }, { text: '+3 commits · 1 behind', tone: 'text' }] }, { kind: 'more', segs: [{ text: '+2 more', tone: 'dim' }] }] }],
      today: [
        { range: 'today', label: 'today', name: 'Today', rows: rows(1) },
        { range: 'yesterday', label: 'yesterday', name: 'Yesterday', rows: rows(2) },
        { range: 'week', label: '7 days', name: 'Last 7 days', rows: rows(7) },
        { range: 'all', label: 'all', name: 'All', rows: rows(40) },
      ],
    }) as unknown as PanelView

  test('sections: Needs you, Running, Branches, Today in that order; no Paused, Backlog or task timeline', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const html = renderToHtml(WorkViews({ view: view(), steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const headings = [...html.matchAll(/<section data-heading="([^"]+)"/g)].map(m => m[1])
    // T-1931: with nothing waiting for the owner, Needs you is not drawn at all
    expect(headings.slice(0, 3)).toEqual(['Running', 'Branches', 'Today'])
    expect(headings).not.toContain('Needs you')
    expect(html).not.toContain('Nothing needs you')
    // ...and with one need it comes first, open, with its count and the need's row
    const need: PanelNeed = { id: 'T-2', kind: 'question', title: 'Which format?', meta: 'T-2 · asks', choices: [], actions: [] }
    const withNeed = renderToHtml(WorkViews({ view: { ...view(), needs: [need], counts: { ...view().counts, needs: 1 } }, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const needHeadings = [...withNeed.matchAll(/<section data-heading="([^"]+)"/g)].map(m => m[1])
    expect(needHeadings.slice(0, 4)).toEqual(['Needs you', 'Running', 'Branches', 'Today'])
    const needsSection = withNeed.slice(withNeed.indexOf('<section data-heading="Needs you"'), withNeed.indexOf('<section data-heading="Running"'))
    expect(needsSection).toContain('is-needs')
    expect(needsSection).toContain('Which format?')
    for (const gone of ['Paused', 'Backlog', 'Task timeline']) expect(headings).not.toContain(gone)
    expect(html).not.toContain('Resting one')
    expect(html).not.toContain('Someday one')
    // Branches: the main line with its newest commit, the task rows, "+N more"
    expect(html).toContain('abcdef1 · 3 min ago')
    expect(html).toContain('+3 commits · 1 behind')
    expect(html).toContain('+2 more')
    // Today: the range choices and the figures as label/value rows
    for (const label of ['today', 'yesterday', '7 days', 'all']) expect(html).toContain(`>${label}</button>`)
    expect(html).toContain('✓ 1 merged')
    expect(html).toContain('workers 80%')
    expect(html).toContain('first try 10%')
    expect(html).toContain('<dt class="dim">7 days</dt>')
    // no branch figures and no Today: neither section shows
    const bare = renderToHtml(WorkViews({ view: { ...view(), branches: undefined, today: undefined }, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    expect(bare).not.toContain('heading="Branches"')
    expect(bare).not.toContain('heading="Today"')
  })

  test('a click on a task (running, branch, up next) opens it on the board', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const opened: string[] = []
    const tree = WorkViews({ view: view(), steps: {}, focus: null, onSay: () => undefined, onTask: id => opened.push(id) })
    const running = findVNode(tree, v => typeof v.type === 'function' && (v.type as { name?: string }).name === 'LaneRow')
    ;(running!.props.onTask as (id: string) => void)('T-2')
    const lane = findVNode(running, v => v.type === 'button' && String(v.props.title ?? '').startsWith('T-2 Busy one'))
    ;(lane!.props.onClick as () => void)()
    const branch = findVNode(tree, v => v.type === 'button' && String(v.props.title ?? '').includes('+3 commits · 1 behind'))
    ;(branch!.props.onClick as () => void)()
    const next = findVNode(tree, v => v.type === 'button' && v.props.title === 'T-5 Next one')
    ;(next!.props.onClick as () => void)()
    expect(opened).toEqual(['T-2', 'T-2', 'T-2', 'T-5'])
  })

  test('T-1778: Branches is drawn as a graph: main a line of commit dots, task rows hang off it by tees and a last corner; a row click opens its task', async () => {
    await loadChat()
    const { BranchesView } = await import('../extension/webview/now-branches')
    const row = (id: string, kind: 'branch' | 'new', text: string, cells: PanelBranchCell[]) => ({ id, kind, cells, segs: [{ text: id, tone: 'id' }, { text, tone: 'text' }] })
    const N = 'none' as const
    const blocks = [{ name: 'main', commits: 7, right: '7ec3026 · 3 h ago', drops: [6], rows: [row('T-1774', 'branch', ' ⊛ tests · +1 commit · 0 behind', [N, N, N, N, N, N, 'tee']), row('T-1775', 'branch', ' ⧗ queue · +1 commit · 0 behind', [N, N, N, N, N, N, 'tee']), row('T-1777', 'new', ' ▶ work · +0 commits · 0 behind', [N, N, N, N, N, N, 'corner']), { kind: 'more', segs: [{ text: '+2 more', tone: 'dim' }] }] }] as PanelView['branches']
    const opened: string[] = []
    const tree = BranchesView({ blocks, onTask: id => opened.push(id) })
    const html = renderToHtml(tree)
    const main = html.slice(html.indexOf('class="branch-main"'), html.indexOf('</li>', html.indexOf('class="branch-main"')))
    expect(main).toContain('>main<')
    // main's name keeps its width in a narrow panel: the graph reserves its length so only the line shrinks
    expect(findVNode(tree, v => v.type === 'ul')!.props.style).toEqual({ '--branch-name': '4ch' })
    expect(main.match(/class="branch-commit"/g)?.length).toBeGreaterThan(1)
    expect(main).toContain('7ec3026 · 3 h ago')
    expect([...html.matchAll(/data-joint="(\w+)"/g)].map(m => m[1])).toEqual(['tee', 'tee', 'corner'])
    expect(html.match(/class="branch-dot"/g)?.length).toBe(3)
    // "+N more" stays plain text: no joint, no dot
    const more = html.slice(html.lastIndexOf('<li', html.indexOf('+2 more')))
    expect(more).not.toContain('branch-dot')
    expect(more).not.toContain('data-joint')
    expect(html).toContain('<span class="section-count">2</span>')
    for (const id of ['T-1775', 'T-1777']) (findVNode(tree, v => v.type === 'button' && String(v.props.title ?? '').startsWith(id))!.props.onClick as () => void)()
    expect(opened).toEqual(['T-1775', 'T-1777'])
  })

  test('T-1793: main\'s line draws the real number of recent commits, not always 7', async () => {
    await loadChat()
    const { BranchesView } = await import('../extension/webview/now-branches')
    const dots = (commits: number) => {
      const html = renderToHtml(BranchesView({ blocks: [{ name: 'main', commits, right: 'abc · 1 h ago', rows: [] }], onTask: () => undefined }))
      return html.match(/class="branch-commit"/g)?.length ?? 0
    }
    expect([dots(3), dots(1), dots(7)]).toEqual([3, 1, 7])
  })

  test('T-1899: Branches draws core\'s graph: a branch hangs from the commit it started from, with the lines of the rows under it passing down', async () => {
    await loadChat()
    const { BranchesView } = await import('../extension/webview/now-branches')
    const nowMs = Date.now()
    const iso = (ms: number) => new Date(nowMs - ms).toISOString()
    const sha = (n: number) => String(n).repeat(40)
    const doing = (id: string) => ({ id, title: id, status: 'doing', branch: `symcc/${id}`, created_at: iso(3_600_000), updated_at: iso(60_000), files: ['src/'], attempts: 1, runs: [{ started: iso(600_000) }], timeline: [] })
    const commits = Array.from({ length: 9 }, (_, i) => ({ sha: sha(i + 1), at: nowMs - (2 + i * 10) * 60_000 }))
    const facts = { 'T-1894': { ahead: 2, behind: 0, base: sha(1) }, 'T-1892': { ahead: 1, behind: 3, base: sha(2) }, 'T-1896': { ahead: 0, behind: 3, base: sha(2) }, 'T-1889': { ahead: 5, behind: 5, base: sha(6) } }
    const board = { ...emptyBoard(), tasks: ['T-1894', 'T-1892', 'T-1896', 'T-1889'].map(doing), branches: { into: 'main', commits, tasks: facts, at: nowMs } }
    const v = panelView(board as never, { project: 'p', dir: '/tmp/p', nowMs })
    const html = renderToHtml(BranchesView({ blocks: v.branches, onTask: () => undefined }))
    const li = (id: string) => {
      const at = html.lastIndexOf('<li', html.indexOf(`>${id}<`))
      return html.slice(at, html.indexOf('</li>', at))
    }
    const slots = (part: string) => [...part.matchAll(/class="branch-at( is-(\w+))?"/g)].map(m => m[2] ?? '')
    // T-1889 forks at main's 2nd dot, the others at its 6th and 7th
    expect(['T-1894', 'T-1892', 'T-1896', 'T-1889'].map(id => [li(id).match(/data-joint="(\w+)"/)?.[1], li(id).match(/data-fork="(\d+)"/)?.[1]])).toEqual([['corner', '6'], ['tee', '5'], ['corner', '5'], ['corner', '1']])
    // the rows above T-1889 carry its line down (and T-1892's / T-1896's past T-1894); T-1889's runs on to its dot
    expect(slots(li('T-1894'))).toEqual(['none', 'pass', 'none', 'none', 'none', 'pass', 'corner'])
    expect(slots(li('T-1892'))).toEqual(['none', 'pass', 'none', 'none', 'none', 'tee', 'line'])
    expect(slots(li('T-1889'))).toEqual(['none', 'corner', 'line', 'line', 'line', 'line', 'line'])
    // main's dots the lines go down from
    const main = html.slice(html.indexOf('class="branch-main"'), html.indexOf('</li>', html.indexOf('class="branch-main"')))
    expect(slots(main)).toEqual(['', 'drop', '', '', '', 'drop', 'drop'])
    expect(main.match(/class="branch-commit"/g)?.length).toBe(7)
  })

  test('T-1955: a just-merged branch row is drawn dim as a whole (core\'s row tone), an open branch row keeps its colours', async () => {
    await loadChat()
    const { BranchesView } = await import('../extension/webview/now-branches')
    const nowMs = Date.now()
    const iso = (ms: number) => new Date(nowMs - ms).toISOString()
    const sha = (n: number) => String(n).repeat(40)
    const commits = Array.from({ length: 4 }, (_, i) => ({ sha: sha(i + 1), at: nowMs - (2 + i * 10) * 60_000 }))
    const doing = { id: 'T-1950', title: 'open', status: 'doing', branch: 'symcc/T-1950', created_at: iso(3_600_000), updated_at: iso(60_000), files: ['src/'], attempts: 1, runs: [{ started: iso(600_000) }], timeline: [] }
    const merged = { id: 'T-1948', title: 'merged', status: 'done', branch: 'symcc/T-1948', merged: sha(1), created_at: iso(3_600_000), updated_at: iso(420_000), files: ['src/'], attempts: 1, timeline: [{ kind: 'merged', at: iso(420_000), text: 'try 1 → merged into main' }] }
    const board = { ...emptyBoard(), tasks: [doing, merged], branches: { into: 'main', commits, tasks: { 'T-1950': { ahead: 1, behind: 0, base: sha(1) } }, at: nowMs } }
    const v = panelView(board as never, { project: 'p', dir: '/tmp/p', nowMs })
    const core = liveBranchBlocks(board as never, nowMs, 200)[0]!.rows
    expect(core.map(r => [r.id, r.tone])).toEqual([['T-1950', 'text'], ['T-1948', 'dim']])
    expect(v.branches![0]!.rows.map(r => [r.id, !!r.dim])).toEqual([['T-1950', false], ['T-1948', true]])
    const html = renderToHtml(BranchesView({ blocks: v.branches, onTask: () => undefined }))
    const li = (id: string) => {
      const at = html.lastIndexOf('<li', html.indexOf(`>${id}<`))
      return html.slice(at, html.indexOf('>', at))
    }
    expect(li('T-1948')).toContain('is-dim')
    expect(li('T-1950')).not.toContain('is-dim')
    expect(html).toContain('merged 7m ago (1111111)')

    // an open branch started further back runs its line through the merged row (a pass cell): that line keeps its colour
    const back = { ...board, branches: { ...board.branches, tasks: { 'T-1950': { ahead: 1, behind: 3, base: sha(4) } } } }
    const v2 = panelView(back as never, { project: 'p', dir: '/tmp/p', nowMs })
    const row = v2.branches![0]!.rows.find(r => r.id === 'T-1948')!
    expect(row.dim).toBe(true)
    expect(row.cells).toContain('pass')
    const html2 = renderToHtml(BranchesView({ blocks: v2.branches, onTask: () => undefined }))
    const mergedLi = html2.slice(html2.lastIndexOf('<li', html2.indexOf('>T-1948<')), html2.indexOf('</li>', html2.indexOf('>T-1948<')))
    expect(mergedLi).toContain('branch-at is-pass')
    const css = (await webviewCss('now.css')).replace(/\/\*[\s\S]*?\*\//g, '')
    const dimRules = [...css.matchAll(/([^{}]*\.is-dim[^{}]*)\{([^}]*)\}/g)].map(m => [m[1]!.trim(), m[2]!] as const)
    expect(dimRules.length).toBeGreaterThan(0)
    for (const [sel, body] of dimRules) {
      if (!/--branch\s*:|border(-left)?(-color)?\s*:/.test(body)) continue
      expect(sel).not.toContain('is-pass')
      for (const one of sel.split(',')) expect(one.trim()).toMatch(/is-line|is-corner|is-tee::after|branch-tail|branch-dot/)
    }
  })

  test('T-1899: a task waiting on a running one is drawn inside that lane, with no floating tooltip over the Branches under it', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const busy = t('T-1', 'Busy one', 'doing', { branch: 'symcc/T-1', attempts: 1, runs: [{ started: iso(5) }] })
    const branches = { into: 'main', commits: [{ sha: 'a'.repeat(40), at: nowMs - 600_000 }], tasks: { 'T-1': { ahead: 1, behind: 0, base: 'a'.repeat(40) } }, at: nowMs }
    const v = panelView({ ...emptyBoard(), tasks: [busy, t('T-2', 'VS Code Tasks tab: Running lanes', 'todo', { after: ['T-1'] })], branches, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    expect(v.branches?.length).toBe(1)
    const tree = WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined })
    const html = renderToHtml(tree)
    const train = findVNode(tree, x => x.type === 'button' && String(x.props.className ?? '').includes('train'))!
    // the row's words are its own text, never a hover tooltip that floats over the rows below
    expect(train.props.title).toBeUndefined()
    expect(train.props['aria-label']).toContain('T-2 VS Code Tasks tab')
    const running = html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
    const branchesAt = html.indexOf('<section data-heading="Branches"')
    expect(branchesAt).toBeGreaterThan(-1)
    const lane = running.slice(running.indexOf('<li class="lane'))
    expect(lane.indexOf('class="rows lane-waiting"')).toBeGreaterThan(-1)
    expect(lane.slice(0, lane.indexOf('class="rows lane-waiting"'))).toContain('Busy one')
    expect(html.slice(branchesAt).replace(/<[^>]+>/g, '')).not.toContain('waits')
    expect(html.slice(branchesAt)).not.toContain('title="└─◇')
  })

  test('T-2095: the Running section starts open, also on a narrow (stacked) page', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const busy = { id: 'T-1', title: 'Busy one', status: 'doing', created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], branch: 'symcc/T-1', attempts: 1, runs: [{ started: iso(5) }] }
    const v = panelView({ ...emptyBoard(), tasks: [busy], mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const idle = panelView({ ...emptyBoard(), mode: 'auto', max_parallel: 3 } as never, { project: 'p', dir: '/tmp/p', nowMs })
    for (const view of [v, idle])
      for (const stacked of [false, true]) {
        const tree = WorkViews({ view, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined, stacked })
        expect(findVNode(tree, x => x.props.heading === 'Running')?.props.open).toBe(true)
      }
  })

  test('T-2098: each Now section has a light sentence-case title with a plain count, folds and unfolds on a tap, and keeps its starting state', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { Section } = await import('../extension/webview/section')
    const need: PanelNeed = { id: 'T-2', kind: 'question', title: 'Which format?', meta: 'T-2 · asks', choices: [], actions: [] }
    const v = { ...view(), needs: [need], counts: { ...view().counts, needs: 1 } } as PanelView
    const titleRow = (html: string, heading: string) => {
      const at = html.indexOf(`<section data-heading="${heading}"`)
      return html.slice(at, html.indexOf('<div class="section-body"', at))
    }
    for (const stacked of [false, true]) {
      const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined, stacked }))
      expect([...html.matchAll(/<section data-heading="([^"]+)"/g)].map(m => m[1])).toEqual(['Needs you', 'Running', 'Branches', 'Today'])
      // no collapsible header bar, no round badges
      expect(html).not.toContain('slot="decorations"')
      expect(html).not.toContain('variant="counter"')
      expect(html).not.toContain('activity-bar-counter')
      // the title as written (sentence case), the count as plain text beside it; Needs you keeps its accent class
      expect(titleRow(html, 'Needs you')).toContain('<span class="section-title">Needs you</span><span class="section-count">1</span>')
      expect(titleRow(html, 'Needs you')).toContain('class="view now-section is-needs is-open"')
      expect(titleRow(html, 'Branches')).toContain('<span class="section-title">Branches</span><span class="section-count">1</span>')
      const running = v.counts.running ? `<span class="section-count">${v.counts.running}</span>` : ''
      expect(titleRow(html, 'Running')).toContain(`<span class="section-title">Running</span>${running}</button>`)
      // Today's range choices stay on its title row
      expect(titleRow(html, 'Today')).toContain('class="today-ranges"')
      // starting states: Needs you and Running open; Branches and Today open, folded on a narrow (stacked) page
      const expanded = (heading: string) => titleRow(html, heading).match(/aria-expanded="(\w+)"/)?.[1]
      expect([expanded('Needs you'), expanded('Running'), expanded('Branches'), expanded('Today')]).toEqual(['true', 'true', String(!stacked), String(!stacked)])
    }
    // a tap on the title folds the section, a second unfolds it; the body (the same content) stays, only hidden
    const slots: unknown[] = []
    const draw = (open: boolean) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return Section({ heading: 'Running', count: 2, open, children: makeElement('ul', { className: 'rows', children: makeElement('li', { children: 'lane' }) }) as never })
      } finally {
        hookSlots = null
      }
    }
    const tap = (tree: Renderable) => (findVNode(tree, x => x.props.className === 'section-toggle')!.props.onClick as () => void)()
    const body = (tree: Renderable) => renderToHtml(findVNode(tree, x => x.props.className === 'section-body')!.props.children as Renderable)
    const first = draw(true)
    expect(renderToHtml(first)).toContain('aria-expanded="true"')
    tap(first)
    const folded = draw(true)
    expect(renderToHtml(folded)).toContain('aria-expanded="false"')
    expect(findVNode(folded, x => x.props.className === 'section-body')!.props.hidden).toBe(true)
    expect(body(folded)).toBe(body(first))
    // the owner's fold is kept over redraws with the same starting state
    expect(renderToHtml(draw(true))).toContain('aria-expanded="false"')
    tap(folded)
    const unfolded = draw(true)
    expect(renderToHtml(unfolded)).toContain('aria-expanded="true"')
    expect(findVNode(unfolded, x => x.props.className === 'section-body')!.props.hidden).toBe(false)
    // a new starting state (the page turned narrow) wins over an earlier tap
    expect(renderToHtml(draw(false))).toContain('aria-expanded="false"')
    // and a change back (narrow, then wide again) wins too: the earlier fold does not come back
    tap(draw(true))
    expect(renderToHtml(draw(true))).toContain('aria-expanded="false"')
    expect(renderToHtml(draw(false))).toContain('aria-expanded="false"')
    expect(renderToHtml(draw(true))).toContain('aria-expanded="true"')
    // the reverse: unfolded on a narrow page, then wide, then narrow again, it is folded
    tap(draw(false))
    expect(renderToHtml(draw(false))).toContain('aria-expanded="true"')
    expect(renderToHtml(draw(true))).toContain('aria-expanded="true"')
    expect(renderToHtml(draw(false))).toContain('aria-expanded="false"')
  })

  test('T-1793/T-2035: the Now pane ends with one dim line saying what ⌀ and ⌕ mean, outside the views that scroll', async () => {
    await loadChat()
    const { WorkViews, NOW_LEGEND } = await import('../extension/webview/now')
    const html = renderToHtml(WorkViews({ view: view(), steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    // the scrolling views hold no legend: it is the pane's own last child (see the Now pane test)
    expect(html).not.toContain('now-legend')
    expect(html.startsWith('<div class="views">')).toBe(true)
    expect(NOW_LEGEND).toBe('⌀ = tokens · ⌕ = checker')
    expect(html).not.toContain('✧')
  })

  test('T-1770: Up next sits in the Running view under the running tasks, like the Live tab: at most 3, a stuck one marked, then "+N more"; no Up next view', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const tasks = [
      t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] }),
      t('T-2', 'Waits on busy', 'todo', { after: ['T-1'] }),
      t('T-3', 'Broke', 'failed'),
      t('T-4', 'Stuck one', 'todo', { after: ['T-3'], priority: -1 }),
      t('T-5', 'Free A', 'todo'),
      t('T-6', 'Free B', 'todo'),
      t('T-7', 'Free C', 'todo'),
    ]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    expect(v.upNext.tasks[0]).toEqual({ id: 'T-4', title: 'Stuck one', stuck: 'waits T-3, failed' })
    expect(v.upNext.tasks.map(x => x.id)).not.toContain('T-2')
    // T-1792: T-2 hangs under T-1's lane, so Up next's "+N more" no longer counts it
    expect(v.upNext.more).toBe(0)
    const opened: string[] = []
    const tree = WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: id => opened.push(id) })
    const html = renderToHtml(tree)
    const headings = [...html.matchAll(/<section data-heading="([^"]+)"/g)].map(m => m[1])
    expect(headings).toContain('Running')
    expect(headings).not.toContain('Up next')
    // the Running view: the running task, then Up next below it with the stuck mark, then "+N more"
    const running = html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
    const at = (s: string) => running.indexOf(s)
    for (const s of ['Busy one', '>Up next<', 'Stuck one', '(waits T-3, failed)', 'Free A', 'Free B', '+1 more']) expect(at(s)).toBeGreaterThan(-1)
    expect(at('>Up next<')).toBeGreaterThan(at('Busy one'))
    expect(at('Stuck one')).toBeGreaterThan(at('>Up next<'))
    expect(at('+1 more')).toBeGreaterThan(at('Free B'))
    expect(running).not.toContain('Free C')
    // T-1792: the task waiting on the running one hangs under its lane, above Up next
    expect(at('Waits on busy')).toBeGreaterThan(at('Busy one'))
    expect(at('>Up next<')).toBeGreaterThan(at('Waits on busy'))
    // clicks open the task on the Tasks tab, "+N more" the first one not shown
    ;(findVNode(tree, x => x.type === 'button' && x.props.title === 'T-4 Stuck one (waits T-3, failed)')!.props.onClick as () => void)()
    ;(findVNode(tree, x => x.type === 'button' && typeof x.props.className === 'string' && x.props.className.includes('more'))!.props.onClick as () => void)()
    expect(opened).toEqual(['T-4', 'T-7'])
  })

  test('T-1792: a just merged task sits under Running, dim, "merged 3m ago" with its size; no separate Just merged view', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const tasks = [
      { id: 'T-1', title: 'Busy one', status: 'doing', created_at: iso(60), updated_at: iso(5), files: ['src/'], timeline: [], attempts: 1, runs: [{ started: iso(5) }] },
      { id: 'T-7', title: 'CSV export', status: 'done', created_at: iso(90), updated_at: iso(3), files: ['src/'], attempts: 1, merged: '1a2b3c4', size: { files: 25, added: 539, removed: 3722 }, timeline: [{ kind: 'merged', at: iso(3), text: 'merged' }] },
    ]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const headings = [...html.matchAll(/<section data-heading="([^"]+)"/g)].map(m => m[1])
    expect(headings).not.toContain('Just merged')
    const running = html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
    const text = running.replace(/<[^>]+>/g, '')
    expect(text).toContain('CSV export')
    expect(text).toContain('merged 3m ago · try 1/3')
    expect(text).toContain('+539 −3,722')
    expect(running.indexOf('CSV export')).toBeGreaterThan(running.indexOf('Busy one'))
    expect(running).toContain('class="lane merged"')
  })

  test('T-1957: no Now row stays selected when its task is the open one; hover greys it and a click still opens it', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const tasks = [
      { id: 'T-1', title: 'Busy one', status: 'doing', created_at: iso(60), updated_at: iso(5), files: ['src/'], timeline: [], attempts: 1, runs: [{ started: iso(5) }] },
      { id: 'T-5', title: 'Free A', status: 'todo', created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [] },
      { id: 'T-7', title: 'CSV export', status: 'done', created_at: iso(90), updated_at: iso(3), files: ['src/'], attempts: 1, merged: '1a2b3c4', timeline: [{ kind: 'merged', at: iso(3), text: 'merged' }] },
    ]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    for (const open of ['T-1', 'T-5', 'T-7']) {
      const opened: string[] = []
      // the open task as the old selectedTask prop carried it; the Now pane must ignore it
      const props = { view: v, steps: {}, focus: null, onSay: () => undefined, onTask: (id: string) => opened.push(id), selectedTask: open }
      const tree = WorkViews(props)
      const html = renderToHtml(tree)
      const running = html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
      expect(running).toContain('class="lane lane-divided"')
      expect(running).toContain('class="lane merged"')
      expect(running).toContain('Free A')
      expect(running).not.toMatch(/class="[^"]*\bselected\b/)
      expect(running).not.toContain('aria-pressed')
      const row = findVNode(tree, x => x.type === 'button' && String(x.props.title ?? '').startsWith(`${open} `))!
      ;(row.props.onClick as () => void)()
      expect(opened).toEqual([open])
    }
    const css = (await webviewCss('now.css')).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toContain('.selected')
    expect(css).toMatch(/\.row:hover \{[^}]*background: var\(--hover\)/)
    expect(await webviewCss('styles.css')).toContain('--hover: var(--vscode-list-hoverBackground')
  })

  test('T-1792: the tasks waiting on a running task hang under its lane (3 deep, then "+N more waiting"); a click opens one; Up next does not count them', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const busy = t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] })
    const runningOf = (html: string) => html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
    // two tasks waiting on T-1: both under its lane
    const two = panelView({ tasks: [busy, t('T-2', 'First waiter', 'todo', { after: ['T-1'] }), t('T-3', 'Second waiter', 'todo', { after: ['T-1'] })], mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const lane = two.lanes.find(l => l.id === 'T-1')!
    expect(lane.waiting?.map(w => [w.id, w.depth])).toEqual([['T-2', 1], ['T-3', 1]])
    expect(two.upNext).toEqual({ tasks: [], more: 0 })
    const opened: string[] = []
    const tree = WorkViews({ view: two, steps: {}, focus: null, onSay: () => undefined, onTask: id => opened.push(id) })
    const running = runningOf(renderToHtml(tree))
    const text = running.replace(/<[^>]+>/g, '')
    // T-1934: the "└─" is drawn as CSS tree lines, not text; the row's accessible label keeps core's whole line
    expect(text).toContain('◇T-2First waiterwaits')
    expect(text).toContain('◇T-3Second waiterwaits')
    expect(text).not.toContain('└─')
    expect(running).toContain('└─◇ T-2 First waiter  waits"')
    expect(running).toContain('└─◇ T-3 Second waiter  waits"')
    expect(running.indexOf('First waiter')).toBeGreaterThan(running.indexOf('Busy one'))
    expect(running).not.toContain('>Up next<')
    ;(findVNode(tree, x => x.type === 'button' && String(x.props['aria-label'] ?? '').includes('T-3 Second waiter'))!.props.onClick as () => void)()
    expect(opened).toEqual(['T-3'])
    // four in a chain on T-1: three deep, then "+1 more waiting"; Up next counts none of them
    const chain = [busy, t('T-2', 'Wait A', 'todo', { after: ['T-1'] }), t('T-3', 'Wait B', 'todo', { after: ['T-2'] }), t('T-4', 'Wait C', 'todo', { after: ['T-3'] }), t('T-5', 'Wait D', 'todo', { after: ['T-4'] })]
    const four = panelView({ tasks: chain, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const rows = four.lanes.find(l => l.id === 'T-1')!.waiting!
    expect(rows.map(w => [w.id, w.depth])).toEqual([['T-2', 1], ['T-3', 2], ['T-4', 3], [undefined, 1]])
    expect(rows[3]!.segs.map(s => s.text).join('')).toBe('└─ +1 more waiting')
    expect(four.upNext).toEqual({ tasks: [], more: 0 })
    const html4 = runningOf(renderToHtml(WorkViews({ view: four, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined })))
    expect(html4).toContain('+1 more waiting')
    // T-1934: the "+N more waiting" row hangs on the same line, as the last at depth 1 (its line stops there)
    const moreAt = html4.lastIndexOf('<li', html4.indexOf('+1 more waiting'))
    const moreRow = html4.slice(moreAt, html4.indexOf('</li>', moreAt))
    expect(moreRow).toMatch(/^<li class="train-last" data-depth="1"[^>]*><span class="row train more dim"[^>]*><span class="tree-guides" aria-hidden="true"><span class="tree-guide tree-elbow">/)
    expect(moreRow.replace(/<[^>]+>/g, '')).not.toContain('└─')
    expect(html4).not.toContain('Wait D')
    expect(html4).not.toContain('>Up next<')
  })

  test('T-1956: a waiting row shows its whole title in a title span (the panel cuts it) and core\'s state words in a right-aligned span', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const long = 'VS Code dependency graph: draw every waiting task with its full title'
    const tasks = [
      t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] }),
      t('T-7', 'Other busy', 'doing', { attempts: 1, runs: [{ started: iso(4) }] }),
      t('T-2', long, 'todo', { after: ['T-1'] }),
      t('T-3', 'Also waits on two', 'todo', { after: ['T-1', 'T-7'] }),
    ]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const all = v.lanes.flatMap(l => l.waiting ?? [])
    const two = all.find(w => w.id === 'T-2')!
    const three = all.find(w => w.id === 'T-3')!
    // the view carries the title uncut (core's line cuts it) and core's words after it
    expect(two.title).toBe(long)
    expect(two.segs.map(s => s.text).join('')).not.toContain(long)
    expect(two.state?.map(s => s.text).join('')).toBe('waits')
    expect(three.title).toBe('Also waits on two')
    expect(three.state?.map(s => s.text).join('')).toMatch(/^waits {2}\+ also T-\d+$/)
    const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const list = html.split('<li').filter(r => r.includes('class="row train"')).join('<li')
    const row = ('<li' + list).split('<li').find(r => r.includes('>T-2<'))!
    expect(row).toContain(`<span class="train-title" title="${long}">${long}</span>`)
    expect(row).toMatch(/<span class="train-title"[^>]*>[^<]*<\/span><span class="train-state"><span[^>]*>waits<\/span><\/span>/)
    expect(list.split('<li').find(r => r.includes('>T-3<'))).toMatch(/<span class="train-state">.*\+ also <span class="task-ref">T-\d+/)
    // the "+N more waiting" row and the aria label keep core's line
    expect(row).toContain(`aria-label="└─◇ T-2 ${two.segs.find(s => s.tone === 'wait')!.text.trim()}  waits"`)
    const css = await readFile(join(dirname(fileURLToPath(import.meta.url)), '../extension/webview/now.css'), 'utf8')
    expect(css).toMatch(/\.train-title \{[^}]*flex: 1 1 auto;[^}]*text-overflow: ellipsis;/)
    expect(css).toMatch(/\.train-state \{[^}]*margin-left: auto;/)
  })

  test('T-1934: waiting rows hang from the lane as CSS tree lines, depth carried through, the last sibling ending its line', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const busy = t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] })
    const tasks = [busy, t('T-2', 'Wait A', 'todo', { after: ['T-1'] }), t('T-3', 'Wait B', 'todo', { after: ['T-2'] }), t('T-4', 'Wait C', 'todo', { after: ['T-1'] })]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    expect(v.lanes.find(l => l.id === 'T-1')!.waiting!.map(w => [w.id, w.depth])).toEqual([['T-2', 1], ['T-3', 2], ['T-4', 1]])
    const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    expect(html).toContain('has-waiting')
    const list = html.slice(html.indexOf('class="rows lane-waiting"'), html.indexOf('</ul>', html.indexOf('class="rows lane-waiting"')))
    const rows = list.split('<li').slice(1)
    const guides = (row: string) => [...row.matchAll(/tree-guide tree-(\w+)/g)].map(m => m[1])
    // T-2: depth 1, more siblings below (a tee); T-3: depth 2 under T-2, last of its level (an elbow) while T-2's line runs on
    // to T-4 (a pipe); T-4: depth 1, the last one, its line stops (an elbow)
    expect(rows.map(r => r.match(/data-depth="(\d)"/)?.[1])).toEqual(['1', '2', '1'])
    expect(rows.map(guides)).toEqual([['tee'], ['pipe', 'elbow'], ['elbow']])
    expect(rows.map(r => r.includes('train-last'))).toEqual([false, true, true])
    expect(list.replace(/<[^>]+>/g, '')).not.toContain('└─')
    expect(list).toContain('class="train-node"')
  })

  test('T-1792: Up next\'s "+N more" opens a task it counts, never one already hung under a running lane', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const tasks = [t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] }), t('T-2', 'Hung one', 'todo', { after: ['T-1'] }), t('T-4', 'Free one', 'todo'), t('T-5', 'Behind free', 'todo', { after: ['T-4'] })]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    expect(v.upNext).toEqual({ tasks: [{ id: 'T-4', title: 'Free one' }], more: 1, firstMore: 'T-5' })
    const opened: string[] = []
    const tree = WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: id => opened.push(id) })
    expect(renderToHtml(tree)).toContain('+1 more')
    ;(findVNode(tree, x => x.type === 'button' && typeof x.props.className === 'string' && x.props.className.includes('more'))!.props.onClick as () => void)()
    expect(opened).toEqual(['T-5'])
  })

  test('T-1790: panelView passes the Now line (agents busy, running or next scout); the work pane draws "Now: agents 1/3 busy" as the first row of Today (T-1897) and the scout part opens Scouts', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const tasks = [{ id: 'T-1', title: 'Busy one', status: 'doing', created_at: iso(60), updated_at: iso(5), files: ['src/'], timeline: [], attempts: 1, runs: [{ started: iso(5) }] }]
    const scout = (name: string, more: Record<string, unknown>) => ({ name, every_minutes: 60, last_run: null, running: false, paused: false, ...more })
    const board = (scouts: unknown[]) => ({ tasks, mode: 'auto', max_parallel: 3, checker: true, scouts }) as never
    // a scout running: its name and time, then the next one due
    const v = panelView(board([scout('gaps-bot', { running: true, started: true, last_run: iso(4) }), scout('simplify', { next_run: new Date(nowMs + 40 * 60_000 + 20_000).toISOString() })]), { project: 'p', dir: '/tmp/p', nowMs })
    expect(v.now?.busy).toBe(1)
    expect(v.now?.max).toBe(3)
    expect(v.now!.scouts.map(s => s.text).join('')).toBe('⌕ gaps-bot 4m · next: simplify in 40m')
    const opened: string[] = []
    const tree = WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined, onScouts: () => opened.push('scouts') })
    const html = renderToHtml(tree)
    // T-1897: the Now line is Today's first row (as the terminal's ▍Today), not on its own above Needs you
    const today = html.slice(html.indexOf('<section data-heading="Today"'))
    const rowAt = today.indexOf('data-today-row="now"')
    expect(rowAt).toBeGreaterThan(-1)
    expect(today.indexOf('data-today-row=')).toBe(rowAt)
    expect(html.indexOf('class="now-line"')).toBeGreaterThan(html.indexOf('<section data-heading="Today"'))
    expect(html.indexOf('class="now-line"')).toBeGreaterThan(html.indexOf('<section data-heading="Needs you"'))
    const line = today.slice(today.lastIndexOf('<dt', today.indexOf('class="now-line"')), today.indexOf('</dd>', today.indexOf('class="now-line"')))
    expect(line.replace(/<\/dt>/, ': ').replace(/<[^>]+>/g, '')).toBe('Now: agents 1/3 busy · ⌕ gaps-bot 4m · next: simplify in 40m')
    // the mode stays in the title bar only
    expect(line).not.toContain('auto merge')
    // in every range
    expect(v.today!.map(t => t.rows[0]?.key)).toEqual(['now', 'now', 'now', 'now'])
    ;(findVNode(tree, x => x.type === 'button' && x.props.className === 'now-line-scouts')!.props.onClick as () => void)()
    expect(opened).toEqual(['scouts'])
    // no scout running: the next one due alone
    const next = panelView(board([scout('simplify', { next_run: new Date(nowMs + 40 * 60_000 + 20_000).toISOString() })]), { project: 'p', dir: '/tmp/p', nowMs })
    expect(next.now!.scouts.map(s => s.text).join('')).toBe('⌕ next: simplify in 40m')
    // no scouts at all: no scout part, no button
    const none = panelView(board([]), { project: 'p', dir: '/tmp/p', nowMs })
    expect(none.now).toEqual({ busy: 1, max: 3, scouts: [] })
    const bare = WorkViews({ view: none, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined })
    expect(findVNode(bare, x => x.type === 'button' && x.props.className === 'now-line-scouts')).toBeUndefined()
    expect(renderToHtml(bare).replace(/<[^>]+>/g, '')).toContain('Nowagents 1/3 busy')
  })

  test('T-1770: with nothing running, the Running view shows why (the idle text) and still lists Up next', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { panelView } = await import('../view')
    const nowMs = Date.now()
    const iso = new Date(nowMs - 60_000).toISOString()
    const tasks = [{ id: 'T-9', title: 'Waiting work', status: 'todo', created_at: iso, updated_at: iso, files: ['src/'], timeline: [] }]
    const v = panelView({ tasks, mode: 'paused', max_parallel: 3 } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const running = html.slice(html.indexOf('<section data-heading="Running"'), html.indexOf('</section>', html.indexOf('<section data-heading="Running"')))
    expect(running).toContain(v.idle.text)
    expect(running.indexOf('Waiting work')).toBeGreaterThan(running.indexOf(v.idle.text))
  })

  test("Today's range choices switch the heading and rows; a range missing from the view falls back to the first", async () => {
    await loadChat()
    const { TodayView } = await import('../extension/webview/now-today')
    const slots: unknown[] = []
    const draw = (today: PanelView['today']) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TodayView({ today })
      } finally {
        hookSlots = null
      }
    }
    const first = draw(view().today)
    expect(findVNode(first, v => v.type === 'section')?.props['data-heading']).toBe('Today')
    expect(findVNode(first, v => v.type === 'button' && v.props['aria-pressed'] === true)?.props.children).toBe('today')
    pressRange(first, '7 days')
    const after = draw(view().today)
    expect(findVNode(after, v => v.type === 'section')?.props['data-heading']).toBe('Last 7 days')
    expect(renderToHtml(after)).toContain('✓ 7 merged')
    expect(renderToHtml(after)).toContain('first try 70%')
    expect(findVNode(after, v => v.type === 'button' && v.props['aria-pressed'] === true)?.props.children).toBe('7 days')
    // the chosen range is gone from a later view: the first range shows
    const fallback = draw(view().today!.filter(t => t.range !== 'week'))
    expect(findVNode(fallback, v => v.type === 'section')?.props['data-heading']).toBe('Today')
  })

  test("T-1785: Today's range choices sit on the section's title row (one line); a click switches the range and never folds the section", async () => {
    await loadChat()
    const { TodayView } = await import('../extension/webview/now-today')
    const slots: unknown[] = []
    const draw = (stacked = false) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TodayView({ today: view().today, stacked })
      } finally {
        hookSlots = null
      }
    }
    const openOf = (tree: Renderable) => findVNode(tree, v => v.props.className === 'section-toggle')?.props['aria-expanded']
    const first = draw()
    const html = renderToHtml(first)
    const titleRow = findVNode(first, v => v.props.className === 'section-head')!
    const header = findVNode(titleRow, v => v.props.className === 'today-ranges')
    expect(header).toBeDefined()
    const inHeader = renderToHtml(header!)
    for (const label of ['today', 'yesterday', '7 days', 'all']) expect(inHeader).toContain(`>${label}</button>`)
    expect(inHeader.match(/· /g)?.length).toBe(3)
    // only the header has the choices: no second row of them in the body
    expect(html.match(/>yesterday<\/button>/g)?.length).toBe(1)
    // the choices sit beside the fold toggle, not inside it, so a click on one never folds the section
    expect(findVNode(findVNode(first, v => v.props.className === 'section-toggle')!, v => v.props.className === 'today-ranges')).toBeUndefined()
    pressRange(first, '7 days')
    const after = draw()
    expect(findVNode(after, v => v.type === 'section')?.props['data-heading']).toBe('Last 7 days')
    expect(openOf(after)).toBe(true)
    expect(findVNode(after, v => v.type === 'button' && v.props['aria-pressed'] === true)?.props.children).toBe('7 days')
    // stacked (folded) mode: the section starts folded and the choices still show on its title row
    const folded = draw(true)
    expect(openOf(folded)).toBe(false)
    expect(renderToHtml(findVNode(folded, v => v.props.className === 'section-head')!)).toContain('>all</button>')
  })

  test('T-1769: the Hours row is a 24-bar chart: heights to the busiest hour, the hours to come empty, a tooltip per hour, ticks and the busiest line', async () => {
    await loadChat()
    const { TodayView } = await import('../extension/webview/now-today')
    const hours = [0, 0, 0, 0, 0, 0, 0, 0, 0, 2_000_000, 8_000_000, 4_000_000]
    const chart = { hours, days: 7, tips: hours.map((n, h) => `${String(h).padStart(2, '0')}:00 · ${n / 1e6}M`), busiest: 'busiest 10:00 · 8M', current: true }
    const today: PanelView['today'] = [{ range: 'today', label: 'today', name: 'Today', rows: [{ key: 'hours', label: 'Hours', segs: [{ text: '00▕▁█▏24', tone: 'dim' }], chart }] }]
    const tree = TodayView({ today })
    const bars: VNode[] = []
    const walk = (n: Renderable) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (n == null || typeof n !== 'object') return
      if (typeof n.type === 'function') return walk((n.type as (p: Record<string, unknown>) => Renderable)(n.props))
      if (n.props['data-hour'] !== undefined) bars.push(n)
      walk(n.props.children as Renderable)
    }
    walk(tree)
    expect(bars.length).toBe(24)
    expect(bars.slice(9, 12).map(b => b.props['data-pct'])).toEqual([25, 100, 50])
    expect(bars[0]!.props['data-pct']).toBe(0)
    // hours still to come: no height figure and no tooltip
    expect(bars.slice(12).every(b => b.props['data-pct'] === undefined && b.props.title === undefined)).toBe(true)
    expect(bars[10]!.props.title).toBe('10:00 · 8M')
    const html = renderToHtml(tree)
    expect(html).toContain('<div class="today-hours-busiest dim">busiest 10:00 · 8M</div>')
    for (const t of ['00', '06', '12', '18', '24']) expect(html).toContain(`<span>${t}</span>`)
    // the text sparkline is gone from the panel
    expect(html).not.toContain('▕')
  })

  test('T-1786: the Tokens row draws a stacked bar, one part per who as wide as its share, in its color, with the text shares kept', async () => {
    await loadChat()
    const { TodayView } = await import('../extension/webview/now-today')
    const bar = [
      { who: 'workers', tokens: 63_000_000, share: '63%' },
      { who: 'checkers', tokens: 20_000_000, share: '20%' },
      { who: 'scouts', tokens: 17_000_000, share: '17%' },
    ]
    const segs = [{ text: '100M', tone: 'text' }, { text: ' · ', tone: 'dim' }, { text: 'workers 63%', tone: 'workers' }, { text: ' · ', tone: 'dim' }, { text: 'checkers 20%', tone: 'checkers' }, { text: ' · ', tone: 'dim' }, { text: 'scouts 17%', tone: 'scouts' }]
    const today: PanelView['today'] = [{ range: 'today', label: 'today', name: 'Today', rows: [{ key: 'tokens', label: 'Tokens', segs, bar }] }]
    const tree = TodayView({ today })
    const parts: VNode[] = []
    const walk = (n: Renderable) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (n == null || typeof n !== 'object') return
      if (typeof n.type === 'function') return walk((n.type as (p: Record<string, unknown>) => Renderable)(n.props))
      if (n.props['data-who'] !== undefined) parts.push(n)
      if (n.type === 'span' && typeof n.props.children === 'string') spans.push(n)
      walk(n.props.children as Renderable)
    }
    const spans: VNode[] = []
    walk(tree)
    expect(parts.map(p => [p.props['data-who'], p.props['data-pct'], p.props.title])).toEqual([['workers', 63, 'workers 63%'], ['checkers', 20, 'checkers 20%'], ['scouts', 17, 'scouts 17%']])
    expect(parts.map(p => (p.props.style as { width: string }).width)).toEqual(['63%', '20%', '17%'])
    const colors = parts.map(p => (p.props.style as { background: string }).background)
    expect(new Set(colors).size).toBe(3)
    // the text shares stay, each in the same color as its part of the bar
    const textColor = (t: string) => (spans.find(s => s.props.children === t)?.props.style as { color?: string } | undefined)?.color
    expect(['workers 63%', 'checkers 20%', 'scouts 17%'].map(textColor)).toEqual(colors)
  })

  test("T-2053/T-2084: the Memory page draws Lead rules before Organizational memory, in core's words: each lead part with its rules, the latest changes with date and reason; an empty lead.md its one line", async () => {
    await loadChat()
    const { Memory } = await import('../extension/webview/memory-page')
    const history = JSON.stringify({ at: '2026-12-05T12:00:00.000Z', action: 'add', part: 'Always ask', new: 'Releases <b>now</b>.', reason: 'you said so' }) + '\n'
    const lead_rules = leadRulesLive('## Decide on your own\n- Retry once on a test timeout.\n\n## Always ask\n- Releases <b>now</b>.\n', history)
    const v = panelView({ ...emptyBoard(), lead_rules } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() })
    // the panel view carries core's section as it is (no words of its own), and core's page: its parts in order and the Live line
    expect(v.leadRules).toEqual(lead_rules)
    expect(v.memory!.parts.map(p => [p.key, p.title, p.count])).toEqual([['lead-rules', 'Lead rules', 2], ['org-mem', 'Organizational memory', 0]])
    expect(v.memory!.summary).toBe('Memory: 2 rules · 0 notes')
    const draw = (view: typeof v) => {
      hookSlots = []
      hookIndex = 0
      try {
        return renderToHtml(Memory({ memory: view.memory!, rules: view.leadRules!, mem: view.orgMem, onSay: () => undefined, onTask: () => undefined }))
      } finally {
        hookSlots = null
      }
    }
    const html = draw(v)
    const at = (s: string) => html.indexOf(s)
    expect(['data-lead-part="Decide on your own"', 'Retry once on a test timeout.', 'data-lead-part="Always ask"', 'Releases &lt;b&gt;now&lt;/b&gt;.', 'data-lead-part="How to work"', '(none yet)', 'Latest changes', '2026-12-05', 'added to Always ask: &quot;Releases &lt;b&gt;now&lt;/b&gt;.&quot;', ' — you said so'].map(s => at(s) >= 0)).toEqual(Array(10).fill(true))
    expect(at('data-lead-part="Always ask"') > at('data-lead-part="Decide on your own"')).toBe(true)
    expect(at('Latest changes') > at('data-lead-part="How to work"')).toBe(true)
    expect(html).not.toContain('lead-rules-empty')
    // the two parts, each with its title and its line, lead rules first and org-mem (with its notes and delete) after
    expect(at('data-memory-part="lead-rules"') >= 0 && at('data-memory-part="org-mem"') > at('data-memory-part="lead-rules"')).toBe(true)
    expect(at('How the lead works with you') > at('data-memory-part="lead-rules"') && at('What every agent knows') > at('data-memory-part="org-mem"')).toBe(true)
    expect(at('Latest changes') < at('data-memory-part="org-mem"')).toBe(true)
    // an empty lead.md (or an older engine with no lead rules): its one line, no parts
    for (const rules of [leadRulesLive(null, null), undefined]) {
      const empty = draw(panelView({ ...emptyBoard(), ...(rules ? { lead_rules: rules } : {}) } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() }))
      expect(empty).toContain('No rules yet: the lead adds them when you say so.')
      expect(empty).not.toContain('data-lead-part')
      expect(empty.indexOf('data-memory-part="org-mem"') > empty.indexOf('data-memory-part="lead-rules"')).toBe(true)
    }
  })

  test('T-2084: Now no longer draws the Lead rules or org-mem sections; its one Memory summary line opens the Memory tab', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const lead_rules = leadRulesLive('## Decide on your own\n- Retry once on a test timeout.\n', null)
    const v = panelView({ ...emptyBoard(), lead_rules } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() })
    const opened: string[] = []
    hookSlots = []
    hookIndex = 0
    let tree: unknown
    try {
      tree = WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined, onMemory: () => opened.push('memory') })
    } finally {
      hookSlots = null
    }
    const html = renderToHtml(tree as VNode)
    expect(html).not.toContain('data-lead-part')
    expect(html).not.toContain('Retry once on a test timeout.')
    expect(html).not.toContain('Lead rules')
    expect(html).not.toContain('Organizational memory')
    expect(html).not.toContain('mem-note')
    const line = findVNode(tree as VNode, x => x.type === 'button' && x.props.className === 'memory-summary dim')!
    expect(renderToHtml(line)).toContain('Memory: 1 rule · 0 notes')
    ;(line.props.onClick as () => void)()
    expect(opened).toEqual(['memory'])
    // App's Now opens its Memory tab from that line, and the Memory tab hands the page core's parts and the lead rules
    const app = await readFile(join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'webview', 'App.tsx'), 'utf8')
    expect(app).toContain("onMemory={() => go('memory')}")
    expect(app).toContain('rules: view.leadRules')
  })
})

describe('T-13: Task reference navigation and structured session viewer', () => {
  const findVNodes = (node: Renderable, match: (v: VNode) => boolean, out: VNode[] = []): VNode[] => {
    if (node == null || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      for (const child of node) findVNodes(child, match, out)
      return out
    }
    if (!('type' in node)) return out
    if (match(node)) out.push(node)
    if (typeof node.type === 'function') return findVNodes((node.type as (p: Record<string, unknown>) => Renderable)(node.props), match, out)
    return findVNodes(node.props.children as Renderable, match, out)
  }

  const mkTask = (id: string, status: PanelTask['status'], extra: Partial<PanelTask> = {}): PanelTask => ({
    id,
    title: `Task ${id}`,
    status,
    word: status,
    kind: 'feature',
    role: 'general',
    attempts: 1,
    needsYou: status === 'waiting' || status === 'review' || status === 'failed',
    actions: [],
    sessions: [{ label: 'Try 1', agent: `worker-${id}`, running: status === 'doing' }],
    ...extra,
  })

  const mkView = (tasks: PanelTask[], extra: Partial<PanelView> = {}): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: {
        needs: tasks.filter(t => t.needsYou).length,
        running: tasks.filter(t => t.status === 'doing').length,
        next: tasks.filter(t => t.status === 'todo').length,
        doneToday: tasks.filter(t => t.status === 'done').length,
        backlog: tasks.filter(t => t.status === 'backlog').length,
      },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      needs: [],
      lanes: [],
      next: tasks.filter(t => t.status === 'todo'),
      tasks,
      news: [],
      scouts: [],
      orgMem: { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [], notes: [] },
      ...extra,
    }) as PanelView

  test('blue T-n task references navigate across Markdown (plain and inline code), Chat, Needs, Timeline, Worktrees, Scouts, Memory, and Board', async () => {
    await loadChat()
    const [partsMod, nowMod, needsMod, boardMod, timelineMod, worktreesMod] = await Promise.all([
      import('../extension/webview/parts'),
      import('../extension/webview/now'),
      import('../extension/webview/now-needs'),
      import('../extension/webview/board-page'),
      import('../extension/webview/timeline'),
      import('../extension/webview/worktrees'),
    ])
    const { Markdown } = partsMod
    const { WorkViews } = nowMod
    const { NeedBody } = needsMod
    const { Board } = boardMod
    const { TaskTimelinePanel } = timelineMod
    const { Worktrees } = worktreesMod

    // 1. Markdown's link and inline-code renderers turn both #task:T-12 and inline code `T-13` into clickable .task-ref buttons
    const mdClicked: string[] = []
    const mdTree = Markdown({ text: 'Fixed T-12 and linked `T-13` cleanly.', onTask: id => mdClicked.push(id) }) as unknown as VNode
    const mdChild = mdTree.props.children as VNode
    const mdComponents = mdChild.props.components as {
      a: (p: { href?: string; children?: unknown }) => VNode
      code: (p: { children?: unknown }) => VNode
    }
    const taskLinkBtn = mdComponents.a({ href: '#task:T-12', children: 'T-12' })
    const taskCodeBtn = mdComponents.code({ children: 'T-13' })
    expect(taskLinkBtn.type).toBe('button')
    expect(taskLinkBtn.props.className).toBe('task-ref')
    expect(taskCodeBtn.type).toBe('button')
    expect(taskCodeBtn.props.className).toBe('task-ref')
    ;(taskLinkBtn.props.onClick as () => void)()
    ;(taskCodeBtn.props.onClick as () => void)()
    expect(mdClicked).toEqual(['T-12', 'T-13'])

    // 2. NeedBody header T-n and body text T-n invoke onTask
    const needClicked: string[] = []
    const t12 = mkTask('T-12', 'review', {
      title: 'Fix auth',
      done: 'Depends on T-13.',
      checker: { title: 'Checker', ok: true, file: '.symcc/reports/c.md', text: 'Matches T-13 spec.' },
      timeline: [{ mark: '●', tone: 'step', at: '10:00', said: 'Unblocked T-13' }],
    })
    const needTree = NeedBody({
      need: {
        id: 'T-12',
        kind: 'review',
        title: 'Fix auth',
        meta: 'T-12 · ready for review',
        text: 'Follow-up for T-13.',
        choices: [],
        actions: [],
      },
      task: t12,
      onSay: () => undefined,
      onTask: id => needClicked.push(id),
    })
    const needRefs = findVNodes(needTree, v => v.type === 'button' && v.props.className === 'task-ref')
    expect(needRefs.length).toBe(2)
    for (const btn of needRefs) (btn.props.onClick as () => void)()
    expect(needClicked).toEqual(['T-12', 'T-13'])

    // 3. TaskTimelinePanel routes T-n links in checker/timeline to onOpenBoard (not just sidebar selection)
    const boardNav: string[] = []
    const tlTree = TaskTimelinePanel({
      view: mkView([t12, mkTask('T-13', 'todo')]),
      chat: [],
      steps: {},
      selectedTaskId: 'T-12',
      onSelectTask: () => undefined,
      onOpenBoard: id => boardNav.push(id),
      onJumpChat: () => undefined,
    })
    const tlRefs = findVNodes(tlTree, v => v.type === 'button' && v.props.className === 'task-ref')
    expect(tlRefs.length).toBeGreaterThanOrEqual(1)
    for (const btn of tlRefs) (btn.props.onClick as () => void)()
    expect(boardNav).toContain('T-13')

    // 4. WorkViews passes onTask to NeedItem so clicking T-n inside a need navigates to Board
    const navCalls: string[] = []
    const wvTree = WorkViews({
      view: mkView([t12], {
        needs: [{ id: 'T-12', kind: 'review', title: 'Fix auth', meta: 'T-12 · ready for review', choices: [], actions: [] }],
      }),
      steps: {},
      focus: { id: 'T-12', seq: 1 },
      onSay: () => undefined,
      onTask: id => navCalls.push(id),
    })
    const wvRef = findVNode(wvTree, v => v.type === 'button' && v.props.className === 'task-ref')
    expect(wvRef).toBeDefined()
    ;(wvRef!.props.onClick as () => void)()
    expect(navCalls).toEqual(['T-12'])

    // 5. Worktrees T-n button calls onTask
    const wtNav: string[] = []
    const wtTree = Worktrees({
      view: mkView([t12]),
      steps: {},
      trees: {
        list: [
          {
            path: '/repo/.symcc/worktrees/T-12',
            where: '.symcc/worktrees/T-12',
            kind: 'task',
            task: 'T-12',
            branch: 'symcc/x/T-12',
            head: 'abc',
            base: 'main',
            ahead: 1,
            behind: 0,
            files: [],
            dirty: 0,
            untracked: 0,
            commits: [],
          },
        ],
        atMs: Date.now(),
      },
      onSay: () => undefined,
      onTask: id => wtNav.push(id),
    })
    const treeRowNode = findVNode(wtTree, v => typeof v.type === 'function' && (v.type as { name?: string }).name === 'TreeRow')
    expect(treeRowNode).toBeDefined()
    ;(treeRowNode!.props.onTask as (id: string) => void)('T-12')
    expect(wtNav).toEqual(['T-12'])

    // 6. Board opens a task targeted from elsewhere on its own page (T-1882), even one in a collapsed group
    const backlogTask = mkTask('T-50', 'backlog', { title: 'Archived idea' })
    const boardHtml = renderToHtml(
      Board({
        view: mkView([mkTask('T-1', 'doing'), backlogTask]),
        steps: {},
        focus: { id: 'T-50', seq: 1 },
        onSay: () => undefined,
        onTask: () => undefined,
      }),
    )
    expect(boardHtml).toContain('is-backlog')
    expect(boardHtml).toContain('data-task="T-50"')
    expect(boardHtml).toContain('<span class="title">Archived idea</span>')
  })

  test('T-1777: inline code /clear or /symcc-settings stays plain code, while real paths open as file links', async () => {
    await loadChat()
    const { Markdown, pathOf } = await import('../extension/webview/parts')
    const tree = Markdown({ text: '`/clear`' }) as unknown as VNode
    const code = ((tree.props.children as VNode).props.components as { code: (p: { children?: unknown }) => Renderable }).code
    for (const word of ['/clear', '/model', '/symcc-settings']) {
      expect(pathOf(word)).toBeNull()
      const html = renderToHtml(code({ children: word }))
      expect(html).toBe(`<code>${word}</code>`)
    }
    for (const path of ['/Users/x/a.ts', './a/b.md', '~/x/y.ts', 'src/a.ts:12', 'README.md#L4', '.symcc/reports/T-1-try-1.md']) {
      expect(pathOf(path)).not.toBe(null)
      expect(renderToHtml(code({ children: path }))).toContain('class="md-file"')
    }
  })

  test('the Scouts and Memory pages, each in its own file, open T-n links and send Run now and delete', async () => {
    await loadChat()
    const [{ Scouts }, { Memory }] = await Promise.all([import('../extension/webview/scouts-page'), import('../extension/webview/memory-page')])
    const taskRefs = (tree: unknown) => findVNodes(tree as VNode, v => v.type === 'button' && v.props.className === 'task-ref')
    askCalls.length = 0

    const scoutNav: string[] = []
    const scoutList = [{ name: 'big-files', summary: 'Suggests splitting T-12.', every: 'every day', running: false, paused: false }]
    const scoutsTree = Scouts({ scouts: scoutList, board: scoutBoard, onSay: () => undefined, onTask: id => scoutNav.push(id) })
    expect(renderToHtml(scoutsTree)).toContain('big-files')
    // the list's row has a run button; the scout's own page (Scouts' hooks: now, running, open) has its summary's links
    const runNow = findVNode(scoutsTree, v => v.type === 'button' && v.props.title === 'Run big-files now')
    ;(runNow!.props.onClick as () => void)()
    expect(askCalls).toEqual([{ type: 'scout', name: 'big-files' }])
    hookSlots = [Date.now(), null, 'big-files']
    hookIndex = 0
    let pageTree: unknown
    try {
      pageTree = Scouts({ scouts: scoutList, board: scoutBoard, onSay: () => undefined, onTask: id => scoutNav.push(id) })
    } finally {
      hookSlots = null
    }
    for (const btn of taskRefs(pageTree)) (btn.props.onClick as () => void)()
    expect(scoutNav).toEqual(['T-12'])
    expect(findVNode(pageTree as VNode, v => v.type === 'button' && v.props.children === 'Run now')).toBeTruthy()
    expect(renderToHtml(Scouts({ scouts: [], board: scoutBoard, onSay: () => undefined, onTask: () => undefined }))).toContain('No scouts yet.')

    const memNav: string[] = []
    const note = { n: 1, date: '2026-12-08', topic: 'tests', text: 'See T-13 first.', key: 'k1', head: 'Run one file', ask: '' }
    const other = { n: 2, date: '2026-12-09', topic: 'tests', text: 'A second, longer note.', key: 'k2', head: 'Second', ask: '', details: 'Why: the first line.\nThe second line names T-14.' }
    const mem = { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [{ topic: 'tests', count: 2 }], notes: [note, other] }
    // Memory's hooks: topic pick, deleting, the notes opened whole (T-1839)
    hookSlots = []
    const drawMem = () => {
      hookIndex = 0
      return Memory({ mem, onSay: () => undefined, onTask: id => memNav.push(id) })
    }
    const rowOf = (tree: unknown, head: string) => findVNode(tree as VNode, v => v.type === 'button' && v.props.className === 'mem-row' && renderToHtml(v).includes(head))!
    try {
      // by default every note is one line: head, topic and the text cut with "…" in the row; no wrapped text, no links
      let memTree = drawMem()
      const memHtml = renderToHtml(memTree)
      expect(memHtml).toContain('Run one file')
      expect(memHtml).toContain('2 / 60')
      expect(memHtml).toContain('<span class="mem-cut dim">See <span class="task-ref">T-13</span> first.</span>')
      expect(memHtml).not.toContain('mem-text')
      expect(rowOf(memTree, 'Run one file').props['aria-expanded']).toBe(false)
      expect(taskRefs(memTree).length).toBe(0)
      // a click (a native button, so Enter too) opens that note alone, with its task links
      ;(rowOf(memTree, 'Run one file').props.onClick as () => void)()
      memTree = drawMem()
      expect(rowOf(memTree, 'Run one file').props['aria-expanded']).toBe(true)
      expect(rowOf(memTree, 'Second').props['aria-expanded']).toBe(false)
      expect(findVNodes(memTree as VNode, v => v.type === 'p' && v.props.className === 'mem-text').length).toBe(1)
      expect(renderToHtml(rowOf(memTree, 'Run one file'))).not.toContain('mem-cut')
      for (const btn of taskRefs(memTree)) (btn.props.onClick as () => void)()
      expect(memNav).toEqual(['T-13'])
      // the delete button sits outside the row and doesn't open or close it
      const del = findVNode(memTree, v => v.type === 'button' && v.props['aria-label'] === 'Delete note Run one file')
      expect(findVNode(rowOf(memTree, 'Run one file'), v => v.props['aria-label'] === 'Delete note Run one file')).toBeUndefined()
      ;(del!.props.onClick as () => void)()
      expect(askCalls[1]).toEqual({ type: 'forget', n: 1 })
      memTree = drawMem()
      expect(rowOf(memTree, 'Run one file').props['aria-expanded']).toBe(true)
      // a second click closes it again
      ;(rowOf(memTree, 'Run one file').props.onClick as () => void)()
      memTree = drawMem()
      expect(rowOf(memTree, 'Run one file').props['aria-expanded']).toBe(false)
      expect(renderToHtml(memTree)).not.toContain('mem-text')
      // T-1850: a note with details says so while closed; opened, its details show under its text, read-only, with task links
      expect(renderToHtml(rowOf(memTree, 'Second'))).toContain('<span class="mem-has dim">details</span>')
      expect(renderToHtml(rowOf(memTree, 'Run one file'))).not.toContain('mem-has')
      expect(renderToHtml(memTree)).not.toContain('Why: the first line.')
      ;(rowOf(memTree, 'Second').props.onClick as () => void)()
      memTree = drawMem()
      const details = findVNodes(memTree as VNode, v => v.type === 'p' && v.props.className === 'mem-text mem-details dim')
      expect(details.length).toBe(1)
      expect(renderToHtml(details[0])).toContain('Why: the first line.')
      memNav.splice(0)
      for (const btn of taskRefs(details[0])) (btn.props.onClick as () => void)()
      expect(memNav).toEqual(['T-14'])
    } finally {
      hookSlots = null
    }
  })

  test('T-2028: Reset to built-in on a replaced scout\'s page asks first; only Yes, reset sends scout-set reset, Cancel sends nothing', async () => {
    await loadChat()
    const { Scouts } = await import('../extension/webview/scouts-page')
    const scoutList = [{ name: 'org-mem-review', summary: '', every: 'every day', running: false, paused: false, canReset: true, file: '.symcc/scouts/org-mem-review.md' }]
    const question = 'Reset scout org-mem-review to the built-in one and delete .symcc/scouts/org-mem-review.md?'
    const isBtn = (label: string) => (v: VNode) => typeof v.props.onClick === 'function' && v.props.children === label
    // Scouts' hooks: now, running, open; then the page's own: asking
    hookSlots = [Date.now(), null, 'org-mem-review']
    const draw = () => {
      hookIndex = 0
      return Scouts({ scouts: scoutList as never, board: scoutBoard, onSay: () => undefined, onTask: () => undefined }) as VNode
    }
    try {
      askCalls.length = 0
      // every look draws afresh so the page's useState gets the same slot each time
      const html = () => renderToHtml(draw())
      const press = (m: (v: VNode) => boolean) => (findVNode(draw(), m)!.props.onClick as () => void)()
      const resetBtn = (v: VNode) => v.props['data-action'] === 'scout-reset' && typeof v.props.onClick === 'function'
      expect(html()).not.toContain(question)
      press(resetBtn)
      expect(html()).toContain(question)
      expect(askCalls).toEqual([])
      press(isBtn('Cancel'))
      expect(html()).not.toContain(question)
      expect(askCalls).toEqual([])
      press(resetBtn)
      press(isBtn('Yes, reset'))
      expect(askCalls).toEqual([{ type: 'scout-set', name: 'org-mem-review', field: 'reset' }])
      expect(html()).not.toContain(question)
    } finally {
      hookSlots = null
    }
  })

  test("T-2167: a scout's page has Pause (Resume when paused) next to Run now, and the same settings as Settings → Scouts, saving through the same messages", async () => {
    await loadChat()
    const { Scouts } = await import('../extension/webview/scouts-page')
    const models: ModelInfo[] = [{ id: 'gpt-5-mini', label: 'GPT-5 mini', options: [], variants: [] }]
    const board = {
      view: { on: true, needs: [], lanes: [], tasks: [], scouts: [], counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 }, news: [], settings: { root: '/repo', workspace: false, groups: [], roles: [], kinds: [], projects: [{ name: 'api', path: '/api' }], agents: { id: 'copilot', name: 'GitHub Copilot' }, safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'off', writable: [] } } },
      lead: { settings: { mode: 'agent' }, models, modelsByAgent: { copilot: models }, slash: [], agents: { current: 'copilot', list: [{ id: 'copilot', name: 'GitHub Copilot' }] } },
      editor: { settings: { agents: 'copilot', workerAgents: '', workerModel: '', proxy: '', notify: true, pluginPath: '', nodePath: '', source: 'auto' }, providers: [], providerKeys: {}, symcc: { where: '/plugin', source: 'auto', found: [] } },
    } as never
    const scout = (paused: boolean) => ({ name: 'bugs', summary: '', every: 'weekdays at 9:00', everyMinutes: 0, cron: '0 9 * * 1-5', prompt: 'Look for bugs.', file: '.symcc/scouts/bugs.md', paused, running: false })
    const textOf = (v: Renderable): string => (Array.isArray(v) ? v.map(textOf).join('') : typeof v === 'string' ? v : v && typeof v === 'object' && 'props' in v ? textOf(v.props.children as Renderable) : '')
    const heads = (html: string) => [...html.matchAll(/<dt>([^<]*)<\/dt>/g)].map(m => m[1])
    let paused = false
    // Scouts' hooks: now, running, open; then the page's own and its settings rows'
    hookSlots = [Date.now(), null, 'bugs']
    const draw = () => {
      hookIndex = 0
      return Scouts({ scouts: [scout(paused)] as never, board, onSay: () => undefined, onTask: () => undefined }) as VNode
    }
    const pauseBtn = () => findVNode(draw(), v => v.props['data-action'] === 'scout-pause' && typeof v.props.onClick === 'function')
    try {
      askCalls.length = 0
      const html = renderToHtml(draw())
      // Pause sits in the header, right after Run now
      expect(html.indexOf('Run now')).toBeGreaterThan(-1)
      expect(html.indexOf('data-action="scout-pause"')).toBeGreaterThan(html.indexOf('Run now'))
      expect(textOf(pauseBtn()!.props.children as Renderable)).toBe('Pause')
      ;(pauseBtn()!.props.onClick as () => void)()
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'pause' })
      paused = true
      expect(textOf(pauseBtn()!.props.children as Renderable)).toBe('Resume')
      ;(pauseBtn()!.props.onClick as () => void)()
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'resume' })
      paused = false

      // the same rows as Settings → Scouts, before Runs
      const page = renderToHtml(draw())
      expect(heads(page)).toEqual(['How often', 'Cron', 'Model', 'Agents', 'Projects', 'Instructions'])
      expect(page.indexOf('<dt>Instructions</dt>') < page.indexOf('Runs')).toBe(true)
      const often = findVNode(draw(), v => v.props.label === 'How often bugs runs' && typeof v.props.onSave === 'function')!
      ;(often.props.onSave as (v: string) => void)('30')
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'every', value: '30' })
      const cron = findVNode(draw(), v => v.props.label === "bugs's cron" && typeof v.props.onSave === 'function')!
      ;(cron.props.onSave as (v: string) => void)('none')
      expect(askCalls.at(-1)).toEqual({ type: 'scout-set', name: 'bugs', field: 'cron', value: '' })

      const box = () => findVNode(draw(), v => v.props['aria-label'] === "bugs's instructions")!
      expect(box().props.value).toBe('Look for bugs.')
      ;(box().props.onInput as (e: unknown) => void)({ target: { value: 'Look for slow tests.' } })
      const save = findVNode(draw(), v => typeof v.props.onClick === 'function' && textOf(v.props.children as Renderable).trim() === 'Save')
      expect(save).toBeDefined()
      ;(save!.props.onClick as () => void)()
      expect(askCalls.at(-1)).toEqual({ type: 'command', name: 'symcc-scout', args: 'bugs prompt Look for slow tests.' })
    } finally {
      hookSlots = null
    }
  })

  test('Lead session is always reachable when idle or busy, and task/lead triggers open structured sessions', async () => {
    const { Composer, LeadChat, LiveTurn } = await loadChat()
    const [sessionMod, timelineMod] = await Promise.all([
      import('../extension/webview/session'),
      import('../extension/webview/timeline'),
    ])
    const { TaskSession } = sessionMod
    const { TaskTimelinePanel } = timelineMod

    // 1. Composer shows "Lead session" button both when idle and when busy
    for (const busy of [false, true]) {
      const opened: Array<{ agent: string; title: string; running?: boolean }> = []
      const tree = Composer({
        busy,
        ready: true,
        settings: { mode: 'agent' },
        models: [],
        slash: [],
        agents: { list: [], current: 'cursor' },
        history: [],
        queueNext: { current: false },
        resetHistory: { current: null },
        onSay: () => undefined,
        ...({ onOpenSession: (req: { agent: string; title: string; running?: boolean }) => opened.push({ agent: req.agent, title: req.title, running: req.running }) } as object),
      })
      const btn = findVNode(tree, v => v.type === 'button' && v.props['data-action'] === 'lead-session')
      expect(btn).toBeDefined()
      ;(btn!.props.onClick as () => void)()
      expect(opened).toEqual([{ agent: 'lead', title: 'Lead session', running: busy ? true : undefined }])
    }

    // 2. LeadChat supplies onOpenSession via context and LiveTurn renders "Open its session"
    const liveOpened: Array<{ agent: string; title: string; running?: boolean }> = []
    const leadChatTree = LeadChat({
      chat: [],
      news: [],
      lanes: [],
      busy: true,
      lead: [{ kind: 'status', text: 'running', atMs: 1000 }] as unknown as PanelStep[],
      ready: true,
      settings: { mode: 'agent' },
      models: [],
      slash: [],
      agents: { list: [], current: 'cursor' },
      onSay: () => undefined,
      onTask: () => undefined,
      ...({ onOpenSession: (req: { agent: string; title: string; running?: boolean }) => liveOpened.push({ agent: req.agent, title: req.title, running: req.running }) } as object),
    })
    const ctxProvider = findVNode(leadChatTree, v => Boolean(v.props.value && typeof (v.props.value as { onOpenSession?: unknown }).onOpenSession === 'function'))
    expect(ctxProvider).toBeDefined()
    ;(ctxProvider!.props.value as { onOpenSession: (r: { agent: string; title: string; running?: boolean }) => void }).onOpenSession({ agent: 'lead', title: 'Lead session', running: true })
    expect(liveOpened).toEqual([{ agent: 'lead', title: 'Lead session', running: true }])

    const liveTree = LiveTurn({
      steps: [{ kind: 'status', text: 'running', atMs: 1000 }, { kind: 'tool', tool: 'read', callId: 'r1', status: 'running', text: 'a.ts', atMs: 1100 }],
    })
    const liveBtn = findVNode(liveTree, v => v.type === 'button' && v.props.className === 'link' && v.props.children === 'Open its session')
    expect(liveBtn).toBeDefined()

    // 3. TaskSession and TaskTimelinePanel invoke onOpenSession with structured task SessionRequest
    const task = mkTask('T-13', 'doing', {
      title: 'Link task refs',
      sessions: [
        { label: 'Try 2', agent: 'worker-t13-2', running: true },
        { label: 'Try 1', agent: 'worker-t13-1', running: false },
      ],
    })
    const taskOpened: Array<{ agent: string; taskId?: string; label?: string }> = []
    const tsTree = TaskSession({
      task,
      steps: {},
      onOpenSession: req => taskOpened.push({ agent: req.agent, taskId: req.taskId, label: req.label }),
    })
    const openFull = findVNode(tsTree, v => v.type === 'button' && v.props.className === 'link')
    expect(openFull).toBeDefined()
    ;(openFull!.props.onClick as () => void)()
    expect(taskOpened).toEqual([{ agent: 'worker-t13-2', taskId: 'T-13', label: 'Try 2' }])

    const tlOpened: string[] = []
    const tlTree = TaskTimelinePanel({
      view: mkView([task]),
      chat: [],
      steps: {},
      selectedTaskId: 'T-13',
      onSelectTask: () => undefined,
      onOpenBoard: () => undefined,
      onOpenSession: req => tlOpened.push(req.agent),
      onJumpChat: () => undefined,
    })
    const tlSessionBtn = findVNode(tlTree, v => v.type === 'button' && String(v.props.className ?? '').includes('timeline-session-link'))
    expect(tlSessionBtn).toBeDefined()
    ;(tlSessionBtn!.props.onClick as () => void)()
    expect(tlOpened).toEqual(['worker-t13-2'])
  })

  test('buildSessionTurns, summarizeSession, and SessionViewer render structured turns for task and lead sessions with optional raw Markdown', async () => {
    await loadChat()
    const { SessionViewer, buildSessionTurns, leadSessionRequest, summarizeSession, taskSessionRequest } = await import('../extension/webview/session')

    const t0 = Date.parse('2026-12-06T12:00:00Z')
    const taskSteps: PanelStep[] = [
      { kind: 'status', text: 'running', atMs: t0 },
      { kind: 'thinking', text: 'Inspect T-12 before editing.', atMs: t0 + 500 },
      { kind: 'tool', tool: 'read', callId: 'c1', status: 'completed', text: 'src/app.ts', atMs: t0 + 1000 },
      { kind: 'tool', tool: 'shell', callId: 'c2', status: 'error', text: 'bun test', atMs: t0 + 2000 },
      { kind: 'text', text: 'Implemented the fix for T-12.', atMs: t0 + 3000 },
      { kind: 'status', text: 'finished', atMs: t0 + 4000 },
    ]
    const taskTurns = buildSessionTurns(taskSteps, { isLead: false })
    expect(taskTurns.length).toBe(1)
    expect(taskTurns[0]!.blocks.map(b => b.kind)).toEqual(['thinking', 'tools', 'text', 'status'])
    const summary = summarizeSession(taskTurns, taskSteps)
    expect(summary.turns).toBe(1)
    expect(summary.tools).toBe(2)
    expect(summary.failedTools).toBe(1)
    expect(summary.thoughts).toBe(1)
    expect(summary.durationMs).toBe(4000)

    // Render task SessionViewer with sibling tries, clickable header T-13, Back, and optional Raw Markdown toggle
    const task = mkTask('T-13', 'doing', {
      title: 'Render sessions',
      sessions: [
        { label: 'Try 2', agent: 'worker-2', running: true },
        { label: 'Try 1', agent: 'worker-1', running: false },
      ],
    })
    const clickedTasks: string[] = []
    let closed = false
    const switched: string[] = []
    const taskViewerTree = SessionViewer({
      session: taskSessionRequest(task, task.sessions[0]!),
      steps: taskSteps,
      source: 'file',
      loading: false,
      onSelectSession: req => switched.push(req.agent),
      onTask: id => clickedTasks.push(id),
      onClose: () => (closed = true),
    })
    const taskHtml = renderToHtml(taskViewerTree)
    expect(taskHtml).toContain('data-session-agent="worker-2"')
    expect(taskHtml).toContain('Worker')
    expect(taskHtml).toContain('Thought')
    expect(taskHtml).toContain('src/app.ts')
    expect(taskHtml).toContain('Implemented the fix for')
    expect(taskHtml).toContain('data-action="session-raw-toggle"')
    expect(taskHtml).toContain('Raw Markdown')
    expect(taskHtml).toContain('Try 1')
    expect(taskHtml).toContain('Try 2')
    // T-2119: the Back every page now shares, and its style in styles.css (no longer the session's own)
    expect(taskHtml).toMatch(/<button type="button" class="back-btn" data-action="session-back" title="Back \(Esc\)"><span class="codicon codicon-arrow-left" aria-hidden="true"><\/span><span>Back<\/span><\/button>/)
    expect(await webviewCss('styles.css')).toMatch(/\n\.back-btn \{[^}]*border: 1px solid[^}]*border-radius: 4px/)
    expect(await webviewCss('session.css')).not.toContain('.session-back')

    const headerTaskRef = findVNode(taskViewerTree, v => v.type === 'button' && v.props.className === 'task-ref')
    expect(headerTaskRef).toBeDefined()
    ;(headerTaskRef!.props.onClick as () => void)()
    expect(clickedTasks).toEqual(['T-13'])

    const backBtn = findVNode(taskViewerTree, v => v.type === 'button' && v.props['data-action'] === 'session-back')
    expect(backBtn).toBeDefined()
    ;(backBtn!.props.onClick as () => void)()
    expect(closed).toBe(true)

    const try1Btn = findVNode(taskViewerTree, v => v.type === 'button' && v.props.className === 'filter-chip' && v.props['aria-pressed'] === false)
    expect(try1Btn).toBeDefined()
    ;(try1Btn!.props.onClick as () => void)()
    expect(switched).toEqual(['worker-1'])

    // Lead session: pairs owner prompts from chat with lead turns and falls back to chat when raw steps are empty
    const chatItems: ChatItem[] = [
      { key: 'o1', who: 'owner', text: 'Check T-13 status', atMs: t0 - 1000 },
      { key: 'l1', who: 'lead', text: 'T-13 is in progress.', atMs: t0 + 2500, model: 'Composer 2.5' },
    ]
    const leadSteps: PanelStep[] = [
      { kind: 'status', text: 'running', atMs: t0 },
      { kind: 'tool', tool: 'symcc_board', callId: 'b1', status: 'completed', text: 'status', atMs: t0 + 500 },
      { kind: 'text', text: 'T-13 is in progress.', atMs: t0 + 2000 },
      { kind: 'status', text: 'finished', atMs: t0 + 2500 },
    ]
    const leadTurns = buildSessionTurns(leadSteps, { isLead: true, chat: chatItems })
    expect(leadTurns.length).toBe(1)
    expect(leadTurns[0]!.ownerPrompt?.text).toBe('Check T-13 status')
    expect(leadTurns[0]!.model).toBe('Composer 2.5')

    const leadHtml = renderToHtml(
      SessionViewer({
        session: leadSessionRequest(false),
        steps: leadSteps,
        source: 'memory',
        loading: false,
        chat: chatItems,
        onSelectSession: () => undefined,
        onTask: () => undefined,
        onClose: () => undefined,
      }),
    )
    expect(leadHtml).toContain('data-session-agent="lead"')
    expect(leadHtml).toContain('You')
    expect(leadHtml).toContain('Check ')
    expect(leadHtml).toContain('Lead')
    expect(leadHtml).toContain('Composer 2.5')
    expect(leadHtml).toContain('symcc_board')
    expect(leadHtml).toMatch(/class="session-avatar is-lead"><span class="codicon codicon-robot"/)
    expect(leadHtml).not.toContain('class="mark"')

    // Fallback when lead has chat history but no raw steps recorded yet
    const fallbackTurns = buildSessionTurns([], { isLead: true, chat: chatItems })
    expect(fallbackTurns.length).toBe(1)
    expect(fallbackTurns[0]!.ownerPrompt?.text).toBe('Check T-13 status')
    expect(fallbackTurns[0]!.blocks[0]?.kind).toBe('text')
  })

  test('session viewer CSS uses --vscode-* tokens only, preview handles session-read, and editor bundle is in sync', async () => {
    const [css, fake, builtCss, builtJs] = await Promise.all([
      webviewCss('session.css'),
      readFile(resolve(root, 'src/hosts/vscode/extension/preview/fake.ts'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.css'), 'utf8'),
      readFile(resolve(root, 'editor/webview/webview.js'), 'utf8'),
    ])
    expect(unThemedColourLiterals(css)).toEqual([])
    expect(css).toContain('.session-view')
    expect(css).toContain('.session-turn')
    expect(css).toContain('.session-fold')
    expect(fake).toContain("msg.type === 'session-read'")
    expect(builtCss).toContain('.session-view')
    expect(builtCss).toContain('.session-turn')
    expect(builtJs).toContain('data-session-agent')
    expect(builtJs).toContain('session-raw-toggle')
  })
})

test("T-2067: on a page bound to Claude Code the chat's own commands are hidden and answered 'not in Claude Code'; none is sent", async () => {
  await loadChat()
  const { chatCommands, runChatCommand } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/chat-commands.ts'))) as typeof import('../extension/webview/chat-commands')
  const { notInClaude } = await import('../../web/web-words')
  expect(chatCommands().map(c => c.name)).toEqual(['model', 'plan', 'agent', 'summarize', 'stop', 'clear'])
  boundFolder = 'proj'
  boundApp = 'claude'
  try {
    expect(chatCommands()).toEqual([])
    askCalls.length = 0
    tellCalls.length = 0
    const said: [string, boolean | undefined][] = []
    for (const c of ['model', 'plan', 'agent', 'summarize', 'stop', 'clear']) expect(runChatCommand(`/${c}`, { settings: { mode: 'agent' }, onSay: (t, bad) => void said.push([t, bad]) })).toBe(true)
    expect(said).toEqual(['model', 'plan', 'agent', 'summarize', 'stop', 'clear'].map(c => [notInClaude(`/${c}`), true]))
    expect(askCalls).toEqual([])
    expect(tellCalls).toEqual([])
    // a message that is no chat command is not taken here
    expect(runChatCommand('/symcc-task T-1', { settings: { mode: 'agent' }, onSay: () => undefined })).toBe(false)
  } finally {
    boundFolder = undefined
    boundApp = 'vscode'
  }
})

test("T-2081: on a page bound to Claude Code the composer has no Plan/Agent chip, model picker or Lead session button", async () => {
  const { Composer } = await loadChat()
  const draw = () =>
    renderToHtml(
      Composer({
        ready: true,
        busy: false,
        settings: { mode: 'plan', modelLabel: 'Opus' },
        models: [],
        slash: [],
        agents: { list: [], current: 'cursor' },
        history: [],
        queueNext: { current: false },
        resetHistory: { current: null },
        onSay: () => undefined,
      }),
    )
  const MODE = 'title="How the lead&#x27;s turns run"'
  const MODE_PLAIN = "title=\"How the lead's turns run\""
  const MODEL_PLAIN = "title=\"The model the lead's turns run on\""
  const MODEL = 'title="The model the lead&#x27;s turns run on"'
  const has = (html: string, a: string, b: string) => html.includes(a) || html.includes(b)
  composerText = ''
  // unbound (or bound to VS Code): all three are there
  const unbound = draw()
  expect(has(unbound, MODE, MODE_PLAIN)).toBe(true)
  expect(has(unbound, MODEL, MODEL_PLAIN)).toBe(true)
  expect(unbound).toContain('data-action="lead-session"')
  boundFolder = 'proj'
  try {
    boundApp = 'vscode'
    const vscode = draw()
    expect(has(vscode, MODE, MODE_PLAIN)).toBe(true)
    expect(has(vscode, MODEL, MODEL_PLAIN)).toBe(true)
    expect(vscode).toContain('data-action="lead-session"')
    boundApp = 'claude'
    const claude = draw()
    expect(has(claude, MODE, MODE_PLAIN)).toBe(false)
    expect(has(claude, MODEL, MODEL_PLAIN)).toBe(false)
    expect(claude).not.toContain('data-action="lead-session"')
    expect(claude).not.toContain('Lead session')
    // the rest of the composer is still there
    expect(claude).toContain('id="composer"')
    expect(claude).toContain('data-action="send"')
  } finally {
    boundFolder = undefined
    boundApp = 'vscode'
  }
})

test('T-1763: /clear is one of the chat commands and asks serve to chat-clear', async () => {
  await loadChat()
  const { CHAT_COMMANDS, runChatCommand } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/chat-commands.ts'))) as typeof import('../extension/webview/chat-commands')
  expect(CHAT_COMMANDS.find(c => c.name === 'clear')).toEqual({ name: 'clear', description: 'Clear the chat and start the lead on a new conversation', kind: 'chat' })
  askCalls.length = 0
  tellCalls.length = 0
  const said: string[] = []
  expect(runChatCommand('/clear', { settings: { mode: 'agent' }, onSay: t => void said.push(t) })).toBe(true)
  expect(askCalls).toEqual([{ type: 'chat-clear' }])
  expect(tellCalls).toEqual([])
  expect(said).toEqual([])
})

describe('T-1794: a multiSelect question on Now', () => {
  const textOf = (v: VNode): string => {
    const c = v.props.children as Renderable
    return Array.isArray(c) ? c.filter(x => typeof x === 'string').join('') : typeof c === 'string' ? c : ''
  }
  /** Renders NeedBody the way React would (its hooks keep their slots); `button(text)` finds a button by its words. */
  async function needBody(need: PanelNeed) {
    const { pages } = await loadViews()
    hookSlots = []
    askCalls.length = 0
    const render = () => {
      hookIndex = 0
      return pages.NeedBody({ need, onSay: () => undefined, onTask: () => undefined })
    }
    const button = (text: string) => findVNode(render(), v => v.type === 'button' && textOf(v).trim() === text)
    const click = (text: string) => (button(text)!.props.onClick as () => void)()
    return { render, button, click }
  }
  const settle = () => new Promise(r => setTimeout(r, 0))
  const q = (multi: boolean): PanelNeed => ({ id: 'Q-4', kind: 'question', title: 'Which parts?', meta: 'Q-4 · question from the lead', choices: ['A', 'B', 'C', 'D', 'Answer…'], actions: [], ...(multi ? { multiSelect: true as const } : {}) })

  test('3 ticked choices go together as "A, B, C" with Send picks; a second click unticks', async () => {
    const { button, click } = await needBody(q(true))
    try {
      expect(button('Send picks')!.props.disabled).toBe(true)
      for (const c of ['C', 'A', 'D', 'B', 'D']) click(c)
      expect(askCalls).toEqual([])
      expect(['A', 'B', 'C', 'D'].map(c => button(c)!.props['aria-pressed'])).toEqual([true, true, true, false])
      expect(button('A')!.props.className).toBe('choice ticked')
      expect(button('D')!.props.className).toBe('choice')
      expect(button('Send picks')!.props.disabled).toBe(false)
      click('Send picks')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'A, B, C' }])
      await settle()
      // sent: the ticks are gone
      expect(button('A')!.props['aria-pressed']).toBe(false)
    } finally {
      hookSlots = null
    }
  })

  test('own words typed with ticks go after them; a single-choice question still answers at the first click', async () => {
    const multi = await needBody(q(true))
    try {
      multi.click('B')
      multi.click('D')
      const field = findVNode(multi.render(), v => v.type === 'input' && v.props['aria-label'] === 'Your answer')!
      ;(field.props.onInput as (e: unknown) => void)({ target: { value: 'and the lid' } })
      multi.click('Send')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'B, D, and the lid' }])
    } finally {
      hookSlots = null
    }
    const one = await needBody(q(false))
    try {
      expect(one.button('Send picks')).toBeUndefined()
      expect('aria-pressed' in one.button('B')!.props).toBe(false)
      one.click('B')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'B' }])
    } finally {
      hookSlots = null
    }
  })

  // T-2096: one look for a question's choices everywhere
  test('T-2096: Needs you draws the shared Choices column, no row styled first, and the own-answer field right away; Send and Enter send the words', async () => {
    for (const how of ['Send', 'Enter'] as const) {
      const { render, button } = await needBody(q(false))
      const { Choices } = await import('../extension/webview/choices')
      try {
        expect(findVNode(render(), v => v.type === Choices)?.props.choices).toEqual(['A', 'B', 'C', 'D'])
        expect(['A', 'B', 'C', 'D'].map(c => [button(c)!.props.className, 'secondary' in button(c)!.props])).toEqual(['A', 'B', 'C', 'D'].map(() => ['choice', false]))
        expect(button('Answer…')).toBeUndefined()
        const field = () => findVNode(render(), v => v.type === 'input' && v.props['aria-label'] === 'Your answer')!
        expect(field().props.placeholder).toBe('Or type your own answer…')
        ;(field().props.onInput as (e: unknown) => void)({ target: { value: 'neither' } })
        if (how === 'Send') (button('Send')!.props.onClick as () => void)()
        else (field().props.onKeyDown as (e: unknown) => void)({ key: 'Enter' })
        expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'neither' }])
      } finally {
        hookSlots = null
      }
    }
  })

  // T-1801: the VS Code lead has no pop-up, so it asks through the question tool; multiSelect there reaches Now
  test('a question the lead adds with the question tool and multiSelect true offers Send picks on Now', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'symcc-t1801-'))
    const before = { root: S.root }
    try {
      S.root = dir
      const host = nodeHost({ root: dir, agents: {} as never, say: () => undefined })
      await mkdir(join(dir, S.N.dir), { recursive: true })
      await writeFile(join(dir, S.N.boardFile), JSON.stringify(emptyBoard()))
      await runTool(host, 'question', { action: 'add', text: 'Which parts?', options: ['A', 'B', 'C'], multiSelect: true } as never)
      await runTool(host, 'question', { action: 'add', text: 'Which color?', options: ['Red', 'Blue'] } as never)
      const v = panelView((await load(host)) as never, { project: 'p', dir, nowMs: Date.now() })
      const [multi, one] = [v.needs.find(n => n.id === 'Q-1')!, v.needs.find(n => n.id === 'Q-2')!]
      expect(multi.multiSelect).toBe(true)
      const picks = await needBody(multi)
      try {
        expect(picks.button('Send picks')).toBeDefined()
        picks.click('A')
        picks.click('C')
        picks.click('Send picks')
        expect(askCalls).toEqual([{ type: 'answer', need: 'Q-1', text: 'A, C' }])
      } finally {
        hookSlots = null
      }
      const single = await needBody(one)
      try {
        expect(single.button('Send picks')).toBeUndefined()
      } finally {
        hookSlots = null
      }
    } finally {
      S.root = before.root
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('T-1768: a task clicked on Now opens on the Tasks tab', () => {
  const task = (id: string, status: PanelTask['status'], title: string): PanelTask => ({ id, title, status, word: status, kind: 'feature', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })
  const view = (): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'auto',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: { needs: 0, running: 1, next: 1, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      upNext: { tasks: [{ id: 'T-5', title: 'Next work' }], more: 0 },
      needs: [],
      lanes: [{ id: 'T-2', title: 'Running work', kind: '', stations: ['work', 'tests', 'done'], at: 0, skipped: [], tryNo: 1, tries: 1, agent: true }],
      next: [task('T-5', 'todo', 'Next work')],
      tasks: [task('T-2', 'doing', 'Running work'), task('T-3', 'todo', 'Older work'), task('T-5', 'todo', 'Next work')],
      news: [],
      scouts: [],
      orgMem: { file: '', max: 0, title: '', subtitle: '', about: '', empty: '', topics: [], notes: [] },
      branches: [],
      today: [],
    }) as unknown as PanelView

  /** Renders App the way React would: App's own hooks keep their slots and run their effects; the pages under it start fresh. */
  async function app(first: PanelView = view(), phone: boolean | ((query: string) => boolean) = false) {
    const g = globalThis as Record<string, unknown>
    const had = g.matchMedia
    g.matchMedia = (q: string) => ({ matches: typeof phone === 'function' ? phone(q) : phone, addEventListener() {}, removeEventListener() {} })
    await loadChat()
    const { App } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/App.tsx'))) as typeof import('../extension/webview/App')
    hookSlots = []
    const render = () => {
      hookIndex = 0
      runEffects = true
      const tree = App()
      runEffects = false
      hookSlots!.length = hookIndex
      return tree
    }
    render()
    toWebview!({ type: 'engine', engine: { state: 'ready' } })
    toWebview!({ type: 'view', view: first })
    return { render, done: () => void (g.matchMedia = had) }
  }

  test("T-1793: Today's chosen range stays after switching to another tab and back", async () => {
    const day = (range: string, label: string, name: string, merged: number) => ({ range, label, name, rows: [{ key: 'results', label: 'Results', segs: [{ text: `✓ ${merged} merged`, tone: 'passed' }] }] })
    const { render, done } = await app({ ...view(), today: [day('today', 'today', 'Today', 1), day('yesterday', 'yesterday', 'Yesterday', 2), day('week', '7 days', 'Last 7 days', 7), day('all', 'all', 'All', 40)] } as PanelView)
    try {
      const heading = () => findVNode(render(), v => v.type === 'section' && ['Today', 'Yesterday', 'Last 7 days', 'All'].includes(v.props['data-heading'] as string))?.props['data-heading']
      expect(heading()).toBe('Today')
      pressRange(render(), '7 days')
      expect(heading()).toBe('Last 7 days')
      const tabs = () => findVNode(render(), v => typeof v.props.onVscTabsSelect === 'function')!.props.onVscTabsSelect as (e: { detail: { selectedIndex: number } }) => void
      const headers = () => tabHeaders(renderToHtml(render())).map(h => h.split(':')[0])
      tabs()({ detail: { selectedIndex: headers().indexOf('Tasks') } })
      expect(tabHeaders(renderToHtml(render()))).toContain('Tasks:true')
      expect(heading()).toBeUndefined()
      // T-2058: on a wide panel the chat is its own column, and the first tab is Now (its views)
      expect(headers()).toEqual(['Now', 'Tasks', 'Worktrees', 'Scouts', 'Memory'])
      tabs()({ detail: { selectedIndex: headers().indexOf('Now') } })
      expect(tabHeaders(renderToHtml(render()))).toContain('Now:true')
      expect(heading()).toBe('Last 7 days')
    } finally {
      done()
    }
  })

  const tabHeaders = (html: string) => [...html.matchAll(/<button slot="header" panel aria-selected="(true|false)">([^<]*)<\/button>/g)].map(m => `${m[2]}:${m[1]}`)

  test('T-2043: on a phone the bottom bar reads Chat, Now, Tasks, Scouts, More; Chat opens first, Now has the needs badge, and a need opened from outside shows on Now', async () => {
    const counts = { needs: 2, running: 1, next: 1, doneToday: 0, backlog: 0 }
    const { render, done } = await app({ ...view(), counts } as PanelView, true)
    try {
      const bar = () => findVNode(render(), v => v.type === 'nav' && v.props.className === 'tabbar')!
      const tab = (t: string) => findVNode(bar(), v => v.type === 'button' && v.props['data-tab'] === t)!
      const current = () => [...renderToHtml(bar()).matchAll(/data-tab="(\w+)" aria-current="page"/g)].map(m => m[1])
      const only = () => findVNode(render(), v => typeof v.type === 'function' && 'onNowWidthChange' in v.props)?.props.only
      const html = renderToHtml(bar())
      expect([...html.matchAll(/class="tabbar-word">([^<]*)</g)].map(m => m[1])).toEqual(['Chat', 'Now', 'Tasks', 'Scouts', 'More'])
      expect(html).toContain('<span class="tabbar-badge" title="2 need you">2</span>')
      expect(tabHeaders(renderToHtml(render()))).toEqual([])
      expect(current()).toEqual(['chat'])
      expect(only()).toBe('chat')
      ;(tab('now').props.onClick as () => void)()
      expect(current()).toEqual(['now'])
      expect(only()).toBe('now')
      ;(tab('chat').props.onClick as () => void)()
      expect(only()).toBe('chat')
      ;(tab('board').props.onClick as () => void)()
      expect(current()).toEqual(['board'])
      expect(only()).toBeUndefined()
      // a need opened from a toast or the sidebar: the Now page, not the chat
      toWebview!({ type: 'go', page: 'now', task: 'T-2' })
      expect(current()).toEqual(['now'])
      expect(only()).toBe('now')
    } finally {
      done()
    }
  })

  test('T-2106: the phone tab bar\'s Tasks tab shows the checklist icon, not the project icon', async () => {
    const { render, done } = await app(view(), true)
    try {
      const bar = findVNode(render(), v => v.type === 'nav' && v.props.className === 'tabbar')!
      const tasks = renderToHtml(findVNode(bar, v => v.type === 'button' && v.props['data-tab'] === 'board')!)
      expect(tasks).toContain('codicon-checklist')
      expect(tasks.includes('codicon-project')).toBe(false)
    } finally {
      done()
    }
  })

  test('T-2084: on a phone the Memory page sits under More; choosing it shows Lead rules, then Organizational memory', async () => {
    const lead_rules = leadRulesLive('## Always ask\n- Releases.\n', null)
    const base = view()
    const v = { ...base, ...panelView({ ...emptyBoard(), lead_rules } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() }), counts: base.counts, lanes: base.lanes, tasks: base.tasks } as PanelView
    const { render, done } = await app(v, true)
    try {
      const tabBar = findVNode(render(), x => typeof x.type === 'function' && typeof x.props.onPage === 'function' && 'needs' in x.props)!
      expect(renderToHtml(tabBar)).not.toContain('More pages')
      // the TabBar on its own with its More menu open (its first hook)
      const appSlots = hookSlots
      let item: VNode | undefined
      try {
        hookSlots = [true]
        hookIndex = 0
        const bar = (tabBar.type as (p: Record<string, unknown>) => Renderable)(tabBar.props)
        item = findVNode(bar, x => x.type === 'button' && x.props.role === 'menuitem' && renderToHtml(x).includes('<span>Memory</span>'))
      } finally {
        hookSlots = appSlots
      }
      expect(item).toBeTruthy()
      ;(item!.props.onClick as () => void)()
      const html = renderToHtml(render())
      expect(html.indexOf('data-memory-part="lead-rules"') >= 0).toBe(true)
      expect(html.indexOf('data-memory-part="org-mem"') > html.indexOf('data-memory-part="lead-rules"')).toBe(true)
      expect(html).toContain('Releases.')
    } finally {
      done()
    }
  })

  describe('T-2058: a wide panel is the chat on the left and the tabs on the right', () => {
    const composers = (html: string) => html.split('<form class="composer"').length - 1
    const part = (tree: Renderable, cls: string) => {
      const node = findVNode(tree, v => v.type === 'section' && v.props.className === cls)
      return node ? renderToHtml(node) : ''
    }
    const select = (tree: Renderable, i: number) => (findVNode(tree, v => typeof v.props.onVscTabsSelect === 'function')!.props.onVscTabsSelect as (e: { detail: { selectedIndex: number } }) => void)({ detail: { selectedIndex: i } })

    test('the chat column shows with every tab, Settings, the Guide and a session; the tabs read Now … Memory under the title', async () => {
      const { render, done } = await app({ ...view(), counts: { ...view().counts, needs: 2 } } as PanelView)
      try {
        const html = renderToHtml(render())
        expect([...html.matchAll(/<button slot="header" panel aria-selected="(?:true|false)">([^<]*)/g)].map(m => m[1])).toEqual(['Now', 'Tasks', 'Worktrees', 'Scouts', 'Memory'])
        expect(html).toContain('<button slot="header" panel aria-selected="true">Now<span variant="tab-header-counter" title="2 need you">2</span>')
        // T-2128: one header row: the title (logo, version, project, counts, mode) over the chat column, the tabs start
        // the right column with the buttons at their right; no title over the tabs
        const side = part(render(), 'now-side')
        expect(side).toMatch(/^<section class="now-side" aria-label="symcc" ref="\[object Object\]"><[\w-]+[^>]* class="pages"/)
        expect(side).not.toContain('class="head"')
        expect(side).toMatch(/<div slot="addons" class="tab-addons"><span class="head-actions">/)
        const chat = part(render(), 'now-chat')
        expect(chat.startsWith('<section class="now-chat" aria-label="The lead" ref="[object Object]"><div class="chat-head"><div class="head">')).toBe(true)
        expect(chat.indexOf('class="head-counts dim"') < chat.indexOf('<form class="composer"')).toBe(true)
        expect(chat).not.toContain('head-actions')
        expect(html.split('<div class="head">').length - 1).toBe(1)
        expect(html).toContain('aria-label="Resize the chat and the tabs"')
        for (const [i, word] of ['Now', 'Tasks', 'Worktrees', 'Scouts', 'Memory'].entries()) {
          select(render(), i)
          const now = renderToHtml(render())
          expect(now).toContain(`<button slot="header" panel aria-selected="true">${word}`)
          expect(`${word}: chat ${composers(part(render(), 'now-chat'))}, all ${composers(now)}`).toBe(`${word}: chat 1, all 1`)
        }
        for (const page of ['settings', 'guide'] as const) {
          toWebview!({ type: 'go', page })
          expect(`${page}: ${composers(part(render(), 'now-chat'))}`).toBe(`${page}: 1`)
          expect(`${page}: ${part(render(), 'now-side').includes(`data-page="${page}"`)}`).toBe(`${page}: true`)
        }
        // a session opened from the chat shows in the right column, the chat stays
        ;(findVNode(render(), v => v.props['data-action'] === 'lead-session')!.props.onClick as () => void)()
        expect(part(render(), 'now-side')).toContain('class="page session-view"')
        expect(part(render(), 'now-chat')).not.toContain('session-view')
        expect(composers(part(render(), 'now-chat'))).toBe(1)
      } finally {
        done()
      }
    })

    test('the Now tab shows the Now views and no second chat', async () => {
      const { render, done } = await app()
      try {
        const panel = renderToHtml(findVNode(render(), v => v.props['data-page'] === 'now')!)
        expect(panel).toContain('<aside class="now-views" aria-label="Now"')
        expect(panel).not.toContain('now-chat')
        expect(composers(panel)).toBe(0)
        expect(part(render(), 'now-chat')).not.toContain('now-views')
      } finally {
        done()
      }
    })

    test('a narrow panel and a phone keep one column: a Chat tab with the chat, the title on the tabs\' row at their left', async () => {
      const narrow = await app(view(), q => q.includes('max-width') && !q.includes('480px'))
      try {
        const html = renderToHtml(narrow.render())
        expect(html).not.toContain('now-side')
        expect(html).not.toContain('now split')
        expect(html).not.toContain('chat-head')
        expect(tabHeaders(html)).toEqual(['Chat:true', 'Tasks:false', 'Worktrees:false', 'Scouts:false', 'Memory:false'])
        expect(html).toContain('<div class="pages-row"><div class="head">')
        expect(html).toMatch(/<div class="pages-row"><div class="head">[\s\S]*<\/div><[\w-]+[^>]* class="pages"/)
        expect(html).toContain('<div slot="addons" class="tab-addons"><span class="head-actions">')
        expect(html.split('<div class="head">').length - 1).toBe(1)
        const panel = renderToHtml(findVNode(narrow.render(), v => v.props['data-page'] === 'now')!)
        expect(panel).toContain('class="now-chat"')
        expect(panel).toContain('class="now-views"')
        select(narrow.render(), 1)
        expect(composers(renderToHtml(narrow.render()))).toBe(0)
      } finally {
        narrow.done()
      }
      const phone = await app(view(), true)
      try {
        const html = renderToHtml(phone.render())
        expect(html).toContain('<div class="phone">')
        expect(html).not.toContain('now-side')
        expect(composers(html)).toBe(1)
        expect(html).not.toContain('now-views')
      } finally {
        phone.done()
      }
    })

    test('T-2128: the title\'s row is as tall as the tabs\' row, and a narrow panel puts the title and the tabs on one grid row', async () => {
      const css = (await webviewCss('styles.css', 'now.css')).replace(/\/\*[\s\S]*?\*\//g, '')
      const rule = (sel: string) => css.match(new RegExp(`(?:^|\\})\\s*${sel.replace(/[.>]/g, m => `\\${m}`)}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
      // 35px of tabs and a 1px line over their page; the title's 36px box ends with its own line, on the same pixel
      expect(rule('.tab-addons')).toContain('min-height: 35px')
      expect(rule('.chat-head')).toMatch(/box-sizing: border-box;[\s\S]*height: 36px;[\s\S]*border-bottom: 1px solid var\(--line\)/)
      // nothing around the title clips, or the mode's menu (opening under it) is cut off; its text clips itself, and the
      // menu opens rightwards from the title at the panel's left
      expect(rule('.chat-head')).not.toContain('overflow')
      expect(rule('.chat-head > .head')).not.toContain('overflow')
      expect(rule('.pages-row > .head')).not.toContain('overflow')
      expect(css).toMatch(/\.chat-head \.head-counts \{\s*overflow: hidden;/)
      expect(css).toMatch(/\.chat-head \.menu\.down \{\s*right: auto;\s*left: 0;/)
      expect(css).not.toContain('.side-head')
      expect(rule('.pages-row')).toContain('display: grid')
      expect(rule('.pages-row > vscode-tabs.pages')).toContain('display: contents')
      expect(rule('.pages-row > .head')).toMatch(/grid-row: 1;\s*grid-column: 1;/)
      expect(rule('.pages-row > vscode-tabs.pages > .page-panel')).toMatch(/grid-row: -2;\s*grid-column: 1 \/ -1;/)
      // too narrow for both: the title gets the first row, the tabs the next
      expect(css).toMatch(/@media \(max-width: 720px\) \{\s*\.pages-row \{\s*grid-template-columns: minmax\(0, 1fr\);\s*grid-template-rows: auto auto minmax\(0, 1fr\);/)
    })
  })

  test('T-1804: the header shows the symcc version after the logo, and no version when none is known', async () => {
    const { render, done } = await app()
    try {
      const head = () => renderToHtml(findVNode(render(), v => v.type === 'div' && v.props.className === 'head')!)
      expect(head()).not.toContain('head-version')
      expect(head()).not.toMatch(/v\d+\.\d+/)
      toWebview!({ type: 'editor', version: '0.7.14', settings: {}, folders: [], symcc: { version: '0.7.15', from: 'claude', root: '/x' } })
      const html = head()
      expect(html).toContain('<span class="head-version dim" title="symcc 0.7.15 (from claude), extension 0.7.14">v0.7.15</span>')
      expect(html.indexOf('head-project')).toBeGreaterThan(html.indexOf('v0.7.15'))
      expect(html.indexOf('v0.7.15')).toBeGreaterThan(html.indexOf('head-logo'))
      toWebview!({ type: 'editor', version: '0.7.15', settings: {}, folders: [] })
      expect(head()).not.toContain('head-version')
    } finally {
      done()
    }
  })

  test('T-1813: the header reads like the CLI: logo, symcc, version, ·, project; no version when none is known', async () => {
    const { render, done } = await app()
    try {
      const words = () =>
        renderToHtml(findVNode(render(), v => v.type === 'div' && v.props.className === 'head')!)
          .replace(/<[^>]*>/g, ' ')
          .split(/\s+/)
          .filter(Boolean)
      const project = (findVNode(render(), v => v.type === 'span' && v.props.className === 'head-project')!.props.children as { props: { children: string } }[])[0]!.props.children
      expect(words().slice(0, 4)).toEqual(['\u{1D11E}', 'symcc', '·', project])
      toWebview!({ type: 'editor', version: '0.7.17', settings: {}, folders: [], symcc: { version: '0.7.17', from: 'claude', root: '/x' } })
      expect(words().slice(0, 5)).toEqual(['\u{1D11E}', 'symcc', 'v0.7.17', '·', project])
      const narrow = (await webviewCss('styles.css')).match(/@media \(max-width: 620px\) \{([\s\S]*?)\n\}/)![1]!
      expect(narrow).toMatch(/\.head \.head-project,\s*\.head \.head-sep\s*\{\s*display: none;/)
    } finally {
      done()
    }
  })

  /** What the page told the extension, less the ready every render sends (the test's effects run each time). */
  const told = () => tellCalls.filter(m => m.type !== 'ready')

  test('T-2049: the bound web board state the extension posts reaches Settings, before or after its editor message, and follows each change', async () => {
    const { render, done } = await app()
    try {
      const settingsEditor = () => {
        const page = findVNode(render(), v => (v.type as { name?: string }).name === 'SettingsPage')
        return page?.props.editor as { webBoard?: { on: boolean; tabs?: number } } | null
      }
      const board = (tabs: number) => ({ on: true, since: Date.now(), links: ['http://127.0.0.1:5171/?t=x'], tabs, warning: 'w' })
      toWebview!({ type: 'web-board', board: { on: false } })
      toWebview!({ type: 'editor', version: '1.0.0', settings: {}, folders: [] })
      toWebview!({ type: 'go', page: 'settings' })
      expect(settingsEditor()!.webBoard).toEqual({ on: false })
      toWebview!({ type: 'web-board', board: board(1) })
      expect(settingsEditor()!.webBoard!.tabs).toBe(1)
      toWebview!({ type: 'web-board', board: board(4) })
      expect(settingsEditor()!.webBoard!.tabs).toBe(4)
      // a later editor message (a setting changed) keeps the last state
      toWebview!({ type: 'editor', version: '1.0.0', settings: {}, folders: [] })
      expect(settingsEditor()!.webBoard!.tabs).toBe(4)
      toWebview!({ type: 'web-board', board: { on: false } })
      expect(settingsEditor()!.webBoard).toEqual({ on: false })
    } finally {
      done()
    }
  })

  test('T-1847: a newer symcc puts an Update button next to Settings; a click sends the Settings Update, asking first while a worker runs', async () => {
    const { render, done } = await app()
    try {
      const actions = () => findVNode(render(), v => v.type === 'span' && v.props.className === 'head-actions')!
      const button = () => findVNode(actions(), v => v.type === 'button' && v.props['data-action'] === 'header-update')
      toWebview!({ type: 'editor', version: '0.9.1', settings: {}, folders: [], symcc: { version: '0.9.1', from: 'Claude Code', root: '/x' } })
      // no word from the extension, the same version, or a failed look (null): no button
      expect(button()).toBeUndefined()
      toWebview!({ type: 'symcc-update', update: null })
      expect(button()).toBeUndefined()
      toWebview!({ type: 'symcc-update', update: { kind: 'update', version: '0.9.4', running: '0.9.1' } })
      const html = renderToHtml(actions())
      expect(button()!.props.title).toBe('symcc 0.9.4 is out (you run 0.9.1)')
      expect(html).toContain('codicon-sync')
      expect(html).toContain('head-update-dot')
      expect(renderToHtml(button()!)).toContain('Update')
      // right next to Settings: the button just before it
      expect(html.indexOf('title="Settings"')).toBeGreaterThan(html.indexOf('head-update"'))
      // one worker runs (the view's counts): the Settings Update's question first, then the same message
      tellCalls.length = 0
      ;(button()!.props.onClick as () => void)()
      expect(told()).toEqual([])
      const ask = findVNode(actions(), v => v.type === 'span' && v.props.className === 'head-update-ask')!
      expect(renderToHtml(ask)).toContain('Updating restarts symcc once it worked: the running worker stops and its task goes back to the board. Update it?')
      const yes = findVNode(ask, v => v.type === 'button' && v.props.children === 'Update and restart')!
      ;(yes.props.onClick as () => void)()
      expect(told()).toEqual([{ type: 'update-symcc' }])
      expect(findVNode(actions(), v => v.props.className === 'head-update-ask')).toBeUndefined()
      // updated: the extension says none, and the button goes
      toWebview!({ type: 'symcc-update', update: null })
      expect(button()).toBeUndefined()
    } finally {
      done()
    }
  })

  test('T-1883: the header has no Lead session chip; the chip under the chat box opens the lead session', async () => {
    const { render, done } = await app()
    try {
      const head = findVNode(render(), v => v.type === 'div' && v.props.className === 'head')!
      expect(head).toBeDefined()
      expect(findVNode(head, v => v.props['data-action'] === 'header-lead-session')).toBeUndefined()
      expect(renderToHtml(head)).not.toContain('Lead session')
      const chip = findVNode(render(), v => v.type === 'button' && v.props['data-action'] === 'lead-session')!
      expect(chip).toBeDefined()
      expect(renderToHtml(render())).not.toContain('data-session-agent="lead"')
      ;(chip.props.onClick as () => void)()
      expect(renderToHtml(render())).toContain('data-session-agent="lead"')
    } finally {
      done()
    }
  })

  test('T-1847: with no worker running Update sends at once; an installed newer copy makes it Reload, which restarts symcc', async () => {
    const { render, done } = await app({ ...view(), counts: { needs: 0, running: 0, next: 1, doneToday: 0, backlog: 0 } } as PanelView)
    try {
      const button = () => findVNode(render(), v => v.type === 'button' && v.props['data-action'] === 'header-update')
      toWebview!({ type: 'symcc-update', update: { kind: 'update', version: '0.9.4', running: '0.9.1' } })
      tellCalls.length = 0
      ;(button()!.props.onClick as () => void)()
      expect(told()).toEqual([{ type: 'update-symcc' }])
      toWebview!({ type: 'symcc-update', update: { kind: 'reload', version: '0.9.4', running: '0.9.1' } })
      expect(renderToHtml(button()!)).toContain('Reload')
      expect(renderToHtml(button()!)).not.toContain('Update<')
      expect(button()!.props.title).toBe('symcc 0.9.4 is installed (you run 0.9.1): reload to use it')
      tellCalls.length = 0
      ;(button()!.props.onClick as () => void)()
      expect(told()).toEqual([{ type: 'restart' }])
      // never in the web board
      const { UpdateButton } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/chrome.tsx'))) as typeof import('../extension/webview/chrome')
      type EditorInfo = import('../extension/webview/App').EditorInfo
      const props = { update: { kind: 'update' as const, version: '0.9.4', running: '0.9.1' }, running: 0, asking: false, onAsking: () => undefined }
      const editor = { version: '0.9.1', settings: {}, folders: [] } as unknown as EditorInfo
      expect(UpdateButton({ ...props, editor: { ...editor, web: true } })).toBeNull()
      expect(UpdateButton({ ...props, editor }) === null).toBe(false)
    } finally {
      done()
    }
  })

  test('T-1847: the sidebar head shows the same Update button, with its question while a worker runs', async () => {
    await loadChat()
    const { Sidebar } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/sidebar.tsx'))) as typeof import('../extension/webview/sidebar')
    hookSlots = []
    try {
      const render = () => {
        hookIndex = 0
        runEffects = true
        const tree = Sidebar() as Renderable
        runEffects = false
        hookSlots!.length = hookIndex
        return tree
      }
      render()
      toWebview!({ type: 'engine', engine: { state: 'ready' } })
      toWebview!({ type: 'view', view: view() })
      const button = () => findVNode(findVNode(render(), v => v.type === 'header' && v.props.className === 'sb-head')!, v => v.type === 'button' && v.props['data-action'] === 'header-update')
      expect(button()).toBeUndefined()
      toWebview!({ type: 'symcc-update', update: { kind: 'update', version: '0.9.4', running: '0.9.1' } })
      expect(button()!.props.title).toBe('symcc 0.9.4 is out (you run 0.9.1)')
      tellCalls.length = 0
      ;(button()!.props.onClick as () => void)()
      expect(told()).toEqual([])
      expect(renderToHtml(render())).toContain('Update it?')
    } finally {
      hookSlots = null
    }
  })

  for (const [where, pick] of [
    ['the Running row', (v: VNode) => v.type === 'button' && typeof v.props.title === 'string' && v.props.title.startsWith('T-2 Running work') && v.props.className === 'row'],
    ['the Up next row', (v: VNode) => v.type === 'button' && v.props.title === 'T-5 Next work'],
  ] as const) {
    test(`a click on ${where} switches to the Tasks tab with that task's page open`, async () => {
      const { render, done } = await app()
      try {
        const id = where === 'the Up next row' ? 'T-5' : 'T-2'
        const before = renderToHtml(render())
        expect(tabHeaders(before)).toContain('Now:true')
        expect(tabHeaders(before).some(h => h.startsWith('Board:'))).toBe(false)
        const chip = findVNode(render(), pick as (v: VNode) => boolean)
        expect(chip).toBeTruthy()
        ;(chip!.props.onClick as (e?: unknown) => void)({ stopPropagation() {}, preventDefault() {} })
        const after = renderToHtml(render())
        expect(tabHeaders(after)).toContain('Tasks:true')
        expect(tabHeaders(after)).toContain('Now:false')
        // T-1882: the task's own page takes the list's place
        expect(after).not.toMatch(/<li [^>]*class="task /)
        expect([...after.matchAll(/class="page board task-page" data-task="(T-\d+)"/g)].map(m => m[1])).toEqual([id])
        expect(after).toContain('data-action="tasks-back"')
        expect(after).toMatch(new RegExp(`<h2 class="task-page-title[^"]*"><span class="task-ref">${id}</span>`))
        expect(after).toContain('<div class="task-body">')
      } finally {
        done()
      }
    })
  }

  test("T-2022: a task opened from a Now lane says \"‹ Chat\" in core's words; Back returns to Chat with that lane focused", async () => {
    const { render, done } = await app({ ...view(), pageNav: pageNav() } as PanelView)
    try {
      const lane = (v: VNode) => v.type === 'button' && typeof v.props.title === 'string' && v.props.title.startsWith('T-2 Running work') && v.props.className === 'row'
      expect(renderToHtml(render())).not.toMatch(/class="lane[^"]*focused"/)
      ;(findVNode(render(), lane)!.props.onClick as (e?: unknown) => void)({ stopPropagation() {}, preventDefault() {} })
      const page = renderToHtml(render())
      expect(tabHeaders(page)).toContain('Tasks:true')
      const back = findVNode(render(), v => v.props['data-action'] === 'tasks-back')!
      expect(back.props.children).toBe(backText('chat'))
      expect(back.props.title).toBe('Back to Chat (b)')
      ;(back.props.onClick as () => void)()
      const html = renderToHtml(render())
      expect(tabHeaders(html)).toContain('Now:true')
      expect(html).not.toContain('data-action="tasks-back"')
      expect(html).toMatch(/<li class="lane lane-divided[^"]*focused"><div class="row-line"><button[^>]*title="T-2 Running work/)
      // the Tasks tab opened by hand afterwards is its list, and a task opened there goes back to Tasks
      const tabs = findVNode(render(), v => typeof v.props.onVscTabsSelect === 'function')!.props.onVscTabsSelect as (e: { detail: { selectedIndex: number } }) => void
      tabs({ detail: { selectedIndex: tabHeaders(html).map(h => h.split(':')[0]).indexOf('Tasks') } })
      expect(renderToHtml(render())).not.toContain('data-action="tasks-back"')
    } finally {
      done()
    }
  })

  test("T-2022: Back to Chat from a lane leaves that task's Needs-you item closed, as it was", async () => {
    const needs = [
      { id: 'T-9', kind: 'review', title: 'Review T-9', meta: 'T-9 · ready for review', choices: [], actions: [] },
      { id: 'T-2', kind: 'review', title: 'Review T-2', meta: 'T-2 · ready for review', choices: [], actions: [] },
    ] as unknown as PanelNeed[]
    const { render, done } = await app({ ...view(), needs, counts: { ...view().counts, needs: 2 }, pageNav: pageNav() } as PanelView)
    try {
      const needOf = (html: string, id: string) => html.match(new RegExp(`aria-expanded="(true|false)" title="Review ${id}"`))?.[1]
      const before = renderToHtml(render())
      expect(needOf(before, 'T-9')).toBe('true')
      expect(needOf(before, 'T-2')).toBe('false')
      const lane = (v: VNode) => v.type === 'button' && typeof v.props.title === 'string' && v.props.title.startsWith('T-2 Running work') && v.props.className === 'row'
      ;(findVNode(render(), lane)!.props.onClick as (e?: unknown) => void)({ stopPropagation() {}, preventDefault() {} })
      expect(tabHeaders(renderToHtml(render()))).toContain('Tasks:true')
      ;(findVNode(render(), v => v.props['data-action'] === 'tasks-back')!.props.onClick as () => void)()
      const html = renderToHtml(render())
      expect(html).toMatch(/<button slot="header" panel aria-selected="true">Now\b/)
      expect(needOf(html, 'T-2')).toBe('false')
      expect(html).toMatch(/<li class="lane lane-divided[^"]*focused"><div class="row-line"><button[^>]*title="T-2 Running work/)
    } finally {
      done()
    }
  })

  test('the tab that lists the tasks reads "Tasks", on the panel and the sidebar', async () => {
    await loadChat()
    const src = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/sidebar.tsx'), 'utf8')
    // T-2043: the sidebar's Go to reads the panel's own tab words
    expect(src).toContain('[...TAB_PAGES, ...ASIDE]')
    const app_ = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/chrome.tsx'), 'utf8')
    expect(app_).toMatch(/page: 'board', icon: '[^']+', word: 'Tasks'/)
    expect(src + app_).not.toContain("word: 'Board'")
    const { render, done } = await app()
    try {
      const tabs = tabHeaders(renderToHtml(render()))
      expect(tabs.map(t => t.split(':')[0])).toContain('Tasks')
      expect(tabs.map(t => t.split(':')[0])).not.toContain('Board')
    } finally {
      done()
    }
  })

  test('the opened row is scrolled to and focused only once its tab and folder have drawn', async () => {
    await loadChat()
    const { showWhenDrawn } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/board-page.tsx'))) as typeof import('../extension/webview/board-page')
    const g = globalThis as Record<string, unknown>
    const hadFrame = g.requestAnimationFrame
    const frames: (() => void)[] = []
    g.requestAnimationFrame = (f: () => void) => (frames.push(f), frames.length)
    const flush = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }
    try {
      const make = () => {
        let drawTabs!: () => void
        let drawFold!: () => void
        const tabs = { updateComplete: new Promise<void>(r => (drawTabs = r)) }
        const fold = { updateComplete: new Promise<void>(r => (drawFold = r)) }
        const calls: string[] = []
        const li = {
          isConnected: true,
          closest: (sel: string) => (sel === 'vscode-tabs' ? tabs : sel === 'vscode-collapsible' ? fold : null),
          scrollIntoView: () => void calls.push('scroll'),
          querySelector: () => ({ focus: () => void calls.push('focus') }),
        }
        return { li, calls, drawTabs: () => drawTabs(), drawFold: () => drawFold() }
      }
      const a = make()
      showWhenDrawn(a.li as unknown as HTMLElement)
      expect(a.calls).toEqual([])
      a.drawTabs()
      await flush()
      expect(a.calls).toEqual([])
      a.drawFold()
      await flush()
      expect(a.calls).toEqual([])
      expect(frames.length).toBe(1)
      frames.splice(0).forEach(f => f())
      expect(a.calls).toEqual(['scroll', 'focus'])

      const b = make()
      const cancel = showWhenDrawn(b.li as unknown as HTMLElement)
      b.drawTabs()
      b.drawFold()
      await flush()
      cancel()
      frames.splice(0).forEach(f => f())
      expect(b.calls).toEqual([])
    } finally {
      g.requestAnimationFrame = hadFrame
    }
  })

  test('T-1987: a page bound to VS Code says it is the same chat as VS Code; an unbound page does not', async () => {
    const { boundBadge } = await import('../../web/web-words')
    const unbound = await app()
    try {
      const html = renderToHtml(unbound.render())
      expect(html).not.toContain('bound-badge')
      expect(html).not.toContain('the same chat as VS Code')
    } finally {
      unbound.done()
    }
    boundFolder = 'proj'
    const bound = await app()
    try {
      const html = renderToHtml(bound.render())
      expect(html).toContain('bound-badge')
      expect(html).toContain(boundBadge('proj'))
      expect(boundBadge('proj')).toBe('Bound to VS Code · proj — the same chat as VS Code')
    } finally {
      boundFolder = undefined
      bound.done()
    }
  })

  test('T-1987: on a bound page the network card has no Proxy box: VS Code sets it; an unbound page keeps its box', async () => {
    const { BOUND_SET } = await import('../../web/web-words')
    const network = { type: 'network', problem: { text: 'fetch failed', proxy: '', service: 'Cursor' } } as const
    const unbound = await app()
    try {
      toWebview!(network)
      const html = renderToHtml(unbound.render())
      expect(html).toContain('aria-label="Proxy"')
      expect(html).toContain('It ran with no proxy.')
    } finally {
      unbound.done()
    }
    boundFolder = 'proj'
    const bound = await app()
    try {
      toWebview!(network)
      const html = renderToHtml(bound.render())
      expect(html).toContain("symcc can't reach Cursor.")
      expect(html).toContain(`The proxy is ${BOUND_SET}.`)
      for (const gone of ['aria-label="Proxy"', 'Use and restart', 'It ran with no proxy.']) expect(html).not.toContain(gone)
    } finally {
      boundFolder = undefined
      bound.done()
    }
  })

  test('T-2067: a page bound to Claude Code says it is the same chat as the terminal, that permission prompts stay there, and says Claude Code closed when its stream drops', async () => {
    const { boundBadge, boundClosed, boundHelp } = await import('../../web/web-words')
    boundFolder = 'proj'
    boundApp = 'claude'
    const { render, done } = await app()
    try {
      const html = renderToHtml(render())
      expect(html).toContain('Bound to Claude Code · proj — the same chat as the terminal')
      expect(html).toContain(boundBadge('proj', 'claude'))
      expect(html).toContain(boundHelp('claude'))
      expect(html).not.toContain('the same chat as VS Code')
      toWebview!({ type: 'engine', engine: { state: 'stopped', text: boundClosed('claude') } })
      const closed = renderToHtml(render())
      expect(closed).toContain('No connection to Claude Code. It may be closed, or the network or link is down. Run /symcc-web bind in Claude Code again')
      expect(closed).not.toContain('Start symcc again')
      expect(closed).not.toContain('bound-badge')
      toWebview!({ type: 'engine', engine: { state: 'starting', text: boundClosed('claude') } })
      expect(renderToHtml(render())).toContain('Reconnecting to Claude Code…')
    } finally {
      boundFolder = undefined
      boundApp = 'vscode'
      done()
    }
  })

  test('T-1987: when its event stream drops, a bound page says VS Code closed, with no Start symcc again', async () => {
    const { BOUND_CLOSED } = await import('../../web/web-words')
    boundFolder = 'proj'
    const { render, done } = await app()
    try {
      expect(renderToHtml(render())).not.toContain(BOUND_CLOSED)
      // what page.html dispatches when the stream of a bound page stayed down past its grace period
      toWebview!({ type: 'engine', engine: { state: 'stopped', text: BOUND_CLOSED } })
      const html = renderToHtml(render())
      expect(html).toContain('No connection to VS Code. It may be closed, or the network or link is down. Reopen VS Code, or start an own web board with /symcc-web.')
      expect(html).not.toContain('Start symcc again')
      expect(html).not.toContain('bound-badge')
      // back once the stream is (its board's ready news)
      toWebview!({ type: 'engine', engine: { state: 'ready' } })
      expect(renderToHtml(render())).not.toContain(BOUND_CLOSED)
    } finally {
      boundFolder = undefined
      done()
    }
  })

  test('T-2118: a bound page draws "Reconnecting…" while page.html tries, then no connection with Try again, and either goes once back', async () => {
    const { BOUND_CLOSED, BOUND_RETRY } = await import('../../web/web-words')
    boundFolder = 'proj'
    const { render, done } = await app()
    const g = globalThis as { symccReconnect?: () => void }
    let retried = 0
    g.symccReconnect = () => void retried++
    try {
      // what page.html dispatches as its stream drops: reconnecting, not the no-connection words, no Try again
      toWebview!({ type: 'engine', engine: { state: 'starting', text: BOUND_CLOSED } })
      const trying = renderToHtml(render())
      expect(trying).toContain('Reconnecting to VS Code…')
      expect(trying).not.toContain('No connection')
      expect(trying).not.toContain(BOUND_RETRY)
      expect(trying).not.toContain('bound-badge')
      expect(trying).not.toContain('Starting symcc')
      // past the grace period: no connection, the hint, and Try again, which asks page.html to reconnect now
      toWebview!({ type: 'engine', engine: { state: 'stopped', text: BOUND_CLOSED } })
      const lost = renderToHtml(render())
      expect(lost).toContain('No connection to VS Code. It may be closed, or the network or link is down.')
      expect(lost).toContain('Reopen VS Code, or start an own web board with /symcc-web.')
      expect(lost).not.toContain('Reconnecting')
      expect(lost).toContain(BOUND_RETRY)
      const again = findVNode(render(), v => typeof v.props.onClick === 'function' && JSON.stringify(v.props.children ?? '').includes(BOUND_RETRY))
      ;(again!.props.onClick as () => void)()
      expect(retried).toBe(1)
      // back (page.html tells the last engine news again): the board, with its badge
      toWebview!({ type: 'engine', engine: { state: 'ready' } })
      const backHtml = renderToHtml(render())
      expect(backHtml).not.toContain('Reconnecting')
      expect(backHtml).not.toContain('No connection')
      expect(backHtml).toContain('bound-badge')
      // an unbound page never draws either screen for those words
      boundFolder = undefined
      toWebview!({ type: 'engine', engine: { state: 'starting', text: BOUND_CLOSED } })
      expect(renderToHtml(render())).not.toContain('Reconnecting')
    } finally {
      boundFolder = undefined
      delete g.symccReconnect
      done()
    }
  })
})

type Group = { heading: string; open: boolean; className: string; badge: string; rows: string[]; groups: Group[] }
/** The folding groups the Board draws, nested as drawn: each with its heading, open state, badge and own task rows. */
const groupsOf = (node: Renderable): Group[] => {
  const out: Group[] = []
  const walk = (n: Renderable, into: Group[], at: Group | null) => {
    if (n == null || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(c => walk(c, into, at))
    if (!('type' in n)) return
    if (typeof n.type === 'function') return walk((n.type as (p: Record<string, unknown>) => Renderable)(n.props), into, at)
    const cls = String(n.props.className ?? '')
    // T-1908: the Dependencies view at the list's end is not a task group
    if (n.type === 'section' && /\bis-deps\b/.test(cls)) return
    if (n.type === 'section' && /\bview\b/.test(cls)) {
      const g: Group = { heading: String(n.props.heading), open: !!n.props.open, className: cls, badge: '', rows: [], groups: [] }
      into.push(g)
      return walk(n.props.children as Renderable, g.groups, g)
    }
    if (at && n.props.slot === 'decorations') at.badge = renderToHtml(n.props.children as Renderable)
    if (at && n.type === 'li' && /\btask\b/.test(cls)) {
      at.rows.push(String(renderToHtml(n).match(/<span class="task-ref">([^<]+)<\/span>/)?.[1]))
      return
    }
    walk(n.props.children as Renderable, into, at)
  }
  walk(node, out, null)
  return out
}

describe("T-1784: older days' done tasks sit inside the Tasks tab's Done group", () => {
  const mkTask = (id: string, title = `Task ${id}`): PanelTask => ({ id, title, status: 'done', word: 'done', kind: 'feature', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })
  const today = [mkTask('T-1')]
  const yesterday = [mkTask('T-2'), mkTask('T-3')]
  const older = [mkTask('T-4', 'Older fix')]
  const view = {
    on: true,
    project: 'demo',
    branch: 'main',
    dir: '.symcc',
    mode: 'review',
    modes: [],
    maxParallel: 3,
    nowMs: Date.now(),
    counts: { needs: 0, running: 0, next: 0, doneToday: 1, backlog: 0 },
    idle: { kind: 'done', text: 'All done', next: [], more: 0 },
    upNext: { tasks: [], more: 0 },
    needs: [],
    lanes: [],
    next: [],
    tasks: [mkTask('T-9', 'Running one'), ...today, ...yesterday, ...older].map(t => (t.id === 'T-9' ? { ...t, status: 'doing' as const, word: 'doing' } : t)),
    doneToday: today.map(t => t.id),
    doneDays: [
      { day: '2026-12-16', label: 'Yesterday', ids: yesterday.map(t => t.id) },
      { day: '2026-12-15', label: 'Tue 15 Dec', ids: older.map(t => t.id) },
    ],
    news: [],
    scouts: [],
    orgMem: { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [], notes: [] },
  } as unknown as PanelView

  const draw = async (filter: string, focus: { id: string; seq?: number } | null) => {
    const { pages } = await loadViews()
    hookSlots = [filter]
    hookIndex = 0
    try {
      return groupsOf(pages.Board({ view, steps: {}, focus, onSay: () => undefined, onTask: () => undefined }))
    } finally {
      hookSlots = null
    }
  }

  test('one folded Done group counts every done task and holds the older days, newest first, folded', async () => {
    const groups = await draw('', null)
    expect(groups.map(g => g.heading)).toEqual(['Done'])
    expect(groups.some(g => /^Done /.test(g.heading))).toBe(false)
    const done = groups.find(g => g.heading === 'Done')!
    expect(done.open).toBe(false)
    expect(done.badge).toBe('4')
    expect(done.rows).toEqual(['T-1'])
    expect(done.groups.map(d => [d.heading, d.badge, d.open, d.rows])).toEqual([
      ['Yesterday', '2', false, ['T-2', 'T-3']],
      ['Tue 15 Dec', '1', false, ['T-4']],
    ])
    expect(done.groups.every(d => d.className.includes('is-done-day'))).toBe(true)
  })

  test("a filter matching an older task opens Done and that day's section", async () => {
    const groups = await draw('older fix', null)
    expect(groups.map(g => g.heading)).toEqual(['Done'])
    const done = groups[0]!
    expect(done.open).toBe(true)
    expect(done.badge).toBe('1')
    expect(done.rows).toEqual([])
    expect(done.groups.map(d => [d.heading, d.open, d.rows])).toEqual([['Tue 15 Dec', true, ['T-4']]])
  })

  test("Back from an older task's page opens Done and that day's section only", async () => {
    const { pages } = await loadViews()
    const slots: unknown[] = ['', {}, 'T-2', null]
    const drawBoard = () => {
      hookSlots = slots
      hookIndex = 0
      try {
        return pages.Board({ view, steps: {}, focus: { id: 'T-2' }, onSay: () => undefined, onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    ;(findVNode(drawBoard(), v => v.props['data-action'] === 'tasks-back')!.props.onClick as () => void)()
    const done = groupsOf(drawBoard()).find(g => g.heading === 'Done')!
    expect(done.open).toBe(true)
    expect(done.groups.map(d => [d.heading, d.open])).toEqual([
      ['Yesterday', true],
      ['Tue 15 Dec', false],
    ])
  })
})

describe('T-1881: a Tasks tab group the owner opened or closed keeps that over new board views', () => {
  const mkTask = (id: string, status: PanelTask['status'], title = `Task ${id}`): PanelTask => ({ id, title, status, word: status, kind: 'feature', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })
  const viewOf = (given: PanelTask[]): PanelView => {
    const done = given.filter(t => t.status === 'done')
    const days = [mkTask('T-2', 'done'), mkTask('T-4', 'done', 'Older fix')]
    const tasks = [...given, ...days.filter(d => !given.some(t => t.id === d.id))]
    return {
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: { needs: 0, running: 0, next: 0, doneToday: done.length, backlog: 0 },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      needs: [],
      lanes: [],
      next: [],
      tasks,
      doneToday: done.map(t => t.id),
      doneDays: [
        { day: '2026-12-16', label: 'Yesterday', ids: ['T-2'] },
        { day: '2026-12-15', label: 'Tue 15 Dec', ids: ['T-4'] },
      ],
      news: [],
      scouts: [],
      orgMem: { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [], notes: [] },
    } as unknown as PanelView
  }
  const first = viewOf([mkTask('T-5', 'backlog'), mkTask('T-6', 'todo'), mkTask('T-1', 'done')])
  // a task changed: a new board view arrives
  const changed = viewOf([mkTask('T-5', 'backlog'), mkTask('T-6', 'todo', 'Renamed'), mkTask('T-7', 'backlog'), mkTask('T-1', 'done')])

  /** Draws the Board keeping its own state (filter, what was opened) between draws, like React does. */
  const board = async () => {
    const { pages } = await loadViews()
    let slots: unknown[] = []
    const draw = (view: PanelView, focus: { id: string; seq?: number } | null = null) => {
      // only the Board's own state carries over; the rows below it start fresh
      hookSlots = slots = slots.slice(0, 4)
      hookIndex = 0
      try {
        return pages.Board({ view, steps: {}, focus, onSay: () => undefined, onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    const group = (tree: Renderable, heading: string) => findVNode(tree, v => v.type === 'section' && v.props.heading === heading)
    /** The owner clicks a group's heading: the folding group flips itself and tells the page. */
    const click = (tree: Renderable, heading: string) => {
      const g = group(tree, heading)!
      hookSlots = slots
      try {
        ;(g.props.onVscCollapsibleToggle as ((e: unknown) => void) | undefined)?.({ detail: { open: !g.props.open } })
      } finally {
        hookSlots = null
      }
    }
    const isOpen = (tree: Renderable, heading: string) => !!group(tree, heading)?.props.open
    const setFilter = (text: string) => void (slots[0] = text)
    /** The owner opens a task's page, then presses its "‹ Tasks". */
    const openAndBack = (view: PanelView, id: string) => {
      slots[2] = id
      const page = draw(view)
      ;(findVNode(page, v => v.props['data-action'] === 'tasks-back')!.props.onClick as () => void)()
    }
    return { draw, click, isOpen, setFilter, openAndBack }
  }

  test('Backlog opened stays open and Up next closed stays closed when a task changes', async () => {
    const b = await board()
    let tree = b.draw(first)
    expect([b.isOpen(tree, 'Backlog'), b.isOpen(tree, 'Up next'), b.isOpen(tree, 'Done')]).toEqual([false, true, false])
    b.click(tree, 'Backlog')
    b.click(tree, 'Up next')
    tree = b.draw(changed)
    expect(b.isOpen(tree, 'Backlog')).toBe(true)
    expect(b.isOpen(tree, 'Up next')).toBe(false)
    expect(b.isOpen(tree, 'Done')).toBe(false)
    tree = b.draw(first)
    expect([b.isOpen(tree, 'Backlog'), b.isOpen(tree, 'Up next')]).toEqual([true, false])
  })

  test("a filter still opens the matching group, and clearing it brings back what the owner chose", async () => {
    const b = await board()
    let tree = b.draw(first)
    b.click(tree, 'Up next')
    b.setFilter('renamed')
    tree = b.draw(changed)
    expect(b.isOpen(tree, 'Up next')).toBe(true)
    // a click while the filter holds the group open is not kept as the owner's choice
    b.click(tree, 'Up next')
    b.setFilter('')
    tree = b.draw(changed)
    expect(b.isOpen(tree, 'Up next')).toBe(false)
    expect(b.isOpen(tree, 'Backlog')).toBe(false)
  })

  test('T-2021: running tasks are plain rows at the top, in no fold, lined up with the groups below; Up next is its own group, open', async () => {
    const b = await board()
    const active = viewOf([mkTask('T-3', 'doing', 'Login screen'), mkTask('T-4', 'doing', 'Other run'), mkTask('T-6', 'todo', 'Fix the login'), mkTask('T-8', 'todo', 'Other next'), mkTask('T-5', 'backlog')])
    const idsIn = (n: Renderable) => [...renderToHtml(n).matchAll(/<span class="task-ref">([^<]+)<\/span>/g)].map(m => m[1])
    const running = (tree: Renderable) => findVNode(tree, v => v.type === 'ul' && /\bis-running\b/.test(String(v.props.className ?? '')))
    const shape = (tree: Renderable) => groupsOf(tree).filter(g => g.heading !== 'Done').map(g => [g.heading, g.badge, g.open, g.rows])
    let tree = b.draw(active)
    const html = renderToHtml(tree)
    // the two running rows, before the first group, in no group; no Active or Running and Up next heading anywhere
    expect(idsIn(running(tree)!)).toEqual(['T-3', 'T-4'])
    expect(html.indexOf('class="rows is-running"')).toBeGreaterThan(-1)
    expect(html.indexOf('class="rows is-running"') < html.indexOf('<section')).toBe(true)
    expect(shape(tree)).toEqual([
      ['Up next', '2', true, ['T-6', 'T-8']],
      ['Backlog', '1', false, ['T-5']],
    ])
    for (const gone of ['Active', 'Running and Up next', 'Running']) expect(html).not.toContain(`heading="${gone}"`)
    // the same rows list as a group's, so ids and titles form one column; no chevron on any task row
    const groupRows = findVNode(tree, v => v.type === 'section' && v.props.heading === 'Up next')!
    const listClass = (n: Renderable) => String(findVNode(n, v => v.type === 'ul')!.props.className).split(' ')[0]
    expect(listClass(groupRows)).toBe('rows')
    expect(listClass(running(tree)!)).toBe('rows')
    expect(html).not.toContain('codicon-chevron-right')
    // the filter reaches the running rows and the groups alike
    b.setFilter('login')
    tree = b.draw(active)
    expect(idsIn(running(tree)!)).toEqual(['T-3'])
    expect(shape(tree)).toEqual([['Up next', '1', true, ['T-6']]])
    b.setFilter('other next')
    tree = b.draw(active)
    expect(running(tree)).toBeUndefined()
    expect(shape(tree)).toEqual([['Up next', '1', true, ['T-8']]])
    // with nothing running, nothing is drawn above Up next but Needs you
    b.setFilter('')
    const idle = viewOf([mkTask('T-6', 'todo'), mkTask('T-7', 'doing', 'Asks'), mkTask('T-5', 'backlog')].map(t => (t.id === 'T-7' ? { ...t, needsYou: true } : t)))
    tree = b.draw(idle)
    expect(running(tree)).toBeUndefined()
    const idleHtml = renderToHtml(tree)
    const top = idleHtml.slice(0, idleHtml.indexOf('heading="Up next"'))
    expect(top).toContain('heading="Needs you"')
    expect([...top.matchAll(/<span class="task-ref">([^<]+)<\/span>/g)].map(m => m[1])).toEqual(['T-7'])
    // closing Up next is kept over a new view
    b.click(tree, 'Up next')
    expect(b.isOpen(b.draw(active), 'Up next')).toBe(false)
    // a click on a running row opens that task's page, as a group's row does
    tree = b.draw(active)
    const open = findVNode(running(tree)!, v => v.type === 'button' && v.props.title === 'Open T-4')!
    expect(open.props.className).toBe('row')
    ;(open.props.onClick as () => void)()
    expect(findVNode(b.draw(active), v => v.props['data-action'] === 'tasks-back')).toBeDefined()
  })

  test("Done's day sections keep what the owner opened or closed", async () => {
    const b = await board()
    let tree = b.draw(first)
    b.click(tree, 'Done')
    b.click(tree, 'Yesterday')
    tree = b.draw(changed)
    expect([b.isOpen(tree, 'Done'), b.isOpen(tree, 'Yesterday'), b.isOpen(tree, 'Tue 15 Dec')]).toEqual([true, true, false])
    b.click(tree, 'Yesterday')
    tree = b.draw(first)
    expect([b.isOpen(tree, 'Done'), b.isOpen(tree, 'Yesterday')]).toEqual([true, false])
    // Back from an older task's page opens its day without forgetting the owner's choice for the others
    b.openAndBack(first, 'T-4')
    tree = b.draw(first)
    expect([b.isOpen(tree, 'Yesterday'), b.isOpen(tree, 'Tue 15 Dec')]).toEqual([false, true])
  })
})

describe("T-1882: a task opens on a page of its own in the Tasks tab", () => {
  const mkTask = (id: string, status: PanelTask['status'], title = `Task ${id}`): PanelTask => ({ id, title, status, word: status, kind: 'feature', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })
  const viewOf = (tasks: PanelTask[]): PanelView =>
    ({
      on: true,
      project: 'demo',
      branch: 'main',
      dir: '.symcc',
      mode: 'review',
      modes: [],
      maxParallel: 3,
      nowMs: Date.now(),
      counts: { needs: 0, running: 0, next: 0, doneToday: 0, backlog: 0 },
      idle: { kind: 'done', text: 'All done', next: [], more: 0 },
      upNext: { tasks: [], more: 0 },
      needs: [],
      lanes: [],
      next: [],
      tasks,
      doneToday: tasks.filter(t => t.status === 'done').map(t => t.id),
      doneDays: [],
      news: [],
      scouts: [],
      orgMem: { file: '.symcc/org-mem.md', max: 60, title: 'Organizational memory', subtitle: '', about: '', empty: 'No notes yet.', topics: [], notes: [] },
      pageNav: pageNav(),
    }) as unknown as PanelView
  // the list's order: Running T-3, Up next T-6 then T-8, Backlog T-5 then T-7, Done T-1
  const tasks = [mkTask('T-5', 'backlog', 'Docs fix'), { ...mkTask('T-6', 'todo', 'Fix the login'), details: 'Make **login** work.', actions: [{ id: 'start', label: 'Start now' }] }, mkTask('T-3', 'doing', 'Login screen'), mkTask('T-7', 'backlog', 'Login help'), mkTask('T-8', 'todo', 'Other'), mkTask('T-1', 'done', 'Login base')] as PanelTask[]
  const first = viewOf(tasks)

  /** Draws the Board keeping its own state (filter, opened groups, the open page, Back's row) between draws, like React does. */
  const board = async () => {
    const { pages } = await loadViews()
    const slots: unknown[] = []
    const draw = (view: PanelView = first, focus: { id: string; seq?: number } | null = null) => {
      // only the Board's own four states carry over; the page and rows below it start fresh
      slots.length = Math.min(slots.length, 4)
      hookSlots = slots
      hookIndex = 0
      try {
        return pages.Board({ view, steps: {}, focus, onSay: () => undefined, onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    const press = (tree: Renderable, match: (v: VNode) => boolean) => {
      const v = findVNode(tree, match)
      expect(v).toBeTruthy()
      ;(v!.props.onClick as () => void)()
    }
    const row = (tree: Renderable, id: string) => press(tree, v => v.type === 'button' && v.props.title === `Open ${id}`)
    const action = (tree: Renderable, name: string) => findVNode(tree, v => v.props['data-action'] === name)
    const key = (tree: Renderable, k: string, target: unknown = { tagName: 'DIV' }) => {
      let prevented = false
      ;(findVNode(tree, v => typeof v.props.onKeyDown === 'function' && String(v.props.className).includes('task-page'))!.props.onKeyDown as (e: unknown) => void)({ key: k, target, preventDefault: () => void (prevented = true) })
      return prevented
    }
    const pageOf = (html: string) => html.match(/class="page board task-page" data-task="(T-\d+)"/)?.[1]
    const group = (tree: Renderable, heading: string) => findVNode(tree, v => v.type === 'section' && v.props.heading === heading)
    const toggle = (tree: Renderable, heading: string) => {
      const g = group(tree, heading)!
      hookSlots = slots
      try {
        ;(g.props.onVscCollapsibleToggle as (e: unknown) => void)({ detail: { open: !g.props.open } })
      } finally {
        hookSlots = null
      }
    }
    return { draw, row, press, action, key, pageOf, group, toggle, slots }
  }

  test('a click on a row shows the task page, header and sections, and no list', async () => {
    const b = await board()
    b.row(b.draw(), 'T-6')
    const tree = b.draw()
    const html = renderToHtml(tree)
    expect(b.pageOf(html)).toBe('T-6')
    expect(html).not.toMatch(/<li [^>]*class="task /)
    expect(html).not.toContain('Filter tasks')
    const head = renderToHtml(findVNode(tree, v => String(v.props.className).includes('task-page-head'))!)
    // T-2119: the session page's Back, the icon in place of the ‹
    expect(head).toMatch(/<button type="button" class="back-btn" data-action="tasks-back"[^>]*><span class="codicon codicon-arrow-left" aria-hidden="true"><\/span><span>Tasks<\/span><\/button>/)
    expect(head).toContain('2 of 6')
    // T-1937: core's ‹ and › on either side of the place, as Claude Code's "‹ 2 of 6 ›"; no [ ] labels
    expect(head).toMatch(/data-action="task-prev"[^>]*>‹<\/button><span class="dim">2 of 6<\/span><button[^>]*data-action="task-next"[^>]*>›<\/button>/)
    expect(head).not.toMatch(/>\s*[[\]]\s*<\/button>/)
    expect(head).toContain('title="Previous task ([)"')
    expect(head).toContain('title="Next task (])"')
    expect(html).toContain('<h2 class="task-page-title is-todo"><span class="task-ref">T-6</span> <span class="title">Fix the login</span></h2>')
    expect(html).toMatch(/<p class="task-page-state is-todo">.*<b class="word">todo<\/b>/)
    // the same sections the unfolded row had, in the same order
    const sections = [...html.matchAll(/<section class="detail-section is-(\w+)/g)].map(m => m[1])
    expect(sections).toEqual(['progress', 'facts', 'what'])
    expect(html).toContain('Start now')
    expect(html.indexOf('<section class="detail-section')).toBeGreaterThan(html.indexOf('Start now'))
    expect(html).toContain('<div class="task-body">')
  })

  test('T-2095: Dependencies starts closed, and the owner opening it lasts over a task page and Back', async () => {
    const b = await board()
    const deps = (tree: Renderable) => findVNode(tree, v => v.props.openLabel === 'Open task')!
    let tree = b.draw()
    expect(deps(tree).props.open).toBeUndefined()
    hookSlots = b.slots
    try {
      ;(deps(tree).props.onToggle as (e: unknown) => void)({ detail: { open: true } })
    } finally {
      hookSlots = null
    }
    tree = b.draw()
    expect(deps(tree).props.open).toBe(true)
    // a node's click opens its task's page in the list's place; Back draws a new Dependencies, still open
    hookSlots = b.slots
    try {
      ;(deps(tree).props.onSelectTask as (id: string) => void)('T-6')
    } finally {
      hookSlots = null
    }
    tree = b.draw()
    expect(b.pageOf(renderToHtml(tree))).toBe('T-6')
    b.press(tree, v => v.props['data-action'] === 'tasks-back')
    tree = b.draw()
    expect(b.pageOf(renderToHtml(tree))).toBeUndefined()
    expect(deps(tree).props.open).toBe(true)
    expect(deps(b.draw(viewOf([...tasks]))).props.open).toBe(true)
  })

  test('Back returns to the list with the same filter, groups and the row focused', async () => {
    const b = await board()
    let tree = b.draw()
    b.toggle(tree, 'Backlog')
    b.toggle(tree, 'Up next')
    b.row(b.draw(), 'T-5')
    tree = b.draw()
    expect(b.pageOf(renderToHtml(tree))).toBe('T-5')
    b.press(tree, v => v.props['data-action'] === 'tasks-back')
    tree = b.draw()
    let html = renderToHtml(tree)
    expect(b.pageOf(html)).toBeUndefined()
    expect([b.group(tree, 'Backlog')?.props.open, b.group(tree, 'Up next')?.props.open, b.group(tree, 'Running')]).toEqual([true, false, undefined])
    expect(html).toContain('<ul class="rows is-running">')
    expect([...html.matchAll(/<li [^>]*class="task [^"]*focused"><button[^>]*title="Open (T-\d+)"/g)].map(m => m[1])).toEqual(['T-5'])

    // with a filter: b and Escape go back too, and the filter stays
    b.slots[0] = 'login'
    b.row(b.draw(), 'T-7')
    expect(b.key(b.draw(), 'b')).toBe(true)
    html = renderToHtml(b.draw())
    expect(html).toContain('value="login"')
    expect([...html.matchAll(/title="Open (T-\d+)"/g)].map(m => m[1])).toEqual(['T-3', 'T-6', 'T-7', 'T-1'])
    expect(html).toMatch(/<li [^>]*class="task [^"]*focused"><button[^>]*title="Open T-7"/)
    b.row(b.draw(), 'T-3')
    expect(b.key(b.draw(), 'Escape')).toBe(true)
    expect(b.pageOf(renderToHtml(b.draw()))).toBeUndefined()
  })

  test('[ and ] step to the previous and next task in the filtered list order, buttons and keys', async () => {
    const b = await board()
    b.slots[0] = 'login'
    b.row(b.draw(), 'T-6')
    let tree = b.draw()
    expect(renderToHtml(tree)).toContain('2 of 4')
    b.press(tree, v => v.props['data-action'] === 'task-next')
    expect(b.pageOf(renderToHtml(b.draw()))).toBe('T-7')
    expect(b.key(b.draw(), ']')).toBe(true)
    tree = b.draw()
    expect(b.pageOf(renderToHtml(tree))).toBe('T-1')
    expect(b.action(tree, 'task-next')!.props.disabled).toBe(true)
    expect(b.key(tree, ']')).toBe(true)
    expect(b.pageOf(renderToHtml(b.draw()))).toBe('T-1')
    b.key(b.draw(), '[')
    b.key(b.draw(), '[')
    b.key(b.draw(), '[')
    tree = b.draw()
    expect(b.pageOf(renderToHtml(tree))).toBe('T-3')
    expect(b.action(tree, 'task-prev')!.props.disabled).toBe(true)
    // a key typed into a box is the box's
    expect(b.key(tree, ']', { tagName: 'VSCODE-TEXTAREA' })).toBe(false)
    expect(b.pageOf(renderToHtml(b.draw()))).toBe('T-3')
  })

  test('T-1937: the header reads "‹ 50 of 207 ›" in core words from view.ts; ‹ › and [ ] open the task before and after', async () => {
    await loadViews()
    const { TaskPage } = await import('../extension/webview/board-page')
    const nav = panelView({ ...emptyBoard(), mode: 'review' } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() }).pageNav
    expect({ prev: nav!.prev, next: nav!.next, place: nav!.place }).toEqual({ prev: '‹', next: '›', place: '{n} of {of}' })
    const order = Array.from({ length: 207 }, (_, i) => `T-${i + 1}`)
    const opened: string[] = []
    const tree = TaskPage({ id: 'T-50', task: mkTask('T-50', 'todo'), order, nav, steps: {}, onSay: () => undefined, onTask: () => undefined, onOpen: id => void opened.push(id), onBack: () => undefined })
    const head = renderToHtml(findVNode(tree, v => String(v.props.className).includes('task-page-head'))!)
    expect(head).toMatch(/data-action="task-prev"[^>]*>‹<\/button><span class="dim">50 of 207<\/span><button[^>]*data-action="task-next"[^>]*>›<\/button>/)
    expect(head).not.toMatch(/>\s*[[\]]\s*<\/button>/)
    const press = (name: string) => (findVNode(tree, v => v.props['data-action'] === name)!.props.onClick as () => void)()
    press('task-prev')
    press('task-next')
    const key = (k: string) => (findVNode(tree, v => typeof v.props.onKeyDown === 'function')!.props.onKeyDown as (e: unknown) => void)({ key: k, target: { tagName: 'DIV' }, preventDefault: () => undefined })
    key('[')
    key(']')
    expect(opened).toEqual(['T-49', 'T-51', 'T-49', 'T-51'])
  })

  test("T-2022: Back's word for each tab is core's page header's (PageFrom), from view.ts", () => {
    const back = pageNav().back!
    expect(back).toEqual({
      now: BACK_ARROW + backText('chat'),
      board: BACK_ARROW + backText('tasks'),
      trees: BACK_ARROW + backText('worktrees'),
      scouts: BACK_ARROW + backText('scouts'),
      memory: BACK_ARROW + backText('memory'),
      settings: BACK_ARROW + backText('settings'),
      guide: BACK_ARROW + backText('guide'),
    })
    expect([back.now, back.board, back.scouts]).toEqual(['‹ Chat', '‹ Tasks', '‹ Scouts'])
  })

  /** The Board as App draws it: `from` is where the open page came from, Back's onBack and the list's onList recorded. */
  const boardFrom = async (from: { page: 'now' | 'board' | 'scouts'; id: string } | null) => {
    const { pages } = await loadViews()
    const slots: unknown[] = []
    const backs: unknown[] = []
    let listed = 0
    const draw = (focus: { id: string; seq?: number } | null = null) => {
      slots.length = Math.min(slots.length, 4)
      hookSlots = slots
      hookIndex = 0
      try {
        return (pages.Board as (p: Record<string, unknown>) => Renderable)({ view: first, steps: {}, focus, from, onSay: () => undefined, onTask: () => undefined, onBack: (to: unknown) => void backs.push(to), onList: () => void listed++ })
      } finally {
        hookSlots = null
      }
    }
    const press = (tree: Renderable, name: string) => (findVNode(tree, v => v.props['data-action'] === name)!.props.onClick as () => void)()
    const backOf = (tree: Renderable) => findVNode(tree, v => v.props['data-action'] === 'tasks-back')!.props
    const pageOf = (tree: Renderable) => renderToHtml(tree).match(/class="page board task-page" data-task="(T-\d+)"/)?.[1]
    return { draw, press, backOf, pageOf, backs, listed: () => listed, slots }
  }

  test('T-2022: a page opened from Chat says "‹ Chat"; ‹ › and a task link keep it, and Back goes to Chat at the first task', async () => {
    const b = await boardFrom({ page: 'now', id: 'T-6' })
    let tree = b.draw({ id: 'T-6', seq: 1 })
    expect(b.pageOf(tree)).toBe('T-6')
    expect(b.backOf(tree).children).toBe('Chat')
    expect(b.backOf(tree).title).toBe('Back to Chat (b)')
    b.press(tree, 'task-next')
    tree = b.draw({ id: 'T-6', seq: 1 })
    expect(b.pageOf(tree)).toBe('T-8')
    expect(b.backOf(tree).children).toBe('Chat')
    b.press(tree, 'task-prev')
    b.press((tree = b.draw({ id: 'T-6', seq: 1 })), 'task-prev')
    tree = b.draw({ id: 'T-6', seq: 1 })
    expect(b.pageOf(tree)).toBe('T-3')
    expect(b.backOf(tree).children).toBe('Chat')
    expect(b.listed()).toBe(0)
    // a task link on the page (a dependency) opens that task here, Back still going to Chat
    ;((tree as VNode).props.onTask as (id: string) => void)('T-5')
    tree = b.draw({ id: 'T-6', seq: 1 })
    expect(b.pageOf(tree)).toBe('T-5')
    expect(b.backOf(tree).children).toBe('Chat')
    // b and Escape are Back too
    const key = (k: string) => (findVNode(tree, v => typeof v.props.onKeyDown === 'function' && String(v.props.className).includes('task-page'))!.props.onKeyDown as (e: unknown) => void)({ key: k, target: { tagName: 'DIV' }, preventDefault: () => undefined })
    key('b')
    key('Escape')
    ;(b.backOf(tree).onClick as () => void)()
    expect(b.backs).toEqual([{ page: 'now', id: 'T-6' }, { page: 'now', id: 'T-6' }, { page: 'now', id: 'T-6' }])
  })

  test('T-2022: a page opened from the Tasks list says "‹ Tasks" and Back puts the list back, not another tab', async () => {
    const b = await boardFrom(null)
    ;(findVNode(b.draw(), v => v.type === 'button' && v.props.title === 'Open T-7')!.props.onClick as () => void)()
    expect(b.listed()).toBe(1)
    let tree = b.draw()
    expect(b.backOf(tree).children).toBe('Tasks')
    b.press(tree, 'task-next')
    tree = b.draw()
    expect(b.backOf(tree).children).toBe('Tasks')
    ;(b.backOf(tree).onClick as () => void)()
    const list = renderToHtml(b.draw())
    expect(b.backs).toEqual([])
    expect(list).toMatch(/<li [^>]*class="task [^"]*focused"><button[^>]*title="Open T-1"/)
    // from the Tasks tab itself (App's from page 'board') it is the list's Back too
    const c = await boardFrom({ page: 'board', id: 'T-6' })
    tree = c.draw({ id: 'T-6', seq: 1 })
    expect(c.backOf(tree).children).toBe('Tasks')
    ;(c.backOf(tree).onClick as () => void)()
    expect(c.backs).toEqual([])
  })

  test('T-2022: a doing task\'s page header shows its status word with no spinner; the other states keep their icon', async () => {
    await loadViews()
    const { TaskPage } = await import('../extension/webview/board-page')
    const stateOf = (status: PanelTask['status']) => {
      const tree = TaskPage({ id: 'T-1', task: mkTask('T-1', status), order: ['T-1'], nav: pageNav(), steps: {}, onSay: () => undefined, onTask: () => undefined, onOpen: () => undefined, onBack: () => undefined })
      return renderToHtml(findVNode(tree, v => v.type === 'p' && String(v.props.className).startsWith('task-page-state'))!)
    }
    const doing = stateOf('doing')
    expect(doing).not.toContain('codicon')
    expect(doing).not.toMatch(/loading|spin/)
    expect(doing).toContain('doing')
    for (const s of ['todo', 'backlog', 'done'] as const) expect(stateOf(s)).toContain('codicon')
  })

  test("T-2022: the place Back returns to keeps the tab's scrolls and focused element, and puts them back", async () => {
    const { spotOf, restoreSpot } = await import('../extension/webview/back-to')
    type El = { children: El[]; parentElement: El | null; scrollTop: number; textContent: string; focused?: unknown; focus: (o?: unknown) => void; querySelectorAll: () => El[]; contains: (e: El) => boolean }
    const el = (text = '', kids: El[] = []): El => {
      const e: El = { children: kids, parentElement: null, scrollTop: 0, textContent: text, focus: o => void (e.focused = o), querySelectorAll: () => kids.flatMap(k => [k, ...k.querySelectorAll()]), contains: x => x === e || kids.some(k => k.contains(x)) }
      kids.forEach(k => (k.parentElement = e))
      return e
    }
    const make = () => {
      const lane = el('T-2 Running work')
      const chat = el('chat', [el('a'), el('b')])
      const work = el('', [el('needs'), el('', [el('T-1 other'), lane])])
      return { root: el('', [chat, work]), chat, work, lane }
    }
    const a = make()
    a.chat.scrollTop = 420
    a.work.scrollTop = 35
    const spot = spotOf(a.root as unknown as Element, a.lane as unknown as Element)!
    expect(spot).toEqual({ scrolls: [{ path: [0], top: 420 }, { path: [1], top: 35 }], active: { path: [1, 1, 1], text: 'T-2 Running work' } })
    // the tab is drawn anew on the way back: the same spot in the new elements
    const b = make()
    restoreSpot(b.root as unknown as Element, spot)
    expect([b.chat.scrollTop, b.work.scrollTop]).toEqual([420, 35])
    expect(b.lane.focused).toEqual({ preventScroll: true })
    // what had the focus is gone (another element there now): the scrolls only
    const c = make()
    c.lane.textContent = 'T-9 Something else'
    restoreSpot(c.root as unknown as Element, spot)
    expect(c.chat.scrollTop).toBe(420)
    expect(c.lane.focused).toBeUndefined()
    expect(spotOf(null)).toBeUndefined()
  })

  test('a task opened from elsewhere opens its page directly, and Back brings its row into view', async () => {
    const b = await board()
    const tree = b.draw(first, { id: 'T-7', seq: 1 })
    expect(b.pageOf(renderToHtml(tree))).toBe('T-7')
    b.press(tree, v => v.props['data-action'] === 'tasks-back')
    const list = b.draw(first, { id: 'T-7', seq: 1 })
    expect(b.group(list, 'Backlog')?.props.open).toBe(true)
    expect(renderToHtml(list)).toMatch(/<li [^>]*class="task [^"]*focused"><button[^>]*title="Open T-7"/)
  })

  test('the open page updates in place when its task changes, and says so when the task is gone', async () => {
    const b = await board()
    b.row(b.draw(), 'T-6')
    const changed = viewOf(tasks.map(t => (t.id === 'T-6' ? { ...t, title: 'Fix the login form', status: 'doing' as const, word: 'working' } : t)))
    let html = renderToHtml(b.draw(changed))
    expect(b.pageOf(html)).toBe('T-6')
    expect(html).toContain('<span class="title">Fix the login form</span>')
    expect(html).toContain('<b class="word">working</b>')
    const tree = b.draw(viewOf(tasks.filter(t => t.id !== 'T-6')))
    html = renderToHtml(tree)
    expect(html).toContain('<span class="task-ref">T-6</span> is no longer on the board (it was archived).')
    expect(html).not.toContain('task-body')
    // T-2119: the archived note's Back is the session page's button too
    expect(html).toMatch(/<button type="button" class="back-btn" title="Back to Tasks \(b\)"><span class="codicon codicon-arrow-left" aria-hidden="true"><\/span><span>Back to Tasks<\/span><\/button>/)
    b.press(tree, v => v.props.children === 'Back to Tasks')
    expect(b.pageOf(renderToHtml(b.draw()))).toBeUndefined()
  })
})

describe("T-1789: a running lane's second line and its queue place", () => {
  const META = [
    { text: 'try 2/3', tone: 'dim' },
    { text: ' · ', tone: 'dim' },
    { text: '⏱ 41m', tone: 'dim' },
    { text: ' · ', tone: 'dim' },
    { text: '⌀ 7.3M', tone: 'text' },
    { text: ' (7.3×median)', tone: 'warning' },
    { text: ' · ', tone: 'dim' },
    { text: 'worker 5.4M · checker 1.9M', tone: 'dim' },
    { text: ' · ', tone: 'dim' },
    { text: '⌕ × 2', tone: 'dim' },
    { text: '  bug', tone: 'dim' },
  ]
  const lane = (x: Partial<PanelLane> = {}): PanelLane => ({ id: 'T-5', title: 'Fix it', kind: 'bug', stations: ['work', 'check', 'queue', 'tests', 'done'], at: 0, skipped: [], sinceMs: Date.now() - 60_000, tryNo: 2, tries: 3, agent: true, ...x })
  const draw = async (l: PanelLane) => (await loadViews()).pages.LaneRow({ lane: l, onSay: () => undefined, onTask: () => undefined })

  test('the meta line is drawn dim under the title, every part in order', async () => {
    const html = renderToHtml(await draw(lane({ meta: META })))
    expect(html).toContain('class="row-sub lane-meta"')
    const line = html.slice(html.indexOf('lane-meta'))
    expect(line.replace(/<[^>]+>/g, '')).toContain('try 2/3 · ⏱ 41m · ⌀ 7.3M (7.3×median) · worker 5.4M · checker 1.9M · ⌕ × 2  bug')
    // a lane without it has no second line
    expect(renderToHtml(await draw(lane()))).not.toContain('lane-meta')
    // T-1792: a merged lane's second line starts with when it merged, dim, as the Live tab's
    const merged = renderToHtml(await draw(lane({ meta: META, at: 4, doneMs: Date.now() - 1000 })))
    expect(merged).toContain('class="row-sub lane-meta dim"')
    expect(merged.replace(/<[^>]+>/g, '')).toContain('merged just now · try 2/3')
  })

  test('a queued lane shows its place "#2" at the right instead of its time', async () => {
    expect(renderToHtml(await draw(lane({ at: 2, place: 2, agent: false })))).toContain('<span class="row-end">#2</span>')
    expect(renderToHtml(await draw(lane({ at: 2, agent: false })))).toMatch(/<span class="row-end">[^#<]+<\/span>/)
  })
})

describe("T-1888: a running lane's stage track sits on its title row, under one header of core's stage names", () => {
  const nowMs = Date.now()
  const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
  const coreView = () =>
    panelView({ tasks: [t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] }), t('T-2', 'Busy two', 'doing', { attempts: 1, runs: [{ started: iso(3) }] })], mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const task = (status = 'doing') => ({ id: 'T-5', title: 'Fix it', status, word: 'working', kind: 'bug', role: 'general', attempts: 2, needsYou: false, sessions: [], actions: [{ id: 'pause', label: 'Pause' }, { id: 'drop', label: 'Drop' }] }) as unknown as PanelTask
  const lane = (x: Partial<PanelLane> = {}): PanelLane => ({ id: 'T-5', title: 'Fix it', kind: 'bug', stations: ['work', 'check', 'queue', 'tests', 'done'], at: 1, skipped: [], sinceMs: nowMs - 60_000, tryNo: 2, tries: 3, agent: true, meta: [{ text: 'try 2/3', tone: 'dim' }], ...x })
  const draw = async (l: PanelLane, status = 'doing') => {
    const v = coreView()
    return renderToHtml((await loadViews()).pages.LaneRow({ lane: l, task: task(status), stages: v.stages, columns: ['work', 'check', 'queue', 'tests', 'you', 'done'], onSay: () => undefined, onTask: () => undefined }))
  }
  const stops = (html: string) => [...html.matchAll(/class="track-stop is-([a-z]+)"/g)].map(m => m[1])

  test("the panel view carries core's one stage list, and the lanes' columns", () => {
    const v = coreView()
    expect(v.stages!.map(s => s.id)).toEqual(LANE_STAGES.map(s => s.id))
    expect(v.stages!.map(s => s.names)).toEqual(LANE_STAGES.map(s => STAGE_LABEL_SETS.slice(0, 3).map(set => set[s.id])))
    expect(v.stages!.find(s => s.id === 'check')).toMatchObject({ label: 'check', names: ['check✧', 'chk✧', 'c✧'], agent: true })
    expect(v.laneColumns).toEqual(['work', 'check', 'queue', 'tests', 'done'])
  })

  test('the Now pane: one header row with the names, each running lane its own block with its track on its title row', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const v = coreView()
    const html = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    expect(html.match(/class="lane-head"/g)?.length).toBe(1)
    const head = html.slice(html.indexOf('class="lane-head"'), html.indexOf('class="lane-head-end"'))
    // one row: spans only, the w0 names are core's, in the columns' order
    expect(head).not.toMatch(/<(li|ol|ul|div|p|br)\b/)
    expect([...head.matchAll(/<span class="stage-name w0">([^<]+)<\/span>/g)].map(m => m[1])).toEqual(['work✧', 'check✧', 'queue', 'tests', 'done'])
    expect(head).toContain('<span class="stage-name w2">w✧</span>')
    expect(html).not.toContain('checker</span>')
    // the header sits above the lanes; two running lanes are two lane blocks, each with the divider
    const lanes = [...html.matchAll(/<li class="lane lane-divided[^"]*">/g)]
    expect(lanes.length).toBe(2)
    expect(lanes[0]!.index!).toBeGreaterThan(html.indexOf('class="lane-head"'))
    for (const id of ['T-1', 'T-2']) {
      const start = html.indexOf(`<span class="task-ref">${id}</span>`)
      const row = html.slice(html.lastIndexOf('<div class="row-line">', start), html.indexOf('</button>', start))
      expect(row).toContain('class="title"')
      expect(row.indexOf('class="lane-track"')).toBeGreaterThan(row.indexOf('class="title"'))
      expect(row).not.toContain('stage-step')
    }
  })

  test('done, current and next stages carry their own classes; the pills, the meta line and the actions', async () => {
    const html = await draw(lane())
    const start = html.indexOf('<div class="row-line">')
    const row = html.slice(start, html.indexOf('</button>', start))
    expect(row).toContain('<span class="task-ref">T-5</span>')
    // one cell per header column: work done, check now, "you" not on this lane's path, the rest to come
    expect(stops(row)).toEqual(['passed', 'active', 'pending', 'pending', 'blank', 'pending'])
    expect(row).toMatch(/class="track-stop is-active" title="check: active" aria-label="check: active" aria-current="step"/)
    expect(row).toContain('class="track-line is-done"')
    expect(row).toContain('class="track-line is-todo"')
    expect(row).not.toContain('stage-name')
    expect(html.slice(html.indexOf('</button>', start))).not.toContain('track-stop')
    expect(html.indexOf('lane-meta')).toBeGreaterThan(html.indexOf('lane-track'))
    expect(html).toContain('aria-label="Pause T-5"')
    expect(html).toContain('aria-label="Stop and drop T-5"')
  })

  test('T-1935: a lane with its track has no stage and minutes at its right end, only in its title; the queue keeps "#2"', async () => {
    const html = await draw(lane({ at: 0 }))
    const start = html.indexOf('<div class="row-line">')
    const row = html.slice(start, html.indexOf('</button>', start))
    expect(row).toContain('class="lane-track"')
    expect(row).toContain('<span class="row-end"></span>')
    expect(row).not.toMatch(/class="row-end">[^<]/)
    expect(row).toMatch(/<button[^>]* title="T-5 Fix it · work 1m( \ds)? · try 2 of 3"/)
    const you = await draw(lane({ stations: ['work', 'check', 'queue', 'tests', 'you', 'done'], at: 4, agent: false }))
    expect(you).toContain('<span class="row-end"></span>')
    expect(you).toContain('title="T-5 Fix it · waits for you')
    expect(await draw(lane({ at: 2, place: 2, agent: false }))).toContain('<span class="row-end">#2</span>')
  })

  test('a lane waiting for you marks the stage it waits in as waiting', async () => {
    expect(stops(await draw(lane({ stations: ['work', 'check', 'queue', 'tests', 'you', 'done'], at: 4, agent: false })))).toEqual(['passed', 'passed', 'passed', 'passed', 'waiting', 'pending'])
    expect(stops(await draw(lane({ at: 0 }), 'waiting'))).toEqual(['waiting', 'pending', 'pending', 'pending', 'blank', 'pending'])
  })

  test('T-1942: an active lane starts with one play mark, never a stage icon; a merged lane keeps its check', async () => {
    const icons = (html: string) => {
      const start = html.indexOf('<div class="row-line">')
      return [...html.slice(start, html.indexOf('</button>', start)).matchAll(/codicon-([a-z-]+)/g)].map(m => m[1])
    }
    for (const l of [lane(), lane({ agent: false }), lane({ at: 2, agent: false }), lane({ at: 3, agent: false }), lane({ stations: ['work', 'check', 'queue', 'tests', 'you', 'done'], at: 4, agent: false })]) {
      const html = await draw(l)
      const found = icons(html)
      // T-2009: the mark is the filled "▶" glyph (as the agents strip above the prompt), no codicon at all
      expect(found).toEqual([])
      expect(html).toMatch(/<button[^>]*class="row"[^>]*><span class="lane-mark" aria-hidden="true">▶<\/span><span class="task-ref">T-5<\/span>/)
      for (const old of ['play', 'loading', 'clock', 'beaker', 'bell-dot', 'circle-large-outline']) expect(found).not.toContain(old)
    }
    expect(icons(await draw(lane({ at: 4, doneMs: Date.now() - 1000 })))).toEqual(['check'])
  })

  test('T-2009: the play mark is the strip\'s filled "▶"; the waiting tree\'s line hangs under the task id, its x summed from the mark\'s width and gap', async () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../extension/webview')
    // the strip above the prompt draws core's run mark "▶" as text: the lane uses that same glyph
    expect(await readFile(join(dir, 'agents-strip.tsx'), 'utf8')).toContain('<span className="agent-icon" aria-hidden="true">{a.icon')
    expect(await draw(lane())).toContain('<span class="lane-mark" aria-hidden="true">▶</span>')
    const css = await readFile(join(dir, 'now.css'), 'utf8')
    // the body of the rule whose whole selector is `sel` (not one of a list: the line before ends a rule or a comment)
    const body = (sel: string) => css.match(new RegExp(`(?<=^|\\}\\n|\\*/\\n)${sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
    // the row's padding, the mark's cell and the gap are the vars the id's x is summed from
    expect(body('.lane')).toContain('--id-x: calc(var(--lane-pad) + var(--mark-w) + var(--mark-gap));')
    expect(body('.lane > .row-line > .row')).toMatch(/padding-left: var\(--lane-pad\);[^]*gap: var\(--mark-gap\);/)
    expect(body('.lane-mark')).toContain('width: var(--mark-w);')
    expect(body('.lane-mark')).toContain('color: var(--run);')
    // the line's x comes from the id's x, never a fixed number under the mark
    expect(body('.lane.has-waiting')).toContain('--guide-x: calc(var(--id-x) + 3px);')
    expect(css).not.toMatch(/--guide-x: \d+px/)
    // the waiting rows' level-1 line, the lane's second lines and its stop box all line up with that x; 12px per level
    expect(body('.lane-waiting > li > .train')).toContain('padding-left: calc(var(--guide-x) - var(--guide-in));')
    expect(css).toMatch(/\.tree-guide::after \{[^}]*left: var\(--guide-in\);/)
    expect(body('.tree-guide')).toContain('width: 12px;')
    expect(body('.lane.has-waiting > .row-sub')).toContain('padding-left: var(--sub-x);')
    expect(body('.lane.has-waiting > .row-confirm')).toContain('margin-left: var(--sub-x);')
    expect(body('.lane.has-waiting > .row-confirm::after')).toContain('left: calc(var(--guide-x) - var(--sub-x) - 1px);')
    expect(css).toMatch(/\.lane\.has-waiting > \.row-sub::after \{[^}]*left: var\(--guide-x\);/)
  })

  test('T-1949: the current stop is a plain dot like the others, with no ring and no inner dot', async () => {
    const row = await draw(lane())
    expect(row).toMatch(/class="track-stop is-active"[^>]*><span class="track-line[^"]*"><\/span><span class="track-dot"><\/span>/)
    expect(row).not.toContain('track-dot-core')
    const waiting = await draw(lane({ stations: ['work', 'check', 'queue', 'tests', 'you', 'done'], at: 4, agent: false }))
    expect(waiting).toMatch(/class="track-stop is-waiting"[^>]*><span class="track-line[^"]*"><\/span><span class="track-dot"><\/span>/)
    expect(waiting).not.toContain('track-dot-core')
  })

  test("T-1971: the current stop is the same circle as the others and only its fill blinks; failed doesn't blink", async () => {
    const css = await readFile(join(root, 'src/hosts/vscode/extension/webview/timeline.css'), 'utf8')
    const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{([^@]*?)\}\s*\}/)![1]!
    const blinking = [...motion.matchAll(/\.track-stop\.is-([a-z]+) \.track-dot/g)].map(m => m[1])
    expect(blinking).toEqual(['active', 'waiting'])
    expect(motion).toMatch(/animation: trackBlink [^;]*infinite;/)
    // the blink empties the fill only: the coloured edge stays, so the circle keeps its place
    const frames = css.match(/@keyframes trackBlink \{([^]*?)\}\s*\}/)![1]!
    expect(frames).toContain('background-color: transparent;')
    expect(frames).not.toContain('opacity')
    expect(frames).not.toContain('border')
    // the running and waiting lanes' current stop gets the class the blink targets
    expect(stops(await draw(lane()))).toContain('active')
    expect(stops(await draw(lane({ stations: ['work', 'check', 'queue', 'tests', 'you', 'done'], at: 4, agent: false })))).toContain('waiting')
    // a failed stop (task page, no live lane) is drawn as is-failed, which the blink doesn't target
    const { TaskStageStepper } = await loadTimeline() as unknown as { TaskStageStepper: (p: { task: PanelTask }) => unknown }
    const failed = renderToHtml(TaskStageStepper({ task: { ...task('failed'), track: { stations: ['work', 'check', 'tests'], at: 2 } } as unknown as PanelTask }) as never)
    expect(failed).toContain('class="stage-step track-stop is-failed"')
    expect(blinking).not.toContain('failed')
  })

  test('the colours are theme colours, the current dot blinks only without reduced motion, the lanes have no divider', async () => {
    const css = await readFile(join(root, 'src/hosts/vscode/extension/webview/timeline.css'), 'utf8')
    for (const v of ['--vscode-testing-iconPassed', '--vscode-progressBar-background', '--vscode-editorWarning-foreground', '--vscode-disabledForeground']) expect(css).toContain(v)
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.track-stop\.is-active \.track-dot,\s*\.track-stop\.is-waiting \.track-dot \{\s*animation: trackBlink /)
    expect(css).toMatch(/@keyframes trackBlink \{[^}]*background-color: transparent;/)
    // outside that media block the dot is drawn steady and nothing animates
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*?\}\s*\}/g, '')
    expect(outside).not.toMatch(/track-[a-z-]+[^{}]*\{[^}]*animation/)
    // T-1949: no big ring: the current stage is a filled dot the size of a passed one (7px), in its colour
    expect(css).not.toContain('track-dot-core')
    expect(css).not.toMatch(/\.track-dot \{[^}]*(width|height): 11px/)
    expect(css).not.toMatch(/\.track-dot[^{]*\{[^}]*border-width: 2px/)
    expect(css).toMatch(/\.track-stop\.is-active \.track-dot,\s*\.track-stop\.is-waiting \.track-dot,\s*\.track-stop\.is-paused \.track-dot,\s*\.track-stop\.is-failed \.track-dot \{[^}]*width: 7px;[^}]*height: 7px;[^}]*background: var\(--track-now\);/)
    expect(css).toMatch(/\.track-stop\.is-waiting \.track-dot,\s*\.track-stop\.is-paused \.track-dot \{[^}]*background: var\(--track-wait\);/)
    expect(css).toMatch(/\.track-stop\.is-failed \.track-dot \{[^}]*background: var\(--vscode-testing-iconFailed/)
    expect(css).not.toContain('trackPulse')
    // T-1978: running lanes keep a little room but no line between them
    expect(css).toMatch(/\.lanes-running > \.lane-divided \{[^}]*padding: 3px 0 4px;/)
    expect(css).not.toMatch(/\.lane-divided[^{]*\{[^}]*border/)
    expect(css).toMatch(/\.lane-head \{[^}]*white-space: nowrap;/)
    expect(css).toMatch(/@container lanes \(max-width: [0-9]+px\) \{[^@]*\.lane-head \.stage-name\.w2 \{\s*display: inline;/)
  })

  test('T-1949: the track sits at the right end, with no old 100px end column, in line with the header, and a gap after the title', async () => {
    const css = await readFile(join(root, 'src/hosts/vscode/extension/webview/timeline.css'), 'utf8')
    const now = await readFile(join(root, 'src/hosts/vscode/extension/webview/now.css'), 'utf8')
    const px = (s: string) => Number(s.replace('px', ''))
    const ends = [...css.matchAll(/--lane-end: ([0-9]+px)/g)].map(m => px(m[1]!))
    expect(ends.length).toBe(2)
    expect(css).not.toContain('--lane-end: 100px')
    // no place shown: no end column; a "#NN" place: a small one, set on the header and the lanes alike
    expect(ends[0]).toBe(0)
    expect(32 - ends[1]!).toBeGreaterThanOrEqual(0)
    expect(css).toMatch(/\.lanes-board:has\(\.lane-track ~ \.row-end:not\(:empty\)\) :is\(\.lane-head, \.lanes-running\) \{\s*(\/\*[^*]*\*\/\s*)?--lane-end: [0-9]+px;/)
    // the header's end is the row's end column + the row's right padding + the actions, and both use the same gap
    expect(css).toMatch(/\.lane-head-end \{[^}]*width: calc\(var\(--lane-end\) \+ 4px \+ var\(--lane-actions\)\);/)
    expect(css).toMatch(/\.lanes-running \.lane-track ~ \.row-end \{[^}]*width: var\(--lane-end\);/)
    expect(css).toMatch(/\.lanes-running \.row-actions \{[^}]*width: var\(--lane-actions\);/)
    expect(css).toMatch(/\.lanes-running \.row-line > \.row \{[^}]*padding-right: 4px;/)
    expect(css).toMatch(/\.lane-head \{[^}]*gap: 6px;/)
    expect(now).toMatch(/\.row \{[^}]*gap: 6px;/)
    // the title takes the rest and is cut with …, at least 8px short of the track
    expect(now).toMatch(/\.row \.title \{[^}]*flex: 1;[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/)
    const margin = css.match(/\.lanes-running \.row > \.title:has\(~ \.lane-track\) \{[^}]*margin-right: ([0-9]+)px;/)
    expect(margin === null).toBe(false)
    expect(px(margin![1]!) + 6).toBeGreaterThanOrEqual(8)
    // the narrowest pane: the track on its own line, right-aligned, still ending over the header's end
    expect(css).toMatch(/@container lanes \(max-width: 380px\) \{[^@]*\.lane-track \{[^}]*flex-basis: 100%;[^}]*justify-content: flex-end;[^}]*padding-right: calc\(6px \+ var\(--lane-end\)\);/)
  })

  test("T-2124: a running lane's title and track are separate parts of its row, which a narrow pane stacks", async () => {
    const html = await draw(lane())
    const start = html.indexOf('<div class="row-line">')
    const row = html.slice(start, html.indexOf('</button>', start))
    // the title and the track are sibling parts of the row button: the narrow rule wraps the row and moves the track down
    const title = row.indexOf('<span class="title">Fix it</span>')
    const track = row.indexOf('<span class="lane-track"')
    expect(title > 0 && track === title + '<span class="title">Fix it</span>'.length).toBe(true)
    // a merged lane draws no track, so its row is never wrapped
    expect(await draw(lane({ doneMs: nowMs }))).not.toContain('lane-track')
    const now = await readFile(join(root, 'src/hosts/vscode/extension/webview/now.css'), 'utf8')
    const head = '@container lanes (max-width: 600px) {'
    const at = now.indexOf(head)
    expect(at >= 0).toBe(true)
    const narrow = now.slice(at + head.length)
    expect(narrow).toMatch(/^[^@]*\.lanes-running \.row-line > \.row:has\(> \.lane-track\) \{[^}]*flex-wrap: wrap;/)
    expect(narrow).toMatch(/^[^@]*\.lanes-running \.row-line > \.row > \.lane-track \{[^}]*order: 1;[^}]*flex-basis: 100%;[^}]*justify-content: flex-end;[^}]*padding-right: calc\(6px \+ var\(--lane-end\)\);/)
  })
})

describe("T-1803, T-1892: the Scouts page as Claude Code's: aligned columns per scout, and a scout's runs", () => {
  type ScoutsExports = { Scouts: (props: { scouts: PanelView['scouts']; board: never; onSay: (t: string, bad?: boolean) => void; onTask: (id: string) => void }) => Renderable }
  const nowMs = Date.UTC(2026, 11, 18, 12, 0)
  const iso = (agoMin: number) => new Date(nowMs - agoMin * 60_000).toISOString()
  const raw = [
    { name: 'missing-tests', every_minutes: 1440, last_run: iso(60), running: false, last_report: '## Findings\n1. **No test** for `parseArgs` in src/cli.ts\n2. Another', next_run: new Date(nowMs + 3 * 3600_000).toISOString(), prompt: 'Look for code without tests.' },
    { name: 'deps', every_minutes: 60, last_run: iso(30), running: false, last_report: 'nothing', paused: true },
    { name: 'fresh', every_minutes: 0, last_run: null, running: false },
  ]
  const runs: ScoutRuns = {
    'missing-tests': [
      { run: { started: iso(62), ended: iso(60), outcome: 'found', findings: 2, report: '.symcc/reports/scouts/missing-tests-1.md' }, tasks: ['T-7', 'T-9'] },
      { run: { started: iso(1500), ended: iso(1490), outcome: 'error', findings: 0, why: 'HTTP 529' }, tasks: [] },
    ],
  }
  const view = (scoutRuns?: ScoutRuns) => panelView({ tasks: [], on_here: true, scouts: raw } as unknown as PaneView, { project: 'p', dir: '.symcc', nowMs, ...(scoutRuns ? { scoutRuns } : {}) })
  const load = async () => {
    await loadChat()
    return (await import(resolve(root, 'src/hosts/vscode/extension/webview/scouts-page.tsx'))) as ScoutsExports
  }
  /** The page drawn with `open` the scout whose page is open (null = the list); Scouts' hooks are now, running, open. */
  const draw = async (scouts: PanelView['scouts'], open: string | null) => {
    const { Scouts } = await load()
    hookSlots = [nowMs, null, open]
    hookIndex = 0
    try {
      return renderToHtml(Scouts({ scouts, board: scoutBoard, onSay: () => undefined, onTask: () => undefined }))
    } finally {
      hookSlots = null
    }
  }
  const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  test("the panel data has each scout's list facts and its runs, newest first", () => {
    // T-1891: the Scouts list's order: active ones by name, then the paused one
    const [fresh, tests, deps] = view(runs).scouts
    expect([fresh, tests, deps].map(s => s!.name)).toEqual(['fresh', 'missing-tests', 'deps'])
    expect([tests!.last, tests!.lastTone]).toEqual(['last: found 2', 'warning'])
    expect(deps!.last).toBe('last: nothing')
    expect(fresh!.last).toBe('never ran')
    // T-1892: each row's cells are core's Scouts-list words (scoutListRows, the helper Claude Code's list uses)
    const core = scoutListRows(sortScouts(raw as never), nowMs, Number.MAX_SAFE_INTEGER, 0)
    expect([fresh, tests, deps].map(s => s!.row)).toEqual(core.map((r, i) => ({ mark: r.icon, every: r.every.trim(), state: r.state.trim(), ...(i === 1 ? { found: '2 findings' } : {}) })))
    expect([fresh, tests, deps].map(s => [s!.row!.mark, s!.row!.every, s!.row!.state])).toEqual([['◎', 'on demand', ''], ['◎', 'every day', 'next in 3h 00m'], ['○', 'every hour', 'paused']])
    expect(tests!.prompt).toBe('Look for code without tests.')
    expect(tests!.runs!.map(r => [r.outcome, r.tone, r.findings, r.tasks, r.report ?? ''])).toEqual([
      ['found', 'warning', 2, ['T-7', 'T-9'], '.symcc/reports/scouts/missing-tests-1.md'],
      ['API error', 'error', 0, [], ''],
    ])
    expect(deps!.runs).toBeUndefined()
  })

  test('T-1892: the list is a grid, one row per scout in columns: mark, name, how often, next run or paused, a findings count; paused rows dimmed, last', async () => {
    const scouts = view(runs).scouts
    const html = await draw(scouts, null)
    expect(html).toContain('<ul class="scout-rows">')
    const rows = html.match(/<li class="scout-row[^"]*"[\s\S]*?<\/li>/g) ?? []
    expect(rows.length).toBe(3)
    expect(html).not.toContain('cards-list')
    const cells = (row: string, cls: string) => new RegExp(`<(?:span|button)[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)</(?:span|button)>`).exec(row)?.[1] ?? null
    // drawn as given (the panel view's order, T-1891), each cell the panel view's text from core
    rows.forEach((row, i) => {
      const r = scouts[i]!.row!
      expect([cells(row, 'scout-mark'), cells(row, 'scout-name')?.trim(), cells(row, 'scout-every'), cells(row, 'scout-state')]).toEqual([r.mark, scouts[i]!.name, r.every, r.state])
    })
    expect(rows.map(plain)).toEqual(['◎ fresh on demand', '◎ missing-tests every day next in 3h 00m 2 findings', '○ deps every hour paused'])
    // only the paused one is dimmed, and it comes after the active ones
    expect(rows.map(r => /class="scout-row[^"]*\bpaused\b/.test(r))).toEqual([false, false, true])
    // no last-report text, no "last:" and no runs on the list
    for (const row of rows) {
      expect(row).not.toContain('No test')
      expect(row).not.toContain('last:')
      expect(row).not.toContain('never ran')
    }
    expect(html).not.toContain('scout-run')
  })

  test('T-1892: the list CSS lines the columns up with a grid, and under 520px folds each row to two aligned lines', async () => {
    const css = (await webviewCss('scouts.css')).replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = (sel: string, from = css) => new RegExp(`(?:^|\\n|\\})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(from)?.[1] ?? ''
    expect(rule('.scout-rows')).toContain('display: grid')
    expect(rule('.scout-row')).toContain('grid-template-columns: subgrid')
    expect(rule('.scout-name')).toContain('white-space: nowrap')
    expect(rule('.scout-row.paused,\n.scout-row.paused .scout-name,\n.scout-row.paused .scout-state')).toContain('color: var(--dim)')
    const at = css.indexOf('@media (max-width: 520px) {')
    expect(at).toBeGreaterThan(-1)
    const narrow = css.slice(at, css.indexOf('\n}\n', at))
    expect(rule('.scout-row', narrow)).toContain('grid-row: span 2')
    expect(rule('.scout-row', narrow)).toContain('grid-template-rows: subgrid')
    // line 1: mark, name, state; line 2: how often under the name, the count under the state
    expect([rule('.scout-mark', narrow), rule('.scout-name', narrow), rule('.scout-state', narrow), rule('.scout-every', narrow), rule('.scout-found', narrow)].map(r => r.trim())).toEqual(['grid-area: 1 / 1;', 'grid-area: 1 / 2;', 'grid-area: 1 / 3;', 'grid-area: 2 / 2;', 'grid-area: 2 / 3;'])
  })

  test("a scout's page draws its runs: when, outcome, findings, the tasks made from it and its report file", async () => {
    const html = await draw(view(runs).scouts, 'missing-tests')
    expect(html).toContain('data-action="scouts-back"')
    // T-2119: the session page's Back: the shared class, the arrow-left icon and where it goes
    expect(html).toMatch(/<button type="button" class="back-btn" data-action="scouts-back" title="Back to Scouts"><span class="codicon codicon-arrow-left" aria-hidden="true"><\/span><span>Scouts<\/span><\/button>/)
    expect(html).toContain('Look for code without tests.')
    const items = html.match(/<li class="scout-run"[\s\S]*?<\/li>/g) ?? []
    expect(items.length).toBe(2)
    expect(plain(items[0]!)).toBe('1h ago found 2 findings T-7 T-9 Report')
    expect(items[0]!).toContain('title="Open .symcc/reports/scouts/missing-tests-1.md"')
    expect(items[0]!).toContain('class="tone-warning"')
    expect(plain(items[1]!)).toContain('API error 0 findings no tasks')
    expect(plain(items[1]!)).toContain('HTTP 529')
    expect(items[1]!).not.toContain('Report')
    // its newest run found something, so no problem line; one whose newest run hit an API error says so
    expect(plain(html)).not.toContain('Its last run')
    const failed = view({ 'missing-tests': [...runs['missing-tests']!].reverse() }).scouts
    expect(plain(await draw(failed, 'missing-tests'))).toContain('Its last run ended on an API error, so nothing was reported.')
    // a scout without runs says so
    expect(await draw(view(runs).scouts, 'deps')).toContain('(no runs yet)')
  })

  test("T-1890, T-2167: a scout's page shows its instructions open in its settings' Instructions row (the box to edit them), not in a fold, before Runs", async () => {
    const html = await draw(view(runs).scouts, 'missing-tests')
    const head = '<dt>Instructions</dt>'
    expect(html).toContain(head)
    const at = html.indexOf(head)
    const text = html.indexOf('Look for code without tests.')
    expect(text).toBeGreaterThan(at)
    expect(html.slice(at, text)).toContain('aria-label="missing-tests\'s instructions"')
    expect(html.indexOf('<h4 class="scout-runs-head">Runs</h4>')).toBeGreaterThan(text)
    // no fold opens before the instructions (Last report keeps its own fold, after Runs)
    expect(html.slice(0, text)).not.toContain('<details')
    expect(html).toContain('Last report')
  })

  test('T-2014: each scout shows where it comes from (built-in, replaced, added) on the list and its page; Reset to built-in only on a replaced one', async () => {
    const sourced = [
      { name: 'org-mem-review', every_minutes: 1440, last_run: null, running: false, source: 'built-in' },
      { name: 'org-reflection', every_minutes: 60, last_run: null, running: false, source: 'replaced' },
      { name: 'gaps', every_minutes: 0, last_run: null, running: false, source: 'added' },
    ]
    const v = panelView({ tasks: [], on_here: true, scouts: sourced } as unknown as PaneView, { project: 'p', dir: '.symcc', nowMs })
    const by = (n: string) => v.scouts.find(s => s.name === n)!
    // core's words and colors (scoutSourceText, scoutSourceTone); Reset from core's scoutButtons
    expect(['org-mem-review', 'org-reflection', 'gaps'].map(n => [by(n).source, by(n).sourceTone, !!by(n).canReset])).toEqual([['built-in', 'inactive', false], ['replaced', 'suggestion', true], ['added', 'success', false]])
    // a built-in one has no file in the project (an edit writes it); the others do
    expect([by('org-mem-review').file, by('org-reflection').file, by('gaps').file]).toEqual([undefined, '.symcc/scouts/org-reflection.md', '.symcc/scouts/gaps.md'])
    const rows = (await draw(v.scouts, null)).match(/<li class="scout-row[^"]*"[\s\S]*?<\/li>/g) ?? []
    expect(rows.map(plain)).toEqual(['◎ gaps added · on demand', '◎ org-mem-review built-in · every day', '◎ org-reflection replaced · every hour'])
    const replaced = await draw(v.scouts, 'org-reflection')
    expect(replaced).toContain('Reset to built-in')
    expect(plain(replaced)).toContain('replaced')
    const builtIn = await draw(v.scouts, 'org-mem-review')
    expect(builtIn).not.toContain('Reset to built-in')
    expect(plain(builtIn)).toContain('built-in')
  })
})

describe('T-1845: an investigation\'s report files on the board', () => {
  const at = '2026-11-19T12:00:00.000Z'
  const runs = [1, 2].map(n => ({ started: at, ended: at, report: `.symcc/reports/T-7-try-${n}.md` }))
  const base = { title: 'x', details: '', files: [], note: '', priority: 1, after: [], timeline: [], branch: null, created_at: at, updated_at: at, attempts: 2, runs }
  const files = ['.symcc/reports/T-7-try-1.md', '.symcc/reports/T-7-try-2.md']

  test('panelView gives an answered investigation every try\'s report file, and a change task none', () => {
    const tasks = [{ ...base, id: 'T-7', status: 'review', kind: 'investigation', answer: 'Use postgres.' }, { ...base, id: 'T-8', status: 'done' }]
    const v = panelView({ tasks, mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.parse(at) })
    const all = v.tasks
    expect(all.find(t => t.id === 'T-7')?.reports).toEqual([{ try: 1, file: files[0]! }, { try: 2, file: files[1]! }])
    expect(all.find(t => t.id === 'T-8')?.reports).toBeUndefined()
  })

  test('T-1976: each report file has View, "Open formatted" (the report verb for that task and try) and, in an editor, "Open source"; the web board opens the formatted page in a new tab', async () => {
    await loadChat()
    const { ReportFiles, ReportFile, reportPageHref } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/board-page.tsx'))) as typeof import('../extension/webview/board-page')
    const reports = [{ try: 1, file: files[0]! }, { try: 2, file: files[1]! }]
    const tree = ReportFiles({ task: 'T-7', reports, onTask: () => undefined, web: false }) as unknown as Renderable
    const html = renderToHtml(tree)
    expect(html.match(/>View</g)?.length).toBe(2)
    expect(html.match(/>Open formatted</g)?.length).toBe(2)
    expect(html.match(/>Open source</g)?.length).toBe(2)
    tellCalls.length = 0
    for (const f of files) (findVNode(tree, v => v.type === 'button' && v.props.title === `Open ${f}`)!.props.onClick as () => void)()
    expect(tellCalls).toEqual(files.map(path => ({ type: 'open-file', path })))
    const opened: unknown[][] = []
    const hadWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { value: { open: (...a: unknown[]) => opened.push(a) }, configurable: true, writable: true })
    // View asks for the text and shows it under the link, read-only; Open formatted runs `/symcc-task T-7 report N`
    const page = (n: number) => `/tmp/p/.symcc/reports/T-7-try-${n}.html`
    askReply = m =>
      m.type === 'read-file' && m.path === files[1]
        ? '# The answer\n\nUse postgres.'
        : m.type === 'command' && m.args === 'T-7 report 2'
          ? `${page(2)}\nT-7's report of try 2 as a formatted page. (opened in your browser)`
          : m.type === 'command'
            ? 'T-7 has no report yet.'
            : Promise.reject(new Error(`Could not read ${String(m.path)}.`))
    try {
      const webHtml = renderToHtml(ReportFiles({ task: 'T-7', reports, onTask: () => undefined, web: true }) as unknown as Renderable)
      expect(webHtml).not.toContain('Open source')
      expect(webHtml.match(/>View</g)?.length).toBe(2)
      expect(webHtml.match(/>Open formatted</g)?.length).toBe(2)
      const draw = (slots: unknown[], file: string, web: boolean, n = 2) => {
        hookSlots = slots
        hookIndex = 0
        try {
          return ReportFile({ task: 'T-7', report: { try: n, file }, onTask: () => undefined, web }) as unknown as Renderable
        } finally {
          hookSlots = null
        }
      }
      for (const web of [false, true])
        for (const [file, want] of [[files[1]!, 'Use postgres.'], ['.symcc/reports/gone.md', 'Could not read .symcc/reports/gone.md.']] as const) {
          const slots: unknown[] = []
          askCalls.length = 0
          ;(findVNode(draw(slots, file, web), v => v.type === 'button' && v.props.children === 'View')!.props.onClick as () => Promise<void>)()
          await new Promise(r => setTimeout(r, 0))
          expect(askCalls).toEqual([{ type: 'read-file', path: file }])
          expect(renderToHtml(draw(slots, file, web))).toContain(want)
        }
      for (const web of [false, true]) {
        const slots: unknown[] = []
        askCalls.length = 0
        opened.length = 0
        ;(findVNode(draw(slots, files[1]!, web), v => v.type === 'button' && v.props.children === 'Open formatted')!.props.onClick as () => Promise<void>)()
        await new Promise(r => setTimeout(r, 0))
        expect(askCalls).toEqual([{ type: 'command', name: 'symcc-task', args: 'T-7 report 2' }])
        const after = renderToHtml(draw(slots, files[1]!, web))
        expect(after).toContain('as a formatted page')
        // an editor's engine opened it in the browser; for a web tab the engine only writes it (T-1999: the tab may be on
        // another device, and opening it here too would open it twice), so the page opens it in a tab of its own
        expect(opened).toEqual(web ? [[reportPageHref(page(2)), '_blank', 'noopener']] : [])
        expect(after.includes('Open the formatted page')).toBe(web)
      }
      // a try with no report: the reply is said, no tab opens
      const slots: unknown[] = []
      askCalls.length = 0
      opened.length = 0
      ;(findVNode(draw(slots, files[0]!, true, 1), v => v.type === 'button' && v.props.children === 'Open formatted')!.props.onClick as () => Promise<void>)()
      await new Promise(r => setTimeout(r, 0))
      expect(askCalls).toEqual([{ type: 'command', name: 'symcc-task', args: 'T-7 report 1' }])
      expect(renderToHtml(draw(slots, files[0]!, true, 1))).toContain('T-7 has no report yet.')
      expect(opened).toEqual([])
    } finally {
      askReply = () => undefined
      if (hadWindow) Object.defineProperty(globalThis, 'window', hadWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })
})

describe("T-1953: a done task's Changes open in the editor's own diff", () => {
  const task = sampleTask('T-7', 'done', 'done')
  const seg = (text: string, color: string) => ({ text, color })
  const changes = {
    title: 'Changes (3 files, merged e0b0271)',
    rows: [
      { file: 'a.txt', segs: [seg('a.txt    ', 'muted'), seg('+2', 'success'), seg(' ', 'muted'), seg('-1', 'error')] },
      { file: 'add.txt', segs: [seg('add.txt  ', 'muted'), seg('+1', 'success'), seg(' ', 'muted'), seg('-0', 'error')] },
      { file: 'del.txt', segs: [seg('del.txt  ', 'muted'), seg('+0', 'success'), seg(' ', 'muted'), seg('-2', 'error')] },
    ],
    hint: 'Click a file to see its diff · All files',
  }

  test('each file is a button that asks for its diff-ref, All files asks for all of them; the web board too (T-2076)', async () => {
    await loadChat()
    const { MergedChanges } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/board-page.tsx'))) as typeof import('../extension/webview/board-page')
    const tree = MergedChanges({ task, changes }) as unknown as Renderable
    const html = renderToHtml(tree)
    expect(html).toContain('<span class="dseg-success">+2</span>')
    expect(html).toContain('<span class="dseg-error">-1</span>')
    expect(html).toContain('Click a file to see its diff · All files')
    askCalls.length = 0
    for (const f of ['a.txt', 'add.txt', 'del.txt']) (findVNode(tree, v => v.type === 'button' && v.props['data-file'] === f)!.props.onClick as () => void)()
    ;(findVNode(tree, v => v.props.children === 'All files')!.props.onClick as () => void)()
    expect(askCalls).toEqual([
      { type: 'diff-ref', task: 'T-7', file: 'a.txt' },
      { type: 'diff-ref', task: 'T-7', file: 'add.txt' },
      { type: 'diff-ref', task: 'T-7', file: 'del.txt' },
      { type: 'diff-ref', task: 'T-7' },
    ])
  })

  test('a task whose commits are gone shows only the dim note', async () => {
    await loadChat()
    const { MergedChanges } = (await import(resolve(root, 'src/hosts/vscode/extension/webview/board-page.tsx'))) as typeof import('../extension/webview/board-page')
    const html = renderToHtml(MergedChanges({ task, changes: { title: 'Changes', rows: [], hint: '', note: 'its commits are no longer in this repo', gone: true } }) as unknown as Renderable)
    expect(html).toBe('<p class="dim merged-gone">its commits are no longer in this repo</p>')
  })
})

describe('T-1885: every task id in the panel has the one id look (.task-ref), its title never does', () => {
  /** The ids drawn in the id look: an element whose class is task-ref and whose own text is the id. */
  const styledIds = (html: string) => [...html.matchAll(/<(?:span|button)[^>]*class="task-ref"[^>]*>(T-\d+)<\/(?:span|button)>/g)].map(m => m[1])
  /** Each T-n in the text, outside the tags. */
  const allIds = (html: string) => [...html.replace(/<[^>]+>/g, ' ').matchAll(/\bT-\d+\b/g)].map(m => m[0])
  const titleStyled = (html: string, title: string) => new RegExp(`class="task-ref"[^>]*>[^<]*${title}`).test(html)
  const mkTask = (id: string, title: string, status: PanelTask['status']): PanelTask => ({ id, title, status, word: status, kind: 'bug', role: 'general', attempts: 1, needsYou: false, actions: [], sessions: [] })

  test('Now lanes and their waiting trains, a chat T-5, a Tasks row, a Branches row and a Today row', async () => {
    await loadChat()
    const { WorkViews } = await import('../extension/webview/now')
    const { BranchesView } = await import('../extension/webview/now-branches')
    const { TodayView } = await import('../extension/webview/now-today')
    const { Markdown, Linked } = await import('../extension/webview/parts')
    const { pages } = await loadViews()

    // Now: the running lane "T-1" and its waiting train "└─◇ T-2"
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, title: string, status: string, more: Record<string, unknown> = {}) => ({ id, title, status, created_at: iso(60), updated_at: iso(60), files: ['src/'], timeline: [], ...more })
    const v = panelView({ tasks: [t('T-1', 'Busy one', 'doing', { attempts: 1, runs: [{ started: iso(5) }] }), t('T-2', 'First waiter', 'todo', { after: ['T-1'] })], mode: 'auto', max_parallel: 3, checker: true } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const now = renderToHtml(WorkViews({ view: v, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    const running = now.slice(now.indexOf('<section data-heading="Running"'), now.indexOf('</section>', now.indexOf('<section data-heading="Running"')))
    expect(running.replace(/<[^>]+>/g, '')).toContain('◇T-2First waiter')
    expect(styledIds(running).sort()).toEqual(['T-1', 'T-2'])
    for (const title of ['Busy one', 'First waiter']) expect(titleStyled(running, title)).toBe(false)

    // chat: "T-5" in a message is a link in the id look, as a link and as plain text
    const md = Markdown({ text: 'see T-5', onTask: () => undefined }) as unknown as VNode
    const a = ((md.props.children as VNode).props.components as { a: (p: { href?: string; children?: unknown }) => VNode }).a({ href: '#task:T-5', children: 'T-5' })
    expect(styledIds(renderToHtml(a))).toEqual(['T-5'])
    const chat = renderToHtml(Linked({ text: 'Merged T-5 after review.', onTask: () => undefined }) as unknown as Renderable)
    expect(styledIds(chat)).toEqual(['T-5'])
    expect(chat).toContain('</button> after review.')

    // Tasks tab: a row's id in the look, its title and type label not
    const board = { ...v, tasks: [mkTask('T-9', 'Fix login', 'todo')], needs: [], lanes: [], next: [], doneToday: [], doneDays: [] } as unknown as PanelView
    hookSlots = ['']
    hookIndex = 0
    let rows: string
    try {
      rows = renderToHtml(pages.Board({ view: board, steps: {}, focus: null, onSay: () => undefined, onTask: () => undefined }))
    } finally {
      hookSlots = null
    }
    const at = rows.search(/<li [^>]*class="task /)
    const row = rows.slice(at, rows.indexOf('</li>', at))
    expect(styledIds(row)).toEqual(['T-9'])
    expect(titleStyled(row, 'Fix login')).toBe(false)
    expect(titleStyled(row, 'bug')).toBe(false)

    // Branches: the task row's id, and a commit line or branch name naming a T-n
    const branches = renderToHtml(
      BranchesView({
        blocks: [{ name: 'main', commits: 3, right: 'abc1234 · T-6 merged · 1 h ago', rows: [{ id: 'T-7', kind: 'branch', segs: [{ text: 'T-7', tone: 'id' }, { text: ' ● running · symcc/demo/T-7 · Tidy imports', tone: 'text' }] }] }] as PanelView['branches'],
        onTask: () => undefined,
      }),
    )
    expect(styledIds(branches).sort()).toEqual(allIds(branches).sort())
    expect(styledIds(branches).sort()).toEqual(['T-6', 'T-7', 'T-7'])
    expect(titleStyled(branches, 'Tidy imports')).toBe(false)

    // Today: a row naming a task
    hookSlots = []
    hookIndex = 0
    let today: string
    try {
      today = renderToHtml(TodayView({ today: [{ range: 'today', label: 'today', name: 'Today', rows: [{ key: 'top', label: 'Biggest', segs: [{ text: 'T-8 Big change', tone: 'text' }] }] }] as PanelView['today'] }))
    } finally {
      hookSlots = null
    }
    expect(styledIds(today)).toEqual(['T-8'])
    expect(titleStyled(today, 'Big change')).toBe(false)

    // every id drawn on Now is in the look: none left in plain text
    expect(styledIds(running).sort()).toEqual(allIds(running).sort())
  })

  test('one CSS rule gives .task-ref its bold accent; a dim row does not take it away', async () => {
    const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/styles.css'), 'utf8')
    const rule = /\.task-ref,\s*\.task-ref code,\s*\.row \.task-ref,\s*\.dim \.task-ref \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toContain('color: var(--task-id)')
    expect(rule).toContain('font-weight: 700')
    expect(css).toMatch(/--task-id: var\(--tone-claude\)/)
    expect(css).toMatch(/--tone-claude: color-mix\(in srgb, var\(--vscode-charts-orange/)
  })
})

describe("T-1896, T-2010: the strip just above the prompt box shows core's band rows, as Claude Code's band", () => {
  const row = (id: string, kind: PanelBandRow['kind'], x: Partial<PanelBandRow> = {}): PanelBandRow => ({ id, title: `Title of ${id}`, kind, icon: kind === 'run' ? '▶' : kind === 'next' ? '○' : '?', state: kind === 'next' ? 'next up' : kind === 'you' ? 'waiting' : '', tail: '', ...x })
  const scout = (name: string, running: boolean) => ({ name, every: 'daily', running, paused: false, lastRunMs: Date.now() - 30_000 })
  const props = (band: PanelBandRow[], scouts: ReturnType<typeof scout>[], onTask: (id: string) => void = () => undefined, onScout?: (name: string) => void) => ({
    chat: [] as ChatItem[],
    news: [] as PanelNews[],
    lanes: [] as PanelLane[],
    band,
    lead: [] as PanelStep[],
    busy: false,
    ready: true,
    settings: { mode: 'agent' as const },
    models: [] as ModelInfo[],
    slash: [] as SlashItem[],
    agents: { list: [], current: 'cursor' },
    onSay: () => undefined,
    onTask,
    scouts,
    ...(onScout ? { onScout } : {}),
  })
  const draw = async (p: ReturnType<typeof props>) => {
    const { LeadChat } = await loadChat()
    const tree = (LeadChat as unknown as (p: unknown) => Renderable)(p)
    return { tree, html: renderToHtml(tree) }
  }
  const stripOf = (html: string) => html.slice(html.indexOf('agents-strip'), html.indexOf('</ul>', html.indexOf('agents-strip')))

  test('each band row draws its icon, id, ticking time, state, title and tail; a running scout follows; rows open their task or scout', async () => {
    const opened: string[] = []
    const scouted: string[] = []
    const { tree, html } = await draw(
      props([row('T-7', 'run', { sinceMs: Date.now() - 63_000, state: '↺2', tail: 'fixing tests' }), row('T-8', 'run', { icon: '⌕' }), row('T-9', 'you', { tail: 'Which way?' })], [scout('gaps-bot', true), scout('idle-bot', false)], id => opened.push(id), n => scouted.push(n)),
    )
    expect(html).toContain('aria-label="Active tasks"')
    const strip = stripOf(html)
    expect(strip).toMatch(/data-agent="run" data-task="T-7".*class="agent-icon"[^>]*>▶<.*class="task-ref">T-7<.*class="agent-stage">1m \d+s ↺2<.*Title of T-7.*class="agent-tail dim">fixing tests</s)
    expect(strip).toMatch(/data-agent="run" data-task="T-8".*>⌕<.*class="task-ref">T-8</s)
    expect(strip).toMatch(/class="agent-row agent-you" data-agent="you" data-task="T-9".*class="agent-stage">waiting<.*Which way\?/s)
    expect(strip).toMatch(/data-agent="scout" data-scout="gaps-bot".*gaps-bot/s)
    expect(strip).not.toContain('idle-bot')
    // between the stream and the composer: before the prompt's input
    expect(html.indexOf('agents-strip')).toBeGreaterThan(html.indexOf('class="stream"'))
    expect(html.indexOf('<textarea')).toBeGreaterThan(html.indexOf('agents-strip'))
    const btn = findVNode(tree, v => v.type === 'button' && v.props.className === 'agent-btn' && String(v.props.title).startsWith('T-9'))!
    ;(btn.props.onClick as () => void)()
    const scoutRow = findVNode(tree, v => v.type === 'button' && v.props.className === 'agent-btn' && String(v.props.title).includes('gaps-bot'))!
    ;(scoutRow.props.onClick as () => void)()
    expect(opened).toEqual(['T-9'])
    expect(scouted).toEqual(['gaps-bot'])
  })

  test('T-2010, T-2025: a worker running, a task in the merge queue, one next up and one waiting for you: the strip draws bandItems\' rows in order, less the next one', async () => {
    const nowMs = Date.now()
    const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
    const t = (id: string, status: string, more: Record<string, unknown> = {}) => ({ id, title: `Title of ${id}`, status, created_at: iso(60), updated_at: iso(60), files: [`src/${id}/`], timeline: [], attempts: 1, priority: 0, after: [], ...more })
    const pane = {
      tasks: [
        t('T-1', 'doing', { runs: [{ started: iso(5) }] }),
        t('T-2', 'doing', { attempts: 2, runs: [{ started: iso(40), ended: iso(30) }, { started: iso(20), ended: iso(10) }], live: { checking: { step: 'queue', at: iso(0), place: 2 } } }),
        t('T-3', 'todo'),
        t('T-4', 'waiting', { note: 'Which way?' }),
      ],
      mode: 'auto', max_parallel: 4, checker: true,
    }
    const view = panelView(pane as never, { project: 'p', dir: '/tmp/p', nowMs })
    const core = bandItems(pane as never, nowMs)
    const order = core.map(x => `${x.kind} ${x.id}`)
    expect([...order].sort()).toEqual(['next T-3', 'run T-1', 'run T-2', 'you T-4'])
    expect(order.slice(2)).toEqual(['next T-3', 'you T-4'])
    expect((view.band ?? []).map(x => ({ id: x.id, kind: x.kind, icon: x.icon }))).toEqual(core.map(x => ({ id: x.id, kind: x.kind, icon: x.icon })))
    const strip = stripOf((await draw(props(view.band ?? [], []))).html)
    expect([...strip.matchAll(/data-agent="(\w+)" data-task="(T-\d)"/g)].map(m => `${m[1]} ${m[2]}`)).toEqual(order.filter(o => !o.startsWith('next')))
    expect(strip).not.toContain('data-task="T-3"')
    expect(strip).not.toContain('next up')
    expect(strip).toMatch(/data-task="T-4".*class="agent-stage">waiting</s)
  })

  test('T-2025: run + next + you rows draw no next row; a band of only a next row draws no strip', async () => {
    const { html } = await draw(props([row('T-1', 'run'), row('T-2', 'next', { state: 'next up' }), row('T-3', 'you')], []))
    const strip = stripOf(html)
    expect([...strip.matchAll(/data-agent="(\w+)" data-task="(T-\d)"/g)].map(m => `${m[1]} ${m[2]}`)).toEqual(['run T-1', 'you T-3'])
    expect(html).not.toContain('data-agent="next"')
    const only = (await draw(props([row('T-2', 'next', { state: 'next up' })], [scout('idle-bot', false)]))).html
    expect(only).not.toContain('agents-strip')
    expect(only).not.toContain('agent-row')
    const withScout = (await draw(props([row('T-2', 'next')], [scout('a-bot', true)]))).html
    expect(withScout).toContain('data-scout="a-bot"')
    expect(withScout).not.toContain('data-agent="next"')
  })

  test('no cap: every row shows, with no "+N more"; a scout with no handler is no button', async () => {
    const { html } = await draw(props(['T-1', 'T-2', 'T-3', 'T-4', 'T-5'].map(id => row(id, 'run')), [scout('a-bot', true), scout('b-bot', true)]))
    expect(html.match(/class="agent-row" data-agent=/g)?.length).toBe(7)
    expect(html).not.toContain('more')
    const one = await draw(props([], [scout('a-bot', true)]))
    expect(one.html).toContain('<span class="agent-btn">')
    expect(findVNode(one.tree, v => v.type === 'button' && v.props.className === 'agent-btn')).toBeUndefined()
  })

  test('nothing active: no strip at all', async () => {
    const { html } = await draw(props([], [scout('a-bot', false)]))
    expect(html).not.toContain('agents-strip')
    expect(html).not.toContain('agent-row')
  })
})

describe("T-1916: a Tasks row shows how long its task has run, in Claude Code's list's words", () => {
  const nowMs = Date.now()
  const iso = (minAgo: number) => new Date(nowMs - minAgo * 60_000).toISOString()
  const base = { details: '', files: ['src/'], note: '', priority: 0, after: [], timeline: [], branch: null, created_at: iso(300), updated_at: iso(1), attempts: 1 }
  const since = nowMs - 12 * 60_000
  const tasks = [
    { ...base, id: 'T-1', title: 'Running', status: 'doing', runs: [] },
    { ...base, id: 'T-2', title: 'Queued', status: 'doing', runs: [{ started: iso(20), ended: iso(11) }], live: { checking: { step: 'queue', at: iso(0), place: 2 } } },
    { ...base, id: 'T-3', title: 'Done', status: 'done', runs: [{ started: iso(100), ended: iso(90) }], timeline: [{ kind: 'merged', at: iso(90), text: 'try 1 → merged into main' }] },
  ]
  const board = { ...emptyBoard(), tasks, working: [{ task: 'T-1', since }] }
  const viewAt = (at: number) => panelView(board as never, { project: 'p', dir: '/tmp/p', nowMs: at })
  const row = (v: PanelView, id: string) => v.tasks.find(t => t.id === id)!

  test("a running task's row has core's rowCell, the queue its place, a done task none", () => {
    const v = viewAt(nowMs)
    expect(row(v, 'T-1').word).toBe('worker')
    expect(row(v, 'T-1').rowState).toBe(rowCell(tasks[0] as never, nowMs, since).trim())
    expect(row(v, 'T-1').rowState).toBe('12m')
    expect(row(v, 'T-2').word).toBe('queue')
    expect(row(v, 'T-2').rowState).toBe('#2')
    expect(v.lanes.find(l => l.id === 'T-2')!.place).toBe(2)
    expect(row(v, 'T-3').rowState).toBeUndefined()
  })

  test('the time moves on as time passes, so the 30 s redraw sends a new view', () => {
    expect(row(viewAt(nowMs + 60_000), 'T-1').rowState).toBe('13m')
    expect(row(viewAt(nowMs + 60 * 60_000), 'T-1').rowState).toBe(rowCell(tasks[0] as never, nowMs + 60 * 60_000, since).trim())
  })

  test('TaskRow draws the text at its right end and nothing for a task without one', async () => {
    const { pages } = await loadViews()
    const v = viewAt(nowMs)
    const html = renderToHtml(pages.TaskRow({ task: row(v, 'T-1'), focus: null, onOpen: () => undefined }))
    expect(html).toContain('<span class="row-end">worker</span><span class="row-end">12m</span>')
    const done = renderToHtml(pages.TaskRow({ task: row(v, 'T-3'), focus: null, onOpen: () => undefined }))
    expect(done.match(/class="row-end"/g)?.length).toBe(1)
  })
})

describe("T-1945: the task page's state line is core's, as on Claude Code's task page", () => {
  const nowMs = Date.now()
  const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const testing = { id: 'T-9', title: 'Drop the stage text', status: 'doing', kind: 'change', role: 'general', origin: { by: 'owner', why: 'w' }, created_at: iso(30), updated_at: iso(1), files: ['src/'], attempts: 1, timeline: [], runs: [{ started: iso(11) }], live: { checking: { step: 'testing', at: iso(1) } } }
  const page = async () => {
    await loadChat()
    const { TaskPage } = await import('../extension/webview/board-page')
    const v = panelView({ ...emptyBoard(), auto_retries: 2, tasks: [testing] } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const task = v.tasks.find(x => x.id === 'T-9')!
    return { task, html: renderToHtml(TaskPage({ id: 'T-9', task, order: ['T-9'], tasks: v.tasks, stages: v.stages, news: v.news, steps: {}, onSay: () => undefined, onTask: () => undefined, onOpen: () => undefined, onBack: () => undefined })) }
  }
  const text = (html: string) => html.replace(/<[^>]+>/g, '')

  test('a doing task in its tests shows its stage, time, kind · role · try and origin in groups, with no phase line', async () => {
    const { task, html } = await page()
    expect(task.state?.map(g => g.map(s => s.text).join(''))).toEqual(['▶ doing · test · ⏱ 11m', 'change · general · try 1/3', '♟ from you'])
    const state = html.match(/<p class="task-page-state[^"]*">([^]*?)<\/p>/)![1]!
    expect([...state.matchAll(/<span class="state-group">([^]*?)<\/span><\/span>/g)].map(m => text(m[1]! + '</span>'))).toEqual(['▶ doing · test · ⏱ 11m', 'change · general · try 1/3', '♟ from you'])
    expect(state).toContain('<span class="dseg-ide is-bold">▶ doing</span>')
    expect(state).toContain('<span class="dseg-claude">♟ from you</span>')
    expect(state).not.toContain('class="tag"')
  })

  test('T-1964: the header is the title, then the state line, then the buttons; no phase line', async () => {
    const { task, html } = await page()
    expect('phase' in task).toBe(false)
    expect(html).not.toContain('task-page-phase')
    expect(text(html)).not.toContain('running the tests')
    const title = html.indexOf('class="task-page-title')
    const state = html.indexOf('class="task-page-state')
    const actions = html.indexOf('class="task-page-actions')
    expect(title).toBeGreaterThan(-1)
    expect(state).toBeGreaterThan(title)
    expect(actions).toBeGreaterThan(state)
    expect(html).toMatch(/<\/p><div class="task-page-actions">/)
  })
})

describe("T-1918: the task page's buttons are in its header, as on Claude Code's task page", () => {
  const nowMs = Date.now()
  const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const raw = (id: string, status: string, more: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, status, created_at: iso(60), updated_at: iso(5), files: ['src/'], attempts: 1, timeline: [], ...more })
  const tasks = [
    raw('T-1', 'todo', { details: 'Make it work.' }),
    raw('T-2', 'review', { kind: 'investigation', done: 'The answer is 42.' }),
    raw('T-3', 'waiting', { ask: { by: 'worker', text: 'needs access to docs/', files: ['docs/'] } }),
    raw('T-4', 'waiting', { ask: { by: 'worker', text: 'Which way?', options: ['Left', 'Right'] } }),
  ]
  const view = () => panelView({ ...emptyBoard(), mode: 'review', tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const page = async (id: string) => {
    await loadChat()
    const { TaskPage } = await import('../extension/webview/board-page')
    const v = view()
    const task = v.tasks.find(x => x.id === id)!
    return renderToHtml(TaskPage({ id, task, order: v.tasks.map(x => x.id), tasks: v.tasks, stages: v.stages, news: v.news, steps: {}, onSay: () => undefined, onTask: () => undefined, onOpen: () => undefined, onBack: () => undefined }))
  }
  const firstSection = (html: string) => html.indexOf('<section class="detail-section')
  /** The header's buttons, by group: the words of each `.action-group`. */
  const headGroups = (html: string) =>
    [...html.slice(0, firstSection(html)).matchAll(/<div class="action-group is-(\w+)">([^]*?)<\/div>/g)].map(m => `${m[1]}: ${[...m[2]!.matchAll(/>([^<>]+)<\//g)].map(b => b[1]).join(', ')}`)
  /** Core's taskActions for the task, kept to those the panel has a button for, by group (the order the header must have). */
  const coreGroups = (id: string, shown: readonly string[]) => {
    const list = taskActions(tasks.find(x => x.id === id)! as never).filter(a => shown.includes(a.id))
    return list.reduce<string[]>((gs, a, i) => (i && list[i - 1]!.group === a.group ? (gs[gs.length - 1] += `, ${a.label}`) : gs.push(`${a.group}: ${a.label}`), gs), [])
  }

  test("a to-do task's buttons sit under the title and state, before the first section, in core's order and groups; none at the bottom", async () => {
    const html = await page('T-1')
    const head = html.indexOf('<div class="task-page-actions">')
    expect(head).toBeGreaterThan(html.indexOf('<p class="task-page-state'))
    expect(firstSection(html)).toBeGreaterThan(head)
    expect(headGroups(html)).toEqual(['main: Pause', 'task: Run now', 'danger: Drop', 'page: Copy'])
    expect(headGroups(html)).toEqual(coreGroups('T-1', [...view().tasks.find(x => x.id === 'T-1')!.actions.map(a => a.id), 'copy']))
    const rest = html.slice(firstSection(html))
    expect(rest).not.toContain('is-actions')
    for (const word of ['Pause', 'Run now', 'Drop']) expect(rest).not.toContain(`>${word}</`)
  })

  test('an answered investigation shows its four choices in the header: Done, Analyze by leader, Keep as a note in repo, Ask more', async () => {
    const html = await page('T-2')
    expect(headGroups(html)).toEqual(['main: Done', 'task: Analyze by leader, Keep as a note in repo, Ask more…', 'danger: Drop', 'page: Copy'])
    expect(html.slice(firstSection(html))).not.toContain('>Analyze by leader</')
  })

  test("what a waiting task asks is in the header too: Allow / Don't allow, or the worker's choices, then the own-answer field", async () => {
    const choices = (html: string) => [...html.matchAll(/data-choice="([^"]+)"/g)].map(m => m[1])
    const files = await page('T-3')
    expect(firstSection(files)).toBeGreaterThan(files.indexOf('class="task-asks"'))
    expect(files).toContain('class="task-asks"')
    // T-2096: core's "Answer…" is the own-answer field, not a choice row
    expect(choices(files.slice(0, firstSection(files)))).toEqual(view().tasks.find(x => x.id === 'T-3')!.asks!.choices.filter(c => c !== 'Answer…'))
    expect(choices(files)).toEqual(['Allow', "Don't allow"])
    expect(choices(await page('T-4'))).toEqual(['Left', 'Right'])
  })

  test('Drop asks first, in a box right under the buttons; a choice sends the answer', async () => {
    await loadChat()
    const { TaskHeadActions } = await import('../extension/webview/board-page')
    const v = view()
    const slots: unknown[] = []
    const draw = (id: string) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TaskHeadActions({ task: v.tasks.find(x => x.id === id)!, onSay: () => undefined, onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    const press = (tree: Renderable, match: (v: VNode) => boolean) => (findVNode(tree, match)!.props.onClick as () => void)()
    expect(renderToHtml(draw('T-1'))).not.toContain('need-box')
    press(draw('T-1'), x => x.props['data-act'] === 'drop')
    const html = renderToHtml(draw('T-1'))
    // the buttons stay; the confirm box comes right after them
    expect(html.indexOf('data-act="drop"')).toBeGreaterThan(-1)
    expect(html).toMatch(/<\/div><\/div><div class="need-box">.*Why \(optional\).*>Drop<\/.*>Cancel</)

    askCalls.length = 0
    slots.length = 0
    press(draw('T-4'), x => x.props['data-choice'] === 'Right')
    expect(askCalls).toEqual([{ type: 'answer', need: 'T-4', text: 'Right' }])
  })

  test('T-2096: the asks are the shared Choices column, all rows alike, with the own-answer field shown without a click', async () => {
    await loadChat()
    const { TaskHeadActions } = await import('../extension/webview/board-page')
    const { Choices } = await import('../extension/webview/choices')
    const v = view()
    const words = (x: VNode) => {
      const ch = x.props.children
      return (Array.isArray(ch) ? ch : [ch]).filter(s => typeof s === 'string').join('').trim()
    }
    const slots: unknown[] = []
    const draw = (id: string) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TaskHeadActions({ task: v.tasks.find(x => x.id === id)!, onSay: () => undefined, onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    for (const [id, want] of [['T-3', ['Allow', "Don't allow"]], ['T-4', ['Left', 'Right']]] as const) {
      slots.length = 0
      const tree = draw(id)
      expect(findVNode(tree, x => x.type === Choices)?.props.choices).toEqual(want)
      expect(renderToHtml(tree)).toMatch(/<div class="choices"[^>]*><div class="choice-list">/)
      const rows: VNode[] = []
      findVNode(tree, x => (x.props?.['data-choice'] !== undefined && void rows.push(x)) || false)
      expect(rows.map(r => [r.type, r.props.className, 'secondary' in r.props])).toEqual(want.map(() => ['button', 'choice', false]))
      const field = findVNode(tree, x => x.type === 'input' && x.props['aria-label'] === 'Your answer')!
      expect(field.props.placeholder).toBe('Or type your own answer…')
      expect(findVNode(tree, x => x.type === 'button' && words(x) === 'Answer…')).toBeUndefined()
    }
    const field = () => findVNode(draw('T-4'), x => x.type === 'input' && x.props['aria-label'] === 'Your answer')!
    askCalls.length = 0
    slots.length = 0
    ;(field().props.onInput as (e: unknown) => void)({ target: { value: '  Up  ' } })
    ;(findVNode(draw('T-4'), x => x.type === 'button' && words(x) === 'Send')!.props.onClick as () => void)()
    slots.length = 0
    ;(field().props.onInput as (e: unknown) => void)({ target: { value: 'Down' } })
    ;(field().props.onKeyDown as (e: unknown) => void)({ key: 'Enter' })
    expect(askCalls).toEqual([
      { type: 'answer', need: 'T-4', text: 'Up' },
      { type: 'answer', need: 'T-4', text: 'Down' },
    ])
  })

  test("T-1977: every task page has Claude Code's Copy, last in the header; pressing it asks serve for the copy and shows its toast", async () => {
    await loadChat()
    const { TaskHeadActions } = await import('../extension/webview/board-page')
    const v = view()
    const said: string[] = []
    const slots: unknown[] = []
    const draw = (id: string) => {
      hookSlots = slots
      hookIndex = 0
      try {
        return TaskHeadActions({ task: v.tasks.find(x => x.id === id)!, onSay: t => void said.push(t), onTask: () => undefined })
      } finally {
        hookSlots = null
      }
    }
    for (const id of ['T-1', 'T-2', 'T-3', 'T-4']) expect(headGroups(renderToHtml(draw(id))).at(-1)).toBe('page: Copy')
    askCalls.length = 0
    slots.length = 0
    askReply = m => (m.type === 'copy-task' ? `${String(m.task)} copied` : undefined)
    try {
      ;(findVNode(draw('T-3'), x => x.props['data-act'] === 'copy')!.props.onClick as () => void)()
      await new Promise(r => setTimeout(r, 0))
    } finally {
      askReply = () => undefined
    }
    expect(askCalls).toEqual([{ type: 'copy-task', task: 'T-3' }])
    expect(said).toEqual(['T-3 copied'])
  })
})

describe('T-1928: each chat message shows the tasks it is about as chips, and the chat can show one task only', () => {
  const nowMs = Date.now()
  const iso = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const task = (id: string, title: string, timeline: { kind: string; at: string; text: string }[] = []) => ({ id, title, status: 'todo', role: 'general', created_at: iso(90), updated_at: iso(90), files: [], after: [], timeline })
  /** a board with T-5 (added an hour ago: one news line) and T-9, and a chat of a lead message naming T-5, T-9 and the
   *  unknown T-404, and an owner's message about no task, tagged the way serve sends it */
  const fixture = async () => {
    const { taggedChat } = await import('../board')
    const v = panelView({ ...emptyBoard(), tasks: [task('T-5', 'Fix the login', [{ kind: 'created', at: iso(60), text: 'added' }]), task('T-9', 'Docs')] } as never, { project: 'p', dir: '/tmp/p', nowMs })
    const raw: ChatItem[] = [
      { key: 'lead-1', who: 'lead', text: 'T-5 waits on T-9; T-404 is not a task, T-5 again', atMs: nowMs - 30 * 60_000 },
      { key: 'owner-1', who: 'owner', text: 'Thanks, carry on', atMs: nowMs - 10 * 60_000 },
    ]
    return { v, news: v.news, chat: taggedChat(raw, new Set(v.taskIds)) }
  }
  const chipsOf = (html: string) => [...html.matchAll(/data-task-chips="([^"]*)"/g)].map(m => m[1]!.split(' '))
  const plainText = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()

  test('a news line for T-5 gets [T-5], a lead message naming T-5 and T-9 gets [T-5, T-9], a message about no task none', async () => {
    const { ChatLine, NewsLine } = await loadChat()
    const { news, chat } = await fixture()
    expect(news.map(n => n.tasks)).toEqual([['T-5']])
    expect(chipsOf(renderToHtml(NewsLine({ n: news[0]! })))).toEqual([['T-5']])
    expect(chipsOf(renderToHtml(ChatLine({ c: chat[0]! })))).toEqual([['T-5', 'T-9']])
    expect(chipsOf(renderToHtml(ChatLine({ c: chat[1]! })))).toEqual([])
    // the chips are worked out when the chat is sent; what is saved has none
    const { savedChat } = await import('../board')
    expect(savedChat(chat).some(c => 'tasks' in c)).toBe(false)
  })

  test('T-2002: a news row is [event icon] [chip: id + filter button] [title] [event word] [detail] [time], the button inside the chip', async () => {
    const { NewsLine } = await loadChat()
    const long = 'One "stuck" rule in core: the dependency map, the health check and the stuck search all use it (backlog and waiting count)'
    const html = renderToHtml(NewsLine({ n: { key: 'n1', atMs: 1, task: 'T-1998', title: long, tone: 'bad', kind: 'checker-problems', text: 'sent back', why: 'the checker found problems' } }))
    const order = [...html.matchAll(/class="(codicon codicon-[\w-]+|task-chips|task-chip|task-ref|chip-only|codicon codicon-filter|news-title|news-word|news-more)"|<time/g)].map(m => m[1] ?? 'time')
    expect(order.map(c => (c.startsWith('codicon') && c !== 'codicon codicon-filter' ? 'event-icon' : c))).toEqual(['event-icon', 'task-chips', 'task-chip', 'task-ref', 'chip-only', 'codicon codicon-filter', 'news-title', 'news-word', 'news-more', 'time'])
    // the filter button closes inside the chip, before the title opens
    const chip = html.slice(html.indexOf('class="task-chip"'), html.indexOf('class="news-title"'))
    expect(chip).toContain('data-only="T-1998"')
  })

  test('a chip opens its task; its filter button shows only that task', async () => {
    const { TaskChips } = await loadChat()
    const opened: string[] = []
    const only: string[] = []
    const tree = TaskChips({ ids: ['T-5', 'T-9'], onTask: id => opened.push(id), onOnly: id => only.push(id) })
    const chip = findVNode(tree, v => v.type === 'button' && v.props.className === 'task-ref' && v.props.children === 'T-9')!
    ;(chip.props.onClick as () => void)()
    expect(opened).toEqual(['T-9'])
    const filter = findVNode(tree, v => v.type === 'button' && v.props['data-only'] === 'T-5')!
    expect(filter.props.title).toBe('Show only T-5')
    ;(filter.props.onClick as () => void)()
    expect(only).toEqual(['T-5'])
  })

  test('filtering to T-9 shows only the lead message under a "Showing messages about T-9 · Show all" bar; Show all brings all three back', async () => {
    const { LeadChat } = await loadChat()
    const { news, chat } = await fixture()
    const opened: string[] = []
    const props = { chat, news, lanes: [] as PanelLane[], lead: [] as PanelStep[], busy: false, ready: true, settings: { mode: 'agent' as const }, models: [] as ModelInfo[], slash: [] as SlashItem[], agents: { list: [], current: 'cursor' }, onSay: () => undefined, onTask: (id: string) => opened.push(id) }
    const draw = () => {
      hookIndex = 0
      const tree = (LeadChat as unknown as (p: unknown) => Renderable)(props)
      return { tree, html: renderToHtml(tree), ids: lastMessages.map(m => m.id) }
    }
    hookSlots = []
    try {
      const all = draw()
      expect(all.ids).toEqual([`news-${news[0]!.key}`, 'lead-1', 'owner-1'])
      expect(all.html).not.toContain('chat-only')
      const ctx = findVNode(all.tree, v => !!v.props.value && typeof (v.props.value as { onOnly?: unknown }).onOnly === 'function')!.props.value as { onOnly: (id: string) => void; onTask: (id: string) => void }
      ctx.onTask('T-5')
      expect(opened).toEqual(['T-5'])
      ctx.onOnly('T-9')
      const one = draw()
      expect(one.ids).toEqual(['lead-1'])
      const bar = one.html.slice(one.html.indexOf('class="chat-only"'), one.html.indexOf('</div>', one.html.indexOf('class="chat-only"')))
      expect(plainText(bar.slice(bar.indexOf('>') + 1))).toBe('Showing messages about T-9 · Show all')
      // the composer still works while filtered
      expect(one.html).toContain('<textarea')
      const showAll = findVNode(one.tree, v => v.type === 'button' && v.props['data-action'] === 'show-all')!
      ;(showAll.props.onClick as () => void)()
      const back = draw()
      expect(back.ids).toEqual([`news-${news[0]!.key}`, 'lead-1', 'owner-1'])
      expect(back.html).not.toContain('chat-only')
    } finally {
      hookSlots = null
    }
  })
})

describe('T-1930: every question for the owner is a card in the chat, answered as on Needs you', () => {
  const words = (v: VNode): string => {
    const c = v.props.children as Renderable
    return (Array.isArray(c) ? c : [c]).filter(x => typeof x === 'string').join('').trim()
  }
  const nowMs = todayAt(15, 0)
  const iso = (h: number, m = 0) => new Date(todayAt(h, m, nowMs)).toISOString()
  const q = (more: Record<string, unknown> = {}) => ({ id: 'Q-3', by: 'lead', text: 'Which color?', options: ['Red', 'Green', 'Blue'], asked_at: iso(14), ...more })
  const viewOf = (b: Record<string, unknown>) => panelView({ ...emptyBoard(), tasks: [], ...b } as never, { project: 'p', dir: '/tmp/p', nowMs })
  /** Draws `render` the way React would (its hooks keep their slots); `button(text)` finds a button by its words. */
  function drawn(render: () => Renderable) {
    hookSlots = []
    askCalls.length = 0
    const tree = () => ((hookIndex = 0), render())
    const button = (text: string) => findVNode(tree(), v => v.type === 'button' && words(v) === text)
    const click = (text: string) => (button(text)!.props.onClick as () => void)()
    return { tree, button, click }
  }
  const optionButtons = (t: Renderable, options: string[]) => options.filter(o => !!findVNode(t, v => v.type === 'button' && words(v) === o))
  /** T-1954: an open question's body is in the dock above the prompt (the stream keeps one compact line) */
  const docked = async (ask: PanelChatAsk) => {
    const { QuestionDock } = await loadDock()
    return drawn(() => QuestionDock({ asks: [ask], pick: { index: 0 }, onPick: () => undefined, onSay: () => undefined, onTask: () => undefined }))
  }

  test('an open Q-n with three options is a card at its asked time with three buttons and a text box; a press sends what the Needs you button sends', async () => {
    const { chat, pages } = await loadViews()
    const v = viewOf({ questions: [q()] })
    expect(v.asks?.map(a => [a.key, a.atMs, a.said])).toEqual([['ask-Q-3', todayAt(14, 0, nowMs), undefined]])
    expect(v.asks![0]!.need).toBe(v.needs[0]!)
    const items: ChatItem[] = [
      { key: 'o1', who: 'owner', text: 'before', atMs: todayAt(13, 0, nowMs) },
      { key: 'l1', who: 'lead', text: 'after', atMs: todayAt(14, 30, nowMs) },
    ]
    const rows = chat.streamMessages(items, [], [], false, [], nowMs, 0, undefined, v.asks).map(m => (m.metadata!.custom as { kind: string }).kind)
    expect(rows).toEqual(['chat', 'ask', 'chat'])
    // a /clear after it was asked leaves the open question in the chat
    expect(chat.streamMessages([], [], [], false, [], nowMs, todayAt(14, 30, nowMs), undefined, v.asks).map(m => (m.metadata!.custom as { kind: string }).kind)).toEqual(['ask'])
    try {
      const card = await docked(v.asks![0]!)
      expect(optionButtons(card.tree(), ['Red', 'Green', 'Blue'])).toEqual(['Red', 'Green', 'Blue'])
      expect(renderToHtml(card.tree())).toContain('Which color?')
      expect(findVNode(card.tree(), x => x.type === 'input' && x.props['aria-label'] === 'Your answer')).toBeDefined()
      card.click('Green')
      const fromCard = [...askCalls]
      const need = drawn(() => pages.NeedBody({ need: v.needs[0]!, onSay: () => undefined, onTask: () => undefined }))
      need.click('Green')
      expect(fromCard).toEqual([{ type: 'answer', need: 'Q-3', text: 'Green' }])
      expect(askCalls).toEqual(fromCard)
    } finally {
      hookSlots = null
    }
    // T-1954: in the stream the open question is one compact line, without its buttons
    const open = renderToHtml(chat.AskCard({ ask: v.asks![0]! }))
    expect(open).toContain('Q-3 asked · answer above the prompt')
    expect(open).not.toContain('Green')
    // once the view says it is closed, the same card (same key) says the answer and has no buttons
    const after = viewOf({ questions: [q({ answer: 'Green', answered_at: iso(14, 40), answered_by: 'chat' })] })
    expect(after.needs).toEqual([])
    expect(after.asks?.map(a => [a.key, a.said])).toEqual([['ask-Q-3', 'answered: Green']])
    const html = renderToHtml(chat.AskCard({ ask: after.asks![0]! }))
    expect(html).toContain('answered: Green')
    expect(html).toContain('Which color?')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<input')
  })

  test('a pick-several question sends "A, B" with Send picks', async () => {
    const v = viewOf({ questions: [q({ text: 'Which parts?', options: ['A', 'B', 'C'], multiSelect: true })] })
    try {
      const card = await docked(v.asks![0]!)
      card.click('B')
      card.click('A')
      expect(askCalls).toEqual([])
      card.click('Send picks')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-3', text: 'A, B' }])
    } finally {
      hookSlots = null
    }
  })

  test("a task's file request is a card with its task chip and Allow / Don't allow", async () => {
    const task = { id: 'T-5', title: 'Fix it', status: 'waiting', role: 'general', created_at: iso(13), updated_at: iso(14), files: [], after: [], timeline: [], attempts: 1, note: 'waiting for you', ask: { by: 'symcc', text: 'The worker asks for more files: src/a.ts', files: ['src/a.ts'], asked_at: iso(14) } }
    const v = viewOf({ tasks: [task] })
    expect(v.asks?.map(a => [a.need.id, a.need.kind, a.tasks])).toEqual([['T-5', 'files', ['T-5']]])
    try {
      const card = await docked(v.asks![0]!)
      expect(optionButtons(card.tree(), ['Allow', "Don't allow"])).toEqual(['Allow', "Don't allow"])
      expect(renderToHtml(card.tree())).toMatch(/class="task-ref">T-5</)
      card.click('Allow')
      expect(askCalls).toEqual([{ type: 'answer', need: 'T-5', text: 'Allow' }])
    } finally {
      hookSlots = null
    }
  })

  test('a question answered on the board shows as answered in the chat: a Q-n, and a worker question', async () => {
    const { chat } = await loadViews()
    const task = {
      id: 'T-6', title: 'Pick a name', status: 'todo', role: 'general', created_at: iso(12), updated_at: iso(14), files: [], after: [], attempts: 1, note: '',
      timeline: [
        { at: iso(13), kind: 'asked', text: 'try 1: worker asked: Call it foo or bar?' },
        { at: iso(13, 20), kind: 'answer', text: 'the owner answered: “bar”', from: 'board' },
      ],
    }
    const v = viewOf({ questions: [q({ answer: 'Red', answered_at: iso(14, 10), answered_by: 'board' })], tasks: [task] })
    expect(v.needs).toEqual([])
    expect(v.asks?.map(a => [a.need.id, a.need.title, a.said, a.tasks])).toEqual([
      ['T-6', 'Call it foo or bar?', 'answered: bar', ['T-6']],
      ['Q-3', 'Which color?', 'answered: Red', undefined],
    ])
    for (const a of v.asks!) {
      const html = renderToHtml(chat.AskCard({ ask: a }))
      expect(html).toContain(a.said!)
      expect(html).toContain('data-closed="true"')
    }
  })

  test("the owner's own \"asked more\" line is no question; the lead's question on a task is one, also when it stopped the worker", () => {
    const task = (id: string, timeline: Record<string, unknown>[]) => ({ id, title: 'x', status: 'todo', role: 'general', created_at: iso(10), updated_at: iso(14), files: [], after: [], attempts: 2, note: '', timeline })
    const v = viewOf({
      tasks: [
        task('T-7', [
          { at: iso(10), kind: 'asked', text: 'try 1: the owner asked more: also do Y', try: 1 },
          { at: iso(10, 30), kind: 'answer', text: 'the owner answered: “later”' },
        ]),
        task('T-8', [
          { at: iso(11), kind: 'asked', text: 'try 1: worker asked: Keep the old name?', by: 'worker' },
          { at: iso(11, 10), kind: 'asked', text: 'try 1: the owner asked more: and the tests', try: 1 },
          { at: iso(11, 20), kind: 'answer', text: 'the owner answered: “Yes”', from: 'board' },
        ]),
        task('T-9', [
          { at: iso(12), kind: 'stopped', text: 'try 2: stopped: the lead asked: “Split it?”', by: 'lead' },
          { at: iso(12, 5), kind: 'answer', text: 'the owner answered: “No”' },
          { at: iso(12, 30), kind: 'asked', text: 'the lead asked: “Ship it?”', by: 'lead' },
          { at: iso(12, 40), kind: 'answer', text: 'the owner answered: “Yes”' },
        ]),
      ],
    })
    expect(v.asks?.map(a => [a.need.id, a.need.title, a.said])).toEqual([
      ['T-8', 'Keep the old name?', 'answered: Yes'],
      ['T-9', 'Split it?', 'answered: No'],
      ['T-9', 'Ship it?', 'answered: Yes'],
    ])
  })

  test('files widened by a change close only a file request: an answer in the same change is the answer, and a files-only change answers no question', () => {
    const task = (id: string, timeline: Record<string, unknown>[]) => ({ id, title: 'x', status: 'todo', role: 'general', created_at: iso(10), updated_at: iso(14), files: [], after: [], attempts: 1, note: '', timeline })
    const v = viewOf({
      tasks: [
        task('T-10', [
          { at: iso(10), kind: 'asked', text: 'try 1: worker asked: Use foo or bar?', by: 'worker' },
          { at: iso(10, 30), kind: 'files-widened', text: 'files widened: + a.ts' },
          { at: iso(10, 30), kind: 'answer', text: 'the owner answered: “Use bar”' },
        ]),
        task('T-11', [
          { at: iso(11), kind: 'asked', text: 'try 1: worker asked: Keep it?', by: 'worker' },
          { at: iso(11, 30), kind: 'files-widened', text: 'files widened: + b.ts' },
        ]),
        task('T-12', [
          { at: iso(12), kind: 'asked', text: 'try 1: worker asked for more files: c.ts', by: 'worker' },
          { at: iso(12, 30), kind: 'files-widened', text: 'the owner allowed files: + c.ts', from: 'board' },
        ]),
      ],
    })
    expect(v.asks?.map(a => [a.need.id, a.said])).toEqual([
      ['T-10', 'answered: Use bar'],
      ['T-12', 'answered: Allow'],
    ])
  })
})

describe('T-1954: the open questions are pinned above the running agents and the prompt, as tabs', () => {
  const words = (v: VNode): string => {
    const c = v.props.children as Renderable
    return (Array.isArray(c) ? c : [c]).filter(x => typeof x === 'string').join('').trim()
  }
  const nowMs = todayAt(15, 0)
  const iso = (h: number, m = 0) => new Date(todayAt(h, m, nowMs)).toISOString()
  const q = (id: string, text: string, h: number, more: Record<string, unknown> = {}) => ({ id, by: 'lead', text, options: ['Yes', 'No'], asked_at: iso(h), ...more })
  const asksOf = (questions: unknown[]) => panelView({ ...emptyBoard(), tasks: [], questions } as never, { project: 'p', dir: '/tmp/p', nowMs }).asks ?? []
  const lane: PanelLane = { id: 'T-7', title: 'Title of T-7', kind: 'feature', stations: ['work', 'check', 'queue', 'tests', 'done'], at: 0, skipped: [], sinceMs: nowMs - 60_000, tryNo: 1, tries: 3, agent: true, running: 'work' }
  const all = (node: Renderable, match: (v: VNode) => boolean, out: VNode[] = []): VNode[] => {
    if (Array.isArray(node)) {
      for (const n of node) all(n, match, out)
      return out
    }
    if (!node || typeof node !== 'object') return out
    const v = node as VNode
    if (typeof v.type === 'function') {
      // T-1959: a keyed NeedBody whose key changed is a new one, as React remounts it: its hook slots (and all after it) start over
      if ((v.type as { name?: string }).name === 'NeedBody' && hookSlots) {
        if (bodyKey !== undefined && v.props.key !== bodyKey) hookSlots.length = hookIndex
        bodyKey = v.props.key
      }
      return all((v.type as (p: unknown) => Renderable)(v.props), match, out)
    }
    if (match(v)) out.push(v)
    return all(v.props?.children as Renderable, match, out)
  }
  let bodyKey: unknown
  /** LeadChat drawn the way React would (hooks keep their slots), with the asks `asks()` gives at each draw. */
  async function chatWith(asks: () => PanelChatAsk[]) {
    const { LeadChat } = await loadChat()
    hookSlots = []
    bodyKey = undefined
    askCalls.length = 0
    composerText = ''
    const tree = () => {
      hookIndex = 0
      return LeadChat({
        chat: [], news: [], lanes: [lane], band: [{ id: lane.id, title: lane.title, kind: 'run', icon: '▶', state: '', tail: '' }], lead: [], settings: { mode: 'agent' }, models: [], slash: [], agents: { list: [], current: 'cursor' },
        busy: false, ready: true, onSay: () => undefined, onTask: () => undefined, asks: asks(),
      })
    }
    const tabs = () => all(tree(), v => v.props?.role === 'tab')
    const order = () => tabs().map(t => t.props['data-ask'])
    const selected = () => tabs().filter(t => t.props['aria-selected'] === true).map(t => t.props['data-ask'])
    const body = () => all(tree(), v => v.props?.className === 'dock-body')[0]?.props['data-ask']
    const clickTab = (id: string) => (tabs().find(t => t.props['data-ask'] === id)!.props.onClick as () => void)()
    const key = (k: string) => {
      const list = all(tree(), v => v.props?.role === 'tablist')[0]!
      ;(list.props.onKeyDown as (e: unknown) => void)({ key: k, currentTarget: null, preventDefault: () => undefined })
    }
    const press = (text: string) => {
      const dock = all(tree(), v => v.props?.className === 'question-dock')[0]!
      const b = all(dock, v => v.type === 'button' && words(v) === text)[0]!
      ;(b.props.onClick as () => void)()
    }
    return { tree, html: () => renderToHtml(tree()), tabs, order, selected, body, clickTab, key, press }
  }

  test('(a) one open question is in the dock between the stream and the running agents, with no tab row', async () => {
    const asks = asksOf([q('Q-3', 'Ship it?', 14)])
    try {
      const c = await chatWith(() => asks)
      const html = c.html()
      expect(html).toContain('class="question-dock"')
      expect(html).toMatch(/class="stream"[^]*class="question-dock"[^]*class="agents-strip"[^]*data-action="send"/)
      expect(html).not.toContain('role="tablist"')
      expect(c.tabs()).toEqual([])
      expect(c.body()).toBe('Q-3')
      expect(html).toContain('Ship it?')
      c.press('Yes')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-3', text: 'Yes' }])
    } finally {
      hookSlots = null
    }
  })

  test('(b) three open questions are three tabs, oldest first, the first selected; a click or ArrowRight selects another', async () => {
    const asks = asksOf([q('Q-5', 'Third one?', 14), q('Q-3', 'First one?', 12), q('Q-4', 'Second one?', 13)])
    try {
      const c = await chatWith(() => asks)
      const html = c.html()
      expect(html).toContain('role="tablist"')
      expect(c.order()).toEqual(['Q-3', 'Q-4', 'Q-5'])
      expect(c.selected()).toEqual(['Q-3'])
      expect(c.body()).toBe('Q-3')
      expect(html).toMatch(/class="dock-tab-label">First one\?</)
      c.clickTab('Q-5')
      expect(c.selected()).toEqual(['Q-5'])
      expect(c.body()).toBe('Q-5')
      c.key('ArrowRight')
      expect(c.selected()).toEqual(['Q-3'])
      c.key('ArrowRight')
      expect(c.selected()).toEqual(['Q-4'])
      expect(c.body()).toBe('Q-4')
      c.key('ArrowLeft')
      expect(c.selected()).toEqual(['Q-3'])
      expect(c.tabs().map(t => t.props.tabIndex)).toEqual([0, -1, -1])
    } finally {
      hookSlots = null
    }
  })

  test('(c) answering the selected question removes its tab and selects the next one', async () => {
    let questions = [q('Q-3', 'First one?', 12), q('Q-4', 'Second one?', 13), q('Q-5', 'Third one?', 14)]
    try {
      const c = await chatWith(() => asksOf(questions))
      c.clickTab('Q-4')
      c.press('No')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'No' }])
      // the view comes back with Q-4 answered
      questions = questions.map(x => (x.id === 'Q-4' ? { ...x, answer: 'No', answered_at: iso(14, 30), answered_by: 'chat' } : x))
      expect(c.order()).toEqual(['Q-3', 'Q-5'])
      expect(c.selected()).toEqual(['Q-5'])
      // answering one of the last two leaves only that question, with no tab row
      questions = questions.map(x => (x.id === 'Q-5' ? { ...x, answer: 'Yes', answered_at: iso(14, 40), answered_by: 'chat' } : x))
      expect(c.tabs()).toEqual([])
      expect(c.body()).toBe('Q-3')
    } finally {
      hookSlots = null
    }
  })

  test('(d) in the stream an open question is one compact line; a closed one is the full card', async () => {
    const { AskCard } = await loadChat()
    const [open] = asksOf([q('Q-449', 'Which way?', 14)])
    const openHtml = renderToHtml(AskCard({ ask: open! }))
    expect(openHtml).toContain('ask-compact')
    expect(openHtml).toContain('Q-449 asked · answer above the prompt')
    expect(openHtml).not.toContain('>Which way?<')
    expect(openHtml.match(/<button/g)?.length).toBe(1)
    expect(openHtml).not.toContain('<input')
    expect(openHtml).not.toContain('data-closed')
    const [closed] = asksOf([q('Q-449', 'Which way?', 14, { answer: 'Yes', answered_at: iso(14, 30), answered_by: 'chat' })])
    const closedHtml = renderToHtml(AskCard({ ask: closed! }))
    expect(closedHtml).toContain('data-closed="true"')
    expect(closedHtml).toContain('Which way?')
    expect(closedHtml).toContain('answered: Yes')
    expect(closedHtml).not.toContain('answer above the prompt')
  })

  test('(e) no dock when no question is open', async () => {
    try {
      for (const asks of [[], asksOf([q('Q-3', 'Done?', 12, { answer: 'Yes', answered_at: iso(13), answered_by: 'chat' })])]) {
        const c = await chatWith(() => asks)
        const html = c.html()
        expect(html).not.toContain('question-dock')
        expect(html).toContain('class="agents-strip"')
      }
    } finally {
      hookSlots = null
    }
  })

  // T-1959: what the owner typed and ticked on a question outlives a switch to another tab
  const dockDraft = (c: Awaited<ReturnType<typeof chatWith>>) => {
    const dock = all(c.tree(), v => v.props?.className === 'question-dock')[0]!
    const input = all(dock, v => v.type === 'input' && v.props['aria-label'] === 'Your answer')[0]!
    const ticked = all(dock, v => v.type === 'button' && v.props['aria-pressed'] === true).map(words)
    return { text: input.props.value, ticked, type: (t: string) => (input.props.onInput as (e: unknown) => void)({ target: { value: t } }) }
  }
  const several = { options: ['A', 'B', 'C'], multiSelect: true }

  test('T-1959: text typed and choices ticked on tab 1 are still there after a switch to tab 2 and back', async () => {
    const asks = asksOf([q('Q-3', 'Which parts?', 12, several), q('Q-4', 'Ship it?', 13)])
    try {
      const c = await chatWith(() => asks)
      dockDraft(c).type('and the docs')
      c.press('B')
      c.press('C')
      expect(dockDraft(c)).toMatchObject({ text: 'and the docs', ticked: ['B', 'C'] })
      c.clickTab('Q-4')
      expect(c.body()).toBe('Q-4')
      expect(dockDraft(c)).toMatchObject({ text: '', ticked: [] })
      dockDraft(c).type('not yet')
      c.clickTab('Q-3')
      expect(c.body()).toBe('Q-3')
      expect(dockDraft(c)).toMatchObject({ text: 'and the docs', ticked: ['B', 'C'] })
      c.key('ArrowRight')
      expect(dockDraft(c)).toMatchObject({ text: 'not yet', ticked: [] })
      c.key('ArrowLeft')
      c.press('Send picks')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-3', text: 'B, C' }])
    } finally {
      hookSlots = null
    }
  })

  test('T-1959: a question answered (here or elsewhere) leaves no draft behind', async () => {
    let questions = [q('Q-3', 'Which parts?', 12, several), q('Q-4', 'Ship it?', 13)]
    try {
      const c = await chatWith(() => asksOf(questions))
      // answered here: Send sends the words, and the draft is emptied once the answer went through
      c.clickTab('Q-4')
      dockDraft(c).type('later')
      c.press('Send')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-4', text: 'later' }])
      await new Promise(r => setTimeout(r, 0))
      expect(dockDraft(c).text).toBe('')
      // answered on the board: the view comes back with Q-3 closed, so its draft goes; were it open again, it starts empty
      c.clickTab('Q-3')
      dockDraft(c).type('half typed')
      c.press('A')
      const open = questions
      questions = questions.map(x => (x.id === 'Q-3' ? { ...x, answer: 'B', answered_at: iso(14), answered_by: 'board' } : x))
      expect(c.body()).toBe('Q-4')
      questions = open
      c.clickTab('Q-3')
      expect(dockDraft(c)).toMatchObject({ text: '', ticked: [] })
    } finally {
      hookSlots = null
    }
  })

  test('T-2096: the dock draws the whole question, every choice in the shared Choices column and the answer field', async () => {
    const long = `Which of these should go first, now that the tests are slow and the docs are stale? ${'More words on why. '.repeat(20)}`.trim()
    const options = Array.from({ length: 12 }, (_, i) => `Option ${i + 1}: ${'a long choice that wraps '.repeat(i % 3 ? 1 : 6)}`.trim())
    const asks = asksOf([q('Q-3', long, 12, { options })])
    try {
      const c = await chatWith(() => asks)
      const { Choices } = await import('../extension/webview/choices')
      const html = c.html()
      const dock = html.slice(html.indexOf('class="question-dock"'))
      expect(dock).toContain(long)
      expect([...dock.matchAll(/data-choice="([^"]+)"/g)].map(m => m[1])).toEqual(options)
      expect(dock).toMatch(/class="dock-body"[^]*class="ask-title"[^]*<div class="choices"[^>]*><div class="choice-list">[^]*<div class="choice-own"><input[^>]*aria-label="Your answer"/)
      const shared = findVNode(c.tree(), v => v.type === Choices)!
      expect(shared.props.choices).toEqual(options)
      expect(all(c.tree(), v => v.props?.['data-choice'] !== undefined).every(b => b.type === 'button' && b.props.className === 'choice' && !('secondary' in b.props))).toBe(true)
      c.press(options[1]!)
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-3', text: options[1] }])
      askCalls.length = 0
      dockDraft(c).type('none of them')
      c.press('Send')
      expect(askCalls).toEqual([{ type: 'answer', need: 'Q-3', text: 'none of them' }])
    } finally {
      hookSlots = null
    }
  })

  test('T-2096: the dock grows up to half the screen; only its choices scroll, the question on top and the answer field below', async () => {
    const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/chat.css'), 'utf8')
    expect(/\n\.question-dock \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('max-height: 50vh')
    expect(/\n\.dock-body \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('min-height: 0')
    expect(/\n\.dock-body \.choice-list \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('overflow-y: auto')
    expect(/\n\.dock-body \.need-body \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('padding: 0')
    expect(/\n\.dock-body > \.ask-title \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('overflow-wrap: anywhere')
  })

  // T-2142: the owner folds the dock to one thin bar so it no longer covers the chat log, and opens it again
  const dockOf = (c: Awaited<ReturnType<typeof chatWith>>) => all(c.tree(), v => v.props?.className === 'question-dock')[0]
  const foldBtn = (c: Awaited<ReturnType<typeof chatWith>>) => all(c.tree(), v => v.type === 'button' && v.props['aria-label'] === 'Hide question')[0]
  const bar = (c: Awaited<ReturnType<typeof chatWith>>) => all(c.tree(), v => v.props?.className === 'dock-bar')[0]
  const bodyHidden = (c: Awaited<ReturnType<typeof chatWith>>) => all(c.tree(), v => v.props?.className === 'dock-body')[0]!.props.hidden

  test('T-2142: the fold button hides the body and shows one bar with the count and title; a click on the bar opens it with the draft kept', async () => {
    const asks = asksOf([q('Q-3', 'Which parts?', 12, several), q('Q-4', 'Ship it?', 13)])
    try {
      const c = await chatWith(() => asks)
      expect(bar(c)).toBeUndefined()
      expect(bodyHidden(c)).toBe(false)
      expect(foldBtn(c)!.props['aria-expanded']).toBe(true)
      c.clickTab('Q-4')
      dockDraft(c).type('not yet')
      ;(foldBtn(c)!.props.onClick as () => void)()
      expect(bodyHidden(c)).toBe(true)
      expect(all(c.tree(), v => v.props?.role === 'tablist')[0]!.props.hidden).toBe(true)
      expect(dockOf(c)!.props['data-folded']).toBe(true)
      const b = bar(c)!
      expect(b.type).toBe('button')
      expect(b.props['aria-label']).toBe('Show question')
      expect(b.props['aria-expanded']).toBe(false)
      const html = renderToHtml(b)
      expect(html).toContain('2 questions for you')
      expect(html).toContain('Q-4')
      expect(html).toContain('class="dock-bar-title">Ship it?<')
      ;(b.props.onClick as () => void)()
      expect(bar(c)).toBeUndefined()
      expect(bodyHidden(c)).toBe(false)
      expect(c.selected()).toEqual(['Q-4'])
      expect(dockDraft(c).text).toBe('not yet')
    } finally {
      hookSlots = null
    }
  })

  test('T-2142: one folded question says "Asks you"; a new question while folded opens the dock, an answer keeps it folded', async () => {
    let questions = [q('Q-3', 'Ship it?', 12)]
    try {
      const c = await chatWith(() => asksOf(questions))
      ;(foldBtn(c)!.props.onClick as () => void)()
      expect(renderToHtml(bar(c)!)).toContain('>Asks you<')
      // the same question drawn again stays folded
      expect(bodyHidden(c)).toBe(true)
      expect(bodyHidden(c)).toBe(true)
      questions = [...questions, q('Q-4', 'And the docs?', 13)]
      expect(bar(c)).toBeUndefined()
      expect(bodyHidden(c)).toBe(false)
      expect(bodyHidden(c)).toBe(false)
      // folded again, an answered question (no new one) keeps it folded
      ;(foldBtn(c)!.props.onClick as () => void)()
      questions = questions.map(x => (x.id === 'Q-3' ? { ...x, answer: 'Yes', answered_at: iso(14), answered_by: 'chat' } : x))
      expect(bodyHidden(c)).toBe(true)
      expect(renderToHtml(bar(c)!)).toContain('And the docs?')
      expect(bodyHidden(c)).toBe(true)
    } finally {
      hookSlots = null
    }
  })

  test('T-2142: on a phone the open dock is capped below half the screen and the folded one is a single line', async () => {
    const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/chat.css'), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 480px) and (pointer: coarse)'))
    expect(/\n {2}\.question-dock \{([^}]*)\}/.exec(phone)?.[1] ?? '').toContain('max-height: 45dvh')
    expect(/\}\n\.dock-bar \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('white-space: nowrap')
    expect(/\n\.dock-bar-title \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('text-overflow: ellipsis')
    expect(/\n\.question-dock \[hidden\] \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('display: none')
  })
})

describe('T-1980: a message\'s task chips are 10px and sit in its title line, with "+N" for more than fit', () => {
  const nowMs = Date.now()
  /** the part of `html` inside the first element with class `cls` (up to its closing tag, for a non-nested one) */
  const headOf = (html: string, cls: string) => {
    const at = html.indexOf(`class="${cls}"`)
    return at < 0 ? '' : html.slice(at, html.indexOf('</div>', html.lastIndexOf('</time>', html.indexOf('</div>', at)) + 1))
  }
  const chipIds = (html: string) => [...html.matchAll(/data-only="([^"]*)"/g)].map(m => m[1])

  test('chat.css draws .task-chip at 10px with a smaller line, its filter icon at 10px', async () => {
    const css = await readFile(resolve(root, 'src/hosts/vscode/extension/webview/chat.css'), 'utf8')
    const chip = /\n\.task-chip \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(chip).toContain('font-size: 10px')
    expect(chip).toContain('line-height: 14px')
    expect(/\n\.chip-only \.codicon \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('font-size: 10px')
    expect(css).not.toContain('.msg-tasks')
    expect(/\n\.msg-head \{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('flex-wrap: wrap')
  })

  test('a lead message about two tasks shows both chips in its title line after "Lead <model>", before the time', async () => {
    const { ChatLine } = await loadChat()
    const html = renderToHtml(ChatLine({ c: { key: 'l', who: 'lead', model: 'opus', text: 'hi', atMs: nowMs, tasks: ['T-5', 'T-9'] } as ChatItem }))
    expect(html).not.toContain('msg-tasks')
    const head = headOf(html, 'msg-head')
    expect(head.indexOf('data-task-chips')).toBeGreaterThan(head.indexOf('opus'))
    expect(head.indexOf('<time')).toBeGreaterThan(head.indexOf('data-task-chips'))
    expect(chipIds(head)).toEqual(['T-5', 'T-9'])
    expect(head).not.toContain('chips-more')
  })

  test('five tasks: the title line shows two chips and a "+3" that opens the other three in place', async () => {
    const { ChatLine } = await loadChat()
    const ids = ['T-1', 'T-2', 'T-3', 'T-4', 'T-5']
    for (const who of ['lead', 'owner'] as const) {
      const html = renderToHtml(ChatLine({ c: { key: 'x', who, text: 'hi', atMs: nowMs, tasks: ids } as ChatItem }))
      const head = headOf(html, 'msg-head')
      expect(head).toContain(`data-task-chips="${ids.join(' ')}"`)
      const more = head.indexOf('<details class="chips-more" data-chips-more="3">')
      expect(more).toBeGreaterThan(0)
      expect(chipIds(head.slice(0, more))).toEqual(['T-1', 'T-2'])
      expect(head).toMatch(/<summary class="task-chip chips-more-n"[^>]*>\+3<\/summary>/)
      expect(chipIds(head.slice(more))).toEqual(['T-3', 'T-4', 'T-5'])
    }
  })

  test('a board note and a closed question show their chips in their title line too', async () => {
    const { ChatLine, AskCard } = await loadChat()
    const note = renderToHtml(ChatLine({ c: { key: 'n', who: 'note', text: 'x', atMs: nowMs, tasks: ['T-7'] } as ChatItem }))
    expect(chipIds(headOf(note, 'note-head'))).toEqual(['T-7'])
    const ask = renderToHtml(AskCard({ ask: { key: 'a', atMs: nowMs, said: 'Yes', tasks: ['T-8'], need: { id: 'Q-1', title: 'Go?' } } as unknown as PanelChatAsk }))
    expect(ask).not.toContain('msg-tasks')
    expect(chipIds(headOf(ask, 'note-head'))).toEqual(['T-8'])
  })
})

describe('T-2008: a collapsed section stays collapsed across board updates', () => {
  type CollapsibleExports = { Collapsible: (props: Record<string, unknown>) => VNode }
  const loadCollapsible = async (): Promise<CollapsibleExports> => {
    await loadChat()
    mockPackage('@vscode-elements/react-elements/dist/components/VscodeCollapsible.js', () => ({ default: 'vscode-collapsible' }))
    return (await import(resolve(root, 'src/hosts/vscode/extension/webview/collapsible.ts'))) as CollapsibleExports
  }
  // one mounted section: its hooks keep their slots between draws, as React keeps them; its element hears the header's toggle
  const mount = (Collapsible: CollapsibleExports['Collapsible']) => {
    const slots: unknown[] = []
    const listeners: Record<string, (e: unknown) => void> = {}
    const el = { addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners[type] = fn), removeEventListener: () => undefined }
    const draw = (props: Record<string, unknown>) => {
      hookSlots = slots
      hookIndex = 0
      try {
        const node = Collapsible(props)
        const ref = node.props.ref as ((e: unknown) => void) | { current: unknown }
        if (typeof ref === 'function') ref(el)
        else ref.current = el
        return node
      } finally {
        hookSlots = null
      }
    }
    return { draw, click: (open: boolean) => listeners['vsc-collapsible-toggle']?.({ detail: { open } }) }
  }

  test("a section drawn with a fixed open (Now's Needs you, Running, …) is not opened again by the next board view", async () => {
    const { Collapsible } = await loadCollapsible()
    const s = mount(Collapsible)
    expect(s.draw({ heading: 'Needs you', open: true, children: 'Q-1' }).props.open).toBe(true)
    s.click(false)
    // a new board state is pushed: the page draws again with the same open
    expect(s.draw({ heading: 'Needs you', open: true, children: 'Q-1 Q-2' }).props.open).toBe(false)
    expect(s.draw({ heading: 'Needs you', open: true, children: 'Q-2' }).props.open).toBe(false)
    // the owner opens it again: it stays open
    s.click(true)
    expect(s.draw({ heading: 'Needs you', open: true }).props.open).toBe(true)
  })

  test("T-2095: a section drawn without an open (Dependencies) starts closed and stays open once the owner opens it", async () => {
    const { Collapsible } = await loadCollapsible()
    const s = mount(Collapsible)
    expect(s.draw({ heading: 'Dependencies', children: 'T-1' }).props.open).toBeUndefined()
    s.click(true)
    expect(s.draw({ heading: 'Dependencies', children: 'T-1 T-2' }).props.open).toBe(true)
    expect(s.draw({ heading: 'Dependencies', children: 'T-2' }).props.open).toBe(true)
  })

  test("a change of the caller's open (a forced open, a following caller) still wins", async () => {
    const { Collapsible } = await loadCollapsible()
    const s = mount(Collapsible)
    const heard: boolean[] = []
    const onVscCollapsibleToggle = (e: { detail: { open: boolean } }) => heard.push(e.detail.open)
    expect(s.draw({ heading: 'Done', open: false, onVscCollapsibleToggle }).props.open).toBe(false)
    s.click(true)
    expect(heard).toEqual([true])
    expect(s.draw({ heading: 'Done', open: true, onVscCollapsibleToggle }).props.open).toBe(true)
    s.click(false)
    expect(s.draw({ heading: 'Done', open: true, onVscCollapsibleToggle }).props.open).toBe(false)
    expect(s.draw({ heading: 'Done', open: false, onVscCollapsibleToggle }).props.open).toBe(false)
    expect(s.draw({ heading: 'Done', open: true, onVscCollapsibleToggle }).props.open).toBe(true)
    expect(heard).toEqual([true, false])
  })
})

describe("T-2023: a board note with links (the web board's)", () => {
  test('shows each link on its own line as a link with its own Copy button, then Open and the lines after', async () => {
    const { ChatLine } = await loadChat()
    const links = ['http://127.0.0.1:4567/?t=tok', 'http://192.168.1.20:4567/?t=tok']
    const html = renderToHtml(ChatLine({ c: { key: 'w', who: 'note', text: 'This chat is on the web:', atMs: 1, links, after: 'Anyone on your network' } as ChatItem }))
    const rows = html.match(/<div class="note-link">.*?<\/div>/g) ?? []
    expect(rows.length).toBe(2)
    links.forEach((url, i) => {
      expect(rows[i]).toContain(`href="${url}"`)
      expect(rows[i]).toContain(`aria-label="Copy ${url}"`)
    })
    expect(html).toContain(`class="note-open" href="${links[0]}"`)
    expect(html.indexOf('note-open') > html.indexOf('note-link')).toBe(true)
    expect(html.indexOf('Anyone on your network') > html.indexOf('note-open')).toBe(true)
    expect(renderToHtml(ChatLine({ c: { key: 'p', who: 'note', text: 'plain', atMs: 1 } as ChatItem }))).not.toContain('note-links')
  })
})

describe('T-2072: a multi-line board note (the /symcc-web reply) keeps one line per line', () => {
  type Md = { type: string; value?: string; url?: string; children?: Md[] }
  /** the props of each Markdown body ChatLine draws (react-markdown is mocked: its element keeps the plugins) */
  const markdownsOf = (node: Renderable): Record<string, unknown>[] => {
    if (node == null || typeof node !== 'object') return []
    if (Array.isArray(node)) return node.flatMap(markdownsOf)
    if ('remarkPlugins' in node.props) return [node.props]
    if (typeof node.type === 'function') return markdownsOf((node.type as (p: Record<string, unknown>) => Renderable)(node.props))
    return markdownsOf(node.props.children as Renderable)
  }
  /** one paragraph as remark (with GitHub's autolinks) parses it: text, with each bare URL a link */
  const parse = (text: string): Md => ({
    type: 'root',
    children: [{ type: 'paragraph', children: text.split(/(https?:\/\/\S+)/).map((p, i): Md => (i % 2 ? { type: 'link', url: p, children: [{ type: 'text', value: p }] } : { type: 'text', value: p })).filter(n => n.type === 'link' || n.value) }],
  })
  /** what the owner sees: a break starts a new line; a plain newline is a space, as HTML draws it */
  const seen = (n: Md): string => (n.type === 'break' ? '\n' : n.type === 'text' ? (n.value ?? '').replace(/\n/g, ' ') : (n.children ?? []).map(seen).join(''))
  const shown = (props: Record<string, unknown>) => {
    const tree = parse(props.children as string)
    for (const plugin of props.remarkPlugins as (() => ((t: Md) => void) | undefined)[]) plugin()?.(tree)
    return seen(tree).split('\n').map(l => l.trim())
  }
  const urls = ['http://127.0.0.1:4567/?token=abc', 'http://192.168.1.20:4567/?token=abc', 'http://10.0.0.7:4567/?token=abc', 'https://some-words-here.trycloudflare.com/?token=abc']
  const replies = [
    ['Started the web board for this project (pid 4242; its log is .symcc/web.log). Open one of:', ...urls.slice(0, 3).map(u => `  ${u}`), `  ${urls[3]} (anywhere, via Cloudflare)`, 'Anyone on your Wi-Fi with a link can use the board.', 'It stops when the session that started it ends; /symcc-web keep keeps it running.', 'Stop it with /symcc-web stop.'],
    ['The web board is already running for this project (pid 4242):', `  ${urls[0]}`, 'It keeps running until /symcc-web stop.', 'Stop it with /symcc-web stop.'],
    ["The web board is bound to VS Code for this project (pid 77): it shows that window's chat. Open one of:", 'Tunnel: none. This board started without one; symcc: Stop web board in VS Code, then /symcc-web --tunnel starts it with one.', ...urls.slice(0, 2).map(u => `  ${u}`), 'It stops when that VS Code window closes; stop it from VS Code: symcc: Stop web board.'],
  ]
  test('each link, the warning, the life line and the stop hint show on their own line, in the text and in after', async () => {
    const { ChatLine } = await loadChat()
    for (const lines of replies) {
      const text = lines.join('\n')
      const [body] = markdownsOf(ChatLine({ c: { key: 'w', who: 'note', text, atMs: 1 } as ChatItem }))
      expect(shown(body!)).toEqual(lines.map(l => l.trim()))
      const after = markdownsOf(ChatLine({ c: { key: 'a', who: 'note', text: 'On the web:', links: [urls[0]!], after: text, atMs: 1 } as ChatItem }))
      expect(shown(after[1]!)).toEqual(lines.map(l => l.trim()))
    }
  })
  test("the lead's Markdown keeps joining a paragraph's lines, as before", async () => {
    await loadChat()
    const { Markdown } = await import('../extension/webview/parts')
    expect(shown(markdownsOf(Markdown({ text: 'one\ntwo' }) as unknown as VNode)[0]!)).toEqual(['one two'])
  })
})
describe("T-2079: the lead's live turn keeps long tool text inside the chat column", () => {
  const long = `cd /tmp/drk && pdftoppm -r 300 -png f6.pdf h6 && for f in h6-*.png; do tesseract "$f" - -l heb+eng; done | grep -n -E 'שלום|${'a'.repeat(200)}' f6ocr.txt | head`
  const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n|\\})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  const unescape = (s: string) => s.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')

  test('the running step line has the whole command in its title', async () => {
    const { LiveTurn } = await loadChat()
    const html = renderToHtml(LiveTurn({ steps: [{ atMs: Date.now(), kind: 'tool', tool: 'bash', callId: 'b1', status: 'running', text: long }] }))
    expect(unescape(/class="fold-head"[^>]*title="([^"]*)"/.exec(html)?.[1] ?? '')).toBe(`bash: ${long}`)
  })

  test('T-2159: the words sit in their own span, not behind the icon span', async () => {
    const { LiveTurn } = await loadChat()
    const html = renderToHtml(LiveTurn({ steps: [{ atMs: Date.now(), kind: 'tool', tool: 'bash', callId: 'b1', status: 'running', text: long }] }))
    const head = /<button[^>]*class="fold-head"[^>]*>([\s\S]*?)<\/button>/.exec(html)?.[1] ?? ''
    expect(head).toContain('codicon')
    expect(/<span class="fold-words">([^<]*)<\/span>/.exec(head)?.[1]?.startsWith('bash: ')).toBe(true)
  })

  test('T-2159: on a phone the head shows at most 2 whole lines, then …, and grows to fit them', async () => {
    const css = await webviewCss('chat.css')
    const phone = css.slice(css.indexOf('@media (max-width: 480px) and (pointer: coarse)'))
    const phoneBody = phone.slice(0, phone.indexOf('\n}\n'))
    const words = rule(phoneBody, '.fold-words')
    for (const want of ['display: -webkit-box', '-webkit-line-clamp: 2', '-webkit-box-orient: vertical', 'overflow: hidden', 'white-space: normal', 'overflow-wrap: anywhere']) expect(`phone words: ${words}`).toContain(want)
    const head = rule(phoneBody, '.fold-head')
    expect(head).toContain('min-height: 40px')
    expect(/(^|[^-])height:\s*\d/.test(head)).toBe(false)
    const line = Number(/line-height:\s*(\d+)px/.exec(words)?.[1])
    const max = Number(/max-height:\s*(\d+)px/.exec(words)?.[1])
    expect(max).toBe(2 * line)
  })

  test('the turn, its folds and the working line can shrink; one-line heads clip, expanded steps wrap', async () => {
    const css = await webviewCss('chat.css')
    const box = /\.msg\.live,\s*\.turn-work,\s*\.fold \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(box).toContain('min-width: 0')
    expect(box).toContain('max-width: 100%')
    const head = rule(css, '.fold-head')
    for (const want of ['min-width: 0', 'max-width: 100%', 'overflow: hidden']) expect(`.fold-head: ${head}`).toContain(want)
    const words = rule(css, '.fold-words')
    for (const want of ['min-width: 0', 'overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap', 'unicode-bidi: isolate']) expect(`head words: ${words}`).toContain(want)
    expect(css).not.toContain('.fold-head > span:first-of-type')
    expect(rule(css, '.tool-steps li')).not.toContain('nowrap')
    const code = rule(css, '.tool-steps code')
    for (const want of ['min-width: 0', 'white-space: pre-wrap', 'overflow-wrap: anywhere', 'unicode-bidi: isolate']) expect(`step code: ${code}`).toContain(want)
    const working = rule(css, '.working')
    for (const want of ['flex-wrap: wrap', 'min-width: 0']) expect(`.working: ${working}`).toContain(want)
  })
})

describe('T-2134: file links say View on the web board, and show disabled where it cannot reach the file', () => {
  type Parts = typeof import('../extension/webview/parts')
  const parts = async () => {
    await loadChat()
    return (await import('../extension/webview/parts')) as Parts
  }
  const root = '/Users/me/proj'

  test('on the web board a project file reads View and opens; a folder or a file outside the project is disabled with why', async () => {
    const { FileButton, FileLink } = await parts()
    const view = renderToHtml(FileButton({ path: '.symcc/org-mem.md', words: '.symcc/org-mem.md', web: true }) as unknown as Renderable)
    expect(view).toBe('<button type="button" class="link" title="View .symcc/org-mem.md">View .symcc/org-mem.md</button>')
    const asButton = renderToHtml(FileButton({ path: `${root}/.symcc/roles/x.md`, root, words: 'file', button: true, icon: 'go-to-file', web: true }) as unknown as Renderable)
    expect(asButton).toContain('>View file</button>')
    expect(asButton).not.toContain('disabled')
    tellCalls.length = 0
    ;((FileButton({ path: '.symcc/org-mem.md', web: true, children: 'x' }) as unknown as VNode).props.onClick as () => void)()
    expect(tellCalls).toEqual([{ type: 'open-file', path: '.symcc/org-mem.md' }])
    const cases: [Record<string, unknown>, string][] = [
      [{ path: '.symcc/sessions', folder: true }, 'a folder'],
      [{ path: '/opt/plugin/roles/general.md', root }, 'outside the project'],
      [{ path: '~/.claude/x.md' }, 'outside the project'],
    ]
    for (const [p, why] of cases) {
      const html = renderToHtml(FileButton({ ...(p as { path: string }), words: 'file', web: true }) as unknown as Renderable)
      expect(html).toContain(' disabled')
      expect(html).toContain('>View file<')
      expect(html).toContain(why)
    }
    const md = renderToHtml(FileLink({ file: { path: 'src/a.ts', line: 4 }, children: 'src/a.ts:4', web: true }) as unknown as Renderable)
    expect(md).toBe('<button type="button" class="md-file" title="View src/a.ts">src/a.ts:4</button>')
    expect(renderToHtml(FileLink({ file: { path: '../x.ts' }, children: '../x.ts', web: true }) as unknown as Renderable)).toContain(' disabled')
    const full = renderToHtml(FileLink({ file: { path: `${root}/src/a.ts` }, children: 'a.ts', web: true }) as unknown as Renderable)
    expect(full).toBe(`<button type="button" class="md-file" title="View ${root}/src/a.ts">a.ts</button>`)
  })

  test('in VS Code (the default) the same links still read Open and are never disabled', async () => {
    const { FileButton, FileLink } = await parts()
    expect(renderToHtml(FileButton({ path: '.symcc/org-mem.md', words: '.symcc/org-mem.md' }) as unknown as Renderable)).toBe('<button type="button" class="link" title="Open .symcc/org-mem.md">Open .symcc/org-mem.md</button>')
    const outside = renderToHtml(FileButton({ path: '/opt/plugin/roles/general.md', root, words: 'file', button: true }) as unknown as Renderable)
    expect(outside).toContain('>Open file</button>')
    expect(outside).not.toContain('disabled')
    expect(renderToHtml(FileButton({ path: '.symcc/sessions', folder: true, children: 'sessions' }) as unknown as Renderable)).not.toContain('disabled')
    expect(renderToHtml(FileLink({ file: { path: 'src/a.ts', line: 4 }, children: 'src/a.ts:4' }) as unknown as Renderable)).toContain('title="Open src/a.ts at line 4"')
    tellCalls.length = 0
    ;((FileButton({ path: 'src/a.ts', line: 4, children: 'x' }) as unknown as VNode).props.onClick as () => void)()
    expect(tellCalls).toEqual([{ type: 'open-file', path: 'src/a.ts', line: 4 }])
  })
})
