// T-1204: at start, the driving session looks (once) whether GitHub has a newer symcc minor or major release and tells
// the lead, who asks the owner. Every failure (offline, slow, bad answer) is silent.
import type { Host } from '../host'
import { S } from './state'
import { tellLead } from './tell'
import { publish } from './lead'
import { load } from './store'

const PLUGIN_URL = 'https://raw.githubusercontent.com/kourgeorge/symcc/main/.claude-plugin/marketplace.json'
const TIMEOUT_MS = 5000

/** "0.5.40" -> [0, 5]; null when the text is not a version. */
const minorOf = (v: unknown): [number, number] | null => {
  const m = /^\s*v?(\d+)\.(\d+)(?:\.\d+)?/.exec(typeof v === 'string' ? v : '')
  return m ? [Number(m[1]), Number(m[2])] : null
}

/** True when `published` has a higher major or minor part than `own` (0.5.40 vs 0.5.51: no; 0.5.40 vs 0.6.3: yes). */
export function newerMinor(own: string, published: string): boolean {
  const a = minorOf(own)
  const b = minorOf(published)
  if (!a || !b) return false
  return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1])
}

/** The one line for the lead; `steps` are the host's own update steps (HostWords.updateSteps), '' for none. */
export function updateLine(own: string, published: string, steps: string): string {
  const head = `symcc ${published} is out (you have ${own})`
  return steps ? `${head}. To update: ${steps}.` : `${head}; update it.`
}

/** True when `published` is a higher version than `own` (0.6.4 vs 0.6.5: yes; the same or lower: no; not a version: no). */
export function newerVersion(own: string, published: string): boolean {
  const num = (v: string) => {
    const m = /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(v)
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
  }
  const a = num(own)
  const b = num(published)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return b[i]! > a[i]!
  return false
}

/**
 * The version the marketplace serves, from GitHub's marketplace.json; null on any failure (offline, slow, bad answer).
 * The request is only that address: nothing about the owner or the project goes out.
 */
export async function latestVersion(host: Host): Promise<string | null> {
  let timer: { cancel: () => void } | undefined
  try {
    const g = (globalThis as { fetch?: Fetch }).fetch
    const f: ((url: string) => Promise<string>) | undefined = host.httpFetch
      ? async url => {
          const r = await host.httpFetch!(url)
          return r.ok ? r.text : ''
        }
      : typeof g === 'function'
        ? url => g(url).then(r => (r.ok ? r.text() : ''))
        : undefined
    if (!f) return null
    const timeout = new Promise<never>((_, no) => {
      timer = host.clock.after(TIMEOUT_MS, () => no(new Error('slow')))
    })
    const answer = await Promise.race([f(PLUGIN_URL), timeout])
    const plugins = (JSON.parse(answer) as { plugins?: { name?: unknown; version?: unknown }[] }).plugins ?? []
    const v = (plugins.find(p => p.name === 'symcc') ?? plugins[0])?.version
    return typeof v === 'string' && minorOf(v) ? v : null
  } catch {
    return null
  } finally {
    timer?.cancel()
  }
}

let checked = false

/** Forgets that this session checked (tests start each world clean). */
export function forgetUpdateCheck(): void {
  checked = false
}

type Fetch = (url: string) => Promise<{ ok: boolean; text: () => Promise<string> }>

/**
 * Looks once per session; never throws, never waits longer than about 5 s. Call it without awaiting. A newer version
 * goes on the banner (S.newerVersion, in every window); a newer minor also goes to the lead when this window drives.
 */
export async function checkForUpdate(host: Host): Promise<void> {
  try {
    if (checked || !S.version || S.guardOnly) return
    checked = true
    const published = await latestVersion(host)
    if (!published || !newerVersion(S.version, published)) return
    S.newerVersion = published
    if (S.driving && !S.fresh && newerMinor(S.version, published)) tellLead(host, updateLine(S.version, published, S.W.updateSteps))
    // the banner reads the published view
    if (!S.fresh) await publish(host, await load(host)).catch(() => undefined)
  } catch {
    // silent
  }
}

const CLONE_STEPS = ['git pull in <symcc clone>', 'build and install the .vsix again (see https://kourgeorge.github.io/symcc/clients.html: cd <symcc clone>/src/hosts/vscode && npm ci; cd extension && npm ci && npx -y @vscode/vsce@4.1.1 package --out symcc.vsix; code --install-extension <symcc clone>/src/hosts/vscode/extension/symcc.vsix, or cursor --install-extension)', 'run "symcc: Restart symcc"']

/** The commands /<name>-update runs for each client, one at a time (no shell, so no &&). */
function stepsFor(w: 'claude' | 'copilot' | 'opencode', clone: boolean): string[][] {
  if (w === 'claude' || w === 'copilot') {
    const p = w === 'claude' ? 'claude' : 'copilot'
    return [[p, 'plugin', 'marketplace', 'update', 'symcc'], [p, 'plugin', 'update', 'symcc@symcc']]
  }
  return clone ? [['git', 'pull']] : [['opencode', 'plugin', 'update']]
}

const lastLines = (s: string) => s.trim().split('\n').slice(-12).join('\n')

/** /<name>-update: checks GitHub and, when a newer symcc is out, updates it for the client this runs in. */
export async function updateText(host: Host): Promise<string> {
  const name = S.N.name
  const own = S.version
  const latest = await latestVersion(host)
  if (!latest) return "I couldn't check for updates (no network?)."
  if (!newerVersion(own, latest)) return `${name} ${own || latest} is up to date.`
  const w = S.W.updateWith
  const head = `${name} ${latest} is out (you have ${own || 'an unknown version'}).`
  if (!w) return `${head} Update the extension by hand:\n${CLONE_STEPS.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nThe plugin it runs on updates with your client's own command (https://kourgeorge.github.io/symcc/clients.html).`
  const cwd = host.plugin.root
  const clone = w === 'opencode' && (await host.run(['git', 'rev-parse', '--is-inside-work-tree'], { cwd, timeoutMs: 15_000 }).then(r => r.exitCode === 0 && r.stdout.trim() === 'true', () => false))
  const steps = stepsFor(w, clone)
  const out: string[] = [head]
  for (const argv of steps) {
    out.push(`$ ${argv.join(' ')}`)
    const r = await host.run(argv, { ...(clone ? { cwd } : {}), timeoutMs: 120_000 }).catch((err: Error) => ({ exitCode: 1, stdout: '', stderr: err.message }))
    const text = lastLines(`${r.stdout}\n${r.stderr}`)
    if (text) out.push(text)
    if (r.exitCode !== 0) {
      out.push(`That failed (exit ${r.exitCode}). Run the steps yourself:`, ...steps.map(s => s.join(' ')) )
      return out.join('\n')
    }
  }
  out.push(`${S.W.updateDone} to start ${latest}.`)
  return out.join('\n')
}
