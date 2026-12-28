import { useState, type ReactNode } from 'react'

/**
 * T-2098: one of the Now tab's views (Needs you, Running, Branches, Today): a light title row (a small chevron, the
 * title in sentence case, its count as plain dim text, and `aside` on the right) over its body in a soft card (now.css).
 * A tap on the title folds or unfolds it. The owner's fold is kept until the caller's `open` itself changes, as
 * Collapsible keeps it (T-2008); while folded the body stays in the page, only hidden. T-2107: with `onOpenChange` the
 * fold is the caller's own: `open` is what shows, and a tap asks the caller to change it (the Settings page's categories).
 */
export function Section({ heading, count, open, className, aside, children, onOpenChange }: { heading: string; count?: number; open: boolean; className?: string; aside?: ReactNode; children?: ReactNode; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(() => ({ given: open, open }))
  let shown = onOpenChange ? open : own.open
  if (!onOpenChange && own.given !== open) {
    // the caller's `open` changed: it wins over the owner's earlier fold, and is remembered so a later change back wins too
    setOwn({ given: open, open })
    shown = open
  }
  return (
    <section data-heading={heading} className={`view now-section${className ? ` ${className}` : ''}${shown ? ' is-open' : ''}`}>
      <div className="section-head">
        <button type="button" className="section-toggle" aria-expanded={shown} onClick={() => (onOpenChange ? onOpenChange(!shown) : setOwn({ given: open, open: !shown }))}>
          <span className="codicon codicon-chevron-right section-chevron" aria-hidden="true" />
          <span className="section-title">{heading}</span>
          {count ? <span className="section-count">{count}</span> : null}
        </button>
        {aside}
      </div>
      <div className="section-body" hidden={!shown}>
        {children}
      </div>
    </section>
  )
}
