// The Settings page's roles and task types sections.

import { useContext, useEffect, useState, type ReactNode } from 'react'
import type { DefFields, PanelKind, PanelRole } from '../../protocol'
import { ask } from './bridge'
import { FileButton, Icon } from './parts'
import { Button, Textarea, Textfield, focusMe, valueOf } from './ui'
import { CHECKER, same, words, domId, Ctx, Dir, useSaid, SaidLine, Confirm, place, Select, Check, agentName, agentOptions, effectiveWorkerAgents, modelOptions, useAgentModels } from './settings-controls'
import { Warning } from './settings-projects'

/** How a task type's workflow runs (src/engine/core/workflows.ts summaries). */
export const WORKFLOW: Record<string, string> = {
  code: 'the worker changes project files; then the optional check, the tests and the merge',
  investigation: 'the worker finds an answer and hands it back; nothing is committed or merged, and you read it',
  errand: 'work outside the project or with nothing to merge; the task ends done when the worker hands back',
}
export const WORKFLOW_ICON: Record<string, string> = { code: 'git-merge', investigation: 'search', errand: 'checklist' }

/** The roles and task types that are always on (src/engine/core/roles.ts, kinds.ts), and the role only the Checker setting uses. */
export const ALWAYS_ON: Record<'role' | 'kind', string[]> = { role: ['general'], kind: ['change', 'investigation'] }
/** A role's or task type's name (src/engine/core/def-files.ts DEF_NAME), and a project's (src/engine/core/test-sets.ts isProjectName). */
export const DEF_NAME = /^[A-Za-z0-9_-]{1,64}$/
export type Def = PanelRole | PanelKind
export type RoleDraft = { description: string; agents: string; model: string; skills: string; web: boolean; prose: boolean; prompt: string }
export type KindDraft = { description: string; body: string }

export const roleDraft = (r: PanelRole): RoleDraft => ({ description: r.description, agents: r.agents ?? '', model: r.model ?? '', skills: r.skills.join(', '), web: r.web, prose: r.prose, prompt: r.prompt })
export const kindDraft = (k: PanelKind): KindDraft => ({ description: k.description, body: k.body })
export const skillList = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean)

/** The fields of draft `d` that differ from role `r`: what a save sends. */
export function roleChanges(r: PanelRole, d: RoleDraft): DefFields {
  const f: DefFields = {}
  if (d.description.trim() !== r.description) f.description = d.description.trim()
  if (d.agents.trim() !== (r.agents ?? '')) f.agents = d.agents.trim()
  if (d.model.trim() !== (r.model ?? '')) f.model = d.model.trim()
  if (!same(skillList(d.skills), r.skills)) f.skills = skillList(d.skills)
  if (d.web !== r.web) f.web = d.web
  if (d.prose !== r.prose) f.prose = d.prose
  if (d.prompt !== r.prompt) f.prompt = d.prompt
  return f
}

export function kindChanges(k: PanelKind, d: KindDraft): DefFields {
  const f: DefFields = {}
  if (d.description.trim() !== k.description) f.description = d.description.trim()
  if (d.body !== k.body) f.body = d.body
  return f
}

export function DefsPart({ ctx, noun }: { ctx: Ctx; noun: 'role' | 'kind' }) {
  const s = ctx.view.settings
  const [made, setMade] = useState<string | null>(null)
  if (!s) return null
  const defs: Def[] = noun === 'role' ? s.roles : s.kinds
  return (
    <ul className="set-rows">
      {noun === 'role'
        ? s.roles.map(r => ctx.show(`role-${r.name}`) && <RoleRow key={r.name} ctx={ctx} role={r} made={made} />)
        : s.kinds.map(k => ctx.show(`kind-${k.name}`) && <KindRow key={k.name} ctx={ctx} kind={k} made={made} />)}
      {ctx.show(`${noun}-new`) && <NewDef ctx={ctx} noun={noun} names={defs.map(d => d.name)} onMade={setMade} />}
    </ul>
  )
}

/** A role's or task type's row: its name, what it is for, and at its end what sets it apart; it opens to its editor. */
export function DefHead({ def, open, icon, end, dirty, onToggle }: { def: Def; open: boolean; icon: string; end?: ReactNode; dirty: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="set-row-head" aria-expanded={open} title={`${def.name}: ${def.description}`} onClick={onToggle}>
      <Icon name={open ? 'chevron-down' : 'chevron-right'} />
      <Icon name={def.warning ? 'warning' : icon} />
      <span className="set-name">{def.name}</span>
      <span className="set-desc">{def.description}</span>
      {end}
      {dirty && !open && <span className="set-end">not saved</span>}
      {def.off && def.name !== CHECKER && <span className="tag">off</span>}
      {def.source !== 'built-in' && <span className="tag">{def.source}</span>}
    </button>
  )
}

/** Where a role's or task type's file is and what saving does with it. */
export function DefSource({ noun, def, root }: { noun: 'role' | 'kind'; def: Def; root?: string }) {
  const dir = useContext(Dir)
  const word = noun === 'role' ? 'role' : 'task type'
  const own = `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/${def.name}.md`
  const file = (
    <FileButton className="link set-file" path={def.path} root={root}>
      {def.file}
    </FileButton>
  )
  return (
    <p className="set-edit-about">
      {def.source === 'built-in' ? (
        <>
          symcc's own {word}, from {file}. Saving a change writes <code>{own}</code>, which this project then uses in its place.
        </>
      ) : def.source === 'replaced' ? (
        <>This project's {file}, in place of symcc's {word} of that name.</>
      ) : (
        <>This project's own {word}, in {file}.</>
      )}
    </p>
  )
}

/**
 * The buttons under a role's or task type's editor: Save and Cancel for the fields; Turn off or on, Use symcc's (for a
 * project's file in place of symcc's) and Remove (for the project's own) act at once, the last two after asking.
 */
export function DefActions({ noun, def, root, dirty, valid, busy, canToggle, act, onSave, onCancel }: { noun: 'role' | 'kind'; def: Def; root?: string; dirty: boolean; valid: boolean; busy: boolean; canToggle: boolean; act: (action: 'on' | 'off' | 'reset' | 'remove') => void; onSave: () => void; onCancel: () => void }) {
  const [asking, setAsking] = useState<'reset' | 'remove' | null>(null)
  const word = noun === 'role' ? 'role' : 'task type'
  return (
    <>
      <div className="set-actions">
        <Button disabled={!dirty || !valid || busy} onClick={onSave}>
          Save
        </Button>
        <Button secondary onClick={onCancel}>
          Cancel
        </Button>
        <span className="gap" />
        {canToggle && (
          <Button secondary disabled={busy} onClick={() => act(def.off ? 'on' : 'off')}>
            {def.off ? 'Turn on' : 'Turn off'}
          </Button>
        )}
        {def.source === 'replaced' && (
          <Button secondary disabled={busy} onClick={() => setAsking('reset')}>
            Use symcc's
          </Button>
        )}
        {def.source === 'project' && (
          <Button secondary disabled={busy} icon="trash" onClick={() => setAsking('remove')}>
            Remove
          </Button>
        )}
        <FileButton button icon="go-to-file" path={def.path} root={root} words="file" />
      </div>
      {asking === 'reset' && <Confirm text={`Use symcc's ${word} ${def.name} again? This deletes ${def.file}, and the changes made in it.`} yes="Use symcc's" onYes={() => (setAsking(null), act('reset'))} onNo={() => setAsking(null)} />}
      {asking === 'remove' && <Confirm text={`Remove the ${word} ${def.name}? This deletes ${def.file}.`} yes={`Remove the ${word}`} onYes={() => (setAsking(null), act('remove'))} onNo={() => setAsking(null)} />}
    </>
  )
}

/** Sends a role's or task type's change to serve; a removed one leaves the list, so its answer goes in a toast. */
export function useDef(ctx: Ctx, noun: 'role' | 'kind', name: string) {
  const { said, run } = useSaid()
  const send = (action: 'add' | 'save' | 'on' | 'off' | 'reset' | 'remove', fields?: DefFields) => {
    const p = ask({ type: 'def', noun, name, action, ...(fields ? { fields } : {}) })
    if (action !== 'remove') return run(p)
    return p.then(
      t => (ctx.onSay(t || `Removed ${name}.`), true),
      (e: Error) => (ctx.onSay(e.message, true), false),
    )
  }
  return { said, send }
}

export function RoleRow({ ctx, role, made }: { ctx: Ctx; role: PanelRole; made: string | null }) {
  const [open, setOpen] = useState(made === role.name)
  const [draft, setDraft] = useState<RoleDraft | null>(null)
  const { said, send } = useDef(ctx, 'role', role.name)
  useEffect(() => {
    if (made === role.name) setOpen(true)
  }, [made, role.name])
  const d = draft ?? roleDraft(role)
  const fields = roleChanges(role, d)
  const dirty = Object.keys(fields).length > 0
  const set = (p: Partial<RoleDraft>) => setDraft({ ...d, ...p })
  const checker = role.name === CHECKER
  const defaultAgent = effectiveWorkerAgents(ctx)
  const roleAgent = effectiveWorkerAgents(ctx, d.agents)
  useAgentModels(ctx, open ? roleAgent : undefined)
  const facts = [role.agents && agentName(ctx, role.agents), role.model, ...role.skills].filter(Boolean).join(' · ')
  const end = checker
    ? <span className="set-end">{facts ? `${facts} · used by the Checker setting` : 'used by the Checker setting'}</span>
    : facts && <span className="set-end set-mono-end">{facts}</span>
  const save = () => void send('save', fields).then(ok => ok && setDraft(null))
  return (
    <li className={`set-row${open ? ' open' : ''}${role.off && !checker ? ' off' : ''}`} id={domId(`role-${role.name}`)}>
      <DefHead def={role} open={open} icon="person" dirty={dirty} onToggle={() => setOpen(o => !o)} end={end} />
      {open && (
        <div className="set-edit">
          <DefSource noun="role" def={role} root={ctx.view.settings?.root} />
          {role.warning && <Warning text={role.warning} />}
          {checker && (
            <p className="set-edit-about">
              Only the{' '}
              <button type="button" className="link" onClick={() => ctx.goTo('board-checker')}>
                Checker setting
              </button>{' '}
              uses it, to look at each change before it merges; it is never a task's role and can't be turned off. Its checklist can still be changed.
            </p>
          )}
          {ALWAYS_ON.role.includes(role.name) && <p className="set-edit-about">A task with no role gets this one, so it is always on.</p>}
          <dl className="set-form">
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" value={d.description} invalid={!d.description.trim()} onInput={e => set({ description: valueOf(e) })} />
              {!d.description.trim() && <span className="set-invalid">A role needs a description: the lead picks roles by it.</span>}
            </dd>
            <dt>Agents</dt>
            <dd>
              <Select
                label="Agents"
                value={d.agents}
                options={agentOptions(ctx, d.agents, defaultAgent ? `Default (${agentName(ctx, defaultAgent)})` : 'Default', 'Uses the Worker agents setting (or Lead agents when empty)')}
                onChange={v => set({ agents: v })}
              />
            </dd>
            <dt>Model</dt>
            <dd>
              <Select combobox label="Model" value={d.model} options={modelOptions(ctx, d.model, roleAgent)} onChange={v => set({ model: v })} />
            </dd>
            <dt>Skills</dt>
            <dd>
              <Textfield className="set-wide set-mono" aria-label="Skills" placeholder="none" value={d.skills} onInput={e => set({ skills: valueOf(e) })} />
              <span className="set-note">Skill names, separated by commas; its workers are pointed at them.</span>
            </dd>
            <dt>Tools</dt>
            <dd className="set-checks">
              <Check checked={d.web} onChange={on => set({ web: on })}>
                Web access: its workers can search and read the web
              </Check>
              <Check checked={d.prose} onChange={on => set({ prose: on })}>
                Prose only: its change tasks may only change prose files (.md), and their tests are skipped
              </Check>
            </dd>
            <dt>Checklist</dt>
            <dd>
              <Textarea className="set-wide" aria-label="Checklist" monospace rows={7} resize="vertical" value={d.prompt} onInput={e => set({ prompt: valueOf(e) })} />
            </dd>
          </dl>
          <DefActions noun="role" def={role} root={ctx.view.settings?.root} dirty={dirty} valid={!!d.description.trim()} busy={!!said?.busy} canToggle={!checker && !ALWAYS_ON.role.includes(role.name)} act={a => void send(a)} onSave={save} onCancel={() => (setDraft(null), setOpen(false))} />
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

export function KindRow({ ctx, kind, made }: { ctx: Ctx; kind: PanelKind; made: string | null }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<KindDraft | null>(null)
  const { said, send } = useDef(ctx, 'kind', kind.name)
  useEffect(() => {
    if (made === kind.name) setOpen(true)
  }, [made, kind.name])
  const d = draft ?? kindDraft(kind)
  const fields = kindChanges(kind, d)
  const dirty = Object.keys(fields).length > 0
  const set = (p: Partial<KindDraft>) => setDraft({ ...d, ...p })
  const flow = kind.workflow ?? 'code'
  const save = () => void send('save', fields).then(ok => ok && setDraft(null))
  return (
    <li className={`set-row${open ? ' open' : ''}${kind.off ? ' off' : ''}`} id={domId(`kind-${kind.name}`)}>
      <DefHead def={kind} open={open} icon={WORKFLOW_ICON[flow] ?? 'git-merge'} dirty={dirty} onToggle={() => setOpen(o => !o)} end={flow !== 'code' && flow !== kind.name && <span className="set-end">{flow}</span>} />
      {open && (
        <div className="set-edit">
          <DefSource noun="kind" def={kind} root={ctx.view.settings?.root} />
          {kind.warning && <Warning text={kind.warning} />}
          {ALWAYS_ON.kind.includes(kind.name) && <p className="set-edit-about">It is one of the two ways a task runs, so it is always on.</p>}
          <dl className="set-form">
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" value={d.description} invalid={!d.description.trim()} onInput={e => set({ description: valueOf(e) })} />
              {!d.description.trim() && <span className="set-invalid">A task type needs a description: the lead picks task types by it.</span>}
            </dd>
            <dt>Workflow</dt>
            <dd className="set-ro-line">
              <code>{flow}</code>
              <span className="set-note">{WORKFLOW[flow] ?? ''}</span>
            </dd>
            <dt>Instructions</dt>
            <dd>
              <Textarea className="set-wide" aria-label="Instructions" monospace rows={5} resize="vertical" value={d.body} onInput={e => set({ body: valueOf(e) })} />
              <span className="set-note">What a worker on such a task is told, besides the task itself.</span>
            </dd>
          </dl>
          <DefActions noun="kind" def={kind} root={ctx.view.settings?.root} dirty={dirty} valid={!!d.description.trim()} busy={!!said?.busy} canToggle={!ALWAYS_ON.kind.includes(kind.name)} act={a => void send(a)} onSave={save} onCancel={() => (setDraft(null), setOpen(false))} />
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

/** The last row of the roles or the task types: a new one, by its name and what it is for; its editor opens once it is made. */
export function NewDef({ ctx, noun, names, onMade }: { ctx: Ctx; noun: 'role' | 'kind'; names: string[]; onMade: (name: string) => void }) {
  const dir = useContext(Dir)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const { said, run } = useSaid()
  const word = noun === 'role' ? 'role' : 'task type'
  const n = name.trim()
  const problem = !n ? '' : !DEF_NAME.test(n) ? 'Use letters, digits, - and _ only.' : names.some(x => x.toLowerCase() === n.toLowerCase()) ? `There is a ${word} ${n} already.` : ''
  const close = () => (setOpen(false), setName(''), setDescription(''))
  const make = () =>
    void run(ask({ type: 'def', noun, name: n, action: 'add', fields: { description: description.trim() } })).then(ok => {
      if (!ok) return
      onMade(n)
      close()
    })
  return (
    <li className={`set-row${open ? ' open' : ''}`} id={domId(`${noun}-new`)}>
      <button type="button" className="set-row-head set-new" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name="add" />
        <span>New {word}…</span>
      </button>
      {open && (
        <div className="set-edit">
          <dl className="set-form">
            <dt>Name</dt>
            <dd>
              <Textfield className="set-mono" aria-label="Name" placeholder={noun === 'role' ? 'such as migrations' : 'such as chore'} value={name} invalid={!!problem} ref={focusMe} onInput={e => setName(valueOf(e))} />
              {problem ? <span className="set-invalid">{problem}</span> : <span className="set-note">Kept in {n ? `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/${n}.md` : `${dir}/${noun === 'role' ? 'roles' : 'kinds'}/`}</span>}
            </dd>
            <dt>Description</dt>
            <dd>
              <Textfield className="set-wide" aria-label="Description" placeholder={noun === 'role' ? 'what its workers are for, in a few words' : 'what such a task is, in a few words'} value={description} onInput={e => setDescription(valueOf(e))} onKeyDown={e => e.key === 'Enter' && n && !problem && description.trim() && make()} />
            </dd>
          </dl>
          <div className="set-actions">
            <Button disabled={!n || !!problem || !description.trim() || !!said?.busy} onClick={make}>
              Create the {word}
            </Button>
            <Button secondary onClick={close}>
              Cancel
            </Button>
          </div>
          <SaidLine said={said} />
        </div>
      )}
      {!open && <SaidLine said={said} />}
    </li>
  )
}
