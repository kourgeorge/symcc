// The board's serve side: what the panel and the sidebar show besides the board view (the lead chat and its timeline,
// each agent's steps, the lead's model and mode, the account's models, the slash commands, a network problem), what
// their presses do, and what serve asks of the editor (./contract.ts EditorAction). The webview's messages come here
// through the extension unread (./protocol.ts FromWebview); an answer goes back to the surface that asked.
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import type { BoardPage, EditorAction, Provider, Surface } from './contract'
import type { LeadChatOptions, LeadChoice, LeadEvent } from './lead'
import type { AgentChoice, ChatImage, ChatItem, FromWebview, LeadSettings, ModelInfo, NetworkProblem, PanelActionId, PanelMode, PanelStep, PanelView, PanelWorktree, SlashItem, ToWebview, WorktreeAction } from './protocol'
import type { CursorSession, OwnerAnswer } from './session'
import type { ProviderCheck } from './provider-check'
import { providersFrom } from './providers'
import { LEAD_AGENT, addStep, readSteps, sessionMarkdown, sessionPath, turnSteps } from './steps'
import { viewShare } from './view-share'
import { S, copyToast, joinedText, messageTasks, parseBoard, safePartsFile, taskCopyText, taskReports } from '../../engine/engine'

/** A lead error that means serve could not reach its agents' servers. */
const NETWORK_ERROR = /network request failed|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|getaddrinfo|socket hang up|proxy/i

/** How many chat lines are kept. */
const CHAT_KEPT = 300
/** where the moment /clear last emptied the chat is kept, next to chat.json */
const CLEARED_FILE = 'chat-cleared.json'
/** A lead answer keeps its turn's newest steps, each at most this long; only the newest answers keep them when saved. */
const TURN_STEPS_KEPT = 120
const STEP_TEXT_KEPT = 4000
const ANSWERS_WITH_STEPS = 40

export const PANEL_ACTIONS: readonly PanelActionId[] = ['approve', 'reject', 'done', 'analyze', 'keep-note', 'ask-more', 'retry', 'run-now', 'drop', 'pause', 'resume', 'show-changes', 'to-todo', 'merge-now']
export const MODES: readonly PanelMode[] = ['paused', 'review', 'auto']

/** The chat as it is saved: no pictures (only how many), the steps of the newest answers only. */
export function savedChat(chat: readonly ChatItem[]): ChatItem[] {
  let withSteps = 0
  return chat
    .slice()
    .reverse()
    .map(c => {
      const { images, steps, tasks: _tasks, ...rest } = c
      const keep = steps && withSteps++ < ANSWERS_WITH_STEPS
      return { ...rest, ...(images?.length ? { pictures: images.length } : {}), ...(keep ? { steps } : {}) }
    })
    .reverse()
}

/** T-1928: the chat as the webview gets it: each message with the tasks it is about (core's messageTasks over `known`, the
 *  board's and the archive's ids), worked out each time it is sent, so old messages get them too; none when it names none. */
export function taggedChat(chat: readonly ChatItem[], known: ReadonlySet<string>): ChatItem[] {
  return chat.map(c => {
    const { tasks: _old, ...rest } = c
    const tasks = messageTasks(c.text, undefined, known)
    return tasks.length ? { ...rest, tasks } : rest
  })
}

/** The status bar item while serve runs, from the board view. */
export function statusOf(v: PanelView): Extract<EditorAction, { do: 'status' }> {
  if (!v.on) return { do: 'status', text: 'symcc: off', tooltip: v.off ?? 'symcc is off in this project', needs: 0 }
  const n = v.counts.needs
  if (n) return { do: 'status', text: `$(bell-dot) symcc: ${n} need${n === 1 ? 's' : ''} you`, tooltip: v.needs.map(x => `**${x.id}** ${x.title}`).join('  \n'), tone: 'warning', needs: n }
  const r = v.counts.running
  return { do: 'status', text: r ? `$(pulse) symcc: ${r} running` : 'symcc', tooltip: r ? v.lanes.map(l => `${l.id} ${l.title}`).join('  \n') : 'Nothing needs you. Open the board', needs: 0 }
}

export type BoardSession = Pick<CursorSession, 'lead' | 'message' | 'slash' | 'models' | 'view' | 'steps' | 'act' | 'answer' | 'mode' | 'runScout' | 'forget' | 'command' | 'worktrees' | 'setting' | 'def' | 'project' | 'scoutSet' | 'mergedRead' | 'diffRef'>

/** What a webview that asks for a folder is told by serve: only the extension can show the editor's folder picker, and one from before it passes the message on. */
export const NO_FOLDER_PICKER = 'Update the symcc extension to pick a folder here.'

export type BoardOptions = {
  /** the session, once it is open */
  session: () => BoardSession
  /** the project folder */
  root: string
  /** whose agents run (what symcc.agents holds), and the choices */
  agents: string
  choices: readonly AgentChoice[]
  /** the proxy serve runs with ('' for none) */
  proxy: string
  /** where the chat and the lead's settings are kept (nowhere when absent) */
  stateDir?: string
  toWebview: (m: ToWebview, surface?: Surface) => void
  editor: (a: EditorAction) => void
  log?: (line: string) => void
  /** whether the owner's own models are known (serve takes no models line, or the first came): a saved lead model is dropped as gone only then */
  modelsKnown?: () => boolean
  /** checks provider `p` for the Settings page: lists its models, or has `model` answer; throws only when it can't check at all */
  checkProvider?: (p: Provider, what: 'models' | 'test', model?: string) => Promise<ProviderCheck>
}

/** T-2138: how a command from a web board's tab runs: the engine's plain `web` flag (and `opens: false`, as before) */
const FROM_WEB = { opens: false, web: true }

export type Board = {
  /** loads what was kept, then tells the session the lead's settings and lists the models and the slash commands */
  start: () => Promise<void>
  /** `web` (T-1999): it came from a web board's tab, which opens a page a command writes itself (none is opened here) */
  fromWebview: (m: FromWebview, surface: Surface, how?: { web?: boolean }) => Promise<void>
  /** the owner's answer to a confirm */
  confirmed: (id: number, ok: boolean) => void
  /** the owner's message to the lead from an editor command */
  say: (text: string) => Promise<string>
  /** T-2023: the extension's note in the chat, with links each on its own line (ExtensionLine "note") */
  note: (text: string, links?: string[], after?: string) => void
  onLead: (e: LeadEvent) => void
  onView: (v: PanelView) => void
  onStep: (agent: string, step: PanelStep) => void
  onToast: (text: string) => void
  /** symcc asks for the board panel, at `page` when it names one */
  onOpen: (page?: BoardPage) => void
  /** the models changed (the owner's own providers did): lists them again for the menus */
  modelsChanged: () => Promise<void>
  /** resolves once what was kept is on disk */
  idle: () => Promise<void>
  /** the lead's agent id, kept beside the chat so the lead goes on with it after a window reload (LeadChatOptions.saved) */
  leadSession: NonNullable<LeadChatOptions['saved']>
}

/**
 * T-2076: file `file`'s part of unified diff `patch` (from its "diff --git" line to the next one), '' when it has none.
 * `file` is named as `git diff --numstat` names it (worktrees.ts parseNumstat): a rename by its new path, a name git
 * quotes ("\303\251.txt") with its quotes.
 */
export function filePatch(patch: string, file: string): string {
  const q = file.startsWith('"')
  const a = q ? `"a/${file.slice(1)}` : `a/${file}`
  const b = q ? `"b/${file.slice(1)}` : `b/${file}`
  const parts = patch.split(/^(?=diff --git )/m).filter(p => p.startsWith('diff --git '))
  const head = (p: string) => p.split('\n', 1)[0]!
  const part = parts.find(p => head(p) === `diff --git ${a} ${b}`) ?? parts.find(p => head(p).endsWith(` ${b}`))
  return part ? `${part.replace(/\n+$/, '')}\n` : ''
}

export function openBoard(o: BoardOptions): Board {
  const s = o.session
  const service = o.choices.find(c => c.id === o.agents)?.name ?? o.agents
  const leadFile = `lead-${o.agents.replace(/[^a-z0-9-]/gi, '_')}.json`
  const leadSessionFile = `lead-session-${o.agents.replace(/[^a-z0-9-]/gi, '_')}.json`
  let chat: ChatItem[] = []
  /** when /clear last emptied the chat: the chat shows no board news from before it */
  let clearedMs = 0
  let busy = false
  // steps of the lead's current turn only, cleared between turns so prior turns never leak into an answer
  let turnLog: PanelStep[] = []
  let lead: LeadSettings = { mode: 'agent' }
  let models: ModelInfo[] = []
  const modelsByAgent = new Map<string, ModelInfo[]>()
  const requestedAgents = new Set<string>()
  let slash: SlashItem[] = []
  let network: NetworkProblem | null = null
  // each agent's newest steps (the lead's under "lead"); the whole sessions are on disk
  let steps: Record<string, PanelStep[]> = {}
  let view: PanelView | undefined
  /** T-2037: what the pages have open, and the view they get of `view` */
  const share = viewShare()
  /** T-1928: the board's and the archive's task ids (the view's taskIds), for the chat's chips */
  let known: ReadonlySet<string> = new Set()
  let status = ''
  const seenNeeds = new Set<string>()
  let firstView = true
  let nextConfirm = 1
  const confirms = new Map<number, (ok: boolean) => void>()

  const post = (m: ToWebview, surface?: Surface) => o.toWebview(m, surface)
  const postChat = (surface?: Surface) => post({ type: 'chat', items: taggedChat(chat, known), busy, ...(clearedMs ? { clearedMs } : {}) }, surface)
  // one write at a time, so the newest is the one kept
  let writing: Promise<void> = Promise.resolve()
  const keep = (file: string, data: unknown) => {
    if (!o.stateDir) return
    const dir = o.stateDir
    const text = JSON.stringify(data)
    writing = writing
      .then(() => mkdir(dir, { recursive: true }))
      .then(() => writeFile(join(dir, file), text))
      .catch(err => o.log?.(`couldn't keep ${file}: ${(err as Error).message}`))
  }
  const kept = async <T>(file: string): Promise<T | undefined> => {
    if (!o.stateDir) return undefined
    return readFile(join(o.stateDir, file), 'utf8').then(
      t => JSON.parse(t) as T,
      () => undefined,
    )
  }
  const confirm = (text: string, button: string, detail?: string) =>
    new Promise<boolean>(resolve => {
      const id = nextConfirm++
      confirms.set(id, resolve)
      o.editor({ do: 'confirm', id, text, button, ...(detail ? { detail } : {}) })
    })

  const addChat = (who: ChatItem['who'], text: string, more: Partial<ChatItem> = {}) => {
    const atMs = Date.now()
    const key = `${atMs}-${chat.length}`
    chat = [...chat, { key, who, text, atMs, ...more }].slice(-CHAT_KEPT)
    keep('chat.json', savedChat(chat))
    postChat()
    return key
  }
  const markChat = (key: string, more: Partial<ChatItem>) => {
    chat = chat.map(x => (x.key === key ? { ...x, ...more } : x))
    keep('chat.json', savedChat(chat))
    postChat()
  }
  const leadTurn = (): Partial<ChatItem> => {
    const turn = turnSteps(turnLog)
      .slice(-TURN_STEPS_KEPT)
      .map(x => (x.text.length > STEP_TEXT_KEPT ? { ...x, text: `…${x.text.slice(-STEP_TEXT_KEPT)}` } : x))
    turnLog = []
    return { ...(turn.length ? { steps: turn } : {}), ...(lead.modelLabel ? { model: lead.modelLabel } : {}) }
  }
  const setNetwork = (n: NetworkProblem | null) => ((network = n), post({ type: 'network', problem: n }))
  const choice = (): Partial<LeadChoice> => ({ model: lead.model, mode: lead.mode })
  const setLead = (next: LeadSettings) => {
    lead = next
    keep(leadFile, lead)
    post({ type: 'lead', settings: lead })
    try {
      s().lead.configure(choice())
    } catch (err) {
      o.log?.(`couldn't set the lead's model: ${(err as Error).message}`)
    }
  }
  /**
   * Sends the owner's message to the lead (into its running turn, or for its next with `queue`); a /command that
   * answered the owner itself adds its answer.
   */
  const sendLead = async (text: string, images: readonly ChatImage[] = [], queue = false, web = false) => {
    const key = addChat('owner', text, images.length ? { images: images.map(i => `data:${i.mimeType};base64,${i.data}`) } : {})
    const a = await s().message(text, images, queue, web ? FROM_WEB : {})
    if (a.sent === 'steered' || a.sent === 'queued') markChat(key, { sent: a.sent })
    if (typeof a.said === 'string') addChat('note', a.said)
    return a.said ?? ''
  }
  /** /clear: stops the lead's running turn, lets go of its conversation, and empties the chat (kept empty too); the chat
   *  then leaves out board news from before this moment (clearedMs, kept too) */
  const clearChat = async () => {
    await s()
      .lead.clear()
      .catch(err => o.log?.(`couldn't clear the lead's conversation: ${(err as Error).message}`))
    chat = []
    turnLog = []
    clearedMs = Date.now()
    keep('chat.json', chat)
    keep(CLEARED_FILE, clearedMs)
    postChat()
  }
  const sendAll = (surface?: Surface) => {
    postChat(surface)
    post({ type: 'network', problem: network }, surface)
    post({ type: 'steps', all: steps }, surface)
    post({ type: 'lead', settings: lead }, surface)
    post({ type: 'agents', list: [...o.choices], current: o.agents }, surface)
    if (models.length) post({ type: 'models', models }, surface)
    for (const [id, list] of modelsByAgent) post({ type: 'agent-models', agents: id, models: list }, surface)
    if (slash.length) post({ type: 'slash', items: slash }, surface)
    const shown = share.now()
    if (shown) post({ type: 'view', view: shown }, surface)
  }

  const notifyNew = (v: PanelView) => {
    const fresh = v.needs.filter(x => !seenNeeds.has(x.id))
    for (const x of v.needs) seenNeeds.add(x.id)
    for (const id of [...seenNeeds]) if (!v.needs.some(x => x.id === id)) seenNeeds.delete(id)
    // the needs there at the start were seen on the board's first draw
    if (firstView || !fresh.length) return
    const first = fresh[0]!
    const text = fresh.length === 1 ? `${first.id} needs you: ${first.title}` : `${fresh.length} things need you, first ${first.id}: ${first.title}`
    o.editor({ do: 'notify', text, board: { page: 'now' } })
  }

  const onView = (full: PanelView) => {
    const { taskIds, ...v } = full
    view = v
    // a new task (or one gone) can change which of the chat's ids are tasks: the chat is sent again with its chips
    const ids = new Set(taskIds ?? [])
    const changed = ids.size !== known.size || [...ids].some(id => !known.has(id))
    known = ids
    if (changed && !firstView) postChat()
    notifyNew(v)
    firstView = false
    const st = statusOf(v)
    const key = JSON.stringify(st)
    if (key !== status) ((status = key), o.editor(st))
    post({ type: 'view', view: share.view(v) })
  }

  /** Reads the project's worktrees and hands them to the page. */
  const sendWorktrees = async () => {
    const atMs = Date.now()
    await s()
      .worktrees.list()
      .then(
        list => post({ type: 'worktrees', list, atMs }),
        err => post({ type: 'worktrees', list: [], atMs, error: (err as Error).message }),
      )
  }

  /** Does `action` on worktree `dir`; answers a word for the owner ('' when what happened shows by itself). `web` (T-2076):
   *  a web board's tab, which has no editor diff: a file's diff comes as text (its part of the worktree's diff). */
  const worktreeAction = async (dir: string, action: WorktreeAction, file?: string, web = false): Promise<string> => {
    const name = basename(dir)
    if (action === 'window') o.editor({ do: 'open-folder', path: dir })
    else if (action === 'terminal') o.editor({ do: 'terminal', cwd: dir, name: `${name} worktree` })
    else if (action === 'reveal') o.editor({ do: 'reveal', path: dir })
    else if (action === 'copy') {
      o.editor({ do: 'copy', text: dir })
      return "Copied the folder's path."
    } else if (action === 'changes') o.editor({ do: 'show-text', name: `${name} changes.diff`, language: 'diff', content: await s().worktrees.diff(dir) })
    else if (action === 'file' && file && web) {
      const text = filePatch(await s().worktrees.diff(dir), file)
      if (!text) throw new Error(`There are no changes git can show for ${file} in ${name}.`)
      o.editor({ do: 'show-text', name: `${name} ${file}.diff`, language: 'diff', content: text })
    } else if (action === 'file' && file) {
      const there = await stat(join(dir, file)).then(
        () => true,
        () => false,
      )
      o.editor({ do: 'diff', dir, file, title: `${file} (${name}: its base ↔ now)`, ...(there ? {} : { gone: true }) })
    } else if (action === 'remove') {
      const w = (await s().worktrees.list()).find((x: PanelWorktree) => x.path === dir)
      if (!w) return `${dir} is not one of this project's worktrees any more.`
      const lose = w.dirty ? ` Its ${w.dirty} uncommitted file${w.dirty === 1 ? '' : 's'} will be lost.` : ''
      if (!(await confirm(`Remove the folder ${w.where}?${lose}`, 'Remove', w.branch ? `Its branch ${w.branch} stays, with its commits.` : undefined))) return ''
      const said = await s().worktrees.remove(dir)
      void sendWorktrees()
      return said
    }
    return ''
  }

  /**
   * Lists the models for the menus. A saved lead model that isn't listed (the account no longer has it, or the owner's
   * provider is gone) goes back to the default, though not while the owner's own models weren't known when the list began.
   */
  const listModels = () => {
    const known = o.modelsKnown?.() ?? true
    return s()
      .models()
      .then(
        list => {
          models = list
          post({ type: 'models', models })
          if (known && lead.model && models.length && !models.some(m => m.id === lead.model!.id)) setLead({ mode: lead.mode })
        },
        err => o.log?.(`couldn't list the models: ${(err as Error).message}`),
      )
  }

  /** Lists the models for another agent SDK (`cursor` | `copilot`) on demand, caching them for Settings pickers. */
  const listAgentModels = (agentId: string, refresh = false) => {
    const clean = agentId.trim().toLowerCase()
    if (!o.choices.some(c => c.id === clean)) return Promise.resolve()
    if (clean === o.agents) {
      if (models.length) post({ type: 'agent-models', agents: clean, models })
      return Promise.resolve()
    }
    requestedAgents.add(clean)
    if (!refresh && modelsByAgent.has(clean)) {
      post({ type: 'agent-models', agents: clean, models: modelsByAgent.get(clean)! })
      return Promise.resolve()
    }
    return s()
      .models(clean)
      .then(
        list => {
          modelsByAgent.set(clean, list)
          post({ type: 'agent-models', agents: clean, models: list })
        },
        err => o.log?.(`couldn't list the models for ${clean}: ${(err as Error).message}`),
      )
  }

  /** Checks a provider for the Settings page: its steps go to the page that asked, the reply says how it ended in a line. */
  const providerCheck = async (m: Extract<FromWebview, { type: 'provider-check' }>, surface: Surface): Promise<string> => {
    if (!o.checkProvider) throw new Error("This symcc can't check a provider.")
    if (m.what !== 'models' && m.what !== 'test') throw new Error(`unknown check: ${String(m.what)}`)
    const { providers, problems } = providersFrom([m.provider])
    const p = providers[0]
    if (!p) throw new Error(problems[0] ?? "symcc can't check that provider.")
    const model = m.what === 'test' ? (m.model?.trim() || p.models[0]?.id) : undefined
    if (m.what === 'test' && !model) throw new Error(`${p.name} has no model to test: add one first.`)
    const r = await o.checkProvider(p, m.what, model)
    post({ type: 'provider-checked', id: m.id, provider: p.id, steps: r.steps, ...(r.models ? { models: r.models } : {}) }, surface)
    const failed = r.steps.find(x => !x.ok)
    return failed ? `${failed.step}: ${failed.text}` : (r.steps.at(-1)?.text ?? '')
  }

  /** Opens a file the lead named: in the project, else in the one worker's folder that has it; at its line. */
  const openFile = async (name: string, line?: number) => {
    const full = name.startsWith('~/') ? join(homedir(), name.slice(2)) : isAbsolute(name) ? name : join(o.root, name)
    let found = (await stat(full).catch(() => null)) ? full : undefined
    if (!found && !isAbsolute(name) && !name.startsWith('~/')) {
      const dir = join(o.root, view?.dir ?? '.symcc', 'worktrees')
      const ids = await readdir(dir).catch(() => [] as string[])
      const there = (await Promise.all(ids.map(async id => ((await stat(join(dir, id, name)).catch(() => null)) ? join(dir, id, name) : null)))).filter((x): x is string => !!x)
      if (there.length === 1) found = there[0]
    }
    if (!found) throw new Error(`There's no ${name} in this project.`)
    if ((await stat(found)).isDirectory()) return o.editor({ do: 'open-file', path: found, folder: true })
    o.editor({ do: 'open-file', path: found, ...(line ? { line } : {}) })
  }

  /** Reads agent `agent`'s saved steps from disk, falling back to what serve has in memory. */
  const loadSessionSteps = async (agent: string): Promise<{ steps: PanelStep[]; source: 'file' | 'memory' | 'empty' }> => {
    const file = join(o.root, sessionPath(view?.dir ?? '.symcc', agent))
    const saved = await readFile(file, 'utf8').then(readSteps, () => [] as PanelStep[])
    if (saved.length) return { steps: saved, source: 'file' }
    const mem = steps[agent] ?? []
    return mem.length ? { steps: mem, source: 'memory' } : { steps: [], source: 'empty' }
  }

  /** Shows agent `agent`'s whole session as raw Markdown in an editor tab. */
  const openSession = async (agent: string, title: string) => {
    const loaded = await loadSessionSteps(agent)
    o.editor({ do: 'show-text', name: `${agent}.md`, language: 'markdown', content: sessionMarkdown(title, loaded.steps) })
  }

  /** Sends agent `agent`'s full session steps back to the webview for the structured session viewer. */
  const readSession = async (m: Extract<FromWebview, { type: 'session-read' }>, surface: Surface): Promise<string> => {
    const loaded = await loadSessionSteps(m.agent)
    post({ type: 'session-data', id: m.id, agent: m.agent, steps: loaded.steps, source: loaded.source }, surface)
    return ''
  }

  /** T-1977: the task page's Copy (Claude Code's y): task `id` as core's taskCopyText, with its latest worker report, on
   *  the clipboard (the editor's, or the web board page's); answers core's copyToast. */
  const copyTask = async (id: string): Promise<string> => {
    const root = S.root || o.root
    const text = await readFile(join(root, S.N.boardFile), 'utf8').catch(() => null)
    if (text === null) throw new Error(`couldn't copy: ${S.N.boardFile} can't be read`)
    const stub = (() => {
      try {
        return (JSON.parse(text) as { tasks?: { id?: unknown; parts?: unknown }[] }).tasks?.find(t => t?.id === id)
      } catch {
        return undefined
      }
    })()
    const partsFile = safePartsFile(stub?.parts) ? stub.parts : null
    const parts = partsFile ? await readFile(join(root, S.N.dir, partsFile), 'utf8').catch(() => null) : null
    const t = parseBoard(joinedText(text, rel => (rel === partsFile ? parts : null))).tasks.find(x => x.id === id)
    if (!t) throw new Error(`${id} is no longer on the board.`)
    const latest = taskReports(t).at(-1)
    const report = latest ? await readFile(join(root, latest.file), 'utf8').catch(() => null) : null
    o.editor({ do: 'copy', text: taskCopyText(t, { roles: S.roles, report }) })
    return copyToast(t.id, { isCopied: true })
  }

  /** T-1976: a file of the project, read for the page (null: outside the project, a folder, or it can't be read). */
  const projectText = async (file: string): Promise<string | null> => {
    try {
      const root = await realpath(o.root)
      const real = await realpath(resolve(root, file))
      if (real !== root && !real.startsWith(root + sep)) return null
      return await readFile(real, 'utf8')
    } catch {
      return null
    }
  }

  const answerOf = async (m: Extract<FromWebview, { id: number }>, surface: Surface, web: boolean): Promise<string> => {
    if (m.type === 'provider-check') return providerCheck(m, surface)
    if (m.type === 'copy-task') return copyTask(m.task)
    if (m.type === 'session-read') return readSession(m, surface)
    if (m.type === 'proxy') {
      const p = m.proxy.trim()
      setNetwork(null)
      o.editor({ do: 'setting', key: 'proxy', value: p })
      return p ? 'symcc restarts with the new proxy.' : 'symcc restarts without a proxy.'
    }
    if (m.type === 'send') return sendLead(m.text, m.images, m.queue, web)
    if (m.type === 'summarize') {
      const said = (await s().lead.summarize()) ?? 'summarizing'
      if (said !== 'summarizing') addChat('note', `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}`)
      return ''
    }
    if (m.type === 'chat-clear') {
      await clearChat()
      return ''
    }
    if (m.type === 'answer') return s().answer(m.need, m.text)
    if (m.type === 'mode') {
      if (!MODES.includes(m.mode)) throw new Error(`unknown mode: ${String(m.mode)}`)
      return s().mode(m.mode)
    }
    if (m.type === 'scout') return s().runScout(m.name)
    if (m.type === 'forget') {
      const note = view?.orgMem.notes.find(x => x.n === m.n)
      if (!note) throw new Error(`Note ${m.n} is gone from organizational memory.`)
      return (await confirm(note.ask, 'Delete', note.text)) ? s().forget(note.n, note.key) : ''
    }
    if (m.type === 'command') return s().command(m.name, m.args ?? '', web ? FROM_WEB : {})
    // T-1976: a report's View in the editor too: a project file's text, read-only (never one outside the project)
    if (m.type === 'read-file') {
      const text = await projectText(m.path)
      if (text === null) throw new Error(`Could not read ${m.path}.`)
      return text
    }
    if (m.type === 'worktree') return worktreeAction(m.path, m.action, m.file, web)
    // T-1953: a done task's merged files: read for its page; opened in the editor's own diff (one file, or all of them)
    if (m.type === 'merged-read') {
      await s().mergedRead(m.task)
      return ''
    }
    // T-2076: a web board's tab has no editor diff: the file's diff (or each file's) as text, from the engine's own
    // per-file diff (/<name>-task T-n diff <file>, as Show changes builds it)
    if (m.type === 'diff-ref' && web) {
      const ref = await s().diffRef(m.task, m.file)
      const files = m.file ? [m.file] : ref.files.flatMap(f => (f.old ? [f.old, f.path] : [f.path]))
      const each = await Promise.all(files.map(f => s().command(`${S.N.name}-task`, `${m.task} diff ${f}`, { opens: false })))
      o.editor({ do: 'show-text', name: m.file ? `${m.task} ${m.file}.diff` : `${m.task} changes.diff`, language: 'diff', content: each.join('\n\n') })
      return ''
    }
    if (m.type === 'diff-ref') {
      o.editor({ do: 'diff-ref', ...(await s().diffRef(m.task, m.file)), ...(m.file ? {} : { all: true }) })
      return ''
    }
    // the Settings page's changes, each as the owner; one that wasn't made answers not ok, with the engine's words
    const made = (a: OwnerAnswer) => {
      if (!a.ok) throw new Error(a.text)
      return a.text
    }
    if (m.type === 'setting') return made(await s().setting(m))
    if (m.type === 'def') return made(await s().def(m))
    if (m.type === 'project') return made(await s().project(m))
    if (m.type === 'scout-set') return made(await s().scoutSet(m))
    if (m.type === 'act') {
      if (!PANEL_ACTIONS.includes(m.action)) throw new Error(`unknown action: ${String(m.action)}`)
      const act = (words?: string) => s().act(m.task, m.action, words ?? '')
      const text = await act(m.text)
      if (m.action === 'show-changes') {
        o.editor({ do: 'show-text', name: `${m.task} changes.diff`, language: 'diff', content: text })
        return ''
      }
      // Run now on a task that waits on unfinished tasks starts nothing and asks first: "T-5 waits on T-3 (running). Start anyway?"
      const waits = m.action === 'run-now' ? /[^\n]*?Start anyway\?/.exec(text)?.[0] : undefined
      if (waits) return (await confirm(waits, 'Start anyway')) ? act('anyway') : `Nothing started; ${m.task} waits its turn.`
      return text
    }
    return ''
  }

  return {
    async start() {
      chat = (await kept<ChatItem[]>('chat.json')) ?? []
      const cleared = await kept<unknown>(CLEARED_FILE).catch(() => undefined)
      clearedMs = typeof cleared === 'number' ? cleared : 0
      lead = (await kept<LeadSettings>(leadFile)) ?? { mode: 'agent' }
      steps = { ...steps, ...s().steps() }
      onView(s().view())
      sendAll()
      try {
        s().lead.configure(choice())
      } catch (err) {
        o.log?.(`couldn't set the lead's model: ${(err as Error).message}`)
      }
      void listModels()
      void s()
        .slash()
        .then(
          items => ((slash = items), post({ type: 'slash', items })),
          () => undefined,
        )
    },
    async fromWebview(m, surface, how = {}) {
      if (m.type === 'ready') return sendAll(surface)
      if (m.type === 'lead-set') return setLead(m.settings)
      if (m.type === 'lead-stop') return void s().lead.stop().catch(() => undefined)
      if (m.type === 'agents-set') return void (m.agents !== o.agents && o.choices.some(c => c.id === m.agents) && o.editor({ do: 'setting', key: 'agents', value: m.agents }))
      if (m.type === 'models-for') return listAgentModels(m.agents)
      if (m.type === 'session') return void openSession(m.agent, m.title).catch(err => o.log?.(`couldn't read the session: ${(err as Error).message}`))
      if (m.type === 'open-file') return void openFile(m.path, m.line).catch(err => o.editor({ do: 'notify', level: 'warning', text: (err as Error).message }))
      if (m.type === 'worktrees') return void sendWorktrees()
      if (m.type === 'get-task' || m.type === 'get-part') {
        const r = share.ask(m, surface)
        if (r.answer) post(r.answer, surface)
        if (r.view) post({ type: 'view', view: r.view })
        return
      }
      // the extension's own, passed on by an extension from before them
      if (m.type === 'editor-setting' || m.type === 'open-settings') return
      if (m.type === 'pick-folder') return post({ type: 'reply', id: m.id, ok: false, text: NO_FOLDER_PICKER }, surface)
      if (!('id' in m)) return
      const reply = (ok: boolean, text: string) => post({ type: 'reply', id: m.id, ok, text }, surface)
      try {
        reply(true, await answerOf(m, surface, how.web === true))
      } catch (err) {
        reply(false, (err as Error).message)
      }
    },
    confirmed(id, ok) {
      confirms.get(id)?.(ok)
      confirms.delete(id)
    },
    say: text => sendLead(text),
    note(text, links = [], after = '') {
      const urls = links.filter(l => /^https?:\/\//i.test(l))
      if (!text.trim() && !urls.length) return
      addChat('note', text, { ...(urls.length ? { links: urls } : {}), ...(after.trim() ? { after } : {}) })
    },
    onLead(e) {
      if (e.type === 'busy') {
        if ((e.busy && !busy) || !e.busy) turnLog = []
        busy = e.busy
        return postChat()
      }
      // the owner's messages are in the chat from when they were sent; symcc's updates aren't shown
      if (e.type === 'message') return
      if (e.type === 'retry') return void addChat('note', e.text)
      if (e.type === 'new-conversation') {
        const m = models.find(x => x.id === e.model)
        return void addChat('note', `The lead starts a new conversation on ${m ? `${m.label}${m.provider ? ` (${m.provider})` : ''}` : e.model}: ${e.why}.`)
      }
      // the rest end the turn, and the chat that has the end says the lead isn't busy: the page shows a turn as running
      // only while busy, so never together with its end
      busy = false
      if (e.type === 'stopped') return addChat('note', 'You stopped the lead.', leadTurn())
      if (e.type === 'summarized') return void addChat('note', 'The lead summarized the chat so far to free its memory. The summary is in its session.')
      if (e.type === 'error' && NETWORK_ERROR.test(e.text)) setNetwork({ text: e.text, proxy: o.proxy, service })
      if (e.type === 'answer' && network) setNetwork(null)
      if (e.type === 'answer') return addChat('lead', e.text, leadTurn())
      addChat('error', e.text, leadTurn())
    },
    onView,
    onStep(agent, step) {
      steps = { ...steps, [agent]: addStep(steps[agent] ?? [], step) }
      if (agent === LEAD_AGENT) turnLog = addStep(turnLog, step)
      post({ type: 'step', agent, step })
    },
    onToast: text => o.editor({ do: 'toast', text }),
    onOpen: page => o.editor({ do: 'open-board', ...(page ? { page } : {}), quiet: true }),
    modelsChanged: async () => {
      await Promise.all([listModels(), ...[...requestedAgents].map(id => listAgentModels(id, true))])
    },
    idle: () => writing,
    leadSession: {
      get: async () => {
        const id = (await kept<{ id?: unknown }>(leadSessionFile))?.id
        return typeof id === 'string' && id ? id : undefined
      },
      set: id => keep(leadSessionFile, id ? { id } : {}),
    },
  }
}