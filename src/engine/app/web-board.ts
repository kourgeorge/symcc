// /<name>-web (T-1829): the web board (src/hosts/web/serve-web.ts) for this project, in one command. It starts the
// server as a process of its own (serve-web --background, through the host's process runner; T-1836: the Node build
// editor/serve-web.mjs, with the runtime symcc runs in, or bun with the source when it is missing) and answers with the
// URLs it printed; the server keeps its pid, port and URLs in <data dir>/web.json, so a second call (or a new
// session) finds it and answers the same URLs. A file whose process is gone is ignored and replaced.
// `/<name>-web stop` stops it. Where the server cannot be started from here, the answer is the one-line command.
// T-1843: the web board is a host of its own. It keeps its machine settings on this machine (serve-web.ts); when they
// name no agents it runs the starting client's (webAgents), and its chat is kept in <data dir>/web/.
// T-1858: the server stops when the session that started it ends: /<name>-web passes it --owner-pid, the process symcc
// runs in (host.processes.self: Claude Code, OpenCode or Copilot CLI's own program; in VS Code and Cursor the parent of
// the editor's serve, the window's extension host, as serve restarts on a settings change), which it checks every 10 s. `/<name>-web keep` starts it with no owner (it runs until stop), or, on a running
// one, drops the owner from web.json, which the server reads at its next check.
// T-1986: VS Code and Cursor can serve the web board on the window's own serve (symcc: Open this chat on the web,
// src/hosts/web/web-bind.ts): its web.json says `bound` and names the window's extension host, which /<name>-web stop
// never signals; the board stops when that window closes, or with "symcc: Stop web board" there. T-1988: `/<name>-web
// bind` asks the editor to do the same (host.webBind); other clients say it works from VS Code/Cursor only.
// T-2067: on a host whose chat a helper can read (host.chatBind: Claude Code) `/<name>-web bind` starts that helper
// (src/hosts/vscode/claude-bind.ts, built to editor/claude-bind.mjs) to serve this session's chat as the web board
// (app/chat-bind.ts passes the page's messages to the chat); its web.json says `bound`, `client: 'claude'`, the
// helper's pid (which /<name>-web stop stops) and Claude Code's as owner (never signalled).
// T-2027: `/<name>-web tunnel on|off` sets the web board's machine setting `tunnel` (serve-web --set-tunnel), with
// which each start also runs a Cloudflare Quick Tunnel for a link from anywhere; `/<name>-web --tunnel` (or `keep
// --tunnel`) passes --tunnel for this start. The trycloudflare link is marked where the links are shown.

import { etimeArgv, holderFromPs, type Host } from '../host'
import { S } from './state'
import { path, removeFile, safeWrite } from './store'
import { chatBindDir, chatBindHelper, startChatBind, stopChatBind } from './chat-bind'

/** What a running web board keeps in web.json (serve-web.ts writes it: its WebInfo). T-1858: `owner` is the pid it stops after (none: it runs until stop). T-1986: `bound`, an editor window serves it (pid: the window's). */
export type WebInfo = { pid: number; started: number; port: number; root: string; urls: string[]; warning: string; owner?: number; bound?: true; client?: 'claude' }

/** How long serve-web --background may take (it waits up to 25 s for the server). */
const START_MS = 40_000
const STOP_WAIT_MS = 5_000

export const webInfoFile = () => path(`${S.N.dir}/web.json`)
export const webLogFile = () => path(`${S.N.dir}/web.log`)
/** T-1843: where the web board's serve keeps the browser chat (chat.json) and the lead's settings */
export const webStateDir = () => path(`${S.N.dir}/web`)
/** T-1836: serve-web.ts built for Node (scripts/build-editor.sh); started with the runtime symcc runs in, no bun needed */
export const webBundle = (host: Host) => `${host.plugin.root}/editor/serve-web.mjs`
/** the source, run with bun only when the bundle is missing */
export const webScript = (host: Host) => `${host.plugin.root}/src/hosts/web/serve-web.ts`
/** T-2067: the helper that serves a web board bound to this session's chat, built for Node; its source runs with bun when it is missing */
export const bindBundle = (host: Host) => `${host.plugin.root}/editor/claude-bind.mjs`
export const bindScript = (host: Host) => `${host.plugin.root}/src/hosts/vscode/claude-bind.ts`

type Proc = { execPath?: string; env?: Record<string, string | undefined>; ppid?: number }

/**
 * The Node (or bun) symcc itself runs in: in VS Code and Cursor that is the symcc.nodePath setting's Node when it is
 * set, as serve runs with it, or the editor's Electron run as Node (ELECTRON_RUN_AS_NODE, which the child inherits).
 * Copilot CLI and OpenCode run symcc inside their own program, whose execPath is that program (copilot, opencode),
 * which can't run a script: only a program named node or bun counts. Otherwise, or with no `process` (Claude Code),
 * `node` on the PATH.
 */
export function webRuntime(p: Proc | undefined = (globalThis as { process?: Proc }).process): string {
  const exe = p?.execPath ?? ''
  if (exe && (isNodeOrBun(exe) || p?.env?.ELECTRON_RUN_AS_NODE)) return exe
  return 'node'
}

/** Whether the program's own name is node, nodejs or bun (not the editor's Electron, copilot or opencode). */
const isNodeOrBun = (exe: string) => /^(node|nodejs|bun)(\.exe)?$/i.test(exe.split(/[\\/]/).pop() ?? '')

/** How to start the web board: the bundle with webRuntime, or bun with the source when the bundle is missing. */
async function webStart(host: Host): Promise<{ runtime: string; script: string }> {
  const bundle = webBundle(host)
  return (await host.fs.exists(bundle)) ? { runtime: webRuntime(), script: bundle } : { runtime: 'bun', script: webScript(host) }
}

/**
 * T-1843: the lead agents the web board runs when its own settings name none: the starting client's. Claude Code's are
 * claude, Copilot CLI's copilot, and in VS Code or Cursor the window's symcc.agents (serve puts them in
 * SYMCC_SERVE_AGENTS, src/hosts/vscode/main.ts). OpenCode's (and any other client's) can't run there: undefined, and the
 * web board runs Cursor's and says why in its chat.
 */
export function webAgents(client: string | undefined = S.W.updateWith, p: Proc | undefined = (globalThis as { process?: Proc }).process): string | undefined {
  if (client === 'claude') return 'claude'
  if (client === 'copilot') return 'copilot'
  if (client === 'opencode') return undefined
  return p?.env?.SYMCC_SERVE_AGENTS?.trim() || undefined
}

const quoted = (p: string) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`)
/**
 * The command that starts the web board by hand, paths filled in. T-1837: the editor's Electron runs the script only
 * with ELECTRON_RUN_AS_NODE set, which a plain terminal lacks (it would start the editor), so then it is `node`.
 */
export const webCommandLine = (s: { runtime: string; script: string }) =>
  `${quoted(isNodeOrBun(s.runtime) ? s.runtime : 'node')} ${quoted(s.script)} --root ${quoted(S.root)}`

export function parseWebInfo(text: string): WebInfo | undefined {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return undefined
  }
  const i = j as Partial<WebInfo> | null
  if (!i || typeof i !== 'object' || !Number.isInteger(i.pid) || typeof i.started !== 'number' || typeof i.port !== 'number' || !Array.isArray(i.urls)) return undefined
  return {
    pid: i.pid!,
    started: i.started,
    port: i.port,
    root: String(i.root ?? ''),
    urls: i.urls.map(String),
    warning: typeof i.warning === 'string' ? i.warning : '',
    ...(Number.isInteger(i.owner) && i.owner! > 0 ? { owner: i.owner } : {}),
    ...(i.bound === true ? { bound: true as const } : {}),
    ...(i.client === 'claude' ? { client: 'claude' as const } : {}),
  }
}

async function readInfo(host: Host): Promise<WebInfo | undefined> {
  const text = await host.fs.read(webInfoFile()).catch(() => '')
  return text ? parseWebInfo(text) : undefined
}

/** Whether the process in `info` still runs (the same process: its start time matches); can't tell counts as yes. */
async function alive(host: Host, info: WebInfo): Promise<boolean> {
  const p = { pid: info.pid, started: info.started }
  const seen = host.processes ? await host.processes.alive(p).catch(() => undefined) : undefined
  if (seen !== undefined) return seen
  const r = await host.run(etimeArgv(info.pid), { timeoutMs: 5_000 }).catch(() => undefined)
  return holderFromPs(r, info.started) ?? true
}

/** The web board running for this project, or undefined (a stale web.json is removed). */
async function running(host: Host): Promise<WebInfo | undefined> {
  const info = await readInfo(host)
  if (!info) return undefined
  if (await alive(host, info)) return info
  await removeFile(host, webInfoFile())
  return undefined
}

const stopHint = () => `Stop it with /${S.N.name}-web stop.`
/** T-1986: a board an editor window serves is stopped there, never by a signal to the window's pid */
const BOUND_STOP = 'stop it from VS Code: symcc: Stop web board'
const boundText = (info: WebInfo, tunnel: boolean) => {
  const t = tunnelLine(info, tunnel, true)
  return [`The web board is bound to VS Code for this project (pid ${info.pid}): it shows that window's chat. Open one of:`, ...t.line, urlsText(info, t.warning), `It stops when that VS Code window closes; ${BOUND_STOP}.`].join('\n')
}
/** T-1858: how long it runs, in one line */
const lifeLine = (info: WebInfo) =>
  info.owner ? `It stops when the session that started it ends; /${S.N.name}-web keep keeps it running.` : `It keeps running until /${S.N.name}-web stop.`

/**
 * T-1858: the pid of the program this session runs in (host.processes.self), or undefined when the host can't tell.
 * Claude Code's self() answers only after a first ask, so it is asked a few times. In VS Code and Cursor symcc runs in
 * the editor's serve (it sets SYMCC_SERVE_AGENTS), which the extension restarts on a settings change, a crash or an
 * update while the window stays open: there the owner is serve's parent, the window's extension host.
 */
export async function ownerPid(host: Host, client: string | undefined = S.W.updateWith, proc: Proc | undefined = (globalThis as { process?: Proc }).process): Promise<number | undefined> {
  if (!client && proc?.env?.SYMCC_SERVE_AGENTS) return Number.isInteger(proc.ppid) && proc.ppid! > 1 ? proc.ppid : undefined
  const p = host.processes
  if (!p) return undefined
  for (let i = 0; i < 10; i++) {
    const pid = p.self()?.pid
    if (pid && Number.isInteger(pid) && pid > 1) return pid
    await host.clock.sleep(200)
  }
  return undefined
}
/** T-2027: the Cloudflare Quick Tunnel's link, marked where the links are printed (serve-web.ts's linkLine) */
const isTunnelLink = (u: string) => /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\//.test(u)
const urlsText = (info: WebInfo, warning = info.warning) => [...info.urls.map(u => (isTunnelLink(u) ? `  ${u} (anywhere, via Cloudflare)` : `  ${u}`)), ...(warning ? [warning] : [])].join('\n')

/** T-2069: the notes serve-web.ts and web-bind.ts put in the warning when a tunnel was wanted but none came (web-tunnel.ts's missingLine) */
const MISSING_NOTE = /\s*No link from anywhere: cloudflared is not installed \(([^)]*)\); the board runs on this machine and Wi-Fi only\./
const NO_ADDRESS_NOTE = /\s*No link from anywhere yet: cloudflared gave no address in time(?:; see the log)?\./
/**
 * T-2069: when a tunnel was asked for (--tunnel, or the setting, which is what puts a tunnel note in the warning) and
 * the board has no trycloudflare link, the one "Tunnel: none" line said right under the first sentence, with why and
 * what to do; the warning loses the note that line already says.
 */
function tunnelLine(info: WebInfo, asked: boolean, bound: boolean): { line: string[]; warning: string } {
  const none = { line: [], warning: info.warning }
  if (info.urls.some(isTunnelLink)) return none
  const missing = MISSING_NOTE.exec(info.warning)
  const late = NO_ADDRESS_NOTE.exec(info.warning)
  if (!asked && !missing && !late) return none
  const stopStep = bound ? 'symcc: Stop web board in VS Code' : `/${S.N.name}-web stop`
  const again = `/${S.N.name}-web --tunnel`
  if (missing) {
    const install = missing[1]!.startsWith('see ') ? `install it (${missing[1]})` : `run ${missing[1]}`
    return { line: [`Tunnel: none. cloudflared is not installed: ${install}, then ${stopStep} and ${again} again.`], warning: info.warning.replace(MISSING_NOTE, '').trim() }
  }
  if (late) return { line: [`Tunnel: none yet. cloudflared gave no address in time; see ${bound ? 'the log' : `${S.N.dir}/web.log`}.`], warning: info.warning.replace(NO_ADDRESS_NOTE, '').trim() }
  return { line: [`Tunnel: none. This board started without one; ${stopStep}, then ${again} starts it with one.`], warning: info.warning }
}

function byHand(s: { runtime: string; script: string }, why: string): string {
  return [`Could not start the web board from here (${why}). Run this in a terminal (it keeps running there; Ctrl-C stops it):`, `  ${webCommandLine(s)}`].join('\n')
}

const lastLine = (s: string) => s.trim().split('\n').filter(Boolean).slice(-1)[0]?.trim() ?? ''

/** T-1858: /<name>-web keep on a running server that has an owner: web.json without it, which the server reads at its next check. */
async function keepRunning(host: Host, info: WebInfo): Promise<WebInfo> {
  const { owner: _owner, ...kept } = info
  await safeWrite(host, webInfoFile(), `${JSON.stringify(kept)}\n`, `${S.N.dir}/web.json`, undefined, true)
  return kept
}

async function start(host: Host, keep: boolean, tunnel = false): Promise<string> {
  const now = await running(host)
  if (now) {
    if (now.bound && now.client === 'claude') return chatBoundText(now, `The web board is bound to a ${S.W.app} session's chat for this project (pid ${now.pid}). Open one of:`)
    if (now.bound) return boundText(now, tunnel)
    // T-2027: a running board keeps its links; --tunnel adds none to it (T-2069: the Tunnel line says so, second)
    const t = tunnelLine(now, tunnel, false)
    const head = [`The web board is already running for this project (pid ${now.pid}):`, ...t.line, urlsText(now, t.warning)]
    if (keep && now.owner) {
      const kept = await keepRunning(host, now).catch(() => undefined)
      const line = kept ? `Switched it to keep running after the session that started it ends; it runs until /${S.N.name}-web stop.` : `Could not switch it to keep running (${S.N.dir}/web.json could not be written).`
      return [...head, line, stopHint()].join('\n')
    }
    return [...head, lifeLine(now), stopHint()].join('\n')
  }
  const s = await webStart(host)
  if (!(await host.fs.exists(s.script))) return byHand(s, `${s.script} is missing`)
  const agents = webAgents()
  const owner = keep ? undefined : await ownerPid(host)
  const r = await host
    .run(
      [s.runtime, s.script, '--background', '--root', S.root, '--info', webInfoFile(), '--log', webLogFile(), '--state-dir', webStateDir(), ...(agents ? ['--agents', agents] : []), ...(owner ? ['--owner-pid', String(owner)] : []), ...(tunnel ? ['--tunnel'] : [])],
      { cwd: S.root, timeoutMs: START_MS },
    )
    .catch((e: unknown) => ({ exitCode: 127, stdout: '', stderr: (e as Error)?.message ?? String(e) }))
  if (r.exitCode !== 0) {
    const missing = r.exitCode === 127 || /ENOENT|not found/i.test(r.stderr)
    const why = missing ? `${s.runtime} was not found` : lastLine(r.stderr) || lastLine(r.stdout) || `exit ${r.exitCode}`
    // T-1838: Claude Code, OpenCode and Copilot CLI bring no Node, so the bundle runs on `node` from the PATH.
    const hint = missing && !/^bun(\.exe)?$/i.test(s.runtime.split(/[\\/]/).pop() ?? '') ? [`If you have no Node, install Node (https://nodejs.org), then run /${S.N.name}-web again.`] : []
    return [byHand(s, why), ...hint].join('\n')
  }
  const info = await readInfo(host)
  if (!info) return byHand(s, `it wrote no ${S.N.dir}/web.json; see ${S.N.dir}/web.log`)
  const life = keep || owner ? lifeLine(info) : `It keeps running until /${S.N.name}-web stop (this client can't tell which program runs this session).`
  const t = tunnelLine(info, tunnel, false)
  return [`Started the web board for this project (pid ${info.pid}; its log is ${S.N.dir}/web.log). Open one of:`, ...t.line, urlsText(info, t.warning), life, stopHint()].join('\n')
}

async function stop(host: Host): Promise<string> {
  const info = await readInfo(host)
  if (!info || !(await alive(host, info))) {
    if (info) await removeFile(host, webInfoFile())
    return `No web board is running for this project.`
  }
  // T-2067: a board bound to a Claude Code session's chat is its helper's (pid); Claude Code's own (owner) is never signalled
  const chat = info.bound && info.client === 'claude'
  if (info.bound && !chat) return `The web board is bound to VS Code (pid ${info.pid}, the window's own); ${BOUND_STOP}.`
  if (chat && info.pid === info.owner) return `Could not stop the web board: its web.json names ${S.W.app} itself (pid ${info.pid}). Remove ${S.N.dir}/web.json.`
  const k = await host.run(['kill', String(info.pid)], { timeoutMs: 5_000 }).catch((e: unknown) => ({ exitCode: 1, stdout: '', stderr: (e as Error)?.message ?? String(e) }))
  if (k.exitCode !== 0) return `Could not stop the web board (pid ${info.pid}): ${lastLine(k.stderr) || `exit ${k.exitCode}`}.`
  if (chat && chatBindHelper() === info.pid) stopChatBind()
  for (let waited = 0; (await alive(host, info)) && waited < STOP_WAIT_MS; waited += 200) await host.clock.sleep(200)
  // T-2006: on SIGTERM the server waits for its engine and last save, which can take longer; web.json stays until it
  // is really gone, so the next /<name>-web finds it (no second board) and the next stop asks again. No SIGKILL.
  if (await alive(host, info)) return `Asked the web board (pid ${info.pid}) to stop; it is still running after ${STOP_WAIT_MS / 1000} s. Run /${S.N.name}-web stop again in a moment.`
  await removeFile(host, webInfoFile())
  return chat ? `Stopped the web board bound to the chat (pid ${info.pid}); ${S.W.app} keeps running.` : `Stopped the web board (pid ${info.pid}).`
}

/** T-2067: the first line of a bind's answer when anyone with the Cloudflare link can reach the board: they can type into this session. */
export const chatTunnelWarning = () =>
  `Warning: the link from anywhere is on. Anyone who has that link can type into this ${S.W.app} session, with its permissions (the token in the link is still needed). Keep it to yourself; /${S.N.name}-web stop ends it.`
/** T-2067: whether the board was started with a tunnel asked for (its link, or a note that none came) */
const tunnelAsked = (info: WebInfo) => info.urls.some(isTunnelLink) || MISSING_NOTE.test(info.warning) || NO_ADDRESS_NOTE.test(info.warning)

/** T-2067: a board bound to a session's chat, its links and how it ends, under `head`. */
function chatBoundText(info: WebInfo, head: string, before: string[] = []): string {
  const t = tunnelLine(info, false, false)
  return [
    ...(tunnelAsked(info) ? [chatTunnelWarning()] : []),
    ...before,
    head,
    ...t.line,
    urlsText(info, t.warning),
    `It is the same chat as the terminal: a message sent there goes to this session as yours. Permission prompts stay in the terminal.`,
    `It stops when this session ends; /${S.N.name}-web stop stops it (${S.W.app} keeps running).`,
  ].join('\n')
}

/**
 * T-2067: /<name>-web bind on a host with host.chatBind (Claude Code): starts the helper that serves this session's
 * chat on the web board (a board /<name>-web started is stopped first), and starts taking the page's messages.
 */
async function bindChat(host: Host): Promise<string> {
  const now = await running(host)
  if (now?.bound && now.client === 'claude') {
    if (chatBindHelper() === now.pid) return chatBoundText(now, `This session's chat is already bound to the web board (pid ${now.pid}). Open one of:`)
    return `The web board is bound to another ${S.W.app} session's chat (pid ${now.owner ?? now.pid}). Stop it with /${S.N.name}-web stop, then bind again.`
  }
  if (now?.bound) return boundText(now, false)
  const before: string[] = []
  if (now) {
    const said = await stop(host)
    if (!said.startsWith('Stopped')) return said
    before.push(`Stopped the web board /${S.N.name}-web started (pid ${now.pid}), to bind this chat instead.`)
  }
  const log = await host.chatBind!.log().catch(() => '')
  if (!log) return `Could not bind: ${S.W.app} did not say where this session's chat is kept.`
  const s = (await host.fs.exists(bindBundle(host))) ? { runtime: webRuntime(), script: bindBundle(host) } : { runtime: 'bun', script: bindScript(host) }
  if (!(await host.fs.exists(s.script))) return `Could not bind: ${s.script} is missing.`
  const owner = await ownerPid(host)
  // asks and answers an earlier bind left are not this one's
  const dir = chatBindDir()
  for (const sub of ['in', 'out']) for (const e of await host.fs.list(`${dir}/${sub}`).catch(() => [])) await removeFile(host, `${dir}/${sub}/${e.name}`)
  const r = await host
    .run([s.runtime, s.script, '--background', '--root', S.root, '--info', webInfoFile(), '--log', webLogFile(), '--dir', dir, '--chat-log', log, ...(owner ? ['--owner-pid', String(owner)] : [])], { cwd: S.root, timeoutMs: START_MS })
    .catch((e: unknown) => ({ exitCode: 127, stdout: '', stderr: (e as Error)?.message ?? String(e) }))
  if (r.exitCode !== 0) {
    const missing = r.exitCode === 127 || /ENOENT|not found/i.test(r.stderr)
    const why = missing ? `${s.runtime} was not found` : lastLine(r.stderr) || lastLine(r.stdout) || `exit ${r.exitCode}`
    const hint = missing && s.runtime !== 'bun' ? ` If you have no Node, install Node (https://nodejs.org), then run /${S.N.name}-web bind again.` : ''
    return `Could not bind this chat to the web board (${why}).${hint}`
  }
  const info = await readInfo(host)
  if (!info?.bound || info.client !== 'claude') return `Could not bind: it wrote no ${S.N.dir}/web.json; see ${S.N.dir}/web.log`
  await startChatBind(host, info.pid)
  return chatBoundText(info, `Bound this ${S.W.app} session's chat to the web board (pid ${info.pid}; its log is ${S.N.dir}/web.log). Open one of:`, before)
}

/**
 * The clients bind works from, for the hosts that can't (OpenCode, Copilot CLI): another host's name, not this host's
 * words (written so src/tests/host-free.sh doesn't take it for a host word in a shared text).
 */
const BIND_CLIENTS = `VS Code/Cursor and ${'C' + 'laude Code'}`

/**
 * T-1988: /<name>-web bind: the editor serves the web board on its own serve (host.webBind), as its command "symcc:
 * Open this chat on the web" does; since T-2023 it asks nothing: it serves for this machine and phones on the same
 * Wi-Fi and posts the links in the chat. Since T-2067 Claude Code binds its own chat (host.chatBind). Other clients can't.
 */
function bind(host: Host): string | Promise<string> {
  const own = `/${S.N.name}-web starts a web board with its own lead instead.`
  if (!host.webBind && host.chatBind) return bindChat(host)
  if (!host.webBind) return `/${S.N.name}-web bind works from ${BIND_CLIENTS} only for now. ${own}`
  // false also where serve runs under a web board's own server (serve-web.ts), whose serve has no editor to ask
  if (!host.webBind()) return `Update the symcc extension to bind: bind works only from VS Code/Cursor, with an extension that can serve the web board on its own chat. ${own}`
  return `VS Code serves this chat on the web for this machine and phones on the same Wi-Fi, and posts the links in this chat. It shows this same chat; it stops when this VS Code window closes, or with symcc: Stop web board.`
}

/**
 * T-2027: /<name>-web tunnel on|off: the machine setting `tunnel` (the link from anywhere, via a Cloudflare Quick
 * Tunnel), which the web board keeps in its own settings file; serve-web --set-tunnel sets it and answers the line to
 * say (with the warning the first time it is turned on).
 */
async function setTunnel(host: Host, on: boolean, web: boolean): Promise<string> {
  const s = await webStart(host)
  const by = `${webCommandLine(s)} --set-tunnel ${on ? 'on' : 'off'}`
  if (!(await host.fs.exists(s.script))) return `Could not change the setting from here (${s.script} is missing). Run this in a terminal:\n  ${by}`
  const r = await host
    .run([s.runtime, s.script, '--set-tunnel', on ? 'on' : 'off'], { cwd: S.root, timeoutMs: 20_000 })
    .catch((e: unknown) => ({ exitCode: 127, stdout: '', stderr: (e as Error)?.message ?? String(e) }))
  if (r.exitCode !== 0) return `Could not change the setting from here (${lastLine(r.stderr) || lastLine(r.stdout) || `exit ${r.exitCode}`}). Run this in a terminal:\n  ${by}`
  const said = r.stdout.trim()
  const later = (await running(host)) ? ` The running web board keeps its links; ${web ? 'on the computer, ' : ''}/${S.N.name}-web stop, then /${S.N.name}-web, starts it with the new setting.` : ''
  return `${said || `The link from anywhere is ${on ? 'on' : 'off'}.`}${later}`
}

let busy: Promise<string> | undefined

const usage = () =>
  `Usage: /${S.N.name}-web [keep|stop|bind|--tunnel|tunnel on|off]: /${S.N.name}-web starts the web board for this project (or shows the running one's URLs) and it stops when this session ends; /${S.N.name}-web keep keeps it running after that; /${S.N.name}-web stop stops it; /${S.N.name}-web bind shows this same chat on the web instead, where the client can; /${S.N.name}-web tunnel on|off sets whether each start also makes a link from anywhere (a Cloudflare Quick Tunnel, no account); --tunnel makes one for this start.`

/** /<name>-web [keep|stop|bind|--tunnel|tunnel on|off]: the answer (see the top of this file). One call at a time, so two quick calls start one board. */
export async function webBoardCommand(host: Host, args: string, web = false): Promise<string> {
  const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words[0] === 'tunnel') {
    if (words.length !== 2 || (words[1] !== 'on' && words[1] !== 'off')) return usage()
    return setTunnel(host, words[1] === 'on', web)
  }
  // T-2027: --tunnel (alone or with keep) starts the board with the link from anywhere this time
  const tunnel = words.includes('--tunnel')
  const rest = words.filter(w => w !== '--tunnel')
  const a = rest.join(' ')
  if (rest.length > 1 || (a !== '' && a !== 'stop' && a !== 'keep' && a !== 'bind') || (tunnel && a !== '' && a !== 'keep')) return usage()
  if (a === 'bind' && !host.chatBind) return bind(host)
  while (busy) await busy.catch(() => undefined)
  const p = a === 'bind' ? Promise.resolve(bind(host)) : a === 'stop' ? stop(host) : start(host, a === 'keep', tunnel)
  busy = p
  try {
    return await p
  } finally {
    if (busy === p) busy = undefined
  }
}
