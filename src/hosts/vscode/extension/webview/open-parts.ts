// T-2037: the board view's tasks come as slim rows and its settings, notes and scout prompts only while a tab shows
// them. A page that needs one asks for it while it is open (get-task, get-part), and says when it closes.
import { useEffect, useRef } from 'react'
import type { PanelTask, PanelView, ViewPart } from '../../protocol'
import { tell } from './bridge'

/** `view` with each slim row a get-task answered replaced by that full task. */
export function withFullTasks(view: PanelView | null, full: Record<string, PanelTask>): PanelView | null {
  if (!view || !Object.keys(full).length) return view
  return { ...view, tasks: view.tasks.map(t => (t.slim && full[t.id] ? full[t.id]! : t)) }
}

type AskMsg = { type: 'get-task'; task: string } | { type: 'get-part'; part: ViewPart }

/** Asks for each of `asks` while mounted and stops on unmount; asks again if the data is still missing later (a restart). */
function useAsk(asks: AskMsg[], missing: boolean) {
  const key = JSON.stringify(asks)
  const pending = useRef(false)
  useEffect(() => {
    const list = JSON.parse(key) as AskMsg[]
    if (!list.length) return
    for (const m of list) tell(m)
    pending.current = true
    return () => {
      for (const m of list) tell({ ...m, open: false })
    }
  }, [key])
  useEffect(() => {
    if (!missing) pending.current = false
    else if (!pending.current) {
      pending.current = true
      for (const m of JSON.parse(key) as AskMsg[]) tell(m)
    }
  }, [key, missing])
}

/** Keeps task `id`'s whole task coming while its page is open. */
export function useTaskOpen(tasks: readonly PanelTask[] | undefined, id: string | null | undefined) {
  useAsk(id ? [{ type: 'get-task', task: id }] : [], !!id && !!tasks?.find(t => t.id === id)?.slim)
}

/** Keeps `parts` coming in the view while the tab that shows them is open. */
export function usePartsOpen(view: PanelView | null | undefined, parts: readonly ViewPart[]) {
  useAsk(
    parts.map(part => ({ type: 'get-part', part })),
    parts.some(p => view?.out?.includes(p)),
  )
}
