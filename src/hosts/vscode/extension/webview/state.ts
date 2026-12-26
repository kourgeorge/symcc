// Persistent webview UI state (unsubmitted composer draft, selected task timeline) backed by VS Code's
// acquireVsCodeApi().getState/setState with an in-memory mirror so state survives both tab switches and
// webview disposal/recreation.

export type WebviewState = {
  /** Unsubmitted composer draft text in the Lead (Now) chat. */
  draft?: string
  /** Task id currently inspected in the Now inline task timeline panel. */
  selectedTask?: string | null
  /** Explicit user open/collapsed state for the Now Task timeline panel (`null`/undefined = default). */
  timelineOpen?: boolean | null
  /** The Now pane's width the owner dragged it to, in px (`null`/undefined = the CSS default). */
  nowWidth?: number | null
}

export type StateApi = {
  getState?: () => unknown
  setState?: (state: unknown) => void
}

export type WebviewStateStore = {
  get: () => WebviewState
  patch: (next: Partial<WebviewState>) => WebviewState
  getDraft: () => string
  setDraft: (text: string) => void
  getSelectedTask: () => string | null
  setSelectedTask: (id: string | null) => void
  getTimelineOpen: () => boolean | null
  setTimelineOpen: (open: boolean | null) => void
  getNowWidth: () => number | null
  setNowWidth: (width: number | null) => void
}

const isWidth = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

export function normalizeWebviewState(raw: unknown): WebviewState {
  if (!raw || typeof raw !== 'object') return {}
  const record = raw as Record<string, unknown>
  const out: WebviewState = {}
  if (typeof record.draft === 'string') out.draft = record.draft
  if (typeof record.selectedTask === 'string') {
    const trimmed = record.selectedTask.trim()
    out.selectedTask = trimmed ? trimmed : null
  } else if (record.selectedTask === null) {
    out.selectedTask = null
  }
  if (typeof record.timelineOpen === 'boolean' || record.timelineOpen === null) {
    out.timelineOpen = record.timelineOpen
  }
  if (isWidth(record.nowWidth) || record.nowWidth === null) out.nowWidth = record.nowWidth
  return out
}

function readApiState(api?: StateApi): WebviewState {
  if (!api?.getState) return {}
  try {
    return normalizeWebviewState(api.getState())
  } catch {
    return {}
  }
}

function writeApiState(api: StateApi | undefined, state: WebviewState): void {
  if (!api?.setState) return
  try {
    api.setState(state)
  } catch {
    // ignore storage errors in restricted hosts
  }
}

export function createWebviewStateStore(api?: StateApi): WebviewStateStore {
  let current: WebviewState = readApiState(api)

  const get = (): WebviewState => ({ ...current })

  const patch = (next: Partial<WebviewState>): WebviewState => {
    const merged: WebviewState = { ...current }
    if ('draft' in next) merged.draft = typeof next.draft === 'string' ? next.draft : ''
    if ('selectedTask' in next) merged.selectedTask = typeof next.selectedTask === 'string' ? next.selectedTask : null
    if ('timelineOpen' in next) merged.timelineOpen = typeof next.timelineOpen === 'boolean' ? next.timelineOpen : null
    if ('nowWidth' in next) merged.nowWidth = isWidth(next.nowWidth) ? next.nowWidth : null
    if (merged.draft === current.draft && merged.selectedTask === current.selectedTask && merged.timelineOpen === current.timelineOpen && merged.nowWidth === current.nowWidth) return { ...current }
    current = merged
    writeApiState(api, current)
    return { ...current }
  }

  return {
    get,
    patch,
    getDraft: () => current.draft ?? '',
    setDraft: (text: string) => {
      patch({ draft: text })
    },
    getSelectedTask: () => current.selectedTask ?? null,
    setSelectedTask: (id: string | null) => {
      patch({ selectedTask: id })
    },
    getTimelineOpen: () => (typeof current.timelineOpen === 'boolean' ? current.timelineOpen : null),
    setTimelineOpen: (open: boolean | null) => {
      patch({ timelineOpen: open })
    },
    getNowWidth: () => (isWidth(current.nowWidth) ? current.nowWidth : null),
    setNowWidth: (width: number | null) => {
      patch({ nowWidth: width })
    },
  }
}
