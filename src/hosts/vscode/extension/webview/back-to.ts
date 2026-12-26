import type { BoardPage } from '../../protocol'

/**
 * T-2022: where a task page was opened from, for its Back: the tab (`page`), the task (`id`, the lane or item clicked,
 * which that tab focuses again) and `spot`, the tab's scroll and focused element as they were.
 */
export type BackTo = { page: BoardPage; id: string; spot?: Spot }

/** A place in a tab: each scrolled element's scrollTop and the focused element, found again by the child-index
 *  path from the tab's root (its `text` checks it is still the same one). */
export type Spot = { scrolls: { path: number[]; top: number }[]; active?: { path: number[]; text: string } }

const pathOf = (root: Element, el: Element): number[] | null => {
  const path: number[] = []
  for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
    const up: Element | null = at.parentElement
    if (!up) return null
    path.unshift(Array.prototype.indexOf.call(up.children, at) as number)
  }
  return path
}

const atPath = (root: Element, path: readonly number[]): Element | null => path.reduce<Element | null>((el, i) => el?.children[i] ?? null, root)

const textOf = (el: Element): string => (el.textContent ?? '').trim().slice(0, 80)

/** The tab `root`'s spot now. */
export function spotOf(root: Element | null, active: Element | null = typeof document === 'undefined' ? null : document.activeElement): Spot | undefined {
  if (!root) return undefined
  const scrolls: Spot['scrolls'] = []
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (el.scrollTop > 0) scrolls.push({ path: pathOf(root, el) ?? [], top: el.scrollTop })
  }
  const path = active && active !== root && root.contains(active) ? pathOf(root, active) : null
  return { scrolls, ...(path ? { active: { path, text: textOf(active!) } } : {}) }
}

/** Puts `spot` back in `root`: its scrolls, then focus on the element that had it, if it is still there. */
export function restoreSpot(root: Element, spot: Spot): void {
  for (const s of spot.scrolls) {
    const el = atPath(root, s.path)
    if (el) el.scrollTop = s.top
  }
  const el = spot.active && atPath(root, spot.active.path)
  if (el && textOf(el) === spot.active!.text) (el as HTMLElement).focus?.({ preventScroll: true })
}

/** The tab root a spot is kept for: the panel of `page` (App marks each with data-page). */
export const pageRoot = (page: BoardPage): Element | null => (typeof document === 'undefined' ? null : document.querySelector(`[data-page="${page}"]`))
