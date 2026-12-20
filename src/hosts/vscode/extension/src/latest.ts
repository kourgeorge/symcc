// Whether a newer symcc is out for the copy the extension runs (T-1847): where that copy updates from (the same place
// ./update.ts updateSteps updates it from), the version there, and what the board's Update button then says. No vscode
// here, so the host's tests (src/hosts/vscode/tests/latest.spec.ts) run it.
import { join } from 'node:path'
import { CLAUDE, COPILOT, compareVersions, harnessKeeps, nodeFindFs, type Copy, type FindFs } from './find'
import { REPO, updateSteps } from './update'
import type { SymccUpdate } from '../../protocol'

/** How often the extension looks for a newer symcc, and how long one look may take. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
export const CHECK_TIMEOUT_MS = 10_000

/** Where the version an update brings is read: a URL of a plugin.json, or a plugin.json file on this machine. */
export type Latest = { url: string } | { file: string }

const json = (text: string | undefined): Record<string, unknown> | undefined => {
  try {
    const v: unknown = text === undefined ? undefined : JSON.parse(text)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** plugin.json on the default branch of GitHub repository `repo` ("owner/name"). */
const onGitHub = (repo: string, ref = 'HEAD'): Latest => ({ url: `https://raw.githubusercontent.com/${repo}/${ref}/.claude-plugin/plugin.json` })

/** A marketplace's source as Claude Code and Copilot CLI record it: GitHub, or a folder on this machine. */
function fromMarketplace(source: unknown): Latest | undefined {
  const s = obj(obj(source).source)
  if (s.source === 'github' && typeof s.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(s.repo)) return onGitHub(s.repo, typeof s.ref === 'string' && s.ref ? s.ref : 'HEAD')
  if (s.source === 'directory' && typeof s.path === 'string') return { file: join(s.path, '.claude-plugin', 'plugin.json') }
  return undefined
}

/** owner/name of a GitHub remote URL (https or ssh), when it is one. */
const githubRepo = (url: string): string | undefined => url.trim().match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1]

/** The branch a clone pulls and the GitHub repository it pulls from, from its .git/config and .git/HEAD. */
function fromClone(root: string, fs: FindFs): Latest | undefined {
  const branch = fs.read(join(root, '.git', 'HEAD'))?.match(/^ref: refs\/heads\/(.+)$/m)?.[1]?.trim()
  const config = fs.read(join(root, '.git', 'config'))
  if (!branch || !config) return undefined
  const section = (name: string) => config.split(/^\[/m).find(s => s.startsWith(`${name}]`)) ?? ''
  const value = (text: string, key: string) => text.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, 'm'))?.[1]?.trim()
  const b = section(`branch "${branch}"`)
  const remote = value(b, 'remote')
  const merge = value(b, 'merge')?.replace(/^refs\/heads\//, '')
  const url = remote && value(section(`remote "${remote}"`), 'url')
  const repo = url && githubRepo(url)
  return repo && merge ? onGitHub(repo, merge) : undefined
}

/**
 * Where copy `c`'s update comes from, as updateSteps updates it: the harness's symcc marketplace (Claude Code's
 * known_marketplaces.json, Copilot CLI's settings.json; symcc's own repository when it records none), OpenCode's
 * github:kourgeorge/symcc, or a clone's upstream on GitHub. None for a copy symcc can't update, or can't tell.
 */
export function latestSource(c: Copy, env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): Latest | undefined {
  if ('why' in updateSteps(c, env, home, fs)) return undefined
  if (!harnessKeeps(c, env, home)) return fromClone(c.root, fs)
  if (c.from === CLAUDE) {
    const known = json(fs.read(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'plugins', 'known_marketplaces.json')))
    return known?.symcc ? fromMarketplace(known.symcc) : onGitHub(REPO)
  }
  if (c.from === COPILOT) {
    const known = obj(json(fs.read(join(env.COPILOT_HOME || join(home, '.copilot'), 'settings.json')))?.extraKnownMarketplaces).symcc
    return known ? fromMarketplace(known) : onGitHub(REPO)
  }
  return onGitHub(REPO)
}

/** Reads text at a URL: undefined on any error or a status other than 200. */
export type FetchText = (url: string) => Promise<string | undefined>

/** The version an update of copy `c` would bring, or undefined when it can't be told (no network, any error). */
export async function latestVersion(at: Latest | undefined, fetchText: FetchText, fs: FindFs = nodeFindFs): Promise<string | undefined> {
  if (!at) return undefined
  try {
    const v = json('file' in at ? fs.read(at.file) : await fetchText(at.url))?.version
    return typeof v === 'string' && /^\d+(\.\d+)*/.test(v) ? v : undefined
  } catch {
    return undefined
  }
}

/** Reads `url` with Node's fetch, giving up after `ms`. */
export const nodeFetchText =
  (ms = CHECK_TIMEOUT_MS): FetchText =>
  async url => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'symcc-vscode' } })
      return r.ok ? await r.text() : undefined
    } catch {
      return undefined
    }
  }

/**
 * What the Update button says for the copy `running` symcc runs: Reload when `installed` (the copy symcc would run now,
 * after a harness's update) is newer; Update when `latest` (where it updates from) is newer; nothing otherwise.
 */
export function updateState(running: { version: string } | undefined, installed: { version: string } | undefined, latest: string | undefined): SymccUpdate | null {
  if (!running) return null
  if (installed && compareVersions(installed.version, running.version) > 0) return { kind: 'reload', version: installed.version, running: running.version }
  if (latest && compareVersions(latest, running.version) > 0) return { kind: 'update', version: latest, running: running.version }
  return null
}
