import { useEffect, useRef, useState } from 'react'
import type { PanelAction, PanelNeed, PanelTask } from '../../protocol'
import type { Focus, Say } from './App'
import { ask } from './bridge'
import { WorkerReport } from './chat'
import { Icon, Linked, TaskId, ago, useNow } from './parts'
import { openSession, taskSessionRequest, type SessionRequest } from './session'
import { Button, Textarea, Textfield, focusMe, valueOf } from './ui'

export const NEED_ICON: Record<PanelNeed['kind'], string> = { question: 'comment-discussion', asks: 'question', files: 'file-add', time: 'watch', review: 'git-pull-request', answer: 'book', failed: 'error' }

/** One thing that needs the owner: a row that opens to decide it in place (the first one opens by itself, and so does the one in `focus`). */
export function NeedItem({ need, task, first = false, focus, onSay, onTask, onOpenSession }: { need: PanelNeed; task?: PanelTask; first?: boolean; focus?: Focus | null; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void }) {
  const now = useNow(30_000)
  const [open, setOpen] = useState(first || (focus?.id === need.id && !focus.back))
  const li = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focus?.id !== need.id) return
    // T-2022: Back to here puts the list back as it was (App restores its scroll): no opening, no scroll of its own
    if (!focus.back) {
      setOpen(true)
      li.current?.scrollIntoView({ block: 'nearest' })
    }
    li.current?.querySelector('button')?.focus({ preventScroll: !!focus.back })
  }, [focus])
  return (
    <li ref={li} className={`need is-${need.kind}${open ? ' open' : ''}`}>
      <button type="button" className="row" aria-expanded={open} onClick={() => setOpen(o => !o)} title={need.title}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={NEED_ICON[need.kind]} />
        <span className="title">
          <Linked text={need.title} />
        </span>
        <span className="row-end">
          {/^T-\d+$/.test(need.id) ? <TaskId id={need.id} /> : need.id}
          {need.sinceMs !== undefined && ` · ${ago(need.sinceMs, now)}`}
        </span>
      </button>
      {open && <NeedBody need={need} task={task} onSay={onSay} onTask={onTask} onOpenSession={onOpenSession} />}
    </li>
  )
}

/** What the owner has typed and picked on a question so far: the open action's box, the words, the ticked choices. */
export type NeedDraft = { box: { action?: PanelAction; hint: string } | null; text: string; picks: string[] }
export const EMPTY_DRAFT: NeedDraft = { box: null, text: '', picks: [] }

/**
 * T-1959: `draft` and `onDraft` make the draft controlled, so it outlives the body (the question dock keeps one per
 * question across tab switches); `onDraft` gets only the fields that change. Without them the body keeps its own.
 */
export function NeedBody({ need, task: of, onSay, onTask, onOpenSession, draft, onDraft }: { need: PanelNeed; task?: PanelTask; onSay: Say; onTask: (id: string) => void; onOpenSession?: (req: SessionRequest) => void; draft?: NeedDraft; onDraft?: (change: Partial<NeedDraft>) => void }) {
  const [ownBox, setOwnBox] = useState<NeedDraft['box']>(null)
  const [ownText, setOwnText] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const [nudge, setNudge] = useState(false)
  // T-1794: the choices ticked so far on a multiSelect question
  const [ownPicks, setOwnPicks] = useState<string[]>([])
  const held = draft && onDraft ? { draft, onDraft } : null
  const { box, text, picks } = held ? held.draft : { box: ownBox, text: ownText, picks: ownPicks }
  const change = (c: Partial<NeedDraft>) => {
    if (held) return held.onDraft(c)
    if ('box' in c) setOwnBox(c.box ?? null)
    if (c.text !== undefined) setOwnText(c.text)
    if (c.picks) setOwnPicks(c.picks)
  }
  const setBox = (b: NeedDraft['box']) => change({ box: b })
  const setText = (t: string) => change({ text: t })

  const run = (label: string, p: Promise<string>) => {
    setSending(label)
    p.then(
      t => (t && onSay(t), change(EMPTY_DRAFT)),
      (e: Error) => onSay(e.message, true),
    ).finally(() => setSending(null))
  }
  const answer = (words: string) => run(words, ask({ type: 'answer', need: need.id, text: words }))
  const act = (a: PanelAction, words = '') => run(a.label, ask({ type: 'act', task: need.id, action: a.id, ...(words ? { text: words } : {}) }))
  const press = (a: PanelAction) => (a.ask ? setBox({ action: a, hint: a.ask }) : act(a))
  const submit = () => {
    const words = text.trim()
    if (box?.action) return box.action.id === 'drop' || words ? act(box.action, words) : undefined
    if (words) answer(multi ? joined(words) : words)
    else setNudge(true)
  }
  const choices = need.choices.filter(c => c !== 'Answer…')
  const multi = !!need.multiSelect
  /** a multiSelect answer: the ticked choices in their order, then the owner's own words, joined with ", " (as the pop-up joins them) */
  const joined = (typed = '') => [...choices.filter(c => picks.includes(c)), typed.trim()].filter(Boolean).join(', ')
  const toggle = (c: string) => change({ picks: picks.includes(c) ? picks.filter(x => x !== c) : [...picks, c] })
  const ownAnswer = need.choices.includes('Answer…') || (!need.choices.length && !need.actions.length)
  const isTask = /^T-\d+$/.test(need.id)
  const spin = (label: string) => (sending === label ? { icon: 'loading', iconSpin: true } : {})

  return (
    <div className="need-body" aria-busy={!!sending}>
      <p className="meta">
        {isTask ? (
          <TaskId id={need.id} onTask={onTask} />
        ) : (
          <span className="id">{need.id}</span>
        )}
        <span>
          <Linked text={need.meta.replace(`${need.id} · `, '')} onTask={onTask} />
        </span>
        <WorkerReport result={need.reportResult} {...(of ? { task: of } : {})} />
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
            {multi
              ? [
                  ...choices.map(c => (
                    <Button key={c} secondary={!picks.includes(c)} aria-pressed={picks.includes(c)} disabled={!!sending} onClick={() => toggle(c)} {...(picks.includes(c) ? { icon: 'check' } : {})}>
                      {c}
                    </Button>
                  )),
                  <Button key="send-picks" disabled={!!sending || !picks.length} onClick={() => answer(joined())} {...(sending && sending === joined() ? { icon: 'loading', iconSpin: true } : {})}>
                    Send picks
                  </Button>,
                ]
              : choices.map(c => (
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
