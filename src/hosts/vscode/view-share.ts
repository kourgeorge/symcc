// T-2037: the board view as serve sends it to a page: each task in the Tasks list as its row only, the full task only
// for the pages open on it (a lane, a need and Next up stay whole), and settings, orgMem's notes and the scouts'
// prompts and runs only while a page shows them. Both serves that post views use it (./board.ts, ./claude-bind.ts).
import type { FromWebview, PanelTask, PanelView, ToWebview, ViewPart } from './protocol'

/** the fields a task's row keeps: what the Tasks list draws and filters by */
const ROW_FIELDS = ['id', 'title', 'status', 'kind', 'word', 'rowState', 'role', 'reportResult', 'after', 'blocks', 'afterInfo', 'depFacts', 'needsYou', 'attempts'] as const
export const VIEW_PARTS: readonly ViewPart[] = ['settings', 'orgMem', 'scouts']
/** the most tasks one asker keeps whole at once, and the most askers (a browser tab never says it closed) */
const TASKS_PER_ASKER = 8
const ASKERS = 16

/** a task as its list row: the list's fields, no sessions or actions */
export function rowOf(t: PanelTask): PanelTask {
  const row: Record<string, unknown> = { sessions: [], actions: [], slim: true }
  for (const k of ROW_FIELDS) if (t[k] !== undefined) row[k] = t[k]
  return row as PanelTask
}

/** view `full` as a page gets it, with tasks `whole` whole (and the lanes', needs' and Next up's) and parts `shown` in it */
export function slimView(full: PanelView, whole: ReadonlySet<string>, shown: ReadonlySet<ViewPart>): PanelView {
  // a view made by hand (a test's, an old serve's) may lack a list
  const keep = new Set([...whole, ...(full.lanes ?? []).map(l => l.id), ...(full.needs ?? []).map(n => n.id), ...(full.next ?? []).map(t => t.id)])
  const out = VIEW_PARTS.filter(p => !shown.has(p))
  const { settings, ...rest } = full
  return {
    ...rest,
    ...(full.tasks ? { tasks: full.tasks.map(t => (keep.has(t.id) ? t : rowOf(t))) } : {}),
    ...(shown.has('settings') && settings ? { settings } : {}),
    ...(full.orgMem && !shown.has('orgMem') ? { orgMem: { ...full.orgMem, notes: [], count: full.orgMem.notes?.length ?? 0 } } : {}),
    ...(full.scouts && !shown.has('scouts') ? { scouts: full.scouts.map(({ prompt: _p, runs: _r, ...s }) => s) } : {}),
    ...(out.length ? { out } : {}),
  }
}

type Ask = Extract<FromWebview, { type: 'get-task' | 'get-part' }>
type Asker = { tasks: string[]; parts: Set<ViewPart> }

/** what the pages have open, and the view they get: one for each serve */
export function viewShare() {
  /** each asker (a surface, and a browser tab of the web board) → what it has open; the newest last */
  const askers = new Map<string, Asker>()
  let full: PanelView | undefined
  let whole = new Set<string>()
  let shown = new Set<ViewPart>()
  const tally = () => {
    const w = new Set<string>()
    const s = new Set<ViewPart>()
    for (const a of askers.values()) {
      for (const t of a.tasks) w.add(t)
      for (const p of a.parts) s.add(p)
    }
    const changed = w.size !== whole.size || [...w].some(t => !whole.has(t)) || s.size !== shown.size || [...s].some(p => !shown.has(p))
    whole = w
    shown = s
    return changed
  }
  const slim = () => slimView(full!, whole, shown)
  return {
    /** the newest view (whole, as serve made it) */
    full: () => full,
    /** view `v` is the newest: what the pages get of it */
    view(v: PanelView): PanelView {
      full = v
      return slim()
    },
    /** the view the pages get now, or undefined before the first */
    now: (): PanelView | undefined => (full ? slim() : undefined),
    /**
     * an asker's page opens or closes: the whole task for the one that asked (a task that is there), and the view again
     * when what the views carry changed
     */
    ask(m: Ask, from: string): { answer?: ToWebview; view?: PanelView } {
      const key = `${from}\n${m.tab ?? ''}`
      const a = askers.get(key) ?? { tasks: [], parts: new Set<ViewPart>() }
      askers.delete(key)
      askers.set(key, a)
      while (askers.size > ASKERS) askers.delete(askers.keys().next().value!)
      const open = m.open !== false
      if (m.type === 'get-task') {
        a.tasks = a.tasks.filter(t => t !== m.task)
        if (open) a.tasks = [...a.tasks, m.task].slice(-TASKS_PER_ASKER)
      } else if (VIEW_PARTS.includes(m.part)) {
        if (open) a.parts.add(m.part)
        else a.parts.delete(m.part)
      }
      const changed = tally()
      const task = m.type === 'get-task' && open ? full?.tasks?.find(t => t.id === m.task) : undefined
      return { ...(task ? { answer: { type: 'task', task } } : {}), ...(changed && full ? { view: slim() } : {}) }
    },
  }
}
