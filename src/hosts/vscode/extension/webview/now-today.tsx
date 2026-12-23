import { useState } from 'react'
import type { PanelNow, PanelToday, PanelTodayChart, PanelTodayRange, PanelTodayShare } from '../../protocol'
import { Segs, segsText, WHO_COLOR } from './now-segs'
import { Collapsible } from './ui'

/**
 * T-1786: the Tokens row's stacked bar: one part per who (lead, workers, checkers, scouts), as wide as its share of the
 * tokens, in the who's color, its share on hover. Drawn above the row's text, which keeps the shares in words.
 */
export function ShareBar({ bar }: { bar: readonly PanelTodayShare[] }) {
  const all = bar.reduce((s, x) => s + x.tokens, 0)
  if (!(all > 0)) return null
  const parts = bar.filter(x => x.tokens > 0)
  return (
    <div className="today-share" role="img" aria-label={parts.map(x => `${x.who} ${x.share}`).join(', ')} style={{ display: 'flex', height: 6, maxWidth: 360, margin: '4px 0 2px', borderRadius: 2, overflow: 'hidden' }}>
      {parts.map(x => {
        const pct = Math.round((x.tokens / all) * 1000) / 10
        return <div key={x.who} data-who={x.who} data-pct={pct} title={`${x.who} ${x.share}`} style={{ width: `${pct}%`, flex: 'none', background: WHO_COLOR[x.who] ?? 'var(--dim)' }} />
      })}
    </div>
  )
}

/** T-1769: the tick labels under the Hours chart. */
const HOUR_TICKS = ['00', '06', '12', '18', '24']

/**
 * T-1769: the Hours row as a real bar chart: 24 bars (00 to 23) flexing to the panel's width, each as tall as its share of
 * the busiest hour (a past hour with none a thin floor, an hour still to come faint and empty), its tokens on hover, the
 * ticks 00 · 06 · 12 · 18 · 24 under it and the busiest hour on its own line.
 */
export function HoursChart({ chart }: { chart: PanelTodayChart }) {
  const max = Math.max(0, ...chart.hours)
  const last = chart.hours.length - 1
  return (
    <div className="today-hours" style={{ minWidth: 0, maxWidth: 360 }}>
      <div className="today-hours-bars" role="img" aria-label={chart.busiest} style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 28, minWidth: 0, borderBottom: '1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent))' }}>
        {Array.from({ length: 24 }, (_, h) => {
          const n = chart.hours[h]
          const future = n === undefined
          const pct = future || max <= 0 ? 0 : Math.round((n / max) * 100)
          const now = chart.current && h === last
          return (
            <div
              key={h}
              data-hour={h}
              data-pct={future ? undefined : pct}
              title={future ? undefined : chart.tips[h]}
              style={{
                flex: '1 1 0',
                minWidth: 0,
                height: future ? '100%' : `${Math.max(pct, 4)}%`,
                background: future ? 'transparent' : pct > 0 ? (now ? 'var(--vscode-charts-orange)' : 'var(--vscode-charts-blue)') : 'var(--vscode-disabledForeground)',
                opacity: future ? 1 : pct > 0 ? 1 : 0.4,
                outline: future ? '1px dotted var(--vscode-disabledForeground)' : undefined,
                outlineOffset: -1,
                borderRadius: '1px 1px 0 0',
              }}
            />
          )
        })}
      </div>
      <div className="today-hours-ticks dim" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, lineHeight: '12px' }}>
        {HOUR_TICKS.map(t => (
          <span key={t}>{t}</span>
        ))}
      </div>
      <div className="today-hours-busiest dim">{chart.busiest}</div>
    </div>
  )
}

/**
 * Claude Code's Today section (core's liveTodayRows) with its range choices (today · yesterday · 7 days · all): the
 * results, the tokens and who spent them, agent time and cost, per task (first try, tries), the hours and the past days.
 */
/**
 * Native listeners for the range choices on a Collapsible's header (slot "decorations"). vscode-collapsible stops every
 * native click on that slot, so React's onClick (handled at the root) never sees it, and Enter on the header folds the
 * section. So: a native click picks the range of the button it hit; click and keydown stop here, before the header.
 */
export function rangeHeaderRef(pick: (range: PanelTodayRange) => void) {
  return (el: HTMLElement | null) => {
    if (!el) return
    const click = (e: Event) => {
      e.stopPropagation()
      const button = (e.target as Element | null)?.closest?.('button[data-range]')
      const range = button?.getAttribute('data-range')
      if (range) pick(range as PanelTodayRange)
    }
    const key = (e: Event) => e.stopPropagation()
    el.addEventListener('click', click)
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('click', click)
      el.removeEventListener('keydown', key)
    }
  }
}

/**
 * T-1790: the value of Today's Now row (T-1897: Today's first row, as the terminal's ▍Today starts with "Now:"), Claude
 * Code's Now line without the mode (the title bar's mode menu shows it): "agents 1/3 busy · ⌕ gaps-bot 4m · next: simplify
 * in 40m". The scout part is a button to the Scouts page.
 */
export function NowValue({ now, onScouts }: { now: PanelNow; onScouts?: () => void }) {
  return (
    <>
      <span>
        agents {now.busy}/{now.max} busy
      </span>
      {!!now.scouts.length && (
        <>
          <span className="dim"> · </span>
          <button type="button" className="now-line-scouts" title={`${segsText(now.scouts).trim()} (open Scouts)`} onClick={() => onScouts?.()}>
            <Segs segs={now.scouts} />
          </button>
        </>
      )}
    </>
  )
}

export function TodayView({ today, now, onScouts, stacked = false, range: kept, onRange }: { today?: readonly PanelToday[]; /** the Now row's figures (PanelView.now) */ now?: PanelNow; /** opens the Scouts page (the Now row's scout part) */ onScouts?: () => void; stacked?: boolean; /** T-1793: the range the panel keeps across tabs (App's), with its setter; else this view's own */ range?: PanelTodayRange; onRange?: (range: PanelTodayRange) => void }) {
  const [own, setOwn] = useState<PanelTodayRange>('today')
  const range = kept ?? own
  const setRange = onRange ?? setOwn
  if (!today?.length) return null
  const shown = today.find(x => x.range === range) ?? today[0]!
  return (
    <Collapsible heading={shown.name} open={!stacked} className="view is-today">
      {/* on the header row, right-aligned (shown folded too); a click or key here must not fold the section (rangeHeaderRef) */}
      <span slot="decorations" className="today-ranges" role="group" aria-label="Range" ref={rangeHeaderRef(setRange)}>
        {today.map((x, i) => (
          <span key={x.range}>
            {i ? <span className="dim">· </span> : null}
            <button type="button" className="link" data-range={x.range} aria-pressed={x.range === shown.range} style={x.range === shown.range ? { fontWeight: 600 } : undefined}>
              {x.label}
            </button>
          </span>
        ))}
      </span>
      <dl className="today-rows" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 8, rowGap: 2, margin: 0, padding: '0 12px 8px 16px', fontSize: 12 }}>
        {shown.rows.map(r =>
          r.key === 'gap' ? (
            <div key="gap" style={{ gridColumn: '1 / -1', height: 6 }} />
          ) : r.key === 'now' && !now ? null : (
            <div key={r.key} data-today-row={r.key} style={{ display: 'contents' }}>
              <dt className="dim">{r.label}</dt>
              <dd className={r.key === 'now' ? 'now-line' : undefined} style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere' }}>
                {r.key === 'now' && now ? (
                  <NowValue now={now} {...(onScouts ? { onScouts } : {})} />
                ) : r.key === 'hours' && r.chart ? (
                  <HoursChart chart={r.chart} />
                ) : (
                  <>
                    {r.bar?.length ? <ShareBar bar={r.bar} /> : null}
                    <Segs segs={r.segs} />
                  </>
                )}
              </dd>
            </div>
          ),
        )}
      </dl>
    </Collapsible>
  )
}
