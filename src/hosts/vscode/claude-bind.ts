// T-2067: /symcc-web bind in Claude Code: the web board whose chat is this Claude Code session's own. Claude Code's plugin
// can't run a web server, so the engine (src/engine/app/web-board.ts) starts this helper as a process of its own, as
// /symcc-web starts serve-web. It serves the board's page with the web front of an editor's bind (../web/web-bind.ts:
// the same token, Host and Origin checks, LAN and tunnel), over a backend of its own instead of a serve:
//   chat   this session's log, read as chat items (../web/lead-chat.ts), its history on open and each new line live
//   board  the view the session's engine publishes, which it writes to <dir>/view.json (app/chat-bind.ts), drawn into
//          the board's rows by ./view.ts, as VS Code's board panel draws them (one source)
//   asks   the owner's message, a task action, an answer, a mode, a command: written to <dir>/in/<n>.json; the engine
//          takes each once (a message goes to the chat with $.prompt.submit, "From the web board: …") and answers in
//          <dir>/out/<n>.json
// What the page can't do here: the chat's own commands that steer an editor's lead (/model, /plan, /agent, /stop,
// /clear, /summarize) are answered "not in Claude Code"; settings are set in Claude Code (refused here); permission
// prompts stay in the terminal. web.json says bound, client "claude", this helper's pid and Claude Code's as owner; it
// stops when that process ends (checked every OWNER_CHECK_MS), on SIGTERM (/symcc-web stop, or the engine at the
// session's end), and the page then says Claude Code closed.
//
// Run (the engine does): node editor/claude-bind.mjs --background --root <project> --dir <dir> --chat-log <file>
//   [--info <web.json>] [--log <web.log>] [--owner-pid <pid>] [--local]   (bun runs this file as it is)
// Built to editor/claude-bind.mjs by scripts/build-editor.sh.

import { spawn } from 'node:child_process'
import { chmodSync, closeSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALL_FEATURES, COMMANDS, type Host, type PaneView } from '../../engine/engine'
import { followLog, type LogChatItem } from '../web/lead-chat'
import { parseBoardInfo, startWebBind, type WebBind, type WebBindOptions } from '../web/web-bind'
import { boundSet, notInClaude } from '../web/web-words'
import { taggedChat } from './board'
import type { EngineState, ExtensionLine } from './contract'
import type { ChatItem, FromWebview, PanelView, SlashItem, ToWebview } from './protocol'
import { actionCommand } from './session'
import { panelSettings, type DefLists } from './settings'
import { panelView } from './view'
import { viewShare } from './view-share'

/** How often the view file, the chat's log and the answers are read (ms). */
export const BIND_POLL_MS = 500
/** How often the owner (Claude Code's process) is checked. */
export const OWNER_CHECK_MS = 2_000
/** How long an ask waits for the engine's answer before the page is told it got none. */
export const ASK_WAIT_MS = 120_000

/** The chat's own commands (webview/chat-commands.ts) that steer an editor's lead: none of them works here. */
export const EDITOR_CHAT = new Set(['model', 'plan', 'agent', 'summarize', 'stop', 'clear'])

export type ClaudeBindOptions = Pick<WebBindOptions, 'port' | 'network' | 'token' | 'settings' | 'cloudflared' | 'tunnelWaitMs' | 'info' | 'changed'> & {
  /** the project folder */
  root: string
  /** the folder shared with the engine (<root>/.symcc/web-bind) */
  dir: string
  /** this session's log */
  chatLog: string
  page: string
  webview: string
  local?: boolean
  /** Claude Code's pid: the board stops once it is gone */
  owner?: number
  ownerCheckMs?: number
  pollMs?: number
  askWaitMs?: number
  log?: (line: string) => void
}

export type ClaudeBind = { web: WebBind; close: () => Promise<void>; closed: Promise<void> }

/** The view file the engine writes (app/chat-bind.ts writeView). */
type BindViewFile = { root?: string; name?: string; dir?: string; view?: PaneView; defs?: { roles: DefLists<never>; kinds: DefLists<never>; workspace: boolean } }

/** follows the log with Node: lead-chat.ts asks the Host's stat and run only */
function nodeTools(): Pick<Host, 'fs' | 'run'> {
  const run: Host['run'] = (argv, init) =>
    new Promise(done => {
      const c = spawn(argv[0]!, argv.slice(1), { ...(init?.cwd ? { cwd: init.cwd } : {}), stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      c.stdout.on('data', d => (stdout += String(d)))
      c.stderr.on('data', d => (stderr += String(d)))
      c.on('error', e => done({ exitCode: 127, stdout, stderr: e.message }))
      c.on('close', code => done({ exitCode: code ?? 1, stdout, stderr }))
    })
  const fs = { stat: async (p: string) => ({ kind: 'file' as const, size: (await stat(p)).size, mtimeMs: 0, isLink: false }) }
  return { fs: fs as unknown as Host['fs'], run }
}

/** T-2168: the scout fields /symcc-scout <name> <field> <value> takes (core/commands.ts SCOUT_EDIT_FIELDS, as the page sends them) */
const SCOUT_SET_FIELDS: readonly string[] = ['every', 'cron', 'agents', 'model', 'projects']

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM'
  }
}

export async function startClaudeBind(o: ClaudeBindOptions): Promise<ClaudeBind> {
  const root = await realpath(resolve(o.root))
  const dir = resolve(o.dir)
  const log = o.log ?? (line => process.stderr.write(`symcc bind: ${line}\n`))
  const every = o.pollMs ?? BIND_POLL_MS
  let name = 'symcc'
  let boundDir = '.symcc'
  let view: PanelView | undefined
  /** T-2037: what the tabs have open, and the view they get of `view` */
  const share = viewShare()
  let known: ReadonlySet<string> = new Set()
  let viewMtime = -1
  let state: EngineState = { state: 'starting', text: 'Waiting for the board from Claude Code…' }
  /** the chat's items from the log, and the ones this board adds (a command's own answer) */
  let logItems: LogChatItem[] = []
  const own: ChatItem[] = []
  const follower = followLog(nodeTools(), o.chatLog)
  let web: WebBind | undefined
  const post = (m: ToWebview) => web?.webview(m)
  const chatItems = (): ChatItem[] => [...(logItems as ChatItem[]), ...own].sort((a, b) => a.atMs - b.atMs)
  const postChat = () => post({ type: 'chat', items: taggedChat(chatItems(), known), busy: false })
  const slash = (): SlashItem[] => COMMANDS(ALL_FEATURES).map(c => ({ name: c.name, description: c.description, kind: 'symcc', ...(c.argumentHint ? { hint: c.argumentHint } : {}) }))
  const sendAll = () => {
    postChat()
    post({ type: 'lead', settings: { mode: 'agent' } })
    post({ type: 'slash', items: slash() })
    const shown = share.now()
    if (shown) post({ type: 'view', view: shown })
  }

  const readView = async () => {
    const file = join(dir, 'view.json')
    const m = await stat(file).then(s => s.mtimeMs, () => -1)
    if (m === viewMtime || m < 0) return
    viewMtime = m
    let f: BindViewFile
    try {
      f = JSON.parse(await readFile(file, 'utf8')) as BindViewFile
    } catch {
      viewMtime = -1 // a half-written file: read again
      return
    }
    if (!f.view) return
    name = f.name || name
    boundDir = f.dir || boundDir
    const full = panelView(f.view, { project: basename(root), dir: f.dir || '.symcc', name, nowMs: Date.now() })
    let settings: PanelView['settings']
    try {
      settings = f.defs
        ? panelSettings(f.view, {
            roles: f.defs.roles,
            kinds: f.defs.kinds,
            pluginRoot: home,
            root,
            workspace: f.defs.workspace,
            safety: { toolList: true, checkCalls: true, undoCheck: true, sandbox: 'none', writable: [] },
            agents: { id: 'claude', name: 'Claude Code' },
          })
        : undefined
    } catch (e) {
      log(`couldn't draw the settings: ${(e as Error).message}`)
    }
    const { taskIds, ...v } = { ...full, ...(settings ? { settings } : {}) }
    view = v as PanelView
    const ids = new Set(taskIds ?? [])
    const changed = ids.size !== known.size || [...ids].some(id => !known.has(id))
    known = ids
    post({ type: 'view', view: share.view(view) })
    if (changed) postChat()
    if (state.state !== 'ready') {
      state = { state: 'ready' }
      web?.state(state)
    }
  }

  // ---- asks to the engine, through <dir>/in and <dir>/out
  let next = 0
  const waiting = new Map<number, { done: (r: { ok: boolean; text: string; said?: string }) => void; until: number }>()
  await mkdir(join(dir, 'in'), { recursive: true })
  await mkdir(join(dir, 'out'), { recursive: true })
  const ask = async (a: { kind: 'say'; text: string } | { kind: 'command'; name: string; args?: string } | { kind: 'answer'; id: string; text: string }) => {
    const n = ++next
    const answered = new Promise<{ ok: boolean; text: string; said?: string }>(done => waiting.set(n, { done, until: Date.now() + (o.askWaitMs ?? ASK_WAIT_MS) }))
    const file = join(dir, 'in', `${n}.json`)
    await writeFile(`${file}.tmp`, JSON.stringify(a))
    await rename(`${file}.tmp`, file)
    return answered
  }
  const readAnswers = async () => {
    if (!waiting.size) return
    const names = await readdir(join(dir, 'out')).catch(() => [] as string[])
    for (const f of names) {
      const n = Number(/^(\d+)\.json$/.exec(f)?.[1])
      const w = waiting.get(n)
      if (!w) continue
      const text = await readFile(join(dir, 'out', f), 'utf8').catch(() => null)
      let r: { ok?: unknown; text?: unknown; said?: unknown } | undefined
      try {
        r = text === null ? undefined : JSON.parse(text)
      } catch {}
      if (!r) continue
      waiting.delete(n)
      await unlink(join(dir, 'out', f)).catch(() => undefined)
      w.done({ ok: r.ok === true, text: String(r.text ?? ''), ...(typeof r.said === 'string' ? { said: r.said } : {}) })
    }
    const now = Date.now()
    for (const [n, w] of waiting)
      if (now > w.until) {
        waiting.delete(n)
        w.done({ ok: false, text: 'Claude Code did not answer; is the session still open?' })
      }
  }

  const refuse = (m: { id?: unknown }, text: string) => typeof m.id === 'number' && post({ type: 'reply', id: m.id, ok: false, text })
  const settingsHere = `This board is bound to Claude Code's chat: its settings are ${boundSet('claude')} (/${name}-settings there).`
  const command = (c: string, args = '') => ask({ kind: 'command', name: c, args })
  const answerOf = async (m: FromWebview & { id: number }): Promise<{ ok: boolean; text: string } | undefined> => {
    if (m.type === 'send') {
      const typed = /^\/(\w+)$/.exec(m.text.trim())?.[1]
      if (typed && EDITOR_CHAT.has(typed)) return { ok: false, text: notInClaude(`/${typed}`) }
      const r = await ask({ kind: 'say', text: m.text })
      if (r.said !== undefined) {
        const atMs = Date.now()
        own.push({ key: `web-${atMs}-${own.length}`, who: 'owner', text: m.text, atMs }, { key: `web-${atMs}-${own.length + 1}`, who: 'note', text: r.said, atMs: atMs + 1 })
        postChat()
      }
      return r
    }
    if (m.type === 'summarize' || m.type === 'chat-clear') return { ok: false, text: notInClaude(m.type === 'summarize' ? '/summarize' : '/clear') }
    if (m.type === 'answer') return ask({ kind: 'answer', id: m.need, text: m.text })
    if (m.type === 'mode') return command(`${name}-settings`, `mode ${m.mode}`)
    if (m.type === 'scout') return command(`${name}-scout`, m.name)
    if (m.type === 'command') return command(m.name, m.args ?? '')
    if (m.type === 'forget') {
      const note = view?.orgMem.notes.find(x => x.n === m.n)
      if (!note) return { ok: false, text: `Note ${m.n} is gone from organizational memory.` }
      return command(`${name}-settings`, `orgmem delete ${note.n} ${note.key}`)
    }
    if (m.type === 'act') {
      const c = actionCommand(name, m.task, m.action, m.text ?? '')
      const r = await command(c.command, c.args)
      if (m.action === 'show-changes' && r.ok) {
        web?.editor({ do: 'show-text', name: `${m.task} changes.diff`, language: 'diff', content: r.text })
        return { ok: true, text: '' }
      }
      return r
    }
    if (m.type === 'scout-set') {
      // T-2168: as the editor's scoutSet (session.ts): the /symcc-scout command Claude Code runs; an empty value clears it
      const field = String(m.field)
      if (field === 'pause' || field === 'resume' || field === 'reset') return command(`${name}-scout`, `${m.name} ${field}`)
      if (SCOUT_SET_FIELDS.includes(field)) {
        const v = String(m.value ?? '').trim()
        return command(`${name}-scout`, `${m.name} ${field} ${v || (field === 'every' ? '' : 'none')}`.trim())
      }
      return { ok: false, text: `A scout's ${field} can't be set from this board: change it in Claude Code with /${name}-scout ${m.name} every|cron|agents|model|projects|prompt …, or in its file (${boundDir}/scouts/${m.name}.md).` }
    }
    if (m.type === 'setting' || m.type === 'def' || m.type === 'project') return { ok: false, text: settingsHere }
    return { ok: false, text: "This isn't on a board bound to Claude Code's chat: do it in Claude Code." }
  }
  const fromPage = (line: ExtensionLine) => {
    if (line.op !== 'webview') return
    const m = line.message as FromWebview
    if (!m || typeof m !== 'object') return
    if (m.type === 'ready') return sendAll()
    if (m.type === 'lead-set' || m.type === 'lead-stop') return log(`${m.type}: Claude Code's lead is steered in the terminal; ignored`)
    if (m.type === 'session') return log(`session: Claude Code's sessions are read in the terminal; ignored (${m.agent})`)
    if (m.type === 'get-task' || m.type === 'get-part') {
      const r = share.ask(m, 'panel')
      if (r.answer) post(r.answer)
      if (r.view) post({ type: 'view', view: r.view })
      return
    }
    if (!('id' in m) || typeof m.id !== 'number') return
    const id = m.id
    void answerOf(m as FromWebview & { id: number }).then(
      r => r && post({ type: 'reply', id, ok: r.ok, text: r.text }),
      (e: Error) => refuse(m, e.message),
    )
  }

  web = await startWebBind({
    root,
    page: o.page,
    webview: o.webview,
    local: o.local === true,
    engine: { state: () => state, send: fromPage },
    client: 'claude',
    ...(o.owner ? { owner: o.owner } : {}),
    ...(o.info ? { info: o.info } : {}),
    ...(o.port !== undefined ? { port: o.port } : {}),
    ...(o.network ? { network: o.network } : {}),
    ...(o.token !== undefined ? { token: o.token } : {}),
    ...(o.settings ? { settings: o.settings } : {}),
    ...(o.cloudflared ? { cloudflared: o.cloudflared } : {}),
    ...(o.tunnelWaitMs !== undefined ? { tunnelWaitMs: o.tunnelWaitMs } : {}),
    ...(o.changed ? { changed: o.changed } : {}),
    log,
  })

  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      await readView().catch(e => log(`couldn't read the board: ${(e as Error).message}`))
      if (await follower.poll()) {
        logItems = follower.items()
        postChat()
      }
      await readAnswers()
    } finally {
      busy = false
    }
  }
  await tick()
  const timer = setInterval(() => void tick(), every)
  let ending: Promise<void> | undefined
  let ended: () => void = () => undefined
  const closed = new Promise<void>(done => (ended = done))
  const close = () =>
    (ending ??= (async () => {
      clearInterval(timer)
      clearInterval(owner)
      for (const [, w] of waiting) w.done({ ok: false, text: 'Claude Code closed.' })
      waiting.clear()
      await web!.close()
      ended()
    })())
  const owner = setInterval(() => {
    if (o.owner && !pidAlive(o.owner)) {
      log(`Claude Code (pid ${o.owner}) ended; stopping`)
      void close()
    }
  }, o.ownerCheckMs ?? OWNER_CHECK_MS)
  return { web, close, closed }
}

// ---------------- the command line ----------------

const here = dirname(fileURLToPath(import.meta.url))
/** the symcc folder: this file is src/hosts/vscode/claude-bind.ts, or its Node build editor/claude-bind.mjs */
const home = resolve(here, ...(fileURLToPath(import.meta.url).endsWith('.mjs') ? ['..'] : ['..', '..', '..']))

type Cli = { root: string; dir: string; chatLog: string; info?: string; logFile?: string; owner?: number; local: boolean; background: boolean }

export function parseBindArgs(argv: readonly string[]): Cli | string {
  const o: Partial<Cli> = { local: false, background: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const value = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--root') o.root = value()
    else if (a === '--dir') o.dir = value()
    else if (a === '--chat-log') o.chatLog = value()
    else if (a === '--info') o.info = value()
    else if (a === '--log') o.logFile = value()
    else if (a === '--owner-pid') o.owner = Number(value())
    else if (a === '--local') o.local = true
    else if (a === '--background') o.background = true
    else return `symcc bind: unknown option ${a}`
  }
  if (!o.root || !o.dir || !o.chatLog) return 'symcc bind: --root, --dir and --chat-log are needed'
  if (o.owner !== undefined && !(Number.isInteger(o.owner) && o.owner > 1)) return 'symcc bind: --owner-pid takes a process id'
  return o as Cli
}

/** --background: starts this script again as a process of its own and waits until it writes web.json. */
async function inBackground(argv: string[], c: Cli): Promise<{ lines: string[]; code: number }> {
  const root = await realpath(resolve(c.root))
  const info = resolve(c.info ?? join(root, '.symcc', 'web.json'))
  const logFile = resolve(c.logFile ?? join(dirname(info), 'web.log'))
  mkdirSync(dirname(logFile), { recursive: true })
  // T-2187: the log holds the board URLs with their token; 'w' keeps an older file's mode, so chmod it too
  const fd = openSync(logFile, 'w', 0o600)
  if (process.platform !== 'win32') chmodSync(logFile, 0o600)
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv.filter(a => a !== '--background'), '--info', info], { cwd: root, detached: true, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  let exited = false
  child.on('exit', () => void (exited = true))
  child.on('error', () => void (exited = true))
  child.unref()
  for (const until = Date.now() + 25_000; Date.now() < until && !exited; ) {
    const now = parseBoardInfo(await readFile(info, 'utf8').catch(() => ''))
    if (now && now.pid === child.pid && now.bound) return { lines: [`symcc board bound to Claude Code for ${now.root}:`, ...now.urls.map(u => `  ${u}`), ...(now.warning ? [now.warning] : [])], code: 0 }
    await new Promise<void>(done => setTimeout(done, 100))
  }
  if (!exited)
    try {
      child.kill()
    } catch {}
  const tail = (await readFile(logFile, 'utf8').catch(() => '')).trim().split('\n').slice(-5).filter(Boolean)
  return { lines: tail.length ? tail : [`symcc bind: the board did not start; see ${logFile}`], code: 2 }
}

function isMain(): boolean {
  if ((import.meta as { main?: boolean }).main) return true
  const run = process.argv[1]
  if (!run) return false
  try {
    return realpathSync(resolve(run)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  const argv = process.argv.slice(2)
  let c: Cli | string
  try {
    c = parseBindArgs(argv)
  } catch (e) {
    c = `symcc bind: ${(e as Error).message}`
  }
  if (typeof c === 'string') {
    process.stderr.write(`${c}\n`)
    process.exit(2)
  }
  if (c.background) {
    const r = await inBackground(argv, c).catch((e: Error) => ({ lines: [`symcc bind: ${e.message}`], code: 2 }))
    ;(r.code ? process.stderr : process.stdout).write(`${r.lines.join('\n')}\n`)
    process.exit(r.code)
  }
  let b: ClaudeBind
  try {
    b = await startClaudeBind({
      root: c.root,
      dir: c.dir,
      chatLog: c.chatLog,
      page: await readFile(join(home, 'src', 'hosts', 'web', 'page.html'), 'utf8'),
      webview: join(home, 'editor', 'webview'),
      local: c.local,
      ...(c.info ? { info: c.info } : {}),
      ...(c.owner ? { owner: c.owner } : {}),
    })
  } catch (e) {
    process.stderr.write(`symcc bind: ${(e as Error).message}\n`)
    process.exit(2)
  }
  process.stdout.write(`${b!.web.urls().join('\n')}\n`)
  const stop = () => void b.close().then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  void b!.closed.then(() => process.exit(0))
}
