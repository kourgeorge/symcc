import { useEffect, useRef, useState } from 'react'
import type { PanelAction, PanelActionId, PanelLane, PanelSeg, PanelStage, PanelStation, PanelStep, PanelTask, PanelTrain, PanelView } from '../../protocol'
import type { Focus, Say } from './App'
import { ask } from './bridge'
import { Segs, segsText } from './now-segs'
import { Icon, Linked, Size, TaskId, ago, duration, stageWord, tokensWord, useNow } from './parts'
import { stepIcon, stepWords } from './session'
import { LaneTrack } from './timeline'
import { Button, Textfield, focusMe, valueOf } from './ui'

/** T-1770: at most this many Next up tasks under the running ones; the rest are "+N more". */
const NEXT_SHOWN = 3

/**
 * T-1770: the Running view's Next up, under all the running tasks, like the Live tab's next up: the tasks free to start
 * and the stuck ones ("waits T-3, failed"), in start order, at most NEXT_SHOWN, then "+N more" for the other todo tasks.
 */
export function UpNextList({ view, onTask }: { view: PanelView; onTask: (id: string) => void }) {
  const up = view.upNext ?? { tasks: view.next.map(t => ({ id: t.id, title: t.title })), more: 0 }
  if (!up.tasks.length && !up.more) return null
  const shown = up.tasks.slice(0, NEXT_SHOWN)
  const more = up.tasks.length - shown.length + up.more
  const firstHidden = up.tasks[shown.length]?.id ?? up.firstMore
  return (
    <div className="up-next">
      <p className="row-sub dim" style={{ padding: '4px 12px 2px 16px', margin: 0, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        Up next
      </p>
      <ul className="rows" aria-label="Up next">
        {shown.map(t => (
          <li key={t.id}>
            <button type="button" className="row" onClick={() => onTask(t.id)} title={t.stuck ? `${t.id} ${t.title} (${t.stuck})` : `${t.id} ${t.title}`}>
              <Icon name="circle-large-outline" />
              <span className="task-ref">{t.id}</span>
              <span className="title"><Linked text={t.title} /></span>
              {t.stuck && <span className="row-end stuck" style={{ color: 'var(--warn)' }}>({t.stuck})</span>}
            </button>
          </li>
        ))}
        {more > 0 && (
          <li>
            {firstHidden ? (
              <button type="button" className="row more dim" onClick={() => onTask(firstHidden)}>
                +{more} more
              </button>
            ) : (
              <span className="empty">+{more} more</span>
            )}
          </li>
        )}
      </ul>
    </div>
  )
}

export const LANE_ICON: Partial<Record<string, string>> = { queue: 'clock', tests: 'beaker', you: 'bell-dot' }

/**
 * T-1888: the one header row over the running lanes, as Claude Code's Live tab: each column's stage name (core's names
 * in view.stages, widest first: "work✧", "wrk✧", "w✧") centred over its dot in every lane's track. The pane's width picks
 * the form with container queries (timeline.css), so the names never wrap.
 */
export function LaneHeader({ stages, columns }: { stages?: readonly PanelStage[]; columns?: readonly PanelStation[] }) {
  if (!columns?.length) return null
  return (
    <div className="lane-head" aria-hidden="true">
      <span className="lane-head-fill" />
      <span className="lane-head-track">
        {columns.map(c => {
          const names = stages?.find(s => s.id === c)?.names ?? [c]
          return (
            <span key={c} className="lane-head-cell" title={stageWord(c, stages)}>
              {names.map((name, n) => (
                <span key={n} className={`stage-name w${n}`}>
                  {name}
                </span>
              ))}
            </span>
          )
        })}
      </span>
      <span className="lane-head-end" />
    </div>
  )
}

/**
 * A running or just merged task as one row: where it is and for how long, and under it what its agent does now. A
 * running one always shows the board's own Pause and Drop (the engine stops its worker either way); Drop asks first.
 * T-1888: a running one draws its stage track on that title row (the title is cut to make room), lined up with the
 * header's `columns`; each running lane is its own block with a divider under it.
 * T-2022: the lane in `focus` (the one whose task page Back came from) is marked and takes the focus again.
 */
export function LaneRow({ lane, step, task, stages, columns, focus, onSay, onTask }: { lane: PanelLane; step?: PanelStep; task?: PanelTask; stages?: readonly PanelStage[]; columns?: readonly PanelStation[]; focus?: Focus | null; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(1000)
  const [confirm, setConfirm] = useState(false)
  const [why, setWhy] = useState('')
  const [sending, setSending] = useState<PanelActionId | null>(null)
  // only Back's focus: a Needs-you click on a task that also has a lane must land on the need above, not here
  const focused = !!focus?.back && focus.id === lane.id
  const li = useRef<HTMLLIElement | null>(null)
  useEffect(() => {
    if (focused) li.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [focus])
  const station = lane.stations[lane.at]
  const done = lane.doneMs !== undefined
  // T-1792: a merged lane says when, as the Live tab's: "merged 3m ago" ("merged just now" in its first minute)
  const mergedAgo = done ? (ago(lane.doneMs, now) === 'now' ? 'merged just now' : `merged ${ago(lane.doneMs, now)} ago`) : ''
  const what = done ? '' : station === 'you' ? 'waits for you' : station === 'queue' && lane.place ? `#${lane.place}` : `${stageWord(station!, stages)}${lane.sinceMs !== undefined ? ` ${duration(now - lane.sinceMs)}` : ''}`
  // T-1935: with its track drawn, the track shows the stage (and "you" as waiting) and the meta line the time, so the
  // right end keeps only the queue place "#2", which nothing else shows; the stage and time move to the row's tooltip
  const tracked = !done && !!task
  const end = tracked ? (station === 'queue' && lane.place ? `#${lane.place}` : '') : what
  const facts = [lane.tries > 1 ? `try ${lane.tryNo} of ${lane.tries}` : '', lane.tokens ? `${tokensWord(lane.tokens)} tokens` : ''].filter(Boolean).join(' · ')
  const pause = done ? undefined : task?.actions.find(a => a.id === 'pause')
  const drop = done ? undefined : task?.actions.find(a => a.id === 'drop')
  const act = (a: PanelAction, words = '') => {
    setSending(a.id)
    ask({ type: 'act', task: lane.id, action: a.id, ...(words ? { text: words } : {}) })
      .then(t => (t && onSay(t), setConfirm(false), setWhy('')), (e: Error) => onSay(e.message, true))
      .finally(() => setSending(null))
  }
  return (
    <li ref={el => void (li.current = el)} className={`lane${done ? ' merged' : ' lane-divided'}${!done && lane.waiting?.length ? ' has-waiting' : ''}${focused ? ' focused' : ''}`}>
      <div className="row-line">
        <button type="button" className="row" onClick={() => onTask(lane.id)} title={`${lane.id} ${lane.title}${tracked && what ? ` · ${what}` : ''}${facts ? ` · ${facts}` : ''}`}>
          {/* T-1942: one play mark for every active lane, as Claude Code's Live tab's "▶"; the track shows the stage.
              T-2009: the filled "▶" the agents strip above the prompt shows (.agent-icon), not the outline codicon */}
          {done ? <Icon name="check" /> : <span className="lane-mark" aria-hidden="true">▶</span>}
          <span className="task-ref">{lane.id}</span>
          <span className="title"><Linked text={lane.title} /></span>
          {!done && task && <LaneTrack task={task} lane={lane} stages={stages} columns={columns} />}
          {(end || !done) && <span className="row-end">{end}</span>}
        </button>
        {(pause || drop || !done) && (
          <span className="row-actions">
            {pause && (
              <button type="button" className="icon-btn" title={`Pause ${lane.id}: its worker stops, and Resume starts it again`} aria-label={`Pause ${lane.id}`} disabled={!!sending} onClick={() => act(pause)}>
                <Icon name={sending === 'pause' ? 'loading' : 'debug-pause'} />
              </button>
            )}
            {drop && (
              <button type="button" className="icon-btn" title={`Stop ${lane.id} and drop it`} aria-label={`Stop and drop ${lane.id}`} aria-expanded={confirm} disabled={!!sending} onClick={() => setConfirm(c => !c)}>
                <Icon name="debug-stop" />
              </button>
            )}
          </span>
        )}
      </div>
      {!done && lane.meta && (
        <p className="row-sub lane-meta" title={segsText(lane.meta)}>
          <span>
            <Segs segs={lane.meta} />
          </span>
        </p>
      )}
      {step && !done && (
        <p className="row-sub lane-step" title={stepWords(step)}>
          <Icon name={stepIcon(step)} />
          <span><Linked text={stepWords(step)} /></span>
        </p>
      )}
      {confirm && drop && (
        <div className="row-confirm">
          <p>
            Stop <TaskId id={lane.id} /> and drop it? Its worker stops now and the task leaves the board.
          </p>
          <Textfield aria-label={drop.ask ?? 'Why (optional)'} placeholder={drop.ask ?? 'Why (optional)'} value={why} ref={focusMe} onInput={e => setWhy(valueOf(e))} onKeyDown={e => (e.key === 'Enter' ? act(drop, why.trim()) : e.key === 'Escape' && setConfirm(false))} />
          <div className="actions">
            <Button disabled={!!sending} onClick={() => act(drop, why.trim())} {...(sending === 'drop' ? { icon: 'loading', iconSpin: true } : {})}>
              Drop it
            </Button>
            <Button secondary onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </div>
        </div>
      )}
      {done && (
        <p className="row-sub lane-meta dim" title={`${mergedAgo}${lane.meta ? ` · ${segsText(lane.meta)}` : ''}`}>
          <span>
            {mergedAgo}
            {lane.meta ? (
              <>
                {' · '}
                <Segs segs={lane.meta.map(s => ({ ...s, tone: 'dim' }))} />
              </>
            ) : lane.size ? (
              <>
                {' · '}
                <Size size={lane.size} />
              </>
            ) : null}
          </span>
        </p>
      )}
      {!done && !!lane.waiting?.length && (
        <ul className="rows lane-waiting" aria-label={`Waiting on ${lane.id}`}>
          {lane.waiting.map((w, i, rows) => {
            const last = !hasNextSibling(rows, i, w.depth)
            const guides = <TreeGuides rows={rows} at={i} />
            return (
              <li key={w.id ?? `more-${i}`} className={last ? 'train-last' : undefined} data-depth={w.depth}>
                {w.id ? (
                  <button type="button" className="row train" onClick={() => onTask(w.id!)} aria-label={segsText(w.segs)}>
                    {guides}
                    <span className="train-node" aria-hidden="true">
                      ◇
                    </span>
                    {w.title !== undefined ? (
                      <>
                        <span className="task-ref">{w.id}</span>
                        <span className="train-title" title={w.title}>
                          {w.title}
                        </span>
                        {!!w.state?.length && (
                          <span className="train-state">
                            <Segs segs={w.state} />
                          </span>
                        )}
                      </>
                    ) : (
                      <span>
                        <Segs segs={withoutTreeGlyph(w.segs)} />
                      </span>
                    )}
                  </button>
                ) : (
                  <span className="row train more dim" aria-label={segsText(w.segs)}>
                    {guides}
                    <span>{segsText(withoutTreeGlyph(w.segs))}</span>
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

/** T-1934: is there a later row at `depth` under the same parent as row `at` (only deeper rows between)? */
function hasNextSibling(rows: readonly PanelTrain[], at: number, depth: number): boolean {
  for (let j = at + 1; j < rows.length; j++) {
    if (rows[j]!.depth < depth) return false
    if (rows[j]!.depth === depth) return true
  }
  return false
}

/**
 * T-1934: a waiting row's tree lines, drawn in CSS like VS Code's indent guides instead of core's "└─" text: one cell per
 * level; an ancestor level whose line still runs on is a pipe, the row's own level turns right into it (a tee, or an
 * elbow on the last sibling, where the line stops). Level 1 hangs from under the running lane's task id (T-2009).
 */
function TreeGuides({ rows, at }: { rows: readonly PanelTrain[]; at: number }) {
  const depth = rows[at]!.depth
  const cells: string[] = []
  for (let k = 1; k <= depth; k++) {
    const runsOn = hasNextSibling(rows, at, k)
    cells.push(k < depth ? (runsOn ? 'pipe' : 'blank') : runsOn ? 'tee' : 'elbow')
  }
  return (
    <span className="tree-guides" aria-hidden="true">
      {cells.map((c, k) => (
        <span key={k} className={`tree-guide tree-${c}`} />
      ))}
    </span>
  )
}

/** T-1934: core's row lead ("  └─◇ " or "  └─ ") is not drawn; the guides and the ◇ node stand for it. */
function withoutTreeGlyph(segs: readonly PanelSeg[]): PanelSeg[] {
  const [first, ...rest] = segs
  if (!first) return []
  const text = first.text.replace(/^\s*└─◇?\s*/, '')
  return text ? [{ ...first, text }, ...rest] : rest
}
