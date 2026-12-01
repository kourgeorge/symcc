// The Settings page's projects section.

import { useEffect, useState } from 'react'
import type { PanelProject } from '../../protocol'
import { ask } from './bridge'
import { Icon } from './parts'
import { Button, Textfield, focusMe, valueOf } from './ui'
import { MAX_COMMANDS, plural, samePath, baseName, domId, Ctx, useSaid, SaidLine, Confirm, TextLine, ListEdit } from './settings-controls'

export const PROJECT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/

export function Warning({ text }: { text: string }) {
  return (
    <p className="set-warn">
      <Icon name="warning" />
      <span>{text}</span>
    </p>
  )
}

/* ---------- projects ---------- */

/** A project name for folder `path`: its folder's name, made a valid one and not one the board has. */
export function projectName(path: string, taken: (n: string) => boolean): string {
  const base = baseName(path).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'project'
  let name = base
  for (let i = 2; taken(name); i++) name = `${base}-${i}`
  return name
}

export function ProjectsPart({ ctx }: { ctx: Ctx }) {
  const s = ctx.view.settings
  const [adding, setAdding] = useState<{ name: string; path: string } | null>(null)
  const { said, run } = useSaid()
  if (!s) return null
  const taken = (n: string) => s.projects.some(p => p.name.toLowerCase() === n.toLowerCase())
  const folders = (ctx.editor?.folders ?? []).slice(1).filter(f => !s.projects.some(p => samePath(p.path, f)) && !samePath(f, s.root))
  const add = (name: string, path: string) => void run(ask({ type: 'project', action: 'add', name, path })).then(ok => ok && setAdding(null))
  const pick = () => void ask({ type: 'pick-folder', title: "Choose the project's folder" }).then(path => path && setAdding({ name: projectName(path, taken), path }), (e: Error) => ctx.onSay(e.message, true))
  return (
    <>
      <ul className="set-rows">
        {ctx.show('project-root') && (
          <li className="set-row">
            <div className="set-row-head set-static" title={`The board's folder: ${s.root}`}>
              <Icon name="blank" />
              <Icon name="home" />
              <span className="set-name">{baseName(s.root)}</span>
              <span className="set-desc set-mono-end">{s.root}</span>
              <span className="set-end">{s.workspace ? "the board's folder, no git repository" : "the board's folder"}</span>
            </div>
          </li>
        )}
        {s.projects.map(p => ctx.show(`project-${p.name}`) && <ProjectRow key={p.name} ctx={ctx} p={p} />)}
        {folders.map(
          f =>
            ctx.show(`folder-${f}`) && (
              <li key={f} className="set-row">
                <button type="button" className="set-row-head set-new" title={`${f} is a folder of this workspace: add it to the board as a project`} onClick={() => add(projectName(f, taken), f)}>
                  <Icon name="blank" />
                  <Icon name="add" />
                  <span>
                    Add <span className="set-name">{baseName(f)}</span> as a project
                  </span>
                  <span className="set-desc set-mono-end">{f}</span>
                </button>
              </li>
            ),
        )}
        {ctx.show('project-add') && (
          <li className={`set-row${adding ? ' open' : ''}`} id={domId('project-add')}>
            <button type="button" className="set-row-head set-new" aria-expanded={!!adding} onClick={() => (adding ? setAdding(null) : ctx.editor ? pick() : setAdding({ name: '', path: '' }))}>
              <Icon name={adding ? 'chevron-down' : 'chevron-right'} />
              <Icon name="add" />
              <span>Add a project…</span>
            </button>
            {adding && <AddProject ctx={ctx} start={adding} taken={taken} busy={!!said?.busy} onAdd={add} onCancel={() => setAdding(null)} onPick={pick} />}
          </li>
        )}
      </ul>
      <SaidLine said={said} />
    </>
  )
}

export function AddProject({ ctx, start, taken, busy, onAdd, onCancel, onPick }: { ctx: Ctx; start: { name: string; path: string }; taken: (n: string) => boolean; busy: boolean; onAdd: (name: string, path: string) => void; onCancel: () => void; onPick: () => void }) {
  const [name, setName] = useState(start.name)
  const [path, setPath] = useState(start.path)
  useEffect(() => (setName(start.name), setPath(start.path)), [start])
  const n = name.trim()
  const problem = !n ? 'A project needs a name; tasks name their project by it.' : !PROJECT_NAME.test(n) || n === '..' ? 'Use letters, digits, ., - and _ only.' : taken(n) ? `The board has a project ${n} already.` : ''
  const p = path.trim()
  const ready = !problem && !!p
  return (
    <div className="set-edit">
      <dl className="set-form">
        <dt>Folder</dt>
        <dd className={ctx.editor ? 'set-ro-line' : undefined}>
          {ctx.editor ? (
            <>
              <code className="set-path">{p}</code>
              <Button secondary icon="folder-opened" onClick={onPick}>
                Another…
              </Button>
            </>
          ) : (
            <Textfield className="set-wide set-mono" aria-label="Folder" placeholder="/full/path/of/the/repository" value={path} ref={focusMe} onInput={e => setPath(valueOf(e))} />
          )}
        </dd>
        <dt>Name</dt>
        <dd>
          <Textfield className="set-mono" aria-label="Name" value={name} invalid={!!problem} ref={ctx.editor ? focusMe : undefined} onInput={e => setName(valueOf(e))} onKeyDown={e => e.key === 'Enter' && ready && onAdd(n, p)} />
          {problem ? <span className="set-invalid">{problem}</span> : <span className="set-note">Tasks name their project by it.</span>}
        </dd>
      </dl>
      <div className="set-actions">
        <Button disabled={!ready || busy} onClick={() => onAdd(n, p)}>
          Add the project
        </Button>
        <Button secondary onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

export function ProjectRow({ ctx, p }: { ctx: Ctx; p: PanelProject }) {
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const { said, run } = useSaid()
  const facts = [p.testCommands.length ? plural(p.testCommands.length, 'test command') : 'no test command', p.openTasks ? plural(p.openTasks, 'open task') : ''].filter(Boolean).join(' · ')
  const move = (path: string) => void run(ask({ type: 'project', action: 'path', name: p.name, path }))
  const pick = () => void ask({ type: 'pick-folder', title: `The folder of ${p.name}` }).then(path => path && !samePath(path, p.path) && move(path), (e: Error) => ctx.onSay(e.message, true))
  const remove = () => {
    setRemoving(false)
    ask({ type: 'project', action: 'remove', name: p.name }).then(
      t => ctx.onSay(t || `Removed the project ${p.name}.`),
      (e: Error) => ctx.onSay(e.message, true),
    )
  }
  const tasks = p.openTasks ? `${plural(p.openTasks, 'open task')} name${p.openTasks === 1 ? 's' : ''} it and can't run until you add it again.` : "Tasks that name it can't run until you add it again."
  return (
    <li className={`set-row${open ? ' open' : ''}`} id={domId(`project-${p.name}`)}>
      <button type="button" className="set-row-head" aria-expanded={open} title={`${p.name}: ${p.path}`} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
        <Icon name={p.testCommands.length ? 'repo' : 'warning'} />
        <span className="set-name">{p.name}</span>
        <span className="set-desc set-mono-end">{p.path}</span>
        <span className="set-end">{facts}</span>
      </button>
      {open && (
        <div className="set-edit">
          <dl className="set-form">
            <dt>Folder</dt>
            <dd className={ctx.editor ? 'set-ro-line' : undefined}>
              {ctx.editor ? (
                <>
                  <code className="set-path">{p.path}</code>
                  <Button secondary icon="folder-opened" disabled={!!said?.busy} onClick={pick}>
                    Change…
                  </Button>
                </>
              ) : (
                <TextLine label="Folder" mono value={p.path} onSave={move} />
              )}
            </dd>
            <dt>Test commands</dt>
            <dd>
              <ListEdit items={p.testCommands} max={MAX_COMMANDS} noun="command" placeholder="Add a command, such as npm test" disabled={!!said?.busy} onSave={cmds => void run(ask({ type: 'project', action: 'tests', name: p.name, testCommands: cmds }))} />
              <span className="set-note">{p.testCommands.length ? 'They run in its folder before its tasks merge.' : 'None yet: its tasks merge without tests.'} A project never runs the board's test commands.</span>
            </dd>
          </dl>
          <div className="set-actions">
            <Button secondary icon="trash" onClick={() => setRemoving(true)}>
              Remove the project
            </Button>
          </div>
          {removing && <Confirm text={`Remove ${p.name} from the board? Its folder stays as it is. ${tasks}`} yes="Remove the project" onYes={remove} onNo={() => setRemoving(false)} />}
          <SaidLine said={said} />
        </div>
      )}
    </li>
  )
}

/* ---------- scouts ---------- */
