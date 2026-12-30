import { useState } from 'react'
import type { PanelScout, PanelScoutRun } from '../../protocol'
import type { Say } from './App'
import { ask } from './bridge'
import { BackButton, FileButton, Icon, Linked, Markdown, ago, duration, useNow } from './parts'
import { Button } from './ui'
import { Confirm, SaidLine, useEngine, useSaid, type Ctx } from './settings-controls'
import { ScoutPauseButton, ScoutSettingRows } from './settings-scouts-safety'
import './scouts.css'

/* ---------- Scouts ---------- */

/** T-2167: what a scout's settings on its page need from App: the board's view, the editor's settings and the lead's agents and models. */
export type ScoutBoard = Pick<Ctx, 'view' | 'editor' | 'lead'>

export function Scouts({ scouts, board, onSay, onTask }: { scouts: PanelScout[]; board: ScoutBoard; onSay: Say; onTask: (id: string) => void }) {
  const now = useNow(30_000)
  const [running, setRunning] = useState<string | null>(null)
  const run = (name: string) => {
    setRunning(name)
    ask({ type: 'scout', name })
      .then(t => onSay(t), (e: Error) => onSay(e.message, true))
      .finally(() => setRunning(null))
  }
  const [open, setOpen] = useState<string | null>(null)
  const shown = open ? scouts.find(s => s.name === open) : undefined
  // T-2014: Reset to built-in on a replaced built-in scout's page: the project's file goes, the plugin's one comes back
  const reset = (name: string) =>
    ask({ type: 'scout-set', name, field: 'reset' }).then(
      t => onSay(t),
      (e: Error) => onSay(e.message, true),
    )
  if (shown) return <ScoutPage key={shown.name} s={shown} board={board} onSay={onSay} now={now} busy={running === shown.name} onRun={run} onReset={reset} onBack={() => setOpen(null)} onTask={onTask} />
  return (
    <div className="page scouts">
      <p className="page-about dim">Scouts look over the project on a timer and report what they find; the lead turns findings into tasks. Ask the lead to add or change one.</p>
      {!scouts.length && <p className="empty">No scouts yet. Ask the lead to add one, for example “add a scout that looks for missing tests every day”.</p>}
      <ul className="scout-rows">
        {scouts.map(s => {
          const r: NonNullable<PanelScout['row']> = s.row ?? { mark: '', every: s.every, state: '' }
          return (
            <li key={s.name} className={`scout-row${s.paused ? ' paused' : ''}${s.running ? ' running' : ''}`} data-scout={s.name}>
              <span className="scout-mark">{r.mark}</span>
              <button type="button" className="link scout-name" title={`Open ${s.name}`} onClick={() => setOpen(s.name)}>
                {s.name}
              </button>
              {/* T-2014: where it comes from (built-in, replaced, added) leads the how-often cell, so the grid keeps its columns */}
              <span className="scout-every">
                {r.from && <span className={`scout-source tone-${s.sourceTone ?? 'inactive'}`}>{r.from} · </span>}
                {r.every}
              </span>
              <span className={`scout-state${s.bad ? ' bad' : ''}`}>{r.state}</span>
              <span className="scout-found">{r.found && <span className="scout-badge">{r.found}</span>}</span>
              <button type="button" className="icon-btn" title={`Run ${s.name} now`} disabled={s.running || running === s.name} onClick={() => run(s.name)}>
                <Icon name={running === s.name ? 'loading' : 'play'} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The row's state: running, paused, its file's problem, else when it runs next. */
function stateWord(s: PanelScout, now: number): string {
  if (s.running) return 'running'
  if (s.paused) return 'paused'
  if (s.bad) return s.bad
  if (!s.nextRunMs) return ''
  return s.nextRunMs > now ? `next in ${duration(s.nextRunMs - now).replace(/ \d+s$/, '').replace(/h 0m$/, 'h')}` : 'next: now'
}

const lastRunText = (s: PanelScout, now: number) => (s.lastRunMs ? `last run ${ago(s.lastRunMs, now)} ago`.replace('now ago', 'just now') : 'not run yet')

/** One scout's page, as Claude Code's: its facts, its settings (T-2167: the rows of Settings → Scouts), its recent runs and its last report. */
function ScoutPage({ s, board, onSay, now, busy, onRun, onReset, onBack, onTask }: { s: PanelScout; board: ScoutBoard; onSay: Say; now: number; busy: boolean; onRun: (name: string) => void; onReset: (name: string) => void; onBack: () => void; onTask: (id: string) => void }) {
  // T-2028: Reset to built-in deletes the project's file (.symcc/ isn't in git), so it asks first, as roles and OpenCode do
  const [asking, setAsking] = useState(false)
  const engine = useEngine()
  const saying = useSaid()
  const ctx: Ctx = { ...board, onSay, onPage: () => undefined, engine, restarting: engine.state !== 'ready', restarted: () => undefined, goTo: () => undefined, show: () => true }
  return (
    <div className="page scouts scout-page" data-scout={s.name}>
      <div className="item-head scout-page-head">
        <BackButton data-action="scouts-back" onClick={onBack} title="Back to Scouts">
          Scouts
        </BackButton>
        <Icon name={s.running ? 'loading' : s.paused ? 'debug-pause' : 'telescope'} />
        <b>{s.name}</b>
        <span className="gap" />
        <Button secondary disabled={s.running || busy} onClick={() => onRun(s.name)} icon={busy ? 'loading' : 'play'} iconSpin={busy}>
          Run now
        </Button>
        <ScoutPauseButton scout={s} saying={saying} />
        {s.canReset && (
          <Button secondary data-action="scout-reset" title={s.file ? `Delete ${s.file}, so the built-in scout comes back` : undefined} aria-expanded={asking} onClick={() => setAsking(a => !a)} icon="discard">
            Reset to built-in
          </Button>
        )}
      </div>
      {s.canReset && asking && <Confirm text={`Reset scout ${s.name} to the built-in one and delete ${s.file ?? `.symcc/scouts/${s.name}.md`}?`} yes="Yes, reset" onYes={() => (setAsking(false), onReset(s.name))} onNo={() => setAsking(false)} />}
      {s.summary && (
        <p>
          <Linked text={s.summary} onTask={onTask} />
        </p>
      )}
      <p className="facts">
        {s.source && <span className={`tone-${s.sourceTone ?? 'inactive'}`}>{s.source}</span>}
        <span>{s.every}</span>
        {stateWord(s, now) && <span className={s.bad ? 'bad' : undefined}>{stateWord(s, now)}</span>}
        <span>{lastRunText(s, now)}</span>
        {s.file && (
          <FileButton path={s.file}>
            <Icon name="go-to-file" /> {s.file}
          </FileButton>
        )}
      </p>
      {s.warning && (
        <p className="bad">
          <Icon name="warning" /> {s.warning}
        </p>
      )}
      {s.problem && (
        <p className="bad">
          <Icon name="error" /> {s.problem}
        </p>
      )}
      <ScoutSettingRows ctx={ctx} scout={s} saying={saying} />
      <SaidLine said={saying.said} />
      <h4 className="scout-runs-head">Runs</h4>
      {s.runs?.length ? (
        <ul className="scout-runs">
          {s.runs.map((r, i) => (
            <RunRow key={`${r.ended}-${i}`} r={r} now={now} onTask={onTask} />
          ))}
        </ul>
      ) : (
        <p className="empty">(no runs yet)</p>
      )}
      {s.lastReport && (
        <details className="fold-box">
          <summary>
            <Icon name="chevron-right" /> Last report
          </summary>
          <Markdown text={s.lastReport} onTask={onTask} />
        </details>
      )}
    </div>
  )
}

/** One run: when, its outcome, its findings, the tasks made from it and its report file. */
function RunRow({ r, now, onTask }: { r: PanelScoutRun; now: number; onTask: (id: string) => void }) {
  const when = ago(r.endedMs, now)
  return (
    <li className="scout-run" data-outcome={r.outcome}>
      <span className="dim" title={r.ended}>
        {when === 'now' ? 'just now' : `${when} ago`}
      </span>
      <span className={`tone-${r.tone}`}>{r.outcome}</span>
      <span className="dim">
        {r.findings} finding{r.findings === 1 ? '' : 's'}
      </span>
      {r.tasks.length ? (
        <span>
          {r.tasks.map(id => (
            <button key={id} type="button" className="task-ref" onClick={() => onTask(id)}>
              {id}
            </button>
          ))}
        </span>
      ) : (
        <span className="dim">no tasks</span>
      )}
      {r.report && (
        <FileButton path={r.report}>
          <Icon name="go-to-file" /> Report
        </FileButton>
      )}
      {r.why && <span className="dim scout-run-why"><Linked text={r.why} onTask={onTask} /></span>}
    </li>
  )
}
