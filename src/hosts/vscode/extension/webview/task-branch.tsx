import type { PanelBranchPoint, PanelDetailRow, PanelTaskBranch } from '../../protocol'
import { Linked } from './parts'

/**
 * T-1917: the task page's Details rows, core's detailRows as Claude Code's task page has them (Steps, Added, Role, …,
 * Priority), in its order and words: a label column and a value column whose values wrap. A row with no label goes on
 * with the one above (After's next task, a warning). Each piece keeps core's colour name (dseg-success, dseg-inactive…);
 * a task id in a value is a link to its page.
 */
export function DetailRows({ rows, onTask }: { rows: readonly PanelDetailRow[]; onTask: (id: string) => void }) {
  return (
    <dl className="detail-rows">
      {rows.map((r, i) => (
        <div key={i} className={`detail-row${r.label ? '' : ' is-more'}`} data-label={r.label}>
          <dt>{r.label}</dt>
          <dd>
            {r.segs.map((s, j) => (
              <span key={j} className={`dseg-${s.color}${s.bold ? ' is-bold' : ''}${s.italic ? ' is-italic' : ''}`}>
                <Linked text={s.text} onTask={onTask} />
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The cells of one column of the picture: the main line's, the marks under it, the task's line, its sha and try. */
type Col = { main: string; mark?: string; markLabel?: string; line: string; sha?: string; tryLabel?: string }

/**
 * T-1917: the task's branch against the one it merges into, from core's picture (taskBranchGraph): one column for the
 * fork and one per point, oldest first. The main line has a dot per commit of main (and the merge); under it the fork's
 * time, each catch-up's "⇣ caught up" and the merge's mark; the task's line leaves at the fork, has a dot per own commit,
 * meets main at each catch-up (┴) and goes back up at the merge (╯); under each own commit its sha and try.
 */
export function BranchGraph({ branch }: { branch: PanelTaskBranch }) {
  const pts = branch.points
  const last = pts.reduce((n, p, i) => (p.kind === 'main' ? n : i), -1)
  const cols: Col[] = [
    { main: 'is-fork has-dot', mark: 'is-drop', ...(branch.fork ? { markLabel: branch.fork } : {}), line: last < 0 ? 'is-corner is-open' : 'is-corner' },
    ...pts.map((p: PanelBranchPoint, i): Col => ({
      main: p.kind === 'main' || p.kind === 'merged' ? 'has-dot' : '',
      ...(p.kind === 'catch' ? { mark: 'is-catch', markLabel: p.label ?? '' } : p.kind === 'merged' ? { mark: 'is-drop is-merge', markLabel: p.label ?? '' } : {}),
      line: i > last ? '' : `${i === last ? 'is-end' : 'is-line'}${p.kind === 'own' ? ' has-dot' : ''}${p.kind === 'catch' ? ' is-up' : p.kind === 'merged' ? ' is-up is-merge' : ''}`,
      ...(p.kind === 'own' ? { sha: p.sha, ...(p.try ? { tryLabel: p.try } : {}) } : {}),
    })),
  ]
  const at = (i: number) => ({ gridColumn: i + 2 })
  return (
    <div className="task-branch-box">
      <div className={`task-branch${branch.dim ? ' is-dim' : ''}`} style={{ gridTemplateColumns: `max-content repeat(${cols.length}, max-content) max-content` }}>
        <span className="tb-into" style={{ gridRow: 1, gridColumn: 1 }}>
          {branch.into}
        </span>
        {cols.map((c, i) => (
          <span key={`m${i}`} className={`tb-cell tb-main ${c.main}`} style={{ gridRow: 1, ...at(i) }} />
        ))}
        <span className="tb-tip" style={{ gridRow: 1, gridColumn: cols.length + 2 }}>
          {branch.tip}
        </span>
        {cols.map((c, i) =>
          c.mark ? (
            <span key={`k${i}`} className={`tb-cell tb-mark ${c.mark}`} style={{ gridRow: 2, ...at(i) }}>
              {c.mark === 'is-catch' && <span className="tb-arrow">⇣</span>}
              {c.markLabel && <span className="tb-label">{c.markLabel}</span>}
            </span>
          ) : null,
        )}
        {cols.map((c, i) => (c.line ? <span key={`b${i}`} className={`tb-cell tb-line ${c.line}`} style={{ gridRow: 3, ...at(i) }} /> : null))}
        {branch.empty && (
          <span className="tb-label tb-empty" style={{ gridRow: 3, gridColumn: `3 / span ${Math.max(1, cols.length)}` }}>
            {branch.empty}
          </span>
        )}
        {cols.map((c, i) =>
          c.sha ? (
            <span key={`s${i}`} className="tb-cell tb-sha" style={{ gridRow: 4, ...at(i) }}>
              {c.sha}
            </span>
          ) : null,
        )}
        {cols.map((c, i) =>
          c.tryLabel ? (
            <span key={`t${i}`} className="tb-cell tb-try" style={{ gridRow: 5, ...at(i) }}>
              {c.tryLabel}
            </span>
          ) : null,
        )}
      </div>
    </div>
  )
}
