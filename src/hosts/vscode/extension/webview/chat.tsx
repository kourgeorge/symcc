// The lead chat on the Now page: the stream (the lead's conversation and the board's news as one timeline) and the box
// to write to the lead, on assistant-ui's building blocks: its runtime over the chat the extension keeps, its thread
// viewport, composer, slash popover and picture attachments. It reads like VS Code's own chat: the owner's messages
// with a "You" avatar header in a distinctly tinted, focus-accented request bubble, the lead's answers on the open
// canvas under a "Lead" header with its work folded run by run ("Thought for 3s", "Ran 3 commands"), and board notes
// and events in quieter side-surface rails. While the lead works, Enter steers into its running turn,
// Alt+Enter queues it for after, Esc stops it, and the composer bar exposes explicit Queue, Steer, and Stop buttons;
// ArrowUp/ArrowDown recalls previous owner messages while keeping multiline cursor movement and any in-progress draft intact.
import { Fragment, createContext, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react'
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type AttachmentAdapter,
  type DirectiveFormatter,
  type ThreadMessageLike,
  type TriggerAdapter,
  type TriggerItem,
} from '@assistant-ui/react'
import type { AgentChoice, ChatImage, ChatItem, LeadSettings, ModelInfo, PanelLane, PanelNews, PanelReportResult, PanelStep, SlashItem } from '../../protocol'
import { LEAD_AGENT, turnSteps } from '../../steps'
import { ask, tell } from './bridge'
import { modelGroups } from './models'
import { Icon, Linked, Mark, Markdown, clock, dayWord, duration, tokensWord, useNow } from './parts'
import { leadSessionRequest, stepGroups, stepIcon, toolsWords, type SessionRequest, type StepGroup } from './session'

type Say = (text: string, bad?: boolean) => void

const ALL_CLEAR = ['All clear. Nothing running or waiting.', 'Tell the lead what you want next.'] as const

/* ---------- the stream as assistant-ui messages ---------- */

/** What a message of the stream is: a chat line, a line of the board's news, or the lead's running turn. */
type Row = ({ kind: 'chat'; item: ChatItem } | { kind: 'news'; news: PanelNews; lane?: PanelLane } | { kind: 'live'; steps: PanelStep[] }) & { day?: string }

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

type Ctx = { onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }
const ChatCtx = createContext<Ctx>({ onTask: () => undefined })

export type LeadChatProps = {
  chat: ChatItem[]
  news: PanelNews[]
  lanes: PanelLane[]
  busy: boolean
  lead: PanelStep[]
  ready: boolean
  settings: LeadSettings
  models: ModelInfo[]
  slash: SlashItem[]
  /** Whose agents symcc can run (serve's list), and which run now. */
  agents: { list: AgentChoice[]; current: string }
  /** Unsubmitted draft text restored across tab switches and webview recreation. */
  draft?: string
  onDraftChange?: (text: string) => void
  onSay: Say
  onTask: (id: string) => void
  onOpenSession?: (req: SessionRequest) => void
}

/** The stream as assistant-ui messages in time order, each with its row (and its day, on the first of a day); the lead's
 *  running turn comes last while it is busy, with `turn`, the steps of that turn only (turnSteps). */
export function streamMessages(chat: readonly ChatItem[], news: readonly PanelNews[], lanes: readonly PanelLane[], busy: boolean, turn: PanelStep[], now: number): ThreadMessageLike[] {
  const lines: { m: ThreadMessageLike; atMs: number; row: Row }[] = [
    ...chat.map(c => ({ m: chatMessage(c), atMs: c.atMs, row: { kind: 'chat', item: c } as Row })),
    ...news.map(n => ({
      m: { id: `news-${n.key}`, role: 'system' as const, content: [{ type: 'text' as const, text: `${n.task} ${n.title}` }], createdAt: new Date(n.atMs) },
      atMs: n.atMs,
      row: { kind: 'news', news: n, ...(n.kind === 'merged' ? { lane: lanes.find(x => x.id === n.task && x.doneMs !== undefined) } : {}) } as Row,
    })),
  ].sort((a, b) => a.atMs - b.atMs)
  // the running turn comes last while the lead is busy: the chat that has the turn's end says it isn't any more
  if (busy) lines.push({ m: { id: 'live-turn', role: 'assistant', content: [{ type: 'text', text: '' }], status: { type: 'running' } }, atMs: Date.now(), row: { kind: 'live', steps: turn } })
  let day = ''
  return lines.map(({ m, atMs, row }) => {
    const d = dayWord(atMs, now)
    const first = d !== day
    day = d
    return { ...m, metadata: { custom: first ? { ...row, day: d } : row } }
  })
}

/** The stream and the composer, as one assistant-ui thread. */
export function LeadChat({ chat, news, lanes, busy, lead, ready, settings, models, slash, agents, draft = '', onDraftChange, onSay, onTask, onOpenSession }: LeadChatProps) {
  const now = useNow(60_000)
  const turn = useMemo(() => liveTurnSteps(chat, lead), [chat, lead])
  const history = useMemo(() => ownerHistory(chat), [chat])
  const queueNext = useRef(false)
  const resetHistory = useRef<(() => void) | null>(null)
  const messages = useMemo(() => streamMessages(chat, news, lanes, busy, turn, now), [chat, news, lanes, busy, turn, now])

  const onNew = async (m: AppendMessage) => {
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
  const ctx = useMemo(() => ({ onTask, onOpenSession }), [onTask, onOpenSession])
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatCtx.Provider value={ctx}>
        <ThreadPrimitive.Root className="thread">
          <ThreadPrimitive.Viewport className="stream" aria-label="The lead and the board" aria-live="polite" aria-relevant="additions">
            <div className="stream-in">
              {!messages.length && (
                <div className="stream-empty">
                  <Mark size={40} />
                  <p>{ALL_CLEAR[0]}</p>
                  <p className="dim">{ALL_CLEAR[1]} It plans the work as tasks, and you see them here as they run and merge.</p>
                </div>
              )}
              <ThreadPrimitive.Messages>{renderMessage}</ThreadPrimitive.Messages>
            </div>
          </ThreadPrimitive.Viewport>
          <Composer ready={ready} busy={busy} settings={settings} models={models} slash={slash} agents={agents} history={history} draft={draft} onDraftChange={onDraftChange} queueNext={queueNext} resetHistory={resetHistory} onSay={onSay} onOpenSession={onOpenSession} />
        </ThreadPrimitive.Root>
      </ChatCtx.Provider>
    </AssistantRuntimeProvider>
  )
}

const renderMessage = () => <OneMessage />

function OneMessage() {
  const r = useAuiState(s => row(s.message))
  if (!r) return null
  const day = r.day ? <p className="day">{r.day}</p> : null
  return (
    <>
      {day}
      {r.kind === 'news' ? <NewsLine n={r.news} lane={r.lane} /> : r.kind === 'live' ? <LiveTurn steps={r.steps} /> : <ChatLine c={r.item} />}
    </>
  )
}

const openLeadSession = () => tell({ type: 'session', agent: LEAD_AGENT, title: "The lead's session" })

export function ChatLine({ c }: { c: ChatItem }) {
  const { onTask } = useContext(ChatCtx)
  if (c.who === 'owner')
    return (
      <MessagePrimitive.Root className="msg owner" data-role="owner" data-chat-key={c.key}>
        <div className="bubble">
          <div className="msg-head">
            <span className="msg-avatar" aria-hidden="true">
              <Icon name="account" />
            </span>
            <span className="msg-who">You</span>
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
            <time className="msg-time">{clock(c.atMs)}</time>
          </div>
          <div className="note-body">{c.who === 'error' ? <p><Linked text={c.text} onTask={onTask} /></p> : <Markdown text={c.text} onTask={onTask} />}</div>
        </div>
      </MessagePrimitive.Root>
    )
  }
  const { work, said } = workOf(c.steps ?? [], c.text)
  return (
    <MessagePrimitive.Root className="msg lead" data-role="lead" data-chat-key={c.key}>
      <div className="msg-head">
        <span className="msg-avatar" aria-hidden="true">
          <Mark size={14} />
        </span>
        <span className="msg-who">Lead</span>
        {c.model && <span className="msg-meta">{c.model}</span>}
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
        <span>{words}</span>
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
          <Mark size={14} />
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

/**
 * Compact, theme-native badge for a worker's informational report_result (`done` / `partial` / `blocked`).
 * It is what the worker said, never the task's status: the label always names it as a report
 * ("reported done" in a row, "Worker reported: done" in full), so a running task never looks done.
 */
export function ReportResultBadge({ result, compact = false }: { result?: PanelReportResult; compact?: boolean }) {
  if (!result) return null
  const title = `Worker reported: ${result}`
  return (
    <span className={`result-pill result-${result}${compact ? ' compact' : ''}`} title={title} aria-label={title} data-report-result={result}>
      <Icon name={REPORT_RESULT_ICON[result]} />
      <span className="result-pill-label">{compact ? `reported ${result}` : title}</span>
    </span>
  )
}

export function NewsLine({ n, lane }: { n: PanelNews; lane?: PanelLane }) {
  const { onTask } = useContext(ChatCtx)
  const k = NEWS[n.kind] ?? { icon: 'circle-small', word: n.kind }
  return (
    <p className={`news ${n.tone}`} data-role="board">
      <Icon name={k.icon} />
      <button type="button" className="task-ref" onClick={() => onTask(n.task)}>
        {n.task}
      </button>
      <span className="news-title">{n.title}</span>
      <span className="news-word">{k.word}</span>
      <ReportResultBadge result={n.reportResult} compact />
      {n.why && n.tone === 'bad' && (
        <span className="news-more" title={n.why}>
          {n.why}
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

/* ---------- pictures ---------- */

const readUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

/** A picture as a data URL, made smaller (at most 1600px a side, as JPEG) when it is big. */
async function shrink(file: File): Promise<string> {
  const url = await readUrl(file)
  if (file.size <= 1_500_000) return url
  const img = new Image()
  await new Promise<void>((resolve, reject) => ((img.onload = () => resolve()), (img.onerror = () => reject(new Error("couldn't read the picture"))), (img.src = url)))
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

function imageOf(url: string): ChatImage | undefined {
  const m = /^data:(image\/[\w.+-]+);base64,(.*)$/s.exec(url)
  return m ? { mimeType: m[1]!, data: m[2]! } : undefined
}

const pictures: AttachmentAdapter = {
  accept: 'image/png,image/jpeg,image/gif,image/webp',
  async add({ file }) {
    return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, type: 'image', name: file.name || 'picture', contentType: file.type, file, status: { type: 'requires-action', reason: 'composer-send' } }
  },
  async send(a) {
    return { ...a, status: { type: 'complete' }, content: [{ type: 'image', image: await shrink(a.file) }] }
  },
  async remove() {},
}

function Picture() {
  const file = useAuiState(s => s.attachment.file)
  const name = useAuiState(s => s.attachment.name)
  const [src, setSrc] = useState('')
  useEffect(() => void (file ? readUrl(file).then(setSrc, () => undefined) : undefined), [file])
  const aui = useAui()
  return (
    <div className="picture">
      {src ? <img src={src} alt={name} /> : <Icon name="file-media" />}
      <button type="button" className="picture-remove" aria-label={`Remove ${name}`} title="Remove" onClick={() => void aui.attachment().remove()}>
        <Icon name="close" />
      </button>
    </div>
  )
}

/* ---------- the chat's own commands, the model and the mode ---------- */

const CHAT_COMMANDS: SlashItem[] = [
  { name: 'model', description: "Choose the model the lead's turns run on", kind: 'chat' },
  { name: 'plan', description: 'Plan mode: the lead thinks it through and changes no files', kind: 'chat' },
  { name: 'agent', description: 'Agent mode: the lead works as usual', kind: 'chat' },
  { name: 'summarize', description: "Condense the chat so far, to free the lead's memory", kind: 'chat' },
  { name: 'stop', description: "Stop the lead's running turn", kind: 'chat' },
]

let openModels: (() => void) | undefined

/** Runs one of the chat's own commands (/model, /plan, ...); false when `text` is none of them. */
function runChatCommand(text: string, o: { settings: LeadSettings; onSay: Say }): boolean {
  const name = /^\/(\w+)$/.exec(text.trim())?.[1]
  if (!name || !CHAT_COMMANDS.some(c => c.name === name)) return false
  if (name === 'model') openModels?.()
  else if (name === 'plan' || name === 'agent') {
    tell({ type: 'lead-set', settings: { ...o.settings, mode: name } })
    o.onSay(name === 'plan' ? 'Plan mode: the lead changes no files.' : 'Agent mode: the lead works as usual.')
  } else if (name === 'stop') tell({ type: 'lead-stop' })
  else if (name === 'summarize')
    void ask({ type: 'summarize' }).then(
      () => undefined,
      (err: Error) => o.onSay(err.message, true),
    )
  return true
}

type Params = Record<string, string>
const sameParams = (a: Params, b: Params) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)
const defaultVariant = (m: ModelInfo) => m.variants.find(v => v.isDefault) ?? m.variants[0]
const paramsOf = (s: LeadSettings): Params => Object.fromEntries((s.model?.params ?? []).map(p => [p.id, p.value]))

/** Model `m` with option `id` set to `value`: of its variants with that value, the one that keeps most of `now`. */
function withOption(m: ModelInfo, now: Params, id: string, value: string): Params {
  const fits = m.variants.filter(v => v.params[id] === value)
  const kept = (v: { params: Params }) => Object.entries(v.params).filter(([k, x]) => now[k] === x).length
  return fits.sort((a, b) => kept(b) - kept(a))[0]?.params ?? { ...now, [id]: value }
}

/** The model's name with the options that differ from its default ("Claude Opus 5.5 · Extra High · 1M"). */
function modelLabel(m: ModelInfo, params: Params): string {
  const base = defaultVariant(m)?.params ?? {}
  const more = m.options.filter(o => params[o.id] !== undefined && params[o.id] !== base[o.id]).map(o => o.values.find(v => v.value === params[o.id])?.label)
  return [m.label, ...more.filter(Boolean)].join(' · ')
}

function settingsFor(m: ModelInfo | undefined, params: Params, mode: LeadSettings['mode']): LeadSettings {
  if (!m) return { mode }
  const variant = m.variants.find(v => sameParams(v.params, params))
  const list = Object.entries(params).map(([id, value]) => ({ id, value }))
  return { mode, model: { id: m.id, ...(list.length ? { params: list } : {}), ...(variant?.maxMode ? { maxMode: true } : {}) }, modelLabel: modelLabel(m, params) }
}

/** Closes popover `box` on a click outside it or Escape. */
export function useDismiss(open: boolean, box: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close()
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), close())
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc, true)
    return () => (document.removeEventListener('mousedown', away), document.removeEventListener('keydown', esc, true))
  }, [open, box, close])
}

type Agents = LeadChatProps['agents']

/** A chip of the composer that opens a menu above it, in the editor's menu colours. */
function Chip({ icon, label, title, open, onOpen, children }: { icon: string; label: string; title: string; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, box, () => onOpen(false))
  return (
    <div className="chip-wrap" ref={box}>
      <button type="button" className="chip" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpen(!open)} title={title}>
        <Icon name={icon} />
        <span>{label}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="menu up" role="dialog" aria-label={title}>
          {children}
        </div>
      )}
    </div>
  )
}

function ModelPicker({ settings, models, agents }: { settings: LeadSettings; models: ModelInfo[]; agents: Agents }) {
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  useEffect(() => {
    openModels = () => setOpen(true)
    return () => void (openModels = undefined)
  }, [])
  const show = (o: boolean) => (setOpen(o), o || setFind(''))
  const chosen = models.find(m => m.id === settings.model?.id)
  const params = paramsOf(settings)
  const q = find.trim().toLowerCase()
  const shown = q ? models.filter(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || !!m.provider?.toLowerCase().includes(q)) : models
  // the owner's own models come after the account's, each provider's under its name
  const groups = modelGroups(shown)
  const named = groups.some(g => g.provider)
  const account = agents.list.find(a => a.id === agents.current)?.name ?? 'This account'
  const pick = (m: ModelInfo | undefined) => tell({ type: 'lead-set', settings: settingsFor(m, m ? (defaultVariant(m)?.params ?? {}) : {}, settings.mode) })
  const options = chosen?.options.filter(o => o.values.length > 1) ?? []
  const variant = chosen?.variants.find(v => sameParams(v.params, params))
  return (
    <Chip icon="sparkle" label={settings.modelLabel ?? 'Default model'} title="The model the lead's turns run on" open={open} onOpen={show}>
      <input className="menu-find" type="search" placeholder="Find a model" value={find} onChange={e => setFind(e.target.value)} autoFocus aria-label="Find a model" />
      <ul className="menu-list">
        {!q && (
          <li>
            <button type="button" className="menu-item" aria-current={!settings.model || undefined} onClick={() => pick(undefined)}>
              <span>
                <b>Default model</b>
                <small>The lead's own, from the symcc.leadModel setting</small>
              </span>
              {!settings.model && <Icon name="check" />}
            </button>
          </li>
        )}
        {groups.map(g => (
          <Fragment key={g.provider ?? ''}>
            {named && (
              <li className="menu-group" role="presentation">
                {g.provider ?? account}
              </li>
            )}
            {g.models.map(m => (
              <li key={m.id}>
                <button type="button" className="menu-item" aria-current={m.id === chosen?.id || undefined} onClick={() => pick(m)} title={m.description ?? m.id}>
                  <span>
                    <b>{m.label}</b>
                    {defaultVariant(m)?.maxMode && <em>Max</em>}
                  </span>
                  {m.id === chosen?.id && <Icon name="check" />}
                </button>
              </li>
            ))}
          </Fragment>
        ))}
        {!shown.length && <li className="menu-none">{models.length ? 'No model by that name.' : 'The models show once symcc has listed them.'}</li>}
      </ul>
      {chosen && !!options.length && (
        <div className="menu-options" aria-label={`${chosen.label}'s options`}>
          {options.map(o => (
            <div key={o.id} className="menu-option">
              <span>{o.label}</span>
              <div className="seg" role="radiogroup" aria-label={o.label}>
                {o.values.map(v => {
                  const can = chosen.variants.some(x => x.params[o.id] === v.value)
                  return (
                    <button
                      key={v.value}
                      type="button"
                      role="radio"
                      aria-checked={params[o.id] === v.value}
                      disabled={!can}
                      onClick={() => tell({ type: 'lead-set', settings: settingsFor(chosen, withOption(chosen, params, o.id, v.value), settings.mode) })}
                    >
                      {v.label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {variant?.maxMode && <p className="menu-note">Max mode: this choice costs more per turn.</p>}
        </div>
      )}
      {agents.list.length > 1 && (
        <div className="menu-options" aria-label="Agents">
          <div className="menu-option">
            <span>Agents</span>
            <div className="seg" role="radiogroup" aria-label="Whose agents run the lead and the workers">
              {agents.list.map(a => (
                <button key={a.id} type="button" role="radio" aria-checked={a.id === agents.current} onClick={() => a.id !== agents.current && (tell({ type: 'agents-set', agents: a.id }), show(false))}>
                  {a.name}
                </button>
              ))}
            </div>
          </div>
          <p className="menu-note">symcc restarts with the agents you choose.</p>
        </div>
      )}
    </Chip>
  )
}

const LEAD_MODES: { mode: LeadSettings['mode']; icon: string; name: string; meaning: string }[] = [
  { mode: 'agent', icon: 'person', name: 'Agent', meaning: 'The lead works as usual: it plans tasks and uses its tools' },
  { mode: 'plan', icon: 'list-tree', name: 'Plan', meaning: 'The lead thinks it through and changes no files' },
]

function LeadMode({ settings }: { settings: LeadSettings }) {
  const [open, setOpen] = useState(false)
  const now = LEAD_MODES.find(m => m.mode === settings.mode) ?? LEAD_MODES[0]!
  const set = (mode: LeadSettings['mode']) => (setOpen(false), mode !== settings.mode && tell({ type: 'lead-set', settings: { ...settings, mode } }))
  return (
    <Chip icon={now.icon} label={now.name} title="How the lead's turns run" open={open} onOpen={setOpen}>
      <ul className="menu-list" role="radiogroup" aria-label="How the lead's turns run">
        {LEAD_MODES.map(m => (
          <li key={m.mode}>
            <button type="button" className="menu-item" role="radio" aria-checked={m.mode === settings.mode} onClick={() => set(m.mode)}>
              <Icon name={m.icon} />
              <span>
                <b>{m.name}</b>
                <small>{m.meaning}</small>
              </span>
              {m.mode === settings.mode && <Icon name="check" />}
            </button>
          </li>
        ))}
      </ul>
    </Chip>
  )
}

/* ---------- the composer and its slash menu ---------- */

const GROUP: Record<SlashItem['kind'], string> = { chat: 'This chat', symcc: 'symcc', skill: 'Skills' }
const ORDER: SlashItem['kind'][] = ['chat', 'symcc', 'skill']

const formatter: DirectiveFormatter = {
  serialize: item => (item.type === 'chat' ? '' : `/${item.id}`),
  parse: text => [{ kind: 'text', text }],
}

function slashAdapter(items: readonly SlashItem[]): TriggerAdapter {
  const all: TriggerItem[] = [...items]
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    .map(c => ({ id: c.name, type: c.kind, label: `/${c.name}`, description: c.description, metadata: { ...(c.hint ? { hint: c.hint } : {}), ...(c.scope ? { scope: c.scope } : {}) } }))
  return {
    categories: () => [],
    categoryItems: () => [],
    search: query => {
      const q = query.toLowerCase()
      if (!q) return all
      const starts = all.filter(i => i.id.toLowerCase().startsWith(q))
      const has = all.filter(i => !starts.includes(i) && (i.id.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q)))
      return [...starts, ...has]
    },
  }
}

function SlashList({ items }: { items: readonly TriggerItem[] }) {
  if (!items.length) return <p className="menu-none">No command or skill by that name.</p>
  return (
    <>
      {items.map((it, i) => (
        <div key={it.id} className="slash-row">
          {(i === 0 || items[i - 1]!.type !== it.type) && <p className="menu-group">{GROUP[it.type as SlashItem['kind']] ?? it.type}</p>}
          <ComposerPrimitive.TriggerPopoverItem item={it} index={i} className="slash-item" title={it.description}>
            <code>{it.label}</code>
            {typeof it.metadata?.hint === 'string' && <span className="slash-hint">{it.metadata.hint}</span>}
            <span className="slash-what">{it.description}</span>
            {it.metadata?.scope === 'user' && <span className="slash-scope">yours</span>}
          </ComposerPrimitive.TriggerPopoverItem>
        </div>
      ))}
    </>
  )
}

export type InputHistoryState = {
  /** Index into `history` (0 = oldest, length - 1 = newest), or null when not browsing history. */
  index: number | null
  /** In-progress draft captured when history browsing started. */
  draft: string
  /** Exact text placed in the input by the last history recall, to detect user edits. */
  recalled: string | null
}

export const INITIAL_INPUT_HISTORY: InputHistoryState = { index: null, draft: '', recalled: null }

/** Submitted owner messages in chronological order (oldest first), skipping blank and consecutive duplicates. */
export function ownerHistory(chat: readonly ChatItem[]): string[] {
  const out: string[] = []
  for (const c of chat) {
    if (c.who !== 'owner') continue
    if (!c.text.trim()) continue
    if (out[out.length - 1] === c.text) continue
    out.push(c.text)
  }
  return out
}

const onFirstLine = (value: string, caret: number) => !value.slice(0, caret).includes('\n')
const onLastLine = (value: string, caret: number) => !value.slice(caret).includes('\n')
const firstLineEnd = (value: string) => {
  const nl = value.indexOf('\n')
  return nl === -1 ? value.length : nl
}

export type InputHistoryStep =
  | { handled: false; state: InputHistoryState }
  | { handled: true; state: InputHistoryState; text?: string; caret?: number }

/**
 * Pure step for ArrowUp/ArrowDown composer history navigation.
 * Recalls previous/next submitted owner messages while preserving an in-progress draft, and leaves normal multiline
 * cursor movement intact whenever a selection is active or the caret is not on the relevant first/last line.
 */
export function stepInputHistory(
  state: InputHistoryState,
  history: readonly string[],
  input: { key: 'ArrowUp' | 'ArrowDown'; value: string; selectionStart: number; selectionEnd: number },
): InputHistoryStep {
  if (input.selectionStart !== input.selectionEnd) return { handled: false, state }
  const active: InputHistoryState = state.index !== null && input.value !== state.recalled ? INITIAL_INPUT_HISTORY : state

  if (input.key === 'ArrowUp') {
    if (!onFirstLine(input.value, input.selectionStart)) return { handled: false, state: active }
    if (!history.length) return { handled: false, state: active }
    if (active.index === null) {
      const idx = history.length - 1
      const text = history[idx]!
      return { handled: true, state: { index: idx, draft: input.value, recalled: text }, text, caret: firstLineEnd(text) }
    }
    const clamped = Math.min(active.index, history.length - 1)
    if (clamped <= 0) {
      const text = history[0]!
      if (text === input.value) return { handled: true, state: { ...active, index: 0, recalled: text } }
      return { handled: true, state: { index: 0, draft: active.draft, recalled: text }, text, caret: firstLineEnd(text) }
    }
    const idx = clamped - 1
    const text = history[idx]!
    return { handled: true, state: { index: idx, draft: active.draft, recalled: text }, text, caret: firstLineEnd(text) }
  }

  if (active.index === null) return { handled: false, state: active }
  if (!onLastLine(input.value, input.selectionEnd)) return { handled: false, state: active }
  if (active.index >= history.length - 1) {
    const text = active.draft
    return { handled: true, state: INITIAL_INPUT_HISTORY, text, caret: text.length }
  }
  const idx = active.index + 1
  const text = history[idx]!
  return { handled: true, state: { index: idx, draft: active.draft, recalled: text }, text, caret: text.length }
}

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
  const adapter = useMemo(() => slashAdapter([...CHAT_COMMANDS, ...slash]), [slash])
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
            <LeadMode settings={settings} />
            <ModelPicker settings={settings} models={models} agents={agents} />
            <ComposerPrimitive.AddAttachment className="icon-btn" aria-label="Add a picture" title="Add a picture (or paste one)">
              <Icon name="file-media" />
            </ComposerPrimitive.AddAttachment>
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
                    <Icon name="history" />
                    <span>Queue</span>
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
                    <Icon name="debug-step-into" />
                    <span>Steer</span>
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
