import type { CSSProperties } from 'react'
import type { PanelBranchRow, PanelBranches } from '../../protocol'
import { Segs, segsText } from './now-segs'
import { Linked } from './parts'
import { Badge, Collapsible } from './ui'

/** The joint a task row hangs from main by: a tee (├) for every row but the last, a corner (╰) for the last. */
const branchJoints = (rows: readonly PanelBranchRow[]) => {
  const last = rows.reduce((at, r, i) => (r.kind === 'more' ? at : i), -1)
  return rows.map((r, i) => (r.kind === 'more' ? undefined : i === last ? 'corner' : 'tee'))
}

/**
 * Claude Code's Branches section (core's liveBranchBlocks), drawn as a graph: per repo its main line (the branch tasks
 * merge into as a line of commit dots, then its newest commit and age), then a row per task branch hanging off the
 * line's end by a tee or a corner and a hollow dot; a task's row opens it on the board. None when git shows no branch.
 */
export function BranchesView({ blocks, stacked = false, onTask }: { blocks?: readonly PanelBranches[]; stacked?: boolean; onTask: (id: string) => void }) {
  if (!blocks?.length) return null
  const open = blocks.reduce((n, b) => n + b.rows.filter(r => r.kind === 'branch').length, 0)
  return (
    <Collapsible heading="Branches" open={!stacked} className="view is-branches">
      {!!open && (
        <Badge slot="decorations" variant="counter">
          {open}
        </Badge>
      )}
      {blocks.map((b, bi) => {
        const joints = branchJoints(b.rows)
        return (
          <ul key={bi} className="rows branch-graph" aria-label={`Branches merging into ${b.name}`} style={{ '--branch-name': `${[...b.name].length}ch` } as CSSProperties}>
            {b.repo && (
              <li className="row-sub branch-repo" style={{ paddingLeft: 16 }}>
                <Segs segs={b.repo} />
              </li>
            )}
            <li className="branch-main" title={b.right ? `${b.name} · ${b.right}` : b.name}>
              <span className="branch-name">{b.name}</span>
              <span className="branch-line" aria-hidden="true">
                {/* the real recent commits (core shows at most 7, as Claude Code's line); a narrow panel clips the oldest */}
                {Array.from({ length: b.commits }, (_, i) => (
                  <span key={i} className="branch-commit" />
                ))}
              </span>
              {b.right && <span className="branch-right row-end"><Linked text={b.right} /></span>}
            </li>
            {b.rows.map((r, ri) =>
              r.id ? (
                <li key={r.id} className={`branch is-${r.kind} is-${joints[ri]}`} data-joint={joints[ri]}>
                  <button type="button" className="row branch-row" onClick={() => onTask(r.id!)} title={`${segsText(r.segs)} · open on the Tasks tab`}>
                    <span className="branch-cell">
                      <span className={`branch-joint is-${joints[ri]}`} aria-hidden="true" />
                      <span className="branch-dot" aria-hidden="true" />
                      <span className="title">
                        <Segs segs={r.segs} />
                      </span>
                    </span>
                  </button>
                </li>
              ) : (
                <li key={`more-${ri}`} className="empty branch-more">
                  {segsText(r.segs)}
                </li>
              ),
            )}
          </ul>
        )
      })}
    </Collapsible>
  )
}
