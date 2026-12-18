import type { PanelSeg } from '../../protocol'

/** The colour of each Live tone the work pane marks (src/engine/core/live-seg.ts LiveTone); the rest keep the text's. */
/** T-1786: who spent the tokens, in the Tokens row's text and its stacked bar (Claude Code's LIVE_TONE hues). */
export const WHO_COLOR: Record<string, string> = { lead: 'var(--good)', workers: 'var(--vscode-charts-blue, #3794ff)', checkers: 'var(--vscode-charts-purple, #b180d7)', scouts: 'var(--vscode-charts-yellow, #cca700)' }

const TONE_COLOR: Partial<Record<string, string>> = { passed: 'var(--good)', failed: 'var(--bad)', warning: 'var(--warn)', paused: 'var(--warn)', dim: 'var(--dim)', future: 'var(--dim)', wait: 'var(--dim)', run: 'var(--run)', now: 'var(--run)', current: 'var(--ask)', bar: 'var(--ask)', ...WHO_COLOR }

/** Live pieces in their tones; a task id is an `id` span, like the rows'. */
export function Segs({ segs }: { segs: readonly PanelSeg[] }) {
  return (
    <>
      {segs.map((s, i) => (
        <span key={i} className={s.tone === 'id' ? 'id' : undefined} style={TONE_COLOR[s.tone] ? { color: TONE_COLOR[s.tone] } : undefined}>
          {s.text}
        </span>
      ))}
    </>
  )
}

export const segsText = (segs: readonly PanelSeg[]) => segs.map(s => s.text).join('')
