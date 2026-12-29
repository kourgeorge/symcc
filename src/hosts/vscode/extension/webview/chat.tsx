// The lead chat on the Chat page: the stream (the lead's conversation and the board's news as one timeline) and the box
// to write to the lead, on assistant-ui's building blocks: its runtime over the chat the extension keeps, its thread
// viewport, composer, slash popover and picture attachments. It reads like VS Code's own chat: the owner's messages
// with a "You" avatar header in a distinctly tinted, focus-accented request bubble, the lead's answers on the open
// canvas under a "Lead" header with its work folded run by run ("Thought for 3s", "Ran 3 commands"), and board notes
// and events in quieter side-surface rails. While the lead works, Enter steers into its running turn,
// Alt+Enter queues it for after, Esc stops it, and the composer bar exposes explicit Queue, Steer, and Stop buttons;
// ArrowUp/ArrowDown recalls previous owner messages while keeping multiline cursor movement and any in-progress draft intact.
// The composer's parts live next to this file: pictures.tsx, chat-commands.ts, pickers.tsx, slash.tsx, input-history.ts;
// the open questions pinned above the prompt (T-1954) are question-dock.tsx.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  useThreadViewportStore,
  type AppendMessage,
  type ThreadMessageLike,
  type TriggerItem,
} from '@assistant-ui/react'
import type { ChatImage, ChatItem, LeadSettings, ModelInfo, PanelBandRow, PanelChatAsk, PanelLane, PanelNews, PanelReportResult, PanelScout, PanelStep, SlashItem } from '../../protocol'
import { AgentsStrip } from './agents-strip'
import { LEAD_AGENT, turnSteps } from '../../steps'
import { ask, boundClient, tell } from './bridge'
import { chatCommands, runChatCommand, type Say } from './chat-commands'
import { INITIAL_INPUT_HISTORY, ownerHistory, stepInputHistory, type InputHistoryState } from './input-history'
import { Icon, Linked, Mark, Markdown, TaskId, clock, dayWord, duration, tokensWord, useNow } from './parts'
import { LeadMode, ModelPicker, type Agents } from './pickers'
import { QuestionDock, openAsks, type DockPick } from './question-dock'
import { Picture, imageOf, pictures } from './pictures'
import { leadSessionRequest, stepGroups, stepIcon, toolsWords, type SessionRequest, type StepGroup } from './session'
import { SlashList, formatter, slashAdapter } from './slash'
import './chat.css'

const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/* ---------- the stream as assistant-ui messages ---------- */

/** What a message of the stream is: a chat line, a line of the board's news, or the lead's running turn. */
type Row = ({ kind: 'chat'; item: ChatItem } | { kind: 'news'; news: PanelNews; lane?: PanelLane } | { kind: 'ask'; ask: PanelChatAsk } | { kind: 'live'; steps: PanelStep[] }) & { day?: string }

const row = (m: { metadata?: { custom?: Record<string, unknown> } }) => m.metadata?.custom as Row | undefined

function chatMessage(item: ChatItem): ThreadMessageLike {
  const role = item.who === 'owner' ? 'user' : item.who === 'lead' ? 'assistant' : 'system'
  return { id: item.key, role, content: [{ type: 'text', text: item.text }], createdAt: new Date(item.atMs) }
}

/** The steps of a finished turn that were its work: all but the words at its end, which are its answer. */
export function workOf(steps: readonly PanelStep[], answer?: string): { work: PanelStep[]; said: string } {
  const current = turnSteps(steps)
  let end = current.length
  while (end > 0 && (current[end - 1]!.kind === 'text' || current[end - 1]!.kind === 'status')) end--
  const work = current.slice(0, end).filter(s => s.kind !== 'status')
  const said = current
    .slice(end)
    .filter(s => s.kind === 'text')
    .map(s => s.text)
    .join('')
  // if the turn ended on a tool call so `answer` came from an earlier text step, don't print it twice
  const trimmed = answer?.trim()
  if (!said && trimmed) {
    for (let i = work.length - 1; i >= 0; i--) {
      if (work[i]!.kind !== 'text') continue
      if (work[i]!.text.trim() === trimmed) work.splice(i, 1)
      break
    }
  }
  return { work, said }
}

/** The steps of the lead's running turn only, ignoring anything from an earlier finished turn. */
export function liveTurnSteps(chat: readonly ChatItem[], lead: readonly PanelStep[]): PanelStep[] {
  let sinceMs = 0
  for (let i = chat.length - 1; i >= 0; i--) {
    const c = chat[i]!
    if (c.who === 'lead' || c.who === 'error' || (c.who === 'note' && c.text === 'You stopped the lead.')) {
      sinceMs = c.atMs
      break
    }
  }
  return turnSteps(lead, sinceMs)
}

/* ---------- the chat ---------- */

type Ctx = { onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void; /** T-1928: shows only the messages about this task */ onOnly: (id: string) => void; /** T-1930: what a question card's answer says back */ onSay: Say; /** T-1954: selects an open question's tab in the dock above the prompt */ onAsk?: (key: string) => void }
const ChatCtx = createContext<Ctx>({ onTask: () => undefined, onOnly: () => undefined, onSay: () => undefined })

export type LeadChatProps = {
  chat: ChatItem[]
  news: PanelNews[]
  /** when /clear last emptied the chat: board news from before it isn't shown */
  clearedMs?: number
  lanes: PanelLane[]
  /** T-2010: the strip above the prompt's task rows, core's (the view's band) */
  band?: PanelBandRow[]
  busy: boolean
  lead: PanelStep[]
  ready: boolean
  settings: LeadSettings
  models: ModelInfo[]
  slash: SlashItem[]
  /** Whose agents symcc can run (serve's list), and which run now. */
  agents: Agents
  /** Unsubmitted draft text restored across tab switches and webview recreation. */
  draft?: string
  onDraftChange?: (text: string) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
  /** T-1896: the scouts, for the running ones in the strip above the prompt */
  scouts?: PanelScout[]
  /** opens a scout (its row in the strip; none: the row isn't a button) */
  onScout?: (name: string) => void
  /** T-1930: the questions for the owner (open and closed) as cards in the stream, at their asked time (the view's asks) */
  asks?: PanelChatAsk[]
}

/** The stream as assistant-ui messages in time order, each with its row (and its day, on the first of a day); the lead's
 *  running turn comes last while it is busy, with `turn`, the steps of that turn only (turnSteps). Board news from
 *  before `clearedMs` (when /clear last emptied the chat) is left out. T-1928: with `only`, just the messages tagged with
 *  that task (their `tasks`, worked out by serve), and no running turn. T-1930: `asks`, the questions for the owner,
 *  come in at their asked time as cards (closed ones from before `clearedMs` left out, like news; an open one stays). */
export function streamMessages(chat: readonly ChatItem[], news: readonly PanelNews[], lanes: readonly PanelLane[], busy: boolean, turn: PanelStep[], now: number, clearedMs = 0, only?: string, asks: readonly PanelChatAsk[] = []): ThreadMessageLike[] {
  const about = (tasks: readonly string[] | undefined) => !only || !!tasks?.includes(only)
  const lines: { m: ThreadMessageLike; atMs: number; row: Row }[] = [
    ...chat.filter(c => about(c.tasks)).map(c => ({ m: chatMessage(c), atMs: c.atMs, row: { kind: 'chat', item: c } as Row })),
    ...news.filter(n => n.atMs > clearedMs && about(n.tasks)).map(n => ({
      m: { id: `news-${n.key}`, role: 'system' as const, content: [{ type: 'text' as const, text: `${n.task} ${n.title}` }], createdAt: new Date(n.atMs) },
      atMs: n.atMs,
      row: { kind: 'news', news: n, ...(n.kind === 'merged' ? { lane: lanes.find(x => x.id === n.task && x.doneMs !== undefined) } : {}) } as Row,
    })),
    ...asks.filter(a => (a.said === undefined || a.atMs > clearedMs) && about(a.tasks)).map(a => ({
      m: { id: a.key, role: 'system' as const, content: [{ type: 'text' as const, text: a.need.title }], createdAt: new Date(a.atMs) },
      atMs: a.atMs,
      row: { kind: 'ask', ask: a } as Row,
    })),
  ].sort((a, b) => a.atMs - b.atMs)
  // the running turn comes last while the lead is busy: the chat that has the turn's end says it isn't any more
  if (busy && !only) lines.push({ m: { id: 'live-turn', role: 'assistant', content: [{ type: 'text', text: '' }], status: { type: 'running' } }, atMs: Date.now(), row: { kind: 'live', steps: turn } })
  let day = ''
  return lines.map(({ m, atMs, row }) => {
    const d = dayWord(atMs, now)
    const first = d !== day
    day = d
    return { ...m, metadata: { custom: first ? { ...row, day: d } : row } }
  })
}

/** The stream and the composer, as one assistant-ui thread. */
export function LeadChat({ chat, news, clearedMs = 0, lanes, band = [], busy, lead, ready, settings, models, slash, agents, draft = '', onDraftChange, onSay, onTask, onOpenSession, scouts, onScout, asks = [] }: LeadChatProps) {
  const now = useNow(60_000)
  const turn = useMemo(() => liveTurnSteps(chat, lead), [chat, lead])
  const history = useMemo(() => ownerHistory(chat), [chat])
  const queueNext = useRef(false)
  const resetHistory = useRef<(() => void) | null>(null)
  // T-1928: the task the chat is filtered to (a chip's "Show only"), none: the whole chat
  const [only, setOnly] = useState<string | undefined>(undefined)
  const messages = useMemo(() => streamMessages(chat, news, lanes, busy, turn, now, clearedMs, only, asks), [chat, news, lanes, busy, turn, now, clearedMs, only, asks])
  // T-1954: the dock's selected question (its tab)
  const [pick, setPick] = useState<DockPick>({ index: 0 })
  // T-2044: sending takes the chat to its bottom on every host, even when the owner had scrolled up; assistant-ui's
  // viewport then follows what grows below (the message, the lead's reply) until the owner scrolls up again.
  const toBottom = useRef<(() => void) | null>(null)

  const onNew = async (m: AppendMessage) => {
    toBottom.current?.()
    resetHistory.current?.()
    onDraftChange?.('')
    const queue = queueNext.current
    queueNext.current = false
    const text = m.content
      .map(p => (p.type === 'text' ? p.text : ''))
      .join('\n')
      .trim()
    const images = (m.attachments ?? []).flatMap(a => (a.content ?? []).flatMap(c => (c.type === 'image' ? [imageOf(c.image)] : []))).filter((i): i is ChatImage => !!i)
    if (!text && !images.length) return
    if (runChatCommand(text, { settings, onSay })) return
    await ask({ type: 'send', text: text || 'Have a look at this picture.', ...(images.length ? { images } : {}), ...(queue && busy ? { queue: true } : {}) }).catch((err: Error) => onSay(err.message, true))
  }
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage: m => m,
    // the owner can write while the lead works: Enter puts it into the running turn (Stop is the composer's own)
    isRunning: false,
    isDisabled: !ready,
    onNew,
    adapters: { attachments: pictures },
  })
  const onAsk = (key: string) => setPick({ key, index: Math.max(0, openAsks(asks).findIndex(a => a.key === key)) })
  const ctx = useMemo(() => ({ onTask, onOpenSession, onOnly: (id: string) => setOnly(id), onSay, onAsk }), [onTask, onOpenSession, onSay, asks])
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatCtx.Provider value={ctx}>
        <ThreadPrimitive.Root className="thread">
          {only && (
            <div className="chat-only" role="status" data-only={only}>
              <Icon name="filter" />
              <span>
                Showing messages about <TaskId id={only} onTask={onTask} />
                {' · '}
              </span>
              <button type="button" className="link" data-action="show-all" onClick={() => setOnly(undefined)}>
                Show all
              </button>
            </div>
          )}
          <ThreadPrimitive.Viewport className="stream" aria-label="The lead and the board" aria-live="polite" aria-relevant="additions">
            <BottomOnSend to={toBottom} />
            <div className="stream-in">
              {!messages.length && !only && (
                <div className="stream-empty">
                  <Mark size={40} />
                  <p>{ALL_CLEAR[0]}</p>
                  <p className="dim">{ALL_CLEAR[1]} It plans the work as tasks, and you see them here as they run and merge.</p>
                </div>
              )}
              <ThreadPrimitive.Messages>{renderMessage}</ThreadPrimitive.Messages>
            </div>
          </ThreadPrimitive.Viewport>
          <QuestionDock asks={asks} pick={pick} onPick={setPick} onSay={onSay} onTask={onTask} />
          <AgentsStrip band={band} scouts={scouts} onTask={onTask} onScout={onScout} />
          <Composer ready={ready} busy={busy} settings={settings} models={models} slash={slash} agents={agents} history={history} draft={draft} onDraftChange={onDraftChange} queueNext={queueNext} resetHistory={resetHistory} onSay={onSay} onOpenSession={onOpenSession} />
        </ThreadPrimitive.Root>
      </ChatCtx.Provider>
    </AssistantRuntimeProvider>
  )
}

const renderMessage = () => <OneMessage />

/** Hands LeadChat the viewport's own scroll to the bottom, which also makes it follow the bottom again as it grows. */
function BottomOnSend({ to }: { to: MutableRefObject<(() => void) | null> }) {
  const viewport = useThreadViewportStore()
  to.current = () => viewport.getState().scrollToBottom({ behavior: 'auto' })
  return null
}

/** What assistant-ui keeps of a message that OneMessage reads. */
type AuiMessage = { role?: string; content?: readonly { type: string; text?: string }[]; attachments?: readonly unknown[]; submission?: { attachments?: readonly unknown[] }; metadata?: { custom?: Record<string, unknown> } }

/**
 * T-2001: draws one message of the stream. Only symcc's own rows (with a kind) are drawn; anything else is nothing, except
 * assistant-ui's temporary row for a message being sent with pictures (owner role, no symcc kind), which is a dim
 * "You · sending picture…" line until serve's chat update replaces it.
 */
export function OneMessage() {
  const m = useAuiState(s => s.message as AuiMessage)
  const r = row(m)
  if (!r?.kind) return m.role === 'user' ? <SendingLine m={m} /> : null
  const day = r.day ? <p className="day">{r.day}</p> : null
  return (
    <>
      {day}
      {r.kind === 'news' ? <NewsLine n={r.news} lane={r.lane} /> : r.kind === 'ask' ? <AskCard ask={r.ask} /> : r.kind === 'live' ? <LiveTurn steps={r.steps} /> : <ChatLine c={r.item} />}
    </>
  )
}

function SendingLine({ m }: { m: AuiMessage }) {
  const text = (m.content ?? [])
    .map(p => (p.type === 'text' ? (p.text ?? '') : ''))
    .join('')
    .trim()
  // assistant-ui's submission row has `attachments: []`; the pictures being read are on `submission.attachments`.
  const count = (m.submission?.attachments ?? m.attachments ?? []).length
  const word = count > 1 ? 'pictures' : 'picture'
  return (
    <p className="msg-sending" data-sending="owner">
      You · sending {word}…{text ? ` ${text}` : ''}
    </p>
  )
}

const openLeadSession =() => tell({ type: 'session', agent: LEAD_AGENT, title: "The lead's session" })

/**
 * T-1928: the tasks a message is about, as chips in the task-id look: a chip opens its task's page, the small filter
 * button next to it shows only the messages about that task. Nothing for a message about no task.
 */
export function TaskChips({ ids, onTask, onOnly, fold }: { ids?: readonly string[]; onTask: (id: string) => void; onOnly: (id: string) => void; fold?: boolean }) {
  if (!ids?.length) return null
  const chip = (id: string) => (
    <span key={id} className="task-chip">
      <TaskId id={id} onTask={onTask} />
      <button type="button" className="chip-only" data-only={id} title={`Show only ${id}`} aria-label={`Show only the messages about ${id}`} onClick={() => onOnly(id)}>
        <Icon name="filter" />
      </button>
    </span>
  )
  // T-1980: in a message's title line, more than FOLD_AT tasks show the first FOLD_SHOWN and a "+N" chip that opens the rest in place
  const folded = fold && ids.length > FOLD_AT
  const shown = folded ? ids.slice(0, FOLD_SHOWN) : ids
  const rest = folded ? ids.slice(FOLD_SHOWN) : []
  return (
    <span className="task-chips" data-task-chips={ids.join(' ')}>
      {shown.map(chip)}
      {!!rest.length && (
        <details className="chips-more" data-chips-more={rest.length}>
          <summary className="task-chip chips-more-n" title={rest.join(', ')} aria-label={`${rest.length} more tasks: ${rest.join(', ')}`}>
            +{rest.length}
          </summary>
          {rest.map(chip)}
        </details>
      )}
    </span>
  )
}

const FOLD_AT = 3
const FOLD_SHOWN = 2

/** T-2023: a note's links (the web board's), each on its own line with Copy, then Open for the first. */
function NoteLinks({ links }: { links: string[] }) {
  const [copied, setCopied] = useState('')
  const copy = (url: string) => void navigator.clipboard?.writeText(url).then(() => (setCopied(url), setTimeout(() => setCopied(''), 1500)))
  return (
    <div className="note-links">
      {links.map(url => (
        <div key={url} className="note-link">
          <a href={url} title={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
          <button type="button" className="icon-btn" onClick={() => copy(url)} aria-label={copied === url ? 'Copied' : `Copy ${url}`} title={copied === url ? 'Copied' : 'Copy'}>
            <Icon name={copied === url ? 'check' : 'copy'} />
          </button>
        </div>
      ))}
      <a className="note-open" href={links[0]} target="_blank" rel="noopener noreferrer">
        Open
      </a>
    </div>
  )
}

export function ChatLine({ c }: { c: ChatItem }) {
  const { onTask, onOnly } = useContext(ChatCtx)
  const chips = c.tasks?.length ? <TaskChips ids={c.tasks} onTask={onTask} onOnly={onOnly} fold /> : null
  if (c.who === 'owner')
    return (
      <MessagePrimitive.Root className="msg owner" data-role="owner" data-chat-key={c.key}>
        <div className="bubble">
          <div className="msg-head">
            <span className="msg-avatar" aria-hidden="true">
              <Icon name="account" />
            </span>
            <span className="msg-who">You</span>
            {chips}
            <time className="msg-time">{clock(c.atMs)}</time>
          </div>
          <div className="msg-body">
            {!!c.images?.length && (
              <div className="pictures">
                {c.images.map((src, i) => (
                  <img key={i} src={src} alt={`Picture ${i + 1} you sent`} />
                ))}
              </div>
            )}
            {!c.images?.length && !!c.pictures && (
              <p className="pictures-gone">
                <Icon name="file-media" /> {c.pictures === 1 ? 'A picture' : `${c.pictures} pictures`}
              </p>
            )}
            <p className="said">
              <Linked text={c.text} onTask={onTask} />
            </p>
          </div>
        </div>
        {c.sent && (
          <p className="msg-foot">
            {c.sent === 'steered' ? (
              <>
                <Icon name="debug-step-into" /> Went into the lead's running turn
              </>
            ) : (
              <>
                <Icon name="history" /> Queued: the lead reads it when its turn ends
              </>
            )}
          </p>
        )}
      </MessagePrimitive.Root>
    )
  if (c.who === 'error' || c.who === 'note') {
    const work = turnSteps(c.steps ?? []).filter(s => s.kind !== 'status')
    return (
      <MessagePrimitive.Root className={`msg ${c.who}`} data-role={c.who} data-chat-key={c.key} {...(c.who === 'error' ? { role: 'alert' } : {})}>
        {!!work.length && <TurnWork steps={work} endMs={c.atMs} />}
        <div className="note-line">
          <div className="note-head">
            <Icon name={c.who === 'error' ? 'error' : 'info'} />
            <span className="note-who">{c.who === 'error' ? 'Error' : 'Board'}</span>
            {chips}
            <time className="msg-time">{clock(c.atMs)}</time>
          </div>
          <div className="note-body">
            {c.who === 'error' ? <p><Linked text={c.text} onTask={onTask} /></p> : <Markdown text={c.text} onTask={onTask} breaks />}
            {!!c.links?.length && <NoteLinks links={c.links} />}
            {!!c.after && <Markdown text={c.after} onTask={onTask} breaks />}
          </div>
        </div>
      </MessagePrimitive.Root>
    )
  }
  const { work, said } = workOf(c.steps ?? [], c.text)
  return (
    <MessagePrimitive.Root className="msg lead" data-role="lead" data-chat-key={c.key}>
      <div className="msg-head">
        <span className="msg-avatar" aria-hidden="true">
          <Icon name="robot" />
        </span>
        <span className="msg-who">Lead</span>
        {c.model && <span className="msg-meta">{c.model}</span>}
        {chips}
        <time className="msg-time">{clock(c.atMs)}</time>
      </div>
      <div className="msg-body">
        {!!work.length && <TurnWork steps={work} endMs={c.atMs} />}
        <Markdown text={c.text || said} onTask={onTask} />
        <div className="msg-foot">
          <ActionBarPrimitive.Root className="msg-actions" autohide="never">
            <CopyButton />
          </ActionBarPrimitive.Root>
        </div>
      </div>
    </MessagePrimitive.Root>
  )
}

function CopyButton() {
  const copied = useAuiState(s => s.message.isCopied)
  return (
    <ActionBarPrimitive.Copy className="icon-btn" aria-label={copied ? 'Copied' : 'Copy the answer'} title={copied ? 'Copied' : 'Copy the answer'}>
      <Icon name={copied ? 'check' : 'copy'} />
    </ActionBarPrimitive.Copy>
  )
}

/**
 * A turn's work as Cursor's chat shows it: each run of thinking or tool calls folded to one line that opens to its
 * steps, and what the agent said between runs in view. The last run of a live turn says what it does now.
 */
function TurnWork({ steps, live = false, endMs }: { steps: readonly PanelStep[]; live?: boolean; endMs?: number }) {
  const now = useNow(live ? 1000 : 60_000)
  const groups = stepGroups(steps)
  return (
    <div className="turn-work">
      {groups.map((g, i) => {
        const last = i === groups.length - 1
        const until = groups[i + 1]?.steps[0]?.atMs ?? (live ? now : (endMs ?? g.steps[g.steps.length - 1]!.atMs))
        return g.kind === 'said' ? <Said key={`${i}-${g.steps[0]!.atMs}`} steps={g.steps} /> : <Fold key={`${i}-${g.steps[0]!.atMs}`} group={g} live={live && last} untilMs={until} />
      })}
    </div>
  )
}

function Said({ steps }: { steps: readonly PanelStep[] }) {
  const { onTask } = useContext(ChatCtx)
  return (
    <div className="work-said">
      <Markdown text={steps.map(s => s.text).join('')} onTask={onTask} />
    </div>
  )
}

/** One run of a turn, folded: "Thought for 12s" or "Ran 2 commands, read 3 files"; open, its steps. */
function Fold({ group, live, untilMs }: { group: StepGroup; live: boolean; untilMs: number }) {
  const [open, setOpen] = useState(false)
  const took = untilMs - group.steps[0]!.atMs
  const thought = group.kind === 'thought'
  const words = thought ? (live ? 'Thinking' : took >= 1000 ? `Thought for ${duration(took)}` : 'Thought briefly') : toolsWords(group.steps, live)
  return (
    <div className={`fold${open ? ' open' : ''}${live ? ' live' : ''}`}>
      <button type="button" className="fold-head" aria-expanded={open} onClick={() => setOpen(o => !o)} title={words}>
        {live ? <Icon name="loading" /> : <Icon name={open ? 'chevron-down' : 'chevron-right'} />}
        <span className="fold-words">{words}</span>
        {live && thought && took >= 1000 && <span className="dim">{duration(took)}</span>}
      </button>
      {open &&
        (thought ? (
          <p className="thought">{group.steps.map(s => s.text).join('').trim()}</p>
        ) : (
          <ol className="tool-steps">
            {group.steps.map((s, i) => (
              <li key={`${s.atMs}-${i}`} className={s.status ?? ''}>
                <Icon name={s.status === 'running' ? 'loading' : stepIcon(s)} />
                <b>{s.tool}</b>
                <code>{s.text || '(no arguments)'}</code>
              </li>
            ))}
          </ol>
        ))}
    </div>
  )
}

/** The lead's running turn: its work as it comes, folded run by run, and what it says as it says it. */
export function LiveTurn({ steps }: { steps: PanelStep[] }) {
  const { onOpenSession } = useContext(ChatCtx)
  const now = useNow(1000)
  const current = turnSteps(steps)
  const work = current.filter(s => s.kind !== 'status')
  const since = current[0]?.atMs
  return (
    <MessagePrimitive.Root className="msg lead live" data-role="lead">
      <div className="msg-head">
        <span className="msg-avatar" aria-hidden="true">
          <Icon name="robot" />
        </span>
        <span className="msg-who">Lead</span>
        <span className="msg-meta">working</span>
      </div>
      <div className="msg-body">
        {!!work.length && <TurnWork steps={work} live />}
        <p className="working">
          {!work.length && <Icon name="loading" />}
          <span>{since !== undefined && now - since >= 1000 ? `Working for ${duration(now - since)}` : 'Working'}</span>
          <span className="dim">Esc stops it</span>
          <button type="button" className="link" onClick={() => (onOpenSession ? onOpenSession(leadSessionRequest(true)) : openLeadSession())}>
            Open its session
          </button>
        </p>
      </div>
    </MessagePrimitive.Root>
  )
}

/**
 * T-1930: a question for the owner where it was asked in the stream, like Claude Code's question pop-up in its chat.
 * T-1954: while open, it is one compact line here ("? Q-449 asked · answer above the prompt", a click selects its tab in
 * the dock above the prompt, where its body is: QuestionDock). Closed (answered here, on the board, in another window or
 * by the lead), it is the full card: the question, the task it is about as a chip, and how it ended ("answered: Yes").
 */
export function AskCard({ ask }: { ask: PanelChatAsk }) {
  const { onTask, onOnly, onAsk } = useContext(ChatCtx)
  const closed = ask.said !== undefined
  if (!closed)
    return (
      <div className="msg ask-card ask-compact" data-role="ask" data-ask={ask.need.id}>
        <button type="button" className="ask-jump" title={ask.need.title} onClick={() => onAsk?.(ask.key)}>
          <Icon name="question" />
          <span>
            {ask.need.id} asked · answer above the prompt
          </span>
          <time className="msg-time">{clock(ask.atMs)}</time>
        </button>
      </div>
    )
  return (
    <div className="msg ask-card closed" data-role="ask" data-ask={ask.need.id} data-closed="true">
      <div className="ask-line">
        <div className="note-head">
          <Icon name="pass" />
          <span className="note-who">Asked you</span>
          <TaskChips ids={ask.tasks} onTask={onTask} onOnly={onOnly} fold />
          <time className="msg-time">{clock(ask.atMs)}</time>
        </div>
        <p className="ask-title">
          <Linked text={ask.need.title} onTask={onTask} />
        </p>
        <p className="ask-said">{ask.said}</p>
      </div>
    </div>
  )
}

const NEWS: Record<string, { icon: string; word: string }> = {
  created: { icon: 'add', word: 'added' },
  merged: { icon: 'git-merge', word: 'merged' },
  done: { icon: 'check', word: 'done' },
  failed: { icon: 'error', word: 'failed' },
  'checker-problems': { icon: 'warning', word: 'sent back by the checker' },
  rejected: { icon: 'close', word: 'rejected' },
  'approve-failed': { icon: 'error', word: 'could not merge' },
  stopped: { icon: 'debug-stop', word: 'stopped' },
}

const REPORT_RESULT_ICON: Record<PanelReportResult, string> = { done: 'pass', partial: 'warning', blocked: 'error' }

/** The words of a worker's report (its report_result) on a task page: "Worker's report: done (its part; the task now: test)". */
export function workerReportText(result: PanelReportResult, task?: { status: string; word: string }): string {
  const head = `Worker's report: ${result}`
  return task && task.status !== 'done' ? `${head} (its part; the task now: ${task.word})` : head
}

/**
 * A worker's informational report_result (`done` / `partial` / `blocked`) in one plain place on the task page (its
 * Details, and the body of a Now need): what the worker said of its own part, never the task's state, so it is worded
 * as a report and names where the task is now. Rows, headings and news lines never show it: only a task that is done
 * says "done" there (T-1782). "partial" and "blocked" keep the warning and error tone.
 */
export function WorkerReport({ result, task }: { result?: PanelReportResult; task?: { status: string; word: string } }) {
  if (!result) return null
  const text = workerReportText(result, task)
  return (
    <span className={`result-pill result-${result}`} data-report-result={result}>
      <Icon name={REPORT_RESULT_ICON[result]} />
      <span className="result-pill-label">{text}</span>
    </span>
  )
}

export function NewsLine({ n, lane }: { n: PanelNews; lane?: PanelLane }) {
  const { onTask, onOnly } = useContext(ChatCtx)
  const k = NEWS[n.kind] ?? { icon: 'circle-small', word: n.kind }
  // T-2020: a checker send-back reads core's word with its own mark (↺ sent back by the checker), in the warning tone
  return (
    <p className={`news ${n.tone}`} data-role="board">
      {n.mark ? <span className="news-mark" aria-hidden="true">{n.mark}</span> : <Icon name={k.icon} />}
      <TaskChips ids={n.tasks?.length ? n.tasks : [n.task]} onTask={onTask} onOnly={onOnly} />
      <span className="news-title"><Linked text={n.title} onTask={onTask} /></span>
      <span className="news-word">{n.word ?? k.word}</span>
      {n.why && (n.tone === 'bad' || n.tone === 'warn') && (
        <span className="news-more" title={n.why}>
          <Linked text={n.why} onTask={onTask} />
        </span>
      )}
      {lane && (
        <span className="news-more">
          {lane.tryNo === 1 ? 'first try' : `${lane.tryNo} tries`}
          {!!lane.tokens && ` · ${tokensWord(lane.tokens)} tokens`}
        </span>
      )}
      <time>{clock(n.atMs)}</time>
    </p>
  )
}

/* ---------- the composer ---------- */

export function Composer({
  ready,
  busy,
  settings,
  models,
  slash,
  agents,
  history,
  draft = '',
  onDraftChange,
  queueNext,
  resetHistory,
  onSay,
  onOpenSession,
}: {
  ready: boolean
  busy: boolean
  settings: LeadSettings
  models: ModelInfo[]
  slash: SlashItem[]
  agents: Agents
  history: readonly string[]
  draft?: string
  onDraftChange?: (text: string) => void
  queueNext: MutableRefObject<boolean>
  resetHistory: MutableRefObject<(() => void) | null>
  onSay: Say
  onOpenSession?: (req: SessionRequest) => void
}) {
  const aui = useAui()
  const historyState = useRef<InputHistoryState>(INITIAL_INPUT_HISTORY)
  const pendingHydrate = useRef<string | null>(draft ? draft : null)
  const onDraftChangeRef = useRef(onDraftChange)
  onDraftChangeRef.current = onDraftChange

  resetHistory.current = () => {
    historyState.current = INITIAL_INPUT_HISTORY
    pendingHydrate.current = null
    onDraftChangeRef.current?.('')
  }
  const adapter = useMemo(() => slashAdapter([...chatCommands(), ...slash]), [slash])
  const run = (item: TriggerItem) => {
    if (item.type !== 'chat') return
    aui.composer().setText(aui.composer().getState().text.trim())
    runChatCommand(`/${item.id}`, { settings, onSay })
  }
  const composerText = useAuiState(s => s.composer.text)
  const hasAttachments = useAuiState(s => s.composer.attachments.length > 0)
  const empty = !composerText.trim() && !hasAttachments

  useEffect(() => {
    const saved = pendingHydrate.current
    if (!saved) return
    if (aui.composer().getState().text === '') {
      aui.composer().setText(saved)
    } else {
      pendingHydrate.current = null
    }
  }, [aui])

  useEffect(() => {
    if (pendingHydrate.current !== null) {
      if (composerText === '') return
      if (composerText === pendingHydrate.current) {
        pendingHydrate.current = null
        return
      }
      pendingHydrate.current = null
    }
    onDraftChangeRef.current?.(composerText)
  }, [composerText])

  const sendWith = (queue: boolean) => {
    if (!ready || empty) return
    queueNext.current = queue
    aui.composer().send()
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    const slashOpen = Boolean(e.currentTarget.closest?.('.composer')?.querySelector?.('.slash-pop') || e.currentTarget.getAttribute?.('aria-controls'))
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !slashOpen) {
      const textarea = e.currentTarget
      const step = stepInputHistory(historyState.current, history, {
        key: e.key,
        value: textarea.value,
        selectionStart: textarea.selectionStart ?? textarea.value.length,
        selectionEnd: textarea.selectionEnd ?? textarea.value.length,
      })
      historyState.current = step.state
      if (step.handled) {
        e.preventDefault()
        if (step.text !== undefined) {
          pendingHydrate.current = null
          aui.composer().setText(step.text)
          onDraftChangeRef.current?.(step.text)
          const pos = step.caret ?? step.text.length
          const place = () => {
            if (typeof document === 'undefined' || document.activeElement === textarea) textarea.setSelectionRange?.(pos, pos)
          }
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(place)
          else place()
        }
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) queueNext.current = e.altKey && busy
    // the slash menu takes Escape for itself while it is open
    if (e.key === 'Escape' && busy && !slashOpen) {
      e.preventDefault()
      tell({ type: 'lead-stop' })
    }
  }
  const inClaude = boundClient() === 'claude'
  return (
    <ComposerPrimitive.Root className="composer">
      <ComposerPrimitive.TriggerPopoverRoot>
        <ComposerPrimitive.TriggerPopover char="/" adapter={adapter} className="slash-pop menu" aria-label="Commands and skills">
          <ComposerPrimitive.TriggerPopover.Action formatter={formatter} onExecute={run} />
          <ComposerPrimitive.TriggerPopoverItems>{items => <SlashList items={items} />}</ComposerPrimitive.TriggerPopoverItems>
        </ComposerPrimitive.TriggerPopover>
        <div className="composer-box">
          <div className="composer-pictures">
            <ComposerPrimitive.Attachments>{() => <Picture />}</ComposerPrimitive.Attachments>
          </div>
          <label className="sr" htmlFor="composer">
            Message the lead
          </label>
          <ComposerPrimitive.Input
            id="composer"
            className="composer-input"
            rows={1}
            maxRows={12}
            submitMode="enter"
            onKeyDown={keys}
            placeholder={busy ? 'Add to what the lead is doing…' : settings.mode === 'plan' ? 'Ask the lead to plan something (it changes no files)' : 'Tell the lead what you want next, / for commands and skills'}
          />
          <div className="composer-bar">
            {/* T-2081: Claude Code's lead is steered in its terminal, so its page offers none of these (as chatCommands) */}
            {!inClaude && <LeadMode settings={settings} />}
            {!inClaude && <ModelPicker settings={settings} models={models} agents={agents} />}
            <ComposerPrimitive.AddAttachment className="icon-btn" aria-label="Add a picture" title="Add a picture (or paste one)">
              <Icon name="file-media" />
            </ComposerPrimitive.AddAttachment>
            {!inClaude && (
              <button
                type="button"
                className="chip"
                data-action="lead-session"
                onClick={() => (onOpenSession ? onOpenSession(leadSessionRequest(busy)) : openLeadSession())}
                title="Open the lead's full conversation and tool session"
              >
                <Icon name="comment-discussion" />
                <span>Lead session</span>
              </button>
            )}
            <span className="gap" />
            <div className="composer-actions">
              {busy ? (
                <>
                  <button
                    type="button"
                    className="composer-btn secondary"
                    data-action="queue"
                    disabled={!ready || empty}
                    onClick={() => sendWith(true)}
                    title="Queue: send after the lead's turn ends (Alt+Enter)"
                    aria-label="Queue message"
                  >
                    <Icon name="clock" />
                    <span className="composer-btn-word">Queue</span>
                  </button>
                  <button
                    type="button"
                    className="composer-btn primary"
                    data-action="steer"
                    disabled={!ready || empty}
                    onClick={() => sendWith(false)}
                    title="Steer: send into the lead's running turn (Enter)"
                    aria-label="Steer the lead"
                  >
                    <Icon name="send" />
                    <span className="composer-btn-word">Steer</span>
                  </button>
                  <button
                    type="button"
                    className="composer-btn secondary composer-stop"
                    data-action="stop"
                    onClick={() => tell({ type: 'lead-stop' })}
                    title="Stop the lead (Esc)"
                    aria-label="Stop the lead"
                  >
                    <Icon name="debug-stop" />
                  </button>
                </>
              ) : (
                <ComposerPrimitive.Send className="send" data-action="send" disabled={!ready || empty} title="Send (Enter)" aria-label="Send">
                  <Icon name="arrow-up" />
                </ComposerPrimitive.Send>
              )}
            </div>
          </div>
        </div>
      </ComposerPrimitive.TriggerPopoverRoot>
    </ComposerPrimitive.Root>
  )
}
