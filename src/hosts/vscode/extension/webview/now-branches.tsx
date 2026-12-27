import { useEffect, useState, type CSSProperties } from 'react'
import type { PanelBranches } from '../../protocol'
import { Segs, segsText } from './now-segs'
import { Linked } from './parts'
import { Badge, Collapsible } from './ui'

/**
 * Claude Code's Branches section (core's liveBranchBlocks), drawn as a graph: per repo its main line (the branch tasks
 * merge into as a line of commit dots, then its newest commit and age), then a row per task branch hanging from the
 * commit it started from by a tee or a corner and a hollow dot, with the lines of the rows under it passing down. Every
 * cell of that graph is core's (BranchRow.cells, the same graph Claude Code's text draws): this draws it and works none
 * out (T-1899). A task's row opens it on the board. None when git shows no branch. T-2047: on a phone each block is
 * drawn in its phone form (core's, PanelBranches.phone: at most 4 dots, short words), the full words in each row's tooltip.
 */
export function BranchesView({ blocks, stacked = false, onTask }: { blocks?: readonly PanelBranches[]; stacked?: boolean; onTask: (id: string) => void }) {
  const phone = usePhone()
  if (!blocks?.length) return null
  const open = blocks.reduce((n, b) => n + b.rows.filter(r => r.kind === 'branch').length, 0)
  return (
    <Collapsible heading="Branches" open={!stacked} className="view is-branches">
      {!!open && (
        <Badge slot="decorations" variant="counter">
          {open}
        </Badge>
      )}
      {blocks.map((full, bi) => {
        const b = (phone && full.phone) || full
        const words = new Map(full.rows.flatMap(r => (r.id ? [[r.id, segsText(r.segs)] as const] : [])))
        const drops = new Set(b.drops ?? [])
        return (
          <ul key={bi} className="rows branch-graph" aria-label={`Branches merging into ${b.name}`} style={{ '--branch-name': `${[...b.name].length}ch` } as CSSProperties}>
            {b.repo && (
              <li className="row-sub branch-repo" style={{ paddingLeft: 16 }}>
                <Segs segs={b.repo} />
              </li>
            )}
            <li className="branch-main" title={full.right ? `${full.name} · ${full.right}` : full.name}>
              <span className="branch-name">{b.name}</span>
              <span className="branch-line branch-track" aria-hidden="true">
                {/* the real recent commits (core shows at most 7, as Claude Code's line); a narrow panel clips the oldest; a
                    line goes down from each commit core says the first row's graph starts at */}
                {Array.from({ length: b.commits }, (_, i) => (
                  <span key={i} className={drops.has(i) ? 'branch-at is-drop' : 'branch-at'}>
                    <span className="branch-commit" />
                  </span>
                ))}
              </span>
              {b.right && <span className="branch-right row-end"><Linked text={b.right} /></span>}
            </li>
            {b.rows.map((r, ri) => {
              if (!r.id)
                return (
                  <li key={`more-${ri}`} className="empty branch-more">
                    {segsText(r.segs)}
                  </li>
                )
              const cells = r.cells ?? []
              const fork = cells.findIndex(c => c === 'tee' || c === 'corner')
              const joint = fork < 0 ? undefined : cells[fork]
              // T-1955: a row core tones dim (a just-merged task) is grey as a whole: dot, line, id and words
              const cls = `branch is-${r.kind}${joint ? ` is-${joint}` : ''}${r.dim ? ' is-dim' : ''}`
              return (
                <li key={r.id} className={cls} data-joint={joint} data-fork={fork < 0 ? undefined : fork}>
                  <button type="button" className="row branch-row" onClick={() => onTask(r.id!)} title={`${words.get(r.id) ?? segsText(r.segs)} · open on the Tasks tab`} aria-label={b === full ? undefined : words.get(r.id)}>
                    <span className="branch-track" aria-hidden="true">
                      {cells.map((c, ci) => (
                        <span key={ci} className={`branch-at is-${c}`} />
                      ))}
                    </span>
                    <span className="branch-cell">
                      {joint && <span className="branch-tail" aria-hidden="true" />}
                      <span className="branch-dot" aria-hidden="true" />
                      <span className="title">
                        <Segs segs={r.segs} />
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )
      })}
    </Collapsible>
  )
}

/** T-2047: the web board's phone (now.tsx PHONE, the query of now.css's phone rules); false where there is no matchMedia. */
const PHONE = '(max-width: 480px) and (pointer: coarse)'
function usePhone() {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(PHONE).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const q = matchMedia(PHONE)
    const change = () => setOn(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [])
  return on
}
