// The composer's model and mode pickers: chips that open a menu above the composer to choose the model the lead's
// turns run on (with its options and whose agents run), and the lead's mode (Agent or Plan).
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentChoice, LeadSettings, ModelInfo } from '../../protocol'
import { boundTo, tell } from './bridge'
import { setOpenModels } from './chat-commands'
import { modelGroups } from './models'
import { Icon } from './parts'
import { useDismiss } from './use-dismiss'

/** Whose agents symcc can run (serve's list), and which run now. */
export type Agents = { list: AgentChoice[]; current: string }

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

export function ModelPicker({ settings, models, agents }: { settings: LeadSettings; models: ModelInfo[]; agents: Agents }) {
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  useEffect(() => {
    setOpenModels(() => setOpen(true))
    return () => setOpenModels(undefined)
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
      {agents.list.length > 1 && !boundTo() && (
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

export function LeadMode({ settings }: { settings: LeadSettings }) {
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
