// What an agent is doing: its steps (what it said, thought and ran) as the engine streams them, newest last, and the
// structured conversation/session viewer that renders both task and lead sessions in-panel (with raw Markdown optional).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem, PanelSession, PanelStep, PanelTask } from '../../protocol'
import { LEAD_AGENT, isTurnStart, sessionMarkdown } from '../../steps'
import { tell } from './bridge'
import { FileLink, Icon, Linked, Mark, Markdown, clock, duration, pathOf } from './parts'
import './session.css'

const TOOL_ICON: [RegExp, string][] = [
  [/shell|terminal|bash|command/i, 'terminal'],
  [/edit|write|replace|patch|create/i, 'edit'],
  [/read|view|open/i, 'file'],
  [/grep|glob|search|find|^ls$|list/i, 'search'],
  [/web|fetch|url/i, 'globe'],
  [/delete|remove/i, 'trash'],
  [/symcc|board|task|todo/i, 'checklist'],
]

const STATUS_WORD: Record<string, string> = { running: 'started a turn', finished: 'finished its turn', error: 'stopped on an error', cancelled: 'was stopped', expired: 'ran out of time', creating: 'is starting' }

const toolIcon = (s: PanelStep) => TOOL_ICON.find(([re]) => re.test(s.tool ?? ''))?.[1] ?? 'tools'

export const stepIcon = (s: PanelStep) => (s.kind === 'tool' ? (s.status === 'error' ? 'error' : toolIcon(s)) : s.kind === 'thinking' ? 'lightbulb' : s.kind === 'text' ? 'comment' : 'pulse')

/** A run of one kind of step in a turn: thinking, tool calls, or what the agent said between them. */
export type StepGroup = { kind: 'thought' | 'tools' | 'said'; steps: PanelStep[] }

/** A turn's steps as runs, the way Cursor's chat shows them: "Thought for 12s", "Ran 3 commands", its words. */
export function stepGroups(steps: readonly PanelStep[]): StepGroup[] {
  const out: StepGroup[] = []
  for (const s of steps) {
    if (s.kind === 'status') continue
    const kind = s.kind === 'thinking' ? 'thought' : s.kind === 'tool' ? 'tools' : 'said'
    const last = out[out.length - 1]
    if (last?.kind === kind) last.steps.push(s)
    else out.push({ kind, steps: [s] })
  }
  return out
}

const TOOL_WORDS: Record<string, [string, string, string]> = {
  terminal: ['ran', 'command', 'commands'],
  edit: ['edited', 'file', 'files'],
  file: ['read', 'file', 'files'],
  search: ['ran', 'search', 'searches'],
  globe: ['fetched', 'page', 'pages'],
  trash: ['deleted', 'file', 'files'],
  checklist: ['used', 'board tool', 'board tools'],
  tools: ['used', 'tool', 'tools'],
}

/** What a run of tool calls did ("Ran 2 commands, read 3 files"); while one runs, that one ("Running npm test"). */
export function toolsWords(steps: readonly PanelStep[], live: boolean): string {
  const running = live ? steps.findLast(s => s.status === 'running') : undefined
  if (running) return `${running.tool ?? 'tool'}: ${flat(running.text)}`
  const counts = new Map<string, number>()
  for (const s of steps) counts.set(toolIcon(s), (counts.get(toolIcon(s)) ?? 0) + 1)
  const parts = [...counts].map(([icon, n]) => {
    const [verb, one, many] = TOOL_WORDS[icon] ?? TOOL_WORDS.tools!
    return `${verb} ${n} ${n === 1 ? one : many}`
  })
  const failed = steps.filter(s => s.status === 'error').length
  const text = parts.join(', ') + (failed ? ` (${failed} failed)` : '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const flat = (t: string) => t.replace(/\s+/g, ' ').trim()
const tail = (t: string, n = 160) => (t.length > n ? `…${t.slice(-n)}` : t)
const preview = (t: string, n = 120) => {
  const clean = flat(t)
  return clean.length > n ? `${clean.slice(0, n - 1)}…` : clean
}

/** Step `s` in one line: what ran ("shell: npm test"), else the newest of what was said or thought. */
export function stepWords(s: PanelStep): string {
  if (s.kind === 'tool') return `${s.tool ?? 'tool'}: ${flat(s.text)}`
  if (s.kind === 'thinking') return `thinking: ${tail(flat(s.text))}`
  if (s.kind === 'text') return tail(flat(s.text))
  return STATUS_WORD[s.text] ?? s.text
}

/** The step to show for an agent now: its newest, a turn's start or end only when nothing else came since. */
export const latestStep = (steps: readonly PanelStep[] | undefined): PanelStep | undefined => {
  if (!steps?.length) return undefined
  const last = steps[steps.length - 1]!
  if (last.kind !== 'status' || last.text !== 'running') return last
  return steps.length > 1 ? steps[steps.length - 2] : last
}

const seconds = (atMs: number) => new Date(atMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function StepItem({ s }: { s: PanelStep }) {
  if (s.kind === 'status')
    return (
      <li className="step status">
        <span>{STATUS_WORD[s.text] ?? s.text}</span>
        <time>{seconds(s.atMs)}</time>
      </li>
    )
  return (
    <li className={`step ${s.kind}${s.status ? ` ${s.status}` : ''}`}>
      <Icon name={s.kind === 'tool' && s.status === 'running' ? 'loading' : stepIcon(s)} />
      {s.kind === 'tool' ? (
        <p>
          <b>{s.tool}</b> <code>{s.text || '(no arguments)'}</code>
        </p>
      ) : (
        <p>{s.text.trim()}</p>
      )}
      <time>{seconds(s.atMs)}</time>
    </li>
  )
}

/** The newest `max` steps, kept scrolled to the newest while the reader stays at the bottom. */
export function StepList({ steps, max = 40, label }: { steps: readonly PanelStep[]; max?: number; label: string }) {
  const box = useRef<HTMLOListElement>(null)
  const stuck = useRef(true)
  const shown = steps.slice(-max)
  const last = shown[shown.length - 1]
  useLayoutEffect(() => {
    const el = box.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [shown.length, last?.text, last?.status])
  const onScroll = () => {
    const el = box.current
    if (el) stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
  }
  return (
    <ol className="steps" ref={box} onScroll={onScroll} aria-label={label}>
      {steps.length > shown.length && <li className="step status">{steps.length - shown.length} earlier steps in the full session</li>}
      {shown.map((s, i) => (
        <StepItem key={`${s.atMs}-${i}`} s={s} />
      ))}
    </ol>
  )
}

/** Which session the structured SessionViewer should open (a task try or the lead's conversation). */
export type SessionRequest = {
  agent: string
  title: string
  taskId?: string
  taskTitle?: string
  label?: string
  siblings?: PanelSession[]
  running?: boolean
}

export const taskSessionRequest = (task: Pick<PanelTask, 'id' | 'title'> & { sessions?: PanelSession[] }, s: PanelSession): SessionRequest => ({
  agent: s.agent,
  title: `${task.id} ${task.title}: ${s.label}`,
  taskId: task.id,
  taskTitle: task.title,
  label: s.label,
  ...(task.sessions?.length ? { siblings: task.sessions } : {}),
  ...(s.running ? { running: true } : {}),
})

export const leadSessionRequest = (running = false): SessionRequest => ({
  agent: LEAD_AGENT,
  title: 'Lead session',
  ...(running ? { running: true } : {}),
})

/** Opens an agent's session as raw Markdown in an editor tab (the optional source view). */
export const openSession = (task: Pick<PanelTask, 'id' | 'title'>, s: PanelSession) => tell({ type: 'session', agent: s.agent, title: `${task.id} ${task.title}: ${s.label}` })

/** A task's newest session: its live steps, the full session one click away, and the earlier tries' sessions. */
export function TaskSession({ task, steps, onOpenSession }: { task: PanelTask; steps: Record<string, PanelStep[]>; onOpenSession?: (req: SessionRequest) => void }) {
  const [first, ...older] = task.sessions
  if (!first) return null
  const list = steps[first.agent] ?? []
  const open = (s: PanelSession) => (onOpenSession ? onOpenSession(taskSessionRequest(task, s)) : openSession(task, s))
  return (
    <section className="task-session" aria-label={`What the agent of ${task.id} did`}>
      <div className="session-head">
        <h4>
          {first.running ? 'Working now' : 'Last agent'} <span>{first.label}</span>
        </h4>
        <button type="button" className="link" onClick={() => open(first)}>
          <Icon name="comment-discussion" /> Open the full session
        </button>
      </div>
      {list.length ? (
        <StepList steps={list} label={`${first.label}: its steps`} />
      ) : (
        <p className="empty">{first.running ? 'Nothing yet. Its steps show here as it works.' : 'Its steps are in the full session.'}</p>
      )}
      {!!older.length && (
        <p className="session-older">
          Earlier:
          {older.map(s => (
            <button key={s.agent} type="button" className="link" onClick={() => open(s)}>
              {s.label}
            </button>
          ))}
        </p>
      )}
    </section>
  )
}

/* ---------- structured session / conversation model and viewer ---------- */

export type SessionBlock =
  | { kind: 'thinking'; text: string; atMs: number }
  | { kind: 'tools'; steps: PanelStep[]; atMs: number }
  | { kind: 'text'; text: string; atMs: number }
  | { kind: 'status'; text: string; atMs: number }

export type SessionOwnerPrompt = {
  text: string
  atMs: number
  pictures?: number
}

export type SessionTurn = {
  index: number
  startMs?: number
  endMs?: number
  status?: string
  model?: string
  ownerPrompt?: SessionOwnerPrompt
  blocks: SessionBlock[]
}

export type SessionSummary = {
  turns: number
  tools: number
  failedTools: number
  thoughts: number
  messages: number
  durationMs: number | null
}

function pushBlock(blocks: SessionBlock[], s: PanelStep) {
  const last = blocks[blocks.length - 1]
  if (s.kind === 'thinking') {
    if (last?.kind === 'thinking') last.text = `${last.text}\n${s.text}`
    else blocks.push({ kind: 'thinking', text: s.text, atMs: s.atMs })
    return
  }
  if (s.kind === 'tool') {
    if (last?.kind === 'tools') last.steps.push(s)
    else blocks.push({ kind: 'tools', steps: [s], atMs: s.atMs })
    return
  }
  if (s.kind === 'text') {
    if (last?.kind === 'text') last.text += s.text
    else blocks.push({ kind: 'text', text: s.text, atMs: s.atMs })
    return
  }
  blocks.push({ kind: 'status', text: s.text, atMs: s.atMs })
}

/**
 * Structures raw session steps into chronological conversation turns while preserving every step's content.
 * For the lead session, attaches matching owner prompts from `chat` (or synthesizes turns from `chat` when no
 * step log was recorded yet).
 */
export function buildSessionTurns(steps: readonly PanelStep[], opts?: { isLead?: boolean; chat?: readonly ChatItem[] }): SessionTurn[] {
  const turns: SessionTurn[] = []
  let current: SessionTurn | null = null

  for (const s of steps) {
    if (isTurnStart(s)) {
      if (current && current.status === 'running') current.status = undefined
      current = { index: turns.length + 1, startMs: s.atMs, endMs: s.atMs, status: 'running', blocks: [] }
      turns.push(current)
      continue
    }
    if (!current) {
      current = { index: turns.length + 1, startMs: s.atMs, endMs: s.atMs, blocks: [] }
      turns.push(current)
    }
    current.endMs = s.atMs
    if (s.kind === 'status') current.status = s.text
    pushBlock(current.blocks, s)
  }

  // Fallback for the lead session when no saved/in-memory steps exist yet: render the lead chat turns directly.
  if (!turns.length && opts?.isLead && opts.chat?.length) {
    let pendingOwner: SessionOwnerPrompt | undefined
    for (const item of opts.chat) {
      if (item.who === 'owner') {
        if (pendingOwner) {
          turns.push({ index: turns.length + 1, startMs: pendingOwner.atMs, endMs: pendingOwner.atMs, ownerPrompt: pendingOwner, blocks: [] })
        }
        const pics = item.images?.length || item.pictures
        pendingOwner = { text: item.text, atMs: item.atMs, ...(pics ? { pictures: pics } : {}) }
        continue
      }
      const blocks: SessionBlock[] = []
      if (item.steps?.length) {
        for (const st of item.steps) {
          if (!isTurnStart(st)) pushBlock(blocks, st)
        }
      }
      if (item.text) {
        const hasText = blocks.some(b => b.kind === 'text')
        if (!hasText) {
          blocks.push(item.who === 'lead' ? { kind: 'text', text: item.text, atMs: item.atMs } : { kind: 'status', text: item.text, atMs: item.atMs })
        }
      }
      const startMs = pendingOwner?.atMs ?? item.steps?.[0]?.atMs ?? item.atMs
      turns.push({
        index: turns.length + 1,
        startMs,
        endMs: item.atMs,
        ...(item.who === 'error' ? { status: 'error' } : {}),
        ...(item.model ? { model: item.model } : {}),
        ...(pendingOwner ? { ownerPrompt: pendingOwner } : {}),
        blocks,
      })
      pendingOwner = undefined
    }
    if (pendingOwner) {
      turns.push({ index: turns.length + 1, startMs: pendingOwner.atMs, endMs: pendingOwner.atMs, ownerPrompt: pendingOwner, blocks: [] })
    }
    return turns
  }

  // Attach matching owner prompts to lead turns by timestamp order without dropping any recorded step.
  if (opts?.isLead && opts.chat?.length && turns.length) {
    const owners = opts.chat.filter(c => c.who === 'owner')
    const replies = opts.chat.filter(c => c.who === 'lead' && c.model)
    let oi = 0
    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i]!
      const start = turn.startMs ?? 0
      const nextStart = turns[i + 1]?.startMs ?? Number.POSITIVE_INFINITY
      let matched: ChatItem | undefined
      while (oi < owners.length && owners[oi]!.atMs <= start + 1000) {
        matched = owners[oi]!
        oi++
      }
      if (matched) {
        const pics = matched.images?.length || matched.pictures
        turn.ownerPrompt = { text: matched.text, atMs: matched.atMs, ...(pics ? { pictures: pics } : {}) }
      }
      const reply = replies.find(r => r.atMs >= start && r.atMs <= nextStart)
      if (reply?.model) turn.model = reply.model
    }
  }

  return turns
}

export function summarizeSession(turns: readonly SessionTurn[], steps: readonly PanelStep[]): SessionSummary {
  let tools = 0
  let failedTools = 0
  let thoughts = 0
  let messages = 0
  for (const t of turns) {
    for (const b of t.blocks) {
      if (b.kind === 'thinking') thoughts++
      else if (b.kind === 'text' && b.text.trim()) messages++
      else if (b.kind === 'tools') {
        tools += b.steps.length
        failedTools += b.steps.filter(s => s.status === 'error').length
      }
    }
  }
  const firstMs = steps[0]?.atMs ?? turns[0]?.startMs
  const lastMs = steps[steps.length - 1]?.atMs ?? turns[turns.length - 1]?.endMs
  const durationMs = firstMs !== undefined && lastMs !== undefined && lastMs >= firstMs ? lastMs - firstMs : null
  return { turns: turns.length, tools, failedTools, thoughts, messages, durationMs }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function ToolCallRow({ step }: { step: PanelStep }) {
  const arg = step.text.trim()
  const file = arg && !arg.includes('\n') ? pathOf(arg) : null
  const icon = step.status === 'running' ? 'loading' : stepIcon(step)
  return (
    <li className={`session-tool-row${step.status ? ` is-${step.status}` : ''}`}>
      <div className="session-tool-head">
        <Icon name={icon} />
        <span className="session-tool-name">{step.tool || 'tool'}</span>
        {step.status === 'error' && <span className="session-pill is-bad">failed</span>}
        {step.status === 'running' && <span className="session-pill is-run">running</span>}
        <time className="session-time">{seconds(step.atMs)}</time>
      </div>
      <div className="session-tool-arg">
        {file ? (
          <FileLink file={file}>
            <code>{arg}</code>
          </FileLink>
        ) : (
          <code>{arg || '(no arguments)'}</code>
        )}
      </div>
    </li>
  )
}

function SessionTurnCard({
  turn,
  isLead,
  totalTurns,
  expandAll,
  onTask,
}: {
  turn: SessionTurn
  isLead: boolean
  totalTurns: number
  expandAll: boolean
  onTask: (id: string) => void
}) {
  const turnDur = turn.startMs !== undefined && turn.endMs !== undefined && turn.endMs > turn.startMs ? duration(turn.endMs - turn.startMs) : ''
  const isRunning = turn.status === 'running' || turn.blocks.some(b => b.kind === 'tools' && b.steps.some(s => s.status === 'running'))
  const isError = turn.status === 'error'
  return (
    <article className={`session-turn${isRunning ? ' is-running' : ''}${isError ? ' is-error' : ''}`} data-session-turn={turn.index}>
      {turn.ownerPrompt && (
        <div className="session-owner">
          <div className="session-turn-head">
            <span className="session-avatar is-owner">
              <Icon name="account" />
            </span>
            <span className="session-who">You</span>
            {turn.ownerPrompt.pictures ? (
              <span className="session-meta">
                <Icon name="file-media" /> {plural(turn.ownerPrompt.pictures, 'picture')}
              </span>
            ) : null}
            <time className="session-time">{clock(turn.ownerPrompt.atMs)}</time>
          </div>
          <div className="session-turn-body">
            <div className="bubble">
              <p className="said">
                <Linked text={turn.ownerPrompt.text} onTask={onTask} />
              </p>
            </div>
          </div>
        </div>
      )}

      {(turn.blocks.length > 0 || !turn.ownerPrompt) && (
        <div className="session-agent">
          <div className="session-turn-head">
            <span className={`session-avatar${isLead ? ' is-lead' : ' is-worker'}`}>
              {isLead ? <Mark size={13} /> : <Icon name={isRunning ? 'loading' : 'tools'} />}
            </span>
            <span className="session-who">{isLead ? 'Lead' : 'Worker'}</span>
            {totalTurns > 1 && <span className="tag">Turn {turn.index}</span>}
            {turn.model && <span className="session-meta">{turn.model}</span>}
            {turnDur && <span className="session-meta">{turnDur}</span>}
            {isRunning && <span className="session-pill is-run">running</span>}
            {isError && <span className="session-pill is-bad">error</span>}
            {turn.startMs !== undefined && <time className="session-time">{clock(turn.startMs)}</time>}
          </div>

          <div className="session-turn-body">
            {turn.blocks.map((block, i) => {
              if (block.kind === 'thinking') {
                return (
                  <details key={`think-${i}-${expandAll}`} className="session-fold is-thinking" open={expandAll}>
                    <summary>
                      <Icon name="chevron-right" />
                      <Icon name="lightbulb" />
                      <span className="session-fold-label">Thought</span>
                      <span className="session-fold-preview">{preview(block.text)}</span>
                      <time className="session-time">{seconds(block.atMs)}</time>
                    </summary>
                    <div className="session-thinking-body">
                      <p className="said">
                        <Linked text={block.text.trim()} onTask={onTask} />
                      </p>
                    </div>
                  </details>
                )
              }
              if (block.kind === 'tools') {
                const live = block.steps.some(s => s.status === 'running')
                const hasError = block.steps.some(s => s.status === 'error')
                const openTools = expandAll || live || hasError
                return (
                  <details key={`tools-${i}-${openTools}`} className={`session-fold is-tools${hasError ? ' has-error' : ''}`} open={openTools}>
                    <summary>
                      <Icon name="chevron-right" />
                      <Icon name={live ? 'loading' : hasError ? 'error' : 'tools'} />
                      <span className="session-fold-label">{toolsWords(block.steps, live)}</span>
                      <time className="session-time">{seconds(block.atMs)}</time>
                    </summary>
                    <ul className="session-tools-list">
                      {block.steps.map((s, j) => (
                        <ToolCallRow key={`${s.callId ?? s.atMs}-${j}`} step={s} />
                      ))}
                    </ul>
                  </details>
                )
              }
              if (block.kind === 'text') {
                return (
                  <div key={`text-${i}`} className="session-message">
                    <Markdown text={block.text} onTask={onTask} />
                  </div>
                )
              }
              return (
                <p key={`status-${i}`} className={`session-status${block.text === 'error' ? ' is-bad' : ''}`}>
                  <Icon name={block.text === 'error' ? 'error' : block.text === 'finished' ? 'pass' : 'pulse'} />
                  <span>{STATUS_WORD[block.text] ?? block.text}</span>
                  <time className="session-time">{seconds(block.atMs)}</time>
                </p>
              )
            })}
            {!turn.blocks.length && <p className="empty">Waiting for the agent…</p>}
          </div>
        </div>
      )}
    </article>
  )
}

export type SessionViewerProps = {
  session: SessionRequest
  steps: readonly PanelStep[]
  source: 'file' | 'memory' | 'empty'
  loading: boolean
  error?: string
  chat?: readonly ChatItem[]
  onClose: () => void
  onSelectSession: (req: SessionRequest) => void
  onTask: (id: string) => void
}

/** Structured conversation view for any task session or the lead's session, with an optional raw Markdown source view. */
export function SessionViewer({ session, steps, source, loading, error, chat, onClose, onSelectSession, onTask }: SessionViewerProps) {
  const [raw, setRaw] = useState(false)
  const [expandAll, setExpandAll] = useState(false)
  const [copied, setCopied] = useState(false)
  const isLead = session.agent === LEAD_AGENT

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const turns = useMemo(() => buildSessionTurns(steps, { isLead, chat }), [steps, isLead, chat])
  const summary = useMemo(() => summarizeSession(turns, steps), [turns, steps])
  const markdown = useMemo(() => (raw ? sessionMarkdown(session.title, steps) : ''), [raw, session.title, steps])
  const hasFoldables = summary.tools > 0 || summary.thoughts > 0

  const copyRaw = () => {
    const text = sessionMarkdown(session.title, steps)
    void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
  }

  return (
    <div className="page session-view" data-session-agent={session.agent}>
      <header className="session-bar">
        <button type="button" className="session-back" data-action="session-back" onClick={onClose} title="Back (Esc)">
          <Icon name="arrow-left" />
          <span>Back</span>
        </button>

        <div className="session-title">
          <Icon name={session.running ? 'loading' : isLead ? 'comment-discussion' : 'tools'} />
          {session.taskId ? (
            <>
              <button type="button" className="task-ref" onClick={() => onTask(session.taskId!)}>
                {session.taskId}
              </button>
              <span className="session-heading"><Linked text={session.taskTitle || session.title} /></span>
              {session.label && <span className="tag">{session.label}</span>}
            </>
          ) : (
            <span className="session-heading"><Linked text={session.title} /></span>
          )}
          {session.running && <span className="session-pill is-run">live</span>}
        </div>

        <span className="gap" />

        <div className="session-controls">
          {!raw && hasFoldables && (
            <button type="button" className="chip" data-action="session-expand-all" aria-pressed={expandAll} onClick={() => setExpandAll(v => !v)}>
              <Icon name={expandAll ? 'collapse-all' : 'expand-all'} />
              <span>{expandAll ? 'Collapse work' : 'Expand all'}</span>
            </button>
          )}
          <button
            type="button"
            className={`chip${raw ? ' is-active' : ''}`}
            data-action="session-raw-toggle"
            aria-pressed={raw}
            onClick={() => setRaw(v => !v)}
            title="Switch between the structured conversation view and raw Markdown source"
          >
            <Icon name={raw ? 'comment-discussion' : 'markdown'} />
            <span>{raw ? 'Conversation' : 'Raw Markdown'}</span>
          </button>
          {raw && (
            <>
              <button type="button" className="icon-btn" data-action="session-copy-raw" onClick={copyRaw} title={copied ? 'Copied' : 'Copy raw Markdown'} aria-label={copied ? 'Copied' : 'Copy raw Markdown'}>
                <Icon name={copied ? 'check' : 'copy'} />
              </button>
              <button
                type="button"
                className="chip"
                data-action="session-open-raw"
                onClick={() => tell({ type: 'session', agent: session.agent, title: session.title })}
                title="Open raw Markdown in an editor tab"
              >
                <Icon name="go-to-file" />
                <span>Open in editor</span>
              </button>
            </>
          )}
        </div>
      </header>

      <div className="session-subbar">
        <p className="session-stats dim">
          <span>{plural(summary.turns, 'turn')}</span>
          {summary.messages > 0 && <span>{plural(summary.messages, 'reply', 'replies')}</span>}
          {summary.tools > 0 && (
            <span>
              {plural(summary.tools, 'tool call')}
              {summary.failedTools > 0 ? ` (${summary.failedTools} failed)` : ''}
            </span>
          )}
          {summary.thoughts > 0 && <span>{plural(summary.thoughts, 'thought')}</span>}
          {summary.durationMs !== null && summary.durationMs > 0 && <span>{duration(summary.durationMs)}</span>}
          {source === 'file' && <span>saved session</span>}
          {source === 'memory' && <span>in memory</span>}
          {loading && <span>loading…</span>}
        </p>

        {session.siblings && session.siblings.length > 1 && session.taskId && (
          <div className="session-tries" role="group" aria-label="Task sessions">
            {session.siblings.map(s => (
              <button
                key={s.agent}
                type="button"
                className="filter-chip"
                aria-pressed={s.agent === session.agent}
                onClick={() => s.agent !== session.agent && onSelectSession(taskSessionRequest({ id: session.taskId!, title: session.taskTitle ?? '', sessions: session.siblings }, s))}
              >
                {s.label}
                {s.running && <span className="dim"> · live</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="banner bad" role="alert">
          <Icon name="error" />
          <p>Couldn't read the full session: {error}</p>
        </div>
      )}

      {raw ? (
        <div className="session-raw-wrap">
          <pre className="session-raw">
            <code>{markdown}</code>
          </pre>
        </div>
      ) : loading && !turns.length ? (
        <p className="empty session-empty">
          <Icon name="loading" /> Reading the session…
        </p>
      ) : !turns.length ? (
        <p className="empty session-empty">No conversation turns were recorded for this session yet.</p>
      ) : (
        <div className="session-turns" aria-label={session.title}>
          {turns.map(turn => (
            <SessionTurnCard key={turn.index} turn={turn} isLead={isLead} totalTurns={turns.length} expandAll={expandAll} onTask={onTask} />
          ))}
        </div>
      )}
    </div>
  )
}

