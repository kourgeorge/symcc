import type { PanelLeadRules } from '../../protocol'
import { Collapsible } from './ui'

/**
 * T-2053: the Live tab's Lead rules section, read-only: each part (Decide on your own, Always ask, How to work) with its
 * rules from .symcc/lead.md, or one line when the file has none; then "Latest changes", the newest lines of
 * .symcc/lead-rules-history.jsonl with their date and reason. Every word and its order is core's (leadRulesLive): this
 * only draws them. None from an older view without the section.
 */
export function LeadRulesView({ rules, stacked = false }: { rules?: PanelLeadRules; stacked?: boolean }) {
  if (!rules) return null
  const box = { margin: 0, padding: '0 12px 8px 16px', fontSize: 12 }
  const list = { margin: '2px 0 6px', paddingLeft: 18, overflowWrap: 'anywhere' as const }
  return (
    <Collapsible heading={rules.title} open={!stacked} className="view is-lead-rules">
      <div className="lead-rules" style={box}>
        {rules.empty ? (
          <p className="dim lead-rules-empty" style={{ margin: '2px 0 6px' }}>
            {rules.empty}
          </p>
        ) : null}
        {rules.parts.map(p => (
          <section key={p.name} data-lead-part={p.name}>
            <div style={{ fontWeight: 600, marginTop: 4 }}>{p.name}</div>
            {p.rules.length ? (
              <ul style={list}>
                {p.rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            ) : (
              <div className="dim" style={{ margin: '2px 0 6px', paddingLeft: 18 }}>
                {rules.none}
              </div>
            )}
          </section>
        ))}
        {rules.changes.length ? (
          <section className="lead-rules-changes">
            <div className="dim" style={{ marginTop: 4 }}>
              {rules.changesLabel}
            </div>
            <ul style={{ ...list, listStyle: 'none', paddingLeft: 8 }}>
              {rules.changes.map((c, i) => (
                <li key={i} data-lead-change={i}>
                  {c.date ? <span className="dim">{c.date} </span> : null}
                  <span>{c.what}</span>
                  {c.reason ? <span className="dim">{`${rules.reasonSep}${c.reason}`}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Collapsible>
  )
}
