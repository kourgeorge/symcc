// The Settings page's models section: model providers of the owner's own, and the Cursor API key.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Provider, ProviderModel } from '../../contract'
import { EFFORT_WORDS } from '../../copilot-models'
import { PROVIDER_TEMPLATES, PROVIDER_TYPES, type ProviderCheckStep } from '../../providers'
import type { EditorInfo } from './App'
import { ask, onMessage, tell } from './bridge'
import { EFFORTS, TYPE_WORDS, checkAnswer, draftProblems, draftProvider, keyWords, mergeModels, modelsToAdd, providerDraft, sentence, templateDraft, type ModelDraft, type ProviderDraft } from './models'
import { Icon, tokensWord } from './parts'
import { Button, Checkbox, Textfield, focusMe, valueOf } from './ui'
import { RESTART_WAIT_MS, plural, same, domId, Ctx, Said, useSaid, useSent, SaidLine, Confirm, Item, Select } from './settings-controls'
import { Warning } from './settings-projects'
import { BOUND_SET } from '../../../web/web-words'

type OwnModels = NonNullable<EditorInfo['models']>
type CheckWhat = 'models' | 'test'
type CheckState = { what: CheckWhat; busy: boolean; steps: ProviderCheckStep[]; models?: ProviderModel[] | undefined; said?: Said }

/** The whole new list goes to the extension, which keeps what is well formed in symcc.providers and sends its editor message again. */
const setProviders = (providers: Provider[]) => tell({ type: 'providers-set', providers })
function withOff(p: Provider, off: boolean): Provider {
  const next = { ...p }
  delete next.off
  return off ? { ...next, off: true } : next
}
const TEMPLATE_ICON: Record<string, string> = { compatible: 'server', ollama: 'vm', azure: 'azure' }
const EMPTY_MODEL: ModelDraft = { id: '', name: '', contextTokens: '', outputTokens: '', vision: false, efforts: [] }
const msWords = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
const keyNote = (has: boolean) => (has ? "Kept in the editor's secret storage; this page never sees it." : "A key you set goes to the editor's secret storage; this page never sees it.")

/**
 * T-1843: the web board's Models section. Keys are never typed in the browser (it may reach the server over plain http):
 * its agents read them from the environment it started in, as the daemon does.
 */
export const WEB_KEYS_LINE =
  "Keys are never typed in the browser: the web board's agents read them from the environment it was started in (ANTHROPIC_API_KEY for Claude's, CURSOR_API_KEY or the Cursor sign-in for Cursor's, the GitHub sign-in for Copilot's). Your own model providers are set in the symcc extension in VS Code or Cursor."

export function ModelsPart({ ctx }: { ctx: Ctx }) {
  const own = ctx.editor?.models
  const [made, setMade] = useState<string | null>(null)
  if (ctx.editor?.bound)
    return (
      <p className="set-note-line set-in-sec">
        <Icon name="info" />
        <span>Model providers and their keys: {BOUND_SET}.</span>
      </p>
    )
  if (ctx.editor?.web)
    return (
      <p className="set-note-line set-in-sec">
        <Icon name="info" />
        <span>{WEB_KEYS_LINE}</span>
      </p>
    )
  if (!own)
    return (
      <p className="set-note-line set-in-sec">
        <Icon name="info" />
        <span>This symcc extension can't add model providers. Update the extension to run the lead and the agents on your own models.</span>
      </p>
    )
  return (
    <>
      {ctx.show('provider-problems') && !!own.problems.length && (
        <div className="set-problems">
          {own.problems.map(p => (
            <Warning key={p} text={sentence(p)} />
          ))}
          <p className="set-note">
            symcc.providers holds {own.problems.length === 1 ? 'this' : 'these'}, and runs nothing from {own.problems.length === 1 ? 'it' : 'them'}.{' '}
            <button type="button" className="link" onClick={() => tell({ type: 'open-settings' })}>
              Open in VS Code Settings
            </button>
          </p>
        </div>
      )}
      <ul className="set-rows">
        {own.providers.map(p => ctx.show(`provider-${p.id}`) && <ProviderRow key={p.id} ctx={ctx} own={own} p={p} made={made} />)}
        {!own.providers.length && ctx.show('provider-add') && <li className="set-empty set-pad">No providers yet. Add one, then pick its models as the lead or worker model above, or in the chat's model menu.</li>}
        {ctx.show('provider-add') && <AddProvider ctx={ctx} own={own} onMade={setMade} />}
      </ul>
      {ctx.show('cursor-key') && <CursorKey ctx={ctx} has={own.cursorKey} />}
    </>
  )
}

/** A provider's row: its name, API and address, how many models and its key; the switch turns it on or off at once, and the row opens to its form. */
function ProviderRow({ ctx, own, p, made }: { ctx: Ctx; own: OwnModels; p: Provider; made: string | null }) {
  const [open, setOpen] = useState(false)
  const [on, setOn] = useSent(!p.off)
  useEffect(() => {
    if (made === p.id) setOpen(true)
  }, [made, p.id])
  const key = keyWords(p, !!own.keys[p.id])
  const turn = (v: boolean) => {
    setOn(v)
    setProviders(own.providers.map(x => (x.id === p.id ? withOff(x, !v) : x)))
  }
  return (
    <li className={`set-row${open ? ' open' : ''}${on ? '' : ' off'}`} id={domId(`provider-${p.id}`)}>
      <div className="set-row-line">
        <button type="button" className="set-row-head" aria-expanded={open} title={`${p.name} (${p.id}): ${p.baseUrl}`} onClick={() => setOpen(o => !o)}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} />
          <Icon name={key.warn && on ? 'warning' : 'server'} />
          <span className="set-own-name">{p.name}</span>
          <span className="set-desc">
            {TYPE_WORDS[p.type]} · <span className="set-mono-end">{p.baseUrl}</span>
          </span>
          <span className="set-end">
            {plural(p.models.length, 'model')} · {on ? key.text : 'off'}
          </span>
        </button>
        <Checkbox toggle className="set-switch" checked={on} aria-label={`Use ${p.name}'s models`} title={on ? `On: ${p.name}'s models are in the model menus` : `Off: ${p.name}'s models are kept, but not in the menus`} onChange={e => turn((e.target as HTMLInputElement).checked)} />
      </div>
      {open && <ProviderEdit ctx={ctx} own={own} provider={p} fresh={made === p.id} onClose={() => setOpen(false)} />}
    </li>
  )
}

/** The last row: a new provider, from the kind it is (PROVIDER_TEMPLATES); its form opens filled in from that, and its row once it is saved. */
function AddProvider({ ctx, own, onMade }: { ctx: Ctx; own: OwnModels; onMade: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<ProviderDraft | null>(null)
  const close = () => (setOpen(false), setStart(null))
  return (
    <li className={`set-row${open ? ' open' : ''}`} id={domId('provider-add')}>
      <button type="button" className="set-row-head set-new" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name="add" />
        <span>Add a provider…</span>
      </button>
      {open && !start && (
        <div className="set-edit">
          <p className="set-edit-about">What kind of provider is it?</p>
          <ul className="set-templates" aria-label="Kinds of provider">
            {PROVIDER_TEMPLATES.map((t, i) => (
              <li key={t.id}>
                <button type="button" className="set-row-head" ref={i ? undefined : focusMe} onClick={() => setStart(templateDraft(t, own.providers.map(p => p.id)))}>
                  <Icon name={TEMPLATE_ICON[t.id] ?? 'cloud'} />
                  <span className="set-own-name">{t.label}</span>
                  <span className="set-desc">{t.detail}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="set-actions">
            <Button secondary onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {open && start && <ProviderEdit ctx={ctx} own={own} start={start} onClose={close} onMade={id => (close(), onMade(id))} />}
    </li>
  )
}

/** A check of a provider as the form has it: serve sends its steps (provider-checked) before it answers; a serve from before sends none. */
function useCheck() {
  const [state, setState] = useState<CheckState | null>(null)
  const asked = useRef<string | null>(null)
  const got = useRef<{ steps: ProviderCheckStep[]; models?: ProviderModel[] } | null>(null)
  useEffect(
    () =>
      onMessage(m => {
        if (m.type !== 'provider-checked' || m.provider !== asked.current) return
        const g = { steps: m.steps, ...(m.models ? { models: m.models } : {}) }
        got.current = g
        setState(s => s && { ...s, ...g })
      }),
    [],
  )
  const run = (provider: Provider, what: CheckWhat, model?: string) => {
    asked.current = provider.id
    got.current = null
    setState({ what, busy: true, steps: [] })
    void ask({ type: 'provider-check', provider, what, ...(model ? { model } : {}) })
      .then(
        text => ({ ok: true, text }),
        (e: Error) => ({ ok: false, text: e.message }),
      )
      .then(r => {
        const g = got.current
        const a = checkAnswer(r, g?.steps ?? null)
        setState({ what, busy: false, steps: g?.steps ?? [], models: g?.models, said: { busy: false, text: a.text, ...(a.bad ? { bad: true } : {}) } })
      })
  }
  return { state, run, dropModels: () => setState(s => s && { ...s, models: undefined }) }
}

/** A provider's form: a new one from its template (`start`), or a saved one (`provider`), whose id can't change. Save sends the whole list. */
function ProviderEdit({ ctx, own, provider, start, fresh = false, onClose, onMade }: { ctx: Ctx; own: OwnModels; provider?: Provider; start?: ProviderDraft; fresh?: boolean; onClose: () => void; onMade?: (id: string) => void }) {
  const saved = useMemo(() => (provider ? providerDraft(provider) : null), [provider])
  const [draft, setDraft] = useState<ProviderDraft | null>(start ?? null)
  const d = (draft ?? saved)!
  const isNew = !provider
  // vscode-elements' events come outside React's, so two can land before a render: each change builds on the latest draft
  const set = (p: Partial<ProviderDraft> | ((d: ProviderDraft) => Partial<ProviderDraft>)) =>
    setDraft(x => {
      const now = (x ?? saved)!
      return { ...now, ...(typeof p === 'function' ? p(now) : p) }
    })
  const problems = draftProblems(
    d,
    own.providers.filter(x => x.id !== provider?.id).map(x => x.id),
    isNew,
  )
  const dirty = isNew || (!!draft && !!saved && !same(draftProvider(draft), draftProvider(saved)))
  // a provider just added opens here, saved: what it needs next
  const { said, setSaid } = useSaid(
    fresh && provider
      ? { busy: false, text: !provider.models.length ? 'Saved. Add its models next: fetch them from the server, or add them by hand.' : keyWords(provider, !!own.keys[provider.id]).warn ? 'Saved. Set its key next: it needs one.' : 'Saved. Agents that start from now on can run on its models.' }
      : null,
  )
  const [sent, setSent] = useState<{ from: OwnModels; id: string } | null>(null)
  const [removing, setRemoving] = useState(false)
  const [tryModel, setTryModel] = useState('')
  const check = useCheck()
  const ids = d.models.map(m => m.id.trim()).filter(Boolean)
  const testWith = ids.includes(tryModel) ? tryModel : (ids[0] ?? '')
  const reachable = !problems.id && !problems.baseUrl && !problems.headers
  const fetched = check.state?.what === 'models' && !check.state.busy ? check.state.models : undefined

  // the extension sends its editor message again once it wrote symcc.providers
  useEffect(() => {
    if (!sent) return
    if (own === sent.from) {
      const t = setTimeout(() => (setSent(null), setSaid({ busy: false, text: "Not saved: the extension didn't answer.", bad: true })), RESTART_WAIT_MS / 2)
      return () => clearTimeout(t)
    }
    setSent(null)
    if (!own.providers.some(p => p.id === sent.id)) return setSaid({ busy: false, text: 'Not saved: the extension left it out, and says why above.', bad: true })
    if (onMade) return onMade(sent.id)
    setDraft(null)
    setSaid({ busy: false, text: 'Saved. Agents that start from now on use it.' })
  }, [own, sent, onMade, setSaid])

  const save = () => {
    const next = draftProvider(d, !!provider?.off)
    setProviders(isNew ? [...own.providers, next] : own.providers.map(x => (x.id === next.id ? next : x)))
    setSent({ from: own, id: next.id })
    setSaid({ busy: true, text: 'Saving…' })
  }
  const remove = () => {
    if (!provider) return
    const key = !!own.keys[provider.id]
    setRemoving(false)
    setProviders(own.providers.filter(x => x.id !== provider.id))
    if (key) tell({ type: 'api-key', provider: provider.id, forget: true })
    ctx.onSay(`Removed the provider ${provider.name}${key ? ' and forgot its key' : ''}.`)
  }
  const run = (what: CheckWhat) => check.run(draftProvider(d), what, what === 'test' ? testWith : undefined)
  const shownId = d.id.trim() || 'id'

  return (
    <div className="set-edit">
      <dl className="set-form">
        <dt>Id</dt>
        <dd>
          {isNew ? (
            <>
              <Textfield className="set-mono" aria-label="Id" placeholder="such as lab" value={d.id} invalid={!!problems.id && !!d.id.trim()} ref={focusMe} onInput={e => set({ id: valueOf(e) })} />
              {problems.id && d.id.trim() ? <span className="set-invalid">{problems.id}</span> : <span className="set-note">Its models are picked as {shownId}/model; it can't change once saved.</span>}
            </>
          ) : (
            <span className="set-ro-line">
              <code>{d.id}</code>
              <span className="set-note">Its models are picked as {d.id}/model.</span>
            </span>
          )}
        </dd>
        <dt>Name</dt>
        <dd>
          <Textfield className="set-text" aria-label="Name" placeholder={d.id.trim() || 'such as Lab server'} value={d.name} onInput={e => set({ name: valueOf(e) })} />
          <span className="set-note">The model menus show its models under this name.</span>
        </dd>
        <dt>Type</dt>
        <dd>
          <Select label="Type" value={d.type} options={PROVIDER_TYPES.map(t => ({ value: t, label: TYPE_WORDS[t] }))} onChange={v => set({ type: PROVIDER_TYPES.find(t => t === v) ?? 'openai' })} />
        </dd>
        <dt>Address</dt>
        <dd>
          <Textfield className="set-wide set-mono" aria-label="Address" placeholder={d.type === 'azure' ? 'https://name.openai.azure.com' : 'https://llm.example.com/v1'} value={d.baseUrl} invalid={!!problems.baseUrl && !!d.baseUrl.trim()} onInput={e => set({ baseUrl: valueOf(e) })} />
          {problems.baseUrl && d.baseUrl.trim() ? <span className="set-invalid">{problems.baseUrl}</span> : <span className="set-note">{d.type === 'azure' ? "Your resource's address; each model below is one of its deployments." : 'Its API, up to its version: such as https://llm.example.com/v1.'}</span>}
        </dd>
        {(d.type === 'openai' || d.type === 'azure') && (
          <>
            <dt>API</dt>
            <dd>
              <Select
                label="API"
                value={d.wireApi}
                options={[
                  { value: '', label: 'Chat completions', description: 'What most servers speak' },
                  { value: 'responses', label: 'Responses', description: "OpenAI's newest models" },
                ]}
                onChange={v => set({ wireApi: v === 'responses' ? 'responses' : '' })}
              />
            </dd>
          </>
        )}
        {d.type === 'azure' && (
          <>
            <dt>API version</dt>
            <dd>
              <Textfield className="set-mono" aria-label="Azure API version" placeholder="none" value={d.azureApiVersion} onInput={e => set({ azureApiVersion: valueOf(e) })} />
              <span className="set-note">Empty: Azure's v1 route. A version such as 2025-04-01-preview: each deployment's own route.</span>
            </dd>
          </>
        )}
        <dt>Headers</dt>
        <dd>
          <HeaderRows rows={d.headers} onChange={f => set(x => ({ headers: f(x.headers) }))} />
          {problems.headers ? <span className="set-invalid">{problems.headers}</span> : !!d.headers.length && <span className="set-note">Sent with each request, as the server needs. A key goes in Key below, never here.</span>}
        </dd>
        <dt>Key</dt>
        <dd>
          {provider ? (
            <KeyLine provider={provider.id} has={!!own.keys[provider.id]} words={keyWords(provider, !!own.keys[provider.id])} note={keyNote(!!own.keys[provider.id])} />
          ) : (
            <span className="set-note">Save the provider first, then set its key here.</span>
          )}
        </dd>
        <dt>Models</dt>
        <dd>
          <ModelRows models={d.models} onChange={f => set(x => ({ models: f(x.models) }))} />
          {problems.models && <span className="set-invalid">{problems.models}</span>}
          <span className="set-ro-line">
            <Button secondary icon="add" onClick={() => set(x => ({ models: [...x.models, EMPTY_MODEL] }))}>
              Add a model
            </Button>
            <Button secondary icon="cloud-download" disabled={!reachable || !!check.state?.busy} onClick={() => run('models')}>
              Fetch models
            </Button>
          </span>
          {check.state?.what === 'models' && <CheckResult state={check.state} />}
          {fetched && <ModelChooser have={d.models} fetched={fetched} onAdd={chosen => (set(x => ({ models: mergeModels(x.models, fetched, chosen) })), check.dropModels())} onClose={check.dropModels} />}
        </dd>
        <dt>Connection</dt>
        <dd>
          {ids.length ? (
            <span className="set-ro-line">
              <Select label="The model to test" value={testWith} options={d.models.filter(m => m.id.trim()).map(m => ({ value: m.id.trim(), label: m.name.trim() || m.id.trim() }))} onChange={setTryModel} />
              <Button secondary icon="plug" disabled={!reachable || !!problems.models || !!check.state?.busy} onClick={() => run('test')}>
                Test connection
              </Button>
            </span>
          ) : (
            <span className="set-note">Add a model to test the connection with it.</span>
          )}
          {!!ids.length && check.state?.what !== 'test' && <span className="set-note">The model answers one short line through the agents' own runtime, as an agent would ask it.</span>}
          {check.state?.what === 'test' && <CheckResult state={check.state} />}
        </dd>
      </dl>
      <div className="set-actions">
        <Button disabled={!dirty || !!Object.keys(problems).length || !!sent} onClick={save}>
          Save
        </Button>
        <Button secondary onClick={() => (setDraft(null), onClose())}>
          Cancel
        </Button>
        <span className="gap" />
        {provider && (
          <Button secondary icon="trash" onClick={() => setRemoving(true)}>
            Remove provider
          </Button>
        )}
      </div>
      {removing && provider && <Confirm text={`Remove the provider ${provider.name}? Its models leave the model menus${own.keys[provider.id] ? ', and its key is forgotten' : ''}.`} yes="Remove provider" onYes={remove} onNo={() => setRemoving(false)} />}
      <SaidLine said={said} />
    </div>
  )
}

type Header = ProviderDraft['headers'][number]

/** The extra headers as name and value rows; a row without a name is left out when saved. */
function HeaderRows({ rows, onChange }: { rows: Header[]; onChange: (f: (rows: Header[]) => Header[]) => void }) {
  const put = (i: number, h: Partial<Header> | null) => onChange(all => all.flatMap((x, j) => (j !== i ? [x] : h ? [{ ...x, ...h }] : [])))
  return (
    <div className="set-list-edit">
      {rows.map((h, i) => (
        <div key={i} className="set-pair">
          <Textfield className="set-mono" aria-label={`The name of header ${i + 1}`} placeholder="X-Team" value={h.name} onInput={e => put(i, { name: valueOf(e) })} />
          <Textfield className="set-mono" aria-label={`The value of header ${i + 1}`} placeholder="value" value={h.value} onInput={e => put(i, { value: valueOf(e) })} />
          <button type="button" className="icon-btn" title="Remove this header" aria-label={`Remove header ${h.name || i + 1}`} onClick={() => put(i, null)}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      <span className="set-ro-line">
        <Button secondary icon="add" onClick={() => onChange(all => [...all, { name: '', value: '' }])}>
          Add a header
        </Button>
        {!rows.length && <span className="set-note">None: most servers need none.</span>}
      </span>
    </div>
  )
}

/** The provider's models as rows of fields: the id the server knows, the name the menus show, its token limits, pictures and reasoning efforts. */
function ModelRows({ models, onChange }: { models: ModelDraft[]; onChange: (f: (models: ModelDraft[]) => ModelDraft[]) => void }) {
  if (!models.length) return <span className="set-note">None yet: fetch them from the server, or add one by hand.</span>
  const put = (i: number, m: Partial<ModelDraft> | ((m: ModelDraft) => Partial<ModelDraft>) | null) => onChange(all => all.flatMap((x, j) => (j !== i ? [x] : m ? [{ ...x, ...(typeof m === 'function' ? m(x) : m) }] : [])))
  const bad = (s: string) => !!s.trim() && !/^\d+$/.test(s.trim())
  return (
    <ul className="set-models" aria-label="Models">
      <li className="set-models-head" aria-hidden>
        <span>Model id</span>
        <span>Name in menus</span>
      </li>
      {models.map((m, i) => {
        const named = m.id.trim() || `model ${i + 1}`
        return (
          <li key={i} className="set-model">
            <Textfield className="set-mono" aria-label={`The id of ${named}`} placeholder="as the server knows it" value={m.id} onInput={e => put(i, { id: valueOf(e) })} />
            <Textfield aria-label={`The name of ${named} in menus`} placeholder={m.id.trim()} value={m.name} onInput={e => put(i, { name: valueOf(e) })} />
            <button type="button" className="icon-btn" title="Remove this model" aria-label={`Remove ${named}`} onClick={() => put(i, null)}>
              <Icon name="close" />
            </button>
            <span className="set-model-more">
              <span className="set-model-field" title="The most tokens it reads at once; empty: the agents' runtime knows the model">
                Context
                <Textfield className="set-mono" aria-label={`${named}'s context tokens`} value={m.contextTokens} invalid={bad(m.contextTokens)} onInput={e => put(i, { contextTokens: valueOf(e) })} />
              </span>
              <span className="set-model-field" title="The most tokens of one answer; empty: the agents' runtime knows the model">
                Output
                <Textfield className="set-mono" aria-label={`${named}'s output tokens`} value={m.outputTokens} invalid={bad(m.outputTokens)} onInput={e => put(i, { outputTokens: valueOf(e) })} />
              </span>
              <Checkbox className="set-check" checked={m.vision} onChange={e => put(i, { vision: (e.target as HTMLInputElement).checked })}>
                Takes pictures
              </Checkbox>
              <span className="set-model-field" role="group" aria-label={`${named}'s reasoning efforts`}>
                Reasoning
                {EFFORTS.map(x => (
                  <Checkbox
                    key={x}
                    className="set-check"
                    checked={m.efforts.includes(x)}
                    onChange={e => {
                      const on = (e.target as HTMLInputElement).checked
                      put(i, now => ({ efforts: on ? [...now.efforts.filter(y => y !== x), x] : now.efforts.filter(y => y !== x) }))
                    }}
                  >
                    {EFFORT_WORDS[x]}
                  </Checkbox>
                ))}
              </span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** The models a server listed that the form lacks, to tick the ones to add; a filter once there are more than a few. */
function ModelChooser({ have, fetched, onAdd, onClose }: { have: ModelDraft[]; fetched: ProviderModel[]; onAdd: (chosen: string[]) => void; onClose: () => void }) {
  const [find, setFind] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const left = modelsToAdd(have, fetched)
  const shown = modelsToAdd(have, fetched, find)
  if (!left.length) return <p className="set-note">{fetched.length ? 'The list above has every model the server lists.' : 'The server lists no models.'}</p>
  const tick = (id: string, on: boolean) => setChosen(c => (on ? [...c, id] : c.filter(x => x !== id)))
  return (
    <div className="set-chooser">
      <p className="set-note">{left.length === fetched.length ? 'Tick the ones to add.' : `${left.length} of them ${left.length === 1 ? "isn't" : "aren't"} in the list yet: tick the ones to add.`}</p>
      {left.length > 6 && (
        <Textfield className="set-text" aria-label="Filter the models" placeholder={`Filter ${plural(left.length, 'model')}`} value={find} onInput={e => setFind(valueOf(e))}>
          <span slot="content-before" className="codicon codicon-filter" aria-hidden />
        </Textfield>
      )}
      <ul className="set-choices" aria-label="Models the server lists">
        {shown.map(m => (
          <li key={m.id}>
            <Checkbox className="set-check" checked={chosen.includes(m.id)} onChange={e => tick(m.id, (e.target as HTMLInputElement).checked)}>
              <span className="set-mono">{m.id}</span>
              {[m.name && m.name !== m.id ? m.name : '', m.contextTokens ? `${tokensWord(m.contextTokens)} context` : '', m.vision ? 'pictures' : ''].filter(Boolean).map(x => (
                <span key={x} className="set-choice-fact">
                  {x}
                </span>
              ))}
            </Checkbox>
          </li>
        ))}
        {!shown.length && <li className="set-empty">No model by that name.</li>}
      </ul>
      <div className="set-actions">
        <Button disabled={!chosen.length} onClick={() => onAdd(chosen)}>
          {chosen.length ? `Add ${plural(chosen.length, 'model')}` : 'Add models'}
        </Button>
        <Button secondary disabled={!shown.length || shown.every(m => chosen.includes(m.id))} onClick={() => setChosen(c => [...new Set([...c, ...shown.map(m => m.id)])])}>
          {find.trim() ? 'Tick the ones shown' : 'Tick all'}
        </Button>
        <Button secondary onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}

/** How the latest check of this provider went: each step serve tried, then its one-line answer. */
function CheckResult({ state }: { state: CheckState }) {
  return (
    <div className="set-check-result">
      {!!state.steps.length && (
        <ul className="set-steps" aria-label="The check's steps">
          {state.steps.map((s, i) => (
            <li key={i} className={s.ok ? 'ok' : 'bad'}>
              <Icon name={s.ok ? 'pass' : 'error'} label={s.ok ? 'worked' : 'failed'} />
              <span className="set-step-name">{s.step}</span>
              <span className="set-step-text">{s.text}</span>
              {s.ms !== undefined && <span className="set-step-ms">{msWords(s.ms)}</span>}
            </li>
          ))}
        </ul>
      )}
      <SaidLine said={state.busy ? { busy: true, text: state.what === 'models' ? 'Asking the server for its models…' : 'Testing the connection…' } : (state.said ?? null)} />
    </div>
  )
}

/** A key's state and its buttons: the extension asks for the key in the editor's own masked input; the page only hears whether one is kept. */
function KeyLine({ provider, has, words, note }: { provider: string; has: boolean; words: { text: string; warn?: true }; note: string }) {
  const { said, setSaid } = useSaid()
  useEffect(() => setSaid(null), [has, setSaid])
  return (
    <>
      <span className="set-ro-line">
        <span className={`set-key${words.warn ? ' warn' : ''}`}>
          {has ? <Icon name="key" /> : words.warn && <Icon name="warning" />}
          {words.text}
        </span>
        <Button secondary icon="key" onClick={() => (tell({ type: 'api-key', provider }), setSaid({ busy: false, text: 'Type the key in the box at the top of the editor.' }))}>
          {has ? 'Change key…' : 'Set key…'}
        </Button>
        {has && (
          <Button secondary onClick={() => tell({ type: 'api-key', provider, forget: true })}>
            Forget key
          </Button>
        )}
      </span>
      {said ? <SaidLine said={said} /> : <span className="set-note">{note}</span>}
    </>
  )
}

function CursorKey({ ctx, has }: { ctx: Ctx; has: boolean }) {
  const agents = ctx.view.settings?.agents ?? ctx.lead.agents.list.find(a => a.id === ctx.lead.agents.current)
  return (
    <Item id="cursor-key" label="Cursor API key" scope="secret" wide about="Cursor's agents run on the Cursor account signed in to this editor. Set a key only to run them on another Cursor account.">
      <KeyLine provider="cursor" has={has} words={{ text: has ? 'Key set' : 'Not set' }} note={agents && agents.id !== 'cursor' ? `Not used now: the agents here are ${agents.name}'s.` : keyNote(has)} />
    </Item>
  )
}
