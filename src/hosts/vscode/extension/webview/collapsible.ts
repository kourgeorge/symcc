// The Collapsible wrapper ui.ts hands out, in its own file so a test can draw it with the real code (ui.ts is mocked there).
import { createElement, useState, type ComponentProps } from 'react'
import RawCollapsible from '@vscode-elements/react-elements/dist/components/VscodeCollapsible.js'

export type CollapsibleToggleEvent = CustomEvent<{ open: boolean }>
export type CollapsibleProps = ComponentProps<typeof RawCollapsible> & {
  onVscCollapsibleToggle?: (e: CollapsibleToggleEvent) => void
}

type Kept = { given: boolean | undefined; open: boolean | undefined; onToggle?: (e: CollapsibleToggleEvent) => void; el: HTMLElement | null; handle: (e: Event) => void }

/**
 * Wraps VscodeCollapsible so React callers receive `vsc-collapsible-toggle` (not wired in
 * @vscode-elements/react-elements 2.4.0's event map), and so a section the owner closed or opened stays that way.
 * T-2008: @lit/react sets the element's `open` on every render, so a section drawn with a fixed `open` sprang open again
 * on the next board update. The owner's toggle is kept until the caller's `open` itself changes (a forced open, a new
 * default); a caller that follows the toggle in its own state sees the same value either way.
 */
export function Collapsible({ onVscCollapsibleToggle, open, ...props }: CollapsibleProps) {
  // one box per mounted section (useState's first value never changes), changed in place: a toggle needs no re-render
  const [kept] = useState<Kept>(() => {
    const k: Kept = {
      given: open,
      open,
      el: null,
      handle: (e: Event) => {
        k.open = Boolean((e as CollapsibleToggleEvent).detail?.open)
        k.onToggle?.(e as CollapsibleToggleEvent)
      },
    }
    return k
  })
  if (kept.given !== open) {
    kept.given = open
    kept.open = open
  }
  kept.onToggle = onVscCollapsibleToggle
  const [ref] = useState(() => (el: HTMLElement | null) => {
    if (kept.el === el) return
    kept.el?.removeEventListener('vsc-collapsible-toggle', kept.handle)
    kept.el = el
    el?.addEventListener('vsc-collapsible-toggle', kept.handle)
  })
  return createElement(RawCollapsible, { ...props, open: kept.open, ref } as ComponentProps<typeof RawCollapsible>)
}
