// Finds the symcc this extension runs. symcc is installed once, through a harness; the extension only finds that copy:
// symcc.pluginPath when set, else the copies Claude Code, Copilot CLI and OpenCode installed (only those of the harness
// symcc.source names, when it names one). Each copy says its version (.claude-plugin/plugin.json) and the contract its
// serve speaks (editor/serve.json). The newest copy whose contract this extension speaks wins. No vscode here, so the
// host's tests (src/hosts/vscode/tests/find.spec.ts) run it.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { EditorSettings } from '../../contract'

/** An installed symcc: its folder, who installed it, and what the extension runs from it. */
export type Copy = { root: string; from: string; version: string; protocol?: number; serve: string; webview: string }

export type FindFs = { read: (p: string) => string | undefined; list: (p: string) => string[]; real: (p: string) => string | undefined; isFile: (p: string) => boolean }

export const nodeFindFs: FindFs = {
  read: p => {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      return undefined
    }
  },
  list: p => {
    try {
      return readdirSync(p)
    } catch {
      return []
    }
  },
  real: p => {
    try {
      return realpathSync(p)
    } catch {
      return undefined
    }
  },
  isFile: p => {
    try {
      return statSync(p).isFile()
    } catch {
      return false
    }
  },
}

const json = (text: string | undefined): Record<string, unknown> | undefined => {
  if (text === undefined) return undefined
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

export const CLAUDE = 'Claude Code'
export const COPILOT = 'Copilot CLI'
export const OPENCODE = 'OpenCode'
export const SETTING = 'symcc.pluginPath'

/** symcc.source: the harness whose copies the extension runs, or 'auto' for any harness's. */
export type Source = NonNullable<EditorSettings['source']>
export const SOURCES: Readonly<Record<Exclude<Source, 'auto'>, string>> = { 'claude-code': CLAUDE, 'copilot-cli': COPILOT, opencode: OPENCODE }
/** The symcc.source that names harness `from`, when it is one. */
export const sourceOf = (from: string): Exclude<Source, 'auto'> | undefined => (Object.keys(SOURCES) as Exclude<Source, 'auto'>[]).find(s => SOURCES[s] === from)

/** Where each harness keeps its records of symcc and its copies. */
function harnessDirs(env: Record<string, string | undefined>, home: string) {
  return {
    claude: env.CLAUDE_CONFIG_DIR || join(home, '.claude'),
    copilot: env.COPILOT_HOME || join(home, '.copilot'),
    opencodeLink: join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode', 'plugins', 'symcc'),
    opencodeCache: join(home, '.cache', 'opencode', 'npm'),
  }
}

/** The folders each harness installed symcc in, in the order they are looked at. */
export function places(env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): { root: string; from: string }[] {
  const found: { root: string; from: string }[] = []
  const dirs = harnessDirs(env, home)
  // Claude Code: plugins/installed_plugins.json lists each install (one per scope) with its folder
  const installed = obj(json(fs.read(join(dirs.claude, 'plugins', 'installed_plugins.json')))?.plugins)
  for (const [key, list] of Object.entries(installed))
    if (key.split('@')[0] === 'symcc' && Array.isArray(list)) for (const i of list) if (typeof obj(i).installPath === 'string') found.push({ root: obj(i).installPath as string, from: CLAUDE })
  // Copilot CLI: a copy in installed-plugins/<marketplace>/symcc, or a marketplace folder it loads live
  const copilot = dirs.copilot
  for (const market of fs.list(join(copilot, 'installed-plugins'))) if (fs.list(join(copilot, 'installed-plugins', market)).includes('symcc')) found.push({ root: join(copilot, 'installed-plugins', market, 'symcc'), from: COPILOT })
  const settings = json(fs.read(join(copilot, 'settings.json')))
  for (const [name, m] of Object.entries(obj(settings?.extraKnownMarketplaces))) {
    const source = obj(obj(m).source)
    if (source.source !== 'directory' || typeof source.path !== 'string' || obj(settings?.enabledPlugins)[`symcc@${name}`] !== true) continue
    const listed = (obj(json(fs.read(join(source.path, '.github', 'plugin', 'marketplace.json')))).plugins as unknown[] | undefined)?.map(obj).find(p => p.name === 'symcc')
    found.push({ root: typeof listed?.source === 'string' ? resolve(source.path, listed.source) : source.path, from: COPILOT })
  }
  // OpenCode: scripts/install-opencode.sh links plugins/symcc to <clone>/opencode; opencode plugin add keeps a copy
  // in its npm cache, the newest folder being the live one
  const link = fs.real(dirs.opencodeLink)
  if (link) found.push({ root: dirname(link), from: OPENCODE })
  const npm = dirs.opencodeCache
  for (const dir of fs.list(npm).filter(d => d.startsWith('git-symcc-'))) {
    const newest = fs
      .list(join(npm, dir))
      .filter(n => /^\d+$/.test(n))
      .sort((a, b) => Number(b) - Number(a))[0]
    if (newest) found.push({ root: join(npm, dir, newest, 'node_modules', 'symcc'), from: OPENCODE })
  }
  return found
}

/**
 * Whether copy `c` is one its harness keeps in a folder of its own, which the harness's update replaces (Claude Code's
 * plugin cache, Copilot CLI's installed-plugins, OpenCode's npm cache), rather than a folder it loads as it is, such as
 * a clone.
 */
export function harnessKeeps(c: Copy, env: Record<string, string | undefined>, home: string): boolean {
  const dirs = harnessDirs(env, home)
  const inside = (dir: string) => {
    const r = relative(dir, c.root)
    return !!r && r.split(/[\\/]/)[0] !== '..' && !isAbsolute(r)
  }
  return c.from === CLAUDE || (c.from === COPILOT && inside(join(dirs.copilot, 'installed-plugins'))) || (c.from === OPENCODE && inside(dirs.opencodeCache))
}

/** Whether Copilot CLI knows symcc's marketplace already: its settings.json lists the marketplaces added to it. */
export const copilotKnowsSymcc = (env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): boolean =>
  obj(json(fs.read(join(harnessDirs(env, home).copilot, 'settings.json')))?.extraKnownMarketplaces).symcc !== undefined

/** What a folder holds: its version, and its serve's contract number (none before symcc shipped editor/). */
export function describe(root: string, from: string, fs: FindFs = nodeFindFs): Copy | undefined {
  const version = json(fs.read(join(root, '.claude-plugin', 'plugin.json')))?.version
  if (typeof version !== 'string') return undefined
  const protocol = json(fs.read(join(root, 'editor', 'serve.json')))?.protocol
  const serve = join(root, 'editor', 'serve.mjs')
  return { root, from, version, ...(typeof protocol === 'number' && fs.isFile(serve) ? { protocol } : {}), serve, webview: join(root, 'editor', 'webview') }
}

/** The clone an extension in development runs from: its src/hosts/vscode/dist/engine.mjs and its own webview build. */
export function devCopy(extensionPath: string, protocol: number, fs: FindFs = nodeFindFs): Copy | undefined {
  const root = resolve(extensionPath, '..', '..', '..', '..')
  const c = describe(root, 'this clone (development)', fs)
  const serve = join(root, 'src', 'hosts', 'vscode', 'dist', 'engine.mjs')
  return c && fs.isFile(serve) ? { ...c, protocol, serve, webview: join(extensionPath, 'dist') } : undefined
}

/** -1, 0 or 1 as version `a` is older than, the same as or newer than `b` (numbers compared part by part). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[^\d]+/).filter(Boolean).map(Number)
  const pb = b.split(/[^\d]+/).filter(Boolean).map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1
  return 0
}

/** The contracts this extension speaks. */
export type Speaks = { low: number; high: number }

/** Why the extension runs no copy: none on this machine, too old or too new, a pluginPath or a source with none, or the editor's Node. */
export type Problem = { kind: 'none' | 'old' | 'new' | 'path' | 'source' | 'node'; text: string }
/** The copy to run, or why there is none; `top` is the copy the problem names. */
export type Choice = { copy?: Copy; problem?: Problem; copies: Copy[]; top?: Copy }

const UPDATE: Record<string, string> = {
  [CLAUDE]: 'claude plugin marketplace update symcc && claude plugin update symcc@symcc',
  [COPILOT]: 'copilot plugin marketplace update symcc && copilot plugin update symcc@symcc',
  [OPENCODE]: 'opencode plugin update (or git pull in the clone you linked)',
  [SETTING]: 'git pull in that folder',
}

/** Whether this extension can run copy `c`, and when it can't, whether the copy is too old or too new for it and why. */
export function fit(c: Copy, speaks: Speaks): { kind: 'fits' | 'old' | 'new'; why: string } {
  if (c.protocol === undefined) return { kind: 'old', why: 'it has no editor files yet' }
  if (c.protocol >= speaks.low && c.protocol <= speaks.high) return { kind: 'fits', why: '' }
  const range = speaks.low === speaks.high ? `${speaks.high}` : `${speaks.low} to ${speaks.high}`
  return { kind: c.protocol > speaks.high ? 'new' : 'old', why: `it speaks protocol ${c.protocol}, and the extension speaks ${range}` }
}

/** The newest copy whose contract fits; when none fits, why, from the newest copy. */
export function choose(copies: readonly Copy[], speaks: Speaks): Choice {
  const newest = (list: readonly Copy[]) => list.reduce<Copy | undefined>((best, c) => (!best || compareVersions(c.version, best.version) > 0 ? c : best), undefined)
  const copy = newest(copies.filter(c => fit(c, speaks).kind === 'fits'))
  if (copy) return { copy, copies: [...copies] }
  const top = newest(copies)
  if (!top) return { copies: [] }
  const f = fit(top, speaks)
  if (f.kind === 'new') return { copies: [...copies], top, problem: { kind: 'new', text: `symcc ${top.version} from ${top.from} is newer than this extension: ${f.why}. Update the symcc extension.` } }
  return { copies: [...copies], top, problem: { kind: 'old', text: `symcc ${top.version} from ${top.from} is too old for this extension: ${f.why}. Update symcc: ${UPDATE[top.from] ?? 'install a newer symcc'}.` } }
}

/** Whether folders `a` and `b` are the same one, links followed. */
export const samePlace = (a: string, b: string, fs: FindFs = nodeFindFs): boolean => (fs.real(a) ?? resolve(a)) === (fs.real(b) ?? resolve(b))

/** The harness that installed folder `root`: the one whose copy is there, of `copies` (the harnesses' copies on this machine). */
export const harnessAt = (root: string, copies: readonly Copy[], fs: FindFs = nodeFindFs): string | undefined => copies.find(c => samePlace(c.root, root, fs))?.from

/**
 * The copy to run as the settings say, from the copies the harnesses installed on this machine (`all`): the folder in
 * symcc.pluginPath (`path`) when one is set, named for the harness that installed it when one did; else the newest
 * that fits from the harness symcc.source names, or from any harness for 'auto'.
 */
export function pick(all: readonly Copy[], path: string, source: Source, speaks: Speaks, fs: FindFs = nodeFindFs): Choice {
  if (path) {
    const c = describe(path, harnessAt(path, all, fs) ?? SETTING, fs)
    return c ? choose([c], speaks) : { copies: [], problem: { kind: 'path', text: `symcc.pluginPath is ${path}, which holds no symcc (no .claude-plugin/plugin.json there).` } }
  }
  const from = source === 'auto' ? undefined : SOURCES[source]
  const copies = from ? all.filter(c => c.from === from) : all
  if (from && !copies.length) return { copies: [], problem: { kind: 'source', text: `symcc.source is ${from}, but ${from} has no symcc on this machine.` } }
  const chosen = choose(copies, speaks)
  return chosen.copy || chosen.problem ? chosen : { ...chosen, problem: { kind: 'none', text: 'symcc is not installed on this machine yet: install it with Claude Code, Copilot CLI or OpenCode, then look again.' } }
}

/**
 * What choosing copy `c` (of `all`, the copies the harnesses installed) keeps: its harness as symcc.source, with
 * symcc.pluginPath cleared, when the harness keeps the copy in a folder its updates replace or that harness's source
 * picks this copy anyway; else its folder as symcc.pluginPath.
 */
export function choiceFor(c: Copy, all: readonly Copy[], speaks: Speaks, env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): { source?: Source; pluginPath: string } {
  const source = sourceOf(c.from)
  const first = source && pick(all, '', source, speaks, fs).copy
  return source && (harnessKeeps(c, env, home) || (first && samePlace(first.root, c.root, fs))) ? { source, pluginPath: '' } : { pluginPath: c.root }
}

/** What the picker says of copy `c`: in use (`inUse`), too old or newer than the extension and why, or nothing when it fits. */
export function stateOf(c: Copy, speaks: Speaks, inUse: boolean): string {
  if (inUse) return 'In use'
  const f = fit(c, speaks)
  return f.kind === 'old' ? `Too old for this extension: ${f.why}` : f.kind === 'new' ? `Newer than this extension: ${f.why}` : ''
}

/** Folder `path` with the home folder `home` written ~, as the editor writes paths on `platform` (not on Windows). */
export const tilde = (path: string, home: string, platform: string): string => (platform !== 'win32' && home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path)

/**
 * What the owner is told when symcc.safety.sandbox is on (`wanted`) and the copy that runs, from `from`, is from before
 * the sandbox: such a serve takes no notice of --sandbox on, and its ready line `ready` says nothing of it. Nothing when
 * the setting is off, or serve heard it (it then says itself when it can't sandbox).
 */
export function sandboxUnheard(wanted: boolean, ready: { version: string; sandbox?: boolean }, from: string): string | undefined {
  if (!wanted || typeof ready.sandbox === 'boolean') return undefined
  return `symcc.safety.sandbox is on, but symcc ${ready.version}${from ? ` from ${from}` : ''} is from before the sandbox: its workers' shell commands run without it. Update symcc: ${UPDATE[from] ?? 'install a newer symcc'}.`
}

/**
 * What the owner is told when safety switches are off (`off`: toolList, checkCalls, undoCheck) and the copy that runs,
 * from `from`, is from before them: such a serve takes no notice of --tool-list, --check-calls and --undo-check and
 * keeps all three on, and its ready line `ready` has no safety. Nothing when every switch is on, or serve heard them.
 */
export function safetyUnheard(off: readonly string[], ready: { version: string; safety?: object }, from: string): string | undefined {
  if (!off.length || (ready.safety && typeof ready.safety === 'object')) return undefined
  const names = off.map(k => `symcc.safety.${k}`)
  const named = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${named} ${names.length === 1 ? 'is' : 'are'} off, but symcc ${ready.version}${from ? ` from ${from}` : ''} is from before ${names.length === 1 ? 'that switch and keeps it' : 'those switches and keeps them'} on. Update symcc: ${UPDATE[from] ?? 'install a newer symcc'}.`
}

/**
 * What the owner is told when they set model providers of their own (`set.providers`) or a Cursor API key
 * (`set.cursorKey`) and the copy that runs, from `from`, is from before them: such a serve takes no notice of the
 * models line, and its ready line `ready` has no models. Nothing when neither is set, or serve takes them.
 */
export function modelsUnheard(set: { providers: boolean; cursorKey: boolean }, ready: { version: string; models?: boolean }, from: string): string | undefined {
  if ((!set.providers && !set.cursorKey) || ready.models === true) return undefined
  const what = [set.providers ? 'model providers of your own (symcc.providers)' : '', set.cursorKey ? 'a Cursor API key' : ''].filter(Boolean).join(' and ')
  const runs = set.providers ? 'its agents run only on their own models' : 'its Cursor agents use CURSOR_API_KEY or your saved Cursor login instead'
  return `You set ${what}, but symcc ${ready.version}${from ? ` from ${from}` : ''} doesn't take ${set.providers ? 'model providers' : 'that key'} yet: ${runs}. Update symcc: ${UPDATE[from] ?? 'install a newer symcc'}.`
}

/** The Node serve needs: 22.13 or newer, for node:sqlite (the Cursor SDK's). */
export const NODE_NEEDED = '22.13'
export const nodeFits = (version: string): boolean => compareVersions(version, NODE_NEEDED) >= 0

/** The editor's own ripgrep, for the Cursor agents' search tool (Cursor's, then VS Code's newer and older layouts). */
export function editorRipgrep(appRoot: string, platform: string, arch: string, fs: FindFs = nodeFindFs): string | undefined {
  const rg = platform === 'win32' ? 'rg.exe' : 'rg'
  const modules = join(appRoot, 'node_modules')
  return [
    join(modules, '@cursor', `ripgrep-${platform}-${arch}`, 'bin', rg),
    join(modules, '@vscode', 'ripgrep-universal', 'bin', `${platform}-${arch}`, rg),
    join(modules, '@vscode', 'ripgrep', 'bin', rg),
    join(`${modules}.asar.unpacked`, '@vscode', 'ripgrep', 'bin', rg),
  ].find(p => fs.isFile(p))
}
