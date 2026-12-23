// The sidebar in the activity bar: a launcher and an inbox for the board panel, which is the board's one full home.
// The head says which board this is and switches its mode; under it what needs the owner and what runs, a row each,
// and the panel's pages to go to. Every row opens the panel: a need at the Chat page's Now pane, where it is decided, a running
// task on the Tasks tab.
import { useState } from 'react'
import type { BoardPage, PanelView, SymccUpdate } from '../../protocol'
import { Banners, EngineScreen, ModeMenu, NoticeLine, OffScreen, UpdateButton, useNotice, useSymcc, type EditorInfo, type Say } from './App'
import { LANE_ICON } from './now-lanes'
import { NEED_ICON } from './now-needs'
import { tell } from './bridge'
import { Icon, IdleNote, Linked, TaskId, ago, stageWord, useNow } from './parts'
import { Badge, Collapsible } from './ui'
import './sidebar.css'

const go = (page: BoardPage, task?: string) => tell({ type: 'open-board', page, ...(task ? { task } : {}) })

export function Sidebar() {
  const s = useSymcc()
  const [notice, say] = useNotice()
  // the Update button's question while workers run (T-1847)
  const [asking, setAsking] = useState(false)
  const v = s.view
  return (
    <div className="sidebar">
      {s.engine.state !== 'ready' && !v ? (
        <EngineScreen engine={s.engine} />
      ) : v && !v.on ? (
        <OffScreen view={v} onSay={say} />
      ) : v ? (
        <>
          <Head view={v} onSay={say} update={s.update} editor={s.editor} asking={asking} onAsking={setAsking} />
          <Banners view={v} network={s.network} onSay={say} />
          <div className="views">
            <Needs view={v} />
            <Running view={v} />
            <GoTo view={v} busy={s.busy} />
          </div>
        </>
      ) : (
        <EngineScreen engine={{ state: 'starting' }} />
      )}
      <NoticeLine notice={notice} />
    </div>
  )
}

function Head({ view, onSay, update, editor, asking, onAsking }: { view: PanelView; onSay: Say; update: SymccUpdate | null; editor: EditorInfo | null; asking: boolean; onAsking: (on: boolean) => void }) {
  const c = view.counts
  return (
    <header className="sb-head">
      <span className="head-project" title={view.branch ? `New tasks merge into ${view.branch}` : undefined}>
        <b>{view.project}</b>
        {view.branch && (
          <span className="dim">
            <Icon name="git-branch" />
            {view.branch}
          </span>
        )}
      </span>
      <ModeMenu view={view} onSay={onSay} />
      <UpdateButton update={update} editor={editor} running={c.running} asking={asking} onAsking={onAsking} />
      <p className="sb-counts dim">
        {c.running} running · {c.next} next · {c.doneToday} done today
      </p>
    </header>
  )
}

/** What needs the owner, a row each (newest first, as the board has them); a row opens it in the Chat page's Now pane. */
export function Needs({ view }: { view: PanelView }) {
  const now = useNow(30_000)
  return (
    <Collapsible heading="Needs you" open className="view is-needs">
      {!!view.needs.length && (
        <Badge slot="decorations" variant="activity-bar-counter">
          {view.needs.length}
        </Badge>
      )}
      {view.needs.length ? (
        <ul className="rows">
          {view.needs.map(n => {
            const about = n.meta.replace(`${n.id} · `, '')
            return (
              <li key={n.id} className={`need is-${n.kind}`}>
                <button type="button" className="row" title={`${n.title} · ${about}`} onClick={() => go('now', n.id)}>
                  <Icon name={NEED_ICON[n.kind]} />
                  {/^T-\d+$/.test(n.id) ? <TaskId id={n.id} /> : <span className="id">{n.id}</span>}
                  <span className="title">
                    <Linked text={n.title} />
                  </span>
                  <span className="sr">
                    , {about}
                  </span>
                  {n.sinceMs !== undefined && <span className="row-end">{ago(n.sinceMs, now)}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="empty">
          <Icon name="pass" /> Nothing needs you.
        </p>
      )}
    </Collapsible>
  )
}

/** What runs, a line each with the stage it is at; a row opens the task on the Tasks tab. */
export function Running({ view }: { view: PanelView }) {
  const running = view.lanes.filter(l => l.doneMs === undefined && l.stations[l.at] !== 'you')
  return (
    <Collapsible heading="Running" open className="view">
      {!!running.length && (
        <Badge slot="decorations" variant="counter">
          {running.length}
        </Badge>
      )}
      {running.length ? (
        <ul className="rows">
          {running.map(l => {
            const station = l.stations[l.at]!
            return (
              <li key={l.id} className="lane">
                <button type="button" className="row" title={`${l.id} ${l.title} · ${stageWord(station, view.stages)}`} onClick={() => go('board', l.id)}>
                  <Icon name={l.agent ? 'loading' : (LANE_ICON[station] ?? 'circle-large-outline')} />
                  <TaskId id={l.id} />
                  <span className="title">
                    <Linked text={l.title} />
                  </span>
                  <span className="row-end">{stageWord(station, view.stages)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <IdleNote idle={view.idle} onTask={id => go('board', id)} compact />
      )}
    </Collapsible>
  )
}

/** The board panel's pages, each opened from here; the end of a row says what is there when that helps. */
const PAGES: { page: BoardPage; icon: string; word: string; end?: (v: PanelView, busy: boolean) => string }[] = [
  { page: 'now', icon: 'comment-discussion', word: 'Chat', end: (_, busy) => (busy ? 'working' : '') },
  { page: 'board', icon: 'project', word: 'Tasks', end: v => `${v.tasks.length}` },
  { page: 'trees', icon: 'repo-forked', word: 'Worktrees' },
  { page: 'scouts', icon: 'telescope', word: 'Scouts', end: v => (v.scouts.some(s => s.running) ? `${v.scouts.filter(s => s.running).length} running` : `${v.scouts.length || ''}`) },
  { page: 'memory', icon: 'book', word: 'Memory', end: v => `${v.orgMem.notes.length} / ${v.orgMem.max}` },
  { page: 'settings', icon: 'settings-gear', word: 'Settings' },
  { page: 'guide', icon: 'question', word: 'How symcc works' },
]

function GoTo({ view, busy }: { view: PanelView; busy: boolean }) {
  return (
    <Collapsible heading="Go to" open className="view">
      <ul className="rows">
        {PAGES.map(p => {
          const end = p.end?.(view, busy)
          return (
            <li key={p.page}>
              <button type="button" className="row" onClick={() => go(p.page)}>
                <Icon name={p.icon} />
                <span className="title">{p.word}</span>
                {end && <span className="row-end">{end}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </Collapsible>
  )
}
