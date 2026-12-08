// VS Code's own controls for the page, from vscode-elements (MIT): each one by its own module, so only these are
// bundled. They take every color from the theme's --vscode-* variables, like the workbench around the page.
import { createElement, useEffect, useRef, type ComponentProps } from 'react'
import RawCollapsible from '@vscode-elements/react-elements/dist/components/VscodeCollapsible.js'

export { default as Badge } from '@vscode-elements/react-elements/dist/components/VscodeBadge.js'
export { default as Button } from '@vscode-elements/react-elements/dist/components/VscodeButton.js'
export { default as ProgressRing } from '@vscode-elements/react-elements/dist/components/VscodeProgressRing.js'
export { default as TabHeader } from '@vscode-elements/react-elements/dist/components/VscodeTabHeader.js'
export { default as TabPanel } from '@vscode-elements/react-elements/dist/components/VscodeTabPanel.js'
export { default as Tabs } from '@vscode-elements/react-elements/dist/components/VscodeTabs.js'
export { default as Textarea } from '@vscode-elements/react-elements/dist/components/VscodeTextarea.js'
export { default as Textfield } from '@vscode-elements/react-elements/dist/components/VscodeTextfield.js'
export { default as ToolbarButton } from '@vscode-elements/react-elements/dist/components/VscodeToolbarButton.js'

export type CollapsibleToggleEvent = CustomEvent<{ open: boolean }>
export type CollapsibleProps = ComponentProps<typeof RawCollapsible> & {
  onVscCollapsibleToggle?: (e: CollapsibleToggleEvent) => void
}

/**
 * Wraps VscodeCollapsible so React callers receive `vsc-collapsible-toggle` (not wired in
 * @vscode-elements/react-elements 2.4.0's event map) and can keep controlled `open` state in sync across renders.
 */
export function Collapsible({ onVscCollapsibleToggle, ...props }: CollapsibleProps) {
  const ref = useRef<HTMLElement | null>(null)
  const onToggle = useRef(onVscCollapsibleToggle)
  onToggle.current = onVscCollapsibleToggle
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const handle = (e: Event) => onToggle.current?.(e as CollapsibleToggleEvent)
    el.addEventListener('vsc-collapsible-toggle', handle)
    return () => el.removeEventListener('vsc-collapsible-toggle', handle)
  }, [])
  return createElement(RawCollapsible, { ...props, ref } as ComponentProps<typeof RawCollapsible>)
}

/** vscode-elements draws its icons from the page's codicon stylesheet, which it finds by this id. */
export function markCodicons() {
  const link = document.querySelector<HTMLLinkElement>('link[href*="codicon.css"]')
  if (link && !link.id) link.id = 'vscode-codicon-stylesheet'
}

/** The text of a vscode-elements field from its input or change event. */
/** A ref that focuses its element once it's on the page (the wrappers drop React's autoFocus). */
export const focusMe = (el: HTMLElement | null) => {
  if (el) requestAnimationFrame(() => el.focus())
}

export const valueOf = (e: { target: EventTarget | null }) => (e.target as HTMLInputElement | null)?.value ?? ''

export { default as Checkbox } from '@vscode-elements/react-elements/dist/components/VscodeCheckbox.js'
export { default as Option } from '@vscode-elements/react-elements/dist/components/VscodeOption.js'
export { default as SingleSelect } from '@vscode-elements/react-elements/dist/components/VscodeSingleSelect.js'
