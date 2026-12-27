// Claude Code's side of the Host (src/engine/host.ts): claudeHost makes a Host from one hook's `$`, mapping symcc's words
// to Claude Code's: `run` is $.process.run, `env` is $.env.get, symcc's workers, scouts and checkers are background
// subagents of the agent types claude/registration.ts registers ("<name>:worker", "<name>:worker-web", ...,
// "<name>:scout"), listed by $.agent.list() and told to stop with $.session.send. The lead is the main chat, sent a
// prompt with $.prompt.submit, and its usage is read from Claude Code's session logs (claude/lead-usage.ts);
// `ui.refresh` is $.ui.invalidate('ui.render'), `ui.panel` carries the board panel's values, which only Claude Code's
// `$` holds (claude/panel.ts), `words` gives symcc's tools their "mcp__<name>__<tool>" names, and `features` are all on.
import type { EngineInterface } from 'claude-code'
import { type Host, type HostAgentStart, type HostProcess, type HostProcesses, type HostWords, ALL_FEATURES, etimeArgv, holderFromPs, manifestVersion, startFromEtime, windowsToolMapper, withWindowsTools, S } from '../../engine/engine'
import { claudeNames, workerTypeFor } from './agent-types'
import { hostAgent, isNotReady, scoutNotReady } from './agents'
import { leadUsage, sessionName, type LogCache } from './lead-usage'
import { sessionLogPath, webSaid } from '../web/lead-chat'

/** T-1546: one log cache for the whole plugin (claudeHost builds a new host on every hook event). */
const LOG_CACHE: LogCache = new Map()
import { panelValues } from './panel'
import { useTaskStop } from './background'

/** The Host register.tsx hands the logic (the board panel's values are its ui.panel). */
export type ClaudeHost = Host

/** The Claude Code agent type an agent of this kind is started as: a worker's fits its role's tool words (web: "<name>:worker-web", which has WebSearch and WebFetch) and a prose-only one gets "-prose" (T-900); a scout is "<name>:scout" and a checker "<name>:checker" (T-905: no scouts tool). */
export function agentTypeFor(a: Pick<HostAgentStart, 'kind' | 'tools' | 'prose'>, name: string = S.N.name): string {
  if (a.kind === 'worker') return workerTypeFor({ tools: a.tools ? [...a.tools] : undefined, ...(a.prose ? { code: false as const } : {}) }, name)
  return a.kind === 'checker' ? claudeNames(name).checker : claudeNames(name).scout
}

/**
 * Claude Code's words: symcc's tools are MCP tools, "mcp__<name>__<tool>"; a role's `tools: web` gives a worker WebSearch and WebFetch (claude/agent-types.ts); a
 * worker's file tools are Read, Edit and Write; plan mode is turned on with Shift+Tab; its question dialog is
 * AskUserQuestion; the chat is Claude, the program Claude Code, and ctrl+x tab goes back to the board panel.
 */
export const CLAUDE_WORDS: Required<HostWords> = {
  tool: (name, tool) => claudeNames(name).tool(tool),
  fileTools: 'Read, Edit and Write',
  planMode: "Claude Code's own planning mode, Shift+Tab",
  askPopup: 'AskUserQuestion',
  assistant: 'Claude',
  app: 'Claude Code',
  backToBoard: 'ctrl+x tab',
  updateSteps: 'claude plugin marketplace update symcc, then claude plugin update symcc@symcc, then /reload-plugins',
  updateWith: 'claude',
  updateDone: 'Close and reopen Claude Code (in VS Code: reload the window)',
}

/** An error from a start, marked when it only means the agent type isn't there yet (see notReadyYet in host.ts). */
function startError(a: HostAgentStart, err: unknown): unknown {
  const msg = (err as Error)?.message ?? String(err)
  const notReady = a.kind === 'worker' ? isNotReady(msg, S.N.name) : scoutNotReady(msg, S.N.name)
  const e = err instanceof Error ? err : new Error(msg)
  return notReady ? Object.assign(e, { notReady: true }) : e
}

/**
 * T-1264: with agent teams on, every named agent becomes a teammate (reports not muted, finished agents stay "idle").
 * Runs `start` with the variable set to "0", then puts the old value back, also when `start` throws.
 */
async function withTeamsOff<T>($: EngineInterface, start: () => Promise<T>): Promise<T> {
  const old = await $.env.get('CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS')
  if (old === undefined || /^(|0|false)$/i.test(old.trim())) return start()
  const off = await $.env.set('CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', '0')
  if ('deny' in off && off.deny) return start() // managed settings hold the variable: start anyway
  try {
    return await start()
  } finally {
    await $.env.set('CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', old)
  }
}

/** host.agents for Claude Code, over the hook's own `$`. */
export function claudeAgents($: EngineInterface): Host['agents'] {
  return {
    async spawn(a) {
      const input = { prompt: a.prompt, name: a.name, description: a.description, subagentType: agentTypeFor(a), ...(a.cwd !== undefined ? { cwd: a.cwd } : {}), ...(a.model ? { model: a.model } : {}) }
      let spawned: Awaited<ReturnType<EngineInterface['agent']['spawn']>>
      try {
        spawned = await withTeamsOff($, () => $.agent.spawn(input))
      } catch (err) {
        throw startError(a, err)
      }
      if ('deny' in spawned && spawned.deny) throw startError(a, new Error(spawned.deny))
      return 'agentId' in spawned && spawned.agentId ? { agentId: spawned.agentId } : {}
    },
    // T-831: starts the hidden starter agent (see app/starts.ts); it is never listed, so it never shows as an agent
    async startTrigger() {
      const spawned = await withTeamsOff($, () => $.agent.spawn({ prompt: 'Reply OK', name: `${S.N.name}-starter`, description: `${S.N.name} start trigger`, subagentType: claudeNames(S.N.name).starter }))
      if ('deny' in spawned && spawned.deny) throw new Error(spawned.deny)
      if (!('agentId' in spawned) || !spawned.agentId) return {}
      // T-857: stop the starter at once so its hand-back never reaches the lead's chat (no "Prompt dropped by a hook" line);
      // its turn.complete still fires. A failed stop changes nothing: the T-837 drop in register.tsx catches a late hand-back.
      try {
        await $.tool.call({ tool: 'TaskStop', task_id: spawned.agentId })
      } catch {}
      return { agentId: spawned.agentId }
    },
    // Every worker type (worker, worker-web, ...) is listed as a 'worker', the scout type as a 'scout' (see HostAgent).
    list: async () => (await $.agent.list()).filter(a => a.type !== claudeNames(S.N.name).starter).map(a => hostAgent(a, S.N.name)),
    send: (agentId, text) => $.session.send({ to: { agentId }, text }),
    // T-1432: the message tells it to stop; TaskStop ends it, so it can't take the message for a prompt injection and go on
    stop: async (agentId, text) => {
      try {
        await $.session.send({ to: { agentId }, text })
      } finally {
        try {
          await $.tool.call({ tool: 'TaskStop', task_id: agentId })
        } catch {}
      }
    },
    // T-656: a message to a subagent that has handed back resumes it with its whole context; its answer comes as another turn.complete
    followUp: (agentId, text) => $.session.send({ to: { agentId }, text }),
  }
}

/** How long one ps question may take before the answer is "can't tell" (the board lock waits on it). */
export const PS_TIME_LIMIT_MS = 2_000

/**
 * The shell line that names the process symcc's commands are started from, which is Claude Code itself (the plugin
 * has no pid of its own to read): its pid ($PPID of the shell $.process.run starts), how long it has run, and its
 * command line, one per line.
 */
export const SELF_SCRIPT = 'p=$PPID; echo "$p"; ps -o etime= -p "$p"; ps -o args= -p "$p"'

/** Whether ps's command line `args` is Claude Code: the `claude` program, or a script run by node/bun whose path names claude. */
export function looksLikeClaude(args: string): boolean {
  const [first = '', second = ''] = args.trim().split(/\s+/)
  const base = (w: string) => w.split('/').pop() ?? ''
  if (base(first) === 'claude') return true
  return /^(node|bun)$/.test(base(first)) && /claude/.test(second)
}

/** This plugin's holder process from SELF_SCRIPT's output, or undefined when it isn't a Claude Code process ps could time. */
export function selfFromScript(r: { exitCode: number; stdout: string } | undefined, nowMs: number = Date.now()): HostProcess | undefined {
  if (!r || r.exitCode !== 0) return undefined
  const [pidLine = '', etime = '', args = ''] = r.stdout.split('\n')
  const pid = Number(pidLine.trim())
  if (!Number.isInteger(pid) || pid <= 1 || !looksLikeClaude(args)) return undefined
  const started = startFromEtime(etime, nowMs)
  return started === undefined ? undefined : { pid, started }
}

/** The holder this plugin names (asked once per load: the Claude Code process does not change): undefined = not asked yet, null = can't tell. */
let selfKnown: HostProcess | null | undefined
let selfAsking = false
let selfFailed = 0
/** Forgets what self() found (for tests). */
export function resetClaudeSelf() {
  selfKnown = undefined
  selfAsking = false
  selfFailed = 0
}

/** Never rejects: undefined on any error, or when it takes longer than PS_TIME_LIMIT_MS. */
async function ps($: EngineInterface, argv: readonly string[]): Promise<{ exitCode: number; stdout: string } | undefined> {
  try {
    // cwd "/": the session's working folder may be a removed worktree (T-778), and ps needs no folder of its own
    return await $.process.run(argv, { cwd: '/', timeoutMs: PS_TIME_LIMIT_MS })
  } catch {
    return undefined
  }
}

/**
 * host.processes for Claude Code (T-662), the same check the Node host makes (src/engine/host.ts holderFromPs).
 * self(): the Claude Code process (the parent of the shell $.process.run starts, kept only when ps names it as
 * claude), with its start time from ps (T-669). self() can't wait, so its first call only starts the question and
 * names no holder (that lock keeps the 30 s rule); later calls give the answer. alive(p): `ps -o etime= -p <pid>`,
 * at most PS_TIME_LIMIT_MS; any error is "can't tell". Never throws. On Windows ps is missing: "can't tell".
 */
export function claudeProcesses($: EngineInterface): HostProcesses {
  return {
    self() {
      if (selfKnown === undefined && !selfAsking) {
        selfAsking = true
        void ps($, ['sh', '-c', SELF_SCRIPT]).then(r => {
          // the call failed (e.g. its hook ended first): ask again next time, a few times at most
          if (r || ++selfFailed >= 3) selfKnown = selfFromScript(r) ?? null
          selfAsking = false
        })
      }
      return selfKnown ?? undefined
    },
    async alive({ pid, started }) {
      if (!Number.isInteger(pid) || pid <= 1 || typeof started !== 'number' || !Number.isFinite(started)) return undefined
      return holderFromPs(await ps($, etimeArgv(pid)), started)
    },
  }
}

/**
 * The environment variables symcc reads (claude/lead-usage.ts, app/symcc.ts, app/dam.ts, app/ask.ts, app/tools.ts).
 * Claude Code's loader wants each name `$.env.get` reads written out, so the modules' reads can be listed: one more
 * name means one more line here. src/tests/env-names.sh fails when a host.env / $.env read in hooks/, src/engine/ or src/hosts/ (claude, opencode, copilot) names one not listed.
 */
function envGet($: EngineInterface, name: string): Promise<string | undefined> {
  if (name === 'HOME') return $.env.get('HOME')
  if (name === 'USERPROFILE') return $.env.get('USERPROFILE')
  if (name === 'CLAUDE_CONFIG_DIR') return $.env.get('CLAUDE_CONFIG_DIR')
  // T-922: DAM_ENV (core/dam.ts), set when the session runs under DAM
  if (name === 'PLATFORM_HARNESS') return $.env.get('PLATFORM_HARNESS')
  // T-929: DAM_EXE_ENV (core/dam.ts), DAM's chat program in a DAM Slack session
  if (name === 'CLAUDE_CODE_EXECUTABLE') return $.env.get('CLAUDE_CODE_EXECUTABLE')
  // app/ask.ts: the temp folder (macOS /var/folders/...) where scratch git is allowed
  if (name === 'TMPDIR') return $.env.get('TMPDIR')
  // app/tools.ts: tells Windows apart when uname says nothing
  if (name === 'OS') return $.env.get('OS')
  // the PATH Git's usr\bin goes in front of on Windows (withWindowsTools)
  if (name === 'PATH') return $.env.get('PATH')
  // T-1521: app/container-agents.ts: the login an agent in a container gets (by name), and a proxy's certificate file
  if (name === 'CLAUDE_CODE_OAUTH_TOKEN') return $.env.get('CLAUDE_CODE_OAUTH_TOKEN')
  if (name === 'ANTHROPIC_API_KEY') return $.env.get('ANTHROPIC_API_KEY')
  if (name === 'NODE_EXTRA_CA_CERTS') return $.env.get('NODE_EXTRA_CA_CERTS')
  return Promise.resolve(undefined)
}

/**
 * The hook's `$` as a Host: each member makes the same call on the same `$` (so a hook's waits still count against its
 * own time), under symcc's names, plus `agents`, `lead`, `words` and `ui.panel`, the board panel's values (app/state.ts). Cheap and holds
 * nothing, so each hook makes its own. Written out member by member: Claude Code's loader only lets `$` be used as
 * `$.noun.event(...)` or handed to the plugin's own functions, so `$` can't be wrapped as a whole (and some calls want
 * their first argument written out: see envGet).
 */
/** T-1303: the longest $.process.run lets a command run (its docs: "ten minutes at most"); a longer limit goes through $.process.spawn. */
export const PROCESS_RUN_MAX_MS = 600_000
const OUTPUT_MAX = 4_194_304
const PID_MARK = '__symcc_pid__'

/** The shell script that stops a command and everything it started: its group when it leads one, then every level of children, then itself. */
export const killTreeScript = (pid: string): string =>
  `kill -KILL -- -${pid} 2>/dev/null; k() { for c in $(pgrep -P "$1" 2>/dev/null); do k "$c"; done; kill -KILL "$1" 2>/dev/null; }; k ${pid}`

/**
 * Runs a command for longer than $.process.run allows: $.process.spawn, its output collected (the first 4 MiB of each
 * stream, like run) and the child killed (the loop left) when `init.timeoutMs` passes. Past it, it throws "still
 * running after <ms>ms", the same words run uses, so the test-timeout check knows it.
 */
export async function runLong($: EngineInterface, argv: readonly string[], init: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }, map?: ReturnType<typeof windowsToolMapper>): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const limit = init.timeoutMs ?? 0
  // The child tells its pid first (a marker line on stderr, then exec), so a command that hangs and prints nothing can
  // still be killed at the deadline: return() waits behind the pending next() and would never run.
  const sh = async (args: readonly string[], env: Record<string, string> | undefined) => {
    const m = map ? await map(args, env ? { env } : undefined) : undefined // on Windows: Git's sh.exe, Git's usr\bin on PATH
    return { argv: m?.argv ?? args, env: (m?.init?.env as Record<string, string> | undefined) ?? env }
  }
  const start = await sh(['/bin/sh', '-c', `echo "${PID_MARK}$$" >&2; exec "$@"`, 'sh', ...argv], init.env)
  const it = $.process.spawn({ argv: [...start.argv], ...(init.cwd ? { cwd: init.cwd } : {}), ...(start.env ? { env: start.env } : {}) })
  let stdout = ''
  let stderr = ''
  let pid: string | undefined
  let seenErr = false
  let timer: { cancel: () => void } | undefined
  const late = new Promise<'late'>(res => { timer = $.clock.after(limit, () => res('late')) })
  try {
    for (;;) {
      const next = await Promise.race([it.next(), late])
      if (next === 'late') {
        if (pid) {
          const kill = await sh(['/bin/sh', '-c', killTreeScript(pid)], undefined).catch(() => undefined)
          if (kill) void $.process.run([...kill.argv], { timeoutMs: 30_000, ...(kill.env ? { env: kill.env } : {}) }).catch(() => undefined)
        }
        void Promise.resolve(it.return(undefined as never)).catch(() => undefined) // not awaited: it waits behind the pending next()
        throw new Error(`$.process.spawn(${argv[0]}) aborted: still running after ${limit}ms`)
      }
      if (next.done) return { exitCode: next.value.code ?? 1, stdout, stderr }
      let text = next.value.text
      if (next.value.stream === 'stderr' && !seenErr) {
        seenErr = true
        const m = new RegExp(`^${PID_MARK}(\\d+)\\n`).exec(text)
        if (m) {
          pid = m[1]
          text = text.slice(m[0].length)
        }
      }
      if (next.value.stream === 'stdout') stdout = (stdout + text).slice(0, OUTPUT_MAX)
      else stderr = (stderr + text).slice(0, OUTPUT_MAX)
    }
  } finally {
    timer?.cancel()
  }
}

export function claudeHost($: EngineInterface): ClaudeHost {
  // T-724: a background command of a worker still running at its hand-back is stopped by its task id with the TaskStop tool
  useTaskStop(id => $.tool.call({ tool: 'TaskStop', task_id: id }))
  const host: ClaudeHost = {
    // Claude Code has every feature: the board panel, the band, a lead woken at once, plan mode and the lead's session logs
    features: ALL_FEATURES,
    plugin: {
      get name() {
        return $.plugin.name
      },
      get root() {
        return $.plugin.root
      },
      version: () => manifestVersion(host.fs, $.plugin.root),
    },
    session: { id: () => $.session.id(), name: async () => sessionName(host, await $.session.root(), await $.session.id()), repo: () => $.session.repo(), root: () => $.session.root(), usage: () => $.session.usage() },
    lead: { send: text => $.prompt.submit({ text }), usage: (root, range, nowMs) => leadUsage(host, root, range, nowMs, LOG_CACHE) },
    agents: claudeAgents($),
    // T-2067: /symcc-web bind: the web board shows this session's log as its chat (web/lead-chat.ts) and a message from the
    // page is submitted as the owner's own words, "From the web board: …"; Claude Code keeps a prompt submitted while a
    // turn runs and starts it once the session is idle, so nothing is queued here; a hook's refusal (drop) is answered
    chatBind: {
      log: async () => sessionLogPath(host, await $.session.root(), await $.session.id()),
      say: async text => {
        const r = await $.prompt.submit({ text: webSaid(text), asUser: true })
        return 'drop' in r && r.drop ? r.drop : undefined
      },
    },
    words: CLAUDE_WORDS,
    env: name => envGet($, name),
    fs: {
      read: p => $.fs.read(p),
      write: (p, text) => $.fs.write(p, text),
      exists: p => $.fs.exists(p),
      list: p => $.fs.list(p),
      stat: (p, options) => $.fs.stat(p, options),
    },
    // T-778: with no cwd, Claude Code starts the command in the session's working folder, which the lead's shell `cd`
    // moves (into a task's worktree that is later removed: then every command fails to start); the project root stays
    // T-1475: Claude Code has no `process`, so Windows and PATH are read through $.env (OS is Windows_NT there)
    run: ((): Host['run'] => {
      const platform = async () => ((await $.env.get('OS').catch(() => undefined)) === 'Windows_NT' ? 'win32' : '')
      const parentPath = () => $.env.get('PATH')
      const raw: Host['run'] = async (argv, init) => {
        const at = init?.cwd ? init : { ...init, cwd: await $.session.root() }
        return (at.timeoutMs ?? 0) > PROCESS_RUN_MAX_MS ? runLong($, argv, at, longMap) : $.process.run(argv, at)
      }
      // runLong's own /bin/sh goes through the same mapping; the git lookup there is a plain $.process.run
      const longMap = windowsToolMapper((argv, init) => $.process.run(argv, init ?? {}), platform, undefined, parentPath)
      return withWindowsTools(raw, platform, undefined, parentPath)
    })(),
    processes: claudeProcesses($),
    httpFetch: url => $.http.fetch(url),
    clock: { after: (ms, fn) => $.clock.after(ms, fn), every: (ms, fn) => $.clock.every(ms, fn), sleep: ms => $.clock.sleep(ms) },
    ui: {
      toast: text => $.ui.toast(text),
      status: text => $.ui.status(text),
      log: (text, options) => $.ui.log(text, options),
      // the board panel is drawn on 'ui.render'; the loader wants the event written out
      refresh: () => $.ui.invalidate('ui.render'),
      open: pane => $.ui.open(pane),
      panes: () => $.ui.panes(),
      panel: panelValues($),
    },
  }
  return host
}
