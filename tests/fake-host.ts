// The shared fake Host (T-246): what the tests of symcc's logic (hooks/app/) run on, with no Claude Code
// `$` at all. It is also the model for a new host (an OpenCode plugin, a standalone client): every member a Host has,
// in symcc's words (hooks/host.ts). By default nothing is there: no files, every command answers exit 0 with no output,
// timers never fire, no agents, no screen (but every feature on, as Claude Code has them); the lead's messages and the agents started and messaged are recorded.
// A test gives only the parts its world needs (`parts`), and may change any member afterwards (the Host is a plain
// object: e.g. `w.$.agents.spawn = ...`).
import { type Host, type HostAgent, type HostAgentStart, type HostRunResult, type PanelValues, ALL_FEATURES, SYMCC_WORDS, noUi } from '../hooks/host'
import type { SymccView } from '../types'

/** The parts of a Host a test gives: each member group in part; what is left out keeps the fake's default. */
export type HostParts = {
  features?: Partial<Host['features']>
  plugin?: Partial<Host['plugin']>
  session?: Partial<Host['session']>
  lead?: Partial<Host['lead']>
  agents?: Partial<Host['agents']>
  words?: Host['words']
  env?: Host['env']
  fs?: Partial<Host['fs']>
  run?: Host['run']
  clock?: Partial<Host['clock']>
  ui?: Partial<Host['ui']>
}

/** A command's answer: exit 0 with no output unless given. */
export const done = (r: Partial<HostRunResult> = {}): HostRunResult => ({ exitCode: 0, stdout: '', stderr: '', ...r })

/**
 * When `argv` is the evidence file's one-line append (`sh -c APPEND_SCRIPT sh LINE FILE MAX ARCHIVE`), does it on
 * `files` (a FILE past MAX characters is moved to ARCHIVE first, unless that exists) and answers true.
 */
export function appendLineRun(files: Map<string, string>, argv: readonly string[]): boolean {
  if (argv[0] !== 'sh' || argv[1] !== '-c' || !argv[2]?.includes('printf ')) return false
  const [line, file, max, arch] = argv.slice(4) as [string, string, string, string]
  if ((files.get(file)?.length ?? 0) > Number(max) && !files.has(arch)) (files.set(arch, files.get(file)!), files.delete(file))
  files.set(file, (files.get(file) ?? '') + line + '\n')
  return true
}

/**
 * T-1247: the lock is taken with one `sh -c 'ln "$1" "$2" && rm -f "$1"' sh TMP LOCK`; a fake `run` that only knows
 * `ln` and `rm` gets the two commands one after the other.
 */
export function withLinkRun(run: Host['run']): Host['run'] {
  // not an async function: another promise tick for every command would change the order the tests' background work ends in
  return (argv, o) => {
    if (argv[0] === 'sh' && argv[1] === '-c' && argv[2]?.startsWith('ln "$1"')) {
      return run(['ln', argv[4]!, argv[5]!], o).then(async r => {
        if (r.exitCode === 0) await run(['rm', '-f', argv[4]!], o)
        return r
      })
    }
    // T-1446: the board's rename and the lock release: `sh -c 'mv -f "$1" "$2" && rm -f "$3"' sh TMP FILE LOCK`
    if (argv[0] === 'sh' && argv[1] === '-c' && argv[2]?.startsWith('mv -f "$1"')) {
      return run(['mv', '-f', argv[4]!, argv[5]!], o).then(async r => {
        if (r.exitCode === 0) await run(['rm', '-f', argv[6]!], o)
        return r
      })
    }
    return run(argv, o)
  }
}

/** The board panel's values kept in memory, as a host with a panel keeps them (each starts as the panel's start value). */
export function memoryPanel(): PanelValues & { view: () => SymccView } {
  let opened = ''
  let tab = ''
  let scout = ''
  let view = { tasks: [], working: [], scouts: [], mode: 'auto' } as SymccView
  return {
    readOpened: async () => opened,
    updateOpened: async f => void (opened = f(opened)),
    readTab: async () => tab,
    updateTab: async f => void (tab = f(tab)),
    readScoutOpen: async () => scout,
    updateScoutOpen: async f => void (scout = f(scout)),
    readView: async () => view,
    updateView: async f => void (view = f(view)),
    view: () => view,
  }
}

/**
 * A fake Host made of `parts`, and what it recorded: the lead's messages (`toLead`), the agents started (`spawns`) and
 * the messages sent to agents (`sent`, both send and stop). The board panel's values are kept in memory (`panel`).
 */
export function fakeHost(parts: HostParts = {}) {
  const toLead: string[] = []
  const spawns: HostAgentStart[] = []
  const sent: { to: string; text: string }[] = []
  const panel = memoryPanel()
  const timer = { cancel: () => undefined }
  const host: Host = {
    features: { ...ALL_FEATURES, ...parts.features },
    plugin: { name: 'symcc', root: '/plugin', ...parts.plugin },
    session: { id: async () => 'me', repo: async () => null, root: async () => '/', usage: async () => ({}), ...parts.session },
    lead: { send: async text => void toLead.push(text), usage: async () => ({}), ...parts.lead },
    agents: {
      spawn: async a => (spawns.push(a), { agentId: `agent-${spawns.length}` }),
      list: async (): Promise<HostAgent[]> => [],
      send: async (to, text) => void sent.push({ to, text }),
      stop: async (to, text) => void sent.push({ to, text }),
      ...parts.agents,
    },
    words: parts.words ?? SYMCC_WORDS,
    env: parts.env ?? (async () => undefined),
    fs: {
      read: async p => Promise.reject(new Error(`no file ${p}`)),
      write: async () => undefined,
      exists: async () => false,
      list: async () => [],
      stat: async p => Promise.reject(new Error(`no file ${p}`)),
      ...parts.fs,
    },
    run: parts.run ? withLinkRun(parts.run) : async () => done(),
    clock: { after: () => timer, every: () => timer, sleep: async () => undefined, ...parts.clock },
    ui: { ...noUi, panel, ...parts.ui },
  }
  return { host, toLead, spawns, sent, panel }
}

/** Files kept in memory, as a Host's `fs` (stat answers `mtimeMs` from `mtime`, 0 when not given). */
export function memoryFs(files: Map<string, string>, mtime: (p: string) => number = () => 0): Host['fs'] {
  return {
    read: async p => {
      if (!files.has(p)) throw new Error(`no file ${p}`)
      return files.get(p)!
    },
    write: async (p, text) => void files.set(p, text),
    exists: async p => files.has(p),
    list: async () => [],
    stat: async p => {
      if (!files.has(p)) throw new Error(`no file ${p}`)
      return { kind: 'file', size: files.get(p)!.length, mtimeMs: mtime(p), isLink: false }
    },
  }
}
