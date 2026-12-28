// What symcc's logic (src/engine/app/) needs from the program it runs in: files, commands,
// timers, agents, the session, and a few screen calls. Written by hand, with no import from 'claude-code',
// so the logic doesn't depend on Claude Code's types.
//
// First version (T-240, step 1 of docs/research/host-independence.md): the members have the same names and
// shapes as the parts of Claude Code's `$` that symcc uses. Since T-243 (step 4) the agents are in symcc's own words
// (`agents`), and since T-244 (step 5) the lead (`lead`) and the screen (`ui`: `refresh`, and the board panel's values
// in `panel`, or `noUi` for a host with no screen): Claude Code's adapter (claude/host.ts) builds them from its `$`,
// and src/tests/host.test.ts checks that the result fits. Each parameter is only what symcc passes, and each answer only
// what symcc reads, so another program (an OpenCode plugin's ctx, or plain Node/Bun in a standalone app)
// can be made to fit it too. Since T-246 (step 7) every member is in symcc's own words (`run`, `env`, `agents` with
// their `kind`, `words` for the names that differ from host to host, `lead.usage`), and src/tests/fake-host.ts is the
// shared fake Host the app logic's tests run on, the model for a new host. Since T-371 (step 8) the Host says what it
// can do (`features`: a panel, a band, how the lead is woken, plan mode, the lead's usage), and symcc falls back to
// text where a feature is missing.

import type { SymccView } from '../types'
import type { AgentState } from './core/agents'
import type { StatsRange, TeamInput } from './core/stats'
import { versionOf } from './core/banner'

/** What a command's run answers: its exit code and its output. */
export type HostRunResult = { exitCode: number; stdout: string; stderr: string }

/** One entry of a folder listing. */
export type HostFileEntry = { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean }

/** What a file's stat answers; `realPath` only when asked to resolve links. */
export type HostFileStat = { kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean; realPath?: string }

/** A started timer. */
export type HostTimer = { cancel: () => void }

/** What symcc starts an agent for: a worker builds one task, a scout does its scout file's job, a checker reviews a finished task. */
export type HostAgentKind = 'worker' | 'scout' | 'checker'

/**
 * An agent of this session, as the agent list answers it, in symcc's words whatever runs it: `kind` is 'worker' for
 * every worker of symcc's (whatever tools it has), 'scout' for a scout or a checker of symcc's, 'other' for any other
 * agent; `status` is "pending", "running" or "waiting" while it is alive, and one of ENDED_STATUSES once it has ended.
 */
export type HostAgent = { id: string; description?: string; kind: 'worker' | 'scout' | 'other'; status: string; name?: string }

/** Agent statuses that mean it has ended; anything else counts as still alive. */
export const ENDED_STATUSES: readonly string[] = ['completed', 'failed', 'killed']

/** An agent from host.agents.list() as core sees it (core/agents.ts): alive unless it has ended, a worker when it is one of symcc's. */
export function agentState(a: HostAgent): AgentState {
  return { ...a, worker: a.kind === 'worker', alive: !ENDED_STATUSES.includes(a.status) }
}

/**
 * How to start an agent: what kind it is, its prompt, its name and short description, the extra tools its role asks
 * for in symcc's words (a worker's, e.g. ['web']; the host maps them to its own tools), the folder it works in and its model. The host picks how to run it (for Claude Code,
 * a background subagent of the agent type that fits; elsewhere a child session, or a process of its own).
 *
 * `prose`: a worker on a change task whose role says code: false (T-900); its base prompt says to check facts and links
 * instead of running tests (basePromptFor's `prose`; Claude Code: the "-prose" worker agent types).
 *
 * `files`: for a worker on a change task with a file list, the files and folders it may change (relative to `cwd`; a
 * folder ends with "/"). Claude Code's adapter doesn't need it (its tool hook asks symcc, see toolCheck); a host with
 * no such hook (e.g. src/hosts/node/, a `claude -p` process) turns it into its own permission rules. Absent: anywhere in `cwd`.
 *
 * `skills`: the skills the worker's role names (its front matter's skills:), which its prompt already asks it to use
 * where they are available. A host whose agents find skills on their own (Claude Code, OpenCode) needs nothing more; a
 * host whose agents load none (src/hosts/vscode/) points the worker at each one's SKILL.md.
 *
 * `agents`: optional SDK/provider identifier from the role or scout (e.g. `copilot`, `cursor`); absent means the host's
 * default. Hosts that only support one SDK ignore it.
 *
 * `prompt` is the task's own prompt only. Every agent also gets a base prompt from core/prompts.ts: WORKER_BASE for a
 * worker, SCOUT_BASE for a scout or a checker (basePromptFor picks one), given the plugin's name and the host's
 * `words.tool`. Claude Code's adapter gives them as its agent types' prompts (claude/registration.ts); a host with no
 * agent types puts the base in front of `prompt` (src/engine/process/agents.ts withBasePrompt, which also leaves out symcc's tools: a process agent has none).
 */
export type HostAgentStart = { kind: HostAgentKind; prompt: string; name: string; description: string; tools?: readonly string[]; skills?: readonly string[]; prose?: true; files?: readonly string[]; cwd?: string; agents?: string; model?: string }

/** What starting an agent answers: its id (none: it didn't start). */
export type HostAgentStarted = { agentId?: string }

/**
 * Whether an error from host.agents.spawn only means the host can't start that kind of agent yet (e.g. just after a
 * reload): then the start is tried again shortly. The host marks such an error with `notReady: true`.
 */
export function notReadyYet(err: unknown): boolean {
  return (err as { notReady?: unknown } | null)?.notReady === true
}

/**
 * Whether an error from host.agents.spawn is a setup problem, not the task's: no login token, no container program, an
 * image that can't be used. The task goes back to do as it was (no try counted) and the owner is told once.
 */
export function setupProblem(err: unknown): boolean {
  return (err as { setup?: unknown } | null)?.setup === true
}

/** An error marked as a setup problem (see setupProblem); `told`: the owner was already told (else the worker start tells them, once). */
export const setupError = (text: string, told?: true): Error => Object.assign(new Error(text), { setup: true as const, ...(told ? { told } : {}) })

/** Whether a setup problem's owner was already told where it was found (see setupError). */
export const setupTold = (err: unknown): boolean => (err as { told?: unknown } | null)?.told === true

/** A panel symcc can open (the board): its id and title; `focus` gives it the keyboard and lets Esc close it. */
export type HostPaneOpen = { id: string; title?: string; focus?: true; closeOnEscape?: true }

/** A panel as the panel list answers it. */
export type HostPane = { id: string; isShown: boolean; isPlaced: boolean }

/**
 * The lead: the main chat symcc reports to. `send` gives it a message from symcc (a board update) as if the owner
 * typed it: an idle lead wakes up and answers it, a busy one gets it once its turn ends. For Claude Code it is a
 * submitted prompt; for OpenCode a queued session prompt; a standalone app that runs the lead chat itself adds it to
 * that chat. Rejects when it can't be given.
 */
export type HostLead = {
  send: (text: string, how?: LeadSend) => Promise<unknown>
  /**
   * The lead's model calls for the stats, for project folder `root` in `range` (each call's tokens, how many sessions,
   * where they were read from), or why they can't be told (`leadProblem`). A host that can't tell answers {}.
   */
  usage: (root: string, range: StatsRange, nowMs: number) => Promise<LeadUsage>
}

/**
 * How a board update is given to the lead. `urgent`: it holds something the owner must act on now (a worker needs
 * them, a worker's time is up), so a host that can should give it to a busy lead mid-turn (OpenCode: delivery "steer")
 * rather than after its turn (delivery "queue"). A host that can't tell the two apart ignores it.
 */
export type LeadSend = { urgent?: boolean }

/** What host.lead.usage answers; `leadUnread` counts session logs that couldn't be read at all. */
export type LeadUsage = Pick<TeamInput, 'lead' | 'leadSessions' | 'leadProblem' | 'leadFrom' | 'leadUnread'>

/**
 * The names that differ from host to host: what the model calls symcc's tools, what the prompts call its file tools,
 * its plan mode and its question dialog. A role's `tools:` line is in symcc's words (core/roles.ts ROLE_TOOL_WORDS)
 * in every host; each host maps them to its own tools when it starts a worker (HostAgentStart.tools).
 */
export type HostWords = {
  /** the name the model calls symcc's tool `tool` (e.g. "board") by, for plugin `name` */
  tool: (name: string, tool: string) => string
  /** what a worker uses on files, after "Use absolute paths under that folder for every " (Claude Code: "Read, Edit and Write") */
  fileTools: string
  /** what the host's plan mode is and how it is turned on, for the lead guide (Claude Code: "Claude Code's own planning mode, Shift+Tab") */
  planMode: string
  /** the host's tool that asks the owner in a dialog in the chat, which stays open when they answer on the board; '' when it has none (Claude Code: "AskUserQuestion") */
  askPopup: string
  /** who answers in the chat, as the owner calls it, in "off: ... works as normal" (Claude Code: "Claude"); default "the assistant" */
  assistant?: string
  /** the program symcc runs in, in "stopped from ..." and "restarted after ... was reopened" (Claude Code: "Claude Code"); default "the app" */
  app?: string
  /** the keys that go back to the open board panel, in "(... goes back to it.)" after the board opens (Claude Code: "ctrl+x tab"); '' (the default) says nothing */
  backToBoard?: string
  /** how to update symcc here, the part after "To update: " (Claude Code: its plugin commands); '' (the default) says only "update it" */
  updateSteps?: string
  /** T-1284: the program /<name>-update updates symcc for; '' (the default) prints the steps for the VS Code / Cursor extension */
  updateWith?: 'claude' | 'copilot' | 'opencode' | ''
  /** T-1284: what to do after the update, before " to start 0.6.5." (Claude Code: "Close and reopen Claude Code (in VS Code: reload the window)") */
  updateDone?: string
}

/**
 * symcc's own words, for a host that adds nothing: its tools are called by their plain names, and the prompts name no
 * tools.
 */
export const SYMCC_WORDS: Required<HostWords> = {
  tool: (_name, tool) => tool,
  fileTools: 'file you read or change',
  planMode: "the host's own planning mode",
  askPopup: '',
  assistant: 'the assistant',
  app: 'the app',
  backToBoard: '',
  updateSteps: '',
  updateWith: '',
  updateDone: 'Restart the app',
}

/** A host's words with symcc's own for every word it leaves out. */
export const wordsOf = (words: HostWords): Required<HostWords> => ({ ...SYMCC_WORDS, ...Object.fromEntries(Object.entries(words).filter(([, v]) => v !== undefined)) })

/**
 * What the host can do, beyond the members every Host has; symcc falls back to text where one is missing (T-371, step 8
 * of docs/research/host-independence.md). Claude Code has them all (claude/host.ts); an OpenCode plugin has a panel and
 * a composer strip but no plan mode; a standalone app may have no screen at all, and runs the lead chat itself.
 */
export type HostFeatures = {
  /** a board panel symcc draws (ui.open, ui.panel); without it /<name> answers with the text board, and no panel is opened */
  panel: boolean
  /** a line above the prompt (ui.status) that shows the board's status text; without it that text goes nowhere */
  band: boolean
  /**
   * how a board update reaches the lead: 'now' sends it with lead.send (an idle lead wakes up); 'next-turn' keeps it
   * until the host asks for it on its next hook that can carry text (leadUpdate in app/symcc.ts)
   */
  wakeLead: 'now' | 'next-turn'
  /** the host tells symcc when the lead is in a read-only plan mode; without it symcc is never "in plan", and the lead guide leaves plan mode out */
  planMode: boolean
  /** lead.usage can tell the lead's model calls; without it the stats say they can't be read here */
  leadUsage: boolean
  /**
   * agent starts wait in a queue until a turn starts or ends, and an idle lead is woken for them (app/starts.ts):
   * Claude Code needs it, as it skips a plugin's hooks for agents started from timers or tool calls. Without it an
   * agent starts at once
   */
  startQueue: boolean
}

/** Every feature on: Claude Code's, and what symcc does when the host doesn't say. */
export const ALL_FEATURES: HostFeatures = { panel: true, band: true, wakeLead: 'now', planMode: true, leadUsage: true, startQueue: true }

/**
 * What a file-changing tool call touches, in symcc's words: a file it writes or edits (`path`), or a shell command it
 * runs (`command`). The host turns its own tool calls into these (for Claude Code see claude/tools.ts), both after a
 * call (otherToolDone) and before one (toolCheck, the edit guard), so symcc's logic never sees a host's tool names.
 */
export type FileTouch = { path: string } | { command: string }

/**
 * The board panel's values the panel draws from: which task is open ('' = the list), which view (tab) and which scout
 * ('' = the list), and the published board view. A host with a panel keeps them where its panel can read them.
 */
export type PanelValues = {
  readOpened: () => Promise<string>
  updateOpened: (change: (value: string) => string) => Promise<unknown>
  readTab: () => Promise<string>
  updateTab: (change: (value: string) => string) => Promise<unknown>
  readScoutOpen: () => Promise<string>
  updateScoutOpen: (change: (value: string) => string) => Promise<unknown>
  readView: () => Promise<SymccView>
  /** Sets the view; `fitted`: `change` gives back a view this panel's fitView already made, kept as it is (T-891). */
  updateView: (change: (value: SymccView) => SymccView, fitted?: boolean) => Promise<unknown>
  /** T-841 (OpenCode): /enable ran in this session; its window opens the board once. */
  openNow?: (sessionID: string) => Promise<unknown>
  /**
   * `view` as this host's panel keeps it (trimmed to fit), and the warning when trimming left something out ('' when
   * not). Absent: the panel keeps every task as it is given.
   */
  fitView?: (view: SymccView) => { view: SymccView; note: string }
}

/** A process as the board lock records it: its id and when it started (ms since 1970). */
export type HostProcess = { pid: number; started: number }

/** What a host that can see processes offers (see Host.processes). */
export type HostProcesses = {
  self: () => HostProcess | undefined
  alive: (p: HostProcess) => Promise<boolean | undefined>
}

// The host-free part of the process check (T-659, T-669, T-662), shared by the Node host (src/hosts/node/host.ts) and
// Claude Code's (claude/host.ts): both ask `ps -o etime=` how long a process has run, so a lock written by one is
// judged the same way by the other.

/** How far a process's start (from ps, which counts whole seconds) may be from a lock's `started` and still be the lock's holder. */
export const HOLDER_SLACK_MS = 5_000

/** The ps line that says how long process `pid` has run (`[[dd-]hh:]mm:ss`). */
export const etimeArgv = (pid: number): string[] => ['ps', '-o', 'etime=', '-p', String(pid)]

/** Seconds in ps's elapsed time `[[dd-]hh:]mm:ss`, or undefined when the text isn't one. */
export function etimeSeconds(etime: string): number | undefined {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime.trim())
  if (!m) return undefined
  const [d, h, mi, se] = [m[1], m[2], m[3], m[4]].map(x => Number(x ?? 0)) as [number, number, number, number]
  return ((d * 24 + h) * 60 + mi) * 60 + se
}

/** When a process started (ms since 1970) by ps's elapsed time `etime`, or undefined when it can't be read. ps rounds down, so the start lies in the second before: its middle. */
export function startFromEtime(etime: string, nowMs: number = Date.now()): number | undefined {
  const s = etimeSeconds(etime)
  return s === undefined ? undefined : nowMs - s * 1000 - 500
}

/**
 * Whether a lock's holder, started at `started`, is the process ps answered `r` about (`ps -o etime= -p <pid>`): true
 * when it started at about `started`, false when ps found no such process (exit 1, no output) or it started at another
 * time (the pid was given to another program), undefined when ps didn't run or its answer can't be read.
 */
export function holderFromPs(r: { exitCode: number; stdout: string } | undefined, started: number, nowMs: number = Date.now()): boolean | undefined {
  if (!r || typeof started !== 'number' || !Number.isFinite(started)) return undefined
  const elapsed = r.exitCode === 0 ? etimeSeconds(r.stdout) : undefined
  if (elapsed === undefined) return r.exitCode === 1 && !r.stdout.trim() ? false : undefined
  return Math.abs(nowMs - elapsed * 1000 - started) <= HOLDER_SLACK_MS
}

export interface Host {
  /** what this host can do (see HostFeatures) */
  features: HostFeatures
  /**
   * this plugin: its name (from plugin.json), its folder, where src/roles/, src/kinds/ and examples/ ship, and its version
   * ('' = not known; never rejects). A host with no `version` has it read from the plugin's manifest (manifestVersion).
   */
  plugin: { name: string; root: string; version?: () => Promise<string> }
  session: {
    /** this session's id */
    id: () => Promise<string>
    /** T-1277: this session's name (or window title) when the host knows one; saved in lead.json for the other windows to show */
    name?: () => Promise<string | undefined>
    /** the project's git repository, or null outside one */
    repo: () => Promise<{ root: string } | null>
    /** the project's folder */
    root: () => Promise<string>
    /** what this session has cost so far, when known */
    usage: () => Promise<{ cost?: { usd: number } }>
  }
  /** the lead: the main chat symcc reports to (see HostLead) */
  lead: HostLead
  /** the workers, scouts and checkers symcc runs; for Claude Code see claude/host.ts */
  agents: {
    /** starts an agent in the background; rejects when it can't start (see notReadyYet) */
    spawn: (input: HostAgentStart) => Promise<HostAgentStarted>
    /** this session's agents; rejects when they can't be told */
    list: () => Promise<HostAgent[]>
    /** a message to a running agent (e.g. a worker told to wrap up) */
    send: (agentId: string, text: string) => Promise<unknown>
    /** ends an agent's work: `text` tells it to stop and end (a host that can, may also end it outright) */
    stop: (agentId: string, text: string) => Promise<unknown>
    /**
     * T-656: only a host that can continue an agent that has handed back, with its whole memory of the task (Claude
     * Code: a message resumes the finished subagent; a `claude -p` process: `--resume` of its session; OpenCode: one
     * more prompt in its session): gives agent `agentId` one more turn with `text`. Resolves once it is sent; the
     * agent's answer comes back like a run end, for the same `agentId` (symcc's agentFinished). Without it, the prompts
     * ask for org-mem suggestions at the end of the report instead (see app/debrief.ts).
     */
    followUp?: (agentId: string, text: string) => Promise<unknown>
    /**
     * T-2112: true when followUp's turn may only read (a `claude -p` process's `--resume`): a worker that asked can't
     * carry on its work in it, so symcc starts a new worker on the same try instead.
     */
    followUpReadsOnly?: boolean
    /**
     * T-831: only Claude Code: starts a tiny hidden agent whose turn.complete is a hook where symcc may start agents
     * (like a turn of the lead, without reading the lead's whole context). Rejects when it can't start.
     */
    startTrigger?: () => Promise<HostAgentStarted>
    /**
     * Only a host that runs agents as processes and records them (src/engine/process/, T-474): stops the recorded agent
     * processes an earlier run of the host left running (still alive, not started by this copy), drops the entries of
     * ended ones, and answers the stopped agents' ids. symcc's orphan pass (stopOrphans) calls it.
     */
    stopLeftovers?: () => Promise<string[]>
    /**
     * T-1543: only a host whose own agent processes may run in containers (the Node host): the session label
     * (`symcc.session`) its containers carry, when that is not session.id(); a merge test's container carries it too,
     * so this session's cleanup removes it.
     */
    containerSession?: string
  }
  /** the names that differ from host to host (see HostWords) */
  words: HostWords
  /** an environment variable (symcc reads HOME, and the Claude adapter USERPROFILE and CLAUDE_CONFIG_DIR) */
  env: (name: string) => Promise<string | undefined>
  fs: {
    read: (path: string) => Promise<string>
    write: (path: string, text: string) => Promise<void>
    exists: (path: string) => Promise<boolean>
    list: (path: string) => Promise<HostFileEntry[]>
    stat: (path: string, options?: { resolve: boolean }) => Promise<HostFileStat>
    /**
     * T-1781: optional, for a host with node:fs (Node, VS Code/Cursor, OpenCode); without them symcc runs ln, mv and
     * rm (see app/store.ts linkFile, renameFile, removeFile). link: a hard link `to` of `from`, rejecting (code
     * EEXIST) when `to` exists. rename: `from` over `to`. remove: deletes the file, no error when it is missing.
     */
    link?: (from: string, to: string) => Promise<void>
    rename?: (from: string, to: string) => Promise<void>
    remove?: (path: string) => Promise<void>
  }
  /**
   * Only a host that can see processes (T-659): `self` is the process symcc runs in (its pid and when it started, ms
   * since 1970), written into .<name>/board.lock; `alive` tells whether process `pid`, started at `started`, still runs
   * (false also when the pid now belongs to a process started at another time), or undefined when it can't tell. A
   * lock whose holder is gone is taken over at once; without this member (or with no answer) a lock waits out
   * LOCK_STALE_MS.
   */
  processes?: HostProcesses
  /**
   * Only an editor host (VS Code, Cursor; T-1988): asks the editor to serve the web board on its own serve, the same
   * chat (its "symcc: Open this chat on the web"), for /<name>-web bind. false: the editor's extension is too old to.
   * Without this member, bind can't work from this client.
   */
  webBind?: () => boolean
  /**
   * Only a host whose lead chat is kept in a log file a helper can read (Claude Code; T-2067): /<name>-web bind serves
   * that chat on the web board (app/chat-bind.ts). `log`: the chat's log file ('' when it can't tell); `say`: puts the
   * owner's message from the web board into the chat as theirs, marked as from the web board, and answers undefined
   * when the chat took it, or why it didn't.
   */
  chatBind?: { log: () => Promise<string>; say: (text: string) => Promise<string | undefined> }
  /** runs a command (no shell) and answers its exit code and output */
  run:(argv: readonly string[], init?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }) => Promise<HostRunResult>
  /** fetches a URL through the host (Claude Code has no global fetch); without it the update check uses the global fetch */
  httpFetch?: (url: string) => Promise<{ ok: boolean; text: string }>
  clock: {
    after: (ms: number, fn: () => void) => HostTimer
    every: (ms: number, fn: () => void) => HostTimer
    sleep: (ms: number) => Promise<void>
  }
  ui: {
    /** a short notice to the owner */
    toast: (text: string) => void
    /** the line above the prompt; undefined clears it */
    status: (text: string | undefined) => void
    /** a line in the debug log */
    log: (text: string, options?: { to?: 'transcript' | 'debug' }) => void
    /** asks for the board panel to be drawn again */
    refresh: () => void
    /** opens a panel; isPlaced false = open but not drawn (no room, or no screen that shows panels) */
    open: (pane: HostPaneOpen) => Promise<{ isPlaced: boolean }>
    /** the panels open now */
    panes: () => Promise<readonly HostPane[]>
    /** the board panel's own values (see PanelValues); none: a host with no board panel (they read as their start values) */
    panel?: PanelValues
  }
}

/**
 * A ui for a host with no screen at all (e.g. a standalone app run headless, or a test): nothing is shown, no panel
 * opens (isPlaced false), and none is open.
 */
export const noUi: Host['ui'] = {
  toast: () => undefined,
  status: () => undefined,
  log: () => undefined,
  refresh: () => undefined,
  open: async () => ({ isPlaced: false }),
  panes: async () => [],
}

/** The plugin's version from the manifest in its folder `root` ('' when it can't be read or has none); never rejects. */
export async function manifestVersion(fs: Pick<Host['fs'], 'read'>, root: string): Promise<string> {
  return versionOf(await fs.read(`${root}/.claude-plugin/plugin.json`).catch(() => ''))
}

/** host.session.repo's answer: the git repo folder `cwd` is in (git rev-parse --show-toplevel, 15 s at most), or null. */
export async function gitRepoRoot(run: Host['run'], cwd: string): Promise<{ root: string } | null> {
  const r = await run(['git', 'rev-parse', '--show-toplevel'], { cwd, timeoutMs: 15_000 })
  return r.exitCode === 0 && r.stdout.trim() ? { root: r.stdout.trim() } : null
}

/** The Unix tools symcc runs as programs; Windows has none of them on PATH (T-1282). */
const UNIX_TOOLS = new Set(['mkdir', 'rm', 'mv', 'ln', 'cp', 'sh', 'grep', 'du', 'dd', 'uname', 'diff'])

const NEEDS_GIT_TOOLS = "symcc on Windows needs Git for Windows' tools (mkdir, rm, mv, sh); install Git for Windows"

/** After a failed Git lookup, wait this long before asking Git again. */
const RETRY_GIT_MS = 10_000

/** Git for Windows' usr\bin folder, from `git --exec-path` (<Git>\mingw64\libexec\git-core), or null. */
async function gitUsrBin(run: Host['run']): Promise<string | null> {
  const r = await run(['git', '--exec-path'], { timeoutMs: 15_000 }).catch(() => null)
  const m = r && r.exitCode === 0 ? /^(.*?)[\\/]+[^\\/]+[\\/]+libexec[\\/]+git-core[\\/]*$/i.exec(r.stdout.trim()) : null
  return m?.[1] !== undefined ? `${m[1].replace(/\//g, '\\')}\\usr\\bin` : null
}

/** How a host tells the system's name ('win32' on Windows): a value, or a read (Claude Code has no `process`, so it asks `$.env`). */
export type PlatformSource = string | (() => string | Promise<string>)

const nodePlatform = (): string => (globalThis as { process?: { platform?: string } }).process?.platform ?? ''

/**
 * The mapping behind withWindowsTools: on Windows, a Unix tool's argv and init come back pointing at Git for Windows'
 * usr\bin (with that folder first on PATH), `mapped` true; anything else comes back unchanged, `mapped` false.
 * `parentPath` reads the PATH to put the folder in front of (default: this process's).
 */
export function windowsToolMapper(
  run: Host['run'],
  platform: PlatformSource = nodePlatform(),
  now: () => number = () => Date.now(),
  parentPath?: () => Promise<string | undefined>,
): (argv: readonly string[], init?: Parameters<Host['run']>[1]) => Promise<{ argv: readonly string[]; init: Parameters<Host['run']>[1]; mapped: boolean }> {
  let usrBin: string | undefined // only a found folder is kept
  let failedAt = 0
  let isWin: Promise<boolean> | undefined
  return async (argv, init) => {
    const same = { argv, init, mapped: false }
    isWin ??= Promise.resolve(typeof platform === 'string' ? platform : platform()).then(p => p === 'win32', () => false)
    if (!(await isWin)) return same
    const first = argv[0] ?? ''
    // a POSIX path to a Unix tool (/bin/sh, /usr/bin/rm) is the same as its bare name
    const tool = (/^\//.test(first) ? first.slice(first.lastIndexOf('/') + 1) : first).toLowerCase()
    if (!tool || !UNIX_TOOLS.has(tool)) return same
    if (!usrBin) {
      if (failedAt && now() - failedAt < RETRY_GIT_MS) throw new Error(NEEDS_GIT_TOOLS)
      const found = await gitUsrBin(run)
      if (!found) { failedAt = now(); throw new Error(NEEDS_GIT_TOOLS) }
      usrBin = found
    }
    const dir = usrBin
    // Git's usr\bin first on PATH, so `ln`, `mv`, `wc` inside sh -c are found
    const base = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
    const key = init?.env && 'PATH' in init.env ? 'PATH' : Object.keys(base).find(k => k.toLowerCase() === 'path') ?? 'PATH'
    const old = init?.env?.[key] ?? base[key] ?? (parentPath ? await parentPath().catch(() => undefined) : undefined)
    const env = { ...init?.env, [key]: old ? `${dir};${old}` : dir }
    return { argv: [`${dir}\\${tool}.exe`, ...argv.slice(1)], init: { ...init, env }, mapped: true }
  }
}

/** The plain words for a failed start of a mapped tool. */
export function windowsToolError(err: unknown): unknown {
  return /ENOENT|not found/i.test(String((err as { message?: unknown })?.message ?? err)) ? new Error(NEEDS_GIT_TOOLS) : err
}

/**
 * `run` that, on Windows only, starts a Unix tool (mkdir, rm, mv, sh and so on) from Git for Windows' usr\bin folder
 * (found once through `git --exec-path`), and says so plainly when that isn't there. Other systems, and git itself: `run` unchanged.
 */
export function withWindowsTools(run: Host['run'], platform: PlatformSource = nodePlatform(), now: () => number = () => Date.now(), parentPath?: () => Promise<string | undefined>): Host['run'] {
  if (typeof platform === 'string' && platform !== 'win32') return run
  const map = windowsToolMapper(run, platform, now, parentPath)
  return async (argv, init) => {
    const m = await map(argv, init)
    if (!m.mapped) return run(argv, init)
    return run(m.argv, m.init).catch(err => { throw windowsToolError(err) })
  }
}
