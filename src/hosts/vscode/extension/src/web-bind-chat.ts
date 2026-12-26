// T-2023: /symcc-web bind and "symcc: Open this chat on the web" in VS Code. It asks nothing: the board is always served
// for a phone on Wi-Fi too (local false), and its links go in the chat as a Board note, each on its own line with Copy,
// then Open, the Wi-Fi warning and the "replaced" line. Only a serve from before note lines gets the old notification.
// No vscode import here: extension.ts hands in its window, clipboard and engine, so tests can drive it with fakes.
import type { ExtensionLine } from '../../contract'

/** the bound board, as web-bind's WebBind gives it */
export type BoundWeb = { url: string; urls: () => string[]; warning: string }

/** what of vscode.window and the editor a bind uses */
export type BindWindow = {
  showInformationMessage: (text: string, ...items: string[]) => PromiseLike<string | undefined>
  showWarningMessage: (text: string, ...items: string[]) => PromiseLike<string | undefined>
}

export type BindDeps<W extends BoundWeb> = {
  window: BindWindow
  /** true when this window's serve takes note lines (its ready line had notes) */
  notes: () => boolean
  send: (line: ExtensionLine) => void
  /** true when /symcc-web bind was typed in the chat: errors are said there too */
  fromChat: boolean
  /** the symcc in use's web page, undefined when it has none */
  page: () => Promise<string | undefined>
  version: string
  update: () => void
  /** serve is up for this folder */
  up: () => Promise<void>
  start: (o: { page: string; local: boolean; replacing: (info: { pid: number }) => void }) => Promise<W>
  /** the window's one web board: a bind under way or done is reused */
  bind: (start: () => Promise<W | undefined>) => Promise<{ web: W; fresh: boolean } | undefined>
  copy: (text: string) => PromiseLike<void>
  open: (url: string) => PromiseLike<unknown>
  log: (line: string) => void
}

export const BOUND_FRESH = 'This chat is on the web (it stops when this window closes):'
export const BOUND_AGAIN = 'The web board of this chat is at:'

/** the chat note with a bound board's links, one per line, then the warning and what was replaced */
export function boundNote(web: BoundWeb, lead: string, replaced = ''): Extract<ExtensionLine, { op: 'note' }> {
  const after = [web.warning, replaced].filter(Boolean).join('\n\n')
  return { op: 'note', text: lead, links: web.urls(), ...(after ? { after } : {}) }
}

export async function webBindToChat<W extends BoundWeb>(d: BindDeps<W>): Promise<void> {
  const warn = (text: string, ...items: string[]) => {
    if (d.fromChat && d.notes()) d.send({ op: 'note', text })
    return d.window.showWarningMessage(text, ...items)
  }
  let replaced = ''
  const start = async (): Promise<W | undefined> => {
    const page = await d.page()
    if (page === undefined) {
      void warn(`symcc: the symcc in use (${d.version}) has no web board; update it.`, 'Update').then(p => p && d.update())
      return undefined
    }
    await d.up()
    return d.start({ page, local: false, replacing: i => void (replaced = `Replaced the web board /symcc-web started (pid ${i.pid}) with this window's.`) })
  }
  const tell = async (web: W, lead: string) => {
    if (d.notes()) return d.send(boundNote(web, lead, replaced))
    const urls = web.urls()
    const pick = await d.window.showInformationMessage([lead, ...urls, web.warning, replaced].filter(Boolean).join('\n'), 'Copy', 'Open')
    if (pick === 'Copy') await d.copy(urls.join('\n'))
    if (pick === 'Open') await d.open(web.url)
  }
  try {
    const got = await d.bind(start)
    if (!got) return
    if (!got.fresh) return void (await tell(got.web, BOUND_AGAIN))
    d.log(`web board bound to this window: ${got.web.urls().join(' ')}`)
    await tell(got.web, BOUND_FRESH)
  } catch (err) {
    void warn(`symcc couldn't open this chat on the web: ${(err as Error).message}`)
  }
}
