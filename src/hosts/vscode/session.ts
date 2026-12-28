// One symcc session on Cursor: the Node host's files, commands and timers (src/hosts/node/host.ts), with the agents and the
// lead chat on the Cursor SDK, or on GitHub Copilot's (./agents.ts, ./lead.ts, ./copilot.ts). It calls the same entry
// points in the same order as the Node host's session (src/hosts/node/session.ts) and holds no logic of its own. Unlike the
// Node CLI it stays open: agents start any time, and a board update reaches the lead at once (wakeLead 'now'), so an
// idle lead wakes up for it.
import type { SymccView, Host, HostFeatures, PanelValues, ViewScout } from '../../engine/engine'
import { noUi, sessionStarting, sessionStart, sessionEnd, logsWritten, leadNewsWritten, toolCall, runCommand, agentFinished, ownerTyped, leadTurnEnded, leadGuideText, meanwhileForPrompt, COMMANDS, S, useName, toolName, workers, starting, finishing, approving, queuedWorkers, scoutRuns, checkerRuns, scoutState, type PaneView, stopForQuit, TOOLS, saveSettings, answerCommand, changedFiles, orgMemNow, changeRole, roleLists, changeKind, kindLists, projectNames, workspaceNow, addProject, publish, findRoot, load, startingText, refreshFresh, brief, noteForLead, defNamed, type DiffFile, intoOf, isAnswered, type BoardTask, type KindDef, type RoleDef, NEW_KIND_TEMPLATE, NEW_ROLE_TEMPLATE, SCOUT_FILE_NAME, SETTING_NAMES, canPickWorkflow, everyMinutesOf, notSetUpAnswer, parseCommand, parseSettingsCommand, scoutFileNameError, scoutProjectNames, settingInfo, hasMergedChanges, mergedChanges } from '../../engine/engine'
import { nodeHost } from '../node/host'
import { sdkAgents, type SdkAgents } from './agents'
import { leadChat, type LeadChat, type LeadChatOptions, type LeadChoice, type LeadEvent, type LeadSent } from './lead'
import { handBackNote } from './scope'
import type { Sdk, SdkImage, SdkModelInfo, SdkStep, SdkTool } from './sdk'
import { checkerOf, panelScoutRuns, panelView } from './view'
import { panelSettings, type DefLists } from './settings'
import { LEAD_AGENT, addStep, isWords, sessionPath } from './steps'
import { listSkills, skillMessage } from './skills'
import { noSandboxText, workerSandboxes, type WorkerSandboxesOptions } from './sandboxes'
import { diffRefFiles, projectWorktrees, type Worktrees } from './worktrees'
import type { EditorAction } from './contract'
import type { AgentChoice, BoardPage, DefFields, FromWebview, PanelActionId, PanelMode, PanelSafety, PanelStep, PanelView, SlashItem } from './protocol'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** What this host can do: it runs the lead chat itself, so updates wake it at once; the extension's webview is its
 *  board panel (the engine hands it every published view). */
export const CURSOR_FEATURES: HostFeatures = { panel: true, band: false, wakeLead: 'now', planMode: false, leadUsage: false, startQueue: false }

/** How each panel action is sent: as the owner's own slash command (a verb of
 *  /<name>-task T-5: approve, reject, diff, ...), the same ones OpenCode's panel sends (src/engine/board-view.ts TASK_ACTION_COMMANDS). */
const ACTION_COMMANDS: Record<PanelActionId, string> = {
  approve: 'approve',
  done: 'approve',
  reject: 'reject',
  'ask-more': 'reject',
  'show-changes': 'diff',
  analyze: 'analyze',
  'keep-note': 'note',
  pause: 'pause',
  resume: 'resume',
  retry: 'retry',
  'merge-now': 'retry',
  'run-now': 'run',
  'to-todo': 'todo',
  drop: 'drop',
}

/** The command name and words that send panel action `action` on task `task` (`text`: the reason or question; for
 *  run-now, "anyway" starts it without waiting for the tasks it waits on). */
export function actionCommand(name: string, task: string, action: PanelActionId, text = ''): { command: string; args: string } {
  const extra = (action === 'drop' && text.trim()) || (action === 'run-now' && text.trim() === 'anyway' ? 'anyway' : '') || (ACTION_COMMANDS[action] === 'reject' ? text.trim() : '')
  return { command: `${name}-task`, args: [task, ACTION_COMMANDS[action], ...(extra ? [extra] : [])].join(' ') }
}

/** The empty view, as a panel starts with. */
const emptyView = (): SymccView => ({ tasks: [], working: [], scouts: [], mode: 'auto' })

/** T-1953: how many of the newest done tasks' merged changes each draw reads (the others' when their page asks) */
const MERGED_READ = 20

/**
 * T-1953: done task `t`'s merged change as the editor's diff-ref opens it (engine's mergedChanges: main before the merge
 * against the merged commit, in the task's repo, else `root`): file `file` alone (by its path, or a rename's old path),
 * or all its files; throws, in the owner's words, when there's nothing to open.
 */
export async function mergedDiffRef(host: Host, t: BoardTask | undefined, task: string, root: string, file?: string): Promise<Omit<Extract<EditorAction, { do: 'diff-ref' }>, 'do'>> {
  if (!t || !hasMergedChanges(t)) throw new Error(`${task} has no merged change to show`)
  const c = await mergedChanges(host, t, { editor: true })
  if (!c || c.gone || !c.files.length) throw new Error(`${task}'s commits are no longer in this repo`)
  const repo = c.repo ?? root
  const files = await diffRefFiles(host, repo, c.before, c.merged, c.files.map(f => f.file))
  const picked = file ? files.filter(f => f.path === file || f.old === file) : files
  if (file && !picked.length) throw new Error(`${file} isn't one of ${task}'s files`)
  return { repo, before: c.before, after: c.merged, title: `${task} (merged ${c.merged.slice(0, 7)})`, files: file ? picked.slice(0, 1) : picked }
}

/** Review-task changed files, cached once per task update; each uncached read publishes its own result. */
export async function reviewDiffs(host: Host, tasks: readonly BoardTask[], changes: Map<string, { at: string; files: DiffFile[] }>): Promise<void> {
  const reads: Promise<void>[] = []
  for (const t of tasks) {
    if (t.status !== 'review' || isAnswered(t) || changes.get(t.id)?.at === t.updated_at) continue
    reads.push(changedFiles(host, intoOf(t), t).then(
      files => { changes.set(t.id, { at: t.updated_at, files }) },
      () => { changes.set(t.id, { at: t.updated_at, files: [] }) },
    ))
  }
  await Promise.all(reads)
}

export type CursorSessionOptions = {
  /** the project folder */
  root: string
  sdk: Sdk
  /** default SDK id for workers, checkers and scouts whose role or scout file names none (empty inherits lead's SDK) */
  workerAgents?: string
  /** resolves an SDK by id (`cursor` | `copilot`) lazily for per-worker, per-role, per-scout, and model-listing dispatch */
  sdkFor?: (id: string) => Sdk | undefined
  workerModel?: string
  leadModel?: string
  /** symcc's own folder (src/roles/, src/kinds/, examples/, .claude-plugin/plugin.json) */
  pluginRoot?: string
  sessionId?: string
  /** what the host can do (default CURSOR_FEATURES); a headless entry passes panel: false */
  features?: HostFeatures
  /** the lead chat's messages, answers and errors */
  onLead?: (e: LeadEvent) => void
  /** where the lead's agent id is kept, so the lead goes on with its conversation after a restart (none when absent) */
  leadSession?: LeadChatOptions['saved']
  /** a short notice for the owner */
  onToast?: (text: string) => void
  /** the line that says what needs the owner (undefined clears it) */
  onStatus?: (text: string | undefined) => void
  /** the board panel's view, after each publish */
  onView?: (view: PanelView) => void
  /** symcc asks for the board panel to be shown (a session start with open_on_start, /<name>), at `page` when one is named (/<name>-settings: its Settings page) */
  onOpen?: (page?: BoardPage) => void
  /** T-1988: asks the editor to serve the web board on this serve (Host.webBind); false: the extension can't */
  webBind?: () => boolean
  /** a step of an agent's turn (`agent` is its id, or "lead" for the lead chat) */
  onStep?: (agent: string, step: PanelStep) => void
  /** debug lines */
  log?: (line: string) => void
  /** the user's home folder, for the user's skills (the process's when absent) */
  home?: string
  /** symcc.safety.sandbox: each worker's shell commands run in a sandbox (./sandboxes.ts), with these folders it may also write or must not read and these variables it does not get; absent: no sandbox */
  sandbox?: Omit<WorkerSandboxesOptions, 'onNoSandbox' | 'log'>
  /** false: Cursor's agents get no allow list of the SDK's tools, only the deny list (serve's --tool-list off) */
  toolList?: boolean
  /** false: no agent's shell command or file write is checked before it runs (serve's --check-calls off); a worker's commands still run in its sandbox */
  checkCalls?: boolean
  /** false: a worker that changed files outside its task's files hands back as it is, with no turn to undo them (serve's --undo-check off) */
  undoCheck?: boolean
  /** symcc.safety.sandbox was asked for, but the workers' commands run without it: why, and the folders it would have opened (the Settings page says so) */
  noSandbox?: { why: string; write: readonly string[] }
  /** whose agents these are, as the Settings page names them (the Sdk's name when absent) */
  agents?: AgentChoice
  /** whose agents run default workers, checkers and scouts when different from `agents` */
  workerAgentChoice?: AgentChoice
  /** the host's timers (Node's when absent); a test passes its own to step the board's 30 s redraw */
  clock?: Host['clock']
}

export type CursorSession = {
  host: Host
  agents: SdkAgents
  lead: LeadChat
  /** runs one of the lead's tools (in symcc's plain words, e.g. "add") as the lead and answers its text */
  tool: (name: string, input: Record<string, unknown>) => Promise<string>
  /** runs a slash command (without the slash, e.g. "symcc-init") and answers its text; `opens: false` (T-1999, a web
   *  board's tab): a page it writes is not opened on this machine */
  command: (name: string, args?: string, how?: CommandRun) => Promise<string>
  /**
   * the owner typed a message to the lead, with pictures. A /command of symcc's runs: its answer for the owner comes
   * back as `said` (nothing goes to the lead), any other goes to the lead; /<skill> tells the lead to use the skill.
   * While the lead works, a message goes into its running turn, or waits for its next one with `queue` (or when it
   * can't go in: it has pictures, or the turn just ended); `sent` says which.
   */
  message: (text: string, images?: readonly SdkImage[], queue?: boolean, how?: CommandRun) => Promise<{ said?: string; sent?: LeadSent }>
  /** the slash commands the lead chat offers: symcc's and the skills */
  slash: () => Promise<SlashItem[]>
  /** the models the account can use (none where the SDK can't list them), and the owner's own; optional `agentId` lists another SDK's models */
  models: (agentId?: string) => Promise<SdkModelInfo[]>
  /** the models are listed again next time: the owner's own providers changed */
  forgetModels: () => void
  /** the board panel's view now */
  view: () => PanelView
  /** the newest steps of each agent this session ran (the lead's under "lead") */
  steps: () => Record<string, PanelStep[]>
  /** the owner pressed a task action on the panel; answers what happened (for Show changes: the diff) */
  act: (task: string, action: PanelActionId, text?: string) => Promise<string>
  /** the owner answered a waiting task (T-5) or a board question (Q-3) on the panel */
  answer: (id: string, text: string) => Promise<string>
  /** the owner switched the board's mode */
  mode: (mode: PanelMode) => Promise<string>
  /** the owner ran a scout now */
  runScout: (name: string) => Promise<string>
  /** the owner deleted org-mem note `n` (its place in the file), `key` its check word (PanelOrgNote) */
  forget: (n: number, key: string) => Promise<string>
  /** the owner changed a board setting on the Settings page, as /<name>-settings NAME VALUE does; not ok: the board was asked nothing (no such setting, a value that can't be read) */
  setting: (m: Omit<SettingMessage, 'type' | 'id'>) => Promise<OwnerAnswer>
  /** the owner changed a role or a task type on the Settings page, as /<name>-settings role|type NAME ... does; not ok: no file was written or removed */
  def: (m: Omit<DefMessage, 'type' | 'id'>) => Promise<OwnerAnswer>
  /** the owner changed a project on the Settings page, as the lead's settings tool does with a project; not ok: nothing changed */
  project: (m: Omit<ProjectMessage, 'type' | 'id'>) => Promise<OwnerAnswer>
  /** the owner changed a scout on the Settings page, as /<name>-scout NAME ... does; not ok: the scout doesn't hold what was asked */
  scoutSet: (m: Omit<ScoutSetMessage, 'type' | 'id'>) => Promise<OwnerAnswer>
  /** the project's git worktrees: the workers' folders, the project itself and the owner's other checkouts */
  worktrees: Worktrees
  /** T-1953: reads done task `task`'s merged changes (its page's Changes section), then draws the board again */
  mergedRead: (task: string) => Promise<void>
  /** T-1953: done task `task`'s merged change as the editor's diff-ref opens it: file `file` alone, or all its files */
  diffRef: (task: string, file?: string) => Promise<Omit<Extract<EditorAction, { do: 'diff-ref' }>, 'do'>>
  /** whether nothing of symcc's runs or waits now (no agent, start, check or merge; the lead's turn done) */
  quiet: () => boolean
  close: (why?: string) => Promise<void>
}

/** How a slash command runs (the engine's runCommand option): `opens: false` writes a page without opening it. */
export type CommandRun = { opens?: boolean }

type SettingMessage = Extract<FromWebview, { type: 'setting' }>
type DefMessage = Extract<FromWebview, { type: 'def' }>
type ProjectMessage = Extract<FromWebview, { type: 'project' }>
type ScoutSetMessage = Extract<FromWebview, { type: 'scout-set' }>

/** What a change the owner made on the Settings page answers: whether it was made, and the engine's words. */
export type OwnerAnswer = { ok: boolean; text: string }

const DEF_ACTIONS: readonly DefMessage['action'][] = ['add', 'save', 'on', 'off', 'reset', 'remove']
const SCOUT_FIELDS: readonly ScoutSetMessage['field'][] = ['pause', 'resume', 'reset', 'every', 'cron', 'agents', 'model', 'projects']

/**
 * A role's or task type's fields from the Settings page as the lead's roles and kinds tools take them
 * (src/engine/app/roles.ts LeadRoleInput, kinds.ts LeadKindInput): web is the role's tools, prose its code: false, prompt its
 * checklist; a task type's workflow only where its name doesn't fix it (as its Edit page saves it). `now`: the tools
 * the role has now, of which web is the only one the page turns on or off.
 */
export function defInput(noun: 'role' | 'kind', name: string, f: DefFields, now: readonly string[] = []): Record<string, unknown> {
  const given = <K extends keyof DefFields>(k: K, as: string = k) => (f[k] !== undefined ? { [as]: f[k] } : {})
  if (noun === 'kind') return { ...given('description'), ...given('body'), ...(canPickWorkflow(name) ? given('workflow') : {}) }
  const others = now.filter(t => t !== 'web')
  return {
    ...given('description'),
    ...given('agents'),
    ...given('model'),
    ...(f.skills !== undefined ? { skills: [...f.skills] } : {}),
    ...(f.web !== undefined ? { tools: f.web ? [...others, 'web'] : others } : {}),
    ...(f.prose !== undefined ? { code: !f.prose } : {}),
    ...given('prompt', 'checklist'),
  }
}

/** Whether scout `st` now holds what the owner set: its `field` as `value` (as /<name>-scout reads it). */
function scoutHolds(st: ViewScout | undefined, field: ScoutSetMessage['field'], value: string): boolean {
  if (!st) return false
  if (field === 'pause' || field === 'resume') return !!st.paused === (field === 'pause')
  // T-2014: reset holds once the built-in one is back
  if (field === 'reset') return st.source === 'built-in'
  if (field === 'every') return st.every_minutes === everyMinutesOf(value)
  if (field === 'cron') return (st.cron ?? '') === (value.toLowerCase() === 'none' ? '' : value.trim().replace(/\s+/g, ' '))
  if (field === 'agents') {
    const clean = value.trim().toLowerCase()
    const want = !clean || clean === 'none' || clean === 'default' || clean === 'inherit' ? '' : clean
    return (st.agents ?? '') === want
  }
  if (field === 'model') return (st.model ?? '') === (value.toLowerCase() === 'none' ? '' : value)
  return (st.projects ?? []).join(' ') === scoutProjectNames(value).filter(n => n.toLowerCase() !== 'none').join(' ')
}

/** A tool call's answer as the text a chat or a screen shows. */
function answerText(tool: string, r: { deny: string } | { result: string } | null): string {
  if (!r) return `${tool} is not one of ${S.N.name}'s tools`
  return 'deny' in r ? `Refused: ${r.deny}` : r.result
}


export async function openCursorSession(o: CursorSessionOptions): Promise<CursorSession> {
  const log = o.log ?? (() => undefined)
  const ref: { host?: Host } = {}
  // each agent's steps: the newest in memory for the board, every one in <dir>/sessions/<agent>.jsonl (written once a second)
  const steps = new Map<string, PanelStep[]>()
  const unwritten = new Map<string, PanelStep[]>()
  const unsent = new Map<string, PanelStep[]>()
  let writing: Promise<void> = Promise.resolve()
  let writeTimer: ReturnType<typeof setTimeout> | undefined
  let sendTimer: ReturnType<typeof setTimeout> | undefined
  const sessionFile = (agent: string) => `${o.root}/${sessionPath(S.N.dir, agent)}`
  const writeSteps = () => {
    writeTimer = undefined
    const batch = [...unwritten]
    unwritten.clear()
    writing = writing
      .then(async () => {
        for (const [agent, list] of batch) {
          const file = sessionFile(agent)
          await mkdir(dirname(file), { recursive: true })
          await appendFile(file, list.map(x => `${JSON.stringify(x)}\n`).join(''))
        }
      })
      .catch(err => log(`couldn't write an agent's session: ${(err as Error).message}`))
  }
  // words go out joined, a few times a second; any other step goes at once, after the words before it
  const sendWords = (only?: string) => {
    for (const [agent, list] of [...unsent]) {
      if (only !== undefined && agent !== only) continue
      unsent.delete(agent)
      for (const x of list) o.onStep?.(agent, x)
    }
    if (!unsent.size && sendTimer) (clearTimeout(sendTimer), (sendTimer = undefined))
  }
  const onStep = (agent: string, s: SdkStep) => {
    const step: PanelStep = { ...s, atMs: Date.now() }
    steps.set(agent, addStep(steps.get(agent) ?? [], step))
    unwritten.set(agent, addStep(unwritten.get(agent) ?? [], step))
    writeTimer ??= setTimeout(writeSteps, 1000)
    if (isWords(step)) {
      unsent.set(agent, addStep(unsent.get(agent) ?? [], step))
      sendTimer ??= setTimeout(() => ((sendTimer = undefined), sendWords()), 300)
      return
    }
    sendWords(agent)
    o.onStep?.(agent, step)
  }
  const guard = o.checkCalls === false ? undefined : o.sdk.guard
  // why the workers' commands run without the sandbox the owner asked for: this machine had none when serve started,
  // or its tool stopped working since
  let noSandboxWhy = o.noSandbox?.why
  // a machine that can't sandbox the workers is told of once, on the board and in the log
  const sandbox = o.sandbox
    ? workerSandboxes({
        ...o.sandbox,
        log,
        onNoSandbox: (agentId, why) => {
          log(`workers are not sandboxed on this machine: ${why}`)
          onStep(agentId, { kind: 'status', text: noSandboxText(why) })
          noSandboxWhy = why
          ref.host?.ui.refresh()
        },
      })
    : undefined
  /** What limits the agents in this session, for the Settings page and the Guide. */
  const safety = (): PanelSafety => ({
    toolList: o.toolList !== false,
    checkCalls: o.checkCalls !== false,
    undoCheck: o.undoCheck !== false,
    sandbox: noSandboxWhy !== undefined ? 'none' : o.sandbox ? 'on' : 'off',
    ...(noSandboxWhy !== undefined ? { sandboxWhy: noSandboxWhy } : {}),
    writable: [...(o.sandbox?.write ?? o.noSandbox?.write ?? [])],
  })
  const initializedSdks = new Set<Sdk>([o.sdk])
  const leadAgentId = (o.agents?.id ?? o.sdk.name).toLowerCase()
  const sdkForId = (id?: string): Sdk | undefined => {
    const clean = id?.trim().toLowerCase()
    if (!clean || clean === leadAgentId || clean === o.sdk.name.toLowerCase()) return o.sdk
    const resolved = o.sdkFor?.(clean)
    if (resolved) initializedSdks.add(resolved)
    return resolved
  }
  const agents = sdkAgents({
    sdk: o.sdk,
    ...(o.workerAgents ? { workerAgents: o.workerAgents } : {}),
    ...(o.workerModel ? { workerModel: o.workerModel } : {}),
    leadModel: () => lead.choice().model?.id ?? o.leadModel,
    sdkFor: sdkForId,
    ...(o.home ? { home: o.home } : {}),
    onEnd: (agentId, end) => agentFinished(ref.host!, agentId, end),
    onTool: async (agentId, tool, input) => answerText(tool, await toolCall(ref.host!, toolName(tool), agentId, input)),
    onStep,
    ...(o.undoCheck === false ? {} : { handBack: (agentId: string) => handBackNote(ref.host!, agentId) }),
    log,
    ...(o.checkCalls === false ? {} : { guardFor: (chosenSdk, agentId, dir) => chosenSdk.guard?.({ host: ref.host!, dir, agentId }) }),
    ...(sandbox ? { sandbox } : {}),
    ...(o.toolList === false ? { toolList: false } : {}),
  })
  const leadTools = (): Record<string, SdkTool> =>
    Object.fromEntries(
      TOOLS().map(d => [
        d.name,
        {
          description: d.description,
          inputSchema: d.inputSchema as Record<string, unknown>,
          execute: async (input: Record<string, unknown>) => {
            const said = answerText(d.name, await toolCall(ref.host!, toolName(d.name), undefined, input))
            // org-mem is a file of its own, not in the published view: the panel reads it again on a redraw
            if (d.name === 'orgmem') redraw()
            return said
          },
        },
      ]),
    )
  // the lead loads the project's settings (AGENTS.md, rules, skills, MCP servers) and the plugins', never the user's
  // own: the user's hooks are for their editor's agents and don't run on it
  const lead = leadChat({
    sdk: o.sdk,
    cwd: o.root,
    model: o.leadModel ?? o.sdk.defaultModel,
    tools: leadTools,
    guide: () => leadGuideText(ref.host!),
    meanwhile: meanwhileForPrompt,
    // the lead's words still waiting go first, so its answer has all it said
    onEvent: e => (sendWords(LEAD_AGENT), o.onLead?.(e)),
    onStep: s => onStep(LEAD_AGENT, s),
    // routine board lines held while the owner's turn was open go now, as one update
    onTurnEnd: () => ref.host && leadTurnEnded(ref.host),
    settings: ['project', 'plugins'],
    ...(guard ? { guard: call => guard({ host: ref.host!, dir: o.root })(call) } : {}),
    ...(o.leadSession ? { saved: o.leadSession } : {}),
  })
  const base = nodeHost({ root: o.root, agents, say: line => log(line), ...(o.sessionId ? { sessionId: o.sessionId } : {}), ...(o.pluginRoot ? { pluginRoot: o.pluginRoot } : {}) })
  // the board panel: the published view in memory, and the panel's view of it handed on after each publish; the
  // changed files of each task in review are read with git once per change of the task, and a checker's saved
  // report once (it doesn't change after)
  const project = o.root.split('/').filter(Boolean).pop() ?? o.root
  let published: SymccView = emptyView()
  let shown = panelView(published as PaneView, { project, dir: S.N.dir, name: S.N.name, nowMs: Date.now() })
  const changes = new Map<string, { at: string; files: DiffFile[] }>()
  const checkers = new Map<string, string>()
  // T-1953: the done tasks' merged changes (engine's mergedChanges, which keeps its answers): the newest done tasks', and
  // any other a task page asked for (merged-read)
  const merged = new Map<string, Awaited<ReturnType<typeof mergedChanges>>>()
  const mergedWanted = new Set<string>()
  const readMerged = async (tasks: readonly BoardTask[]) => {
    const done = tasks.filter(t => hasMergedChanges(t)).sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
    const read = done.filter((t, i) => i < MERGED_READ || mergedWanted.has(t.id))
    const got = await Promise.all(read.map(t => mergedChanges(ref.host!, t, { editor: true }).then(c => [t.id, c] as const, () => null)))
    merged.clear()
    for (const g of got) if (g) merged.set(g[0], g[1])
  }
  // the role and task type files as last read, and the engine's lists (S.roles, S.kinds) they were read with: read
  // again only once the engine has loaded them again (it does after each change to one)
  let defs: { roles: DefLists<RoleDef>; kinds: DefLists<KindDef>; of: readonly [RoleDef[], KindDef[]] } | undefined
  const defLists = async () => {
    if (defs && defs.of[0] === S.roles && defs.of[1] === S.kinds) return defs
    const roles = await roleLists(ref.host!)
    const rolesOf = S.roles
    const kinds = await kindLists(ref.host!)
    defs = { roles, kinds, of: [rolesOf, S.kinds] }
    return defs
  }
  const agentsHere: AgentChoice = o.agents ?? { id: o.sdk.name.toLowerCase(), name: o.sdk.name }
  const draw = async () => {
    const v = published as PaneView
    await reviewDiffs(ref.host!, v.tasks ?? [], changes)
    await readMerged((v.tasks ?? []) as BoardTask[])
    for (const t of v.tasks ?? []) {
      const c = checkerOf(t)
      if (!c || checkers.has(c.file)) continue
      const text = await ref.host!.fs.read(join(o.root, c.file)).catch(() => null)
      if (text !== null) checkers.set(c.file, text)
    }
    const orgMem = await orgMemNow(ref.host!).catch(() => undefined)
    const lists = await defLists().catch(err => void log(`couldn't read the roles and task types: ${(err as Error).message}`))
    const settings = lists
      ? panelSettings(v, {
          roles: lists.roles,
          kinds: lists.kinds,
          pluginRoot: ref.host!.plugin.root,
          root: S.root || o.root,
          workspace: workspaceNow(),
          safety: safety(),
          agents: agentsHere,
          ...(o.workerAgentChoice ? { workerAgents: o.workerAgentChoice } : {}),
        })
      : undefined
    const rawScouts = new Map((v.scouts ?? []).map(s => [s.name, s]))
    // each scout's recent runs, for its page (the runs history Claude Code's scout page shows)
    const scoutRuns = await panelScoutRuns(ref.host!, v).catch(() => undefined)
    const baseView = panelView(v, { project, dir: S.N.dir, name: S.N.name, nowMs: Date.now(), changes: Object.fromEntries([...changes].map(([id, c]) => [id, c.files])), ...(orgMem ? { orgMem } : {}), checkers: Object.fromEntries(checkers), merged: Object.fromEntries(merged), ...(scoutRuns ? { scoutRuns } : {}) })
    const scouts = baseView.scouts.map(s => {
      const raw = rawScouts.get(s.name)
      return raw?.agents ? { ...s, agents: raw.agents } : s
    })
    shown = { ...baseView, scouts, ...(settings ? { settings } : {}) }
    // the whole view (MBs on a big board) goes to each surface only when it changed: on an idle board only nowMs,
    // which no surface reads, differs from one 30 s redraw to the next
    const text = JSON.stringify({ ...shown, nowMs: 0 })
    if (text === lastSent) return
    lastSent = text
    o.onView?.(shown)
  }
  let lastSent = ''
  let drawing: Promise<void> = Promise.resolve()
  const redraw = () => void (drawing = drawing.then(draw).catch(err => log(`couldn't draw the board panel: ${(err as Error).message}`)))
  const memo = { opened: '', tab: '', scout: '' }
  // the page the board panel opens at next: the Settings page when the engine has just switched its view to settings
  // (/<name>-settings), which it does right before it opens the panel
  let opensAt: BoardPage | undefined
  const panel: PanelValues = {
    readOpened: async () => memo.opened,
    updateOpened: async change => (memo.opened = change(memo.opened)),
    readTab: async () => memo.tab,
    updateTab: async change => {
      memo.tab = change(memo.tab)
      opensAt = memo.tab === 'settings' ? 'settings' : undefined
      return memo.tab
    },
    readScoutOpen: async () => memo.scout,
    updateScoutOpen: async change => (memo.scout = change(memo.scout)),
    readView: async () => published,
    updateView: async change => {
      published = change(published)
      redraw()
    },
  }
  const host: Host = {
    ...base,
    ...(o.clock ? { clock: o.clock } : {}),
    features: o.features ?? CURSOR_FEATURES,
    ...(o.webBind ? { webBind: o.webBind } : {}),
    lead: { send: (text, how) => lead.send(text, 'symcc', how), usage: async () => ({}) },
    ui: {
      ...noUi,
      toast: text => o.onToast?.(text),
      status: text => o.onStatus?.(text),
      log: text => log(text),
      refresh: redraw,
      open: async () => {
        const page = opensAt
        opensAt = undefined
        o.onOpen?.(page)
        return { isPlaced: true }
      },
      panel,
    },
  }
  // what a waiting task shows depends on the time too (a merge that just ended, a lane that has been merged a while)
  const ticks = host.clock.every(30_000, redraw)
  const command = async (name: string, args = '', how: CommandRun = {}) => (await runCommand(host, name, args, how))?.text ?? `/${name} is not one of ${S.N.name}'s commands`
  /** Why the owner can't change the board here now, in the words the engine's slash commands answer then, or nothing. */
  const ownerRefusal = async (): Promise<string | undefined> => {
    if (!(await findRoot(host))) return startingText()
    await refreshFresh(host)
    if (S.fresh) return notSetUpAnswer(S.N.name)
    return load(host).then(
      () => undefined,
      (err: Error) => `${err.message} Then try again.`,
    )
  }
  /** A change of a project as the owner made it: not ok with the engine's refusal, else its words, which the lead hears as of the owner's other settings (ownerSettings). */
  const projectChanged = (r: { error: string } | { text: string }): OwnerAnswer => {
    if ('error' in r) return { ok: false, text: r.error }
    noteForLead(`The owner changed the settings: ${brief(r.text)}`)
    return { ok: true, text: r.text }
  }
  /** What saveSettings did with a project as the owner, in the lead's settings tool's words. */
  const projectSaved = async (input: Record<string, unknown>) => {
    const r = await saveSettings(host, input, 'you')
    return projectChanged(r.error ? { error: r.error } : { text: r.changes.map(c => c.said + c.cut).join('; ') || 'nothing changed' })
  }
  const skills = () => listSkills(o.root, o.home ?? homedir())
  const worktrees = projectWorktrees(host, o.root, () => published.tasks ?? [], () => (published as PaneView).home_branch ?? '', () => Object.values(S.projects))
  const modelsByAgent = new Map<string, Promise<SdkModelInfo[]>>()
  ref.host = host
  useName(host)
  sessionStarting()
  await sessionStart(host)
  let closing: Promise<void> | undefined
  return {
    host,
    agents,
    lead,
    tool: async (name, input) => answerText(name, await toolCall(host, toolName(name), undefined, input)),
    command,
    async message(text, images, queue, run = {}) {
      const how = { ...(images?.length ? { images } : {}), ...(queue ? {} : { urgent: true }) }
      const slash = /^\/([\w.:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim())
      if (slash) {
        const [, name, rest = ''] = slash as unknown as [string, string, string | undefined]
        const answer = await runCommand(host, name, rest, run)
        if (answer?.isTextDisplayOnly) return { said: answer.text }
        const skill = answer ? undefined : (await skills()).find(s => s.name === name)
        if (answer || skill) {
          ownerTyped(text)
          return { sent: await lead.send(answer ? answer.text : skillMessage(skill!, rest.trim()), 'owner', how) }
        }
      }
      ownerTyped(text)
      return { sent: await lead.send(text, 'owner', how) }
    },
    async slash() {
      const listed: { name: string; description: string; argumentHint?: string }[] = COMMANDS(host.features)
      const own = listed.map((c): SlashItem => ({ name: c.name, description: c.description, kind: 'symcc', ...(c.argumentHint ? { hint: c.argumentHint } : {}) }))
      const taken = new Set(own.map(c => c.name))
      const mine = (await skills()).filter(k => !taken.has(k.name)).map((k): SlashItem => ({ name: k.name, description: k.description, kind: 'skill', scope: k.scope, ...(k.argumentHint ? { hint: k.argumentHint } : {}) }))
      return [...own, ...mine]
    },
    models: (agentId?: string) => {
      const clean = agentId?.trim().toLowerCase() ?? ''
      const key = !clean || clean === leadAgentId || clean === o.sdk.name.toLowerCase() ? '' : clean
      const cached = modelsByAgent.get(key)
      if (cached) return cached
      const target = key ? sdkForId(key) : o.sdk
      const listed = (target?.models?.() ?? Promise.resolve([])).catch(err => {
        if (modelsByAgent.get(key) === listed) modelsByAgent.delete(key)
        throw err
      })
      modelsByAgent.set(key, listed)
      return listed
    },
    forgetModels: () => void modelsByAgent.clear(),
    view: () => shown,
    steps: () => Object.fromEntries(steps),
    act: async (task, action, text) => {
      const c = actionCommand(S.N.name, task, action, text)
      const said = await command(c.command, c.args)
      if (action !== 'show-changes') return said
      // the summary, then each changed file's own diff, as one text the extension opens beside the board
      const files = changes.get(task)?.files ?? []
      const each = await Promise.all(files.map(f => command(c.command, `${task} diff ${f.file}`)))
      return [said, ...each].join('\n\n')
    },
    // T-2122: an answer the board didn't take (the task still waits on the same question) is an error, so the page says
    // so in red and keeps the text, instead of a plain note under a question that stays
    answer: async (id, text) => {
      const ask = async () => (/^t-?\d+$/i.test(id) ? (await load(host).catch(() => undefined))?.tasks.find(t => t.id === id.toUpperCase().replace(/^T-?/, 'T-')) : undefined)
      const before = await ask()
      const said = (await answerCommand(host, `${S.N.name}-answer`, `${id} ${text}`)).text
      const after = before?.status === 'waiting' ? await ask() : undefined
      if (after?.status === 'waiting' && JSON.stringify(after.ask) === JSON.stringify(before?.ask)) throw new Error(said)
      return said
    },
    mode: mode => command(`${S.N.name}-settings`, `mode ${mode}`),
    runScout: name => command(`${S.N.name}-scout`, name),
    forget: (n, key) => command(`${S.N.name}-settings`, `orgmem delete ${n} ${key}`),
    async setting({ name, value }) {
      const info = settingInfo(name)
      if (info?.name !== name) return { ok: false, text: `There is no setting called ${name}; settings are: ${SETTING_NAMES.join(', ')}` }
      const typed = String(Array.isArray(value) ? value.join('\n') : value ?? '').trim() || (info.kind === 'sets' ? 'none' : '')
      const args = `${name} ${typed}`
      const asked = parseSettingsCommand(args, S.N.name)
      if (asked.kind === 'bad') return { ok: false, text: asked.message }
      const no = await ownerRefusal()
      if (no) return { ok: false, text: no }
      return { ok: true, text: await command(`${S.N.name}-settings`, args) }
    },
    async def({ noun, name, action, fields = {} }) {
      if (noun !== 'role' && noun !== 'kind') return { ok: false, text: `there are roles and task types, not ${String(noun)}` }
      if (!DEF_ACTIONS.includes(action)) return { ok: false, text: `unknown action "${String(action)}": use ${DEF_ACTIONS.join(', ')}` }
      if (action === 'save' && fields.description !== undefined && !fields.description.trim()) return { ok: false, text: `description is missing: say in a few words what ${noun === 'role' ? 'the role is for' : 'this task type is'}` }
      const no = await ownerRefusal()
      if (no) return { ok: false, text: no }
      const given = defInput(noun, name, fields, noun === 'role' ? defNamed(S.roles, name)?.tools : undefined)
      // add starts from the template a new one gets on the boards (as /<name>-settings role|type NAME add), save is one edit
      const input = action === 'add' ? { action, name, ...(noun === 'role' ? NEW_ROLE_TEMPLATE : NEW_KIND_TEMPLATE), ...given } : action === 'save' ? { action: 'edit', name, ...given } : { action, name }
      const r = noun === 'role' ? await changeRole(host, input) : await changeKind(host, input)
      if (r.ok) await publish(host, await load(host))
      return r
    },
    async project({ action, name, path, testSets }) {
      const no = await ownerRefusal()
      if (no) return { ok: false, text: no }
      const project = String(name ?? '').trim()
      const tests = testSets ? testSets.map(s => ({ name: s.name, ...(s.when?.length ? { when: [...s.when] } : {}), commands: [...s.commands] })) : undefined
      // a taken name is refused, as addProject refuses it; the lead's settings tool would move that project instead
      if (action === 'add' && project && projectNames().includes(project)) return projectChanged(await addProject(host, project, path ?? '', tests))
      if (action === 'add') return projectSaved({ ...(project ? { project } : {}), path: path ?? '', ...(tests ? { test_sets: tests } : {}) })
      if (action === 'path') return projectSaved({ project, path: path ?? '' })
      if (action === 'remove') return projectSaved({ project, remove: true })
      if (action === 'tests') return projectSaved({ project, test_sets: tests ?? [] })
      return { ok: false, text: `unknown action "${String(action)}": use add, path, tests or remove` }
    },
    async scoutSet({ name, field, value }) {
      if (!SCOUT_FIELDS.includes(field)) return { ok: false, text: `a scout's ${String(field)} can't be set: set ${SCOUT_FIELDS.join(', ')}` }
      if (!SCOUT_FILE_NAME.test(name)) return { ok: false, text: scoutFileNameError(name) }
      const v = String(value ?? '').trim()
      const none = field === 'agents' || field === 'model' || field === 'projects' || field === 'cron' ? 'none' : ''
      const args = field === 'pause' || field === 'resume' || field === 'reset' ? `${name} ${field}` : `${name} ${field} ${v || none}`.trim()
      const asked = parseCommand(`${S.N.name}-scout`, args, S.N.name)
      if (asked?.kind === 'bad') return { ok: false, text: asked.message }
      const no = await ownerRefusal()
      if (no) return { ok: false, text: no }
      const text = await command(`${S.N.name}-scout`, args)
      return { ok: scoutHolds(scoutState.get(name), field, v), text }
    },
    worktrees,
    mergedRead: async task => {
      const t = (published.tasks ?? []).find(x => x.id === task) as BoardTask | undefined
      if (!t || !hasMergedChanges(t)) return
      mergedWanted.add(task)
      redraw()
      await drawing
    },
    diffRef: async (task, file) => mergedDiffRef(ref.host!, (published.tasks ?? []).find(x => x.id === task) as BoardTask | undefined, task, o.root, file),
    quiet: () =>
      (S.startupDone || S.guardOnly) && agents.running() === 0 && !lead.busy() && workers.size === 0 && starting.size === 0 && queuedWorkers.size === 0 && finishing.size === 0 && approving.size === 0 && scoutRuns.size === 0 && checkerRuns.size === 0,
    close: why =>
      (closing ??= (async () => {
        ticks.cancel()
        // a worker start still on its way is waited for, so its task goes back to "todo" instead of staying "doing" (T-652)
        for (const until = Date.now() + 60_000; starting.size > 0 && Date.now() < until; ) await host.clock.sleep(50)
        await stopForQuit(host, why ?? `the ${o.sdk.name} session ended`).catch(() => [] as string[])
        await agents.stopAll()
        await lead.close()
        await Promise.all([...initializedSdks].map(s => s.close?.().catch(err => log(`couldn't stop ${s.name}'s agents: ${(err as Error).message}`))))
        sendWords()
        if (writeTimer) clearTimeout(writeTimer)
        writeSteps()
        await writing
        await sessionEnd(host)
        // T-1691: the log and lead-news appends are not waited on when they start; the process may exit right after close
        await logsWritten(host)
        await leadNewsWritten().catch(() => undefined)
      })()),
  }
}
