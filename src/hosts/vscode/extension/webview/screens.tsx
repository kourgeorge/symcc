// The banners over a page and the screens shown in place of the board (T-2101, from App.tsx): no network, another
// window drives, the board's mode, a page bound to VS Code's chat that lost it, the engine starting or stopped, symcc off.
import { useCallback, useRef, useState } from 'react'
import type { EngineState, NetworkProblem, PanelFollows, PanelMode, PanelView } from '../../protocol'
import { ask, boundClient, boundTo, tell, webBoard } from './bridge'
import { BOUND_RETRY, boundClosed, boundReconnecting, boundSet } from '../../../web/web-words'
import { useDismiss } from './use-dismiss'
import { Confirm } from './settings-controls'
import { Icon, Mark } from './parts'
import { Button, Textfield, focusMe, valueOf } from './ui'
import type { Say } from './App'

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
