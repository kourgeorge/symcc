// T-2067: the engine's side of a web board bound to this session's own chat (/<name>-web bind on a host with
// host.chatBind: Claude Code). The board's page is served by a helper process of its own (src/hosts/vscode/claude-bind.ts,
// started by app/web-board.ts), which can't reach this engine's memory, so the two talk through files in
// <data dir>/web-bind/:
//   view.json   the view each publish works out (app/lead.ts publishView, the one source the panel draws too), with
//               the role and task type lists the Settings page needs; written here, read by the helper
//   in/<n>.json what the page asked (the owner's message, a command, an answer); written by the helper, taken here once
//   out/<n>.json the answer to in/<n>.json; written here, read (and removed) by the helper
// The helper reads the chat itself, from the chat's log (host.chatBind.log). A message from the page goes to the chat
// with host.chatBind.say, exactly once. Polled every INBOX_MS while bound (everyMs: sessionEnd stops it, and
// endChatBind stops the helper with it, so a page never types into a session that ended).
import type { Host } from '../host'
import { answerCommand } from './answer'
import { workspaceNow } from './git'
import { kindLists } from './kinds'
import { everyMs } from './limits'
import { roleLists } from './roles'
import { runCommand } from './slash-commands'
import { S, type PaneView } from './state'
import { ownerTyped } from './symcc'
import { path, removeFile, safeWrite } from './store'

/** How often the page's asks are looked for (ms). */
export const INBOX_MS = 500
/** How long after a publish the view file is written (several publishes in a row write it once). */
export const VIEW_WRITE_MS = 250

/** The folder the engine and the helper share. */
export const chatBindDir = () => path(`${S.N.dir}/web-bind`)

/** What the page asks the engine, as the helper writes it in in/<n>.json. */
export type ChatBindAsk = { kind: 'say'; text: string } | { kind: 'command'; name: string; args?: string } | { kind: 'answer'; id: string; text: string }
/** The engine's answer, in out/<n>.json: `said` is a command's own answer, which the page shows in the chat. */
export type ChatBindReply = { ok: boolean; text: string; said?: string }

type Bound = { helper: number; beat: { cancel(): void } | null; busy: boolean; done: Set<string>; polls: number }
let bound: Bound | undefined
/** the view last published (kept while not bound too, so a bind has one to write at once) */
let lastView: PaneView | undefined
let viewTimer: { cancel(): void } | undefined
let writing: Promise<unknown> = Promise.resolve()

/** Whether this engine is bound to a helper now (its pid), for web-board.ts. */
export const chatBindHelper = (): number | undefined => bound?.helper

/** publishView's view: kept, and while bound written to view.json soon. */
export function bindView(host: Host, v: PaneView) {
  lastView = v
  if (!bound || viewTimer) return
  viewTimer = host.clock.after(VIEW_WRITE_MS, () => {
    viewTimer = undefined
    void writeView(host)
  })
}

/** Writes the view last published (with the role and task type lists) to view.json; never throws. */
export function writeView(host: Host): Promise<unknown> {
  const v = lastView
  if (!v || !S.root) return writing
  writing = writing
    .then(async () => {
      const roles = await roleLists(host).catch(() => undefined)
      const kinds = await kindLists(host).catch(() => undefined)
      const out = { root: S.root, name: S.N.name, dir: S.N.dir, version: S.version, written_at: Date.now(), view: v, ...(roles && kinds ? { defs: { roles, kinds, workspace: workspaceNow() } } : {}) }
      await safeWrite(host, `${chatBindDir()}/view.json`, JSON.stringify(out), 'the bound web board view')
    })
    .catch((err: Error) => host.ui.log(`${S.N.name}: couldn't write the bound web board's view: ${err?.message ?? err}`, { to: 'debug' }))
  return writing
}

/** Starts taking the page's asks from helper `helper` (a pid), and writes the view for it at once. */
export function startChatBind(host: Host, helper: number): Promise<unknown> {
  stopChatBind()
  bound = { helper, beat: null, busy: false, done: new Set(), polls: 0 }
  const b = bound
  b.beat = everyMs(host, INBOX_MS, () => void pollChatBind(host))
  return writeView(host)
}

/** Stops taking the page's asks (the helper is the caller's to stop). */
export function stopChatBind() {
  bound?.beat?.cancel()
  bound = undefined
  viewTimer?.cancel()
  viewTimer = undefined
}

/** The session ends: the helper stops too (its page then says the session closed). Never throws. */
export async function endChatBind(host: Host): Promise<void> {
  const helper = bound?.helper
  stopChatBind()
  if (helper) await host.run(['kill', String(helper)], { timeoutMs: 5_000 }).catch(() => undefined)
}

/**
 * Whether web.json still names our helper (read every few polls; a gone or replaced helper ends the polling). T-2080:
 * only a missing web.json counts as gone; any other read error (EMFILE, EACCES) passes, so polling goes on.
 */
async function stillBound(host: Host, helper: number): Promise<boolean> {
  const file = path(`${S.N.dir}/web.json`)
  let text: string
  try {
    text = await host.fs.read(file)
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    if (code === undefined) return host.fs.exists(file).catch(() => false)
    return true
  }
  try {
    return (JSON.parse(text) as { pid?: unknown }).pid === helper
  } catch {
    return true
  }
}

const ASK_FILE = /^(\d+)\.json$/

/** Takes each new ask the page left in in/ once, in order, and writes its answer to out/. */
export async function pollChatBind(host: Host): Promise<void> {
  const b = bound
  if (!b || b.busy) return
  b.busy = true
  try {
    if (++b.polls % 10 === 0 && !(await stillBound(host, b.helper))) {
      if (bound === b) stopChatBind()
      return
    }
    const dir = chatBindDir()
    const names = (await host.fs.list(`${dir}/in`).catch(() => []))
      .map(e => e.name)
      .filter(n => ASK_FILE.test(n) && !b.done.has(n))
      .sort((x, y) => Number(ASK_FILE.exec(x)![1]) - Number(ASK_FILE.exec(y)![1]))
    for (const n of names) {
      if (bound !== b) return
      const file = `${dir}/in/${n}`
      const text = await host.fs.read(file).catch(() => null)
      if (text === null) continue
      // taken first: an ask runs once, even if its file can't be removed
      b.done.add(n)
      await removeFile(host, file)
      const reply = await answerAsk(host, text).catch((err: Error): ChatBindReply => ({ ok: false, text: err?.message ?? String(err) }))
      await safeWrite(host, `${dir}/out/${n}`, JSON.stringify(reply), 'a bound web board answer').catch(() => undefined)
    }
  } finally {
    b.busy = false
  }
}

const SLASH = /^\/([\w.:-]+)(?:\s+([\s\S]*))?$/

/** What one ask (in/<n>.json's text) answers. */
export async function answerAsk(host: Host, text: string): Promise<ChatBindReply> {
  let a: ChatBindAsk
  try {
    a = JSON.parse(text) as ChatBindAsk
  } catch {
    return { ok: false, text: 'The web board sent an ask that is not JSON.' }
  }
  if (a?.kind === 'answer') return { ok: true, text: (await answerCommand(host, `${S.N.name}-answer`, `${String(a.id)} ${String(a.text ?? '')}`)).text }
  if (a?.kind === 'command') {
    const r = await runCommand(host, String(a.name), String(a.args ?? ''), { opens: false })
    return r ? { ok: true, text: r.text } : { ok: false, text: `/${String(a.name)} is not one of ${S.N.name}'s commands.` }
  }
  if (a?.kind !== 'say' || typeof a.text !== 'string' || !a.text.trim()) return { ok: false, text: 'The web board sent an ask symcc does not know.' }
  if (!host.chatBind) return { ok: false, text: 'This client has no chat to bind.' }
  let words = a.text
  const slash = SLASH.exec(words.trim())
  if (slash) {
    // symcc's own commands run here, as typed in the terminal; Claude Code's own (and a skill) only run when typed there
    const r = await runCommand(host, slash[1]!, slash[2] ?? '', { opens: false })
    if (!r) return { ok: false, text: `Type ${words.trim()} in the terminal: from the web board only ${S.N.name}'s own commands run.` }
    if (r.isTextDisplayOnly) return { ok: true, text: '', said: r.text }
    words = r.text
  }
  ownerTyped(a.text)
  const drop = await host.chatBind.say(words)
  return drop ? { ok: false, text: `${S.W.app} didn't take the message: ${drop}` } : { ok: true, text: '' }
}
