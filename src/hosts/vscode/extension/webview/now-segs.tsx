import type { PanelSeg } from '../../protocol'
import { TaskId } from './parts'

/** The colour of each Live tone the work pane marks (src/engine/core/live-seg.ts LiveTone); the rest keep the text's. */
/** T-1786: who spent the tokens, in the Tokens row's text and its stacked bar (Claude Code's LIVE_TONE hues). */
export const WHO_COLOR: Record<string, string> = { lead: 'var(--good)', workers: 'var(--vscode-charts-blue, #3794ff)', checkers: 'var(--vscode-charts-purple, #b180d7)', scouts: 'var(--vscode-charts-yellow, #cca700)' }

const TONE_COLOR: Partial<Record<string, string>> = { passed: 'var(--good)', failed: 'var(--bad)', warning: 'var(--warn)', paused: 'var(--warn)', dim: 'var(--dim)', future: 'var(--dim)', wait: 'var(--dim)', run: 'var(--run)', now: 'var(--run)', current: 'var(--ask)', bar: 'var(--ask)', ...WHO_COLOR }

/**
 * Live pieces in their tones. T-1885: every task id in them (a lane's "▶ T-12", a train's "└─◇ T-13", a branch's
 * symcc/board/T-14, a commit line naming T-15) is in the id look, whatever the piece's tone; other `id` pieces stay `.id`.
 */
export function Segs({ segs }: { segs: readonly PanelSeg[] }) {
  return (
    <>
      {segs.map((s, i) => {
        const style = TONE_COLOR[s.tone] ? { color: TONE_COLOR[s.tone] } : undefined
        const parts = s.text.split(/\b(T-\d+)\b/)
        if (parts.length === 1)
          return (
            <span key={i} className={s.tone === 'id' ? 'id' : undefined} style={style}>
              {s.text}
            </span>
          )
        return (
          <span key={i} style={style}>
            {parts.map((p, j) => (j % 2 ? <TaskId key={j} id={p} /> : p))}
          </span>
        )
      })}
    </>
  )
}

export const segsText = (segs: readonly PanelSeg[]) => segs.map(s => s.text).join('')
