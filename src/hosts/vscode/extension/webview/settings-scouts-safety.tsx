// The Settings page's scouts, safety, alerts and advanced sections.

import { useState, type ReactNode } from 'react'
import { SCOUT_PAUSE_LABEL, scoutCronError, scoutCronOf, scoutSettingLabel, scoutSettingValue, scoutSettingsFor, type ScoutSettingId } from '../../../../engine/core/scout-settings'
import type { PanelScout, PanelSettingGroup, PanelView } from '../../protocol'
import { ask, boundTo, tell } from './bridge'
import { NewLink } from './screens'
import { FileButton, Icon } from './parts'
import { Button, Textarea, valueOf } from './ui'
import { MACHINE, SOURCES, SAFETY, same, plural, domId, Ctx, useSaid, useRestartSaid, useSent, SaidLine, Confirm, updateWords, Item, Select, Check, NumberField, TextLine, ListEdit, BoardItem, useMachine, MachineItem, agentName, agentOptions, effectiveWorkerAgents, modelOptions, useAgentModels, editable, editorSettings } from './settings-controls'
import { Warning } from './settings-projects'
import { APPEARANCE_ABOUT, APPEARANCES, DEVICE_SOUND_ABOUT, DEVICE_SOUND_LABEL, type Appearance, type AppearanceApi } from '../../../web/web-words'
import { browserStore, deviceSoundOn, setDeviceSound } from '../../../web/web-notice'

export function ScoutsPart({ ctx, group }: { ctx: Ctx; group: PanelSettingGroup | undefined }) {
  return (
    <>
      {group?.settings.map(x => ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />)}
      {ctx.view.scouts.map(s => ctx.show(`scout-${s.name}`) && <ScoutItem key={s.name} ctx={ctx} scout={s} />)}
      {!ctx.view.scouts.length && ctx.show('scout-none') && <p className="set-empty set-pad">No scouts yet. Ask the lead to add one, such as “a scout that looks for missing tests every day”.</p>}
    </>
  )
}

/** A scout's settings: paused or not, then the shared list (core/scout-settings.ts): how often it runs, its cron, its model, its agents, the projects it looks at and its instructions. */
export function ScoutItem({ ctx, scout }: { ctx: Ctx; scout: PanelScout }) {
  const { said, setSaid, run } = useSaid()
  const projects = ctx.view.settings?.projects ?? []
  const set = (field: 'pause' | 'resume' | 'every' | 'cron' | 'agents' | 'model' | 'projects', value?: string) => void run(ask({ type: 'scout-set', name: scout.name, field, ...(value !== undefined ? { value } : {}) }))
  const [agents, setAgents] = useSent(scout.agents ?? '')
  const [model, setModel] = useSent(scout.model ?? '')
  const [looks, setLooks] = useSent<string[]>(scout.projects ?? [])
  const defaultAgent = effectiveWorkerAgents(ctx)
  const scoutAgent = effectiveWorkerAgents(ctx, agents)
  useAgentModels(ctx, scoutAgent)
  const names = [...new Set([...projects.map(p => p.name), ...looks])]
  const toggle = (name: string, on: boolean) => {
    const next = names.filter(n => (n === name ? on : looks.includes(n)))
    setLooks(next)
    set('projects', next.join(','))
  }
  const [body, setBody] = useState<string | null>(null)
  const saveCron = (v: string) => {
    const cron = scoutCronOf(v)
    const bad = scoutCronError(cron)
    if (bad) return setSaid({ busy: false, text: bad, bad: true })
    set('cron', cron)
  }
  const saveBody = () => {
    const text = (body ?? '').trim()
    if (!text) return setSaid({ busy: false, text: `${scoutSettingLabel('prompt')} can't be empty.`, bad: true })
    void run(ask({ type: 'command', name: 'symcc-scout', args: `${scout.name} prompt ${text}` })).then(ok => ok && setBody(null))
  }
  // T-1826: the shared list (core/scout-settings.ts); Projects only on a board with projects or when the scout names some
  const shown = scoutSettingsFor({ agents: true, projects: names.length > 0 })
  const rows: Record<ScoutSettingId, ReactNode> = {
    every:
      scout.everyMinutes === undefined ? (
        <span className="set-ro">{scout.every}</span>
      ) : (
        <>
          <NumberField label={`How often ${scout.name} runs`} value={String(scout.everyMinutes)} min={0} unit="minutes" onSave={v => set('every', v)} />
          <span className="set-note">0: only when you run it</span>
        </>
      ),
    cron: (
      <>
        <TextLine label={`${scout.name}'s cron`} value={scout.cron ?? ''} placeholder={`e.g. 0 9 * * 1-5; empty: ${scoutSettingValue('cron', '')}`} mono onSave={saveCron} />
        <span className="set-note">Local time; with {scoutSettingLabel('every')}, runs at these times only after that many minutes. Empty or none: {scoutSettingValue('cron', '')}</span>
      </>
    ),
    model: <Select combobox label={`${scout.name}'s model`} value={model} options={modelOptions(ctx, model, scoutAgent)} onChange={v => (setModel(v), set('model', v))} />,
    agents: (
      <Select
        label={`${scout.name}'s agents`}
        value={agents}
        options={agentOptions(ctx, agents, defaultAgent ? `Default (${agentName(ctx, defaultAgent)})` : 'Default', 'Uses the Worker agents setting (or Lead agents when empty)')}
        onChange={v => (setAgents(v), set('agents', v))}
      />
    ),
    projects: (
      <>
        <span className="set-check-row">
          {names.map(n => (
            <Check key={n} checked={looks.includes(n)} onChange={on => toggle(n, on)}>
              <span className="set-mono">{n}</span>
            </Check>
          ))}
        </span>
        <span className="set-note">None ticked: {scoutSettingValue('projects', '')}.</span>
      </>
    ),
    prompt: (
      <>
        <Textarea className="set-wide" aria-label={`${scout.name}'s instructions`} monospace rows={5} resize="vertical" disabled={!!ctx.view.out?.includes('scouts')} value={body ?? scout.prompt ?? ''} onInput={e => setBody(valueOf(e))} />
        {body !== null && body.trim() !== (scout.prompt ?? '').trim() && (
          <span className="set-check-row">
            <Button disabled={!!said?.busy} onClick={saveBody}>
              Save
            </Button>
            <Button secondary onClick={() => setBody(null)}>
              Cancel
            </Button>
          </span>
        )}
      </>
    ),
  }
  return (
    <div className="set-item set-scout" id={domId(`scout-${scout.name}`)}>
      <div className="set-head">
        <Icon name={scout.running ? 'loading' : scout.paused ? 'debug-pause' : 'telescope'} />
        <span className="set-label set-mono-label">{scout.name}</span>
        <span className="set-scope" title={`Kept in its file, ${scout.file ?? 'in the scouts folder'}`}>
          Board
        </span>
        <span className="set-flag">{scout.running ? 'running now' : scout.paused ? 'paused' : scout.every}</span>
        <Button secondary disabled={!!said?.busy} icon={scout.paused ? 'debug-continue' : 'debug-pause'} onClick={() => set(scout.paused ? 'resume' : 'pause')}>
          {scout.paused ? SCOUT_PAUSE_LABEL.resume : SCOUT_PAUSE_LABEL.pause}
        </Button>
      </div>
      {scout.summary && <p className="set-about">{scout.summary}</p>}
      {scout.warning && <Warning text={scout.warning} />}
      <dl className="set-form">
        {shown.map(x => [<dt key={`${x.id}-t`}>{x.label}</dt>, <dd key={x.id} className={x.id === 'projects' ? 'set-checks' : undefined}>{rows[x.id]}</dd>])}
      </dl>
      <SaidLine said={said} />
      {scout.file && (
        <p className="set-links">
          <FileButton path={scout.file} words={scout.file} />
        </p>
      )}
    </div>
  )
}

/* ---------- safety ---------- */

export function SafetyPart({ ctx }: { ctx: Ctx }) {
  return <>{SAFETY.map(x => ctx.show(`machine-${x.key}`) && <SafetyItem key={x.key} ctx={ctx} x={x} />)}</>
}

/** A safety switch: what it does in one sentence, which agents it limits, and what serve runs with now when that differs. */
export function SafetyItem({ ctx, x }: { ctx: Ctx; x: (typeof SAFETY)[number] }) {
  const live = ctx.view.settings?.safety
  const leadAgents = ctx.view.settings?.agents ?? ctx.lead.agents.list.find(a => a.id === ctx.lead.agents.current)
  const workerAgents = ctx.view.settings?.workerAgents ?? leadAgents
  const active = (x.key === 'safety.sandbox' ? [workerAgents] : [leadAgents, workerAgents]).filter((a): a is NonNullable<typeof a> => !!a)
  const idle = active.length && active.every(a => !x.agents.includes(a.id)) ? `Not used now: the agents here are ${active[0]!.name}'s.` : ''
  const sandbox = x.key === 'safety.sandbox'
  return (
    <MachineItem
      ctx={ctx}
      k={x.key}
      readOnly={live && <>{liveOn(live, x.live) ? 'On' : 'Off'} now. Change it in the editor's Settings: <code>symcc.{x.key}</code></>}
      extra={
        <>
          <p className="set-note">
            For {x.who}. {MACHINE[x.key].more}
            {idle && ` ${idle}`}
          </p>
          <LiveState ctx={ctx} x={x} />
          {sandbox && <Writable ctx={ctx} />}
        </>
      }
    >
      {m => <Check label={MACHINE[x.key].label} checked={!!m.value} onChange={on => m.change(on)} />}
    </MachineItem>
  )
}

export const liveOn = (live: NonNullable<PanelView['settings']>['safety'], key: (typeof SAFETY)[number]['live']) => (key === 'sandbox' ? live.sandbox !== 'off' : live[key])

/** What serve runs with now, when it isn't what the switch says: on its way back, no sandbox on this machine, or a symcc that keeps it as it was. */
export function LiveState({ ctx, x }: { ctx: Ctx; x: (typeof SAFETY)[number] }) {
  const live = ctx.view.settings?.safety
  const want = editorSettings(ctx)?.[x.key]
  if (!live || want === undefined) return null
  if (x.live === 'sandbox' && want && live.sandbox === 'none' && !ctx.restarting)
    return (
      <p className="set-live">
        <Icon name="warning" />
        <span>This machine has no sandbox{live.sandboxWhy ? `: ${live.sandboxWhy}` : ''}. The commands run as before.</span>
      </p>
    )
  const on = liveOn(live, x.live)
  if (on === !!want) return null
  if (ctx.restarting)
    return (
      <p className="set-live">
        <Icon name="loading" />
        <span>Restarting symcc…</span>
      </p>
    )
  return (
    <p className="set-live">
      <Icon name="info" />
      {on ? (
        <span>symcc still runs with it on: this symcc keeps it on. Update symcc to turn it off.</span>
      ) : (
        <span>
          symcc runs with it off for now;{' '}
          <button type="button" className="link" onClick={() => ctx.goTo('actions')}>
            restart symcc
          </button>{' '}
          to turn it on.
        </span>
      )}
    </p>
  )
}

/** The more folders the sandboxed commands may write: a list with a folder picker. */
export function Writable({ ctx }: { ctx: Ctx }) {
  const m = useMachine(ctx, 'safety.sandboxWritable')
  const row = MACHINE['safety.sandboxWritable']
  const live = ctx.view.settings?.safety.writable ?? []
  const set = editorSettings(ctx)
  // T-1987: a page bound to VS Code shows the folders VS Code's symcc runs with, read-only
  if (!set || ctx.editor?.bound)
    return live.length ? (
      <p className="set-ro">
        It may also write {live.map((f, i) => [i ? ', ' : '', <code key={f}>{f}</code>])}.
      </p>
    ) : null
  return (
    <div className={`set-sub${m.modified ? ' modified' : ''}`} id={domId('machine-safety.sandboxWritable')}>
      <p className="set-sub-label">
        {row.label}
        {m.modified && (
          <button type="button" className="link set-reset" title="Reset to the default: none" onClick={m.reset}>
            Reset
          </button>
        )}
      </p>
      <p className="set-note">
        {row.about} Full paths; ~ is your home folder.{!set['safety.sandbox'] && ' They count only while the sandbox is on.'}
      </p>
      <ListEdit items={m.value} noun="folder" placeholder="~/.npm" pick={editable(ctx) ? () => ask({ type: 'pick-folder', title: 'A folder the sandboxed commands may write' }) : undefined} onSave={m.change} />
      {m.confirm}
      <SaidLine said={m.said} />
    </div>
  )
}

/** The last layer: what a finished change passes before it merges, each with a link to its setting. */
export function MergeChecks({ ctx }: { ctx: Ctx }) {
  const all = ctx.view.settings?.groups.flatMap(g => g.settings) ?? []
  const get = (name: string) => all.find(x => x.name === name)
  const tests = get('test_sets')
  const checker = get('checker')
  const untested = get('tests_with_changes')
  const mode = get('mode')
  const testsOn = !!tests && !!tests.value
  const rows: { on: boolean; label: string; text: string; key: string; link: string }[] = [
    { on: testsOn, label: 'Tests', text: testsOn ? (tests?.shown ?? '') : 'none: changes merge untested', key: 'board-test_sets', link: 'Test sets' },
    { on: checker?.value === 'on', label: 'Checker', text: checker?.choices?.find(c => c.value === checker.value)?.note ?? checker?.shown ?? '', key: 'board-checker', link: 'Checker' },
    { on: !!untested && untested.value !== 'off', label: 'Code without tests', text: untested?.choices?.find(c => c.value === untested.value)?.note ?? untested?.shown ?? '', key: 'board-tests_with_changes', link: 'Code without tests' },
    { on: ctx.view.mode === 'review', label: 'Your approval', text: ctx.view.mode === 'review' ? 'finished work waits for you to approve it' : `none asked in ${mode?.shown ?? ctx.view.mode} mode`, key: 'board-mode', link: 'Mode' },
  ]
  return (
    <Item id="merge-checks" label="Before anything merges" scope="board" about="A finished change passes these before it joins the project's branch." wide>
      <ul className="set-layers">
        {rows.map(r => (
          <li key={r.key} className={r.on ? 'on' : 'off'}>
            <Icon name={r.on ? 'pass' : 'circle-slash'} />
            <span className="set-layer-label">{r.label}</span>
            <span className="set-layer-text">{r.text}</span>
            <button type="button" className="link" onClick={() => ctx.goTo(r.key)}>
              {r.link}
            </button>
          </li>
        ))}
      </ul>
    </Item>
  )
}

/* ---------- board and alerts, connection ---------- */

export function AlertsPart({ ctx, group }: { ctx: Ctx; group: PanelSettingGroup | undefined }) {
  const xs = group?.settings ?? []
  const notify = (
    <MachineItem
      key="editor-notify"
      ctx={ctx}
      k="notify"
      extra={<p className="set-note">The editor's own, on this machine. Alert above is the board's: a sound or a voice, the same in every window on this project.</p>}
    >
      {m => <Check label={MACHINE.notify.label} checked={!!m.value} onChange={on => m.change(on)} />}
    </MachineItem>
  )
  return (
    <>
      {xs.map(x => [ctx.show(`board-${x.name}`) && <BoardItem key={x.name} ctx={ctx} x={x} />, x.name === 'notify' && ctx.show('machine-notify') && notify])}
      {!xs.some(x => x.name === 'notify') && ctx.show('machine-notify') && notify}
      {ctx.editor?.web && ctx.show('web-appearance') && <AppearanceItem />}
      {ctx.editor?.web && ctx.show('web-sound') && <DeviceSoundItem />}
    </>
  )
}

const ON_OFF = [
  { value: 'on', label: 'On', description: "Says or chimes the board's alert in this browser" },
  { value: 'off', label: 'Off', description: 'Silent in this browser' },
]

/** T-2045: the web board's "Sound on this device": whether this browser says or chimes the alert too (web-notice.ts). */
export function DeviceSoundItem() {
  const [on, setOn] = useState(() => deviceSoundOn(browserStore()))
  return (
    <Item id="web-sound" label={DEVICE_SOUND_LABEL} about={DEVICE_SOUND_ABOUT}>
      <Select label={DEVICE_SOUND_LABEL} value={on ? 'on' : 'off'} options={ON_OFF} onChange={v => setOn(setDeviceSound(browserStore(), v === 'on'))} />
    </Item>
  )
}

const appearanceApi = (): AppearanceApi | undefined => (globalThis as { symccAppearance?: AppearanceApi }).symccAppearance

/** T-2038: the web board's own Appearance (System, Dark, Light), kept in this browser by page.html; VS Code follows its theme, so never there. */
export function AppearanceItem() {
  const [look, setLook] = useState<Appearance>(() => appearanceApi()?.get() ?? 'system')
  return (
    <Item id="web-appearance" label="Appearance" about={APPEARANCE_ABOUT}>
      <Select label="Appearance" value={look} options={APPEARANCES} onChange={v => setLook(appearanceApi()?.set(v as Appearance) ?? (v as Appearance))} />
    </Item>
  )
}

/** The symcc the extension runs: its version, where it came from and its folder; the editor's picker of another, and its update. */
export function InUse({ ctx }: { ctx: Ctx }) {
  const [asking, setAsking] = useState(false)
  const { said, setSaid } = useSaid()
  const s = ctx.editor?.symcc
  if (!s) return null
  const running = ctx.view.counts.running
  const update = () => {
    setAsking(false)
    tell({ type: 'update-symcc' })
    setSaid({ busy: false, text: 'The update runs in the terminal panel; symcc restarts from the updated copy once it worked.' })
  }
  return (
    <Item id="in-use" label="symcc in use" about={`symcc ${s.version} from ${s.from}`} said={said} wide below={asking && <Confirm text={updateWords(running)} yes="Update and restart" onYes={update} onNo={() => setAsking(false)} />}>
      <span className="set-ro-line">
        <code className="set-path">{s.root}</code>
        {!ctx.editor?.web && (
          <span className="set-ro-line">
            <Button secondary icon="arrow-swap" onClick={() => tell({ type: 'choose-symcc' })}>
              Choose…
            </Button>
            <Button secondary icon="sync" onClick={() => (running ? setAsking(true) : update())}>
              Update
            </Button>
          </span>
        )}
      </span>
    </Item>
  )
}

export const WEB_BOARD_ABOUT =
  "Serves this window's own chat on the web, for this computer and a phone on the same Wi-Fi: one lead, one chat and one queue with VS Code. It stops when this window closes."

/** Which of the bound board's links this is: web-bind lists this computer's first, then the Wi-Fi ones, then the tunnel's (https). */
export const webLinkLabel = (url: string) => (/^https:/.test(url) ? 'Anywhere' : /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url) ? 'This computer' : 'Wi-Fi / phone')

/** "On since 14:05", with the day too when it started on another day. */
export function webSince(since: number, now = Date.now()) {
  const d = new Date(since)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return `On since ${d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`}`
}

/** VS Code's own chat on the web (T-2049): Start and Stop do what symcc.webBind and symcc.webStop do; the extension posts
 *  the state each time it starts, stops or a tab connects or leaves. On the web board itself it only says so. */
export function WebBoardPart({ ctx }: { ctx: Ctx }) {
  const board = ctx.editor?.webBoard
  const [starting, setStarting] = useState(false)
  if (board?.on && starting) setStarting(false)
  if (ctx.editor?.web)
    return (
      <Item id="web-board" label="Web board" wide>
        <p className="set-note">This page is the web board.</p>
        {!boundTo() && (
          <>
            <p className="set-note">Makes a new address; phones with the old one lose access.</p>
            <NewLink onSay={ctx.onSay} />
          </>
        )}
      </Item>
    )
  if (!board) return null
  if (!board.on)
    return (
      <Item id="web-board" label="Web board" flags={<span className="set-flag">Off</span>} about={WEB_BOARD_ABOUT} wide>
        <p className="set-note">Off</p>
        <Button
          icon="globe"
          disabled={starting}
          onClick={() => {
            setStarting(true)
            void ask({ type: 'web-bind' }).then(
              () => setStarting(false),
              (e: Error) => (setStarting(false), ctx.onSay(e.message, true)),
            )
          }}
        >
          {starting ? 'Starting…' : 'Start'}
        </Button>
      </Item>
    )
  const tabs = board.tabs ? `${plural(board.tabs, 'browser tab')} connected now` : 'No browser tab connected now'
  return (
    <Item id="web-board" label="Web board" flags={<span className="set-flag">On</span>} about={WEB_BOARD_ABOUT} wide>
      <p className="set-note">
        {webSince(board.since)} · {tabs}
      </p>
      <ul className="set-web-links">
        {board.links.map(url => (
          <li key={url} className="set-web-link">
            <span className="set-web-where">{webLinkLabel(url)}</span>
            <code className="set-path">{url}</code>
            <span className="set-web-acts">
              <Button secondary icon="copy" onClick={() => void navigator.clipboard?.writeText(url).then(() => ctx.onSay('Link copied.'), () => ctx.onSay('Could not copy the link.', true))}>
                Copy
              </Button>
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open
              </a>
            </span>
          </li>
        ))}
      </ul>
      <Button secondary icon="debug-stop" onClick={() => void ask({ type: 'web-stop' }).catch((e: Error) => ctx.onSay(e.message, true))}>
        Stop
      </Button>
      {board.warning && <p className="set-note">{board.warning}</p>}
    </Item>
  )
}

export function AdvancedPart({ ctx }: { ctx: Ctx }) {
  const [asking, setAsking] = useState(false)
  const { said, wait } = useRestartSaid(ctx, 'symcc restarted.', null)
  const restart = () => {
    setAsking(false)
    tell({ type: 'restart' })
    wait('Restarting symcc…')
  }
  const source = ctx.editor?.settings.source
  const named = SOURCES.find(x => x.value === source && x.value !== 'auto')
  return (
    <>
      {ctx.show('web-board') && <WebBoardPart ctx={ctx} />}
      {ctx.show('machine-proxy') && <MachineItem ctx={ctx} k="proxy">{m => <TextLine label="Proxy" mono placeholder="http://proxy.example.com:912" value={m.value} onSave={m.change} />}</MachineItem>}
      {ctx.show('in-use') && <InUse ctx={ctx} />}
      {ctx.show('machine-source') && source && (
        <MachineItem ctx={ctx} k="source" extra={!!ctx.editor?.settings.pluginPath && <p className="set-note">The plugin path below is set, so symcc runs from that folder.</p>}>
          {m => <Select label="Source" value={m.value} options={SOURCES} onChange={v => m.change(SOURCES.find(x => x.value === v)?.value ?? 'auto')} />}
        </MachineItem>
      )}
      {ctx.show('machine-pluginPath') && (
        <MachineItem ctx={ctx} k="pluginPath" wide>
          {m => (
            <span className="set-ro-line">
              {m.value ? <code className="set-path">{m.value}</code> : <span className="set-note">{named ? `The newest symcc ${named.label} installed` : 'The newest installed symcc'}</span>}
              <Button secondary icon="folder-opened" onClick={() => void ask({ type: 'pick-folder', title: 'Choose the symcc folder' }).then(p => p && m.change(p), (e: Error) => ctx.onSay(e.message, true))}>
                Choose…
              </Button>
            </span>
          )}
        </MachineItem>
      )}
      {ctx.show('machine-nodePath') && <MachineItem ctx={ctx} k="nodePath">{m => <TextLine label="Node path" mono placeholder="/usr/local/bin/node" value={m.value} onSave={m.change} />}</MachineItem>}
      {ctx.show('actions') && (
        <Item
          id="actions"
          label="symcc"
          flags={editable(ctx) && <span className="set-flag">extension {ctx.editor?.version}</span>}
          about="Restart symcc after a change it didn't pick up; the log says what it did and why it stopped."
          said={said}
          wide
          below={asking && <Confirm text={`Restart symcc? ${ctx.view.counts.running === 1 ? 'The running worker stops and its task goes' : `The ${ctx.view.counts.running} running workers stop and their tasks go`} back to the board.`} yes="Restart symcc" onYes={restart} onNo={() => setAsking(false)} />}
        >
          <Button secondary icon="debug-restart" onClick={() => (ctx.view.counts.running ? setAsking(true) : restart())}>
            Restart symcc
          </Button>
          {!ctx.editor?.web && (
            <Button secondary icon="output" onClick={() => tell({ type: 'log' })}>
              Show log
            </Button>
          )}
          {editable(ctx) && (
            <Button secondary icon="settings-gear" onClick={() => tell({ type: 'open-settings' })}>
              Open in VS Code Settings
            </Button>
          )}
        </Item>
      )}
    </>
  )
}
