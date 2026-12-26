// symcc in VS Code and Cursor: a client of the symcc you installed with a harness. It finds that copy (./find.ts), runs
// its serve (./engine.ts) for the first workspace folder, and shows its board webview twice: as a panel (an editor tab)
// and in the sidebar. It passes the webview's messages to serve and back without reading them, and does what only the
// editor can (../../contract.ts EditorAction): files, diffs, terminals, windows, confirms, notices, the status bar and
// the badge. With no copy that fits, the sidebar shows how to install or update symcc instead.
import * as vscode from 'vscode'
import * as path from 'node:path'
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { Engine } from './engine'
import { CLAUDE, COPILOT, NODE_NEEDED, OPENCODE, SETTING, SOURCES, choiceFor, choose, compareVersions, describe, devCopy, editorRipgrep, fit, harnessAt, harnessKeeps, modelsUnheard, nodeFits, pick, places, safetyUnheard, samePlace, sandboxUnheard, sourceOf, stateOf, tilde, type Copy, type Problem, type Source } from './find'
import { COMMAND, REPO, cloneSteps, installSteps, notFound, onPath, shellLine, updateSteps, type Steps } from './update'
import { CHECK_EVERY_MS, latestSource, latestVersion, nodeFetchText, updateState } from './latest'
import type { ToWebview } from '../../protocol'
import { editorSettingValue, editorSettings, isEditorSettingKey } from './editor-settings'
import { CURSOR_KEY, KEPT, addressProblem, editorModels, keyIdProblem, keptIds, modelIdsOf, modelsLine, placeholderAt, providersToWrite, secretId, secretName, suggestedId, suggestedName, takenIds, templateProvider, withProvider } from './models'
import { PROTOCOL, type BoardPage, type EditorAction, type EngineState, type ExtensionToWebview, type Provider, type ReadyEvent, type Surface } from '../../contract'
import { PROVIDER_TEMPLATES, providerIdProblem, providersFrom } from '../../providers'
import { LAN_WARNING } from '../../../web/web-front'
import { bindSlot, startWebBind, type WebBind } from '../../../web/web-bind'

/** Text serve shows read-only (a diff, an agent's session): closing it never asks to save. */
const TEXT_SCHEME = 'symcc-text'
/** A file as it was where a worktree is compared from (the left side of its diff). */
const BASE_SCHEME = 'symcc-base'
/** The contracts this extension speaks. */
const SPEAKS = { low: 1, high: PROTOCOL }
/** The button that opens the picker of which symcc to use. */
const CHOOSE = 'Choose another symcc…'

/** How long serve waits for the keys to be read from the secret storage before it starts without them (they follow). */
const KEYS_WAIT_MS = 5000

/** The safety switches (symcc.safety.<name>, on by default) and the option serve turns each one off with. */
const SWITCHES = [
  ['toolList', '--tool-list'],
  ['checkCalls', '--check-calls'],
  ['undoCheck', '--undo-check'],
] as const

export function activate(ctx: vscode.ExtensionContext) {
  const folder = vscode.workspace.workspaceFolders?.[0]
  const out = vscode.window.createOutputChannel('symcc', { log: true })
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50)
  status.command = 'symcc.open'
  ctx.subscriptions.push(out, status)

  const conf = () => vscode.workspace.getConfiguration('symcc')
  // serve is a separate Node process, so the editor's own proxy handling never reaches it
  const http = () => vscode.workspace.getConfiguration('http')
  const proxy = () => conf().get<string>('proxy')?.trim() || http().get<string>('proxy')?.trim() || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || ''
  const serveEnv = (): Record<string, string> => {
    const p = proxy()
    out.appendLine(`proxy: ${p ? p.replace(/\/\/[^@/]*@/, '//***@') : 'none'}`)
    const rg = process.env.CURSOR_RIPGREP_PATH ? undefined : editorRipgrep(vscode.env.appRoot, process.platform, process.arch)
    const no = (http().get<string[]>('noProxy') ?? []).join(',') || process.env.NO_PROXY || process.env.no_proxy || ''
    // T-1988: this extension does the web-bind action (/symcc-web bind)
    return { SYMCC_EDITOR_WEB_BIND: '1', ...(rg ? { CURSOR_RIPGREP_PATH: rg } : {}), ...(p ? { HTTPS_PROXY: p, https_proxy: p, HTTP_PROXY: p, http_proxy: p, ...(no ? { NO_PROXY: no, no_proxy: no } : {}) } : {}) }
  }
  const serveArgs = (): string[] => {
    const agents = conf().get<string>('agents')?.trim()
    const workerAgents = conf().get<string>('workerAgents')?.trim()
    const lead = conf().get<string>('leadModel')
    const worker = conf().get<string>('workerModel')
    const state = ctx.storageUri?.fsPath
    // machine settings (package.json): a project's own settings can't turn the sandbox off or open folders in it
    const listed = conf().get<unknown>('safety.sandboxWritable')
    const writable = Array.isArray(listed) ? listed.filter((f): f is string => typeof f === 'string' && !!f.trim()).map(f => f.trim()) : []
    const sandbox = conf().get<boolean>('safety.sandbox') === true ? ['--sandbox', 'on', ...(writable.length ? ['--sandbox-writable', writable.join(path.delimiter)] : [])] : []
    const off = SWITCHES.filter(([name]) => conf().get<unknown>(`safety.${name}`) === false).flatMap(([, option]) => [option, 'off'])
    // the providers and their keys come on stdin (the engine's first line), never here: this line is logged
    return [...(agents ? ['--agents', agents] : []), ...(workerAgents ? ['--worker-agents', workerAgents] : []), ...(lead ? ['--lead-model', lead] : []), ...(worker ? ['--worker-model', worker] : []), ...(state ? ['--state-dir', state] : []), ...sandbox, ...off, '--models', 'stdin']
  }
  // the keys of the owner's providers and the Cursor API key by id, as the editor's secret storage holds them: read
  // before serve first starts, then kept as they change, since serve gets them first thing on stdin
  const keys = new Map<string, string>()
  let keysRead = false
  let keysReading = Promise.resolve()
  const providersSetting = () => conf().get<unknown>('providers')
  /**
   * What the extension tells the board's webview of itself: its version, its settings, the workspace's folders with the
   * one serve runs for first, the symcc it runs, and the owner's providers with which ids have a key (never a key).
   */
  const editorInfo = (): ExtensionToWebview => {
    const served = folder?.uri.fsPath
    const folders = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath).filter(f => f !== served)
    const symcc = copy && { version: copy.version, from: copy.from, root: copy.root }
    return {
      type: 'editor',
      version: String(ctx.extension.packageJSON.version ?? ''),
      settings: editorSettings(key => conf().get<unknown>(key)),
      folders: served ? [served, ...folders] : folders,
      ...(symcc ? { symcc } : {}),
      models: editorModels(providersSetting(), keys.keys()),
    }
  }

  const pluginPath = () => conf().get<string>('pluginPath')?.trim() ?? ''
  const source = (): Source => editorSettings(key => conf().get<unknown>(key)).source ?? 'auto'
  // the settings the copy was last looked for with: written back the same, they restart nothing
  let lookedWith = ''
  const choiceNow = () => `${pluginPath()}\n${source()}`

  // the symcc copy serve runs from, or why there is none; `top` is the copy a problem names, and `machine` every copy
  // the harnesses installed
  let copy: Copy | undefined
  let problem: Problem | undefined
  let top: Copy | undefined
  let machine: Copy[] = []
  // the copy runs from this clone in development: a look again finds only it
  let devRun = false
  const find = () => {
    const setting = pluginPath()
    const from = source()
    lookedWith = choiceNow()
    const dev = !setting && ctx.extensionMode === vscode.ExtensionMode.Development ? devCopy(ctx.extensionPath, PROTOCOL) : undefined
    machine = places(process.env, homedir()).flatMap(p => describe(p.root, p.from) ?? [])
    const chosen = dev ? choose([dev], SPEAKS) : pick(machine, setting, from, SPEAKS)
    for (const c of dev ? [dev] : [...machine, ...chosen.copies.filter(c => !machine.includes(c))]) out.appendLine(`found symcc ${c.version} from ${c.from} (${c.protocol === undefined ? 'no editor files' : `protocol ${c.protocol}`}): ${c.root}`)
    if (!dev && !setting && from !== 'auto') out.appendLine(`symcc.source is ${from}: only the copies ${SOURCES[from]} installed count`)
    copy = chosen.copy
    problem = chosen.problem
    top = chosen.top
    devRun = !!dev
    if (copy && !conf().get<string>('nodePath') && !nodeFits(process.versions.node))
      problem = { kind: 'node', text: `symcc needs Node ${NODE_NEEDED} or newer, and this editor runs Node ${process.versions.node}. Update the editor, or set symcc.nodePath to a newer Node.` }
    out.appendLine(copy && !problem ? `using symcc ${copy.version} from ${copy.from}: ${copy.root}` : `not starting symcc: ${problem?.text}`)
    void vscode.commands.executeCommand('setContext', 'symcc.found', !!copy && !problem)
    void vscode.commands.executeCommand('setContext', 'symcc.problem', problem?.kind ?? '')
    return { copy, problem }
  }
  /** Says once why serve can't run, with a button for the next step (no copy at all shows in the sidebar too). */
  const tellProblem = () => {
    if (!problem) return
    const s = source()
    const harness = s === 'auto' ? '' : SOURCES[s]
    const next: Record<Problem['kind'], string[]> = { old: ['Update it', CHOOSE], new: ['Update the extension', CHOOSE], none: ['Install symcc…'], source: [`Install with ${harness}`, CHOOSE], path: [CHOOSE], node: [] }
    if (problem.kind === 'none') void vscode.commands.executeCommand('symcc.setup.focus')
    void vscode.window.showWarningMessage(problem.text, ...next[problem.kind], ...(problem.kind === 'none' ? [] : ['Show the log'])).then(pick => {
      if (pick === 'Update it') return update(top)
      if (pick === 'Update the extension') return showExtension()
      if (pick === 'Install symcc…') return install()
      if (pick === `Install with ${harness}`) return install(harness)
      if (pick === CHOOSE) return chooseSymcc()
      if (pick) out.show()
    })
  }
  const fromWhere = () => (copy ? `symcc ${copy.version} from ${copy.from}` : '')

  // T-1847: the version where the copy in use updates from (`latestFor`: that copy's folder), looked at on start and every 6 hours
  let latest: string | undefined
  let latestFor = ''
  /** The copy a restart would run now: the newest that fits (the harness may have installed one since), or the same folder read again. */
  const installedNow = (): Copy | undefined => {
    if (!copy) return undefined
    const again = describe(copy.root, copy.from)
    const picked = devRun ? undefined : pick(places(process.env, homedir()).flatMap(p => describe(p.root, p.from) ?? []), pluginPath(), source(), SPEAKS).copy
    return [again, picked].filter((c): c is Copy => !!c).sort((a, b) => compareVersions(b.version, a.version))[0]
  }
  /** What the board's Update button says now (nothing while no copy runs). */
  const updateNow = (): Extract<ToWebview, { type: 'symcc-update' }> => ({
    type: 'symcc-update',
    update: copy && !problem ? updateState(copy, installedNow(), latestFor === copy.root ? latest : undefined) : null,
  })
  /** Looks where the copy in use updates from (saying nothing on any error), then tells the open pages. */
  const checkLatest = async () => {
    const c = copy
    if (!c || problem) return
    const v = await latestVersion(latestSource(c, process.env, homedir()), nodeFetchText())
    if (copy !== c) return
    latest = v
    latestFor = c.root
    if (v) out.appendLine(`symcc ${v} is where symcc ${c.version} from ${c.from} updates from`)
    post(updateNow())
  }
  /** Tells the open pages again; a copy not looked for yet is looked for. */
  const tellUpdate = () => {
    post(updateNow())
    if (copy && latestFor !== copy.root) void checkLatest()
  }

  let panel: vscode.WebviewPanel | undefined
  let side: vscode.WebviewView | undefined
  // T-1986: the web board this window serves on its own serve (symcc.webBind), while it runs
  // (T-1992: with its start and stop, so a quick second Open or a Stop during a start leaves no second server)
  const slot = bindSlot<WebBind>()
  unbind = () => slot.stop().then(() => undefined)
  // where the board panel goes once its page is up (the sidebar or serve opened it at a page)
  let panelGo: ExtensionToWebview | undefined
  // the status bar item and badge serve asked for, shown while it runs
  let served: Extract<EditorAction, { do: 'status' }> | undefined
  let waiting: (() => void)[] = []
  // the warnings that the symcc running is older than a setting, each shown once in this window (serve restarts often)
  const told = new Set<string>()

  const surfaces = (): [Surface, vscode.Webview | undefined][] => [
    ['panel', panel?.webview],
    ['side', side?.webview],
  ]
  const post = (m: unknown, surface?: Surface) => {
    for (const [s, w] of surfaces()) if (!surface || surface === s) void w?.postMessage(m)
  }

  const drawStatus = (s: EngineState) => {
    status.backgroundColor = undefined
    if (!folder) return void status.hide()
    status.show()
    const where = fromWhere()
    const links = `[Choose…](command:symcc.chooseSymcc)${copy || problem?.kind === 'old' ? ' · [Update](command:symcc.update)' : ''}`
    const tip = (text: string) => {
      const md = new vscode.MarkdownString(`${text}\n\n---\n\n${where ? `${where} · ` : ''}${links}`)
      md.isTrusted = { enabledCommands: ['symcc.chooseSymcc', 'symcc.update'] }
      return md
    }
    if (problem) return void ((status.text = '$(warning) symcc'), (status.tooltip = tip(problem.text)))
    if (s.state === 'starting') return void ((status.text = '$(loading~spin) symcc'), (status.tooltip = tip('symcc is starting')))
    if (s.state === 'failed') return void ((status.text = '$(error) symcc'), (status.tooltip = tip(s.text ?? 'symcc stopped')), (status.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground')))
    if (s.state === 'stopped' || !served) return void ((status.text = 'symcc'), (status.tooltip = tip('Open the symcc board')))
    status.text = served.text
    status.tooltip = tip(served.tooltip)
    if (served.tone === 'warning') status.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground')
  }
  const drawBadge = () => {
    const n = engine.state.state === 'ready' ? (served?.needs ?? 0) : 0
    if (side) side.badge = n ? { value: n, tooltip: `${n} thing${n === 1 ? ' needs' : 's need'} you` } : undefined
  }
  const boardInView = () => (panel?.visible && panel.active) || side?.visible

  // read-only text from serve, by its tab's path
  const texts = new Map<string, string>()
  const textChanged = new vscode.EventEmitter<vscode.Uri>()

  /** Does what serve asked of the editor. */
  async function editor(a: EditorAction) {
    if (a.do === 'open-file') {
      const uri = vscode.Uri.file(a.path)
      if (a.folder) return void (await vscode.commands.executeCommand('revealInExplorer', uri))
      const at = a.line ? new vscode.Position(a.line - 1, 0) : undefined
      return void (await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside, preview: true, ...(at ? { selection: new vscode.Range(at, at) } : {}) }))
    }
    if (a.do === 'show-text') {
      const uri = vscode.Uri.from({ scheme: TEXT_SCHEME, path: `/${a.name}` })
      texts.set(uri.path, a.content)
      textChanged.fire(uri)
      let doc = await vscode.workspace.openTextDocument(uri)
      if (doc.languageId !== a.language) doc = await vscode.languages.setTextDocumentLanguage(doc, a.language)
      return void (await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true }))
    }
    if (a.do === 'diff') {
      const base = vscode.Uri.from({ scheme: BASE_SCHEME, path: `/${a.file}`, query: JSON.stringify({ dir: a.dir }) })
      if (a.gone) return void (await vscode.window.showTextDocument(base, { viewColumn: vscode.ViewColumn.Beside, preview: true }))
      return void (await vscode.commands.executeCommand('vscode.diff', base, vscode.Uri.file(path.join(a.dir, a.file)), a.title, { viewColumn: vscode.ViewColumn.Beside, preview: true }))
    }
    if (a.do === 'diff-ref') {
      // T-1953: each side is the file as git has it at a commit (read-only); an added file's left and a deleted one's right are empty
      const side = (ref: string, file: string) => vscode.Uri.from({ scheme: BASE_SCHEME, path: `/${file}`, query: JSON.stringify({ repo: a.repo, ref }) })
      const sides = (f: (typeof a.files)[number]) => [side(f.status === 'added' ? '' : a.before, f.old ?? f.path), side(f.status === 'deleted' ? '' : a.after, f.path)] as const
      if (a.all || a.files.length !== 1) return void (await vscode.commands.executeCommand('vscode.changes', a.title, a.files.map(f => [vscode.Uri.file(path.join(a.repo, f.path)), ...sides(f)])))
      const f = a.files[0]!
      const [left, right] = sides(f)
      const name = f.old && f.old !== f.path ? `${f.old} → ${f.path}` : f.path
      return void (await vscode.commands.executeCommand('vscode.diff', left, right, `${name} (${a.title})`, { viewColumn: vscode.ViewColumn.Beside, preview: true }))
    }
    if (a.do === 'terminal') return vscode.window.createTerminal({ name: a.name, cwd: a.cwd }).show()
    if (a.do === 'open-folder') return void (await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(a.path), { forceNewWindow: true }))
    if (a.do === 'reveal') return void (await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(a.path)))
    if (a.do === 'copy') return vscode.env.clipboard.writeText(a.text)
    if (a.do === 'toast') return void vscode.window.setStatusBarMessage(a.text, 6000)
    if (a.do === 'status') {
      served = a
      drawStatus(engine.state)
      return drawBadge()
    }
    if (a.do === 'open-board') return openBoard(a.page, a.task, a.quiet)
    if (a.do === 'notify') {
      if (a.board) {
        // a board in view shows it already
        if (!conf().get<boolean>('notify') || boardInView()) return
        const pick = await vscode.window.showInformationMessage(a.text, 'Open board')
        return pick && openBoard(a.board.page, a.board.task)
      }
      return void (a.level === 'warning' ? vscode.window.showWarningMessage(a.text) : vscode.window.showInformationMessage(a.text))
    }
    if (a.do === 'confirm') {
      // T-1986: with a browser tab open the tabs are asked too, and VS Code's side is a notice code can leave: the first answer wins
      const web = slot.current()
      const browser = web?.confirm(a)
      if (!web || !browser) {
        const pick = await vscode.window.showWarningMessage(a.text, { modal: true, ...(a.detail ? { detail: a.detail } : {}) }, a.button)
        return engine.send({ op: 'confirmed', id: a.id, ok: pick === a.button })
      }
      const ANSWERED = Symbol('answered')
      const pick = await Promise.race([vscode.window.showWarningMessage(a.detail ? `${a.text} ${a.detail}` : a.text, a.button, 'Cancel'), browser.then(() => ANSWERED)])
      if (pick === ANSWERED) return void vscode.window.setStatusBarMessage('symcc: answered in the browser', 6000)
      if (!web.answer(a.id, pick === a.button)) void vscode.window.setStatusBarMessage('symcc: answered in the browser first', 6000)
      return
    }
    if (a.do === 'web-bind') return webBind()
    if (a.do === 'setting') {
      if (typeof a.value !== 'string') return void out.appendLine(`symcc asked to set symcc.${a.key} to ${JSON.stringify(a.value)}, which is no text`)
      // the owner's settings.json may hold anything there
      const now = conf().get<unknown>(a.key)
      // a changed setting restarts serve (onDidChangeConfiguration below); the same one restarts it here
      if (a.value === (typeof now === 'string' ? now.trim() : '')) return void engine.restart()
      return void (await conf().update(a.key, a.value, vscode.ConfigurationTarget.Global))
    }
  }

  /** Says once in this window each of `unheard` (what the symcc running took no notice of), with Update it. */
  const tellUnheard = (unheard: (string | undefined)[]) => {
    for (const u of unheard) {
      if (!u) continue
      out.appendLine(u)
      if (told.has(u)) continue
      told.add(u)
      void vscode.window.showWarningMessage(u, 'Update it', 'Show the log').then(pick => (pick === 'Update it' ? update() : pick && out.show()))
    }
  }
  const modelsWanted = () => ({ providers: providersFrom(providersSetting()).providers.length > 0, cursorKey: keys.has(CURSOR_KEY) })
  // the ready line of the serve that runs, which says whether it takes models lines
  let heard: ReadyEvent | undefined

  const engine = new Engine(
    { root: folder?.uri.fsPath ?? '', serve: () => copy?.serve ?? '', node: () => conf().get<string>('nodePath') || undefined, args: serveArgs, env: serveEnv, first: () => modelsLine(providersSetting(), keys) },
    {
      state: s => {
        if (s.state !== 'ready') served = undefined
        drawStatus(s)
        drawBadge()
        post({ type: 'engine', engine: s } satisfies ExtensionToWebview)
        slot.current()?.state(s)
        if (s.state === 'ready') for (const w of waiting.splice(0)) w()
      },
      ready: r => {
        heard = r
        out.appendLine(`symcc ${r.version} is up, speaking protocol ${r.protocol}${r.sandbox === undefined ? '' : `; the workers' sandbox is ${r.sandbox ? 'on' : 'not possible here'}`}`)
        // an older symcc takes no notice of --sandbox on, keeps every safety switch on and runs no model of the owner's:
        // the owner must not think the workers are sandboxed, that a switch is off, or that their models run
        const off = SWITCHES.filter(([name]) => conf().get<unknown>(`safety.${name}`) === false).map(([name]) => name)
        const from = copy?.from ?? ''
        tellUnheard([sandboxUnheard(conf().get<boolean>('safety.sandbox') === true, r, from), safetyUnheard(off, r, from), modelsUnheard(modelsWanted(), r, from)])
      },
      webview: (m, surface) => {
        post(m, surface)
        slot.current()?.webview(m, surface)
      },
      editor: a => {
        if (a.do !== 'confirm') slot.current()?.editor(a)
        void editor(a).catch(err => out.appendLine(`couldn't ${a.do}: ${(err as Error).message}`))
      },
      log: line => out.appendLine(line),
    },
  )
  /** Starts serve when there is a project and a copy to run (else says why not, when `tell`). */
  const start = (tell = false) => {
    if (!folder || engine.state.state !== 'stopped') return
    if (!copy || problem) return void (tell && tellProblem())
    if (!keysRead) return void keysReading.then(() => start(tell))
    engine.start()
  }
  /** Resolves once serve is up (starting it if it isn't); rejects when it can't start. */
  const up = () =>
    new Promise<void>((resolve, reject) => {
      if (engine.state.state === 'ready') return resolve()
      if (!copy || problem) return reject(new Error(problem?.text ?? 'symcc is not installed'))
      waiting = [...waiting, resolve]
      start()
    })

  /** Writes symcc.`key` in the owner's own settings, as the board's Settings page asked (a setting serve runs with restarts it). */
  async function setEditorSetting(key: unknown, value: unknown) {
    const v = editorSettingValue(key, value)
    if ('why' in v) return out.appendLine(`the board asked to change a setting: ${v.why}`)
    await conf().update(v.key, v.value, vscode.ConfigurationTarget.Global).then(undefined, (err: Error) => void vscode.window.showWarningMessage(`symcc couldn't change symcc.${v.key}: ${err.message}`))
  }

  /** Records in the global state whether `id` has a key kept. */
  const markKept = (id: string, has: boolean) => {
    const ids = new Set(keptIds(ctx.globalState.get(KEPT)))
    if (has === ids.has(id)) return
    if (has) ids.add(id)
    else ids.delete(id)
    void ctx.globalState.update(KEPT, [...ids])
  }
  /** Reads the key of `id` from the secret storage again; resolves with whether it changed. */
  async function readKey(id: string): Promise<boolean> {
    let key: string | undefined
    try {
      key = (await ctx.secrets.get(secretName(id)))?.trim() || undefined
    } catch (err) {
      out.appendLine(`couldn't read the key of ${id} from the editor's secret storage: ${(err as Error).message}`)
      return false
    }
    markKept(id, !!key)
    if (key === keys.get(id)) return false
    if (key) keys.set(id, key)
    else keys.delete(id)
    return true
  }
  /** Tells serve the providers and keys as they are now (one still starting gets them next, one stopped when it starts), or that it doesn't take them. */
  const tellServe = () => {
    const s = engine.state.state
    if (s === 'starting' || (s === 'ready' && heard?.models === true)) engine.send(modelsLine(providersSetting(), keys))
    if (s === 'ready' && heard) tellUnheard([modelsUnheard(modelsWanted(), heard, copy?.from ?? '')])
  }
  const keysChanged = () => {
    post(editorInfo())
    tellServe()
  }
  /** Keeps `key` as the key of `id` in the secret storage, or forgets it (no key); resolves with whether that worked. */
  async function keepKey(id: string, key: string | undefined): Promise<boolean> {
    try {
      await (key ? ctx.secrets.store(secretName(id), key) : ctx.secrets.delete(secretName(id)))
    } catch (err) {
      void vscode.window.showWarningMessage(`symcc couldn't ${key ? 'keep the key in' : 'forget the key from'} the editor's secret storage: ${(err as Error).message}`)
      return false
    }
    markKept(id, !!key)
    if (key) keys.set(id, key)
    else keys.delete(id)
    keysChanged()
    return true
  }
  const providerOf = (id: string) => providersFrom(providersSetting()).providers.find(p => p.id === id)
  /** The key of `id` in the owner's words. */
  const whose = (id: string) => (id === CURSOR_KEY ? 'the Cursor API key' : `the key of ${providerOf(id)?.name ?? id}`)
  /**
   * Asks for the key of `id` (provider `p`, else symcc.providers' provider of that id) in the editor's masked input;
   * undefined when the owner cancelled or gave none. `optional`: the provider may take none, and an empty answer is ''.
   */
  async function askKey(id: string, p: Pick<Provider, 'name' | 'baseUrl'> | undefined = providerOf(id), optional = false): Promise<string | undefined> {
    const kept = "symcc keeps it in the editor's secret storage."
    const key = await vscode.window.showInputBox({
      title: id === CURSOR_KEY ? 'Cursor API key' : `API key of ${p?.name ?? id}`,
      prompt:
        id === CURSOR_KEY
          ? `A key from Cursor's dashboard: Cursor's agents then run on its account, not the one you signed in with. ${kept}`
          : `The key of ${p ? `${p.name} at ${p.baseUrl}` : `provider ${id}`}${optional ? ', if it takes one (leave it empty if not)' : ''}. ${kept}`,
      password: true,
      ignoreFocusOut: true,
    })
    return key === undefined ? undefined : key.trim() || (optional ? '' : undefined)
  }
  /** Asks for the key of `id` and keeps it. */
  async function setKey(id: string) {
    const key = await askKey(id)
    if (key && (await keepKey(id, key))) vscode.window.setStatusBarMessage(`$(key) symcc keeps ${whose(id)} in the editor's secret storage`, 6000)
  }
  async function forgetKey(id: string) {
    if (await keepKey(id, undefined)) vscode.window.setStatusBarMessage(`$(key) symcc forgot ${whose(id)}`, 6000)
  }

  /** Writes symcc.providers as the Settings page asked, when all of it is well formed; else says what isn't and writes nothing. */
  async function setProviders(value: unknown) {
    const v = providersToWrite(value)
    if ('why' in v) return void vscode.window.showWarningMessage(`symcc didn't change symcc.providers: ${v.why}.`)
    await conf()
      .update('providers', v.providers.length ? v.providers : undefined, vscode.ConfigurationTarget.Global)
      .then(undefined, (err: Error) => void vscode.window.showWarningMessage(`symcc couldn't change symcc.providers: ${err.message}`))
    // the page waits for this answer, and the editor says nothing when the value written is the one it had
    post(editorInfo())
  }
  /** Sets the key of `id` as the Settings page asked ("cursor": the Cursor API key), or forgets it (`forget`). */
  function apiKey(id: unknown, forget: boolean) {
    if (typeof id !== 'string' || keyIdProblem(id)) return void out.appendLine('the board asked for a key, but named no provider symcc keeps one for')
    void (forget ? forgetKey(id) : setKey(id))
  }

  /** symcc: Add a model provider…: what serves the models, its address, a short id, a name, its key and its models; then the Settings page. */
  async function addProvider() {
    const picked = await vscode.window.showQuickPick(
      PROVIDER_TEMPLATES.map(t => ({ label: t.label, detail: t.detail, t })),
      { title: 'Add a model provider', placeHolder: 'What serves the models', matchOnDetail: true, ignoreFocusOut: true },
    )
    if (!picked) return
    const t = picked.t
    const title = `Add a model provider: ${t.label}`
    const hole = placeholderAt(t.baseUrl)
    const baseUrl = await vscode.window.showInputBox({
      title,
      prompt: t.type === 'azure' ? "Your Azure OpenAI resource's address" : "Its API's address, up to its version (…/v1 for most servers)",
      value: t.baseUrl,
      ...(hole ? { valueSelection: hole } : {}),
      ignoreFocusOut: true,
      validateInput: addressProblem,
    })
    if (baseUrl === undefined) return
    const taken = takenIds(providersSetting())
    const id = await vscode.window.showInputBox({
      title,
      prompt: 'A short name that never changes: the menus and settings pick its models as <name>/<model>. Lower-case letters, digits and -.',
      value: suggestedId(t, baseUrl, taken),
      ignoreFocusOut: true,
      validateInput: v => providerIdProblem(v.trim(), taken),
    })
    if (id === undefined) return
    const name = await vscode.window.showInputBox({ title, prompt: 'The name the model menus list its models under', value: suggestedName(t, baseUrl), ignoreFocusOut: true })
    if (name === undefined) return
    const draft = templateProvider(t, { baseUrl, id, name, models: [] })
    const key = t.key === 'none' ? '' : await askKey(draft.id, draft, t.key === 'optional')
    if (key === undefined) return
    const models = await vscode.window.showInputBox({
      title,
      prompt: `${t.type === 'azure' ? 'Its deployments' : 'Its models'}, by the names ${t.type === 'azure' ? 'Azure' : 'it'} knows them by, separated by commas. Leave it empty to fetch them on the board's Settings page.`,
      placeHolder: 'model-one, model-two',
      ignoreFocusOut: true,
    })
    if (models === undefined) return
    const p = templateProvider(t, { baseUrl, id, name, models: modelIdsOf(models) })
    const left = providersFrom([p]).problems
    if (left.length) return void vscode.window.showWarningMessage(`symcc didn't add ${p.name}: ${left.join('; ')}.`)
    try {
      await conf().update('providers', withProvider(providersSetting(), p), vscode.ConfigurationTarget.Global)
    } catch (err) {
      return void vscode.window.showWarningMessage(`symcc couldn't add ${p.name} to symcc.providers: ${(err as Error).message}`)
    }
    if (key) await keepKey(p.id, key)
    if (copy && !problem) openBoard('settings', 'models')
    void vscode.window.showInformationMessage(p.models.length ? `Added ${p.name}: the model menus list its models under its name.` : `Added ${p.name}. Fetch its models on the board's Settings page, under Models.`)
  }

  /** symcc: Set an API key…: the key of a provider, or the Cursor API key, set, replaced or forgotten. */
  async function setApiKey() {
    const { providers } = providersFrom(providersSetting())
    type Item = vscode.QuickPickItem & { id?: string; add?: boolean }
    const has = (id: string) => (keys.has(id) ? 'Has a key' : 'No key')
    const gone = [...keys.keys()].filter(id => id !== CURSOR_KEY && !providers.some(p => p.id === id))
    const items: Item[] = [
      ...providers.map(p => ({ label: p.name, description: has(p.id), detail: p.baseUrl, id: p.id })),
      ...gone.map(id => ({ label: id, description: has(id), detail: 'No longer in symcc.providers', id })),
      ...(providers.length ? [] : [{ label: 'Add a model provider…', detail: 'You have none yet', add: true }]),
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      { label: 'Cursor API key', description: has(CURSOR_KEY), detail: "For Cursor's agents: run them on another Cursor account than the one you signed in with", id: CURSOR_KEY },
    ]
    const picked = await vscode.window.showQuickPick(items, { title: 'Set an API key', placeHolder: 'Whose key' })
    if (picked?.add) return addProvider()
    const id = picked?.id
    if (!id) return
    if (keys.has(id)) {
      const what = await vscode.window.showQuickPick(['Replace the key', 'Forget the key'], { title: picked.label, placeHolder: `symcc keeps ${whose(id)} in the editor's secret storage` })
      if (what === 'Forget the key') return forgetKey(id)
      if (what !== 'Replace the key') return
    }
    return setKey(id)
  }
  /** Asks the owner for a folder for webview `to`, which asked with `id`: the reply's text is its full path, '' when cancelled. */
  async function pickFolder(to: vscode.Webview, id: unknown, title: unknown) {
    if (typeof id !== 'number') return
    // a repository the board adds is most often beside the one it runs for
    const near = folder ? vscode.Uri.file(path.dirname(folder.uri.fsPath)) : undefined
    const asked = { canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Choose', title: typeof title === 'string' && title.trim() ? title : 'Choose a folder', ...(near ? { defaultUri: near } : {}) }
    const reply = await vscode.window.showOpenDialog(asked).then(
      (picked): ExtensionToWebview => ({ type: 'reply', id, ok: true, text: picked?.[0]?.fsPath ?? '' }),
      (err: Error): ExtensionToWebview => ({ type: 'reply', id, ok: false, text: err.message }),
    )
    void to.postMessage(reply)
  }

  /** A message from webview `surface`: the few that are the editor's are done here, the rest go to serve unread. */
  function fromWebview(m: { type?: unknown; page?: BoardPage; task?: string; id?: unknown; key?: unknown; value?: unknown; title?: unknown; providers?: unknown; provider?: unknown; forget?: unknown }, surface: Surface, from: vscode.Webview) {
    if (m.type === 'restart') return void restart()
    if (m.type === 'log') return out.show()
    if (m.type === 'open-board') return openBoard(m.page ?? 'now', m.task)
    if (m.type === 'editor-setting') return void setEditorSetting(m.key, m.value)
    if (m.type === 'providers-set') return void setProviders(m.providers)
    if (m.type === 'api-key') return apiKey(m.provider, m.forget === true)
    if (m.type === 'pick-folder') return void pickFolder(from, m.id, m.title)
    if (m.type === 'choose-symcc') return chooseSymcc()
    if (m.type === 'update-symcc') return void update()
    if (m.type === 'open-settings') return void vscode.commands.executeCommand('workbench.action.openSettings', isEditorSettingKey(m.key) ? `symcc.${m.key}` : `@ext:${ctx.extension.id}`)
    if (m.type === 'ready') {
      void from.postMessage({ type: 'engine', engine: engine.state } satisfies ExtensionToWebview)
      void from.postMessage(editorInfo())
      void from.postMessage(updateNow())
      if (panelGo && surface === 'panel') void from.postMessage(panelGo)
      if (surface === 'panel') panelGo = undefined
    }
    engine.send({ op: 'webview', surface, message: m })
  }

  ctx.subscriptions.push(
    textChanged,
    vscode.workspace.registerTextDocumentContentProvider(TEXT_SCHEME, { onDidChange: textChanged.event, provideTextDocumentContent: uri => texts.get(uri.path) ?? '' }),
    vscode.workspace.registerTextDocumentContentProvider(BASE_SCHEME, {
      provideTextDocumentContent: async uri => {
        const q = JSON.parse(uri.query) as { dir?: string; repo?: string; ref?: string }
        if (typeof q.ref === 'string') {
          if (!q.ref || typeof q.repo !== 'string') return ''
          const g = await engine.request({ op: 'git-show', path: q.repo, ref: q.ref, file: uri.path.slice(1) })
          return typeof g.text === 'string' ? g.text : ''
        }
        const a = await engine.request({ op: 'worktree-base', path: q.dir ?? '', file: uri.path.slice(1) })
        return typeof a.text === 'string' ? a.text : ''
      },
    }),
  )

  /** The copy's webview folder, which is all a page may load from. */
  const pageRoot = () => vscode.Uri.file(copy?.webview ?? path.join(ctx.extensionPath, 'dist'))
  const showPage = (webview: vscode.Webview, surface: Surface) => {
    webview.options = { enableScripts: true, localResourceRoots: [pageRoot()] }
    webview.html = boardHtml(webview, pageRoot(), surface)
  }

  function openPanel(quiet = false) {
    if (!copy || problem) return tellProblem()
    if (panel) return panel.reveal(undefined, quiet)
    panel = vscode.window.createWebviewPanel('symcc.board', 'symcc', { viewColumn: vscode.ViewColumn.Active, preserveFocus: quiet }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [pageRoot()] })
    panel.iconPath = vscode.Uri.file(path.join(ctx.extensionPath, 'media', 'symcc.svg'))
    const webview = panel.webview
    showPage(webview, 'panel')
    webview.onDidReceiveMessage(m => fromWebview(m as { type?: unknown }, 'panel', webview))
    panel.onDidDispose(() => (panel = undefined))
    start()
  }
  /** Opens the board panel at `page` (the board at task `task`); a panel still loading goes there once it's up. */
  function openBoard(page?: BoardPage, task?: string, quiet = false) {
    if (page) {
      const go: ExtensionToWebview = { type: 'go', page, ...(task ? { task } : {}) }
      if (panel) void panel.webview.postMessage(go)
      else panelGo = go
    }
    openPanel(quiet)
  }

  // one restart at a time: two at once could start serve from a copy the later one no longer chose
  let restarting = Promise.resolve()
  /**
   * Looks for the copy again and restarts serve from it, after a restart still going; open pages load from the new copy,
   * and stay as they are while none fits. `changed`: only when symcc.pluginPath or symcc.source changed since the last
   * look. `updated`: the copy's files changed, so open pages load again from the same folder too.
   */
  function restart(tell = true, changed = false, updated = false): Promise<void> {
    restarting = restarting
      .catch(() => undefined)
      .then(async () => {
        if (changed && choiceNow() === lookedWith) return
        const was = copy?.webview
        await engine.stop()
        find()
        if (copy && (updated || copy.webview !== was)) {
          if (panel) showPage(panel.webview, 'panel')
          if (side) showPage(side.webview, 'side')
        }
        post(editorInfo())
        tellUpdate()
        drawStatus(engine.state)
        start(tell)
      })
    return restarting
  }

  // while the extension writes symcc.source and symcc.pluginPath, their changes restart nothing: it restarts once after
  let choosing = false
  /** Keeps the owner's choice of copy in symcc.source and symcc.pluginPath ('' clears it), then looks again (`updated`: as restart). */
  async function keep(choice: { source?: Source | undefined; pluginPath: string }, updated = false) {
    choosing = true
    try {
      if (choice.source && choice.source !== source()) await conf().update('source', choice.source === 'auto' ? undefined : choice.source, vscode.ConfigurationTarget.Global)
      if (choice.pluginPath !== pluginPath()) await conf().update('pluginPath', choice.pluginPath || undefined, vscode.ConfigurationTarget.Global)
    } catch (err) {
      void vscode.window.showWarningMessage(`symcc couldn't keep your choice in the settings: ${(err as Error).message}`)
    } finally {
      choosing = false
    }
    await restart(false, false, updated)
  }
  /** Says what runs now, after `done` ("Updated", "Installed"), or why nothing does. */
  const tellRunning = (done = '') => (copy && !problem ? void vscode.window.showInformationMessage(done ? `${done}: using ${fromWhere()}.` : `Using ${fromWhere()}.`) : tellProblem())

  /**
   * Runs `s` as a task in the terminal panel, where the owner sees it, on the machine the copies are on (the remote one
   * in a remote window); resolves with its exit code, undefined when it was stopped.
   */
  function inTerminal(name: string, s: Steps): Promise<number | undefined> {
    const { shell, args, line } = shellLine(s.steps, process.platform)
    out.appendLine(`running in the terminal, in ${s.cwd}: ${line}`)
    // a window with no folder open takes only a Global task
    const task = new vscode.Task({ type: 'symcc', run: name }, folder ?? vscode.TaskScope.Global, name, 'symcc', new vscode.ShellExecution(line, { executable: shell, shellArgs: args, cwd: s.cwd }), [])
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true, showReuseMessage: false }
    const ours = (e: { execution: vscode.TaskExecution }) => e.execution.task === task || e.execution.task.definition.run === name
    return new Promise((resolve, reject) => {
      const subs: vscode.Disposable[] = []
      const end = (then: () => void) => {
        for (const d of subs.splice(0)) d.dispose()
        clearTimeout(late)
        then()
      }
      // the editor drops a task it can't run without a word: one that hasn't started by now never will
      const late = setTimeout(() => end(() => reject(new Error("the editor didn't start it"))), 30_000)
      subs.push(
        vscode.tasks.onDidStartTask(e => ours(e) && clearTimeout(late)),
        vscode.tasks.onDidEndTaskProcess(e => ours(e) && end(() => resolve(e.exitCode))),
        // a task whose process never started ends with no exit code
        vscode.tasks.onDidEndTask(e => ours(e) && setTimeout(() => end(() => resolve(undefined)), 500)),
      )
      vscode.tasks.executeTask(task).then(undefined, (err: Error) => end(() => reject(err)))
    })
  }
  // what runs in the terminal now (one update or install at a time), as a message says it
  let running = ''
  /** Runs `s` in the terminal as task `name` (`doing`: what it does, in the owner's words); says why when it fails. Resolves with whether it worked. */
  async function job(name: string, s: Steps, doing: string): Promise<boolean> {
    if (running) {
      void vscode.window.showInformationMessage(`${running} is still running in the terminal: wait for it to end.`)
      return false
    }
    running = doing
    try {
      const code = await inTerminal(name, s)
      out.appendLine(`${doing}: ${code === undefined ? 'stopped' : `exit code ${code}`}`)
      if (code === 0) return true
      void vscode.window.showWarningMessage(
        code === undefined ? `${doing} stopped before it ended.` : `${doing} failed with exit code ${code}: the terminal shows why. "${notFound(process.platform)}" there usually means ${s.steps[0]?.split(' ')[0]} isn't on this machine's PATH.`,
      )
      return false
    } catch (err) {
      void vscode.window.showErrorMessage(`symcc couldn't run ${s.steps.join(', then ')} in a terminal here: ${(err as Error).message}`)
      return false
    } finally {
      running = ''
    }
  }

  /**
   * Updates copy `c` in the terminal: the copy in use, else the one the problem names. Once that worked, keeps `then`
   * (the choice it was updated for), looks again and says what runs now.
   */
  async function update(c = copy ?? (problem?.kind === 'old' ? top : undefined), then?: { source?: Source | undefined; pluginPath: string }): Promise<void> {
    if (!c) return tellProblem()
    const home = homedir()
    const s = updateSteps(c, process.env, home)
    if ('why' in s) return void vscode.window.showWarningMessage(s.why, CHOOSE).then(pick => pick && chooseSymcc())
    if (!(await job('Update symcc', s, `Updating symcc ${c.version} from ${c.from}`))) return
    // symcc.pluginPath at a folder its harness keeps names the old version's folder now: the harness keeps the choice
    const moved = !then && pluginPath() && harnessKeeps(c, process.env, home) ? sourceOf(c.from) : undefined
    const choice = then ?? (moved ? { source: moved, pluginPath: '' } : undefined)
    await (choice ? keep(choice, true) : restart(false, false, true))
    if (problem?.kind !== 'old' || !top) return tellRunning('Updated')
    const pick = await vscode.window.showWarningMessage(`Updated, but symcc ${top.version} from ${top.from} is still too old for this extension: ${fit(top, SPEAKS).why}. Install a newer symcc, or choose another one.`, 'Install symcc…', CHOOSE, 'Show the log')
    if (pick === 'Install symcc…') return install()
    if (pick === CHOOSE) return chooseSymcc()
    if (pick) out.show()
  }

  /** Opens this extension in the Extensions view, where it updates. */
  const showExtension = () => void vscode.commands.executeCommand('workbench.extensions.search', `@id:${ctx.extension.id}`)

  /** Keeps `choice` and says what runs. */
  async function useChosen(choice: { source?: Source | undefined; pluginPath: string }) {
    await keep(choice)
    tellRunning()
  }
  /**
   * Uses copy `c`, keeping `choice` (what choosing it writes), and says what runs; one too old to run is offered an update
   * instead, and for one newer than the extension the extension's own.
   */
  async function useCopy(c: Copy, choice: { source?: Source | undefined; pluginPath: string }): Promise<void> {
    const f = fit(c, SPEAKS)
    if (f.kind === 'fits') return useChosen(choice)
    const what = `symcc ${c.version} from ${c.from}`
    if (f.kind === 'new') {
      const pick = await vscode.window.showWarningMessage(`${what} is newer than this extension: ${f.why}. Update the symcc extension.`, 'Update the extension', CHOOSE)
      return pick === CHOOSE ? chooseSymcc() : pick && showExtension()
    }
    const s = updateSteps(c, process.env, homedir())
    const pick = await vscode.window.showWarningMessage(`${what} is too old for this extension: ${f.why}, so it can't run. ${'why' in s ? s.why : 'Update it?'}`, ...('why' in s ? [] : ['Update it']), CHOOSE)
    if (pick === 'Update it') return update(c, choice)
    if (pick === CHOOSE) return chooseSymcc()
  }

  /** Asks for a symcc folder (a clone, or any folder that holds symcc) to run as symcc.pluginPath. */
  async function chooseFolder() {
    const [picked] = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use this symcc', title: 'The symcc folder (a clone, or an installed copy)' })) ?? []
    if (!picked) return
    const c = describe(picked.fsPath, harnessAt(picked.fsPath, machine) ?? SETTING)
    if (!c) return void vscode.window.showErrorMessage(`${picked.fsPath} holds no symcc (no .claude-plugin/plugin.json there).`)
    return useCopy(c, { pluginPath: picked.fsPath })
  }

  /**
   * Asks which symcc to use: Automatic (the newest that fits, from any harness), one of the copies on this machine (each
   * that can be updated from here with an Update button), a folder, or a new install.
   */
  function chooseSymcc() {
    const home = homedir()
    type Item = vscode.QuickPickItem & { act?: () => unknown; copy?: Copy }
    // the folder in symcc.pluginPath, or this clone in development, when it is no harness's
    const own = copy ?? top
    const copies = own && !machine.some(m => samePlace(m.root, own.root)) ? [...machine, own] : machine
    const inUse = (c: Copy) => !!copy && !problem && samePlace(c.root, copy.root)
    const row = (c: Copy): Item => {
      const folder = tilde(c.root, home, process.platform)
      const named = c.from !== SETTING
      const s = updateSteps(c, process.env, home)
      return {
        label: `symcc ${c.version}`,
        description: named ? c.from : folder,
        detail: [stateOf(c, SPEAKS, inUse(c)), named ? folder : ''].filter(Boolean).join(' · ') || undefined,
        buttons: 'why' in s ? [] : [{ iconPath: new vscode.ThemeIcon('sync'), tooltip: 'Update it' }],
        act: () => useCopy(c, choiceFor(c, machine, SPEAKS, process.env, home)),
        copy: c,
      }
    }
    const auto = choose(machine, SPEAKS).copy
    const chosenAuto = !pluginPath() && source() === 'auto'
    const items: Item[] = [
      { label: 'Automatic', description: auto ? `symcc ${auto.version} from ${auto.from}` : 'none fits now', detail: `${chosenAuto ? 'Chosen now · ' : ''}The newest symcc this extension can run, from any harness`, act: () => useChosen({ source: 'auto', pluginPath: '' }) },
      ...(copies.length ? [{ label: 'On this machine', kind: vscode.QuickPickItemKind.Separator }, ...copies.map(row)] : []),
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      { label: 'A folder…', detail: 'A clone, or any folder that holds symcc', act: chooseFolder },
      { label: 'Install symcc…', detail: 'With Claude Code, Copilot CLI or OpenCode, or as a clone', act: () => install() },
    ]
    const qp = vscode.window.createQuickPick<Item>()
    qp.title = 'Which symcc to use'
    qp.items = items
    qp.matchOnDescription = true
    qp.matchOnDetail = true
    const current = chosenAuto ? items[0] : items.find(i => i.copy && inUse(i.copy))
    if (current) qp.activeItems = [current]
    qp.onDidTriggerItemButton(e => {
      qp.hide()
      if (e.item.copy) void update(e.item.copy)
    })
    qp.onDidAccept(() => {
      const picked = qp.selectedItems[0]
      qp.hide()
      void picked?.act?.()
    })
    qp.onDidHide(() => qp.dispose())
    qp.show()
  }

  /** Installs symcc with harness `from` (asked when not given), or clones it into a folder; then says what runs. */
  async function install(from?: string): Promise<void> {
    const home = homedir()
    if (!from) {
      const where = (cmd: string) => `${cmd} ${onPath(cmd, process.env, process.platform) ? 'is on' : 'not found on'} the PATH`
      const harness = (h: string, note = ''): vscode.QuickPickItem & { from?: string } => ({ label: h, description: where(COMMAND[h]!), detail: `${installSteps(h, process.env, home)!.steps.join(', then ')}${note}`, from: h })
      const picked = await vscode.window.showQuickPick(
        [harness(CLAUDE), harness(COPILOT), harness(OPENCODE, ' (OpenCode 2.3 or newer)'), { label: 'A clone in a folder…', description: where('git'), detail: `git clone https://github.com/${REPO}, into a folder you choose` }],
        { title: 'Install symcc with', placeHolder: "A command not found on the editor's PATH may still be on a terminal's" },
      )
      if (!picked) return
      if (!picked.from) return cloneInto()
      from = picked.from
    }
    const s = installSteps(from, process.env, home)
    if (!s || !(await job(`Install symcc with ${from}`, s, `Installing symcc with ${from}`))) return
    await keep({ source: sourceOf(from), pluginPath: '' })
    tellRunning('Installed')
  }
  /** Clones symcc into a folder the owner chooses, and runs that clone (symcc.pluginPath). */
  async function cloneInto(): Promise<void> {
    const [parent] = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Clone symcc here', title: 'The folder to clone symcc into' })) ?? []
    if (!parent) return
    const target = path.join(parent.fsPath, 'symcc')
    if (fs.existsSync(target)) {
      const there = describe(target, SETTING)
      if (!there) return void vscode.window.showErrorMessage(`${target} is there already, and holds no symcc. Choose another folder.`)
      if ((await vscode.window.showInformationMessage(`${target} holds symcc ${there.version} already.`, 'Use it')) !== 'Use it') return
      return useCopy(there, { pluginPath: target })
    }
    if (!(await job('Clone symcc', cloneSteps(parent.fsPath), `Cloning symcc into ${target}`))) return
    await keep({ pluginPath: target })
    tellRunning(`Cloned into ${target}`)
  }

  // the sidebar while no copy fits: package.json's viewsWelcome says what to do
  const setup: vscode.TreeDataProvider<never> = { getTreeItem: () => new vscode.TreeItem(''), getChildren: () => [] }
  ctx.subscriptions.push(
    vscode.window.registerTreeDataProvider('symcc.setup', setup),
    vscode.window.registerWebviewViewProvider(
      'symcc.side',
      {
        resolveWebviewView(v) {
          side = v
          showPage(v.webview, 'side')
          v.webview.onDidReceiveMessage(m => fromWebview(m as { type?: unknown }, 'side', v.webview))
          v.onDidDispose(() => side === v && (side = undefined))
          drawBadge()
          start()
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  )

  /** T-1986: links of the bound board, with Copy and Open. */
  const tellBound = async (web: WebBind, lead: string) => {
    const urls = web.urls()
    const pick = await vscode.window.showInformationMessage(`${lead}\n${urls.join('\n')}${web.warning ? `\n${web.warning}` : ''}`, 'Copy', 'Open')
    if (pick === 'Copy') await vscode.env.clipboard.writeText(urls.join('\n'))
    if (pick === 'Open') await vscode.env.openExternal(vscode.Uri.parse(web.url))
  }
  /** T-1986: serves the web board on this window's own serve: the browser shows and continues this chat. */
  async function webBind() {
    if (!folder) return void vscode.window.showWarningMessage('symcc: open a folder first.')
    if (!copy || problem) return tellProblem()
    const root = folder.uri.fsPath
    const at = copy
    const start = async (): Promise<WebBind | undefined> => {
      const LOCAL = 'This machine only'
      const LAN = 'Also phone on Wi-Fi'
      const how = await vscode.window.showQuickPick(
        [
          { label: LOCAL, detail: 'Only browsers on this computer can open it.' },
          { label: LAN, detail: LAN_WARNING },
        ],
        { title: 'symcc: Open this chat on the web', placeHolder: 'Who can open the board?' },
      )
      if (!how) return undefined
      const page = await fs.promises.readFile(path.join(at.root, 'src', 'hosts', 'web', 'page.html'), 'utf8').catch(() => undefined)
      if (page === undefined) {
        void vscode.window.showWarningMessage(`symcc: the symcc in use (${at.version}) has no web board; update it.`, 'Update').then(p => p && update())
        return undefined
      }
      await up()
      return startWebBind({
        root,
        page,
        webview: at.webview,
        local: how.label === LOCAL,
        engine: { state: () => engine.state, send: line => engine.send(line) },
        editorInfo,
        restart: () => restart(),
        replacing: i => void vscode.window.showInformationMessage(`symcc: replacing the web board /symcc-web started (pid ${i.pid}) with this window's.`),
        log: line => out.appendLine(`web: ${line}`),
      })
    }
    try {
      const got = await slot.bind(start)
      if (!got) return
      if (!got.fresh) return void tellBound(got.web, 'The web board of this chat is at:')
      out.appendLine(`web board bound to this window: ${got.web.urls().join(' ')}`)
      void tellBound(got.web, 'This chat is on the web (it stops when this window closes):')
    } catch (err) {
      void vscode.window.showWarningMessage(`symcc couldn't open this chat on the web: ${(err as Error).message}`)
    }
  }
  /** T-1986: stops the web board this window serves (/symcc-web stop never signals the editor); T-1992: a start under way is waited for, then stopped. */
  async function webStop() {
    if (!(await slot.stop())) return void vscode.window.showInformationMessage('symcc: this window serves no web board.')
    void vscode.window.showInformationMessage('symcc: the web board stopped.')
  }

  ctx.subscriptions.push(
    vscode.commands.registerCommand('symcc.webBind', () => webBind()),
    vscode.commands.registerCommand('symcc.webStop', () => webStop()),
    { dispose: () => void slot.stop() },
    vscode.commands.registerCommand('symcc.open', () => openPanel()),
    vscode.commands.registerCommand('symcc.worktrees', () => openBoard('trees')),
    vscode.commands.registerCommand('symcc.message', async () => {
      if (!copy || problem) return tellProblem()
      const text = await vscode.window.showInputBox({ prompt: 'Message the symcc lead', placeHolder: 'What do you want done next?' })
      if (!text?.trim()) return
      start()
      engine.send({ op: 'say', text })
    }),
    vscode.commands.registerCommand('symcc.init', async () => {
      if (!copy || problem) return tellProblem()
      openPanel()
      const said = await up()
        .then(() => engine.request({ op: 'command', name: 'symcc-init', args: '' }))
        .then(
          a => (typeof a.text === 'string' ? a.text : ''),
          err => (err as Error).message,
        )
      void vscode.window.showInformationMessage(said.split('\n')[0] ?? said)
    }),
    vscode.commands.registerCommand('symcc.restart', () => restart()),
    vscode.commands.registerCommand('symcc.showLog', () => out.show()),
    vscode.commands.registerCommand('symcc.findPlugin', async () => {
      await restart(false)
      tellRunning()
    }),
    vscode.commands.registerCommand('symcc.update', () => update()),
    vscode.commands.registerCommand('symcc.install', () => install()),
    vscode.commands.registerCommand('symcc.choosePlugin', () => chooseFolder()),
    vscode.commands.registerCommand('symcc.chooseSymcc', () => chooseSymcc()),
    vscode.commands.registerCommand('symcc.addProvider', () => addProvider()),
    vscode.commands.registerCommand('symcc.setApiKey', () => setApiKey()),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('symcc')) post(editorInfo())
      // serve takes the providers live: changing them restarts nothing
      if (e.affectsConfiguration('symcc.providers')) tellServe()
      if (e.affectsConfiguration('symcc.nodePath')) return void restart()
      if (['symcc.pluginPath', 'symcc.source'].some(k => e.affectsConfiguration(k))) return void (choosing || restart(true, true))
      const again = ['symcc.agents', 'symcc.workerAgents', 'symcc.leadModel', 'symcc.workerModel', 'symcc.proxy', 'http.proxy', 'symcc.safety'].some(k => e.affectsConfiguration(k))
      if (again && engine.state.state !== 'stopped') void engine.restart()
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => post(editorInfo())),
    // a key set or forgotten in another window, or by this one
    ctx.secrets.onDidChange(e => {
      const id = secretId(e.key)
      if (id && !keyIdProblem(id)) void readKey(id).then(changed => changed && keysChanged())
    }),
    { dispose: () => void engine.stop() },
  )

  // only the ids the global state lists and the providers' are read: an owner with neither has no secret read
  const reading = Promise.all([...new Set([...keptIds(ctx.globalState.get(KEPT)), ...providersFrom(providersSetting()).providers.map(p => p.id)])].map(readKey))
  keysReading = Promise.race([reading, new Promise(r => setTimeout(r, KEYS_WAIT_MS))]).then(() => void (keysRead = true))
  void reading.then(() => keysChanged())
  find()
  drawStatus(engine.state)
  if (problem && problem.kind !== 'none') tellProblem()
  // T-1847: whether a newer symcc is out, now and every 6 hours (an installed newer copy is seen on each look too)
  void checkLatest()
  const checking = setInterval(() => void checkLatest(), CHECK_EVERY_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(checking) })
  // a project where symcc was set up starts serve with the window; elsewhere it starts when the board opens
  if (folder && fs.existsSync(path.join(folder.uri.fsPath, '.symcc'))) start()
}

/** T-1986: closes this window's web board as the window goes (VS Code waits for it a little; the port closes anyway). */
let unbind: (() => Promise<void> | undefined) | undefined

export function deactivate() {
  return unbind?.()
}

/** The webview's page: the copy's built script and styles, codicons, and a content policy that allows nothing else. */
function boardHtml(webview: vscode.Webview, root: vscode.Uri, surface: Surface): string {
  const uri = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...p))
  const nonce = Array.from({ length: 32 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.charAt(Math.floor(Math.random() * 62))).join('')
  const csp = [`default-src 'none'`, `img-src ${webview.cspSource} data:`, `style-src ${webview.cspSource}`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`].join('; ')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('codicons', 'codicon.css')}">
<link rel="stylesheet" href="${uri('webview.css')}">
<title>symcc</title>
</head>
<body data-surface="${surface}">
<div id="root"></div>
<script nonce="${nonce}" src="${uri('webview.js')}"></script>
</body>
</html>`
}
