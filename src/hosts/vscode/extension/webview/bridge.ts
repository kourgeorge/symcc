// The webview's line to serve, through the extension: its messages in, and requests out that resolve with serve's
// reply. The browser preview (../preview/) puts a stand-in for acquireVsCodeApi on window before this file runs.
import type { FromWebview, ToWebview } from '../../protocol'
import type { BoundClient } from '../../../web/web-words'
import { createWebviewStateStore, type StateApi, type WebviewState } from './state'

type Api = StateApi & { postMessage: (m: FromWebview) => void }
declare global {
  interface Window {
    acquireVsCodeApi?: () => Api
  }
}

const api: Api = window.acquireVsCodeApi?.() ?? { postMessage: () => undefined }
const stateStore = createWebviewStateStore(api)
let next = 1
const waiting = new Map<number, (r: { ok: boolean; text: string }) => void>()
const listeners = new Set<(m: ToWebview) => void>()

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const m = e.data
  if (m?.type === 'reply') {
    waiting.get(m.id)?.({ ok: m.ok, text: m.text })
    waiting.delete(m.id)
    return
  }
  // a serve that stopped or restarted answers nothing it was asked before
  if (m?.type === 'engine' && m.engine.state !== 'ready') {
    for (const w of waiting.values()) w({ ok: false, text: m.engine.state === 'starting' ? 'symcc restarted; try again.' : 'symcc stopped.' })
    waiting.clear()
  }
  for (const l of listeners) l(m)
})

export const onMessage = (l: (m: ToWebview) => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

type Ask = FromWebview extends infer M ? (M extends { id: number } ? Omit<M, 'id'> : never) : never

/** Sends `m`; resolves with the engine's answer, or rejects with its error. */
export function ask(m: Ask): Promise<string> {
  const id = next++
  return new Promise((resolve, reject) => {
    waiting.set(id, r => (r.ok ? resolve(r.text) : reject(new Error(r.text))))
    api.postMessage({ ...m, id } as FromWebview)
  })
}

export const tell = (m: Extract<FromWebview, { type: 'ready' | 'restart' | 'log' | 'session' | 'lead-set' | 'lead-stop' | 'agents-set' | 'models-for' | 'open-file' | 'worktrees' | 'open-board' | 'editor-setting' | 'open-settings' | 'choose-symcc' | 'update-symcc' | 'providers-set' | 'api-key' | 'get-task' | 'get-part' }>) => api.postMessage(m)

export const getWebviewState = (): WebviewState => stateStore.get()
export const patchWebviewState = (next: Partial<WebviewState>): WebviewState => stateStore.patch(next)
export const getDraft = (): string => stateStore.getDraft()
export const setDraft = (text: string): void => stateStore.setDraft(text)
export const getSelectedTask = (): string | null => stateStore.getSelectedTask()
export const setSelectedTask = (id: string | null): void => stateStore.setSelectedTask(id)
export const getTimelineOpen = (): boolean | null => stateStore.getTimelineOpen()
export const setTimelineOpen = (open: boolean | null): void => stateStore.setTimelineOpen(open)

/** Which view this webview is: the board panel, or the sidebar in the activity bar (the extension's page says). */
export const surface: 'panel' | 'side' = document.body.dataset.surface === 'side' ? 'side' : 'panel'

/** T-1840: the page runs in the web board (src/hosts/web/page.html says so), with no editor behind it. */
export const webBoard: boolean = document.body.dataset.host === 'web'
/** T-1987: the project folder of the VS Code chat this web board is bound to (web-front.ts sets data-bound), or none. */
export const boundTo = (): string | undefined => document.body.dataset.bound || undefined
/** T-2067: whose chat a bound board is: a Claude Code session's (web-front.ts sets data-bound-client="claude"), else VS Code's. */
export const boundClient = (): BoundClient => (document.body.dataset.boundClient === 'claude' ? 'claude' : 'vscode')
