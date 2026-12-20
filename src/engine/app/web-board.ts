// /<name>-web (T-1829): the web board (src/hosts/web/serve-web.ts) for this project, in one command. It starts the
// server as a process of its own (serve-web --background, through the host's process runner; T-1836: the Node build
// editor/serve-web.mjs, with the runtime symcc runs in, or bun with the source when it is missing) and answers with the
// URLs it printed; the server keeps its pid, port and URLs in <data dir>/web.json, so a second call (or a new
// session) finds it and answers the same URLs. A file whose process is gone is ignored and replaced.
// `/<name>-web stop` stops it. Where the server cannot be started from here, the answer is the one-line command.
// T-1843: the web board is a host of its own. It keeps its machine settings on this machine (serve-web.ts); when they
// name no agents it runs the starting client's (webAgents), and its chat is kept in <data dir>/web/.

import { etimeArgv, holderFromPs, type Host } from '../host'
import { S } from './state'
import { path, removeFile } from './store'

/** What a running web board keeps in web.json (serve-web.ts writes it: its WebInfo). */
export type WebInfo = { pid: number; started: number; port: number; root: string; urls: string[]; warning: string }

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

type Proc = { execPath?: string; env?: Record<string, string | undefined> }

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
  return { pid: i.pid!, started: i.started, port: i.port, root: String(i.root ?? ''), urls: i.urls.map(String), warning: typeof i.warning === 'string' ? i.warning : '' }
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
const urlsText = (info: WebInfo) => [...info.urls.map(u => `  ${u}`), ...(info.warning ? [info.warning] : [])].join('\n')

function byHand(s: { runtime: string; script: string }, why: string): string {
  return [`Could not start the web board from here (${why}). Run this in a terminal (it keeps running there; Ctrl-C stops it):`, `  ${webCommandLine(s)}`].join('\n')
}

const lastLine = (s: string) => s.trim().split('\n').filter(Boolean).slice(-1)[0]?.trim() ?? ''

async function start(host: Host): Promise<string> {
  const now = await running(host)
  if (now) return [`The web board is already running for this project (pid ${now.pid}):`, urlsText(now), stopHint()].join('\n')
  const s = await webStart(host)
  if (!(await host.fs.exists(s.script))) return byHand(s, `${s.script} is missing`)
  const agents = webAgents()
  const r = await host
    .run([s.runtime, s.script, '--background', '--root', S.root, '--info', webInfoFile(), '--log', webLogFile(), '--state-dir', webStateDir(), ...(agents ? ['--agents', agents] : [])], { cwd: S.root, timeoutMs: START_MS })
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
  return [`Started the web board for this project (pid ${info.pid}; its log is ${S.N.dir}/web.log). Open one of:`, urlsText(info), stopHint()].join('\n')
}

async function stop(host: Host): Promise<string> {
  const info = await readInfo(host)
  if (!info || !(await alive(host, info))) {
    if (info) await removeFile(host, webInfoFile())
    return `No web board is running for this project.`
  }
  const k = await host.run(['kill', String(info.pid)], { timeoutMs: 5_000 }).catch((e: unknown) => ({ exitCode: 1, stdout: '', stderr: (e as Error)?.message ?? String(e) }))
  if (k.exitCode !== 0) return `Could not stop the web board (pid ${info.pid}): ${lastLine(k.stderr) || `exit ${k.exitCode}`}.`
  for (let waited = 0; (await alive(host, info)) && waited < STOP_WAIT_MS; waited += 200) await host.clock.sleep(200)
  await removeFile(host, webInfoFile())
  return `Stopped the web board (pid ${info.pid}).`
}

let busy: Promise<string> | undefined

/** /<name>-web [stop]: the answer (see the top of this file). One call at a time, so two quick calls start one board. */
export async function webBoardCommand(host: Host, args: string): Promise<string> {
  const a = args.trim().toLowerCase()
  if (a !== '' && a !== 'stop') return `Usage: /${S.N.name}-web starts the web board for this project (or shows the running one's URLs); /${S.N.name}-web stop stops it.`
  while (busy) await busy.catch(() => undefined)
  const p = a === 'stop' ? stop(host) : start(host)
  busy = p
  try {
    return await p
  } finally {
    if (busy === p) busy = undefined
  }
}
